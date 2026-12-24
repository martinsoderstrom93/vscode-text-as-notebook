import { describe, expect, it } from "vitest";
import { parseTextNotebook, restoreLineEndings, serializeTextNotebook, sourceToLines, type Notebook } from "../../src/core/index.js";

const roundTrip = (text: string, path: string) => serializeTextNotebook(parseTextNotebook(text, path), path);

describe("byte order mark", () => {
  it.each([
    ["a.py", "\uFEFF# %%\nx = 1\n"],
    ["a.py", "\uFEFF#!/usr/bin/env python\n# ---\n# title: T\n# ---\n\n# %%\nx = 1\n"],
    ["a.md", "\uFEFF---\ntitle: T\n---\n\n# Head\n\n```python\nx = 1\n```\n"],
    ["a.py", "\uFEFF"],
  ])("survives a round trip in %s and does not hide the first line", (path, text) => {
    expect(roundTrip(text, path)).toBe(text);
    expect(JSON.stringify(parseTextNotebook(text, path).cells)).toBe(
      JSON.stringify(parseTextNotebook(text.slice(1), path).cells),
    );
  });
});

describe("restoreLineEndings", () => {
  const original = "a\r\nb\nc\r\nd\n";

  it("puts back the ending of every line that is still there", () => {
    expect(restoreLineEndings("a\r\nb\r\nc\r\nd\r\n", original)).toBe(original);
  });
  it("gives a changed or added line the ending of the line above", () => {
    expect(restoreLineEndings("a\r\nb\r\nnew\r\nc\r\nd!\r\n", original)).toBe("a\r\nb\nnew\nc\r\nd!\r\n");
  });
  it("follows lines that move because others were removed", () => {
    expect(restoreLineEndings("b\r\nd\r\n", original)).toBe("b\nd\n");
  });
  it("matches unchanged lines between two edits", () => {
    expect(restoreLineEndings("A\r\nb\r\nc\r\nD\r\n", original)).toBe("A\r\nb\nc\r\nD\r\n");
  });
  it("leaves the final newline as the new text has it", () => {
    expect(restoreLineEndings("a\r\nb\r\nc\r\nd", original)).toBe("a\r\nb\nc\r\nd");
    expect(restoreLineEndings("a\r\nb\r\n", "a\r\nb")).toBe("a\r\nb\r\n");
  });
  it("does nothing when the original has one style", () => {
    expect(restoreLineEndings("a\nb\n", "a\nb\n")).toBe("a\nb\n");
    expect(restoreLineEndings("a\r\nb\r\n", "a\r\nb\r\n")).toBe("a\r\nb\r\n");
    expect(restoreLineEndings("a\r\n", "")).toBe("a\r\n");
  });
});

describe("a copied header cell", () => {
  const copied = {
    cell_type: "raw" as const,
    source: "---\ntitle: T\n---",
    metadata: { text_as_notebook: { from_header: true, header_source: "---\ntitle: T\n---" } },
  };

  it.each(["a.py", "a.md"])("is written, not dropped, in a %s notebook without a header", (path) => {
    const notebook: Notebook = { nbformat: 4, nbformat_minor: 5, metadata: {}, cells: [copied] };
    expect(serializeTextNotebook(notebook, path)).toContain("title: T");
  });

  it.each([
    ["a.py", "# ---\n# title: T\n# ---\n\n# %%\nx = 1\n"],
    ["a.md", "---\ntitle: T\n---\n\n```python\nx = 1\n```\n"],
  ])("is written in addition to the header in %s", (path, text) => {
    const notebook = parseTextNotebook(text, path);
    notebook.cells.push(structuredClone(copied));
    expect(serializeTextNotebook(notebook, path).split("title: T")).toHaveLength(3);
  });
});

describe("cells that were not edited", () => {
  const MD = [
    ["an unclosed region", "<!-- #region -->\ntext\n\n\nmore\n"],
    ["a region inside an unclosed one", "<!-- #region -->\n<!-- #raw -->\nnotes\n<!-- #endregion -->\n\nmore\n"],
    ["a region without a title", "Intro\n\n<!-- #region -->\nfolded\n<!-- #endregion -->\n\nmore\n"],
    ["a region title that would be escaped", 'a\n\n<!-- #region title="Räkna.py" -->\nb\n<!-- #endregion -->\n'],
    ["an upper-case language", "```python\nx = 1\n```\n\n```SQL\nselect 1\n```\n"],
  ];
  const PY = [
    ["code under a Markdown marker", "# %% [markdown]\n# # Title\n\nimport os\nprint(os.name)\n\n# %%\nx = 1\n"],
    ["code under a raw marker", "# %% [raw]\nimport os\n\n# %%\nx = 1\n"],
    ["unusual comment spacing", "# %% [markdown]\n#Title\n#\n#   text\n\n# %%\nx = 1\n"],
  ];

  describe.each([...MD.map((c) => [...c, "a.md"]), ...PY.map((c) => [...c, "a.py"])])("%s", (_, text, path) => {
    it("is written back as it was", () => {
      expect(roundTrip(text!, path!)).toBe(text);
    });

    it("stays the same when a cell is added after it", () => {
      const notebook = parseTextNotebook(text!, path!);
      const cells = notebook.cells.length;
      const added = path === "a.md" ? "```python\nnew = 1\n```\n" : "# %%\nnew = 1\n";
      notebook.cells.push(parseTextNotebook(added, path!).cells[0]!);
      const reopened = parseTextNotebook(serializeTextNotebook(notebook, path!), path!);
      expect(reopened.cells).toHaveLength(cells + 1);
      expect(sourceToLines(reopened.cells[cells]!.source)).toEqual(["new = 1"]);
    });
  });

  // Not in the list above: like jupytext, a cell added after the stray ``` joins its text.
  it("keep every line when a code block is not closed before the next one", () => {
    const text = "```python\nx = 1\n\n```bash\nls\n```\n";
    expect(roundTrip(text, "a.md")).toBe(text);
  });

  it("does not bring back the old text of a cell that was edited", () => {
    const notebook = parseTextNotebook(PY[0]![1]!, "a.py");
    notebook.cells[0]!.source = "# New title";
    expect(serializeTextNotebook(notebook, "a.py")).toBe("# %% [markdown]\n# # New title\n\n# %%\nx = 1\n");
  });

  it("still comments magics in code", () => {
    expect(roundTrip("# %%\n%matplotlib inline\n", "a.py")).toBe("# %%\n# %matplotlib inline\n");
  });
});
