# Phase 20D.4.1 — Consolidated Migration 009 & Runner Correction Report

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Future Execution Target (NOT CONNECTED / NOT EXECUTED):** Staging Supabase Ref `eprbvagxxbkxwozgedkx` (`db.eprbvagxxbkxwozgedkx.supabase.co:5432`, DB `postgres`)  
**Primary Environment (`nqmanahvoxozqkqexdxr`):** Permanently Excluded & Untouched  
**Mode:** Strictly Offline Source Correction Only  
**Execution Authorization:** **NOT GRANTED**  
**Date:** November 2026

> **Evidence Classification Legend (Applied Throughout This Report):**
> - `SOURCE VERIFIED` — Directly observed in repository source files on disk during Phase 20D.4.1.
> - `OFFLINE TEST VERIFIED` — Directly observed in offline `node --test` execution using in-memory `MockPgClient` doubles and static SQL assertions (NOT live PostgreSQL runtime execution).
> - `POSTGRESQL DOCUMENTATION VERIFIED` — Grounded in PostgreSQL 16+ documented catalog/SQL semantics (`pg_shdepend`, `pg_auth_members`, `pg_authid`, `pg_policy`, `pg_depend`, `createrole_self_grant`, `aclexplode`, advisory locks).
> - `STATIC DESIGN REVIEWED` — Architecturally verified via static code/SQL path inspection without executing SQL against a live engine.
> - `STAGING VERIFICATION REQUIRED` — Depends on live Staging Supabase (`eprbvagxxbkxwozgedkx`) catalog state or engine behavior not observable offline.
> - `NOT IMPLEMENTED` — Deliberately out of scope / not provisioned in the workspace (e.g., runtime DB credentials, Migrations `010+`).

---

## 1. Executive Summary

- **`SOURCE VERIFIED` | Reconciled SQL & Runner Versions:** Reconciled [`009_bootstrap_roles_and_transfer_ownership.sql`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql) (`2,241` lines / `110,047` bytes) and [`migrate.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js) (`1,075` lines / `39,301` bytes) into a single coherent offline implementation, superseding stale counts and claims in [`phase-20d.4-migration-009-correction-report.md`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/docs/phase-20d.4-migration-009-correction-report.md).
- **`SOURCE VERIFIED` | Runner Architecture Hardening:** Updated [`migrate.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js) with an explicit `009` -> post-`009` role-transition boundary (`haltedAtRoleBoundary` without faking session identity switches), a session-level PostgreSQL advisory lock acquired *before* `public.schema_migrations` inspection and released in `finally` only by its acquirer, backward-compatible SHA-256 checksum tracking and tamper detection, strict `public.schema_migrations` / `pg_catalog.*` qualification, strict `search_path` / `current_schemas` shadowing rejection, and hardened Staging URL validation (protocol, authority ambiguity, port `5432`, DB `postgres`, fragment `#`, mandatory username, trailing empty `?`, and query allowlist).
- **`SOURCE VERIFIED` | Migration 009 SQL Hardening:** Corrected PostgreSQL 16+ `pg_shdepend` deptype assertions (removed unsupported `'t'` on `pg_authid`, distinguished initdb-only `'p'`, enforced explicit `s.dbid = v_current_db_oid`), hardened `Part 1.5`/`Part 2`/`Part 3`/`Part 8`/`Part 9.1` against unverified Supabase membership assumptions (`SET LOCAL createrole_self_grant = ''`, `GRANTED BY CURRENT_USER` paired with `GRANTED BY CURRENT_USER RESTRICT`, fail-closed inbound tuple inspection), added `ALTER TABLE public.schema_migrations ADD COLUMN IF NOT EXISTS checksum VARCHAR(64)` and fail-closed `pg_policy` verification in `Part 7`/`Part 9.4`, expanded domain-schema emptiness checks from 14 to all 15 namespace-scoped catalogs (`pg_statistic_ext` included) + `pg_depend` + `pg_shdepend`, and enforced complete per-object-class ACL allowlists (`PUBLIC` and `is_grantable` checked independently) plus zero-unrelated-ownership checks.
- **`OFFLINE TEST VERIFIED` | Offline Verification Scope:** All 5 verified offline unit/static test files (`migration-runner.test.js`, `security-hardening-migration.test.js`, `routine-linter.test.js`, `environment-guard.test.js`, `environment-loader.test.js`) passed (`126/126` tests across `40` suites) with `MockPgClient` doubles and zero PostgreSQL network connections (`ENV_FILE` pointed to an empty scratch file).
- **`STAGING VERIFICATION REQUIRED` | Execution Freeze & Verdict:** **Verdict B — Significant progress, but specific blockers remain.** No database connections were made, Migration 009 was **not** executed, and execution authorization is **NOT GRANTED**. Live Staging inspection (PostgreSQL version, `createrole_self_grant`, `supabase_admin` `pg_auth_members` tuples, `pg_default_acl` routine defaults from Migration `008` line `74`, and `pg_authid` visibility) remains required before a controlled Staging execution phase.

---

## 2. Actual Source Files Inspected

All files below were directly inspected offline during Phase 20D.4.1 (`SOURCE VERIFIED`); no `.env`, `.env.*`, private key, or credential files were opened, read, or modified:

1. **Migrations & Seed Data:**
   - [`backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql)
   - [`backend/migrations/008_enable_rls_and_revoke_public_api.sql`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/migrations/008_enable_rls_and_revoke_public_api.sql)
   - Historical migrations `001`–`007` and [`backend/seeds/001_categories.sql`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/seeds/001_categories.sql)
2. **Migration Runner & Dependents:**
   - [`backend/scripts/migrate.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js)
   - Caller compatibility inspected for:
     - [`backend/scripts/audit-staging-security.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/audit-staging-security.js)
     - [`backend/scripts/preflight-staging-db.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/preflight-staging-db.js)
     - [`backend/scripts/validate-staging-tls.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/validate-staging-tls.js)
     - [`backend/scripts/verify-staging-post-migration.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/verify-staging-post-migration.js)
3. **Database, Environment & TLS Configuration Modules + Package Manifest:**
   - [`backend/package.json`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/package.json)
   - [`backend/src/config/env.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/src/config/env.js)
   - `backend/src/config/{database.js,environmentGuard.js,providers.js,ssl.js,supabase.js}` (import/safety inspection only; `runtime-ssl.test.js` was excluded from execution because it imports `database.js`, which constructs `new Pool()`)
4. **Offline Unit Test Suites:**
   - [`backend/tests/migration-runner.test.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/tests/migration-runner.test.js)
   - [`backend/tests/security-hardening-migration.test.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/tests/security-hardening-migration.test.js)
   - [`backend/tests/routine-linter.test.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/tests/routine-linter.test.js)
   - [`backend/tests/environment-guard.test.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/tests/environment-guard.test.js)
   - [`backend/tests/environment-loader.test.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/tests/environment-loader.test.js)
5. **Prior Phase Reports:**
   - [`docs/phase-20d.4-migration-009-correction-report.md`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/docs/phase-20d.4-migration-009-correction-report.md)
   - [`docs/phase-20d.4-migration-009-draft-review.md`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/docs/phase-20d.4-migration-009-draft-review.md)

---

## 3. Actual File Versions and Line Counts

Measured directly on disk (`[System.IO.File]::ReadAllText` newline counts and exact byte lengths; `SOURCE VERIFIED`):

| File Path | Actual Bytes | Actual Lines | Notes / Registry Status |
| :--- | ---: | ---: | :--- |
| `backend/migrations/001_initial_schema.sql` | 4,847 | 127 | Registered (#1 in `MIGRATION_REGISTRY`) |
| `backend/seeds/001_categories.sql` | 1,361 | 13 | Registered (#2 in `MIGRATION_REGISTRY`) |
| `backend/migrations/002_indexes.sql` | 1,043 | 14 | Registered (#3 in `MIGRATION_REGISTRY`) |
| `backend/migrations/002b_workflows_schema.sql` | 3,449 | 69 | Registered (#4 in `MIGRATION_REGISTRY`) |
| `backend/migrations/002c_audit_logs.sql` | 897 | 19 | Registered (#5 in `MIGRATION_REGISTRY`) |
| `backend/migrations/003_agents_schema.sql` | 7,696 | 127 | Registered (#6 in `MIGRATION_REGISTRY`) |
| `backend/migrations/004_agent_runs_budget_reservations.sql` | 634 | 13 | Registered (#7 in `MIGRATION_REGISTRY`) |
| `backend/migrations/005_creator_applications_and_moderation.sql` | 1,770 | 40 | Registered (#8 in `MIGRATION_REGISTRY`) |
| `backend/migrations/006_idempotency_keys.sql` | 1,406 | 29 | Registered (#9 in `MIGRATION_REGISTRY`) |
| `backend/migrations/007_refund_uniqueness.sql` | 555 | 9 | Registered (#10 in `MIGRATION_REGISTRY`) |
| `backend/migrations/008_enable_rls_and_revoke_public_api.sql` | 5,599 | 84 | Registered (#11, `expectedRole: 'postgres'`) |
| `backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql` | 110,047 | 2,241 | Registered **once** (#12, `expectedRole: 'postgres'`) |
| `backend/scripts/migrate.js` | 39,301 | 1,075 | Reconciled consolidated migration runner |
| `backend/tests/migration-runner.test.js` | 52,889 | 1,295 | In-memory runner + SQL static invariant tests |
| `backend/tests/security-hardening-migration.test.js` | 17,636 | 398 | Migration 008 + registry + routine linter tests |
| `backend/tests/routine-linter.test.js` | 12,210 | 276 | Option B routine security linter suite |
| `backend/tests/environment-guard.test.js` | 10,659 | 273 | Environment project-ref isolation tests |
| `backend/tests/environment-loader.test.js` | 5,464 | 138 | `.env` file selection precedence tests |
| `docs/phase-20d.4-migration-009-correction-report.md` | 20,143 | 151 | Superseded Phase 20D.4 report (prior baseline) |
| `docs/phase-20d.4-migration-009-draft-review.md` | 19,031 | 350 | Initial 20D.4 draft review |

### Discrepancies Found Between Prior Phase 20D.4 Report and Consolidated Source (`SOURCE VERIFIED`)

1. **Stale Line Counts & Missing Runner Features:** [`phase-20d.4-migration-009-correction-report.md`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/docs/phase-20d.4-migration-009-correction-report.md) described an earlier runner iteration (`~503` lines) that lacked role-transition halting across mixed batches, session advisory locks, migration SHA-256 checksums, `public.schema_migrations` universal qualification, strict `current_schemas(false)[1] = 'public'` shadowing protection, and strict Staging URL query/fragment/protocol/ambiguity validation.
2. **Inaccurate `pg_shdepend` Deptype & Coverage Claims in `009`:** The earlier `009` SQL draft and Phase 20D.4 report treated `'t'` as an `authid` `pg_shdepend` dependency type (incorrect in PostgreSQL 16+), omitted explicit `s.dbid = v_current_db_oid` predicates in pre-flight domain schema checks (`1.4`), checked `14` instead of `15` namespace catalogs (omitting `pg_statistic_ext`), skipped `CREATE POLICY` silently if `relrowsecurity` were false, and verified `schema_migrations` RLS via `has_table_privilege` instead of direct `pg_catalog.pg_policy` attribute/expression assertions.
3. **Stale Test Count:** Prior Section 3.1 listed a 3-file `88`-test run rather than the consolidated 5-file offline suite (`126` tests).

---

## 4. Every Source Modification

Four workspace files were modified during Phase 20D.4.1 (`SOURCE VERIFIED`):

### 4.1 [`backend/scripts/migrate.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js) (`1,075` lines)
- **Registry Verification (`Lines 87-150`):** Preserved `MIGRATION_REGISTRY` at `12` entries with [`MIGRATION_009_NAME`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L50) (`009_bootstrap_roles_and_transfer_ownership.sql`) registered **exactly once** after `008_enable_rls_and_revoke_public_api.sql`, both pinned to `MIGRATION_EXECUTION_ROLES.BOOTSTRAP_ADMIN` (`'postgres'`).
- **Role-Transition Lifecycle (`Lines 53-64, 161-206, 829-974`):** Added [`MIGRATION_STAGE`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L59-L64) (`initial-bootstrap`, `migration-009-transition`, `post-009-migrations`, `fully-applied`) and [`classifyMigrationStage`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L183-L206). Refactored [`runMigrations`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L829-L974) so validation applies to the *first pending migration* (`pendingMigrations[0]`) before execution, and subsequent role-incompatible migrations (e.g., `010+` after applying `009`) halt cleanly at the role boundary with structured metadata (`haltedAtRoleBoundary`, `nextRequiredRole`, `nextAllowedRoles`, `boundaryMigration`, `remainingMigrations`).
- **Session Advisory Locking (`Lines 67-70, 241-273, 837-973`):** Added [`MIGRATION_ADVISORY_LOCK_KEYS`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L67-L70), [`acquireMigrationAdvisoryLock`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L241-L253), and [`releaseMigrationAdvisoryLock`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L261-L273). Acquired the lock inside [`runMigrations`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L841) *before* `ensureMigrationsTable` / `getAppliedMigrationRecords`, guarded `finally` unlock with `lockAcquired`, and preserved `primaryError` propagation if unlock fails during error handling.
- **Migration Checksums (`Lines 214-233, 283-351, 379-450`):** Added [`computeSqlChecksum`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L214-L219), [`computeMigrationChecksum`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L227-L233), [`getAppliedMigrationRecords`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L342-L351), and [`verifyAppliedMigrationChecksums`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L379-L415). Updated [`ensureMigrationsTable`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L283-L333) to add `checksum VARCHAR(64)` when running as `postgres` on a legacy table (and block `toolforge_migrator` if missing) and updated [`applyMigration`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L425-L450) to record `(name, checksum)`.
- **Search-Path Qualification & Shadowing Guard (`Lines 81, 243-438, 656-805`):** Explicitly qualified every query to `public.schema_migrations` and `pg_catalog.*`; added [`EXPECTED_SEARCH_PATH_SCHEMAS`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L81) and [`validateSearchPathState`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L684-L746), invoked in [`verifyExecutionIdentity`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L756-L805).
- **Staging URL Validation (`Lines 73-78, 465-648`):** Added [`ALLOWED_STAGING_SSLMODES`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L73), [`ALLOWED_STAGING_QUERY_PARAMS`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L74-L78), and strengthened [`verifyStagingSafety`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L465-L648).
- **Compatible Re-Exports & CLI Teardown:** Retained `export { resolveSslConfig }` (`Line 455`) and existing exports used by `audit-staging-security.js`, `preflight-staging-db.js`, `validate-staging-tls.js`, and `verify-staging-post-migration.js`; preserved `finally` client/pool cleanup in [`runCli`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L986-L1068).

### 4.2 [`backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql) (`2,241` lines)
- **Header & Pre-Flight Identity / `search_path` (`Lines 19-40, 152-208`):** Added 4 explicit live-staging read-only verification SQL queries to the header comments; added hardened `current_schemas(false)[1] = 'public'`, `current_schemas(true)[1] = 'pg_catalog'`, `current_schemas(true)[2] <> 'pg_temp'`, and unexpected `app_*/toolforge_*` + `$user`-shadowing namespace assertions; captured `v_current_db_oid`; logged explicit notice if `createrole_self_grant <> ''` or `pg_catalog.pg_authid` is unreadable by non-superuser `postgres`.
- **Tracking Table Compatibility, Strict RLS, & Unconditional Policy Creation (`Lines 288-315, 1146-1194, 1514-1542, 1817-1868`):** Pre-flight (`1.2`), execution (`Part 7`), and post-flight (`9.3`–`9.4`) now require `relrowsecurity = TRUE` and `relforcerowsecurity = FALSE` on `public.schema_migrations` (`008` invariant) and fail closed otherwise (no silent policy skip). `Part 7` adds `ALTER TABLE public.schema_migrations ADD COLUMN IF NOT EXISTS checksum VARCHAR(64);` under `postgres` ownership and creates `schema_migrations_migrator_select` and `schema_migrations_migrator_insert`. `Part 9.4` inspects `pg_catalog.pg_policy` directly for exact count (`2`), names, `polcmd`, `polpermissive`, `polroles`, and `pg_catalog.pg_get_expr` expressions.
- **PostgreSQL 16+ Membership & Grantor Safety (`Lines 550-606, 918-1017, 1196-1203, 1387-1452`):** Enforced `SET LOCAL createrole_self_grant = '';` plus assertion in `Part 2`; added `GRANTED BY CURRENT_USER` and verification `DO` block in `Part 3`; updated `Part 8` to `REVOKE ... FROM postgres GRANTED BY CURRENT_USER RESTRICT;`; hardened `Part 1.5(D)` and `Part 9.1` inbound membership loops to reject any non-`postgres` member, any `grantor = 'postgres'`, any `inherit_option`/`set_option`, or any unrecognized tuple instead of guessing Supabase state.
- **PostgreSQL 16+ `pg_shdepend` Corrections (`Lines 482-496, 607-636, 1756-1771, 2076-2234`):** Removed inaccurate `'t'` assertion on `pg_authid` dependencies; documented exact PG 16+ deptypes (`'o'`, `'a'`, `'i'`, `'r'`, with `'p'` pin-only); enforced explicit `s.dbid = v_current_db_oid` in `1.4`, `1.5(E)`, `9.3`, and `9.5`.
- **Domain Schema Inventory & Zero Unrelated Ownership (`Lines 318-354, 413-498, 1604-1772`):** Expanded domain schema catalog emptiness queries in `1.4` and `9.3` to **15** namespace-scoped catalogs (adding `pg_catalog.pg_statistic_ext`), `pg_depend`, and `pg_shdepend`; added explicit zero-unrelated-ownership queries across `pg_class`, `pg_type`, `pg_proc`, `pg_namespace`, and `pg_extension` in `1.2` and `9.3`.
- **Complete Per-Object-Class ACL Allowlists (`Lines 210-261, 639-906, 1323-1385, 1870-2075`):** Added explicit per-object-class grantee allowlists and independent checks on `PUBLIC` (`0::oid`) and `a.is_grantable` across non-extension relations, columns (`attacl`), sequences (`'S'`), `public` schema (`USAGE` vs `CREATE`), `app_*` schemas, non-extension routines (`pg_proc`), standalone non-extension types (`pg_type` `typrelid = 0 AND typelem = 0`), `pg_default_acl`, and cluster catalogs.

### 4.3 [`backend/tests/migration-runner.test.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/tests/migration-runner.test.js) (`1,295` lines) & [`backend/tests/security-hardening-migration.test.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/tests/security-hardening-migration.test.js) (`398` lines)
- Upgraded `MockPgClient` doubles in both files to simulate `public.schema_migrations`, `checksum` column metadata, session advisory lock contention (`sharedLockState`), `search_path` / `current_schemas(false)` / `current_schemas(true)`, and legacy null checksum rows.
- Updated `migration-runner.test.js` test `6.6` to statically assert the consolidated `009` SQL invariants and added Sections `7`, `8`, and `9` (`Lines 910-1294`) covering role transitions, advisory locking, search-path shadowing, SHA-256 tamper detection + legacy `NULL` handling, and hardened Staging URL validation.

---

## 5. Migration Runner Role-Transition Design

`SOURCE VERIFIED` & `OFFLINE TEST VERIFIED` ([`migrate.js#L50-L64, L161-L206, L829-L974`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L50-L206)):

1. **Per-Migration Role Resolution (`getAllowedExecutionRoles`):**
   - Any migration ordered at or before `009_bootstrap_roles_and_transfer_ownership.sql` defaults to `['postgres']` (`BOOTSTRAP_ADMIN`), unless overridden via `allowedRoles` / `expectedRole`. `008` and `009` explicitly set `expectedRole: 'postgres'`.
   - Any migration ordered after `009` defaults to `['toolforge_migrator']` (`POST_009_MIGRATOR`) unless explicitly overridden (`STATIC DESIGN REVIEWED` for future migrations `010+`).
2. **Stage Classification (`classifyMigrationStage`):** Computes one of four stages from `MIGRATION_REGISTRY` and `appliedSet`:
   - `initial-bootstrap`: Pre-`009` migrations remain pending.
   - `migration-009-transition`: All pre-`009` migrations are applied and `009` is the next pending migration.
   - `post-009-migrations`: `009` (and all pre-`009` entries) are applied, with future migrations pending.
   - `fully-applied`: Zero pending migrations remain.
3. **No Fake Role Switching & Clean Boundary Halting (`runMigrations`):**
   - Before entering the loop (`Lines 881-887`), `runMigrations` validates `currentUser` against `getAllowedExecutionRoles(pendingMigrations[0])`. Thus `postgres` is rejected immediately in `post-009-migrations` stage (`OFFLINE TEST VERIFIED` in `migration-runner.test.js` `7.2`), and `toolforge_migrator` is rejected if `009` is still pending (`6.2`).
   - Inside the loop (`Lines 909-926`), when the runner encounters the first pending migration whose `allowedRoles` exclude `currentUser` (e.g., applying `009` as `postgres` followed by a pending `010+`), it **never** executes `SET ROLE` or pretends the connection identity changed; it logs an explicit operator notice requiring a **new authenticated connection as `toolforge_migrator`**, sets `haltedAtRoleBoundary: true`, `nextRequiredRole: 'toolforge_migrator'`, `boundaryMigration`, and `remainingMigrations`, releases the advisory lock cleanly, and exits cleanly (`0`).
   - **All Migrations Already Applied (`Lines 859-879`):** Either `postgres` or `toolforge_migrator` passes `verifyExecutionIdentity()`, verifies checksums of all applied rows, skips all entries, releases the advisory lock, and returns `stage: 'fully-applied'` with `haltedAtRoleBoundary: false` (`OFFLINE TEST VERIFIED` in `7.3`).
   - **No Credential Storage:** Zero passwords, keys, or `.env*` generators were added (`NOT IMPLEMENTED` by design).

---

## 6. Advisory-Lock Design

`SOURCE VERIFIED` & `OFFLINE TEST VERIFIED` ([`migrate.js#L67-L70, L241-L273, L837-L973`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L67-L70)):

- **Stable Lock Identity:** Uses two-key 32-bit PostgreSQL session advisory lock `(1413893447, 808464433)` corresponding to ASCII hex `('TFMG' = 0x54464D47, '0091' = 0x30303931)`.
- **Non-Blocking Pre-Inspection Acquisition (`Lines 840-845`):** Calls `SELECT pg_catalog.pg_try_advisory_lock($1::int4, $2::int4) AS acquired` **after** `verifyExecutionIdentity` and **strictly before** `ensureMigrationsTable`, `getAppliedMigrationRecords`, or any migration DDL (`OFFLINE TEST VERIFIED` in `8.1`). If `acquired !== true`, throws `[CONCURRENCY CONFLICT]` deterministically without inspecting or mutating `public.schema_migrations`.
- **Owner-Scoped Guaranteed Release (`Lines 837, 960-972`):** `lockAcquired` starts `false` and becomes `true` only when `acquireMigrationAdvisoryLock` succeeds. In `finally`, `releaseMigrationAdvisoryLock(client)` (`SELECT pg_catalog.pg_advisory_unlock($1::int4, $2::int4) AS unlocked`) runs **only** if `lockAcquired === true`. Therefore, a rejected concurrent runner (`8.2`) **never** releases another session's lock, while an owning runner releases the lock both on normal completion/boundary halt and on SQL failure (`8.3`). `runCli`'s outer `finally` (`Lines 1054-1067`) then guarantees `client.release()` and `await pool.end()`, which also causes PostgreSQL to automatically drop any session lock on disconnect (`POSTGRESQL DOCUMENTATION VERIFIED`).

---

## 7. Checksum Design and Historical Limitations

`SOURCE VERIFIED`, `OFFLINE TEST VERIFIED`, & `STATIC DESIGN REVIEWED` ([`migrate.js#L214-L233, L283-L450`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L214-L450); [`009#L1155-L1156`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql#L1155-L1156)):

- **Deterministic SHA-256 Digest:** [`computeSqlChecksum`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L214-L219) hashes the exact UTF-8 SQL string with `sha256` (`64`-char hex), stored in `public.schema_migrations.checksum VARCHAR(64)` inside the same transaction `COMMIT` as migration execution (`applyMigration`, `Lines 430-440`).
- **Backward-Compatible Schema Evolution:**
  - Pre-`009` `ensureMigrationsTable()` (`Lines 283-333`) checks `pg_catalog.to_regclass('public.schema_migrations')` and `pg_catalog.pg_attribute` (`checksum`). Under `postgres`, missing `checksum` triggers `ALTER TABLE public.schema_migrations ADD COLUMN IF NOT EXISTS checksum VARCHAR(64);`; under `toolforge_migrator`, a missing `checksum` column fails closed (`[SAFETY VIOLATION]`) because `postgres` retains table ownership (`OFFLINE TEST VERIFIED` in `9.2`).
  - Migration `009` `Part 7` (`Lines 1155-1156`) idempotently executes `ALTER TABLE public.schema_migrations ADD COLUMN IF NOT EXISTS checksum VARCHAR(64);` under `postgres` ownership and Part `9.3` (`Lines 1532-1542`) asserts `format_type(att.atttypid, att.atttypmod) = 'character varying(64)'`.
  - Historical SQL files `001`–`008` were **not** rewritten.
- **Fail-Closed Verification & Honest Historical Boundary (`verifyAppliedMigrationChecksums`, `Lines 379-415`):**
  - **Recorded non-null checksum mismatch:** Immediately aborts with `[INTEGRITY VIOLATION] Checksum mismatch for applied migration ...` (`OFFLINE TEST VERIFIED` in `9.2`).
  - **Applied row missing from `MIGRATION_REGISTRY` or disk:** Fails closed (`[INTEGRITY VIOLATION]` / `Migration file not found on disk`).
  - **Historical Limitation (`checksum IS NULL`):** Legacy rows inserted before this runner update have `checksum IS NULL`. The runner **explicitly refuses to fabricate historical proof**: it records them in `unverifiedLegacyMigrations` and logs a warning (`historical contents at execution time are unverified`). Existing historical migrations applied earlier cannot have their original execution-time SQL cryptographically proven unless recorded at application time.

---

## 8. Search-Path Protection

`SOURCE VERIFIED` & `OFFLINE TEST VERIFIED`:

1. **Runner Explicit Qualification ([`migrate.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js)):** Every runner catalog/tracking query uses explicit schema qualification (`pg_catalog.pg_try_advisory_lock`, `pg_catalog.pg_advisory_unlock`, `pg_catalog.to_regclass('public.schema_migrations')`, `pg_catalog.pg_attribute`, `pg_catalog.pg_class`, `pg_catalog.pg_namespace`, `pg_catalog.current_setting`, `pg_catalog.current_schemas`, and `CREATE TABLE` / `ALTER TABLE` / `SELECT` / `INSERT` referencing `public.schema_migrations`).
2. **Runner Shadowing Validation ([`validateSearchPathState`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L684-L746), `EXPECTED_SEARCH_PATH_SCHEMAS = ['public', 'extensions']`):**
   - Rejects if `current_schemas(false)[0] !== 'public'` (blocks `$user` shadowing ahead of `public` or `extensions` ahead of `public`).
   - Rejects any active schema in `current_schemas(false)` outside `['public', 'extensions']`.
   - Rejects if `current_schemas(true)` does not begin with `['pg_catalog', 'public']` (blocks `pg_temp` ahead of `public`).
   - Rejects explicit `pg_temp*` or unexpected `search_path` token sequences outside `['$user', 'public']`, `['$user', 'public', 'extensions']`, `['public']`, or `['public', 'extensions']`.
   - Tested in `migration-runner.test.js` `9.1` (`OFFLINE TEST VERIFIED`).
3. **Migration 009 SQL Protection (`Lines 168-194`):** Verifies `pg_catalog.current_schemas(false)[1] = 'public'::name`, `pg_catalog.current_schemas(true)[1] = 'pg_catalog'::name`, and `pg_catalog.current_schemas(true)[2] <> 'pg_temp'::name`, and rejects any pre-existing schema named after ToolForge roles (`$user` shadowing) or unexpected `app_*/toolforge_*` namespaces (checked again post-flight at `Lines 1592-1602`).

---

## 9. Staging URL Validation

`SOURCE VERIFIED` & `OFFLINE TEST VERIFIED` ([`migrate.js#L39-L47, L73-L78, L465-L648`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L465-L648)):

[`verifyStagingSafety(databaseUrl, isStagingRequested)`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L465-L648) enforces:
- **Protocol & Structure (`Lines 470-508`):** Rejects whitespace/backslashes anywhere in URL; requires `postgresql:` or `postgres:` protocol; rejects multi-`@` authority ambiguity (e.g. unescaped `@` in password) and dangling empty port specifiers (`host:/db`).
- **Primary Project & Localhost Isolation Preserved (`Lines 511-541`):** Decodes username safely; strictly blocks `PRIMARY_PROJECT_REF` (`nqmanahvoxozqkqexdxr`) in hostname or decoded username; rejects `localhost`, `127.0.0.1`, `::1`, `[::1]`, and `*.localhost`.
- **Exact Host, Port, DB, Username & Fragment (`Lines 544-578`):** Enforces exact host `db.eprbvagxxbkxwozgedkx.supabase.co`, port `5432` (default or explicit; rejects pooler `6543`), exact path `/postgres` (`EXPECTED_STAGING_DATABASE = 'postgres'`), zero URL fragments (`#` checked in raw string *and* `parsedUrl.hash`), and non-empty username in staging mode.
- **Strict Query Allowlist (`Lines 581-646`):** Catches trailing empty `?` (compensating for WHATWG `URL` stripping bare `?` from `.search`), rejects malformed key=value pairs, invalid percent-encoding, duplicate query keys, or any key outside `['sslmode', 'connect_timeout', 'application_name']`. Validates `sslmode` in `['require', 'verify-ca', 'verify-full']`, `connect_timeout` integer `1..60`, and `application_name` `[A-Za-z0-9_.-]{1,64}`.
- **Secret Hygiene:** Error messages never include passwords, full connection strings, or disallowed parameter values (`OFFLINE TEST VERIFIED` in `migration-runner.test.js` `4.12` and `9.3`).

---

## 10. PostgreSQL 16 Dependency-Type Findings

`POSTGRESQL DOCUMENTATION VERIFIED` & `SOURCE VERIFIED` ([`009#L607-L636, L2076-L2234`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql#L607-L636)):

- **Authoritative `pg_shdepend.deptype` Codes for PostgreSQL 16+:**
  - `'o'` (`SHARED_DEPENDENCY_OWNER`) — Shared object owner dependency (e.g., `pg_class`, `pg_type`, `pg_namespace` referencing `pg_authid`).
  - `'a'` (`SHARED_DEPENDENCY_ACL`) — Explicit ACL grant dependency referencing `pg_authid`.
  - `'i'` (`SHARED_DEPENDENCY_INITACL`) — Initial (`pg_init_privs`) ACL dependency when supported/present.
  - `'r'` (`SHARED_DEPENDENCY_POLICY`) — Row-level security policy (`pg_policy`) referencing `pg_authid`.
  - `'p'` (`SHARED_DEPENDENCY_PIN`) — System-pinned object marker (`dbid = 0, classid = 0, objid = 0`); does **not** carry ordinary role-ownership or ACL semantics for user-created `ToolForge` roles.
  - `'t'` (`SHARED_DEPENDENCY_TABLESPACE`) — Tablespace shared dependency referencing `pg_tablespace`, **not** `pg_authid` (removed inaccurate `'t'` references from `009`).
- **Correction Applied Across Pre-Flight & Post-Flight:**
  - Pre-flight `1.5(E)` (`Lines 612-635`) rejects **any** `pg_shdepend` entry referencing a pre-existing `toolforge_*` role (`refclassid = 'pg_authid'::regclass`) across all `deptype` values and all `dbid` values unless it is an exact current-database (`s.dbid = v_current_db_oid`) `'o'` ownership record for that role's designated empty `app_*` schema.
  - Post-flight `9.5` (`Lines 2076-2234`) explicitly rejects any `deptype NOT IN ('o', 'a', 'r')` or `s.dbid IS DISTINCT FROM v_current_db_oid`, requires `0` `pg_shdepend` entries for `toolforge_app`/`toolforge_recovery`/`toolforge_signer`, requires schema-only `'o'` entries for the 4 `toolforge_*_owner` roles, and whitelists exact `'o'` (21 tables, 3 sequences, attached `pg_index`, TOAST tables/indexes, composite/array `pg_type`), `'a'` (`public.schema_migrations` + `public` + 4 `app_*` schemas), and `'r'` (only the 2 `schema_migrations` policies) for `toolforge_migrator`.

---

## 11. Supabase Membership Assumptions and Unresolved Live Checks

`POSTGRESQL DOCUMENTATION VERIFIED`, `SOURCE VERIFIED`, & `STAGING VERIFICATION REQUIRED`:

- **PostgreSQL 16 Standard Semantics vs. Supabase Platform Behavior:**
  - Under standard PostgreSQL 16, when role `postgres` (with `CREATEROLE`) executes `CREATE ROLE r ...`, PostgreSQL consults `createrole_self_grant` and automatically grants `ADMIN` membership on `r` to `postgres` unless `createrole_self_grant = ''`, and in non-superuser managed platforms (like Supabase's `supabase_admin` setup) a superuser grantor (e.g., `supabase_admin`) may hold or inject an `ADMIN OPTION` membership (`admin_option = TRUE, inherit_option = FALSE, set_option = FALSE`) with `grantor <> 'postgres'`.
  - Migration `009` **does not guess** Supabase's live state and **does not assume** whether `postgres` is superuser or non-superuser (`Part 1.1` queries `rolsuper` dynamically into `v_current_rolsuper`):
    1. `Part 2` executes `SET LOCAL createrole_self_grant = '';` and fails closed if it did not clear (`Lines 918-923`), preventing unwanted automatic `SET`/`INHERIT` self-grants.
    2. `Part 3` explicitly runs `GRANT ... TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;` and asserts the `grantor = current_user` tuple exists (`Lines 992-1017`). Under PostgreSQL 16 (`pg_auth_members` keyed on `(roleid, member, grantor)`), using `GRANTED BY CURRENT_USER` separates the temporary `SET` record from any superuser/platform `ADMIN` record.
    3. `Part 8` runs `REVOKE ... FROM postgres GRANTED BY CURRENT_USER RESTRICT;` (`Lines 1201-1202`), strictly removing only `postgres`-granted temporary memberships without touching platform memberships.
    4. `Part 1.5(D)` and `Part 9.1` iterate every `pg_auth_members` tuple (`m.roleid = v_role_oid`) and fail closed on any non-`postgres` member, lingering `grantor = 'postgres'` tuple, `inherit_option = TRUE`, `set_option = TRUE`, or unrecognized grantor (`grantor_super` must be `TRUE` when `!v_current_rolsuper`, exact count `1`).
- **Mandatory Live Staging Queries Prior to Execution (`009` Header Lines 19-40, `STAGING VERIFICATION REQUIRED`):**
  1. Server version, identity, `search_path`, schemas, and `createrole_self_grant`:
     `SELECT version(), current_user, current_database(), current_setting('search_path', true), current_schemas(false), current_schemas(true), current_setting('createrole_self_grant', true);`
  2. Live `pg_auth_members` tuples for any `toolforge_%` / `postgres` roles (`role_name`, `member_name`, `grantor_name`, `grantor_super`, `admin_option`, `inherit_option`, `set_option`).
  3. Live `pg_default_acl` entries (`aclexplode(defaclacl)`) across global and `public` schemas.
  4. Live `public.schema_migrations` RLS & policy state (`relrowsecurity`, `relforcerowsecurity`, `pg_policy`).

---

## 12. ACL Audit Design

`SOURCE VERIFIED` & `STATIC DESIGN REVIEWED` ([`009#L209-L261, L639-L906, L1323-L1385, L1870-L2075`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql#L639-L906)):

Instead of checking only `PUBLIC`/`anon`/`authenticated` on 21 tables, Migration `009` defines **explicit per-object-class grantee allowlists** (`COALESCE(acl, acldefault(...))` exploded via `aclexplode`), treating `PUBLIC` (`0::oid`) and `a.is_grantable` as independent fail-closed checks:

| Object Class | Pre-Flight (`Part 1.6`) | Post-Flight (`Part 9.4`) | `PUBLIC` (`0::oid`) | Grant Options |
| :--- | :--- | :--- | :--- | :--- |
| Relations (`r,p,v,m,f` non-ext) in `public`, `app_*` | Owner + `{postgres, service_role}` | Owner + `service_role` + `toolforge_migrator` (`SELECT,INSERT` only on `schema_migrations`) | **Forbidden** | **Forbidden** |
| Tracked 22 `public` tables | Zero `PUBLIC`/`anon`/`authenticated` grants | Ownership (`21` -> `toolforge_migrator`, `schema_migrations` -> `postgres`) | **Forbidden** | **Forbidden** |
| Columns (`pg_attribute.attacl`) | Owner + `postgres` only | Owner only (no cross-role column grants) | **Forbidden** | **Forbidden** |
| Sequences (`c.relkind = 'S'` non-ext) | Owner + `{postgres, service_role}` | Owner + `service_role` only | **Forbidden** | **Forbidden** |
| Schema `public` | `USAGE`: `{PUBLIC, owner, postgres, service_role, anon, authenticated, pg_database_owner, supabase_admin, authenticator, dashboard_user}`; `CREATE`: `{owner, postgres, pg_database_owner, supabase_admin}` | Same + `toolforge_migrator` (`USAGE, CREATE`) | `USAGE` only; **zero `CREATE`** | **Forbidden** |
| Schemas `app_*` (`Part 1.4` / `9.3`) | Owner only (if pre-existing) | Owner + `toolforge_migrator` only (`USAGE, CREATE`) | **Forbidden** | **Forbidden** |
| Routines (`pg_proc` non-ext) in `public`, `app_*` | Owner + `{postgres, service_role}` | Owner + `service_role` only | **Forbidden** | **Forbidden** |
| Standalone Types (`typrelid=0 AND typelem=0` non-ext) | Owner + `{postgres, service_role}` | Owner + `service_role` only | **Forbidden** | **Forbidden** |
| Default ACLs (`pg_default_acl`) | Fail closed on `PUBLIC`/`anon`/`authenticated`/unknown grantees for `postgres`/`public`, or any `app_*`/ToolForge entries | Same + zero `toolforge_*` `defaclrole` or grantee | **Forbidden** on checked scopes | **Forbidden** |
| Cluster Catalogs (`pg_database`, `pg_language`, `pg_tablespace`, `pg_foreign_data_wrapper`, `pg_foreign_server`, `pg_parameter_acl`) & other schemas | Zero grants to any pre-existing `toolforge_*` role | Zero cross-schema or cluster grants to any of the `8` ToolForge roles | Unrelated cluster objects untouched; ToolForge leakage **Forbidden** | Audited for ToolForge roles |

Migration `009` intentionally **does not** silently `REVOKE` unexpected third-party/Supabase grants on existing objects; it **fails closed** (`RAISE EXCEPTION`) so any unexpected exposure must be triaged cleanly.

---

## 13. RLS Policy Verification

`SOURCE VERIFIED` & `STATIC DESIGN REVIEWED` ([`008#L47`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/migrations/008_enable_rls_and_revoke_public_api.sql#L47); [`009#L288-L315, L1155-L1194, L1514-L1530, L1817-L1868`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql#L1155-L1194)):

- **Required Precondition (`Part 1.2` & `Part 7`):** As established in [`008_enable_rls_and_revoke_public_api.sql`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/migrations/008_enable_rls_and_revoke_public_api.sql#L47), `public.schema_migrations` has `ENABLE ROW LEVEL SECURITY` (`relrowsecurity = TRUE`, `relforcerowsecurity = FALSE`) with `0` policies. Migration `009` strictly requires `relrowsecurity = TRUE` and `relforcerowsecurity = FALSE` in both `Part 1.2` and `Part 7` (fail-closed if disabled — silent skip removed).
- **Scoped Policies Created (`Part 7`, `Lines 1183-1194`):**
  1. `schema_migrations_migrator_select` — `FOR SELECT TO toolforge_migrator USING (true)`
  2. `schema_migrations_migrator_insert` — `FOR INSERT TO toolforge_migrator WITH CHECK (true)`
- **Exact `pg_catalog.pg_policy` Post-Flight Verification (`Part 9.4`, `Lines 1818-1868`):**
  - Exact policy count on `public.schema_migrations`: `2`.
  - `schema_migrations_migrator_select`: `polcmd = 'r'`, `polpermissive IS TRUE`, `polroles = ARRAY[v_migrator_oid]`, `pg_catalog.pg_get_expr(polqual, polrelid) = 'true'`, `pg_catalog.pg_get_expr(polwithcheck, polrelid) IS NULL`.
  - `schema_migrations_migrator_insert`: `polcmd = 'a'`, `polpermissive IS TRUE`, `polroles = ARRAY[v_migrator_oid]`, `pg_catalog.pg_get_expr(polqual, polrelid) IS NULL`, `pg_catalog.pg_get_expr(polwithcheck, polrelid) = 'true'`.
- **Default-Deny Preserved:** Runtime roles (`toolforge_app`, `toolforge_recovery`, `toolforge_signer`), `anon`, `authenticated`, and `PUBLIC` hold zero table privileges and zero RLS policies on `public.schema_migrations`, while `postgres` keeps ownership (`NO FORCE ROW LEVEL SECURITY`).

---

## 14. Domain Schema Inventory

`SOURCE VERIFIED` & `STATIC DESIGN REVIEWED` ([`009#L413-L498, L1029-L1066, L1689-L1772`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql#L413-L498)):

| Domain Schema | Designated Owner Role | Pre-Flight (`Part 1.4`) Checks (If Pre-Existing) | Provisioning (`Part 4`) |
| :--- | :--- | :--- | :--- |
| `app_identity` | `toolforge_id_owner` | Exact `nspowner`, `0` objects across all 15 catalogs, clean owner-only non-grantable `nspacl`, `0` `pg_depend`, owner-only `pg_shdepend` | `CREATE SCHEMA ... AUTHORIZATION toolforge_id_owner` (if absent) + `SET LOCAL ROLE toolforge_id_owner` -> `REVOKE ALL FROM PUBLIC/anon/authenticated` -> `GRANT USAGE, CREATE TO toolforge_migrator` -> `RESET ROLE` |
| `app_finance` | `toolforge_fin_owner` | Same fail-closed 15-catalog + ACL + dependency checks | Same isolated owner-context grant sequence |
| `app_execution` | `toolforge_exec_owner` | Same fail-closed 15-catalog + ACL + dependency checks | Same isolated owner-context grant sequence |
| `app_recovery` | `toolforge_rec_owner` | Same fail-closed 15-catalog + ACL + dependency checks | Same isolated owner-context grant sequence |

- **15 Namespace-Scoped Catalogs Audited (`Lines 436-452, 1715-1731`):** `pg_class`, `pg_proc`, `pg_type`, `pg_operator`, `pg_opclass`, `pg_opfamily`, `pg_conversion`, `pg_collation`, `pg_ts_config`, `pg_ts_dict`, `pg_ts_parser`, `pg_ts_template`, `pg_statistic_ext`, `pg_extension`, and `pg_default_acl`.
- **Unexpected Namespace Check (`Lines 185-194, 1592-1602`):** Rejects any unexpected `app_*` / `toolforge_*` schemas or `$user`-shadowing schemas matching `postgres` or any of the 8 `toolforge_*` role names.
- **No `DROP SCHEMA ... CASCADE`:** Pre-existing unvalidated schemas abort fail-closed instead of dropping or silently adopting objects.

---

## 15. Ownership-Transfer Verification

`SOURCE VERIFIED` & `STATIC DESIGN REVIEWED` ([`009#L316-L411, L1069-L1143, L1498-L1688`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql#L1069-L1143)):

1. **21 `public` Application Tables Transferred to `toolforge_migrator` (`Part 5` & `Part 9.3`):** `agent_capabilities`, `agent_run_steps`, `agent_runs`, `agents`, `audit_logs`, `categories`, `creator_applications`, `favorites`, `idempotency_keys`, `notifications`, `profiles`, `reports`, `reviews`, `tool_runs`, `tools`, `transactions`, `user_credits`, `workflow_runs`, `workflow_step_runs`, `workflow_steps`, `workflows`.
2. **`public.schema_migrations` Retained by `postgres` (`Part 7` & `Part 9.3`):** Verified `pg_get_userbyid(c.relowner) = 'postgres'`, `relrowsecurity = TRUE`, `relforcerowsecurity = FALSE`, and `checksum character varying(64)`.
3. **3 Sequences & `pg_depend` Ownership Linkage (`Part 1.3`, `Part 6`, `Part 9.3`):** `categories_id_seq` (`categories`), `favorites_id_seq` (`favorites`), `user_credits_id_seq` (`user_credits`). `Part 6` respects PostgreSQL 16 automatic sequence transfer when linked via `pg_depend` (`deptype IN ('a', 'i')`) under `ALTER TABLE ... OWNER TO` and only invokes `ALTER SEQUENCE ... OWNER TO` for unlinked sequences; `Part 9.3` verifies both `toolforge_migrator` ownership and single expected `public.<table>` `pg_depend` link (`Lines 1544-1590`).
4. **4 Domain Schemas (`app_*`):** Verified owned by `toolforge_id_owner`, `toolforge_fin_owner`, `toolforge_exec_owner`, and `toolforge_rec_owner` (`Lines 1689-1772`).
5. **Zero Unrelated Ownership Changes (`Lines 318-354, 1604-1687`):** Explicitly verifies across `pg_class`, `pg_type`, `pg_proc`, `pg_namespace`, and `pg_extension` that **zero** objects outside the 21 tables, 3 sequences, attached indexes/TOAST/rowtypes, and 4 empty domain schemas are owned by any of the `8` ToolForge roles.
6. **Runtime Live Status:** Ownership transfers have **NOT** been executed against live PostgreSQL 16 or Staging Supabase (`STAGING VERIFICATION REQUIRED`).

---

## 16. Offline Test Commands and Exact Results

Every executed suite below was pre-inspected to confirm zero PostgreSQL network connections (`database.js` is never imported, `MockPgClient` doubles only, and `ENV_FILE` pointed to an empty scratch file so `loadEnvironment` never loads `.env` / `.env.staging`). **`npm test`, `npm run test:staging`, and `runtime-ssl.test.js` were NOT run.**

- **Command Executed (From Workspace Root After Final File Edits):**
  ```powershell
  $env:ENV_FILE="C:\Users\ruetk\.gemini\antigravity\brain\4e201a00-d45f-4ce5-9902-251bfafc6358\scratch\empty.env"; node --test backend/tests/migration-runner.test.js backend/tests/security-hardening-migration.test.js backend/tests/routine-linter.test.js backend/tests/environment-guard.test.js backend/tests/environment-loader.test.js
  ```
- **Observed Result (`OFFLINE TEST VERIFIED` — Static & In-Memory Mocks Only):**
  - `tests`: **126**
  - `suites`: **40**
  - `pass`: **126**
  - `fail`: **0**
  - `cancelled`: **0**
  - `skipped`: **0**
  - `todo`: **0**
  - Exit Code: **0**
- **Scope Honesty:** Mocked unit tests prove runner JavaScript control flow, mock error paths, URL/search_path regex/parsing logic, and static SQL structure in files on disk. They do **not** test live PostgreSQL 16 DDL execution, lock contention under real TCP sessions, or Staging Supabase catalog state.

---

## 17. Known Limitations

1. **Legacy Checksum Absence (`SOURCE VERIFIED`):** Pre-existing rows in `public.schema_migrations` (`001`–`008` if previously applied) have `checksum = NULL`; SHA-256 verification cannot retroactively attest to their historical execution contents.
2. **`pg_authid` Non-Superuser Visibility (`POSTGRESQL DOCUMENTATION VERIFIED` & `SOURCE VERIFIED`):** If `has_table_privilege(current_user, 'pg_catalog.pg_authid', 'SELECT')` is `FALSE` for Supabase `postgres`, `009` guarantees `PASSWORD NULL` via unconditional DDL (`CREATE/ALTER ROLE ... PASSWORD NULL`), while direct `pg_authid.rolpassword IS NULL` inspection is skipped with a `RAISE NOTICE` and must be checked externally.
3. **Strict `search_path` Allowlist (`SOURCE VERIFIED`):** [`validateSearchPathState`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L684-L746) allows only `['public']` and `['public', 'extensions']` in `current_schemas(false)` (`['$user', 'public']`, `['$user', 'public', 'extensions']`, `['public']`, `['public', 'extensions']` in raw `search_path`). Future domain schemas should be schema-qualified (`app_identity.*`) in queries/migrations rather than added silently to connection `search_path`.
4. **Unlock Error Handling During Normal vs. Failing Runs (`SOURCE VERIFIED`):** In [`runMigrations`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L961-L971), unlock failure after a clean run throws; unlock failure after a prior migration error logs a sanitized warning so the root migration error is preserved (and connection closure drops session advisory locks automatically).
5. **Post-009 Migrator Prerequisites (`NOT IMPLEMENTED`):** `toolforge_migrator` has `PASSWORD NULL`, so separate out-of-band credential provisioning is required before `toolforge_migrator` can authenticate to run future Migrations `010+`.

---

## 18. Remaining Blockers

1. **[P0 — `STAGING VERIFICATION REQUIRED`] Live Staging Catalog & PostgreSQL Version Unverified:** Actual Staging (`eprbvagxxbkxwozgedkx`) catalog state — PostgreSQL major/minor version (`>= 160000`), `createrole_self_grant`, `rolsuper`, exact `supabase_admin` `pg_auth_members` grantor/flag tuples, `public` schema ownership/`GRANT OPTION`, and `public.schema_migrations` live RLS state (`008` applied vs. pending) — has not been queried.
2. **[P0 — `STAGING VERIFICATION REQUIRED`] Migration `008` Line `74` `pg_default_acl` Pre-Flight Abort Risk:** [`008_enable_rls_and_revoke_public_api.sql`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/migrations/008_enable_rls_and_revoke_public_api.sql#L74) ran `ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE ALL ON ROUTINES FROM anon, authenticated;` globally without `IN SCHEMA public` and without `FROM PUBLIC`. Additionally, Supabase platform defaults managed by `supabase_admin` on `public` may exist in `pg_default_acl`. Under `009` Part `1.6(G)(7)`, any remaining `PUBLIC`/`anon`/`authenticated` `pg_default_acl` grant in `public` or for `postgres` will trigger a fail-closed abort until remediated on Staging.
3. **[P0 — `STAGING VERIFICATION REQUIRED`] Independent Passwordless (`rolpassword IS NULL`) Proof:** Must be confirmed via Supabase privileged platform audit or verified failed SCRAM login probe for all 4 login roles if `pg_catalog.pg_authid` is unreadable to `postgres`.
4. **[P1 — `STAGING VERIFICATION REQUIRED`] Zero Live PostgreSQL 16 Execution Proof:** Neither `009` SQL (`Part 1`–`Part 9`, RLS `pg_policy` creation, `SET LOCAL ROLE`, `ALTER TABLE ... OWNER TO`, `GRANTED BY CURRENT_USER RESTRICT`, `pg_shdepend`) nor `migrate.js` live locking/checksum queries have executed against an actual PostgreSQL 16 engine yet.
5. **[P1 — `NOT IMPLEMENTED`] Post-`009` `toolforge_migrator` Credentials & Future Migrations `010+`:** Deliberately outside this offline source correction pass.

---

## 19. Explicit Execution-Readiness Verdict

**Verdict: `B — Significant progress, but specific blockers remain.`**

- **Rationale:** Offline source reconciliation between [`009_bootstrap_roles_and_transfer_ownership.sql`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql) and [`migrate.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js) is complete, all offline runner/security/lint/env tests pass (`126/126`), and internal contradictions with the prior Phase 20D.4 report are resolved. However, execution cannot be treated as unblocked until a dedicated **read-only Staging preflight phase** verifies the live `eprbvagxxbkxwozgedkx` catalog state (`version()`, `createrole_self_grant`, `pg_auth_members`, `pg_default_acl` / `008` line `74` impact, and `schema_migrations` RLS) and confirms the `pg_authid` external audit plan.
- **Execution Freeze Confirmed:** **Migration `009` execution authorization is NOT GRANTED** by this report. No SQL or migrations were executed, and no connections were made to Staging (`eprbvagxxbkxwozgedkx`), Primary (`nqmanahvoxozqkqexdxr`), or local databases.
