/**
 * ToolForge Unified Migration Runner
 *
 * Manages ordered, transactional database schema migrations with automated tracking
 * via `public.schema_migrations`.
 *
 * Supports explicit environment selection:
 *   node scripts/migrate.js                  (runs against .env)
 *   node scripts/migrate.js --staging        (explicitly runs against .env.staging)
 *   node --env-file=.env.staging scripts/migrate.js --staging
 *
 * Safety & Integrity Guards:
 * - Acquires a session-level PostgreSQL advisory lock before state inspection or DDL.
 * - Validates session identity, database name, and hardened search_path resolution.
 * - Verifies SHA-256 checksums of already-applied migrations (fails closed on mismatch;
 *   explicitly warns on pre-checksum legacy rows with checksum = NULL without fabricating proof).
 * - Enforces explicit role-transition boundaries around Migration 009 (postgres through 009;
 *   toolforge_migrator for post-009 migrations via a NEW authenticated connection).
 * - Each migration executes inside an atomic transaction block (BEGIN ... COMMIT / ROLLBACK).
 * - Staging mode strictly blocks primary ref, localhost, pooler ports, URL ambiguity,
 *   fragments, unexpected query parameters, and credentials exposure in errors/logs.
 */

import { createHash } from 'crypto'
import { readFileSync, existsSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join, resolve } from 'path'
import pg from 'pg'
import { loadEnvironment } from '../src/config/env.js'
import { resolveSslConfig } from '../src/config/ssl.js'
import { sanitizeLogString } from '../src/middleware/errorHandler.js'

const { Pool } = pg
const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const backendDir = resolve(__dirname, '..')

// Primary and staging project identifiers to guard against accidental migration targeting
export const PRIMARY_PROJECT_REF = 'nqmanahvoxozqkqexdxr'
export const STAGING_PROJECT_REF = 'eprbvagxxbkxwozgedkx'

// Strict approved staging database host (Supabase direct connection on port 5432) and database name
export const APPROVED_STAGING_HOST = `db.${STAGING_PROJECT_REF}.supabase.co`
export const EXPECTED_STAGING_DATABASE = 'postgres'

// Forbidden primary direct host (for explicit assertion)
export const FORBIDDEN_PRIMARY_HOST = `db.${PRIMARY_PROJECT_REF}.supabase.co`

// Role-transition boundary marker
export const MIGRATION_009_NAME = '009_bootstrap_roles_and_transfer_ownership.sql'

// Explicit execution role lifecycle around Migration 009
export const MIGRATION_EXECUTION_ROLES = Object.freeze({
  BOOTSTRAP_ADMIN: 'postgres',
  POST_009_MIGRATOR: 'toolforge_migrator',
})

/**
 * Migration Process Exit Codes
 * Explicit exit code semantics for dual-stage CLI operations:
 * - 0: All requested/pending migrations completed successfully.
 * - 1: Migration failure, concurrency conflict, or safety violation.
 * - 2: Bootstrap stage completed, but post-009 migrations remain and require a migrator connection.
 */
export const MIGRATION_EXIT_CODES = Object.freeze({
  SUCCESS: 0,
  FAILURE: 1,
  INCOMPLETE_ROLE_BOUNDARY: 2,
})

// Execution stage classification across the Migration 009 boundary
export const MIGRATION_STAGE = Object.freeze({
  INITIAL_BOOTSTRAP: 'initial-bootstrap',
  MIGRATION_009_TRANSITION: 'migration-009-transition',
  POST_009_MIGRATIONS: 'post-009-migrations',
  FULLY_APPLIED: 'fully-applied',
})

// Stable PostgreSQL 32-bit advisory lock key pair: ('TFMG'=0x54464D47=1413893447, '0091'=0x30303931=808466737)
export const MIGRATION_ADVISORY_LOCK_KEYS = Object.freeze({
  key1: 1413893447,
  key2: 808466737,
})

// Distinct PostgreSQL 32-bit advisory lock key pair for active migration execution serialization:
// ('TFMG'=0x54464D47=1413893447, '0092'=0x30303932=808466738)
export const MIGRATION_EXECUTION_LOCK_KEYS = Object.freeze({
  key1: 1413893447,
  key2: 808466738,
})

// Strict query parameter allowlists for staging DATABASE_URLs
export const ALLOWED_STAGING_SSLMODES = Object.freeze(['require', 'verify-ca', 'verify-full'])
export const ALLOWED_STAGING_QUERY_PARAMS = Object.freeze([
  'sslmode',
  'connect_timeout',
  'application_name',
])

// Permitted resolved active schemas in current_schemas(false)
export const EXPECTED_SEARCH_PATH_SCHEMAS = Object.freeze(['public', 'extensions'])

/**
 * Verified Ordered Migration Registry
 * Strict topological order ensuring all foreign key prerequisites are met.
 * Contains schema migrations only (seeds decoupled into independent seed runner).
 */
export const MIGRATION_REGISTRY = [
  {
    name: '001_initial_schema.sql',
    path: join(backendDir, 'migrations', '001_initial_schema.sql'),
    description: 'Initial schema (profiles, categories, tools, tool_runs, transactions, credits, favorites, reviews)',
  },
  {
    name: '002_indexes.sql',
    path: join(backendDir, 'migrations', '002_indexes.sql'),
    description: 'Performance and full-text search indexes on tools and runs',
  },
  {
    name: '002b_workflows_schema.sql',
    path: join(backendDir, 'migrations', '002b_workflows_schema.sql'),
    description: 'Workflows, workflow steps, workflow runs, and step runs',
  },
  {
    name: '002c_audit_logs.sql',
    path: join(backendDir, 'migrations', '002c_audit_logs.sql'),
    description: 'Admin audit logs and administrative query indexes',
  },
  {
    name: '003_agents_schema.sql',
    path: join(backendDir, 'migrations', '003_agents_schema.sql'),
    description: 'AI agents, capabilities, agent runs, agent run steps',
  },
  {
    name: '004_agent_runs_budget_reservations.sql',
    path: join(backendDir, 'migrations', '004_agent_runs_budget_reservations.sql'),
    description: 'Additive budget reservation column and index on agent_runs',
  },
  {
    name: '005_creator_applications_and_moderation.sql',
    path: join(backendDir, 'migrations', '005_creator_applications_and_moderation.sql'),
    description: 'Creator application queue and agent rejection reasons',
  },
  {
    name: '006_idempotency_keys.sql',
    path: join(backendDir, 'migrations', '006_idempotency_keys.sql'),
    description: 'Execution idempotency table and deduplication index',
  },
  {
    name: '007_refund_uniqueness.sql',
    path: join(backendDir, 'migrations', '007_refund_uniqueness.sql'),
    description: 'Partial unique index on tool run refund transactions',
  },
  {
    name: '008_enable_rls_and_revoke_public_api.sql',
    path: join(backendDir, 'migrations', '008_enable_rls_and_revoke_public_api.sql'),
    description: 'Enable RLS on all 22 public tables and revoke PostgREST public access for anon and authenticated',
    expectedRole: MIGRATION_EXECUTION_ROLES.BOOTSTRAP_ADMIN,
  },
  {
    name: MIGRATION_009_NAME,
    path: join(backendDir, 'migrations', MIGRATION_009_NAME),
    description: 'Bootstrap 8 ToolForge roles (PASSWORD NULL), create 4 domain schemas, transfer ownership of 21 public tables and 3 sequences to toolforge_migrator, and isolate schema_migrations',
    expectedRole: MIGRATION_EXECUTION_ROLES.BOOTSTRAP_ADMIN,
  },
  {
    name: '010_agent_run_refund_uniqueness.sql',
    path: join(backendDir, 'migrations', '010_agent_run_refund_uniqueness.sql'),
    description: 'Partial unique index on agent run refund transactions',
  },
  {
    name: '011_toolforge_migrator_default_privileges.sql',
    path: join(backendDir, 'migrations', '011_toolforge_migrator_default_privileges.sql'),
    description: 'Default privilege hardening for toolforge_migrator on tables, sequences, and routines',
  },
]

/**
 * Recognized Legacy Migration History Compatibility Entries
 * Preserves backward compatibility for databases that previously recorded seed scripts
 * as migrations in public.schema_migrations. These entries are NOT pending schema migrations,
 * will never be executed by the runner, and must not be injected into new databases.
 */
export const LEGACY_COMPATIBILITY_ENTRIES = Object.freeze([
  {
    name: '001_categories.sql',
    path: join(backendDir, 'seeds', '001_categories.sql'),
    description: 'Legacy categories seed previously registered as a migration; accepted for historical tracking only',
  },
])

/**
 * Resolves permitted PostgreSQL execution role(s) for a migration.
 * Migrations through 009 require `postgres`; future migrations ordered after 009
 * default to `toolforge_migrator` unless explicitly overridden.
 *
 * @param {{ name: string, expectedRole?: string, allowedRoles?: string[] }} migration
 * @param {Array<{ name: string }>} [migrations]
 * @returns {string[]}
 */
export function getAllowedExecutionRoles(migration, migrations = MIGRATION_REGISTRY) {
  if (Array.isArray(migration?.allowedRoles) && migration.allowedRoles.length > 0) {
    return migration.allowedRoles
  }
  if (typeof migration?.expectedRole === 'string' && migration.expectedRole.trim()) {
    return [migration.expectedRole.trim()]
  }
  const idx009 = migrations.findIndex(m => m.name === MIGRATION_009_NAME)
  const idxTarget = migrations.findIndex(m => m.name === migration?.name)
  if (idx009 !== -1 && idxTarget > idx009) {
    return [MIGRATION_EXECUTION_ROLES.POST_009_MIGRATOR]
  }
  return [MIGRATION_EXECUTION_ROLES.BOOTSTRAP_ADMIN]
}

/**
 * Classifies the current migration lifecycle stage from applied history and registry position.
 *
 * @param {Array<{ name: string }>} migrations
 * @param {Set<string>} appliedSet
 * @returns {string}
 */
export function classifyMigrationStage(migrations = MIGRATION_REGISTRY, appliedSet = new Set()) {
  const pending = migrations.filter(m => !appliedSet.has(m.name))
  if (pending.length === 0) {
    return MIGRATION_STAGE.FULLY_APPLIED
  }

  const idx009 = migrations.findIndex(m => m.name === MIGRATION_009_NAME)
  if (idx009 === -1) {
    return MIGRATION_STAGE.INITIAL_BOOTSTRAP
  }

  const nextPendingIdx = migrations.findIndex(m => !appliedSet.has(m.name))
  if (!appliedSet.has(MIGRATION_009_NAME)) {
    return nextPendingIdx === idx009
      ? MIGRATION_STAGE.MIGRATION_009_TRANSITION
      : MIGRATION_STAGE.INITIAL_BOOTSTRAP
  }

  const hasPre009Pending = pending.some(m => {
    const idx = migrations.indexOf(m)
    return idx !== -1 && idx < idx009
  })
  return hasPre009Pending ? MIGRATION_STAGE.INITIAL_BOOTSTRAP : MIGRATION_STAGE.POST_009_MIGRATIONS
}

/**
 * Computes deterministic SHA-256 hex checksum of raw SQL text.
 *
 * @param {string} sql
 * @returns {string}
 */
export function computeSqlChecksum(sql) {
  if (typeof sql !== 'string') {
    throw new TypeError('SQL content must be a string to compute checksum')
  }
  return createHash('sha256').update(sql, 'utf8').digest('hex')
}

/**
 * Reads a migration SQL file from disk and returns its SHA-256 hex digest.
 *
 * @param {string} migrationPath
 * @returns {string}
 */
export function computeMigrationChecksum(migrationPath) {
  if (!existsSync(migrationPath)) {
    throw new Error(`Migration file not found on disk: ${migrationPath}`)
  }
  const sql = readFileSync(migrationPath, 'utf8')
  return computeSqlChecksum(sql)
}

/**
 * Acquires the non-blocking session-level PostgreSQL advisory lock before state inspection.
 * Fails closed with [CONCURRENCY CONFLICT] if another session already holds the lock.
 *
 * @param {import('pg').ClientBase} client
 */
export async function acquireMigrationAdvisoryLock(client) {
  const result = await client.query(
    'SELECT pg_catalog.pg_try_advisory_lock($1::int4, $2::int4) AS acquired',
    [MIGRATION_ADVISORY_LOCK_KEYS.key1, MIGRATION_ADVISORY_LOCK_KEYS.key2]
  )
  const acquired = result?.rows?.[0]?.acquired === true
  if (!acquired) {
    throw new Error(
      `[CONCURRENCY CONFLICT] Another migration runner instance holds the ToolForge advisory lock (${MIGRATION_ADVISORY_LOCK_KEYS.key1}, ${MIGRATION_ADVISORY_LOCK_KEYS.key2}). Execution aborted.`
    )
  }
  return true
}

/**
 * Releases the session-level PostgreSQL advisory lock held by the current session.
 * Should only be called when `acquireMigrationAdvisoryLock` returned true.
 *
 * @param {import('pg').ClientBase} client
 */
export async function releaseMigrationAdvisoryLock(client) {
  const result = await client.query(
    'SELECT pg_catalog.pg_advisory_unlock($1::int4, $2::int4) AS unlocked',
    [MIGRATION_ADVISORY_LOCK_KEYS.key1, MIGRATION_ADVISORY_LOCK_KEYS.key2]
  )
  const unlocked = result?.rows?.[0]?.unlocked === true
  if (!unlocked) {
    throw new Error(
      `[CONCURRENCY ERROR] Failed to verify release of ToolForge migration advisory lock (${MIGRATION_ADVISORY_LOCK_KEYS.key1}, ${MIGRATION_ADVISORY_LOCK_KEYS.key2}).`
    )
  }
  return true
}

/**
 * Acquires the non-blocking session-level PostgreSQL execution advisory lock on the active
 * migration execution connection before executing any DDL or tracking queries.
 * Fails closed with [CONCURRENCY CONFLICT] if another execution session holds the lock.
 *
 * Distinct key from MIGRATION_ADVISORY_LOCK_KEYS to ensure database-side execution serialization
 * even if the coordinator connection drops during an active query.
 *
 * @param {import('pg').ClientBase} client
 * @returns {Promise<boolean>}
 */
export async function acquireMigrationExecutionLock(client) {
  const result = await client.query(
    'SELECT pg_catalog.pg_try_advisory_lock($1::int4, $2::int4) AS acquired',
    [MIGRATION_EXECUTION_LOCK_KEYS.key1, MIGRATION_EXECUTION_LOCK_KEYS.key2]
  )
  const acquired = result?.rows?.[0]?.acquired === true
  if (!acquired) {
    throw new Error(
      `[CONCURRENCY CONFLICT] Another migration execution connection is actively processing migrations (${MIGRATION_EXECUTION_LOCK_KEYS.key1}, ${MIGRATION_EXECUTION_LOCK_KEYS.key2}). Execution aborted to prevent concurrent schema mutation.`
    )
  }
  return true
}

/**
 * Releases the session-level PostgreSQL execution advisory lock held by the current execution session.
 * Should only be called when `acquireMigrationExecutionLock` returned true.
 *
 * @param {import('pg').ClientBase} client
 * @returns {Promise<boolean>}
 */
export async function releaseMigrationExecutionLock(client) {
  const result = await client.query(
    'SELECT pg_catalog.pg_advisory_unlock($1::int4, $2::int4) AS unlocked',
    [MIGRATION_EXECUTION_LOCK_KEYS.key1, MIGRATION_EXECUTION_LOCK_KEYS.key2]
  )
  const unlocked = result?.rows?.[0]?.unlocked === true
  if (!unlocked) {
    throw new Error(
      `[CONCURRENCY ERROR] Failed to verify release of ToolForge migration execution lock (${MIGRATION_EXECUTION_LOCK_KEYS.key1}, ${MIGRATION_EXECUTION_LOCK_KEYS.key2}).`
    )
  }
  return true
}

/**
 * Migration Coordinator
 *
 * Manages an uninterrupted session-level PostgreSQL advisory lock across multi-stage,
 * dual-connection migration workflows.
 *
 * Guarantees:
 * 1. Single Lock Across Stages: Acquired on a dedicated coordination connection before
 *    Stage 1 begins, and held continuously throughout Stage 1, the role transition,
 *    and Stage 2.
 * 2. Zero Lock Gap: The lock is NOT released between bootstrap and migrator stages.
 * 3. Connection Health Monitoring: Listens for 'error' and 'end' events on the coordination
 *    connection. If the coordination connection drops or fails, `assertActive()` fails closed
 *    immediately, preventing uncoordinated concurrent migrations.
 * 4. Nested Acquisition Prevention: Re-entrant and idempotent on the same coordinator instance.
 *    If already held, `acquire()` asserts health and returns true without attempting duplicate
 *    or conflicting locks that could cause self-deadlock.
 * 5. Strict Cleanup: Outer `finally` in `runCli()` guarantees that `release()` is called.
 */
export class MigrationCoordinator {
  constructor({
    lockKeys = MIGRATION_ADVISORY_LOCK_KEYS,
    logger = console.log,
  } = {}) {
    this.lockKeys = lockKeys
    this.logger = logger
    this.pool = null
    this.client = null
    this.isHeld = false
    this.isLost = false
    this.failureError = null
    this.cancellationListeners = new Set()
  }

  /**
   * Registers a listener to be invoked immediately when the coordination connection drops.
   * Returns an unsubscribe function.
   *
   * @param {Function} listener
   * @returns {Function} Unsubscribe callback
   */
  onCoordinationLost(listener) {
    if (typeof listener === 'function') {
      this.cancellationListeners.add(listener)
      if (this.isLost) {
        try {
          listener(this.failureError || new Error('[CONCURRENCY ERROR] Migration coordination connection lost.'))
        } catch {}
      }
    }
    return () => {
      this.cancellationListeners.delete(listener)
    }
  }

  /**
   * Internal notifier when the coordination connection drops or errors.
   *
   * @param {Error} err
   */
  notifyLoss(err) {
    this.isLost = true
    this.failureError = err instanceof Error
      ? (err.message.startsWith('[CONCURRENCY ERROR]')
          ? err
          : new Error(`[CONCURRENCY ERROR] Migration coordination connection error: ${err.message}`))
      : new Error('[CONCURRENCY ERROR] Migration coordination connection lost.')
    for (const listener of this.cancellationListeners) {
      try {
        listener(this.failureError)
      } catch (listenerErr) {
        this.logger(`   ⚠️  Error in coordination cancellation listener: ${sanitizeLogString(listenerErr.message)}`)
      }
    }
  }

  /**
   * Acquires the session-level PostgreSQL advisory lock on a dedicated coordination connection.
   * Idempotent: If already held by this coordinator, asserts health and returns true.
   *
   * @param {string} connectionUrl
   * @param {Object} [options]
   * @param {Object} [options.ssl]
   * @param {Function} [options.poolFactory]
   * @returns {Promise<boolean>}
   */
  async acquire(connectionUrl, { ssl, poolFactory = config => new Pool(config) } = {}) {
    if (this.isHeld) {
      this.assertActive()
      return true
    }

    if (!connectionUrl) {
      throw new Error('[CONCURRENCY ERROR] Connection URL is required to acquire migration coordination lock.')
    }

    this.pool = poolFactory({
      connectionString: connectionUrl,
      ssl,
      max: 1,
      connectionTimeoutMillis: 15000,
    })

    this.client = await this.pool.connect()

    if (typeof this.client?.on === 'function') {
      this.client.on('error', err => {
        this.logger(`   ⚠️  [CONCURRENCY WARNING] Migration coordination connection error: ${sanitizeLogString(err.message)}`)
        this.notifyLoss(err)
      })
      this.client.on('end', () => {
        this.notifyLoss(new Error('[CONCURRENCY ERROR] Migration coordination connection ended unexpectedly.'))
      })
      this.client.on('close', () => {
        this.notifyLoss(new Error('[CONCURRENCY ERROR] Migration coordination connection closed unexpectedly.'))
      })
    }

    const result = await this.client.query(
      'SELECT pg_catalog.pg_try_advisory_lock($1::int4, $2::int4) AS acquired',
      [this.lockKeys.key1, this.lockKeys.key2]
    )

    const acquired = result?.rows?.[0]?.acquired === true
    if (!acquired) {
      await this.cleanup()
      throw new Error(
        `[CONCURRENCY CONFLICT] Another migration runner instance holds the ToolForge advisory lock (${this.lockKeys.key1}, ${this.lockKeys.key2}). Execution aborted.`
      )
    }

    this.isHeld = true
    this.isLost = false
    this.failureError = null
    return true
  }

  /**
   * Asserts that the coordination lock is currently active and healthy.
   * Throws fail-closed error if the lock was never acquired or if the connection dropped.
   */
  assertActive() {
    if (!this.isHeld) {
      throw new Error(
        `[CONCURRENCY ERROR] Migration coordination lock (${this.lockKeys.key1}, ${this.lockKeys.key2}) is not held! Cannot execute migrations without active coordination.`
      )
    }
    if (this.isLost) {
      let detail = '.'
      if (this.failureError?.message) {
        const cleanMsg = this.failureError.message
          .replace(/^\[CONCURRENCY ERROR\]\s*/i, '')
          .replace(/^Migration coordination connection (?:error|lost):\s*/i, '')
        detail = `: ${cleanMsg}`
      }
      throw new Error(
        `[CONCURRENCY ERROR] Migration coordination lock (${this.lockKeys.key1}, ${this.lockKeys.key2}) was lost${detail} Execution aborted to prevent uncoordinated concurrent migrations.`
      )
    }
  }

  /**
   * Releases the advisory lock and closes the dedicated coordination connection cleanly.
   *
   * @returns {Promise<boolean>}
   */
  async release() {
    if (!this.isHeld) {
      return false
    }
    try {
      if (this.client && !this.isLost) {
        await this.client.query(
          'SELECT pg_catalog.pg_advisory_unlock($1::int4, $2::int4) AS unlocked',
          [this.lockKeys.key1, this.lockKeys.key2]
        )
      }
    } catch (err) {
      this.logger(`   ⚠️  Error unlocking advisory lock: ${sanitizeLogString(err.message)}`)
    } finally {
      await this.cleanup()
      this.isHeld = false
    }
    return true
  }

  async cleanup() {
    if (this.client) {
      try {
        this.client.release()
      } catch {}
      this.client = null
    }
    if (this.pool) {
      try {
        await this.pool.end()
      } catch {}
      this.pool = null
    }
  }
}

/**
 * Ensures `public.schema_migrations` exists and supports the `checksum` column.
 * Checks `pg_catalog` first so post-009 runs under `toolforge_migrator` perform
 * zero unnecessary DDL when the table and column already exist.
 *
 * @param {import('pg').ClientBase} client
 * @param {{ currentUser?: string }} [options]
 */
export async function ensureMigrationsTable(client, { currentUser } = {}) {
  const checkResult = await client.query(`
    SELECT
      pg_catalog.to_regclass('public.schema_migrations') IS NOT NULL AS table_exists,
      EXISTS (
        SELECT 1
        FROM pg_catalog.pg_attribute a
        JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = 'schema_migrations'
          AND a.attname = 'checksum'
          AND NOT a.attisdropped
      ) AS has_checksum_column
  `)

  const row = checkResult?.rows?.[0] || {}
  const tableExists = row.table_exists === true
  const hasChecksumColumn = row.has_checksum_column === true

  if (tableExists && hasChecksumColumn) {
    return
  }

  if (tableExists && !hasChecksumColumn) {
    if (currentUser === MIGRATION_EXECUTION_ROLES.POST_009_MIGRATOR) {
      throw new Error(
        '[SAFETY VIOLATION] public.schema_migrations is missing required "checksum" column, and connected role "toolforge_migrator" lacks table ownership to alter it. Run under "postgres" first.'
      )
    }
    await client.query(`
      ALTER TABLE public.schema_migrations
        ADD COLUMN IF NOT EXISTS checksum VARCHAR(64);
    `)
    return
  }

  if (currentUser && currentUser !== MIGRATION_EXECUTION_ROLES.BOOTSTRAP_ADMIN) {
    throw new Error(
      `[SAFETY VIOLATION] public.schema_migrations does not exist and cannot be created under role "${currentUser}". Bootstrap requires "${MIGRATION_EXECUTION_ROLES.BOOTSTRAP_ADMIN}".`
    )
  }

  await client.query(`
    CREATE TABLE IF NOT EXISTS public.schema_migrations (
      name VARCHAR(255) PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      checksum VARCHAR(64)
    );
  `)
}

/**
 * Reads all applied migration records (including nullable historical checksums)
 * from `public.schema_migrations` in deterministic order.
 *
 * @param {import('pg').ClientBase} client
 * @returns {Promise<Array<{ name: string, applied_at?: any, checksum: string | null }>>}
 */
export async function getAppliedMigrationRecords(client) {
  const result = await client.query(
    'SELECT name, applied_at, checksum FROM public.schema_migrations ORDER BY applied_at ASC, name ASC'
  )
  return (result?.rows || []).map(row => ({
    name: row.name,
    applied_at: row.applied_at,
    checksum: row.checksum ?? null,
  }))
}

/**
 * Returns a Set of already-applied migration names from `public.schema_migrations`.
 *
 * @param {import('pg').ClientBase} client
 * @returns {Promise<Set<string>>}
 */
export async function getAppliedMigrations(client) {
  const records = await getAppliedMigrationRecords(client)
  return new Set(records.map(r => r.name))
}

/**
 * Verifies SHA-256 checksums of all previously applied migrations.
 * - Fails closed if an applied migration record is missing from registry or disk.
 * - Fails closed if a non-null recorded checksum differs from the current file.
 * - Supports recognized legacy compatibility entries (e.g. 001_categories.sql) for
 *   historical databases where seed records were stored in schema_migrations.
 * - Preserves backward compatibility for legacy rows where checksum IS NULL,
 *   emitting an explicit warning that historical contents were never recorded
 *   and therefore cannot be cryptographically verified.
 *
 * @param {{
 *   migrations: Array<{ name: string, path: string }>,
 *   appliedRecords: Array<{ name: string, checksum: string | null }>,
 *   legacyEntries?: Array<{ name: string, path: string }>,
 *   logger?: Function,
 * }} options
 * @returns {{ verifiedMigrations: string[], unverifiedLegacyMigrations: string[] }}
 */
export function verifyAppliedMigrationChecksums({
  migrations,
  appliedRecords,
  legacyEntries = LEGACY_COMPATIBILITY_ENTRIES,
  logger = () => {},
}) {
  const byName = new Map(migrations.map(m => [m.name, m]))
  const legacyByName = new Map((legacyEntries || []).map(e => [e.name, e]))
  const verifiedMigrations = []
  const unverifiedLegacyMigrations = []

  for (const record of appliedRecords) {
    const migration = byName.get(record.name) || legacyByName.get(record.name)
    if (!migration) {
      throw new Error(
        `[INTEGRITY VIOLATION] Applied migration "${record.name}" recorded in public.schema_migrations is missing from MIGRATION_REGISTRY. Execution aborted.`
      )
    }

    const currentChecksum = computeMigrationChecksum(migration.path)
    if (record.checksum === null || record.checksum === undefined || record.checksum === '') {
      unverifiedLegacyMigrations.push(record.name)
      logger(
        `   ⚠️  Legacy migration "${record.name}" has no stored checksum (checksum = NULL); historical contents at execution time are unverified.`
      )
      continue
    }

    if (record.checksum !== currentChecksum) {
      throw new Error(
        `[INTEGRITY VIOLATION] Checksum mismatch for applied migration "${record.name}" (recorded=${record.checksum}, current=${currentChecksum}). Modifying applied migrations is forbidden.`
      )
    }

    verifiedMigrations.push(record.name)
  }

  return { verifiedMigrations, unverifiedLegacyMigrations }
}

/**
 * Validates that applied migration records form a contiguous, non-duplicate, recognized
 * prefix of the ordered migration registry, preventing silent history gaps or unknown records.
 * Supports recognized legacy compatibility entries for databases with historical seed records.
 *
 * @param {Object} params
 * @param {Array<{ name: string, path: string }>} params.migrations
 * @param {Array<{ name: string, checksum?: string | null, executed_at?: string | Date }>} params.appliedRecords
 * @param {Array<{ name: string, path: string }>} [params.legacyEntries]
 * @returns {true}
 */
export function validateMigrationHistory({ migrations, appliedRecords, legacyEntries = LEGACY_COMPATIBILITY_ENTRIES }) {
  if (!Array.isArray(migrations)) {
    throw new TypeError('migrations must be an array')
  }
  if (!Array.isArray(appliedRecords)) {
    throw new TypeError('appliedRecords must be an array')
  }

  // 1. Verify no duplicate migration names in the registry
  const registryNames = new Set()
  for (const m of migrations) {
    if (!m || typeof m.name !== 'string') {
      throw new Error('[INTEGRITY VIOLATION] Migration registry contains invalid migration entry.')
    }
    if (registryNames.has(m.name)) {
      throw new Error(
        `[INTEGRITY VIOLATION] Migration registry contains duplicate migration name "${m.name}". Execution aborted.`
      )
    }
    registryNames.add(m.name)
  }

  const legacyNames = new Set((legacyEntries || []).map(e => e.name))

  // 2. Verify no duplicates in applied records and that all applied records exist in registry or legacy entries
  const appliedNames = new Set()
  for (const record of appliedRecords) {
    if (!record || typeof record.name !== 'string') {
      throw new Error('[INTEGRITY VIOLATION] Applied migration record contains invalid entry.')
    }
    if (appliedNames.has(record.name)) {
      throw new Error(
        `[INTEGRITY VIOLATION] Applied migration history contains duplicate entry "${record.name}". Execution aborted.`
      )
    }
    appliedNames.add(record.name)

    if (!registryNames.has(record.name) && !legacyNames.has(record.name)) {
      throw new Error(
        `[INTEGRITY VIOLATION] Database history contains unrecognized migration "${record.name}" that does not exist in the migration registry. Execution aborted.`
      )
    }
  }

  // 3. Strict contiguous prefix verification based on topological registry order
  // If an earlier migration in the registry is unapplied, no subsequent migration may be applied.
  let firstUnappliedIndex = -1
  for (let i = 0; i < migrations.length; i += 1) {
    const isApplied = appliedNames.has(migrations[i].name)
    if (!isApplied) {
      if (firstUnappliedIndex === -1) {
        firstUnappliedIndex = i
      }
    } else {
      if (firstUnappliedIndex !== -1) {
        const unappliedName = migrations[firstUnappliedIndex].name
        const appliedName = migrations[i].name
        throw new Error(
          `[INTEGRITY VIOLATION] Migration history gap detected: "${unappliedName}" is unapplied, but subsequent migration "${appliedName}" has already been applied. Execution aborted.`
        )
      }
    }
  }

  // 4. Legacy seed gap check: if legacy seed is recorded, verify preceding initial schema was applied
  if (appliedNames.has('001_categories.sql') && !appliedNames.has('001_initial_schema.sql')) {
    throw new Error(
      '[INTEGRITY VIOLATION] Migration history gap detected: legacy entry "001_categories.sql" recorded without preceding migration "001_initial_schema.sql". Execution aborted.'
    )
  }

  return true
}

/**
 * Executes a single migration file inside an atomic transaction.
 * Only records the migration and its SHA-256 checksum in `public.schema_migrations`
 * if execution succeeds.
 *
 * @param {import('pg').ClientBase} client
 * @param {{ name: string, path: string }} migration
 */
/**
 * Executes a single migration file inside an atomic transaction with active coordination monitoring.
 *
 * Safety & Coordination Loss Invariants:
 * 1. Pre-flight Check: Rejects execution immediately if coordination lock was already lost.
 * 2. In-flight Cancellation: Subscribes to coordinator's `onCoordinationLost` to abort in-flight queries.
 * 3. Race Abort: Promise.race between the migration query and cancellation signal ensures immediate
 *    rejection if the coordination connection drops while the query is running.
 * 4. Post-Query & Pre-Commit Checkpoints: Asserts coordination health before inserting tracking records and
 *    before issuing COMMIT.
 * 5. Guaranteed Rollback: Rolls back transaction whenever cancellation or error occurs.
 * 6. Scoped Cancellation: Listener is strictly unsubscribed in finally, preventing interference with subsequent queries.
 *
 * @param {import('pg').ClientBase} client
 * @param {{ name: string, path: string }} migration
 * @param {Object} [options]
 * @param {MigrationCoordinator} [options.coordinator]
 * @returns {Promise<{ name: string, checksum: string }>}
 */
export async function applyMigration(client, migration, { coordinator = null } = {}) {
  if (!existsSync(migration.path)) {
    throw new Error(`Migration file not found on disk: ${migration.path}`)
  }

  // Checkpoint 1: Pre-flight check
  if (coordinator) {
    coordinator.assertActive()
  }

  const sql = readFileSync(migration.path, 'utf8')
  const checksum = computeSqlChecksum(sql)

  let unsubscribeLoss = null
  let inFlightLossError = null
  const abortController = new AbortController()

  if (coordinator) {
    unsubscribeLoss = coordinator.onCoordinationLost((lossErr) => {
      inFlightLossError = lossErr || new Error('[CONCURRENCY ERROR] Migration coordination connection lost.')
      try {
        abortController.abort(inFlightLossError)
      } catch {}
    })
  }

  await client.query('BEGIN')
  try {
    // Checkpoint 2: Immediate check before query execution
    if (inFlightLossError || coordinator?.isLost) {
      throw inFlightLossError || new Error('[CONCURRENCY ERROR] Coordination connection lost before migration query.')
    }

    if (coordinator) {
      await Promise.race([
        client.query(sql),
        new Promise((_, reject) => {
          if (abortController.signal.aborted) {
            reject(inFlightLossError || new Error('[CONCURRENCY ERROR] Coordination connection lost.'))
          } else {
            abortController.signal.addEventListener('abort', () => {
              reject(inFlightLossError || new Error('[CONCURRENCY ERROR] Coordination connection lost during in-flight migration.'))
            }, { once: true })
          }
        }),
      ])
    } else {
      await client.query(sql)
    }

    // Checkpoint 3: Post-query verification
    if (inFlightLossError || coordinator?.isLost) {
      throw inFlightLossError || new Error('[CONCURRENCY ERROR] Coordination connection lost during query execution. Rolling back.')
    }

    // Record migration in schema_migrations
    await client.query(
      'INSERT INTO public.schema_migrations (name, checksum) VALUES ($1, $2)',
      [migration.name, checksum]
    )

    // Checkpoint 4: Pre-commit verification
    if (inFlightLossError || coordinator?.isLost) {
      throw inFlightLossError || new Error('[CONCURRENCY ERROR] Coordination connection lost before transaction commit. Rolling back.')
    }

    await client.query('COMMIT')
    return { name: migration.name, checksum }
  } catch (err) {
    try {
      await client.query('ROLLBACK')
    } catch (rollbackErr) {
      console.error('[MigrationRunner] Error during ROLLBACK:', sanitizeLogString(rollbackErr.message))
    }
    throw err
  } finally {
    if (unsubscribeLoss) {
      unsubscribeLoss()
    }
  }
}

/**
 * PostgreSQL SSL/TLS Configuration Resolver and Log Sanitizer (re-exported)
 */
export { resolveSslConfig }
export { sanitizeLogString }

/**
 * Validates that staging execution strictly targets the approved staging database hostname
 * and blocks primary project ref, localhost, unexpected ports/databases/protocols, URL
 * ambiguity, fragments, unexpected query parameters, or credential leaks in errors.
 *
 * @param {string} databaseUrl
 * @param {boolean} isStagingRequested
 */
export function verifyStagingSafety(databaseUrl, isStagingRequested) {
  if (!databaseUrl || typeof databaseUrl !== 'string' || !databaseUrl.trim()) {
    throw new Error('DATABASE_URL is missing or empty')
  }

  if (/[\s\\]/.test(databaseUrl)) {
    throw new Error('DATABASE_URL is malformed or contains invalid whitespace/escape characters')
  }

  let parsedUrl
  try {
    parsedUrl = new URL(databaseUrl)
  } catch {
    throw new Error('DATABASE_URL is malformed or invalid')
  }

  if (!parsedUrl.hostname) {
    throw new Error('DATABASE_URL is malformed or missing hostname')
  }

  const protocol = parsedUrl.protocol.toLowerCase()
  if (protocol !== 'postgresql:' && protocol !== 'postgres:') {
    if (isStagingRequested) {
      throw new Error(
        `[SAFETY VIOLATION] Staging migration requested, but database URL protocol "${protocol}" is invalid! Expected postgresql:// or postgres://. Execution aborted.`
      )
    }
    throw new Error(`DATABASE_URL is malformed: unsupported protocol "${protocol}"`)
  }

  // Detect ambiguous multi-@ authority or dangling empty port (e.g. host:/db)
  const afterScheme = databaseUrl.slice(parsedUrl.protocol.length + 2)
  const authorityPart = afterScheme.split(/[/?#]/)[0]
  if (authorityPart.split('@').length > 2) {
    throw new Error(
      isStagingRequested
        ? '[SAFETY VIOLATION] Staging migration requested, but database URL contains ambiguous authority delimiters (@). Execution aborted.'
        : 'DATABASE_URL is malformed: ambiguous authority delimiters'
    )
  }
  const hostPortPart = authorityPart.includes('@') ? authorityPart.split('@')[1] : authorityPart
  if (/:\s*$/.test(hostPortPart)) {
    throw new Error('DATABASE_URL is malformed: empty port specifier')
  }

  let decodedUsername = parsedUrl.username || ''
  try {
    decodedUsername = decodeURIComponent(decodedUsername)
  } catch {
    throw new Error(
      isStagingRequested
        ? '[SAFETY VIOLATION] Staging migration requested, but database username contains invalid percent-encoding. Execution aborted.'
        : 'DATABASE_URL is malformed: invalid percent-encoding in username'
    )
  }

  const urlPath = parsedUrl.pathname || ''
  const urlSearch = parsedUrl.search || ''

  // Universal Primary Database Protection: Reject primary project ref and forbidden primary host in ALL execution modes
  if (
    parsedUrl.hostname === FORBIDDEN_PRIMARY_HOST ||
    parsedUrl.hostname.includes(PRIMARY_PROJECT_REF) ||
    decodedUsername.includes(PRIMARY_PROJECT_REF) ||
    urlPath.includes(PRIMARY_PROJECT_REF) ||
    urlSearch.includes(PRIMARY_PROJECT_REF)
  ) {
    throw new Error(
      `[SAFETY VIOLATION] Database URL targets primary project ref "${PRIMARY_PROJECT_REF}"! Execution aborted.`
    )
  }

  // Guard staging database from unflagged development runs
  if (!isStagingRequested) {
    if (
      parsedUrl.hostname === APPROVED_STAGING_HOST ||
      parsedUrl.hostname.includes(STAGING_PROJECT_REF) ||
      decodedUsername.includes(STAGING_PROJECT_REF) ||
      urlPath.includes(STAGING_PROJECT_REF) ||
      urlSearch.includes(STAGING_PROJECT_REF)
    ) {
      throw new Error(
        `[SAFETY VIOLATION] Database URL targets staging project ref "${STAGING_PROJECT_REF}", but staging mode was not requested (--staging). Execution aborted.`
      )
    }
  }

  if (isStagingRequested) {
    // 1. Reject localhost or loopback addresses in staging mode
    if (
      parsedUrl.hostname === 'localhost' ||
      parsedUrl.hostname === '127.0.0.1' ||
      parsedUrl.hostname === '::1' ||
      parsedUrl.hostname === '[::1]' ||
      parsedUrl.hostname.endsWith('.localhost')
    ) {
      throw new Error(
        `[SAFETY VIOLATION] Staging migration requested, but database hostname is localhost/loopback ("${parsedUrl.hostname}")! Execution aborted.`
      )
    }

    // 2. Strict hostname equality: must match the approved staging direct database host exactly
    if (parsedUrl.hostname !== APPROVED_STAGING_HOST) {
      throw new Error(
        `[SAFETY VIOLATION] Staging migration requested, but database hostname "${parsedUrl.hostname}" does not match approved staging host "${APPROVED_STAGING_HOST}"! Execution aborted.`
      )
    }

    // 3. Strict port validation: direct connection MUST use port 5432 (reject pooler port 6543 or non-standard ports)
    const port = parsedUrl.port || '5432'
    if (port !== '5432') {
      throw new Error(
        `[SAFETY VIOLATION] Staging migration requested, but database port "${port}" is invalid! Staging migrations require direct connection port 5432. Execution aborted.`
      )
    }

    // 4. Strict database name validation in connection URL path
    const dbName = parsedUrl.pathname.replace(/^\/+/, '')
    if (dbName !== EXPECTED_STAGING_DATABASE || parsedUrl.pathname !== `/${EXPECTED_STAGING_DATABASE}`) {
      throw new Error(
        `[SAFETY VIOLATION] Staging migration requested, but database name "${dbName || '(empty)'}" does not match expected staging database "${EXPECTED_STAGING_DATABASE}"! Execution aborted.`
      )
    }

    // 5. Reject URL fragments (#) to prevent parser confusion
    if (databaseUrl.includes('#') || parsedUrl.hash) {
      throw new Error(
        '[SAFETY VIOLATION] Staging migration requested, but database URL contains a URL fragment (#). Execution aborted.'
      )
    }

    // 6. Require explicit username in staging URLs
    if (!decodedUsername) {
      throw new Error(
        '[SAFETY VIOLATION] Staging migration requested, but database URL omits username! Execution aborted.'
      )
    }

    // 7. Strict query parameter allowlist (never echo parameter values in errors)
    if (databaseUrl.includes('?') && (!parsedUrl.search || parsedUrl.search === '?')) {
      throw new Error(
        '[SAFETY VIOLATION] Staging migration requested, but database URL has trailing empty query marker (?). Execution aborted.'
      )
    }
    if (parsedUrl.search) {
      const rawQuery = parsedUrl.search.slice(1)

      const seenParams = new Set()
      for (const pair of rawQuery.split('&')) {
        if (!pair || !pair.includes('=')) {
          throw new Error(
            '[SAFETY VIOLATION] Staging migration requested, but database URL contains a malformed query parameter! Execution aborted.'
          )
        }
        const eqIdx = pair.indexOf('=')
        const rawKey = pair.slice(0, eqIdx)
        const rawValue = pair.slice(eqIdx + 1)

        let key
        let value
        try {
          key = decodeURIComponent(rawKey).toLowerCase()
          value = decodeURIComponent(rawValue)
        } catch {
          throw new Error(
            '[SAFETY VIOLATION] Staging migration requested, but database URL query parameter has invalid encoding! Execution aborted.'
          )
        }

        if (seenParams.has(key)) {
          throw new Error(
            `[SAFETY VIOLATION] Staging migration requested, but database URL repeats query parameter "${key}"! Execution aborted.`
          )
        }
        seenParams.add(key)

        if (!ALLOWED_STAGING_QUERY_PARAMS.includes(key)) {
          throw new Error(
            `[SAFETY VIOLATION] Staging migration requested, but database URL contains disallowed query parameter "${key}"! Execution aborted.`
          )
        }

        if (key === 'sslmode' && !ALLOWED_STAGING_SSLMODES.includes(value)) {
          throw new Error(
            `[SAFETY VIOLATION] Staging migration requested, but query parameter "sslmode" value is disallowed! Permitted: ${ALLOWED_STAGING_SSLMODES.join(', ')}. Execution aborted.`
          )
        }

        if (key === 'connect_timeout') {
          if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 60) {
            throw new Error(
              '[SAFETY VIOLATION] Staging migration requested, but query parameter "connect_timeout" must be an integer between 1 and 60! Execution aborted.'
            )
          }
        }

        if (key === 'application_name') {
          if (!/^[A-Za-z0-9_.-]{1,64}$/.test(value)) {
            throw new Error(
              '[SAFETY VIOLATION] Staging migration requested, but query parameter "application_name" contains invalid characters or length! Execution aborted.'
            )
          }
        }
      }
    }
  }
}

/**
 * Normalizes PostgreSQL name[] output (array or "{a,b}" string) into a JS string array.
 *
 * @param {string[] | string | null | undefined} value
 * @returns {string[] | null}
 */
function normalizePgSchemaArray(value) {
  if (Array.isArray(value)) {
    return value.map(v => String(v))
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
      return null
    }
    const inner = trimmed.slice(1, -1).trim()
    if (!inner) return []
    return inner.split(',').map(part => part.trim().replace(/^"|"$/g, ''))
  }
  return null
}

/**
 * Validates that session search_path resolves cleanly with `public` first in active schemas,
 * zero `$user`/rogue schema shadowing prior to `public`, zero `pg_temp` injection, and
 * `pg_catalog` first in `current_schemas(true)`.
 *
 * @param {{
 *   currentUser: string,
 *   searchPath?: string,
 *   effectiveSchemas: string[] | string,
 *   fullSchemas: string[] | string,
 * }} state
 */
export function validateSearchPathState({
  currentUser,
  searchPath,
  effectiveSchemas,
  fullSchemas,
}) {
  const effective = normalizePgSchemaArray(effectiveSchemas)
  const full = normalizePgSchemaArray(fullSchemas)

  if (!effective || effective.length === 0) {
    throw new Error(
      `[SAFETY VIOLATION] Unable to verify active PostgreSQL search_path schemas (current_schemas(false)) for role "${currentUser}". Execution aborted.`
    )
  }

  if (effective[0] !== 'public') {
    throw new Error(
      `[SAFETY VIOLATION] PostgreSQL schema shadowing risk for role "${currentUser}": expected "public" as first resolved schema, found "${effective[0]}" ([${effective.join(', ')}]). Execution aborted.`
    )
  }

  for (const schema of effective) {
    if (!EXPECTED_SEARCH_PATH_SCHEMAS.includes(schema)) {
      throw new Error(
        `[SAFETY VIOLATION] Unexpected active schema "${schema}" in PostgreSQL search_path for role "${currentUser}" (allowed: ${EXPECTED_SEARCH_PATH_SCHEMAS.join(', ')}). Execution aborted.`
      )
    }
  }

  if (!full || full.length < 2 || full[0] !== 'pg_catalog' || full[1] !== 'public') {
    throw new Error(
      `[SAFETY VIOLATION] Unsafe full schema resolution order for role "${currentUser}" (expected pg_catalog, public first; found: [${full ? full.join(', ') : 'NONE'}]). Execution aborted.`
    )
  }

  if (typeof searchPath === 'string') {
    const tokens = searchPath
      .split(',')
      .map(t => t.trim().replace(/^"|"$/g, ''))
      .filter(Boolean)

    if (tokens.some(t => t.toLowerCase().startsWith('pg_temp'))) {
      throw new Error(
        `[SAFETY VIOLATION] Explicit pg_temp schema detected in search_path "${searchPath}" for role "${currentUser}". Execution aborted.`
      )
    }

    const allowedSequences = [
      ['$user', 'public'],
      ['$user', 'public', 'extensions'],
      ['public'],
      ['public', 'extensions'],
    ]
    const matchesAllowed = allowedSequences.some(
      seq => seq.length === tokens.length && seq.every((s, idx) => tokens[idx] === s)
    )
    if (!matchesAllowed) {
      throw new Error(
        `[SAFETY VIOLATION] Unexpected search_path setting "${searchPath}" for role "${currentUser}". Execution aborted.`
      )
    }
  }
}

/**
 * Verifies live PostgreSQL session identity (`current_user`, `current_database`, hardened
 * `search_path` / `current_schemas`) fail-closed before acquiring locks or running SQL.
 *
 * @param {import('pg').ClientBase} client
 * @param {{ isStaging?: boolean, expectedDatabase?: string }} [options]
 * @returns {Promise<{ currentUser: string, currentDatabase: string, searchPath: string, effectiveSchemas: string[] }>}
 */
export async function verifyExecutionIdentity(
  client,
  { isStaging = false, expectedDatabase = EXPECTED_STAGING_DATABASE } = {}
) {
  const identityResult = await client.query(`
    SELECT
      session_user AS session_user,
      current_user AS current_user,
      current_database() AS current_database,
      pg_catalog.current_setting('search_path', true) AS search_path,
      pg_catalog.current_schemas(false) AS effective_schemas,
      pg_catalog.current_schemas(true) AS full_schemas
  `)
  const row = identityResult?.rows?.[0]

  if (!row?.session_user || !row?.current_user || !row?.current_database) {
    throw new Error(
      '[SAFETY VIOLATION] Unable to verify live PostgreSQL session identity (session_user/current_user/current_database). Execution aborted.'
    )
  }

  if (row.session_user !== row.current_user) {
    throw new Error(
      `[SAFETY VIOLATION] Session identity divergence detected: session_user "${row.session_user}" !== current_user "${row.current_user}". Execution aborted.`
    )
  }

  const permittedSessionRoles = [
    MIGRATION_EXECUTION_ROLES.BOOTSTRAP_ADMIN,
    MIGRATION_EXECUTION_ROLES.POST_009_MIGRATOR,
  ]
  if (!permittedSessionRoles.includes(row.session_user) || !permittedSessionRoles.includes(row.current_user)) {
    throw new Error(
      `[SAFETY VIOLATION] Migration runner cannot execute under PostgreSQL role (session: "${row.session_user}", current: "${row.current_user}"). Allowed roles: ${permittedSessionRoles.join(', ')}. Execution aborted.`
    )
  }

  if (isStaging && expectedDatabase && row.current_database !== expectedDatabase) {
    throw new Error(
      `[SAFETY VIOLATION] Staging migration expected database "${expectedDatabase}", but connected to "${row.current_database}"! Execution aborted.`
    )
  }

  validateSearchPathState({
    currentUser: row.current_user,
    searchPath: row.search_path,
    effectiveSchemas: row.effective_schemas,
    fullSchemas: row.full_schemas,
  })

  return {
    sessionUser: row.session_user,
    currentUser: row.current_user,
    currentDatabase: row.current_database,
    searchPath: row.search_path,
    effectiveSchemas: normalizePgSchemaArray(row.effective_schemas),
  }
}

/**
 * Orchestrates ordered execution of pending migrations with advisory locking,
 * checksum verification, stage-aware execution identity checks, and clean halting at
 * the Migration 009 -> post-009 role boundary.
 *
 * @param {Object} options
 * @param {import('pg').ClientBase} options.client
 * @param {Array<{ name: string, path: string, expectedRole?: string, allowedRoles?: string[] }>} [options.migrations]
 * @param {boolean} [options.isStaging]
 * @param {Function} [options.logger]
 * @returns {Promise<{
 *   applied: string[],
 *   skipped: string[],
 *   stage: string,
 *   haltedAtRoleBoundary: boolean,
 *   nextRequiredRole: string | null,
 *   nextAllowedRoles: string[],
 *   boundaryMigration: string | null,
 *   remainingMigrations: string[],
 *   checksumAudit: { verifiedMigrations: string[], unverifiedLegacyMigrations: string[] }
 * }>}
 */
export async function runMigrations(clientOrOptions = {}, maybeOptions = {}) {
  let opts = clientOrOptions
  if (clientOrOptions && (typeof clientOrOptions.query === 'function' || typeof clientOrOptions.connect === 'function')) {
    opts = { client: clientOrOptions, ...maybeOptions }
  }
  const {
    client,
    migrations = MIGRATION_REGISTRY,
    isStaging = false,
    logger = console.log,
    coordinator = null,
  } = opts
  const { sessionUser, currentUser, currentDatabase } = await verifyExecutionIdentity(client, { isStaging })

  let selfCoordinatorLockAcquired = false
  let executionLockAcquired = false
  let primaryError = null

  try {
    if (coordinator) {
      coordinator.assertActive()
    } else {
      selfCoordinatorLockAcquired = await acquireMigrationAdvisoryLock(client)
    }

    // Acquire the execution lock on the active migration execution connection
    // Guarantees database-side serialization for DDL operations even if coordination connection drops mid-flight
    executionLockAcquired = await acquireMigrationExecutionLock(client)

    await ensureMigrationsTable(client, { currentUser })

    const appliedRecords = await getAppliedMigrationRecords(client)
    validateMigrationHistory({ migrations, appliedRecords })
    const checksumAudit = verifyAppliedMigrationChecksums({
      migrations,
      appliedRecords,
      logger,
    })

    const appliedSet = new Set(appliedRecords.map(r => r.name))
    const stage = classifyMigrationStage(migrations, appliedSet)
    const pendingMigrations = migrations.filter(m => !appliedSet.has(m.name))

    const applied = []
    const skipped = []

    if (pendingMigrations.length === 0) {
      for (const migration of migrations) {
        if (appliedSet.has(migration.name)) {
          skipped.push(migration.name)
        }
      }
      logger(`\n── Starting Database Migration Suite (Total registered: ${migrations.length}) ──`)
      logger(`ℹ️  PostgreSQL Role: ${currentUser} (session: ${sessionUser}) | Database: ${currentDatabase} | Stage: ${stage}`)
      logger(`✅ All ${migrations.length} migrations are already applied (0 pending).`)
      return {
        sessionUser,
        currentUser,
        applied,
        skipped,
        stage,
        haltedAtRoleBoundary: false,
        nextRequiredRole: null,
        nextAllowedRoles: [],
        boundaryMigration: null,
        remainingMigrations: [],
        checksumAudit,
      }
    }

    const firstPending = pendingMigrations[0]
    const firstAllowedRoles = getAllowedExecutionRoles(firstPending, migrations)
    if (!firstAllowedRoles.includes(currentUser) || !firstAllowedRoles.includes(sessionUser)) {
      throw new Error(
        `[SAFETY VIOLATION] Migration "${firstPending.name}" requires PostgreSQL role [${firstAllowedRoles.join(', ')}], but connected as session "${sessionUser}" / current "${currentUser}" on database "${currentDatabase}" (stage: ${stage}). Connect with a new authenticated "${firstAllowedRoles[0]}" connection.`
      )
    }

    logger(`\n── Starting Database Migration Suite (Total registered: ${migrations.length}) ──`)
    logger(`ℹ️  PostgreSQL Role: ${currentUser} (session: ${sessionUser}) | Database: ${currentDatabase} | Stage: ${stage}`)
    if (isStaging) {
      logger(`ℹ️  Environment: STAGING (isolated project)`)
    }

    let haltedAtRoleBoundary = false
    let nextRequiredRole = null
    let nextAllowedRoles = []
    let boundaryMigration = null
    let remainingMigrations = []

    for (let i = 0; i < migrations.length; i += 1) {
      const migration = migrations[i]
      if (appliedSet.has(migration.name)) {
        logger(`   ⏭  Skipped (already applied): ${migration.name}`)
        skipped.push(migration.name)
        continue
      }

      const allowedRoles = getAllowedExecutionRoles(migration, migrations)
      if (!allowedRoles.includes(currentUser) || !allowedRoles.includes(sessionUser)) {
        haltedAtRoleBoundary = true
        nextRequiredRole = allowedRoles[0]
        nextAllowedRoles = allowedRoles
        boundaryMigration = migration.name
        remainingMigrations = migrations
          .slice(i)
          .filter(m => !appliedSet.has(m.name))
          .map(m => m.name)

        logger(`\n⏸️  Role-transition boundary reached at "${migration.name}".`)
        logger(`   Current authenticated session role "${currentUser}" has completed all permitted migrations for this stage.`)
        logger(`   Next required PostgreSQL login identity: ${allowedRoles.join(' | ')}`)
        logger(`   Remaining pending migrations (${remainingMigrations.length}): ${remainingMigrations.join(', ')}`)
        logger(`   Action required: Open a NEW authenticated connection as "${nextRequiredRole}" and re-run the migration runner.`)
        break
      }

      if (coordinator) {
        coordinator.assertActive()
      }

      logger(`   ▶  Applying: ${migration.name}...`)
      try {
        await applyMigration(client, migration, { coordinator })
        appliedSet.add(migration.name)
        logger(`   ✅ Applied: ${migration.name}`)
        applied.push(migration.name)
      } catch (err) {
        const sanitized = sanitizeLogString(err.message || 'Unknown database error')
        logger(`   ❌ FAILED: ${migration.name}`)
        logger(`      Error: ${sanitized}`)
        throw new Error(`Migration "${migration.name}" failed: ${sanitized}`)
      }
    }

    if (!haltedAtRoleBoundary) {
      logger(`\n🎉 Migration run complete. Applied: ${applied.length}, Skipped: ${skipped.length}.`)
    }

    return {
      sessionUser,
      currentUser,
      applied,
      skipped,
      stage,
      haltedAtRoleBoundary,
      nextRequiredRole,
      nextAllowedRoles,
      boundaryMigration,
      remainingMigrations,
      checksumAudit,
    }
  } catch (err) {
    primaryError = err
    throw err
  } finally {
    if (executionLockAcquired) {
      try {
        await releaseMigrationExecutionLock(client)
      } catch (unlockErr) {
        const sanitizedUnlock = sanitizeLogString(unlockErr.message || 'Unknown execution unlock error')
        if (primaryError) {
          logger(`   ⚠️  Execution advisory lock release failed during error cleanup: ${sanitizedUnlock}`)
        } else {
          throw new Error(sanitizedUnlock)
        }
      }
    }
    if (selfCoordinatorLockAcquired) {
      try {
        await releaseMigrationAdvisoryLock(client)
      } catch (unlockErr) {
        const sanitizedUnlock = sanitizeLogString(unlockErr.message || 'Unknown coordinator unlock error')
        if (primaryError) {
          logger(`   ⚠️  Coordinator advisory lock release failed during error cleanup: ${sanitizedUnlock}`)
        } else {
          throw new Error(sanitizedUnlock)
        }
      }
    }
  }
}

/**
 * Resolves the dual database connection strings required for the ToolForge migration runner.
 * Enforces strict fail-closed isolation:
 * - Reads `TOOLFORGE_BOOTSTRAP_DATABASE_URL` (role `postgres`, for migrations 001-009)
 * - Reads `TOOLFORGE_MIGRATOR_DATABASE_URL` (role `toolforge_migrator`, for post-009 migrations 010+)
 * - Strictly rejects silent fallback to legacy `DATABASE_URL` or ambiguous strings.
 *
 * @param {Object} [envVars]
 * @returns {{ bootstrapUrl: string | null, migratorUrl: string | null }}
 */
export function resolveMigrationUrls(envVars = process.env) {
  const bootstrapUrl = envVars.TOOLFORGE_BOOTSTRAP_DATABASE_URL?.trim() || null
  const migratorUrl = envVars.TOOLFORGE_MIGRATOR_DATABASE_URL?.trim() || null

  // Explicitly check for forbidden legacy fallback attempt
  if (!bootstrapUrl && !migratorUrl) {
    if (envVars.DATABASE_URL) {
      throw new Error(
        '[SECURITY FATAL] Migration runner requires explicit TOOLFORGE_BOOTSTRAP_DATABASE_URL or TOOLFORGE_MIGRATOR_DATABASE_URL. Silent fallback to legacy DATABASE_URL is strictly forbidden.'
      )
    }
    throw new Error(
      '[CONFIG ERROR] Neither TOOLFORGE_BOOTSTRAP_DATABASE_URL nor TOOLFORGE_MIGRATOR_DATABASE_URL is configured. Execution aborted.'
    )
  }

  return {
    bootstrapUrl,
    migratorUrl,
  }
}

// ── CLI Invocation ─────────────────────────────────────────────────────────

/**
 * Executes the dual-connection migration runner CLI workflow cleanly and returns a process exit code,
 * ensuring database client release and pool shutdown complete in `finally`.
 *
 * Supports multi-stage execution across the Migration 009 role-transition boundary:
 * 1. Bootstrap Connection (TOOLFORGE_BOOTSTRAP_DATABASE_URL as role `postgres`):
 *    Executes migrations 001 through 009, creating domain roles and transferring table ownership.
 * 2. Migrator Connection (TOOLFORGE_MIGRATOR_DATABASE_URL as role `toolforge_migrator`):
 *    Executes post-009 migrations (010, 011, etc.) under the new authenticated session.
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
    return MIGRATION_EXIT_CODES.FAILURE
  }

  let bootstrapUrl = null
  let migratorUrl = null
  try {
    const urls = resolveMigrationUrls(env)
    bootstrapUrl = urls.bootstrapUrl
    migratorUrl = urls.migratorUrl
  } catch (urlErr) {
    errorLogger(`❌ ${sanitizeLogString(urlErr.message)}`)
    return MIGRATION_EXIT_CODES.FAILURE
  }

  const getMaskedHost = (urlStr) => {
    try {
      return new URL(urlStr).host
    } catch {
      return '[DATABASE HOST HIDDEN]'
    }
  }

  logger(`\nToolForge Dual-Connection Migration Runner`)
  if (bootstrapUrl) {
    logger(`Bootstrap Target: ${getMaskedHost(bootstrapUrl)}`)
  }
  if (migratorUrl) {
    logger(`Migrator Target:  ${getMaskedHost(migratorUrl)}`)
  }
  logger(`Mode:             ${isStagingRequested ? 'STAGING' : 'DEVELOPMENT'}`)

  let sslConfig
  try {
    sslConfig = sslResolver(env, isStagingRequested, baseDir)
  } catch (sslErr) {
    errorLogger(`❌ ${sanitizeLogString(sslErr.message)}`)
    return MIGRATION_EXIT_CODES.FAILURE
  }

  if (bootstrapUrl) {
    try {
      verifyStagingSafety(bootstrapUrl, isStagingRequested)
    } catch (safetyErr) {
      errorLogger(`❌ Bootstrap URL safety violation: ${sanitizeLogString(safetyErr.message)}`)
      return MIGRATION_EXIT_CODES.FAILURE
    }
  }

  if (migratorUrl) {
    try {
      verifyStagingSafety(migratorUrl, isStagingRequested)
    } catch (safetyErr) {
      errorLogger(`❌ Migrator URL safety violation: ${sanitizeLogString(safetyErr.message)}`)
      return MIGRATION_EXIT_CODES.FAILURE
    }
  }

  // ── Establish Single Migration Coordination Lock Across Complete Operation ──
  const coordinatorUrl = bootstrapUrl || migratorUrl
  const coordinator = new MigrationCoordinator({ logger })
  try {
    await coordinator.acquire(coordinatorUrl, { ssl: sslConfig, poolFactory })
    logger(`\n🔒 Migration coordination lock acquired on ${getMaskedHost(coordinatorUrl)}.`)
  } catch (coordErr) {
    errorLogger(`\n❌ Concurrency coordination failed: ${sanitizeLogString(coordErr.message)}`)
    return MIGRATION_EXIT_CODES.FAILURE
  }

  try {
    // ── Stage 1: Bootstrap execution (if TOOLFORGE_BOOTSTRAP_DATABASE_URL provided) ──
    let bootstrapResult = null
    let bootstrapReachedRoleBoundary = false
    let remainingBoundaryMigrations = []

    if (bootstrapUrl) {
      let bootstrapPool = null
      let bootstrapClient = null
      try {
        bootstrapPool = poolFactory({
          connectionString: bootstrapUrl,
          ssl: sslConfig,
          connectionTimeoutMillis: 15000,
        })
        bootstrapClient = await bootstrapPool.connect()
        bootstrapResult = await runMigrations({
          client: bootstrapClient,
          isStaging: isStagingRequested,
          logger,
          coordinator,
        })
        if (bootstrapResult?.haltedAtRoleBoundary === true) {
          bootstrapReachedRoleBoundary = true
          remainingBoundaryMigrations = bootstrapResult.remainingMigrations || []
        }
      } catch (err) {
        if (
          err.message?.includes('requires PostgreSQL role [toolforge_migrator]') ||
          err.message?.includes('Connect with a new authenticated "toolforge_migrator" connection')
        ) {
          bootstrapReachedRoleBoundary = true
          remainingBoundaryMigrations = ['010_agent_run_refund_uniqueness.sql', '011_toolforge_migrator_default_privileges.sql']
          logger(`\n⏸️  Bootstrap stage completed: all pre-009 migrations are applied. Next required role is "toolforge_migrator".`)
        } else {
          errorLogger(`\n❌ Bootstrap migration execution failed: ${sanitizeLogString(err.message)}`)
          return MIGRATION_EXIT_CODES.FAILURE
        }
      } finally {
        if (bootstrapClient) {
          try {
            bootstrapClient.release()
          } catch (releaseErr) {
            errorLogger(`⚠️  Error releasing bootstrap database client: ${sanitizeLogString(releaseErr.message)}`)
          }
        }
        if (bootstrapPool) {
          try {
            await bootstrapPool.end()
          } catch (poolErr) {
            errorLogger(`⚠️  Error shutting down bootstrap database pool: ${sanitizeLogString(poolErr.message)}`)
          }
        }
      }
    }

    // Determine if post-009 execution under toolforge_migrator is required
    const shouldRunMigratorStage =
      (!bootstrapUrl && migratorUrl) ||
      bootstrapReachedRoleBoundary

    if (shouldRunMigratorStage) {
      // Check coordination lock health before transitioning to Stage 2
      try {
        coordinator.assertActive()
      } catch (activeErr) {
        errorLogger(`\n❌ Concurrency coordination failed before Stage 2: ${sanitizeLogString(activeErr.message)}`)
        return MIGRATION_EXIT_CODES.FAILURE
      }

      if (!migratorUrl) {
        const remainingNames = remainingBoundaryMigrations.length > 0
          ? remainingBoundaryMigrations
          : ['010_agent_run_refund_uniqueness.sql', '011_toolforge_migrator_default_privileges.sql']
        logger(`\n⏸️  Bootstrap stage completed: migrations through 009 are applied.`)
        logger(`   Post-009 migrations remain pending (${remainingNames.length}): ${remainingNames.join(', ')}`)
        logger(`   A separate execution using TOOLFORGE_MIGRATOR_DATABASE_URL is required to complete the migration suite.`)
        return MIGRATION_EXIT_CODES.INCOMPLETE_ROLE_BOUNDARY
      }

      logger(`\n🔄 Transitioning to post-009 migration connection as toolforge_migrator (coordination lock preserved)...`)
      let migratorPool = null
      let migratorClient = null
      try {
        migratorPool = poolFactory({
          connectionString: migratorUrl,
          ssl: sslConfig,
          connectionTimeoutMillis: 15000,
        })
        migratorClient = await migratorPool.connect()
        await runMigrations({
          client: migratorClient,
          isStaging: isStagingRequested,
          logger,
          coordinator,
        })
        return MIGRATION_EXIT_CODES.SUCCESS
      } catch (err) {
        errorLogger(`\n❌ Migrator migration execution failed: ${sanitizeLogString(err.message)}`)
        return MIGRATION_EXIT_CODES.FAILURE
      } finally {
        if (migratorClient) {
          try {
            migratorClient.release()
          } catch (releaseErr) {
            errorLogger(`⚠️  Error releasing migrator database client: ${sanitizeLogString(releaseErr.message)}`)
          }
        }
        if (migratorPool) {
          try {
            await migratorPool.end()
          } catch (poolErr) {
            errorLogger(`⚠️  Error shutting down migrator database pool: ${sanitizeLogString(poolErr.message)}`)
          }
        }
      }
    }

    return MIGRATION_EXIT_CODES.SUCCESS
  } finally {
    try {
      await coordinator.release()
      logger(`\n🔓 Migration coordination lock released.`)
    } catch (releaseErr) {
      errorLogger(`⚠️  Error releasing migration coordination lock: ${sanitizeLogString(releaseErr.message)}`)
    }
  }
}

// Only execute CLI automatically if invoked directly from node CLI
if (process.argv[1] && resolve(process.argv[1]) === resolve(__filename)) {
  runCli().then(exitCode => {
    process.exitCode = exitCode
  })
}
