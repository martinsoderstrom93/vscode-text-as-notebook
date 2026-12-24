/**
 * nbformat v4 wire types (the subset we produce/consume) plus the round-trip
 * stash this extension uses to keep `.py` -> ipynb -> `.py` byte-stable.
 *
 * The stash lives under the `text_as_notebook` metadata key on the notebook
 * and on individual cells. It only ever exists in the transient ipynb bytes
 * handed to the Jupyter serializer — it is never written to disk as ipynb —
 * and it is consumed (not re-emitted) when serializing back to percent text.
 */

export type CellType = "code" | "markdown" | "raw";

export interface CellStash {
  /** The original marker line, verbatim (indentation, extra `%`s, title, JSON). */
  marker?: string;
  /** True for content that appeared before the first cell marker. */
  implicit?: boolean;
  /**
   * True for a leading raw cell peeled from non-`jupyter:` YAML header content
   * (H3-4e). Such a cell is reproduced by the notebook's verbatim header stash,
   * so it is consumed (not emitted as a normal cell) on serialize.
   */
  from_header?: boolean;
  /** The peeled raw cell's source at read time, to detect header edits on write. */
  header_source?: string;
  /**
   * The cell's lines on disk, when the serializer would write them differently.
   * As long as it still produces `written`, the cell has not been edited and
   * `original` goes back to disk.
   */
  verbatim?: {
    written: string;
    original: string;
    /**
     * `original` opens a region, fence or string that it never closes. It would
     * swallow any cell after it, so it is only used while the cell is the last one.
     */
    unclosed?: boolean;
  };
}

export interface CellMetadata {
  /**
   * Blank lines between this cell's content and the next marker
   * (jupytext-standard key; for the last cell, 1 means "just the final
   * newline"). Only present when it differs from the default of 1.
   */
  lines_to_next_cell?: number;
  text_as_notebook?: CellStash;
  [key: string]: unknown;
}

export interface NotebookCell {
  cell_type: CellType;
  /** nbformat multiline string: lines each ending "\n" except the last. */
  source: string | string[];
  metadata: CellMetadata;
  /** Code cells only. */
  outputs?: unknown[];
  /** Code cells only. */
  execution_count?: number | null;
}

export interface NotebookStash {
  /** Verbatim leading lines: shebang, coding comment, `# ---` YAML header. */
  header?: string[];
  /** Blank lines between the header (or file start) and the first cell. */
  header_blank_lines?: number;
  /** Present (true) when the source file started with a UTF-8 byte order mark. */
  bom?: boolean;
  /** Present (true) when the source file used CRLF line endings. */
  crlf?: boolean;
  /** Present (true) when the source file did not end with a newline. */
  no_final_newline?: boolean;
}

export interface NotebookMetadata {
  text_as_notebook?: NotebookStash;
  [key: string]: unknown;
}

export interface Notebook {
  nbformat: 4;
  nbformat_minor: number;
  metadata: NotebookMetadata;
  cells: NotebookCell[];
}

/** Normalize an nbformat multiline source into an array of lines (no "\n"s). */
export function sourceToLines(source: string | string[]): string[] {
  const text = Array.isArray(source) ? source.join("") : source;
  if (text === "") {
    return [];
  }
  return text.split("\n");
}

/** Turn lines into canonical nbformat source: "\n" on all lines but the last. */
export function linesToSource(lines: string[]): string[] {
  if (lines.length === 0 || (lines.length === 1 && lines[0] === "")) {
    return [];
  }
  return lines.map((line, i) => (i < lines.length - 1 ? line + "\n" : line));
}
