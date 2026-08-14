import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { parseMarkdown, serializeMarkdown } from "../../src/core/index.js";

// The cross-environment contract with jupytext for the markdown format: a
// curated subset of jupytext 1.19.4's own `ipynb_to_md` test outputs
// (fixtures/jupytext-md-corpus/, MIT). These are real-world canonical `.md`
// files, so byte-identical round-trips over them are the release gate that
// keeps our markdown transcoder in agreement with jupytext.
const CORPUS_DIR = join(process.cwd(), "fixtures", "jupytext-md-corpus");
// Hand-written headerless fixtures — the vendored corpus can't cover
// main-language inference because every vendored file carries a header. These
// must round-trip byte-identically too.
const FIXTURE_DIR = join(process.cwd(), "fixtures", "md");

describe("hand-written md fixtures round-trip byte-identically", () => {
  const fixtures = readdirSync(FIXTURE_DIR).filter((name) => name.endsWith(".md"));

  it("has fixtures to test", () => {
    expect(fixtures.length).toBeGreaterThan(0);
  });

  for (const name of fixtures) {
    it(name, () => {
      const original = readFileSync(join(FIXTURE_DIR, name), "utf8");
      expect(serializeMarkdown(parseMarkdown(original))).toBe(original);
    });
  }

  for (const name of fixtures) {
    it(`${name} (CRLF)`, () => {
      const original = readFileSync(join(FIXTURE_DIR, name), "utf8").replaceAll("\n", "\r\n");
      expect(serializeMarkdown(parseMarkdown(original))).toBe(original);
    });
  }

  for (const name of fixtures) {
    it(`${name} (no final newline)`, () => {
      const original = readFileSync(join(FIXTURE_DIR, name), "utf8").replace(/\n$/, "");
      expect(serializeMarkdown(parseMarkdown(original))).toBe(original);
    });
  }
});

describe("vendored jupytext md corpus round-trips byte-identically", () => {
  const corpus = readdirSync(CORPUS_DIR, { recursive: true })
    .map((entry) => String(entry).replaceAll("\\", "/"))
    // Vendored fixtures live in subdirectories; the corpus README.md at the
    // root is documentation, not a round-trip fixture.
    .filter((rel) => rel.includes("/") && rel.endsWith(".md"))
    .sort();

  it("found the corpus", () => {
    expect(corpus.length).toBeGreaterThan(20);
  });

  for (const rel of corpus) {
    it(rel, () => {
      const original = readFileSync(join(CORPUS_DIR, rel), "utf8");
      expect(serializeMarkdown(parseMarkdown(original))).toBe(original);
    });
  }

  for (const rel of corpus) {
    it(`${rel} (CRLF)`, () => {
      const original = readFileSync(join(CORPUS_DIR, rel), "utf8").replaceAll("\n", "\r\n");
      expect(serializeMarkdown(parseMarkdown(original))).toBe(original);
    });
  }

  for (const rel of corpus) {
    it(`${rel} (no final newline)`, () => {
      const original = readFileSync(join(CORPUS_DIR, rel), "utf8").replace(/\n$/, "");
      expect(serializeMarkdown(parseMarkdown(original))).toBe(original);
    });
  }
});

describe("degenerate markdown inputs", () => {
  it("empty file", () => {
    expect(serializeMarkdown(parseMarkdown(""))).toBe("");
  });

  it("single newline", () => {
    expect(serializeMarkdown(parseMarkdown("\n"))).toBe("\n");
  });

  it("plain prose, no header", () => {
    const text = "Just some prose.\n";
    expect(serializeMarkdown(parseMarkdown(text))).toBe(text);
  });

  it("prose with no final newline", () => {
    const text = "Just some prose.";
    expect(serializeMarkdown(parseMarkdown(text))).toBe(text);
  });
});
