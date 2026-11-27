import { createExecutorApp } from './server.js'
import { executorConfig } from './config.js'

let server = null
let isShuttingDown = false

export function startExecutor(port = Number(executorConfig.INTERNAL_EXECUTOR_PORT || 4001)) {
  const app = createExecutorApp()
  return new Promise((resolve, reject) => {
    try {
      server = app.listen(port, '127.0.0.1', () => {
        console.log(`⚡ ToolForge Isolated Executor running on http://127.0.0.1:${port}`)
        console.log(`   Internal RPC Auth: ACTIVE (HMAC-SHA256, Nonce, Timestamp Replay Guard)`)
        resolve({ server, port, app })
      })
      server.on('error', reject)
    } catch (err) {
      reject(err)
    }
  })
}

export function stopExecutor() {
  return new Promise((resolve) => {
    if (server) {
      server.close(() => {
        server = null
        resolve()
      })
    } else {
      resolve()
    }
  })
}

async function gracefulShutdown(signal) {
  if (isShuttingDown) return
  isShuttingDown = true
  console.log(`\n🛑 Executor received ${signal}. Gracefully shutting down...`)
  await stopExecutor()
  console.log('✅ Executor server closed.')
  process.exit(0)
}

// Only start immediately if run directly as the main process
if (process.argv[1] && (process.argv[1].endsWith('executor/index.js') || process.argv[1].endsWith('executor\\index.js'))) {
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'))
  process.on('SIGINT', () => gracefulShutdown('SIGINT'))

  startExecutor().catch((err) => {
    console.error('❌ Failed to start executor process:', err.message)
    process.exit(1)
  })
}
