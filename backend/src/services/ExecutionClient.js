import crypto from 'crypto'
import { env } from '../config/env.js'
import { validateRpcSecret } from '../config/rpcSecret.js'

export const INTERNAL_RPC_VERSION = 'V1'
export const DEFAULT_INTERNAL_AUDIENCE = 'toolforge-executor'

/**
 * Probes the isolated executor worker's /internal/health endpoint.
 *
 * @param {string} executorUrl - Base URL of the executor (e.g. 'http://localhost:4001')
 * @param {Object} [options]
 * @param {number} [options.timeoutMs=3000] - Bounded probe timeout
 * @param {Function} [options.fetchImpl=globalThis.fetch] - Custom fetch implementation
 * @returns {Promise<{
 *   ok: boolean,
 *   status: string,
 *   service?: string,
 *   uptime?: number,
 *   timestamp?: string,
 *   latencyMs?: number,
 *   statusCode?: number,
 *   error?: string,
 *   code?: string
 * }>}
 */
export async function checkExecutorHealth(executorUrl, options = {}) {
  const timeoutMs = Math.max(50, Number(options.timeoutMs) || 3000)
  const fetchImpl = options.fetchImpl || globalThis.fetch
  const normalizedUrl = (executorUrl || 'http://localhost:4001').replace(/\/+$/, '')
  const endpoint = `${normalizedUrl}/internal/health`

  const controller = new AbortController()
  const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs)
  const startTime = Date.now()

  try {
    const response = await fetchImpl(endpoint, {
      method: 'GET',
      headers: { 'Accept': 'application/json' },
      signal: controller.signal,
    })

    const latencyMs = Date.now() - startTime

    if (!response.ok) {
      return {
        ok: false,
        status: 'unhealthy',
        statusCode: response.status,
        error: `Executor returned HTTP ${response.status}`,
        code: 'EXECUTOR_HTTP_ERROR',
        latencyMs,
      }
    }

    // Read body while timeout timer is STILL active (protects against stalled body transfer)
    let rawText
    try {
      if (typeof response.text === 'function') {
        rawText = await response.text()
      } else if (typeof response.json === 'function') {
        const jsonVal = await response.json()
        rawText = typeof jsonVal === 'object' ? JSON.stringify(jsonVal) : String(jsonVal)
      } else {
        rawText = ''
      }
    } catch (bodyErr) {
      if (controller.signal.aborted || bodyErr.name === 'AbortError') {
        return {
          ok: false,
          status: 'timeout',
          error: `Executor health check timed out after ${timeoutMs}ms (stalled response body)`,
          code: 'EXECUTOR_TIMEOUT',
          latencyMs: Date.now() - startTime,
        }
      }
      if (bodyErr instanceof SyntaxError || bodyErr.name === 'SyntaxError') {
        return {
          ok: false,
          status: 'invalid_response',
          statusCode: response.status,
          error: 'Executor returned invalid JSON',
          code: 'EXECUTOR_INVALID_RESPONSE',
          latencyMs: Date.now() - startTime,
        }
      }
      return {
        ok: false,
        status: 'invalid_response',
        statusCode: response.status,
        error: `Failed to read executor response body: ${bodyErr.message}`,
        code: 'EXECUTOR_READ_ERROR',
        latencyMs: Date.now() - startTime,
      }
    }

    // Parse JSON while still within timed execution block
    let data
    try {
      data = JSON.parse(rawText)
    } catch {
      return {
        ok: false,
        status: 'invalid_response',
        statusCode: response.status,
        error: 'Executor returned invalid JSON',
        code: 'EXECUTOR_INVALID_RESPONSE',
        latencyMs: Date.now() - startTime,
      }
    }

    if (!data || typeof data !== 'object' || data.status !== 'ok') {
      return {
        ok: false,
        status: 'invalid_response',
        statusCode: response.status,
        error: 'Executor response did not contain status: "ok"',
        code: 'EXECUTOR_INVALID_PAYLOAD',
        latencyMs: Date.now() - startTime,
      }
    }

    return {
      ok: true,
      status: 'ok',
      service: data.service || 'toolforge-executor',
      uptime: typeof data.uptime === 'number' ? data.uptime : undefined,
      timestamp: data.timestamp || new Date().toISOString(),
      latencyMs: Date.now() - startTime,
    }
  } catch (err) {
    const latencyMs = Date.now() - startTime

    if (err.name === 'AbortError' || controller.signal.aborted) {
      return {
        ok: false,
        status: 'timeout',
        error: `Executor health check timed out after ${timeoutMs}ms`,
        code: 'EXECUTOR_TIMEOUT',
        latencyMs,
      }
    }

    if (err.cause?.code === 'ECONNREFUSED' || err.message?.includes('ECONNREFUSED') || err.message?.includes('fetch failed')) {
      return {
        ok: false,
        status: 'unreachable',
        error: 'Executor connection refused',
        code: 'EXECUTOR_UNREACHABLE',
        latencyMs,
      }
    }

    return {
      ok: false,
      status: 'error',
      error: err.message || 'Executor health check failed',
      code: 'EXECUTOR_CHECK_ERROR',
      latencyMs,
    }
  } finally {
    clearTimeout(timeoutHandle)
  }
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
 * Execution Client for the API Gateway.
 *
 * Dispatches authorized execution requests to the isolated Executor Worker
 * over the authenticated internal transport.
 *
 * ARCHITECTURAL NOTICE:
 * Shared HMAC provides transport authentication between the API and Worker processes.
 * It proves that the request was dispatched by a caller holding the shared secret,
 * but does NOT constitute independent cryptographic user authorization.
 *
 * The API Gateway process does NOT import GeminiProvider or own Gemini API keys.
 */
export class ExecutionClient {
  constructor(options = {}) {
    const isTest = process.env.NODE_ENV === 'test'
    this.executorUrl = options.executorUrl || env.INTERNAL_EXECUTOR_URL || 'http://localhost:4001'
    const rawSecret = options.rpcSecret || env.INTERNAL_RPC_SECRET || (isTest ? 'test-internal-rpc-secret-32-chars-long-abc' : '')
    this.rpcSecret = validateRpcSecret(rawSecret, isTest)
    this.timeoutMs = options.timeoutMs || 35000
    this.fetchImpl = options.fetchImpl || globalThis.fetch
    this.audience = options.audience || DEFAULT_INTERNAL_AUDIENCE
  }

  /**
   * Probes the health of the isolated executor service.
   *
   * @param {Object} [options]
   * @param {number} [options.timeoutMs=3000]
   * @returns {Promise<Object>} Structured health result
   */
  async checkHealth(options = {}) {
    return checkExecutorHealth(this.executorUrl, {
      fetchImpl: this.fetchImpl,
      timeoutMs: options.timeoutMs || 3000,
      ...options,
    })
  }

  /**
   * Computes deterministic canonical HMAC-SHA256 signature for internal dispatch.
   */
  computeSignature({
    method = 'POST',
    path = '/internal/execute',
    timestamp,
    nonce,
    audience = this.audience,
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
    const signature = crypto.createHmac('sha256', this.rpcSecret).update(canonicalMessage).digest('hex')
    return { signature, bodyHash, canonicalMessage }
  }

  /**
   * Dispatches an execution request to the isolated executor service.
   *
   * @param {Object} executionPayload
   * @returns {Promise<Object>} Execution outcome
   */
  async dispatchExecution(executionPayload) {
    const timestamp = Date.now().toString()
    const nonce = crypto.randomUUID()
    const correlationId = executionPayload.correlationId || crypto.randomUUID()
    const path = '/internal/execute'
    const method = 'POST'
    const rawBody = JSON.stringify(executionPayload)

    const { signature } = this.computeSignature({
      method,
      path,
      timestamp,
      nonce,
      audience: this.audience,
      body: rawBody,
    })

    const controller = new AbortController()
    const timeoutHandle = setTimeout(() => controller.abort(), this.timeoutMs)

    try {
      const response = await this.fetchImpl(`${this.executorUrl}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'x-internal-signature': signature,
          'x-internal-timestamp': timestamp,
          'x-internal-nonce': nonce,
          'x-internal-audience': this.audience,
          'x-correlation-id': correlationId,
        },
        body: rawBody,
        signal: controller.signal,
      })

      clearTimeout(timeoutHandle)

      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        const error = new Error(data.error || `Executor returned HTTP ${response.status}`)
        error.status = response.status
        error.code = data.code || 'EXECUTOR_ERROR'
        error.details = data
        throw error
      }

      return data
    } catch (err) {
      clearTimeout(timeoutHandle)

      if (err.name === 'AbortError') {
        const timeoutErr = new Error('Execution request timed out waiting for executor response.')
        timeoutErr.status = 504
        timeoutErr.code = 'EXECUTOR_TIMEOUT'
        throw timeoutErr
      }

      if (err.cause?.code === 'ECONNREFUSED' || err.message?.includes('fetch failed')) {
        const unavailableErr = new Error('AI execution service is temporarily unreachable. Please try again shortly.')
        unavailableErr.status = 503
        unavailableErr.code = 'EXECUTOR_UNAVAILABLE'
        throw unavailableErr
      }

      throw err
    }
  }

  /**
   * Higher-level tool execution interface matching API Gateway contract.
   *
   * @param {string} toolId
   * @param {string} userId
   * @param {Object} inputs
   * @param {Object} [toolSpec]
   * @returns {Promise<Object>} Formatted API response
   */
  async execute(toolId, userId, inputs = {}, toolSpec = null) {
    if (!toolId) {
      const err = new Error('Tool ID is required')
      err.status = 400
      throw err
    }
    if (!userId) {
      const err = new Error('User ID is required')
      err.status = 401
      throw err
    }

    // When toolSpec is provided (e.g. from DB or caller), forward it;
    // Otherwise provide safe defaults for testing / mock mode
    const payload = {
      toolId,
      runId: toolSpec?.runId || `run-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
      provider: toolSpec?.provider || 'gemini',
      model: toolSpec?.model || 'gemini-1.5-flash',
      promptTemplate: toolSpec?.prompt_template || 'Analyze the input: {{input}}',
      config: toolSpec?.config || {},
      inputSchema: toolSpec?.input_schema || [],
      inputs,
      context: { userId },
    }

    const result = await this.dispatchExecution(payload)

    return {
      runId: result.runId,
      output: result.output,
      tokensUsed: result.tokensUsed || 0,
      creditsCharged: toolSpec?.credits_per_run || 0,
      remainingCredits: null, // Populated by database ledger in later stage
      model: result.model || payload.model,
    }
  }
}

export const executionClient = new ExecutionClient()
