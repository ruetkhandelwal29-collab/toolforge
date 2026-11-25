import pg from 'pg'
import { env, resolveDatabaseUrl } from './env.js'
import { resolveSslConfig } from './ssl.js'
import { assertTestEnvironmentSafety, assertRuntimeEnvironmentSafety } from './environmentGuard.js'

const { Pool } = pg

// Fail-closed safety validation BEFORE database pool instantiation
if (process.env.NODE_ENV === 'test' || env.NODE_ENV === 'test') {
  assertTestEnvironmentSafety(process.env)
} else {
  assertRuntimeEnvironmentSafety(process.env)
}

const isStaging = env.NODE_ENV === 'staging' || process.env.APP_ENV === 'staging'
export const sslConfig = resolveSslConfig(process.env, isStaging)

// Resolve dedicated application connection string fail-closed
export const databaseUrl = resolveDatabaseUrl(process.env)

export const pool = new Pool({
  connectionString: databaseUrl,
  ssl: sslConfig,
  max: 5,                  // Low cap — Supabase transaction pooler multiplexes; large local pools waste quota
  idleTimeoutMillis: 10000, // Release idle connections after 10 s (before Supabase drops them at ~30 s)
  connectionTimeoutMillis: 30000,
})

pool.on('error', (err) => {
  // Suppress noisy "terminated unexpectedly" events — they're handled per-query via retry
  if (!err.message?.includes('terminated')) {
    console.error('Unexpected PG pool error:', err.message)
  }
})

/**
 * Execute a SQL query. On first connection-drop error, releases the broken
 * client back to the pool and retries once with a fresh connection.
 */
export async function query(text, params) {
  const start = Date.now()
  try {
    const res = await pool.query(text, params)
    const duration = Date.now() - start
    if (env.NODE_ENV === 'development') {
      console.log('DB query:', { text: text.substring(0, 60), duration, rows: res.rowCount })
    }
    return res
  } catch (err) {
    const isConnectionDrop =
      err.message?.includes('terminated') ||
      err.message?.includes('ECONNRESET') ||
      err.message?.includes('timeout') ||
      err.code === 'ECONNRESET' ||
      err.code === 'ENOTFOUND' ||
      err.code === 'EAI_AGAIN' ||
      err.code === '08006'

    if (isConnectionDrop) {
      // One automatic retry with a fresh pool connection
      if (env.NODE_ENV === 'development') {
        console.warn(`DB connection dropped (${err.code || err.message}) — retrying query in 500ms…`)
      }
      await new Promise(r => setTimeout(r, 500))
      const res = await pool.query(text, params)
      const duration = Date.now() - start
      if (env.NODE_ENV === 'development') {
        console.log('DB query (retry ok):', { text: text.substring(0, 60), duration, rows: res.rowCount })
      }
      return res
    }
    throw err
  }
}

export async function getClient() {
  return pool.connect()
}

