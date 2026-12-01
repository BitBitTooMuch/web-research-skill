#!/usr/bin/env bash
# web-research setup: installs Playwright and Chromium once, into ~/.cache/web-research,
# so the scripts work from any folder. Run: bash ~/.claude/skills/web-research/scripts/setup.sh
set -euo pipefail
DIR="${WEB_RESEARCH_HOME:-$HOME/.cache/web-research}"
mkdir -p "$DIR"
cd "$DIR"
[ -f package.json ] || npm init -y >/dev/null
npm install --no-fund --no-audit playwright@latest
npx playwright install chromium
echo
echo "Ready. Playwright is in $DIR"
echo "Try: node $(cd "$(dirname "$0")" && pwd)/research.mjs --help"
