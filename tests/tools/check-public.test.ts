import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = resolve("tools/check-public.mjs");

// Assembled at run time so this file passes the check it tests.
const HOME_PATH = ["", "home", "someone", "notes.txt"].join("/");
const EMAIL = ["someone", "mail.test"].join("@");
const TASK = ["TASK", "12"].join("-");
const PRIVATE_NOTE = ["planning", "notes.md"].join("/");
const PRIVATE_DOC = ["docs", ["PLAN", "md"].join(".")].join("/");

let repo: string;

function git(...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
    cwd: repo,
    encoding: "utf8",
  }).trim();
}

function put(path: string, content: string): void {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), content);
  git("add", "-f", path);
}

function check(args: string[] = [], input = ""): { status: number | null; stderr: string } {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: repo, encoding: "utf8", input });
}

function push(): { status: number | null; stderr: string } {
  const head = git("rev-parse", "HEAD");
  return check(["--pre-push", "origin"], `refs/heads/main ${head} refs/heads/main ${"0".repeat(40)}\n`);
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "check-public-"));
  git("init", "-q");
  put("README.md", "Public text, git@github.com:owner/repo.git\n");
  git("commit", "-qm", "start");
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe("check-public", () => {
  it("accepts ordinary files", () => {
    expect(check().status).toBe(0);
    expect(push().status).toBe(0);
  });

  it.each([
    [PRIVATE_NOTE, "x\n", "private folder"],
    [PRIVATE_DOC, "x\n", "private file"],
    [".env.local", "x\n", "private file"],
    ["old.vsix", "x\n", "private or generated file"],
    ["a.ts", `// ${HOME_PATH}\n`, "local machine path"],
    ["a.ts", `// mail ${EMAIL}\n`, "email address"],
    ["a.ts", `// see ${TASK}\n`, "reference to a private task"],
  ])("rejects %s", (path, content, reason) => {
    put(path, content);
    const result = check();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(reason);
  });

  it.skipIf(process.platform === "win32")("rejects a tracked symbolic link", () => {
    symlinkSync("README.md", join(repo, "link"));
    git("add", "link");
    expect(check().stderr).toContain("symbolic link");
  });

  it("rejects a push whose history contains a file that was removed again", () => {
    put(PRIVATE_NOTE, "x\n");
    git("commit", "-qm", "add");
    git("rm", "-q", PRIVATE_NOTE);
    git("commit", "-qm", "remove");
    expect(check().status).toBe(0);
    const result = push();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`${PRIVATE_NOTE}: private folder`);
  });

  it("rejects a private reference in a commit message", () => {
    git("commit", "-q", "--allow-empty", "-m", `fix: thing (${TASK})`);
    expect(push().stderr).toContain("commit message: line 1: reference to a private task");
  });

  it("does not read commits the remote already has", () => {
    put(PRIVATE_NOTE, "x\n");
    git("commit", "-qm", "add");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    expect(push().status).toBe(0);
  });

  it("rejects unexpected and missing package files", () => {
    const result = check(["--package-list"], `package.json\nREADME.md\nLICENSE\nCHANGELOG.md\nmedia/icon.png\n${PRIVATE_NOTE}\n`);
    expect(result.stderr).toContain(`${PRIVATE_NOTE}: must not be in the package`);
    expect(result.stderr).toContain("dist/extension.js: missing from the package");
  });
});
