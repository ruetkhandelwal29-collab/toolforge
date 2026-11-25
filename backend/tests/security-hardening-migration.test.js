/**
 * Phase 18 — Task 2N: Database Security Hardening Migration Invariant Tests
 *
 * Verifies:
 * 1. Complete RLS coverage across all 22 public tables.
 * 2. Zero permissive RLS policies introduced (default-deny architecture).
 * 3. Absence of FORCE ROW LEVEL SECURITY (allowing Express backend as postgres to query directly).
 * 4. Comprehensive revocation of public schema table, sequence, and routine privileges from anon, authenticated, and PUBLIC.
 * 5. Preservation of postgres role and service_role permissions.
 * 6. Default privilege restrictions for future tables, sequences, and routines created by role postgres (Global + Schema).
 * 7. Transactional boundaries (BEGIN ... COMMIT) and rollback safety.
 * 8. Safe retry / idempotency behavior in migration runner.
 * 9. Registry order and schema_migrations tracking compatibility.
 * 10. PostgREST cache reload notification (NOTIFY pgrst, 'reload schema';).
 * 11. Option B Routine Security Linter across all migrations in backend/migrations.
 *
 * SAFETY: In-memory simulation with zero database connections.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import {
  MIGRATION_REGISTRY,
  applyMigration,
  runMigrations,
} from '../scripts/migrate.js'
import {
  lintRoutineSecurity,
  lintMigrationsDirectory,
} from '../src/utils/routineLinter.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const backendDir = path.resolve(__dirname, '..')
const migrationsDir = path.join(backendDir, 'migrations')
const migration008Path = path.join(migrationsDir, '008_enable_rls_and_revoke_public_api.sql')

/**
 * Mock PostgreSQL Client for transaction and tracking simulation
 */
class MockPgClient {
  constructor(initialApplied = [], options = {}) {
    this.queries = []
    this.inTransaction = false
    this.appliedMigrations = new Set(initialApplied)
    this.appliedChecksums = new Map()
    this.failOnQuery = null
    this.transactionLog = []
    this.currentUser = options.currentUser ?? 'postgres'
    this.sessionUser = options.sessionUser ?? this.currentUser
    this.currentDatabase = options.currentDatabase ?? 'postgres'
    this.searchPath = options.searchPath ?? '"$user", public'
    this.effectiveSchemas = options.effectiveSchemas ?? ['public']
    this.fullSchemas = options.fullSchemas ?? ['pg_catalog', 'public']
    this.schemaMigrationsExists = options.schemaMigrationsExists ?? false
    this.hasChecksumColumn = options.hasChecksumColumn ?? this.schemaMigrationsExists
  }

  async query(sql, params) {
    const trimmed = sql.trim()
    this.queries.push({ sql: trimmed, params })

    if (this.failOnQuery && trimmed.includes(this.failOnQuery)) {
      throw new Error(`Simulated database failure on query: ${this.failOnQuery}`)
    }

    if (trimmed.includes('pg_catalog.pg_try_advisory_lock')) {
      return { rows: [{ acquired: true }] }
    }

    if (trimmed.includes('pg_catalog.pg_advisory_unlock')) {
      return { rows: [{ unlocked: true }] }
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

    if (trimmed === 'ROLLBACK') {
      this.inTransaction = false
      this.transactionLog.push('ROLLBACK')
      return { rows: [] }
    }

    if (trimmed.startsWith('CREATE TABLE IF NOT EXISTS public.schema_migrations')) {
      this.schemaMigrationsExists = true
      this.hasChecksumColumn = true
      return { rows: [] }
    }

    if (trimmed.includes('ALTER TABLE public.schema_migrations')) {
      this.hasChecksumColumn = true
      return { rows: [] }
    }

    if (trimmed.includes('FROM public.schema_migrations')) {
      return {
        rows: Array.from(this.appliedMigrations).map(name => ({
          name,
          applied_at: new Date('2026-01-01T00:00:00Z'),
          checksum: this.appliedChecksums.get(name) ?? null,
        })),
      }
    }

    if (trimmed.startsWith('INSERT INTO public.schema_migrations')) {
      if (params && params[0]) {
        this.appliedMigrations.add(params[0])
        if (params[1]) {
          this.appliedChecksums.set(params[0], params[1])
        }
      }
      return { rowCount: 1, rows: [] }
    }

    return { rowCount: 0, rows: [] }
  }
}

describe('Phase 18 — Task 2N: Database Security Hardening Migration Suite', () => {
  const sql = fs.readFileSync(migration008Path, 'utf8')

  const EXPECTED_22_TABLES = [
    'agent_capabilities',
    'agent_run_steps',
    'agent_runs',
    'agents',
    'audit_logs',
    'categories',
    'creator_applications',
    'favorites',
    'idempotency_keys',
    'notifications',
    'profiles',
    'reports',
    'reviews',
    'schema_migrations',
    'tool_runs',
    'tools',
    'transactions',
    'user_credits',
    'workflow_runs',
    'workflow_step_runs',
    'workflow_steps',
    'workflows',
  ]

  describe('1. Table Coverage & RLS Enablement', () => {
    it('1.1 Migration file 008 exists on disk and is non-empty', () => {
      assert.ok(fs.existsSync(migration008Path), 'Migration 008 must exist')
      assert.ok(sql.length > 500, 'Migration 008 must be non-empty')
    })

    it('1.2 Exactly covers all 22 application tables with ENABLE ROW LEVEL SECURITY', () => {
      for (const table of EXPECTED_22_TABLES) {
        const regex = new RegExp(`ALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?${table}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY;`, 'i')
        assert.ok(regex.test(sql), `Migration 008 must enable RLS on '${table}'`)
      }
    })

    it('1.3 Does NOT omit any table from the 22 public tables catalog', () => {
      const enableMatches = sql.match(/ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(\w+)\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/gi) || []
      const matchedTables = enableMatches.map(m => {
        const parts = m.split(/\s+/)
        const ifExists = m.toLowerCase().includes('if exists')
        return ifExists ? parts[4].toLowerCase() : parts[2].toLowerCase()
      })

      assert.equal(matchedTables.length, 22, 'Must enable RLS on exactly 22 tables')
      assert.deepEqual(matchedTables.sort(), [...EXPECTED_22_TABLES].sort())
    })

    it('1.4 Uses safe, repeatable ALTER TABLE IF EXISTS syntax for all tables', () => {
      const normalizedSql = sql.replace(/\s+/g, ' ')
      for (const table of EXPECTED_22_TABLES) {
        const pattern = `ALTER TABLE IF EXISTS ${table} ENABLE ROW LEVEL SECURITY;`
        assert.ok(
          normalizedSql.includes(pattern),
          `Migration 008 must use safe 'ALTER TABLE IF EXISTS ${table} ENABLE ROW LEVEL SECURITY;'`
        )
      }
    })
  })

  describe('2. Policy Inventory & Architectural Boundaries', () => {
    it('2.1 Introduces ZERO permissive or custom RLS policies (enforces default-deny)', () => {
      const policyRegex = /CREATE\s+POLICY/i
      assert.ok(!policyRegex.test(sql), 'Migration 008 must NOT introduce CREATE POLICY statements')
    })

    it('2.2 Does NOT enable FORCE ROW LEVEL SECURITY (preserves table owner bypass for Express backend)', () => {
      const executableSql = sql.replace(/--.*$/gm, '')
      const forceRegex = /FORCE\s+ROW\s+LEVEL\s+SECURITY/i
      assert.ok(
        !forceRegex.test(executableSql),
        'Migration 008 must NOT use FORCE ROW LEVEL SECURITY to allow backend postgres role access'
      )
    })
  })

  describe('3. Privilege Revocation & Grant Restrictions', () => {
    it('3.1 Revokes ALL privileges on all tables in schema public from anon, authenticated, AND PUBLIC', () => {
      const regex = /REVOKE\s+ALL\s+ON\s+ALL\s+TABLES\s+IN\s+SCHEMA\s+public\s+FROM\s+anon,\s*authenticated,\s*PUBLIC;/i
      assert.ok(regex.test(sql), 'Must revoke all table privileges in schema public from anon, authenticated, and PUBLIC')
    })

    it('3.2 Revokes ALL privileges on all sequences in schema public from anon, authenticated, AND PUBLIC', () => {
      const regex = /REVOKE\s+ALL\s+ON\s+ALL\s+SEQUENCES\s+IN\s+SCHEMA\s+public\s+FROM\s+anon,\s*authenticated,\s*PUBLIC;/i
      assert.ok(regex.test(sql), 'Must revoke all sequence privileges in schema public from anon, authenticated, and PUBLIC')
    })

    it('3.3 Revokes ALL privileges on all routines in schema public from anon, authenticated, AND PUBLIC', () => {
      const regex = /REVOKE\s+ALL\s+ON\s+ALL\s+ROUTINES\s+IN\s+SCHEMA\s+public\s+FROM\s+anon,\s*authenticated,\s*PUBLIC;/i
      assert.ok(regex.test(sql), 'Must revoke all routine privileges in schema public from anon, authenticated, and PUBLIC')
    })

    it('3.4 Preserves permissions for postgres and service_role (never revokes them)', () => {
      assert.ok(!/REVOKE.*FROM.*postgres/i.test(sql), 'Must NEVER revoke permissions from postgres role')
      assert.ok(!/REVOKE.*FROM.*service_role/i.test(sql), 'Must NEVER revoke permissions from service_role')
    })

    it('3.5 Does NOT touch or revoke unrelated schemas (e.g., auth, storage, vault, extensions)', () => {
      assert.ok(!/SCHEMA\s+auth/i.test(sql), 'Must NOT touch auth schema')
      assert.ok(!/SCHEMA\s+storage/i.test(sql), 'Must NOT touch storage schema')
      assert.ok(!/SCHEMA\s+vault/i.test(sql), 'Must NOT touch vault schema')
      assert.ok(!/SCHEMA\s+extensions/i.test(sql), 'Must NOT touch extensions schema')
    })
  })

  describe('4. Default Privileges Hardening (Global + Schema Scopes)', () => {
    it('4.1 Revokes global default privileges on TABLES for role postgres from anon, authenticated, and PUBLIC', () => {
      const regex = /ALTER\s+DEFAULT\s+PRIVILEGES\s+FOR\s+ROLE\s+postgres\s+REVOKE\s+ALL\s+ON\s+TABLES\s+FROM\s+anon,\s*authenticated,\s*PUBLIC;/i
      assert.ok(regex.test(sql), 'Must alter global default privileges on tables for role postgres')
    })

    it('4.2 Revokes global default privileges on SEQUENCES for role postgres from anon, authenticated, and PUBLIC', () => {
      const regex = /ALTER\s+DEFAULT\s+PRIVILEGES\s+FOR\s+ROLE\s+postgres\s+REVOKE\s+ALL\s+ON\s+SEQUENCES\s+FROM\s+anon,\s*authenticated,\s*PUBLIC;/i
      assert.ok(regex.test(sql), 'Must alter global default privileges on sequences for role postgres')
    })

    it('4.3 Revokes global default privileges on ROUTINES for role postgres from anon and authenticated', () => {
      const regex = /ALTER\s+DEFAULT\s+PRIVILEGES\s+FOR\s+ROLE\s+postgres\s+REVOKE\s+ALL\s+ON\s+ROUTINES\s+FROM\s+anon,\s*authenticated;/i
      assert.ok(regex.test(sql), 'Must alter global default privileges on routines for role postgres')
    })

    it('4.4 Restricts schema-specific default privileges on TABLES for role postgres in schema public', () => {
      const regex = /ALTER\s+DEFAULT\s+PRIVILEGES\s+FOR\s+ROLE\s+postgres\s+IN\s+SCHEMA\s+public\s+REVOKE\s+ALL\s+ON\s+TABLES\s+FROM\s+anon,\s*authenticated,\s*PUBLIC;/i
      assert.ok(regex.test(sql), 'Must alter default privileges on tables in schema public for role postgres')
    })

    it('4.5 Restricts schema-specific default privileges on SEQUENCES for role postgres in schema public', () => {
      const regex = /ALTER\s+DEFAULT\s+PRIVILEGES\s+FOR\s+ROLE\s+postgres\s+IN\s+SCHEMA\s+public\s+REVOKE\s+ALL\s+ON\s+SEQUENCES\s+FROM\s+anon,\s*authenticated,\s*PUBLIC;/i
      assert.ok(regex.test(sql), 'Must alter default privileges on sequences in schema public for role postgres')
    })

    it('4.6 Signals PostgREST cache reload with NOTIFY pgrst, \'reload schema\';', () => {
      const regex = /NOTIFY\s+pgrst,\s*'reload\s+schema';/i
      assert.ok(regex.test(sql), 'Migration 008 must include NOTIFY pgrst, \'reload schema\';')
    })
  })

  describe('5. Transaction Boundaries & Safe Retry / Idempotency', () => {
    const migration008 = {
      name: '008_enable_rls_and_revoke_public_api.sql',
      path: migration008Path,
    }

    it('5.1 applyMigration wraps migration 008 inside BEGIN ... COMMIT and records it', async () => {
      const client = new MockPgClient()
      await applyMigration(client, migration008)

      assert.deepEqual(client.transactionLog, ['BEGIN', 'COMMIT'])
      assert.ok(client.appliedMigrations.has('008_enable_rls_and_revoke_public_api.sql'))

      const insertQuery = client.queries.find(q => q.sql.includes('INSERT INTO public.schema_migrations'))
      assert.ok(insertQuery, 'Must record migration into public.schema_migrations table')
      assert.equal(insertQuery.params[0], '008_enable_rls_and_revoke_public_api.sql')
    })

    it('5.2 Simulated SQL failure in migration 008 triggers ROLLBACK and leaves tracking untouched', async () => {
      const client = new MockPgClient()
      client.failOnQuery = 'agent_capabilities'

      await assert.rejects(
        async () => {
          await applyMigration(client, migration008)
        },
        /Simulated database failure on query: agent_capabilities/
      )

      assert.deepEqual(client.transactionLog, ['BEGIN', 'ROLLBACK'])
      assert.ok(!client.appliedMigrations.has('008_enable_rls_and_revoke_public_api.sql'))
    })

    it('5.3 runMigrations safely skips migration 008 when already recorded (repeatable)', async () => {
      const client = new MockPgClient(MIGRATION_REGISTRY.map(m => m.name))
      const result = await runMigrations({ client, logger: () => {} })

      assert.equal(result.applied.length, 0, 'Must apply 0 migrations when already applied')
      assert.equal(result.skipped.length, MIGRATION_REGISTRY.length, `Must skip all ${MIGRATION_REGISTRY.length} registered migrations`)
      assert.ok(result.skipped.includes('008_enable_rls_and_revoke_public_api.sql'))
    })

    it('5.4 runMigrations applies migration 008 when it is the only pending migration', async () => {
      const idx008 = MIGRATION_REGISTRY.findIndex(m => m.name === '008_enable_rls_and_revoke_public_api.sql')
      const registryThrough008 = MIGRATION_REGISTRY.slice(0, idx008 + 1)
      const appliedBefore008 = MIGRATION_REGISTRY.slice(0, idx008).map(m => m.name)
      const client = new MockPgClient(appliedBefore008)

      const result = await runMigrations({ client, migrations: registryThrough008, logger: () => {} })

      assert.equal(result.applied.length, 1, 'Must apply exactly 1 pending migration')
      assert.equal(result.applied[0], '008_enable_rls_and_revoke_public_api.sql')
      assert.equal(result.skipped.length, idx008, `Must skip the prior ${idx008} migrations`)
      assert.ok(client.appliedMigrations.has('008_enable_rls_and_revoke_public_api.sql'))
    })
  })

  describe('6. Migration Registry Invariants', () => {
    it('6.1 MIGRATION_REGISTRY contains exactly 13 schema migrations', () => {
      assert.equal(MIGRATION_REGISTRY.length, 13)
    })

    it('6.2 Migration 008 follows 007 and precedes terminal bootstrap Migration 009', () => {
      const idx007 = MIGRATION_REGISTRY.findIndex(m => m.name === '007_refund_uniqueness.sql')
      const idx008 = MIGRATION_REGISTRY.findIndex(m => m.name === '008_enable_rls_and_revoke_public_api.sql')
      const idx009 = MIGRATION_REGISTRY.findIndex(m => m.name === '009_bootstrap_roles_and_transfer_ownership.sql')
      assert.ok(idx008 !== -1, '008 must exist')
      assert.equal(idx008, idx007 + 1, '008 must immediately follow 007')
      assert.equal(idx009, idx008 + 1, '009 must immediately follow 008')
      assert.ok(MIGRATION_REGISTRY[idx008].description.includes('RLS'))
      assert.equal(MIGRATION_REGISTRY[idx009].expectedRole, 'postgres')
    })

    it('6.3 Migration 008 follows refund uniqueness (007)', () => {
      const idx007 = MIGRATION_REGISTRY.findIndex(m => m.name === '007_refund_uniqueness.sql')
      const idx008 = MIGRATION_REGISTRY.findIndex(m => m.name === '008_enable_rls_and_revoke_public_api.sql')
      assert.ok(idx007 !== -1, '007 must exist')
      assert.ok(idx008 !== -1, '008 must exist')
      assert.equal(idx008, idx007 + 1, '008 must immediately follow 007')
    })
  })

  describe('7. Option B Routine Security Linter (Future Routine Policy Invariant)', () => {
    it('7.1 Confirms existing migrations (001-008) introduce zero unshielded functions in schema public', () => {
      const res = lintMigrationsDirectory(migrationsDir)
      assert.equal(res.valid, true, `All migrations must be compliant: ${res.errors.join('; ')}`)
      const publicRoutines = res.routines.filter(r => r.schema === 'public')
      assert.equal(publicRoutines.length, 0, 'Must have zero unshielded public routines in existing migrations')
    })

    it('7.2 Static Linter: Enforces that any routine in schema public must have explicit REVOKE FROM PUBLIC, anon, authenticated', () => {
      const compliantSql = `
        CREATE OR REPLACE FUNCTION public.calculate_metric(x int) RETURNS int LANGUAGE sql AS $$ SELECT x * 2; $$;
        REVOKE ALL ON FUNCTION public.calculate_metric(int) FROM PUBLIC, anon, authenticated;
      `
      const nonCompliantSql = `
        CREATE OR REPLACE FUNCTION public.vulnerable_func() RETURNS text LANGUAGE sql AS $$ SELECT 'leak'; $$;
      `

      assert.equal(lintRoutineSecurity(compliantSql).valid, true, 'Compliant function must pass linter')
      assert.equal(lintRoutineSecurity(nonCompliantSql).valid, false, 'Non-compliant function must fail linter')
    })
  })
})
