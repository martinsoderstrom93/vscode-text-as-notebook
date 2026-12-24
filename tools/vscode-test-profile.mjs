import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Launch arguments for a VS Code with a fresh profile and no more than the tests
 * need, shared by both integration configs.
 */
export function testLaunchArgs() {
  // VS Code creates a Unix-domain socket inside its user-data directory. A
  // checkout path can exceed macOS's 103-character socket limit, so keep this
  // per-run test profile short and outside the repository.
  const userDataDir = join(tmpdir(), `tan-vscode-test-${process.pid}`);
  mkdirSync(join(userDataDir, "User"), { recursive: true });
  // The AI features run in a helper process that VS Code waits for when it closes.
  // On CI, VS Code sometimes hung there after all tests had passed.
  writeFileSync(join(userDataDir, "User", "settings.json"), JSON.stringify({ "chat.disableAIFeatures": true }));
  return [
    `--user-data-dir=${userDataDir}`,
    // The trust modal would otherwise block a headless run.
    "--disable-workspace-trust",
    // Stabilizes the headed Electron launch under xvfb/CI.
    "--disable-gpu",
    // Git makes VS Code scan the whole repository again shortly after startup. A
    // folder that a test creates during the scan is never watched for changes.
    "--disable-extension=vscode.git",
  ];
}
