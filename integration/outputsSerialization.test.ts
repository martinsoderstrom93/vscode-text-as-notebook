import * as assert from "node:assert";
import * as vscode from "vscode";
import { cleanupTmp, closeAllEditors, makeTmpDir, readDisk, writeFile } from "./helpers.js";

// Saving an open notebook as a real .ipynb with outputs relies on one host-only
// fact, confirmed here: the platform
// jupyter serializer persists cell OUTPUTS + execution counts, so 2c is command
// wiring rather than a hand-rolled NotebookCellOutput->nbformat mapping. Kept as
// a regression guard — if a VS Code / ms-toolsai.jupyter update ever stops
// round-tripping outputs, this fails before the 2c command silently loses data.
// Two non-interactive halves establish the memo's chain without ever hitting the
// (native, undriveable) Save As dialog:
//   (1) openNotebookDocument('jupyter-notebook', data) keeps authored outputs +
//       executionSummary in the in-memory model.
//   (2) a file-backed save runs those through the serializer to real
//       outputs + execution_count on disk.

interface IpynbCell {
  cell_type: string;
  execution_count: number | null;
  outputs?: Array<Record<string, unknown>>;
}

const SEEDED_IPYNB = JSON.stringify({
  cells: [
    {
      cell_type: "code",
      execution_count: 7,
      metadata: {},
      source: ['print("hello world")'],
      outputs: [{ output_type: "stream", name: "stdout", text: ["hello world\n"] }],
    },
  ],
  metadata: {},
  nbformat: 4,
  nbformat_minor: 5,
});

describe("jupyter serializer persists outputs and execution counts", () => {
  let dir: string;

  beforeEach(() => {
    dir = makeTmpDir();
  });
  afterEach(async () => {
    await closeAllEditors();
    cleanupTmp(dir);
  });

  it("keeps authored outputs + executionSummary in the openNotebookDocument model", async () => {
    const cell = new vscode.NotebookCellData(vscode.NotebookCellKind.Code, 'print("hello world")', "python");
    cell.outputs = [
      new vscode.NotebookCellOutput([vscode.NotebookCellOutputItem.text("hello world\n", "text/plain")]),
    ];
    cell.executionSummary = { executionOrder: 7, success: true };

    const doc = await vscode.workspace.openNotebookDocument("jupyter-notebook", new vscode.NotebookData([cell]));
    const live = doc.cellAt(0);
    assert.strictEqual(live.outputs.length, 1, "outputs dropped from the in-memory model");
    assert.strictEqual(live.executionSummary?.executionOrder, 7, "executionOrder dropped from the in-memory model");
  });

  it("writes outputs + execution_count through a file-backed save", async () => {
    const { fsPath, fileUri } = writeFile(dir, "seeded.ipynb", SEEDED_IPYNB);

    const doc = await vscode.workspace.openNotebookDocument(fileUri);
    assert.strictEqual(doc.cellAt(0).executionSummary?.executionOrder, 7, "read: execution count lost");
    assert.ok(doc.cellAt(0).outputs.length >= 1, "read: outputs lost");

    // Dirty the doc (append a cell) so save actually re-serializes, then save —
    // file-backed, so no interactive dialog.
    const added = new vscode.NotebookCellData(vscode.NotebookCellKind.Markup, "# note", "markdown");
    const edit = new vscode.WorkspaceEdit();
    edit.set(fileUri, [vscode.NotebookEdit.insertCells(doc.cellCount, [added])]);
    assert.ok(await vscode.workspace.applyEdit(edit), "failed to append a cell");
    assert.ok(await doc.save(), "file-backed save failed");

    const saved = JSON.parse(readDisk(fsPath)) as { cells: IpynbCell[] };
    const cell0 = saved.cells[0];
    assert.ok(cell0, "no cell written");
    const flat = JSON.stringify(cell0.outputs ?? []);
    console.log("[serializer probe] on-disk cell0: execution_count=", cell0.execution_count, "| outputs=", flat);
    assert.ok(flat.includes("hello world"), `serializer dropped outputs: ${flat}`);
    assert.strictEqual(cell0.execution_count, 7, `serializer dropped execution_count: ${cell0.execution_count}`);
  });
});
