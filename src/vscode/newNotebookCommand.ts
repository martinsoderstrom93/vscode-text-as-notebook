/**
 * `textAsNotebook.newPercentNotebook` / `textAsNotebook.newMarkdownNotebook`
 * removes the create-file-first friction
 * for starting a notebook from scratch: prompt for a save location, write a
 * minimal one-empty-cell text notebook, then immediately open it via the
 * `pynb:` mechanism (openAsNotebook).
 *
 * Both skeletons are the smallest byte-identical-round-tripping form of a
 * single empty code cell — a percent `.py` cell marker, or an empty python
 * code fence for markdown. Neither injects a YAML/jupytext header (the
 * update-never-inject rule): a fresh file starts headerless.
 */

import * as vscode from "vscode";
import { errorText, showError } from "./messages.js";

const EMPTY_PERCENT_NOTEBOOK = "# %%\n";
const EMPTY_MARKDOWN_NOTEBOOK = "```python\n\n```\n";

interface NewNotebookKind {
  extension: string;
  skeleton: string;
  saveLabel: string;
  filters: { [name: string]: string[] };
}

async function newNotebook(kind: NewNotebookKind, folderUri?: vscode.Uri): Promise<void> {
  const folder = folderUri ?? vscode.workspace.workspaceFolders?.[0]?.uri;
  const defaultUri = folder
    ? vscode.Uri.joinPath(folder, `untitled${kind.extension}`)
    : undefined;

  const target = await vscode.window.showSaveDialog({
    defaultUri,
    filters: kind.filters,
    saveLabel: kind.saveLabel,
  });
  if (!target) {
    return;
  }

  try {
    await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(kind.skeleton));
  } catch (err) {
    showError(`failed to create ${target.fsPath}: ${errorText(err)}`);
    return;
  }

  await vscode.commands.executeCommand("textAsNotebook.openAsNotebook", target);
}

const PERCENT_KIND: NewNotebookKind = {
  extension: ".py",
  skeleton: EMPTY_PERCENT_NOTEBOOK,
  saveLabel: "New Percent Notebook",
  filters: { Python: ["py"] },
};

const MARKDOWN_KIND: NewNotebookKind = {
  extension: ".md",
  skeleton: EMPTY_MARKDOWN_NOTEBOOK,
  saveLabel: "New Markdown Notebook",
  filters: { Markdown: ["md", "markdown"] },
};

export function registerNewNotebookCommand(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("textAsNotebook.newPercentNotebook", (folderUri?: vscode.Uri) =>
      newNotebook(PERCENT_KIND, folderUri),
    ),
    vscode.commands.registerCommand("textAsNotebook.newMarkdownNotebook", (folderUri?: vscode.Uri) =>
      newNotebook(MARKDOWN_KIND, folderUri),
    ),
  );
}
