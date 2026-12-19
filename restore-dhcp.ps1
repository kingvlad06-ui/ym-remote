# Restores DHCP (automatic IP) on the active network adapter.
# Run as Administrator.
$ErrorActionPreference = 'Stop'

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host "ERROR: Run this script as Administrator." -ForegroundColor Red
    exit 1
}

$cfg = Get-NetIPConfiguration | Where-Object { $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1
if (-not $cfg) { Write-Host "No active network adapter found." -ForegroundColor Red; exit 1 }
$alias = $cfg.InterfaceAlias

Write-Host "Restoring DHCP on: $alias"
Set-NetIPInterface -InterfaceAlias $alias -AddressFamily IPv4 -Dhcp Enabled -ErrorAction SilentlyContinue
Set-DnsClientServerAddress -InterfaceAlias $alias -ResetServerAddresses -ErrorAction SilentlyContinue
# remove static IPs
$existing = Get-NetIPAddress -InterfaceAlias $alias -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '169.254.*' -and $_.PrefixOrigin -ne 'Dhcp' }
foreach ($e in $existing) {
    try { Remove-NetIPAddress -InterfaceAlias $alias -AddressFamily IPv4 -IPAddress $e.IPAddress -Confirm:$false -ErrorAction SilentlyContinue } catch {}
}
# restart adapter to renew
try { Restart-NetAdapter -Name $alias -Confirm:$false } catch {}
Write-Host "Done. DHCP restored." -ForegroundColor Green
pause
