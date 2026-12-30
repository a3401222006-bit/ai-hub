param([string]$Out = (Join-Path $PSScriptRoot 'pty.exe'))
$ErrorActionPreference = 'Stop'
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /optimize+ /platform:x64 /langversion:5 /codepage:65001 /target:exe "/out:$Out" (Join-Path $PSScriptRoot 'pty.cs')
if ($LASTEXITCODE) { throw 'csc failed' }
Write-Output $Out
