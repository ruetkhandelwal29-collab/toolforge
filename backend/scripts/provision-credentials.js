/**
 * ToolForge — Out-of-Band Administrative Credential Provisioning Utility
 *
 * Securely provisions cryptographically strong passwords for ToolForge database roles
 * (`toolforge_migrator` and `toolforge_app`) provisioned with `PASSWORD NULL` by Migration 009.
 *
 * Safety & Security Guarantees:
 * - Requires explicit human opt-in flag `--confirm-provisioning` (fails closed if omitted).
 * - Requires explicit secure destination via `--output-file <path>` (prohibits unrecorded rotation).
 * - Refuses to overwrite existing credential files by default (prevents accidental credential loss).
 * - Atomic execution: Validates all roles, generates passwords, pre-verifies destination file,
 *   and wraps all ALTER ROLE statements inside a database transaction (BEGIN ... COMMIT).
 * - Full Rollback: Rolls back database changes and removes incomplete temporary files on any failure.
 * - Windows NTFS ACL Security: Strips inherited permissions and grants Full Control strictly to the
 *   executing Windows user via `icacls`, verifying ACLs before database commit.
 * - Fail-Closed Identity Verification: Verifies `session_user === current_user === 'postgres'` and
 *   matches database against `EXPECTED_STAGING_DATABASE` in staging mode.
 * - Cryptographic Entropy: Generates 256-bit URL-safe base64url passwords (`[A-Za-z0-9_-]`).
 * - Secret Sanitization: NEVER prints or logs passwords, connection strings, or hashes in stdout/stderr.
 * - Offline Safe: Does NOT connect automatically upon import or during test runs.
 */

import { randomBytes } from 'crypto'
import { fileURLToPath } from 'url'
import { dirname, resolve, join } from 'path'
import {
  writeFileSync,
  existsSync,
  openSync,
  closeSync,
  renameSync,
  unlinkSync,
  statSync,
  chmodSync,
  fsyncSync,
  linkSync,
} from 'fs'
import { execFileSync } from 'child_process'
import pg from 'pg'
import { resolveSslConfig } from '../src/config/ssl.js'
import { loadEnvironment } from '../src/config/env.js'
import { sanitizeLogString } from '../src/middleware/errorHandler.js'
import {
  PRIMARY_PROJECT_REF,
  STAGING_PROJECT_REF,
  APPROVED_STAGING_HOST,
  EXPECTED_STAGING_DATABASE,
  verifyStagingSafety,
} from './migrate.js'

const { Pool } = pg
const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const backendDir = resolve(__dirname, '..')

// Strict allowlist of database roles eligible for administrative password provisioning
export const PROVISIONABLE_ROLES = Object.freeze([
  'toolforge_migrator',
  'toolforge_app',
])

// Required CLI opt-in flag to prevent accidental execution
export const CONFIRMATION_FLAG = '--confirm-provisioning'

// Approved Windows system principals permitted with Full Control (F) alongside the executing user
export const APPROVED_WINDOWS_SYSTEM_PRINCIPALS = Object.freeze([
  'nt authority\\system',
  'builtin\\administrators',
])

// Forbidden broad access groups that must NEVER appear in file ACLs
export const FORBIDDEN_WINDOWS_GROUPS = Object.freeze([
  'everyone',
  'builtin\\users',
  'users',
  'authenticated users',
  'nt authority\\authenticated users',
])

/**
 * Generates a cryptographically strong, URL-safe random password.
 * Entropy: 32 bytes (256 bits) encoded as base64url (43 characters [A-Za-z0-9_-]).
 *
 * @param {number} [byteLength=32]
 * @returns {string} High-entropy URL-safe password
 */
export function generateSecurePassword(byteLength = 32) {
  if (byteLength < 32) {
    throw new Error('[SECURITY VIOLATION] Password entropy must be at least 32 bytes (256 bits).')
  }
  const password = randomBytes(byteLength).toString('base64url')
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(password)) {
    throw new Error('[SECURITY VIOLATION] Generated password failed character validation.')
  }
  return password
}

/**
 * Validates that a target role exists in the database and is configured with LOGIN capability.
 * Never queries or handles password hashes.
 *
 * @param {import('pg').ClientBase} client
 * @param {string} roleName
 * @returns {Promise<{ roleName: string, canLogin: boolean, isSuperuser: boolean }>}
 */
export async function verifyRoleCanBeProvisioned(client, roleName) {
  if (!PROVISIONABLE_ROLES.includes(roleName)) {
    throw new Error(
      `[SECURITY VIOLATION] Role "${roleName}" is not in the approved provisionable roles list (${PROVISIONABLE_ROLES.join(', ')}).`
    )
  }

  const result = await client.query(
    `SELECT rolname, rolcanlogin, rolsuper
     FROM pg_catalog.pg_roles
     WHERE rolname = $1`,
    [roleName]
  )

  const row = result?.rows?.[0]
  if (!row) {
    throw new Error(`[SAFETY VIOLATION] Role "${roleName}" does not exist in the database. Execution aborted.`)
  }

  if (row.rolcanlogin !== true) {
    throw new Error(
      `[SAFETY VIOLATION] Role "${roleName}" has rolcanlogin = false. Cannot provision login credentials.`
    )
  }

  if (row.rolsuper === true) {
    throw new Error(
      `[SAFETY VIOLATION] Role "${roleName}" is a superuser! Administrative utility will not modify superuser credentials.`
    )
  }

  return {
    roleName: row.rolname,
    canLogin: row.rolcanlogin,
    isSuperuser: row.rolsuper,
  }
}

/**
 * Provisions a new password for a single approved role.
 * Sanitizes and validates the password format before executing the ALTER statement.
 *
 * @param {import('pg').ClientBase} client
 * @param {string} roleName
 * @param {string} password
 * @returns {Promise<{ roleName: string, success: boolean }>}
 */
export async function provisionRolePassword(client, roleName, password) {
  await verifyRoleCanBeProvisioned(client, roleName)

  if (!password || typeof password !== 'string' || !/^[A-Za-z0-9_-]{32,64}$/.test(password)) {
    throw new Error(
      `[SECURITY VIOLATION] Invalid password format for role "${roleName}". Must be 32-64 URL-safe characters.`
    )
  }

  await client.query(`ALTER ROLE "${roleName}" WITH PASSWORD '${password}'`)

  return {
    roleName,
    success: true,
  }
}

/**
 * Configures restrictive Windows NTFS Access Control Lists (ACLs) using `icacls`.
 * Strips all inherited permissions and grants Full Control strictly to the target Windows user.
 *
 * @param {string} filePath
 * @param {Object} [options]
 * @param {string} [options.username]
 * @param {Function} [options.execFileFn]
 * @returns {boolean}
 */
export function configureWindowsAcl(
  filePath,
  {
    username = process.env.USERNAME,
    execFileFn = execFileSync,
  } = {}
) {
  if (process.platform !== 'win32') {
    return true
  }
  if (!username) {
    throw new Error('[SECURITY VIOLATION] Windows username is not available. Cannot establish secure file ACL.')
  }
  try {
    execFileFn('icacls', [filePath, '/inheritance:r', '/grant:r', `${username}:(F)`], { encoding: 'utf8' })
    return true
  } catch (err) {
    throw new Error(`[SECURITY VIOLATION] Failed to configure Windows file ACL via icacls: ${err.message}`)
  }
}

/**
 * Parses icacls output into discrete Access Control Entries (ACEs).
 * Each entry is returned as { principal: string, permissions: string }.
 *
 * Handles:
 * - Multi-line output
 * - File path prefix on line 1
 * - Status summary lines ('Successfully processed...', 'Failed processing...')
 * - Inherited ACE flags '(I)' and permission masks '(F)', '(M)', '(RX)', etc.
 *
 * @param {string} output - Raw stdout from icacls command
 * @param {string} [filePath] - Optional file path to strip if present at start of output
 * @returns {Array<{ principal: string, permissions: string }>}
 */
export function parseWindowsAcl(output, filePath = '') {
  if (!output || typeof output !== 'string') {
    return []
  }

  let clean = output.trim()
  if (filePath && clean.startsWith(filePath)) {
    clean = clean.slice(filePath.length).trim()
  }

  const lines = clean.split(/\r?\n/)
  const aces = []

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue

    // Ignore icacls summary/status lines
    if (/^Successfully processed/i.test(line) || /^Failed processing/i.test(line)) {
      continue
    }

    // Match principal:permissions pattern
    // e.g. "NT AUTHORITY\SYSTEM:(I)(F)" or "BUILTIN\Administrators:(F)" or "RUET\ruetk:(I)(F)"
    const aceMatch = line.match(/^([^:\r\n]+?):((?:\([A-Za-z0-9_,]+\))+)$/)
    if (aceMatch) {
      aces.push({
        principal: aceMatch[1].trim(),
        permissions: aceMatch[2].trim(),
      })
    } else {
      // In case multiple ACEs appear on a single line or other delimiter format
      const subMatches = [...line.matchAll(/([^:\s\r\n]+(?:\s+[^:\s\r\n]+)*):((?:\([A-Za-z0-9_,]+\))+)/g)]
      for (const m of subMatches) {
        if (!/^Successfully processed/i.test(m[1]) && !/^Failed processing/i.test(m[1])) {
          aces.push({
            principal: m[1].trim(),
            permissions: m[2].trim(),
          })
        }
      }
    }
  }

  return aces
}

/**
 * Verifies that the Windows NTFS ACL on a file satisfies the strict ToolForge security policy:
 * - Executing user (%USERNAME%), NT AUTHORITY\SYSTEM, and BUILTIN\Administrators are permitted
 *   strictly with Full Control (F).
 * - Broad access groups (Everyone, Users, Authenticated Users, etc.) are strictly forbidden.
 * - Unknown or unauthorized principals are strictly forbidden.
 * - Confirms explicit access for the target executing user.
 * - Fails closed if verification fails.
 *
 * @param {string} filePath
 * @param {Object} [options]
 * @param {string} [options.username]
 * @param {Function} [options.execFileFn]
 * @returns {boolean}
 */
export function verifyWindowsAcl(
  filePath,
  {
    username = process.env.USERNAME,
    execFileFn = execFileSync,
  } = {}
) {
  if (process.platform !== 'win32') {
    return true
  }
  if (!username) {
    throw new Error('[SECURITY VIOLATION] Windows username is not available for ACL verification.')
  }
  let output
  try {
    output = execFileFn('icacls', [filePath], { encoding: 'utf8' })
  } catch (err) {
    throw new Error(`[SECURITY VIOLATION] Unable to execute icacls to verify Windows file ACL: ${err.message}`)
  }

  const aces = parseWindowsAcl(output, filePath)
  if (!aces || aces.length === 0) {
    throw new Error(`[SECURITY VIOLATION] No valid Windows ACL entries found for file "${filePath}".`)
  }

  const normalizedUser = username.toLowerCase()
  let userFound = false

  for (const ace of aces) {
    const rawPrincipal = ace.principal
    const normalizedPrincipal = rawPrincipal.toLowerCase()

    // 1. Check for broad access groups (strictly forbidden)
    const isForbiddenGroup = FORBIDDEN_WINDOWS_GROUPS.some(
      group => normalizedPrincipal === group || normalizedPrincipal.endsWith(`\\${group}`)
    )
    if (isForbiddenGroup) {
      throw new Error(
        `[SECURITY VIOLATION] Windows file ACL contains broad access group "${rawPrincipal}". Secure credential storage rejected.`
      )
    }

    // 2. Determine if principal is an approved system principal or the target executing user
    const isTargetUser =
      normalizedPrincipal === normalizedUser ||
      normalizedPrincipal.endsWith(`\\${normalizedUser}`)

    const isApprovedSystem =
      APPROVED_WINDOWS_SYSTEM_PRINCIPALS.some(
        sys => normalizedPrincipal === sys || normalizedPrincipal.endsWith(`\\${sys}`)
      ) ||
      normalizedPrincipal === 'system' ||
      normalizedPrincipal === 'administrators'

    if (isTargetUser) {
      userFound = true
    } else if (!isApprovedSystem) {
      throw new Error(
        `[SECURITY VIOLATION] Windows file ACL contains unapproved principal "${rawPrincipal}". Only the executing user, NT AUTHORITY\\SYSTEM, and BUILTIN\\Administrators are permitted.`
      )
    }

    // 3. Verify permissions: must include Full Control (F)
    const hasFullControl = /\(F\)/i.test(ace.permissions)
    if (!hasFullControl) {
      throw new Error(
        `[SECURITY VIOLATION] Principal "${rawPrincipal}" does not have Full Control (F) permissions (found: "${ace.permissions}").`
      )
    }
  }

  if (!userFound) {
    throw new Error(
      `[SECURITY VIOLATION] Windows file ACL does not contain explicit access for user "${username}".`
    )
  }

  return true
}

/**
 * Prepares a secure destination file using exclusive creation ('wx'), atomic staging,
 * and platform-appropriate security enforcement (Windows NTFS ACLs or POSIX 0600 mode).
 *
 * Fails closed if:
 * - Target output file already exists (refuses overwrite by default to prevent credential loss).
 * - Target directory does not exist.
 * - ACL / permission configuration or verification fails.
 *
 * @param {Object} options
 * @param {string} options.outputPath
 * @param {string} options.content
 * @param {boolean} [options.overwrite]
 * @param {Function} [options.execFileFn]
 * @returns {{ tempPath: string, outputPath: string }}
 */
/**
 * Prepares a secure destination file using exclusive creation ('wx'), strict ACL-before-write
 * sequencing, and platform-appropriate security enforcement (Windows NTFS ACLs or POSIX 0600 mode).
 *
 * Sequence:
 * 1. Validate destination & refuse to overwrite existing file.
 * 2. Create an empty temporary file exclusively ('wx').
 * 3. Apply restrictive Windows NTFS ACLs on the empty file before writing any secrets.
 * 4. Verify the ACLs on the empty file.
 * 5. Only after successful verification, write credential content.
 * 6. Verify the resulting file permissions again.
 * 7. Flush (fsync) and close the file.
 * 8. Return the prepared temporary file.
 *
 * Fails closed if:
 * - Target output file already exists (refuses overwrite by default to prevent credential loss).
 * - Target directory does not exist.
 * - ACL / permission configuration or verification fails (unlinks empty temp file; zero secrets written).
 *
 * @param {Object} options
 * @param {string} options.outputPath
 * @param {string} options.content
 * @param {boolean} [options.overwrite]
 * @param {Function} [options.execFileFn]
 * @returns {{ tempPath: string, outputPath: string }}
 */
export function prepareSecureOutputFile({
  outputPath,
  content,
  overwrite = false,
  execFileFn = execFileSync,
} = {}) {
  if (!outputPath || typeof outputPath !== 'string') {
    throw new Error('[SECURITY VIOLATION] Valid outputPath is required.')
  }

  if (existsSync(outputPath) && !overwrite) {
    throw new Error(
      `[SECURITY VIOLATION] Credential output file already exists: "${outputPath}". Overwriting existing credential files is strictly refused by default to prevent credential loss.`
    )
  }

  const outputDir = dirname(outputPath)
  if (!existsSync(outputDir)) {
    throw new Error(`[SECURITY VIOLATION] Destination directory does not exist: "${outputDir}".`)
  }

  const tempPath = `${outputPath}.${process.pid}.${Date.now()}.tmp`

  try {
    // 2. Create an empty temporary file exclusively
    const fd = openSync(tempPath, 'wx', 0o600)
    closeSync(fd)

    // 3. Apply restrictive Windows NTFS ACLs on empty file
    if (process.platform === 'win32') {
      configureWindowsAcl(tempPath, { execFileFn })
      // 4. Verify the ACLs on empty file before writing secrets
      verifyWindowsAcl(tempPath, { execFileFn })
    } else {
      chmodSync(tempPath, 0o600)
      const stat = statSync(tempPath)
      if ((stat.mode & 0o777) !== 0o600) {
        throw new Error('[SECURITY VIOLATION] POSIX file mode verification failed on empty file. Expected 0600.')
      }
    }

    // 5. Only after successful verification, write credential content
    const writeFd = openSync(tempPath, 'w')
    try {
      writeFileSync(writeFd, content, { encoding: 'utf8' })
      // 7. Flush to disk
      try {
        fsyncSync(writeFd)
      } catch {}
    } finally {
      closeSync(writeFd)
    }

    // 6. Verify the resulting file permissions again
    if (process.platform === 'win32') {
      verifyWindowsAcl(tempPath, { execFileFn })
    } else {
      const postStat = statSync(tempPath)
      if ((postStat.mode & 0o777) !== 0o600) {
        throw new Error('[SECURITY VIOLATION] POSIX file mode verification failed after write. Expected 0600.')
      }
    }

    return { tempPath, outputPath }
  } catch (err) {
    if (existsSync(tempPath)) {
      try { unlinkSync(tempPath) } catch {}
    }
    throw err
  }
}

/**
 * Atomically delivers the verified temporary credential file to its final destination path
 * using same-filesystem atomic hard-link (linkSync) without replace.
 *
 * Invariants:
 * 1. Validates that tempPath exists and is non-empty.
 * 2. Enforces same-directory/same-filesystem boundary between tempPath and outputPath.
 * 3. Uses atomic hard-link (linkSync) to establish the destination file.
 *    If outputPath already exists, linkSync fails atomically with EEXIST, leaving the destination untouched.
 * 4. Refuses to overwrite existing files (no-replace).
 * 5. Unlinks the temporary file after successful link.
 * 6. Captures and returns file identity metadata (deliveredIno, deliveredSize, deliveredDev)
 *    so subsequent rollback cleanup can verify file identity and never delete a replaced file.
 *
 * @param {string} tempPath
 * @param {string} outputPath
 * @param {Object} [options]
 * @param {boolean} [options.overwrite]
 * @param {Function} [options.linkFileFn]
 * @param {Function} [options.unlinkFileFn]
 * @param {Function} [options.statFileFn]
 * @returns {{ outputPath: string, deliveredIno: number, deliveredSize: number, deliveredDev?: number }}
 */
export function finalizeSecureOutputFile(
  tempPath,
  outputPath,
  {
    overwrite = false,
    linkFileFn = linkSync,
    unlinkFileFn = unlinkSync,
    statFileFn = statSync,
  } = {}
) {
  if (!tempPath || typeof tempPath !== 'string') {
    throw new Error('[SECURITY VIOLATION] Valid tempPath is required for finalization.')
  }
  if (!outputPath || typeof outputPath !== 'string') {
    throw new Error('[SECURITY VIOLATION] Valid outputPath is required for finalization.')
  }

  const resolvedTemp = resolve(tempPath)
  const resolvedOutput = resolve(outputPath)

  if (!existsSync(resolvedTemp)) {
    throw new Error(`[SECURITY VIOLATION] Temporary credential file "${resolvedTemp}" does not exist for finalization.`)
  }

  // Enforce same directory / filesystem boundary to guarantee atomic delivery
  if (dirname(resolvedTemp) !== dirname(resolvedOutput)) {
    throw new Error(
      `[SECURITY VIOLATION] Temporary credential file ("${resolvedTemp}") and destination ("${resolvedOutput}") must reside in the same directory/filesystem for atomic delivery.`
    )
  }

  // Attempt atomic no-replace link
  try {
    linkFileFn(resolvedTemp, resolvedOutput)
  } catch (linkErr) {
    if (linkErr.code === 'EEXIST') {
      throw new Error(
        `[SECURITY VIOLATION] Credential output file already exists: "${outputPath}". Overwriting existing credential files is strictly refused (atomic no-replace).`
      )
    }
    throw new Error(
      `[SECURITY VIOLATION] Failed to link credential file to destination: ${linkErr.message}`
    )
  }

  let deliveredStat
  try {
    deliveredStat = statFileFn(resolvedOutput)
  } catch (statErr) {
    throw new Error(
      `[SECURITY VIOLATION] Unable to stat delivered credential file "${outputPath}": ${statErr.message}`
    )
  }

  try {
    unlinkFileFn(resolvedTemp)
  } catch {}

  return {
    outputPath: resolvedOutput,
    deliveredIno: deliveredStat.ino,
    deliveredSize: deliveredStat.size,
    deliveredDev: deliveredStat.dev,
  }
}

/**
 * Delivers a secured credential file directly to its final destination path,
 * applying the ACL-before-write sequence, atomic hard-link delivery, and final-file permission verification.
 *
 * @param {Object} options
 * @param {string} options.outputPath
 * @param {string} options.content
 * @param {boolean} [options.overwrite]
 * @param {Function} [options.execFileFn]
 * @param {Function} [options.prepareOutputFileFn]
 * @param {Function} [options.finalizeOutputFileFn]
 * @param {Function} [options.linkFileFn]
 * @param {Function} [options.unlinkFileFn]
 * @param {Function} [options.statFileFn]
 * @returns {{ outputPath: string, deliveredIno: number, deliveredSize: number, deliveredDev?: number }}
 */
export function deliverSecureCredentialFile({
  outputPath,
  content,
  overwrite = false,
  execFileFn = execFileSync,
  prepareOutputFileFn = prepareSecureOutputFile,
  finalizeOutputFileFn = finalizeSecureOutputFile,
  linkFileFn = linkSync,
  unlinkFileFn = unlinkSync,
  statFileFn = statSync,
} = {}) {
  const { tempPath } = prepareOutputFileFn({
    outputPath,
    content,
    overwrite,
    execFileFn,
  })

  try {
    const deliveryRecord = finalizeOutputFileFn(tempPath, outputPath, {
      overwrite,
      linkFileFn,
      unlinkFileFn,
      statFileFn,
    })

    // Verify final delivered file permissions on destination outputPath
    if (process.platform === 'win32') {
      verifyWindowsAcl(outputPath, { execFileFn })
    } else {
      const postStat = statFileFn(outputPath)
      if ((postStat.mode & 0o777) !== 0o600) {
        throw new Error('[SECURITY VIOLATION] POSIX file mode verification failed on final delivered file. Expected 0600.')
      }
    }

    return deliveryRecord
  } catch (err) {
    if (existsSync(tempPath)) {
      try { unlinkFileFn(tempPath) } catch {}
    }
    throw err
  }
}

/**
 * Verifies live PostgreSQL session identity before credential provisioning.
 * Enforces:
 * - session_user === current_user
 * - session_user === 'postgres'
 * - current_database matches expected database (e.g. 'postgres' in staging)
 *
 * @param {import('pg').ClientBase} client
 * @param {Object} [options]
 * @param {boolean} [options.isStaging]
 * @param {string} [options.expectedDatabase]
 * @returns {Promise<{ sessionUser: string, currentUser: string, currentDatabase: string }>}
 */
export async function verifyProvisioningIdentity(
  client,
  { isStaging = false, expectedDatabase = EXPECTED_STAGING_DATABASE } = {}
) {
  const result = await client.query(
    'SELECT session_user AS session_user, current_user AS current_user, current_database() AS current_database'
  )
  const row = result?.rows?.[0]

  if (!row?.session_user || !row?.current_user || !row?.current_database) {
    throw new Error(
      '[SAFETY VIOLATION] Unable to verify live PostgreSQL session identity (session_user/current_user/current_database). Execution aborted.'
    )
  }

  if (row.session_user !== row.current_user) {
    throw new Error(
      `[SAFETY VIOLATION] Session identity divergence detected: session_user "${row.session_user}" !== current_user "${row.current_user}". Execution aborted.`
    )
  }

  if (row.current_user !== 'postgres') {
    throw new Error(
      `[SAFETY VIOLATION] Credential provisioning requires administrative role "postgres", but connected as "${row.current_user}". Execution aborted.`
    )
  }

  if (isStaging && expectedDatabase && row.current_database !== expectedDatabase) {
    throw new Error(
      `[SAFETY VIOLATION] Staging credential provisioning expected database "${expectedDatabase}", but connected to "${row.current_database}"! Execution aborted.`
    )
  }

  return {
    sessionUser: row.session_user,
    currentUser: row.current_user,
    currentDatabase: row.current_database,
  }
}

/**
 * Coordinates atomic end-to-end credential provisioning across all approved roles
 * with corrected file-delivery-before-commit sequencing.
 *
 * Safety & Delivery Sequencing Invariants:
 * 1. Validates all requested roles first before modifying any password.
 * 2. Generates all required passwords in memory.
 * 3. Creates, secures (ACL-before-write), and verifies the final credential destination file
 *    BEFORE beginning or committing database mutations.
 * 4. Begins PostgreSQL transaction (BEGIN).
 * 5. Applies all ALTER ROLE operations inside transaction.
 * 6. Commits transaction (COMMIT) only after final credential file is delivered and verified.
 * 7. If database provisioning fails before commit: rolls back transaction and securely removes the
 *    newly created credential file.
 * 8. If transaction commit fails (ambiguous commit outcome): does NOT delete the credential file to
 *    prevent credential loss, and provides operator instructions for manual reconciliation.
 * 9. Never deletes or overwrites pre-existing credential files.
 * 10. Never reports success unless both database commit and credential delivery succeeded.
 *
 * @param {Object} options
 * @param {import('pg').ClientBase} options.client
 * @param {string[]} [options.roles]
 * @param {string} options.outputPath - Destination file path for generated credentials
 * @param {Function} [options.passwordGenerator]
 * @param {Function} [options.deliverOutputFileFn]
 * @param {Function} [options.logger]
 * @returns {Promise<Array<{ roleName: string, password: string }>>}
 */
export async function provisionCredentials({
  client,
  roles = PROVISIONABLE_ROLES,
  outputPath,
  passwordGenerator = generateSecurePassword,
  deliverOutputFileFn,
  prepareOutputFileFn = prepareSecureOutputFile,
  finalizeOutputFileFn = finalizeSecureOutputFile,
  linkFileFn = linkSync,
  unlinkFileFn = unlinkSync,
  statFileFn = statSync,
  logger = console.log,
} = {}) {
  // Problem A: Prohibit rotation without destination
  if (!outputPath || typeof outputPath !== 'string') {
    throw new Error(
      '[SECURITY FATAL] A verified credential destination (outputPath) is required before any database mutation. Discarding generated credentials is strictly prohibited.'
    )
  }

  // 1. Validate all requested roles first
  for (const roleName of roles) {
    logger(`   ▶  Validating role eligibility: "${roleName}"...`)
    await verifyRoleCanBeProvisioned(client, roleName)
  }

  // 2. Generate required passwords
  const generated = roles.map(roleName => ({
    roleName,
    password: passwordGenerator(),
  }))

  const lines = generated.map(g => `${g.roleName.toUpperCase()}_PASSWORD=${g.password}`)
  const fileContent = lines.join('\n') + '\n'

  // 3-5. Deliver complete credential file at final destination BEFORE database mutation
  logger(`   🔒 Delivering secure credential file to destination: ${outputPath}...`)
  const deliverFn = deliverOutputFileFn ?? (({ outputPath, content }) => deliverSecureCredentialFile({
    outputPath,
    content,
    prepareOutputFileFn,
    finalizeOutputFileFn,
    linkFileFn,
    unlinkFileFn,
    statFileFn,
  }))
  const deliveryRecord = deliverFn({
    outputPath,
    content: fileContent,
  })
  logger(`   ✅ Final credential file created, secured, and verified at: ${outputPath} (inode: ${deliveryRecord?.deliveredIno ?? 'n/a'})`)

  let fileCreated = true
  let inTransaction = false
  let commitAttempted = false

  try {
    // 6. Start database transaction
    await client.query('BEGIN')
    inTransaction = true

    // 7. Apply all role-password changes
    for (const item of generated) {
      await client.query(`ALTER ROLE "${item.roleName}" WITH PASSWORD '${item.password}'`)
      logger(`   ✅ Password updated in transaction for "${item.roleName}" (masked: ********************)`)
    }

    // 8. Commit transaction
    commitAttempted = true
    await client.query('COMMIT')
    inTransaction = false

    logger(`   🎉 Transaction committed successfully. All roles provisioned.`)
    return generated
  } catch (err) {
    if (inTransaction) {
      try {
        await client.query('ROLLBACK')
      } catch (rbErr) {
        logger(`   ⚠️  Error during ROLLBACK: ${sanitizeLogString(rbErr.message)}`)
      }
    }

    if (commitAttempted) {
      // Ambiguous commit failure: do NOT delete file to prevent permanent credential loss
      logger(`\n❌ [AMBIGUOUS COMMIT OUTCOME] Database transaction failed during COMMIT: ${sanitizeLogString(err.message)}`)
      logger(`   The credential file at "${outputPath}" has been PRESERVED to prevent permanent credential loss.`)
      logger(`   Operator Action Required: Reconcile role passwords against "${outputPath}". DO NOT retry blindly.`)
    } else {
      // Failure occurred BEFORE commit: safely remove newly created credential file
      // Invariant: Clean up only files created by this provisioning attempt (track delivered file identity / inode; never blindly delete a replaced file)
      if (fileCreated && existsSync(outputPath)) {
        try {
          const currentStat = statFileFn(outputPath)
          if (deliveryRecord?.deliveredIno && currentStat.ino !== deliveryRecord.deliveredIno) {
            logger(`   ⚠️  [CLEANUP WARNING] Destination file identity (inode ${currentStat.ino}) differs from delivered file (inode ${deliveryRecord.deliveredIno}). Destination file will NOT be deleted.`)
          } else {
            unlinkFileFn(outputPath)
            logger(`   🔒 Cleaned up newly created credential file after rollback: ${outputPath}`)
          }
        } catch (cleanupErr) {
          logger(`   ⚠️  [CLEANUP WARNING] Failed to remove credential file after rollback: ${sanitizeLogString(cleanupErr.message)}`)
        }
      }
      if (existsSync(`${outputPath}.tmp`)) {
        try { unlinkFileFn(`${outputPath}.tmp`) } catch {}
      }
    }

    throw err
  }
}

/**
 * CLI runner for out-of-band administrative credential provisioning.
 * Fails closed unless `--confirm-provisioning` AND `--output-file <path>` are passed.
 *
 * @param {string[]} [args]
 * @param {Object} [deps]
 * @returns {Promise<number>}
 */
export async function runProvisioningCli(
  args = process.argv.slice(2),
  {
    env = process.env,
    baseDir = backendDir,
    loadEnv = loadEnvironment,
    sslResolver = resolveSslConfig,
    poolFactory = config => new Pool(config),
    logger = console.log,
    errorLogger = console.error,
  } = {}
) {
  // 1. Enforce explicit confirmation opt-in flag
  if (!args.includes(CONFIRMATION_FLAG)) {
    errorLogger(
      `❌ [OPT-IN REQUIRED] Credential provisioning requires explicit flag "${CONFIRMATION_FLAG}". Execution aborted to prevent accidental password rotation.`
    )
    return 1
  }

  // 2. Enforce explicit output destination (Problem A: Prohibit unrecorded rotation)
  const outputFileIndex = args.indexOf('--output-file')
  if (outputFileIndex === -1 || !args[outputFileIndex + 1]) {
    errorLogger(
      '❌ [DESTINATION REQUIRED] Credential provisioning requires an explicit destination (--output-file <path>). Rotating credentials without a secure destination is strictly prohibited.'
    )
    return 1
  }

  const outputPath = resolve(baseDir, args[outputFileIndex + 1])
  if (existsSync(outputPath)) {
    errorLogger(
      `❌ [SECURITY VIOLATION] Output file already exists: "${outputPath}". Overwriting existing credential files is strictly refused by default to prevent credential loss.`
    )
    return 1
  }

  const isStagingRequested =
    args.includes('--staging') || env.NODE_ENV === 'staging' || env.APP_ENV === 'staging'

  if (isStagingRequested) {
    env.NODE_ENV = 'staging'
  }

  try {
    loadEnv(env, baseDir)
  } catch (err) {
    errorLogger(`❌ ${sanitizeLogString(err.message || 'Failed to load environment')}`)
    return 1
  }

  // 3. Resolve bootstrap database URL (strictly requires bootstrap admin privileges)
  const bootstrapUrl = env.TOOLFORGE_BOOTSTRAP_DATABASE_URL?.trim()
  if (!bootstrapUrl) {
    errorLogger(
      '❌ [CONFIG ERROR] TOOLFORGE_BOOTSTRAP_DATABASE_URL is required for credential provisioning. Silent fallback to DATABASE_URL is strictly blocked.'
    )
    return 1
  }

  // 4. Staging and primary safety checks
  try {
    verifyStagingSafety(bootstrapUrl, isStagingRequested)
  } catch (safetyErr) {
    errorLogger(`❌ ${sanitizeLogString(safetyErr.message)}`)
    return 1
  }

  let sslConfig
  try {
    sslConfig = sslResolver(env, isStagingRequested, baseDir)
  } catch (sslErr) {
    errorLogger(`❌ ${sanitizeLogString(sslErr.message)}`)
    return 1
  }

  const targetHost = (() => {
    try {
      return new URL(bootstrapUrl).host
    } catch {
      return '[DATABASE HOST HIDDEN]'
    }
  })()

  logger(`\nToolForge Administrative Credential Provisioning`)
  logger(`Target Host: ${targetHost}`)
  logger(`Mode:        ${isStagingRequested ? 'STAGING' : 'DEVELOPMENT'}`)
  logger(`Roles:       ${PROVISIONABLE_ROLES.join(', ')}`)
  logger(`Destination: ${outputPath}`)

  let pool = null
  let client = null

  try {
    pool = poolFactory({
      connectionString: bootstrapUrl,
      ssl: sslConfig,
      max: 1,
      connectionTimeoutMillis: 15000,
    })

    client = await pool.connect()

    // 5. Verify bootstrap session identity & database name
    await verifyProvisioningIdentity(client, {
      isStaging: isStagingRequested,
      expectedDatabase: EXPECTED_STAGING_DATABASE,
    })

    // 6. Execute atomic provisioning
    await provisionCredentials({
      client,
      roles: PROVISIONABLE_ROLES,
      outputPath,
      logger,
    })

    return 0
  } catch (err) {
    errorLogger(`\n❌ Credential provisioning failed: ${sanitizeLogString(err.message)}`)
    return 1
  } finally {
    if (client) {
      try {
        client.release()
      } catch (relErr) {
        errorLogger(`⚠️  Error releasing database client: ${sanitizeLogString(relErr.message)}`)
      }
    }
    if (pool) {
      try {
        await pool.end()
      } catch (poolErr) {
        errorLogger(`⚠️  Error shutting down database pool: ${sanitizeLogString(poolErr.message)}`)
      }
    }
  }
}

// Auto-run guard: only executes if run directly from CLI
if (process.argv[1] && resolve(process.argv[1]) === resolve(__filename)) {
  runProvisioningCli().then(code => {
    process.exitCode = code
  })
}
