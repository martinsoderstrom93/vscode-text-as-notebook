import { describe, expect, it } from "vitest";
import { remapRenamedRealPath } from "../../src/vscode/renamePath.js";

describe("remapRenamedRealPath", () => {
  it("remaps a direct file rename", () => {
    expect(remapRenamedRealPath("/w/a.py", "/w/a.py", "/w/b.py")).toBe("/w/b.py");
  });

  it("remaps a file inside a renamed folder", () => {
    expect(remapRenamedRealPath("/w/old/nb.py", "/w/old", "/w/new")).toBe("/w/new/nb.py");
  });

  it("remaps a file inside a nested renamed folder", () => {
    expect(remapRenamedRealPath("/w/old/sub/nb.py", "/w/old", "/w/new")).toBe(
      "/w/new/sub/nb.py",
    );
  });

  it("supports backslash separators (Windows paths)", () => {
    expect(remapRenamedRealPath("C:\\w\\old\\nb.py", "C:\\w\\old", "C:\\w\\new")).toBe(
      "C:\\w\\new\\nb.py",
    );
  });

  it("does not match a sibling folder sharing a name prefix", () => {
    expect(remapRenamedRealPath("/w/oldxyz/nb.py", "/w/old", "/w/new")).toBeUndefined();
  });

  it("returns undefined for an unrelated file", () => {
    expect(remapRenamedRealPath("/w/other.py", "/w/a.py", "/w/b.py")).toBeUndefined();
  });

  it("does not treat the renamed folder itself as its own child", () => {
    // The folder's own path equals oldFsPath: a notebook can't be backed by a
    // directory, but the equality branch must win over the prefix branch.
    expect(remapRenamedRealPath("/w/old", "/w/old", "/w/new")).toBe("/w/new");
  });
});
