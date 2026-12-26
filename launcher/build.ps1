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
$pen = New-Object Drawing.Pen ([Drawing.ColorTranslator]::FromHtml('#a9a69c')), 12
$g.DrawLine($pen, 128, 74, 72, 172); $g.DrawLine($pen, 128, 74, 184, 172); $g.DrawLine($pen, 72, 172, 184, 172)
$g.FillEllipse((& $c '#e08b6b'), 94, 40, 68, 68); $g.FillEllipse((& $c '#7fc4a8'), 38, 138, 68, 68); $g.FillEllipse((& $c '#8ab4f8'), 150, 138, 68, 68)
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
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /codepage:65001 /target:winexe /platform:x64 /optimize+ "/win32icon:$ico" "/win32manifest:$PSScriptRoot\app.manifest" "/resource:$ico,app.ico" /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll "/r:$PSScriptRoot\webview2\Microsoft.Web.WebView2.Core.dll" "/r:$PSScriptRoot\webview2\Microsoft.Web.WebView2.WinForms.dll" "/out:$exe" (Join-Path $PSScriptRoot 'launcher.cs')
if ($LASTEXITCODE) { throw 'csc failed' }
if ($NoShortcut) { Write-Output $exe; return }
$s = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) "$name.lnk"))
$s.TargetPath = $exe; $s.WorkingDirectory = $root; $s.IconLocation = "$exe,0"; $s.Save()
Write-Output $exe
