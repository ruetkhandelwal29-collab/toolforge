# ToolForge — Packaging Script for Milestone A, Batch 2.2 Final Review Archive (v2)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$rootDir = Split-Path -Parent $PSScriptRoot
$zipPath = Join-Path $rootDir "toolforge-secure-database-batch-2-final-review-v2.zip"
$stageDir = Join-Path $rootDir "temp_package_batch_2_2"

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

# 2. Copy Master Change Summary
$srcChangeSummary = Join-Path $rootDir "CHANGE-SUMMARY.md"
$destChangeSummary = Join-Path $stageDir "CHANGE-SUMMARY.md"
Copy-Item -Path $srcChangeSummary -Destination $destChangeSummary -Force

# 3. Generate SHA-256 Manifest
$manifestPath = Join-Path $stageDir "MANIFEST-SHA256.txt"
$stagedFiles = Get-ChildItem -Path $stageDir -Recurse -File | Where-Object { $_.FullName -ne $manifestPath }
$manifestLines = @()
$manifestLines += "# ToolForge Milestone A, Batch 2.2 — SHA-256 Checksum Manifest"
$manifestLines += "# Generated at: $(Get-Date -Format 'o')"
$manifestLines += "# Total files: $($stagedFiles.Count)"
$manifestLines += ""

foreach ($file in $stagedFiles) {
    $hash = (Get-FileHash -Path $file.FullName -Algorithm SHA256).Hash.ToLower()
    $rel = $file.FullName.Substring($stageDir.Length + 1).Replace("\", "/")
    $manifestLines += "$hash  $rel"
}

Set-Content -Path $manifestPath -Value $manifestLines -Encoding utf8

# Also write to root MANIFEST-SHA256.txt for repository consistency
$rootManifestPath = Join-Path $rootDir "MANIFEST-SHA256.txt"
Copy-Item -Path $manifestPath -Destination $rootManifestPath -Force

# 4. Create ZIP archive
Write-Host "Creating archive: $zipPath..."
Compress-Archive -Path "$stageDir\*" -DestinationPath $zipPath -CompressionLevel Optimal

# 5. Clean up temporary staging directory
Remove-Item -Recurse -Force $stageDir

# 6. Verify created archive
$zipItem = Get-Item $zipPath
Write-Host "Archive created successfully: $($zipItem.Name)"
Write-Host "Size: $([math]::Round($zipItem.Length / 1KB, 2)) KB"

Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
Write-Host "Entries in archive ($($zip.Entries.Count)): "
foreach ($entry in $zip.Entries) {
    Write-Host "  - $($entry.FullName)"
}
$zip.Dispose()
