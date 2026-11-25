/**
 * Shared RPC Secret Validation Utility.
 *
 * Side-effect-free module for validating the internal HMAC-SHA256 secret
 * shared between the API Gateway and the Isolated Executor Worker.
 *
 * SAFETY INVARIANT:
 * Strictly zero database dependencies, zero API environment schema validation,
 * zero environment file loading side-effects.
 */

// Insecure development defaults that are strictly forbidden in non-test execution
export const DISALLOWED_INSECURE_RPC_SECRETS = new Set([
  'dev-internal-rpc-secret-12345678',
  'dev-mock-signing-key-12345678901234567890',
  'password',
  'changeme',
  '12345678901234567890123456789012',
])

/**
 * Determines whether the current process is executing within a test harness.
 *
 * @param {Object} [envVars=process.env]
 * @returns {boolean}
 */
export function isTestExecution(envVars = process.env) {
  if (envVars !== process.env) {
    return envVars.NODE_ENV === 'test'
  }
  return (
    process.env.NODE_ENV === 'test' ||
    process.execArgv.includes('--test') ||
    process.argv.some(a => typeof a === 'string' && (a.includes('--test') || a.endsWith('.test.js')))
  )
}

/**
 * Validates the internal RPC shared secret format and rejects known weak patterns.
 *
 * NOTE ON CRYPTOGRAPHIC ENTROPY:
 * Structural validation enforces minimum length (>= 32 characters) and rejects known
 * insecure defaults and trivially repetitive patterns. True cryptographic randomness
 * cannot be reliably inferred from arbitrary secret text; it is guaranteed by adhering
 * to the sanctioned CSPRNG generation procedure (e.g. crypto.randomBytes(32).toString('hex')).
 *
 * @param {string} [secret]
 * @param {boolean} [isTest]
 * @returns {string} Validated secret
 */
export function validateRpcSecret(secret, isTest = isTestExecution()) {
  if (isTest) {
    return secret || 'test-internal-rpc-secret-32-chars-long-abc'
  }

  if (!secret || typeof secret !== 'string' || secret.trim() === '') {
    throw new Error('[SECURITY FATAL] INTERNAL_RPC_SECRET is required. Refusing to start without transport authentication secret.')
  }

  const trimmed = secret.trim()

  if (trimmed.length < 32) {
    throw new Error(`[SECURITY FATAL] INTERNAL_RPC_SECRET must be at least 32 characters long (received ${trimmed.length}).`)
  }

  if (DISALLOWED_INSECURE_RPC_SECRETS.has(trimmed) || /^(.)\1+$/.test(trimmed)) {
    throw new Error('[SECURITY FATAL] INTERNAL_RPC_SECRET is weak or uses a disallowed predictable default.')
  }

  return trimmed
}
