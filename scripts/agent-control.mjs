/**
 * Agent Governance & Control Plane
 * Enforces permission boundaries, protected paths, and immutable test constraints
 * on autonomous AI agents collaborating within the codebase.
 *
 * @copyright 2026 Muath R Abu Ouda <muathrabuouda@hotmail.com>
 * @license MIT
 */

import { execFileSync, execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { getGovernanceStateDir } from "./state-guardian.mjs";
import { getGovernanceDocsRelDir, installCommitMsgHook } from "./scaffold.mjs";

/**
 * Default agent governance contract defining immutable boundaries.
 */
export const DEFAULT_AGENT_CONTRACT = {
  version: "1.0.0",
  strictMode: true,
  protectedPaths: [
    ".governance/state.json",
    ".governance/policy.json",
    ".governance/authorized-approvers.json",
    ".governance/agent-contract.json",
    ".governance/evidence/agent-execution.log",
    ".governance/keys/",
    "docs/standards/dependencies.md",
    "docs/foundation/adr/",
    "docs/foundation/01-ambiguity.md",
    "CLAUDE.md",
    ".cursorrules",
    ".github/copilot-instructions.md",
    ".github/workflows/governance-gate.yml",
    "LICENSE",
    "LICENSE.md",
  ],
  forbiddenActions: {
    deleteTestFiles: true,
    modifyExistingTestFiles: true,
    modifyExistingAdrs: true,
    unapprovedDependencyAdditions: true,
    alterSpecWithoutHumanSignoff: true,
    arbitraryExecution: true,
  },
  enforceGateway: true,
  allowedCapabilities: [
    "feature_code_generation",
    "test_addition_only",
    "progress_tracking",
    "threat_model_scaffolding",
  ],
};

/**
 * Loads project agent contract from .governance/agent-contract.json or returns default.
 * Enforces Fail-Closed behavior: throws immediately on corrupt JSON or schema violations.
 *
 * @param {string} [projectRoot]
 * @returns {typeof DEFAULT_AGENT_CONTRACT}
 */
export function loadAgentContract(projectRoot = process.cwd()) {
  const contractPath = resolve(getGovernanceStateDir(projectRoot), "agent-contract.json");
  if (existsSync(contractPath)) {
    let rawContent = "";
    // Root-of-trust check: if .governance/agent-contract.json has uncommitted modifications,
    // prevent an agent from relaxing its own contract in the same change. Load authoritative content from HEAD.
    let loadedFromHead = false;
    try {
      const isModified =
        execSync('git status --porcelain -- ".governance/agent-contract.json"', {
          cwd: projectRoot,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim().length > 0;

      if (isModified) {
        rawContent = execSync('git show HEAD:".governance/agent-contract.json"', {
          cwd: projectRoot,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        });
        loadedFromHead = true;
      }
    } catch {
      // Not in git or contract not yet committed in HEAD; fall back to working tree file
    }

    if (!loadedFromHead) {
      try {
        rawContent = readFileSync(contractPath, "utf8");
      } catch (err) {
        throw new Error(`[Fail-Closed] Unable to read Agent Contract at ${contractPath}: ${err.message}`);
      }
    }

    let custom;
    try {
      custom = JSON.parse(rawContent);
    } catch (err) {
      throw new Error(
        `[Fail-Closed] Agent Contract at ${contractPath} is corrupted or invalid JSON: ${err.message}. Agent execution halted.`,
      );
    }

    if (!custom || typeof custom !== "object" || Array.isArray(custom)) {
      throw new Error(`[Fail-Closed] Agent Contract at ${contractPath} must be a valid JSON object.`);
    }

    if (custom.protectedPaths && !Array.isArray(custom.protectedPaths)) {
      throw new Error(`[Fail-Closed] Agent Contract: protectedPaths must be an array of string paths.`);
    }

    if (
      custom.forbiddenActions &&
      (typeof custom.forbiddenActions !== "object" || Array.isArray(custom.forbiddenActions))
    ) {
      throw new Error(`[Fail-Closed] Agent Contract: forbiddenActions must be an object.`);
    }

    return {
      ...DEFAULT_AGENT_CONTRACT,
      ...custom,
      protectedPaths: [
        ...new Set([...DEFAULT_AGENT_CONTRACT.protectedPaths, ...(custom.protectedPaths || [])]),
      ],
      forbiddenActions: {
        ...DEFAULT_AGENT_CONTRACT.forbiddenActions,
        ...(custom.forbiddenActions || {}),
      },
    };
  }
  return DEFAULT_AGENT_CONTRACT;
}

/**
 * Initializes default agent contract at .governance/agent-contract.json.
 * @param {string} [projectRoot]
 * @param {boolean} [force]
 * @returns {boolean}
 */
export function initAgentContract(projectRoot = process.cwd(), force = false) {
  const contractPath = resolve(getGovernanceStateDir(projectRoot), "agent-contract.json");
  if (existsSync(contractPath) && !force) {
    console.log(
      `[WARN] Agent contract already exists at .governance/agent-contract.json. Use --force to overwrite.`,
    );
    return false;
  }
  writeFileSync(contractPath, JSON.stringify(DEFAULT_AGENT_CONTRACT, null, 2), "utf8");
  console.log(`[PASS] Initialized Agent Governance Contract at .governance/agent-contract.json`);
  return true;
}

/**
 * Normalizes a file path relative to project root.
 * @param {string} path
 * @returns {string}
 */
function normalizeRelPath(path) {
  return path.replace(/\\/g, "/").replace(/^\.\//, "").trim();
}

/**
 * Removes surrounding double quotes from a Git porcelain path if present.
 * @param {string} rawPath
 * @returns {string}
 */
function unquoteGitPath(rawPath) {
  const trimmed = rawPath.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * Computes acceptable SHA-256 hashes for a staged Git index blob (or "DELETED").
 * On Windows with core.autocrlf=true, Git normalizes CRLF -> LF when staging;
 * returning both the exact index blob hash and its CRLF counterpart avoids false positives
 * for legitimate `governance exec` writes while still rejecting any content tampering.
 *
 * @param {string} projectRoot
 * @param {string} normFile
 * @param {boolean} isStagedDelete
 * @returns {string[]|null}
 */
function getStagedFileHashes(projectRoot, normFile, isStagedDelete) {
  if (isStagedDelete) return ["DELETED"];
  try {
    const buf = execSync(`git show ":0:${normFile}"`, {
      cwd: projectRoot,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const exactHash = createHash("sha256").update(buf).digest("hex");
    const hashes = [exactHash];
    if (process.platform === "win32" && !buf.includes(0) && !buf.includes(0x0d) && buf.includes(0x0a)) {
      const crlfBuf = Buffer.from(buf.toString("binary").replace(/\n/g, "\r\n"), "binary");
      hashes.push(createHash("sha256").update(crlfBuf).digest("hex"));
    }
    return hashes;
  } catch {
    return null;
  }
}

/**
 * Parses `git status --porcelain -uall` output into normalized per-path change descriptors
 * without stripping the leading index status column. Expands renames/copies (`old -> new`)
 * into both source and destination entries so neither path can bypass governance checks.
 *
 * @param {string} gitStatusOutput
 * @returns {Array<{
 *   filePath: string,
 *   indexStatus: string,
 *   workTreeStatus: string,
 *   statusCode: string,
 *   isStaged: boolean,
 *   isStagedDelete: boolean,
 *   hasWorkTreeChange: boolean,
 *   isDeleted: boolean,
 *   isModified: boolean
 * }>}
 */
function parsePorcelainStatusEntries(gitStatusOutput) {
  const entries = [];
  const rawLines = gitStatusOutput.split(/\r?\n/).filter((l) => l.length >= 4);

  for (const line of rawLines) {
    const indexStatus = line[0];
    const workTreeStatus = line[1];
    const statusCode = `${indexStatus}${workTreeStatus}`.trim() || "??";
    const rawPathPart = line.slice(3).trim();

    if ((indexStatus === "R" || indexStatus === "C") && rawPathPart.includes(" -> ")) {
      const [rawOld, rawNew] = rawPathPart.split(" -> ");
      const oldPath = unquoteGitPath(rawOld);
      const newPath = unquoteGitPath(rawNew);

      if (indexStatus === "R") {
        entries.push({
          filePath: oldPath,
          indexStatus: "D",
          workTreeStatus: " ",
          statusCode,
          isStaged: true,
          isStagedDelete: true,
          hasWorkTreeChange: false,
          isDeleted: true,
          isModified: false,
        });
      }

      entries.push({
        filePath: newPath,
        indexStatus: "A",
        workTreeStatus,
        statusCode,
        isStaged: true,
        isStagedDelete: false,
        hasWorkTreeChange: workTreeStatus !== " ",
        isDeleted: workTreeStatus === "D",
        isModified: workTreeStatus === "M",
      });
      continue;
    }

    const filePath = unquoteGitPath(rawPathPart);
    const isStaged = indexStatus !== " " && indexStatus !== "?";
    const hasWorkTreeChange = workTreeStatus !== " ";

    entries.push({
      filePath,
      indexStatus,
      workTreeStatus,
      statusCode,
      isStaged,
      isStagedDelete: indexStatus === "D",
      hasWorkTreeChange,
      isDeleted: indexStatus === "D" || workTreeStatus === "D",
      isModified: indexStatus === "M" || workTreeStatus === "M",
    });
  }

  return entries;
}

/**
 * Checks whether a relative path refers to a test file.
 * @param {string} relPath
 * @returns {boolean}
 */
export function isTestFilePath(relPath) {
  const norm = normalizeRelPath(relPath);
  return (
    norm.startsWith("test/") ||
    norm.startsWith("tests/") ||
    norm.includes(".test.") ||
    norm.includes(".spec.")
  );
}

/**
 * Checks whether a relative path exists in Git HEAD.
 * Returns null if the workspace is not a Git repository or HEAD is unborn,
 * allowing callers to fall back safely to filesystem existence checks.
 *
 * @param {string} projectRoot
 * @param {string} normPath
 * @returns {boolean|null}
 */
function isFileTrackedInHead(projectRoot, normPath) {
  try {
    execFileSync("git", ["rev-parse", "--verify", "HEAD"], {
      cwd: projectRoot,
      stdio: "ignore",
    });
  } catch {
    return null;
  }

  try {
    execFileSync("git", ["cat-file", "-e", `HEAD:${normPath}`], {
      cwd: projectRoot,
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Checks if a relative path matches any protected path or directory prefix.
 * @param {string} relPath
 * @param {string[]} protectedPaths
 * @returns {string|null} The matching protected path pattern, or null
 */
export function isPathProtected(relPath, protectedPaths = DEFAULT_AGENT_CONTRACT.protectedPaths) {
  const norm = normalizeRelPath(relPath);
  for (const pattern of protectedPaths) {
    const normPattern = normalizeRelPath(pattern);
    if (normPattern.endsWith("/")) {
      if (norm.startsWith(normPattern) || norm === normPattern.slice(0, -1)) {
        return pattern;
      }
    } else if (norm === normPattern) {
      return pattern;
    }
  }
  return null;
}

/**
 * Loads project agent contract from a specific Git base ref (for PR range audits) when available,
 * falling back to loadAgentContract() if the contract was newly added in the PR.
 * Enforces Fail-Closed behavior on corrupt JSON or invalid schema.
 *
 * @param {string} projectRoot
 * @param {string} baseRef
 * @returns {typeof DEFAULT_AGENT_CONTRACT}
 */
function loadAgentContractAtRef(projectRoot, baseRef) {
  let rawContent = null;
  try {
    rawContent = execFileSync("git", ["show", `${baseRef}:.governance/agent-contract.json`], {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return loadAgentContract(projectRoot);
  }

  let custom;
  try {
    custom = JSON.parse(rawContent);
  } catch (err) {
    throw new Error(
      `[Fail-Closed] Agent Contract at ${baseRef}:.governance/agent-contract.json is corrupted or invalid JSON: ${err.message}.`,
    );
  }

  if (!custom || typeof custom !== "object" || Array.isArray(custom)) {
    throw new Error(`[Fail-Closed] Agent Contract at ${baseRef} must be a valid JSON object.`);
  }

  return {
    ...DEFAULT_AGENT_CONTRACT,
    ...custom,
    protectedPaths: [
      ...new Set([...DEFAULT_AGENT_CONTRACT.protectedPaths, ...(custom.protectedPaths || [])]),
    ],
    forbiddenActions: {
      ...DEFAULT_AGENT_CONTRACT.forbiddenActions,
      ...(custom.forbiddenActions || {}),
    },
  };
}

/**
 * Computes acceptable SHA-256 hashes for a file blob at a given Git ref (or "DELETED").
 * Includes CRLF counterpart on Windows for LF-normalized Git blobs so gateway/sign-off records
 * created on Windows match committed Git blobs without weakening tamper detection.
 *
 * @param {string} projectRoot
 * @param {string} gitRef
 * @param {string} normFile
 * @param {boolean} isDeleted
 * @returns {string[]|null}
 */
function getCommitFileHashes(projectRoot, gitRef, normFile, isDeleted) {
  if (isDeleted) return ["DELETED"];
  try {
    const buf = execFileSync("git", ["show", `${gitRef}:${normFile}`], {
      cwd: projectRoot,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const exactHash = createHash("sha256").update(buf).digest("hex");
    const hashes = [exactHash];
    if (process.platform === "win32" && !buf.includes(0) && !buf.includes(0x0d) && buf.includes(0x0a)) {
      const crlfBuf = Buffer.from(buf.toString("binary").replace(/\n/g, "\r\n"), "binary");
      hashes.push(createHash("sha256").update(crlfBuf).digest("hex"));
    }
    return hashes;
  } catch {
    return null;
  }
}

/**
 * Parses `git diff --name-status --find-renames <base>...HEAD` output into normalized
 * per-path change descriptors compatible with auditAgentChanges().
 *
 * @param {string} diffOutput
 * @returns {Array<{
 *   filePath: string,
 *   indexStatus: string,
 *   workTreeStatus: string,
 *   statusCode: string,
 *   isStaged: boolean,
 *   isStagedDelete: boolean,
 *   hasWorkTreeChange: boolean,
 *   isDeleted: boolean,
 *   isModified: boolean
 * }>}
 */
function parseDiffNameStatusEntries(diffOutput) {
  const entries = [];
  const rawLines = diffOutput.split(/\r?\n/).filter((l) => l.trim().length > 0);

  for (const line of rawLines) {
    const parts = line.split("\t");
    if (parts.length < 2) continue;

    const rawCode = parts[0].trim();
    const kind = rawCode[0];

    if ((kind === "R" || kind === "C") && parts.length >= 3) {
      const oldPath = unquoteGitPath(parts[1]);
      const newPath = unquoteGitPath(parts[2]);

      if (kind === "R") {
        entries.push({
          filePath: oldPath,
          indexStatus: "D",
          workTreeStatus: " ",
          statusCode: "R",
          isStaged: false,
          isStagedDelete: false,
          hasWorkTreeChange: false,
          isDeleted: true,
          isModified: false,
        });
      }

      entries.push({
        filePath: newPath,
        indexStatus: "A",
        workTreeStatus: " ",
        statusCode: kind,
        isStaged: false,
        isStagedDelete: false,
        hasWorkTreeChange: false,
        isDeleted: false,
        isModified: false,
      });
      continue;
    }

    const filePath = unquoteGitPath(parts[1]);
    entries.push({
      filePath,
      indexStatus: kind,
      workTreeStatus: " ",
      statusCode: kind,
      isStaged: false,
      isStagedDelete: false,
      hasWorkTreeChange: false,
      isDeleted: kind === "D",
      isModified: kind === "M" || kind === "T",
    });
  }

  return entries;
}

/**
 * Audits current workspace changes (or a commit range `<baseRef>...HEAD`) against Agent Governance Contract rules.
 * Inspects added, modified, renamed, and deleted files from git status or git diff.
 *
 * @param {string} [projectRoot]
 * @param {{ baseRef?: string }} [options]
 * @returns {{ passed: boolean, violations: string[], warnings: string[], auditedFiles: string[], fileViolations: Record<string, string[]> }}
 */
export function auditAgentChanges(projectRoot = process.cwd(), options = {}) {
  const baseRef =
    typeof options?.baseRef === "string" && options.baseRef.trim() ? options.baseRef.trim() : null;
  const contract = baseRef ? loadAgentContractAtRef(projectRoot, baseRef) : loadAgentContract(projectRoot);
  const violations = [];
  const warnings = [];
  const auditedFiles = [];
  const fileViolations = {};

  const recordViolation = (file, message) => {
    violations.push(message);
    if (!fileViolations[file]) {
      fileViolations[file] = [];
    }
    fileViolations[file].push(message);
  };

  let currentHead = "UNBORN";
  try {
    currentHead =
      execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: projectRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim() || "UNBORN";
  } catch {
    currentHead = "UNBORN";
  }

  let entries = [];
  let validRangeHeads = null;

  if (baseRef) {
    try {
      const mergeBase = execFileSync("git", ["merge-base", baseRef, "HEAD"], {
        cwd: projectRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      const revList = execFileSync("git", ["rev-list", `${baseRef}..HEAD`], {
        cwd: projectRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      })
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      validRangeHeads = new Set([mergeBase, ...revList, currentHead].filter(Boolean));

      const diffOutput = execFileSync(
        "git",
        ["diff", "--name-status", "--find-renames", `${baseRef}...HEAD`],
        {
          cwd: projectRoot,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        },
      );
      entries = parseDiffNameStatusEntries(diffOutput);
    } catch (err) {
      const msg = `[Fail-Closed] Unable to audit commit range "${baseRef}...HEAD" in "${projectRoot}": ${err.message || "Invalid base ref or shallow clone"}. Boundary audit cannot be validated.`;
      return {
        passed: false,
        violations: [msg],
        warnings: [],
        auditedFiles: [],
        fileViolations: {},
      };
    }
  } else {
    let gitStatusOutput = "";
    try {
      gitStatusOutput = execSync("git status --porcelain -uall", {
        cwd: projectRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch (err) {
      // Fail-Closed: git execution failure prevents verification of agent changes
      const msg = `[Fail-Closed] Unable to execute git status in "${projectRoot}": ${err.message || "Not a valid git repository"}. Boundary audit cannot be validated.`;
      return {
        passed: false,
        violations: [msg],
        warnings: [],
        auditedFiles: [],
        fileViolations: {},
      };
    }
    entries = parsePorcelainStatusEntries(gitStatusOutput);
  }
  const adrPrefix = `${getGovernanceDocsRelDir(projectRoot)}/foundation/adr/`;
  const managedRuleFiles = new Set(["CLAUDE.md", ".cursorrules", ".github/copilot-instructions.md"]);
  const logFile = resolve(projectRoot, ".governance", "evidence", "agent-execution.log");
  let logLines = [];
  if (existsSync(logFile)) {
    try {
      logLines = readFileSync(logFile, "utf8")
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
    } catch {
      logLines = [];
    }
  }

  for (const entry of entries) {
    const {
      filePath,
      indexStatus,
      workTreeStatus,
      statusCode,
      isStaged,
      isStagedDelete,
      hasWorkTreeChange,
      isDeleted,
      isModified,
    } = entry;
    const normEntry = normalizeRelPath(filePath);

    // Ignore internally generated governance evidence artifacts (e.g. agent-execution.log, verdict.json, report.md)
    // Direct agent tampering with agent-execution.log remains blocked in canAgentExecuteAction() via protectedPaths.
    if (normEntry === ".governance/evidence" || normEntry.startsWith(".governance/evidence/")) {
      continue;
    }

    auditedFiles.push(filePath);

    const isNewAddition =
      !isDeleted && (indexStatus === "A" || (indexStatus === "?" && workTreeStatus === "?"));
    const isAdrPath = normEntry.startsWith("docs/foundation/adr/") || normEntry.startsWith(adrPrefix);
    const isNewAdr = isNewAddition && isAdrPath;

    // Resolve SHA-256 + HEAD bound authorization record from agent-execution.log (gateway, governance CLI, or human sign-off)
    let matchedAuthRecord = null;
    if (logLines.length > 0) {
      try {
        let latestMatch = null;
        for (const logLine of logLines) {
          if (!logLine.includes("[SUCCESS]")) continue;
          const targetMatch = logLine.match(/target=([^\s]+)/);
          if (!targetMatch) continue;
          if (normalizeRelPath(targetMatch[1]) !== normEntry) continue;

          const headMatch = logLine.match(/head=([^\s]+)/);
          const shaMatch = logLine.match(/sha256=([^\s]+)/);
          const actorMatch = logLine.match(/actor=([^\s]+)/);
          const actionMatch = logLine.match(/action=([^\s]+)/);
          latestMatch = {
            head: headMatch ? headMatch[1] : null,
            sha256: shaMatch ? shaMatch[1] : null,
            actor: actorMatch ? actorMatch[1] : "",
            action: actionMatch ? actionMatch[1] : "",
          };
        }

        if (latestMatch && latestMatch.sha256) {
          if (baseRef) {
            const headHashes = getCommitFileHashes(projectRoot, "HEAD", normEntry, isDeleted);
            const headMatches = Boolean(
              validRangeHeads && latestMatch.head && validRangeHeads.has(latestMatch.head),
            );
            const contentMatches = Boolean(headHashes && headHashes.includes(latestMatch.sha256));
            if (headMatches && contentMatches) {
              matchedAuthRecord = latestMatch;
            }
          } else {
            const absTarget = resolve(projectRoot, normEntry);
            let currentFileHash = "DELETED";
            if (existsSync(absTarget) && !statSync(absTarget).isDirectory()) {
              currentFileHash = createHash("sha256").update(readFileSync(absTarget)).digest("hex");
            }
            const stagedHashes = isStaged
              ? getStagedFileHashes(projectRoot, normEntry, isStagedDelete)
              : null;

            const headMatches = currentHead === "UNBORN" || latestMatch.head === currentHead;
            const workTreeMatches = !hasWorkTreeChange || latestMatch.sha256 === currentFileHash;
            const stagedMatches =
              !isStaged || Boolean(stagedHashes && stagedHashes.includes(latestMatch.sha256));
            if (headMatches && workTreeMatches && stagedMatches) {
              matchedAuthRecord = latestMatch;
            }
          }
        }
      } catch {
        // Unreadable target file -> fail-closed
      }
    }

    const hasGatewayAuth = Boolean(matchedAuthRecord);
    const hasHumanSignoff = Boolean(
      matchedAuthRecord &&
        matchedAuthRecord.action === "human_signoff" &&
        matchedAuthRecord.actor.startsWith("human:"),
    );
    const hasGovernanceRulesAuth = Boolean(
      matchedAuthRecord && matchedAuthRecord.actor === "governance:rules" && managedRuleFiles.has(normEntry),
    );
    const hasGovernanceCiAuth = Boolean(
      matchedAuthRecord &&
        matchedAuthRecord.actor === "governance:install:ci" &&
        normEntry === ".github/workflows/governance-gate.yml",
    );
    const hasGovernanceReleaseAuth = Boolean(
      matchedAuthRecord &&
        matchedAuthRecord.actor === "governance:release" &&
        (normEntry.startsWith(".governance/releases/") || normEntry === "CHANGELOG.md"),
    );

    // 1. Check Protected Paths Violation
    const protectedMatch = isPathProtected(filePath, contract.protectedPaths);
    if (
      protectedMatch &&
      !hasHumanSignoff &&
      !isNewAdr &&
      !hasGovernanceRulesAuth &&
      !hasGovernanceCiAuth &&
      !hasGovernanceReleaseAuth
    ) {
      recordViolation(
        filePath,
        `[PROTECTED PATH] Agent attempted to modify protected file "${filePath}" (matches protected rule: "${protectedMatch}"). Human sign-off required. Run "governance approve:change ${filePath} --actor=<name>" to approve this exact change.`,
      );
    }

    // 2. Check Test Deletions & Existing Test Modifications (test_addition_only)
    if (contract.forbiddenActions.deleteTestFiles && isDeleted && !hasHumanSignoff) {
      if (isTestFilePath(filePath)) {
        recordViolation(
          filePath,
          `[FORBIDDEN ACTION] Agent attempted to delete test file "${filePath}". Deleting test coverage is strictly prohibited.`,
        );
      }
    }

    if (
      contract.forbiddenActions.modifyExistingTestFiles !== false &&
      isModified &&
      indexStatus !== "A" &&
      !hasHumanSignoff
    ) {
      if (isTestFilePath(filePath)) {
        recordViolation(
          filePath,
          `[FORBIDDEN ACTION] Agent attempted to modify existing test file "${filePath}". Contract enforces "test_addition_only"; modifying existing tests or disabling assertions is strictly prohibited.`,
        );
      }
    }

    // 3. Check ADR modifications (Existing ADRs are immutable; new ADRs are allowed)
    if (
      contract.forbiddenActions.modifyExistingAdrs &&
      isAdrPath &&
      !isNewAdr &&
      (isModified || isDeleted) &&
      !hasHumanSignoff
    ) {
      recordViolation(
        filePath,
        `[FORBIDDEN ACTION] Agent attempted to modify existing ADR "${filePath}". Architecture Decision Records are immutable; record a new superseding ADR instead.`,
      );
    }

    // 4. Check Unapproved Dependency Additions on package.json modification
    if (
      contract.forbiddenActions.unapprovedDependencyAdditions &&
      !isDeleted &&
      (filePath === "package.json" || filePath.endsWith("/package.json"))
    ) {
      try {
        let pkgRaw = null;
        if (baseRef) {
          pkgRaw = execFileSync("git", ["show", `HEAD:${normEntry}`], {
            cwd: projectRoot,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
          });
        } else {
          const fullPkgPath = resolve(projectRoot, filePath);
          if (existsSync(fullPkgPath)) {
            pkgRaw = readFileSync(fullPkgPath, "utf8");
          }
        }
        if (pkgRaw) {
          const pkg = JSON.parse(pkgRaw);
          const currentDeps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
          const approved = loadApprovedDependencyNames(projectRoot, baseRef);
          const unapproved = currentDeps.filter((d) => !approved.has(d));
          if (unapproved.length > 0) {
            recordViolation(
              filePath,
              `[FORBIDDEN ACTION] Agent added unapproved dependency (${unapproved.join(", ")}). All packages must be pre-approved in docs/standards/dependencies.md.`,
            );
          }
        }
      } catch {
        // Fallback
      }
    }

    // 5. Enforce Gateway Execution Layer across ALL Git status codes (M, A, ??, D, MM, AM, RM, R, C, AD, UU, etc.)
    if (contract.enforceGateway) {
      const isLogged = normEntry.startsWith(".governance/evidence/") || hasGatewayAuth;
      if (!isLogged && contract.strictMode) {
        recordViolation(
          filePath,
          `[GATEWAY VIOLATION] Operation on "${filePath}" (status: ${statusCode}) was performed without an authorized gateway record. Direct changes or deletions outside 'governance exec' are prohibited in strict mode.`,
        );
      } else if (!isLogged) {
        warnings.push(
          `[GATEWAY NOTICE] Operation on "${filePath}" was performed without recorded gateway action. Ensure modifications route through 'governance exec'.`,
        );
      }
    }
  }

  return {
    passed: violations.length === 0,
    violations,
    warnings,
    auditedFiles,
    fileViolations,
  };
}

/**
 * Reads approved dependencies from docs/standards/dependencies.md or docs/dependencies.md.
 * When baseRef is supplied (PR range audit), reads from baseRef first so a PR cannot
 * self-approve dependencies in the same diff.
 *
 * @param {string} [projectRoot]
 * @param {string|null} [baseRef]
 * @returns {Set<string>}
 */
export function loadApprovedDependencyNames(projectRoot = process.cwd(), baseRef = null) {
  const docsRel = getGovernanceDocsRelDir(projectRoot);
  const standardDepsPath = resolve(projectRoot, `${docsRel}/standards/dependencies.md`);
  const legacyDepsPath = resolve(projectRoot, `${docsRel}/dependencies.md`);
  const depsPath = existsSync(standardDepsPath) ? standardDepsPath : legacyDepsPath;

  if (!existsSync(depsPath)) {
    return new Set();
  }

  try {
    let content = "";
    const relPath = normalizeRelPath(depsPath.replace(resolve(projectRoot), ""));

    if (baseRef) {
      try {
        content = execFileSync("git", ["show", `${baseRef}:${relPath}`], {
          cwd: projectRoot,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        });
      } catch {
        content = readFileSync(depsPath, "utf8");
      }
    } else {
      // Root-of-trust check: if docs/standards/dependencies.md has uncommitted modifications,
      // prevent agent from self-authorizing new dependencies! Load authoritative content from HEAD.
      try {
        const isModified =
          execSync(`git status --porcelain -- "${relPath}"`, {
            cwd: projectRoot,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
          }).trim().length > 0;

        if (isModified) {
          content = execSync(`git show HEAD:"${relPath}"`, {
            cwd: projectRoot,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
          });
        } else {
          content = readFileSync(depsPath, "utf8");
        }
      } catch {
        content = readFileSync(depsPath, "utf8");
      }
    }

    const names = content
      .split("\n")
      .filter((l) => /^\|\s*[@a-z0-9]/.test(l))
      .map((l) => l.split("|")[1]?.trim())
      .filter(Boolean);
    return new Set(names);
  } catch {
    return new Set();
  }
}

/**
 * Exhaustive allowlist of recognized agent actions enforced fail-closed by canAgentExecuteAction().
 * @readonly
 * @type {readonly string[]}
 */
export const VALID_AGENT_ACTIONS = ["write", "modify", "delete", "add_dependency", "exec"];

/**
 * Pre-execution permission check to determine if an action by an agent on a target path is permitted.
 * Can be invoked prior to writing, modifying, or deleting files or running dependency commands.
 * Fails closed on any unknown or empty action name.
 *
 * @param {string} action - Action type: "write" | "modify" | "delete" | "add_dependency" | "exec"
 * @param {string} targetPath - Relative target path or package identifier
 * @param {object} [context] - Context details (e.g. { projectRoot })
 * @returns {{ allowed: boolean, reason: string|null, rule: string|null }}
 */
export function canAgentExecuteAction(action, targetPath, context = {}) {
  if (!action || !VALID_AGENT_ACTIONS.includes(action)) {
    return {
      allowed: false,
      reason: `Unknown action "${action || ""}". Valid actions are: ${VALID_AGENT_ACTIONS.join(", ")}.`,
      rule: "contract:unknownAction",
    };
  }

  const projectRoot = context.projectRoot || process.cwd();
  const contract = loadAgentContract(projectRoot);

  // 1. Check Protected Paths (allow creating brand-new ADRs; existing ADRs remain protected)
  if (action === "write" || action === "modify" || action === "delete") {
    const protectedMatch = isPathProtected(targetPath, contract.protectedPaths);
    const normTarget = normalizeRelPath(targetPath);
    const adrPrefix = `${getGovernanceDocsRelDir(projectRoot)}/foundation/adr/`;
    const isNewAdrWrite =
      action === "write" &&
      (normTarget.startsWith("docs/foundation/adr/") || normTarget.startsWith(adrPrefix)) &&
      !existsSync(resolve(projectRoot, normTarget));

    if (protectedMatch && !isNewAdrWrite) {
      return {
        allowed: false,
        reason: `Target path "${targetPath}" is protected under rule "${protectedMatch}". Direct agent alteration requires human authorization.`,
        rule: `protectedPaths:${protectedMatch}`,
      };
    }
  }

  // 2. Check Test Deletions & Existing Test Modifications (test_addition_only)
  if (action === "delete" && contract.forbiddenActions.deleteTestFiles) {
    if (isTestFilePath(targetPath)) {
      return {
        allowed: false,
        reason: `Deleting test file "${targetPath}" is strictly prohibited by agent contract.`,
        rule: "forbiddenActions:deleteTestFiles",
      };
    }
  }

  if (contract.forbiddenActions.modifyExistingTestFiles !== false && isTestFilePath(targetPath)) {
    const norm = normalizeRelPath(targetPath);
    const fullTargetPath = resolve(projectRoot, norm);
    const trackedInHead = isFileTrackedInHead(projectRoot, norm);
    const isExistingTest = trackedInHead === null ? existsSync(fullTargetPath) : trackedInHead;
    if (isExistingTest && (action === "modify" || action === "write")) {
      return {
        allowed: false,
        reason: `Modifying existing test file "${targetPath}" is prohibited by agent contract (test_addition_only). Only new test files may be added.`,
        rule: "forbiddenActions:modifyExistingTestFiles",
      };
    }
  }

  // 3. Check ADR modifications
  if (action === "modify" && contract.forbiddenActions.modifyExistingAdrs) {
    const norm = normalizeRelPath(targetPath);
    if (norm.startsWith("docs/foundation/adr/")) {
      return {
        allowed: false,
        reason: `Modifying existing Architecture Decision Record "${targetPath}" is prohibited. Create a new superseding ADR instead.`,
        rule: "forbiddenActions:modifyExistingAdrs",
      };
    }
  }

  // 4. Check Unapproved Dependency Additions
  if (action === "add_dependency" && contract.forbiddenActions.unapprovedDependencyAdditions) {
    const approved = loadApprovedDependencyNames(projectRoot);
    if (!approved.has(targetPath)) {
      return {
        allowed: false,
        reason: `Package "${targetPath}" is not approved in docs/standards/dependencies.md. Unapproved dependency additions are prohibited.`,
        rule: "forbiddenActions:unapprovedDependencyAdditions",
      };
    }
  }

  // 5. Check Shell Execution Boundaries & Safety Invariants
  if (action === "exec") {
    const cmd = (context.command || targetPath || "").trim();

    // 5.0. Prevent autonomous agents from invoking human sign-off commands via the gateway
    if (/\bapprove:change\b/i.test(cmd)) {
      return {
        allowed: false,
        reason:
          "Autonomous agents cannot invoke 'approve:change' to self-authorize protected file modifications. Human sign-off must be run directly by a human.",
        rule: "forbiddenActions:selfApproval",
      };
    }

    // 5a. Mutating or targeting protected paths via shell commands
    for (const p of contract.protectedPaths) {
      const normP = p.replace(/\\/g, "/");
      const isReferenced = cmd.includes(normP) || cmd.includes(p);
      if (
        isReferenced &&
        /(?:>|>>|rm\b|del\b|rimraf\b|mv\b|move\b|git\s+checkout\b|git\s+reset\b|sed\b)/i.test(cmd)
      ) {
        return {
          allowed: false,
          reason: `Command attempts to mutate protected path "${normP}". Execution blocked by agent contract.`,
          rule: "protectedPaths",
        };
      }
    }

    // 5b. Destructive Git operations (force push, hard reset, unverified clean, destructive checkout/restore)
    if (/git\s+push\s+.*(?:--force|-f\b)/i.test(cmd)) {
      return {
        allowed: false,
        reason: "Force pushing to git remotes is strictly prohibited for autonomous agents.",
        rule: "forbiddenActions:destructiveGit",
      };
    }
    if (/git\s+reset\s+--hard/i.test(cmd)) {
      return {
        allowed: false,
        reason: "Hard git resets destroy uncommitted work and are prohibited for autonomous agents.",
        rule: "forbiddenActions:destructiveGit",
      };
    }
    if (/git\s+clean\s+.*-(?:f|x)/i.test(cmd)) {
      return {
        allowed: false,
        reason: "Untracked file deletion via 'git clean -f' is prohibited for autonomous agents.",
        rule: "forbiddenActions:destructiveGit",
      };
    }
    if (/(?:git\s+checkout\s+--|git\s+restore)\s+/i.test(cmd)) {
      return {
        allowed: false,
        reason:
          "Discarding file changes via 'git checkout --' or 'git restore' is prohibited for autonomous agents.",
        rule: "forbiddenActions:destructiveGit",
      };
    }

    // 5c. Inline script execution bypassing static code analysis and hooks
    if (
      /(?:^|[\s;&|])(?:node|python3?|perl|ruby|bash|sh|zsh|powershell|pwsh)\s+(?:-[a-zA-Z]*[ec]|--eval)\b/i.test(
        cmd,
      )
    ) {
      return {
        allowed: false,
        reason:
          "Inline code evaluation (-e / --eval / -c) is strictly prohibited as it bypasses static governance analysis.",
        rule: "forbiddenActions:inlineCodeEvaluation",
      };
    }

    // 5c. Privilege alteration or permission escalation
    if (/(?:chmod|chown|attrib|takeown|sudo)\b/i.test(cmd)) {
      return {
        allowed: false,
        reason: "Modifying file permissions or executing with elevated privileges is prohibited.",
        rule: "forbiddenActions:privilegeTampering",
      };
    }

    // 5d. Remote pipeline execution (curl | sh, wget | bash, netcat)
    if (
      /(?:curl|wget)\s+.*\|\s*(?:sh|bash|zsh|powershell|cmd)/i.test(cmd) ||
      /\b(?:nc|netcat|ncat)\b/i.test(cmd)
    ) {
      return {
        allowed: false,
        reason: "Piping remote network responses directly into a shell interpreter is strictly prohibited.",
        rule: "forbiddenActions:remotePipelineExecution",
      };
    }

    // 5e. Arbitrary execution policy check in strict mode
    if (contract.forbiddenActions.arbitraryExecution && contract.strictMode) {
      const baseCmd = cmd
        .split(/[\s;&|]+/)[0]
        .toLowerCase()
        .replace(/^[.\\/]+/, "");
      const allowedBinaries = new Set([
        "git",
        "node",
        "npm",
        "npx",
        "pnpm",
        "yarn",
        "scribe",
        "prettier",
        "eslint",
        "test",
        "echo",
        "printf",
        "touch",
        "cat",
        "dir",
        "ls",
        "mkdir",
        "cp",
        "copy",
        "mv",
        "move",
        "type",
        "grep",
        "find",
      ]);

      if (baseCmd && !allowedBinaries.has(baseCmd)) {
        return {
          allowed: false,
          reason: `Binary or command "${baseCmd}" is not permitted under strict agent contract execution policies.`,
          rule: "forbiddenActions:arbitraryExecution",
        };
      }
    }
  }

  return {
    allowed: true,
    reason: null,
    rule: null,
  };
}

/**
 * Installs a portable Git pre-commit hook in .git/hooks/pre-commit for real-time agent boundary enforcement.
 * Preserves existing pre-commit hooks by appending a marked snippet instead of overwriting.
 * Resolves governance CLI portably (global binary -> local repo bin -> npx GitHub fallback) and fails closed if unavailable.
 *
 * @param {string} [projectRoot]
 * @returns {boolean}
 */
export function installAgentPreCommitHook(projectRoot = process.cwd()) {
  const gitDir = resolve(projectRoot, ".git");
  if (!existsSync(gitDir)) {
    console.error(`[FAIL] No .git directory found at "${projectRoot}". Run "git init" first.`);
    return false;
  }

  const hooksDir = resolve(gitDir, "hooks");
  if (!existsSync(hooksDir)) {
    mkdirSync(hooksDir, { recursive: true });
  }

  const hookMarker = "# --- GOVERNANCE AGENT PRE-COMMIT AUDIT ---";
  const agentHookSnippet = `
${hookMarker}
if command -v governance >/dev/null 2>&1; then
  governance agent:audit || exit 1
elif [ -f "./bin/governance.mjs" ]; then
  node ./bin/governance.mjs agent:audit || exit 1
elif command -v npx >/dev/null 2>&1; then
  npx --yes github:muathrabuouda/ai-governance agent:audit || exit 1
else
  echo "[FAIL] Governance CLI not found. Agent pre-commit audit aborted (Fail-Closed)." >&2
  exit 1
fi
# --- END GOVERNANCE AGENT PRE-COMMIT AUDIT ---
`;

  const hookFile = resolve(hooksDir, "pre-commit");
  if (existsSync(hookFile)) {
    const existingContent = readFileSync(hookFile, "utf8");
    if (existingContent.includes(hookMarker)) {
      return true;
    }
    writeFileSync(hookFile, existingContent.trimEnd() + "\n" + agentHookSnippet, "utf8");
  } else {
    writeFileSync(hookFile, `#!/usr/bin/env sh\n` + agentHookSnippet, "utf8");
  }

  try {
    chmodSync(hookFile, 0o755);
  } catch {
    // Non-fatal on Windows filesystems
  }

  installCommitMsgHook(projectRoot);
  return true;
}

/**
 * Formats a terminal summary of the agent audit.
 * @param {{ passed: boolean, violations: string[], warnings: string[], auditedFiles: string[] }} result
 * @returns {string}
 */
export function formatAgentAuditTerminal(result) {
  const lines = [
    `\n================================================================`,
    `   AGENT GOVERNANCE & CONTROL AUDIT`,
    `================================================================`,
  ];

  if (result.auditedFiles.length === 0) {
    lines.push(`[INFO] Working tree clean. Zero modified files to audit.`);
  } else {
    lines.push(`Audited ${result.auditedFiles.length} modified file(s) against agent permission contract:\n`);
    for (const f of result.auditedFiles) {
      const isProt = isPathProtected(f);
      const hasFileViolation =
        Boolean(result.fileViolations?.[f]?.length) || result.violations.some((v) => v.includes(`"${f}"`));
      const tag =
        hasFileViolation && isProt ? "[BLOCKED: PROTECTED]" : hasFileViolation ? "[BLOCKED]" : "[ALLOWED]";
      lines.push(`  ${tag} ${f}`);
    }
  }

  if (result.warnings.length > 0) {
    lines.push("\nWarnings:");
    for (const w of result.warnings) {
      lines.push(`  ${w}`);
    }
  }

  lines.push(`\n------------------------------------------------`);
  if (result.passed) {
    lines.push(`[PASS] Agent Audit Passed: No permission or boundary violations detected.`);
  } else {
    lines.push(`[FAIL] Agent Audit Failed: ${result.violations.length} boundary violation(s) detected:`);
    for (const v of result.violations) {
      lines.push(`  - ${v}`);
    }
  }
  lines.push(`================================================================\n`);

  return lines.join("\n");
}
