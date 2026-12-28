#!/usr/bin/env bash
set -euo pipefail
archive=${1:?请给出压缩包路径}
tmp=$(mktemp -d)/'中文 测试 %'
base=$(dirname "$tmp")
other=
cleanup() {
  if [[ -n $other ]]; then kill "$other" 2>/dev/null || true; fi
  if [[ -f $tmp/ai-hub/ai-hub ]]; then "$tmp/ai-hub/ai-hub" stop || true; fi
  rm -rf -- "$base"
}
export HOME="$tmp/用户" AI_HUB_ALLOW_ROOT=1
export XDG_CONFIG_HOME="$HOME/.config" XDG_DATA_HOME="$HOME/.local/share"
export XDG_RUNTIME_DIR="$HOME/run" DBUS_SESSION_BUS_ADDRESS="unix:path=$HOME/run/bus"
unset AI_HUB_HOME XDG_STATE_HOME XDG_CACHE_HOME
trap cleanup EXIT
mkdir -p "$XDG_RUNTIME_DIR"
tar -xzf "$archive" -C "$tmp"
cd "$tmp/ai-hub"
node=$PWD/runtime/node
port=$("$node" -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
export AI_HUB_PORT=$port
url=http://127.0.0.1:$port
pidfile=$HOME/.ai-hub/server.pid
link=$HOME/.local/bin/ai-hub
menu=$XDG_DATA_HOME/applications/ai-hub.desktop
icon=$XDG_DATA_HOME/icons/hicolor/scalable/apps/ai-hub.svg
unit=$XDG_CONFIG_HOME/systemd/user/ai-hub.service
auto=$XDG_CONFIG_HOME/autostart/ai-hub.desktop
./ai-hub start
./ai-hub status
pid=$(cat "$pidfile")
./ai-hub start
[[ $(cat "$pidfile") == "$pid" ]]
kill -0 "$pid"
page=$(curl --noproxy '*' -fsS "$url/")
[[ $page == *'AI 总管'* ]]
curl --noproxy '*' -fsS "$url/api/inbox" >/dev/null
mkdir -p "$(dirname "$link")"
ln -s "$tmp/搬走了/ai-hub" "$link"
./ai-hub install
[[ -f $menu && -L $link ]]
cmp web/icon.svg "$icon"
if command -v desktop-file-validate >/dev/null; then desktop-file-validate "$menu"; fi
"$link" status
./ai-hub autostart on
[[ -f $unit || -f $auto ]]
./ai-hub autostart off
[[ ! -e $unit && ! -e $auto ]]
"$link" stop
code=0
./ai-hub status || code=$?
[[ $code == 3 ]]
"$node" -e 'require("http").createServer((req,res)=>res.end("other")).listen(+process.env.AI_HUB_PORT,"127.0.0.1")' &
other=$!
for i in {1..50}; do
  if curl --noproxy '*' -fs "$url/" >/dev/null; then break; fi
  sleep .1
done
if ./ai-hub start; then exit 1; fi
kill -0 "$other"
[[ $(curl --noproxy '*' -fsS "$url/") == other ]]
./ai-hub uninstall
[[ ! -e $menu && ! -e $icon && ! -L $link && -d $HOME/.ai-hub ]]
echo '冒烟测试通过'
