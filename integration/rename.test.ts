import * as assert from "node:assert";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import {
  cleanupTmp,
  closeAllEditors,
  delay,
  hasTabFor,
  makeTmpDir,
  notebookDocFor,
  openAsNotebook,
  pynbUriFor,
  readDisk,
  waitFor,
  withStubbedWindow,
  writeFile,
} from "./helpers.js";

// The onDidRenameFiles retarget: a clean rename reopens at the new URI.
// and orphan-on-delete (the tab is never auto-closed).
describe("rename / delete of the backing file", () => {
  let dir: string;

  beforeEach(() => {
    dir = makeTmpDir();
  });
  afterEach(async () => {
    await closeAllEditors();
    cleanupTmp(dir);
  });

  it("retargets an open clean notebook when its .py is renamed", async () => {
    const { fileUri, pynbUri } = writeFile(dir, "old.py", "# %%\nprint(1)\n");
    await openAsNotebook(fileUri);
    await waitFor(() => notebookDocFor(pynbUri), "original notebook to open");

    const newFileUri = vscode.Uri.file(path.join(dir, "new.py"));
    const newPynbUri = pynbUriFor(newFileUri);
    const edit = new vscode.WorkspaceEdit();
    edit.renameFile(fileUri, newFileUri);
    assert.ok(await vscode.workspace.applyEdit(edit), "rename edit was not applied");

    // The handler opens the notebook at the new pynb: URI, then closes the old tab.
    const moved = await waitFor(() => notebookDocFor(newPynbUri), "notebook to reopen at the new path");
    assert.strictEqual(moved.cellCount, 1);
    await waitFor(() => !hasTabFor(pynbUri), "old notebook tab to close");
  });

  it("leaves an open notebook orphaned (not auto-closed) when its .py is deleted", async () => {
    const { fileUri, pynbUri } = writeFile(dir, "doomed.py", "# %%\nprint(1)\n");
    await openAsNotebook(fileUri);
    await waitFor(() => notebookDocFor(pynbUri), "notebook to open");

    // Delete without the trash — WorkspaceEdit.deleteFile trashes by default,
    // which fails on internal mounts like /tmp; useTrash:false removes the file
    // outright, which is what orphans the open working copy.
    await vscode.workspace.fs.delete(fileUri, { recursive: false, useTrash: false });

    // Policy: never auto-close on delete — the tab must survive so unsaved work isn't lost.
    await delay(1000);
    assert.ok(hasTabFor(pynbUri), "notebook tab was auto-closed on delete (should orphan instead)");
  });

  // A rename of the
  // backing .py while the notebook has unsaved edits pops a "Move to new
  // location" toast; taking it carries the *edited* model to the new path (not
  // the stale pre-edit disk bytes) and removes the transient old file. The
  // non-modal toast is driven by stubbing showWarningMessage.
  it("dirty rename: Move to new location lands the edits at the new path", async () => {
    const { fileUri, pynbUri } = writeFile(dir, "dirty-old.py", "# %%\nprint(1)\n");
    await openAsNotebook(fileUri);
    const nb = await waitFor(() => notebookDocFor(pynbUri), "notebook to open");

    // Dirty the live model with a recognizable cell so we can prove *edited*
    // content (not the on-disk bytes) followed the file to the new path.
    const added = new vscode.NotebookCellData(vscode.NotebookCellKind.Code, 'print("moved-edit")', "python");
    const dirtyEdit = new vscode.WorkspaceEdit();
    dirtyEdit.set(nb.uri, [vscode.NotebookEdit.insertCells(nb.cellCount, [added])]);
    assert.ok(await vscode.workspace.applyEdit(dirtyEdit), "failed to dirty the notebook");
    assert.strictEqual(nb.isDirty, true, "notebook should be dirty before the rename");

    const newFileUri = vscode.Uri.file(path.join(dir, "dirty-new.py"));
    const newPynbUri = pynbUriFor(newFileUri);

    // Keep the stub installed while the (fire-and-forget) rename handler runs.
    await withStubbedWindow(
      "showWarningMessage",
      (async () => "Move to new location") as typeof vscode.window.showWarningMessage,
      async () => {
        const renameEdit = new vscode.WorkspaceEdit();
        renameEdit.renameFile(fileUri, newFileUri);
        assert.ok(await vscode.workspace.applyEdit(renameEdit), "rename edit was not applied");

        await waitFor(
          () => fs.existsSync(newFileUri.fsPath) && readDisk(newFileUri.fsPath).includes("moved-edit"),
          "edited content to land at the new path",
        );
        await waitFor(() => notebookDocFor(newPynbUri), "notebook to reopen at the new path");
      },
    );

    await waitFor(() => !fs.existsSync(fileUri.fsPath), "transient old file to be removed");
  });

  // Renaming a
  // *folder* containing an open (clean) notebook's .py retargets the notebook to
  // the new folder path — the folder-prefix branch of remapRenamedRealPath.
  it("folder rename retargets an open notebook to the new folder", async () => {
    const pkg = path.join(dir, "pkg");
    fs.mkdirSync(pkg);
    const { fileUri, pynbUri } = writeFile(pkg, "mod.py", "# %%\nprint(1)\n");
    await openAsNotebook(fileUri);
    await waitFor(() => notebookDocFor(pynbUri), "notebook to open");

    const newPkg = vscode.Uri.file(path.join(dir, "pkg-renamed"));
    const renameEdit = new vscode.WorkspaceEdit();
    renameEdit.renameFile(vscode.Uri.file(pkg), newPkg);
    assert.ok(await vscode.workspace.applyEdit(renameEdit), "folder rename edit was not applied");

    const newPynbUri = pynbUriFor(vscode.Uri.file(path.join(newPkg.fsPath, "mod.py")));
    const moved = await waitFor(() => notebookDocFor(newPynbUri), "notebook to retarget to the new folder");
    assert.strictEqual(moved.cellCount, 1);
    await waitFor(() => !hasTabFor(pynbUri), "old notebook tab to close");
  });
});
