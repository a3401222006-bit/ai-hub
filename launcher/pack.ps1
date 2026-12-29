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
foreach ($x in 'server', 'web', 'package.json', 'README.md', 'docs', 'LICENSE', 'ADDING-AI.md', 'SPEC.md', "$name.exe") { Copy-Item (Join-Path $root $x) $dir -Recurse }
Copy-Item (Join-Path $PSScriptRoot 'webview2') (Join-Path $dir 'launcher') -Recurse
Copy-Item (Join-Path $PSScriptRoot 'drops.exe') (Join-Path $dir 'launcher')
Copy-Item (Join-Path $PSScriptRoot 'pty.exe') (Join-Path $dir 'launcher')
Copy-Item $Node (Join-Path $dir 'runtime\node.exe')
# Node 自己的许可证要跟着走；装在哪都可能没带，就从同版本的源码里取
$lic = Join-Path $dir 'runtime\LICENSE-node.txt'
$near = Join-Path (Split-Path $Node) 'LICENSE'
if (Test-Path $near) { Copy-Item $near $lic }
else {
  [Net.ServicePointManager]::SecurityProtocol = 'Tls12'
  Invoke-WebRequest "https://raw.githubusercontent.com/nodejs/node/$(& $Node -v)/LICENSE" -OutFile $lic -UseBasicParsing
}
if ((Get-Item $lic).Length -lt 10KB) { throw 'Node 的许可证没拿到' }
$zip = Join-Path $dist "ai-hub-$version-win-x64.zip"
if (Test-Path $zip) { Remove-Item $zip }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($dir, $zip, 'Optimal', $true)
$hash = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
[IO.File]::WriteAllText("$zip.sha256", "$hash  $(Split-Path $zip -Leaf)`n") # 只用 LF，不然 sha256sum -c 不认
'{0}  {1:n1} MB' -f $zip, ((Get-Item $zip).Length / 1MB)
