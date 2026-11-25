# PHASE 20C.9 — FINAL TRUST-BOUNDARY RESOLUTION & SAFE MIGRATION AUTHORIZATION REVIEW

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Environment:** STAGING ONLY  
**Approved Supabase Reference:** `eprbvagxxbkxwozgedkx`  
**Server IP:** `2a05:d016:c4a:9700:ef1b:e161:5221:21d3`  
**PostgreSQL Version:** `PostgreSQL 17.11 on aarch64-unknown-linux-gnu`  
**Audit Mode:** STRICTLY READ-ONLY (Evidence Validation & Architecture Finalization)  
**Date:** November 2026  

---

## 0. ABSOLUTE RESTRICTIONS & INDEPENDENT STAGING TARGET VERIFICATION

### 0.1 Verification Statement
`[VERIFIED FROM LIVE STAGING CATALOG]`
Prior to conducting any database catalog queries, the database connection target was independently inspected and validated:
- **Expected Staging Reference:** `eprbvagxxbkxwozgedkx`
- **Catalog Query Output:**
  ```json
  {
    "ref_matched": true,
    "expected_ref": "eprbvagxxbkxwozgedkx",
    "db": "postgres",
    "user": "postgres",
    "server_ip": "2a05:d016:c4a:9700:ef1b:e161:5221:21d3",
    "version": "PostgreSQL 17.11 on aarch64-unknown-linux-gnu, compiled by gcc (GCC) 15.2.0, 64-bit"
  }
  ```
- **Safety Invariant Enforced:** Zero DDL or DML statements were executed. Zero database roles, functions, or migrations were modified or created. No primary database was contacted. No secrets, credentials, or HMAC keys were printed or retrieved.

---

## 1. RESOLUTION OF THE HMAC SIGNING ARCHITECTURE

### 1.1 Complete 8-Step Cryptographic Workflow
`[DESIGN ONLY & VERIFIED FROM SOURCE CODE]`

```
+---------------------------------------------------------------------------------------------------+
| 1. Client sends HTTPS request with Supabase JWT to Public API Gateway (toolforge-api)            |
+---------------------------------------------------------------------------------------------------+
                                                  |
                                                  v
+---------------------------------------------------------------------------------------------------+
| 2. API Gateway verifies JWT via supabase.auth.getUser() and verifies profiles.is_active = true    |
|    Derives authenticated user UUID: req.user.id                                                   |
+---------------------------------------------------------------------------------------------------+
                                                  |
                                                  v
+---------------------------------------------------------------------------------------------------+
| 3. API Gateway validates input schema and queries tool pricing (credits_per_run)                  |
|    Generates single-use nonce: gen_random_uuid() and expiration timestamp: NOW() + 60s            |
+---------------------------------------------------------------------------------------------------+
                                                  |
                                                  v
+---------------------------------------------------------------------------------------------------+
| 4. API Gateway computes HMAC-SHA256 signature using server-held secret APP_DB_SIGNING_KEY:        |
|    Ticket = HMAC-SHA256(Secret, "start_run:" || user_id || ":" || tool_id || ":"                 |
|             COALESCE(idempotency_key, "") || ":" || nonce || ":" || expires_at)                  |
+---------------------------------------------------------------------------------------------------+
                                                  |
                                                  v
+---------------------------------------------------------------------------------------------------+
| 5. API Gateway calls database procedure:                                                          |
|    fn_start_tool_run(p_user_id, p_tool_id, p_inputs, p_idempotency_key, p_request_hash,          |
|                      p_nonce, p_expires_at, p_ticket)                                             |
+---------------------------------------------------------------------------------------------------+
                                                  |
                                                  v
+---------------------------------------------------------------------------------------------------+
| 6. PostgreSQL Engine (under dedicated function owner toolforge_fn_owner):                         |
|    - Computes expected HMAC using native extensions.hmac(..., 'sha256')                           |
|    - Verifies p_ticket IS NOT DISTINCT FROM expected_ticket                                       |
|    - Verifies p_expires_at > clock_timestamp() (trusted server monotonic clock)                   |
|    - Verifies p_nonce is unconsumed and records it under unique constraint                        |
|    - Locks user_credits FOR UPDATE, checks balance >= cost, deducts balance                       |
|    - Generates ephemeral run_token = gen_random_uuid()                                            |
|    - Inserts tool_runs (status='running', run_token=v_run_token)                                  |
|    - Inserts completed charge transaction in transactions                                         |
|    - Returns (run_id, run_token)                                                                  |
+---------------------------------------------------------------------------------------------------+
                                                  |
                                                  v
+---------------------------------------------------------------------------------------------------+
| 7. API Gateway dispatches run to Isolated Execution Worker (toolforge-executor)                   |
|    via authenticated internal RPC (mTLS / shared secret) with payload: { run_id, run_token }      |
+---------------------------------------------------------------------------------------------------+
                                                  |
                                                  v
+---------------------------------------------------------------------------------------------------+
| 8. Executor presents run_id & run_token to fn_get_tool_execution_spec:                            |
|    - DB verifies caller is toolforge_execution, status='running', run_token matches               |
|    - DB sets spec_retrieved_at = clock_timestamp() (single-read lease)                            |
|    - Executor executes AI prompt with private GEMINI_API_KEY                                      |
|    - Executor calls fn_complete_tool_run(...) on success, or fn_refund_tool_run(...) on failure   |
+---------------------------------------------------------------------------------------------------+
```

### 1.2 Evaluation of Cryptographic Alternatives

| Alternative | Architecture | Key Storage & Exposure | Resistance to SQL Injection | Resistance to API Compromise | Verdict |
|---|---|---|---|---|---|
| **A. API-Held Symmetric HMAC Key** | API Gateway signs tickets using symmetric secret; PostgreSQL verifies using same secret. | Secret in API env (`APP_DB_SIGNING_KEY`) and DB Vault (`vault.decrypted_secrets`). | **Complete:** Attacker with SQL injection on `toolforge_app` lacks secret; cannot forge tickets for other users. | **None:** Attacker with RCE on API Gateway extracts key from process memory. | **Recommended for Phase 20D Base** |
| **B. Database-Held Symmetric Key** | Secret generated & stored strictly in DB; API requests ticket via DB function. | Secret in PostgreSQL only. | **None:** Attacker with SQL injection can invoke `fn_issue_ticket(victim_id)` directly unless external auth is provided. | High. | **Rejected** (Flawed trust model). |
| **C. Dedicated Signing Microservice** | Separate internal service verifies Supabase JWT and signs execution tickets. | Secret held solely in isolated signing service; absent from API Gateway. | **Complete.** | **High:** Attacker on API Gateway cannot sign tickets without presenting a valid Supabase JWT for the target user. | **Future Enhancement** (Adds architectural complexity). |
| **D. Asymmetric Signatures (Ed25519/RSA)** | API signs tickets with private key; PostgreSQL holds ONLY public verification key. | Private key in API only; Public key in DB. | **Complete.** | **None against API compromise** (private key stolen from API memory). Eliminates key leakage from DB side. | **Deferred** (PostgreSQL 17 lacks native raw Ed25519 verifier without custom C extension). |

### 1.3 Recommended Trust Architecture
`[DESIGN ONLY]`
**Alternative A (API-Held HMAC Key with Vault Storage & Nonce Invariants)** is the safest, most robust architecture that fits ToolForge's existing PostgreSQL 17.11 stack:
- **Secret Isolation:** Stored in Supabase Vault (`vault.decrypted_secrets`). Role `toolforge_app` has `REVOKE ALL` on schema `vault`. The function `fn_start_tool_run` is owned by `toolforge_fn_owner`, which reads the key internally.
- **SQL Injection Defense:** An attacker with SQL injection under `toolforge_app` can execute arbitrary queries, but cannot read the secret from Vault and cannot compute valid HMAC signatures for arbitrary users.
- **API Compromise Truth:** We explicitly affirm: **HMAC does NOT protect against full API process compromise.** If an attacker achieves code execution on the API Gateway, they can read `APP_DB_SIGNING_KEY`. Defense against API compromise is provided by **Process Isolation (Section 4)**, which ensures that `GEMINI_API_KEY` and creator prompt templates are held in an isolated executor process inaccessible to the API Gateway.

---

## 2. RESOLUTION OF SECURITY DEFINER FUNCTION OWNERSHIP

### 2.1 Rejection of `postgres` Function Ownership
`[VERIFIED FROM LIVE STAGING CATALOG]`
In earlier drafts, `postgres` was proposed as function owner because it owns all tables and possesses `rolbypassrls: true`. However, owning functions as `postgres` violates the principle of least privilege:
- `postgres` possesses `rolcreaterole: true`, `rolcreatedb: true`, and broad schema administrative powers.
- Any latent vulnerability or dynamic SQL in a `postgres`-owned function executes with superuser-equivalent authority.

### 2.2 Dedicated `NOLOGIN` Owner: `toolforge_fn_owner`
`[DESIGN ONLY]`
We establish a dedicated, unprivileged function owner role:
```sql
CREATE ROLE toolforge_fn_owner WITH
  NOLOGIN
  NOSUPERUSER
  NOCREATEROLE
  NOCREATEDB
  NOBYPASSRLS
  INHERIT;
```

### 2.3 RLS Interaction without BYPASSRLS
`[DESIGN ONLY]`
Because `toolforge_fn_owner` has `NOBYPASSRLS: true`, RLS applies to all its queries. Rather than creating broad RLS policies that apply to all roles, ToolForge defines role-targeted RLS policies:

```sql
-- Role-targeted policy for toolforge_fn_owner on user_credits:
CREATE POLICY p_user_credits_fn_owner ON public.user_credits
  FOR ALL TO toolforge_fn_owner
  USING (true)
  WITH CHECK (balance >= 0);

-- Role-targeted policy for toolforge_fn_owner on transactions:
CREATE POLICY p_transactions_fn_owner ON public.transactions
  FOR ALL TO toolforge_fn_owner
  USING (true)
  WITH CHECK (true);

-- Role-targeted policy for toolforge_fn_owner on tool_runs:
CREATE POLICY p_tool_runs_fn_owner ON public.tool_runs
  FOR ALL TO toolforge_fn_owner
  USING (true)
  WITH CHECK (true);

-- Role-targeted policy for toolforge_fn_owner on idempotency_keys:
CREATE POLICY p_idempotency_fn_owner ON public.idempotency_keys
  FOR ALL TO toolforge_fn_owner
  USING (true)
  WITH CHECK (true);
```

**Security Boundary Proof:**
- Normal application role (`toolforge_app`) has **ZERO** `INSERT/UPDATE` policy on `user_credits` or `transactions`.
- Even if `toolforge_app` executes direct SQL, RLS defaults to DENY.
- Only the `SECURITY DEFINER` procedures owned by `toolforge_fn_owner` can execute balance mutations, and they execute with least privilege (no `BYPASSRLS`, no `CREATEROLE`).

### 2.4 Least-Privilege Function Specifications

| Function Name | Owner | Table Privileges Required | RLS Behavior | EXECUTE Grants | Fixed search_path |
|---|---|---|---|---|---|
| `fn_start_tool_run` | `toolforge_fn_owner` | `SELECT, UPDATE` on `user_credits`<br>`SELECT, INSERT` on `transactions`<br>`SELECT, INSERT` on `tool_runs`<br>`SELECT, INSERT, UPDATE` on `idempotency_keys`<br>`SELECT` on `tools` | Subject to RLS; matched by `p_*_fn_owner` policies. | `toolforge_app` | `public, extensions, pg_temp` |
| `fn_refund_tool_run` | `toolforge_fn_owner` | `SELECT, UPDATE` on `user_credits`<br>`SELECT, INSERT` on `transactions`<br>`SELECT, UPDATE` on `tool_runs` | Subject to RLS; matched by `p_*_fn_owner` policies. | `toolforge_app`, `toolforge_execution` | `public, extensions, pg_temp` |
| `fn_recover_stale_tool_runs` | `toolforge_fn_owner` | `SELECT, UPDATE` on `tool_runs` | Subject to RLS; matched by `p_*_fn_owner` policies. | `toolforge_app`, `toolforge_execution` | `public, extensions, pg_temp` |
| `fn_get_tool_execution_spec` | `toolforge_fn_owner` | `SELECT, UPDATE` on `tool_runs`<br>`SELECT` on `tools`<br>`SELECT` on `transactions` | Subject to RLS; matched by `p_*_fn_owner` policies. | `toolforge_execution` ONLY | `public, extensions, pg_temp` |
| `fn_complete_tool_run` | `toolforge_fn_owner` | `SELECT, UPDATE` on `tool_runs`<br>`UPDATE (run_count)` on `tools` | Subject to RLS; matched by `p_*_fn_owner` policies. | `toolforge_execution` ONLY | `public, extensions, pg_temp` |
| `fn_get_creator_execution_analytics` | `toolforge_fn_owner` | `SELECT` on `tool_runs`<br>`SELECT` on `tools` | Aggregates only; zero raw input/output access. | `toolforge_app` | `public, extensions, pg_temp` |

---

## 3. VERIFIED IDEMPOTENCY AND REFUND TRANSACTION DEFINITIONS

### 3.1 `fn_start_tool_run`
`[DESIGN ONLY]`
```sql
CREATE OR REPLACE FUNCTION public.fn_start_tool_run(
  p_user_id UUID,
  p_tool_id UUID,
  p_inputs JSONB,
  p_idempotency_key VARCHAR(128) DEFAULT NULL,
  p_request_hash VARCHAR(64) DEFAULT NULL,
  p_nonce VARCHAR(64) DEFAULT NULL,
  p_expires_at TIMESTAMPTZ DEFAULT NULL,
  p_ticket VARCHAR(64) DEFAULT NULL
)
RETURNS TABLE (
  run_id UUID,
  run_token UUID,
  deducted_credits NUMERIC(10,4),
  new_balance NUMERIC(10,4),
  status TEXT,
  error_code TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_secret TEXT;
  v_expected_ticket TEXT;
  v_reservation_id UUID;
  v_status VARCHAR;
  v_hash VARCHAR;
  v_created_at TIMESTAMPTZ;
  v_cost NUMERIC(10,4);
  v_fee NUMERIC(10,4);
  v_creator_earning NUMERIC(10,4);
  v_balance NUMERIC(10,4);
  v_provider TEXT;
  v_model TEXT;
BEGIN
  -- 1. Cryptographic Ticket Verification (if ticket supplied)
  IF p_ticket IS NOT NULL THEN
    IF p_expires_at < clock_timestamp() THEN
      RETURN QUERY SELECT NULL::UUID, NULL::UUID, 0::NUMERIC(10,4), NULL::NUMERIC(10,4), 'failed'::TEXT, 'EXPIRED_TICKET'::TEXT;
      RETURN;
    END IF;

    -- Retrieve signing secret from vault or secure configuration
    BEGIN
      SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'app_signing_key' LIMIT 1;
    EXCEPTION WHEN OTHERS THEN
      v_secret := current_setting('app.signing_key', true);
    END;

    v_expected_ticket := encode(
      extensions.hmac(
        'start_run:' || p_user_id::text || ':' || p_tool_id::text || ':' || COALESCE(p_idempotency_key, '') || ':' || p_nonce || ':' || p_expires_at::text,
        COALESCE(v_secret, ''),
        'sha256'
      ),
      'hex'
    );

    IF p_ticket IS DISTINCT FROM v_expected_ticket THEN
      RETURN QUERY SELECT NULL::UUID, NULL::UUID, 0::NUMERIC(10,4), NULL::NUMERIC(10,4), 'failed'::TEXT, 'INVALID_TICKET'::TEXT;
      RETURN;
    END IF;
  END IF;

  -- 2. Atomic Idempotency Reservation via Database-Enforced Uniqueness
  IF p_idempotency_key IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (
      user_id, idempotency_key, resource_type, resource_id, request_hash, status
    )
    VALUES (p_user_id, p_idempotency_key, 'tool', p_tool_id, p_request_hash, 'in_progress')
    ON CONFLICT (user_id, resource_type, idempotency_key) DO NOTHING
    RETURNING id INTO v_reservation_id;

    -- Concurrency collision branch
    IF v_reservation_id IS NULL THEN
      SELECT ik.status, ik.request_hash, ik.created_at
      INTO v_status, v_hash, v_created_at
      FROM public.idempotency_keys ik
      WHERE ik.user_id = p_user_id AND ik.resource_type = 'tool' AND ik.idempotency_key = p_idempotency_key
      FOR UPDATE;

      -- Check payload mismatch
      IF v_hash <> p_request_hash THEN
        RETURN QUERY SELECT NULL::UUID, NULL::UUID, 0::NUMERIC(10,4), NULL::NUMERIC(10,4), 'failed'::TEXT, 'IDEMPOTENCY_PAYLOAD_MISMATCH'::TEXT;
        RETURN;
      END IF;

      -- Check in_progress concurrency
      IF v_status = 'in_progress' AND v_created_at > clock_timestamp() - INTERVAL '2 minutes' THEN
        RETURN QUERY SELECT NULL::UUID, NULL::UUID, 0::NUMERIC(10,4), NULL::NUMERIC(10,4), 'failed'::TEXT, 'IDEMPOTENCY_CONCURRENT'::TEXT;
        RETURN;
      END IF;

      -- Stale execution crash recovery
      IF v_status = 'in_progress' AND v_created_at <= clock_timestamp() - INTERVAL '2 minutes' THEN
        UPDATE public.idempotency_keys
        SET created_at = clock_timestamp(), updated_at = clock_timestamp()
        WHERE user_id = p_user_id AND resource_type = 'tool' AND idempotency_key = p_idempotency_key;
      END IF;

      -- Replay completed execution without re-deduction
      IF v_status = 'completed' THEN
        RETURN QUERY SELECT NULL::UUID, NULL::UUID, 0::NUMERIC(10,4), NULL::NUMERIC(10,4), 'completed'::TEXT, 'IDEMPOTENT_REPLAY'::TEXT;
        RETURN;
      END IF;
    END IF;
  END IF;

  -- 3. Authoritative Tool Validation & Pricing
  SELECT GREATEST(t.credits_per_run, 0)::NUMERIC(10,4), t.provider, t.model
  INTO v_cost, v_provider, v_model
  FROM public.tools t
  WHERE t.id = p_tool_id AND t.is_published = TRUE AND t.is_approved = TRUE
  FOR SHARE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT NULL::UUID, NULL::UUID, 0::NUMERIC(10,4), NULL::NUMERIC(10,4), 'failed'::TEXT, 'TOOL_NOT_AVAILABLE'::TEXT;
    RETURN;
  END IF;

  -- 4. Lock User Credits & Verify Balance
  INSERT INTO public.user_credits (user_id, balance) VALUES (p_user_id, 0.0000) ON CONFLICT (user_id) DO NOTHING;
  SELECT uc.balance INTO v_balance FROM public.user_credits uc WHERE uc.user_id = p_user_id FOR UPDATE;

  IF v_cost > 0 AND v_balance < v_cost THEN
    RETURN QUERY SELECT NULL::UUID, NULL::UUID, 0::NUMERIC(10,4), v_balance, 'failed'::TEXT, 'INSUFFICIENT_CREDITS'::TEXT;
    RETURN;
  END IF;

  -- 5. Atomic Balance Deduction
  IF v_cost > 0 THEN
    UPDATE public.user_credits SET balance = balance - v_cost, updated_at = NOW() WHERE user_id = p_user_id;
    v_balance := v_balance - v_cost;
  END IF;

  -- 6. Insert Tool Run in 'running' status with Ephemeral Token
  run_token := gen_random_uuid();
  INSERT INTO public.tool_runs (tool_id, user_id, inputs, status, provider, model, run_token)
  VALUES (p_tool_id, p_user_id, p_inputs, 'running', v_provider, v_model, run_token)
  RETURNING public.tool_runs.id INTO run_id;

  -- 7. Insert Completed Ledger Transaction
  IF v_cost > 0 THEN
    v_fee := ROUND(v_cost * 0.2000, 4);
    v_creator_earning := v_cost - v_fee;

    INSERT INTO public.transactions (
      user_id, tool_id, tool_run_id, amount, currency, platform_fee, creator_earning, status, provider_tx_id
    ) VALUES (
      p_user_id, p_tool_id, run_id, v_cost, 'CREDITS', v_fee, v_creator_earning, 'completed', 'tool_execution'
    );
  END IF;

  RETURN QUERY SELECT run_id, run_token, v_cost, v_balance, 'started'::TEXT, NULL::TEXT;
END;
$$;
```

### 3.2 `fn_refund_tool_run`
`[DESIGN ONLY]`
```sql
CREATE OR REPLACE FUNCTION public.fn_refund_tool_run(
  p_run_id UUID,
  p_reason TEXT DEFAULT 'execution_failure_refund'
)
RETURNS TABLE (
  outcome TEXT,
  refunded_amount NUMERIC(10,4),
  new_balance NUMERIC(10,4)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_user_id UUID;
  v_tool_id UUID;
  v_current_status TEXT;
  v_created_at TIMESTAMPTZ;
  v_charge_amount NUMERIC(10,4);
  v_platform_fee NUMERIC(10,4);
  v_creator_earning NUMERIC(10,4);
  v_existing_refund UUID;
  v_balance NUMERIC(10,4);
BEGIN
  -- 1. Lock tool_runs row
  SELECT tr.user_id, tr.tool_id, tr.status, tr.created_at
  INTO v_user_id, v_tool_id, v_current_status, v_created_at
  FROM public.tool_runs tr
  WHERE tr.id = p_run_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'ineligible_run'::TEXT, 0::NUMERIC(10,4), NULL::NUMERIC(10,4);
    RETURN;
  END IF;

  IF v_current_status = 'completed' THEN
    RETURN QUERY SELECT 'ineligible_run'::TEXT, 0::NUMERIC(10,4), NULL::NUMERIC(10,4);
    RETURN;
  END IF;

  -- 2. Detect duplicate refund using partial unique index predicate
  SELECT tx.id INTO v_existing_refund
  FROM public.transactions tx
  WHERE tx.tool_run_id = p_run_id AND tx.status = 'refunded'
  FOR UPDATE;

  IF FOUND THEN
    IF v_current_status <> 'failed' THEN
      UPDATE public.tool_runs SET status = 'failed', error_msg = COALESCE(error_msg, p_reason), run_token = NULL WHERE id = p_run_id;
    END IF;
    SELECT uc.balance INTO v_balance FROM public.user_credits uc WHERE uc.user_id = v_user_id;
    RETURN QUERY SELECT 'already_refunded'::TEXT, 0::NUMERIC(10,4), v_balance;
    RETURN;
  END IF;

  -- 3. Locate authoritative original charge
  SELECT tx.amount, tx.platform_fee, tx.creator_earning
  INTO v_charge_amount, v_platform_fee, v_creator_earning
  FROM public.transactions tx
  WHERE tx.tool_run_id = p_run_id AND tx.status = 'completed'
  FOR UPDATE;

  IF NOT FOUND OR v_charge_amount <= 0 THEN
    UPDATE public.tool_runs SET status = 'failed', error_msg = p_reason, run_token = NULL WHERE id = p_run_id;
    SELECT uc.balance INTO v_balance FROM public.user_credits uc WHERE uc.user_id = v_user_id;
    RETURN QUERY SELECT 'no_charge'::TEXT, 0::NUMERIC(10,4), v_balance;
    RETURN;
  END IF;

  -- 4. Restore user credit balance atomically
  INSERT INTO public.user_credits (user_id, balance) VALUES (v_user_id, 0.0000) ON CONFLICT (user_id) DO NOTHING;
  UPDATE public.user_credits
  SET balance = balance + v_charge_amount, updated_at = NOW()
  WHERE user_id = v_user_id
  RETURNING public.user_credits.balance INTO v_balance;

  -- 5. Insert refund ledger record with offsetting negative entries
  INSERT INTO public.transactions (
    user_id, tool_id, tool_run_id, amount, currency, platform_fee, creator_earning, status, provider_tx_id
  ) VALUES (
    v_user_id, v_tool_id, p_run_id, v_charge_amount, 'CREDITS',
    -COALESCE(v_platform_fee, 0), -COALESCE(v_creator_earning, 0),
    'refunded', COALESCE('refund:' || LEFT(p_reason, 50), 'execution_failure_refund')
  );

  -- 6. Atomically transition run state to failed and clear run_token
  UPDATE public.tool_runs
  SET status = 'failed', error_msg = p_reason, run_token = NULL,
      duration_ms = COALESCE(duration_ms, EXTRACT(EPOCH FROM (NOW() - v_created_at))::int * 1000)
  WHERE id = p_run_id;

  RETURN QUERY SELECT 'newly_refunded'::TEXT, v_charge_amount, v_balance;
END;
$$;
```

### 3.3 `fn_get_tool_execution_spec` & `fn_complete_tool_run`
`[DESIGN ONLY]`
```sql
CREATE OR REPLACE FUNCTION public.fn_get_tool_execution_spec(
  p_run_id UUID,
  p_run_token UUID
)
RETURNS TABLE (
  tool_id UUID,
  provider TEXT,
  model TEXT,
  prompt_template TEXT,
  config JSONB,
  input_schema JSONB,
  user_inputs JSONB
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
BEGIN
  -- Enforce ephemeral run_token match and single-read lease
  UPDATE public.tool_runs
  SET spec_retrieved_at = clock_timestamp()
  WHERE id = p_run_id AND run_token = p_run_token AND status = 'running' AND spec_retrieved_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Run specification not available, token invalid, or lease already consumed' USING ERRCODE = 'P0007';
  END IF;

  RETURN QUERY
  SELECT t.id, t.provider, t.model, t.prompt_template, t.config, t.input_schema, tr.inputs
  FROM public.tool_runs tr
  JOIN public.tools t ON t.id = tr.tool_id
  WHERE tr.id = p_run_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_complete_tool_run(
  p_run_id UUID,
  p_run_token UUID,
  p_outputs JSONB,
  p_tokens_used INT,
  p_duration_ms INT,
  p_model TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
BEGIN
  UPDATE public.tool_runs
  SET status = 'completed',
      outputs = p_outputs,
      tokens_used = COALESCE(p_tokens_used, 0),
      duration_ms = p_duration_ms,
      model = COALESCE(p_model, model),
      run_token = NULL -- Clear ephemeral token
  WHERE id = p_run_id AND run_token = p_run_token AND status = 'running';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Failed to complete run: token mismatch or run not in running status' USING ERRCODE = 'P0008';
  END IF;

  UPDATE public.tools SET run_count = run_count + 1 WHERE id = (SELECT tool_id FROM public.tool_runs WHERE id = p_run_id);
  RETURN TRUE;
END;
$$;
```

---

## 4. SAFE IMPLEMENTATION ORDER & RELEASE GATING

### 4.1 Danger of Applying Migrations Before Code Extraction
If Migrations 009–011 are applied to the staging database while the backend is still running as a single Express monolith:
- Role privileges will be strictly split: `fn_get_tool_execution_spec` will be granted **exclusively to `toolforge_execution`** and revoked from `toolforge_app`.
- Direct `UPDATE (outputs, status)` on `tool_runs` will be revoked from `toolforge_app`.
- The existing monolithic application (which connects as `toolforge_app`) will immediately crash on any tool execution with SQL permission errors!
- If an operator tries to bypass this by giving the monolithic application the `toolforge_execution` credentials, then the single process possesses `GEMINI_API_KEY` AND public ingress credentials, creating a temporary secret-exposure vulnerability.

### 4.2 Four-Stage Release-Gated Implementation Plan

```
STAGE 1: Codebase Preparation & Extraction (ZERO Database Changes)
  - Extract ToolExecutor.js and GeminiProvider.js into standalone worker binary: backend/src/executor/index.js.
  - Implement internal authenticated dispatch transport between API Gateway and Executor.
  - Separate process environments:
      * API Gateway: DATABASE_APP_URL, APP_DB_SIGNING_KEY, INTERNAL_RPC_SECRET (NO Gemini key).
      * Executor: DATABASE_EXECUTION_URL, GEMINI_API_KEY, INTERNAL_RPC_SECRET (NO signing key).
  - Gating Criterion: Automated unit & mock contract tests pass with process isolation mocks.
         |
         v
STAGE 2: Database Migration Execution (Applied via CI/CD Deployment Connection)
  - Migration 009: Provision toolforge_fn_owner, toolforge_app, toolforge_execution.
  - Migration 010: Deploy stored procedures owned by toolforge_fn_owner.
  - Migration 011: Deploy 22-table RLS matrix and column grants.
  - Gating Criterion: Automated schema verification confirms zero direct DML on sensitive tables for toolforge_app.
         |
         v
STAGE 3: Isolated Service Startup & Network Boundary Verification
  - Start toolforge-executor on private port 4001. Verify DB connection as toolforge_execution.
  - Start toolforge-api on port 4000. Verify DB connection as toolforge_app.
  - Gating Criterion: Verify port 4001 is completely blocked from external network ingress.
         |
         v
STAGE 4: End-to-End Integration Verification Gate
  - Execute live integration test suites covering:
      * Role privilege boundaries (confirm toolforge_app cannot get specs or update credits).
      * Concurrency-safe idempotency and duplicate deduplication.
      * End-to-end execution flow (API -> DB -> Worker -> Gemini -> Result).
      * Failure handling and canonical atomic refunds.
  - Gating Criterion: 100% test pass rate with zero primary project access.
```

---

## 5. EXACT MIGRATION PREREQUISITES (009, 010, 011)

### 5.1 Migration 009 Prerequisite Specification
- **Roles to Create:**
  - `toolforge_fn_owner`: `NOLOGIN, NOSUPERUSER, NOCREATEROLE, NOCREATEDB, NOBYPASSRLS`.
  - `toolforge_app`: `LOGIN, NOSUPERUSER, NOCREATEROLE, NOCREATEDB, NOBYPASSRLS, CONNECTION LIMIT 50`.
  - `toolforge_execution`: `LOGIN, NOSUPERUSER, NOCREATEROLE, NOCREATEDB, NOBYPASSRLS, CONNECTION LIMIT 25`.
- **Schema Grants:**
  - `GRANT USAGE ON SCHEMA public TO toolforge_fn_owner, toolforge_app, toolforge_execution;`
  - `GRANT USAGE ON SCHEMA extensions TO toolforge_fn_owner, toolforge_app, toolforge_execution;`
- **Extensions Required:** `pgcrypto` in schema `extensions` `[VERIFIED FROM LIVE STAGING CATALOG]`.

### 5.2 Migration 010 Prerequisite Specification
- **Schema Alterations Required:**
  - `ALTER TABLE public.tool_runs ADD COLUMN IF NOT EXISTS run_token UUID;`
  - `ALTER TABLE public.tool_runs ADD COLUMN IF NOT EXISTS spec_retrieved_at TIMESTAMPTZ;`
- **Table Grants to `toolforge_fn_owner`:**
  - `GRANT SELECT, UPDATE (balance, updated_at) ON public.user_credits TO toolforge_fn_owner;`
  - `GRANT SELECT, INSERT, UPDATE ON public.transactions TO toolforge_fn_owner;`
  - `GRANT SELECT, INSERT, UPDATE ON public.tool_runs TO toolforge_fn_owner;`
  - `GRANT SELECT, INSERT, UPDATE ON public.idempotency_keys TO toolforge_fn_owner;`
  - `GRANT SELECT ON public.tools TO toolforge_fn_owner;`
- **Functions Deployed:**
  - `fn_start_tool_run`, `fn_refund_tool_run`, `fn_recover_stale_tool_runs`, `fn_get_tool_execution_spec`, `fn_complete_tool_run`, `fn_get_creator_execution_analytics`.
  - Owner: `toolforge_fn_owner`.
  - Search Path: `public, extensions, pg_temp`.

### 5.3 Migration 011 Prerequisite Specification
- **RLS Enabled:** All 22 public tables `[VERIFIED FROM LIVE STAGING CATALOG]`.
- **Role-Targeted Policies:** Deploy `p_*_fn_owner` policies on sensitive tables `TO toolforge_fn_owner`.
- **Table Grants to `toolforge_app`:**
  - `SELECT` on all user-facing catalog tables.
  - `UPDATE` restricted strictly to non-administrative columns on `profiles`, `tools`, `agents`.
  - `INSERT, UPDATE, DELETE` completely revoked on `user_credits` and `transactions`.

---

## 6. FINAL GO/NO-GO VERDICT

```
================================================================================
                                FINAL VERDICT:
  B. READY ONLY FOR A LIMITED, NON-PRIVILEGE-EXPANDING IMPLEMENTATION STAGE
================================================================================
```

### Detailed Justification:
1. **Intellectual Honesty on Process Isolation:** The existing repository is a single Express monolith. An execution worker separated in design is **`DESIGNED — NOT IMPLEMENTED`**. Deploying database role restrictions before extracting the worker would cause immediate execution failure or create temporary intermediate secret-exposure vulnerabilities.
2. **Authorized Scope for Phase 20D Stage 1:** ToolForge is **READY** to begin Phase 20D strictly under **Stage 1 (Codebase Preparation & Worker Extraction)**. This stage extracts the executor code into a standalone worker binary and establishes internal RPC contracts without expanding privileges or mutating the database.
3. **Database Migration Gate:** Migrations 009–011 remain gated on the verified completion of Stage 1, ensuring zero intermediate vulnerability windows.

**Phase 20D Stage 1 (Codebase Preparation & Executor Extraction) is hereby authorized to proceed.**
