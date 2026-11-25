import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startTestServer, request, createTestUser, deleteTestUser } from './helpers/testApp.js'
import { query, pool } from '../src/config/database.js'
import { creditService } from '../src/services/CreditService.js'
import { hashPayload } from '../src/middleware/idempotency.js'
import { GeminiProvider } from '../src/services/ai/GeminiProvider.js'

describe('Server-Side Execution Idempotency Suite', () => {
  let serverInstance
  let baseUrl
  let userA
  let userB
  let toolId
  let originalGeminiRun

  before(async () => {
    // Mock Gemini AI provider to avoid rate limits, quota issues, and network latency
    originalGeminiRun = GeminiProvider.prototype.run
    GeminiProvider.prototype.run = async function () {
      return {
        text: 'Mock AI generated output for idempotency testing',
        tokens_used: 10,
      }
    }

    serverInstance = await startTestServer()
    baseUrl = serverInstance.baseUrl

    userA = await createTestUser({ role: 'user', prefix: 'idem_a' })
    userB = await createTestUser({ role: 'user', prefix: 'idem_b' })

    // Give users credits
    await query('INSERT INTO user_credits (user_id, balance) VALUES ($1, 100) ON CONFLICT (user_id) DO UPDATE SET balance = 100', [userA.id])
    await query('INSERT INTO user_credits (user_id, balance) VALUES ($1, 100) ON CONFLICT (user_id) DO UPDATE SET balance = 100', [userB.id])

    const catRes = await query('SELECT id FROM categories LIMIT 1')
    const catId = catRes.rows[0].id

    const toolRes = await query(
      `INSERT INTO tools (
         creator_id, category_id, name, slug, description, tool_type,
         provider, model, prompt_template, pricing_type, credits_per_run,
         is_published, is_approved
       )
       VALUES ($1, $2, $3, $4, $5, 'text', 'gemini', 'gemini-3.8-flash', 'Summarize: {topic}', 'credits', 5, TRUE, TRUE)
       RETURNING id`,
      [userA.id, catId, `Idempotent Tool ${Date.now()}`, `idem-tool-${Date.now()}`, 'Test tool for idempotency']
    )
    toolId = toolRes.rows[0].id
  })

  after(async () => {
    if (originalGeminiRun) {
      GeminiProvider.prototype.run = originalGeminiRun
    }
    if (serverInstance?.close) await serverInstance.close()
    if (toolId) {
      await query('DELETE FROM idempotency_keys WHERE resource_id = $1', [toolId])
      await query('DELETE FROM tool_runs WHERE tool_id = $1', [toolId])
      await query('DELETE FROM tools WHERE id = $1', [toolId])
    }
    if (userA?.id) await deleteTestUser(userA.id)
    if (userB?.id) await deleteTestUser(userB.id)
    await pool.end()
  })

  it('2.1 Rejects invalid Idempotency-Key header format with 400', async () => {
    // Bad characters or spaces
    const res = await request(baseUrl, `/api/execute/${toolId}`, {
      method: 'POST',
      token: userA.token,
      body: { inputs: { topic: 'Testing' } },
      headers: { 'Idempotency-Key': 'bad key with spaces and !@#$%^&*()' },
    })
    assert.equal(res.status, 400)
    assert.equal(res.data.code, 'INVALID_IDEMPOTENCY_KEY')
  })

  it('2.2 Requests without Idempotency-Key retain normal non-idempotent execution behavior', async () => {
    const balBefore = await creditService.getBalance(userA.id)

    // Execute tool without Idempotency-Key header
    const res = await request(baseUrl, `/api/execute/${toolId}`, {
      method: 'POST',
      token: userA.token,
      body: { inputs: { topic: 'Standard execution' } },
    })

    assert.equal(res.status, 200)
    assert.ok(res.data.run_id)
    assert.equal(res.headers.get('idempotent-replay'), null)

    const balAfter = await creditService.getBalance(userA.id)
    assert.equal(balAfter, balBefore - 5)
  })

  it('2.3 Initial request with Idempotency-Key executes and caches response', async () => {
    const key = `key-test-${Date.now()}`
    const balBefore = await creditService.getBalance(userA.id)

    // First execution
    const res1 = await request(baseUrl, `/api/execute/${toolId}`, {
      method: 'POST',
      token: userA.token,
      body: { inputs: { topic: 'AI safety' } },
      headers: { 'Idempotency-Key': key },
    })

    assert.equal(res1.status, 200)
    assert.ok(res1.data.run_id)
    assert.equal(res1.headers.get('idempotent-replay'), null)

    const balAfter1 = await creditService.getBalance(userA.id)
    assert.equal(balAfter1, balBefore - 5)

    // Second execution with identical key and payload: MUST REPLAY AND NOT CHARGE AGAIN!
    const res2 = await request(baseUrl, `/api/execute/${toolId}`, {
      method: 'POST',
      token: userA.token,
      body: { inputs: { topic: 'AI safety' } },
      headers: { 'Idempotency-Key': key },
    })

    assert.equal(res2.status, 200)
    assert.equal(res2.headers.get('idempotent-replay'), 'true')
    assert.equal(res2.data.run_id, res1.data.run_id)
    assert.equal(res2.data.output, res1.data.output)

    // Balance must NOT have been deducted a second time!
    const balAfter2 = await creditService.getBalance(userA.id)
    assert.equal(balAfter2, balAfter1)
  })

  it('2.4 Reusing the same key with a DIFFERENT payload returns 409 Conflict', async () => {
    const key = `key-mismatch-${Date.now()}`

    // First request
    const res1 = await request(baseUrl, `/api/execute/${toolId}`, {
      method: 'POST',
      token: userA.token,
      body: { inputs: { topic: 'Original payload' } },
      headers: { 'Idempotency-Key': key },
    })
    assert.equal(res1.status, 200)

    // Second request with altered payload
    const res2 = await request(baseUrl, `/api/execute/${toolId}`, {
      method: 'POST',
      token: userA.token,
      body: { inputs: { topic: 'Different altered payload' } },
      headers: { 'Idempotency-Key': key },
    })

    assert.equal(res2.status, 409)
    assert.equal(res2.data.code, 'IDEMPOTENCY_PAYLOAD_MISMATCH')
  })

  it('2.5 Different users using the SAME key do NOT collide or leak data', async () => {
    const sharedKey = `shared-client-uuid-12345`

    const resA = await request(baseUrl, `/api/execute/${toolId}`, {
      method: 'POST',
      token: userA.token,
      body: { inputs: { topic: 'User A prompt' } },
      headers: { 'Idempotency-Key': sharedKey },
    })
    assert.equal(resA.status, 200)

    // User B uses the exact same key string: should execute independently for User B!
    const resB = await request(baseUrl, `/api/execute/${toolId}`, {
      method: 'POST',
      token: userB.token,
      body: { inputs: { topic: 'User B prompt' } },
      headers: { 'Idempotency-Key': sharedKey },
    })
    assert.equal(resB.status, 200)
    assert.equal(resB.headers.get('idempotent-replay'), null)
    assert.notEqual(resA.data.run_id, resB.data.run_id)
  })

  it('2.6 Concurrent requests with the same key reject duplicates with 409 in_progress', async () => {
    const key = `concurrent-key-${Date.now()}`

    // Manually insert an in_progress key to simulate active concurrency
    await query(
      `INSERT INTO idempotency_keys (user_id, idempotency_key, resource_type, resource_id, request_hash, status)
       VALUES ($1, $2, 'tool', $3, 'simulated-hash', 'in_progress')`,
      [userA.id, key, toolId]
    )

    // Incoming request while in_progress with different payload
    const res = await request(baseUrl, `/api/execute/${toolId}`, {
      method: 'POST',
      token: userA.token,
      body: { inputs: { topic: 'Concurrent test' } },
      headers: { 'Idempotency-Key': key },
    })

    // Because request payload hash doesn't match 'simulated-hash', it detects payload mismatch or in_progress
    assert.ok(res.status === 409)
    assert.ok(res.data.code === 'IDEMPOTENCY_PAYLOAD_MISMATCH' || res.data.code === 'IDEMPOTENCY_CONCURRENT_REQUEST')

    // Now update hash to match req.body's exact hash to test concurrent request handling
    const matchHash = hashPayload({ inputs: { topic: 'Concurrent test' } })
    await query('UPDATE idempotency_keys SET request_hash = $1 WHERE idempotency_key = $2', [matchHash, key])

    const resInProgress = await request(baseUrl, `/api/execute/${toolId}`, {
      method: 'POST',
      token: userA.token,
      body: { inputs: { topic: 'Concurrent test' } },
      headers: { 'Idempotency-Key': key },
    })

    assert.equal(resInProgress.status, 409)
    assert.equal(resInProgress.data.code, 'IDEMPOTENCY_CONCURRENT_REQUEST')
    assert.equal(resInProgress.data.status, 'in_progress')
    assert.equal(resInProgress.headers.get('retry-after'), '5')
  })
})
