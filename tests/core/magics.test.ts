import { describe, expect, it } from "vitest";
import { parsePercent, serializePercent, sourceToLines } from "../../src/core/index.js";

/** Save a cell with this source, then open it again. */
function saveAndReopen(source: string): { saved: string; reopened: string } {
  const notebook = parsePercent("# %%\nx = 1\n");
  notebook.cells[0]!.source = source;
  const saved = serializePercent(notebook);
  return { saved, reopened: sourceToLines(parsePercent(saved).cells[0]!.source).join("\n") };
}

describe("magics", () => {
  it.each(["ls += [2]", "cat |= other", "copy //= 2", "cp **= 2", "rm -= 1"])("leaves the Python line %s alone", (line) => {
    expect(saveAndReopen(line)).toEqual({ saved: `# %%\n${line}\n`, reopened: line });
  });

  it.each(["ls -l", "cat a.txt", "echo not found", "rm -r build", "ls"])("still comments the command %s", (line) => {
    expect(saveAndReopen(line)).toEqual({ saved: `# %%\n# ${line}\n`, reopened: line });
  });

  it("brings an indented shell assignment back as code", () => {
    const source = "for d in dirs:\n    files = !ls {d}\n    print(files)";
    const { saved, reopened } = saveAndReopen(source);
    expect(saved).toContain("    # files = !ls {d}\n");
    expect(reopened).toBe(source);
  });
});

describe("cell metadata from an .ipynb", () => {
  it("leaves display and timing state off the marker line", () => {
    const notebook = parsePercent("# %%\nx = 1\n");
    notebook.cells[0]!.metadata = { collapsed: true, scrolled: true, execution: { "iopub.busy": "t" }, tags: ["a"] };
    expect(serializePercent(notebook)).toBe('# %% tags=["a"]\nx = 1\n');
  });
});
