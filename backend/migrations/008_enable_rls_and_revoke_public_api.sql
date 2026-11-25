-- ========================================================================
-- ToolForge — Migration 008: Database Security Hardening & PostgREST API Shielding
-- ========================================================================
-- Architectural Context:
-- - The ToolForge React frontend communicates strictly with the Express API
--   backend on port 4000. It never queries Supabase PostgREST directly for data.
-- - The Express API backend connects directly to PostgreSQL as the 'postgres'
--   role (table owner).
-- - In PostgreSQL, table owners bypass Row Level Security by default when
--   FORCE ROW LEVEL SECURITY is not set.
-- - Supabase exposes PostgREST automatically at /rest/v1/ on the public internet,
--   operating under the 'anon' (unauthenticated) and 'authenticated' (logged-in) roles.
--
-- Security Controls Implemented in this Migration:
-- 1. Enable Row Level Security (RLS) on all 22 public application tables with
--    zero permissive policies (unconditional default-deny for PostgREST callers).
-- 2. Revoke all existing permissions on tables, sequences, and routines in schema
--    'public' from anon, authenticated, AND PUBLIC.
-- 3. Neutralize Supabase's global default table and sequence grants for role postgres.
-- 4. Neutralize global default routine grants to anon and authenticated for role postgres.
-- 5. Broadcast cache invalidation notification to PostgREST upon commit.
--
-- Future Routine Security Policy:
-- - In PostgreSQL, built-in engine defaults grant EXECUTE to PUBLIC on routines.
-- - Any future migration creating a routine in schema 'public' MUST explicitly include:
--     REVOKE ALL ON FUNCTION public.<func_name>(<args>) FROM PUBLIC, anon, authenticated;
-- - This policy is enforced via automated static CI assertions.
-- ========================================================================

-- ------------------------------------------------------------------------
-- PART 1: ENABLE ROW LEVEL SECURITY ON ALL 22 PUBLIC APPLICATION TABLES
-- ------------------------------------------------------------------------
-- Enforces default-deny for PostgREST. Table owner 'postgres' retains direct access.
ALTER TABLE IF EXISTS agent_capabilities   ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS agent_run_steps      ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS agent_runs           ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS agents               ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS audit_logs           ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS categories           ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS creator_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS favorites            ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS idempotency_keys     ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS notifications        ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS profiles             ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS reports              ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS reviews              ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS schema_migrations    ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS tool_runs            ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS tools                ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS transactions         ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS user_credits         ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS workflow_runs        ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS workflow_step_runs   ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS workflow_steps       ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS workflows            ENABLE ROW LEVEL SECURITY;

-- ------------------------------------------------------------------------
-- PART 2: REVOKE EXISTING OBJECT PRIVILEGES IN SCHEMA PUBLIC
-- ------------------------------------------------------------------------
-- Cleanses any existing object permissions in public from anon, authenticated,
-- and the universal PUBLIC role to prevent privilege inheritance.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated, PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated, PUBLIC;
REVOKE ALL ON ALL ROUTINES IN SCHEMA public FROM anon, authenticated, PUBLIC;

-- ------------------------------------------------------------------------
-- PART 3: RESTRICT DEFAULT PRIVILEGES FOR ROLE POSTGRES
-- ------------------------------------------------------------------------
-- A. Neutralize Supabase global default table and sequence grants cluster-wide:
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE ALL ON TABLES FROM anon, authenticated, PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE ALL ON SEQUENCES FROM anon, authenticated, PUBLIC;

-- B. Revoke global default routine execution from web roles:
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE ALL ON ROUTINES FROM anon, authenticated;

-- C. Apply schema-specific default restrictions for tables and sequences in schema public:
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated, PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated, PUBLIC;

-- ------------------------------------------------------------------------
-- PART 4: SIGNAL POSTGREST SCHEMA CACHE RELOAD
-- ------------------------------------------------------------------------
-- Prompts PostgREST to reload its schema cache immediately upon transaction commit.
NOTIFY pgrst, 'reload schema';
