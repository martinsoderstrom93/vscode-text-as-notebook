import { describe, expect, it } from "vitest";

import {
  isMarkdownPath,
  parseMarkdown,
  parseTextNotebook,
  serializeMarkdown,
  serializeTextNotebook,
} from "../../src/core/index.js";
import { sourceToLines, type Notebook, type NotebookCell } from "../../src/core/types.js";

function notebook(cells: NotebookCell[], metadata: Record<string, unknown> = {}): Notebook {
  return { nbformat: 4, nbformat_minor: 5, metadata, cells };
}
function code(source: string): NotebookCell {
  return { cell_type: "code", source, metadata: {}, outputs: [], execution_count: null };
}
function markdown(source: string): NotebookCell {
  return { cell_type: "markdown", source, metadata: {} };
}
const roundTrips = (text: string) => serializeMarkdown(parseMarkdown(text)) === text;

describe("markdown cell splitting", () => {
  it("prose is markdown, a language fence is code", () => {
    const nb = parseMarkdown("Some prose.\n\n```python\nx = 1\n```\n");
    expect(nb.cells.map((c) => c.cell_type)).toEqual(["markdown", "code"]);
    expect(nb.cells[1]!.source).toEqual(["x = 1"]);
  });

  it("an untagged fence stays inside a markdown cell", () => {
    const nb = parseMarkdown("Prose\n\n```\nnot code\n```\n\nmore\n");
    expect(nb.cells.map((c) => c.cell_type)).toEqual(["markdown"]);
  });

  it("a foreign-language fence stays inside a markdown cell", () => {
    const nb = parseMarkdown("```mermaid\ngraph TD\n```\n");
    expect(nb.cells.map((c) => c.cell_type)).toEqual(["markdown"]);
  });

  it("two blank lines split consecutive markdown cells", () => {
    const nb = parseMarkdown("First cell.\n\n\nSecond cell.\n");
    expect(nb.cells.map((c) => c.cell_type)).toEqual(["markdown", "markdown"]);
    expect(nb.cells[0]!.source).toEqual(["First cell."]);
    expect(nb.cells[1]!.source).toEqual(["Second cell."]);
  });

  it("a single internal blank line keeps one markdown cell", () => {
    const nb = parseMarkdown("One paragraph.\n\nStill the same cell.\n");
    expect(nb.cells.map((c) => c.cell_type)).toEqual(["markdown"]);
  });
});

describe("fence-length escalation (jupytext #712)", () => {
  it("a code cell whose source contains ``` uses a longer fence", () => {
    const out = serializeMarkdown(notebook([code("```\nnested\n```")]));
    expect(out).toBe("````python\n```\nnested\n```\n````\n");
    expect(roundTrips(out)).toBe(true);
  });

  it("escalates once more for a ```` run", () => {
    const out = serializeMarkdown(notebook([code("````\nnested\n````")]));
    expect(out.startsWith("`````python\n")).toBe(true);
    expect(roundTrips(out)).toBe(true);
  });
});

describe("region protection", () => {
  it("wraps a markdown cell that would otherwise re-split", () => {
    const out = serializeMarkdown(notebook([markdown("line one\n\n\nline two")]));
    expect(out).toBe("<!-- #region -->\nline one\n\n\nline two\n<!-- #endregion -->\n");
    expect(roundTrips(out)).toBe(true);
  });

  it("wraps a markdown cell that carries metadata", () => {
    const cell = markdown("labelled cell");
    cell.metadata = { key: "value" };
    const out = serializeMarkdown(notebook([cell]));
    expect(out).toBe('<!-- #region key="value" -->\nlabelled cell\n<!-- #endregion -->\n');
    expect(roundTrips(out)).toBe(true);
  });

  it("does not wrap a plain single-paragraph markdown cell", () => {
    const out = serializeMarkdown(notebook([markdown("# Heading\n\nA paragraph.")]));
    expect(out).toBe("# Heading\n\nA paragraph.\n");
  });
});

describe("raw cells", () => {
  it("round-trips a raw cell with a mimetype", () => {
    const text = "<!-- #raw raw_mimetype=\"text/latex\" -->\n$1+1$\n<!-- #endraw -->\n";
    const nb = parseMarkdown(text);
    expect(nb.cells[0]!.cell_type).toBe("raw");
    expect(roundTrips(text)).toBe(true);
  });

  it("round-trips a bare raw cell", () => {
    const text = "<!-- #raw -->\nplain raw\n<!-- #endraw -->\n";
    expect(parseMarkdown(text).cells[0]!.cell_type).toBe("raw");
    expect(roundTrips(text)).toBe(true);
  });
});

describe("--- YAML header", () => {
  const HEADER =
    "---\njupyter:\n  kernelspec:\n    display_name: Python 3\n    language: python\n    name: python3\n---\n\n";

  it("surfaces kernelspec onto notebook metadata", () => {
    const nb = parseMarkdown(HEADER + "# Title\n");
    expect(nb.metadata.kernelspec).toEqual({
      display_name: "Python 3",
      language: "python",
      name: "python3",
    });
  });

  it("does not surface a header as a cell when it is all jupyter metadata", () => {
    const nb = parseMarkdown(HEADER + "# Title\n");
    expect(nb.cells.every((c) => !c.metadata?.text_as_notebook?.from_header)).toBe(true);
  });

  it("peels non-jupyter header content into a leading raw cell", () => {
    const text = "---\ntitle: Quick test\njupyter:\n  kernelspec:\n    name: python3\n---\n\n# Body\n";
    const nb = parseMarkdown(text);
    expect(nb.cells[0]!.cell_type).toBe("raw");
    expect(nb.cells[0]!.metadata?.text_as_notebook?.from_header).toBe(true);
    expect(nb.cells[0]!.source).toEqual(["---\n", "title: Quick test\n", "---"]);
    expect(roundTrips(text)).toBe(true);
  });

  it("keeps an invalid-YAML header verbatim and still round-trips", () => {
    const text =
      "---\ntitle: Exception: Test\njupyter:\n  kernelspec:\n    name: python3\n---\n\n```python\n1\n```\n";
    expect(roundTrips(text)).toBe(true);
  });

  it("round-trips a header immediately followed by content (no blank line)", () => {
    const text = "---\njupyter:\n  kernelspec:\n    name: python3\n---\n# Heading right away\n";
    expect(roundTrips(text)).toBe(true);
  });
});

describe("kernel metadata write-back", () => {
  const HEADER =
    "---\njupyter:\n  kernelspec:\n    display_name: Python 3\n    language: python\n    name: python3\n---\n\n# Title\n";

  it("verbatim wins when the kernel is unchanged", () => {
    const nb = parseMarkdown(HEADER);
    expect(serializeMarkdown(nb)).toBe(HEADER);
  });

  it("persists an in-UI kernel change into the header", () => {
    const nb = parseMarkdown(HEADER);
    nb.metadata.kernelspec = { display_name: "Julia 1.9", language: "julia", name: "julia-1.9" };
    const out = serializeMarkdown(nb);
    expect(out).toContain("name: julia-1.9");
    expect(out).toContain("language: julia");
    expect(out).not.toContain("python3");
    // The change is now the file's baseline: a re-parse round-trips.
    expect(roundTrips(out)).toBe(true);
  });

  it("never injects a header into a file that lacked one", () => {
    const nb = parseMarkdown("# Just a title\n");
    nb.metadata.kernelspec = { language: "python", name: "python3" };
    expect(serializeMarkdown(nb)).toBe("# Just a title\n");
  });
});

describe("cross-language cell magics", () => {
  it("reads a ```R fence as a %%R code cell", () => {
    const text =
      "---\njupyter:\n  kernelspec:\n    language: python\n    name: python3\n---\n\n```R\nplot(x)\n```\n";
    const nb = parseMarkdown(text);
    expect(nb.cells[0]!.cell_type).toBe("code");
    expect(sourceToLines(nb.cells[0]!.source)).toEqual(["%%R", "plot(x)"]);
    expect(roundTrips(text)).toBe(true);
  });

  it("carries magic_args on the fence", () => {
    const text =
      '---\njupyter:\n  kernelspec:\n    language: python\n    name: python3\n---\n\n```R magic_args="-w 400"\nplot(x)\n```\n';
    const nb = parseMarkdown(text);
    expect(sourceToLines(nb.cells[0]!.source)).toEqual(["%%R -w 400", "plot(x)"]);
    expect(roundTrips(text)).toBe(true);
  });
});

describe("headerless main-language inference (#12)", () => {
  it("a headerless all-R notebook infers R, so its cells stay plain (no %%R)", () => {
    const text = "```R\nx <- 1\n```\n\n```R\ny <- 2\n```\n";
    const nb = parseMarkdown(text);
    expect(nb.cells.map((c) => c.cell_type)).toEqual(["code", "code"]);
    expect(sourceToLines(nb.cells[0]!.source)).toEqual(["x <- 1"]);
    expect(sourceToLines(nb.cells[1]!.source)).toEqual(["y <- 2"]);
    expect(roundTrips(text)).toBe(true);
  });

  it("records the inferred language as jupytext.main_language without emitting a header", () => {
    const nb = parseMarkdown("```R\nx <- 1\n```\n");
    expect(nb.metadata.jupytext).toEqual({ main_language: "R" });
    // The recorded language is in-memory only: no header grows on a live save.
    expect(serializeMarkdown(nb)).toBe("```R\nx <- 1\n```\n");
  });

  it("the majority fence language wins; the minority gets a cell magic", () => {
    const text = "```R\nx <- 1\n```\n\n```R\ny <- 2\n```\n\n```python\nz = 3\n```\n";
    const nb = parseMarkdown(text);
    expect(nb.metadata.jupytext).toEqual({ main_language: "R" });
    expect(sourceToLines(nb.cells[2]!.source)).toEqual(["%%python", "z = 3"]);
    expect(roundTrips(text)).toBe(true);
  });

  it("python wins an exact tie (jupytext's 0.5 seed)", () => {
    const text = "```python\na = 1\n```\n\n```R\nb <- 2\n```\n";
    const nb = parseMarkdown(text);
    expect(nb.metadata.jupytext).toEqual({ main_language: "python" });
    expect(sourceToLines(nb.cells[0]!.source)).toEqual(["a = 1"]);
    expect(sourceToLines(nb.cells[1]!.source)).toEqual(["%%R", "b <- 2"]);
    expect(roundTrips(text)).toBe(true);
  });

  it("a prose-only notebook stays python (the 0.5 seed with no fences)", () => {
    const nb = parseMarkdown("Just prose.\n");
    expect(nb.metadata.jupytext).toEqual({ main_language: "python" });
  });

  it("a C#-majority notebook uses the #! magic for a cross-language cell", () => {
    const text =
      "```csharp\nvar x = 1;\n```\n\n```csharp\nvar y = 2;\n```\n\n```python\nprint(x)\n```\n";
    const nb = parseMarkdown(text);
    expect(nb.metadata.jupytext).toEqual({ main_language: "csharp" });
    expect(sourceToLines(nb.cells[2]!.source)).toEqual(["#!python", "print(x)"]);
    expect(roundTrips(text)).toBe(true);
  });

  it("a kernelspec header still wins over fence majority", () => {
    const text =
      "---\njupyter:\n  kernelspec:\n    language: python\n    name: python3\n---\n\n```R\nplot(x)\n```\n";
    const nb = parseMarkdown(text);
    // python from the kernelspec, so the R cell is a cross-language magic and
    // no jupytext.main_language is synthesized (the kernelspec declares one).
    expect(nb.metadata.jupytext).toBeUndefined();
    expect(sourceToLines(nb.cells[0]!.source)).toEqual(["%%R", "plot(x)"]);
    expect(roundTrips(text)).toBe(true);
  });
});

describe("synthesizeHeader", () => {
  it("builds a --- jupyter header from kernelspec on an opt-in serialize", () => {
    const nb = notebook([code("x = 1")], {
      kernelspec: { display_name: "Python 3", language: "python", name: "python3" },
    });
    const out = serializeMarkdown(nb, { synthesizeHeader: true });
    expect(out).toBe(
      "---\njupyter:\n  kernelspec:\n    display_name: Python 3\n    language: python\n    name: python3\n---\n\n```python\nx = 1\n```\n",
    );
  });

  it("writes no header when opted out", () => {
    const nb = notebook([code("x = 1")], {
      kernelspec: { language: "python", name: "python3" },
    });
    expect(serializeMarkdown(nb)).toBe("```python\nx = 1\n```\n");
  });
});

describe("extension dispatch", () => {
  it("routes .md to the markdown transcoder", () => {
    expect(isMarkdownPath("/a/b/notes.md")).toBe(true);
    expect(isMarkdownPath("/a/b/notes.MD")).toBe(true);
    expect(isMarkdownPath("/a/b/script.py")).toBe(false);
    const text = "# Title\n\n```python\nx = 1\n```\n";
    const nb = parseTextNotebook(text, "/x/notes.md");
    expect(serializeTextNotebook(nb, "/x/notes.md")).toBe(text);
  });

  it("routes .markdown to the markdown transcoder", () => {
    expect(isMarkdownPath("/a/b/notes.markdown")).toBe(true);
    expect(isMarkdownPath("/a/b/notes.MARKDOWN")).toBe(true);
    const text = "# Title\n\n```python\nx = 1\n```\n";
    const nb = parseTextNotebook(text, "/x/notes.markdown");
    expect(serializeTextNotebook(nb, "/x/notes.markdown")).toBe(text);
  });

  it("routes .py to the percent transcoder", () => {
    const text = "# %%\nx = 1\n";
    const nb = parseTextNotebook(text, "/x/script.py");
    expect(serializeTextNotebook(nb, "/x/script.py")).toBe(text);
  });

  it("passes synthesizeHeader through to both transcoders", () => {
    const nb = notebook([code("x = 1")], {
      kernelspec: { display_name: "Python 3", language: "python", name: "python3" },
    });
    expect(serializeTextNotebook(nb, "/x/out.md", { synthesizeHeader: true })).toBe(
      "---\njupyter:\n  kernelspec:\n    display_name: Python 3\n    language: python\n    name: python3\n---\n\n```python\nx = 1\n```\n",
    );
    expect(serializeTextNotebook(nb, "/x/out.py", { synthesizeHeader: true })).toBe(
      "# ---\n# jupyter:\n#   kernelspec:\n#     display_name: Python 3\n#     language: python\n#     name: python3\n# ---\n\n# %%\nx = 1\n",
    );
  });
});
