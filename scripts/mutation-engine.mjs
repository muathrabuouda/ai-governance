/**
 * User-Project Mutation Testing Engine
 * Executes deterministic code mutants in an isolated temporary workspace copy
 * (never mutating the real working tree) to verify that tests genuinely assert behavior.
 *
 * @copyright 2026 Muath R Abu Ouda <muathrabuouda@hotmail.com>
 * @license MIT
 */

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { buildTraceabilityMatrix, scanFiles } from "./traceability.mjs";
import { getEvidenceDir } from "./verdict-engine.mjs";

const EXCLUDED_COPY_DIRS = new Set([
  ".git",
  ".governance",
  "node_modules",
  "vendor",
  "dist",
  "build",
  "coverage",
]);

/**
 * Generates deterministic mutants for a single source file.
 * Covers boundary/comparison flips, numeric constant changes (e.g. 24 -> 12),
 * boolean/logical negations, and return value removals.
 *
 * @param {string} relPath - Repo-relative source path
 * @param {string} content - Original file content
 * @param {number} [maxMutants=20] - Maximum mutants per file
 * @returns {Array<{ file: string, line: number, description: string, before: string, after: string, mutatedContent: string }>}
 */
export function generateMutantsForFile(relPath, content, maxMutants = 20) {
  const lines = content.split(/\r?\n/);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const mutants = [];
  const seenKeys = new Set();

  const pushMutant = (lineIdx, description, beforeText, afterText, mutatedLine) => {
    if (mutants.length >= maxMutants) return;
    if (mutatedLine === lines[lineIdx]) return;
    const key = `${lineIdx}:${beforeText}->${afterText}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);

    const copy = lines.slice();
    copy[lineIdx] = mutatedLine;
    mutants.push({
      file: relPath,
      line: lineIdx + 1,
      description,
      before: beforeText,
      after: afterText,
      mutatedContent: copy.join(eol),
    });
  };

  for (let i = 0; i < lines.length && mutants.length < maxMutants; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // Skip blank lines, comments, and pure import/export lines
    if (
      !trimmed ||
      trimmed.startsWith("//") ||
      trimmed.startsWith("/*") ||
      trimmed.startsWith("*") ||
      trimmed.startsWith("#") ||
      /^(?:import|export\s+\*)\b/.test(trimmed)
    ) {
      continue;
    }

    // 1. Numeric constant mutation (e.g. 24 -> 12, 10 -> 5, 1 -> 2, 0 -> 1)
    // Match standalone integer literals not part of scientific notation or identifiers
    const numMatches = [...line.matchAll(/(?<![A-Za-z0-9_$.])(\d+)(?![A-Za-z0-9_$.eE])/g)];
    for (const m of numMatches) {
      if (mutants.length >= maxMutants) break;
      const raw = m[1];
      const val = Number(raw);
      if (!Number.isSafeInteger(val)) continue;
      // Skip numbers inside single/double/backtick quotes on this line
      const prefix = line.slice(0, m.index);
      const quoteParity =
        ((prefix.match(/'/g) || []).length % 2) +
        ((prefix.match(/"/g) || []).length % 2) +
        ((prefix.match(/`/g) || []).length % 2);
      if (quoteParity > 0) continue;

      const mutatedVal = val > 1 ? Math.floor(val / 2) : val === 1 ? 2 : 1;
      const mutatedLine = line.slice(0, m.index) + String(mutatedVal) + line.slice(m.index + raw.length);
      pushMutant(i, `numeric constant ${val} -> ${mutatedVal}`, String(val), String(mutatedVal), mutatedLine);
    }

    // 2. Comparison / boundary flips
    const comparisonPairs = [
      ["<=", "<", "boundary <= -> <"],
      [">=", ">", "boundary >= -> >"],
      ["===", "!==", "equality === -> !=="],
      ["!==", "===", "inequality !== -> ==="],
    ];
    let matchedComparison = false;
    for (const [fromOp, toOp, label] of comparisonPairs) {
      const idx = line.indexOf(fromOp);
      if (idx !== -1) {
        matchedComparison = true;
        const mutatedLine = line.slice(0, idx) + toOp + line.slice(idx + fromOp.length);
        pushMutant(i, label, fromOp, toOp, mutatedLine);
        break;
      }
    }
    if (!matchedComparison) {
      const ltMatch = line.match(/(?<![<=!-])<(?![=<])/);
      if (ltMatch && ltMatch.index !== undefined) {
        const mutatedLine = line.slice(0, ltMatch.index) + "<=" + line.slice(ltMatch.index + 1);
        pushMutant(i, "boundary < -> <=", "<", "<=", mutatedLine);
      }
      const gtMatch = line.match(/(?<![>=!-])>(?![=>])/);
      if (gtMatch && gtMatch.index !== undefined) {
        const mutatedLine = line.slice(0, gtMatch.index) + ">=" + line.slice(gtMatch.index + 1);
        pushMutant(i, "boundary > -> >=", ">", ">=", mutatedLine);
      }
    }

    // 3. Logical operator and boolean flips
    if (line.includes("&&")) {
      pushMutant(i, "logical && -> ||", "&&", "||", line.replace("&&", "||"));
    } else if (line.includes("||")) {
      pushMutant(i, "logical || -> &&", "||", "&&", line.replace("||", "&&"));
    }

    if (/\btrue\b/.test(line)) {
      pushMutant(i, "boolean true -> false", "true", "false", line.replace(/\btrue\b/, "false"));
    } else if (/\bfalse\b/.test(line)) {
      pushMutant(i, "boolean false -> true", "false", "true", line.replace(/\bfalse\b/, "true"));
    }

    // 4. Conditional negation: `if (cond)` -> `if (!(cond))`
    const ifMatch = line.match(/^(\s*if\s*\()(.+)(\)\s*(?:\{|return\b).*)$/);
    if (ifMatch) {
      pushMutant(
        i,
        "negate if condition",
        `if (${ifMatch[2].trim()})`,
        `if (!(${ifMatch[2].trim()}))`,
        `${ifMatch[1]}!(${ifMatch[2]})${ifMatch[3]}`,
      );
    }

    // 5. Return value removal: `return <expr>;` -> `return undefined;`
    const retMatch = line.match(/^(\s*return\s+)(.+?)(;?\s*)$/);
    if (retMatch && !/^(?:undefined|null|void\s+0)$/.test(retMatch[2].trim())) {
      pushMutant(
        i,
        "drop return value",
        `return ${retMatch[2].trim()}`,
        "return undefined",
        `${retMatch[1]}undefined${retMatch[3]}`,
      );
    }
  }

  return mutants;
}

/**
 * Resolves the test command to execute inside the isolated mutation workspace.
 *
 * @param {string} projectRoot
 * @returns {{ cmd: string, args: string[] }|null}
 */
function resolveTestCommand(projectRoot) {
  const pkgPath = resolve(projectRoot, "package.json");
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
  if (existsSync(resolve(projectRoot, "pytest.ini")) || existsSync(resolve(projectRoot, "pyproject.toml"))) {
    return { cmd: "pytest", args: [] };
  }
  return null;
}

/**
 * Copies the project workspace into an isolated temporary directory for safe mutation execution.
 * Symlinks/junctions heavy dependency folders (node_modules, vendor) to keep setup fast.
 *
 * @param {string} projectRoot
 * @returns {string} Path to temporary workspace copy
 */
function createIsolatedWorkspace(projectRoot) {
  const tempDir = mkdtempSync(join(tmpdir(), "gov-mutate-"));
  cpSync(projectRoot, tempDir, {
    recursive: true,
    filter: (src) => {
      if (resolve(src) === resolve(projectRoot)) return true;
      const name = basename(src);
      return !EXCLUDED_COPY_DIRS.has(name);
    },
  });

  for (const depDir of ["node_modules", "vendor"]) {
    const srcDep = resolve(projectRoot, depDir);
    const destDep = resolve(tempDir, depDir);
    if (existsSync(srcDep) && !existsSync(destDep)) {
      try {
        symlinkSync(srcDep, destDep, process.platform === "win32" ? "junction" : "dir");
      } catch {
        // Fallback: tests without external deps still work
      }
    }
  }

  return tempDir;
}

/**
 * Runs the test suite once inside the isolated workspace with a strict timeout.
 *
 * @param {string} cwd
 * @param {{ cmd: string, args: string[] }} testCmd
 * @param {number} [timeoutMs=15000]
 * @returns {{ passed: boolean, timedOut: boolean }}
 */
function runTestOnce(cwd, testCmd, timeoutMs = 15000) {
  const childEnv = { ...process.env };
  delete childEnv.NODE_TEST_CONTEXT;
  const res = spawnSync(testCmd.cmd, testCmd.args, {
    cwd,
    env: childEnv,
    encoding: "utf8",
    shell: process.platform === "win32" && testCmd.cmd === "npm",
    timeout: timeoutMs,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const timedOut = Boolean(res.error && res.error.code === "ETIMEDOUT");
  return {
    passed: !timedOut && res.status === 0,
    timedOut,
  };
}

/**
 * Loads the latest mutation report from `.governance/evidence/mutation.json` if present.
 *
 * @param {string} [projectRoot]
 * @returns {object|null}
 */
export function loadLatestMutationReport(projectRoot = process.cwd()) {
  const reportPath = resolve(getEvidenceDir(projectRoot), "mutation.json");
  if (!existsSync(reportPath)) return null;
  try {
    return JSON.parse(readFileSync(reportPath, "utf8"));
  } catch {
    return null;
  }
}

/**
 * Runs mutation testing against story code artifacts in an isolated temporary workspace
 * and persists the structured report to `.governance/evidence/mutation.json`.
 *
 * @param {string} [projectRoot]
 * @param {{ story?: string, maxMutantsPerFile?: number, timeoutMs?: number }} [options]
 * @returns {object}
 */
export function runMutationTesting(projectRoot = process.cwd(), options = {}) {
  const storyFilter = options.story ? String(options.story) : null;
  const maxMutantsPerFile = Number(options.maxMutantsPerFile) > 0 ? Number(options.maxMutantsPerFile) : 20;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 15000;

  const testCmd = resolveTestCommand(projectRoot);
  if (!testCmd) {
    return {
      ok: false,
      error: "No supported test runner detected in project workspace.",
      total: 0,
      killed: 0,
      survived: 0,
      score: 0,
      stories: {},
      survivors: [],
    };
  }

  const matrix = buildTraceabilityMatrix(projectRoot);
  const storyTargets = {};

  if (storyFilter) {
    const entry = matrix[storyFilter];
    if (!entry) {
      return {
        ok: false,
        error: `Story ${storyFilter} not found in traceability matrix.`,
        total: 0,
        killed: 0,
        survived: 0,
        score: 0,
        stories: {},
        survivors: [],
      };
    }
    storyTargets[storyFilter] = entry.implementations || [];
  } else {
    for (const [sNum, entry] of Object.entries(matrix)) {
      if (entry.isDeprecated) continue;
      if (Array.isArray(entry.implementations) && entry.implementations.length > 0) {
        storyTargets[sNum] = entry.implementations;
      }
    }
    // Fallback if no @story tags exist yet: scan src/ files
    if (Object.keys(storyTargets).length === 0) {
      const srcDir = resolve(projectRoot, "src");
      if (existsSync(srcDir)) {
        const srcFiles = scanFiles(srcDir, [".js", ".mjs", ".cjs", ".ts"])
          .map((p) =>
            p
              .replace(resolve(projectRoot), "")
              .replace(/^[\\/]/, "")
              .replace(/\\/g, "/"),
          )
          .filter((rel) => !rel.includes(".test.") && !rel.includes(".spec."));
        if (srcFiles.length > 0) {
          storyTargets["untagged"] = srcFiles;
        }
      }
    }
  }

  const allTargetFiles = [...new Set(Object.values(storyTargets).flat())];
  if (allTargetFiles.length === 0) {
    return {
      ok: false,
      error: storyFilter
        ? `No implementation files linked to Story ${storyFilter}. Tag source files with "@story ${storyFilter}".`
        : "No implementation files detected for mutation testing.",
      total: 0,
      killed: 0,
      survived: 0,
      score: 0,
      stories: {},
      survivors: [],
    };
  }

  const isolatedDir = createIsolatedWorkspace(projectRoot);
  try {
    // Baseline verification before introducing any mutant
    const baseline = runTestOnce(isolatedDir, testCmd, timeoutMs * 2);
    if (!baseline.passed) {
      return {
        ok: false,
        error: "Baseline test suite failed before mutation. Fix failing tests first.",
        total: 0,
        killed: 0,
        survived: 0,
        score: 0,
        stories: {},
        survivors: [],
      };
    }

    const fileResults = {};
    for (const relFile of allTargetFiles) {
      const normRel = relFile.replace(/\\/g, "/");
      const targetAbs = resolve(isolatedDir, normRel);
      if (!existsSync(targetAbs)) continue;

      const originalContent = readFileSync(targetAbs, "utf8");
      const mutants = generateMutantsForFile(normRel, originalContent, maxMutantsPerFile);
      const outcomes = [];

      for (const m of mutants) {
        try {
          writeFileSync(targetAbs, m.mutatedContent, "utf8");
          const run = runTestOnce(isolatedDir, testCmd, timeoutMs);
          const status = run.passed ? "SURVIVED" : "KILLED";
          outcomes.push({
            file: m.file,
            line: m.line,
            description: m.description,
            before: m.before,
            after: m.after,
            status,
            timedOut: run.timedOut,
          });
        } finally {
          writeFileSync(targetAbs, originalContent, "utf8");
        }
      }

      fileResults[normRel] = outcomes;
    }

    // Aggregate per story and overall
    const stories = {};
    const allOutcomes = [];
    const seenOverall = new Set();

    for (const [sNum, files] of Object.entries(storyTargets)) {
      const storyOutcomes = [];
      for (const f of files) {
        const normRel = f.replace(/\\/g, "/");
        for (const o of fileResults[normRel] || []) {
          storyOutcomes.push(o);
          const key = `${o.file}:${o.line}:${o.before}->${o.after}`;
          if (!seenOverall.has(key)) {
            seenOverall.add(key);
            allOutcomes.push(o);
          }
        }
      }
      const killed = storyOutcomes.filter((o) => o.status === "KILLED").length;
      const total = storyOutcomes.length;
      const survived = total - killed;
      stories[sNum] = {
        total,
        killed,
        survived,
        score: total > 0 ? Math.round((killed / total) * 100) : 100,
        survivors: storyOutcomes.filter((o) => o.status === "SURVIVED"),
      };
    }

    // When running a targeted story filter (e.g. `governance mutate 2`), preserve previously
    // recorded mutation scores for other stories in `.governance/evidence/mutation.json`.
    let mergedStories = stories;
    if (storyFilter) {
      const priorReport = loadLatestMutationReport(projectRoot);
      if (priorReport && priorReport.stories && typeof priorReport.stories === "object") {
        mergedStories = { ...priorReport.stories, ...stories };
      }
    }

    let total = 0;
    let killed = 0;
    let survived = 0;
    const survivors = [];
    const seenMergedSurvivors = new Set();

    if (storyFilter && Object.keys(mergedStories).length > Object.keys(stories).length) {
      for (const sData of Object.values(mergedStories)) {
        total += Number(sData.total) || 0;
        killed += Number(sData.killed) || 0;
        survived += Number(sData.survived) || 0;
        for (const surv of sData.survivors || []) {
          const key = `${surv.file}:${surv.line}:${surv.before}->${surv.after}`;
          if (!seenMergedSurvivors.has(key)) {
            seenMergedSurvivors.add(key);
            survivors.push(surv);
          }
        }
      }
    } else {
      total = allOutcomes.length;
      killed = allOutcomes.filter((o) => o.status === "KILLED").length;
      survived = total - killed;
      survivors.push(...allOutcomes.filter((o) => o.status === "SURVIVED"));
    }

    const score = total > 0 ? Math.round((killed / total) * 100) : 100;

    const report = {
      ok: true,
      version: "1.0.0",
      timestamp: new Date().toISOString(),
      storyFilter,
      total,
      killed,
      survived,
      score,
      stories: mergedStories,
      survivors,
    };

    const evidenceDir = getEvidenceDir(projectRoot);
    writeFileSync(resolve(evidenceDir, "mutation.json"), JSON.stringify(report, null, 2), "utf8");

    return report;
  } finally {
    rmSync(isolatedDir, { recursive: true, force: true });
  }
}

/**
 * Formats a mutation testing report for terminal output.
 *
 * @param {object} report
 * @returns {string}
 */
export function formatMutationTerminal(report) {
  const lines = [
    `\n================================================================`,
    `   GOVERNANCE MUTATION TESTING REPORT`,
    `================================================================`,
  ];

  if (!report.ok) {
    lines.push(`[FAIL] ${report.error}`);
    lines.push(`================================================================\n`);
    return lines.join("\n");
  }

  for (const [sNum, sData] of Object.entries(report.stories || {})) {
    const label = sNum === "untagged" ? "Project Source" : `Story ${sNum}`;
    lines.push(`\n${label}: ${sData.killed}/${sData.total} killed (${sData.score}%)`);
    if (sData.survivors.length > 0) {
      lines.push(`  Surviving mutants (${sData.survivors.length}):`);
      for (const s of sData.survivors) {
        lines.push(`    [SURVIVED] ${s.file}:${s.line} — ${s.description} (${s.before} -> ${s.after})`);
      }
    } else {
      lines.push(`  [PASS] All mutants killed.`);
    }
  }

  lines.push(`\n----------------------------------------------------------------`);
  lines.push(`Overall Mutation Score: ${report.killed}/${report.total} (${report.score}%)`);
  lines.push(`Evidence File:          .governance/evidence/mutation.json`);
  lines.push(`================================================================\n`);
  return lines.join("\n");
}
