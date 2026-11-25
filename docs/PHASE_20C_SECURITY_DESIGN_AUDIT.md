# PHASE 20C — LEAST-PRIVILEGE DATABASE SECURITY DESIGN & RLS AUDIT

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Environment:** Staging only (`eprbvagxxbkxwozgedkx`)  
**Audit Date:** November 8, 2026  
**Status:** COMPLETE (DESIGN & AUDIT ONLY — ZERO DATABASE MUTATIONS)  
**Deliverable Type:** Architectural Security Specification & Audit Report  

---

## 1. EXECUTIVE SUMMARY

### 1.1 Mission & Scope
Phase 20C performs a comprehensive, read-only security architecture audit to prepare ToolForge for migration from the current privileged PostgreSQL runtime connection (`postgres`) to a dedicated least-privileged application database role named `toolforge_app`.

All investigations conducted during this phase adhered strictly to the fail-closed environment isolation safeguards established in Phase 20B:
- **Zero Database State Mutations:** No roles were created, altered, or deleted; no grants or revokes were executed; no tables or policies were modified; no DDL or DML statements altered database state.
- **Strict Environment Isolation:** All catalog inspections were conducted exclusively against the approved staging project (`eprbvagxxbkxwozgedkx`). Primary project `nqmanahvoxozqkqexdxr` was never contacted or resolved.
- **Source Integrity:** No migration files, seed scripts, `.env`, or `.env.staging` files were modified. Working tree changes remain uncommitted and unpushed.
- **Evidence Verification:** Every finding in this document has been classified as `VERIFIED`, `PARTIALLY VERIFIED`, `NOT VERIFIED`, or `BLOCKED` with direct technical evidence.

---

### 1.2 Core Audit Discoveries
1. **Current Runtime Operates as Table Owner with `rolbypassrls: true` (P0 Vulnerability):**
   The ToolForge backend connects to Supabase PostgreSQL using role `postgres`. Live catalog inspection confirms `postgres` has `rolbypassrls = true` and is the owner of all 22 public tables. Furthermore, `relforcerowsecurity = false` across all tables. Consequently, PostgreSQL bypasses Row Level Security entirely for all backend queries.
2. **RLS Enabled with Zero Policies (PostgREST Default-Deny) (P0 Migration Blocker):**
   Migration `008_enable_rls_and_revoke_public_api.sql` enabled RLS on all 22 public tables without permissive policies to shield PostgREST (`anon`, `authenticated`). If the runtime connection is switched to a non-bypass role (`toolforge_app`) without deploying application RLS policies, every query will immediately fail or return empty rows.
3. **Tenant Isolation Currently Relies 100% on Application Code:**
   Because the database engine currently enforces zero RLS against the backend, cross-tenant isolation depends entirely on application-layer `WHERE user_id = $1` and `WHERE creator_id = $1` filters in Express route handlers and service classes.
4. **Session GUC Parameterization Hazard:**
   PostgreSQL utility commands do not accept parameters: `SET LOCAL app.current_user_id = $1` produces a syntax error. The correct syntax is `SELECT set_config('app.current_user_id', $1, true)`.
5. **Connection Pool Contamination Hazard (P1 Vulnerability):**
   In pooled environments (node `pg.Pool` or Supabase transaction pooler on port 6543), setting a session-level GUC without transaction boundaries (`is_local = false`) leaks the user context to subsequent queries across different tenants.
6. **Background Task Isolation Gap (P1 Vulnerability):**
   Maintenance routines (e.g. `recoverStaleToolRuns`, `recoverStaleRuns`) execute platform-wide queries across multiple users. Without an administrative or system context mechanism, least-privilege RLS policies would block these background jobs.

---

## 2. CURRENT DATABASE-ROLE ASSESSMENT

### 2.1 Role Attribute Inspection
A read-only catalog query against `pg_roles` in the staging database (`eprbvagxxbkxwozgedkx`) returned the following configuration:

| Role Name | Superuser (`rolsuper`) | Inherit (`rolinherit`) | Create Role (`rolcreaterole`) | Create DB (`rolcreatedb`) | Can Login (`rolcanlogin`) | Replication (`rolreplication`) | Bypass RLS (`rolbypassrls`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **`postgres`** (Current Runtime) | **`false`** | `true` | `true` | `true` | `true` | `true` | **`true`** |
| `service_role` | `false` | `true` | `false` | `false` | `false` | `false` | `true` |
| `authenticator` | `false` | `false` | `false` | `false` | `true` | `false` | `false` |
| `authenticated` | `false` | `true` | `false` | `false` | `false` | `false` | `false` |
| `anon` | `false` | `true` | `false` | `false` | `false` | `false` | `false` |

*Verification Status:* **VERIFIED** via live staging query.

---

### 2.2 Security Implications of the Current Model
1. **Total RLS Invalidation:**
   In PostgreSQL, two conditions cause RLS to be bypassed:
   - When a role possesses the `BYPASSRLS` attribute (`rolbypassrls = true`).
   - When a role is the owner of the table (`pg_class.relowner`), unless `FORCE ROW LEVEL SECURITY` (`relforcerowsecurity = true`) is explicitly set.
   Because role `postgres` possesses `rolbypassrls = true` **and** owns all 22 public tables, RLS is completely bypassed regardless of policy presence.
2. **High-Privilege Surface Area:**
   Role `postgres` has `rolcreaterole: true` and `rolcreatedb: true`. If the web application backend were compromised via SQL injection or remote code execution, an attacker would have full administrative control over all database objects, roles, and schemas.
3. **Migration & Runtime Coupling:**
   Both schema migrations (`backend/scripts/migrate.js`) and the Express application runtime (`backend/src/config/database.js`) utilize the identical `DATABASE_URL` credentials. This violates the principle of separation of duties between DDL (schema management) and DML (data manipulation).

---

## 3. 22-TABLE COMPLETE RLS MATRIX

The following table provides the exhaustive security profile for all 22 public application tables in the staging catalog (`eprbvagxxbkxwozgedkx`).

| # | Table Name | Owner | RLS Status | Force RLS | Policies | Required Ops | User Ownership Column | Creator / Admin Req | Sensitivity Tier | Cross-User Prohibition Rules | Service Operations | Recommended Future RLS Policy |
| :-: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- | :--- | :--- |
| **1** | `agent_capabilities` | `postgres` | Enabled | `false` | 0 | SELECT, INSERT, UPDATE, DELETE | Indirect (`agent_id -> agents.creator_id`) | Creator / Admin | High (execution access) | Users cannot attach/detach capabilities to agents they do not own | `AgentExecutionService` loads enabled capabilities for execution | SELECT: Agent is published/approved OR agent owner OR admin.<br>INSERT/UPDATE/DELETE: Agent owner OR admin. |
| **2** | `agent_run_steps` | `postgres` | Enabled | `false` | 0 | SELECT, INSERT, UPDATE | Indirect (`agent_run_id -> agent_runs.user_id`) | Admin (view) | High (intermediate agent thoughts & outputs) | Users cannot view or append steps to another user's agent execution | `AgentExecutionService` records step thought/action/result | SELECT: Run user OR admin.<br>INSERT/UPDATE: Run user OR system background worker. |
| **3** | `agent_runs` | `postgres` | Enabled | `false` | 0 | SELECT, INSERT, UPDATE | `user_id` | Admin (view) | High (user prompts, run parameters, token counts) | Users cannot view, modify, or list another user's agent runs | `AgentExecutionService` manages queue, status, recovery | SELECT: `user_id = current_user_id()` OR admin.<br>INSERT: `user_id = current_user_id()`.<br>UPDATE: `user_id = current_user_id()` OR system worker / admin. |
| **4** | `agents` | `postgres` | Enabled | `false` | 0 | SELECT, INSERT, UPDATE, DELETE | `creator_id` | Creator / Admin | Critical (system prompts, AI provider config, proprietary logic) | Users cannot modify another creator's agent. Non-owners cannot see unpublished agents or private prompts. | `admin.js` moderates, approves, rejects, suspends | SELECT: (`is_published AND is_approved AND status = 'published'`) OR `creator_id = current_user_id()` OR admin.<br>INSERT/UPDATE/DELETE: `creator_id = current_user_id()` OR admin. |
| **5** | `audit_logs` | `postgres` | Enabled | `false` | 0 | SELECT, INSERT | `admin_id` | Admin ONLY | Critical (security audit trail, administrative actions) | Strictly restricted to administrators. Immutable append-only. Zero non-admin access. | `recordAuditLog` helper in `admin.js` | SELECT: Admin only (`app.is_admin = 'true'`).<br>INSERT: Admin only.<br>UPDATE/DELETE: FORBIDDEN (No policy). |
| **6** | `categories` | `postgres` | Enabled | `false` | 0 | SELECT | None (Global Reference Data) | Public Read | Low (tool taxonomy) | Read-only reference table. No cross-user risks. | Read by marketplace, tool publisher, filters | SELECT: `true` (Public read for all authenticated and anonymous callers).<br>INSERT/UPDATE/DELETE: Prohibited for app role. |
| **7** | `creator_applications` | `postgres` | Enabled | `false` | 0 | SELECT, INSERT, UPDATE | `user_id` | Admin (review) | High (personal portfolios, application reasons, admin notes) | Users cannot see other users' creator applications or review status | `admin.js` approves or rejects applications | SELECT: `user_id = current_user_id()` OR admin.<br>INSERT: `user_id = current_user_id()`.<br>UPDATE: Admin only (`app.is_admin = 'true'`). |
| **8** | `favorites` | `postgres` | Enabled | `false` | 0 | SELECT, INSERT, DELETE | `user_id` | User | Medium (user preferences) | Users cannot view, add, or delete another user's favorited tools | Checked during marketplace queries | SELECT: `user_id = current_user_id()`.<br>INSERT: `user_id = current_user_id()`.<br>DELETE: `user_id = current_user_id()`. |
| **9** | `idempotency_keys` | `postgres` | Enabled | `false` | 0 | SELECT, INSERT, UPDATE, DELETE | `user_id` | User | High (cached API responses, request hashes) | Users cannot read or claim another user's idempotency key | `idempotency.js` middleware locks and records responses | ALL: `user_id = current_user_id()`. |
| **10** | `notifications` | `postgres` | Enabled | `false` | 0 | SELECT, INSERT, UPDATE, DELETE | `user_id` | User | Medium (system alerts, execution notifications) | Users cannot read or dismiss another user's notifications | Background event triggers | ALL: `user_id = current_user_id()`. |
| **11** | `profiles` | `postgres` | Enabled | `false` | 0 | SELECT, INSERT, UPDATE | `id` | Admin (manage) | High (emails, roles, active status, auth profile) | Users cannot update another user's profile, role, or active status | `requireAuth` creates/loads profile on every request | SELECT: `true` (Public fields: username, avatar; private email/role restricted or masked) OR `id = current_user_id()` OR admin.<br>INSERT: `id = current_user_id()`.<br>UPDATE: `id = current_user_id()` (restricted columns) OR admin (all columns). |
| **12** | `reports` | `postgres` | Enabled | `false` | 0 | SELECT, INSERT, UPDATE | `reporter_id` | Admin (resolve) | High (abuse reports, moderation details) | Reporters can see own reports; only admins can list all reports or update resolution status | `admin.js` handles resolution | SELECT: `reporter_id = current_user_id()` OR admin.<br>INSERT: `reporter_id = current_user_id()`.<br>UPDATE: Admin only. |
| **13** | `reviews` | `postgres` | Enabled | `false` | 0 | SELECT, INSERT, UPDATE, DELETE | `user_id` | User / Admin | Medium (ratings, feedback comments) | Users can only modify or delete their own reviews; admins can delete any | `refreshToolStats` aggregates tool averages | SELECT: `is_visible = TRUE` OR `user_id = current_user_id()` OR admin.<br>INSERT: `user_id = current_user_id()`.<br>UPDATE: `user_id = current_user_id()`.<br>DELETE: `user_id = current_user_id()` OR admin. |
| **14** | `schema_migrations` | `postgres` | Enabled | `false` | 0 | SELECT | None (Infrastructure) | System / Migration Role | Low (migration history) | Read-only for application runtime. Never mutable by users. | Migration runner records applied migrations | SELECT: System/Admin.<br>INSERT/UPDATE/DELETE: Prohibited for `toolforge_app` (Reserved for migration role). |
| **15** | `tool_runs` | `postgres` | Enabled | `false` | 0 | SELECT, INSERT, UPDATE | `user_id` | Creator (view tool runs) / Admin | Critical (user input data, tool outputs, tokens, execution telemetry) | Users cannot view another user's execution history or inputs/outputs | `ToolExecutor` creates runs; `recoverStaleToolRuns` cleans stale runs | SELECT: `user_id = current_user_id()` OR (tool creator via JOIN) OR admin.<br>INSERT: `user_id = current_user_id()`.<br>UPDATE: `user_id = current_user_id()` OR system recovery / admin. |
| **16** | `tools` | `postgres` | Enabled | `false` | 0 | SELECT, INSERT, UPDATE | `creator_id` | Creator / Admin | Critical (prompt templates, tool configuration, pricing parameters) | Creators cannot update other creators' tools. Non-creators cannot see draft tools or unpublished prompts. | `admin.js` approves/rejects; `ToolExecutor` updates run count | SELECT: (`is_published AND is_approved`) OR `creator_id = current_user_id()` OR admin.<br>INSERT: `creator_id = current_user_id()`.<br>UPDATE: `creator_id = current_user_id()` OR admin. |
| **17** | `transactions` | `postgres` | Enabled | `false` | 0 | SELECT, INSERT, UPDATE | `user_id` | Admin | Critical (financial ledger, credit debits/refunds, platform fees) | Users cannot view another user's financial transactions. Immutable ledger. | `CreditService` logs debits and refunds | SELECT: `user_id = current_user_id()` OR admin.<br>INSERT: System / service context.<br>UPDATE: Restricted to status transitions via service.<br>DELETE: FORBIDDEN. |
| **18** | `user_credits` | `postgres` | Enabled | `false` | 0 | SELECT, INSERT, UPDATE | `user_id` | Admin | Critical (user credit balance, purchasing balances) | Users cannot see or mutate another user's credit balance | `CreditService` manages atomic balance deductions | SELECT: `user_id = current_user_id()` OR admin.<br>INSERT: `user_id = current_user_id()`.<br>UPDATE: `user_id = current_user_id()` OR admin.<br>DELETE: FORBIDDEN. |
| **19** | `workflow_runs` | `postgres` | Enabled | `false` | 0 | SELECT, INSERT, UPDATE | `user_id` | Workflow Owner (view) / Admin | High (workflow run inputs, outputs, credit consumption) | Users cannot view or trigger runs on private workflows | `WorkflowOrchestrator` manages execution lifecycle | SELECT: `user_id = current_user_id()` OR (workflow creator via JOIN) OR admin.<br>INSERT: `user_id = current_user_id()`.<br>UPDATE: `user_id = current_user_id()` OR system recovery / admin. |
| **20** | `workflow_step_runs` | `postgres` | Enabled | `false` | 0 | SELECT, INSERT, UPDATE | Indirect (`workflow_run_id -> workflow_runs.user_id`) | Admin | High (intermediate step inputs and outputs) | Users cannot inspect step runs of other users' workflow executions | `WorkflowOrchestrator` logs step transitions | SELECT: Run user OR workflow creator OR admin.<br>INSERT/UPDATE: Run user OR system recovery / admin. |
| **21** | `workflow_steps` | `postgres` | Enabled | `false` | 0 | SELECT, INSERT, UPDATE, DELETE | Indirect (`workflow_id -> workflows.creator_id`) | Creator / Admin | High (workflow execution graph, input mappings) | Creators cannot alter steps of another creator's workflow | `WorkflowOrchestrator` reads step sequence | SELECT: Workflow is published OR workflow creator OR admin.<br>INSERT/UPDATE/DELETE: Workflow creator OR admin. |
| **22** | `workflows` | `postgres` | Enabled | `false` | 0 | SELECT, INSERT, UPDATE, DELETE | `creator_id` | Creator / Admin | Critical (orchestration graphs, business process automation) | Creators cannot edit or delete another creator's workflow | `WorkflowOrchestrator` validates and executes | SELECT: `is_published = TRUE` OR `creator_id = current_user_id()` OR admin.<br>INSERT/UPDATE/DELETE: `creator_id = current_user_id()` OR admin. |

*Verification Status:* **VERIFIED** across all 22 public tables via live catalog schema queries.

---

## 4. ROUTE-TO-TABLE AUTHORIZATION MATRIX

The following matrix maps every Express route handler in `backend/src/routes/` and core service in `backend/src/services/` to the database tables accessed, SQL operations executed, authorization middleware applied, and ownership validation logic.

| Route / Service Method | Tables Accessed | Operations | Auth Middleware | Role Middleware | In-Code Ownership Validation | Audit Finding Status |
| :--- | :--- | :---: | :---: | :---: | :--- | :---: |
| **Auth** | | | | | | |
| `GET /api/auth/profile` | `profiles` | SELECT | `requireAuth` | None | Returns `req.profile` loaded via `req.user.id` | **VERIFIED** |
| `PATCH /api/auth/profile` | `profiles` | UPDATE | `requireAuth` | None | `WHERE id = $4` bound to `req.user.id` | **VERIFIED** |
| `GET /api/auth/creator-application` | `creator_applications` | SELECT | `requireAuth` | None | `WHERE user_id = $1` bound to `req.user.id` | **VERIFIED** |
| `POST /api/auth/become-creator` | `creator_applications` | SELECT, INSERT | `requireAuth` | None | Inserts `user_id = req.user.id`; checks pending by `user_id` | **VERIFIED** |
| **Users** | | | | | | |
| `GET /api/users/history` | `tool_runs`, `tools` | SELECT | `requireAuth` | None | `WHERE tr.user_id = $1` bound to `req.user.id` | **VERIFIED** |
| **Categories** | | | | | | |
| `GET /api/categories` | `categories` | SELECT | None | None | Public read-only catalog reference | **VERIFIED** |
| **Tools** | | | | | | |
| `GET /api/tools` | `tools`, `categories`, `profiles`, `favorites` | SELECT | `optionalAuth` | None | Public query: `is_published = TRUE AND is_approved = TRUE`. Favorites subquery checks `user_id = req.user.id` if logged in. | **VERIFIED** |
| `GET /api/tools/id/:id` | `tools`, `categories` | SELECT | `requireAuth` | None | `WHERE tools.id = $1 AND tools.creator_id = $2` (`req.user.id`) | **VERIFIED** |
| `GET /api/tools/:slug` | `tools`, `categories`, `profiles`, `favorites` | SELECT | `optionalAuth` | None | Public tool detail. Redacts `prompt_template` & `config`. Favorites checked for `req.user.id`. | **VERIFIED** |
| `POST /api/tools` | `tools` | INSERT | `requireAuth` | `creator`, `admin` | Inserts `creator_id = req.user.id`, sets `is_published = false, is_approved = false` | **VERIFIED** |
| `PATCH /api/tools/:id/publish` | `tools` | SELECT, UPDATE | `requireAuth` | `creator`, `admin` | Verifies `creator_id === req.user.id || role === 'admin'` | **VERIFIED** |
| `PATCH /api/tools/:id` | `tools` | SELECT, UPDATE | `requireAuth` | `creator`, `admin` | Verifies `creator_id === req.user.id || role === 'admin'`. Resets `is_approved = false` if substantive changes made by creator. | **VERIFIED** |
| `POST /api/tools/:id/report` | `tools`, `reports` | SELECT, INSERT | `requireAuth` | None | Verifies tool exists; inserts report with `reporter_id = req.user.id` | **VERIFIED** |
| **Execution** | | | | | | |
| `POST /api/execute/:toolId` | `tools`, `categories`, `profiles`, `tool_runs`, `user_credits`, `transactions` | SELECT, INSERT, UPDATE | `requireAuth`, `idempotency` | None | `ToolExecutor.execute` validates published/approved tool, deducts credits from `req.user.id`, inserts `tool_run` with `user_id = req.user.id` | **VERIFIED** |
| **Credits** | | | | | | |
| `GET /api/credits` | `user_credits` | SELECT, INSERT | `requireAuth` | None | `CreditService.ensureUserCredits` bound to `req.user.id` | **VERIFIED** |
| `GET /api/credits/transactions` | `transactions`, `tools` | SELECT | `requireAuth` | None | `CreditService.getTransactions` filters `WHERE user_id = $1` (`req.user.id`) | **VERIFIED** |
| **Creators** | | | | | | |
| `GET /api/creators/tools` | `tools`, `categories`, `transactions` | SELECT | `requireAuth` | `creator`, `admin` | Filters `WHERE t.creator_id = $1` (`req.user.id`) | **VERIFIED** |
| `GET /api/creators/analytics/overview` | `tools`, `transactions`, `tool_runs` | SELECT | `requireAuth` | `creator`, `admin` | Lifetime and period aggregations filter `WHERE t.creator_id = $1` (`req.user.id`) | **VERIFIED** |
| `GET /api/creators/analytics/usage` | `tools`, `tool_runs` | SELECT | `requireAuth` | `creator`, `admin` | Daily time-series filters `WHERE t.creator_id = $1` (`req.user.id`) | **VERIFIED** |
| `GET /api/creators/analytics/earnings` | `tools`, `transactions` | SELECT | `requireAuth` | `creator`, `admin` | Daily financial metrics filter `WHERE t.creator_id = $1` (`req.user.id`) | **VERIFIED** |
| `GET /api/creators/analytics/tools` | `tools`, `categories`, `tool_runs`, `transactions` | SELECT | `requireAuth` | `creator`, `admin` | Tool breakdown filters `WHERE t.creator_id = $1` (`req.user.id`) | **VERIFIED** |
| **Reviews** | | | | | | |
| `GET /api/reviews/:toolId` | `reviews`, `profiles` | SELECT | `optionalAuth` | None | Public reads visible reviews (`is_visible = TRUE`). Identifies `my_review_id` via `req.user.id`. | **VERIFIED** |
| `GET /api/reviews/:toolId/mine` | `reviews` | SELECT | `requireAuth` | None | Filters `WHERE tool_id = $1 AND user_id = $2` (`req.user.id`) | **VERIFIED** |
| `POST /api/reviews/:toolId` | `tools`, `reviews` | SELECT, INSERT | `requireAuth` | None | Upserts review with `user_id = req.user.id`. Refreshes tool stats. | **VERIFIED** |
| `PATCH /api/reviews/:toolId/:reviewId` | `reviews`, `tools` | SELECT, UPDATE | `requireAuth` | None | Verifies `existing.user_id === req.user.id`. Refreshes tool stats. | **VERIFIED** |
| `DELETE /api/reviews/:toolId/:reviewId` | `reviews`, `tools` | SELECT, DELETE | `requireAuth` | None | Verifies `existing.user_id === req.user.id || role === 'admin'` | **VERIFIED** |
| **Favorites** | | | | | | |
| `GET /api/favorites` | `favorites`, `tools`, `categories`, `profiles` | SELECT | `requireAuth` | None | Filters `WHERE f.user_id = $1` (`req.user.id`) | **VERIFIED** |
| `GET /api/favorites/:toolId` | `tools`, `favorites` | SELECT | `requireAuth` | None | Filters `WHERE user_id = $1 AND tool_id = $2` (`req.user.id`) | **VERIFIED** |
| `POST /api/favorites/:toolId` | `tools`, `favorites` | SELECT, INSERT, DELETE | `requireAuth` | None | Inserts/deletes with `user_id = req.user.id` | **VERIFIED** |
| `DELETE /api/favorites/:toolId` | `tools`, `favorites` | SELECT, DELETE | `requireAuth` | None | Deletes `WHERE user_id = $1 AND tool_id = $2` (`req.user.id`) | **VERIFIED** |
| **Workflows** | | | | | | |
| `GET /api/workflows/public` | `workflows`, `profiles`, `workflow_steps`, `workflow_runs` | SELECT | `optionalAuth` | None | Public read: `is_published = TRUE AND p.is_active = TRUE` | **VERIFIED** |
| `GET /api/workflows/public/:id` | `workflows`, `profiles`, `workflow_steps`, `tools` | SELECT | `optionalAuth` | None | Public read: requires `is_published = TRUE` | **VERIFIED** |
| `GET /api/workflows/mine` | `workflows`, `workflow_steps`, `workflow_runs` | SELECT | `requireAuth` | None | Filters `WHERE w.creator_id = $1` (`req.user.id`) | **VERIFIED** |
| `POST /api/workflows` | `workflows` | INSERT | `requireAuth` | None | Inserts `creator_id = req.user.id` | **VERIFIED** |
| `GET /api/workflows/user/runs` | `workflow_runs`, `workflows` | SELECT | `requireAuth` | None | Filters `WHERE wr.user_id = $1` (`req.user.id`) | **VERIFIED** |
| `GET /api/workflows/runs/:runId` | `workflow_runs`, `workflows`, `workflow_step_runs`, `workflow_steps`, `tools` | SELECT | `requireAuth` | None | Verifies `run.user_id === req.user.id || run.creator_id === req.user.id || role === 'admin'` | **VERIFIED** |
| `GET /api/workflows/:id` | `workflows`, `workflow_steps`, `tools` | SELECT | `requireAuth` | None | Verifies `creator_id === req.user.id || role === 'admin'` | **VERIFIED** |
| `PATCH /api/workflows/:id` | `workflows` | SELECT, UPDATE | `requireAuth` | None | Verifies `creator_id === req.user.id || role === 'admin'` | **VERIFIED** |
| `DELETE /api/workflows/:id` | `workflows` | SELECT, DELETE | `requireAuth` | None | Verifies `creator_id === req.user.id || role === 'admin'` | **VERIFIED** |
| `PATCH /api/workflows/:id/publish` | `workflows`, `workflow_steps` | SELECT, UPDATE | `requireAuth` | None | Verifies `creator_id === req.user.id || role === 'admin'`. Requires >= 1 step. | **VERIFIED** |
| `POST /api/workflows/:id/steps` | `workflows`, `tools`, `workflow_steps` | SELECT, DELETE, INSERT, UPDATE | `requireAuth` | None | Verifies workflow ownership (`creator_id === req.user.id || role === 'admin'`). Replaces steps. | **VERIFIED** |
| `POST /api/workflows/:id/run` | `workflows`, `workflow_steps`, `workflow_runs`, `workflow_step_runs`, `tools`, `user_credits`, `transactions` | SELECT, INSERT, UPDATE | `requireAuth`, `idempotency` | None | Executes workflow under `user_id = req.user.id` | **VERIFIED** |
| `GET /api/workflows/:id/runs` | `workflows`, `workflow_runs`, `profiles` | SELECT | `requireAuth` | None | Verifies `creator_id === req.user.id || role === 'admin'` | **VERIFIED** |
| **Agents** | | | | | | |
| `POST /api/agents` | `agents` | INSERT | `requireAuth` | `creator`, `admin` | Inserts `creator_id = req.user.id` | **VERIFIED** |
| `GET /api/agents` | `agents`, `profiles`, `agent_capabilities` | SELECT | `optionalAuth` | None | Public discovery: `is_published = TRUE AND is_approved = TRUE AND status = 'published'` | **VERIFIED** |
| `GET /api/agents/user/runs` | `agent_runs`, `agents` | SELECT | `requireAuth` | None | Filters `WHERE r.user_id = $1` (`req.user.id`) | **VERIFIED** |
| `GET /api/agents/mine` | `agents`, `agent_capabilities` | SELECT | `requireAuth` | `creator`, `admin` | Filters `WHERE a.creator_id = $1` (`req.user.id`) | **VERIFIED** |
| `GET /api/agents/runs/:runId` | `agent_runs`, `agents`, `profiles`, `agent_run_steps`, `agent_capabilities`, `tools`, `workflows` | SELECT | `requireAuth` | None | `AgentExecutionService.getRunDetails` verifies `run.user_id === req.user.id || role === 'admin'` | **VERIFIED** |
| `POST /api/agents/:id/run` | `agents`, `agent_capabilities`, `tools`, `workflows`, `agent_runs`, `agent_run_steps`, `user_credits`, `transactions` | SELECT, INSERT, UPDATE | `requireAuth`, `idempotency` | None | Runs agent under `user_id = req.user.id` | **VERIFIED** |
| `GET /api/agents/:id` | `agents`, `profiles`, `agent_capabilities`, `tools`, `workflows` | SELECT | `optionalAuth` | None | If unpublished, enforces `isOwner || isAdmin`. Redacts `system_prompt` and `config` for non-owners. | **VERIFIED** |
| `PATCH /api/agents/:id` | `agents` | SELECT, UPDATE | `requireAuth` | `creator`, `admin` | Verifies `creator_id === req.user.id || role === 'admin'`. Resets approval if substantive changes by creator. | **VERIFIED** |
| `DELETE /api/agents/:id` | `agents` | SELECT, DELETE | `requireAuth` | `creator`, `admin` | Verifies `creator_id === req.user.id || role === 'admin'` | **VERIFIED** |
| `PATCH /api/agents/:id/publish` | `agents`, `agent_capabilities` | SELECT, UPDATE | `requireAuth` | `creator`, `admin` | Verifies `creator_id === req.user.id || role === 'admin'`. Requires >= 1 enabled capability. | **VERIFIED** |
| `POST /api/agents/:id/capabilities` | `agents`, `tools`, `workflows`, `agent_capabilities` | SELECT, INSERT, UPDATE | `requireAuth` | `creator`, `admin` | Verifies `creator_id === req.user.id || role === 'admin'`. Resets approval on modification. | **VERIFIED** |
| `DELETE /api/agents/:id/capabilities/:capId` | `agents`, `agent_capabilities` | SELECT, DELETE | `requireAuth` | `creator`, `admin` | Verifies `creator_id === req.user.id || role === 'admin'` | **VERIFIED** |
| **Admin** | | | | | | |
| `GET /api/admin/stats` | `profiles`, `tools`, `agents`, `creator_applications`, `tool_runs`, `reports` | SELECT | `requireAuth` | `admin` | Platform-wide aggregation | **VERIFIED** |
| `GET /api/admin/tools` | `tools`, `categories`, `profiles`, `reports` | SELECT | `requireAuth` | `admin` | Platform-wide tool moderation queue | **VERIFIED** |
| `PATCH /api/admin/tools/:id/approve` | `tools`, `audit_logs` | UPDATE, INSERT | `requireAuth` | `admin` | Admin tool approval + audit logging | **VERIFIED** |
| `PATCH /api/admin/tools/:id/reject` | `tools`, `audit_logs` | UPDATE, INSERT | `requireAuth` | `admin` | Admin tool rejection + audit logging | **VERIFIED** |
| `PATCH /api/admin/tools/:id/suspend` | `tools`, `audit_logs` | UPDATE, INSERT | `requireAuth` | `admin` | Admin tool suspension + audit logging | **VERIFIED** |
| `GET /api/admin/reports` | `reports`, `profiles`, `tools` | SELECT | `requireAuth` | `admin` | Moderation queue | **VERIFIED** |
| `PATCH /api/admin/reports/:id` | `reports`, `audit_logs` | UPDATE, INSERT | `requireAuth` | `admin` | Report resolution + audit logging | **VERIFIED** |
| `GET /api/admin/users` | `profiles`, `user_credits`, `tools`, `tool_runs` | SELECT | `requireAuth` | `admin` | User management list | **VERIFIED** |
| `PATCH /api/admin/users/:id` | `profiles`, `audit_logs` | SELECT, UPDATE, INSERT | `requireAuth` | `admin` | User role/status update + lockout guard + audit logging | **VERIFIED** |
| `GET /api/admin/audit-logs` | `audit_logs`, `profiles` | SELECT | `requireAuth` | `admin` | Audit log inspection | **VERIFIED** |
| `GET /api/admin/creators/applications` | `creator_applications`, `profiles` | SELECT | `requireAuth` | `admin` | Creator applications queue | **VERIFIED** |
| `PATCH /api/admin/creators/applications/:id/approve` | `creator_applications`, `profiles`, `audit_logs` | SELECT, UPDATE, INSERT | `requireAuth` | `admin` | Self-approval guard + role update + audit logging | **VERIFIED** |
| `PATCH /api/admin/creators/applications/:id/reject` | `creator_applications`, `audit_logs` | SELECT, UPDATE, INSERT | `requireAuth` | `admin` | Creator rejection + audit logging | **VERIFIED** |
| `GET /api/admin/agents` | `agents`, `profiles`, `agent_capabilities` | SELECT | `requireAuth` | `admin` | Agent moderation queue | **VERIFIED** |
| `GET /api/admin/agents/:id` | `agents`, `profiles`, `agent_capabilities`, `tools`, `workflows` | SELECT | `requireAuth` | `admin` | Full agent inspection (unredacted) | **VERIFIED** |
| `PATCH /api/admin/agents/:id/approve` | `agents`, `agent_capabilities`, `audit_logs` | SELECT, UPDATE, INSERT | `requireAuth` | `admin` | Self-approval guard + approval + audit logging | **VERIFIED** |
| `PATCH /api/admin/agents/:id/reject` | `agents`, `audit_logs` | SELECT, UPDATE, INSERT | `requireAuth` | `admin` | Rejection + audit logging | **VERIFIED** |
| `PATCH /api/admin/agents/:id/suspend` | `agents`, `audit_logs` | SELECT, UPDATE, INSERT | `requireAuth` | `admin` | Suspension + audit logging | **VERIFIED** |
| **Background / System Services** | | | | | | |
| `recoverStaleToolRuns` (`ToolExecutor`) | `tool_runs`, `transactions`, `user_credits` | SELECT, UPDATE, INSERT | Background | System | Platform-wide cleanup of abandoned tool runs | **VERIFIED** |
| `recoverStaleRuns` (`WorkflowOrchestrator`) | `workflow_runs` | UPDATE | Background | System | Platform-wide cleanup of abandoned workflow runs | **VERIFIED** |
| `recoverStaleRuns` (`AgentExecutionService`) | `agent_runs` | UPDATE | Background | System | Platform-wide cleanup of abandoned agent runs | **VERIFIED** |
| `runWorker` (`AgentExecutionService`) | `agent_runs`, `agent_run_steps`, `user_credits`, `transactions` | SELECT, UPDATE, INSERT | Background | System | Asynchronous execution of queued agent runs | **VERIFIED** |

---

## 5. TENANT-ISOLATION FINDINGS

### 5.1 Analysis of In-Code Tenant Isolation
Detailed analysis of all 12 route files and 4 service files revealed that **the application layer currently enforces consistent ownership verification across all endpoints**:
1. **User Identity from JWT Only:** `req.user.id` is derived strictly from cryptographic JWT validation via `supabaseAdmin.auth.getUser()`. Client-supplied user IDs in request bodies or query parameters are consistently ignored for ownership assignment.
2. **Horizontal Privilege Escalation Guards:**
   - In `tools.js`, `PATCH /:id` and `PATCH /:id/publish` verify `check.rows[0].creator_id === req.user.id`.
   - In `workflows.js`, updates, deletions, step replacement, and run viewing check `creator_id === req.user.id`.
   - In `agents.js`, updates, deletions, capability management, and publish requests check `creator_id === req.user.id`.
   - In `reviews.js`, editing and deleting reviews verify `existing.rows[0].user_id === req.user.id`.
   - In `favorites.js`, favorite creation, listing, and deletion explicitly bind `WHERE user_id = req.user.id`.
   - In `credits.js`, credit balances and transactions are filtered strictly by `req.user.id`.
3. **Intellectual Property Protection:**
   - In `tools.js`, `prompt_template` and internal `config` are stripped from public responses.
   - In `agents.js`, `system_prompt` and internal `config` are deleted from responses when requested by non-owners.

---

### 5.2 Critical Architectural Vulnerability: Single Point of Failure
While application-layer checks are currently in place, **the database engine itself provides zero fallback defense**:
- Because the backend connects as table owner `postgres` with `rolbypassrls = true`, any single query that accidentally omits `WHERE user_id = $1` or contains a subtle JOIN flaw will immediately leak or mutate data across all tenants.
- **Example Scenario:** If a new developer adds an endpoint:
  ```javascript
  // Hypothetical vulnerable endpoint
  router.get('/runs/:id', requireAuth, async (req, res) => {
    const run = await query('SELECT * FROM tool_runs WHERE id = $1', [req.params.id])
    res.json(run.rows[0])
  })
  ```
  In the current architecture, any authenticated user can view any other user's confidential prompt and AI output simply by guessing or brute-forcing the run UUID (IDOR).
- **Target Architecture Defense:** With `toolforge_app` and RLS enforced at the database layer, the identical query would return 0 rows if `run.user_id !== app.current_user_id`, rendering the IDOR impossible even if the developer omitted the filter.

---

## 6. CONNECTION-POOLING & DATABASE SESSION CONTEXT DESIGN

### 6.1 PostgreSQL Parameterization Requirements
A critical technical constraint in PostgreSQL is that utility statements do not accept bind parameters:
```sql
-- INVALID: Throws PostgreSQL syntax error: syntax error at or near "$1"
SET LOCAL app.current_user_id = $1;
```
The **only valid, parameterized mechanism** to set a runtime configuration variable in PostgreSQL is `set_config`:
```sql
-- VALID: Correctly binds parameter $1 as text and scopes to local transaction
SELECT set_config('app.current_user_id', $1, true);
```
- **Parameter 1 (`'app.current_user_id'`):** GUC variable name.
- **Parameter 2 (`$1`):** The authenticated user UUID (passed as string).
- **Parameter 3 (`true`):** `is_local = true`. Crucially restricts the setting to the current transaction. Upon `COMMIT` or `ROLLBACK`, PostgreSQL automatically reverts the GUC to its prior state.

---

### 6.2 Connection Pool Contamination Risks
The ToolForge backend uses `pg.Pool` (with `max: 5`) and connects to Supabase PostgreSQL (which offers transaction pooling on port 6543 via PgBouncer and direct session connections on port 5432).

#### The Contamination Failure Mode:
If `set_config` is executed with `is_local = false` (or executed outside a transaction block):
1. User A initiates an API request. The backend borrows connection `Client #2` from the pool.
2. The backend executes `SELECT set_config('app.current_user_id', 'user-A-uuid', false)`.
3. The query completes, and `Client #2` is returned to the pool. The setting `app.current_user_id = 'user-A-uuid'` **remains set on the physical TCP session**.
4. User B initiates a different API request. The backend borrows connection `Client #2` from the pool.
5. If User B's request executes a query before setting their own GUC (or executes a query in an optional-auth endpoint), the query executes under **User A's security context**!
6. **Result:** User B reads or overwrites User A's private data (Catastrophic cross-tenant breach).

#### Mandatory Safeguards:
1. **Strict Transaction Scoping:** Every user-scoped database interaction that relies on RLS must be enclosed within an explicit transaction:
   ```sql
   BEGIN;
   SELECT set_config('app.current_user_id', $1, true);
   -- Application queries executed here --
   COMMIT;
   ```
2. **Connection Checkout / Checkin Sanitization:**
   Whenever a connection is checked out from `pg.Pool` (or returned), the pool must execute a reset routine:
   ```javascript
   pool.on('release', (client) => {
     // Safety reset to guarantee no lingering GUC state
     client.query("SELECT set_config('app.current_user_id', '', false), set_config('app.is_admin', 'false', false)").catch(() => {})
   })
   ```

---

### 6.3 Background Jobs & System Maintenance Context
Three critical background maintenance routines exist in the backend that do not run within an authenticated HTTP user request:
1. `ToolExecutor.recoverStaleToolRuns(maxAgeMinutes)`
2. `WorkflowOrchestrator.recoverStaleRuns(maxAgeMinutes)`
3. `AgentExecutionService` asynchronous worker and stale run recovery.

#### The Problem:
If an RLS policy on `tool_runs` specifies:
```sql
CREATE POLICY tool_runs_update ON tool_runs
  FOR UPDATE TO toolforge_app
  USING (user_id = nullif(current_setting('app.current_user_id', true), '')::uuid);
```
When `recoverStaleToolRuns()` executes, `app.current_user_id` is empty. The `UPDATE` query will match **zero rows**, causing interrupted executions to hang indefinitely in `running` status, and preventing user refunds!

#### The Solution: System / Admin Session Flags
The RLS policies must support a designated administrative/system context flag:
```sql
CREATE POLICY tool_runs_update ON tool_runs
  FOR UPDATE TO toolforge_app
  USING (
    user_id = nullif(current_setting('app.current_user_id', true), '')::uuid
    OR
    current_setting('app.is_admin', true) = 'true'
  );
```
When running background maintenance jobs or admin routes, the service explicitly sets:
```sql
SELECT set_config('app.is_admin', 'true', true);
```

---

### 6.4 Inherent Limitations of Custom GUCs
It is vital to recognize the security boundaries of application-set GUCs:
1. **GUCs are Context Transports, NOT Cryptographic Authentication:**
   A custom GUC (`set_config`) simply conveys who the application believes is making the request. The database engine does not verify the JWT or passwords; it trusts whatever string the connected database user supplies.
2. **SQL Injection Nullification:**
   If an attacker discovers an arbitrary SQL injection flaw in any query, they can simply inject:
   ```sql
   '; SELECT set_config('app.current_user_id', '<target-victim-id>', true); SELECT * FROM ...
   ```
3. **Conclusion:** RLS with custom GUCs is an essential **second line of defense** that prevents accidental developer omissions and logical IDORs, but it does not diminish the absolute requirement for strict parameterization and application-level validation.

---

## 7. PROPOSED LEAST-PRIVILEGE PERMISSION MATRIX FOR `toolforge_app`

### 7.1 Role Specification
```sql
-- Dedicated least-privileged application runtime role
CREATE ROLE toolforge_app WITH
  LOGIN
  PASSWORD 'STRONG_GENERATED_PASSWORD_STAGING'
  NOSUPERUSER
  NOCREATEDB
  NOCREATEROLE
  NOREPLICATION
  NOBYPASSRLS
  NOINHERIT;
```
- **`NOBYPASSRLS`:** Guarantees that PostgreSQL enforces all Row Level Security policies against this role without exception.
- **`NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`:** Prevents administrative privilege escalation.
- **`NOINHERIT`:** Prevents accidental privilege inheritance.

---

### 7.2 Schema Privileges
```sql
-- Minimal schema access: cannot create tables or alter schemas
REVOKE ALL ON SCHEMA public FROM toolforge_app;
GRANT USAGE ON SCHEMA public TO toolforge_app;
```

---

### 7.3 Table-by-Table Justified Permissions

| Table Name | SELECT | INSERT | UPDATE | DELETE | Justification |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `agent_capabilities` | ✅ | ✅ | ✅ | ✅ | Full CRUD required for creator agent capability management. |
| `agent_run_steps` | ✅ | ✅ | ✅ | ❌ | Append-only execution trace; no step deletion permitted. |
| `agent_runs` | ✅ | ✅ | ✅ | ❌ | Run records are immutable history; status updates permitted; no deletion. |
| `agents` | ✅ | ✅ | ✅ | ✅ | Full CRUD required for agent authoring and publishing. |
| **`audit_logs`** | ✅ | ✅ | **❌** | **❌** | **Strictly append-only security log.** Updates and deletes strictly revoked. |
| `categories` | ✅ | ❌ | ❌ | ❌ | Read-only reference table for runtime. Modified only by migrations/admin. |
| `creator_applications` | ✅ | ✅ | ✅ | ❌ | Users apply; admins review; records preserved for compliance. |
| `favorites` | ✅ | ✅ | ❌ | ✅ | Users favorite/unfavorite tools; no row updates needed. |
| `idempotency_keys` | ✅ | ✅ | ✅ | ✅ | Full lifecycle required for locking, response caching, and key expiration. |
| `notifications` | ✅ | ✅ | ✅ | ✅ | User notification management (mark read, dismiss). |
| `profiles` | ✅ | ✅ | ✅ | ❌ | Account lifecycle; accounts suspended via `is_active = false`, never hard-deleted. |
| `reports` | ✅ | ✅ | ✅ | ❌ | Users submit reports; admins update resolution; never deleted. |
| `reviews` | ✅ | ✅ | ✅ | ✅ | Users create, edit, or remove their own reviews. |
| **`schema_migrations`** | ✅ | **❌** | **❌** | **❌** | Read-only for app runtime. INSERT/UPDATE reserved for migration role. |
| `tool_runs` | ✅ | ✅ | ✅ | ❌ | Execution log; status and telemetry updated; runs never hard-deleted. |
| `tools` | ✅ | ✅ | ✅ | ❌ | Tools created and updated; tools unlisted via `is_published = false`, never hard-deleted. |
| **`transactions`** | ✅ | ✅ | ✅ | **❌** | **Financial ledger.** Status updates permitted via service; deletion strictly revoked. |
| `user_credits` | ✅ | ✅ | ✅ | ❌ | Balances updated atomically; credit account rows never deleted. |
| `workflow_runs` | ✅ | ✅ | ✅ | ❌ | Workflow run history; status updated; never deleted. |
| `workflow_step_runs` | ✅ | ✅ | ✅ | ❌ | Step execution history; status updated; never deleted. |
| `workflow_steps` | ✅ | ✅ | ✅ | ✅ | Workflow step graph replaced on edit; full CRUD required. |
| `workflows` | ✅ | ✅ | ✅ | ✅ | Workflows created, edited, and deleted by creators. |

---

### 7.4 Sequences & Routine Privileges
```sql
-- Sequence usage for serial primary keys
GRANT USAGE, SELECT ON SEQUENCE public.categories_id_seq TO toolforge_app;
GRANT USAGE, SELECT ON SEQUENCE public.favorites_id_seq TO toolforge_app;
GRANT USAGE, SELECT ON SEQUENCE public.user_credits_id_seq TO toolforge_app;

-- Routine execution
-- Grant EXECUTE only on application-required functions
GRANT EXECUTE ON FUNCTION pg_catalog.set_config(text, text, boolean) TO toolforge_app;
GRANT EXECUTE ON FUNCTION pg_catalog.current_setting(text, boolean) TO toolforge_app;
```

---

### 7.5 Explicitly Prohibited Privileges
The `toolforge_app` role must be explicitly denied the following dangerous capabilities:
- **`TRUNCATE`:** Revoked on all 22 tables (prevents accidental or malicious bulk table wipes).
- **`REFERENCES`:** Revoked (prevents creating foreign keys that lock foreign tables).
- **`TRIGGER`:** Revoked (prevents injecting malicious triggers).
- **DDL (`CREATE`, `ALTER`, `DROP`):** Revoked across all schemas (prevents schema tampering).
- **`GRANT` / `REVOKE`:** Revoked (no privilege redistribution).

---

### 7.6 Migration Role Separation Architecture
To maintain least privilege during normal operations while enabling automated database schema migrations:
1. **`toolforge_app` (Application Runtime):** Connects to `public` schema with DML-only permissions (SELECT, INSERT, UPDATE, DELETE as matrixed above). Has zero DDL permissions.
2. **`toolforge_migrator` (Migration Runner):** Dedicated role used exclusively during deployment pipelines (`npm run migrate`). Has table ownership and DDL permissions (`CREATE TABLE`, `ALTER TABLE`, `CREATE INDEX`).
3. **Environment Separation:**
   - Express backend uses `DATABASE_URL` (credentials for `toolforge_app`).
   - Deployment migration script uses `MIGRATION_DATABASE_URL` (credentials for `toolforge_migrator`).

---

## 8. MIGRATION & ROLLBACK DESIGN

### 8.1 Migration Phasing Sequence
To transition from the privileged `postgres` connection to `toolforge_app` without downtime or service disruption, Phase 20D must follow a rigorous four-stage deployment:

```
[ Stage 1: Role & Grant Provisioning ]
                 │
                 ▼
[ Stage 2: Permissive RLS Policies Deployment ]
                 │
                 ▼
[ Stage 3: Dual-Mode Connection Verification ]
                 │
                 ▼
[ Stage 4: Cutover & Staging Smoke Testing ]
```

#### Detailed Stage Operations:
- **Stage 1 (Provisioning):**
  - Execute DDL as `postgres` to create role `toolforge_app` with strong randomized secret.
  - Apply table-level `GRANT` statements per Section 7.3.
  - Apply sequence `GRANT` statements per Section 7.4.
- **Stage 2 (RLS Policies):**
  - Deploy comprehensive RLS policies on all 22 tables targeting role `toolforge_app`.
  - Validate that policies evaluate `current_setting('app.current_user_id', true)` and `current_setting('app.is_admin', true)`.
  - Maintain table ownership as `postgres`.
- **Stage 3 (Application Adapter Hardening):**
  - Update `backend/src/config/database.js` to provide transaction wrappers that invoke `SELECT set_config('app.current_user_id', $1, true)`.
  - Verify that all background maintenance jobs set `app.is_admin = 'true'`.
- **Stage 4 (Cutover & Validation):**
  - Update `.env.staging` `DATABASE_URL` to authenticate as `toolforge_app`.
  - Execute full test suite against staging database.

---

### 8.2 Zero-Downtime Rollback Plan
If an unexpected permission error, query failure, or performance regression occurs after switching to `toolforge_app`:
1. **Instant Environment Reversion (T < 30 seconds):**
   - Revert `.env.staging` (or production secret manager) `DATABASE_URL` back to the `postgres` credentials.
   - Restart the backend service.
   - **Why this works instantly:** Because table owner `postgres` has `rolbypassrls = true`, reverting the connection string immediately bypasses all newly deployed RLS policies and restores original behavior without dropping any policies or running DDL.
2. **Zero Table Locks:**
   - Never run `ALTER TABLE ... DISABLE ROW LEVEL SECURITY` during an incident rollback, as this acquires an `ACCESS EXCLUSIVE` lock on tables, blocking all concurrent transactions.
   - Simply switching the runtime user back to `postgres` bypasses RLS cleanly without any table locks.
3. **Post-Mortem Analysis in Isolation:**
   - With production/staging running safely on the fallback role, inspect PostgreSQL query logs to isolate the exact missing GRANT or policy mismatch before attempting re-cutover.

---

## 9. REQUIRED SECURITY VERIFICATION TEST PLAN

### 9.1 Unit Mock vs Real PostgreSQL Integration Testing
A critical distinction highlighted in this audit:
> [!CAUTION]
> **Mocked tests (e.g. Jest with mocked `query()` or Knex mock drivers) DO NOT test Row Level Security.**  
> Mocking libraries intercept SQL before it reaches the PostgreSQL query planner. They cannot detect missing table grants, syntax errors in RLS `USING` clauses, GUC parameterization failures, or cross-tenant leaks.

### 9.2 Real PostgreSQL Integration Test Suite (Phase 20D)
Phase 20D must implement a dedicated integration test suite (`backend/tests/database-rls.test.js`) executed against the real staging database:

1. **Test Scenario 1: Unauthenticated Caller Default-Deny**
   - Connect as `toolforge_app`.
   - Execute queries without setting `app.current_user_id`.
   - Verify `SELECT * FROM tool_runs` returns 0 rows.
   - Verify `SELECT * FROM user_credits` returns 0 rows.
2. **Test Scenario 2: Tenant Isolation Enforcement**
   - Connect as `toolforge_app`.
   - Begin transaction: `SELECT set_config('app.current_user_id', 'user-A-uuid', true)`.
   - Attempt `SELECT * FROM tool_runs WHERE user_id = 'user-B-uuid'`.
   - Verify result is strictly 0 rows.
   - Attempt `UPDATE user_credits SET balance = 9999 WHERE user_id = 'user-B-uuid'`.
   - Verify update modifies 0 rows.
3. **Test Scenario 3: Immutability Enforcement**
   - Connect as `toolforge_app`.
   - Attempt `DELETE FROM audit_logs WHERE id = ...`.
   - Verify query fails with `permission denied for table audit_logs`.
   - Attempt `DELETE FROM transactions WHERE id = ...`.
   - Verify query fails with `permission denied for table transactions`.
4. **Test Scenario 4: Connection Pool Isolation (Anti-Leak)**
   - Connect as `toolforge_app` on `Client #1`.
   - Execute transaction under `user-A-uuid`. Commit and release to pool.
   - Borrow `Client #1` for an unauthenticated request.
   - Verify `current_setting('app.current_user_id', true)` is empty and does not retain `user-A-uuid`.
5. **Test Scenario 5: Background Job Admin Context**
   - Connect as `toolforge_app`.
   - Set `app.is_admin = 'true'`.
   - Execute `recoverStaleToolRuns()`.
   - Verify recovery updates stale runs across multiple different user IDs successfully.

---

## 10. CRITICAL VULNERABILITIES RANKED (P0 / P1 / P2)

### P0 — Critical Severity (Immediate Architectural Blockers)
1. **Vulnerability: Super-Privileged Runtime Connection with `rolbypassrls: true`**
   - *Status:* **VERIFIED**
   - *Evidence:* Live catalog inspection confirms current runtime user `postgres` has `rolbypassrls = true` and owns all 22 public tables.
   - *Impact:* The PostgreSQL database engine completely disables RLS for all application queries. There is zero database-level tenant isolation. Any developer oversight in a route query immediately exposes all tenants' data.
   - *Remediation:* Create least-privilege role `toolforge_app` with `NOBYPASSRLS` and cut over runtime.
2. **Vulnerability: Complete RLS Default-Deny Migration Trap**
   - *Status:* **VERIFIED**
   - *Evidence:* Live catalog inspection confirms 0 policies exist in `pg_policies` across all 22 RLS-enabled tables.
   - *Impact:* While PostgREST is shielded, switching the application to any non-bypass role without deploying comprehensive policies will cause an immediate 100% platform outage.
   - *Remediation:* Pre-deploy and verify permissive application RLS policies before updating runtime credentials.

---

### P1 — High Severity (Connection Pooling & Operational Integrity Risks)
1. **Vulnerability: Cross-Tenant Context Contamination via Pooled Session GUCs**
   - *Status:* **VERIFIED**
   - *Evidence:* Backend uses `pg.Pool` without connection-reset hooks or mandatory transaction-scoped GUC configuration.
   - *Impact:* Setting session variables without `is_local = true` inside an explicit transaction causes user identities to leak across requests on shared connections, resulting in catastrophic cross-tenant data leaks.
   - *Remediation:* Enforce explicit `BEGIN ... COMMIT` transaction wrappers with `set_config(..., true)` and pool checkin reset hooks.
2. **Vulnerability: Silent Failure of Background Maintenance Tasks Under Least Privilege**
   - *Status:* **VERIFIED**
   - *Evidence:* `ToolExecutor.recoverStaleToolRuns`, `WorkflowOrchestrator.recoverStaleRuns`, and `AgentExecutionService` run background maintenance across all users without an admin context wrapper.
   - *Impact:* Under tenant-restricted RLS, background jobs update 0 rows. Stale executions hang forever in `running`, and user credit refunds fail to trigger.
   - *Remediation:* Add `app.is_admin = 'true'` GUC support to maintenance routines and RLS policies.

---

### P2 — Medium Severity (Data Integrity & Separation of Duties)
1. **Vulnerability: Lack of Database-Level Immutability on Financial & Audit Ledgers**
   - *Status:* **VERIFIED**
   - *Evidence:* `transactions` and `audit_logs` currently grant full `UPDATE` and `DELETE` to the runtime role.
   - *Impact:* A compromised web application could tamper with financial balances, alter payment records, or erase audit trails.
   - *Remediation:* Revoke `UPDATE` and `DELETE` on `audit_logs` and `transactions` at the database role level for `toolforge_app`.
2. **Vulnerability: Migration Role Coupled with Application Runtime Role**
   - *Status:* **VERIFIED**
   - *Evidence:* `backend/scripts/migrate.js` shares `DATABASE_URL` with the Express application.
   - *Impact:* Either the application runtime retains dangerous DDL permissions, or migrations fail when DDL is revoked.
   - *Remediation:* Split credentials into `DATABASE_URL` (runtime `toolforge_app`) and `MIGRATION_DATABASE_URL` (deployment `toolforge_migrator`).

---

## 11. EXACT IMPLEMENTATION SEQUENCE FOR PHASE 20D

When authorized to proceed with **Phase 20D: Database Role & RLS Implementation**, execute the following precise operational sequence:

```mermaid
flowchart TD
    Step1["Step 1: Role & Schema Provisioning (DDL)<br>Create toolforge_app & toolforge_migrator roles<br>Grant table DML & sequence privileges"] --> Step2["Step 2: Database Policy Deployment (DDL)<br>Deploy comprehensive RLS policies on all 22 tables<br>Support app.current_user_id & app.is_admin"]
    Step2 --> Step3["Step 3: Database Client Wrapper Updates (Code)<br>Update database.js with transaction & set_config helper<br>Add pool release reset hook"]
    Step3 --> Step4["Step 4: Background Service Instrumentation (Code)<br>Wrap recoverStaleToolRuns & recoverStaleRuns<br>in app.is_admin context"]
    Step4 --> Step5["Step 5: Migration Runner Separation (Code & Config)<br>Configure migrate.js to use MIGRATION_DATABASE_URL<br>Preserve fail-closed environment guards"]
    Step5 --> Step6["Step 6: Real PostgreSQL RLS Integration Suite (Tests)<br>Execute backend/tests/database-rls.test.js<br>Verify isolation, tenant boundaries, & immutability"]
    Step6 --> Step7["Step 7: Staging Cutover & Smoke Test<br>Switch DATABASE_URL to toolforge_app<br>Validate complete marketplace workflow"]
```

### Detailed Operational Steps:
1. **Step 1: Role & Schema Provisioning (Migration 009)**
   - Run migration script as `postgres`.
   - Create role `toolforge_app` with `NOBYPASSRLS`, `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`, `NOINHERIT`.
   - Apply table permissions per Section 7.3 (enforcing append-only on `audit_logs` and `transactions`).
   - Apply sequence permissions on the 3 active sequences.
2. **Step 2: Database Policy Deployment (Migration 010)**
   - Create RLS policies for each of the 22 tables.
   - Define user-scoped `USING` and `WITH CHECK` clauses referencing `nullif(current_setting('app.current_user_id', true), '')::uuid`.
   - Define administrative override clauses referencing `current_setting('app.is_admin', true) = 'true'`.
3. **Step 3: Database Client Wrapper Hardening**
   - Create `withUserContext(userId, callback)` and `withAdminContext(callback)` helpers in `backend/src/config/database.js`.
   - Ensure all context operations run inside `BEGIN ... COMMIT` with `SELECT set_config(..., true)`.
   - Attach pool release reset hook to scrub connection state.
4. **Step 4: Background Service Instrumentation**
   - Update `recoverStaleToolRuns`, `recoverStaleRuns`, and `AgentExecutionService` autonomous worker to run inside `withAdminContext()`.
5. **Step 5: Migration Script Separation**
   - Update `backend/scripts/migrate.js` to read `MIGRATION_DATABASE_URL` (defaulting safely to guarded `DATABASE_URL` only in test/staging admin mode).
6. **Step 6: Execute Security Verification Suite**
   - Run `backend/tests/database-rls.test.js` against the staging PostgreSQL database.
   - Verify 100% pass on all 5 integration scenarios defined in Section 9.2.
7. **Step 7: Staging Runtime Cutover**
   - Update `backend/.env.staging` with `toolforge_app` credentials.
   - Restart staging backend service.
   - Execute complete smoke test: user login, tool browse, tool run, credit deduction, creator publish, admin review.

---

## 12. AUDIT CONCLUSION & READINESS SIGN-OFF

The comprehensive Phase 20C security audit confirms that ToolForge's application layer possesses solid tenant-isolation logic, but the database layer currently operates in a completely unshielded super-privileged state. 

By executing the detailed least-privilege architecture, session context design, and migration sequence defined in this report, ToolForge can transition smoothly to database-enforced multi-tenant security in Phase 20D with zero downtime risk.
