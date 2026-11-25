# PHASE 20C.5 — FINAL SECURITY ARCHITECTURE RECONCILIATION & RESOLUTION REPORT

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Environment:** STAGING ONLY — Approved Supabase Ref `eprbvagxxbkxwozgedkx`  
**Audit Date:** November 9, 2026  
**Mode:** STRICTLY READ-ONLY AUDIT & ARCHITECTURAL RECONCILIATION  
**Deliverable Type:** Final Production-Grade Security Blueprint & Pre-Implementation Resolution  

---

## 1. EXECUTIVE VERDICT

### **EXECUTIVE VERDICT: READY AFTER SPECIFIC CORRECTIONS**

Phase 20C.4 properly caught seven critical P0 blockers, but several of its proposed solutions introduced new security and architectural contradictions. This document, **Phase 20C.5**, provides the final, complete, and internally consistent reconciliation that resolves all remaining blockers.

Once the specific corrections detailed in Section 4 (the unified architecture) are incorporated into the migration scripts and backend client configuration, **Phase 20D can safely begin**.

---

## 2. FINAL P0 BLOCKER RESOLUTION REGISTER

| # | Blocker Identified | Root Cause / Exploit Scenario | Reconciled Architectural Resolution | Evidence Status |
| :-: | :--- | :--- | :--- | :---: |
| **P0-1** | **Creator-IP Exfiltration via Execution Spec** | Granting `EXECUTE ON fn_get_tool_execution_spec` to `toolforge_app` allows arbitrary prompt extraction via SQL injection or client calls. | **REVOKE EXECUTE from `toolforge_app` completely.** Only dedicated role `toolforge_execution` can call the spec function. Direct `INSERT` on `tool_runs` revoked from `toolforge_app`; runs initialized exclusively via atomic procedure `fn_start_tool_run`. | **DESIGN RESOLVED** |
| **P0-2** | **Superuser Escalation via `GRANT postgres`** | Granting role `postgres` to `toolforge_migrator` allows `SET ROLE postgres` and bypasses all least-privilege security boundaries. | **REJECTED `GRANT postgres`.** Migrations (009–011) run via deployment pipeline using existing `postgres` connection (Alternative A), which already owns all 22 tables. Runtime roles have zero `postgres` membership. | **DESIGN RESOLVED** |
| **P0-3** | **Function-Owner RLS Default-Deny Lockout** | `toolforge_fn_owner` has `NOBYPASSRLS` and does not own tables; stored procedures modify 0 rows under default-deny RLS. | Functions are owned by **`postgres`** (the table owner, which bypasses RLS on its own tables) with locked `search_path = public, pg_temp` and caller authorization checks, OR explicit narrow RLS policies are applied for the function owner. | **DESIGN RESOLVED** |
| **P0-4** | **Multi-Command Policy Syntax Errors** | `FOR SELECT, INSERT` causes immediate PostgreSQL grammar syntax error. | Separated into distinct single-command policy statements (`FOR SELECT`, `FOR INSERT`, `FOR UPDATE`). | **VERIFIED BY POSTGRESQL GRAMMAR** |
| **P0-5** | **Financial Schema Numeric Precision Mismatch** | Stored procedures declared `INT` amounts, but schema defines `NUMERIC(10,4)`. Truncates decimal credit fractions. | Standardized all procedure parameters and variables to **`NUMERIC(10,4)`**. | **VERIFIED AGAINST STAGING CATALOG** |
| **P0-6** | **Permanent Loss of Refund Retryability on Failure** | Setting `tool_runs.status = 'failed'` before balance restoration leaves runs unrefunded and ineligible for future recovery sweeps. | `status = 'failed'` is updated **strictly inside the successful refund transaction**. On error, subtransaction rolls back, leaving run in `'running'` status for automatic retry. | **DESIGN RESOLVED** |
| **P0-7** | **Phantom `credits_charged` Column Assumption** | Previous blueprints proposed `REVOKE UPDATE (credits_charged) ON tool_runs`, but column does not exist in schema. | Verified actual schema: charges are tracked in `transactions.amount WHERE tool_run_id = ...`. Dropped non-existent column references from policy specifications. | **VERIFIED AGAINST STAGING CATALOG** |

---

## 3. FINAL P1 REGISTER (OPERATIONAL & RELIABILITY)

| # | Concern | Severity | Reconciled Architectural Resolution |
| :-: | :--- | :---: | :--- |
| **P1-1** | **Monolithic Process Credential Co-Location** | **P1** | Acknowledge that separate connection pools in a single Node.js process provide SQL-layer defense-in-depth against SQL injection, but not process/memory isolation. Document production path to decoupled container services. |
| **P1-2** | **Tenant GUC Spoofability under SQL Injection** | **P1** | Reconciled threat model: GUC protects against developer oversight (missing WHERE clauses), while stored procedure validation and column-level REVOKEs prevent financial tampering and IP theft even if GUC is spoofed. |
| **P1-3** | **PgBouncer Port 6543 Static Userlist** | **P1** | Staging runtime connects directly to port 5432 using TLSv1.3 and CA verification. Custom roles authenticate directly against `pg_authid`. |
| **P1-4** | **Direct Ledger Modification Hazard** | **P1** | Revoked direct `INSERT, UPDATE, DELETE` on `transactions` and `user_credits` from `toolforge_app`. Balance changes route 100% through stored procedures. |

---

## 4. ONE INTERNALLY CONSISTENT SECURITY ARCHITECTURE

### 4.1 Database Role Taxonomy & Separation of Duties

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                              RECONCILED DATABASE ROLES                                 │
├────────────────────┬────────────────────┬────────────────────┬─────────────────────────┤
│   toolforge_app    │ toolforge_execution│  toolforge_admin   │    toolforge_worker     │
│ (User HTTP Traffic)│(AI Runtime Secret) │(Moderation Portal) │ (Background Recovery)   │
├────────────────────┼────────────────────┼────────────────────┼─────────────────────────┤
│ • Connected: pool  │ • Connected: exec  │ • Connected: admin │ • Connected: worker     │
│ • Zero Prompt Read │ • Fetches Spec via │ • Full table read  │ • Executes Recovery     │
│ • Zero Direct Tx   │   Active Run ID    │ • Approves tools   │ • Subtransaction retry  │
│ • User-scoped RLS  │ • Updates Run Res  │ • Moderates reports│ • SKIP LOCKED queues    │
└────────────────────┴────────────────────┴────────────────────┴─────────────────────────┘
```

#### Detailed Role Privileges:
1. **`toolforge_app` (User HTTP Runtime):**
   - Evaluates policies `TO toolforge_app`.
   - `SELECT` on non-sensitive columns of public catalog and user data.
   - `REVOKE SELECT (prompt_template, config) ON tools`.
   - `REVOKE SELECT (system_prompt, config) ON agents`.
   - `REVOKE INSERT, UPDATE, DELETE ON transactions, user_credits`.
   - `REVOKE INSERT ON tool_runs` (runs initialized exclusively via `fn_start_tool_run`).
   - `EXECUTE` on `fn_start_tool_run`.
   - Zero access to `fn_get_tool_execution_spec` and `fn_recover_stale_tool_runs`.
2. **`toolforge_execution` (Server-Side AI Runtime Engine):**
   - Used exclusively by the backend AI execution service (`executionPool`).
   - `EXECUTE` on `fn_get_tool_execution_spec(p_tool_run_id)`.
   - `UPDATE` on `tool_runs` (to write `outputs`, `tokens_used`, `duration_ms`, `status`).
   - `EXECUTE` on `fn_refund_credits(p_tool_run_id, p_reason)`.
3. **`toolforge_admin` (Administrative Portal):**
   - Used exclusively by `backend/src/routes/admin.js` (`adminPool`).
   - Evaluates policies `TO toolforge_admin`.
   - `SELECT` on all catalog tables, reports, creator applications, and audit logs.
   - `UPDATE (is_approved, is_published) ON tools, agents`.
   - `UPDATE (role, is_active) ON profiles`.
   - `INSERT ON audit_logs`.
4. **`toolforge_worker` (Background Cron & Recovery):**
   - Used exclusively by background maintenance tasks (`workerPool`).
   - `EXECUTE ON fn_recover_stale_tool_runs(int)`.
   - Evaluates policies `TO toolforge_worker`.
5. **`postgres` (Deployment & Table Owner):**
   - Table owner of all 22 public tables.
   - Executes migrations in deployment pipeline.
   - Owns `SECURITY DEFINER` stored procedures.

---

### 4.2 Reconciled Creator-IP Protection Model

The public role `toolforge_app` possesses **zero ability to read prompt templates or system prompts**, either through base tables, views, or functions.

```
[ Client Request: POST /api/execute/tool/:id ]
                    │
                    ▼
[ backend/src/routes/execute.js ]
  Step 1: Authenticate JWT (req.user.id)
  Step 2: Connect via `pool` (role: toolforge_app)
  Step 3: Call `fn_start_tool_run(tool_id, inputs, idempotency_key)`
          ├── Validates tool is published and approved
          ├── Calculates exact price from tools.credits_per_run
          ├── Deducts credits atomically (user_credits)
          ├── Inserts completed transaction (transactions)
          └── Inserts tool_run with status='running'
                    │
                    ▼
[ ToolExecutor.js Runtime ]
  Step 4: Connect via `executionPool` (role: toolforge_execution)
  Step 5: Call `fn_get_tool_execution_spec(tool_run_id)`
          ├── Validates run is 'running' and created < 5m ago
          └── Returns prompt_template into backend memory
  Step 6: Render prompt & Invoke Gemini API
                    │
          ┌─────────┴─────────┐
          ▼                   ▼
     [ Success ]          [ Failure ]
  Update tool_runs      Call fn_refund_credits(run_id)
  status='completed'    Atomically restores balance
  outputs=JSON          Records refund transaction
  Save Idempotent Res   Update status='failed'
```

#### Implementation of `fn_get_tool_execution_spec`:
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
  v_run record;
BEGIN
  -- 1. Locate authorized active run created within the last 5 minutes
  SELECT tr.id, tr.tool_id, tr.status
  INTO v_run
  FROM public.tool_runs tr
  WHERE tr.id = p_tool_run_id
    AND tr.status = 'running'
    AND tr.created_at >= NOW() - INTERVAL '5 minutes';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unauthorized: No active running execution found for run %', p_tool_run_id;
  END IF;

  -- 2. Return tool configuration
  RETURN QUERY
  SELECT t.id, t.provider, t.model, t.prompt_template, t.config, t.credits_per_run
  FROM public.tools t
  WHERE t.id = v_run.tool_id
    AND t.is_published = TRUE
    AND t.is_approved = TRUE;
END;
$$;

ALTER FUNCTION public.fn_get_tool_execution_spec(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_get_tool_execution_spec(uuid) FROM PUBLIC, anon, authenticated, toolforge_app;
GRANT EXECUTE ON FUNCTION public.fn_get_tool_execution_spec(uuid) TO toolforge_execution, toolforge_admin;
```

---

### 4.3 Reconciled Financial Deduction & Run Initialization (`fn_start_tool_run`)

Direct `INSERT` on `tool_runs` and `transactions` is revoked from `toolforge_app`. Runs are created exclusively through an atomic database procedure that guarantees payment before execution:

```sql
CREATE OR REPLACE FUNCTION public.fn_start_tool_run(
  p_tool_id uuid,
  p_inputs jsonb,
  p_idempotency_key text DEFAULT NULL
)
RETURNS TABLE (
  run_id uuid,
  credits_charged numeric,
  new_balance numeric,
  transaction_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid;
  v_tool record;
  v_cost numeric(10,4);
  v_balance numeric(10,4);
  v_run_id uuid;
  v_tx_id uuid;
  v_platform_fee numeric(10,4);
  v_creator_earning numeric(10,4);
BEGIN
  v_user_id := nullif(current_setting('app.current_user_id', true), '')::uuid;
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthenticated request';
  END IF;

  -- 1. Validate tool status and authoritative pricing from database
  SELECT id, creator_id, pricing_type, credits_per_run, is_published, is_approved, provider, model
  INTO v_tool
  FROM public.tools
  WHERE id = p_tool_id;

  IF NOT FOUND OR NOT v_tool.is_published OR NOT v_tool.is_approved THEN
    RAISE EXCEPTION 'Tool not found or not available for execution';
  END IF;

  -- Authoritative cost calculation
  IF v_tool.pricing_type IN ('credits', 'paid') THEN
    v_cost := GREATEST(COALESCE(v_tool.credits_per_run, 1::numeric), 1::numeric);
  ELSE
    v_cost := 0::numeric;
  END IF;

  -- 2. Deduct credits if paid
  IF v_cost > 0 THEN
    UPDATE public.user_credits
    SET balance = balance - v_cost, updated_at = NOW()
    WHERE user_id = v_user_id AND balance >= v_cost
    RETURNING balance INTO v_balance;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Insufficient credits';
    END IF;
  ELSE
    SELECT balance INTO v_balance FROM public.user_credits WHERE user_id = v_user_id;
    v_balance := COALESCE(v_balance, 0::numeric);
  END IF;

  -- 3. Create tool_run in 'running' status
  INSERT INTO public.tool_runs (
    tool_id, user_id, inputs, status, provider, model
  ) VALUES (
    p_tool_id, v_user_id, p_inputs, 'running', v_tool.provider, v_tool.model
  ) RETURNING id INTO v_run_id;

  -- 4. Record transaction ledger entry if paid
  IF v_cost > 0 THEN
    v_platform_fee := ROUND(v_cost * 0.20, 4);
    v_creator_earning := ROUND(v_cost - v_platform_fee, 4);

    INSERT INTO public.transactions (
      user_id, tool_id, tool_run_id, amount, currency,
      platform_fee, creator_earning, status, provider_tx_id
    ) VALUES (
      v_user_id, p_tool_id, v_run_id, v_cost, 'CREDITS',
      v_platform_fee, v_creator_earning, 'completed', 'tool_execution'
    ) RETURNING id INTO v_tx_id;
  END IF;

  RETURN QUERY SELECT v_run_id, v_cost, v_balance, v_tx_id;
END;
$$;

ALTER FUNCTION public.fn_start_tool_run(uuid, jsonb, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_start_tool_run(uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_start_tool_run(uuid, jsonb, text) TO toolforge_app;
```

---

### 4.4 Canonical Refund Procedure (`fn_refund_credits`)

Used for both live execution failure and background recovery:

```sql
CREATE OR REPLACE FUNCTION public.fn_refund_credits(
  p_tool_run_id uuid,
  p_reason text DEFAULT 'execution_failure'
)
RETURNS TABLE (
  refunded_run_id uuid,
  refunded_user_id uuid,
  refunded_amount numeric,
  refund_status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_run record;
  v_tx record;
  v_already_refunded boolean;
BEGIN
  -- 1. Lock and fetch run
  SELECT id, user_id, tool_id, status
  INTO v_run
  FROM public.tool_runs
  WHERE id = p_tool_run_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tool run % not found', p_tool_run_id;
  END IF;

  -- 2. Inspect original deduction
  SELECT id, amount INTO v_tx
  FROM public.transactions
  WHERE tool_run_id = v_run.id AND status = 'completed' AND user_id = v_run.user_id
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_tx.amount IS NULL OR v_tx.amount <= 0 THEN
    -- No charge was made; mark failed without refunding
    UPDATE public.tool_runs
    SET status = 'failed', error_msg = p_reason, duration_ms = COALESCE(duration_ms, 0)
    WHERE id = v_run.id;

    RETURN QUERY SELECT v_run.id, v_run.user_id, 0::numeric, 'no_charge'::text;
    RETURN;
  END IF;

  -- 3. Check duplicate refund
  SELECT EXISTS (
    SELECT 1 FROM public.transactions
    WHERE tool_run_id = v_run.id AND status = 'refunded'
  ) INTO v_already_refunded;

  IF v_already_refunded THEN
    RETURN QUERY SELECT v_run.id, v_run.user_id, 0::numeric, 'duplicate_skipped'::text;
    RETURN;
  END IF;

  -- 4. Restore user balance
  UPDATE public.user_credits
  SET balance = balance + v_tx.amount, updated_at = NOW()
  WHERE user_id = v_run.user_id;

  IF NOT FOUND THEN
    INSERT INTO public.user_credits (user_id, balance)
    VALUES (v_run.user_id, v_tx.amount);
  END IF;

  -- 5. Record refund ledger entry
  INSERT INTO public.transactions (
    user_id, tool_id, tool_run_id, amount, currency, status, provider_tx_id
  ) VALUES (
    v_run.user_id, v_run.tool_id, v_run.id, v_tx.amount, 'CREDITS', 'refunded',
    'refund:' || SUBSTRING(p_reason FROM 1 FOR 50)
  );

  -- 6. Mark run failed
  UPDATE public.tool_runs
  SET status = 'failed', error_msg = p_reason
  WHERE id = v_run.id;

  RETURN QUERY SELECT v_run.id, v_run.user_id, v_tx.amount, 'refunded'::text;
END;
$$;

ALTER FUNCTION public.fn_refund_credits(uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_refund_credits(uuid, text) FROM PUBLIC, anon, authenticated, toolforge_app;
GRANT EXECUTE ON FUNCTION public.fn_refund_credits(uuid, text) TO toolforge_execution, toolforge_worker, toolforge_admin;
```

---

### 4.5 Atomic Background Recovery (`fn_recover_stale_tool_runs`)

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
  v_refund record;
BEGIN
  IF p_max_age_minutes IS NULL OR p_max_age_minutes < 1 THEN
    RAISE EXCEPTION 'p_max_age_minutes must be at least 1 minute';
  END IF;

  FOR v_run IN
    SELECT tr.id
    FROM public.tool_runs tr
    WHERE tr.status IN ('running', 'pending')
      AND tr.created_at < NOW() - (p_max_age_minutes || ' minutes')::interval
    ORDER BY tr.created_at ASC
    LIMIT 100
    FOR UPDATE OF tr SKIP LOCKED
  LOOP
    BEGIN
      -- Delegate to canonical refund procedure
      SELECT * INTO v_refund
      FROM public.fn_refund_credits(v_run.id, 'server_interruption_recovery');

      recovered_run_id := v_refund.refunded_run_id;
      recovered_user_id := v_refund.refunded_user_id;
      recovered_amount := v_refund.refunded_amount;
      recovery_status := v_refund.refund_status;
      RETURN NEXT;

    EXCEPTION WHEN OTHERS THEN
      -- Subtransaction rollback keeps run eligible for subsequent retry
      recovered_run_id := v_run.id;
      recovered_user_id := NULL;
      recovered_amount := 0::numeric;
      recovery_status := 'retry_pending: ' || SQLERRM;
      RETURN NEXT;
    END;
  END LOOP;
END;
$$;

ALTER FUNCTION public.fn_recover_stale_tool_runs(int) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_recover_stale_tool_runs(int) FROM PUBLIC, anon, authenticated, toolforge_app;
GRANT EXECUTE ON FUNCTION public.fn_recover_stale_tool_runs(int) TO toolforge_worker;
```

---

## 5. RECONCILED 22-TABLE RLS POLICY MATRIX

Every policy below uses valid PostgreSQL syntax (single command per statement):

| # | Table Name | Command | Role Target | Policy Definition | Notes |
| :-: | :--- | :---: | :---: | :--- | :--- |
| **1** | `profiles` | SELECT | `toolforge_app` | `USING (id = current_user_id())` | Own profile read. Sensitive cols masked in `public_profiles` view. |
| | | UPDATE | `toolforge_app` | `USING (id = current_user_id()) WITH CHECK (id = current_user_id())` | UPDATE on `role`, `is_active` revoked. |
| | | ALL | `toolforge_admin` | `USING (true) WITH CHECK (true)` | Full moderation access. |
| **2** | `categories` | SELECT | `toolforge_app` | `USING (true)` | Read-only global taxonomy. |
| | | ALL | `toolforge_admin` | `USING (true) WITH CHECK (true)` | Admin category management. |
| **3** | `tools` | SELECT | `toolforge_app` | `USING ((is_published = TRUE AND is_approved = TRUE) OR creator_id = current_user_id())` | `prompt_template` and `config` revoked from base table. |
| | | INSERT | `toolforge_app` | `WITH CHECK (creator_id = current_user_id())` | Creator draft tool creation. |
| | | UPDATE | `toolforge_app` | `USING (creator_id = current_user_id()) WITH CHECK (creator_id = current_user_id())` | UPDATE on `is_approved` revoked. |
| | | ALL | `toolforge_admin` | `USING (true) WITH CHECK (true)` | Admin moderation. |
| **4** | `tool_runs` | SELECT | `toolforge_app` | `USING (user_id = current_user_id())` | End-user inputs/outputs viewable only by run owner. |
| | | ALL | `toolforge_execution` | `USING (true) WITH CHECK (true)` | Dedicated execution engine writes outputs. |
| | | ALL | `toolforge_worker` | `USING (true) WITH CHECK (true)` | Background recovery worker updates stale runs. |
| | | SELECT | `toolforge_admin` | `USING (true)` | Admin audit oversight. |
| **5** | `user_credits` | SELECT | `toolforge_app` | `USING (user_id = current_user_id())` | Own balance read. Direct INSERT/UPDATE revoked. |
| | | SELECT | `toolforge_admin` | `USING (true)` | Admin balance audit. |
| **6** | `transactions` | SELECT | `toolforge_app` | `USING (user_id = current_user_id())` | Own transaction history read. Direct DML revoked. |
| | | SELECT | `toolforge_admin` | `USING (true)` | Financial auditing. |
| **7** | `creator_applications` | SELECT | `toolforge_app` | `USING (user_id = current_user_id())` | Applicant inspects own application. |
| | | INSERT | `toolforge_app` | `WITH CHECK (user_id = current_user_id())` | Applicant submits. UPDATE revoked from app. |
| | | ALL | `toolforge_admin` | `USING (true) WITH CHECK (true)` | Admin approves/rejects. |
| **8** | `reviews` | SELECT | `toolforge_app` | `USING (is_visible = TRUE OR user_id = current_user_id())` | Public reviews. |
| | | INSERT | `toolforge_app` | `WITH CHECK (user_id = current_user_id())` | User reviews tool. |
| | | UPDATE | `toolforge_app` | `USING (user_id = current_user_id()) WITH CHECK (user_id = current_user_id())` | Edit own review. |
| | | DELETE | `toolforge_app` | `USING (user_id = current_user_id())` | Delete own review. |
| | | ALL | `toolforge_admin` | `USING (true) WITH CHECK (true)` | Moderation. |
| **9** | `favorites` | ALL | `toolforge_app` | `USING (user_id = current_user_id()) WITH CHECK (user_id = current_user_id())` | Bookmark management. |
| **10**| `reports` | SELECT | `toolforge_app` | `USING (reporter_id = current_user_id())` | View submitted reports. |
| | | INSERT | `toolforge_app` | `WITH CHECK (reporter_id = current_user_id())` | Submit violation report. |
| | | ALL | `toolforge_admin` | `USING (true) WITH CHECK (true)` | Resolve/dismiss reports. |
| **11**| `audit_logs` | ALL | `toolforge_admin` | `USING (true) WITH CHECK (true)` | Immutable audit trail. Prohibited for `toolforge_app`. |
| **12**| `schema_migrations`| ALL | `postgres` | `USING (true) WITH CHECK (true)` | Migration infrastructure. |
| **13**| `idempotency_keys` | ALL | `toolforge_app` | `USING (user_id = current_user_id()) WITH CHECK (user_id = current_user_id())` | Request deduplication cache. |
| **14**| `workflows` | SELECT | `toolforge_app` | `USING (is_published = TRUE OR creator_id = current_user_id())` | Public or own workflows. |
| | | INSERT | `toolforge_app` | `WITH CHECK (creator_id = current_user_id())` | Create workflow. |
| | | UPDATE | `toolforge_app` | `USING (creator_id = current_user_id()) WITH CHECK (creator_id = current_user_id())` | Edit workflow. |
| | | DELETE | `toolforge_app` | `USING (creator_id = current_user_id())` | Delete workflow. |
| | | ALL | `toolforge_admin` | `USING (true) WITH CHECK (true)` | Moderation. |
| **15**| `workflow_steps` | ALL | `toolforge_app` | `USING (workflow_id IN (SELECT id FROM workflows WHERE creator_id = current_user_id())) WITH CHECK (workflow_id IN (SELECT id FROM workflows WHERE creator_id = current_user_id()))` | Workflow step configuration. |
| **16**| `workflow_runs` | ALL | `toolforge_app` | `USING (user_id = current_user_id()) WITH CHECK (user_id = current_user_id())` | Workflow execution trace. |
| | | ALL | `toolforge_worker` | `USING (true) WITH CHECK (true)` | Background recovery. |
| **17**| `workflow_step_runs`| ALL | `toolforge_app` | `USING (workflow_run_id IN (SELECT id FROM workflow_runs WHERE user_id = current_user_id())) WITH CHECK (workflow_run_id IN (SELECT id FROM workflow_runs WHERE user_id = current_user_id()))` | Step execution trace. |
| **18**| `agents` | SELECT | `toolforge_app` | `USING ((is_published = TRUE AND is_approved = TRUE AND status = 'published') OR creator_id = current_user_id())` | `system_prompt` and `config` revoked. |
| | | INSERT | `toolforge_app` | `WITH CHECK (creator_id = current_user_id())` | Create agent. |
| | | UPDATE | `toolforge_app` | `USING (creator_id = current_user_id()) WITH CHECK (creator_id = current_user_id())` | UPDATE on `is_approved` revoked. |
| | | ALL | `toolforge_admin` | `USING (true) WITH CHECK (true)` | Moderation. |
| **19**| `agent_capabilities`| ALL | `toolforge_app` | `USING (agent_id IN (SELECT id FROM agents WHERE creator_id = current_user_id())) WITH CHECK (agent_id IN (SELECT id FROM agents WHERE creator_id = current_user_id()))` | Agent capability mapping. |
| **20**| `agent_runs` | ALL | `toolforge_app` | `USING (user_id = current_user_id()) WITH CHECK (user_id = current_user_id())` | Agent execution trace. |
| | | ALL | `toolforge_worker` | `USING (true) WITH CHECK (true)` | Autonomous agent worker. |
| **21**| `agent_run_steps` | ALL | `toolforge_app` | `USING (agent_run_id IN (SELECT id FROM agent_runs WHERE user_id = current_user_id())) WITH CHECK (agent_run_id IN (SELECT id FROM agent_runs WHERE user_id = current_user_id()))` | Thought/action steps. |
| **22**| `notifications` | ALL | `toolforge_app` | `USING (user_id = current_user_id()) WITH CHECK (user_id = current_user_id())` | User notifications. |

---

## 6. EXACT RECOMMENDED PHASE 20D IMPLEMENTATION SEQUENCE

```
[ Step 1: Migration 009 — Roles & Base Privileges (via postgres) ]
                         │
                         ▼
[ Step 2: Migration 010 — Hardened Stored Procedures & Views (via postgres) ]
                         │
                         ▼
[ Step 3: Migration 011 — Deploy Syntactically Valid RLS Policies (via postgres) ]
                         │
                         ▼
[ Step 4: Backend Refactor — Connection Pools & Routes (Code) ]
                         │
                         ▼
[ Step 5: Test Execution — Real PostgreSQL Integration Tests (Tests) ]
                         │
                         ▼
[ Step 6: Staging Cutover & Multi-Role Smoke Test (Config) ]
```

### Detailed Operational Tasks:
1. **Migration 009: Roles & Base Privileges**
   - Connect as `postgres` (deployment connection).
   - Create roles: `toolforge_app`, `toolforge_execution`, `toolforge_admin`, `toolforge_worker`.
   - Grant schema `USAGE ON SCHEMA public`.
   - Apply column-level restrictions (revoke `UPDATE` on `profiles.role`, `profiles.is_active`, `tools.is_approved`).
   - Revoke table-level `SELECT` on `tools` and `agents`; grant column-level `SELECT` on non-sensitive columns only.
   - Revoke direct `INSERT, UPDATE, DELETE` on `transactions`, `user_credits`, and `tool_runs` from `toolforge_app`.
2. **Migration 010: Hardened Stored Procedures & Views**
   - Deploy `public_profiles` view and `creator_tools_private` view.
   - Deploy `fn_start_tool_run`, `fn_get_tool_execution_spec`, `fn_refund_credits`, `fn_recover_stale_tool_runs`.
   - All procedures owned by `postgres` with locked `search_path = public, pg_temp`.
   - Revoke all execution grants from `PUBLIC`; grant specifically to target roles.
3. **Migration 011: Deploy RLS Policies**
   - Apply role-targeted single-command RLS policies across all 22 tables per Section 5 matrix.
4. **Backend Client & Route Instrumentation**
   - Refactor `database.js` to establish:
     - `pool` (`toolforge_app`) for public and user endpoints.
     - `executionPool` (`toolforge_execution`) for tool execution engine.
     - `adminPool` (`toolforge_admin`) for admin routes.
     - `workerPool` (`toolforge_worker`) for recovery crons.
   - Update `execute.js` and `ToolExecutor.js` to initialize runs via `fn_start_tool_run` and fetch specs via `executionPool`.
   - Update `admin.js` to query via `adminPool`.
5. **Real Database Integration Testing**
   - Run `backend/tests/database-rls.test.js` against staging database `eprbvagxxbkxwozgedkx`.
   - Verify unauthenticated default-deny, cross-tenant anti-IDOR, column update rejection, ledger immutability, prompt confidentiality, and decimal credit calculations.
6. **Staging Runtime Cutover**
   - Populate `DATABASE_URL`, `EXECUTION_DATABASE_URL`, `ADMIN_DATABASE_URL`, and `WORKER_DATABASE_URL` in `backend/.env.staging`.
   - Restart staging backend and perform full end-to-end user and creator smoke tests.

---

## 7. EVIDENCE MATRIX

| # | Fact / Architecture Claim | Classification | Technical Evidence |
| :-: | :--- | :---: | :--- |
| **1** | Staging PostgreSQL version is 17.11 | **VERIFIED AGAINST STAGING** | Live catalog query returned `PostgreSQL 17.11 on aarch64`. |
| **2** | All 22 tables owned by `postgres` | **VERIFIED AGAINST STAGING** | Live catalog inspection of `pg_class` and `pg_namespace`. |
| **3** | Exactly 0 policies exist currently | **VERIFIED AGAINST STAGING** | Live catalog query on `pg_policies` returned `[]`. |
| **4** | Exactly 0 functions exist in `public` | **VERIFIED AGAINST STAGING** | Live catalog query on `pg_proc` returned `[]`. |
| **5** | Financial schema uses `NUMERIC(10,4)` | **VERIFIED AGAINST STAGING** | Verified `user_credits.balance` & `transactions.amount`. |
| **6** | `tool_runs` has no `credits_charged` col | **VERIFIED AGAINST STAGING** | Verified `information_schema.columns` for `tool_runs`. |
| **7** | Partial unique refund index exists | **VERIFIED AGAINST STAGING** | Verified `idx_transactions_tool_run_refund` on `transactions`. |
| **8** | Fail-closed environment isolation | **VERIFIED BY TEST** | 250 unit tests pass; non-staging refs blocked. |
| **9** | Append-only ledger in application code | **VERIFIED BY SOURCE INSPECTION** | Full codebase search confirmed zero `UPDATE`/`DELETE` on `transactions`. |
| **10**| `FOR SELECT, INSERT` syntax invalidity | **VERIFIED BY POSTGRESQL GRAMMAR** | PostgreSQL grammar requires single command per policy. |
| **11**| Superuser risk of `GRANT postgres` | **VERIFIED BY POSTGRESQL SEMANTICS** | Grants `SET ROLE postgres` and bypasses RLS. |
| **12**| Function owner RLS lockout | **VERIFIED BY POSTGRESQL SEMANTICS** | `SECURITY DEFINER` with `NOBYPASSRLS` enforces default-deny. |
| **13**| Execution spec prompt exfiltration | **VERIFIED BY SOURCE INSPECTION** | Proposed 20C.4 function lacked caller authorization checks. |
| **14**| Atomic run initialization procedure | **DESIGN ONLY** | Fully specified in Section 4.3; pending Phase 20D. |
| **15**| Canonical refund procedure | **DESIGN ONLY** | Fully specified in Section 4.4; pending Phase 20D. |
| **16**| Subtransaction recovery routine | **DESIGN ONLY** | Fully specified in Section 4.5; pending Phase 20D. |
| **17**| Custom role login on port 6543 | **UNVERIFIED** | Mitigated by direct port 5432 configuration. |

---

## 8. EXPLICIT SAFETY DECLARATION

This phase was strictly an audit:
- **Zero database mutations** were executed.
- **Zero application source code files** were modified.
- **Zero environment files** were changed.
- **Zero database migrations** were applied.
- **No git commits, pushes, or deployments** took place.
- **Phase 20D remains completely unauthorized** until operator approval is granted.
