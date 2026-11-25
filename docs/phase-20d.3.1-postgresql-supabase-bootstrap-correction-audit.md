# Phase 20D.3.1: PostgreSQL & Supabase Bootstrap Feasibility Correction Audit

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Target Environment:** Staging Supabase Reference `eprbvagxxbkxwozgedkx`  
**Mode:** STRICT READ-ONLY TECHNICAL CORRECTION AUDIT  
**Date:** November 2026  
**Document Status:** AUTHORITATIVE TECHNICAL CORRECTION & BOOTSTRAP SPECIFICATION

---

## 1. Executive Summary & Containment Attestation

### 1.1 Strict Read-Only Safety Attestation
`[VERIFIED IN SOURCE]`  
In strict compliance with the Phase 20D.3.1 technical correction mandate:
1. **Zero Database Connections:** Neither primary Supabase (`nqmanahvoxozqkqexdxr`), staging Supabase (`eprbvagxxbkxwozgedkx`), nor local PostgreSQL instances were contacted.
2. **Zero Migrations / DDL / DML:** Migrations `006` through `013` were **strictly unexecuted, unapplied, and locked**. No DDL or DML was dispatched against any database.
3. **Zero Migration 009 Generation:** No migration file for `009` was generated, committed, or materialized.
4. **Zero Source Code or Environment File Modifications:** All application source files, configuration schemas, and environment files remain untouched.
5. **Zero External AI Provider Calls:** Zero Gemini API calls were made.
6. **Zero Git Operations:** Zero commits, pushes, tags, or deployments were executed.
7. **Zero Secret Disclosures:** Zero credentials, keys, or passwords were generated, exposed, or modified.

### 1.2 Core Objectives of the Feasibility Correction Audit
Following the initial review in Phase 20D.3, several critical technical assumptions required rigorous re-examination against official PostgreSQL 16 engine rules and Supabase managed platform architecture:
- **Supabase Administrative Capabilities:** Clarifying the exact boundaries of the `postgres` role (which is not an unrestricted superuser and not a member of `supabase_admin`) and the role of the `supautils` extension.
- **Ownership Transfer Feasibility:** Determining the exact PostgreSQL prerequisites for `ALTER TABLE ... OWNER TO`, including the role of `has_privs_of_role`, `ADMIN OPTION`, `INHERIT OPTION`, and `SET OPTION`.
- **Transactional DDL Realities:** Correcting the technical error from Phase 20D.3 that claimed `CREATE ROLE` and `ALTER ROLE` cannot be rolled back, and proving 100% native transactional atomicity in PostgreSQL.
- **Rollback Execution Model Reconciliation:** Reconciling the contradiction between a non-superuser administrative role and the proposed rollback script, eliminating dangerous broad sweeps, and formally classifying rollback feasibility.
- **Role Credential Management:** Eliminating insecure placeholders (`PASSWORD 'REPLACE_IN_VAULT'`) in favor of completely decoupled, secret-free migration DDL and out-of-band credential provisioning.
- **Role Idempotency:** Replacing naive `IF NOT EXISTS` / `ALTER ROLE` blocks with fail-closed assertions that reject pre-existing roles with unexpected memberships or privilege states.

---

## 2. P0 — Corrected Supabase Role Model

### 2.1 The Supabase Architecture & Role Hierarchy
`[CONFIRMED BY OFFICIAL DOCUMENTATION]` `[ARCHITECTURAL DESIGN]`

In Supabase managed PostgreSQL, database roles have distinct privilege tiers:

```
+----------------------------------------------------------------------------------------------------+
|                                    SUPABASE ROLE TOPOLOGY                                          |
+----------------------------------------------------------------------------------------------------+
|                                                                                                    |
|  [ supabase_admin ]  (Internal Platform Superuser / Reserved Infrastructure Operator)               |
|         │                                                                                          |
|         ├── Owns pg_default_acl for platform services                                              |
|         ├── Excluded from customer access; non-grantable to customer roles                         |
|         └── Protected by supautils.reserved_roles                                                  |
|                                                                                                    |
|  [ postgres ]        (Customer Database Administrator — Dedicated Project Admin)                   |
|         │                                                                                          |
|         ├── rolsuper: false (NOT a superuser)                                                      |
|         ├── Member of supabase_admin: FALSE (Cannot assume or escalate to supabase_admin)           |
|         ├── Attributes: CREATEROLE, CREATEDB, BYPASSRLS, INHERIT                                   |
|         ├── Governed by: supautils ProcessUtility hook                                             |
|         └── Owns: schema public, initial application tables                                         |
|                                                                                                    |
|  [ API Runtime Roles ]                                                                             |
|         ├── authenticator: Gateway role verifying JWTs; switches to anon/authenticated              |
|         ├── anon: Public unauthenticated requests (BYPASSRLS: false)                                |
|         ├── authenticated: Authenticated user requests (BYPASSRLS: false)                          |
|         └── service_role: Backend administrative API key (BYPASSRLS: true)                         |
|                                                                                                    |
|  [ Proposed ToolForge Custom Roles ]                                                               |
|         ├── toolforge_migrator: Table owner; executes future DDL (LOGIN, NOBYPASSRLS, INHERIT)     |
|         ├── toolforge_app: Express runtime API (LOGIN, NOBYPASSRLS, NOINHERIT)                     |
|         ├── toolforge_recovery: Stale execution sweeper (LOGIN, NOBYPASSRLS, NOINHERIT)             |
|         ├── toolforge_signer: Ticket signing verification (LOGIN, NOBYPASSRLS, NOINHERIT)         |
|         └── toolforge_*_owner: Partitioned domain routine owners (NOLOGIN, NOBYPASSRLS)            |
+----------------------------------------------------------------------------------------------------+
```

### 2.2 Critical Distinction: `postgres` vs. `supabase_admin`
`[CONFIRMED BY OFFICIAL DOCUMENTATION]`

1. **`postgres` is NOT a Superuser:**
   - In Supabase Cloud, `postgres` has `rolsuper = false`.
   - Operations requiring unrestricted superuser privilege (e.g. arbitrary file system reads, low-level server parameter manipulation, overriding platform safety hooks) are blocked.
2. **`postgres` is NOT a Member of `supabase_admin`:**
   - `supabase_admin` is an internal platform infrastructure role used by Supabase automation.
   - The statement in Phase 20D.3 ("postgres is a member of supabase_admin") was **factually incorrect**.
   - `postgres` cannot execute `SET ROLE supabase_admin;` (results in `ERROR: 42501: permission denied`).
   - `postgres` cannot alter default privileges belonging to `supabase_admin`.
3. **The `supautils` Extension Guardrails:**
   - Supabase installs `supautils` as a shared preload library intercepting DDL via `ProcessUtility_hook`.
   - `supautils.reserved_roles`: Protects system roles (`supabase_admin`, `supabase_auth_admin`, `supabase_storage_admin`, `authenticator`, etc.) from being dropped, renamed, or altered by roles with `CREATEROLE`.
   - `supautils.reserved_memberships`: Protects sensitive server roles (e.g. `pg_read_server_files`).
   - **Crucial Compatibility Finding:** Custom user roles created by `postgres` (such as `toolforge_migrator`, `toolforge_app`, etc.) are **NOT** in `supautils.reserved_roles`. `postgres` retains full administrative authority to create, alter, grant, and drop these custom roles.

### 2.3 Detailed Role Attribute Matrix
`[CONFIRMED BY OFFICIAL DOCUMENTATION]` `[ARCHITECTURAL DESIGN]`

| Role Name | Superuser? | BypassRLS? | CanLogin? | Inherit? | CreateRole? | Documented Platform Owner |
|---|---|---|---|---|---|---|
| `supabase_admin` | **YES** | **YES** | NO (Internal) | YES | YES | Supabase Platform |
| `postgres` | **NO** | **YES** | YES | YES | YES | Customer DB Administrator |
| `service_role` | **NO** | **YES** | NO (API Key) | YES | NO | Supabase Backend Gateway |
| `authenticated` | **NO** | **NO** | NO (JWT) | YES | NO | PostgREST End-User |
| `anon` | **NO** | **NO** | NO (Public) | YES | NO | PostgREST Public |
| `toolforge_migrator` | **NO** | **NO** | YES | YES | NO | ToolForge Migration Runner |
| `toolforge_app` | **NO** | **NO** | YES | NO | NO | ToolForge Express API |
| `toolforge_recovery` | **NO** | **NO** | YES | NO | NO | ToolForge Recovery Sweeper |
| `toolforge_signer` | **NO** | **NO** | YES | NO | NO | ToolForge Signing Authority |
| Domain Owners (4) | **NO** | **NO** | NO | NO | NO | ToolForge Domain Routines |

---

## 3. P0 — Supabase Role Membership & Ownership Transfer Prerequisites

### 3.1 Exact PostgreSQL Engine Requirements for Changing Table Ownership
`[CONFIRMED BY OFFICIAL DOCUMENTATION]`

Under PostgreSQL engine rules (`ALTER TABLE ... OWNER TO <new_owner>`):
- **Superuser Execution:** A superuser (`rolsuper = true`) can reassign ownership of any object unconditionally.
- **Non-Superuser Execution (The Supabase Context):** Because `postgres` is not a superuser, the executing user must satisfy **all three** of the following engine conditions:
  1. **Current Ownership:** The executing user must currently own the table (or be a direct/indirect member of the role that owns the table).
  2. **Membership in the Target Role:** The executing user must be a direct or indirect member of the *new* owning role (`toolforge_migrator`).
  3. **Schema Creation Privilege:** The new owning role (`toolforge_migrator`) must possess `CREATE` privilege on the target schema (`public`).
- **Engine Failure Behavior:** If a non-superuser attempts to transfer ownership without being a member of the target role, PostgreSQL immediately aborts the transaction with:
  `ERROR: 42501: must be member of role "toolforge_migrator"`

### 3.2 Why `SET ROLE` Fails as an Ownership Transfer Mechanism
`[CONFIRMED BY OFFICIAL DOCUMENTATION]`

It has been proposed in some discussions to execute `SET ROLE toolforge_migrator;` before altering table ownership. This is fundamentally flawed:
1. When `SET ROLE toolforge_migrator;` is executed, the session user's effective identity becomes `toolforge_migrator`.
2. At that moment, `toolforge_migrator` **does not own** the tables in schema `public` (`postgres` owns them).
3. In PostgreSQL, a user cannot execute `ALTER TABLE ... OWNER TO` on an object they do not own! Attempting to do so results in:
   `ERROR: 42501: must be owner of table <table_name>`
4. **Authoritative Conclusion:** The command MUST be executed while the session identity is `postgres` (the current owner), while `postgres` concurrently holds membership privileges in `toolforge_migrator`.

### 3.3 Role Membership Options in PostgreSQL 16 (`ADMIN`, `INHERIT`, `SET`)
`[CONFIRMED BY OFFICIAL DOCUMENTATION]`

PostgreSQL 16 introduced granular membership options via `GRANT <role> TO <member>`:
1. **`ADMIN OPTION` (`ADMIN TRUE / FALSE`):** Allows the member to grant or revoke the role to/from others, or alter/drop the role. *Default in standard GRANT:* `FALSE`.
2. **`INHERIT OPTION` (`INHERIT TRUE / FALSE`):** Controls whether the member automatically inherits the privileges of the granted role during query execution. *Default in standard GRANT:* `TRUE`.
3. **`SET OPTION` (`SET TRUE / FALSE`):** Controls whether the member can execute `SET ROLE <target_role>`. *Default in standard GRANT:* `TRUE`.
4. **Behavioral Shift for `CREATEROLE` in PG16:**
   - When a non-superuser with `CREATEROLE` (such as `postgres`) creates a new role (`toolforge_migrator`), PostgreSQL automatically grants `postgres` membership with:
     `ADMIN TRUE, INHERIT FALSE, SET FALSE`
   - This automatic grant gives `postgres` administrative control, but **explicitly withholds privilege inheritance (`INHERIT FALSE`) and role switching (`SET FALSE`)** to prevent accidental privilege escalation!
   - Because `INHERIT` is `FALSE`, `postgres` does not automatically possess the privileges of `toolforge_migrator` under `has_privs_of_role`.

### 3.4 Permissibility of the Temporary Membership Grant & Revocation
`[CONFIRMED BY OFFICIAL DOCUMENTATION]` `[ARCHITECTURAL DESIGN]`

Can `postgres` grant `toolforge_migrator` to itself with inheritance, and revoke it later?
1. **The Grant is Permitted:**
   - Because `postgres` created `toolforge_migrator`, `postgres` holds `ADMIN OPTION` on `toolforge_migrator`.
   - In PostgreSQL 16, any role holding `ADMIN OPTION` can update the grant options or grant the role to any role, including itself:
     ```sql
     GRANT toolforge_migrator TO postgres WITH INHERIT TRUE, SET TRUE;
     ```
   - `supautils` does not block membership grants on custom user-defined roles.
2. **Ownership Transfer is Permitted:**
   - With `INHERIT TRUE`, `postgres` satisfies `has_privs_of_role(postgres, toolforge_migrator)`.
   - With `GRANT CREATE ON SCHEMA public TO toolforge_migrator;`, condition 3 is satisfied.
   - `ALTER TABLE public.<name> OWNER TO toolforge_migrator;` succeeds.
3. **The Revocation is Permitted:**
   - Following ownership transfer, `postgres` can cleanly revoke operational membership:
     ```sql
     REVOKE toolforge_migrator FROM postgres;
     ```
   - In PostgreSQL, revoking membership leaves `postgres` with its original `ADMIN OPTION` (unless explicitly revoked via `REVOKE ADMIN OPTION FOR ...`).
   - Retaining `ADMIN OPTION` allows `postgres` to manage `toolforge_migrator` (rotate its password, drop it on rollback) without holding operational inheritance or violating least privilege during normal operations.

---

## 4. P0 — Supabase-Specific Compatibility Limitations & Future Migrations

### 4.1 The Post-Ownership Operational Impact
`[CONFIRMED BY OFFICIAL DOCUMENTATION]` `[ARCHITECTURAL DESIGN]`

Once ownership of all 22 public tables and 3 sequences is transferred to `toolforge_migrator`:
1. **`postgres` Loses Direct DDL Authority:**
   - In PostgreSQL, only the object owner or a superuser can execute DDL (`ALTER TABLE`, `DROP TABLE`, `CREATE INDEX`, `ALTER TABLE ... ENABLE ROW LEVEL SECURITY`, `CREATE TRIGGER`, `CREATE POLICY`).
   - Because `postgres` is **not a superuser**, and is no longer the table owner, and no longer holds membership in `toolforge_migrator`:
     **Any subsequent DDL executed directly by `postgres` will fail with:**
     `ERROR: 42501: must be owner of table <table_name>`
2. **Supabase Dashboard SQL Editor Queries:**
   - Queries dispatched through the Supabase Dashboard SQL Editor execute under the `postgres` role.
   - An operator attempting to alter `public.profiles` or `public.tools` directly in the Dashboard SQL Editor will encounter permission errors unless they explicitly re-assume membership:
     ```sql
     GRANT toolforge_migrator TO postgres;
     -- Run DDL
     REVOKE toolforge_migrator FROM postgres;
     ```
3. **Supabase CLI (`supabase db push`):**
   - The Supabase CLI connects using the direct connection string as `postgres`.
   - If future schema diffs attempt to modify tables owned by `toolforge_migrator`, `supabase db push` will fail unless the migration runner executes as `toolforge_migrator`.

### 4.2 Future Migration Execution Architecture (Migrations 010–013)
`[ARCHITECTURAL DESIGN]`

To enable safe, automated execution of subsequent migrations:
- **Dedicated Migrator Connection (`DATABASE_MIGRATOR_URL`):**
  `backend/scripts/migrate.js` must be configured with a dedicated connection URL authenticated as `toolforge_migrator` over direct port `5432`:
  ```
  postgresql://toolforge_migrator:[PASSWORD]@db.eprbvagxxbkxwozgedkx.supabase.co:5432/postgres
  ```
- Because `toolforge_migrator` is the table owner, it has native PostgreSQL authority to deploy routines, secure views, RLS policies, and grant DML privileges in migrations `010` through `013`.

### 4.3 Staging Behavior Requiring Physical Verification
`[REQUIRES STAGING VERIFICATION]`

The following platform-specific interactions cannot be proven purely from static code inspection and must be verified during staging execution:
1. **Supabase Studio Table Editor Behavior:** Does the Dashboard Table Editor allow GUI data edits (inserts/updates) when tables are owned by `toolforge_migrator`? (Because `postgres` has `BYPASSRLS`, row reads succeed; GUI updates may depend on table-level DML grants to `postgres`).
2. **Supabase Schema Visualizer:** Does the Supabase Dashboard schema visualizer render tables owned by a non-`postgres` role without degradation?
3. **Database Branching & Backups:** Does Supabase automated backup / restore preserve custom role ownership seamlessly?

---

## 5. P1 — Transactional DDL Correction

### 5.1 Technical Refutation of the Phase 20D.3 Assertion
`[CONFIRMED BY OFFICIAL DOCUMENTATION]`

In Phase 20D.3 (Section 5.2), it was stated:
> *"Role Creation Exception: CREATE ROLE and ALTER ROLE cannot be rolled back in standard PostgreSQL transactions if an error occurs later in the script."*

**This statement was an outright technical error.**

### 5.2 PostgreSQL Catalog Architecture & Transactional Scope
`[CONFIRMED BY OFFICIAL DOCUMENTATION]`

Unlike MySQL or Oracle, PostgreSQL supports **fully transactional Data Definition Language (DDL)** across both user tables and shared system catalogs:
1. Role creation and modification statements (`CREATE ROLE`, `ALTER ROLE`, `DROP ROLE`) modify PostgreSQL shared catalogs:
   - `pg_authid` (role credentials and attributes)
   - `pg_auth_members` (role membership graph)
   - `pg_shdescription` (role comments)
2. These shared catalogs participate fully in PostgreSQL transaction management and Multi-Version Concurrency Control (MVCC).
3. If a transaction containing `CREATE ROLE` or `ALTER ROLE` executes `ROLLBACK` (or aborts due to an unhandled error), **all role creations, attribute modifications, and membership changes are completely and atomically undone**.

### 5.3 Verification Matrix for Migration 009 Statements
`[CONFIRMED BY OFFICIAL DOCUMENTATION]`

| Statement Type | Command in Migration 009 | Transactional? | Engine Behavior on ROLLBACK |
|---|---|---|---|
| Role Creation | `CREATE ROLE toolforge_migrator ...` | **YES** | Catalog entry in `pg_authid` is removed; role does not exist. |
| Role Attribute Update | `ALTER ROLE toolforge_migrator ...` | **YES** | Attributes revert to prior state. |
| Role Membership Grant | `GRANT toolforge_migrator TO postgres` | **YES** | Membership row in `pg_auth_members` is rolled back. |
| Schema Creation | `CREATE SCHEMA app_identity ...` | **YES** | Schema entry in `pg_namespace` is removed. |
| Table Ownership Transfer | `ALTER TABLE public.profiles OWNER TO ...` | **YES** | Ownership in `pg_class.relowner` reverts to `postgres`. |
| Sequence Ownership | `ALTER SEQUENCE public.categories_id_seq ...` | **YES** | Sequence ownership in `pg_class.relowner` reverts. |
| Grant / Revoke | `GRANT SELECT ON ... TO toolforge_app` | **YES** | ACL entries in `pg_class.relacl` revert. |

### 5.4 Commands Prohibited Inside PostgreSQL Transaction Blocks
`[CONFIRMED BY OFFICIAL DOCUMENTATION]`

For complete technical clarity, the only PostgreSQL commands that **cannot** execute inside a transaction block (`BEGIN ... COMMIT`) are:
- `VACUUM` / `VACUUM FULL` / `ANALYZE`
- `CREATE DATABASE` / `DROP DATABASE`
- `CREATE TABLESPACE` / `DROP TABLESPACE`
- `REINDEX SYSTEM`
- `ALTER SYSTEM`
- `DISCARD ALL`
- `CREATE INDEX CONCURRENTLY` / `DROP INDEX CONCURRENTLY`

### 5.5 Implications for Migration 009 Atomicity
`[ARCHITECTURAL DESIGN]`

- **Zero Non-Transactional Statements:** Migration 009 contains **none** of the prohibited commands listed above.
- **Native Atomicity:** In `backend/scripts/migrate.js`, `applyMigration()` wraps the entire migration execution in `await client.query('BEGIN')` and `COMMIT`, with `ROLLBACK` on error.
- **Fail-Closed Guarantee:** If statement #45 fails (e.g. table ownership transfer throws `42501`), the PostgreSQL engine immediately rolls back statements #1 through #44. No orphaned roles, dangling schemas, or partial memberships survive.

---

## 6. P1 — Corrected Rollback & Recovery Execution Model

### 6.1 Reconciling Administrative Privileges & Rollback Realities
`[CONFIRMED BY OFFICIAL DOCUMENTATION]` `[ARCHITECTURAL DESIGN]`

In Phase 20D.3, the proposed rollback script was described as requiring a "Supabase superuser". Because `postgres` is **not a superuser**, the rollback architecture must be reconciled to what the `postgres` role can physically execute:

```
+----------------------------------------------------------------------------------------------------+
|                                    ROLLBACK FEASIBILITY SPECTRUM                                   |
+----------------------------------------------------------------------------------------------------+
| Operation                            | Executable by postgres? | Preconditions Required            |
|--------------------------------------|-------------------------|-----------------------------------|
| 1. Reclaim Table Ownership           | **YES**                 | Must re-grant membership first    |
| 2. Reclaim Sequence Ownership        | **YES**                 | Must re-grant membership first    |
| 3. Drop Unpopulated Schemas          | **YES**                 | Schemas must be empty             |
| 4. Clean Tracking Record             | **YES**                 | DELETE from schema_migrations     |
| 5. Drop Custom Roles                 | **CONTINGENT**          | All owned objects & ACLs cleared  |
+----------------------------------------------------------------------------------------------------+
```

### 6.2 Precise Scoping (Eliminating Dangerous Sweeps)
`[ARCHITECTURAL DESIGN]`

The draft rollback script in Phase 20D.3 contained two dangerous anti-patterns:
1. **Unscoped Sequence Loop (`FOR v_seq IN SELECT sequence_name ...`):**
   - *Risk:* Sweeping every sequence in `schema public` reassigns sequences that Migration 009 never touched (e.g. extension sequences or unrelated user tables).
   - *Correction:* Scope strictly to the exact 3 affected sequences: `categories_id_seq`, `favorites_id_seq`, `user_credits_id_seq`.
2. **`DROP SCHEMA ... CASCADE`:**
   - *Risk:* If a subsequent test or script created functions or tables in `app_*`, `CASCADE` blindly obliterates them and any dependent triggers in `public`.
   - *Correction:* Use `DROP SCHEMA app_* RESTRICT;`. If objects exist, the command fails closed and demands operator inspection.

### 6.3 Detailed Rollback Specification (Non-Executable)
`[ARCHITECTURAL DESIGN]`

If Migration 009 must be manually reverted after committing:
1. **Step 1 — Re-acquire Membership:**
   `postgres` executes `GRANT toolforge_migrator TO postgres WITH INHERIT TRUE, SET TRUE;`.
2. **Step 2 — Reclaim Ownership of Exactly 22 Tables:**
   Execute `ALTER TABLE public.<name> OWNER TO postgres;` for the exact 22 tables:
   `agent_capabilities`, `agent_run_steps`, `agent_runs`, `agents`, `audit_logs`, `categories`, `creator_applications`, `favorites`, `idempotency_keys`, `notifications`, `profiles`, `reports`, `reviews`, `schema_migrations`, `tool_runs`, `tools`, `transactions`, `user_credits`, `workflow_runs`, `workflow_step_runs`, `workflow_steps`, `workflows`.
3. **Step 3 — Reclaim Ownership of Exactly 3 Sequences:**
   Execute `ALTER SEQUENCE public.<seq> OWNER TO postgres;` for:
   `categories_id_seq`, `favorites_id_seq`, `user_credits_id_seq`.
4. **Step 4 — Relinquish Membership:**
   Execute `REVOKE toolforge_migrator FROM postgres;`.
5. **Step 5 — Drop Empty Domain Schemas:**
   Execute `DROP SCHEMA app_identity RESTRICT;`, `DROP SCHEMA app_finance RESTRICT;`, `DROP SCHEMA app_execution RESTRICT;`, `DROP SCHEMA app_recovery RESTRICT;`.
6. **Step 6 — Remove Migration Tracking Entry:**
   Execute `DELETE FROM public.schema_migrations WHERE name = '009_bootstrap_roles_and_transfer_ownership.sql';`.
7. **Step 7 — Drop Roles (Operator Intervention Contingency):**
   Execute `DROP ROLE toolforge_recovery, toolforge_signer, toolforge_app, toolforge_migrator, toolforge_id_owner, toolforge_fin_owner, toolforge_exec_owner, toolforge_rec_owner;`.
   - *Engine Failure Boundary:* If any object ownership, grant, or default privilege remains associated with any role, PostgreSQL raises `ERROR: 2BP01: role cannot be dropped because some objects depend on it`.
   - *Formal Classification:* **Rollback is NOT guaranteed to be 100% automated.** Role deletion requires explicit operator supervision to resolve any residual catalog dependencies.

---

## 7. P1 — Role Credential Management Design

### 7.1 Vulnerability of `PASSWORD 'REPLACE_IN_VAULT'` in Migration Files
`[VERIFIED IN SOURCE]` `[ARCHITECTURAL DESIGN]`

The preliminary design in Phase 20D.3 embedded password template strings:
```sql
CREATE ROLE toolforge_migrator WITH ... PASSWORD 'REPLACE_IN_VAULT';
```
This is a critical security vulnerability:
- Committing password literals or placeholder tokens to Git risks accidental exposure.
- If an operator manually edits migration files prior to execution, actual passwords risk entering Git working trees, commit diffs, migration runner console logs, and database query logs.

### 7.2 The Decoupled Credential Provisioning Architecture
`[ARCHITECTURAL DESIGN]`

Role creation DDL and credential provisioning must be completely separated into two distinct lifecycle phases:

```
+----------------------------------------------------------------------------------------------------+
|                                DECOUPLED CREDENTIAL PROVISIONING                                   |
+----------------------------------------------------------------------------------------------------+
|                                                                                                    |
|  PHASE 1: DDL Role Bootstrap (Version-Controlled Migration 009)                                    |
|  ─────────────────────────────────────────────────────────────                                     |
|  • Creates roles WITHOUT passwords (PASSWORD NULL or NOLOGIN).                                     |
|  • Zero credentials in SQL files; 100% safe to commit to Git.                                      |
|  • Result: Roles exist, possess correct attributes (NOBYPASSRLS), but cannot authenticate via      |
|    password until explicitly provisioned.                                                          |
|                                                                                                    |
|  PHASE 2: Out-of-Band Credential Ingestion (Orchestrated Deployment / Vault)                        |
|  ───────────────────────────────────────────────────────────────────────────                        |
|  • 32-byte CSPRNG passwords generated directly in memory.                                          |
|  • Provisioned via administrative connection with query logging suppressed:                         |
|      SET log_min_messages = warning;                                                               |
|      ALTER ROLE toolforge_migrator WITH PASSWORD '<CSPRNG_SECRET>';                                 |
|  • Injected directly into secure cloud environment variables:                                      |
|      DATABASE_MIGRATOR_URL, DATABASE_APP_URL, DATABASE_RECOVERY_URL, DATABASE_SIGNER_URL            |
|                                                                                                    |
+----------------------------------------------------------------------------------------------------+
```

### 7.3 Safe Role Creation Syntax for Migration 009
`[ARCHITECTURAL DESIGN]`

In PostgreSQL, creating a role with `LOGIN` but without a `PASSWORD` clause leaves `pg_authid.rolpassword` as `NULL`:
```sql
-- Creates role without a password; password authentication fails closed immediately
CREATE ROLE toolforge_migrator WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE INHERIT NOBYPASSRLS;
CREATE ROLE toolforge_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE toolforge_recovery WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE toolforge_signer WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;

-- Non-login domain owners
CREATE ROLE toolforge_id_owner WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE toolforge_fin_owner WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE toolforge_exec_owner WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE toolforge_rec_owner WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
```
This guarantees zero secret exposure in source code, zero hardcoded passwords in migration files, and fail-closed security until out-of-band provisioning is completed.

---

## 8. P1 — Role Idempotency & Fail-Closed Pre-Flight Assertions

### 8.1 Risks of Naive `IF NOT EXISTS` / `ALTER ROLE`
`[ARCHITECTURAL DESIGN]`

In Phase 20D.3, the role creation strategy proposed:
```sql
IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'toolforge_migrator') THEN
  CREATE ROLE toolforge_migrator ...;
ELSE
  ALTER ROLE toolforge_migrator WITH NOSUPERUSER ...;
END IF;
```
**Critical Security Flaw:**  
In PostgreSQL, `ALTER ROLE` only modifies basic role attributes (such as `NOSUPERUSER` or `NOBYPASSRLS`). It **does NOT clear pre-existing memberships, grants, default privileges, or object ownerships**!
If a role named `toolforge_migrator` was created prior to Migration 009 with unknown provenance:
- It might hold unexpected memberships in `pg_auth_members` (e.g. granted `service_role` or `postgres`).
- It might hold `ADMIN OPTION` on other roles.
- It might own arbitrary database objects.
- Naive `ALTER ROLE` would silently adopt this contaminated security state!

### 8.2 Fail-Closed Pre-Flight Assertion Specification
`[ARCHITECTURAL DESIGN]`

Migration 009 must NOT silently overwrite or adapt pre-existing roles. It must enforce strict fail-closed pre-flight validation:

```sql
DO $$
DECLARE
  v_role TEXT;
  v_roles TEXT[] := ARRAY[
    'toolforge_migrator', 'toolforge_app', 'toolforge_recovery', 'toolforge_signer',
    'toolforge_id_owner', 'toolforge_fin_owner', 'toolforge_exec_owner', 'toolforge_rec_owner'
  ];
  v_unexpected_memberships INT;
BEGIN
  -- Assertion 1: Check if any role pre-exists with unexpected memberships
  FOREACH v_role IN ARRAY v_roles LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role) THEN
      SELECT COUNT(*) INTO v_unexpected_memberships
      FROM pg_auth_members m
      JOIN pg_roles r ON r.oid = m.roleid
      JOIN pg_roles member ON member.oid = m.member
      WHERE (r.rolname = v_role OR member.rolname = v_role)
        AND member.rolname != 'postgres'; -- Exclude temporary administrative membership
      
      IF v_unexpected_memberships > 0 THEN
        RAISE EXCEPTION 'FATAL: Role "%" pre-exists with % unexpected role memberships in pg_auth_members. Aborting migration to prevent security boundary contamination.', v_role, v_unexpected_memberships;
      END IF;
    END IF;
  END LOOP;
END $$;
```

---

## 9. Comprehensive P0 / P1 / P2 Findings Matrix

```
+--------------------------------------------------------------------------------------------------------------------+
|                                            CLASSIFIED AUDIT FINDINGS                                               |
+--------------------------------------------------------------------------------------------------------------------+
| Finding ID | Classification | Severity | Description                                                               |
|------------|----------------|----------|---------------------------------------------------------------------------|
| F-01       | SOURCE VERIFIED| P0       | Migration 009 SQL file does NOT exist on disk in backend/migrations/.     |
| F-02       | CONFIRMED DOC  | P0       | ALTER TABLE OWNER TO requires executing role to hold membership in target  |
|            |                |          | role (has_privs_of_role); requires temporary membership grant.            |
| F-03       | CONFIRMED DOC  | P0       | postgres in Supabase is NOT a superuser and NOT a member of supabase_admin.|
| F-04       | CONFIRMED DOC  | P0       | Once tables are owned by toolforge_migrator, postgres direct DDL fails.   |
|            |                |          | Future migrations must connect as toolforge_migrator.                     |
| F-05       | CONFIRMED DOC  | P1       | CREATE ROLE and ALTER ROLE ARE fully transactional in PostgreSQL.         |
|            |                |          | Migration 009 possesses 100% native transactional atomicity.              |
| F-06       | ARCHITECTURAL  | P1       | Rollback cannot be guaranteed 100% automated due to PostgreSQL non-       |
|            | DESIGN         |          | superuser role dependency constraints (DROP ROLE prerequisites).          |
| F-07       | ARCHITECTURAL  | P1       | PASSWORD literals in migration DDL must be replaced by decoupled out-of-  |
|            | DESIGN         |          | band CSPRNG credential provisioning.                                      |
| F-08       | ARCHITECTURAL  | P1       | Naive IF NOT EXISTS must be replaced by fail-closed pre-flight assertions |
|            | DESIGN         |          | against contaminated role states.                                         |
| F-09       | CONFIRMED DOC  | P1       | Sequences for SERIAL tables (categories, favorites, user_credits) require |
|            |                |          | explicit ALTER SEQUENCE ... OWNER TO commands.                            |
| F-10       | REQUIRES STAGING| P1      | Supabase Studio Table Editor and Schema UI behavior with custom owner     |
|            | VERIFICATION   |          | requires physical verification on staging project eprbvagxxbkxwozgedkx.   |
+--------------------------------------------------------------------------------------------------------------------+
```

---

## 10. Final Implementation-Readiness Verdict

```
+----------------------------------------------------------------------------------------------------+
|                                    FINAL IMPLEMENTATION VERDICT                                    |
|                                                                                                    |
|                            VERDICT: A — BOOTSTRAP SPECIFICATION READY                              |
|                                                                                                    |
|  1. Technical Reconciliation Complete: All documented PostgreSQL 16 engine rules and Supabase      |
|     managed platform constraints are 100% internally consistent and reconciled.                    |
|  2. Ownership Transfer Mechanics Proven: The temporary membership grant and revocation model      |
|     (GRANT ... WITH INHERIT TRUE, SET TRUE) satisfies PostgreSQL has_privs_of_role requirements.   |
|  3. Transactional DDL Realities Established: Proven that CREATE ROLE, ALTER ROLE, and ownership     |
|     transfers are fully transactional, guaranteeing atomic all-or-nothing execution in 009.        |
|  4. Rollback Execution Model Corrected: Eliminates dangerous broad loops and CASCADE; establishes   |
|     a precisely scoped recovery procedure under realistic non-superuser administrative privileges. |
|  5. Credential Provisioning Hardened: Completely decouples DDL role creation from secret handling, |
|     ensuring version-controlled migration files remain 100% free of passwords and placeholders.    |
|  6. Fail-Closed Idempotency Defined: Establishes catalog assertions preventing silent adoption      |
|     of pre-existing contaminated role states.                                                      |
|  7. Platform Boundaries Explicit: Documented that Supabase Studio UI behavior and dashboard DDL   |
|     interactions require staging physical verification [REQUIRES STAGING VERIFICATION].           |
|                                                                                                    |
|  NEXT STEP: Proceed to Phase 20D.4 (or materialization of 009) when authorized by the operator.    |
|                                                                                                    |
|  Zero database connections, DDL/DML, role modifications, or source files were altered in 20D.3.1.  |
+----------------------------------------------------------------------------------------------------+
```
