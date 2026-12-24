/**
 * Detect a non-`# %%` separator convention on a `.py` and rewrite it in place
 * to `# %%`. Only explicit separators are handled:
 *
 *  - **Databricks** exports (`# Databricks notebook source` header,
 *    `# COMMAND ----------` cell separators). `# MAGIC %md` cells are
 *    converted to real `# %% [markdown]` cells; other `# MAGIC %<lang>` cells
 *    (sql, sh, scala, …) are cross-language cell magics (H3-4a territory) —
 *    v1 just gives them a `# %%` marker and leaves their `# MAGIC` lines
 *    commented, same punt the plan calls out.
 *  - **Legacy nbconvert markers** (`# In[n]:` / `# <codecell>`) — these are
 *    already cell boundaries to `parsePercent` (H3-4d), stashed verbatim for
 *    byte-identical round trips. Converting is just parse + re-serialize
 *    with the per-cell marker stash dropped, so `serializePercent` falls
 *    back to its canonical-`# %%` reconstruction path for every cell.
 *  - **jupytext light** explicit `# +` / `# -` region markers. Per Martin:
 *    "replace `# +` and leave whitespace intact" — blank-line-inferred cell
 *    boundaries (jupytext's actual light-format grammar) are NOT split; only
 *    content already bracketed by an explicit `# +...`/`# -` pair becomes its
 *    own cell. Text outside any explicit region is left as a single
 *    unmarked chunk, same as today's byte-identical foreign-convention
 *    preservation.
 *
 * This module is pure text in, text out — no notebook JSON round trip for
 * Databricks/light (there is nothing to gain from one), and no `vscode`
 * imports, matching the rest of `src/core`.
 */

import { restoreLineEndings } from "./lineEndings.js";
import { isCellMarker, isLegacyMarker } from "./marker.js";
import { parsePercent } from "./parse.js";
import { serializePercent } from "./serialize.js";
import { StringParser } from "./stringParser.js";

export type ForeignConvention = "databricks" | "legacy-markers" | "light-markers";

export interface ConventionDetection {
  convention: ForeignConvention;
  /** Number of cells the conversion would produce. */
  cellCount: number;
  /** Extra caveats to surface in the confirmation dialog (may be empty). */
  notes: string[];
}

const DATABRICKS_HEADER = "# Databricks notebook source";
const DATABRICKS_SEPARATOR_RE = /^# COMMAND -+\s*$/;
const DATABRICKS_MAGIC_LANG_RE = /^# MAGIC %([\w-]+)\s*(.*)$/;
const DATABRICKS_MAGIC_LINE_RE = /^# MAGIC ?(.*)$/;

// Column 0 only, like jupytext. Text after `+` needs a space before it unless it is
// a [type] or {metadata}: a `# +-----+` table border is not a marker.
const LIGHT_START_RE = /^#\s*\+(\s.*|[[{].*)?$/;
const LIGHT_END_RE = /^#\s*-\s*$/;

interface NormalizedText {
  lines: string[];
  bom: boolean;
  crlf: boolean;
  noFinalNewline: boolean;
}

/** BOM/CRLF/final-newline handling, matching parsePercent's own normalization. */
function normalizeLines(text: string): NormalizedText {
  const bom = text.startsWith("\uFEFF");
  if (bom) {
    text = text.slice(1);
  }
  let crlf = false;
  if (text.includes("\r\n")) {
    crlf = true;
    text = text.replaceAll("\r\n", "\n");
  }
  const noFinalNewline = text !== "" && !text.endsWith("\n");
  const lines = text.split("\n");
  if (!noFinalNewline) {
    lines.pop();
  }
  return { lines, bom, crlf, noFinalNewline };
}

function denormalizeLines(lines: string[], { bom, crlf, noFinalNewline }: NormalizedText): string {
  const start = bom ? "\uFEFF" : "";
  if (lines.length === 0) {
    return start;
  }
  const eol = crlf ? "\r\n" : "\n";
  return start + lines.join(eol) + (noFinalNewline ? "" : eol);
}

interface DatabricksResult {
  lines: string[];
  cellCount: number;
  magicLanguages: string[];
}

/** `bodyLines` excludes the `# Databricks notebook source` header line. */
function convertDatabricksBody(bodyLines: string[]): DatabricksResult {
  const segments: string[][] = [];
  let current: string[] = [];
  for (const line of bodyLines) {
    if (DATABRICKS_SEPARATOR_RE.test(line)) {
      segments.push(current);
      current = [];
    } else {
      current.push(line);
    }
  }
  segments.push(current);

  const out: string[] = [];
  let cellCount = 0;
  const magicLanguages: string[] = [];

  segments.forEach((seg, idx) => {
    // Databricks pads a block with a blank line right after the separator, so
    // the `# MAGIC %<lang>` declaration (if any) isn't necessarily seg[0].
    const declIdx = seg.findIndex((line) => line.trim() !== "");
    const magicMatch = declIdx === -1 ? null : DATABRICKS_MAGIC_LANG_RE.exec(seg[declIdx]!);

    if (magicMatch && (magicMatch[1] === "md" || magicMatch[1] === "md-sandbox")) {
      // The body stays commented, as percent format requires: a bare `# Title`
      // would read back as plain "Title". Text may follow `%md` on its own line.
      const body = seg.flatMap((line, i) => {
        const content = i === declIdx ? magicMatch[2]! : DATABRICKS_MAGIC_LINE_RE.exec(line)?.[1];
        if (content === undefined) return [line];
        if (content === "") return i === declIdx ? [] : ["#"];
        return ["# " + content];
      });
      out.push("# %% [markdown]", ...body);
      cellCount++;
      return;
    }

    if (magicMatch) {
      magicLanguages.push(magicMatch[1]!);
    }

    // The block before the first separator has no separator marking it as a
    // deliberate cell (mirrors percent format's own markerless-first-cell
    // convention) — skip it if it turned out to be empty.
    if (idx === 0) {
      if (declIdx !== -1) {
        out.push(...seg);
        cellCount++;
      }
      return;
    }

    out.push("# %%", ...seg);
    cellCount++;
  });

  return { lines: out, cellCount, magicLanguages };
}

interface LightResult {
  lines: string[];
  cellCount: number;
}

/** Which lines are light markers, ignoring look-alikes inside string literals. */
function findLightMarkers(lines: string[]): ("start" | "end" | null)[] {
  let parser = new StringParser();
  return lines.map((line) => {
    if (!parser.isQuoted() && LIGHT_START_RE.test(line)) {
      parser = new StringParser();
      return "start";
    }
    const isEnd = !parser.isQuoted() && LIGHT_END_RE.test(line);
    parser.readLine(line);
    return isEnd ? "end" : null;
  });
}

function convertLightBody(lines: string[]): LightResult {
  interface Segment {
    /** The `# %%` line for an explicit region; null for text outside one. */
    marker: string | null;
    lines: string[];
  }
  const markers = findLightMarkers(lines);
  const segments: Segment[] = [];
  let plain: string[] = [];
  let i = 0;
  while (i < lines.length) {
    if (markers[i] !== "start") {
      plain.push(lines[i]!);
      i++;
      continue;
    }
    segments.push({ marker: null, lines: plain });
    plain = [];

    // Both formats share the grammar after the marker: title, [type], metadata.
    const marker = `# %% ${(LIGHT_START_RE.exec(lines[i]!)![1] ?? "").trim()}`.trimEnd();
    i++;
    const body: string[] = [];
    while (i < lines.length && markers[i] === null) {
      body.push(lines[i]!);
      i++;
    }
    if (markers[i] === "end") {
      i++; // percent cells need no end marker — drop it
    }
    segments.push({ marker, lines: body });
  }
  segments.push({ marker: null, lines: plain });

  const out: string[] = [];
  let cellCount = 0;
  segments.forEach((seg, idx) => {
    if (seg.marker === null) {
      const hasContent = seg.lines.some((line) => line.trim() !== "");
      // Only the very first plain run can stay markerless (percent's implicit-
      // first-cell convention); a later one needs its own `# %%` to stay a
      // cell distinct from the explicit region before it. An empty run is
      // just inter-cell spacing, not a cell of its own.
      if (idx === 0) {
        out.push(...seg.lines);
        if (hasContent) cellCount++;
      } else if (hasContent) {
        out.push("# %%", ...seg.lines);
        cellCount++;
      } else {
        out.push(...seg.lines);
      }
      return;
    }
    out.push(seg.marker, ...seg.lines);
    cellCount++;
  });

  return { lines: declarePercentFormat(out), cellCount };
}

/** jupytext believes the format named in the YAML header over the markers. */
function declarePercentFormat(lines: string[]): string[] {
  const isFence = (line: string) => /^#\s*---\s*$/.test(line);
  const open = lines.slice(0, 3).findIndex(isFence);
  const close = lines.findIndex((line, i) => i > open && (isFence(line) || !line.startsWith("#")));
  if (open === -1 || close === -1 || !isFence(lines[close]!)) {
    return lines;
  }
  const header = lines.slice(open, close);
  if (!header.some((line) => /^#\s+format_name: light\s*$/.test(line))) {
    return lines;
  }
  const converted = header.map((line) =>
    line.replace(/^(#\s+format_name: ).*$/, "$1percent").replace(/^(#\s+format_version: ).*$/, "$1'1.3'"),
  );
  return [...lines.slice(0, open), ...converted, ...lines.slice(close)];
}

function convertLegacyMarkers(text: string): string {
  const notebook = parsePercent(text);
  for (const cell of notebook.cells) {
    if (cell.metadata.text_as_notebook?.marker !== undefined) {
      delete cell.metadata.text_as_notebook.marker;
    }
  }
  return serializePercent(notebook);
}

function legacyMarkerCellCount(text: string): number {
  return parsePercent(text).cells.filter((cell) => !cell.metadata.text_as_notebook?.from_header).length;
}

/** Cheap heuristics: Databricks header, legacy nbconvert markers, jupytext-light `# +`. First match wins. */
export function detectForeignConvention(text: string): ConventionDetection | null {
  const { lines } = normalizeLines(text);

  if (lines[0]?.trimEnd() === DATABRICKS_HEADER) {
    const result = convertDatabricksBody(lines.slice(1));
    const notes: string[] = [];
    if (result.magicLanguages.length > 0) {
      const unique = [...new Set(result.magicLanguages)].join(", ");
      notes.push(
        `Keeps ${result.magicLanguages.length} cross-language magic cell(s) (${unique}) commented — ` +
          "Databricks magics aren't converted in v1.",
      );
    }
    return { convention: "databricks", cellCount: result.cellCount, notes };
  }

  if (lines.some(isLegacyMarker)) {
    return { convention: "legacy-markers", cellCount: legacyMarkerCellCount(text), notes: [] };
  }

  // Not in a percent file: there, `# + milk` is a list item in a Markdown cell.
  if (!lines.some(isCellMarker) && findLightMarkers(lines).includes("start")) {
    const result = convertLightBody(lines);
    return {
      convention: "light-markers",
      cellCount: result.cellCount,
      notes: ["Only explicit `# +` / `# -` markers are converted — blank-line-inferred cell boundaries are left as-is."],
    };
  }

  return null;
}

export function convertForeignConvention(text: string, convention: ForeignConvention): string {
  if (convention === "legacy-markers") {
    return restoreLineEndings(convertLegacyMarkers(text), text);
  }
  const normalized = normalizeLines(text);
  const { lines } = normalized;
  const result =
    convention === "databricks" ? convertDatabricksBody(lines.slice(1)) : convertLightBody(lines);
  return restoreLineEndings(denormalizeLines(result.lines, normalized), text);
}
