import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'crypto'
import { query, pool } from '../src/config/database.js'
import { creditService } from '../src/services/CreditService.js'
import { recoverStaleToolRuns } from '../src/services/ToolExecutor.js'

describe('Tool Run Stale Recovery Suite', () => {
  let userId
  let toolId

  before(async () => {
    userId = crypto.randomUUID()
    const username = `tool_rec_${Date.now()}`

    // Direct database profile insertion (zero network/email dependencies)
    await query(
      `INSERT INTO profiles (id, username, full_name, role, is_active)
       VALUES ($1, $2, $3, 'user', TRUE)`,
      [userId, username, 'Tool Recovery Tester']
    )

    const catRes = await query('SELECT id FROM categories LIMIT 1')
    const catId = catRes.rows[0].id

    const toolRes = await query(
      `INSERT INTO tools (
         creator_id, category_id, name, slug, description, tool_type,
         provider, model, prompt_template, pricing_type, credits_per_run,
         is_published, is_approved
       )
       VALUES ($1, $2, $3, $4, $5, 'text', 'gemini', 'gemini-3.8-flash', 'Hello {input}', 'credits', 5, TRUE, TRUE)
       RETURNING id`,
      [userId, catId, `Recovery Tool ${Date.now()}`, `rec-tool-${Date.now()}`, 'Desc']
    )
    toolId = toolRes.rows[0].id
  })

  after(async () => {
    if (toolId) {
      await query('DELETE FROM tool_runs WHERE tool_id = $1', [toolId])
      await query('DELETE FROM tools WHERE id = $1', [toolId])
    }
    if (userId) {
      await query('DELETE FROM transactions WHERE user_id = $1', [userId])
      await query('DELETE FROM user_credits WHERE user_id = $1', [userId])
      await query('DELETE FROM profiles WHERE id = $1', [userId])
    }
    await pool.end()
  })

  it('3.1 recoverStaleToolRuns ignores active/recent tool runs', async () => {
    // Insert a recent running tool run (created 1 minute ago)
    const runRes = await query(
      `INSERT INTO tool_runs (tool_id, user_id, inputs, status, created_at)
       VALUES ($1, $2, '{}', 'running', NOW() - interval '1 minute')
       RETURNING id`,
      [toolId, userId]
    )
    const runId = runRes.rows[0].id

    const recovered = await recoverStaleToolRuns(10)
    assert.equal(recovered, 0)

    const check = await query('SELECT status FROM tool_runs WHERE id = $1', [runId])
    assert.equal(check.rows[0].status, 'running')

    await query('DELETE FROM tool_runs WHERE id = $1', [runId])
  })

  it('3.2 recoverStaleToolRuns recovers stale running tool run and refunds credits atomically', async () => {
    // 1. Ensure user has initial credits (e.g. 50), then deduct 5 credits for a run
    await creditService.ensureUserCredits(userId)
    const initialBal = await creditService.getBalance(userId)

    // Insert a stale running tool run (created 25 minutes ago)
    const runRes = await query(
      `INSERT INTO tool_runs (tool_id, user_id, inputs, status, created_at)
       VALUES ($1, $2, '{}', 'running', NOW() - interval '25 minutes')
       RETURNING id`,
      [toolId, userId]
    )
    const runId = runRes.rows[0].id

    // Deduct 5 credits for this tool run
    await creditService.deductCredits(userId, 5, { toolId, toolRunId: runId })
    const balAfterDeduct = await creditService.getBalance(userId)
    assert.equal(balAfterDeduct, initialBal - 5)

    // 2. Execute recovery
    const recoveredCount = await recoverStaleToolRuns(10)
    assert.ok(recoveredCount >= 1)

    // 3. Verify tool_runs updated to failed
    const check = await query('SELECT status, error_msg FROM tool_runs WHERE id = $1', [runId])
    assert.equal(check.rows[0].status, 'failed')
    assert.ok(check.rows[0].error_msg.includes('interrupted'))

    // 4. Verify credits refunded back to initial balance
    const balAfterRecovery = await creditService.getBalance(userId)
    assert.equal(balAfterRecovery, initialBal)

    // 5. Verify refund transaction logged
    const txCheck = await query(
      `SELECT status, amount FROM transactions WHERE tool_run_id = $1 AND status = 'refunded'`,
      [runId]
    )
    assert.equal(txCheck.rows.length, 1)
    assert.equal(Number(txCheck.rows[0].amount), 5)

    // Clean up
    await query('DELETE FROM tool_runs WHERE id = $1', [runId])
  })

  it('3.3 Repeated recovery attempts are completely idempotent', async () => {
    const recoveredAgain = await recoverStaleToolRuns(10)
    assert.equal(recoveredAgain, 0)
  })
})
