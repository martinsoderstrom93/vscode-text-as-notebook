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
 *   - dirty  notebook → the same, with the unsaved edits and outputs carried
 *     over. They stay unsaved: nothing is written to disk until the user saves,
 *     just as when a text file with unsaved edits is renamed.
 *
 * A terminal `mv` isn't reported here — that path stays on the orphan default,
 * matching plain-text editors.
 */

import * as vscode from "vscode";
import { errorText, showError } from "./messages.js";
import { PYNB_SCHEME, toRealUri } from "./percentFs.js";
import { remapRenamedRealPath } from "./renamePath.js";
import { buildNotebookDataWithOutputs } from "./saveWithOutputsCommand.js";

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

/** Put the live contents of `nb` into the notebook at `target`, as unsaved edits. */
async function carryOver(nb: vscode.NotebookDocument, target: vscode.Uri): Promise<void> {
  const moved = await vscode.workspace.openNotebookDocument(target);
  // Read `nb` as late as possible: it can still be edited or run until here.
  const { cells, metadata } = buildNotebookDataWithOutputs(nb);
  const edit = new vscode.WorkspaceEdit();
  edit.set(target, [
    vscode.NotebookEdit.replaceCells(new vscode.NotebookRange(0, moved.cellCount), cells),
    vscode.NotebookEdit.updateNotebookMetadata(metadata ?? {}),
  ]);
  if (!(await vscode.workspace.applyEdit(edit))) {
    throw new Error("VS Code did not accept the unsaved edits there");
  }
}

/** Close a notebook whose unsaved edits now live elsewhere, without a question. */
async function discard(nb: vscode.NotebookDocument): Promise<void> {
  const editor = await vscode.window.showNotebookDocument(nb);
  // The command acts on whichever editor is active, so be sure it is this one.
  if (vscode.window.activeNotebookEditor === editor) {
    await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
  }
  await closeNotebookTab(nb.uri);
}

async function retarget(nb: vscode.NotebookDocument, newRealFsPath: string): Promise<void> {
  const target = toPynbUri(newRealFsPath);
  // Opening a missing file would show an empty editor instead of failing.
  await vscode.workspace.fs.stat(target);
  // Open the new one first, then drop the old tab, to keep an editor in view.
  await openNotebook(target);
  if (nb.isDirty) {
    await carryOver(nb, target);
    await discard(nb);
    await openNotebook(target);
  } else {
    await closeNotebookTab(nb.uri);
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
      try {
        await retarget(nb, newRealFsPath);
      } catch (err) {
        showError(
          `could not reopen "${realFsPath}" at "${newRealFsPath}": ${errorText(err)}. ` +
            "The notebook is still open in its original tab.",
        );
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
