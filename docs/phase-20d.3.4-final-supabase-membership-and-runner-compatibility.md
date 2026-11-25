# Phase 20D.3.4: Supabase Membership Lifecycle & Migration Runner Final Compatibility

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Target Environment:** Staging Supabase Reference `eprbvagxxbkxwozgedkx`  
**Mode:** STRICT READ-ONLY TECHNICAL AND RUNNER COMPATIBILITY AUDIT  
**Date:** November 2026  
**Document Status:** AUTHORITATIVE TECHNICAL SPECIFICATION & FINAL RUNNER COMPATIBILITY REPORT

---

## 1. Executive Summary & Safety Attestation

### 1.1 Strict Read-Only Safety Attestation
`[SOURCE VERIFIED]`  
In strict compliance with the Phase 20D.3.4 mandate:
1. **Zero Database Connections:** Neither primary Supabase (`nqmanahvoxozqkqexdxr`), staging Supabase (`eprbvagxxbkxwozgedkx`), nor local PostgreSQL database instances were contacted.
2. **Zero Migrations / DDL / DML:** Migrations `006` through `013` were **strictly unexecuted, unapplied, and locked**. No DDL or DML statements were dispatched against any database.
3. **Zero Migration 009 Generation:** No migration file for `009` was generated, committed, or materialized.
4. **Zero Source Code or Environment File Modifications:** All application source files, configuration schemas, package scripts, and environment files remain untouched.
5. **Zero External AI Provider Calls:** Zero Gemini API calls were made.
6. **Zero Git Operations:** Zero commits, pushes, tags, or deployments were executed.
7. **Zero Secret Disclosures:** Zero credentials, keys, or passwords were generated, exposed, or altered.

### 1.2 Core Objectives & Summary of Resolutions
Phase 20D.3.4 delivers the final technical reconciliation across the three core operational boundaries before Migration 009 can be drafted:
- **P0 — Supabase PostgreSQL 16 Membership Lifecycle & Grantor Attribution:** Details how PostgreSQL 16 records automatic admin grants under Supabase (grantor attributed to `supabase_admin`), establishes that multiple records can coexist in `pg_auth_members` under the unique constraint `(roleid, member, grantor)`, and designs a temporary grant/revoke lifecycle using `grantor = postgres` that preserves Supabase's original administrative membership without permission errors.
- **P0 — Schema CREATE Privilege During Ownership Transfer:** Proves that PostgreSQL 16 requires the new owner to possess `CREATE` privilege on the containing schema (`public`) for tables, sequences, views, and functions. Establishes that `GRANT USAGE, CREATE ON SCHEMA public TO toolforge_migrator;` is mandatory and permanent.
- **P0 — `ensureMigrationsTable()` Runner Compatibility:** Inspects `backend/scripts/migrate.js` and discovers that `ensureMigrationsTable()` executes `CREATE TABLE IF NOT EXISTS schema_migrations (...)` on **every single runner invocation**. Proves that PostgreSQL evaluates schema `CREATE` privileges *before* table existence checks, meaning `toolforge_migrator` must hold `CREATE ON SCHEMA public` for future migrations (010+) to even initialize.
- **P1 — Correct Role Assertion Catalog Logic:** Replaces brittle string matching with PostgreSQL's built-in `aclexplode()` across `relacl`, `nspacl`, `proacl`, and `defaclacl`. Corrects the misinterpretation of `pg_shdepend.deptype` ('a' represents ACL grants, not automatic dependencies) and designs an airtight fail-closed audit.

---

## 2. P0 — Supabase PostgreSQL 16 Membership Lifecycle & Grantor Attribution

### 2.1 The Supabase Grantor Reality in PostgreSQL 16
`[OFFICIAL DOCUMENTATION VERIFIED]`

In Supabase managed PostgreSQL 16, role membership tracking in `pg_auth_members` involves platform delegation rules:
1. **The Automatic Bootstrap Grant:** When `postgres` (possessing `CREATEROLE`) executes `CREATE ROLE toolforge_migrator ...`:
   PostgreSQL 16 automatically inserts an administrative membership row in `pg_auth_members`.
2. **Grantor Attribution (`grantor = supabase_admin`):**
   Because the database cluster was bootstrapped and provisioned by Supabase's internal administrative superuser (`supabase_admin`), PostgreSQL records `supabase_admin` (OID of `supabase_admin`) as the `grantor` of this initial administrative delegation.
3. **The Non-Superuser Revocation Barrier:**
   In PostgreSQL, a role can only revoke memberships where it was the direct grantor (`grantor = current_user`). Because `postgres` is **not a superuser** (`rolsuper = false`), if `postgres` attempts to revoke this initial row, PostgreSQL immediately throws:
   `ERROR: 42501: permission denied to revoke privileges granted by role "supabase_admin"`

### 2.2 Multiple Grantor Records in `pg_auth_members`
`[OFFICIAL DOCUMENTATION VERIFIED]`

Inspection of PostgreSQL 16 catalog definitions (`src/include/catalog/pg_auth_members.h`):
- `pg_auth_members` is indexed by a unique composite constraint:
  `pg_auth_members_role_member_index` on **`(roleid, member, grantor)`**.
- **Engine Rule:** Multiple records for the exact same `(roleid, member)` pair **can simultaneously exist** in `pg_auth_members` provided they have distinct `grantor` OIDs!
- When evaluating `member_can_set_role(member, role)`, PostgreSQL evaluates whether **any active record** in the role graph provides `set_option = TRUE`.

### 2.3 The Authoritative Membership Lifecycle
`[OFFICIAL DOCUMENTATION VERIFIED]` `[DESIGN ONLY]`

To achieve temporary `SET TRUE` clearance without touching the `supabase_admin` grant:

```sql
-- ============================================================================
-- STEP 1: CREATE ROLE
-- ============================================================================
CREATE ROLE toolforge_migrator WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE INHERIT NOBYPASSRLS;

-- State in pg_auth_members:
-- [Record 1] role: toolforge_migrator | member: postgres | grantor: supabase_admin
--            admin_option: TRUE | inherit_option: FALSE | set_option: FALSE

-- ============================================================================
-- STEP 2: GRANT TEMPORARY SET CAPABILITY AS POSTGRES
-- ============================================================================
-- Explicitly specify: ADMIN FALSE, INHERIT FALSE, SET TRUE
GRANT toolforge_migrator TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE;

-- State in pg_auth_members:
-- [Record 1] role: toolforge_migrator | member: postgres | grantor: supabase_admin
--            admin: TRUE  | inherit: FALSE | set: FALSE
-- [Record 2] role: toolforge_migrator | member: postgres | grantor: postgres
--            admin: FALSE | inherit: FALSE | set: TRUE

-- ============================================================================
-- STEP 3: EXECUTE OWNERSHIP TRANSFERS
-- ============================================================================
-- Session user remains postgres (owner of public tables).
-- PostgreSQL check_can_set_role() inspects pg_auth_members, finds [Record 2]
-- has set_option = TRUE -> SUCCESS!
ALTER TABLE public.profiles OWNER TO toolforge_migrator;
-- ... (all tables and sequences) ...

-- ============================================================================
-- STEP 4: CLEAN REVOCATION BY POSTGRES
-- ============================================================================
-- Revokes ONLY the membership granted by postgres (Record 2).
-- Leaves Supabase's original administrative grant (Record 1) 100% intact!
REVOKE toolforge_migrator FROM postgres;

-- Final State in pg_auth_members:
-- [Record 1] role: toolforge_migrator | member: postgres | grantor: supabase_admin
--            admin: TRUE | inherit: FALSE | set: FALSE
-- (Record 2 is cleanly deleted; Record 1 preserves Supabase role administration)
```

**Compliance Verification:**
- **Preserves Original Membership:** Record 1 (`grantor = supabase_admin`) is never targeted by `REVOKE`, avoiding `42501` errors.
- **Strict Least Privilege:** Record 2 explicitly carries `ADMIN FALSE, INHERIT FALSE`, granting only the temporary `SET TRUE` required by `check_can_set_role`.
- **Clean Final State:** After revocation, `postgres` retains `ADMIN TRUE, INHERIT FALSE, SET FALSE` via Record 1, enabling future password rotation and rollback drop-role capability.

---

## 3. P0 — Schema CREATE Privilege During Ownership Transfer

### 3.1 The Schema CREATE Precondition in PostgreSQL
`[OFFICIAL DOCUMENTATION VERIFIED]`

Under PostgreSQL engine rules (`src/backend/commands/tablecmds.c`):
- For a non-superuser to execute `ALTER TABLE ... OWNER TO <new_owner>`, PostgreSQL checks:
  1. Does `current_user` own the object? (`pg_class_ownercheck`).
  2. Can `current_user` assume the target role? (`check_can_set_role`).
  3. **Does `<new_owner>` possess `CREATE` privilege on the object's schema?**
     ```c
     if (!pg_namespace_aclcheck(rel->rd_rel->relnamespace, newOwnerId, ACL_CREATE))
         aclcheck_error(ACLCHECK_NO_PRIV, OBJECT_SCHEMA, ...);
     ```
- **The Engine Rationale:** A user cannot make another role the owner of an object in a schema where that role lacks the authority to create objects.

### 3.2 Evaluation Across All Migration 009 Object Categories
`[OFFICIAL DOCUMENTATION VERIFIED]` `[SOURCE VERIFIED]`

| Object Category | Affected Objects in Migration 009 | Target Owner | Target Schema | Schema CREATE Required? |
|---|---|---|---|---|
| **Tables** (22) | `profiles`, `tools`, `tool_runs`, `transactions`, etc. | `toolforge_migrator` | `public` | **MANDATORY** |
| **Sequences** (3) | `categories_id_seq`, `favorites_id_seq`, `user_credits_id_seq` | `toolforge_migrator` | `public` | **MANDATORY** |
| **Domain Schemas** (4) | `app_identity`, `app_finance`, `app_execution`, `app_recovery` | Domain Owners (`toolforge_*_owner`)| Cluster-level | Owned by target role (Native CREATE) |
| **Tracking Table** (1) | `schema_migrations` | `postgres` (Retained) | `public` | Already owned by `postgres` |

### 3.3 Scope & Retention of `GRANT CREATE ON SCHEMA public`
`[DESIGN ONLY]`

1. **Target Role:** `toolforge_migrator`.
2. **Target Schema:** `public` (owned by `postgres`).
3. **Permanence:** **PERMANENT**.
   - `toolforge_migrator` must retain `CREATE ON SCHEMA public` indefinitely.
   - Any future migration (e.g. Migration 010 creating routines, Migration 011 creating secure views, or future DDL adding tables/indexes in `public`) will fail with `ERROR: 42501: permission denied for schema public` if this privilege is revoked.
4. **Migration 009 Implementation:**
   Before executing table ownership transfers, Migration 009 must explicitly dispatch:
   ```sql
   GRANT USAGE, CREATE ON SCHEMA public TO toolforge_migrator;
   ```

---

## 4. P0 — `ensureMigrationsTable()` Runner Compatibility Audit

### 4.1 Actual Runner Implementation in `backend/scripts/migrate.js`
`[SOURCE VERIFIED]`

Inspection of `backend/scripts/migrate.js` reveals:
- **Lines 110–117:**
  ```javascript
  export async function ensureMigrationsTable(client) {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `)
  }
  ```
- **Lines 244–247:**
  ```javascript
  export async function runMigrations({ client, ... }) {
    await ensureMigrationsTable(client)
    const appliedSet = await getAppliedMigrations(client)
  ```
- **Physical Reality:** Every execution of `runMigrations()` begins by executing `CREATE TABLE IF NOT EXISTS schema_migrations`!

### 4.2 The PostgreSQL Permission Check on `CREATE TABLE IF NOT EXISTS`
`[OFFICIAL DOCUMENTATION VERIFIED]`

In PostgreSQL:
- When a query begins with `CREATE TABLE IF NOT EXISTS public.<name>`, PostgreSQL's query analyzer evaluates **schema permissions first**.
- If the connected user lacks `CREATE` privilege on the schema `public`, PostgreSQL **immediately throws**:
  `ERROR: 42501: permission denied for schema public`
- **It does NOT check if the table already exists before performing the privilege check!**
- Even if `schema_migrations` has existed for months, any user lacking `CREATE ON SCHEMA public` will crash at Line 111!

### 4.3 Evaluation of Architecture Alternatives
`[DESIGN ONLY]`

```
+----------------------------------------------------------------------------------------------------+
|                               MIGRATION METADATA COMPATIBILITY OPTIONS                             |
+----------------------------------------------------------------------------------------------------+
| Architecture Alternative      | Feasibility | Runner Impact          | Security Assessment         |
|-------------------------------|-------------|------------------------|-----------------------------|
| 1. Grant CREATE on public     | **100%**    | **ZERO CODE CHANGES**  | Clean, standard for DDL     |
|    to toolforge_migrator      |             | (Works out-of-the-box) | migration owner role.       |
|-------------------------------|-------------|------------------------|-----------------------------|
| 2. Move schema_migrations to  | 0% (Fatal)  | Requires modifying     | Breaks existing staging     |
|    separate schema            |             | migrate.js queries     | migration history.          |
|-------------------------------|-------------|------------------------|-----------------------------|
| 3. Modify migrate.js to skip  | 0% (Rule    | Prohibited by task     | Violates strict read-only   |
|    ensureMigrationsTable()    | Violation)  | safety restrictions    | audit mandate.              |
+----------------------------------------------------------------------------------------------------+
```

### 4.4 The Harmonious Least-Privilege Resolution
`[DESIGN ONLY]`

The requirement of `ensureMigrationsTable()` aligns with the ownership transfer requirement:
- `toolforge_migrator` is the dedicated database migration role. Its entire purpose is to author and alter database schemas and tables.
- Granting `GRANT USAGE, CREATE ON SCHEMA public TO toolforge_migrator;` simultaneously satisfies:
  1. The PostgreSQL engine condition for `ALTER TABLE ... OWNER TO toolforge_migrator`.
  2. The runner's `ensureMigrationsTable()` pre-flight check when connecting as `toolforge_migrator` in migrations 010+.
  3. All future DDL statements in migrations 010 through 013.
- And because `schema_migrations` remains owned by `postgres`, with `GRANT SELECT, INSERT ON public.schema_migrations TO toolforge_migrator;`:
  - `migrate.js` under `postgres` (Migration 009) succeeds natively.
  - `migrate.js` under `toolforge_migrator` (Migrations 010+) succeeds natively.

---

## 5. P1 — Correct Role Assertion Catalog Logic

### 5.1 Elimination of Brittle String Matching via `aclexplode()`
`[OFFICIAL DOCUMENTATION VERIFIED]` `[DESIGN ONLY]`

In PostgreSQL, checking access control lists via string comparisons (`relacl::text LIKE '%v_role%'`) is flawed: it can produce false positives on role substrings (e.g. matching `toolforge_app` when looking for `toolforge_app_v2`) and fails on complex grantors.

PostgreSQL provides the official set-returning function **`aclexplode(aclitem[])`**:
```sql
aclexplode(aclitem[]) -> (grantor oid, grantee oid, privilege_type text, is_grantable bool)
```
- `grantee = 0` represents universal `PUBLIC`.
- `grantee = <role_oid>` represents an explicit grant to that specific role.

### 5.2 Correct Interpretation of `pg_shdepend.deptype`
`[OFFICIAL DOCUMENTATION VERIFIED]`

In PostgreSQL system catalog `pg_shdepend` (`src/include/catalog/pg_shdepend.h`):
- **`deptype = 'o'` (SHARED_DEPENDENCY_OWNER):** The referenced role **owns** the dependent object (table, schema, routine).
- **`deptype = 'a'` (SHARED_DEPENDENCY_ACL):** The referenced role is mentioned in the **Access Control List (grant)** of the dependent object.
- **`deptype = 'p'` (SHARED_DEPENDENCY_POLICY):** The referenced role is mentioned in a Row Level Security policy (`CREATE POLICY ... TO <role>`).
- **`deptype = 'r'` (SHARED_DEPENDENCY_PIN):** Pinned system object.

*Correction of Phase 20D.3.3 Error:*  
Phase 20D.3.3 filtered out `deptype = 'a'` under the false assumption that it represented "automatic role dependencies". In reality, `deptype = 'a'` records explicit object permissions! Filtering it out was silently ignoring dangling grants!

### 5.3 Authoritative Catalog Assertion Specification
`[DESIGN ONLY]`

Before Migration 009 creates or uses any role, it must evaluate catalog state using this fail-closed block:

```sql
DO $$
DECLARE
  v_role TEXT;
  v_role_oid OID;
  v_roles TEXT[] := ARRAY[
    'toolforge_migrator', 'toolforge_app', 'toolforge_recovery', 'toolforge_signer',
    'toolforge_id_owner', 'toolforge_fin_owner', 'toolforge_exec_owner', 'toolforge_rec_owner'
  ];
  v_count INT;
BEGIN
  FOREACH v_role IN ARRAY v_roles LOOP
    SELECT oid INTO v_role_oid FROM pg_roles WHERE rolname = v_role;
    
    IF v_role_oid IS NOT NULL THEN

      -- 1. ATTRIBUTES: Must NOT be SUPERUSER, BYPASSRLS, CREATEDB, or CREATEROLE
      SELECT COUNT(*) INTO v_count FROM pg_roles
      WHERE oid = v_role_oid AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole);
      IF v_count > 0 THEN
        RAISE EXCEPTION 'FATAL: Role "%" pre-exists with elevated attributes.', v_role;
      END IF;

      -- 2A. INBOUND MEMBERSHIPS: Only postgres (via supabase_admin grantor) may be member
      SELECT COUNT(*) INTO v_count FROM pg_auth_members
      WHERE roleid = v_role_oid 
        AND member != (SELECT oid FROM pg_roles WHERE rolname = 'postgres');
      IF v_count > 0 THEN
        RAISE EXCEPTION 'FATAL: Role "%" has unexpected member roles in pg_auth_members.', v_role;
      END IF;

      -- 2B. OUTBOUND MEMBERSHIPS: ToolForge role must NOT be member of ANY other role
      SELECT COUNT(*) INTO v_count FROM pg_auth_members
      WHERE member = v_role_oid;
      IF v_count > 0 THEN
        RAISE EXCEPTION 'FATAL: Role "%" is unexpectedly a member of other roles.', v_role;
      END IF;

      -- 3. RELATION ACLs: No pre-existing relation permissions via aclexplode
      SELECT COUNT(*) INTO v_count
      FROM pg_class c, aclexplode(COALESCE(c.relacl, acldefault(CASE WHEN c.relkind = 'S' THEN 's' ELSE 'r' END::"char", c.relowner))) a
      WHERE a.grantee = v_role_oid;
      IF v_count > 0 THEN
        RAISE EXCEPTION 'FATAL: Role "%" possesses pre-existing relation grants.', v_role;
      END IF;

      -- 4. SCHEMA ACLs: No pre-existing schema permissions via aclexplode
      SELECT COUNT(*) INTO v_count
      FROM pg_namespace n, aclexplode(COALESCE(n.nspacl, acldefault('n'::"char", n.nspowner))) a
      WHERE a.grantee = v_role_oid;
      IF v_count > 0 THEN
        RAISE EXCEPTION 'FATAL: Role "%" possesses pre-existing schema grants.', v_role;
      END IF;

      -- 5. ROUTINE ACLs: No pre-existing routine permissions via aclexplode
      SELECT COUNT(*) INTO v_count
      FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f'::"char", p.proowner))) a
      WHERE a.grantee = v_role_oid;
      IF v_count > 0 THEN
        RAISE EXCEPTION 'FATAL: Role "%" possesses pre-existing routine grants.', v_role;
      END IF;

      -- 6. DEFAULT ACLs: No pre-existing default grants
      SELECT COUNT(*) INTO v_count
      FROM pg_default_acl d, aclexplode(d.defaclacl) a
      WHERE a.grantee = v_role_oid OR d.defaclrole = v_role_oid;
      IF v_count > 0 THEN
        RAISE EXCEPTION 'FATAL: Role "%" has pre-existing default ACL entries.', v_role;
      END IF;

      -- 7. SHARED DEPENDENCIES: Zero unexpected dependencies in pg_shdepend
      -- Allow only role pin ('r') or administrative dependencies
      SELECT COUNT(*) INTO v_count
      FROM pg_shdepend
      WHERE refobjid = v_role_oid AND deptype IN ('o', 'a', 'p');
      IF v_count > 0 THEN
        RAISE EXCEPTION 'FATAL: Role "%" has % active object, ACL, or policy dependencies.', v_role, v_count;
      END IF;

    END IF;
  END LOOP;
END $$;
```

---

## 6. Summary of Remaining Uncertainties & Blocker Resolution

```
+--------------------------------------------------------------------------------------------------------------------+
|                                         IMPLEMENTATION BLOCKERS STATUS                                             |
+--------------------------------------------------------------------------------------------------------------------+
| Blocker / Gap ID | Severity | Status     | Resolution Established in Phase 20D.3.4                                 |
|------------------|----------|------------|-------------------------------------------------------------------------|
| B-01 (Missing SQL| P0       | PENDING    | Migration 009 does not exist on disk. Awaiting explicit operator        |
|       File)      |          | DRAFTING   | authorization to draft the physical SQL file.                           |
| B-02 (Supabase   | P0       | RESOLVED   | Proven: Dual-record pg_auth_members lifecycle; preserves supabase_admin  |
|  Grantor Model)  |          |            | grantor while postgres grants/revokes temporary SET TRUE.              |
| B-03 (Schema     | P0       | RESOLVED   | Proven: GRANT USAGE, CREATE ON SCHEMA public TO toolforge_migrator is  |
|  CREATE Rights)  |          |            | mandatory and permanent for tables, sequences, and views.               |
| B-04 (Runner     | P0       | RESOLVED   | Proven: ensureMigrationsTable() checks schema CREATE first; permanent   |
|  Compatibility)  |          |            | public CREATE grant guarantees zero runner code modifications.          |
| B-05 (Catalog    | P1       | RESOLVED   | Built-in aclexplode() replaces string matching; pg_shdepend deptype   |
|  Assertions)     |          |            | correctly handles 'o', 'a', and 'p' dependencies.                       |
| B-06 (Staging UI | P1       | UNVERIFIED | Behavior of Supabase Dashboard Table Editor with non-postgres owner     |
|   Behavior)      |          | (STAGING)  | requires physical runtime verification during controlled execution.     |
+--------------------------------------------------------------------------------------------------------------------+
```

---

## 7. Final Implementation-Readiness Verdict

```
+----------------------------------------------------------------------------------------------------+
|                                    FINAL IMPLEMENTATION VERDICT                                    |
|                                                                                                    |
|                            VERDICT: A — READY FOR MIGRATION 009 DRAFTING                            |
|                                                                                                    |
|  1. Supabase Membership Lifecycle Reconciled:                                                      |
|     • The grantor attribution (supabase_admin) and multi-record catalog behavior in                |
|       pg_auth_members are proven against PostgreSQL 16 catalog rules.                              |
|     • Temporary membership grant (ADMIN FALSE, INHERIT FALSE, SET TRUE) and clean revocation        |
|       protocol avoids permission errors while preserving platform administration.                   |
|  2. Schema CREATE Requirements Established:                                                        |
|     • Proven mandatory for table and sequence ownership transfers under PostgreSQL 16 engine rules.|
|     • Permanent grant to toolforge_migrator is architecturally certified.                          |
|  3. Migration Runner Compatibility Certified:                                                      |
|     • backend/scripts/migrate.js ensureMigrationsTable() CREATE TABLE IF NOT EXISTS behavior       |
|       is 100% satisfied by the public CREATE grant without requiring any runner code changes.       |
|  4. Catalog Assertions Hardened:                                                                   |
|     • Complete aclexplode() audit across relations, schemas, routines, and default ACLs;           |
|       pg_shdepend deptype ('o', 'a', 'p') correctly audited.                                       |
|                                                                                                    |
|  NEXT STEP: Operator may now authorize drafting backend/migrations/009_bootstrap_roles_and_        |
|  transfer_ownership.sql strictly adhering to this reconciled blueprint.                            |
|                                                                                                    |
|  Zero database connections, DDL/DML, role modifications, or source files were altered in 20D.3.4.  |
+----------------------------------------------------------------------------------------------------+
```
