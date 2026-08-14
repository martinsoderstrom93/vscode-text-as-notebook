import { describe, expect, it } from "vitest";
import { planHandoff, unsavedCounterpartPrompt } from "../../src/vscode/handoffText.js";

describe("planHandoff", () => {
  it("proceeds when the counterpart is not open", () => {
    expect(planHandoff({ open: false, dirty: false })).toBe("proceed");
    // A not-open counterpart can't be dirty, but the branch must not care.
    expect(planHandoff({ open: false, dirty: true })).toBe("proceed");
  });

  it("closes a clean open counterpart", () => {
    expect(planHandoff({ open: true, dirty: false })).toBe("close");
  });

  it("saves first when the open counterpart is dirty", () => {
    expect(planHandoff({ open: true, dirty: true })).toBe("save-first");
  });
});

describe("unsavedCounterpartPrompt", () => {
  it("names the text editor when opening as a notebook", () => {
    const msg = unsavedCounterpartPrompt("data.py", "notebook");
    expect(msg).toContain("data.py");
    expect(msg).toContain("text editor");
    expect(msg).toContain("as a notebook");
  });

  it("names the notebook editor when opening as text", () => {
    const msg = unsavedCounterpartPrompt("data.py", "text");
    expect(msg).toContain("data.py");
    expect(msg).toContain("notebook editor");
    expect(msg).toContain("as text");
  });
});
