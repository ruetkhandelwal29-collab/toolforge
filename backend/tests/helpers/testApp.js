import { assertTestEnvironmentSafety } from '../../src/config/environmentGuard.js'

// Strict fail-closed environment protection: tests MUST have explicitly loaded staging.
// Loading the default .env or primary project is strictly blocked before any connection.
assertTestEnvironmentSafety(process.env)

import app from '../../src/app.js'
import { createClient } from '@supabase/supabase-js'
import { query } from '../../src/config/database.js'

export const supabaseAdmin = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
)

export const supabaseAnon = createClient(
  process.env.SUPABASE_URL,
  process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY
)

export async function startTestServer() {
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      const { port } = server.address()
      const baseUrl = `http://127.0.0.1:${port}`
      resolve({
        server,
        baseUrl,
        close: () => new Promise((res) => server.close(res)),
      })
    })
  })
}

export async function request(baseUrl, path, { method = 'GET', body, token, headers = {} } = {}) {
  const reqHeaders = { 'Content-Type': 'application/json', ...headers }
  if (token) reqHeaders['Authorization'] = `Bearer ${token}`

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

  let data
  const text = await res.text()
  try {
    data = JSON.parse(text)
  } catch {
    data = text
  }

  return { status: res.status, data, headers: res.headers }
}

export async function createTestUser({ role = 'user', prefix = 'test', isActive = true } = {}) {
  const ts = `${Date.now()}_${Math.floor(Math.random() * 10000)}`
  const email = `${prefix}_${ts}@example.com`
  const password = 'TestPass123!@#'
  const username = `${prefix}_${ts}`

  let u, error
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await supabaseAdmin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { username, full_name: `Test ${prefix}` },
      })
      u = res.data
      error = res.error
      if (!error) break
      if (!error.message?.includes('fetch failed') && !error.message?.includes('network')) break
    } catch (err) {
      if (attempt === 2) throw err
    }
    await new Promise(r => setTimeout(r, 1000))
  }

  if (error) throw new Error(`createTestUser error: ${error.message}`)
  const uid = u.user.id

  await query(
    `INSERT INTO profiles (id, username, full_name, role, is_active)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (id) DO UPDATE SET role = $4, is_active = $5`,
    [uid, username, username, role, isActive]
  )

  let s, signInError
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await supabaseAnon.auth.signInWithPassword({
        email,
        password,
      })
      s = res.data
      signInError = res.error
      if (!signInError) break
      if (!signInError.message?.includes('fetch failed') && !signInError.message?.includes('network')) break
    } catch (err) {
      if (attempt === 2) throw err
    }
    await new Promise(r => setTimeout(r, 1000))
  }

  if (signInError) throw new Error(`signIn error: ${signInError.message}`)

  return {
    id: uid,
    email,
    username,
    role,
    token: s.session.access_token,
  }
}

export async function deleteTestUser(userId) {
  if (!userId) return
  try {
    await query('DELETE FROM agent_run_steps WHERE agent_run_id IN (SELECT id FROM agent_runs WHERE user_id = $1)', [userId])
    await query('DELETE FROM agent_runs WHERE user_id = $1', [userId])
    await query('DELETE FROM agent_capabilities WHERE agent_id IN (SELECT id FROM agents WHERE creator_id = $1)', [userId])
    await query('DELETE FROM agents WHERE creator_id = $1', [userId])
    await query('DELETE FROM tools WHERE creator_id = $1', [userId])
    await query('DELETE FROM creator_applications WHERE user_id = $1', [userId])
    await query('DELETE FROM transactions WHERE user_id = $1', [userId])
    await query('DELETE FROM user_credits WHERE user_id = $1', [userId])
    await query('DELETE FROM profiles WHERE id = $1', [userId])
    await supabaseAdmin.auth.admin.deleteUser(userId)
  } catch (err) {
    console.warn(`Failed cleaning up test user ${userId}:`, err.message)
  }
}
