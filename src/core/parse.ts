/**
 * Percent-format text -> nbformat v4 notebook.
 *
 * Follows jupytext 1.19.4's DoublePercentScriptCellReader semantics (marker
 * grammar, string-literal guard, trailing-blank-line accounting, magic
 * unescaping) while stashing enough verbatim detail (marker lines, header,
 * EOL style) under the `text_as_notebook` metadata key for the serializer to
 * reproduce the input byte-for-byte.
 */

import { cellMagicLine, isActive, isCellMagicLanguage } from "./cellMetadata.js";
import { headerRawCellLines, parseJupyterHeaderMetadata, selectJupyterMetadata } from "./header.js";
import { uncommentMagic } from "./magics.js";
import { isCellMarker, parseMarker } from "./marker.js";
import { canonicalCellLines } from "./serialize.js";
import { StringParser } from "./stringParser.js";
import {
  linesToSource,
  type CellMetadata,
  type Notebook,
  type NotebookCell,
  type NotebookMetadata,
  type NotebookStash,
} from "./types.js";

const BLANK_RE = /^\s*$/;
const ENCODING_RE = /^#.*coding[:=]\s*([-\w.]+)/;
const YAML_HEADER_DELIMITER_RE = /^#\s*---\s*$/;

/** jupytext's uncomment(): strict column-0 strip of "# " (or bare "#"). */
function uncomment(lines: string[]): string[] {
  return lines.map((line) =>
    line.startsWith("# ") ? line.slice(2) : line.startsWith("#") ? line.slice(1) : line,
  );
}

/**
 * jupytext's extract_content triple-quote branch (cell_reader.py, H3-4b / #305):
 * a not-active-as-code cell whose body (trimmed) is a single `r'''…'''` /
 * `"""…"""` string is stored with the quotes stripped. Returns the inner lines
 * plus the `cell_marker` to record — `null` when jupytext strips the quotes but
 * records no marker (an inline, not own-line, unprefixed triple quote) — or the
 * whole result is `null` when there is no leading/trailing triple quote at all.
 */
function extractTripleQuote(
  lines: string[],
): { content: string[]; cellMarker: string | null } | null {
  let content = lines.join("\n").trim();
  for (const prefix of ["", "r", "R"]) {
    for (const triple of ['"""', "'''"]) {
      let left = prefix + triple;
      let right = triple;
      if (
        content.startsWith(left) &&
        content.endsWith(right) &&
        content.length >= left.length + right.length
      ) {
        content = content.slice(left.length, content.length - right.length);
        // Trim a first/last line return into the marker (jupytext's own-line form).
        if (content.startsWith("\n")) {
          content = content.slice(1);
          left = left + "\n";
        }
        if (content.endsWith("\n")) {
          content = content.slice(0, -1);
          right = "\n" + right;
        }
        let cellMarker: string | null;
        if (prefix === "") {
          cellMarker = left.length === 4 && right.length === 4 ? left.slice(0, 3) : null;
        } else if (left.length - 1 === 4 && right.length === 4) {
          cellMarker = left.slice(0, 4);
        } else {
          cellMarker = left + "," + right;
        }
        return { content: content === "" ? [] : content.split("\n"), cellMarker };
      }
    }
  }
  return null;
}

export function parsePercent(text: string): Notebook {
  const stash: NotebookStash = {};

  if (text.startsWith("\uFEFF")) {
    stash.bom = true;
    text = text.slice(1);
  }
  // Line-ending style: normalize to \n internally, restore on serialize.
  if (text.includes("\r\n")) {
    stash.crlf = true;
    text = text.replaceAll("\r\n", "\n");
  }
  if (text !== "" && !text.endsWith("\n")) {
    stash.no_final_newline = true;
  }

  let lines = text.split("\n");
  if (!stash.no_final_newline) {
    lines.pop(); // drop the empty string after the final newline
  }

  // Leading header: shebang, coding line, `# ---` YAML block — preserved verbatim.
  const header: string[] = [];
  let pos = 0;
  if (lines[pos]?.startsWith("#!")) {
    header.push(lines[pos]!);
    pos++;
  }
  if (pos < lines.length && ENCODING_RE.test(lines[pos]!)) {
    header.push(lines[pos]!);
    pos++;
  }
  let yamlInner: string[] | null = null;
  if (pos < lines.length && YAML_HEADER_DELIMITER_RE.test(lines[pos]!)) {
    let close = -1;
    for (let i = pos + 1; i < lines.length && lines[i]!.startsWith("#"); i++) {
      if (YAML_HEADER_DELIMITER_RE.test(lines[i]!)) {
        close = i;
        break;
      }
    }
    if (close > pos) {
      header.push(...lines.slice(pos, close + 1));
      yamlInner = lines.slice(pos + 1, close);
      pos = close + 1;
    }
  }
  let headerBlanks = 0;
  while (pos < lines.length && BLANK_RE.test(lines[pos]!)) {
    headerBlanks++;
    pos++;
  }
  if (header.length > 0) {
    stash.header = header;
  }
  if (headerBlanks > 0) {
    stash.header_blank_lines = headerBlanks;
  }

  lines = lines.slice(pos);

  const cells: NotebookCell[] = [];

  // H3-4e: peel non-`jupyter:` YAML-header content into a leading raw cell so it
  // is visible/editable in the notebook UI (jupytext's header_to_metadata_and_cell).
  // The whole header stays stashed verbatim; this raw cell is consumed by it on
  // write (or, if edited, reassembled), so byte-identical round trips still hold.
  if (yamlInner) {
    const nonJupyter = headerRawCellLines(yamlInner);
    if (nonJupyter.length > 0) {
      const rawLines = ["---", ...nonJupyter, "---"];
      cells.push({
        cell_type: "raw",
        source: linesToSource(rawLines),
        metadata: { text_as_notebook: { from_header: true, header_source: rawLines.join("\n") } },
      });
    }
  }

  let start = 0;
  while (start < lines.length) {
    const implicit = !isCellMarker(lines[start]!);
    const parsedMarker = implicit ? null : parseMarker(lines[start]!);
    const cellType = parsedMarker ? parsedMarker.cellType : "code";
    const language = parsedMarker ? parsedMarker.language : null;
    const cellMeta = parsedMarker ? parsedMarker.metadata : {};
    const contentStart = implicit ? start : start + 1;

    // Find the next cell marker, ignoring markers inside string literals.
    // Like jupytext, the string-parser state is fresh for each cell.
    const parser = new StringParser();
    if (!implicit) {
      parser.readLine(lines[start]!);
    }
    let next = lines.length;
    for (let i = contentStart; i < lines.length; i++) {
      if (!parser.isQuoted() && i > start && isCellMarker(lines[i]!)) {
        next = i;
        break;
      }
      parser.readLine(lines[i]!);
    }

    // Trailing blank lines before the next marker (jupytext strips at most
    // two, and only two when the third-to-last content line is non-blank).
    let contentEnd = next;
    const region = lines.slice(start, next);
    const lastTwoBlank =
      region.length >= 3 &&
      !BLANK_RE.test(region[region.length - 3]!) &&
      BLANK_RE.test(region[region.length - 2]!) &&
      BLANK_RE.test(region[region.length - 1]!);
    if (lastTwoBlank) {
      contentEnd = next - 2;
    } else if (next > start && BLANK_RE.test(lines[next - 1]!) && contentStart < next) {
      contentEnd = next - 1;
    }

    // jupytext's count_lines_to_next_cell, with explicit_eoc = false:
    // at end of file, one "line to next cell" is the final newline itself.
    let linesToNextCell: number;
    if (contentEnd < lines.length) {
      linesToNextCell = next - contentEnd + (next >= lines.length ? 1 : 0);
    } else {
      linesToNextCell = 1;
    }

    const rawContent = lines.slice(contentStart, contentEnd);

    // Body decommenting, per jupytext's extract_content:
    //  - a raw cell that got its type from `active=…` (not `[raw]`) and is
    //    active as a script keeps its body verbatim except for magic
    //    unescaping (jupytext sets `comment = ""` for it);
    //  - a cell that is inactive for `.py` (H3-4c: `run_control={"frozen":
    //    true}`, `active="ipynb"`) or a cross-language cell magic (H3-4a:
    //    `language="R"`) is plain-uncommented one `# ` level;
    //  - otherwise the H1/H2 rules: magic unescaping for code, plain
    //    uncommenting for markdown/raw.
    const explicitType = parsedMarker?.explicit ?? false;
    const activeRaw = cellType === "raw" && !explicitType && isActive(cellMeta, "py");
    const inactive = !isActive(cellMeta, "py");
    const crossLanguage = language !== null && language !== "python" && !("active" in cellMeta);

    // Triple-quote cell markers (H3-4b): a not-active-as-code cell whose body is
    // wrapped in `r'''…'''` / `"""…"""` is stored with the wrapping stripped and
    // the marker stashed in `cell_marker`. This precedes the H1/H2 decommenting
    // (extract_content checks it first) and only fires when the body literally
    // opens/closes with a triple quote, so `# `-commented bodies are unaffected.
    let source: string[] | null = null;
    if (!isActive(cellMeta, "py", cellType === "code")) {
      const tripleQuote = extractTripleQuote(rawContent);
      if (tripleQuote) {
        source = tripleQuote.content;
        if (tripleQuote.cellMarker !== null) {
          cellMeta["cell_marker"] = tripleQuote.cellMarker;
        }
      }
    }
    if (source === null) {
      if (activeRaw) {
        source = uncommentMagic(rawContent);
      } else if (inactive || crossLanguage) {
        source = uncomment(rawContent);
      } else if (cellType === "code") {
        source = uncommentMagic(rawContent);
      } else {
        source = uncomment(rawContent);
      }
    }

    // Reconstruct the `%%R` / `%%html` / `%%latex` magic line from the marker's
    // language (+ magic_args), mirroring languages.set_main_and_cell_language.
    if (isCellMagicLanguage(language)) {
      const magicArgs = cellMeta["magic_args"];
      delete cellMeta["magic_args"];
      source = [cellMagicLine(language, magicArgs), ...source];
    } else if (language !== null && language !== "python") {
      cellMeta["language"] = language;
    }

    const metadata: CellMetadata = { ...cellMeta };
    if (linesToNextCell !== 1) {
      metadata.lines_to_next_cell = linesToNextCell;
    }
    if (implicit) {
      metadata.text_as_notebook = { implicit: true };
    } else {
      metadata.text_as_notebook = { marker: lines[start]! };
    }

    const cell: NotebookCell = {
      cell_type: cellType,
      source: linesToSource(source),
      metadata,
    };
    if (cellType === "code") {
      cell.outputs = [];
      cell.execution_count = null;
    }
    // Text cells only: magics in code are always written commented.
    if (cellType !== "code") {
      const original = lines.slice(start, contentEnd).join("\n");
      const written = canonicalCellLines(cell, false).join("\n");
      if (written !== original) {
        const verbatim = { written, original, ...(parser.isQuoted() ? { unclosed: true } : {}) };
        metadata.text_as_notebook = { ...metadata.text_as_notebook, verbatim };
      }
    }
    cells.push(cell);

    start = next;
  }

  // Surface the header's `jupyter: {kernelspec, language_info}` as
  // real notebook metadata so the opened notebook reflects the recorded kernel.
  // Purely additive — the header also stays stashed verbatim, so serialize still
  // reproduces the input byte-for-byte (the stash, not this metadata, is what it
  // writes). Also survives `toPortableNotebook` into a converted `.ipynb`.
  const metadata: NotebookMetadata = {};
  if (yamlInner) {
    Object.assign(metadata, selectJupyterMetadata(parseJupyterHeaderMetadata(yamlInner)));
  }
  if (Object.keys(stash).length > 0) {
    metadata.text_as_notebook = stash;
  }

  return {
    nbformat: 4,
    nbformat_minor: 5,
    metadata,
    cells,
  };
}
