import { describe, expect, it } from "vitest";
import { parseTextNotebook, serializeTextNotebook, sourceToLines, type Notebook } from "../../src/core/index.js";

const KERNEL = "jupyter:\n  kernelspec:\n    name: python3\n";
const md = (yaml: string) => `---\n${yaml}---\n\nHello\n`;
const commented = (yaml: string) => yaml.replace(/^/gm, "# ").replace(/# $/, "");
const py = (yaml: string) => `# ---\n${commented(yaml)}# ---\n\n# %%\nx = 1\n`;

/** Open `text`, change the notebook and return the saved text. */
function edited(path: string, text: string, change: (notebook: Notebook) => void): string {
  const notebook = parseTextNotebook(text, path);
  expect(notebook.cells[0]!.cell_type).toBe("raw");
  change(notebook);
  return serializeTextNotebook(notebook, path);
}
const append = (text: string) => (notebook: Notebook) => {
  notebook.cells[0]!.source = sourceToLines(notebook.cells[0]!.source).join("\n") + text;
};
const remove = (notebook: Notebook) => void notebook.cells.shift();

describe.each([
  ["nb.md", md],
  ["nb.py", py],
])("the YAML header cell in %s", (path, file) => {
  const text = file(`title: Report\n${KERNEL}`);

  it("may end in blank lines", () => {
    expect(edited(path, text, append("\n"))).toBe(text);
    expect(edited(path, text, append("\n\n"))).toBe(text);
  });

  it("can be edited", () => {
    const change = (notebook: Notebook) => void (notebook.cells[0]!.source = "---\ntitle: New\n---\n");
    expect(edited(path, text, change)).toBe(file(`title: New\n${KERNEL}`));
  });

  it("can be deleted, which keeps the kernel", () => {
    expect(edited(path, text, remove)).toBe(file(KERNEL));
  });

  it("takes the whole header with it when nothing else is in there", () => {
    const rest = file("").split("---\n\n")[1]!;
    expect(edited(path, file("title: Report\n"), remove)).toBe(rest);
  });

  it("becomes an ordinary raw cell when text follows the closing line", () => {
    const saved = edited(path, text, append("\nmore"));
    const reopened = parseTextNotebook(saved, path);
    expect(reopened.metadata["kernelspec"]).toEqual({ name: "python3" });
    expect(reopened.cells[0]!.cell_type).toBe("raw");
    expect(sourceToLines(reopened.cells[0]!.source).join("\n")).toBe("---\ntitle: Report\n---\nmore");
  });

  it("is still found after cut and paste, which drops its metadata", () => {
    const change = (notebook: Notebook) => void (notebook.cells[0]!.metadata = {});
    expect(edited(path, text, change)).toBe(text);
  });
});
