import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  GeminiProvider,
  clampTimeoutMs,
  isTimeoutError,
  isRateLimitError,
  buildGenerationConfig,
  resolveEffectiveModel,
  MIN_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  DEFAULT_TIMEOUT_MS,
  FAST_INTERACTIVE_MODEL,
  KNOWN_SLOW_INTERACTIVE_MODELS,
} from '../src/services/ai/GeminiProvider.js'
import { errorHandler } from '../src/middleware/errorHandler.js'

describe('GeminiProvider Timeout & Error Normalization Suite', () => {
  it('1.1 clampTimeoutMs clamps extreme, zero, negative, and invalid values', () => {
    // Extreme 3,000,000ms (50 minutes) should clamp to MAX_TIMEOUT_MS (25,000ms)
    assert.equal(clampTimeoutMs(3000000), MAX_TIMEOUT_MS)
    assert.equal(clampTimeoutMs(100000), MAX_TIMEOUT_MS)

    // Below minimum should clamp to MIN_TIMEOUT_MS (5,000ms)
    assert.equal(clampTimeoutMs(500), MIN_TIMEOUT_MS)
    assert.equal(clampTimeoutMs(1), MIN_TIMEOUT_MS)

    // In-bounds values preserved
    assert.equal(clampTimeoutMs(15000), 15000)
    assert.equal(clampTimeoutMs(20000), 20000)

    // Invalid or zero values default to DEFAULT_TIMEOUT_MS (25,000ms)
    assert.equal(clampTimeoutMs(0), DEFAULT_TIMEOUT_MS)
    assert.equal(clampTimeoutMs(-5000), DEFAULT_TIMEOUT_MS)
    assert.equal(clampTimeoutMs(null), DEFAULT_TIMEOUT_MS)
    assert.equal(clampTimeoutMs(undefined), DEFAULT_TIMEOUT_MS)
    assert.equal(clampTimeoutMs('not-a-number'), DEFAULT_TIMEOUT_MS)
  })

  it('1.2 isTimeoutError correctly identifies all timeout, deadline, and abort variants', () => {
    // AbortSignal timeout
    const timeoutErr = new Error('The operation was aborted due to timeout')
    timeoutErr.name = 'TimeoutError'
    assert.equal(isTimeoutError(timeoutErr), true)

    // Generic AbortError
    const abortErr = new Error('The user aborted a request.')
    abortErr.name = 'AbortError'
    assert.equal(isTimeoutError(abortErr), true)

    // Google upstream error message: "time limit of 3000000ms reached"
    const googleTimeLimitErr = new Error('time limit of 3000000ms reached')
    assert.equal(isTimeoutError(googleTimeLimitErr), true)

    // Google DEADLINE_EXCEEDED
    const deadlineErr = new Error('DEADLINE_EXCEEDED: upstream request timeout')
    assert.equal(isTimeoutError(deadlineErr), true)

    // Status 504 / 408
    const status504Err = new Error('Gateway Timeout')
    status504Err.status = 504
    assert.equal(isTimeoutError(status504Err), true)

    const status408Err = new Error('Request Timeout')
    status408Err.status = 408
    assert.equal(isTimeoutError(status408Err), true)

    // Non-timeout errors return false
    assert.equal(isTimeoutError(new Error('Invalid argument provided')), false)
    assert.equal(isTimeoutError(new Error('SyntaxError: Unexpected token')), false)
    assert.equal(isTimeoutError(null), false)
  })

  it('1.3 isRateLimitError detects 429 and resource exhausted indicators', () => {
    const rateLimitErr = new Error('Too Many Requests')
    rateLimitErr.status = 429
    assert.equal(isRateLimitError(rateLimitErr), true)

    const exhaustedErr = new Error('RESOURCE_EXHAUSTED: quota exceeded for quota metric')
    assert.equal(isRateLimitError(exhaustedErr), true)

    assert.equal(isRateLimitError(new Error('Not found')), false)
  })

  it('1.4 GeminiProvider normalizes "time limit of 3000000ms reached" without retry', async () => {
    const provider = new GeminiProvider()
    let callCount = 0

    // Mock global fetch to return Google's upstream 504 time limit reached error
    const originalFetch = globalThis.fetch
    globalThis.fetch = async () => {
      callCount++
      return {
        ok: false,
        status: 504,
        json: async () => ({
          error: {
            code: 504,
            message: 'time limit of 3000000ms reached',
            status: 'DEADLINE_EXCEEDED',
          },
        }),
      }
    }

    try {
      await assert.rejects(
        async () => {
          await provider.run({
            model: 'gemini-3.8-flash',
            prompt: 'Test prompt',
            config: { timeoutMs: 3000000 },
          })
        },
        (err) => {
          assert.equal(err.status, 504)
          assert.equal(err.code, 'AI_TIMEOUT')
          assert.equal(err.isOperational, true)
          assert.equal(
            err.message,
            'AI provider timed out while generating output. Please try again with shorter input or select a faster model.'
          )
          assert.equal(err.originalError, 'time limit of 3000000ms reached')
          return true
        }
      )

      // CRITICAL: Request must NOT have been retried on timeout
      assert.equal(callCount, 1, 'Timed-out request must not be retried')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('1.5 GeminiProvider normalizes AbortSignal TimeoutError without retry', async () => {
    const provider = new GeminiProvider()
    let callCount = 0

    const originalFetch = globalThis.fetch
    globalThis.fetch = async () => {
      callCount++
      const timeoutErr = new Error('The operation was aborted due to timeout')
      timeoutErr.name = 'TimeoutError'
      throw timeoutErr
    }

    try {
      await assert.rejects(
        async () => {
          await provider.run({
            model: 'gemini-3.5-flash-lite',
            prompt: 'Slow prompt',
          })
        },
        (err) => {
          assert.equal(err.status, 504)
          assert.equal(err.code, 'AI_TIMEOUT')
          assert.equal(err.isOperational, true)
          assert.match(err.message, /timed out while generating output/)
          return true
        }
      )

      assert.equal(callCount, 1, 'AbortSignal timeout must not be retried')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('1.6 GeminiProvider normalizes 429 rate limit errors without retry', async () => {
    const provider = new GeminiProvider()
    let callCount = 0

    const originalFetch = globalThis.fetch
    globalThis.fetch = async () => {
      callCount++
      return {
        ok: false,
        status: 429,
        json: async () => ({
          error: {
            code: 429,
            message: 'RESOURCE_EXHAUSTED: quota exceeded',
            status: 'RESOURCE_EXHAUSTED',
          },
        }),
      }
    }

    try {
      await assert.rejects(
        async () => {
          await provider.run({
            model: 'gemini-3.8-flash',
            prompt: 'Test prompt',
          })
        },
        (err) => {
          assert.equal(err.status, 429)
          assert.equal(err.code, 'AI_RATE_LIMIT')
          assert.equal(err.isOperational, true)
          assert.match(err.message, /currently experiencing high demand/)
          return true
        }
      )

      assert.equal(callCount, 1, 'Rate-limited request must not be retried')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('1.7 GeminiProvider falls back from failed 503 model to gemini-3.5-flash-lite', async () => {
    const provider = new GeminiProvider()
    const modelsCalled = []

    const originalFetch = globalThis.fetch
    globalThis.fetch = async (url) => {
      const modelMatch = url.match(/\/models\/([^:]+):generateContent/)
      const targetModel = modelMatch ? modelMatch[1] : 'unknown'
      modelsCalled.push(targetModel)

      if (targetModel === 'gemini-3.8-flash') {
        return {
          ok: false,
          status: 503,
          json: async () => ({
            error: { code: 503, message: 'The model is overloaded. Please try again later.' },
          }),
        }
      }

      // Fallback model succeeds
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: 'Fallback output successfully generated' }] } }],
          usageMetadata: { totalTokenCount: 42 },
        }),
      }
    }

    try {
      const res = await provider.run({
        model: 'gemini-3.8-flash',
        prompt: 'Test prompt',
        config: { strictModel: true },
      })

      assert.equal(res.text, 'Fallback output successfully generated')
      assert.equal(res.tokens_used, 42)
      assert.equal(res.model, 'gemini-3.5-flash-lite')
      assert.equal(res.original_model, 'gemini-3.8-flash')
      assert.deepEqual(modelsCalled, ['gemini-3.8-flash', 'gemini-3.5-flash-lite'])
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('1.8 errorHandler preserves operational error message in production', () => {
    const originalEnv = process.env.NODE_ENV
    try {
      process.env.NODE_ENV = 'production'

      let responseStatus = null
      let responseBody = null

      const mockReq = { id: 'req-prod-test-01', method: 'POST', originalUrl: '/api/execute/tool-1' }
      const mockRes = {
        status(s) { responseStatus = s; return this },
        json(b) { responseBody = b; return this },
      }

      // Operational timeout error (status 504, isOperational: true)
      const opError = new Error('AI provider timed out while generating output. Please try again with shorter input or select a faster model.')
      opError.status = 504
      opError.code = 'AI_TIMEOUT'
      opError.isOperational = true

      errorHandler(opError, mockReq, mockRes, () => {})

      assert.equal(responseStatus, 504)
      assert.equal(responseBody.code, 'AI_TIMEOUT')
      assert.equal(
        responseBody.error,
        'AI provider timed out while generating output. Please try again with shorter input or select a faster model.'
      )

      // Conversely, non-operational unexpected 500 error MUST be masked
      const unexpected500 = new Error('database connection pool exhausted: connection refused')
      unexpected500.status = 500

      errorHandler(unexpected500, mockReq, mockRes, () => {})
      assert.equal(responseStatus, 500)
      assert.equal(responseBody.error, 'Internal server error')
    } finally {
      process.env.NODE_ENV = originalEnv
    }
  })

  it('1.9 buildGenerationConfig applies thinkingLevel: LOW to Gemini 3 models by default', () => {
    // When no thinking config is supplied, Gemini 3.8 Flash gets thinkingLevel: 'LOW'
    const flashConfig = buildGenerationConfig('gemini-3.8-flash', {})
    assert.deepEqual(flashConfig, {
      thinkingConfig: { thinkingLevel: 'LOW' },
    })

    // Gemini 3.5 Flash Lite gets thinkingLevel: 'LOW'
    const liteConfig = buildGenerationConfig('gemini-3.5-flash-lite', {})
    assert.deepEqual(liteConfig, {
      thinkingConfig: { thinkingLevel: 'LOW' },
    })

    // Other generation parameters (e.g. temperature) are preserved alongside thinkingLevel
    const mixedConfig = buildGenerationConfig('gemini-3.8-flash', { temperature: 0.7, maxOutputTokens: 1000 })
    assert.deepEqual(mixedConfig, {
      temperature: 0.7,
      maxOutputTokens: 1000,
      thinkingConfig: { thinkingLevel: 'LOW' },
    })
  })

  it('1.10 buildGenerationConfig preserves explicit user/creator thinking configuration', () => {
    // Explicit thinkingConfig preserved
    const explicitConfig = buildGenerationConfig('gemini-3.8-flash', {
      thinkingConfig: { thinkingLevel: 'HIGH' },
    })
    assert.deepEqual(explicitConfig, {
      thinkingConfig: { thinkingLevel: 'HIGH' },
    })

    // Explicit snake_case thinking_config preserved
    const explicitSnake = buildGenerationConfig('gemini-3.8-flash', {
      thinking_config: { thinking_level: 'high' },
    })
    assert.deepEqual(explicitSnake, {
      thinking_config: { thinking_level: 'high' },
    })

    // Explicit thinking object preserved
    const explicitObj = buildGenerationConfig('gemini-3.8-flash', {
      thinking: { thinking_level: 'medium' },
    })
    assert.deepEqual(explicitObj, {
      thinking: { thinking_level: 'medium' },
    })
  })

  it('1.11 buildGenerationConfig does not inject thinkingLevel on pre-Gemini 3 models', () => {
    // Legacy models (e.g. gemini-2.0-flash, gemini-1.5-flash) must not receive thinkingLevel
    // as it produces an API validation error on older model architectures
    const legacyConfig = buildGenerationConfig('gemini-2.0-flash', {})
    assert.deepEqual(legacyConfig, {})

    const v15Config = buildGenerationConfig('gemini-1.5-flash', { temperature: 0.5 })
    assert.deepEqual(v15Config, { temperature: 0.5 })
  })

  it('1.12 GeminiProvider.run sends thinkingLevel: LOW in the request body for gemini-3.8-flash', async () => {
    const provider = new GeminiProvider()
    let capturedBody = null

    const originalFetch = globalThis.fetch
    globalThis.fetch = async (url, options) => {
      capturedBody = JSON.parse(options.body)
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: 'Quick response' }] } }],
          usageMetadata: { totalTokenCount: 15 },
        }),
      }
    }

    try {
      const res = await provider.run({
        model: 'gemini-3.8-flash',
        prompt: 'Calculate 2 + 2',
      })

      assert.equal(res.text, 'Quick response')
      assert.equal(res.model, 'gemini-3.5-flash-lite')
      assert.equal(res.original_model, 'gemini-3.8-flash')
      assert.ok(capturedBody, 'HTTP request body should be captured')
      assert.deepEqual(capturedBody.generationConfig, {
        thinkingConfig: { thinkingLevel: 'LOW' },
      })
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('1.13 resolveEffectiveModel routes known slow models to FAST_INTERACTIVE_MODEL by default', () => {
    // gemini-3.8-flash routed to gemini-3.5-flash-lite
    assert.equal(resolveEffectiveModel('gemini-3.8-flash'), FAST_INTERACTIVE_MODEL)
    assert.equal(resolveEffectiveModel('gemini-3.8-flash', {}), FAST_INTERACTIVE_MODEL)
    // Omitted model defaults to FAST_INTERACTIVE_MODEL
    assert.equal(resolveEffectiveModel(undefined), FAST_INTERACTIVE_MODEL)
    assert.equal(resolveEffectiveModel(''), FAST_INTERACTIVE_MODEL)
  })

  it('1.14 resolveEffectiveModel preserves explicit strictModel requests', () => {
    // When caller explicitly specifies strictModel: true, preserve gemini-3.8-flash
    assert.equal(
      resolveEffectiveModel('gemini-3.8-flash', { strictModel: true }),
      'gemini-3.8-flash'
    )
  })

  it('1.15 resolveEffectiveModel preserves other supported models', () => {
    assert.equal(resolveEffectiveModel('gemini-3.5-flash-lite'), 'gemini-3.5-flash-lite')
    assert.equal(resolveEffectiveModel('gemini-3.1-pro-preview'), 'gemini-3.1-pro-preview')
    assert.equal(resolveEffectiveModel('gemini-2.5-flash'), 'gemini-2.5-flash')
  })

  it('1.16 GeminiProvider.run falls back to gemini-3.5-flash-lite on primary model timeout', async () => {
    const provider = new GeminiProvider()
    const calls = []

    const originalFetch = globalThis.fetch
    globalThis.fetch = async (url, options) => {
      const modelMatch = url.match(/\/models\/([^:]+):generateContent/)
      const targetModel = modelMatch ? modelMatch[1] : 'unknown'
      calls.push({ model: targetModel })

      if (targetModel === 'gemini-3.1-pro-preview') {
        const timeoutErr = new Error('The operation was aborted due to timeout')
        timeoutErr.name = 'TimeoutError'
        throw timeoutErr
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: 'Recovered via fallback' }] } }],
          usageMetadata: { totalTokenCount: 20 },
        }),
      }
    }

    try {
      const res = await provider.run({
        model: 'gemini-3.1-pro-preview',
        prompt: 'Complex prompt',
      })

      assert.equal(res.text, 'Recovered via fallback')
      assert.equal(res.model, 'gemini-3.5-flash-lite')
      assert.equal(res.original_model, 'gemini-3.1-pro-preview')
      assert.equal(calls.length, 2)
      assert.equal(calls[0].model, 'gemini-3.1-pro-preview')
      assert.equal(calls[1].model, 'gemini-3.5-flash-lite')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('1.17 GeminiProvider.run normalizes 504 and stops without infinite retries if fallback also times out', async () => {
    const provider = new GeminiProvider()
    let callCount = 0

    const originalFetch = globalThis.fetch
    globalThis.fetch = async () => {
      callCount++
      const timeoutErr = new Error('The operation was aborted due to timeout')
      timeoutErr.name = 'TimeoutError'
      throw timeoutErr
    }

    try {
      await assert.rejects(
        async () => {
          await provider.run({
            model: 'gemini-3.1-pro-preview',
            prompt: 'Prompt',
          })
        },
        (err) => {
          assert.equal(err.status, 504)
          assert.equal(err.code, 'AI_TIMEOUT')
          return true
        }
      )

      // Exactly 2 calls: primary attempt + 1 fallback attempt. Never retries in a loop.
      assert.equal(callCount, 2, 'Must attempt primary and exactly 1 fallback attempt')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('1.18 GeminiProvider returns effective model and original_model for audit transparency', async () => {
    const provider = new GeminiProvider()
    const originalFetch = globalThis.fetch
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: '5 Blog Titles' }] } }],
        usageMetadata: { totalTokenCount: 50 },
      }),
    })

    try {
      const res = await provider.run({
        model: 'gemini-3.8-flash',
        prompt: 'Generate titles',
      })

      assert.equal(res.text, '5 Blog Titles')
      assert.equal(res.model, 'gemini-3.5-flash-lite')
      assert.equal(res.original_model, 'gemini-3.8-flash')
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
