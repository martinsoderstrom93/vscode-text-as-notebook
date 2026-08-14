# Kernel-backed integration tests

A **kernel** is the process that runs notebook code. These optional integration tests run cells
against a real kernel. They are separate from the fast test gate: `npm run test:integration`
deliberately excludes this directory, so its kernel-free tests stay fast and predictable. Run these
tests with:

```bash
npm run test:integration:kernel      # -> vscode-test --config .vscode-test.kernel.mjs
```

## Why the tests use their own kernel

Using the Jupyter extension's normal Python kernel picker is not possible from a **black-box test**
(a test that uses only public behavior rather than private extension APIs):

- **Jupyter restricts its kernel-execution API by publisher.** Its `getKernelService()` and
  `api.kernels.getKernel().executeCode()` methods allow only a fixed set of publishers
  (`rchiodo`, `nuant`, `ms-toolsai`, …), or Jupyter itself in test mode. This extension's publisher
  (`martinsoderstrom`) is refused without a consent prompt.
- **One extension cannot list another extension's controllers.** A controller is VS Code's handle
  for a kernel choice. Selecting one needs its `notebook.selectKernel {id, extension}` id, but no
  public API supplies those ids.

The tests therefore register their own `NotebookController` for `jupyter-notebook`
([kernelController.ts](kernelController.ts)) and run a real `ipykernel` through
[run_kernel.py](run_kernel.py). The resulting output passes through the live notebook model and
the real product code, including the `pynb:` file-system provider and
`src/vscode/saveWithOutputsCommand.ts`.

**What this does not cover:** Jupyter attaching one of its own kernels through its picker. These
tests validate this extension after code has run; they do not validate Jupyter's picker.

## Requirements

- Python with `ipykernel` and `jupyter_client`, plus a `python3` kernelspec (a named kernel
  configuration).
  - **Locally:** nothing to do — the controller defaults to this repo's `.venv/bin/python` when it
    exists (which already has both, plus a `python3` kernelspec).
  - **CI / other:** `pip install ipykernel jupyter_client && python -m ipykernel install --user
    --name python3`. Override the interpreter with `TAN_KERNEL_PYTHON=/path/to/python` and the
    kernelspec with `TAN_KERNEL_NAME=<name>`.
- A display for the Electron test host (`xvfb-run -a …` on headless Linux), same as the fast arm.

## Timeouts

Starting a kernel and running cells is asynchronous. The tests handle that as follows:

- `.vscode-test.kernel.mjs` sets a **180-second** Mocha timeout. `selectAndRunAll` waits up to
  **90 seconds** for each code cell to produce output, then fails with a clear message.
- One persistent kernel per test file (started lazily, disposed in `after()`), so execution counts
  increment naturally and startup cost is paid once.
- If the kernel cannot start, `run_kernel.py` emits `{"ready": false, "error": …}` and the
  controller reports its error instead of waiting for a timeout.
- The CI job uses `continue-on-error: true`, so it is informative rather than blocking. The fast,
  kernel-free `integration` job is the required gate.
