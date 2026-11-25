/**
 * Option B Routine Security Linter
 *
 * Enforces the ToolForge PostgreSQL routine security policy:
 * In PostgreSQL, the engine's built-in acldefault() automatically grants EXECUTE TO PUBLIC
 * on newly created functions and procedures.
 *
 * Therefore, every application migration that introduces a routine targeting schema 'public'
 * (either explicitly qualified as public.func or unqualified func) MUST include an explicit
 * REVOKE statement stripping execution rights from PUBLIC, anon, and authenticated:
 *
 * Example compliant statement:
 *   REVOKE ALL ON FUNCTION public.my_routine(int) FROM PUBLIC, anon, authenticated;
 *   -- or
 *   REVOKE EXECUTE ON ROUTINE public.my_routine FROM anon, authenticated, PUBLIC;
 */

import fs from 'fs'
import path from 'path'

/**
 * Strips comments from SQL text:
 * - Line comments: -- ...
 * - Block comments: /* ... * /
 *
 * @param {string} sql
 * @returns {string}
 */
export function stripComments(sql) {
  if (!sql) return ''
  // 1. Strip block comments
  let clean = sql.replace(/\/\*[\s\S]*?\*\//g, ' ')
  // 2. Strip line comments
  clean = clean.replace(/--.*$/gm, ' ')
  return clean
}

/**
 * Normalizes an SQL identifier (strips quotes and converts to lowercase)
 *
 * @param {string} ident
 * @returns {string}
 */
export function normalizeIdentifier(ident) {
  if (!ident) return ''
  return ident.replace(/"/g, '').trim().toLowerCase()
}

/**
 * Parses all routine declarations from SQL text and validates that each routine
 * targeting schema 'public' (or unqualified) is accompanied by an explicit REVOKE
 * from PUBLIC, anon, and authenticated.
 *
 * @param {string} sqlContent - raw SQL text
 * @param {string} [fileName='inline'] - file name for error reporting
 * @returns {{ valid: boolean, errors: string[], routines: Array<{ name: string, schema: string, type: string, isCompliant: boolean, reason?: string }> }}
 */
export function lintRoutineSecurity(sqlContent, fileName = 'inline') {
  const cleanSql = stripComments(sqlContent)
  const errors = []
  const routines = []

  // Regex to match CREATE [OR REPLACE] (FUNCTION|PROCEDURE) name ( args )
  // Handles multiline declarations, quoted identifiers, spaces around dot, and optional schema qualification.
  const routineRegex = /CREATE\s+(?:OR\s+REPLACE\s+)?(FUNCTION|PROCEDURE)\s+((?:"[^"]+"|[a-zA-Z0-9_]+)(?:\s*\.\s*(?:"[^"]+"|[a-zA-Z0-9_]+))?)\s*\(([\s\S]*?)\)/gi

  let match
  while ((match = routineRegex.exec(cleanSql)) !== null) {
    const routineType = match[1].toUpperCase()
    const rawFullName = match[2].trim()
    const rawArgs = match[3].trim()

    const parts = rawFullName.split(/\s*\.\s*/)
    let schemaName = 'public' // Default to public for unqualified names
    let routineName = rawFullName

    if (parts.length === 2) {
      schemaName = normalizeIdentifier(parts[0])
      routineName = normalizeIdentifier(parts[1])
    } else {
      routineName = normalizeIdentifier(parts[0])
    }

    // Only routines targeting schema 'public' (or unqualified) require ToolForge public API shielding.
    // Internal routines in auth, extensions, vault, or storage are exempt from public API shielding.
    if (schemaName !== 'public') {
      routines.push({
        name: routineName,
        schema: schemaName,
        type: routineType,
        isCompliant: true,
        reason: `Exempt (schema '${schemaName}' is not public)`,
      })
      continue
    }

    // Check for explicit REVOKE statement covering this routine
    // Syntax supported:
    // REVOKE [ALL [PRIVILEGES] | EXECUTE] ON [FUNCTION | PROCEDURE | ROUTINE] [public.]<name>[(args)] FROM ...
    const hasRevoke = checkRoutineRevocation(cleanSql, routineName)

    if (!hasRevoke.compliant) {
      const err = `[RoutineSecurityViolation] In ${fileName}: Routine "${schemaName}.${routineName}" is missing mandatory explicit REVOKE. ${hasRevoke.reason}`
      errors.push(err)
      routines.push({
        name: routineName,
        schema: schemaName,
        type: routineType,
        isCompliant: false,
        reason: hasRevoke.reason,
      })
    } else {
      routines.push({
        name: routineName,
        schema: schemaName,
        type: routineType,
        isCompliant: true,
      })
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    routines,
  }
}

/**
 * Checks whether SQL text contains an explicit REVOKE statement targeting the specified routine name
 * and revoking privileges from PUBLIC, anon, and authenticated.
 *
 * @param {string} cleanSql
 * @param {string} routineName (normalized lowercase without quotes)
 * @returns {{ compliant: boolean, reason?: string }}
 */
function checkRoutineRevocation(cleanSql, routineName) {
  // Regex finding all REVOKE statements targeting routines:
  // REVOKE ... ON (FUNCTION|PROCEDURE|ROUTINE) ... FROM ... ;
  const revokeRegex = /REVOKE\s+(?:ALL(?:\s+PRIVILEGES)?|EXECUTE)\s+ON\s+(?:FUNCTION|PROCEDURE|ROUTINE)\s+([^;]+?)\s+FROM\s+([^;]+?);/gi

  let revokeMatch
  let foundMatchingRoutine = false
  let missingRoles = []

  while ((revokeMatch = revokeRegex.exec(cleanSql)) !== null) {
    const rawTarget = revokeMatch[1].trim()
    const rawRoles = revokeMatch[2].trim()

    // Extract target name (stripping optional schema and arguments)
    // Examples: public.calc_metric(int), "public"."calc_metric", calc_metric
    const targetNamePart = rawTarget.split('(')[0].trim()
    const targetParts = targetNamePart.split(/\s*\.\s*/)
    const normalizedTargetName = normalizeIdentifier(targetParts.pop())

    if (normalizedTargetName === routineName) {
      foundMatchingRoutine = true

      // Verify that the FROM clause includes PUBLIC, anon, AND authenticated
      const normalizedRoles = rawRoles.toLowerCase()
      const hasPublic = /\bpublic\b/.test(normalizedRoles)
      const hasAnon = /\banon\b/.test(normalizedRoles)
      const hasAuthenticated = /\bauthenticated\b/.test(normalizedRoles)

      if (hasPublic && hasAnon && hasAuthenticated) {
        return { compliant: true }
      }

      const missing = []
      if (!hasPublic) missing.push('PUBLIC')
      if (!hasAnon) missing.push('anon')
      if (!hasAuthenticated) missing.push('authenticated')
      missingRoles = missing
    }
  }

  if (foundMatchingRoutine) {
    return {
      compliant: false,
      reason: `Found REVOKE for "${routineName}", but FROM clause is missing mandatory roles: ${missingRoles.join(', ')}.`,
    }
  }

  return {
    compliant: false,
    reason: `Zero matching REVOKE statements found for routine "${routineName}". Expected: REVOKE ALL ON FUNCTION public.${routineName}(...) FROM PUBLIC, anon, authenticated;`,
  }
}

/**
 * Scans all migration SQL files in a directory and verifies routine security compliance.
 *
 * @param {string} migrationsDir
 * @returns {{ valid: boolean, scannedFiles: number, errors: string[], routines: Array<any> }}
 */
export function lintMigrationsDirectory(migrationsDir) {
  const files = fs.readdirSync(migrationsDir).filter(f => f.endsWith('.sql')).sort()
  let allValid = true
  const allErrors = []
  const allRoutines = []

  for (const file of files) {
    const filePath = path.join(migrationsDir, file)
    const content = fs.readFileSync(filePath, 'utf8')
    const result = lintRoutineSecurity(content, file)

    if (!result.valid) {
      allValid = false
      allErrors.push(...result.errors)
    }
    allRoutines.push(...result.routines.map(r => ({ ...r, file })))
  }

  return {
    valid: allValid,
    scannedFiles: files.length,
    errors: allErrors,
    routines: allRoutines,
  }
}
