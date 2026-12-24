/**
 * Performance NFR Budget & Isolated Benchmark Engine
 * Parses budgeted NFRs from docs/foundation/02-spec.md, executes matching benchmark files
 * (`// @nfr <id>`) in an isolated temporary copy of the workspace, computes p50/p95 timings,
 * and persists results to `.governance/evidence/bench.json`.
 *
 * @copyright 2026 Muath R Abu Ouda <muathrabuouda@hotmail.com>
 * @license MIT
 */

import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { getGovernanceDocsRelDir } from "./scaffold.mjs";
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
 * Parses Non-Functional Requirement rows with numeric time budgets from `02-spec.md`.
 * Supports rows like: `| **NFR-1** | Performance | due() for 1,000 appointments under 50 ms (p95) |`.
 *
 * @param {string} [projectRoot]
 * @returns {Array<{ id: string, number: string, attribute: string, target: string, budgetMs: number|null, percentile: "p50"|"p95" }>}
 */
export function extractNfrBudgets(projectRoot = process.cwd()) {
  const docsRel = getGovernanceDocsRelDir(projectRoot);
  const specPath = resolve(projectRoot, `${docsRel}/foundation/02-spec.md`);
  if (!existsSync(specPath)) return [];

  const content = readFileSync(specPath, "utf8");
  const lines = content.split(/\r?\n/);
  const nfrs = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line.startsWith("|")) continue;
    const cols = line
      .split("|")
      .slice(1, -1)
      .map((c) => c.trim());
    if (cols.length < 3) continue;

    const rawId = cols[0].replace(/\*\*/g, "").trim();
    const idMatch = rawId.match(/^NFR-(\d+)$/i);
    if (!idMatch) continue;

    const number = idMatch[1];
    const id = `NFR-${number}`;
    const attribute = cols[1].replace(/\*\*/g, "").trim();
    const target = cols[2].trim();

    // Skip unfilled template placeholders
    if (!target || /\{\{[^}]+\}\}/.test(target)) continue;

    // Parse numeric time budget: e.g. "under 50 ms (p95)", "< 200ms", "<= 1.5 s (p50)"
    let budgetMs = null;
    const timeMatch = target.match(
      /(?:under|below|less\s+than|within|<=?|max(?:imum)?(?:\s+of)?)\s*(\d+(?:[.,]\d+)?)\s*(ms|milliseconds?|s|sec|seconds?)\b/i,
    );
    if (timeMatch) {
      const value = parseFloat(timeMatch[1].replace(",", ""));
      const unit = timeMatch[2].toLowerCase();
      if (Number.isFinite(value) && value > 0) {
        budgetMs = unit.startsWith("ms") || unit.startsWith("milli") ? value : value * 1000;
      }
    }

    const percentile = /\bp50\b/i.test(target) ? "p50" : "p95";

    nfrs.push({
      id,
      number,
      attribute,
      target,
      budgetMs,
      percentile,
    });
  }

  return nfrs;
}

/**
 * Recursively discovers benchmark files (`*.bench.js`, `*.bench.mjs`, `*.bench.cjs`).
 *
 * @param {string} projectRoot
 * @returns {string[]} Repo-relative POSIX paths
 */
export function discoverBenchFiles(projectRoot = process.cwd()) {
  const results = [];
  const absRoot = resolve(projectRoot);

  function walk(currentDir) {
    let entries = [];
    try {
      entries = readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!EXCLUDED_COPY_DIRS.has(entry.name)) {
          walk(join(currentDir, entry.name));
        }
      } else if (entry.isFile() && /\.bench\.(?:js|mjs|cjs)$/i.test(entry.name)) {
        const full = join(currentDir, entry.name);
        const rel = full
          .replace(absRoot, "")
          .replace(/^[\\/]/, "")
          .replace(/\\/g, "/");
        results.push(rel);
      }
    }
  }

  walk(absRoot);
  return results.sort();
}

/**
 * Extracts all NFR numbers referenced via `// @nfr <num>` or `// @nfr NFR-<num>` in a file.
 *
 * @param {string} content
 * @returns {string[]}
 */
function parseNfrTags(content) {
  const ids = new Set();
  for (const m of content.matchAll(/@nfr\s+(?:NFR-)?(\d+)\b/gi)) {
    ids.add(m[1]);
  }
  return [...ids];
}

/**
 * Creates an isolated temporary copy of the project workspace for safe benchmark execution.
 *
 * @param {string} projectRoot
 * @returns {string}
 */
function createIsolatedBenchWorkspace(projectRoot) {
  const tempDir = mkdtempSync(join(tmpdir(), "gov-bench-"));
  cpSync(projectRoot, tempDir, {
    recursive: true,
    filter: (src) => {
      if (resolve(src) === resolve(projectRoot)) return true;
      return !EXCLUDED_COPY_DIRS.has(basename(src));
    },
  });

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

  return tempDir;
}

/**
 * Computes a percentile (0..100) from a sorted ascending numeric array.
 *
 * @param {number[]} sorted
 * @param {number} pct
 * @returns {number}
 */
function computePercentile(sorted, pct) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(3));
}

/**
 * Executes a single benchmark module inside an isolated child Node process.
 * Expects default export or named `bench` / `run` function (sync or async).
 *
 * @param {string} isolatedDir
 * @param {string} relBenchPath
 * @param {number} runs
 * @param {number} timeoutMs
 * @returns {{ ok: boolean, samples?: number[], p50?: number, p95?: number, min?: number, max?: number, mean?: number, error?: string }}
 */
function executeBenchFile(isolatedDir, relBenchPath, runs, timeoutMs) {
  const absBench = resolve(isolatedDir, relBenchPath);
  const benchUrl = pathToFileURL(absBench).href;
  const runnerCode = `
    import { performance } from "node:perf_hooks";
    const mod = await import(${JSON.stringify(benchUrl)});
    const fn = typeof mod.default === "function" ? mod.default : typeof mod.bench === "function" ? mod.bench : typeof mod.run === "function" ? mod.run : null;
    if (!fn) {
      console.error("Benchmark file must export a default, bench, or run function.");
      process.exit(2);
    }
    const warmup = Math.min(2, ${runs});
    for (let w = 0; w < warmup; w++) { await fn(); }
    const samples = [];
    for (let i = 0; i < ${runs}; i++) {
      const t0 = performance.now();
      await fn();
      samples.push(performance.now() - t0);
    }
    console.log("__BENCH_JSON__" + JSON.stringify({ samples }));
  `;

  const childEnv = { ...process.env };
  delete childEnv.NODE_TEST_CONTEXT;
  const res = spawnSync(process.execPath, ["--input-type=module", "-e", runnerCode], {
    cwd: isolatedDir,
    env: childEnv,
    encoding: "utf8",
    timeout: timeoutMs,
    stdio: ["ignore", "pipe", "pipe"],
  });

  if (res.error && res.error.code === "ETIMEDOUT") {
    return { ok: false, error: `Benchmark timed out after ${timeoutMs}ms` };
  }
  if (res.status !== 0) {
    return { ok: false, error: (res.stderr || res.stdout || "Benchmark execution failed").trim() };
  }

  const marker = "__BENCH_JSON__";
  const markerIdx = res.stdout.lastIndexOf(marker);
  if (markerIdx === -1) {
    return { ok: false, error: "Benchmark runner did not emit timing payload." };
  }

  try {
    const parsed = JSON.parse(res.stdout.slice(markerIdx + marker.length).trim());
    const samples = (parsed.samples || []).filter((n) => typeof n === "number" && Number.isFinite(n));
    if (samples.length === 0) {
      return { ok: false, error: "Benchmark produced zero timing samples." };
    }
    const sorted = [...samples].sort((a, b) => a - b);
    const sum = samples.reduce((acc, v) => acc + v, 0);
    return {
      ok: true,
      samples,
      p50: computePercentile(sorted, 50),
      p95: computePercentile(sorted, 95),
      min: Number(sorted[0].toFixed(3)),
      max: Number(sorted[sorted.length - 1].toFixed(3)),
      mean: Number((sum / samples.length).toFixed(3)),
    };
  } catch (err) {
    return { ok: false, error: `Invalid timing output: ${err.message}` };
  }
}

/**
 * Loads the latest benchmark report from `.governance/evidence/bench.json` if present.
 *
 * @param {string} [projectRoot]
 * @returns {object|null}
 */
export function loadLatestBenchReport(projectRoot = process.cwd()) {
  const reportPath = resolve(getEvidenceDir(projectRoot), "bench.json");
  if (!existsSync(reportPath)) return null;
  try {
    return JSON.parse(readFileSync(reportPath, "utf8"));
  } catch {
    return null;
  }
}

/**
 * Runs NFR performance benchmarks in an isolated temporary workspace copy and writes
 * `.governance/evidence/bench.json`.
 *
 * @param {string} [projectRoot]
 * @param {{ nfrFilter?: string, runs?: number, timeoutMs?: number }} [options]
 * @returns {object}
 */
export function runBenchmarks(projectRoot = process.cwd(), options = {}) {
  const runs = Number(options.runs) > 0 ? Number(options.runs) : 15;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 30000;
  const rawFilter = options.nfrFilter ? String(options.nfrFilter).replace(/^NFR-/i, "").trim() : null;

  const allNfrs = extractNfrBudgets(projectRoot).filter((n) => n.budgetMs !== null);
  const targetNfrs = rawFilter ? allNfrs.filter((n) => n.number === rawFilter) : allNfrs;

  if (rawFilter && targetNfrs.length === 0) {
    return {
      ok: false,
      error: `Budgeted NFR-${rawFilter} not found in docs/foundation/02-spec.md.`,
      results: [],
    };
  }

  if (targetNfrs.length === 0) {
    return {
      ok: true,
      timestamp: new Date().toISOString(),
      runs,
      results: [],
      message: "No budgeted NFRs found in docs/foundation/02-spec.md.",
    };
  }

  const benchFiles = discoverBenchFiles(projectRoot);
  const nfrToBenchFiles = {};
  for (const relPath of benchFiles) {
    try {
      const content = readFileSync(resolve(projectRoot, relPath), "utf8");
      for (const nfrNum of parseNfrTags(content)) {
        if (!nfrToBenchFiles[nfrNum]) nfrToBenchFiles[nfrNum] = [];
        nfrToBenchFiles[nfrNum].push(relPath);
      }
    } catch {
      // Skip unreadable files
    }
  }

  const isolatedDir = createIsolatedBenchWorkspace(projectRoot);
  try {
    const results = [];
    let allPassed = true;

    for (const nfr of targetNfrs) {
      const matchedFiles = nfrToBenchFiles[nfr.number] || [];
      if (matchedFiles.length === 0) {
        allPassed = false;
        results.push({
          id: nfr.id,
          number: nfr.number,
          attribute: nfr.attribute,
          target: nfr.target,
          budgetMs: nfr.budgetMs,
          percentile: nfr.percentile,
          status: "NO_BENCH",
          benchFile: null,
          p50: null,
          p95: null,
          error: `No benchmark file tagged with "// @nfr ${nfr.number}" found.`,
        });
        continue;
      }

      for (const benchFile of matchedFiles) {
        const execRes = executeBenchFile(isolatedDir, benchFile, runs, timeoutMs);
        if (!execRes.ok) {
          allPassed = false;
          results.push({
            id: nfr.id,
            number: nfr.number,
            attribute: nfr.attribute,
            target: nfr.target,
            budgetMs: nfr.budgetMs,
            percentile: nfr.percentile,
            status: "ERROR",
            benchFile,
            p50: null,
            p95: null,
            error: execRes.error,
          });
          continue;
        }

        const measured = nfr.percentile === "p50" ? execRes.p50 : execRes.p95;
        const passed = measured <= nfr.budgetMs;
        if (!passed) allPassed = false;

        results.push({
          id: nfr.id,
          number: nfr.number,
          attribute: nfr.attribute,
          target: nfr.target,
          budgetMs: nfr.budgetMs,
          percentile: nfr.percentile,
          measuredMs: measured,
          p50: execRes.p50,
          p95: execRes.p95,
          min: execRes.min,
          max: execRes.max,
          mean: execRes.mean,
          runs,
          benchFile,
          status: passed ? "PASSED" : "OVER_BUDGET",
          error: passed ? null : `${nfr.percentile} ${measured} ms exceeds budget of ${nfr.budgetMs} ms`,
        });
      }
    }

    const report = {
      ok: allPassed,
      version: "1.0.0",
      timestamp: new Date().toISOString(),
      runs,
      results,
    };

    const evidenceDir = getEvidenceDir(projectRoot);
    writeFileSync(resolve(evidenceDir, "bench.json"), JSON.stringify(report, null, 2), "utf8");
    return report;
  } finally {
    rmSync(isolatedDir, { recursive: true, force: true });
  }
}

/**
 * Formats benchmark results for terminal output.
 *
 * @param {object} report
 * @returns {string}
 */
export function formatBenchTerminal(report) {
  const lines = [
    `\n================================================================`,
    `   GOVERNANCE PERFORMANCE BENCHMARK REPORT`,
    `================================================================`,
  ];

  if (report.error && (!report.results || report.results.length === 0)) {
    lines.push(`[FAIL] ${report.error}`);
    lines.push(`================================================================\n`);
    return lines.join("\n");
  }

  if (!report.results || report.results.length === 0) {
    lines.push(`[INFO] ${report.message || "No budgeted NFRs found in 02-spec.md."}`);
    lines.push(`================================================================\n`);
    return lines.join("\n");
  }

  for (const r of report.results) {
    if (r.status === "PASSED") {
      lines.push(
        `  [PASS] ${r.id} (${r.benchFile}) — p50: ${r.p50} ms | p95: ${r.p95} ms (budget: <= ${r.budgetMs} ms ${r.percentile})`,
      );
    } else if (r.status === "OVER_BUDGET") {
      lines.push(
        `  [FAIL] ${r.id} (${r.benchFile}) — OVER BUDGET: p50: ${r.p50} ms | p95: ${r.p95} ms (budget: <= ${r.budgetMs} ms ${r.percentile})`,
      );
    } else if (r.status === "NO_BENCH") {
      lines.push(`  [FAIL] ${r.id} — NO BENCH: ${r.error}`);
    } else {
      lines.push(`  [FAIL] ${r.id} (${r.benchFile || "unknown"}) — ERROR: ${r.error}`);
    }
  }

  lines.push(`\n----------------------------------------------------------------`);
  lines.push(
    `Overall Status: ${report.ok ? "[PASS] All NFR budgets satisfied" : "[FAIL] Performance budget violation(s)"}`,
  );
  lines.push(`Evidence File:  .governance/evidence/bench.json`);
  lines.push(`================================================================\n`);
  return lines.join("\n");
}
