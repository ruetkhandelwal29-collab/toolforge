/**
 * ToolForge Staging Strict TLS Connection Validator
 *
 * Connects to the dedicated staging PostgreSQL endpoint using mandatory
 * TLS certificate verification (rejectUnauthorized: true) against the
 * Supabase staging Root CA certificate.
 *
 * Guarantees:
 * - Reuses resolveSslConfig() with isStaging = true (rejectUnauthorized: true strictly enforced)
 * - Validates host and port against APPROVED_STAGING_HOST and 5432
 * - Executes strictly inside a read-only transaction (BEGIN; SET TRANSACTION READ ONLY)
 * - Verifies stream.authorized is true (Node.js cryptographic verification)
 * - Rolls back transaction and closes socket cleanly
 * - Zero mutations, zero secrets logged
 */

import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
import pg from 'pg'
import { loadEnvironment } from '../src/config/env.js'
import {
  verifyStagingSafety,
  resolveSslConfig,
  APPROVED_STAGING_HOST,
} from './migrate.js'
import { sanitizeLogString } from '../src/middleware/errorHandler.js'

const { Client } = pg
const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const backendDir = resolve(__dirname, '..')

export async function validateStagingTls() {
  const result = {
    timestamp: new Date().toISOString(),
    configuration: {
      caPathConfigured: null,
      caFileResolved: null,
      caFileLoaded: false,
      caCertLength: null,
      rejectUnauthorized: null,
      targetHost: null,
      targetPort: null,
    },
    tlsValidation: {
      socketAuthorized: false,
      tlsProtocol: null,
      tlsCipher: null,
      peerCertSubject: null,
      peerCertIssuer: null,
      peerCertValidTo: null,
    },
    postgresIdentity: null,
    readOnlyEnforcement: {
      transactionBegun: false,
      readOnlySet: false,
      readOnlySetting: null,
      rolledBack: false,
      connectionClosed: false,
    },
    success: false,
    error: null,
  }

  // 1. Explicit staging environment loading
  process.env.NODE_ENV = 'staging'
  try {
    loadEnvironment(process.env, backendDir)
  } catch (err) {
    result.error = `Environment load failed: ${sanitizeLogString(err.message)}`
    return result
  }

  const databaseUrl = process.env.DATABASE_URL
  result.configuration.caPathConfigured = process.env.DATABASE_SSL_CA_PATH || null

  // 2. Strict Host & Port Safety Verification
  try {
    verifyStagingSafety(databaseUrl, true)
  } catch (safetyErr) {
    result.error = `Safety violation: ${sanitizeLogString(safetyErr.message)}`
    return result
  }

  // Parse URL safely to extract host/port
  let parsedUrl
  try {
    parsedUrl = new URL(databaseUrl)
    result.configuration.targetHost = parsedUrl.hostname
    result.configuration.targetPort = parsedUrl.port || '5432'
  } catch {
    result.error = 'Failed to parse DATABASE_URL'
    return result
  }

  // 3. Resolve SSL Configuration with mandatory strict verification
  let sslConfig
  try {
    sslConfig = resolveSslConfig(process.env, true, backendDir)
    result.configuration.rejectUnauthorized = sslConfig.rejectUnauthorized
    result.configuration.caFileLoaded = Boolean(sslConfig.ca && sslConfig.ca.length > 0)
    result.configuration.caCertLength = sslConfig.ca ? sslConfig.ca.length : 0
  } catch (sslErr) {
    result.error = `SSL resolution failed: ${sanitizeLogString(sslErr.message)}`
    return result
  }

  if (sslConfig.rejectUnauthorized !== true) {
    result.error = 'CRITICAL INVARIANT VIOLATION: rejectUnauthorized must be true for staging'
    return result
  }

  if (!sslConfig.ca) {
    result.error = 'CRITICAL INVARIANT VIOLATION: ca certificate content missing from sslConfig'
    return result
  }

  // 4. Connect via pg.Client with strict TLS
  const client = new Client({
    connectionString: databaseUrl,
    ssl: sslConfig,
    connectionTimeoutMillis: 15000,
  })

  let connected = false

  try {
    await client.connect()
    connected = true

    // Inspect underlying TLS socket
    const tlsStream = client.connection?.stream
    if (tlsStream) {
      result.tlsValidation.socketAuthorized = Boolean(tlsStream.authorized)
      result.tlsValidation.tlsProtocol = tlsStream.getProtocol ? tlsStream.getProtocol() : 'unknown'
      const cipher = tlsStream.getCipher ? tlsStream.getCipher() : null
      result.tlsValidation.tlsCipher = cipher ? `${cipher.name} (${cipher.version})` : 'unknown'

      const peerCert = tlsStream.getPeerCertificate ? tlsStream.getPeerCertificate() : null
      if (peerCert) {
        result.tlsValidation.peerCertSubject = peerCert.subject || null
        result.tlsValidation.peerCertIssuer = peerCert.issuer || null
        result.tlsValidation.peerCertValidTo = peerCert.valid_to || null
      }
    }

    if (!result.tlsValidation.socketAuthorized) {
      throw new Error('TLS socket reports authorized === false! Certificate verification failed.')
    }

    // 5. Strict Read-Only Transaction
    await client.query('BEGIN')
    result.readOnlyEnforcement.transactionBegun = true

    await client.query('SET TRANSACTION READ ONLY')
    result.readOnlyEnforcement.readOnlySet = true

    const readOnlyCheck = await client.query("SHOW transaction_read_only")
    const isReadOnly = readOnlyCheck.rows[0]?.transaction_read_only === 'on'
    result.readOnlyEnforcement.readOnlySetting = isReadOnly ? 'on' : 'off'

    if (!isReadOnly) {
      throw new Error('Database refused SET TRANSACTION READ ONLY! Halting.')
    }

    // 6. Identity Verification Queries
    const identityRes = await client.query(`
      SELECT
        current_database() AS db_name,
        current_user AS user_name,
        current_schema() AS schema_name,
        inet_server_port() AS server_port,
        current_setting('transaction_read_only') AS tx_read_only
    `)

    result.postgresIdentity = {
      databaseName: identityRes.rows[0].db_name,
      currentUser: identityRes.rows[0].user_name,
      currentSchema: identityRes.rows[0].schema_name,
      serverPort: identityRes.rows[0].server_port || 5432,
      txReadOnlySetting: identityRes.rows[0].tx_read_only,
    }

    result.success = true

  } catch (err) {
    result.error = sanitizeLogString(err.message || 'Unknown database error')
  } finally {
    if (connected) {
      try {
        await client.query('ROLLBACK')
        result.readOnlyEnforcement.rolledBack = true
      } catch (rollbackErr) {
        result.error = `Rollback error: ${sanitizeLogString(rollbackErr.message)}`
      }

      try {
        await client.end()
        result.readOnlyEnforcement.connectionClosed = true
      } catch (closeErr) {
        result.error = `Close error: ${sanitizeLogString(closeErr.message)}`
      }
    }
  }

  return result
}

// CLI invocation
if (process.argv[1] && resolve(process.argv[1]) === resolve(__filename)) {
  validateStagingTls()
    .then((res) => {
      console.log('── STAGING STRICT TLS VALIDATION RESULT ──')
      console.log(JSON.stringify(res, null, 2))
      if (!res.success) {
        process.exit(1)
      }
      process.exit(0)
    })
    .catch((err) => {
      console.error('Fatal TLS validation failure:', sanitizeLogString(err.message))
      process.exit(1)
    })
}
