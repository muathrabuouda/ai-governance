/**
 * Requirement-to-Code & Test Traceability Engine
 * Maps user stories and acceptance criteria from 02-spec.md to implementation files,
 * unit/integration tests, and STRIDE threat models.
 *
 * @copyright 2026 Muath R Abu Ouda <muathrabuouda@hotmail.com>
 * @license MIT
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { extractCriteriaBlocks, loadGovernanceState, validateThreatModelFile } from "./state-guardian.mjs";
import { getGovernanceDocsRelDir } from "./scaffold.mjs";
import { getEvidenceDir } from "./verdict-engine.mjs";
import { extractNfrBudgets, loadLatestBenchReport } from "./bench-engine.mjs";
import { scanCharacterizationTests } from "./refactor-guard.mjs";

/**
 * Acceptance criteria verification lifecycle states.
 * @readonly
 * @enum {string}
 */
export const CriteriaLifecycle = {
  PENDING: "PENDING",
  REFERENCED: "REFERENCED",
  WEAK: "WEAK",
  BOUND: "BOUND",
  TESTED: "TESTED",
  PASSED: "PASSED",
  FAILED: "FAILED",
};

/**
 * Extracts the callback body of a test/it block whose title matches a criterion token,
 * then evaluates whether the test contains at least one non-tautological assertion.
 *
 * @param {string} content - Full test file source
 * @param {string} criterionToken - Escaped regex fragment for the criterion ID
 * @returns {{ matched: boolean, weak: boolean, reason: string|null }}
 */
export function analyzeCriterionTestBinding(content, criterionToken) {
  const callRegex = /(?:^|[^\w$])(?:test|it)\s*\(\s*(?:'([^'\r\n]+)'|"([^"\r\n]+)"|`([^`\r\n]+)`)\s*,/gi;
  const idRegex = new RegExp(`\\b${criterionToken}\\b`, "i");

  let matchedAny = false;
  let weakReason = null;

  let m;
  while ((m = callRegex.exec(content)) !== null) {
    const title = m[1] || m[2] || m[3] || "";
    if (!idRegex.test(title)) continue;
    matchedAny = true;

    // Locate the callback header after the comma and extract its body
    const afterCommaIdx = m.index + m[0].length;
    const afterComma = content.slice(afterCommaIdx);
    const fnHeaderMatch = afterComma.match(
      /^\s*(?:async\s+)?(?:function(?:\s+[A-Za-z0-9_$]*)?\s*\([^)]*\)|\([^)]*\)\s*=>|[A-Za-z0-9_$]+\s*=>)\s*/,
    );
    const bodyStartIdx = fnHeaderMatch ? afterCommaIdx + fnHeaderMatch[0].length : afterCommaIdx;

    if (content[bodyStartIdx] !== "{") {
      // Single-expression arrow test without braces: inspect up to newline or closing call
      const exprSnippet = content.slice(bodyStartIdx, bodyStartIdx + 240).split(/\r?\n/)[0];
      const weakness = isBodyWeak(exprSnippet);
      if (weakness) {
        weakReason = weakness;
        continue;
      }
      return { matched: true, weak: false, reason: null };
    }

    const braceStart = bodyStartIdx;

    // Balanced brace extraction for the test callback body
    let depth = 0;
    let inSingle = false;
    let inDouble = false;
    let inTemplate = false;
    let endIdx = -1;
    for (let i = braceStart; i < content.length; i++) {
      const ch = content[i];
      const prev = i > 0 ? content[i - 1] : "";
      if (inSingle) {
        if (ch === "'" && prev !== "\\") inSingle = false;
        continue;
      }
      if (inDouble) {
        if (ch === '"' && prev !== "\\") inDouble = false;
        continue;
      }
      if (inTemplate) {
        if (ch === "`" && prev !== "\\") inTemplate = false;
        continue;
      }
      if (ch === "'") {
        inSingle = true;
      } else if (ch === '"') {
        inDouble = true;
      } else if (ch === "`") {
        inTemplate = true;
      } else if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0) {
          endIdx = i;
          break;
        }
      }
    }

    if (endIdx === -1) {
      return { matched: true, weak: false, reason: null };
    }

    const body = content.slice(braceStart + 1, endIdx);
    const weakness = isBodyWeak(body);
    if (!weakness) {
      return { matched: true, weak: false, reason: null };
    }
    weakReason = weakness;
  }

  if (!matchedAny) {
    return { matched: false, weak: false, reason: null };
  }
  return { matched: true, weak: true, reason: weakReason || "tautological or missing assertion" };
}

/**
 * Inspects a test callback body for missing or purely tautological assertions.
 * Returns a string reason if weak, or null if at least one real assertion exists.
 *
 * @param {string} rawBody
 * @returns {string|null}
 */
function isBodyWeak(rawBody) {
  const stripped = rawBody
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\r\n]*/g, "")
    .trim();

  const assertionRegex =
    /\b(?:assert(?:\.[a-zA-Z]+)?|expect|assertEquals|assertTrue|assertFalse|assertThrows|assertNotNull|should)\s*\(|\bpytest\.raises\b/g;
  const statements = stripped
    .split(/[;\r\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const assertionLines = statements.filter((s) => {
    assertionRegex.lastIndex = 0;
    return assertionRegex.test(s);
  });

  if (assertionLines.length === 0) {
    return "no assertions in test body";
  }

  const tautologyPatterns = [
    /^assert(?:\.ok)?\s*\(\s*(?:true|1|['"`][^'"`]+['"`])\s*\)$/,
    /^assert\.(?:strictEqual|equal|deepEqual|deepStrictEqual)\s*\(\s*(true\s*,\s*true|false\s*,\s*false|1\s*,\s*1|0\s*,\s*0)\s*\)$/,
    /^expect\s*\(\s*(?:true|1)\s*\)\.(?:toBe\s*\(\s*(?:true|1)\s*\)|toBeTruthy\s*\(\s*\))$/,
    /^expect\s*\(\s*false\s*\)\.(?:toBe\s*\(\s*false\s*\)|toBeFalsy\s*\(\s*\))$/,
    /^assertTrue\s*\(\s*true\s*\)$/,
  ];

  const hasRealAssertion = assertionLines.some(
    (line) => !tautologyPatterns.some((re) => re.test(line.replace(/\s+/g, " ").trim())),
  );

  return hasRealAssertion ? null : "tautological assertion";
}

/**
 * Parses test run reports into a normalized list of test executions.
 * Supports Node.js test runner (JSON/events), Jest/Vitest, Pest/PHPUnit, and generic schemas.
 *
 * @param {string|object} rawReport
 * @returns {Array<{ name: string, status: "passed"|"failed"|"skipped", duration?: number }>}
 */
export function parseTestReport(rawReport) {
  if (!rawReport) return [];
  let data = rawReport;
  if (typeof rawReport === "string") {
    try {
      data = JSON.parse(rawReport);
    } catch {
      // Check if line-delimited JSON events (Node.js test runner)
      const lines = rawReport
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
      const events = [];
      for (const line of lines) {
        try {
          events.push(JSON.parse(line));
        } catch {
          // Skip non-json line
        }
      }
      if (events.length > 0) {
        return parseTestEvents(events);
      }
      return [];
    }
  }

  // Case 1: Normalized { tests: [ { name, status } ] }
  if (Array.isArray(data.tests)) {
    return data.tests.map((t) => ({
      name: t.name || t.title || t.test || "",
      status:
        t.status === "pass" || t.status === "passed" || t.passed === true
          ? "passed"
          : t.status === "fail" || t.status === "failed" || t.passed === false
            ? "failed"
            : "skipped",
      duration: t.duration || t.time || 0,
    }));
  }

  // Case 2: Jest / Vitest { testResults: [ { assertionResults: [...] } ] }
  if (Array.isArray(data.testResults)) {
    const list = [];
    for (const suite of data.testResults) {
      if (Array.isArray(suite.assertionResults)) {
        for (const test of suite.assertionResults) {
          list.push({
            name: `${suite.name ? basename(suite.name) + " > " : ""}${test.title || test.fullName || ""}`,
            status: test.status === "passed" ? "passed" : test.status === "failed" ? "failed" : "skipped",
            duration: test.duration || 0,
          });
        }
      }
    }
    return list;
  }

  // Case 3: Simple array of results
  if (Array.isArray(data)) {
    return parseTestEvents(data);
  }

  return [];
}

/**
 * Normalizes test event payloads from event streams or array outputs.
 * @param {any[]} events
 * @returns {Array<{ name: string, status: "passed"|"failed"|"skipped", duration?: number }>}
 */
function parseTestEvents(events) {
  const list = [];
  for (const ev of events) {
    if (ev.type === "test:pass" || ev.type === "test:fail") {
      list.push({
        name: ev.data?.name || "",
        status: ev.type === "test:pass" ? "passed" : "failed",
        duration: ev.data?.details?.duration_ms || 0,
      });
    } else if (ev.name && (ev.status || ev.passed !== undefined)) {
      list.push({
        name: ev.name,
        status: ev.status === "passed" || ev.status === "pass" || ev.passed === true ? "passed" : "failed",
        duration: ev.duration || 0,
      });
    }
  }
  return list;
}

/**
 * Parses raw console output from common test runners (Node.js test runner spec/TAP,
 * Vitest/Jest, Pest/PHPUnit, Pytest) into normalized test execution entries.
 *
 * @param {string} rawOutput
 * @returns {Array<{ name: string, status: "passed"|"failed"|"skipped", duration: number }>}
 */
export function parseTestRunnerOutput(rawOutput) {
  if (!rawOutput || typeof rawOutput !== "string") return [];

  // First check if rawOutput is already JSON / NDJSON
  const jsonParsed = parseTestReport(rawOutput);
  if (jsonParsed.length > 0) return jsonParsed;

  // Strip ANSI color escape sequences
  const esc = String.fromCharCode(27);
  const ansiRegex = new RegExp(`${esc}\\[[0-9;]*[a-zA-Z]`, "g");
  const clean = rawOutput.replace(ansiRegex, "");
  const lines = clean.split(/\r?\n/);

  const results = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // 1. Node --test spec reporter, Vitest, Jest, Pest checkmarks: ✔ / ✓ / √ (pass) and ✖ / × / ⨯ / ✗ (fail)
    const specPassMatch = line.match(
      /^(?:✔|✓|√)\s+(.+?)(?:\s+\((\d+(?:\.\d+)?)\s*ms\)|\s+(\d+(?:\.\d+)?)s)?$/,
    );
    if (specPassMatch) {
      const name = specPassMatch[1].trim();
      const duration = specPassMatch[2]
        ? parseFloat(specPassMatch[2])
        : specPassMatch[3]
          ? parseFloat(specPassMatch[3]) * 1000
          : 0;
      if (name && !/^\d+\s+passed/i.test(name)) {
        results.push({ name, status: "passed", duration });
      }
      continue;
    }

    const specFailMatch = line.match(
      /^(?:✖|×|⨯|✗)\s+(.+?)(?:\s+\((\d+(?:\.\d+)?)\s*ms\)|\s+(\d+(?:\.\d+)?)s)?$/,
    );
    if (specFailMatch) {
      const name = specFailMatch[1].trim();
      const duration = specFailMatch[2]
        ? parseFloat(specFailMatch[2])
        : specFailMatch[3]
          ? parseFloat(specFailMatch[3]) * 1000
          : 0;
      if (name && !/^failing tests:?$/i.test(name)) {
        results.push({ name, status: "failed", duration });
      }
      continue;
    }

    // 2. TAP format: "ok 1 - test name" / "not ok 2 - test name"
    const tapMatch = line.match(/^(not\s+)?ok\s+\d+\s+-\s+(.+)$/i);
    if (tapMatch) {
      results.push({
        name: tapMatch[2].trim(),
        status: tapMatch[1] ? "failed" : "passed",
        duration: 0,
      });
      continue;
    }

    // 3. Pytest verbose format: "tests/test_x.py::test_1_1 PASSED"
    const pytestMatch = line.match(/^(\S+::\S+)\s+(PASSED|FAILED|SKIPPED)\b/);
    if (pytestMatch) {
      const st = pytestMatch[2].toLowerCase();
      results.push({
        name: pytestMatch[1],
        status: st === "passed" ? "passed" : st === "failed" ? "failed" : "skipped",
        duration: 0,
      });
    }
  }

  return results;
}

/**
 * Inspects raw test runner output for explicit zero-test summaries across
 * Node.js (--test), Jest/Vitest, Pytest, and Pest/PHPUnit.
 *
 * @param {string} rawOutput
 * @returns {number|null} 0 if an explicit zero-test summary was detected, otherwise null
 */
export function parseTestSummaryCount(rawOutput) {
  if (!rawOutput || typeof rawOutput !== "string") return null;
  const esc = String.fromCharCode(27);
  const ansiRegex = new RegExp(`${esc}\\[[0-9;]*[a-zA-Z]`, "g");
  const clean = rawOutput.replace(ansiRegex, "");

  const zeroPatterns = [
    /(?:^|\n)\s*(?:#|ℹ|i)\s+tests\s+0\b/i,
    /\bTests:\s+0\s+total\b/i,
    /\bTest Files\s+0\b/i,
    /\bNo test files found\b/i,
    /\bcollected\s+0\s+items\b/i,
    /\bno tests ran\b/i,
    /\bTests:\s+0\b/i,
    /\bNo tests executed\b/i,
  ];

  for (const re of zeroPatterns) {
    if (re.test(clean)) return 0;
  }
  return null;
}

/**
 * Audits all active stories — every approved, non-deprecated story that either has code/test
 * artifacts in the repository OR is marked completed (`- [x]`) in progress.md — to ensure every
 * acceptance criterion has a non-weak test binding and passed in the live test run.
 * Spec-first stories that are approved and pending (`- [ ]`) with zero code and zero tests yet
 * are treated as PENDING and do not fail the gate until implementation begins.
 *
 * @param {Record<string, object>} matrix
 * @param {string} [projectRoot]
 * @returns {{ ok: boolean, violations: string[] }}
 */
export function auditActiveStoryCriteriaVerification(matrix, projectRoot = process.cwd()) {
  const docsRel = getGovernanceDocsRelDir(projectRoot);
  const progressPath = resolve(projectRoot, `${docsRel}/lifecycle/progress.md`);

  const storiesToAudit = new Set();
  if (existsSync(progressPath)) {
    try {
      const progressText = readFileSync(progressPath, "utf8");
      // Completed stories (`- [x] Story N`) must always satisfy criteria even if code/tests were removed
      for (const m of progressText.matchAll(/- \[[xX]\]\s+Story\s+([0-9]+)/gi)) {
        storiesToAudit.add(m[1]);
      }
    } catch {
      // Continue auditing approved stories with artifacts even if progress.md is unreadable
    }
  }

  for (const [storyNum, entry] of Object.entries(matrix || {})) {
    if (!entry || entry.isDeprecated || !entry.isApproved || !entry.hasSpec) continue;
    const hasArtifacts =
      (Array.isArray(entry.implementations) && entry.implementations.length > 0) ||
      (Array.isArray(entry.tests) && entry.tests.length > 0);
    if (hasArtifacts) {
      storiesToAudit.add(String(storyNum));
    }
  }

  const violations = [];
  for (const storyNum of storiesToAudit) {
    const entry = matrix[storyNum];
    if (!entry || entry.isDeprecated || !entry.isApproved || !entry.hasSpec) continue;

    const trace = entry.criteriaTraceability || entry.semanticVerification;
    if (!trace || trace.totalCriteria === 0) continue;

    const passedSet = new Set(trace.passedCriteria || []);
    const allIds = Object.keys(trace.criteriaLifecycle || {});
    const missingIds = allIds.length > 0 ? allIds.filter((id) => !passedSet.has(id)) : [];

    if (missingIds.length > 0) {
      const weakDetails = missingIds
        .map((id) => {
          const life = trace.criteriaLifecycle?.[id];
          if (life && life.stage === CriteriaLifecycle.WEAK) {
            return `${id} is WEAK (${life.weakReason || "no real assertion or tautology"})`;
          }
          return null;
        })
        .filter(Boolean);
      const weakSuffix = weakDetails.length > 0 ? `; ${weakDetails.join("; ")}` : "";
      violations.push(
        `Story ${storyNum}: unverified acceptance criteria (${missingIds.join(", ")}) — ${trace.passedCriteria.length}/${trace.totalCriteria} passed${weakSuffix}.`,
      );
    } else if (!trace.fullyPassed) {
      violations.push(
        `Story ${storyNum}: acceptance criteria verification incomplete (${trace.passedCriteria.length}/${trace.totalCriteria} passed).`,
      );
    }
  }

  return {
    ok: violations.length === 0,
    violations,
  };
}

/**
 * Persists normalized test execution results to .governance/evidence/test-results.json
 * so traceability matrix verification can promote bound criteria to TESTED/PASSED.
 *
 * @param {Array<{ name: string, status: string, duration?: number }>} tests
 * @param {string} [projectRoot]
 * @param {object} [meta]
 * @returns {string} Path to written test-results.json
 */
export function saveExecutionTestReport(tests, projectRoot = process.cwd(), meta = {}) {
  const evidenceDir = getEvidenceDir(projectRoot);
  const reportPath = resolve(evidenceDir, "test-results.json");
  const payload = {
    version: "1.0.0",
    timestamp: new Date().toISOString(),
    ...meta,
    tests: Array.isArray(tests) ? tests : [],
  };
  writeFileSync(reportPath, JSON.stringify(payload, null, 2), "utf8");
  return reportPath;
}

/**
 * Loads test execution results from .governance/evidence/test-results.json or custom path.
 * @param {string} [projectRoot]
 * @param {string} [customPath]
 * @returns {Array<{ name: string, status: "passed"|"failed"|"skipped", duration?: number }>}
 */
export function loadExecutionTestReport(projectRoot = process.cwd(), customPath = null) {
  const evidenceDir = getEvidenceDir(projectRoot);
  const targetPath = customPath
    ? resolve(projectRoot, customPath)
    : resolve(evidenceDir, "test-results.json");
  if (!existsSync(targetPath)) return [];
  try {
    const content = readFileSync(targetPath, "utf8");
    return parseTestReport(content);
  } catch {
    return [];
  }
}

/**
 * Recursively scans directory for files matching target patterns.
 * @param {string} dir
 * @param {string[]} extensions
 * @param {string[]} ignoreDirs
 * @returns {string[]}
 */
export function scanFiles(
  dir,
  extensions = [".ts", ".js", ".mjs", ".php", ".py", ".kt", ".java"],
  ignoreDirs = ["node_modules", "vendor", ".git", ".governance", "dist", "build"],
) {
  if (!existsSync(dir)) return [];
  const results = [];

  function walk(currentDir) {
    let entries = [];
    try {
      entries = readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!ignoreDirs.includes(entry.name)) {
          walk(join(currentDir, entry.name));
        }
      } else if (entry.isFile()) {
        const ext = extname(entry.name).toLowerCase();
        if (extensions.includes(ext)) {
          results.push(join(currentDir, entry.name));
        }
      }
    }
  }

  walk(dir);
  return results;
}

/**
 * Parses individual criteria IDs from a story's criteria table text.
 * @param {string} criteriaTableText
 * @returns {string[]}
 */
export function parseStoryCriteriaIds(criteriaTableText) {
  if (!criteriaTableText) return [];
  const lines = criteriaTableText.split(/\r?\n/).map((l) => l.trim());
  const ids = [];
  for (const line of lines) {
    if (!line.startsWith("|")) continue;
    const cols = line
      .split("|")
      .slice(1, -1)
      .map((c) => c.trim());
    if (cols.length >= 1) {
      const id = cols[0];
      if (/^id$/i.test(id) || /^:?-+:?$/.test(id)) continue;
      if (id) ids.push(id);
    }
  }
  return ids;
}

/**
 * Builds a complete traceability matrix for all stories in target project.
 * Implements the 5-stage Semantic Verification Lifecycle:
 * PENDING -> REFERENCED -> BOUND -> TESTED -> PASSED
 *
 * @param {string} [projectRoot]
 * @param {object} [options]
 * @returns {Record<string, object>}
 */
export function buildTraceabilityMatrix(projectRoot = process.cwd(), options = {}) {
  const blocks = extractCriteriaBlocks(projectRoot);
  const state = loadGovernanceState(projectRoot);
  const docsRel = getGovernanceDocsRelDir(projectRoot);
  const threatDir = resolve(projectRoot, `${docsRel}/lifecycle/threat-model`);
  const progressPath = resolve(projectRoot, `${docsRel}/lifecycle/progress.md`);

  // Collect story numbers currently active in progress.md
  const activeProgressStories = new Set();
  if (existsSync(progressPath)) {
    try {
      const progressText = readFileSync(progressPath, "utf8");
      for (const m of progressText.matchAll(/- \[[ xX]\]\s+Story\s+([0-9]+)/gi)) {
        activeProgressStories.add(m[1]);
      }
    } catch {
      // Non-fatal
    }
  }

  const codeFiles = scanFiles(projectRoot);
  const matrix = {};

  const testExecutions = options.testResults || loadExecutionTestReport(projectRoot, options.testResultsPath);

  let mutationReport = null;
  try {
    const mutPath = resolve(getEvidenceDir(projectRoot), "mutation.json");
    if (existsSync(mutPath)) {
      mutationReport = JSON.parse(readFileSync(mutPath, "utf8"));
    }
  } catch {
    mutationReport = null;
  }

  // Collect all story numbers from spec, state, and deprecated
  const allStoryNums = new Set([
    ...Object.keys(blocks),
    ...Object.keys(state.storyHashes || {}),
    ...Object.keys(state.deprecatedStories || {}),
  ]);

  for (const storyNum of allStoryNums) {
    const isDeprecated = Boolean(state.deprecatedStories && state.deprecatedStories[storyNum]);
    const isApproved = Boolean(state.storyHashes && state.storyHashes[storyNum]);
    const hasSpec = Boolean(blocks[storyNum]);

    const threatFile = resolve(threatDir, `story-${storyNum}.md`);
    const threatFileExists = existsSync(threatFile);
    const inProgress = activeProgressStories.has(String(storyNum));
    const threatModelRequired = !isDeprecated && (isApproved || threatFileExists || inProgress);
    const threatValidation = threatModelRequired
      ? validateThreatModelFile(threatFile, storyNum, docsRel, { inProgress })
      : { ok: false, reason: null };
    const hasThreatModel = threatValidation.ok;
    const threatModelReason = threatValidation.ok ? null : threatValidation.reason;

    const regexTags = [
      new RegExp(`@story\\s+${storyNum}\\b`, "i"),
      new RegExp(`Story\\s+${storyNum}\\b`, "i"),
      new RegExp(`\\bac[_-]${storyNum}[_.]\\d+\\b`, "i"),
    ];

    const implementations = [];
    const tests = [];

    for (const filePath of codeFiles) {
      const relPath = filePath.replace(projectRoot, "").replace(/^[\\/]/, "");
      const isTestFile =
        relPath.startsWith("test") ||
        relPath.startsWith("tests") ||
        relPath.includes(".test.") ||
        relPath.includes(".spec.") ||
        basename(filePath).toLowerCase().includes("test");

      const fileBase = basename(filePath);
      const matchesName =
        fileBase.toLowerCase().includes(`story${storyNum}`) ||
        fileBase.toLowerCase().includes(`story-${storyNum}`);

      let matchesContent = false;
      try {
        const content = readFileSync(filePath, "utf8");
        matchesContent = regexTags.some((r) => r.test(content));
      } catch {
        // Skip unreadable files
      }

      if (matchesName || matchesContent) {
        if (isTestFile) {
          tests.push(relPath);
        } else {
          implementations.push(relPath);
        }
      }
    }

    let status = "DRAFT";
    const criteriaTableText = blocks[storyNum] || "";
    const criteriaIds = parseStoryCriteriaIds(criteriaTableText);

    const referencedCriteria = [];
    const weakCriteria = [];
    const boundCriteria = [];
    const testedCriteria = [];
    const passedCriteria = [];
    const failedCriteria = [];
    const criteriaLifecycle = {};

    if (criteriaIds.length > 0) {
      for (const cId of criteriaIds) {
        const escapedId = cId.replace(".", "\\.");
        const underscoreId = cId.replace(".", "_");
        const criterionToken = `(?:(?:AC[-_])?${escapedId}|ac[_-]${underscoreId})`;
        const mentionRegex = new RegExp(`\\b${criterionToken}\\b`, "i");
        const testBindingRegex = new RegExp(
          `(?:test|it|describe|context|suite|def\\s+test_)\\s*\\([^\\r\\n]*?['"\`][^'"\`\\r\\n]*?\\b${criterionToken}\\b`,
          "i",
        );
        const tagRegex = new RegExp(
          `(?:\\[(?:AC[-_])?|@covers?\\s+|@criteria\\s+)(?:${escapedId}|ac[_-]${underscoreId})\\b`,
          "i",
        );

        let hasMention = false;
        let hasBinding = false;
        let hasWeakBinding = false;
        let weakReason = null;

        for (const testRelPath of tests) {
          try {
            const content = readFileSync(resolve(projectRoot, testRelPath), "utf8");
            const analysis = analyzeCriterionTestBinding(content, criterionToken);
            if (analysis.matched) {
              hasMention = true;
              if (analysis.weak) {
                hasWeakBinding = true;
                weakReason = analysis.reason;
              } else {
                hasBinding = true;
                break;
              }
            } else if (testBindingRegex.test(content) || tagRegex.test(content)) {
              hasBinding = true;
              hasMention = true;
              break;
            } else if (mentionRegex.test(content)) {
              hasMention = true;
            }
          } catch {
            // Skip unreadable files
          }
        }

        let stage = CriteriaLifecycle.PENDING;
        let matchedTest = null;

        if (hasMention) {
          referencedCriteria.push(cId);
          stage = CriteriaLifecycle.REFERENCED;
        }
        if (hasBinding) {
          boundCriteria.push(cId);
          stage = CriteriaLifecycle.BOUND;
        } else if (hasWeakBinding) {
          weakCriteria.push(cId);
          stage = CriteriaLifecycle.WEAK;
        }

        // Live test execution report inspection (weak/tautological bindings cannot be promoted to PASSED)
        if (testExecutions.length > 0 && !(hasWeakBinding && !hasBinding)) {
          const runRegex = new RegExp(`\\b${criterionToken}\\b`, "i");
          const executed = testExecutions.find((t) => runRegex.test(t.name));
          if (executed) {
            matchedTest = executed.name;
            testedCriteria.push(cId);
            if (executed.status === "passed") {
              passedCriteria.push(cId);
              stage = CriteriaLifecycle.PASSED;
            } else if (executed.status === "failed") {
              failedCriteria.push(cId);
              stage = CriteriaLifecycle.FAILED;
            } else {
              stage = CriteriaLifecycle.TESTED;
            }
          }
        }

        criteriaLifecycle[cId] = {
          id: cId,
          stage,
          bound: hasBinding,
          weak: hasWeakBinding && !hasBinding,
          weakReason: hasWeakBinding && !hasBinding ? weakReason : null,
          referenced: hasMention,
          matchedTest,
        };
      }
    }

    const criteriaCount = criteriaIds.length;
    const refCoveragePercent =
      criteriaCount > 0 ? Math.round((referencedCriteria.length / criteriaCount) * 100) : 0;
    const boundCoveragePercent =
      criteriaCount > 0 ? Math.round((boundCriteria.length / criteriaCount) * 100) : 0;
    const lifecycleCoveragePercent =
      criteriaCount > 0 ? Math.round((passedCriteria.length / criteriaCount) * 100) : 0;

    if (isDeprecated) {
      status = "DEPRECATED";
    } else if (!hasSpec) {
      status = "ORPHANED_HASH";
    } else if (isApproved) {
      if (failedCriteria.length > 0) {
        status = "VERIFICATION_FAILED";
      } else if (testExecutions.length > 0) {
        if (
          criteriaCount > 0 &&
          passedCriteria.length === criteriaCount &&
          implementations.length > 0 &&
          (!threatModelRequired || hasThreatModel)
        ) {
          status = "VERIFIED";
        } else if (
          criteriaCount > 0 &&
          passedCriteria.length === criteriaCount &&
          implementations.length > 0
        ) {
          // Tests passed, but a required/present threat model is invalid or unfilled
          status = "PARTIALLY_VERIFIED";
        } else if (
          criteriaCount > 0 &&
          boundCriteria.length === criteriaCount &&
          implementations.length > 0
        ) {
          status = "BOUND";
        } else if (implementations.length > 0) {
          status = "PARTIALLY_VERIFIED";
        } else if (tests.length === 0) {
          status = "PENDING";
        } else {
          status = "APPROVED";
        }
      } else {
        // When no test report has executed, verification cannot be claimed.
        // Static traceability can only establish BOUND or REFERENCED status.
        if (criteriaCount > 0 && boundCriteria.length === criteriaCount && implementations.length > 0) {
          status = "BOUND";
        } else if (
          criteriaCount > 0 &&
          referencedCriteria.length === criteriaCount &&
          implementations.length > 0
        ) {
          status = "REFERENCED";
        } else if (tests.length > 0 && implementations.length > 0) {
          status = "PARTIALLY_BOUND";
        } else if (implementations.length > 0) {
          status = "IMPLEMENTED";
        } else if (tests.length === 0) {
          status = "PENDING";
        } else {
          status = "APPROVED";
        }
      }
    }

    const traceabilityDetails = {
      totalCriteria: criteriaCount,
      referencedCriteria,
      weakCriteria,
      boundCriteria,
      testedCriteria,
      passedCriteria,
      failedCriteria,
      criteriaLifecycle,
      referenceCoveragePercent: refCoveragePercent,
      boundCoveragePercent,
      lifecycleCoveragePercent,
      fullyBound: criteriaCount > 0 && boundCriteria.length === criteriaCount,
      fullyReferenced: criteriaCount > 0 && referencedCriteria.length === criteriaCount,
      fullyPassed: criteriaCount > 0 && passedCriteria.length === criteriaCount,
      // Backward-compatible alias fields:
      coveragePercent: refCoveragePercent,
      // Strict Semantic Verification: fullyVerified requires executed passing tests for ALL criteria
      fullyVerified:
        criteriaCount > 0 && testExecutions.length > 0 && passedCriteria.length === criteriaCount,
    };

    matrix[storyNum] = {
      storyNumber: storyNum,
      status,
      hasSpec,
      isApproved,
      isDeprecated,
      deprecationReason: isDeprecated ? state.deprecatedStories[storyNum].reason : null,
      supersededBy: isDeprecated ? state.deprecatedStories[storyNum].supersededBy : null,
      hasThreatModel,
      threatModelRequired,
      threatModelPath: hasThreatModel ? `${docsRel}/lifecycle/threat-model/story-${storyNum}.md` : null,
      threatModelReason,
      implementations,
      tests,
      criteriaHash: state.storyHashes[storyNum] || null,
      mutation: mutationReport?.stories?.[storyNum] || null,
      criteriaTraceability: traceabilityDetails,
      semanticVerification: traceabilityDetails,
    };
  }

  // Persist matrix to .governance/evidence/traceability.json
  const evidenceDir = getEvidenceDir(projectRoot);
  const outPath = resolve(evidenceDir, "traceability.json");
  writeFileSync(outPath, JSON.stringify(matrix, null, 2), "utf8");

  return matrix;
}

/**
 * Formats terminal summary of traceability matrix.
 * @param {Record<string, object>} matrix
 * @param {string} [filterStory]
 * @returns {string}
 */
export function formatTraceabilityTerminal(matrix, filterStory, projectRoot = process.cwd()) {
  const storyKeys = Object.keys(matrix).sort((a, b) => Number(a) - Number(b));
  if (storyKeys.length === 0) {
    return "[INFO] No stories found in specifications or state ledger.";
  }

  const selectedKeys = filterStory ? storyKeys.filter((k) => k === String(filterStory)) : storyKeys;

  if (selectedKeys.length === 0) {
    return `[INFO] Story ${filterStory} not found in traceability matrix.`;
  }

  const lines = [
    `\n================================================================`,
    `   REQUIREMENT TRACEABILITY MATRIX`,
    `================================================================`,
  ];

  for (const key of selectedKeys) {
    const item = matrix[key];
    const statusTag = `[${item.status}]`;
    lines.push(`\nStory ${item.storyNumber} ${statusTag}`);
    lines.push(`  - Specification:  ${item.hasSpec ? "[PASS] Defined in 02-spec.md" : "[FAIL] Missing"}`);
    lines.push(
      `  - Criteria Lock:  ${item.isApproved ? `[PASS] Locked (${item.criteriaHash?.slice(0, 10)}...)` : "[WARN] Not approved"}`,
    );
    const threatDisplay = item.hasThreatModel
      ? `[PASS] ${item.threatModelPath}`
      : item.isDeprecated
        ? "[INFO] Waived (deprecated)"
        : item.threatModelRequired === false
          ? "[INFO] Not required (story not approved or active)"
          : `[FAIL] ${item.threatModelReason || "Missing"}`;
    lines.push(`  - Threat Model:   ${threatDisplay}`);

    if (item.implementations.length > 0) {
      lines.push(`  - Code Artifacts: ${item.implementations.join(", ")}`);
    } else {
      lines.push(`  - Code Artifacts: [INFO] None detected`);
    }

    if (item.tests.length > 0) {
      lines.push(`  - Test Suites:    ${item.tests.join(", ")}`);
    } else {
      lines.push(`  - Test Suites:    [WARN] None detected`);
    }

    const trace = item.criteriaTraceability || item.semanticVerification;
    if (trace && trace.totalCriteria > 0) {
      lines.push(
        `  - Criteria Reference Coverage: ${trace.referenceCoveragePercent ?? trace.coveragePercent}% (${trace.referencedCriteria?.length ?? trace.testedCriteria?.length}/${trace.totalCriteria})`,
      );
      if (trace.boundCriteria) {
        lines.push(
          `  - Semantic Test Bindings:      ${trace.boundCoveragePercent}% (${trace.boundCriteria.length}/${trace.totalCriteria} criteria bound to test cases)`,
        );
      }
      if (trace.weakCriteria && trace.weakCriteria.length > 0) {
        lines.push(
          `  - Weak Test Bindings:          [WEAK] ${trace.weakCriteria.join(", ")} (no real assertion or tautology)`,
        );
      }
      if (trace.passedCriteria && trace.passedCriteria.length > 0) {
        lines.push(
          `  - Execution Proof Lifecycle:   ${trace.lifecycleCoveragePercent}% (${trace.passedCriteria.length}/${trace.totalCriteria} PASSED in live test run)`,
        );
      }
    }

    if (item.mutation) {
      lines.push(
        `  - Mutation Score:              ${item.mutation.score}% (${item.mutation.killed}/${item.mutation.total} mutants killed, ${item.mutation.survived} survived)`,
      );
    }

    if (item.isDeprecated) {
      lines.push(
        `  - Deprecation:    Reason: "${item.deprecationReason}" (Superseded by: ${item.supersededBy || "none"})`,
      );
    }
  }

  // Display budgeted NFRs and latest benchmark status when present
  const nfrs = extractNfrBudgets(projectRoot).filter((n) => n.budgetMs !== null);
  if (nfrs.length > 0 && !filterStory) {
    const benchReport = loadLatestBenchReport(projectRoot);
    const benchById = new Map((benchReport?.results || []).map((r) => [r.id, r]));
    lines.push(`\nPerformance NFR Budgets:`);
    for (const nfr of nfrs) {
      const b = benchById.get(nfr.id);
      if (b && b.status === "PASSED") {
        lines.push(`  - [PASS] ${nfr.id}: ${b.p95} ms p95 <= ${nfr.budgetMs} ms (${b.benchFile})`);
      } else if (b && b.status === "OVER_BUDGET") {
        lines.push(`  - [OVER_BUDGET] ${nfr.id}: ${b.measuredMs} ms > ${nfr.budgetMs} ms (${b.benchFile})`);
      } else if (b && b.status === "NO_BENCH") {
        lines.push(`  - [NO_BENCH] ${nfr.id}: ${nfr.target} (no // @nfr ${nfr.number} benchmark)`);
      } else {
        lines.push(`  - [NOT_MEASURED] ${nfr.id}: ${nfr.target} (run "governance bench")`);
      }
    }
  }

  // Display legacy files pinned with characterization tests when present
  const charMap = scanCharacterizationTests(projectRoot);
  const charTargets = Object.keys(charMap).sort();
  if (charTargets.length > 0 && !filterStory) {
    lines.push(`\nLegacy Characterization Tests:`);
    for (const target of charTargets) {
      lines.push(`  - ${target} -> ${charMap[target].join(", ")}`);
    }
  }

  lines.push(`\nEvidence file: .governance/evidence/traceability.json`);
  lines.push(`================================================================\n`);

  return lines.join("\n");
}
