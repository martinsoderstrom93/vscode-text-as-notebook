import * as assert from "node:assert";
import * as vscode from "vscode";
import {
  cleanupTmp,
  closeAllEditors,
  hasTabFor,
  makeTmpDir,
  notebookDocFor,
  openAsNotebook,
  readDisk,
  waitFor,
  withStubbedWindow,
  writeFile,
} from "./helpers.js";

// Opening the other view hands off from the counterpart so one file is never
// left open as both a dirty text buffer and a
// dirty notebook. Covers the two text→notebook branches (the dirty case's modal
// is driven by stubbing vscode.window.showWarningMessage).
describe("dual-editor hand-off", () => {
  let dir: string;

  beforeEach(() => {
    dir = makeTmpDir();
  });
  afterEach(async () => {
    await closeAllEditors();
    cleanupTmp(dir);
  });

  it("closes a clean text buffer when opening the same file as a notebook", async () => {
    const { fileUri, pynbUri } = writeFile(dir, "clean.py", "# %%\nprint(1)\n");
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(fileUri));
    await waitFor(() => hasTabFor(fileUri), "text tab to open");

    await openAsNotebook(fileUri);

    await waitFor(() => notebookDocFor(pynbUri), "notebook to open");
    await waitFor(() => !hasTabFor(fileUri), "clean text tab to hand off (close)");
  });

  it("prompts to save a dirty text buffer, then hands off to the notebook", async () => {
    const { fileUri, pynbUri, fsPath } = writeFile(dir, "dirty.py", "# %%\nprint(1)\n");
    const textDoc = await vscode.workspace.openTextDocument(fileUri);
    await vscode.window.showTextDocument(textDoc);

    const edit = new vscode.WorkspaceEdit();
    edit.insert(fileUri, new vscode.Position(textDoc.lineCount, 0), 'print("edited")\n');
    assert.ok(await vscode.workspace.applyEdit(edit), "dirtying edit not applied");
    assert.strictEqual(textDoc.isDirty, true, "text buffer should be dirty");

    await withStubbedWindow(
      "showWarningMessage",
      (async () => "Save and Continue") as typeof vscode.window.showWarningMessage,
      () => openAsNotebook(fileUri),
    );

    await waitFor(() => notebookDocFor(pynbUri), "notebook to open after hand-off");
    await waitFor(() => !hasTabFor(fileUri), "dirty text tab to hand off after save");
    assert.ok(readDisk(fsPath).includes('print("edited")'), "the unsaved edit was not flushed to disk");
  });

  // The notebook→text direction (openAsText), complementing the two
  // text→notebook branches above. A clean notebook hands off (its tab closes)
  // when Open as Text jumps to the raw .py.
  it("closes a clean notebook tab when opening the same file as text (notebook → text)", async () => {
    const { fileUri, pynbUri } = writeFile(dir, "nb2txt.py", "# %%\nprint(1)\n");
    await openAsNotebook(fileUri);
    await waitFor(() => hasTabFor(pynbUri), "notebook tab to open");

    await vscode.commands.executeCommand("textAsNotebook.openAsText", pynbUri);

    await waitFor(() => hasTabFor(fileUri), "raw .py text tab to open");
    await waitFor(() => !hasTabFor(pynbUri), "clean notebook tab to hand off (close)");
  });

  // Regression: the notebook TOOLBAR invokes openAsText with a non-Uri
  // editor-context object as its first argument — not the pynb: Uri. The old
  // `uri ?? active` fallback trusted that object (it is truthy) and read
  // `undefined` off `.scheme`, erroring out and opening nothing. This reproduces
  // the toolbar arg shape; `commandArgUri` must reject it and fall back to the
  // active notebook editor so the raw .py still opens. (Passing no arg would NOT
  // catch the bug — `undefined ?? active` already falls back.)
  it("opens as text from the toolbar arg shape (a non-Uri context object)", async () => {
    const { fileUri, pynbUri } = writeFile(dir, "toolbar.py", "# %%\nprint(1)\n");
    await openAsNotebook(fileUri);
    await waitFor(() => hasTabFor(pynbUri), "notebook tab to open");
    await waitFor(
      () => vscode.window.activeNotebookEditor?.notebook.uri.toString() === pynbUri.toString(),
      "notebook to become the active editor",
    );

    // The notebook toolbar hands the command an editor-context object, not a Uri.
    await vscode.commands.executeCommand("textAsNotebook.openAsText", { notebookEditor: {} });

    await waitFor(() => hasTabFor(fileUri), "raw .py text tab to open from the toolbar invocation");
    await waitFor(() => !hasTabFor(pynbUri), "clean notebook tab to hand off (close)");
  });

  // Opening a
  // view whose counterpart isn't open must not prompt at all. Stub the save
  // prompt to trip a flag and assert it never fires.
  it("opens as a notebook with no prompt when no counterpart is open", async () => {
    const { fileUri, pynbUri } = writeFile(dir, "lonely.py", "# %%\nprint(1)\n");
    let prompted = false;

    await withStubbedWindow(
      "showWarningMessage",
      (async () => {
        prompted = true;
        return undefined;
      }) as typeof vscode.window.showWarningMessage,
      () => openAsNotebook(fileUri),
    );

    await waitFor(() => notebookDocFor(pynbUri), "notebook to open with no counterpart");
    assert.strictEqual(prompted, false, "a hand-off prompt fired when no counterpart was open");
  });
});
