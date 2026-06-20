$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$InferenceDir = Join-Path $Root "inference-service"
$BackendDir = Join-Path $Root "backend"
$FrontendDir = Join-Path $Root "frontend"

function Start-PhotoRefService {
  param(
    [Parameter(Mandatory = $true)][string]$Title,
    [Parameter(Mandatory = $true)][string]$WorkingDirectory,
    [Parameter(Mandatory = $true)][string]$Command
  )

  $quotedTitle = $Title.Replace("'", "''")
  $quotedDir = $WorkingDirectory.Replace("'", "''")
  $quotedCommand = $Command.Replace("'", "''")
  $script = "`$Host.UI.RawUI.WindowTitle = '$quotedTitle'; Set-Location -LiteralPath '$quotedDir'; $quotedCommand"
  Start-Process powershell.exe -ArgumentList @("-NoExit", "-ExecutionPolicy", "Bypass", "-Command", $script) | Out-Null
}

Write-Host "Starting PhotoRef Finder services..." -ForegroundColor Cyan
Write-Host "Root: $Root"

Start-PhotoRefService `
  -Title "PhotoRef Inference Service :8001" `
  -WorkingDirectory $InferenceDir `
  -Command ".\run.ps1"

Start-Sleep -Seconds 3

Start-PhotoRefService `
  -Title "PhotoRef Backend :8080" `
  -WorkingDirectory $BackendDir `
  -Command ".\mvnw.ps1 -pl photo-app -am spring-boot:run"

Start-Sleep -Seconds 3

Start-PhotoRefService `
  -Title "PhotoRef Frontend :3000" `
  -WorkingDirectory $FrontendDir `
  -Command "npm run dev"

Write-Host "Launched 3 service windows:" -ForegroundColor Green
Write-Host "  inference-service  http://127.0.0.1:8001"
Write-Host "  backend            http://127.0.0.1:8080"
Write-Host "  frontend           http://localhost:3000"
Write-Host ""
Write-Host "Keep the opened PowerShell windows running. Close them, or press Ctrl+C inside each one, to stop services."
