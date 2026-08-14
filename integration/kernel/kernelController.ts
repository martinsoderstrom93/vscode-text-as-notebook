import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as readline from "node:readline";
import * as vscode from "vscode";

// A test-owned NotebookController that executes cells against a *genuine*
// ipykernel (driven by run_kernel.py over a newline-JSON protocol). This is the
// heart of the kernel-backed arm: the real ms-toolsai.jupyter kernel
// API is publisher-allowlisted and cannot be driven from a black-box test (see
// README.md), so we register our own controller for the `jupyter-notebook`
// type, select it by id, and let VS Code route `notebook.cell.execute` through
// our executeHandler — producing real stream / display_data / execute_result /
// error outputs on the live model, exactly the shapes the save-with-outputs
// path has to serialize.

const NOTEBOOK_TYPE = "jupyter-notebook";

/** nbformat output shapes as emitted by run_kernel.py. */
interface StreamOutput {
  output_type: "stream";
  name: "stdout" | "stderr";
  text: string;
}
interface DataOutput {
  output_type: "execute_result" | "display_data";
  data: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  execution_count?: number | null;
}
interface ErrorOutput {
  output_type: "error";
  ename: string;
  evalue: string;
  traceback: string[];
}
type KernelOutput = StreamOutput | DataOutput | ErrorOutput;

interface ExecuteResult {
  execution_count: number | null;
  status: "ok" | "error";
  outputs: KernelOutput[];
}

/** Mimes whose payload arrives base64-encoded over the Jupyter protocol. */
const BINARY_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "application/pdf",
  "application/octet-stream",
]);

function mimeToItem(mime: string, value: unknown): vscode.NotebookCellOutputItem {
  if (BINARY_MIMES.has(mime)) {
    return new vscode.NotebookCellOutputItem(Buffer.from(String(value), "base64"), mime);
  }
  if (mime === "application/json") {
    return vscode.NotebookCellOutputItem.json(value, mime);
  }
  return vscode.NotebookCellOutputItem.text(String(value), mime);
}

function toCellOutput(output: KernelOutput): vscode.NotebookCellOutput {
  if (output.output_type === "stream") {
    const item =
      output.name === "stderr"
        ? vscode.NotebookCellOutputItem.stderr(output.text)
        : vscode.NotebookCellOutputItem.stdout(output.text);
    return new vscode.NotebookCellOutput([item]);
  }
  if (output.output_type === "error") {
    const err = new Error(output.evalue);
    err.name = output.ename;
    err.stack = output.traceback.join("\n");
    return new vscode.NotebookCellOutput([vscode.NotebookCellOutputItem.error(err)]);
  }
  // execute_result / display_data: one output, one item per mime alternative.
  const items = Object.entries(output.data).map(([mime, value]) => mimeToItem(mime, value));
  return new vscode.NotebookCellOutput(items);
}

/** Locate run_kernel.py relative to the compiled controller
 * (out/integration/kernel/ -> repo root -> integration/kernel/). */
function repoRoot(): string {
  return path.resolve(__dirname, "..", "..", "..");
}

/** Which Python runs run_kernel.py. Prefer an explicit override, then the
 * repo's .venv (so a local run needs no setup), then a bare `python3` (CI,
 * after `pip install ipykernel jupyter_client`). */
function kernelPython(): string {
  const override = process.env.TAN_KERNEL_PYTHON;
  if (override) {
    return override;
  }
  const venv = path.join(repoRoot(), ".venv", "bin", "python");
  return fs.existsSync(venv) ? venv : "python3";
}

/** Thin line-oriented RPC client over the run_kernel.py child process. */
class KernelProcess {
  private proc: ChildProcessWithoutNullStreams | undefined;
  private rl: readline.Interface | undefined;
  private readonly pending: Array<(result: ExecuteResult) => void> = [];
  private ready: Promise<void> | undefined;
  private stderr = "";

  private ensureStarted(): Promise<void> {
    if (this.ready) {
      return this.ready;
    }
    const script = path.join(repoRoot(), "integration", "kernel", "run_kernel.py");
    const proc = spawn(kernelPython(), [script], { stdio: ["pipe", "pipe", "pipe"] });
    this.proc = proc;
    proc.stderr.on("data", (chunk) => {
      this.stderr += String(chunk);
    });

    this.ready = new Promise<void>((resolve, reject) => {
      const rl = readline.createInterface({ input: proc.stdout });
      this.rl = rl;
      let started = false;
      rl.on("line", (line) => {
        const msg = JSON.parse(line) as
          | { ready: boolean; error?: string }
          | ExecuteResult;
        if (!started && "ready" in msg) {
          started = true;
          if (msg.ready) {
            resolve();
          } else {
            reject(new Error(`kernel failed to start: ${msg.error ?? "unknown"}`));
          }
          return;
        }
        const settle = this.pending.shift();
        settle?.(msg as ExecuteResult);
      });
      proc.on("error", reject);
      proc.on("exit", (code) => {
        if (!started) {
          reject(new Error(`kernel process exited (${code}) before ready.\n${this.stderr}`));
        }
      });
    });
    return this.ready;
  }

  async execute(code: string): Promise<ExecuteResult> {
    await this.ensureStarted();
    return new Promise<ExecuteResult>((resolve) => {
      this.pending.push(resolve);
      this.proc?.stdin.write(`${JSON.stringify({ code })}\n`);
    });
  }

  dispose(): void {
    this.rl?.close();
    this.proc?.stdin.end();
    this.proc?.kill();
    this.proc = undefined;
    this.ready = undefined;
  }
}

/** A registered controller plus its backing kernel, torn down together. */
export class TestKernel {
  readonly id: string;
  private readonly controller: vscode.NotebookController;
  private readonly kernel = new KernelProcess();

  constructor(id = `tan-test-kernel-${Date.now()}`) {
    this.id = id;
    this.controller = vscode.notebooks.createNotebookController(
      id,
      NOTEBOOK_TYPE,
      "Test ipykernel",
    );
    this.controller.supportedLanguages = ["python"];
    this.controller.supportsExecutionOrder = true;
    this.controller.executeHandler = (cells) => this.run(cells);
  }

  private async run(cells: vscode.NotebookCell[]): Promise<void> {
    for (const cell of cells) {
      const exec = this.controller.createNotebookCellExecution(cell);
      exec.start(Date.now());
      try {
        const result = await this.kernel.execute(cell.document.getText());
        if (typeof result.execution_count === "number") {
          exec.executionOrder = result.execution_count;
        }
        await exec.replaceOutput(result.outputs.map(toCellOutput));
        exec.end(result.status === "ok", Date.now());
      } catch (err) {
        exec.end(false, Date.now());
        throw err;
      }
    }
  }

  dispose(): void {
    this.kernel.dispose();
    this.controller.dispose();
  }
}

const OUR_EXTENSION_ID = "martinsoderstrom.vscode-text-as-notebook";

/** Select `kernel` for the notebook shown by `editor`, then run every cell and
 * wait until each has produced at least one output (or `timeoutMs` elapses). */
export async function selectAndRunAll(
  kernel: TestKernel,
  editor: vscode.NotebookEditor,
  timeoutMs = 90000,
): Promise<void> {
  await vscode.commands.executeCommand("notebook.selectKernel", {
    notebookEditor: editor,
    id: kernel.id,
    extension: OUR_EXTENSION_ID,
  });
  // Explicit range + document (rather than "run all in the active editor") so
  // execution is pinned to this notebook regardless of focus.
  await vscode.commands.executeCommand("notebook.cell.execute", {
    ranges: [{ start: 0, end: editor.notebook.cellCount }],
    document: editor.notebook.uri,
  });

  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const codeCells = editor.notebook
      .getCells()
      .filter((c) => c.kind === vscode.NotebookCellKind.Code);
    if (codeCells.length > 0 && codeCells.every((c) => c.outputs.length > 0)) {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error(`kernel execution did not populate outputs within ${timeoutMs}ms`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}
