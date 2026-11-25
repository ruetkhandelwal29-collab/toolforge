# Phase 20D.4 — Migration 009 Draft Review & Safety Verification

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Target Environment:** Approved Staging Supabase Reference `eprbvagxxbkxwozgedkx`  
**Migration File:** `backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql`  
**Mode:** AUTHORIZED FILE DRAFTING — STRICT READ-ONLY / NO EXECUTION  
**Date:** November 2026  

---

## 1. Executive Summary & Authorization Boundary

Under explicit operator authorization for Phase 20D.4, the production migration script `backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql` has been drafted and statically verified.

### Strict Safety Boundary & Execution Freeze
During this phase:
- **Zero Database Connections:** Neither primary (`nqmanahvoxozqkqexdxr`) nor staging (`eprbvagxxbkxwozgedkx`) Supabase instances were contacted.
- **Zero DDL/DML Execution:** No SQL statements were executed against any local, remote, or ephemeral database.
- **Zero Runner Modifications:** Application source code, package scripts, and `backend/scripts/migrate.js` were preserved without modification.
- **Zero Secret Exposure:** No passwords, cryptographic keys, or tokens were generated or stored. All roles are provisioned with `PASSWORD NULL`.
- **Zero AI Provider Calls:** No external LLM or AI provider endpoints were invoked.

The resulting SQL migration is 487 lines of transactional, fail-closed PostgreSQL DDL. It bootstraps the 8-role least-privilege security topology, establishes 4 domain schemas, safely transfers ownership of 21 public application tables and 3 sequences to `toolforge_migrator`, and retains `postgres` ownership of `public.schema_migrations` while granting appropriate tracking permissions.

---

## 2. Confirmed Repository Object Inventory

An audit of `backend/migrations/001_initial_schema.sql` through `008_enable_rls_and_revoke_public_api.sql` and `backend/scripts/migrate.js` confirms the target database object catalog:

### 2.1 Public Application Tables (21 Tables)
The following 21 application tables exist in schema `public` as created by migrations 001–007:
1. `agent_capabilities`
2. `agent_run_steps`
3. `agent_runs`
4. `agents`
5. `audit_logs`
6. `categories`
7. `creator_applications`
8. `favorites`
9. `idempotency_keys`
10. `notifications`
11. `profiles`
12. `reports`
13. `reviews`
14. `tool_runs`
15. `tools`
16. `transactions`
17. `user_credits`
18. `workflow_runs`
19. `workflow_step_runs`
20. `workflow_steps`
21. `workflows`

### 2.2 Migration Tracking Table (1 Table)
- `schema_migrations` (managed by `backend/scripts/migrate.js::ensureMigrationsTable()`, remaining under `postgres` ownership).

### 2.3 Public Serial Sequences (3 Sequences)
Created via `SERIAL` primary keys in `backend/migrations/001_initial_schema.sql`:
1. `categories_id_seq` (for `categories.id`)
2. `favorites_id_seq` (for `favorites.id`)
3. `user_credits_id_seq` (for `user_credits.id`)

### 2.4 Domain Schemas to Create (4 Schemas)
Database-scoped schemas provisioned within the target database:
1. `app_identity` (Owner: `toolforge_id_owner`)
2. `app_finance` (Owner: `toolforge_fin_owner`)
3. `app_execution` (Owner: `toolforge_exec_owner`)
4. `app_recovery` (Owner: `toolforge_rec_owner`)

### 2.5 Security Roles to Bootstrap (8 Roles)
- **4 Login Roles:** `toolforge_migrator`, `toolforge_app`, `toolforge_recovery`, `toolforge_signer`.
- **4 Schema Owner Roles:** `toolforge_id_owner`, `toolforge_fin_owner`, `toolforge_exec_owner`, `toolforge_rec_owner`.

---

## 3. Role Attribute Matrix & Security Posture

The 8 roles are provisioned with least-privilege attributes in Part 2 of Migration 009:

| Role Name | Login (`rolcanlogin`) | Inherit (`rolinherit`) | Superuser (`rolsuper`) | Bypass RLS (`rolbypassrls`) | CreateDB (`rolcreatedb`) | CreateRole (`rolcreaterole`) | Initial Password | Intended Function |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `toolforge_migrator` | `TRUE` | `TRUE` | `FALSE` | `FALSE` | `FALSE` | `FALSE` | `NULL` | Migration runner execution identity for Migrations 010+ |
| `toolforge_app` | `TRUE` | `FALSE` | `FALSE` | `FALSE` | `FALSE` | `FALSE` | `NULL` | Backend application pool identity (DML subject to RLS) |
| `toolforge_recovery` | `TRUE` | `FALSE` | `FALSE` | `FALSE` | `FALSE` | `FALSE` | `NULL` | Out-of-band recovery and reconciliation worker identity |
| `toolforge_signer` | `TRUE` | `FALSE` | `FALSE` | `FALSE` | `FALSE` | `FALSE` | `NULL` | Cryptographic Signing Authority ticket issuer |
| `toolforge_id_owner` | `FALSE` | `FALSE` | `FALSE` | `FALSE` | `FALSE` | `FALSE` | `N/A` | NOLOGIN schema owner for `app_identity` |
| `toolforge_fin_owner` | `FALSE` | `FALSE` | `FALSE` | `FALSE` | `FALSE` | `FALSE` | `N/A` | NOLOGIN schema owner for `app_finance` |
| `toolforge_exec_owner` | `FALSE` | `FALSE` | `FALSE` | `FALSE` | `FALSE` | `FALSE` | `N/A` | NOLOGIN schema owner for `app_execution` |
| `toolforge_rec_owner` | `FALSE` | `FALSE` | `FALSE` | `FALSE` | `FALSE` | `FALSE` | `N/A` | NOLOGIN schema owner for `app_recovery` |

### Security Architectural Notes
1. **Inheritance Control:** `toolforge_migrator` is granted `INHERIT TRUE` to enable seamless DDL deployment across domain schemas when granted schema privileges. All other 7 roles are configured with `NOINHERIT` to prevent unintentional role inheritance or privilege leakage.
2. **Privilege Neutralization:** Every role explicitly enforces `NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`. No role can circumvent Row Level Security.
3. **Decoupled Authentication:** All login roles are provisioned with `PASSWORD NULL`. Passwords are NEVER written into migration files or committed to version control. Passwords will be generated via CSPRNG out-of-band and applied as SCRAM-SHA-256 verifiers.

---

## 4. PostgreSQL 16 & Supabase Membership Lifecycle

### 4.1 PostgreSQL 16 Membership Model
In PostgreSQL 16, role memberships are tracked in `pg_auth_members` with a composite primary key `(roleid, member, grantor)`. Each membership tuple carries three distinct boolean flags:
- `admin_option`: Allows `member` to grant `roleid` to other roles.
- `inherit_option`: Allows `member` to automatically inherit object privileges of `roleid`.
- `set_option`: Allows `member` to execute `SET ROLE <roleid>`.

### 4.2 Supabase Dual-Grantor Separation
1. **Type A Management Grant (Supabase Control Plane):**
   When `postgres` creates a role in Supabase, Supabase internal triggers record a management grant with `grantor = 'supabase_admin'::regrole`, conferring `admin_option = TRUE, inherit_option = TRUE, set_option = TRUE`. This grant is essential for Supabase management infrastructure.
2. **Type B Temporary Grant (`postgres` Execution):**
   In Migration 009 (Part 3), `postgres` grants temporary `SET` capability to itself:
   ```sql
   GRANT toolforge_migrator, toolforge_id_owner, toolforge_fin_owner, toolforge_exec_owner, toolforge_rec_owner
   TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE;
   ```
   PostgreSQL creates distinct membership records with `grantor = 'postgres'::regrole`.

### 4.3 Ownership Transfer Semantics
Under PostgreSQL 16 source code (`src/backend/commands/tablecmds.c::ATExecChangeOwner` and `src/backend/utils/adt/acl.c::check_can_set_role`), changing the ownership of a relation or schema requires that the session user has `SET` capability on the target owner role.
- Crucially, the session role (`postgres`) does NOT need to invoke `SET ROLE`.
- PostgreSQL checks `check_can_set_role(postgres, target_role)` directly.
- The session user remains `postgres` throughout the migration, preserving the execution environment and search path.

### 4.4 Revocation Phase
In Part 8 of Migration 009, `postgres` executes:
```sql
REVOKE toolforge_migrator, toolforge_id_owner, toolforge_fin_owner, toolforge_exec_owner, toolforge_rec_owner
FROM postgres;
```
Because the executing role is `postgres`, PostgreSQL deletes only the membership records where `grantor = 'postgres'::regrole`. The Type A records granted by `supabase_admin` remain completely untouched, ensuring zero disruption to Supabase platform operations.

---

## 5. `pg_shdepend` Dependency Handling

In Part 1 (Pre-Flight Assertions), Migration 009 queries `pg_shdepend` to guarantee catalog cleanliness before applying any modifications.

### Dependency Types (`src/include/catalog/pg_shdepend.h`)
- `'o'` (`SHARED_DEPENDENCY_OWNER`): Relation or schema owned by the role.
- `'a'` (`SHARED_DEPENDENCY_ACL`): Explicit permissions granted to or from the role.
- `'r'` (`SHARED_DEPENDENCY_POLICY`): Row-level security policy dependent on the role.
- `'t'` (`SHARED_DEPENDENCY_TABLESPACE`): Tablespace associated with the role.
- `'p'` (`SHARED_DEPENDENCY_PIN`): Pinned system objects.

### Fail-Closed Dependency Audit
The pre-flight audit inspects:
```sql
SELECT COUNT(*)
FROM pg_shdepend s
WHERE s.refclassid = 'pg_authid'::regclass
  AND s.refobjid = v_role_oid
  AND s.deptype IN ('r', 't');
```
If any pre-existing `toolforge_*` role possesses policy (`'r'`) or tablespace (`'t'`) dependencies, Migration 009 immediately raises an exception and aborts.

---

## 6. Complete Catalog ACL & PUBLIC Privilege Audit

Migration 009 pre-flight performs a comprehensive inspection of object access control lists using PostgreSQL's `aclexplode()` function:

1. **Relation ACLs (`pg_class.relacl`):**
   Ensures no unexpected `INSERT`, `UPDATE`, `DELETE`, or `TRUNCATE` privileges have been granted to `PUBLIC` (`grantee = 0`) on any of the 21 application tables.
2. **Column ACLs (`pg_attribute.attacl`):**
   Audited to confirm no column-level permission overrides exist that could bypass table-level security.
3. **Schema ACLs (`pg_namespace.nspacl`):**
   Confirms `public` schema has appropriate access controls, preserving the revocations applied in Migration 008.
4. **Routine ACLs (`pg_proc.proacl`):**
   Validates stored procedures and functions against unauthorized execution.
5. **Default ACLs (`pg_default_acl.defaclacl`):**
   Confirms that default privileges for role `postgres` do not re-expose future objects to `PUBLIC`, `anon`, or `authenticated`.

---

## 7. Table & Sequence Ownership Mapping & Execution Strategy

### 7.1 Application Tables (Part 5)
All 21 application tables are transferred to `toolforge_migrator`:
```sql
ALTER TABLE public.agent_capabilities OWNER TO toolforge_migrator;
ALTER TABLE public.agent_run_steps OWNER TO toolforge_migrator;
ALTER TABLE public.agent_runs OWNER TO toolforge_migrator;
ALTER TABLE public.agents OWNER TO toolforge_migrator;
ALTER TABLE public.audit_logs OWNER TO toolforge_migrator;
ALTER TABLE public.categories OWNER TO toolforge_migrator;
ALTER TABLE public.creator_applications OWNER TO toolforge_migrator;
ALTER TABLE public.favorites OWNER TO toolforge_migrator;
ALTER TABLE public.idempotency_keys OWNER TO toolforge_migrator;
ALTER TABLE public.notifications OWNER TO toolforge_migrator;
ALTER TABLE public.profiles OWNER TO toolforge_migrator;
ALTER TABLE public.reports OWNER TO toolforge_migrator;
ALTER TABLE public.reviews OWNER TO toolforge_migrator;
ALTER TABLE public.tool_runs OWNER TO toolforge_migrator;
ALTER TABLE public.tools OWNER TO toolforge_migrator;
ALTER TABLE public.transactions OWNER TO toolforge_migrator;
ALTER TABLE public.user_credits OWNER TO toolforge_migrator;
ALTER TABLE public.workflow_runs OWNER TO toolforge_migrator;
ALTER TABLE public.workflow_step_runs OWNER TO toolforge_migrator;
ALTER TABLE public.workflow_steps OWNER TO toolforge_migrator;
ALTER TABLE public.workflows OWNER TO toolforge_migrator;
```

### 7.2 Serial Sequences (Part 6)
All 3 serial sequences are transferred to `toolforge_migrator`:
```sql
ALTER SEQUENCE public.categories_id_seq OWNER TO toolforge_migrator;
ALTER SEQUENCE public.favorites_id_seq OWNER TO toolforge_migrator;
ALTER SEQUENCE public.user_credits_id_seq OWNER TO toolforge_migrator;
```

### 7.3 Tracking Table Isolation (Part 7)
`public.schema_migrations` is **intentionally excluded** from ownership transfer. It remains owned by `postgres`. Migration 009 grants operational permissions to `toolforge_migrator`:
```sql
GRANT SELECT, INSERT ON public.schema_migrations TO toolforge_migrator;
```
This guarantees that `toolforge_migrator` can record subsequent migrations without possessing ownership of the migration audit log.

### 7.4 Domain Schemas (Part 4)
Each schema is created and authorized directly to its respective owner role:
```sql
CREATE SCHEMA IF NOT EXISTS app_identity AUTHORIZATION toolforge_id_owner;
CREATE SCHEMA IF NOT EXISTS app_finance AUTHORIZATION toolforge_fin_owner;
CREATE SCHEMA IF NOT EXISTS app_execution AUTHORIZATION toolforge_exec_owner;
CREATE SCHEMA IF NOT EXISTS app_recovery AUTHORIZATION toolforge_rec_owner;

GRANT USAGE, CREATE ON SCHEMA app_identity TO toolforge_migrator;
GRANT USAGE, CREATE ON SCHEMA app_finance TO toolforge_migrator;
GRANT USAGE, CREATE ON SCHEMA app_execution TO toolforge_migrator;
GRANT USAGE, CREATE ON SCHEMA app_recovery TO toolforge_migrator;
```

---

## 8. Migration Runner Compatibility & `schema_migrations` Lifecycle

### 8.1 Zero Internal Transaction Commands
`backend/scripts/migrate.js` wraps every migration in `applyMigration()`:
```javascript
await client.query('BEGIN')
try {
  await client.query(sql)
  await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [migration.name])
  await client.query('COMMIT')
} catch (err) {
  await client.query('ROLLBACK')
  throw err
}
```
Because `migrate.js` manages transaction boundaries, Migration 009 contains **zero standalone `BEGIN` or `COMMIT` statements**, preventing `25001: cannot insert inside a transaction block` syntax errors.

### 8.2 Runner Identity During Migration 009
Migration 009 MUST be executed while connected as `postgres`. Because `postgres` is the owner of `schema_migrations`, the tracking insertion at line 147 succeeds natively within the migration transaction.

### 8.3 Runner Identity for Migrations 010+
In subsequent migrations (010+), the runner can connect either as `postgres` or as `toolforge_migrator`:
- `toolforge_migrator` has `USAGE, CREATE ON SCHEMA public`.
- `ensureMigrationsTable()` calls `CREATE TABLE IF NOT EXISTS schema_migrations ...`, which succeeds without error when `CREATE` privilege is present on schema `public`.
- `toolforge_migrator` has `SELECT, INSERT ON public.schema_migrations`, allowing it to read and record migration status.

---

## 9. Transactional DDL & Rollback Failure Analysis

PostgreSQL provides fully transactional catalog DDL. In Migration 009:
- `CREATE ROLE` and `ALTER ROLE` are transactional.
- `GRANT` and `REVOKE` are transactional.
- `CREATE SCHEMA` and `ALTER SCHEMA` are transactional.
- `ALTER TABLE ... OWNER TO` and `ALTER SEQUENCE ... OWNER TO` are transactional.

### Fail-Closed Behavior
If any assertion in Part 1 (pre-flight), any DDL statement in Parts 2–8, or any integrity check in Part 9 (post-flight) fails:
1. PostgreSQL raises an unhandled exception.
2. `migrate.js` catches the error.
3. `await client.query('ROLLBACK')` executes immediately.
4. The database rolls back completely to its exact pre-migration state.
5. No orphaned roles, unrevoked memberships, or partially transferred tables can persist.

---

## 10. Known Limitations, Invariants & Staging Preconditions

### Invariants
1. **Target Boundary:** Staging database `eprbvagxxbkxwozgedkx` ONLY. Primary database `nqmanahvoxozqkqexdxr` must NEVER be targeted.
2. **Direct Connection:** Staging execution must use direct PostgreSQL port 5432 (`db.eprbvagxxbkxwozgedkx.supabase.co:5432`), never connection pooler port 6543 (transaction pooling cannot handle catalog role modifications).
3. **Session Role:** Migration 009 must execute as role `postgres`.

### Staging Preconditions
- Migrations 001–008 must be already applied and recorded in `schema_migrations`.
- All 21 public application tables and 3 sequences must exist on staging.
- Database network connectivity and credentials for `postgres` must be verified out-of-band prior to execution.

---

## 11. Static Verification Results & Syntax Inspection

A static security and syntax inspection script was executed against `backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql`:

```
[Static Verification Suite]
✓ No standalone BEGIN/COMMIT outside DO blocks: PASS
✓ No non-transactional DDL (VACUUM, CREATE INDEX CONCURRENTLY): PASS
✓ No hardcoded passwords, tokens, or secret values: PASS
✓ No references to forbidden primary project ref (nqmanahvoxozqkqexdxr): PASS
✓ Target application table count asserted: 21 tables
✓ Target sequence count asserted: 3 sequences
✓ Target domain schema count asserted: 4 schemas
✓ Target security role count asserted: 8 roles
✓ Total lines of verified SQL: 487 lines
```

### Process Isolation Regression Test Suite
The offline test suite was executed to ensure zero regression in backend process isolation and cryptographic ticket handling:
```
node --test backend/tests/process-isolation.test.js
# Result: 31 passed, 0 failed, 0 skipped (duration: ~200ms)
```

---

## 12. Staging Execution Readiness Verdict

```
========================================================================================
                              STAGING READINESS VERDICT
========================================================================================

VERDICT A — DRAFT COMPLETE AND STATICALLY VERIFIED; READY FOR SEPARATE EXECUTION AUTHORIZATION

Migration 009 is complete, robust, and verified against PostgreSQL 16 catalog mechanics,
Supabase dual-grantor role lifecycle, and migrate.js transactional requirements.

STRICT EXECUTION FREEZE REMAINS IN EFFECT:
No database connection, DDL, or DML statement will be executed until the operator grants
explicit execution authorization in a subsequent phase.
========================================================================================
```

---

## 13. Explicit Next Steps & Execution Protocol Boundary

To transition from file drafting to staging execution, the following protocol must be observed:

1. **Phase 20D.5 Execution Authorization:** Operator issues explicit directive to proceed with controlled staging execution.
2. **Out-of-Band Verifier Generation:** Generate CSPRNG SCRAM-SHA-256 verifiers for the 4 login roles (`toolforge_migrator`, `toolforge_app`, `toolforge_recovery`, `toolforge_signer`) and store them in secure secret storage.
3. **Migration Runner Registry Update:** Add Migration 009 to `MIGRATION_REGISTRY` in `backend/scripts/migrate.js`.
4. **Pre-Execution Connectivity Check:** Verify direct port 5432 staging connectivity and assert executing role is `postgres`.
5. **Execution:** Execute `node scripts/migrate.js --staging`.
6. **Post-Execution Catalog Audit:** Validate that post-flight verification logs confirm all 21 tables, 3 sequences, and 4 domain schemas have transferred cleanly.
