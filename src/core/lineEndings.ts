/**
 * Keep the line endings of a file that mixes CRLF and LF.
 *
 * The transcoder works on LF and writes one style for the whole file, which
 * would rewrite lines the user never touched. This puts the original ending
 * back on every line that is still there; a new line takes the ending of the
 * line above it.
 */

/** Largest changed region (old lines × new lines) to match line by line. */
const MAX_MATCH_CELLS = 4_000_000;

interface Line {
  text: string;
  eol: string;
}

function splitLines(text: string): Line[] {
  const lines = text.split("\n").map((line, i, all) => {
    const eol = i === all.length - 1 ? "" : line.endsWith("\r") ? "\r\n" : "\n";
    return { text: eol === "\r\n" ? line.slice(0, -1) : line, eol };
  });
  if (lines[lines.length - 1]!.text === "") {
    lines.pop();
  }
  return lines;
}

/** `text` with the line endings `original` used, when `original` mixes them. */
export function restoreLineEndings(text: string, original: string): string {
  if (!original.includes("\r\n") || !/(?:^|[^\r])\n/.test(original)) {
    return text;
  }
  const before = splitLines(original);
  const after = splitLines(text);
  const keep = (a: number, b: number) => {
    if (after[a]!.eol !== "" && before[b]!.eol !== "") {
      after[a]!.eol = before[b]!.eol;
      matched.add(a);
    }
  };
  const matched = new Set<number>();

  let start = 0;
  while (start < before.length && start < after.length && before[start]!.text === after[start]!.text) {
    keep(start, start);
    start++;
  }
  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (beforeEnd > start && afterEnd > start && before[beforeEnd - 1]!.text === after[afterEnd - 1]!.text) {
    beforeEnd--;
    afterEnd--;
    keep(afterEnd, beforeEnd);
  }

  // Longest common subsequence over what changed in between.
  const rows = afterEnd - start;
  const columns = beforeEnd - start;
  if (rows > 0 && columns > 0 && rows * columns <= MAX_MATCH_CELLS) {
    const width = columns + 1;
    const lengths = new Uint32Array((rows + 1) * width);
    for (let r = rows - 1; r >= 0; r--) {
      for (let c = columns - 1; c >= 0; c--) {
        lengths[r * width + c] =
          after[start + r]!.text === before[start + c]!.text
            ? lengths[(r + 1) * width + c + 1]! + 1
            : Math.max(lengths[(r + 1) * width + c]!, lengths[r * width + c + 1]!);
      }
    }
    for (let r = 0, c = 0; r < rows && c < columns; ) {
      if (after[start + r]!.text === before[start + c]!.text) {
        keep(start + r++, start + c++);
      } else if (lengths[(r + 1) * width + c]! >= lengths[r * width + c + 1]!) {
        r++;
      } else {
        c++;
      }
    }
  }

  let previous = before[0]!.eol;
  after.forEach((line, i) => {
    if (line.eol !== "" && !matched.has(i)) {
      line.eol = previous;
    }
    previous = line.eol;
  });
  return after.map((line) => line.text + line.eol).join("");
}
