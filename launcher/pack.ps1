# 打一个给别人用的压缩包：解压、双击就能用，自带 Node。放在 dist\，不会上传到任何地方。
param([string]$Node = (Get-Command node).Source)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$name = 'AI ' + [char]0x603B + [char]0x7BA1   # AI 总管
$version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
$major = [int]((& $Node -p 'process.versions.node.split(String.fromCharCode(46))[0]'))
if ($major -lt 24) { throw "Node 要 24 或更新，现在是 $major" }
& (Join-Path $PSScriptRoot 'build.ps1') -NoShortcut | Out-Null
$dist = Join-Path $root 'dist'; $dir = Join-Path $dist $name
if (Test-Path $dir) { Remove-Item $dir -Recurse -Force }
New-Item -ItemType Directory -Force (Join-Path $dir 'launcher'), (Join-Path $dir 'runtime') | Out-Null
foreach ($x in 'server', 'web', 'package.json', 'README.md', 'LICENSE', "$name.exe") { Copy-Item (Join-Path $root $x) $dir -Recurse }
Copy-Item (Join-Path $PSScriptRoot 'webview2') (Join-Path $dir 'launcher') -Recurse
Copy-Item $Node (Join-Path $dir 'runtime\node.exe')
$zip = Join-Path $dist "ai-hub-$version-win-x64.zip"
if (Test-Path $zip) { Remove-Item $zip }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($dir, $zip, 'Optimal', $true)
$hash = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
"$hash  $(Split-Path $zip -Leaf)" | Out-File "$zip.sha256" -Encoding ascii
'{0}  {1:n1} MB' -f $zip, ((Get-Item $zip).Length / 1MB)
