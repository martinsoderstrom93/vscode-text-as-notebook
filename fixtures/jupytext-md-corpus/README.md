# jupytext-md-corpus

A **corpus** is a collection of test files. This is a curated subset of
[jupytext](https://github.com/mwouts/jupytext)'s own Markdown (`md`) notebook tests, copied
unchanged into this repository as the compatibility reference for this project's Markdown converter
(`src/core/md/`).

- **Source repository:** https://github.com/mwouts/jupytext
- **Tag:** `v1.19.4`
- **Commit:** `95cd28188b954dfd6d2b539e554a1fed19acd301`
- **Copy date:** 2026-07-06
- **License:** MIT. See [`LICENSE.jupytext`](./LICENSE.jupytext) for the exact upstream license text
  (Copyright (c) 2018-2026 Marc Wouts).

## Purpose

These files check the Markdown converter against jupytext's own `ipynb → md` output.
`tests/core/roundtrip-md.test.ts` checks byte-identical round trips in LF, CRLF, and
no-final-newline forms. `tools/crosscheck/crosscheck.py` compares cell structure with jupytext.
**All 31 files pass both checks.** `KNOWN_MD_DIVERGENCES` is empty, so a new format difference
fails the check.

Do not confuse this with `fixtures/jupytext-corpus/`, the separate percent-format corpus.

## Subdirectory and upstream source

| Subdirectory | Upstream source path (at `v1.19.4`) | Files |
|---|---|---|
| `outputs-ipynb_to_md/` | `tests/data/notebooks/outputs/ipynb_to_md/` (`.md` files) | 31 |

### `outputs-ipynb_to_md/`

Copied from `tests/data/notebooks/outputs/ipynb_to_md/*.md`. That upstream directory contains 61
`.md` outputs; a **curated subset of 31** is vendored here — every file that exercises a distinct
markdown-format feature plus a spread of kernel languages that stress language normalization:

- **Header + basics:** `jupyter.md`, `jupyter_again.md`, `simple-helloworld.md` (Java kernel + an
  `encoding`/`formats` header), `cat_variable.md` (code cell last, no trailing blank),
  `convert_to_py_then_test_with_update83.md`.
- **`---` header peel → leading raw cell** (non-`jupyter:` frontmatter): `jupyter_with_raw_cell_on_top.md`,
  `jupyter_with_raw_cell_with_invalid_yaml.md`, `raw_cell_with_non_dict_yaml_content.md`,
  `raw_cell_with_complex_yaml_like_content.md`.
- **Raw cells, `<!-- #region -->`, cell metadata:** `The flavors of raw cells.md`,
  `jupyter_with_raw_cell_in_body.md`, `Notebook with metadata and long cells.md`,
  `notebook_with_complex_metadata.md` (empty code cell),
  `Notebook with function and cell metadata 164.md`, `frozen_cell.md`,
  `jupyterlab-slideshow_1441.md`, `sample_rise_notebook_66.md`, `nteract_with_parameter.md`.
- **Cross-language cell magics** (```` ```R ````, ```` ```html ````, `magic_args`):
  `Notebook_with_R_magic.md`, `Notebook_with_more_R_magic_111.md`,
  `Notebook with html and latex cells.md`.
- **Prose / structural:** `html-demo.md` (Clojure, the two-blank-line rule between consecutive
  markdown cells, foreign fences that stay markdown), `Notebook with many hash signs.md`,
  `Line_breaks_in_LateX_305.md`.
- **Outputs dropped:** `text_outputs_and_images.md`, `plotly_graphs.md`.
- **Language normalization:** `wolfram.md` (`Wolfram Language` — spaced, mixed-case),
  `csharp.md` / `fsharp.md` (`#` → `sharp`), `ir_notebook.md` (R main language),
  `coconut_homepage_demo.md` (`attributes={…}` JSON-valued fence metadata).

## Verbatim copy

All files in `outputs-ipynb_to_md/` are exact copies of the corresponding upstream files at the tag
and commit above. No content, formatting, or line endings were changed.
