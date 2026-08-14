/**
 * Dual-editor hand-off.
 *
 * `openAsText` and `openAsNotebook` would otherwise happily leave the *same*
 * file open as both a dirty `file:` text buffer AND a dirty `pynb:` notebook.
 * VS Code can't know they're the same document, so its mtime-conflict dialog is
 * the only guard — and "Compare" on the notebook side diffs raw ipynb JSON.
 * That cuts against the single-file ethos.
 *
 * So each command hands off from the counterpart view before opening: if the
 * counterpart is open and clean, close it; if dirty, prompt to save first
 * (reusing command 2a's modal pattern) and abort the open if the user declines.
 * The counterpart of a `file:` text buffer is the `pynb:` notebook at the same
 * path and vice versa — same `path`, different scheme.
 */

import * as vscode from "vscode";
import { basename } from "./messages.js";
import { PYNB_SCHEME } from "./percentFs.js";
import { planHandoff, unsavedCounterpartPrompt } from "./handoffText.js";

/** Both TextDocument and NotebookDocument expose exactly this much. */
type SaveableDoc = { readonly isDirty: boolean; save(): Thenable<boolean> };

/** The open counterpart document for `uri`, keyed by its scheme (pynb → notebook, else text). */
function findCounterpartDoc(uri: vscode.Uri): SaveableDoc | undefined {
  const key = uri.toString();
  const docs: readonly SaveableDoc[] =
    uri.scheme === PYNB_SCHEME
      ? vscode.workspace.notebookDocuments.filter((doc) => doc.uri.toString() === key)
      : vscode.workspace.textDocuments.filter((doc) => doc.uri.toString() === key);
  return docs[0];
}

/** Close every tab (across all groups) showing the given text or notebook URI. */
async function closeTabsFor(uri: vscode.Uri): Promise<void> {
  const key = uri.toString();
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      const input = tab.input;
      const matches =
        (input instanceof vscode.TabInputText && input.uri.toString() === key) ||
        (input instanceof vscode.TabInputNotebook && input.uri.toString() === key);
      if (matches) {
        await vscode.window.tabGroups.close(tab);
      }
    }
  }
}

/**
 * Hand off from the counterpart editor before opening the other view of
 * `counterpart`'s file. `opening` is the view being switched *to* (drives the
 * prompt wording). Returns false only when the counterpart is dirty and the
 * user declined to save (or the save failed) — the caller must then abort its
 * open so no unsaved work is silently discarded or duplicated.
 */
export async function handOffCounterpart(
  counterpart: vscode.Uri,
  opening: "notebook" | "text",
): Promise<boolean> {
  const doc = findCounterpartDoc(counterpart);
  const plan = planHandoff({ open: doc !== undefined, dirty: doc?.isDirty ?? false });

  switch (plan) {
    case "proceed":
      return true;
    case "close":
      await closeTabsFor(counterpart);
      return true;
    case "save-first": {
      const saveAndContinue = "Save and Continue";
      const choice = await vscode.window.showWarningMessage(
        unsavedCounterpartPrompt(basename(counterpart), opening),
        { modal: true },
        saveAndContinue,
      );
      // doc is defined here (plan is only save-first when it is), but guard for TS.
      if (choice !== saveAndContinue || !doc || !(await doc.save())) {
        return false;
      }
      await closeTabsFor(counterpart);
      return true;
    }
  }
}
