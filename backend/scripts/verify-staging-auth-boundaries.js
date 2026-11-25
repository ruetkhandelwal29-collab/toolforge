import app from '../src/app.js'
import { env } from '../src/config/env.js'

async function runAuthBoundaryTests() {
  console.log('=== STAGING AUTH & BOUNDARY VERIFICATION ===')
  console.log(`Environment: ${env.NODE_ENV}`)
  console.log(`Supabase URL: ${env.SUPABASE_URL}`)
  console.log(`Target Host: ${process.env.DB_HOST || 'direct from env'}`)

  // Start internal test server on ephemeral port
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const port = server.address().port
  const baseUrl = `http://127.0.0.1:${port}`
  console.log(`Ephemeral test server running at ${baseUrl}\n`)

  const testCases = [
    {
      name: '1. GET /api/auth/profile - Missing header',
      endpoint: '/api/auth/profile',
      method: 'GET',
      headers: {},
      expectedStatus: 401,
      expectedErrorMatch: /Missing or invalid authorization header/i,
    },
    {
      name: '2. GET /api/auth/profile - Non-Bearer scheme (Basic)',
      endpoint: '/api/auth/profile',
      method: 'GET',
      headers: { Authorization: 'Basic dXNlcjpwYXNz' },
      expectedStatus: 401,
      expectedErrorMatch: /Missing or invalid authorization header/i,
    },
    {
      name: '3. GET /api/auth/profile - Malformed JWT token',
      endpoint: '/api/auth/profile',
      method: 'GET',
      headers: { Authorization: 'Bearer not-a-valid-jwt-token' },
      expectedStatus: 401,
      expectedErrorMatch: /Invalid or expired token/i,
    },
    {
      name: '4. GET /api/credits/balance - Missing header',
      endpoint: '/api/credits/balance',
      method: 'GET',
      headers: {},
      expectedStatus: 401,
      expectedErrorMatch: /Missing or invalid authorization header/i,
    },
    {
      name: '5. GET /api/credits/balance - Malformed JWT token',
      endpoint: '/api/credits/balance',
      method: 'GET',
      headers: { Authorization: 'Bearer malicious-forged-token' },
      expectedStatus: 401,
      expectedErrorMatch: /Invalid or expired token/i,
    },
    {
      name: '6. GET /api/users/history - Missing header',
      endpoint: '/api/users/history',
      method: 'GET',
      headers: {},
      expectedStatus: 401,
      expectedErrorMatch: /Missing or invalid authorization header/i,
    },
    {
      name: '7. GET /api/users/history - Malformed JWT token',
      endpoint: '/api/users/history',
      method: 'GET',
      headers: { Authorization: 'Bearer malicious-forged-token' },
      expectedStatus: 401,
      expectedErrorMatch: /Invalid or expired token/i,
    },
    {
      name: '8. POST /api/auth/become-creator - Missing header',
      endpoint: '/api/auth/become-creator',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bio: 'Test creator bio' }),
      expectedStatus: 401,
      expectedErrorMatch: /Missing or invalid authorization header/i,
    },
    {
      name: '9. POST /api/auth/become-creator - Malformed JWT token',
      endpoint: '/api/auth/become-creator',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer fake-token-12345',
      },
      body: JSON.stringify({ bio: 'Test creator bio' }),
      expectedStatus: 401,
      expectedErrorMatch: /Invalid or expired token/i,
    },
    {
      name: '10. GET /api/admin/stats - Missing header',
      endpoint: '/api/admin/stats',
      method: 'GET',
      headers: {},
      expectedStatus: 401,
      expectedErrorMatch: /Missing or invalid authorization header/i,
    },
    {
      name: '11. GET /api/admin/stats - Malformed JWT token',
      endpoint: '/api/admin/stats',
      method: 'GET',
      headers: { Authorization: 'Bearer fake-admin-token' },
      expectedStatus: 401,
      expectedErrorMatch: /Invalid or expired token/i,
    },
    {
      name: '12. Fake cross-project signed JWT simulation',
      endpoint: '/api/auth/profile',
      method: 'GET',
      headers: {
        // Syntactically well-formed JWT with mock claims for another project
        Authorization: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3OC0xMjM0LTEyMzQtMTIzNC0xMjM0NTY3ODEyMzQiLCJhdWQiOiJhdXRoZW50aWNhdGVkIiwicm9sZSI6ImF1dGhlbnRpY2F0ZWQiLCJpc3MiOiJzdXBhYmFzZS1vdGhlci1wcm9qZWN0In0.dummySignatureCheck',
      },
      expectedStatus: 401,
      expectedErrorMatch: /Invalid or expired token/i,
    },
  ]

  let passed = 0
  let failed = 0

  for (const tc of testCases) {
    try {
      const res = await fetch(`${baseUrl}${tc.endpoint}`, {
        method: tc.method,
        headers: tc.headers,
        body: tc.body,
      })
      const text = await res.text()
      let json
      try {
        json = JSON.parse(text)
      } catch {
        json = { raw: text }
      }

      const statusMatch = res.status === tc.expectedStatus
      const errorMatch = tc.expectedErrorMatch ? tc.expectedErrorMatch.test(json.error || text) : true

      if (statusMatch && errorMatch) {
        console.log(`[PASS] ${tc.name} -> HTTP ${res.status} (Matched: "${json.error}")`)
        passed++
      } else {
        console.error(`[FAIL] ${tc.name}`)
        console.error(`       Expected HTTP ${tc.expectedStatus}, got ${res.status}`)
        console.error(`       Response body:`, json)
        failed++
      }
    } catch (err) {
      console.error(`[ERROR] ${tc.name}:`, err.message)
      failed++
    }
  }

  server.close()

  console.log(`\nResults: ${passed} passed, ${failed} failed out of ${testCases.length} tests.`)
  if (failed > 0) process.exit(1)
}

runAuthBoundaryTests().catch((err) => {
  console.error('Fatal test error:', err)
  process.exit(1)
})
