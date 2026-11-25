#!/usr/bin/env node

/**
 * ToolForge Dual-Process Startup Supervisor (dev-runner.js)
 *
 * Orchestrates the dual-process isolated runtime:
 * 1. Synchronizes executor port and URL across supervisor and both child processes.
 * 2. Boots the Isolated AI Executor Worker (binds 127.0.0.1, resolved executor port).
 * 3. Polls GET /internal/health until verified healthy within a bounded timeout.
 * 4. Boots the API Gateway only after executor health is confirmed.
 * 5. Multiplexes child process stdout/stderr with clean prefixes.
 * 6. Handles SIGINT/SIGTERM, cross-process failure teardown, and Windows process-tree cleanup.
 *
 * SAFETY INVARIANT:
 * Strictly zero credential logging, zero secret inspection, zero hardcoded tokens.
 */

import { spawn, exec } from 'child_process'
import path from 'path'
import { fileURLToPath } from 'url'
import fs from 'fs'
import dotenv from 'dotenv'
import { checkExecutorHealth } from '../src/services/ExecutionClient.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const backendDir = path.resolve(__dirname, '..')

/**
 * Resolves environment file based on environment or explicit option.
 * Never defaults to staging in production.
 *
 * @param {string} [explicitEnvFile]
 * @param {Object} [envVars=process.env]
 * @param {string} [baseDir=backendDir]
 * @returns {string|null}
 */
export function resolveTargetEnvFile(explicitEnvFile, envVars = process.env, baseDir = backendDir) {
  if (explicitEnvFile) {
    return explicitEnvFile
  }
  if (envVars.ENV_FILE) {
    return envVars.ENV_FILE
  }

  const isStaging = envVars.APP_ENV === 'staging' || envVars.NODE_ENV === 'staging'
  if (isStaging) {
    const stagingPath = path.resolve(baseDir, '.env.staging')
    return fs.existsSync(stagingPath) ? '.env.staging' : null
  }

  const isProd = envVars.NODE_ENV === 'production'
  if (isProd) {
    const prodPath = path.resolve(baseDir, '.env.production')
    return fs.existsSync(prodPath) ? '.env.production' : null
  }

  // Development: default to .env if present
  const devPath = path.resolve(baseDir, '.env')
  return fs.existsSync(devPath) ? '.env' : null
}

/**
 * Resolves supervisor and child process executor settings consistently.
 *
 * Reads only non-secret keys (INTERNAL_EXECUTOR_URL, INTERNAL_EXECUTOR_PORT).
 * Ensures supervisor, API, and executor all target the exact same port and URL.
 *
 * @param {Object} [options]
 * @returns {{
 *   envFile: string|null,
 *   executorPort: string,
 *   executorUrl: string,
 *   envFileFlag: string|null
 * }}
 */
export function resolveSupervisorConfig(options = {}) {
  const baseDir = options.cwd || backendDir
  const envVars = options.env || process.env
  const envFile = resolveTargetEnvFile(options.envFile, envVars, baseDir)

  let fileVars = {}
  if (envFile) {
    const absPath = path.isAbsolute(envFile) ? envFile : path.resolve(baseDir, envFile)
    if (fs.existsSync(absPath)) {
      try {
        const content = fs.readFileSync(absPath, 'utf8')
        fileVars = dotenv.parse(content) || {}
      } catch {
        // Fallback to options / envVars
      }
    }
  }

  // Precedence: options > process.env (envVars) > fileVars
  const explicitUrl = options.executorUrl || envVars.INTERNAL_EXECUTOR_URL || fileVars.INTERNAL_EXECUTOR_URL || null
  const explicitPort = options.executorPort || envVars.INTERNAL_EXECUTOR_PORT || fileVars.INTERNAL_EXECUTOR_PORT || null

  let resolvedPort = null
  let resolvedUrl = null

  if (explicitUrl) {
    let parsedUrl
    try {
      parsedUrl = new URL(explicitUrl)
    } catch {
      throw new Error(`[CONFIG ERROR] Invalid INTERNAL_EXECUTOR_URL: "${explicitUrl}" is not a valid URL.`)
    }

    const hostname = parsedUrl.hostname.toLowerCase()
    const ALLOWED_LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])
    if (!ALLOWED_LOOPBACK_HOSTS.has(hostname)) {
      throw new Error(`[CONFIG ERROR] INTERNAL_EXECUTOR_URL must use a loopback address (127.0.0.1 or localhost), received "${hostname}". Non-loopback executor host is forbidden in isolated architecture.`)
    }

    if (parsedUrl.port) {
      if (explicitPort && String(parsedUrl.port) !== String(explicitPort)) {
        throw new Error(`[CONFIG ERROR] Conflicting executor port configuration: INTERNAL_EXECUTOR_URL specifies port ${parsedUrl.port}, but INTERNAL_EXECUTOR_PORT specifies port ${explicitPort}. They must match.`)
      }
      resolvedPort = parsedUrl.port
      resolvedUrl = (parsedUrl.origin + (parsedUrl.pathname === '/' ? '' : parsedUrl.pathname)).replace(/\/+$/, '')
    } else if (explicitPort) {
      resolvedPort = String(explicitPort)
      parsedUrl.port = resolvedPort
      resolvedUrl = (parsedUrl.origin + (parsedUrl.pathname === '/' ? '' : parsedUrl.pathname)).replace(/\/+$/, '')
    } else {
      resolvedPort = '4001'
      parsedUrl.port = '4001'
      resolvedUrl = (parsedUrl.origin + (parsedUrl.pathname === '/' ? '' : parsedUrl.pathname)).replace(/\/+$/, '')
    }
  }

  if (explicitPort && !resolvedPort) {
    resolvedPort = String(explicitPort)
  }

  const executorPort = String(resolvedPort || '4001')
  const executorUrl = resolvedUrl || `http://127.0.0.1:${executorPort}`

  return {
    envFile,
    executorPort,
    executorUrl,
    envFileFlag: envFile ? `--env-file=${envFile}` : null,
  }
}

/**
 * Waits for the isolated executor worker to become healthy by polling /internal/health.
 *
 * @param {string} executorUrl
 * @param {Object} [options]
 * @param {number} [options.startupTimeoutMs=15000]
 * @param {number} [options.pollIntervalMs=250]
 * @param {Function} [options.fetchImpl]
 * @param {AbortSignal} [options.abortSignal]
 * @returns {Promise<{ ok: boolean, latencyMs: number, uptime?: number }>}
 */
export async function waitForExecutorHealth(executorUrl, options = {}) {
  const startupTimeoutMs = Math.max(50, Number(options.startupTimeoutMs) || 15000)
  const pollIntervalMs = Math.max(10, Number(options.pollIntervalMs) || 250)
  const startTime = Date.now()

  while (Date.now() - startTime < startupTimeoutMs) {
    if (options.abortSignal?.aborted) {
      throw new Error('Health check polling aborted')
    }

    const health = await checkExecutorHealth(executorUrl, {
      timeoutMs: Math.min(2000, pollIntervalMs * 4),
      fetchImpl: options.fetchImpl,
    })

    if (health.ok) {
      return {
        ok: true,
        latencyMs: health.latencyMs || (Date.now() - startTime),
        uptime: health.uptime,
      }
    }

    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs))
  }

  throw new Error(`Executor failed to become healthy within ${startupTimeoutMs}ms (url: ${executorUrl}/internal/health)`)
}

/**
 * Process Supervisor class managing the dual-process lifecycle.
 */
export class Supervisor {
  constructor(options = {}) {
    const config = resolveSupervisorConfig(options)

    this.envFile = config.envFile
    this.envFileFlag = config.envFileFlag
    this.executorPort = config.executorPort
    this.executorUrl = config.executorUrl

    this.startupTimeoutMs = Number(options.startupTimeoutMs || process.env.EXECUTOR_STARTUP_TIMEOUT_MS || 15000)
    this.pollIntervalMs = Number(options.pollIntervalMs || process.env.EXECUTOR_POLL_INTERVAL_MS || 250)
    this.gracePeriodMs = Number(options.gracePeriodMs || process.env.SUPERVISOR_GRACE_PERIOD_MS || 3000)
    this.forceTimeoutMs = Number(options.forceTimeoutMs || process.env.SUPERVISOR_FORCE_TIMEOUT_MS || 2000)
    this.isDev = options.isDev !== undefined ? options.isDev : process.argv.includes('--dev')
    this.isWindows = options.isWindows !== undefined ? options.isWindows : (process.platform === 'win32')
    this.spawnFn = options.spawnFn || spawn
    this.execFn = options.execFn || exec
    this.fetchImpl = options.fetchImpl || globalThis.fetch
    this.logFn = options.logFn || console.log
    this.errorFn = options.errorFn || console.error

    this.executorProcess = null
    this.apiProcess = null
    this.isShuttingDown = false
    this.onExitCallback = options.onExitCallback || null
    this.autoExit = options.autoExit !== undefined ? options.autoExit : (Boolean(process.argv[1] && process.argv[1].endsWith('dev-runner.js')))
  }

  /**
   * Spawns a managed child process with tagged logging.
   */
  spawnManagedProcess({ name, command, args, extraEnv = {}, cwd = backendDir, onExit }) {
    const childEnv = {
      ...process.env,
      INTERNAL_EXECUTOR_URL: this.executorUrl,
      INTERNAL_EXECUTOR_PORT: this.executorPort,
      ...extraEnv,
    }

    const proc = this.spawnFn(command, args, {
      cwd,
      env: childEnv,
      stdio: ['inherit', 'pipe', 'pipe'],
      shell: this.isWindows && !command.endsWith('.exe') && !command.endsWith('.js'),
    })

    proc.stdout?.on('data', (data) => {
      const lines = data.toString().trimEnd().split('\n')
      for (const line of lines) {
        if (line.trim()) this.logFn(`[${name}] ${line}`)
      }
    })

    proc.stderr?.on('data', (data) => {
      const lines = data.toString().trimEnd().split('\n')
      for (const line of lines) {
        if (line.trim()) this.errorFn(`[${name}] ${line}`)
      }
    })

    proc.on('exit', (code, signal) => {
      if (onExit) onExit(code, signal)
    })

    proc.on('error', (err) => {
      this.errorFn(`[${name}] Failed to spawn process: ${err.message}`)
    })

    return proc
  }

  /**
   * Resolves command and arguments based on dev mode and platform.
   */
  resolveProcessTarget(scriptRelativePath) {
    const args = []
    if (this.envFileFlag) {
      args.push(this.envFileFlag)
    }

    const nodemonBin = path.resolve(backendDir, 'node_modules/nodemon/bin/nodemon.js')

    if (this.isDev && fs.existsSync(nodemonBin)) {
      return {
        command: process.execPath,
        args: [nodemonBin, ...args, scriptRelativePath],
      }
    }

    return {
      command: process.execPath,
      args: [...args, scriptRelativePath],
    }
  }

  /**
   * Starts the supervisor, sequencing executor first then API.
   */
  async start() {
    this.logFn('[SUPERVISOR] 🚀 Starting ToolForge Dual-Process Runtime...')
    this.logFn(`[SUPERVISOR] Mode: ${this.isDev ? 'DEVELOPMENT (watch)' : 'STANDARD'}`)
    this.logFn(`[SUPERVISOR] Target Env File: ${this.envFile || '(using system environment)'}`)
    this.logFn(`[SUPERVISOR] Configured Executor: ${this.executorUrl} (Port: ${this.executorPort})`)

    // ── STEP 1: Spawn Isolated AI Executor Worker ────────────────────────────
    this.logFn('[SUPERVISOR] [1/2] Spawning Isolated Executor Worker...')
    const executorTarget = this.resolveProcessTarget('src/executor/index.js')

    this.executorProcess = this.spawnManagedProcess({
      name: 'EXECUTOR',
      command: executorTarget.command,
      args: executorTarget.args,
      extraEnv: {
        PORT: this.executorPort,
        INTERNAL_EXECUTOR_PORT: this.executorPort,
      },
      onExit: (code, signal) => this.handleProcessExit('EXECUTOR', code, signal),
    })

    // ── STEP 2: Wait for Executor /internal/health ───────────────────────────
    this.logFn(`[SUPERVISOR] Awaiting Executor health check on ${this.executorUrl}/internal/health (max ${this.startupTimeoutMs}ms)...`)
    try {
      const health = await waitForExecutorHealth(this.executorUrl, {
        startupTimeoutMs: this.startupTimeoutMs,
        pollIntervalMs: this.pollIntervalMs,
        fetchImpl: this.fetchImpl,
      })
      this.logFn(`[SUPERVISOR] ✅ Executor is HEALTHY (latency: ${health.latencyMs}ms, uptime: ${health.uptime ?? 'n/a'}s)`)
    } catch (err) {
      this.errorFn(`[SUPERVISOR] ❌ Executor startup failed: ${err.message}`)
      await this.shutdown('STARTUP_FAILURE', 1)
      throw err
    }

    // ── STEP 3: Spawn API Gateway ───────────────────────────────────────────
    this.logFn('[SUPERVISOR] [2/2] Spawning API Gateway...')
    const apiTarget = this.resolveProcessTarget('server.js')

    this.apiProcess = this.spawnManagedProcess({
      name: 'API',
      command: apiTarget.command,
      args: apiTarget.args,
      onExit: (code, signal) => this.handleProcessExit('API', code, signal),
    })

    this.logFn('[SUPERVISOR] ✅ Dual-process runtime established.')
  }

  /**
   * Handles unexpected child process termination.
   */
  async handleProcessExit(name, code, signal) {
    if (this.isShuttingDown) return

    const exitDesc = signal ? `signal ${signal}` : `exit code ${code}`
    this.errorFn(`[SUPERVISOR] ⚠️  Child process [${name}] exited unexpectedly with ${exitDesc}.`)

    // Teardown surviving sibling process
    await this.shutdown(`CHILD_EXIT_${name}`, code !== null && code !== 0 ? code : 1)
  }

  /**
   * Terminates a process and its complete process tree using a two-stage shutdown.
   *
   * Stage 1: Request graceful termination (SIGTERM on POSIX, taskkill /pid <PID> /T without /F on Windows).
   * Stage 2: Wait for a configurable bounded grace period to verify whether the process tree actually exited.
   * Stage 3: Only if the process is still running after the grace period, escalate to forceful fallback
   *          (taskkill /pid <PID> /T /F on Windows, SIGKILL on POSIX).
   * Fallback is strictly bounded by a timeout, and failures are reported via errorFn.
   *
   * @param {Object} proc - Child process instance or mock
   * @param {string} name - Name of the child process ('API' | 'EXECUTOR')
   * @param {number|Object} [options] - Timeout configuration or legacy timeoutMs number
   * @returns {Promise<{ exited: boolean, method: string, error?: string }>}
   */
  async terminateChild(proc, name, options = {}) {
    // Only treat confirmed exit (non-null exitCode or signalCode) as already-exited.
    // proc.killed === true means only that a signal was sent — the process may still be running.
    if (
      !proc ||
      (proc.exitCode !== null && proc.exitCode !== undefined) ||
      (proc.signalCode !== null && proc.signalCode !== undefined)
    ) {
      return { exited: true, method: 'already_exited' }
    }

    let gracePeriodMs = this.gracePeriodMs
    let forceTimeoutMs = this.forceTimeoutMs

    if (typeof options === 'number') {
      gracePeriodMs = Math.max(20, Math.floor(options * 0.6))
      forceTimeoutMs = Math.max(20, Math.floor(options * 0.4))
    } else if (typeof options === 'object' && options !== null) {
      if (options.gracePeriodMs !== undefined) gracePeriodMs = Number(options.gracePeriodMs)
      if (options.forceTimeoutMs !== undefined) forceTimeoutMs = Number(options.forceTimeoutMs)
    }

    const pid = proc.pid

    // Helper: waits for child process 'exit' event or confirmed exitCode/signalCode within bounded ms.
    // NOTE: proc.killed === true only means a signal was SENT, not that the process has actually exited.
    // We only treat non-null exitCode or signalCode as confirmed exit.
    const waitForExit = (targetProc, timeout) => {
      return new Promise((resolve) => {
        // Only confirmed exit: non-null exitCode or signalCode
        if (targetProc.exitCode !== null || targetProc.signalCode !== null) {
          return resolve(true)
        }

        let timer = null
        const onExit = () => {
          if (timer) clearTimeout(timer)
          resolve(true)
        }

        timer = setTimeout(() => {
          if (typeof targetProc.removeListener === 'function') {
            targetProc.removeListener('exit', onExit)
          } else if (typeof targetProc.off === 'function') {
            targetProc.off('exit', onExit)
          }
          // Only confirmed exit counts — do NOT check proc.killed here
          resolve(targetProc.exitCode !== null || targetProc.signalCode !== null)
        }, timeout)

        if (typeof targetProc.once === 'function') {
          targetProc.once('exit', onExit)
        }
      })
    }

    if (this.isWindows && pid) {
      // ── STAGE 1: Graceful Termination Request ─────────────────────────────
      this.logFn(`[SUPERVISOR] Requesting graceful termination of [${name}] process tree (PID ${pid})...`)

      let stage1Error = null
      await new Promise((resolve) => {
        let timedOut = false
        const timer = setTimeout(() => {
          timedOut = true
          stage1Error = new Error(`Graceful taskkill invocation timed out after ${gracePeriodMs}ms`)
          resolve()
        }, gracePeriodMs)

        try {
          this.execFn(`taskkill /pid ${pid} /T`, (err, stdout, stderr) => {
            if (timedOut) return
            clearTimeout(timer)
            if (err) {
              const msg = err.message || ''
              const out = (stdout || '') + (stderr || '')
              if (msg.includes('not found') || out.includes('not found')) {
                // Process already gone from OS process table
              } else {
                stage1Error = err
              }
            }
            resolve()
          })
        } catch (execErr) {
          if (timedOut) return
          clearTimeout(timer)
          stage1Error = execErr
          resolve()
        }
      })

      // Also send SIGTERM directly to the parent Node process if supported
      try {
        if (typeof proc.kill === 'function') {
          proc.kill('SIGTERM')
        }
      } catch {}

      if (stage1Error) {
        this.errorFn(`[SUPERVISOR] ⚠️  Graceful taskkill request failed for [${name}] (PID ${pid}): ${stage1Error.message}`)
      }

      // ── STAGE 2: Bounded Grace Period Wait ────────────────────────────────
      const exitedGracefully = await waitForExit(proc, gracePeriodMs)
      if (exitedGracefully) {
        proc.killed = true
        this.logFn(`[SUPERVISOR] ✅ Process tree [${name}] (PID ${pid}) exited gracefully.`)
        return { exited: true, method: 'graceful' }
      }

      // ── STAGE 3: Forceful Fallback Escalation ─────────────────────────────
      this.logFn(`[SUPERVISOR] ⚠️  [${name}] (PID ${pid}) did not exit within ${gracePeriodMs}ms grace period. Escalating to taskkill /T /F...`)

      const fallbackResult = await new Promise((resolve) => {
        let timedOut = false
        const timer = setTimeout(() => {
          timedOut = true
          resolve({ ok: false, error: new Error(`Forceful termination timed out after ${forceTimeoutMs}ms`) })
        }, forceTimeoutMs)

        try {
          this.execFn(`taskkill /pid ${pid} /T /F`, (err, stdout, stderr) => {
            if (timedOut) return
            clearTimeout(timer)
            if (err) {
              const msg = err.message || ''
              const out = (stdout || '') + (stderr || '')
              if (msg.includes('not found') || out.includes('not found')) {
                proc.killed = true
                return resolve({ ok: true, alreadyExited: true })
              }
              return resolve({ ok: false, error: err })
            }
            proc.killed = true
            resolve({ ok: true })
          })
        } catch (execErr) {
          if (timedOut) return
          clearTimeout(timer)
          resolve({ ok: false, error: execErr })
        }
      })

      if (!fallbackResult.ok) {
        this.errorFn(`[SUPERVISOR] ❌ Failed to forcefully terminate process tree [${name}] (PID ${pid}): ${fallbackResult.error.message}`)
        return { exited: false, method: 'fallback_failed', error: fallbackResult.error.message }
      }

      // Confirm actual child-process exit; do not assume command completion equals process termination
      const exitedForcefully = await waitForExit(proc, forceTimeoutMs)
      if (exitedForcefully) {
        proc.killed = true
        this.logFn(`[SUPERVISOR] Process tree [${name}] (PID ${pid}) forcefully terminated via fallback.`)
        return { exited: true, method: 'forceful_fallback' }
      }

      const unconfirmedErr = `Forceful termination command succeeded, but exit of process tree [${name}] (PID ${pid}) was not confirmed within ${forceTimeoutMs}ms`
      this.errorFn(`[SUPERVISOR] ❌ ${unconfirmedErr}`)
      return { exited: false, method: 'fallback_failed', error: unconfirmedErr }
    }

    // ── POSIX Process Management ────────────────────────────────────────────
    try {
      if (typeof proc.kill === 'function') {
        proc.kill('SIGTERM')
      }
    } catch (killErr) {
      this.errorFn(`[SUPERVISOR] ⚠️ Failed to send SIGTERM to [${name}]: ${killErr.message}`)
    }

    const exitedGracefully = await waitForExit(proc, gracePeriodMs)
    if (exitedGracefully) {
      proc.killed = true
      this.logFn(`[SUPERVISOR] ✅ Process [${name}] exited gracefully.`)
      return { exited: true, method: 'graceful' }
    }

    this.logFn(`[SUPERVISOR] ⚠️ [${name}] did not exit within ${gracePeriodMs}ms. Escalating to SIGKILL...`)
    try {
      if (typeof proc.kill === 'function') {
        proc.kill('SIGKILL')
      }
      // Wait for confirmed exit after SIGKILL; do NOT assume killed === true means exited
      const exitedForcefully = await waitForExit(proc, forceTimeoutMs)
      if (exitedForcefully) {
        this.logFn(`[SUPERVISOR] Process [${name}] forcefully terminated via SIGKILL.`)
        return { exited: true, method: 'forceful_fallback' }
      }
      this.errorFn(`[SUPERVISOR] ❌ Process [${name}] did not exit within ${forceTimeoutMs}ms after SIGKILL.`)
      return { exited: false, method: 'fallback_failed', error: `Process [${name}] did not exit after SIGKILL within ${forceTimeoutMs}ms` }
    } catch (forceErr) {
      this.errorFn(`[SUPERVISOR] ❌ Failed to send SIGKILL to [${name}]: ${forceErr.message}`)
      return { exited: false, method: 'fallback_failed', error: forceErr.message }
    }
  }

  /**
   * Coordinated graceful shutdown of both child processes.
   * STRICT ORDER: Stop API descendants first, then Executor descendants.
   */
  async shutdown(reason = 'MANUAL', exitCode = 0) {
    if (this.isShuttingDown) return
    this.isShuttingDown = true

    this.logFn(`\n[SUPERVISOR] 🛑 Shutting down dual-process runtime (reason: ${reason})...`)

    // 1. Terminate API Gateway process tree first (stops ingress)
    let apiResult = { exited: true, method: 'skipped' }
    if (this.apiProcess) {
      this.logFn('[SUPERVISOR] Terminating API Gateway process tree...')
      apiResult = await this.terminateChild(this.apiProcess, 'API', {
        gracePeriodMs: this.gracePeriodMs,
        forceTimeoutMs: this.forceTimeoutMs,
      })
      if (apiResult.exited) {
        this.apiProcess = null
      } else if (this.apiProcess && typeof this.apiProcess.once === 'function') {
        // Retain process reference for cleanup tracking, but listen for late OS exit
        this.apiProcess.once('exit', () => {
          this.apiProcess = null
        })
      }
    }

    // 2. Terminate Executor Worker process tree second (drains inference)
    let executorResult = { exited: true, method: 'skipped' }
    if (this.executorProcess) {
      this.logFn('[SUPERVISOR] Terminating Executor Worker process tree...')
      executorResult = await this.terminateChild(this.executorProcess, 'EXECUTOR', {
        gracePeriodMs: this.gracePeriodMs,
        forceTimeoutMs: this.forceTimeoutMs,
      })
      if (executorResult.exited) {
        this.executorProcess = null
      } else if (this.executorProcess && typeof this.executorProcess.once === 'function') {
        // Retain process reference for cleanup tracking, but listen for late OS exit
        this.executorProcess.once('exit', () => {
          this.executorProcess = null
        })
      }
    }

    const allExited = apiResult.exited && executorResult.exited
    if (allExited) {
      this.logFn('[SUPERVISOR] ✅ All child processes terminated cleanly.')
    } else {
      if (!apiResult.exited) {
        this.errorFn(`[SUPERVISOR] ⚠️ API process termination incomplete: ${apiResult.method} — ${apiResult.error || ''}`)
        exitCode = exitCode === 0 ? 1 : exitCode
      }
      if (!executorResult.exited) {
        this.errorFn(`[SUPERVISOR] ⚠️ Executor process termination incomplete: ${executorResult.method} — ${executorResult.error || ''}`)
        exitCode = exitCode === 0 ? 1 : exitCode
      }
    }

    if (this.onExitCallback) {
      this.onExitCallback(exitCode)
    } else if (this.autoExit) {
      process.exit(exitCode)
    }
  }

  /**
   * Attaches signal listeners to the host process.
   */
  attachSignalHandlers() {
    const handleSignal = (sig) => {
      this.shutdown(sig, 0).catch(() => process.exit(1))
    }

    process.once('SIGINT', () => handleSignal('SIGINT'))
    process.once('SIGTERM', () => handleSignal('SIGTERM'))

    process.on('exit', () => {
      if (this.apiProcess?.pid) {
        try {
          if (this.isWindows) {
            this.execFn(`taskkill /pid ${this.apiProcess.pid} /T /F`, () => {})
          } else {
            this.apiProcess.kill('SIGKILL')
          }
        } catch {}
      }
      if (this.executorProcess?.pid) {
        try {
          if (this.isWindows) {
            this.execFn(`taskkill /pid ${this.executorProcess.pid} /T /F`, () => {})
          } else {
            this.executorProcess.kill('SIGKILL')
          }
        } catch {}
      }
    })
  }
}

// Direct execution entrypoint
if (process.argv[1] && process.argv[1].endsWith('dev-runner.js')) {
  const supervisor = new Supervisor()
  supervisor.attachSignalHandlers()
  supervisor.start().catch(() => {
    process.exit(1)
  })
}
