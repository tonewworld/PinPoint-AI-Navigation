#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
python3 scripts/verify-vsix.py
dir=$(mktemp -d /tmp/pinpoint-vsix.XXXXXX)
trap 'rm -rf "$dir"' EXIT
archive=$(node -p "const m=require('./package.json'); 'dist/'+m.name+'-'+m.version+'.vsix'")
unzip -q "$archive" -d "$dir"
PINPOINT_EXTENSION="$dir/extension" bash scripts/smoke.sh
