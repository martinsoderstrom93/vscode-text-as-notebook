import * as assert from "node:assert";
import * as vscode from "vscode";
import { asUint8Array } from "../../src/vscode/saveWithOutputsCommand.js";
import { cleanupTmp, closeAllEditors, makeTmpDir, openAsNotebook, waitFor, writeFile } from "../helpers.js";
import { selectAndRunAll, TestKernel } from "./kernelController.js";

// A rich display output (text/html repr) and an error/traceback
// output, both from a genuine ipykernel run.
const SOURCE = [
  "# %%",
  "from IPython.display import HTML",
  "HTML('<b>bold</b>')",
  "",
  "# %%",
  "raise ValueError('boom')",
  "",
].join("\n");

function decode(item: vscode.NotebookCellOutputItem): string {
  return new TextDecoder().decode(asUint8Array(item.data));
}

describe("kernel arm: rich display_data and error outputs", function () {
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

  it("captures a text/html repr and an error output with a traceback", async () => {
    const { fileUri, pynbUri } = writeFile(dir, "rich.py", SOURCE);
    await openAsNotebook(fileUri);
    const editor = await waitFor(
      () =>
        vscode.window.visibleNotebookEditors.find(
          (e) => e.notebook.uri.toString() === pynbUri.toString(),
        ),
      "the pynb: notebook editor to open",
    );

    await selectAndRunAll(kernel, editor);

    // Rich HTML repr on the first cell.
    const htmlItems = editor.notebook
      .cellAt(0)
      .outputs.flatMap((o) => o.items)
      .filter((i) => i.mime === "text/html");
    assert.ok(htmlItems.length > 0, "no text/html output produced for the HTML repr");
    assert.ok(
      htmlItems.some((i) => decode(i).includes("<b>bold</b>")),
      "text/html output did not carry the rendered markup",
    );

    // Error + traceback on the second cell.
    const errorItems = editor.notebook
      .cellAt(1)
      .outputs.flatMap((o) => o.items)
      .filter((i) => i.mime === "application/vnd.code.notebook.error");
    assert.ok(errorItems.length > 0, "no error output produced for the raising cell");
    const err = JSON.parse(decode(errorItems[0]!)) as { name?: string; stack?: string };
    assert.strictEqual(err.name, "ValueError", `unexpected error name: ${err.name}`);
    assert.ok((err.stack ?? "").includes("boom"), "traceback did not include the error message");
  });
});
