import { GeminiProvider } from './GeminiProvider.js'
import { OpenAIProvider } from './OpenAIProvider.js'
import { OPERATIONAL_PROVIDERS as DEFAULT_OPERATIONAL_PROVIDERS, isOperational as defaultIsOperational, listOperationalProviders as defaultListOperational } from '../../config/providers.js'

const REGISTRY = {
  gemini: GeminiProvider,
  openai: OpenAIProvider,
}

// Strictly operational providers ready for production execution
export const OPERATIONAL_PROVIDERS = [...DEFAULT_OPERATIONAL_PROVIDERS]

export function isOperational(providerName) {
  return OPERATIONAL_PROVIDERS.includes(providerName)
}

export function getProvider(providerName) {
  const Provider = REGISTRY[providerName]
  if (!Provider) {
    const err = new Error(`Unknown AI provider: "${providerName}". Available: ${Object.keys(REGISTRY).join(', ')}`)
    err.status = 400
    err.code = 'UNKNOWN_PROVIDER'
    throw err
  }
  if (!isOperational(providerName)) {
    const err = new Error(`AI provider "${providerName}" is coming soon and not yet operational. Please use Google Gemini.`)
    err.status = 422
    err.code = 'PROVIDER_NOT_OPERATIONAL'
    throw err
  }
  return new Provider()
}

export function registerProvider(name, ProviderClass, operational = false) {
  REGISTRY[name] = ProviderClass
  if (operational && !OPERATIONAL_PROVIDERS.includes(name)) {
    OPERATIONAL_PROVIDERS.push(name)
  }
}

export function listProviders() {
  return Object.keys(REGISTRY)
}

export function listOperationalProviders() {
  return [...OPERATIONAL_PROVIDERS]
}
