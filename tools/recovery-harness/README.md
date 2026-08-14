# Crash-recovery test harness

A **test harness** is a small program that checks a complete workflow. This one proves that VS
Code's **hot exit** feature — saving unsaved work for later recovery — covers `pynb:` notebooks,
including after a hard crash.

**Why it exists:** the F5 Extension Development Host cannot save hot-exit backups, because VS Code
does not give development windows a backup location. A manual F5 crash-recovery test therefore
cannot pass. This harness tests a real install in an isolated profile. A small temporary extension
(`driver/`) opens a notebook, adds an unsaved **canary** cell (a known test edit), and reports what
survives a relaunch.

## What it checks

1. **Clean close:** make a `pynb:` notebook dirty, close the window, relaunch, and confirm the
   canary cell returns in a dirty tab.
2. **Hard crash:** make a notebook dirty, stop every VS Code process in the test profile with
   `kill -9`, relaunch, and confirm the canary returns. Saving must write clean percent text to the
   `.py` file and remove the backup.

## Running it

You need a display (real VS Code windows open briefly, for about two minutes), `code` on `PATH`,
ms-toolsai.jupyter installed in `~/.vscode/extensions`, and a built `dist/extension.js`
(`npm run build`). No kernel is needed because the harness does not run code.

```sh
tools/recovery-harness/run-harness.sh
```

The script prints `PASS` or `FAIL` for each check and exits non-zero on failure. All state lives in
a new temporary directory, printed at startup, so your normal VS Code profile is untouched. Raw
driver output is saved as JSON lines in `<tmp>/out/driver.log`.

First verified: VS Code 1.127.0 / Linux / ms-toolsai.jupyter 2025.9.1 (2026-07-04).
