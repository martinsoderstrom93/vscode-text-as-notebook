#!/bin/bash
# Crash-recovery harness — see README.md. Opens real VS Code windows (~2 min).
set -u

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
FAILURES=0

say()  { printf '%s\n' "$*"; }
pass() { say "PASS: $*"; }
fail() { say "FAIL: $*"; FAILURES=$((FAILURES + 1)); }

command -v code >/dev/null || { say "ERROR: 'code' not on PATH"; exit 1; }
[ -f "$REPO/dist/extension.js" ] || { say "ERROR: dist/extension.js missing — run 'npm run build' first"; exit 1; }
JUPYTER_DIR=$(ls -d "$HOME"/.vscode/extensions/ms-toolsai.jupyter-[0-9]* 2>/dev/null | sort | tail -1)
[ -n "$JUPYTER_DIR" ] || { say "ERROR: ms-toolsai.jupyter not found in ~/.vscode/extensions"; exit 1; }

HX=$(mktemp -d "${TMPDIR:-/tmp}/tan-recovery-XXXXXX")
say "Harness dir: $HX (VS Code windows will open briefly)"
mkdir -p "$HX/ext" "$HX/ud/User" "$HX/ws" "$HX/out"

cp -r "$JUPYTER_DIR" "$HX/ext/"
RENDERERS_DIR=$(ls -d "$HOME"/.vscode/extensions/ms-toolsai.jupyter-renderers-* 2>/dev/null | sort | tail -1)
[ -n "$RENDERERS_DIR" ] && cp -r "$RENDERERS_DIR" "$HX/ext/"
mkdir -p "$HX/ext/martinsoderstrom.vscode-text-as-notebook-0.0.1/dist"
cp "$REPO/package.json" "$HX/ext/martinsoderstrom.vscode-text-as-notebook-0.0.1/"
cp "$REPO/dist/extension.js" "$HX/ext/martinsoderstrom.vscode-text-as-notebook-0.0.1/dist/"
cp -r "$HERE/driver" "$HX/ext/local.tan-recovery-driver-0.0.1"

cat > "$HX/ud/User/settings.json" <<'EOF'
{
  "files.hotExit": "onExitAndWindowClose",
  "files.autoSave": "off",
  "security.workspace.trust.enabled": false,
  "workbench.startupEditor": "none",
  "update.mode": "none",
  "extensions.autoUpdate": false,
  "extensions.autoCheckUpdates": false,
  "telemetry.telemetryLevel": "off",
  "window.restoreWindows": "all",
  "jupyter.askForKernelRestart": false
}
EOF

TEST_PY="$HX/ws/test_percent.py"
reset_state() {
  rm -rf "$HX/ud/Backups" "$HX/ud/User/workspaceStorage"
  cat > "$TEST_PY" <<'EOF'
# %%
print("hello from the recovery test")

# %% [markdown]
# ## A markdown cell

# %%
x = 21
x * 2
EOF
}

alive() { pgrep -f "$HX/ud" >/dev/null; }

kill_instance() {
  # Sweep until every process touching the profile is gone — a partial kill
  # leaves a main process alive that throws up a modal crash dialog and blocks
  # the next launch. Then let singleton sockets/locks go stale before relaunch.
  pkill -9 -f "$HX/ud" 2>/dev/null
  for _ in $(seq 1 10); do
    sleep 1
    alive || break
    pkill -9 -f "$HX/ud" 2>/dev/null
  done
  sleep 4
}

launch() { # $1 = phase json
  printf '%s\n' "$1" > "$HX/out/phase.json"
  TAN_OUT_DIR="$HX/out" code --new-window --user-data-dir "$HX/ud" --extensions-dir "$HX/ext" \
    --disable-gpu --skip-release-notes --skip-welcome "$HX/ws" >/dev/null 2>&1 &
}

wait_exit() { # wait for the test instance to exit on its own
  for _ in $(seq 1 90); do sleep 2; alive || return 0; done
  say "TIMEOUT: killing test instance"
  kill_instance
  return 1
}

wait_log() { # $1 = pattern to appear in driver.log
  for _ in $(seq 1 60); do sleep 2; grep -q "$1" "$HX/out/driver.log" && return 0; done
  return 1
}

last_line_has() { tail -n 2 "$HX/out/driver.log" | grep -q "$1"; }
backup_blob() { find "$HX/ud/Backups" -type f -path '*/pynb/*' 2>/dev/null | head -1; }

# ---- Scenario A: clean window close (hot exit) ------------------------------
say "== Scenario A: clean-close hot exit =="
reset_state; : > "$HX/out/driver.log"
launch "{\"phase\":\"dirty\",\"scheme\":\"pynb\",\"file\":\"$TEST_PY\"}"
wait_exit || fail "A1: dirty phase did not exit cleanly"
last_line_has '"applied":true' || last_line_has 'closeWindow' || fail "A1: driver did not reach close"
[ -n "$(backup_blob)" ] && pass "A1: hot-exit backup blob written under Backups/*/pynb/" \
                        || fail "A1: no pynb backup blob after clean close"

launch "{\"phase\":\"verify\",\"scheme\":\"pynb\",\"file\":\"$TEST_PY\"}"
wait_exit || fail "A2: verify phase did not exit cleanly"
grep -q '"phase":"verify".*"canaryPresent":true' "$HX/out/driver.log" \
  && pass "A2: unsaved edit restored after clean close" \
  || fail "A2: canary not restored after clean close"

# ---- Scenario B: hard crash (kill -9) + restore + save ----------------------
say "== Scenario B: kill -9 crash, restore, save =="
reset_state; : > "$HX/out/driver.log"
launch "{\"phase\":\"dirtystay\",\"scheme\":\"pynb\",\"file\":\"$TEST_PY\"}"
if wait_log 'staying alive'; then
  sleep 6 # periodic working-copy backup
  [ -n "$(backup_blob)" ] && pass "periodic backup on disk while running (pre-crash)" \
                          || fail "no backup blob before crash"
  kill_instance
  [ -n "$(backup_blob)" ] && pass "backup survived kill -9" || fail "backup gone after kill"
else
  fail "driver never reported dirty state"; kill_instance
fi

launch "{\"phase\":\"verify\",\"scheme\":\"pynb\",\"file\":\"$TEST_PY\",\"save\":true}"
wait_exit || fail "post-crash verify did not exit cleanly"
grep -q '"phase":"verify".*"canaryPresent":true' "$HX/out/driver.log" \
  && pass "unsaved edit restored after crash" \
  || fail "canary not restored after crash"
grep -q 'RECOVERY_CANARY' "$TEST_PY" \
  && pass "save wrote recovered edit to the .py as percent text" \
  || fail ".py does not contain the recovered edit"
head -1 "$TEST_PY" | grep -q '^# %%' \
  && pass "saved file is still percent format" \
  || fail "saved file lost percent markers"
[ -z "$(backup_blob)" ] && pass "backup cleaned up after successful save" \
                        || fail "stale backup remains after save"

say ""
if [ "$FAILURES" -eq 0 ]; then
  say "ALL PASS — native crash-recovery verified. Log: $HX/out/driver.log"
else
  say "$FAILURES FAILURE(S) — inspect $HX/out/driver.log and $HX/ud/logs/"
  exit 1
fi
