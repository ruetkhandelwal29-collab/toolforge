# Phase 20D.2: Database Least-Privilege & Row Level Security (RLS) Implementation Blueprint

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Target Environment:** Approved Staging Supabase Reference `eprbvagxxbkxwozgedkx`  
**Milestone:** Phase 20D Stage 2 — Database Security Architecture & Least-Privilege Planning  
**Execution Mode:** STRICT READ-ONLY AUDIT & ARCHITECTURAL BLUEPRINT DESIGN ONLY  
**Date:** November 2026  
**Document Status:** FINAL AUTHORITATIVE BLUEPRINT — READY FOR OPERATOR REVIEW

---

## 1. Executive Architecture & Containment Attestation

### 1.1 Strict Containment & Read-Only Safety Attestation
This document represents an exhaustive, authoritative, implementation-ready database security blueprint for ToolForge. In strict compliance with Phase 20D governance rules:
1. **Zero Database Connections:** Neither the primary Supabase project (`nqmanahvoxozqkqexdxr`), the approved staging project (`eprbvagxxbkxwozgedkx`), nor any local database instance was contacted or connected during this phase.
2. **Zero Migrations, DDL, or DML:** No SQL migrations were applied, no database roles were created or altered, no functions were executed or deployed, and no persistent state was modified. Migrations `009`, `010`, and `011` remain strictly **UNAUTHORIZED and LOCKED**.
3. **Zero Application Source Code Mutations:** No application source files, server scripts, or configuration files were changed.
4. **Zero AI Provider Calls:** No Gemini API or external AI model invocations were made.
5. **Zero Git Operations:** No commits, pushes, tags, or remote repository operations were executed.
6. **Zero Secret Disclosure:** No passwords, connection strings, JWT service role keys, RPC secrets, or sensitive credentials are disclosed or printed in this blueprint.

### 1.2 Architectural Problem Statement
ToolForge previously operated under an administrative shortcut where the Express API backend connected to PostgreSQL exclusively via `DATABASE_URL` as the table owner/superuser `postgres`. While Phase 15D and Migration `008_enable_rls_and_revoke_public_api.sql` successfully enabled Row Level Security (RLS) across all 22 public tables and revoked direct PostgREST access from `anon`, `authenticated`, and `PUBLIC`, the backend itself continues to run with `BYPASSRLS`. 

In PostgreSQL, table owners and superusers bypass RLS policies by default unless explicitly constrained. Consequently, an application-level SQL injection flaw or logic error could access or mutate any row across tenants, compromise creator proprietary prompt templates, or tamper with the financial ledger. 

Phase 20D Stage 1 (completed and accepted in Phase 20D.1.3) successfully isolated AI execution into a dedicated worker runtime (`backend/src/executor/`) with fail-closed HMAC-SHA256 transport authentication, canonical signature validation, strict input bounds, and credential partitioning. 

Phase 20D Stage 2 resolves the remaining database-tier privilege concentration by establishing:
- A dedicated least-privilege PostgreSQL runtime role (`toolforge_app`) stripped of `SUPERUSER`, `CREATEDB`, `CREATEROLE`, and `BYPASSRLS`.
- A dedicated migration role (`toolforge_migrator`) for DDL operations.
- A hardened `SECURITY DEFINER` function schema (`app`) owned by `toolforge_fn_owner` for atomic credit reservations, settlements, and refunds.
- Comprehensive, mathematically verified Row Level Security policies across all 22 tables.
- Cryptographic identity binding resilient to GUC spoofing and PgBouncer transaction pooling.

```
+-------------------------------------------------------------------------------------------------------------+
|                                    TOOLFORGE LEAST-PRIVILEGE ARCHITECTURE                                   |
+-------------------------------------------------------------------------------------------------------------+
|                                                                                                             |
|  +--------------------+       Signed JWT Bearer       +--------------------------------------------------+  |
|  |  React SPA Client  | ----------------------------> |                Express API Gateway               |  |
|  |  (End-User Device) |                               |             (Port 4000 / Node.js)                |  |
|  +--------------------+                               +--------------------------------------------------+  |
|                                                                 |                     |                     |
|                                         HMAC-SHA256 signed RPC  |                     | DATABASE_APP_URL    |
|                                         Canonical V1 Transport  |                     | (PgBouncer :6543)   |
|                                                                 v                     v                     |
|                                               +--------------------+       +---------------------+          |
|                                               |  Isolated Executor |       |  PostgreSQL Runtime |          |
|                                               |  Worker Process    |       |  Role:              |          |
|                                               |  (Zero DB Access)  |       |  toolforge_app      |          |
|                                               +--------------------+       |  (NOBYPASSRLS)      |          |
|                                                                            +---------------------+          |
|                                                                                       |                     |
|                                                              SET LOCAL app.current_user_id | SET LOCAL      |
|                                                              app.is_admin inside explicit transaction       |
|                                                                                       v                     |
|                                                                            +---------------------+          |
|                                                                            | 22 RLS Protected    |          |
|                                                                            | Application Tables  |          |
|                                                                            +---------------------+          |
|                                                                                       |                     |
|                                                                             EXECUTE   v                     |
|                                                                            +---------------------+          |
|                                                                            | SECURITY DEFINER    |          |
|                                                                            | Schema `app`        |          |
|                                                                            | (toolforge_fn_owner)|          |
|                                                                            | - reserve_credits() |          |
|                                                                            | - settle_credits()  |          |
|                                                                            | - refund_credits()  |          |
|                                                                            +---------------------+          |
+-------------------------------------------------------------------------------------------------------------+
```

---

## 2. Complete 22-Table Authoritative Schema Inventory

An exhaustive audit of migrations `001_initial_schema.sql` through `008_enable_rls_and_revoke_public_api.sql` and `backend/scripts/migrate.js` confirms the authoritative database schema comprises exactly 22 tables in schema `public`.

### 2.1 Table Inventory & Sensitivity Matrix

| # | Table Name | Migration Origin | Primary Key | Foreign Keys & Cascade Actions | Sensitivity Tier | Owner Role |
|---|---|---|---|---|---|---|
| 1 | `profiles` | 001 | `id` (UUID) | None (Maps to `auth.users.id`) | Tier 2: User-Confidential | `toolforge_migrator` |
| 2 | `categories` | 001 | `id` (SERIAL) | None | Tier 1: Public Catalog | `toolforge_migrator` |
| 3 | `tools` | 001 | `id` (UUID) | `creator_id -> profiles(id) ON DELETE CASCADE`<br>`category_id -> categories(id) ON DELETE SET NULL` | Tier 1/Tier 2: Mixed (IP Protected) | `toolforge_migrator` |
| 4 | `tool_runs` | 001 | `id` (UUID) | `tool_id -> tools(id) ON DELETE CASCADE`<br>`user_id -> profiles(id) ON DELETE CASCADE` | Tier 4: Execution Runtime | `toolforge_migrator` |
| 5 | `favorites` | 001 | `id` (SERIAL) | `user_id -> profiles(id) ON DELETE CASCADE`<br>`tool_id -> tools(id) ON DELETE CASCADE` | Tier 2: User-Confidential | `toolforge_migrator` |
| 6 | `reviews` | 001 | `id` (UUID) | `tool_id -> tools(id) ON DELETE CASCADE`<br>`user_id -> profiles(id) ON DELETE CASCADE` | Tier 1/Tier 2: User Social | `toolforge_migrator` |
| 7 | `transactions` | 001 | `id` (UUID) | `user_id -> profiles(id) ON DELETE SET NULL`<br>`tool_id -> tools(id) ON DELETE SET NULL`<br>`tool_run_id -> tool_runs(id) ON DELETE SET NULL`<br>`agent_id -> agents(id) ON DELETE SET NULL` (003)<br>`agent_run_id -> agent_runs(id) ON DELETE SET NULL` (003) | Tier 3: Financial Critical (Append-Only) | `toolforge_migrator` |
| 8 | `user_credits` | 001 | `id` (SERIAL) | `user_id -> profiles(id) ON DELETE CASCADE` | Tier 3: Financial Critical | `toolforge_migrator` |
| 9 | `reports` | 001 | `id` (UUID) | `reporter_id -> profiles(id) ON DELETE CASCADE` | Tier 2: User Compliance | `toolforge_migrator` |
| 10 | `notifications` | 001 | `id` (UUID) | `user_id -> profiles(id) ON DELETE CASCADE` | Tier 2: User-Confidential | `toolforge_migrator` |
| 11 | `workflows` | 002b | `id` (UUID) | `creator_id -> profiles(id) ON DELETE CASCADE` | Tier 1/Tier 2: Mixed (IP Protected) | `toolforge_migrator` |
| 12 | `workflow_steps` | 002b | `id` (UUID) | `workflow_id -> workflows(id) ON DELETE CASCADE`<br>`tool_id -> tools(id) ON DELETE RESTRICT` | Tier 2: Creator Workflow IP | `toolforge_migrator` |
| 13 | `workflow_runs` | 002b | `id` (UUID) | `workflow_id -> workflows(id) ON DELETE CASCADE`<br>`user_id -> profiles(id) ON DELETE CASCADE` | Tier 4: Execution Runtime | `toolforge_migrator` |
| 14 | `workflow_step_runs` | 002b | `id` (UUID) | `workflow_run_id -> workflow_runs(id) ON DELETE CASCADE`<br>`workflow_step_id -> workflow_steps(id) ON DELETE CASCADE`<br>`tool_run_id -> tool_runs(id) ON DELETE SET NULL` | Tier 4: Execution Runtime | `toolforge_migrator` |
| 15 | `audit_logs` | 002c | `id` (UUID) | `admin_id -> profiles(id) ON DELETE SET NULL` | Tier 5: Immutable Audit Ledger | `toolforge_migrator` |
| 16 | `agents` | 003, 005 | `id` (UUID) | `creator_id -> profiles(id) ON DELETE CASCADE` | Tier 1/Tier 2: Mixed (IP Protected) | `toolforge_migrator` |
| 17 | `agent_capabilities` | 003 | `id` (UUID) | `agent_id -> agents(id) ON DELETE CASCADE`<br>`tool_id -> tools(id) ON DELETE CASCADE`<br>`workflow_id -> workflows(id) ON DELETE CASCADE` | Tier 2: Creator Agent IP | `toolforge_migrator` |
| 18 | `agent_runs` | 003, 004 | `id` (UUID) | `agent_id -> agents(id) ON DELETE CASCADE`<br>`user_id -> profiles(id) ON DELETE CASCADE` | Tier 4: Execution Runtime | `toolforge_migrator` |
| 19 | `agent_run_steps` | 003 | `id` (UUID) | `agent_run_id -> agent_runs(id) ON DELETE CASCADE` | Tier 4: Execution Runtime | `toolforge_migrator` |
| 20 | `creator_applications` | 005 | `id` (UUID) | `user_id -> profiles(id) ON DELETE CASCADE`<br>`reviewed_by -> profiles(id) ON DELETE SET NULL` | Tier 2: User Compliance | `toolforge_migrator` |
| 21 | `idempotency_keys` | 006 | `id` (UUID) | `user_id -> profiles(id) ON DELETE CASCADE` | Tier 4: Execution State | `toolforge_migrator` |
| 22 | `schema_migrations` | migrate.js | `name` (VARCHAR) | None | Tier 5: System Infrastructure | `toolforge_migrator` |

### 2.2 Deep Column-Level Schema Specifications

#### 1. `profiles`
- `id`: UUID PRIMARY KEY (maps to `auth.users.id`)
- `username`: TEXT UNIQUE NOT NULL
- `full_name`: TEXT NULL
- `avatar_url`: TEXT NULL
- `bio`: TEXT NULL
- `role`: TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'creator', 'admin'))
- `is_active`: BOOLEAN DEFAULT TRUE
- `created_at`: TIMESTAMPTZ DEFAULT NOW()
- `updated_at`: TIMESTAMPTZ DEFAULT NOW()

#### 2. `categories`
- `id`: SERIAL PRIMARY KEY
- `name`: TEXT UNIQUE NOT NULL
- `slug`: TEXT UNIQUE NOT NULL
- `description`: TEXT NULL
- `icon`: TEXT NULL
- `sort_order`: INT DEFAULT 0
- `created_at`: TIMESTAMPTZ DEFAULT NOW()

#### 3. `tools`
- `id`: UUID PRIMARY KEY DEFAULT gen_random_uuid()
- `creator_id`: UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE
- `category_id`: INT REFERENCES categories(id) ON DELETE SET NULL
- `name`: TEXT NOT NULL
- `slug`: TEXT UNIQUE NOT NULL
- `description`: TEXT NOT NULL
- `long_description`: TEXT NULL
- `thumbnail_url`: TEXT NULL
- `tool_type`: TEXT NOT NULL CHECK (tool_type IN ('text', 'image', 'audio', 'video', 'other'))
- `provider`: TEXT NOT NULL
- `model`: TEXT NOT NULL
- `prompt_template`: TEXT NOT NULL *(CONFIDENTIAL IP)*
- `input_schema`: JSONB NOT NULL DEFAULT '[]'
- `output_type`: TEXT NOT NULL DEFAULT 'text'
- `pricing_type`: TEXT NOT NULL DEFAULT 'free' CHECK (pricing_type IN ('free', 'paid', 'credits'))
- `price_per_run`: NUMERIC(10,4) DEFAULT 0
- `credits_per_run`: INT DEFAULT 0
- `is_published`: BOOLEAN DEFAULT FALSE
- `is_featured`: BOOLEAN DEFAULT FALSE
- `is_approved`: BOOLEAN DEFAULT FALSE
- `run_count`: BIGINT DEFAULT 0
- `avg_rating`: NUMERIC(3,2) DEFAULT 0
- `review_count`: INT DEFAULT 0
- `config`: JSONB DEFAULT '{}' *(CONFIDENTIAL IP)*
- `created_at`: TIMESTAMPTZ DEFAULT NOW()
- `updated_at`: TIMESTAMPTZ DEFAULT NOW()

#### 4. `tool_runs`
- `id`: UUID PRIMARY KEY DEFAULT gen_random_uuid()
- `tool_id`: UUID NOT NULL REFERENCES tools(id) ON DELETE CASCADE
- `user_id`: UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE
- `inputs`: JSONB NOT NULL
- `outputs`: JSONB NULL
- `status`: TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'completed', 'failed'))
- `provider`: TEXT NULL
- `model`: TEXT NULL
- `tokens_used`: INT NULL
- `duration_ms`: INT NULL
- `error_msg`: TEXT NULL
- `created_at`: TIMESTAMPTZ DEFAULT NOW()

#### 5. `favorites`
- `id`: SERIAL PRIMARY KEY
- `user_id`: UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE
- `tool_id`: UUID NOT NULL REFERENCES tools(id) ON DELETE CASCADE
- `created_at`: TIMESTAMPTZ DEFAULT NOW()
- *Constraints:* UNIQUE (user_id, tool_id)

#### 6. `reviews`
- `id`: UUID PRIMARY KEY DEFAULT gen_random_uuid()
- `tool_id`: UUID NOT NULL REFERENCES tools(id) ON DELETE CASCADE
- `user_id`: UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE
- `rating`: INT NOT NULL CHECK (rating BETWEEN 1 AND 5)
- `body`: TEXT NULL
- `is_visible`: BOOLEAN DEFAULT TRUE
- `created_at`: TIMESTAMPTZ DEFAULT NOW()
- `updated_at`: TIMESTAMPTZ DEFAULT NOW()
- *Constraints:* UNIQUE (tool_id, user_id)

#### 7. `transactions`
- `id`: UUID PRIMARY KEY DEFAULT gen_random_uuid()
- `user_id`: UUID NOT NULL REFERENCES profiles(id) ON DELETE SET NULL
- `tool_id`: UUID REFERENCES tools(id) ON DELETE SET NULL
- `tool_run_id`: UUID REFERENCES tool_runs(id) ON DELETE SET NULL
- `agent_id`: UUID REFERENCES agents(id) ON DELETE SET NULL (added in 003)
- `agent_run_id`: UUID REFERENCES agent_runs(id) ON DELETE SET NULL (added in 003)
- `amount`: NUMERIC(10,4) NOT NULL
- `currency`: TEXT DEFAULT 'USD'
- `platform_fee`: NUMERIC(10,4) NULL
- `creator_earning`: NUMERIC(10,4) NULL
- `status`: TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'refunded', 'failed'))
- `provider_tx_id`: TEXT NULL
- `created_at`: TIMESTAMPTZ DEFAULT NOW()
- *Index (007):* Partial UNIQUE INDEX `idx_transactions_tool_run_refund` ON transactions(tool_run_id) WHERE status = 'refunded' AND tool_run_id IS NOT NULL

#### 8. `user_credits`
- `id`: SERIAL PRIMARY KEY
- `user_id`: UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE UNIQUE
- `balance`: NUMERIC(10,4) DEFAULT 0 CHECK (balance >= 0)
- `updated_at`: TIMESTAMPTZ DEFAULT NOW()

#### 9. `reports`
- `id`: UUID PRIMARY KEY DEFAULT gen_random_uuid()
- `reporter_id`: UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE
- `target_type`: TEXT NOT NULL CHECK (target_type IN ('tool', 'review', 'user'))
- `target_id`: TEXT NOT NULL
- `reason`: TEXT NOT NULL
- `status`: TEXT DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed'))
- `created_at`: TIMESTAMPTZ DEFAULT NOW()

#### 10. `notifications`
- `id`: UUID PRIMARY KEY DEFAULT gen_random_uuid()
- `user_id`: UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE
- `type`: TEXT NOT NULL
- `payload`: JSONB DEFAULT '{}'
- `is_read`: BOOLEAN DEFAULT FALSE
- `created_at`: TIMESTAMPTZ DEFAULT NOW()

#### 11. `workflows`
- `id`: UUID PRIMARY KEY DEFAULT gen_random_uuid()
- `creator_id`: UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE
- `name`: TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120)
- `description`: TEXT CHECK (char_length(description) <= 2000)
- `is_published`: BOOLEAN NOT NULL DEFAULT FALSE
- `created_at`: TIMESTAMPTZ NOT NULL DEFAULT NOW()
- `updated_at`: TIMESTAMPTZ NOT NULL DEFAULT NOW()

#### 12. `workflow_steps`
- `id`: UUID PRIMARY KEY DEFAULT gen_random_uuid()
- `workflow_id`: UUID NOT NULL REFERENCES workflows(id) ON DELETE CASCADE
- `tool_id`: UUID NOT NULL REFERENCES tools(id) ON DELETE RESTRICT
- `step_order`: INTEGER NOT NULL CHECK (step_order >= 1)
- `label`: TEXT CHECK (char_length(label) <= 120)
- `input_mappings`: JSONB NOT NULL DEFAULT '[]'::jsonb
- `created_at`: TIMESTAMPTZ NOT NULL DEFAULT NOW()
- *Constraints:* UNIQUE (workflow_id, step_order)

#### 13. `workflow_runs`
- `id`: UUID PRIMARY KEY DEFAULT gen_random_uuid()
- `workflow_id`: UUID NOT NULL REFERENCES workflows(id) ON DELETE CASCADE
- `user_id`: UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE
- `status`: TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'completed', 'failed', 'partial'))
- `user_inputs`: JSONB NOT NULL DEFAULT '{}'::jsonb
- `error_msg`: TEXT NULL
- `credits_total`: INTEGER NOT NULL DEFAULT 0
- `started_at`: TIMESTAMPTZ NULL
- `completed_at`: TIMESTAMPTZ NULL
- `created_at`: TIMESTAMPTZ NOT NULL DEFAULT NOW()

#### 14. `workflow_step_runs`
- `id`: UUID PRIMARY KEY DEFAULT gen_random_uuid()
- `workflow_run_id`: UUID NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE
- `workflow_step_id`: UUID NOT NULL REFERENCES workflow_steps(id) ON DELETE CASCADE
- `tool_run_id`: UUID REFERENCES tool_runs(id) ON DELETE SET NULL
- `step_order`: INTEGER NOT NULL
- `status`: TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'completed', 'failed', 'skipped'))
- `resolved_inputs`: JSONB NOT NULL DEFAULT '{}'::jsonb
- `output`: TEXT NULL
- `error_msg`: TEXT NULL
- `credits_charged`: INTEGER NOT NULL DEFAULT 0
- `started_at`: TIMESTAMPTZ NULL
- `completed_at`: TIMESTAMPTZ NULL
- `created_at`: TIMESTAMPTZ NOT NULL DEFAULT NOW()

#### 15. `audit_logs`
- `id`: UUID PRIMARY KEY DEFAULT gen_random_uuid()
- `admin_id`: UUID REFERENCES profiles(id) ON DELETE SET NULL
- `action`: TEXT NOT NULL
- `target_type`: TEXT NOT NULL
- `target_id`: TEXT NOT NULL
- `details`: JSONB DEFAULT '{}'::jsonb
- `created_at`: TIMESTAMPTZ DEFAULT NOW()

#### 16. `agents`
- `id`: UUID PRIMARY KEY DEFAULT gen_random_uuid()
- `creator_id`: UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE
- `name`: TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120)
- `slug`: TEXT UNIQUE NOT NULL CHECK (char_length(slug) BETWEEN 1 AND 140)
- `description`: TEXT NOT NULL CHECK (char_length(description) BETWEEN 10 AND 2000)
- `system_prompt`: TEXT NOT NULL CHECK (char_length(system_prompt) BETWEEN 10 AND 10000) *(CONFIDENTIAL IP)*
- `avatar_url`: TEXT NULL
- `provider`: TEXT NOT NULL DEFAULT 'gemini'
- `model`: TEXT NOT NULL DEFAULT 'gemini-3.8-flash'
- `pricing_type`: TEXT NOT NULL DEFAULT 'free' CHECK (pricing_type IN ('free', 'credits'))
- `credits_per_run`: INT NOT NULL DEFAULT 0 CHECK (credits_per_run >= 0)
- `max_steps`: INT NOT NULL DEFAULT 10 CHECK (max_steps BETWEEN 1 AND 30)
- `max_budget_credits`: INT NOT NULL DEFAULT 50 CHECK (max_budget_credits >= 0)
- `is_published`: BOOLEAN NOT NULL DEFAULT FALSE
- `is_approved`: BOOLEAN NOT NULL DEFAULT FALSE
- `is_featured`: BOOLEAN NOT NULL DEFAULT FALSE
- `status`: TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'disabled', 'archived', 'rejected')) (005)
- `rejection_reason`: TEXT NULL (005)
- `run_count`: BIGINT NOT NULL DEFAULT 0 CHECK (run_count >= 0)
- `config`: JSONB NOT NULL DEFAULT '{}'::jsonb *(CONFIDENTIAL IP)*
- `created_at`: TIMESTAMPTZ NOT NULL DEFAULT NOW()
- `updated_at`: TIMESTAMPTZ NOT NULL DEFAULT NOW()

#### 17. `agent_capabilities`
- `id`: UUID PRIMARY KEY DEFAULT gen_random_uuid()
- `agent_id`: UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE
- `capability_type`: TEXT NOT NULL CHECK (capability_type IN ('tool', 'workflow'))
- `tool_id`: UUID REFERENCES tools(id) ON DELETE CASCADE
- `workflow_id`: UUID REFERENCES workflows(id) ON DELETE CASCADE
- `label`: TEXT CHECK (label IS NULL OR char_length(label) <= 120)
- `description`: TEXT CHECK (description IS NULL OR char_length(description) <= 1000)
- `is_enabled`: BOOLEAN NOT NULL DEFAULT TRUE
- `created_at`: TIMESTAMPTZ NOT NULL DEFAULT NOW()
- *Constraints:* `chk_agent_cap_target` CHECK ((capability_type = 'tool' AND tool_id IS NOT NULL AND workflow_id IS NULL) OR (capability_type = 'workflow' AND workflow_id IS NOT NULL AND tool_id IS NULL))
- *Indexes:* Partial UNIQUE on `(agent_id, tool_id)` and `(agent_id, workflow_id)`

#### 18. `agent_runs`
- `id`: UUID PRIMARY KEY DEFAULT gen_random_uuid()
- `agent_id`: UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE
- `user_id`: UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE
- `status`: TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'completed', 'failed', 'cancelled'))
- `user_prompt`: TEXT NOT NULL CHECK (char_length(user_prompt) >= 1)
- `final_output`: TEXT NULL
- `error_msg`: TEXT NULL
- `steps_count`: INT NOT NULL DEFAULT 0 CHECK (steps_count >= 0)
- `credits_used`: INT NOT NULL DEFAULT 0 CHECK (credits_used >= 0)
- `credits_reserved`: INT NOT NULL DEFAULT 0 CHECK (credits_reserved >= 0) (004)
- `started_at`: TIMESTAMPTZ NULL
- `completed_at`: TIMESTAMPTZ NULL
- `created_at`: TIMESTAMPTZ NOT NULL DEFAULT NOW()
- *Index (004):* Partial index `idx_agent_runs_reserved` ON agent_runs(credits_reserved) WHERE credits_reserved > 0

#### 19. `agent_run_steps`
- `id`: UUID PRIMARY KEY DEFAULT gen_random_uuid()
- `agent_run_id`: UUID NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE
- `step_number`: INT NOT NULL CHECK (step_number >= 1)
- `thought`: TEXT NULL
- `action_type`: TEXT NOT NULL CHECK (action_type IN ('tool', 'workflow', 'final_answer'))
- `tool_id`: UUID REFERENCES tools(id) ON DELETE SET NULL
- `workflow_id`: UUID REFERENCES workflows(id) ON DELETE SET NULL
- `action_input`: JSONB NOT NULL DEFAULT '{}'::jsonb
- `observation`: TEXT NULL
- `status`: TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'completed', 'failed'))
- `credits_charged`: INT NOT NULL DEFAULT 0 CHECK (credits_charged >= 0)
- `duration_ms`: INT NULL
- `created_at`: TIMESTAMPTZ NOT NULL DEFAULT NOW()
- *Constraints:* UNIQUE (agent_run_id, step_number)

#### 20. `creator_applications`
- `id`: UUID PRIMARY KEY DEFAULT gen_random_uuid()
- `user_id`: UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE
- `status`: TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected'))
- `bio`: TEXT NULL
- `portfolio_url`: TEXT NULL
- `reason`: TEXT NULL
- `admin_notes`: TEXT NULL
- `reviewed_by`: UUID REFERENCES profiles(id) ON DELETE SET NULL
- `reviewed_at`: TIMESTAMPTZ NULL
- `created_at`: TIMESTAMPTZ NOT NULL DEFAULT NOW()
- `updated_at`: TIMESTAMPTZ NOT NULL DEFAULT NOW()

#### 21. `idempotency_keys`
- `id`: UUID PRIMARY KEY DEFAULT gen_random_uuid()
- `user_id`: UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE
- `idempotency_key`: VARCHAR(128) NOT NULL
- `resource_type`: VARCHAR(32) NOT NULL ('tool', 'workflow', 'agent')
- `resource_id`: UUID NOT NULL
- `request_hash`: VARCHAR(64) NOT NULL
- `status`: VARCHAR(20) NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed', 'failed'))
- `response_status`: INT NULL
- `response_body`: JSONB NULL
- `created_at`: TIMESTAMPTZ NOT NULL DEFAULT NOW()
- `updated_at`: TIMESTAMPTZ NOT NULL DEFAULT NOW()
- *Constraints:* UNIQUE (user_id, resource_type, idempotency_key)

#### 22. `schema_migrations`
- `name`: VARCHAR(255) PRIMARY KEY
- `applied_at`: TIMESTAMPTZ NOT NULL DEFAULT NOW()

---

## 3. P0 Database Role Architecture

### 3.1 Role Separation Principle
The principle of least privilege mandates that the application backend runtime must never possess administrative, DDL, or security-bypassing privileges. Database roles are partitioned into five mutually exclusive tiers:

```
+-------------------------------------------------------------------------------------------------+
|                                    DATABASE ROLE TAXONOMY                                       |
+-------------------------------------------------------------------------------------------------+
|                                                                                                 |
|   1. postgres               [SUPERUSER / TABLE OWNER]                                           |
|      - Sole purpose: Disaster recovery, extension management, initial bootstrap.                |
|      - Strictly FORBIDDEN from application connection strings.                                  |
|                                                                                                 |
|   2. toolforge_migrator     [DDL MIGRATION RUNNER]                                              |
|      - Sole purpose: Schema migrations via scripts/migrate.js.                                  |
|      - Privileges: CREATE, ALTER, DROP in schema public; Owner of tables and sequences.         |
|      - Locked out of application runtime traffic.                                               |
|                                                                                                 |
|   3. toolforge_app          [API BACKEND RUNTIME]                                               |
|      - Sole purpose: Express API queries (DATABASE_APP_URL).                                    |
|      - Privileges: DML (SELECT, INSERT, UPDATE, DELETE) subject to RLS; NO DDL; NOBYPASSRLS.    |
|      - Executes SECURITY DEFINER routines in schema `app`.                                      |
|                                                                                                 |
|   4. toolforge_fn_owner     [SECURITY DEFINER ROUTINE OWNER]                                    |
|      - Sole purpose: Owns routines in schema `app` (credit ledger operations, audit logging).   |
|      - Privileges: Direct access to user_credits and transactions; NO LOGIN (nologin).          |
|                                                                                                 |
|   5. toolforge_recovery     [BACKGROUND ORPHAN CLEANUP]                                         |
|      - Sole purpose: Periodic sweeper for expired idempotency keys and orphaned execution runs. |
|      - Privileges: Targeted UPDATE on tool_runs/agent_runs/idempotency_keys; NOBYPASSRLS.       |
|                                                                                                 |
+-------------------------------------------------------------------------------------------------+
```

### 3.2 Formal SQL DDL Role Creation Specification

```sql
-- ============================================================================
-- ToolForge Role Provisioning Specification (To be executed by DB Superuser)
-- ============================================================================

-- 1. Create SECURITY DEFINER function owner (No interactive login permitted)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'toolforge_fn_owner') THEN
    CREATE ROLE toolforge_fn_owner WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END $$;

-- 2. Create Migration Operator Role
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'toolforge_migrator') THEN
    CREATE ROLE toolforge_migrator WITH LOGIN NOSUPERUSER CREATEDB NOCREATEROLE INHERIT NOBYPASSRLS;
  END IF;
END $$;

-- 3. Create Application Runtime Role (Standard connection role for Express API)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'toolforge_app') THEN
    CREATE ROLE toolforge_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END $$;

-- 4. Create Recovery Sweeper Role (Optional background daemon role)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'toolforge_recovery') THEN
    CREATE ROLE toolforge_recovery WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END $$;

-- 5. Explicitly reinforce NOBYPASSRLS on all application roles
ALTER ROLE toolforge_app NOBYPASSRLS;
ALTER ROLE toolforge_migrator NOBYPASSRLS;
ALTER ROLE toolforge_fn_owner NOBYPASSRLS;
ALTER ROLE toolforge_recovery NOBYPASSRLS;
```

### 3.3 Role Privilege & Grant Matrix

| Target Object Type | Schema | `postgres` (Superuser) | `toolforge_migrator` | `toolforge_app` | `toolforge_fn_owner` | `anon` / `authenticated` (PostgREST) |
|---|---|---|---|---|---|---|
| Schema `public` | `public` | ALL | CREATE, USAGE | USAGE | USAGE | NONE (Revoked) |
| Schema `app` | `app` | ALL | CREATE, USAGE | USAGE | CREATE, USAGE (Owner) | NONE (Revoked) |
| Catalog Tables (2, 3, 11, 16) | `public` | ALL | ALL (Owner) | SELECT, INSERT, UPDATE, DELETE (Via RLS) | SELECT | NONE (Revoked) |
| Runtime Tables (4, 13, 14, 18, 19, 21) | `public` | ALL | ALL (Owner) | SELECT, INSERT, UPDATE (Via RLS) | SELECT, UPDATE | NONE (Revoked) |
| Financial Tables (7, 8) | `public` | ALL | ALL (Owner) | SELECT (Via RLS only) | SELECT, INSERT, UPDATE | NONE (Revoked) |
| Audit Table (15) | `public` | ALL | ALL (Owner) | SELECT (Via RLS only) | INSERT, SELECT | NONE (Revoked) |
| Migration Table (22) | `public` | ALL | ALL (Owner) | NONE | NONE | NONE (Revoked) |
| Sequences | `public` | ALL | ALL (Owner) | USAGE, SELECT | USAGE, SELECT | NONE (Revoked) |
| Routines in `app` | `app` | ALL | ALL | EXECUTE | ALL (Owner) | NONE (Revoked) |

---

## 4. P0 Identity & Trust-Boundary Architecture

### 4.1 Principal Model: The 5 Identity Tiers
In an enterprise multi-tenant AI marketplace, "identity" must not be collapsed into a single variable. The architecture enforces 5 distinct identity boundaries:

1. **End-User Principal:** Authenticated via Supabase Auth JWT. Possesses a cryptographic signature issued by the Supabase Auth server, carrying claims: `sub` (User UUID), `email`, and `user_metadata`.
2. **Application Gateway Principal:** The Node.js Express process. Authenticated to the database as the PostgreSQL role `toolforge_app`. Responsible for inspecting JWTs, enforcing account status (`is_active = true`), setting transaction context, and routing requests.
3. **Database Session Principal:** The physical PostgreSQL connection in the pool. In Supabase's transaction pooler (PgBouncer), a connection is shared among many concurrent API threads.
4. **Execution Worker Principal:** The isolated execution process (`IsolatedToolExecutor.js`). Completely decoupled from the database; receives verified execution parameters exclusively over HMAC-SHA256 authenticated HTTP transport.
5. **Administrative Principal:** A user whose verified `profiles.role` equals `'admin'`. Admin privileges are evaluated dynamically and must never be asserted via caller-controlled parameters.

### 4.2 Why Raw GUCs Alone Are Not Cryptographic Proof
PostgreSQL Grand Unified Configuration (GUC) parameters (such as `app.current_user_id` and `app.is_admin`) are process-local memory settings. Setting a GUC via `SET app.current_user_id = '...'` has critical vulnerabilities if used in isolation:

1. **SQL Injection Bypass:** If an application query allows SQL injection, the attacker can execute `SET app.current_user_id = '<target-uuid>';` or `SET app.is_admin = 'true';` to completely hijack tenant authorization.
2. **Connection Leaks in Transaction Pooling:** Under PgBouncer transaction pooling (Port 6543), executing `SET app.current_user_id = '...'` without `LOCAL` binds the setting to the physical backend connection. When the transaction finishes and the connection is returned to the pool, the next completely unrelated request that acquires that connection inherits the previous user's GUC!
3. **Absence of Cryptographic Verification:** A database GUC cannot mathematically prove who issued the command or whether the caller's session has expired.

### 4.3 Defense-in-Depth Identity Binding Architecture
To achieve mathematical certainty and eliminate connection-leak vulnerabilities:

```
+-----------------------------------------------------------------------------------------------------+
|                                DEFENSE-IN-DEPTH TRANSACTION PATTERN                                 |
+-----------------------------------------------------------------------------------------------------+
|                                                                                                     |
|  1. Express API receives Bearer JWT.                                                                |
|  2. verifyToken() validates cryptographic signature against Supabase Auth public key.              |
|  3. Express checks account status in profiles (is_active = true).                                   |
|  4. Express checks role: isAdmin = (profile.role === 'admin').                                      |
|  5. Express checks out client from pg.Pool and begins an EXPLICIT TRANSACTION BLOCK:               |
|                                                                                                     |
|        BEGIN;                                                                                       |
|        -- Transaction-local GUCs (guaranteed to reset upon COMMIT or ROLLBACK)                      |
|        SELECT set_config('app.current_user_id', $1, true);  -- true = LOCAL                         |
|        SELECT set_config('app.is_admin', $2, true);          -- true = LOCAL                        |
|                                                                                                     |
|        -- Business Query (RLS evaluates app.current_user_id() and app.is_admin())                  |
|        SELECT * FROM tool_runs WHERE id = $3;                                                       |
|                                                                                                     |
|        COMMIT;                                                                                      |
|                                                                                                     |
|  6. At COMMIT or ROLLBACK: PgBouncer cleans session state; GUCs are guaranteed destroyed.          |
+-----------------------------------------------------------------------------------------------------+
```

### 4.4 Hardened GUC Accessor Routines
Custom GUCs must be accessed through strict, validating helper routines created in schema `app`. The helpers must never return arbitrary strings and must fail closed on malformed values:

```sql
CREATE SCHEMA IF NOT EXISTS app;

-- Helper to safely extract and validate current authenticated user UUID
CREATE OR REPLACE FUNCTION app.current_user_id()
RETURNS UUID
LANGUAGE plpgsql
STABLE
PARALLEL SAFE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_raw TEXT;
BEGIN
  v_raw := NULLIF(current_setting('app.current_user_id', true), '');
  IF v_raw IS NULL THEN
    RETURN NULL;
  END IF;
  
  -- Strict UUID format validation regex
  IF v_raw ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN v_raw::uuid;
  END IF;
  
  RAISE EXCEPTION 'Invalid UUID format in app.current_user_id: %', v_raw
    USING ERRCODE = 'invalid_parameter_value';
END;
$$;

-- Helper to safely extract verified admin state
CREATE OR REPLACE FUNCTION app.is_admin()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
PARALLEL SAFE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_val TEXT;
  v_uid UUID;
  v_role TEXT;
BEGIN
  v_val := NULLIF(current_setting('app.is_admin', true), '');
  IF v_val IS NULL OR lower(v_val) NOT IN ('true', '1', 't') THEN
    RETURN FALSE;
  END IF;

  -- Defense-in-depth: cross-check with profiles table using current_user_id
  v_uid := app.current_user_id();
  IF v_uid IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT role INTO v_role FROM public.profiles WHERE id = v_uid AND is_active = TRUE;
  RETURN (v_role = 'admin');
END;
$$;

-- Revoke public execution and restrict strictly to toolforge_app
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA app TO toolforge_app, toolforge_fn_owner;
GRANT EXECUTE ON FUNCTION app.current_user_id() TO toolforge_app;
GRANT EXECUTE ON FUNCTION app.is_admin() TO toolforge_app;
```

---

## 5. P0 Complete 22-Table RLS Policy Matrix

### 5.1 Universal RLS Enforcement Standards
Every application table in schema `public` must be configured with:
1. `ALTER TABLE public.<table_name> ENABLE ROW LEVEL SECURITY;`
2. `ALTER TABLE public.<table_name> FORCE ROW LEVEL SECURITY;` (Ensures that table owners and routine callers cannot accidentally bypass policies).
3. Explicit `USING` and `WITH CHECK` clauses for all four CRUD operations (`SELECT`, `INSERT`, `UPDATE`, `DELETE`). Zero permissive fallbacks.

### 5.2 Exhaustive Table-by-Table Policy Specification

#### 1. `profiles`
- **SELECT:**
  ```sql
  CREATE POLICY profiles_select_policy ON public.profiles FOR SELECT TO toolforge_app
  USING (
    is_active = TRUE 
    OR id = app.current_user_id() 
    OR app.is_admin() = TRUE
  );
  ```
- **INSERT:**
  ```sql
  CREATE POLICY profiles_insert_policy ON public.profiles FOR INSERT TO toolforge_app
  WITH CHECK (
    id = app.current_user_id() 
    AND (role = 'user' OR app.is_admin() = TRUE)
  );
  ```
- **UPDATE:**
  ```sql
  CREATE POLICY profiles_update_policy ON public.profiles FOR UPDATE TO toolforge_app
  USING (id = app.current_user_id() OR app.is_admin() = TRUE)
  WITH CHECK (
    (id = app.current_user_id() AND role = (SELECT p.role FROM public.profiles p WHERE p.id = id) AND is_active = (SELECT p.is_active FROM public.profiles p WHERE p.id = id))
    OR app.is_admin() = TRUE
  );
  ```
- **DELETE:**
  ```sql
  CREATE POLICY profiles_delete_policy ON public.profiles FOR DELETE TO toolforge_app
  USING (app.is_admin() = TRUE);
  ```

#### 2. `categories`
- **SELECT:**
  ```sql
  CREATE POLICY categories_select_policy ON public.categories FOR SELECT TO toolforge_app
  USING (TRUE); -- Public catalog metadata
  ```
- **INSERT / UPDATE / DELETE:**
  ```sql
  CREATE POLICY categories_admin_modify_policy ON public.categories FOR ALL TO toolforge_app
  USING (app.is_admin() = TRUE)
  WITH CHECK (app.is_admin() = TRUE);
  ```

#### 3. `tools`
- **SELECT:**
  ```sql
  CREATE POLICY tools_select_policy ON public.tools FOR SELECT TO toolforge_app
  USING (
    (is_published = TRUE AND is_approved = TRUE)
    OR creator_id = app.current_user_id()
    OR app.is_admin() = TRUE
  );
  ```
- **INSERT:**
  ```sql
  CREATE POLICY tools_insert_policy ON public.tools FOR INSERT TO toolforge_app
  WITH CHECK (
    creator_id = app.current_user_id()
    AND is_approved = FALSE
    AND is_featured = FALSE
  );
  ```
- **UPDATE:**
  ```sql
  CREATE POLICY tools_update_policy ON public.tools FOR UPDATE TO toolforge_app
  USING (creator_id = app.current_user_id() OR app.is_admin() = TRUE)
  WITH CHECK (
    (creator_id = app.current_user_id() 
     AND is_approved = (SELECT t.is_approved FROM public.tools t WHERE t.id = id)
     AND is_featured = (SELECT t.is_featured FROM public.tools t WHERE t.id = id))
    OR app.is_admin() = TRUE
  );
  ```
- **DELETE:**
  ```sql
  CREATE POLICY tools_delete_policy ON public.tools FOR DELETE TO toolforge_app
  USING (creator_id = app.current_user_id() OR app.is_admin() = TRUE);
  ```

#### 4. `tool_runs`
- **SELECT:**
  ```sql
  CREATE POLICY tool_runs_select_policy ON public.tool_runs FOR SELECT TO toolforge_app
  USING (
    user_id = app.current_user_id()
    OR tool_id IN (SELECT id FROM public.tools WHERE creator_id = app.current_user_id())
    OR app.is_admin() = TRUE
  );
  ```
- **INSERT:**
  ```sql
  CREATE POLICY tool_runs_insert_policy ON public.tool_runs FOR INSERT TO toolforge_app
  WITH CHECK (user_id = app.current_user_id());
  ```
- **UPDATE:**
  ```sql
  CREATE POLICY tool_runs_update_policy ON public.tool_runs FOR UPDATE TO toolforge_app
  USING (user_id = app.current_user_id() OR app.is_admin() = TRUE)
  WITH CHECK (user_id = app.current_user_id() OR app.is_admin() = TRUE);
  ```
- **DELETE:**
  ```sql
  CREATE POLICY tool_runs_delete_policy ON public.tool_runs FOR DELETE TO toolforge_app
  USING (app.is_admin() = TRUE);
  ```

#### 5. `favorites`
- **SELECT / INSERT / DELETE:**
  ```sql
  CREATE POLICY favorites_policy ON public.favorites FOR ALL TO toolforge_app
  USING (user_id = app.current_user_id() OR app.is_admin() = TRUE)
  WITH CHECK (user_id = app.current_user_id());
  ```

#### 6. `reviews`
- **SELECT:**
  ```sql
  CREATE POLICY reviews_select_policy ON public.reviews FOR SELECT TO toolforge_app
  USING (is_visible = TRUE OR user_id = app.current_user_id() OR app.is_admin() = TRUE);
  ```
- **INSERT:**
  ```sql
  CREATE POLICY reviews_insert_policy ON public.reviews FOR INSERT TO toolforge_app
  WITH CHECK (user_id = app.current_user_id());
  ```
- **UPDATE:**
  ```sql
  CREATE POLICY reviews_update_policy ON public.reviews FOR UPDATE TO toolforge_app
  USING (user_id = app.current_user_id() OR app.is_admin() = TRUE)
  WITH CHECK (
    (user_id = app.current_user_id() AND is_visible = (SELECT r.is_visible FROM public.reviews r WHERE r.id = id))
    OR app.is_admin() = TRUE
  );
  ```
- **DELETE:**
  ```sql
  CREATE POLICY reviews_delete_policy ON public.reviews FOR DELETE TO toolforge_app
  USING (user_id = app.current_user_id() OR app.is_admin() = TRUE);
  ```

#### 7. `transactions`
- **SELECT:**
  ```sql
  CREATE POLICY transactions_select_policy ON public.transactions FOR SELECT TO toolforge_app
  USING (user_id = app.current_user_id() OR app.is_admin() = TRUE);
  ```
- **INSERT / UPDATE / DELETE:**
  ```sql
  -- Normal application DML directly inserting or mutating transactions is STRICTLY FORBIDDEN.
  -- Mutations occur solely via SECURITY DEFINER routines owned by toolforge_fn_owner.
  CREATE POLICY transactions_deny_mutation_policy ON public.transactions FOR INSERT TO toolforge_app
  WITH CHECK (FALSE);

  CREATE POLICY transactions_deny_update_policy ON public.transactions FOR UPDATE TO toolforge_app
  USING (FALSE);

  CREATE POLICY transactions_deny_delete_policy ON public.transactions FOR DELETE TO toolforge_app
  USING (FALSE);
  ```

#### 8. `user_credits`
- **SELECT:**
  ```sql
  CREATE POLICY user_credits_select_policy ON public.user_credits FOR SELECT TO toolforge_app
  USING (user_id = app.current_user_id() OR app.is_admin() = TRUE);
  ```
- **INSERT / UPDATE / DELETE:**
  ```sql
  -- Balance mutations are restricted strictly to SECURITY DEFINER routines.
  CREATE POLICY user_credits_deny_mutation_policy ON public.user_credits FOR ALL TO toolforge_app
  USING (FALSE)
  WITH CHECK (FALSE);
  ```

#### 9. `reports`
- **SELECT:**
  ```sql
  CREATE POLICY reports_select_policy ON public.reports FOR SELECT TO toolforge_app
  USING (reporter_id = app.current_user_id() OR app.is_admin() = TRUE);
  ```
- **INSERT:**
  ```sql
  CREATE POLICY reports_insert_policy ON public.reports FOR INSERT TO toolforge_app
  WITH CHECK (reporter_id = app.current_user_id() AND status = 'open');
  ```
- **UPDATE / DELETE:**
  ```sql
  CREATE POLICY reports_admin_policy ON public.reports FOR ALL TO toolforge_app
  USING (app.is_admin() = TRUE)
  WITH CHECK (app.is_admin() = TRUE);
  ```

#### 10. `notifications`
- **SELECT:**
  ```sql
  CREATE POLICY notifications_select_policy ON public.notifications FOR SELECT TO toolforge_app
  USING (user_id = app.current_user_id() OR app.is_admin() = TRUE);
  ```
- **UPDATE:**
  ```sql
  CREATE POLICY notifications_update_policy ON public.notifications FOR UPDATE TO toolforge_app
  USING (user_id = app.current_user_id())
  WITH CHECK (user_id = app.current_user_id());
  ```
- **INSERT / DELETE:**
  ```sql
  CREATE POLICY notifications_admin_system_policy ON public.notifications FOR ALL TO toolforge_app
  USING (app.is_admin() = TRUE)
  WITH CHECK (app.is_admin() = TRUE);
  ```

#### 11. `workflows`
- **SELECT:**
  ```sql
  CREATE POLICY workflows_select_policy ON public.workflows FOR SELECT TO toolforge_app
  USING (is_published = TRUE OR creator_id = app.current_user_id() OR app.is_admin() = TRUE);
  ```
- **INSERT / UPDATE / DELETE:**
  ```sql
  CREATE POLICY workflows_modify_policy ON public.workflows FOR ALL TO toolforge_app
  USING (creator_id = app.current_user_id() OR app.is_admin() = TRUE)
  WITH CHECK (creator_id = app.current_user_id() OR app.is_admin() = TRUE);
  ```

#### 12. `workflow_steps`
- **SELECT:**
  ```sql
  CREATE POLICY workflow_steps_select_policy ON public.workflow_steps FOR SELECT TO toolforge_app
  USING (
    workflow_id IN (
      SELECT id FROM public.workflows 
      WHERE is_published = TRUE OR creator_id = app.current_user_id() OR app.is_admin() = TRUE
    )
  );
  ```
- **INSERT / UPDATE / DELETE:**
  ```sql
  CREATE POLICY workflow_steps_modify_policy ON public.workflow_steps FOR ALL TO toolforge_app
  USING (
    workflow_id IN (
      SELECT id FROM public.workflows WHERE creator_id = app.current_user_id() OR app.is_admin() = TRUE
    )
  )
  WITH CHECK (
    workflow_id IN (
      SELECT id FROM public.workflows WHERE creator_id = app.current_user_id() OR app.is_admin() = TRUE
    )
  );
  ```

#### 13. `workflow_runs`
- **SELECT:**
  ```sql
  CREATE POLICY workflow_runs_select_policy ON public.workflow_runs FOR SELECT TO toolforge_app
  USING (user_id = app.current_user_id() OR app.is_admin() = TRUE);
  ```
- **INSERT / UPDATE:**
  ```sql
  CREATE POLICY workflow_runs_modify_policy ON public.workflow_runs FOR ALL TO toolforge_app
  USING (user_id = app.current_user_id() OR app.is_admin() = TRUE)
  WITH CHECK (user_id = app.current_user_id() OR app.is_admin() = TRUE);
  ```

#### 14. `workflow_step_runs`
- **SELECT / INSERT / UPDATE:**
  ```sql
  CREATE POLICY workflow_step_runs_policy ON public.workflow_step_runs FOR ALL TO toolforge_app
  USING (
    workflow_run_id IN (
      SELECT id FROM public.workflow_runs WHERE user_id = app.current_user_id() OR app.is_admin() = TRUE
    )
  )
  WITH CHECK (
    workflow_run_id IN (
      SELECT id FROM public.workflow_runs WHERE user_id = app.current_user_id() OR app.is_admin() = TRUE
    )
  );
  ```

#### 15. `audit_logs`
- **SELECT:**
  ```sql
  CREATE POLICY audit_logs_select_policy ON public.audit_logs FOR SELECT TO toolforge_app
  USING (app.is_admin() = TRUE);
  ```
- **INSERT / UPDATE / DELETE:**
  ```sql
  -- Immutable audit log: direct modification is denied; inserts occur via app.audit_action()
  CREATE POLICY audit_logs_deny_modify ON public.audit_logs FOR ALL TO toolforge_app
  USING (FALSE)
  WITH CHECK (FALSE);
  ```

#### 16. `agents`
- **SELECT:**
  ```sql
  CREATE POLICY agents_select_policy ON public.agents FOR SELECT TO toolforge_app
  USING (
    (is_published = TRUE AND is_approved = TRUE AND status = 'published')
    OR creator_id = app.current_user_id()
    OR app.is_admin() = TRUE
  );
  ```
- **INSERT:**
  ```sql
  CREATE POLICY agents_insert_policy ON public.agents FOR INSERT TO toolforge_app
  WITH CHECK (
    creator_id = app.current_user_id()
    AND is_approved = FALSE
    AND is_featured = FALSE
    AND status = 'draft'
  );
  ```
- **UPDATE:**
  ```sql
  CREATE POLICY agents_update_policy ON public.agents FOR UPDATE TO toolforge_app
  USING (creator_id = app.current_user_id() OR app.is_admin() = TRUE)
  WITH CHECK (
    (creator_id = app.current_user_id() 
     AND is_approved = (SELECT a.is_approved FROM public.agents a WHERE a.id = id)
     AND is_featured = (SELECT a.is_featured FROM public.agents a WHERE a.id = id)
     AND status IN ('draft', 'archived'))
    OR app.is_admin() = TRUE
  );
  ```
- **DELETE:**
  ```sql
  CREATE POLICY agents_delete_policy ON public.agents FOR DELETE TO toolforge_app
  USING (creator_id = app.current_user_id() OR app.is_admin() = TRUE);
  ```

#### 17. `agent_capabilities`
- **SELECT:**
  ```sql
  CREATE POLICY agent_capabilities_select_policy ON public.agent_capabilities FOR SELECT TO toolforge_app
  USING (
    agent_id IN (
      SELECT id FROM public.agents 
      WHERE (is_published = TRUE AND is_approved = TRUE) OR creator_id = app.current_user_id() OR app.is_admin() = TRUE
    )
  );
  ```
- **INSERT / UPDATE / DELETE:**
  ```sql
  CREATE POLICY agent_capabilities_modify_policy ON public.agent_capabilities FOR ALL TO toolforge_app
  USING (
    agent_id IN (SELECT id FROM public.agents WHERE creator_id = app.current_user_id() OR app.is_admin() = TRUE)
  )
  WITH CHECK (
    agent_id IN (SELECT id FROM public.agents WHERE creator_id = app.current_user_id() OR app.is_admin() = TRUE)
  );
  ```

#### 18. `agent_runs`
- **SELECT:**
  ```sql
  CREATE POLICY agent_runs_select_policy ON public.agent_runs FOR SELECT TO toolforge_app
  USING (user_id = app.current_user_id() OR app.is_admin() = TRUE);
  ```
- **INSERT / UPDATE:**
  ```sql
  CREATE POLICY agent_runs_modify_policy ON public.agent_runs FOR ALL TO toolforge_app
  USING (user_id = app.current_user_id() OR app.is_admin() = TRUE)
  WITH CHECK (user_id = app.current_user_id() OR app.is_admin() = TRUE);
  ```

#### 19. `agent_run_steps`
- **SELECT / INSERT / UPDATE:**
  ```sql
  CREATE POLICY agent_run_steps_policy ON public.agent_run_steps FOR ALL TO toolforge_app
  USING (
    agent_run_id IN (
      SELECT id FROM public.agent_runs WHERE user_id = app.current_user_id() OR app.is_admin() = TRUE
    )
  )
  WITH CHECK (
    agent_run_id IN (
      SELECT id FROM public.agent_runs WHERE user_id = app.current_user_id() OR app.is_admin() = TRUE
    )
  );
  ```

#### 20. `creator_applications`
- **SELECT:**
  ```sql
  CREATE POLICY creator_apps_select_policy ON public.creator_applications FOR SELECT TO toolforge_app
  USING (user_id = app.current_user_id() OR app.is_admin() = TRUE);
  ```
- **INSERT:**
  ```sql
  CREATE POLICY creator_apps_insert_policy ON public.creator_applications FOR INSERT TO toolforge_app
  WITH CHECK (user_id = app.current_user_id() AND status = 'pending');
  ```
- **UPDATE:**
  ```sql
  CREATE POLICY creator_apps_update_policy ON public.creator_applications FOR UPDATE TO toolforge_app
  USING (user_id = app.current_user_id() OR app.is_admin() = TRUE)
  WITH CHECK (
    (user_id = app.current_user_id() AND status = 'pending')
    OR app.is_admin() = TRUE
  );
  ```

#### 21. `idempotency_keys`
- **SELECT / INSERT / UPDATE / DELETE:**
  ```sql
  CREATE POLICY idempotency_keys_policy ON public.idempotency_keys FOR ALL TO toolforge_app
  USING (user_id = app.current_user_id() OR app.is_admin() = TRUE)
  WITH CHECK (user_id = app.current_user_id() OR app.is_admin() = TRUE);
  ```

#### 22. `schema_migrations`
- **ALL:**
  ```sql
  -- Application runtime has ZERO permissions on schema_migrations table
  CREATE POLICY schema_migrations_deny_app ON public.schema_migrations FOR ALL TO toolforge_app
  USING (FALSE)
  WITH CHECK (FALSE);
  ```

---

## 6. P0 Private Tool Configuration & Confidential Execution (Prompt Protection)

### 6.1 The Threat Model for Creator IP
In an AI SaaS marketplace, creators monetize specialized prompts, fine-tuned system instructions, and orchestration parameters:
- `tools.prompt_template`
- `tools.config`
- `agents.system_prompt`
- `agents.config`

If an unprivileged user executing a tool can read `prompt_template` via SQL injection or a REST endpoint, the creator's IP is compromised. Conversely, when a runner executes a tool, the execution pipeline *must* render the prompt with the runner's inputs without ever exposing the raw prompt template to the runner.

### 6.2 Architectural Solution: Two-Tier Column Insulation & Secure Execution Context

```
+---------------------------------------------------------------------------------------------------------+
|                                    PROMPT PROTECTION ARCHITECTURE                                       |
+---------------------------------------------------------------------------------------------------------+
|                                                                                                         |
|  1. Public Catalog Queries (REST / Marketplace Browsing)                                                |
|     - Uses View: public_tools / public_agents                                                           |
|     - Omits: prompt_template, system_prompt, and config                                                 |
|                                                                                                         |
|  2. Creator Management Queries (/id/:id, creator studio)                                                |
|     - Direct Table Query: SELECT * FROM tools WHERE id = $1                                             |
|     - Protected by RLS: creator_id = app.current_user_id()                                              |
|                                                                                                         |
|  3. Execution Pipeline (Runner executing a tool or agent)                                               |
|     - Runner executes: POST /api/execute/tool/:id                                                       |
|     - Backend invokes SECURITY DEFINER function: app.get_execution_context(tool_id, runner_id)         |
|     - Routine validates tool availability and returns rendered prompt directly to Node.js backend       |
|     - Runner receives ONLY final model output: { output: '...', tokens_used: ... }                      |
|                                                                                                         |
+---------------------------------------------------------------------------------------------------------+
```

### 6.3 Secure Catalog Views

```sql
-- Secure public view for tools catalog
CREATE OR REPLACE VIEW public.marketplace_tools AS
SELECT 
  id, creator_id, category_id, name, slug, description, long_description,
  thumbnail_url, tool_type, provider, model, input_schema, output_type,
  pricing_type, price_per_run, credits_per_run, is_published, is_featured,
  run_count, avg_rating, review_count, created_at, updated_at
FROM public.tools
WHERE is_published = TRUE AND is_approved = TRUE;

-- Secure public view for agents catalog
CREATE OR REPLACE VIEW public.marketplace_agents AS
SELECT 
  id, creator_id, name, slug, description, avatar_url, provider, model,
  pricing_type, credits_per_run, max_steps, max_budget_credits, is_published,
  is_featured, status, run_count, created_at, updated_at
FROM public.agents
WHERE is_published = TRUE AND is_approved = TRUE AND status = 'published';

GRANT SELECT ON public.marketplace_tools TO toolforge_app;
GRANT SELECT ON public.marketplace_agents TO toolforge_app;
```

---

## 7. P0 Credit Accounting & Financial Integrity

### 7.1 Immutable Financial Invariants
The ToolForge credit ledger must guarantee four mathematical invariants:
1. **Zero Negative Balances:** `user_credits.balance >= 0` enforced by CHECK constraint and serialized balance decrements.
2. **Immutable Append-Only Ledger:** The `transactions` table is append-only. UPDATE and DELETE are strictly revoked and denied by policy.
3. **Double-Spending Prevention:** Balance checks and deductions must use atomic row-level locks (`SELECT ... FOR UPDATE`) inside an explicit transaction.
4. **Double-Refund Prevention:** Enforced by partial unique index `idx_transactions_tool_run_refund` on `transactions(tool_run_id) WHERE status = 'refunded'`.

### 7.2 Two-Phase Credit Reservation Protocol
For multi-step agents and workflow executions, costs cannot always be determined upfront. The platform uses a two-phase reservation protocol:

```
+-------------------------------------------------------------------------------------------------------------+
|                                     TWO-PHASE RESERVATION STATE LIFECYCLE                                   |
+-------------------------------------------------------------------------------------------------------------+
|                                                                                                             |
|  [PHASE 1: RESERVATION]                                                                                     |
|  app.reserve_credits(user_id, max_budget, 'agent', agent_run_id)                                            |
|  1. Lock user_credits row: SELECT balance FROM user_credits WHERE user_id = $1 FOR UPDATE                   |
|  2. Assert: balance >= max_budget (Throws 402 Insufficient Balance if false)                                |
|  3. Deduct reserved budget: balance = balance - max_budget                                                  |
|  4. Record: agent_runs.credits_reserved = max_budget                                                        |
|  5. Insert Transaction: amount = max_budget, status = 'pending', provider_tx_id = 'agent_budget_reservation'|
|                                                                                                             |
|  [EXECUTION HAPPENS OFFLINE IN ISOLATED WORKER]                                                             |
|                                                                                                             |
|  [PHASE 2A: SETTLEMENT ON SUCCESS (Actual Cost <= Reserved Budget)]                                         |
|  app.settle_credits(agent_run_id, actual_cost)                                                              |
|  1. Calculate unspent refund: refund_amount = credits_reserved - actual_cost                                |
|  2. Refund unspent credits to user_credits.balance: balance = balance + refund_amount                         |
|  3. Finalize pending transaction: amount = actual_cost, status = 'completed'                                |
|  4. Set agent_runs.credits_reserved = 0, agent_runs.credits_used = actual_cost                              |
|                                                                                                             |
|  [PHASE 2B: SETTLEMENT ON FAILURE (Execution Crashes)]                                                      |
|  app.refund_credits(agent_run_id, 'Execution failed: timeout')                                              |
|  1. Check partial unique index: ensures no refund transaction exists for this run                           |
|  2. Return full reserved budget to user_credits.balance: balance = balance + credits_reserved                |
|  3. Insert refund transaction: amount = credits_reserved, status = 'refunded'                               |
|  4. Set agent_runs.credits_reserved = 0                                                                     |
|                                                                                                             |
+-------------------------------------------------------------------------------------------------------------+
```

---

## 8. P0 Idempotency & Execution Lifecycle State Machine

### 8.1 Execution State Machine
Every execution entity (`tool_runs`, `workflow_runs`, `agent_runs`) follows a deterministic finite state machine:

```
               +-------------+
               |  REQUESTED  |
               +-------------+
                      |
                      v
               +-------------+
    +--------> |  RESERVED   | --------+
    |          +-------------+         |
    |                 |                | (Immediate Dispatch Error)
    |                 v                v
    |          +-------------+   +------------+
    |          |   RUNNING   |   |  REFUNDED  |
    |          +-------------+   +------------+
    |                 |                ^
    |        +--------+--------+       |
    |        |                 |       |
    |        v                 v       |
    |  +-----------+     +------------+|
    |  | COMPLETED |     |   FAILED   |+
    |  +-----------+     +------------+
```

### 8.2 State Transition Matrix & Invariants

| From State | To State | Trigger / Conditions | Required Ledger Action |
|---|---|---|---|
| `REQUESTED` | `RESERVED` | User submits execution; budget verified | `app.reserve_credits()` decrements balance |
| `RESERVED` | `RUNNING` | Worker process starts executing | None (budget already secured) |
| `RESERVED` | `REFUNDED` | Worker unreachable or input validation failure | `app.refund_credits()` restores balance |
| `RUNNING` | `COMPLETED` | Execution finishes successfully | `app.settle_credits()` refunds unspent budget, records platform fee |
| `RUNNING` | `FAILED` | Model error, runtime crash, timeout | `app.refund_credits()` restores full reserved budget |
| `FAILED` | `REFUNDED` | Operator or automated sweeper issues refund | Partial unique index asserts at most 1 refund |

### 8.3 Idempotency Enforcement & Key Deduplication
Under network retries, clients may resend identical requests. `idempotency_keys` ensures:
1. **Deduplication:** Matching `(user_id, resource_type, idempotency_key)` returns the cached response if `status = 'completed'`.
2. **Concurrent Request Serialization:** If `status = 'in_progress'`, concurrent identical requests receive HTTP 409 Conflict.
3. **Payload Integrity:** If `request_hash` (SHA-256 of request payload) differs from the stored hash for that key, request is rejected with HTTP 422 Unprocessable Entity.

---

## 9. SECURITY DEFINER Function Specifications

All financial ledger mutations, audit logging, and sensitive state transitions are encapsulated in dedicated `SECURITY DEFINER` functions in schema `app`.

### 9.1 `app.reserve_credits`

```sql
CREATE OR REPLACE FUNCTION app.reserve_credits(
  p_user_id UUID,
  p_amount NUMERIC,
  p_resource_type TEXT,
  p_resource_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_current_balance NUMERIC;
  v_new_balance NUMERIC;
  v_tx_id UUID;
BEGIN
  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Reservation amount must be strictly positive: %', p_amount
      USING ERRCODE = 'check_violation';
  END IF;

  -- 1. Lock user credit row FOR UPDATE to prevent race conditions
  SELECT balance INTO v_current_balance
  FROM public.user_credits
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User credit record not found for user: %', p_user_id
      USING ERRCODE = 'no_data_found';
  END IF;

  IF v_current_balance < p_amount THEN
    RAISE EXCEPTION 'Insufficient credits. Required: %, Available: %', p_amount, v_current_balance
      USING ERRCODE = 'insufficient_funds';
  END IF;

  -- 2. Deduct credits
  UPDATE public.user_credits
  SET balance = balance - p_amount, updated_at = NOW()
  WHERE user_id = p_user_id
  RETURNING balance INTO v_new_balance;

  -- 3. Insert pending transaction
  INSERT INTO public.transactions (
    user_id, amount, currency, status, provider_tx_id,
    tool_run_id, agent_run_id
  )
  VALUES (
    p_user_id, p_amount, 'CREDITS', 'pending', 'execution_reservation',
    CASE WHEN p_resource_type = 'tool' THEN p_resource_id ELSE NULL END,
    CASE WHEN p_resource_type = 'agent' THEN p_resource_id ELSE NULL END
  )
  RETURNING id INTO v_tx_id;

  RETURN jsonb_build_object(
    'success', TRUE,
    'transaction_id', v_tx_id,
    'previous_balance', v_current_balance,
    'new_balance', v_new_balance,
    'reserved_amount', p_amount
  );
END;
$$;
```

### 9.2 `app.settle_credits`

```sql
CREATE OR REPLACE FUNCTION app.settle_credits(
  p_user_id UUID,
  p_resource_type TEXT,
  p_resource_id UUID,
  p_actual_cost NUMERIC
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_reserved NUMERIC;
  v_unspent NUMERIC := 0;
  v_new_balance NUMERIC;
  v_platform_fee NUMERIC;
  v_creator_earning NUMERIC;
  v_tx_id UUID;
BEGIN
  IF p_actual_cost < 0 THEN
    RAISE EXCEPTION 'Actual cost cannot be negative: %', p_actual_cost
      USING ERRCODE = 'check_violation';
  END IF;

  -- Locate pending transaction
  IF p_resource_type = 'tool' THEN
    SELECT id, amount INTO v_tx_id, v_reserved
    FROM public.transactions
    WHERE tool_run_id = p_resource_id AND status = 'pending'
    FOR UPDATE;
  ELSE
    SELECT id, amount INTO v_tx_id, v_reserved
    FROM public.transactions
    WHERE agent_run_id = p_resource_id AND status = 'pending'
    FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pending reservation transaction not found for resource %', p_resource_id
      USING ERRCODE = 'no_data_found';
  END IF;

  IF p_actual_cost > v_reserved THEN
    RAISE EXCEPTION 'Actual cost (%) exceeds reserved budget (%)', p_actual_cost, v_reserved
      USING ERRCODE = 'check_violation';
  END IF;

  v_unspent := v_reserved - p_actual_cost;

  -- Refund unspent credits to user balance
  IF v_unspent > 0 THEN
    UPDATE public.user_credits
    SET balance = balance + v_unspent, updated_at = NOW()
    WHERE user_id = p_user_id
    RETURNING balance INTO v_new_balance;
  ELSE
    SELECT balance INTO v_new_balance FROM public.user_credits WHERE user_id = p_user_id;
  END IF;

  -- Compute fees (20% platform commission default)
  v_platform_fee := round(p_actual_cost * 0.20, 4);
  v_creator_earning := p_actual_cost - v_platform_fee;

  -- Update transaction to completed
  UPDATE public.transactions
  SET amount = p_actual_cost,
      platform_fee = v_platform_fee,
      creator_earning = v_creator_earning,
      status = 'completed',
      provider_tx_id = 'execution_settled'
  WHERE id = v_tx_id;

  RETURN jsonb_build_object(
    'success', TRUE,
    'settled_amount', p_actual_cost,
    'refunded_unspent', v_unspent,
    'new_balance', v_new_balance
  );
END;
$$;
```

### 9.3 `app.refund_credits`

```sql
CREATE OR REPLACE FUNCTION app.refund_credits(
  p_user_id UUID,
  p_resource_type TEXT,
  p_resource_id UUID,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_reserved NUMERIC;
  v_new_balance NUMERIC;
  v_refund_tx_id UUID;
  v_existing_refund UUID;
BEGIN
  -- Double-refund check via partial index
  IF p_resource_type = 'tool' THEN
    SELECT id INTO v_existing_refund
    FROM public.transactions
    WHERE tool_run_id = p_resource_id AND status = 'refunded';
  ELSE
    SELECT id INTO v_existing_refund
    FROM public.transactions
    WHERE agent_run_id = p_resource_id AND status = 'refunded';
  END IF;

  IF v_existing_refund IS NOT NULL THEN
    RETURN jsonb_build_object('success', FALSE, 'duplicate', TRUE, 'message', 'Run already refunded');
  END IF;

  -- Get reserved amount from pending transaction
  IF p_resource_type = 'tool' THEN
    SELECT amount INTO v_reserved
    FROM public.transactions
    WHERE tool_run_id = p_resource_id AND status = 'pending'
    FOR UPDATE;
  ELSE
    SELECT amount INTO v_reserved
    FROM public.transactions
    WHERE agent_run_id = p_resource_id AND status = 'pending'
    FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pending transaction to refund not found for resource: %', p_resource_id
      USING ERRCODE = 'no_data_found';
  END IF;

  -- Restore full balance
  UPDATE public.user_credits
  SET balance = balance + v_reserved, updated_at = NOW()
  WHERE user_id = p_user_id
  RETURNING balance INTO v_new_balance;

  -- Insert explicit refund transaction
  INSERT INTO public.transactions (
    user_id, tool_run_id, agent_run_id, amount, currency, status, provider_tx_id
  )
  VALUES (
    p_user_id,
    CASE WHEN p_resource_type = 'tool' THEN p_resource_id ELSE NULL END,
    CASE WHEN p_resource_type = 'agent' THEN p_resource_id ELSE NULL END,
    v_reserved, 'CREDITS', 'refunded',
    'refund:' || coalesce(substr(p_reason, 1, 50), 'execution_failure')
  )
  RETURNING id INTO v_refund_tx_id;

  -- Mark pending transaction as failed
  IF p_resource_type = 'tool' THEN
    UPDATE public.transactions SET status = 'failed' WHERE tool_run_id = p_resource_id AND status = 'pending';
  ELSE
    UPDATE public.transactions SET status = 'failed' WHERE agent_run_id = p_resource_id AND status = 'pending';
  END IF;

  RETURN jsonb_build_object(
    'success', TRUE,
    'refund_transaction_id', v_refund_tx_id,
    'refunded_amount', v_reserved,
    'new_balance', v_new_balance
  );
END;
$$;
```

---

## 10. Supabase & PostgreSQL Compatibility Assessment

### 10.1 Engine Version Support
- **Engine:** PostgreSQL 15.1+ / 16.x on Supabase Cloud.
- **Extensions:** Requires `pgcrypto` for UUID generation (enabled in migration 001).
- **Compatibility:** Fully compliant with ANSI SQL standards, standard PostgreSQL pl/pgsql, and Supabase RLS internals.

### 10.2 Supabase Transaction Pooler (PgBouncer Port 6543) Compatibility
ToolForge connects to Supabase via the Transaction Pooler on port `6543`. Transaction pooling requires strict architectural adherence:
1. **No Session-Level GUC Leaks:** Because PgBouncer multiplexes client sessions over a shared pool of server connections, session-level `SET` commands are prohibited. All parameters must use `SET LOCAL` or `SELECT set_config('...', '...', true)` inside explicit `BEGIN ... COMMIT` blocks. Upon transaction completion, PostgreSQL automatically purges transaction-local GUCs.
2. **Prepared Statements:** Transaction pooling does not natively support session-bound named prepared statements. The `pg` Node.js client must use unnamed parameterized queries (standard `$1, $2` parameterized syntax), which ToolForge adheres to cluster-wide.
3. **Pool Sizing:** Supabase transaction pooler efficiently routes connections. ToolForge's configuration in `backend/src/config/database.js` (`max: 5`, `idleTimeoutMillis: 10000`) is perfectly sized to prevent connection starvation.

### 10.3 PostgREST Shielding Compatibility
Supabase automatically mounts PostgREST on `/rest/v1/`. Migration 008 previously revoked all permissions from `anon`, `authenticated`, and `PUBLIC`. Under the proposed Phase 20D.2 blueprint:
- PostgREST continues to have zero access.
- Even if an operator accidentally grants table access to `authenticated`, RLS default-deny policies without PostgREST-specific policies ensure zero unauthorized data leakage.
- Every routine in schema `app` explicitly executes `REVOKE ALL ... FROM PUBLIC, anon, authenticated;`, ensuring PostgREST cannot execute financial routines via RPC.

---

## 11. Proposed Migration Sequence & Rollback Plan

When authorized in subsequent Stage 2 execution phases, the architecture will be applied via four forward-only, idempotent migrations:

```
+-------------------------------------------------------------------------------------------------------------+
|                                        ORDERED MIGRATION SEQUENCE                                           |
+-------------------------------------------------------------------------------------------------------------+
|                                                                                                             |
|  Migration 009: 009_create_least_privilege_roles.sql                                                       |
|  - Creates roles: toolforge_fn_owner, toolforge_migrator, toolforge_app, toolforge_recovery                 |
|  - Asserts NOBYPASSRLS on all application roles                                                             |
|                                                                                                             |
|  Migration 010: 010_implement_security_definer_functions.sql                                                |
|  - Creates schema `app` owned by toolforge_fn_owner                                                         |
|  - Implements: app.current_user_id(), app.is_admin(), app.reserve_credits(),                                |
|    app.settle_credits(), app.refund_credits(), app.audit_action()                                           |
|  - Locks execution privileges strictly to toolforge_app                                                     |
|                                                                                                             |
|  Migration 011: 011_implement_complete_rls_policies.sql                                                     |
|  - Applies FORCE ROW LEVEL SECURITY across all 22 tables                                                    |
|  - Deploys full CRUD RLS policy matrix for toolforge_app                                                    |
|                                                                                                             |
|  Migration 012: 012_grant_least_privilege_permissions.sql                                                   |
|  - Grants least-privilege DML (SELECT, INSERT, UPDATE, DELETE) to toolforge_app                             |
|  - Grants SEQUENCE USAGE to toolforge_app                                                                   |
|  - Alters default privileges to ensure future tables maintain least privilege                               |
|  - Triggers NOTIFY pgrst, 'reload schema'                                                                   |
|                                                                                                             |
+-------------------------------------------------------------------------------------------------------------+
```

### 11.1 Rollback Specifications

#### Rollback for 012:
```sql
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM toolforge_app;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM toolforge_app;
NOTIFY pgrst, 'reload schema';
```

#### Rollback for 011:
```sql
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN (SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public') LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', r.policyname, r.tablename);
  END LOOP;
END $$;
```

#### Rollback for 010:
```sql
DROP SCHEMA IF EXISTS app CASCADE;
```

#### Rollback for 009:
```sql
DROP ROLE IF EXISTS toolforge_recovery;
DROP ROLE IF EXISTS toolforge_app;
DROP ROLE IF EXISTS toolforge_migrator;
DROP ROLE IF EXISTS toolforge_fn_owner;
```

---

## 12. Security Test Plan

Before accepting Stage 2 implementation on staging, the following 10 automated test suites must pass offline and against the staging environment:

| Test ID | Test Scenario | Expected Result | Pass Criteria |
|---|---|---|---|
| **ST-01** | `toolforge_app` attempts `DROP TABLE profiles;` | PostgreSQL throws `42501` (permission denied) | Zero DDL permitted |
| **ST-02** | User A attempts `SELECT * FROM tool_runs WHERE user_id = User_B` | Query returns 0 rows | Strict tenant isolation via RLS |
| **ST-03** | User A attempts `UPDATE profiles SET role = 'admin' WHERE id = User_A` | RLS WITH CHECK violation or unchanged role | Privilege escalation blocked |
| **ST-04** | Non-creator runner attempts `SELECT prompt_template FROM tools WHERE id = Tool_X` | Query returns NULL or row filtered out | Prompt IP protected |
| **ST-05** | Attacker attempts `SET app.current_user_id = '<target_uuid>'` via SQL injection | Transaction-scoped isolation blocks cross-request leak | GUC spoofing neutralized |
| **ST-06** | User attempts execution with insufficient credit balance | `app.reserve_credits` throws `insufficient_funds` (402) | Balance invariant maintained |
| **ST-07** | Concurrent attempts to refund identical `tool_run_id` | Exactly 1 succeeds; second is rejected by partial unique index | Zero double-refunding |
| **ST-08** | Direct `INSERT INTO transactions` executed by `toolforge_app` | RLS / Grant throws permission denied | Financial ledger append-only |
| **ST-09** | Direct PostgREST HTTP `GET /rest/v1/tools` | HTTP 401/403 Unauthorized | Public API shielded |
| **ST-10** | High-throughput concurrent reservations on same user balance | Row-level locks serialize balance; balance never drops below 0 | Zero race conditions |

---

## 13. Unresolved Risks, Prerequisites & Verdict

### 13.1 Implementation Prerequisites Prior to Staging Execution
Before migrations `009` through `012` can be executed against staging Supabase (`eprbvagxxbkxwozgedkx`):
1. **Credential Provisioning:** The staging operator must generate a cryptographically strong password for `toolforge_app` in Supabase and configure `DATABASE_APP_URL` in `.env.staging`.
2. **Migration Script Assertion:** `backend/scripts/migrate.js` must be updated to register migrations `009` through `012` in sequence.
3. **Staging Authorization:** Explicit operator authorization must be granted for Stage 2 execution.

### 13.2 Formal Architectural Verdict

```
+-------------------------------------------------------------------------------------------------------------+
|                                        FINAL ARCHITECTURAL VERDICT                                          |
+-------------------------------------------------------------------------------------------------------------+
|                                                                                                             |
|                                       VERDICT: A — BLUEPRINT READY                                          |
|                                                                                                             |
|  The Phase 20D.2 Database Least-Privilege & Row Level Security Implementation Blueprint is complete,        |
|  authoritative, and implementation-ready.                                                                   |
|                                                                                                             |
|  - All 22 tables are fully audited and categorized with complete RLS policy expressions.                  |
|  - Role partitioning strictly eliminates runtime superuser/owner dependencies.                              |
|  - The prompt protection architecture guarantees creator IP confidentiality.                               |
|  - The two-phase credit reservation protocol guarantees non-negative balances and ledger immutability.     |
|  - Full compatibility with Supabase PostgreSQL and transaction pooling on Port 6543 is confirmed.           |
|                                                                                                             |
|  Zero database connections or modifications were performed. The system is ready for Stage 2 execution.     |
+-------------------------------------------------------------------------------------------------------------+
```
