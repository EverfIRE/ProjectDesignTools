#!/bin/sh
set -eu

LINKWEAVE_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$LINKWEAVE_DIR"

if ! command -v node >/dev/null 2>&1; then
  printf '%s\n' '未找到 Node.js。请先安装 Node.js 22 或更新版本：https://nodejs.org/' >&2
  exit 1
fi
if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)'; then
  printf '%s\n' '需要 Node.js 22 或更新版本；当前版本：' >&2
  node --version >&2
  exit 1
fi
if [ ! -f node_modules/ws/package.json ] || [ ! -f public/vendor/mermaid/mermaid.esm.min.mjs ] || [ ! -f public/vendor/markdown/marked.esm.js ]; then
  printf '%s\n' '发行包的离线依赖不完整。请重新完整解压 ZIP 后启动。' '源码开发者可先执行 npm ci，再执行 npm run vendor。' >&2
  exit 1
fi
if [ ! -f server/index.js ]; then
  printf '%s\n' '缺少 server/index.js；请完整解压 LuojianWorkspace 文件夹。' >&2
  exit 1
fi

PORT=${PORT:-3210}
HOST=${HOST:-0.0.0.0}
export PORT HOST
printf '\n%s\n' '络简 · 局域网项目工作空间'
exec node server/index.js "$@"
