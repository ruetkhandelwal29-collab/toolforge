import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import {
  startTestServer,
  request,
  createTestUser,
  deleteTestUser,
} from './helpers/testApp.js'
import { query } from '../src/config/database.js'

describe('Agent Moderation Lifecycle Suite', () => {
  let serverInstance
  let baseUrl
  let creatorAdminUser // User who is creator AND admin (to test self-approval guard)
  let secondAdminUser  // Separate admin to review and approve
  let ordinaryUser     // Consumer user
  let createdAgentId
  let secondAgentId
  let testToolId

  before(async () => {
    process.env.NODE_ENV = 'test'
    serverInstance = await startTestServer()
    baseUrl = serverInstance.baseUrl

    creatorAdminUser = await createTestUser({ role: 'admin', prefix: 'crea_admin' })
    secondAdminUser = await createTestUser({ role: 'admin', prefix: 'sec_admin' })
    ordinaryUser = await createTestUser({ role: 'user', prefix: 'ordinary' })

    // Give ordinaryUser credits
    await query('INSERT INTO user_credits (user_id, balance) VALUES ($1, 100) ON CONFLICT (user_id) DO UPDATE SET balance = 100', [ordinaryUser.id])

    // Fetch or create a test category & eligible tool
    const catRes = await query('SELECT id FROM categories LIMIT 1')
    const catId = catRes.rows[0]?.id || 1

    const toolRes = await query(
      `INSERT INTO tools (creator_id, category_id, name, slug, description, tool_type, provider, model, prompt_template, input_schema, pricing_type, credits_per_run, is_published, is_approved)
       VALUES ($1, $2, 'Mod Test Tool', $3, 'A test tool for moderation suite', 'text', 'gemini', 'gemini-2.5-flash', 'Hello {{q}}', '[{"name":"q","type":"text","required":true}]'::jsonb, 'credits', 1, TRUE, TRUE)
       RETURNING id`,
      [creatorAdminUser.id, catId, `mod-tool-${Date.now()}`]
    )
    testToolId = toolRes.rows[0].id

    // Create an agent with creatorAdminUser
    const agentRes1 = await request(baseUrl, '/api/agents', {
      method: 'POST',
      token: creatorAdminUser.token,
      body: {
        name: 'Agent Awaiting Moderation',
        description: 'Testing administrative approval workflow',
        system_prompt: 'SUPER_SECRET_INTERNAL_SYSTEM_PROMPT_12345',
        capabilities: [{ capability_type: 'tool', tool_id: testToolId }],
      },
    })
    assert.equal(agentRes1.status, 201)
    createdAgentId = agentRes1.data.agent.id

    // Attach capability
    await query(
      `INSERT INTO agent_capabilities (agent_id, capability_type, tool_id, is_enabled)
       VALUES ($1, 'tool', $2, TRUE)`,
      [createdAgentId, testToolId]
    )

    // Publish it (must go to pending moderation)
    const pubRes1 = await request(baseUrl, `/api/agents/${createdAgentId}/publish`, {
      method: 'PATCH',
      token: creatorAdminUser.token,
    })
    assert.equal(pubRes1.status, 200)

    // Create second agent for rejection test
    const agentRes2 = await request(baseUrl, '/api/agents', {
      method: 'POST',
      token: creatorAdminUser.token,
      body: {
        name: 'Agent For Rejection',
        description: 'Will be rejected with administrative reason',
        system_prompt: 'Instructions for agent to be rejected',
      },
    })
    secondAgentId = agentRes2.data.agent.id

    // Attach capability
    await query(
      `INSERT INTO agent_capabilities (agent_id, capability_type, tool_id, is_enabled)
       VALUES ($1, 'tool', $2, TRUE)`,
      [secondAgentId, testToolId]
    )

    const pubRes2 = await request(baseUrl, `/api/agents/${secondAgentId}/publish`, {
      method: 'PATCH',
      token: creatorAdminUser.token,
    })
    assert.equal(pubRes2.status, 200)
  })

  after(async () => {
    if (createdAgentId) {
      await query('DELETE FROM agent_capabilities WHERE agent_id = $1', [createdAgentId])
      await query('DELETE FROM agents WHERE id = $1', [createdAgentId])
    }
    if (secondAgentId) {
      await query('DELETE FROM agent_capabilities WHERE agent_id = $1', [secondAgentId])
      await query('DELETE FROM agents WHERE id = $1', [secondAgentId])
    }
    if (testToolId) {
      await query('DELETE FROM tools WHERE id = $1', [testToolId])
    }
    if (creatorAdminUser) await deleteTestUser(creatorAdminUser.id)
    if (secondAdminUser) await deleteTestUser(secondAdminUser.id)
    if (ordinaryUser) await deleteTestUser(ordinaryUser.id)
    if (serverInstance) await serverInstance.close()
  })

  it('2.1 Agent moderation queue lists pending submitted agents', async () => {
    const res = await request(baseUrl, '/api/admin/agents?status=pending', {
      token: secondAdminUser.token,
    })
    assert.equal(res.status, 200)
    assert.ok(Array.isArray(res.data.agents))
    const found = res.data.agents.find(a => a.id === createdAgentId)
    assert.ok(found, 'Created agent should appear in pending moderation queue')
    assert.equal(found.is_approved, false)
  })

  it('2.2 Enforces Self-Approval Guard: creator cannot approve their own agent', async () => {
    // creatorAdminUser is an admin, BUT also the author of createdAgentId
    const res = await request(baseUrl, `/api/admin/agents/${createdAgentId}/approve`, {
      method: 'PATCH',
      token: creatorAdminUser.token,
    })
    assert.equal(res.status, 403)
    assert.match(res.data.error, /creators cannot approve their own agents/i)

    // Verify agent remains unapproved in database
    const dbCheck = await query('SELECT is_approved FROM agents WHERE id = $1', [createdAgentId])
    assert.equal(dbCheck.rows[0].is_approved, false)
  })

  it('2.3 Independent administrator can approve agent with capabilities', async () => {
    const res = await request(baseUrl, `/api/admin/agents/${createdAgentId}/approve`, {
      method: 'PATCH',
      token: secondAdminUser.token,
    })
    assert.equal(res.status, 200)
    assert.equal(res.data.agent.is_approved, true)
    assert.equal(res.data.agent.status, 'published')

    const dbCheck = await query('SELECT is_approved, status FROM agents WHERE id = $1', [createdAgentId])
    assert.equal(dbCheck.rows[0].is_approved, true)
    assert.equal(dbCheck.rows[0].status, 'published')
  })

  it('2.4 Administrator can reject agent with a recorded rejection reason', async () => {
    const reasonText = 'System prompt lacks required safety constraints and capabilities are incomplete.'
    const res = await request(baseUrl, `/api/admin/agents/${secondAgentId}/reject`, {
      method: 'PATCH',
      token: secondAdminUser.token,
      body: { rejection_reason: reasonText },
    })
    assert.equal(res.status, 200)
    assert.equal(res.data.agent.status, 'rejected')
    assert.equal(res.data.agent.rejection_reason, reasonText)

    // Rejection reason is persisted in DB
    const dbCheck = await query('SELECT status, rejection_reason FROM agents WHERE id = $1', [secondAgentId])
    assert.equal(dbCheck.rows[0].status, 'rejected')
    assert.equal(dbCheck.rows[0].rejection_reason, reasonText)
  })

  it('2.5 Unapproved/rejected agent cannot be executed by non-owners', async () => {
    const res = await request(baseUrl, `/api/agents/${secondAgentId}/run`, {
      method: 'POST',
      token: ordinaryUser.token,
      body: { goal: 'Execute this rejected agent' },
    })
    assert.equal(res.status, 403)
    assert.match(res.data.error, /not.*published or approved|not available for execution/i)
  })

  it('2.6 Public agent endpoints do not expose internal system prompt', async () => {
    const res = await request(baseUrl, `/api/agents/${createdAgentId}`)
    assert.equal(res.status, 200)
    assert.equal(res.data.agent.system_prompt, undefined, 'system_prompt must never be leaked publicly')
    assert.ok(!JSON.stringify(res.data).includes('SUPER_SECRET_INTERNAL_SYSTEM_PROMPT_12345'))
  })
})
