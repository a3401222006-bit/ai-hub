#!/usr/bin/env bash
set -euo pipefail
die() { echo "$*" >&2; exit 1; }
(( $# == 1 || $# == 2 )) || die '用法：bash pack.sh <node 路径> [架构]'
node=$(readlink -f -- "$1")
lic=$(dirname "$node")/../LICENSE
[[ -s $lic ]] || die "找不到 Node 许可证：$lic"
"$node" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)' || die '请用 Node.js 24 或更新版。'
case ${2:-$(uname -m)} in
  x86_64|x64) arch=x64 ;;
  aarch64|arm64) arch=arm64 ;;
  *) die '请指定 x64 或 arm64。' ;;
esac
cd "$(dirname "$(readlink -f "$0")")/../.."
version=$("$node" -p 'require("./package.json").version')
file=ai-hub-$version-linux-$arch.tar.gz
mkdir -p dist
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
dir=$tmp/ai-hub
mkdir -p "$dir/runtime"
cp -R server web package.json README.md ADDING-AI.md SPEC.md docs LICENSE "$dir/"
install -m755 launcher/linux/ai-hub "$dir/ai-hub"
install -m755 "$node" "$dir/runtime/node"
cp "$lic" "$dir/runtime/LICENSE-node.txt"
tar --owner=0 --group=0 --sort=name -czf "dist/$file" -C "$tmp" ai-hub
(cd dist && sha256sum "$file" >"$file.sha256")
echo "打好了：dist/$file"
