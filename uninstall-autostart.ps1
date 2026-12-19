# Removes YM Remote from Windows autostart
$startup = [Environment]::GetFolderPath('Startup')
$lnk = Join-Path $startup 'YM Remote.lnk'
if (Test-Path $lnk) {
    Remove-Item $lnk -Force
    Write-Host "Removed: $lnk"
} else {
    Write-Host "Autostart shortcut not found: $lnk"
}
