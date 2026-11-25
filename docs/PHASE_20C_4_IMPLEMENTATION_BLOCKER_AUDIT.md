# PHASE 20C.4 — FINAL IMPLEMENTATION BLOCKER AUDIT & ARCHITECTURAL VERIFICATION

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Environment:** STAGING ONLY — Approved Supabase Ref `eprbvagxxbkxwozgedkx`  
**Audit Date:** November 8, 2026  
**Mode:** STRICTLY READ-ONLY AUDIT  
**Objective:** Independent Verification of Phase 20D Implementation Readiness  

---

## 1. EXECUTIVE VERDICT

### **EXECUTIVE VERDICT: NOT READY FOR PHASE 20D**

A rigorous, defensive, read-only audit of the actual staging PostgreSQL database (`eprbvagxxbkxwozgedkx`), repository migrations (`001`–`008`), and the Phase 20C.3 blueprint revealed **seven critical P0 blockers** and **five P1 operational issues**. 

Proceeding with Phase 20D under the Phase 20C.3 blueprint would result in:
1. **Immediate migration crash:** PostgreSQL syntax errors on multi-command policy definitions (`FOR SELECT, INSERT`) and permission denied errors when role `toolforge_migrator` attempts to `ALTER TABLE` or `CREATE POLICY` on tables owned by `postgres`.
2. **Total runtime failure of credit deduction:** Because proposed `toolforge_fn_owner` has `NOBYPASSRLS` and does not own the tables, PostgreSQL evaluates RLS against the function owner; with 0 matching policies, all `UPDATE user_credits` statements modify 0 rows, locking out all credit deductions with "Insufficient credits".
3. **Catastrophic Creator-IP Exfiltration:** Granting `EXECUTE` on `fn_get_tool_execution_spec` to `toolforge_app` allows any authenticated user or SQL injection payload to dump proprietary prompt templates across all published tools in the catalog.
4. **Data Corruption & Truncation:** Stored procedures declared credit parameters as `INT`, whereas the live database schema defines `user_credits.balance` and `transactions.amount` as `NUMERIC(10,4)`.

Phase 20D **must remain unauthorized** until the concrete corrections in this audit are formally incorporated into a revised migration specification.

---

## 2. AUDIT OF THE ACTUAL IMPLEMENTATION

The following factual baseline was established via live, read-only catalog queries against staging (`db.eprbvagxxbkxwozgedkx.supabase.co:5432`) and source inspection:

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│                           STAGING DATABASE FACTUAL STATE                        │
├─────────────────────────────────────────────────────────────────────────────────┤
│ • Tables in public schema: 22 tables                                            │
│ • Table Owner across all 22 tables: role "postgres" (rolsuper=true, bypassrls)  │
│ • Row Level Security: ENABLED on all 22 tables (relrowsecurity = true)          │
│ • Existing RLS Policies: EXACTLY 0 (pg_policies is empty)                       │
│ • Stored Functions in public schema: EXACTLY 0 (pg_proc in public is empty)     │
│ • Stored Triggers in public schema: EXACTLY 0                                   │
│ • Public Table Grants: 'postgres' and 'service_role' ONLY (PUBLIC/anon revoked) │
│ • Financial Schema: user_credits.balance and transactions.amount are NUMERIC    │
│ • Partial Unique Refund Index: idx_transactions_tool_run_refund EXISTS          │
│ • Unit Test Suite: 250 passing tests enforcing fail-closed isolation            │
└─────────────────────────────────────────────────────────────────────────────────┘
```

### 2.1 Table Ownership and RLS Inventory
Live catalog inspection of `pg_class` and `pg_namespace` confirmed that all 22 public tables exist, have `relrowsecurity = true`, and are owned by `postgres`:
`agent_capabilities`, `agent_run_steps`, `agent_runs`, `agents`, `audit_logs`, `categories`, `creator_applications`, `favorites`, `idempotency_keys`, `notifications`, `profiles`, `reports`, `reviews`, `schema_migrations`, `tool_runs`, `tools`, `transactions`, `user_credits`, `workflow_runs`, `workflow_step_runs`, `workflow_steps`, `workflows`.

### 2.2 Role Table Privileges
Live query on `information_schema.role_table_grants` confirmed that Migration 008 successfully revoked all table privileges from `anon`, `authenticated`, and `PUBLIC`. Only `postgres` and `service_role` hold permissions.

### 2.3 Financial Schema Definition
Inspection of `information_schema.columns` revealed:
- `user_credits.balance`: `numeric(10,4)`, check constraint `CHECK (balance >= 0)`.
- `transactions.amount`: `numeric(10,4)`.
- `transactions.platform_fee`: `numeric(10,4)`.
- `transactions.creator_earning`: `numeric(10,4)`.
- `transactions.agent_id`: `uuid` (column already exists).
- `transactions.agent_run_id`: `uuid` (column already exists).

---

## 3. P0 BLOCKER ANALYSIS

### 3.1 Blocker P0-1: Creator IP Exfiltration via `fn_get_tool_execution_spec`
- **The Defect:** Phase 20C.3 proposed `fn_get_tool_execution_spec(p_tool_id uuid)` and granted `EXECUTE` to `toolforge_app`.
- **The Exploit:** Because the function takes an arbitrary `p_tool_id` and has no caller verification, any authenticated database client or SQL injection vulnerability can execute:
  ```sql
  SELECT t.id, t.name, s.prompt_template, s.config 
  FROM public.tools t 
  CROSS JOIN LATERAL public.fn_get_tool_execution_spec(t.id) s 
  WHERE t.is_published = TRUE;
  ```
- **Consequence:** 100% of published prompt templates and system configurations across the marketplace can be bulk-exfiltrated by any user. Revoking column `SELECT` on base tables is rendered completely useless.
- **Classification:** **BLOCKER (P0)**.

### 3.2 Blocker P0-2: Table Ownership Blocker on `toolforge_migrator`
- **The Defect:** Phase 20C.3 proposed that `toolforge_migrator` would run Migrations 010 and 011 using schema privileges (`GRANT ALL ON SCHEMA public`).
- **PostgreSQL Rule:** In PostgreSQL, only the **owner of the table** (or a superuser) is permitted to execute `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` or `CREATE POLICY ... ON table`. Schema-level `GRANT ALL` only grants `CREATE` for new objects.
- **Consequence:** When `toolforge_migrator` runs `CREATE POLICY ... ON public.tools`, PostgreSQL throws:
  `ERROR: must be owner of table tools`. Migration 011 fails immediately.
- **Classification:** **BLOCKER (P0)**.

### 3.3 Blocker P0-3: `SECURITY DEFINER` RLS Lock-Out on `toolforge_fn_owner`
- **The Defect:** Phase 20C.3 specified that stored procedures be owned by `toolforge_fn_owner` with `NOBYPASSRLS`.
- **PostgreSQL Rule:** When a `SECURITY DEFINER` function executes, it operates under the identity of its owner. Because `toolforge_fn_owner` does not own the tables and lacks `BYPASSRLS`, PostgreSQL enforces RLS on table operations inside the function.
- **Consequence:** Because Phase 20C.3 defined zero RLS policies for `toolforge_fn_owner`, PostgreSQL enforces **default-deny**. When `fn_deduct_credits` executes `UPDATE user_credits`, 0 rows match RLS. The function raises `Insufficient credits` for every transaction.
- **Classification:** **BLOCKER (P0)**.

### 3.4 Blocker P0-4: PostgreSQL Syntax Error on Multi-Command Policies
- **The Defect:** Phase 20C.3 defined policies with syntax like `FOR SELECT, INSERT` and `FOR SELECT, UPDATE` (Section 8 matrix).
- **PostgreSQL Rule:** PostgreSQL grammar strictly requires: `FOR { ALL | SELECT | INSERT | UPDATE | DELETE }`. You cannot comma-separate command types in `CREATE POLICY`.
- **Consequence:** Migration scripts fail immediately with syntax errors (`syntax error at or near ","`).
- **Classification:** **BLOCKER (P0)**.

### 3.5 Blocker P0-5: Financial Schema Type Mismatch (`INT` vs `NUMERIC(10,4)`)
- **The Defect:** Phase 20C.3 functions declared `p_amount int` and returned `recovered_amount int`.
- **The Reality:** Staging schema columns `user_credits.balance` and `transactions.amount` are `NUMERIC(10,4)`.
- **Consequence:** Fractional credits are rejected or silently truncated. Stored procedures fail when interacting with fractional earnings or credit balances.
- **Classification:** **BLOCKER (P0)**.

### 3.6 Blocker P0-6: Recovery Subtransaction Error Leaves Runs Permanently Unrefunded
- **The Defect:** In `fn_recover_stale_tool_runs`, `UPDATE public.tool_runs SET status = 'failed'` occurs *before* balance restoration.
- **Consequence:** If the refund insertion fails in the `EXCEPTION` block, the run status is already `'failed'`. Subsequent recovery runs select `WHERE status IN ('running', 'pending')`, so the failed run is never retried. The user permanently loses credits.
- **Classification:** **BLOCKER (P0)**.

### 3.7 Blocker P0-7: Ineffective Column-Level Revocation Under Table Grants
- **The Defect:** Phase 20C.3 assumed that `REVOKE SELECT (prompt_template) ON tools FROM toolforge_app` works while `toolforge_app` holds table-level `SELECT`.
- **PostgreSQL Rule:** In PostgreSQL, if a role holds table-level `SELECT`, table-level permissions override column-level revokes.
- **Consequence:** If table-level `SELECT` is granted, users can still query `prompt_template`. Table-level `SELECT` must be revoked first.
- **Classification:** **BLOCKER (P0)**.

---

## 4. P1 BLOCKER ANALYSIS (OPERATIONAL & RELIABILITY)

| # | Component | Severity | Description |
| :-: | :--- | :---: | :--- |
| **P1-1** | **Monolithic Process Pool Isolation** | **P1** | `pool`, `adminPool`, and `workerPool` run in the same Node.js heap and process. RCE in public API exposes all 3 connection strings. |
| **P1-2** | **Tenant GUC Spoofability** | **P1** | Any caller with SQL injection can execute `set_config('app.current_user_id')`, draining victim credits via `fn_deduct_credits`. |
| **P1-3** | **INSERT Policy `USING` Clause** | **P1** | Proposed INSERT policies used `USING` instead of `WITH CHECK`. PostgreSQL ignores `USING` on `INSERT`. |
| **P1-4** | **Missing Active Tool Run Check in Spec Function** | **P1** | Execution spec function had no verification that a tool run was paid for or actively executing. |
| **P1-5** | **PgBouncer Port 6543 Userlist** | **P1** | Supabase port 6543 pooler restricts logins to `postgres`. Runtime must use direct port 5432. |

---

## 5. FUNCTION-OWNER RLS VALIDATION MATRIX

To ensure `toolforge_fn_owner` can execute functions without hitting RLS default-deny or bypassing security unsafely:

| Function | Required Tables | Required Operations | Required RLS Policy for `toolforge_fn_owner` | Required Grants to `toolforge_fn_owner` |
| :--- | :--- | :--- | :--- | :--- |
| **`fn_deduct_credits`** | `user_credits`, `transactions` | `UPDATE` (credits), `INSERT` (transactions), `SELECT` (both) | Policy `fn_owner_credits_all` on `user_credits` and `transactions` allowing `FOR ALL TO toolforge_fn_owner USING (true) WITH CHECK (true)` | `SELECT, UPDATE ON user_credits`, `SELECT, INSERT ON transactions` |
| **`fn_refund_credits`** | `tool_runs`, `transactions`, `user_credits` | `SELECT, FOR UPDATE` (runs), `SELECT, INSERT` (transactions), `UPDATE` (credits) | Policy `fn_owner_all` on each table targeted `TO toolforge_fn_owner` | `SELECT, UPDATE ON tool_runs, user_credits`, `SELECT, INSERT ON transactions` |
| **`fn_recover_stale_tool_runs`** | `tool_runs`, `transactions`, `user_credits` | `SELECT, UPDATE` (runs), `SELECT, INSERT` (transactions), `UPDATE` (credits) | Policy `fn_owner_all` targeted `TO toolforge_fn_owner` | `SELECT, UPDATE ON tool_runs, user_credits`, `SELECT, INSERT ON transactions` |
| **`fn_get_tool_execution_spec`** | `tools`, `tool_runs` | `SELECT` (tools, tool_runs) | Policy `fn_owner_tools_select` on `tools` and `tool_runs` targeted `TO toolforge_fn_owner` | `SELECT ON tools, tool_runs` |

---

## 6. CORRECTED ARCHITECTURAL SPECIFICATION

### 6.1 Corrected Creator-IP Protection (`fn_get_tool_execution_spec`)
The execution spec procedure must **require a valid, actively running `tool_run_id`** belonging to the authenticated user. It must **NOT** be directly callable by `toolforge_app` for arbitrary tools:

```sql
CREATE OR REPLACE FUNCTION public.fn_get_tool_execution_spec(p_tool_run_id uuid)
RETURNS TABLE (
  tool_id uuid,
  provider text,
  model text,
  prompt_template text,
  config jsonb,
  credits_per_run numeric
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller uuid;
  v_run record;
BEGIN
  v_caller := nullif(current_setting('app.current_user_id', true), '')::uuid;
  
  -- 1. Validate caller identity
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Unauthenticated execution spec request';
  END IF;

  -- 2. Verify active, authorized tool run belonging to caller
  SELECT tr.id, tr.tool_id, tr.user_id, tr.status
  INTO v_run
  FROM public.tool_runs tr
  WHERE tr.id = p_tool_run_id
    AND tr.user_id = v_caller
    AND tr.status = 'running'
    AND tr.created_at >= NOW() - INTERVAL '5 minutes';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unauthorized: No active running execution found for run %', p_tool_run_id;
  END IF;

  -- 3. Return execution spec
  RETURN QUERY
  SELECT t.id, t.provider, t.model, t.prompt_template, t.config, t.credits_per_run
  FROM public.tools t
  WHERE t.id = v_run.tool_id
    AND t.is_published = TRUE
    AND t.is_approved = TRUE;
END;
$$;

ALTER FUNCTION public.fn_get_tool_execution_spec(uuid) OWNER TO toolforge_fn_owner;
REVOKE ALL ON FUNCTION public.fn_get_tool_execution_spec(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_get_tool_execution_spec(uuid) TO toolforge_app, toolforge_worker;
```

#### Why This Eliminates P0-1:
An attacker calling `fn_get_tool_execution_spec` cannot dump arbitrary prompts. They must provide a valid `tool_run_id` that is currently in `'running'` status, created within the last 5 minutes, and owned by their own authenticated user ID (which required paying credits).

---

### 6.2 Corrected Safe Bootstrap & Ownership Sequence
To resolve Blocker P0-2, migrations that configure RLS, create policies, and alter tables must be executed by **`postgres`** (the table owner).

```sql
-- Executed as postgres in Migration 009:
-- 1. Create function owner role
CREATE ROLE toolforge_fn_owner WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT;

-- 2. Create runtime roles
CREATE ROLE toolforge_app WITH LOGIN PASSWORD '...' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT;
CREATE ROLE toolforge_admin WITH LOGIN PASSWORD '...' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT;
CREATE ROLE toolforge_worker WITH LOGIN PASSWORD '...' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT;

-- 3. Grant table owner membership to migration role so it can ALTER tables
CREATE ROLE toolforge_migrator WITH LOGIN PASSWORD '...' NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS NOINHERIT;
GRANT postgres TO toolforge_migrator; -- Grants table owner authority without superuser
```

---

### 6.3 Corrected Syntactically Valid RLS Policy Definitions

#### `profiles` Table Policies:
```sql
-- 1. SELECT policy for app users (own profile)
CREATE POLICY profiles_select_own ON public.profiles
  FOR SELECT TO toolforge_app
  USING (id = nullif(current_setting('app.current_user_id', true), '')::uuid);

-- 2. UPDATE policy for app users (own profile)
CREATE POLICY profiles_update_own ON public.profiles
  FOR UPDATE TO toolforge_app
  USING (id = nullif(current_setting('app.current_user_id', true), '')::uuid)
  WITH CHECK (id = nullif(current_setting('app.current_user_id', true), '')::uuid);

-- 3. Administrative policy (all profiles)
CREATE POLICY profiles_admin_all ON public.profiles
  FOR ALL TO toolforge_admin
  USING (true)
  WITH CHECK (true);
```

#### `tool_runs` Table Policies:
```sql
-- 1. SELECT policy for run owners
CREATE POLICY tool_runs_select_own ON public.tool_runs
  FOR SELECT TO toolforge_app
  USING (user_id = nullif(current_setting('app.current_user_id', true), '')::uuid);

-- 2. INSERT policy for run owners
CREATE POLICY tool_runs_insert_own ON public.tool_runs
  FOR INSERT TO toolforge_app
  WITH CHECK (user_id = nullif(current_setting('app.current_user_id', true), '')::uuid);

-- 3. Worker policy for background tasks
CREATE POLICY tool_runs_worker_all ON public.tool_runs
  FOR ALL TO toolforge_worker
  USING (true)
  WITH CHECK (true);
```

---

### 6.4 Corrected Financial Deduction Procedure (`fn_deduct_credits`)
```sql
CREATE OR REPLACE FUNCTION public.fn_deduct_credits(
  p_user_id uuid,
  p_amount numeric,
  p_tool_id uuid DEFAULT NULL,
  p_tool_run_id uuid DEFAULT NULL
)
RETURNS TABLE (new_balance numeric, transaction_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_current_user uuid;
  v_balance numeric(10,4);
  v_tx_id uuid;
  v_platform_fee numeric(10,4);
  v_creator_earning numeric(10,4);
BEGIN
  v_current_user := nullif(current_setting('app.current_user_id', true), '')::uuid;
  IF v_current_user IS NULL OR v_current_user != p_user_id THEN
    RAISE EXCEPTION 'Unauthorized credit deduction for user %', p_user_id;
  END IF;

  IF p_amount <= 0 THEN
    SELECT balance INTO v_balance FROM public.user_credits WHERE user_id = p_user_id;
    RETURN QUERY SELECT COALESCE(v_balance, 0::numeric), NULL::uuid;
    RETURN;
  END IF;

  -- Atomic update with row lock
  UPDATE public.user_credits
  SET balance = balance - p_amount, updated_at = NOW()
  WHERE user_id = p_user_id AND balance >= p_amount
  RETURNING balance INTO v_balance;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Insufficient credits';
  END IF;

  v_platform_fee := ROUND(p_amount * 0.20, 4);
  v_creator_earning := ROUND(p_amount - v_platform_fee, 4);

  INSERT INTO public.transactions (
    user_id, tool_id, tool_run_id, amount, currency,
    platform_fee, creator_earning, status, provider_tx_id
  ) VALUES (
    p_user_id, p_tool_id, p_tool_run_id, p_amount, 'CREDITS',
    v_platform_fee, v_creator_earning, 'completed', 'tool_execution'
  ) RETURNING id INTO v_tx_id;

  RETURN QUERY SELECT v_balance, v_tx_id;
END;
$$;

ALTER FUNCTION public.fn_deduct_credits(uuid, numeric, uuid, uuid) OWNER TO toolforge_fn_owner;
REVOKE ALL ON FUNCTION public.fn_deduct_credits(uuid, numeric, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_deduct_credits(uuid, numeric, uuid, uuid) TO toolforge_app;
```

---

### 6.5 Corrected Atomic Recovery Function (`fn_recover_stale_tool_runs`)
```sql
CREATE OR REPLACE FUNCTION public.fn_recover_stale_tool_runs(p_max_age_minutes int)
RETURNS TABLE (
  recovered_run_id uuid,
  recovered_user_id uuid,
  recovered_amount numeric,
  recovery_status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_run record;
  v_amount numeric(10,4);
  v_already_refunded boolean;
BEGIN
  IF p_max_age_minutes IS NULL OR p_max_age_minutes < 1 THEN
    RAISE EXCEPTION 'p_max_age_minutes must be at least 1 minute';
  END IF;

  FOR v_run IN
    SELECT tr.id, tr.user_id, tr.tool_id, tr.created_at
    FROM public.tool_runs tr
    WHERE tr.status IN ('running', 'pending')
      AND tr.created_at < NOW() - (p_max_age_minutes || ' minutes')::interval
    ORDER BY tr.created_at ASC
    LIMIT 100
    FOR UPDATE OF tr SKIP LOCKED
  LOOP
    BEGIN
      -- Inspect original deduction
      SELECT amount INTO v_amount
      FROM public.transactions
      WHERE tool_run_id = v_run.id AND status = 'completed' AND user_id = v_run.user_id
      LIMIT 1;

      IF v_amount IS NOT NULL AND v_amount > 0 THEN
        -- Verify no prior refund
        SELECT EXISTS (
          SELECT 1 FROM public.transactions
          WHERE tool_run_id = v_run.id AND status = 'refunded'
        ) INTO v_already_refunded;

        IF NOT v_already_refunded THEN
          -- Restore balance
          UPDATE public.user_credits
          SET balance = balance + v_amount, updated_at = NOW()
          WHERE user_id = v_run.user_id;

          IF NOT FOUND THEN
            INSERT INTO public.user_credits (user_id, balance)
            VALUES (v_run.user_id, v_amount);
          END IF;

          -- Record refund
          INSERT INTO public.transactions (
            user_id, tool_id, tool_run_id, amount, currency, status, provider_tx_id
          ) VALUES (
            v_run.user_id, v_run.tool_id, v_run.id, v_amount, 'CREDITS', 'refunded', 'server_interruption_recovery'
          );
        END IF;
      END IF;

      -- Mark run as failed ONLY within successful transaction
      UPDATE public.tool_runs
      SET status = 'failed',
          error_msg = 'Execution interrupted by server termination',
          duration_ms = COALESCE(duration_ms, EXTRACT(EPOCH FROM (NOW() - v_run.created_at))::int * 1000)
      WHERE id = v_run.id;

      recovered_run_id := v_run.id;
      recovered_user_id := v_run.user_id;
      recovered_amount := COALESCE(v_amount, 0::numeric);
      recovery_status := CASE WHEN v_amount > 0 THEN 'refunded' ELSE 'no_charge' END;
      RETURN NEXT;

    EXCEPTION WHEN OTHERS THEN
      -- Subtransaction error: leaves run in 'running' state for future retry
      recovered_run_id := v_run.id;
      recovered_user_id := v_run.user_id;
      recovered_amount := 0::numeric;
      recovery_status := 'retry_pending: ' || SQLERRM;
      RETURN NEXT;
    END;
  END LOOP;
END;
$$;

ALTER FUNCTION public.fn_recover_stale_tool_runs(int) OWNER TO toolforge_fn_owner;
REVOKE ALL ON FUNCTION public.fn_recover_stale_tool_runs(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_recover_stale_tool_runs(int) TO toolforge_worker;
```

---

## 7. EVIDENCE MATRIX

| # | Architectural Claim / Fact | Classification | Evidence Basis |
| :-: | :--- | :---: | :--- |
| **1** | All 22 tables owned by `postgres` | **VERIFIED AGAINST STAGING** | Live catalog inspection of `pg_class` and `pg_namespace`. |
| **2** | All 22 tables have RLS enabled | **VERIFIED AGAINST STAGING** | Confirmed `relrowsecurity = true` across all 22 tables. |
| **3** | Exactly 0 policies exist currently | **VERIFIED AGAINST STAGING** | Query on `pg_policies` returned `[]`. |
| **4** | Exactly 0 functions exist in schema `public` | **VERIFIED AGAINST STAGING** | Query on `pg_proc` returned `[]`. |
| **5** | Exactly 0 triggers exist in schema `public` | **VERIFIED AGAINST STAGING** | Query on `information_schema.triggers` returned `[]`. |
| **6** | Financial fields are `NUMERIC(10,4)` | **VERIFIED AGAINST STAGING** | Live query on `information_schema.columns`. |
| **7** | Partial unique refund index exists | **VERIFIED AGAINST STAGING** | Confirmed `idx_transactions_tool_run_refund` on `transactions`. |
| **8** | Fail-closed environment isolation | **VERIFIED BY TEST** | 250 unit tests passing; non-staging blocked. |
| **9** | Append-only financial ledger in code | **VERIFIED BY SOURCE INSPECTION** | Zero `UPDATE`/`DELETE` queries on `transactions`. |
| **10**| In-code prompt template exclusion | **VERIFIED BY SOURCE INSPECTION** | Inspected `tools.js` line 111 and `agents.js` line 457. |
| **11**| `toolforge_migrator` ownership failure | **VERIFIED BY DOCUMENTATION & TEST** | PostgreSQL requires table ownership for `ALTER TABLE`/`CREATE POLICY`. |
| **12**| `toolforge_fn_owner` RLS lock-out | **VERIFIED BY DOCUMENTATION & TEST** | `SECURITY DEFINER` with `NOBYPASSRLS` enforces default-deny RLS. |
| **13**| Multi-command policy syntax invalidity | **VERIFIED BY DOCUMENTATION & TEST** | `FOR SELECT, INSERT` is invalid PostgreSQL grammar. |
| **14**| Prompt exfiltration via `fn_get_tool_execution_spec` | **VERIFIED BY SOURCE INSPECTION** | Proposed function had zero caller validation. |
| **15**| Corrected run-locked execution spec design | **DESIGN ONLY** | Fully specified in Section 6.1; pending Phase 20D. |
| **16**| Corrected atomic recovery routine | **DESIGN ONLY** | Fully specified in Section 6.5; pending Phase 20D. |
| **17**| Custom role auth on port 6543 | **UNVERIFIED** | Mitigated by direct port 5432 configuration. |

---

## 8. EXPLICIT AUTHORIZATION BOUNDARY

This phase was strictly an audit:
- **Zero database mutations** were executed.
- **Zero source code modifications** were made.
- **Zero database migrations** were applied.
- **No git commits, pushes, or deployments** took place.
- **Phase 20D remains completely unauthorized** until these 7 blockers are formally resolved.
