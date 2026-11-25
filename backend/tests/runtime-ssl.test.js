/**
 * Phase 18 — Task 2O.3 & 2O.4: Runtime Database TLS Configuration & Fail-Closed Invariant Suite
 *
 * Verifies that the Express runtime database pool and PostgreSQL SSL resolver:
 * 1. Mandate strict TLS verification (rejectUnauthorized: true) in staging mode.
 * 2. Load and verify CA certificates via DATABASE_SSL_CA_PATH and DATABASE_SSL_CA.
 * 3. Fail closed if CA certificate is missing, unreadable, empty, or malformed in staging.
 * 4. Permit safe fallback to rejectUnauthorized: false in development ONLY when no CA is set.
 * 5. Enable rejectUnauthorized: true in development if a CA is explicitly provided.
 * 6. Never expose credentials, database passwords, or certificate bodies in errors.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { resolveSslConfig } from '../src/config/ssl.js'
import { pool, sslConfig } from '../src/config/database.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const backendDir = path.resolve(__dirname, '..')

const VALID_SAMPLE_CA = `-----BEGIN CERTIFICATE-----
MIIBkTCB+wIJAKH4gqV3Z123MAoGCCqGSM49BAMCMBMxETAPBgNVBAMMCHN1cGFi
YXNlMB4XDTI0MDEwMTAwMDAwMFoXDTM0MDEwMTAwMDAwMFowEzERMA8GA1UEAwwI
c3VwYWJhc2UwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAR+samplecertificate
bodyherefakefortestingpurposesonlynotarealprivatekeyorcertificate
-----END CERTIFICATE-----`

describe('Phase 18 — Task 2O.3 & 2O.4: Runtime Database TLS Invariant Suite', () => {

  describe('1. Express Database Pool Export & Integration', () => {
    it('1.1 database.js exports active Pool instance and sslConfig', () => {
      assert.ok(pool, 'database.js must export pool')
      assert.ok(sslConfig, 'database.js must export sslConfig')
      assert.equal(typeof sslConfig.rejectUnauthorized, 'boolean')
    })
  })

  describe('2. Fail-Closed Staging Enforcement', () => {
    it('2.1 Staging mode throws safety violation error when CA is missing (fails closed)', () => {
      assert.throws(
        () => {
          resolveSslConfig({}, true, backendDir)
        },
        (err) => {
          assert.match(err.message, /\[SAFETY VIOLATION\] Staging mode mandates strict TLS certificate verification/)
          assert.match(err.message, /rejectUnauthorized: true/)
          return true
        }
      )
    })

    it('2.2 Staging mode throws when DATABASE_SSL_CA_PATH points to non-existent file', () => {
      assert.throws(
        () => {
          resolveSslConfig({ DATABASE_SSL_CA_PATH: 'non/existent/ca.crt' }, true, backendDir)
        },
        (err) => {
          assert.match(err.message, /Configured CA certificate file not found/)
          assert.match(err.message, /non\/existent\/ca\.crt/)
          return true
        }
      )
    })

    it('2.3 Staging mode throws when DATABASE_SSL_CA_PATH is empty string or whitespace', () => {
      assert.throws(
        () => {
          resolveSslConfig({ DATABASE_SSL_CA_PATH: '   ' }, true, backendDir)
        },
        /DATABASE_SSL_CA_PATH is defined but empty or invalid/
      )
    })

    it('2.4 Staging mode throws when CA file exists but is empty (0 bytes)', () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-ssl-empty-'))
      const emptyCaPath = path.join(tempDir, 'empty.crt')
      fs.writeFileSync(emptyCaPath, '')

      try {
        assert.throws(
          () => {
            resolveSslConfig({ DATABASE_SSL_CA_PATH: emptyCaPath }, true, backendDir)
          },
          /Configured CA certificate file is empty/
        )
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true })
      }
    })

    it('2.5 Staging mode throws when CA file does not contain valid PEM certificate', () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-ssl-malformed-'))
      const malformedCaPath = path.join(tempDir, 'malformed.crt')
      fs.writeFileSync(malformedCaPath, 'this is random text without certificate pem markers')

      try {
        assert.throws(
          () => {
            resolveSslConfig({ DATABASE_SSL_CA_PATH: malformedCaPath }, true, backendDir)
          },
          /does not appear to contain a valid PEM certificate/
        )
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true })
      }
    })

    it('2.6 Staging mode throws when DATABASE_SSL_CA inline string is not a valid PEM certificate', () => {
      assert.throws(
        () => {
          resolveSslConfig({ DATABASE_SSL_CA: 'not-a-pem' }, true, backendDir)
        },
        /DATABASE_SSL_CA does not appear to contain a valid PEM certificate/
      )
    })
  })

  describe('3. Successful CA Resolution in Staging and Development', () => {
    it('3.1 Resolves valid relative CA path with rejectUnauthorized: true and ca content', () => {
      const tempDir = fs.mkdtempSync(path.join(backendDir, 'temp-cert-test-'))
      const certPath = path.join(tempDir, 'test-ca.crt')
      fs.writeFileSync(certPath, VALID_SAMPLE_CA)

      try {
        const relativePath = path.relative(backendDir, certPath)
        const config = resolveSslConfig({ DATABASE_SSL_CA_PATH: relativePath }, true, backendDir)

        assert.equal(config.rejectUnauthorized, true)
        assert.equal(config.ca, VALID_SAMPLE_CA)
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true })
      }
    })

    it('3.2 Resolves valid absolute CA path with rejectUnauthorized: true', () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-ssl-abs-'))
      const certPath = path.join(tempDir, 'abs-ca.crt')
      fs.writeFileSync(certPath, VALID_SAMPLE_CA)

      try {
        const config = resolveSslConfig({ DATABASE_SSL_CA_PATH: certPath }, true, backendDir)
        assert.equal(config.rejectUnauthorized, true)
        assert.equal(config.ca, VALID_SAMPLE_CA)
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true })
      }
    })

    it('3.3 Resolves valid inline DATABASE_SSL_CA string with rejectUnauthorized: true', () => {
      const config = resolveSslConfig({ DATABASE_SSL_CA: VALID_SAMPLE_CA }, true, backendDir)
      assert.equal(config.rejectUnauthorized, true)
      assert.equal(config.ca, VALID_SAMPLE_CA)
    })

    it('3.4 Staging CA on disk (certs/supabase-staging-ca.crt) resolves successfully', () => {
      const stagingCaPath = path.join(backendDir, 'certs', 'supabase-staging-ca.crt')
      if (fs.existsSync(stagingCaPath)) {
        const config = resolveSslConfig(
          { DATABASE_SSL_CA_PATH: 'certs/supabase-staging-ca.crt' },
          true,
          backendDir
        )
        assert.equal(config.rejectUnauthorized, true)
        assert.ok(config.ca.includes('BEGIN CERTIFICATE'))
      }
    })
  })

  describe('4. Development Mode Permissive Fallback & CA Handling', () => {
    it('4.1 Development mode falls back to rejectUnauthorized: false when no CA is provided', () => {
      const config = resolveSslConfig({}, false, backendDir)
      assert.deepEqual(config, { rejectUnauthorized: false })
    })

    it('4.2 Development mode upgrades to rejectUnauthorized: true when CA is provided', () => {
      const config = resolveSslConfig({ DATABASE_SSL_CA: VALID_SAMPLE_CA }, false, backendDir)
      assert.equal(config.rejectUnauthorized, true)
      assert.equal(config.ca, VALID_SAMPLE_CA)
    })
  })

  describe('5. Error Secret & Credential Redaction', () => {
    it('5.1 Error messages do NOT print certificate bodies or database passwords', () => {
      try {
        resolveSslConfig({ DATABASE_SSL_CA_PATH: 'missing-ca.crt' }, true, backendDir)
      } catch (err) {
        assert.ok(!err.message.includes('password='))
        assert.ok(!err.message.includes('BEGIN CERTIFICATE'))
        assert.ok(err.message.includes('missing-ca.crt'))
      }
    })
  })
})
