#!/usr/bin/env bash
# 在 Mac 上编译「GluB.app」，放进「应用程序」。加 --dock 顺便固定到 Dock。只要苹果的命令行工具和 Node 24+。
set -euo pipefail
cd "$(dirname "$0")"; here=$PWD; root=$(cd ../.. && pwd -P)
command -v swiftc >/dev/null && xcode-select -p >/dev/null || { echo '先装苹果的命令行工具：xcode-select --install'; exit 1; }
node=$(command -v node || true); for n in /opt/homebrew/bin/node /usr/local/bin/node; do [[ -n $node || ! -x $n ]] || node=$n; done
[[ -n $node ]] && "$node" -e 'process.exit(process.versions.node.split(".")[0]>=24?0:1)' || { echo '要装 Node.js 24 或更新的版本。'; exit 1; }
dest=${AI_HUB_APPS:-/Applications}; [[ -w $dest ]] || { dest=$HOME/Applications; mkdir -p "$dest"; }
final="$dest/GluB.app"
mine() { [[ $(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$1/Contents/Info.plist" 2>/dev/null) == io.github.a3401222006-bit.ai-hub ]]; }
[[ ! -e $final ]] || mine "$final" || { echo "已有另一个叫 GluB 的应用，没覆盖：$final"; exit 1; }
tmp=$(mktemp -d); trap 'rm -rf -- "$tmp"' EXIT
cc -O2 -Wall -o "$tmp/pty" pty.c # 右侧栏的终端
mv -f "$tmp/pty" "$root/launcher/pty"
app="$tmp/GluB.app"; mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$tmp/app.iconset"
swiftc -O -swift-version 5 -o "$app/Contents/MacOS/ai-hub" app.swift
# 图标：和 web/icon.svg 同一个图案，按苹果的习惯四周留边
cat > "$tmp/icon.swift" <<'S'
import Cocoa
let a = CommandLine.arguments, svg = NSImage(contentsOfFile: a[1])!
for n in [16, 32, 64, 128, 256, 512, 1024] {
  let r = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: n, pixelsHigh: n, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: r); let s = CGFloat(n), m = s * 100 / 1024
  svg.draw(in: NSRect(x: m, y: m, width: s - 2 * m, height: s - 2 * m))
  let d = r.representation(using: .png, properties: [:])!
  if n < 1024 { try! d.write(to: URL(fileURLWithPath: a[2] + "/icon_\(n)x\(n).png")) }
  if n > 16 { try! d.write(to: URL(fileURLWithPath: a[2] + "/icon_\(n / 2)x\(n / 2)@2x.png")) }
}
S
swiftc -o "$tmp/icon" "$tmp/icon.swift" && "$tmp/icon" "$root/web/icon.svg" "$tmp/app.iconset"
rm -f "$tmp/app.iconset"/icon_64x64*; iconutil -c icns -o "$app/Contents/Resources/app.icns" "$tmp/app.iconset"
version=$("$node" -p 'require(process.argv[1]).version' "$root/package.json")
plist="$app/Contents/Info.plist"
set_() { /usr/libexec/PlistBuddy -c "Add :$1 $2 $3" "$plist" >/dev/null; }
set_ CFBundleIdentifier string io.github.a3401222006-bit.ai-hub; set_ CFBundleName string 'GluB'; set_ CFBundleExecutable string ai-hub
set_ CFBundlePackageType string APPL; set_ CFBundleIconFile string app; set_ CFBundleShortVersionString string "$version"; set_ CFBundleVersion string "$version"
set_ LSMinimumSystemVersion string 13.0; set_ NSHighResolutionCapable bool true
set_ NSAppTransportSecurity dict ''; set_ NSAppTransportSecurity:NSAllowsLocalNetworking bool true
plutil -insert HubRoot -string "$root" "$plist"; plutil -insert HubNode -string "$node" "$plist"
plutil -insert HubCommit -string "$(git -C "$root" rev-parse HEAD 2>/dev/null || true)" "$plist"
codesign --force --sign - "$app" 2>/dev/null
next="$dest/.ai-hub-new.app"; rm -rf -- "$next"; ditto "$app" "$next" # 先整份放好再换，磁盘满了也不会两头空
[[ ! -e $final ]] || mv "$final" "$tmp/old.app" # 正开着也能换，下次打开才是新的
mv "$next" "$final" || { [[ ! -e $tmp/old.app ]] || mv "$tmp/old.app" "$final"; echo '没换成，原来的还在。'; exit 1; }
was="$dest/AI 总管.app" # 0.5 以前的名字；是同一个软件才收走
if [[ -d $was && ! -L $was ]] && mine "$was"; then
  mv "$was" "$tmp/was.app"
  # 旧软件里点的更新，编完它会去打开旧名字：留个指路的，新软件打开后自己删掉
  [[ -z ${AI_HUB_APPS:-} ]] || ln -s GluB.app "$was"
fi
echo "装好了：$final"
if [[ ${1:-} == --dock ]] && ! defaults read com.apple.dock persistent-apps | grep -q 'io.github.a3401222006-bit.ai-hub'; then
  url=$("$node" -p 'require("url").pathToFileURL(process.argv[1]).href+"/"' "$final")
  defaults write com.apple.dock persistent-apps -array-add "<dict><key>tile-data</key><dict><key>bundle-identifier</key><string>io.github.a3401222006-bit.ai-hub</string><key>file-data</key><dict><key>_CFURLString</key><string>$url</string><key>_CFURLStringType</key><integer>15</integer></dict></dict><key>tile-type</key><string>file-tile</string></dict>"
  killall Dock; echo '固定到 Dock 了。'
fi
