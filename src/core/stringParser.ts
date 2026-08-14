/**
 * Line-by-line tracker of whether the *start* of the next line is inside a
 * (possibly triple-quoted) Python string. Used so that cell markers and
 * magics inside string literals are not misinterpreted.
 *
 * Faithful port of jupytext's StringParser (jupytext 1.19.4,
 * src/jupytext/stringparser.py), specialized to Python (`#` comments,
 * single-quote state resets at end of line).
 */
export class StringParser {
  private single: string | null = null;
  private triple: string | null = null;
  private tripleStart = -1;

  /** Is the start of the next (unread) line inside a string literal? */
  isQuoted(): boolean {
    return this.single !== null || this.triple !== null;
  }

  readLine(line: string): void {
    // A commented-out line (when not inside a string) contains no quotes to track.
    if (!this.isQuoted() && line.trimStart().startsWith("#")) {
      return;
    }

    this.tripleStart = -1;

    for (let i = 0; i < line.length; i++) {
      const char = line[i]!;
      if (this.single === null && this.triple === null && char === "#") {
        break;
      }
      if (char !== '"' && char !== "'") {
        continue;
      }
      // Escaped quote?
      if (i > 0 && line[i - 1] === "\\") {
        continue;
      }

      if (this.single === char) {
        this.single = null;
        continue;
      }
      if (this.single !== null) {
        continue;
      }

      if (i >= 2 && line.slice(i - 2, i + 1) === char.repeat(3) && i >= this.tripleStart + 3) {
        // End of a triple quote
        if (this.triple === char) {
          this.triple = null;
          this.tripleStart = i;
          continue;
        }
        // Looking at a different triple quote inside the current one
        if (this.triple !== null) {
          continue;
        }
        // Triple quote starting
        this.triple = char;
        this.tripleStart = i;
        continue;
      }

      // Inside a multiline quote
      if (this.triple !== null) {
        continue;
      }

      this.single = char;
    }

    // In Python an unterminated single quote does not span lines.
    this.single = null;
  }
}
