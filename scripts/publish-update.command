#!/bin/zsh -l
set -eu
cd "$(dirname "$0")/.."
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:/Applications/ChatGPT.app/Contents/Resources"
if ! command -v node >/dev/null; then
  echo "请先安装 Node.js 22 或更高版本"
  exit 1
fi
node scripts/publish-update.mjs
open "${LUOJIAN_RELEASE_DIR:-dist}"
