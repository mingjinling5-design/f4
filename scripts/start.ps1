$ErrorActionPreference = 'Stop'

# Keep this file ASCII-only so Windows PowerShell 5.1 can parse it reliably.
$projectRoot = Split-Path -Parent $PSScriptRoot
$port = if ($env:PORT) { $env:PORT } else { '3100' }
$healthUrl = "http://localhost:$port/api/health"
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue

if (-not $nodeCommand) {
    Write-Host 'Node.js was not found. Install Node.js 18 or newer from https://nodejs.org/' -ForegroundColor Red
    Read-Host 'Press Enter to exit'
    exit 1
}

$nodeVersion = (& node -p "process.versions.node").Trim()
$majorVersion = [int]($nodeVersion.Split('.')[0])
if ($majorVersion -lt 18) {
    Write-Host "Node.js $nodeVersion was found, but version 18 or newer is required." -ForegroundColor Red
    Read-Host 'Press Enter to exit'
    exit 1
}

# Reuse an already running local instance instead of starting a second server.
$alreadyRunning = $false
try {
    $response = Invoke-WebRequest -UseBasicParsing -Uri $healthUrl -TimeoutSec 2
    $alreadyRunning = ($response.StatusCode -eq 200)
} catch {
    $alreadyRunning = $false
}

if (-not $alreadyRunning) {
    # No call operator is embedded in the child command; this is compatible with Windows PowerShell 5.1.
    $childCommand = "Set-Location -LiteralPath '$projectRoot'; node .\server.js"
    Start-Process -FilePath 'powershell.exe' -WorkingDirectory $projectRoot -PassThru -ArgumentList @(
        '-NoProfile',
        '-NoExit',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        $childCommand
    ) | Out-Null
}

$ready = $false
for ($attempt = 0; $attempt -lt 30; $attempt++) {
    Start-Sleep -Milliseconds 400
    try {
        $response = Invoke-WebRequest -UseBasicParsing -Uri $healthUrl -TimeoutSec 2
        if ($response.StatusCode -eq 200) {
            $ready = $true
            break
        }
    } catch {
        # The server is still starting.
    }
}

if ($ready) {
    Start-Process "http://localhost:$port"
    Write-Host "Electricity dashboard is running at http://localhost:$port" -ForegroundColor Green
    Write-Host 'Keep the server window open. Close it to stop the service.' -ForegroundColor DarkGray
} else {
    Write-Host 'The server did not start in time. Check the server window for details.' -ForegroundColor Red
    Read-Host 'Press Enter to exit'
    exit 1
}
