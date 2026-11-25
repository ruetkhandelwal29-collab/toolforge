Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$baseDir = Split-Path -Parent $PSScriptRoot
$zipPath = Join-Path $baseDir "toolforge-20D55-review.zip"
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }

$archive = [System.IO.Compression.ZipFile]::Open($zipPath, [System.IO.Compression.ZipArchiveMode]::Create)

$files = @(
  "backend/server.js",
  "backend/scripts/dev-runner.js",
  "backend/src/services/ExecutionClient.js",
  "backend/src/config/rpcSecret.js",
  "backend/package.json",
  "backend/.env.example",
  "backend/src/executor/auth.js",
  "backend/src/executor/config.js",
  "backend/src/executor/index.js",
  "backend/src/executor/IsolatedToolExecutor.js",
  "backend/src/executor/server.js",
  "backend/tests/runtime-startup.test.js",
  "backend/tests/process-isolation.test.js",
  "docs/phase-20d.5.5-final-process-lifecycle-corrections.md"
)

foreach ($relPath in $files) {
  $fullPath = Join-Path $baseDir $relPath
  $entryName = $relPath.Replace("\", "/")
  [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $fullPath, $entryName) | Out-Null
  Write-Host "Added: $entryName"
}

$archive.Dispose()
Write-Host "ZIP created successfully at $zipPath"

$verifyZip = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
Write-Host "Verifying ZIP contents ($($verifyZip.Entries.Count) entries):"
foreach ($entry in $verifyZip.Entries) {
  Write-Host " - $($entry.FullName) ($($entry.Length) bytes)"
}
$verifyZip.Dispose()
