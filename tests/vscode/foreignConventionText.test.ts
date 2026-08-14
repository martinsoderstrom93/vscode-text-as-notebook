import { describe, expect, it } from "vitest";
import type { ConventionDetection } from "../../src/core/index.js";
import {
  CONVENTION_LABEL,
  conventionHeadline,
  describeDetection,
} from "../../src/vscode/foreignConventionText.js";

describe("conventionHeadline", () => {
  it("names the convention and cell count, excluding any notes", () => {
    const detection: ConventionDetection = {
      convention: "databricks",
      cellCount: 4,
      notes: ["this note must not appear in the headline"],
    };
    expect(conventionHeadline(detection)).toBe("Detected Databricks format (4 cells).");
  });

  it("uses the singular 'cell' for a single cell", () => {
    const detection: ConventionDetection = { convention: "databricks", cellCount: 1, notes: [] };
    expect(conventionHeadline(detection)).toBe("Detected Databricks format (1 cell).");
  });
});

describe("describeDetection", () => {
  it("names the convention and pluralizes the cell count", () => {
    const detection: ConventionDetection = { convention: "databricks", cellCount: 3, notes: [] };
    expect(describeDetection(detection)).toBe("Detected Databricks format (3 cells).");
  });

  it("uses the singular 'cell' for a single cell", () => {
    const detection: ConventionDetection = { convention: "legacy-markers", cellCount: 1, notes: [] };
    expect(describeDetection(detection)).toBe(
      "Detected legacy (# In[n]:) marker format (1 cell).",
    );
  });

  it("appends detection notes after a blank line", () => {
    const detection: ConventionDetection = {
      convention: "light-markers",
      cellCount: 2,
      notes: ["Only explicit `# +` / `# -` markers are converted."],
    };
    expect(describeDetection(detection)).toBe(
      "Detected jupytext-light (# +) marker format (2 cells).\n\n" +
        "Only explicit `# +` / `# -` markers are converted.",
    );
  });

  it("labels every known convention", () => {
    expect(CONVENTION_LABEL.databricks).toBe("Databricks");
    expect(CONVENTION_LABEL["legacy-markers"]).toContain("In[n]");
    expect(CONVENTION_LABEL["light-markers"]).toContain("# +");
  });
});
