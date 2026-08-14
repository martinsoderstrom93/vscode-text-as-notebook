import { describe, expect, it } from "vitest";

import {
  parsePercent,
  serializePercent,
  sourceToLines,
  type Notebook,
  type NotebookCell,
} from "../../src/core/index.js";

function sourceText(cell: { source: string | string[] }): string {
  return sourceToLines(cell.source).join("\n");
}

function notebook(cells: NotebookCell[]): Notebook {
  return { nbformat: 4, nbformat_minor: 5, metadata: {}, cells };
}

function roundTrips(text: string): void {
  expect(serializePercent(parsePercent(text))).toBe(text);
}

// H3-4a — cell magics reconstructed from `# %% language="R"` marker metadata.
describe("H3-4a cell magics via marker metadata", () => {
  it("rebuilds the %%R magic line and uncomments the body", () => {
    const nb = parsePercent("# %% language=\"R\"\n# suppressMessages(require(tidyverse))\n");
    expect(nb.cells[0]!.cell_type).toBe("code");
    expect(sourceText(nb.cells[0]!)).toBe("%%R\nsuppressMessages(require(tidyverse))");
  });

  it("carries magic_args onto the reconstructed magic line", () => {
    const nb = parsePercent('# %% magic_args="-w 400 -h 240" language="R"\n# ggplot(iris)\n');
    expect(sourceText(nb.cells[0]!)).toBe("%%R -w 400 -h 240\nggplot(iris)");
    // magic_args is consumed into the source, not left dangling on metadata.
    expect(nb.cells[0]!.metadata.magic_args).toBeUndefined();
  });

  it("handles %%html / %%latex cross-language magics", () => {
    const html = parsePercent('# %% language="html"\n# <p>Hi</p>\n');
    expect(sourceText(html.cells[0]!)).toBe("%%html\n<p>Hi</p>");
    const latex = parsePercent('# %% language="latex"\n# $\\frac{\\pi}{2}$\n');
    expect(sourceText(latex.cells[0]!)).toBe("%%latex\n$\\frac{\\pi}{2}$");
  });

  it("serializes a fresh %%R cell to language= marker metadata", () => {
    const text = serializePercent(
      notebook([
        { cell_type: "code", source: "%%R\nsuppressMessages(require(tidyverse))", metadata: {}, outputs: [], execution_count: null },
      ]),
    );
    expect(text).toBe('# %% language="R"\n# suppressMessages(require(tidyverse))\n');
  });

  it("serializes a fresh %%R cell with args to magic_args + language", () => {
    const text = serializePercent(
      notebook([
        { cell_type: "code", source: "%%R -w 400 -h 240\nggplot(iris)", metadata: {}, outputs: [], execution_count: null },
      ]),
    );
    expect(text).toBe('# %% magic_args="-w 400 -h 240" language="R"\n# ggplot(iris)\n');
  });

  it("leaves a %%python (main-language) magic as a normal escaped magic", () => {
    // %%python is not a cross-language cell — it round-trips as an escaped magic.
    roundTrips("# %%\n# %%time\nf()\n");
  });

  it("round-trips the language= and magic_args= forms byte-identically", () => {
    roundTrips('# %% language="R"\n# suppressMessages(require(tidyverse))\n');
    roundTrips('# %% magic_args="-w 400 -h 240" language="R"\n# ggplot(iris)\n');
    roundTrips('# %% language="html"\n# <p>Hi</p>\n');
  });

  it("round-trips an escaped %%R under a bare marker without dropping it", () => {
    // The stash path must invert the read exactly: `# %%R` was an *escaped*
    // magic (not marker metadata), so it must come back as `# %%R`, not vanish
    // into a language= option.
    roundTrips("# %%\n# %%R\nx = 1\n");
  });

  it("keeps a %%lang magic when the cell moved away from its stashed marker", () => {
    const nb = parsePercent('# %% magic_args="-i df" language="R"\n# library("ggplot2")\n');
    // Simulate the user editing the magic line in the notebook UI.
    nb.cells[0]!.source = "%%R -i df2\nlibrary(\"ggplot2\")";
    expect(serializePercent(nb)).toBe('# %% magic_args="-i df2" language="R"\n# library("ggplot2")\n');
  });
});

// H3-4c — JSON / flag cell metadata on the marker line.
describe("H3-4c cell metadata on the marker line", () => {
  it("parses frozen-cell metadata and plain-uncomments the body", () => {
    const nb = parsePercent(
      '# %% deletable=false editable=false run_control={"frozen": true}\n' +
        "# # This is an frozen cell\n" +
        "# print(\"I'm frozen so Im not executed :(\")\n",
    );
    const cell = nb.cells[0]!;
    expect(cell.cell_type).toBe("code");
    expect(cell.metadata.deletable).toBe(false);
    expect(cell.metadata.editable).toBe(false);
    expect(cell.metadata.run_control).toEqual({ frozen: true });
    expect(sourceText(cell)).toBe(
      "# This is an frozen cell\nprint(\"I'm frozen so Im not executed :(\")",
    );
  });

  it("serializes a fresh frozen cell with a commented body", () => {
    const text = serializePercent(
      notebook([
        {
          cell_type: "code",
          source: "# a heading comment\nprint('frozen')",
          metadata: { deletable: false, run_control: { frozen: true } },
          outputs: [],
          execution_count: null,
        },
      ]),
    );
    expect(text).toBe(
      '# %% deletable=false run_control={"frozen": true}\n# # a heading comment\n# print(\'frozen\')\n',
    );
  });

  it("keeps key=value, tags and JSON metadata on fresh code cells", () => {
    const text = serializePercent(
      notebook([
        {
          cell_type: "code",
          source: "1 + 1",
          metadata: { inputHidden: false, tags: ["parameters"], attributes: { classes: [], n: "10" } },
          outputs: [],
          execution_count: null,
        },
      ]),
    );
    expect(text).toBe(
      '# %% inputHidden=false tags=["parameters"] attributes={"classes": [], "n": "10"}\n1 + 1\n',
    );
  });

  it("handles metadata values containing quotes and braces", () => {
    const marker =
      '# %% [markdown] fonts={"styles": {"": {"body[data-mode=\'x\'] &": "y{z}"}}} note="a \\"quoted\\" brace }"';
    const nb = parsePercent(marker + "\n# text\n");
    const cell = nb.cells[0]!;
    expect(cell.cell_type).toBe("markdown");
    expect(cell.metadata.fonts).toEqual({ styles: { "": { "body[data-mode='x'] &": "y{z}" } } });
    expect(cell.metadata.note).toBe('a "quoted" brace }');
    roundTrips(marker + "\n# text\n");
  });

  it("combines a title with trailing JSON metadata", () => {
    const nb = parsePercent('# %% My cell title {"tags": ["a b"], "n": 1}\nx = 1\n');
    const cell = nb.cells[0]!;
    expect(cell.metadata.title).toBe("My cell title");
    expect(cell.metadata.tags).toEqual(["a b"]);
    expect(cell.metadata.n).toBe(1);
    // Fresh cell with the same metadata reconstructs a jupytext-style marker.
    const text = serializePercent(
      notebook([
        {
          cell_type: "code",
          source: "x = 1",
          metadata: { title: "My cell title", tags: ["a b"], n: 1 },
          outputs: [],
          execution_count: null,
        },
      ]),
    );
    expect(text).toBe('# %% My cell title tags=["a b"] n=1\nx = 1\n');
  });

  it("round-trips marker metadata byte-identically", () => {
    roundTrips('# %% deletable=false editable=false run_control={"frozen": true}\n# # frozen\n# f()\n');
    roundTrips('# %% [raw] key="value"\n# raw text\n');
    roundTrips('# %% .class tags=["parameters"]\nparam = 1\n');
    roundTrips('# %% My title {"tags": ["a"]}\nx = 1\n');
  });

  it("reads active= scoping like jupytext", () => {
    // active="ipynb": still a code cell (active in the notebook), but the
    // body is plain-uncommented because it is inactive as a script.
    const ipynbOnly = parsePercent('# %% active="ipynb"\n# %matplotlib inline\n');
    expect(ipynbOnly.cells[0]!.cell_type).toBe("code");
    expect(ipynbOnly.cells[0]!.metadata.active).toBe("ipynb");
    expect(sourceText(ipynbOnly.cells[0]!)).toBe("%matplotlib inline");
    roundTrips('# %% active="ipynb"\n# %matplotlib inline\n');

    // active="py": raw cell whose body stays script-active (kept verbatim).
    const pyOnly = parsePercent('# %% active="py"\nx = 1\n');
    expect(pyOnly.cells[0]!.cell_type).toBe("raw");
    expect(sourceText(pyOnly.cells[0]!)).toBe("x = 1");
    roundTrips('# %% active="py"\nx = 1\n');

    // active="": jupytext's no-op raw default — dropped from metadata.
    const emptyActive = parsePercent('# %% active=""\n# kept verbatim\n');
    expect(emptyActive.cells[0]!.cell_type).toBe("raw");
    expect(emptyActive.cells[0]!.metadata.active).toBeUndefined();
    roundTrips('# %% active=""\n# kept verbatim\n');
  });

  it("serializes a fresh raw cell with active scope as a code-style cell", () => {
    const text = serializePercent(
      notebook([{ cell_type: "raw", source: "%magic\nx", metadata: { active: "py" } }]),
    );
    expect(text).toBe('# %% active="py"\n# %magic\nx\n');
  });
});

// H3-4b — triple-quote cell markers (jupytext #305).
describe("H3-4b triple-quote cell markers", () => {
  it("strips an own-line r''' marker and stashes it as cell_marker", () => {
    const nb = parsePercent("# %% [markdown]\nr'''\ntext line\n\nmore\n'''\n");
    const cell = nb.cells[0]!;
    expect(cell.cell_type).toBe("markdown");
    expect(cell.metadata.cell_marker).toBe("r'''");
    expect(sourceText(cell)).toBe("text line\n\nmore");
    roundTrips("# %% [markdown]\nr'''\ntext line\n\nmore\n'''\n");
  });

  it("handles the plain ''' and \"\"\" own-line forms", () => {
    const single = parsePercent("# %% [markdown]\n'''\nhello\nworld\n'''\n");
    expect(single.cells[0]!.metadata.cell_marker).toBe("'''");
    expect(sourceText(single.cells[0]!)).toBe("hello\nworld");
    roundTrips("# %% [markdown]\n'''\nhello\nworld\n'''\n");

    const double = parsePercent('# %% [markdown]\n"""\nhello\n"""\n');
    expect(double.cells[0]!.metadata.cell_marker).toBe('"""');
    roundTrips('# %% [markdown]\n"""\nhello\n"""\n');
  });

  it("supports triple-quote markers on raw cells", () => {
    const nb = parsePercent("# %% [raw]\n'''\nraw body\n'''\n");
    expect(nb.cells[0]!.cell_type).toBe("raw");
    expect(nb.cells[0]!.metadata.cell_marker).toBe("'''");
    expect(sourceText(nb.cells[0]!)).toBe("raw body");
    roundTrips("# %% [raw]\n'''\nraw body\n'''\n");
  });

  it("does not touch a normal # -commented markdown body", () => {
    const nb = parsePercent("# %% [markdown]\n# not a triple quote\n");
    expect(nb.cells[0]!.metadata.cell_marker).toBeUndefined();
    expect(sourceText(nb.cells[0]!)).toBe("not a triple quote");
    roundTrips("# %% [markdown]\n# not a triple quote\n");
  });

  it("promotes a ''' marker to r''' when the body contains a backslash", () => {
    // jupytext: a percent markdown cell whose body has a backslash must be a raw
    // string. A fresh cell carrying cell_marker=''' serializes with r'''.
    const text = serializePercent(
      notebook([{ cell_type: "markdown", source: "a\\b\nc", metadata: { cell_marker: "'''" } }]),
    );
    expect(text).toBe("# %% [markdown]\nr'''\na\\b\nc\n'''\n");
    // Already-raw markers keep their body verbatim and round-trip.
    roundTrips("# %% [markdown]\nr'''\na\\b\nc\n'''\n");
  });

  it("reconstructs a fresh triple-quote cell from cell_marker metadata", () => {
    const text = serializePercent(
      notebook([{ cell_type: "markdown", source: "hello\nworld", metadata: { cell_marker: "'''" } }]),
    );
    expect(text).toBe("# %% [markdown]\n'''\nhello\nworld\n'''\n");
  });
});

// H3-4d — legacy nbconvert markers `# <codecell>` / `# In[ ]:`. jupytext's
// percent reader accepts them as code-cell boundaries (alternative_start_code_re)
// but normalizes them to `# %%` on write; we accept them on read and, per the
// verbatim-preservation policy, save the original marker bytes back
// unchanged. New cells still emit `# %%`.
describe("H3-4d legacy nbconvert cell markers", () => {
  it("splits on # <codecell> and # In[ ]: like jupytext", () => {
    const nb = parsePercent("a = 1\n\n# <codecell>\nb = 2\n\n# In[ ]:\nc = 3\n");
    expect(nb.cells.map((c) => c.cell_type)).toEqual(["code", "code", "code"]);
    expect(nb.cells.map((c) => sourceText(c))).toEqual(["a = 1", "b = 2", "c = 3"]);
  });

  it("accepts # In[N]: with a cell number and empty/space brackets", () => {
    expect(parsePercent("x = 1\n\n# In[5]:\ny = 2\n").cells).toHaveLength(2);
    expect(parsePercent("x = 1\n\n# In[42]:\ny = 2\n").cells).toHaveLength(2);
    expect(parsePercent("x = 1\n\n# In[]:\ny = 2\n").cells).toHaveLength(2);
    // A non-numeric bracket is not a marker.
    expect(parsePercent("x = 1\n# In[a]:\ny = 2\n").cells).toHaveLength(1);
  });

  it("preserves the original legacy marker bytes verbatim on write", () => {
    roundTrips("# <codecell>\nx = 1\n");
    roundTrips("# In[ ]:\nx = 1\n");
    roundTrips("# In[7]:\nx = 1\n");
    // Legacy and percent markers coexist, each preserved as written.
    roundTrips("# %%\na = 1\n\n# <codecell>\nb = 2\n");
  });

  it("uncomments/recomments magics under a legacy marker like any code cell", () => {
    const nb = parsePercent("# <codecell>\n# %matplotlib inline\nf()\n");
    expect(sourceText(nb.cells[0]!)).toBe("%matplotlib inline\nf()");
    roundTrips("# <codecell>\n# %matplotlib inline\nf()\n");
  });

  it("emits # %% for a cell created fresh (no stashed marker)", () => {
    const text = serializePercent(
      notebook([{ cell_type: "code", source: "brand_new = 1", metadata: {}, outputs: [], execution_count: null }]),
    );
    expect(text).toBe("# %%\nbrand_new = 1\n");
  });
});

// H3-4e — non-`jupyter:` YAML header content peeled into a leading raw cell.
describe("H3-4e YAML header raw cell", () => {
  const withHeader = (inner: string) =>
    `# ---\n${inner}# jupyter:\n#   kernelspec:\n#     display_name: Python 3\n#     language: python\n#     name: python3\n# ---\n\n# %%\nx = 1\n`;

  it("peels a title + free content into a leading raw cell", () => {
    const nb = parsePercent(withHeader("# title: Quick test\n# output:\n#   widescreen: true\n"));
    expect(nb.cells[0]!.cell_type).toBe("raw");
    expect(sourceText(nb.cells[0]!)).toBe("---\ntitle: Quick test\noutput:\n  widescreen: true\n---");
    expect(nb.cells[1]!.cell_type).toBe("code");
    expect(sourceText(nb.cells[1]!)).toBe("x = 1");
    roundTrips(withHeader("# title: Quick test\n# output:\n#   widescreen: true\n"));
  });

  it("peels invalid-YAML and non-dict header content too", () => {
    // `title: Exception: Test` is invalid YAML; `Content.` is a non-dict scalar.
    const invalid = parsePercent(withHeader("# title: Exception: Test\n"));
    expect(sourceText(invalid.cells[0]!)).toBe("---\ntitle: Exception: Test\n---");
    roundTrips(withHeader("# title: Exception: Test\n"));

    const nonDict = parsePercent(withHeader("# Content.\n"));
    expect(sourceText(nonDict.cells[0]!)).toBe("---\nContent.\n---");
    roundTrips(withHeader("# Content.\n"));
  });

  it("keeps blank lines inside the peeled header content", () => {
    const nb = parsePercent(withHeader("#\n# A paragraph\n#\n# and more.\n#\n"));
    expect(sourceText(nb.cells[0]!)).toBe("---\n\nA paragraph\n\nand more.\n\n---");
    roundTrips(withHeader("#\n# A paragraph\n#\n# and more.\n#\n"));
  });

  it("does not peel a jupyter-only header (no raw cell)", () => {
    const jupyterOnly =
      "# ---\n# jupyter:\n#   kernelspec:\n#     name: python3\n# ---\n\n# %%\nx = 1\n";
    const nb = parsePercent(jupyterOnly);
    expect(nb.cells.every((c) => c.cell_type === "code")).toBe(true);
    roundTrips(jupyterOnly);
  });

  it("reassembles the header when the raw cell is edited (jupyter section kept)", () => {
    const nb = parsePercent(withHeader("# title: My doc\n"));
    nb.cells[0]!.source = "---\ntitle: Edited\n---";
    expect(serializePercent(nb)).toBe(
      "# ---\n# title: Edited\n# jupyter:\n#   kernelspec:\n#     display_name: Python 3\n" +
        "#     language: python\n#     name: python3\n# ---\n\n# %%\nx = 1\n",
    );
  });
});

// A header whose `jupyter:` block is *not* last (e.g. hand-written,
// or produced by a tool other than jupytext). The peel (H3-4e) flattens all
// non-jupyter header lines into one raw cell and drops where the `jupyter:` block
// sat among them, so an edited raw cell can only be reassembled in jupytext's
// canonical layout: non-jupyter content first, `jupyter:` section last.
//
// This is verified *not* closed by #7 (whose in-place splice only helps the
// unedited + kernel-changed path). It is the **accepted resolution**: jupytext
// 1.19.4 itself reorders `jupyter:` to last on every round trip, so our
// edited-path output equals jupytext's canonical form for these files — the
// Byte-non-exactness only ever appears on an *edit* of a file that was
// non-canonical to begin with. Position-preservation is deliberately not
// implemented: it would make our edited output diverge from jupytext (the
// compatibility contract), is ambiguous once the edit adds/removes lines around
// the block, and has no corpus coverage.
describe("non-last `jupyter:` header", () => {
  // `jupyter:` first, free content after it — the opposite of jupytext's layout.
  const jupyterFirst =
    "# ---\n# jupyter:\n#   kernelspec:\n#     display_name: Python 3\n#     language: python\n" +
    "#     name: python3\n# title: My doc\n# author: Martin\n# ---\n\n# %%\nx = 1\n";
  // `jupyter:` sandwiched between free content lines.
  const jupyterMiddle =
    "# ---\n# title: My doc\n# jupyter:\n#   kernelspec:\n#     display_name: Python 3\n" +
    "#     language: python\n#     name: python3\n# author: Martin\n# ---\n\n# %%\nx = 1\n";

  it("round-trips a non-last `jupyter:` block byte-for-byte when unedited", () => {
    // The verbatim header stash reproduces the original ordering exactly,
    // regardless of where the `jupyter:` block sits — this is the guarantee that
    // matters (an untouched file never changes).
    roundTrips(jupyterFirst);
    roundTrips(jupyterMiddle);
  });

  it("surfaces kernelspec metadata even when `jupyter:` is not last", () => {
    // Metadata surfacing is position-independent.
    for (const text of [jupyterFirst, jupyterMiddle]) {
      const nb = parsePercent(text);
      expect((nb.metadata.kernelspec as { name?: string }).name).toBe("python3");
      // The peeled raw cell flattens the non-jupyter lines, in order, dropping
      // the `jupyter:` block's original position among them.
      expect(sourceText(nb.cells[0]!)).toBe("---\ntitle: My doc\nauthor: Martin\n---");
    }
  });

  it("reassembles an edited raw cell to jupytext's canonical jupyter-last layout", () => {
    // Editing the peeled raw cell forfeits the verbatim stash; reassembly emits
    // the non-jupyter content first and the `jupyter:` section last — byte-for-
    // byte what jupytext 1.19.4 produces for the same edited file (accepted
    // canonical output; NOT the original non-last ordering).
    const expected =
      "# ---\n# title: Edited doc\n# author: Martin\n# jupyter:\n#   kernelspec:\n" +
      "#     display_name: Python 3\n#     language: python\n#     name: python3\n# ---\n\n# %%\nx = 1\n";
    for (const text of [jupyterFirst, jupyterMiddle]) {
      const nb = parsePercent(text);
      nb.cells[0]!.source = "---\ntitle: Edited doc\nauthor: Martin\n---";
      expect(serializePercent(nb)).toBe(expected);
    }
  });
});
