import { z } from 'zod'
import { validateRpcSecret } from '../config/rpcSecret.js'

/**
 * Isolated Executor Configuration Schema.
 *
 * Owns execution-specific credentials (e.g. GEMINI_API_KEY) and internal
 * dispatch settings. Does NOT require or parse API database credentials.
 */
export const executorEnvSchema = z.object({
  PORT:                   z.string().default('4001'),
  INTERNAL_EXECUTOR_PORT: z.string().default('4001'),
  NODE_ENV:               z.string().default('development'),
  INTERNAL_RPC_SECRET:    z.string().optional(),
  GEMINI_API_KEY:         z.string().optional(),
  DATABASE_EXECUTION_URL: z.string().optional(),
  EXECUTION_TIMEOUT_MS:   z.coerce.number().default(30000),
  MAX_NONCE_CACHE_SIZE:   z.coerce.number().default(10000),
})

/**
 * Validates an environment object against the executor schema.
 *
 * @param {Object} raw
 * @returns {import('zod').SafeParseReturnType}
 */
export function validateExecutorEnv(raw = process.env) {
  const isTest = raw.NODE_ENV === 'test' || process.env.NODE_ENV === 'test'
  const parsed = executorEnvSchema.safeParse(raw)
  if (!parsed.success) return parsed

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

const parsed = validateExecutorEnv(process.env)
export const executorConfig = parsed.success
  ? parsed.data
  : {
      PORT: '4001',
      INTERNAL_EXECUTOR_PORT: '4001',
      NODE_ENV: process.env.NODE_ENV || 'development',
      INTERNAL_RPC_SECRET: process.env.NODE_ENV === 'test' ? 'test-internal-rpc-secret-32-chars-long-abc' : '',
      EXECUTION_TIMEOUT_MS: 30000,
      MAX_NONCE_CACHE_SIZE: 10000,
    }
