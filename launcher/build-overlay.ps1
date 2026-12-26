# 只编译「水滴试用.exe」，不碰 AI 总管。只用 Windows 自带的编译器。
param([string]$Out)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$exe = Join-Path $root ([string][char]0x6C34 + [char]0x6EF4 + [char]0x8BD5 + [char]0x7528 + '.exe')
if ($Out) { $exe = Join-Path $root $Out }
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /optimize+ /platform:x64 /langversion:5 /codepage:65001 /target:winexe /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll @('claude','codex','antigravity' | ForEach-Object { "/resource:$PSScriptRoot\faces\$_.txt,$_.txt" }) "/out:$exe" (Join-Path $PSScriptRoot 'overlay.cs') (Join-Path $PSScriptRoot 'card.cs') (Join-Path $PSScriptRoot 'fish.cs') (Join-Path $PSScriptRoot 'face.cs')
if ($LASTEXITCODE) { throw 'csc failed' }
Write-Output $exe
