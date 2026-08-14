import { defineConfig } from "@vscode/test-cli";
import { tmpdir } from "node:os";
import { join } from "node:path";

// VS Code creates a Unix-domain socket inside its user-data directory. A
// checkout path can exceed macOS's 103-character socket limit, so keep this
// per-run test profile short and outside the repository.
const testUserDataDir = join(tmpdir(), `tan-vscode-test-${process.pid}`);

// @vscode/test-cli downloads a real VS Code, launches it with this repo as the
// extension under development, runs the compiled mocha suite inside the
// extension host, and tears down. The extension declares a *hard*
// `extensionDependencies` on ms-toolsai.jupyter, so the host must install it or
// our extension won't activate — `installExtensions` does that before the run.
export default defineConfig({
  // Single-level glob: the fast, deterministic suite lives directly under
  // integration/. The opt-in kernel-backed arm lives in the
  // integration/kernel/ subdir and is run separately by .vscode-test.kernel.mjs,
  // so this glob deliberately excludes it — the fast suite stays kernel-free.
  files: "out/integration/*.test.js",
  version: "stable",
  installExtensions: ["ms-toolsai.jupyter"],
  // Open a real workspace folder so createFileSystemWatcher delivers events
  // reliably — tests write their scratch files under it (see helpers.makeTmpDir).
  workspaceFolder: "./integration/.workspace",
  // --disable-workspace-trust: the trust modal would otherwise block a headless
  // run. --disable-gpu: stabilizes the headed Electron launch under xvfb/CI.
  launchArgs: [
    `--user-data-dir=${testUserDataDir}`,
    "--disable-workspace-trust",
    "--disable-gpu",
  ],
  mocha: {
    ui: "bdd",
    timeout: 120000,
    color: true,
  },
});
