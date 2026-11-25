import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import {
  startTestServer,
  request,
  createTestUser,
  deleteTestUser,
} from './helpers/testApp.js'
import { query } from '../src/config/database.js'
import { isOperational, getProvider } from '../src/services/ai/ProviderRegistry.js'

describe('Provider Guard & Schema Validation Suite', () => {
  let serverInstance
  let baseUrl
  let creatorUser
  let testToolId

  before(async () => {
    process.env.NODE_ENV = 'test'
    serverInstance = await startTestServer()
    baseUrl = serverInstance.baseUrl

    creatorUser = await createTestUser({ role: 'creator', prefix: 'prov_creator' })

    const catRes = await query('SELECT id FROM categories LIMIT 1')
    const catId = catRes.rows[0]?.id || 1

    const toolRes = await query(
      `INSERT INTO tools (creator_id, category_id, name, slug, description, tool_type, provider, model, prompt_template, input_schema, pricing_type, credits_per_run, is_published, is_approved)
       VALUES ($1, $2, 'Operational Gemini Tool', $3, 'A valid operational tool', 'text', 'gemini', 'gemini-2.5-flash', 'Template {{q}}', '[{"name":"q","type":"text","required":true}]'::jsonb, 'free', 0, TRUE, TRUE)
       RETURNING id`,
      [creatorUser.id, catId, `prov-gemini-${Date.now()}`]
    )
    testToolId = toolRes.rows[0].id
  })

  after(async () => {
    if (testToolId) {
      await query('DELETE FROM tools WHERE id = $1', [testToolId])
    }
    if (creatorUser) await deleteTestUser(creatorUser.id)
    if (serverInstance) await serverInstance.close()
  })

  it('4.1 ProviderRegistry correctly identifies operational vs stub providers', () => {
    assert.equal(isOperational('gemini'), true)
    assert.equal(isOperational('openai'), false)
    assert.equal(isOperational('anthropic'), false)
    assert.equal(isOperational('unknown'), false)
  })

  it('4.2 ProviderRegistry.getProvider throws 422 for non-operational providers', () => {
    assert.throws(
      () => {
        getProvider('openai')
      },
      (err) => {
        assert.equal(err.status, 422)
        assert.equal(err.code, 'PROVIDER_NOT_OPERATIONAL')
        assert.match(err.message, /openai.*not yet operational/i)
        return true
      }
    )

    // Gemini provider resolves successfully
    const gemini = getProvider('gemini')
    assert.ok(gemini)
    assert.equal(typeof gemini.run, 'function')
  })

  it('4.3 Rejects tool creation with non-operational provider at schema level (422)', async () => {
    const res = await request(baseUrl, '/api/tools', {
      method: 'POST',
      token: creatorUser.token,
      body: {
        name: 'OpenAI Test Tool',
        description: 'Should fail at schema validation',
        tool_type: 'text',
        provider: 'openai',
        model: 'gpt-4o',
        prompt_template: 'Hello {{input}}',
        input_schema: [{ name: 'input', type: 'text', required: true }],
        pricing_type: 'free',
      },
    })

    assert.equal(res.status, 422)
    assert.match(JSON.stringify(res.data), /provider.*not currently supported|gemini/i)
  })

  it('4.4 Rejects tool update with non-operational provider at schema level (422)', async () => {
    const res = await request(baseUrl, `/api/tools/${testToolId}`, {
      method: 'PATCH',
      token: creatorUser.token,
      body: {
        provider: 'openai',
        model: 'gpt-4o',
      },
    })

    assert.equal(res.status, 422)
    assert.match(JSON.stringify(res.data), /provider.*not currently supported|gemini/i)
  })

  it('4.5 Rejects agent creation with non-operational provider at schema level (422)', async () => {
    const res = await request(baseUrl, '/api/agents', {
      method: 'POST',
      token: creatorUser.token,
      body: {
        name: 'OpenAI Agent',
        description: 'Should fail because provider is not supported',
        provider: 'openai',
        model_name: 'gpt-4o',
        system_prompt: 'System prompt instructions',
        capabilities: [],
      },
    })

    assert.equal(res.status, 422)
    assert.match(JSON.stringify(res.data), /gemini/i)
  })
})
