/**
 * `textAsNotebook.openAsText` — the inverse of
 * `openAsNotebook`: from an open `pynb:` notebook editor, jump to the raw
 * `.py` on disk. Placed in the notebook toolbar's visible (`navigation`)
 * group rather than the "..." overflow, so its mere presence also serves as
 * the "this notebook is text-backed" indicator called for by the same plan
 * item — no separate status-bar wiring needed.
 */

import * as vscode from "vscode";
import { handOffCounterpart } from "./handoff.js";
import { commandArgUri, showError } from "./messages.js";
import { PYNB_SCHEME, toRealUri } from "./percentFs.js";

// `arg` is `unknown`: the notebook toolbar invokes this with an editor-context
// object, not a Uri — `commandArgUri` accepts it only when it really is a Uri.
async function openAsText(arg?: unknown): Promise<void> {
  const target = commandArgUri(arg) ?? vscode.window.activeNotebookEditor?.notebook.uri;
  if (!target) {
    showError("no open text-as-notebook editor found — run this from an open notebook.");
    return;
  }
  if (target.scheme !== PYNB_SCHEME) {
    showError(`only Text as Notebook editors can be opened as text (got scheme "${target.scheme}").`);
    return;
  }
  // Hand off from the notebook so the file isn't left open
  // as both a dirty notebook and a dirty text buffer: a clean notebook is
  // closed; a dirty one prompts to save, and a cancelled save aborts.
  if (!(await handOffCounterpart(target, "text"))) {
    return;
  }
  await vscode.window.showTextDocument(toRealUri(target));
}

export function registerOpenAsTextCommand(context: vscode.ExtensionContext): void {
  context.subscriptions.push(vscode.commands.registerCommand("textAsNotebook.openAsText", openAsText));
}
