# ToolForge — Phase 20D.5.1 Implementation Report
## Runtime Configuration & Dual-Process Startup Implementation

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Target Environment:** Staging Supabase Reference `eprbvagxxbkxwozgedkx` / Local Runtime  
**Date:** November 2026  
**Document:** `docs/phase-20d.5.1-runtime-implementation-report.md`  
**Status:** **IMPLEMENTATION COMPLETE — READY FOR OFFLINE REVIEW**  
**Audit & Safety Boundary:** STRICT OFFLINE SOURCE IMPLEMENTATION — ZERO DATABASE CONNECTIONS, ZERO SERVICE STARTUPS, ZERO SECRET FILE COMMITS

---

## 1. Executive Summary & Verdict

### Final Verdict: `IMPLEMENTATION COMPLETE — READY FOR OFFLINE REVIEW`

In accordance with the approved architecture from `docs/runtime-configuration-investigation.md`, Phase 20D.5.1 successfully implemented the dual-process runtime orchestration and configuration decoupling for ToolForge.

This phase directly resolved:
1. **The Startup Blocker (`[SECURITY FATAL] INTERNAL_RPC_SECRET is required`):** Extracted `validateRpcSecret`, `isTestExecution`, and blacklist constants into a side-effect-free module `backend/src/config/rpcSecret.js`, eliminating accidental top-level database schema validation.
2. **Missing Worker Orchestration:** Authored the dual-process supervisor `backend/scripts/dev-runner.js` to sequence the startup of the Isolated AI Executor Worker (port 4001, loopback `127.0.0.1`) before launching the API Gateway (port 4000).
3. **Defective Health Probing:** Upgraded `GET /health/ready` in `backend/src/app.js` to probe both PostgreSQL connectivity and Executor Worker health (`/internal/health`), preventing the API from falsely reporting ready when AI execution is down.
4. **Environment & Git Hygiene:** Updated `backend/.env.example` with clear documentation on secret length ($\ge 32$ chars), local CSPRNG generation commands, and dual-process sharing, while hardening `backend/.gitignore` with `.env.*` and `!.env.example`.

All 26 focused offline unit tests in `backend/tests/runtime-startup.test.js` and all 31 security invariant tests in `backend/tests/process-isolation.test.js` pass with 100% success (57/57 total passing tests across 16 suites).

---

## 2. Files Created and Modified

| File Path | Action | Description |
|---|---|---|
| [`backend/src/config/rpcSecret.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/config/rpcSecret.js) | **CREATED** | Side-effect-free module housing `validateRpcSecret()`, `isTestExecution()`, and `DISALLOWED_INSECURE_RPC_SECRETS`. Zero database or schema dependencies. |
| [`backend/scripts/dev-runner.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/dev-runner.js) | **CREATED** | Dual-process supervisor. Spawns Executor on 4001, polls `/internal/health`, spawns API on 4000, routes signals, and prevents orphan processes. |
| [`backend/tests/runtime-startup.test.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/tests/runtime-startup.test.js) | **CREATED** | 26 comprehensive offline unit tests covering RPC secret validation, health checks, readiness probes, and supervisor lifecycle. |
| [`backend/src/config/env.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/config/env.js) | **MODIFIED** | Re-exports `validateRpcSecret`, `isTestExecution`, and `DISALLOWED_INSECURE_RPC_SECRETS` from `./rpcSecret.js` for full backwards compatibility. |
| [`backend/src/executor/config.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/executor/config.js) | **MODIFIED** | Imports `validateRpcSecret` from `../config/rpcSecret.js`, decoupling executor configuration from API database schema validation. |
| [`backend/src/executor/auth.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/executor/auth.js) | **MODIFIED** | Imports `validateRpcSecret` from `../config/rpcSecret.js`. |
| [`backend/src/services/ExecutionClient.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/services/ExecutionClient.js) | **MODIFIED** | Implemented `checkExecutorHealth(executorUrl, options)` standalone helper and `checkHealth(options)` instance method. |
| [`backend/src/app.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/app.js) | **MODIFIED** | Enhanced `/health/ready` probe to require both PostgreSQL and isolated executor health (returning 503 on any dependency outage). |
| [`backend/server.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/server.js) | **MODIFIED** | Added startup log check probing isolated executor reachability prior to opening the HTTP listener. |
| [`backend/package.json`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/package.json) | **MODIFIED** | Added independent scripts (`dev:executor`, `start:executor`, `dev:api`, `start:api`) and supervisor scripts (`dev`, `start`, `dev:all`, `start:all`). |
| [`backend/.env.example`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/.env.example) | **MODIFIED** | Documented `INTERNAL_RPC_SECRET`, `INTERNAL_EXECUTOR_URL`, `DATABASE_APP_URL`, CSPRNG generation command, and storage rules. |
| [`backend/.gitignore`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/.gitignore) | **MODIFIED** | Added `.env.*` and `!.env.example` defense-in-depth matching root repository `.gitignore`. |

---

## 3. Root Causes Resolved

### 3.1 Missing Secret Validation Dependency Coupling
- **Previous Failure Mode:** Importing `validateRpcSecret` from `backend/src/config/env.js` forced the immediate top-level execution of `validateApiEnv(process.env)`, which unconditionally exited the process (`process.exit(1)`) if `INTERNAL_RPC_SECRET` or database credentials (`DATABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`) were missing.
- **Resolution:** Extracted validation logic to `backend/src/config/rpcSecret.js`. This module has zero imports and zero side effects. Both the API and Executor import from this shared utility without executing unwanted environment validations.

### 3.2 Lack of Executor Process Orchestration
- **Previous Failure Mode:** `backend/package.json` only spawned `server.js`. The Isolated Executor Worker (`src/executor/index.js`) was never started. Any execution request to `/api/execute/:toolId` resulted in `ECONNREFUSED` on port 4001, failing with HTTP 503 `EXECUTOR_UNAVAILABLE`.
- **Resolution:** Implemented `backend/scripts/dev-runner.js` and updated `package.json` so `npm run dev` and `npm start` automatically spawn and supervise both processes.

### 3.3 Blind API Readiness Probing
- **Previous Failure Mode:** `/health/ready` in `app.js` only checked `SELECT 1` on PostgreSQL. The API reported `status: "ready"` even when the AI execution engine was offline.
- **Resolution:** Updated `/health/ready` to evaluate both dependencies concurrently. If either PostgreSQL or the Executor is unavailable, it returns HTTP 503 with precise status categorization (`database: "connected" | "disconnected"`, `executor: "connected" | "disconnected"`).

---

## 4. Dual-Process Startup Architecture

```mermaid
sequenceDiagram
    autonumber
    actor Dev as Developer / Operator
    participant Sup as Supervisor (dev-runner.js)
    participant Exec as Executor Worker (127.0.0.1:4001)
    participant API as API Gateway (0.0.0.0:4000)
    participant DB as PostgreSQL (Supabase)

    Dev->>Sup: npm run dev (or npm start)
    Note over Sup: Phase 1: Boot Isolated Executor
    Sup->>Exec: spawn node src/executor/index.js
    Exec->>Exec: Bind http://127.0.0.1:4001
    
    Note over Sup: Phase 2: Await Executor Health
    loop Poll every 250ms (bounded timeout)
        Sup->>Exec: GET /internal/health
        Exec-->>Sup: 200 OK { status: 'ok', service: 'toolforge-executor' }
    end

    Note over Sup: Phase 3: Boot API Gateway
    Sup->>API: spawn node server.js
    API->>DB: pool.query('SELECT 1')
    DB-->>API: Connection OK
    API->>Exec: Probe GET /internal/health
    Exec-->>API: 200 OK
    API->>API: Bind http://0.0.0.0:4000
    API-->>Sup: Ready

    Note over Sup: Phase 4: Coordinated Teardown (on SIGINT / SIGTERM / Crash)
    Dev->>Sup: Send SIGINT (Ctrl+C)
    Sup->>API: Send SIGTERM (stops ingress, drains requests)
    API-->>Sup: Exited (0)
    Sup->>Exec: Send SIGTERM (drains inference jobs)
    Exec-->>Sup: Exited (0)
    Sup-->>Dev: Clean Shutdown Completed
```

### 4.1 Process Supervisor Resiliency Rules
1. **Startup Sequencing:** Executor Worker is guaranteed to bind and report healthy before API Gateway is spawned.
2. **Startup Timeout:** If the Executor fails to report healthy within `EXECUTOR_STARTUP_TIMEOUT_MS` (default 15,000ms), the supervisor logs a fatal error, kills the executor, and terminates without spawning the API.
3. **Cross-Process Failure Cleanup:** If either process exits unexpectedly at runtime (e.g., API crash or Executor OOM), the supervisor immediately terminates the sibling process to prevent orphaned state.
4. **Signal Propagation:** Traps `SIGINT` and `SIGTERM`. Gracefully shuts down API Gateway first (10s connection drain, database pool closure), then shuts down Executor Worker.
5. **Orphan Prevention:** Registers exit handlers to ensure any surviving child PIDs receive `SIGKILL` if normal termination hangs.

---

## 5. Development and Production Commands

### 5.1 Orchestrated Dual-Process Execution (Recommended)

| Environment | Command | Description |
|---|---|---|
| **Development** | `npm run dev` (or `npm run dev:all`) | Spawns Executor on 4001 with nodemon, awaits health, then spawns API on 4000 with nodemon. Multiplexes prefixed logs (`[EXECUTOR]`, `[API]`). |
| **Production / Staging** | `npm start` (or `npm run start:all`) | Spawns Executor on 4001 with node, awaits health, then spawns API on 4000 with node. |

### 5.2 Independent Process Execution (Split Terminals)

For developers wishing to run processes in separate terminal tabs:

- **Terminal 1 — Isolated AI Executor:**
  ```bash
  npm run dev:executor    # Development (nodemon watch)
  npm run start:executor  # Production (standard node)
  ```
- **Terminal 2 — API Gateway:**
  ```bash
  npm run dev:api         # Development (nodemon watch)
  npm run start:api       # Production (standard node)
  ```

---

## 6. Environment Variable Requirements

### 6.1 RPC Transport Credentials

| Variable | Required In | Type | Description |
|---|---|---|---|
| `INTERNAL_RPC_SECRET` | Production, Staging, Dev | String ($\ge 32$ chars) | Shared cryptographic secret used for HMAC-SHA256 request signing between API and Executor. |
| `INTERNAL_EXECUTOR_URL` | Optional (defaults to `http://localhost:4001`) | URL | Local loopback URL used by API Gateway to dispatch execution requests. |
| `DATABASE_APP_URL` | Production, Staging | Connection URI | Least-privilege PostgreSQL connection string connecting as `toolforge_app`. |

### 6.2 Generation & Safe Storage Procedure

To generate a cryptographically secure 256-bit token locally:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

**Storage Rules:**
- Add to `backend/.env.staging` on staging host: `INTERNAL_RPC_SECRET=<64-char-hex>`.
- Add to `backend/.env` on developer workstations.
- Store in Cloud Secret Manager / GitHub Secrets for CI/CD.
- **NEVER** commit `.env` or `.env.staging` to Git.
- **NEVER** print or echo the secret in logs or error messages.

---

## 7. Health Endpoint Semantics

### 7.1 `/health/live` (Liveness Probe)
- **Method:** `GET`
- **Purpose:** Verifies process event loop is responsive without querying downstream dependencies.
- **Response (HTTP 200):**
  ```json
  {
    "status": "ok",
    "uptime": 124.5,
    "timestamp": "2026-11-20T08:15:00.000Z"
  }
  ```

### 7.2 `/health/ready` (Readiness Probe)
- **Method:** `GET`
- **Purpose:** Verifies live connection to both PostgreSQL database pool and Isolated Executor Worker.
- **Success Response (HTTP 200 - Both Dependencies Healthy):**
  ```json
  {
    "status": "ready",
    "database": "connected",
    "executor": "connected",
    "timestamp": "2026-11-20T08:15:00.000Z"
  }
  ```
- **Failure Response (HTTP 503 - Dependency Outage):**
  ```json
  {
    "status": "unavailable",
    "database": "connected",
    "executor": "disconnected",
    "error": "AI executor service is unavailable",
    "timestamp": "2026-11-20T08:15:00.000Z"
  }
  ```
- **Security Invariant:** Zero sensitive data leakage. Database URLs, credentials, tokens, and stack traces are strictly omitted from all 200 and 503 response payloads.

---

## 8. Test Coverage and Verification Results

Focused offline unit tests were executed using the Node.js native test harness.

### 8.1 Test Suite Summary

| Test Suite | File | Tests | Suites | Result |
|---|---|---|---|---|
| **Runtime Configuration & Startup** | `backend/tests/runtime-startup.test.js` | **26** | 6 | **26 PASS / 0 FAIL** |
| **Trust-Boundary & Process Isolation** | `backend/tests/process-isolation.test.js` | **31** | 10 | **31 PASS / 0 FAIL** |
| **Total Test Invariants Verified** | | **57** | **16** | **57 PASS / 0 FAIL** |

### 8.2 Detailed Verification Breakdown (`runtime-startup.test.js`)
- **1. RPC Secret Validation (7 tests):**
  - 1.1 Rejects missing, empty, or whitespace-only secret in non-test mode.
  - 1.2 Rejects secrets shorter than 32 characters in non-test mode.
  - 1.3 Rejects known insecure defaults in non-test mode.
  - 1.4 Rejects repetitive single-character secrets in non-test mode.
  - 1.5 Accepts valid high-entropy 32+ character secrets in non-test mode.
  - 1.6 Returns safe mock fallback in test mode when secret is omitted.
  - 1.7 Correctly detects test execution environment via `isTestExecution`.
- **2. Isolated Executor Configuration Import Boundary (1 test):**
  - 2.1 Validates executor configuration without requiring database credentials.
- **3. Reusable Executor Health Check Method (7 tests):**
  - 3.1 `checkExecutorHealth` succeeds when executor returns status ok.
  - 3.2 `checkExecutorHealth` handles connection refusal (`ECONNREFUSED`).
  - 3.3 `checkExecutorHealth` handles timeout (`AbortError`).
  - 3.4 `checkExecutorHealth` handles non-200 HTTP status.
  - 3.5 `checkExecutorHealth` handles invalid/malformed JSON response.
  - 3.6 `checkExecutorHealth` handles missing status ok in payload.
  - 3.7 `ExecutionClient.checkHealth` delegates to configured `executorUrl`.
- **4. API Gateway Health Endpoints (6 tests):**
  - 4.1 `/health/live` returns 200 without querying database or executor.
  - 4.2 `/health/ready` returns 200 when both database and executor are healthy.
  - 4.3 `/health/ready` returns 503 when database is disconnected.
  - 4.4 `/health/ready` returns 503 when executor is disconnected.
  - 4.5 `/health/ready` returns 503 when both database and executor are disconnected.
  - 4.6 `/health/ready` never exposes secrets, connection strings, or stack traces in error.
- **5. Startup Supervisor & Orchestration (5 tests):**
  - 5.1 Sequences startup: Executor spawns first, waits for health, API spawns second.
  - 5.2 Aborts and terminates executor if health check times out.
  - 5.3 Handles API startup failure by terminating executor.
  - 5.4 Handles child executor crash by terminating API process.
  - 5.5 Graceful shutdown terminates API first, then Executor.

---

## 9. Remaining Limitations

1. **Local Loopback Scope:**  
   The Executor Worker binds strictly to `127.0.0.1:4001`. The API Gateway and Executor must reside on the same host or share the same network namespace (e.g. Kubernetes Pod).
2. **Replay Cache Concurrency:**  
   The in-memory nonce cache provides process-local single-instance replay protection. A persistent distributed ledger (e.g. Redis) would be required if the executor were scaled horizontally across multiple instances.
3. **Secret Rotation:**  
   Rotating `INTERNAL_RPC_SECRET` requires restarting both processes simultaneously with the new secret. A future stage can implement dual-secret overlap windows to enable rolling secret rotation without downtime.

---

## 10. Explicit Confirmation of Safety Invariants

The operator explicitly confirms:
- **NO database connections were made.**
- **NO services were started.**
- **NO migrations were executed.**
- **NO `.env` or `.env.staging` files were read, modified, or printed.**
- **NO real secret values were generated or committed.**
- **NO Git operations (commit, push, checkout) were performed.**
- **All tests were conducted strictly in-memory using local test doubles.**
