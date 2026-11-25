/**
 * ToolForge Staging Database Security & Schema Audit Inspector
 *
 * Runs strictly read-only catalog queries to audit:
 * 1. RLS status for every public table (relrowsecurity, relforcerowsecurity)
 * 2. Policy inventory (pg_policies)
 * 3. Role privileges (anon, authenticated, service_role, postgres, PUBLIC)
 * 4. Schema permissions (public schema USAGE/CREATE)
 * 5. Functions & SECURITY DEFINER settings (search_path)
 * 6. Triggers in public schema
 * 7. Complete column and constraint mapping
 */

import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
import { writeFileSync } from 'fs'
import pg from 'pg'
import { loadEnvironment } from '../src/config/env.js'
import {
  verifyStagingSafety,
  resolveSslConfig,
  APPROVED_STAGING_HOST,
} from './migrate.js'

const { Client } = pg
const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const backendDir = resolve(__dirname, '..')

export async function runSecurityAudit() {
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

  const auditReport = {
    timestamp: new Date().toISOString(),
    targetHost: APPROVED_STAGING_HOST,
    port: 5432,
    tlsVerified: sslConfig.rejectUnauthorized,
    tablesRls: [],
    policies: [],
    roleGrants: [],
    privilegesMatrix: {},
    schemaPrivileges: [],
    functions: [],
    triggers: [],
    columns: {},
  }

  let connected = false

  try {
    await client.connect()
    connected = true

    await client.query('BEGIN')
    await client.query('SET TRANSACTION READ ONLY')

    // 1. Table RLS status
    const rlsRes = await client.query(`
      SELECT 
        c.relname AS table_name,
        c.relrowsecurity AS rls_enabled,
        c.relforcerowsecurity AS rls_forced,
        pg_get_userbyid(c.relowner) AS owner
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
      ORDER BY c.relname;
    `)
    auditReport.tablesRls = rlsRes.rows

    // 2. Policies inventory
    const policiesRes = await client.query(`
      SELECT 
        schemaname,
        tablename,
        policyname,
        permissive,
        roles,
        cmd,
        qual,
        with_check
      FROM pg_policies
      WHERE schemaname = 'public'
      ORDER BY tablename, policyname;
    `)
    auditReport.policies = policiesRes.rows

    // 3. Schema privileges
    const schemaPrivRes = await client.query(`
      SELECT 
        r.rolname,
        has_schema_privilege(r.rolname, 'public', 'USAGE') AS has_usage,
        has_schema_privilege(r.rolname, 'public', 'CREATE') AS has_create
      FROM pg_roles r
      WHERE r.rolname IN ('anon', 'authenticated', 'service_role', 'postgres', 'PUBLIC')
      ORDER BY r.rolname;
    `)
    auditReport.schemaPrivileges = schemaPrivRes.rows

    // 4. Role privileges matrix via has_table_privilege
    const rolesToCheck = ['anon', 'authenticated', 'service_role', 'postgres']
    const privilegesToCheck = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']
    
    for (const tableRow of rlsRes.rows) {
      const tbl = tableRow.table_name
      auditReport.privilegesMatrix[tbl] = {}
      for (const role of rolesToCheck) {
        auditReport.privilegesMatrix[tbl][role] = {}
        for (const priv of privilegesToCheck) {
          try {
            const checkRes = await client.query(
              `SELECT has_table_privilege($1, $2, $3) AS has_priv`,
              [role, `public.${tbl}`, priv]
            )
            auditReport.privilegesMatrix[tbl][role][priv] = checkRes.rows[0].has_priv
          } catch (privErr) {
            auditReport.privilegesMatrix[tbl][role][priv] = `ERROR: ${privErr.message}`
          }
        }
      }
    }

    // 5. Explicit table grants
    const grantsRes = await client.query(`
      SELECT 
        grantee,
        table_name,
        privilege_type,
        is_grantable
      FROM information_schema.role_table_grants
      WHERE table_schema = 'public'
        AND grantee IN ('anon', 'authenticated', 'service_role', 'postgres', 'PUBLIC')
      ORDER BY table_name, grantee, privilege_type;
    `)
    auditReport.roleGrants = grantsRes.rows

    // 6. Functions in public schema
    const funcRes = await client.query(`
      SELECT 
        p.proname AS function_name,
        pg_get_function_identity_arguments(p.oid) AS arguments,
        p.prosecdef AS is_security_definer,
        p.proconfig AS search_path_config,
        pg_get_userbyid(p.proowner) AS owner
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
      ORDER BY p.proname;
    `)
    auditReport.functions = funcRes.rows

    // 7. Triggers in public schema
    const trigRes = await client.query(`
      SELECT 
        trigger_name,
        event_object_table AS table_name,
        action_timing,
        event_manipulation,
        action_statement
      FROM information_schema.triggers
      WHERE trigger_schema = 'public'
      ORDER BY event_object_table, trigger_name;
    `)
    auditReport.triggers = trigRes.rows

    // 8. Columns catalog
    const colsRes = await client.query(`
      SELECT 
        table_name, 
        column_name, 
        data_type, 
        is_nullable, 
        column_default
      FROM information_schema.columns
      WHERE table_schema = 'public'
      ORDER BY table_name, ordinal_position;
    `)
    for (const c of colsRes.rows) {
      if (!auditReport.columns[c.table_name]) {
        auditReport.columns[c.table_name] = []
      }
      auditReport.columns[c.table_name].push({
        name: c.column_name,
        type: c.data_type,
        nullable: c.is_nullable,
        default: c.column_default,
      })
    }

    await client.query('ROLLBACK')
  } catch (err) {
    if (connected) {
      try { await client.query('ROLLBACK') } catch (_) {}
    }
    console.error('Audit query error:', err.message)
    throw err
  } finally {
    if (connected) {
      await client.end()
    }
  }

  return auditReport
}

// CLI entry point
if (process.argv[1] && process.argv[1].endsWith('audit-staging-security.js')) {
  runSecurityAudit()
    .then((report) => {
      console.log('=== STAGING DATABASE SECURITY AUDIT RAW DATA ===')
      console.log(`Public tables audited: ${report.tablesRls.length}`)
      console.log(`Policies found: ${report.policies.length}`)
      console.log(`Functions found: ${report.functions.length}`)
      console.log(`Triggers found: ${report.triggers.length}`)
      
      const unsecureTables = report.tablesRls.filter(t => !t.rls_enabled)
      console.log(`Tables WITHOUT RLS: ${unsecureTables.length}`)
      if (unsecureTables.length > 0) {
        console.log('Tables without RLS:', unsecureTables.map(t => t.table_name).join(', '))
      }

      const outPath = resolve(backendDir, 'staging-security-audit.json')
      writeFileSync(outPath, JSON.stringify(report, null, 2))
      console.log(`Full report written to ${outPath}`)
    })
    .catch((err) => {
      console.error('Audit execution failed:', err.message)
      process.exit(1)
    })
}
