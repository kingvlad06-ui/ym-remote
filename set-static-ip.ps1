# Locks the current IPv4 address/gateway/DNS as static so it doesn't change after router reboot.
# Run as Administrator.
$ErrorActionPreference = 'Stop'

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host "ERROR: Run this script as Administrator." -ForegroundColor Red
    Write-Host "Right-click -> Run with PowerShell (Admin), or run from an elevated terminal."
    exit 1
}

$cfg = Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -ne $null -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1
if (-not $cfg) { Write-Host "No active network adapter with gateway found." -ForegroundColor Red; exit 1 }

$alias = $cfg.InterfaceAlias
$ip = ($cfg.IPv4Address | Select-Object -First 1).IPAddress
$prefix = ($cfg.IPv4Address | Select-Object -First 1).PrefixLength
$gw = ($cfg.IPv4DefaultGateway | Select-Object -First 1).NextHop
$dns = $cfg.DNSServer.ServerAddresses | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' }

if (-not $ip -or -not $gw) { Write-Host "Could not detect IP/Gateway." -ForegroundColor Red; exit 1 }
if (-not $dns -or $dns.Count -eq 0) { $dns = @($gw) }

Write-Host "Adapter : $alias"
Write-Host "IP      : $ip/$prefix"
Write-Host "Gateway : $gw"
Write-Host "DNS     : $($dns -join ', ')"
Write-Host ""
$confirm = Read-Host "Set this as STATIC IP? (y/N)"
if ($confirm -notin @('y','Y','yes','YES')) { Write-Host "Cancelled."; exit 0 }

# Remove existing IPv4 addresses on this adapter (except APIPA) to avoid conflicts
$existing = Get-NetIPAddress -InterfaceAlias $alias -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '169.254.*' }
foreach ($e in $existing) {
    try { Remove-NetIPAddress -InterfaceAlias $alias -AddressFamily IPv4 -IPAddress $e.IPAddress -Confirm:$false -ErrorAction SilentlyContinue } catch {}
}

# Disable DHCP
try { Set-NetIPInterface -InterfaceAlias $alias -AddressFamily IPv4 -Dhcp Disabled -ErrorAction SilentlyContinue } catch {}

# Set static IP
New-NetIPAddress -InterfaceAlias $alias -AddressFamily IPv4 -IPAddress $ip -PrefixLength $prefix -DefaultGateway $gw -ErrorAction Stop | Out-Null
Set-DnsClientServerAddress -InterfaceAlias $alias -ServerAddresses $dns -ErrorAction Stop

Write-Host ""
Write-Host "Done. Static IP set to $ip" -ForegroundColor Green
Write-Host "If something goes wrong, run restore-dhcp.bat as Administrator."
pause
