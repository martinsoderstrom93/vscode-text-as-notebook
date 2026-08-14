import { describe, expect, it } from "vitest";

import {
  cellTypeFromMarker,
  isCellMarker,
  parsePercent,
  sourceToLines,
} from "../../src/core/index.js";

function sourceText(cell: { source: string | string[] }): string {
  return sourceToLines(cell.source).join("\n");
}

describe("cell markers", () => {
  it("accepts the standard forms", () => {
    expect(isCellMarker("# %%")).toBe(true);
    expect(isCellMarker("# %% [markdown]")).toBe(true);
    expect(isCellMarker("# %% Title [raw]")).toBe(true);
    expect(isCellMarker("#%%")).toBe(true);
    expect(isCellMarker("  # %%")).toBe(true);
    expect(isCellMarker("# %%   ")).toBe(true);
    expect(isCellMarker("# %%% nested")).toBe(true);
  });

  it("rejects non-markers", () => {
    // No space after %%: an escaped cell magic, not a marker.
    expect(isCellMarker("# %%time")).toBe(false);
    expect(isCellMarker("# % not a marker")).toBe(false);
    expect(isCellMarker("print('# %%')")).toBe(false);
  });

  it("detects cell types", () => {
    expect(cellTypeFromMarker("# %%")).toBe("code");
    expect(cellTypeFromMarker("# %% [markdown]")).toBe("markdown");
    expect(cellTypeFromMarker("# %% [md]")).toBe("markdown");
    expect(cellTypeFromMarker("# %% Title [raw]")).toBe("raw");
    expect(cellTypeFromMarker('# %% {"tags": ["[markdown]"]}')).toBe("code");
  });
});

describe("parsePercent", () => {
  it("parses the canonical three-cell example", () => {
    const text = [
      "# %% [markdown]",
      "# # Quarterly Sales",
      "# A look at Q4 revenue by region.",
      "",
      "# %%",
      "import pandas as pd",
      "",
      "# %%",
      "df.plot()",
      "",
    ].join("\n");
    const nb = parsePercent(text);

    expect(nb.cells).toHaveLength(3);
    expect(nb.cells[0]!.cell_type).toBe("markdown");
    expect(sourceText(nb.cells[0]!)).toBe("# Quarterly Sales\nA look at Q4 revenue by region.");
    expect(nb.cells[1]!.cell_type).toBe("code");
    expect(sourceText(nb.cells[1]!)).toBe("import pandas as pd");
    expect(nb.cells[1]!.outputs).toEqual([]);
    expect(nb.cells[1]!.execution_count).toBeNull();
  });

  it("treats content before the first marker as an implicit code cell", () => {
    const nb = parsePercent("import os\n\n# %%\nprint(os.name)\n");
    expect(nb.cells).toHaveLength(2);
    expect(nb.cells[0]!.metadata.text_as_notebook?.implicit).toBe(true);
    expect(sourceText(nb.cells[0]!)).toBe("import os");
  });

  it("keeps shebang, coding line and YAML header out of the cells", () => {
    const text = [
      "#!/usr/bin/env python",
      "# -*- coding: utf-8 -*-",
      "# ---",
      "# jupyter:",
      "#   kernelspec:",
      "#     name: python3",
      "# ---",
      "",
      "# %%",
      "1 + 1",
      "",
    ].join("\n");
    const nb = parsePercent(text);
    expect(nb.cells).toHaveLength(1);
    expect(nb.metadata.text_as_notebook?.header).toHaveLength(7);
    expect(nb.metadata.text_as_notebook?.header_blank_lines).toBe(1);
  });

  it("ignores markers inside triple-quoted strings", () => {
    const text = ['# %%', 's = """', "# %% not a marker", '"""', ""].join("\n");
    const nb = parsePercent(text);
    expect(nb.cells).toHaveLength(1);
  });

  it("uncomments magics in code cells", () => {
    const nb = parsePercent("# %%\n# %matplotlib inline\nx = 1\n");
    expect(sourceText(nb.cells[0]!)).toBe("%matplotlib inline\nx = 1");
  });

  it("does not uncomment magic-lookalikes in markdown cells", () => {
    const nb = parsePercent("# %% [markdown]\n# %matplotlib is a magic\n");
    expect(sourceText(nb.cells[0]!)).toBe("%matplotlib is a magic");
  });

  it("records lines_to_next_cell only when it differs from 1", () => {
    const nb = parsePercent("# %%\na = 1\n\n\n# %% [markdown]\n# text\n# %%\nb = 2\n");
    expect(nb.cells[0]!.metadata.lines_to_next_cell).toBe(2);
    expect(nb.cells[1]!.metadata.lines_to_next_cell).toBe(0);
    expect(nb.cells[2]!.metadata.lines_to_next_cell).toBeUndefined();
  });

  it("stashes CRLF and missing-final-newline facts", () => {
    expect(parsePercent("# %%\r\nx = 1\r\n").metadata.text_as_notebook?.crlf).toBe(true);
    expect(parsePercent("# %%\nx = 1").metadata.text_as_notebook?.no_final_newline).toBe(true);
    expect(parsePercent("# %%\nx = 1\n").metadata.text_as_notebook).toBeUndefined();
  });
});
