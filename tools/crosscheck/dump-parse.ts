// Prints our parse of a percent or markdown file as nbformat JSON, for
// tools/crosscheck. The transcoder is chosen by file extension (`.md` -> the
// markdown reader, otherwise percent), matching the `pynb:` provider.
import { readFileSync } from "node:fs";

import { parseTextNotebook } from "../../src/core/index.js";

const path = process.argv[2]!;
const text = readFileSync(path, "utf8");
process.stdout.write(JSON.stringify(parseTextNotebook(text, path)));
