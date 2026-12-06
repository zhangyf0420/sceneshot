#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

NODE_BIN=node
[ -x "./runtime/node" ] && NODE_BIN="./runtime/node"

if ! "$NODE_BIN" -v >/dev/null 2>&1; then
  echo "需要 Node.js 18+（轻量版），或使用自带 runtime 的免安装版"
  exit 1
fi

if [ ! -f .env ] && [ -f .env.example ]; then
  cp .env.example .env
  echo "已生成 .env，请填入 API Key 后重新运行"
  exit 0
fi

echo "启动中：http://127.0.0.1:3000"
( sleep 2; xdg-open http://127.0.0.1:3000 >/dev/null 2>&1 || open http://127.0.0.1:3000 >/dev/null 2>&1 ) &
exec "$NODE_BIN" server.mjs
