/**
 * Legacy Code & Behavior-Preserving Refactor Guard
 * Verifies that `refactor` commits do not modify existing tests, do not break public module exports,
 * and preserve all passing test results across isolated base vs target workspace copies.
 * Also scaffolds and discovers characterization tests (`// @characterization <file>`).
 *
 * @copyright 2026 Muath R Abu Ouda <muathrabuouda@hotmail.com>
 * @license MIT
 */

import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, join, resolve } from "node:path";
import { isTestFilePath } from "./agent-control.mjs";
import { recordGovernanceWrite } from "./gateway.mjs";
import { parseTestRunnerOutput } from "./traceability.mjs";

const EXCLUDED_DIRS = new Set([".git", ".governance", "node_modules", "vendor", "dist", "build", "coverage"]);

/**
 * Extracts public exported symbol names from JS/TS module source code.
 *
 * @param {string} content
 * @returns {Set<string>}
 */
export function extractPublicExports(content) {
  const exports = new Set();
  if (!content) return exports;

  // Strip block and line comments
  const clean = content.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\r\n]*/g, "");

  // export function foo / export async function foo / export class Bar / export const/let/var baz
  for (const m of clean.matchAll(
    /\bexport\s+(?:async\s+)?(?:function|class|const|let|var|type|interface|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g,
  )) {
    exports.add(m[1]);
  }

  // export default
  if (/\bexport\s+default\b/.test(clean)) {
    exports.add("default");
  }

  // export { a, b as c }
  for (const m of clean.matchAll(/\bexport\s*\{([^}]+)\}/g)) {
    const items = m[1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const item of items) {
      const asMatch = item.match(/^([A-Za-z_$][A-Za-z0-9_$]*)\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*)$/);
      exports.add(asMatch ? asMatch[2] : item.split(/\s+/)[0]);
    }
  }

  // CommonJS: module.exports = { a, b } or exports.foo =
  const cjsObj = clean.match(/\bmodule\.exports\s*=\s*\{([^}]+)\}/);
  if (cjsObj) {
    for (const part of cjsObj[1].split(",")) {
      const key = part.split(":")[0].trim();
      if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)) exports.add(key);
    }
  }
  for (const m of clean.matchAll(/\bexports\.([A-Za-z_$][A-Za-z0-9_$]*)\s*=/g)) {
    exports.add(m[1]);
  }

  return exports;
}

/**
 * Resolves the test command to execute inside isolated base/target copies.
 *
 * @param {string} dir
 * @returns {{ cmd: string, args: string[] }|null}
 */
function resolveTestCommand(dir) {
  const pkgPath = resolve(dir, "package.json");
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
      if (pkg.scripts && typeof pkg.scripts.test === "string" && pkg.scripts.test.trim()) {
        return { cmd: "npm", args: ["test"] };
      }
    } catch {
      // Fallback
    }
    return { cmd: process.execPath, args: ["--test"] };
  }
  if (existsSync(resolve(dir, "pytest.ini")) || existsSync(resolve(dir, "pyproject.toml"))) {
    return { cmd: "pytest", args: [] };
  }
  return null;
}

/**
 * Links node_modules / vendor into an isolated temp directory when present in projectRoot.
 *
 * @param {string} projectRoot
 * @param {string} tempDir
 */
function linkDependencies(projectRoot, tempDir) {
  for (const depDir of ["node_modules", "vendor"]) {
    const srcDep = resolve(projectRoot, depDir);
    const destDep = resolve(tempDir, depDir);
    if (existsSync(srcDep) && !existsSync(destDep)) {
      try {
        symlinkSync(srcDep, destDep, process.platform === "win32" ? "junction" : "dir");
      } catch {
        // Non-fatal
      }
    }
  }
}

/**
 * Checks out a Git ref into a fresh temporary directory via `git archive` / `git show` fallback.
 *
 * @param {string} projectRoot
 * @param {string} ref
 * @returns {string}
 */
function materializeRefWorkspace(projectRoot, ref) {
  const tempDir = mkdtempSync(join(tmpdir(), "gov-refactor-ref-"));
  const filesOut = execFileSync("git", ["ls-tree", "-r", "--name-only", ref], {
    cwd: projectRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  const relFiles = filesOut
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const rel of relFiles) {
    const topSeg = rel.split("/")[0];
    if (EXCLUDED_DIRS.has(topSeg)) continue;
    try {
      const buf = execFileSync("git", ["show", `${ref}:${rel}`], {
        cwd: projectRoot,
        stdio: ["ignore", "pipe", "ignore"],
      });
      const dest = resolve(tempDir, rel);
      mkdirSync(resolve(dest, ".."), { recursive: true });
      writeFileSync(dest, buf);
    } catch {
      // Skip submodules or unreadable entries
    }
  }

  linkDependencies(projectRoot, tempDir);
  return tempDir;
}

/**
 * Copies the current working tree into an isolated temp directory.
 *
 * @param {string} projectRoot
 * @returns {string}
 */
function materializeWorkingTree(projectRoot) {
  const tempDir = mkdtempSync(join(tmpdir(), "gov-refactor-wt-"));
  cpSync(projectRoot, tempDir, {
    recursive: true,
    filter: (src) => {
      if (resolve(src) === resolve(projectRoot)) return true;
      return !EXCLUDED_DIRS.has(basename(src));
    },
  });
  linkDependencies(projectRoot, tempDir);
  return tempDir;
}

/**
 * Executes the test suite in an isolated directory and parses individual test outcomes.
 *
 * @param {string} dir
 * @param {number} [timeoutMs=30000]
 * @returns {{ ran: boolean, passed: boolean, tests: Array<{ name: string, status: string }>, rawOutput: string }}
 */
function runIsolatedTests(dir, timeoutMs = 30000) {
  const testCmd = resolveTestCommand(dir);
  if (!testCmd) {
    return { ran: false, passed: true, tests: [], rawOutput: "" };
  }
  const childEnv = { ...process.env };
  delete childEnv.NODE_TEST_CONTEXT;

  const res = spawnSync(testCmd.cmd, testCmd.args, {
    cwd: dir,
    env: childEnv,
    encoding: "utf8",
    shell: process.platform === "win32" && testCmd.cmd === "npm",
    timeout: timeoutMs,
    stdio: ["ignore", "pipe", "pipe"],
  });

  const combined = `${res.stdout || ""}\n${res.stderr || ""}`;
  return {
    ran: true,
    passed: res.status === 0,
    tests: parseTestRunnerOutput(combined),
    rawOutput: combined,
  };
}

/**
 * Verifies that a refactor preserves behavior, leaves existing tests untouched,
 * and preserves public exports of modified modules.
 *
 * @param {string} [projectRoot]
 * @param {{ baseRef?: string }} [options]
 * @returns {{ passed: boolean, baseRef: string, targetMode: string, violations: string[], changedFiles: string[] }}
 */
export function runRefactorCheck(projectRoot = process.cwd(), options = {}) {
  const violations = [];

  // Determine whether working tree has uncommitted changes
  let hasWorkingTreeChanges = false;
  try {
    const porcelain = execFileSync("git", ["status", "--porcelain"], {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    hasWorkingTreeChanges =
      porcelain
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !l.includes(".governance/evidence/")).length > 0;
  } catch (err) {
    return {
      passed: false,
      baseRef: options.baseRef || "HEAD",
      targetMode: "unknown",
      violations: [`[Fail-Closed] Unable to inspect git repository: ${err.message}`],
      changedFiles: [],
    };
  }

  let baseRef = typeof options.baseRef === "string" && options.baseRef.trim() ? options.baseRef.trim() : null;
  let targetMode = "working-tree";

  if (baseRef) {
    targetMode = hasWorkingTreeChanges ? "working-tree" : "HEAD";
  } else if (hasWorkingTreeChanges) {
    baseRef = "HEAD";
    targetMode = "working-tree";
  } else {
    baseRef = "HEAD~1";
    targetMode = "HEAD";
  }

  // Compute changed files between baseRef and target
  let diffOutput = "";
  try {
    const diffArgs =
      targetMode === "working-tree"
        ? ["diff", "--name-status", "--find-renames", baseRef]
        : ["diff", "--name-status", "--find-renames", `${baseRef}...HEAD`];
    diffOutput = execFileSync("git", diffArgs, {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch (err) {
    return {
      passed: false,
      baseRef,
      targetMode,
      violations: [`[Fail-Closed] Unable to diff against base ref "${baseRef}": ${err.message}`],
      changedFiles: [],
    };
  }

  const changedEntries = [];
  for (const rawLine of diffOutput.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split("\t");
    if (parts.length < 2) continue;
    const kind = parts[0][0];
    if ((kind === "R" || kind === "C") && parts.length >= 3) {
      if (kind === "R") changedEntries.push({ status: "D", filePath: parts[1] });
      changedEntries.push({ status: "A", filePath: parts[2] });
    } else {
      changedEntries.push({ status: kind, filePath: parts[1] });
    }
  }

  const changedFiles = changedEntries
    .map((e) => e.filePath.replace(/\\/g, "/"))
    .filter((f) => !f.startsWith(".governance/evidence/"));

  // 1. Existing tests must not be modified or deleted in a refactor
  for (const entry of changedEntries) {
    const norm = entry.filePath.replace(/\\/g, "/");
    if ((entry.status === "M" || entry.status === "D") && isTestFilePath(norm)) {
      violations.push(
        `[TEST MODIFIED] Existing test file "${norm}" was ${entry.status === "D" ? "deleted" : "modified"} during a refactor. Refactors must keep existing tests untouched.`,
      );
    }
  }

  // 2. Public exports parity on modified source modules
  for (const entry of changedEntries) {
    const norm = entry.filePath.replace(/\\/g, "/");
    if (entry.status !== "M" || isTestFilePath(norm)) continue;
    if (!/\.(?:js|mjs|cjs|ts)$/i.test(norm)) continue;

    try {
      const baseSrc = execFileSync("git", ["show", `${baseRef}:${norm}`], {
        cwd: projectRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
      const targetSrc =
        targetMode === "working-tree"
          ? readFileSync(resolve(projectRoot, norm), "utf8")
          : execFileSync("git", ["show", `HEAD:${norm}`], {
              cwd: projectRoot,
              encoding: "utf8",
              stdio: ["ignore", "pipe", "ignore"],
            });

      const baseExports = extractPublicExports(baseSrc);
      const targetExports = extractPublicExports(targetSrc);
      const removed = [...baseExports].filter((sym) => !targetExports.has(sym));
      if (removed.length > 0) {
        violations.push(
          `[PUBLIC API CHANGED] Module "${norm}" removed or renamed public export(s): ${removed.join(", ")}.`,
        );
      }
    } catch {
      // Skip if unreadable
    }
  }

  // 3. Before vs After test suite execution in isolated temp copies
  let baseDir = null;
  let targetDir = null;
  try {
    baseDir = materializeRefWorkspace(projectRoot, baseRef);
    targetDir =
      targetMode === "working-tree"
        ? materializeWorkingTree(projectRoot)
        : materializeRefWorkspace(projectRoot, "HEAD");

    const baseRun = runIsolatedTests(baseDir);
    const targetRun = runIsolatedTests(targetDir);

    if (baseRun.ran && targetRun.ran) {
      if (baseRun.passed && !targetRun.passed) {
        violations.push(`[BEHAVIOR CHANGED] Test suite passed on "${baseRef}" but FAILED after refactor.`);
      }

      const targetMap = new Map(targetRun.tests.map((t) => [t.name, t.status]));
      for (const baseTest of baseRun.tests) {
        if (baseTest.status !== "passed") continue;
        const afterStatus = targetMap.get(baseTest.name);
        if (afterStatus === "failed") {
          violations.push(`[BEHAVIOR CHANGED] Previously passing test failed: "${baseTest.name}".`);
        } else if (afterStatus === undefined && targetRun.tests.length > 0) {
          violations.push(`[BEHAVIOR CHANGED] Previously passing test disappeared: "${baseTest.name}".`);
        }
      }
    }
  } finally {
    if (baseDir) rmSync(baseDir, { recursive: true, force: true });
    if (targetDir) rmSync(targetDir, { recursive: true, force: true });
  }

  return {
    passed: violations.length === 0,
    baseRef,
    targetMode,
    violations,
    changedFiles,
  };
}

/**
 * Formats refactor:check output for terminal display.
 *
 * @param {object} result
 * @returns {string}
 */
export function formatRefactorCheckTerminal(result) {
  const lines = [
    `\n================================================================`,
    `   GOVERNANCE REFACTOR BEHAVIOR GUARD`,
    `================================================================`,
    `Base Ref:      ${result.baseRef}`,
    `Target:        ${result.targetMode}`,
    `Changed Files: ${result.changedFiles.length}`,
  ];

  if (result.passed) {
    lines.push(`\n[PASS] Refactor check passed: behavior, existing tests, and public exports preserved.`);
  } else {
    lines.push(`\n[FAIL] Refactor check failed (${result.violations.length} violation(s)):`);
    for (const v of result.violations) {
      lines.push(`  - ${v}`);
    }
  }
  lines.push(`================================================================\n`);
  return lines.join("\n");
}

/**
 * Scaffolds a characterization test file tagged with `// @characterization <targetFile>`
 * to pin legacy module behavior before refactoring.
 *
 * @param {string} targetFile - Repo-relative path to legacy module
 * @param {string} [projectRoot]
 * @returns {{ created: boolean, testPath?: string, error?: string }}
 */
export function scaffoldCharacterizationTest(targetFile, projectRoot = process.cwd()) {
  const normTarget = String(targetFile || "")
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .trim();
  if (!normTarget) {
    return { created: false, error: "Target file path is required." };
  }

  const absTarget = resolve(projectRoot, normTarget);
  if (!existsSync(absTarget)) {
    return { created: false, error: `Target file "${normTarget}" does not exist.` };
  }

  const ext = extname(normTarget) || ".js";
  const baseName = basename(normTarget, ext)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const testExt = ext === ".ts" ? ".ts" : ext === ".mjs" ? ".mjs" : ".js";
  const relTestPath = `tests/characterization/${baseName}.characterization.test${testExt}`;
  const absTestPath = resolve(projectRoot, relTestPath);

  if (existsSync(absTestPath)) {
    return { created: false, error: `Characterization test already exists at "${relTestPath}".` };
  }

  const srcContent = readFileSync(absTarget, "utf8");
  const exports = [...extractPublicExports(srcContent)].filter((e) => e !== "default");
  const importPath = `../../${normTarget}`;
  const importLine =
    exports.length > 0
      ? `import { ${exports.join(", ")} } from "${importPath}";`
      : `import * as legacyModule from "${importPath}";`;

  const testContent = `// @characterization ${normTarget}
import test from "node:test";
import assert from "node:assert/strict";
${importLine}

test("characterizes current behavior of ${normTarget}", () => {
  // Record observed outputs for representative inputs before refactoring
  ${exports.length > 0 ? `assert.equal(typeof ${exports[0]}, "function");` : `assert.ok(legacyModule);`}
});
`;

  mkdirSync(resolve(absTestPath, ".."), { recursive: true });
  writeFileSync(absTestPath, testContent, "utf8");
  recordGovernanceWrite(absTestPath, "new:characterization", projectRoot);

  return { created: true, testPath: relTestPath };
}

/**
 * Scans workspace test files for `// @characterization <file>` annotations.
 *
 * @param {string} [projectRoot]
 * @returns {Record<string, string[]>} Map of legacy source file -> characterization test paths
 */
export function scanCharacterizationTests(projectRoot = process.cwd()) {
  const map = {};
  const absRoot = resolve(projectRoot);

  function walk(dir) {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!EXCLUDED_DIRS.has(entry.name)) walk(join(dir, entry.name));
      } else if (entry.isFile() && /\.(?:js|mjs|cjs|ts|php|py)$/i.test(entry.name)) {
        const full = join(dir, entry.name);
        try {
          const content = readFileSync(full, "utf8");
          if (!content.includes("@characterization")) continue;
          const relTest = full
            .replace(absRoot, "")
            .replace(/^[\\/]/, "")
            .replace(/\\/g, "/");
          for (const m of content.matchAll(/@characterization\s+([^\s*]+)/gi)) {
            const target = m[1].replace(/\\/g, "/").replace(/^\.\//, "");
            if (!map[target]) map[target] = [];
            if (!map[target].includes(relTest)) map[target].push(relTest);
          }
        } catch {
          // Skip unreadable files
        }
      }
    }
  }

  walk(absRoot);
  return map;
}
