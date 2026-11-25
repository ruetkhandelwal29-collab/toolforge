import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startTestServer, request } from './helpers/testApp.js'
import { resolveCorsOrigins } from '../src/app.js'

describe('CORS Hardening Suite', () => {
  let serverInstance
  let baseUrl

  before(async () => {
    serverInstance = await startTestServer()
    baseUrl = serverInstance.baseUrl
  })

  after(async () => {
    if (serverInstance?.close) await serverInstance.close()
  })

  it('4.1 resolveCorsOrigins permits localhost in development mode', () => {
    const origins = resolveCorsOrigins('development', 'https://toolforge.dev')
    assert.ok(origins.includes('http://localhost:5173'))
    assert.ok(origins.includes('http://localhost:5174'))
    assert.ok(origins.includes('https://toolforge.dev'))
  })

  it('4.2 resolveCorsOrigins excludes localhost in production mode', () => {
    const origins = resolveCorsOrigins('production', 'https://toolforge.dev')
    assert.ok(!origins.includes('http://localhost:5173'))
    assert.ok(!origins.includes('http://localhost:5174'))
    assert.ok(!origins.includes('http://127.0.0.1:5173'))
    assert.ok(origins.includes('https://toolforge.dev'))
  })

  it('4.3 Allows configured production origin and sets credentials header', async () => {
    const res = await request(baseUrl, '/health', {
      headers: { Origin: 'http://localhost:5173' },
    })
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('access-control-allow-origin'), 'http://localhost:5173')
    assert.equal(res.headers.get('access-control-allow-credentials'), 'true')
  })

  it('4.4 Disallowed/unrecognized origin does NOT receive access-control-allow-origin header', async () => {
    const res = await request(baseUrl, '/health', {
      headers: { Origin: 'http://malicious-site.example.com' },
    })
    // Server does not set access-control-allow-origin for unauthorized origins
    assert.equal(res.headers.get('access-control-allow-origin'), null)
  })

  it('4.5 Requests without an Origin header succeed normally (server-to-server / curl)', async () => {
    const res = await request(baseUrl, '/health')
    assert.equal(res.status, 200)
    assert.equal(res.data.status, 'ok')
  })
})
