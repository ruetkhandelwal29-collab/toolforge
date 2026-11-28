import { z } from 'zod'
import dotenv from 'dotenv'
import path from 'path'
import { fileURLToPath } from 'url'
import fs from 'fs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const backendDir = path.resolve(__dirname, '../..')

/**
 * Determines the target environment file based on environment flags.
 *
 * Precedence:
 * 1. Explicit process.env.ENV_FILE (e.g. '.env.staging', '.env.production')
 * 2. process.env.APP_ENV === 'staging' or process.env.NODE_ENV === 'staging' -> '.env.staging'
 * 3. Default -> '.env'
 *
 * @param {Object} [envVars] - current process.env or test double
 * @param {string} [baseDir] - base directory to resolve relative paths
 * @returns {{ path: string, isExplicit: boolean, name: string }}
 */
export function resolveEnvFilePath(envVars = process.env, baseDir = backendDir) {
  if (envVars.ENV_FILE) {
    const isAbs = path.isAbsolute(envVars.ENV_FILE)
    return {
      path: isAbs ? envVars.ENV_FILE : path.resolve(baseDir, envVars.ENV_FILE),
      isExplicit: true,
      name: envVars.ENV_FILE,
    }
  }

  const isStaging = envVars.APP_ENV === 'staging' || envVars.NODE_ENV === 'staging'
  if (isStaging) {
    return {
      path: path.resolve(baseDir, '.env.staging'),
      isExplicit: true,
      name: '.env.staging',
    }
  }

  // When running tests, fail closed: refuse to silently fall back to default .env
  const isTest = envVars.NODE_ENV === 'test' || process.env.NODE_ENV === 'test'
  if (isTest) {
    return {
      path: '',
      isExplicit: false,
      name: null,
      isTestRefusal: true,
    }
  }

  return {
    path: path.resolve(baseDir, '.env'),
    isExplicit: false,
    name: '.env',
  }
}

/**
 * Loads environment variables from the resolved environment file.
 * Fails fast with a clear error if an explicitly requested staging/custom file is missing.
 * Does not overwrite existing environment variables.
 *
 * @param {Object} [envVars]
 * @param {string} [baseDir]
 * @returns {{ path: string, loaded: boolean, name: string }}
 */
export function loadEnvironment(envVars = process.env, baseDir = backendDir, { throwOnMissing = false } = {}) {
  const target = resolveEnvFilePath(envVars, baseDir)

  if (target.isTestRefusal) {
    const errorMsg = '[EnvConfig] Test execution requires an explicitly selected staging environment (e.g. node --env-file=.env.staging or APP_ENV=staging). Silent fallback to default .env is blocked.'
    if (throwOnMissing || process.env.NODE_ENV === 'test' || envVars.NODE_ENV === 'test') {
      throw new Error(errorMsg)
    }
    console.error(`❌ ${errorMsg}`)
    process.exit(1)
  }

  const fileExists = fs.existsSync(target.path)

  if (target.isExplicit && !fileExists) {
    const errorMsg = `[EnvConfig] Explicit environment file not found: "${target.name}" at ${target.path}. Refusing to fall back to default environment.`
    const shouldThrow = throwOnMissing || envVars !== process.env || process.env.NODE_ENV === 'test' || envVars.NODE_ENV === 'test'
    if (shouldThrow) {
      throw new Error(errorMsg)
    }
    console.error(`❌ ${errorMsg}`)
    process.exit(1)
  }

  if (fileExists) {
    dotenv.config({ path: target.path, override: false })
  }

  return { path: target.path, loaded: fileExists, name: target.name }
}

// Initialize environment variables on module import
loadEnvironment(process.env, backendDir)

export {
  validateRpcSecret,
  isTestExecution,
  DISALLOWED_INSECURE_RPC_SECRETS,
} from './rpcSecret.js'

import {
  validateRpcSecret,
  isTestExecution,
  DISALLOWED_INSECURE_RPC_SECRETS,
} from './rpcSecret.js'
import {
  KNOWN_PRIMARY_REF,
  extractSupabaseProjectRef,
} from './environmentGuard.js'

/**
 * Resolves the database connection string for API runtime execution.
 * Enforces fail-closed isolation:
 * - If DATABASE_APP_URL is provided, it is always selected.
 * - In staging or production mode, missing DATABASE_APP_URL strictly throws and blocks
 *   silent fallback to the privileged DATABASE_URL.
 * - In local development or unit test mode, fallback is permitted for bootstrap convenience.
 * - In every mode, fails closed if any connection string targets the primary project reference.
 *
 * @param {Object} [envVars]
 * @param {Object} [options]
 * @param {boolean} [options.isTest]
 * @returns {string} Connection string
 */
export function resolveDatabaseUrl(envVars = process.env, { isTest = false } = {}) {
  const isStagingOrProd = envVars.APP_ENV === 'staging' || envVars.NODE_ENV === 'staging' || envVars.NODE_ENV === 'production' || envVars.APP_ENV === 'production'
  const testMode = isTest || envVars.NODE_ENV === 'test' || process.env.NODE_ENV === 'test'

  // Primary project reference guard: fail closed before returning any primary URL
  if (envVars.DATABASE_APP_URL && typeof envVars.DATABASE_APP_URL === 'string') {
    const appRef = extractSupabaseProjectRef(envVars.DATABASE_APP_URL)
    if (appRef === KNOWN_PRIMARY_REF || envVars.DATABASE_APP_URL.includes(KNOWN_PRIMARY_REF)) {
      throw new Error(
        `[RUNTIME SAFETY GUARD] Critical security violation: Primary project reference ("${KNOWN_PRIMARY_REF}") detected in DATABASE_APP_URL! API startup is blocked to protect the primary project.`
      )
    }
  }

  if (envVars.DATABASE_URL && typeof envVars.DATABASE_URL === 'string') {
    const dbRef = extractSupabaseProjectRef(envVars.DATABASE_URL)
    if (dbRef === KNOWN_PRIMARY_REF || envVars.DATABASE_URL.includes(KNOWN_PRIMARY_REF)) {
      throw new Error(
        `[RUNTIME SAFETY GUARD] Critical security violation: Primary project reference ("${KNOWN_PRIMARY_REF}") detected in DATABASE_URL! API startup is blocked to protect the primary project.`
      )
    }
  }

  if (envVars.DATABASE_APP_URL && typeof envVars.DATABASE_APP_URL === 'string' && envVars.DATABASE_APP_URL.trim() !== '') {
    return envVars.DATABASE_APP_URL.trim()
  }

  // In staging or production environments, silent fallback to privileged DATABASE_URL is strictly forbidden
  if (isStagingOrProd && !testMode) {
    throw new Error('[SECURITY FATAL] DATABASE_APP_URL is missing. The API runtime must not connect using the privileged DATABASE_URL in staging or production.')
  }

  if (!envVars.DATABASE_URL || typeof envVars.DATABASE_URL !== 'string' || envVars.DATABASE_URL.trim() === '') {
    throw new Error('[SECURITY FATAL] Neither DATABASE_APP_URL nor DATABASE_URL is configured.')
  }

  return envVars.DATABASE_URL.trim()
}

export const envSchema = z.object({
  PORT:                      z.string().default('4000'),
  NODE_ENV:                  z.string().default('development'),
  FRONTEND_URL:              z.string().default('http://localhost:5173'),
  SUPABASE_URL:              z.string().min(1, 'SUPABASE_URL is required'),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1, 'SUPABASE_SERVICE_ROLE_KEY is required'),
  SUPABASE_ANON_KEY:         z.string().min(1, 'SUPABASE_ANON_KEY is required'),
  DATABASE_URL:              z.string().min(1, 'DATABASE_URL is required'),
  DATABASE_APP_URL:          z.string().optional(),
  TOOLFORGE_BOOTSTRAP_DATABASE_URL: z.string().optional(),
  TOOLFORGE_MIGRATOR_DATABASE_URL:  z.string().optional(),
  GEMINI_API_KEY:            z.string().min(1, 'GEMINI_API_KEY is required'),
  OPENAI_API_KEY:            z.string().optional(),
  PLATFORM_COMMISSION_RATE:  z.string().default('0.20'),
  TRUST_PROXY:               z.string().default('false'),
  DATABASE_SSL_CA_PATH:      z.string().optional(),
  DATABASE_SSL_CA:           z.string().optional(),
  INTERNAL_EXECUTOR_URL:     z.string().default('http://localhost:4001'),
  INTERNAL_RPC_SECRET:       z.string().optional(),
})

/**
 * Dedicated API Gateway Environment Schema.
 * In process-isolated topology, the API Gateway does NOT require or consume GEMINI_API_KEY.
 */
export const apiEnvSchema = z.object({
  PORT:                      z.string().default('4000'),
  NODE_ENV:                  z.string().default('development'),
  FRONTEND_URL:              z.string().default('http://localhost:5173'),
  SUPABASE_URL:              z.string().min(1, 'SUPABASE_URL is required'),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1, 'SUPABASE_SERVICE_ROLE_KEY is required'),
  SUPABASE_ANON_KEY:         z.string().min(1, 'SUPABASE_ANON_KEY is required'),
  DATABASE_URL:              z.string().min(1, 'DATABASE_URL is required'),
  DATABASE_APP_URL:          z.string().optional(),
  TOOLFORGE_BOOTSTRAP_DATABASE_URL: z.string().optional(),
  TOOLFORGE_MIGRATOR_DATABASE_URL:  z.string().optional(),
  PLATFORM_COMMISSION_RATE:  z.string().default('0.20'),
  TRUST_PROXY:               z.string().default('false'),
  INTERNAL_EXECUTOR_URL:     z.string().default('http://localhost:4001'),
  INTERNAL_RPC_SECRET:       z.string().optional(),
})

export function validateApiEnv(raw = process.env) {
  const isTest = isTestExecution(raw)
  const parsed = apiEnvSchema.safeParse(raw)
  if (!parsed.success) return parsed

  // Validate internal RPC secret fail-closed
  try {
    const validatedSecret = validateRpcSecret(raw.INTERNAL_RPC_SECRET, isTest)
    parsed.data.INTERNAL_RPC_SECRET = validatedSecret
    return parsed
  } catch (err) {
    return {
      success: false,
      error: {
        format: () => ({ INTERNAL_RPC_SECRET: { _errors: [err.message] } }),
        issues: [{ path: ['INTERNAL_RPC_SECRET'], message: err.message }],
      },
    }
  }
}

/**
 * Validates an environment object against the legacy schema.
 *
 * @param {Object} raw
 * @returns {import('zod').SafeParseReturnType}
 */
export function validateEnv(raw = process.env) {
  return envSchema.safeParse(raw)
}

// Dedicated API Gateway environment initialization (does NOT require GEMINI_API_KEY)
const isTestMode = isTestExecution(process.env)
const parsed = validateApiEnv(process.env)

if (!parsed.success && !isTestMode) {
  console.error('❌ Invalid API environment variables:')
  console.error(parsed.error.format())
  process.exit(1)
}

export const env = parsed.data || {}

export {
  APPROVED_STAGING_REF,
  KNOWN_PRIMARY_REF,
  APPROVED_STAGING_HOST,
  TARGET_DATABASE_URL_KEYS,
  extractSupabaseProjectRef,
  assertTestEnvironmentSafety,
  assertRuntimeEnvironmentSafety,
} from './environmentGuard.js'
