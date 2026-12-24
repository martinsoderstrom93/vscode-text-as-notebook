/**
 * `textAsNotebook.saveNotebookWithOutputs` —
 * save the *open* `pynb:` notebook as a real `.ipynb`, outputs included. The
 * percent format has nowhere to store outputs, so this is the "keep what I
 * actually ran" path.
 *
 * Mechanism: the earlier untitled + `workbench.action.files.saveAs`
 * approach opened the dialog but silently never wrote to disk, and being a
 * native dialog it was untestable, which is how that shipped broken): ask for a
 * destination with `showSaveDialog` (stubbable, so the whole command is now
 * driveable end to end), then perform a *file-backed* save — seed an empty
 * `.ipynb`, open it, `replaceCells` with the live cells, and `doc.save()`. The
 * platform serializer maps outputs to nbformat — never hand-roll that mapping,
 * it already exists and drifts with every ms-toolsai release.
 *
 * One fidelity wrinkle: `vscode.NotebookEdit.replaceCells` (and `insertCells`)
 * drop authored `executionSummary`, so the serializer writes `execution_count:
 * null`. Outputs survive; the `[7]` labels do not. We restore them afterwards
 * by patching the saved JSON from the live cells' `executionOrder` — a single
 * scalar field, not the outputs mapping. The just-saved (clean) notebook doc
 * reloads from that external write, so the shown editor reflects the counts too.
 *
 * The kernelspec, by contrast, must ride through `doc.save()` itself, NOT the
 * post-save patch: the builtin ipynb serializer reads the nbformat metadata bag
 * from the *nested* `metadata` key of the document metadata, so a flat
 * `{ kernelspec }` (e.g. off a synthetic NotebookData) is silently dropped by
 * the save, and the external patch races whatever the platform still does with
 * the just-saved file — an intermittent race on Windows CI.
 * {@link withNestedJupyterMetadata} folds the kernelspec into the shape the
 * serializer persists, making the patch mere belt-and-braces for it.
 */

import * as vscode from "vscode";
import { toPortableNotebook, type Notebook } from "../core/index.js";
import { basename, commandArgUri, confirmOverwrite, errorText, fileExists, showError } from "./messages.js";
import { PYNB_SCHEME, toRealUri } from "./percentFs.js";

const EMPTY_IPYNB = JSON.stringify({ cells: [], metadata: {}, nbformat: 4, nbformat_minor: 5 });

/** Coerce a live output item's `.data` to a real `Uint8Array`. Despite the
 * `vscode.d.ts` type, a value read back off an already-open cell can arrive
 * JSON-revived as `{ type: "Buffer", data: number[] }` instead of an actual
 * `Uint8Array` — a platform marshalling quirk, not a mime/format decision.
 * Exported so callers reading outputs off a live cell (e.g. tests asserting
 * on {@link openUntitledCopyWithOutputs}'s result) can rely on the same
 * coercion instead of re-discovering it. */
export function asUint8Array(data: Uint8Array): Uint8Array {
  if (data instanceof Uint8Array) {
    return data;
  }
  const revived = data as unknown as { data?: number[] };
  return new Uint8Array(revived.data ?? []);
}

/** Build NotebookData from a live document's cells, carrying outputs and
 * execution summaries the percent format can't store, plus notebook- and
 * cell-level metadata (e.g. kernelspec/language_info) — so the
 * saved .ipynb keeps the kernel choice, not just the outputs.
 *
 * Outputs must be rebuilt as fresh `NotebookCellOutput`/`NotebookCellOutputItem`
 * instances, not passed through by reference: a live cell's `.outputs` array
 * holds instances already round-tripped through the notebook model, and
 * handing those straight back into `openNotebookDocument` fails deep inside
 * the platform's marshalling (`Buffer.from` on an `undefined` `.data`) — only
 * freshly-constructed instances survive that trip. A live item's `.data` is
 * also not reliably a real `Uint8Array` despite the declared type — it can
 * come back JSON-revived as `{ type: "Buffer", data: number[] }` — so
 * {@link asUint8Array} coerces it before reconstructing. */
export function buildNotebookDataWithOutputs(doc: vscode.NotebookDocument): vscode.NotebookData {
  const cells = doc.getCells().map((cell) => {
    const cellData = new vscode.NotebookCellData(cell.kind, cell.document.getText(), cell.document.languageId);
    cellData.outputs = cell.outputs.map(
      (output) =>
        new vscode.NotebookCellOutput(
          output.items.map((item) => new vscode.NotebookCellOutputItem(asUint8Array(item.data), item.mime)),
          output.metadata,
        ),
    );
    cellData.executionSummary = cell.executionSummary;
    cellData.metadata = cell.metadata;
    return cellData;
  });
  const data = new vscode.NotebookData(cells);
  data.metadata = doc.metadata;
  return data;
}

/** Serialize the live `source` notebook's cells + outputs to a real `.ipynb`
 * at `dest` and return the opened document (not yet shown). File-backed so it
 * needs no native dialog and is fully testable. `execution_count`, which
 * `replaceCells` drops, is restored into the saved JSON from the live cells'
 * `executionOrder`; the clean doc then reloads from that write so its model
 * matches disk. Exported for the integration test that drives the whole save. */
export async function writeNotebookWithOutputs(
  source: vscode.NotebookDocument,
  dest: vscode.Uri,
): Promise<vscode.NotebookDocument> {
  const data = buildNotebookDataWithOutputs(source);
  // Capture the fidelity the serializer will drop NOW, from the freshly-built
  // data — not by re-reading `source` after the save. On Windows a late re-read
  // of the source model came back without executionSummary (execution_count
  // restored as null); reading up front is both correct and portable.
  const executionOrders = data.cells.map((cell) => cell.executionSummary?.executionOrder);
  const jupyterMeta = sourceJupyterMetadata(source.metadata);

  // An open document remembers the file's timestamp. Seeding the file under it
  // would make its save fail as a conflict and leave the empty seed on disk.
  const alreadyOpen = findOpenNotebook(dest);
  if (alreadyOpen?.isDirty) {
    throw new Error(`${basename(dest)} is open with unsaved changes. Save or close it first`);
  }
  let seeded = false;
  const previous = (await fileExists(dest)) ? await vscode.workspace.fs.readFile(dest) : undefined;
  try {
    if (!alreadyOpen) {
      await vscode.workspace.fs.writeFile(dest, new TextEncoder().encode(EMPTY_IPYNB));
      seeded = true;
    }
    const doc = await vscode.workspace.openNotebookDocument(dest);
    const edit = new vscode.WorkspaceEdit();
    edit.set(dest, [
      vscode.NotebookEdit.replaceCells(new vscode.NotebookRange(0, doc.cellCount), data.cells),
      vscode.NotebookEdit.updateNotebookMetadata(withNestedJupyterMetadata(data.metadata, jupyterMeta)),
    ]);
    if (!(await vscode.workspace.applyEdit(edit)) || !(await doc.save())) {
      throw new Error(`VS Code could not write ${basename(dest)}`);
    }
    await restoreDroppedFidelity(dest, executionOrders, jupyterMeta);
    return doc;
  } catch (err) {
    // Never leave the seed behind in place of what was there before.
    if (seeded) {
      if (previous) {
        await vscode.workspace.fs.writeFile(dest, previous);
      } else {
        await vscode.workspace.fs.delete(dest, { useTrash: false });
      }
    }
    throw err;
  }
}

/** Fold the source's jupyter metadata into the shape the builtin ipynb
 * serializer actually persists: the nbformat metadata bag lives under the
 * nested `metadata` key of the document metadata, so a kernelspec sitting flat
 * on the document metadata (a synthetic NotebookData, or older serializer
 * shapes) would otherwise be dropped by `doc.save()`. Existing nested values
 * win — this only fills gaps, never overwrites. */
function withNestedJupyterMetadata(
  docMeta: { [k: string]: unknown } | undefined,
  jupyter: { kernelspec?: unknown; language_info?: unknown },
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(docMeta ?? {}) };
  const bag = { ...((out.metadata as Record<string, unknown> | undefined) ?? {}) };
  if (jupyter.kernelspec !== undefined && bag.kernelspec === undefined) {
    bag.kernelspec = jupyter.kernelspec;
  }
  if (jupyter.language_info !== undefined && bag.language_info === undefined) {
    bag.language_info = jupyter.language_info;
  }
  out.metadata = bag;
  return out;
}

/** Patch back what the serializer still drops on this save path: per-cell
 * `execution_count` (which `replaceCells` discards — restored from the
 * pre-captured `executionOrders`, 1:1 by index since we replace into an empty
 * file), plus the kernelspec as belt-and-braces (the save itself now persists
 * it via {@link withNestedJupyterMetadata}). Retried a few times: the write
 * races the platform's own post-save activity on the file, which Windows loses
 * occasionally. A final failure is non-fatal — outputs and kernelspec
 * are already on disk — but is logged so CI triage isn't blind. */
async function restoreDroppedFidelity(
  dest: vscode.Uri,
  executionOrders: (number | undefined)[],
  jupyterMeta: { kernelspec?: unknown; language_info?: unknown },
): Promise<void> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const raw = new TextDecoder().decode(await vscode.workspace.fs.readFile(dest));
      // The live cells also carry our round-trip bookkeeping, which means
      // nothing in a real .ipynb.
      const json = toPortableNotebook(JSON.parse(raw) as Notebook);
      json.cells.forEach((cell, i) => {
        if (cell.cell_type === "code") {
          cell.execution_count = executionOrders[i] ?? null;
        }
      });
      const { kernelspec, language_info } = jupyterMeta;
      if (kernelspec !== undefined && json.metadata.kernelspec === undefined) {
        json.metadata.kernelspec = kernelspec;
      }
      if (language_info !== undefined && json.metadata.language_info === undefined) {
        json.metadata.language_info = language_info;
      }
      await vscode.workspace.fs.writeFile(dest, new TextEncoder().encode(JSON.stringify(json, null, 1) + "\n"));
      return;
    } catch (err) {
      if (attempt === 3) {
        console.warn(`[textAsNotebook] could not restore execution counts into ${dest.fsPath}: ${errorText(err)}`);
      } else {
        await new Promise((resolve) => setTimeout(resolve, 50 * attempt));
      }
    }
  }
}

/** Read `kernelspec`/`language_info` off a notebook model's metadata, tolerating
 * every shape in the wild: the current serializer's nested `metadata` bag, a
 * flat top level (synthetic NotebookData), and ms-toolsai.jupyter's legacy
 * `custom` / `custom.metadata` nesting. */
function sourceJupyterMetadata(meta: { [k: string]: unknown } | undefined): {
  kernelspec?: unknown;
  language_info?: unknown;
} {
  const m = (meta ?? {}) as Record<string, unknown>;
  const bag = (m.metadata ?? {}) as Record<string, unknown>;
  const custom = (m.custom ?? {}) as Record<string, unknown>;
  const nested = (custom.metadata ?? {}) as Record<string, unknown>;
  return {
    kernelspec: bag.kernelspec ?? m.kernelspec ?? custom.kernelspec ?? nested.kernelspec,
    language_info: bag.language_info ?? m.language_info ?? custom.language_info ?? nested.language_info,
  };
}

/** The open notebook document at `uri`, if any. */
function findOpenNotebook(uri: vscode.Uri): vscode.NotebookDocument | undefined {
  const key = uri.toString();
  return vscode.workspace.notebookDocuments.find((doc) => doc.uri.toString() === key);
}

async function saveNotebookWithOutputs(arg?: unknown): Promise<void> {
  // `arg` is `unknown`: the notebook toolbar passes an editor-context object,
  // not a Uri — trust it only when `commandArgUri` confirms it is one.
  const target = commandArgUri(arg) ?? vscode.window.activeNotebookEditor?.notebook.uri;
  if (!target) {
    showError("no open notebook found — run this from an open notebook.");
    return;
  }
  if (target.scheme !== PYNB_SCHEME) {
    showError(`only Text as Notebook editors can be saved with outputs (got scheme "${target.scheme}").`);
    return;
  }
  const source = findOpenNotebook(target);
  if (!source) {
    showError("no open notebook found — run this from an open notebook.");
    return;
  }

  let dest = await vscode.window.showSaveDialog({
    defaultUri: defaultIpynbUri(target),
    filters: { "Jupyter Notebook": ["ipynb"] },
    saveLabel: "Save with Outputs",
  });
  if (!dest) {
    return; // cancelled
  }
  // Some platforms' dialogs return the name as typed or picked, so it can be the
  // text file itself. Only ever write to an .ipynb.
  if (!/\.ipynb$/i.test(dest.path)) {
    dest = dest.with({ path: dest.path + ".ipynb" });
    if (!(await confirmOverwrite(dest))) {
      return;
    }
  }

  try {
    const doc = await writeNotebookWithOutputs(source, dest);
    await vscode.window.showNotebookDocument(doc);
  } catch (err) {
    showError(`could not save with outputs: ${errorText(err)}`);
  }
}

/** Default the Save As dialog to a sibling `.ipynb` next to the backing file. */
function defaultIpynbUri(pynbUri: vscode.Uri): vscode.Uri {
  const real = toRealUri(pynbUri);
  return real.with({ path: real.path.replace(/\.[^./]+$/, "") + ".ipynb" });
}

export function registerSaveWithOutputsCommand(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("textAsNotebook.saveNotebookWithOutputs", saveNotebookWithOutputs),
  );
}
