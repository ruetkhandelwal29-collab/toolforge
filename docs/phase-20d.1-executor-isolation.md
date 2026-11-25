# PHASE 20D.1: EXECUTOR EXTRACTION & ZERO-DATABASE-CHANGE PROCESS ISOLATION
## Architectural Specification, Process Boundaries & Verification Report

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Phase:** 20D Stage 1 (Authorized Scope Only)  
**Date:** November 2026  
**Status:** COMPLETE — READY FOR REVIEW  

---

## 1. EXECUTIVE SUMMARY & AUTHORIZATION COMPLIANCE

In strict compliance with the Phase 20D Stage 1 authorization boundary, the AI execution runtime has been fully extracted from the public-facing API Gateway into an isolated worker process (`toolforge-executor`).

### Absolute Safety Bounds Maintained
- **Zero Database Changes:** Zero migrations were executed, zero DDL/DML statements were run, zero database connections were initiated.
- **Environment Isolation:** No staging or primary Supabase services were contacted (`eprbvagxxbkxwozgedkx` and `nqmanahvoxozqkqexdxr` remained 100% offline).
- **Zero Real AI Calls:** No live calls were made to the Gemini API during test runs; all provider interactions were verified using unit-level contract tests and in-memory mocks.
- **Zero Git Changes:** No commits or pushes were performed.
- **Confidentiality:** Zero credentials, keys, or secret values were exposed.

---

## 2. DUAL-PROCESS TOPOLOGY & PROCESS BOUNDARIES

The monolithic runtime where `app.js` held both PostgreSQL database credentials and the Gemini API key has been replaced with a dual-process architecture.

```
                          ┌────────────────────────────────────────────────────────┐
                          │                      END USER                          │
                          └──────────────────────────┬─────────────────────────────┘
                                                     │ HTTPS (Bearer Supabase JWT)
                                                     ▼
┌──────────────────────────────────────────────────────────────────────────────────────────────┐
│  PROCESS 1: `toolforge-api` (API Gateway & Marketplace Hub)                                  │
│  Port: 5000 (Public Ingress)                                                                 │
│                                                                                              │
│  Responsibilities:                                                                           │
│   • Supabase JWT authentication & session verification (`requireAuth`)                      │
│   • Role-based access control (`requireRole`)                                                │
│   • Marketplace catalog browsing & creator tool moderation                                   │
│   • Credit balance checks & transaction deductions                                          │
│   • Internal execution dispatch via `ExecutionClient`                                        │
│                                                                                              │
│  Secrets & Environment:                                                                      │
│   • Holds: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`                       │
│   • Holds: `INTERNAL_RPC_SECRET`, `INTERNAL_EXECUTOR_URL`                                    │
│   • DOES NOT HOLD: `GEMINI_API_KEY` (Completely removed from API schema)                     │
└──────────────────────────────────────────────┬───────────────────────────────────────────────┘
                                               │ Internal Mutual RPC
                                               │ POST /internal/execute
                                               │ Headers:
                                               │   x-internal-signature (HMAC-SHA256)
                                               │   x-internal-timestamp (±60s clock guard)
                                               │   x-internal-nonce (Single-use replay guard)
                                               │   x-correlation-id (Tracing)
                                               ▼
┌──────────────────────────────────────────────────────────────────────────────────────────────┐
│  PROCESS 2: `toolforge-executor` (Isolated AI Execution Worker)                              │
│  Port: 5001 (Private Loopback / Internal Mesh Only)                                          │
│                                                                                              │
│  Responsibilities:                                                                           │
│   • Internal transport signature & timestamp verification (`verifyInternalAuth`)             │
│   • In-memory replay attack prevention (Nonce LRU cache)                                     │
│   • Tool prompt rendering (`renderPrompt`) & input validation (`validateInputs`)             │
│   • AI provider invocation (`IsolatedToolExecutor` -> `GeminiProvider`)                      │
│   • Execution timeout handling & credential redaction (`[REDACTED_API_KEY]`)                 │
│                                                                                              │
│  Secrets & Environment:                                                                      │
│   • Holds: `GEMINI_API_KEY`, `INTERNAL_RPC_SECRET`                                           │
│   • DOES NOT HOLD: `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`               │
└──────────────────────────────────────────────┬───────────────────────────────────────────────┘
                                               │
                                               │ Outbound TLS (gemini-1.5-flash / pro)
                                               ▼
                                  ┌─────────────────────────┐
                                  │    GOOGLE GEMINI API    │
                                  └─────────────────────────┘
```

---

## 3. MODULE OWNERSHIP & DEPENDENCY REFACTORING

### 3.1 Decoupling Route Metadata from Provider SDKs
Previously, `backend/src/routes/tools.js` imported `isOperational` from `backend/src/services/ai/ProviderRegistry.js`, which directly imported `GeminiProvider.js` and forced `GEMINI_API_KEY` to be present.

To resolve this transitive dependency:
- Created `backend/src/config/providers.js`: Houses metadata dictionaries (`SUPPORTED_PROVIDERS`, `OPERATIONAL_PROVIDERS`, `isOperational`, `isSupported`) without importing any SDKs.
- Updated `backend/src/services/ai/ProviderRegistry.js`: Re-exports provider metadata from `config/providers.js`.
- Updated `backend/src/routes/tools.js`: Imports `isOperational` directly from `config/providers.js`.

### 3.2 Decoupled API Execution Route
`backend/src/routes/execute.js` was modified to eliminate imports of `ToolExecutor` and `GeminiProvider`. It now instantiates `ExecutionClient` and dispatches internal execution requests. The API route continues to handle credit accounting, tool ownership/approval checks, and HTTP response formatting.

### 3.3 New Executor Subsystem Files
1. **`backend/src/executor/config.js`**: Defines `executorEnvSchema` using Joi. Validates `PORT`, `NODE_ENV`, `GEMINI_API_KEY`, `INTERNAL_RPC_SECRET`, and `MAX_EXECUTION_TIMEOUT_MS`. It deliberately forbids and ignores database credentials.
2. **`backend/src/executor/auth.js`**: Implements internal request authentication middleware:
   - Validates `x-internal-signature`, `x-internal-timestamp`, `x-internal-nonce`.
   - Computes HMAC-SHA256 over `${timestamp}.${nonce}.${rawBody}`.
   - Rejects requests outside the ±60-second clock window.
   - Rejects repeated nonces within the retention window using an in-memory cache with automatic TTL cleanup.
3. **`backend/src/executor/IsolatedToolExecutor.js`**: Core execution engine encapsulating prompt interpolation, input schema validation, provider initialization, timeout protection, and regex-based secret redaction (`/(AIza[0-9A-Za-z\-_]{10,})/g`).
4. **`backend/src/executor/server.js`**: Creates the Express worker application with security headers, body parsing (`rawBody` retention for HMAC verification), and `/internal/execute` / `/internal/health` endpoints.
5. **`backend/src/executor/index.js`**: Worker lifecycle manager providing `startExecutor()` and `stopExecutor()`.
6. **`backend/src/services/ExecutionClient.js`**: Client library consumed by `toolforge-api` to dispatch authenticated requests to the worker with signature generation, nonce management, timeouts, and error mapping (503 on network failure, 504 on timeout).
7. **`backend/src/services/SigningAuthority.js`**: Interface specification and mock implementation for cryptographic execution ticket signing and verification.

---

## 4. ENVIRONMENT VARIABLE SEPARATION

| Variable Name | `toolforge-api` (API Gateway) | `toolforge-executor` (Worker) | Purpose & Risk Boundary |
| :--- | :---: | :---: | :--- |
| `PORT` | Required (5000) | Required (5001) | Network port binding |
| `NODE_ENV` | Required | Required | Environment runtime mode |
| `DATABASE_URL` | **Required** | **FORBIDDEN / NOT ACCESSED** | PostgreSQL connection pool |
| `SUPABASE_URL` | **Required** | **FORBIDDEN / NOT ACCESSED** | Supabase Auth API verification |
| `SUPABASE_SERVICE_ROLE_KEY` | **Required** | **FORBIDDEN / NOT ACCESSED** | Administrative Auth validation |
| `GEMINI_API_KEY` | **NOT REQUIRED (REMOVED)** | **Required** | AI generation credential |
| `INTERNAL_EXECUTOR_URL` | **Required** | N/A | Worker endpoint URL |
| `INTERNAL_RPC_SECRET` | **Required** | **Required** | Shared HMAC signing secret |
| `MAX_EXECUTION_TIMEOUT_MS` | Optional | Optional (default: 30000) | Execution execution cutoff |

---

## 5. INTERNAL REQUEST CONTRACT & TRANSPORT SECURITY

### 5.1 Request Format (`POST /internal/execute`)

**Headers:**
```http
Content-Type: application/json
x-internal-signature: <hex-encoded HMAC-SHA256>
x-internal-timestamp: 1731140000
x-internal-nonce: d9a4f210-9c4b-4e67-891d-b8d9f1092b3a
x-correlation-id: req-cor-98234-abc
```

**Payload:**
```json
{
  "execution_id": "7f0a4a82-4c22-48a1-9a1b-312984adbc8e",
  "user_id": "usr_99182a",
  "tool": {
    "id": "tool_12345",
    "name": "Text Summarizer",
    "prompt_template": "Summarize the following text in {{length}} words:\n\n{{text}}",
    "model": "gemini-1.5-flash",
    "config": {
      "temperature": 0.7,
      "maxOutputTokens": 1024
    }
  },
  "inputs": {
    "length": "50",
    "text": "Antigravity is an advanced agentic coding platform..."
  }
}
```

### 5.2 Response Formats

**Success (HTTP 200):**
```json
{
  "success": true,
  "execution_id": "7f0a4a82-4c22-48a1-9a1b-312984adbc8e",
  "result": {
    "output": "Antigravity is an agentic coding platform designed for autonomous development.",
    "raw_response": { ... },
    "duration_ms": 342
  }
}
```

**Failure (HTTP 400 / 500):**
```json
{
  "success": false,
  "error": "Missing required input: text"
}
```

---

## 6. AUTHENTICATION & TRUST BOUNDARY TRUTH

### 6.1 Security Properties of the API-Held HMAC Key
- **Wire Impersonation Prevention:** Prevents untrusted processes or malicious network actors from invoking the internal executor directly without the shared secret.
- **Clock Drift & Replay Resistance:** Rejects stale requests (> 60s) and identical nonces, preventing network capture and replay.
- **SQL Injection Impersonation Defense:** A SQL injection vulnerability under `toolforge_app` cannot forge execution tickets or internal dispatch requests because the database role has no access to `INTERNAL_RPC_SECRET`.

### 6.2 Architectural Limitation & Residual Risk
- **Process Memory Compromise:** If an attacker achieves Remote Code Execution (RCE) on the `toolforge-api` container, they can read `INTERNAL_RPC_SECRET` from the process memory and forge requests to the executor.
- **True Trust Decoupling Solution:** In production environments requiring zero-trust separation between API and Worker, symmetric HMAC should be superseded by an asymmetric signing architecture (Ed25519) where an independent Signing Authority or Hardware Security Module (HSM/KMS) holds the private key.

---

## 7. FAILURE, TIMEOUT & ERROR SHIELDING

1. **Worker Unavailable / Connection Failure:**
   - When the worker is offline, unreachable, or crashing, `ExecutionClient` catches the socket error and surfaces a standard HTTP 503 error (`Service Unavailable: AI execution engine is currently unreachable`).
2. **Execution Timeout:**
   - If an AI call exceeds the configured timeout (`MAX_EXECUTION_TIMEOUT_MS` or client timeout), the request is aborted and mapped to HTTP 504 (`Gateway Timeout: AI execution exceeded time limit`).
3. **Secret Redaction:**
   - All error messages emitted by `IsolatedToolExecutor` pass through regex sanitization replacing any patterns matching `AIza...` with `[REDACTED_API_KEY]`, ensuring provider credentials never leak into audit logs or client responses.

---

## 8. AUTOMATED VERIFICATION RESULTS

### 8.1 Process Isolation Test Suite (`backend/tests/process-isolation.test.js`)
All 14 tests across 5 invariant suites passed with zero failures:
```
▶ Phase 20D.1 — Process Isolation & Executor Extraction Suite
  ▶ 1. Static Module Import Boundaries
    ✔ 1.1 API routes and middleware do not import GeminiProvider directly (7.97ms)
    ✔ 1.2 API routes do not import ToolExecutor directly (4.27ms)
    ✔ 1.3 app.js does not import ToolExecutor or GeminiProvider (0.31ms)
  ✔ 1. Static Module Import Boundaries (13.08ms)
  ▶ 2. Environment Configuration Independence
    ✔ 2.1 API Gateway configuration does NOT require a Gemini API key (0.86ms)
    ✔ 2.2 Executor configuration does NOT require API database credentials (0.20ms)
  ✔ 2. Environment Configuration Independence (1.18ms)
  ▶ 3. Internal Dispatch Transport Authentication & Invariants
    ✔ 3.1 Rejects internal request without authentication headers with HTTP 401 (1.18ms)
    ✔ 3.2 Rejects internal request with tampered or invalid signature with HTTP 403 (3.09ms)
    ✔ 3.3 Rejects expired internal request (> 60s clock drift) with HTTP 401 (0.30ms)
    ✔ 3.4 Rejects replayed internal request with identical nonce with HTTP 409 (1.68ms)
    ✔ 3.5 User-supplied identity cannot bypass internal signature validation (0.20ms)
  ✔ 3. Internal Dispatch Transport Authentication & Invariants (9.35ms)
  ▶ 4. Execution Client Contract & Error Shielding
    ✔ 4.1 ExecutionClient formats and dispatches authenticated requests matching API contract (0.41ms)
    ✔ 4.2 Executor errors do NOT expose prompt templates, secrets, or raw internal paths (0.35ms)
    ✔ 4.3 ExecutionClient maps network failures to HTTP 503 Executor Unavailable (0.30ms)
  ✔ 4. Execution Client Contract & Error Shielding (1.14ms)
  ▶ 5. Cryptographic Signing Authority Boundary Mocks
    ✔ 5.1 Issues deterministic signed execution ticket bound to user, tool, nonce, and expiry (0.23ms)
  ✔ 5. Cryptographic Signing Authority Boundary Mocks (0.27ms)
✔ Phase 20D.1 — Process Isolation & Executor Extraction Suite (25.41ms)
ℹ tests 14 | pass 14 | fail 0 | duration_ms 548.5ms
```

### 8.2 Staging Unit Test Suite (`npm --prefix backend run test:staging:unit`)
The full staging unit test regression suite executed cleanly:
```
ℹ tests 250 | suites 76 | pass 250 | fail 0 | cancelled 0 | duration_ms 6608.9ms
```

---

## 9. REMAINING RELEASE BLOCKERS (STAGE 2 & BEYOND)

The following components remain outside Stage 1 authorization and are strictly locked:
1. **Database Migrations 009, 010, 011:**
   - Migration 009: Runtime role creation (`toolforge_app`), schema grants, RLS policies.
   - Migration 010: Dedicated function owner (`toolforge_fn_owner`) and security definer routine hardening.
   - Migration 011: Ticket validation functions and audit log immutability.
   - *Status: LOCKED. Requires separate, explicit user authorization before execution.*
2. **Process Orchestration & Containerization:**
   - Creation of independent Dockerfiles or supervisor configurations (`docker-compose.yml`, PM2 configs, K8s manifests) separating the two processes at deployment time.
3. **Dedicated Signing Authority Service:**
   - Production migration from symmetric HMAC shared secret to asymmetric key infrastructure (Ed25519 / KMS).
