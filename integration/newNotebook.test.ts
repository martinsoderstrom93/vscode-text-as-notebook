import * as assert from "node:assert";
import * as path from "node:path";
import * as vscode from "vscode";
import {
  cleanupTmp,
  closeAllEditors,
  makeTmpDir,
  notebookDocFor,
  pynbUriFor,
  readDisk,
  waitFor,
  withStubbedWindow,
} from "./helpers.js";

// newPercentNotebook removes the create-file-first friction — prompt for a save
// location, write a one-empty-cell percent .py, open it as a notebook. The save
// location is a vscode.window.showSaveDialog (a driveable prompt, unlike the
// native OS Save As), so we stub it: once to a real path (assert the file +
// notebook), once capturing its options to assert the folder default.
describe("newPercentNotebook", () => {
  let dir: string;

  beforeEach(() => {
    dir = makeTmpDir();
  });
  afterEach(async () => {
    await closeAllEditors();
    cleanupTmp(dir);
  });

  it("creates a minimal # %% file and opens it as a notebook", async () => {
    const target = vscode.Uri.file(path.join(dir, "fresh.py"));

    await withStubbedWindow(
      "showSaveDialog",
      (async () => target) as typeof vscode.window.showSaveDialog,
      async () => {
        await vscode.commands.executeCommand("textAsNotebook.newPercentNotebook");
      },
    );

    assert.strictEqual(readDisk(target.fsPath), "# %%\n", "minimal cell content is not a single empty # %% cell");
    const doc = await waitFor(() => notebookDocFor(pynbUriFor(target)), "the new notebook to open");
    assert.strictEqual(doc.notebookType, "jupyter-notebook");
  });

  it("defaults the save dialog into the folder it was invoked on", async () => {
    const folder = vscode.Uri.file(dir);
    let seenDefault: vscode.Uri | undefined;

    await withStubbedWindow(
      "showSaveDialog",
      (async (options?: vscode.SaveDialogOptions) => {
        seenDefault = options?.defaultUri;
        return undefined; // cancel — nothing to write or open
      }) as typeof vscode.window.showSaveDialog,
      async () => {
        await vscode.commands.executeCommand("textAsNotebook.newPercentNotebook", folder);
      },
    );

    assert.ok(seenDefault, "no defaultUri passed to the save dialog");
    assert.strictEqual(
      seenDefault.fsPath,
      path.join(dir, "untitled.py"),
      "save dialog was not defaulted into the invoked folder",
    );
  });
});

// newMarkdownNotebook is the .md sibling of
// newPercentNotebook — same flow, but writes a minimal jupytext-markdown file
// (a single empty python code fence, no YAML header) and defaults to
// untitled.md. The skeleton must round-trip byte-identically to a single empty
// code cell, so we assert the exact bytes on disk.
describe("newMarkdownNotebook", () => {
  let dir: string;

  beforeEach(() => {
    dir = makeTmpDir();
  });
  afterEach(async () => {
    await closeAllEditors();
    cleanupTmp(dir);
  });

  it("creates a minimal empty-fence .md file and opens it as a notebook", async () => {
    const target = vscode.Uri.file(path.join(dir, "fresh.md"));

    await withStubbedWindow(
      "showSaveDialog",
      (async () => target) as typeof vscode.window.showSaveDialog,
      async () => {
        await vscode.commands.executeCommand("textAsNotebook.newMarkdownNotebook");
      },
    );

    assert.strictEqual(
      readDisk(target.fsPath),
      "```python\n\n```\n",
      "minimal cell content is not a single empty python code fence",
    );
    const doc = await waitFor(() => notebookDocFor(pynbUriFor(target)), "the new notebook to open");
    assert.strictEqual(doc.notebookType, "jupyter-notebook");
  });

  it("defaults the save dialog into the folder it was invoked on", async () => {
    const folder = vscode.Uri.file(dir);
    let seenDefault: vscode.Uri | undefined;

    await withStubbedWindow(
      "showSaveDialog",
      (async (options?: vscode.SaveDialogOptions) => {
        seenDefault = options?.defaultUri;
        return undefined; // cancel — nothing to write or open
      }) as typeof vscode.window.showSaveDialog,
      async () => {
        await vscode.commands.executeCommand("textAsNotebook.newMarkdownNotebook", folder);
      },
    );

    assert.ok(seenDefault, "no defaultUri passed to the save dialog");
    assert.strictEqual(
      seenDefault.fsPath,
      path.join(dir, "untitled.md"),
      "save dialog was not defaulted into the invoked folder",
    );
  });
});
