# Generates a local CA + HTTPS server certificate for this PC's LAN IP,
# so the phone can install the PWA (Chrome requires a secure context).
# Requires OpenSSL (e.g. from Git for Windows).
param(
    [string]$IpAddress = ''
)
$ErrorActionPreference = 'Stop'

$openssl = $null
$cmd = Get-Command openssl -ErrorAction SilentlyContinue
if ($cmd) { $openssl = $cmd.Source }
elseif (Test-Path 'C:\Program Files\Git\usr\bin\openssl.exe') { $openssl = 'C:\Program Files\Git\usr\bin\openssl.exe' }
if (-not $openssl) {
    Write-Host "ERROR: OpenSSL not found. Install Git for Windows (includes OpenSSL) or add OpenSSL to PATH." -ForegroundColor Red
    exit 1
}

if (-not $IpAddress) {
    $cfg = Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -ne $null -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1
    if (-not $cfg) { Write-Host "ERROR: Could not detect LAN IP. Pass -IpAddress 192.168.1.50 explicitly." -ForegroundColor Red; exit 1 }
    $IpAddress = ($cfg.IPv4Address | Select-Object -First 1).IPAddress
}

$dir = Join-Path $PSScriptRoot 'certs'
New-Item -ItemType Directory -Force -Path $dir | Out-Null

$san = @"
subjectAltName=IP:$IpAddress,IP:127.0.0.1,DNS:localhost
basicConstraints=CA:FALSE
keyUsage=digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
"@
Set-Content -Path (Join-Path $dir 'san.cnf') -Value $san -Encoding ASCII

Write-Host "IP: $IpAddress"
& $openssl req -x509 -newkey rsa:2048 -keyout (Join-Path $dir 'ca.key') -out (Join-Path $dir 'ca.crt') -days 3650 -nodes -subj '/CN=YM Remote CA' -addext 'basicConstraints=critical,CA:TRUE' -addext 'keyUsage=critical,keyCertSign,cRLSign'
& $openssl req -newkey rsa:2048 -keyout (Join-Path $dir 'server.key') -out (Join-Path $dir 'server.csr') -nodes -subj "/CN=$IpAddress"
& $openssl x509 -req -in (Join-Path $dir 'server.csr') -CA (Join-Path $dir 'ca.crt') -CAkey (Join-Path $dir 'ca.key') -CAcreateserial -out (Join-Path $dir 'server.crt') -days 825 -sha256 -extfile (Join-Path $dir 'san.cnf')
& $openssl verify -CAfile (Join-Path $dir 'ca.crt') (Join-Path $dir 'server.crt')

Write-Host ""
Write-Host "Done. Restart the server (start.bat / stop.bat + start-hidden.vbs), then:"
Write-Host "  1) Download CA on the phone: http://${IpAddress}:8765/ca.crt"
Write-Host "  2) Install it as a CA certificate in Android settings"
Write-Host "  3) Open https://${IpAddress}:8766 and choose Install app in Chrome menu"
