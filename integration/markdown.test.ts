import * as assert from "node:assert";
import {
  cleanupTmp,
  closeAllEditors,
  makeTmpDir,
  notebookDocFor,
  openAsNotebook,
  waitFor,
  writeFile,
} from "./helpers.js";

// A markdown file opened as a notebook resolves as
// a *jupyter-notebook* document, not plain text — the one host-facing question
// the headless md work couldn't answer (does ms-toolsai.jupyter's serializer
// resolve for a pynb: URI whose path ends in .md/.markdown?). We pass
// openWith(…, 'jupyter-notebook') explicitly, so it should, exactly as for .py.
// Both .md and .markdown use the markdown transcoder.
const JUPYTEXT_MD = ["```python", 'print("hi")', "```", ""].join("\n");

describe("markdown opened as a notebook", () => {
  let dir: string;

  beforeEach(() => {
    dir = makeTmpDir();
  });
  afterEach(async () => {
    await closeAllEditors();
    cleanupTmp(dir);
  });

  for (const ext of ["md", "markdown"] as const) {
    it(`resolves a .${ext} file as a jupyter-notebook document`, async () => {
      const { fileUri, pynbUri } = writeFile(dir, `note.${ext}`, JUPYTEXT_MD);

      await openAsNotebook(fileUri);

      const doc = await waitFor(() => notebookDocFor(pynbUri), `.${ext} to open as a notebook`);
      assert.strictEqual(
        doc.notebookType,
        "jupyter-notebook",
        `.${ext} did not resolve as a jupyter-notebook document`,
      );
      assert.ok(doc.cellCount >= 1, "no cells parsed from the markdown");
    });
  }
});
