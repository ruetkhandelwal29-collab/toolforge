/**
 * PostgreSQL SSL/TLS Configuration Resolver
 *
 * Enforces strict certificate verification policies:
 * - In STAGING / PRODUCTION: Mandates a valid CA certificate and sets rejectUnauthorized: true.
 *   Fails closed (throws descriptive error and aborts startup) if CA is missing, unreadable,
 *   empty, or malformed.
 * - In DEVELOPMENT: Permits fallback to rejectUnauthorized: false only if no CA certificate
 *   is configured. If a CA certificate is configured in development, strict verification is used.
 *
 * Supports:
 * - DATABASE_SSL_CA_PATH (file path relative to backend root or absolute)
 * - DATABASE_SSL_CA (inline PEM certificate string)
 */

import { existsSync, readFileSync } from 'node:fs'
import { resolve, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = resolve(fileURLToPath(import.meta.url), '..')
export const defaultBackendDir = resolve(__dirname, '../..')

/**
 * Resolves the PostgreSQL SSL connection configuration based on environment variables and mode.
 *
 * @param {Object} [envVars=process.env] - environment variables dictionary
 * @param {boolean} [isStaging=false] - whether strict staging/production verification is mandated
 * @param {string} [baseDir=defaultBackendDir] - base directory to resolve relative CA paths
 * @returns {{ rejectUnauthorized: boolean, ca?: string }}
 */
export function resolveSslConfig(envVars = process.env, isStaging = false, baseDir = defaultBackendDir) {
  const caPath = envVars.DATABASE_SSL_CA_PATH
  const caInline = envVars.DATABASE_SSL_CA

  // 1. Path-based CA configuration
  if (caPath !== undefined && caPath !== null) {
    if (typeof caPath !== 'string' || !caPath.trim()) {
      throw new Error('[SAFETY VIOLATION] DATABASE_SSL_CA_PATH is defined but empty or invalid.')
    }

    const trimmedPath = caPath.trim()
    const resolvedPath = isAbsolute(trimmedPath) ? trimmedPath : resolve(baseDir, trimmedPath)

    if (!existsSync(resolvedPath)) {
      throw new Error(
        `[SAFETY VIOLATION] Configured CA certificate file not found: "${trimmedPath}" (resolved: "${resolvedPath}"). Staging execution aborted.`
      )
    }

    let caContent
    try {
      caContent = readFileSync(resolvedPath, 'utf8')
    } catch (readErr) {
      throw new Error(
        `[SAFETY VIOLATION] Failed to read CA certificate file: "${trimmedPath}". ${readErr.message}`
      )
    }

    if (!caContent || !caContent.trim()) {
      throw new Error(
        `[SAFETY VIOLATION] Configured CA certificate file is empty: "${trimmedPath}". Staging execution aborted.`
      )
    }

    const trimmedCert = caContent.trim()
    if (!trimmedCert.includes('CERTIFICATE')) {
      throw new Error(
        `[SAFETY VIOLATION] Configured CA file does not appear to contain a valid PEM certificate: "${trimmedPath}". Staging execution aborted.`
      )
    }

    return {
      rejectUnauthorized: true,
      ca: trimmedCert,
    }
  }

  // 2. Inline string CA configuration
  if (caInline !== undefined && caInline !== null) {
    if (typeof caInline !== 'string' || !caInline.trim()) {
      throw new Error('[SAFETY VIOLATION] DATABASE_SSL_CA is defined but empty or invalid.')
    }

    const trimmedCert = caInline.trim()
    if (!trimmedCert.includes('CERTIFICATE')) {
      throw new Error(
        '[SAFETY VIOLATION] DATABASE_SSL_CA does not appear to contain a valid PEM certificate. Staging execution aborted.'
      )
    }

    return {
      rejectUnauthorized: true,
      ca: trimmedCert,
    }
  }

  // 3. Staging mode strictly mandates strict certificate verification (FAIL-CLOSED)
  if (isStaging) {
    throw new Error(
      '[SAFETY VIOLATION] Staging mode mandates strict TLS certificate verification (rejectUnauthorized: true), but no trusted CA certificate was provided! Please set DATABASE_SSL_CA_PATH (e.g. certs/supabase-staging-ca.crt) or DATABASE_SSL_CA. Staging execution aborted.'
    )
  }

  // 4. Development mode fallback (unencrypted connections prohibited, but allows internal CA without custom root)
  return { rejectUnauthorized: false }
}
