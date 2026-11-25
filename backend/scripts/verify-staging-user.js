import { query } from '../src/config/database.js'
import { supabaseAdmin } from '../src/config/supabase.js'

async function checkUsers() {
  console.log('=== STAGING USER & PROFILE VERIFICATION ===\n')

  // 1. Check profiles in staging database
  const profileCountRes = await query('SELECT count(*) as total, count(DISTINCT id) as unique_ids FROM profiles;')
  console.log('Profiles table total count:', profileCountRes.rows[0].total)
  console.log('Unique profile IDs:', profileCountRes.rows[0].unique_ids)

  const profilesRes = await query(`
    SELECT id, username, full_name, role, is_active, created_at, updated_at
    FROM profiles
    ORDER BY created_at ASC;
  `)

  console.log(`\nFound ${profilesRes.rows.length} profile record(s) in staging database:`)
  for (const p of profilesRes.rows) {
    const maskedId = p.id.substring(0, 8) + '...' + p.id.substring(p.id.length - 4)
    const maskedUsername = p.username ? p.username[0] + '***' + p.username.slice(-1) : 'null'
    console.log({
      id_prefix: maskedId,
      username_masked: maskedUsername,
      role: p.role,
      is_active: p.is_active,
      created_at: p.created_at,
      updated_at: p.updated_at
    })
  }

  // 2. Check Supabase Auth users via Admin API
  const { data: { users } = {}, error } = await supabaseAdmin.auth.admin.listUsers()
  if (error) {
    console.error('Failed to list Supabase Auth users:', error.message)
    return
  }

  console.log(`\nFound ${users?.length || 0} user(s) in Staging Supabase Auth:`)
  for (const u of (users || [])) {
    const maskedId = u.id.substring(0, 8) + '...' + u.id.substring(u.id.length - 4)
    const emailParts = u.email ? u.email.split('@') : ['unknown', 'unknown']
    const maskedEmail = emailParts[0][0] + '***@' + emailParts[1]
    console.log({
      id_prefix: maskedId,
      email_masked: maskedEmail,
      email_confirmed_at: u.email_confirmed_at,
      created_at: u.created_at,
      last_sign_in_at: u.last_sign_in_at
    })

    // Match between Auth and Profiles
    const matchingProfile = profilesRes.rows.find(p => p.id === u.id)
    console.log(`-> Auth user ${maskedId} matches database profile:`, Boolean(matchingProfile))
    if (matchingProfile) {
      console.log(`   Profile role: ${matchingProfile.role}, is_active: ${matchingProfile.is_active}`)
    }
  }

  // 3. Check user credits table
  const creditsRes = await query('SELECT user_id, balance, updated_at FROM user_credits;')
  console.log(`\nFound ${creditsRes.rows.length} record(s) in user_credits table:`)
  for (const c of creditsRes.rows) {
    const maskedUserId = c.user_id.substring(0, 8) + '...' + c.user_id.substring(c.user_id.length - 4)
    console.log({
      user_id_prefix: maskedUserId,
      balance: c.balance,
      updated_at: c.updated_at
    })
  }
}

checkUsers().then(() => process.exit(0)).catch(e => {
  console.error('Verification failed:', e)
  process.exit(1)
})
