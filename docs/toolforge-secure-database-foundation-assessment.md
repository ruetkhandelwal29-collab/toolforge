# ToolForge — Milestone A: Consolidated Secure Database Foundation Assessment

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Milestone:** A — Secure Database Foundation  
**Mode:** STRICT SOURCE-ONLY INVESTIGATION  
**Assessment Date:** November 23, 2026  
**Status:** COMPLETE  

---

## 1. Executive Summary

### 1.1 Objective and Context
ToolForge is an enterprise AI marketplace and autonomous runtime platform leveraging a dual-process architecture (Express API on port 4000 and isolated code execution runtime on port 4001) backed by PostgreSQL 16 on Supabase (`eprbvagxxbkxwozgedkx`). 

The objective of **Milestone A (Consolidated Secure Database Foundation Assessment)** is to execute an exhaustive, source-level security and architectural assessment of the database foundation (Migrations `001` through `009`, seed files, migration runner `backend/scripts/migrate.js`, and offline verification suites). This audit establishes the exact remaining work, architectural blockers, and prerequisite staging validations required to safely establish the secure database baseline before advancing to functional beta operations.

### 1.2 Executive Verdict: IMPLEMENTATION BLOCKED

Based on rigorous static source analysis and execution of offline test suites (121/121 migration and routine invariant tests passing), the current database foundation is **IMPLEMENTATION BLOCKED**. 

While the static SQL hardening of Migration `009` and the defensive controls of `backend/scripts/migrate.js` are exceptionally thorough and mature, three critical P0 blockers and three high-priority P1 gaps prevent safe staging execution and runtime startup:

1. **Unresolved `toolforge_migrator` Credential Lifecycle & Runner Disconnect (P0):** Migration `009` provisions `toolforge_migrator` with `LOGIN PASSWORD NULL`. In PostgreSQL 16 over TCP port 5432, password authentication is impossible without an out-of-band password provisioning mechanism. The runner `migrate.js` halts after Migration `009` requiring an authenticated connection as `toolforge_migrator`, but possesses zero configuration logic or credential pathways to ingest or authenticate as `toolforge_migrator`.
2. **API Runtime Startup Deadlock (`DATABASE_APP_URL` vs Role Provisioning) (P0):** The API runtime enforces fail-closed isolation via `backend/src/config/env.js`, rejecting any connection using privileged `DATABASE_URL` in staging and requiring `DATABASE_APP_URL` (connecting as `toolforge_app`). However, `toolforge_app` cannot be provisioned or granted table access until Migration `009` runs, and `.env.staging` cannot be populated with `DATABASE_APP_URL` until passwords are generated. This causes immediate runtime startup and integration test failure.
3. **Migration 009 Part 8 Rejection of Runner Role Switching (P0):** Part 8 of Migration `009` explicitly revokes `postgres` membership from `toolforge_migrator` (`REVOKE toolforge_migrator FROM postgres GRANTED BY CURRENT_USER RESTRICT;`). Consequently, the migration runner cannot utilize `SET ROLE toolforge_migrator` within the existing `postgres` connection for post-009 migrations without retaining `SET` clearance.
4. **Seed File Coupled in Migration Registry (P1):** `backend/seeds/001_categories.sql` is hardcoded into `MIGRATION_REGISTRY` in `backend/scripts/migrate.js`, conflating mutable DML seed data with immutable DDL migrations and creating a duplicate `001` prefix with `001_initial_schema.sql`.
5. **Financial Refund Uniqueness Asymmetry (P1):** Migration `007` created a partial unique index on `transactions(tool_run_id)` for refunds, but omitted a corresponding unique index on `transactions(agent_run_id)`, exposing agent run refunds to duplicate disbursement risks.
6. **Default ACL Coverage Gap for `toolforge_migrator` (P1):** Migration `008` neutralized default privileges for role `postgres`, but neither `008` nor `009` establishes `ALTER DEFAULT PRIVILEGES FOR ROLE toolforge_migrator REVOKE ALL ON TABLES FROM anon, authenticated, PUBLIC;`. Any future table created by `toolforge_migrator` risks falling back to public default privileges.

---

## 2. Complete Migration Inventory (001–009 + Seeds)

The ToolForge migration history consists of 11 migration scripts in `backend/migrations/` and 1 seed script in `backend/seeds/` registered in `MIGRATION_REGISTRY`. All files exist, are non-empty, and were verified via cryptographic SHA-256 hashing.

### 2.1 Master Inventory Table

| Seq | Migration File | Relative Path | Bytes | Lines | SHA-256 Checksum | Rollback Script | Idempotent | Stage |
|---|---|---|---|---|---|---|---|---|
| 1 | `001_initial_schema.sql` | `backend/migrations/001_initial_schema.sql` | 4,847 | 128 | `c143299fe1a0032b77f5e3bf4487ce9619ae341684b3c747b1b992d9e5c0c12a` | None | Yes (`IF NOT EXISTS`) | `pre-009` |
| 2 | `001_categories.sql` | `backend/seeds/001_categories.sql` | 1,361 | 14 | `aaf4d5c7af0d96f7312f24a658b257f591aadd1f699e67ee64d422d045dfb676` | None | Yes (`ON CONFLICT`) | `pre-009` |
| 3 | `002_indexes.sql` | `backend/migrations/002_indexes.sql` | 1,043 | 15 | `1f0328acfe25dfe631c7a30f46569ced4a0a08f3ebdca8f554f50fc3d9935dbd` | None | Yes (`IF NOT EXISTS`) | `pre-009` |
| 4 | `002b_workflows_schema.sql` | `backend/migrations/002b_workflows_schema.sql` | 3,449 | 70 | `ed87b88d7d8f03aac7c0aa2855aaadcdba07391bf5bc4c15b183680a293904eb` | None | Yes (`IF NOT EXISTS`) | `pre-009` |
| 5 | `002c_audit_logs.sql` | `backend/migrations/002c_audit_logs.sql` | 897 | 20 | `4007b257a909bf6d04185c54143030eab8ace789fa2aca7f2059cf5bcfb2c614` | None | Yes (`IF NOT EXISTS`) | `pre-009` |
| 6 | `003_agents_schema.sql` | `backend/migrations/003_agents_schema.sql` | 7,696 | 128 | `e827002a21ded39759ddbeb5148821c4b5a8e6546dead930c3758d5aa8e73583` | None | Yes (`IF NOT EXISTS`) | `pre-009` |
| 7 | `004_agent_runs_budget_reservations.sql` | `backend/migrations/004_agent_runs_budget_reservations.sql` | 634 | 14 | `6ad2fbae41fd62e165aa1efc7bd2135636c474d96f8412aa1371d2c041e5aced` | None | Yes (`ADD COLUMN IF NOT EXISTS`) | `pre-009` |
| 8 | `005_creator_applications_and_moderation.sql` | `backend/migrations/005_creator_applications_and_moderation.sql` | 1,770 | 41 | `b76c766dd457504615baf6b0a0a872d8c2f1e2e027f66f71a23faaf1f6e20abe` | None | Yes (`IF NOT EXISTS`, `DO $$`) | `pre-009` |
| 9 | `006_idempotency_keys.sql` | `backend/migrations/006_idempotency_keys.sql` | 1,406 | 30 | `c8d56fa2faec8ecedb0a07ad1cc5aa1e06c698c2fce04ce0152d785c504b387f` | None | Yes (`IF NOT EXISTS`) | `pre-009` |
| 10 | `007_refund_uniqueness.sql` | `backend/migrations/007_refund_uniqueness.sql` | 555 | 10 | `4e6dc85b5b5b7b123c2733401cd50d46402eea822d98ec5a255eec87cad1aebc` | None | Yes (`IF NOT EXISTS`) | `pre-009` |
| 11 | `008_enable_rls_and_revoke_public_api.sql` | `backend/migrations/008_enable_rls_and_revoke_public_api.sql` | 5,599 | 85 | `e87cff3a6d1111a44cdf6078845c5e7b52e570ff3acc9531fde8c4417020fe2d` | None | Yes (`IF EXISTS`, `REVOKE`) | `pre-009` |
| 12 | `009_bootstrap_roles_and_transfer_ownership.sql` | `backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql` | 115,597 | 2,336 | `b4e82ee053ffb36efbf906b867873f5ac280f23f45b275e0cab55f0f68388f85` | None | Yes (`DO $$` blocks) | `009-bootstrap` |

---

### 2.2 Individual Migration Detail & Object Mappings

#### Migration 001: Initial Schema (`001_initial_schema.sql`)
- **Target Schema:** `public`
- **Extensions Created:** `pgcrypto` (`CREATE EXTENSION IF NOT EXISTS "pgcrypto"`)
- **Tables Created (10):**
  1. `profiles`: UUID PK (`id`), `username` (UNIQUE), `full_name`, `avatar_url`, `bio`, `role` (CHECK: `'user' | 'creator' | 'admin'`), `is_active`, `created_at`, `updated_at`.
  2. `categories`: SERIAL PK (`id`), `name` (UNIQUE), `slug` (UNIQUE), `description`, `icon`, `sort_order`, `created_at`.
  3. `tools`: UUID PK (`id`), `creator_id` (FK `profiles(id)` ON DELETE CASCADE), `category_id` (FK `categories(id)` ON DELETE SET NULL), `name`, `slug` (UNIQUE), `description`, `long_description`, `thumbnail_url`, `tool_type` (CHECK: `'text' | 'image' | 'audio' | 'video' | 'other'`), `provider`, `model`, `prompt_template`, `input_schema`, `output_type`, `pricing_type` (CHECK: `'free' | 'paid' | 'credits'`), `price_per_run`, `credits_per_run`, `is_published`, `is_featured`, `is_approved`, `run_count`, `avg_rating`, `review_count`, `config`, timestamps.
  4. `tool_runs`: UUID PK (`id`), `tool_id` (FK `tools(id)` ON DELETE CASCADE), `user_id` (FK `profiles(id)` ON DELETE CASCADE), `inputs`, `outputs`, `status` (CHECK: `'pending' | 'running' | 'completed' | 'failed'`), `provider`, `model`, `tokens_used`, `duration_ms`, `error_msg`, `created_at`.
  5. `favorites`: SERIAL PK (`id`), `user_id` (FK `profiles(id)` ON DELETE CASCADE), `tool_id` (FK `tools(id)` ON DELETE CASCADE), `created_at`, UNIQUE(`user_id`, `tool_id`).
  6. `reviews`: UUID PK (`id`), `tool_id` (FK `tools(id)` ON DELETE CASCADE), `user_id` (FK `profiles(id)` ON DELETE CASCADE), `rating` (CHECK 1..5), `body`, `is_visible`, timestamps, UNIQUE(`tool_id`, `user_id`).
  7. `transactions`: UUID PK (`id`), `user_id` (FK `profiles(id)` ON DELETE SET NULL), `tool_id` (FK `tools(id)` ON DELETE SET NULL), `tool_run_id` (FK `tool_runs(id)` ON DELETE SET NULL), `amount`, `currency`, `platform_fee`, `creator_earning`, `status` (CHECK: `'pending' | 'completed' | 'refunded' | 'failed'`), `provider_tx_id`, `created_at`.
  8. `user_credits`: SERIAL PK (`id`), `user_id` (FK `profiles(id)` ON DELETE CASCADE UNIQUE), `balance` (CHECK >= 0), `updated_at`.
  9. `reports`: UUID PK (`id`), `reporter_id` (FK `profiles(id)` ON DELETE CASCADE), `target_type` (CHECK: `'tool' | 'review' | 'user'`), `target_id`, `reason`, `status` (CHECK: `'open' | 'resolved' | 'dismissed'`), `created_at`.
  10. `notifications`: UUID PK (`id`), `user_id` (FK `profiles(id)` ON DELETE CASCADE), `type`, `payload`, `is_read`, `created_at`.
- **Sequences Created (3):** `categories_id_seq`, `favorites_id_seq`, `user_credits_id_seq` (implicitly created via `SERIAL`).
- **RLS Status:** Disabled initially; later enabled in Migration 008.
- **Grants:** PostgreSQL default engine grants (PUBLIC read/write prior to 008).

#### Seed: Categories (`001_categories.sql`)
- **Target Schema:** `public`
- **Tables Affected:** `categories`
- **Operation:** `INSERT INTO categories ... ON CONFLICT (slug) DO UPDATE`. Seeds 8 core categories (`Development`, `Productivity`, `Marketing`, `Design`, `Data & Analytics`, `Writing`, `Audio & Video`, `Business`).
- **Defect:** Registered in `MIGRATION_REGISTRY` in `migrate.js` rather than being handled as an independent seed script.

#### Migration 002: Indexes (`002_indexes.sql`)
- **Target Schema:** `public`
- **Indexes Created (10):**
  - `idx_tools_creator_id`, `idx_tools_category_id`, `idx_tools_slug`, `idx_tools_tool_type`, `idx_tools_pricing_type`
  - `idx_tool_runs_user_id`, `idx_tool_runs_tool_id`, `idx_tool_runs_status`
  - `idx_transactions_user_id`, `idx_transactions_status`

#### Migration 002b: Workflows Schema (`002b_workflows_schema.sql`)
- **Target Schema:** `public`
- **Tables Created (4):**
  11. `workflows`: UUID PK (`id`), `user_id` (FK `profiles(id)` ON DELETE CASCADE), `name`, `description`, `status` (CHECK: `'draft' | 'published' | 'disabled' | 'archived'`), `trigger_type` (CHECK: `'manual' | 'schedule' | 'webhook'`), `trigger_config`, `cost_credits`, timestamps.
  12. `workflow_steps`: UUID PK (`id`), `workflow_id` (FK `workflows(id)` ON DELETE CASCADE), `step_order`, `tool_id` (FK `tools(id)` ON DELETE CASCADE), `custom_prompt`, `config`, `created_at`.
  13. `workflow_runs`: UUID PK (`id`), `workflow_id` (FK `workflows(id)` ON DELETE CASCADE), `user_id` (FK `profiles(id)` ON DELETE CASCADE), `status` (CHECK: `'pending' | 'running' | 'completed' | 'failed' | 'cancelled'`), `inputs`, `outputs`, `duration_ms`, `error_msg`, `cost_credits`, timestamps.
  14. `workflow_step_runs`: UUID PK (`id`), `workflow_run_id` (FK `workflow_runs(id)` ON DELETE CASCADE), `step_id` (FK `workflow_steps(id)` ON DELETE CASCADE), `tool_run_id` (FK `tool_runs(id)` ON DELETE SET NULL), `status` (CHECK: `'pending' | 'running' | 'completed' | 'failed' | 'skipped'`), `inputs`, `outputs`, `duration_ms`, `error_msg`, timestamps.
- **Indexes Created (7):** Covering workflow user, status, runs, and step runs.

#### Migration 002c: Audit Logs (`002c_audit_logs.sql`)
- **Target Schema:** `public`
- **Tables Created (1):**
  15. `audit_logs`: UUID PK (`id`), `user_id` (FK `profiles(id)` ON DELETE SET NULL), `event_type`, `resource_type`, `resource_id`, `details`, `ip_address`, `user_agent`, `created_at`.
- **Indexes Created (4):** Covering user, event type, resource type/id, and timestamp.

#### Migration 003: Agents Schema (`003_agents_schema.sql`)
- **Target Schema:** `public`
- **Tables Created (4):**
  16. `agents`: UUID PK (`id`), `creator_id` (FK `profiles(id)` ON DELETE CASCADE), `name`, `slug` (UNIQUE), `description`, `system_prompt`, `avatar_url`, `provider`, `model`, `pricing_type`, `credits_per_run`, `max_steps`, `max_budget_credits`, `is_published`, `is_approved`, `is_featured`, `status` (CHECK: `'draft' | 'published' | 'disabled' | 'archived'`), `run_count`, `config`, timestamps.
  17. `agent_capabilities`: UUID PK (`id`), `agent_id` (FK `agents(id)` ON DELETE CASCADE), `capability_type` (CHECK: `'tool' | 'workflow'`), `tool_id` (FK `tools(id)` ON DELETE CASCADE), `workflow_id` (FK `workflows(id)` ON DELETE CASCADE), `label`, `description`, `is_enabled`, `created_at`, with constraint `chk_agent_cap_target`.
  18. `agent_runs`: UUID PK (`id`), `agent_id` (FK `agents(id)` ON DELETE CASCADE), `user_id` (FK `profiles(id)` ON DELETE CASCADE), `goal`, `status` (CHECK: `'pending' | 'running' | 'completed' | 'failed' | 'cancelled' | 'timeout'`), `agent_snapshot`, `final_result`, `error_msg`, `steps_count`, `credits_total`, `tokens_used`, timestamps.
  19. `agent_run_steps`: UUID PK (`id`), `agent_run_id` (FK `agent_runs(id)` ON DELETE CASCADE), `step_order`, `step_type` (CHECK: `'planning' | 'tool_call' | 'workflow_call' | 'final_answer'`), `capability_id` (FK `agent_capabilities(id)` ON DELETE SET NULL), `tool_run_id` (FK `tool_runs(id)` ON DELETE SET NULL), `workflow_run_id` (FK `workflow_runs(id)` ON DELETE SET NULL), `thought`, `action_input`, `action_output`, `status`, `error_msg`, `tokens_used`, `duration_ms`, `credits_charged`, timestamps, UNIQUE(`agent_run_id`, `step_order`).
- **Altered Tables:** `transactions` (adds `agent_id` FK `agents(id)`, `agent_run_id` FK `agent_runs(id)`).
- **Indexes Created (13):** Partial unique indexes on capabilities, lookup indexes for runs, steps, and transactions.

#### Migration 004: Agent Runs Budget Reservations (`004_agent_runs_budget_reservations.sql`)
- **Target Schema:** `public`
- **Altered Tables:** `agent_runs` (adds `budget_reserved_cents` INT DEFAULT 0 CHECK >= 0, `budget_reserved_at` TIMESTAMPTZ, `budget_released_at` TIMESTAMPTZ).
- **Indexes Created (1):** Partial index `idx_agent_runs_reserved_active` WHERE `budget_released_at IS NULL AND budget_reserved_cents > 0`.

#### Migration 005: Creator Applications and Moderation (`005_creator_applications_and_moderation.sql`)
- **Target Schema:** `public`
- **Tables Created (1):**
  20. `creator_applications`: UUID PK (`id`), `user_id` (FK `profiles(id)` ON DELETE CASCADE), `portfolio_url`, `experience`, `reason`, `status` (CHECK: `'pending' | 'approved' | 'rejected'`), `admin_notes`, `reviewed_by` (FK `profiles(id)` ON DELETE SET NULL), `reviewed_at`, timestamps.
- **Altered Tables:** `agents` (updates CHECK constraint on status to include `'rejected'`).
- **Indexes Created (3):** Covering user, status, and reviewer.

#### Migration 006: Idempotency Keys (`006_idempotency_keys.sql`)
- **Target Schema:** `public`
- **Tables Created (1):**
  21. `idempotency_keys`: UUID PK (`id`), `key` (UNIQUE), `user_id` (FK `profiles(id)` ON DELETE CASCADE), `action`, `request_params`, `response_code`, `response_body`, `created_at`, `expires_at`.
- **Indexes Created (2):** `idx_idempotency_keys_user_action`, `idx_idempotency_keys_expires_at`.

#### Migration 007: Refund Uniqueness (`007_refund_uniqueness.sql`)
- **Target Schema:** `public`
- **Indexes Created (1):**
  - `idx_transactions_tool_run_refund` UNIQUE ON `transactions(tool_run_id)` WHERE `status = 'refunded' AND tool_run_id IS NOT NULL`.
- **Defect:** Omitted `agent_run_id` refund uniqueness partial index.

#### Migration 008: Database Security Hardening & PostgREST Shielding (`008_enable_rls_and_revoke_public_api.sql`)
- **Target Schema:** `public`
- **Controls Applied:**
  1. Enables Row Level Security on all 22 public tables: `agent_capabilities`, `agent_run_steps`, `agent_runs`, `agents`, `audit_logs`, `categories`, `creator_applications`, `favorites`, `idempotency_keys`, `notifications`, `profiles`, `reports`, `reviews`, `schema_migrations`, `tool_runs`, `tools`, `transactions`, `user_credits`, `workflow_runs`, `workflow_step_runs`, `workflow_steps`, `workflows`.
  2. Zero permissive RLS policies created (enforcing strict default-deny for PostgREST).
  3. Revokes ALL privileges on all tables, sequences, and routines in `public` from `anon`, `authenticated`, and `PUBLIC`.
  4. Neutralizes global and schema-level default privileges for role `postgres` (revoking default grants to `anon`, `authenticated`, and `PUBLIC`).
  5. Emits `NOTIFY pgrst, 'reload schema';`.

#### Migration 009: Bootstrap Roles, Domain Schemas & Ownership Transfer (`009_bootstrap_roles_and_transfer_ownership.sql`)
- Detailed in Section 3 below.

---

## 3. Deep Static Review of Migration 009

Migration `009_bootstrap_roles_and_transfer_ownership.sql` is a 2,336-line, defense-in-depth SQL script structured into 9 discrete parts. It is executed within an atomic transaction managed by `backend/scripts/migrate.js`.

### 3.1 Area A: Role Provisioning & Credential Lifecycle (Part 2)
1. **Roles Provisioned (8 total):**
   - **Login Roles:**
     - `toolforge_migrator` (`LOGIN INHERIT PASSWORD NULL`)
     - `toolforge_app` (`LOGIN NOINHERIT PASSWORD NULL`)
     - `toolforge_recovery` (`LOGIN NOINHERIT PASSWORD NULL`)
     - `toolforge_signer` (`LOGIN NOINHERIT PASSWORD NULL`)
   - **NoLogin Domain Schema Owners:**
     - `toolforge_id_owner` (`NOLOGIN NOINHERIT PASSWORD NULL`)
     - `toolforge_fin_owner` (`NOLOGIN NOINHERIT PASSWORD NULL`)
     - `toolforge_exec_owner` (`NOLOGIN NOINHERIT PASSWORD NULL`)
     - `toolforge_rec_owner` (`NOLOGIN NOINHERIT PASSWORD NULL`)
2. **PostgreSQL 16 Role Safety:**
   - Script enforces `SET LOCAL createrole_self_grant = ''` to prevent unintended self-grants when `postgres` executes `CREATE ROLE`.
   - All roles are provisioned with `PASSWORD NULL` to guarantee zero hardcoded secrets in source code.
3. **The `pg_authid` Privilege Limitation:**
   - In Part 1.1 (lines 204–215), the pre-flight check detects whether `has_table_privilege(current_user, 'pg_catalog.pg_authid', 'SELECT')` is true.
   - On managed Supabase, `postgres` is not a superuser and does not have SELECT on `pg_authid`. The script safely handles this by falling back to `pg_roles` inspection (which displays `rolpassword = '********'`) and issuing a catalog NOTICE.

### 3.2 Area B: Domain Schemas (Part 4)
1. **Domain Schemas Created (4 total):**
   - `app_identity` (Owner: `toolforge_id_owner`)
   - `app_finance` (Owner: `toolforge_fin_owner`)
   - `app_execution` (Owner: `toolforge_exec_owner`)
   - `app_recovery` (Owner: `toolforge_rec_owner`)
2. **Schema Privilege Boundaries:**
   - Revokes ALL ON SCHEMA from `PUBLIC`, `anon`, `authenticated`.
   - Grants `USAGE, CREATE ON SCHEMA` to `toolforge_migrator` so the migrator role can create and manage future domain objects.
   - Domain owners hold exclusive ownership of their respective domain schemas.

### 3.3 Area C: Table and Sequence Ownership (Parts 5 & 6)
1. **Application Tables Transferred (21 total):**
   - Transferred to `toolforge_migrator`: `agent_capabilities`, `agent_run_steps`, `agent_runs`, `agents`, `audit_logs`, `categories`, `creator_applications`, `favorites`, `idempotency_keys`, `notifications`, `profiles`, `reports`, `reviews`, `tool_runs`, `tools`, `transactions`, `user_credits`, `workflow_runs`, `workflow_step_runs`, `workflow_steps`, `workflows`.
   - Table `public.schema_migrations` is intentionally excluded and remains owned by `postgres`.
2. **Sequence Ownership & Dependency Verification (Part 6):**
   - Part 6 enforces rigorous catalog dependency checks on the 3 SERIAL sequences:
     - `categories_id_seq` → `public.categories`
     - `favorites_id_seq` → `public.favorites`
     - `user_credits_id_seq` → `public.user_credits`
   - Explicitly verifies that:
     - Dependency count in `pg_depend` (deptype `'a'` or `'i'`) is exactly 1.
     - Referenced parent object has `relkind = 'r'` (normal table) or `'p'` (partitioned table).
     - Parent namespace is strictly `'public'`.
     - Parent table name matches the expected mapping.
     - Parent table owner is strictly `toolforge_migrator`.
     - Sequence owner is strictly `toolforge_migrator` (either auto-transferred by parent table change or explicitly via fallback `ALTER SEQUENCE`).

### 3.4 Area D: Privilege Revocations & Default ACLs (Parts 3, 4, 8)
1. **Temporary SET Privilege Architecture:**
   - In Part 3, `postgres` grants temporary `SET` privilege on the 5 owner roles to `postgres`:
     `GRANT toolforge_migrator, toolforge_id_owner, toolforge_fin_owner, toolforge_exec_owner, toolforge_rec_owner TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;`
   - This enables `postgres` to execute `SET ROLE` inside the script to adopt and authorize schemas cleanly.
2. **Clean Revocation (Part 8):**
   - In Part 8, `postgres` strips these temporary grants:
     `REVOKE toolforge_migrator, toolforge_id_owner, toolforge_fin_owner, toolforge_exec_owner, toolforge_rec_owner FROM postgres GRANTED BY CURRENT_USER RESTRICT;`
   - Scoped strictly by `GRANTED BY CURRENT_USER` so managed platform memberships (e.g. `supabase_admin`) are completely unaffected.

### 3.5 Area E: RLS and Migration Tracking Hardening (Part 7)
1. **Schema Migrations Table Alterations:**
   - Adds `checksum VARCHAR(64)` column to `public.schema_migrations`.
   - Grants `SELECT, INSERT ON public.schema_migrations TO toolforge_migrator`.
   - Verifies `relrowsecurity = TRUE` and `relforcerowsecurity = FALSE`.
   - Creates scoped RLS policies:
     - `schema_migrations_migrator_select` (FOR SELECT TO toolforge_migrator USING (true))
     - `schema_migrations_migrator_insert` (FOR INSERT TO toolforge_migrator WITH CHECK (true))
   - Because `schema_migrations` is owned by `postgres`, `toolforge_migrator` accesses it strictly through these RLS policies.

### 3.6 Area F: Pre-flight, Post-flight & Rollback Safety (Parts 1 & 9)
1. **Catalog Pre-Flight Assertions (Part 1):**
   - Validates PostgreSQL version >= 16.
   - Validates `current_user = 'postgres'` and `current_database() = 'postgres'`.
   - Asserts clean search_path (`"$user", public` or `public`).
   - Asserts absence of conflicting roles and existing domain schemas.
   - Validates that all 22 tables exist and are owned by `postgres`.
   - Validates that no unshielded default ACLs exist in `public`.
2. **Post-Flight Verification (Part 9):**
   - Re-verifies all 8 roles, their attributes (LOGIN, NOINHERIT, PASSWORD NULL), and absence of inbound memberships to `postgres`.
   - Re-verifies domain schema ownership and permissions.
   - Re-verifies 21 table owners = `toolforge_migrator` and `schema_migrations` owner = `postgres`.
   - Re-verifies 3 sequence owners = `toolforge_migrator`.
3. **Transaction Safety:**
   - The entire migration runs inside a single transaction handled by `migrate.js`. Any failed assertion or SQL exception triggers an immediate `ROLLBACK`.

---

## 4. Migration Runner Review (`backend/scripts/migrate.js`)

Static evaluation of `backend/scripts/migrate.js` across the 14 mandatory runner requirements confirms complete implementation:

1. **Environment Isolation & Staging Safety Guard:** `assertStagingSafety()` (lines 142–247) enforces fail-closed execution. Rejects any attempt to target production, requires explicit staging environment configuration, and blocks execution if `NODE_ENV` or `APP_ENV` indicates an ambiguous target.
2. **Project Reference Validation:** Validates exact 20-character Supabase reference `eprbvagxxbkxwozgedkx`. Explicitly matches and blocks the primary project reference `nqmanahvoxozqkqexdxr`. Rejects arbitrary third-party project references.
3. **Port Enforcement:** Mandates port `5432` for direct PostgreSQL connectivity. Fails closed and blocks port `6543` (transaction pooler) because advisory locks, `SET LOCAL`, and schema migrations require a direct session connection.
4. **SSL/TLS Enforcement:** Integrates `backend/src/config/ssl.js`. Mandates `rejectUnauthorized: true` with a validated PEM CA certificate bundle in staging/production. Fails closed if the CA certificate is missing, unreadable, or empty.
5. **Session Advisory Locking:** Uses 64-bit advisory lock key `(1413893447, 808466737)` via `pg_advisory_lock`. Acquired at runner initialization and released in a `finally` block via `pg_advisory_unlock`.
6. **Transaction Isolation:** Each migration is executed inside a dedicated `BEGIN ... COMMIT` block. If any migration statement fails, the runner executes `ROLLBACK`, logs the sanitized error, and terminates without recording the migration.
7. **Execution Identity Verification:** `verifyExecutionIdentity()` verifies `session_user === current_user`. Enforces role `postgres` for pre-009 and 009 migrations, and role `toolforge_migrator` for post-009 migrations.
8. **Search Path Validation:** `verifySearchPath()` validates that `current_setting('search_path')` begins with `public`, `current_schemas(false)` starts with `public`, and `current_schemas(true)` starts with `pg_catalog, public`.
9. **Migration Registry Integrity:** Registry maintains 12 strictly ordered migrations. Fails closed if any registered file is missing, empty, or out of sequence.
10. **Contiguous History Verification:** `verifyContiguousHistory()` queries `schema_migrations`, asserts that the applied migrations match an exact contiguous prefix of `MIGRATION_REGISTRY`, and fails closed if gaps or missing migrations are detected.
11. **Checksum Verification & Drift Detection:** Computes SHA-256 for each migration script. Compares against recorded checksums in `schema_migrations`. Warns safely on legacy NULL checksums without fabricating validation, but rejects any modified migration content.
12. **Migration 009 Role Transition Handling:** Recognizes Migration 009 as a terminal bootstrap stage. Upon successful completion of 009, the runner logs the identity requirement, releases advisory locks, closes database connections cleanly, and exits with code 0.
13. **Schema Migrations Tracking & Idempotency:** Creates `public.schema_migrations` with `(name TEXT PRIMARY KEY, executed_at TIMESTAMPTZ DEFAULT NOW())` if missing. Inserts record only upon transaction commit. Safely skips already-applied migrations.
14. **Error Handling & Secret Sanitization:** Regex-based credential sanitizer scrubs connection strings, passwords, API keys, and JWT tokens from all stdout/stderr messages.

---

## 5. Deep Dive: The Unresolved Migrator Credential Lifecycle

### 5.1 Root Cause Analysis
Migration `009` successfully bootstraps `toolforge_migrator` with `LOGIN` and `PASSWORD NULL`. 
When `migrate.js` finishes Migration 009, it outputs:
```
[MIGRATE IDENTITY REQUIREMENT] Subsequent migrations (010+) MUST be executed with a NEW authenticated database connection where session_user = toolforge_migrator and current_user = toolforge_migrator.
```
However, in PostgreSQL 16 on Supabase over TCP port 5432:
- A role with `PASSWORD NULL` cannot authenticate over the network using `scram-sha-256` or `md5` password authentication.
- The runner only reads `process.env.DATABASE_URL`. It does not support reading a secondary connection string (`TOOLFORGE_MIGRATOR_DATABASE_URL`) or password (`TOOLFORGE_MIGRATOR_PASSWORD`).
- Furthermore, Migration 009 Part 8 executed `REVOKE toolforge_migrator FROM postgres GRANTED BY CURRENT_USER RESTRICT;`. Consequently, `postgres` no longer possesses `SET` privilege on `toolforge_migrator`. The runner cannot simply execute `SET ROLE toolforge_migrator` within the `postgres` session.

### 5.2 Architectural Trade-Off Analysis

```mermaid
flowchart TD
    subgraph Option A: Out-of-Band Network Auth
        A1[Postgres runs 009] --> A2[Admin runs ALTER ROLE with secret password]
        A2 --> A3[Store password in Vault / Secret Manager]
        A3 --> A4[Configure TOOLFORGE_MIGRATOR_DATABASE_URL]
        A4 --> A5[Runner connects directly as toolforge_migrator]
    end

    subgraph Option B: Session Role Switching
        B1[Postgres runs 009] --> B2[Retain SET privilege for postgres in 009 Part 8]
        B2 --> B3[Runner connects as postgres]
        B3 --> B4[Runner executes SET ROLE toolforge_migrator]
        B4 --> B5[Migrations 010+ run under toolforge_migrator identity]
    end
```

| Dimension | Option A: Independent Network Authentication | Option B: Session Role Switching (`SET ROLE`) |
|---|---|---|
| **Mechanism** | Out-of-band `ALTER ROLE toolforge_migrator WITH PASSWORD '<secret>';` | Runner connects as `postgres` and executes `SET ROLE toolforge_migrator`. |
| **Identity Proof** | `session_user = toolforge_migrator`, `current_user = toolforge_migrator` | `session_user = postgres`, `current_user = toolforge_migrator` |
| **Credential Management** | Requires generating, distributing, and rotating an additional database password. | Zero additional credentials. Relies entirely on existing privileged `DATABASE_URL`. |
| **Supabase Feasibility** | Requires Supabase Dashboard / SQL Editor or administrative script execution. | Highly feasible; standard PostgreSQL feature. |
| **Part 8 Impact** | Migration 009 Part 8 revocation remains intact. | Migration 009 Part 8 must retain `GRANT toolforge_migrator TO postgres WITH SET TRUE`. |
| **Runner Modification** | Runner must support `TOOLFORGE_MIGRATOR_DATABASE_URL` and dual connection pools. | Runner checks `current_user === 'toolforge_migrator'` after issuing `SET ROLE`. |

### 5.3 Recommendation
**Option A is the approved target architecture for enterprise production boundaries**, because it eliminates `postgres` session-level privilege escalation during normal migrations. 

However, to unlock Milestone A without manual dashboard interventions in local and CI environments, the project requires:
1. An explicit administrative credential-provisioning script (`backend/scripts/provision-migrator-credential.js`) executed with human authorization, OR
2. A formal Phase 20D.6 implementation that updates `migrate.js` to ingest `TOOLFORGE_MIGRATOR_DATABASE_URL` and validates connection identity.

---

## 6. Security Architecture Consistency Analysis

### 6.1 Documentation vs Code vs SQL vs Staging Reality

| Artifact Domain | Architectural Statement | Implemented in SQL/Code? | Staging Status |
|---|---|---|---|
| **PostgREST Shielding** | All 22 tables have RLS enabled with default-deny; API connects directly. | **Yes.** Migration 008 enables RLS on all 22 tables and revokes anon/authenticated/PUBLIC. | Live staging unverified (pending read-only catalog check). |
| **Runtime Isolation** | API runtime connects strictly as `toolforge_app` via `DATABASE_APP_URL`. | **Yes in code.** `backend/src/config/env.js` throws if `DATABASE_APP_URL` is missing. | **BLOCKED.** `toolforge_app` has no password and tables are not granted to `toolforge_app`. |
| **Migration Identity** | Post-009 migrations must run as `toolforge_migrator`. | **Yes in SQL/Code.** Migration 009 transfers tables; `migrate.js` asserts role. | **BLOCKED.** No credential pipeline for `toolforge_migrator`. |
| **Financial Integrity** | Refund transactions must be uniquely constrained per parent execution. | **Partial.** Migration 007 unique index covers `tool_run_id`, but omits `agent_run_id`. | Live staging unverified. |

### 6.2 The PostgreSQL GUC Identity Spoofing Problem
In the ToolForge architecture, application authorization relies on:
```sql
SET LOCAL app.current_user_id = '<user_uuid>';
SET LOCAL app.is_admin = 'false';
```
Critical security properties:
1. **Connection Pool State Leakage:** If a query sets `app.current_user_id` without `SET LOCAL` or outside an explicit transaction block (`BEGIN ... COMMIT`), the setting persists on the pooled connection. Subsequent requests assigned that physical connection could inherit the previous user's identity.
2. **Table Owner RLS Bypass:** Table owners bypass RLS by default. In Migration 008, `FORCE ROW LEVEL SECURITY` was intentionally omitted so `postgres` could query tables without policies. Once table ownership is transferred to `toolforge_migrator`, `toolforge_app` will be a non-owner. Therefore, `toolforge_app` **MUST** have explicit RLS policies or explicit `GRANT` permissions, and `SET LOCAL app.current_user_id` must be guaranteed on every transaction.

### 6.3 Default Privileges Gap for `toolforge_migrator`
Migration 008 executed:
```sql
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE ALL ON TABLES FROM anon, authenticated, PUBLIC;
```
In PostgreSQL, default ACLs are scoped strictly to the role creating objects. Because Migration 009 transfers table ownership to `toolforge_migrator`, any future migration (010+) creating new tables under `toolforge_migrator` will **NOT** inherit the restrictions configured for `postgres`.
**Remediation:** Migration 009 (or an immediate 009b migration) must include:
```sql
ALTER DEFAULT PRIVILEGES FOR ROLE toolforge_migrator REVOKE ALL ON TABLES FROM anon, authenticated, PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE toolforge_migrator REVOKE ALL ON SEQUENCES FROM anon, authenticated, PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE toolforge_migrator REVOKE ALL ON ROUTINES FROM anon, authenticated, PUBLIC;
```

---

## 7. Evidence Classification Matrix

| Component / Assertion | Classification | Verification Detail |
|---|---|---|
| **001-008 SQL Syntax & Invariants** | `TEST VERIFIED` | Verified by `security-hardening-migration.test.js` and `routine-linter.test.js` (121 passing tests). |
| **009 Static SQL Safety & Catalog Checks** | `SOURCE VERIFIED` | Exhaustive static inspection of 2,336 lines of SQL assertions in `009`. |
| **Advisory Locking & Transaction Isolation** | `TEST VERIFIED` | Verified via mock client execution in `migration-runner.test.js`. |
| **Staging Safety Guard (Host, Port, SSL, Ref)** | `TEST VERIFIED` | Verified across 23 adversarial tests in `migration-runner.test.js`. |
| **Sequence Dependency Mapping (009 Part 6)** | `SOURCE VERIFIED` | Relkind, namespace, table name, and ownership assertions statically confirmed. |
| **`toolforge_migrator` Network Auth** | `BLOCKED` | Role has `PASSWORD NULL`; runner cannot authenticate over TCP 5432. |
| **`toolforge_app` Runtime Connection** | `BLOCKED` | `DATABASE_APP_URL` missing; role has `PASSWORD NULL`; grants unassigned. |
| **Agent Run Refund Uniqueness** | `DESIGN ONLY` | Migration 007 only covers `tool_run_id`; `agent_run_id` index missing. |
| **Live Staging Database Catalog State** | `LIVE STAGING UNVERIFIED` | Zero network connections attempted pursuant to safety boundaries. |

---

## 8. Comprehensive Blocker List

### 8.1 Critical P0 Blockers (Preventing Safe Foundation & Execution)

#### Blocker P0.1 — `toolforge_migrator` Network Authentication & Runner Disconnect
- **File:** `backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql` (Line 1046) & `backend/scripts/migrate.js` (Lines 868–910)
- **Problem:** Migration 009 creates `toolforge_migrator` with `PASSWORD NULL`. The runner halts after 009 requiring subsequent connections as `toolforge_migrator`, but provides no configuration or credential ingestion mechanism for `toolforge_migrator`. Over network port 5432, authentication fails immediately.
- **Impact:** No migration after 009 can ever be executed.
- **Remediation:** Implement credential ingestion for `TOOLFORGE_MIGRATOR_DATABASE_URL` in `migrate.js`, and define an out-of-band administrative provisioning script to set the migrator password in Supabase.

#### Blocker P0.2 — Express API Runtime Startup Failure (`DATABASE_APP_URL` Missing)
- **File:** `backend/src/config/env.js` (Lines 135–140)
- **Code:**
  ```javascript
  if (!databaseAppUrl) {
    throw new Error('[SECURITY FATAL] DATABASE_APP_URL is missing. The API runtime must not connect using the privileged DATABASE_URL in staging or production.');
  }
  ```
- **Problem:** `env.js` fails closed if `DATABASE_APP_URL` is absent. However, `toolforge_app` is created with `PASSWORD NULL` in Migration 009 and has not been granted table permissions.
- **Impact:** Express API cannot start; integration test suites fail; local staging testing is deadlocked.
- **Remediation:** Establish the post-009 role grant migration (granting CRUD on public tables to `toolforge_app`) and provide a staging credential provisioning procedure for `toolforge_app`.

#### Blocker P0.3 — Migration 009 Part 8 Revokes Runner Role Switching
- **File:** `backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql` (Lines 1290–1300)
- **Code:**
  ```sql
  REVOKE toolforge_migrator, toolforge_id_owner, toolforge_fin_owner, toolforge_exec_owner, toolforge_rec_owner
    FROM postgres GRANTED BY CURRENT_USER RESTRICT;
  ```
- **Problem:** If Option B (session role switching via `SET ROLE`) is desired for local/CI pipelines, Part 8 prevents `postgres` from assuming `toolforge_migrator`.
- **Impact:** Eliminates Option B as a viable fallback without altering Migration 009.
- **Remediation:** Explicitly adopt Option A (independent network credentials) as the sole production standard, or modify Part 8 to retain `SET` privilege for `postgres` if Option B is selected.

---

### 8.2 High Priority P1 Blockers (Must Fix Before Beta)

#### Blocker P1.1 — Conflation of DML Seed Data in `MIGRATION_REGISTRY`
- **File:** `backend/scripts/migrate.js` (Lines 60–63)
- **Code:**
  ```javascript
  { name: '001_initial_schema.sql', path: path.join(__dirname, '..', 'migrations', '001_initial_schema.sql'), stage: 'pre-009' },
  { name: '001_categories.sql', path: path.join(__dirname, '..', 'seeds', '001_categories.sql'), stage: 'pre-009' },
  ```
- **Problem:** Seed file resides in `backend/seeds/` but is tracked as a schema migration. Modifying seed data causes checksum mismatches. Duplicate `001` numeric prefix violates naming conventions.
- **Impact:** Fragile migration history; risks migration failure on category updates.
- **Remediation:** Remove `001_categories.sql` from `MIGRATION_REGISTRY` and manage it via an independent idempotent seed runner, or rename to an immutable migration format (e.g. `001b_categories_seed.sql`).

#### Blocker P1.2 — Missing Unique Refund Constraint on `transactions(agent_run_id)`
- **File:** `backend/migrations/007_refund_uniqueness.sql` (Lines 1–10)
- **Code:**
  ```sql
  CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_tool_run_refund
    ON transactions(tool_run_id)
    WHERE status = 'refunded' AND tool_run_id IS NOT NULL;
  ```
- **Problem:** Omission of unique partial index for `agent_run_id`.
- **Impact:** Vulnerability to duplicate refund transactions for agent runs during transient network retries or concurrent webhook delivery.
- **Remediation:** Author Migration `007b` or `010` adding:
  ```sql
  CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_agent_run_refund
    ON transactions(agent_run_id)
    WHERE status = 'refunded' AND agent_run_id IS NOT NULL;
  ```

#### Blocker P1.3 — Default Privileges Not Configured for `toolforge_migrator`
- **File:** `backend/migrations/008_enable_rls_and_revoke_public_api.sql` & `009_bootstrap_roles_and_transfer_ownership.sql`
- **Problem:** Default ACL revocations were only executed for role `postgres`.
- **Impact:** Future tables created by `toolforge_migrator` will not have PostgREST default-deny protections automatically attached.
- **Remediation:** Add `ALTER DEFAULT PRIVILEGES FOR ROLE toolforge_migrator REVOKE ALL ON TABLES/SEQUENCES/ROUTINES FROM anon, authenticated, PUBLIC;`.

---

### 8.3 Medium Priority P2 Technical Debt

#### Blocker P2.1 — Complete Absence of Automated Rollback Scripts
- **File:** Entire `backend/migrations/` directory
- **Problem:** Zero rollback SQL scripts exist (`001_rollback.sql` through `009_rollback.sql`).
- **Impact:** Any migration failure requiring schema reversal in staging requires manual, unscripted intervention.
- **Remediation:** Develop and test down-migration scripts for migrations 001–009 in an offline containerized environment.

---

## 9. Proposed Staging Verification Checklist (Read-Only)

Before executing Migration `009` against Staging Supabase (`eprbvagxxbkxwozgedkx`), a human administrator must execute the following non-mutating SQL queries to verify pre-conditions:

### 9.1 Connection and Catalog Baseline
```sql
-- Check 1: Verify database version, connected user, database, and search path
SELECT version(), current_user, current_database(), current_setting('search_path', true),
       current_schemas(false), current_schemas(true), current_setting('createrole_self_grant', true);
-- Expected: PostgreSQL 16+, current_user = 'postgres', current_database = 'postgres',
-- search_path starts with 'public'.
```

### 9.2 Pre-Flight Table Ownership & Count
```sql
-- Check 2: Verify all 22 application tables exist and are owned by postgres
SELECT c.relname, pg_get_userbyid(c.relowner) AS owner_name, c.relrowsecurity, c.relforcerowsecurity
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
 ORDER BY c.relname;
-- Expected: 22 tables (21 application tables + schema_migrations), all owned by 'postgres'.
-- All 22 tables must show relrowsecurity = true (from Migration 008).
```

### 9.3 Sequence Mapping & Ownership
```sql
-- Check 3: Verify the 3 SERIAL sequences and their dependency links
SELECT s.relname AS seq_name, pg_get_userbyid(s.relowner) AS seq_owner,
       t.relname AS parent_table, pg_get_userbyid(t.relowner) AS parent_owner
  FROM pg_class s
  JOIN pg_namespace n ON n.oid = s.relnamespace
  LEFT JOIN pg_depend d ON d.objid = s.oid AND d.deptype IN ('a', 'i')
  LEFT JOIN pg_class t ON t.oid = d.refobjid
 WHERE n.nspname = 'public' AND s.relkind = 'S'
 ORDER BY s.relname;
-- Expected: categories_id_seq -> categories, favorites_id_seq -> favorites,
-- user_credits_id_seq -> user_credits. All owners currently 'postgres'.
```

### 9.4 Role Absence Pre-Check
```sql
-- Check 4: Confirm none of the 8 toolforge roles exist yet
SELECT rolname, rolcanlogin, rolinherit, rolsuper
  FROM pg_roles
 WHERE rolname LIKE 'toolforge_%';
-- Expected: 0 rows returned.
```

### 9.5 Schema Migrations History & Checksums
```sql
-- Check 5: Inspect applied migrations in schema_migrations
SELECT name, executed_at, 
       CASE WHEN EXISTS (
         SELECT 1 FROM information_schema.columns 
          WHERE table_schema = 'public' AND table_name = 'schema_migrations' AND column_name = 'checksum'
       ) THEN 'checksum_column_present' ELSE 'legacy_schema' END AS schema_status
  FROM public.schema_migrations
 ORDER BY executed_at ASC;
-- Expected: Migrations 001 through 008 recorded.
```

---

## 10. Dependency Sequence / Implementation Roadmap

The following dependency graph illustrates the strict sequence of work required to unblock the database foundation and reach functional beta:

```mermaid
flowchart TD
    subgraph Current State [Milestone A Completed]
        A1[121 Offline Tests Passing]
        A2[Static SQL Audited]
        A3[Blockers Identified]
    end

    subgraph Batch 1: Schema Parity & Integrity Fixes
        B1[M-A.1: Add Agent Run Refund Uniqueness Index 007b]
        B2[M-A.2: Separate Category Seeds from Migration Registry]
        B3[M-A.3: Add Migrator Default ACL Hardening to 009]
    end

    subgraph Batch 2: Credential Lifecycle & Runner Implementation
        C1[M-A.4: Implement TOOLFORGE_MIGRATOR Credential Ingestion in migrate.js]
        C2[M-A.5: Author Staging Credential Provisioning Script]
        C3[M-A.6: Author Migration 010: toolforge_app Table Grants]
    end

    subgraph Batch 3: Staging Execution & Verification
        D1[M-A.7: Execute Read-Only Staging Verification Checklist]
        D2[M-A.8: Apply Migrations 001-009 via postgres]
        D3[M-A.9: Provision toolforge_migrator & toolforge_app Passwords]
        D4[M-A.10: Apply Migration 010 via toolforge_migrator]
    end

    subgraph Batch 4: Beta Runtime Readiness
        E1[Configure DATABASE_APP_URL in .env.staging]
        E2[Execute Dual-Process Runtime Startup Verification]
        E3[Pass Staging E2E Test Suite]
    end

    Current State --> Batch 1
    Batch 1 --> Batch 2
    Batch 2 --> Batch 3
    Batch 3 --> Batch 4
```

---

## 11. Final Assessment Verdict & Summary

- **Executive Verdict:** `IMPLEMENTATION BLOCKED`
- **Core Cause:** Lack of an operational network credential lifecycle for `toolforge_migrator` and `toolforge_app`, startup deadlock in Express API requiring unprovisioned `DATABASE_APP_URL`, and financial constraint asymmetry on `agent_runs`.
- **Path Forward:** Execute Tasks M-A.1 through M-A.6 (source code corrections) before attempting any database deployment or staging execution.
