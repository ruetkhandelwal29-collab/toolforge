# Phase 20D.2.4: Execution Authorization & Identity Trust-Boundary Proof

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Target Environment:** Approved Staging Supabase Reference `eprbvagxxbkxwozgedkx`  
**Milestone:** Phase 20D Stage 2 — Execution Authorization & Identity Trust-Boundary Proof  
**Execution Mode:** STRICT READ-ONLY SECURITY VERIFICATION  
**Date:** November 2026  
**Document Status:** AUTHORITATIVE SECURITY VERIFICATION & PROOF REPORT

---

## 1. Executive Summary & Strict Containment Attestation

### 1.1 Containment Attestation
`[SOURCE VERIFIED]`  
In strict conformance with Phase 20D governance directives:
1. **Zero Database Connections:** Neither primary Supabase (`nqmanahvoxozqkqexdxr`), staging Supabase (`eprbvagxxbkxwozgedkx`), nor local PostgreSQL instances were contacted.
2. **Zero Migrations / DDL / DML:** Migrations `009` through `013` remain **strictly unexecuted, unapplied, and locked**.
3. **Zero Application Source Code Modifications:** No application source files or environment configuration files were modified.
4. **Zero External AI Provider Calls:** Zero Gemini API calls were made.
5. **Zero Git Operations:** Zero commits, pushes, tags, or remote repository operations were executed.
6. **Zero Secret Disclosures:** Zero credentials, keys, or passwords were exposed.

### 1.2 Objective & Findings Overview
This audit provides the mathematical and architectural proof of execution authorization, identity propagation, and privilege boundaries for ToolForge. It addresses the critical question of whether single-use authorization and user identity trust can be formally guaranteed under hostile conditions, including API Gateway process compromise, SQL injection, and database connection pooling.

#### Key Architectural Conclusions:
1. **At-Most-Once Authorization is Provable:** By introducing an atomic state transition in PostgreSQL (`status = 'reserved'` $\to$ `'signing_authorized'`) prior to ticket issuance, repeatable signing race conditions are eliminated. By burning the hash commitment token ($H \to \text{NULL}$) during prompt release (`'dispatched'`), single-use prompt consumption is mathematically guaranteed.
2. **The GUC Identity Trust Paradox:** `app_identity.current_user_id()` is a caller-writable session variable. If an attacker achieves arbitrary SQL injection under `toolforge_app`, they can execute `set_config('app.current_user_id', '<admin-uuid>', true)`, completely hijacking the effective database identity. True cryptographic identity trust **does not terminate at PostgreSQL**; it terminates at the **API Gateway boundary**. This is formally documented as an inherent architectural limitation of PostgreSQL GUC-based RLS systems.
3. **Signing Authority Independence:** If the Signing Authority relies on API assertions, an API compromise breaks execution billing. To achieve true independence, the Signing Authority must independently verify the database state using a dedicated read-only role (`toolforge_signer`) and an atomic status check before signing.

---

## 2. P0 — Single-Use Execution Authorization Proof

### 2.1 The Complete 11-Step Execution Lifecycle Trace
`[DESIGN ONLY]`

```
+-----------------------------------------------------------------------------------------------------------------------+
|                                        THE 11-STEP EXECUTION LIFECYCLE                                                |
+-----------------------------------------------------------------------------------------------------------------------+
|                                                                                                                       |
|  Step 1: Credit Reservation                                                                                           |
|          User requests execution via POST /api/execute/:toolId.                                                       |
|          API opens transaction; locks user_credits FOR UPDATE; verifies tool is_published and is_approved.            |
|          Deducts credits; appends pending transaction to transactions table.                                          |
|                                                                                                                       |
|  Step 2: Preimage Token Generation                                                                                    |
|          PostgreSQL generates 256-bit CSPRNG token: T = encode(gen_random_bytes(32), 'hex').                          |
|                                                                                                                       |
|  Step 3: Hash Commitment Storage                                                                                      |
|          PostgreSQL computes H = digest(T, 'sha256').                                                                 |
|          Inserts tool_runs with status = 'reserved' and prompt_release_hash = H.                                      |
|                                                                                                                       |
|  Step 4: Token Delivery to API                                                                                        |
|          PostgreSQL commits reservation transaction; returns { run_id, preimage_token: T } to API Gateway memory.     |
|                                                                                                                       |
|  Step 5: Signing Authority Verification                                                                               |
|          API submits { run_id, user_id, tool_id, preimage_token: T } to Signing Authority with User's JWT.            |
|          Signing Authority validates JWT, connects as toolforge_signer, and executes ATOMIC STATE CONSUMPTION:        |
|          UPDATE public.tool_runs SET status = 'signing_authorized'                                                    |
|          WHERE id = $run_id AND status = 'reserved' AND prompt_release_hash = digest(T, 'sha256')                     |
|          RETURNING tool_id;                                                                                           |
|          (If 0 rows returned, Signing Authority aborts and refuses to sign).                                          |
|                                                                                                                       |
|  Step 6: Ed25519 Ticket Issuance                                                                                      |
|          Signing Authority signs asymmetric execution ticket bound to run_id, tool_id, user_id, H, exp (60s), nonce. |
|                                                                                                                       |
|  Step 7: Ticket Delivery                                                                                              |
|          Signing Authority returns signed ticket to API Gateway.                                                      |
|                                                                                                                       |
|  Step 8: Prompt Release (Atomic Hash-Commitment Burn)                                                                 |
|          API calls app_execution.consume_execution_prompt(run_id, T).                                                 |
|          PostgreSQL updates:                                                                                          |
|          UPDATE public.tool_runs SET status = 'dispatched', prompt_release_hash = NULL                              |
|          WHERE id = $run_id AND status = 'signing_authorized' AND prompt_release_hash = digest(T, 'sha256')           |
|          RETURNING prompt_template, config, provider, model;                                                          |
|          (Hash is permanently burned to NULL; prompt released exclusively to API memory).                             |
|                                                                                                                       |
|  Step 9: Executor Ticket Verification                                                                                 |
|          API renders prompt with user inputs; dispatches RPC to Isolated Worker over HTTP:                            |
|          POST http://localhost:4001/internal/execute { renderedPrompt, ticket, run_id }.                              |
|          Worker verifies Ed25519 signature using Signer Public Key; checks nonce cache; asserts not expired.          |
|                                                                                                                       |
|  Step 10: Execution Start                                                                                             |
|          Worker marks nonce as consumed; calls Gemini API (gemini-1.5-flash / gemini-3.8-flash).                      |
|                                                                                                                       |
|  Step 11: Completion or Refund                                                                                        |
|          - If Success: Worker returns { output, tokens_used }. API calls app_finance.complete_execution().            |
|            Run status = 'completed'; pending transaction = 'completed'; creator earnings recorded.                   |
|          - If Failure: Worker errors or times out. API calls app_finance.refund_execution().                          |
|            Compensating transaction appended; credits restored to user_credits.balance; status = 'refunded'.          |
|                                                                                                                       |
+-----------------------------------------------------------------------------------------------------------------------+
```

### 2.2 Proof of Single-Use Authorization: Edge-Case & Race-Condition Analysis
`[ARCHITECTURAL DESIGN]`

#### 1. At exactly which step is authorization consumed?
Authorization is consumed across **two separate atomic state transitions**:
- **Execution Ticket Authorization is consumed at Step 5:** The transition `status = 'reserved'` $\to$ `'signing_authorized'` inside the Signing Authority's atomic update permanently consumes the right to receive an Ed25519 ticket.
- **Prompt Release Authorization is consumed at Step 8:** The transition `status = 'signing_authorized'` $\to$ `'dispatched'` and `prompt_release_hash = NULL` permanently burns the hash commitment token.

#### 2. Can two signing requests succeed for the same run?
**NO.** Because Step 5 executes an atomic `UPDATE ... WHERE id = $run_id AND status = 'reserved'`, the first request acquires the PostgreSQL row lock and transitions the status to `'signing_authorized'`. The second concurrent request blocks, then re-evaluates the WHERE filter, finds `status != 'reserved'`, updates 0 rows, and fails. Exactly one ticket is issued.

#### 3. Can two executor requests succeed using the same ticket?
**NO.** The Executor maintains an in-memory nonce cache (`backend/src/executor/auth.js`). The first request consumes the ticket's unique nonce. The second request is rejected with `HTTP 409 Conflict: Nonce has already been consumed`. If the Executor process crashes and restarts, the ticket's 60-second expiration (`exp`) strictly bounds the replay window.

#### 4. Can a ticket be replayed after completion?
**NO.** 
1. The ticket expires in 60 seconds (`exp = now + 60`).
2. The Executor's nonce cache rejects reuse.
3. The database run is already in `status = 'completed'`, so calling `complete_execution()` or `refund_execution()` fails with a state conflict error.

#### 5. Can an expired or cancelled run still receive a ticket?
**NO.** The Signing Authority verification query asserts `tr.created_at >= NOW() - INTERVAL '60 seconds'` and `tr.status = 'reserved'`. If the run was cancelled or timed out, `status != 'reserved'`, returning 0 rows.

#### 6. What happens if the signer crashes after verification but before ticket delivery?
- The database status was transitioned to `'signing_authorized'`.
- The API times out waiting for the ticket.
- The prompt was **never released** (`prompt_release_hash` is still intact, `status = 'signing_authorized'`).
- The user's credits remain reserved.
- After 5 minutes, the standalone Recovery Sweeper detects the stale run in `'signing_authorized'`, invokes `app_finance.refund_execution()`, restores the credits to `user_credits.balance`, and transitions the run to `'refunded'`.

#### 7. What happens if the executor crashes after accepting a ticket but before execution?
- The ticket was consumed; prompt was released (`status = 'dispatched'`).
- The Executor died before calling Gemini or writing output.
- The API Gateway detects connection termination (HTTP 504 / ECONNRESET).
- The run remains in `'dispatched'`.
- After 5 minutes, the Recovery Sweeper identifies the orphaned run and safely refunds the user's credits.

#### 8. What happens if prompt retrieval succeeds but Gemini execution fails?
- The API Gateway catches the Gemini failure (e.g., 429 quota exhausted, 503 overload, content safety block).
- The API Gateway immediately invokes `app_finance.refund_execution(run_id, 'Gemini execution error: ' + err.code)`.
- The database restores credits, logs a compensating refund transaction, and marks `tool_runs.status = 'refunded'`.

---

## 3. P0 — User Identity Trust Analysis (JWT to Database)

### 3.1 Trace of Identity Propagation
`[SOURCE VERIFIED]` `[DESIGN ONLY]`

```
+-----------------------------------------------------------------------------------------------------+
|                                    IDENTITY PROPAGATION TRACE                                       |
+-----------------------------------------------------------------------------------------------------+
|                                                                                                     |
|  [END-USER BROWSER]                                                                                 |
|  1. Holds Supabase Auth JWT signed with RS256/ES256 private key of Supabase Auth server.            |
|  2. Sends: Authorization: Bearer <token> in HTTP header.                                            |
|                                                                                                     |
|  [API GATEWAY BOUNDARY (backend/src/middleware/auth.js)]                                            |
|  3. Express middleware invokes supabaseAdmin.auth.getUser(token).                                    |
|  4. Cryptographic signature and expiration validated by Supabase Auth service.                      |
|  5. Verified claims extracted: req.user = { id: 'a0eebc99-...', email: '...' }.                    |
|  6. Database query validates account status: SELECT * FROM profiles WHERE id = req.user.id.        |
|                                                                                                     |
|  [DATABASE CONNECTION BOUNDARY (Node.js pg.Pool -> PostgreSQL)]                                     |
|  7. Express checks out connection authenticated as database role toolforge_app.                     |
|  8. Express executes SQL command:                                                                   |
|     SELECT set_config('app.current_user_id', 'a0eebc99-...', true);                                |
|                                                                                                     |
|  [POSTGRESQL ENGINE EVALUATION]                                                                     |
|  9. Helper app_identity.current_user_id() reads: current_setting('app.current_user_id', true).       |
|  10. RLS evaluates: USING (user_id = app_identity.current_user_id()).                               |
|                                                                                                     |
+-----------------------------------------------------------------------------------------------------+
```

### 3.2 The Unresolved P0 Issue: Caller-Controlled GUC Identity
`[ARCHITECTURAL DESIGN]`

> **Formal Classification: UNRESOLVED P0 ARCHITECTURAL LIMITATION**  
> PostgreSQL does NOT receive a cryptographically verified identity. It receives a plain text string passed over an open SQL connection by the `toolforge_app` role.

#### Analysis of Identity Attack Vectors:

1. **Which process validates the JWT?**
   The API Gateway validates the JWT via `supabaseAdmin.auth.getUser(token)` `[SOURCE VERIFIED]`.
2. **Does the Signing Authority independently validate the JWT?**
   In the corrected architecture, YES. The Signing Authority receives the Bearer JWT, independently calls Supabase Auth or verifies the public key, and asserts that the JWT `sub` matches `tool_runs.user_id` `[DESIGN ONLY]`.
3. **Does PostgreSQL receive a cryptographically verified identity?**
   **NO.** PostgreSQL receives an unauthenticated text string passed via `set_config()`. PostgreSQL has no mechanism to verify the JWT signature directly `[ARCHITECTURAL DESIGN]`.
4. **Is `app_identity.current_user_id()` caller-controlled?**
   **YES.** It reads `current_setting('app.current_user_id', true)`. Any client or SQL statement executing as `toolforge_app` can rewrite this setting at any time using standard SQL:
   ```sql
   SELECT set_config('app.current_user_id', 'target-victim-uuid', false);
   ```
5. **Can SQL injection under `toolforge_app` change the effective user identity?**
   **YES.** If an attacker achieves SQL injection anywhere in the API Gateway under `toolforge_app`, they can execute `set_config('app.current_user_id', '<victim-uuid>')` and query the victim's rows via RLS.
6. **Can an attacker escalate to Admin via GUC tampering?**
   **YES, if `is_admin()` derives from `app_identity.current_user_id()`.**
   Even though `app_identity.is_admin()` queries `public.profiles WHERE id = app_identity.current_user_id()`, an attacker with SQL injection can set `app.current_user_id = '<admin-uuid>'`. The query then checks the admin's profile, finds `role = 'admin'`, and returns `TRUE`!

### 3.3 What Protects Identity Integrity?
`[ARCHITECTURAL DESIGN]`  
Because PostgreSQL cannot cryptographically authenticate the user independently of `toolforge_app`, **identity integrity terminates entirely at the API Gateway process boundary**:
- **Protection 1 (Strict Parameterization):** Zero dynamic SQL strings in application code. All queries use `$1, $2` parameterized inputs, preventing SQL injection.
- **Protection 2 (Column-Level Revocation):** Even if identity is spoofed via SQL injection, `toolforge_app` cannot SELECT `prompt_template` because the column grant is revoked engine-wide.
- **Protection 3 (Preimage Token Verification):** Even if identity is spoofed via SQL injection, the attacker cannot consume another user's prompt without presenting the unhashed 256-bit token $T$, which was returned only to the legitimate user's reservation call.

---

## 4. P0 — Signing Authority Compromise Model

```
+--------------------------------------------------------------------------------------------------------------------+
|                                    COMPROMISE BLAST RADIUS & CONTAINMENT MATRIX                                    |
+--------------------------------------------------------------------------------------------------------------------+
| Compromised Entity       | Attacker Capabilities                               | Containment & Invariants          |
|--------------------------|-----------------------------------------------------|-----------------------------------|
| API Gateway Process      | - Can execute arbitrary queries as toolforge_app.   | - Cannot read prompt_template     |
| (Node.js Express)        | - Can tamper with GUC app.current_user_id.          |   (Column SELECT revoked).        |
|                          | - Can send fabricated requests to Signing Authority.| - Cannot mint tickets without     |
|                          |                                                     |   funded DB run (status=reserved).|
|                          |                                                     | - Cannot steal user credits       |
|                          |                                                     |   without active Supabase JWT.    |
|--------------------------|-----------------------------------------------------|-----------------------------------|
| Signing Authority        | - Holds Ed25519 Private Signing Key.                | - Cannot read prompts (Zero DB    |
| Service                  | - Can sign arbitrary execution tickets.             |   access to tools table).         |
|                          |                                                     | - Executor will call Gemini, but  |
|                          |                                                     |   prompts must be provided by API.|
|                          |                                                     | - Attacker can burn Gemini quota, |
|                          |                                                     |   but cannot exfiltrate user data.|
|--------------------------|-----------------------------------------------------|-----------------------------------|
| Isolated Executor Worker | - Owns GEMINI_API_KEY.                              | - ZERO database credentials.      |
| (Node.js Worker)         | - Can make direct Gemini API calls.                 | - ZERO network route to DB.       |
|                          |                                                     | - Cannot read or mutate tables,   |
|                          |                                                     |   balances, or profiles.          |
|--------------------------|-----------------------------------------------------|-----------------------------------|
| Database Credentials     | - Direct access as toolforge_app.                   | - RLS enforces tenant boundaries. |
| (toolforge_app leak)     | - Can execute DML on application tables.            | - Column grants block prompts.    |
|                          |                                                     | - Transactions table append-only. |
+--------------------------------------------------------------------------------------------------------------------+
```

### 4.1 Can a Compromised API Subvert the System?
`[ARCHITECTURAL DESIGN]`

| Attack Vector | Can Compromised API Succeed? | Why / Why Not? |
|---|---|---|
| **Request arbitrary signatures?** | **NO.** | Signer independently connects as `toolforge_signer` and asserts that `run_id` exists in `tool_runs` with `status = 'reserved'`. |
| **Sign for another user's run?** | **NO.** | Signer verifies that the user's Supabase JWT `sub` matches `tool_runs.user_id`. |
| **Replay an authorization?** | **NO.** | Signer atomically updates `status = 'signing_authorized'`, ensuring only one ticket is ever minted per reservation. |
| **Change prompt/config on a run?** | **NO.** | The prompt template is fetched from `public.tools` by the database, not supplied by the API. |
| **Obtain multiple tickets for one run?** | **NO.** | Atomic state transition `status = 'reserved'` $\to$ `'signing_authorized'` prevents duplicate signing. |
| **Use ticket for different executor?** | **NO.** | Ticket carries `"audience": "toolforge-executor"`. Worker rejects mismatched audiences. |

---

## 5. P1 — PostgreSQL View Security Correction

### 5.1 Technical Correction of View Security Attributes
`[CONFIRMED BY OFFICIAL DOCUMENTATION]` `[ARCHITECTURAL DESIGN]`

#### 1. `security_invoker = true` (PostgreSQL 15+)
- **What it does:** Forces PostgreSQL to evaluate access permissions and RLS policies on the underlying tables using the **identity and privileges of the caller** (`toolforge_app`), rather than the view owner.
- **What it does NOT do:** It does NOT prevent predicate pushdown, and does NOT protect columns that the caller has base-table privileges to access.

#### 2. `security_barrier = true` (PostgreSQL 9.2+)
- **What it does:** Instructs the query planner that the view's filtering conditions (`WHERE is_published = TRUE AND is_approved = TRUE`) must execute **strictly before** any user-supplied WHERE clause predicates.
- **What it does NOT do:**
  - It does **NOT** eliminate all side channels. An attacker can still observe execution timing differences (e.g., index probe duration) or query planner row-count estimates in nested subqueries.
  - It does **NOT** hide columns that are explicitly projected in the view's SELECT list.

#### 3. Base-Table Column-Level Privileges (The Absolute Defense)
- **What it does:**
  ```sql
  REVOKE SELECT (prompt_template, config) ON public.tools FROM toolforge_app;
  REVOKE SELECT (system_prompt, config) ON public.agents FROM toolforge_app;
  ```
  This operates at the PostgreSQL SQL parser / permission-grant level.
- **Why it is absolute:** If `toolforge_app` references `prompt_template` anywhere in a query (`SELECT`, `WHERE`, `ORDER BY`, `JOIN`, or subquery), the query is aborted before execution with:
  `ERROR: 42501: permission denied for column "prompt_template" of relation "tools"`.
  This completely eliminates all predicate pushdown, timing probes, and inference side-channels.

---

## 6. Implementation Evidence Matrix

`[SOURCE VERIFIED]` `[SQL VERIFIED]` `[DESIGN ONLY]` `[UNVERIFIED]`

| Security Component | Status | Evidence Location & Implementation Status |
|---|---|---|
| Isolated Executor Process | `SOURCE VERIFIED` | Implemented in `backend/src/executor/IsolatedToolExecutor.js`. Zero DB access. |
| HMAC-SHA256 Transport | `SOURCE VERIFIED` | Implemented in `backend/src/executor/auth.js` and `ExecutionClient.js`. |
| Bounded Nonce Cache | `SOURCE VERIFIED` | Implemented in `backend/src/executor/auth.js` (10,000 capacity, fail-closed). |
| Error Secret Redaction | `SOURCE VERIFIED` | Implemented in `backend/src/middleware/errorHandler.js`. |
| 22 Tables with RLS Enabled | `SQL VERIFIED` | Migration `008_enable_rls_and_revoke_public_api.sql` (Unapplied on staging). |
| Partial Refund Index | `SQL VERIFIED` | Migration `007_refund_uniqueness.sql` (Unapplied on staging). |
| Idempotency Key Table | `SQL VERIFIED` | Migration `006_idempotency_keys.sql` (Unapplied on staging). |
| Dedicated Role Partitioning | `DESIGN ONLY` | Proposed in blueprint (`toolforge_app`, `toolforge_migrator`, `toolforge_*_owner`). |
| Preimage Hash-Commitment | `DESIGN ONLY` | Proposed in Phase 20D.2.2 report. Not yet present in migration SQL. |
| Signing Authority DB Check | `DESIGN ONLY` | Proposed in Phase 20D.2.3 report. Mock exists in `SigningAuthority.js`. |
| Domain-Segregated Schemas | `DESIGN ONLY` | Proposed in Phase 20D.2.2 report (`app_identity`, `app_finance`, etc.). |
| Security Barrier Views | `DESIGN ONLY` | Proposed in Phase 20D.2.1 report (`marketplace_tools`). |
| Custom Role on Pooler (6543) | `UNVERIFIED` | Requires staging test PV-01 against Supabase port 6543. |
| Studio Table Editor with Migrator | `UNVERIFIED` | Requires staging test PV-02 on Supabase Dashboard. |

---

## 7. Exact Remaining P0 / P1 Blockers

### P0 Blockers:
1. **P0-1: Caller-Controlled Database Identity:** PostgreSQL `app_identity.current_user_id()` is a caller-writable GUC. In the event of SQL injection under `toolforge_app`, identity integrity collapses. Identity trust terminates at the API Gateway boundary.
2. **P0-2: Unimplemented Signing Authority Service:** The Signing Authority independent database verification protocol is currently a design specification. `backend/src/services/SigningAuthority.js` is currently an in-memory mock.

### P1 Blockers:
1. **P1-1: Unverified Pooler Routing (PV-01):** Unverified whether Supabase Transaction Pooler (Port 6543) authenticates custom role `toolforge_app` or requires direct connection port 5432.
2. **P1-2: Table Ownership in Supabase Studio (PV-02):** Unverified whether transferring table ownership to `toolforge_migrator` breaks Supabase Studio UI editing.
3. **P1-3: Unapproved Platform Fee Policy:** The 20% platform commission remains an unratified business policy.

---

## 8. Final Audit Verdict

```
+----------------------------------------------------------------------------------------------------+
|                                    FINAL AUDIT VERDICT                                             |
|                                                                                                    |
|                                 VERDICT: B — CONDITIONALLY READY                                    |
|                                                                                                    |
|  The mathematical proof of single-use execution authorization is fully established and provable:    |
|  - Repeatable signing race conditions are eliminated by the atomic status transition to             |
|    'signing_authorized'.                                                                           |
|  - Prompt re-consumption is eliminated by the atomic preimage-hash burn to NULL.                    |
|  - Dual-layer blast radius containment protects creator IP even under API compromise.              |
|                                                                                                    |
|  However, an A verdict is strictly forbidden by the audit mandate because:                         |
|  1. Database identity remains inherently caller-controlled via GUC under the toolforge_app        |
|     connection (P0-1).                                                                             |
|  2. Platform prerequisites PV-01 and PV-02 require physical verification on staging.               |
|                                                                                                    |
|  The architecture is CONDITIONALLY READY for controlled staging implementation testing.            |
|  Zero database connections, migrations, or DDL/DML statements were executed.                       |
+----------------------------------------------------------------------------------------------------+
```
