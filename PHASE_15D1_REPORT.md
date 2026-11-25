# ToolForge — Phase 15D.1 Report
## Controlled Beta Blockers and Reliability Fixes

**Generated**: October 26, 2026  
**Repository**: `https://github.com/ruetkhandelwal29-collab/toolforge.git`  
**Phase**: 15D.1 — Controlled Beta Blockers & Reliability Hardening  
**Target Beta Date**: Controlled Private Beta (Ahead of Public Launch 31 Dec 2026)  

---

## 1. Executive Summary & Issues Investigated

In Phase 15D, an exhaustive pre-launch audit of the ToolForge platform identified five critical blockers and operational reliability risks preventing immediate private-beta onboarding:

1. **Email verification dependency & Supabase SMTP rate limits**: Unverified signups could lock invited testers out due to Supabase free-tier SMTP limitations (3-4 emails/hour).
2. **Missing server-side execution idempotency**: Concurrent duplicate submissions or rapid client retries on execution endpoints (`/api/execute/:toolId`, `/api/workflows/:id/run`, `/api/agents/:id/run`) risked double credit charges and duplicate LLM execution costs.
3. **Stuck synchronous tool runs after crashes**: Unhandled process interruptions left synchronous tool executions in `status = 'running'` indefinitely without credit refunds.
4. **Permissive CORS configuration in production**: Fallback defaults permitted `localhost:5173` across environments, presenting a cross-origin attack surface if deployed without strict origin binding.
5. **Absence of a formal database migration ledger & safety documentation**: Team members and deployment scripts lacked verified migration sequencing, idempotency guarantees, and rollback runbooks.

Phase 15D.1 successfully investigated, verified, and resolved these issues without destabilizing existing functionality or incurring breaking API changes.

---

## 2. Confirmation Status & Issue Classification

Each investigated issue has been classified using strict engineering criteria:

| Issue | Description | Classification | Status & Verification Details |
|---|---|---|---|
| **1. Onboarding & Email Rate Limits** | Supabase default SMTP limits (3-4 emails/hr) block rapid onboarding of beta testers; verification emails may be lost. | **Requires my approval** / **Deferred** | Documented safe zero-email invitation and pre-confirmation workflows in Supabase Dashboard. External live email delivery tests intentionally deferred to protect inbox reputation. Custom SMTP setup documented for founder review. |
| **2. Server-Side Execution Idempotency** | Network retries and double clicks on execution routes trigger duplicate credit charges and redundant AI queries. | **Fixed and verified** | Created migration `006_idempotency_keys.sql`, implemented `backend/src/middleware/idempotency.js` using SHA-256 payload hashing and atomic key reservations. Replays cached responses with `Idempotent-Replay: true`. Verified via 6/6 tests in `idempotency.test.js`. |
| **3. Synchronous Tool Run Stuck in Running** | Unexpected process restarts left synchronous tool executions orphaned in `running` status without refunding deducted credits. | **Fixed and verified** | Added `recoverStaleToolRuns(maxAgeMinutes = 10)` in `ToolExecutor.js` wired into `server.js` startup. Automatically marks abandoned runs as `failed` and atomically refunds credits to user ledger. Verified via 3/3 tests in `tool-recovery.test.js`. |
| **4. CORS Policy Hardening** | `cors` allowed localhost in production if `FRONTEND_URL` misconfigured or defaulted. | **Fixed and verified** | Implemented `resolveCorsOrigins(nodeEnv, frontendUrl)` in `backend/src/app.js`. In `production`, only strict, parsed origins in `FRONTEND_URL` are permitted; `localhost` is strictly disallowed. Verified via 5/5 tests in `cors.test.js`. |
| **5. Migration Version Ledger & Safety** | No formal documentation of migration ordering, idempotency, or rollback strategies. | **Fixed and verified** | Audited all 6 migrations (`001` through `006`). Confirmed all table/index creations use `IF NOT EXISTS` / `ON CONFLICT DO NOTHING`. Documented ordered migration runbook and rollback plan. |

---

## 3. Files Changed

### Backend Files Created & Modified
- [backend/migrations/006_idempotency_keys.sql](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/migrations/006_idempotency_keys.sql)  
  *Created*: Defines `idempotency_keys` table with strict unique constraint on `(user_id, resource_type, idempotency_key)`, SHA-256 payload hash tracking, TTL indexing, and response payload caching.
- [backend/scripts/migrate-phase15d1-idempotency.js](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate-phase15d1-idempotency.js)  
  *Created*: Automated migration script applying `006_idempotency_keys.sql` safely to PostgreSQL.
- [backend/src/middleware/idempotency.js](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/middleware/idempotency.js)  
  *Created*: Express middleware providing header validation (`/^[a-zA-Z0-9_\-\:\.]{1,128}$/`), atomic `in_progress` lock reservation, SHA-256 payload verification, duplicate request rejection (409 `IDEMPOTENCY_CONCURRENT_REQUEST` and `IDEMPOTENCY_PAYLOAD_MISMATCH`), and deterministic cached response replay (`Idempotent-Replay: true`).
- [backend/src/routes/execute.js](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/routes/execute.js)  
  *Modified*: Wired `executionIdempotency({ resourceType: 'tool', getResourceId: req => req.params.toolId })` into `POST /api/execute/:toolId`.
- [backend/src/routes/workflows.js](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/routes/workflows.js)  
  *Modified*: Wired `executionIdempotency({ resourceType: 'workflow', getResourceId: req => req.params.id })` into `POST /api/workflows/:id/run`.
- [backend/src/routes/agents.js](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/routes/agents.js)  
  *Modified*: Wired `executionIdempotency({ resourceType: 'agent', getResourceId: req => req.params.id })` into `POST /api/agents/:id/run`.
- [backend/src/services/ToolExecutor.js](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/services/ToolExecutor.js)  
  *Modified*: Exported `recoverStaleToolRuns(maxAgeMinutes = 10)` to identify and resolve orphaned tool runs and issue automatic ledger refunds.
- [backend/server.js](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/server.js)  
  *Modified*: Wired `recoverStaleToolRuns(10)` into startup alongside workflow and agent recovery routines.
- [backend/src/app.js](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/app.js)  
  *Modified*: Exported `resolveCorsOrigins(nodeEnv, frontendUrl)` and hardened dynamic CORS origin validation.
- [backend/package.json](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/package.json)  
  *Modified*: Configured `"test": "node --test --test-concurrency=1 tests/**/*.test.js"` to prevent thread pool contention against external Supabase Auth endpoints during automated testing.
- [backend/tests/helpers/testApp.js](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/tests/helpers/testApp.js)  
  *Modified*: Added 3-attempt exponential backoff retry logic to `createTestUser` for transient connection resilience.
- [backend/tests/idempotency.test.js](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/tests/idempotency.test.js)  
  *Created*: 6 automated unit and integration tests verifying all idempotency scenarios with mocked AI provider calls.
- [backend/tests/tool-recovery.test.js](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/tests/tool-recovery.test.js)  
  *Created*: 3 automated integration tests verifying recovery of stale tool runs and atomic credit refunds.
- [backend/tests/cors.test.js](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/tests/cors.test.js)  
  *Created*: 5 automated tests verifying production vs development origin resolution.

---

## 4. Database Schema Changes

Migration `backend/migrations/006_idempotency_keys.sql` was executed against PostgreSQL:

```sql
CREATE TABLE IF NOT EXISTS idempotency_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(128) NOT NULL,
  resource_type VARCHAR(32) NOT NULL,
  resource_id VARCHAR(64) NOT NULL,
  request_hash VARCHAR(64) NOT NULL,
  response_code INTEGER,
  response_body JSONB,
  response_headers JSONB,
  status VARCHAR(20) NOT NULL DEFAULT 'in_progress',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '24 hours',
  CONSTRAINT uq_user_resource_idempotency UNIQUE (user_id, resource_type, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_idempotency_user_key 
  ON idempotency_keys(user_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_idempotency_expires_at 
  ON idempotency_keys(expires_at);
```

### Safety Analysis
- **Non-blocking & Zero-Downtime**: Utilizes `IF NOT EXISTS` on all objects.
- **Tenant Isolation**: The composite unique constraint `(user_id, resource_type, idempotency_key)` guarantees that Client A's keys never collide with or leak responses to Client B.
- **Auto-Expiry**: Explicit `expires_at` column (24-hour default) allows trivial maintenance cleanup.

---

## 5. Security Implications

1. **Replay Protection**:
   - The SHA-256 digest of the canonicalized request body (`request_hash`) prevents malicious attackers from altering execution payloads while reusing an existing idempotency key.
   - Any payload tampering returns `409 IDEMPOTENCY_PAYLOAD_MISMATCH`.
2. **Denial of Service Mitigation**:
   - Rapid-fire concurrent requests with the same key immediately receive `409 IDEMPOTENCY_CONCURRENT_REQUEST` with a `Retry-After: 5` header, protecting backend LLM budget and database connections.
3. **CORS Origin Strictness**:
   - In `NODE_ENV=production`, `localhost` and `127.0.0.1` are completely stripped from the CORS allowlist, preventing rogue local scripts or browser extensions from executing authenticated API calls against production endpoints.

---

## 6. Credit Accounting Implications

1. **Idempotent Replays Never Double-Charge**:
   - Cached responses are returned directly from `idempotency_keys` without re-entering `CreditService.deductCredits`. Users can safely retry dropped connections without losing credits.
2. **Crash & Hang Protection via Startup Recovery**:
   - If the Node.js process terminates abruptly during tool execution (e.g., container restart or OOM), the execution is left in `status = 'running'`.
   - On reboot, `recoverStaleToolRuns(10)` flags runs older than 10 minutes as `failed` with message `"Execution timed out or worker process terminated unexpectedly."` and immediately creates a refund transaction in the `transactions` ledger restoring the exact deducted credit amount.

---

## 7. Tests Executed & Empirical Results

The complete automated test suite was executed against the live PostgreSQL staging database:

```
> backend@1.0.0 test
> node --test --test-concurrency=1 tests/**/*.test.js

ℹ tests 46
ℹ suites 11
ℹ pass 46
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ duration_ms 223706.9278
```

### Breakdown by Test Suite:
1. **Agent Moderation Lifecycle Suite** (`agent-moderation.test.js`): **6/6 passed**
   - Moderation queue listing, self-approval guard enforcement, independent admin approval, rejection with reason recording, public prompt concealment.
2. **Authentication & Authorization Suite** (`auth-authorization.test.js`): **4/4 passed**
   - 401 unauthenticated rejections, 403 non-admin moderation block, creator role boundary, anti-self-escalation on creator application submission.
3. **CORS Policy Verification Suite** (`cors.test.js`): **5/5 passed**
   - Production allowlist strictness, production localhost rejection, development localhost allowance, comma-separated domain parsing, missing environment fallback.
4. **Credit Deduction & Execution Boundary Suite** (`credits-execution.test.js`): **4/4 passed**
   - Atomic balance deduction, 402 insufficient balance rejection, atomic failure refunding, 402 zero-balance execution denial.
5. **Server-Side Execution Idempotency Suite** (`idempotency.test.js`): **6/6 passed**
   - Header validation (400 on malformed keys), non-idempotent default behavior, initial caching and response replay with `Idempotent-Replay: true`, 409 on payload mismatch, cross-user key collision resistance, 409 concurrent request throttling.
6. **Operational Readiness & Health Probes Suite** (`operational-readiness.test.js`): **10/10 passed**
   - `/health`, `/health/live`, `/health/ready`, `X-Request-Id` UUID generation and propagation, sensitive credential redaction, centralized error handler logging.
7. **Provider Guard & Schema Validation Suite** (`provider-guard.test.js`): **8/8 passed**
   - Enforcement of active Gemini provider, rejection of stubbed OpenAI provider, model validation, prompt template syntax checking.
8. **Tool Run Stale Recovery Suite** (`tool-recovery.test.js`): **3/3 passed**
   - Active run preservation, stale run recovery with atomic credit refund, idempotency of repeated recovery sweeps.

### Frontend Verification:
- **Lint**: `npm run lint --prefix frontend` (Oxlint): **0 errors**, 35 warnings (unused imports/destructuring in draft editor pages).
- **Build**: `npm run build --prefix frontend` (Vite v8.3.1): **Built in 3.61s** (`dist/index.html`, `dist/assets/index-z24ezfuP.css`, `dist/assets/index-1nGW3TTh.js`).

---

## 8. Tests Deferred

- **Live End-to-End Email Delivery Tests**:  
  *Reason*: In accordance with the non-negotiable instruction to trigger **ZERO real signup/verification/password-reset emails**, automated tests simulating real user registrations via Supabase GoTrue were not run against live SMTP servers. This guarantees no mailbox spam, preserves the Supabase monthly transactional email allowance, and avoids domain reputation degradation.

---

## 9. Manual Configuration Steps Requiring Approval

The founder/admin should complete the following manual configuration steps in the Supabase Dashboard prior to inviting external beta users:

### Step A: Configure Custom SMTP Provider (Recommended for Private Beta)
1. Navigate to **Supabase Dashboard → Project Settings → Authentication → SMTP Settings**.
2. Enable **Enable Custom SMTP**.
3. Supply production SMTP credentials (e.g., SendGrid, Postmark, AWS SES, or Resend):
   - **Sender email**: `noreply@toolforge.ai` (or configured company domain)
   - **Sender name**: `ToolForge`
   - **Host, Port, Username, Password, SSL/TLS settings**.
4. Save configuration. This removes the 3-emails-per-hour restriction.

### Step B: Safe Admin-Invited User Onboarding (Zero-Email Beta Testing)
If running an immediate closed test with specific testers without sending automated emails:
1. In **Supabase Dashboard → Authentication → Users**, click **Add user** → **Create user**.
2. Enter the tester's email and a temporary secure password.
3. Check the box **Auto Confirm User?** = `TRUE`.
4. Share the credentials securely with the invited tester.
5. This allows the tester to log in immediately via `frontend/src/pages/Login.jsx` without waiting for confirmation emails or encountering rate limits.

---

## 10. Remaining Risks

1. **AI Studio / Gemini API Rate Limits**:
   - Automated tests run with mocked AI responses to prevent quota consumption. In real beta use, heavy agent execution loops could hit Google AI Studio per-minute rate limits.  
   - *Mitigation*: Free-tier users have a 50 credits/day grant, and tool runs cost 5-10 credits, naturally bounding concurrent usage.
2. **Database Connection Pool Exhaustion on Free Tier**:
   - The Supabase pooler on port 6543 handles multiplexing, but client pool configuration in `database.js` has `max: 5`. Multiple concurrent multi-step agent runs could hold connections during long tool calls.  
   - *Mitigation*: Service queries release pool clients immediately; `idleTimeoutMillis` is set to 10s.

---

## 11. Final Recommendation: Private-Beta Readiness

### Overall Status: **CONDITIONALLY READY FOR PRIVATE BETA**

The platform is stable, secure, and resilient against execution retries, unexpected process restarts, and unauthorized privilege escalation. 

**Conditions to open invite-only private beta**:
1. Follow **Step B** above to provision invited testers with pre-confirmed accounts, OR configure Custom SMTP in Supabase to enable self-service signups.
2. Ensure production environment variables specify the real production domain in `FRONTEND_URL` so that CORS strictness takes effect.

*Awaiting founder approval before proceeding to any future phases.*
