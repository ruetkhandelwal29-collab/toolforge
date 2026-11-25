-- ========================================================================
-- ToolForge — Migration 011: Default Privilege Hardening for toolforge_migrator
-- ========================================================================
-- Architectural Context:
-- - Migration 008 neutralized global and schema-level default privileges for role 'postgres'
--   to shield PostgREST API callers (anon, authenticated, PUBLIC).
-- - Migration 009 transferred table and sequence ownership to 'toolforge_migrator'.
-- - In PostgreSQL, ALTER DEFAULT PRIVILEGES is scoped strictly to the role creating objects.
-- - This migration ensures that any future tables, sequences, or routines created
--   by 'toolforge_migrator' automatically deny public access by default.
--
-- Security & Privilege Invariants:
-- - Separate statements for each object type (TABLES, SEQUENCES, ROUTINES).
-- - Applies to the global default privileges of 'toolforge_migrator'.
-- - Revokes all default privileges from anon, authenticated, PUBLIC.
-- - Does NOT modify existing object privileges.
-- - Does NOT introduce permissive RLS policies.
-- - Executed as 'toolforge_migrator'.
-- ========================================================================

ALTER DEFAULT PRIVILEGES FOR ROLE toolforge_migrator
REVOKE ALL ON TABLES FROM anon, authenticated, PUBLIC;

ALTER DEFAULT PRIVILEGES FOR ROLE toolforge_migrator
REVOKE ALL ON SEQUENCES FROM anon, authenticated, PUBLIC;

ALTER DEFAULT PRIVILEGES FOR ROLE toolforge_migrator
REVOKE ALL ON ROUTINES FROM anon, authenticated, PUBLIC;
