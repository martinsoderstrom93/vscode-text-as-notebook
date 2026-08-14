import { describe, expect, it } from "vitest";

import { serializePercent, toPortableNotebook, type Notebook } from "../../src/core/index.js";

describe("toPortableNotebook", () => {
  it("strips the notebook-level text_as_notebook stash", () => {
    const notebook: Notebook = {
      nbformat: 4,
      nbformat_minor: 5,
      metadata: { text_as_notebook: { header: ["#!/usr/bin/env python"] } },
      cells: [],
    };
    expect(toPortableNotebook(notebook).metadata).toEqual({});
  });

  it("leaves other notebook-level metadata untouched", () => {
    const notebook: Notebook = {
      nbformat: 4,
      nbformat_minor: 5,
      metadata: { text_as_notebook: { crlf: true }, kernelspec: { name: "python3" } },
      cells: [],
    };
    expect(toPortableNotebook(notebook).metadata).toEqual({ kernelspec: { name: "python3" } });
  });

  it("strips each cell's text_as_notebook stash but keeps jupytext-standard keys", () => {
    const notebook: Notebook = {
      nbformat: 4,
      nbformat_minor: 5,
      metadata: {},
      cells: [
        {
          cell_type: "code",
          source: "x = 1",
          metadata: {
            text_as_notebook: { marker: "# %%" },
            lines_to_next_cell: 2,
            run_control: { frozen: true },
          },
          outputs: [],
          execution_count: null,
        },
      ],
    };
    expect(toPortableNotebook(notebook).cells[0]!.metadata).toEqual({
      lines_to_next_cell: 2,
      run_control: { frozen: true },
    });
  });

  it("does not mutate the input notebook", () => {
    const notebook: Notebook = {
      nbformat: 4,
      nbformat_minor: 5,
      metadata: { text_as_notebook: {} },
      cells: [{ cell_type: "code", source: "x = 1", metadata: { text_as_notebook: { implicit: true } } }],
    };
    toPortableNotebook(notebook);
    expect(notebook.metadata.text_as_notebook).toEqual({});
    expect(notebook.cells[0]!.metadata.text_as_notebook).toEqual({ implicit: true });
  });
});

// Task #11: a native File ▸ Save As on an open `pynb:` notebook (or copy-pasting
// its cells) leaks a real `.ipynb` that still carries the `text_as_notebook`
// stash. The 2a convert command (convertCommands.ts) must run this leaked
// notebook through toPortableNotebook before serializing, or the stash's traps
// fire. These tests lock in that fix at the core level.
describe("toPortableNotebook rescues a leaked stash before 2a serialization", () => {
  function leakedFromHeaderNotebook(): Notebook {
    return {
      nbformat: 4,
      nbformat_minor: 5,
      metadata: {},
      cells: [
        // A raw cell peeled from header content (H3-4e): valid only while paired
        // with the notebook-level header stash, but Save As stranded it here.
        { cell_type: "raw", source: "title: My notes", metadata: { text_as_notebook: { from_header: true } } },
        { cell_type: "code", source: "x = 1", metadata: {}, outputs: [], execution_count: null },
      ],
    };
  }

  it("serializePercent silently drops a leaked from_header cell (the trap)", () => {
    // Its content ("title: My notes") is nowhere in the output — cell loss.
    expect(serializePercent(leakedFromHeaderNotebook())).toBe("# %%\nx = 1\n");
  });

  it("keeps the cell as a normal cell once the stash is stripped", () => {
    expect(serializePercent(toPortableNotebook(leakedFromHeaderNotebook()))).toBe(
      ["# %% [raw]", "# title: My notes", "", "# %%", "x = 1", ""].join("\n"),
    );
  });

  it("keeps kernelspec through the strip so 2a still synthesizes a #7 header", () => {
    const leaked: Notebook = {
      nbformat: 4,
      nbformat_minor: 5,
      metadata: {
        kernelspec: { name: "python3", display_name: "Python 3" },
        // A leaked notebook-level stash — here an (empty) header block that,
        // left in place, would be emitted verbatim and suppress #7 synthesis.
        text_as_notebook: { header: ["# ---", "# ---"] },
      },
      cells: [
        { cell_type: "code", source: "x = 1", metadata: { text_as_notebook: { marker: "# %%" } }, outputs: [], execution_count: null },
      ],
    };
    const portable = toPortableNotebook(leaked);
    expect(portable.metadata).toEqual({ kernelspec: { name: "python3", display_name: "Python 3" } });
    // With the stash gone, synthesizeHeader rebuilds a header from the surviving
    // kernelspec instead of replaying the stale empty one.
    const text = serializePercent(portable, { synthesizeHeader: true });
    expect(text).toContain("# ---");
    expect(text).toContain("#   kernelspec:");
    expect(text).toContain("#     name: python3");
  });
});
