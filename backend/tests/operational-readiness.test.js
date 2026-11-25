import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startTestServer, request } from './helpers/testApp.js'
import { validateEnv } from '../src/config/env.js'
import { sanitizeLogString, sanitizeLogObject, errorHandler } from '../src/middleware/errorHandler.js'
import { agentExecutionService } from '../src/services/AgentExecutionService.js'
import { recoverStaleRuns } from '../src/services/WorkflowOrchestrator.js'

describe('Operational Readiness & Health Probes Suite', () => {
  let serverInstance
  let baseUrl

  before(async () => {
    serverInstance = await startTestServer()
    baseUrl = serverInstance.baseUrl
  })

  after(async () => {
    if (serverInstance?.close) await serverInstance.close()
  })

  it('5.1 GET /health returns 200 with status ok (backward compatibility)', async () => {
    const res = await request(baseUrl, '/health')
    assert.equal(res.status, 200)
    assert.equal(res.data.status, 'ok')
    assert.ok(res.data.timestamp)
  })

  it('5.2 GET /health/live returns 200 with process uptime', async () => {
    const res = await request(baseUrl, '/health/live')
    assert.equal(res.status, 200)
    assert.equal(res.data.status, 'ok')
    assert.equal(typeof res.data.uptime, 'number')
    assert.ok(res.data.uptime >= 0)
    assert.ok(res.data.timestamp)
  })

  it('5.3 GET /health/ready returns 200 and confirms database connectivity', async () => {
    const res = await request(baseUrl, '/health/ready')
    assert.equal(res.status, 200)
    assert.equal(res.data.status, 'ready')
    assert.equal(res.data.database, 'connected')
    assert.ok(res.data.timestamp)
  })

  it('5.4 Injects unique X-Request-Id header when incoming request has none', async () => {
    const res = await request(baseUrl, '/health')
    const reqId = res.headers.get('x-request-id')
    assert.ok(reqId, 'X-Request-Id header must be present')
    assert.match(reqId, /^[0-9a-f-]{36}$/i, 'Auto-generated request ID should be a UUIDv4')
  })

  it('5.5 Propagates client-supplied X-Request-Id header', async () => {
    const customId = 'client-trace-12345-abc'
    const res = await request(baseUrl, '/health', {
      headers: { 'x-request-id': customId },
    })
    const reqId = res.headers.get('x-request-id')
    assert.equal(reqId, customId)
  })
})

describe('Error Sanitization & Secret Masking Suite', () => {
  it('3.1 sanitizeLogString masks PostgreSQL connection credentials', () => {
    const raw = 'Failed to connect: postgresql://postgres:MySecretPassword123!@db.example.supabase.co:5432/postgres'
    const sanitized = sanitizeLogString(raw)
    assert.ok(!sanitized.includes('MySecretPassword123!'))
    assert.ok(sanitized.includes('[REDACTED]'))
    assert.ok(sanitized.includes('db.example.supabase.co'))
  })

  it('3.2 sanitizeLogString masks Bearer tokens and API keys', () => {
    const rawToken = 'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.secretpayload.sig'
    const rawGemini = 'API key invalid: AIzaSyD1234567890123456789012345678901'
    const rawSupabase = 'Key: sbp_mysecretprojecttoken123'

    const sanitizedToken = sanitizeLogString(rawToken)
    const sanitizedGemini = sanitizeLogString(rawGemini)
    const sanitizedSupabase = sanitizeLogString(rawSupabase)

    assert.ok(!sanitizedToken.includes('secretpayload'))
    assert.ok(sanitizedToken.includes('Bearer [REDACTED]'))

    assert.ok(!sanitizedGemini.includes('AIzaSyD1234567890123456789012345678901'))
    assert.ok(sanitizedGemini.includes('[REDACTED_GEMINI_KEY]'))

    assert.ok(!sanitizedSupabase.includes('sbp_mysecretprojecttoken123'))
    assert.ok(sanitizedSupabase.includes('[REDACTED_SUPABASE_KEY]'))
  })

  it('3.3 sanitizeLogObject masks sensitive object keys recursively', () => {
    const payload = {
      user: {
        id: '123',
        username: 'alice',
        password: 'SuperSecretUserPassword',
      },
      headers: {
        authorization: 'Bearer token-abc-xyz',
        cookie: 'session=secret-cookie-val',
      },
      config: {
        apiKey: 'AIzaSyPrivateGeminiKey',
        database_url: 'postgres://user:pass@host/db',
      },
      safeField: 'normal value',
    }

    const sanitized = sanitizeLogObject(payload)

    assert.equal(sanitized.safeField, 'normal value')
    assert.equal(sanitized.user.password, '[REDACTED]')
    assert.equal(sanitized.headers.authorization, '[REDACTED]')
    assert.equal(sanitized.headers.cookie, '[REDACTED]')
    assert.equal(sanitized.config.apiKey, '[REDACTED]')
    assert.equal(sanitized.config.database_url, '[REDACTED]')
  })

  it('3.4 Express errorHandler attaches requestId and masks 500 error in production', () => {
    const originalEnv = process.env.NODE_ENV
    try {
      process.env.NODE_ENV = 'production'

      let responseStatus = null
      let responseBody = null

      const mockReq = {
        id: 'trace-test-uuid-999',
        method: 'POST',
        originalUrl: '/api/test/fail',
        headers: {},
      }
      const mockRes = {
        status(s) {
          responseStatus = s
          return this
        },
        json(b) {
          responseBody = b
          return this
        },
      }

      const internalError = new Error('FATAL: connection terminated by foreign host at pg_connect')
      internalError.status = 500

      errorHandler(internalError, mockReq, mockRes, () => {})

      assert.equal(responseStatus, 500)
      assert.equal(responseBody.error, 'Internal server error')
      assert.equal(responseBody.requestId, 'trace-test-uuid-999')
      assert.ok(!JSON.stringify(responseBody).includes('pg_connect'))
    } finally {
      process.env.NODE_ENV = originalEnv
    }
  })
})

describe('Environment Schema Validation Suite', () => {
  it('4.1 validateEnv succeeds with all required variables present', () => {
    const valid = {
      PORT: '4000',
      NODE_ENV: 'test',
      FRONTEND_URL: 'http://localhost:5173',
      SUPABASE_URL: 'https://test-project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
      SUPABASE_ANON_KEY: 'test-anon-key',
      DATABASE_URL: 'postgresql://test:test@localhost:5432/testdb',
      GEMINI_API_KEY: 'test-gemini-key',
      TRUST_PROXY: '1',
    }

    const res = validateEnv(valid)
    assert.equal(res.success, true)
    assert.equal(res.data.PORT, '4000')
    assert.equal(res.data.TRUST_PROXY, '1')
  })

  it('4.2 validateEnv rejects configuration when required keys are missing', () => {
    const invalid = {
      PORT: '4000',
      // SUPABASE_URL missing
      // DATABASE_URL missing
      // GEMINI_API_KEY missing
    }

    const res = validateEnv(invalid)
    assert.equal(res.success, false)
    const formatted = res.error.format()
    assert.ok(formatted.SUPABASE_URL)
    assert.ok(formatted.DATABASE_URL)
    assert.ok(formatted.GEMINI_API_KEY)
  })
})

describe('Execution Recovery Handlers Suite', () => {
  it('7.1 AgentExecutionService.recoverStaleRuns executes safely against database', async () => {
    const count = await agentExecutionService.recoverStaleRuns(60)
    assert.equal(typeof count, 'number')
    assert.ok(count >= 0)
  })

  it('7.2 WorkflowOrchestrator.recoverStaleRuns executes safely against database', async () => {
    const count = await recoverStaleRuns(60)
    assert.equal(typeof count, 'number')
    assert.ok(count >= 0)
  })
})
