# Phase 20D.5.4 — Runtime Final Blocker Fixes

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Parent Phase:** 20D.5.3  
**Mode:** STRICT SOURCE-ONLY CORRECTION  
**Date:** 2026-11-23

---

## Safety Boundary Confirmation

No database connections were made.  
No migrations were executed.  
No API or executor services were started.  
No real secrets were accessed, generated, printed, or modified.  
No `.env` or `.env.staging` files were read or modified.  
No Git commits, pushes, deployments, or branch changes were made.  
No features outside the three specified tasks were modified.  
Verification performed exclusively via the Node.js native test runner (`node --test`), offline.

---

## 1. Files Changed

| File | Change Summary |
|---|---|
| `backend/scripts/dev-runner.js` | Task 1 — fix `waitForExit`; Task 2 — fix `shutdown` result handling |
| `backend/server.js` | Task 3 — fix async listener error propagation |
| `backend/tests/runtime-startup.test.js` | Update mock semantics; fix 5.2–5.5; add sections 11, 12, 13 |

---

## 2. Task 1 — Child-Process Exit Detection (`dev-runner.js`)

### Defect

`ChildProcess.killed` is set to `true` when a signal is successfully *sent* to the
process. It does **not** mean the process has terminated. The old code checked
`proc.killed === true` as a proof of exit in two places:

1. **`waitForExit()` initial guard** (line 391 before fix):
   ```js
   if (targetProc.exitCode !== null || targetProc.killed === true) {
     return resolve(true)
   }
   ```
   After calling `proc.kill()` (which sets `killed = true`), `waitForExit` would
   immediately resolve as `true`, never actually waiting for the process to exit.

2. **`waitForExit()` timeout resolver** (line 407 before fix):
   ```js
   resolve(targetProc.exitCode !== null || targetProc.killed === true)
   ```
   Same incorrect semantic — `killed === true` does not confirm exit.

3. **`terminateChild()` pre-check** (line 368 before fix):
   ```js
   if (!proc || proc.killed === true || ...) {
     return { exited: true, method: 'already_exited' }
   }
   ```
   A process whose signal was sent (`killed = true`) but hasn't yet exited was
   incorrectly treated as already-exited, skipping actual termination.

4. **POSIX SIGKILL fallback** (lines 523–525 before fix):
   ```js
   proc.kill('SIGKILL')
   proc.killed = true
   return { exited: true, method: 'forceful_fallback' }
   ```
   Returned `exited: true` immediately without waiting for the SIGKILL to take
   effect. SIGKILL delivery takes a finite OS scheduler cycle; the process is not
   guaranteed terminated at the moment `kill()` returns.

### Corrections Applied

**`waitForExit()`** — only treat `exitCode !== null` or `signalCode !== null` as confirmed exit:
```js
// Initial guard
if (targetProc.exitCode !== null || targetProc.signalCode !== null) {
  return resolve(true)
}
// Timeout resolver
resolve(targetProc.exitCode !== null || targetProc.signalCode !== null)
```

**`terminateChild()` pre-check** — removed `proc.killed === true`:
```js
if (
  !proc ||
  (proc.exitCode !== null && proc.exitCode !== undefined) ||
  (proc.signalCode !== null && proc.signalCode !== undefined)
) {
  return { exited: true, method: 'already_exited' }
}
```

**POSIX SIGKILL fallback** — added `waitForExit` after SIGKILL to verify actual termination:
```js
proc.kill('SIGKILL')
const exitedForcefully = await waitForExit(proc, forceTimeoutMs)
if (exitedForcefully) {
  return { exited: true, method: 'forceful_fallback' }
}
return { exited: false, method: 'fallback_failed', error: `...did not exit after SIGKILL within ${forceTimeoutMs}ms` }
```

---

## 3. Task 2 — `shutdown()` False-Successful Report (`dev-runner.js`)

### Defect

`shutdown()` called `await this.terminateChild(...)` but discarded the return
value `{ exited, method, error }`. If termination failed (`exited: false`),
`shutdown()` still logged:
```
[SUPERVISOR] ✅ All child processes terminated cleanly.
```
and exited with the caller-supplied code (possibly 0), masking the failure.

### Correction Applied

Captured both results and evaluated them together:
```js
let apiResult = { exited: true, method: 'skipped' }
if (this.apiProcess) {
  apiResult = await this.terminateChild(this.apiProcess, 'API', { ... })
  this.apiProcess = null
}

let executorResult = { exited: true, method: 'skipped' }
if (this.executorProcess) {
  executorResult = await this.terminateChild(this.executorProcess, 'EXECUTOR', { ... })
  this.executorProcess = null
}

const allExited = apiResult.exited && executorResult.exited
if (allExited) {
  this.logFn('[SUPERVISOR] ✅ All child processes terminated cleanly.')
} else {
  if (!apiResult.exited) {
    this.errorFn(`[SUPERVISOR] ⚠️ API process termination incomplete: ...`)
    exitCode = exitCode === 0 ? 1 : exitCode
  }
  if (!executorResult.exited) {
    this.errorFn(`[SUPERVISOR] ⚠️ Executor process termination incomplete: ...`)
    exitCode = exitCode === 0 ? 1 : exitCode
  }
}
```

**Invariant preserved:** API process tree is still terminated before Executor process
tree (sequential `await`, API first).

---

## 4. Task 3 — Async Listener Error Bypasses Pool Cleanup (`server.js`)

### Defect

The original code:
```js
// 4. Open API HTTP listener
return new Promise((resolve, reject) => {
  ...
  server = currentApp.listen(port, () => { ... resolve(server) })
  server.on('error', reject)
  ...
})
```

The `return new Promise(...)` **exits the `try` block** before the promise
settles. When `server.on('error', reject)` fires:
- The rejection propagates **outside** the `try-catch` block.
- The `catch (err)` clause, which calls `await currentPool.end()`, is **never reached**.
- The database pool is left dangling, with no open connections released.

### Correction Applied

Changed `return new Promise(...)` to `await new Promise(...)` so the promise
settles inside the `try` block. Any rejection (from the `once('error', ...)` handler
or synchronous `listen()` throw) is caught by the outer `catch`, which performs
pool cleanup and rethrows.

Additional fix: declared `let srv` before the `listen()` call (not `const srv =
currentApp.listen(...)`) to avoid a TDZ (Temporal Dead Zone) `ReferenceError`
when mocks invoke the success callback synchronously during the `listen()` call.

```js
await new Promise((resolve, reject) => {
  let resolved = false
  let srv
  try {
    srv = currentApp.listen(port, () => {
      server = srv
      resolved = true
      resolve(srv)
    })
    srv.once('error', (err) => {
      if (!resolved) reject(err)
    })
  } catch (err) {
    if (!resolved) reject(err)
  }
})
return server
```

---

## 5. Test Suite Updates (`runtime-startup.test.js`)

### `createMockProcess()` — corrected semantics

Old mock's `kill()` immediately set `exitCode` and emitted `'exit'`, which masked
both Task 1 and Task 2 defects (tests could not detect the race between signal-sent
and actual exit).

New mock separates these events:

| Method | Old behavior | New behavior |
|---|---|---|
| `kill(sig)` | Sets `killed=true`, sets `exitCode`, emits `'exit'` | Sets `killed=true` only — signal sent, process may still run |
| `simulateExit(code, sig)` | (did not exist) | Test helper: sets `exitCode`/`signalCode`, emits `'exit'` |

Added `signalCode: null` and `removeListener()` to the mock.

### Updated existing tests (5.2–5.5, 9.1, 9.5)

Tests 5.2–5.5 that verify cross-process termination used the old immediate-exit
mock. Updated to either:
- Override `kill()` to call `this.simulateExit()` after setting `killed` (simulating
  cooperative process behavior — still valid for the specific behaviors being tested).
- Supply smaller `gracePeriodMs`/`forceTimeoutMs` on the supervisor to prevent
  timeouts during test execution.

Tests 9.1 and 9.5 `kill()` overrides updated to set `exitCode` as well as
emitting `'exit'` so `waitForExit` sees confirmed exit.

### New test sections

**Section 11 — Task 1 (4 tests):**
- 11.1 — Process with `killed=true`, `exitCode=null` is NOT treated as already-exited
- 11.2 — `waitForExit` does not resolve while only `killed=true` (no exitCode)
- 11.3 — `waitForExit` resolves immediately when `exitCode` is already non-null
- 11.4 — `waitForExit` resolves when exit event fires after kill signal

**Section 12 — Task 2 (4 tests):**
- 12.1 — `shutdown()` logs warning and sets non-zero exit code when API termination fails
- 12.2 — `shutdown()` logs warning and sets non-zero exit code when Executor termination fails
- 12.3 — `shutdown()` logs success message when both processes terminate cleanly
- 12.4 — `shutdown()` preserves caller-supplied non-zero exit code on clean termination

**Section 13 — Task 3 (3 tests):**
- 13.1 — Async `server.once('error', ...)` causes `startServer()` to reject AND close pool
- 13.2 — Synchronous `app.listen()` throw causes `startServer()` to reject AND close pool
- 13.3 — Successful listener startup resolves with server instance; pool not closed

---

## 6. Test Results

### `backend/tests/runtime-startup.test.js`

```
tests 59
pass  59
fail  0
```

All 59 tests pass (up from 48 in Phase 20D.5.3; +11 new tests in sections 11–13).

### `backend/tests/process-isolation.test.js`

```
tests 31
pass  31
fail  0
```

No regressions. All 31 existing tests continue to pass.

### Combined

```
tests 90
pass  90
fail  0
```

---

## 7. Remaining Limitations (Unchanged from Phase 20D.5.3)

1. **`terminateChild()` POSIX SIGKILL wait** — after SIGKILL, `waitForExit` now
   waits up to `forceTimeoutMs`. On real OS processes this is effective. On
   mock processes without a `simulateExit()` override, the wait will time out and
   return `exited: false, method: 'fallback_failed'` — this is now correctly
   surfaced rather than silently masked.

2. **Windows path SIGKILL** — after Stage 2 graceful `taskkill /T` timeout, the
   code sends `proc.kill('SIGTERM')` on the Node process directly (line ~444).
   This sets `proc.killed = true` without the process having exited. With the
   new `waitForExit` semantics this no longer causes a premature resolution.
   The forceful `taskkill /T /F` is then correctly issued and awaited.

3. **No live execution or staging deployment** — this remains a source-only
   correction phase. Executor and API have not been started. Database connectivity
   has not been verified against the staging instance.

---

## 8. Verdict

**CORRECTIONS COMPLETE — READY FOR INDEPENDENT REVIEW**
