import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import {
  startTestServer,
  request,
  createTestUser,
  deleteTestUser,
} from './helpers/testApp.js'
import { query } from '../src/config/database.js'

describe('Authentication & Authorization Suite', () => {
  let serverInstance
  let baseUrl
  let normalUser
  let adminUser

  before(async () => {
    process.env.NODE_ENV = 'test'
    serverInstance = await startTestServer()
    baseUrl = serverInstance.baseUrl

    normalUser = await createTestUser({ role: 'user', prefix: 'norm_user' })
    adminUser = await createTestUser({ role: 'admin', prefix: 'admin_user' })
  })

  after(async () => {
    if (normalUser) await deleteTestUser(normalUser.id)
    if (adminUser) await deleteTestUser(adminUser.id)
    if (serverInstance) await serverInstance.close()
  })

  it('1.1 Rejects unauthenticated requests with 401', async () => {
    const res1 = await request(baseUrl, '/api/agents', { method: 'POST', body: { name: 'Unauthorized Agent' } })
    assert.equal(res1.status, 401)
    assert.match(res1.data.error, /authorization header/i)

    const res2 = await request(baseUrl, '/api/admin/stats')
    assert.equal(res2.status, 401)
  })

  it('1.2 Rejects non-admin user accessing admin moderation routes with 403', async () => {
    const res = await request(baseUrl, '/api/admin/agents', {
      token: normalUser.token,
    })
    assert.equal(res.status, 403)
    assert.match(res.data.error, /permissions|forbidden|admin/i)

    const res2 = await request(baseUrl, '/api/admin/creators/applications', {
      token: normalUser.token,
    })
    assert.equal(res2.status, 403)
  })

  it('1.3 Enforces creator privilege boundary on agent creation', async () => {
    const res = await request(baseUrl, '/api/agents', {
      method: 'POST',
      token: normalUser.token,
      body: {
        name: 'Unauthorized Agent Creation',
        description: 'Should fail because user is not creator',
        system_prompt: 'Test prompt instructions',
        capabilities: [],
      },
    })
    assert.equal(res.status, 403)
    assert.match(res.data.error, /permissions|creator/i)
  })

  it('1.4 Submitting creator application does NOT self-escalate role', async () => {
    const applyRes = await request(baseUrl, '/api/auth/become-creator', {
      method: 'POST',
      token: normalUser.token,
      body: {
        bio: 'I build autonomous AI assistants and NLP workflows.',
        portfolio_url: 'https://github.com/example/portfolio',
        reason: 'Looking to publish autonomous marketplace agents.',
      },
    })

    assert.equal(applyRes.status, 201)
    assert.equal(applyRes.data.application.status, 'pending')

    // Profile in database must still be 'user' — no instant escalation!
    const profileRes = await query('SELECT role FROM profiles WHERE id = $1', [normalUser.id])
    assert.equal(profileRes.rows[0].role, 'user')

    // Submitting duplicate pending application is rejected with 409
    const dupRes = await request(baseUrl, '/api/auth/become-creator', {
      method: 'POST',
      token: normalUser.token,
      body: { bio: 'Second submission' },
    })
    assert.equal(dupRes.status, 409)
    assert.match(dupRes.data.error, /application.*review|pending creator application/i)

    // User can inspect their own application status
    const statusRes = await request(baseUrl, '/api/auth/creator-application', {
      token: normalUser.token,
    })
    assert.equal(statusRes.status, 200)
    assert.equal(statusRes.data.application.status, 'pending')
  })
})
