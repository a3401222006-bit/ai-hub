#!/usr/bin/env bash
# 「更新到最新」：拉代码、重新编译、换好后由窗口自己重开。退出码 3 = 已经是最新
set -euo pipefail
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
cd "$(dirname "$0")/../.."
before=$(git rev-parse HEAD)
git pull --ff-only
[[ $before != "$(git rev-parse HEAD)" ]] || exit 3
bash launcher/mac/build.sh
