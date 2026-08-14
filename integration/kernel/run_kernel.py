#!/usr/bin/env python3
"""Persistent ipykernel driver for the kernel-backed integration arm.

The Jupyter extension's own kernel-execution API is publisher-allowlisted and
cannot be driven from a black-box test (see integration/kernel/README.md), so
this script stands in as the "real kernel": it starts a genuine ipykernel via
jupyter_client and executes code over the standard Jupyter messaging protocol,
returning real nbformat outputs. A test-owned NotebookController
(kernelController.ts) shells out to it, so cells in an open notebook run against
an actual Python kernel and produce genuine stream / display_data /
execute_result / error outputs.

Protocol (newline-delimited JSON over stdin/stdout):
  <- {"ready": true}                     once the kernel is up
  -> {"code": "print('hi')"}             one request per line
  <- {"execution_count": N,              one response per request
      "status": "ok"|"error",
      "outputs": [ <nbformat output>, ... ]}
  <- {"ready": false, "error": "..."}    if the kernel failed to start
"""

import json
import os
import sys


def _emit(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()


def _start_kernel(kernel_name):
    from jupyter_client.manager import start_new_kernel

    # start_new_kernel waits for the kernel to report ready before returning.
    return start_new_kernel(kernel_name=kernel_name)


def _execute(kc, code):
    """Run one cell, collecting iopub outputs until the kernel goes idle."""
    msg_id = kc.execute(code)
    outputs = []
    execution_count = None
    status = "ok"

    while True:
        try:
            msg = kc.get_iopub_msg(timeout=60)
        except Exception:
            break
        if msg.get("parent_header", {}).get("msg_id") != msg_id:
            continue

        mtype = msg["msg_type"]
        content = msg["content"]

        if mtype == "status":
            if content.get("execution_state") == "idle":
                break
        elif mtype == "execute_input":
            execution_count = content.get("execution_count", execution_count)
        elif mtype == "stream":
            outputs.append(
                {"output_type": "stream", "name": content["name"], "text": content["text"]}
            )
        elif mtype == "execute_result":
            outputs.append(
                {
                    "output_type": "execute_result",
                    "data": content.get("data", {}),
                    "metadata": content.get("metadata", {}),
                    "execution_count": content.get("execution_count"),
                }
            )
        elif mtype == "display_data":
            outputs.append(
                {
                    "output_type": "display_data",
                    "data": content.get("data", {}),
                    "metadata": content.get("metadata", {}),
                }
            )
        elif mtype == "error":
            status = "error"
            outputs.append(
                {
                    "output_type": "error",
                    "ename": content.get("ename", ""),
                    "evalue": content.get("evalue", ""),
                    "traceback": content.get("traceback", []),
                }
            )

    # The shell reply carries the authoritative execution_count + status.
    try:
        reply = kc.get_shell_msg(timeout=60)
        rc = reply["content"]
        execution_count = rc.get("execution_count", execution_count)
        if rc.get("status") == "error":
            status = "error"
    except Exception:
        pass

    return {"execution_count": execution_count, "status": status, "outputs": outputs}


def main():
    kernel_name = os.environ.get("TAN_KERNEL_NAME", "python3")
    try:
        km, kc = _start_kernel(kernel_name)
    except Exception as exc:  # noqa: BLE001 - surface any startup failure to the host
        _emit({"ready": False, "error": f"{type(exc).__name__}: {exc}"})
        return 1

    _emit({"ready": True})
    try:
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            req = json.loads(line)
            _emit(_execute(kc, req.get("code", "")))
    finally:
        try:
            km.shutdown_kernel(now=True)
        except Exception:
            pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
