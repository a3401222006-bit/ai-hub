param([switch]$NoShortcut)
# 编译「GluB.exe」并在桌面放快捷方式。只用 Windows 自带的编译器。
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$ico = Join-Path $PSScriptRoot 'app.ico'   # same picture as web/icon.svg
$name = 'GluB'; $was = 'AI ' + [char]0x603B + [char]0x7BA1   # the old name, before 0.5
$exe = Join-Path $root "$name.exe"; $old = Join-Path $root "$was.exe"
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /codepage:65001 /target:winexe /platform:x64 /optimize+ "/win32icon:$ico" "/win32manifest:$PSScriptRoot\app.manifest" "/resource:$ico,app.ico" "/resource:$PSScriptRoot\page.js,page.js" /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll "/r:$PSScriptRoot\webview2\Microsoft.Web.WebView2.Core.dll" "/r:$PSScriptRoot\webview2\Microsoft.Web.WebView2.WinForms.dll" "/out:$exe" (Join-Path $PSScriptRoot 'launcher.cs') (Join-Path $PSScriptRoot 'update.cs') (Join-Path $PSScriptRoot 'lang.cs')
if ($LASTEXITCODE) { throw 'csc failed' }
if (Test-Path $old) { try { Copy-Item $exe $old -Force } catch { Write-Warning 'The old exe is in use, not refreshed.' } } # old shortcuts still point here
& (Join-Path $PSScriptRoot 'drops.ps1') | Out-Null
& (Join-Path $PSScriptRoot 'pty.ps1') | Out-Null
if ($NoShortcut) { Write-Output $exe; return }
$shell = New-Object -ComObject WScript.Shell; $desk = [Environment]::GetFolderPath('Desktop'); $lnk = Join-Path $desk "$was.lnk"
if ((Test-Path $lnk) -and $shell.CreateShortcut($lnk).TargetPath -eq $old) { Remove-Item $lnk }
$s = $shell.CreateShortcut((Join-Path $desk "$name.lnk"))
$s.TargetPath = $exe; $s.WorkingDirectory = $root; $s.IconLocation = "$exe,0"; $s.Save()
Write-Output $exe
