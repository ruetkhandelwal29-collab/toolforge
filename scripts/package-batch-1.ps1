$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$workspaceRoot = "C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS"
$stagingDir = "$workspaceRoot\scratch\batch-1-zip-staging"
$zipPath = "$workspaceRoot\toolforge-secure-database-batch-1-final-review.zip"

if (Test-Path $stagingDir) {
    Remove-Item -Recurse -Force $stagingDir
}
New-Item -ItemType Directory -Path $stagingDir | Out-Null

$filesToInclude = @(
    "backend\migrations\010_agent_run_refund_uniqueness.sql",
    "backend\migrations\011_toolforge_migrator_default_privileges.sql",
    "backend\scripts\migrate.js",
    "backend\scripts\seed.js",
    "backend\package.json",
    "backend\tests\migration-runner.test.js",
    "backend\tests\security-hardening-migration.test.js",
    "docs\batch-1-secure-database-foundation-implementation.md",
    "docs\toolforge-secure-database-foundation-task-matrix.md",
    "CHANGE-SUMMARY.md"
)

# Baseline migrations to verify in manifest
$allMigrationsToCheck = @(
    "backend\migrations\001_initial_schema.sql",
    "backend\migrations\002_indexes.sql",
    "backend\migrations\002b_workflows_schema.sql",
    "backend\migrations\002c_audit_logs.sql",
    "backend\migrations\003_agents_schema.sql",
    "backend\migrations\004_agent_runs_budget_reservations.sql",
    "backend\migrations\005_creator_applications_and_moderation.sql",
    "backend\migrations\006_idempotency_keys.sql",
    "backend\migrations\007_refund_uniqueness.sql",
    "backend\migrations\008_enable_rls_and_revoke_public_api.sql",
    "backend\migrations\009_bootstrap_roles_and_transfer_ownership.sql",
    "backend\seeds\001_categories.sql",
    "backend\migrations\010_agent_run_refund_uniqueness.sql",
    "backend\migrations\011_toolforge_migrator_default_privileges.sql",
    "backend\scripts\migrate.js",
    "backend\scripts\seed.js",
    "backend\package.json",
    "backend\tests\migration-runner.test.js",
    "backend\tests\security-hardening-migration.test.js",
    "docs\batch-1-secure-database-foundation-implementation.md",
    "docs\toolforge-secure-database-foundation-task-matrix.md",
    "CHANGE-SUMMARY.md"
)

$manifestLines = @()
$manifestLines += "# ToolForge Milestone A: Batch 1 Cryptographic Manifest (Final Review)"
$manifestLines += "# Generated: $(Get-Date -Format 'yyyy-MM-ddTHH:mm:ssZ')"
$manifestLines += "# Mode: SHA-256 Checksums"
$manifestLines += ""
$manifestLines += "## 1. Migrations 001-009 & Seeds Baseline (Immutable)"

foreach ($relPath in $allMigrationsToCheck) {
    $fullPath = Join-Path $workspaceRoot $relPath
    if (Test-Path $fullPath) {
        $hash = (Get-FileHash -Algorithm SHA256 $fullPath).Hash.ToLower()
        $size = (Get-Item $fullPath).Length
        $manifestLines += "$hash  $relPath  ($size bytes)"
    } else {
        $manifestLines += "MISSING: $relPath"
    }
}

$manifestPath = Join-Path $workspaceRoot "MANIFEST-SHA256.txt"
$manifestLines | Out-File -FilePath $manifestPath -Encoding utf8
$filesToInclude += "MANIFEST-SHA256.txt"

# Copy files to staging preserving relative directory structure
foreach ($relPath in $filesToInclude) {
    $src = Join-Path $workspaceRoot $relPath
    $dst = Join-Path $stagingDir $relPath
    $parentDir = Split-Path $dst -Parent
    if (!(Test-Path $parentDir)) {
        New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
    }
    Copy-Item $src $dst -Force
}

# Create zip using .NET ZipFile
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path $zipPath) {
    Remove-Item -Force $zipPath
}
[System.IO.Compression.ZipFile]::CreateFromDirectory($stagingDir, $zipPath)

Write-Host "Created ZIP: $zipPath"
$zipItem = Get-Item $zipPath
Write-Host "Size: $($zipItem.Length) bytes"

$zipArchive = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
Write-Host "ZIP Entries ($($zipArchive.Entries.Count)):"
foreach ($entry in $zipArchive.Entries) {
    Write-Host " - $($entry.FullName) ($($entry.Length) bytes)"
}
$zipArchive.Dispose()

Remove-Item -Recurse -Force $stagingDir
