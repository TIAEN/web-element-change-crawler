$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$Server = Join-Path $Root 'scripts\collector-server.js'
$OutLog = Join-Path $Root 'collector.out.log'
$ErrLog = Join-Path $Root 'collector.err.log'
$Url = 'http://127.0.0.1:58732/'

function Test-RecorderServer {
  try {
    Invoke-RestMethod -Uri "${Url}api/status" -Method Get -TimeoutSec 1 | Out-Null
    return $true
  } catch {
    return $false
  }
}

if (-not (Test-RecorderServer)) {
  Start-Process -FilePath 'node' -ArgumentList "`"$Server`"" -WorkingDirectory $Root -WindowStyle Hidden -RedirectStandardOutput $OutLog -RedirectStandardError $ErrLog
  $ready = $false
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Milliseconds 300
    if (Test-RecorderServer) {
      $ready = $true
      break
    }
  }
  if (-not $ready) {
    throw "Recorder service failed to start. Logs: $OutLog / $ErrLog"
  }
}

Start-Process $Url
Write-Host "Recorder dashboard: $Url"
Write-Host "Chrome extension dir: $(Join-Path $Root 'extension')"
