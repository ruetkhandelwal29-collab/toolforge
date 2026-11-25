/**
 * Apply Migration 004: Atomic Budget Reservations on agent_runs
 * Usage: cd backend; node scripts/migrate-phase13-3-reservations.js
 */

import dotenv from 'dotenv'
dotenv.config()

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { pool, query } from '../src/config/database.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

async function run() {
  console.log('── Running Phase 13.3 Migration: 004_agent_runs_budget_reservations.sql ──')
  const migrationPath = path.resolve(__dirname, '../migrations/004_agent_runs_budget_reservations.sql')
  const sql = fs.readFileSync(migrationPath, 'utf8')

  try {
    await query(sql)
    console.log('✅ Migration applied successfully.')

    // Verify column exists
    const check = await query(`
      SELECT column_name, data_type, column_default, is_nullable
      FROM information_schema.columns
      WHERE table_name = 'agent_runs' AND column_name = 'credits_reserved'
    `)

    if (check.rows.length > 0) {
      console.log('✅ Verified column "credits_reserved" exists in "agent_runs":', check.rows[0])
    } else {
      console.error('❌ Column "credits_reserved" not found in "agent_runs"!')
      process.exit(1)
    }

    process.exit(0)
  } catch (err) {
    console.error('❌ Migration failed:', err.message)
    process.exit(1)
  } finally {
    await pool.end()
  }
}

run()
