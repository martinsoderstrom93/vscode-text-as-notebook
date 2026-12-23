import { describe, expect, it } from "vitest";
import { parseTextNotebook, restoreLineEndings, serializeTextNotebook, type Notebook } from "../../src/core/index.js";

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

describe("malformed Markdown keeps every line", () => {
  it.each([
    "<!-- #region -->\ntext\n",
    "intro\n\n<!-- #region -->\n\n# head\n\ntext\n",
    "<!-- #region A -->\ntext\n\n```python\nx = 1\n```\n",
  ])("leaves a file with an unclosed region unchanged: %j", (text) => {
    expect(roundTrip(text, "a.md")).toBe(text);
  });

  it("keeps the opening line of a block that follows an unclosed one", () => {
    const out = roundTrip("```python\nx = 1\n\n```bash\nls\n```\n", "a.md");
    expect(out).toContain("```bash\n");
    expect(roundTrip(out, "a.md")).toBe(out);
  });
});
