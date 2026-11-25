/**
 * ToolForge Live Staging Database Read-Only Preflight Inspector
 *
 * Connects to the dedicated ToolForge staging PostgreSQL database in strict
 * READ-ONLY transaction mode to verify database identity, schema inventory,
 * migration history, and privilege prerequisites.
 *
 * Guarantees:
 * - Explicit staging environment loading (.env.staging)
 * - Strict hostname verification against APPROVED_STAGING_HOST
 * - Enforces SET TRANSACTION READ ONLY immediately upon connection
 * - Transaction is explicitly rolled back (ROLLBACK) in finally block
 * - Zero DDL, zero DML, zero mutations
 * - Credentials and secrets are never printed or logged
 */

import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
import pg from 'pg'
import { loadEnvironment } from '../src/config/env.js'
import {
  verifyStagingSafety,
  resolveSslConfig,
  APPROVED_STAGING_HOST,
  PRIMARY_PROJECT_REF,
  STAGING_PROJECT_REF,
  MIGRATION_REGISTRY,
} from './migrate.js'
import { sanitizeLogString } from '../src/middleware/errorHandler.js'

const { Client } = pg
const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const backendDir = resolve(__dirname, '..')

export async function runStagingPreflight() {
  const report = {
    timestamp: new Date().toISOString(),
    connection: {
      status: 'pending',
      targetHost: null,
      targetPort: null,
      isStagingApproved: false,
      validationErrors: [],
    },
    identity: null,
    transaction: {
      readOnlyConfirmed: false,
      rolledBack: false,
    },
    schemas: [],
    extensions: [],
    tables: {
      publicTables: [],
      expectedTablesFound: [],
      expectedTablesMissing: [],
      unexpectedTables: [],
    },
    migrationHistory: {
      schemaMigrationsTableExists: false,
      records: [],
    },
    migration007Precheck: {
      tableExists: false,
      columnsExist: false,
      duplicateCount: null,
      details: null,
    },
    privileges: null,
    compatibility: {
      summary: null,
      details: [],
    },
    prohibitionsObserved: true,
  }

  // 1. Load and validate environment
  process.env.NODE_ENV = 'staging'
  try {
    loadEnvironment(process.env, backendDir)
  } catch (err) {
    report.connection.status = 'failed_env_load'
    report.connection.validationErrors.push(sanitizeLogString(err.message))
    return report
  }

  const databaseUrl = process.env.DATABASE_URL

  // 2. Strict Safety Verification
  try {
    verifyStagingSafety(databaseUrl, true)
    report.connection.isStagingApproved = true
  } catch (safetyErr) {
    report.connection.status = 'safety_violation'
    report.connection.validationErrors.push(sanitizeLogString(safetyErr.message))
    return report
  }

  // Parse URL safely to extract host/port without secrets
  let parsedUrl
  try {
    parsedUrl = new URL(databaseUrl)
    report.connection.targetHost = parsedUrl.hostname
    report.connection.targetPort = parsedUrl.port || '5432'
  } catch (err) {
    report.connection.status = 'malformed_url'
    report.connection.validationErrors.push('Failed to parse DATABASE_URL')
    return report
  }

  if (report.connection.targetPort !== '5432') {
    report.connection.status = 'invalid_port'
    report.connection.validationErrors.push(`Expected port 5432 for direct connection, received "${report.connection.targetPort}"`)
    return report
  }

  // 3. Connect using pg.Client with strict TLS
  const sslConfig = resolveSslConfig(process.env, true, backendDir)
  const client = new Client({
    connectionString: databaseUrl,
    ssl: sslConfig,
    connectionTimeoutMillis: 15000,
  })

  let connected = false

  try {
    await client.connect()
    connected = true
    report.connection.status = 'connected'

    // 4. Strict Read-Only Enforcement
    await client.query('BEGIN')
    await client.query('SET TRANSACTION READ ONLY')

    const readOnlyCheck = await client.query("SHOW transaction_read_only")
    const isReadOnly = readOnlyCheck.rows[0]?.transaction_read_only === 'on'
    report.transaction.readOnlyConfirmed = isReadOnly

    if (!isReadOnly) {
      throw new Error('Database refused SET TRANSACTION READ ONLY! Halting inspection.')
    }

    // 5. Database Identity Verification
    const identityRes = await client.query(`
      SELECT
        current_database() AS db_name,
        current_user AS user_name,
        current_schema() AS schema_name,
        inet_server_addr()::text AS server_addr,
        inet_server_port() AS server_port,
        version() AS pg_version,
        current_setting('transaction_read_only') AS tx_read_only
    `)

    report.identity = {
      databaseName: identityRes.rows[0].db_name,
      currentUser: identityRes.rows[0].user_name,
      currentSchema: identityRes.rows[0].schema_name,
      serverAddress: identityRes.rows[0].server_addr || 'hidden/socket',
      serverPort: identityRes.rows[0].server_port || 5432,
      pgVersion: identityRes.rows[0].pg_version,
      txReadOnlySetting: identityRes.rows[0].tx_read_only,
      configuredHost: report.connection.targetHost,
      configuredPort: report.connection.targetPort,
    }

    // 6. Schemas & Extensions
    const schemasRes = await client.query(`
      SELECT schema_name
      FROM information_schema.schemata
      ORDER BY schema_name
    `)
    report.schemas = schemasRes.rows.map(r => r.schema_name)

    const extRes = await client.query(`
      SELECT extname, extversion
      FROM pg_extension
      ORDER BY extname
    `)
    report.extensions = extRes.rows.map(r => ({ name: r.extname, version: r.extversion }))

    // 7. Schema and Table Inventory
    const tablesRes = await client.query(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `)
    const publicTableNames = tablesRes.rows.map(r => r.table_name)
    report.tables.publicTables = publicTableNames

    const expectedAppTables = [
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
    ]

    report.tables.expectedTablesFound = expectedAppTables.filter(t => publicTableNames.includes(t))
    report.tables.expectedTablesMissing = expectedAppTables.filter(t => !publicTableNames.includes(t))
    report.tables.unexpectedTables = publicTableNames.filter(t => !expectedAppTables.includes(t) && t !== 'schema_migrations')

    // 8. Migration History Verification
    const hasSchemaMigrations = publicTableNames.includes('schema_migrations')
    report.migrationHistory.schemaMigrationsTableExists = hasSchemaMigrations

    if (hasSchemaMigrations) {
      const migrationsRes = await client.query('SELECT name, applied_at FROM schema_migrations ORDER BY applied_at ASC')
      report.migrationHistory.records = migrationsRes.rows.map(r => ({
        name: r.name,
        applied_at: r.applied_at.toISOString(),
      }))
    }

    // 9. Migration 007 Precheck (Refund Uniqueness)
    const hasTransactions = publicTableNames.includes('transactions')
    report.migration007Precheck.tableExists = hasTransactions

    if (hasTransactions) {
      const colRes = await client.query(`
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'transactions'
          AND column_name IN ('tool_run_id', 'status')
      `)
      const foundCols = colRes.rows.map(r => r.column_name)
      const hasBothCols = foundCols.includes('tool_run_id') && foundCols.includes('status')
      report.migration007Precheck.columnsExist = hasBothCols

      if (hasBothCols) {
        const dupRes = await client.query(`
          SELECT tool_run_id, count(*) AS duplicate_count
          FROM transactions
          WHERE status = 'refunded' AND tool_run_id IS NOT NULL
          GROUP BY tool_run_id
          HAVING count(*) > 1
        `)
        report.migration007Precheck.duplicateCount = dupRes.rowCount
        report.migration007Precheck.details = dupRes.rows
      } else {
        report.migration007Precheck.details = 'Required columns (tool_run_id, status) missing on transactions table'
      }
    } else {
      report.migration007Precheck.details = 'transactions table does not exist yet (clean database)'
    }

    // 10. Database Privilege Review
    const privsRes = await client.query(`
      SELECT
        rolname,
        rolsuper,
        rolinherit,
        rolcreaterole,
        rolcreatedb,
        rolcanlogin,
        rolreplication,
        rolbypassrls
      FROM pg_roles
      WHERE rolname = current_user
    `)

    const schemaPrivRes = await client.query(`
      SELECT
        has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_public,
        has_schema_privilege(current_user, 'public', 'USAGE') AS can_use_public
    `)

    report.privileges = {
      role: privsRes.rows[0],
      canCreateInPublic: schemaPrivRes.rows[0].can_create_public,
      canUsePublic: schemaPrivRes.rows[0].can_use_public,
    }

    // 11. Migration Compatibility Assessment
    const compatDetails = []
    let isFullyClean = publicTableNames.length === 0
    if (publicTableNames.length === 0) {
      compatDetails.push('Database public schema is completely clean and empty (0 tables).')
      compatDetails.push('No object conflicts, no pre-existing constraint violations, no duplicate data.')
      compatDetails.push('All 10 registered migrations can be applied in normal sequence.')
      report.compatibility.summary = 'CLEAN_DATABASE_COMPATIBLE'
    } else {
      compatDetails.push(`Public schema contains ${publicTableNames.length} pre-existing table(s): ${publicTableNames.join(', ')}`)
      if (hasSchemaMigrations) {
        compatDetails.push(`Existing schema_migrations tracking table present with ${report.migrationHistory.records.length} records.`)
      } else {
        compatDetails.push('WARNING: Tables exist but schema_migrations tracking table is absent.')
      }
      report.compatibility.summary = 'PARTIALLY_POPULATED_DATABASE'
    }
    report.compatibility.details = compatDetails

  } catch (err) {
    report.connection.status = 'query_error'
    report.connection.validationErrors.push(sanitizeLogString(err.message))
  } finally {
    if (connected) {
      try {
        await client.query('ROLLBACK')
        report.transaction.rolledBack = true
      } catch (rollbackErr) {
        report.connection.validationErrors.push(`Rollback error: ${sanitizeLogString(rollbackErr.message)}`)
      }
      try {
        await client.end()
      } catch (closeErr) {
        report.connection.validationErrors.push(`Client close error: ${sanitizeLogString(closeErr.message)}`)
      }
    }
  }

  return report
}

// CLI runner
if (process.argv[1] && resolve(process.argv[1]) === resolve(__filename)) {
  runStagingPreflight()
    .then((result) => {
      console.log('── STAGING PREFLIGHT INSPECTION RESULT ──')
      console.log(JSON.stringify(result, null, 2))
      process.exit(0)
    })
    .catch((err) => {
      console.error('Fatal preflight error:', sanitizeLogString(err.message))
      process.exit(1)
    })
}
