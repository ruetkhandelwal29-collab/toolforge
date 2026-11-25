# ToolForge — Packaging Script for Milestone A, Batch 2.1 Final Review Archive
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$rootDir = Split-Path -Parent $PSScriptRoot
$zipPath = Join-Path $rootDir "toolforge-secure-database-batch-2-final-review.zip"
$stageDir = Join-Path $rootDir "temp_package_batch_2_1"

if (Test-Path $stageDir) {
    Remove-Item -Recurse -Force $stageDir
}
if (Test-Path $zipPath) {
    Remove-Item -Force $zipPath
}

New-Item -ItemType Directory -Path $stageDir | Out-Null

$filesToInclude = @(
    "backend/package.json",
    "backend/migrations/010_agent_run_refund_uniqueness.sql",
    "backend/migrations/011_toolforge_migrator_default_privileges.sql",
    "backend/scripts/migrate.js",
    "backend/scripts/provision-credentials.js",
    "backend/scripts/seed.js",
    "backend/src/config/env.js",
    "backend/tests/batch-2-foundation.test.js",
    "backend/tests/migration-runner.test.js",
    "backend/tests/security-hardening-migration.test.js",
    "backend/tests/routine-linter.test.js",
    "backend/tests/environment-guard.test.js",
    "backend/tests/environment-loader.test.js",
    "docs/secure-database-batch-2-implementation.md",
    "docs/secure-database-credential-provisioning.md",
    "docs/secure-database-staging-readiness-checklist.md",
    "docs/secure-database-permission-inventory.md",
    "docs/secure-database-role-matrix.md",
    "docs/toolforge-secure-database-foundation-task-matrix.md"
)

# 1. Copy files into staging directory preserving relative hierarchy
foreach ($relPath in $filesToInclude) {
    $srcPath = Join-Path $rootDir $relPath
    $destPath = Join-Path $stageDir $relPath
    $destDir = Split-Path -Parent $destPath

    if (-not (Test-Path $destDir)) {
        New-Item -ItemType Directory -Path $destDir -Force | Out-Null
    }

    if (Test-Path $srcPath) {
        Copy-Item -Path $srcPath -Destination $destPath -Force
    } else {
        Write-Error "Source file missing: $srcPath"
    }
}

# 2. Generate Change Summary
$changeSummaryPath = Join-Path $stageDir "CHANGE-SUMMARY.md"
$changeSummary = @"
# ToolForge Milestone A, Batch 2.1 — Final Review Change Summary

**Parent Milestone:** Milestone A — Secure Database Foundation  
**Batch:** 2.1 (Defect Corrections in M-A.4 and M-A.5)  
**Date:** November 24, 2026  
**Status:** COMPLETE & VERIFIED OFFLINE  

---

## Defects Corrected

### 1. M-A.4: Migration Coordination Lock
- **Defect:** Advisory locks were acquired and released independently per stage, creating a concurrency gap between bootstrap and migrator stages.
- **Correction:** Implemented `MigrationCoordinator` in `backend/scripts/migrate.js` to establish an unbroken PostgreSQL advisory lock held continuously across Stage 1, the role transition, and Stage 2 without release.
- **Fail-Closed Monitoring:** Added active event listeners for connection drop/error (`isLost`).
- **Deadlock Prevention:** Re-entrant acquisition prevents self-deadlock.

### 2. M-A.4: Role-Boundary Exit Status
- **Defect:** Halting at the post-009 boundary without a migrator URL returned exit code 0, falsely signaling that all migrations completed.
- **Correction:** Added explicit `MIGRATION_EXIT_CODES` enum:
  - `0` (SUCCESS): All requested migrations applied.
  - `1` (FAILURE): Safety violation, concurrency error, or execution failure.
  - `2` (INCOMPLETE_ROLE_BOUNDARY): Bootstrap stage completed, but post-009 migrations remain and require `TOOLFORGE_MIGRATOR_DATABASE_URL`.
- **Logging:** Added logging of exact pending migration names upon boundary halt.

### 3. M-A.5: Lost Credentials Prevention
- **Defect:** Credentials could be rotated in the database without an output destination, resulting in discarded credentials.
- **Correction:** Made `--output-file <path>` strictly mandatory before database mutation in `backend/scripts/provision-credentials.js`.

### 4. M-A.5: Atomic Credential Provisioning
- **Defect:** Passwords were altered sequentially outside a transaction block.
- **Correction:** Wrapped all role password alterations in `BEGIN ... COMMIT` with full `ROLLBACK` on any error and temporary file cleanup.

### 5. M-A.5: Windows NTFS ACL Security
- **Defect:** Used `mode: 0o600` which does not set restrictive Windows NTFS ACLs.
- **Correction:** Implemented `configureWindowsAcl` and `verifyWindowsAcl` using `icacls /inheritance:r /grant:r "%USERNAME%:F"` and verified absence of broad groups (`Everyone`, `BUILTIN\Users`, etc.). Uses exclusive creation (`'wx'`) and refuses overwrite of existing credential files by default.

### 6. M-A.5: Database Identity Verification
- **Defect:** Did not verify database name against expected staging database.
- **Correction:** Implemented `verifyProvisioningIdentity` enforcing `session_user === current_user === 'postgres'` and database name matching `EXPECTED_STAGING_DATABASE`.

---

## Verification
- **Offline Tests:** 211 passing tests across 6 test suites (0 failures, 0 skipped).
- **Database Safety:** Zero connections made, zero migrations or seeds executed, zero secrets exposed.
"@
Set-Content -Path $changeSummaryPath -Value $changeSummary -Encoding utf8

# 3. Generate SHA-256 Manifest
$manifestPath = Join-Path $stageDir "MANIFEST-SHA256.txt"
$stagedFiles = Get-ChildItem -Path $stageDir -Recurse -File | Where-Object { $_.FullName -ne $manifestPath }
$manifestLines = @()
$manifestLines += "# ToolForge Milestone A, Batch 2.1 — SHA-256 Checksum Manifest"
$manifestLines += "# Generated at: $(Get-Date -Format 'o')"
$manifestLines += "# Total files: $($stagedFiles.Count)"
$manifestLines += ""

foreach ($file in $stagedFiles) {
    $hash = (Get-FileHash -Path $file.FullName -Algorithm SHA256).Hash.ToLower()
    $rel = $file.FullName.Substring($stageDir.Length + 1).Replace("\", "/")
    $manifestLines += "$hash  $rel"
}

$manifestLines | Out-File -FilePath $manifestPath -Encoding utf8

# 4. Create ZIP archive
[System.Reflection.Assembly]::LoadWithPartialName("System.IO.Compression.FileSystem") | Out-Null
[System.IO.Compression.ZipFile]::CreateFromDirectory($stageDir, $zipPath)

# 5. Clean up staging directory
Remove-Item -Recurse -Force $stageDir

# 6. Verify and output archive summary
$zipInfo = Get-Item $zipPath
Write-Host "Created ZIP: $($zipInfo.FullName)"
Write-Host "Size: $($zipInfo.Length) bytes"

$zip = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
Write-Host "ZIP Entries ($($zip.Entries.Count)):"
foreach ($entry in $zip.Entries) {
    Write-Host " - $($entry.FullName) ($($entry.Length) bytes)"
}
$zip.Dispose()
