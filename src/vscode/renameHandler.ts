/**
 * `workspace.onDidRenameFiles` retarget for open `pynb:` notebooks — the one
 * *active* behavior in the rename/delete-on-disk design.
 *
 * Policy: never auto-close an editor on a raw watcher event. A per-file watcher
 * can't tell a rename from a delete, so "close on delete" would destroy unsaved
 * work on a mere rename. Deletes are therefore left to the platform's orphaned
 * working-copy handling (deleted decoration, dirty model survives in memory,
 * explicit save resurrects) — which costs zero code. The *only* thing we do
 * actively is respond to explorer / F2 / refactor renames (which VS Code
 * surfaces as `onDidRenameFiles`, including folder renames), because those we
 * can map old→new reliably:
 *
 *   - clean notebook → silently close the old tab and reopen at the new
 *     `pynb:` URI (the moved file on disk is already authoritative);
 *   - dirty  notebook → toast offering "Move to new location", which carries
 *     the live (edited) model to the new path before closing the old tab, so
 *     unsaved work follows the file.
 *
 * A terminal `mv` isn't reported here — that path stays on the orphan default,
 * matching plain-text editors.
 */

import * as vscode from "vscode";
import { fileExists, showError } from "./messages.js";
import { PYNB_SCHEME, toRealUri } from "./percentFs.js";
import { remapRenamedRealPath } from "./renamePath.js";
import { bytesEqual } from "./textFile.js";

/** The `pynb:` URI backing a given real fs-path — the inverse of toRealUri. */
function toPynbUri(realFsPath: string): vscode.Uri {
  return vscode.Uri.file(realFsPath).with({ scheme: PYNB_SCHEME });
}

/** Close the tab (if any) showing the given `pynb:` notebook URI. */
async function closeNotebookTab(uri: vscode.Uri): Promise<void> {
  const key = uri.toString();
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      const input = tab.input;
      if (input instanceof vscode.TabInputNotebook && input.uri.toString() === key) {
        await vscode.window.tabGroups.close(tab);
      }
    }
  }
}

async function openNotebook(uri: vscode.Uri): Promise<void> {
  await vscode.commands.executeCommand("vscode.openWith", uri, "jupyter-notebook");
}

async function retargetClean(oldPynb: vscode.Uri, newRealFsPath: string): Promise<void> {
  // The file already lives at the new path on disk and the model is clean, so
  // reopening there loses nothing. Open the new one first, then drop the old
  // tab, to keep an editor in view throughout.
  await openNotebook(toPynbUri(newRealFsPath));
  await closeNotebookTab(oldPynb);
}

/** The folders above `file` that do not exist, innermost first. */
async function missingFolders(file: vscode.Uri): Promise<vscode.Uri[]> {
  const missing: vscode.Uri[] = [];
  let folder = vscode.Uri.joinPath(file, "..");
  while (folder.path !== "/" && !(await fileExists(folder))) {
    missing.push(folder);
    folder = vscode.Uri.joinPath(folder, "..");
  }
  return missing;
}

async function retargetDirty(
  nb: vscode.NotebookDocument,
  oldRealFsPath: string,
  newRealFsPath: string,
): Promise<void> {
  const oldName = oldRealFsPath.split(/[/\\]/).pop() ?? oldRealFsPath;
  const newName = newRealFsPath.split(/[/\\]/).pop() ?? newRealFsPath;
  const oldReal = vscode.Uri.file(oldRealFsPath);
  const newReal = vscode.Uri.file(newRealFsPath);
  const movedBytes = await vscode.workspace.fs.readFile(newReal);
  const choice = await vscode.window.showWarningMessage(
    `Text as Notebook: "${oldName}" was moved to "${newName}", but has unsaved changes. ` +
      "Move your unsaved edits to the new location?",
    { modal: false },
    "Move to new location",
  );
  if (choice !== "Move to new location") return; // leave the tab orphaned; edits stay safe in memory.

  try {
    // The prompt can stay open for a long time. Whatever has appeared at either
    // path since the rename is not ours to overwrite or delete.
    if (await fileExists(oldReal)) {
      throw new Error("there is a new file at the old location");
    }
    if (!bytesEqual(await vscode.workspace.fs.readFile(newReal), movedBytes)) {
      throw new Error(`"${newName}" has been changed since it was moved`);
    }
    const createdFolders = await missingFolders(oldReal);
    // Persist the live edits through the real serializer + our transcoder.
    // Because writeFile is deliberately dumb about a missing .py, this recreates
    // the file at the *old* path with the edited content.
    if (!(await nb.save())) {
      showError(`could not save unsaved changes before moving "${oldName}".`);
      return;
    }
    // Make the new path authoritative (it holds the pre-rename bytes), then
    // remove the transient old file — never delete before the new copy exists.
    await vscode.workspace.fs.copy(oldReal, newReal, { overwrite: true });
    await openNotebook(toPynbUri(newRealFsPath));
    await vscode.workspace.fs.delete(oldReal, { useTrash: false });
    await closeNotebookTab(nb.uri);
    try {
      for (const folder of createdFolders) {
        await vscode.workspace.fs.delete(folder, { recursive: false, useTrash: false });
      }
    } catch {
      // Something else is in the folder by now, so it stays.
    }
  } catch (err) {
    showError(
      `failed to move "${oldName}" to "${newName}": ${
        err instanceof Error ? err.message : String(err)
      }. Your edits are still open in the original tab.`,
    );
  }
}

async function handleRenames(event: vscode.FileRenameEvent): Promise<void> {
  // Snapshot: retargetting mutates the open-notebook set as we go.
  for (const nb of [...vscode.workspace.notebookDocuments]) {
    if (nb.uri.scheme !== PYNB_SCHEME) continue;
    const realFsPath = toRealUri(nb.uri).fsPath;
    for (const { oldUri, newUri } of event.files) {
      const newRealFsPath = remapRenamedRealPath(realFsPath, oldUri.fsPath, newUri.fsPath);
      if (newRealFsPath === undefined) continue;
      if (nb.isDirty) {
        await retargetDirty(nb, realFsPath, newRealFsPath);
      } else {
        await retargetClean(nb.uri, newRealFsPath);
      }
      break; // one rename pair can affect a given notebook at most once.
    }
  }
}

export function registerRenameHandler(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.workspace.onDidRenameFiles((event) => {
      void handleRenames(event);
    }),
  );
}
