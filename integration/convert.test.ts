import * as assert from "node:assert";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import {
  cleanupTmp,
  closeAllEditors,
  makeTmpDir,
  readDisk,
  waitFor,
  withStubbedWindow,
  writeFile,
} from "./helpers.js";

// The one-shot conversion commands are driven for their *file effects* — a
// headless environment can't click the
// native menus, but the commands accept an explicit resource, and their modals
// (overwrite / drop-outputs / Convert) are the same driveable vscode.window
// prompts the other integration suites stub. The pure percent⇄nbformat mapping
// is unit-tested in tests/core; here we only assert the on-disk artifacts.

const PERCENT_PY = ["# %%", 'print("one")', "", "# %%", 'print("two")', ""].join("\n");
const JUPYTEXT_MD = ["```python", 'print("from md")', "```", ""].join("\n");

// Minimal nbformat-4 notebook (validateNbformatJson only requires nbformat===4
// and a cells array); one code cell so the resulting text has a real cell.
const IPYNB = JSON.stringify({
  cells: [{ cell_type: "code", execution_count: null, metadata: {}, source: ['print("from ipynb")'] }],
  metadata: {},
  nbformat: 4,
  nbformat_minor: 5,
});

// A Databricks-format .py detectForeignConvention recognizes, for the 2d command.
const DATABRICKS = [
  "# Databricks notebook source",
  'print("a")',
  "",
  "# COMMAND ----------",
  "",
  'print("b")',
  "",
].join("\n");

/** Answer the "…already exists. Overwrite it?" / "Convert…" modal with `label`. */
function stubWarning(label: string | undefined, body: () => Promise<void>): Promise<void> {
  return withStubbedWindow(
    "showWarningMessage",
    (async () => label) as typeof vscode.window.showWarningMessage,
    body,
  );
}

/** Decline the post-convert "…converted. [Open as Notebook]" info toast so the
 * awaited command resolves instead of hanging on an undismissed notification. */
function declineOpenOffer(body: () => Promise<void>): Promise<void> {
  return withStubbedWindow(
    "showInformationMessage",
    (async () => undefined) as typeof vscode.window.showInformationMessage,
    body,
  );
}

async function run(command: string, uri: vscode.Uri): Promise<void> {
  await vscode.commands.executeCommand(command, uri);
}

describe("conversion commands (file effects)", () => {
  let dir: string;

  beforeEach(() => {
    dir = makeTmpDir();
  });
  afterEach(async () => {
    await closeAllEditors();
    cleanupTmp(dir);
  });

  it("convertToIpynb writes a valid .ipynb sibling from a percent .py", async () => {
    const { fileUri } = writeFile(dir, "src.py", PERCENT_PY);
    const target = path.join(dir, "src.ipynb");

    await run("textAsNotebook.convertToIpynb", fileUri);

    await waitFor(() => fs.existsSync(target), "sibling .ipynb to be written");
    const nb = JSON.parse(readDisk(target)) as { nbformat: number; cells: unknown[] };
    assert.strictEqual(nb.nbformat, 4, "not nbformat 4");
    assert.strictEqual(nb.cells.length, 2, `expected 2 cells, got ${nb.cells.length}`);
  });

  it("convertToIpynb writes a valid .ipynb sibling from a markdown .md", async () => {
    const { fileUri } = writeFile(dir, "doc.md", JUPYTEXT_MD);
    const target = path.join(dir, "doc.ipynb");

    await run("textAsNotebook.convertToIpynb", fileUri);

    await waitFor(() => fs.existsSync(target), "sibling .ipynb from md");
    const nb = JSON.parse(readDisk(target)) as { nbformat: number; cells: unknown[] };
    assert.strictEqual(nb.nbformat, 4, "not nbformat 4");
    assert.ok(nb.cells.length >= 1, "no cells produced from the .md");
  });

  it("convertToIpynb honours the overwrite prompt: declining leaves the file intact", async () => {
    const { fileUri } = writeFile(dir, "clash.py", PERCENT_PY);
    const target = writeFile(dir, "clash.ipynb", "SENTINEL").fsPath;

    await stubWarning(undefined, () => run("textAsNotebook.convertToIpynb", fileUri));

    assert.strictEqual(readDisk(target), "SENTINEL", "declined overwrite still clobbered the file");
  });

  it("convertToIpynb honours the overwrite prompt: confirming rewrites the file", async () => {
    const { fileUri } = writeFile(dir, "clash2.py", PERCENT_PY);
    const target = writeFile(dir, "clash2.ipynb", "SENTINEL").fsPath;

    await stubWarning("Overwrite", () => run("textAsNotebook.convertToIpynb", fileUri));

    const nb = JSON.parse(readDisk(target)) as { nbformat: number };
    assert.strictEqual(nb.nbformat, 4, "confirmed overwrite did not rewrite to nbformat JSON");
  });

  it("convertToPercentScript writes a percent .py sibling from an .ipynb", async () => {
    const { fileUri } = writeFile(dir, "nb.ipynb", IPYNB);
    const target = path.join(dir, "nb.py");

    await stubWarning("Convert", () =>
      declineOpenOffer(() => run("textAsNotebook.convertToPercentScript", fileUri)),
    );

    await waitFor(() => fs.existsSync(target), "sibling .py from ipynb");
    const text = readDisk(target);
    assert.ok(text.includes("# %%"), `expected percent markers, got: ${text}`);
    assert.ok(!text.trimStart().startsWith("{"), "output looks like JSON, not percent text");
  });

  it("convertToMarkdownNotebook writes a markdown .md sibling from an .ipynb", async () => {
    const { fileUri } = writeFile(dir, "nb.ipynb", IPYNB);
    const target = path.join(dir, "nb.md");

    await stubWarning("Convert", () =>
      declineOpenOffer(() => run("textAsNotebook.convertToMarkdownNotebook", fileUri)),
    );

    await waitFor(() => fs.existsSync(target), "sibling .md from ipynb");
    const text = readDisk(target);
    assert.ok(text.includes("```"), `expected fenced markdown, got: ${text}`);
    assert.ok(!text.trimStart().startsWith("{"), "output looks like JSON, not markdown");
  });

  it("convertToPercentMarkers rewrites a foreign-convention .py to # %% in place", async () => {
    const { fileUri, fsPath } = writeFile(dir, "dbx.py", DATABRICKS);

    await stubWarning("Convert", () => run("textAsNotebook.convertToPercentMarkers", fileUri));

    const text = readDisk(fsPath);
    assert.ok(text.includes("# %%"), `file was not rewritten to # %%: ${text}`);
    assert.ok(!text.includes("# COMMAND"), `Databricks separators survived: ${text}`);
  });
});
