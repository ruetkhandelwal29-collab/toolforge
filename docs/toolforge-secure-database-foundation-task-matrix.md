# ToolForge — Milestone A: Secure Database Foundation Task Matrix

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Milestone:** A — Secure Database Foundation  
**Mode:** STRICT SOURCE CODE MODIFICATIONS (BATCH 1 COMPLETED)  
**Document Date:** November 24, 2026  
**Status:** BATCH 1 COMPLETE (Tasks M-A.1, M-A.2, M-A.3 Implemented & Verified Offline)  

---

## 1. Overview & Execution Strategy

This task matrix defines the definitive, phased remediation plan required to resolve the blockers identified in the Consolidated Secure Database Foundation Assessment (`docs/toolforge-secure-database-foundation-assessment.md`). 

Tasks are organized into three sequential, atomic batches:
1. **Batch 1: Schema Parity, Integrity & Registry Cleanliness** (Source SQL and registry adjustments; offline-testable). **[COMPLETED IN SOURCE]**
2. **Batch 2: Migrator Credential Lifecycle & Runner Capabilities** (Runner dual-connection handling, password provisioning utility, and application role grant migration; offline-testable). **[NEXT]**
3. **Batch 3: Staging Verification, Execution & Beta Readiness** (Live staging execution under strict human authorization).

---

## 2. Master Remediation Task Matrix

| Task ID | Priority | Target Files | Problem Description | Implementation Summary / Status | Dependencies | Acceptance Criteria | Offline Tests | Staging Verification | Human Auth Required? |
|---|---|---|---|---|---|---|---|---|---|
| **M-A.1** | **P1** | `backend/migrations/010_agent_run_refund_uniqueness.sql`<br>`backend/scripts/migrate.js` | Migration `007` created a partial unique index on `transactions(tool_run_id)` for refunds, but omitted `agent_run_id`. Duplicate refund transactions could be recorded for agent runs. | **COMPLETE (Batch 1)**<br>Created additive Migration `010_agent_run_refund_uniqueness.sql` with `CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_agent_run_refund ON transactions(agent_run_id) WHERE status = 'refunded' AND agent_run_id IS NOT NULL;`. Added to `MIGRATION_REGISTRY`. Existing 001-009 immutability preserved. | None | Partial unique index defined; idempotent; adheres to Option B routine/index policy. | Verified in `migration-runner.test.js` Section 13 (all passing). | Query `pg_indexes` for `idx_transactions_agent_run_refund`. | No (Source only) |
| **M-A.2** | **P1** | `backend/scripts/migrate.js`<br>`backend/scripts/seed.js`<br>`backend/package.json` | `backend/seeds/001_categories.sql` was hardcoded in `MIGRATION_REGISTRY`, mixing mutable DML seeds with immutable DDL migrations and duplicating prefix `001`. | **COMPLETE (Batch 1)**<br>Decoupled `001_categories.sql` from `MIGRATION_REGISTRY`. Created dedicated standalone seed runner `backend/scripts/seed.js` with transaction isolation, sanitized errors, and environment protection. Added `LEGACY_COMPATIBILITY_ENTRIES` in `migrate.js` to verify existing staging migration history without gaps or re-execution. | None | `MIGRATION_REGISTRY` contains exactly 13 pure DDL schema migrations; seed runner operates independently; legacy history validated cleanly. | 13 tests in Section 13 of `migration-runner.test.js` verifying runner, seed safety, and legacy compatibility. | Check `schema_migrations` to confirm clean migration table history. | No (Source only) |
| **M-A.3** | **P1** | `backend/migrations/011_toolforge_migrator_default_privileges.sql`<br>`backend/scripts/migrate.js` | Default privileges neutralized in Migration 008 only covered role `postgres`. Future objects created by `toolforge_migrator` risk inheriting public defaults. | **COMPLETE (Batch 1)**<br>Created additive Migration `011_toolforge_migrator_default_privileges.sql` executing 3 separate `ALTER DEFAULT PRIVILEGES FOR ROLE toolforge_migrator REVOKE ALL ON [TABLES \| SEQUENCES \| ROUTINES] FROM anon, authenticated, PUBLIC;` statements. Preserves 009 immutability. | None | Default ACLs in `public` neutralized for both `postgres` and `toolforge_migrator`. | Verified in Section 13 of `migration-runner.test.js`. | Query `pg_default_acl` for grantee 0 (PUBLIC) under `toolforge_migrator`. | No (Source only) |
| **M-A.4** | **P0** | `backend/scripts/migrate.js`<br>`backend/src/config/env.js` | Migration runner previously only connected via single `DATABASE_URL`. It could not ingest `TOOLFORGE_MIGRATOR_DATABASE_URL` or authenticate as `toolforge_migrator` for post-009 migrations. | **COMPLETE (Batch 2)**<br>Implemented dual-connection runner in `migrate.js` with `resolveMigrationUrls` reading `TOOLFORGE_BOOTSTRAP_DATABASE_URL` (001-009) and `TOOLFORGE_MIGRATOR_DATABASE_URL` (010+). Rejects legacy fallback; enforces session identity matching; manages multi-stage advisory lock and pool lifecycle. | M-A.2 | Runner connects as `postgres` for pre-009/009 and connects as `toolforge_migrator` for 010+. | Verified in `batch-2-foundation.test.js` (all 11 runner tests passing). | Run dual-stage runner against staging database. | No (Source only) |
| **M-A.5** | **P0** | `backend/scripts/provision-credentials.js` | `toolforge_migrator` and `toolforge_app` were provisioned with `PASSWORD NULL`. Over TCP 5432, password authentication is rejected. No safe administrative provisioning script existed. | **COMPLETE (Batch 2)**<br>Created administrative utility `backend/scripts/provision-credentials.js`. Generates 256-bit URL-safe random secrets, validates role existence/login capability, rejects superuser alteration, enforces `--confirm-provisioning` opt-in flag, and masks secrets in all logs. | None | Script validates staging host, executes password provisioning idempotently, and never prints credentials in logs. | Verified in `batch-2-foundation.test.js` (all 12 provisioning tests passing). | Execute out-of-band under human supervision in Batch 3. | Yes (Requires staging execution approval) |
| **M-A.6** | **P0** | `docs/secure-database-permission-inventory.md`<br>`docs/secure-database-role-matrix.md` | Migration 009 transferred tables to `toolforge_migrator`, but granting blanket CRUD privileges to `toolforge_app` violates least privilege and exposes financial ledgers. Furthermore, caller-writable GUCs cannot enforce authenticated identity. | **BLOCKED / DEFERRED (Batch 2)**<br>Completed exhaustive 22-table permission inventory and identity trust analysis. Proved that GUC settings (`app.current_user_id`) cannot establish identity against SQL injection. Migration 012 is deferred until Procedural Routine Facade or Cryptographic Assertion Tokens are approved. Zero premature blanket grants created. | M-A.3, M-A.4 | Financial ledger remains append-only; identity trust boundaries formally analyzed; Migration 012 proposal formulated without premature execution. | Verified in `batch-2-foundation.test.js` (zero blanket grants, ledger append-only invariant). | Query `information_schema.role_table_grants` for `toolforge_app`. | No (Source only) |
| **M-A.7** | **P0** | Staging Supabase Database (`eprbvagxxbkxwozgedkx`) | The live staging database catalog state has not been verified against pre-flight assumptions. | **PENDING (Batch 3)**<br>Execute read-only Staging Verification Checklist (Section 9 of Assessment doc) via authorized SQL editor/session. | None | Catalog confirmed: 22 tables exist, owned by `postgres`, RLS enabled, 0 toolforge roles present. | N/A (Live staging read-only query) | Output reviewed and catalog match verified. | Yes (Read-only staging query authorization) |
| **M-A.8** | **P0** | Staging Supabase Database (`eprbvagxxbkxwozgedkx`) | Migrations `001` through `009` must be applied in staging to establish the secure role and schema foundation. | **PENDING (Batch 3)**<br>Execute `node backend/scripts/migrate.js` in staging mode using privileged `DATABASE_URL` (as role `postgres`). | M-A.1, M-A.2, M-A.3, M-A.7 | Migrations 001–009 successfully applied; runner pauses cleanly before migrator-owned migrations. | Verified by offline test suite (175 tests). | Post-flight check: 21 tables owned by `toolforge_migrator`, domain schemas created. | Yes (Requires execution authorization) |
| **M-A.9** | **P0** | Staging Supabase Database (`eprbvagxxbkxwozgedkx`) | `toolforge_migrator` and `toolforge_app` require secure passwords to enable network authentication over port 5432. | **PENDING (Batch 3)**<br>Execute `node backend/scripts/provision-credentials.js` under human supervision to assign cryptographically strong passwords. | M-A.5, M-A.8 | Passwords provisioned in Supabase; `TOOLFORGE_MIGRATOR_DATABASE_URL` and `DATABASE_APP_URL` generated. | Password generator test passes. | Test TCP connection as `toolforge_migrator` and `toolforge_app`. | Yes (Production/staging secret generation) |
| **M-A.10** | **P0** | Staging Supabase Database (`eprbvagxxbkxwozgedkx`) | Migrations `010`, `011`, and `012` must be executed by `toolforge_migrator` to finalize refund uniqueness, default privileges, and grant `toolforge_app` table access. | **PENDING (Batch 3)**<br>Execute `node backend/scripts/migrate.js` with `TOOLFORGE_MIGRATOR_DATABASE_URL` to apply Migrations 010–012. | M-A.4, M-A.6, M-A.9 | Migrations 010–012 recorded in `schema_migrations`; grants active. | Runner multi-stage test passes. | Query `has_table_privilege('toolforge_app', 'public.tools', 'SELECT')`. | Yes (Requires execution authorization) |
| **M-A.11** | **P0** | `backend/.env.staging` | API runtime cannot start in staging without `DATABASE_APP_URL`. | **PENDING (Batch 3)**<br>Populate `DATABASE_APP_URL` in `.env.staging` using the authenticated `toolforge_app` connection string. | M-A.9, M-A.10 | Express API starts without `[SECURITY FATAL]` error; connects strictly as `toolforge_app`. | Offline env loader tests pass. | Start API and check `SELECT current_user` in connection pool = `toolforge_app`. | Yes (Environment configuration) |
| **M-A.12** | **P2** | `backend/migrations/rollback/` (NEW) | Zero rollback scripts exist for migrations 001–012. | **PENDING (Future / Post-Beta)**<br>Author reverse SQL scripts (`001_initial_schema.down.sql` through `012_grant_application_role_permissions.down.sql`). | M-A.6 | Every migration has an idempotent, tested down-migration script. | Offline containerized migration-and-rollback test suite. | Dry-run in isolated staging branch. | No (Source only) |

---

## 3. Logical Implementation Batches

### Batch 1: Schema Parity & Integrity Fixes (Source Only) — COMPLETED
- **Scope:** Tasks `M-A.1`, `M-A.2`, `M-A.3`.
- **Status:** **IMPLEMENTED & VERIFIED** (175/175 tests passing).
- **Outcomes:**
  - `010_agent_run_refund_uniqueness.sql` created for at-most-once agent refund integrity.
  - `001_categories.sql` decoupled from migration registry into dedicated seed runner `backend/scripts/seed.js`.
  - Legacy seed migration compatibility implemented in `migrate.js` with checksum verification.
  - `011_toolforge_migrator_default_privileges.sql` created to revoke default privileges for `toolforge_migrator`.
  - Migrations 001–009 preserved byte-for-byte with matching SHA-256 baseline hashes.

### Batch 2: Credential Lifecycle & Runner Capabilities (Source Only) — NEXT
- **Scope:** Tasks `M-A.4`, `M-A.5`, `M-A.6`.
- **Goal:** Equip `backend/scripts/migrate.js` to handle dual-connection execution, author the credential provisioning script, and create Migration `012` to grant application access to `toolforge_app`.
- **Verification:** Mock runner offline tests and unit test coverage.
- **Authorization:** Standard source code modifications; no database access required.

### Batch 3: Staging Verification, Execution & Beta Readiness (Requires User Authorization)
- **Scope:** Tasks `M-A.7`, `M-A.8`, `M-A.9`, `M-A.10`, `M-A.11`.
- **Goal:** Safely inspect live staging, apply migrations 001–009, provision passwords out-of-band, apply migrations 010–012 as `toolforge_migrator`, configure `DATABASE_APP_URL`, and unblock runtime startup.
- **Verification:** Read-only catalog assertions, live connection handshake, and end-to-end API startup verification.
- **Authorization:** **EXPLICIT HUMAN AUTHORIZATION REQUIRED FOR EVERY STEP.**
