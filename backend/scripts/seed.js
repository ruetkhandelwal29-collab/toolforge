/**
 * ToolForge — Dedicated Database Seeding Utility
 *
 * Executes standalone SQL seed files independently of schema migrations.
 * Preserves strict environment isolation, staging protections, SSL enforcement,
 * transaction boundaries, and secret sanitization without touching `schema_migrations`.
 */

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { readFileSync, existsSync } from 'fs'
import pg from 'pg'
import { resolveSslConfig } from '../src/config/ssl.js'
import { loadEnvironment } from '../src/config/env.js'
import { sanitizeLogString } from '../src/middleware/errorHandler.js'
import {
  PRIMARY_PROJECT_REF,
  STAGING_PROJECT_REF,
  APPROVED_STAGING_HOST,
  EXPECTED_STAGING_DATABASE,
  FORBIDDEN_PRIMARY_HOST,
  verifyStagingSafety,
} from './migrate.js'

const { Pool } = pg

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
export const backendDir = join(__dirname, '..')

/**
 * Standard seed registry defining ordered, idempotent seed scripts.
 */
export const SEED_REGISTRY = Object.freeze([
  {
    name: '001_categories.sql',
    path: join(backendDir, 'seeds', '001_categories.sql'),
    description: 'Seed initial marketplace categories (idempotent)',
  },
])

/**
 * Validates database target and environment safety for seed execution.
 * Reuses strict staging safety invariants to ensure primary database is never targeted.
 *
 * @param {string} databaseUrl
 * @param {boolean} isStagingRequested
 */
export function verifySeedSafety(databaseUrl, isStagingRequested) {
  return verifyStagingSafety(databaseUrl, isStagingRequested)
}

/**
 * Verifies live PostgreSQL session identity before executing seeds.
 * Enforces presence of all three identity fields (session_user, current_user, current_database),
 * strict equality between session_user and current_user (failing closed on role divergence),
 * and staging database name validation.
 *
 * @param {import('pg').ClientBase} client
 * @param {{ isStaging?: boolean, expectedDatabase?: string }} [options]
 * @returns {Promise<{ currentUser: string, currentDatabase: string }>}
 */
export async function verifySeedExecutionIdentity(
  client,
  { isStaging = false, expectedDatabase = EXPECTED_STAGING_DATABASE } = {}
) {
  const result = await client.query(`
    SELECT
      session_user AS session_user,
      current_user AS current_user,
      current_database() AS current_database
  `)
  const row = result?.rows?.[0]
  if (!row?.session_user || !row?.current_user || !row?.current_database) {
    throw new Error('[SAFETY VIOLATION] Unable to verify database session identity for seed execution.')
  }

  if (row.session_user !== row.current_user) {
    throw new Error(
      `[SAFETY VIOLATION] Session identity divergence detected for seed execution: session_user "${row.session_user}" does not match current_user "${row.current_user}". Execution aborted.`
    )
  }

  if (isStaging && expectedDatabase && row.current_database !== expectedDatabase) {
    throw new Error(
      `[SAFETY VIOLATION] Staging seed execution expected database "${expectedDatabase}", but connected to "${row.current_database}"! Execution aborted.`
    )
  }

  return {
    currentUser: row.current_user,
    currentDatabase: row.current_database,
  }
}

/**
 * Executes a single seed script within an atomic transaction.
 * Does NOT write any records to public.schema_migrations.
 *
 * @param {import('pg').ClientBase} client
 * @param {{ name: string, path: string }} seed
 * @returns {Promise<{ name: string }>}
 */
export async function applySeed(client, seed) {
  if (!existsSync(seed.path)) {
    throw new Error(`Seed file not found on disk: ${seed.path}`)
  }

  const sql = readFileSync(seed.path, 'utf8')

  await client.query('BEGIN')
  try {
    await client.query(sql)
    await client.query('COMMIT')
    return { name: seed.name }
  } catch (err) {
    try {
      await client.query('ROLLBACK')
    } catch (rollbackErr) {
      console.error('[SeedRunner] Error during ROLLBACK:', sanitizeLogString(rollbackErr.message))
    }
    throw err
  }
}

/**
 * Orchestrates ordered execution of seed scripts with environment safety,
 * identity verification, and atomic transaction boundaries.
 *
 * @param {Object} options
 * @param {import('pg').ClientBase} options.client
 * @param {Array<{ name: string, path: string }>} [options.seeds]
 * @param {boolean} [options.isStaging]
 * @param {Function} [options.logger]
 * @returns {Promise<{ executed: string[], currentUser: string, currentDatabase: string }>}
 */
export async function runSeeds({
  client,
  seeds = SEED_REGISTRY,
  isStaging = false,
  logger = console.log,
} = {}) {
  const { currentUser, currentDatabase } = await verifySeedExecutionIdentity(client, { isStaging })

  logger(`\n── Starting Database Seed Suite (Total registered: ${seeds.length}) ──`)
  logger(`ℹ️  PostgreSQL Role: ${currentUser} | Database: ${currentDatabase}`)
  if (isStaging) {
    logger(`ℹ️  Environment: STAGING (isolated project)`)
  }

  const executed = []
  for (const seed of seeds) {
    logger(`   ▶  Seeding: ${seed.name}...`)
    try {
      await applySeed(client, seed)
      logger(`   ✅ Seeded: ${seed.name}`)
      executed.push(seed.name)
    } catch (err) {
      const sanitized = sanitizeLogString(err.message || 'Unknown database error')
      logger(`   ❌ FAILED: ${seed.name}`)
      logger(`      Error: ${sanitized}`)
      throw new Error(`Seed "${seed.name}" failed: ${sanitized}`)
    }
  }

  logger(`✅ Database seeding completed successfully (${executed.length} seed scripts executed).\n`)
  return {
    executed,
    currentUser,
    currentDatabase,
  }
}

/**
 * CLI runner for database seeding.
 *
 * @param {string[]} [args]
 * @param {Object} [deps]
 * @returns {Promise<number>}
 */
export async function runCli(
  args = process.argv.slice(2),
  {
    env = process.env,
    baseDir = backendDir,
    loadEnv = loadEnvironment,
    sslResolver = resolveSslConfig,
    poolFactory = config => new Pool(config),
    logger = console.log,
    errorLogger = console.error,
  } = {}
) {
  const isStagingRequested =
    args.includes('--staging') || env.NODE_ENV === 'staging' || env.APP_ENV === 'staging'

  if (isStagingRequested) {
    env.NODE_ENV = 'staging'
  }

  try {
    loadEnv(env, baseDir)
  } catch (err) {
    errorLogger(`❌ ${sanitizeLogString(err.message || 'Failed to load environment')}`)
    return 1
  }

  const databaseUrl = env.DATABASE_URL
  try {
    verifySeedSafety(databaseUrl, isStagingRequested)
  } catch (safetyErr) {
    errorLogger(`❌ ${sanitizeLogString(safetyErr.message)}`)
    return 1
  }

  const targetHost = (() => {
    try {
      return new URL(databaseUrl).host
    } catch {
      return '[DATABASE HOST HIDDEN]'
    }
  })()

  logger(`\nToolForge Seed Runner`)
  logger(`Target Host: ${targetHost}`)
  logger(`Mode: ${isStagingRequested ? 'STAGING' : 'DEVELOPMENT'}`)

  let sslConfig
  try {
    sslConfig = sslResolver(env, isStagingRequested, baseDir)
  } catch (sslErr) {
    errorLogger(`❌ ${sanitizeLogString(sslErr.message)}`)
    return 1
  }

  let pool = null
  let client = null

  try {
    pool = poolFactory({
      connectionString: databaseUrl,
      ssl: sslConfig,
      max: 1,
      connectionTimeoutMillis: 10000,
    })

    client = await pool.connect()
    await runSeeds({
      client,
      isStaging: isStagingRequested,
      logger,
    })
    return 0
  } catch (err) {
    errorLogger(`❌ Seed runner failed: ${sanitizeLogString(err.message || 'Unknown error')}`)
    return 1
  } finally {
    if (client) {
      try {
        client.release()
      } catch (relErr) {
        errorLogger(`⚠️ Error releasing client: ${sanitizeLogString(relErr.message)}`)
      }
    }
    if (pool) {
      try {
        await pool.end()
      } catch (poolErr) {
        errorLogger(`⚠️ Error ending pool: ${sanitizeLogString(poolErr.message)}`)
      }
    }
  }
}

// Auto-run if executed directly
if (process.argv[1] && process.argv[1] === fileURLToPath(import.meta.url)) {
  runCli().then(code => {
    process.exitCode = code
  })
}
