/**
 * Cell-marker option grammar, ported from jupytext 1.19.4
 * (src/jupytext/cell_metadata.py). Shared by the H3 marker-metadata features:
 *
 *  - 4a: cell magics reconstructed from `# %% language="R"` / `magic_args=…`
 *  - 4c: JSON/flag cell metadata on the marker line
 *        (`deletable=false editable=false run_control={"frozen": true}`)
 *
 * The two directions are `textToMetadata` / `optionsToMetadata` (read) and
 * `metadataToText` / `metadataToDoublePercentOptions` (write). They are exact
 * ports so that a marker line round-trips byte-identically through
 * parse → serialize even for freshly authored cells (unchanged cells reuse the
 * verbatim stash, but the reconstruction must still match jupytext).
 */

// Jupyter magic commands that are also languages (languages.py _JUPYTER_LANGUAGES,
// unioned with the script-extension languages and the C#/F# aliases). Used to
// decide whether a `%%<lang>` first line is a cross-language cell magic.
export const JUPYTER_LANGUAGES: ReadonlySet<string> = new Set([
  "R", "bash", "sh", "python", "python2", "python3", "coconut", "javascript",
  "js", "perl", "html", "latex", "markdown", "pypy", "ruby", "script", "svg",
  "matlab", "octave", "idl", "robotframework", "sas", "spark", "sql", "cython",
  "haskell", "tcl", "gnuplot", "wolfram language",
  // script-extension languages (languages.py _COMMENT keys)
  "julia", "c++", "scheme", "clojure", "powershell", "q", "typescript", "scala",
  "rust", "csharp", "fsharp", "sos", "java", "groovy", "sage", "ocaml", "maxima",
  "stata", "xonsh", "logtalk", "lua", "go",
  "c#", "f#", "cs", "fs",
]);

const IS_IDENTIFIER_RE = /^[a-zA-Z_.]+[a-zA-Z0-9_.]*$/;
const IS_VALID_METADATA_KEY_RE = /^[a-zA-Z0-9_.@/-]+$/;

// Cell metadata that must not enter the text option string (jupytext's
// _IGNORE_CELL_METADATA + our round-trip stash key). metadata_to_text also
// drops the _JUPYTEXT_CELL_METADATA keys, but we strip them up front too.
export const IGNORE_CELL_METADATA = new Set([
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

// jupytext cell metadata that never enters the text option string.
const JUPYTEXT_CELL_METADATA = new Set([
  "skipline",
  "noskipline",
  "cell_marker",
  "lines_to_next_cell",
  "lines_to_end_of_cell_marker",
]);

export function isIdentifier(text: string): boolean {
  return IS_IDENTIFIER_RE.test(text);
}

export function isValidMetadataKey(text: string): boolean {
  return IS_VALID_METADATA_KEY_RE.test(text);
}

export function isJupyterLanguage(language: string): boolean {
  const lower = language.toLowerCase();
  for (const lang of JUPYTER_LANGUAGES) {
    if (lower === lang.toLowerCase()) {
      return true;
    }
  }
  return false;
}

/** Normalize a language name to its canonical form. Port of usual_language_name. */
export function usualLanguageName(language: string): string {
  const l = language.toLowerCase();
  if (l === "r") return "R";
  if (l.startsWith("c++")) return "c++";
  if (l === "octave") return "matlab";
  if (l === "cs" || l === "c#") return "csharp";
  if (l === "fs" || l === "f#") return "fsharp";
  if (l === "sas") return "SAS";
  return l;
}

export function sameLanguage(a: string, b: string): boolean {
  return usualLanguageName(a) === usualLanguageName(b);
}

/**
 * Detect a cross-language cell magic on the first source line (`%%R -w 400`).
 * Returns the language, magic args, and whether a magic was matched (in which
 * case the caller drops the first line). Port of languages.py cell_language.
 *
 * jupytext keys the magic syntax off the notebook's main language: a C#
 * notebook writes cross-language cells with `#!<lang>` (and never `%%`, so a
 * literal `%%` first line stays cell source there), every other language uses
 * `%%<lang> <args>`. The Go double-percent guard is a no-op here — its patterns
 * (`%%`, `%% -flag`) leave no recognized language token — so it is omitted.
 */
export function cellLanguage(
  source: string[],
  defaultLanguage = "python",
): {
  matched: boolean;
  language: string;
  magicArgs: string;
} {
  if (source.length) {
    const line = source[0]!;
    if (defaultLanguage === "csharp") {
      if (line.startsWith("#!")) {
        const language = line.slice(2).trim();
        if (JUPYTER_LANGUAGES.has(language)) {
          return { matched: true, language, magicArgs: "" };
        }
      }
    } else if (line.startsWith("%%")) {
      const magic = line.slice(2);
      const sp = magic.indexOf(" ");
      const language = sp >= 0 ? magic.slice(0, sp) : magic;
      const magicArgs = sp >= 0 ? magic.slice(sp + 1) : "";
      if (JUPYTER_LANGUAGES.has(language)) {
        return { matched: true, language, magicArgs };
      }
    }
  }
  return { matched: false, language: "", magicArgs: "" };
}

/**
 * Does a `language="…"` marker value denote a cross-language cell magic that
 * jupytext turns back into a `%%<lang>` line (languages.py
 * set_main_and_cell_language, with Python as the main language)?
 */
export function isCellMagicLanguage(language: string | null): language is string {
  return (
    language !== null &&
    language !== "python" &&
    usualLanguageName(language) !== "python" &&
    JUPYTER_LANGUAGES.has(language)
  );
}

/** The `%%<lang> <args>` cell-magic line for a language + magic_args pair. */
export function cellMagicLine(language: string, magicArgs: unknown): string {
  return typeof magicArgs === "string" && magicArgs !== ""
    ? `%%${language} ${magicArgs}`
    : `%%${language}`;
}

/** Marker for text jupytext could not parse as metadata (kept verbatim). */
const INCORRECTLY_ENCODED = "incorrectly_encoded_metadata";

function incorrectlyEncodedMetadata(text: string): Record<string, unknown> {
  return { [INCORRECTLY_ENCODED]: text };
}

/**
 * Minimal `ast.literal_eval` for the Python-literal fallback of relaxJsonLoads.
 * Handles the scalar forms JSON can't (`True`/`False`/`None`, single-quoted
 * strings); throws on anything else so the caller can back off, exactly like
 * the Python original raising ValueError/SyntaxError.
 */
function astLiteralEval(text: string): unknown {
  const t = text.trim();
  if (t === "True") return true;
  if (t === "False") return false;
  if (t === "None") return null;
  if (/^[+-]?\d+$/.test(t)) return parseInt(t, 10);
  if (/[.eE]/.test(t) && /^[+-]?(\d+\.\d*|\.\d+|\d+)([eE][+-]?\d+)?$/.test(t)) {
    return parseFloat(t);
  }
  if (t.length >= 2 && t.startsWith("'") && t.endsWith("'")) {
    const inner = t.slice(1, -1);
    if (!/(^|[^\\])'/.test(inner)) {
      return inner.replace(/\\'/g, "'").replace(/\\\\/g, "\\");
    }
  }
  throw new SyntaxError(`cannot evaluate literal: ${text}`);
}

/**
 * Parse a JSON value, falling back to a Python literal. With `catch`, an
 * unparseable value becomes `{incorrectly_encoded_metadata: text}`; without it
 * (the key=value path), the error propagates so the caller retries a longer
 * expression — mirroring jupytext's relax_json_loads.
 */
export function relaxJsonLoads(text: string, catchErrors = false): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // not JSON — try the Python-literal fallback
  }
  if (!catchErrors) {
    return astLiteralEval(trimmed);
  }
  try {
    return astLiteralEval(trimmed);
  } catch {
    return incorrectlyEncodedMetadata(trimmed);
  }
}

/** Does this option text encode a JSON metadata block (vs key=value)? */
export function isJsonMetadata(text: string): boolean {
  const firstCurly = text.indexOf("{");
  if (firstCurly < 0) return false;
  const firstEqual = text.indexOf("=");
  if (firstEqual < 0) return true;
  return firstCurly < firstEqual;
}

/** Parse `key1=value1 key2=value2` (values are JSON / Python literals). */
export function parseKeyEqualValue(text: string): Record<string, unknown> {
  text = text.trim();
  if (!text) return {};

  const lastSpacePos = text.lastIndexOf(" ");
  const tail = text.slice(lastSpacePos + 1);
  if (!text.startsWith("--") && isIdentifier(tail)) {
    const result: Record<string, unknown> = {};
    result[tail] = null;
    if (lastSpacePos > 0) {
      const left = parseKeyEqualValue(text.slice(0, lastSpacePos));
      for (const key of Object.keys(left)) {
        if (!(key in result)) result[key] = left[key];
      }
    }
    return result;
  }

  // Iterate over '=' signs from the right until we find a valid key=value split.
  let equalSignPos: number | null = null;
  for (;;) {
    equalSignPos =
      equalSignPos === null ? text.lastIndexOf("=") : text.lastIndexOf("=", equalSignPos - 1);
    if (equalSignPos < 0) {
      return incorrectlyEncodedMetadata(text);
    }

    const beforeEqual = text.slice(0, equalSignPos).replace(/\s+$/, "");
    const prevWhitespace = beforeEqual.lastIndexOf(" ");
    const key = text.slice(prevWhitespace + 1, equalSignPos).trim();
    if (!isValidMetadataKey(key)) {
      continue;
    }

    let value: unknown;
    try {
      value = relaxJsonLoads(text.slice(equalSignPos + 1));
    } catch {
      continue; // try a longer expression
    }

    const metadata = prevWhitespace > 0 ? parseKeyEqualValue(text.slice(0, prevWhitespace)) : {};
    metadata[key] = value;
    return metadata;
  }
}

/**
 * Parse the language/cell title and associated metadata from an option string.
 * Returns [titleOrLanguage, metadata]. Port of text_to_metadata.
 */
export function textToMetadata(
  text: string,
  allowTitle = false,
): [string, Record<string, unknown>] {
  text = text.trim();
  const firstCurly = text.indexOf("{");
  const firstEqual = text.indexOf("=");

  if (firstCurly < 0 || (firstEqual >= 0 && firstEqual < firstCurly)) {
    // key=value metadata line
    if (!allowTitle) {
      if (isJupyterLanguage(text)) {
        return [text, {}];
      }
      if (!text.includes(" ")) {
        return ["", parseKeyEqualValue(text)];
      }
      const spaceIdx = text.indexOf(" ");
      const language = text.slice(0, spaceIdx);
      const options = text.slice(spaceIdx + 1);
      if (isJupyterLanguage(language)) {
        return [language, parseKeyEqualValue(options)];
      }
      return ["", parseKeyEqualValue(text)];
    }

    // a title may precede the options
    let words: string[];
    if (firstEqual >= 0) {
      words = text.slice(0, firstEqual).split(" ");
      while (words.length && !words[words.length - 1]) words.pop();
      if (words.length) words.pop();
    } else {
      words = text.split(" ");
    }
    while (
      words.length &&
      (!words[words.length - 1]!.trim() || words[words.length - 1]!.startsWith("."))
    ) {
      words.pop();
    }
    const title = words.join(" ");
    return [title, parseKeyEqualValue(text.slice(title.length))];
  }

  // JSON metadata line
  return [text.slice(0, firstCurly).trim(), relaxJsonLoads(text.slice(firstCurly), true) as Record<string, unknown>];
}

export interface OptionMetadata {
  metadata: Record<string, unknown>;
  cellType?: "markdown" | "raw";
  regionName?: string;
  title?: string;
  cellDepth?: number;
}

/**
 * Parse a double-percent option string (everything after `%%`) into cell
 * metadata plus the cell-type / title / depth carried in the title portion.
 * Port of LightScriptCellReader.options_to_metadata.
 */
export function optionsToMetadata(options: string): OptionMetadata {
  let [title, metadata] = textToMetadata(options, true);

  let cellType: "markdown" | "raw" | undefined;
  let regionName: string | undefined;
  for (const ct of ["markdown", "raw", "md"] as const) {
    const code = `[${ct}]`;
    if (title.includes(code)) {
      title = title.replace(code, "").trim();
      if (ct === "md") {
        regionName = "md";
        cellType = "markdown";
      } else {
        cellType = ct;
      }
      break;
    }
  }

  let cellDepth = 0;
  while (title.startsWith("%")) {
    cellDepth += 1;
    title = title.slice(1);
  }
  if (cellDepth) {
    title = title.trim();
  }

  return {
    metadata,
    cellType,
    regionName,
    title: title || undefined,
    cellDepth: cellDepth || undefined,
  };
}

/**
 * Serialize a value the way Python's `json.dumps` does by default: `", "` item
 * and `": "` key separators, and non-ASCII escaped (ensure_ascii). Needed so a
 * reconstructed marker line matches jupytext byte-for-byte.
 */
export function pythonJsonDumps(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (value === true) return "true";
  if (value === false) return "false";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return pythonJsonString(value);
  if (Array.isArray(value)) {
    return "[" + value.map(pythonJsonDumps).join(", ") + "]";
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).map(
      ([k, v]) => `${pythonJsonString(k)}: ${pythonJsonDumps(v)}`,
    );
    return "{" + entries.join(", ") + "}";
  }
  return "null";
}

function pythonJsonString(str: string): string {
  let out = '"';
  for (const ch of str) {
    const code = ch.codePointAt(0)!;
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (code < 0x20) out += "\\u" + code.toString(16).padStart(4, "0");
    else if (code < 0x7f) out += ch;
    else if (code <= 0xffff) out += "\\u" + code.toString(16).padStart(4, "0");
    else {
      // surrogate pair
      const c = code - 0x10000;
      const hi = 0xd800 + (c >> 10);
      const lo = 0xdc00 + (c & 0x3ff);
      out += "\\u" + hi.toString(16).padStart(4, "0") + "\\u" + lo.toString(16).padStart(4, "0");
    }
  }
  return out + '"';
}

/** Write cell metadata in `key=value` form. Port of metadata_to_text. */
export function metadataToText(
  languageOrTitle: string | null,
  metadata: Record<string, unknown>,
): string {
  const filtered: Record<string, unknown> = {};
  for (const key of Object.keys(metadata)) {
    if (!JUPYTEXT_CELL_METADATA.has(key)) filtered[key] = metadata[key];
  }

  const text: string[] = [];
  if (languageOrTitle) text.push(languageOrTitle);
  if (languageOrTitle === null) {
    const t = filtered["title"];
    if (typeof t === "string" && !t.includes("{") && !t.includes("=")) {
      text.push(t);
      delete filtered["title"];
    }
  }

  for (const key of Object.keys(filtered)) {
    if (key === INCORRECTLY_ENCODED) {
      text.push(String(filtered[key]));
    } else if (filtered[key] === null || filtered[key] === undefined) {
      text.push(key);
    } else {
      text.push(`${key}=${pythonJsonDumps(filtered[key])}`);
    }
  }
  return text.join(" ");
}

/**
 * Build the double-percent option string from cell metadata, prefixing the
 * title / cell-depth / `[cell_type]`. Port of metadata_to_double_percent_options.
 * Consumes `title`, `cell_depth`, `cell_type`, `region_name` from `metadata`.
 */
export function metadataToDoublePercentOptions(metadata: Record<string, unknown>): string {
  const text: string[] = [];
  if ("title" in metadata) {
    text.push(String(metadata["title"]));
    delete metadata["title"];
  }
  if ("cell_depth" in metadata) {
    text.unshift("%".repeat(Number(metadata["cell_depth"])));
    delete metadata["cell_depth"];
  }
  if ("cell_type" in metadata) {
    const region = "region_name" in metadata ? metadata["region_name"] : metadata["cell_type"];
    delete metadata["region_name"];
    delete metadata["cell_type"];
    text.push(`[${region}]`);
  }
  return metadataToText(text.join(" ") || "", metadata);
}

/**
 * Is a cell with these metadata active for `ext`? Port of cell_metadata.is_active.
 * `ext` is "py", "ipynb", or "md" (no leading dot).
 */
export function isActive(
  metadata: Record<string, unknown>,
  ext: "py" | "ipynb" | "md",
  defaultValue = true,
): boolean {
  const runControl = metadata["run_control"] as { frozen?: unknown } | undefined;
  if (runControl && runControl.frozen === true) {
    return ext === "ipynb";
  }
  const tags = metadata["tags"];
  if (Array.isArray(tags)) {
    for (const tag of tags) {
      if (typeof tag === "string" && tag.startsWith("active-")) {
        return tag.split("-").includes(ext);
      }
    }
  }
  if (!("active" in metadata)) {
    return defaultValue;
  }
  return String(metadata["active"]).split(/[.,]/).includes(ext);
}
