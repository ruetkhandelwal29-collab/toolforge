# ToolForge — Milestone A, Batch 2, 2.1, 2.2 & 2.3 Implementation Report
## Dual-Connection Migration Runner, Credential Provisioning & Least-Privilege Application Access

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Milestone:** A — Secure Database Foundation  
**Batch:** 2, 2.1, 2.2 & 2.3 (Tasks M-A.4, M-A.5, M-A.6)  
**Implementation Mode:** STRICT SOURCE CODE MODIFICATIONS & ARCHITECTURAL ANALYSIS ONLY  
**Date:** November 25, 2026  
**Status:** COMPLETED & VERIFIED OFFLINE  

---

## 1. Executive Summary

Milestone A, Batches 2, 2.1, 2.2, and 2.3 implement the runtime and migration orchestration capabilities required to execute post-009 migrations under `toolforge_migrator`, establish an atomic credential provisioning utility with Windows NTFS ACL security, and perform a comprehensive database operation inventory and identity trust analysis for `toolforge_app`:

1. **M-A.4 (Dual-Connection Migration Runner, Dual Advisory Locking & Execution Serialization):**
   - Implemented in [backend/scripts/migrate.js](file:///C:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js).
   - **Dual Advisory Lock Architecture:**
     - **Migration Coordination Lock (`MIGRATION_ADVISORY_LOCK_KEYS`: 1413893447, 808466737):** Held continuously by `MigrationCoordinator` on a dedicated coordination connection throughout Stage 1, the role transition boundary, and Stage 2 without gaps.
     - **Migration Execution Lock (`MIGRATION_EXECUTION_LOCK_KEYS`: 1413893447, 808466738):** Acquired on the active execution connection before executing any DDL or tracking queries, and released in `finally`.
   - **True Database-Side Serialization (Why `Promise.race` is not cancellation):**
     - In PostgreSQL, queries executing inside the database engine are not cancelled when a JavaScript promise rejects via `Promise.race()`.
     - The dedicated execution advisory lock guarantees database-side serialization: even if the coordinator connection drops during an active query, the execution connection continues to hold the execution advisory lock inside PostgreSQL.
     - Any subsequent migration runner attempting to start execution is strictly blocked by PostgreSQL from acquiring the execution lock and fails closed with `[CONCURRENCY CONFLICT]`.
     - The lock is only released when the in-flight query finishes and transaction rollback occurs, or when the connection terminates (triggering PostgreSQL automatic session-lock cleanup).
   - **Zero Lock Gap Across Boundaries:** Coordinator lock is preserved unbroken across the role transition from `postgres` to `toolforge_migrator`.
   - **Connection Health Monitoring & Event Dispatch:** Listens for connection `error`, `end`, and `close` events on the coordination connection. Marks coordinator as lost (`isLost = true`) and immediately dispatches cancellation notifications via registered listeners (`onCoordinationLost`).
   - **Four Defense Checkpoints:**
     - Checkpoint 1 (Pre-flight): `coordinator.assertActive()` before reading SQL.
     - Checkpoint 2 (Pre-query): Fails closed before `client.query(sql)`.
     - Checkpoint 3 (Post-query): Fails closed before inserting into `schema_migrations`.
     - Checkpoint 4 (Pre-commit): Fails closed before `client.query('COMMIT')`.
   - **Cascade Prevention:** Upon coordination loss, `runMigrations` halts immediately, preventing execution of any subsequent pending migrations. `runCli` fails closed with exit code 1 and strictly blocks progression to Stage 2.
   - **Deadlock Prevention:** Re-entrant and idempotent on the same coordinator instance, preventing self-deadlock.
   - **Explicit Exit Codes:**
     - `0`: All requested migration stages completed successfully.
     - `1`: Migration failure, safety violation, or concurrency conflict.
     - `2`: Bootstrap stage completed, but post-009 migrations remain and require `TOOLFORGE_MIGRATOR_DATABASE_URL` (logs pending migration names).
   - Replaced single-connection architecture with two independently verified connection strings:
     - `TOOLFORGE_BOOTSTRAP_DATABASE_URL` (role `postgres`, executes migrations 001–009).
     - `TOOLFORGE_MIGRATOR_DATABASE_URL` (role `toolforge_migrator`, executes post-009 migrations 010+).
   - Strictly rejects silent fallback to legacy `DATABASE_URL` or ambiguous strings.
2. **M-A.5 (Atomic No-Replace Credential Delivery, Windows ACL Security & Crash Reconciliation):**
   - Implemented in [backend/scripts/provision-credentials.js](file:///C:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/provision-credentials.js).
   - **Mandatory Output Destination:** Strictly requires `--output-file <path>` before any database mutation, preventing unrecorded or discarded credentials.
   - **Atomic No-Replace Delivery (`finalizeSecureOutputFile`):**
     - Employs same-filesystem atomic hard-linking (`fs.linkSync(tempPath, outputPath)`).
     - If destination already exists, `linkSync` fails atomically with `EEXIST` without TOCTOU races, leaving the existing file completely untouched and refusing silent overwrite.
     - Enforces same-directory/same-filesystem boundary (`dirname(tempPath) === dirname(outputPath)`).
   - **Post-Delivery Permission Verification:** After hard-link delivery to destination, verifies permissions on the final destination file (`verifyWindowsAcl` on Windows, `0600` on POSIX).
   - **Inode-Tracked Rollback Cleanup:** `provisionCredentials` captures the delivered file's inode (`deliveredIno`). If database failure occurs before commit, rollback cleanup asserts `stat(outputPath).ino === deliveryRecord.deliveredIno` before unlinking, ensuring it only cleans up files created by this execution attempt and never blindly deletes a replaced file.
   - **Explicit Windows ACL Parsing & Policy Enforcement:**
     - `parseWindowsAcl(output, filePath)`: Parses discrete Access Control Entries (ACEs) from multi-line `icacls` output, stripping path prefixes and filtering summary status lines.
     - Strict Principal Policy: Only executing user (`%USERNAME%`), `NT AUTHORITY\SYSTEM`, and `BUILTIN\Administrators` permitted, strictly requiring Full Control `(F)`.
     - Broad groups (`Everyone`, `BUILTIN\Users`, `Users`, `Authenticated Users`) and unknown principals strictly forbidden.
   - **Strict ACL-Before-Write Sequencing:**
     1. Creates an empty temporary file exclusively (`'wx'`).
     2. Configures restrictive Windows NTFS ACLs via `icacls /inheritance:r /grant:r "%USERNAME%:F"` on the empty file before writing any secrets.
     3. Verifies Windows NTFS ACLs on the empty file.
     4. Only after ACL verification passes, writes credentials and flushes with `fsyncSync`.
     5. Re-verifies file permissions post-write.
     6. If ACL configuration or verification fails at any point, the empty file is unlinked immediately and zero secrets are ever written to disk.
   - **Delivery-Before-Commit Ordering & Ambiguous Commit Handling:**
     1. Validates all requested roles.
     2. Generates 256-bit URL-safe passwords in memory.
     3. Delivers the verified credential file to the final destination `outputPath` before opening the database transaction.
     4. Executes database transaction: `BEGIN ... ALTER ROLE ... COMMIT`.
     5. If transaction fails before `COMMIT`: issues `ROLLBACK` and securely deletes the newly created credential file at `outputPath` (verifying inode).
     6. If failure occurs during `COMMIT` (**ambiguous commit outcome**): preserves the credential file at `outputPath` to prevent permanent credential loss, and logs clear operator instructions for manual reconciliation.
   - **Crash Window & Manual Reconciliation Protocol:**
     - Documented protocol for operator reconciliation when a crash occurs between file delivery and commit. The utility NEVER automatically re-rotates credentials.
   - **Database Identity Verification:** `verifyProvisioningIdentity` enforces `session_user === current_user === 'postgres'` and compares `current_database()` to `EXPECTED_STAGING_DATABASE` ('postgres').
   - Generates 256-bit URL-safe cryptographic secrets (`crypto.randomBytes(32)`).
   - Never logs passwords or connection strings to stdout/stderr.
3. **M-A.6 (Least-Privilege Application Access & Identity Trust Analysis):**
   - Completed exhaustive inventory of all 22 public tables, 3 sequences, and their corresponding backend operations in `docs/secure-database-permission-inventory.md`.
   - Proved that caller-writable GUC settings (`app.current_user_id`, `app.is_admin`) cannot enforce authorization against SQL injection or untrusted sessions.
   - Proved that granting blanket CRUD privileges to `toolforge_app` would compromise financial ledger auditability.
   - **Decision:** **Migration 012 is deferred and documented as BLOCKED** pending architectural approval of Option A (Procedural Routine Facade with `SECURITY DEFINER`) or Option B (Cryptographic HMAC Assertion Tokens). Zero premature or unsafe grants were introduced.

### Verification Status Classification
- **Implemented in Source:** Dual-connection runner (`migrate.js`), dual advisory locking (`MIGRATION_ADVISORY_LOCK_KEYS` and `MIGRATION_EXECUTION_LOCK_KEYS`), `MigrationCoordinator` with `onCoordinationLost`, in-flight cancellation via `AbortController` / `Promise.race`, atomic no-replace credential delivery (`linkSync`), explicit Windows ACL parser (`parseWindowsAcl`), credential provisioning utility (`provision-credentials.js`), ACL-before-write sequencing, delivery-before-commit ordering, inode-tracked rollback cleanup, ambiguous commit preservation, package scripts, env schema.
- **Verified by Source Inspection:** Inventory of backend operations, financial ledger append-only invariant, zero blanket grants, immutability of migrations 001–011.
- **Verified by Offline Tests:** 231 passing unit and regression tests across 6 test suites with zero failures.
- **Design Proposal Only:** Granular application role grants and cryptographic identity assertion architecture for Migration 012.
- **Requires Human Approval:** Execution of `provision-credentials.js` and migration execution in staging.
- **Requires Real Staging Verification:** Out-of-band verification against staging database in Batch 3.
- **Blocked:** Direct table grants to `toolforge_app` via Migration 012 deferred until database identity trust mechanism is selected.

---

## 2. File Inventory

### 2.1 Files Created
| File Path | Purpose | Status |
|---|---|---|
| `backend/scripts/provision-credentials.js` | Out-of-band administrative credential provisioning utility. | **Implemented in Source** |
| `backend/tests/batch-2-foundation.test.js` | Dedicated offline test suite covering M-A.4, M-A.5, and M-A.6 invariants. | **Verified by Offline Tests (50/50)** |
| `docs/secure-database-batch-2-implementation.md` | Master Batch 2 implementation and verification report. | **Implemented in Source** |
| `docs/secure-database-role-matrix.md` | Complete specification of 8 ToolForge database roles and privilege boundaries. | **Documented** |
| `docs/secure-database-permission-inventory.md` | Exhaustive table-by-table backend operation inventory and identity trust analysis. | **Documented** |
| `docs/secure-database-credential-provisioning.md` | Operational security guide and procedures for administrative credential lifecycle. | **Documented** |
| `docs/secure-database-staging-readiness-checklist.md` | Step-by-step deployment and verification checklist for Batch 3 staging execution. | **Documented** |

### 2.2 Files Modified
| File Path | Changes Made | Status |
|---|---|---|
| `backend/scripts/migrate.js` | Added `MIGRATION_EXECUTION_LOCK_KEYS`, `acquireMigrationExecutionLock`, `releaseMigrationExecutionLock`, updated `runMigrations` to serialize DDL operations with execution advisory lock, updated `runCli` to orchestrate dual-connection execution, added role boundary transition handling. | **Implemented in Source** |
| `backend/scripts/provision-credentials.js` | Added atomic no-replace delivery (`finalizeSecureOutputFile` via `linkSync`), `parseWindowsAcl`, strict Windows principal validation (`verifyWindowsAcl`), inode-tracked rollback cleanup, and crash reconciliation. | **Implemented in Source** |
| `backend/package.json` | Added npm scripts `"provision:credentials"` and `"provision:credentials:staging"`. | **Implemented in Source** |
| `backend/src/config/env.js` | Added optional `TOOLFORGE_BOOTSTRAP_DATABASE_URL` and `TOOLFORGE_MIGRATOR_DATABASE_URL` to Zod schemas. | **Implemented in Source** |
| `backend/tests/migration-runner.test.js` | Updated `MockPgClient` to distinguish coordinator lock from execution lock keys, preserving expected lock counting. | **Verified by Offline Tests (107/107)** |

### 2.3 Files Deliberately Left Unchanged
- `backend/migrations/001_initial_schema.sql` through `backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql` (Immutable, verified SHA-256 hashes).
- `backend/migrations/010_agent_run_refund_uniqueness.sql` (Immutable Batch 1 migration).
- `backend/migrations/011_toolforge_migrator_default_privileges.sql` (Immutable Batch 1 migration).
- `backend/seeds/001_categories.sql` (Immutable seed data).
- Real `.env` and `.env.staging` files (Strictly unaccessed and unexposed).

---

## 3. M-A.4: Dual-Connection Migration Runner & Execution Serialization

### 3.1 Architectural Separation & Dual-Lock Model
```
+---------------------------------------------------------------------------------------------------+
|                                 ToolForge Migration Runner (CLI)                                  |
+---------------------------------------------------------------------------------------------------+
                                                  |
           +--------------------------------------+--------------------------------------+
           |                                                                             |
           v                                                                             v
+-------------------------------------------------------+   +-------------------------------------------------------+
|                Stage 1: Bootstrap Pool                |   |                Stage 2: Migrator Pool                 |
| URL: TOOLFORGE_BOOTSTRAP_DATABASE_URL                 |   | URL: TOOLFORGE_MIGRATOR_DATABASE_URL                  |
| Identity: session_user === current_user               |   | Identity: session_user === current_user               |
| Role: 'postgres'                                      |   | Role: 'toolforge_migrator'                            |
| Scope: Migrations 001 - 009                           |   | Scope: Migrations 010, 011, and future 012+           |
| Coordination Lock: (1413893447, 808466737) HELD       |   | Coordination Lock: (1413893447, 808466737) HELD       |
| Execution Lock: (1413893447, 808466738) ACQUIRED      |   | Execution Lock: (1413893447, 808466738) ACQUIRED      |
+-------------------------------------------------------+   +-------------------------------------------------------+
```

### 3.2 Dual Advisory Lock Keys
| Lock Type | Key 1 | Key 2 | Connection | Lifecycle |
|---|---|---|---|---|
| **Coordination Lock** (`MIGRATION_ADVISORY_LOCK_KEYS`) | `1413893447` | `808466737` | Dedicated Coordination Connection | Acquired before Stage 1, held continuously across role boundary, released after Stage 2 completion in `finally`. |
| **Execution Lock** (`MIGRATION_EXECUTION_LOCK_KEYS`) | `1413893447` | `808466738` | Active Migration Execution Connection | Acquired by `runMigrations` on the execution client before DDL/tracking queries, released in `finally`. |

### 3.3 Database-Side Execution Serialization Invariants
1. **True Database-Side Serialization:** In Node.js, `Promise.race()` does not cancel an in-flight query already executing inside PostgreSQL. The active execution connection holds the execution advisory lock (`1413893447, 808466738`) until the query completes, the transaction rolls back, or the connection is severed.
2. **Concurrent Runner Blockade:** If a coordination connection drops while an execution query is running on Connection 1, any subsequent migration runner attempting to start execution is strictly blocked by PostgreSQL from acquiring the execution lock and fails closed with `[CONCURRENCY CONFLICT]`.
3. **No Lock Gap Across Boundaries:** The coordination lock is preserved unbroken across the role transition from `postgres` to `toolforge_migrator`. The execution lock is acquired and released cleanly per execution stage.
4. **Reliable Release:** Outer `finally` blocks guarantee both locks are released cleanly upon success or failure.

---

## 4. M-A.5: Secure Credential Provisioning & Atomic Delivery

### 4.1 Security Boundaries
- **No Hardcoded Secrets:** Passwords are generated dynamically in memory via `generateSecurePassword(32)` yielding 256 bits of cryptographic entropy encoded in URL-safe base64url (`[A-Za-z0-9_-]`).
- **Explicit Confirmation:** Fails closed unless `--confirm-provisioning` is explicitly passed.
- **Target Role Validation:** Queries `pg_roles` to verify that `rolname` exists, `rolcanlogin = true`, and `rolsuper = false`. Rejects superuser modifications.
- **Zero Console Leakage:** Passwords and full connection strings are never written to `stdout`, `stderr`, or debug logs. All logs mask passwords (`********************`).

### 4.2 Atomic No-Replace Delivery & Explicit Windows ACL Parsing
1. **Atomic Hard-Link Delivery (`finalizeSecureOutputFile`):**
   - Uses `fs.linkSync(tempPath, outputPath)` on the same directory/filesystem.
   - If destination exists, fails atomically with `EEXIST` without modifying destination or TOCTOU races.
   - Refuses silent overwrite. Unlinks temporary file only after destination link is established.
2. **Post-Delivery Verification:** Verifies file permissions on the final delivered file at `outputPath` before proceeding.
3. **Inode-Tracked Rollback Cleanup:** `provisionCredentials` captures `deliveryRecord.deliveredIno`. On failure before commit, rollback asserts `stat(outputPath).ino === deliveredIno` before unlinking, ensuring it only cleans up files created by this execution attempt and never blindly deletes a replaced file.
4. **Explicit Windows ACL Parser (`parseWindowsAcl`):**
   - Parses multi-line `icacls` output into discrete `{ principal, permissions }` ACEs.
   - Strips file path prefix and filters status summary lines.
   - Validates approved principals: executing user (`%USERNAME%`), `NT AUTHORITY\SYSTEM`, and `BUILTIN\Administrators` strictly requiring Full Control `(F)`.
   - Fails closed if any broad group (`Everyone`, `BUILTIN\Users`, `Users`, `Authenticated Users`) or unknown principal is detected.

### 4.3 Crash Window & Manual Reconciliation Protocol
Between final credential delivery and database transaction commit:
- If the process terminates, powers off, or network drops during `COMMIT`, the credential file exists at `outputPath`, but the commit outcome is ambiguous.
- **Never Automatically Re-Rotate:** The utility does NOT automatically re-rotate or delete the file upon restart, avoiding permanent lockout or loss of committed passwords.
- **Operator Runbook:**
  1. Inspect `outputPath` to retrieve the provisioned passwords.
  2. Test database login using the provisioned credentials (e.g. `toolforge_migrator`).
  3. If login succeeds: Commit succeeded. Import credentials into application environment / secrets manager.
  4. If login fails: Transaction rolled back. Safely remove uncommitted credential file and re-run provisioning with `--confirm-provisioning`.

---

## 5. M-A.6: Application Database Access & Identity Trust Analysis

### 5.1 Threat Modeling & The Identity Trust Problem
In the existing application architecture:
1. The Node.js Express API establishes a database connection pool using `DATABASE_APP_URL` as role `toolforge_app`.
2. Supabase Auth JWTs are verified in Express middleware (`backend/src/middleware/auth.js`), extracting `user.id`.
3. Database queries are executed over the shared pool with raw SQL:
   `await query('SELECT * FROM user_credits WHERE user_id = $1', [user.id])`
4. If Row-Level Security (RLS) were configured to rely on session settings:
   `SET app.current_user_id = '<user-id>'`
   `SET app.is_admin = 'true'`
   This setting is **caller-writable** by `toolforge_app`. Any query executed over that connection (including SQL injection or a compromised service) can issue `SET app.current_user_id = '<victim>'` or `SET app.is_admin = 'true'`, completely bypassing tenant isolation!
5. Conversely, if `toolforge_app` were granted blanket `SELECT, INSERT, UPDATE, DELETE` on all tables, `toolforge_app` would have direct write access to:
   - `profiles.role` (allowing privilege escalation to admin).
   - `transactions` (allowing forged financial ledger credits).
   - `user_credits.balance` (allowing unauthorized balance inflation).
   - `tools.system_prompt` (exposing intellectual property).

### 5.2 Resolution & Decision
In accordance with the prompt's instructions:
- **Zero Blanket CRUD:** Blanket grants are strictly rejected.
- **Migration 012 Deferred:** Migration 012 will NOT be registered or executed until the cryptographic identity assertion or procedural database routine facade is approved.
- **Documented Blocker:** This decision protects database ledger integrity and ensures that staging will not be deployed with an insecure trust model.

---

## 6. Offline Test Suite Execution

All test suites were executed offline using Node.js built-in test runner (`node --test`) without any database connection:

| Test Suite | Suites | Tests | Passed | Failed | Skipped | Status |
|---|---|---|---|---|---|---|
| `backend/tests/batch-2-foundation.test.js` | 4 | 50 | 50 | 0 | 0 | **PASS** |
| `backend/tests/migration-runner.test.js` | 22 | 107 | 107 | 0 | 0 | **PASS** |
| `backend/tests/security-hardening-migration.test.js` | 7 | 26 | 26 | 0 | 0 | **PASS** |
| `backend/tests/routine-linter.test.js` | 6 | 18 | 18 | 0 | 0 | **PASS** |
| `backend/tests/environment-guard.test.js` | 10 | 12 | 12 | 0 | 0 | **PASS** |
| `backend/tests/environment-loader.test.js` | 3 | 18 | 18 | 0 | 0 | **PASS** |
| **TOTAL** | **52** | **231** | **231** | **0** | **0** | **100% PASS** |

---

## 7. Absolute Safety Confirmations

1. **Zero Database Connections:** No connection was opened to Supabase, PostgreSQL, or any remote/local database server.
2. **Zero Migrations Executed:** No migrations (001–011) or seeds were executed against any database engine.
3. **Zero Credential Exposure:** No credentials, API keys, passwords, tokens, certificates, or `.env` files were accessed, printed, or exposed.
4. **Primary Project Isolation:** Strict fail-closed assertions blocking primary ref `nqmanahvoxozqkqexdxr` remain 100% operational across all tools.
