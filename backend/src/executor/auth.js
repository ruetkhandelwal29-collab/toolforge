import crypto from 'crypto'
import { executorConfig } from './config.js'
import { validateRpcSecret } from '../config/rpcSecret.js'

export const INTERNAL_RPC_VERSION = 'V1'
export const DEFAULT_INTERNAL_AUDIENCE = 'toolforge-executor'

const MAX_TIMESTAMP_DRIFT_MS = 60 * 1000 // 60 seconds
const NONCE_CACHE_TTL_MS = 5 * 60 * 1000 // 5 minutes

// Strict UUIDv4/v1/v5 format validation regex
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
// Strict 64-character hexadecimal SHA-256 signature regex
const HEX_64_REGEX = /^[0-9a-f]{64}$/i

let maxNonceCacheSize = Number(process.env.MAX_NONCE_CACHE_SIZE || executorConfig.MAX_NONCE_CACHE_SIZE || 10000)

// In-memory nonce cache for process-local single-instance replay protection
const consumedNonces = new Map()

/**
 * Periodically prunes expired nonces to keep memory bounded.
 */
function pruneExpiredNonces(limit = 1000) {
  const now = Date.now()
  let count = 0
  for (const [nonce, expiresAt] of consumedNonces.entries()) {
    if (expiresAt <= now) {
      consumedNonces.delete(nonce)
      count++
      if (count >= limit) break
    }
  }
  return count
}

setInterval(() => {
  pruneExpiredNonces(2000)
}, 60 * 1000).unref()

export function getMaxNonceCacheSize() {
  return maxNonceCacheSize
}

export function setMaxNonceCacheSize(size) {
  maxNonceCacheSize = Math.max(1, Number(size) || 10000)
}

/**
 * Builds the canonical message string to sign.
 *
 * Canonical representation:
 * V1
 * <METHOD>
 * <PATH>
 * <TIMESTAMP>
 * <NONCE>
 * <AUDIENCE>
 * <BODY_HASH_SHA256>
 */
export function buildCanonicalMessage({
  method = 'POST',
  path = '/internal/execute',
  timestamp,
  nonce,
  audience = DEFAULT_INTERNAL_AUDIENCE,
  bodyHash,
}) {
  return [
    INTERNAL_RPC_VERSION,
    method.toUpperCase(),
    path,
    String(timestamp),
    nonce,
    audience,
    bodyHash,
  ].join('\n')
}

/**
 * Computes deterministic canonical HMAC-SHA256 signature for internal RPC dispatch.
 *
 * @param {string} secret
 * @param {Object} params
 * @returns {string} Hex-encoded HMAC signature
 */
export function computeInternalSignature(secret, {
  method = 'POST',
  path = '/internal/execute',
  timestamp,
  nonce,
  audience = DEFAULT_INTERNAL_AUDIENCE,
  body,
}) {
  const rawBodyString = typeof body === 'string' ? body : JSON.stringify(body || {})
  const bodyHash = crypto.createHash('sha256').update(rawBodyString).digest('hex')
  const canonicalMessage = buildCanonicalMessage({
    method,
    path,
    timestamp,
    nonce,
    audience,
    bodyHash,
  })
  return crypto.createHmac('sha256', secret).update(canonicalMessage).digest('hex')
}

/**
 * Express middleware that authenticates incoming internal dispatch requests.
 *
 * ARCHITECTURAL CLASSIFICATION & LIMITATION:
 * This middleware enforces shared HMAC transport authentication between the API Gateway
 * and the Executor Worker. It guarantees that the caller holds the shared secret, that the
 * request method, path, and body have not been tampered with in transit, and that the request
 * has not been replayed within the timestamp window.
 *
 * It does NOT constitute independent user authorization. An adversary with access to
 * INTERNAL_RPC_SECRET can dispatch execution requests under any user ID.
 *
 * Distributed deployment notice:
 * The in-memory nonce cache provides single-instance process-local replay protection.
 * A persistent shared store (e.g., Redis or database-backed nonce ledger) is a strict
 * prerequisite for horizontally scaled or multi-instance deployments.
 */
export function internalAuthMiddleware(req, res, next) {
  const signature = req.headers['x-internal-signature']
  const timestampHeader = req.headers['x-internal-timestamp']
  const nonce = req.headers['x-internal-nonce']
  const audience = req.headers['x-internal-audience'] || DEFAULT_INTERNAL_AUDIENCE

  if (!signature || !timestampHeader || !nonce) {
    return res.status(401).json({
      error: 'Missing internal authentication headers (x-internal-signature, x-internal-timestamp, x-internal-nonce required).',
      code: 'MISSING_INTERNAL_AUTH',
    })
  }

  // Strict format validation on signature before processing
  if (!HEX_64_REGEX.test(signature)) {
    return res.status(400).json({
      error: 'Malformed x-internal-signature header. Must be 64-character hexadecimal SHA-256 HMAC.',
      code: 'MALFORMED_SIGNATURE',
    })
  }

  // Strict format validation on nonce
  if (!UUID_REGEX.test(nonce)) {
    return res.status(400).json({
      error: 'Malformed x-internal-nonce header. Must be a valid UUID.',
      code: 'MALFORMED_NONCE',
    })
  }

  const timestamp = Number(timestampHeader)
  if (isNaN(timestamp) || !Number.isInteger(timestamp)) {
    return res.status(400).json({
      error: 'Invalid x-internal-timestamp header. Must be integer milliseconds.',
      code: 'INVALID_TIMESTAMP',
    })
  }

  // Step 2: Freshness validation (reject expired requests or clock drift > 60s)
  const now = Date.now()
  if (Math.abs(now - timestamp) > MAX_TIMESTAMP_DRIFT_MS) {
    return res.status(401).json({
      error: 'Internal request expired or clock drift exceeds permitted 60-second window.',
      code: 'EXPIRED_INTERNAL_AUTH',
    })
  }

  // Step 3: Signature reconstruction & timing-safe verification
  // (Executed BEFORE nonce cache reservation to prevent invalid signatures from exhausting capacity)
  const isTest = process.env.NODE_ENV === 'test'
  const rawSecret = process.env.INTERNAL_RPC_SECRET || executorConfig.INTERNAL_RPC_SECRET
  let secret
  try {
    secret = validateRpcSecret(rawSecret, isTest)
  } catch (err) {
    return res.status(500).json({
      error: 'Internal executor configuration error: authentication secret is invalid or missing.',
      code: 'INVALID_EXECUTOR_CONFIG',
    })
  }

  // Derive request path bound to canonical signature (normalized without trailing slashes)
  const rawPath = req.originalUrl
    ? req.originalUrl.split('?')[0]
    : (req.baseUrl ? (req.baseUrl + (req.path === '/' ? '' : req.path)) : (req.path || req.url || '/internal/execute'))
  const targetPath = rawPath.replace(/\/+$/, '') || '/'
  const expectedSignature = computeInternalSignature(secret, {
    method: req.method,
    path: targetPath,
    timestamp,
    nonce,
    audience,
    body: req.body,
  })

  // Timing-safe constant-time signature comparison
  let isValid = false
  try {
    isValid = crypto.timingSafeEqual(
      Buffer.from(signature, 'hex'),
      Buffer.from(expectedSignature, 'hex')
    )
  } catch {
    isValid = false
  }

  if (!isValid) {
    return res.status(403).json({
      error: 'Invalid internal RPC signature. Verification failed.',
      code: 'INVALID_INTERNAL_SIGNATURE',
    })
  }

  // Step 4: Nonce reservation & replay protection (ONLY after valid signature verification)
  // Check if nonce was already consumed
  if (consumedNonces.has(nonce)) {
    return res.status(409).json({
      error: 'Replayed internal request detected. Nonce has already been consumed.',
      code: 'REPLAYED_INTERNAL_REQUEST',
    })
  }

  // Check bounded cache capacity for valid requests
  if (consumedNonces.size >= maxNonceCacheSize) {
    pruneExpiredNonces(1000)
    if (consumedNonces.size >= maxNonceCacheSize) {
      return res.status(503).json({
        error: 'Internal nonce cache capacity exceeded. Service is temporarily unable to process new requests.',
        code: 'NONCE_CACHE_EXHAUSTED',
      })
    }
  }

  // Atomically record nonce as consumed for this process
  consumedNonces.set(nonce, now + NONCE_CACHE_TTL_MS)
  req.correlationId = req.headers['x-correlation-id'] || crypto.randomUUID()
  next()
}

/**
 * Clears the in-memory nonce cache. Useful for test isolation.
 */
export function resetNonceCache() {
  consumedNonces.clear()
}
