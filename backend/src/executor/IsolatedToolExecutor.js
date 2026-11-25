import { z } from 'zod'
import { getProvider } from '../services/ai/ProviderRegistry.js'
import { executorConfig } from './config.js'

export const ALLOWED_PROVIDERS = new Set(['gemini'])
export const ALLOWED_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-2.0-flash',
  'gemini-2.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
])
export const ALLOWED_CONFIG_KEYS = new Set([
  'temperature',
  'topP',
  'topK',
  'maxOutputTokens',
  'stopSequences',
  'candidateCount',
  'generationConfig',
])
export const ALLOWED_SCHEMA_TYPES = new Set(['string', 'text', 'number', 'boolean', 'select'])

export const MAX_INPUTS_PAYLOAD_BYTES = 256 * 1024 // 256 KB
export const MAX_PROMPT_SIZE_BYTES = 512 * 1024   // 512 KB

/**
 * Validates the generation configuration against strict allowlists and value bounds.
 */
export function validateGenerationConfig(config = {}) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    const err = new Error('Generation config must be an object')
    err.status = 422
    err.code = 'INVALID_CONFIG'
    throw err
  }

  for (const [key, val] of Object.entries(config)) {
    if (!ALLOWED_CONFIG_KEYS.has(key)) {
      const err = new Error(`Disallowed generation config field: "${key}". Allowed fields: ${[...ALLOWED_CONFIG_KEYS].join(', ')}`)
      err.status = 422
      err.code = 'DISALLOWED_CONFIG_FIELD'
      throw err
    }

    if (key === 'temperature') {
      const num = Number(val)
      if (isNaN(num) || !Number.isFinite(num) || num < 0 || num > 2) {
        const err = new Error('temperature must be a finite number between 0.0 and 2.0')
        err.status = 422
        err.code = 'INVALID_CONFIG_VALUE'
        throw err
      }
    } else if (key === 'topP') {
      const num = Number(val)
      if (isNaN(num) || !Number.isFinite(num) || num < 0 || num > 1) {
        const err = new Error('topP must be a finite number between 0.0 and 1.0')
        err.status = 422
        err.code = 'INVALID_CONFIG_VALUE'
        throw err
      }
    } else if (key === 'topK') {
      const num = Number(val)
      if (!Number.isInteger(num) || !Number.isFinite(num) || num < 1 || num > 100) {
        const err = new Error('topK must be a finite integer between 1 and 100')
        err.status = 422
        err.code = 'INVALID_CONFIG_VALUE'
        throw err
      }
    } else if (key === 'maxOutputTokens') {
      const num = Number(val)
      if (!Number.isInteger(num) || !Number.isFinite(num) || num < 1 || num > 8192) {
        const err = new Error('maxOutputTokens must be a finite integer between 1 and 8192')
        err.status = 422
        err.code = 'INVALID_CONFIG_VALUE'
        throw err
      }
    }
  }
}

export function renderPrompt(template, inputs = {}, inputSchema = []) {
  if (!template || typeof template !== 'string') return ''

  const consumedKeys = new Set()
  const schemaMap = new Map((inputSchema || []).map(f => [f.name, f]))

  // 1. Replace double curly braces: {{ key }} or {{key}}
  let rendered = template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) => {
    if (inputs[key] !== undefined && inputs[key] !== null && String(inputs[key]).trim() !== '') {
      consumedKeys.add(key)
      return String(inputs[key]).trim()
    }
    const field = schemaMap.get(key)
    if (field?.default !== undefined && field?.default !== null && String(field.default).trim() !== '') {
      consumedKeys.add(key)
      return String(field.default).trim()
    }
    return ''
  })

  // 2. Replace single curly braces if they match a known declared schema field or provided input: {key}
  rendered = rendered.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) => {
    if (schemaMap.has(key) || inputs[key] !== undefined) {
      if (inputs[key] !== undefined && inputs[key] !== null && String(inputs[key]).trim() !== '') {
        consumedKeys.add(key)
        return String(inputs[key]).trim()
      }
      const field = schemaMap.get(key)
      if (field?.default !== undefined && field?.default !== null && String(field.default).trim() !== '') {
        consumedKeys.add(key)
        return String(field.default).trim()
      }
      return ''
    }
    return match
  })

  // 3. Guarantee that every declared input field not consumed is provided to the model
  const unconsumedInputs = []
  for (const field of inputSchema || []) {
    const key = field.name
    if (!consumedKeys.has(key) && inputs[key] !== undefined && inputs[key] !== null && String(inputs[key]).trim() !== '') {
      const label = field.label || key
      unconsumedInputs.push(`${label}: ${String(inputs[key]).trim()}`)
      consumedKeys.add(key)
    }
  }

  for (const [key, val] of Object.entries(inputs)) {
    if (!consumedKeys.has(key) && val !== undefined && val !== null && String(val).trim() !== '') {
      unconsumedInputs.push(`${key}: ${String(val).trim()}`)
      consumedKeys.add(key)
    }
  }

  if (unconsumedInputs.length > 0) {
    rendered = rendered.trim() + '\n\nUser Inputs:\n' + unconsumedInputs.map(item => `- ${item}`).join('\n')
  }

  return rendered.trim()
}

export function validateInputs(inputSchema = [], rawInputs = {}) {
  const shape = {}
  for (const field of inputSchema) {
    if (field.type && !ALLOWED_SCHEMA_TYPES.has(field.type)) {
      const err = new Error(`Unsupported input schema type: "${field.type}". Allowed types: ${[...ALLOWED_SCHEMA_TYPES].join(', ')}`)
      err.status = 422
      err.code = 'UNSUPPORTED_SCHEMA_TYPE'
      throw err
    }

    let validator
    if (field.type === 'number') {
      validator = z.coerce.number()
    } else if (field.type === 'boolean') {
      validator = z.boolean().default(false)
    } else if (field.type === 'select' && Array.isArray(field.options) && field.options.length > 0) {
      validator = z.enum(field.options, {
        errorMap: () => ({ message: `Invalid option for ${field.label || field.name}. Allowed: ${field.options.join(', ')}` })
      })
    } else {
      validator = z.string()
      if (field.required) {
        validator = validator.trim().min(1, `${field.label || field.name} is required`)
      } else {
        validator = validator.optional().or(z.literal(''))
      }
    }

    if (!field.required && field.type !== 'boolean') {
      validator = validator.optional()
    }
    shape[field.name] = validator
  }
  return z.object(shape).safeParse(rawInputs || {})
}

export class IsolatedToolExecutor {
  constructor(options = {}) {
    this.timeoutMs = options.timeoutMs || executorConfig.EXECUTION_TIMEOUT_MS || 30000
    this.providerOverride = options.providerOverride || null
  }

  /**
   * Executes a tool with the provided specification and inputs.
   * Runs in the isolated executor process.
   *
   * @param {Object} params
   * @param {string} params.runId
   * @param {string} params.provider
   * @param {string} params.model
   * @param {string} params.promptTemplate
   * @param {Object} [params.config]
   * @param {Array} [params.inputSchema]
   * @param {Object} [params.inputs]
   * @param {string} [params.correlationId]
   * @returns {Promise<Object>} Execution result
   */
  async execute({
    runId,
    provider: providerName,
    model,
    promptTemplate,
    config = {},
    inputSchema = [],
    inputs: rawInputs = {},
    correlationId = null,
  }) {
    // 1. Validate Provider allowlist
    if (!ALLOWED_PROVIDERS.has(providerName)) {
      const err = new Error(`Unsupported AI provider: "${providerName}". Supported: ${[...ALLOWED_PROVIDERS].join(', ')}`)
      err.status = 422
      err.code = 'UNSUPPORTED_PROVIDER'
      throw err
    }

    // 2. Validate Model allowlist
    if (!ALLOWED_MODELS.has(model)) {
      const err = new Error(`Unsupported model: "${model}". Supported models: ${[...ALLOWED_MODELS].join(', ')}`)
      err.status = 422
      err.code = 'UNSUPPORTED_MODEL'
      throw err
    }

    // 3. Validate generation config bounds and allowlist
    validateGenerationConfig(config)

    // 4. Validate input payload size limit
    const rawInputBytes = Buffer.byteLength(JSON.stringify(rawInputs || {}), 'utf8')
    if (rawInputBytes > MAX_INPUTS_PAYLOAD_BYTES) {
      const err = new Error(`Input payload exceeds maximum allowed size (256 KB). Received ${Math.round(rawInputBytes / 1024)} KB.`)
      err.status = 422
      err.code = 'INPUT_PAYLOAD_TOO_LARGE'
      throw err
    }

    // 5. Validate inputs against schema
    const validation = validateInputs(inputSchema, rawInputs)
    if (!validation.success) {
      const err = new Error('Invalid inputs: ' + (validation.error.issues ?? []).map(e => e.message).join(', '))
      err.status = 422
      err.code = 'INVALID_INPUTS'
      throw err
    }
    const inputs = validation.data

    // 6. Render prompt and check maximum prompt size
    const prompt = renderPrompt(promptTemplate, inputs, inputSchema)
    const promptBytes = Buffer.byteLength(prompt, 'utf8')
    if (promptBytes > MAX_PROMPT_SIZE_BYTES) {
      const err = new Error(`Rendered prompt exceeds maximum allowed size (512 KB). Received ${Math.round(promptBytes / 1024)} KB.`)
      err.status = 422
      err.code = 'PROMPT_TOO_LARGE'
      throw err
    }

    // 7. Resolve AI provider
    const provider = this.providerOverride || getProvider(providerName)

    // 8. Execute AI model with timeout protection
    const start = Date.now()
    let timeoutHandle

    try {
      const runPromise = provider.run({
        model,
        prompt,
        config: config ?? {},
      })

      const timeoutPromise = new Promise((_, reject) => {
        timeoutHandle = setTimeout(() => {
          const timeoutErr = new Error(`AI execution timed out after ${this.timeoutMs}ms`)
          timeoutErr.status = 504
          timeoutErr.code = 'EXECUTION_TIMEOUT'
          reject(timeoutErr)
        }, this.timeoutMs)
      })

      const result = await Promise.race([runPromise, timeoutPromise])
      clearTimeout(timeoutHandle)

      const durationMs = Date.now() - start
      const output = result.text || result.image || ''
      const effectiveModel = result.model || model

      return {
        runId,
        status: 'completed',
        output,
        tokensUsed: result.tokens_used ?? 0,
        durationMs,
        model: effectiveModel,
        correlationId,
      }
    } catch (err) {
      clearTimeout(timeoutHandle)
      const durationMs = Date.now() - start

      // Sanitize error message: Strip any accidental prompt, key, path, auth, or internal leak
      let sanitizedMessage = (err.message || 'Execution failed')
        .replace(/(AIza[0-9A-Za-z\-_]{10,})/g, '[REDACTED_API_KEY]')
        .replace(/(Bearer\s+[A-Za-z0-9\-_=.]+)/gi, '[REDACTED_AUTH_TOKEN]')
        .replace(/(postgres(?:ql)?:\/\/[^\s]+)/gi, '[REDACTED_DATABASE_URL]')
        .replace(/(?:dev-internal-rpc-secret[^\s]*|rpc-secret[^\s]*)/gi, '[REDACTED_RPC_SECRET]')
        .replace(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/g, '[ID]')
        .replace(/(\/Users\/[^\s]+|\/home\/[^\s]+|[C-Z]:\\[^\s]+)/gi, '[SYSTEM_PATH]')

      if (promptTemplate && promptTemplate.length > 10 && sanitizedMessage.includes(promptTemplate)) {
        sanitizedMessage = sanitizedMessage.replaceAll(promptTemplate, '[REDACTED_PROMPT_TEMPLATE]')
      }

      const executionError = new Error(sanitizedMessage)
      executionError.status = err.status || 500
      executionError.code = err.code || 'EXECUTION_FAILED'
      executionError.durationMs = durationMs
      executionError.runId = runId
      throw executionError
    }
  }
}
