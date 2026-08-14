import { describe, expect, it } from "vitest";

import { validateNbformatJson } from "../../src/core/index.js";

describe("validateNbformatJson", () => {
  it("accepts a minimal nbformat-4 notebook", () => {
    expect(validateNbformatJson({ nbformat: 4, nbformat_minor: 5, metadata: {}, cells: [] })).toBeNull();
  });

  it("rejects non-object input", () => {
    expect(validateNbformatJson(null)).toMatch(/object/);
    expect(validateNbformatJson("nope")).toMatch(/object/);
    expect(validateNbformatJson(42)).toMatch(/object/);
  });

  it("rejects nbformat versions other than 4 (e.g. legacy nbformat 3)", () => {
    expect(validateNbformatJson({ nbformat: 3, worksheets: [] })).toMatch(/nbformat/i);
  });

  it("rejects a notebook with no top-level cells array", () => {
    expect(validateNbformatJson({ nbformat: 4 })).toMatch(/cells/);
  });
});
