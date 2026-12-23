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

  // A notebook with unsaved edits follows its file without a question, and
  // without writing anything to disk.
  it("dirty rename: the edits follow the file and stay unsaved", async () => {
    const { fileUri, pynbUri } = writeFile(dir, "dirty-old.py", "# %%\nprint(1)\n");
    await openAsNotebook(fileUri);
    const nb = await waitFor(() => notebookDocFor(pynbUri), "notebook to open");

    // Dirty the live model with a recognizable cell so we can prove *edited*
    // content (not the on-disk bytes) followed the file to the new path.
    const added = new vscode.NotebookCellData(vscode.NotebookCellKind.Code, 'print("moved-edit")', "python");
    added.outputs = [new vscode.NotebookCellOutput([vscode.NotebookCellOutputItem.text("an output")])];
    const dirtyEdit = new vscode.WorkspaceEdit();
    dirtyEdit.set(nb.uri, [vscode.NotebookEdit.insertCells(nb.cellCount, [added])]);
    assert.ok(await vscode.workspace.applyEdit(dirtyEdit), "failed to dirty the notebook");
    assert.strictEqual(nb.isDirty, true, "notebook should be dirty before the rename");

    const newFileUri = vscode.Uri.file(path.join(dir, "dirty-new.py"));
    const newPynbUri = pynbUriFor(newFileUri);

    const renameEdit = new vscode.WorkspaceEdit();
    renameEdit.renameFile(fileUri, newFileUri);
    assert.ok(await vscode.workspace.applyEdit(renameEdit), "rename edit was not applied");

    const moved = await waitFor(() => notebookDocFor(newPynbUri), "notebook to reopen at the new path");
    await waitFor(() => !hasTabFor(pynbUri), "the old tab to close");
    assert.ok(moved.getCells().some((cell) => cell.document.getText().includes("moved-edit")), "the edit was lost");
    const output = moved.getCells().flatMap((cell) => cell.outputs)[0]?.items[0];
    assert.strictEqual(output && Buffer.from(output.data).toString(), "an output", "the output was lost");
    assert.strictEqual(moved.isDirty, true, "the edit should still be unsaved");
    assert.strictEqual(readDisk(newFileUri.fsPath), "# %%\nprint(1)\n", "nothing should be written before a save");
    assert.ok(!fs.existsSync(fileUri.fsPath), "the old file came back");

    assert.ok(await moved.save(), "save failed");
    assert.ok(readDisk(newFileUri.fsPath).includes("moved-edit"));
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
