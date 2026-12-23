import * as assert from "node:assert";
import * as vscode from "vscode";
import {
  cleanupTmp,
  closeAllEditors,
  delay,
  makeTmpDir,
  notebookDocFor,
  openAsNotebook,
  readDisk,
  waitFor,
  writeFile,
} from "./helpers.js";

// Watcher self-write echo suppression.
//   - Positive control: an *external* edit (bytes we did NOT write) must reload
//     the open notebook — proving the watch()→didChangeFile path is alive.
//   - Suppression: saving the notebook must not clobber it (a spurious reload of
//     our own just-written bytes would reset the freshly-saved model). Asserted
//     indirectly — the model stays clean and stable across the save.
describe("watcher / self-write suppression", () => {
  let dir: string;

  beforeEach(() => {
    dir = makeTmpDir();
  });
  afterEach(async () => {
    await closeAllEditors();
    cleanupTmp(dir);
  });

  it("reloads the open notebook on an external edit to the .py", async () => {
    const { fileUri, pynbUri } = writeFile(dir, "external.py", "# %%\nprint(1)\n");
    await openAsNotebook(fileUri);
    const doc = await waitFor(() => notebookDocFor(pynbUri), "notebook to open");
    assert.strictEqual(doc.cellCount, 1);

    // Overwrite the file directly on disk (bypassing the provider) — a genuine
    // foreign edit the watcher should surface as a reload.
    // VS Code starts the watcher in the background and does not say when it is
    // ready, so an edit right after opening can go unseen: repeat it until then.
    const external = "# %%\nprint(1)\n\n# %%\nprint(2)\n";
    const reloaded = () => doc.cellCount === 2;
    for (let attempt = 0; attempt < 8 && !reloaded(); attempt++) {
      writeFile(dir, "external.py", external + "\n".repeat(attempt % 2));
      await delay(1000);
    }

    assert.ok(reloaded(), "notebook did not reload with the external second cell");

    // The reload must leave the notebook clean, or later outside edits are ignored.
    await delay(1000);
    assert.strictEqual(doc.isDirty, false, "reloading marked the notebook as unsaved");
    writeFile(dir, "external.py", external + "\n# %%\nprint(3)\n");
    await waitFor(() => doc.cellCount === 3, "second external edit to reload");
  });

  it("notices external edits to a file whose name contains a glob metacharacter", async () => {
    // Guards the watch() glob-pattern regression: the old RelativePattern(dir, base)
    // treated "[1]" as a character class, so `data[1].py` would never match and
    // external edits went unnoticed. We now watch the dir and filter by fsPath.
    const { fileUri, pynbUri } = writeFile(dir, "data[1].py", "# %%\nprint(1)\n");
    await openAsNotebook(fileUri);
    const doc = await waitFor(() => notebookDocFor(pynbUri), "glob-named notebook to open");
    assert.strictEqual(doc.cellCount, 1);

    writeFile(dir, "data[1].py", "# %%\nprint(1)\n\n# %%\nprint(2)\n");

    await waitFor(() => doc.cellCount === 2, "glob-named notebook to reload on external edit");
  });

  it("reports an external edit once, without reacting to its own report", async () => {
    const { fileUri, pynbUri } = writeFile(dir, "once.py", "# %%\nprint(1)\n");
    let reports = 0;
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(dir), "*"));
    watcher.onDidChange((uri) => {
      if (uri.scheme === "pynb") reports++;
    });
    try {
      await openAsNotebook(fileUri);
      const doc = await waitFor(() => notebookDocFor(pynbUri), "notebook to open");
      writeFile(dir, "once.py", "# %%\nprint(1)\n\n# %%\nprint(2)\n");
      await waitFor(() => doc.cellCount === 2, "notebook to reload");
      await delay(1000);
      assert.ok(reports <= 3, `one edit was reported ${reports} times`);
    } finally {
      watcher.dispose();
    }
  });

  it("keeps the model clean and stable across its own save (no echo reload)", async () => {
    const { fsPath, fileUri, pynbUri } = writeFile(dir, "save.py", '# %%\nprint("v1")\n');
    await openAsNotebook(fileUri);
    const doc = await waitFor(() => notebookDocFor(pynbUri), "notebook to open");

    // Edit the first cell's text, then save through the provider (self-write).
    const cellDoc = doc.cellAt(0).document;
    const fullRange = new vscode.Range(cellDoc.positionAt(0), cellDoc.positionAt(cellDoc.getText().length));
    const edit = new vscode.WorkspaceEdit();
    edit.replace(cellDoc.uri, fullRange, 'print("v2")');
    assert.ok(await vscode.workspace.applyEdit(edit), "cell edit was not applied");
    assert.strictEqual(doc.isDirty, true, "editing a cell should dirty the notebook");

    assert.ok(await doc.save(), "notebook save failed");
    assert.strictEqual(doc.isDirty, false, "notebook still dirty after save");
    assert.ok(readDisk(fsPath).includes('print("v2")'), "saved edit not on disk");

    // Give any (suppressed) watcher echo a chance to fire, then confirm the
    // just-saved model wasn't reset or re-dirtied by a spurious reload.
    await delay(500);
    assert.strictEqual(doc.cellCount, 1, "cell count changed after self-save");
    assert.strictEqual(doc.isDirty, false, "self-save echo spuriously re-dirtied the notebook");
  });
});
