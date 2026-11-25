import crypto from 'crypto'
import { query } from '../config/database.js'

const IDEMPOTENCY_KEY_REGEX = /^[a-zA-Z0-9_\-\:\.]{1,128}$/
const STALE_IN_PROGRESS_TIMEOUT_MS = 2 * 60 * 1000 // 2 minutes

/**
 * Computes deterministic SHA-256 hash of a JSON payload.
 *
 * @param {any} body
 * @returns {string}
 */
export function hashPayload(body) {
  const normalized = JSON.stringify(body || {})
  return crypto.createHash('sha256').update(normalized).digest('hex')
}

/**
 * Hooks into response completion to record outcome in idempotency_keys
 * before delivering the final HTTP response to the client.
 *
 * @param {import('express').Response} res
 * @param {string} recordId - UUID of the idempotency_keys record
 */
export function attachResponseRecorder(res, recordId) {
  const originalJson = res.json.bind(res)
  const originalStatus = res.status.bind(res)
  let statusCode = 200

  res.status = (code) => {
    statusCode = code
    return originalStatus(code)
  }

  res.json = (body) => {
    const isSuccess = statusCode >= 200 && statusCode < 400
    const finalStatus = isSuccess ? 'completed' : 'failed'

    // Persist response body and status before sending HTTP response to client
    query(
      `UPDATE idempotency_keys
       SET status = $1, response_status = $2, response_body = $3, updated_at = NOW()
       WHERE id = $4`,
      [finalStatus, statusCode, JSON.stringify(body || {}), recordId]
    )
      .then(() => {
        originalJson(body)
      })
      .catch((err) => {
        console.error('[Idempotency] Failed to record response:', err.message)
        // Ensure client still receives the response even if cache persistence fails
        originalJson(body)
      })

    return res
  }
}

/**
 * Express middleware factory for execution idempotency.
 *
 * @param {Object} options
 * @param {string} options.resourceType - 'tool' | 'workflow' | 'agent'
 * @param {Function} [options.getResourceId] - (req) => UUID
 * @returns {Function} Express middleware
 */
export function executionIdempotency({ resourceType, getResourceId }) {
  return async function idempotencyMiddleware(req, res, next) {
    const rawKey = req.headers['idempotency-key']

    // 1. If header is omitted, continue with standard non-idempotent execution
    if (!rawKey) {
      return next()
    }

    // 2. Validate header format & length
    const key = typeof rawKey === 'string' ? rawKey.trim() : ''
    if (!IDEMPOTENCY_KEY_REGEX.test(key)) {
      return res.status(400).json({
        error: 'Invalid Idempotency-Key header. Must be 1-128 characters (alphanumeric, dashes, underscores, colons, dots).',
        code: 'INVALID_IDEMPOTENCY_KEY',
      })
    }

    // 3. User must be authenticated
    const userId = req.user?.id
    if (!userId) {
      return res.status(401).json({ error: 'Authentication required' })
    }

    // 4. Resolve target resource ID
    const resourceId = getResourceId ? getResourceId(req) : req.params.id || req.params.toolId
    if (!resourceId) {
      return res.status(400).json({ error: 'Target resource ID could not be determined for idempotency.' })
    }

    const requestHash = hashPayload(req.body)

    try {
      // 5. Attempt atomic lock insertion
      const insertRes = await query(
        `INSERT INTO idempotency_keys (
           user_id, idempotency_key, resource_type, resource_id, request_hash, status
         )
         VALUES ($1, $2, $3, $4, $5, 'in_progress')
         ON CONFLICT (user_id, resource_type, idempotency_key) DO NOTHING
         RETURNING *`,
        [userId, key, resourceType, resourceId, requestHash]
      )

      if (insertRes.rows.length === 1) {
        // Lock acquired!
        const recordId = insertRes.rows[0].id
        attachResponseRecorder(res, recordId)
        return next()
      }

      // 6. Existing record conflict: handle duplicate request
      const existingRes = await query(
        `SELECT * FROM idempotency_keys
         WHERE user_id = $1 AND resource_type = $2 AND idempotency_key = $3`,
        [userId, resourceType, key]
      )

      if (existingRes.rows.length === 0) {
        // Highly unexpected fallback if row vanished
        return next()
      }

      const existing = existingRes.rows[0]

      // Check payload mismatch
      if (existing.request_hash !== requestHash) {
        return res.status(409).json({
          error: 'Idempotency key was previously used with a different request payload.',
          code: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
        })
      }

      // Check status
      if (existing.status === 'in_progress') {
        const ageMs = Date.now() - new Date(existing.created_at).getTime()
        if (ageMs > STALE_IN_PROGRESS_TIMEOUT_MS) {
          // Stale in-progress execution (process crashed/timed out); allow takeover
          await query(
            `UPDATE idempotency_keys
             SET status = 'in_progress', updated_at = NOW()
             WHERE id = $1`,
            [existing.id]
          )
          attachResponseRecorder(res, existing.id)
          return next()
        }

        return res.status(409).set('Retry-After', '5').json({
          error: 'An execution with this idempotency key is currently in progress. Please wait for it to complete.',
          code: 'IDEMPOTENCY_CONCURRENT_REQUEST',
          status: 'in_progress',
        })
      }

      if (existing.status === 'completed') {
        // Return cached execution result
        res.setHeader('Idempotent-Replay', 'true')
        return res.status(existing.response_status || 200).json(existing.response_body)
      }

      if (existing.status === 'failed') {
        // If it was a client validation or 4xx error, replay it deterministically
        if (existing.response_status && existing.response_status >= 400 && existing.response_status < 500) {
          res.setHeader('Idempotent-Replay', 'true')
          return res.status(existing.response_status).json(existing.response_body)
        }

        // For transient 5xx or server failures, allow retry with same key
        await query(
          `UPDATE idempotency_keys
           SET status = 'in_progress', updated_at = NOW()
           WHERE id = $1`,
          [existing.id]
        )
        attachResponseRecorder(res, existing.id)
        return next()
      }

      // Fallback
      return next()
    } catch (err) {
      console.error('[Idempotency] Error processing idempotency key:', err.message)
      return next(err)
    }
  }
}
