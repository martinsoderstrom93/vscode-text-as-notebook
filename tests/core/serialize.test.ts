import { describe, expect, it } from "vitest";

import { serializePercent, type Notebook, type NotebookCell } from "../../src/core/index.js";

function notebook(cells: NotebookCell[]): Notebook {
  return { nbformat: 4, nbformat_minor: 5, metadata: {}, cells };
}

function codeCell(source: string | string[], metadata = {}): NotebookCell {
  return { cell_type: "code", source, metadata, outputs: [], execution_count: null };
}

describe("serializePercent for notebooks born in the UI (no stash)", () => {
  it("writes canonical markers", () => {
    const text = serializePercent(
      notebook([
        { cell_type: "markdown", source: "# Title\nProse.", metadata: {} },
        codeCell("x = 1"),
        { cell_type: "raw", source: "raw text", metadata: {} },
      ]),
    );
    expect(text).toBe(
      ["# %% [markdown]", "# # Title", "# Prose.", "", "# %%", "x = 1", "", "# %% [raw]", "# raw text", ""].join("\n"),
    );
  });

  it("accepts nbformat array sources", () => {
    const text = serializePercent(notebook([codeCell(["a = 1\n", "a"])]));
    expect(text).toBe("# %%\na = 1\na\n");
  });

  it("comments magics so the .py stays valid Python", () => {
    const text = serializePercent(notebook([codeCell("%matplotlib inline\n!ls\nx = 1")]));
    expect(text).toBe("# %%\n# %matplotlib inline\n# !ls\nx = 1\n");
  });

  it("escapes an existing magic comment one level deeper", () => {
    const text = serializePercent(notebook([codeCell("# %timeit f()\nf()")]));
    expect(text).toBe("# %%\n# # %timeit f()\nf()\n");
  });

  it("writes empty markdown lines as bare #", () => {
    const text = serializePercent(notebook([{ cell_type: "markdown", source: "a\n\nb", metadata: {} }]));
    expect(text).toBe("# %% [markdown]\n# a\n#\n# b\n");
  });

  it("emits only the marker for an empty cell", () => {
    expect(serializePercent(notebook([codeCell("")]))).toBe("# %%\n");
  });
});

describe("stash handling", () => {
  it("reproduces a stashed marker verbatim while the cell type matches", () => {
    const cell = codeCell("x = 1", {
      text_as_notebook: { marker: '# %% My title {"tags": ["a"]}' },
    });
    expect(serializePercent(notebook([cell]))).toBe('# %% My title {"tags": ["a"]}\nx = 1\n');
  });

  it("falls back to a canonical marker when the cell type changed", () => {
    const cell: NotebookCell = {
      cell_type: "markdown",
      source: "now prose",
      metadata: { text_as_notebook: { marker: "# %% Old title" } },
    };
    expect(serializePercent(notebook([cell]))).toBe("# %% [markdown]\n# now prose\n");
  });

  it("keeps an implicit first cell marker-less, but only in first position", () => {
    const implicit = codeCell("import os", { text_as_notebook: { implicit: true } });
    expect(serializePercent(notebook([implicit]))).toBe("import os\n");

    const moved = notebook([codeCell("first = 1"), codeCell("import os", { text_as_notebook: { implicit: true } })]);
    expect(serializePercent(moved)).toBe("# %%\nfirst = 1\n\n# %%\nimport os\n");
  });
});

describe("blank-line control", () => {
  it("honors lines_to_next_cell", () => {
    const text = serializePercent(
      notebook([codeCell("a = 1", { lines_to_next_cell: 2 }), codeCell("b = 2", { lines_to_next_cell: 0 }), codeCell("c = 3")]),
    );
    expect(text).toBe("# %%\na = 1\n\n\n# %%\nb = 2\n# %%\nc = 3\n");
  });
});
