/**
 * Reading and rewriting the user's text files without changing what they hold.
 */

import * as vscode from "vscode";
import { basename } from "./messages.js";

const CODING_LINE_RE = /^(?:.*\n)?[ \t\f]*#.*?(coding[:=][ \t]*(?!utf-?8\b)[-\w.]+)/i;

/**
 * Decode a UTF-8 file. Anything else throws: decoding leniently would turn each
 * unknown byte into U+FFFD, and the next save would write that to disk. A byte
 * order mark is kept, so that saving can write it back.
 */
export function decodeText(bytes: Uint8Array, uri: vscode.Uri): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    const start = new TextDecoder("latin1").decode(bytes.subarray(0, 400));
    const codingLine = uri.path.endsWith(".py") ? CODING_LINE_RE.exec(start)?.[1] : undefined;
    throw new Error(
      `${basename(uri)} is not saved as UTF-8, so using it as a notebook would damage letters such as å, ä and ö. ` +
        "Open it as text, run Change File Encoding, and choose Reopen with Encoding with its current encoding. " +
        "Then run it again and choose Save with Encoding and UTF-8." +
        (codingLine ? ` Also change "${codingLine}" in the file to "coding: utf-8".` : ""),
    );
  }
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** Replace a file's content, unless it no longer holds the bytes `text` was made from. */
export async function rewriteFile(uri: vscode.Uri, readBytes: Uint8Array, text: string): Promise<void> {
  if (!bytesEqual(await vscode.workspace.fs.readFile(uri), readBytes)) {
    throw new Error("the file changed on disk in the meantime");
  }
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(text));
}
