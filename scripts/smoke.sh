#!/bin/bash
# Offline VS Code end-to-end test. Never fall back to a visible window.
set -euo pipefail
unset ELECTRON_RUN_AS_NODE
cd "$(dirname "$0")/.."
app="/Applications/Visual Studio Code.app"
if ! LC_ALL=C grep -qF '"hidden-window"' "$app/Contents/Resources/app/out/mainImpl.js" 2>/dev/null || [[ "$(uname -s)" != Darwin ]]; then
  echo 'Cannot verify VS Code hidden-window support. No editor was started.' >&2
  exit 1
fi
work=$(mktemp -d "/tmp/pinpoint-host.XXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/user/User" "$work/extensions" "$work/source" "$work/second"
cat > "$work/test.code-workspace" <<'EOF'
{"folders":[{"path":"source"},{"path":"second","name":"Library"}],"settings":{
  "luaPinpoint.projectSemanticsEnabled":true,
  "luaPinpoint.projectSemantics":[{"profile":"dataModel","mode":"references","line":["function "],"prompt":"Match the owning module."}]
}}
EOF
cat > "$work/user/User/settings.json" <<'EOF'
{"git.enabled":false,"workbench.startupEditor":"none","telemetry.telemetryLevel":"off","extensions.autoUpdate":false,"update.mode":"none","chat.disableAIFeatures":true,
 "luaPinpoint.sourceRoots":{"second":["src"]},"luaPinpoint.exclude":["fake"],"luaPinpoint.provider":"magpie","luaPinpoint.magpieModel":"test-model"}
EOF
cp test/fixtures/* "$work/source/"
cp test/fixtures/House.cs "$work/second/Duplicate.cs"
mkdir -p "$work/second/src/fake"
printf '%s\n' 'local remote = require("Library")' 'remote:checksum()' > "$work/source/Import.lua"
printf '%s\n' 'local Library = {}' '-- Verify payload' 'function Library:checksum() end' 'return Library' > "$work/second/src/Library.lua"
cp "$work/second/src/Library.lua" "$work/second/src/fake/Library.lua"
cp "$work/second/src/Library.lua" "$work/second/Library.lua"
for stage in first second; do
  # The temporary profile contains only our fixed fixture workspace. No user settings are changed.
  # Launch Services keeps the new instance in the background. VS Code's
  # hidden-window flag only works together with extensionTestsPath.
  /usr/bin/open -n -g -j -W -a "$app" --env "PINPOINT_STAGE=$stage" \
    --stdout "$work/$stage.log" --stderr "$work/$stage.err" --args --hidden-window --use-inmemory-secretstorage \
    --user-data-dir="$work/user" --extensions-dir="$work/extensions" \
    --disable-extensions --disable-workspace-trust --skip-welcome --skip-release-notes --disable-updates \
    --extensionDevelopmentPath="${PINPOINT_EXTENSION:-$PWD}" --extensionTestsPath="$PWD/test/smoke-vscode.cjs" "$work/test.code-workspace"
  # open reports launch success, not the exit status of the test process.
  if ! grep -h "^PASS $stage .* unfocused$" "$work/$stage.log" "$work/$stage.err"; then
    tail -100 "$work/$stage.log" "$work/$stage.err" >&2
    exit 1
  fi
done
