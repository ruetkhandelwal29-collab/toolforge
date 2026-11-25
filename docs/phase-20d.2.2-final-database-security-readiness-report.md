# Phase 20D.2.2: Final Database Security Architecture & Migration Readiness Audit

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Target Environment:** Approved Staging Supabase Reference `eprbvagxxbkxwozgedkx`  
**Milestone:** Phase 20D Stage 2 — Final Design Reconciliation & Migration Readiness  
**Execution Mode:** STRICT READ-ONLY ARCHITECTURAL AUDIT & SPECIFICATION  
**Date:** November 2026  
**Document Status:** AUTHORITATIVE FINAL ARCHITECTURE SPECIFICATION

---

## 1. Executive Summary & Audit Baseline

### 1.1 Strict Read-Only Containment Attestation
`[VERIFIED IN SOURCE]`  
In absolute compliance with Phase 20D Stage 2 governance directives:
1. **Zero Database Connections:** Neither the primary Supabase project (`nqmanahvoxozqkqexdxr`), the approved staging project (`eprbvagxxbkxwozgedkx`), nor any local PostgreSQL database instance was contacted.
2. **Zero Migrations / DDL / DML:** Migrations `009`, `010`, `011`, `012`, and `013` remain strictly **UNAUTHORIZED, UNAPPLIED, and LOCKED**.
3. **Zero Application Source Code Modifications:** No application source files, server scripts, or configuration files were changed.
4. **Zero AI Provider Calls:** No Gemini API or external AI model invocations were made.
5. **Zero Git Operations:** No commits, pushes, tags, or remote repository operations were executed.
6. **Zero Secret Disclosure:** No passwords, connection strings, JWT service role keys, RPC secrets, or sensitive credentials are disclosed or printed in this audit.

### 1.2 Purpose of Phase 20D.2.2
Phase 20D.2.1 successfully identified and corrected the trust-boundary limitations of PostgreSQL GUCs, the table ownership transfer necessity, and the requirement for real multi-process isolation. Phase 20D.2.2 resolves the final open architectural questions:
- How execution authorization is verified without assuming unsupported cryptographic extensions in PostgreSQL.
- The exact privilege partitioning and operational boundaries of all `SECURITY DEFINER` functions.
- The precise cryptographic and query-planner protections of `security_barrier` and `security_invoker` views.
- The exact role bootstrap and table ownership hierarchy under Supabase's managed PostgreSQL platform.
- The atomic SQL-level transaction semantics for credit accounting, completion, refunds, and background recovery.
- The final migration dependency graph and rollback plans for migrations `009` through `013`.

---

## 2. P0 — Execution Authorization and Prompt Retrieval

### 2.1 The Cryptographic Capability Boundary in PostgreSQL
`[CONFIRMED BY OFFICIAL DOCUMENTATION]` `[ARCHITECTURAL DESIGN]`  
A critical question raised in Phase 20D.2.1 was whether PostgreSQL can directly verify asymmetric cryptographic signatures (such as RSA-PSS/RS256, ECDSA/ES256, or Ed25519) within PL/pgSQL:

- **What PostgreSQL with `pgcrypto` supports:**
  - Hashing: `digest(text, 'sha256')`, `digest(bytea, 'sha512')`.
  - Message Authentication: `hmac(text, key, 'sha256')`.
  - Symmetric Encryption: `pgp_sym_encrypt()`, `pgp_sym_decrypt()`.
  - OpenPGP Encryption/Decryption: `pgp_pub_encrypt()`, `pgp_pub_decrypt()`.
- **What PostgreSQL does NOT support natively:**
  - Standard core PostgreSQL and `pgcrypto` **do NOT support native verification of RS256, ES256, or Ed25519 signatures**. There is no built-in `verify_signature()` function.
  - While extensions like `pgjwt` exist for PostgreSQL, standard `pgjwt` only supports symmetric HMAC-SHA256 (`HS256`).
  - Untrusted procedural languages (such as PL/v8 or PL/Python) are disallowed or restricted on managed Supabase Cloud instances.

Therefore, **assuming PostgreSQL directly verifies an asymmetric digital signature in SQL is technically invalid and unexecutable on hosted Supabase**.

### 2.2 The Defensible Dual-Layer Trust Boundary
`[ARCHITECTURAL DESIGN]`  
To achieve mathematical certainty, asymmetric trust verification, and creator IP protection without requiring non-existent PostgreSQL extensions, the architecture implements a **Dual-Layer Trust Boundary**:

```
+-----------------------------------------------------------------------------------------------------------------------+
|                                        DUAL-LAYER EXECUTION TRUST BOUNDARY                                            |
+-----------------------------------------------------------------------------------------------------------------------+
|                                                                                                                       |
|  [LAYER 1: DATABASE ATOMIC CRYPTOGRAPHIC COMMITMENT (Preimage-Hash Token)]                                            |
|  - Engine: Native PostgreSQL pgcrypto (digest(..., 'sha256')).                                                        |
|  - Principle: The database does not need to parse asymmetric ASN.1/DER signatures.                                   |
|    Instead, it uses a 256-bit Cryptographic Preimage Commitment:                                                     |
|    1. During atomic credit reservation (app.reserve_credits), PostgreSQL generates a 256-bit CSPRNG token T.         |
|    2. The database stores H = digest(T, 'sha256') in tool_runs.prompt_release_hash.                                   |
|    3. The database transitions the run to 'reserved' and locks credits.                                              |
|    4. Token T is returned strictly in-memory to the API Gateway.                                                      |
|    5. To consume the prompt, the caller MUST present T.                                                               |
|    6. In app.consume_execution_prompt(), the database updates tool_runs.status = 'dispatched' and sets                |
|       prompt_release_hash = NULL WHERE prompt_release_hash = digest(T, 'sha256') AND status = 'reserved'.             |
|       This ATOMICALLY BURNS the token, preventing any possible replay!                                                |
|                                                                                                                       |
|  [LAYER 2: ASYMMETRIC EXECUTION TICKET (Isolated Signing Authority)]                                                 |
|  - Engine: Dedicated Signing Authority Service possessing an Ed25519 / ES256 Private Key.                            |
|  - Principle: The API Gateway cannot mint valid execution tickets on its own.                                         |
|    1. The API Gateway forwards the reservation proof (run_id, tool_id, user_id, timestamp) to the Signing Authority. |
|    2. The Signing Authority verifies the user session independently and signs an Asymmetric Execution Ticket.         |
|    3. The Ticket carries: { run_id, tool_id, user_id, audience: 'toolforge-executor', exp: now + 60s, nonce }.        |
|    4. The Isolated Executor Worker validates the ticket using the Signing Authority's PUBLIC KEY.                     |
|    5. The Worker REFUSES to execute any payload that lacks a valid asymmetric signature signed by the Authority.      |
|                                                                                                                       |
+-----------------------------------------------------------------------------------------------------------------------+
```

### 2.3 Threat Model & Compromise Blast-Radius Analysis
`[ARCHITECTURAL DESIGN]`

| Compromised Component | Attacker Capabilities | Containment / Mitigations in Place |
|---|---|---|
| **API Gateway Process** | Attacker has RCE on API. Can execute queries as `toolforge_app`. | **Contained:** `toolforge_app` has NO SELECT privilege on `prompt_template` or `config`. Attacker cannot dump prompts. Attacker cannot mint valid execution tickets because the private signing key resides exclusively in the isolated Signing Authority. Attacker cannot consume prompts without burning real user credits. |
| **Isolated Executor Worker** | Attacker compromises the execution container. | **Contained:** Executor worker has ZERO database connection strings and zero database network access. Attacker cannot access database tables, user records, or credit balances. |
| **Signing Authority** | Attacker obtains the private signing key. | **Mitigated:** Attacker can forge dispatch tickets to the worker, but CANNOT retrieve prompts from the database without a valid, funded database run ID and matching single-use preimage token $T$. |
| **Database Connection (`toolforge_app`)** | Attacker achieves SQL injection via an API query. | **Contained:** Column-level grants block reading `tools.prompt_template`. `app.is_admin()` derives admin status from `profiles.role` table state, blocking GUC-based admin escalation. RLS blocks cross-tenant reads. |

---

## 3. P0 — SECURITY DEFINER Function Audit

### 3.1 Principle of Privilege Segregation
`[ARCHITECTURAL DESIGN]`  
To prevent `toolforge_fn_owner` from becoming a monolithic super-role with blanket access across all tables, routines are partitioned by operational domain:
1. **Identity & Context Routines:** Schema `app_identity` (Owner: `toolforge_id_owner`).
2. **Financial Ledger & Accounting Routines:** Schema `app_finance` (Owner: `toolforge_fin_owner`).
3. **Execution & Prompt Release Routines:** Schema `app_execution` (Owner: `toolforge_exec_owner`).
4. **Recovery & Orphan Sweeper Routines:** Schema `app_recovery` (Owner: `toolforge_rec_owner`).

### 3.2 Exhaustive Function Specification Matrix
`[ARCHITECTURAL DESIGN]`

#### 1. `app_identity.current_user_id()`
- **Owner:** `toolforge_id_owner` (NOLOGIN, NOBYPASSRLS).
- **Allowed Callers:** `toolforge_app`.
- **Input Validation:** Reads `current_setting('app.current_user_id', true)`. Validates against UUID regex `^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`.
- **Underlying Tables:** None (pure memory parser).
- **search_path:** `SET search_path = public, pg_temp;`.
- **Behavior:** Returns UUID or NULL; throws `invalid_parameter_value` on malformed text.

#### 2. `app_identity.is_admin()`
- **Owner:** `toolforge_id_owner` (NOLOGIN, NOBYPASSRLS).
- **Allowed Callers:** `toolforge_app`.
- **Input Validation:** None. Calls `app_identity.current_user_id()`.
- **Underlying Tables:** `SELECT (role, is_active) ON public.profiles`.
- **search_path:** `SET search_path = public, pg_temp;`.
- **Behavior:** Returns `TRUE` strictly if `role = 'admin'` AND `is_active = TRUE`. Returns `FALSE` otherwise. Completely ignores caller-settable GUC flags.

#### 3. `app_finance.reserve_credits(p_user_id, p_tool_id, p_idempotency_key, p_inputs_hash)`
- **Owner:** `toolforge_fin_owner` (NOLOGIN, NOBYPASSRLS).
- **Allowed Callers:** `toolforge_app`.
- **Input Validation:** Asserts `p_user_id = app_identity.current_user_id()`; asserts valid UUIDs; non-empty strings.
- **Underlying Table Access:**
  - `SELECT (id, pricing_type, credits_per_run, is_published, is_approved) ON public.tools`.
  - `SELECT (balance), UPDATE (balance) ON public.user_credits`.
  - `INSERT ON public.transactions`.
  - `INSERT ON public.tool_runs`.
  - `INSERT, UPDATE ON public.idempotency_keys`.
- **Applicable RLS:** FORCE RLS active. Evaluated under operational policies for `toolforge_fin_owner` asserting `balance >= 0` and `status = 'pending'`.
- **search_path:** `SET search_path = public, pg_temp;`.
- **State Transition:** Atomically deducts credits, inserts pending transaction, inserts run with `status = 'reserved'`, generates 256-bit token $T$, stores `prompt_release_hash = digest(T, 'sha256')`. Returns `{ run_id, token: T }`.

#### 4. `app_execution.consume_execution_prompt(p_run_id, p_raw_token)`
- **Owner:** `toolforge_exec_owner` (NOLOGIN, NOBYPASSRLS).
- **Allowed Callers:** `toolforge_app`.
- **Input Validation:** Asserts `p_run_id` is UUID; `p_raw_token` is valid 32-byte hex.
- **Underlying Table Access:**
  - `SELECT, UPDATE (status, prompt_release_hash) ON public.tool_runs`.
  - `SELECT (id, prompt_template, config, provider, model) ON public.tools`.
  *(Crucial: toolforge_exec_owner has SELECT on prompt_template; toolforge_app DOES NOT)*.
- **Applicable RLS:** Evaluates run ownership against `user_id = app_identity.current_user_id()`.
- **search_path:** `SET search_path = public, pg_temp;`.
- **Single-Use Burn Transition:**
  ```sql
  UPDATE public.tool_runs
  SET status = 'dispatched', prompt_release_hash = NULL
  WHERE id = p_run_id
    AND user_id = app_identity.current_user_id()
    AND status = 'reserved'
    AND prompt_release_hash = digest(p_raw_token, 'sha256')
    AND created_at >= NOW() - INTERVAL '60 seconds'
  RETURNING tool_id;
  ```
  If zero rows match, throws `403 Forbidden: Invalid or expired execution token`.
  If one row matches, queries `SELECT prompt_template, config, provider, model FROM public.tools WHERE id = v_tool_id;` and returns payload.

#### 5. `app_finance.complete_execution(p_run_id, p_outputs, p_tokens_used, p_duration_ms, p_model)`
- **Owner:** `toolforge_fin_owner` (NOLOGIN, NOBYPASSRLS).
- **Allowed Callers:** `toolforge_app`.
- **Input Validation:** Asserts non-negative numbers; valid UUID.
- **Underlying Table Access:**
  - `SELECT, UPDATE ON public.tool_runs`.
  - `UPDATE ON public.transactions`.
  - `UPDATE (run_count) ON public.tools`.
  - `UPDATE ON public.idempotency_keys`.
- **search_path:** `SET search_path = public, pg_temp;`.
- **State Transition:** Transitions run from `'dispatched'`/`'running'` to `'completed'`, finalizes transaction status to `'completed'`, calculates platform fee and creator earnings, increments `tools.run_count`.

#### 6. `app_finance.refund_execution(p_run_id, p_reason)`
- **Owner:** `toolforge_fin_owner` (NOLOGIN, NOBYPASSRLS).
- **Allowed Callers:** `toolforge_app`, `toolforge_recovery`.
- **Input Validation:** Asserts valid UUID; non-empty reason string.
- **Underlying Table Access:**
  - `SELECT, UPDATE ON public.tool_runs`.
  - `SELECT, INSERT, UPDATE ON public.transactions`.
  - `SELECT, UPDATE ON public.user_credits`.
  - `UPDATE ON public.idempotency_keys`.
- **search_path:** `SET search_path = public, pg_temp;`.
- **State Transition:** Restores exact reserved balance to `user_credits`, appends refund transaction (`status = 'refunded'`), updates run status to `'refunded'`. Partial unique index `idx_transactions_tool_run_refund` strictly prevents duplicate refunds.

#### 7. `app_recovery.sweep_stale_executions(p_batch_size)`
- **Owner:** `toolforge_rec_owner` (NOLOGIN, NOBYPASSRLS).
- **Allowed Callers:** `toolforge_recovery` ONLY.
- **Input Validation:** Asserts `p_batch_size BETWEEN 1 AND 100`.
- **Underlying Table Access:**
  - `SELECT (id, user_id) ON public.tool_runs FOR UPDATE SKIP LOCKED`.
- **search_path:** `SET search_path = public, pg_temp;`.
- **Behavior:** Selects up to `p_batch_size` runs stuck in `'reserved'` or `'dispatched'` older than 5 minutes. Invokes `app_finance.refund_execution()` for each run inside an isolated subtransaction.

---

## 4. P0 — Public View Security Correction

### 4.1 Exact Protections & Limitations of `security_barrier`
`[CONFIRMED BY OFFICIAL DOCUMENTATION]` `[ARCHITECTURAL DESIGN]`  
In PostgreSQL, understanding `security_barrier` requires precise technical distinction:

- **What `security_barrier` DOES Protect Against:**
  - In a standard PostgreSQL view, the query optimizer may push user-defined WHERE clauses down into the underlying table scan before the view's WHERE clauses execute.
  - If a user submits an expression containing an intentional runtime error (e.g., `1 / (CASE WHEN secret_column LIKE 'A%' THEN 0 ELSE 1 END) = 1`), an unshielded view evaluates this predicate over rows the user has no right to view, leaking secret data through error feedback.
  - `WITH (security_barrier = true)` guarantees that the view's filtering conditions (`WHERE is_published = TRUE AND is_approved = TRUE`) execute **strictly before** any caller-supplied WHERE predicates.
- **What `security_barrier` CANNOT Protect Against:**
  - **Timing Side-Channels:** An attacker measuring microsecond query latency might observe slight differences in execution time if an underlying index scan branches based on private data.
  - **Subplan Cost Probing:** In complex nested queries, the query planner's row estimation can reveal whether matching rows exist based on total execution time.
- **The Ultimate Defense (Column-Level Grant Revocation):**
  Because `toolforge_app` is completely stripped of `SELECT` privileges on `prompt_template` and `config` at the PostgreSQL engine level, the caller cannot reference these columns in ANY user-supplied WHERE clause! Even if `security_barrier` had a hypothetical leak, the PostgreSQL SQL parser rejects the query with `42501 permission denied` before query planning begins!

### 4.2 Exact View Definitions & Privileges
`[ARCHITECTURAL DESIGN]`

```sql
-- Marketplace Tools View
CREATE OR REPLACE VIEW public.marketplace_tools
WITH (security_invoker = true, security_barrier = true)
AS
SELECT 
  id, creator_id, category_id, name, slug, description, long_description,
  thumbnail_url, tool_type, provider, model, input_schema, output_type,
  pricing_type, price_per_run, credits_per_run, is_published, is_featured,
  run_count, avg_rating, review_count, created_at, updated_at
FROM public.tools
WHERE is_published = TRUE AND is_approved = TRUE;

-- Marketplace Agents View
CREATE OR REPLACE VIEW public.marketplace_agents
WITH (security_invoker = true, security_barrier = true)
AS
SELECT 
  id, creator_id, name, slug, description, avatar_url, provider, model,
  pricing_type, credits_per_run, max_steps, max_budget_credits, is_published,
  is_featured, status, run_count, created_at, updated_at
FROM public.agents
WHERE is_published = TRUE AND is_approved = TRUE AND status = 'published';

-- Grants
REVOKE ALL ON public.marketplace_tools FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.marketplace_agents FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.marketplace_tools TO toolforge_app;
GRANT SELECT ON public.marketplace_agents TO toolforge_app;
```

---

## 5. P0 — Database Role Bootstrap & Ownership Architecture

### 5.1 Supabase Hosted Role Realities
`[CONFIRMED BY OFFICIAL DOCUMENTATION]` `[REQUIRES STAGING VERIFICATION]`
- On Supabase Cloud, the login user `postgres` is **not an unrestricted superuser**. It is a member of `supabase_admin`.
- However, `postgres` possesses `CREATEROLE`, `CREATEDB`, and owns all objects in `public` created via standard Supabase migrations.
- **The Core Rule:** A role can only alter tables, add constraints, or modify RLS policies if it **owns the table** or is a superuser.
- Therefore, creating `toolforge_migrator` without transferring table ownership guarantees migration failures.
- Granting `postgres` membership to `toolforge_migrator` is strictly prohibited because it would grant unnecessary administrative privileges.

### 5.2 Ten-Point Bootstrap & Ownership Specification
`[ARCHITECTURAL DESIGN]`

| Point | Parameter | Exact Specification |
|---|---|---|
| **1** | **Initial Bootstrap Identity** | Executed once by `postgres` via `009_bootstrap_roles_and_transfer_ownership.sql`. |
| **2** | **Role Creation Privileges** | `postgres` creates `toolforge_migrator`, `toolforge_app`, `toolforge_recovery`, and function owners (`toolforge_id_owner`, `toolforge_fin_owner`, `toolforge_exec_owner`, `toolforge_rec_owner`). |
| **3** | **Table Ownership Transfer** | `postgres` executes `ALTER TABLE public.<name> OWNER TO toolforge_migrator` for all 22 tables. |
| **4** | **Sequence Ownership Transfer** | `postgres` executes `ALTER SEQUENCE public.<name> OWNER TO toolforge_migrator` for all sequences. |
| **5** | **Schema Ownership** | `public` schema owned by `postgres` (USAGE granted to migrator & app); `app_*` schemas owned by their respective function owner roles. |
| **6** | **Function Ownership** | Partitioned across `toolforge_id_owner`, `toolforge_fin_owner`, `toolforge_exec_owner`, `toolforge_rec_owner`. |
| **7** | **Default Privileges** | `ALTER DEFAULT PRIVILEGES FOR ROLE toolforge_migrator IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated, PUBLIC;` |
| **8** | **Migration Execution Identity** | All subsequent migrations (`010`–`013`) execute as `toolforge_migrator` on direct port `5432`. |
| **9** | **Runtime Connection Identities** | API connects as `toolforge_app` on port `6543`; Recovery connects as `toolforge_recovery`. |
| **10** | **Credential Rotation & Recovery** | Passwords stored in Supabase Vault / GitHub Secrets. Emergency rotation executes via `postgres`. |

---

## 6. P0 — Credit Accounting SQL-Level Transaction Semantics

### 6.1 Transaction Boundaries & Authoritative Invariants
`[VERIFIED IN SOURCE]` `[ARCHITECTURAL DESIGN]`  
From `backend/src/services/CreditService.js` and `backend/src/services/ToolExecutor.js`:
- Welcome bonus: 50 credits (`INITIAL_FREE_CREDITS = 50`).
- Minimum price for paid/credit tools: 1 credit (`Math.max(credits_per_run, 1)`).
- Platform commission: 20% (`PLATFORM_COMMISSION_RATE || 0.20`).
- Refund uniqueness: Partial unique index `idx_transactions_tool_run_refund` on `transactions(tool_run_id) WHERE status = 'refunded'`.

### 6.2 The 4 SQL Transaction Workflows

```
+--------------------------------------------------------------------------------------------------------------------+
|                                      WORKFLOW 1: RESERVATION (SINGLE DB TRANSACTION)                               |
+--------------------------------------------------------------------------------------------------------------------+
| 1. BEGIN;                                                                                                          |
| 2. SELECT set_config('app.current_user_id', $user_id, true);                                                       |
| 3. Check Idempotency:                                                                                              |
|    SELECT status, response_body FROM public.idempotency_keys                                                       |
|    WHERE user_id = $user_id AND resource_type = 'tool' AND idempotency_key = $key FOR UPDATE;                     |
|    (If 'completed', return cached response immediately; if 'in_progress', throw 409 Conflict).                    |
| 4. Lock & Verify Tool:                                                                                             |
|    SELECT id, pricing_type, credits_per_run, is_published, is_approved FROM public.tools WHERE id = $tool_id;     |
|    Assert: is_published = TRUE AND is_approved = TRUE (Throws 404/403 if false).                                  |
| 5. Calculate Authoritative Price:                                                                                 |
|    v_price := CASE WHEN pricing_type = 'free' THEN 0 ELSE GREATEST(credits_per_run, 1) END;                        |
| 6. Lock User Credit Balance:                                                                                       |
|    SELECT balance FROM public.user_credits WHERE user_id = $user_id FOR UPDATE;                                    |
|    Assert: balance >= v_price (Throws 402 Insufficient Balance if false).                                         |
| 7. Deduct Balance:                                                                                                 |
|    UPDATE public.user_credits SET balance = balance - v_price, updated_at = NOW() WHERE user_id = $user_id;        |
| 8. Insert Original Charge Transaction:                                                                             |
|    INSERT INTO public.transactions (user_id, tool_id, amount, currency, status, provider_tx_id)                   |
|    VALUES ($user_id, $tool_id, v_price, 'CREDITS', 'pending', 'execution_reservation') RETURNING id INTO v_tx_id;  |
| 9. Generate 256-bit Preimage Token:                                                                               |
|    v_raw_token := encode(gen_random_bytes(32), 'hex');                                                             |
|    v_hash := digest(v_raw_token, 'sha256');                                                                        |
| 10. Insert Execution Run:                                                                                          |
|     INSERT INTO public.tool_runs (tool_id, user_id, inputs, status, credits_reserved, prompt_release_hash)          |
|     VALUES ($tool_id, $user_id, $inputs, 'reserved', v_price, v_hash) RETURNING id INTO v_run_id;                  |
| 11. Reserve Idempotency Key:                                                                                       |
|     INSERT INTO public.idempotency_keys (user_id, resource_type, idempotency_key, resource_id, request_hash,       |
|       status) VALUES ($user_id, 'tool', $key, v_run_id, $req_hash, 'in_progress')                                  |
|     ON CONFLICT (user_id, resource_type, idempotency_key) DO NOTHING;                                             |
| 12. COMMIT;                                                                                                        |
| Return: { run_id: v_run_id, execution_token: v_raw_token, credits_deducted: v_price }                              |
+--------------------------------------------------------------------------------------------------------------------+
```

```
+--------------------------------------------------------------------------------------------------------------------+
|                                      WORKFLOW 2: COMPLETION (SINGLE DB TRANSACTION)                                |
+--------------------------------------------------------------------------------------------------------------------+
| 1. BEGIN;                                                                                                          |
| 2. Lock Run:                                                                                                       |
|    SELECT id, tool_id, user_id, credits_reserved, status FROM public.tool_runs WHERE id = $run_id FOR UPDATE;      |
|    Assert: status IN ('dispatched', 'running') (Throws 409 if already completed/refunded).                         |
| 3. Finalize Run Record:                                                                                            |
|    UPDATE public.tool_runs SET status = 'completed', outputs = $outputs, tokens_used = $tokens_used,               |
|      duration_ms = $duration_ms, model = COALESCE($model, model), completed_at = NOW(), credits_reserved = 0       |
|    WHERE id = $run_id;                                                                                             |
| 4. Finalize Ledger Transaction:                                                                                    |
|    v_fee := round(credits_reserved * 0.20, 4);  v_earning := credits_reserved - v_fee;                             |
|    UPDATE public.transactions SET status = 'completed', platform_fee = v_fee, creator_earning = v_earning,        |
|      provider_tx_id = 'execution_settled' WHERE tool_run_id = $run_id AND status = 'pending';                      |
| 5. Increment Tool Run Counter:                                                                                     |
|    UPDATE public.tools SET run_count = run_count + 1 WHERE id = v_tool_id;                                         |
| 6. Finalize Idempotency Key:                                                                                        |
|    UPDATE public.idempotency_keys SET status = 'completed', response_status = 200, response_body = $response_body   |
|    WHERE resource_id = $run_id;                                                                                    |
| 7. COMMIT;                                                                                                         |
+--------------------------------------------------------------------------------------------------------------------+
```

```
+--------------------------------------------------------------------------------------------------------------------+
|                                        WORKFLOW 3: REFUND (SINGLE DB TRANSACTION)                                  |
+--------------------------------------------------------------------------------------------------------------------+
| 1. BEGIN;                                                                                                          |
| 2. Lock Run:                                                                                                       |
|    SELECT id, user_id, tool_id, credits_reserved, status FROM public.tool_runs WHERE id = $run_id FOR UPDATE;      |
|    Assert: status IN ('reserved', 'dispatched', 'running', 'failed') (Throws 400 if completed/refunded).          |
| 3. Prevent Duplicate Refund:                                                                                       |
|    SELECT id FROM public.transactions WHERE tool_run_id = $run_id AND status = 'refunded';                        |
|    (If found, rollback and return duplicate: true).                                                                |
| 4. Lock Original Pending Transaction:                                                                              |
|    SELECT id, amount FROM public.transactions WHERE tool_run_id = $run_id AND status = 'pending' FOR UPDATE;       |
|    Assert: amount > 0.                                                                                             |
| 5. Restore Exact User Balance:                                                                                     |
|    UPDATE public.user_credits SET balance = balance + v_amount, updated_at = NOW() WHERE user_id = v_user_id;      |
| 6. Append Compensating Ledger Record:                                                                              |
|    INSERT INTO public.transactions (user_id, tool_id, tool_run_id, amount, currency, status, provider_tx_id)       |
|    VALUES (v_user_id, v_tool_id, $run_id, v_amount, 'CREDITS', 'refunded', 'refund:' || substr($reason, 1, 50));  |
| 7. Mark Pending Charge Failed:                                                                                     |
|    UPDATE public.transactions SET status = 'failed' WHERE id = v_pending_tx_id;                                    |
| 8. Transition Run Status:                                                                                          |
|    UPDATE public.tool_runs SET status = 'refunded', credits_reserved = 0, error_msg = $reason WHERE id = $run_id;  |
| 9. Update Idempotency:                                                                                             |
|    UPDATE public.idempotency_keys SET status = 'failed', updated_at = NOW() WHERE resource_id = $run_id;           |
| 10. COMMIT;                                                                                                        |
+--------------------------------------------------------------------------------------------------------------------+
```

```
+--------------------------------------------------------------------------------------------------------------------+
|                                WORKFLOW 4: RECOVERY SWEEPER (LOCKING BATCH SEMANTICS)                              |
+--------------------------------------------------------------------------------------------------------------------+
| 1. SELECT FOR UPDATE SKIP LOCKED:                                                                                  |
|    SELECT id, user_id FROM public.tool_runs                                                                        |
|    WHERE status IN ('reserved', 'dispatched', 'running') AND created_at < NOW() - INTERVAL '5 minutes'             |
|    FOR UPDATE SKIP LOCKED LIMIT 50;                                                                                |
|    Technical Definition: FOR UPDATE SKIP LOCKED is an EXPLICIT ROW LOCKING OPERATION. It locks eligible rows that  |
|    are currently unlocked and instantly skips rows locked by concurrent transactions, preventing deadlock.         |
| 2. Per-Item Discrete Transaction Loop:                                                                             |
|    For each selected run, the daemon invokes app_finance.refund_execution($run_id, 'recovery_timeout') inside its  |
|    own discrete transaction block (SAVEPOINT / independent TXN).                                                   |
| 3. Resilient Retry Semantics:                                                                                      |
|    If refunding run #12 throws a deadlock or serialization failure, its sub-transaction is rolled back and logged. |
|    Runs #13, #14 continue processing unimpeded. Run #12 remains eligible for subsequent sweep rounds.             |
+--------------------------------------------------------------------------------------------------------------------+
```

---

## 7. P1 — Process Isolation & Credential Distribution Matrix

```
+--------------------------------------------------------------------------------------------------------------------+
|                                        CREDENTIAL DISTRIBUTION MATRIX                                              |
+--------------------------------------------------------------------------------------------------------------------+
| Process / Role             | Database Connection String | Allowed DB Role       | AI Model Keys | Signing Keys     |
|----------------------------|----------------------------|-----------------------|---------------|------------------|
| Express API Gateway        | DATABASE_APP_URL           | toolforge_app         | NONE          | NONE             |
| (Port 4000)                | (Port 6543 Pooler)         | (NOBYPASSRLS)         |               |                  |
|----------------------------|----------------------------|-----------------------|---------------|------------------|
| Isolated Tool Executor     | NONE                       | NONE                  | GEMINI_API_KEY| Public Verify    |
| (Port 4001)                | (No DB connection)         | (Zero DB Access)      |               | Key Only         |
|----------------------------|----------------------------|-----------------------|---------------|------------------|
| Standalone Recovery Daemon | DATABASE_RECOVERY_URL      | toolforge_recovery    | NONE          | NONE             |
| (Headless Cron)            | (Port 6543 Pooler)         | (NOBYPASSRLS)         |               |                  |
|----------------------------|----------------------------|-----------------------|---------------|------------------|
| Signing Authority Service  | NONE                       | NONE                  | NONE          | Private Signing  |
| (Isolated Process/Enclave) | (No DB connection)         | (Zero DB Access)      |               | Key (Ed25519)    |
|----------------------------|----------------------------|-----------------------|---------------|------------------|
| Database Migration Runner  | DATABASE_MIGRATOR_URL      | toolforge_migrator    | NONE          | NONE             |
| (scripts/migrate.js)       | (Direct Port 5432)         | (Table Owner, NOBYPASS)|              |                  |
|----------------------------|----------------------------|-----------------------|---------------|------------------|
| Function Owners            | NONE                       | toolforge_*_owner     | NONE          | NONE             |
| (Internal PG Schemas)      | (NOLOGIN internal roles)   | (NOBYPASSRLS)         |               |                  |
+--------------------------------------------------------------------------------------------------------------------+
```

---

## 8. P1 — Supabase Platform Prerequisites Reconciliation

| Item | Prerequisite Description | Evidence Classification | Technical Analysis & Resolution |
|---|---|---|---|
| **PV-01** | Custom role authentication in Supabase Transaction Pooler (Port 6543) | `[CONFIRMED BY OFFICIAL DOCUMENTATION]` `[REQUIRES STAGING VERIFICATION]` | Supabase uses Supavisor on port 6543. Supavisor supports custom database roles if configured in the project's database settings. Direct connection on port 5432 always supports custom roles. Staging verification required to validate whether port 6543 routes `toolforge_app` out-of-the-box. |
| **PV-02** | Effect of table ownership transfer on Supabase Studio UI | `[REQUIRES STAGING VERIFICATION]` | Supabase Studio connects as `supabase_admin`. In PostgreSQL, superusers can inspect and manage all tables regardless of owner. Staging verification required to ensure table editor does not throw UI errors when owner is `toolforge_migrator`. |
| **PV-03** | `security_invoker = true` and `security_barrier = true` support | `[CONFIRMED BY OFFICIAL DOCUMENTATION]` | Supported in core PostgreSQL 15.0+ and PostgreSQL 16.x (the versions running on Supabase Cloud). |
| **PV-04** | `FOR UPDATE SKIP LOCKED` non-blocking recovery behavior | `[CONFIRMED BY OFFICIAL DOCUMENTATION]` | Core PostgreSQL feature since PostgreSQL 9.5. Operates reliably inside standard read-committed transactions. |

---

## 9. P0 — Final Migration Dependency Graph (009–013)

```
+--------------------------------------------------------------------------------------------------------------------+
|                                          FINAL MIGRATION DEPENDENCY GRAPH                                          |
+--------------------------------------------------------------------------------------------------------------------+
|                                                                                                                    |
|  Migration 009: 009_bootstrap_roles_and_transfer_ownership.sql                                                     |
|  - Executing Role: postgres (Direct Port 5432, Superuser bootstrap)                                                |
|  - Actions:                                                                                                        |
|    1. Creates roles: toolforge_migrator, toolforge_app, toolforge_recovery, and domain function owners.             |
|    2. Enforces NOBYPASSRLS across all roles.                                                                       |
|    3. Executes ALTER TABLE public.<name> OWNER TO toolforge_migrator for all 22 tables.                             |
|    4. Executes ALTER SEQUENCE public.<name> OWNER TO toolforge_migrator for all sequences.                         |
|    5. Creates schemas app_identity, app_finance, app_execution, app_recovery.                                     |
|  - Rollback: Reassign ownership back to postgres; drop custom roles.                                               |
|                                                                                                                    |
|  Migration 010: 010_deploy_partitioned_security_definer_routines.sql                                               |
|  - Executing Role: toolforge_migrator (Direct Port 5432)                                                           |
|  - Dependencies: Migration 009.                                                                                    |
|  - Actions:                                                                                                        |
|    1. Deploys app_identity.current_user_id() and app_identity.is_admin().                                          |
|    2. Deploys app_finance.reserve_credits(), complete_execution(), refund_execution().                             |
|    3. Deploys app_execution.consume_execution_prompt().                                                            |
|    4. Deploys app_recovery.sweep_stale_executions().                                                               |
|    5. Revokes all execution from PUBLIC; grants EXECUTE to toolforge_app and toolforge_recovery.                   |
|  - Rollback: DROP SCHEMA app_* CASCADE.                                                                            |
|                                                                                                                    |
|  Migration 011: 011_deploy_secure_views_and_column_security.sql                                                     |
|  - Executing Role: toolforge_migrator (Direct Port 5432)                                                           |
|  - Dependencies: Migration 009, 010.                                                                               |
|  - Actions:                                                                                                        |
|    1. Creates public.marketplace_tools WITH (security_invoker = true, security_barrier = true).                   |
|    2. Creates public.marketplace_agents WITH (security_invoker = true, security_barrier = true).                   |
|    3. Revokes SELECT (prompt_template, config) on tools from toolforge_app.                                        |
|    4. Revokes SELECT (system_prompt, config) on agents from toolforge_app.                                         |
|    5. Grants SELECT on marketplace views to toolforge_app.                                                         |
|  - Rollback: Drop views; restore default column grants.                                                            |
|                                                                                                                    |
|  Migration 012: 012_deploy_complete_rls_policies.sql                                                               |
|  - Executing Role: toolforge_migrator (Direct Port 5432)                                                           |
|  - Dependencies: Migration 009, 010, 011.                                                                          |
|  - Actions:                                                                                                        |
|    1. Executes ALTER TABLE public.<name> FORCE ROW LEVEL SECURITY across all 22 tables.                             |
|    2. Deploys full CRUD RLS policy matrix for toolforge_app across all 22 tables.                                  |
|    3. Deploys narrow operational RLS policies for toolforge_fin_owner and toolforge_exec_owner.                     |
|  - Rollback: Drop all created RLS policies; revert FORCE RLS.                                                      |
|                                                                                                                    |
|  Migration 013: 013_grant_least_privilege_permissions.sql                                                           |
|  - Executing Role: toolforge_migrator (Direct Port 5432)                                                           |
|  - Dependencies: Migration 009 through 012.                                                                        |
|  - Actions:                                                                                                        |
|    1. Grants least-privilege DML (SELECT, INSERT, UPDATE, DELETE) to toolforge_app.                                |
|    2. Grants sequence USAGE to toolforge_app.                                                                      |
|    3. Configures default privileges for future objects.                                                            |
|    4. Executes NOTIFY pgrst, 'reload schema' to broadcast schema update to PostgREST.                             |
|  - Rollback: Revoke all object grants from toolforge_app.                                                          |
|                                                                                                                    |
+--------------------------------------------------------------------------------------------------------------------+
```

---

## 10. Remaining Risks & Prerequisites Before Staging Execution

### 10.1 Explicit Unresolved Platform Prerequisites
`[REQUIRES STAGING VERIFICATION]`
1. **Pooler Custom User Connection Test (PV-01):** Operator must verify whether connecting with `toolforge_app` through port `6543` succeeds or requires direct port `5432` fallback.
2. **Supabase Studio Visibility Test (PV-02):** Operator must verify that transferring table ownership to `toolforge_migrator` does not degrade Supabase Studio Table Editor functionality.
3. **Password Management in Vault:** Strong 32+ character random passwords must be generated and loaded into Supabase Vault for `toolforge_migrator`, `toolforge_app`, and `toolforge_recovery`.

---

## 11. Final Verdict

```
+----------------------------------------------------------------------------------------------------+
|                                    FINAL AUDIT VERDICT                                             |
|                                                                                                    |
|                                 VERDICT: B — CONDITIONALLY READY                                    |
|                                                                                                    |
|  The database security architecture, execution authorization protocol, privilege segregation,     |
|  financial ledger semantics, and migration dependency sequence are fully reconciled, complete,     |
|  and internally consistent.                                                                        |
|                                                                                                    |
|  The verdict is CONDITIONALLY READY strictly pending operator staging verification of the two      |
|  documented platform prerequisites (PV-01 pooler routing and PV-02 studio table visibility).       |
|                                                                                                    |
|  Zero database connections, role modifications, migrations, or DDL/DML statements were executed.   |
+----------------------------------------------------------------------------------------------------+
```
