import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import {
  startTestServer,
  request,
  createTestUser,
  deleteTestUser,
} from './helpers/testApp.js'
import { query } from '../src/config/database.js'
import { CreditService } from '../src/services/CreditService.js'

describe('Credit Deduction & Execution Boundary Suite', () => {
  let serverInstance
  let baseUrl
  let testUser
  let creatorUser
  let testToolId
  const creditService = new CreditService()

  before(async () => {
    process.env.NODE_ENV = 'test'
    serverInstance = await startTestServer()
    baseUrl = serverInstance.baseUrl

    testUser = await createTestUser({ role: 'user', prefix: 'credit_user' })
    creatorUser = await createTestUser({ role: 'creator', prefix: 'credit_creator' })

    const catRes = await query('SELECT id FROM categories LIMIT 1')
    const catId = catRes.rows[0]?.id || 1

    const toolRes = await query(
      `INSERT INTO tools (creator_id, category_id, name, slug, description, tool_type, provider, model, prompt_template, input_schema, pricing_type, credits_per_run, is_published, is_approved)
       VALUES ($1, $2, 'Credit Test Tool', $3, 'A test tool for credit suite', 'text', 'gemini', 'gemini-2.5-flash', 'Template {{q}}', '[{"name":"q","type":"text","required":true}]'::jsonb, 'credits', 10, TRUE, TRUE)
       RETURNING id`,
      [creatorUser.id, catId, `credit-tool-${Date.now()}`]
    )
    testToolId = toolRes.rows[0].id
  })

  after(async () => {
    if (testToolId) {
      await query('DELETE FROM tools WHERE id = $1', [testToolId])
    }
    if (testUser) await deleteTestUser(testUser.id)
    if (creatorUser) await deleteTestUser(creatorUser.id)
    if (serverInstance) await serverInstance.close()
  })

  it('3.1 Atomically deducts credits and generates ledger record', async () => {
    // Ensure record exists, then set balance explicitly to 25
    await creditService.ensureUserCredits(testUser.id)
    await query('UPDATE user_credits SET balance = 25 WHERE user_id = $1', [testUser.id])

    const deduction = await creditService.deductCredits(testUser.id, 10, {
      toolId: testToolId,
      creatorId: creatorUser.id,
    })

    assert.equal(deduction.deducted, 10)
    assert.equal(deduction.newBalance, 15)
    assert.ok(deduction.transactionId)

    // Check DB balance
    const bal = await creditService.getBalance(testUser.id)
    assert.equal(bal, 15)
  })

  it('3.2 Rejects deduction with 402 when balance is insufficient', async () => {
    // Current balance is 15. Attempting to deduct 20 must fail.
    await assert.rejects(
      async () => {
        await creditService.deductCredits(testUser.id, 20, { toolId: testToolId })
      },
      (err) => {
        assert.equal(err.status, 402)
        assert.match(err.message, /insufficient credits/i)
        return true
      }
    )

    // Verify balance remains uncorrupted at 15
    const bal = await creditService.getBalance(testUser.id)
    assert.equal(bal, 15)
  })

  it('3.3 Atomically refunds credits back to balance on execution failure', async () => {
    await creditService.refundCredits(testUser.id, 10, {
      toolId: testToolId,
      reason: 'Execution test failure simulation',
    })

    const bal = await creditService.getBalance(testUser.id)
    assert.equal(bal, 25)
  })

  it('3.4 API execution rejects user with 402 when balance is 0', async () => {
    // Set balance to 0
    await query('UPDATE user_credits SET balance = 0 WHERE user_id = $1', [testUser.id])

    const res = await request(baseUrl, `/api/execute/${testToolId}`, {
      method: 'POST',
      token: testUser.token,
      body: { inputs: { q: 'Hello' } },
    })

    assert.equal(res.status, 402)
    assert.match(res.data.error, /insufficient credits/i)
  })
})
