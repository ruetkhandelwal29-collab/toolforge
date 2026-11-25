/**
 * Provider metadata and operational status registry.
 * Decoupled from provider implementations to allow API routes (e.g. tools.js)
 * to validate provider names without importing provider SDKs or AI credentials.
 */

export const SUPPORTED_PROVIDERS = ['gemini', 'openai']
export const OPERATIONAL_PROVIDERS = ['gemini']

export function isOperational(providerName) {
  return typeof providerName === 'string' && OPERATIONAL_PROVIDERS.includes(providerName.toLowerCase().trim())
}

export function isSupported(providerName) {
  return typeof providerName === 'string' && SUPPORTED_PROVIDERS.includes(providerName.toLowerCase().trim())
}

export function listOperationalProviders() {
  return [...OPERATIONAL_PROVIDERS]
}

export function listSupportedProviders() {
  return [...SUPPORTED_PROVIDERS]
}
