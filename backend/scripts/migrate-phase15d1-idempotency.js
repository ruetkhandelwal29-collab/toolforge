import { pool } from '../src/config/database.js'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

async function migrate() {
  const sqlPath = path.join(__dirname, '../migrations/006_idempotency_keys.sql')
  const sql = fs.readFileSync(sqlPath, 'utf8')

  console.log('Running 006_idempotency_keys.sql...')
  await pool.query(sql)
  console.log('✅ Migration 006_idempotency_keys.sql completed successfully.')
  await pool.end()
}

migrate().catch((err) => {
  console.error('❌ Migration failed:', err)
  process.exit(1)
})
