import { query } from '../src/config/database.js'
import { supabaseAdmin } from '../src/config/supabase.js'

async function deepInspection() {
  console.log('=== DEEP READ-ONLY STAGING USER & DATA INTEGRITY AUDIT ===\n')

  // 1. Check Profiles table
  const profiles = await query(`
    SELECT id, username, full_name, role, is_active, created_at, updated_at
    FROM profiles
    ORDER BY created_at ASC;
  `)
  console.log(`Total profiles in public.profiles: ${profiles.rows.length}`)
  for (const p of profiles.rows) {
    console.log({
      id_prefix: p.id.substring(0, 8) + '...' + p.id.substring(p.id.length - 4),
      full_id_length: p.id.length,
      username: p.username,
      full_name: p.full_name,
      role: p.role,
      is_active: p.is_active,
      created_at: p.created_at,
      updated_at: p.updated_at
    })
  }

  // 2. Check user_credits table
  const credits = await query(`
    SELECT user_id, balance, updated_at
    FROM user_credits
    ORDER BY updated_at ASC;
  `)
  console.log(`\nTotal credit records in public.user_credits: ${credits.rows.length}`)
  for (const c of credits.rows) {
    console.log({
      user_id_prefix: c.user_id.substring(0, 8) + '...' + c.user_id.substring(c.user_id.length - 4),
      balance: c.balance,
      updated_at: c.updated_at
    })
  }

  // 3. Check transactions table
  const txs = await query(`
    SELECT id, user_id, amount, currency, status, provider_tx_id, created_at
    FROM transactions
    ORDER BY created_at ASC;
  `)
  console.log(`\nTotal transactions in public.transactions: ${txs.rows.length}`)
  for (const t of txs.rows) {
    console.log({
      id: t.id,
      user_id_prefix: t.user_id.substring(0, 8) + '...' + t.user_id.substring(t.user_id.length - 4),
      amount: t.amount,
      currency: t.currency,
      status: t.status,
      provider_tx_id: t.provider_tx_id,
      created_at: t.created_at
    })
  }

  // 4. Inconsistency and Orphan Checks
  const orphanedProfiles = await query(`
    SELECT p.id
    FROM profiles p
    LEFT JOIN auth.users u ON p.id = u.id
    WHERE u.id IS NULL;
  `)
  console.log(`\nOrphaned profiles (in profiles but not in auth.users): ${orphanedProfiles.rows.length}`)

  const orphanedCredits = await query(`
    SELECT c.user_id
    FROM user_credits c
    LEFT JOIN profiles p ON c.user_id = p.id
    WHERE p.id IS NULL;
  `)
  console.log(`Orphaned credits (in user_credits but not in profiles): ${orphanedCredits.rows.length}`)

  const duplicateProfiles = await query(`
    SELECT id, count(*)
    FROM profiles
    GROUP BY id
    HAVING count(*) > 1;
  `)
  console.log(`Duplicate profile IDs: ${duplicateProfiles.rows.length}`)

  const duplicateCredits = await query(`
    SELECT user_id, count(*)
    FROM user_credits
    GROUP BY user_id
    HAVING count(*) > 1;
  `)
  console.log(`Duplicate credit user_ids: ${duplicateCredits.rows.length}`)

  // 5. Auth Users sync check
  const { data: { users } = {}, error } = await supabaseAdmin.auth.admin.listUsers()
  if (error) {
    console.error('Supabase admin listUsers error:', error.message)
  } else {
    console.log(`\nSupabase Auth registered users: ${users.length}`)
    for (const u of users) {
      console.log({
        id_prefix: u.id.substring(0, 8) + '...' + u.id.substring(u.id.length - 4),
        confirmed: Boolean(u.email_confirmed_at),
        last_sign_in: u.last_sign_in_at ? 'Yes' : 'Never',
        has_profile: profiles.rows.some(p => p.id === u.id),
        has_credits: credits.rows.some(c => c.user_id === u.id)
      })
    }
  }
}

deepInspection().then(() => process.exit(0)).catch(e => {
  console.error('Audit failed:', e)
  process.exit(1)
})
