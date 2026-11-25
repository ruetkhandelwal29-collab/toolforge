import pg from 'pg'
import fs from 'fs'

const caCert = fs.readFileSync('certs/supabase-staging-ca.crt', 'utf8')
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { ca: caCert, rejectUnauthorized: true }
})

async function verify() {
  const client = await pool.connect()
  try {
    const maskedUrl = (process.env.DATABASE_URL || '').replace(/:[^:]*@/, ':***@')
    console.log('Connected to:', maskedUrl)

    // 1. Check RLS on all public tables
    const rlsRes = await client.query(`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
      ORDER BY c.relname;
    `)
    console.log('Public tables count:', rlsRes.rows.length)
    const tablesWithRls = rlsRes.rows.filter(r => r.relrowsecurity)
    const tablesWithoutRls = rlsRes.rows.filter(r => !r.relrowsecurity)
    console.log('Tables WITH RLS enabled:', tablesWithRls.length)
    console.log('Tables WITHOUT RLS:', tablesWithoutRls.length)

    // 2. Check table privileges for anon, authenticated, postgres
    const privRes = await client.query(`
      SELECT c.relname,
             has_table_privilege('anon', format('public.%I', c.relname), 'SELECT') as anon_select,
             has_table_privilege('authenticated', format('public.%I', c.relname), 'SELECT') as auth_select,
             has_table_privilege('postgres', format('public.%I', c.relname), 'SELECT') as postgres_select
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
      ORDER BY c.relname;
    `)
    const anonCanSelect = privRes.rows.filter(r => r.anon_select)
    console.log('Tables where anon has SELECT privilege:', anonCanSelect.length)
    const authCanSelect = privRes.rows.filter(r => r.auth_select)
    console.log('Tables where authenticated has SELECT privilege:', authCanSelect.length)
    const postgresCanSelect = privRes.rows.filter(r => r.postgres_select)
    console.log('Tables where postgres has SELECT privilege:', postgresCanSelect.length)

    // 3. Check sequence privileges for anon
    const seqRes = await client.query(`
      SELECT c.relname,
             has_sequence_privilege('anon', format('public.%I', c.relname), 'USAGE') as anon_usage,
             has_sequence_privilege('postgres', format('public.%I', c.relname), 'USAGE') as postgres_usage
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'S'
      ORDER BY c.relname;
    `)
    const anonCanUseSeq = seqRes.rows.filter(r => r.anon_usage)
    console.log('Sequences count:', seqRes.rows.length)
    console.log('Sequences where anon has USAGE privilege:', anonCanUseSeq.length)

    // 4. Check schema_migrations
    const migRes = await client.query('SELECT name, applied_at FROM schema_migrations ORDER BY applied_at;')
    console.log('Total applied migrations:', migRes.rows.length)
    console.log('All migrations in DB:', migRes.rows.map(r => r.name).join(', '))

    // 5. Check category count via postgres
    const catRes = await client.query('SELECT count(*) FROM public.categories;')
    console.log('Categories count accessible to postgres:', catRes.rows[0].count)

    // 6. Test direct PostgREST access via anon key across sensitive tables
    const probeTables = ['categories', 'profiles', 'tools', 'audit_logs', 'transactions', 'user_credits']
    for (const table of probeTables) {
      const url = `${process.env.SUPABASE_URL}/rest/v1/${table}?select=*`
      const res = await fetch(url, {
        headers: {
          apikey: process.env.SUPABASE_ANON_KEY,
          Authorization: `Bearer ${process.env.SUPABASE_ANON_KEY}`
        }
      })
      const body = await res.text()
      const blocked = res.status === 401 || res.status === 403 || (res.status === 200 && body === '[]')
      console.log(`PostgREST probe [${table}]: status=${res.status}, blocked=${blocked}`)
      if (!blocked) {
        throw new Error(`CRITICAL: Table ${table} was NOT blocked! Status: ${res.status}, Body: ${body}`)
      }
    }
    console.log('✅ ALL PROBED SENSITIVE TABLES ARE 100% SHIELDED FROM POSTGREST!')
  } finally {
    client.release()
    await pool.end()
  }
}

verify().catch(e => {
  console.error('Verification failed:', e.message)
  process.exit(1)
})
