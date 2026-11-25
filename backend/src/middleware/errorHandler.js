import { env } from '../config/env.js'

/**
 * Redacts secrets, tokens, passwords, and database URIs from log strings.
 *
 * @param {string} str
 * @returns {string}
 */
export function sanitizeLogString(str) {
  if (typeof str !== 'string') return String(str)
  return str
    .replace(/(postgres(?:ql)?:\/\/[^:]+:)[^@]+(@)/gi, '$1[REDACTED]$2')
    .replace(/(Bearer\s+)[A-Za-z0-9_\-\.]+/gi, '$1[REDACTED]')
    .replace(/(AIza[0-9A-Za-z-_]{20,60})/g, '[REDACTED_GEMINI_KEY]')
    .replace(/(sbp_[a-zA-Z0-9]+)/g, '[REDACTED_SUPABASE_KEY]')
    .replace(/(password["':\s]+)[^"',\s}]+/gi, '$1[REDACTED]')
    .replace(/(secret["':\s]+)[^"',\s}]+/gi, '$1[REDACTED]')
}

/**
 * Recursively sanitizes objects to mask sensitive fields.
 *
 * @param {any} obj
 * @param {number} depth
 * @returns {any}
 */
export function sanitizeLogObject(obj, depth = 0) {
  if (depth > 5 || obj === null || typeof obj !== 'object') {
    return typeof obj === 'string' ? sanitizeLogString(obj) : obj
  }

  if (Array.isArray(obj)) {
    return obj.map((item) => sanitizeLogObject(item, depth + 1))
  }

  const SENSITIVE_KEYS = new Set([
    'password', 'token', 'secret', 'authorization', 'cookie',
    'apikey', 'api_key', 'gemini_api_key', 'supabase_service_role_key',
    'service_role_key', 'service_role', 'connectionstring', 'database_url',
  ])

  const sanitized = {}
  for (const [key, val] of Object.entries(obj)) {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) {
      sanitized[key] = '[REDACTED]'
    } else if (typeof val === 'object') {
      sanitized[key] = sanitizeLogObject(val, depth + 1)
    } else if (typeof val === 'string') {
      sanitized[key] = sanitizeLogString(val)
    } else {
      sanitized[key] = val
    }
  }
  return sanitized
}

/**
 * Central Express error handler.
 * Masks sensitive information in production, preserves requestId, and logs sanitized errors.
 */
export function errorHandler(err, req, res, next) {
  const status = Number(err.status ?? err.statusCode ?? 500)
  const is5xx = status >= 500
  const isProd = process.env.NODE_ENV === 'production' || env.NODE_ENV === 'production'
  const requestId = req?.id || req?.headers?.['x-request-id'] || null

  // Sanitize and log error
  const logPrefix = `[Error][${requestId || 'no-id'}][${req?.method || 'N/A'} ${req?.originalUrl || 'N/A'}]`
  const sanitizedMessage = sanitizeLogString(err.message || 'Unknown error')

  if (process.env.NODE_ENV !== 'test') {
    if (is5xx) {
      console.error(`${logPrefix} ${status} - ${sanitizedMessage}`)
      if (err.stack) {
        console.error(sanitizeLogString(err.stack))
      }
    } else {
      console.warn(`${logPrefix} ${status} - ${sanitizedMessage}`)
    }
  }

  // Determine client-facing error message
  // In production, never leak internal 500 details, raw database errors, or stacks
  let message = err.message ?? 'Internal server error'
  if (isProd && is5xx && !err.isOperational) {
    message = 'Internal server error'
  }

  const payload = {
    error: message,
    requestId,
  }

  if (err.code) {
    payload.code = err.code
  }

  if (err.details && !isProd) {
    payload.details = sanitizeLogObject(err.details)
  } else if (err.details && isProd && !is5xx) {
    // In production, only include details for client errors (4xx) if safe
    payload.details = sanitizeLogObject(err.details)
  }

  res.status(status).json(payload)
}
