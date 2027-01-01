param([switch]$NoShortcut)
# 编译「AI 总管.exe」并在桌面放快捷方式。只用 Windows 自带的编译器。
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
Add-Type -AssemblyName System.Drawing
# 画图标（和 web/icon.svg 同一个图案），存成内嵌 PNG 的 ico
$b = New-Object Drawing.Bitmap 256, 256
$g = [Drawing.Graphics]::FromImage($b); $g.SmoothingMode = 'AntiAlias'
$c = { param($h) New-Object Drawing.SolidBrush ([Drawing.ColorTranslator]::FromHtml($h)) }
$p = New-Object Drawing.Drawing2D.GraphicsPath
foreach ($a in @(0, 0, 180), @(144, 0, 270), @(144, 144, 0), @(0, 144, 90)) { $p.AddArc($a[0], $a[1], 111, 111, $a[2], 90) }
$p.CloseFigure(); $g.FillPath((& $c '#262624'), $p)
# Speech bubble with one bar per AI. Keep this line ASCII: PowerShell 5 may swallow the next line otherwise.
$p = New-Object Drawing.Drawing2D.GraphicsPath
$p.AddArc(40, 44, 68, 68, 180, 90); $p.AddArc(148, 44, 68, 68, 270, 90); $p.AddArc(148, 116, 68, 68, 0, 90)
$p.AddLine(124, 184, 86, 218); $p.AddBezier(86, 218, 81, 222, 78, 220, 78, 213); $p.AddLine(78, 213, 78, 184)
$p.AddArc(40, 116, 68, 68, 90, 90); $p.CloseFigure(); $g.FillPath((& $c '#ecebe6'), $p)
$x = 66
foreach ($bar in @('#e08b6b', 48), @('#4db892', 84), @('#4a86ff', 66), @('#d98ae6', 36)) {
  $h = $bar[1]; $y = 114 - $h / 2; $p = New-Object Drawing.Drawing2D.GraphicsPath
  $p.AddArc($x, $y, 19, 19, 180, 180); $p.AddArc($x, $y + $h - 19, 19, 19, 0, 180); $p.CloseFigure(); $g.FillPath((& $c $bar[0]), $p); $x += 35
}
# 16 到 256 各存一张，任务栏和托盘里才不糊
$sizes = 16, 20, 24, 32, 48, 64, 256; $pngs = @()
foreach ($n in $sizes) {
  $t = New-Object Drawing.Bitmap $n, $n; $q = [Drawing.Graphics]::FromImage($t)
  $q.InterpolationMode = 'HighQualityBicubic'; $q.PixelOffsetMode = 'HighQuality'; $q.DrawImage($b, 0, 0, $n, $n); $q.Dispose()
  $m = New-Object IO.MemoryStream; $t.Save($m, [Drawing.Imaging.ImageFormat]::Png); $pngs += , $m.ToArray()
}
$ico = Join-Path $PSScriptRoot 'app.ico'
$w = New-Object IO.BinaryWriter ([IO.File]::Create($ico))
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$sizes.Count); $at = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $z = [byte]($sizes[$i] % 256); $w.Write($z); $w.Write($z); $w.Write([byte]0); $w.Write([byte]0); $w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$pngs[$i].Length); $w.Write([uint32]$at); $at += $pngs[$i].Length
}
foreach ($p1 in $pngs) { $w.Write($p1) }; $w.Close()

$name = 'AI ' + [char]0x603B + [char]0x7BA1   # AI 总管
$exe = Join-Path $root "$name.exe"
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /codepage:65001 /target:winexe /platform:x64 /optimize+ "/win32icon:$ico" "/win32manifest:$PSScriptRoot\app.manifest" "/resource:$ico,app.ico" "/resource:$PSScriptRoot\page.js,page.js" /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll "/r:$PSScriptRoot\webview2\Microsoft.Web.WebView2.Core.dll" "/r:$PSScriptRoot\webview2\Microsoft.Web.WebView2.WinForms.dll" "/out:$exe" (Join-Path $PSScriptRoot 'launcher.cs') (Join-Path $PSScriptRoot 'update.cs') (Join-Path $PSScriptRoot 'lang.cs')
if ($LASTEXITCODE) { throw 'csc failed' }
& (Join-Path $PSScriptRoot 'drops.ps1') | Out-Null
& (Join-Path $PSScriptRoot 'pty.ps1') | Out-Null
if ($NoShortcut) { Write-Output $exe; return }
$s = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) "$name.lnk"))
$s.TargetPath = $exe; $s.WorkingDirectory = $root; $s.IconLocation = "$exe,0"; $s.Save()
Write-Output $exe
