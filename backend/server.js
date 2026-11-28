import { env } from './src/config/env.js'
import app from './src/app.js'
import { pool } from './src/config/database.js'
import { recoverStaleRuns } from './src/services/WorkflowOrchestrator.js'
import { agentExecutionService } from './src/services/AgentExecutionService.js'
import { recoverStaleToolRuns } from './src/services/ToolExecutor.js'
import { executionClient } from './src/services/ExecutionClient.js'
import { assertRuntimeEnvironmentSafety } from './src/config/environmentGuard.js'

let server = null
let isShuttingDown = false

async function gracefulShutdown(signal) {
  if (isShuttingDown) return
  isShuttingDown = true
  console.log(`\n🛑 Received ${signal}. Starting graceful shutdown...`)

  if (server) {
    server.close(async () => {
      console.log('✅ HTTP server closed. No longer accepting new connections.')
      try {
        await pool.end()
        console.log('✅ PostgreSQL database pool closed.')
        process.exit(0)
      } catch (err) {
        console.error('❌ Error closing database pool:', err.message)
        process.exit(1)
      }
    })

    // Force terminate if graceful shutdown hangs
    setTimeout(() => {
      console.error('⚠️  Graceful shutdown timed out (10s limit). Forcing termination.')
      process.exit(1)
    }, 10000).unref()
  } else {
    process.exit(0)
  }
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'))
process.on('SIGINT', () => gracefulShutdown('SIGINT'))

/**
 * Initializes required runtime dependencies fail-closed and starts the API listener.
 *
 * Sequence:
 * 1. Verify PostgreSQL connectivity (SELECT 1).
 * 2. Execute required stale-run recovery operations.
 * 3. Verify Isolated Executor Worker health.
 * 4. Only after all three succeed, open the HTTP listener.
 *
 * If any initialization step fails:
 * - The listener is NOT opened.
 * - Initialized resources (database pool) are cleanly terminated.
 * - Process exits with non-zero status.
 *
 * @param {Object} [options]
 * @returns {Promise<import('http').Server>}
 */
export async function startServer(options = {}) {
  const currentPool = options.pool || pool
  const currentApp = options.app || app
  const currentClient = options.executionClient || executionClient
  const currentEnv = options.env || env
  const port = Number(options.port || currentEnv.PORT || 4000)
  const logFn = options.logFn || console.log
  const errorFn = options.errorFn || console.error

  try {
    // 0. Primary project reference guard: fail closed before creating pool or running any query
    assertRuntimeEnvironmentSafety(currentEnv)

    // 1. PostgreSQL connectivity verification
    await currentPool.query('SELECT 1')
    logFn('✅ Database connected')

    // 2. Required stale-run recovery operations
    const recoverRunsFn = options.recoverStaleRuns || recoverStaleRuns
    const recovered = await recoverRunsFn(10)
    if (recovered > 0) {
      logFn(`ℹ️  Recovered ${recovered} stale/interrupted workflow run(s)`)
    }

    const recoverToolsFn = options.recoverStaleToolRuns || recoverStaleToolRuns
    const recoveredToolRuns = await recoverToolsFn(10)
    if (recoveredToolRuns > 0) {
      logFn(`ℹ️  Recovered ${recoveredToolRuns} stale/interrupted tool run(s)`)
    }

    const recoverAgentFn = options.recoverAgentRuns || (agentExecutionService?.recoverStaleRuns?.bind(agentExecutionService))
    if (recoverAgentFn) {
      const recoveredAgentRuns = await recoverAgentFn(15)
      if (recoveredAgentRuns > 0) {
        logFn(`ℹ️  Recovered ${recoveredAgentRuns} stale/interrupted agent run(s)`)
      }
    }

    // 3. Executor health verification (fail closed)
    const execHealth = await currentClient.checkHealth({ timeoutMs: options.executorTimeoutMs || 3000 })
    if (!execHealth.ok) {
      throw new Error(`Isolated AI Executor health check failed: ${execHealth.error || execHealth.status || 'unreachable'}`)
    }
    logFn(`✅ Isolated Executor reachable (${execHealth.service || 'toolforge-executor'})`)

    // 4. Open API HTTP listener — awaited so that async listener errors (e.g. EADDRINUSE)
    //    propagate into the outer try-catch block, enabling pool cleanup and clean re-throw.
    //    Robust against both synchronous and asynchronous listen() callbacks.
    await new Promise((resolve, reject) => {
      let resolved = false
      let srv

      const markListening = () => {
        if (!resolved && srv) {
          resolved = true
          server = srv
          logFn(`🚀 ToolForge API running on http://localhost:${port}`)
          logFn(`   Environment: ${currentEnv.NODE_ENV}`)
          resolve(srv)
        }
      }

      try {
        let callbackFired = false
        srv = currentApp.listen(port, () => {
          callbackFired = true
          markListening()
        })

        if (srv && typeof srv.once === 'function') {
          srv.once('error', (err) => {
            if (!resolved) {
              resolved = true
              reject(err)
            }
          })
        }

        // If currentApp.listen() invoked the callback synchronously before returning,
        // markListening() could not resolve yet because srv was not yet assigned.
        // Now that srv is assigned, markListening() resolves with the server object.
        if (callbackFired) {
          markListening()
        }
      } catch (err) {
        if (!resolved) {
          resolved = true
          reject(err)
        }
      }
    })
    return server
  } catch (err) {
    errorFn(`❌ [STARTUP FATAL] API initialization failed: ${err.message}`)

    // Safely close database pool if initialized
    try {
      if (currentPool && typeof currentPool.end === 'function') {
        await currentPool.end()
      }
    } catch (poolErr) {
      errorFn(`❌ Error closing database pool during abort: ${poolErr.message}`)
    }

    // Unconditionally rethrow error so the caller / CLI entrypoint can handle failure,
    // keeping startServer modular, independently testable, and free of direct process.exit() calls.
    throw err
  }
}

// Only start automatically when invoked as the main entrypoint
if (process.argv[1] && process.argv[1].endsWith('server.js')) {
  startServer().catch((err) => {
    console.error('Fatal API startup error:', err.message)
    process.exit(1)
  })
}
