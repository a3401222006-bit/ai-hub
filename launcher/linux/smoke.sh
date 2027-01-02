#!/usr/bin/env bash
set -euo pipefail
archive=$(readlink -f -- "${1:?请给出压缩包路径}")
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
[[ $page == *'GluB'* ]]
curl --noproxy '*' -fsS "$url/api/inbox" >/dev/null
mkdir -p "$(dirname "$link")"
ln -s "$tmp/搬走了/ai-hub" "$link"
./ai-hub install
[[ -f $menu && -L $link ]]
cmp web/icon.svg "$icon"
sed -i 's/^Name=.*/Name=AI 总管/' "$menu" # 改名前装的
./ai-hub start
grep -Fxq 'Name=GluB' "$menu"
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
kill "$other"; wait "$other" 2>/dev/null || true; other=
# 换新版：下好的那份放进 .update/stage，下次启动就换上；新版起不来就全部退回，聊天记录也退回
up=$PWD/.update data=$HOME/.ai-hub
ver() { "$node" -p 'JSON.parse(require("fs").readFileSync(process.argv[1]+"/package.json")).version' "$1"; }
sql() { "$node" --no-warnings -e 'const d=new (require("node:sqlite").DatabaseSync)(process.argv[1]);const s=process.argv[2];if(/^select/i.test(s))console.log(d.prepare(s).all().map(r=>r.x).join());else d.exec(s);d.close()' "$data/hub.db" "$1"; }
stage() {
  rm -rf "$up/stage"; mkdir -p "$up/stage"
  tar -xzf "$archive" -C "$up/stage" --strip-components=1
  sed -i "s/\"version\": \"[^\"]*\"/\"version\": \"$1\"/" "$up/stage/package.json"
  echo x >"$up/stage/新版才有.txt"
  echo "{\"version\":\"$1\",\"at\":1}" >"$up/ready.json"
}
was=$(ver .)
sql 'CREATE TABLE note(x); INSERT INTO note VALUES(1)'
stage 90.0.0
sed -i '1i if(1){const {DatabaseSync}=await import("node:sqlite");const d=new DatabaseSync(process.env.AI_HUB_HOME+"/hub.db");d.exec("INSERT INTO note VALUES(2)");process.exit(1)}' "$up/stage/server/main.mjs"
./ai-hub start
./ai-hub status
[[ $(ver .) == "$was" && ! -e 新版才有.txt && ! -e $up/stage && ! -e $up/old && ! -e $up/swap.json ]]
grep -Fq 90.0.0 "$up/state.json"
[[ $(sql 'SELECT x FROM note') == 1 ]]
./ai-hub stop
# 换到一半断了：旧的搬走一样、新的还没放回来
stage 90.0.1
mkdir -p "$up/old"; mv server "$up/old/server"
printf 'server\nweb\nai-hub\n新版才有.txt\n' >"$up/items"; echo 新版才有.txt >"$up/fresh"; echo swap >"$up/swap.json"
./ai-hub start
[[ $(ver .) == "$was" && -d server && ! -e $up/swap.json ]]
# 换成了、后台也起来过，只差收尾时断电：不能拿备份盖掉后来的聊天
sql 'CREATE TABLE IF NOT EXISTS note(x); INSERT INTO note VALUES(3)'
./ai-hub stop
mkdir -p "$up/old"; echo verify >"$up/swap.json"; echo 1 >"$up/ok"
./ai-hub start
[[ $(sql 'SELECT x FROM note') == 1,3 && ! -e $up/swap.json && ! -e $up/ok ]]
./ai-hub stop
# 退回到一半又断：后台自己不肯起，从入口打开才接着退；自带的 node 和 package.json 都搬走了也行
stage 90.0.3
mkdir -p "$up/old"; mv package.json runtime "$up/old/"
printf 'package.json\nruntime\nai-hub\n' >"$up/items"; : >"$up/fresh"; echo back >"$up/swap.json"
if "$up/old/runtime/node" --no-warnings server/main.mjs; then exit 1; fi
PATH=/usr/bin:/bin ./ai-hub start
[[ $(ver .) == "$was" && ! -e $up/swap.json && $(sql 'SELECT x FROM note') == 1 ]]
# 好的新版：后台在跑时不动它，update 才换
stage 90.0.2
./ai-hub start
[[ $(ver .) == "$was" ]]
./ai-hub update
./ai-hub status
[[ $(ver .) == 90.0.2 && -e 新版才有.txt && ! -e $up/stage && ! -e $up/old && ! -e $up/swap.json ]]
[[ $(curl --noproxy '*' -fsS "$url/api/update") == *'"version":"90.0.2"'* ]]
[[ $(sql 'SELECT x FROM note') == 1 ]]
if ./ai-hub update; then exit 1; fi
./ai-hub uninstall
[[ ! -e $menu && ! -e $icon && ! -L $link && -d $HOME/.ai-hub ]]
echo '冒烟测试通过'
