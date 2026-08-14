# Contributing

## Setup

```sh
npm ci
```

## Before submitting a change

```sh
npm test
npm run typecheck
npm run build
```

Include focused tests for behavior changes. A fixture is a saved example file used by tests. Changes
to the text-notebook formats must preserve its round trips: reading and then writing a fixture must
produce exactly the original file.

## Project layout

- `src/core/` contains the format conversion code and must not import `vscode`.
- `src/vscode/` and `src/extension.ts` contain VS Code integration.
- `tests/core/` contains core tests.
