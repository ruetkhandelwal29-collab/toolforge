import { AIProviderBase } from './AIProviderBase.js'
import { env } from '../../config/env.js'

export const MIN_TIMEOUT_MS = 5000
export const MAX_TIMEOUT_MS = 25000
export const DEFAULT_TIMEOUT_MS = 25000

export const FAST_INTERACTIVE_MODEL = 'gemini-3.5-flash-lite'
export const KNOWN_SLOW_INTERACTIVE_MODELS = new Set(['gemini-3.8-flash'])

export function clampTimeoutMs(val) {
  const parsed = Number(val)
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_TIMEOUT_MS
  return Math.min(Math.max(parsed, MIN_TIMEOUT_MS), MAX_TIMEOUT_MS)
}

export function isTimeoutError(err) {
  if (!err) return false
  const msg = String(err.message || '').toLowerCase()
  return (
    err.name === 'TimeoutError' ||
    err.name === 'AbortError' ||
    err.status === 504 ||
    err.status === 408 ||
    err.code === 'ETIMEDOUT' ||
    msg.includes('time limit') ||
    msg.includes('deadline_exceeded') ||
    msg.includes('timed out') ||
    msg.includes('timeout')
  )
}

export function isRateLimitError(err) {
  if (!err) return false
  const msg = String(err.message || '').toLowerCase()
  return (
    err.status === 429 ||
    msg.includes('resource_exhausted') ||
    msg.includes('rate limit') ||
    msg.includes('quota')
  )
}

export function normalizeTimeoutError(err) {
  const timeoutErr = new Error('AI provider timed out while generating output. Please try again with shorter input or select a faster model.')
  timeoutErr.status = 504
  timeoutErr.code = 'AI_TIMEOUT'
  timeoutErr.isOperational = true
  timeoutErr.originalError = err?.message
  return timeoutErr
}

export function normalizeRateLimitError(err) {
  const rateErr = new Error('The AI service is currently experiencing high demand. Please wait a moment and try again.')
  rateErr.status = 429
  rateErr.code = 'AI_RATE_LIMIT'
  rateErr.isOperational = true
  rateErr.originalError = err?.message
  return rateErr
}

/**
 * Constructs the generationConfig payload for Gemini REST API calls.
 * For Gemini 3.x models (e.g. gemini-3.8-flash, gemini-3.5-flash-lite), the default
 * unconstrained thinking level ('medium') can cause non-streaming REST calls to exceed
 * interactive response timeouts.
 *
 * Sets a conservative thinkingLevel of 'LOW' when caller has not explicitly configured it,
 * while preserving explicit user/creator configuration. Earlier models (e.g. Gemini 1.5/2.0)
 * are left untouched because sending thinkingLevel to earlier models results in an API error.
 *
 * @param {string} targetModel
 * @param {Object} [userGenConfig={}]
 * @returns {Object}
 */
export function buildGenerationConfig(targetModel, userGenConfig = {}) {
  const generationConfig = { ...userGenConfig }
  const isGemini3 = typeof targetModel === 'string' && targetModel.startsWith('gemini-3')
  if (
    isGemini3 &&
    !generationConfig.thinkingConfig &&
    !generationConfig.thinking &&
    !generationConfig.thinking_config
  ) {
    generationConfig.thinkingConfig = { thinkingLevel: 'LOW' }
  }
  return generationConfig
}

/**
 * Resolves the effective model to execute for synchronous marketplace execution.
 * For known slow models (e.g. gemini-3.8-flash) whose non-streaming generation
 * latency reliably exceeds interactive request budgets, routes by default to
 * the verified fast model (gemini-3.5-flash-lite), unless strictModel is requested.
 *
 * @param {string} requestedModel
 * @param {Object} [config={}]
 * @returns {string}
 */
export function resolveEffectiveModel(requestedModel, config = {}) {
  if (!requestedModel) return FAST_INTERACTIVE_MODEL
  if (config.strictModel) return requestedModel
  if (KNOWN_SLOW_INTERACTIVE_MODELS.has(requestedModel)) {
    return FAST_INTERACTIVE_MODEL
  }
  return requestedModel
}

export class GeminiProvider extends AIProviderBase {
  constructor() {
    super()
  }
  get name() { return 'gemini' }
  async run({ model, prompt, config = {} }) {
    const totalTimeoutMs = clampTimeoutMs(config.timeoutMs)
    const effectiveModel = resolveEffectiveModel(model, config)
    const requestedModel = model || effectiveModel

    const apiKey = process.env.GEMINI_API_KEY || env.GEMINI_API_KEY
    if (!apiKey) {
      const err = new Error('GEMINI_API_KEY is not configured in the execution environment.')
      err.status = 500
      err.code = 'MISSING_PROVIDER_KEY'
      throw err
    }

    const doCall = async (targetModel, callTimeoutMs) => {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:generateContent?key=${apiKey}`
      const generationConfig = buildGenerationConfig(targetModel, config.generationConfig)
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig,
        }),
        signal: AbortSignal.timeout(callTimeoutMs),
      })

      const data = await res.json()
      if (!res.ok) {
        const rawMsg = data.error?.message || `Gemini API returned status ${res.status}`
        const err = new Error(rawMsg)
        err.status = res.status
        err.error = data.error
        throw err
      }

      const text = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || ''
      const tokensUsed = data.usageMetadata?.totalTokenCount ?? 0

      return {
        text,
        tokens_used: tokensUsed,
        model: targetModel,
        original_model: requestedModel !== targetModel ? requestedModel : undefined,
      }
    }

    // When using the fast interactive model, execute with full budget
    if (effectiveModel === FAST_INTERACTIVE_MODEL) {
      try {
        return await doCall(effectiveModel, totalTimeoutMs)
      } catch (err) {
        if (isTimeoutError(err)) {
          throw normalizeTimeoutError(err)
        }
        if (isRateLimitError(err)) {
          throw normalizeRateLimitError(err)
        }
        const isTransientNetwork =
          (err.name === 'TypeError' || err.message?.includes('fetch failed')) &&
          !isTimeoutError(err)
        if (isTransientNetwork) {
          console.warn('Gemini request encountered transient connection reset, retrying once in 1s…')
          await new Promise(r => setTimeout(r, 1000))
          try {
            return await doCall(effectiveModel, totalTimeoutMs)
          } catch (retryErr) {
            if (isTimeoutError(retryErr)) throw normalizeTimeoutError(retryErr)
            if (isRateLimitError(retryErr)) throw normalizeRateLimitError(retryErr)
            throw retryErr
          }
        }
        throw err
      }
    }

    // For non-fast models (e.g. gemini-3.1-pro-preview or when strictModel: true),
    // partition the timeout: bounded primary attempt (15s), bounded fallback (10s).
    // Total time is strictly bounded by totalTimeoutMs (25s).
    const primaryTimeoutMs = Math.min(totalTimeoutMs, 15000)
    const fallbackTimeoutMs = Math.max(MIN_TIMEOUT_MS, totalTimeoutMs - primaryTimeoutMs)

    try {
      return await doCall(effectiveModel, primaryTimeoutMs)
    } catch (err) {
      if (isRateLimitError(err)) {
        throw normalizeRateLimitError(err)
      }

      const isEligibleForFallback =
        !config.disableFallback &&
        (isTimeoutError(err) ||
          err.status === 503 ||
          err.statusCode === 503 ||
          err.status === 404 ||
          err.message?.includes('503') ||
          err.message?.includes('high demand') ||
          err.message?.includes('UNAVAILABLE') ||
          err.message?.includes('overloaded'))

      if (isEligibleForFallback) {
        console.warn(`Gemini model "${effectiveModel}" failed (${err.code || err.status || err.message}). Falling back to ${FAST_INTERACTIVE_MODEL} (timeout: ${fallbackTimeoutMs}ms)…`)
        try {
          return await doCall(FAST_INTERACTIVE_MODEL, fallbackTimeoutMs)
        } catch (fallbackErr) {
          if (isTimeoutError(fallbackErr)) {
            throw normalizeTimeoutError(fallbackErr)
          }
          if (isRateLimitError(fallbackErr)) {
            throw normalizeRateLimitError(fallbackErr)
          }
          throw fallbackErr
        }
      }

      if (isTimeoutError(err)) {
        throw normalizeTimeoutError(err)
      }

      throw err
    }
  }
}
