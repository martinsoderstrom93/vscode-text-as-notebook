#!/usr/bin/env node
/**
 * Stops private files, local machine paths, and personal data from reaching
 * this public repository or the published extension package.
 *
 *   node tools/check-public.mjs                  check every tracked file
 *   node tools/check-public.mjs --pre-push NAME  check every commit about to be pushed (Git hook)
 *   vsce ls --no-dependencies | node tools/check-public.mjs --package-list
 *
 * The push check reads each commit, not only the newest version of the files:
 * a file that was added and later removed is still published with the history.
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const PACKAGE_FILES = [
  "CHANGELOG.md",
  "LICENSE",
  "README.md",
  "dist/extension.js",
  "media/icon.png",
  "package.json",
];

const PRIVATE_DIRECTORIES = new Set([".agents", ".claude", ".codex", "backlog", "planning"]);
const PRIVATE_FILES = new Set([
  ".ds_store",
  "agents.md",
  "claude.md",
  "credentials.json",
  "id_ed25519",
  "id_rsa",
  "plan.md",
  "secrets.json",
  "settings.local.json",
  "spike.md",
]);
const PRIVATE_SUFFIXES = [".key", ".log", ".p12", ".pem", ".pfx", ".vsix"];

/** Addresses that are public by design. Everything else is treated as personal. */
const PUBLIC_EMAIL = /^(?:git@github\.com|[^@]*noreply@[^@]+|[^@]+@(?:[^@]+\.)?example\.(?:com|org))$/i;

const SECRET_RULES = [
  [/-----BEGIN(?: [A-Z]+)* PRIVATE KEY-----/, "private key"],
  [/\b(?:gh[pousr]_|github_pat_|xox[abprs]-|AKIA)[A-Za-z0-9_-]{12,}/, "access token"],
];
const REFERENCE_RULES = [
  [/(?<![\w.])\/(?:home|Users)\/[\w.-]+/, "local machine path"],
  [/\b[A-Za-z]:\\+Users\\+[\w.-]+/i, "local machine path"],
  [/(?<![\w/.-])(?:\.\/)?(?:backlog|planning|\.claude)\//, "reference to a private folder"],
  [/\b(?:AGENTS|CLAUDE|PLAN|SPIKE)\.md\b/, "reference to a private document"],
  [/\bTASK-\d+/i, "reference to a private task"],
];

/** npm copies package authors' funding links and addresses into the lock file. */
const EMAIL_RULE_EXEMPT = new Set(["package-lock.json"]);

/** Files that have to name the private folders in order to exclude them. */
const REFERENCE_RULES_EXEMPT = new Set([".gitignore", ".vscodeignore", "tools/check-public.mjs"]);

function git(...args) {
  return execFileSync("git", args, { maxBuffer: 1024 * 1024 * 1024 });
}

function pathProblem(path, mode) {
  const parts = path.toLowerCase().split("/");
  const name = parts.at(-1);
  if (parts.some((part) => PRIVATE_DIRECTORIES.has(part))) return "private folder";
  if (PRIVATE_FILES.has(name) || /^\.env(?:\.|$)/.test(name)) return "private file";
  if (PRIVATE_SUFFIXES.some((suffix) => name.endsWith(suffix))) return "private or generated file";
  if (mode === "120000") return "symbolic link";
  return undefined;
}

function textProblems(text, { references = true, emails = true } = {}) {
  const problems = [];
  const report = (index, reason, match) => {
    const line = text.slice(0, index).split("\n").length;
    problems.push(`line ${line}: ${reason} (${match.slice(0, 80)})`);
  };
  for (const [pattern, reason] of [...SECRET_RULES, ...(references ? REFERENCE_RULES : [])]) {
    const match = pattern.exec(text);
    if (match) report(match.index, reason, match[0]);
  }
  for (const match of emails ? text.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}\b/g) : []) {
    if (!PUBLIC_EMAIL.test(match[0])) {
      report(match.index, "email address", match[0]);
      break;
    }
  }
  return problems;
}

function fileProblems(path, mode, readContent) {
  const problem = pathProblem(path, mode);
  if (problem) return [problem];
  if (mode === "160000") return [];
  const content = readContent();
  if (content.includes(0)) return [];
  return textProblems(content.toString("utf8"), {
    references: !REFERENCE_RULES_EXEMPT.has(path),
    emails: !EMAIL_RULE_EXEMPT.has(path),
  });
}

function checkTrackedFiles() {
  const issues = [];
  for (const entry of git("ls-files", "-s", "-z").toString("utf8").split("\0").filter(Boolean)) {
    const [info, path] = entry.split("\t");
    const [mode, blob] = info.split(" ");
    for (const problem of fileProblems(path, mode, () => git("cat-file", "blob", blob))) {
      issues.push(`${path}: ${problem}`);
    }
  }
  return issues;
}

/** Git gives a pre-push hook one line per ref: `<local ref> <local sha> <remote ref> <remote sha>`. */
function checkPush(remote) {
  const heads = readFileSync(0, "utf8")
    .split("\n")
    .map((line) => line.split(" ")[1])
    .filter((sha) => sha && !/^0+$/.test(sha));
  if (heads.length === 0) return [];

  const issues = [];
  const seen = new Set();
  const commits = git("rev-list", ...heads, "--not", `--remotes=${remote}`).toString("utf8").split("\n").filter(Boolean);
  for (const commit of commits) {
    const label = commit.slice(0, 8);
    for (const problem of textProblems(git("log", "-1", "--format=%B", commit).toString("utf8"))) {
      issues.push(`${label} commit message: ${problem}`);
    }
    // -m lists a merge against each parent, so changes made in the merge itself are read too.
    const fields = git("diff-tree", "--root", "--no-commit-id", "-r", "-m", "-z", commit).toString("utf8").split("\0");
    for (let index = 0; index + 1 < fields.length; index += 2) {
      const [, mode, , blob, status] = fields[index].split(" ");
      const path = fields[index + 1];
      if (status === "D" || seen.has(`${blob} ${path}`)) continue;
      seen.add(`${blob} ${path}`);
      for (const problem of fileProblems(path, mode, () => git("cat-file", "blob", blob))) {
        issues.push(`${label} ${path}: ${problem}`);
      }
    }
  }
  return issues;
}

function checkPackageList() {
  const listed = readFileSync(0, "utf8").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return [
    ...listed.filter((path) => !PACKAGE_FILES.includes(path)).map((path) => `${path}: must not be in the package`),
    ...PACKAGE_FILES.filter((path) => !listed.includes(path)).map((path) => `${path}: missing from the package`),
  ];
}

const [mode, remote] = process.argv.slice(2);
let issues;
if (mode === undefined) issues = checkTrackedFiles();
else if (mode === "--pre-push" && remote) issues = checkPush(remote);
else if (mode === "--package-list") issues = checkPackageList();
else {
  console.error("Usage: check-public.mjs [--pre-push <remote> | --package-list]");
  process.exit(2);
}

if (issues.length > 0) {
  console.error(`Public check failed with ${issues.length} problem(s):`);
  for (const issue of issues) console.error(`- ${issue}`);
  process.exit(1);
}
console.log("Public check passed.");
