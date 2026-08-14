import * as assert from "node:assert";
import * as vscode from "vscode";
import { asUint8Array } from "../../src/vscode/saveWithOutputsCommand.js";
import { cleanupTmp, closeAllEditors, makeTmpDir, openAsNotebook, waitFor, writeFile } from "../helpers.js";
import { selectAndRunAll, TestKernel } from "./kernelController.js";

// Select a kernel for an open pynb: notebook, execute a code cell,
// and assert a real stdout stream output + a populated execution count. Unlike
// integration/outputsSerialization.test.ts (synthetic, hand-authored outputs),
// these outputs are produced by a genuine ipykernel (see kernelController.ts).
describe("kernel arm: execute a cell, capture stdout and execution count", function () {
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

  it("runs print(...) and lands a stdout stream output with an execution order", async () => {
    const { fileUri, pynbUri } = writeFile(dir, "run.py", "# %%\nprint('hello from kernel')\n");
    await openAsNotebook(fileUri);
    const editor = await waitFor(
      () =>
        vscode.window.visibleNotebookEditors.find(
          (e) => e.notebook.uri.toString() === pynbUri.toString(),
        ),
      "the pynb: notebook editor to open",
    );

    await selectAndRunAll(kernel, editor);

    const cell = editor.notebook.cellAt(0);
    const streamText = cell.outputs
      .flatMap((o) => o.items)
      .filter((i) => i.mime === "application/vnd.code.notebook.stdout")
      .map((i) => new TextDecoder().decode(asUint8Array(i.data)))
      .join("");
    assert.ok(streamText.includes("hello from kernel"), `no stdout stream output: ${streamText}`);
    assert.strictEqual(
      typeof cell.executionSummary?.executionOrder,
      "number",
      "execution count was not populated by the kernel run",
    );
    assert.ok((cell.executionSummary?.executionOrder ?? 0) > 0, "execution order should be positive");
  });
});
