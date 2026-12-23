/**
 * nbformat v4 notebook -> markdown-format text.
 *
 * Faithful port of jupytext 1.19.4's MarkdownCellExporter (`cell_to_text.py`)
 * and the markdown branch of TextNotebookConverter.writes (`jupytext.py`), for
 * format version 1.3. The markdown writer is close to a deterministic inverse
 * of the reader, so — as with percent — an unmodified round trip is
 * byte-identical without stashing every cell verbatim; only the `---` YAML
 * header is preserved verbatim (jupytext re-dumps it non-identically).
 *
 * Per-cell rules:
 *  - markdown cell: emit its source as-is, unless it carries metadata or would
 *    re-parse into a shorter/different cell — then wrap it in `<!-- #region -->`
 *    (the round-trip protection check re-runs the reader over the source).
 *  - code cell: a ```` ```<lang> <options> ```` fence (escalated to more
 *    backticks when the source itself contains a fence), body verbatim.
 *  - raw cell: `<!-- #raw -->`.
 *  - cross-language code (a `%%R` first line) becomes a ```` ```R ```` fence.
 *
 * Blank lines: one between cells, with an extra blank between two consecutive
 * markdown cells that carry no HTML-comment markers (jupytext's rule), and a
 * `lines_to_next_cell` override when the reader recorded a non-default gap.
 */

import { cellLanguage, isActive, metadataToText } from "../cellMetadata.js";
import { headerCellUnchanged, type SynthesizeHeaderOptions } from "../headerCore.js";
import { sourceToLines, type Notebook, type NotebookCell } from "../types.js";
import { mainLanguageFromMetadata, threeBackticksOrMore } from "./format.js";
import {
  buildMarkdownHeader,
  changedMarkdownJupyterMetadata,
  emitStashedMarkdownHeader,
} from "./header.js";
import { readMarkdownCell } from "./parse.js";

/** Options for {@link serializeMarkdown} (parity with percent's serializer). */
export type SerializeMarkdownOptions = SynthesizeHeaderOptions;

// Cell metadata that must not enter the text option string (jupytext's
// _IGNORE_CELL_METADATA + our round-trip stash key). metadata_to_text also
// drops the _JUPYTEXT_CELL_METADATA keys, but we strip them up front too.
const IGNORE_CELL_METADATA = new Set([
  "autoscroll",
  "collapsed",
  "scrolled",
  "trusted",
  "execution",
  "ExecuteTime",
  "skipline",
  "noskipline",
  "cell_marker",
  "lines_to_next_cell",
  "lines_to_end_of_cell_marker",
  "text_as_notebook",
]);

/** cell_source: lines with a trailing "" when the source ends in a newline / is empty. */
function cellSource(cell: NotebookCell): string[] {
  const text = Array.isArray(cell.source) ? cell.source.join("") : cell.source;
  if (text === "") {
    return [""];
  }
  if (text.endsWith("\n")) {
    return text.slice(0, -1).split("\n").concat([""]);
  }
  return text.split("\n");
}

/** The exportable cell metadata: user keys minus the ignored/internal ones. */
function exporterMetadata(cell: NotebookCell): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(cell.metadata ?? {})) {
    if (!IGNORE_CELL_METADATA.has(key)) {
      out[key] = (cell.metadata as Record<string, unknown>)[key];
    }
  }
  return out;
}

/** One cell's text plus the facts the blank-line loop needs. */
interface ExportedCell {
  text: string[];
  isCode: boolean;
  linesToNextCell: number | null;
}

/** Port of MarkdownCellExporter for a single cell. Mutates its local metadata. */
class MarkdownCellExporter {
  private readonly cellType: NotebookCell["cell_type"];
  private source: string[];
  private readonly metadata: Record<string, unknown>;
  private language: string;
  private readonly linesToNextCell: number | null;

  constructor(cell: NotebookCell, defaultLanguage: string) {
    this.cellType = cell.cell_type;
    this.source = cellSource(cell);
    this.metadata = exporterMetadata(cell);

    const detected = cellLanguage(this.source, defaultLanguage);
    if (detected.matched) {
      this.source = this.source.slice(1);
      if (detected.magicArgs) {
        this.metadata["magic_args"] = detected.magicArgs;
      }
      this.metadata["language"] = detected.language;
      this.language = detected.language;
    } else {
      this.language =
        typeof this.metadata["language"] === "string"
          ? (this.metadata["language"] as string)
          : defaultLanguage;
    }

    // Raw cells get an empty `active` scope so is_active(.md) is False and they
    // are written as `<!-- #raw -->` (jupytext's BaseCellExporter default).
    const tags = Array.isArray(this.metadata["tags"]) ? (this.metadata["tags"] as unknown[]) : [];
    if (
      this.cellType === "raw" &&
      !("active" in this.metadata) &&
      !tags.some((t) => typeof t === "string" && t.startsWith("active-"))
    ) {
      this.metadata["active"] = "";
    }

    const raw = cell.metadata?.lines_to_next_cell;
    this.linesToNextCell =
      typeof raw === "number" && Number.isInteger(raw) && raw >= 0 ? raw : null;
  }

  private isCode(): boolean {
    if (this.cellType === "code") {
      return true;
    }
    const tags = Array.isArray(this.metadata["tags"]) ? (this.metadata["tags"] as unknown[]) : [];
    return (
      (this.cellType === "raw" && "active" in this.metadata) ||
      tags.some((t) => typeof t === "string" && t.startsWith("active-"))
    );
  }

  private htmlComment(code: string): string[] {
    const meta = { ...this.metadata };
    delete meta["region_name"];
    const optionText = metadataToText(null, meta);
    const start =
      Object.keys(meta).length > 0 ? `<!-- #${code} ${optionText} -->` : `<!-- #${code} -->`;
    return [start, ...this.source, `<!-- #end${code} -->`];
  }

  private codeToText(): string[] {
    const source = [...this.source];
    if (this.metadata["active"] === "") {
      delete this.metadata["active"];
    }
    if (typeof this.metadata["language"] === "string") {
      this.language = this.metadata["language"] as string;
      delete this.metadata["language"];
    }
    if (this.cellType === "raw" && !isActive(this.metadata, "md", false)) {
      return this.htmlComment("raw");
    }
    const options = metadataToText(this.language, this.metadata);
    const delimiter = threeBackticksOrMore(this.source);
    return [delimiter + options, ...source, delimiter];
  }

  /** cell_to_text: the cell's text representation. Mutates metadata. */
  private cellToText(): string[] {
    if (this.cellType === "markdown") {
      let protect: boolean;
      if (Object.keys(this.metadata).length > 0) {
        protect = true;
      } else {
        // Would the source re-parse into a shorter cell or a different type?
        const { cell, pos } = readMarkdownCell(this.source);
        protect = pos < this.source.length || cell.cell_type !== this.cellType;
      }
      if (protect) {
        const regionName =
          typeof this.metadata["region_name"] === "string"
            ? (this.metadata["region_name"] as string)
            : "region";
        return this.htmlComment(regionName);
      }
      return this.source;
    }
    return this.codeToText();
  }

  export(): ExportedCell {
    const text = this.cellToText();
    return { text, isCode: this.isCode(), linesToNextCell: this.linesToNextCell };
  }
}

export function serializeMarkdown(
  notebook: Notebook,
  options: SerializeMarkdownOptions = {},
): string {
  const stash = notebook.metadata?.text_as_notebook ?? {};
  const eol = stash.crlf ? "\r\n" : "\n";
  const bom = stash.bom ? "\uFEFF" : "";
  const allCells = notebook.cells ?? [];

  const meta = (notebook.metadata ?? {}) as Record<string, unknown>;
  const defaultLanguage = mainLanguageFromMetadata(meta);

  // Header: reproduce the verbatim stash (reassembling only an edited raw cell
  // or a changed kernel), or synthesize one for a fresh/converted notebook.
  const header: string[] = [];
  // (only the first such cell: a pasted copy is written like any other raw cell)
  const headerCell = stash.header
    ? allCells.find((c) => c.metadata?.text_as_notebook?.from_header)
    : undefined;
  if (stash.header) {
    const editedRawCell =
      headerCell && !headerCellUnchanged(headerCell) ? sourceToLines(headerCell.source) : null;
    const kernelUpdates = changedMarkdownJupyterMetadata(stash.header, meta);
    header.push(...emitStashedMarkdownHeader(stash.header, editedRawCell, kernelUpdates));
  } else if (options.synthesizeHeader) {
    const synthesized = buildMarkdownHeader(meta);
    if (synthesized) {
      header.push(...synthesized);
    }
  }

  const cells = allCells.filter((c) => c !== headerCell);
  const exported = cells.map((cell) => new MarkdownCellExporter(cell, defaultLanguage).export());

  // Blank-line accounting, mirroring jupytext's reversed concatenation.
  let lines: string[] = [];
  for (let i = exported.length - 1; i >= 0; i--) {
    const cell = exported[i]!;
    const text = [...cell.text];

    let ltnc = cell.linesToNextCell;
    if (ltnc === null) {
      // pep8_lines_between_cells for .md: 1 unless there is no following text.
      ltnc = 1;
    }
    for (let b = 0; b < ltnc; b++) {
      text.push("");
    }

    // Extra blank between two consecutive markdown cells without HTML markers.
    if (!cell.isCode) {
      const next = exported[i + 1];
      if (
        next &&
        !next.isCode &&
        !cell.text[0]!.startsWith("<!-- #") &&
        !next.text[0]!.startsWith("<!-- #")
      ) {
        text.push("");
      }
    }

    lines = [...text, ...lines];
  }

  // Header-to-first-cell gap: for a stashed header, reproduce the exact blank
  // count it recorded (absent ⇒ 0, so a header immediately followed by content
  // stays byte-identical); for a synthesized header, jupytext's single blank.
  let headerLines: string[] = [];
  if (header.length > 0) {
    const headerBlanks = stash.header ? (stash.header_blank_lines ?? 0) : 1;
    headerLines = [...header, ...Array(headerBlanks).fill("")];
  }

  const all = [...headerLines, ...lines];
  if (all.length === 0) {
    return bom;
  }
  let result = all.join(eol);
  if (stash.no_final_newline && result.endsWith(eol)) {
    result = result.slice(0, -eol.length);
  }
  return bom + result;
}
