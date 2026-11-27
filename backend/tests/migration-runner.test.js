/**
 * Phase 18 — Migration Runner & Infrastructure Invariant Tests
 *
 * Verifies:
 * 1. Migration registry ordering and file existence on disk.
 * 2. Dependency sequence (workflows and audit logs before agents).
 * 3. Idempotent schema_migrations table creation.
 * 4. Automatic skipping of already-applied migrations.
 * 5. Transaction wrapping (BEGIN ... COMMIT) per migration.
 * 6. Transaction rollback and no-recording on SQL execution failure.
 * 7. Staging safety guard against targeting primary development project.
 *
 * SAFETY: Uses pure in-memory test doubles; zero database connections.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  MIGRATION_REGISTRY,
  LEGACY_COMPATIBILITY_ENTRIES,
  MIGRATION_009_NAME,
  MIGRATION_EXECUTION_ROLES,
  MIGRATION_STAGE,
  MIGRATION_ADVISORY_LOCK_KEYS,
  MIGRATION_EXECUTION_LOCK_KEYS,
  ALLOWED_STAGING_SSLMODES,
  ALLOWED_STAGING_QUERY_PARAMS,
  EXPECTED_STAGING_DATABASE,
  getAllowedExecutionRoles,
  classifyMigrationStage,
  computeSqlChecksum,
  computeMigrationChecksum,
  acquireMigrationAdvisoryLock,
  releaseMigrationAdvisoryLock,
  validateSearchPathState,
  ensureMigrationsTable,
  getAppliedMigrations,
  getAppliedMigrationRecords,
  verifyAppliedMigrationChecksums,
  validateMigrationHistory,
  applyMigration,
  runMigrations,
  verifyExecutionIdentity,
  verifyStagingSafety,
  runCli,
  PRIMARY_PROJECT_REF,
  STAGING_PROJECT_REF,
  APPROVED_STAGING_HOST,
  FORBIDDEN_PRIMARY_HOST,
  resolveSslConfig,
} from '../scripts/migrate.js'
import {
  SEED_REGISTRY,
  verifySeedSafety,
  verifySeedExecutionIdentity,
  applySeed,
  runSeeds,
} from '../scripts/seed.js'

/**
 * In-memory Mock PostgreSQL Client simulating transaction semantics, advisory locks,
 * search_path resolution, checksum records, and session identity.
 */
class MockPgClient {
  constructor(initialApplied = [], options = {}) {
    this.queries = []
    this.inTransaction = false
    this.appliedRecords = new Map()
    for (const entry of initialApplied) {
      if (typeof entry === 'string') {
        this.appliedRecords.set(entry, {
          name: entry,
          applied_at: new Date('2026-01-01T00:00:00Z'),
          checksum: null,
        })
      } else if (entry && typeof entry === 'object' && entry.name) {
        this.appliedRecords.set(entry.name, {
          name: entry.name,
          applied_at: entry.applied_at ?? new Date('2026-01-01T00:00:00Z'),
          checksum: entry.checksum ?? null,
        })
      }
    }
    this.appliedMigrations = new Set(this.appliedRecords.keys())
    this.failOnQuery = null
    this.transactionLog = []
    this.currentUser = 'currentUser' in options ? options.currentUser : 'postgres'
    this.sessionUser = 'sessionUser' in options ? options.sessionUser : (this.currentUser ?? 'postgres')
    this.currentDatabase = 'currentDatabase' in options ? options.currentDatabase : 'postgres'
    this.searchPath = options.searchPath ?? '"$user", public'
    this.effectiveSchemas = options.effectiveSchemas ?? ['public']
    this.fullSchemas = options.fullSchemas ?? ['pg_catalog', 'public']
    this.schemaMigrationsExists = options.schemaMigrationsExists ?? false
    this.hasChecksumColumn = options.hasChecksumColumn ?? this.schemaMigrationsExists
    this.sharedLockState = options.sharedLockState ?? { heldBy: null }
    this.lockAcquiredResult = options.lockAcquiredResult ?? true
    this.lockUnlockResult = options.lockUnlockResult ?? true
    this.lockAcquireCalls = 0
    this.lockReleaseCalls = 0
    this.clientId = options.clientId ?? Symbol('mock-client')
  }

  async query(sql, params) {
    const trimmed = sql.trim()
    this.queries.push({ sql: trimmed, params })

    if (this.failOnQuery && trimmed.includes(this.failOnQuery)) {
      throw new Error(`Simulated database error on: ${this.failOnQuery}`)
    }

    if (trimmed.includes('pg_catalog.pg_try_advisory_lock')) {
      const isExecutionLock = params && params[1] === MIGRATION_EXECUTION_LOCK_KEYS.key2
      if (isExecutionLock) {
        this.executionLockAcquireCalls = (this.executionLockAcquireCalls || 0) + 1
        return { rows: [{ acquired: true }] }
      }
      this.lockAcquireCalls += 1
      if (!this.lockAcquiredResult || (this.sharedLockState.heldBy && this.sharedLockState.heldBy !== this.clientId)) {
        return { rows: [{ acquired: false }] }
      }
      this.sharedLockState.heldBy = this.clientId
      return { rows: [{ acquired: true }] }
    }

    if (trimmed.includes('pg_catalog.pg_advisory_unlock')) {
      const isExecutionLock = params && params[1] === MIGRATION_EXECUTION_LOCK_KEYS.key2
      if (isExecutionLock) {
        this.executionLockReleaseCalls = (this.executionLockReleaseCalls || 0) + 1
        return { rows: [{ unlocked: true }] }
      }
      this.lockReleaseCalls += 1
      if (!this.lockUnlockResult) {
        return { rows: [{ unlocked: false }] }
      }
      if (this.sharedLockState.heldBy === this.clientId) {
        this.sharedLockState.heldBy = null
        return { rows: [{ unlocked: true }] }
      }
      return { rows: [{ unlocked: this.sharedLockState.heldBy === null }] }
    }

    if (trimmed.includes('SELECT') && (trimmed.includes('current_user AS current_user') || trimmed.includes('session_user AS session_user'))) {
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

    if (trimmed.includes("to_regclass('public.schema_migrations')") && trimmed.includes('has_checksum_column')) {
      return {
        rows: [
          {
            table_exists: this.schemaMigrationsExists,
            has_checksum_column: this.hasChecksumColumn,
          },
        ],
      }
    }

    if (trimmed.includes('CREATE TABLE IF NOT EXISTS public.schema_migrations')) {
      this.schemaMigrationsExists = true
      this.hasChecksumColumn = true
      return { rows: [] }
    }

    if (trimmed.includes('ALTER TABLE public.schema_migrations')) {
      this.hasChecksumColumn = true
      return { rows: [] }
    }

    if (trimmed.includes('FROM public.schema_migrations')) {
      return { rows: Array.from(this.appliedRecords.values()) }
    }

    if (trimmed.startsWith('BEGIN')) {
      this.inTransaction = true
      this.transactionLog.push('BEGIN')
      return { rows: [] }
    }

    if (trimmed.startsWith('COMMIT')) {
      this.inTransaction = false
      this.transactionLog.push('COMMIT')
      return { rows: [] }
    }

    if (trimmed.startsWith('ROLLBACK')) {
      this.inTransaction = false
      this.transactionLog.push('ROLLBACK')
      return { rows: [] }
    }

    if (trimmed.includes('INSERT INTO public.schema_migrations')) {
      const name = params[0]
      const checksum = params[1] ?? null
      this.appliedRecords.set(name, {
        name,
        applied_at: new Date(),
        checksum,
      })
      this.appliedMigrations.add(name)
      return { rows: [{ name, checksum }] }
    }

    return { rows: [] }
  }
}

describe('Phase 18 — Migration Runner & Registry Invariant Suite', () => {

  describe('1. Migration Registry Ordering & Integrity', () => {
    const EXPECTED_ORDER = [
      '001_initial_schema.sql',
      '002_indexes.sql',
      '002b_workflows_schema.sql',
      '002c_audit_logs.sql',
      '003_agents_schema.sql',
      '004_agent_runs_budget_reservations.sql',
      '005_creator_applications_and_moderation.sql',
      '006_idempotency_keys.sql',
      '007_refund_uniqueness.sql',
      '008_enable_rls_and_revoke_public_api.sql',
      '009_bootstrap_roles_and_transfer_ownership.sql',
      '010_agent_run_refund_uniqueness.sql',
      '011_toolforge_migrator_default_privileges.sql',
    ]

    it('1.1 Registry contains exactly 13 schema migrations in required order', () => {
      assert.equal(MIGRATION_REGISTRY.length, 13)
      const actualNames = MIGRATION_REGISTRY.map(m => m.name)
      assert.deepEqual(actualNames, EXPECTED_ORDER)
    })

    it('1.2 Every registered migration file exists on disk and is non-empty', () => {
      for (const migration of MIGRATION_REGISTRY) {
        assert.ok(fs.existsSync(migration.path), `Missing file on disk: ${migration.path}`)
        const stats = fs.statSync(migration.path)
        assert.ok(stats.size > 0, `Migration file is empty: ${migration.path}`)
      }
    })

    it('1.3 Workflows schema precedes agents schema in registry', () => {
      const wfIndex = MIGRATION_REGISTRY.findIndex(m => m.name === '002b_workflows_schema.sql')
      const agentsIndex = MIGRATION_REGISTRY.findIndex(m => m.name === '003_agents_schema.sql')
      assert.ok(wfIndex !== -1, '002b_workflows_schema.sql must be registered')
      assert.ok(agentsIndex !== -1, '003_agents_schema.sql must be registered')
      assert.ok(wfIndex < agentsIndex, 'Workflows schema MUST execute before agents schema')
    })

    it('1.4 Audit logs schema precedes agents schema in registry', () => {
      const alIndex = MIGRATION_REGISTRY.findIndex(m => m.name === '002c_audit_logs.sql')
      const agentsIndex = MIGRATION_REGISTRY.findIndex(m => m.name === '003_agents_schema.sql')
      assert.ok(alIndex !== -1, '002c_audit_logs.sql must be registered')
      assert.ok(alIndex < agentsIndex, 'Audit logs schema MUST execute before agents schema')
    })
  })

  describe('2. Migration Execution & Tracking Invariants', () => {
    it('2.1 ensureMigrationsTable executes idempotent table creation', async () => {
      const client = new MockPgClient()
      await ensureMigrationsTable(client)
      const tableQuery = client.queries.find(q => q.sql.includes('CREATE TABLE IF NOT EXISTS public.schema_migrations'))
      assert.ok(tableQuery, 'public.schema_migrations creation query was not executed')
      assert.ok(tableQuery.sql.includes('checksum VARCHAR(64)'), 'Tracking table must define checksum VARCHAR(64)')
    })

    it('2.2 runMigrations skips already-applied migrations and applies pending ones', async () => {
      const client = new MockPgClient(['001_initial_schema.sql', '002_indexes.sql'])
      const testMigrations = [
        MIGRATION_REGISTRY[0], // 001_initial_schema.sql (already applied)
        MIGRATION_REGISTRY[1], // 002_indexes.sql (already applied)
        MIGRATION_REGISTRY[2], // 002b_workflows_schema.sql (pending)
      ]

      const logs = []
      const result = await runMigrations({
        client,
        migrations: testMigrations,
        logger: (msg) => logs.push(msg),
      })

      assert.deepEqual(result.skipped, ['001_initial_schema.sql', '002_indexes.sql'])
      assert.deepEqual(result.applied, ['002b_workflows_schema.sql'])
      assert.ok(client.appliedMigrations.has('002b_workflows_schema.sql'))
      assert.ok(client.transactionLog.includes('BEGIN'))
      assert.ok(client.transactionLog.includes('COMMIT'))
    })

    it('2.3 applyMigration runs inside BEGIN ... COMMIT and records in schema_migrations', async () => {
      const client = new MockPgClient()
      const wfMigration = MIGRATION_REGISTRY.find(m => m.name === '002b_workflows_schema.sql')
      await applyMigration(client, wfMigration)

      assert.ok(client.appliedMigrations.has('002b_workflows_schema.sql'))
      assert.deepEqual(client.transactionLog, ['BEGIN', 'COMMIT'])

      const insertRecord = client.queries.find(q =>
        q.sql.includes('INSERT INTO public.schema_migrations') && q.params[0] === '002b_workflows_schema.sql'
      )
      assert.ok(insertRecord, 'Successful migration must be recorded in public.schema_migrations')
      assert.match(insertRecord.params[1], /^[a-f0-9]{64}$/, 'Recorded migration must include 64-char SHA-256 checksum')
    })
  })

  describe('3. Transaction Rollback & Failure Safety', () => {
    it('3.1 Failed SQL query triggers ROLLBACK and does NOT record migration', async () => {
      const client = new MockPgClient()
      client.failOnQuery = 'CREATE TABLE IF NOT EXISTS workflows'
      const wfMigration = MIGRATION_REGISTRY.find(m => m.name === '002b_workflows_schema.sql')

      await assert.rejects(
        async () => {
          await applyMigration(client, wfMigration)
        },
        /Simulated database error/
      )

      assert.deepEqual(client.transactionLog, ['BEGIN', 'ROLLBACK'])
      assert.equal(client.appliedMigrations.has('002b_workflows_schema.sql'), false)
    })

    it('3.2 runMigrations halts on first failure and leaves subsequent migrations untouched', async () => {
      const client = new MockPgClient()
      client.failOnQuery = 'CREATE TABLE IF NOT EXISTS workflows'

      const idx002 = MIGRATION_REGISTRY.findIndex(m => m.name === '002_indexes.sql')
      const testMigrations = [
        MIGRATION_REGISTRY[idx002], // 002_indexes.sql (will succeed)
        MIGRATION_REGISTRY[idx002 + 1], // 002b_workflows_schema.sql (will fail)
        MIGRATION_REGISTRY[idx002 + 2], // 002c_audit_logs.sql (should never be attempted)
      ]

      const logs = []
      await assert.rejects(
        async () => {
          await runMigrations({
            client,
            migrations: testMigrations,
            logger: (msg) => logs.push(msg),
          })
        },
        /Migration "002b_workflows_schema.sql" failed/
      )

      assert.ok(client.appliedMigrations.has('002_indexes.sql'), 'Prior successful migration should remain recorded')
      assert.ok(!client.appliedMigrations.has('002b_workflows_schema.sql'), 'Failed migration must not be recorded')
      assert.ok(!client.appliedMigrations.has('002c_audit_logs.sql'), 'Subsequent migration must not be executed')
    })
  })

  describe('4. Strict Database Hostname Validation & Project Isolation', () => {
    const SECRET_PWD = 'SUPER_SECRET_COMPLEX_PASSWORD_987!'

    it('4.1 Correct staging direct hostname is accepted', () => {
      const validStagingUrl = `postgresql://postgres:${SECRET_PWD}@${APPROVED_STAGING_HOST}:5432/postgres`
      assert.doesNotThrow(() => {
        verifyStagingSafety(validStagingUrl, true)
      })

      // Also without explicit port
      const validNoPortUrl = `postgresql://postgres:${SECRET_PWD}@${APPROVED_STAGING_HOST}/postgres`
      assert.doesNotThrow(() => {
        verifyStagingSafety(validNoPortUrl, true)
      })
    })

    it('4.2 Primary project hostname is rejected in staging mode', () => {
      const primaryDirectUrl = `postgresql://postgres:${SECRET_PWD}@${FORBIDDEN_PRIMARY_HOST}:5432/postgres`
      assert.throws(
        () => {
          verifyStagingSafety(primaryDirectUrl, true)
        },
        /SAFETY VIOLATION.*primary project ref/
      )

      // Supabase pooler targeting primary project ref in username
      const primaryPoolerUrl = `postgresql://postgres.${PRIMARY_PROJECT_REF}:${SECRET_PWD}@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres`
      assert.throws(
        () => {
          verifyStagingSafety(primaryPoolerUrl, true)
        },
        /SAFETY VIOLATION.*primary project ref/
      )
    })

    it('4.3 Unknown Supabase project hostname is rejected in staging mode', () => {
      const unknownSupabaseUrl = `postgresql://postgres:${SECRET_PWD}@db.randomunknownproject123.supabase.co:5432/postgres`
      assert.throws(
        () => {
          verifyStagingSafety(unknownSupabaseUrl, true)
        },
        /SAFETY VIOLATION.*does not match approved staging host/
      )
    })

    it('4.4 Localhost and loopback addresses are rejected in staging mode', () => {
      const localhostUrls = [
        `postgresql://postgres:${SECRET_PWD}@localhost:5432/postgres`,
        `postgresql://postgres:${SECRET_PWD}@127.0.0.1:5432/postgres`,
        `postgresql://postgres:${SECRET_PWD}@[::1]:5432/postgres`,
        `postgresql://postgres:${SECRET_PWD}@local.localhost:5432/postgres`,
      ]

      for (const url of localhostUrls) {
        assert.throws(
          () => {
            verifyStagingSafety(url, true)
          },
          /SAFETY VIOLATION.*localhost\/loopback/
        )
      }
    })

    it('4.5 External PostgreSQL hostname is rejected in staging mode', () => {
      const externalUrls = [
        `postgresql://postgres:${SECRET_PWD}@external-db.rds.amazonaws.com:5432/postgres`,
        `postgresql://postgres:${SECRET_PWD}@my-vps.customcloud.net:5432/postgres`,
        `postgresql://postgres:${SECRET_PWD}@attacker-controlled-server.com:5432/postgres`,
      ]

      for (const url of externalUrls) {
        assert.throws(
          () => {
            verifyStagingSafety(url, true)
          },
          /SAFETY VIOLATION.*does not match approved staging host/
        )
      }
    })

    it('4.6 Staging reference in username does NOT bypass validation', () => {
      const spoofedUserUrl = `postgresql://${STAGING_PROJECT_REF}:${SECRET_PWD}@malicious-server.com:5432/postgres`
      assert.throws(
        () => {
          verifyStagingSafety(spoofedUserUrl, true)
        },
        /SAFETY VIOLATION.*does not match approved staging host/
      )
    })

    it('4.7 Staging reference in password does NOT bypass validation', () => {
      const spoofedPassUrl = `postgresql://admin:${STAGING_PROJECT_REF}@malicious-server.com:5432/postgres`
      assert.throws(
        () => {
          verifyStagingSafety(spoofedPassUrl, true)
        },
        /SAFETY VIOLATION.*does not match approved staging host/
      )
    })

    it('4.8 Staging reference in query parameters does NOT bypass validation', () => {
      const spoofedQueryUrl = `postgresql://admin:${SECRET_PWD}@malicious-server.com:5432/postgres?ref=${STAGING_PROJECT_REF}`
      assert.throws(
        () => {
          verifyStagingSafety(spoofedQueryUrl, true)
        },
        /SAFETY VIOLATION.*does not match approved staging host/
      )
    })

    it('4.9 Malformed or invalid database URL is rejected', () => {
      const malformedUrls = [
        'not-a-valid-url',
        'http://',
        'postgresql://',
        'postgresql:///missinghost',
        ':::bad-scheme:::',
      ]

      for (const url of malformedUrls) {
        assert.throws(
          () => {
            verifyStagingSafety(url, true)
          },
          /DATABASE_URL is malformed/
        )
      }
    })

    it('4.10 Missing, empty, or whitespace-only database URL is rejected immediately', () => {
      const emptyUrls = ['', '   ', '\t\n', null, undefined]

      for (const url of emptyUrls) {
        assert.throws(
          () => {
            verifyStagingSafety(url, true)
          },
          /DATABASE_URL is missing or empty/
        )
      }
    })

    it('4.11 Development mode permits local/internal targets while strictly blocking Primary DB and unflagged Staging targeting', () => {
      const devLocalUrl = `postgresql://postgres:${SECRET_PWD}@localhost:5432/postgres`
      const devPrimaryUrl = `postgresql://postgres:${SECRET_PWD}@${FORBIDDEN_PRIMARY_HOST}:5432/postgres`
      const devPrimaryUserUrl = `postgresql://${PRIMARY_PROJECT_REF}:${SECRET_PWD}@localhost:5432/postgres`
      const devStagingUrl = `postgresql://postgres:${SECRET_PWD}@${APPROVED_STAGING_HOST}:5432/postgres`
      const devCustomUrl = `postgresql://postgres:${SECRET_PWD}@db.customdevdb.internal:5432/dev`

      // Dev mode allows local and internal dev instances
      assert.doesNotThrow(() => {
        verifyStagingSafety(devLocalUrl, false)
      })
      assert.doesNotThrow(() => {
        verifyStagingSafety(devCustomUrl, false)
      })

      // Dev mode UNIVERSALLY rejects Primary database reference in host or username
      assert.throws(
        () => verifyStagingSafety(devPrimaryUrl, false),
        /\[SAFETY VIOLATION\] Database URL targets primary project ref/
      )
      assert.throws(
        () => verifyStagingSafety(devPrimaryUserUrl, false),
        /\[SAFETY VIOLATION\] Database URL targets primary project ref/
      )

      // Dev mode rejects Staging host if --staging was not explicitly requested
      assert.throws(
        () => verifyStagingSafety(devStagingUrl, false),
        /\[SAFETY VIOLATION\] Database URL targets staging project ref.*staging mode was not requested/
      )

      // Dev mode still rejects missing or malformed URLs
      assert.throws(() => verifyStagingSafety('', false), /DATABASE_URL is missing or empty/)
      assert.throws(() => verifyStagingSafety('not-a-url', false), /DATABASE_URL is malformed/)
    })

    it('4.12 Error messages NEVER expose passwords or full connection strings', () => {
      const dangerousUrls = [
        `postgresql://admin:${SECRET_PWD}@malicious-server.com:5432/postgres`,
        `postgresql://postgres:${SECRET_PWD}@${FORBIDDEN_PRIMARY_HOST}:5432/postgres`,
        `postgresql://postgres:${SECRET_PWD}@localhost:5432/postgres`,
        `postgresql://postgres:${SECRET_PWD}@random-host.com:5432/postgres?token=SUPER_SECRET_TOKEN_XYZ`,
      ]

      for (const url of dangerousUrls) {
        try {
          verifyStagingSafety(url, true)
          assert.fail('Expected verifyStagingSafety to throw')
        } catch (err) {
          assert.ok(
            !err.message.includes(SECRET_PWD),
            `Error message leaked password: ${err.message}`
          )
          assert.ok(
            !err.message.includes('SUPER_SECRET_TOKEN_XYZ'),
            `Error message leaked query token: ${err.message}`
          )
          assert.ok(
            !err.message.includes(url),
            `Error message leaked full connection string: ${err.message}`
          )
        }
      }
    })

    it('4.13 Approved staging host matches exact expected format db.<ref>.supabase.co', () => {
      assert.equal(APPROVED_STAGING_HOST, 'db.eprbvagxxbkxwozgedkx.supabase.co')
      assert.equal(FORBIDDEN_PRIMARY_HOST, 'db.nqmanahvoxozqkqexdxr.supabase.co')
    })

    it('4.14 Rejects non-5432 ports in staging mode (e.g. pooler port 6543, port 5433)', () => {
      const invalidPortUrls = [
        `postgresql://postgres:${SECRET_PWD}@${APPROVED_STAGING_HOST}:6543/postgres`,
        `postgresql://postgres:${SECRET_PWD}@${APPROVED_STAGING_HOST}:5433/postgres`,
        `postgresql://postgres:${SECRET_PWD}@${APPROVED_STAGING_HOST}:80/postgres`,
      ]

      for (const url of invalidPortUrls) {
        assert.throws(
          () => {
            verifyStagingSafety(url, true)
          },
          /SAFETY VIOLATION.*port.*invalid/
        )
      }
    })

    it('4.15 Valid CA string enables strict verification (rejectUnauthorized: true)', () => {
      const caContent = '-----BEGIN CERTIFICATE-----\nMOCK_STAGING_CA_DATA\n-----END CERTIFICATE-----'
      const ssl = resolveSslConfig({ DATABASE_SSL_CA: caContent }, true)
      assert.equal(ssl.rejectUnauthorized, true)
      assert.equal(ssl.ca, caContent)
    })

    it('4.16 Valid CA file path (relative and absolute) enables strict verification', () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-ssl-test-'))
      const certFile = path.join(tempDir, 'mock-ca.crt')
      const caContent = '-----BEGIN CERTIFICATE-----\nMOCK_FILE_CA_CERTIFICATE\n-----END CERTIFICATE-----'
      fs.writeFileSync(certFile, caContent, 'utf8')

      try {
        // Absolute path
        const sslAbs = resolveSslConfig({ DATABASE_SSL_CA_PATH: certFile }, true)
        assert.equal(sslAbs.rejectUnauthorized, true)
        assert.equal(sslAbs.ca, caContent)

        // Relative path resolved from baseDir
        const sslRel = resolveSslConfig({ DATABASE_SSL_CA_PATH: 'mock-ca.crt' }, true, tempDir)
        assert.equal(sslRel.rejectUnauthorized, true)
        assert.equal(sslRel.ca, caContent)
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true })
      }
    })

    it('4.17 Missing CA configuration in staging mode rejects connection setup (fails closed)', () => {
      assert.throws(
        () => {
          resolveSslConfig({}, true)
        },
        /SAFETY VIOLATION.*mandates strict TLS certificate verification.*no trusted CA/
      )
    })

    it('4.18 Missing CA file rejects staging connection setup with descriptive error', () => {
      assert.throws(
        () => {
          resolveSslConfig({ DATABASE_SSL_CA_PATH: 'nonexistent/path/ca.crt' }, true)
        },
        /SAFETY VIOLATION.*CA certificate file not found/
      )
    })

    it('4.19 Empty CA certificate file or string rejects staging connection setup', () => {
      // Empty string
      assert.throws(
        () => {
          resolveSslConfig({ DATABASE_SSL_CA: '   ' }, true)
        },
        /SAFETY VIOLATION.*DATABASE_SSL_CA is defined but empty/
      )

      // Empty file
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-ssl-empty-'))
      const emptyFile = path.join(tempDir, 'empty.crt')
      fs.writeFileSync(emptyFile, '  \n\t  ', 'utf8')

      try {
        assert.throws(
          () => {
            resolveSslConfig({ DATABASE_SSL_CA_PATH: emptyFile }, true)
          },
          /SAFETY VIOLATION.*CA certificate file is empty/
        )
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true })
      }
    })

    it('4.20 Invalid CA certificate (missing PEM markers) rejects staging connection setup', () => {
      assert.throws(
        () => {
          resolveSslConfig({ DATABASE_SSL_CA: 'this-is-not-a-valid-pem-certificate' }, true)
        },
        /SAFETY VIOLATION.*does not appear to contain a valid PEM certificate/
      )
    })

    it('4.21 Staging mode NEVER falls back to rejectUnauthorized: false under any circumstances', () => {
      const scenarios = [
        {},
        { DATABASE_SSL_CA_PATH: '' },
        { DATABASE_SSL_CA: '' },
      ]

      for (const env of scenarios) {
        assert.throws(
          () => {
            const ssl = resolveSslConfig(env, true)
            // If it returned instead of throwing, it MUST NOT be false
            assert.notEqual(ssl.rejectUnauthorized, false)
          },
          /SAFETY VIOLATION/
        )
      }
    })

    it('4.22 Credentials and certificate contents are NEVER printed in errors', () => {
      const SECRET_TOKEN = 'SUPER_SECRET_TOKEN_IN_CA_PATH_12345'
      try {
        resolveSslConfig({ DATABASE_SSL_CA: 'not-a-cert' }, true)
      } catch (err) {
        assert.ok(!err.message.includes(SECRET_TOKEN))
        assert.ok(!err.message.includes('MOCK_SECRET_CREDENTIAL'))
      }
    })

    it('4.23 Development mode permits fallback to rejectUnauthorized: false when CA is absent', () => {
      const devSsl = resolveSslConfig({}, false)
      assert.deepEqual(devSsl, { rejectUnauthorized: false })
    })
  })

  describe('5. Migration 005 SQL Invariants & Rollback Safety', () => {
    const migration005 = MIGRATION_REGISTRY.find(m => m.name === '005_creator_applications_and_moderation.sql')

    it('5.1 Migration 005 exists in registry and on disk', () => {
      assert.ok(migration005, '005_creator_applications_and_moderation.sql must be in registry')
      assert.ok(fs.existsSync(migration005.path), '005 SQL file must exist on disk')
    })

    it('5.2 Migration 005 contains no broad exception-swallowing handlers', () => {
      const sql = fs.readFileSync(migration005.path, 'utf8')
      assert.ok(!sql.includes('WHEN OTHERS'), 'Migration 005 MUST NOT contain WHEN OTHERS exception handler')
      assert.ok(!sql.includes('EXCEPTION'), 'Migration 005 MUST NOT swallow SQL exceptions')
      assert.ok(!sql.includes('RAISE NOTICE'), 'Migration 005 MUST NOT demote SQL errors to NOTICE')
    })

    it('5.3 Migration 005 preserves the exact allowed agent statuses including rejected', () => {
      const sql = fs.readFileSync(migration005.path, 'utf8')
      const expectedStatuses = ["'draft'", "'published'", "'disabled'", "'archived'", "'rejected'"]
      for (const status of expectedStatuses) {
        assert.ok(sql.includes(status), `Status constraint must include ${status}`)
      }
    })

    it('5.4 Simulated failure in migration 005 propagates error, triggers ROLLBACK, and is NOT recorded', async () => {
      const client = new MockPgClient()
      // Simulate failure on the constraint update query
      client.failOnQuery = 'agents_status_check'

      await assert.rejects(
        async () => {
          await applyMigration(client, migration005)
        },
        /Simulated database error on: agents_status_check/
      )

      assert.deepEqual(client.transactionLog, ['BEGIN', 'ROLLBACK'])
      assert.equal(client.appliedMigrations.has('005_creator_applications_and_moderation.sql'), false)
    })
  })

  describe('6. Migration 009 Role Enforcement, Runner Cleanup & Static SQL Safety', () => {
    const migration009 = MIGRATION_REGISTRY.find(
      m => m.name === '009_bootstrap_roles_and_transfer_ownership.sql'
    )

    it('6.1 Migration 009 explicitly requires postgres role and post-009 defaults to toolforge_migrator', () => {
      assert.ok(migration009, 'Migration 009 must be registered')
      assert.equal(migration009.expectedRole, MIGRATION_EXECUTION_ROLES.BOOTSTRAP_ADMIN)
      assert.deepEqual(getAllowedExecutionRoles(migration009), ['postgres'])

      const hypothetical010 = { name: '010_domain_identity.sql', path: '010_domain_identity.sql' }
      const extendedRegistry = [...MIGRATION_REGISTRY, hypothetical010]
      assert.deepEqual(getAllowedExecutionRoles(hypothetical010, extendedRegistry), [
        'toolforge_migrator',
      ])
    })

    it('6.2 Runner rejects pending Migration 009 when connected as toolforge_migrator or wrong role/database', async () => {
      const idx009 = MIGRATION_REGISTRY.findIndex(m => m.name === MIGRATION_009_NAME)
      const prior009 = MIGRATION_REGISTRY.slice(0, idx009).map(m => m.name)
      const wrongRoleClient = new MockPgClient(prior009, {
        currentUser: 'toolforge_migrator',
        schemaMigrationsExists: true,
        hasChecksumColumn: true,
      })

      await assert.rejects(
        () => runMigrations({ client: wrongRoleClient, isStaging: true, logger: () => {} }),
        /SAFETY VIOLATION.*requires PostgreSQL role \[postgres\], but connected as.*"toolforge_migrator"/
      )
      assert.equal(wrongRoleClient.transactionLog.length, 0, 'Must abort before BEGIN')
      assert.equal(wrongRoleClient.lockReleaseCalls, 1, 'Must release advisory lock cleanly on rejection')

      const runtimeRoleClient = new MockPgClient(prior009, { currentUser: 'toolforge_app' })
      await assert.rejects(
        () => runMigrations({ client: runtimeRoleClient, isStaging: true, logger: () => {} }),
        /SAFETY VIOLATION.*cannot execute under PostgreSQL role.*toolforge_app/
      )

      const wrongDbClient = new MockPgClient(prior009, {
        currentUser: 'postgres',
        currentDatabase: 'unexpected_db',
      })
      await assert.rejects(
        () => runMigrations({ client: wrongDbClient, isStaging: true, logger: () => {} }),
        /SAFETY VIOLATION.*expected database "postgres", but connected to "unexpected_db"/
      )
    })

    it('6.3 Runner accepts toolforge_migrator for post-009 migrations and skips CREATE TABLE when schema_migrations exists', async () => {
      const appliedAll = MIGRATION_REGISTRY.map(m => m.name)
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-mig-012-'))
      const sql012Path = path.join(tempDir, '012_test_post_009.sql')
      fs.writeFileSync(sql012Path, 'SELECT 1;', 'utf8')

      try {
        const post009Migrations = [
          ...MIGRATION_REGISTRY,
          { name: '012_test_post_009.sql', path: sql012Path, description: 'Synthetic post-009 check' },
        ]

        const migratorClient = new MockPgClient(appliedAll, {
          currentUser: 'toolforge_migrator',
          schemaMigrationsExists: true,
          hasChecksumColumn: true,
        })

        const result = await runMigrations({
          client: migratorClient,
          migrations: post009Migrations,
          isStaging: true,
          logger: () => {},
        })

        assert.deepEqual(result.applied, ['012_test_post_009.sql'])
        assert.equal(result.skipped.length, MIGRATION_REGISTRY.length)
        assert.equal(result.haltedAtRoleBoundary, false)
        assert.equal(result.stage, MIGRATION_STAGE.POST_009_MIGRATIONS)
        const createTableCalls = migratorClient.queries.filter(q =>
          q.sql.includes('CREATE TABLE IF NOT EXISTS public.schema_migrations') ||
          q.sql.includes('ALTER TABLE public.schema_migrations')
        )
        assert.equal(
          createTableCalls.length,
          0,
          'Must skip CREATE TABLE / ALTER TABLE on public.schema_migrations when table + checksum column exist'
        )
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true })
      }
    })

    it('6.4 Staging URL guard enforces expected staging database path', () => {
      const wrongDbUrl = `postgresql://postgres:SECRET@${APPROVED_STAGING_HOST}:5432/wrong_db`
      assert.throws(
        () => verifyStagingSafety(wrongDbUrl, true),
        new RegExp(`SAFETY VIOLATION.*expected staging database "${EXPECTED_STAGING_DATABASE}"`)
      )
    })

    it('6.5 runCli performs clean pool/client teardown in finally without premature process.exit', async () => {
      let released = 0
      let ended = 0
      const mockClient = new MockPgClient(MIGRATION_REGISTRY.map(m => m.name), {
        currentUser: 'postgres',
        schemaMigrationsExists: true,
        hasChecksumColumn: true,
      })
      mockClient.release = () => {
        released += 1
      }

      const successCode = await runCli(['--staging'], {
        env: {
          TOOLFORGE_BOOTSTRAP_DATABASE_URL: `postgresql://postgres:SECRET@${APPROVED_STAGING_HOST}:5432/postgres`,
        },
        loadEnv: () => {},
        sslResolver: () => ({ rejectUnauthorized: true, ca: 'MOCK_CA' }),
        poolFactory: () => ({
          connect: async () => mockClient,
          end: async () => {
            ended += 1
          },
        }),
        logger: () => {},
        errorLogger: () => {},
      })
      assert.equal(successCode, 0)
      assert.equal(released, 2, 'Must release both coordination and bootstrap clients')
      assert.equal(ended, 2, 'Must end both coordination and bootstrap pools')

      mockClient.failOnQuery = 'FROM public.schema_migrations'
      const failureCode = await runCli(['--staging'], {
        env: {
          TOOLFORGE_BOOTSTRAP_DATABASE_URL: `postgresql://postgres:SECRET@${APPROVED_STAGING_HOST}:5432/postgres`,
        },
        loadEnv: () => {},
        sslResolver: () => ({ rejectUnauthorized: true, ca: 'MOCK_CA' }),
        poolFactory: () => ({
          connect: async () => mockClient,
          end: async () => {
            ended += 1
          },
        }),
        logger: () => {},
        errorLogger: () => {},
      })
      assert.equal(failureCode, 1)
      assert.equal(released, 4, 'Must release all clients on failure teardown')
      assert.equal(ended, 4, 'Must end all pools on failure teardown')
    })

    it('6.6 Migration 009 SQL enforces transaction-runner compatibility, PASSWORD NULL, fail-closed schema preflight, and PG16 sequence safety', () => {
      const sql009 = fs.readFileSync(migration009.path, 'utf8')
      const noComments = sql009.replace(/--.*$/gm, '')

      // Must not issue standalone transaction boundaries
      assert.ok(!/^\s*(COMMIT|ROLLBACK)\s*;/im.test(noComments), '009 must not issue COMMIT/ROLLBACK')
      assert.ok(!/^\s*BEGIN\s*;/im.test(noComments), '009 must not open standalone BEGIN;')
      assert.ok(!/VACUUM|CONCURRENTLY/i.test(noComments), '009 must not include non-transactional commands')

      // Must suppress createrole_self_grant in Part 2 and use GRANTED BY CURRENT_USER in Parts 3 & 8
      assert.ok(/SET\s+LOCAL\s+createrole_self_grant\s*=\s*''\s*;/i.test(noComments), '009 must clear createrole_self_grant locally')
      assert.ok(/WITH\s+ADMIN\s+FALSE,\s*INHERIT\s+FALSE,\s*SET\s+TRUE\s+GRANTED\s+BY\s+CURRENT_USER\s*;/i.test(noComments))
      assert.ok(/FROM\s+postgres\s+GRANTED\s+BY\s+CURRENT_USER\s+RESTRICT\s*;/i.test(noComments))

      // Must issue PASSWORD NULL across all 8 CREATE ROLE and all 8 ALTER ROLE branches
      const createPasswordNullMatches = sql009.match(/CREATE ROLE\s+toolforge_\w+.*PASSWORD NULL/gi) || []
      const alterPasswordNullMatches = sql009.match(/ALTER ROLE\s+toolforge_\w+.*PASSWORD NULL/gi) || []
      assert.equal(createPasswordNullMatches.length, 8, 'All 8 CREATE ROLE statements must specify PASSWORD NULL')
      assert.equal(alterPasswordNullMatches.length, 8, 'All 8 ALTER ROLE statements must specify PASSWORD NULL')

      // Must NOT blindly ALTER SCHEMA ... OWNER TO to adopt pre-existing domain schemas
      assert.ok(!/CREATE SCHEMA IF NOT EXISTS/i.test(noComments), '009 must not blindly CREATE SCHEMA IF NOT EXISTS')
      assert.ok(!/ALTER SCHEMA\s+app_/i.test(noComments), '009 must not forcibly reassign pre-existing domain schema ownership')

      // Must guard pg_authid visibility for non-superuser postgres
      assert.ok(sql009.includes("has_table_privilege(current_user, 'pg_catalog.pg_authid', 'SELECT')"))

      // Must add checksum column and require relrowsecurity=TRUE + direct pg_policy inspection
      assert.ok(noComments.includes('ADD COLUMN IF NOT EXISTS checksum VARCHAR(64)'))
      assert.ok(sql009.includes('GRANT SELECT, INSERT ON public.schema_migrations TO toolforge_migrator'))
      assert.ok(sql009.includes('CREATE POLICY schema_migrations_migrator_select'))
      assert.ok(sql009.includes('CREATE POLICY schema_migrations_migrator_insert'))
      assert.ok(!/IF\s+v_rls_enabled\s+THEN\s+CREATE\s+POLICY/i.test(noComments), 'Must never silently skip CREATE POLICY')
      assert.ok(sql009.includes('pg_catalog.pg_policy'))
      assert.ok(sql009.includes('pg_catalog.pg_get_expr'))

      // Must include complete catalog ACLs, 15 domain schema catalogs (incl. pg_statistic_ext), and dbid-scoped pg_shdepend
      for (const catalogExpr of [
        'c.relacl',
        'att.attacl',
        'n.nspacl',
        'p.proacl',
        'd.defaclacl',
        't.typacl',
        'a.is_grantable',
        'pg_catalog.pg_statistic_ext',
        'pg_catalog.pg_shdepend',
        's.dbid = v_current_db_oid',
      ]) {
        assert.ok(sql009.includes(catalogExpr), `009 must include ${catalogExpr}`)
      }
    })
  })

  describe('7. Role-Transition Boundary & Execution Stage Lifecycle', () => {
    it('7.1 Classifies initial-bootstrap, migration-009-transition, post-009-migrations, and fully-applied stages', () => {
      const idx009 = MIGRATION_REGISTRY.findIndex(m => m.name === MIGRATION_009_NAME)
      assert.equal(classifyMigrationStage(MIGRATION_REGISTRY, new Set()), MIGRATION_STAGE.INITIAL_BOOTSTRAP)

      const through008 = new Set(MIGRATION_REGISTRY.slice(0, idx009).map(m => m.name))
      assert.equal(classifyMigrationStage(MIGRATION_REGISTRY, through008), MIGRATION_STAGE.MIGRATION_009_TRANSITION)

      const through009 = new Set(MIGRATION_REGISTRY.slice(0, idx009 + 1).map(m => m.name))
      assert.equal(classifyMigrationStage(MIGRATION_REGISTRY, through009), MIGRATION_STAGE.POST_009_MIGRATIONS)

      const allApplied = new Set(MIGRATION_REGISTRY.map(m => m.name))
      assert.equal(classifyMigrationStage(MIGRATION_REGISTRY, allApplied), MIGRATION_STAGE.FULLY_APPLIED)
    })

    it('7.2 Mixed batch under postgres applies 009 and stops cleanly at role boundary before 010', async () => {
      const idx009 = MIGRATION_REGISTRY.findIndex(m => m.name === MIGRATION_009_NAME)
      const through008 = MIGRATION_REGISTRY.slice(0, idx009).map(m => m.name)
      const logs = []
      const pgClient = new MockPgClient(through008, {
        currentUser: 'postgres',
        schemaMigrationsExists: true,
        hasChecksumColumn: true,
      })

      const phase1 = await runMigrations({
        client: pgClient,
        migrations: MIGRATION_REGISTRY,
        isStaging: true,
        logger: msg => logs.push(msg),
      })

      assert.equal(phase1.stage, MIGRATION_STAGE.MIGRATION_009_TRANSITION)
      assert.deepEqual(phase1.applied, [MIGRATION_009_NAME])
      assert.equal(phase1.haltedAtRoleBoundary, true)
      assert.equal(phase1.nextRequiredRole, 'toolforge_migrator')
      assert.deepEqual(phase1.nextAllowedRoles, ['toolforge_migrator'])
      assert.equal(phase1.boundaryMigration, '010_agent_run_refund_uniqueness.sql')
      assert.deepEqual(phase1.remainingMigrations, [
        '010_agent_run_refund_uniqueness.sql',
        '011_toolforge_migrator_default_privileges.sql',
      ])
      assert.ok(logs.some(line => line.includes('Open a NEW authenticated connection as "toolforge_migrator"')))
      assert.equal(pgClient.lockReleaseCalls, 1)

      // Second invocation under postgres must reject (cannot run post-009 under postgres)
      await assert.rejects(
        () => runMigrations({ client: pgClient, migrations: MIGRATION_REGISTRY, isStaging: true, logger: () => {} }),
        /SAFETY VIOLATION.*requires PostgreSQL role \[toolforge_migrator\], but connected as.*"postgres".*stage: post-009-migrations/
      )

      // New authenticated connection as toolforge_migrator resumes cleanly
      const appliedHistoryWithChecksums = Array.from(pgClient.appliedRecords.values())
      const migratorClient = new MockPgClient(appliedHistoryWithChecksums, {
        currentUser: 'toolforge_migrator',
        schemaMigrationsExists: true,
        hasChecksumColumn: true,
      })

      const phase2 = await runMigrations({
        client: migratorClient,
        migrations: MIGRATION_REGISTRY,
        isStaging: true,
        logger: () => {},
      })

      assert.equal(phase2.stage, MIGRATION_STAGE.POST_009_MIGRATIONS)
      assert.deepEqual(phase2.applied, [
        '010_agent_run_refund_uniqueness.sql',
        '011_toolforge_migrator_default_privileges.sql',
      ])
      assert.equal(phase2.haltedAtRoleBoundary, false)
      assert.equal(phase2.remainingMigrations.length, 0)
    })

    it('7.3 Fully applied history returns cleanly with 0 pending under either permitted runner role', async () => {
      const allApplied = MIGRATION_REGISTRY.map(m => ({
        name: m.name,
        checksum: computeMigrationChecksum(m.path),
      }))
      const client = new MockPgClient(allApplied, {
        currentUser: 'toolforge_migrator',
        schemaMigrationsExists: true,
        hasChecksumColumn: true,
      })
      const res = await runMigrations({ client, isStaging: true, logger: () => {} })
      assert.equal(res.stage, MIGRATION_STAGE.FULLY_APPLIED)
      assert.equal(res.applied.length, 0)
      assert.equal(res.skipped.length, MIGRATION_REGISTRY.length)
      assert.equal(res.haltedAtRoleBoundary, false)
      assert.deepEqual(res.checksumAudit.verifiedMigrations, MIGRATION_REGISTRY.map(m => m.name))
      assert.deepEqual(res.checksumAudit.unverifiedLegacyMigrations, [])
    })
  })

  describe('8. Advisory Lock Protection & Deterministic Cleanup', () => {
    it('8.1 Advisory lock uses stable keys and is acquired BEFORE schema_migrations state inspection', async () => {
      assert.deepEqual(MIGRATION_ADVISORY_LOCK_KEYS, { key1: 1413893447, key2: 808466737 })
      assert.equal(0x54464D47, 1413893447)
      assert.equal(0x30303931, 808466737)
      assert.equal(Buffer.from('TFMG', 'ascii').readInt32BE(0), 1413893447)
      assert.equal(Buffer.from('0091', 'ascii').readInt32BE(0), 808466737)
      assert.equal(MIGRATION_ADVISORY_LOCK_KEYS.key1, 1413893447)
      assert.equal(MIGRATION_ADVISORY_LOCK_KEYS.key2, 808466737)

      const allApplied = MIGRATION_REGISTRY.map(m => m.name)
      const client = new MockPgClient(allApplied, {
        currentUser: 'postgres',
        schemaMigrationsExists: true,
        hasChecksumColumn: true,
      })

      await runMigrations({ client, isStaging: true, logger: () => {} })

      const lockIdx = client.queries.findIndex(q => q.sql.includes('pg_try_advisory_lock'))
      const checkTableIdx = client.queries.findIndex(q => q.sql.includes("to_regclass('public.schema_migrations')"))
      const selectAppliedIdx = client.queries.findIndex(q => q.sql.includes('FROM public.schema_migrations'))
      const unlockIdx = client.queries.findIndex(q => q.sql.includes('pg_advisory_unlock'))

      assert.ok(lockIdx >= 0, 'Must acquire advisory lock')
      assert.ok(lockIdx < checkTableIdx, 'Lock must be acquired before tracking table inspection')
      assert.ok(checkTableIdx < selectAppliedIdx, 'Lock must be acquired before reading migration history')
      assert.ok(unlockIdx > selectAppliedIdx, 'Lock must be released after completion')
      assert.equal(client.lockAcquireCalls, 1)
      assert.equal(client.lockReleaseCalls, 1)
    })

    it('8.2 Concurrent runner failure aborts deterministically without unlocking another session lock', async () => {
      const sharedLockState = { heldBy: 'session-A' }
      const clientB = new MockPgClient([], {
        clientId: 'session-B',
        sharedLockState,
      })

      await assert.rejects(
        () => runMigrations({ client: clientB, isStaging: true, logger: () => {} }),
        /\[CONCURRENCY CONFLICT\] Another migration runner instance holds the ToolForge advisory lock/
      )

      assert.equal(clientB.lockAcquireCalls, 1)
      assert.equal(clientB.lockReleaseCalls, 0, 'Session B must NEVER call pg_advisory_unlock when it did not acquire the lock')
      assert.equal(sharedLockState.heldBy, 'session-A', 'Session A lock ownership must remain undisturbed')
      assert.equal(
        clientB.queries.filter(q => q.sql.includes('schema_migrations')).length,
        0,
        'Concurrent contender must not touch schema_migrations'
      )
    })

    it('8.3 Advisory lock is released even when a migration SQL execution fails', async () => {
      const sharedLockState = { heldBy: null }
      const client = new MockPgClient([], {
        clientId: 'failing-session',
        sharedLockState,
      })
      client.failOnQuery = 'CREATE TABLE IF NOT EXISTS profiles'

      await assert.rejects(
        () =>
          runMigrations({
            client,
            migrations: [MIGRATION_REGISTRY[0]],
            isStaging: true,
            logger: () => {},
          }),
        /Migration "001_initial_schema.sql" failed/
      )

      assert.equal(client.lockAcquireCalls, 1)
      assert.equal(client.lockReleaseCalls, 1, 'Lock must be released in finally on migration failure')
      assert.equal(sharedLockState.heldBy, null)
    })

    it('8.4 Direct lock helpers enforce fail-closed booleans', async () => {
      const busyClient = new MockPgClient([], { lockAcquiredResult: false, lockUnlockResult: false })
      await assert.rejects(() => acquireMigrationAdvisoryLock(busyClient), /CONCURRENCY CONFLICT/)
      await assert.rejects(() => releaseMigrationAdvisoryLock(busyClient), /CONCURRENCY ERROR/)
    })
  })

  describe('9. Search-Path Hardening, Checksum Verification & Staging URL Security', () => {
    it('9.1 Rejects search_path schema shadowing, missing public, pg_temp injection, and unknown active schemas', async () => {
      const badStates = [
        {
          desc: '$user schema shadowing before public',
          effectiveSchemas: ['postgres', 'public'],
          fullSchemas: ['pg_catalog', 'postgres', 'public'],
          searchPath: '"$user", public',
          pattern: /schema shadowing risk.*found "postgres"/,
        },
        {
          desc: 'pg_temp before public',
          effectiveSchemas: ['public'],
          fullSchemas: ['pg_catalog', 'pg_temp_3', 'public'],
          searchPath: '"$user", public',
          pattern: /Unsafe full schema resolution order/,
        },
        {
          desc: 'explicit pg_temp in search_path',
          effectiveSchemas: ['public'],
          fullSchemas: ['pg_catalog', 'public'],
          searchPath: 'public, pg_temp',
          pattern: /Explicit pg_temp schema detected/,
        },
        {
          desc: 'extensions ordered ahead of public',
          effectiveSchemas: ['extensions', 'public'],
          fullSchemas: ['pg_catalog', 'extensions', 'public'],
          searchPath: '"$user", extensions, public',
          pattern: /expected "public" as first resolved schema/,
        },
        {
          desc: 'unexpected active schema auth',
          effectiveSchemas: ['public', 'auth'],
          fullSchemas: ['pg_catalog', 'public', 'auth'],
          searchPath: 'public, auth',
          pattern: /Unexpected active schema "auth"/,
        },
      ]

      for (const bad of badStates) {
        const client = new MockPgClient([], bad)
        await assert.rejects(
          () => verifyExecutionIdentity(client, { isStaging: true }),
          bad.pattern,
          bad.desc
        )
      }

      // Supabase default "$user", public, extensions (with no $user schema present) passes cleanly
      assert.doesNotThrow(() =>
        validateSearchPathState({
          currentUser: 'toolforge_migrator',
          searchPath: '"$user", public, extensions',
          effectiveSchemas: '{public,extensions}',
          fullSchemas: '{pg_catalog,public,extensions}',
        })
      )
    })

    it('9.2 Detects tampered applied migrations via SHA-256 checksums and preserves honest legacy NULL handling', async () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-checksum-'))
      const fileA = path.join(tempDir, '001_a.sql')
      const fileB = path.join(tempDir, '002_b.sql')
      fs.writeFileSync(fileA, 'SELECT 100;', 'utf8')
      fs.writeFileSync(fileB, 'SELECT 200;', 'utf8')

      try {
        const migs = [
          { name: '001_a.sql', path: fileA },
          { name: '002_b.sql', path: fileB },
        ]
        const checksumA = computeSqlChecksum('SELECT 100;')
        const warnings = []

        // Legacy row (checksum=null) + valid verified row
        const audit = verifyAppliedMigrationChecksums({
          migrations: migs,
          appliedRecords: [
            { name: '001_a.sql', checksum: null },
            { name: '002_b.sql', checksum: computeSqlChecksum('SELECT 200;') },
          ],
          logger: msg => warnings.push(msg),
        })
        assert.deepEqual(audit.unverifiedLegacyMigrations, ['001_a.sql'])
        assert.deepEqual(audit.verifiedMigrations, ['002_b.sql'])
        assert.ok(warnings.some(w => w.includes('historical contents at execution time are unverified')))

        // Tamper file on disk after checksum recorded -> FAIL CLOSED
        fs.writeFileSync(fileB, 'SELECT 999;', 'utf8')
        assert.throws(
          () =>
            verifyAppliedMigrationChecksums({
              migrations: migs,
              appliedRecords: [
                { name: '001_a.sql', checksum: checksumA },
                { name: '002_b.sql', checksum: computeSqlChecksum('SELECT 200;') },
              ],
            }),
          /\[INTEGRITY VIOLATION\] Checksum mismatch for applied migration "002_b\.sql"/
        )

        // toolforge_migrator fails closed if checksum column is missing on existing schema_migrations
        const migratorMissingColClient = new MockPgClient(['001_a.sql'], {
          currentUser: 'toolforge_migrator',
          schemaMigrationsExists: true,
          hasChecksumColumn: false,
        })
        await assert.rejects(
          () => ensureMigrationsTable(migratorMissingColClient, { currentUser: 'toolforge_migrator' }),
          /SAFETY VIOLATION.*missing required "checksum" column.*toolforge_migrator/
        )

        // postgres cleanly evolves existing legacy table to add checksum column
        const pgMissingColClient = new MockPgClient(['001_a.sql'], {
          currentUser: 'postgres',
          schemaMigrationsExists: true,
          hasChecksumColumn: false,
        })
        await ensureMigrationsTable(pgMissingColClient, { currentUser: 'postgres' })
        assert.ok(
          pgMissingColClient.queries.some(q => q.sql.includes('ADD COLUMN IF NOT EXISTS checksum VARCHAR(64)'))
        )
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true })
      }
    })

    it('9.3 Staging URL validator rejects invalid protocols, fragments, ambiguity, missing username, and disallowed query params without leaking secrets', () => {
      assert.deepEqual(ALLOWED_STAGING_SSLMODES, ['require', 'verify-ca', 'verify-full'])
      assert.deepEqual(ALLOWED_STAGING_QUERY_PARAMS, ['sslmode', 'connect_timeout', 'application_name'])

      const SECRET = 'TOP_SECRET_PWD_XYZ'
      const SECRET_QVAL = 'HIDDEN_QUERY_SECRET_999'

      // Valid query parameters pass
      assert.doesNotThrow(() =>
        verifyStagingSafety(
          `postgresql://toolforge_migrator:${SECRET}@${APPROVED_STAGING_HOST}:5432/postgres?sslmode=verify-full&connect_timeout=10&application_name=tf_migrator`,
          true
        )
      )

      const invalidCases = [
        {
          url: `https://${APPROVED_STAGING_HOST}:5432/postgres`,
          pattern: /protocol.*invalid/,
        },
        {
          url: `mysql://postgres:${SECRET}@${APPROVED_STAGING_HOST}:5432/postgres`,
          pattern: /protocol.*invalid/,
        },
        {
          url: `postgresql://postgres:${SECRET}@${APPROVED_STAGING_HOST}:5432/postgres#fragment`,
          pattern: /URL fragment/,
        },
        {
          url: `postgresql://postgres:${SECRET}@${APPROVED_STAGING_HOST}:5432/postgres#`,
          pattern: /URL fragment/,
        },
        {
          url: `postgresql://:${SECRET}@${APPROVED_STAGING_HOST}:5432/postgres`,
          pattern: /omits username/,
        },
        {
          url: `postgresql://postgres:a@b@${APPROVED_STAGING_HOST}:5432/postgres`,
          pattern: /ambiguous authority delimiters/,
        },
        {
          url: `postgresql://postgres:${SECRET}@${APPROVED_STAGING_HOST}:5432/postgres?unknown_param=${SECRET_QVAL}`,
          pattern: /disallowed query parameter "unknown_param"/,
        },
        {
          url: `postgresql://postgres:${SECRET}@${APPROVED_STAGING_HOST}:5432/postgres?sslmode=disable`,
          pattern: /"sslmode" value is disallowed/,
        },
        {
          url: `postgresql://postgres:${SECRET}@${APPROVED_STAGING_HOST}:5432/postgres?sslmode=require&sslmode=verify-full`,
          pattern: /repeats query parameter "sslmode"/,
        },
        {
          url: `postgresql://postgres:${SECRET}@${APPROVED_STAGING_HOST}:5432/postgres?connect_timeout=999`,
          pattern: /"connect_timeout" must be an integer between 1 and 60/,
        },
        {
          url: `postgresql://postgres:${SECRET}@${APPROVED_STAGING_HOST}:5432/postgres?`,
          pattern: /trailing empty query marker/,
        },
      ]

      for (const testCase of invalidCases) {
        try {
          verifyStagingSafety(testCase.url, true)
          assert.fail(`Expected rejection for ${testCase.url}`)
        } catch (err) {
          assert.match(err.message, testCase.pattern)
          assert.ok(!err.message.includes(SECRET), 'Error must never expose password')
          assert.ok(!err.message.includes(SECRET_QVAL), 'Error must never expose query param value')
        }
      }
    })
  })

  describe('10. Authenticated Session Identity & Divergence Prevention (Correction B)', () => {
    it('10.1 verifyExecutionIdentity verifies matching session_user and current_user for permitted roles', async () => {
      const pgClient = new MockPgClient([], {
        sessionUser: 'postgres',
        currentUser: 'postgres',
        currentDatabase: 'postgres',
      })
      const pgIdentity = await verifyExecutionIdentity(pgClient, { isStaging: true })
      assert.equal(pgIdentity.sessionUser, 'postgres')
      assert.equal(pgIdentity.currentUser, 'postgres')
      assert.equal(pgIdentity.currentDatabase, 'postgres')

      const migratorClient = new MockPgClient([], {
        sessionUser: 'toolforge_migrator',
        currentUser: 'toolforge_migrator',
        currentDatabase: 'postgres',
      })
      const migratorIdentity = await verifyExecutionIdentity(migratorClient, { isStaging: true })
      assert.equal(migratorIdentity.sessionUser, 'toolforge_migrator')
      assert.equal(migratorIdentity.currentUser, 'toolforge_migrator')
      assert.equal(migratorIdentity.currentDatabase, 'postgres')
    })

    it('10.2 verifyExecutionIdentity fails closed when session_user !== current_user (identity divergence)', async () => {
      const divergedClient1 = new MockPgClient([], {
        sessionUser: 'postgres',
        currentUser: 'toolforge_migrator',
      })
      await assert.rejects(
        () => verifyExecutionIdentity(divergedClient1, { isStaging: true }),
        /\[SAFETY VIOLATION\] Session identity divergence detected: session_user "postgres" !== current_user "toolforge_migrator"/
      )

      const divergedClient2 = new MockPgClient([], {
        sessionUser: 'toolforge_migrator',
        currentUser: 'postgres',
      })
      await assert.rejects(
        () => verifyExecutionIdentity(divergedClient2, { isStaging: true }),
        /\[SAFETY VIOLATION\] Session identity divergence detected: session_user "toolforge_migrator" !== current_user "postgres"/
      )
    })

    it('10.3 verifyExecutionIdentity fails closed when role is not in permittedSessionRoles', async () => {
      const unauthorizedRoles = ['anon', 'authenticated', 'toolforge_app', 'service_role']
      for (const role of unauthorizedRoles) {
        const client = new MockPgClient([], { sessionUser: role, currentUser: role })
        await assert.rejects(
          () => verifyExecutionIdentity(client, { isStaging: true }),
          new RegExp(`\\[SAFETY VIOLATION\\] Migration runner cannot execute under PostgreSQL role \\(session: "${role}", current: "${role}"\\)`)
        )
      }
    })

    it('10.4 runMigrations verifies both sessionUser and currentUser against stage role requirements', async () => {
      const idx009 = MIGRATION_REGISTRY.findIndex(m => m.name === MIGRATION_009_NAME)
      const prior009 = MIGRATION_REGISTRY.slice(0, idx009).map(m => m.name)
      const wrongSessionClient = new MockPgClient(prior009, {
        sessionUser: 'toolforge_migrator',
        currentUser: 'toolforge_migrator',
        schemaMigrationsExists: true,
        hasChecksumColumn: true,
      })

      await assert.rejects(
        () => runMigrations({ client: wrongSessionClient, isStaging: true, logger: () => {} }),
        /\[SAFETY VIOLATION\] Migration "009_bootstrap_roles_and_transfer_ownership\.sql" requires PostgreSQL role \[postgres\], but connected as session "toolforge_migrator" \/ current "toolforge_migrator"/
      )
    })
  })

  describe('11. Migration History Contiguity & Integrity Enforcement (Correction D)', () => {
    it('11.1 validateMigrationHistory passes when applied history is a complete contiguous registry match', () => {
      const appliedRecords = MIGRATION_REGISTRY.map(m => ({ name: m.name, checksum: 'dummy_hash' }))
      assert.equal(validateMigrationHistory({ migrations: MIGRATION_REGISTRY, appliedRecords }), true)
    })

    it('11.2 validateMigrationHistory passes when applied history is a valid contiguous prefix (incomplete history)', () => {
      const appliedRecords = MIGRATION_REGISTRY.slice(0, 5).map(m => ({ name: m.name, checksum: 'dummy_hash' }))
      assert.equal(validateMigrationHistory({ migrations: MIGRATION_REGISTRY, appliedRecords }), true)
    })

    it('11.3 validateMigrationHistory passes when applied history is empty (fresh database)', () => {
      assert.equal(validateMigrationHistory({ migrations: MIGRATION_REGISTRY, appliedRecords: [] }), true)
    })

    it('11.4 validateMigrationHistory fails closed when a migration history gap is detected', () => {
      // 001 applied, 002 unapplied, 002b applied
      const gappedApplied = [
        { name: MIGRATION_REGISTRY[0].name },
        { name: MIGRATION_REGISTRY[2].name }, // gap: MIGRATION_REGISTRY[1] (002_indexes.sql) is missing!
      ]

      assert.throws(
        () => validateMigrationHistory({ migrations: MIGRATION_REGISTRY, appliedRecords: gappedApplied }),
        /\[INTEGRITY VIOLATION\] Migration history gap detected: "002_indexes\.sql" is unapplied, but subsequent migration "002b_workflows_schema\.sql" has already been applied/
      )
    })

    it('11.5 validateMigrationHistory fails closed on duplicate migration names in registry', () => {
      const duplicateRegistry = [
        MIGRATION_REGISTRY[0],
        MIGRATION_REGISTRY[0],
      ]
      assert.throws(
        () => validateMigrationHistory({ migrations: duplicateRegistry, appliedRecords: [] }),
        /\[INTEGRITY VIOLATION\] Migration registry contains duplicate migration name "001_initial_schema\.sql"/
      )
    })

    it('11.6 validateMigrationHistory fails closed on duplicate migration names in applied history', () => {
      const duplicateApplied = [
        { name: MIGRATION_REGISTRY[0].name },
        { name: MIGRATION_REGISTRY[0].name },
      ]
      assert.throws(
        () => validateMigrationHistory({ migrations: MIGRATION_REGISTRY, appliedRecords: duplicateApplied }),
        /\[INTEGRITY VIOLATION\] Applied migration history contains duplicate entry "001_initial_schema\.sql"/
      )
    })

    it('11.7 validateMigrationHistory fails closed on unrecognized migration in applied history', () => {
      const rogueApplied = [
        { name: '999_unknown_shadow_migration.sql' },
      ]
      assert.throws(
        () => validateMigrationHistory({ migrations: MIGRATION_REGISTRY, appliedRecords: rogueApplied }),
        /\[INTEGRITY VIOLATION\] Database history contains unrecognized migration "999_unknown_shadow_migration\.sql" that does not exist in the migration registry/
      )
    })

    it('11.8 runMigrations fails closed and releases advisory lock without applying migrations when history gap is detected', async () => {
      // Simulate database where 001_initial_schema and 002b_workflows_schema are recorded, but 002_indexes is missing
      const gappedHistory = [
        { name: MIGRATION_REGISTRY[0].name, checksum: null },
        { name: MIGRATION_REGISTRY[2].name, checksum: null },
      ]
      const client = new MockPgClient(gappedHistory, {
        currentUser: 'postgres',
        schemaMigrationsExists: true,
        hasChecksumColumn: true,
      })

      await assert.rejects(
        () => runMigrations({ client, isStaging: true, logger: () => {} }),
        /\[INTEGRITY VIOLATION\] Migration history gap detected: "002_indexes\.sql" is unapplied, but subsequent migration "002b_workflows_schema\.sql" has already been applied/
      )

      assert.equal(client.lockAcquireCalls, 1, 'Advisory lock must have been acquired')
      assert.equal(client.lockReleaseCalls, 1, 'Advisory lock must be cleanly released on failure')
      assert.equal(client.transactionLog.length, 0, 'No migration transactions may be opened')
      assert.equal(client.appliedMigrations.has('002c_audit_logs.sql'), false)
    })
  })

  describe('12. Migration 009 Sequence Ownership Invariant & State Reconciliation (Phase 20D.4.5)', () => {
    const migration009 = MIGRATION_REGISTRY.find(
      m => m.name === '009_bootstrap_roles_and_transfer_ownership.sql'
    )
    const sql009 = fs.readFileSync(migration009.path, 'utf8')

    // Helper functions modeling the exact catalog invariant logic in Parts 1.3, 6, and 9.3
    // NOTE: These simulation helpers model the deterministic branching logic of the PL/pgSQL
    // catalog assertions offline. They do NOT connect to a database or execute PostgreSQL DDL.
    function simulatePreflight({ seqName, seqOwner, parentCount, parentSchema, parentTable, parentRelkind, parentOwner, expectedTable }) {
      if (seqOwner !== 'postgres') {
        throw new Error(`Migration 009 pre-flight failed: Sequence public.${seqName} is owned by ${seqOwner} (expected: postgres)`)
      }
      if (parentCount > 1) {
        throw new Error(`Migration 009 pre-flight failed: Sequence public.${seqName} has ${parentCount} unexpected pg_depend table links (expected: at most 1)`)
      }
      if (parentCount === 1) {
        if (!parentTable || !parentSchema) {
          throw new Error(`Migration 009 pre-flight failed: Sequence public.${seqName} has 1 dependency link, but parent catalog lookup failed (missing pg_class or pg_namespace record)`)
        }
        if (!['r', 'p'].includes(parentRelkind)) {
          throw new Error(`Migration 009 pre-flight failed: Parent object ${parentSchema}.${parentTable} of sequence public.${seqName} has invalid relkind "${parentRelkind}" (expected: "r" or "p")`)
        }
        if (parentSchema !== 'public' || parentTable !== expectedTable) {
          throw new Error(`Migration 009 pre-flight failed: Sequence public.${seqName} is linked to ${parentSchema}.${parentTable} (expected: public.${expectedTable})`)
        }
        if (parentOwner !== 'postgres') {
          throw new Error(`Migration 009 pre-flight failed: Parent table public.${parentTable} of sequence ${seqName} is owned by "${parentOwner}" (expected: postgres)`)
        }
      }
      return true
    }

    function simulateTransfer({ seqName, seqOwner, parentCount, parentSchema, parentTable, parentRelkind, parentOwner, expectedTable }) {
      if (parentCount > 1) {
        throw new Error(`Migration 009 Part 6 failed: Sequence public.${seqName} has ${parentCount} unexpected pg_depend table links (expected: at most 1)`)
      }
      if (parentCount === 1) {
        if (!parentTable || !parentSchema) {
          throw new Error(`Migration 009 Part 6 failed: Sequence public.${seqName} has 1 dependency link, but parent catalog lookup failed (missing pg_class or pg_namespace record)`)
        }
        if (!['r', 'p'].includes(parentRelkind)) {
          throw new Error(`Migration 009 Part 6 failed: Parent object ${parentSchema}.${parentTable} of sequence public.${seqName} has invalid relkind "${parentRelkind}" (expected: "r" or "p")`)
        }
        if (parentSchema !== 'public' || parentTable !== expectedTable) {
          throw new Error(`Migration 009 Part 6 failed: Sequence public.${seqName} is linked to ${parentSchema}.${parentTable} (expected: public.${expectedTable})`)
        }
        if (parentOwner !== 'toolforge_migrator') {
          throw new Error(`Migration 009 Part 6 failed: Parent table public.${parentTable} of sequence ${seqName} is owned by "${parentOwner}" (expected: toolforge_migrator)`)
        }
        if (seqOwner !== 'toolforge_migrator') {
          throw new Error(`Migration 009 Part 6 failed: Table-linked sequence public.${seqName} remained owned by "${seqOwner}" after parent table transfer (expected: toolforge_migrator)`)
        }
        return { action: 'VERIFIED_AUTO_TRANSFER', owner: seqOwner }
      }
      // parentCount === 0: unlinked standalone sequence
      return { action: 'ALTER_SEQUENCE_OWNER_TO', owner: 'toolforge_migrator' }
    }

    function simulatePostflight({ seqName, seqOwner, parentCount, parentSchema, parentTable, parentRelkind, parentOwner, expectedTable }) {
      if (seqOwner !== 'toolforge_migrator') {
        throw new Error(`Migration 009 post-flight failed: Sequence public.${seqName} is owned by "${seqOwner}" (expected: toolforge_migrator)`)
      }
      if (parentCount > 1) {
        throw new Error(`Migration 009 post-flight failed: Sequence public.${seqName} has ${parentCount} unexpected pg_depend table links (expected: at most 1)`)
      }
      if (parentCount === 1) {
        if (!parentTable || !parentSchema) {
          throw new Error(`Migration 009 post-flight failed: Sequence public.${seqName} has 1 dependency link, but parent catalog lookup failed (missing pg_class or pg_namespace record)`)
        }
        if (!['r', 'p'].includes(parentRelkind)) {
          throw new Error(`Migration 009 post-flight failed: Parent object ${parentSchema}.${parentTable} of sequence public.${seqName} has invalid relkind "${parentRelkind}" (expected: "r" or "p")`)
        }
        if (parentSchema !== 'public' || parentTable !== expectedTable) {
          throw new Error(`Migration 009 post-flight failed: Sequence public.${seqName} is linked to ${parentSchema}.${parentTable} (expected: public.${expectedTable})`)
        }
        if (parentOwner !== 'toolforge_migrator') {
          throw new Error(`Migration 009 post-flight failed: Parent table public.${parentTable} of sequence ${seqName} is owned by "${parentOwner}" (expected: toolforge_migrator)`)
        }
      }
      return true
    }

    it('12.1 Static SQL inspection: Part 1.3, Part 6, and Part 9.3 enforce unified relkind, null-safety, and catalog rules', () => {
      // Pre-flight Part 1.3 static inspection
      assert.ok(sql009.includes('-- 1.3 Verify all 3 target sequences exist, are owned by postgres, and verify PG 16 pg_depend table link semantics'))
      assert.ok(sql009.includes("Sequence public.% has % unexpected pg_depend table links (expected: at most 1)"))
      assert.ok(sql009.includes("Sequence public.% has 1 dependency link, but parent catalog lookup failed"))
      assert.ok(sql009.includes("has invalid relkind \"%\" (expected: \"r\" or \"p\")"))
      assert.ok(sql009.includes("Sequence public.% is linked to %.% (expected: public.%)"))
      assert.ok(sql009.includes("Parent table public.% of sequence % is owned by \"%\" (expected: postgres)"))

      // Transfer Part 6 static inspection
      assert.ok(sql009.includes('-- Part 6: PostgreSQL 16 Serial Sequence Ownership Verification & Fallback Transfer'))
      assert.ok(sql009.includes("Migration 009 Part 6 failed: Sequence public.% has 1 dependency link, but parent catalog lookup failed"))
      assert.ok(sql009.includes("Migration 009 Part 6 failed: Parent object %.% of sequence public.% has invalid relkind"))
      assert.ok(sql009.includes("Migration 009 Part 6 failed: Sequence public.% is linked to %.% (expected: public.%)"))
      assert.ok(sql009.includes("Migration 009 Part 6 failed: Parent table public.% of sequence % is owned by \"%\" (expected: toolforge_migrator)"))
      assert.ok(sql009.includes("Migration 009 Part 6 failed: Table-linked sequence public.% remained owned by \"%\" after parent table transfer (expected: toolforge_migrator)"))
      assert.ok(sql009.includes("ALTER SEQUENCE public.%I OWNER TO toolforge_migrator"))

      // Post-flight Part 9.3 static inspection
      assert.ok(sql009.includes('-- 9.3 Verify ownership of 21 public application tables, schema_migrations, 3 target sequences'))
      assert.ok(sql009.includes("Migration 009 post-flight failed: Sequence public.% has 1 dependency link, but parent catalog lookup failed"))
      assert.ok(sql009.includes("Migration 009 post-flight failed: Parent object %.% of sequence public.% has invalid relkind"))
      assert.ok(sql009.includes("Migration 009 post-flight failed: Sequence public.% is linked to %.% (expected: public.%)"))
      assert.ok(sql009.includes("Migration 009 post-flight failed: Parent table public.% of sequence % is owned by \"%\" (expected: toolforge_migrator)"))
      assert.ok(!sql009.includes("Expected sequence public.% to retain 1 table link in pg_depend (found: %)"), 'Old contradictory check must be removed')
    })

    it('12.2 Simulation: Correct parent table and owner cleanly progresses through preflight, transfer, and postflight', () => {
      const validLinkedState = {
        seqName: 'categories_id_seq',
        seqOwner: 'postgres',
        parentCount: 1,
        parentSchema: 'public',
        parentTable: 'categories',
        parentRelkind: 'r',
        parentOwner: 'postgres',
        expectedTable: 'categories',
      }

      // Pre-flight passes
      assert.equal(simulatePreflight(validLinkedState), true)

      // Part 5 transfers parent table to toolforge_migrator; in PG16, linked sequence auto-transfers
      validLinkedState.parentOwner = 'toolforge_migrator'
      validLinkedState.seqOwner = 'toolforge_migrator'

      // Part 6 transfer verification passes
      const transferResult = simulateTransfer(validLinkedState)
      assert.equal(transferResult.action, 'VERIFIED_AUTO_TRANSFER')
      assert.equal(transferResult.owner, 'toolforge_migrator')

      // Part 9.3 post-flight passes
      assert.equal(simulatePostflight(validLinkedState), true)
    })

    it('12.3 Simulation: Wrong parent schema fails closed in Part 6 and Part 9.3', () => {
      const wrongSchemaState = {
        seqName: 'categories_id_seq',
        seqOwner: 'toolforge_migrator',
        parentCount: 1,
        parentSchema: 'app_finance', // Wrong schema
        parentTable: 'categories',
        parentRelkind: 'r',
        parentOwner: 'toolforge_migrator',
        expectedTable: 'categories',
      }

      assert.throws(
        () => simulateTransfer(wrongSchemaState),
        /Migration 009 Part 6 failed: Sequence public\.categories_id_seq is linked to app_finance\.categories \(expected: public\.categories\)/
      )
      assert.throws(
        () => simulatePostflight(wrongSchemaState),
        /Migration 009 post-flight failed: Sequence public\.categories_id_seq is linked to app_finance\.categories \(expected: public\.categories\)/
      )
    })

    it('12.4 Simulation: Wrong parent table fails closed in Part 6 and Part 9.3', () => {
      const wrongTableState = {
        seqName: 'categories_id_seq',
        seqOwner: 'toolforge_migrator',
        parentCount: 1,
        parentSchema: 'public',
        parentTable: 'tools', // Wrong table
        parentRelkind: 'r',
        parentOwner: 'toolforge_migrator',
        expectedTable: 'categories',
      }

      assert.throws(
        () => simulateTransfer(wrongTableState),
        /Migration 009 Part 6 failed: Sequence public\.categories_id_seq is linked to public\.tools \(expected: public\.categories\)/
      )
      assert.throws(
        () => simulatePostflight(wrongTableState),
        /Migration 009 post-flight failed: Sequence public\.categories_id_seq is linked to public\.tools \(expected: public\.categories\)/
      )
    })

    it('12.5 Simulation: Parent object with invalid relkind (view, foreign table, etc.) fails closed in Part 6 and Part 9.3', () => {
      const invalidRelkinds = [
        { kind: 'v', desc: 'view' },
        { kind: 'm', desc: 'materialized view' },
        { kind: 'f', desc: 'foreign table' },
        { kind: 'c', desc: 'composite type' },
      ]

      for (const { kind } of invalidRelkinds) {
        const state = {
          seqName: 'categories_id_seq',
          seqOwner: 'toolforge_migrator',
          parentCount: 1,
          parentSchema: 'public',
          parentTable: 'categories',
          parentRelkind: kind,
          parentOwner: 'toolforge_migrator',
          expectedTable: 'categories',
        }

        assert.throws(
          () => simulateTransfer(state),
          new RegExp(`Migration 009 Part 6 failed: Parent object public\\.categories of sequence public\\.categories_id_seq has invalid relkind "${kind}" \\(expected: "r" or "p"\\)`)
        )
        assert.throws(
          () => simulatePostflight(state),
          new RegExp(`Migration 009 post-flight failed: Parent object public\\.categories of sequence public\\.categories_id_seq has invalid relkind "${kind}" \\(expected: "r" or "p"\\)`)
        )
      }
    })

    it('12.6 Simulation: Missing parent catalog result (null table or schema) fails closed in Part 6 and Part 9.3', () => {
      const missingParentState = {
        seqName: 'categories_id_seq',
        seqOwner: 'toolforge_migrator',
        parentCount: 1,
        parentSchema: null,
        parentTable: null,
        parentRelkind: null,
        parentOwner: 'toolforge_migrator',
        expectedTable: 'categories',
      }

      assert.throws(
        () => simulateTransfer(missingParentState),
        /Migration 009 Part 6 failed: Sequence public\.categories_id_seq has 1 dependency link, but parent catalog lookup failed \(missing pg_class or pg_namespace record\)/
      )
      assert.throws(
        () => simulatePostflight(missingParentState),
        /Migration 009 post-flight failed: Sequence public\.categories_id_seq has 1 dependency link, but parent catalog lookup failed \(missing pg_class or pg_namespace record\)/
      )
    })

    it('12.7 Simulation: Incorrect parent owner fails closed in Part 6 and Part 9.3', () => {
      const wrongParentOwnerState = {
        seqName: 'categories_id_seq',
        seqOwner: 'toolforge_migrator',
        parentCount: 1,
        parentSchema: 'public',
        parentTable: 'categories',
        parentRelkind: 'r',
        parentOwner: 'postgres', // Parent table failed to transfer to toolforge_migrator
        expectedTable: 'categories',
      }

      assert.throws(
        () => simulateTransfer(wrongParentOwnerState),
        /Migration 009 Part 6 failed: Parent table public\.categories of sequence categories_id_seq is owned by "postgres" \(expected: toolforge_migrator\)/
      )
      assert.throws(
        () => simulatePostflight(wrongParentOwnerState),
        /Migration 009 post-flight failed: Parent table public\.categories of sequence categories_id_seq is owned by "postgres" \(expected: toolforge_migrator\)/
      )
    })

    it('12.8 Simulation: Incorrect sequence owner fails closed in Part 6 and Part 9.3', () => {
      const unownedSeqState = {
        seqName: 'categories_id_seq',
        seqOwner: 'postgres', // Sequence remained postgres-owned after parent table transfer
        parentCount: 1,
        parentSchema: 'public',
        parentTable: 'categories',
        parentRelkind: 'r',
        parentOwner: 'toolforge_migrator',
        expectedTable: 'categories',
      }

      assert.throws(
        () => simulateTransfer(unownedSeqState),
        /Migration 009 Part 6 failed: Table-linked sequence public\.categories_id_seq remained owned by "postgres" after parent table transfer \(expected: toolforge_migrator\)/
      )
      assert.throws(
        () => simulatePostflight(unownedSeqState),
        /Migration 009 post-flight failed: Sequence public\.categories_id_seq is owned by "postgres" \(expected: toolforge_migrator\)/
      )
    })

    it('12.9 Simulation: Multiple dependency links (parent_count > 1) fails closed before any ownership changes', () => {
      const ambiguousState = {
        seqName: 'categories_id_seq',
        seqOwner: 'postgres',
        parentCount: 2,
        parentSchema: 'public',
        parentTable: 'categories',
        parentRelkind: 'r',
        parentOwner: 'postgres',
        expectedTable: 'categories',
      }

      assert.throws(
        () => simulatePreflight(ambiguousState),
        /Migration 009 pre-flight failed: Sequence public\.categories_id_seq has 2 unexpected pg_depend table links/
      )
      assert.throws(
        () => simulateTransfer(ambiguousState),
        /Migration 009 Part 6 failed: Sequence public\.categories_id_seq has 2 unexpected pg_depend table links/
      )
      assert.throws(
        () => simulatePostflight({ ...ambiguousState, seqOwner: 'toolforge_migrator' }),
        /Migration 009 post-flight failed: Sequence public\.categories_id_seq has 2 unexpected pg_depend table links/
      )
    })

    it('12.10 Simulation: Legitimate standalone sequence (parent_count = 0) is transferred in Part 6 and verified in Part 9.3', () => {
      const standaloneState = {
        seqName: 'categories_id_seq',
        seqOwner: 'postgres',
        parentCount: 0,
        parentSchema: null,
        parentTable: null,
        parentRelkind: null,
        parentOwner: null,
        expectedTable: 'categories',
      }

      // Preflight allows standalone sequence
      assert.equal(simulatePreflight(standaloneState), true)

      // Part 6 detects parent_count = 0 and issues ALTER SEQUENCE
      const transferResult = simulateTransfer(standaloneState)
      assert.equal(transferResult.action, 'ALTER_SEQUENCE_OWNER_TO')
      assert.equal(transferResult.owner, 'toolforge_migrator')
      standaloneState.seqOwner = 'toolforge_migrator'

      // Postflight validates unlinked sequence owned by toolforge_migrator without false failure
      assert.equal(simulatePostflight(standaloneState), true)
    })

    it('12.11 Simulation: Part 6 and Part 9.3 consistency across all 3 sequence targets', () => {
      const sequenceSpecs = [
        { seqName: 'categories_id_seq', expectedTable: 'categories' },
        { seqName: 'favorites_id_seq', expectedTable: 'favorites' },
        { seqName: 'user_credits_id_seq', expectedTable: 'user_credits' },
      ]

      for (const spec of sequenceSpecs) {
        // Case A: Table-linked sequence
        const linkedState = {
          seqName: spec.seqName,
          seqOwner: 'toolforge_migrator',
          parentCount: 1,
          parentSchema: 'public',
          parentTable: spec.expectedTable,
          parentRelkind: 'r',
          parentOwner: 'toolforge_migrator',
          expectedTable: spec.expectedTable,
        }
        const transferLinked = simulateTransfer(linkedState)
        assert.equal(transferLinked.action, 'VERIFIED_AUTO_TRANSFER')
        assert.equal(simulatePostflight(linkedState), true, `${spec.seqName} linked state accepted by Part 6 must pass Part 9.3`)

        // Case B: Partitioned table-linked sequence (relkind 'p')
        const partitionedState = {
          seqName: spec.seqName,
          seqOwner: 'toolforge_migrator',
          parentCount: 1,
          parentSchema: 'public',
          parentTable: spec.expectedTable,
          parentRelkind: 'p',
          parentOwner: 'toolforge_migrator',
          expectedTable: spec.expectedTable,
        }
        const transferPartitioned = simulateTransfer(partitionedState)
        assert.equal(transferPartitioned.action, 'VERIFIED_AUTO_TRANSFER')
        assert.equal(simulatePostflight(partitionedState), true, `${spec.seqName} partitioned state accepted by Part 6 must pass Part 9.3`)

        // Case C: Standalone unlinked sequence (parent_count = 0)
        const standaloneState = {
          seqName: spec.seqName,
          seqOwner: 'postgres',
          parentCount: 0,
          parentSchema: null,
          parentTable: null,
          parentRelkind: null,
          parentOwner: null,
          expectedTable: spec.expectedTable,
        }
        const transferStandalone = simulateTransfer(standaloneState)
        assert.equal(transferStandalone.action, 'ALTER_SEQUENCE_OWNER_TO')
        standaloneState.seqOwner = 'toolforge_migrator'
        assert.equal(simulatePostflight(standaloneState), true, `${spec.seqName} standalone state accepted by Part 6 must pass Part 9.3`)
      }
    })
  })

  describe('13. Milestone A, Batch 1: Schema Integrity, Seed Separation & Default Privileges', () => {
    // 13.1 Task M-A.1: Agent Run Refund Uniqueness (Migration 010)
    describe('13.1 Task M-A.1: Migration 010 Invariants (Agent Run Refund Uniqueness)', () => {
      const migration010 = MIGRATION_REGISTRY.find(m => m.name === '010_agent_run_refund_uniqueness.sql')

      it('13.1.1 Migration 010 file exists on disk and is non-empty', () => {
        assert.ok(migration010, 'Migration 010 must be registered in MIGRATION_REGISTRY')
        assert.ok(fs.existsSync(migration010.path), 'Migration 010 file must exist on disk')
        const stats = fs.statSync(migration010.path)
        assert.ok(stats.size > 0, 'Migration 010 must not be empty')
      })

      it('13.1.2 Migration 010 creates unique index idx_transactions_agent_run_refund on transactions(agent_run_id)', () => {
        const sql = fs.readFileSync(migration010.path, 'utf8')
        assert.match(
          sql,
          /CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_transactions_agent_run_refund\s+ON\s+transactions\s*\(\s*agent_run_id\s*\)/i,
          'Must create unique index with exact name idx_transactions_agent_run_refund on transactions(agent_run_id)'
        )
      })

      it('13.1.3 Migration 010 partial index condition strictly covers status = "refunded" and excludes NULL agent_run_id', () => {
        const sql = fs.readFileSync(migration010.path, 'utf8')
        assert.match(
          sql,
          /WHERE\s+status\s*=\s*'refunded'\s+AND\s+agent_run_id\s+IS\s+NOT\s+NULL/i,
          'Partial condition must enforce status = "refunded" AND agent_run_id IS NOT NULL'
        )
      })

      it('13.1.4 Migration 010 is ordered after Migration 009 in MIGRATION_REGISTRY', () => {
        const idx009 = MIGRATION_REGISTRY.findIndex(m => m.name === MIGRATION_009_NAME)
        const idx010 = MIGRATION_REGISTRY.findIndex(m => m.name === '010_agent_run_refund_uniqueness.sql')
        assert.ok(idx009 !== -1, 'Migration 009 must be registered')
        assert.ok(idx010 !== -1, 'Migration 010 must be registered')
        assert.ok(idx010 > idx009, 'Migration 010 must be registered after Migration 009')
        assert.equal(idx010, idx009 + 1, 'Migration 010 must immediately follow Migration 009')
      })

      it('13.1.5 Migration 010 execution role automatically resolves to toolforge_migrator', () => {
        const allowedRoles = getAllowedExecutionRoles(migration010, MIGRATION_REGISTRY)
        assert.deepEqual(allowedRoles, [MIGRATION_EXECUTION_ROLES.POST_009_MIGRATOR])
      })
    })

    // 13.2 Task M-A.2: Legacy Migration History Compatibility
    describe('13.2 Task M-A.2: Legacy Seed Migration History Compatibility', () => {
      it('13.2.1 LEGACY_COMPATIBILITY_ENTRIES contains 001_categories.sql with valid path', () => {
        assert.ok(Array.isArray(LEGACY_COMPATIBILITY_ENTRIES))
        const entry = LEGACY_COMPATIBILITY_ENTRIES.find(e => e.name === '001_categories.sql')
        assert.ok(entry, '001_categories.sql must be in LEGACY_COMPATIBILITY_ENTRIES')
        assert.ok(fs.existsSync(entry.path), 'Legacy entry path must exist on disk')
      })

      it('13.2.2 MIGRATION_REGISTRY contains schema migrations only (001_categories.sql removed)', () => {
        const foundSeed = MIGRATION_REGISTRY.find(m => m.name === '001_categories.sql')
        assert.strictEqual(foundSeed, undefined, '001_categories.sql must NOT be present in MIGRATION_REGISTRY')
      })

      it('13.2.3 Historical database containing 001_categories.sql passes history validation and checksum verification', () => {
        const legacyChecksum = computeMigrationChecksum(LEGACY_COMPATIBILITY_ENTRIES[0].path)
        const historicalRecords = [
          { name: '001_initial_schema.sql', checksum: computeMigrationChecksum(MIGRATION_REGISTRY[0].path) },
          { name: '001_categories.sql', checksum: legacyChecksum },
          { name: '002_indexes.sql', checksum: computeMigrationChecksum(MIGRATION_REGISTRY[1].path) },
        ]

        assert.equal(validateMigrationHistory({ migrations: MIGRATION_REGISTRY, appliedRecords: historicalRecords }), true)
        const audit = verifyAppliedMigrationChecksums({ migrations: MIGRATION_REGISTRY, appliedRecords: historicalRecords })
        assert.deepEqual(audit.verifiedMigrations, ['001_initial_schema.sql', '001_categories.sql', '002_indexes.sql'])
        assert.deepEqual(audit.unverifiedLegacyMigrations, [])
      })

      it('13.2.4 Historical database with NULL checksum on 001_categories.sql warns without failing verification', () => {
        const historicalRecords = [
          { name: '001_initial_schema.sql', checksum: computeMigrationChecksum(MIGRATION_REGISTRY[0].path) },
          { name: '001_categories.sql', checksum: null },
        ]

        const warnings = []
        const audit = verifyAppliedMigrationChecksums({
          migrations: MIGRATION_REGISTRY,
          appliedRecords: historicalRecords,
          logger: msg => warnings.push(msg),
        })

        assert.deepEqual(audit.verifiedMigrations, ['001_initial_schema.sql'])
        assert.deepEqual(audit.unverifiedLegacyMigrations, ['001_categories.sql'])
        assert.ok(warnings.some(w => w.includes('001_categories.sql') && w.includes('NULL')))
      })

      it('13.2.5 Historical database with tampered checksum on 001_categories.sql fails closed', () => {
        const corruptedRecords = [
          { name: '001_initial_schema.sql', checksum: computeMigrationChecksum(MIGRATION_REGISTRY[0].path) },
          { name: '001_categories.sql', checksum: 'bad_tampered_hash_1234567890abcdef' },
        ]

        assert.throws(
          () => verifyAppliedMigrationChecksums({ migrations: MIGRATION_REGISTRY, appliedRecords: corruptedRecords }),
          /\[INTEGRITY VIOLATION\] Checksum mismatch for applied migration "001_categories\.sql"/
        )
      })

      it('13.2.6 Unrecognized applied migration outside registry and legacy entries fails closed', () => {
        const rogueRecords = [
          { name: '001_initial_schema.sql', checksum: 'hash' },
          { name: '999_rogue_shadow.sql', checksum: 'hash' },
        ]

        assert.throws(
          () => validateMigrationHistory({ migrations: MIGRATION_REGISTRY, appliedRecords: rogueRecords }),
          /\[INTEGRITY VIOLATION\] Database history contains unrecognized migration "999_rogue_shadow\.sql"/
        )
      })

      it('13.2.7 Gap detection fails closed if legacy seed is recorded without preceding 001_initial_schema.sql', () => {
        const orphanedSeed = [
          { name: '001_categories.sql', checksum: 'dummy' },
        ]

        assert.throws(
          () => validateMigrationHistory({ migrations: MIGRATION_REGISTRY, appliedRecords: orphanedSeed }),
          /\[INTEGRITY VIOLATION\] Migration history gap detected: legacy entry "001_categories\.sql" recorded without preceding migration "001_initial_schema\.sql"/
        )
      })

      it('13.2.8 New database without 001_categories.sql never executes or records legacy seed entry', async () => {
        const client = new MockPgClient([], {
          currentUser: 'postgres',
        })

        // Run migrations on fresh database through 002_indexes.sql
        const subset = MIGRATION_REGISTRY.slice(0, 2)
        const result = await runMigrations({ client, migrations: subset, logger: () => {} })

        assert.deepEqual(result.applied, ['001_initial_schema.sql', '002_indexes.sql'])
        assert.ok(!client.appliedMigrations.has('001_categories.sql'), 'Seed must not be applied by migration runner')
      })
    })

    // 13.3 Task M-A.2: Dedicated Seed Runner (backend/scripts/seed.js)
    describe('13.3 Task M-A.2: Dedicated Seed Runner (backend/scripts/seed.js)', () => {
      it('13.3.1 SEED_REGISTRY contains 001_categories.sql and file exists on disk', () => {
        assert.ok(Array.isArray(SEED_REGISTRY))
        assert.equal(SEED_REGISTRY.length, 1)
        assert.equal(SEED_REGISTRY[0].name, '001_categories.sql')
        assert.ok(fs.existsSync(SEED_REGISTRY[0].path))
      })

      it('13.3.2 001_categories.sql contains idempotent ON CONFLICT (slug) DO NOTHING clause', () => {
        const sql = fs.readFileSync(SEED_REGISTRY[0].path, 'utf8')
        assert.match(sql, /ON\s+CONFLICT\s*\(\s*slug\s*\)\s*DO\s+NOTHING/i)
      })

      it('13.3.3 verifySeedSafety blocks primary project ref in all modes', () => {
        const primaryUrl = `postgresql://postgres:secret@db.${PRIMARY_PROJECT_REF}.supabase.co:5432/postgres`
        assert.throws(
          () => verifySeedSafety(primaryUrl, false),
          /\[SAFETY VIOLATION\] Database URL targets primary project ref/
        )
      })

      it('13.3.4 verifySeedSafety rejects non-staging URLs when staging mode is requested', () => {
        const localUrl = 'postgresql://postgres:secret@localhost:5432/postgres'
        assert.throws(
          () => verifySeedSafety(localUrl, true),
          /\[SAFETY VIOLATION\] Staging migration requested, but database host/
        )
      })

      it('13.3.5 runSeeds executes seed script inside BEGIN ... COMMIT and does NOT touch schema_migrations', async () => {
        const client = new MockPgClient([], {
          currentUser: 'postgres',
        })

        const logs = []
        const result = await runSeeds({ client, logger: msg => logs.push(msg) })

        assert.deepEqual(result.executed, ['001_categories.sql'])
        assert.ok(client.transactionLog.includes('BEGIN'))
        assert.ok(client.transactionLog.includes('COMMIT'))
        assert.equal(client.appliedMigrations.size, 0, 'Seed runner must NOT write to public.schema_migrations')
      })

      it('13.3.6 applySeed triggers ROLLBACK and propagates error on simulated failure', async () => {
        const client = new MockPgClient()
        client.failOnQuery = 'INSERT INTO categories'

        await assert.rejects(
          () => applySeed(client, SEED_REGISTRY[0]),
          /Simulated database error on: INSERT INTO categories/
        )

        assert.deepEqual(client.transactionLog, ['BEGIN', 'ROLLBACK'])
      })

      it('13.3.7 verifySeedExecutionIdentity succeeds when session_user and current_user match', async () => {
        const client = new MockPgClient([], {
          sessionUser: 'postgres',
          currentUser: 'postgres',
          currentDatabase: 'postgres',
        })
        const identity = await verifySeedExecutionIdentity(client, { isStaging: true })
        assert.deepEqual(identity, {
          currentUser: 'postgres',
          currentDatabase: 'postgres',
        })
      })

      it('13.3.8 verifySeedExecutionIdentity fails closed when session_user !== current_user', async () => {
        const client = new MockPgClient([], {
          sessionUser: 'postgres',
          currentUser: 'toolforge_migrator',
          currentDatabase: 'postgres',
        })
        await assert.rejects(
          () => verifySeedExecutionIdentity(client),
          /\[SAFETY VIOLATION\] Session identity divergence detected for seed execution: session_user "postgres" does not match current_user "toolforge_migrator"/
        )
      })

      it('13.3.9 verifySeedExecutionIdentity fails closed when session_user is missing', async () => {
        const client = new MockPgClient([], {
          sessionUser: null,
          currentUser: 'postgres',
          currentDatabase: 'postgres',
        })
        await assert.rejects(
          () => verifySeedExecutionIdentity(client),
          /\[SAFETY VIOLATION\] Unable to verify database session identity for seed execution\./
        )
      })

      it('13.3.10 verifySeedExecutionIdentity fails closed when current_user is missing', async () => {
        const client = new MockPgClient([], {
          sessionUser: 'postgres',
          currentUser: null,
          currentDatabase: 'postgres',
        })
        await assert.rejects(
          () => verifySeedExecutionIdentity(client),
          /\[SAFETY VIOLATION\] Unable to verify database session identity for seed execution\./
        )
      })

      it('13.3.11 verifySeedExecutionIdentity fails closed when current_database is missing', async () => {
        const client = new MockPgClient([], {
          sessionUser: 'postgres',
          currentUser: 'postgres',
          currentDatabase: null,
        })
        await assert.rejects(
          () => verifySeedExecutionIdentity(client),
          /\[SAFETY VIOLATION\] Unable to verify database session identity for seed execution\./
        )
      })

      it('13.3.12 verifySeedExecutionIdentity fails closed when staging database name is wrong', async () => {
        const client = new MockPgClient([], {
          sessionUser: 'postgres',
          currentUser: 'postgres',
          currentDatabase: 'wrong_db',
        })
        await assert.rejects(
          () => verifySeedExecutionIdentity(client, { isStaging: true, expectedDatabase: 'postgres' }),
          /\[SAFETY VIOLATION\] Staging seed execution expected database "postgres", but connected to "wrong_db"! Execution aborted\./
        )
      })
    })

    // 13.4 Task M-A.3: Migrator Default Privilege Hardening (Migration 011)
    describe('13.4 Task M-A.3: Migration 011 Invariants (toolforge_migrator Default Privileges)', () => {
      const migration011 = MIGRATION_REGISTRY.find(m => m.name === '011_toolforge_migrator_default_privileges.sql')

      it('13.4.1 Migration 011 file exists on disk and is non-empty', () => {
        assert.ok(migration011, 'Migration 011 must be registered in MIGRATION_REGISTRY')
        assert.ok(fs.existsSync(migration011.path), 'Migration 011 file must exist on disk')
        const stats = fs.statSync(migration011.path)
        assert.ok(stats.size > 0, 'Migration 011 must not be empty')
      })

      it('13.4.2 Migration 011 contains separate ALTER DEFAULT PRIVILEGES statement for TABLES', () => {
        const sql = fs.readFileSync(migration011.path, 'utf8')
        assert.match(
          sql,
          /ALTER\s+DEFAULT\s+PRIVILEGES\s+FOR\s+ROLE\s+toolforge_migrator\s+REVOKE\s+ALL\s+ON\s+TABLES\s+FROM\s+anon,\s*authenticated,\s*PUBLIC;/i,
          'Must revoke default table privileges'
        )
      })

      it('13.4.3 Migration 011 contains separate ALTER DEFAULT PRIVILEGES statement for SEQUENCES', () => {
        const sql = fs.readFileSync(migration011.path, 'utf8')
        assert.match(
          sql,
          /ALTER\s+DEFAULT\s+PRIVILEGES\s+FOR\s+ROLE\s+toolforge_migrator\s+REVOKE\s+ALL\s+ON\s+SEQUENCES\s+FROM\s+anon,\s*authenticated,\s*PUBLIC;/i,
          'Must revoke default sequence privileges'
        )
      })

      it('13.4.4 Migration 011 contains separate ALTER DEFAULT PRIVILEGES statement for ROUTINES', () => {
        const sql = fs.readFileSync(migration011.path, 'utf8')
        assert.match(
          sql,
          /ALTER\s+DEFAULT\s+PRIVILEGES\s+FOR\s+ROLE\s+toolforge_migrator\s+REVOKE\s+ALL\s+ON\s+ROUTINES\s+FROM\s+anon,\s*authenticated,\s*PUBLIC;/i,
          'Must revoke default routine privileges'
        )
      })

      it('13.4.5 Migration 011 does NOT combine object types with invalid comma syntax', () => {
        const sql = fs.readFileSync(migration011.path, 'utf8')
        assert.strictEqual(
          /ON\s+TABLES\s*,\s*SEQUENCES/i.test(sql),
          false,
          'Must not use invalid combined syntax ON TABLES, SEQUENCES'
        )
      })

      it('13.4.6 Migration 011 is ordered immediately after Migration 010 in MIGRATION_REGISTRY', () => {
        const idx010 = MIGRATION_REGISTRY.findIndex(m => m.name === '010_agent_run_refund_uniqueness.sql')
        const idx011 = MIGRATION_REGISTRY.findIndex(m => m.name === '011_toolforge_migrator_default_privileges.sql')
        assert.ok(idx010 !== -1, 'Migration 010 must be registered')
        assert.ok(idx011 !== -1, 'Migration 011 must be registered')
        assert.equal(idx011, idx010 + 1, 'Migration 011 must immediately follow Migration 010')
      })

      it('13.4.7 Migration 011 execution role automatically resolves to toolforge_migrator', () => {
        const allowedRoles = getAllowedExecutionRoles(migration011, MIGRATION_REGISTRY)
        assert.deepEqual(allowedRoles, [MIGRATION_EXECUTION_ROLES.POST_009_MIGRATOR])
      })
    })
  })
})
