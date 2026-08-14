/**
 * One-shot conversion commands. These are separate from
 * the `pynb:` open mechanism — no pairing, no sync; after converting, the two
 * files live separate lives.
 *
 *  - 2b `textAsNotebook.convertToIpynb` — a percent `.py` or markdown `.md`
 *    source -> a real `.ipynb` sibling. Pure reuse of `parseTextNotebook`
 *    (dispatches by extension); no outputs by definition (nothing has
 *    executed).
 *  - 2a `textAsNotebook.convertToPercentScript` — a real `.ipynb` -> a percent
 *    `.py` sibling. Pure reuse of `serializeTextNotebook`; outputs are dropped
 *    (the format has nowhere to store them), confirmed with the user first.
 *  - 2a/#14 sibling `textAsNotebook.convertToMarkdownNotebook` — a real
 *    `.ipynb` -> a markdown `.md` sibling. Same conversion, dispatched to
 *    `serializeTextNotebook` by the `.md` target extension instead.
 *  - 2d `textAsNotebook.convertToPercentMarkers` — any `.py`, in place:
 *    detect a foreign separator convention (Databricks, legacy `# In[n]:`,
 *    jupytext-light `# +`) via `core/foreignConventions.ts` and rewrite its
 *    separators to `# %%`, after a confirmation showing what was detected.
 *
 * Both directions surface transcode errors as actionable messages, never
 * silently (matching percentFs.ts).
 */

import * as vscode from "vscode";
import {
  convertForeignConvention,
  detectForeignConvention,
  parseTextNotebook,
  serializeTextNotebook,
  toPortableNotebook,
  validateNbformatJson,
  type Notebook,
} from "../core/index.js";
import { describeDetection } from "./foreignConventionText.js";
import { basename, commandArgUri, errorText, showError } from "./messages.js";

/** Swap a URI's extension, e.g. `/a/b.py` -> `/a/b.ipynb`. Operates on the
 * URI's (always forward-slash) `path`, not the platform `fsPath`, matching
 * percentFs.ts's cross-platform-safe convention. */
function withExtension(uri: vscode.Uri, ext: string): vscode.Uri {
  return uri.with({ path: uri.path.replace(/\.[^./]*$/, "") + ext });
}

async function fileExists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

/** Prompt before clobbering an existing file. True if it's fine to proceed. */
async function confirmOverwrite(target: vscode.Uri): Promise<boolean> {
  if (!(await fileExists(target))) {
    return true;
  }
  const overwrite = "Overwrite";
  const choice = await vscode.window.showWarningMessage(
    `${basename(target)} already exists. Overwrite it?`,
    { modal: true },
    overwrite,
  );
  return choice === overwrite;
}

/** The .py -> .ipynb source, from an explorer/context click or the active editor. */
function resolvePercentSource(arg?: unknown): vscode.Uri | undefined {
  return commandArgUri(arg) ?? vscode.window.activeTextEditor?.document.uri;
}

/** The .ipynb source, from an explorer/context click, or the active notebook/text editor. */
function resolveIpynbSource(arg?: unknown): vscode.Uri | undefined {
  return (
    commandArgUri(arg) ??
    vscode.window.activeNotebookEditor?.notebook.uri ??
    vscode.window.activeTextEditor?.document.uri
  );
}

/**
 * 2b: read a percent `.py` or markdown `.md` source, convert it to nbformat
 * JSON, write it to a real `.ipynb` sibling. Never touches the source file.
 */
async function convertToIpynb(uri?: vscode.Uri): Promise<void> {
  const source = resolvePercentSource(uri);
  if (!source) {
    showError("no file selected — open or select a percent-format .py or markdown .md file first.");
    return;
  }
  if (source.scheme !== "file") {
    showError(`only files on disk can be converted (got scheme "${source.scheme}").`);
    return;
  }

  const target = withExtension(source, ".ipynb");
  if (!(await confirmOverwrite(target))) {
    return;
  }

  let bytes: Uint8Array;
  try {
    const text = new TextDecoder().decode(await vscode.workspace.fs.readFile(source));
    const notebook = toPortableNotebook(parseTextNotebook(text, source.path));
    bytes = new TextEncoder().encode(JSON.stringify(notebook, null, 1) + "\n");
  } catch (err) {
    showError(`failed to convert ${source.fsPath} to .ipynb: ${errorText(err)}`);
    return;
  }

  await vscode.workspace.fs.writeFile(target, bytes);
  void vscode.window.showInformationMessage(`Text as Notebook: converted to ${basename(target)}.`);
}

/** Text target formats an `.ipynb` can be converted to. */
type TextTargetExt = ".py" | ".md";

const TARGET_FORMAT_LABEL: Record<TextTargetExt, string> = {
  ".py": "a percent-format .py",
  ".md": "a markdown .md",
};

/**
 * Shared 2a/#14 conversion: if the file is open with unsaved changes, save
 * first (converting stale disk content would silently ignore the user's
 * unsaved edits); confirm dropping outputs; confirm any overwrite; read +
 * validate + serialize the `.ipynb`, write the `targetExt` sibling. Never
 * touches the source `.ipynb`. Returns the new file's URI, or undefined if
 * the user cancelled or the conversion failed (already reported).
 */
async function convertIpynbToTextScript(
  source: vscode.Uri,
  targetExt: TextTargetExt,
): Promise<vscode.Uri | undefined> {
  if (source.scheme !== "file") {
    showError(`only files on disk can be converted (got scheme "${source.scheme}").`);
    return undefined;
  }

  const openDoc = vscode.workspace.notebookDocuments.find((doc) => doc.uri.toString() === source.toString());
  if (openDoc?.isDirty) {
    const saveAndConvert = "Save and Convert";
    const choice = await vscode.window.showWarningMessage(
      `${basename(source)} has unsaved changes. Save before converting?`,
      { modal: true },
      saveAndConvert,
    );
    if (choice !== saveAndConvert || !(await openDoc.save())) {
      return undefined;
    }
  }

  const convert = "Convert";
  const proceed = await vscode.window.showWarningMessage(
    `Convert ${basename(source)} to ${TARGET_FORMAT_LABEL[targetExt]}? The target format can't store cell outputs, so any outputs will not carry over.`,
    { modal: true },
    convert,
  );
  if (proceed !== convert) {
    return undefined;
  }

  const target = withExtension(source, targetExt);
  if (!(await confirmOverwrite(target))) {
    return undefined;
  }

  let text: string;
  try {
    const raw: unknown = JSON.parse(new TextDecoder().decode(await vscode.workspace.fs.readFile(source)));
    const reason = validateNbformatJson(raw);
    if (reason !== null) {
      throw new Error(reason);
    }
    // Strip any leaked `text_as_notebook` stash before serializing. The stash is
    // only valid inside a live `pynb:` session, but a native File ▸ Save As on
    // an open notebook (or copy-pasting its cells) writes a real `.ipynb` that
    // still carries it — an uninterceptable boundary leak. Without this strip,
    // `serializeTextNotebook` would silently drop any `from_header`-stashed cell
    // and replay stale marker/header bookkeeping. `toPortableNotebook` leaves
    // kernelspec/language_info intact, so the #7 header synthesis below still runs.
    const portable = toPortableNotebook(raw as Notebook);
    // Carry the source notebook's kernelspec/language_info into a
    // jupytext-style YAML header so the kernel choice survives the conversion.
    // `synthesizeHeader` writes a header only when there is such metadata.
    text = serializeTextNotebook(portable, target.path, { synthesizeHeader: true });
  } catch (err) {
    showError(`failed to convert ${source.fsPath} to ${TARGET_FORMAT_LABEL[targetExt]}: ${errorText(err)}`);
    return undefined;
  }

  await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(text));
  return target;
}

/** Shared entry point for 2a/#14: explorer/context + command palette — converts, then offers to open the result. */
async function convertIpynbToTextFormat(uri: vscode.Uri | undefined, targetExt: TextTargetExt): Promise<void> {
  const source = resolveIpynbSource(uri);
  if (!source) {
    showError("no file selected — open or select an .ipynb file first.");
    return;
  }

  const target = await convertIpynbToTextScript(source, targetExt);
  if (!target) {
    return;
  }

  const openAction = "Open as Notebook";
  const choice = await vscode.window.showInformationMessage(
    `Text as Notebook: converted to ${basename(target)}.`,
    openAction,
  );
  if (choice === openAction) {
    await vscode.commands.executeCommand("textAsNotebook.openAsNotebook", target);
  }
}

/** 2a: explorer/context + command palette entry point — converts, then offers to open the result. */
async function convertToPercentScript(uri?: vscode.Uri): Promise<void> {
  await convertIpynbToTextFormat(uri, ".py");
}

/** #14: explorer/context + command palette entry point for `.ipynb` -> `.md`. */
async function convertToMarkdownNotebook(uri?: vscode.Uri): Promise<void> {
  await convertIpynbToTextFormat(uri, ".md");
}

/**
 * 2d: detect a foreign separator convention on any `.py` and rewrite it to
 * `# %%` in place. Shares `detectForeignConvention`/`convertForeignConvention`
 * with the open-time dialog's Convert button.
 */
async function convertToPercentMarkers(uri?: vscode.Uri): Promise<void> {
  const source = resolvePercentSource(uri);
  if (!source) {
    showError("no file selected — open or select a .py file first.");
    return;
  }
  if (source.scheme !== "file") {
    showError(`only files on disk can be converted (got scheme "${source.scheme}").`);
    return;
  }

  const openDoc = vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === source.toString());
  if (openDoc?.isDirty) {
    const saveAndConvert = "Save and Convert";
    const choice = await vscode.window.showWarningMessage(
      `${basename(source)} has unsaved changes. Save before converting?`,
      { modal: true },
      saveAndConvert,
    );
    if (choice !== saveAndConvert || !(await openDoc.save())) {
      return;
    }
  }

  let text: string;
  try {
    text = new TextDecoder().decode(await vscode.workspace.fs.readFile(source));
  } catch (err) {
    showError(`failed to read ${source.fsPath}: ${errorText(err)}`);
    return;
  }

  const detection = detectForeignConvention(text);
  if (!detection) {
    void vscode.window.showInformationMessage(
      `Text as Notebook: ${basename(source)} doesn't look like Databricks, legacy (# In[n]:), or jupytext-light (# +) format — nothing to convert.`,
    );
    return;
  }

  const detail = [
    describeDetection(detection),
    "This edits the file in place, replacing its cell separators with # %%.",
  ].join("\n\n");

  const convert = "Convert";
  const proceed = await vscode.window.showWarningMessage(
    `Convert ${basename(source)} to # %% format?`,
    { modal: true, detail },
    convert,
  );
  if (proceed !== convert) {
    return;
  }

  let converted: string;
  try {
    converted = convertForeignConvention(text, detection.convention);
  } catch (err) {
    showError(`failed to convert ${source.fsPath}: ${errorText(err)}`);
    return;
  }

  await vscode.workspace.fs.writeFile(source, new TextEncoder().encode(converted));
  const cellWord = detection.cellCount === 1 ? "cell" : "cells";
  void vscode.window.showInformationMessage(
    `Text as Notebook: converted ${basename(source)} to # %% format (${detection.cellCount} ${cellWord}).`,
  );
}

export function registerConvertCommands(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("textAsNotebook.convertToIpynb", convertToIpynb),
    vscode.commands.registerCommand("textAsNotebook.convertToPercentScript", convertToPercentScript),
    vscode.commands.registerCommand("textAsNotebook.convertToMarkdownNotebook", convertToMarkdownNotebook),
    vscode.commands.registerCommand("textAsNotebook.convertToPercentMarkers", convertToPercentMarkers),
  );
}
