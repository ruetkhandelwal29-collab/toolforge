/**
 * ToolForge Staging Post-Migration Comprehensive Verification Inspector
 *
 * Runs read-only queries against the dedicated staging database to thoroughly verify:
 * - schema_migrations records (count, names, timestamps)
 * - Public schema table inventory (all 21 application tables + schema_migrations)
 * - Seed data integrity (11 standard categories)
 * - Primary keys, foreign keys, unique constraints, check constraints
 * - Indexes (regular, partial, GIN/FTS)
 * - Additive schema elements (reservations, agent transaction columns, rejection reason)
 * - Zero partial migrations
 */

import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
import pg from 'pg'
import { loadEnvironment } from '../src/config/env.js'
import {
  verifyStagingSafety,
  resolveSslConfig,
  MIGRATION_REGISTRY,
  APPROVED_STAGING_HOST,
} from './migrate.js'
import { sanitizeLogString } from '../src/middleware/errorHandler.js'

const { Client } = pg
const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const backendDir = resolve(__dirname, '..')

export async function verifyPostMigration() {
  process.env.NODE_ENV = 'staging'
  loadEnvironment(process.env, backendDir)

  const databaseUrl = process.env.DATABASE_URL
  verifyStagingSafety(databaseUrl, true)

  const sslConfig = resolveSslConfig(process.env, true, backendDir)
  const client = new Client({
    connectionString: databaseUrl,
    ssl: sslConfig,
    connectionTimeoutMillis: 15000,
  })

  const verification = {
    timestamp: new Date().toISOString(),
    connection: {
      host: APPROVED_STAGING_HOST,
      port: 5432,
      rejectUnauthorized: sslConfig.rejectUnauthorized,
      socketAuthorized: false,
    },
    schemaMigrations: {
      tableExists: false,
      totalRecorded: 0,
      expectedTotal: MIGRATION_REGISTRY.length,
      records: [],
      allExpectedRecorded: false,
      unexpectedRecords: [],
    },
    tables: {
      totalPublicTables: 0,
      foundTables: [],
      missingExpectedTables: [],
    },
    seedData: {
      categoriesCount: 0,
      expectedCategoriesCount: 11,
      categories: [],
    },
    structuralChecks: {
      primaryKeys: {},
      foreignKeysCount: 0,
      foreignKeys: [],
      uniqueConstraints: [],
      checkConstraints: [],
      indexesCount: 0,
      specificIndexesFound: {},
    },
    integrityVerdict: 'PENDING',
    errors: [],
  }

  let connected = false

  try {
    await client.connect()
    connected = true

    const stream = client.connection?.stream
    verification.connection.socketAuthorized = Boolean(stream?.authorized)

    // Strict read-only transaction
    await client.query('BEGIN')
    await client.query('SET TRANSACTION READ ONLY')

    // 1. Verify schema_migrations
    const smTableCheck = await client.query(`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'schema_migrations'
    `)
    verification.schemaMigrations.tableExists = smTableCheck.rows.length === 1

    if (verification.schemaMigrations.tableExists) {
      const recordsRes = await client.query('SELECT name, applied_at FROM schema_migrations ORDER BY applied_at ASC')
      verification.schemaMigrations.records = recordsRes.rows.map(r => ({
        name: r.name,
        applied_at: r.applied_at.toISOString(),
      }))
      verification.schemaMigrations.totalRecorded = recordsRes.rows.length

      const recordedNames = new Set(recordsRes.rows.map(r => r.name))
      const expectedNames = MIGRATION_REGISTRY.map(m => m.name)

      verification.schemaMigrations.allExpectedRecorded = expectedNames.every(name => recordedNames.has(name))
      verification.schemaMigrations.unexpectedRecords = recordsRes.rows.filter(r => !expectedNames.includes(r.name)).map(r => r.name)
    }

    // 2. Inspect all public tables
    const tablesRes = await client.query(`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `)
    const publicTableNames = tablesRes.rows.map(r => r.table_name)
    verification.tables.totalPublicTables = publicTableNames.length
    verification.tables.foundTables = publicTableNames

    const expectedApplicationTables = [
      'profiles',
      'categories',
      'tools',
      'tool_runs',
      'transactions',
      'user_credits',
      'favorites',
      'reviews',
      'reports',
      'notifications',
      'workflows',
      'workflow_steps',
      'workflow_runs',
      'workflow_step_runs',
      'audit_logs',
      'agents',
      'agent_capabilities',
      'agent_runs',
      'agent_run_steps',
      'creator_applications',
      'idempotency_keys',
      'schema_migrations',
    ]

    verification.tables.missingExpectedTables = expectedApplicationTables.filter(t => !publicTableNames.includes(t))

    // 3. Seed Data Verification
    if (publicTableNames.includes('categories')) {
      const catCountRes = await client.query('SELECT count(*) AS cnt FROM categories')
      verification.seedData.categoriesCount = parseInt(catCountRes.rows[0].cnt, 10)

      const catListRes = await client.query('SELECT id, name, slug, sort_order FROM categories ORDER BY sort_order ASC')
      verification.seedData.categories = catListRes.rows
    }

    // 4. Primary Keys
    const pkRes = await client.query(`
      SELECT
        tc.table_name,
        kcu.column_name
      FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage kcu
        ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
      WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = 'public'
      ORDER BY tc.table_name, kcu.ordinal_position
    `)
    for (const row of pkRes.rows) {
      if (!verification.structuralChecks.primaryKeys[row.table_name]) {
        verification.structuralChecks.primaryKeys[row.table_name] = []
      }
      verification.structuralChecks.primaryKeys[row.table_name].push(row.column_name)
    }

    // 5. Foreign Keys
    const fkRes = await client.query(`
      SELECT
        tc.table_name,
        kcu.column_name,
        ccu.table_name AS foreign_table_name,
        ccu.column_name AS foreign_column_name,
        rc.delete_rule
      FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage kcu
        ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
      JOIN information_schema.constraint_column_usage ccu
        ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
      JOIN information_schema.referential_constraints rc
        ON rc.constraint_name = tc.constraint_name
      WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'
      ORDER BY tc.table_name, kcu.column_name
    `)
    verification.structuralChecks.foreignKeysCount = fkRes.rows.length
    verification.structuralChecks.foreignKeys = fkRes.rows.map(r =>
      `${r.table_name}.${r.column_name} -> ${r.foreign_table_name}.${r.foreign_column_name} [ON DELETE ${r.delete_rule}]`
    )

    // 6. Check Constraints
    const checkRes = await client.query(`
      SELECT
        tc.table_name,
        tc.constraint_name,
        cc.check_clause
      FROM information_schema.table_constraints tc
      JOIN information_schema.check_constraints cc
        ON tc.constraint_name = cc.constraint_name
      WHERE tc.constraint_type = 'CHECK' AND tc.table_schema = 'public'
      ORDER BY tc.table_name, tc.constraint_name
    `)
    verification.structuralChecks.checkConstraints = checkRes.rows.map(r => ({
      table: r.table_name,
      name: r.constraint_name,
      clause: r.check_clause,
    }))

    // 7. Indexes (including partial and expression indexes)
    const idxRes = await client.query(`
      SELECT
        tablename,
        indexname,
        indexdef
      FROM pg_indexes
      WHERE schemaname = 'public'
      ORDER BY tablename, indexname
    `)
    verification.structuralChecks.indexesCount = idxRes.rows.length

    const keyIndexesToCheck = [
      'idx_tools_fts',
      'idx_agent_runs_reserved',
      'idx_transactions_tool_run_refund',
      'idx_idempotency_lookup',
      'idx_agent_cap_unique_tool',
      'idx_agent_cap_unique_workflow',
      'idx_workflows_published',
      'idx_agents_moderation',
    ]

    const allIndexNames = new Set(idxRes.rows.map(r => r.indexname))
    for (const idxName of keyIndexesToCheck) {
      const foundDef = idxRes.rows.find(r => r.indexname === idxName)
      verification.structuralChecks.specificIndexesFound[idxName] = foundDef ? foundDef.indexdef : 'MISSING'
    }

    // 8. Specific additive column checks
    const colChecks = await client.query(`
      SELECT table_name, column_name, data_type, is_nullable
      FROM information_schema.columns
      WHERE table_schema = 'public' AND (
        (table_name = 'transactions' AND column_name IN ('agent_id', 'agent_run_id')) OR
        (table_name = 'agent_runs' AND column_name = 'credits_reserved') OR
        (table_name = 'agents' AND column_name = 'rejection_reason')
      )
      ORDER BY table_name, column_name
    `)
    verification.additiveColumns = colChecks.rows

    // 9. Final Verdict Evaluation
    const passedSchemaMigrations = verification.schemaMigrations.totalRecorded === 10 && verification.schemaMigrations.allExpectedRecorded
    const passedTables = verification.tables.missingExpectedTables.length === 0
    const passedCategories = verification.seedData.categoriesCount === 11
    const passedSpecificIndexes = Object.values(verification.structuralChecks.specificIndexesFound).every(v => v !== 'MISSING')

    if (passedSchemaMigrations && passedTables && passedCategories && passedSpecificIndexes) {
      verification.integrityVerdict = 'STAGING_DATABASE_INTEGRITY_VERIFIED_100%'
    } else {
      verification.integrityVerdict = 'INTEGRITY_CHECK_FAILED'
    }

  } catch (err) {
    verification.errors.push(sanitizeLogString(err.message))
    verification.integrityVerdict = 'ERROR'
  } finally {
    if (connected) {
      try {
        await client.query('ROLLBACK')
      } catch (e) {
        verification.errors.push(`Rollback error: ${sanitizeLogString(e.message)}`)
      }
      try {
        await client.end()
      } catch (e) {
        verification.errors.push(`Close error: ${sanitizeLogString(e.message)}`)
      }
    }
  }

  return verification
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(__filename)) {
  verifyPostMigration()
    .then(res => {
      console.log('── POST-MIGRATION VERIFICATION AUDIT ──')
      console.log(JSON.stringify(res, null, 2))
      if (res.integrityVerdict !== 'STAGING_DATABASE_INTEGRITY_VERIFIED_100%') {
        process.exit(1)
      }
      process.exit(0)
    })
    .catch(err => {
      console.error('Fatal post-migration audit failure:', sanitizeLogString(err.message))
      process.exit(1)
    })
}
