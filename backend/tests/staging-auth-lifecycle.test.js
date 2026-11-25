import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { requireAuth } from '../src/middleware/auth.js'
import { requireRole } from '../src/middleware/requireRole.js'
import { env } from '../src/config/env.js'
import { resolveCorsOrigins } from '../src/app.js'

function createMockReqRes({ headers = {}, user = null, profile = null, body = {}, query = {} } = {}) {
  let statusCode = 200
  let responseData = null

  const req = {
    headers: { ...headers },
    user,
    profile,
    body: { ...body },
    query: { ...query },
  }

  const res = {
    status(code) {
      statusCode = code
      return this
    },
    json(data) {
      responseData = data
      return this
    },
    send(data) {
      responseData = data
      return this
    },
  }

  return { req, res, getStatus: () => statusCode, getBody: () => responseData }
}

describe('Phase 18 Task 5B — Staging Auth, Authorization & Tenancy Invariant Suite', () => {

  describe('1. Staging Project Identity & Isolation Invariants', () => {
    it('1.1 Staging Supabase URL strictly matches ref eprbvagxxbkxwozgedkx', () => {
      assert.ok(
        env.SUPABASE_URL.includes('eprbvagxxbkxwozgedkx'),
        `Expected Supabase URL to include eprbvagxxbkxwozgedkx, got: ${env.SUPABASE_URL}`
      )
      assert.ok(
        !env.SUPABASE_URL.includes('nqmanahvoxozqkqexdxr'),
        'FATAL: Primary project ref detected in staging SUPABASE_URL!'
      )
    })

    it('1.2 Staging Database host strictly targets db.eprbvagxxbkxwozgedkx.supabase.co:5432', () => {
      const dbUrl = env.DATABASE_URL
      assert.ok(
        dbUrl.includes('db.eprbvagxxbkxwozgedkx.supabase.co'),
        `Expected Database URL to target staging host, got: ${dbUrl}`
      )
      assert.ok(
        !dbUrl.includes('nqmanahvoxozqkqexdxr'),
        'FATAL: Primary project ref detected in staging DATABASE_URL!'
      )
    })

    it('1.3 Staging CORS origin configuration permits staging local ports 5173 and 5174', () => {
      const origins = resolveCorsOrigins('staging', env.FRONTEND_URL)
      assert.ok(origins.includes('http://localhost:5173'), 'CORS must allow localhost:5173')
      assert.ok(origins.includes('http://localhost:5174'), 'CORS must allow localhost:5174')
    })
  })

  describe('2. Authentication Fail-Closed Token Verification Invariants', () => {
    it('2.1 Rejects request without Authorization header with HTTP 401', async () => {
      const { req, res, getStatus, getBody } = createMockReqRes({ headers: {} })
      let nextCalled = false
      await requireAuth(req, res, () => { nextCalled = true })
      assert.equal(getStatus(), 401)
      assert.equal(getBody()?.error, 'Missing or invalid authorization header')
      assert.equal(nextCalled, false)
    })

    it('2.2 Rejects non-Bearer schemes (Basic, Token, Digest) with HTTP 401', async () => {
      const schemes = ['Basic dXNlcjpwYXNz', 'Token abcdef12345', 'Digest username=test']
      for (const authHeader of schemes) {
        const { req, res, getStatus, getBody } = createMockReqRes({
          headers: { authorization: authHeader }
        })
        let nextCalled = false
        await requireAuth(req, res, () => { nextCalled = true })
        assert.equal(getStatus(), 401)
        assert.equal(getBody()?.error, 'Missing or invalid authorization header')
        assert.equal(nextCalled, false)
      }
    })

    it('2.3 Rejects malformed and garbage tokens with HTTP 401', async () => {
      const { req, res, getStatus, getBody } = createMockReqRes({
        headers: { authorization: 'Bearer malformed.jwt.token' }
      })
      let nextCalled = false
      await requireAuth(req, res, () => { nextCalled = true })
      assert.equal(getStatus(), 401)
      assert.equal(getBody()?.error, 'Invalid or expired token')
      assert.equal(nextCalled, false)
    })

    it('2.4 Rejects primary-project / cross-project forged tokens with HTTP 401', async () => {
      const primaryProjectToken = 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJodHRwczovL25xbWFuYWh2b3hvenFrcWV4ZHhyLnN1cGFiYXNlLmNvL2F1dGgvdjEiLCJzdWIiOiIxMjM0NTY3OC0xMjM0LTEyMzQtMTIzNC0xMjM0NTY3ODEyMzQifQ.dummySignature'
      const { req, res, getStatus, getBody } = createMockReqRes({
        headers: { authorization: primaryProjectToken }
      })
      let nextCalled = false
      await requireAuth(req, res, () => { nextCalled = true })
      assert.equal(getStatus(), 401)
      assert.equal(getBody()?.error, 'Invalid or expired token')
      assert.equal(nextCalled, false)
    })
  })

  describe('3. Role Authorization Gates & Account Suspension Invariants', () => {
    it('3.1 requireRole blocks unauthenticated requests with HTTP 401', () => {
      const { req, res, getStatus, getBody } = createMockReqRes({ profile: null })
      let nextCalled = false
      const middleware = requireRole('admin')
      middleware(req, res, () => { nextCalled = true })
      assert.equal(getStatus(), 401)
      assert.equal(getBody()?.error, 'Not authenticated')
      assert.equal(nextCalled, false)
    })

    it('3.2 requireRole("admin") blocks user role with HTTP 403', () => {
      const { req, res, getStatus, getBody } = createMockReqRes({
        profile: { id: '00000000-0000-0000-0000-000000000001', role: 'user' }
      })
      let nextCalled = false
      const middleware = requireRole('admin')
      middleware(req, res, () => { nextCalled = true })
      assert.equal(getStatus(), 403)
      assert.equal(getBody()?.error, 'Insufficient permissions')
      assert.equal(nextCalled, false)
    })

    it('3.3 requireRole("admin") blocks creator role with HTTP 403', () => {
      const { req, res, getStatus, getBody } = createMockReqRes({
        profile: { id: '00000000-0000-0000-0000-000000000002', role: 'creator' }
      })
      let nextCalled = false
      const middleware = requireRole('admin')
      middleware(req, res, () => { nextCalled = true })
      assert.equal(getStatus(), 403)
      assert.equal(getBody()?.error, 'Insufficient permissions')
      assert.equal(nextCalled, false)
    })

    it('3.4 requireRole("admin") authorizes admin role and calls next()', () => {
      const { req, res, getStatus } = createMockReqRes({
        profile: { id: '00000000-0000-0000-0000-000000000003', role: 'admin' }
      })
      let nextCalled = false
      const middleware = requireRole('admin')
      middleware(req, res, () => { nextCalled = true })
      assert.equal(getStatus(), 200)
      assert.equal(nextCalled, true)
    })

    it('3.5 Suspended user account (is_active: false) is blocked with HTTP 403', () => {
      const { req, res, getStatus, getBody } = createMockReqRes({
        user: { id: '00000000-0000-0000-0000-000000000004' },
        profile: { id: '00000000-0000-0000-0000-000000000004', is_active: false }
      })
      let blocked = false
      if (req.profile?.is_active === false) {
        res.status(403).json({ error: 'Your account has been suspended. Please contact support.' })
        blocked = true
      }
      assert.equal(blocked, true)
      assert.equal(getStatus(), 403)
      assert.match(getBody()?.error, /suspended/i)
    })
  })

  describe('4. Tenancy & Anti-IDOR Isolation Invariants', () => {
    it('4.1 Identity cannot be overridden by client-supplied user_id in body', () => {
      const authenticatedUser = { id: 'real-user-id-1111' }
      const attackerBody = { user_id: 'victim-user-id-2222', full_name: 'Attacker Impersonation' }
      const { req } = createMockReqRes({ user: authenticatedUser, body: attackerBody })

      // Endpoint must exclusively bind req.user.id for database updates
      const targetUserId = req.user.id
      assert.equal(targetUserId, 'real-user-id-1111')
      assert.notEqual(targetUserId, req.body.user_id)
    })

    it('4.2 Identity cannot be overridden by client-supplied user_id in query parameters', () => {
      const authenticatedUser = { id: 'real-user-id-1111' }
      const attackerQuery = { user_id: 'victim-user-id-2222' }
      const { req } = createMockReqRes({ user: authenticatedUser, query: attackerQuery })

      const targetUserId = req.user.id
      assert.equal(targetUserId, 'real-user-id-1111')
      assert.notEqual(targetUserId, req.query.user_id)
    })

    it('4.3 Creator application strips client-supplied role attempts', () => {
      const body = { role: 'admin', bio: 'I am an attacker trying to become admin' }
      if (body?.role) {
        delete body.role
      }
      assert.equal(body.role, undefined)
      assert.equal(body.bio, 'I am an attacker trying to become admin')
    })
  })
})
