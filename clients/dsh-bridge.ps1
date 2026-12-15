<#
.SYNOPSIS
    Print the current DSH Web URL (with token), or its session cookie.
.DESCRIPTION
    The plugin (`dsh-get-token-url`) answers this route with a freshly minted
    URL. The cookie is NOT handed out by the plugin — it is minted by DSH when
    that URL is visited, so `-Mode cookie` visits it and reads the Set-Cookie
    header off the 303 response WITHOUT following the redirect: the redirect
    target needs the cookie that was just issued, so following it answers 401.
.PARAMETER Mode
    "url" (default) prints the token-bearing URL; "cookie" prints the
    dsh-auth cookie value (without the attributes).
.ENVIRONMENT
    DSH_HOME  DSH home directory (default: ~\.dsh)
    DSH_PORT  port the DSH web server listens on (default: 3080)
.EXAMPLE
    .\dsh-bridge.ps1
    .\dsh-bridge.ps1 -Mode cookie
#>
param(
    [ValidateSet('url', 'cookie')]
    [string] $Mode = 'url'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$home_ = if ($env:DSH_HOME) { $env:DSH_HOME }
         else { Join-Path $HOME '.dsh' }
$port = if ($env:DSH_PORT) { $env:DSH_PORT } else { '3080' }

$secretPath = Join-Path $home_ 'local-bridge.secret'
if (-not (Test-Path -LiteralPath $secretPath -PathType Leaf)) {
    Write-Error "dsh-bridge: no secret at $secretPath — is the plugin installed?"
    exit 1
}
$secret = (Get-Content -LiteralPath $secretPath -Raw).Trim()

$reply = Invoke-RestMethod -Uri "http://127.0.0.1:$port/local-bridge/auth" `
    -Headers @{ 'X-DSH-Bridge-Secret' = $secret } -TimeoutSec 5
$url = $reply.url
if (-not $url) {
    Write-Error 'dsh-bridge: the bridge returned no URL'
    exit 1
}

if ($Mode -eq 'url') {
    Write-Output $url
    return
}

# MaximumRedirection 0 keeps the 303 in hand: the redirect target needs the
# cookie this very response is issuing, so following it would answer 401.
$response = Invoke-WebRequest -Uri $url -MaximumRedirection 0 -UseBasicParsing -ErrorAction SilentlyContinue
foreach ($value in @($response.Headers['Set-Cookie'])) {
    if ($value -match '^(dsh-auth-[^;]*)') {
        Write-Output $Matches[1]
        return
    }
}
Write-Error 'dsh-bridge: no cookie was issued'
exit 1
