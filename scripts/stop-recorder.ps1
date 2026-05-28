$ErrorActionPreference = 'Stop'

$Url = 'http://127.0.0.1:58732/'

try {
  Invoke-RestMethod -Uri "${Url}api/server/shutdown" -Method Post -TimeoutSec 2 | Out-Null
  Write-Host 'Recorder service stopped.'
} catch {
  Write-Host 'Recorder service is not running.'
}
