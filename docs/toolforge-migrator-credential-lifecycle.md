# ToolForge Migrator Credential Lifecycle Architecture

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Target Environment:** Staging Supabase Reference `eprbvagxxbkxwozgedkx`  
**Primary Supabase Reference (FORBIDDEN):** `nqmanahvoxozqkqexdxr`  
**Target Role:** `toolforge_migrator`  
**Document Status:** Architecture Design & Security Review (Phase 20D.4.5 Hardened)  
**Date:** November 2026  

---

## 1. Executive Summary

This specification establishes the end-to-end security architecture and operational lifecycle for the `toolforge_migrator` database credential. 

Migration 009 deliberately provisions `toolforge_migrator` with `PASSWORD NULL` to ensure that no credentials, plaintext secrets, or temporary verifiers are committed to version control. The ToolForge migration runner ([backend/scripts/migrate.js](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js)) enforces strict role boundary segregation:
- **Pre-009 & Migration 009:** Executed strictly under authenticated role `postgres`.
- **Post-009 Migrations:** Executed strictly under authenticated role `toolforge_migrator` (`session_user === current_user === 'toolforge_migrator'`).

Because PostgreSQL 16 client authentication over TCP/IP rejects password authentication when `pg_authid.rolpassword IS NULL`, authenticating a new connection as `toolforge_migrator` requires an out-of-band credential provisioning procedure. This document provides the authoritative lifecycle protocol governing generation, vault storage, CI/CD runner injection, rotation, emergency revocation, identity verification, fail-closed mechanics, and leak prevention.

---

## 2. Four-Tier Classification Framework

To maintain absolute clarity between established platform capabilities, existing codebase assets, planned architectures, and open hypotheses, all statements in this document are strictly classified into four tiers:

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                       FOUR-TIER CLASSIFICATION MATRIX                       │
├─────────────────────────────────────────────────────────────────────────────┤
│ 1. Documented Supabase Capabilities                                         │
│    Official platform documentation, Supabase CLI, and PostgreSQL 16 specs   │
├─────────────────────────────────────────────────────────────────────────────┤
│ 2. Verified Project Implementation                                          │
│    Existing source code, scripts, migrations, and test suites in repo       │
├─────────────────────────────────────────────────────────────────────────────┤
│ 3. Proposed Architecture                                                    │
│    Designed procedures for secret management, rotation, and pipeline stages │
├─────────────────────────────────────────────────────────────────────────────┤
│ 4. Unverified Assumptions                                                   │
│    Technical assumptions requiring explicit operator empirical validation    │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 2.1 Tier 1: Documented Supabase Capabilities
- **PostgreSQL 16 Engine:** Supabase runs standard PostgreSQL 16. SCRAM-SHA-256 (`scram-sha-256`) is the default password encryption method (`password_encryption = scram-sha-256`).
- **Authentication Semantics:** External TCP connections on port 5432 authenticate against `pg_authid`. Roles created with `PASSWORD NULL` have `rolpassword IS NULL` and will fail password authentication with `FATAL: password authentication failed for user "toolforge_migrator"`.
- **Port Routing:** Port 5432 provides direct connections to PostgreSQL (requiring TLS/SSL). Port 6543 connects via the Supavisor connection pooler. Direct DDL migrations must execute against direct connection port 5432.
- **Role Administration:** The `postgres` role in Supabase has `CREATEROLE` privileges (subject to `supabase_admin` membership and `createrole_self_grant`), enabling it to execute `ALTER ROLE <role> WITH PASSWORD '<password>'`.
- **Administrative SQL Execution:** Administrative commands can be executed under role `postgres` (or `supabase_admin`) via direct TLS connections.

### 2.2 Tier 2: Verified Project Implementation
- **Role Provisioning ([backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql)):**
  Part 2 creates `toolforge_migrator` with `PASSWORD NULL`.
- **Direct DATABASE_URL Ingestion ([backend/scripts/migrate.js](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js)):**
  The runner directly reads `process.env.DATABASE_URL`. It does NOT parse or ingest `TOOLFORGE_MIGRATOR_PASSWORD`.
- **Sequential Stage Segregation ([backend/scripts/migrate.js](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js)):**
  The runner stops execution at the boundary between Migration 009 and 010, failing closed if post-009 migrations are attempted under `postgres` or if 009 is attempted under `toolforge_migrator`.
- **Strict Execution Identity ([backend/scripts/migrate.js](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js)):**
  The runner verifies `session_user === current_user` and checks against permitted session roles (`['postgres', 'toolforge_migrator']`). Any identity divergence triggers `[SAFETY VIOLATION] Session identity divergence detected`.
- **Sanitized Error Reporting & URL Validation ([backend/scripts/migrate.js](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js)):**
  `cleanErrorMessage(raw)` and `verifyStagingSafety(databaseUrl, isStaging)` sanitize URLs, strip userinfo credentials, reject URL fragments, disallow unknown query parameters, and prevent credential leakage in error messages and logs.
- **Offline Test Harness ([backend/tests/migration-runner.test.js](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/tests/migration-runner.test.js)):**
  Comprehensive offline unit, linter, and simulation suites validate stage transitions, identity divergence detection, URL safety, secret redaction, history contiguity, and sequence ownership invariants.

### 2.3 Tier 3: Proposed Architecture
- **Out-of-band Credential Lifecycle:** A formal protocol for generating a CSPRNG-based password for `toolforge_migrator`, storing it in an enterprise secret manager, injecting it into CI/CD runner jobs at execution time, rotating it on a scheduled schedule, and executing emergency revocation.
- **Secret Manager Ingestion:** Automated runner retrieval of credentials from Google Cloud Secret Manager, AWS Secrets Manager, or GitHub Actions Secrets directly into memory without writing to disk.
- **Atomic Role Password Update:** Provisioning the password via a secure administrative script executed under `postgres` during initial bootstrap or rotation.

### 2.4 Tier 4: Unverified Assumptions
- **Assumption 1 (Pooler vs Direct Routing):** It is assumed that the staging deployment pipeline connects directly to port 5432 (`db.eprbvagxxbkxwozgedkx.supabase.co:5432`) rather than the Supavisor pooler (port 6543), because Supavisor pooler mode can restrict custom role authentication. *Requires operator confirmation of the exact connection string configuration.*
- **Assumption 2 (Enterprise Secret Store Selection):** It is assumed that the deployment infrastructure utilizes either Google Cloud Secret Manager, AWS Secrets Manager, or GitHub Actions Encrypted Secrets for staging environment variables. *Requires operator infrastructure confirmation.*
- **Assumption 3 (Database Log Masking):** It is assumed that PostgreSQL statement logging (`log_statement`) on the staging Supabase project does not log DDL passwords when executed via administrative tools or parameterized queries. *Requires verification against staging Supabase project settings.*

---

## 3. Implementation Gap Analysis & Runner Status (Phase 20D.4.5 Audit)

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                    CREDENTIAL IMPLEMENTATION GAP AUDIT                       │
├─────────────────────────────────────────────────────────────────────────────┤
│  STATUS: ARCHITECTURAL DESIGN COMPLETE — RUNNER INGESTION UNIMPLEMENTED    │
├─────────────────────────────────────────────────────────────────────────────┤
│  1. In Source:                                                              │
│     - migrate.js reads DATABASE_URL directly.                               │
│     - Halts at Migration 009 with "Action required: Open a NEW connection". │
│     - Verifies session_user === current_user === 'toolforge_migrator'.      │
├─────────────────────────────────────────────────────────────────────────────┤
│  2. In Documentation:                                                       │
│     - Proposed TOOLFORGE_MIGRATOR_PASSWORD environment ingestion.           │
│     - Proposed in-memory URL synthesis and vault client integration.        │
├─────────────────────────────────────────────────────────────────────────────┤
│  3. Missing from Runner:                                                    │
│     - Zero code reading TOOLFORGE_MIGRATOR_PASSWORD.                        │
│     - Zero logic to synthesize or swap passwords in DATABASE_URL.           │
│     - Zero vault SDK integrations.                                          │
├─────────────────────────────────────────────────────────────────────────────┤
│  4. Required Before Provisioning Can Be Approved:                           │
│     - Formal runner connection architecture for Stage 2 (Post-009).        │
│     - Secure provisioning mechanism avoiding Dashboard SQL Editor history.  │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 3.1 What Currently Exists in Source
1. **Direct Connection String Consumption:**
   In [backend/scripts/migrate.js](file:///c:/Users/ruetk/OneDrive/Desktop/Ai-SaaS/backend/scripts/migrate.js#L1122):
   ```javascript
   const databaseUrl = env.DATABASE_URL
   verifyStagingSafety(databaseUrl, isStagingRequested)
   const pool = poolFactory({
     connectionString: databaseUrl,
     ssl: sslConfig,
     connectionTimeoutMillis: 15000,
   })
   ```
   The runner evaluates only `env.DATABASE_URL`.
2. **Stage Transition Enforcement:**
   When running under `postgres`, the runner applies migrations up to and including Migration 009, then halts cleanly with:
   ```
   ⏸️  Role-transition boundary reached at "010_...".
      Action required: Open a NEW authenticated connection as "toolforge_migrator" and re-run the migration runner.
   ```
3. **Execution Identity Assertions:**
   The runner checks `session_user` and `current_user` from `pg_catalog.pg_roles`/`current_user`. If executed under `toolforge_migrator`, both `session_user` and `current_user` must match `toolforge_migrator`.
4. **Secret Scrubbing in Errors:**
   `cleanErrorMessage()` strips credentials from error messages and stack traces.

### 3.2 What is Only Proposed in Documentation
1. **`TOOLFORGE_MIGRATOR_PASSWORD` Variable:**
   The proposal to supply a standalone password variable that the runner dynamically injects into the connection URL is a design proposal; **no such code exists in the repository**.
2. **Automated Secret Manager Client Integration:**
   Direct fetching from Google Cloud Secret Manager or AWS Secrets Manager via SDKs is purely an architectural specification; the runner contains zero vault SDK dependencies.
3. **Dynamic In-Memory URL Reconstruction:**
   Dynamic rewriting of `DATABASE_URL` with new credentials in memory between stage boundaries is not implemented.

### 3.3 What is Missing from the Runner (`backend/scripts/migrate.js`)
1. **Password Ingestion Logic:** The runner does not inspect `TOOLFORGE_MIGRATOR_PASSWORD` or any stage-specific password variable.
2. **Credential Swapping:** The runner cannot switch roles within a single execution process. To run post-009 migrations, an operator or CI/CD job must invoke a second, distinct process where `DATABASE_URL` contains the authenticated `toolforge_migrator` credentials.
3. **Multi-Stage Orchestration:** Automated handoff between `postgres` (Stage 1) and `toolforge_migrator` (Stage 2) without process restart is not currently supported.

### 3.4 What Must Be Designed & Resolved Before Provisioning Can Be Approved
1. **Stage 2 Runner Ingestion Design:**
   Determine whether Stage 2 is invoked as:
   - **Option A (Separate Process with Dedicated URL):** CI/CD pipeline runs `node scripts/migrate.js --staging` using `DATABASE_URL` (under role `postgres`), and upon exit code 0 (halting at boundary), CI/CD runs a second command `DATABASE_URL=$TOOLFORGE_MIGRATOR_DATABASE_URL node scripts/migrate.js --staging`.
   - **Option B (Runner-Managed In-Memory Synthesis):** The runner reads an explicit variable (e.g. `MIGRATOR_DATABASE_URL` or `TOOLFORGE_MIGRATOR_PASSWORD`) and establishes a new client pool within the same process.
2. **Secure Provisioning Without SQL Editor History Exposure:**
   > [!CAUTION]
   > **Do NOT assume Supabase SQL Editor history is safe for plaintext passwords.**  
   > The Supabase Dashboard SQL Editor saves executed query history in web browser localStorage and platform logging tables. Executing `ALTER ROLE toolforge_migrator WITH PASSWORD '<plaintext_secret>'` in the dashboard UI risks leaving the plaintext secret permanently stored in browser cache and query audit logs.
   
   A secure out-of-band provisioning mechanism must be specified (e.g., executing a single-use administrative Node script or TLS-encrypted `psql` command with `HISTFILE=/dev/null` and environment variable binding).
3. **Confirmation that Secret Manager Does Not Provide PostgreSQL Authentication:**
   > [!IMPORTANT]
   > A secret manager is strictly a storage and retrieval service. Storing a password in Google Cloud Secret Manager or AWS Secrets Manager **does not grant PostgreSQL authentication capability**. The PostgreSQL engine evaluates credentials exclusively against `pg_authid.rolpassword`. Until `ALTER ROLE toolforge_migrator WITH PASSWORD '...'` is executed in the database, the role retains `PASSWORD NULL` and all connection attempts will fail closed.

---

## 4. Cryptographic Credential Generation

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                        CREDENTIAL GENERATION FLOW                           │
├─────────────────────────────────────────────────────────────────────────────┤
│  CSPRNG Engine (crypto.randomBytes)                                         │
│       │                                                                     │
│       ▼                                                                     │
│  Entropy Pool: 256 bits (32 bytes raw cryptographic entropy)                │
│       │                                                                     │
│       ▼                                                                     │
│  Encoding: URL-safe Base64 (RFC 4648 §5, [A-Za-z0-9_-])                     │
│       │                                                                     │
│       ▼                                                                     │
│  Result: 43-character high-entropy secret (zero URL delimiter ambiguity)   │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 4.1 CSPRNG Requirements
Passwords generated for `toolforge_migrator` must be generated using an operating-system-backed Cryptographically Secure Pseudo-Random Number Generator:
- **Node.js Environment:** `crypto.randomBytes(32)`
- **POSIX Shell:** `/dev/urandom` via `openssl rand -base64 32` or `head -c 32 /dev/urandom`
- **Python:** `secrets.token_urlsafe(32)`

Pseudorandom generators such as `Math.random()` or non-cryptographic timestamp hashes are **strictly prohibited**.

### 4.2 Entropy Specifications
- **Minimum Entropy:** 256 bits (32 bytes of raw cryptographic randomness).
- **Brute-Force Resistance:** A 256-bit keyspace ($\approx 1.15 \times 10^{77}$ combinations) renders online and offline dictionary attacks, rainbow table lookups, and brute-force cracking completely intractable under standard SCRAM-SHA-256 derivation.

### 4.3 Format & URL-Safe Encoding
PostgreSQL connection strings parse credentials according to RFC 3986 URI specifications. Ambiguous characters (such as `@`, `:`, `/`, `?`, `#`, `[`, `]`, `\`) can corrupt connection string parsing or trigger parsing divergence between different URI implementations.

To eliminate URL parsing bugs:
1. **CharacterSet:** RFC 4648 §5 `base64url` (`[A-Za-z0-9_-]`), stripping padding `=`.
2. **Length:** Exactly 43 characters (representing 256 bits of entropy).
3. **No Percent-Encoding Ambiguity:** The character set `[A-Za-z0-9_-]` consists exclusively of RFC 3986 unreserved characters, guaranteeing identical parsing across Node.js `pg`, `URL`, and psql clients without percent-encoding translation errors.

---

## 5. Secret Manager Storage & Access Control

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                       SECRET VAULT ACCESS TOPOLOGY                          │
├─────────────────────────────────────────────────────────────────────────────┤
│  Enterprise Secret Manager (GCP / AWS / Vault / GitHub Secrets)             │
│       │                                                                     │
│       ├──► IAM Least-Privilege Policy: role/toolforge-migration-runner      │
│       ├──► Secret Identifier: toolforge-staging-migrator-password           │
│       ├──► KMS Customer-Managed Envelope Encryption                         │
│       └──► Audit Log: CloudTrail / Cloud Audit Logs (Every Read Logged)     │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 5.1 Supported Enterprise Vault Backends
1. **Google Cloud Secret Manager:**
   - Resource: `projects/toolforge-staging/secrets/toolforge-migrator-password`
   - Access: IAM `roles/secretmanager.secretAccessor` granted strictly to the Migration Runner Service Account.
2. **AWS Secrets Manager:**
   - Resource: `arn:aws:secretsmanager:*:*:secret:toolforge/staging/migrator-password-*`
   - Access: IAM policy with `secretsmanager:GetSecretValue` condition-locked to the staging runner execution role.
3. **GitHub Actions Encrypted Secrets (CI/CD):**
   - Secret Name: `TOOLFORGE_STAGING_MIGRATOR_PASSWORD`
   - Scope: Environment-scoped secret locked to the `staging` environment with required reviewer protection rules.

### 5.2 Storage Access Policies
- **Principle of Least Privilege:** Read access to the `toolforge_migrator` password must be restricted exclusively to the migration execution service identity. Application backends, analytics services, and developer identities must have **zero read permissions**.
- **KMS Envelope Encryption:** Secrets in the vault must be encrypted at rest using a dedicated KMS Key (AES-256-GCM).
- **Access Audit Logging:** Every read and write event must generate an immutable audit log entry recording:
  - Timestamp (UTC)
  - Caller identity (Service Account ARN or email)
  - Source IP and User Agent
  - Secret version accessed

---

## 6. Runner Ingestion Path & Process Isolation

### 6.1 Process Boundary & Environment Isolation
- **No Command-Line Arguments:** Credentials must **never** be passed as CLI arguments (e.g. `node migrate.js --password=...` or `psql -W ...`). CLI arguments are visible to any unprivileged local process via `ps aux`, `/proc/<pid>/cmdline`, or Windows Task Manager / Process Explorer.
- **In-Memory Ingestion:** The password must be provided via an ephemeral environment variable or synthesized into `DATABASE_URL` within the secure CI/CD runner container immediately before invoking `node backend/scripts/migrate.js`.
- **No Disk Persistence:** The migration runner and CI/CD scripts must never write credentials to temporary files, scratch disks, config JSON files, or `.env` files.

### 6.2 Redaction & Scrubbing
- **URL Redaction:** When constructing connection strings for staging, `verifyStagingSafety` and `cleanErrorMessage` in `migrate.js` sanitize connection URLs:
  ```javascript
  function cleanErrorMessage(raw) {
    if (!raw) return ''
    return String(raw)
      .replace(/postgresql:\/\/[^@\s]+@/gi, 'postgresql://[REDACTED]@')
      .replace(/postgres:\/\/[^@\s]+@/gi, 'postgres://[REDACTED]@')
  }
  ```
- **Error Handlers:** Uncaught exception handlers ensure that `err.message` and `err.stack` pass through `cleanErrorMessage` before being emitted to stdout/stderr.

---

## 7. Authentication Verification & Identity Invariants

### 7.1 Strict Identity Assertions
The runner performs an immediate SQL identity assertion upon establishing the connection:
```sql
SELECT session_user AS session_user, current_user AS current_user, current_database() AS current_database;
```
For post-009 migrations:
1. `session_user` must strictly equal `'toolforge_migrator'`.
2. `current_user` must strictly equal `'toolforge_migrator'`.
3. If `session_user !== current_user`, execution halts immediately:
   `[SAFETY VIOLATION] Session identity divergence detected: session_user "..." !== current_user "..."`.
4. The migration runner explicitly rejects `SET ROLE` or `SET SESSION AUTHORIZATION` workarounds.

### 7.2 Transport Layer Security (TLS)
- **Mandatory SSL Mode:** The connection string must require SSL (`sslmode=verify-full` or `sslmode=verify-ca`). Plain unencrypted connections (`sslmode=disable`) or opportunistic modes are rejected by `verifyStagingSafety`.
- **Approved Staging Host:** The target host must strictly match `db.eprbvagxxbkxwozgedkx.supabase.co`. Any connection pointing to primary (`nqmanahvoxozqkqexdxr`) is aborted before the TCP handshake.

---

## 8. Rotation & Revocation Mechanics

### 8.1 Single-Verifier Constraint in PostgreSQL
In PostgreSQL, each role in `pg_authid` possesses exactly one password verifier (`rolpassword`). PostgreSQL **does not support multiple simultaneous passwords** for a single role.

Consequently:
- Zero-downtime rotation with dual-password overlap on a single role is not supported natively by PostgreSQL.
- Because migrations are executed during discrete deployment phases (not continuously streaming 24/7 background traffic), rotation is executed within a brief **maintenance deployment window**:
  1. Generate `secret_v2` via CSPRNG.
  2. Administrative role `postgres` updates the database verifier via secure TLS connection:
     ```sql
     ALTER ROLE toolforge_migrator WITH PASSWORD '<secret_v2>';
     ```
  3. Update the Secret Manager to `secret_v2`.
  4. Subsequent migration runs ingest `secret_v2` and authenticate seamlessly.

### 8.2 Emergency Revocation Protocol
In the event of suspected credential compromise or pipeline leakage, the operator must execute the following emergency revocation protocol immediately:

```sql
-- Step 1: Immediately disable login and clear the password verifier
ALTER ROLE toolforge_migrator WITH NOLOGIN PASSWORD NULL;

-- Step 2: Terminate all active backend connections for toolforge_migrator
SELECT pg_terminate_backend(pid)
FROM pg_stat_activity
WHERE usename = 'toolforge_migrator';

-- Step 3: Verify zero active sessions remain
SELECT COUNT(*) FROM pg_stat_activity WHERE usename = 'toolforge_migrator';
```

Executing this protocol immediately renders all existing tokens, sessions, and passwords invalid, failing all incoming connection attempts closed.

---

## 9. Fail-Closed Error Handling Matrix

| Failure Condition | Detection Stage | Runner Response | Security Impact |
| :--- | :--- | :--- | :--- |
| **Authentication Failure (`28P01`)** | Client `connect()` | Halts immediately. Emits sanitized error. Advisory lock never acquired. | Attacker / wrong secret cannot execute DDL. Zero state changes. |
| **Session Divergence (`session_user !== current_user`)** | Pre-execution assertion | Throws `[SAFETY VIOLATION] Session identity divergence detected`. Releases lock, closes connection. | Prevents privilege bypass via `SET ROLE`. |
| **Unauthorized Host (e.g. Primary Ref)** | URL Pre-flight | Throws `[SAFETY VIOLATION] Refusing to run migrations against non-staging target`. Halts before socket open. | Primary production database completely protected from accidental modification. |
| **Insecure Transport (`sslmode=disable`)** | URL Pre-flight | Throws `[SAFETY VIOLATION] Staging connection requires SSL`. Halts before connection. | Prevents credential sniffing in transit. |
| **History Gap / Tampering** | Migration table check | Throws `[INTEGRITY VIOLATION] Migration history gap detected`. Releases lock, halts before transaction. | Prevents out-of-order schema mutation. |

---

## 10. Comprehensive Leak Prevention Standard

1. **Process Table Isolation:** No command-line arguments containing passwords or connection URLs with credentials.
2. **Standard Output Sanitization:** All console logging in `migrate.js` uses sanitized string helpers that replace credentials with `[REDACTED]`.
3. **Audit Log Hygiene:** Administrative `ALTER ROLE toolforge_migrator WITH PASSWORD '...'` statements must be executed via secure administrative scripts or temporary psql sessions (`HISTFILE=/dev/null`) that avoid writing plaintext passwords to query log files or web dashboard histories.
4. **Core Dump Prevention:** In containerized runners, core dumps must be disabled (`ulimit -c 0`) to prevent credential retention in swap or diagnostic dump files.
5. **No Version Control Exposure:** Migration SQL scripts (including Migration 009) must **never** contain password clauses other than `PASSWORD NULL`.
