import { defineConfig } from "@vscode/test-cli";
import { testLaunchArgs } from "./tools/vscode-test-profile.mjs";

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
  launchArgs: testLaunchArgs(),
  mocha: {
    ui: "bdd",
    timeout: 120000,
    color: true,
  },
});
