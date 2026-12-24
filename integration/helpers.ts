import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";

export const PYNB_SCHEME = "pynb";

/** The `pynb:` provider URI backing a real file URI (scheme swap, same path). */
export function pynbUriFor(fileUri: vscode.Uri): vscode.Uri {
  return fileUri.with({ scheme: PYNB_SCHEME });
}

/**
 * A fresh scratch directory, unique per call, created *inside the open
 * workspace folder* so the extension's file watchers deliver change events
 * reliably (VS Code only watches paths within a workspace). Falls back to the
 * OS temp dir if somehow no workspace is open. Caller removes it via
 * {@link cleanupTmp}.
 */
export function makeTmpDir(): string {
  const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? os.tmpdir();
  return fs.mkdtempSync(path.join(root, "itest-"));
}

export function cleanupTmp(dir: string): void {
  // Windows holds file locks briefly after an editor closes, so a bare rmSync
  // races with EPERM/EBUSY (POSIX lets you unlink an open file; Windows does
  // not). maxRetries/retryDelay retries exactly those errors. Never fail a test
  // on teardown, either — a leftover temp dir is harmless.
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    // best-effort cleanup
  }
}

/**
 * Wait until a deleted folder can be created again. Windows only finishes deleting
 * it once VS Code's watcher lets go, and refuses to use the name until then.
 */
export async function folderGone(dir: string): Promise<void> {
  await waitFor(() => {
    try {
      fs.mkdirSync(dir);
      fs.rmdirSync(dir);
      return true;
    } catch {
      return false;
    }
  }, `${path.basename(dir)} to be deleted`);
}

/** Write `content` to `dir/name` and return the file + backing `pynb:` URIs. */
export function writeFile(
  dir: string,
  name: string,
  content: string,
): { fsPath: string; fileUri: vscode.Uri; pynbUri: vscode.Uri } {
  const fsPath = path.join(dir, name);
  fs.writeFileSync(fsPath, content);
  const fileUri = vscode.Uri.file(fsPath);
  return { fsPath, fileUri, pynbUri: pynbUriFor(fileUri) };
}

/** Read a file straight off disk (bypassing the provider), as UTF-8 text. */
export function readDisk(fsPath: string): string {
  return fs.readFileSync(fsPath, "utf8");
}

/** Poll `predicate` until it returns truthy, or throw after `timeoutMs`. */
export async function waitFor<T>(
  predicate: () => T | undefined | false,
  message: string,
  timeoutMs = 8000,
  intervalMs = 50,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = predicate();
    if (value) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error(`waitFor timed out after ${timeoutMs}ms: ${message}`);
    }
    await delay(intervalMs);
  }
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Wait until VS Code reports changes in a new folder. It scans the workspace in
 * the background after startup, and never watches a folder created during the scan,
 * so every attempt uses a new one.
 */
export async function watchingReady(): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const dir = makeTmpDir();
    writeFile(dir, "probe.txt", "1");
    let seen = false;
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(dir), "*"));
    watcher.onDidChange(() => (seen = true));
    try {
      await delay(250);
      writeFile(dir, "probe.txt", "22");
      await waitFor(() => seen, "the change to be reported", 1000);
      return;
    } catch {
      // Not yet: try another folder.
    } finally {
      watcher.dispose();
      cleanupTmp(dir);
    }
  }
  throw new Error("VS Code does not report file changes in the test workspace");
}

/** The open notebook document at `uri`, if any. */
export function notebookDocFor(uri: vscode.Uri): vscode.NotebookDocument | undefined {
  const key = uri.toString();
  return vscode.workspace.notebookDocuments.find((doc) => doc.uri.toString() === key);
}

/** Whether any tab (any group) currently shows the given notebook or text URI. */
export function hasTabFor(uri: vscode.Uri): boolean {
  const key = uri.toString();
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      const input = tab.input;
      if (
        (input instanceof vscode.TabInputNotebook && input.uri.toString() === key) ||
        (input instanceof vscode.TabInputText && input.uri.toString() === key)
      ) {
        return true;
      }
    }
  }
  return false;
}

export async function openAsNotebook(fileUri: vscode.Uri): Promise<void> {
  await vscode.commands.executeCommand("textAsNotebook.openAsNotebook", fileUri);
}

/** Replace a cell's text through the notebook model, as typing in it would. */
export async function setCellText(doc: vscode.NotebookDocument, index: number, text: string): Promise<void> {
  const cell = doc.cellAt(index).document;
  const edit = new vscode.WorkspaceEdit();
  edit.replace(cell.uri, new vscode.Range(cell.positionAt(0), cell.positionAt(cell.getText().length)), text);
  if (!(await vscode.workspace.applyEdit(edit))) {
    throw new Error("cell edit was not applied");
  }
}

export async function closeAllEditors(): Promise<void> {
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  // Give the workbench a beat to actually retire the tabs before the next test.
  await delay(100);
}

/**
 * Temporarily replace a `vscode.window` method (e.g. a modal prompt) for the
 * duration of `body`, then restore it. Both the test and the extension under
 * test share the one `vscode` module in the host, so this intercepts the
 * extension's own call — the standard way to drive an otherwise-blocking modal.
 */
export async function withStubbedWindow<K extends keyof typeof vscode.window, R>(
  method: K,
  impl: (typeof vscode.window)[K],
  body: () => Promise<R>,
): Promise<R> {
  const win = vscode.window as Record<string, unknown>;
  const original = win[method as string];
  win[method as string] = impl as unknown;
  try {
    return await body();
  } finally {
    win[method as string] = original;
  }
}
