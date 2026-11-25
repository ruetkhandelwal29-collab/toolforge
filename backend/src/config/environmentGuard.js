/**
 * ToolForge Fail-Closed Environment Guard & Isolation Policy
 *
 * Enforces strict environment boundaries to eliminate the risk of accidental
 * database connections, migrations, or mutations against the primary project.
 *
 * Invariants:
 * 1. Test execution strictly requires explicit staging selection (e.g. --env-file=.env.staging or APP_ENV=staging).
 * 2. Silent fallback to default .env during test execution is blocked.
 * 3. The Supabase project reference must strictly match the approved staging reference (eprbvagxxbkxwozgedkx).
 * 4. Any detected primary project reference (nqmanahvoxozqkqexdxr) immediately halts execution before database connection.
 * 5. Secret credentials are never printed or logged in error messages.
 */

export const APPROVED_STAGING_REF = 'eprbvagxxbkxwozgedkx'
export const KNOWN_PRIMARY_REF = 'nqmanahvoxozqkqexdxr'
export const APPROVED_STAGING_HOST = `db.${APPROVED_STAGING_REF}.supabase.co`

/**
 * Extracts the 20-character Supabase project reference identifier from a URL or connection string.
 *
 * Handles:
 * - HTTPS endpoint: https://<ref>.supabase.co
 * - Direct database host: db.<ref>.supabase.co
 * - Transaction pooler username: postgres.<ref>
 * - Custom domain or standard connection string containing a Supabase project reference
 *
 * @param {string} urlString - URL or connection string to inspect
 * @returns {string|null} - Extracted project reference or null
 */
export function extractSupabaseProjectRef(urlString) {
  if (!urlString || typeof urlString !== 'string') return null
  const trimmed = urlString.trim()

  // 1. Direct host match: db.<ref>.supabase.co or <ref>.supabase.co
  const hostMatch = trimmed.match(/(?:https?:\/\/|@)?(?:db\.)?([a-z0-9]{20})\.supabase\.co/i)
  if (hostMatch && hostMatch[1]) {
    return hostMatch[1].toLowerCase()
  }

  // 2. Pooler username match: postgres.<ref>
  const userMatch = trimmed.match(/postgres\.([a-z0-9]{20}):/i)
  if (userMatch && userMatch[1]) {
    return userMatch[1].toLowerCase()
  }

  // 3. Fallback: match 20-char lowercase alphanumeric string in Supabase context
  if (trimmed.includes('supabase')) {
    const generalMatch = trimmed.match(/\b([a-z0-9]{20})\b/)
    if (generalMatch && generalMatch[1]) {
      return generalMatch[1].toLowerCase()
    }
  }

  return null
}

/**
 * Validates that an environment configuration is explicitly and strictly configured
 * for safe staging test execution.
 *
 * Throws immediately with a descriptive, secret-free error if any safety check fails.
 *
 * @param {Object} [envVars=process.env] - Environment variables dictionary
 * @throws {Error} - When test environment safety rules are violated
 */
export function assertTestEnvironmentSafety(envVars = process.env) {
  // 1. Enforce explicit staging selection: refuse silent default .env fallback
  const isExplicitStaging =
    envVars.APP_ENV === 'staging' ||
    envVars.NODE_ENV === 'staging' ||
    (typeof envVars.ENV_FILE === 'string' && envVars.ENV_FILE.includes('.env.staging'))

  if (!isExplicitStaging) {
    throw new Error(
      '[FAIL-CLOSED TEST GUARD] Test execution requires an explicitly selected staging environment (e.g. node --env-file=.env.staging or APP_ENV=staging). Silent fallback to default .env is blocked.'
    )
  }

  // 2. Validate presence of mandatory configuration keys
  const supabaseUrl = envVars.SUPABASE_URL
  if (!supabaseUrl || typeof supabaseUrl !== 'string' || !supabaseUrl.trim()) {
    throw new Error('[FAIL-CLOSED TEST GUARD] SUPABASE_URL is missing or empty. Staging tests cannot run without valid staging configuration.')
  }

  const databaseUrl = envVars.DATABASE_URL
  if (!databaseUrl || typeof databaseUrl !== 'string' || !databaseUrl.trim()) {
    throw new Error('[FAIL-CLOSED TEST GUARD] DATABASE_URL is missing or empty. Staging tests cannot run without valid staging configuration.')
  }

  // 3. Validate URL format
  try {
    new URL(supabaseUrl)
  } catch {
    throw new Error('[FAIL-CLOSED TEST GUARD] SUPABASE_URL is malformed or invalid.')
  }

  try {
    new URL(databaseUrl)
  } catch {
    throw new Error('[FAIL-CLOSED TEST GUARD] DATABASE_URL is malformed or invalid.')
  }

  // 4. Extract and verify project reference from SUPABASE_URL
  const extractedRef = extractSupabaseProjectRef(supabaseUrl)
  if (!extractedRef) {
    throw new Error('[FAIL-CLOSED TEST GUARD] Missing or unidentifiable project reference in SUPABASE_URL.')
  }

  // 5. CRITICAL INVARIANT: Reject primary project reference
  if (
    extractedRef === KNOWN_PRIMARY_REF ||
    supabaseUrl.includes(KNOWN_PRIMARY_REF) ||
    databaseUrl.includes(KNOWN_PRIMARY_REF)
  ) {
    throw new Error(
      `[FAIL-CLOSED TEST GUARD] CRITICAL SAFETY VIOLATION: Primary project reference ("${KNOWN_PRIMARY_REF}") detected during test execution! All database initialization is blocked to prevent accidental production mutation.`
    )
  }

  // 6. Strict staging reference match
  if (extractedRef !== APPROVED_STAGING_REF) {
    throw new Error(
      `[FAIL-CLOSED TEST GUARD] Invalid staging project reference. Expected "${APPROVED_STAGING_REF}", but got "${extractedRef}". Staging tests may only run against the approved staging project.`
    )
  }

  // 7. Check DATABASE_URL project reference
  const dbRef = extractSupabaseProjectRef(databaseUrl)
  if (dbRef && dbRef !== APPROVED_STAGING_REF) {
    throw new Error(
      `[FAIL-CLOSED TEST GUARD] DATABASE_URL points to unauthorized project "${dbRef}". Expected staging reference "${APPROVED_STAGING_REF}".`
    )
  }

  return {
    valid: true,
    projectRef: extractedRef,
    isStaging: true,
  }
}

/**
 * Validates backend runtime startup configuration before database connection.
 *
 * @param {Object} [envVars=process.env]
 * @throws {Error}
 */
export function assertRuntimeEnvironmentSafety(envVars = process.env) {
  const isStaging = envVars.APP_ENV === 'staging' || envVars.NODE_ENV === 'staging'
  const isProd = envVars.NODE_ENV === 'production'

  const supabaseUrl = envVars.SUPABASE_URL || ''
  const databaseUrl = envVars.DATABASE_URL || ''

  if (isStaging) {
    const extractedRef = extractSupabaseProjectRef(supabaseUrl)
    if (extractedRef === KNOWN_PRIMARY_REF || supabaseUrl.includes(KNOWN_PRIMARY_REF) || databaseUrl.includes(KNOWN_PRIMARY_REF)) {
      throw new Error(
        `[RUNTIME SAFETY GUARD] Primary project reference ("${KNOWN_PRIMARY_REF}") detected while running in staging mode! Aborting startup.`
      )
    }
    if (extractedRef && extractedRef !== APPROVED_STAGING_REF) {
      throw new Error(
        `[RUNTIME SAFETY GUARD] Staging environment requires reference "${APPROVED_STAGING_REF}", but found "${extractedRef}". Aborting startup.`
      )
    }
  }

  // When running tests, delegate to strict test guard
  if (envVars.NODE_ENV === 'test' || process.env.NODE_ENV === 'test') {
    assertTestEnvironmentSafety(envVars)
  }

  return { valid: true, isStaging, isProd }
}
