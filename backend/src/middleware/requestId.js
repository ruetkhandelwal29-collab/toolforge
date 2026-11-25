import crypto from 'crypto'

/**
 * Middleware that assigns a unique request ID to each incoming HTTP request.
 * Propagates existing X-Request-Id header if present and valid, or generates a UUIDv4.
 */
export function requestIdMiddleware(req, res, next) {
  const incomingId = req.headers['x-request-id']
  
  // Use incoming ID if safe (non-empty string <= 64 chars, alphanumeric/dashes/underscores)
  const id = (typeof incomingId === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(incomingId))
    ? incomingId
    : crypto.randomUUID()

  req.id = id
  res.setHeader('X-Request-Id', id)
  next()
}
