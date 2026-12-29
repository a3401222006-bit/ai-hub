param([string]$Out = (Join-Path $PSScriptRoot 'drops.exe'))
# Build the desktop drops (started by the main window). Uses only the compiler shipped with Windows.
$ErrorActionPreference = 'Stop'
$faces = 'claude', 'codex', 'antigravity' | ForEach-Object { "/resource:$PSScriptRoot\faces\$_.txt,$_.txt" }
$code = 'overlay', 'card', 'fish', 'face', 'lang' | ForEach-Object { Join-Path $PSScriptRoot "$_.cs" }
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /optimize+ /platform:x64 /langversion:5 /codepage:65001 /target:winexe "/win32icon:$PSScriptRoot\app.ico" /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll $faces "/out:$Out" $code
if ($LASTEXITCODE) { throw 'csc failed' }
Write-Output $Out
