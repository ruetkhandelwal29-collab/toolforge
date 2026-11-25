-- ============================================================================
-- ToolForge Security Migration 009: Bootstrap Roles, Schemas, and Transfer Ownership
-- Target Environment: Staging Supabase (Ref: eprbvagxxbkxwozgedkx)
--
-- STRICT PRECONDITION: Executed exclusively by migration runner connected as role 'postgres'
--                      on database 'postgres' (PostgreSQL 16+).
-- ATOMIC TRANSACTION:  Handled by migration runner (BEGIN/COMMIT). Do NOT add standalone
--                      BEGIN/COMMIT/ROLLBACK or non-transactional statements here.
-- ZERO CREDENTIALS:    All 8 roles provisioned and enforced with PASSWORD NULL.
-- SCOPE BOUNDARY:      Bootstraps roles (with createrole_self_grant = '' to prevent unexpected
--                      PG 16 self-grants), grants temporary SET clearance (GRANTED BY CURRENT_USER),
--                      creates/adopts validated empty domain schemas, transfers ownership of the
--                      21 public application tables + 3 serial sequences to toolforge_migrator,
--                      preserves postgres ownership of public.schema_migrations, adds backward-
--                      compatible checksum VARCHAR(64) column, enforces RLS + scoped SELECT/INSERT
--                      policies for toolforge_migrator, and revokes ONLY postgres-granted
--                      temporary memberships (GRANTED BY CURRENT_USER RESTRICT).
--
-- LIVE STAGING READ-ONLY VERIFICATION REQUIRED PRIOR TO EXECUTION:
--   1. SELECT version(), current_user, current_database(), current_setting('search_path', true),
--             current_schemas(false), current_schemas(true), current_setting('createrole_self_grant', true);
--   2. SELECT r.rolname AS role_name, rm.rolname AS member_name, rg.rolname AS grantor_name,
--             rg.rolsuper AS grantor_super, m.admin_option, m.inherit_option, m.set_option
--        FROM pg_auth_members m
--        JOIN pg_roles r ON r.oid = m.roleid
--        JOIN pg_roles rm ON rm.oid = m.member
--        JOIN pg_roles rg ON rg.oid = m.grantor
--       WHERE r.rolname LIKE 'toolforge_%' OR rm.rolname = 'postgres';
--   3. SELECT COALESCE(n.nspname, '<global>') AS schema_name, pg_get_userbyid(d.defaclrole) AS defacl_role,
--             d.defaclobjtype, a.grantee::regrole, a.privilege_type, a.is_grantable
--        FROM pg_default_acl d
--        LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace,
--             aclexplode(d.defaclacl) a;
--   4. SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity, pol.polname, pol.polcmd,
--             pol.polpermissive, pol.polroles, pg_get_expr(pol.polqual, pol.polrelid),
--             pg_get_expr(pol.polwithcheck, pol.polrelid)
--        FROM pg_class c
--        JOIN pg_namespace n ON n.oid = c.relnamespace
--        LEFT JOIN pg_policy pol ON pol.polrelid = c.oid
--       WHERE n.nspname = 'public' AND c.relname = 'schema_migrations';
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Part 1: Pre-Flight Catalog Assertions (Fail-Closed)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_role RECORD;
    v_schema_spec RECORD;
    v_seq_spec RECORD;
    v_bad_acl RECORD;
    v_target_roles CONSTANT TEXT[] := ARRAY[
        'toolforge_migrator',
        'toolforge_app',
        'toolforge_recovery',
        'toolforge_signer',
        'toolforge_id_owner',
        'toolforge_fin_owner',
        'toolforge_exec_owner',
        'toolforge_rec_owner'
    ];
    v_domain_schemas CONSTANT TEXT[] := ARRAY[
        'app_identity',
        'app_finance',
        'app_execution',
        'app_recovery'
    ];
    v_reserved_user_schemas CONSTANT TEXT[] := ARRAY[
        'postgres',
        'toolforge_migrator',
        'toolforge_app',
        'toolforge_recovery',
        'toolforge_signer',
        'toolforge_id_owner',
        'toolforge_fin_owner',
        'toolforge_exec_owner',
        'toolforge_rec_owner'
    ];
    v_target_tables CONSTANT TEXT[] := ARRAY[
        'agent_capabilities',
        'agent_run_steps',
        'agent_runs',
        'agents',
        'audit_logs',
        'categories',
        'creator_applications',
        'favorites',
        'idempotency_keys',
        'notifications',
        'profiles',
        'reports',
        'reviews',
        'tool_runs',
        'tools',
        'transactions',
        'user_credits',
        'workflow_runs',
        'workflow_step_runs',
        'workflow_steps',
        'workflows'
    ];
    v_all_public_tables CONSTANT TEXT[] := v_target_tables || ARRAY['schema_migrations'];
    v_table TEXT;
    v_role_name TEXT;
    v_role_oid OID;
    v_current_db_oid OID;
    v_existing_role_oids OID[];
    v_public_grantee_oids OID[] := ARRAY[0::oid]; -- 0 = PUBLIC
    v_anon_oid OID;
    v_auth_oid OID;
    v_service_role_oid OID;
    v_pg_db_owner_oid OID;
    v_supabase_admin_oid OID;
    v_authenticator_oid OID;
    v_dashboard_user_oid OID;
    v_permitted_rel_grantees OID[];
    v_permitted_col_grantees OID[];
    v_permitted_seq_grantees OID[];
    v_permitted_routine_grantees OID[];
    v_permitted_type_grantees OID[];
    v_permitted_public_schema_usage_grantees OID[];
    v_permitted_public_schema_create_grantees OID[];
    v_current_rolsuper BOOLEAN;
    v_self_grant_setting TEXT;
    v_search_path TEXT;
    v_effective_schemas NAME[];
    v_full_schemas NAME[];
    v_server_version_num INT;
    v_owner TEXT;
    v_rls_enabled BOOLEAN;
    v_rls_forced BOOLEAN;
    v_schema_oid OID;
    v_seq_oid OID;
    v_parent_count INT;
    v_parent_table TEXT;
    v_parent_schema TEXT;
    v_parent_relkind TEXT;
    v_parent_owner TEXT;
    v_count INT;
    v_dep_types TEXT;
    v_expected_login BOOLEAN;
    v_expected_inherit BOOLEAN;
    v_pg_authid_readable BOOLEAN;
    v_rolpassword TEXT;
    v_inbound RECORD;
    v_admin_grant_count INT;
    v_total_inbound_count INT;
    v_object_count INT;
    v_schema_bad_acl_count INT;
    v_schema_bad_dep_count INT;
    v_schema_bad_shdep_count INT;
BEGIN
    -- 1.1 Verify session identity, database name, PostgreSQL 16+ version, and hardened search_path
    IF current_user <> 'postgres' THEN
        RAISE EXCEPTION 'Migration 009 pre-flight failed: Current user must be postgres (found: %)', current_user;
    END IF;

    IF current_database() <> 'postgres' THEN
        RAISE EXCEPTION 'Migration 009 pre-flight failed: Current database must be postgres (found: %)', current_database();
    END IF;

    SELECT oid INTO v_current_db_oid FROM pg_catalog.pg_database WHERE datname = current_database();

    v_server_version_num := current_setting('server_version_num')::int;
    IF v_server_version_num < 160000 THEN
        RAISE EXCEPTION 'Migration 009 pre-flight failed: Requires PostgreSQL 16+ (found server_version_num=%)', v_server_version_num;
    END IF;

    -- Verify effective search_path does not allow schema shadowing prior to public
    v_search_path := COALESCE(current_setting('search_path', true), '');
    v_effective_schemas := pg_catalog.current_schemas(false);
    v_full_schemas := pg_catalog.current_schemas(true);

    IF v_effective_schemas IS NULL
       OR cardinality(v_effective_schemas) < 1
       OR v_effective_schemas[1] <> 'public'::name
       OR v_full_schemas IS NULL
       OR cardinality(v_full_schemas) < 2
       OR v_full_schemas[1] <> 'pg_catalog'::name
       OR v_full_schemas[2] = 'pg_temp'::name THEN
        RAISE EXCEPTION 'Migration 009 pre-flight failed: Unsafe session search_path "%" (effective=%, full=%)',
            v_search_path, v_effective_schemas, v_full_schemas;
    END IF;

    -- Check for unexpected app_*/toolforge_* namespaces or $user-shadowing schemas matching execution/app roles
    SELECT COUNT(*) INTO v_count
    FROM pg_catalog.pg_namespace n
    WHERE (
        (n.nspname LIKE 'app\_%' ESCAPE '\' OR n.nspname LIKE 'toolforge\_%' ESCAPE '\')
        AND n.nspname <> ALL(v_domain_schemas)
    ) OR n.nspname = ANY(v_reserved_user_schemas);

    IF v_count > 0 THEN
        RAISE EXCEPTION 'Migration 009 pre-flight failed: Detected % unexpected app_*/toolforge_* or role-shadowing namespaces in pg_namespace', v_count;
    END IF;

    SELECT rolsuper INTO v_current_rolsuper FROM pg_catalog.pg_roles WHERE rolname = current_user;
    v_self_grant_setting := COALESCE(current_setting('createrole_self_grant', true), '');
    IF v_self_grant_setting <> '' THEN
        RAISE NOTICE 'Migration 009 pre-flight notice: Session createrole_self_grant is "%" on PostgreSQL %. Part 2 will enforce SET LOCAL createrole_self_grant = '''' before provisioning.',
            v_self_grant_setting, current_setting('server_version');
    END IF;

    v_pg_authid_readable := has_table_privilege(current_user, 'pg_catalog.pg_authid', 'SELECT');
    IF NOT v_pg_authid_readable THEN
        RAISE NOTICE 'Migration 009 pre-flight notice: pg_catalog.pg_authid is not readable by role "%" (rolsuper=%). Part 2 enforces PASSWORD NULL unconditionally, but independent pg_authid verifier inspection requires privileged/platform audit outside this SQL script.',
            current_user, v_current_rolsuper;
    END IF;

    -- Resolve optional Supabase / cluster roles dynamically (never hardcode platform role existence)
    SELECT oid INTO v_anon_oid FROM pg_catalog.pg_roles WHERE rolname = 'anon';
    SELECT oid INTO v_auth_oid FROM pg_catalog.pg_roles WHERE rolname = 'authenticated';
    SELECT oid INTO v_service_role_oid FROM pg_catalog.pg_roles WHERE rolname = 'service_role';
    SELECT oid INTO v_pg_db_owner_oid FROM pg_catalog.pg_roles WHERE rolname = 'pg_database_owner';
    SELECT oid INTO v_supabase_admin_oid FROM pg_catalog.pg_roles WHERE rolname = 'supabase_admin';
    SELECT oid INTO v_authenticator_oid FROM pg_catalog.pg_roles WHERE rolname = 'authenticator';
    SELECT oid INTO v_dashboard_user_oid FROM pg_catalog.pg_roles WHERE rolname = 'dashboard_user';

    IF v_anon_oid IS NOT NULL THEN
        v_public_grantee_oids := array_append(v_public_grantee_oids, v_anon_oid);
    END IF;
    IF v_auth_oid IS NOT NULL THEN
        v_public_grantee_oids := array_append(v_public_grantee_oids, v_auth_oid);
    END IF;

    -- Build per-object-class permitted non-PUBLIC grantee allowlists (owner is added per-object in queries)
    v_permitted_rel_grantees := ARRAY[current_user::regrole::oid];
    v_permitted_col_grantees := ARRAY[current_user::regrole::oid];
    v_permitted_seq_grantees := ARRAY[current_user::regrole::oid];
    v_permitted_routine_grantees := ARRAY[current_user::regrole::oid];
    v_permitted_type_grantees := ARRAY[current_user::regrole::oid];

    v_permitted_public_schema_usage_grantees := ARRAY[0::oid, current_user::regrole::oid];
    v_permitted_public_schema_create_grantees := ARRAY[current_user::regrole::oid];

    IF v_service_role_oid IS NOT NULL THEN
        v_permitted_rel_grantees := array_append(v_permitted_rel_grantees, v_service_role_oid);
        v_permitted_seq_grantees := array_append(v_permitted_seq_grantees, v_service_role_oid);
        v_permitted_routine_grantees := array_append(v_permitted_routine_grantees, v_service_role_oid);
        v_permitted_type_grantees := array_append(v_permitted_type_grantees, v_service_role_oid);
        v_permitted_public_schema_usage_grantees := array_append(v_permitted_public_schema_usage_grantees, v_service_role_oid);
    END IF;
    IF v_anon_oid IS NOT NULL THEN
        v_permitted_public_schema_usage_grantees := array_append(v_permitted_public_schema_usage_grantees, v_anon_oid);
    END IF;
    IF v_auth_oid IS NOT NULL THEN
        v_permitted_public_schema_usage_grantees := array_append(v_permitted_public_schema_usage_grantees, v_auth_oid);
    END IF;
    IF v_pg_db_owner_oid IS NOT NULL THEN
        v_permitted_public_schema_usage_grantees := array_append(v_permitted_public_schema_usage_grantees, v_pg_db_owner_oid);
        v_permitted_public_schema_create_grantees := array_append(v_permitted_public_schema_create_grantees, v_pg_db_owner_oid);
    END IF;
    IF v_supabase_admin_oid IS NOT NULL THEN
        v_permitted_public_schema_usage_grantees := array_append(v_permitted_public_schema_usage_grantees, v_supabase_admin_oid);
        v_permitted_public_schema_create_grantees := array_append(v_permitted_public_schema_create_grantees, v_supabase_admin_oid);
    END IF;
    IF v_authenticator_oid IS NOT NULL THEN
        v_permitted_public_schema_usage_grantees := array_append(v_permitted_public_schema_usage_grantees, v_authenticator_oid);
    END IF;
    IF v_dashboard_user_oid IS NOT NULL THEN
        v_permitted_public_schema_usage_grantees := array_append(v_permitted_public_schema_usage_grantees, v_dashboard_user_oid);
    END IF;

    SELECT COALESCE(array_agg(oid), ARRAY[]::oid[])
    INTO v_existing_role_oids
    FROM pg_catalog.pg_roles
    WHERE rolname = ANY(v_target_roles);

    -- 1.2 Verify all 21 application tables + public.schema_migrations exist, are owned by postgres,
    --     and schema_migrations has RLS enabled (not FORCE) with zero pre-existing policies
    FOREACH v_table IN ARRAY v_target_tables LOOP
        SELECT pg_get_userbyid(c.relowner)
        INTO v_owner
        FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = v_table
          AND c.relkind = 'r';

        IF v_owner IS NULL THEN
            RAISE EXCEPTION 'Migration 009 pre-flight failed: Required public table public.% does not exist', v_table;
        END IF;

        IF v_owner <> 'postgres' THEN
            RAISE EXCEPTION 'Migration 009 pre-flight failed: Table public.% is owned by % (expected: postgres)', v_table, v_owner;
        END IF;
    END LOOP;

    SELECT pg_get_userbyid(c.relowner), c.relrowsecurity, c.relforcerowsecurity
    INTO v_owner, v_rls_enabled, v_rls_forced
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'schema_migrations'
      AND c.relkind = 'r';

    IF v_owner IS NULL THEN
        RAISE EXCEPTION 'Migration 009 pre-flight failed: Required tracking table public.schema_migrations does not exist';
    END IF;
    IF v_owner <> 'postgres' THEN
        RAISE EXCEPTION 'Migration 009 pre-flight failed: Table public.schema_migrations is owned by % (expected: postgres)', v_owner;
    END IF;
    IF v_rls_enabled IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'Migration 009 pre-flight failed: public.schema_migrations must have relrowsecurity=TRUE (Migration 008 precondition not met; found: %)', v_rls_enabled;
    END IF;
    IF v_rls_forced IS TRUE THEN
        RAISE EXCEPTION 'Migration 009 pre-flight failed: public.schema_migrations must have relforcerowsecurity=FALSE';
    END IF;

    SELECT COUNT(*) INTO v_count
    FROM pg_catalog.pg_policy pol
    WHERE pol.polrelid = 'public.schema_migrations'::regclass;
    IF v_count > 0 THEN
        RAISE EXCEPTION 'Migration 009 pre-flight failed: public.schema_migrations already has % unexpected RLS policies pre-009', v_count;
    END IF;

    -- Verify zero pre-existing objects across ownership catalogs are already owned by any toolforge_* role
    -- (excluding empty pre-validated domain schemas checked explicitly in 1.4)
    IF cardinality(v_existing_role_oids) > 0 THEN
        SELECT COUNT(*) INTO v_count
        FROM pg_catalog.pg_class c
        WHERE c.relowner = ANY(v_existing_role_oids);
        IF v_count > 0 THEN
            RAISE EXCEPTION 'Migration 009 pre-flight failed: Found % existing relations in pg_class already owned by toolforge_* roles', v_count;
        END IF;

        SELECT COUNT(*) INTO v_count
        FROM pg_catalog.pg_type t
        WHERE t.typowner = ANY(v_existing_role_oids);
        IF v_count > 0 THEN
            RAISE EXCEPTION 'Migration 009 pre-flight failed: Found % existing types in pg_type already owned by toolforge_* roles', v_count;
        END IF;

        SELECT COUNT(*) INTO v_count
        FROM pg_catalog.pg_proc p
        WHERE p.proowner = ANY(v_existing_role_oids);
        IF v_count > 0 THEN
            RAISE EXCEPTION 'Migration 009 pre-flight failed: Found % existing routines in pg_proc already owned by toolforge_* roles', v_count;
        END IF;

        SELECT COUNT(*) INTO v_count
        FROM pg_catalog.pg_namespace n
        WHERE n.nspowner = ANY(v_existing_role_oids)
          AND n.nspname <> ALL(v_domain_schemas);
        IF v_count > 0 THEN
            RAISE EXCEPTION 'Migration 009 pre-flight failed: Found % unexpected namespaces in pg_namespace already owned by toolforge_* roles', v_count;
        END IF;

        SELECT COUNT(*) INTO v_count
        FROM pg_catalog.pg_extension e
        WHERE e.extowner = ANY(v_existing_role_oids);
        IF v_count > 0 THEN
            RAISE EXCEPTION 'Migration 009 pre-flight failed: Found % extensions in pg_extension already owned by toolforge_* roles', v_count;
        END IF;
    END IF;

    -- 1.3 Verify all 3 target sequences exist, are owned by postgres, and verify PG 16 pg_depend table link semantics
    FOR v_seq_spec IN
        SELECT * FROM (
            VALUES
                ('categories_id_seq', 'categories'),
                ('favorites_id_seq', 'favorites'),
                ('user_credits_id_seq', 'user_credits')
        ) AS s(seq_name, expected_table)
    LOOP
        SELECT c.oid, pg_get_userbyid(c.relowner)
        INTO v_seq_oid, v_owner
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = v_seq_spec.seq_name
          AND c.relkind = 'S';

        IF v_seq_oid IS NULL THEN
            RAISE EXCEPTION 'Migration 009 pre-flight failed: Required sequence public.% does not exist', v_seq_spec.seq_name;
        END IF;

        IF v_owner <> 'postgres' THEN
            RAISE EXCEPTION 'Migration 009 pre-flight failed: Sequence public.% is owned by % (expected: postgres)', v_seq_spec.seq_name, v_owner;
        END IF;

        SELECT COUNT(*) INTO v_parent_count
        FROM pg_depend d
        WHERE d.classid = 'pg_class'::regclass
          AND d.objid = v_seq_oid
          AND d.refclassid = 'pg_class'::regclass
          AND d.deptype IN ('a', 'i');

        IF v_parent_count > 1 THEN
            RAISE EXCEPTION 'Migration 009 pre-flight failed: Sequence public.% has % unexpected pg_depend table links (expected: at most 1)', v_seq_spec.seq_name, v_parent_count;
        ELSIF v_parent_count = 1 THEN
            v_parent_schema := NULL;
            v_parent_table := NULL;
            v_parent_relkind := NULL;
            v_parent_owner := NULL;

            SELECT n.nspname, c.relname, c.relkind, pg_get_userbyid(c.relowner)
            INTO v_parent_schema, v_parent_table, v_parent_relkind, v_parent_owner
            FROM pg_catalog.pg_depend d
            JOIN pg_catalog.pg_class c ON c.oid = d.refobjid
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE d.classid = 'pg_class'::regclass
              AND d.objid = v_seq_oid
              AND d.refclassid = 'pg_class'::regclass
              AND d.deptype IN ('a', 'i');

            IF v_parent_table IS NULL OR v_parent_schema IS NULL THEN
                RAISE EXCEPTION 'Migration 009 pre-flight failed: Sequence public.% has 1 dependency link, but parent catalog lookup failed (missing pg_class or pg_namespace record)',
                    v_seq_spec.seq_name;
            END IF;

            IF v_parent_relkind NOT IN ('r', 'p') THEN
                RAISE EXCEPTION 'Migration 009 pre-flight failed: Parent object %.% of sequence public.% has invalid relkind "%" (expected: "r" or "p")',
                    v_parent_schema, v_parent_table, v_seq_spec.seq_name, v_parent_relkind;
            END IF;

            IF v_parent_schema IS DISTINCT FROM 'public' OR v_parent_table IS DISTINCT FROM v_seq_spec.expected_table THEN
                RAISE EXCEPTION 'Migration 009 pre-flight failed: Sequence public.% is linked to %.% (expected: public.%)',
                    v_seq_spec.seq_name, v_parent_schema, v_parent_table, v_seq_spec.expected_table;
            END IF;

            IF v_parent_owner IS DISTINCT FROM 'postgres' THEN
                RAISE EXCEPTION 'Migration 009 pre-flight failed: Parent table public.% of sequence % is owned by "%" (expected: postgres)',
                    v_parent_table, v_seq_spec.seq_name, v_parent_owner;
            END IF;
        END IF;
    END LOOP;

    -- 1.4 Fail-closed pre-flight of the 4 domain schemas (must NOT silently adopt unverified or rogue schemas)
    FOR v_schema_spec IN
        SELECT * FROM (
            VALUES
                ('app_identity', 'toolforge_id_owner'),
                ('app_finance', 'toolforge_fin_owner'),
                ('app_execution', 'toolforge_exec_owner'),
                ('app_recovery', 'toolforge_rec_owner')
        ) AS d(schema_name, expected_owner)
    LOOP
        SELECT n.oid, pg_get_userbyid(n.nspowner)
        INTO v_schema_oid, v_owner
        FROM pg_catalog.pg_namespace n
        WHERE n.nspname = v_schema_spec.schema_name;

        IF v_schema_oid IS NOT NULL THEN
            -- A. Ownership must strictly equal designated domain owner (reject postgres-owned or foreign pre-existing schema)
            IF v_owner <> v_schema_spec.expected_owner THEN
                RAISE EXCEPTION 'Migration 009 pre-flight failed: Pre-existing domain schema "%" is owned by "%" (expected: "%"); refusing silent adoption',
                    v_schema_spec.schema_name, v_owner, v_schema_spec.expected_owner;
            END IF;

            -- B. Schema contents must be completely empty across all 15 namespace-scoped catalogs
            SELECT (
                (SELECT COUNT(*) FROM pg_catalog.pg_class WHERE relnamespace = v_schema_oid) +
                (SELECT COUNT(*) FROM pg_catalog.pg_proc WHERE pronamespace = v_schema_oid) +
                (SELECT COUNT(*) FROM pg_catalog.pg_type WHERE typnamespace = v_schema_oid) +
                (SELECT COUNT(*) FROM pg_catalog.pg_operator WHERE oprnamespace = v_schema_oid) +
                (SELECT COUNT(*) FROM pg_catalog.pg_opclass WHERE opcnamespace = v_schema_oid) +
                (SELECT COUNT(*) FROM pg_catalog.pg_opfamily WHERE opfnamespace = v_schema_oid) +
                (SELECT COUNT(*) FROM pg_catalog.pg_conversion WHERE connamespace = v_schema_oid) +
                (SELECT COUNT(*) FROM pg_catalog.pg_collation WHERE collnamespace = v_schema_oid) +
                (SELECT COUNT(*) FROM pg_catalog.pg_ts_config WHERE cfgnamespace = v_schema_oid) +
                (SELECT COUNT(*) FROM pg_catalog.pg_ts_dict WHERE dictnamespace = v_schema_oid) +
                (SELECT COUNT(*) FROM pg_catalog.pg_ts_parser WHERE prsnamespace = v_schema_oid) +
                (SELECT COUNT(*) FROM pg_catalog.pg_ts_template WHERE tmplnamespace = v_schema_oid) +
                (SELECT COUNT(*) FROM pg_catalog.pg_statistic_ext WHERE stxnamespace = v_schema_oid) +
                (SELECT COUNT(*) FROM pg_catalog.pg_extension WHERE extnamespace = v_schema_oid) +
                (SELECT COUNT(*) FROM pg_catalog.pg_default_acl WHERE defaclnamespace = v_schema_oid)
            ) INTO v_object_count;

            IF v_object_count > 0 THEN
                RAISE EXCEPTION 'Migration 009 pre-flight failed: Pre-existing domain schema "%" contains % object/statistics/default-ACL entries',
                    v_schema_spec.schema_name, v_object_count;
            END IF;

            -- C. Schema ACLs must grant privileges only to expected_owner with is_grantable = FALSE (no PUBLIC, anon, authenticated, or foreign grantees pre-009)
            SELECT COUNT(*) INTO v_schema_bad_acl_count
            FROM pg_catalog.pg_namespace n,
                 aclexplode(COALESCE(n.nspacl, acldefault('n'::"char", n.nspowner))) a
            WHERE n.oid = v_schema_oid
              AND (a.grantee <> n.nspowner OR a.is_grantable);

            IF v_schema_bad_acl_count > 0 THEN
                RAISE EXCEPTION 'Migration 009 pre-flight failed: Pre-existing domain schema "%" has % unauthorized or grantable ACL grants',
                    v_schema_spec.schema_name, v_schema_bad_acl_count;
            END IF;

            -- D. Schema dependencies in pg_depend and pg_shdepend must contain no unexpected links
            SELECT COUNT(*) INTO v_schema_bad_dep_count
            FROM pg_catalog.pg_depend d
            WHERE (d.classid = 'pg_namespace'::regclass AND d.objid = v_schema_oid)
               OR (d.refclassid = 'pg_namespace'::regclass AND d.refobjid = v_schema_oid);

            IF v_schema_bad_dep_count > 0 THEN
                RAISE EXCEPTION 'Migration 009 pre-flight failed: Pre-existing domain schema "%" has % unexpected entries in pg_depend',
                    v_schema_spec.schema_name, v_schema_bad_dep_count;
            END IF;

            SELECT COUNT(*) INTO v_schema_bad_shdep_count
            FROM pg_catalog.pg_shdepend s
            WHERE s.classid = 'pg_namespace'::regclass
              AND s.objid = v_schema_oid
              AND NOT (
                  s.dbid = v_current_db_oid
                  AND s.deptype = 'o'
                  AND s.refclassid = 'pg_authid'::regclass
                  AND pg_get_userbyid(s.refobjid) = v_schema_spec.expected_owner
              );

            IF v_schema_bad_shdep_count > 0 THEN
                RAISE EXCEPTION 'Migration 009 pre-flight failed: Pre-existing domain schema "%" has % unexpected entries in pg_shdepend',
                    v_schema_spec.schema_name, v_schema_bad_shdep_count;
            END IF;
        END IF;
    END LOOP;

    -- 1.5 Pre-audit any pre-existing ToolForge roles
    FOREACH v_role_name IN ARRAY v_target_roles LOOP
        SELECT oid INTO v_role_oid FROM pg_catalog.pg_roles WHERE rolname = v_role_name;

        IF v_role_oid IS NOT NULL THEN
            v_expected_login := v_role_name IN ('toolforge_migrator', 'toolforge_app', 'toolforge_recovery', 'toolforge_signer');
            v_expected_inherit := (v_role_name = 'toolforge_migrator');

            -- A. Strict role attribute check (privileges, login/inherit mode, connection limit, expiration, session GUCs)
            SELECT * INTO v_role FROM pg_catalog.pg_roles WHERE oid = v_role_oid;

            IF v_role.rolsuper OR v_role.rolbypassrls OR v_role.rolcreatedb OR v_role.rolcreaterole THEN
                RAISE EXCEPTION 'Migration 009 pre-flight failed: Pre-existing role % has elevated privileges (super=%, bypassrls=%, createdb=%, createrole=%)',
                    v_role_name, v_role.rolsuper, v_role.rolbypassrls, v_role.rolcreatedb, v_role.rolcreaterole;
            END IF;

            IF v_role.rolcanlogin IS DISTINCT FROM v_expected_login THEN
                RAISE EXCEPTION 'Migration 009 pre-flight failed: Pre-existing role % has rolcanlogin=% (expected: %)',
                    v_role_name, v_role.rolcanlogin, v_expected_login;
            END IF;

            IF v_role.rolinherit IS DISTINCT FROM v_expected_inherit THEN
                RAISE EXCEPTION 'Migration 009 pre-flight failed: Pre-existing role % has rolinherit=% (expected: %)',
                    v_role_name, v_role.rolinherit, v_expected_inherit;
            END IF;

            IF v_role.rolconnlimit <> -1 THEN
                RAISE EXCEPTION 'Migration 009 pre-flight failed: Pre-existing role % has rolconnlimit=% (expected: -1)',
                    v_role_name, v_role.rolconnlimit;
            END IF;

            IF v_role.rolvaliduntil IS NOT NULL THEN
                RAISE EXCEPTION 'Migration 009 pre-flight failed: Pre-existing role % has unexpected rolvaliduntil=%',
                    v_role_name, v_role.rolvaliduntil;
            END IF;

            IF v_role.rolconfig IS NOT NULL THEN
                RAISE EXCEPTION 'Migration 009 pre-flight failed: Pre-existing role % has unexpected rolconfig GUC overrides',
                    v_role_name;
            END IF;

            -- B. Password verifier check via pg_authid (only when readable; limitation logged in 1.1 & 9.6)
            IF v_pg_authid_readable THEN
                SELECT rolpassword INTO v_rolpassword FROM pg_catalog.pg_authid WHERE oid = v_role_oid;
                IF v_rolpassword IS NOT NULL THEN
                    RAISE EXCEPTION 'Migration 009 pre-flight failed: Pre-existing role % retains a non-null password verifier in pg_authid',
                        v_role_name;
                END IF;
            END IF;

            -- C. Outbound membership check: ZERO outbound memberships permitted across ANY role in cluster
            SELECT COUNT(*) INTO v_count
            FROM pg_catalog.pg_auth_members m
            WHERE m.member = v_role_oid;

            IF v_count > 0 THEN
                RAISE EXCEPTION 'Migration 009 pre-flight failed: Pre-existing role % has % unexpected outbound role memberships',
                    v_role_name, v_count;
            END IF;

            -- D. Inbound membership check: do not guess Supabase catalog state; inspect exact tuples and fail closed on any unexpected membership
            v_admin_grant_count := 0;
            v_total_inbound_count := 0;
            FOR v_inbound IN
                SELECT
                    rm.rolname AS member_name,
                    rg.rolname AS grantor_name,
                    rg.rolsuper AS grantor_super,
                    m.admin_option,
                    m.inherit_option,
                    m.set_option
                FROM pg_catalog.pg_auth_members m
                JOIN pg_catalog.pg_roles rm ON rm.oid = m.member
                JOIN pg_catalog.pg_roles rg ON rg.oid = m.grantor
                WHERE m.roleid = v_role_oid
            LOOP
                v_total_inbound_count := v_total_inbound_count + 1;

                IF v_inbound.member_name <> 'postgres' THEN
                    RAISE EXCEPTION 'Migration 009 pre-flight failed: Pre-existing role % has unauthorized member "%" (grantor: "%")',
                        v_role_name, v_inbound.member_name, v_inbound.grantor_name;
                END IF;

                IF v_inbound.grantor_name = 'postgres' THEN
                    RAISE EXCEPTION 'Migration 009 pre-flight failed: Pre-existing role % has lingering grantor=postgres membership tuple',
                        v_role_name;
                END IF;

                IF v_inbound.inherit_option OR v_inbound.set_option THEN
                    RAISE EXCEPTION 'Migration 009 pre-flight failed: Pre-existing role % has unexpected membership options on member "%" (inherit=%, set=%)',
                        v_role_name, v_inbound.member_name, v_inbound.inherit_option, v_inbound.set_option;
                END IF;

                IF v_inbound.admin_option AND v_inbound.grantor_super AND v_inbound.grantor_name <> 'postgres' THEN
                    v_admin_grant_count := v_admin_grant_count + 1;
                ELSE
                    RAISE EXCEPTION 'Migration 009 pre-flight failed: Pre-existing role % has unrecognized inbound membership tuple (member=%, grantor=%, grantor_super=%, admin=%, inherit=%, set=%)',
                        v_role_name, v_inbound.member_name, v_inbound.grantor_name, v_inbound.grantor_super,
                        v_inbound.admin_option, v_inbound.inherit_option, v_inbound.set_option;
                END IF;
            END LOOP;

            IF NOT v_current_rolsuper AND (v_admin_grant_count <> 1 OR v_total_inbound_count <> 1) THEN
                RAISE EXCEPTION 'Migration 009 pre-flight failed: Non-superuser postgres requires exact 1 Type A ADMIN membership tuple on pre-existing role % (admin_count=%, total=%)',
                    v_role_name, v_admin_grant_count, v_total_inbound_count;
            END IF;

            -- E. Cluster-wide pg_shdepend check for pg_authid dependencies in PostgreSQL 16+:
            --    Documented refclassid='pg_authid' deptypes: 'o' (SHARED_DEPENDENCY_OWNER), 'a' (SHARED_DEPENDENCY_ACL),
            --    'i' (SHARED_DEPENDENCY_INITACL), 'r' (SHARED_DEPENDENCY_POLICY); 'p' (SHARED_DEPENDENCY_PIN) applies to
            --    initdb-pinned system objects (dbid=0,classid=0,objid=0), and 't' (SHARED_DEPENDENCY_TABLESPACE) references
            --    pg_tablespace rather than pg_authid. Any deptype other than an authorized current-DB domain schema 'o' fails closed.
            SELECT COUNT(*), string_agg(DISTINCT s.deptype::text, ',')
            INTO v_count, v_dep_types
            FROM pg_catalog.pg_shdepend s
            LEFT JOIN pg_catalog.pg_namespace ns
              ON s.classid = 'pg_namespace'::regclass
             AND s.objid = ns.oid
            WHERE s.refclassid = 'pg_authid'::regclass
              AND s.refobjid = v_role_oid
              AND NOT (
                  s.dbid = v_current_db_oid
                  AND s.deptype = 'o'
                  AND s.classid = 'pg_namespace'::regclass
                  AND (
                      (v_role_name = 'toolforge_id_owner' AND ns.nspname = 'app_identity') OR
                      (v_role_name = 'toolforge_fin_owner' AND ns.nspname = 'app_finance') OR
                      (v_role_name = 'toolforge_exec_owner' AND ns.nspname = 'app_execution') OR
                      (v_role_name = 'toolforge_rec_owner' AND ns.nspname = 'app_recovery')
                  )
              );

            IF v_count > 0 THEN
                RAISE EXCEPTION 'Migration 009 pre-flight failed: Pre-existing role % has % unexpected pg_shdepend entries (deptypes: %)',
                    v_role_name, v_count, v_dep_types;
            END IF;
        END IF;
    END LOOP;

    -- 1.6 Complete Catalog-Aware Per-Object-Class ACL & Grant-Option Audit
    -- Enforce zero grants to any pre-existing toolforge_* role across the entire cluster AND enforce explicit
    -- per-object-class grantee allowlists across public and app_* (handling PUBLIC=0::oid and is_grantable independently).
    IF cardinality(v_existing_role_oids) > 0 THEN
        SELECT COUNT(*) INTO v_count
        FROM pg_catalog.pg_class c,
             aclexplode(COALESCE(c.relacl, acldefault(CASE WHEN c.relkind = 'S' THEN 's'::"char" ELSE 'r'::"char" END, c.relowner))) a
        WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
          AND a.grantee = ANY(v_existing_role_oids);

        IF v_count > 0 THEN
            RAISE EXCEPTION 'Migration 009 pre-flight failed: Found % pre-existing pg_class relation/sequence ACL grants to toolforge_* roles', v_count;
        END IF;

        SELECT COUNT(*) INTO v_count
        FROM pg_catalog.pg_attribute att,
             aclexplode(att.attacl) a
        WHERE att.attnum > 0
          AND NOT att.attisdropped
          AND att.attacl IS NOT NULL
          AND a.grantee = ANY(v_existing_role_oids);

        IF v_count > 0 THEN
            RAISE EXCEPTION 'Migration 009 pre-flight failed: Found % pre-existing column ACL grants to toolforge_* roles', v_count;
        END IF;

        SELECT COUNT(*) INTO v_count
        FROM pg_catalog.pg_namespace n,
             aclexplode(COALESCE(n.nspacl, acldefault('n'::"char", n.nspowner))) a
        WHERE n.nspname <> ALL(v_domain_schemas)
          AND a.grantee = ANY(v_existing_role_oids);

        IF v_count > 0 THEN
            RAISE EXCEPTION 'Migration 009 pre-flight failed: Found % pre-existing schema ACL grants to toolforge_* roles', v_count;
        END IF;

        SELECT COUNT(*) INTO v_count
        FROM pg_catalog.pg_proc p,
             aclexplode(COALESCE(p.proacl, acldefault('f'::"char", p.proowner))) a
        WHERE a.grantee = ANY(v_existing_role_oids);

        IF v_count > 0 THEN
            RAISE EXCEPTION 'Migration 009 pre-flight failed: Found % pre-existing routine ACL grants to toolforge_* roles', v_count;
        END IF;

        SELECT COUNT(*) INTO v_count
        FROM pg_catalog.pg_default_acl d
        WHERE d.defaclrole = ANY(v_existing_role_oids)
           OR EXISTS (
               SELECT 1 FROM aclexplode(d.defaclacl) a
               WHERE a.grantee = ANY(v_existing_role_oids)
           );

        IF v_count > 0 THEN
            RAISE EXCEPTION 'Migration 009 pre-flight failed: Found % pre-existing pg_default_acl entries referencing toolforge_* roles', v_count;
        END IF;

        SELECT COUNT(*) INTO v_count
        FROM pg_catalog.pg_type t,
             aclexplode(COALESCE(t.typacl, acldefault('T'::"char", t.typowner))) a
        WHERE t.typrelid = 0
          AND t.typelem = 0
          AND a.grantee = ANY(v_existing_role_oids);

        IF v_count > 0 THEN
            RAISE EXCEPTION 'Migration 009 pre-flight failed: Found % pre-existing pg_type ACL grants to toolforge_* roles', v_count;
        END IF;

        SELECT (
            (SELECT COUNT(*) FROM pg_catalog.pg_database db, aclexplode(COALESCE(db.datacl, acldefault('d'::"char", db.datdba))) a WHERE a.grantee = ANY(v_existing_role_oids)) +
            (SELECT COUNT(*) FROM pg_catalog.pg_language l, aclexplode(COALESCE(l.lanacl, acldefault('l'::"char", l.lanowner))) a WHERE a.grantee = ANY(v_existing_role_oids)) +
            (SELECT COUNT(*) FROM pg_catalog.pg_tablespace ts, aclexplode(COALESCE(ts.spcacl, acldefault('t'::"char", ts.spcowner))) a WHERE a.grantee = ANY(v_existing_role_oids)) +
            (SELECT COUNT(*) FROM pg_catalog.pg_foreign_data_wrapper fdw, aclexplode(COALESCE(fdw.fdwacl, acldefault('F'::"char", fdw.fdwowner))) a WHERE a.grantee = ANY(v_existing_role_oids)) +
            (SELECT COUNT(*) FROM pg_catalog.pg_foreign_server srv, aclexplode(COALESCE(srv.srvacl, acldefault('S'::"char", srv.srvowner))) a WHERE a.grantee = ANY(v_existing_role_oids)) +
            (SELECT COUNT(*) FROM pg_catalog.pg_parameter_acl pa, aclexplode(pa.paracl) a WHERE pa.paracl IS NOT NULL AND a.grantee = ANY(v_existing_role_oids))
        ) INTO v_count;

        IF v_count > 0 THEN
            RAISE EXCEPTION 'Migration 009 pre-flight failed: Found % pre-existing cluster/FDW/parameter ACL grants to toolforge_* roles', v_count;
        END IF;
    END IF;

    -- G. Complete allowlist audit across public and domain schemas (ALL grantees, grant options, and PUBLIC=0::oid)
    -- 1) Non-extension relations (tables, partitioned tables, views, matviews, foreign tables)
    SELECT c.relname, a.grantee, a.privilege_type, a.is_grantable
    INTO v_bad_acl
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace,
         aclexplode(COALESCE(c.relacl, acldefault('r'::"char", c.relowner))) a
    WHERE n.nspname = ANY(ARRAY['public'] || v_domain_schemas)
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND NOT EXISTS (
          SELECT 1 FROM pg_catalog.pg_depend dep
          WHERE dep.classid = 'pg_class'::regclass AND dep.objid = c.oid AND dep.deptype = 'e'
      )
      AND (
          a.grantee = 0::oid
          OR a.is_grantable
          OR (a.grantee <> c.relowner AND NOT (a.grantee = ANY(v_permitted_rel_grantees)))
      )
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION 'Migration 009 pre-flight failed: Unauthorized relation ACL on "%" (grantee_oid=%, privilege=%, grantable=%)',
            v_bad_acl.relname, v_bad_acl.grantee, v_bad_acl.privilege_type, v_bad_acl.is_grantable;
    END IF;

    -- Explicitly verify the 22 known public tables hold zero PUBLIC/anon/authenticated grants
    SELECT COUNT(*) INTO v_count
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace,
         aclexplode(COALESCE(c.relacl, acldefault('r'::"char", c.relowner))) a
    WHERE n.nspname = 'public'
      AND c.relname = ANY(v_all_public_tables)
      AND a.grantee = ANY(v_public_grantee_oids);

    IF v_count > 0 THEN
        RAISE EXCEPTION 'Migration 009 pre-flight failed: Found % privileges granted to PUBLIC/anon/authenticated on the 22 tracked public tables', v_count;
    END IF;

    -- 2) Column-level ACLs (pg_attribute.attacl) across public and domain schemas
    SELECT c.relname || '.' || att.attname AS target_col, a.grantee, a.privilege_type, a.is_grantable
    INTO v_bad_acl
    FROM pg_catalog.pg_attribute att
    JOIN pg_catalog.pg_class c ON c.oid = att.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace,
         aclexplode(att.attacl) a
    WHERE n.nspname = ANY(ARRAY['public'] || v_domain_schemas)
      AND att.attnum > 0
      AND NOT att.attisdropped
      AND att.attacl IS NOT NULL
      AND (
          a.grantee = 0::oid
          OR a.is_grantable
          OR (a.grantee <> c.relowner AND NOT (a.grantee = ANY(v_permitted_col_grantees)))
      )
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION 'Migration 009 pre-flight failed: Unauthorized column ACL on "%" (grantee_oid=%, privilege=%, grantable=%)',
            v_bad_acl.target_col, v_bad_acl.grantee, v_bad_acl.privilege_type, v_bad_acl.is_grantable;
    END IF;

    -- 3) Sequence ACLs (c.relkind = 'S') across public and domain schemas
    SELECT c.relname, a.grantee, a.privilege_type, a.is_grantable
    INTO v_bad_acl
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace,
         aclexplode(COALESCE(c.relacl, acldefault('s'::"char", c.relowner))) a
    WHERE n.nspname = ANY(ARRAY['public'] || v_domain_schemas)
      AND c.relkind = 'S'
      AND NOT EXISTS (
          SELECT 1 FROM pg_catalog.pg_depend dep
          WHERE dep.classid = 'pg_class'::regclass AND dep.objid = c.oid AND dep.deptype = 'e'
      )
      AND (
          a.grantee = 0::oid
          OR a.is_grantable
          OR (a.grantee <> c.relowner AND NOT (a.grantee = ANY(v_permitted_seq_grantees)))
      )
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION 'Migration 009 pre-flight failed: Unauthorized sequence ACL on "%" (grantee_oid=%, privilege=%, grantable=%)',
            v_bad_acl.relname, v_bad_acl.grantee, v_bad_acl.privilege_type, v_bad_acl.is_grantable;
    END IF;

    -- 4) Schema public ACLs: PUBLIC may at most hold USAGE (never CREATE); only permitted non-grantable roles allowed
    SELECT a.grantee, a.privilege_type, a.is_grantable
    INTO v_bad_acl
    FROM pg_catalog.pg_namespace n,
         aclexplode(COALESCE(n.nspacl, acldefault('n'::"char", n.nspowner))) a
    WHERE n.nspname = 'public'
      AND (
          a.is_grantable
          OR (a.grantee = 0::oid AND a.privilege_type <> 'USAGE')
          OR (a.privilege_type = 'CREATE' AND a.grantee <> n.nspowner AND NOT (a.grantee = ANY(v_permitted_public_schema_create_grantees)))
          OR (a.privilege_type <> 'CREATE' AND a.grantee <> n.nspowner AND NOT (a.grantee = ANY(v_permitted_public_schema_usage_grantees)))
      )
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION 'Migration 009 pre-flight failed: Unauthorized schema ACL on public (grantee_oid=%, privilege=%, grantable=%)',
            v_bad_acl.grantee, v_bad_acl.privilege_type, v_bad_acl.is_grantable;
    END IF;

    -- 5) Routine ACLs in public and domain schemas (non-extension user routines: zero PUBLIC, zero unexpected grantees, zero grant options)
    SELECT p.proname, a.grantee, a.privilege_type, a.is_grantable
    INTO v_bad_acl
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace,
         aclexplode(COALESCE(p.proacl, acldefault('f'::"char", p.proowner))) a
    WHERE n.nspname = ANY(ARRAY['public'] || v_domain_schemas)
      AND NOT EXISTS (
          SELECT 1 FROM pg_catalog.pg_depend dep
          WHERE dep.classid = 'pg_proc'::regclass
            AND dep.objid = p.oid
            AND dep.deptype = 'e'
      )
      AND (
          a.grantee = 0::oid
          OR a.is_grantable
          OR (a.grantee <> p.proowner AND NOT (a.grantee = ANY(v_permitted_routine_grantees)))
      )
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION 'Migration 009 pre-flight failed: Unauthorized routine ACL on "%" (grantee_oid=%, privilege=%, grantable=%)',
            v_bad_acl.proname, v_bad_acl.grantee, v_bad_acl.privilege_type, v_bad_acl.is_grantable;
    END IF;

    -- 6) Type ACLs in public and domain schemas (standalone user types/domains/enums: typrelid=0 AND typelem=0, non-extension)
    SELECT t.typname, a.grantee, a.privilege_type, a.is_grantable
    INTO v_bad_acl
    FROM pg_catalog.pg_type t
    JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace,
         aclexplode(COALESCE(t.typacl, acldefault('T'::"char", t.typowner))) a
    WHERE n.nspname = ANY(ARRAY['public'] || v_domain_schemas)
      AND t.typrelid = 0
      AND t.typelem = 0
      AND NOT EXISTS (
          SELECT 1 FROM pg_catalog.pg_depend dep
          WHERE dep.classid = 'pg_type'::regclass
            AND dep.objid = t.oid
            AND dep.deptype = 'e'
      )
      AND (
          a.grantee = 0::oid
          OR a.is_grantable
          OR (a.grantee <> t.typowner AND NOT (a.grantee = ANY(v_permitted_type_grantees)))
      )
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION 'Migration 009 pre-flight failed: Unauthorized standalone type ACL on "%" (grantee_oid=%, privilege=%, grantable=%)',
            v_bad_acl.typname, v_bad_acl.grantee, v_bad_acl.privilege_type, v_bad_acl.is_grantable;
    END IF;

    -- 7) Default ACLs (pg_default_acl): fail closed on PUBLIC, anon, authenticated, grant options,
    --    any app_* defaults, or any unexpected grantee on postgres-owned / public-scoped defaults.
    SELECT COALESCE(n.nspname, '<global>') AS schema_name,
           pg_get_userbyid(d.defaclrole) AS defacl_owner,
           d.defaclobjtype,
           a.grantee,
           a.privilege_type,
           a.is_grantable
    INTO v_bad_acl
    FROM pg_catalog.pg_default_acl d
    LEFT JOIN pg_catalog.pg_namespace n ON n.oid = d.defaclnamespace,
         aclexplode(d.defaclacl) a
    WHERE n.nspname = ANY(v_domain_schemas)
       OR (
           (d.defaclrole = 'postgres'::regrole OR d.defaclrole = ANY(v_existing_role_oids) OR n.nspname = 'public')
           AND (
               a.grantee = 0::oid
               OR a.grantee = ANY(v_public_grantee_oids)
               OR a.is_grantable
               OR (a.grantee <> d.defaclrole AND (v_service_role_oid IS NULL OR a.grantee <> v_service_role_oid))
           )
       )
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION 'Migration 009 pre-flight failed: Unauthorized pg_default_acl (schema=%, owner=%, objtype=%, grantee_oid=%, priv=%, grantable=%)',
            v_bad_acl.schema_name, v_bad_acl.defacl_owner, v_bad_acl.defaclobjtype,
            v_bad_acl.grantee, v_bad_acl.privilege_type, v_bad_acl.is_grantable;
    END IF;

    RAISE NOTICE 'Migration 009 pre-flight assertions passed successfully.';
END $$;

-- ----------------------------------------------------------------------------
-- Part 2: Idempotent Role Provisioning (Unconditional PASSWORD NULL, zero self-grants)
-- ----------------------------------------------------------------------------
-- Suppress PostgreSQL 16 createrole_self_grant locally in this transaction so CREATE ROLE
-- does not attach automatic grantor=CURRENT_USER INHERIT/SET self-grants onto runtime roles
-- (toolforge_app, toolforge_recovery, toolforge_signer) or pre-seed unexpected SET memberships.
SET LOCAL createrole_self_grant = '';

DO $$
BEGIN
    IF COALESCE(current_setting('createrole_self_grant', true), '') <> '' THEN
        RAISE EXCEPTION 'Migration 009 Part 2 failed: Unable to clear transaction-local createrole_self_grant (found: %)',
            current_setting('createrole_self_grant', true);
    END IF;

    -- 2.1 toolforge_migrator: LOGIN, INHERIT, PASSWORD NULL, CONNECTION LIMIT -1
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'toolforge_migrator') THEN
        CREATE ROLE toolforge_migrator WITH LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT -1 PASSWORD NULL;
    ELSE
        ALTER ROLE toolforge_migrator WITH LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT -1 PASSWORD NULL;
    END IF;

    -- 2.2 toolforge_app: LOGIN, NOINHERIT, PASSWORD NULL, CONNECTION LIMIT -1
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'toolforge_app') THEN
        CREATE ROLE toolforge_app WITH LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT -1 PASSWORD NULL;
    ELSE
        ALTER ROLE toolforge_app WITH LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT -1 PASSWORD NULL;
    END IF;

    -- 2.3 toolforge_recovery: LOGIN, NOINHERIT, PASSWORD NULL, CONNECTION LIMIT -1
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'toolforge_recovery') THEN
        CREATE ROLE toolforge_recovery WITH LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT -1 PASSWORD NULL;
    ELSE
        ALTER ROLE toolforge_recovery WITH LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT -1 PASSWORD NULL;
    END IF;

    -- 2.4 toolforge_signer: LOGIN, NOINHERIT, PASSWORD NULL, CONNECTION LIMIT -1
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'toolforge_signer') THEN
        CREATE ROLE toolforge_signer WITH LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT -1 PASSWORD NULL;
    ELSE
        ALTER ROLE toolforge_signer WITH LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT -1 PASSWORD NULL;
    END IF;

    -- 2.5 toolforge_id_owner: NOLOGIN, NOINHERIT, PASSWORD NULL, CONNECTION LIMIT -1
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'toolforge_id_owner') THEN
        CREATE ROLE toolforge_id_owner WITH NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT -1 PASSWORD NULL;
    ELSE
        ALTER ROLE toolforge_id_owner WITH NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT -1 PASSWORD NULL;
    END IF;

    -- 2.6 toolforge_fin_owner: NOLOGIN, NOINHERIT, PASSWORD NULL, CONNECTION LIMIT -1
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'toolforge_fin_owner') THEN
        CREATE ROLE toolforge_fin_owner WITH NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT -1 PASSWORD NULL;
    ELSE
        ALTER ROLE toolforge_fin_owner WITH NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT -1 PASSWORD NULL;
    END IF;

    -- 2.7 toolforge_exec_owner: NOLOGIN, NOINHERIT, PASSWORD NULL, CONNECTION LIMIT -1
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'toolforge_exec_owner') THEN
        CREATE ROLE toolforge_exec_owner WITH NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT -1 PASSWORD NULL;
    ELSE
        ALTER ROLE toolforge_exec_owner WITH NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT -1 PASSWORD NULL;
    END IF;

    -- 2.8 toolforge_rec_owner: NOLOGIN, NOINHERIT, PASSWORD NULL, CONNECTION LIMIT -1
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'toolforge_rec_owner') THEN
        CREATE ROLE toolforge_rec_owner WITH NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT -1 PASSWORD NULL;
    ELSE
        ALTER ROLE toolforge_rec_owner WITH NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT -1 PASSWORD NULL;
    END IF;

    RAISE NOTICE 'Role bootstrap completed successfully for 8 ToolForge roles with PASSWORD NULL and createrole_self_grant disabled.';
END $$;

-- ----------------------------------------------------------------------------
-- Part 3: Temporary SET Clearance for Session Role (postgres)
-- ----------------------------------------------------------------------------
-- In PostgreSQL 16+, ALTER TABLE ... OWNER TO <new_owner>, CREATE SCHEMA ... AUTHORIZATION <new_owner>,
-- and SET LOCAL ROLE <new_owner> require SET capability on the target owner role.
-- postgres explicitly grants temporary SET capability to itself with GRANTED BY CURRENT_USER
-- so pg_auth_members keys the temporary tuple on grantor=postgres (distinct from any superuser/platform
-- ADMIN tuple), enabling surgical RESTRICT revocation in Part 8 without touching platform memberships.
GRANT toolforge_migrator, toolforge_id_owner, toolforge_fin_owner, toolforge_exec_owner, toolforge_rec_owner
TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;

DO $$
DECLARE
    v_role TEXT;
    v_has_temp_set BOOLEAN;
BEGIN
    FOREACH v_role IN ARRAY ARRAY['toolforge_migrator', 'toolforge_id_owner', 'toolforge_fin_owner', 'toolforge_exec_owner', 'toolforge_rec_owner'] LOOP
        SELECT EXISTS (
            SELECT 1
            FROM pg_catalog.pg_auth_members m
            WHERE m.roleid = v_role::regrole::oid
              AND m.member = 'postgres'::regrole::oid
              AND m.grantor = current_user::regrole::oid
              AND m.admin_option = FALSE
              AND m.inherit_option = FALSE
              AND m.set_option = TRUE
        ) INTO v_has_temp_set;

        IF NOT v_has_temp_set THEN
            RAISE EXCEPTION 'Migration 009 Part 3 failed: Expected temporary SET membership (grantor=%, admin=FALSE, inherit=FALSE, set=TRUE) missing for role %',
                current_user, v_role;
        END IF;
    END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- Part 4: Schema Provisioning and Least-Privilege Grants
-- ----------------------------------------------------------------------------
-- 4.1 Grant USAGE and CREATE on public to toolforge_migrator
GRANT USAGE, CREATE ON SCHEMA public TO toolforge_migrator;

-- 4.2 Provision database-scoped domain schemas (strictly validated in Part 1.4 if pre-existing)
--     Switch temporarily into each designated owner role (via Part 3 SET TRUE) to execute schema ACL
--     hardening and GRANT USAGE, CREATE TO toolforge_migrator under the schema owner's authority,
--     then immediately RESET ROLE back to postgres.
DO $$
DECLARE
    v_spec RECORD;
    v_has_anon BOOLEAN;
    v_has_auth BOOLEAN;
BEGIN
    SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') INTO v_has_anon;
    SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') INTO v_has_auth;

    FOR v_spec IN
        SELECT * FROM (
            VALUES
                ('app_identity', 'toolforge_id_owner'),
                ('app_finance', 'toolforge_fin_owner'),
                ('app_execution', 'toolforge_exec_owner'),
                ('app_recovery', 'toolforge_rec_owner')
        ) AS s(schema_name, owner_role)
    LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = v_spec.schema_name) THEN
            EXECUTE format('CREATE SCHEMA %I AUTHORIZATION %I', v_spec.schema_name, v_spec.owner_role);
        END IF;

        EXECUTE format('SET LOCAL ROLE %I', v_spec.owner_role);
        EXECUTE format('REVOKE ALL ON SCHEMA %I FROM PUBLIC', v_spec.schema_name);
        IF v_has_anon THEN
            EXECUTE format('REVOKE ALL ON SCHEMA %I FROM anon', v_spec.schema_name);
        END IF;
        IF v_has_auth THEN
            EXECUTE format('REVOKE ALL ON SCHEMA %I FROM authenticated', v_spec.schema_name);
        END IF;
        EXECUTE format('GRANT USAGE, CREATE ON SCHEMA %I TO toolforge_migrator', v_spec.schema_name);
        RESET ROLE;
    END LOOP;

    IF current_user <> 'postgres' THEN
        RAISE EXCEPTION 'Migration 009 Part 4 failed: Session role did not reset to postgres (found: %)', current_user;
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- Part 5: Ownership Transfer of 21 Public Application Tables
-- ----------------------------------------------------------------------------
-- Transfers ownership of all 21 application tables to toolforge_migrator.
-- NOTE: public.schema_migrations is intentionally EXCLUDED and remains owned by postgres.
-- In PostgreSQL 16, ALTER TABLE ... OWNER TO automatically transfers ownership of
-- attached indexes, TOAST tables, row types, and SERIAL/OWNED BY sequences.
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

-- ----------------------------------------------------------------------------
-- Part 6: PostgreSQL 16 Serial Sequence Ownership Verification & Fallback Transfer
-- ----------------------------------------------------------------------------
-- In PostgreSQL 16 (ATExecChangeOwner), ALTER SEQUENCE ... OWNER TO fails if the sequence
-- is linked via pg_depend (deptype 'a'/'i') to an owning table column. Because Part 5 transfers
-- the parent tables (categories, favorites, user_credits), linked sequences are already
-- transferred automatically. Part 6 validates that any linked parent is the expected public table
-- with relkind 'r' or 'p', that the parent table owner is toolforge_migrator, and that the sequence
-- owner is toolforge_migrator. Standalone unlinked sequences (parent_count = 0) are transferred via
-- explicit ALTER SEQUENCE. Any ambiguous state (parent_count > 1), missing parent lookup,
-- unexpected schema, unexpected table, invalid relkind, or unowned parent fails closed.
DO $$
DECLARE
    v_seq_spec RECORD;
    v_seq_oid OID;
    v_seq_owner TEXT;
    v_parent_count INT;
    v_parent_schema TEXT;
    v_parent_table TEXT;
    v_parent_relkind TEXT;
    v_parent_owner TEXT;
BEGIN
    FOR v_seq_spec IN
        SELECT * FROM (
            VALUES
                ('categories_id_seq', 'categories'),
                ('favorites_id_seq', 'favorites'),
                ('user_credits_id_seq', 'user_credits')
        ) AS s(seq_name, expected_table)
    LOOP
        SELECT c.oid, pg_get_userbyid(c.relowner)
        INTO v_seq_oid, v_seq_owner
        FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = v_seq_spec.seq_name
          AND c.relkind = 'S';

        IF v_seq_oid IS NULL THEN
            RAISE EXCEPTION 'Migration 009 Part 6 failed: Required sequence public.% does not exist', v_seq_spec.seq_name;
        END IF;

        SELECT COUNT(*) INTO v_parent_count
        FROM pg_catalog.pg_depend d
        WHERE d.classid = 'pg_class'::regclass
          AND d.objid = v_seq_oid
          AND d.refclassid = 'pg_class'::regclass
          AND d.deptype IN ('a', 'i');

        IF v_parent_count > 1 THEN
            RAISE EXCEPTION 'Migration 009 Part 6 failed: Sequence public.% has % unexpected pg_depend table links (expected: at most 1)',
                v_seq_spec.seq_name, v_parent_count;
        ELSIF v_parent_count = 1 THEN
            v_parent_schema := NULL;
            v_parent_table := NULL;
            v_parent_relkind := NULL;
            v_parent_owner := NULL;

            SELECT n.nspname, c.relname, c.relkind, pg_get_userbyid(c.relowner)
            INTO v_parent_schema, v_parent_table, v_parent_relkind, v_parent_owner
            FROM pg_catalog.pg_depend d
            JOIN pg_catalog.pg_class c ON c.oid = d.refobjid
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE d.classid = 'pg_class'::regclass
              AND d.objid = v_seq_oid
              AND d.refclassid = 'pg_class'::regclass
              AND d.deptype IN ('a', 'i');

            IF v_parent_table IS NULL OR v_parent_schema IS NULL THEN
                RAISE EXCEPTION 'Migration 009 Part 6 failed: Sequence public.% has 1 dependency link, but parent catalog lookup failed (missing pg_class or pg_namespace record)',
                    v_seq_spec.seq_name;
            END IF;

            IF v_parent_relkind NOT IN ('r', 'p') THEN
                RAISE EXCEPTION 'Migration 009 Part 6 failed: Parent object %.% of sequence public.% has invalid relkind "%" (expected: "r" or "p")',
                    v_parent_schema, v_parent_table, v_seq_spec.seq_name, v_parent_relkind;
            END IF;

            IF v_parent_schema IS DISTINCT FROM 'public' OR v_parent_table IS DISTINCT FROM v_seq_spec.expected_table THEN
                RAISE EXCEPTION 'Migration 009 Part 6 failed: Sequence public.% is linked to %.% (expected: public.%)',
                    v_seq_spec.seq_name, v_parent_schema, v_parent_table, v_seq_spec.expected_table;
            END IF;

            IF v_parent_owner IS DISTINCT FROM 'toolforge_migrator' THEN
                RAISE EXCEPTION 'Migration 009 Part 6 failed: Parent table public.% of sequence % is owned by "%" (expected: toolforge_migrator)',
                    v_parent_table, v_seq_spec.seq_name, v_parent_owner;
            END IF;

            IF v_seq_owner IS DISTINCT FROM 'toolforge_migrator' THEN
                RAISE EXCEPTION 'Migration 009 Part 6 failed: Table-linked sequence public.% remained owned by "%" after parent table transfer (expected: toolforge_migrator)',
                    v_seq_spec.seq_name, v_seq_owner;
            END IF;
        ELSE
            IF v_seq_owner IS DISTINCT FROM 'toolforge_migrator' THEN
                EXECUTE format('ALTER SEQUENCE public.%I OWNER TO toolforge_migrator', v_seq_spec.seq_name);
            END IF;
        END IF;
    END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- Part 7: Migration Tracking Table Schema Compatibility, Privileges & RLS
-- ----------------------------------------------------------------------------
-- public.schema_migrations remains owned by postgres (so toolforge_migrator NEVER needs ALTER/DROP/TRUNCATE).
-- Add the backward-compatible SHA-256 checksum column here under postgres ownership before post-009 runs
-- switch to toolforge_migrator. Because Migration 008 enabled RLS (relrowsecurity=TRUE) on
-- public.schema_migrations with zero policies, non-owner NOBYPASSRLS role toolforge_migrator requires BOTH:
--   1) table privileges GRANT SELECT, INSERT ON public.schema_migrations
--   2) scoped permissive RLS policies FOR SELECT and FOR INSERT TO toolforge_migrator
-- Failing to find relrowsecurity=TRUE fails closed rather than silently skipping policies.
ALTER TABLE public.schema_migrations
    ADD COLUMN IF NOT EXISTS checksum VARCHAR(64);

GRANT SELECT, INSERT ON public.schema_migrations TO toolforge_migrator;

DO $$
DECLARE
    v_rls_enabled BOOLEAN;
    v_rls_forced BOOLEAN;
BEGIN
    SELECT c.relrowsecurity, c.relforcerowsecurity
    INTO v_rls_enabled, v_rls_forced
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'schema_migrations'
      AND c.relkind = 'r';

    IF v_rls_enabled IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'Migration 009 Part 7 failed: public.schema_migrations must have relrowsecurity=TRUE before creating migrator policies (found: %)',
            v_rls_enabled;
    END IF;

    IF v_rls_forced IS TRUE THEN
        RAISE EXCEPTION 'Migration 009 Part 7 failed: public.schema_migrations must not enable FORCE ROW LEVEL SECURITY';
    END IF;
END $$;

CREATE POLICY schema_migrations_migrator_select
    ON public.schema_migrations
    FOR SELECT
    TO toolforge_migrator
    USING (true);

CREATE POLICY schema_migrations_migrator_insert
    ON public.schema_migrations
    FOR INSERT
    TO toolforge_migrator
    WITH CHECK (true);

-- ----------------------------------------------------------------------------
-- Part 8: Surgical Revocation of Temporary Memberships from postgres
-- ----------------------------------------------------------------------------
-- Removes strictly the grantor=postgres temporary SET tuples created in Part 3
-- using GRANTED BY CURRENT_USER RESTRICT, leaving any superuser/platform
-- Type A ADMIN memberships (e.g., grantor=supabase_admin) completely intact.
REVOKE toolforge_migrator, toolforge_id_owner, toolforge_fin_owner, toolforge_exec_owner, toolforge_rec_owner
FROM postgres GRANTED BY CURRENT_USER RESTRICT;

-- ----------------------------------------------------------------------------
-- Part 9: Comprehensive Post-Flight Integrity Verification (Fail-Closed)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_target_roles CONSTANT TEXT[] := ARRAY[
        'toolforge_migrator',
        'toolforge_app',
        'toolforge_recovery',
        'toolforge_signer',
        'toolforge_id_owner',
        'toolforge_fin_owner',
        'toolforge_exec_owner',
        'toolforge_rec_owner'
    ];
    v_domain_schemas CONSTANT TEXT[] := ARRAY[
        'app_identity',
        'app_finance',
        'app_execution',
        'app_recovery'
    ];
    v_reserved_user_schemas CONSTANT TEXT[] := ARRAY[
        'postgres',
        'toolforge_migrator',
        'toolforge_app',
        'toolforge_recovery',
        'toolforge_signer',
        'toolforge_id_owner',
        'toolforge_fin_owner',
        'toolforge_exec_owner',
        'toolforge_rec_owner'
    ];
    v_target_tables CONSTANT TEXT[] := ARRAY[
        'agent_capabilities',
        'agent_run_steps',
        'agent_runs',
        'agents',
        'audit_logs',
        'categories',
        'creator_applications',
        'favorites',
        'idempotency_keys',
        'notifications',
        'profiles',
        'reports',
        'reviews',
        'tool_runs',
        'tools',
        'transactions',
        'user_credits',
        'workflow_runs',
        'workflow_step_runs',
        'workflow_steps',
        'workflows'
    ];
    v_target_sequences CONSTANT TEXT[] := ARRAY[
        'categories_id_seq',
        'favorites_id_seq',
        'user_credits_id_seq'
    ];
    v_target_role_oids OID[];
    v_public_grantee_oids OID[] := ARRAY[0::oid];
    v_anon_oid OID;
    v_auth_oid OID;
    v_service_role_oid OID;
    v_pg_db_owner_oid OID;
    v_supabase_admin_oid OID;
    v_authenticator_oid OID;
    v_dashboard_user_oid OID;
    v_migrator_oid OID;
    v_schema_migrations_oid OID;
    v_current_db_oid OID;
    v_permitted_rel_grantees OID[];
    v_permitted_col_grantees OID[];
    v_permitted_seq_grantees OID[];
    v_permitted_routine_grantees OID[];
    v_permitted_type_grantees OID[];
    v_permitted_public_schema_usage_grantees OID[];
    v_permitted_public_schema_create_grantees OID[];
    v_bad_acl RECORD;
    v_current_rolsuper BOOLEAN;
    v_pg_authid_readable BOOLEAN;
    v_role RECORD;
    v_role_name TEXT;
    v_role_oid OID;
    v_expected_login BOOLEAN;
    v_expected_inherit BOOLEAN;
    v_rolpassword TEXT;
    v_inbound RECORD;
    v_admin_grant_count INT;
    v_total_inbound_count INT;
    v_table TEXT;
    v_seq_spec RECORD;
    v_schema_spec RECORD;
    v_owner TEXT;
    v_schema_oid OID;
    v_seq_oid OID;
    v_parent_count INT;
    v_parent_schema TEXT;
    v_parent_table TEXT;
    v_parent_relkind TEXT;
    v_parent_owner TEXT;
    v_count INT;
    v_dep_types TEXT;
    v_priv_list TEXT;
    v_checksum_type TEXT;
    v_rls_enabled BOOLEAN;
    v_rls_forced BOOLEAN;
    v_pol_count INT;
    v_select_pol RECORD;
    v_insert_pol RECORD;
BEGIN
    -- 9.0 Session role must be postgres and database must be postgres
    IF current_user <> 'postgres' OR current_database() <> 'postgres' THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: Invalid ending identity (user=%, db=%)', current_user, current_database();
    END IF;

    SELECT oid INTO v_current_db_oid FROM pg_catalog.pg_database WHERE datname = current_database();
    SELECT rolsuper INTO v_current_rolsuper FROM pg_catalog.pg_roles WHERE rolname = 'postgres';
    v_pg_authid_readable := has_table_privilege(current_user, 'pg_catalog.pg_authid', 'SELECT');

    SELECT oid INTO v_anon_oid FROM pg_catalog.pg_roles WHERE rolname = 'anon';
    SELECT oid INTO v_auth_oid FROM pg_catalog.pg_roles WHERE rolname = 'authenticated';
    SELECT oid INTO v_service_role_oid FROM pg_catalog.pg_roles WHERE rolname = 'service_role';
    SELECT oid INTO v_pg_db_owner_oid FROM pg_catalog.pg_roles WHERE rolname = 'pg_database_owner';
    SELECT oid INTO v_supabase_admin_oid FROM pg_catalog.pg_roles WHERE rolname = 'supabase_admin';
    SELECT oid INTO v_authenticator_oid FROM pg_catalog.pg_roles WHERE rolname = 'authenticator';
    SELECT oid INTO v_dashboard_user_oid FROM pg_catalog.pg_roles WHERE rolname = 'dashboard_user';

    IF v_anon_oid IS NOT NULL THEN
        v_public_grantee_oids := array_append(v_public_grantee_oids, v_anon_oid);
    END IF;
    IF v_auth_oid IS NOT NULL THEN
        v_public_grantee_oids := array_append(v_public_grantee_oids, v_auth_oid);
    END IF;

    SELECT array_agg(oid) INTO v_target_role_oids
    FROM pg_catalog.pg_roles
    WHERE rolname = ANY(v_target_roles);

    IF v_target_role_oids IS NULL OR cardinality(v_target_role_oids) <> 8 THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: Expected all 8 ToolForge roles to exist (found: %)', COALESCE(cardinality(v_target_role_oids), 0);
    END IF;

    v_migrator_oid := 'toolforge_migrator'::regrole::oid;
    v_schema_migrations_oid := 'public.schema_migrations'::regclass::oid;

    -- Per-object-class permitted non-PUBLIC grantee allowlists (owner c.relowner/typowner/proowner added in each query)
    v_permitted_rel_grantees := ARRAY[]::oid[];
    v_permitted_col_grantees := ARRAY[]::oid[];
    v_permitted_seq_grantees := ARRAY[]::oid[];
    v_permitted_routine_grantees := ARRAY[]::oid[];
    v_permitted_type_grantees := ARRAY[]::oid[];

    v_permitted_public_schema_usage_grantees := ARRAY[0::oid, current_user::regrole::oid, v_migrator_oid];
    v_permitted_public_schema_create_grantees := ARRAY[current_user::regrole::oid, v_migrator_oid];

    IF v_service_role_oid IS NOT NULL THEN
        v_permitted_rel_grantees := array_append(v_permitted_rel_grantees, v_service_role_oid);
        v_permitted_seq_grantees := array_append(v_permitted_seq_grantees, v_service_role_oid);
        v_permitted_routine_grantees := array_append(v_permitted_routine_grantees, v_service_role_oid);
        v_permitted_type_grantees := array_append(v_permitted_type_grantees, v_service_role_oid);
        v_permitted_public_schema_usage_grantees := array_append(v_permitted_public_schema_usage_grantees, v_service_role_oid);
    END IF;
    IF v_anon_oid IS NOT NULL THEN
        v_permitted_public_schema_usage_grantees := array_append(v_permitted_public_schema_usage_grantees, v_anon_oid);
    END IF;
    IF v_auth_oid IS NOT NULL THEN
        v_permitted_public_schema_usage_grantees := array_append(v_permitted_public_schema_usage_grantees, v_auth_oid);
    END IF;
    IF v_pg_db_owner_oid IS NOT NULL THEN
        v_permitted_public_schema_usage_grantees := array_append(v_permitted_public_schema_usage_grantees, v_pg_db_owner_oid);
        v_permitted_public_schema_create_grantees := array_append(v_permitted_public_schema_create_grantees, v_pg_db_owner_oid);
    END IF;
    IF v_supabase_admin_oid IS NOT NULL THEN
        v_permitted_public_schema_usage_grantees := array_append(v_permitted_public_schema_usage_grantees, v_supabase_admin_oid);
        v_permitted_public_schema_create_grantees := array_append(v_permitted_public_schema_create_grantees, v_supabase_admin_oid);
    END IF;
    IF v_authenticator_oid IS NOT NULL THEN
        v_permitted_public_schema_usage_grantees := array_append(v_permitted_public_schema_usage_grantees, v_authenticator_oid);
    END IF;
    IF v_dashboard_user_oid IS NOT NULL THEN
        v_permitted_public_schema_usage_grantees := array_append(v_permitted_public_schema_usage_grantees, v_dashboard_user_oid);
    END IF;

    -- 9.1 Verify final membership matrix across all 8 roles
    SELECT COUNT(*) INTO v_count
    FROM pg_catalog.pg_auth_members m
    WHERE m.grantor = 'postgres'::regrole
      AND m.roleid = ANY(v_target_role_oids);

    IF v_count > 0 THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: % temporary membership tuples with grantor=postgres still linger', v_count;
    END IF;

    SELECT COUNT(*) INTO v_count
    FROM pg_catalog.pg_auth_members m
    WHERE m.member = ANY(v_target_role_oids);

    IF v_count > 0 THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: One or more ToolForge roles hold % unexpected outbound memberships', v_count;
    END IF;

    FOREACH v_role_name IN ARRAY v_target_roles LOOP
        v_role_oid := v_role_name::regrole::oid;
        v_admin_grant_count := 0;
        v_total_inbound_count := 0;

        FOR v_inbound IN
            SELECT
                rm.rolname AS member_name,
                rg.rolname AS grantor_name,
                rg.rolsuper AS grantor_super,
                m.admin_option,
                m.inherit_option,
                m.set_option
            FROM pg_catalog.pg_auth_members m
            JOIN pg_catalog.pg_roles rm ON rm.oid = m.member
            JOIN pg_catalog.pg_roles rg ON rg.oid = m.grantor
            WHERE m.roleid = v_role_oid
        LOOP
            v_total_inbound_count := v_total_inbound_count + 1;

            IF v_inbound.member_name <> 'postgres' THEN
                RAISE EXCEPTION 'Migration 009 post-flight failed: Role % has unexpected member "%" (grantor: "%")',
                    v_role_name, v_inbound.member_name, v_inbound.grantor_name;
            END IF;

            IF v_inbound.grantor_name = 'postgres' THEN
                RAISE EXCEPTION 'Migration 009 post-flight failed: Role % still has grantor=postgres membership', v_role_name;
            END IF;

            IF v_inbound.inherit_option OR v_inbound.set_option THEN
                RAISE EXCEPTION 'Migration 009 post-flight failed: Role % retains unexpected option on member "%" (inherit=%, set=%)',
                    v_role_name, v_inbound.member_name, v_inbound.inherit_option, v_inbound.set_option;
            END IF;

            IF v_inbound.admin_option AND v_inbound.grantor_super AND v_inbound.grantor_name <> 'postgres' THEN
                v_admin_grant_count := v_admin_grant_count + 1;
            ELSE
                RAISE EXCEPTION 'Migration 009 post-flight failed: Role % has unrecognized inbound membership tuple (member=%, grantor=%, grantor_super=%, admin=%, inherit=%, set=%)',
                    v_role_name, v_inbound.member_name, v_inbound.grantor_name, v_inbound.grantor_super,
                    v_inbound.admin_option, v_inbound.inherit_option, v_inbound.set_option;
            END IF;
        END LOOP;

        IF NOT v_current_rolsuper AND (v_admin_grant_count <> 1 OR v_total_inbound_count <> 1) THEN
            RAISE EXCEPTION 'Migration 009 post-flight failed: Expected exact 1 Type A ADMIN membership for non-superuser postgres on role % (admin_count=%, total=%)',
                v_role_name, v_admin_grant_count, v_total_inbound_count;
        END IF;

        -- 9.2 Verify final role attributes and PASSWORD NULL for each of the 8 roles
        v_expected_login := v_role_name IN ('toolforge_migrator', 'toolforge_app', 'toolforge_recovery', 'toolforge_signer');
        v_expected_inherit := (v_role_name = 'toolforge_migrator');

        SELECT * INTO v_role FROM pg_catalog.pg_roles WHERE oid = v_role_oid;

        IF v_role.rolsuper OR v_role.rolbypassrls OR v_role.rolcreatedb OR v_role.rolcreaterole THEN
            RAISE EXCEPTION 'Migration 009 post-flight failed: Role % holds elevated privileges (super=%, bypassrls=%, createdb=%, createrole=%)',
                v_role_name, v_role.rolsuper, v_role.rolbypassrls, v_role.rolcreatedb, v_role.rolcreaterole;
        END IF;

        IF v_role.rolcanlogin IS DISTINCT FROM v_expected_login THEN
            RAISE EXCEPTION 'Migration 009 post-flight failed: Role % has rolcanlogin=% (expected: %)',
                v_role_name, v_role.rolcanlogin, v_expected_login;
        END IF;

        IF v_role.rolinherit IS DISTINCT FROM v_expected_inherit THEN
            RAISE EXCEPTION 'Migration 009 post-flight failed: Role % has rolinherit=% (expected: %)',
                v_role_name, v_role.rolinherit, v_expected_inherit;
        END IF;

        IF v_role.rolconnlimit <> -1 THEN
            RAISE EXCEPTION 'Migration 009 post-flight failed: Role % has rolconnlimit=% (expected: -1)',
                v_role_name, v_role.rolconnlimit;
        END IF;

        IF v_role.rolvaliduntil IS NOT NULL THEN
            RAISE EXCEPTION 'Migration 009 post-flight failed: Role % has non-null rolvaliduntil=%',
                v_role_name, v_role.rolvaliduntil;
        END IF;

        IF v_role.rolconfig IS NOT NULL THEN
            RAISE EXCEPTION 'Migration 009 post-flight failed: Role % has unexpected rolconfig settings',
                v_role_name;
        END IF;

        IF v_pg_authid_readable THEN
            SELECT rolpassword INTO v_rolpassword FROM pg_catalog.pg_authid WHERE oid = v_role_oid;
            IF v_rolpassword IS NOT NULL THEN
                RAISE EXCEPTION 'Migration 009 post-flight failed: Role % retains a non-null password verifier in pg_authid',
                    v_role_name;
            END IF;
        END IF;
    END LOOP;

    -- 9.3 Verify ownership of 21 public application tables, schema_migrations, 3 target sequences,
    --     4 domain schemas (15 catalogs), and zero unrelated ownership changes
    FOREACH v_table IN ARRAY v_target_tables LOOP
        SELECT pg_get_userbyid(c.relowner)
        INTO v_owner
        FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = v_table
          AND c.relkind = 'r';

        IF v_owner IS DISTINCT FROM 'toolforge_migrator' THEN
            RAISE EXCEPTION 'Migration 009 post-flight failed: Table public.% is owned by "%" (expected: toolforge_migrator)', v_table, v_owner;
        END IF;
    END LOOP;

    SELECT pg_get_userbyid(c.relowner), c.relrowsecurity, c.relforcerowsecurity
    INTO v_owner, v_rls_enabled, v_rls_forced
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'schema_migrations'
      AND c.relkind = 'r';

    IF v_owner IS DISTINCT FROM 'postgres' THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: public.schema_migrations is owned by "%" (expected: postgres)', v_owner;
    END IF;
    IF v_rls_enabled IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: public.schema_migrations must keep relrowsecurity=TRUE (found: %)', v_rls_enabled;
    END IF;
    IF v_rls_forced IS TRUE THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: public.schema_migrations must not set FORCE ROW LEVEL SECURITY';
    END IF;

    SELECT format_type(att.atttypid, att.atttypmod)
    INTO v_checksum_type
    FROM pg_catalog.pg_attribute att
    WHERE att.attrelid = v_schema_migrations_oid
      AND att.attname = 'checksum'
      AND NOT att.attisdropped;

    IF v_checksum_type IS DISTINCT FROM 'character varying(64)' THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: public.schema_migrations.checksum type="%" (expected: character varying(64))',
            COALESCE(v_checksum_type, 'MISSING');
    END IF;

    FOR v_seq_spec IN
        SELECT * FROM (
            VALUES
                ('categories_id_seq', 'categories'),
                ('favorites_id_seq', 'favorites'),
                ('user_credits_id_seq', 'user_credits')
        ) AS s(seq_name, expected_table)
    LOOP
        SELECT c.oid, pg_get_userbyid(c.relowner)
        INTO v_seq_oid, v_owner
        FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = v_seq_spec.seq_name
          AND c.relkind = 'S';

        IF v_seq_oid IS NULL THEN
            RAISE EXCEPTION 'Migration 009 post-flight failed: Required sequence public.% does not exist', v_seq_spec.seq_name;
        END IF;

        IF v_owner IS DISTINCT FROM 'toolforge_migrator' THEN
            RAISE EXCEPTION 'Migration 009 post-flight failed: Sequence public.% is owned by "%" (expected: toolforge_migrator)', v_seq_spec.seq_name, v_owner;
        END IF;

        SELECT COUNT(*) INTO v_parent_count
        FROM pg_catalog.pg_depend d
        WHERE d.classid = 'pg_class'::regclass
          AND d.objid = v_seq_oid
          AND d.refclassid = 'pg_class'::regclass
          AND d.deptype IN ('a', 'i');

        IF v_parent_count > 1 THEN
            RAISE EXCEPTION 'Migration 009 post-flight failed: Sequence public.% has % unexpected pg_depend table links (expected: at most 1)',
                v_seq_spec.seq_name, v_parent_count;
        ELSIF v_parent_count = 1 THEN
            v_parent_schema := NULL;
            v_parent_table := NULL;
            v_parent_relkind := NULL;
            v_parent_owner := NULL;

            SELECT n.nspname, c.relname, c.relkind, pg_get_userbyid(c.relowner)
            INTO v_parent_schema, v_parent_table, v_parent_relkind, v_parent_owner
            FROM pg_catalog.pg_depend d
            JOIN pg_catalog.pg_class c ON c.oid = d.refobjid
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE d.classid = 'pg_class'::regclass
              AND d.objid = v_seq_oid
              AND d.refclassid = 'pg_class'::regclass
              AND d.deptype IN ('a', 'i');

            IF v_parent_table IS NULL OR v_parent_schema IS NULL THEN
                RAISE EXCEPTION 'Migration 009 post-flight failed: Sequence public.% has 1 dependency link, but parent catalog lookup failed (missing pg_class or pg_namespace record)',
                    v_seq_spec.seq_name;
            END IF;

            IF v_parent_relkind NOT IN ('r', 'p') THEN
                RAISE EXCEPTION 'Migration 009 post-flight failed: Parent object %.% of sequence public.% has invalid relkind "%" (expected: "r" or "p")',
                    v_parent_schema, v_parent_table, v_seq_spec.seq_name, v_parent_relkind;
            END IF;

            IF v_parent_schema IS DISTINCT FROM 'public' OR v_parent_table IS DISTINCT FROM v_seq_spec.expected_table THEN
                RAISE EXCEPTION 'Migration 009 post-flight failed: Sequence public.% is linked to %.% (expected: public.%)',
                    v_seq_spec.seq_name, v_parent_schema, v_parent_table, v_seq_spec.expected_table;
            END IF;

            IF v_parent_owner IS DISTINCT FROM 'toolforge_migrator' THEN
                RAISE EXCEPTION 'Migration 009 post-flight failed: Parent table public.% of sequence % is owned by "%" (expected: toolforge_migrator)',
                    v_parent_table, v_seq_spec.seq_name, v_parent_owner;
            END IF;
        END IF;
    END LOOP;

    -- Confirm zero unexpected app_*/toolforge_* or role-shadowing namespaces remain post-flight
    SELECT COUNT(*) INTO v_count
    FROM pg_catalog.pg_namespace n
    WHERE (
        (n.nspname LIKE 'app\_%' ESCAPE '\' OR n.nspname LIKE 'toolforge\_%' ESCAPE '\')
        AND n.nspname <> ALL(v_domain_schemas)
    ) OR n.nspname = ANY(v_reserved_user_schemas);

    IF v_count > 0 THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: Detected % unexpected or role-shadowing namespaces in pg_namespace', v_count;
    END IF;

    -- Confirm zero UNRELATED object ownership changes across pg_class, pg_type, pg_proc, pg_namespace, pg_extension
    SELECT COUNT(*) INTO v_count
    FROM pg_catalog.pg_class c
    WHERE c.relowner = ANY(v_target_role_oids)
      AND NOT (
          c.relowner = v_migrator_oid
          AND (
              EXISTS (
                  SELECT 1 FROM pg_catalog.pg_namespace n
                  WHERE n.oid = c.relnamespace
                    AND n.nspname = 'public'
                    AND (c.relname = ANY(v_target_tables) OR c.relname = ANY(v_target_sequences))
              )
              OR EXISTS (
                  SELECT 1 FROM pg_catalog.pg_index ix
                  JOIN pg_catalog.pg_class pt ON pt.oid = ix.indrelid
                  JOIN pg_catalog.pg_namespace pn ON pn.oid = pt.relnamespace
                  WHERE ix.indexrelid = c.oid
                    AND pn.nspname = 'public'
                    AND pt.relname = ANY(v_target_tables)
              )
              OR EXISTS (
                  SELECT 1 FROM pg_catalog.pg_class pt
                  JOIN pg_catalog.pg_namespace pn ON pn.oid = pt.relnamespace
                  LEFT JOIN pg_catalog.pg_index tx ON tx.indrelid = pt.reltoastrelid
                  WHERE pn.nspname = 'public'
                    AND pt.relname = ANY(v_target_tables)
                    AND (pt.reltoastrelid = c.oid OR tx.indexrelid = c.oid)
              )
          )
      );

    IF v_count > 0 THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: Found % unrelated pg_class objects owned by ToolForge roles', v_count;
    END IF;

    SELECT COUNT(*) INTO v_count
    FROM pg_catalog.pg_type t
    WHERE t.typowner = ANY(v_target_role_oids)
      AND NOT (
          t.typowner = v_migrator_oid
          AND EXISTS (
              SELECT 1 FROM pg_catalog.pg_type tp
              JOIN pg_catalog.pg_class c ON c.oid = tp.typrelid
              JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
              WHERE (tp.oid = t.oid OR tp.typarray = t.oid)
                AND (
                    (n.nspname = 'public' AND (c.relname = ANY(v_target_tables) OR c.relname = ANY(v_target_sequences)))
                    OR EXISTS (
                        SELECT 1 FROM pg_catalog.pg_class pt
                        JOIN pg_catalog.pg_namespace pn ON pn.oid = pt.relnamespace
                        WHERE pn.nspname = 'public'
                          AND pt.relname = ANY(v_target_tables)
                          AND pt.reltoastrelid = c.oid
                    )
                )
          )
      );

    IF v_count > 0 THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: Found % unrelated pg_type objects owned by ToolForge roles', v_count;
    END IF;

    SELECT COUNT(*) INTO v_count
    FROM pg_catalog.pg_proc p
    WHERE p.proowner = ANY(v_target_role_oids);
    IF v_count > 0 THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: Found % unrelated pg_proc routines owned by ToolForge roles', v_count;
    END IF;

    SELECT COUNT(*) INTO v_count
    FROM pg_catalog.pg_namespace n
    WHERE n.nspowner = ANY(v_target_role_oids)
      AND n.nspname <> ALL(v_domain_schemas);
    IF v_count > 0 THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: Found % unexpected namespaces owned by ToolForge roles', v_count;
    END IF;

    SELECT COUNT(*) INTO v_count
    FROM pg_catalog.pg_extension e
    WHERE e.extowner = ANY(v_target_role_oids);
    IF v_count > 0 THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: Found % extensions owned by ToolForge roles', v_count;
    END IF;

    FOR v_schema_spec IN
        SELECT * FROM (
            VALUES
                ('app_identity', 'toolforge_id_owner'),
                ('app_finance', 'toolforge_fin_owner'),
                ('app_execution', 'toolforge_exec_owner'),
                ('app_recovery', 'toolforge_rec_owner')
        ) AS d(schema_name, expected_owner)
    LOOP
        SELECT n.oid, pg_get_userbyid(n.nspowner)
        INTO v_schema_oid, v_owner
        FROM pg_catalog.pg_namespace n
        WHERE n.nspname = v_schema_spec.schema_name;

        IF v_schema_oid IS NULL OR v_owner IS DISTINCT FROM v_schema_spec.expected_owner THEN
            RAISE EXCEPTION 'Migration 009 post-flight failed: Domain schema "%" owner="%" (expected: "%")',
                v_schema_spec.schema_name, v_owner, v_schema_spec.expected_owner;
        END IF;

        IF NOT has_schema_privilege('toolforge_migrator', v_schema_spec.schema_name, 'USAGE') OR
           NOT has_schema_privilege('toolforge_migrator', v_schema_spec.schema_name, 'CREATE') THEN
            RAISE EXCEPTION 'Migration 009 post-flight failed: toolforge_migrator lacks USAGE/CREATE on domain schema "%"',
                v_schema_spec.schema_name;
        END IF;

        -- Assert empty domain schemas across all 15 namespace-scoped catalogs
        SELECT (
            (SELECT COUNT(*) FROM pg_catalog.pg_class WHERE relnamespace = v_schema_oid) +
            (SELECT COUNT(*) FROM pg_catalog.pg_proc WHERE pronamespace = v_schema_oid) +
            (SELECT COUNT(*) FROM pg_catalog.pg_type WHERE typnamespace = v_schema_oid) +
            (SELECT COUNT(*) FROM pg_catalog.pg_operator WHERE oprnamespace = v_schema_oid) +
            (SELECT COUNT(*) FROM pg_catalog.pg_opclass WHERE opcnamespace = v_schema_oid) +
            (SELECT COUNT(*) FROM pg_catalog.pg_opfamily WHERE opfnamespace = v_schema_oid) +
            (SELECT COUNT(*) FROM pg_catalog.pg_conversion WHERE connamespace = v_schema_oid) +
            (SELECT COUNT(*) FROM pg_catalog.pg_collation WHERE collnamespace = v_schema_oid) +
            (SELECT COUNT(*) FROM pg_catalog.pg_ts_config WHERE cfgnamespace = v_schema_oid) +
            (SELECT COUNT(*) FROM pg_catalog.pg_ts_dict WHERE dictnamespace = v_schema_oid) +
            (SELECT COUNT(*) FROM pg_catalog.pg_ts_parser WHERE prsnamespace = v_schema_oid) +
            (SELECT COUNT(*) FROM pg_catalog.pg_ts_template WHERE tmplnamespace = v_schema_oid) +
            (SELECT COUNT(*) FROM pg_catalog.pg_statistic_ext WHERE stxnamespace = v_schema_oid) +
            (SELECT COUNT(*) FROM pg_catalog.pg_extension WHERE extnamespace = v_schema_oid) +
            (SELECT COUNT(*) FROM pg_catalog.pg_default_acl WHERE defaclnamespace = v_schema_oid)
        ) INTO v_count;
        IF v_count > 0 THEN
            RAISE EXCEPTION 'Migration 009 post-flight failed: Domain schema "%" unexpectedly contains % object/statistics/default-ACL entries',
                v_schema_spec.schema_name, v_count;
        END IF;

        SELECT COUNT(*) INTO v_count
        FROM pg_catalog.pg_namespace n,
             aclexplode(COALESCE(n.nspacl, acldefault('n'::"char", n.nspowner))) a
        WHERE n.oid = v_schema_oid
          AND (a.is_grantable OR a.grantee NOT IN (n.nspowner, v_migrator_oid));
        IF v_count > 0 THEN
            RAISE EXCEPTION 'Migration 009 post-flight failed: Domain schema "%" has % unauthorized or grantable ACL entries',
                v_schema_spec.schema_name, v_count;
        END IF;

        SELECT COUNT(*) INTO v_count
        FROM pg_catalog.pg_depend d
        WHERE (d.classid = 'pg_namespace'::regclass AND d.objid = v_schema_oid)
           OR (d.refclassid = 'pg_namespace'::regclass AND d.refobjid = v_schema_oid);
        IF v_count > 0 THEN
            RAISE EXCEPTION 'Migration 009 post-flight failed: Domain schema "%" has % unexpected pg_depend entries',
                v_schema_spec.schema_name, v_count;
        END IF;

        SELECT COUNT(*) INTO v_count
        FROM pg_catalog.pg_shdepend s
        WHERE s.classid = 'pg_namespace'::regclass
          AND s.objid = v_schema_oid
          AND NOT (
              s.dbid = v_current_db_oid
              AND s.refclassid = 'pg_authid'::regclass
              AND (
                  (s.deptype = 'o' AND pg_get_userbyid(s.refobjid) = v_schema_spec.expected_owner)
                  OR (s.deptype = 'a' AND s.refobjid = v_migrator_oid)
              )
          );
        IF v_count > 0 THEN
            RAISE EXCEPTION 'Migration 009 post-flight failed: Domain schema "%" has % unexpected pg_shdepend entries',
                v_schema_spec.schema_name, v_count;
        END IF;
    END LOOP;

    -- 9.4 Verify exact grants, RLS policies on public.schema_migrations, and complete ACL allowlists
    IF NOT has_schema_privilege('toolforge_migrator', 'public', 'USAGE') OR
       NOT has_schema_privilege('toolforge_migrator', 'public', 'CREATE') THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: toolforge_migrator lacks USAGE/CREATE on schema public';
    END IF;

    SELECT string_agg(a.privilege_type, ',' ORDER BY a.privilege_type)
    INTO v_priv_list
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace,
         aclexplode(COALESCE(c.relacl, acldefault('r'::"char", c.relowner))) a
    WHERE n.nspname = 'public'
      AND c.relname = 'schema_migrations'
      AND a.grantee = v_migrator_oid
      AND NOT a.is_grantable;

    IF v_priv_list IS DISTINCT FROM 'INSERT,SELECT' THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: toolforge_migrator non-grantable privileges on public.schema_migrations="%" (expected: INSERT,SELECT)',
            COALESCE(v_priv_list, 'NONE');
    END IF;

    -- Check ALL grantees on public.schema_migrations (only postgres owner, toolforge_migrator, optional non-grantable service_role; zero PUBLIC)
    SELECT a.grantee, a.privilege_type, a.is_grantable
    INTO v_bad_acl
    FROM pg_catalog.pg_class c,
         aclexplode(COALESCE(c.relacl, acldefault('r'::"char", c.relowner))) a
    WHERE c.oid = v_schema_migrations_oid
      AND (
          a.grantee = 0::oid
          OR a.is_grantable
          OR (
              a.grantee <> c.relowner
              AND a.grantee <> v_migrator_oid
              AND (v_service_role_oid IS NULL OR a.grantee <> v_service_role_oid)
          )
      )
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: Unauthorized ACL on public.schema_migrations (grantee_oid=%, priv=%, grantable=%)',
            v_bad_acl.grantee, v_bad_acl.privilege_type, v_bad_acl.is_grantable;
    END IF;

    -- Unconditional pg_catalog.pg_policy inspection (count, names, commands, roles, permissive, USING, WITH CHECK)
    SELECT COUNT(*) INTO v_pol_count
    FROM pg_catalog.pg_policy pol
    WHERE pol.polrelid = v_schema_migrations_oid;

    IF v_pol_count <> 2 THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: Expected exact 2 RLS policies on public.schema_migrations (found: %)', v_pol_count;
    END IF;

    SELECT
        pol.polcmd,
        pol.polpermissive,
        pol.polroles,
        pg_catalog.pg_get_expr(pol.polqual, pol.polrelid) AS using_expr,
        pg_catalog.pg_get_expr(pol.polwithcheck, pol.polrelid) AS check_expr
    INTO v_select_pol
    FROM pg_catalog.pg_policy pol
    WHERE pol.polrelid = v_schema_migrations_oid
      AND pol.polname = 'schema_migrations_migrator_select';

    IF NOT FOUND
       OR v_select_pol.polcmd <> 'r'
       OR v_select_pol.polpermissive IS DISTINCT FROM TRUE
       OR v_select_pol.polroles IS DISTINCT FROM ARRAY[v_migrator_oid]
       OR v_select_pol.using_expr IS DISTINCT FROM 'true'
       OR v_select_pol.check_expr IS NOT NULL THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: Invalid schema_migrations_migrator_select policy definition (cmd=%, permissive=%, roles=%, using=%, check=%)',
            v_select_pol.polcmd, v_select_pol.polpermissive, v_select_pol.polroles,
            v_select_pol.using_expr, v_select_pol.check_expr;
    END IF;

    SELECT
        pol.polcmd,
        pol.polpermissive,
        pol.polroles,
        pg_catalog.pg_get_expr(pol.polqual, pol.polrelid) AS using_expr,
        pg_catalog.pg_get_expr(pol.polwithcheck, pol.polrelid) AS check_expr
    INTO v_insert_pol
    FROM pg_catalog.pg_policy pol
    WHERE pol.polrelid = v_schema_migrations_oid
      AND pol.polname = 'schema_migrations_migrator_insert';

    IF NOT FOUND
       OR v_insert_pol.polcmd <> 'a'
       OR v_insert_pol.polpermissive IS DISTINCT FROM TRUE
       OR v_insert_pol.polroles IS DISTINCT FROM ARRAY[v_migrator_oid]
       OR v_insert_pol.using_expr IS NOT NULL
       OR v_insert_pol.check_expr IS DISTINCT FROM 'true' THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: Invalid schema_migrations_migrator_insert policy definition (cmd=%, permissive=%, roles=%, using=%, check=%)',
            v_insert_pol.polcmd, v_insert_pol.polpermissive, v_insert_pol.polroles,
            v_insert_pol.using_expr, v_insert_pol.check_expr;
    END IF;

    -- Confirm complete per-class ACL allowlists across public and app_* AND zero leakage to non-migrator/unauthorized roles
    SELECT c.relname, a.grantee, a.privilege_type, a.is_grantable
    INTO v_bad_acl
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace,
         aclexplode(COALESCE(c.relacl, acldefault('r'::"char", c.relowner))) a
    WHERE n.nspname = ANY(ARRAY['public'] || v_domain_schemas)
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND NOT EXISTS (
          SELECT 1 FROM pg_catalog.pg_depend dep
          WHERE dep.classid = 'pg_class'::regclass AND dep.objid = c.oid AND dep.deptype = 'e'
      )
      AND (
          a.grantee = 0::oid
          OR a.is_grantable
          OR (
              a.grantee <> c.relowner
              AND NOT (
                  c.oid = v_schema_migrations_oid
                  AND a.grantee = v_migrator_oid
                  AND a.privilege_type IN ('SELECT', 'INSERT')
              )
              AND NOT (a.grantee = ANY(v_permitted_rel_grantees))
          )
      )
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: Unauthorized relation ACL on "%" (grantee_oid=%, privilege=%, grantable=%)',
            v_bad_acl.relname, v_bad_acl.grantee, v_bad_acl.privilege_type, v_bad_acl.is_grantable;
    END IF;

    SELECT c.relname || '.' || att.attname AS target_col, a.grantee, a.privilege_type, a.is_grantable
    INTO v_bad_acl
    FROM pg_catalog.pg_attribute att
    JOIN pg_catalog.pg_class c ON c.oid = att.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace,
         aclexplode(att.attacl) a
    WHERE n.nspname = ANY(ARRAY['public'] || v_domain_schemas)
      AND att.attnum > 0
      AND NOT att.attisdropped
      AND att.attacl IS NOT NULL
      AND (
          a.grantee = 0::oid
          OR a.is_grantable
          OR (a.grantee <> c.relowner AND NOT (a.grantee = ANY(v_permitted_col_grantees)))
      )
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: Unauthorized column ACL on "%" (grantee_oid=%, privilege=%, grantable=%)',
            v_bad_acl.target_col, v_bad_acl.grantee, v_bad_acl.privilege_type, v_bad_acl.is_grantable;
    END IF;

    SELECT c.relname, a.grantee, a.privilege_type, a.is_grantable
    INTO v_bad_acl
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace,
         aclexplode(COALESCE(c.relacl, acldefault('s'::"char", c.relowner))) a
    WHERE n.nspname = ANY(ARRAY['public'] || v_domain_schemas)
      AND c.relkind = 'S'
      AND NOT EXISTS (
          SELECT 1 FROM pg_catalog.pg_depend dep
          WHERE dep.classid = 'pg_class'::regclass AND dep.objid = c.oid AND dep.deptype = 'e'
      )
      AND (
          a.grantee = 0::oid
          OR a.is_grantable
          OR (a.grantee <> c.relowner AND NOT (a.grantee = ANY(v_permitted_seq_grantees)))
      )
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: Unauthorized sequence ACL on "%" (grantee_oid=%, privilege=%, grantable=%)',
            v_bad_acl.relname, v_bad_acl.grantee, v_bad_acl.privilege_type, v_bad_acl.is_grantable;
    END IF;

    SELECT a.grantee, a.privilege_type, a.is_grantable
    INTO v_bad_acl
    FROM pg_catalog.pg_namespace n,
         aclexplode(COALESCE(n.nspacl, acldefault('n'::"char", n.nspowner))) a
    WHERE n.nspname = 'public'
      AND (
          a.is_grantable
          OR (a.grantee = 0::oid AND a.privilege_type <> 'USAGE')
          OR (a.privilege_type = 'CREATE' AND a.grantee <> n.nspowner AND NOT (a.grantee = ANY(v_permitted_public_schema_create_grantees)))
          OR (a.privilege_type <> 'CREATE' AND a.grantee <> n.nspowner AND NOT (a.grantee = ANY(v_permitted_public_schema_usage_grantees)))
      )
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: Unauthorized schema ACL on public (grantee_oid=%, privilege=%, grantable=%)',
            v_bad_acl.grantee, v_bad_acl.privilege_type, v_bad_acl.is_grantable;
    END IF;

    SELECT p.proname, a.grantee, a.privilege_type, a.is_grantable
    INTO v_bad_acl
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace,
         aclexplode(COALESCE(p.proacl, acldefault('f'::"char", p.proowner))) a
    WHERE n.nspname = ANY(ARRAY['public'] || v_domain_schemas)
      AND NOT EXISTS (
          SELECT 1 FROM pg_catalog.pg_depend dep
          WHERE dep.classid = 'pg_proc'::regclass
            AND dep.objid = p.oid
            AND dep.deptype = 'e'
      )
      AND (
          a.grantee = 0::oid
          OR a.is_grantable
          OR (a.grantee <> p.proowner AND NOT (a.grantee = ANY(v_permitted_routine_grantees)))
      )
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: Unauthorized routine ACL on "%" (grantee_oid=%, privilege=%, grantable=%)',
            v_bad_acl.proname, v_bad_acl.grantee, v_bad_acl.privilege_type, v_bad_acl.is_grantable;
    END IF;

    SELECT t.typname, a.grantee, a.privilege_type, a.is_grantable
    INTO v_bad_acl
    FROM pg_catalog.pg_type t
    JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace,
         aclexplode(COALESCE(t.typacl, acldefault('T'::"char", t.typowner))) a
    WHERE n.nspname = ANY(ARRAY['public'] || v_domain_schemas)
      AND t.typrelid = 0
      AND t.typelem = 0
      AND NOT EXISTS (
          SELECT 1 FROM pg_catalog.pg_depend dep
          WHERE dep.classid = 'pg_type'::regclass
            AND dep.objid = t.oid
            AND dep.deptype = 'e'
      )
      AND (
          a.grantee = 0::oid
          OR a.is_grantable
          OR (a.grantee <> t.typowner AND NOT (a.grantee = ANY(v_permitted_type_grantees)))
      )
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: Unauthorized standalone type ACL on "%" (grantee_oid=%, privilege=%, grantable=%)',
            v_bad_acl.typname, v_bad_acl.grantee, v_bad_acl.privilege_type, v_bad_acl.is_grantable;
    END IF;

    SELECT COALESCE(n.nspname, '<global>') AS schema_name,
           pg_get_userbyid(d.defaclrole) AS defacl_owner,
           d.defaclobjtype,
           a.grantee,
           a.privilege_type,
           a.is_grantable
    INTO v_bad_acl
    FROM pg_catalog.pg_default_acl d
    LEFT JOIN pg_catalog.pg_namespace n ON n.oid = d.defaclnamespace,
         aclexplode(d.defaclacl) a
    WHERE d.defaclrole = ANY(v_target_role_oids)
       OR a.grantee = ANY(v_target_role_oids)
       OR n.nspname = ANY(v_domain_schemas)
       OR (
           (d.defaclrole = 'postgres'::regrole OR n.nspname = 'public')
           AND (
               a.grantee = 0::oid
               OR a.grantee = ANY(v_public_grantee_oids)
               OR a.is_grantable
               OR (a.grantee <> d.defaclrole AND (v_service_role_oid IS NULL OR a.grantee <> v_service_role_oid))
           )
       )
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: Unauthorized pg_default_acl (schema=%, owner=%, objtype=%, grantee_oid=%, priv=%, grantable=%)',
            v_bad_acl.schema_name, v_bad_acl.defacl_owner, v_bad_acl.defaclobjtype,
            v_bad_acl.grantee, v_bad_acl.privilege_type, v_bad_acl.is_grantable;
    END IF;

    -- Also verify zero leakage to runtime/owner/migrator across cluster-wide non-public schemas & cluster catalogs
    SELECT (
        (SELECT COUNT(*) FROM pg_catalog.pg_class c, aclexplode(COALESCE(c.relacl, acldefault(CASE WHEN c.relkind = 'S' THEN 's'::"char" ELSE 'r'::"char" END, c.relowner))) a
          WHERE a.grantee = ANY(v_target_role_oids)
            AND NOT (a.grantee = v_migrator_oid AND (c.oid = v_schema_migrations_oid OR c.relowner = v_migrator_oid))) +
        (SELECT COUNT(*) FROM pg_catalog.pg_attribute att, aclexplode(att.attacl) a
          WHERE att.attnum > 0 AND NOT att.attisdropped AND att.attacl IS NOT NULL AND a.grantee = ANY(v_target_role_oids)) +
        (SELECT COUNT(*) FROM pg_catalog.pg_namespace n, aclexplode(COALESCE(n.nspacl, acldefault('n'::"char", n.nspowner))) a
          WHERE n.nspname <> ALL(ARRAY['public'] || v_domain_schemas) AND a.grantee = ANY(v_target_role_oids)) +
        (SELECT COUNT(*) FROM pg_catalog.pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f'::"char", p.proowner))) a
          WHERE a.grantee = ANY(v_target_role_oids)) +
        (SELECT COUNT(*) FROM pg_catalog.pg_type t, aclexplode(COALESCE(t.typacl, acldefault('T'::"char", t.typowner))) a
          WHERE t.typrelid = 0 AND t.typelem = 0 AND a.grantee = ANY(v_target_role_oids)) +
        (SELECT COUNT(*) FROM pg_catalog.pg_database db, aclexplode(COALESCE(db.datacl, acldefault('d'::"char", db.datdba))) a
          WHERE a.grantee = ANY(v_target_role_oids)) +
        (SELECT COUNT(*) FROM pg_catalog.pg_language l, aclexplode(COALESCE(l.lanacl, acldefault('l'::"char", l.lanowner))) a
          WHERE a.grantee = ANY(v_target_role_oids)) +
        (SELECT COUNT(*) FROM pg_catalog.pg_tablespace ts, aclexplode(COALESCE(ts.spcacl, acldefault('t'::"char", ts.spcowner))) a
          WHERE a.grantee = ANY(v_target_role_oids)) +
        (SELECT COUNT(*) FROM pg_catalog.pg_foreign_data_wrapper fdw, aclexplode(COALESCE(fdw.fdwacl, acldefault('F'::"char", fdw.fdwowner))) a
          WHERE a.grantee = ANY(v_target_role_oids)) +
        (SELECT COUNT(*) FROM pg_catalog.pg_foreign_server srv, aclexplode(COALESCE(srv.srvacl, acldefault('S'::"char", srv.srvowner))) a
          WHERE a.grantee = ANY(v_target_role_oids)) +
        (SELECT COUNT(*) FROM pg_catalog.pg_parameter_acl pa, aclexplode(pa.paracl) a
          WHERE pa.paracl IS NOT NULL AND a.grantee = ANY(v_target_role_oids))
    ) INTO v_count;

    IF v_count > 0 THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: Found % unauthorized cluster-wide or cross-schema ACL grants to ToolForge roles', v_count;
    END IF;

    -- 9.5 Final cluster-wide pg_shdepend verification across all 8 roles (PostgreSQL 16+ documented deptypes:
    --     'o' OWNER, 'a' ACL, 'i' INITACL, 'r' POLICY; 'p' PIN applies strictly to initdb-pinned system objects).
    -- A. Forbidden deptypes ('i', 'p', unexpected) and cross-database or dbid=0 entries across all 8 roles
    SELECT COUNT(*), string_agg(DISTINCT s.deptype::text, ',')
    INTO v_count, v_dep_types
    FROM pg_catalog.pg_shdepend s
    WHERE s.refclassid = 'pg_authid'::regclass
      AND s.refobjid = ANY(v_target_role_oids)
      AND (
          s.deptype NOT IN ('o', 'a', 'r')
          OR s.dbid IS DISTINCT FROM v_current_db_oid
      );

    IF v_count > 0 THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: Found % unexpected or cross-database pg_shdepend entries (deptypes: %)',
            v_count, v_dep_types;
    END IF;

    -- B. Runtime roles (toolforge_app, toolforge_recovery, toolforge_signer) must have ZERO pg_shdepend entries
    SELECT COUNT(*) INTO v_count
    FROM pg_catalog.pg_shdepend s
    JOIN pg_catalog.pg_roles r ON r.oid = s.refobjid
    WHERE s.refclassid = 'pg_authid'::regclass
      AND r.rolname IN ('toolforge_app', 'toolforge_recovery', 'toolforge_signer');

    IF v_count > 0 THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: Runtime roles hold % unexpected pg_shdepend entries', v_count;
    END IF;

    -- C. Each domain owner role must own ONLY its exact own domain schema ('o', current DB) and hold zero ACL ('a') or policy ('r') deps
    FOR v_schema_spec IN
        SELECT * FROM (
            VALUES
                ('app_identity', 'toolforge_id_owner'),
                ('app_finance', 'toolforge_fin_owner'),
                ('app_execution', 'toolforge_exec_owner'),
                ('app_recovery', 'toolforge_rec_owner')
        ) AS d(schema_name, owner_role)
    LOOP
        v_schema_oid := v_schema_spec.schema_name::regnamespace::oid;
        v_role_oid := v_schema_spec.owner_role::regrole::oid;

        SELECT COUNT(*) INTO v_count
        FROM pg_catalog.pg_shdepend s
        WHERE s.refclassid = 'pg_authid'::regclass
          AND s.refobjid = v_role_oid
          AND NOT (
              s.dbid = v_current_db_oid
              AND s.deptype = 'o'
              AND s.classid = 'pg_namespace'::regclass
              AND s.objid = v_schema_oid
          );

        IF v_count > 0 THEN
            RAISE EXCEPTION 'Migration 009 post-flight failed: Owner role "%" holds % unexpected pg_shdepend entries outside schema "%"',
                v_schema_spec.owner_role, v_count, v_schema_spec.schema_name;
        END IF;
    END LOOP;

    -- D. toolforge_migrator pg_shdepend entries must strictly match current-DB transferred tables/sequences (plus indexes/TOAST/rowtypes),
    --    expected schema_migrations + 5 schema ACLs ('a'), and the 2 scoped schema_migrations RLS policies ('r').
    SELECT COUNT(*), string_agg(DISTINCT s.deptype::text, ',')
    INTO v_count, v_dep_types
    FROM pg_catalog.pg_shdepend s
    WHERE s.refclassid = 'pg_authid'::regclass
      AND s.refobjid = v_migrator_oid
      AND NOT (
          s.dbid = v_current_db_oid
          AND (
              -- Owned classes: 21 tables, 3 sequences, their indexes, or their TOAST tables/indexes
              (
                  s.deptype = 'o'
                  AND s.classid = 'pg_class'::regclass
                  AND (
                      EXISTS (
                          SELECT 1 FROM pg_catalog.pg_class c
                          JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                          WHERE c.oid = s.objid
                            AND n.nspname = 'public'
                            AND (c.relname = ANY(v_target_tables) OR c.relname = ANY(v_target_sequences))
                      )
                      OR EXISTS (
                          SELECT 1 FROM pg_catalog.pg_index ix
                          JOIN pg_catalog.pg_class pt ON pt.oid = ix.indrelid
                          JOIN pg_catalog.pg_namespace pn ON pn.oid = pt.relnamespace
                          WHERE ix.indexrelid = s.objid
                            AND pn.nspname = 'public'
                            AND pt.relname = ANY(v_target_tables)
                      )
                      OR EXISTS (
                          SELECT 1 FROM pg_catalog.pg_class pt
                          JOIN pg_catalog.pg_namespace pn ON pn.oid = pt.relnamespace
                          LEFT JOIN pg_catalog.pg_index tx ON tx.indrelid = pt.reltoastrelid
                          WHERE pn.nspname = 'public'
                            AND pt.relname = ANY(v_target_tables)
                            AND (pt.reltoastrelid = s.objid OR tx.indexrelid = s.objid)
                      )
                  )
              )
              OR
              -- Owned row/array types auto-attached to those 21 tables or 3 sequences (or TOAST reltypes)
              (
                  s.deptype = 'o'
                  AND s.classid = 'pg_type'::regclass
                  AND EXISTS (
                      SELECT 1 FROM pg_catalog.pg_type tp
                      JOIN pg_catalog.pg_class c ON c.oid = tp.typrelid
                      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                      WHERE (tp.oid = s.objid OR tp.typarray = s.objid)
                        AND (
                            (n.nspname = 'public' AND (c.relname = ANY(v_target_tables) OR c.relname = ANY(v_target_sequences)))
                            OR EXISTS (
                                SELECT 1 FROM pg_catalog.pg_class pt
                                JOIN pg_catalog.pg_namespace pn ON pn.oid = pt.relnamespace
                                WHERE pn.nspname = 'public'
                                  AND pt.relname = ANY(v_target_tables)
                                  AND pt.reltoastrelid = c.oid
                            )
                        )
                  )
              )
              OR
              -- Explicit ACL grants: public.schema_migrations + public + 4 domain schemas
              (
                  s.deptype = 'a'
                  AND (
                      (s.classid = 'pg_class'::regclass AND s.objid = v_schema_migrations_oid)
                      OR (
                          s.classid = 'pg_namespace'::regclass
                          AND s.objid IN (
                              'public'::regnamespace::oid,
                              'app_identity'::regnamespace::oid,
                              'app_finance'::regnamespace::oid,
                              'app_execution'::regnamespace::oid,
                              'app_recovery'::regnamespace::oid
                          )
                      )
                  )
              )
              OR
              -- Scoped RLS policies on public.schema_migrations
              (
                  s.deptype = 'r'
                  AND s.classid = 'pg_policy'::regclass
                  AND EXISTS (
                      SELECT 1 FROM pg_catalog.pg_policy pol
                      WHERE pol.oid = s.objid
                        AND pol.polrelid = v_schema_migrations_oid
                        AND pol.polname IN ('schema_migrations_migrator_select', 'schema_migrations_migrator_insert')
                  )
              )
          )
      );

    IF v_count > 0 THEN
        RAISE EXCEPTION 'Migration 009 post-flight failed: toolforge_migrator holds % unexpected pg_shdepend entries (deptypes: %)',
            v_count, v_dep_types;
    END IF;

    -- 9.6 Post-flight completion notice (explicitly stating pg_authid verification scope)
    IF v_pg_authid_readable THEN
        RAISE NOTICE 'Migration 009 post-flight integrity verification passed (including direct pg_authid PASSWORD NULL inspection).';
    ELSE
        RAISE NOTICE 'Migration 009 post-flight catalog verification passed. NOTE: pg_catalog.pg_authid is unreadable by non-superuser "%" — PASSWORD NULL enforcement relied on Part 2 SQL clauses and requires privileged platform audit for independent verifier proof.', current_user;
    END IF;
END $$;
