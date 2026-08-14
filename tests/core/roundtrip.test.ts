import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { parsePercent, serializePercent } from "../../src/core/index.js";

const FIXTURE_DIR = join(process.cwd(), "fixtures", "percent");
const CORPUS_DIR = join(process.cwd(), "fixtures", "jupytext-corpus");

describe("fixture corpus round-trips byte-identically", () => {
  const fixtures = readdirSync(FIXTURE_DIR).filter((name) => name.endsWith(".py"));

  it("has fixtures to test", () => {
    expect(fixtures.length).toBeGreaterThan(0);
  });

  for (const name of fixtures) {
    it(name, () => {
      const original = readFileSync(join(FIXTURE_DIR, name), "utf8");
      const notebook = parsePercent(original);
      expect(serializePercent(notebook)).toBe(original);
    });
  }

  for (const name of fixtures) {
    it(`${name} (CRLF)`, () => {
      const original = readFileSync(join(FIXTURE_DIR, name), "utf8").replaceAll("\n", "\r\n");
      const notebook = parsePercent(original);
      expect(serializePercent(notebook)).toBe(original);
    });
  }

  for (const name of fixtures) {
    it(`${name} (no final newline)`, () => {
      const original = readFileSync(join(FIXTURE_DIR, name), "utf8").replace(/\n$/, "");
      const notebook = parsePercent(original);
      expect(serializePercent(notebook)).toBe(original);
    });
  }
});

// The cross-environment contract with jupytext: a curated subset of jupytext
// 1.19.4's own test-notebook corpus (fixtures/jupytext-corpus/, MIT). These are
// real-world percent files, so byte-identical round-trips over them are the
// release gate that keeps our transcoder in agreement with jupytext.
describe("vendored jupytext corpus round-trips byte-identically", () => {
  const corpus = readdirSync(CORPUS_DIR, { recursive: true })
    .map((entry) => String(entry).replaceAll("\\", "/"))
    .filter((rel) => rel.endsWith(".py"))
    .sort();

  it("found the corpus", () => {
    expect(corpus.length).toBeGreaterThan(20);
  });

  for (const rel of corpus) {
    it(rel, () => {
      const original = readFileSync(join(CORPUS_DIR, rel), "utf8");
      expect(serializePercent(parsePercent(original))).toBe(original);
    });
  }
});

describe("degenerate inputs", () => {
  it("empty file", () => {
    expect(serializePercent(parsePercent(""))).toBe("");
  });

  it("single newline", () => {
    expect(serializePercent(parsePercent("\n"))).toBe("\n");
  });

  it("blank lines only", () => {
    expect(serializePercent(parsePercent("\n\n\n"))).toBe("\n\n\n");
  });

  it("bare marker only", () => {
    expect(serializePercent(parsePercent("# %%\n"))).toBe("# %%\n");
  });
});
