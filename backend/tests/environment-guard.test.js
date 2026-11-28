/**
 * Phase 20B — Critical Environment Isolation & Test Safety Hardening Suite
 *
 * Verifies all 8 safety scenarios mandated by Phase 20B:
 * 1. Explicit staging configuration -> Allowed
 * 2. Missing staging configuration -> Fail closed
 * 3. Missing project reference -> Fail closed
 * 4. Primary project reference -> Blocked before DB initialization
 * 5. Malformed Supabase URL -> Fail closed
 * 6. Wrong staging reference -> Blocked
 * 7. Accidental default .env fallback -> Blocked
 * 8. Test command without environment selection -> Fail safely
 *
 * SAFETY INVARIANT: Pure in-memory unit tests; zero network or database connections.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import path from 'path'
import {
  extractSupabaseProjectRef,
  assertTestEnvironmentSafety,
  assertRuntimeEnvironmentSafety,
  APPROVED_STAGING_REF,
  KNOWN_PRIMARY_REF,
} from '../src/config/environmentGuard.js'
import { resolveEnvFilePath, loadEnvironment, resolveDatabaseUrl } from '../src/config/env.js'

describe('Phase 20B — Critical Environment Isolation & Safety Suite', () => {

  const validStagingEnv = {
    NODE_ENV: 'staging',
    APP_ENV: 'staging',
    SUPABASE_URL: 'https://eprbvagxxbkxwozgedkx.supabase.co',
    DATABASE_URL: 'postgresql://postgres:secret_pass@db.eprbvagxxbkxwozgedkx.supabase.co:5432/postgres',
    SUPABASE_ANON_KEY: 'mock-anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-key',
  }

  describe('1. Supabase Project Reference Extraction', () => {
    it('1.1 Extracts 20-character ref from standard HTTPS Supabase URL', () => {
      const ref = extractSupabaseProjectRef('https://eprbvagxxbkxwozgedkx.supabase.co')
      assert.equal(ref, 'eprbvagxxbkxwozgedkx')
    })

    it('1.2 Extracts ref from direct database hostname (db.<ref>.supabase.co)', () => {
      const ref = extractSupabaseProjectRef('postgresql://postgres:pass@db.eprbvagxxbkxwozgedkx.supabase.co:5432/postgres')
      assert.equal(ref, 'eprbvagxxbkxwozgedkx')
    })

    it('1.3 Extracts ref from pooler connection username (postgres.<ref>)', () => {
      const ref = extractSupabaseProjectRef('postgresql://postgres.eprbvagxxbkxwozgedkx:pass@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres')
      assert.equal(ref, 'eprbvagxxbkxwozgedkx')
    })

    it('1.4 Returns null for malformed or non-supabase inputs safely', () => {
      assert.equal(extractSupabaseProjectRef(null), null)
      assert.equal(extractSupabaseProjectRef(''), null)
      assert.equal(extractSupabaseProjectRef('http://localhost:5432/postgres'), null)
      assert.equal(extractSupabaseProjectRef('postgresql://postgres:pass@someotherhost.com:5432/db'), null)
    })
  })

  describe('2. Scenario 1: Explicit Staging Configuration Allowed', () => {
    it('2.1 Permits valid staging environment with matching reference', () => {
      const result = assertTestEnvironmentSafety(validStagingEnv)
      assert.equal(result.valid, true)
      assert.equal(result.projectRef, APPROVED_STAGING_REF)
      assert.equal(result.isStaging, true)
    })

    it('2.2 Permits explicit ENV_FILE=.env.staging configuration', () => {
      const envWithFile = {
        ...validStagingEnv,
        NODE_ENV: 'test',
        APP_ENV: undefined,
        ENV_FILE: '.env.staging',
      }
      const result = assertTestEnvironmentSafety(envWithFile)
      assert.equal(result.valid, true)
      assert.equal(result.projectRef, APPROVED_STAGING_REF)
    })
  })

  describe('3. Scenario 2: Missing Staging Configuration Fails Closed', () => {
    it('3.1 Fails closed when SUPABASE_URL is missing', () => {
      const invalidEnv = { ...validStagingEnv, SUPABASE_URL: undefined }
      assert.throws(
        () => assertTestEnvironmentSafety(invalidEnv),
        (err) => {
          assert.match(err.message, /\[FAIL-CLOSED TEST GUARD\]/)
          assert.match(err.message, /SUPABASE_URL is missing or empty/)
          return true
        }
      )
    })

    it('3.2 Fails closed when DATABASE_URL is missing', () => {
      const invalidEnv = { ...validStagingEnv, DATABASE_URL: '' }
      assert.throws(
        () => assertTestEnvironmentSafety(invalidEnv),
        (err) => {
          assert.match(err.message, /\[FAIL-CLOSED TEST GUARD\]/)
          assert.match(err.message, /DATABASE_URL is missing or empty/)
          return true
        }
      )
    })
  })

  describe('4. Scenario 3: Missing Project Reference Fails Closed', () => {
    it('4.1 Rejects SUPABASE_URL without identifiable 20-char project reference', () => {
      const invalidEnv = { ...validStagingEnv, SUPABASE_URL: 'https://example.com/api' }
      assert.throws(
        () => assertTestEnvironmentSafety(invalidEnv),
        (err) => {
          assert.match(err.message, /\[FAIL-CLOSED TEST GUARD\]/)
          assert.match(err.message, /Missing or unidentifiable project reference/)
          return true
        }
      )
    })
  })

  describe('5. Scenario 4: Primary Project Reference Blocked Before DB Initialization (P0)', () => {
    it('5.1 Blocks when SUPABASE_URL targets primary reference nqmanahvoxozqkqexdxr', () => {
      const primaryEnv = {
        ...validStagingEnv,
        SUPABASE_URL: `https://${KNOWN_PRIMARY_REF}.supabase.co`,
      }
      assert.throws(
        () => assertTestEnvironmentSafety(primaryEnv),
        (err) => {
          assert.match(err.message, /CRITICAL SAFETY VIOLATION/)
          assert.match(err.message, /Primary project reference \("nqmanahvoxozqkqexdxr"\) detected/)
          assert.match(err.message, /All database initialization is blocked/)
          return true
        }
      )
    })

    it('5.2 Blocks when DATABASE_URL targets primary reference nqmanahvoxozqkqexdxr', () => {
      const primaryDbEnv = {
        ...validStagingEnv,
        DATABASE_URL: `postgresql://postgres:${KNOWN_PRIMARY_REF}@db.${KNOWN_PRIMARY_REF}.supabase.co:5432/postgres`,
      }
      assert.throws(
        () => assertTestEnvironmentSafety(primaryDbEnv),
        (err) => {
          assert.match(err.message, /CRITICAL SAFETY VIOLATION/)
          assert.match(err.message, /Primary project reference/)
          return true
        }
      )
    })
  })

  describe('6. Scenario 5: Malformed Supabase URL Fails Closed', () => {
    it('6.1 Rejects garbage string as SUPABASE_URL', () => {
      const malformedEnv = { ...validStagingEnv, SUPABASE_URL: 'ht!tp://not-a-valid-url' }
      assert.throws(
        () => assertTestEnvironmentSafety(malformedEnv),
        (err) => {
          assert.match(err.message, /SUPABASE_URL is malformed or invalid/)
          return true
        }
      )
    })

    it('6.2 Rejects garbage string as DATABASE_URL', () => {
      const malformedEnv = { ...validStagingEnv, DATABASE_URL: 'not-a-postgres-url' }
      assert.throws(
        () => assertTestEnvironmentSafety(malformedEnv),
        (err) => {
          assert.match(err.message, /DATABASE_URL is malformed or invalid/)
          return true
        }
      )
    })
  })

  describe('7. Scenario 6: Wrong Staging Reference Blocked', () => {
    it('7.1 Rejects an arbitrary third-party Supabase project ref (e.g. random20charprojref1)', () => {
      const thirdPartyEnv = {
        ...validStagingEnv,
        SUPABASE_URL: 'https://random20charprojref1.supabase.co',
        DATABASE_URL: 'postgresql://postgres:p@db.random20charprojref1.supabase.co:5432/postgres',
      }
      assert.throws(
        () => assertTestEnvironmentSafety(thirdPartyEnv),
        (err) => {
          assert.match(err.message, /Invalid staging project reference/)
          assert.match(err.message, new RegExp(APPROVED_STAGING_REF))
          return true
        }
      )
    })
  })

  describe('8. Scenario 7: Accidental Default .env Fallback Blocked', () => {
    it('8.1 resolveEnvFilePath refuses silent .env fallback when NODE_ENV=test', () => {
      const fakeDir = path.resolve('/tmp/fake-dir')
      const res = resolveEnvFilePath({ NODE_ENV: 'test' }, fakeDir)
      assert.equal(res.isTestRefusal, true)
      assert.equal(res.name, null)
      assert.equal(res.path, '')
    })

    it('8.2 loadEnvironment halts when test mode attempts fallback to .env', () => {
      const fakeDir = path.resolve('/tmp/fake-dir')
      assert.throws(
        () => loadEnvironment({ NODE_ENV: 'test' }, fakeDir, { throwOnMissing: true }),
        (err) => {
          assert.match(err.message, /Test execution requires an explicitly selected staging environment/)
          assert.match(err.message, /Silent fallback to default \.env is blocked/)
          return true
        }
      )
    })
  })

  describe('9. Scenario 8: Test Command Without Environment Selection Fails Safely', () => {
    it('9.1 assertTestEnvironmentSafety blocks when APP_ENV, NODE_ENV, and ENV_FILE are not staging', () => {
      const bareEnv = {
        NODE_ENV: 'test',
        APP_ENV: undefined,
        ENV_FILE: undefined,
        SUPABASE_URL: 'https://eprbvagxxbkxwozgedkx.supabase.co',
        DATABASE_URL: 'postgresql://postgres:p@db.eprbvagxxbkxwozgedkx.supabase.co:5432/postgres',
      }
      assert.throws(
        () => assertTestEnvironmentSafety(bareEnv),
        (err) => {
          assert.match(err.message, /Test execution requires an explicitly selected staging environment/)
          assert.match(err.message, /Silent fallback to default \.env is blocked/)
          return true
        }
      )
    })
  })

  describe('10. Runtime Startup & Secret Sanitization', () => {
    it('10.1 Runtime guard blocks primary project in staging mode', () => {
      assert.throws(
        () =>
          assertRuntimeEnvironmentSafety({
            NODE_ENV: 'staging',
            SUPABASE_URL: `https://${KNOWN_PRIMARY_REF}.supabase.co`,
          }),
        (err) => {
          assert.match(err.message, /RUNTIME SAFETY GUARD/)
          assert.match(err.message, /Primary project reference/)
          return true
        }
      )
    })

    it('10.2 Errors never print credentials or secret values', () => {
      const sensitiveEnv = {
        NODE_ENV: 'staging',
        SUPABASE_URL: `https://${KNOWN_PRIMARY_REF}.supabase.co`,
        DATABASE_URL: 'postgresql://postgres:SUPER_SECRET_PASSWORD_12345@db.somehost.supabase.co:5432/postgres',
      }
      try {
        assertTestEnvironmentSafety(sensitiveEnv)
        assert.fail('Should have thrown')
      } catch (err) {
        assert.ok(!err.message.includes('SUPER_SECRET_PASSWORD_12345'), 'Password must never leak in error message')
        assert.ok(!err.message.includes('SUPER_SECRET'), 'Secrets must never leak in error message')
      }
    })

    it('10.3 Runtime guard blocks primary project in development mode via DATABASE_URL and identifies variable name', () => {
      assert.throws(
        () =>
          assertRuntimeEnvironmentSafety({
            NODE_ENV: 'development',
            DATABASE_URL: `postgresql://postgres.${KNOWN_PRIMARY_REF}:super_secret_pw@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres`,
          }),
        (err) => {
          assert.match(err.message, /RUNTIME SAFETY GUARD/)
          assert.match(err.message, /Primary project reference/)
          assert.match(err.message, /detected in DATABASE_URL/)
          assert.ok(!err.message.includes('super_secret_pw'), 'Password must never leak in error')
          assert.ok(!err.message.includes('aws-0-ap-northeast-1'), 'Host must never leak in error')
          return true
        }
      )
    })

    it('10.4 Runtime guard blocks primary project in development mode via DATABASE_APP_URL and identifies variable name', () => {
      assert.throws(
        () =>
          assertRuntimeEnvironmentSafety({
            NODE_ENV: 'development',
            DATABASE_APP_URL: `postgresql://toolforge_app:my_secret_token@db.${KNOWN_PRIMARY_REF}.supabase.co:5432/postgres`,
          }),
        (err) => {
          assert.match(err.message, /RUNTIME SAFETY GUARD/)
          assert.match(err.message, /Primary project reference/)
          assert.match(err.message, /detected in DATABASE_APP_URL/)
          assert.ok(!err.message.includes('my_secret_token'), 'Secret must never leak in error')
          return true
        }
      )
    })

    it('10.5 Runtime guard blocks primary project in development mode via TOOLFORGE_BOOTSTRAP_DATABASE_URL', () => {
      assert.throws(
        () =>
          assertRuntimeEnvironmentSafety({
            NODE_ENV: 'development',
            TOOLFORGE_BOOTSTRAP_DATABASE_URL: `postgresql://postgres:secret@db.${KNOWN_PRIMARY_REF}.supabase.co:5432/postgres`,
          }),
        (err) => {
          assert.match(err.message, /detected in TOOLFORGE_BOOTSTRAP_DATABASE_URL/)
          assert.ok(!err.message.includes('secret'), 'Credentials must never leak')
          return true
        }
      )
    })

    it('10.6 Runtime guard blocks primary project in production mode', () => {
      assert.throws(
        () =>
          assertRuntimeEnvironmentSafety({
            NODE_ENV: 'production',
            DATABASE_URL: `postgresql://postgres:secret@db.${KNOWN_PRIMARY_REF}.supabase.co:5432/postgres`,
          }),
        (err) => {
          assert.match(err.message, /detected in DATABASE_URL/)
          return true
        }
      )
    })

    it('10.7 Runtime guard accepts approved staging reference without throwing', () => {
      const stagingEnv = {
        NODE_ENV: 'development',
        DATABASE_URL: `postgresql://postgres:pass@db.${APPROVED_STAGING_REF}.supabase.co:5432/postgres`,
        SUPABASE_URL: `https://${APPROVED_STAGING_REF}.supabase.co`,
      }
      const res = assertRuntimeEnvironmentSafety(stagingEnv)
      assert.equal(res.valid, true)
    })

    it('10.8 resolveDatabaseUrl rejects primary project reference fail-closed before pool creation', () => {
      assert.throws(
        () =>
          resolveDatabaseUrl({
            NODE_ENV: 'development',
            DATABASE_URL: `postgresql://postgres.${KNOWN_PRIMARY_REF}:pass@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres`,
          }),
        (err) => {
          assert.match(err.message, /RUNTIME SAFETY GUARD/)
          assert.match(err.message, /Primary project reference/)
          assert.match(err.message, /detected in DATABASE_URL/)
          return true
        }
      )
    })
  })
})
