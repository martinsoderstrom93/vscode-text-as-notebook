import * as assert from "node:assert";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import {
  cleanupTmp,
  closeAllEditors,
  delay,
  folderGone,
  hasTabFor,
  makeTmpDir,
  notebookDocFor,
  openAsNotebook,
  pynbUriFor,
  readDisk,
  setCellText,
  waitFor,
  withStubbedWindow,
  writeFile,
} from "./helpers.js";
import { writeNotebookWithOutputs } from "../src/vscode/saveWithOutputsCommand.js";

type Files = Record<string, string>;

// Ways a command or save could lose or change what is in a user's file.
describe("file safety", () => {
  let dir: string;
  beforeEach(() => (dir = makeTmpDir()));
  afterEach(async () => {
    // Leave nothing unsaved: closing would wait for an answer to a dialog.
    for (const doc of vscode.workspace.notebookDocuments.filter((d) => d.isDirty)) {
      await vscode.window.showNotebookDocument(doc);
      await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
    }
    await closeAllEditors();
    cleanupTmp(dir);
  });

  /** Every file under the test folder, by relative path. */
  function files(): Files {
    const names = fs.readdirSync(dir, { recursive: true }) as string[];
    return Object.fromEntries(
      names
        .filter((name) => fs.statSync(path.join(dir, name)).isFile())
        .map((name) => [name.replaceAll("\\", "/"), fs.readFileSync(path.join(dir, name), "latin1")]),
    );
  }

  async function open(name: string, content: string | Buffer): Promise<{ fileUri: vscode.Uri; doc: vscode.NotebookDocument }> {
    const fsPath = path.join(dir, name);
    fs.writeFileSync(fsPath, content);
    const fileUri = vscode.Uri.file(fsPath);
    await openAsNotebook(fileUri);
    return { fileUri, doc: await waitFor(() => notebookDocFor(pynbUriFor(fileUri)), `${name} to open`) };
  }

  /** Collect error messages shown while `body` runs. */
  async function errorsDuring(body: () => Promise<unknown>): Promise<string[]> {
    const errors: string[] = [];
    await withStubbedWindow(
      "showErrorMessage",
      (async (message: string) => void errors.push(message)) as unknown as typeof vscode.window.showErrorMessage,
      body,
    );
    return errors;
  }

  describe("files that are not UTF-8", () => {
    const LATIN1 = Buffer.from("# coding: latin-1\n# %%\nname = 'Åsa'\n\n# +\nx = 1\n", "latin1");

    it("refuses to open one, and explains the way out", async () => {
      const fsPath = path.join(dir, "old.py");
      fs.writeFileSync(fsPath, LATIN1);
      const uri = vscode.Uri.file(fsPath);
      const errors = await errorsDuring(() => openAsNotebook(uri));

      assert.strictEqual(errors.length, 1);
      assert.match(errors[0]!, /old\.py is not saved as UTF-8.*Reopen with Encoding.*"coding: latin-1"/s);
      assert.ok(!hasTabFor(pynbUriFor(uri)), "a notebook opened anyway");
      assert.deepStrictEqual(fs.readFileSync(fsPath), LATIN1);
    });

    it("does not serve one through the notebook file system either", async () => {
      const fsPath = path.join(dir, "old.md");
      fs.writeFileSync(fsPath, Buffer.from("Åsa\n", "latin1"));
      await errorsDuring(() =>
        assert.rejects(Promise.resolve(vscode.workspace.fs.readFile(pynbUriFor(vscode.Uri.file(fsPath))))),
      );
    });

    for (const command of ["convertToIpynb", "convertToPercentMarkers"]) {
      it(`${command} refuses one`, async () => {
        const fsPath = path.join(dir, "old.py");
        fs.writeFileSync(fsPath, LATIN1);
        const errors = await errorsDuring(() =>
          withStubbedWindow("showWarningMessage", (async () => "Convert") as never, async () => {
            await vscode.commands.executeCommand(`textAsNotebook.${command}`, vscode.Uri.file(fsPath));
          }),
        );
        assert.match(errors[0] ?? "", /not saved as UTF-8/);
        assert.deepStrictEqual(files(), { "old.py": LATIN1.toString("latin1") });
      });
    }
  });

  it("keeps a byte order mark and mixed line endings on save", async () => {
    const { doc } = await open("mixed.py", "\uFEFF# %%\r\na = 1\nb = 2\r\n\r\n# %%\nx = 1\n");
    await setCellText(doc, 1, "x = 2");
    assert.ok(await doc.save());
    assert.strictEqual(readDisk(path.join(dir, "mixed.py")), "\uFEFF# %%\r\na = 1\nb = 2\r\n\r\n# %%\nx = 2\n");
  });

  it("does not add cell languages when the header has a title and a kernel", async () => {
    const text = (value: number) =>
      "---\ntitle: T\njupyter:\n  kernelspec:\n    display_name: Python 3\n    language: python\n    name: python3\n---\n\n" +
      "```python\nx = " + value + "\n```\n\n```python\ny = 1\n```\n";
    const { doc } = await open("titled.md", text(1));
    await setCellText(doc, 1, "x = 2");
    assert.ok(await doc.save());
    assert.strictEqual(files()["titled.md"], text(2));
  });

  it("does not write text into an .ipynb chosen with File > Save As", async () => {
    const { fileUri } = writeFile(dir, "other.ipynb", "{}");
    const { doc } = await open("nb.py", "# %%\nx = 1\n");
    const bytes = await vscode.workspace.fs.readFile(doc.uri);
    await assert.rejects(Promise.resolve(vscode.workspace.fs.writeFile(pynbUriFor(fileUri), bytes)), /with Outputs/);
    assert.strictEqual(files()["other.ipynb"], "{}");
  });

  it("does not overwrite an outside edit made while the notebook has unsaved changes", async () => {
    const { doc } = await open("shared.py", "# %%\nx = 1\n");
    await setCellText(doc, 0, "x = 'mine'");
    writeFile(dir, "shared.py", "# %%\nx = 'theirs, and longer'\n");
    assert.strictEqual(await doc.save(), false);
    assert.strictEqual(files()["shared.py"], "# %%\nx = 'theirs, and longer'\n");
  });

  it("can save a notebook whose folder was deleted", async () => {
    fs.mkdirSync(path.join(dir, "gone"));
    const { doc } = await open("gone/nb.py", "# %%\nx = 1\n");
    await setCellText(doc, 0, "x = 2");
    fs.rmSync(path.join(dir, "gone"), { recursive: true });
    await folderGone(path.join(dir, "gone"));
    assert.ok(await doc.save(), "save failed");
    assert.deepStrictEqual(files(), { "gone/nb.py": "# %%\nx = 2\n" });
  });

  describe("renaming with unsaved edits", () => {
    /** Rename, and wait until the edits are at the `arrived` paths. */
    async function rename(from: string, to: string, arrived: string[]): Promise<string[]> {
      return errorsDuring(async () => {
        const edit = new vscode.WorkspaceEdit();
        edit.renameFile(vscode.Uri.file(path.join(dir, from)), vscode.Uri.file(path.join(dir, to)));
        assert.ok(await vscode.workspace.applyEdit(edit));
        for (const name of arrived) await waitFor(() => docAt(name)?.isDirty, `the edits to arrive at ${name}`);
        await delay(500);
      });
    }
    const docAt = (name: string) => notebookDocFor(pynbUriFor(vscode.Uri.file(path.join(dir, name))));
    const mkdir = (name: string) => fs.mkdirSync(path.join(dir, name));

    it("keeps mixed line endings when they are saved", async () => {
      const { doc } = await open("old.py", "# %%\r\na = 1\nb = 2\n\n# %%\nx = 1\n");
      await setCellText(doc, 1, "x = 2");
      assert.deepStrictEqual(await rename("old.py", "new.py", ["new.py"]), []);
      assert.ok(await docAt("new.py")!.save());
      assert.deepStrictEqual(files(), { "new.py": "# %%\r\na = 1\nb = 2\n\n# %%\nx = 2\n" });
    });

    it("moves every notebook in a renamed folder, and leaves no old folder", async () => {
      mkdir("a");
      const text = "# %%\nx = 1\n";
      for (const name of ["one.py", "two.py"]) await setCellText((await open(`a/${name}`, text)).doc, 0, `x = "${name}"`);
      assert.deepStrictEqual(await rename("a", "b", ["b/one.py", "b/two.py"]), []);
      assert.deepStrictEqual(files(), { "b/one.py": text, "b/two.py": text });
      for (const name of ["one.py", "two.py"]) {
        assert.strictEqual(docAt(`b/${name}`)!.cellAt(0).document.getText(), `x = "${name}"`);
        assert.ok(!hasTabFor(pynbUriFor(vscode.Uri.file(path.join(dir, "a", name)))), "the old tab is still open");
      }
      assert.ok(!fs.existsSync(path.join(dir, "a")), "the old folder came back");
    });

    it("still moves the others when one file is missing", async () => {
      mkdir("a");
      const missing = await open("a/missing.py", "# %%\nx = 1\n");
      await setCellText(missing.doc, 0, "x = 2");
      await setCellText((await open("a/nb.py", "# %%\ny = 1\n")).doc, 0, "y = 2");
      fs.rmSync(missing.fileUri.fsPath);
      const errors = await rename("a", "b", ["b/nb.py"]);
      assert.match(errors[0] ?? "", /could not reopen .*missing\.py/);
      assert.ok(missing.doc.isDirty, "the unsaved edits were dropped");
    });

    it("refuses to save over an outside edit made after the rename", async () => {
      const { doc } = await open("old.py", "# %%\nx = 1\n");
      await setCellText(doc, 0, "x = 2");
      assert.deepStrictEqual(await rename("old.py", "new.py", ["new.py"]), []);
      writeFile(dir, "new.py", "# %%\nx = 'newer'\n");
      await docAt("new.py")!.save().then(undefined, () => false);
      assert.deepStrictEqual(files(), { "new.py": "# %%\nx = 'newer'\n" });
    });
  });

  describe("conversions", () => {
    it("asks to save unsaved text before converting to .ipynb", async () => {
      const { fileUri } = writeFile(dir, "dirty.py", "# %%\nx = 1\n");
      const editor = await vscode.window.showTextDocument(fileUri);
      await editor.edit((builder) => builder.insert(new vscode.Position(1, 0), "unsaved = 1\n"));
      await withStubbedWindow("showWarningMessage", (async () => "Save and Convert") as never, async () => {
        await vscode.commands.executeCommand("textAsNotebook.convertToIpynb", fileUri);
      });
      assert.ok(files()["dirty.ipynb"]?.includes("unsaved = 1"), "the unsaved line is missing from the .ipynb");
    });

    it("asks to save an unsaved notebook before converting to .ipynb, and stops if declined", async () => {
      const { fileUri, doc } = await open("dirty.py", "# %%\nx = 1\n");
      await setCellText(doc, 0, "x = 2");
      await withStubbedWindow("showWarningMessage", (async () => undefined) as never, async () => {
        await vscode.commands.executeCommand("textAsNotebook.convertToIpynb", fileUri);
      });
      assert.deepStrictEqual(files(), { "dirty.py": "# %%\nx = 1\n" });
    });

    it("does not convert markers over a change made while the question was open", async () => {
      const { fileUri } = writeFile(dir, "light.py", "# +\nx = 1\n");
      const errors = await errorsDuring(() =>
        withStubbedWindow(
          "showInformationMessage",
          (async () => {
            writeFile(dir, "light.py", "# +\nx = 'newer'\n");
            return "Convert to # %%";
          }) as never,
          () => openAsNotebook(fileUri),
        ),
      );
      assert.deepStrictEqual(files(), { "light.py": "# +\nx = 'newer'\n" });
      assert.match(errors[0] ?? "", /changed on disk/);
    });
  });

  describe("save with outputs", () => {
    const OLD_IPYNB = JSON.stringify({
      cells: [{ cell_type: "code", execution_count: null, metadata: {}, outputs: [], source: ["old"] }],
      metadata: {},
      nbformat: 4,
      nbformat_minor: 5,
    });

    function saveTo(doc: vscode.NotebookDocument, name: string, overwrite?: string): Promise<string[]> {
      return errorsDuring(() =>
        withStubbedWindow("showSaveDialog", (async () => vscode.Uri.file(path.join(dir, name))) as never, () =>
          withStubbedWindow("showWarningMessage", (async () => overwrite) as never, async () => {
            await vscode.commands.executeCommand("textAsNotebook.saveNotebookWithOutputs", doc.uri);
          }),
        ),
      );
    }
    const sources = (name: string) =>
      (JSON.parse(files()[name]!) as { cells: { source: string[] }[] }).cells.map((cell) => cell.source.join(""));

    it("saves twice to the same file while it stays open", async () => {
      const { doc } = await open("nb.py", "# %%\nx = 1\n");
      assert.deepStrictEqual(await saveTo(doc, "out.ipynb"), []);
      await delay(1000);
      await setCellText(doc, 0, "x = 'second'");
      assert.deepStrictEqual(await saveTo(doc, "out.ipynb"), []);
      assert.deepStrictEqual(sources("out.ipynb"), ["x = 'second'"]);
    });

    it("never writes to the text file itself", async () => {
      const text = "# %%\nx = 1\n";
      const { doc } = await open("nb.py", text);
      assert.deepStrictEqual(await saveTo(doc, "nb.py"), []);
      assert.strictEqual(files()["nb.py"], text);
      assert.deepStrictEqual(sources("nb.py.ipynb"), ["x = 1"]);
    });

    it("asks before replacing a file whose name it completed", async () => {
      const { doc } = await open("nb.py", "# %%\nx = 1\n");
      writeFile(dir, "out.ipynb", OLD_IPYNB);
      await saveTo(doc, "out", undefined);
      assert.strictEqual(files()["out.ipynb"], OLD_IPYNB);
    });

    it("refuses an .ipynb that is open with unsaved changes", async () => {
      const { fileUri } = writeFile(dir, "out.ipynb", OLD_IPYNB);
      await vscode.commands.executeCommand("vscode.openWith", fileUri, "jupyter-notebook");
      const target = await waitFor(() => notebookDocFor(fileUri), "the .ipynb to open");
      await setCellText(target, 0, "unsaved in the .ipynb");
      const { doc } = await open("nb.py", "# %%\nx = 1\n");

      const errors = await saveTo(doc, "out.ipynb");
      assert.match(errors[0] ?? "", /open with unsaved changes/);
      assert.strictEqual(files()["out.ipynb"], OLD_IPYNB);
      assert.strictEqual(target.cellAt(0).document.getText(), "unsaved in the .ipynb");
    });

    it("puts the old content back when saving fails halfway", async () => {
      const { doc } = await open("nb.py", "# %%\nx = 1\n");
      // No notebook editor handles .txt, so this fails after the file was emptied.
      const { fileUri } = writeFile(dir, "taken.txt", "precious\n");
      await assert.rejects(writeNotebookWithOutputs(doc, fileUri));
      await assert.rejects(writeNotebookWithOutputs(doc, vscode.Uri.file(path.join(dir, "new.txt"))));
      assert.deepStrictEqual(files(), { "nb.py": "# %%\nx = 1\n", "taken.txt": "precious\n" });
    });

    it("leaves the extension's own bookkeeping out of the .ipynb", async () => {
      const { doc } = await open("nb.py", "# ---\n# title: T\n# ---\n\n# %% [markdown] title\n# hi\n");
      await saveTo(doc, "out.ipynb");
      assert.ok(!files()["out.ipynb"]!.includes("text_as_notebook"));
    });
  });
});
