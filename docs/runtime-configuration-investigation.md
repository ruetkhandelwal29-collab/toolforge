# ToolForge — Runtime Configuration & Startup Investigation Report

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Target Environment:** Staging Supabase Reference `eprbvagxxbkxwozgedkx` / Local Runtime  
**Date:** November 2026  
**Document:** `docs/runtime-configuration-investigation.md`  
**Status:** **INVESTIGATION COMPLETE — READY FOR IMPLEMENTATION**  
**Audit Mode:** STRICT READ-ONLY ARCHITECTURAL AUDIT — NO DATABASE CONNECTIONS, NO SERVICE STARTUP, NO CREDENTIAL COMMITS

---

## 1. Executive Summary & Final Verdict

### Final Verdict: `INVESTIGATION COMPLETE — READY FOR IMPLEMENTATION`

During routine runtime startup evaluation, running `npm run dev` in `backend` halted immediately with the following security fatal error:

```
[SECURITY FATAL] INTERNAL_RPC_SECRET is required. Refusing to start without transport authentication secret.
```

An exhaustive static inspection of the backend repository, configuration loaders, process isolation boundaries, execution clients, and startup scripts was conducted. The investigation uncovered **one primary configuration defect** and **three critical architectural defects** that prevent successful operation even if the secret is provided:

1. **Primary Configuration Defect:**  
   `backend/.env.staging` (and default `.env`) lacks the `INTERNAL_RPC_SECRET` key. At module initialization, `backend/src/config/env.js` enforces a fail-closed policy requiring a non-empty string $\ge 32$ characters that is not in a disallowed-defaults blacklist. Because the key is absent, the process immediately terminates with code `1`.
2. **Critical Architectural Defect 1 — Missing Executor Process Orchestration:**  
   `backend/package.json` contains no script or runner for the isolated executor worker (`backend/src/executor/index.js`). Both `npm run dev` and `npm start` execute only `server.js` (port 4000). If the API were to start, any tool execution request (`/api/execute/:toolId`) would attempt to contact `http://localhost:4001/internal/execute` and fail with TCP connection refusal (`ECONNREFUSED`), triggering HTTP 503 `EXECUTOR_UNAVAILABLE`.
3. **Critical Architectural Defect 2 — Module Side-Effect Coupling on Import:**  
   `backend/src/executor/config.js` and `backend/src/executor/auth.js` import `validateRpcSecret` from `backend/src/config/env.js`. Loading `env.js` immediately evaluates `validateApiEnv(process.env)` at top level, which strictly requires database credentials (`DATABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`). If the executor process runs in an isolated container or environment without database credentials, it crashes on import, completely defeating the process isolation architecture established in Phase 20D.1.
4. **Critical Architectural Defect 3 — Defective API Readiness Probing:**  
   `app.get('/health/ready')` in `backend/src/app.js` and `start()` in `backend/server.js` only verify PostgreSQL database connectivity (`SELECT 1`). Neither verifies whether the isolated executor worker is alive and ready to process AI workloads. The API can falsely report `status: "ready"` while its core AI runtime is entirely offline.

This report delivers a comprehensive, zero-credential architectural solution ready for implementation.

---

## 2. Existing Architecture Inspection

The ToolForge runtime relies on a two-process isolated execution architecture established during Phase 20D.1:

```
┌──────────────────────────────────────────────────────────────────────────────────┐
│                             EXTERNAL TRAFFIC (INTERNET)                          │
└────────────────────────────────────────┬─────────────────────────────────────────┘
                                         │
                                         ▼
┌──────────────────────────────────────────────────────────────────────────────────┐
│                   API GATEWAY PROCESS (backend/server.js)                        │
│   • Port: 4000 (binds all interfaces / reverse proxy)                             │
│   • Owns: Supabase Auth, PostgreSQL DB Connection (DATABASE_URL, DATABASE_APP_URL)│
│   • Credentials: SUPABASE_SERVICE_ROLE_KEY, DATABASE_URL                          │
│   • Prohibitions: Strictly ZERO Gemini SDK imports, ZERO Gemini API keys         │
│   • Client: ExecutionClient.js (signs HTTP POST /internal/execute)               │
└────────────────────────────────────────┬─────────────────────────────────────────┘
                                         │
                        Local Loopback Only (127.0.0.1:4001)
                        HMAC-SHA256 Transport Authentication
                        Strict Headers: Signature, Nonce, Timestamp, Audience
                                         │
                                         ▼
┌──────────────────────────────────────────────────────────────────────────────────┐
│              ISOLATED EXECUTOR WORKER (backend/src/executor/index.js)             │
│   • Port: 4001 (binds strictly to 127.0.0.1)                                     │
│   • Owns: Google Gemini AI SDK, Prompt Execution, Output Validation              │
│   • Credentials: GEMINI_API_KEY, INTERNAL_RPC_SECRET                             │
│   • Prohibitions: Strictly ZERO Database connections, ZERO Supabase admin keys   │
│   • Server: Express app (server.js), auth middleware (auth.js)                   │
└──────────────────────────────────────────────────────────────────────────────────┘
```

### 2.1 File Responsibilities & Findings

| File | Current Implementation | Finding / Defect |
|---|---|---|
| `backend/package.json` | `dev: "nodemon --env-file=.env.staging server.js"`<br>`start: "node --env-file=.env.staging server.js"` | Completely lacks an executor startup script. Does not orchestrate dual-process lifecycle. |
| `backend/server.js` | Runs `pool.query('SELECT 1')` and stale run recovery, then calls `app.listen(PORT)`. | Does not check executor reachability prior to opening the HTTP listener. |
| `backend/src/app.js` | Exposes `/health/live` and `/health/ready`. | `/health/ready` only queries PostgreSQL pool (`query('SELECT 1')`). Does not probe the executor. |
| `backend/src/config/env.js` | Exports `validateRpcSecret`, `validateApiEnv`, and `env`. Runs top-level `validateApiEnv(process.env)` on import. | Forces process exit (`process.exit(1)`) on module evaluation if `INTERNAL_RPC_SECRET` or `DATABASE_URL` is missing. |
| `backend/src/executor/index.js` | Defines `startExecutor(port)` binding to `127.0.0.1`. Contains standalone run check `process.argv[1].endsWith('executor/index.js')`. | Operates correctly in isolation, but is never invoked by any npm script. |
| `backend/src/executor/server.js` | Express app exposing unauthenticated `GET /internal/health` and authenticated `POST /internal/execute`. | Routes and validation schemas are properly structured and guarded by middleware. |
| `backend/src/executor/config.js` | Defines `executorEnvSchema` requiring `INTERNAL_RPC_SECRET` and optional `GEMINI_API_KEY`. | Imports `validateRpcSecret` from `../config/env.js`, unintentionally executing `validateApiEnv` side-effects. |
| `backend/src/executor/auth.js` | Implements canonical HMAC-SHA256 signing, timestamp freshness ($\le 60s$), and atomic nonce replay guard. | Imports `validateRpcSecret` from `../config/env.js`, causing the same module evaluation side-effect. |
| `backend/src/services/ExecutionClient.js` | Constructs canonical message and computes HMAC-SHA256 signature for outgoing requests to `http://localhost:4001`. | Properly catches `ECONNREFUSED` and translates it to HTTP 503 `EXECUTOR_UNAVAILABLE`. |

### 2.2 Canonical RPC Transport Protocol

The internal communication contract is version `V1`:

```
Canonical Preimage:
V1
POST
/internal/execute
1732089600000
f47ac10b-58cc-4372-a567-0e02b2c3d479
toolforge-executor
e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
```

- **Method:** `POST`
- **Path:** `/internal/execute` (normalized without trailing slash)
- **Timestamp:** Unix epoch milliseconds (`Math.abs(now - ts) <= 60000`)
- **Nonce:** Unique UUIDv4 per request, tracked in-memory with a 5-minute TTL cache
- **Audience:** `toolforge-executor`
- **Body Hash:** Hex-encoded SHA-256 digest of the request body JSON string
- **Signature:** `crypto.createHmac('sha256', INTERNAL_RPC_SECRET).update(preimage).digest('hex')`
- **Verification:** Evaluated via `crypto.timingSafeEqual` before reserving the nonce in the replay cache.

---

## 3. Root Cause Analysis

### 3.1 Trace of the Startup Crash (`npm run dev`)

```
1. Operator runs `npm run dev` in `backend` directory.
2. npm resolves script `"nodemon --env-file=.env.staging server.js"`.
3. Node.js v20+ loads `.env.staging` into `process.env`.
4. `server.js` begins execution.
5. Line 1: `import { env } from './src/config/env.js'`.
6. Node ESM loader evaluates `backend/src/config/env.js`:
   a. `loadEnvironment(process.env, backendDir)` runs `dotenv.config(...)`.
   b. Line 253: `const isTestMode = isTestExecution(process.env)` -> evaluates to `false`.
   c. Line 254: `const parsed = validateApiEnv(process.env)`.
   d. Inside `validateApiEnv`:
      - `apiEnvSchema.safeParse(raw)` passes schema fields.
      - Calls `validateRpcSecret(raw.INTERNAL_RPC_SECRET, false)`.
   e. Inside `validateRpcSecret`:
      - Checks `if (!secret || typeof secret !== 'string' || secret.trim() === '')`.
      - `raw.INTERNAL_RPC_SECRET` is `undefined` in `.env.staging`.
      - Throws Error:
        `[SECURITY FATAL] INTERNAL_RPC_SECRET is required. Refusing to start without transport authentication secret.`
   f. `validateApiEnv` catches the error and packages it into `parsed.error`.
   g. Line 256:
      ```javascript
      if (!parsed.success && !isTestMode) {
        console.error('❌ Invalid API environment variables:')
        console.error(parsed.error.format())
        process.exit(1)
      }
      ```
   h. Node process outputs error and terminates immediately with exit code 1.
```

### 3.2 Secondary Architectural Failure Modes

Even if an operator manually defines `INTERNAL_RPC_SECRET` in `.env.staging`:

1. **Failure Mode 1 — Orphaned API with No Worker:**  
   `server.js` starts alone on port 4000. Any frontend or API caller calling `POST /api/execute/tool-123` encounters:
   ```
   ExecutionClient fetch error: fetch failed (cause: ECONNREFUSED 127.0.0.1:4001)
   -> HTTP 503 Service Unavailable: "AI execution service is temporarily unreachable. Please try again shortly."
   ```
2. **Failure Mode 2 — Executor Import Crash in Isolated Deployments:**  
   If an operator runs `node --env-file=.env.executor src/executor/index.js` where `.env.executor` contains only executor settings (`PORT=4001`, `INTERNAL_RPC_SECRET`, `GEMINI_API_KEY`), the executor process crashes because importing `src/executor/config.js` executes `env.js`, which exits with:
   ```
   ❌ Invalid API environment variables: { DATABASE_URL: { _errors: [ 'DATABASE_URL is required' ] } }
   ```

---

## 4. Environment-Loading Analysis

### 4.1 Dual-Loader Redundancy: Node `--env-file` vs. `dotenv.config()`

Currently, environment loading is performed by two overlapping systems:

1. **Node.js Native CLI Loader (`--env-file=.env.staging`):**  
   Configured in `package.json` scripts (`start`, `dev`, `test`, `migrate`). Parses the specified file before any JavaScript code executes, injecting values into `process.env`.
2. **Application-Level Module Loader (`dotenv.config()` via `loadEnvironment`):**  
   In `backend/src/config/env.js`, `loadEnvironment()` resolves the path via `resolveEnvFilePath()` and calls `dotenv.config({ path: target.path, override: false })`.

#### Key Findings & Implications:
- **`override: false` Behavior:**  
  Because `override: false` is set in `dotenv.config()`, any variable injected by Node's `--env-file` takes precedence.
- **Ambiguity on Direct Script Invocation:**  
  If a developer or process manager runs `node server.js` without `--env-file`, `loadEnvironment()` silently attempts to locate `.env` or `.env.staging` based on `APP_ENV` or `NODE_ENV`. In test mode, it refuses silent fallback (`isTestRefusal`), but in development it defaults to `backend/.env`.
- **Top-Level Side Effects:**  
  Executing `loadEnvironment()` and `validateApiEnv()` at top-level module scope violates modular design. Importing any helper (such as `validateRpcSecret`) from `env.js` causes immediate side effects and potential `process.exit(1)` calls.

---

## 5. Design of a Safe Configuration Solution

The configuration design adheres to seven mandatory security rules:

1. **Identical Cryptographically Strong Secret:**  
   Both the API Gateway and the Executor Worker must share the identical 256-bit secret.
2. **Zero Hardcoding:**  
   No default fallback secret is permitted in non-test runtime environments.
3. **Zero Secret Disclosure:**  
   The secret must never appear in logs, error payloads, diagnostic endpoints, or process dumps.
4. **Zero Git Exposure:**  
   Environment files (`.env`, `.env.staging`, `.env.production`) must remain strictly untracked.
5. **Fail-Closed Validation Maintained:**  
   `validateRpcSecret` must continue to enforce length $\ge 32$ characters, non-repetitive characters, and exclusion of known insecure defaults.
6. **Consistent Configuration Contract:**  
   Both processes read from the standard environment variable `INTERNAL_RPC_SECRET`.
7. **Clear Startup Failure:**  
   If either process lacks the secret, it must abort with an unambiguous diagnostic message before binding any network port.

### 5.1 Decoupling Secret Validation from API Environment

To prevent the executor process from triggering API database validation, extract secret validation logic into a dedicated, side-effect-free utility:

```
backend/src/config/rpcSecret.js  <-- Pure utility, ZERO imports of database or env.js
   ├── isTestExecution()
   ├── validateRpcSecret(secret, isTest)
   └── DISALLOWED_INSECURE_RPC_SECRETS
```

Both `backend/src/config/env.js` and `backend/src/executor/config.js` import from `rpcSecret.js`. The executor never loads `env.js` or database code.

---

## 6. Startup & Orchestration Architecture

### 6.1 Process Startup Lifecycle & Dependency Sequencing

To ensure the API is never considered started before its required dependencies are healthy, the startup flow must follow strict dependency sequencing:

```mermaid
sequenceDiagram
    autonumber
    actor Operator as Orchestrator / Runner
    participant Exec as Executor (Port 4001)
    participant API as API Gateway (Port 4000)
    participant DB as PostgreSQL (Supabase)

    Note over Operator: Step 1: Start Isolated Executor
    Operator->>Exec: Spawn node src/executor/index.js
    Exec->>Exec: Validate executorConfig (INTERNAL_RPC_SECRET)
    Exec->>Exec: Bind http://127.0.0.1:4001
    
    Note over Operator: Step 2: Poll Executor Readiness
    loop Every 250ms (max 10s)
        Operator->>Exec: GET /internal/health
        Exec-->>Operator: 200 OK { status: 'ok' }
    end

    Note over Operator: Step 3: Start API Gateway
    Operator->>API: Spawn node server.js
    API->>API: Validate apiEnv (INTERNAL_RPC_SECRET, DATABASE_URL)
    API->>DB: Query SELECT 1
    DB-->>API: Connection Verified
    API->>Exec: Probe GET /internal/health
    Exec-->>API: 200 OK
    API->>API: Run recovery routines (recoverStaleRuns)
    API->>API: Bind http://0.0.0.0:4000
    API-->>Operator: API Ready on Port 4000
```

### 6.2 Health Check Architecture

| Endpoint | Process | Auth Required | Purpose | Response Payload |
|---|---|---|---|---|
| `GET /internal/health` | Executor (4001) | No (Loopback only) | Worker liveness & uptime | `{ "status": "ok", "service": "toolforge-executor", "uptime": 12.3 }` |
| `GET /health/live` | API (4000) | No | Process liveness | `{ "status": "ok", "uptime": 45.6 }` |
| `GET /health/ready` | API (4000) | No | Deep readiness (DB + Executor) | `{ "status": "ready", "database": "connected", "executor": "connected" }` |

If either PostgreSQL or the Executor is unreachable, `/health/ready` returns HTTP 503:

```json
{
  "status": "unavailable",
  "database": "connected",
  "executor": "disconnected",
  "error": "Isolated AI executor is unreachable on http://localhost:4001",
  "timestamp": "2026-11-20T08:00:00.000Z"
}
```

### 6.3 Graceful Shutdown Lifecycle

Both processes must support coordinated termination on `SIGINT` (Ctrl+C) and `SIGTERM`:

1. **Orchestrator receives `SIGINT` or `SIGTERM`:**
   - Broadcasts `SIGTERM` to the API Gateway process first.
   - API stops accepting new external connections (`server.close()`).
   - Inflight requests complete within a 10-second drain window.
   - API closes PostgreSQL connection pool (`pool.end()`).
   - API exits with code `0`.
2. **Orchestrator broadcasts `SIGTERM` to the Executor process:**
   - Executor stops accepting internal RPC connections (`server.close()`).
   - Inflight model execution requests drain cleanly.
   - Executor exits with code `0`.
3. **Emergency Timeout:**  
   If either process fails to exit within 10 seconds, the orchestrator issues `SIGKILL` to prevent hanging processes.

---

## 7. Files Requiring Modification

| File Path | Action | Description of Modification |
|---|---|---|
| `backend/src/config/rpcSecret.js` | **CREATE** | Extract `validateRpcSecret()`, `isTestExecution()`, and `DISALLOWED_INSECURE_RPC_SECRETS` into a standalone, side-effect-free module. |
| `backend/src/config/env.js` | **MODIFY** | Re-export `validateRpcSecret` from `./rpcSecret.js` for backward compatibility. |
| `backend/src/executor/config.js` | **MODIFY** | Change import of `validateRpcSecret` to `../config/rpcSecret.js` (breaks coupling to API database env). |
| `backend/src/executor/auth.js` | **MODIFY** | Change import of `validateRpcSecret` to `../config/rpcSecret.js`. |
| `backend/src/services/ExecutionClient.js` | **MODIFY** | Add `checkHealth()` method to ping `GET /internal/health`. |
| `backend/src/app.js` | **MODIFY** | Enhance `GET /health/ready` probe to check both PostgreSQL and Executor health. |
| `backend/server.js` | **MODIFY** | Add executor readiness check prior to opening the HTTP server port. |
| `backend/scripts/dev-runner.js` | **CREATE** | Native zero-dependency Node orchestrator to start executor, await `/internal/health`, then start API Gateway, with unified log multiplexing and signal propagation. |
| `backend/package.json` | **MODIFY** | Add `executor`, `dev:executor`, `dev:api`, `dev:all`, and `start:all` scripts. Update `dev` and `start` to use the orchestrator. |
| `backend/.env.example` | **MODIFY** | Add documentation and variable placeholder for `INTERNAL_RPC_SECRET`, `INTERNAL_EXECUTOR_URL`, and `DATABASE_APP_URL`. |
| `backend/.gitignore` | **MODIFY** | Add `.env.*` and `!.env.example` defense-in-depth matching root `.gitignore`. |

---

## 8. Secret-Generation and Storage Procedure

### 8.1 Generation Protocol

The secret must be generated using a cryptographically secure pseudorandom number generator (CSPRNG):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

This generates a 64-character hexadecimal string containing 256 bits of entropy, which:
- Exceeds the 32-character minimum length constraint.
- Passes `validateRpcSecret` entropy and blacklist validation.
- Conforms to standard SHA-256 HMAC key size recommendations.

### 8.2 Safe Storage & Injection Procedure

> [!CAUTION]
> Never print, echo, commit, or log the actual generated secret. Never put the actual secret in documentation or ticket comments.

1. **Staging Environment (`backend/.env.staging`):**
   - The operator generates a secret using the CSPRNG command above.
   - The operator appends or edits `backend/.env.staging` directly:
     ```properties
     # Internal Service-to-Service RPC Secret (HMAC-SHA256)
     INTERNAL_RPC_SECRET=<64-char-generated-hex-string>
     ```
   - Ensure permissions on `.env.staging` are restricted (`chmod 600` on POSIX systems).
2. **Local Development Environment (`backend/.env`):**
   - Developer generates a distinct local secret using the CSPRNG command.
   - Added to `backend/.env` as `INTERNAL_RPC_SECRET=<64-char-generated-hex-string>`.
3. **CI / CD Pipelines (GitHub Actions / Cloud Secret Manager):**
   - Stored in repository secrets as `INTERNAL_RPC_SECRET`.
   - Injected into test or deployment runtime as an environment variable.

### 8.3 Offline Verification Check (Zero Database / Zero Network)

To verify the secret format without connecting to any database or starting servers:

```bash
node -e "const { validateRpcSecret } = require('./src/config/rpcSecret.js'); console.log('Secret valid:', !!validateRpcSecret(process.env.INTERNAL_RPC_SECRET, false));"
```

---

## 9. Startup Commands

### 9.1 Unified Orchestrated Startup (Recommended for Local Dev & Staging)

With the orchestrator script in place:

```bash
# In backend/ directory:
npm run dev
```

The orchestrator:
1. Launches the isolated executor worker with `nodemon` on `127.0.0.1:4001`.
2. Awaits HTTP 200 from `http://127.0.0.1:4001/internal/health`.
3. Launches the API Gateway with `nodemon` on `http://localhost:4000`.
4. Multiplexes stdout/stderr with distinct colored prefixes (`[API]`, `[EXECUTOR]`).
5. Handles `Ctrl+C` to terminate both processes cleanly.

### 9.2 Independent Split-Terminal Startup (Developer Alternative)

For developers preferring separate terminal tabs:

- **Terminal 1 (Isolated Executor):**
  ```bash
  cd backend
  npm run dev:executor
  # Output: ⚡ ToolForge Isolated Executor running on http://127.0.0.1:4001
  ```

- **Terminal 2 (API Gateway):**
  ```bash
  cd backend
  npm run dev:api
  # Output: 🚀 ToolForge API running on http://localhost:4000
  ```

### 9.3 Production Container / Systemd Pattern

In containerized production (Docker / Kubernetes / ECS), the two services should run as independent containers in the same network namespace (Pod / localhost sharing) or as distinct systemd services:

- **Service 1:** `toolforge-executor` (`node src/executor/index.js`, port 4001)
- **Service 2:** `toolforge-api` (`node server.js`, port 4000, `DependsOn=toolforge-executor`)

---

## 10. Rollback Procedure

If issues arise following the configuration or startup implementation:

1. **Configuration Reversion:**
   - Remove `INTERNAL_RPC_SECRET` from `.env.staging` or restore `.env.staging` from backup.
   - The system reverts to its fail-closed state, refusing to start unauthenticated services.
2. **Process Cleanup (if ports remain bound):**
   - If an unexpected termination leaves port 4000 or 4001 bound:
     - **Windows (PowerShell):**
       ```powershell
       Get-NetTCPConnection -LocalPort 4000,4001 -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
       ```
     - **Linux / macOS:**
       ```bash
       lsof -ti:4000,4001 | xargs kill -9
       ```
3. **Source Code Rollback:**
   - Revert modified source files via Git:
     ```bash
     git checkout -- backend/package.json backend/server.js backend/src/app.js backend/src/config/env.js backend/src/executor/config.js backend/src/executor/auth.js backend/src/services/ExecutionClient.js
     rm -f backend/src/config/rpcSecret.js backend/scripts/dev-runner.js
     ```

---

## 11. Remaining Risks & Mitigations

| Risk | Severity | Impact | Mitigation |
|---|---|---|---|
| **Port 4001 Collision** | Medium | Executor fails to bind if another local process uses 4001. | Make `INTERNAL_EXECUTOR_PORT` configurable via env with fallback error reporting. |
| **Clock Drift** | Low | If API and Executor run on different servers in future, time drift > 60s rejects requests. | Current architecture binds strictly to `127.0.0.1` on the same host (zero drift). For distributed deployments, use NTP synchronization. |
| **Replay Cache Memory Pressure** | Low | High request volumes could fill the in-memory nonce cache. | Already mitigated in Phase 20D.1: periodic pruning every 60s, bounded capacity (`MAX_NONCE_CACHE_SIZE=10000`), and signature check before cache entry. |
| **Staging Secret Rotation Downtime** | Medium | Changing `INTERNAL_RPC_SECRET` breaks active requests if one service updates before the other. | For zero-downtime rotation in future stages, implement dual-secret verification (accepting both current and next secret during rotation). |
| **Race Condition on Startup** | Low | API starts before Executor is fully listening if started concurrently without waiting. | Orchestrator explicitly polls `http://127.0.0.1:4001/internal/health` before spawning the API process. |

---

## 12. Conclusion & Implementation Checklist

The root cause of `[SECURITY FATAL] INTERNAL_RPC_SECRET is required` is fully diagnosed, and the accompanying architectural gaps have been mapped with precision.

### Next Steps for Implementation Phase:
- [ ] Create `backend/src/config/rpcSecret.js` and extract validation logic.
- [ ] Update `backend/src/config/env.js`, `backend/src/executor/config.js`, and `backend/src/executor/auth.js`.
- [ ] Add `checkHealth()` to `ExecutionClient.js` and update `/health/ready` in `backend/src/app.js`.
- [ ] Add executor dependency check in `backend/server.js`.
- [ ] Create `backend/scripts/dev-runner.js` for orchestrated startup.
- [ ] Update `backend/package.json` scripts (`dev`, `start`, `dev:all`, `dev:executor`, `dev:api`).
- [ ] Update `backend/.env.example` and `backend/.gitignore`.
- [ ] Generate 256-bit CSPRNG secret and configure `INTERNAL_RPC_SECRET` in `.env.staging` (operator task).
- [ ] Run offline unit test suite to verify full compliance.
