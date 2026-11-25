# Phase 20D.4 — Migration 009 Draft & Runner Integration Correction Report

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Future Execution Target (NOT EXECUTED):** Staging Supabase Ref `eprbvagxxbkxwozgedkx` (`db.eprbvagxxbkxwozgedkx.supabase.co:5432`)  
**Primary Environment (`nqmanahvoxozqkqexdxr`):** Untouched & Permanently Excluded  
**Date:** November 2026  
**Mode:** Static SQL & Source Correction Only — Zero Database Connections / Zero Execution

---

## 1. Executive Summary & Verification Boundary

This report documents the corrections applied to [`009_bootstrap_roles_and_transfer_ownership.sql`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql), [`migrate.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js), [`migration-runner.test.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/tests/migration-runner.test.js), and [`security-hardening-migration.test.js`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/tests/security-hardening-migration.test.js).

**Strict Non-Execution Notice:**
- No local, primary, or staging PostgreSQL database was connected to or queried.
- Migration 009 was **not** executed, and no `migrate` scripts were invoked.
- Static edits and in-memory unit tests do **not** constitute runtime proof on PostgreSQL 16/17 or Staging Supabase; unresolved environmental verifications and blockers are enumerated explicitly in Sections 5–7.

---

## 2. Source-Verified Corrections Applied

All code modifications were verified directly in workspace files:

### 2.1 Migration 009 SQL (`backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql`)
1. **Unconditional `PASSWORD NULL` & Role Attribute Enforcement (`Part 1.5`, `Part 2`, `Part 9.2`):**
   - Previous defect: `ELSE ALTER ROLE ...` branches and all 4 `NOLOGIN` role definitions omitted `PASSWORD NULL`, and pre/post checks ignored `pg_authid.rolpassword`, `rolconnlimit`, `rolvaliduntil`, `rolconfig`, `rolcanlogin`, and `rolinherit`.
   - Fix (`Lines 648-707`): Added explicit `CONNECTION LIMIT -1 PASSWORD NULL` to all 8 `CREATE ROLE` and all 8 `ALTER ROLE` statements (`toolforge_migrator`, `toolforge_app`, `toolforge_recovery`, `toolforge_signer`, `toolforge_id_owner`, `toolforge_fin_owner`, `toolforge_exec_owner`, `toolforge_rec_owner`).
   - Fix (`Lines 110-113, 372-379, 1082-1088`): Guarded `pg_authid` inspection with `has_table_privilege(current_user, 'pg_catalog.pg_authid', 'SELECT')` so non-superuser `postgres` avoids `42501 permission denied` while failing closed whenever `pg_authid` *is* readable and shows a non-null `rolpassword`. Added exact checks on `rolcanlogin`, `rolinherit`, `rolconnlimit = -1`, `rolvaliduntil IS NULL`, and `rolconfig IS NULL`.

2. **Exhaustive Membership Pre-Flight & Post-Flight (`Part 1.5(C-D)`, `Part 9.1`):**
   - Previous defect: Outbound memberships checked only 5 hardcoded role names, and inbound checks ignored `m.grantor`, `admin_option`, `inherit_option`, and `set_option`.
   - Fix (`Lines 381-429, 987-1044`): Enforces `COUNT(*) = 0` across **all** outbound memberships (`WHERE m.member = v_role_oid`), rejects any non-`postgres` member, rejects any pre-existing `grantor = 'postgres'` tuple when non-superuser, rejects `inherit_option = TRUE` or `set_option = TRUE`, and asserts exact 1 Type A tuple (`admin_option = TRUE, inherit_option = FALSE, set_option = FALSE` from a non-`postgres` superuser grantor) when `NOT v_current_rolsuper`.

3. **Full PostgreSQL 16/17 `pg_shdepend` Handling (`Part 1.5(E)`, `Part 9.5`):**
   - Previous defect: Pre-flight filtered only `deptype IN ('r', 't')` and ignored `'o'`, `'a'`, `'i'` (PG 17 `SHARED_DEPENDENCY_INITACL`), `'p'`, and cross-DB rows; post-flight omitted `pg_shdepend` verification entirely.
   - Fix (`Lines 431-455, 1364-1516`): Pre-flight rejects all unexpected `pg_shdepend` entries across all `deptype` values cluster-wide (`refclassid = 'pg_authid'::regclass`). Post-flight verifies:
     - Zero `'i'`, `'t'`, `'p'`, unknown `deptype`, or cross-database dependencies across all 8 roles.
     - Zero dependencies of any kind for `toolforge_app`, `toolforge_recovery`, and `toolforge_signer`.
     - Exact schema-only `'o'` dependency for each `toolforge_*_owner` role (zero `'a'`, `'r'`).
     - Whitelisted `'o'` (21 tables, 3 sequences, attached indexes, TOAST relations/indexes, and composite/array types), `'a'` (`public.schema_migrations` + `public` + 4 `app_*` schemas), and `'r'` (only the 2 `schema_migrations` policies `TO toolforge_migrator`) for `toolforge_migrator`.

4. **Expanded Catalog-Aware ACL Checks (`Part 1.6`, `Part 9.4`):**
   - Previous defect: Inspected only `c.relacl` on 21 target tables for `PUBLIC` write privileges.
   - Fix (`Lines 459-641, 1277-1362`): Uses `aclexplode(COALESCE(..., acldefault(...)))` across:
     - Relation & sequence ACLs (`pg_class.relacl` for `'r'`, `'p'`, `'v'`, `'m'`, `'f'`, `'S'`).
     - Column-level ACLs (`pg_attribute.attacl`).
     - Schema ACLs (`pg_namespace.nspacl`, verifying no `CREATE` for `PUBLIC`/`anon`/`authenticated` on `public`, and owner+migrator-only ACLs on `app_*`).
     - Routine ACLs (`pg_proc.proacl`, excluding extension-owned routines linked via `pg_depend` `deptype = 'e'`).
     - Default ACLs (`pg_default_acl.defaclacl`).
     - Type, database, language, tablespace, FDW, foreign server (`pg_type.typacl`, `pg_database.datacl`, `pg_language.lanacl`, `pg_tablespace.spcacl`, `pg_foreign_data_wrapper.fdwacl`, `pg_foreign_server.srvacl`), and explicit parameter ACLs (`pg_parameter_acl.paracl IS NOT NULL`).

5. **Fail-Closed Domain Schema Pre-Flight & Owner-Authorized Grants (`Part 1.4`, `Part 4`):**
   - Previous defect: Blindly ran `CREATE SCHEMA IF NOT EXISTS app_* AUTHORIZATION ...` followed by `ALTER SCHEMA ... OWNER TO ...`, silently adopting pre-existing schemas; additionally ran `GRANT USAGE, CREATE ON SCHEMA app_* TO toolforge_migrator` directly as `postgres` even though `Part 3` sets `INHERIT FALSE`.
   - Fix (`Lines 246-329, 725-766`): Removed `CREATE SCHEMA IF NOT EXISTS` and `ALTER SCHEMA ... OWNER TO`. Pre-flight checks any pre-existing domain schema fail-closed across existence, exact designated owner, zero contents across all 14 namespace catalogs, clean `nspacl`, zero `pg_default_acl`, zero `pg_depend`, and owner-only `pg_shdepend`. Part 4 creates missing schemas with `AUTHORIZATION <owner>`, executes `SET LOCAL ROLE <owner>`, revokes `PUBLIC`/`anon`/`authenticated`, grants `USAGE, CREATE TO toolforge_migrator`, and immediately runs `RESET ROLE` with a `current_user = 'postgres'` assertion.

6. **PostgreSQL 16 Linked Sequence Ownership Handling (`Part 1.3`, `Part 6`, `Part 9.3`):**
   - Previous defect: Issued unconditional `ALTER SEQUENCE public.<seq> OWNER TO toolforge_migrator` after transferring parent tables (`categories`, `favorites`, `user_credits`), which fails in PostgreSQL when sequences are linked via `pg_depend`.
   - Fix (`Lines 189-244, 798-843, 1122-1168`): Pre-flight verifies each sequence's `pg_depend` (`deptype IN ('a', 'i')`) link targets only its expected parent table owned by `postgres`. Part 6 skips `ALTER SEQUENCE` when Part 5 already transferred ownership automatically via parent `ALTER TABLE`, fails closed if still linked yet un-transferred, and executes `ALTER SEQUENCE` only if unlinked. Post-flight asserts both `toolforge_migrator` ownership and intact `pg_depend` linkage.

7. **`schema_migrations` Isolation & Migration 008 RLS Compatibility (`Part 1.2`, `Part 7`, `Part 9.4`):**
   - Source inspection of `008_enable_rls_and_revoke_public_api.sql` line 47 revealed `ALTER TABLE IF EXISTS schema_migrations ENABLE ROW LEVEL SECURITY;` with zero policies. Under PostgreSQL RLS, non-owner `NOBYPASSRLS` role `toolforge_migrator` would receive 0 rows on `SELECT` and `42501` RLS errors on `INSERT` after `009` unless scoped policies exist.
   - Fix (`Lines 149-171, 846-882, 1224-1275`): Preserves `postgres` ownership and `GRANT SELECT, INSERT ON public.schema_migrations TO toolforge_migrator`, and adds `schema_migrations_migrator_select` (`FOR SELECT TO toolforge_migrator`) and `schema_migrations_migrator_insert` (`FOR INSERT TO toolforge_migrator`) when `relrowsecurity = TRUE`. All other roles remain default-denied.

8. **Runner-Managed Transaction Model & Non-`CASCADE` Rollback Model:**
   - Confirmed runner-managed transaction boundary: `009` contains zero standalone `BEGIN;`, `COMMIT;`, `ROLLBACK;`, or non-transactional commands (verified by unit test `6.6`).

### 2.2 Migration Runner (`backend/scripts/migrate.js`)
1. **Registry Integration (`Lines 113-117`):** Registered `009_bootstrap_roles_and_transfer_ownership.sql` after `008_enable_rls_and_revoke_public_api.sql` (`MIGRATION_REGISTRY.length === 12`) with `expectedRole: 'postgres'`.
2. **Explicit Role Model (`Lines 45-49, 129-144`):** Exported `MIGRATION_EXECUTION_ROLES` and `getAllowedExecutionRoles()` enforcing `postgres` for Migrations `001`–`009` and defaulting migrations after `009` to `toolforge_migrator` unless overridden.
3. **Fail-Closed Database & Role Identity Checks (`Lines 277-370`):**
   - `verifyStagingSafety()` now also validates URL database name (`pathname` matches `EXPECTED_STAGING_DATABASE = 'postgres'`).
   - Added `verifyExecutionIdentity()` checking live `current_user`, `current_database()`, and `search_path` (`public` present), blocking runtime roles (`toolforge_app`, `toolforge_recovery`, `toolforge_signer`), wrong DBs in staging, and role mismatches before `BEGIN`.
4. **Post-009 Tracking Table Compatibility (`Lines 153-167`):** `ensureMigrationsTable(client)` checks `to_regclass('public.schema_migrations') IS NOT NULL` first and skips `CREATE TABLE IF NOT EXISTS` when the table already exists.
5. **Fixed Missing Local Import & Graceful `finally` Cleanup (`Lines 26, 212, 414-503`):**
   - Added `import { resolveSslConfig } from '../src/config/ssl.js'` (previously only `export { resolveSslConfig } from ...` existed at line 162, which did not bind `resolveSslConfig` in module scope for `cli()`).
   - Replaced all premature `process.exit()` calls inside `runCli()` with return codes (`0` / `1`), setting `process.exitCode` only after `client.release()` and `await pool.end()` complete in `finally`.

### 2.3 Offline Unit Tests (`backend/tests/migration-runner.test.js`, `backend/tests/security-hardening-migration.test.js`)
- Updated `MockPgClient` doubles to handle `SELECT current_user AS current_user` and `to_regclass('public.schema_migrations')`.
- Updated registry assertions to 12 entries (`009` terminal after `008`).
- Added tests `6.1`–`6.6` in `migration-runner.test.js` covering Migration `009` role enforcement, rejection of `toolforge_migrator`/`toolforge_app`/wrong DB, post-`009` `ensureMigrationsTable` skip path, staging DB path validation, `runCli` `finally` cleanup, and static SQL invariants.

---

## 3. Static SQL Review & Rollback Analysis (Non-`CASCADE`)

### 3.1 Static SQL & Linter Verification
- **Offline Runner & Security Test Suites Executed:**
  - `node --test tests/migration-runner.test.js tests/security-hardening-migration.test.js tests/routine-linter.test.js` -> **88 passed, 0 failed, 0 skipped** (in-memory mocks and disk SQL static checks only).
- **Transaction Atomicity:** All of Parts 1–9 run inside [`applyMigration()`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L187-L207) (`BEGIN ... COMMIT` with `ROLLBACK` on exception). If any assertion in Part 1 or Part 9 fails, PostgreSQL rolls back role creation, schema creation, grants, policies, and ownership changes atomically, and `009` is not inserted into `schema_migrations`.

### 3.2 Exact Non-`CASCADE` Rollback Model (For Future Incident Playbooks)
If a controlled rollback after a committed Migration 009 were ever required (only before Migrations `010+` populate domain objects), **never** use `DROP SCHEMA ... CASCADE`, `DROP OWNED BY ... CASCADE`, or `REASSIGN OWNED`:
1. Restore ownership back to `postgres` under temporary `SET TRUE`:
   - `GRANT toolforge_migrator TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE;`
   - `ALTER TABLE public.<each_of_21_tables> OWNER TO postgres;` (transfers linked indexes/TOAST/`SERIAL` sequences atomically; unlinked sequences transferred via `ALTER SEQUENCE` only if needed).
2. Remove Migration 009 grants & policies from `public.schema_migrations` and `public`:
   - `DROP POLICY IF EXISTS schema_migrations_migrator_select ON public.schema_migrations RESTRICT;` (no `CASCADE`) / standard `DROP POLICY ... ON public.schema_migrations;`
   - `DROP POLICY IF EXISTS schema_migrations_migrator_insert ON public.schema_migrations;`
   - `REVOKE SELECT, INSERT ON public.schema_migrations FROM toolforge_migrator;`
   - `REVOKE USAGE, CREATE ON SCHEMA public FROM toolforge_migrator;`
3. Revoke `toolforge_migrator` privileges on the 4 domain schemas (`SET LOCAL ROLE <owner>; REVOKE ALL ON SCHEMA app_* FROM toolforge_migrator; RESET ROLE;`), verify domain schemas remain empty, and drop them strictly non-cascading:
   - `DROP SCHEMA app_identity RESTRICT;`
   - `DROP SCHEMA app_finance RESTRICT;`
   - `DROP SCHEMA app_execution RESTRICT;`
   - `DROP SCHEMA app_recovery RESTRICT;`
4. Verify `pg_shdepend` shows 0 references to all 8 roles, run `REVOKE toolforge_migrator FROM postgres;`, drop each exact `toolforge_*` role (`DROP ROLE ...;`), and delete the `009` tracking row (`DELETE FROM public.schema_migrations WHERE name = '009_bootstrap_roles_and_transfer_ownership.sql';`) as `postgres`.

---

## 4. Runner Integration Review

- **Compatibility Verified via Mocks Only:** In-memory simulation confirms [`runMigrations`](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L348-L402) blocks `toolforge_migrator` when `009` is pending, accepts `postgres` for `001`–`009`, skips `CREATE TABLE IF NOT EXISTS schema_migrations` when `to_regclass('public.schema_migrations')` is non-null, and enforces `toolforge_migrator` for synthetic migrations appended after `009`.
- **Safeguards Preserved:** `APPROVED_STAGING_HOST` (`db.eprbvagxxbkxwozgedkx.supabase.co`), port `5432`, `PRIMARY_PROJECT_REF` (`nqmanahvoxozqkqexdxr`) rejection in hostname and username, loopback rejection, and `resolveSslConfig` fail-closed TLS verification remain intact and strengthened by `EXPECTED_STAGING_DATABASE` checks.

---

## 5. PostgreSQL Behavior Requiring Authoritative Verification

These PostgreSQL engine behaviors informed the SQL design based on PostgreSQL 16/17 documentation and must still be confirmed against the exact staging PostgreSQL binary version at execution time:
1. **`SET LOCAL ROLE <owner>` inside `Part 4`:** PostgreSQL requires object ownership (`object_ownercheck`) on `app_*` schemas to execute `REVOKE ...` and `GRANT USAGE, CREATE ... TO toolforge_migrator`, rather than `INHERIT FALSE` membership. Confirm exact behavior on the target PG minor version when `postgres` holds `SET TRUE, ADMIN FALSE, INHERIT FALSE` via `Part 3`.
2. **PostgreSQL 16/17 `ALTER TABLE ... OWNER TO` + `pg_shdepend` Closure:** Verify that on the target engine version, `ALTER TABLE ... OWNER TO toolforge_migrator` updates only the 21 tables, 3 owned sequences, attached indexes, TOAST tables/indexes, and composite/array `pg_type` entries matched by `Part 9.5(D)`, with no extra unexpected catalog objects (e.g., sequence/rowtype variations).
3. **`pg_authid` Visibility:** Non-superuser `CREATEROLE` role `postgres` cannot `SELECT pg_authid.rolpassword`, so `Part 1.5(B)` and `Part 9.2` skip direct hash checks when `has_table_privilege(current_user, 'pg_catalog.pg_authid', 'SELECT')` is `false`. Passwordless state relies on unconditional `ALTER ROLE ... PASSWORD NULL` execution unless verified externally.
4. **`pg_parameter_acl` Default Behavior:** Checked only `pa.paracl IS NOT NULL`; verify whether target staging engine is PG 15/16/17 (since `pg_parameter_acl` exists in PG 15+, whereas `009` requires `server_version_num >= 160000`).

---

## 6. Supabase Behavior Requiring Staging Verification (Not Observable Offline)

Because no database connection was permitted, the following Staging (`eprbvagxxbkxwozgedkx`) state remains unverified against the live server:
1. **Exact PostgreSQL Version & `createrole_self_grant`:** Whether Staging Supabase runs PG 15 vs 16 vs 17 (`009` requires `>= 160000`) and what `createrole_self_grant` is set to in cluster config.
2. **Supabase `pg_auth_members` `Type A` Behavior:** Exact grantor (`supabase_admin` vs another superuser) and flags (`admin_option`, `inherit_option`, `set_option`) automatically attached when `postgres` creates a role on `eprbvagxxbkxwozgedkx`.
3. **Migration `008` `pg_default_acl` Residual State (`IN SCHEMA public` on `ROUTINES`):** `008_enable_rls_and_revoke_public_api.sql` line 74 executed `ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE ALL ON ROUTINES FROM anon, authenticated;` globally without `IN SCHEMA public` and without `PUBLIC`. If Supabase initialized a schema-scoped `pg_default_acl` row (`IN SCHEMA public` for `postgres` on functions `'f'`) granting to `anon`/`authenticated`/`PUBLIC`, **Part 1.6(G)(6) will fail closed on Staging** until remediated.
4. **Ownership / `GRANT OPTION` on Schema `public` & `CREATE ON DATABASE`:** Confirm Staging role `postgres` owns schema `public` (or holds `pg_database_owner` / `GRANT OPTION` on `USAGE, CREATE ON SCHEMA public`) and holds `CREATE` privilege on database `postgres`.
5. **Existing Extensions & Schema Placement:** Confirm whether extensions such as `pgcrypto` live in `extensions` rather than `public`, and verify no non-extension functions exist in `public` with `PUBLIC`/`anon`/`authenticated` `EXECUTE`.
6. **Pre-existing Roles / Domain Schemas / Passwords:** Confirm whether any `toolforge_*` role or `app_*` schema already exists on Staging and confirm via Supabase-privileged inspection (or failed SCRAM login probe) that no login verifier exists after `009`.

---

## 7. Remaining Unresolved Blockers

Before staging execution of Migration 009 or cutting `migrate.js` over to `toolforge_migrator` for future Migrations `010+` is considered unblocked, the following blockers remain:

1. **[P0 — Unverified Staging PostgreSQL Version & Catalog State]:** Staging (`eprbvagxxbkxwozgedkx`) has not been inspected for PG version (`>= 160000` requirement), `createrole_self_grant`, `supabase_admin` `pg_auth_members` tuples, `public` schema `nspowner`/`GRANT OPTION`, or pre-existing roles/schemas.
2. **[P0 — Potential Pre-Flight Abort on `008` Routine Default ACLs]:** As noted in Section 6.3, if Staging retains `FOR ROLE postgres IN SCHEMA public` `ROUTINE` grants to `anon`/`authenticated` in `pg_default_acl`, `009` Part 1.6(G)(6) will reject execution until cleaned up in an authorized staging remediation step.
3. **[P0 — Non-Superuser `pg_authid` Password Verification Gap]:** Inside standard non-superuser `postgres` execution on Supabase, `009` enforces `PASSWORD NULL` via DDL but cannot read `pg_authid.rolpassword` (`has_table_privilege` = `false`). Independent privileged or auth-probe verification is required post-run before credential provisioning.
4. **[P1 — Post-009 Runner Cutover Prerequisites Missing]:** While `009` and `migrate.js` now support `toolforge_migrator` for post-009 tracking (`ensureMigrationsTable` `to_regclass` check + `schema_migrations` `SELECT`/`INSERT` privileges and RLS policies), no `.env` migration credential configuration for `toolforge_migrator` exists yet (by design, as `toolforge_migrator` retains `PASSWORD NULL` until post-009 credential provisioning), and future Migrations `010+` have not been authored or tested live.
5. **[P1 — Live Transactional Dry-Run Not Yet Authorized]:** Neither `009` nor `migrate.js` has been executed against an actual PostgreSQL 16/17 or Staging Supabase catalog to empirically confirm every catalog query (`Part 1`–`Part 9`) executes without catalog privilege or edge-case issues.
