# ToolForge — Credential Lifecycle & Provisioning Guide
## Operational Procedures for Administrative Password Assignment & Secret Management

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Milestone:** A — Secure Database Foundation (Task M-A.5)  
**Date:** November 25, 2026  
**Status:** OPERATIONAL SPECIFICATION & SECURITY PROTOCOL  

---

## 1. Overview

Migration `009_bootstrap_roles_and_transfer_ownership.sql` provisioned all ToolForge database roles with:
- `LOGIN`
- `PASSWORD NULL`

In PostgreSQL, roles with `PASSWORD NULL` reject network authentication over TCP port 5432. To enable network connections for `toolforge_migrator` (for migrations 010+) and `toolforge_app` (for API queries via `DATABASE_APP_URL`), cryptographically strong passwords must be assigned out-of-band.

The script `backend/scripts/provision-credentials.js` provides a hardened, administrative mechanism to provision these credentials safely without exposing secrets in logs or shell history.

---

## 2. Master Secret Inventory

| Secret Variable Name | Target Identity | Required Environment | Purpose |
|---|---|---|---|
| **`TOOLFORGE_BOOTSTRAP_DATABASE_URL`** | `postgres` | Staging / Deployment Admin | Connects as bootstrap admin to apply migrations 001–009 and provision role credentials. |
| **`TOOLFORGE_MIGRATOR_DATABASE_URL`** | `toolforge_migrator` | Staging / Migration Runner | Connects as table owner to execute post-009 schema migrations (`010`, `011`, etc.). |
| **`DATABASE_APP_URL`** | `toolforge_app` | Staging / API Runtime | Dedicated least-privilege connection string consumed by Express API (`backend/src/config/database.js`). |

---

## 3. Storage & Authorization Matrix

### 3.1 Where Secrets Must Be Stored
1. **Cloud Secret Manager / Vault:** All production and staging database URLs must be stored in an encrypted secrets manager (e.g., Google Cloud Secret Manager, HashiCorp Vault, or Supabase Vault).
2. **Never in Version Control:** Connection strings, passwords, and private tokens must never be committed to Git.
3. **Never in CLI Arguments:** Passwords must never be passed as command-line flags (e.g. `--password <secret>`) to prevent capture in shell history (`.bash_history`, PowerShell history) or process inspection (`ps aux`, `Get-Process`).

### 3.2 Authorization
- Only authorized human infrastructure administrators holding bootstrap `postgres` credentials may execute `provision-credentials.js`.
- Automated CI/CD pipelines should only receive `TOOLFORGE_MIGRATOR_DATABASE_URL` (for migration execution) and `DATABASE_APP_URL` (for runtime execution). CI/CD must not have access to the bootstrap URL.

---

## 4. Operational Step-by-Step Execution Guide

When authorized to execute in staging (Milestone A, Batch 3):

### Step 1: Pre-flight Environment Preparation
Ensure the bootstrap connection string is set in the secure execution shell:
```bash
# Securely inject bootstrap URL (never echo to terminal)
export TOOLFORGE_BOOTSTRAP_DATABASE_URL="postgresql://postgres:[SECURE_PASSWORD]@db.eprbvagxxbkxwozgedkx.supabase.co:5432/postgres?sslmode=verify-full"
```

### Step 2: Dry-Run / Verification
Run without the confirmation flag or without the destination to verify fail-closed enforcement:
```bash
node backend/scripts/provision-credentials.js --staging
```
*Expected Result:*
```
❌ [OPT-IN REQUIRED] Credential provisioning requires explicit flag "--confirm-provisioning". Execution aborted.
```

If run without `--output-file`:
```bash
node backend/scripts/provision-credentials.js --staging --confirm-provisioning
```
*Expected Result:*
```
❌ [DESTINATION REQUIRED] Credential provisioning requires an explicit destination (--output-file <path>). Rotating credentials without a secure destination is strictly prohibited.
```

### Step 3: Authorized Execution
Execute with explicit opt-in and secure destination:
```bash
node backend/scripts/provision-credentials.js --staging --confirm-provisioning --output-file /secure/path/staging-credentials.env
```
*Execution Protocol:*
1. **Opt-in & Collision Guard:** Enforces `--confirm-provisioning` and asserts destination `--output-file` does NOT already exist (refuses overwrite by default).
2. **Connection & Identity Verification:** Connects to `db.eprbvagxxbkxwozgedkx.supabase.co:5432` as `postgres`. Verifies session identity (`session_user === current_user === 'postgres'`) and staging database name (`postgres`).
3. **Target Role Validation:** Queries `pg_roles` to verify `toolforge_migrator` and `toolforge_app` exist and have `rolcanlogin = true` and `rolsuper = false`.
4. **Cryptographic Password Generation:** Generates 256-bit URL-safe cryptographic passwords via `crypto.randomBytes(32)` (`[A-Za-z0-9_-]`).
5. **Strict ACL-Before-Write Preparation:** Creates an empty temporary file exclusively (`'wx'`), applies restrictive Windows NTFS ACLs via `icacls /inheritance:r /grant:r "%USERNAME%:F"`, and parses discrete ACEs via `parseWindowsAcl` to verify that broad groups (`Everyone`, `BUILTIN\Users`, `Users`, `Authenticated Users`) and unapproved principals are absent on the empty file.
6. **Secret Writing & Flushing:** Only after successful ACL verification, writes credentials to the empty temporary file, flushes to disk via `fsyncSync`, and verifies file permissions post-write.
7. **Atomic No-Replace Hard-Link Delivery:** Atomically links the verified credential file to the final destination path (`--output-file`) using `fs.linkSync` on the same directory/filesystem. If destination exists, `linkSync` fails with `EEXIST` leaving destination untouched and refusing silent overwrite.
8. **Final Delivered File Verification:** Verifies file permissions on the delivered destination file (`verifyWindowsAcl` on Windows, `0600` on POSIX) and records file identity (`deliveredIno`).
9. **Atomic Database Mutation:**
   - `BEGIN`
   - `ALTER ROLE "toolforge_migrator" WITH PASSWORD '...'`
   - `ALTER ROLE "toolforge_app" WITH PASSWORD '...'`
   - `COMMIT`
10. **Rollback & Ambiguous Outcome Handling:**
    - If database mutation fails before `COMMIT`: issues `ROLLBACK` and safely removes the newly created credential file only after asserting `stat(outputPath).ino === deliveredIno` (never blindly unlinks a replaced file).
    - If failure occurs during `COMMIT` (**ambiguous commit outcome**): preserves the credential file at `--output-file` to prevent permanent credential loss, and logs `[AMBIGUOUS COMMIT OUTCOME]` with operator reconciliation instructions.

---

## 5. Security Invariants & Policy Specifications

### 5.1 Windows NTFS ACL Policy
- **Parser (`parseWindowsAcl`):** Parses multi-line `icacls` output into discrete `{ principal, permissions }` entries, stripping file path prefixes and filtering summary lines.
- **Approved Principals Allowlist:**
  - Executing user (`%USERNAME%` or `DOMAIN\%USERNAME%`)
  - `NT AUTHORITY\SYSTEM`
  - `BUILTIN\Administrators`
- **Mandatory Permissions:** Each approved principal MUST have Full Control `(F)`.
- **Forbidden Broad Groups:** `Everyone`, `BUILTIN\Users`, `Users`, `Authenticated Users`, `NT AUTHORITY\Authenticated Users` are strictly prohibited.
- **Unknown Principals:** Any principal not in the approved list is strictly prohibited.

### 5.2 Atomic No-Replace Delivery Invariants
- Temporary staging file and final destination MUST reside on the same filesystem/directory (`dirname(tempPath) === dirname(outputPath)`).
- Delivery uses `fs.linkSync(tempPath, outputPath)` failing with `EEXIST` if destination exists.
- Temporary link is unlinked after destination link is established.
- Captures `deliveredIno` for identity-tracked rollback cleanup.

### 5.3 Crash Window & Manual Reconciliation Protocol
Between final credential delivery and database transaction commit:
- If process termination, power loss, or network sever occurs during `COMMIT`, the credential file exists at `outputPath`, but the commit outcome is ambiguous.
- **Never Automatically Re-Rotate:** The utility does NOT automatically re-rotate or delete the file upon restart, avoiding permanent lockout or loss of committed passwords.
- **Operator Runbook:**
  1. Inspect `outputPath` to retrieve the provisioned passwords.
  2. Test database login using the provisioned credentials (e.g. `toolforge_migrator`).
  3. If login succeeds: Commit succeeded. Import credentials into application environment / secrets manager.
  4. If login fails: Transaction rolled back. Safely remove uncommitted credential file and re-run provisioning with `--confirm-provisioning`.

---

## 6. Credential Rotation & Emergency Revocation

### 6.1 Routine Rotation Procedure
1. Execute `provision-credentials.js` with `--confirm-provisioning` and `--output-file <new-file>`.
2. Update the cloud secrets manager with the new `TOOLFORGE_MIGRATOR_DATABASE_URL` and `DATABASE_APP_URL`.
3. Restart application containers to establish new pool connections with updated credentials.

### 6.2 Emergency Exposure Response
If a connection string or password is leaked:
1. Immediately run:
   ```sql
   ALTER ROLE toolforge_app WITH PASSWORD NULL;
   ```
   This instantly invalidates all active password authentication for the compromised role.
2. Terminate all active sessions connected under that role:
   ```sql
   SELECT pg_terminate_backend(pid) 
   FROM pg_stat_activity 
   WHERE usename = 'toolforge_app';
   ```
3. Re-run `provision-credentials.js` to assign a fresh cryptographic secret.
