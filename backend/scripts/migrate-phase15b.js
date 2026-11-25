/**
 * Apply Migration 005: Creator Applications and Agent Moderation Rejection fields
 * Usage: cd backend; node scripts/migrate-phase15b.js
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
  console.log('── Running Phase 15B Migration: 005_creator_applications_and_moderation.sql ──')
  const migrationPath = path.resolve(__dirname, '../migrations/005_creator_applications_and_moderation.sql')
  const sql = fs.readFileSync(migrationPath, 'utf8')

  try {
    await query(sql)
    console.log('✅ Migration applied successfully.')

    // Verify creator_applications table exists
    const checkTable = await query(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_name = 'creator_applications'
    `)

    if (checkTable.rows.length > 0) {
      console.log('✅ Verified table "creator_applications" exists.')
    } else {
      console.error('❌ Table "creator_applications" was not created!')
      process.exit(1)
    }

    // Verify rejection_reason in agents
    const checkCol = await query(`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_name = 'agents' AND column_name = 'rejection_reason'
    `)

    if (checkCol.rows.length > 0) {
      console.log('✅ Verified column "rejection_reason" exists in "agents".')
    } else {
      console.error('❌ Column "rejection_reason" not found in "agents"!')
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
