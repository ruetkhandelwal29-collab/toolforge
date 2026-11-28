/**
 * Phase 20D.5.1 — Runtime Configuration & Dual-Process Startup Test Suite
 *
 * Verifies all Phase 20D.5.1 requirements:
 * 1. RPC secret validation (format, entropy, length >= 32, blacklist, test-mode fallback).
 * 2. Importing executor configuration without triggering API database environment validation.
 * 3. Executor health checking (success, unavailable/refused, timeout, invalid response).
 * 4. API health endpoints (/health/live liveness, /health/ready multi-dependency readiness & redaction).
 * 5. Dual-process startup supervisor (startup ordering, timeout, failure teardown, signal shutdown).
 *
 * SAFETY INVARIANT:
 * Strictly in-memory unit tests with local mocks and test doubles.
 * Zero database connections, zero external network calls, zero credential file reads.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import http from 'http'
import fs from 'fs'
import path from 'path'
import os from 'os'
import {
  validateRpcSecret,
  isTestExecution,
  DISALLOWED_INSECURE_RPC_SECRETS,
} from '../src/config/rpcSecret.js'
import { executorEnvSchema, validateExecutorEnv } from '../src/executor/config.js'
import { checkExecutorHealth, ExecutionClient } from '../src/services/ExecutionClient.js'
import {
  resolveTargetEnvFile,
  resolveSupervisorConfig,
  waitForExecutorHealth,
  Supervisor,
} from '../scripts/dev-runner.js'
import app from '../src/app.js'
import * as dbModule from '../src/config/database.js'
import { pool } from '../src/config/database.js'
import { executionClient } from '../src/services/ExecutionClient.js'
import { startServer } from '../server.js'

/**
 * Pure in-memory dispatcher for Express application testing.
 * Bypasses TCP port binding to guarantee zero network activity.
 */
function dispatchInMemory(appInstance, { method = 'GET', url = '/health', headers = {}, body = {} } = {}) {
  return new Promise((resolve) => {
    const req = new http.IncomingMessage()
    req.method = method
    req.url = url
    req.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]))
    req.body = body
    req.socket = { remoteAddress: '127.0.0.1', destroy: () => {} }
    req.connection = req.socket

    let statusCode = 200
    const resHeaders = {}

    const res = {
      statusCode: 200,
      setHeader: (k, v) => { resHeaders[k.toLowerCase()] = v; return res },
      getHeader: (k) => resHeaders[k.toLowerCase()],
      hasHeader: (k) => k.toLowerCase() in resHeaders,
      removeHeader: (k) => { delete resHeaders[k.toLowerCase()] },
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

    appInstance(req, res)
  })
}

// Helper to create mock EventEmitter process with correct ChildProcess semantics.
//
// SEMANTICS (matches Node.js ChildProcess):
//   kill(sig)       — sets killed=true (signal SENT), does NOT set exitCode or emit 'exit'.
//                     Real processes may still be running after kill() returns.
//   simulateExit()  — test helper: sets exitCode/signalCode and emits 'exit', simulating
//                     actual OS process termination.
//
// Tests that need a process to exit when signaled should override kill() to also
// call this.simulateExit(), as real cooperative processes do.
function createMockProcess(name) {
  const listeners = {}
  const mock = {
    name,
    pid: null,
    killed: false,
    exitCode: null,
    signalCode: null,
    stdout: { on: () => {} },
    stderr: { on: () => {} },
    on: (event, fn) => {
      listeners[event] = listeners[event] || []
      listeners[event].push(fn)
    },
    once: (event, fn) => {
      listeners[event] = listeners[event] || []
      listeners[event].push((...args) => {
        const idx = listeners[event].indexOf(fn)
        if (idx >= 0) listeners[event].splice(idx, 1)
        fn(...args)
      })
    },
    removeListener: (event, fn) => {
      if (!listeners[event]) return
      const idx = listeners[event].indexOf(fn)
      if (idx >= 0) listeners[event].splice(idx, 1)
    },
    emit: (event, ...args) => {
      for (const fn of (listeners[event] || [])) fn(...args)
    },
    // kill() correctly models signal-sent semantics: sets killed=true but does NOT exit.
    kill: function (sig = 'SIGTERM') {
      this.killed = true
      // Does NOT set exitCode / signalCode / emit 'exit' — caller must call simulateExit() separately.
    },
    // Test helper: simulates actual OS process termination (exit event fires).
    simulateExit: function (code = 0, sig = null) {
      this.exitCode = code
      this.signalCode = sig
      this.emit('exit', code, sig)
    },
  }
  return mock
}

describe('Phase 20D.5.1 — Runtime Configuration & Dual-Process Startup', () => {

  describe('1. RPC Secret Validation (src/config/rpcSecret.js)', () => {
    it('1.1 Rejects missing, empty, or whitespace-only secret in non-test mode', () => {
      assert.throws(
        () => validateRpcSecret(undefined, false),
        /\[SECURITY FATAL\] INTERNAL_RPC_SECRET is required/
      )
      assert.throws(
        () => validateRpcSecret('', false),
        /\[SECURITY FATAL\] INTERNAL_RPC_SECRET is required/
      )
      assert.throws(
        () => validateRpcSecret('   ', false),
        /\[SECURITY FATAL\] INTERNAL_RPC_SECRET is required/
      )
    })

    it('1.2 Rejects secrets shorter than 32 characters in non-test mode', () => {
      assert.throws(
        () => validateRpcSecret('short-secret-123', false),
        /\[SECURITY FATAL\] INTERNAL_RPC_SECRET must be at least 32 characters long/
      )
    })

    it('1.3 Rejects known insecure defaults in non-test mode', () => {
      for (const badSecret of DISALLOWED_INSECURE_RPC_SECRETS) {
        assert.throws(
          () => validateRpcSecret(badSecret, false),
          /\[SECURITY FATAL\]/
        )
      }
    })

    it('1.4 Rejects repetitive single-character secrets in non-test mode', () => {
      assert.throws(
        () => validateRpcSecret('a'.repeat(32), false),
        /\[SECURITY FATAL\] INTERNAL_RPC_SECRET is weak or uses a disallowed predictable default/
      )
    })

    it('1.5 Accepts valid high-entropy 32+ character secrets in non-test mode', () => {
      const validSecret = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
      const result = validateRpcSecret(validSecret, false)
      assert.equal(result, validSecret)
    })

    it('1.6 Returns safe mock fallback in test mode when secret is omitted', () => {
      const fallback = validateRpcSecret(undefined, true)
      assert.equal(fallback, 'test-internal-rpc-secret-32-chars-long-abc')
    })

    it('1.7 Correctly detects test execution environment via isTestExecution', () => {
      assert.equal(isTestExecution({ NODE_ENV: 'test' }), true)
      assert.equal(isTestExecution({ NODE_ENV: 'production' }), false)
    })
  })

  describe('2. Isolated Executor Configuration Import Boundary', () => {
    it('2.1 Validates executor configuration without requiring database credentials', () => {
      // Raw environment containing ONLY executor variables (ZERO database credentials)
      const isolatedEnv = {
        PORT: '4001',
        INTERNAL_EXECUTOR_PORT: '4001',
        NODE_ENV: 'test',
        INTERNAL_RPC_SECRET: 'test-internal-rpc-secret-32-chars-long-abc',
        GEMINI_API_KEY: 'test-gemini-key',
      }

      const result = validateExecutorEnv(isolatedEnv)
      assert.equal(result.success, true)
      assert.equal(result.data.INTERNAL_EXECUTOR_PORT, '4001')
      assert.equal(result.data.GEMINI_API_KEY, 'test-gemini-key')
      // Confirms database credentials are not required by executor
      assert.equal(result.data.DATABASE_URL, undefined)
      assert.equal(result.data.SUPABASE_SERVICE_ROLE_KEY, undefined)
    })
  })

  describe('3. Reusable Executor Health Check Method (ExecutionClient.js)', () => {
    it('3.1 checkExecutorHealth succeeds when executor returns status ok', async () => {
      const mockFetch = async (url) => {
        assert.equal(url, 'http://127.0.0.1:4001/internal/health')
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'ok',
            service: 'toolforge-executor',
            uptime: 42.5,
            timestamp: '2026-11-20T08:00:00.000Z',
          }),
        }
      }

      const res = await checkExecutorHealth('http://127.0.0.1:4001', { fetchImpl: mockFetch })
      assert.equal(res.ok, true)
      assert.equal(res.status, 'ok')
      assert.equal(res.service, 'toolforge-executor')
      assert.equal(res.uptime, 42.5)
      assert.ok(typeof res.latencyMs === 'number')
    })

    it('3.2 checkExecutorHealth handles connection refusal (ECONNREFUSED)', async () => {
      const mockFetch = async () => {
        const err = new Error('fetch failed')
        err.cause = { code: 'ECONNREFUSED' }
        throw err
      }

      const res = await checkExecutorHealth('http://127.0.0.1:4001', { fetchImpl: mockFetch })
      assert.equal(res.ok, false)
      assert.equal(res.status, 'unreachable')
      assert.equal(res.code, 'EXECUTOR_UNREACHABLE')
      assert.equal(res.error, 'Executor connection refused')
    })

    it('3.3 checkExecutorHealth handles timeout (AbortError)', async () => {
      const mockFetch = async () => {
        const err = new Error('The operation was aborted')
        err.name = 'AbortError'
        throw err
      }

      const res = await checkExecutorHealth('http://127.0.0.1:4001', { timeoutMs: 100, fetchImpl: mockFetch })
      assert.equal(res.ok, false)
      assert.equal(res.status, 'timeout')
      assert.equal(res.code, 'EXECUTOR_TIMEOUT')
      assert.match(res.error, /timed out/)
    })

    it('3.4 checkExecutorHealth handles non-200 HTTP status', async () => {
      const mockFetch = async () => ({
        ok: false,
        status: 503,
        json: async () => ({ error: 'Service Unavailable' }),
      })

      const res = await checkExecutorHealth('http://127.0.0.1:4001', { fetchImpl: mockFetch })
      assert.equal(res.ok, false)
      assert.equal(res.status, 'unhealthy')
      assert.equal(res.statusCode, 503)
      assert.equal(res.code, 'EXECUTOR_HTTP_ERROR')
    })

    it('3.5 checkExecutorHealth handles invalid/malformed JSON response', async () => {
      const mockFetch = async () => ({
        ok: true,
        status: 200,
        json: async () => { throw new SyntaxError('Unexpected token < in JSON') },
      })

      const res = await checkExecutorHealth('http://127.0.0.1:4001', { fetchImpl: mockFetch })
      assert.equal(res.ok, false)
      assert.equal(res.status, 'invalid_response')
      assert.equal(res.code, 'EXECUTOR_INVALID_RESPONSE')
    })

    it('3.6 checkExecutorHealth handles missing status ok in payload', async () => {
      const mockFetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({ status: 'degraded' }),
      })

      const res = await checkExecutorHealth('http://127.0.0.1:4001', { fetchImpl: mockFetch })
      assert.equal(res.ok, false)
      assert.equal(res.code, 'EXECUTOR_INVALID_PAYLOAD')
    })

    it('3.7 ExecutionClient.checkHealth delegates to configured executorUrl', async () => {
      const client = new ExecutionClient({
        executorUrl: 'http://custom-executor:4001',
        fetchImpl: async (url) => {
          assert.equal(url, 'http://custom-executor:4001/internal/health')
          return {
            ok: true,
            status: 200,
            json: async () => ({ status: 'ok', service: 'toolforge-executor' }),
          }
        },
      })

      const res = await client.checkHealth()
      assert.equal(res.ok, true)
      assert.equal(res.status, 'ok')
    })
  })

  describe('4. API Gateway Health Endpoints (/health/live & /health/ready)', () => {
    it('4.1 /health/live returns 200 without querying database or executor', async () => {
      const res = await dispatchInMemory(app, { method: 'GET', url: '/health/live' })
      assert.equal(res.status, 200)
      const data = await res.json()
      assert.equal(data.status, 'ok')
      assert.ok(typeof data.uptime === 'number')
    })

    it('4.2 /health/ready returns 200 when both database and executor are healthy', async () => {
      const originalQuery = pool.query
      const originalCheckHealth = executionClient.checkHealth

      try {
        pool.query = async () => ({ rows: [{ '?column?': 1 }] })
        executionClient.checkHealth = async () => ({ ok: true, status: 'ok' })

        const res = await dispatchInMemory(app, { method: 'GET', url: '/health/ready' })
        assert.equal(res.status, 200)
        const data = await res.json()
        assert.equal(data.status, 'ready')
        assert.equal(data.database, 'connected')
        assert.equal(data.executor, 'connected')
      } finally {
        pool.query = originalQuery
        executionClient.checkHealth = originalCheckHealth
      }
    })

    it('4.3 /health/ready returns 503 when database is disconnected', async () => {
      const originalQuery = pool.query
      const originalCheckHealth = executionClient.checkHealth

      try {
        pool.query = async () => { throw new Error('Database pool connection timeout') }
        executionClient.checkHealth = async () => ({ ok: true, status: 'ok' })

        const res = await dispatchInMemory(app, { method: 'GET', url: '/health/ready' })
        assert.equal(res.status, 503)
        const data = await res.json()
        assert.equal(data.status, 'unavailable')
        assert.equal(data.database, 'disconnected')
        assert.equal(data.executor, 'connected')
        assert.equal(data.error, 'Database service is unavailable')
      } finally {
        pool.query = originalQuery
        executionClient.checkHealth = originalCheckHealth
      }
    })

    it('4.4 /health/ready returns 503 when executor is disconnected', async () => {
      const originalQuery = pool.query
      const originalCheckHealth = executionClient.checkHealth

      try {
        pool.query = async () => ({ rows: [{ '?column?': 1 }] })
        executionClient.checkHealth = async () => ({ ok: false, error: 'Connection refused' })

        const res = await dispatchInMemory(app, { method: 'GET', url: '/health/ready' })
        assert.equal(res.status, 503)
        const data = await res.json()
        assert.equal(data.status, 'unavailable')
        assert.equal(data.database, 'connected')
        assert.equal(data.executor, 'disconnected')
        assert.equal(data.error, 'AI executor service is unavailable')
      } finally {
        pool.query = originalQuery
        executionClient.checkHealth = originalCheckHealth
      }
    })

    it('4.5 /health/ready returns 503 when both database and executor are disconnected', async () => {
      const originalQuery = pool.query
      const originalCheckHealth = executionClient.checkHealth

      try {
        pool.query = async () => { throw new Error('DB connection failed') }
        executionClient.checkHealth = async () => ({ ok: false, error: 'Executor unreachable' })

        const res = await dispatchInMemory(app, { method: 'GET', url: '/health/ready' })
        assert.equal(res.status, 503)
        const data = await res.json()
        assert.equal(data.status, 'unavailable')
        assert.equal(data.database, 'disconnected')
        assert.equal(data.executor, 'disconnected')
        assert.equal(data.error, 'Database and AI executor services are unavailable')
      } finally {
        pool.query = originalQuery
        executionClient.checkHealth = originalCheckHealth
      }
    })

    it('4.6 /health/ready never exposes secrets, connection strings, or stack traces in error', async () => {
      const originalQuery = pool.query
      const originalCheckHealth = executionClient.checkHealth

      const secretDbUrl = 'postgresql://postgres:SuperSecretPassword123@db.supabase.co:5432/postgres'
      const secretRpc = 'super-secret-internal-rpc-key-123456'

      try {
        pool.query = async () => {
          throw new Error(`Failed to connect to ${secretDbUrl} with auth token ${secretRpc}`)
        }
        executionClient.checkHealth = async () => ({ ok: false, error: 'Failed' })

        const res = await dispatchInMemory(app, { method: 'GET', url: '/health/ready' })
        assert.equal(res.status, 503)
        const text = await res.text()

        assert.ok(!text.includes(secretDbUrl), 'Exposes DB URL!')
        assert.ok(!text.includes('SuperSecretPassword123'), 'Exposes DB password!')
        assert.ok(!text.includes(secretRpc), 'Exposes RPC secret!')
        assert.ok(!text.includes('stack'), 'Exposes stack trace!')
      } finally {
        pool.query = originalQuery
        executionClient.checkHealth = originalCheckHealth
      }
    })
  })

  describe('5. Startup Supervisor & Orchestration (dev-runner.js)', () => {
    it('5.1 Sequences startup: Executor spawns first, waits for health, API spawns second', async () => {
      const spawned = []
      const mockSpawn = (cmd, args) => {
        const procName = args.some(a => a.includes('executor')) ? 'EXECUTOR' : 'API'
        spawned.push(procName)
        return createMockProcess(procName)
      }

      let healthPollCount = 0
      const mockFetch = async () => {
        healthPollCount++
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: 'ok', uptime: 1.0 }),
        }
      }

      const logs = []
      const supervisor = new Supervisor({
        spawnFn: mockSpawn,
        fetchImpl: mockFetch,
        startupTimeoutMs: 5000,
        pollIntervalMs: 50,
        logFn: (msg) => logs.push(msg),
        errorFn: (msg) => logs.push(msg),
      })

      await supervisor.start()

      assert.deepEqual(spawned, ['EXECUTOR', 'API'], 'Executor must spawn before API!')
      assert.ok(healthPollCount >= 1, 'Must poll health before spawning API!')
      assert.ok(logs.some(l => l.includes('Executor is HEALTHY')))
      assert.ok(logs.some(l => l.includes('Dual-process runtime established')))

      // Cleanup
      await supervisor.shutdown('TEST_CLEANUP')
    })

    it('5.2 Aborts and terminates executor if health check times out', async () => {
      const mockExecutor = createMockProcess('EXECUTOR')
      // Override kill to also simulate actual exit (cooperative process exits when signaled)
      mockExecutor.kill = function (sig) {
        this.killed = true
        this.simulateExit(sig === 'SIGKILL' ? 137 : 143, sig)
      }
      const spawned = []
      const mockSpawn = (cmd, args) => {
        const procName = args.some(a => a.includes('executor')) ? 'EXECUTOR' : 'API'
        spawned.push(procName)
        return mockExecutor
      }

      // Fetch always fails (executor unreachable)
      const mockFetch = async () => {
        const err = new Error('fetch failed')
        err.cause = { code: 'ECONNREFUSED' }
        throw err
      }

      const errors = []
      const supervisor = new Supervisor({
        spawnFn: mockSpawn,
        fetchImpl: mockFetch,
        startupTimeoutMs: 150, // Short timeout for test
        pollIntervalMs: 30,
        gracePeriodMs: 100,
        forceTimeoutMs: 50,
        logFn: () => {},
        errorFn: (msg) => errors.push(msg),
        onExitCallback: () => {},
      })

      await assert.rejects(
        () => supervisor.start(),
        /Executor failed to become healthy within 150ms/
      )

      assert.deepEqual(spawned, ['EXECUTOR'], 'API must NOT be spawned when executor fails health check!')
      assert.equal(mockExecutor.killed, true, 'Executor must be terminated on startup timeout!')
    })

    it('5.3 Handles API startup failure by terminating executor', async () => {
      const mockExecutor = createMockProcess('EXECUTOR')
      // Executor exits cooperatively when killed during teardown
      mockExecutor.kill = function (sig) {
        this.killed = true
        this.simulateExit(sig === 'SIGKILL' ? 137 : 143, sig)
      }
      const mockApi = createMockProcess('API')

      const mockSpawn = (cmd, args) => {
        if (args.some(a => a.includes('executor'))) return mockExecutor
        return mockApi
      }

      const mockFetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({ status: 'ok' }),
      })

      let exitCodeReported = null
      const supervisor = new Supervisor({
        spawnFn: mockSpawn,
        fetchImpl: mockFetch,
        startupTimeoutMs: 500,
        pollIntervalMs: 50,
        gracePeriodMs: 100,
        forceTimeoutMs: 50,
        logFn: () => {},
        errorFn: () => {},
        onExitCallback: (code) => { exitCodeReported = code },
      })

      await supervisor.start()

      // Simulate API crashing immediately (e.g. invalid DB URL)
      mockApi.emit('exit', 1, null)

      // Allow event loop to process handleProcessExit
      await new Promise(r => setTimeout(r, 300))

      assert.equal(mockExecutor.killed, true, 'Executor must be terminated when API crashes!')
      assert.equal(exitCodeReported, 1)
    })

    it('5.4 Handles child executor crash by terminating API process', async () => {
      const mockExecutor = createMockProcess('EXECUTOR')
      const mockApi = createMockProcess('API')
      // API exits cooperatively when killed during teardown
      mockApi.kill = function (sig) {
        this.killed = true
        this.simulateExit(sig === 'SIGKILL' ? 137 : 143, sig)
      }

      const mockSpawn = (cmd, args) => {
        if (args.some(a => a.includes('executor'))) return mockExecutor
        return mockApi
      }

      const mockFetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({ status: 'ok' }),
      })

      let exitCodeReported = null
      const supervisor = new Supervisor({
        spawnFn: mockSpawn,
        fetchImpl: mockFetch,
        startupTimeoutMs: 500,
        pollIntervalMs: 50,
        gracePeriodMs: 100,
        forceTimeoutMs: 50,
        logFn: () => {},
        errorFn: () => {},
        onExitCallback: (code) => { exitCodeReported = code },
      })

      await supervisor.start()

      // Simulate Executor process crashing
      mockExecutor.emit('exit', 2, null)

      await new Promise(r => setTimeout(r, 300))

      assert.equal(mockApi.killed, true, 'API must be terminated when Executor crashes!')
      assert.equal(exitCodeReported, 2)
    })

    it('5.5 Graceful shutdown terminates API first, then Executor', async () => {
      const mockExecutor = createMockProcess('EXECUTOR')
      const mockApi = createMockProcess('API')
      const terminationOrder = []

      mockApi.kill = function (sig) {
        terminationOrder.push('API')
        this.killed = true
        this.simulateExit(0, sig)
      }

      mockExecutor.kill = function (sig) {
        terminationOrder.push('EXECUTOR')
        this.killed = true
        this.simulateExit(0, sig)
      }

      const supervisor = new Supervisor({
        spawnFn: (cmd, args) => args.some(a => a.includes('executor')) ? mockExecutor : mockApi,
        fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ status: 'ok' }) }),
        startupTimeoutMs: 500,
        pollIntervalMs: 50,
        gracePeriodMs: 100,
        forceTimeoutMs: 50,
        logFn: () => {},
        errorFn: () => {},
        onExitCallback: () => {},
      })

      await supervisor.start()
      await supervisor.shutdown('SIGINT', 0)

      assert.deepEqual(terminationOrder, ['API', 'EXECUTOR'], 'API must be terminated before Executor during graceful shutdown!')
    })
  })

  describe('6. API Startup Fail-Closed Behavior (server.js)', () => {
    it('6.1 Database connectivity failure prevents API listener creation, closes pool, and aborts', async () => {
      let poolClosed = false
      let listenerOpened = false

      const mockPool = {
        query: async () => { throw new Error('Database connection refused at db.supabase.co:5432') },
        end: async () => { poolClosed = true },
      }

      const mockApp = {
        listen: () => {
          listenerOpened = true
          return { on: () => {}, close: () => {} }
        },
      }

      await assert.rejects(
        () => startServer({
          pool: mockPool,
          app: mockApp,
          throwOnError: true,
          logFn: () => {},
          errorFn: () => {},
        }),
        /Database connection refused/
      )

      assert.equal(listenerOpened, false, 'Listener must NOT be opened when DB fails!')
      assert.equal(poolClosed, true, 'Pool must be safely closed when startup aborts!')
    })

    it('6.2 Stale-run recovery failure prevents API listener creation and closes pool', async () => {
      let poolClosed = false
      let listenerOpened = false

      const mockPool = {
        query: async () => ({ rows: [] }),
        end: async () => { poolClosed = true },
      }

      const mockApp = {
        listen: () => {
          listenerOpened = true
          return { on: () => {}, close: () => {} }
        },
      }

      await assert.rejects(
        () => startServer({
          pool: mockPool,
          app: mockApp,
          recoverStaleRuns: async () => { throw new Error('Recovery query failed: table locked') },
          throwOnError: true,
          logFn: () => {},
          errorFn: () => {},
        }),
        /Recovery query failed/
      )

      assert.equal(listenerOpened, false, 'Listener must NOT be opened when recovery fails!')
      assert.equal(poolClosed, true, 'Pool must be closed when recovery fails!')
    })

    it('6.3 Executor health failure prevents API listener creation and closes pool', async () => {
      let poolClosed = false
      let listenerOpened = false

      const mockPool = {
        query: async () => ({ rows: [] }),
        end: async () => { poolClosed = true },
      }

      const mockClient = {
        checkHealth: async () => ({ ok: false, error: 'Connection refused', status: 'unreachable' }),
      }

      const mockApp = {
        listen: () => {
          listenerOpened = true
          return { on: () => {}, close: () => {} }
        },
      }

      await assert.rejects(
        () => startServer({
          pool: mockPool,
          app: mockApp,
          recoverStaleRuns: async () => 0,
          recoverStaleToolRuns: async () => 0,
          recoverAgentRuns: async () => 0,
          executionClient: mockClient,
          throwOnError: true,
          logFn: () => {},
          errorFn: () => {},
        }),
        /Isolated AI Executor health check failed/
      )

      assert.equal(listenerOpened, false, 'Listener must NOT be opened when Executor is down!')
      assert.equal(poolClosed, true, 'Pool must be closed when executor verification fails!')
    })

    it('6.4 Successful startup only opens listener after all three initialization steps pass', async () => {
      let poolClosed = false
      let listenerOpened = false
      const stepOrder = []

      const mockPool = {
        query: async () => { stepOrder.push('DB'); return { rows: [] } },
        end: async () => { poolClosed = true },
      }

      const mockClient = {
        checkHealth: async () => { stepOrder.push('EXECUTOR'); return { ok: true, status: 'ok' } },
      }

      const mockApp = {
        listen: (port, cb) => {
          stepOrder.push('LISTEN')
          listenerOpened = true
          if (cb) cb()
          return { on: () => {}, close: (done) => done && done() }
        },
      }

      await startServer({
        pool: mockPool,
        app: mockApp,
        recoverStaleRuns: async () => { stepOrder.push('RECOVERY'); return 0 },
        recoverStaleToolRuns: async () => 0,
        recoverAgentRuns: async () => 0,
        executionClient: mockClient,
        throwOnError: true,
        logFn: () => {},
        errorFn: () => {},
      })

      assert.equal(listenerOpened, true)
      assert.equal(poolClosed, false)
      assert.deepEqual(stepOrder, ['DB', 'RECOVERY', 'EXECUTOR', 'LISTEN'])
    })

    it('6.5 startServer propagates failure by throwing without calling process.exit()', async () => {
      let poolClosed = false
      let processExitCalled = false
      const originalExit = process.exit

      const mockPool = {
        query: async () => { throw new Error('Database unreachable during modular startup test') },
        end: async () => { poolClosed = true },
      }

      const mockApp = {
        listen: () => { throw new Error('Listener should never be opened') },
      }

      try {
        process.exit = () => { processExitCalled = true }

        // Note: throwOnError is intentionally omitted/false to prove startServer always throws without calling process.exit()
        await assert.rejects(
          () => startServer({
            pool: mockPool,
            app: mockApp,
            logFn: () => {},
            errorFn: () => {},
          }),
          /Database unreachable during modular startup test/
        )

        assert.equal(processExitCalled, false, 'startServer must NEVER call process.exit() directly!')
        assert.equal(poolClosed, true, 'Pool must be safely closed when startServer fails!')
      } finally {
        process.exit = originalExit
      }
    })

    it('6.6 startServer fails closed before query execution if DATABASE_URL contains primary reference', async () => {
      let queryCalled = false
      let poolClosed = false

      const mockPool = {
        query: async () => {
          queryCalled = true
          return { rows: [] }
        },
        end: async () => { poolClosed = true },
      }

      const mockApp = {
        listen: () => ({ on: () => {}, close: () => {} }),
      }

      await assert.rejects(
        () => startServer({
          env: {
            NODE_ENV: 'development',
            DATABASE_URL: 'postgresql://postgres.nqmanahvoxozqkqexdxr:pass@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres',
            INTERNAL_RPC_SECRET: 'test-internal-rpc-secret-32-chars-long-abc',
          },
          pool: mockPool,
          app: mockApp,
          logFn: () => {},
          errorFn: () => {},
        }),
        (err) => {
          assert.match(err.message, /RUNTIME SAFETY GUARD/)
          assert.match(err.message, /Primary project reference/)
          assert.match(err.message, /detected in DATABASE_URL/)
          assert.ok(!err.message.includes('pass'), 'Credentials must never appear in error')
          return true
        }
      )

      assert.equal(queryCalled, false, 'Database query must NEVER be called when primary ref is detected!')
      assert.equal(poolClosed, true, 'Pool must be safely closed when startup aborts on primary ref!')
    })

    it('6.7 startServer fails closed before query execution if DATABASE_APP_URL contains primary reference', async () => {
      let queryCalled = false
      let poolClosed = false

      const mockPool = {
        query: async () => {
          queryCalled = true
          return { rows: [] }
        },
        end: async () => { poolClosed = true },
      }

      await assert.rejects(
        () => startServer({
          env: {
            NODE_ENV: 'development',
            DATABASE_APP_URL: 'postgresql://toolforge_app:supersecret@db.nqmanahvoxozqkqexdxr.supabase.co:5432/postgres',
            INTERNAL_RPC_SECRET: 'test-internal-rpc-secret-32-chars-long-abc',
          },
          pool: mockPool,
          app: { listen: () => ({ on: () => {}, close: () => {} }) },
          logFn: () => {},
          errorFn: () => {},
        }),
        (err) => {
          assert.match(err.message, /detected in DATABASE_APP_URL/)
          assert.ok(!err.message.includes('supersecret'), 'Credentials must never appear in error')
          return true
        }
      )

      assert.equal(queryCalled, false, 'Database query must NEVER be called when primary ref is detected!')
      assert.equal(poolClosed, true, 'Pool must be closed!')
    })

    it('6.8 startServer accepts approved staging reference in startup guard', async () => {
      let queryCalled = false

      const mockPool = {
        query: async () => {
          queryCalled = true
          return { rows: [{ '?column?': 1 }] }
        },
        end: async () => {},
      }

      const mockClient = {
        checkHealth: async () => ({ ok: true, service: 'toolforge-executor' }),
      }

      let listenerOpened = false
      const mockApp = {
        listen: (port, cb) => {
          listenerOpened = true
          if (cb) cb()
          return { on: () => {}, close: () => {} }
        },
      }

      await startServer({
        env: {
          NODE_ENV: 'development',
          DATABASE_URL: 'postgresql://postgres:pass@db.eprbvagxxbkxwozgedkx.supabase.co:5432/postgres',
          INTERNAL_RPC_SECRET: 'test-internal-rpc-secret-32-chars-long-abc',
        },
        pool: mockPool,
        app: mockApp,
        executionClient: mockClient,
        recoverStaleRuns: async () => 0,
        recoverStaleToolRuns: async () => 0,
        recoverAgentRuns: async () => 0,
        logFn: () => {},
        errorFn: () => {},
      })

      assert.equal(queryCalled, true, 'Staging database query should proceed')
      assert.equal(listenerOpened, true, 'Listener should be opened')
    })
  })

  describe('7. Supervisor Environment & Port Synchronization (dev-runner.js)', () => {
    it('7.1 Derives executor port when explicit INTERNAL_EXECUTOR_URL has a port', () => {
      const config = resolveSupervisorConfig({
        executorUrl: 'http://127.0.0.1:5001',
      })
      assert.equal(config.executorPort, '5001')
      assert.equal(config.executorUrl, 'http://127.0.0.1:5001')
    })

    it('7.2 Derives executor URL from explicit INTERNAL_EXECUTOR_PORT', () => {
      const config = resolveSupervisorConfig({
        executorPort: '6543',
      })
      assert.equal(config.executorPort, '6543')
      assert.equal(config.executorUrl, 'http://127.0.0.1:6543')
    })

    it('7.3 Parses dotenv syntax from custom env file: quotes, inline comments, empty values, Windows CRLF', () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-test-'))
      const customEnvPath = path.join(tempDir, '.env.complex')
      // Note Windows CRLF, inline comments, quoted values, and empty values
      fs.writeFileSync(
        customEnvPath,
        '# Header comment\r\n' +
        'INTERNAL_EXECUTOR_PORT="7777" # inline port comment\r\n' +
        'INTERNAL_EXECUTOR_URL=\'http://127.0.0.1:7777\' # inline url comment\r\n' +
        'EMPTY_CONFIG=\r\n' +
        'UNRELATED_KEY="value"\r\n'
      )

      try {
        const config = resolveSupervisorConfig({
          envFile: customEnvPath,
          cwd: tempDir,
          env: {}, // empty env so file takes effect
        })
        assert.equal(config.executorPort, '7777')
        assert.equal(config.executorUrl, 'http://127.0.0.1:7777')
      } finally {
        fs.unlinkSync(customEnvPath)
        fs.rmdirSync(tempDir)
      }
    })

    it('7.4 Respects existing process environment precedence over env file values', () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-test-'))
      const customEnvPath = path.join(tempDir, '.env.precedence')
      fs.writeFileSync(customEnvPath, 'INTERNAL_EXECUTOR_PORT=7777\r\nINTERNAL_EXECUTOR_URL=http://127.0.0.1:7777\r\n')

      try {
        const config = resolveSupervisorConfig({
          envFile: customEnvPath,
          cwd: tempDir,
          env: {
            INTERNAL_EXECUTOR_PORT: '9999',
            INTERNAL_EXECUTOR_URL: 'http://127.0.0.1:9999',
          },
        })
        assert.equal(config.executorPort, '9999', 'Process environment must override file values')
        assert.equal(config.executorUrl, 'http://127.0.0.1:9999')
      } finally {
        fs.unlinkSync(customEnvPath)
        fs.rmdirSync(tempDir)
      }
    })

    it('7.5 Resolves relative and absolute environment file paths correctly', () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-test-'))
      const relEnvName = '.env.relative'
      const absEnvPath = path.join(tempDir, relEnvName)
      fs.writeFileSync(absEnvPath, 'INTERNAL_EXECUTOR_PORT=8181\r\n')

      try {
        // Test relative path with custom cwd
        const relConfig = resolveSupervisorConfig({
          envFile: relEnvName,
          cwd: tempDir,
          env: {},
        })
        assert.equal(relConfig.executorPort, '8181')

        // Test absolute path
        const absConfig = resolveSupervisorConfig({
          envFile: absEnvPath,
          cwd: os.tmpdir(),
          env: {},
        })
        assert.equal(absConfig.executorPort, '8181')
      } finally {
        fs.unlinkSync(absEnvPath)
        fs.rmdirSync(tempDir)
      }
    })

    it('7.6 Rejects conflicting executor port configuration with [CONFIG ERROR]', () => {
      assert.throws(
        () => resolveSupervisorConfig({
          executorUrl: 'http://127.0.0.1:4001',
          executorPort: '4002',
        }),
        /\[CONFIG ERROR\] Conflicting executor port configuration.*4001.*4002/
      )
    })

    it('7.7 Rejects non-loopback executor host with [CONFIG ERROR]', () => {
      // Non-loopback IP
      assert.throws(
        () => resolveSupervisorConfig({
          executorUrl: 'http://192.168.1.100:4001',
        }),
        /\[CONFIG ERROR\] INTERNAL_EXECUTOR_URL must use a loopback address.*192\.168\.1\.100/
      )

      // External hostname
      assert.throws(
        () => resolveSupervisorConfig({
          executorUrl: 'https://api.external.com:4001',
        }),
        /\[CONFIG ERROR\] INTERNAL_EXECUTOR_URL must use a loopback address.*api\.external\.com/
      )

      // Malformed URL
      assert.throws(
        () => resolveSupervisorConfig({
          executorUrl: 'not_a_valid_url',
        }),
        /\[CONFIG ERROR\] Invalid INTERNAL_EXECUTOR_URL/
      )
    })

    it('7.8 Injects synchronized executor port and URL into child environments', () => {
      let passedEnv = null
      const mockSpawn = (cmd, args, opts) => {
        passedEnv = opts.env
        return {
          stdout: { on: () => {} },
          stderr: { on: () => {} },
          on: () => {},
        }
      }

      const supervisor = new Supervisor({
        executorPort: '8888',
        executorUrl: 'http://127.0.0.1:8888',
        spawnFn: mockSpawn,
      })

      supervisor.spawnManagedProcess({
        name: 'TEST',
        command: 'node',
        args: ['test.js'],
      })

      assert.equal(passedEnv.INTERNAL_EXECUTOR_PORT, '8888')
      assert.equal(passedEnv.INTERNAL_EXECUTOR_URL, 'http://127.0.0.1:8888')
    })
  })

  describe('8. Comprehensive Health Check Timeout & Stalled Body Handling (ExecutionClient.js)', () => {
    it('8.1 Bounds response body transfer timeout when stream stalls', async () => {
      const mockFetch = async (url, opts) => {
        // Headers arrive promptly, but body stream stalls
        return {
          ok: true,
          status: 200,
          text: async () => {
            return new Promise((resolve, reject) => {
              if (opts?.signal?.aborted) {
                const err = new Error('The operation was aborted')
                err.name = 'AbortError'
                return reject(err)
              }
              opts?.signal?.addEventListener('abort', () => {
                const err = new Error('The operation was aborted')
                err.name = 'AbortError'
                reject(err)
              })
            })
          },
        }
      }

      const res = await checkExecutorHealth('http://127.0.0.1:4001', {
        timeoutMs: 100,
        fetchImpl: mockFetch,
      })

      assert.equal(res.ok, false)
      assert.equal(res.status, 'timeout')
      assert.equal(res.code, 'EXECUTOR_TIMEOUT')
      assert.match(res.error, /timed out/)
    })

    it('8.2 Returns invalid_response when body contains invalid JSON', async () => {
      const mockFetch = async () => ({
        ok: true,
        status: 200,
        text: async () => '<html>Not JSON</html>',
      })

      const res = await checkExecutorHealth('http://127.0.0.1:4001', { fetchImpl: mockFetch })
      assert.equal(res.ok, false)
      assert.equal(res.status, 'invalid_response')
      assert.equal(res.code, 'EXECUTOR_INVALID_RESPONSE')
    })
  })

  describe('9. Windows Graceful Process-Tree Shutdown & Two-Stage Teardown (dev-runner.js)', () => {
    it('9.1 Graceful termination success: requests taskkill /T without /F and completes when child exits', async () => {
      const executedCommands = []
      const mockExec = (cmd, cb) => {
        executedCommands.push(cmd)
        cb(null, 'SUCCESS', '')
      }

      const supervisor = new Supervisor({
        isWindows: true,
        execFn: mockExec,
        logFn: () => {},
        errorFn: () => {},
      })

      const mockProc = createMockProcess('API')
      mockProc.pid = 12345
      // Process exits promptly on SIGTERM (within grace period)
      mockProc.kill = function (sig) {
        this.killed = true
        setTimeout(() => {
          this.simulateExit(0, sig)
        }, 10)
      }

      const result = await supervisor.terminateChild(mockProc, 'API', {
        gracePeriodMs: 150,
        forceTimeoutMs: 100,
      })

      assert.equal(result.exited, true)
      assert.equal(result.method, 'graceful')
      assert.equal(mockProc.killed, true)
      // Only the graceful taskkill command should have been issued; NO /F fallback
      assert.deepEqual(executedCommands, ['taskkill /pid 12345 /T'])
    })

    it('9.2 Graceful termination timeout escalates to forceful taskkill /T /F fallback and confirms exit', async () => {
      const executedCommands = []
      const mockProc = createMockProcess('EXECUTOR')
      mockProc.pid = 23456
      // Simulate hung process that ignores SIGTERM and does NOT exit gracefully
      mockProc.kill = function () {
        // hangs on SIGTERM, does not exit
      }

      const mockExec = (cmd, cb) => {
        executedCommands.push(cmd)
        if (cmd.includes('/F')) {
          // Forceful taskkill causes the child process to exit
          mockProc.simulateExit(1, 'SIGKILL')
        }
        cb(null, 'SUCCESS', '')
      }

      const supervisor = new Supervisor({
        isWindows: true,
        execFn: mockExec,
        logFn: () => {},
        errorFn: () => {},
      })

      const result = await supervisor.terminateChild(mockProc, 'EXECUTOR', {
        gracePeriodMs: 50,
        forceTimeoutMs: 100,
      })

      assert.equal(result.exited, true)
      assert.equal(result.method, 'forceful_fallback')
      assert.equal(mockProc.exitCode, 1)
      // Both graceful request and forceful fallback must be executed in order
      assert.deepEqual(executedCommands, [
        'taskkill /pid 23456 /T',
        'taskkill /pid 23456 /T /F',
      ])
    })

    it('9.6 Windows fallback command succeeds but exit is not confirmed within timeout', async () => {
      const executedCommands = []
      const errorsLogged = []
      const mockProc = createMockProcess('EXECUTOR')
      mockProc.pid = 23457
      // Hung process that completely ignores SIGTERM and forceful termination (never exits)
      mockProc.kill = () => {}

      const mockExec = (cmd, cb) => {
        executedCommands.push(cmd)
        // taskkill command returns 0/success from OS, but child process never actually exits
        cb(null, 'SUCCESS', '')
      }

      const supervisor = new Supervisor({
        isWindows: true,
        execFn: mockExec,
        logFn: () => {},
        errorFn: (msg) => errorsLogged.push(msg),
      })

      const result = await supervisor.terminateChild(mockProc, 'EXECUTOR', {
        gracePeriodMs: 30,
        forceTimeoutMs: 50,
      })

      assert.equal(result.exited, false)
      assert.equal(result.method, 'fallback_failed')
      assert.match(result.error, /not confirmed/)
      assert.ok(errorsLogged.some(e => e.includes('not confirmed')), 'Failure must be reported via errorFn')
    })

    it('9.7 Graceful taskkill command invocation timeout does not block shutdown and escalates to forceful fallback', async () => {
      const executedCommands = []
      const errorsLogged = []
      const mockProc = createMockProcess('API')
      mockProc.pid = 23458
      mockProc.kill = () => {}

      const mockExec = (cmd, cb) => {
        executedCommands.push(cmd)
        if (cmd.includes('/F')) {
          mockProc.simulateExit(1, 'SIGKILL')
          return cb(null, 'SUCCESS', '')
        }
        // Graceful taskkill /T hangs (does not invoke cb)
      }

      const supervisor = new Supervisor({
        isWindows: true,
        execFn: mockExec,
        logFn: () => {},
        errorFn: (msg) => errorsLogged.push(msg),
      })

      const result = await supervisor.terminateChild(mockProc, 'API', {
        gracePeriodMs: 40,
        forceTimeoutMs: 60,
      })

      assert.equal(result.exited, true)
      assert.equal(result.method, 'forceful_fallback')
      assert.ok(errorsLogged.some(e => e.includes('Graceful taskkill invocation timed out')), 'Must log graceful taskkill timeout')
      assert.deepEqual(executedCommands, [
        'taskkill /pid 23458 /T',
        'taskkill /pid 23458 /T /F',
      ])
    })

    it('9.3 Already-exited process returns immediately without issuing taskkill commands', async () => {
      const executedCommands = []
      const mockExec = (cmd, cb) => {
        executedCommands.push(cmd)
        cb(null)
      }

      const supervisor = new Supervisor({
        isWindows: true,
        execFn: mockExec,
        logFn: () => {},
        errorFn: () => {},
      })

      const mockProc = createMockProcess('API')
      mockProc.pid = 34567
      mockProc.killed = true
      mockProc.exitCode = 0

      const result = await supervisor.terminateChild(mockProc, 'API')

      assert.equal(result.exited, true)
      assert.equal(result.method, 'already_exited')
      assert.deepEqual(executedCommands, [], 'No taskkill command must be issued for already exited process')
    })

    it('9.4 Failed taskkill invocation reports failure via errorFn and returns fallback_failed', async () => {
      const executedCommands = []
      const errorsLogged = []
      const mockExec = (cmd, cb) => {
        executedCommands.push(cmd)
        if (cmd.includes('/F')) {
          // Simulate permission failure or OS error during forceful taskkill
          return cb(new Error('Access is denied (Windows system error 5)'))
        }
        cb(null)
      }

      const supervisor = new Supervisor({
        isWindows: true,
        execFn: mockExec,
        logFn: () => {},
        errorFn: (msg) => errorsLogged.push(msg),
      })

      const mockProc = createMockProcess('API')
      mockProc.pid = 45678
      // Process does not exit gracefully
      mockProc.kill = () => {}

      const result = await supervisor.terminateChild(mockProc, 'API', {
        gracePeriodMs: 30,
        forceTimeoutMs: 50,
      })

      assert.equal(result.exited, false)
      assert.equal(result.method, 'fallback_failed')
      assert.match(result.error, /Access is denied/)
      assert.ok(errorsLogged.some(e => e.includes('Failed to forcefully terminate process tree')), 'Failure must be reported via errorFn')
    })

    it('9.5 Coordinated shutdown terminates API process tree before Executor process tree on Windows', async () => {
      const taskkillCommands = []
      const mockExec = (cmd, cb) => {
        taskkillCommands.push(cmd)
        cb(null)
      }

      const supervisor = new Supervisor({
        isWindows: true,
        execFn: mockExec,
        logFn: () => {},
        errorFn: () => {},
        onExitCallback: () => {},
      })

      const mockApi = createMockProcess('API')
      mockApi.pid = 9001
      mockApi.kill = function (sig) {
        this.killed = true
        this.simulateExit(0, sig)
      }

      const mockExecutor = createMockProcess('EXECUTOR')
      mockExecutor.pid = 9002
      mockExecutor.kill = function (sig) {
        this.killed = true
        this.simulateExit(0, sig)
      }

      supervisor.apiProcess = mockApi
      supervisor.executorProcess = mockExecutor

      await supervisor.shutdown('TEST_SIGNAL')

      // Verify that all taskkill commands for API (PID 9001) precede taskkill commands for Executor (PID 9002)
      const firstApiIdx = taskkillCommands.findIndex(c => c.includes('9001'))
      const firstExecIdx = taskkillCommands.findIndex(c => c.includes('9002'))

      assert.ok(firstApiIdx !== -1, 'API taskkill must have run')
      assert.ok(firstExecIdx !== -1, 'Executor taskkill must have run')
      assert.ok(firstApiIdx < firstExecIdx, 'API process tree MUST be terminated before Executor process tree!')
      assert.equal(supervisor.apiProcess, null)
      assert.equal(supervisor.executorProcess, null)
    })
  })

  describe('10. Environment-Specific Startup Script Selection (package.json & dev-runner.js)', () => {
    it('10.1 resolveTargetEnvFile respects environment tier without defaulting to staging in production', () => {
      assert.equal(resolveTargetEnvFile('.env.custom'), '.env.custom')
      assert.equal(resolveTargetEnvFile(null, { NODE_ENV: 'staging' }), '.env.staging')
      // In production with no file, returns null (relying on system environment)
      assert.equal(resolveTargetEnvFile(null, { NODE_ENV: 'production' }), null)
    })

    it('10.2 Verifies package.json scripts provide clean separation across environments', () => {
      const pkgPath = path.resolve(import.meta.dirname, '../package.json')
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))

      // Production scripts
      assert.equal(pkg.scripts.start, 'node scripts/dev-runner.js')
      assert.equal(pkg.scripts['start:api'], 'node server.js')
      assert.equal(pkg.scripts['start:executor'], 'node src/executor/index.js')

      // Staging scripts
      assert.equal(pkg.scripts['start:staging'], 'node --env-file=.env.staging scripts/dev-runner.js')
      assert.equal(pkg.scripts['start:staging:api'], 'node --env-file=.env.staging server.js')
      assert.equal(pkg.scripts['start:staging:executor'], 'node --env-file=.env.staging src/executor/index.js')

      // Development scripts
      assert.equal(pkg.scripts.dev, 'node scripts/dev-runner.js --dev')
      assert.equal(pkg.scripts['dev:api'], 'nodemon server.js')
      assert.equal(pkg.scripts['dev:executor'], 'nodemon src/executor/index.js')

      // Migrations preserved
      assert.equal(pkg.scripts.migrate, 'node --env-file=.env.staging scripts/migrate.js --staging')
      assert.equal(pkg.scripts['migrate:staging'], 'node --env-file=.env.staging scripts/migrate.js --staging')
    })
  })

  // ─────────────────────────────────────────────────────────────────────────────
  // Phase 20D.5.4 — New defect-coverage tests
  // ─────────────────────────────────────────────────────────────────────────────

  describe('11. Task 1 — waitForExit does NOT treat signal-sent (killed=true) as confirmed exit', () => {
    it('11.1 Process with killed=true but exitCode=null is NOT treated as already-exited by terminateChild', async () => {
      // A process can have killed=true (signal sent) while still running (exitCode/signalCode null).
      // terminateChild must NOT short-circuit as already_exited in this state.
      const killedCommands = []
      const mockExec = (cmd, cb) => { killedCommands.push(cmd); cb(null) }

      const supervisor = new Supervisor({
        isWindows: false,
        execFn: mockExec,
        gracePeriodMs: 50,
        forceTimeoutMs: 50,
        logFn: () => {},
        errorFn: () => {},
      })

      const mockProc = createMockProcess('API')
      mockProc.pid = 11001
      // Simulate signal sent but process has not yet exited
      mockProc.killed = true
      // exitCode and signalCode remain null — process is still running

      // Provide a kill override that actually exits the process after a short delay
      mockProc.kill = function (sig) {
        this.killed = true
        setTimeout(() => this.simulateExit(0, sig), 20)
      }

      const result = await supervisor.terminateChild(mockProc, 'API', {
        gracePeriodMs: 100,
        forceTimeoutMs: 50,
      })

      // Should NOT return 'already_exited' — must proceed with actual termination
      assert.notEqual(result.method, 'already_exited',
        'Process with killed=true but exitCode=null must NOT be treated as already-exited')
      // Should eventually exit (gracefully, since kill fires simulateExit after 20ms)
      assert.equal(result.exited, true)
    })

    it('11.2 waitForExit does not resolve while process has killed=true but exitCode=null', async () => {
      // Create a minimal supervisor to access terminateChild
      const supervisor = new Supervisor({
        isWindows: false,
        gracePeriodMs: 60,
        forceTimeoutMs: 60,
        logFn: () => {},
        errorFn: () => {},
      })

      const mockProc = createMockProcess('HUNG')
      mockProc.pid = 11002
      // kill() sends signal only — no exit
      // No kill override: default kill just sets killed=true without exiting

      const startMs = Date.now()
      const result = await supervisor.terminateChild(mockProc, 'HUNG', {
        gracePeriodMs: 60,
        forceTimeoutMs: 60,
      })
      const elapsedMs = Date.now() - startMs

      // Must have waited for the grace period (not resolved instantly after kill set killed=true)
      assert.ok(elapsedMs >= 50,
        `terminateChild must wait for actual exit, not resolve immediately after signal sent (elapsed: ${elapsedMs}ms)`)
      // Process never actually exited → fallback_failed or forceful_fallback depending on SIGKILL wait
      assert.equal(mockProc.killed, true, 'Signal must have been sent')
    })

    it('11.3 waitForExit resolves immediately when exitCode is already non-null', async () => {
      const supervisor = new Supervisor({
        isWindows: false,
        gracePeriodMs: 100,
        forceTimeoutMs: 100,
        logFn: () => {},
        errorFn: () => {},
      })

      const mockProc = createMockProcess('API')
      mockProc.pid = 11003
      // Process has already exited (exitCode is set)
      mockProc.exitCode = 0

      const result = await supervisor.terminateChild(mockProc, 'API')

      assert.equal(result.exited, true)
      assert.equal(result.method, 'already_exited',
        'Process with non-null exitCode must be treated as already-exited')
    })

    it('11.4 waitForExit resolves when exit event fires after kill signal', async () => {
      const supervisor = new Supervisor({
        isWindows: false,
        gracePeriodMs: 200,
        forceTimeoutMs: 100,
        logFn: () => {},
        errorFn: () => {},
      })

      const mockProc = createMockProcess('API')
      mockProc.pid = 11004
      // kill() sends signal, then process exits after 30ms (simulating real OS behavior)
      mockProc.kill = function (sig) {
        this.killed = true
        setTimeout(() => this.simulateExit(0, sig), 30)
      }

      const result = await supervisor.terminateChild(mockProc, 'API', {
        gracePeriodMs: 200,
        forceTimeoutMs: 100,
      })

      assert.equal(result.exited, true)
      assert.equal(result.method, 'graceful',
        'Process that exits after SIGTERM within grace period must be recorded as graceful exit')
      assert.equal(mockProc.exitCode, 0)
    })
  })

  describe('12. Task 2 — shutdown() reports and reflects termination failures in exit status', () => {
    it('12.1 shutdown() logs warning and sets non-zero exit code when API termination fails, and retains apiProcess reference', async () => {
      const errors = []
      const logs = []
      let reportedExitCode = null

      const supervisor = new Supervisor({
        isWindows: false,
        gracePeriodMs: 30,
        forceTimeoutMs: 30,
        logFn: (msg) => logs.push(msg),
        errorFn: (msg) => errors.push(msg),
        onExitCallback: (code) => { reportedExitCode = code },
      })

      // API process: kill() sends signal only — process never exits (simulates hung process)
      const mockApi = createMockProcess('API')
      mockApi.pid = 12001
      // Default kill just sets killed=true; no simulateExit called

      supervisor.apiProcess = mockApi

      await supervisor.shutdown('TEST', 0)

      assert.ok(
        errors.some(e => e.includes('API process termination incomplete')),
        'Must log error when API termination is incomplete'
      )
      assert.notEqual(reportedExitCode, 0,
        'Exit code must be non-zero when termination fails')
      assert.notEqual(supervisor.apiProcess, null,
        'API process reference must be retained when termination is incomplete')
    })

    it('12.2 shutdown() logs warning and sets non-zero exit code when Executor termination fails, and retains executorProcess reference', async () => {
      const errors = []
      let reportedExitCode = null

      const supervisor = new Supervisor({
        isWindows: false,
        gracePeriodMs: 30,
        forceTimeoutMs: 30,
        logFn: () => {},
        errorFn: (msg) => errors.push(msg),
        onExitCallback: (code) => { reportedExitCode = code },
      })

      // API exits cleanly
      const mockApi = createMockProcess('API')
      mockApi.kill = function (sig) { this.killed = true; this.simulateExit(0, sig) }

      // Executor: hung, never exits
      const mockExecutor = createMockProcess('EXECUTOR')
      mockExecutor.pid = 12002

      supervisor.apiProcess = mockApi
      supervisor.executorProcess = mockExecutor

      await supervisor.shutdown('TEST', 0)

      assert.ok(
        errors.some(e => e.includes('Executor process termination incomplete')),
        'Must log error when Executor termination is incomplete'
      )
      assert.notEqual(reportedExitCode, 0,
        'Exit code must be non-zero when executor termination fails')
      assert.equal(supervisor.apiProcess, null,
        'API process reference must be cleared when termination is confirmed')
      assert.notEqual(supervisor.executorProcess, null,
        'Executor process reference must be retained when termination is incomplete')
    })

    it('12.3 shutdown() logs success message when both processes terminate cleanly and clears all references', async () => {
      const logs = []
      const errors = []
      let reportedExitCode = null

      const supervisor = new Supervisor({
        isWindows: false,
        gracePeriodMs: 100,
        forceTimeoutMs: 50,
        logFn: (msg) => logs.push(msg),
        errorFn: (msg) => errors.push(msg),
        onExitCallback: (code) => { reportedExitCode = code },
      })

      // Both processes exit cooperatively
      const mockApi = createMockProcess('API')
      mockApi.kill = function (sig) { this.killed = true; this.simulateExit(0, sig) }

      const mockExecutor = createMockProcess('EXECUTOR')
      mockExecutor.kill = function (sig) { this.killed = true; this.simulateExit(0, sig) }

      supervisor.apiProcess = mockApi
      supervisor.executorProcess = mockExecutor

      await supervisor.shutdown('TEST', 0)

      assert.ok(
        logs.some(l => l.includes('All child processes terminated cleanly')),
        'Must log success when all processes terminate cleanly'
      )
      assert.ok(
        !errors.some(e => e.includes('termination incomplete')),
        'Must NOT log termination errors when processes exit cleanly'
      )
      assert.equal(reportedExitCode, 0, 'Exit code must be 0 when all processes terminate cleanly')
      assert.equal(supervisor.apiProcess, null, 'API process reference must be cleared on clean exit')
      assert.equal(supervisor.executorProcess, null, 'Executor process reference must be cleared on clean exit')
    })

    it('12.4 shutdown() preserves non-zero exit code passed by caller even when termination succeeds', async () => {
      let reportedExitCode = null

      const supervisor = new Supervisor({
        isWindows: false,
        gracePeriodMs: 100,
        forceTimeoutMs: 50,
        logFn: () => {},
        errorFn: () => {},
        onExitCallback: (code) => { reportedExitCode = code },
      })

      const mockApi = createMockProcess('API')
      mockApi.kill = function (sig) { this.killed = true; this.simulateExit(0, sig) }

      supervisor.apiProcess = mockApi

      await supervisor.shutdown('CHILD_CRASH', 2)

      assert.equal(reportedExitCode, 2,
        'Caller-supplied non-zero exit code must be preserved when termination succeeds')
    })

    it('12.5 Retained process reference clears when process exits later asynchronously', async () => {
      const supervisor = new Supervisor({
        isWindows: false,
        gracePeriodMs: 30,
        forceTimeoutMs: 30,
        logFn: () => {},
        errorFn: () => {},
        onExitCallback: () => {},
      })

      const mockApi = createMockProcess('API')
      mockApi.pid = 12005
      supervisor.apiProcess = mockApi

      await supervisor.shutdown('TEST', 0)

      assert.notEqual(supervisor.apiProcess, null, 'Reference retained immediately after shutdown timeout')

      // Process finally terminates later
      mockApi.simulateExit(0, 'SIGKILL')

      assert.equal(supervisor.apiProcess, null, 'Reference cleared when process finally terminates')
    })
  })

  describe('13. Task 3 — Async listener error propagates through try-catch and closes pool', () => {
    it('13.1 Async server.on(error) causes startServer to reject and close the pool', async () => {
      let poolClosed = false

      const mockPool = {
        query: async () => ({ rows: [] }),
        end: async () => { poolClosed = true },
      }

      const mockClient = {
        checkHealth: async () => ({ ok: true, status: 'ok' }),
      }

      // mockApp.listen returns a server-like object where the error event fires asynchronously
      // BEFORE the success callback — simulating OS bind failure (e.g. EADDRINUSE).
      // The success callback is never invoked in this scenario.
      const mockApp = {
        listen: (port, cb) => {
          const errorListeners = []
          const fakeServer = {
            once: (event, fn) => { if (event === 'error') errorListeners.push(fn) },
            on: (event, fn) => { if (event === 'error') errorListeners.push(fn) },
            close: (done) => { if (done) done() },
          }
          // Fire async error (success callback intentionally never called — bind failed)
          setTimeout(() => {
            const addrInUseErr = Object.assign(new Error('listen EADDRINUSE :::4000'), { code: 'EADDRINUSE' })
            for (const fn of errorListeners) fn(addrInUseErr)
          }, 10)
          return fakeServer
        },
      }

      await assert.rejects(
        () => startServer({
          pool: mockPool,
          app: mockApp,
          recoverStaleRuns: async () => 0,
          recoverStaleToolRuns: async () => 0,
          recoverAgentRuns: async () => 0,
          executionClient: mockClient,
          logFn: () => {},
          errorFn: () => {},
        }),
        /EADDRINUSE/,
        'startServer must reject when async listener error fires'
      )

      assert.equal(poolClosed, true,
        'Pool must be closed when async listener error causes startup failure')
    })

    it('13.2 Synchronous app.listen() throw causes startServer to reject and close the pool', async () => {
      let poolClosed = false

      const mockPool = {
        query: async () => ({ rows: [] }),
        end: async () => { poolClosed = true },
      }

      const mockClient = {
        checkHealth: async () => ({ ok: true, status: 'ok' }),
      }

      const mockApp = {
        listen: () => {
          throw new Error('Synchronous listen configuration error')
        },
      }

      await assert.rejects(
        () => startServer({
          pool: mockPool,
          app: mockApp,
          recoverStaleRuns: async () => 0,
          recoverStaleToolRuns: async () => 0,
          recoverAgentRuns: async () => 0,
          executionClient: mockClient,
          logFn: () => {},
          errorFn: () => {},
        }),
        /Synchronous listen configuration error/,
        'startServer must reject when app.listen() throws synchronously'
      )

      assert.equal(poolClosed, true,
        'Pool must be closed when synchronous listen() error causes startup failure')
    })

    it('13.3 Successful listener startup resolves with server instance and does not close pool', async () => {
      let poolClosed = false
      let resolvedServer = null

      const mockPool = {
        query: async () => ({ rows: [] }),
        end: async () => { poolClosed = true },
      }

      const mockClient = {
        checkHealth: async () => ({ ok: true, status: 'ok' }),
      }

      const fakeServer = {
        close: (done) => { if (done) done() },
        once: () => {},
        on: () => {},
      }

      const mockApp = {
        listen: (port, cb) => {
          if (cb) cb()
          return fakeServer
        },
      }

      resolvedServer = await startServer({
        pool: mockPool,
        app: mockApp,
        recoverStaleRuns: async () => 0,
        recoverStaleToolRuns: async () => 0,
        recoverAgentRuns: async () => 0,
        executionClient: mockClient,
        logFn: () => {},
        errorFn: () => {},
      })

      assert.ok(resolvedServer !== null, 'startServer must resolve with server instance on success')
      assert.equal(poolClosed, false, 'Pool must NOT be closed on successful startup')
    })

    it('13.4 Synchronous listener callback returns the correct server object and does not resolve undefined', async () => {
      let poolClosed = false
      let resolvedServer = null

      const mockPool = {
        query: async () => ({ rows: [] }),
        end: async () => { poolClosed = true },
      }

      const mockClient = {
        checkHealth: async () => ({ ok: true, status: 'ok' }),
      }

      const fakeServer = {
        name: 'mock-http-server-instance',
        close: (done) => { if (done) done() },
        once: () => {},
        on: () => {},
      }

      // Explicitly invokes callback SYNCHRONOUSLY before listen() returns its server object
      const mockApp = {
        listen: (port, cb) => {
          // Callback invoked synchronously during listen() execution
          cb()
          return fakeServer
        },
      }

      resolvedServer = await startServer({
        pool: mockPool,
        app: mockApp,
        recoverStaleRuns: async () => 0,
        recoverStaleToolRuns: async () => 0,
        recoverAgentRuns: async () => 0,
        executionClient: mockClient,
        logFn: () => {},
        errorFn: () => {},
      })

      assert.notEqual(resolvedServer, undefined, 'Must not resolve with undefined when callback is synchronous')
      assert.equal(resolvedServer, fakeServer, 'Must resolve with the exact server object returned by listen()')
      assert.equal(poolClosed, false, 'Pool must NOT be closed on successful startup')
    })
  })
})
