# ToolForge — Phase 15C Production Readiness Audit & Launch Gap Assessment

**Audit Date:** 25 October 2026  
**Audited Target:** ToolForge Production Monorepo (`frontend/`, `backend/`)  
**Scope:** Legal Compliance, Error Handling, Request Tracing, Environment Safety, Health Probes, Execution Reliability, and Security Regression Verification.

---

## 1. Executive Summary

As ToolForge transitions from an internal multi-feature build (tools, workflows, autonomous agents) toward a controlled public beta and public launch, this Phase 15C audit examines operational readiness, system resilience, user data privacy, and legal clarity.

### Audit Methodology
- **Static Code Analysis**: Inspected route declarations, error-handling middleware, logging statements, environment validation schemas, and client bundles.
- **Architectural Trace**: Traced agent and workflow asynchronous execution flows, credit reservation mechanics, and process recovery handlers.
- **Surface Verification**: Checked authentication guards, moderation endpoints, provider whitelists, and frontend navigation links.

### High-Level Findings Summary
| Area | Status | Severity | Summary |
|---|---|---|---|
| **Legal & Privacy** | Deficient | **High** | Dead footer links (`<span>` tags); missing `/terms` and `/privacy` routes; missing user consent link on registration; missing disclosures regarding internal credit ledger vs fiat currency. |
| **Observability & Tracing** | Partial | **Medium** | Missing request correlation (`X-Request-Id`); unredacted error logging in `errorHandler.js`; potential leakage of database internals in production 500 responses. |
| **Health & Readiness** | Basic | **Medium** | Single non-probing `/health` endpoint insufficient for container orchestrators; missing `/health/live` and `/health/ready`; absence of graceful shutdown (`SIGTERM`/`SIGINT`). |
| **Config & Secrets** | Good | **Low** | `.env` files correctly gitignored; frontend contains zero leaked server keys; `TRUST_PROXY` missing from `backend/.env.example`. |
| **Execution Reliability** | Moderate | **High** | In-process background workers (`setTimeout`) drop tasks on process restart; `recoverStaleRuns` only inspected `running` jobs, stranding `pending` jobs indefinitely. |
| **Security Boundaries** | Strong | **Resolved** | Phase 15B guards verified: creator escalation blocked, agent moderation active, self-approval prevented, non-operational providers rejected with 422. |

---

## 2. Legal, Regulatory & Compliance Posture

### 2.1 Terms of Service & Privacy Policy Deficiency
- **Inspection Finding**: `frontend/src/components/layout/Footer.jsx` renders "Privacy Policy" and "Terms of Service" as static `<span>` elements without hyperlinks. `frontend/src/App.jsx` contained no routes for `/terms` or `/privacy`.
- **Registration Flow Finding**: `frontend/src/pages/Register.jsx` allowed users to register without explicit reference or agreement to platform terms and privacy guidelines.
- **Regulatory Impact**: Lack of accessible terms exposes the platform to liabilities regarding AI-generated output ownership, user-submitted prompt copyright, and credit refund disputes.

### 2.2 Virtual Credit Ledger Disclosures
- **Current Product Reality**: ToolForge currently operates on an internal virtual credits ledger. Users receive initial credits or platform allocations. There is no fiat payment processor (Stripe/PayPal), no credit card checkout, no creator cash payouts, and no fiat refund mechanism implemented yet.
- **Required Disclosure**: Platform terms must clearly state that:
  1. ToolForge Credits are non-refundable virtual tokens intended solely for accessing platform AI tools and agents.
  2. Credits have no cash value, cannot be redeemed for legal currency, and cannot be transferred or withdrawn as fiat money.
  3. Creator earnings and payouts are planned for future phases and are not available in the current beta.

### 2.3 AI Safety & Output Warranties
- **Generative AI Nature**: ToolForge facilitates tool and agent executions powered by Google Gemini and generative AI models.
- **Disclaimer Obligation**: Terms must disclaim warranties of accuracy, completeness, or fitness for purpose. Outputs may contain hallucinations, inaccuracies, or unexpected results. Users retain responsibility for evaluating and verifying generated content before relying on it in production or business contexts.

### 2.4 Privacy & LLM Data Processing
- **Third-Party Processing**: Prompts and user inputs entered into tools and agents are transmitted to external AI providers (Google Gemini) via API.
- **User Disclosures**: The Privacy Policy must disclose:
  1. What personal information is stored (email, username, full name, hashed credentials via Supabase).
  2. What operational data is stored (tool execution parameters, workflow execution history, agent goals, run steps, generated outputs).
  3. How data is shared with AI model providers for prompt completion, adhering to API privacy terms (API prompts are not used to train foundational models by default under commercial API agreements).

---

## 3. Observability, Logging & Error Sanitization

### 3.1 Request Correlation (`X-Request-Id`)
- **Finding**: In `backend/src/app.js`, requests pass directly through rate limiters and route handlers without a unique request ID.
- **Problem**: When a user encounters an execution failure or a 500 error, there is no correlation ID in the API response or client error object. Support cannot search backend logs for the specific failing request.
- **Remediation**: Implement a `requestId` middleware using `crypto.randomUUID()`. Populate `req.id`, echo `X-Request-Id` in response headers, and include `requestId` in JSON error responses.

### 3.2 Error Logging & Secret Masking
- **Finding**: `backend/src/middleware/errorHandler.js` previously executed `console.error('Unhandled error:', err)`.
- **Problem**: Unhandled errors originating from PostgreSQL connection failures, database constraint violations, or third-party API clients may output connection strings containing database passwords, API bearer tokens, or user sensitive data into stdout.
- **Remediation**: Introduce a logging sanitizer that scrubs authorization headers, bearer tokens, passwords, database URIs (`postgres://...:...@...`), and secret keys before printing to log streams.

### 3.3 Production Error Masking
- **Finding**: Production mode previously suppressed 500 error messages, but did not return a structured JSON response with error code or request ID.
- **Remediation**: Standardize error payload structure across all status codes:
  ```json
  {
    "error": "Human-readable message",
    "code": "ERROR_CODE",
    "details": {},
    "requestId": "uuid"
  }
  ```

---

## 4. Health Probes & Container Lifecycle

### 4.1 Probe Deficiencies in Containerized Environments
- **Finding**: `backend/src/app.js` contained only a single `GET /health` route returning `{ status: 'ok' }` without checking database connectivity.
- **Problem**: If the PostgreSQL connection pool fails or database credentials expire, the orchestrator (Kubernetes, AWS ECS, Google Cloud Run) continues routing user traffic to the instance because `/health` returns 200.
- **Remediation**:
  - `GET /health`: Kept for backwards compatibility.
  - `GET /health/live`: Lightweight liveness probe verifying the Node.js event loop is responding (HTTP 200).
  - `GET /health/ready`: Readiness probe verifying PostgreSQL pool connectivity via a fast `SELECT 1` query. Returns HTTP 200 when ready, HTTP 503 when the database is unreachable.

### 4.2 Graceful Process Termination
- **Finding**: `backend/server.js` lacked `SIGTERM` and `SIGINT` process listeners.
- **Problem**: During zero-downtime rolling deployments, container orchestrators send `SIGTERM`. Without handlers, Node.js terminates abruptly, dropping active HTTP requests and leaving in-flight agent runs stranded.
- **Remediation**: Add a graceful shutdown sequence that stops the HTTP server from accepting new traffic, gives in-flight requests a grace period (e.g. 10s), and closes the PostgreSQL pool cleanly before exiting.

---

## 5. Configuration, Secrets & Client Bundle Safety

### 5.1 Environment Variable Documentation
- **Finding**: `backend/.env.example` omitted `TRUST_PROXY`, an essential configuration added during Phase 15B for secure reverse-proxy deployments.
- **Remediation**: Update `backend/.env.example` with clear sections for Server, Reverse Proxy, Database, Supabase Auth, and AI Providers, explicitly tagging each as Required or Optional.

### 5.2 Environment Validator Modularity
- **Finding**: `backend/src/config/env.js` immediately parsed `process.env` on file load and called `process.exit(1)` on any schema mismatch.
- **Problem**: Precludes automated unit testing of environment schemas and prevents importing utilities in mock environments.
- **Remediation**: Export a modular `validateEnv(envObj)` function alongside the default parsed `env` object.

### 5.3 Client Bundle Secret Isolation
- **Verification**: Audited `frontend/` source files. Confirmed:
  - No `GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, or `DATABASE_URL` references exist in client code.
  - Only `VITE_` prefixed public variables (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_API_URL`) are loaded by Vite.
  - AI executions occur strictly on the backend via authenticated proxy routes.

---

## 6. Execution Engine & Reliability

### 6.1 Process-Local Worker Limitations
- **Current Architecture**: Both `AgentExecutionService.runWorker` and `WorkflowOrchestrator` trigger asynchronous runs in-process via `setTimeout`.
- **Inherent Risk**:
  - If the server process crashes or restarts while a run is pending or running, the in-memory timer and execution promise are lost.
  - Multiple backend instances cannot share or coordinate work in this architecture.
- **Production Recommendation**:
  - For single-server and early beta deployments, the in-process model with robust startup recovery is sufficient.
  - For horizontal scaling (multi-pod / multi-instance), the platform must adopt a distributed, durable queue (e.g. BullMQ backed by Redis, or PostgreSQL-based transactional job queue with SKIP LOCKED).

### 6.2 Stale Run Recovery Flaw & Remediation
- **Inspection Finding**: `AgentExecutionService.recoverStaleRuns(maxAgeMinutes = 15)` previously queried:
  ```sql
  WHERE status = 'running' AND (started_at < NOW() - ($1 || ' minutes')::interval OR started_at IS NULL)
  ```
- **Flaw**: If a run was created in `pending` state and the server restarted before `runWorker` could transition it to `running`, `recoverStaleRuns` ignored the run. The run remained stuck in `pending` indefinitely, and user credit budget holds (`credits_reserved`) were never cleared.
- **Remediation**: Update `recoverStaleRuns` to recover both `running` runs exceeding `maxAgeMinutes` and abandoned `pending` runs created more than `maxAgeMinutes` ago, clearing `credits_reserved` to 0.

---

## 7. Security Boundaries & Regression Audit

### 7.1 Phase 15B Security Controls Verification
| Security Guard | Verification Method | Status |
|---|---|---|
| **Role Escalation Barrier** | `POST /api/auth/become-creator` creates a `creator_applications` record with status `pending`. Does NOT alter `profiles.role`. Requires admin approval. | **Intact** |
| **Agent Moderation Barrier** | Agents in `draft`, `pending_approval`, or `rejected` state cannot be viewed or executed on public marketplace routes (`GET /api/agents`). | **Intact** |
| **Self-Approval Guard** | `PATCH /api/admin/agents/:id/approve` verifies `agent.creator_id !== req.user.id`. Creators cannot approve their own agents. | **Intact** |
| **Provider Whitelist Guard** | `ProviderRegistry` blocks stubbed or non-operational providers (`openai`). Only active providers (`gemini`) are permitted at schema validation and execution time. | **Intact** |
| **Prompt Secrecy** | Public agent endpoints (`GET /api/agents/:id`) sanitize and strip `system_prompt` for non-creator callers. | **Intact** |

---

## 8. Prioritized Remediation Plan

1. **Deploy Legal & Compliance Pages**:
   - Create `frontend/src/pages/TermsOfService.jsx` and `frontend/src/pages/PrivacyPolicy.jsx`.
   - Wire `/terms` and `/privacy` routes in `App.jsx`.
   - Replace dead footer spans with real links.
   - Add agreement clause to `Register.jsx`.
2. **Implement Request ID & Log Sanitizer**:
   - Create `backend/src/middleware/requestId.js`.
   - Update `errorHandler.js` with secret masking and structured JSON response.
3. **Deploy Multi-Tier Health Endpoints**:
   - Implement `GET /health/live` and `GET /health/ready` in `app.js`.
   - Add graceful shutdown handling in `server.js`.
4. **Harden Environment Configuration**:
   - Update `backend/.env.example` with `TRUST_PROXY` and required/optional annotations.
   - Refactor `env.js` to export `validateEnv`.
5. **Fix Stale Run Recovery**:
   - Update `AgentExecutionService.recoverStaleRuns` to recover abandoned `pending` runs in addition to `running` runs.
6. **Improve Frontend Error & Loading States**:
   - Update `apiClient.js` to attach `requestId`, `code`, and `details` to rejected errors.
   - Update `Marketplace.jsx` and `AgentMarketplace.jsx` to render "Try Again" buttons and display `requestId`.
7. **Automated Verification**:
   - Add comprehensive tests in `backend/tests/operational-readiness.test.js`.
   - Verify zero email triggers to respect Supabase email quotas.
