#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
case "$(uname -s)" in
  Darwin) binary='node_modules/electron/dist/Electron.app/Contents/MacOS/Electron' ;;
  Linux) binary='node_modules/electron/dist/electron' ;;
  *) echo 'Use Start-PonoTrading.ps1 on Windows.' >&2; exit 1 ;;
esac
case "${1:-}" in ''|--build-only|--smoke) ;; *) echo "Usage: $0 [--build-only|--smoke]" >&2; exit 2 ;; esac
for tool in node pnpm uv; do command -v "$tool" >/dev/null || { echo "Missing $tool. See the repository README.md" >&2; exit 1; }; done
[[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 26 ]] || { echo 'Use Node 26 or higher.' >&2; exit 1; }
[[ "$(pnpm --version)" == '12.15.0' ]] || { echo 'Use pnpm 12.15.0.' >&2; exit 1; }
export HERMES_DESKTOP_HERMES_ROOT="$PWD" HERMES_DESKTOP_PYTHON="$PWD/.venv/bin/python" HERMES_DESKTOP_CDP_PORT=off
uv sync --frozen --extra web --no-dev --python 3.14
pnpm install --ignore-scripts --frozen-lockfile --filter './apps/desktop...' --filter './apps/bootstrap-installer...'
cd apps/desktop
if [[ ! -x "$binary" ]]; then node node_modules/electron/install.js; fi
node scripts/stage-native-deps.mjs
pnpm exec vite build
node scripts/bundle-electron-main.mjs --dev
case "${1:-}" in
  --build-only) exit 0 ;;
  --smoke) exec node pono-smoke.cjs ;;
  *) exec "$binary" . ;;
esac
