$dest = "toolforge-database-foundation-assessment.zip"
if (Test-Path $dest) { Remove-Item $dest -Force }

$filesToZip = @(
    "backend/migrations/001_initial_schema.sql",
    "backend/seeds/001_categories.sql",
    "backend/migrations/002_indexes.sql",
    "backend/migrations/002b_workflows_schema.sql",
    "backend/migrations/002c_audit_logs.sql",
    "backend/migrations/003_agents_schema.sql",
    "backend/migrations/004_agent_runs_budget_reservations.sql",
    "backend/migrations/005_creator_applications_and_moderation.sql",
    "backend/migrations/006_idempotency_keys.sql",
    "backend/migrations/007_refund_uniqueness.sql",
    "backend/migrations/008_enable_rls_and_revoke_public_api.sql",
    "backend/migrations/009_bootstrap_roles_and_transfer_ownership.sql",
    "backend/scripts/migrate.js",
    "backend/src/config/ssl.js",
    "backend/tests/migration-runner.test.js",
    "backend/tests/security-hardening-migration.test.js",
    "backend/tests/routine-linter.test.js",
    "docs/toolforge-secure-database-foundation-assessment.md",
    "docs/toolforge-secure-database-foundation-task-matrix.md"
)

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$zip = [System.IO.Compression.ZipFile]::Open($dest, [System.IO.Compression.ZipArchiveMode]::Create)

foreach ($file in $filesToZip) {
    if (Test-Path $file) {
        $entryName = $file.Replace("\", "/")
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file, $entryName)
        Write-Host "Added: $entryName"
    } else {
        Write-Host "MISSING: $file"
    }
}

$zip.Dispose()
Write-Host "Archive created successfully at $dest"
