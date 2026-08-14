import * as assert from "node:assert";
import * as vscode from "vscode";
import {
  cleanupTmp,
  closeAllEditors,
  makeTmpDir,
  notebookDocFor,
  openAsNotebook,
  readDisk,
  waitFor,
  writeFile,
} from "./helpers.js";

// A percent .py opened through the pynb: provider resolves as a real
// jupyter notebook document, and the provider round-trips bytes both ways.
describe("pynb: FileSystemProvider", () => {
  let dir: string;

  beforeEach(() => {
    dir = makeTmpDir();
  });
  afterEach(async () => {
    await closeAllEditors();
    cleanupTmp(dir);
  });

  it("transcodes percent .py to nbformat JSON when read over pynb:", async () => {
    const { pynbUri } = writeFile(dir, "read.py", '# %%\nprint("hi")\n');

    const bytes = await vscode.workspace.fs.readFile(pynbUri);
    const nb = JSON.parse(new TextDecoder().decode(bytes)) as {
      nbformat: number;
      cells: Array<{ cell_type: string; source: string[] | string }>;
    };

    assert.strictEqual(nb.nbformat, 4);
    assert.strictEqual(nb.cells.length, 1);
    assert.strictEqual(nb.cells[0]?.cell_type, "code");
    const source = Array.isArray(nb.cells[0]?.source) ? nb.cells[0].source.join("") : nb.cells[0]?.source;
    assert.ok(source?.includes('print("hi")'), `unexpected cell source: ${source}`);
  });

  it("writes edited notebook bytes back to percent text on disk", async () => {
    const { fsPath, pynbUri } = writeFile(dir, "write.py", '# %%\nprint("before")\n');

    const nb = JSON.parse(new TextDecoder().decode(await vscode.workspace.fs.readFile(pynbUri))) as {
      cells: Array<{ source: string[] }>;
    };
    nb.cells[0]!.source = ['print("after")'];
    await vscode.workspace.fs.writeFile(pynbUri, new TextEncoder().encode(JSON.stringify(nb)));

    const onDisk = readDisk(fsPath);
    assert.ok(onDisk.includes("# %%"), `disk file lost its percent marker: ${onDisk}`);
    assert.ok(onDisk.includes('print("after")'), `edit not written to disk: ${onDisk}`);
    assert.ok(!onDisk.includes('print("before")'), `stale content remained: ${onDisk}`);
  });

  it("opens a percent .py as a jupyter-notebook document via the open command", async () => {
    const { fileUri, pynbUri } = writeFile(dir, "open.py", '# %%\nprint(1)\n\n# %%\nprint(2)\n');

    await openAsNotebook(fileUri);

    const doc = await waitFor(() => notebookDocFor(pynbUri), "notebook document to open");
    assert.strictEqual(doc.notebookType, "jupyter-notebook");
    assert.strictEqual(doc.cellCount, 2);
  });
});
