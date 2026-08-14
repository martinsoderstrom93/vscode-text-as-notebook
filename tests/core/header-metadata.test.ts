import { describe, expect, it } from "vitest";

import {
  parsePercent,
  serializePercent,
  toPortableNotebook,
  type Notebook,
} from "../../src/core/index.js";

/** A minimal notebook with a single code cell and the given notebook metadata. */
function notebookWith(metadata: Record<string, unknown>): Notebook {
  return {
    nbformat: 4,
    nbformat_minor: 5,
    metadata,
    cells: [{ cell_type: "code", source: "1 + 1", metadata: {}, outputs: [], execution_count: null }],
  };
}

// The header's `jupyter: {kernelspec, language_info}`
// is surfaced onto real notebook metadata so an opened notebook reflects the
// recorded kernel — without disturbing the verbatim-stash round trip.
describe("surfacing kernel metadata from the header (read)", () => {
  it("surfaces kernelspec onto notebook metadata", () => {
    const nb = parsePercent(
      ["# ---", "# jupyter:", "#   kernelspec:", "#     display_name: Python 3", "#     name: python3", "# ---", "", "# %%", "1 + 1", ""].join("\n"),
    );
    expect(nb.metadata.kernelspec).toEqual({ display_name: "Python 3", name: "python3" });
  });

  it("surfaces language_info too, incl. nested and non-string values", () => {
    const nb = parsePercent(
      [
        "# ---",
        "# jupyter:",
        "#   language_info:",
        "#     name: python",
        "#     version: 3",
        "#     codemirror_mode:",
        "#       name: ipython",
        "#       version: 3",
        "# ---",
        "",
        "# %%",
        "1 + 1",
        "",
      ].join("\n"),
    );
    expect(nb.metadata.language_info).toEqual({
      name: "python",
      version: 3,
      codemirror_mode: { name: "ipython", version: 3 },
    });
  });

  it("does not surface anything when the header has no jupyter section", () => {
    // Non-`jupyter:` content is peeled into a raw cell (H3-4e), not metadata.
    const nb = parsePercent(["# ---", "# title: My notebook", "# ---", "", "# %%", "1 + 1", ""].join("\n"));
    expect(nb.metadata.kernelspec).toBeUndefined();
    expect(nb.metadata.language_info).toBeUndefined();
    expect(nb.cells[0]!.cell_type).toBe("raw");
  });

  it("surfaces kernelspec while still peeling non-jupyter content into a raw cell", () => {
    const nb = parsePercent(
      ["# ---", "# title: Mixed", "# jupyter:", "#   kernelspec:", "#     name: python3", "# ---", "", "# %%", "1 + 1", ""].join("\n"),
    );
    expect(nb.metadata.kernelspec).toEqual({ name: "python3" });
    expect(nb.cells[0]!.cell_type).toBe("raw");
    expect(nb.cells[0]!.metadata.text_as_notebook?.from_header).toBe(true);
  });

  it("keeps the round trip byte-identical despite surfacing metadata", () => {
    const original = ["# ---", "# jupyter:", "#   kernelspec:", "#     name: python3", "# ---", "", "# %%", "1 + 1", ""].join("\n");
    const nb = parsePercent(original);
    expect(nb.metadata.kernelspec).toEqual({ name: "python3" });
    expect(serializePercent(nb)).toBe(original);
  });

  it("carries the surfaced kernelspec into a converted .ipynb (2b)", () => {
    const nb = parsePercent(["# ---", "# jupyter:", "#   kernelspec:", "#     name: python3", "# ---", "", "# %%", "1 + 1", ""].join("\n"));
    expect(toPortableNotebook(nb).metadata).toEqual({ kernelspec: { name: "python3" } });
  });
});

// The .ipynb->.py conversion command opts into
// synthesizing a jupyter header from notebook metadata. The live save path
// (no option) never does, so a headerless file stays headerless.
describe("synthesizing a header from kernel metadata (write, opt-in)", () => {
  it("writes a jupytext-style header in block layout", () => {
    const text = serializePercent(
      notebookWith({ kernelspec: { display_name: "Python 3", language: "python", name: "python3" } }),
      { synthesizeHeader: true },
    );
    expect(text).toBe(
      [
        "# ---",
        "# jupyter:",
        "#   kernelspec:",
        "#     display_name: Python 3",
        "#     language: python",
        "#     name: python3",
        "# ---",
        "",
        "# %%",
        "1 + 1",
        "",
      ].join("\n"),
    );
  });

  it("includes language_info when present", () => {
    const text = serializePercent(
      notebookWith({ kernelspec: { name: "python3" }, language_info: { name: "python", version: 3 } }),
      { synthesizeHeader: true },
    );
    expect(text).toContain("#   kernelspec:");
    expect(text).toContain("#   language_info:");
    expect(text).toContain("#     version: 3");
  });

  it("writes no header when there is no kernel metadata to carry", () => {
    const text = serializePercent(notebookWith({}), { synthesizeHeader: true });
    expect(text).toBe(["# %%", "1 + 1", ""].join("\n"));
  });

  it("never synthesizes on the default (live save) path, even with kernelspec", () => {
    const text = serializePercent(notebookWith({ kernelspec: { name: "python3" } }));
    expect(text).toBe(["# %%", "1 + 1", ""].join("\n"));
  });

  it("round-trips: a synthesized header re-parses to the same kernelspec", () => {
    const kernelspec = { display_name: "Python 3", language: "python", name: "python3" };
    const text = serializePercent(notebookWith({ kernelspec }), { synthesizeHeader: true });
    expect(parsePercent(text).metadata.kernelspec).toEqual(kernelspec);
  });
});

// An in-UI kernel change (a new `metadata.kernelspec`)
// is persisted back into the stashed header's `jupyter:` section instead of
// being silently lost — by extending the verbatim stash's "verbatim wins unless
// this specific thing was edited" rule to the two surfaced keys. The header is
// otherwise reproduced byte-for-byte (the corpus gate is untouched).
describe("persisting an in-UI kernel change into the header (write-back)", () => {
  const HEADER = [
    "# ---",
    "# jupyter:",
    "#   kernelspec:",
    "#     display_name: Python 3",
    "#     language: python",
    "#     name: python3",
    "# ---",
    "",
    "# %%",
    "x = 1",
    "",
  ].join("\n");

  // A non-jupyter `title:` line (peeled to a raw cell) plus a kernelspec.
  const MIXED = [
    "# ---",
    "# title: My notes",
    "# jupyter:",
    "#   kernelspec:",
    "#     display_name: Python 3",
    "#     name: python3",
    "# ---",
    "",
    "# %%",
    "x = 1",
    "",
  ].join("\n");

  it("writes a changed kernelspec back into the jupyter section", () => {
    const nb = parsePercent(HEADER);
    nb.metadata.kernelspec = { display_name: "Julia 1.10", language: "julia", name: "julia-1.10" };
    const lines = serializePercent(nb).split("\n");
    expect(lines).toContain("#     name: julia-1.10");
    expect(lines).toContain("#     display_name: Julia 1.10");
    expect(lines).toContain("#     language: julia");
    expect(lines).not.toContain("#     name: python3");
  });

  it("changes only the jupyter-section lines — pre/delimiters/non-jupyter stay byte-identical", () => {
    const nb = parsePercent(MIXED);
    nb.metadata.kernelspec = { display_name: "Python 3", name: "python3.11" };
    const orig = MIXED.split("\n");
    const out = serializePercent(nb).split("\n");
    // Everything up to and including `# jupyter:` is untouched…
    const jupIdx = orig.indexOf("# jupyter:");
    expect(out.slice(0, jupIdx + 1)).toEqual(orig.slice(0, jupIdx + 1));
    // …and everything from the closing `# ---` onward (delimiter + body) too.
    expect(out.slice(out.lastIndexOf("# ---"))).toEqual(orig.slice(orig.lastIndexOf("# ---")));
    // Only the kernelspec name line inside the section changed.
    expect(out).toContain("#     name: python3.11");
    expect(out).not.toContain("#     name: python3");
  });

  it("emits the header verbatim when the live kernelspec is unchanged (incl. reordered keys)", () => {
    const nb = parsePercent(HEADER);
    expect(serializePercent(nb)).toBe(HEADER);
    // A deep-equal object with different key order must still count as unchanged.
    nb.metadata.kernelspec = { name: "python3", language: "python", display_name: "Python 3" };
    expect(serializePercent(nb)).toBe(HEADER);
  });

  it("never injects a kernelspec the header didn't already have (live save)", () => {
    const noKernelspec = [
      "# ---",
      "# jupyter:",
      "#   jupytext:",
      "#     text_representation:",
      "#       extension: .py",
      "#       format_name: percent",
      "# ---",
      "",
      "# %%",
      "x = 1",
      "",
    ].join("\n");
    const nb = parsePercent(noKernelspec);
    expect(nb.metadata.kernelspec).toBeUndefined();
    // Simulate ms-toolsai.jupyter stamping a kernelspec on attach.
    nb.metadata.kernelspec = { name: "python3" };
    expect(serializePercent(nb)).toBe(noKernelspec);
  });

  it("leaves an invalid-YAML jupyter section verbatim (never rewrites it)", () => {
    const invalid = [
      "# ---",
      "# jupyter:",
      "#   kernelspec: {name: python3", // unbalanced brace → invalid YAML
      "# ---",
      "",
      "# %%",
      "x = 1",
      "",
    ].join("\n");
    const nb = parsePercent(invalid);
    expect(nb.metadata.kernelspec).toBeUndefined(); // nothing surfaced
    nb.metadata.kernelspec = { name: "python3.11" };
    expect(serializePercent(nb)).toBe(invalid);
  });

  it("writes a changed language_info back", () => {
    const src = ["# ---", "# jupyter:", "#   language_info:", "#     name: python", "#     version: 3", "# ---", "", "# %%", "x = 1", ""].join("\n");
    const nb = parsePercent(src);
    nb.metadata.language_info = { name: "python", version: 4 };
    const lines = serializePercent(nb).split("\n");
    expect(lines).toContain("#     version: 4");
    expect(lines).not.toContain("#     version: 3");
  });

  it("preserves a sibling jupytext config block when only kernelspec changes", () => {
    const withConfig = [
      "# ---",
      "# jupyter:",
      "#   jupytext:",
      "#     text_representation:",
      "#       extension: .py",
      "#       format_name: percent",
      "#       format_version: '1.3'",
      "#   kernelspec:",
      "#     display_name: Python 3",
      "#     name: python3",
      "# ---",
      "",
      "# %%",
      "x = 1",
      "",
    ].join("\n");
    const nb = parsePercent(withConfig);
    nb.metadata.kernelspec = { display_name: "Python 3", name: "python3.11" };
    const out = serializePercent(nb);
    // The jupytext block (incl. its quoted scalar) is reproduced byte-for-byte.
    expect(out).toContain(
      ["#   jupytext:", "#     text_representation:", "#       extension: .py", "#       format_name: percent", "#       format_version: '1.3'"].join("\n"),
    );
    expect(out.split("\n")).toContain("#     name: python3.11");
  });

  it("handles a peeled-raw-cell edit and a kernel change on the same header", () => {
    const nb = parsePercent(MIXED);
    nb.cells[0]!.source = "---\ntitle: Edited notes\n---"; // edit the peeled raw cell
    nb.metadata.kernelspec = { display_name: "Python 3", name: "python3.11" };
    const out = serializePercent(nb);
    expect(out).toContain("# title: Edited notes");
    expect(out.split("\n")).toContain("#     name: python3.11");
    expect(out).not.toContain("My notes");
  });

  it("round-trips: the rewritten header re-parses to the new kernelspec", () => {
    const nb = parsePercent(HEADER);
    const updated = { display_name: "Julia 1.10", language: "julia", name: "julia-1.10" };
    nb.metadata.kernelspec = updated;
    expect(parsePercent(serializePercent(nb)).metadata.kernelspec).toEqual(updated);
  });
});
