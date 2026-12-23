/**
 * FileSystemProvider for the `pynb:` scheme.
 *
 * A virtual `pynb:` URI is the on-disk text-file path with only the scheme
 * swapped. Keeping the mapping trivial avoids cross-platform path bugs.
 * `readFile` transcodes the source
 * text into ipynb-JSON bytes for the Jupyter extension's serializer;
 * `writeFile` transcodes the notebook's ipynb bytes back into text and writes
 * the real file. The transcoder is chosen by extension — percent for `.py`,
 * jupytext markdown for `.md` (`parseTextNotebook`/`serializeTextNotebook`).
 * No `.ipynb` ever touches disk.
 *
 * Transcode failures are surfaced to the user and re-thrown — never
 * swallowed.
 *
 * Serializer resolution on the non-`file:` scheme, kernel attach, and save
 * round-tripping are exercised by integration checks. Watcher-induced reload on
 * a self-write is handled by the recent-write guard in `watch()`.
 */

import * as vscode from "vscode";
import { parseTextNotebook, restoreLineEndings, serializeTextNotebook, type Notebook } from "../core/index.js";
import { bytesEqual, decodeText } from "./textFile.js";

export const PYNB_SCHEME = "pynb";

/** Virtual `pynb:` URI -> the real on-disk URI: a pure scheme swap. */
export function toRealUri(uri: vscode.Uri): vscode.Uri {
  return uri.with({ scheme: "file" });
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** How long after our own writeFile a matching disk `Changed` counts as our
 *  own echo rather than a genuine external edit. */
const SELF_WRITE_ECHO_WINDOW_MS = 2000;

export class PercentNotebookFs implements vscode.FileSystemProvider {
  private readonly changeEmitter = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  readonly onDidChangeFile = this.changeEmitter.event;

  // The exact bytes our own writeFile last wrote to each real path, with an
  // expiry. Used to drop the self-write echo the watcher fires straight back
  // at us on save — see handleDiskChange.
  private readonly recentWrites = new Map<string, { bytes: Uint8Array; expiry: number }>();

  watch(uri: vscode.Uri): vscode.Disposable {
    // Watch the real file and replay its events against the virtual URI, so
    // "file changed on disk while the notebook is open" propagates.
    //
    // RelativePattern's second arg is a *glob*, so a file literally named
    // `data[1].py` would never match a pattern built from its own basename —
    // the watcher would be silently dead. Watch
    // the parent directory with `*` and filter by exact path instead.
    const real = toRealUri(uri);
    const dir = vscode.Uri.joinPath(real, "..");
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(dir, "*"),
    );
    // VS Code matches the pattern against the path alone, so the events fired below
    // for the pynb: file arrive here too. Without the scheme they would loop forever.
    const isTarget = (changed: vscode.Uri) =>
      changed.scheme === real.scheme && changed.fsPath === real.fsPath;
    const fire = (type: vscode.FileChangeType) => (changed: vscode.Uri) => {
      if (isTarget(changed)) this.changeEmitter.fire([{ type, uri }]);
    };
    return vscode.Disposable.from(
      watcher,
      // A save round-trips through our own writeFile, which fires this
      // onDidChange straight back — suppress that echo so the notebook doesn't
      // needlessly reload (and can't hit a spurious "changed on disk" prompt),
      // while a genuine external edit (different bytes) still reloads.
      watcher.onDidChange((changed) => {
        if (isTarget(changed)) void this.handleDiskChange(real, uri);
      }),
      watcher.onDidCreate(fire(vscode.FileChangeType.Created)),
      watcher.onDidDelete(fire(vscode.FileChangeType.Deleted)),
    );
  }

  private async handleDiskChange(real: vscode.Uri, uri: vscode.Uri): Promise<void> {
    const pending = this.recentWrites.get(real.fsPath);
    if (pending) {
      this.recentWrites.delete(real.fsPath);
      if (Date.now() <= pending.expiry) {
        try {
          const current = await vscode.workspace.fs.readFile(real);
          // Identical to what we just wrote ⇒ our own save echo; swallow it.
          if (bytesEqual(current, pending.bytes)) return;
        } catch {
          // Read failed (e.g. deleted since) — fall through and let the
          // notebook stack resolve the change itself.
        }
      }
    }
    this.changeEmitter.fire([{ type: vscode.FileChangeType.Changed, uri }]);
  }

  stat(uri: vscode.Uri): Thenable<vscode.FileStat> {
    // Proxy the real file's stat. `size` is the .py byte count, not the
    // transcoded ipynb length; nothing in the notebook stack depends on it.
    return vscode.workspace.fs.stat(toRealUri(uri));
  }

  async readFile(uri: vscode.Uri): Promise<Uint8Array> {
    const real = toRealUri(uri);
    const bytes = await vscode.workspace.fs.readFile(real);
    try {
      const notebook = parseTextNotebook(decodeText(bytes, real), real.path);
      // Without language_info, VS Code takes the notebook's language from the first
      // code or raw cell. A raw header cell then makes every code cell look foreign,
      // and saving writes vscode={"languageId": …} onto each of them.
      const kernelspec = notebook.metadata["kernelspec"] as { language?: unknown } | undefined;
      if (typeof kernelspec?.language === "string") {
        notebook.metadata["language_info"] ??= { name: kernelspec.language };
      }
      // In format 4.5, VS Code gives every cell an ID after it reloads the file. That
      // marks the notebook as unsaved, so it ignores the next edit made outside.
      return new TextEncoder().encode(JSON.stringify({ ...notebook, nbformat_minor: 4 }));
    } catch (err) {
      void vscode.window.showErrorMessage(
        `Text as Notebook: failed to parse ${real.fsPath} as a text notebook: ${errorText(err)}`,
      );
      throw vscode.FileSystemError.Unavailable(uri);
    }
  }

  async writeFile(
    uri: vscode.Uri,
    content: Uint8Array,
    _options: { create: boolean; overwrite: boolean },
  ): Promise<void> {
    const real = toRealUri(uri);
    // File > Save As offers .ipynb names, but what is written here is text.
    if (/\.ipynb$/i.test(real.path)) {
      throw vscode.FileSystemError.NoPermissions(
        "Text as Notebook saves text files. Use Save as .ipynb with Outputs to create an .ipynb file.",
      );
    }
    let text: string;
    try {
      const notebook = JSON.parse(new TextDecoder().decode(content)) as Notebook;
      text = serializeTextNotebook(notebook, real.path);
      if (notebook.metadata.text_as_notebook?.crlf) {
        text = restoreLineEndings(text, await this.currentText(real));
      }
    } catch (err) {
      void vscode.window.showErrorMessage(
        `Text as Notebook: failed to convert notebook back to text for ${real.fsPath}: ${errorText(err)}`,
      );
      throw vscode.FileSystemError.Unavailable(uri);
    }
    const encoded = new TextEncoder().encode(text);
    // Remember exactly what we wrote so the watcher's echo (a Changed event on
    // this same real path) is recognized as our own save and suppressed rather
    // than reloading the notebook.
    this.recentWrites.set(real.fsPath, {
      bytes: encoded,
      expiry: Date.now() + SELF_WRITE_ECHO_WINDOW_MS,
    });
    await vscode.workspace.fs.writeFile(real, encoded);
  }

  /** The file's text before a save, or "" when it is gone or unreadable. */
  private async currentText(real: vscode.Uri): Promise<string> {
    try {
      return decodeText(await vscode.workspace.fs.readFile(real), real);
    } catch {
      return "";
    }
  }

  // The pynb: namespace holds exactly the files that exist as .py on disk;
  // it is not browsable and supports no structural operations, except that
  // saving a notebook whose folder is gone must be able to bring it back.
  readDirectory(_uri: vscode.Uri): [string, vscode.FileType][] {
    return [];
  }

  createDirectory(uri: vscode.Uri): Thenable<void> {
    return vscode.workspace.fs.createDirectory(toRealUri(uri));
  }

  delete(uri: vscode.Uri): void {
    throw vscode.FileSystemError.NoPermissions(uri);
  }

  rename(oldUri: vscode.Uri, _newUri: vscode.Uri): void {
    throw vscode.FileSystemError.NoPermissions(oldUri);
  }
}
