#!/usr/bin/env bash
# Gera dist/maestro-<versão>.zip com o que o Claude Code precisa para carregar o mod.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=$(python3 -c "import json;print(json.load(open('.claude-plugin/plugin.json'))['version'])")
OUT="dist/maestro-${VERSION}.zip"
mkdir -p dist
rm -f "$OUT"
# Fora do zip: o que só serve ao desenvolvimento do repositório.
zip -qr "$OUT" .claude-plugin hooks types tests README.md CHANGELOG.md \
  -x ".claude-plugin/types/*" "*/.DS_Store"
echo "$OUT"
