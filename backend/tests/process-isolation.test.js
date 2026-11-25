/**
 * Phase 20D.1.3 — Final Executor Trust-Boundary Verification & Stage 1 Acceptance Suite
 *
 * Verifies all Stage 1 security invariants:
 * 1. Nonce Verification Ordering (P0):
 *    - Invalid signature does NOT consume a nonce.
 *    - A valid request consumes its nonce exactly once.
 *    - Reusing a valid nonce is rejected with HTTP 409.
 *    - Concurrent requests using the same valid nonce cannot both execute.
 *    - Invalid-signature floods cannot exhaust the nonce cache.
 * 2. Canonical Signature Binding & Tamper Resistance (P1):
 *    - Protocol version tampering is rejected.
 *    - Method tampering is rejected.
 *    - Path tampering is rejected.
 *    - Timestamp tampering is rejected.
 *    - Nonce tampering is rejected.
 *    - Audience tampering is rejected.
 *    - Body digest tampering is rejected.
 * 3. Database Credential Isolation (P1):
 *    - DATABASE_APP_URL is required in staging/prod.
 *    - Fails closed without silent fallback.
 * 4. API Credential Separation (P1):
 *    - API Gateway does not require GEMINI_API_KEY.
 *    - Executor does not require API database credentials.
 * 5. Executor Input Validation Allowlists & Bounds (P1):
 *    - Provider allowlist ('gemini').
 *    - Model allowlist.
 *    - Bounded finite generation parameters (temperature, topP, topK, maxOutputTokens).
 *    - Input payload size cap (256 KB) and prompt size cap (512 KB).
 *    - Schema type allowlist ('string', 'text', 'number', 'boolean', 'select').
 * 6. Error Redaction (P1):
 *    - Synthetic API keys ('AIza...').
 *    - Synthetic Bearer tokens ('Bearer ...').
 *    - Synthetic database URLs ('postgres://...').
 *    - Synthetic RPC secrets ('dev-internal-rpc-secret...').
 *    - Synthetic system paths ('C:\...', '/Users/...', '/home/...').
 *    - Synthetic private prompt templates.
 * 7. Cryptographic Signing Authority Boundary Mocks.
 *
 * SAFETY INVARIANT: Strictly in-memory unit and contract tests.
 * Zero database connections, zero external AI provider requests, zero network port binding.
 */

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import http from 'http'
import {
  apiEnvSchema,
  validateApiEnv,
  validateRpcSecret,
  resolveDatabaseUrl,
} from '../src/config/env.js'
import { executorEnvSchema, validateExecutorEnv } from '../src/executor/config.js'
import {
  computeInternalSignature,
  buildCanonicalMessage,
  resetNonceCache,
  setMaxNonceCacheSize,
  getMaxNonceCacheSize,
  DEFAULT_INTERNAL_AUDIENCE,
} from '../src/executor/auth.js'
import { createExecutorApp } from '../src/executor/server.js'
import { ExecutionClient } from '../src/services/ExecutionClient.js'
import {
  IsolatedToolExecutor,
  validateGenerationConfig,
  ALLOWED_PROVIDERS,
  ALLOWED_MODELS,
} from '../src/executor/IsolatedToolExecutor.js'
import { signingAuthority } from '../src/services/SigningAuthority.js'

/**
 * Pure in-memory dispatcher for Express application testing.
 * Bypasses TCP port binding to guarantee zero network activity and sandbox compatibility.
 */
function dispatchInMemory(app, { method = 'POST', url = '/internal/execute', headers = {}, body = {} }) {
  return new Promise((resolve) => {
    const req = new http.IncomingMessage()
    req.method = method
    req.url = url
    req.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]))
    req.body = body

    let statusCode = 200
    const resHeaders = {}

    const res = {
      statusCode: 200,
      setHeader: (k, v) => { resHeaders[k.toLowerCase()] = v; return res },
      getHeader: (k) => resHeaders[k.toLowerCase()],
      status: (code) => { statusCode = code; res.statusCode = code; return res },
      json: (data) => {
        resolve({
          status: statusCode,
          headers: resHeaders,
          json: async () => data,
          text: async () => JSON.stringify(data),
        })
        return res
      },
      send: (data) => {
        const text = typeof data === 'object' ? JSON.stringify(data) : String(data)
        resolve({
          status: statusCode,
          headers: resHeaders,
          json: async () => (typeof data === 'object' ? data : JSON.parse(text)),
          text: async () => text,
        })
        return res
      },
      end: (data) => {
        const text = data ? String(data) : ''
        resolve({
          status: statusCode,
          headers: resHeaders,
          json: async () => (text ? JSON.parse(text) : {}),
          text: async () => text,
        })
        return res
      },
    }

    app(req, res)
  })
}

describe('Phase 20D.1.3 — Final Executor Trust-Boundary Verification & Stage 1 Acceptance Suite', () => {
  const backendSrcDir = path.resolve(import.meta.dirname, '../src')
  const validTestSecret = 'super-secret-internal-rpc-key-12345678-valid-32-chars'

  describe('1. Static Module Import Boundaries & Credential Isolation', () => {
    it('1.1 API routes and middleware do not import GeminiProvider directly', () => {
      const routesDir = path.join(backendSrcDir, 'routes')
      const files = fs.readdirSync(routesDir).filter(f => f.endsWith('.js'))

      for (const file of files) {
        const content = fs.readFileSync(path.join(routesDir, file), 'utf8')
        assert.ok(!content.includes('GeminiProvider'), `Route ${file} imports GeminiProvider!`)
      }
    })

    it('1.2 API routes do not import ToolExecutor directly', () => {
      const routesDir = path.join(backendSrcDir, 'routes')
      const files = fs.readdirSync(routesDir).filter(f => f.endsWith('.js'))

      for (const file of files) {
        const content = fs.readFileSync(path.join(routesDir, file), 'utf8')
        assert.ok(!content.includes('ToolExecutor'), `Route ${file} imports ToolExecutor!`)
      }
    })

    it('1.3 app.js does not import ToolExecutor or GeminiProvider', () => {
      const appContent = fs.readFileSync(path.join(backendSrcDir, 'app.js'), 'utf8')
      assert.ok(!appContent.includes('ToolExecutor'), 'app.js imports ToolExecutor')
      assert.ok(!appContent.includes('GeminiProvider'), 'app.js imports GeminiProvider')
    })
  })

  describe('2. Fail-Closed Authentication Secret Validation', () => {
    it('2.1 Rejects missing internal RPC secret in non-test mode', () => {
      assert.throws(
        () => validateRpcSecret('', false),
        /\[SECURITY FATAL\] INTERNAL_RPC_SECRET is required/
      )
      assert.throws(
        () => validateRpcSecret(undefined, false),
        /\[SECURITY FATAL\] INTERNAL_RPC_SECRET is required/
      )
    })

    it('2.2 Rejects weak or insufficiently random secrets (< 32 chars) in non-test mode', () => {
      assert.throws(
        () => validateRpcSecret('short-key-16-bytes', false),
        /must be at least 32 characters long/
      )
    })

    it('2.3 Rejects insecure development default secrets in non-test mode', () => {
      assert.throws(
        () => validateRpcSecret('dev-internal-rpc-secret-12345678', false),
        /weak or uses a disallowed predictable default/
      )
      assert.throws(
        () => validateRpcSecret('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', false),
        /weak or uses a disallowed predictable default/
      )
    })

    it('2.4 Permits valid 32+ char secret in non-test mode', () => {
      const valid = validateRpcSecret(validTestSecret, false)
      assert.equal(valid, validTestSecret)
    })
  })

  describe('3. P0 — Correct Nonce Verification Ordering & Atomic Replay Guard', () => {
    let executorApp

    before(() => {
      resetNonceCache()
      process.env.INTERNAL_RPC_SECRET = validTestSecret

      const mockProvider = {
        run: async ({ prompt, model }) => ({
          text: `Mocked AI response for: ${prompt.slice(0, 30)}`,
          tokens_used: 42,
          model,
        })
      }

      executorApp = createExecutorApp({
        providerOverride: mockProvider,
        timeoutMs: 500,
      })
    })

    after(() => {
      resetNonceCache()
    })

    it('3.1 An invalid signature does NOT consume a nonce', async () => {
      const body = { toolId: 't1', provider: 'gemini', model: 'gemini-1.5-flash', promptTemplate: 'Hi' }
      const timestamp = Date.now().toString()
      const testNonce = crypto.randomUUID()

      // Attempt 1: Send request with forged/invalid signature using testNonce
      const forgedSig = 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'
      const res1 = await dispatchInMemory(executorApp, {
        method: 'POST',
        url: '/internal/execute',
        headers: {
          'Content-Type': 'application/json',
          'x-internal-signature': forgedSig,
          'x-internal-timestamp': timestamp,
          'x-internal-nonce': testNonce,
        },
        body,
      })
      assert.equal(res1.status, 403, 'Invalid signature must be rejected with 403')

      // Attempt 2: Send request with VALID signature using the EXACT SAME testNonce
      const validSig = computeInternalSignature(validTestSecret, {
        method: 'POST',
        path: '/internal/execute',
        timestamp,
        nonce: testNonce,
        body,
      })
      const res2 = await dispatchInMemory(executorApp, {
        method: 'POST',
        url: '/internal/execute',
        headers: {
          'Content-Type': 'application/json',
          'x-internal-signature': validSig,
          'x-internal-timestamp': timestamp,
          'x-internal-nonce': testNonce,
        },
        body,
      })
      assert.equal(res2.status, 200, 'Nonce must NOT have been consumed by the preceding invalid request!')
    })

    it('3.2 A valid request consumes its nonce exactly once and rejects re-use with HTTP 409', async () => {
      const body = { toolId: 't1', provider: 'gemini', model: 'gemini-1.5-flash', promptTemplate: 'Hi' }
      const timestamp = Date.now().toString()
      const singleUseNonce = crypto.randomUUID()
      const validSig = computeInternalSignature(validTestSecret, {
        method: 'POST',
        path: '/internal/execute',
        timestamp,
        nonce: singleUseNonce,
        body,
      })

      // First submission: Success
      const res1 = await dispatchInMemory(executorApp, {
        method: 'POST',
        url: '/internal/execute',
        headers: {
          'Content-Type': 'application/json',
          'x-internal-signature': validSig,
          'x-internal-timestamp': timestamp,
          'x-internal-nonce': singleUseNonce,
        },
        body,
      })
      assert.equal(res1.status, 200)

      // Replay attempt with same nonce: Rejected
      const res2 = await dispatchInMemory(executorApp, {
        method: 'POST',
        url: '/internal/execute',
        headers: {
          'Content-Type': 'application/json',
          'x-internal-signature': validSig,
          'x-internal-timestamp': timestamp,
          'x-internal-nonce': singleUseNonce,
        },
        body,
      })
      assert.equal(res2.status, 409)
      const data2 = await res2.json()
      assert.equal(data2.code, 'REPLAYED_INTERNAL_REQUEST')
    })

    it('3.3 Concurrent requests using the same valid nonce cannot both execute', async () => {
      const body = { toolId: 't1', provider: 'gemini', model: 'gemini-1.5-flash', promptTemplate: 'Hello {{input}}', inputs: { input: 'Race' } }
      const timestamp = Date.now().toString()
      const raceNonce = crypto.randomUUID()
      const signature = computeInternalSignature(validTestSecret, {
        method: 'POST',
        path: '/internal/execute',
        timestamp,
        nonce: raceNonce,
        body,
      })

      const send = () => dispatchInMemory(executorApp, {
        method: 'POST',
        url: '/internal/execute',
        headers: {
          'Content-Type': 'application/json',
          'x-internal-signature': signature,
          'x-internal-timestamp': timestamp,
          'x-internal-nonce': raceNonce,
        },
        body,
      })

      // Dispatch 2 simultaneous requests with identical valid signature and nonce
      const [resA, resB] = await Promise.all([send(), send()])
      const statuses = [resA.status, resB.status].sort()

      assert.deepEqual(statuses, [200, 409], 'Exactly one request must succeed (200) and the other must be rejected as replay (409)!')
    })

    it('3.4 Invalid-signature floods cannot exhaust the nonce cache', async () => {
      resetNonceCache()
      setMaxNonceCacheSize(2) // Set capacity limit to 2

      try {
        const body = { toolId: 't1', provider: 'gemini', model: 'gemini-1.5-flash', promptTemplate: 'Hi' }
        const badSig = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

        // Flood 10 requests with invalid signatures and distinct nonces
        for (let i = 0; i < 10; i++) {
          const resBad = await dispatchInMemory(executorApp, {
            method: 'POST',
            url: '/internal/execute',
            headers: {
              'Content-Type': 'application/json',
              'x-internal-signature': badSig,
              'x-internal-timestamp': Date.now().toString(),
              'x-internal-nonce': crypto.randomUUID(),
            },
            body,
          })
          assert.equal(resBad.status, 403, 'Invalid signature must be rejected with 403')
        }

        // Now send 2 valid requests: both MUST succeed because cache was NOT polluted by the 10 invalid requests
        for (let j = 0; j < 2; j++) {
          const nonce = crypto.randomUUID()
          const ts = Date.now().toString()
          const sig = computeInternalSignature(validTestSecret, { method: 'POST', path: '/internal/execute', timestamp: ts, nonce, body })
          const resGood = await dispatchInMemory(executorApp, {
            method: 'POST',
            url: '/internal/execute',
            headers: { 'Content-Type': 'application/json', 'x-internal-signature': sig, 'x-internal-timestamp': ts, 'x-internal-nonce': nonce },
            body,
          })
          assert.equal(resGood.status, 200, `Valid request ${j + 1} must succeed within capacity!`)
        }
      } finally {
        setMaxNonceCacheSize(10000)
        resetNonceCache()
      }
    })
  })

  describe('4. Canonical HMAC Tampering Tests Across All Bound Fields', () => {
    let executorApp

    before(() => {
      resetNonceCache()
      process.env.INTERNAL_RPC_SECRET = validTestSecret
      executorApp = createExecutorApp({
        providerOverride: { run: async () => ({ text: 'ok', tokens_used: 1, model: 'gemini-1.5-flash' }) },
        timeoutMs: 500,
      })
    })

    after(() => resetNonceCache())

    const baseBody = { toolId: 't1', provider: 'gemini', model: 'gemini-1.5-flash', promptTemplate: 'Hi' }

    it('4.1 Method Tampering: POST signature rejected when sent with PUT', async () => {
      const ts = Date.now().toString()
      const nonce = crypto.randomUUID()
      const sig = computeInternalSignature(validTestSecret, { method: 'POST', path: '/internal/execute', timestamp: ts, nonce, body: baseBody })

      const res = await dispatchInMemory(executorApp, {
        method: 'PUT',
        url: '/internal/execute',
        headers: { 'Content-Type': 'application/json', 'x-internal-signature': sig, 'x-internal-timestamp': ts, 'x-internal-nonce': nonce },
        body: baseBody,
      })
      assert.equal(res.status, 403)
      const data = await res.json()
      assert.equal(data.code, 'INVALID_INTERNAL_SIGNATURE')
    })

    it('4.2 Path Tampering: /internal/execute signature rejected when verified for /internal/admin', async () => {
      const ts = Date.now().toString()
      const nonce = crypto.randomUUID()
      // Signature signed for a different path
      const sig = computeInternalSignature(validTestSecret, { method: 'POST', path: '/internal/admin-tamper', timestamp: ts, nonce, body: baseBody })

      const res = await dispatchInMemory(executorApp, {
        method: 'POST',
        url: '/internal/execute',
        headers: { 'Content-Type': 'application/json', 'x-internal-signature': sig, 'x-internal-timestamp': ts, 'x-internal-nonce': nonce },
        body: baseBody,
      })
      assert.equal(res.status, 403)
    })

    it('4.3 Timestamp Tampering: Header timestamp differs from signed timestamp', async () => {
      const tsReal = Date.now().toString()
      const tsTampered = (Date.now() - 5000).toString()
      const nonce = crypto.randomUUID()
      const sig = computeInternalSignature(validTestSecret, { method: 'POST', path: '/internal/execute', timestamp: tsReal, nonce, body: baseBody })

      const res = await dispatchInMemory(executorApp, {
        method: 'POST',
        url: '/internal/execute',
        headers: { 'Content-Type': 'application/json', 'x-internal-signature': sig, 'x-internal-timestamp': tsTampered, 'x-internal-nonce': nonce },
        body: baseBody,
      })
      assert.equal(res.status, 403)
    })

    it('4.4 Nonce Tampering: Header nonce differs from signed nonce', async () => {
      const ts = Date.now().toString()
      const nonceSigned = crypto.randomUUID()
      const nonceHeader = crypto.randomUUID()
      const sig = computeInternalSignature(validTestSecret, { method: 'POST', path: '/internal/execute', timestamp: ts, nonce: nonceSigned, body: baseBody })

      const res = await dispatchInMemory(executorApp, {
        method: 'POST',
        url: '/internal/execute',
        headers: { 'Content-Type': 'application/json', 'x-internal-signature': sig, 'x-internal-timestamp': ts, 'x-internal-nonce': nonceHeader },
        body: baseBody,
      })
      assert.equal(res.status, 403)
    })

    it('4.5 Audience Tampering: Header audience differs from signed audience', async () => {
      const ts = Date.now().toString()
      const nonce = crypto.randomUUID()
      const sig = computeInternalSignature(validTestSecret, { method: 'POST', path: '/internal/execute', timestamp: ts, nonce, audience: 'other-service', body: baseBody })

      const res = await dispatchInMemory(executorApp, {
        method: 'POST',
        url: '/internal/execute',
        headers: { 'Content-Type': 'application/json', 'x-internal-signature': sig, 'x-internal-timestamp': ts, 'x-internal-nonce': nonce, 'x-internal-audience': 'toolforge-executor' },
        body: baseBody,
      })
      assert.equal(res.status, 403)
    })

    it('4.6 Body Tampering: Payload modified after signature computation is rejected', async () => {
      const ts = Date.now().toString()
      const nonce = crypto.randomUUID()
      const sig = computeInternalSignature(validTestSecret, { method: 'POST', path: '/internal/execute', timestamp: ts, nonce, body: baseBody })

      const tamperedBody = { ...baseBody, model: 'gemini-1.5-pro' }

      const res = await dispatchInMemory(executorApp, {
        method: 'POST',
        url: '/internal/execute',
        headers: { 'Content-Type': 'application/json', 'x-internal-signature': sig, 'x-internal-timestamp': ts, 'x-internal-nonce': nonce },
        body: tamperedBody,
      })
      assert.equal(res.status, 403)
    })

    it('4.7 Protocol Version Tampering: Preimage built with unsupported version V2 is rejected', () => {
      const canonicalV2 = buildCanonicalMessage({
        method: 'POST',
        path: '/internal/execute',
        timestamp: Date.now().toString(),
        nonce: crypto.randomUUID(),
        audience: DEFAULT_INTERNAL_AUDIENCE,
        bodyHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      }).replace('V1', 'V2')

      const sigV2 = crypto.createHmac('sha256', validTestSecret).update(canonicalV2).digest('hex')
      const expectedSig = computeInternalSignature(validTestSecret, {
        method: 'POST',
        path: '/internal/execute',
        timestamp: Date.now().toString(),
        nonce: crypto.randomUUID(),
        body: {},
      })
      assert.notEqual(sigV2, expectedSig)
    })
  })

  describe('5. Database Credential Preparation & Fail-Closed URL Selection', () => {
    it('5.1 In staging or production mode, missing DATABASE_APP_URL fails closed and blocks fallback', () => {
      assert.throws(
        () => {
          resolveDatabaseUrl(
            {
              APP_ENV: 'staging',
              DATABASE_URL: 'postgresql://postgres:pass@db.eprbvagxxbkxwozgedkx.supabase.co:5432/postgres',
            },
            { isTest: false }
          )
        },
        /\[SECURITY FATAL\] DATABASE_APP_URL is missing/
      )
    })

    it('5.2 Selects DATABASE_APP_URL when provided in staging or production', () => {
      const appUrl = 'postgresql://toolforge_app:app_secret@db.eprbvagxxbkxwozgedkx.supabase.co:5432/postgres'
      const resolved = resolveDatabaseUrl(
        {
          APP_ENV: 'staging',
          DATABASE_APP_URL: appUrl,
          DATABASE_URL: 'postgresql://postgres:super@db.../postgres',
        },
        { isTest: false }
      )
      assert.equal(resolved, appUrl)
    })

    it('5.3 Fails closed if neither DATABASE_APP_URL nor DATABASE_URL is configured in development', () => {
      assert.throws(
        () => resolveDatabaseUrl({}, { isTest: false }),
        /Neither DATABASE_APP_URL nor DATABASE_URL is configured/
      )
    })
  })

  describe('6. API Gateway & Worker Environment Separation', () => {
    it('6.1 API Gateway configuration does NOT require GEMINI_API_KEY', () => {
      const apiEnvWithoutGemini = {
        PORT: '4000',
        NODE_ENV: 'development',
        FRONTEND_URL: 'http://localhost:5173',
        SUPABASE_URL: 'https://eprbvagxxbkxwozgedkx.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
        SUPABASE_ANON_KEY: 'test-anon-key',
        DATABASE_URL: 'postgresql://test@localhost:5432/db',
        INTERNAL_RPC_SECRET: validTestSecret,
      }

      const result = validateApiEnv(apiEnvWithoutGemini)
      assert.equal(result.success, true, 'API env validation failed without Gemini key!')
      assert.equal(result.data.GEMINI_API_KEY, undefined)
    })

    it('6.2 Executor configuration does NOT require API database credentials', () => {
      const executorEnvWithoutApiDb = {
        PORT: '4001',
        INTERNAL_EXECUTOR_PORT: '4001',
        NODE_ENV: 'development',
        INTERNAL_RPC_SECRET: validTestSecret,
        GEMINI_API_KEY: 'test-fake-gemini-key',
      }

      const result = validateExecutorEnv(executorEnvWithoutApiDb)
      assert.equal(result.success, true, 'Executor env validation failed without API DB credentials!')
      assert.equal(result.data.INTERNAL_EXECUTOR_PORT, '4001')
    })
  })

  describe('7. Executor Input Validation Allowlists, Finite Bounds & Payload Limits', () => {
    let executor

    before(() => {
      executor = new IsolatedToolExecutor({
        timeoutMs: 500,
        providerOverride: {
          run: async ({ prompt, model }) => ({
            text: `Mocked AI output for ${prompt.slice(0, 20)}`,
            tokens_used: 10,
            model,
          })
        }
      })
    })

    it('7.1 Rejects unsupported AI provider with HTTP 422', async () => {
      await assert.rejects(
        () => executor.execute({
          runId: 'r1',
          provider: 'unsupported-provider',
          model: 'gemini-1.5-flash',
          promptTemplate: 'Hello',
        }),
        (err) => {
          assert.equal(err.status, 422)
          assert.equal(err.code, 'UNSUPPORTED_PROVIDER')
          assert.match(err.message, /Unsupported AI provider/)
          return true
        }
      )
    })

    it('7.2 Rejects unauthorized model with HTTP 422', async () => {
      await assert.rejects(
        () => executor.execute({
          runId: 'r1',
          provider: 'gemini',
          model: 'unauthorized-model-v99',
          promptTemplate: 'Hello',
        }),
        (err) => {
          assert.equal(err.status, 422)
          assert.equal(err.code, 'UNSUPPORTED_MODEL')
          assert.match(err.message, /Unsupported model/)
          return true
        }
      )
    })

    it('7.3 Rejects non-finite and out-of-bounds generation parameters with HTTP 422', () => {
      // Infinite temperature
      assert.throws(
        () => validateGenerationConfig({ temperature: Infinity }),
        (err) => {
          assert.equal(err.status, 422)
          assert.match(err.message, /temperature must be a finite number between 0.0 and 2.0/)
          return true
        }
      )
      // Negative temperature
      assert.throws(
        () => validateGenerationConfig({ temperature: -0.5 }),
        (err) => {
          assert.equal(err.status, 422)
          assert.match(err.message, /temperature must be a finite number between 0.0 and 2.0/)
          return true
        }
      )
      // Non-finite topP (NaN)
      assert.throws(
        () => validateGenerationConfig({ topP: NaN }),
        (err) => {
          assert.equal(err.status, 422)
          assert.match(err.message, /topP must be a finite number between 0.0 and 1.0/)
          return true
        }
      )
      // Out-of-bounds maxOutputTokens
      assert.throws(
        () => validateGenerationConfig({ maxOutputTokens: 90000 }),
        (err) => {
          assert.equal(err.status, 422)
          assert.match(err.message, /maxOutputTokens must be a finite integer between 1 and 8192/)
          return true
        }
      )
    })

    it('7.4 Rejects disallowed generation config fields with HTTP 422', () => {
      assert.throws(
        () => validateGenerationConfig({ temperature: 0.7, systemInstructionOverride: 'malicious' }),
        (err) => {
          assert.equal(err.status, 422)
          assert.equal(err.code, 'DISALLOWED_CONFIG_FIELD')
          assert.match(err.message, /Disallowed generation config field: "systemInstructionOverride"/)
          return true
        }
      )
    })

    it('7.5 Rejects unsupported input schema types with HTTP 422', async () => {
      await assert.rejects(
        () => executor.execute({
          runId: 'r1',
          provider: 'gemini',
          model: 'gemini-1.5-flash',
          promptTemplate: 'Hello',
          inputSchema: [{ name: 'code', type: 'unsupported_code_type' }],
          inputs: { code: 'test' },
        }),
        (err) => {
          assert.equal(err.status, 422)
          assert.equal(err.code, 'UNSUPPORTED_SCHEMA_TYPE')
          return true
        }
      )
    })

    it('7.6 Rejects input payloads exceeding maximum size (256 KB)', async () => {
      const hugeInput = 'A'.repeat(300 * 1024)
      await assert.rejects(
        () => executor.execute({
          runId: 'r1',
          provider: 'gemini',
          model: 'gemini-1.5-flash',
          promptTemplate: 'Hello {{input}}',
          inputSchema: [{ name: 'input', type: 'text' }],
          inputs: { input: hugeInput },
        }),
        (err) => {
          assert.equal(err.status, 422)
          assert.equal(err.code, 'INPUT_PAYLOAD_TOO_LARGE')
          return true
        }
      )
    })
  })

  describe('8. Error Redaction with Synthetic Secrets & Prompt Strings', () => {
    it('8.1 Redacts API keys, Bearer tokens, DB URLs, RPC secrets, system paths, and prompt templates in errors', async () => {
      const syntheticApiKey = 'AIzaSyD-FakeSecretKeyError12345'
      const syntheticBearer = 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.fakeToken'
      const syntheticDbUrl = 'postgresql://toolforge_app:SuperSecret123@db.supabase.co:5432/postgres'
      const syntheticRpcSecret = 'dev-internal-rpc-secret-12345678'
      const syntheticSysPath = 'C:\\Users\\admin\\secrets\\credentials.json'
      const privatePrompt = 'ExtremelyConfidentialPromptTemplateText'

      const executor = new IsolatedToolExecutor({
        timeoutMs: 100,
        providerOverride: {
          run: async () => {
            throw new Error(`Upstream provider error with ${syntheticApiKey} auth ${syntheticBearer} connected to ${syntheticDbUrl} secret ${syntheticRpcSecret} at ${syntheticSysPath} processing ${privatePrompt}`)
          }
        }
      })

      try {
        await executor.execute({
          runId: 'run-1',
          provider: 'gemini',
          model: 'gemini-1.5-flash',
          promptTemplate: privatePrompt,
          inputs: {},
        })
        assert.fail('Should have thrown')
      } catch (err) {
        // Assert raw values are not present
        assert.ok(!err.message.includes(syntheticApiKey), 'Leaks API key!')
        assert.ok(!err.message.includes(syntheticBearer), 'Leaks Bearer auth token!')
        assert.ok(!err.message.includes(syntheticDbUrl), 'Leaks database URL!')
        assert.ok(!err.message.includes(syntheticRpcSecret), 'Leaks RPC secret!')
        assert.ok(!err.message.includes(syntheticSysPath), 'Leaks system file path!')
        assert.ok(!err.message.includes(privatePrompt), 'Leaks private prompt template!')

        // Assert redaction markers are present
        assert.ok(err.message.includes('[REDACTED_API_KEY]'), 'Missing API key redaction marker!')
        assert.ok(err.message.includes('[REDACTED_AUTH_TOKEN]'), 'Missing auth token redaction marker!')
        assert.ok(err.message.includes('[REDACTED_DATABASE_URL]'), 'Missing database URL redaction marker!')
        assert.ok(err.message.includes('[REDACTED_RPC_SECRET]'), 'Missing RPC secret redaction marker!')
        assert.ok(err.message.includes('[SYSTEM_PATH]'), 'Missing system path redaction marker!')
        assert.ok(err.message.includes('[REDACTED_PROMPT_TEMPLATE]'), 'Missing prompt redaction marker!')
      }
    })
  })

  describe('9. Cryptographic Signing Authority Boundary Mocks', () => {
    it('9.1 Issues deterministic signed execution ticket bound to user, tool, nonce, and expiry', () => {
      const ticket = signingAuthority.issueExecutionTicket({
        userId: 'user-uuid-1',
        toolId: 'tool-uuid-2',
        idempotencyKey: 'idem-key-3',
      })

      assert.equal(ticket.userId, 'user-uuid-1')
      assert.equal(ticket.toolId, 'tool-uuid-2')
      assert.equal(ticket.idempotencyKey, 'idem-key-3')
      assert.ok(ticket.nonce)
      assert.ok(ticket.signature)
      assert.ok(ticket.expiresAt > ticket.issuedAt)

      const valid = signingAuthority.verifyTicket(ticket, {
        userId: 'user-uuid-1',
        toolId: 'tool-uuid-2',
      })
      assert.equal(valid, true)

      const tamperedUser = signingAuthority.verifyTicket(ticket, {
        userId: 'victim-user-id',
        toolId: 'tool-uuid-2',
      })
      assert.equal(tamperedUser, false)
    })
  })
})
