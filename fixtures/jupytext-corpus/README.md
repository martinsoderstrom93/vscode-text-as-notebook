# jupytext-corpus

A **corpus** is a collection of test files. This is a curated subset of
[jupytext](https://github.com/mwouts/jupytext)'s own notebook tests, copied unchanged into this
repository as the compatibility reference for this project's percent-format converter (`src/core/`).

- **Source repository:** https://github.com/mwouts/jupytext
- **Tag:** `v1.19.4`
- **Commit:** `95cd28188b954dfd6d2b539e554a1fed19acd301`
- **Copy date:** 2026-07-04
- **License:** MIT. See [`LICENSE.jupytext`](./LICENSE.jupytext) for the exact upstream license text
  (Copyright (c) 2018-2026 Marc Wouts).

## Purpose

These files check the converter against real-world percent-format files and jupytext's expected
output. `tests/core/roundtrip.test.ts` checks that all 26 files make byte-identical round trips,
and `tools/crosscheck/crosscheck.py` compares their cell structure with jupytext. All 26 pass both
checks. The resolved advanced-format work is documented in
[`../README.md`](../README.md) ("Earlier differences in copied jupytext files").

Do not confuse this with `fixtures/percent/`, the separate hand-curated fixture set that is also
globbed by the round-trip suite.

## Subdirectories and upstream sources

| Subdirectory | Upstream source path (at `v1.19.4`) | Files |
|---|---|---|
| `inputs-percent/` | `tests/data/notebooks/inputs/percent/` | 1 |
| `outputs-ipynb_to_percent/` | `tests/data/notebooks/outputs/ipynb_to_percent/` (`.py` files only) | 24 |
| `landing_page/` | `tests/unit/data/landing_page/notebook_percent.py` | 1 |

### `inputs-percent/`

Copied from `tests/data/notebooks/inputs/percent/*.py`. At `v1.19.4` this directory contains a
single percent-format `.py` file:

- `hydrogen.py`

### `outputs-ipynb_to_percent/`

Copied from `tests/data/notebooks/outputs/ipynb_to_percent/*.py`. That upstream directory also
contains sample notebooks in other languages/formats (`.jl`, `.R`, `.cpp`, `.sh`, etc.) which were
**not** copied — only the 24 `.py` (percent-format) files were vendored here, per this corpus's
scope of "percent format" compatibility.

### `landing_page/`

Copied from `tests/unit/data/landing_page/notebook_percent.py` — the single percent-format
notebook used on jupytext's own landing page / documentation.

## Verbatim copy

All files in this directory, except this `README.md` and `LICENSE.jupytext`, are exact copies of
the corresponding upstream files at the tag and commit above. No content, formatting, or line
endings were changed.
