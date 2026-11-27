# ToolForge — Staging Database Readiness & Deployment Checklist
## Phased Verification Protocol for Milestone A, Batch 3 Execution

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Milestone:** A — Secure Database Foundation (Batch 3 Preparation)  
**Date:** November 25, 2026  
**Status:** READINESS CHECKLIST (REQUIRES HUMAN AUTHORIZATION TO EXECUTE)  

---

## 1. Safety Prerequisites & Authorization Boundary

> [!CAUTION]
> **NO DATABASE EXECUTION IS AUTHORIZED DURING BATCH 2.**
> Every step in this checklist requires explicit, interactive human authorization before execution against the live staging database (`eprbvagxxbkxwozgedkx`).

---

## 2. Phased Staging Execution Sequence

### Phase 1: Read-Only Pre-Flight Catalog Assertion
- **Actor:** Human Administrator / Authorized Read-Only Session
- **Target:** Staging Supabase Database (`db.eprbvagxxbkxwozgedkx.supabase.co:5432`)
- **Action:** Execute the 6 read-only diagnostic queries from Section 9 of the Assessment Document:
  1. Confirm all 22 application tables exist in `public`.
  2. Confirm table ownership is currently `postgres`.
  3. Confirm RLS status (`relrowsecurity = true`) across all tables.
  4. Confirm zero ToolForge roles exist (`SELECT rolname FROM pg_roles WHERE rolname LIKE 'toolforge_%'`).
  5. Confirm sequence ownership and dependency links (`parent_count = 1`).
  6. Confirm `public.schema_migrations` state.
- **Success Criteria:** Staging database state matches pre-flight catalog baseline exactly.

### Phase 2: Administrative Credential Provisioning
- **Actor:** Human Infrastructure Administrator
- **Prerequisites:** Phase 1 approved; `TOOLFORGE_BOOTSTRAP_DATABASE_URL` configured.
- **Action:** Execute the provisioning script with explicit confirmation and secure output destination:
  ```bash
  node backend/scripts/provision-credentials.js --staging --confirm-provisioning --output-file /secure/path/staging-credentials.env
  ```
- **Success Criteria:**
  - Destination file created with strict **ACL-before-write** sequencing on Windows NTFS (`prepareSecureOutputFile` creates empty file exclusively `'wx'`, strips inheritance, configures user full control via `icacls`, parses discrete ACEs via `parseWindowsAcl` to verify absence of broad groups on empty file, only then writes secrets, flushes via `fsyncSync`, and verifies again).
  - Atomic **no-replace hard-link delivery** (`finalizeSecureOutputFile` via `linkSync` on same filesystem): fails with `EEXIST` if destination exists, refusing silent overwrite.
  - Final destination file permissions verified (`verifyWindowsAcl` / `0600` POSIX) and file identity captured (`deliveredIno`).
  - `toolforge_migrator` and `toolforge_app` passwords provisioned atomically inside a database transaction (`BEGIN ... COMMIT`).
  - If database failure occurs before commit, transaction rolls back and newly created credential file is safely deleted only after verifying `stat(outputPath).ino === deliveredIno` (never blindly unlinks a replaced file).
  - If failure occurs during commit (**ambiguous commit outcome**), credential file is preserved to prevent permanent credential loss, and operator instructions are logged for manual reconciliation (never automatically re-rotate).
  - Connection strings `TOOLFORGE_MIGRATOR_DATABASE_URL` and `DATABASE_APP_URL` written to the output file and stored in secure secret manager.
  - Zero passwords logged to terminal.
  - Identity verification confirmed `session_user === current_user === 'postgres'` and database is `postgres`.

### Phase 3: Dual-Connection Migration Execution
- **Actor:** Automated Migration Runner
- **Prerequisites:** Phase 2 complete; `TOOLFORGE_BOOTSTRAP_DATABASE_URL` and `TOOLFORGE_MIGRATOR_DATABASE_URL` configured.
- **Action:** Run the dual-connection migration runner:
  ```bash
  npm run migrate:staging
  ```
- **Execution Lifecycle:**
  1. **Coordination Lock Acquisition:** Acquires a dedicated PostgreSQL session advisory lock (`(1413893447, 808466737)`) via `MigrationCoordinator` before migration execution begins.
  2. **Coordination Health & In-Flight Loss Protection:** Attaches `error`, `end`, and `close` listeners to the coordinator connection. `applyMigration` connects the loss listener to an `AbortController` and `Promise.race`. If the coordinator connection drops while a migration query is in-flight, the query promise rejects immediately, issues transaction `ROLLBACK`, and halts runner progression immediately.
  3. **Database-Side Execution Serialization:** The active execution connection acquires the dedicated execution advisory lock (`(1413893447, 808466738)`) on its own connection before running DDL or tracking queries. If coordinator connection drops while a query is running in PostgreSQL, any subsequent runner is strictly blocked by PostgreSQL from acquiring the execution lock until the old query completes and transaction rolls back.
  4. **Stage 1 (Bootstrap):** Connects as `postgres`. Verifies session identity. Applies pending migrations 001 through 009. Creates 8 ToolForge roles. Transfers table and sequence ownership to `toolforge_migrator`. Shuts down bootstrap pool.
  5. **Role Boundary Transition:** Preserves the coordination lock uninterrupted across the transition (zero lock gap). Execution lock is acquired and released cleanly per execution stage.
  6. **Stage 2 (Migrator):** Connects as `toolforge_migrator`. Verifies identity (`session_user === current_user === 'toolforge_migrator'`). Applies migrations `010_agent_run_refund_uniqueness.sql` and `011_toolforge_migrator_default_privileges.sql`. Shuts down migrator pool.
  7. **Lock Teardown:** Releases both execution lock and coordination advisory lock in outer `finally` blocks and cleanly ends all connection pools.
- **Exit Code Semantics:**
  - `0`: All 13 schema migrations applied successfully.
  - `1`: Failure, safety violation, or concurrency conflict.
  - `2`: Incomplete stage (bootstrap complete, post-009 pending due to missing migrator URL; logs pending migrations).
- **Success Criteria:** Runner exits cleanly with code 0; all 13 schema migrations recorded in `schema_migrations`.

### Phase 4: Post-Migration Catalog & Ownership Assertion
- **Actor:** Human Administrator
- **Action:** Query `pg_tables`, `pg_class`, and `pg_roles` to verify post-migration state:
  1. Confirm all 22 application tables are owned by `toolforge_migrator`.
  2. Confirm 3 sequences are owned by `toolforge_migrator`.
  3. Confirm `public.schema_migrations` is owned by `toolforge_migrator`.
  4. Confirm `idx_transactions_agent_run_refund` exists.
  5. Confirm default privileges for `toolforge_migrator` revoke all from `anon`, `authenticated`, and `PUBLIC`.

### Phase 5: Application Connectivity & Least-Privilege Verification
- **Actor:** Express API Gateway
- **Prerequisites:** Phase 4 confirmed; `DATABASE_APP_URL` configured in staging environment.
- **Action:** Start API service in staging mode:
  ```bash
  npm run start:staging:api
  ```
- **Success Criteria:**
  - API establishes connection pool strictly as `toolforge_app`.
  - Zero `[SECURITY FATAL]` errors.
  - Database rejects unauthorized DDL or administrative operations attempted by `toolforge_app`.
