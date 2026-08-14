// Throwaway driver extension for the crash-recovery harness (see ../README.md).
// Each VS Code launch reads $TAN_OUT_DIR/phase.json telling it what to do:
//   {"phase":"dirty","scheme":"pynb","file":"/abs/x.py"}      open as notebook, insert canary, hot-exit close
//   {"phase":"dirtystay", ...}                                 same, but stay open (harness kill -9s us)
//   {"phase":"verify", ..., "save":true?}                      report restored state (and optionally save)
// Results append to $TAN_OUT_DIR/driver.log as JSON lines.
const vscode = require("vscode");
const fs = require("fs");
const path = require("path");

const OUT_DIR = process.env.TAN_OUT_DIR;
const CANARY = "RECOVERY_CANARY = 12345";

function log(obj) {
  try {
    fs.appendFileSync(
      path.join(OUT_DIR, "driver.log"),
      JSON.stringify({ t: new Date().toISOString(), ...obj }) + "\n",
    );
  } catch (e) {
    /* nowhere to report */
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findNb(scheme, file) {
  return vscode.workspace.notebookDocuments.find(
    (d) => d.uri.scheme === scheme && d.uri.fsPath === file,
  );
}

function tabInfo() {
  return vscode.window.tabGroups.all.flatMap((g) =>
    g.tabs.map((t) => ({
      label: t.label,
      dirty: t.isDirty,
      uri: t.input && t.input.uri ? String(t.input.uri) : null,
      notebookType: t.input && t.input.notebookType ? t.input.notebookType : null,
    })),
  );
}

function snapshot(nb) {
  return {
    found: !!nb,
    isDirty: nb ? nb.isDirty : null,
    cellCount: nb ? nb.cellCount : null,
    texts: nb ? nb.getCells().map((c) => c.document.getText()) : null,
  };
}

async function finish(delayMs) {
  await sleep(delayMs);
  log({ action: "closeWindow" });
  await vscode.commands.executeCommand("workbench.action.closeWindow");
}

// Cold-start guard: openWith before our FS provider registers falls back to a
// broken text editor, so explicitly await both extensions first.
async function awaitExtensions() {
  for (const id of ["martinsoderstrom.vscode-text-as-notebook", "ms-toolsai.jupyter"]) {
    const ext = vscode.extensions.getExtension(id);
    if (ext) {
      await ext.activate();
      log({ activatedDependency: id });
    } else {
      log({ missingExtension: id });
    }
  }
}

async function phaseDirty(spec) {
  const target =
    spec.scheme === "file"
      ? vscode.Uri.file(spec.file)
      : vscode.Uri.file(spec.file).with({ scheme: spec.scheme });
  await awaitExtensions();
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  await sleep(1000);
  log({ phase: spec.phase, opening: String(target) });
  let nb;
  for (let attempt = 0; attempt < 4 && !nb; attempt++) {
    try {
      await vscode.commands.executeCommand("vscode.openWith", target, "jupyter-notebook");
    } catch (e) {
      log({ phase: spec.phase, openError: String(e), attempt });
    }
    for (let i = 0; i < 20 && !(nb = findNb(spec.scheme, spec.file)); i++) await sleep(500);
  }
  if (!nb) {
    log({ phase: spec.phase, error: "notebook never opened", tabs: tabInfo() });
    return finish(1000);
  }
  const edit = new vscode.WorkspaceEdit();
  edit.set(nb.uri, [
    vscode.NotebookEdit.insertCells(0, [
      new vscode.NotebookCellData(vscode.NotebookCellKind.Code, CANARY, "python"),
    ]),
  ]);
  const applied = await vscode.workspace.applyEdit(edit);
  await sleep(2000);
  log({ phase: spec.phase, applied, ...snapshot(findNb(spec.scheme, spec.file)), tabs: tabInfo() });
  if (spec.phase === "dirtystay") {
    log({ action: "staying alive for external kill" });
    return; // window stays open; the harness kill -9s us to simulate a crash
  }
  return finish(1500);
}

async function phaseVerify(spec) {
  let nb;
  for (let i = 0; i < 60 && !(nb = findNb(spec.scheme, spec.file)); i++) await sleep(500);
  if (nb) await sleep(3000); // let restore settle before judging
  const s = snapshot(nb);
  let saved = null;
  if (nb && spec.save) saved = await nb.save();
  log({
    phase: spec.phase,
    ...s,
    saved,
    canaryPresent: !!(s.texts && s.texts.some((x) => x.includes("RECOVERY_CANARY"))),
    tabs: tabInfo(),
  });
  return finish(1000);
}

function activate() {
  if (!OUT_DIR) return;
  let spec;
  try {
    spec = JSON.parse(fs.readFileSync(path.join(OUT_DIR, "phase.json"), "utf8"));
  } catch (e) {
    log({ error: "no phase file: " + String(e) });
    return;
  }
  log({ activated: true, spec });
  const run =
    spec.phase === "dirty" || spec.phase === "dirtystay"
      ? phaseDirty
      : spec.phase === "verify"
        ? phaseVerify
        : null;
  if (!run) return log({ error: "unknown phase" });
  run(spec).catch((e) => {
    log({ phase: spec.phase, fatal: String(e && e.stack ? e.stack : e) });
    return finish(1000);
  });
}

function deactivate() {}
module.exports = { activate, deactivate };
