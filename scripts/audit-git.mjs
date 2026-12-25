/**
 * Governance Git Governance & Conventional Commit Auditor
 * Validates commit messages and git repository hygiene against strict engineering standards.
 *
 * @copyright 2026 Muath R Abu Ouda <muathrabuouda@hotmail.com>
 * @license MIT
 */

import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GateStatus, loadPolicy } from "./policy-engine.mjs";
import { runRefactorCheck, formatRefactorCheckTerminal } from "./refactor-guard.mjs";

const CONVENTIONAL_TYPES = [
  "feat",
  "fix",
  "docs",
  "style",
  "refactor",
  "perf",
  "test",
  "build",
  "ci",
  "chore",
  "revert",
];

const COMMIT_REGEX = new RegExp(`^(${CONVENTIONAL_TYPES.join("|")})(\\([a-z0-9_-]+\\))?: [a-z0-9].{0,99}$`);

/**
 * Validates a single commit message.
 * @param {string} message Commit subject line
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateCommitMessage(message) {
  const errors = [];
  const trimmed = message.trim();

  if (!trimmed) {
    errors.push("Commit message cannot be empty.");
    return { valid: false, errors };
  }

  const [subject] = trimmed.split("\n");

  if (subject.length > 100) {
    errors.push(`Subject line is ${subject.length} characters (maximum allowed is 100).`);
  }

  if (subject.endsWith(".")) {
    errors.push("Subject line must not end with a period.");
  }

  if (!COMMIT_REGEX.test(subject)) {
    const headerMatch = subject.match(/^([A-Za-z]+)(?:\(([^)]*)\))?:\s*(.*)$/);
    if (headerMatch) {
      const [, rawType, rawScope, rawDesc] = headerMatch;
      if (!CONVENTIONAL_TYPES.includes(rawType)) {
        errors.push(`Unknown commit type "${rawType}". Allowed types: ${CONVENTIONAL_TYPES.join(", ")}.`);
      }
      if (rawScope !== undefined && !/^[a-z0-9_-]+$/.test(rawScope)) {
        errors.push(
          `Scope "(${rawScope})" must use only lower-case letters, digits, hyphens, or underscores.`,
        );
      }
      if (!rawDesc) {
        errors.push("Commit description cannot be empty.");
      } else if (!/^[a-z0-9]/.test(rawDesc)) {
        errors.push("Description must start with a lower-case letter or digit.");
      }
    }

    if (errors.length === 0) {
      errors.push(
        `Subject does not match Conventional Commits format "<type>(<scope>): <description>". Allowed types: ${CONVENTIONAL_TYPES.join(", ")}`,
      );
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Runs Git audit across commits and repository state.
 * Audits feature branch commits against main/master, or recent commits on the current branch.
 * Accurately reports SKIPPED when outside a git repository or when zero commits exist.
 * @param {string} [targetDir]
 * @param {number} [fallbackLimit]
 * @returns {{ passed: boolean, status: string, total: number, failed: number, message: string }}
 */
export function runGitAudit(targetDir = process.cwd(), fallbackLimit = 10) {
  let inGitRepo = false;
  try {
    execSync("git rev-parse --is-inside-work-tree", { cwd: targetDir, stdio: "ignore" });
    inGitRepo = true;
  } catch {
    inGitRepo = false;
  }

  if (!inGitRepo) {
    console.log("[INFO] SKIPPED: Git repository not detected in target workspace.");
    return {
      passed: true,
      status: GateStatus.NOT_CONFIGURED,
      total: 0,
      failed: 0,
      message: "Git repository not detected",
    };
  }

  let gitArgs = "";
  let auditScope = "";

  try {
    const branch = execSync("git rev-parse --abbrev-ref HEAD", {
      cwd: targetDir,
      encoding: "utf8",
    }).trim();

    let baseRef = null;
    try {
      execSync("git rev-parse --verify origin/main", { cwd: targetDir, stdio: "ignore" });
      baseRef = "origin/main";
    } catch {
      try {
        execSync("git rev-parse --verify origin/master", { cwd: targetDir, stdio: "ignore" });
        baseRef = "origin/master";
      } catch {
        // base not found
      }
    }

    const ghBaseRef = process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : null;
    let sinceCommit = null;
    try {
      const policy = loadPolicy(targetDir);
      const configuredSince = policy?.gates?.git_audit?.since_commit;
      if (typeof configuredSince === "string" && configuredSince.trim()) {
        execSync(`git merge-base --is-ancestor "${configuredSince.trim()}" HEAD`, {
          cwd: targetDir,
          stdio: "ignore",
        });
        sinceCommit = configuredSince.trim();
      }
    } catch {
      sinceCommit = null;
    }

    if (ghBaseRef) {
      try {
        execSync(`git rev-parse --verify "${ghBaseRef}"`, { cwd: targetDir, stdio: "ignore" });
        gitArgs = `${ghBaseRef}..HEAD`;
        auditScope = `pull request commits against ${ghBaseRef}`;
      } catch {
        gitArgs = sinceCommit ? `${sinceCommit}..HEAD` : `-n ${fallbackLimit}`;
        auditScope = sinceCommit
          ? `commits since baseline ${sinceCommit}`
          : `last ${fallbackLimit} commits on branch "${branch}"`;
      }
    } else if (baseRef && branch !== "main" && branch !== "master" && branch !== "HEAD") {
      gitArgs = `${baseRef}..HEAD`;
      auditScope = `branch "${branch}" commits against ${baseRef}`;
    } else if (sinceCommit) {
      gitArgs = `${sinceCommit}..HEAD`;
      auditScope = `commits since baseline ${sinceCommit} on branch "${branch}"`;
    } else {
      gitArgs = `-n ${fallbackLimit}`;
      auditScope = `last ${fallbackLimit} commits on branch "${branch}"`;
    }
  } catch {
    gitArgs = `-n ${fallbackLimit}`;
    auditScope = `last ${fallbackLimit} commits`;
  }

  console.log(`Auditing ${auditScope} for Conventional Commit compliance...\n`);

  let commitLog = "";
  try {
    commitLog = execSync(`git log ${gitArgs} --pretty=format:"%h%x09%s"`, {
      cwd: targetDir,
      encoding: "utf8",
    });
  } catch {
    console.log("[INFO] SKIPPED: No git commits found in target workspace.");
    return {
      passed: true,
      status: GateStatus.SKIPPED,
      total: 0,
      failed: 0,
      message: "Zero commits found in audited range",
    };
  }

  const commits = commitLog
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  if (commits.length === 0) {
    console.log("[INFO] SKIPPED: Zero commits found in the audited range.");
    return {
      passed: true,
      status: GateStatus.SKIPPED,
      total: 0,
      failed: 0,
      message: "Zero commits found in audited range",
    };
  }

  let failedCount = 0;

  for (const line of commits) {
    const [hash, ...rest] = line.split("\t");
    const subject = rest.join("\t");

    const result = validateCommitMessage(subject);
    if (result.valid) {
      console.log(`[PASS] ${hash} — ${subject}`);
    } else {
      failedCount++;
      console.error(`[FAIL] ${hash} — ${subject}`);
      for (const err of result.errors) {
        console.error(`       -> ${err}`);
      }
    }
  }

  console.log("\n------------------------------------------------");
  if (failedCount === 0) {
    console.log(`Git Audit Passed: ${commits.length} commits verified.`);
    return {
      passed: true,
      status: GateStatus.PASSED,
      total: commits.length,
      failed: 0,
      message: `${commits.length} commits verified against Conventional Commits`,
    };
  } else {
    console.error(`Git Audit Failed: ${failedCount} of ${commits.length} commits violate standards.`);
    return {
      passed: false,
      status: GateStatus.FAILED,
      total: commits.length,
      failed: failedCount,
      message: `${failedCount} of ${commits.length} commits violate Conventional Commit standards`,
    };
  }
}

// CLI Execution entry
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const cliArgs = process.argv.slice(2);
  const msgFileArg = cliArgs.find((a) => a.startsWith("--message-file="));
  const positional = cliArgs.filter((a) => !a.startsWith("-"));
  const targetDir = positional[0] ? resolve(positional[0]) : process.cwd();

  if (msgFileArg) {
    const rawMsgPath = msgFileArg.slice("--message-file=".length).trim();
    const resolvedMsgPath = resolve(targetDir, rawMsgPath);
    if (!existsSync(resolvedMsgPath)) {
      console.error(`[FAIL] Commit message file not found: ${resolvedMsgPath}`);
      process.exit(1);
    }
    const rawMessage = readFileSync(resolvedMsgPath, "utf8");
    const cleanedMessage = rawMessage
      .split(/\r?\n/)
      .filter((line) => !line.trimStart().startsWith("#"))
      .join("\n")
      .trim();

    const check = validateCommitMessage(cleanedMessage);
    const subject = cleanedMessage.split(/\r?\n/)[0] || "(empty)";
    if (!check.valid) {
      console.error(`[FAIL] Commit message rejected: "${subject}"`);
      for (const err of check.errors) {
        console.error(`       -> ${err}`);
      }
      process.exit(1);
    }
    console.log(`[PASS] Commit message valid: ${subject}`);

    // Automatically enforce refactor:check when commit type is "refactor"
    if (/^refactor(?:\([^)]*\))?:/i.test(subject)) {
      const refCheck = runRefactorCheck(targetDir);
      if (!refCheck.passed) {
        console.error(formatRefactorCheckTerminal(refCheck));
        process.exit(1);
      }
      console.log(`[PASS] Refactor behavior guard passed.`);
    }

    process.exit(0);
  }

  const result = runGitAudit(targetDir);
  process.exit(result.status === GateStatus.FAILED ? 1 : 0);
}
