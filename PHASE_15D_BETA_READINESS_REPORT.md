# ToolForge — Phase 15D Controlled Beta Readiness Audit Report

**Audit Date:** 25 October 2026  
**Audited Target:** ToolForge Core Monorepo (`backend/`, `frontend/`)  
**Audit Purpose:** Comprehensive, independent verification of platform readiness for a controlled private beta with real invited users and creators.  
**Execution Context:** Native Node.js test environment, live PostgreSQL staging database, React/Vite/Tailwind client bundle.

---

## 1. Executive Summary

This Phase 15D audit provides an independent assessment of ToolForge's current codebase, security perimeter, credit ledger, asynchronous execution engines, error handling, and deployment configurations.

### Summary Assessment
- **Phase 15C Implementation**: Verified as authentic and functioning in the codebase. All 32 automated tests passed cleanly against live PostgreSQL.
- **Security Perimeter**: Robust. Role-escalation barriers, moderation approval requirements, self-approval guards, prompt sanitization, and provider whitelisting are verified in route implementations and regression tests.
- **Credit Accounting**: Atomically bounded by PostgreSQL row-level locks and conditional deductions (`balance >= cost`). Negative user balances are mathematically impossible.
- **Primary Operational Constraint**: The Supabase Auth email rate-limiting condition prevents open, self-service public user registration until external SMTP (e.g. Resend/SendGrid) is linked.
- **Final Verdict**: **Conditionally Ready for a Controlled Private Beta** with invited users and pre-provisioned accounts. Not ready for unmoderated public launch until email delivery and idempotency controls are addressed.

---

## 2. Verification of Phase 15C Implementations

Each component delivered in Phase 15C was inspected directly in the filesystem and tested:

| File / Component | Verified Implementation Details | Audit Finding |
|---|---|---|
| [`requestId.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/middleware/requestId.js) | Validates incoming `X-Request-Id` against `/^[a-zA-Z0-9_-]{1,64}$/` to prevent CRLF header injection; falls back to `crypto.randomUUID()`. Attaches `req.id` and sets `X-Request-Id` response header. | **Verified** |
| [`errorHandler.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/middleware/errorHandler.js) | Employs `sanitizeLogString` and recursive `sanitizeLogObject` (depth <= 5) to redact PostgreSQL URIs, Bearer tokens, Gemini keys (`AIzaSy...`), Supabase tokens, passwords, and secrets. Masks 500 error messages to `"Internal server error"` in production (`NODE_ENV === 'production'`). Preserves `requestId`. | **Verified** |
| [`app.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/app.js) | Mounts `requestIdMiddleware` before CORS/Helmet. Exposes `/health`, `/health/live` (unthrottled uptime), and `/health/ready` (queries PostgreSQL pool via `SELECT 1`). All health probes are mounted before `globalLimiter`. | **Verified** |
| [`server.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/server.js) | Implements graceful shutdown listeners for `SIGTERM` and `SIGINT`. Stops HTTP server, drains in-flight requests, closes PostgreSQL connection pool, and includes a 10s watchdog timeout (`setTimeout.unref()`). Calls `recoverStaleRuns` for workflows and agents on startup. | **Verified** |
| [`env.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/config/env.js) | Exports modular `validateEnv()` alongside `envSchema`. In non-test mode, logs formatted schema errors and exits safely (`process.exit(1)`) if required variables are missing. | **Verified** |
| [`AgentExecutionService.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/services/AgentExecutionService.js) | `recoverStaleRuns` recovers both interrupted `running` jobs (`started_at < NOW() - interval`) and abandoned `pending` jobs (`created_at < NOW() - interval`), clearing `credits_reserved = 0` and failing dangling steps. | **Verified** |
| [`WorkflowOrchestrator.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/services/WorkflowOrchestrator.js) | `recoverStaleRuns` inspects both `running` and `pending` runs older than 10 minutes, failing dangling step runs. | **Verified** |
| [`apiClient.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/frontend/src/services/apiClient.js) | Response interceptor captures `requestId`, `code`, and `details` from server error payloads and response headers onto rejected `Error` instances. | **Verified** |
| [`TermsOfService.jsx`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/frontend/src/pages/TermsOfService.jsx) | Explicitly discloses the platform's internal virtual credits ledger (no cash value, non-refundable, no creator cash payouts in beta) and establishes AI output disclaimers and user liability. | **Verified** |
| [`PrivacyPolicy.jsx`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/frontend/src/pages/PrivacyPolicy.jsx) | Discloses transmission of user prompt inputs to Google Gemini API under commercial API terms (not used for model training). Details account data storage and subject rights. | **Verified** |
| [`Footer.jsx`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/frontend/src/components/layout/Footer.jsx) | Replaced static `<span>` elements with active `<Link to="/terms">` and `<Link to="/privacy">`. | **Verified** |
| [`Register.jsx`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/frontend/src/pages/Register.jsx) | Renders explicit consent language: *"By creating an account, you agree to our Terms of Service and Privacy Policy."* | **Verified** |

---

## 3. Critical and High-Severity Issues

### ISSUE-1: Email Verification Dependency on Open Registration
- **Severity:** **High (Launch Blocker for Public Access / Manageable for Private Beta)**
- **File:** [`frontend/src/pages/Register.jsx`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/frontend/src/pages/Register.jsx) & [`backend/src/routes/auth.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/routes/auth.js#L78-L85)
- **Detail:** Supabase project is operating under default email rate limits. Furthermore, in production (`NODE_ENV === 'production'`), `POST /api/auth/become-creator` enforces `req.user.email_confirmed_at || req.user.confirmed_at`. If new beta users sign up without an active SMTP service, they cannot confirm their email, locking them out of creator applications.
- **Private Beta Constraint:** Beta access must be restricted to invited accounts pre-confirmed in Supabase Auth, or email confirmation must be temporarily disabled in Supabase Auth settings for invited testers.

---

## 4. Medium- and Low-Severity Issues

### ISSUE-2: Lack of Idempotency Keys on Execution Dispatches
- **Severity:** **Medium**
- **Files:** [`backend/src/routes/execute.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/routes/execute.js), [`backend/src/routes/agents.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/routes/agents.js#L335), [`backend/src/routes/workflows.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/routes/workflows.js#L401)
- **Detail:** The frontend disables buttons while mutating (`isSubmitting`/`isExecuting`), but the backend API has no request deduplication cache or `Idempotency-Key` header check. If an aggressive client sends concurrent duplicate HTTP POST requests, each request is treated as a distinct execution, creating separate runs and deducting separate credits.
- **Risk Evaluation:** Mitigated by atomic balance checks (`WHERE balance >= amount`), so a user can never be billed below zero, but a double-submission can consume extra credits.

### ISSUE-3: Synchronous Tool Runs Lack Automated Startup Stale Recovery
- **Severity:** **Medium**
- **Files:** [`backend/src/services/ToolExecutor.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/services/ToolExecutor.js#L143-L170), [`backend/server.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/server.js#L45-L52)
- **Detail:** While `workflow_runs` and `agent_runs` have `recoverStaleRuns` routines called on server boot, individual synchronous `tool_runs` do not. If the backend process is abruptly killed (e.g. OOM or kernel SIGKILL) during a 5-second tool inference, that `tool_runs` record stays in `status = 'running'`.
- **Recommendation:** Add a simple `UPDATE tool_runs SET status = 'failed', error_msg = 'Interrupted' WHERE status = 'running' AND created_at < NOW() - interval '10 minutes'` startup check.

### ISSUE-4: CORS Configuration Includes Localhost in Production
- **Severity:** **Low**
- **File:** [`backend/src/app.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/app.js#L37-L40)
- **Detail:** CORS origin is configured as:
  ```javascript
  origin: [env.FRONTEND_URL, 'http://localhost:5173', 'http://localhost:5174']
  ```
  In a public production deployment, localhost origins should only be included when `NODE_ENV !== 'production'`.

### ISSUE-5: Absence of Automated Migration Ledger
- **Severity:** **Low**
- **Directory:** [`backend/migrations/`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/migrations/)
- **Detail:** Database changes are structured as sequential SQL files (`001` through `005`). There is no automated `schema_migrations` tracking table or automated rollback tooling. Manual execution tracking is currently required.

---

## 5. Credit Accounting and Execution Reliability Findings

A comprehensive lifecycle trace of tool, workflow, and agent executions was performed:

### 5.1 Concurrency & Negative Balance Prevention
- In `CreditService.deductCredits`:
  ```sql
  UPDATE user_credits
  SET balance = balance - $1, updated_at = NOW()
  WHERE user_id = $2 AND balance >= $1
  RETURNING balance;
  ```
- PostgreSQL enforces a row-level write lock on the target user's row during the update.
- If two requests for 10 credits arrive simultaneously for a user with 10 credits:
  - Request A acquires the lock, decrements balance to 0, commits.
  - Request B acquires the lock, evaluates `balance >= 10` (which is now `0 >= 10`, false), updates 0 rows, and CreditService throws HTTP 402 `Insufficient credits`.
- **Verdict:** Concurrency is mathematically safe against negative balances.

### 5.2 Failure Refunds & Idempotency
- In `ToolExecutor.js`:
  ```javascript
  catch (err) {
    await query(`UPDATE tool_runs SET status = 'failed', error_msg = $1 WHERE id = $2`, [err.message, runId])
    if (creditCost > 0) {
      await creditService.refundCredits(userId, creditCost, { toolId, toolRunId: runId, reason: err.message })
    }
    throw err
  }
  ```
- In `CreditService.refundCredits`:
  Queries `SELECT id FROM transactions WHERE tool_run_id = $1 AND status = 'refunded'`.
  If a refund record already exists for the `tool_run_id`, the operation returns early and does NOT issue a duplicate credit refund.

### 5.3 Agent Budget Holds & Interruption Recovery
- In `AgentExecutionService.js`:
  - `reserveBudget`: Dynamically tracks `credits_reserved` on `agent_runs` to cap total capability spend against `max_budget_credits`.
  - `reconcileBudget`: Releases `credits_reserved` and commits actual charged credits to `credits_total`.
  - `recoverStaleRuns`: Evaluates `agent_runs` stuck in `running` or `pending` older than 15 minutes. Automatically sets `credits_reserved = 0`, marks status `timeout`, and fails dangling run steps.
- **Architectural Limitation:** Agent worker uses in-process `setTimeout(..., 150)`. If the single backend process restarts while a job is running, the in-memory promise is lost, and the job must wait for `recoverStaleRuns` on the next restart or manual query. **Acceptable for a small single-instance private beta, but requires BullMQ/Redis before multi-instance horizontal scaling.**

---

## 6. Authentication and Authorization Findings

| Route / Capability | Middleware Enforced | Tested Behavior | Verdict |
|---|---|---|---|
| `POST /api/auth/become-creator` | `requireAuth` | Client cannot supply `role: 'creator'`. Inserts `creator_applications` with status `'pending'`. User's `profiles.role` remains `'user'`. | **Pass** |
| `PATCH /api/admin/creators/applications/:id/approve` | `requireAuth`, `requireRole('admin')` | Enforces `app.user_id !== req.user.id`. Administrators cannot approve their own creator applications. Sets `role = 'creator'` on approval. | **Pass** |
| `PATCH /api/admin/agents/:id/approve` | `requireAuth`, `requireRole('admin')` | Enforces `agent.creator_id !== req.user.id`. Creator admins cannot approve their own agents. Requires >= 1 enabled capability. | **Pass** |
| `GET /api/agents` (Marketplace) | Public / None | Queries `a.is_published = TRUE AND a.is_approved = TRUE`. Unapproved, draft, or rejected agents are excluded from public discovery. | **Pass** |
| `POST /api/agents/:id/run` | `requireAuth`, `executeLimiter` | If caller is not owner and not admin, rejects unapproved or unpublished agents with HTTP 403. Rejects execution if creator account is inactive. | **Pass** |
| `GET /api/agents/:id` | Public / Optional Auth | If caller is not creator and not admin, sanitizes and strips internal `system_prompt` from response. | **Pass** |
| `GET /api/users/history` | `requireAuth` | Queries `WHERE tr.user_id = req.user.id`. Users cannot inspect other users' execution histories. | **Pass** |
| `GET /api/workflows/runs/:runId` | `requireAuth` | Validates `run.user_id === req.user.id || run.creator_id === req.user.id || isAdmin`. Third-party users receive HTTP 403. | **Pass** |
| Provider Whitelist | Schema & Registry | Rejects non-operational providers (`openai`) with HTTP 422 at tool creation, tool update, and agent creation. | **Pass** |

---

## 7. Deployment Risks & Host Verification

1. **Reverse Proxy Header Trust**:
   - `TRUST_PROXY` in `backend/src/app.js` is driven by `env.TRUST_PROXY`.
   - On deployment platforms (Fly.io, Railway, Render, Cloud Run behind Cloudflare), `TRUST_PROXY=1` must be provided in the hosting environment variables so `req.ip` correctly resolves the client's public IP rather than the load balancer's internal IP.
2. **Database Connection Limits**:
   - The backend connects to Supabase via port 6543 (Transaction Pooler / PgBouncer).
   - In `backend/src/config/database.js`, `max: 20` connection pool size is configured with a 30s connection timeout. This fits comfortably within standard Supabase connection limits for a private beta.
3. **Secret Isolation**:
   - Client bundle build was inspected: only `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_API_URL` are bundled. Zero backend secrets (`GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`) exist in the frontend.

---

## 8. Test Quality & Verification Results

### Test Runner Execution
Automated test execution was conducted via native `node --test` with all 8 suites running against live PostgreSQL:

```
> backend@1.0.0 test
> node --test tests/**/*.test.js

✔ Agent Moderation Lifecycle Suite (6/6 pass - 7.5s)
✔ Authentication & Authorization Suite (4/4 pass - 2.8s)
✔ Credit Deduction & Execution Boundary Suite (4/4 pass - 18.7s)
✔ Operational Readiness & Health Probes Suite (5/5 pass - 1.3s)
✔ Error Sanitization & Secret Masking Suite (4/4 pass - 3.2ms)
✔ Environment Schema Validation Suite (2/2 pass - 2.1ms)
✔ Execution Recovery Handlers Suite (2/2 pass - 331ms)
✔ Provider Guard & Schema Validation Suite (5/5 pass - 6.3s)

══════════════════════════════════════════════════════════════
ℹ TOTAL TESTS: 32  |  SUITES: 8  |  PASS: 32  |  FAIL: 0  |  CANCELLED: 0
══════════════════════════════════════════════════════════════
```

### Test Quality Observations:
- **Real Middleware Exercised**: Authentication suites exercise the full Express request/response cycle and real Supabase JWT token authorization.
- **Data Cleanup**: Helper `deleteTestUser` cleans up test users, profile records, and cascading execution logs after each suite.
- **Safe from Email Quotas**: Test suites use administrative user provisioning (`createUser` with `email_confirm: true`) and bypass end-user signup email triggers, generating zero email traffic.

---

## 9. User Journey Readiness Matrix

| Journey | Description | Verification Status | Notes / Limitations |
|---|---|---|---|
| **1. Visitor Tool Discovery** | Visitor browses `/marketplace`, searches, filters categories. | **Verified** | Public endpoint `GET /api/tools`, client renders cleanly. |
| **2. User Registration** | User registers on `/register`, receives welcome bonus credits. | **Blocked by Email Testing** | Registration component and ledger trigger verified; end-to-end self-service blocked by Supabase email rate limits. |
| **3. Tool Execution** | User runs tool on `/tools/:slug`, credits deducted, output displayed. | **Verified** | Backend atomic deduction and Gemini inference verified in test `3.1`. |
| **4. History & Ledger Inspection** | User inspects balance, transactions, and execution history on `/dashboard`. | **Verified** | Verified in `CreditService` and `users.js` routes. |
| **5. Creator Application** | User submits creator application from dashboard modal. | **Verified** | Verified in test `1.4`. `profiles.role` remains `'user'`. |
| **6. Admin Creator Review** | Admin reviews and approves application on `/admin`. | **Verified** | Verified in `admin.js` route. Self-approval blocked. |
| **7. Creator Tool Publishing** | Creator authors tool on `/creator/tools/new` and publishes. | **Verified** | Verified in tests `4.3` and `4.4`. Provider restricted to `gemini`. |
| **8. Admin Agent Moderation** | Admin reviews agent queue, approves/rejects with audit log. | **Verified** | Verified in tests `2.1`–`2.4`. Self-approval blocked. |
| **9. Agent Discovery & Run** | User discovers approved agent on `/agents`, enters goal, runs. | **Verified** | Verified in tests `2.5`–`2.6` and execution foundation. |
| **10. Workflow Creation & Run** | Creator designs multi-step workflow on `/workflows/new`, executes on `/workflows/:id/run`. | **Partially Verified** | DAG validator and orchestrator verified; browser multi-step UI requires manual session smoke-test. |
| **11. Insufficient Credits** | User with 0 credits attempts execution, receives 402 alert. | **Verified** | Verified in tests `3.2` and `3.4`. |
| **12. Error Recovery & Retry** | Tool failure triggers automatic refund; user clicks "Try Again". | **Verified** | Verified in test `3.3` and `Marketplace.jsx` retry trigger. |

---

## 10. Prioritized Recommendations

### Priority 1: Private Beta Operational Configuration
1. **Provision Invited Beta Testers**: Create beta user accounts with confirmed emails directly in the Supabase Auth dashboard, or temporarily disable email confirmations for the closed beta cohort.
2. **Set `TRUST_PROXY=1` in Hosting Environment**: Required when deploying behind reverse proxies (Fly.io, Railway, Render, Cloudflare).

### Priority 2: Pre-Public Launch Hardening
3. **Add Synchronous Tool Run Startup Recovery**: Implement a quick cleanup query in `server.js` for interrupted `tool_runs`.
4. **Environment-Specific CORS Restrictions**: Exclude `http://localhost:*` from CORS origins when `NODE_ENV === 'production'`.
5. **Execution Idempotency Key**: Introduce an optional `Idempotency-Key` header on execution routes to cache dispatches for 60 seconds and prevent double-click deductions.

---

## 11. Final Verdict

### **Verdict: CONCONDITIONALLY READY FOR A CONTROLLED PRIVATE BETA**

ToolForge is **ready for a closed, controlled private beta** with invited creators and users, subject to the following operating conditions:
1. **Invited User Cohort**: All beta participants must be invited or pre-confirmed in Supabase Auth to bypass external email delivery rate limits.
2. **Single-Instance Deployment**: The platform must operate on a single backend container/instance because asynchronous background workers utilize in-process timers.
3. **Controlled Creator Applications**: The platform administrator must manually review and approve creator applicants and submitted tools/agents via the `/admin` dashboard.

ToolForge is **not yet ready for an unmoderated, open public launch** until dedicated SMTP email delivery (e.g. Resend) is configured and API request idempotency keys are deployed.
