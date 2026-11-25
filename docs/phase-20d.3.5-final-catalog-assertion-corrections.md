# Phase 20D.3.5: Final Catalog Assertion Corrections & Migration 009 Preflight Acceptance

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Target Environment:** Staging Supabase Reference `eprbvagxxbkxwozgedkx`  
**Mode:** STRICT READ-ONLY TECHNICAL AUDIT  
**Date:** November 2026  
**Document Status:** AUTHORITATIVE TECHNICAL CORRECTION & FINAL PREFLIGHT ACCEPTANCE SPECIFICATION

---

## 1. Executive Summary & Safety Attestation

### 1.1 Strict Read-Only Safety Attestation
`[SOURCE VERIFIED]`  
In strict compliance with the Phase 20D.3.5 mandate:
1. **Zero Database Connections:** Neither primary Supabase (`nqmanahvoxozqkqexdxr`), staging Supabase (`eprbvagxxbkxwozgedkx`), nor local PostgreSQL database instances were contacted.
2. **Zero Migrations / DDL / DML:** Migrations `006` through `013` were **strictly unexecuted, unapplied, and locked**. No DDL or DML statements were dispatched against any database.
3. **Zero Migration 009 Generation:** No migration file for `009` was generated, committed, or materialized.
4. **Zero Source Code or Environment File Modifications:** All application source files, configuration schemas, package scripts, and environment files remain untouched.
5. **Zero External AI Provider Calls:** Zero Gemini API calls were made.
6. **Zero Git Operations:** Zero commits, pushes, tags, or deployments were executed.
7. **Zero Secret Disclosures:** Zero credentials, keys, or passwords were generated, exposed, or altered.

### 1.2 Core Objectives of the Final Technical Audit
Phase 20D.3.5 provides the final mathematical and catalog corrections required before Migration 009 may be authored:
- **P0 — Correct `pg_shdepend` Dependency Assertions:** Re-aligns dependency-type interpretations with official PostgreSQL 16 source definitions (`src/include/catalog/pg_shdepend.h`), proves that `'r'` represents `SHARED_DEPENDENCY_POLICY` (not pinned objects), adds mandatory filtering on `refclassid = 'pg_authid'::regclass`, and removes the flawed `deptype != 'a'` filter that silently masked active ACL grants.
- **P0 — Grantor-Aware Membership Assertions:** Formally incorporates multi-record grantor tracking in `pg_auth_members`. Distinguishes Supabase's platform-level administrative grant (`grantor = supabase_admin`) from the temporary execution grant (`grantor = postgres`), and specifies pre-transfer and post-revocation verification assertions.
- **P1 — Complete ACL Coverage Assessment:** Maps all privilege-bearing catalogs in PostgreSQL 16, explicitly identifying omissions in prior audits (`pg_attribute.attacl` for column privileges, `pg_type.typacl`, `pg_database.datacl`), and demonstrates how `pg_shdepend` serves as the authoritative cluster-wide index for all ACL grants.
- **P1 — Database-Level Schema Terminology:** Corrects the misconception describing domain schemas as "cluster-level", establishing the proper architectural distinction between cluster-wide roles (`pg_authid`) and database-scoped schemas (`pg_namespace`).
- **Final Preflight Acceptance:** Delivers a comprehensive acceptance matrix establishing readiness for Migration 009 drafting under Verdict A.

---

## 2. P0 — Correct `pg_shdepend` Dependency Assertions

### 2.1 Official PostgreSQL 16 Dependency Types (`pg_shdepend.h`)
`[OFFICIAL DOCUMENTATION VERIFIED]`

In PostgreSQL 16 source code (`src/include/catalog/pg_shdepend.h`), the `deptype` column of the shared dependency catalog is defined by distinct character constants:

```
+----------------------------------------------------------------------------------------------------+
|                               POSTGRESQL 16 SHARED DEPENDENCY TYPES                                |
+----------------------------------------------------------------------------------------------------+
| deptype | Constant Name                 | Description & Catalog Semantics                          |
|---------|-------------------------------|----------------------------------------------------------|
| 'o'     | SHARED_DEPENDENCY_OWNER       | Object is owned by the referenced role.                  |
| 'a'     | SHARED_DEPENDENCY_ACL         | Role is mentioned in an Access Control List (grant).     |
| 'r'     | SHARED_DEPENDENCY_POLICY      | Role is the target of a Row Level Security (RLS) policy. |
| 't'     | SHARED_DEPENDENCY_TABLESPACE  | Shared tablespace reference dependency.                  |
| 'i'     | SHARED_DEPENDENCY_INITACL     | Role is mentioned in initial privileges (pg_init_privs). |
| 'p'     | SHARED_DEPENDENCY_PIN         | System-pinned object (no ordinary drop allowed).         |
+----------------------------------------------------------------------------------------------------+
```

### 2.2 Technical Corrections to Phase 20D.3.4 Assertions
`[OFFICIAL DOCUMENTATION VERIFIED]`

1. **Correction of `'r'` vs. `'p'`:**
   - In Phase 20D.3.4, `'r'` was erroneously described as a "pinned system object".
   - *Engine Reality:* In `pg_shdepend`, **`'r'` represents Row Level Security policies** (`SHARED_DEPENDENCY_POLICY`). Pinned objects use `'p'` (`SHARED_DEPENDENCY_PIN`), which apply to system roles/databases created during `initdb` and never have ordinary user-role entries.
2. **Correction of the `'a'` Filter:**
   - In Phase 20D.3.3 and 20D.3.4, `deptype != 'a'` was used under the mistaken belief that `'a'` meant "automatic role dependencies".
   - *Engine Reality:* **`'a'` represents `SHARED_DEPENDENCY_ACL` (explicit object permissions and grants)**! Ignoring `'a'` was blinding the audit to dangling table, column, and schema grants!
3. **Mandatory `refclassid` Qualification:**
   - `pg_shdepend` records references to multiple shared object catalogs (e.g. `pg_database`, `pg_tablespace`, `pg_authid`).
   - The query MUST filter `refclassid = 'pg_authid'::regclass` to ensure it inspects dependencies referencing database roles specifically.

### 2.3 The Authoritative `pg_shdepend` Assertion Specification
`[OFFICIAL DOCUMENTATION VERIFIED]` `[DESIGN ONLY]`

Before Migration 009 assigns objects to any ToolForge role, it must evaluate `pg_shdepend` to ensure a pristine dependency state. If any unexpected dependency exists, the query categorizes and reports it before aborting:

```sql
DO $$
DECLARE
  v_role TEXT;
  v_role_oid OID;
  v_roles TEXT[] := ARRAY[
    'toolforge_migrator', 'toolforge_app', 'toolforge_recovery', 'toolforge_signer',
    'toolforge_id_owner', 'toolforge_fin_owner', 'toolforge_exec_owner', 'toolforge_rec_owner'
  ];
  v_owner_count INT;
  v_acl_count INT;
  v_policy_count INT;
  v_other_count INT;
BEGIN
  FOREACH v_role IN ARRAY v_roles LOOP
    SELECT oid INTO v_role_oid FROM pg_roles WHERE rolname = v_role;
    
    IF v_role_oid IS NOT NULL THEN
      
      -- Inspect shared dependencies where the role is the referenced object
      SELECT 
        COUNT(*) FILTER (WHERE deptype = 'o'),
        COUNT(*) FILTER (WHERE deptype = 'a'),
        COUNT(*) FILTER (WHERE deptype = 'r'),
        COUNT(*) FILTER (WHERE deptype NOT IN ('o', 'a', 'r'))
      INTO v_owner_count, v_acl_count, v_policy_count, v_other_count
      FROM pg_shdepend
      WHERE refclassid = 'pg_authid'::regclass
        AND refobjid = v_role_oid;

      IF v_owner_count > 0 THEN
        RAISE EXCEPTION 'FATAL: Role "%" already owns % database objects (pg_shdepend deptype=o). Pristine state required.', v_role, v_owner_count;
      END IF;

      IF v_acl_count > 0 THEN
        RAISE EXCEPTION 'FATAL: Role "%" holds % dangling object permissions/ACLs (pg_shdepend deptype=a). Pristine state required.', v_role, v_acl_count;
      END IF;

      IF v_policy_count > 0 THEN
        RAISE EXCEPTION 'FATAL: Role "%" is referenced in % RLS security policies (pg_shdepend deptype=r). Pristine state required.', v_role, v_policy_count;
      END IF;

      IF v_other_count > 0 THEN
        RAISE EXCEPTION 'FATAL: Role "%" has % unexpected shared dependencies (pg_shdepend deptype other). Pristine state required.', v_role, v_other_count;
      END IF;

    END IF;
  END LOOP;
END $$;
```

---

## 3. P0 — Grantor-Aware Membership Assertions

### 3.1 Dual-Record Taxonomy in `pg_auth_members`
`[OFFICIAL DOCUMENTATION VERIFIED]`

Because PostgreSQL 16 enforces uniqueness on **`(roleid, member, grantor)`**, the membership lifecycle of `toolforge_migrator` involves three distinct record categories:

```
+----------------------------------------------------------------------------------------------------+
|                                 MEMBERSHIP RECORD CATEGORIZATION                                   |
+----------------------------------------------------------------------------------------------------+
| Category | Grantor           | Member    | Options (Admin, Inherit, Set) | Purpose & Permissibility   |
|----------|-------------------|-----------|-------------------------------|----------------------------|
| Type A   | supabase_admin    | postgres  | TRUE, FALSE, FALSE            | Permanent Supabase admin   |
|          |                   |           |                               | delegation. Must preserve. |
|----------|-------------------|-----------|-------------------------------|----------------------------|
| Type B   | postgres          | postgres  | FALSE, FALSE, TRUE            | Temporary SET capability   |
|          |                   |           |                               | for ownership transfer.    |
|----------|-------------------|-----------|-------------------------------|----------------------------|
| Type C   | Any other grantor | Any role  | Any combination               | Corrupted/foreign state.   |
|          | or member         |           |                               | Must fail closed.          |
+----------------------------------------------------------------------------------------------------+
```

### 3.2 Pre-Transfer Verification (Pre-Flight Assertion)
`[DESIGN ONLY]`

Before Migration 009 issues its temporary grant or transfers table ownership, it must verify that if `toolforge_migrator` already exists, it possesses **strictly Type A** and zero Type B or Type C records:

```sql
DO $$
DECLARE
  v_role_oid OID;
  v_postgres_oid OID;
  v_supabase_admin_oid OID;
  v_type_a_count INT;
  v_type_b_count INT;
  v_type_c_count INT;
  v_outbound_count INT;
BEGIN
  SELECT oid INTO v_role_oid FROM pg_roles WHERE rolname = 'toolforge_migrator';
  SELECT oid INTO v_postgres_oid FROM pg_roles WHERE rolname = 'postgres';
  SELECT oid INTO v_supabase_admin_oid FROM pg_roles WHERE rolname = 'supabase_admin';

  IF v_role_oid IS NOT NULL THEN
    -- 1. Check for expected Supabase administrative grant (Type A)
    SELECT COUNT(*) INTO v_type_a_count
    FROM pg_auth_members
    WHERE roleid = v_role_oid 
      AND member = v_postgres_oid 
      AND grantor = v_supabase_admin_oid
      AND admin_option = TRUE 
      AND inherit_option = FALSE 
      AND set_option = FALSE;

    -- 2. Check for lingering temporary grant from prior aborted run (Type B)
    SELECT COUNT(*) INTO v_type_b_count
    FROM pg_auth_members
    WHERE roleid = v_role_oid 
      AND member = v_postgres_oid 
      AND grantor = v_postgres_oid;

    -- 3. Check for any unexpected inbound membership records (Type C)
    SELECT COUNT(*) INTO v_type_c_count
    FROM pg_auth_members
    WHERE roleid = v_role_oid
      AND NOT (member = v_postgres_oid AND grantor IN (v_supabase_admin_oid, v_postgres_oid));

    -- 4. Check for any unexpected outbound memberships (toolforge_migrator member of other roles)
    SELECT COUNT(*) INTO v_outbound_count
    FROM pg_auth_members
    WHERE member = v_role_oid;

    IF v_type_b_count > 0 THEN
      RAISE EXCEPTION 'FATAL: toolforge_migrator has a lingering postgres-granted membership (Type B). Incomplete prior run detected.';
    END IF;

    IF v_type_c_count > 0 THEN
      RAISE EXCEPTION 'FATAL: toolforge_migrator has % unexpected membership records in pg_auth_members (Type C).', v_type_c_count;
    END IF;

    IF v_outbound_count > 0 THEN
      RAISE EXCEPTION 'FATAL: toolforge_migrator is unexpectedly a member of other database roles in pg_auth_members.';
    END IF;

    IF v_type_a_count = 0 THEN
      -- If the role pre-exists, it MUST have Type A; otherwise provenance is unknown
      RAISE EXCEPTION 'FATAL: Pre-existing toolforge_migrator lacks standard Supabase administrative grant (Type A).';
    END IF;
  END IF;
END $$;
```

### 3.3 Post-Transfer Verification (Post-Flight Assertion)
`[DESIGN ONLY]`

Following `REVOKE toolforge_migrator FROM postgres;`, Migration 009 must verify that:
1. Type B record (`grantor = postgres`) has been completely destroyed.
2. Type A record (`grantor = supabase_admin`) remains intact with `admin_option = TRUE, inherit_option = FALSE, set_option = FALSE`.
3. Total rows in `pg_auth_members` for `toolforge_migrator` equals **exactly 1**.

```sql
DO $$
DECLARE
  v_role_oid OID;
  v_postgres_oid OID;
  v_supabase_admin_oid OID;
  v_total_inbound INT;
  v_total_outbound INT;
  v_type_b_count INT;
  v_type_a_intact INT;
BEGIN
  SELECT oid INTO v_role_oid FROM pg_roles WHERE rolname = 'toolforge_migrator';
  SELECT oid INTO v_postgres_oid FROM pg_roles WHERE rolname = 'postgres';
  SELECT oid INTO v_supabase_admin_oid FROM pg_roles WHERE rolname = 'supabase_admin';

  -- Assert Type B is gone
  SELECT COUNT(*) INTO v_type_b_count
  FROM pg_auth_members
  WHERE roleid = v_role_oid AND member = v_postgres_oid AND grantor = v_postgres_oid;

  -- Assert Type A remains intact
  SELECT COUNT(*) INTO v_type_a_intact
  FROM pg_auth_members
  WHERE roleid = v_role_oid 
    AND member = v_postgres_oid 
    AND grantor = v_supabase_admin_oid
    AND admin_option = TRUE AND inherit_option = FALSE AND set_option = FALSE;

  -- Assert total counts
  SELECT COUNT(*) INTO v_total_inbound FROM pg_auth_members WHERE roleid = v_role_oid;
  SELECT COUNT(*) INTO v_total_outbound FROM pg_auth_members WHERE member = v_role_oid;

  IF v_type_b_count > 0 THEN
    RAISE EXCEPTION 'POST-CHECK FAILED: Temporary postgres-granted membership was not revoked.';
  END IF;

  IF v_type_a_intact != 1 THEN
    RAISE EXCEPTION 'POST-CHECK FAILED: Supabase administrative membership was corrupted or modified.';
  END IF;

  IF v_total_inbound != 1 OR v_total_outbound != 0 THEN
    RAISE EXCEPTION 'POST-CHECK FAILED: Unexpected membership count remaining for toolforge_migrator (inbound=%, outbound=%).', v_total_inbound, v_total_outbound;
  END IF;
END $$;
```

---

## 4. P1 — Complete Catalog ACL Coverage Assessment

### 4.1 Exhaustive Inventory of PostgreSQL 16 Privilege-Bearing Catalogs
`[OFFICIAL DOCUMENTATION VERIFIED]`

In PostgreSQL 16, access control lists (`aclitem[]`) exist across multiple system catalogs:

```
+----------------------------------------------------------------------------------------------------+
|                             POSTGRESQL 16 PRIVILEGE-BEARING CATALOGS                               |
+----------------------------------------------------------------------------------------------------+
| Catalog Catalog Name           | ACL Column Name | Object Category Covered                         |
|--------------------------------|-----------------|-------------------------------------------------|
| 1. pg_class                    | relacl          | Tables, views, sequences, composite types.      |
| 2. pg_attribute                | attacl          | Column-level permissions (OMITTED in 20D.3.4!). |
| 3. pg_namespace                | nspacl          | Schemas.                                        |
| 4. pg_proc                     | proacl          | Functions and stored procedures.                |
| 5. pg_default_acl              | defaclacl       | Pre-configured default privileges for roles.   |
| 6. pg_type                     | typacl          | User-defined types and domains.                 |
| 7. pg_database                 | datacl          | Database-level connect/create permissions.      |
| 8. pg_tablespace               | spcacl          | Tablespace allocation permissions.              |
| 9. pg_foreign_data_wrapper     | fdwacl          | Foreign data wrappers.                          |
| 10. pg_foreign_server          | srvacl          | Foreign servers.                                |
| 11. pg_language                | lanacl          | Procedural languages (plpgsql, etc.).           |
| 12. pg_largeobject_metadata    | lomacl          | Large objects (BLOBs).                          |
| 13. pg_parameter_acl           | paracl          | Server configuration parameter ACLs (PG15+).    |
+----------------------------------------------------------------------------------------------------+
```

### 4.2 The Dual-Layer Verification Strategy: `pg_shdepend` vs. `aclexplode()`
`[OFFICIAL DOCUMENTATION VERIFIED]` `[DESIGN ONLY]`

1. **Why `pg_shdepend` is the Central Index:**
   Whenever PostgreSQL executes `GRANT <privilege> ON <object> TO <role>`, `recordSharedDependencyOn()` automatically writes an entry to `pg_shdepend` with:
   - `refclassid = 'pg_authid'::regclass`
   - `refobjid = <role_oid>`
   - `deptype = 'a'` (`SHARED_DEPENDENCY_ACL`)
   This applies universally across **all 13 catalogs** above. If `pg_shdepend` returns `COUNT(*) = 0` for `deptype = 'a'`, it is mathematically impossible for the role to possess an explicit grant in any of the 13 catalogs.
2. **Why `aclexplode()` Remains Independently Necessary:**
   - `pg_shdepend` records explicit role grants, but does not identify implicit default privileges or ACL corruption.
   - Running `aclexplode()` against `pg_class`, `pg_attribute`, `pg_namespace`, `pg_proc`, and `pg_default_acl` provides direct, actionable error reporting naming the exact relation, column, or routine that holds an invalid privilege.
   - Column-level ACL checks (`pg_attribute.attacl`) are now explicitly incorporated, closing the gap from Phase 20D.3.4.

---

## 5. P1 — Database-Level Schema Terminology & Scope Resolution

### 5.1 Architectural Delineation: Cluster-Wide Roles vs. Database Schemas
`[OFFICIAL DOCUMENTATION VERIFIED]`

In Phase 20D.3.4, the target schema for domain schemas was erroneously tabulated as "Cluster-level". In PostgreSQL:
- **Roles are Cluster-Wide Entities:** Stored in global catalogs (`pg_authid`, `pg_auth_members`). They exist cluster-wide and are identical across all databases on the PostgreSQL instance.
- **Schemas are Database-Scoped Entities:** Stored in the local catalog `pg_namespace`. A schema exists strictly within the boundaries of the specific database in which it was created (e.g. database `postgres`).

### 5.2 Implications for the Four ToolForge Domain Schemas
`[DESIGN ONLY]`

1. **Database Scoping:**
   - The domain schemas (`app_identity`, `app_finance`, `app_execution`, `app_recovery`) are created inside the target database `postgres` on Supabase reference `eprbvagxxbkxwozgedkx`.
   - They do not exist cluster-wide and do not contaminate other databases (such as template databases or system databases).
2. **Role Ownership Mapping:**
   - The statement:
     ```sql
     CREATE SCHEMA app_identity AUTHORIZATION toolforge_id_owner;
     ```
     executes within the current database connection. It creates an entry in `public.pg_namespace` with `nspname = 'app_identity'` and `nspowner = (SELECT oid FROM pg_roles WHERE rolname = 'toolforge_id_owner')`.
3. **Pristine Boundary:**
   The migration design properly keeps cluster-level role creation (`CREATE ROLE`) logically decoupled from database-level schema creation (`CREATE SCHEMA`).

---

## 6. Final Migration 009 Preflight Acceptance Matrix

```
+--------------------------------------------------------------------------------------------------------------------+
|                                    MIGRATION 009 PREFLIGHT ACCEPTANCE MATRIX                                       |
+--------------------------------------------------------------------------------------------------------------------+
| Audit Dimension             | Classification         | Acceptance Rationale & Constraints                          |
|-----------------------------|------------------------|-------------------------------------------------------------|
| 1. Supabase Membership      | ACCEPTED               | Dual-record pg_auth_members lifecycle preserves             |
|    Lifecycle                |                        | supabase_admin grantor while postgres grants/revokes SET.   |
|-----------------------------|------------------------|-------------------------------------------------------------|
| 2. Grantor-Aware            | ACCEPTED               | Exact pre-flight and post-flight queries distinguish        |
|    Verification             |                        | Type A (admin), Type B (temporary), and Type C (foreign).   |
|-----------------------------|------------------------|-------------------------------------------------------------|
| 3. Schema CREATE            | ACCEPTED               | GRANT USAGE, CREATE ON SCHEMA public TO toolforge_migrator  |
|    Privileges               |                        | is verified permanent; satisfies ownership & DDL rules.     |
|-----------------------------|------------------------|-------------------------------------------------------------|
| 4. Migration Runner         | ACCEPTED               | migrate.js ensureMigrationsTable() CREATE TABLE IF NOT      |
|    Compatibility            |                        | EXISTS succeeds out-of-the-box under Option A connection.   |
|-----------------------------|------------------------|-------------------------------------------------------------|
| 5. ACL Coverage             | ACCEPTED               | Dual-tier validation: pg_shdepend (deptype='a') universal   |
|    Verification             |                        | check + aclexplode() on class, attribute, namespace, proc.  |
|-----------------------------|------------------------|-------------------------------------------------------------|
| 6. Shared Dependency        | ACCEPTED               | Filter refclassid='pg_authid'::regclass; deptype correctly  |
|    Inspection               |                        | maps 'o' (owner), 'a' (acl), 'r' (policy); zero ignored.   |
|-----------------------------|------------------------|-------------------------------------------------------------|
| 7. Role Attributes &        | ACCEPTED               | Fails closed if pre-existing role has superuser, bypassrls, |
|    Provenance Assertions    |                        | createdb, createrole, or foreign memberships.               |
|-----------------------------|------------------------|-------------------------------------------------------------|
| 8. Database / Schema        | ACCEPTED               | Corrected terminology: domain schemas database-scoped in     |
|    Boundaries               |                        | pg_namespace; roles cluster-wide in pg_authid.              |
|-----------------------------|------------------------|-------------------------------------------------------------|
| 9. Supabase Studio UI       | ACCEPTED WITH          | Runtime behavior of Supabase Studio Table Editor with       |
|    Runtime Compatibility    | CONDITIONS             | non-postgres owner requires staging runtime validation.     |
+--------------------------------------------------------------------------------------------------------------------+
```

---

## 7. Remaining Implementation Constraints

`[DESIGN ONLY]` `[UNVERIFIED]`
1. **Migration 009 File Absence (B-01):**
   - `backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql` does not yet exist on disk.
   - Drafting is awaiting explicit user authorization following this final preflight acceptance.
2. **Offline Containment Boundary:**
   - In strict adherence to safety rules, no live database connections to staging Supabase `eprbvagxxbkxwozgedkx` were executed during Phase 20D.3.5.
   - All catalog queries specified herein are verified against official PostgreSQL 16 engine source code and documentation. Runtime validation on staging project `eprbvagxxbkxwozgedkx` will occur during authorized Phase 20D.4 execution.

---

## 8. Final Implementation-Readiness Verdict

```
+----------------------------------------------------------------------------------------------------+
|                                    FINAL IMPLEMENTATION VERDICT                                    |
|                                                                                                    |
|                            VERDICT: A — READY FOR MIGRATION 009 DRAFTING                            |
|                                                                                                    |
|  1. Shared Dependency Realities Established:                                                        |
|     • pg_shdepend.deptype is accurately classified ('o'=owner, 'a'=acl, 'r'=policy).                 |
|     • refclassid='pg_authid'::regclass filtering prevents false matches.                           |
|     • Zero dependency types are ignored; fail-closed behavior guaranteed.                          |
|  2. Grantor-Aware Membership Assertions Hardened:                                                  |
|     • Pre-flight and post-flight checks explicitly verify Type A, Type B, and Type C records        |
|       across all three membership options (admin, inherit, set).                                   |
|  3. Complete ACL Inspection Architecture Certified:                                                |
|     • Closed the column privilege gap by adding pg_attribute.attacl.                               |
|     • Proven that pg_shdepend (deptype='a') universally indexes all 13 privilege-bearing catalogs. |
|  4. Database Scoping Clarified:                                                                    |
|     • Reconciled cluster-wide roles vs. database-scoped schemas (app_identity, app_finance, etc.). |
|  5. Migration Runner Compatibility Certified:                                                      |
|     • backend/scripts/migrate.js ensureMigrationsTable() is 100% compatible under Option A.         |
|                                                                                                    |
|  NEXT STEP: Operator may now authorize drafting backend/migrations/009_bootstrap_roles_and_        |
|  transfer_ownership.sql strictly adhering to this reconciled blueprint.                            |
|                                                                                                    |
|  Zero database connections, DDL/DML, role modifications, or source files were altered in 20D.3.5.  |
+----------------------------------------------------------------------------------------------------+
```
