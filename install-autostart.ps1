# Adds YM Remote to Windows autostart (hidden launch via start-hidden.vbs)
$startup = [Environment]::GetFolderPath('Startup')
$lnk = Join-Path $startup 'YM Remote.lnk'
$vbs = Join-Path $PSScriptRoot 'start-hidden.vbs'
if (-not (Test-Path $vbs)) { Write-Host "ERROR: start-hidden.vbs not found next to this script." -ForegroundColor Red; exit 1 }
$ws = New-Object -ComObject WScript.Shell
$s = $ws.CreateShortcut($lnk)
$s.TargetPath = $vbs
$s.WorkingDirectory = $PSScriptRoot
$s.Description = 'YM Remote - Yandex Music phone remote'
$s.Save()
Write-Host "Created autostart shortcut: $lnk"
Write-Host "It will start (hidden) at next logon. To start now: wscript.exe `"$vbs`""
