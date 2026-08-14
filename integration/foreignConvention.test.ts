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
  withStubbedWindow,
  writeFile,
} from "./helpers.js";

// A Databricks-format .py the core's detectForeignConvention recognizes.
const DATABRICKS = [
  "# Databricks notebook source",
  'print("a")',
  "",
  "# COMMAND ----------",
  "",
  'print("b")',
  "",
].join("\n");

// Legacy nbconvert markers (# In[n]:) and jupytext-light (# +/# -) — the other
// two conventions detectForeignConvention recognizes.
const LEGACY = ["# In[1]:", 'print("a")', "", "# In[2]:", 'print("b")', ""].join("\n");
const LIGHT = ["# +", 'print("a")', "# -", "", "# +", 'print("b")', "# -", ""].join("\n");

// The foreign-convention on-open dialog decision path —
// Convert rewrites in place, Open as-is leaves the file, Cancel doesn't open.
// The modal is driven by stubbing vscode.window.showInformationMessage.
describe("foreign-convention on-open dialog", () => {
  let dir: string;

  beforeEach(() => {
    dir = makeTmpDir();
  });
  afterEach(async () => {
    await closeAllEditors();
    cleanupTmp(dir);
  });

  it("Convert rewrites the file to # %% in place, then opens it", async () => {
    const { fileUri, pynbUri, fsPath } = writeFile(dir, "convert.py", DATABRICKS);

    await withStubbedWindow(
      "showInformationMessage",
      (async () => "Convert to # %%") as typeof vscode.window.showInformationMessage,
      () => openAsNotebook(fileUri),
    );

    await waitFor(() => notebookDocFor(pynbUri), "notebook to open after convert");
    const onDisk = readDisk(fsPath);
    assert.ok(onDisk.includes("# %%"), `file was not rewritten to # %%: ${onDisk}`);
    assert.ok(!onDisk.includes("# COMMAND"), `Databricks separators survived: ${onDisk}`);
  });

  it("Open as-is opens without changing the file", async () => {
    const { fileUri, pynbUri, fsPath } = writeFile(dir, "asis.py", DATABRICKS);

    await withStubbedWindow(
      "showInformationMessage",
      (async () => "Open as-is") as typeof vscode.window.showInformationMessage,
      () => openAsNotebook(fileUri),
    );

    await waitFor(() => notebookDocFor(pynbUri), "notebook to open as-is");
    assert.strictEqual(readDisk(fsPath), DATABRICKS, "file was modified despite Open as-is");
  });

  it("Cancel (dismissed) opens nothing", async () => {
    const { fileUri, pynbUri } = writeFile(dir, "cancel.py", DATABRICKS);

    await withStubbedWindow(
      "showInformationMessage",
      (async () => undefined) as typeof vscode.window.showInformationMessage,
      () => openAsNotebook(fileUri),
    );

    await delay(500);
    assert.strictEqual(notebookDocFor(pynbUri), undefined, "notebook opened despite Cancel");
  });

  // The Convert path for the other two recognized
  // conventions — legacy (# In[n]:) and jupytext-light (# +) — rewrites the
  // file in place, dropping the foreign markers, then opens it.
  it("Convert rewrites a legacy (# In[n]:) file in place, then opens it", async () => {
    const { fileUri, pynbUri, fsPath } = writeFile(dir, "legacy.py", LEGACY);

    await withStubbedWindow(
      "showInformationMessage",
      (async () => "Convert to # %%") as typeof vscode.window.showInformationMessage,
      () => openAsNotebook(fileUri),
    );

    await waitFor(() => notebookDocFor(pynbUri), "notebook to open after converting legacy markers");
    const onDisk = readDisk(fsPath);
    assert.ok(onDisk.includes("# %%"), `not rewritten to # %%: ${onDisk}`);
    assert.ok(!onDisk.includes("In["), `legacy In[] markers survived: ${onDisk}`);
  });

  it("Convert rewrites a jupytext-light (# +) file in place, then opens it", async () => {
    const { fileUri, pynbUri, fsPath } = writeFile(dir, "light.py", LIGHT);

    await withStubbedWindow(
      "showInformationMessage",
      (async () => "Convert to # %%") as typeof vscode.window.showInformationMessage,
      () => openAsNotebook(fileUri),
    );

    await waitFor(() => notebookDocFor(pynbUri), "notebook to open after converting light markers");
    const onDisk = readDisk(fsPath);
    assert.ok(onDisk.includes("# %%"), `not rewritten to # %%: ${onDisk}`);
    assert.ok(!/^\s*#\s*\+/m.test(onDisk), `light # + markers survived: ${onDisk}`);
  });

  // A markerless or already-# %% .py, and any .md,
  // must open silently. The dialog is a modal showInformationMessage that
  // resolves to "cancel" (undefined) here — so if it *did* fire, the open would
  // abort and the notebook would never appear. Asserting it opens AND the stub
  // was never hit pins down "no dialog" from both sides.
  async function assertOpensWithoutDialog(name: string, content: string): Promise<void> {
    const { fileUri, pynbUri } = writeFile(dir, name, content);
    let dialogShown = false;

    await withStubbedWindow(
      "showInformationMessage",
      (async () => {
        dialogShown = true;
        return undefined;
      }) as typeof vscode.window.showInformationMessage,
      () => openAsNotebook(fileUri),
    );

    await waitFor(() => notebookDocFor(pynbUri), `${name} to open with no dialog`);
    assert.strictEqual(dialogShown, false, `a foreign-convention dialog fired for ${name}`);
  }

  it("no dialog for a markerless .py — opens silently", () =>
    assertOpensWithoutDialog("plain.py", 'print("hello")\n'));

  it("no dialog for an already-# %% .py — opens silently", () =>
    assertOpensWithoutDialog("percent.py", "# %%\nprint(1)\n"));

  it("no dialog for a .md opened as a notebook (foreign conventions are .py-only)", () =>
    assertOpensWithoutDialog("doc.md", "```python\nprint(1)\n```\n"));
});
