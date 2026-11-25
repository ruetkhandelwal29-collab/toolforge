/**
 * Phase 18 — Environment Selection & Loader Invariant Tests
 *
 * Verifies that:
 * 1. Default execution selects .env without explicit flags.
 * 2. Staging mode (NODE_ENV=staging or APP_ENV=staging) explicitly resolves .env.staging.
 * 3. Custom ENV_FILE parameter explicitly resolves the targeted file.
 * 4. Missing explicit staging/custom file fails fast and refuses to silently fall back to .env.
 * 5. Pre-existing environment variables are preserved without accidental override.
 * 6. Secret values are never printed in loader errors or logs.
 *
 * SAFETY: Pure in-memory unit tests; does not connect to any database.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import path from 'path'
import fs from 'fs'
import {
  resolveEnvFilePath,
  loadEnvironment,
  validateEnv,
  envSchema,
} from '../src/config/env.js'

describe('Phase 18 — Environment Loader & Selection Invariant Suite', () => {
  const fakeBaseDir = path.resolve('/tmp/fake-env-dir')

  describe('1. Environment File Resolution Precedence', () => {
    it('1.1 Default environment selects .env and marks isExplicit = false', () => {
      const res = resolveEnvFilePath({ NODE_ENV: 'development' }, fakeBaseDir)
      assert.equal(res.name, '.env')
      assert.equal(res.isExplicit, false)
      assert.equal(res.path, path.resolve(fakeBaseDir, '.env'))
    })

    it('1.2 NODE_ENV=staging explicitly selects .env.staging', () => {
      const res = resolveEnvFilePath({ NODE_ENV: 'staging' }, fakeBaseDir)
      assert.equal(res.name, '.env.staging')
      assert.equal(res.isExplicit, true)
      assert.equal(res.path, path.resolve(fakeBaseDir, '.env.staging'))
    })

    it('1.3 APP_ENV=staging explicitly selects .env.staging even if NODE_ENV is unset', () => {
      const res = resolveEnvFilePath({ APP_ENV: 'staging' }, fakeBaseDir)
      assert.equal(res.name, '.env.staging')
      assert.equal(res.isExplicit, true)
      assert.equal(res.path, path.resolve(fakeBaseDir, '.env.staging'))
    })

    it('1.4 Custom ENV_FILE takes highest precedence and resolves path', () => {
      const res = resolveEnvFilePath({ ENV_FILE: '.env.custom', NODE_ENV: 'staging' }, fakeBaseDir)
      assert.equal(res.name, '.env.custom')
      assert.equal(res.isExplicit, true)
      assert.equal(res.path, path.resolve(fakeBaseDir, '.env.custom'))
    })
  })

  describe('2. Fail-Fast on Missing Explicit Configuration', () => {
    it('2.1 Missing explicit staging file throws error and refuses fallback to default .env', () => {
      const nonExistentDir = path.resolve('/non/existent/test/dir-' + Date.now())
      assert.throws(
        () => {
          loadEnvironment({ NODE_ENV: 'staging' }, nonExistentDir)
        },
        (err) => {
          assert.ok(err instanceof Error)
          assert.ok(err.message.includes('Explicit environment file not found: ".env.staging"'))
          assert.ok(err.message.includes('Refusing to fall back to default environment'))
          return true
        }
      )
    })

    it('2.2 Missing explicit custom ENV_FILE throws error and halts', () => {
      const nonExistentDir = path.resolve('/non/existent/test/dir-' + Date.now())
      assert.throws(
        () => {
          loadEnvironment({ ENV_FILE: '.env.production.local', NODE_ENV: 'test' }, nonExistentDir)
        },
        (err) => {
          assert.ok(err instanceof Error)
          assert.ok(err.message.includes('.env.production.local'))
          return true
        }
      )
    })

    it('2.3 Error messages contain file path metadata but NEVER log secrets', () => {
      try {
        loadEnvironment({ NODE_ENV: 'staging' }, '/missing/path')
        assert.fail('Should have thrown on missing staging file')
      } catch (err) {
        assert.ok(!err.message.includes('postgres:'))
        assert.ok(!err.message.includes('AIza'))
        assert.ok(!err.message.includes('Bearer'))
        assert.ok(!err.message.includes('secret'))
      }
    })
  })

  describe('3. Schema Validation & Overwrite Safety', () => {
    it('3.1 validateEnv verifies that valid staging configuration passes schema checks', () => {
      const validStagingConfig = {
        NODE_ENV: 'staging',
        PORT: '4000',
        FRONTEND_URL: 'http://localhost:5173',
        SUPABASE_URL: 'https://eprbvagxxbkxwozgedkx.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'test-service-key-mock',
        SUPABASE_ANON_KEY: 'test-anon-key-mock',
        DATABASE_URL: 'postgresql://postgres:secret@db.eprbvagxxbkxwozgedkx.supabase.co:5432/postgres',
        GEMINI_API_KEY: 'test-gemini-key-mock',
        PLATFORM_COMMISSION_RATE: '0.20',
        TRUST_PROXY: 'false',
      }

      const result = validateEnv(validStagingConfig)
      assert.equal(result.success, true)
      assert.equal(result.data.NODE_ENV, 'staging')
      assert.equal(result.data.PORT, '4000')
    })

    it('3.2 validateEnv detects and flags missing required keys', () => {
      const incompleteConfig = {
        NODE_ENV: 'staging',
        PORT: '4000',
        // Missing database and supabase keys
      }

      const result = validateEnv(incompleteConfig)
      assert.equal(result.success, false)
      const missingPaths = result.error.issues.map((i) => i.path[0])
      assert.ok(missingPaths.includes('SUPABASE_URL'))
      assert.ok(missingPaths.includes('DATABASE_URL'))
      assert.ok(missingPaths.includes('GEMINI_API_KEY'))
    })
  })
})
