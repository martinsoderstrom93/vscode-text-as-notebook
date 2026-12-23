import { describe, expect, it } from "vitest";

import { convertForeignConvention, detectForeignConvention, parsePercent, sourceToLines } from "../../src/core/index.js";

describe("detectForeignConvention", () => {
  it("returns null for plain percent files", () => {
    expect(detectForeignConvention("# %%\nprint(1)\n")).toBeNull();
  });

  it("returns null for markerless plain scripts", () => {
    expect(detectForeignConvention("import numpy as np\nprint(np.pi)\n")).toBeNull();
  });

  it("detects Databricks exports", () => {
    const text = [
      "# Databricks notebook source",
      "import numpy as np",
      "",
      "# COMMAND ----------",
      "",
      "# MAGIC %md",
      "# MAGIC # Title",
      "# MAGIC Some text",
      "",
      "# COMMAND ----------",
      "",
      "# MAGIC %sql",
      "# MAGIC SELECT 1",
      "",
      "# COMMAND ----------",
      "",
      "df = spark.read.csv('x')",
      "",
    ].join("\n");
    const detection = detectForeignConvention(text);
    expect(detection?.convention).toBe("databricks");
    expect(detection?.cellCount).toBe(4);
    expect(detection?.notes[0]).toMatch(/sql/);
  });

  it("detects legacy nbconvert markers", () => {
    const text = ["# In[1]:", "print(1)", "", "# In[2]:", "print(2)", ""].join("\n");
    const detection = detectForeignConvention(text);
    expect(detection?.convention).toBe("legacy-markers");
    expect(detection?.cellCount).toBe(2);
  });

  it("detects jupytext-light explicit markers", () => {
    const text = ["import numpy as np", "", "# + tags=[\"parameters\"]", "alpha = 0.5", "# -", "", "print(alpha)", ""].join(
      "\n",
    );
    const detection = detectForeignConvention(text);
    expect(detection?.convention).toBe("light-markers");
    expect(detection?.cellCount).toBe(3);
  });
});

describe("convertForeignConvention: databricks", () => {
  it("rewrites separators to # %%, converts %md, keeps other magics commented", () => {
    const text = [
      "# Databricks notebook source",
      "import numpy as np",
      "",
      "# COMMAND ----------",
      "",
      "# MAGIC %md",
      "# MAGIC # Title",
      "# MAGIC Some text",
      "",
      "# COMMAND ----------",
      "",
      "# MAGIC %sql",
      "# MAGIC SELECT 1",
      "",
      "# COMMAND ----------",
      "",
      "df = spark.read.csv('x')",
      "",
    ].join("\n");

    const out = convertForeignConvention(text, "databricks");
    expect(out).toBe(
      [
        "import numpy as np",
        "",
        "# %% [markdown]",
        "",
        "# # Title",
        "# Some text",
        "",
        "# %%",
        "",
        "# MAGIC %sql",
        "# MAGIC SELECT 1",
        "",
        "# %%",
        "",
        "df = spark.read.csv('x')",
        "",
      ].join("\n"),
    );
    expect(out).not.toContain("# Databricks notebook source");
    expect(out).not.toContain("# COMMAND");
  });
});

describe("convertForeignConvention: legacy-markers", () => {
  it("rewrites # In[n]: to # %%, preserving original cell spacing", () => {
    const text = ["# In[1]:", "print(1)", "", "", "# In[2]:", "print(2)", ""].join("\n");
    const out = convertForeignConvention(text, "legacy-markers");
    expect(out).toBe(["# %%", "print(1)", "", "", "# %%", "print(2)", ""].join("\n"));
  });

  it("rewrites # <codecell> to # %%", () => {
    const text = ["# <codecell>", "print(1)", ""].join("\n");
    const out = convertForeignConvention(text, "legacy-markers");
    expect(out).toBe(["# %%", "print(1)", ""].join("\n"));
  });
});

describe("convertForeignConvention: light-markers", () => {
  it("replaces explicit # + / # - pairs, leaves surrounding text unmarked", () => {
    const text = ["import numpy as np", "", "# + tags=[\"parameters\"]", "alpha = 0.5", "# -", "", "print(alpha)", ""].join(
      "\n",
    );
    const out = convertForeignConvention(text, "light-markers");
    expect(out).toBe(
      ["import numpy as np", "", '# %% tags=["parameters"]', "alpha = 0.5", "# %%", "", "print(alpha)", ""].join("\n"),
    );
  });

  it("tags a [markdown] region", () => {
    const text = ["# + [markdown]", "# Some heading", "# -", "print(1)", ""].join("\n");
    const out = convertForeignConvention(text, "light-markers");
    expect(out).toBe(["# %% [markdown]", "# Some heading", "# %%", "print(1)", ""].join("\n"));
  });

  it("leaves blank-line-inferred boundaries alone (no # + present)", () => {
    const text = ["a = 1", "", "b = 2", ""].join("\n");
    expect(detectForeignConvention(text)).toBeNull();
  });
});

describe("convertForeignConvention keeps the user's text", () => {
  it("keeps Databricks text on the %md line itself, and heading marks", () => {
    const text = [
      "# Databricks notebook source",
      "# MAGIC %md ## Load the data",
      "# MAGIC",
      "# MAGIC # Second heading",
      "",
      "# COMMAND ----------",
      "",
      "x = 1",
      "",
    ].join("\n");
    const out = convertForeignConvention(text, "databricks");
    expect(out).toBe(
      ["# %% [markdown]", "# ## Load the data", "#", "# # Second heading", "", "# %%", "", "x = 1", ""].join("\n"),
    );
    expect(sourceToLines(parsePercent(out).cells[0]!.source)).toEqual(["## Load the data", "", "# Second heading"]);
  });

  it("keeps the title and metadata of a light marker", () => {
    const text = ['# + My title [markdown] {"a": 1}', "# text", "# -", "# + add things up", "x = 1", ""].join("\n");
    expect(convertForeignConvention(text, "light-markers")).toBe(
      ['# %% My title [markdown] {"a": 1}', "# text", "# %% add things up", "x = 1", ""].join("\n"),
    );
  });

  it.each([
    ["an indented comment", "def f():\n    # + add the values\n    return 1\n"],
    ["a table border", "# +-----+\n# | a |\n# +-----+\nx = 1\n"],
    ["text inside a string", 's = """\n# + not a marker\n# -\n"""\n'],
  ])("does not take %s for a light marker", (_name, text) => {
    expect(detectForeignConvention(text)).toBeNull();
    const withMarker = text + "# +\ny = 2\n";
    expect(convertForeignConvention(withMarker, "light-markers")).toBe(text + "# %%\ny = 2\n");
  });

  it("keeps a byte order mark and mixed line endings", () => {
    expect(convertForeignConvention("\uFEFF# +\r\nx = 1\ny = 2\r\n", "light-markers")).toBe(
      "\uFEFF# %%\r\nx = 1\ny = 2\r\n",
    );
    expect(convertForeignConvention("\uFEFF# In[1]:\r\nx = 1\ny = 2\r\n", "legacy-markers")).toBe(
      "\uFEFF# %%\r\nx = 1\ny = 2\r\n",
    );
  });
});

describe("light markers", () => {
  it("are not looked for in a percent file", () => {
    expect(detectForeignConvention("# %% [markdown]\n# To buy:\n# + milk\n# + eggs\n")).toBeNull();
  });

  it("may be followed directly by a type or metadata", () => {
    expect(convertForeignConvention('# +{"tags": ["a"]}\nx = 1\n# -\n# +[markdown]\n# text\n', "light-markers")).toBe(
      '# %% {"tags": ["a"]}\nx = 1\n# %% [markdown]\n# text\n',
    );
  });

  it("are replaced together with the format named in the header", () => {
    const header = (name: string, version: string) =>
      `#!/usr/bin/env python\n# ---\n# jupyter:\n#   jupytext:\n#     text_representation:\n#       extension: .py\n#       format_name: ${name}\n#       format_version: '${version}'\n# ---\n\n`;
    expect(convertForeignConvention(header("light", "1.5") + "# +\nx = 1\n", "light-markers")).toBe(
      header("percent", "1.3") + "# %%\nx = 1\n",
    );
  });
});
