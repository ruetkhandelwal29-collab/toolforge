# ToolForge — Milestone A, Batch 2, 2.1, 2.2 & 2.3 Change Summary
## Dual-Connection Migration Runner, Credential Provisioning & Least-Privilege Application Access

**Milestone:** A — Secure Database Foundation  
**Batch:** 2, 2.1, 2.2 & 2.3 (Tasks M-A.4, M-A.5, M-A.6)  
**Implementation Mode:** STRICT SOURCE CODE MODIFICATIONS & ARCHITECTURAL ANALYSIS ONLY  
**Date:** November 25, 2026  
**Status:** COMPLETED & VERIFIED OFFLINE  

---

### 1. Scope of Remediation
- **M-A.4 (Dual-Connection Migration Runner, Dual Advisory Locking & Execution Serialization):**
  - Updated `backend/scripts/migrate.js`:
    - `TOOLFORGE_BOOTSTRAP_DATABASE_URL` (role `postgres`, executes migrations 001-009).
    - `TOOLFORGE_MIGRATOR_DATABASE_URL` (role `toolforge_migrator`, executes post-009 migrations 010+).
    - Single uninterrupted `MigrationCoordinator` session-level advisory lock (`(1413893447, 808466737)`) held continuously across Stage 1, role boundary transition, and Stage 2 (zero lock gap).
    - **Dedicated Migration Execution Advisory Lock (`(1413893447, 808466738)`):** Acquired on the active execution connection before executing DDL or tracking queries, and released in `finally`.
    - **True Database-Side Execution Serialization:** Recognizes that `Promise.race()` does not cancel an in-flight query executing inside PostgreSQL. The active execution connection holds the execution advisory lock until the query finishes, the transaction rolls back, or the connection is severed.
    - **Concurrent Runner Blockade:** If the coordination connection drops while an execution query is running on Connection 1, any subsequent migration runner attempting to start execution is strictly blocked by PostgreSQL from acquiring the execution lock and fails closed with `[CONCURRENCY CONFLICT]`.
    - Four defense checkpoints: pre-flight check, pre-query check, post-query check, and pre-commit check.
    - Prevents false success reporting: failed coordination returns exit code 1 and never records in `schema_migrations`.
    - Prevents subsequent migration execution and strictly blocks progression to Stage 2 upon coordination loss.
    - Re-entrant / idempotent acquisition on the same coordinator instance prevents self-deadlock.
    - Explicit exit codes: 0 (Success), 1 (Failure/Safety violation), 2 (Incomplete role boundary; logs pending migrations).
- **M-A.5 (Secure Credential Provisioning, Atomic No-Replace Delivery & Windows ACL Security):**
  - Updated `backend/scripts/provision-credentials.js`:
    - Strict mandatory destination requirement: `--output-file <path>` is required before any database mutation.
    - **Atomic No-Replace Hard-Link Delivery (`finalizeSecureOutputFile`):** Uses `fs.linkSync(tempPath, outputPath)` on the same directory/filesystem. If destination exists, fails atomically with `EEXIST` without modifying destination or TOCTOU races, refusing silent overwrite.
    - **Final Delivered File Permission Verification:** Verifies file permissions on the final delivered file at `outputPath` (`verifyWindowsAcl` on Windows, `0600` on POSIX) and records file identity (`deliveredIno`).
    - **Inode-Tracked Rollback Cleanup:** `provisionCredentials` captures `deliveryRecord.deliveredIno`. On failure before commit, rollback asserts `stat(outputPath).ino === deliveredIno` before unlinking, ensuring it only cleans up files created by this execution attempt and never blindly deletes a replaced file.
    - **Explicit Windows ACL Parser (`parseWindowsAcl`):** Parses multi-line `icacls` output into discrete `{ principal, permissions }` ACEs. Strips file path prefix and filters status summary lines.
    - **Strict Windows Principal Validation (`verifyWindowsAcl`):** Only executing user (`%USERNAME%`), `NT AUTHORITY\SYSTEM`, and `BUILTIN\Administrators` permitted, strictly requiring Full Control `(F)`. Broad groups (`Everyone`, `BUILTIN\Users`, `Users`, `Authenticated Users`) and unknown principals strictly forbidden.
    - Strict **ACL-before-write sequencing**: creates empty file exclusively (`'wx'`), applies Windows NTFS restrictive ACLs via `icacls`, verifies ACLs on the empty file, only then writes credentials, flushes to disk via `fsyncSync`, and verifies ACLs post-write.
    - **Delivery-before-transaction ordering**: verified credential file is delivered at the final destination path before opening the database transaction (`BEGIN`).
    - If failure occurs during `COMMIT` (**ambiguous commit outcome**): preserves the credential file to prevent permanent credential loss, and logs `[AMBIGUOUS COMMIT OUTCOME]` with operator reconciliation instructions.
    - **Crash Window & Manual Reconciliation Protocol:** Documented runbook for operator reconciliation when a crash occurs between file delivery and commit. The utility NEVER automatically re-rotates credentials.
    - Database identity verification: enforces `session_user === current_user === 'postgres'` and database name matches `EXPECTED_STAGING_DATABASE`.
    - Never logs passwords or connection strings to stdout/stderr.
- **M-A.6 (Least-Privilege Application Access & Identity Trust Analysis):**
  - Completed exhaustive table-by-table audit of all 22 public tables in `docs/secure-database-permission-inventory.md`.
  - Proved that caller-writable GUCs (`app.current_user_id`, `app.is_admin`) cannot establish database-level identity.
  - Formulated the Master Role Matrix for all 8 ToolForge roles in `docs/secure-database-role-matrix.md`.
  - Confirmed financial ledger (`transactions`) is strictly append-only across all services.
  - Decision: **Migration 012 is DEFERRED and documented as BLOCKED** pending architectural approval of the Cryptographic Identity Assertion Mechanism or Procedural Database Routine Facade. Zero premature or unsafe grants were introduced.

---

### 2. Immutability Verification (Migrations 001–011 & Seeds)
Existing migrations 001 through 009, Batch 1 migrations 010 and 011, and `backend/seeds/001_categories.sql` remain 100% byte-for-byte immutable with verified baseline SHA-256 hashes.

---

### 3. Test Verification Totals
All 231 offline regression tests pass cleanly with 0 failures across 6 test suites:
- `backend/tests/batch-2-foundation.test.js`: 50 tests passed.
- `backend/tests/migration-runner.test.js`: 107 tests passed.
- `backend/tests/security-hardening-migration.test.js`: 26 tests passed.
- `backend/tests/routine-linter.test.js`: 18 tests passed.
- `backend/tests/environment-guard.test.js`: 12 tests passed.
- `backend/tests/environment-loader.test.js`: 18 tests passed.
- Total: 231 pass, 0 fail, 0 skipped.

---

### 4. Safety Affirmation
- No connections to Supabase or PostgreSQL were made.
- No migrations or seeds were executed against any database.
- No secrets or credentials were read, printed, or modified.
- No `.env` or `.env.staging` files were accessed.
- Staging readiness is NOT claimed; requires human authorization for Batch 3.
