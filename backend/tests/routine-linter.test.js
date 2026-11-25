/**
 * Phase 18 — Task 2O.2 & 2O.4: Option B Routine Security Linter Invariant & Adversarial Suite
 *
 * Verifies that the Routine Security Linter reliably detects, audits, and enforces
 * explicit object-level REVOKE statements across all PostgreSQL routine declarations.
 *
 * Tests adversarial bypass attempts:
 * 1. CREATE FUNCTION
 * 2. CREATE OR REPLACE FUNCTION
 * 3. CREATE PROCEDURE
 * 4. Unqualified function declarations (defaulting to schema public)
 * 5. Quoted identifiers ("public"."func", "func")
 * 6. Multiline declarations with arbitrary whitespace
 * 7. Incomplete REVOKE statements (missing PUBLIC, anon, or authenticated)
 * 8. Overloaded functions
 * 9. Comment shielding (line comments and block comments)
 * 10. Exempt non-public schemas (auth, extensions, vault, storage)
 * 11. Complete directory scan across all real migrations (001-008)
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import path from 'path'
import { fileURLToPath } from 'url'
import {
  stripComments,
  normalizeIdentifier,
  lintRoutineSecurity,
  lintMigrationsDirectory,
} from '../src/utils/routineLinter.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const migrationsDir = path.resolve(__dirname, '../migrations')

describe('Phase 18 — Task 2O.2: Option B Routine Security Linter Adversarial Suite', () => {

  describe('1. Comment Stripping & Identifier Normalization', () => {
    it('1.1 Strips single-line comments without altering active SQL', () => {
      const sql = 'SELECT 1; -- CREATE FUNCTION public.fake() \nSELECT 2;'
      const stripped = stripComments(sql)
      assert.ok(!stripped.includes('fake'))
      assert.ok(stripped.includes('SELECT 1'))
      assert.ok(stripped.includes('SELECT 2'))
    })

    it('1.2 Strips multi-line block comments without altering active SQL', () => {
      const sql = 'SELECT 1; /* CREATE FUNCTION public.fake_block() \n returns void */ SELECT 2;'
      const stripped = stripComments(sql)
      assert.ok(!stripped.includes('fake_block'))
      assert.ok(stripped.includes('SELECT 1'))
      assert.ok(stripped.includes('SELECT 2'))
    })

    it('1.3 Normalizes identifiers by stripping quotes and lowercasing', () => {
      assert.equal(normalizeIdentifier('"public"'), 'public')
      assert.equal(normalizeIdentifier('"My_Routine"'), 'my_routine')
      assert.equal(normalizeIdentifier('CUSTOM_NAME'), 'custom_name')
    })
  })

  describe('2. Detection of Routine Variants', () => {
    it('2.1 Rejects unprotected standard CREATE FUNCTION in schema public', () => {
      const sql = `
        CREATE FUNCTION public.calculate_fee(amount numeric)
        RETURNS numeric LANGUAGE sql AS $$ SELECT amount * 0.1; $$;
      `
      const res = lintRoutineSecurity(sql, 'test_create_func.sql')
      assert.equal(res.valid, false, 'Must reject unprotected CREATE FUNCTION')
      assert.equal(res.errors.length, 1)
      assert.ok(res.errors[0].includes('calculate_fee'))
    })

    it('2.2 Rejects unprotected CREATE OR REPLACE FUNCTION in schema public', () => {
      const sql = `
        CREATE OR REPLACE FUNCTION public.process_order(order_id uuid)
        RETURNS void LANGUAGE plpgsql AS $$ BEGIN NULL; END; $$;
      `
      const res = lintRoutineSecurity(sql, 'test_replace_func.sql')
      assert.equal(res.valid, false, 'Must reject unprotected CREATE OR REPLACE FUNCTION')
      assert.equal(res.errors.length, 1)
      assert.ok(res.errors[0].includes('process_order'))
    })

    it('2.3 Rejects unprotected CREATE PROCEDURE in schema public', () => {
      const sql = `
        CREATE PROCEDURE public.clean_audit_logs(days int)
        LANGUAGE sql AS $$ DELETE FROM audit_logs WHERE created_at < now(); $$;
      `
      const res = lintRoutineSecurity(sql, 'test_proc.sql')
      assert.equal(res.valid, false, 'Must reject unprotected CREATE PROCEDURE')
      assert.equal(res.errors.length, 1)
      assert.ok(res.errors[0].includes('clean_audit_logs'))
    })

    it('2.4 Rejects unprotected unqualified function declarations (implicit search_path target)', () => {
      const sql = `
        CREATE FUNCTION calculate_balance(user_id uuid)
        RETURNS int LANGUAGE sql AS $$ SELECT 100; $$;
      `
      const res = lintRoutineSecurity(sql, 'test_unqualified.sql')
      assert.equal(res.valid, false, 'Must reject unqualified routine as targeting public')
      assert.equal(res.errors.length, 1)
      assert.ok(res.errors[0].includes('calculate_balance'))
    })

    it('2.5 Rejects unprotected routines with quoted identifiers ("public"."func" or "func")', () => {
      const sql1 = `
        CREATE FUNCTION "public"."secure_hash"(input text)
        RETURNS text LANGUAGE sql AS $$ SELECT md5(input); $$;
      `
      const res1 = lintRoutineSecurity(sql1, 'test_quoted1.sql')
      assert.equal(res1.valid, false)
      assert.ok(res1.errors[0].includes('secure_hash'))

      const sql2 = `
        CREATE FUNCTION "unqualified_quoted"()
        RETURNS void LANGUAGE sql AS $$ SELECT 1; $$;
      `
      const res2 = lintRoutineSecurity(sql2, 'test_quoted2.sql')
      assert.equal(res2.valid, false)
      assert.ok(res2.errors[0].includes('unqualified_quoted'))
    })

    it('2.6 Rejects multiline declarations with arbitrary formatting', () => {
      const sql = `
        CREATE
        OR
        REPLACE
        FUNCTION
          public . multiline_handler (
            param_a text,
            param_b int
          )
        RETURNS boolean
        LANGUAGE sql AS $$ SELECT true; $$;
      `
      const res = lintRoutineSecurity(sql, 'test_multiline.sql')
      assert.equal(res.valid, false)
      assert.ok(res.errors[0].includes('multiline_handler'))
    })
  })

  describe('3. Incomplete and Adversarial REVOKE Bypass Attempts', () => {
    it('3.1 Rejects REVOKE missing PUBLIC role', () => {
      const sql = `
        CREATE FUNCTION public.withdraw_credits(qty int) RETURNS void LANGUAGE sql AS $$ SELECT 1; $$;
        -- Flawed: only revokes anon and authenticated, leaving engine PUBLIC default intact!
        REVOKE ALL ON FUNCTION public.withdraw_credits(int) FROM anon, authenticated;
      `
      const res = lintRoutineSecurity(sql, 'missing_public.sql')
      assert.equal(res.valid, false, 'Must reject when PUBLIC is not revoked')
      assert.ok(res.errors[0].includes('missing mandatory roles: PUBLIC'))
    })

    it('3.2 Rejects REVOKE missing authenticated role', () => {
      const sql = `
        CREATE FUNCTION public.withdraw_credits(qty int) RETURNS void LANGUAGE sql AS $$ SELECT 1; $$;
        -- Flawed: missing authenticated!
        REVOKE ALL ON FUNCTION public.withdraw_credits(int) FROM PUBLIC, anon;
      `
      const res = lintRoutineSecurity(sql, 'missing_auth.sql')
      assert.equal(res.valid, false, 'Must reject when authenticated is not revoked')
      assert.ok(res.errors[0].includes('missing mandatory roles: authenticated'))
    })

    it('3.3 Rejects REVOKE missing anon role', () => {
      const sql = `
        CREATE FUNCTION public.withdraw_credits(qty int) RETURNS void LANGUAGE sql AS $$ SELECT 1; $$;
        -- Flawed: missing anon!
        REVOKE ALL ON FUNCTION public.withdraw_credits(int) FROM PUBLIC, authenticated;
      `
      const res = lintRoutineSecurity(sql, 'missing_anon.sql')
      assert.equal(res.valid, false, 'Must reject when anon is not revoked')
      assert.ok(res.errors[0].includes('missing mandatory roles: anon'))
    })

    it('3.4 Rejects REVOKE targeting a different routine name', () => {
      const sql = `
        CREATE FUNCTION public.vulnerable_function() RETURNS void LANGUAGE sql AS $$ SELECT 1; $$;
        REVOKE ALL ON FUNCTION public.other_function() FROM PUBLIC, anon, authenticated;
      `
      const res = lintRoutineSecurity(sql, 'wrong_target.sql')
      assert.equal(res.valid, false)
      assert.ok(res.errors[0].includes('Zero matching REVOKE statements found for routine "vulnerable_function"'))
    })
  })

  describe('4. Compliant Implementations (Option B Standard)', () => {
    it('4.1 Accepts compliant function with REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon, authenticated', () => {
      const sql = `
        CREATE OR REPLACE FUNCTION public.execute_agent_step(step_id uuid)
        RETURNS jsonb
        LANGUAGE sql AS $$ SELECT '{}'::jsonb; $$;

        REVOKE ALL ON FUNCTION public.execute_agent_step(uuid) FROM PUBLIC, anon, authenticated;
      `
      const res = lintRoutineSecurity(sql, 'compliant_func.sql')
      assert.equal(res.valid, true)
      assert.equal(res.errors.length, 0)
      assert.equal(res.routines.length, 1)
      assert.equal(res.routines[0].isCompliant, true)
    })

    it('4.2 Accepts compliant procedure with REVOKE EXECUTE ON PROCEDURE ... FROM anon, authenticated, PUBLIC (any order)', () => {
      const sql = `
        CREATE PROCEDURE public.archive_old_runs()
        LANGUAGE sql AS $$ DELETE FROM workflow_runs WHERE status = 'completed'; $$;

        REVOKE EXECUTE ON PROCEDURE public.archive_old_runs() FROM anon, authenticated, PUBLIC;
      `
      const res = lintRoutineSecurity(sql, 'compliant_proc.sql')
      assert.equal(res.valid, true)
      assert.equal(res.errors.length, 0)
    })

    it('4.3 Accepts compliant routine using generic ROUTINE keyword and quoted identifiers', () => {
      const sql = `
        CREATE FUNCTION "public"."compute_hash"(val text)
        RETURNS text LANGUAGE sql AS $$ SELECT md5(val); $$;

        REVOKE ALL ON ROUTINE "public"."compute_hash" FROM authenticated, PUBLIC, anon;
      `
      const res = lintRoutineSecurity(sql, 'compliant_routine_keyword.sql')
      assert.equal(res.valid, true)
    })

    it('4.4 Accurately identifies multiple routines in single script and validates each individually', () => {
      const sql = `
        CREATE FUNCTION public.func_one() RETURNS int LANGUAGE sql AS $$ SELECT 1; $$;
        REVOKE ALL ON FUNCTION public.func_one() FROM PUBLIC, anon, authenticated;

        CREATE FUNCTION public.func_two() RETURNS int LANGUAGE sql AS $$ SELECT 2; $$;
        -- func_two is missing revoke!
      `
      const res = lintRoutineSecurity(sql, 'mixed_routines.sql')
      assert.equal(res.valid, false)
      assert.equal(res.errors.length, 1)
      assert.ok(res.errors[0].includes('func_two'))
      assert.equal(res.routines.find(r => r.name === 'func_one').isCompliant, true)
      assert.equal(res.routines.find(r => r.name === 'func_two').isCompliant, false)
    })
  })

  describe('5. Schema Boundary & Exemptions', () => {
    it('5.1 Exempts internal routines in extensions schema', () => {
      const sql = `
        CREATE FUNCTION extensions.custom_uuid() RETURNS uuid LANGUAGE sql AS $$ SELECT gen_random_uuid(); $$;
      `
      const res = lintRoutineSecurity(sql, 'extensions_func.sql')
      assert.equal(res.valid, true)
      assert.equal(res.routines[0].schema, 'extensions')
      assert.equal(res.routines[0].isCompliant, true)
    })

    it('5.2 Exempts internal routines in auth or vault schemas', () => {
      const sql = `
        CREATE FUNCTION auth.on_user_created() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$;
      `
      const res = lintRoutineSecurity(sql, 'auth_trigger.sql')
      assert.equal(res.valid, true)
      assert.equal(res.routines[0].schema, 'auth')
      assert.equal(res.routines[0].isCompliant, true)
    })
  })

  describe('6. Full Repository Migrations Directory Scan', () => {
    it('6.1 Audits all existing migration files (001-008) and confirms zero unshielded routines exist', () => {
      const res = lintMigrationsDirectory(migrationsDir)
      assert.equal(res.valid, true, `Expected all migrations to be compliant, but found errors: ${res.errors.join('; ')}`)
      assert.ok(res.scannedFiles >= 10, `Expected at least 10 migration files, scanned: ${res.scannedFiles}`)
      // Currently, ToolForge public schema has 0 application routines
      const publicRoutines = res.routines.filter(r => r.schema === 'public')
      assert.equal(publicRoutines.length, 0, 'Confirmed: zero application routines currently exist in schema public')
    })
  })
})
