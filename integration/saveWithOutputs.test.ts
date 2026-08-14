import * as assert from "node:assert";
import * as vscode from "vscode";
import { cleanupTmp, closeAllEditors, hasTabFor, makeTmpDir, openAsNotebook, readDisk, waitFor, withStubbedWindow, writeFile } from "./helpers.js";
import { writeNotebookWithOutputs } from "../src/vscode/saveWithOutputsCommand.js";

// Save the open pynb: notebook as a real .ipynb with outputs. The earlier
// untitled + native-Save-As approach opened the
// dialog but never wrote to disk (and, being native, was untestable). The fix is
// a showSaveDialog (stubbable) + file-backed save, so the whole command is now
// driven end to end here — closing the previous coverage gap.
describe("save notebook with outputs", () => {
  let dir: string;
  beforeEach(() => (dir = makeTmpDir()));
  afterEach(async () => {
    await closeAllEditors();
    cleanupTmp(dir);
  });

  interface IpynbCell {
    cell_type: string;
    execution_count?: number | null;
    outputs?: Array<Record<string, unknown>>;
  }

  it("writes the cell source and keeps the kernelspec in the saved .ipynb", async () => {
    // Render-free (no outputs): this box's headless webview cannot create output
    // renderers. That constrains what this suite can assert here — with outputs
    // the save crashes headless, and *without* outputs a synthetic cell's
    // authored executionSummary does not survive openNotebookDocument on Windows.
    // So execution_count RESTORE is covered by the kernel arm over *real*
    // executed outputs (integration/kernel/saveWithRealOutputs.test.ts); here we
    // assert the platform-agnostic bits: cell source and kernelspec restore.
    const cell = new vscode.NotebookCellData(vscode.NotebookCellKind.Code, 'print("hello world")', "python");
    const sourceData = new vscode.NotebookData([cell]);
    sourceData.metadata = { kernelspec: { name: "python3", display_name: "Python 3", language: "python" } };
    const source = await vscode.workspace.openNotebookDocument("jupyter-notebook", sourceData);

    const dest = vscode.Uri.file(`${dir}/out.ipynb`);
    await writeNotebookWithOutputs(source, dest);

    const saved = JSON.parse(readDisk(dest.fsPath)) as { cells: IpynbCell[]; metadata: { kernelspec?: { name?: string } } };
    const cell0 = saved.cells[0];
    assert.ok(cell0, "no cell written");
    assert.ok(JSON.stringify(cell0).includes("hello world"), "cell source not written");
    assert.strictEqual(saved.metadata.kernelspec?.name, "python3", "kernelspec (kernel choice) lost");
  });

  it("saves the open pynb: notebook (with its header kernelspec) via showSaveDialog, source untouched", async () => {
    // A header'd .py so the production path carries a real kernelspec.
    // through the save — the notebook model, not a synthetic flat metadata bag.
    const HEADERED = [
      "# ---",
      "# jupyter:",
      "#   kernelspec:",
      "#     display_name: Python 3",
      "#     language: python",
      "#     name: python3",
      "# ---",
      "",
      "# %%",
      "print(1)",
      "",
    ].join("\n");
    const { fileUri, pynbUri } = writeFile(dir, "live.py", HEADERED);
    await openAsNotebook(fileUri);
    await waitFor(() => hasTabFor(pynbUri), "notebook to open");

    const dest = vscode.Uri.file(`${dir}/live-out.ipynb`);
    await withStubbedWindow(
      "showSaveDialog",
      (async () => dest) as typeof vscode.window.showSaveDialog,
      async () => {
        await vscode.commands.executeCommand("textAsNotebook.saveNotebookWithOutputs", pynbUri);
      },
    );

    await waitFor(() => hasTabFor(dest), "saved .ipynb to open");
    const saved = JSON.parse(readDisk(dest.fsPath)) as { cells: IpynbCell[]; metadata: { kernelspec?: { name?: string } } };
    assert.ok(JSON.stringify(saved.cells).includes("print(1)"), "cell source not written");
    assert.strictEqual(saved.metadata.kernelspec?.name, "python3", "header kernelspec lost from the saved .ipynb");
    // The original pynb: notebook tab is still open (not closed/redirected).
    assert.ok(hasTabFor(pynbUri), "source notebook tab was disturbed");
  });

  it("writes nothing when the save dialog is cancelled", async () => {
    const { fileUri, pynbUri } = writeFile(dir, "cancel.py", "# %%\nprint(1)\n");
    await openAsNotebook(fileUri);
    await waitFor(() => hasTabFor(pynbUri), "notebook to open");

    const dest = vscode.Uri.file(`${dir}/never.ipynb`);
    await withStubbedWindow(
      "showSaveDialog",
      (async () => undefined) as typeof vscode.window.showSaveDialog,
      async () => {
        await vscode.commands.executeCommand("textAsNotebook.saveNotebookWithOutputs", pynbUri);
      },
    );

    assert.ok(!hasTabFor(dest), "a tab opened despite cancel");
    assert.throws(() => readDisk(dest.fsPath), "a file was written despite cancel");
  });
});
