$ErrorActionPreference = "Stop"
$ProgressPreference = 'SilentlyContinue'

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Root = Resolve-Path (Join-Path $ScriptDir "..")
$ModelDir = Join-Path $Root "resources\models"
$RuntimePlatform = "win32-x64"
$RuntimeDir = Join-Path $Root "resources\runtime\$RuntimePlatform"
$DownloadDir = Join-Path $Root "resources\runtime\.downloads"

$ModelPath = Join-Path $ModelDir "gemma-3-1b-it-Q4_K_M.gguf"
$RuntimeArchive = Join-Path $DownloadDir "llama-b10050-bin-win-cpu-x64.zip"

$ModelUrl = "https://huggingface.co/ggml-org/gemma-3-1b-it-GGUF/resolve/f9c28bcd85737ffc5aef028638d3341d49869c27/gemma-3-1b-it-Q4_K_M.gguf?download=true"
$ModelSha256 = "8ccc5cd1f1b3602548715ae25a66ed73fd5dc68a210412eea643eb20eb75a135"

$RuntimeUrl = "https://github.com/ggml-org/llama.cpp/releases/download/b10050/llama-b10050-bin-win-cpu-x64.zip"
$RuntimeSha256 = "971a854692d2ea9ef997cbd48aaabb78f5c63a433c0233083dfd3c987ba947f4"

# Ensure directories exist
if (-not (Test-Path $ModelDir)) { New-Item -ItemType Directory -Force -Path $ModelDir | Out-Null }
if (-not (Test-Path $DownloadDir)) { New-Item -ItemType Directory -Force -Path $DownloadDir | Out-Null }

function Get-FileSha256($Path) {
    if (Test-Path $Path) {
        $Hash = Get-FileHash -Path $Path -Algorithm SHA256
        return $Hash.Hash.ToLower()
    }
    return $null
}

# Download Gemma 3 model if not valid
$ModelHash = Get-FileSha256 $ModelPath
if ($ModelHash -ne $ModelSha256) {
    Write-Host "Downloading Gemma 3 model..."
    Invoke-WebRequest -Uri $ModelUrl -OutFile $ModelPath
    $ModelHashAfter = Get-FileSha256 $ModelPath
    if ($ModelHashAfter -ne $ModelSha256) {
        throw "Gemma model checksum validation failed. Expected: $ModelSha256, Got: $ModelHashAfter"
    }
} else {
    Write-Host "Gemma 3 model checksum verified."
}

# Download llama.cpp Windows runtime if not valid
$ArchiveHash = Get-FileSha256 $RuntimeArchive
if ($ArchiveHash -ne $RuntimeSha256) {
    Write-Host "Downloading llama.cpp Windows runtime..."
    Invoke-WebRequest -Uri $RuntimeUrl -OutFile $RuntimeArchive
    $ArchiveHashAfter = Get-FileSha256 $RuntimeArchive
    if ($ArchiveHashAfter -ne $RuntimeSha256) {
        throw "llama.cpp runtime archive checksum validation failed. Expected: $RuntimeSha256, Got: $ArchiveHashAfter"
    }
} else {
    Write-Host "llama.cpp runtime archive checksum verified."
}

# Clean and extract runtime
if (Test-Path $RuntimeDir) {
    Write-Host "Removing existing runtime directory..."
    Remove-Item -Recurse -Force $RuntimeDir
}
New-Item -ItemType Directory -Force -Path $RuntimeDir | Out-Null

Write-Host "Extracting llama.cpp runtime..."
Expand-Archive -Path $RuntimeArchive -DestinationPath $RuntimeDir -Force

# Verify assets
Write-Host "Running verify-assets.cjs..."
node (Join-Path $Root "scripts\verify-assets.cjs")
