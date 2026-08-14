import { defineConfig } from "@vscode/test-cli";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Keep the per-run test profile short and outside the repository. VS Code
// creates a Unix-domain socket in this directory, and a long checkout path
// exceeds macOS's 103-character socket limit.
const testUserDataDir = join(tmpdir(), `tan-vscode-test-${process.pid}`);

// The opt-in KERNEL-BACKED integration arm. Separate from
// .vscode-test.mjs (the fast, kernel-free gate) so a live kernel is never on the
// default path. It runs only integration/kernel/**, whose tests drive a genuine
// ipykernel via a test-owned NotebookController (see integration/kernel/) to
// produce real stream/display_data/error outputs and exercise the
// save-with-outputs path against them.
//
// Requires a Python with `ipykernel` + `jupyter_client` and a `python3`
// kernelspec (see integration/kernel/README.md). The kernel start + cell
// execution are genuinely async, so timeouts are generous.
export default defineConfig({
  files: "out/integration/kernel/**/*.test.js",
  version: "stable",
  installExtensions: ["ms-toolsai.jupyter"],
  workspaceFolder: "./integration/.workspace",
  launchArgs: [
    `--user-data-dir=${testUserDataDir}`,
    "--disable-workspace-trust",
    "--disable-gpu",
  ],
  mocha: {
    ui: "bdd",
    // Kernel start + execution can take several seconds cold; keep headroom.
    timeout: 180000,
    color: true,
  },
});
