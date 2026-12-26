#!/usr/bin/env node

/**
 * Governance CLI Entrypoint
 * The AI-Native Software Engineering & Verification Platform
 * "No code without proof"
 *
 * @copyright 2026 Muath R Abu Ouda <muathrabuouda@hotmail.com>
 * @license MIT
 */

import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  initDocs,
  addStory,
  addAdr,
  listAdrs,
  getStatus,
  addThreatModel,
  generateAgentRules,
  verifyAgentRulesIntegrity,
  verifyCiGateIntegrity,
  auditCiWorkflowPinning,
  installGitHooks,
  installCiWorkflow,
} from "../scripts/scaffold.mjs";
import { detectStacks, runStage } from "../scripts/stack-runner.mjs";
import {
  verifyCriteriaIntegrity,
  verifyThreatModelCoverage,
  auditAdrFiles,
  approveSpec,
  rebaselineSpec,
  deprecateStory,
  resolveStrictEnforcement,
} from "../scripts/state-guardian.mjs";
import { loadPolicy, evaluateGate, GateStatus } from "../scripts/policy-engine.mjs";
import {
  generateVerdict,
  loadLatestVerdict,
  formatVerdictTerminal,
  signVerdict,
  verifyVerdictIntegrity,
  registerAuthorizedApprover,
} from "../scripts/verdict-engine.mjs";
import {
  buildTraceabilityMatrix,
  formatTraceabilityTerminal,
  parseTestRunnerOutput,
  parseTestSummaryCount,
  auditActiveStoryCriteriaVerification,
  saveExecutionTestReport,
} from "../scripts/traceability.mjs";
import {
  auditAgentChanges,
  formatAgentAuditTerminal,
  initAgentContract,
  canAgentExecuteAction,
  installAgentPreCommitHook,
} from "../scripts/agent-control.mjs";
import {
  interceptShellCommand,
  executeAgentAction,
  getAgentExecutionHistory,
  formatArgvForDisplay,
  approveProtectedChange,
} from "../scripts/gateway.mjs";
import {
  computeNextTag,
  auditRepositoryTags,
  createSignedUgaritTag,
  pruneLegacyTags,
  getAllGitTags,
  parseUgaritVersion,
} from "../scripts/tag-manager.mjs";
import {
  runMutationTesting,
  formatMutationTerminal,
  loadLatestMutationReport,
} from "../scripts/mutation-engine.mjs";
import {
  extractNfrBudgets,
  runBenchmarks,
  formatBenchTerminal,
  loadLatestBenchReport,
} from "../scripts/bench-engine.mjs";
import {
  runRefactorCheck,
  formatRefactorCheckTerminal,
  scaffoldCharacterizationTest,
} from "../scripts/refactor-guard.mjs";
import { runI18nAudit, formatI18nTerminal } from "../scripts/i18n-audit.mjs";
import {
  createGovernedRelease,
  verifyGovernedRelease,
  formatReleaseTerminal,
  formatReleaseVerifyTerminal,
} from "../scripts/release-manager.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, "..");
const pkg = JSON.parse(readFileSync(resolve(rootDir, "package.json"), "utf8"));

const [, , command, ...args] = process.argv;

/**
 * Validates that every CLI flag argument (starting with "-") belongs to the command's
 * explicitly supported options. Rejects unknown flags fail-closed so typos or stray flags
 * are never silently concatenated into signer names, titles, or reasons.
 *
 * @param {string} cmdName
 * @param {string[]} cmdArgs
 * @param {{ exact?: string[], prefixes?: string[] }} [allowed]
 */
function assertAllowedFlags(cmdName, cmdArgs, { exact = [], prefixes = [] } = {}) {
  for (const arg of cmdArgs) {
    if (!arg.startsWith("-") || arg === "-") continue;
    if (arg === "--") break;
    if (exact.includes(arg)) continue;
    if (prefixes.some((prefix) => arg.startsWith(prefix))) continue;
    console.error(`[ERROR] Unknown option "${arg}" for ${cmdName}`);
    process.exit(1);
  }
}

const COMMANDS = {
  // Scaffolding & Decisions
  init: {
    description: "Initialize 3-pillar methodology docs in target project: governance init [title] [--force]",
    action: () => {
      assertAllowedFlags("init", args, { exact: ["--force", "-f"] });
      const isForce = args.includes("--force") || args.includes("-f");
      const filteredArgs = args.filter((a) => a !== "--force" && a !== "-f");
      const title = filteredArgs.join(" ") || "New Project";
      initDocs(title, undefined, isForce);
    },
  },
  status: {
    description: "Show project governance status (ADRs, Stories, Rules, Verification)",
    action: () => {
      assertAllowedFlags("status", args);
      getStatus();
    },
  },
  "new:adr": {
    description: "Record a new Architecture Decision Record: governance new:adr <title>",
    action: () => {
      assertAllowedFlags("new:adr", args);
      const title = args.join(" ");
      if (!title) {
        console.error("Usage: governance new:adr <title>");
        process.exit(1);
      }
      if (!addAdr(title)) {
        process.exit(1);
      }
    },
  },
  "list:adr": {
    description: "List all Architecture Decision Records and their statuses",
    action: () => {
      assertAllowedFlags("list:adr", args);
      listAdrs();
    },
  },
  "new:story": {
    description: "Scaffold a new story with acceptance criteria: governance new:story <number> <title>",
    action: () => {
      assertAllowedFlags("new:story", args);
      const [num, ...titleParts] = args;
      if (!num || titleParts.length === 0) {
        console.error("Usage: governance new:story <number> <title>");
        process.exit(1);
      }
      if (!addStory(num, titleParts.join(" "))) {
        process.exit(1);
      }
    },
  },
  "new:threat": {
    description: "Create a one-page threat model: governance new:threat <story-number> [title]",
    action: () => {
      assertAllowedFlags("new:threat", args);
      const [num, ...titleParts] = args;
      if (!num) {
        console.error("Usage: governance new:threat <story-number> [title]");
        process.exit(1);
      }
      if (!addThreatModel(num, titleParts.join(" ") || undefined)) {
        process.exit(1);
      }
    },
  },
  rules: {
    description: "Generate agent instructions (.cursorrules, CLAUDE.md, Copilot)",
    action: () => {
      assertAllowedFlags("rules", args);
      generateAgentRules();
    },
  },
  "approve:spec": {
    description:
      "Formally approve and lock Acceptance Criteria: governance approve:spec [signer-name] [--prune] [--actor=<name>]",
    action: () => {
      assertAllowedFlags("approve:spec", args, { exact: ["--prune"], prefixes: ["--actor="] });
      const isPrune = args.includes("--prune");
      const actorFlag = args.find((a) => a.startsWith("--actor="));
      const actor = actorFlag ? actorFlag.replace("--actor=", "").trim() : undefined;
      const filtered = args.filter((a) => a !== "--prune" && !a.startsWith("--actor="));
      const signer = filtered.join(" ") || "Engineer";
      if (!approveSpec(signer, { prune: isPrune, actor }, process.cwd())) {
        process.exit(1);
      }
    },
  },
  "spec:rebaseline": {
    description:
      "Establish a migration baseline anchor for historical specification locks: governance spec:rebaseline [reason] [--author=<name>]",
    action: () => {
      assertAllowedFlags("spec:rebaseline", args, { prefixes: ["--author="] });
      const authorFlag = args.find((a) => a.startsWith("--author="));
      const author = authorFlag ? authorFlag.replace("--author=", "").trim() : undefined;
      const filtered = args.filter((a) => !a.startsWith("--author="));
      const reason =
        filtered.join(" ") ||
        "Migration baseline: establishing cryptographic root of trust for legacy blocks";
      rebaselineSpec(author, reason, {}, process.cwd());
    },
  },
  "rebaseline:spec": {
    description: "Alias for spec:rebaseline",
    action: () => {
      assertAllowedFlags("rebaseline:spec", args, { prefixes: ["--author="] });
      const authorFlag = args.find((a) => a.startsWith("--author="));
      const author = authorFlag ? authorFlag.replace("--author=", "").trim() : undefined;
      const filtered = args.filter((a) => !a.startsWith("--author="));
      const reason =
        filtered.join(" ") ||
        "Migration baseline: establishing cryptographic root of trust for legacy blocks";
      rebaselineSpec(author, reason, {}, process.cwd());
    },
  },
  "lock:criteria": {
    description: "Alias for approve:spec",
    action: () => {
      assertAllowedFlags("lock:criteria", args, { exact: ["--prune"], prefixes: ["--actor="] });
      const isPrune = args.includes("--prune");
      const actorFlag = args.find((a) => a.startsWith("--actor="));
      const actor = actorFlag ? actorFlag.replace("--actor=", "").trim() : undefined;
      const filtered = args.filter((a) => a !== "--prune" && !a.startsWith("--actor="));
      const signer = filtered.join(" ") || "Engineer";
      if (!approveSpec(signer, { prune: isPrune, actor }, process.cwd())) {
        process.exit(1);
      }
    },
  },
  "deprecate:story": {
    description:
      "Formally deprecate an existing story: governance deprecate:story <number> [reason] [--author=<name>] [--superseded-by=<id>]",
    action: () => {
      assertAllowedFlags("deprecate:story", args, { prefixes: ["--author=", "--superseded-by="] });
      const filtered = args.filter((a) => !a.startsWith("--author=") && !a.startsWith("--superseded-by="));
      const [storyNum, ...reasonParts] = filtered;
      const authorFlag = args.find((a) => a.startsWith("--author="));
      const supersededFlag = args.find((a) => a.startsWith("--superseded-by="));
      const author = authorFlag ? authorFlag.replace("--author=", "") : "Engineer";
      const supersededBy = supersededFlag ? supersededFlag.replace("--superseded-by=", "") : null;
      if (!storyNum) {
        console.error(
          "Usage: governance deprecate:story <number> [reason] [--author=<name>] [--superseded-by=<id>]",
        );
        process.exit(1);
      }
      deprecateStory(storyNum, reasonParts.join(" ") || "Deprecated by engineer", author, process.cwd(), {
        supersededBy,
      });
    },
  },
  "install:hooks": {
    description: "Install Git pre-commit enforcement hooks in current repository",
    action: () => {
      assertAllowedFlags("install:hooks", args);
      installGitHooks();
    },
  },
  "install:ci": {
    description: "Generate GitHub Actions CI/CD verification gate: governance install:ci [--force]",
    action: () => {
      assertAllowedFlags("install:ci", args, { exact: ["--force", "-f"] });
      const isForce = args.includes("--force") || args.includes("-f");
      installCiWorkflow(process.cwd(), isForce);
    },
  },

  // Verification & Engineering Gates
  check: {
    description:
      "Run complete policy-driven verification pipeline across all detected project stacks: governance check [--profile=strict|standard|lenient] [--strict] [--fail-on-review]",
    action: () => {
      assertAllowedFlags("check", args, {
        exact: ["--strict", "--fail-on-review"],
        prefixes: ["--profile="],
      });
      const hasStrictFlag = args.includes("--strict");
      const failOnReview = args.includes("--fail-on-review");
      const profileArg = args.find((a) => a.startsWith("--profile="));
      const explicitProfile = profileArg ? profileArg.replace("--profile=", "").trim() : undefined;
      if (hasStrictFlag && explicitProfile && explicitProfile !== "strict") {
        console.error(
          `[ERROR] Conflicting options: --strict cannot be combined with --profile=${explicitProfile}`,
        );
        process.exit(1);
      }
      const profileOverride = hasStrictFlag ? "strict" : explicitProfile;

      console.log(`\n================================================================`);
      console.log(`   GOVERNANCE VERIFICATION PIPELINE`);
      console.log(`   Target Workspace: ${process.cwd()}`);
      console.log(`================================================================`);

      let policy;
      try {
        policy = loadPolicy(process.cwd(), profileOverride);
      } catch (err) {
        console.error(`\n[FAIL] Policy Error (Fail-Closed): ${err.message}`);
        process.exit(1);
      }
      const stacks = detectStacks(process.cwd());
      console.log(`[INFO] Active Policy Profile: ${policy.profile} (${policy.profileDescription})`);
      console.log(`[INFO] Detected Stacks: ${stacks.map((s) => s.name).join(" + ")}`);

      const startTime = Date.now();
      const gateResults = [];
      let failed = false;

      // 1. Acceptance Criteria Integrity Gate (Spec Lock)
      console.log("\n[STAGE 1/9] Verifying Specification & Acceptance Criteria Integrity...");
      const isStrict = resolveStrictEnforcement(process.cwd(), {
        strict: profileOverride
          ? profileOverride === "strict"
          : policy.profile === "strict" || Boolean(policy.strictKeyEnforcement)
            ? true
            : undefined,
      });
      const criteriaCheck = verifyCriteriaIntegrity(process.cwd(), { strict: isStrict });
      const g1 = evaluateGate(
        "spec_integrity",
        {
          status: criteriaCheck.ok ? GateStatus.PASSED : GateStatus.FAILED,
          message: criteriaCheck.ok
            ? "Acceptance Criteria integrity intact (no tampering detected)"
            : `${criteriaCheck.violations.length} acceptance criteria integrity violation(s) detected`,
        },
        policy,
      );
      gateResults.push({
        key: "spec_integrity",
        name: policy.gates.spec_integrity.name,
        required: policy.gates.spec_integrity.required,
        ...g1,
        findings: criteriaCheck.ok ? [] : criteriaCheck.violations,
      });
      if (criteriaCheck.ok) {
        if (Array.isArray(criteriaCheck.infoMessages)) {
          for (const info of criteriaCheck.infoMessages) {
            console.log(`   [INFO] ${info}`);
          }
        }
        console.log("   [PASS] Acceptance Criteria integrity intact (no tampering detected)");
      } else {
        if (Array.isArray(criteriaCheck.infoMessages)) {
          for (const info of criteriaCheck.infoMessages) {
            console.log(`   [INFO] ${info}`);
          }
        }
        for (const v of criteriaCheck.violations) {
          console.error(`   [FAIL] ${v}`);
        }
        if (g1.blocking) failed = true;
      }

      // 2. Threat Model Coverage Gate
      console.log("\n[STAGE 2/9] Auditing Threat Model coverage for active stories...");
      const threatCheck = verifyThreatModelCoverage(process.cwd());
      const g2 = evaluateGate(
        "threat_modeling",
        {
          status: threatCheck.ok ? GateStatus.PASSED : GateStatus.FAILED,
          message: threatCheck.ok
            ? "Threat model coverage verified for active stories"
            : `${threatCheck.violations.length} threat model coverage violation(s) detected`,
        },
        policy,
      );
      gateResults.push({
        key: "threat_modeling",
        name: policy.gates.threat_modeling.name,
        required: policy.gates.threat_modeling.required,
        ...g2,
        findings: threatCheck.ok ? [] : threatCheck.violations,
      });
      if (threatCheck.ok) {
        if (threatCheck.waived && threatCheck.waived.length > 0) {
          console.log(`   [INFO] Waived stories with documented exemption: ${threatCheck.waived.join(", ")}`);
        }
        console.log("   [PASS] Threat model coverage verified for active stories");
      } else {
        for (const v of threatCheck.violations) {
          console.error(`   [FAIL] ${v}`);
        }
        if (g2.blocking) failed = true;
      }

      // ADR completeness check: warn on standard/lenient, fail on strict
      const adrAudit = auditAdrFiles(process.cwd());
      if (!adrAudit.ok) {
        const isStrictProfile = policy.profile === "strict" || Boolean(policy.fail_on_warning);
        for (const w of adrAudit.warnings) {
          if (isStrictProfile) {
            console.error(`   [FAIL] Unfilled ADR: ${w}`);
          } else {
            console.warn(`   [WARN] Unfilled ADR: ${w}`);
          }
        }
        gateResults.push({
          key: "adr_completeness",
          name: "ADR Completeness",
          required: isStrictProfile,
          status: isStrictProfile ? GateStatus.FAILED : GateStatus.REQUIRES_REVIEW,
          passed: !isStrictProfile,
          blocking: isStrictProfile,
          message: adrAudit.warnings.join("; "),
        });
        if (isStrictProfile) {
          failed = true;
        }
      }

      // 3. Secrets Scan in current project
      console.log("\n[STAGE 3/9] Scanning for secret leaks...");
      const secretsResult = spawnSync(
        process.execPath,
        [resolve(rootDir, "scripts/scan-secrets.mjs"), process.cwd()],
        {
          encoding: "utf8",
        },
      );
      if (secretsResult.stdout) process.stdout.write(secretsResult.stdout);
      if (secretsResult.stderr) process.stderr.write(secretsResult.stderr);

      const normCwd = process.cwd().replace(/\\/g, "/").replace(/\/+$/, "");
      const secretFindings = String(secretsResult.stderr || "")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.startsWith("[FAIL] "))
        .map((l) => {
          const stripped = l.replace(/^\[FAIL\]\s+/, "").replace(/\\/g, "/");
          return stripped.startsWith(`${normCwd}/`) ? stripped.slice(normCwd.length + 1) : stripped;
        });

      const g3 = evaluateGate(
        "secrets",
        {
          status: secretsResult.status === 0 ? GateStatus.PASSED : GateStatus.FAILED,
          message:
            secretsResult.status === 0
              ? "No secret leaks detected"
              : secretFindings.length > 0
                ? `${secretFindings.length} secret leak finding(s) detected`
                : "Secrets scan detected potential leaks",
        },
        policy,
      );
      gateResults.push({
        key: "secrets",
        name: policy.gates.secrets.name,
        required: policy.gates.secrets.required,
        ...g3,
        findings: secretFindings,
      });
      if (!g3.passed && g3.blocking) failed = true;

      // 4. Dependencies Verification Gate
      console.log("\n[STAGE 4/9] Verifying Dependencies Pinning and Approvals...");
      const isStrictDeps = policy.profile === "strict" || Boolean(policy.fail_on_warning);
      const depsArgs = [resolve(rootDir, "scripts/check-deps.mjs"), process.cwd()];
      if (isStrictDeps) depsArgs.push("--strict");
      const depsResult = spawnSync(process.execPath, depsArgs, {
        encoding: "utf8",
      });
      if (depsResult.stdout) process.stdout.write(depsResult.stdout);
      if (depsResult.stderr) process.stderr.write(depsResult.stderr);

      const depsStderrLines = String(depsResult.stderr || "")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const depsFailures = depsStderrLines
        .filter((l) => l.startsWith("[FAIL] "))
        .map((l) => l.replace(/^\[FAIL\]\s+/, ""));
      const depsWarnings = depsStderrLines
        .filter((l) => /^warning:/i.test(l))
        .map((l) => l.replace(/^warning:\s*/i, ""));

      let g4Input;
      if (depsResult.status !== 0) {
        g4Input = {
          status: GateStatus.FAILED,
          message:
            depsFailures.length > 0
              ? `${depsFailures.length} dependency verification violation(s) detected`
              : "Dependencies verification failed",
        };
      } else if (depsWarnings.length > 0) {
        g4Input = {
          status: GateStatus.REQUIRES_REVIEW,
          message: depsWarnings.join("; "),
        };
      } else {
        g4Input = {
          status: GateStatus.PASSED,
          message: "All dependencies pinned and verified",
        };
      }

      const g4 =
        g4Input.status === GateStatus.REQUIRES_REVIEW && !isStrictDeps
          ? {
              passed: true,
              blocking: false,
              status: GateStatus.REQUIRES_REVIEW,
              message: depsWarnings.join("; "),
            }
          : evaluateGate("dependencies", g4Input, policy);
      gateResults.push({
        key: "dependencies",
        name: policy.gates.dependencies.name,
        required: policy.gates.dependencies.required,
        ...g4,
        findings: depsFailures,
        warnings: depsWarnings,
      });
      if (!g4.passed && g4.blocking) failed = true;

      // 5. Audit Git commits
      console.log("\n[STAGE 5/9] Auditing Git commits...");
      const gitResult = spawnSync(
        process.execPath,
        [resolve(rootDir, "scripts/audit-git.mjs"), process.cwd()],
        {
          cwd: process.cwd(),
          encoding: "utf8",
        },
      );
      if (gitResult.stdout) process.stdout.write(gitResult.stdout);
      if (gitResult.stderr) process.stderr.write(gitResult.stderr);

      const gitFindings = `${gitResult.stdout || ""}\n${gitResult.stderr || ""}`
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.startsWith("[FAIL] ") && !l.startsWith("[FAIL] Git Audit Failed:"))
        .map((l) => l.replace(/^\[FAIL\]\s+/, ""));

      const g5 = evaluateGate(
        "git_audit",
        {
          status: gitResult.status === 0 ? GateStatus.PASSED : GateStatus.FAILED,
          message:
            gitResult.status === 0
              ? "Git commit conventions and history valid"
              : gitFindings.length > 0
                ? `${gitFindings.length} non-conventional commit(s) detected`
                : "Git commit standards audit failed",
        },
        policy,
      );
      gateResults.push({
        key: "git_audit",
        name: policy.gates.git_audit.name,
        required: policy.gates.git_audit.required,
        ...g5,
        findings: gitFindings,
      });
      if (!g5.passed && g5.blocking) failed = true;

      // 6. Formatting Verification across all stacks
      let anyFormatRun = false;
      let lastFormatGate = null;
      for (const st of stacks) {
        if (st.formatCmd) {
          anyFormatRun = true;
          console.log(`\n[STAGE 6/9] Verifying Code Formatting (${st.name})...`);
          const res = runStage(
            `Code Formatting (${st.name})`,
            st.formatCmd.cmd,
            st.formatCmd.args,
            process.cwd(),
          );
          const g = evaluateGate("formatting", res, policy);
          lastFormatGate = g;
          if (g.message && !res.passed) {
            console.log(`\n${g.message}`);
          }
          if (!g.passed && g.blocking) failed = true;
        }
      }
      if (!anyFormatRun) {
        console.log(`\n[STAGE 6/9] Verifying Code Formatting...`);
        const g = evaluateGate(
          "formatting",
          {
            status: GateStatus.NOT_CONFIGURED,
            message: "No project code formatter configured",
          },
          policy,
        );
        lastFormatGate = g;
        const badge =
          g.status === GateStatus.FAILED ? "FAIL" : g.status === GateStatus.REQUIRES_REVIEW ? "WARN" : "INFO";
        console.log(`   [${badge}] ${g.message}`);
        if (!g.passed && g.blocking) failed = true;
      }
      gateResults.push({
        key: "formatting",
        name: policy.gates.formatting.name,
        required: policy.gates.formatting.required,
        ...lastFormatGate,
      });

      // 7. Static Analysis / Linter across all stacks
      let anyLintRun = false;
      let lastLintGate = null;
      for (const st of stacks) {
        if (st.lintCmd) {
          anyLintRun = true;
          console.log(`\n[STAGE 7/9] Running Static Analysis & Lint (${st.name})...`);
          const res = runStage(
            `Static Analysis (${st.name})`,
            st.lintCmd.cmd,
            st.lintCmd.args,
            process.cwd(),
          );
          const g = evaluateGate("static_analysis", res, policy);
          lastLintGate = g;
          if (g.message && !res.passed) {
            console.log(`\n${g.message}`);
          }
          if (!g.passed && g.blocking) failed = true;
        }
      }
      if (!anyLintRun) {
        console.log(`\n[STAGE 7/9] Running Static Analysis & Lint...`);
        const g = evaluateGate(
          "static_analysis",
          {
            status: GateStatus.NOT_CONFIGURED,
            message: "No project linter configured",
          },
          policy,
        );
        lastLintGate = g;
        const badge =
          g.status === GateStatus.FAILED ? "FAIL" : g.status === GateStatus.REQUIRES_REVIEW ? "WARN" : "INFO";
        console.log(`   [${badge}] ${g.message}`);
        if (!g.passed && g.blocking) failed = true;
      }
      gateResults.push({
        key: "static_analysis",
        name: policy.gates.static_analysis.name,
        required: policy.gates.static_analysis.required,
        ...lastLintGate,
      });

      // 8. Automated Test Suite Execution across all stacks
      let anyTestRun = false;
      let lastTestGate = null;
      const capturedTests = [];
      for (const st of stacks) {
        if (st.testCmd) {
          anyTestRun = true;
          console.log(`\n[STAGE 8/9] Executing Automated Test Suite (${st.name})...`);
          const res = runStage(`Test Suite (${st.name})`, st.testCmd.cmd, st.testCmd.args, process.cwd(), {
            captureOutput: true,
          });
          const rawCombined = `${res.stdout || ""}\n${res.stderr || ""}`;
          const parsedStackTests = parseTestRunnerOutput(rawCombined);
          if (parsedStackTests.length > 0) {
            capturedTests.push(...parsedStackTests);
          }

          // Fail-closed: a test runner exiting 0 with 0 executed tests must never pass Stage 8
          let effectiveTestRes = res;
          if (res.passed && parsedStackTests.length === 0 && parseTestSummaryCount(rawCombined) === 0) {
            console.error(
              `   [FAIL] Test Suite (${st.name}) executed 0 tests! Deleting or emptying test suites is prohibited.`,
            );
            effectiveTestRes = {
              ...res,
              passed: false,
              status: GateStatus.FAILED,
              message: `Test Suite (${st.name}) reported 0 executed tests`,
            };
          }

          const g = evaluateGate("test_suite", effectiveTestRes, policy);
          lastTestGate = g;
          if (!g.passed && g.blocking) failed = true;
        }
      }
      if (anyTestRun) {
        saveExecutionTestReport(capturedTests, process.cwd(), {
          stacks: stacks.filter((s) => s.testCmd).map((s) => s.name),
        });
      }
      if (!anyTestRun) {
        const missingDetails = stacks
          .filter((s) => s.missingDepsMessage)
          .map((s) => `${s.name}: ${s.missingDepsMessage}`)
          .join("; ");
        const message = missingDetails
          ? `No test runner configured in active stack (${missingDetails})`
          : "No test runner configured in active stack";
        const g = evaluateGate(
          "test_suite",
          {
            status: GateStatus.NOT_CONFIGURED,
            message,
          },
          policy,
        );
        lastTestGate = g;
        const badge =
          g.status === GateStatus.FAILED ? "FAIL" : g.status === GateStatus.REQUIRES_REVIEW ? "WARN" : "INFO";
        console.log(`\n   [${badge}] ${g.message}`);
        if (!g.passed && g.blocking) failed = true;
      }
      gateResults.push({
        key: "test_suite",
        name: policy.gates.test_suite.name,
        required: policy.gates.test_suite.required,
        ...lastTestGate,
      });

      // 9. Design System Audit (if UI files exist)
      console.log("\n[STAGE 9/9] Auditing UI Design Tokens...");
      const designResult = spawnSync(
        process.execPath,
        [resolve(rootDir, "scripts/audit-design.mjs"), process.cwd()],
        {
          stdio: "inherit",
        },
      );

      let g9Status = GateStatus.PASSED;
      let g9Message = "Design system tokens compliant";
      if (designResult.status === 2) {
        g9Status = GateStatus.SKIPPED;
        g9Message = "No frontend templates or UI stylesheets found (Not Applicable)";
      } else if (designResult.status !== 0) {
        g9Status = GateStatus.FAILED;
        g9Message = "Design system token audit failed";
      }

      const g9 = evaluateGate(
        "design_system",
        {
          status: g9Status,
          message: g9Message,
        },
        policy,
      );
      if (g9.message && designResult.status !== 0 && designResult.status !== 2) {
        console.log(`\n${g9.message}`);
      }
      if (!g9.passed && g9.blocking) failed = true;
      gateResults.push({
        key: "design_system",
        name: policy.gates.design_system.name,
        required: policy.gates.design_system.required,
        ...g9,
      });

      // 10. Build Traceability Matrix & Enforce Active Story Criteria Verification before Final Verdict
      const traceabilityMatrix = buildTraceabilityMatrix(process.cwd());
      const criteriaTraceAudit = auditActiveStoryCriteriaVerification(traceabilityMatrix, process.cwd());
      if (!criteriaTraceAudit.ok) {
        for (const v of criteriaTraceAudit.violations) {
          console.error(`   [FAIL] Criteria Traceability: ${v}`);
        }
        gateResults.push({
          key: "criteria_traceability",
          name: "Acceptance Criteria Test Verification",
          required: true,
          status: GateStatus.FAILED,
          passed: false,
          blocking: true,
          message: criteriaTraceAudit.violations.join("; "),
        });
        failed = true;
      }

      // 10b. Verify managed agent rules integrity (CLAUDE.md, .cursorrules, copilot-instructions.md)
      const rulesIntegrity = verifyAgentRulesIntegrity(process.cwd());
      if (!rulesIntegrity.ok) {
        for (const v of rulesIntegrity.violations) {
          console.error(`   [FAIL] Agent Rules Integrity: ${v}`);
        }
        gateResults.push({
          key: "agent_rules_integrity",
          name: "Agent Rules Integrity",
          required: true,
          status: GateStatus.FAILED,
          passed: false,
          blocking: true,
          message: `${rulesIntegrity.violations.length} managed agent rule file(s) tampered or drifted`,
          findings: rulesIntegrity.violations,
        });
        failed = true;
      }

      // 10c. Verify CI merge gate workflow integrity (.github/workflows/governance-gate.yml)
      const ciGateIntegrity = verifyCiGateIntegrity(process.cwd());
      if (!ciGateIntegrity.ok) {
        for (const v of ciGateIntegrity.violations) {
          console.error(`   [FAIL] CI Gate Integrity: ${v}`);
        }
        gateResults.push({
          key: "ci_gate_integrity",
          name: "CI Gate Integrity",
          required: true,
          status: GateStatus.FAILED,
          passed: false,
          blocking: true,
          message: `${ciGateIntegrity.violations.length} CI merge gate integrity violation(s) detected`,
          findings: ciGateIntegrity.violations,
        });
        failed = true;
      }

      // 10d. Audit CI workflow files for unpinned github: package specs
      const ciPinAudit = auditCiWorkflowPinning(process.cwd());
      if (!ciPinAudit.ok) {
        const isStrictProfile = policy.profile === "strict" || Boolean(policy.fail_on_warning);
        for (const w of ciPinAudit.warnings) {
          if (isStrictProfile) {
            console.error(`   [FAIL] CI Workflow Pinning: ${w}`);
          } else {
            console.warn(`   [WARN] CI Workflow Pinning: ${w}`);
          }
        }
        gateResults.push({
          key: "ci_workflow_pinning",
          name: "CI Workflow Pinning",
          required: isStrictProfile,
          status: isStrictProfile ? GateStatus.FAILED : GateStatus.REQUIRES_REVIEW,
          passed: !isStrictProfile,
          blocking: isStrictProfile,
          message: ciPinAudit.warnings.join("; "),
          findings: ciPinAudit.warnings,
        });
        if (isStrictProfile) {
          failed = true;
        }
      }

      // 10e. Evaluate Mutation Testing policy gate (when enabled and mutation.json is present or required)
      const mutGateCfg = policy.gates?.mutation;
      if (mutGateCfg && mutGateCfg.enabled !== false) {
        const minScore = typeof mutGateCfg.minScore === "number" ? mutGateCfg.minScore : 70;
        const mutReport = loadLatestMutationReport(process.cwd());
        if (mutReport && mutReport.ok && mutReport.total > 0) {
          const scorePassed = mutReport.score >= minScore;
          const gMut = evaluateGate(
            "mutation",
            {
              status: scorePassed ? GateStatus.PASSED : GateStatus.FAILED,
              message: scorePassed
                ? `Mutation score ${mutReport.score}% (${mutReport.killed}/${mutReport.total} killed) meets threshold ${minScore}%`
                : `Mutation score ${mutReport.score}% (${mutReport.killed}/${mutReport.total} killed, ${mutReport.survived} survived) is below minimum threshold ${minScore}%`,
            },
            policy,
          );
          if (!scorePassed) {
            const logFn = gMut.blocking ? console.error : console.warn;
            logFn(`   [${gMut.blocking ? "FAIL" : "WARN"}] Mutation Testing: ${gMut.message}`);
            if (gMut.blocking) failed = true;
          }
          gateResults.push({
            key: "mutation",
            name: mutGateCfg.name || "Mutation Testing Score",
            required: Boolean(mutGateCfg.required),
            ...gMut,
            findings: scorePassed
              ? []
              : (mutReport.survivors || []).map(
                  (s) => `${s.file}:${s.line} — ${s.description} (${s.before} -> ${s.after})`,
                ),
          });
        } else if (mutGateCfg.on_missing === "fail" || mutGateCfg.on_missing === "warn") {
          const gMutMissing = evaluateGate(
            "mutation",
            {
              status: GateStatus.NOT_CONFIGURED,
              message:
                "No mutation report found (.governance/evidence/mutation.json). Run 'governance mutate'.",
            },
            policy,
          );
          if (gMutMissing.blocking) failed = true;
          gateResults.push({
            key: "mutation",
            name: mutGateCfg.name || "Mutation Testing Score",
            required: Boolean(mutGateCfg.required),
            ...gMutMissing,
          });
        }
      }

      // 10f. Evaluate Performance NFR Budgets gate (when budgeted NFRs exist in 02-spec.md)
      const budgetedNfrs = extractNfrBudgets(process.cwd()).filter((n) => n.budgetMs !== null);
      if (budgetedNfrs.length > 0) {
        const benchReport = loadLatestBenchReport(process.cwd());
        const perfViolations = [];
        if (!benchReport || !Array.isArray(benchReport.results)) {
          for (const nfr of budgetedNfrs) {
            perfViolations.push(`${nfr.id}: no benchmark evidence (.governance/evidence/bench.json missing)`);
          }
        } else {
          const byId = new Map(benchReport.results.map((r) => [r.id, r]));
          for (const nfr of budgetedNfrs) {
            const res = byId.get(nfr.id);
            if (!res || res.status === "NO_BENCH") {
              perfViolations.push(`${nfr.id}: no benchmark file tagged with // @nfr ${nfr.number}`);
            } else if (res.status !== "PASSED") {
              perfViolations.push(`${nfr.id}: ${res.error || res.status}`);
            }
          }
        }
        const perfPassed = perfViolations.length === 0;
        const gPerf = evaluateGate(
          "performance",
          {
            status: perfPassed ? GateStatus.PASSED : GateStatus.FAILED,
            message: perfPassed
              ? `All ${budgetedNfrs.length} performance NFR budget(s) satisfied`
              : `${perfViolations.length} performance NFR budget violation(s)`,
          },
          policy,
        );
        if (!perfPassed) {
          const logFn = gPerf.blocking ? console.error : console.warn;
          for (const pv of perfViolations) {
            logFn(`   [${gPerf.blocking ? "FAIL" : "WARN"}] Performance NFR: ${pv}`);
          }
          if (gPerf.blocking) failed = true;
        }
        gateResults.push({
          key: "performance",
          name: policy.gates?.performance?.name || "Performance NFR Budgets",
          required: Boolean(policy.gates?.performance?.required),
          ...gPerf,
          findings: perfViolations,
        });
      }

      // 10g. Evaluate i18n Locale Parity gate (skipped when no locale files exist)
      const i18nReport = runI18nAudit(process.cwd());
      if (i18nReport.hasLocales) {
        const gI18n = evaluateGate(
          "i18n",
          {
            status: i18nReport.ok ? GateStatus.PASSED : GateStatus.FAILED,
            message: i18nReport.ok
              ? `Locale parity verified across ${i18nReport.locales.join(", ")}`
              : `${i18nReport.violations.length} i18n parity violation(s) detected`,
          },
          policy,
        );
        if (!i18nReport.ok) {
          const logFn = gI18n.blocking ? console.error : console.warn;
          for (const iv of i18nReport.violations) {
            logFn(`   [${gI18n.blocking ? "FAIL" : "WARN"}] i18n Parity: ${iv}`);
          }
          if (gI18n.blocking) failed = true;
        }
        gateResults.push({
          key: "i18n",
          name: policy.gates?.i18n?.name || "i18n Locale Parity",
          required: Boolean(policy.gates?.i18n?.required),
          ...gI18n,
          findings: i18nReport.violations,
        });
      }

      const verdict = generateVerdict({ gateResults, policy, stacks, startTime }, process.cwd());

      console.log(`\n================================================================`);
      console.log(`   GOVERNANCE VERDICT: [${verdict.verdict}]`);
      console.log(`   Evidence Ledger:   .governance/evidence/verdict.json`);
      console.log(`   Executive Report:  .governance/evidence/report.md`);
      console.log(`   Traceability Map:  .governance/evidence/traceability.json`);
      console.log(
        `   Digest:            ${(verdict.contentDigest?.value || verdict.signature).slice(0, 16)}...`,
      );
      console.log(`================================================================`);

      if (failed) {
        console.error(`\n[FAIL] GOVERNANCE FAILED: One or more required policy gates failed!`);
        console.error(`       Fix violations before committing or pushing code.\n`);
        process.exit(1);
      } else if (verdict.verdict === "REQUIRES_REVIEW") {
        const reviewGates = gateResults
          .filter((g) => g.status === GateStatus.REQUIRES_REVIEW)
          .map((g) => g.name || g.key);
        if (failOnReview) {
          console.error(
            `\n[FAIL] GOVERNANCE FAILED: Verdict is REQUIRES_REVIEW and --fail-on-review is enabled (${reviewGates.join(", ") || verdict.summary}).\n`,
          );
          process.exit(1);
        }
        if (reviewGates.length > 0) {
          console.log(
            `\n[PASS] Required gates passed. ${reviewGates.length} gate${reviewGates.length === 1 ? "" : "s"} need${reviewGates.length === 1 ? "s" : ""} human review: ${reviewGates.join(", ")}\n`,
          );
        } else {
          console.log(`\n[PASS] Required gates passed (${verdict.summary}).\n`);
        }
        process.exit(0);
      } else {
        console.log(`\n[PASS] GOVERNANCE PASSED: All active verification gates passed!\n`);
        process.exit(0);
      }
    },
  },
  verdict: {
    description: "Display latest governance verdict and cryptographic evidence summary",
    action: () => {
      assertAllowedFlags("verdict", args);
      const v = loadLatestVerdict(process.cwd());
      console.log(formatVerdictTerminal(v));
      if (v?.integrity?.tampered) {
        process.exit(1);
      }
    },
  },
  "approvers:add": {
    description:
      "Register an authorized GPG key fingerprint for evidence/spec verification: governance approvers:add --key=<FPR>",
    action: () => {
      assertAllowedFlags("approvers:add", args, { prefixes: ["--key="] });
      const keyArg =
        args
          .find((a) => a.startsWith("--key="))
          ?.replace("--key=", "")
          .trim() || args.find((a) => !a.startsWith("-"))?.trim();

      if (!keyArg) {
        console.error("Usage: governance approvers:add --key=<GPG_KEY_FINGERPRINT>");
        process.exit(1);
      }

      const res = registerAuthorizedApprover(keyArg, process.cwd());
      if (!res.added) {
        console.error(`[FAIL] ${res.error}`);
        process.exit(1);
      }

      if (res.alreadyPresent) {
        console.log(
          `[INFO] Approver key ${res.fingerprint} is already registered in .governance/authorized-approvers.json`,
        );
      } else {
        console.log(
          `[PASS] Registered authorized approver key ${res.fingerprint} in .governance/authorized-approvers.json`,
        );
      }
    },
  },
  "evidence:sign": {
    description:
      "Cryptographically sign verdict.json with GPG private key: governance evidence:sign [--key=<keyId>]",
    action: () => {
      assertAllowedFlags("evidence:sign", args, { prefixes: ["--key="] });
      const keyArg = args
        .find((a) => a.startsWith("--key="))
        ?.replace("--key=", "")
        .trim();
      const res = signVerdict(process.cwd(), { keyId: keyArg });
      if (res.signed) {
        console.log(`[PASS] Evidence successfully signed with GPG detached signature: ${res.signaturePath}`);
        if (!res.authorized) {
          const hintKey = res.signerKey || "<KEY_FINGERPRINT>";
          console.warn(
            `[WARN] Signature created, but 'governance evidence:verify' will fail until this key is authorized (${res.verificationError || "unregistered_key"}).`,
          );
          console.warn(`[HINT] Register your signing key with: governance approvers:add --key=${hintKey}`);
        }
      } else {
        console.error(`[FAIL] Evidence signing failed: ${res.error}`);
        process.exit(1);
      }
    },
  },
  "evidence:verify": {
    description:
      "Verify SHA-256 content digest, semantic consistency, and detached GPG signature of verdict.json: governance evidence:verify [--strict]",
    action: () => {
      assertAllowedFlags("evidence:verify", args, { exact: ["--strict", "--require-signature"] });
      const requireSignature = args.includes("--strict") || args.includes("--require-signature");
      const res = verifyVerdictIntegrity(process.cwd());

      console.log(`\n================================================================`);
      console.log(`   GOVERNANCE EVIDENCE VERIFICATION`);
      console.log(`================================================================`);
      console.log(`Evidence File:       .governance/evidence/verdict.json`);
      console.log(
        `Content Digest:      ${res.digestValid ? "[PASS] Intact (SHA-256 matched)" : "[FAIL] TAMPERED / MISMATCH"}`,
      );
      console.log(
        `Semantic Integrity:  ${res.consistentVerdict ? "[PASS] Consistent with gate outcomes" : "[FAIL] INCONSISTENT"}`,
      );
      if (res.signatureVerified) {
        console.log(`Detached GPG Sig:    [PASS] Verified (key: ${res.signerKey})`);
      } else if (res.signaturePresent) {
        console.log(`Detached GPG Sig:    [FAIL] Invalid (${res.signatureError || "verification failed"})`);
      } else if (requireSignature) {
        console.log(`Detached GPG Sig:    [FAIL] Missing detached signature (required in strict mode)`);
      } else {
        console.log(`Detached GPG Sig:    [INFO] Not signed (run 'governance evidence:sign' to attest)`);
      }

      if (res.freshness?.checked) {
        if (res.freshness.fresh) {
          console.log(
            `Freshness:           [PASS] Matches HEAD (${res.freshness.currentHead.slice(0, 7)}) and clean working tree`,
          );
        } else if (requireSignature) {
          console.log(`Freshness:           [FAIL] ${res.freshness.reason}`);
        } else {
          console.log(`Freshness:           [WARN] ${res.freshness.reason}`);
        }
      }

      if (res.violations.length > 0) {
        console.log(`----------------------------------------------------------------`);
        for (const v of res.violations) {
          console.error(`[FAIL] ${v}`);
        }
      }

      if (
        res.signaturePresent &&
        !res.signatureVerified &&
        (res.signatureError === "missing_authorized_approvers_file" ||
          res.signatureError === "no_authorized_approvers_configured" ||
          String(res.signatureError || "").startsWith("unauthorized_signing_key"))
      ) {
        const hintKey = res.signerKey || "<KEY_FINGERPRINT>";
        console.error(
          `[HINT] Authorize the signing key in .governance/authorized-approvers.json:\n       governance approvers:add --key=${hintKey}`,
        );
      }
      console.log(`================================================================\n`);

      const freshnessPassed = !requireSignature || !res.freshness?.checked || res.freshness.fresh;
      const passed = res.valid && (!requireSignature || res.signatureVerified) && freshnessPassed;
      if (!passed) {
        process.exit(1);
      }
      console.log(`[PASS] Evidence verification passed.`);
    },
  },
  trace: {
    description: "Display requirement-to-code and test traceability matrix: governance trace [story-number]",
    action: () => {
      assertAllowedFlags("trace", args);
      const storyFilter = args[0];
      const matrix = buildTraceabilityMatrix(process.cwd());
      console.log(formatTraceabilityTerminal(matrix, storyFilter));
    },
  },
  mutate: {
    description:
      "Run mutation testing in an isolated copy of the workspace: governance mutate [story] [--max=<n>]",
    action: () => {
      assertAllowedFlags("mutate", args, { prefixes: ["--max="] });
      const maxArg = args.find((a) => a.startsWith("--max="));
      const maxMutantsPerFile = maxArg ? Number(maxArg.replace("--max=", "").trim()) : undefined;
      const positional = args.filter((a) => !a.startsWith("-"));
      const storyFilter = positional[0];
      const report = runMutationTesting(process.cwd(), {
        story: storyFilter,
        maxMutantsPerFile: Number.isFinite(maxMutantsPerFile) ? maxMutantsPerFile : undefined,
      });
      console.log(formatMutationTerminal(report));
      if (!report.ok) {
        process.exit(1);
      }
    },
  },
  bench: {
    description:
      "Measure NFR performance budgets in an isolated workspace copy: governance bench [nfr-id] [--runs=<n>]",
    action: () => {
      assertAllowedFlags("bench", args, { prefixes: ["--runs="] });
      const runsArg = args.find((a) => a.startsWith("--runs="));
      const runs = runsArg ? Number(runsArg.replace("--runs=", "").trim()) : undefined;
      const positional = args.filter((a) => !a.startsWith("-"));
      const nfrFilter = positional[0];
      const report = runBenchmarks(process.cwd(), {
        nfrFilter,
        runs: Number.isFinite(runs) ? runs : undefined,
      });
      console.log(formatBenchTerminal(report));
      if (!report.ok) {
        process.exit(1);
      }
    },
  },
  "refactor:check": {
    description:
      "Verify a refactor preserves tests, behavior, and public exports: governance refactor:check [--base=<ref>]",
    action: () => {
      assertAllowedFlags("refactor:check", args, { prefixes: ["--base="] });
      const baseFlag = args.find((a) => a.startsWith("--base="));
      const baseRef = baseFlag ? baseFlag.replace("--base=", "").trim() : undefined;
      if (baseFlag !== undefined && !baseRef) {
        console.error("[ERROR] --base requires a non-empty Git ref");
        process.exit(1);
      }
      const res = runRefactorCheck(process.cwd(), { baseRef });
      console.log(formatRefactorCheckTerminal(res));
      if (!res.passed) {
        process.exit(1);
      }
    },
  },
  "new:characterization": {
    description:
      "Scaffold a characterization test pinning legacy module behavior: governance new:characterization <file>",
    action: () => {
      assertAllowedFlags("new:characterization", args);
      const targetFile = args[0];
      if (!targetFile) {
        console.error("Usage: governance new:characterization <file>");
        process.exit(1);
      }
      const res = scaffoldCharacterizationTest(targetFile, process.cwd());
      if (!res.created) {
        console.error(`[FAIL] ${res.error}`);
        process.exit(1);
      }
      console.log(`[PASS] Created characterization test at ${res.testPath}`);
    },
  },
  i18n: {
    description:
      "Audit locale key parity, placeholder consistency, and optional hard-coded strings: governance i18n [--scan-hardcoded] [--allow=<file>]",
    action: () => {
      assertAllowedFlags("i18n", args, { exact: ["--scan-hardcoded"], prefixes: ["--allow="] });
      const scanHardcoded = args.includes("--scan-hardcoded");
      const allowArg = args.find((a) => a.startsWith("--allow="));
      const allowListPath = allowArg ? allowArg.replace("--allow=", "").trim() : undefined;
      const report = runI18nAudit(process.cwd(), { scanHardcoded, allowListPath });
      console.log(formatI18nTerminal(report));
      if (!report.ok) {
        process.exit(1);
      }
    },
  },
  release: {
    description:
      "Create a governed release record, CHANGELOG entry, commit, and annotated tag bound to APPROVED evidence: governance release <version> [--strict]",
    action: () => {
      assertAllowedFlags("release", args, { exact: ["--strict"] });
      const strict = args.includes("--strict");
      const positional = args.filter((a) => !a.startsWith("-"));
      const versionArg = positional[0];
      if (!versionArg) {
        console.error("Usage: governance release <version> [--strict]");
        process.exit(1);
      }
      const res = createGovernedRelease(versionArg, { strict }, process.cwd());
      console.log(formatReleaseTerminal(res));
      if (!res.ok) {
        process.exit(1);
      }
    },
  },
  "release:verify": {
    description:
      "Verify a governed release tag against its committed release record, verdict digest, and signature: governance release:verify <tag> [--strict]",
    action: () => {
      assertAllowedFlags("release:verify", args, { exact: ["--strict"] });
      const strict = args.includes("--strict");
      const positional = args.filter((a) => !a.startsWith("-"));
      const tagArg = positional[0];
      if (!tagArg) {
        console.error("Usage: governance release:verify <tag> [--strict]");
        process.exit(1);
      }
      const res = verifyGovernedRelease(tagArg, { strict }, process.cwd());
      console.log(formatReleaseVerifyTerminal(res));
      if (!res.valid) {
        process.exit(1);
      }
    },
  },
  "approve:change": {
    description:
      "Record SHA-256 + HEAD bound human sign-off for a protected file: governance approve:change <path> --actor=<name> [--reason=<text>]",
    action: () => {
      assertAllowedFlags("approve:change", args, { prefixes: ["--actor=", "--reason="] });
      const actorFlag = args.find((a) => a.startsWith("--actor="));
      const reasonFlag = args.find((a) => a.startsWith("--reason="));
      const actor = actorFlag ? actorFlag.replace("--actor=", "").trim() : "";
      const reason = reasonFlag ? reasonFlag.replace("--reason=", "").trim() : undefined;
      const targetArgs = args.filter((a) => !a.startsWith("--actor=") && !a.startsWith("--reason="));
      const targetPath = targetArgs[0];

      if (!targetPath || !actor) {
        console.error("Usage: governance approve:change <path> --actor=<name> [--reason=<text>]");
        process.exit(1);
      }

      const res = approveProtectedChange(targetPath, { actor, reason }, process.cwd());
      if (!res.approved) {
        console.error(`[FAIL] Human sign-off rejected: ${res.error}`);
        process.exit(1);
      }
      console.log(
        `[PASS] Human sign-off recorded for "${res.target}" by ${res.actor} (HEAD: ${res.head.slice(0, 7)}, SHA-256: ${res.sha256.slice(0, 12)}...)`,
      );
    },
  },
  "agent:audit": {
    description:
      "Audit working tree or commit range changes against Agent Governance Contract rules: governance agent:audit [--base=<ref>]",
    action: () => {
      assertAllowedFlags("agent:audit", args, { prefixes: ["--base="] });
      const baseFlag = args.find((a) => a.startsWith("--base="));
      const baseRef = baseFlag ? baseFlag.replace("--base=", "").trim() : undefined;
      if (baseFlag !== undefined && !baseRef) {
        console.error("[ERROR] --base requires a non-empty Git ref (e.g. --base=origin/main)");
        process.exit(1);
      }
      const res = auditAgentChanges(process.cwd(), { baseRef });
      console.log(formatAgentAuditTerminal(res));
      if (!res.passed) {
        process.exit(1);
      }
    },
  },
  "agent:check": {
    description:
      "Check pre-execution agent permission: governance agent:check --action=<write|modify|delete|add_dependency|exec> --target=<path>",
    action: () => {
      assertAllowedFlags("agent:check", args, { prefixes: ["--action=", "--target="] });
      const actionArg = args
        .find((a) => a.startsWith("--action="))
        ?.replace("--action=", "")
        .trim();
      const targetArg = args
        .find((a) => a.startsWith("--target="))
        ?.replace("--target=", "")
        .trim();

      if (!actionArg || !targetArg) {
        console.error(
          "Usage: governance agent:check --action=<write|modify|delete|add_dependency|exec> --target=<path>",
        );
        process.exit(1);
      }

      const check = canAgentExecuteAction(actionArg, targetArg, { projectRoot: process.cwd() });
      if (check.allowed) {
        console.log(`[PASS] Action "${actionArg}" on "${targetArg}" is ALLOWED by agent contract.`);
        process.exit(0);
      } else {
        console.error(`[FAIL] Permission Denied: ${check.reason}`);
        console.error(`       Rule: ${check.rule}`);
        process.exit(1);
      }
    },
  },
  "agent:install-hook": {
    description: "Install Git pre-commit hook to enforce agent permissions before commit",
    action: () => {
      assertAllowedFlags("agent:install-hook", args);
      const ok = installAgentPreCommitHook(process.cwd());
      if (!ok) {
        process.exit(1);
      }
      console.log(`[PASS] Agent pre-commit hook installed successfully in .git/hooks/pre-commit`);
    },
  },
  exec: {
    description:
      "Execute command or action through the Active Execution Gateway: governance exec [--action=<type> --target=<path>] [-- <command>]",
    action: () => {
      assertAllowedFlags("exec", args, { prefixes: ["--action=", "--target="] });
      const sepIndex = process.argv.indexOf("--");
      const rawCmdArgs = sepIndex !== -1 ? process.argv.slice(sepIndex + 1) : [];

      const actionArg = args
        .find((a) => a.startsWith("--action="))
        ?.replace("--action=", "")
        .trim();
      const targetArg = args
        .find((a) => a.startsWith("--target="))
        ?.replace("--target=", "")
        .trim();

      if (rawCmdArgs.length > 0) {
        const useDirectArgv = rawCmdArgs.length > 1;
        const displayCmd = useDirectArgv ? formatArgvForDisplay(rawCmdArgs) : rawCmdArgs[0];
        console.log(`[GATEWAY] Intercepting command execution: "${displayCmd}"...`);
        const res = interceptShellCommand(displayCmd, {
          projectRoot: process.cwd(),
          action: actionArg || undefined,
          target: targetArg || undefined,
          argv: useDirectArgv ? rawCmdArgs : undefined,
        });
        if (!res.allowed) {
          console.error(`\n[FAIL] Security Violation: Gateway blocked execution!`);
          console.error(`       ${res.error}`);
          process.exit(1);
        }
        process.exit(res.exitCode);
      }

      if (actionArg && targetArg) {
        const res = executeAgentAction(actionArg, targetArg, null, { projectRoot: process.cwd() });
        if (!res.allowed) {
          console.error(`\n[FAIL] Security Violation: Action "${actionArg}" on "${targetArg}" is BLOCKED.`);
          console.error(`       Reason: ${res.reason}`);
          process.exit(1);
        }
        console.log(`[PASS] Gateway Authorized: Action "${actionArg}" on "${targetArg}" is permitted.`);
        process.exit(0);
      }

      console.error(
        "Usage:\n  governance exec -- <shell command>\n  governance exec --action=<write|modify|delete|add_dependency|exec> --target=<path>",
      );
      process.exit(1);
    },
  },
  "agent:log": {
    description: "Display audit log history of agent execution attempts and gateway enforcement",
    action: () => {
      const history = getAgentExecutionHistory(process.cwd());
      console.log(`\n================================================================`);
      console.log(`   AGENT EXECUTION GATEWAY AUDIT LOG`);
      console.log(`================================================================`);
      if (history.length === 0) {
        console.log(`[INFO] No recorded agent execution entries found.`);
      } else {
        console.log(`Total events recorded: ${history.length}\n`);
        for (const item of history.slice(-50)) {
          const tag = item.status === "BLOCKED" ? "[BLOCKED]" : `[${item.status}]`;
          console.log(`  ${tag.padEnd(10)} ${item.timestamp} | ${item.action} -> ${item.target}`);
        }
      }
      console.log(`================================================================\n`);
    },
  },
  "agent:init": {
    description: "Initialize or reset Agent Governance Contract: governance agent:init [--force]",
    action: () => {
      assertAllowedFlags("agent:init", args, { exact: ["--force", "-f"] });
      const isForce = args.includes("--force") || args.includes("-f");
      initAgentContract(process.cwd(), isForce);
    },
  },
  "init:contract": {
    description:
      "Alias for agent:init — initialize Agent Governance Contract: governance init:contract [--force]",
    action: () => {
      assertAllowedFlags("init:contract", args, { exact: ["--force", "-f"] });
      const isForce = args.includes("--force") || args.includes("-f");
      initAgentContract(process.cwd(), isForce);
    },
  },
  "audit:git": {
    description: "Audit git commits against Conventional Commits standards",
    action: () => runScript("scripts/audit-git.mjs", [process.cwd(), ...args]),
  },
  "tag:next": {
    description: "Compute next semantic version tag based on HEAD commit message: governance tag:next",
    action: () => {
      const gitLog = spawnSync("git", ["log", "-1", "--pretty=format:%s%n%b"], {
        encoding: "utf8",
        cwd: process.cwd(),
      });
      const lines = gitLog.stdout.split("\n");
      const subject = lines[0] || "chore: update";
      const body = lines.slice(1).join("\n");

      // Find latest valid tag
      const allTags = getAllGitTags(process.cwd());
      const validTags = allTags
        .map((t) => parseUgaritVersion(t))
        .filter(Boolean)
        .sort((a, b) => a.major - b.major || a.minor - b.minor || a.patch - b.patch);

      const latestTag = validTags.length > 0 ? validTags[validTags.length - 1].raw : "v1.00.00";
      const nextTag = computeNextTag(latestTag, subject, body);
      console.log(`\n================================================================`);
      console.log(`   UGARIT TAGGING ENGINE (xx.xx.xx Standard)`);
      console.log(`================================================================`);
      console.log(`Latest Tag:     ${latestTag}`);
      console.log(`HEAD Commit:    ${subject}`);
      console.log(`Next Version:   ${nextTag}`);
      console.log(`================================================================\n`);
    },
  },
  "tag:bump": {
    description:
      "Create GPG-signed tag on HEAD according to Conventional Commit semantics: governance tag:bump [--force]",
    action: () => {
      const gitLog = spawnSync("git", ["log", "-1", "--pretty=format:%H%n%s%n%b"], {
        encoding: "utf8",
        cwd: process.cwd(),
      });
      const lines = gitLog.stdout.split("\n");
      const commitSha = lines[0];
      const subject = lines[1] || "chore: update";
      const body = lines.slice(2).join("\n");

      const allTags = getAllGitTags(process.cwd());
      const validTags = allTags
        .map((t) => parseUgaritVersion(t))
        .filter(Boolean)
        .sort((a, b) => a.major - b.major || a.minor - b.minor || a.patch - b.patch);

      const latestTag = validTags.length > 0 ? validTags[validTags.length - 1].raw : "v1.00.00";
      const nextTag = computeNextTag(latestTag, subject, body);

      console.log(`[TAGGING] Bumping version from ${latestTag} to ${nextTag}...`);
      const res = createSignedUgaritTag(nextTag, commitSha, `Release ${nextTag}: ${subject}`, process.cwd());
      if (res.success) {
        console.log(
          `[PASS] Created cryptographically signed tag ${nextTag} on commit ${commitSha.slice(0, 10)}`,
        );
      } else {
        console.error(`[FAIL] Tagging failed: ${res.error}`);
        process.exit(1);
      }
    },
  },
  "tag:audit": {
    description: "Audit repository tags for compliance with Ugarit xx.xx.xx standard: governance tag:audit",
    action: () => {
      const res = auditRepositoryTags(process.cwd());
      console.log(`\n================================================================`);
      console.log(`   UGARIT TAG COMPLIANCE AUDIT`);
      console.log(`================================================================`);
      console.log(`Compliant Tags (${res.compliant.length}):`);
      for (const t of res.compliant) {
        console.log(`  [PASS] ${t}`);
      }
      if (res.nonCompliant.length > 0) {
        console.log(`\nNon-Compliant Legacy Tags (${res.nonCompliant.length}):`);
        for (const t of res.nonCompliant) {
          console.log(`  [FAIL] ${t} (violates xx.xx.xx two-digit standard)`);
        }
        console.log(`\nRun 'governance tag:prune-legacy' to purge non-compliant tags.\n`);
      } else {
        console.log(`\n[PASS] All repository tags comply with the xx.xx.xx standard!\n`);
      }
      console.log(`================================================================\n`);
    },
  },
  "tag:prune-legacy": {
    description: "Prune non-compliant legacy tags from local repository: governance tag:prune-legacy",
    action: () => {
      const res = pruneLegacyTags(process.cwd());
      if (res.deleted.length === 0) {
        console.log(`[INFO] No non-compliant tags found to prune.`);
      } else {
        console.log(
          `[PASS] Pruned ${res.deleted.length} legacy non-compliant tag(s): ${res.deleted.join(", ")}`,
        );
      }
    },
  },
  "audit:design": {
    description: "Audit UI templates for Design System rules (palette, 70-20-10, no green bg)",
    action: () => runScript("scripts/audit-design.mjs", [process.cwd(), ...args]),
  },
  secrets: {
    description: "Scan codebase for accidental secret or token leaks",
    action: () => runScript("scripts/scan-secrets.mjs", [process.cwd()]),
  },
  deps: {
    description: "Verify that all dependencies are strictly pinned and approved",
    action: () => runScript("scripts/check-deps.mjs", [process.cwd()]),
  },
  context: {
    description: "Inspect context window size and token footprint across rulebooks",
    action: () => {
      assertAllowedFlags("context", args);
      runScript("scripts/context-size.mjs", [process.cwd()]);
    },
  },
  map: {
    description: "Generate structured repository architectural map",
    action: () => runScript("scripts/repo-map.mjs", [process.cwd()]),
  },

  // Reference Benchmark & Mutation Demos (internal reference implementation)
  "demo:mutate": {
    description: "Run mutation testing demo on reference project",
    action: () => {
      const demoScript = resolve(rootDir, "golden-project/scripts/mutate.mjs");
      if (existsSync(demoScript)) {
        runScript("golden-project/scripts/mutate.mjs");
      } else {
        console.log(
          "To run mutation testing on your own project, run: governance mutate [story]\nFor the bundled golden-project demo, clone https://github.com/muathrabuouda/ai-governance and run: node golden-project/scripts/mutate.mjs",
        );
      }
    },
  },
  "demo:bench": {
    description: "Run performance benchmark demo on reference project",
    action: () => {
      const demoScript = resolve(rootDir, "golden-project/scripts/bench.mjs");
      if (existsSync(demoScript)) {
        runScript("golden-project/scripts/bench.mjs");
      } else {
        console.log(
          "To measure performance budgets on your own project, run: governance bench [nfr-id]\nFor the bundled golden-project demo, clone https://github.com/muathrabuouda/ai-governance and run: npx tsx golden-project/scripts/bench.mjs",
        );
      }
    },
  },

  // Methodology Prompts
  prompt: {
    description: "Browse or display engineering prompts across the 13 methodology phases (00 to 12)",
    action: () => {
      const query = args.join(" ").trim().toLowerCase();
      const promptsPath = resolve(rootDir, "prompts");
      if (!existsSync(promptsPath)) {
        console.error("Prompts directory not found.");
        process.exit(1);
      }
      const stages = readdirSync(promptsPath, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort();

      if (!query) {
        console.log(`\n=== Governance AI Software Engineering Methodology Prompts (00 to 12) ===\n`);
        for (const stage of stages) {
          const files = readdirSync(resolve(promptsPath, stage)).filter((f) => f.endsWith(".md"));
          console.log(`  - ${stage} (${files.length} prompts)`);
        }
        console.log(
          `\nUsage: governance prompt <stage-or-keyword> (e.g. "governance prompt requirements" or "governance prompt 01")\n`,
        );
        return;
      }

      const matchedStage = stages.find((s) => s.toLowerCase().includes(query));
      if (matchedStage) {
        const stagePath = resolve(promptsPath, matchedStage);
        const files = readdirSync(stagePath).filter((f) => f.endsWith(".md"));
        console.log(`\n=== Prompts in: ${matchedStage} ===\n`);
        for (const file of files) {
          const content = readFileSync(resolve(stagePath, file), "utf8");
          console.log(`--- [${file}] ---`);
          console.log(content.trim());
          console.log("\n");
        }
      } else {
        console.error(`No prompt stage found matching "${query}". Available stages:`);
        console.log(stages.map((s) => `  - ${s}`).join("\n"));
        process.exit(1);
      }
    },
  },
};

function printHelp() {
  console.log(`
================================================================
   GOVERNANCE — Software Engineering Verification Engine
   "No code without proof"
================================================================

Usage:
   governance <command> [options]

Core Architecture & Decision Commands:
${Object.entries(COMMANDS)
  .filter(([cmd]) =>
    [
      "init",
      "status",
      "new:adr",
      "list:adr",
      "new:story",
      "new:threat",
      "new:characterization",
      "approve:spec",
      "deprecate:story",
      "rules",
      "install:hooks",
      "install:ci",
    ].includes(cmd),
  )
  .map(([name, meta]) => `   ${name.padEnd(16)} ${meta.description}`)
  .join("\n")}

Verification & Engineering Gates:
${Object.entries(COMMANDS)
  .filter(([cmd]) =>
    [
      "check",
      "verdict",
      "evidence:sign",
      "evidence:verify",
      "approvers:add",
      "trace",
      "mutate",
      "bench",
      "refactor:check",
      "i18n",
      "release",
      "release:verify",
      "audit:git",
      "audit:design",
      "secrets",
      "deps",
      "map",
      "context",
    ].includes(cmd),
  )
  .map(([name, meta]) => `   ${name.padEnd(16)} ${meta.description}`)
  .join("\n")}

Agent Control & Execution Gateway:
${Object.entries(COMMANDS)
  .filter(([cmd]) =>
    [
      "agent:init",
      "init:contract",
      "agent:audit",
      "agent:check",
      "agent:log",
      "agent:install-hook",
      "approve:change",
      "exec",
    ].includes(cmd),
  )
  .map(([name, meta]) => `   ${name.padEnd(18)} ${meta.description}`)
  .join("\n")}

Reference Demos & Methodology:
${Object.entries(COMMANDS)
  .filter(([cmd]) => ["prompt", "demo:mutate", "demo:bench"].includes(cmd))
  .map(([name, meta]) => `   ${name.padEnd(16)} ${meta.description}`)
  .join("\n")}

Options:
   --help, -h     Show this help guide
   --version, -v  Print Governance engine version
`);
}

function runScript(scriptRelativePath, extraArgs = []) {
  const fullPath = resolve(rootDir, scriptRelativePath);
  const result = spawnSync(process.execPath, [fullPath, ...extraArgs], {
    cwd: process.cwd(),
    stdio: "inherit",
  });
  process.exit(result.status ?? 0);
}

// Handle execution
if (!command || command === "--help" || command === "-h") {
  printHelp();
  process.exit(0);
}

if (command === "--version" || command === "-v") {
  console.log(`Governance Engine v${pkg.version}`);
  process.exit(0);
}

const targetCommand = COMMANDS[command];
if (targetCommand) {
  // Handle per-command --help / -h before executing (ignoring flags after "--" passthrough)
  const sepIdx = args.indexOf("--");
  const preSepArgs = sepIdx !== -1 ? args.slice(0, sepIdx) : args;
  if (preSepArgs.includes("--help") || preSepArgs.includes("-h")) {
    console.log(`\n${command} — ${targetCommand.description}\n`);
    process.exit(0);
  }
  targetCommand.action();
} else {
  console.error(`Unknown command: "${command}"\nRun "governance --help" to see available commands.`);
  process.exit(1);
}
