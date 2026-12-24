/**
 * Extension entry point.
 *
 * Wires up the A4 mechanism: a FileSystemProvider for the `pynb:` scheme
 * (percent `.py` / markdown `.md` ⇄ ipynb-JSON transcode, chosen by extension
 * in src/vscode/percentFs.ts) plus one command that reopens a text file through
 * that scheme with the *real* Jupyter notebook type — so ms-toolsai.jupyter
 * supplies the notebook UI and kernels for free:
 *
 *   vscode.openWith(uri.with({ scheme: "pynb" }), "jupyter-notebook")
 *
 * The open-as-notebook, kernel attach, cell execution, and save round-trip
 * behaviors are covered by the extension's integration checks.
 */

import * as vscode from "vscode";
import { registerConvertCommands } from "./vscode/convertCommands.js";
import { resolveForeignConventionOnOpen } from "./vscode/foreignConventionDialog.js";
import { handOffCounterpart } from "./vscode/handoff.js";
import { commandArgUri, errorText } from "./vscode/messages.js";
import { registerNewNotebookCommand } from "./vscode/newNotebookCommand.js";
import { registerOpenAsTextCommand } from "./vscode/openAsTextCommand.js";
import { PercentNotebookFs, PYNB_SCHEME } from "./vscode/percentFs.js";
import { registerRenameHandler } from "./vscode/renameHandler.js";
import { registerSaveWithOutputsCommand } from "./vscode/saveWithOutputsCommand.js";
import { decodeText } from "./vscode/textFile.js";

/** Refuse a file that is not UTF-8 before anything is closed or opened. */
async function checkReadable(target: vscode.Uri): Promise<boolean> {
  let bytes: Uint8Array;
  try {
    bytes = await vscode.workspace.fs.readFile(target);
  } catch {
    return true; // Missing or unreadable: opening it reports the reason.
  }
  try {
    decodeText(bytes, target);
    return true;
  } catch (err) {
    const openAsText = "Open as Text";
    void vscode.window.showErrorMessage(`Text as Notebook: ${errorText(err)}`, openAsText).then((choice) => {
      if (choice === openAsText) {
        void vscode.window.showTextDocument(target);
      }
    });
    return false;
  }
}

export function activate(context: vscode.ExtensionContext): void {
  registerConvertCommands(context);
  registerNewNotebookCommand(context);
  registerOpenAsTextCommand(context);
  registerRenameHandler(context);
  registerSaveWithOutputsCommand(context);

  context.subscriptions.push(
    vscode.workspace.registerFileSystemProvider(PYNB_SCHEME, new PercentNotebookFs(), {
      isCaseSensitive: true,
    }),
    vscode.commands.registerCommand(
      "textAsNotebook.openAsNotebook",
      async (arg?: unknown) => {
        // Explorer/editor-title menus pass the resource; from the command
        // palette we fall back to the active editor's document. `arg` is
        // `unknown` because menu contexts may hand us a non-Uri object.
        const target = commandArgUri(arg) ?? vscode.window.activeTextEditor?.document.uri;
        if (!target) {
          void vscode.window.showErrorMessage(
            "Text as Notebook: no file selected — open a percent-format .py or markdown .md file first.",
          );
          return;
        }
        if (target.scheme !== "file") {
          void vscode.window.showErrorMessage(
            `Text as Notebook: only files on disk can be opened as notebooks (got scheme "${target.scheme}").`,
          );
          return;
        }
        if (!(await checkReadable(target))) {
          return;
        }
        // Hand off from the text buffer first: if this
        // file is already open as a dirty `file:` text buffer, flush it to disk
        // now — before the foreign-convention step below reads and rewrites the
        // file — so we never convert stale disk bytes or leave the file open in
        // both views. A clean text buffer is just closed; a cancelled save
        // aborts the open.
        if (!(await handOffCounterpart(target, "notebook"))) {
          return;
        }
        // Foreign cell conventions live only in `.py` (Databricks/legacy/light);
        // markdown notebooks have no equivalent. Offer to normalize before
        // opening — a freshly-converted or already-percent
        // file detects as nothing, so this is silent for the common case and
        // for our own internal openAsNotebook calls after a conversion.
        if (target.path.endsWith(".py")) {
          if ((await resolveForeignConventionOnOpen(target)) === "cancel") {
            return;
          }
        }
        await vscode.commands.executeCommand(
          "vscode.openWith",
          target.with({ scheme: PYNB_SCHEME }),
          "jupyter-notebook",
        );
      },
    ),
  );
}

export function deactivate(): void {}
