import * as assert from "node:assert";
import * as vscode from "vscode";
import { writeNotebookWithOutputs } from "../../src/vscode/saveWithOutputsCommand.js";
import {
  cleanupTmp,
  closeAllEditors,
  makeTmpDir,
  openAsNotebook,
  readDisk,
  waitFor,
  writeFile,
} from "../helpers.js";
import { selectAndRunAll, TestKernel } from "./kernelController.js";

// Run cells to produce a stream, a rich display, and an error output, then
// exercise the save-with-outputs path on
// genuinely-executed outputs (not the synthetic ones in
// integration/outputsSerialization.test.ts). Part 1 drives the file-backed
// writer end to end — real outputs AND restored execution_count land on disk;
// part 2 proves the platform serializer maps real outputs to nbformat by
// executing on a *file-backed* .ipynb and saving it to disk.
const CELLS = [
  "print('hello from kernel')",
  "from IPython.display import HTML\nHTML('<b>bold</b>')",
  "raise ValueError('boom')",
];
const PERCENT_SOURCE = `${CELLS.map((c) => `# %%\n${c}`).join("\n\n")}\n`;

const SEED_IPYNB = JSON.stringify({
  cells: CELLS.map((code) => ({
    cell_type: "code",
    execution_count: null,
    metadata: {},
    source: code.split("\n").map((l, i, a) => (i === a.length - 1 ? l : `${l}\n`)),
    outputs: [],
  })),
  metadata: {},
  nbformat: 4,
  nbformat_minor: 5,
});

describe("kernel arm: save-with-outputs over real executed outputs", function () {
  this.timeout(120000);

  let dir: string;
  let kernel: TestKernel;

  before(() => {
    kernel = new TestKernel();
  });
  after(() => {
    kernel.dispose();
  });
  beforeEach(() => {
    dir = makeTmpDir();
  });
  afterEach(async () => {
    await closeAllEditors();
    cleanupTmp(dir);
  });

  it("saves real stream/html/error outputs and restored execution_count to disk", async () => {
    const { fileUri, pynbUri } = writeFile(dir, "toSave.py", PERCENT_SOURCE);
    await openAsNotebook(fileUri);
    const editor = await waitFor(
      () =>
        vscode.window.visibleNotebookEditors.find(
          (e) => e.notebook.uri.toString() === pynbUri.toString(),
        ),
      "the pynb: notebook editor to open",
    );
    await selectAndRunAll(kernel, editor);

    const dest = vscode.Uri.file(`${dir}/toSave-out.ipynb`);
    await writeNotebookWithOutputs(editor.notebook, dest);

    const saved = JSON.parse(readDisk(dest.fsPath)) as {
      cells: Array<{ cell_type: string; execution_count: number | null; outputs?: unknown[] }>;
    };
    const flat = JSON.stringify(saved.cells.map((c) => c.outputs ?? []));
    assert.ok(flat.includes("hello from kernel"), "stdout output lost on disk");
    assert.ok(flat.includes("<b>bold</b>"), "text/html output lost on disk");
    assert.ok(flat.includes("ValueError") || flat.includes("boom"), "error output lost on disk");

    // execution_count was dropped by replaceCells and restored from the live cells.
    const codeCounts = saved.cells.filter((c) => c.cell_type === "code").map((c) => c.execution_count);
    assert.ok(
      codeCounts.every((n) => typeof n === "number"),
      `an execution_count was not restored on disk: ${codeCounts.join(",")}`,
    );
  });

  it("serializes real executed outputs to nbformat through a file-backed save", async () => {
    const { fsPath, fileUri } = writeFile(dir, "executed.ipynb", SEED_IPYNB);
    const doc = await vscode.workspace.openNotebookDocument(fileUri);
    const editor = await vscode.window.showNotebookDocument(doc);
    await selectAndRunAll(kernel, editor);

    assert.ok(await doc.save(), "file-backed save failed");
    const saved = JSON.parse(readDisk(fsPath)) as {
      cells: Array<{ execution_count: number | null; outputs?: unknown[] }>;
    };
    const flat = JSON.stringify(saved.cells.map((c) => c.outputs ?? []));
    assert.ok(flat.includes("hello from kernel"), "serialized nbformat dropped the stream output");
    assert.ok(flat.includes("<b>bold</b>"), "serialized nbformat dropped the text/html output");
    assert.ok(flat.includes("ValueError"), "serialized nbformat dropped the error output");
    assert.ok(
      saved.cells.every((c) => typeof c.execution_count === "number"),
      `an execution_count was not written: ${saved.cells.map((c) => c.execution_count).join(",")}`,
    );
  });
});
