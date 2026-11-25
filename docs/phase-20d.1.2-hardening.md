# PHASE 20D.1.2: API CREDENTIAL ISOLATION & EXECUTOR TRANSPORT HARDENING
## Technical Specification, Hardening Report & Verification Invariants

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Phase:** 20D Stage 1.2 (Authorized Local Scope Only)  
**Date:** November 2026  
**Status:** HARDENING COMPLETE — READY FOR FINAL STAGE 1 REVIEW  

---

## 1. EXECUTIVE SUMMARY & SAFETY ATTESTATION

Phase 20D.1.2 hardened the local process isolation architecture between the API Gateway (`toolforge-api`) and the Worker (`toolforge-executor`):
- **Zero Database Operations:** No connections to PostgreSQL or Supabase were initialized. No migrations or DDL/DML executed.
- **Zero External AI Calls:** Zero live requests to Google Gemini or external providers.
- **Zero Environment File Modifications:** `.env`, `.env.staging`, and all environment files remained completely unmodified.
- **Zero Secret Exposure:** No secret keys or credential values were logged or printed.
- **Zero Git Changes:** No commits or pushes were performed.

---

## 2. SECURITY ISSUES CORRECTED IN THIS PHASE

### 2.1 Fail-Closed Internal Authentication (`INTERNAL_RPC_SECRET`)
- **Problem:** Previously, `INTERNAL_RPC_SECRET` had a fallback to `'dev-internal-rpc-secret-12345678'` in non-test runtime schemas. If omitted in deployment, the system silently started with a publicly predictable shared key.
- **Fix:** Implemented `validateRpcSecret(secret, isTest)`. In non-test execution (`development`, `staging`, `production`), the secret is strictly required, must be at least 32 characters, and cannot be any known predictable default (`dev-internal-rpc-secret-12345678`, repeated characters, etc.). Startup fails closed immediately if invalid.

### 2.2 Canonical Transport Signature Hardening
- **Problem:** The previous signature preimage `${timestamp}.${nonce}.${JSON.stringify(body)}` did not bind the HTTP method, request path, or intended audience, making it vulnerable to verb tampering and endpoint relay confusion.
- **Fix:** Implemented `buildCanonicalMessage()` binding:
  ```
  V1
  <METHOD>
  <PATH>
  <TIMESTAMP>
  <NONCE>
  <AUDIENCE>
  <BODY_SHA256_HEX>
  ```
  Both `ExecutionClient.js` and `executor/auth.js` construct identical canonical messages. Added pre-comparison format validation rejecting malformed hex signatures (`/^[0-9a-f]{64}$/i`) and timing-safe constant-time verification via `crypto.timingSafeEqual`.

### 2.3 Nonce Replay Protection & Memory Bounding
- **Problem:** The in-memory nonce cache had no size cap, creating an unbounded heap memory exhaustion vulnerability under high request volume, and lacked strict nonce format checks.
- **Fix:** Implemented configurable `MAX_NONCE_CACHE_SIZE` (default: 10,000) with automatic eviction of expired nonces. When capacity is saturated, incoming requests are safely rejected with HTTP 503 `NONCE_CACHE_EXHAUSTED`. Nonce format is strictly validated against UUID syntax (`/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i`).

### 2.4 API Environment Separation & Legacy Schema Removal
- **Problem:** `backend/src/config/env.js` ran an eager top-level `validateEnv()` on module import, requiring `GEMINI_API_KEY` even in API Gateway processes. Additionally, `server.js` transitively imported `ToolExecutor.js`, which eagerly imported `GeminiProvider.js`.
- **Fix:** 
  1. Updated `backend/src/config/env.js` to validate `apiEnvSchema` at top-level. `apiEnvSchema` completely omits `GEMINI_API_KEY`.
  2. Decoupled `ToolExecutor.js` from eager `ProviderRegistry.js` imports by dynamically loading the provider only inside `execute()`.
  3. API startup no longer requires `GEMINI_API_KEY`.

### 2.5 Database Credential Preparation (`DATABASE_APP_URL`)
- **Problem:** `backend/src/config/database.js` bound directly to `env.DATABASE_URL` (`postgres`), with no mechanism to enforce unprivileged application roles.
- **Fix:** Implemented `resolveDatabaseUrl(envVars, { isTest })`. In staging or production, missing `DATABASE_APP_URL` strictly throws `[SECURITY FATAL] DATABASE_APP_URL is missing` and prevents silent fallback to the privileged database owner connection string.

### 2.6 Strict Executor Input Allowlists & Error Sanitization
- **Problem:** The executor accepted arbitrary provider names, arbitrary models, and unconstrained generation configs.
- **Fix:** In `IsolatedToolExecutor.js`:
  - `ALLOWED_PROVIDERS`: `['gemini']`
  - `ALLOWED_MODELS`: `['gemini-1.5-flash', 'gemini-1.5-pro', 'gemini-2.0-flash', 'gemini-2.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.8-flash']`
  - `validateGenerationConfig()`: Restricts keys to `temperature` (0.0–2.0), `topP` (0.0–1.0), `topK` (1–100), `maxOutputTokens` (1–8192), `stopSequences`, `candidateCount`. Unknown keys throw HTTP 422.
  - Input payload size cap: 256 KB. Rendered prompt cap: 512 KB.
  - Hardened error sanitization redacts API keys (`AIza...`), UUIDs, local system paths (`C:\...`, `/Users/...`, `/home/...`), and echoed prompt template text.

---

## 3. SUPABASE AUTHENTICATION REVIEW (SERVICE ROLE VS LOCAL JWKS)

An evaluation was performed on replacing `SUPABASE_SERVICE_ROLE_KEY` with local JWT verification using Supabase's public JWKS:

1. **Signing Algorithm Reality:**
   - Standard Supabase Auth projects historically default to symmetric HMAC-SHA256 (`HS256`) using a shared `JWT_SECRET`.
   - JWKS (JSON Web Key Set) distributes *public* keys and applies only to asymmetric algorithms (`RS256`, `ES256`). If the Supabase project is configured with `HS256`, public JWKS verification is mathematically impossible without the shared `JWT_SECRET`.
2. **Issuer & Audience Validation:**
   - Issuer: `https://<ref>.supabase.co/auth/v1`
   - Audience: `'authenticated'`
3. **Session Revocation Semantics:**
   - Calling `supabaseAdmin.auth.getUser(token)` performs an active HTTP probe to Supabase Auth, guaranteeing immediate revocation if a user is deleted, suspended, or has signed out.
   - Stateless local JWT verification cannot detect administrative user bans or password resets until token expiration (up to 1 hour).
4. **Architectural Recommendation:**
   - In the absence of an audited external JOSE library in `backend/package.json`, implementing a custom RSA/ECDSA parser from scratch introduces high cryptographic risk.
   - Retaining `supabaseAdmin.auth.getUser(token)` maintains synchronous revocation enforcement. The blast radius of `SUPABASE_SERVICE_ROLE_KEY` is mitigated by keeping it confined strictly to `backend/src/middleware/auth.js` and excluding it from the Executor Worker.

---

## 4. TEST VERIFICATION RESULTS

Executed test suite: `node --test backend/tests/process-isolation.test.js`

```
▶ Phase 20D.1.2 — API Credential Isolation & Transport Hardening Suite
  ▶ 1. Static Module Import Boundaries & Credential Isolation
    ✔ 1.1 API routes and middleware do not import GeminiProvider directly (7.98ms)
    ✔ 1.2 API routes do not import ToolExecutor directly (5.66ms)
    ✔ 1.3 app.js does not import ToolExecutor or GeminiProvider (0.40ms)
  ✔ 1. Static Module Import Boundaries & Credential Isolation (14.60ms)
  ▶ 2. Fail-Closed Authentication Secret Validation
    ✔ 2.1 Rejects missing internal RPC secret in non-test mode (0.41ms)
    ✔ 2.2 Rejects weak or insufficiently random secrets (< 32 chars) in non-test mode (0.13ms)
    ✔ 2.3 Rejects insecure development default secrets in non-test mode (0.14ms)
    ✔ 2.4 Permits valid 32+ char secret in non-test mode (0.13ms)
  ✔ 2. Fail-Closed Authentication Secret Validation (1.03ms)
  ▶ 3. Canonical Transport Signature Hardening & Tamper Resistance
    ✔ 3.1 Rejects request without authentication headers with HTTP 401 (2.36ms)
    ✔ 3.2 Rejects malformed signature format before cryptographic comparison (0.67ms)
    ✔ 3.3 Rejects malformed nonce format with HTTP 400 (0.31ms)
    ✔ 3.4 Method Tampering: Signature created for POST is rejected when checked against PUT (1.03ms)
    ✔ 3.5 Path Tampering: Signature created for /internal/execute is rejected on /internal/health (0.47ms)
    ✔ 3.6 Body Tampering: Tampering with a single byte in the request body invalidates signature (0.60ms)
    ✔ 3.7 Rejects expired internal request (> 60s clock drift) with HTTP 401 (0.22ms)
    ✔ 3.8 Rejects replayed internal request with identical nonce with HTTP 409 (2.52ms)
    ✔ 3.9 Nonce cache capacity exhaustion rejects new requests with HTTP 503 (0.82ms)
  ✔ 3. Canonical Transport Signature Hardening & Tamper Resistance (14.56ms)
  ▶ 4. Database Credential Preparation & Fail-Closed URL Selection
    ✔ 4.1 In staging or production mode, missing DATABASE_APP_URL fails closed and blocks fallback (0.18ms)
    ✔ 4.2 Selects DATABASE_APP_URL when provided (0.08ms)
    ✔ 4.3 Fails closed if neither DATABASE_APP_URL nor DATABASE_URL is configured in development (0.16ms)
  ✔ 4. Database Credential Preparation & Fail-Closed URL Selection (0.76ms)
  ▶ 5. API Gateway Environment Separation
    ✔ 5.1 API Gateway configuration does NOT require GEMINI_API_KEY (0.14ms)
    ✔ 5.2 Executor configuration does NOT require API database credentials (0.08ms)
  ✔ 5. API Gateway Environment Separation (0.29ms)
  ▶ 6. Executor Input Validation Allowlists & Bounds
    ✔ 6.1 Rejects unsupported AI provider with HTTP 422 (0.39ms)
    ✔ 6.2 Rejects unauthorized model with HTTP 422 (0.14ms)
    ✔ 6.3 Rejects disallowed generation config fields with HTTP 422 (0.21ms)
    ✔ 6.4 Rejects out-of-bounds generation parameters with HTTP 422 (0.23ms)
    ✔ 6.5 Rejects unsupported input schema types with HTTP 422 (0.36ms)
    ✔ 6.6 Rejects input payloads exceeding maximum size (256 KB) (0.58ms)
  ✔ 6. Executor Input Validation Allowlists & Bounds (2.12ms)
  ▶ 7. Secret & Prompt Redaction in Errors
    ✔ 7.1 Redacts API keys, UUIDs, system file paths, and prompt templates in errors (0.42ms)
  ✔ 7. Secret & Prompt Redaction in Errors (0.47ms)
  ▶ 8. Cryptographic Signing Authority Boundary Mocks
    ✔ 8.1 Issues deterministic signed execution ticket bound to user, tool, nonce, and expiry (0.24ms)
  ✔ 8. Cryptographic Signing Authority Boundary Mocks (0.28ms)
✔ Phase 20D.1.2 — API Credential Isolation & Transport Hardening Suite (34.65ms)
ℹ tests 29 | suites 9 | pass 29 | fail 0 | duration_ms 614.85ms
```

---

## 5. REMAINING ARCHITECTURAL RISKS & LIMITATIONS

1. **Process-Local Nonce Cache:**
   - In-memory `Map` storage does not survive process restarts and is not shared across horizontal worker instances. Clustered deployments require a centralized Redis or database-backed replay ledger.
2. **Symmetric Secret Trust Boundary:**
   - `INTERNAL_RPC_SECRET` is shared between API and Executor. It provides transport authentication between trusted nodes, not independent user authorization. An API RCE compromise exposes this secret.
3. **Database Migration Readiness:**
   - Database migrations 009 (`toolforge_app`), 010 (`toolforge_fn_owner`), and 011 remain strictly locked and unapplied.

---

## 6. PREREQUISITES FOR STAGE 2 MIGRATION EXECUTION

Before any execution of Migration 009 or database privilege changes:
1. Formal user authorization must be explicitly granted for Stage 2.
2. Staging PostgreSQL connection (`eprbvagxxbkxwozgedkx`) must be verified using the Phase 20B environment guard.
3. Pre-migration backup / point-in-time recovery verification must be established.
4. `DATABASE_APP_URL` credential must be provisioned for role `toolforge_app` before switching runtime traffic.
