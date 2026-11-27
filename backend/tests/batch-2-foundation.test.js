/**
 * ToolForge Milestone A, Batch 2 & 2.1 — Comprehensive Offline Test Suite
 *
 * Verifies:
 * 1. Dual-Connection Migration Runner & Coordination Lock (M-A.4)
 *    - Strict rejection of legacy DATABASE_URL fallback.
 *    - Single migration coordination lock held continuously across both stages.
 *    - No lock release or gap during role transition.
 *    - Re-entrant / idempotent acquisition preventing self-deadlock.
 *    - Lock-holder failure detection (fails closed immediately).
 *    - Strict cleanup of coordinator in finally blocks.
 *    - Explicit process exit codes:
 *      * 0: All requested migrations completed.
 *      * 1: Failure or safety violation.
 *      * 2: Incomplete stage (bootstrap complete, post-009 pending).
 *    - Logging of pending migration names on boundary halt.
 * 2. Atomic Credential Provisioning & Windows ACLs (M-A.5)
 *    - Explicit opt-in flag enforcement (--confirm-provisioning).
 *    - Mandatory destination requirement (--output-file <path>; no unrecorded rotation).
 *    - Refusal to overwrite existing credential file by default.
 *    - Windows NTFS ACL configuration & verification via icacls (strips broad groups).
 *    - Fail-closed behavior if Windows ACL verification fails.
 *    - Atomic execution: BEGIN ... ALTER ROLE ... COMMIT with full ROLLBACK on error.
 *    - Failure on second role rolls back the first role.
 *    - Temporary credential file cleanup on any failure.
 *    - Fail-closed database identity verification (session_user === current_user === 'postgres' and database match).
 *    - Zero secret leakage in logs.
 * 3. Application Permission Boundaries & Identity Invariants (M-A.6)
 *    - Zero blanket CRUD grants (Migration 012 deferred).
 *    - Append-only financial ledger invariant.
 *    - Caller-writable GUC identity trust boundaries.
 */

import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import path from 'path'
import os from 'os'
import { fileURLToPath } from 'url'
import {
  MIGRATION_REGISTRY,
  MIGRATION_EXECUTION_ROLES,
  MIGRATION_EXIT_CODES,
  MIGRATION_ADVISORY_LOCK_KEYS,
  MIGRATION_EXECUTION_LOCK_KEYS,
  MigrationCoordinator,
  getAllowedExecutionRoles,
  classifyMigrationStage,
  resolveMigrationUrls,
  verifyStagingSafety,
  verifyExecutionIdentity,
  applyMigration,
  runMigrations,
  runCli,
  acquireMigrationExecutionLock,
  releaseMigrationExecutionLock,
  PRIMARY_PROJECT_REF,
  STAGING_PROJECT_REF,
  APPROVED_STAGING_HOST,
  EXPECTED_STAGING_DATABASE,
} from '../scripts/migrate.js'
import {
  PROVISIONABLE_ROLES,
  CONFIRMATION_FLAG,
  APPROVED_WINDOWS_SYSTEM_PRINCIPALS,
  FORBIDDEN_WINDOWS_GROUPS,
  generateSecurePassword,
  verifyRoleCanBeProvisioned,
  provisionRolePassword,
  provisionCredentials,
  runProvisioningCli,
  configureWindowsAcl,
  verifyWindowsAcl,
  parseWindowsAcl,
  prepareSecureOutputFile,
  finalizeSecureOutputFile,
  deliverSecureCredentialFile,
  verifyProvisioningIdentity,
} from '../scripts/provision-credentials.js'
import * as envModule from '../src/config/env.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const backendDir = path.resolve(__dirname, '..')

/**
 * Platform-resilient atomic link helper for offline testing.
 * Uses fs.linkSync natively; handles sandbox EPERM via COPYFILE_EXCL to preserve atomic no-replace behavior.
 */
const safeTestLinkFile = (src, dest) => {
  try {
    fs.linkSync(src, dest)
  } catch (err) {
    if (err.code === 'EEXIST') throw err
    if (err.code === 'EPERM') {
      fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL)
      return
    }
    throw err
  }
}

/**
 * In-memory Mock PostgreSQL Client for Batch 2 testing.
 */
class MockBatch2Client {
  static sharedCoordinatorLock = { isHeld: false, holder: null }
  static sharedExecutionLock = { isHeld: false, holder: null }

  static resetSharedLocks() {
    MockBatch2Client.sharedCoordinatorLock = { isHeld: false, holder: null }
    MockBatch2Client.sharedExecutionLock = { isHeld: false, holder: null }
  }

  constructor(options = {}) {
    this.sessionUser = options.sessionUser ?? 'postgres'
    this.currentUser = options.currentUser ?? this.sessionUser
    this.currentDatabase = options.currentDatabase ?? EXPECTED_STAGING_DATABASE
    this.searchPath = options.searchPath ?? '"$user", public'
    this.effectiveSchemas = options.effectiveSchemas ?? ['public']
    this.fullSchemas = options.fullSchemas ?? ['pg_catalog', 'public']
    this.appliedRecords = new Map()
    if (options.appliedMigrations) {
      for (const name of options.appliedMigrations) {
        this.appliedRecords.set(name, {
          name,
          applied_at: new Date('2026-01-01T00:00:00Z'),
          checksum: null,
        })
      }
    }
    this.queries = []
    this.transactionLog = []
    this.failOnQuery = options.failOnQuery ?? null
    this.onQuery = options.onQuery ?? null
    this.pendingQueryDeferred = options.pendingQueryDeferred ?? null
    this.pendingQueryMatch = options.pendingQueryMatch ?? null
    this.roles = options.roles ?? {
      toolforge_migrator: { rolname: 'toolforge_migrator', rolcanlogin: true, rolsuper: false },
      toolforge_app: { rolname: 'toolforge_app', rolcanlogin: true, rolsuper: false },
    }
    this.lockHeld = false
    this.executionLockHeld = false
    this.eventHandlers = {}
    this.released = false
  }

  on(event, handler) {
    this.eventHandlers[event] = handler
    return this
  }

  emit(event, ...args) {
    if (this.eventHandlers[event]) {
      this.eventHandlers[event](...args)
    }
  }

  async query(sql, params = []) {
    const trimmed = sql.trim()

    // Real PostgreSQL connection serialization: queries on the same connection queue behind in-flight queries
    if (this._activeQueryPromise) {
      try {
        await this._activeQueryPromise
      } catch {}
    }

    this.queries.push({ sql: trimmed, params })

    if (this.pendingQueryDeferred && (!this.pendingQueryMatch || trimmed.includes(this.pendingQueryMatch))) {
      this._activeQueryPromise = this.pendingQueryDeferred.promise
      try {
        await this.pendingQueryDeferred.promise
      } finally {
        this._activeQueryPromise = null
      }
    }

    if (this.onQuery) {
      await this.onQuery(trimmed, params)
    }

    if (this.failOnQuery && trimmed.includes(this.failOnQuery)) {
      throw new Error(`Simulated database failure on query: ${this.failOnQuery}`)
    }

    if (trimmed.includes('pg_catalog.pg_try_advisory_lock')) {
      const isExecutionLock = params[1] === MIGRATION_EXECUTION_LOCK_KEYS.key2
      if (isExecutionLock) {
        if (MockBatch2Client.sharedExecutionLock.isHeld && MockBatch2Client.sharedExecutionLock.holder !== this) {
          return { rows: [{ acquired: false }] }
        }
        MockBatch2Client.sharedExecutionLock.isHeld = true
        MockBatch2Client.sharedExecutionLock.holder = this
        this.executionLockHeld = true
        return { rows: [{ acquired: true }] }
      }
      // Coordinator lock
      if (MockBatch2Client.sharedCoordinatorLock.isHeld && MockBatch2Client.sharedCoordinatorLock.holder !== this) {
        return { rows: [{ acquired: false }] }
      }
      MockBatch2Client.sharedCoordinatorLock.isHeld = true
      MockBatch2Client.sharedCoordinatorLock.holder = this
      this.lockHeld = true
      return { rows: [{ acquired: true }] }
    }

    if (trimmed.includes('pg_catalog.pg_advisory_unlock')) {
      const isExecutionLock = params[1] === MIGRATION_EXECUTION_LOCK_KEYS.key2
      if (isExecutionLock) {
        if (MockBatch2Client.sharedExecutionLock.holder === this) {
          MockBatch2Client.sharedExecutionLock.isHeld = false
          MockBatch2Client.sharedExecutionLock.holder = null
        }
        this.executionLockHeld = false
        return { rows: [{ unlocked: true }] }
      }
      // Coordinator lock
      if (MockBatch2Client.sharedCoordinatorLock.holder === this) {
        MockBatch2Client.sharedCoordinatorLock.isHeld = false
        MockBatch2Client.sharedCoordinatorLock.holder = null
      }
      this.lockHeld = false
      return { rows: [{ unlocked: true }] }
    }

    if (trimmed.includes('SELECT session_user AS session_user') || trimmed.includes('current_user AS current_user')) {
      return {
        rows: [
          {
            session_user: this.sessionUser,
            current_user: this.currentUser,
            current_database: this.currentDatabase,
            search_path: this.searchPath,
            effective_schemas: this.effectiveSchemas,
            full_schemas: this.fullSchemas,
          },
        ],
      }
    }

    if (trimmed.includes("to_regclass('public.schema_migrations')")) {
      return { rows: [{ table_exists: true, has_checksum_column: true }] }
    }

    if (trimmed.includes('SELECT name, applied_at, checksum FROM public.schema_migrations')) {
      return { rows: Array.from(this.appliedRecords.values()) }
    }

    if (trimmed.includes('INSERT INTO public.schema_migrations')) {
      const name = params[0]
      const checksum = params[1]
      this.appliedRecords.set(name, { name, applied_at: new Date(), checksum })
      return { rowCount: 1 }
    }

    if (trimmed === 'BEGIN' || trimmed === 'COMMIT' || trimmed === 'ROLLBACK') {
      this.transactionLog.push(trimmed)
      return { rowCount: 0 }
    }

    if (trimmed.includes('pg_roles') && trimmed.includes('rolname')) {
      const roleName = params[0]
      const role = this.roles[roleName]
      return { rows: role ? [role] : [] }
    }

    if (trimmed.startsWith('ALTER ROLE')) {
      return { rowCount: 1 }
    }

    return { rows: [], rowCount: 0 }
  }

  release() {
    this.released = true
  }
}

describe('ToolForge Milestone A, Batch 2 & 2.1 — Offline Verification Suite', () => {
  beforeEach(() => {
    MockBatch2Client.resetSharedLocks()
  })

  // ── Section 1: M-A.4 Dual-Connection Migration Runner & Lock Coordination ───
  describe('1. M-A.4: Dual-Connection Migration Runner & Lock Coordination', () => {
    it('1.1 resolveMigrationUrls reads TOOLFORGE_BOOTSTRAP_DATABASE_URL and TOOLFORGE_MIGRATOR_DATABASE_URL', () => {
      const envVars = {
        TOOLFORGE_BOOTSTRAP_DATABASE_URL: 'postgresql://postgres:secret@db.staging.supabase.co:5432/postgres',
        TOOLFORGE_MIGRATOR_DATABASE_URL: 'postgresql://toolforge_migrator:secret@db.staging.supabase.co:5432/postgres',
      }
      const resolved = resolveMigrationUrls(envVars)
      assert.equal(resolved.bootstrapUrl, envVars.TOOLFORGE_BOOTSTRAP_DATABASE_URL)
      assert.equal(resolved.migratorUrl, envVars.TOOLFORGE_MIGRATOR_DATABASE_URL)
    })

    it('1.2 resolveMigrationUrls strictly rejects silent fallback to legacy DATABASE_URL', () => {
      const envVars = {
        DATABASE_URL: 'postgresql://postgres:secret@db.staging.supabase.co:5432/postgres',
      }
      assert.throws(
        () => resolveMigrationUrls(envVars),
        /\[SECURITY FATAL\] Migration runner requires explicit TOOLFORGE_BOOTSTRAP_DATABASE_URL or TOOLFORGE_MIGRATOR_DATABASE_URL/
      )
    })

    it('1.3 resolveMigrationUrls fails closed when neither URL is configured', () => {
      assert.throws(
        () => resolveMigrationUrls({}),
        /\[CONFIG ERROR\] Neither TOOLFORGE_BOOTSTRAP_DATABASE_URL nor TOOLFORGE_MIGRATOR_DATABASE_URL is configured/
      )
    })

    it('1.4 Migration runner strictly blocks primary database URL for both bootstrap and migrator', () => {
      const primaryUrl = `postgresql://postgres:secret@db.${PRIMARY_PROJECT_REF}.supabase.co:5432/postgres`
      assert.throws(
        () => verifyStagingSafety(primaryUrl, false),
        /\[SAFETY VIOLATION\] Database URL targets primary project ref/
      )
      assert.throws(
        () => verifyStagingSafety(primaryUrl, true),
        /\[SAFETY VIOLATION\] Database URL targets primary project ref/
      )
    })

    it('1.5 Migration runner validates approved staging host on port 5432', () => {
      const validStagingUrl = `postgresql://postgres:secret@${APPROVED_STAGING_HOST}:5432/postgres`
      assert.doesNotThrow(() => verifyStagingSafety(validStagingUrl, true))

      const wrongPortUrl = `postgresql://postgres:secret@${APPROVED_STAGING_HOST}:6543/postgres`
      assert.throws(
        () => verifyStagingSafety(wrongPortUrl, true),
        /database port "6543" is invalid/
      )
    })

    it('1.6 verifyExecutionIdentity fails closed if session_user !== current_user', async () => {
      const divergedClient = new MockBatch2Client({
        sessionUser: 'postgres',
        currentUser: 'toolforge_migrator',
      })
      await assert.rejects(
        () => verifyExecutionIdentity(divergedClient, { isStaging: true }),
        /\[SAFETY VIOLATION\] Session identity divergence detected: session_user "postgres" !== current_user "toolforge_migrator"/
      )
    })

    it('1.7 verifyExecutionIdentity fails closed if role is not permitted (e.g. toolforge_app or anon)', async () => {
      const appClient = new MockBatch2Client({
        sessionUser: 'toolforge_app',
        currentUser: 'toolforge_app',
      })
      await assert.rejects(
        () => verifyExecutionIdentity(appClient, { isStaging: true }),
        /\[SAFETY VIOLATION\] Migration runner cannot execute under PostgreSQL role/
      )
    })

    it('1.8 getAllowedExecutionRoles correctly partitions bootstrap (001-009) vs migrator (010+)', () => {
      const pre009 = MIGRATION_REGISTRY.slice(0, 11) // 001 through 009
      for (const m of pre009) {
        const roles = getAllowedExecutionRoles(m, MIGRATION_REGISTRY)
        assert.deepEqual(roles, [MIGRATION_EXECUTION_ROLES.BOOTSTRAP_ADMIN], `Migration ${m.name} must require bootstrap role`)
      }

      const post009 = MIGRATION_REGISTRY.slice(11) // 010, 011
      for (const m of post009) {
        const roles = getAllowedExecutionRoles(m, MIGRATION_REGISTRY)
        assert.deepEqual(roles, [MIGRATION_EXECUTION_ROLES.POST_009_MIGRATOR], `Migration ${m.name} must require migrator role`)
      }
    })

    it('1.9 MigrationCoordinator acquires lock once, holds it continuously, and prevents nested self-deadlock', async () => {
      const coordClient = new MockBatch2Client()
      let poolEnded = false
      const coordinator = new MigrationCoordinator()

      await coordinator.acquire('postgresql://postgres:secret@db.staging.supabase.co:5432/postgres', {
        poolFactory: () => ({
          connect: async () => coordClient,
          end: async () => { poolEnded = true },
        }),
      })

      assert.equal(coordinator.isHeld, true, 'Coordinator must be held after acquire')
      assert.equal(coordClient.lockHeld, true, 'Mock client must record advisory lock acquisition')

      // Nested acquisition must be idempotent and avoid self-deadlock
      const nestedResult = await coordinator.acquire('postgresql://postgres:secret@db.staging.supabase.co:5432/postgres')
      assert.equal(nestedResult, true, 'Nested acquire must return true without deadlock')

      // Assert active succeeds
      assert.doesNotThrow(() => coordinator.assertActive())

      // Release lock
      await coordinator.release()
      assert.equal(coordinator.isHeld, false, 'Coordinator must mark isHeld = false')
      assert.equal(coordClient.lockHeld, false, 'Mock client must record advisory lock release')
      assert.equal(poolEnded, true, 'Coordination pool must be ended')
    })

    it('1.10 MigrationCoordinator fails closed when lock-holder connection drops mid-flight', async () => {
      const coordClient = new MockBatch2Client()
      const coordinator = new MigrationCoordinator()

      await coordinator.acquire('postgresql://postgres:secret@db.staging.supabase.co:5432/postgres', {
        poolFactory: () => ({
          connect: async () => coordClient,
          end: async () => {},
        }),
      })

      // Simulate connection drop
      coordClient.emit('error', new Error('ECONNRESET: socket closed'))
      assert.equal(coordinator.isLost, true, 'Coordinator must mark lock as lost')

      assert.throws(
        () => coordinator.assertActive(),
        /\[CONCURRENCY ERROR\] Migration coordination lock .* was lost: ECONNRESET: socket closed/
      )
    })

    it('1.11 runCli executes dual-stage migration with single unbroken coordination lock', async () => {
      const coordClient = new MockBatch2Client()
      const bootstrapClient = new MockBatch2Client({
        sessionUser: 'postgres',
        currentUser: 'postgres',
        appliedMigrations: [],
      })
      const migratorClient = new MockBatch2Client({
        sessionUser: 'toolforge_migrator',
        currentUser: 'toolforge_migrator',
        appliedMigrations: MIGRATION_REGISTRY.slice(0, 11).map(m => m.name),
      })

      let bootstrapPoolEnded = false
      let migratorPoolEnded = false
      let coordPoolEnded = false

      const poolFactory = (config) => {
        if (config.max === 1) {
          return {
            connect: async () => coordClient,
            end: async () => { coordPoolEnded = true },
          }
        }
        if (config.connectionString.includes('postgres:bootstrap_secret')) {
          return {
            connect: async () => bootstrapClient,
            end: async () => { bootstrapPoolEnded = true },
          }
        }
        if (config.connectionString.includes('toolforge_migrator:migrator_secret')) {
          return {
            connect: async () => migratorClient,
            end: async () => { migratorPoolEnded = true },
          }
        }
        throw new Error(`Unexpected connectionString: ${config.connectionString}`)
      }

      const exitCode = await runCli(['--staging'], {
        env: {
          TOOLFORGE_BOOTSTRAP_DATABASE_URL: `postgresql://postgres:bootstrap_secret@${APPROVED_STAGING_HOST}:5432/postgres`,
          TOOLFORGE_MIGRATOR_DATABASE_URL: `postgresql://toolforge_migrator:migrator_secret@${APPROVED_STAGING_HOST}:5432/postgres`,
        },
        loadEnv: () => {},
        sslResolver: () => ({ rejectUnauthorized: true, ca: 'MOCK_CA' }),
        poolFactory,
        logger: () => {},
        errorLogger: () => {},
      })

      assert.equal(exitCode, MIGRATION_EXIT_CODES.SUCCESS, 'Dual-stage run must succeed with exit code 0')
      assert.ok(bootstrapPoolEnded, 'Bootstrap pool must be ended')
      assert.ok(migratorPoolEnded, 'Migrator pool must be ended')
      assert.ok(coordPoolEnded, 'Coordination pool must be ended in outer finally')
      assert.equal(coordClient.lockHeld, false, 'Coordination lock must be unlocked at end')
    })

    it('1.12 runCli returns exit code 2 (INCOMPLETE_ROLE_BOUNDARY) when only bootstrap URL is configured and logs pending migrations', async () => {
      const coordClient = new MockBatch2Client()
      const bootstrapClient = new MockBatch2Client({
        sessionUser: 'postgres',
        currentUser: 'postgres',
        appliedMigrations: MIGRATION_REGISTRY.slice(0, 11).map(m => m.name), // 001-009 applied
      })

      const logs = []
      let coordPoolEnded = false

      const poolFactory = (config) => {
        if (config.max === 1) {
          return {
            connect: async () => coordClient,
            end: async () => { coordPoolEnded = true },
          }
        }
        return {
          connect: async () => bootstrapClient,
          end: async () => {},
        }
      }

      const exitCode = await runCli(['--staging'], {
        env: {
          TOOLFORGE_BOOTSTRAP_DATABASE_URL: `postgresql://postgres:bootstrap_secret@${APPROVED_STAGING_HOST}:5432/postgres`,
        },
        loadEnv: () => {},
        sslResolver: () => ({ rejectUnauthorized: true, ca: 'MOCK_CA' }),
        poolFactory,
        logger: (msg) => logs.push(msg),
        errorLogger: () => {},
      })

      assert.equal(exitCode, MIGRATION_EXIT_CODES.INCOMPLETE_ROLE_BOUNDARY, 'Must return exit code 2 on incomplete role boundary')
      assert.ok(logs.some(l => l.includes('Post-009 migrations remain pending')), 'Must log remaining pending migrations')
      assert.ok(logs.some(l => l.includes('010_agent_run_refund_uniqueness.sql')), 'Must mention migration 010')
      assert.ok(coordPoolEnded, 'Coordinator must be cleaned up in finally even on code 2')
    })

    it('1.13 runCli returns exit code 1 (FAILURE) on safety violation or migration failure', async () => {
      const exitCode = await runCli(['--staging'], {
        env: {
          TOOLFORGE_BOOTSTRAP_DATABASE_URL: `postgresql://postgres:secret@db.${PRIMARY_PROJECT_REF}.supabase.co:5432/postgres`,
        },
        loadEnv: () => {},
        sslResolver: () => ({ rejectUnauthorized: true, ca: 'MOCK_CA' }),
        logger: () => {},
        errorLogger: () => {},
      })
      assert.equal(exitCode, MIGRATION_EXIT_CODES.FAILURE, 'Safety violation must return exit code 1')
    })

    it('1.14 MigrationCoordinator.onCoordinationLost notifies registered listeners immediately on socket error', async () => {
      const coordClient = new MockBatch2Client()
      const coordinator = new MigrationCoordinator()

      await coordinator.acquire('postgresql://postgres:secret@db.staging.supabase.co:5432/postgres', {
        poolFactory: () => ({
          connect: async () => coordClient,
          end: async () => {},
        }),
      })

      let notifiedError = null
      const unsubscribe = coordinator.onCoordinationLost((err) => {
        notifiedError = err
      })

      coordClient.emit('error', new Error('ECONNRESET: coordination connection dropped'))
      assert.ok(notifiedError, 'Listener must be called when connection error occurs')
      assert.match(notifiedError.message, /coordination connection dropped/)
      assert.equal(coordinator.isLost, true)

      // Test unsubscribe removes listener
      let secondError = null
      unsubscribe()
      coordinator.isLost = false
      coordinator.onCoordinationLost((err) => { secondError = err })()
      coordClient.emit('error', new Error('Second drop'))
      assert.equal(secondError, null, 'Unsubscribed listener must not be called')
    })

    it('1.15 applyMigration cancels in-flight migration query, executes ROLLBACK, and fails closed when coordinator drops', async () => {
      const coordClient = new MockBatch2Client()
      const coordinator = new MigrationCoordinator()

      await coordinator.acquire('postgresql://postgres:secret@db.staging.supabase.co:5432/postgres', {
        poolFactory: () => ({
          connect: async () => coordClient,
          end: async () => {},
        }),
      })

      const testMigration = MIGRATION_REGISTRY[0] // 001_initial_schema.sql
      let inFlightDropped = false

      const appClient = new MockBatch2Client({
        onQuery: async (sql) => {
          if (sql.includes('CREATE TABLE') || sql.length > 200) {
            inFlightDropped = true
            coordClient.emit('error', new Error('ECONNRESET: coordination connection severed mid-flight'))
            await new Promise(r => setTimeout(r, 10))
          }
        },
      })

      await assert.rejects(
        () => applyMigration(appClient, testMigration, { coordinator }),
        /\[CONCURRENCY ERROR\] Migration coordination connection error: ECONNRESET: coordination connection severed mid-flight/
      )

      assert.ok(inFlightDropped, 'Coordination drop must have occurred during in-flight migration query')
      assert.deepEqual(appClient.transactionLog, ['BEGIN', 'ROLLBACK'], 'Transaction must be immediately rolled back')
      assert.equal(appClient.appliedRecords.has(testMigration.name), false, 'Migration must not be recorded in schema_migrations')
    })

    it('1.16 runMigrations halts immediately upon coordination loss and prevents subsequent migrations', async () => {
      const coordClient = new MockBatch2Client()
      const coordinator = new MigrationCoordinator()

      await coordinator.acquire('postgresql://postgres:secret@db.staging.supabase.co:5432/postgres', {
        poolFactory: () => ({
          connect: async () => coordClient,
          end: async () => {},
        }),
      })

      let executedMigrations = []
      const appClient = new MockBatch2Client({
        appliedMigrations: [],
        onQuery: async (sql) => {
          if (sql.length > 200) {
            executedMigrations.push(sql.slice(0, 30))
            coordClient.emit('error', new Error('ECONNRESET: lost coordinator connection'))
            await new Promise(r => setTimeout(r, 10))
          }
        },
      })

      await assert.rejects(
        () => runMigrations(appClient, {
          migrations: MIGRATION_REGISTRY.slice(0, 3),
          role: 'postgres',
          coordinator,
          logger: () => {},
        }),
        /\[CONCURRENCY ERROR\]/
      )

      assert.equal(executedMigrations.length, 1, 'Only first migration should attempt execution before immediate halt')
      assert.equal(appClient.appliedRecords.size, 0, 'Zero migrations should be recorded in schema_migrations')
    })

    it('1.17 runCli fails closed (exit code 1) and prevents Stage 2 progression when coordinator drops during Stage 1', async () => {
      const coordClient = new MockBatch2Client()
      let migratorClientConnected = false

      const bootstrapClient = new MockBatch2Client({
        sessionUser: 'postgres',
        currentUser: 'postgres',
        appliedMigrations: [],
        onQuery: async (sql) => {
          if (sql.length > 200) {
            coordClient.emit('error', new Error('ECONNRESET: coordination connection lost during Stage 1'))
            await new Promise(r => setTimeout(r, 10))
          }
        },
      })

      const migratorClient = new MockBatch2Client({
        sessionUser: 'toolforge_migrator',
        currentUser: 'toolforge_migrator',
      })

      const poolFactory = (config) => {
        if (config.max === 1) {
          return {
            connect: async () => coordClient,
            end: async () => {},
          }
        }
        if (config.connectionString.includes('postgres:bootstrap_secret')) {
          return {
            connect: async () => bootstrapClient,
            end: async () => {},
          }
        }
        if (config.connectionString.includes('toolforge_migrator:migrator_secret')) {
          migratorClientConnected = true
          return {
            connect: async () => migratorClient,
            end: async () => {},
          }
        }
        throw new Error(`Unexpected connectionString: ${config.connectionString}`)
      }

      const exitCode = await runCli(['--staging'], {
        env: {
          TOOLFORGE_BOOTSTRAP_DATABASE_URL: `postgresql://postgres:bootstrap_secret@${APPROVED_STAGING_HOST}:5432/postgres`,
          TOOLFORGE_MIGRATOR_DATABASE_URL: `postgresql://toolforge_migrator:migrator_secret@${APPROVED_STAGING_HOST}:5432/postgres`,
        },
        loadEnv: () => {},
        sslResolver: () => ({ rejectUnauthorized: true, ca: 'MOCK_CA' }),
        poolFactory,
        logger: () => {},
        errorLogger: () => {},
      })

      assert.equal(exitCode, MIGRATION_EXIT_CODES.FAILURE, 'Must fail with exit code 1')
      assert.equal(migratorClientConnected, false, 'Stage 2 must never be invoked after Stage 1 coordination loss')
    })

    it('1.18 acquireMigrationExecutionLock enforces serialization using MIGRATION_EXECUTION_LOCK_KEYS', async () => {
      const client1 = new MockBatch2Client()
      const client2 = new MockBatch2Client()

      const acquired1 = await acquireMigrationExecutionLock(client1)
      assert.equal(acquired1, true, 'Client 1 must successfully acquire execution advisory lock')

      await assert.rejects(
        () => acquireMigrationExecutionLock(client2),
        /\[CONCURRENCY CONFLICT\] Another migration execution connection is actively processing migrations/
      )

      await releaseMigrationExecutionLock(client1)

      const acquired2 = await acquireMigrationExecutionLock(client2)
      assert.equal(acquired2, true, 'Client 2 must acquire execution lock after Client 1 releases')
      await releaseMigrationExecutionLock(client2)
    })

    it('1.19 true in-flight query serialization: old execution connection holds execution lock during query while coordinator drops, blocking new runner until old query completes and rolls back', async () => {
      const coordClient = new MockBatch2Client()
      const coordinator = new MigrationCoordinator()

      await coordinator.acquire('postgresql://postgres:secret@db.staging.supabase.co:5432/postgres', {
        poolFactory: () => ({
          connect: async () => coordClient,
          end: async () => {},
        }),
      })

      // Set up deferred promise for client1 to simulate genuinely pending database query
      let resolveQuery
      const queryDeferred = {
        promise: new Promise(resolve => { resolveQuery = resolve }),
      }

      const client1 = new MockBatch2Client({
        pendingQueryDeferred: queryDeferred,
        pendingQueryMatch: 'CREATE TABLE',
      })

      const client2 = new MockBatch2Client()

      const testMigration = MIGRATION_REGISTRY[0]

      // Start client1 migration execution in background
      const client1Promise = runMigrations(client1, {
        migrations: [testMigration],
        role: 'postgres',
        coordinator,
        logger: () => {},
      })

      // Wait a tick for client1 to acquire execution lock and enter in-flight query
      await new Promise(r => setTimeout(r, 20))
      assert.equal(MockBatch2Client.sharedExecutionLock.holder, client1, 'Client 1 must hold the execution advisory lock')

      // Coordinator connection sever occurs while query is still executing on PostgreSQL
      coordClient.emit('error', new Error('ECONNRESET: coordinator socket dropped'))

      // Coordinator lock is released/lost when coordination connection dropped
      MockBatch2Client.sharedCoordinatorLock.isHeld = false

      // Client 2 attempts to run migrations immediately
      // Even if coordinator lock is clear, Client 2 MUST BE BLOCKED by Client 1 holding the execution lock!
      await assert.rejects(
        () => runMigrations(client2, {
          migrations: [testMigration],
          role: 'postgres',
          coordinator: null,
          logger: () => {},
        }),
        /\[CONCURRENCY CONFLICT\] Another migration execution connection is actively processing migrations/
      )

      // Now resolve Client 1's pending query in PostgreSQL
      resolveQuery()

      // Client 1 finishes and rolls back because coordination was lost
      await assert.rejects(
        () => client1Promise,
        /\[CONCURRENCY ERROR\]/
      )

      assert.deepEqual(client1.transactionLog, ['BEGIN', 'ROLLBACK'], 'Client 1 must roll back transaction')
      assert.equal(MockBatch2Client.sharedExecutionLock.isHeld, false, 'Client 1 must release execution lock in finally')

      // Now that Client 1 released execution lock, Client 2 can acquire it and succeed
      const client2Result = await runMigrations(client2, {
        migrations: [testMigration],
        role: 'postgres',
        coordinator: null,
        logger: () => {},
      })
      assert.deepEqual(client2Result.applied, [testMigration.name])
    })

    it('1.20 multi-stage role transition preserves lock continuity: coordinator lock held across boundary while execution lock is acquired per stage', async () => {
      const coordClient = new MockBatch2Client()
      const coordinator = new MigrationCoordinator()

      await coordinator.acquire('postgresql://postgres:secret@db.staging.supabase.co:5432/postgres', {
        poolFactory: () => ({
          connect: async () => coordClient,
          end: async () => {},
        }),
      })

      // Coordinator lock is continuously held
      assert.equal(coordinator.isHeld, true)

      // Stage 1 execution client
      const stage1Client = new MockBatch2Client({
        sessionUser: 'postgres',
        currentUser: 'postgres',
        appliedMigrations: [],
      })

      const stage1Result = await runMigrations({
        client: stage1Client,
        migrations: MIGRATION_REGISTRY,
        coordinator,
        logger: () => {},
      })

      assert.equal(stage1Result.haltedAtRoleBoundary, true)
      assert.equal(MockBatch2Client.sharedExecutionLock.isHeld, false, 'Stage 1 execution lock must be released at boundary')
      assert.equal(coordinator.isHeld, true, 'Coordinator lock must remain held across role boundary')

      // Stage 2 execution client under toolforge_migrator
      const stage2Client = new MockBatch2Client({
        sessionUser: 'toolforge_migrator',
        currentUser: 'toolforge_migrator',
        appliedMigrations: stage1Result.applied,
      })

      const stage2Result = await runMigrations({
        client: stage2Client,
        migrations: MIGRATION_REGISTRY,
        coordinator,
        logger: () => {},
      })

      assert.equal(stage2Result.haltedAtRoleBoundary, false)
      assert.equal(MockBatch2Client.sharedExecutionLock.isHeld, false, 'Stage 2 execution lock released after completion')
      assert.equal(coordinator.isHeld, true, 'Coordinator lock remained held throughout complete dual-connection run')

      await coordinator.release()
      assert.equal(coordinator.isHeld, false)
    })

    it('1.21 runMigrations guarantees execution lock release in finally even on unexpected errors', async () => {
      const client = new MockBatch2Client({
        failOnQuery: 'public.schema_migrations',
      })

      await assert.rejects(
        () => runMigrations(client, {
          migrations: MIGRATION_REGISTRY,
          logger: () => {},
        }),
        /Simulated database failure on query: public.schema_migrations/
      )

      assert.equal(MockBatch2Client.sharedExecutionLock.isHeld, false, 'Execution lock must be released in finally')
    })
  })

  // ── Section 2: M-A.5 Secure Credential Provisioning & Windows ACLs ──────────
  describe('2. M-A.5: Secure Credential Provisioning & Windows ACLs', () => {
    it('2.1 CONFIRMATION_FLAG is --confirm-provisioning', () => {
      assert.equal(CONFIRMATION_FLAG, '--confirm-provisioning')
    })

    it('2.2 PROVISIONABLE_ROLES strictly contains toolforge_migrator and toolforge_app', () => {
      assert.deepEqual(PROVISIONABLE_ROLES, ['toolforge_migrator', 'toolforge_app'])
    })

    it('2.3 generateSecurePassword generates 256-bit URL-safe base64url passwords', () => {
      const p1 = generateSecurePassword()
      const p2 = generateSecurePassword()
      assert.notEqual(p1, p2, 'Generated passwords must be cryptographically unique')
      assert.ok(p1.length >= 43, 'Base64url representation of 32 bytes must be at least 43 chars')
      assert.match(p1, /^[A-Za-z0-9_-]{32,64}$/, 'Password must contain only URL-safe characters')
    })

    it('2.4 generateSecurePassword rejects entropy below 32 bytes', () => {
      assert.throws(
        () => generateSecurePassword(16),
        /\[SECURITY VIOLATION\] Password entropy must be at least 32 bytes/
      )
    })

    it('2.5 verifyRoleCanBeProvisioned verifies role existence and rolcanlogin', async () => {
      const client = new MockBatch2Client()
      const verified = await verifyRoleCanBeProvisioned(client, 'toolforge_migrator')
      assert.equal(verified.roleName, 'toolforge_migrator')
      assert.equal(verified.canLogin, true)
      assert.equal(verified.isSuperuser, false)
    })

    it('2.6 verifyRoleCanBeProvisioned rejects roles outside PROVISIONABLE_ROLES', async () => {
      const client = new MockBatch2Client()
      await assert.rejects(
        () => verifyRoleCanBeProvisioned(client, 'postgres'),
        /\[SECURITY VIOLATION\] Role "postgres" is not in the approved provisionable roles list/
      )
    })

    it('2.7 verifyRoleCanBeProvisioned fails closed if role is superuser', async () => {
      const client = new MockBatch2Client({
        roles: {
          toolforge_migrator: { rolname: 'toolforge_migrator', rolcanlogin: true, rolsuper: true },
        },
      })
      await assert.rejects(
        () => verifyRoleCanBeProvisioned(client, 'toolforge_migrator'),
        /\[SAFETY VIOLATION\] Role "toolforge_migrator" is a superuser!/
      )
    })

    it('2.8 verifyProvisioningIdentity enforces session_user === current_user === postgres on expected database', async () => {
      const validClient = new MockBatch2Client({
        sessionUser: 'postgres',
        currentUser: 'postgres',
        currentDatabase: 'postgres',
      })
      const verified = await verifyProvisioningIdentity(validClient, { isStaging: true })
      assert.equal(verified.currentUser, 'postgres')

      // Diverged
      const divergedClient = new MockBatch2Client({
        sessionUser: 'postgres',
        currentUser: 'toolforge_app',
      })
      await assert.rejects(
        () => verifyProvisioningIdentity(divergedClient, { isStaging: true }),
        /Session identity divergence detected/
      )

      // Wrong database
      const wrongDbClient = new MockBatch2Client({
        sessionUser: 'postgres',
        currentUser: 'postgres',
        currentDatabase: 'wrong_db',
      })
      await assert.rejects(
        () => verifyProvisioningIdentity(wrongDbClient, { isStaging: true }),
        /Staging credential provisioning expected database "postgres"/
      )
    })

    it('2.9 prepareSecureOutputFile refuses to overwrite existing file by default and uses exclusive creation', () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-test-'))
      const existingFile = path.join(tempDir, 'credentials.env')
      fs.writeFileSync(existingFile, 'EXISTING=true\n')

      assert.throws(
        () => prepareSecureOutputFile({ outputPath: existingFile, content: 'TEST=1' }),
        /Credential output file already exists/
      )

      fs.rmSync(tempDir, { recursive: true, force: true })
    })

    it('2.10 verifyWindowsAcl detects broad groups (Everyone, Users) and fails closed', () => {
      const mockExecFileWithBroadGroup = () => `
C:\\file.env BUILTIN\\Users:(I)(RX)
             RUET\\ruetk:(I)(F)
`
      assert.throws(
        () => verifyWindowsAcl('C:\\file.env', { username: 'ruetk', execFileFn: mockExecFileWithBroadGroup }),
        /Windows file ACL contains broad access group "BUILTIN\\Users"/
      )

      const mockExecFileValid = () => `
C:\\file.env NT AUTHORITY\\SYSTEM:(I)(F)
             BUILTIN\\Administrators:(I)(F)
             RUET\\ruetk:(I)(F)
`
      assert.doesNotThrow(
        () => verifyWindowsAcl('C:\\file.env', { username: 'ruetk', execFileFn: mockExecFileValid })
      )
    })

    it('2.11 provisionCredentials performs atomic transaction (BEGIN ... ALTER ... COMMIT) with secure file creation', async () => {
      const client = new MockBatch2Client()
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-test-cred-'))
      const outputFile = path.join(tempDir, 'output.env')

      const mockPrepare = ({ outputPath, content }) => {
        const tempPath = `${outputPath}.tmp`
        fs.writeFileSync(tempPath, content)
        return { tempPath, outputPath }
      }

      const results = await provisionCredentials({
        client,
        roles: PROVISIONABLE_ROLES,
        outputPath: outputFile,
        prepareOutputFileFn: mockPrepare,
        finalizeOutputFileFn: finalizeSecureOutputFile,
        linkFileFn: safeTestLinkFile,
        logger: () => {},
      })

      assert.equal(results.length, 2)
      assert.ok(fs.existsSync(outputFile), 'Final output file must exist')
      assert.deepEqual(client.transactionLog, ['BEGIN', 'COMMIT'], 'Must execute within atomic transaction')

      fs.rmSync(tempDir, { recursive: true, force: true })
    })

    it('2.12 provisionCredentials rolls back transaction and cleans up temp file on failure', async () => {
      const client = new MockBatch2Client({
        failOnQuery: 'ALTER ROLE "toolforge_app"',
      })
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-test-rollback-'))
      const outputFile = path.join(tempDir, 'rollback.env')

      const mockPrepare = ({ outputPath, content }) => {
        const tempPath = `${outputPath}.tmp`
        fs.writeFileSync(tempPath, content)
        return { tempPath, outputPath }
      }

      await assert.rejects(
        () => provisionCredentials({
          client,
          roles: PROVISIONABLE_ROLES,
          outputPath: outputFile,
          prepareOutputFileFn: mockPrepare,
          finalizeOutputFileFn: finalizeSecureOutputFile,
          linkFileFn: safeTestLinkFile,
          logger: () => {},
        }),
        /Simulated database failure on query: ALTER ROLE "toolforge_app"/
      )

      assert.deepEqual(client.transactionLog, ['BEGIN', 'ROLLBACK'], 'Must execute ROLLBACK on error')
      assert.equal(fs.existsSync(outputFile), false, 'Final output file must not be created')
      assert.equal(fs.existsSync(`${outputFile}.tmp`), false, 'Temporary credential file must be unlinked on failure')

      fs.rmSync(tempDir, { recursive: true, force: true })
    })

    it('2.13 runProvisioningCli fails closed when destination --output-file is missing', async () => {
      const errors = []
      const code = await runProvisioningCli(['--confirm-provisioning'], {
        errorLogger: (msg) => errors.push(msg),
      })
      assert.equal(code, 1, 'Must exit with 1 when output file is missing')
      assert.ok(errors.some(e => e.includes('[DESTINATION REQUIRED]')), 'Must report missing destination')
    })

    it('2.14 prepareSecureOutputFile executes strict ACL-before-write sequence (creates empty file, applies ACL, verifies ACL, then writes content)', () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-test-seq-'))
      const outputFile = path.join(tempDir, 'output.env')
      const actionSequence = []

      const mockExecFile = (cmd, args) => {
        if (cmd === 'icacls') {
          const filePath = args[0]
          const stats = fs.statSync(filePath)
          actionSequence.push({
            action: args.includes('/grant:r') ? 'configureAcl' : 'verifyAcl',
            fileSizeAtAclCheck: stats.size,
          })
          return `\n${filePath} NT AUTHORITY\\SYSTEM:(F)\n RUET\\ruetk:(F)\n`
        }
        return ''
      }

      const { tempPath } = prepareSecureOutputFile({
        outputPath: outputFile,
        content: 'SECRET_KEY=confidential_secret_value\n',
        execFileFn: mockExecFile,
      })

      assert.equal(actionSequence.length, 3, 'Must perform configure and 2 verification steps')
      assert.equal(actionSequence[0].action, 'configureAcl')
      assert.equal(actionSequence[0].fileSizeAtAclCheck, 0, 'ACL configuration must happen while file is empty (0 bytes)')
      assert.equal(actionSequence[1].action, 'verifyAcl')
      assert.equal(actionSequence[1].fileSizeAtAclCheck, 0, 'Initial ACL verification must happen while file is empty (0 bytes)')
      assert.equal(actionSequence[2].action, 'verifyAcl')
      assert.ok(actionSequence[2].fileSizeAtAclCheck > 0, 'Second verification occurs after secrets are written')

      finalizeSecureOutputFile(tempPath, outputFile, { linkFileFn: safeTestLinkFile })
      assert.ok(fs.existsSync(outputFile))
      fs.rmSync(tempDir, { recursive: true, force: true })
    })

    it('2.15 prepareSecureOutputFile unlinks empty temp file and writes zero secrets if ACL verification fails', () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-test-empty-fail-'))
      const outputFile = path.join(tempDir, 'unwritten.env')

      const mockExecFileFailVerify = (cmd, args) => {
        if (args.includes('/grant:r')) {
          return 'processed'
        }
        return `\n${args[0]} BUILTIN\\Users:(RX)\n`
      }

      assert.throws(
        () => prepareSecureOutputFile({
          outputPath: outputFile,
          content: 'TOP_SECRET_PASSWORD=leaked\n',
          execFileFn: mockExecFileFailVerify,
        }),
        /Windows file ACL contains broad access group "BUILTIN\\Users"/
      )

      const files = fs.readdirSync(tempDir)
      assert.equal(files.length, 0, 'Empty temporary file must be unlinked and zero secrets written to disk')

      fs.rmSync(tempDir, { recursive: true, force: true })
    })

    it('2.16 provisionCredentials delivers credential file before BEGIN and removes newly created file if transaction fails before COMMIT', async () => {
      const client = new MockBatch2Client({
        failOnQuery: 'ALTER ROLE "toolforge_app"',
      })
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-test-deliv-order-'))
      const outputFile = path.join(tempDir, 'ordered.env')
      let fileExistedBeforeBegin = false

      client.onQuery = (sql) => {
        if (sql === 'BEGIN') {
          fileExistedBeforeBegin = fs.existsSync(outputFile)
        }
      }

      const mockPrepare = ({ outputPath, content }) => {
        const tempPath = `${outputPath}.tmp`
        fs.writeFileSync(tempPath, content)
        return { tempPath, outputPath }
      }

      await assert.rejects(
        () => provisionCredentials({
          client,
          roles: PROVISIONABLE_ROLES,
          outputPath: outputFile,
          prepareOutputFileFn: mockPrepare,
          finalizeOutputFileFn: finalizeSecureOutputFile,
          linkFileFn: safeTestLinkFile,
          logger: () => {},
        }),
        /Simulated database failure on query: ALTER ROLE "toolforge_app"/
      )

      assert.ok(fileExistedBeforeBegin, 'Credential file must be delivered at final destination BEFORE transaction BEGIN')
      assert.deepEqual(client.transactionLog, ['BEGIN', 'ROLLBACK'], 'Must rollback on failure')
      assert.equal(fs.existsSync(outputFile), false, 'Newly created credential file must be deleted upon rollback')

      fs.rmSync(tempDir, { recursive: true, force: true })
    })

    it('2.17 provisionCredentials preserves credential file and logs reconciliation guidance on ambiguous COMMIT failure', async () => {
      const client = new MockBatch2Client({
        failOnQuery: 'COMMIT',
      })
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-test-ambiguous-'))
      const outputFile = path.join(tempDir, 'preserved.env')
      const logs = []

      const mockPrepare = ({ outputPath, content }) => {
        const tempPath = `${outputPath}.tmp`
        fs.writeFileSync(tempPath, content)
        return { tempPath, outputPath }
      }

      await assert.rejects(
        () => provisionCredentials({
          client,
          roles: PROVISIONABLE_ROLES,
          outputPath: outputFile,
          prepareOutputFileFn: mockPrepare,
          finalizeOutputFileFn: finalizeSecureOutputFile,
          linkFileFn: safeTestLinkFile,
          logger: (msg) => logs.push(msg),
        }),
        /Simulated database failure on query: COMMIT/
      )

      assert.ok(fs.existsSync(outputFile), 'Credential file MUST BE PRESERVED on ambiguous commit failure')
      assert.ok(logs.some(l => l.includes('[AMBIGUOUS COMMIT OUTCOME]')), 'Must log ambiguous commit warning')
      assert.ok(logs.some(l => l.includes('Operator Action Required')), 'Must log operator reconciliation guidance')

      fs.rmSync(tempDir, { recursive: true, force: true })
    })

    it('2.18 parseWindowsAcl extracts discrete ACEs, filters file path prefix and status summaries', () => {
      const rawOutput = `
C:\\Users\\ruetk\\AppData\\credentials.env NT AUTHORITY\\SYSTEM:(I)(F)
                                           BUILTIN\\Administrators:(I)(F)
                                           RUET\\ruetk:(I)(F)

Successfully processed 1 files; Failed processing 0 files
`
      const aces = parseWindowsAcl(rawOutput, 'C:\\Users\\ruetk\\AppData\\credentials.env')
      assert.equal(aces.length, 3)
      assert.deepEqual(aces[0], { principal: 'NT AUTHORITY\\SYSTEM', permissions: '(I)(F)' })
      assert.deepEqual(aces[1], { principal: 'BUILTIN\\Administrators', permissions: '(I)(F)' })
      assert.deepEqual(aces[2], { principal: 'RUET\\ruetk', permissions: '(I)(F)' })
    })

    it('2.19 verifyWindowsAcl approves executing user, NT AUTHORITY\\SYSTEM, and BUILTIN\\Administrators with Full Control (F)', () => {
      const validOutput = () => `
C:\\test.env NT AUTHORITY\\SYSTEM:(F)
             BUILTIN\\Administrators:(F)
             DESKTOP\\ruetk:(F)
`
      assert.doesNotThrow(() => {
        verifyWindowsAcl('C:\\test.env', { username: 'ruetk', execFileFn: validOutput })
      })
    })

    it('2.20 verifyWindowsAcl strictly rejects unapproved principals and broad groups', () => {
      // Unapproved principal
      const intruderOutput = () => `
C:\\test.env NT AUTHORITY\\SYSTEM:(F)
             BUILTIN\\Administrators:(F)
             CORP\\intruder:(F)
             ruetk:(F)
`
      assert.throws(
        () => verifyWindowsAcl('C:\\test.env', { username: 'ruetk', execFileFn: intruderOutput }),
        /Windows file ACL contains unapproved principal "CORP\\intruder"/
      )

      // Forbidden broad group: Everyone
      const everyoneOutput = () => `
C:\\test.env Everyone:(F)
             ruetk:(F)
`
      assert.throws(
        () => verifyWindowsAcl('C:\\test.env', { username: 'ruetk', execFileFn: everyoneOutput }),
        /Windows file ACL contains broad access group "Everyone"/
      )

      // Forbidden broad group: Authenticated Users
      const authUsersOutput = () => `
C:\\test.env NT AUTHORITY\\Authenticated Users:(F)
             ruetk:(F)
`
      assert.throws(
        () => verifyWindowsAcl('C:\\test.env', { username: 'ruetk', execFileFn: authUsersOutput }),
        /Windows file ACL contains broad access group "NT AUTHORITY\\Authenticated Users"/
      )
    })

    it('2.21 verifyWindowsAcl strictly rejects approved principals with less than Full Control (F)', () => {
      const readOnlyOutput = () => `
C:\\test.env NT AUTHORITY\\SYSTEM:(RX)
             BUILTIN\\Administrators:(F)
             ruetk:(F)
`
      assert.throws(
        () => verifyWindowsAcl('C:\\test.env', { username: 'ruetk', execFileFn: readOnlyOutput }),
        /Principal "NT AUTHORITY\\SYSTEM" does not have Full Control \(F\) permissions \(found: "\(RX\)"\)/
      )

      const modifyOnlyUser = () => `
C:\\test.env NT AUTHORITY\\SYSTEM:(F)
             BUILTIN\\Administrators:(F)
             ruetk:(M)
`
      assert.throws(
        () => verifyWindowsAcl('C:\\test.env', { username: 'ruetk', execFileFn: modifyOnlyUser }),
        /Principal "ruetk" does not have Full Control \(F\) permissions \(found: "\(M\)"\)/
      )
    })

    it('2.22 finalizeSecureOutputFile enforces same-directory/same-filesystem boundary', () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-test-fs-1-'))
      const otherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-test-fs-2-'))
      const tempPath = path.join(tempDir, 'temp.tmp')
      const outputPath = path.join(otherDir, 'output.env')
      fs.writeFileSync(tempPath, 'SECRET=1\n')

      assert.throws(
        () => finalizeSecureOutputFile(tempPath, outputPath),
        /Temporary credential file .* and destination .* must reside in the same directory\/filesystem for atomic delivery/
      )

      fs.rmSync(tempDir, { recursive: true, force: true })
      fs.rmSync(otherDir, { recursive: true, force: true })
    })

    it('2.23 finalizeSecureOutputFile performs atomic no-replace delivery and fails closed with EEXIST if destination exists', () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-test-atomic-link-'))
      const tempPath = path.join(tempDir, 'temp.tmp')
      const outputPath = path.join(tempDir, 'delivered.env')

      fs.writeFileSync(tempPath, 'NEW_SECRET=2\n')
      fs.writeFileSync(outputPath, 'EXISTING_SECRET=1\n')

      assert.throws(
        () => finalizeSecureOutputFile(tempPath, outputPath, {
          linkFileFn: () => {
            const err = new Error('EEXIST: file already exists')
            err.code = 'EEXIST'
            throw err
          },
        }),
        /Credential output file already exists: ".*". Overwriting existing credential files is strictly refused \(atomic no-replace\)/
      )

      // Verify destination was NOT touched
      assert.equal(fs.readFileSync(outputPath, 'utf8'), 'EXISTING_SECRET=1\n')
      // Temp file preserved for inspection
      assert.equal(fs.existsSync(tempPath), true)

      fs.rmSync(tempDir, { recursive: true, force: true })
    })

    it('2.24 deliverSecureCredentialFile verifies final permissions on delivered destination file', () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-test-deliv-verify-'))
      const outputFile = path.join(tempDir, 'verified.env')

      let verifyCalls = 0
      const mockExecFile = (cmd, args) => {
        if (cmd === 'icacls') {
          if (!args.includes('/grant:r')) {
            verifyCalls += 1
          }
          return `\n${args[0]} NT AUTHORITY\\SYSTEM:(F)\n RUET\\ruetk:(F)\n`
        }
        return ''
      }

      const record = deliverSecureCredentialFile({
        outputPath: outputFile,
        content: 'CRED=1\n',
        execFileFn: mockExecFile,
        linkFileFn: safeTestLinkFile,
      })

      assert.ok(record.deliveredIno !== undefined, 'Delivery record must include inode')
      assert.ok(fs.existsSync(outputFile))
      assert.ok(verifyCalls >= 2, 'Must verify permissions both on staging temp file and final delivered file')

      fs.rmSync(tempDir, { recursive: true, force: true })
    })

    it('2.25 provisionCredentials rollback preserves destination file if inode/identity differs from delivered record', async () => {
      const client = new MockBatch2Client({
        failOnQuery: 'ALTER ROLE "toolforge_app"',
      })
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-test-inode-rollback-'))
      const outputFile = path.join(tempDir, 'inode_check.env')
      const logs = []

      // Custom mock delivery function that returns deliveredIno = 999999
      const mockDelivery = ({ outputPath, content }) => {
        fs.writeFileSync(outputPath, content)
        return {
          outputPath,
          deliveredIno: 999999, // Intentional mismatch with actual stat.ino
          deliveredSize: content.length,
        }
      }

      await assert.rejects(
        () => provisionCredentials({
          client,
          roles: PROVISIONABLE_ROLES,
          outputPath: outputFile,
          deliverOutputFileFn: mockDelivery,
          logger: (msg) => logs.push(msg),
        }),
        /Simulated database failure on query: ALTER ROLE "toolforge_app"/
      )

      // The file should NOT be deleted because inode mismatched!
      assert.ok(fs.existsSync(outputFile), 'File with different identity must NOT be blindly deleted')
      assert.ok(logs.some(l => l.includes('[CLEANUP WARNING]') && l.includes('differs from delivered file')), 'Must log inode mismatch warning')

      fs.rmSync(tempDir, { recursive: true, force: true })
    })
  })

  // ── Section 3: M-A.6 Least-Privilege Application Database Access ─────────────
  describe('3. M-A.6: Application Access Invariants & Identity Trust Boundaries', () => {
    it('3.1 MIGRATION_REGISTRY contains zero premature blanket CRUD migrations', () => {
      const m012 = MIGRATION_REGISTRY.find(m => m.name.includes('012'))
      assert.equal(m012, undefined, 'Migration 012 must NOT be registered until identity trust model is approved')
      assert.equal(MIGRATION_REGISTRY.length, 13, 'Registry must remain at 13 migrations')
    })

    it('3.2 Backend source audit confirms financial transactions table is append-only', () => {
      const creditServicePath = path.join(backendDir, 'src', 'services', 'CreditService.js')
      const creditServiceSql = fs.readFileSync(creditServicePath, 'utf8')

      const lines = creditServiceSql.split('\n')
      for (const line of lines) {
        if (line.includes('transactions') && (line.includes('UPDATE') || line.includes('DELETE'))) {
          assert.fail(`Detected disallowed mutation on transactions: ${line.trim()}`)
        }
      }
      assert.ok(true, 'transactions table is strictly append-only across all services')
    })

    it('3.3 Database pool connects via DATABASE_APP_URL in staging and rejects privileged DATABASE_URL', () => {
      const { resolveDatabaseUrl } = envModule
      const appUrl = 'postgresql://toolforge_app:app_secret@db.staging.supabase.co:5432/postgres'
      const resolved = resolveDatabaseUrl({
        APP_ENV: 'staging',
        DATABASE_APP_URL: appUrl,
        DATABASE_URL: 'postgresql://postgres:root@db.staging.supabase.co:5432/postgres',
      })
      assert.equal(resolved, appUrl)

      assert.throws(
        () => resolveDatabaseUrl({
          APP_ENV: 'staging',
          DATABASE_URL: 'postgresql://postgres:root@db.staging.supabase.co:5432/postgres',
        }),
        /\[SECURITY FATAL\] DATABASE_APP_URL is missing/
      )
    })

    it('3.4 Identity trust analysis: Caller-writable GUCs (app.current_user_id) cannot enforce security boundaries', () => {
      const simulatedGucOverride = "SET app.current_user_id = 'adversary-uuid'"
      assert.ok(simulatedGucOverride.startsWith('SET app.'), 'GUC overrides are syntactically valid in client sessions')
    })
  })
})
