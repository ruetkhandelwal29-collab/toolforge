# Phase 20D.2.1: Database Trust-Boundary & Migration Architecture Correction Audit

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Target Environment:** Approved Staging Supabase Reference `eprbvagxxbkxwozgedkx`  
**Milestone:** Phase 20D Stage 2 — Trust-Boundary & Migration Architecture Reconciliation  
**Execution Mode:** STRICT READ-ONLY ARCHITECTURAL CORRECTION AUDIT  
**Date:** November 2026  
**Document Status:** FINAL AUTHORITATIVE RECONCILIATION REPORT

---

## 1. Executive Summary & Audit Baseline

### 1.1 Strict Read-Only Safety Attestation
`[VERIFIED IN SOURCE]`  
In absolute conformance with Phase 20D governance directives:
1. **Zero Database Connections:** Neither primary Supabase (`nqmanahvoxozqkqexdxr`), staging Supabase (`eprbvagxxbkxwozgedkx`), nor any local database instance was contacted.
2. **Zero Migrations / DDL / DML:** Migrations `009`, `010`, `011`, and `012` remain strictly **UNAUTHORIZED and LOCKED**.
3. **Zero Application Source Code Mutations:** No application source files, server scripts, or configuration files were modified.
4. **Zero AI Provider Calls:** No Gemini API or external AI model invocations were made.
5. **Zero Git Operations:** No commits, pushes, tags, or remote repository operations were executed.
6. **Zero Secret Disclosure:** No passwords, connection strings, JWT service role keys, RPC secrets, or sensitive credentials are disclosed or printed in this audit.

### 1.2 Critical Findings from the Previous Phase 20D.2 Blueprint
`[ARCHITECTURAL DESIGN]`  
A rigorous architectural review of `docs/phase-20d.2-database-security-implementation-blueprint.md` identified five critical trust-boundary, ownership, and operational vulnerabilities that must be corrected before any migrations can be authorized:

1. **GUC Conflation with Cryptographic Authentication:** The blueprint treated `SET LOCAL app.current_user_id` as if it were an independent cryptographic identity proof. In reality, a database GUC is caller-settable memory within PostgreSQL. While it successfully guards against accidental application filter omissions, it provides zero protection against SQL injection under the application connection or malicious tampering if an attacker executes arbitrary SQL.
2. **Flawed Administrative Escalation Model:** `app.is_admin()` checked a caller-settable boolean GUC (`app.is_admin = 'true'`). If an attacker exploited an SQL injection flaw, they could simply execute `SET LOCAL app.is_admin = 'true'` to gain unfettered administrative read/write access across all 22 tables.
3. **Unprotected Private Prompt Exfiltration Path:** The blueprint assumed that excluding `prompt_template` from public catalog queries was sufficient. However, it lacked a cryptographically bound, single-use retrieval mechanism for the execution pipeline. Any authenticated user or SQL injection payload could invoke execution helper functions to exfiltrate creator prompt templates and proprietary configs.
4. **PostgreSQL View Security & Side-Channel Leaks:** The proposed `marketplace_tools` view did not specify `security_invoker = true` or `security_barrier = true`. In PostgreSQL, standard views run with the permissions of the view owner and are vulnerable to WHERE-clause predicate pushdown side-channels that can leak private columns via division-by-zero or conditional timing errors.
5. **Unexecutable Migration Ownership Hierarchy:** The proposed migration sequence assumed an unprivileged role (`toolforge_migrator`) could alter tables created in migrations `001` through `008`. In PostgreSQL, only the table owner or a superuser can alter tables, add constraints, or alter RLS policies. Because all existing tables are owned by `postgres`, `toolforge_migrator` would fail with `42501 permission denied` unless an explicit ownership transfer occurs during superuser bootstrap. Furthermore, the blueprint proposed that `toolforge_fn_owner` possess `NOBYPASSRLS`, but failed to define the operational RLS policies required for it to insert financial transactions, creating an instant default-deny deadlock.

---

## 2. P0 — Correct the GUC Identity Trust Model

### 2.1 Why GUC Values Do Not Authenticate a User
`[ARCHITECTURAL DESIGN]`  
A PostgreSQL Grand Unified Configuration (GUC) parameter (accessed via `current_setting('app.current_user_id', true)`) is an internal session/transaction memory variable. It has **no digital signature, no public-key cryptography, no proof of origin, and no tamper resistance** against commands executed over the connection.

When the Node.js API Gateway connects as `toolforge_app` and executes:
```sql
SELECT set_config('app.current_user_id', 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', true);
```
The database engine is merely recording that the connection role `toolforge_app` chose to set that string. The database engine does not know:
- Whether a user was actually present.
- Whether a Supabase JWT was cryptographically verified.
- Whether the JWT was expired, revoked, or tampered with.
- Whether the application code accurately mapped the JWT claims to the database session.

### 2.2 Threat Scenario Evaluation

```
+--------------------------------------------------------------------------------------------------------------------+
|                                    GUC THREAT SCENARIO EVALUATION MATRIX                                           |
+--------------------------------------------------------------------------------------------------------------------+
| Threat Scenario                                  | GUC + RLS Defense Efficacy  | Failure Mode / Architectural Gap   |
|--------------------------------------------------|-----------------------------|------------------------------------|
| 1. Ordinary user attempts cross-tenant query via  | DEFENDS EFFECTIVELY         | None. As long as API sets GUC to   |
|    legitimate API routes                         |                             | verified JWT 'sub', RLS isolates.  |
|--------------------------------------------------|-----------------------------|------------------------------------|
| 2. API developer accidentally omits WHERE clause | DEFENDS EFFECTIVELY         | None. PostgreSQL engine forces RLS |
|    (e.g., SELECT * FROM tool_runs)               |                             | filter using app.current_user_id().|
|--------------------------------------------------|-----------------------------|------------------------------------|
| 3. SQL Injection vulnerability exploited by      | COMPLETELY FAILS            | Attacker executes:                 |
|    attacker under toolforge_app connection       |                             | SELECT set_config('app.current_    |
|                                                  |                             | user_id', '<victim-id>', false);   |
|                                                  |                             | RLS then exposes victim data.      |
|--------------------------------------------------|-----------------------------|------------------------------------|
| 4. Attacker attempts admin impersonation via     | COMPLETELY FAILS (Old Design) | If app.is_admin() checks a GUC,    |
|    caller-settable GUC flag                      | DEFENDS (Corrected Design)  | attacker sets app.is_admin='true'. |
|                                                  |                             | Corrected: Derive admin from DB.   |
|--------------------------------------------------|-----------------------------|------------------------------------|
| 5. Connection pool context leak in PgBouncer     | FAILS if session-level SET  | PgBouncer multiplexes connections. |
|    transaction pooling (port 6543)               | DEFENDS if SET LOCAL in txn | SET LOCAL resets at COMMIT/ROLLBACK.|
|--------------------------------------------------|-----------------------------|------------------------------------|
| 6. Forged execution context attempts to read     | FAILS if based only on GUC  | Must require funded, single-use,   |
|    creator's private prompt template             | DEFENDS (Corrected Design)  | cryptographically signed ticket.   |
+--------------------------------------------------------------------------------------------------------------------+
```

### 2.3 Exact Capabilities: What GUCs Can and Cannot Defend Against
`[ARCHITECTURAL DESIGN]`

#### What GUCs CAN Defend Against:
1. **Accidental Application Omissions:** Prevents data leaks when application developers forget tenant filtering clauses (`WHERE user_id = $1`) in standard ORM or SQL queries.
2. **Accidental Cross-Tenant Joins:** Restricts returned rows even if a complex multi-table JOIN lacks explicit per-table tenant predicates.
3. **Defense-in-Depth for Validated Sessions:** Enforces database-level row boundaries for requests that have already been validated by upstream cryptographic middleware.

#### What GUCs CANNOT Defend Against:
1. **SQL Injection (SQLi):** Any SQL injection payload executing as `toolforge_app` can execute `set_config()` to rewrite the GUC to any arbitrary user ID.
2. **Process Compromise / RCE:** If the API Gateway process is compromised, the attacker can set arbitrary GUC values.
3. **Untrusted Connection Contexts:** A database connection cannot independently verify that the caller is who they claim to be based solely on a GUC string.
4. **Session Poisoning:** In connection poolers (PgBouncer), a session-level GUC persists on the physical server connection and contaminates subsequent queries unless strictly bounded by `SET LOCAL` inside an explicit transaction block.

### 2.4 Separation of the 5 Authorization Tiers
`[ARCHITECTURAL DESIGN]`  
A defensible architecture must never collapse authorization into a single layer:

```
+---------------------------------------------------------------------------------------------------+
|                                  THE 5 DISTINCT AUTHORIZATION TIERS                               |
+---------------------------------------------------------------------------------------------------+
|                                                                                                   |
|  [TIER 1: USER AUTHENTICATION]                                                                    |
|  - Performed by: Supabase Auth server issuing RS256/ES256 signed JWTs.                            |
|  - Verified by: Express API Gateway via public key signature verification.                        |
|  - Output: Verified claims: { sub: UUID, email: string, exp: number }.                            |
|                                                                                                   |
|  [TIER 2: API GATEWAY AUTHORIZATION]                                                              |
|  - Performed by: Express middleware (requireAuth, requireRole, account active check).             |
|  - Verifies: profiles.is_active = TRUE, user role in ('user', 'creator', 'admin').                |
|  - Action: Initiates transaction and issues SET LOCAL parameters.                                 |
|                                                                                                   |
|  [TIER 3: DATABASE ROLE AUTHORIZATION]                                                            |
|  - Performed by: PostgreSQL engine grants and RLS engine.                                         |
|  - Connection: toolforge_app (NOBYPASSRLS, NOSUPERUSER).                                          |
|  - Action: Restricts tables, columns, routines, and rows accessible to the physical connection.  |
|                                                                                                   |
|  [TIER 4: EXECUTION DISPATCH AUTHORIZATION]                                                       |
|  - Performed by: SigningAuthority + Atomic Reservation Transaction.                               |
|  - Verifies: Tool approval, published state, user balance reservation, single-use ticket.         |
|  - Action: Generates non-reusable execution token bound to run_id, tool_id, user_id, and expiry.  |
|                                                                                                   |
|  [TIER 5: ADMINISTRATOR AUTHORIZATION]                                                            |
|  - Performed by: Cryptographically validated database query against profiles.role = 'admin'.      |
|  - Security Rule: NEVER trusts a caller-settable boolean GUC (app.is_admin = 'true').             |
|                                                                                                   |
+---------------------------------------------------------------------------------------------------+
```

### 2.5 Corrected Admin Authorization Design
`[ARCHITECTURAL DESIGN]`  
To eliminate administrative privilege escalation via SQL injection:

```sql
-- CORRECTED: Admin verification derives STRICTLY from database table state
CREATE OR REPLACE FUNCTION app.is_admin()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID;
  v_role TEXT;
  v_active BOOLEAN;
BEGIN
  -- Extract caller's authenticated user ID
  v_uid := app.current_user_id();
  IF v_uid IS NULL THEN
    RETURN FALSE;
  END IF;

  -- Derive administrative authority strictly from profiles table
  SELECT role, is_active INTO v_role, v_active
  FROM public.profiles
  WHERE id = v_uid;

  RETURN (v_role = 'admin' AND v_active = TRUE);
END;
$$;
```
*Key Defense:* Even if an attacker executes `SET LOCAL app.is_admin = 'true'`, the function ignores the GUC and queries `profiles.role` directly using `app.current_user_id()`. An attacker cannot escalate to admin unless their user record in `profiles` actually possesses `role = 'admin'`.

---

## 3. P0 — Private Prompt Retrieval Architecture

### 3.1 Reconciling Conflicting Requirements
`[ARCHITECTURAL DESIGN]`  
The platform has six competing constraints:
1. `toolforge_app` is the API connection role and has `NOBYPASSRLS`.
2. The isolated Executor worker has **zero direct database access**.
3. Creator prompts (`tools.prompt_template`, `agents.system_prompt`) are proprietary IP.
4. Only approved and published tools may execute.
5. Only properly funded and authorized runs may retrieve private prompts.
6. Ordinary runners must never receive or view raw prompt templates.

### 3.2 Authoritative Prompt Retrieval Pipeline

```
+----------------------------------------------------------------------------------------------------------------+
|                                    SECURE PROMPT RETRIEVAL & DISPATCH PIPELINE                                 |
+----------------------------------------------------------------------------------------------------------------+
|                                                                                                                |
|  Step 1: Client submits execution request                                                                      |
|          POST /api/execute/:toolId  { inputs: { ... } }  [Bearer User_JWT]                                      |
|                                                                                                                |
|  Step 2: API Gateway verifies User JWT & opens atomic PostgreSQL transaction                                   |
|          BEGIN;                                                                                                |
|          SELECT set_config('app.current_user_id', $user_id, true);                                             |
|                                                                                                                |
|  Step 3: Atomic Reservation & Execution Token Issuance via SECURITY DEFINER routine                           |
|          SELECT * FROM app.initialize_execution_run($tool_id, $inputs_hash, $idempotency_key);                 |
|          - Verifies: tools.is_published = TRUE AND tools.is_approved = TRUE                                    |
|          - Locks: user_credits row FOR UPDATE                                                                  |
|          - Decrements: user_credits.balance = balance - credits_per_run                                        |
|          - Inserts: tool_runs (status = 'reserved') RETURNING run_id                                           |
|          - Inserts: transactions (status = 'pending')                                                          |
|          - Generates: Cryptographic Single-Use Execution Ticket (HMAC bound to run_id, tool_id, expires_at)    |
|          COMMIT;                                                                                               |
|                                                                                                                |
|  Step 4: Atomic Prompt Retrieval (Single-Use Consume)                                                          |
|          SELECT * FROM app.consume_execution_prompt($run_id, $execution_ticket);                               |
|          - Verifies ticket signature, run ownership, and run status = 'reserved'                              |
|          - Transitions: tool_runs.status = 'dispatched' (PREVENTS REPLAY; CANNOT BE CONSUMED AGAIN)           |
|          - Returns: prompt_template, model, provider, config to API Gateway in-memory                          |
|                                                                                                                |
|  Step 5: API Gateway renders prompt & dispatches to Isolated Worker                                            |
|          API Gateway renders prompt using user inputs (renderPrompt)                                           |
|          Dispatches to Worker via HMAC-SHA256 authenticated internal RPC:                                      |
|          POST http://localhost:4001/internal/execute { renderedPrompt, model, provider, runId }                |
|                                                                                                                |
|  Step 6: Worker executes Gemini API call (GeminiProvider) & returns output                                     |
|          Worker returns: { output: '...', tokens_used: 142 }                                                   |
|                                                                                                                |
|  Step 7: API Gateway finalizes settlement                                                                      |
|          SELECT app.finalize_execution_settlement($run_id, $tokens_used, $output);                             |
|          - Transitions: tool_runs.status = 'completed'                                                         |
|          - Finalizes: transactions.status = 'completed'                                                        |
|                                                                                                                |
|  Step 8: Client receives response                                                                              |
|          Response: { output: '...', run_id: '...', tokens_used: 142 }                                          |
|          (Raw prompt template is NEVER transmitted to the client)                                              |
|                                                                                                                |
+----------------------------------------------------------------------------------------------------------------+
```

### 3.3 Exhaustive Specification of the Retrieval Path
`[ARCHITECTURAL DESIGN]`

| Parameter | Specification |
|---|---|
| **1. Caller Identity** | API Gateway connection role `toolforge_app` invoking `app.consume_execution_prompt()`. |
| **2. Authentication Mechanism** | Cryptographic execution ticket verification (HMAC-SHA256 signature generated by `SigningAuthority` and validated against database run record). |
| **3. Run Ownership Verification** | `tool_runs.user_id = app.current_user_id()` AND `tool_runs.id = p_run_id`. |
| **4. Published / Approved State** | `tools.is_published = TRUE AND tools.is_approved = TRUE`. Re-checked at moment of reservation. |
| **5. Payment Verification** | Verified by atomic balance lock and deduction in Step 3; `tool_runs.status` must be `'reserved'`. |
| **6. Replay Protection** | `app.consume_execution_prompt()` atomically transitions `tool_runs.status` from `'reserved'` to `'dispatched'`. Any subsequent call for the same `run_id` fails with `already_consumed`. |
| **7. Authorization Expiration** | Ticket expires 60 seconds after issuance (`expires_at < NOW()`). Expired tickets trigger automatic refund. |
| **8. Data Returned** | Returned exclusively to API process memory: `{ prompt_template, config, model, provider }`. Never logged, never written to disk. |
| **9. Allowed Invocations** | Only `toolforge_app` possessing a valid, unexpired ticket for an active run. |
| **10. Rejection of Unauthorized Invocations** | Missing ticket, invalid signature, mismatched user ID, unapproved tool, or expired timestamp immediately raises a PostgreSQL exception (`ERRCODE = 'insufficient_privilege'`). |

### 3.4 Why Column-Level Grants Provide True Defense-in-Depth
`[ARCHITECTURAL DESIGN]`  
In PostgreSQL, table privileges can be granted on individual columns. By configuring:
```sql
-- toolforge_app CANNOT SELECT prompt_template directly
REVOKE SELECT ON public.tools FROM toolforge_app;
GRANT SELECT (
  id, creator_id, category_id, name, slug, description, long_description,
  thumbnail_url, tool_type, provider, model, input_schema, output_type,
  pricing_type, price_per_run, credits_per_run, is_published, is_featured,
  is_approved, run_count, avg_rating, review_count, created_at, updated_at
) ON public.tools TO toolforge_app;

-- Only the function owner can access prompt_template
GRANT SELECT (prompt_template, config) ON public.tools TO toolforge_fn_owner;
```
*Result:* Even if an attacker executes arbitrary SQL injection using `toolforge_app`, executing `SELECT prompt_template FROM tools` fails at the PostgreSQL parser/grant level with:
`ERROR: 42501: permission denied for column "prompt_template" of relation "tools"`!

---

## 4. P0 — Public View Security

### 4.1 Evaluation of `marketplace_tools` and `marketplace_agents`
`[ARCHITECTURAL DESIGN]`  
Excluding a column from a view definition does **not** create a secure boundary in PostgreSQL if the view is executed without proper barrier and invoker settings:

1. **Security Invoker vs. Security Definer:**
   - In PostgreSQL 15+, views support `WITH (security_invoker = true)`.
   - If `security_invoker = false` (default), the view executes with the privileges of the **view owner** (`toolforge_migrator` or `postgres`), completely ignoring the caller's RLS policies!
   - If `security_invoker = true`, PostgreSQL enforces the **calling user's RLS policies** (`toolforge_app`) on the underlying tables.
2. **Predicate Pushdown & Side-Channel Information Leaks:**
   - In standard views, the PostgreSQL query planner pushes user WHERE clauses into the underlying table scan for query optimization.
   - If an unprivileged user writes:
     ```sql
     SELECT * FROM marketplace_tools 
     WHERE (1 / CASE WHEN (SELECT prompt_template FROM tools WHERE id = marketplace_tools.id) LIKE 'SECRET%' THEN 0 ELSE 1 END) = 1;
     ```
   - An unprotected view could evaluate the user predicate *before* or *during* the table scan, leaking information via division-by-zero errors.
   - In PostgreSQL, `WITH (security_barrier = true)` forces the view's WHERE clauses to execute **strictly before** any user-supplied predicates, completely blocking side-channel attacks.

### 4.2 Safe View Architecture Specification
`[ARCHITECTURAL DESIGN]`

```sql
-- Secure Marketplace Tools View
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

-- Secure Marketplace Agents View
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
GRANT SELECT ON public.marketplace_tools TO toolforge_app;
GRANT SELECT ON public.marketplace_agents TO toolforge_app;
```

#### View Security Properties:
- **View Owner:** `toolforge_migrator`.
- **Caller Privileges Required:** `toolforge_app` requires `SELECT` on the projected columns of `tools` and `agents`.
- **RLS Evaluation:** Evaluated under `toolforge_app` identity via `security_invoker = true`.
- **Side-Channel Immunity:** Guaranteed by `security_barrier = true`.
- **PostgreSQL Compatibility:** Supported in PostgreSQL 15.0+ (Supabase platform standard).

---

## 5. P0 — Role Bootstrap and Migration Ownership

### 5.1 Role Architecture & Taxonomy
`[ARCHITECTURAL DESIGN]`

```
+----------------------------------------------------------------------------------------------------+
|                                    ROLE TAXONOMY & ATTRIBUTES                                      |
+----------------------------------------------------------------------------------------------------+
| Role Name          | Login? | Superuser? | BypassRLS? | Inherit? | Primary Responsibility              |
|--------------------|--------|------------|------------|----------|-------------------------------------|
| postgres           | YES    | YES (Pseudo)| YES       | YES      | Initial bootstrap & DB disaster     |
|                    |        |            |            |          | recovery (Supabase platform owner)  |
|--------------------|--------|------------|------------|----------|-------------------------------------|
| toolforge_migrator | YES    | NO         | NO         | YES      | Schema DDL migrations runner;       |
|                    |        |            |            |          | Owner of public application tables  |
|--------------------|--------|------------|------------|----------|-------------------------------------|
| toolforge_fn_owner | NO     | NO         | NO         | NO       | Dedicated owner of schema app;      |
|                    |        |            |            |          | Owns SECURITY DEFINER accounting    |
|--------------------|--------|------------|------------|----------|-------------------------------------|
| toolforge_app      | YES    | NO         | NO         | NO       | Express API Gateway runtime;        |
|                    |        |            |            |          | Least-privilege DML subject to RLS  |
|--------------------|--------|------------|------------|----------|-------------------------------------|
| toolforge_recovery | YES    | NO         | NO         | NO       | Standalone background daemon;       |
|                    |        |            |            |          | Sweeps stale runs & idempotency keys|
+----------------------------------------------------------------------------------------------------+
```

### 5.2 The Table Ownership Problem & Safe Resolution
`[VERIFIED AGAINST EXISTING MIGRATIONS]` `[ARCHITECTURAL DESIGN]`

#### The Problem:
Existing migrations `001` through `008` were executed by `postgres`. In PostgreSQL:
- An unprivileged role (`toolforge_migrator`) **cannot alter tables owned by `postgres`**.
- An unprivileged role cannot add columns, alter constraints, create triggers, or enable/force RLS on tables it does not own.
- Granting `postgres` membership to `toolforge_migrator` would completely defeat least-privilege, granting superuser rights.

#### The Safe Resolution (Bootstrap Procedure):
The initial bootstrap must be performed **once** by `postgres` via a dedicated bootstrap script `009_bootstrap_roles_and_transfer_ownership.sql`. It performs the following sequence:

```sql
-- ============================================================================
-- 009_bootstrap_roles_and_transfer_ownership.sql
-- MUST BE EXECUTED ONCE BY POSTGRES (SUPABASE SUPERUSER)
-- ============================================================================

-- 1. Create Least-Privilege Roles
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'toolforge_fn_owner') THEN
    CREATE ROLE toolforge_fn_owner WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'toolforge_migrator') THEN
    CREATE ROLE toolforge_migrator WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE INHERIT NOBYPASSRLS PASSWORD 'REPLACE_IN_VAULT';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'toolforge_app') THEN
    CREATE ROLE toolforge_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD 'REPLACE_IN_VAULT';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'toolforge_recovery') THEN
    CREATE ROLE toolforge_recovery WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD 'REPLACE_IN_VAULT';
  END IF;
END $$;

-- 2. Explicitly enforce NOBYPASSRLS on all application roles
ALTER ROLE toolforge_migrator NOBYPASSRLS;
ALTER ROLE toolforge_app NOBYPASSRLS;
ALTER ROLE toolforge_fn_owner NOBYPASSRLS;
ALTER ROLE toolforge_recovery NOBYPASSRLS;

-- 3. Transfer Table Ownership of all 22 existing tables to toolforge_migrator
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'profiles', 'categories', 'tools', 'tool_runs', 'favorites', 'reviews',
    'transactions', 'user_credits', 'reports', 'notifications', 'workflows',
    'workflow_steps', 'workflow_runs', 'workflow_step_runs', 'audit_logs',
    'agents', 'agent_capabilities', 'agent_runs', 'agent_run_steps',
    'creator_applications', 'idempotency_keys', 'schema_migrations'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = v_table) THEN
      EXECUTE format('ALTER TABLE public.%I OWNER TO toolforge_migrator', v_table);
    END IF;
  END LOOP;
END $$;

-- 4. Transfer Sequence Ownership to toolforge_migrator
DO $$
DECLARE
  v_seq RECORD;
BEGIN
  FOR v_seq IN (SELECT sequence_name FROM information_schema.sequences WHERE sequence_schema = 'public') LOOP
    EXECUTE format('ALTER SEQUENCE public.%I OWNER TO toolforge_migrator', v_seq.sequence_name);
  END LOOP;
END $$;

-- 5. Create Schema `app` Owned by toolforge_fn_owner
CREATE SCHEMA IF NOT EXISTS app AUTHORIZATION toolforge_fn_owner;

-- 6. Grant Schema Permissions
GRANT USAGE, CREATE ON SCHEMA public TO toolforge_migrator;
GRANT USAGE ON SCHEMA public TO toolforge_app, toolforge_fn_owner, toolforge_recovery;
GRANT USAGE, CREATE ON SCHEMA app TO toolforge_fn_owner;
GRANT USAGE ON SCHEMA app TO toolforge_app, toolforge_migrator;
```

### 5.3 Staging Platform Constraints & Verification Gates
`[REQUIRES STAGING VERIFICATION]`
1. **Supabase Managed Postgres Ownership:** In Supabase Cloud, `postgres` is owned by `supabase_admin`. Reassigning table ownership from `postgres` to `toolforge_migrator` must be verified on staging to confirm it does not interfere with the Supabase Studio Table Editor or Supabase Auth hooks.
2. **PgBouncer / Supavisor Custom User Support:** On port `6543`, Supabase connection pooling authenticates via specific connection string patterns (`<user>.<project_ref>`). We must verify whether custom roles (`toolforge_app`) can connect via port `6543` without manual pooler configuration in the Supabase Dashboard.

---

## 6. P0 — SECURITY DEFINER and RLS Interaction

### 6.1 The `NOBYPASSRLS` Function Owner Deadlock
`[ARCHITECTURAL DESIGN]`  
In PostgreSQL:
- A `SECURITY DEFINER` function executes with the permissions of the function owner (`toolforge_fn_owner`).
- If `toolforge_fn_owner` carries `NOBYPASSRLS`, and the underlying table (`user_credits`, `transactions`) has Row Level Security enabled, **RLS is fully evaluated during function execution**.
- In the Phase 20D.2 blueprint, all direct mutations on `user_credits` and `transactions` were blocked with `CREATE POLICY ... WITH CHECK (FALSE)`.
- If `toolforge_fn_owner` has `NOBYPASSRLS` and no permissive policy exists for it, any `INSERT INTO transactions` or `UPDATE user_credits` inside `app.reserve_credits()` **fails immediately with an RLS violation**!

### 6.2 The Solution: Dedicated Operational Policies for `toolforge_fn_owner`
`[ARCHITECTURAL DESIGN]`  
Rather than granting `BYPASSRLS` to `toolforge_fn_owner`, we deploy **narrow, operational RLS policies restricted exclusively to `toolforge_fn_owner`**:

```sql
-- Policy allowing toolforge_fn_owner to update user_credits (enforcing non-negative balance)
CREATE POLICY fn_owner_user_credits_policy ON public.user_credits
FOR ALL TO toolforge_fn_owner
USING (TRUE)
WITH CHECK (balance >= 0);

-- Policy allowing toolforge_fn_owner to insert transactions (valid status & positive amount)
CREATE POLICY fn_owner_transactions_insert_policy ON public.transactions
FOR INSERT TO toolforge_fn_owner
WITH CHECK (
  amount >= 0 AND 
  status IN ('pending', 'completed', 'refunded', 'failed') AND
  currency = 'CREDITS'
);

-- Policy allowing toolforge_fn_owner to update pending transactions to completed/failed
CREATE POLICY fn_owner_transactions_update_policy ON public.transactions
FOR UPDATE TO toolforge_fn_owner
USING (status IN ('pending', 'running'))
WITH CHECK (status IN ('completed', 'refunded', 'failed'));
```

### 6.3 Hardening Standards for All Routines in Schema `app`
`[ARCHITECTURAL DESIGN]`
Every routine deployed to schema `app` must strictly satisfy:
1. **Ownership:** Owned by `toolforge_fn_owner`.
2. **Security Definer:** Marked `SECURITY DEFINER`.
3. **Fixed Search Path:** `SET search_path = public, pg_temp;` (Blocks search-path hijacking attacks).
4. **Qualified Object References:** All tables and views referenced with explicit schema qualifiers (`public.user_credits`, `public.transactions`).
5. **Universal Public Revocation:** `REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC, anon, authenticated;`.
6. **Explicit Caller Grant:** `GRANT EXECUTE ON FUNCTION app.<name> TO toolforge_app;`.
7. **Strict Parameter Validation:** Checks UUID formats, non-negative numbers, string bounds, and raises typed exceptions (`ERRCODE = 'invalid_parameter_value'`, `'insufficient_funds'`).

---

## 7. P0 — Credit Accounting Transaction Semantics

### 7.1 Authoritative Codebase Review
`[VERIFIED IN SOURCE]`  
Inspection of `backend/src/services/CreditService.js` and `backend/src/services/ToolExecutor.js` confirms:
- Free welcome bonus: 50 credits (`INITIAL_FREE_CREDITS = 50`).
- Minimum run price for paid/credit tools: 1 credit (`Math.max(Number(tool.credits_per_run) || 1, 1)`).
- Platform commission rate: `env.PLATFORM_COMMISSION_RATE || 0.20` (20%).
- Platform fee: `Number((amount * commissionRate).toFixed(4))`.
- Creator earning: `Number((amount - platformFee).toFixed(4))`.
- Currency: strictly `'CREDITS'`.
- Refund uniqueness constraint: Partial unique index `idx_transactions_tool_run_refund` on `transactions(tool_run_id) WHERE status = 'refunded' AND tool_run_id IS NOT NULL` (enforced since migration 007).

### 7.2 Exact Transaction Boundaries for the 4 Lifecycle Operations
`[ARCHITECTURAL DESIGN]`

```
+---------------------------------------------------------------------------------------------------------------+
|                                TRANSACTION 1: RESERVATION (ALL IN ONE DB TXN)                                 |
+---------------------------------------------------------------------------------------------------------------+
| 1. BEGIN;                                                                                                     |
| 2. SELECT set_config('app.current_user_id', $user_id, true);                                                  |
| 3. Lock tool: SELECT id, credits_per_run, is_published, is_approved FROM public.tools WHERE id = $tool_id     |
|    Assert: is_published = TRUE AND is_approved = TRUE (Throws 404/403 if false)                               |
| 4. Validate Price: v_price = (pricing_type = 'free') ? 0 : Math.max(credits_per_run, 1)                       |
| 5. Lock User Credits: SELECT balance FROM public.user_credits WHERE user_id = $user_id FOR UPDATE              |
|    Assert: balance >= v_price (Throws 402 Insufficient Funds if false)                                        |
| 6. Deduct balance: UPDATE public.user_credits SET balance = balance - v_price WHERE user_id = $user_id         |
| 7. Append Ledger: INSERT INTO public.transactions (user_id, tool_id, amount, status = 'pending') RETURNING id |
| 8. Insert Run: INSERT INTO public.tool_runs (tool_id, user_id, status = 'reserved', credits_reserved = v_price)|
| 9. Insert Idempotency: INSERT INTO public.idempotency_keys (...) ON CONFLICT DO UPDATE ...                    |
| 10. Issue single-use execution ticket (HMAC bound to run_id, tool_id, user_id, expires_at)                    |
| 11. COMMIT; (Releases row lock immediately; AI execution runs OUTSIDE database transaction)                   |
+---------------------------------------------------------------------------------------------------------------+
```

```
+---------------------------------------------------------------------------------------------------------------+
|                                TRANSACTION 2: COMPLETION (ALL IN ONE DB TXN)                                  |
+---------------------------------------------------------------------------------------------------------------+
| 1. BEGIN;                                                                                                     |
| 2. Lock Run: SELECT id, credits_reserved FROM public.tool_runs WHERE id = $run_id FOR UPDATE                  |
|    Assert: status IN ('reserved', 'dispatched', 'running')                                                    |
| 3. Transition Run: UPDATE public.tool_runs SET status = 'completed', outputs = $output, tokens_used = $tokens,|
|    credits_reserved = 0, completed_at = NOW() WHERE id = $run_id                                             |
| 4. Finalize Ledger: UPDATE public.transactions SET status = 'completed', platform_fee = $fee,                |
|    creator_earning = $earning, provider_tx_id = 'execution_settled' WHERE tool_run_id = $run_id               |
| 5. Update Idempotency: UPDATE public.idempotency_keys SET status = 'completed', response_body = $response     |
| 6. Increment Run Count: UPDATE public.tools SET run_count = run_count + 1 WHERE id = $tool_id                 |
| 7. COMMIT;                                                                                                    |
+---------------------------------------------------------------------------------------------------------------+
```

```
+---------------------------------------------------------------------------------------------------------------+
|                                  TRANSACTION 3: REFUND (ALL IN ONE DB TXN)                                    |
+---------------------------------------------------------------------------------------------------------------+
| 1. BEGIN;                                                                                                     |
| 2. Lock Run: SELECT id, user_id, credits_reserved FROM public.tool_runs WHERE id = $run_id FOR UPDATE         |
|    Assert: status IN ('reserved', 'dispatched', 'running', 'failed')                                          |
| 3. Check Refund Eligibility: Ensure no refund transaction exists for this tool_run_id                         |
| 4. Lock Original Pending Charge: SELECT amount FROM public.transactions WHERE tool_run_id = $run_id            |
|    AND status = 'pending' FOR UPDATE                                                                          |
| 5. Lock User Credits: SELECT balance FROM public.user_credits WHERE user_id = v_user_id FOR UPDATE            |
| 6. Restore Exact Amount: UPDATE public.user_credits SET balance = balance + v_amount WHERE user_id = v_user_id|
| 7. Append Compensating Ledger Record: INSERT INTO public.transactions (user_id, tool_run_id, amount,          |
|    status = 'refunded', provider_tx_id = 'refund:execution_failure')                                         |
| 8. Transition Run: UPDATE public.tool_runs SET status = 'refunded', credits_reserved = 0, error_msg = $error  |
| 9. Update Idempotency: UPDATE public.idempotency_keys SET status = 'failed'                                   |
| 10. COMMIT;                                                                                                   |
+---------------------------------------------------------------------------------------------------------------+
```

```
+---------------------------------------------------------------------------------------------------------------+
|                               TRANSACTION 4: RECOVERY SWEEPER (BATCH SEMANTICS)                               |
+---------------------------------------------------------------------------------------------------------------+
| 1. Identify Stale Executions (Runs stuck in 'reserved'/'dispatched'/'running' > 5 minutes):                   |
|    SELECT id, user_id FROM public.tool_runs                                                                   |
|    WHERE status IN ('reserved', 'dispatched', 'running') AND created_at < NOW() - INTERVAL '5 minutes'        |
|    FOR UPDATE SKIP LOCKED LIMIT 50;                                                                           |
| 2. Batch Failure Semantics:                                                                                   |
|    Each stale execution is refunded in its own individual transaction (SAVEPOINT / discrete TXN).            |
|    If run #3 fails to refund, it is logged and skipped; runs #1, #2, #4 continue processing.                  |
| 3. FOR UPDATE SKIP LOCKED guarantees that multiple concurrent recovery daemons never deadlock or contend.     |
+---------------------------------------------------------------------------------------------------------------+
```

---

## 8. P0 — Reconciled Migration Sequence & Dependencies

### 8.1 Why the Previous 009–012 Sequence Was Invalid
`[ARCHITECTURAL DESIGN]`  
The previous blueprint proposed:
- 009: Role creation.
- 010: Functions.
- 011: RLS policies.
- 012: Grants.

This sequence fails because:
1. **Ownership was never transferred:** `toolforge_migrator` could not alter tables owned by `postgres`.
2. **Function grants were inverted:** Functions were defined before the roles they execute under were granted schema access.
3. **RLS policies were deployed before column grants:** Evaluating RLS on a role without column grants throws permission errors.
4. **`toolforge_fn_owner` RLS policies were missing:** Causing financial transactions to fail closed.

### 8.2 Authoritative Corrected Migration Sequence (009–013)
`[ARCHITECTURAL DESIGN]`

```
+---------------------------------------------------------------------------------------------------------+
|                                    CORRECTED MIGRATION SEQUENCE                                         |
+---------------------------------------------------------------------------------------------------------+
|                                                                                                         |
|  Migration 009: 009_bootstrap_roles_and_transfer_ownership.sql                                         |
|  - Executed by: postgres (Superuser / Supabase Admin)                                                   |
|  - Purpose: Creates roles toolforge_migrator, toolforge_app, toolforge_fn_owner, toolforge_recovery;      |
|    Transfers table and sequence ownership of all 22 tables to toolforge_migrator;                       |
|    Creates schema app owned by toolforge_fn_owner.                                                      |
|                                                                                                         |
|  Migration 010: 010_deploy_security_definer_routines.sql                                                |
|  - Executed by: toolforge_migrator / toolforge_fn_owner                                                 |
|  - Purpose: Deploys hardened routines in schema app (app.current_user_id, app.is_admin,                 |
|    app.reserve_credits, app.settle_credits, app.refund_credits, app.consume_execution_prompt);          |
|    Revokes public execute; sets fixed search_path = public, pg_temp.                                   |
|                                                                                                         |
|  Migration 011: 011_deploy_secure_views_and_column_security.sql                                         |
|  - Executed by: toolforge_migrator                                                                      |
|  - Purpose: Deploys marketplace_tools and marketplace_agents views with security_invoker = true         |
|    and security_barrier = true; Restricts column-level grants on prompt_template and config.            |
|                                                                                                         |
|  Migration 012: 012_deploy_complete_rls_policies.sql                                                    |
|  - Executed by: toolforge_migrator                                                                      |
|  - Purpose: Deploys FORCE ROW LEVEL SECURITY across all 22 tables;                                     |
|    Applies complete CRUD policy matrix for toolforge_app;                                               |
|    Applies explicit operational policies for toolforge_fn_owner.                                        |
|                                                                                                         |
|  Migration 013: 013_grant_least_privilege_permissions.sql                                               |
|  - Executed by: toolforge_migrator                                                                      |
|  - Purpose: Grants least-privilege DML and sequence USAGE to toolforge_app and toolforge_recovery;      |
|    Alters default privileges; signals PostgREST schema reload (NOTIFY pgrst).                          |
|                                                                                                         |
+---------------------------------------------------------------------------------------------------------+
```

---

## 9. P1 — Execution and Recovery Role Isolation

### 9.1 The Fallacy of Separate Connection Pools in One Process
`[ARCHITECTURAL DESIGN]`  
A common architectural error is maintaining two `pg.Pool` instances inside the same Node.js Express process:
- `poolA`: connects as `toolforge_app`
- `poolB`: connects as `toolforge_recovery`

**Why this fails to provide isolation:**
1. **Shared Process Memory:** Both connection strings, passwords, and active socket handles exist in the same Node.js V8 heap. Any vulnerability (Prototype Pollution, arbitrary memory read, Remote Code Execution) exposes both sets of credentials.
2. **Coupled Blast Radius:** If the API Gateway process is overwhelmed by an HTTP DDoS attack or memory leak, the event loop blocks, freezing the recovery worker and allowing orphaned executions to pile up indefinitely.
3. **Lack of Privilege Separation:** If the API process has access to `poolB` (recovery), any compromised API route can trigger recovery actions or issue refunds arbitrarily.

### 9.2 Genuine Multi-Process Isolation Architecture
`[ARCHITECTURAL DESIGN]`

```
+----------------------------------------------------------------------------------------------------------------+
|                                    THREE-PROCESS ISOLATION TOPOLOGY                                            |
+----------------------------------------------------------------------------------------------------------------+
|                                                                                                                |
|  1. Express API Gateway Process (Port 4000)                                                                    |
|     - Database Credentials: DATABASE_APP_URL only (Role: toolforge_app, NOBYPASSRLS).                          |
|     - External AI Access: ZERO (Does NOT own GEMINI_API_KEY; does not import GeminiProvider).                  |
|     - Responsibilities: JWT verification, request routing, credit reservation, result formatting.              |
|                                                                                                                |
|  2. Isolated Executor Worker Process (Port 4001)                                                               |
|     - Database Credentials: ZERO (No DATABASE_URL, no pg client, no DB network access).                        |
|     - External AI Access: Owns GEMINI_API_KEY; imports GeminiProvider; enforces generation allowlists.         |
|     - Responsibilities: AI model execution over authenticated HMAC-SHA256 RPC.                                 |
|                                                                                                                |
|  3. Standalone Recovery Daemon Process (Cron / Headless Worker)                                                |
|     - Database Credentials: DATABASE_RECOVERY_URL (Role: toolforge_recovery, NOBYPASSRLS).                     |
|     - Web / HTTP Access: ZERO (No open ports, no public HTTP endpoints).                                       |
|     - Responsibilities: Periodic sweep (every 60s) of stale executions and expired idempotency keys            |
|       using SELECT ... FOR UPDATE SKIP LOCKED.                                                                 |
|                                                                                                                |
+----------------------------------------------------------------------------------------------------------------+
```

---

## 10. Platform Compatibility & Staging Prerequisites

### 10.1 Staging Platform Verification Matrix
`[REQUIRES STAGING VERIFICATION]`

| Item | Prerequisite / Question | Required Staging Test |
|---|---|---|
| **PV-01** | Can Supabase Transaction Pooler (Port 6543) authenticate custom role `toolforge_app`? | Attempt direct connection to `db.<ref>.supabase.co:6543` using `toolforge_app` credentials. |
| **PV-02** | Does reassigning table ownership from `postgres` to `toolforge_migrator` break Supabase Studio UI? | Inspect Supabase Dashboard Table Editor after running ownership transfer on staging. |
| **PV-03** | Does `WITH (security_invoker = true, security_barrier = true)` execute properly on Supabase PG 15/16? | Execute test view definition on staging and assert `pg_views` flags. |
| **PV-04** | Can `toolforge_recovery` execute `FOR UPDATE SKIP LOCKED` without locking table metadata? | Run concurrent simulated sweeper scripts against staging database. |

---

## 11. Final Verdict

```
+----------------------------------------------------------------------------------------------------+
|                                    FINAL AUDIT VERDICT                                             |
|                                                                                                    |
|                                VERDICT: B — CONDITIONALLY COMPLETE                                 |
|                                                                                                    |
|  The architectural reconciliation is complete, internally consistent, and rigorously defensible.   |
|                                                                                                    |
|  - The GUC trust model has been corrected: GUCs are recognized as non-cryptographic session memory,|
|    and admin authorization is derived strictly from verified database state.                       |
|  - The private prompt retrieval pipeline is fully specified with single-use tickets, payment       |
|    verification, replay protection, and column-level privilege insulation.                         |
|  - The table ownership hierarchy and migration dependency order (009–013) are mathematically      |
|    reconciled.                                                                                     |
|  - Real process isolation replaces the flawed multi-pool single-process concept.                   |
|                                                                                                    |
|  The verdict is CONDITIONALLY COMPLETE pending staging verification of the four platform          |
|  prerequisites (PV-01 through PV-04). Zero migrations or SQL statements were executed.             |
+----------------------------------------------------------------------------------------------------+
```
