import crypto from 'crypto'

/**
 * ============================================================================
 * CRYPTOGRAPHIC SIGNING AUTHORITY INTERFACE & SPECIFICATION
 * ============================================================================
 *
 * ARCHITECTURAL LIMITATION NOTICE:
 * An API-held HMAC key (where the API Gateway process possesses the signing secret)
 * protects strictly against SQL injection impersonation under the application database
 * role (toolforge_app). It does NOT protect against full API process compromise.
 *
 * If an attacker achieves Remote Code Execution (RCE) on the API Gateway process,
 * the attacker can read the signing secret from memory and mint arbitrary valid tickets.
 *
 * To achieve genuine defense against API compromise, the signing authority must be:
 * 1. An independent process or hardware security module (HSM).
 * 2. Directly verify the Supabase JWT independently of the API Gateway.
 * 3. Derive the authenticated principal itself.
 * 4. Issue short-lived, operation-specific signed assertions.
 * 5. Sign tickets using an asymmetric private key or secret unknown to the API Gateway.
 *
 * This module defines the interface, mock implementation, and release blocker specification.
 */

export class SigningAuthority {
  constructor(options = {}) {
    this.secret = options.secret || 'dev-mock-signing-key-12345678901234567890'
    this.issuer = options.issuer || 'toolforge-signing-authority'
    this.audience = options.audience || 'toolforge-runtime'
    this.ttlSeconds = options.ttlSeconds || 60
  }

  /**
   * Generates a signed execution ticket assertion.
   *
   * @param {Object} params
   * @param {string} params.userId - Authenticated user UUID
   * @param {string} params.toolId - Target tool UUID
   * @param {string} [params.idempotencyKey] - Optional idempotency key
   * @param {string} [params.operation] - Operation name ('start_run')
   * @returns {Object} Signed ticket payload
   */
  issueExecutionTicket({
    userId,
    toolId,
    idempotencyKey = '',
    operation = 'start_run',
  }) {
    if (!userId) throw new Error('User ID is required to issue execution ticket')
    if (!toolId) throw new Error('Tool ID is required to issue execution ticket')

    const nonce = crypto.randomUUID()
    const issuedAt = Math.floor(Date.now() / 1000)
    const expiresAt = issuedAt + this.ttlSeconds

    const canonicalMessage = `${operation}:${userId}:${toolId}:${idempotencyKey || ''}:${nonce}:${expiresAt}`
    const signature = crypto.createHmac('sha256', this.secret).update(canonicalMessage).digest('hex')

    return {
      userId,
      toolId,
      idempotencyKey,
      operation,
      nonce,
      issuedAt,
      expiresAt,
      signature,
      canonicalMessage,
    }
  }

  /**
   * Verifies an execution ticket against expected context.
   *
   * @param {Object} ticket
   * @param {Object} expected
   * @returns {boolean} True if signature, expiry, and context match
   */
  verifyTicket(ticket, expected = {}) {
    if (!ticket || !ticket.signature || !ticket.expiresAt || !ticket.nonce) {
      return false
    }

    const now = Math.floor(Date.now() / 1000)
    if (now > ticket.expiresAt) {
      return false // Expired
    }

    if (expected.userId && ticket.userId !== expected.userId) return false
    if (expected.toolId && ticket.toolId !== expected.toolId) return false
    if (expected.operation && ticket.operation !== expected.operation) return false

    const canonicalMessage = `${ticket.operation}:${ticket.userId}:${ticket.toolId}:${ticket.idempotencyKey || ''}:${ticket.nonce}:${ticket.expiresAt}`
    const expectedSignature = crypto.createHmac('sha256', this.secret).update(canonicalMessage).digest('hex')

    try {
      return crypto.timingSafeEqual(
        Buffer.from(ticket.signature, 'hex'),
        Buffer.from(expectedSignature, 'hex')
      )
    } catch {
      return false
    }
  }
}

export const signingAuthority = new SigningAuthority()
