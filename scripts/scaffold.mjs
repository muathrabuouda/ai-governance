/**
 * Governance Scaffolding & Template Engine
 * Generates and populates standardized 3-pillar architectural documentation, ADRs, and agent rules for AI agents and developers.
 *
 * @copyright 2026 Muath R Abu Ouda <muathrabuouda@hotmail.com>
 * @license MIT
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, chmodSync } from "node:fs";
import { resolve, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { loadAgentContract } from "./agent-control.mjs";
import { recordGovernanceWrite } from "./gateway.mjs";
import { buildTraceabilityMatrix } from "./traceability.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, "..");
const templatesRootDir = resolve(rootDir, "templates");

/**
 * Resolves the workspace project root containing a given target documentation directory.
 *
 * @param {string} targetDocsDir
 * @returns {string}
 */
function resolveWorkspaceRoot(targetDocsDir) {
  const absDocs = resolve(targetDocsDir);
  const absCwd = resolve(process.cwd());
  const relFromCwd = relative(absCwd, absDocs);
  if (relFromCwd && !relFromCwd.startsWith("..") && !relFromCwd.includes(":")) {
    return absCwd;
  }
  return resolve(absDocs, "..");
}

/**
 * Normalizes text to a URL/filename-safe slug.
 * @param {string} text
 * @returns {string}
 */
export function slugify(text) {
  return String(text)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Reads the configured governance docs relative directory from `.governance/policy.json`.
 * Defaults to `"docs"` when not explicitly configured.
 *
 * @param {string} [projectRoot=process.cwd()]
 * @returns {string}
 */
export function getGovernanceDocsRelDir(projectRoot = process.cwd()) {
  const policyPath = resolve(projectRoot, ".governance", "policy.json");
  if (existsSync(policyPath)) {
    try {
      const policy = JSON.parse(readFileSync(policyPath, "utf8"));
      if (typeof policy.docs_dir === "string" && policy.docs_dir.trim() !== "") {
        return policy.docs_dir
          .trim()
          .replace(/\\/g, "/")
          .replace(/^\/+|\/+$/g, "");
      }
    } catch {
      // Fallback to default docs directory when policy JSON cannot be parsed.
    }
  }
  return "docs";
}

/**
 * Resolves target docs directory (uses `.governance/policy.json` `docs_dir` or defaults to `cwd/docs`).
 * @param {string} [customDir]
 * @param {string} [projectRoot=process.cwd()]
 * @returns {string}
 */
export function getDocsDir(customDir, projectRoot = process.cwd()) {
  if (customDir) {
    return resolve(customDir);
  }
  return resolve(projectRoot, getGovernanceDocsRelDir(projectRoot));
}

/**
 * Initializes a project's documentation suite from Governance templates into the 3-pillar structure.
 * Skips existing files by default to preserve user modifications unless overwrite is true.
 * @param {string} projectName
 * @param {string} [targetDocsDir]
 * @param {boolean} [overwrite=false]
 */
export function initDocs(
  projectName = "Governance Project",
  targetDocsDir = getDocsDir(),
  overwrite = false,
) {
  console.log(
    `\nInitializing Governance 3-pillar methodology documentation for "${projectName}"...\nTarget: ${targetDocsDir}\n`,
  );

  const foundationTarget = resolve(targetDocsDir, "foundation");
  const lifecycleTarget = resolve(targetDocsDir, "lifecycle");
  const standardsTarget = resolve(targetDocsDir, "standards");

  mkdirSync(foundationTarget, { recursive: true });
  mkdirSync(lifecycleTarget, { recursive: true });
  mkdirSync(standardsTarget, { recursive: true });
  mkdirSync(resolve(foundationTarget, "adr"), { recursive: true });
  mkdirSync(resolve(lifecycleTarget, "threat-model"), { recursive: true });

  const templatesMap = [
    // Index
    {
      src: resolve(templatesRootDir, "index.template.md"),
      dest: resolve(targetDocsDir, "index.md"),
      name: "docs/index.md",
    },
    // Foundation templates
    {
      src: resolve(templatesRootDir, "foundation", "01-brief.template.md"),
      dest: resolve(foundationTarget, "01-brief.md"),
      name: "foundation/01-brief.md",
    },
    {
      src: resolve(templatesRootDir, "foundation", "02-spec.template.md"),
      dest: resolve(foundationTarget, "02-spec.md"),
      name: "foundation/02-spec.md",
    },
    {
      src: resolve(templatesRootDir, "foundation", "03-domain.template.md"),
      dest: resolve(foundationTarget, "03-domain.md"),
      name: "foundation/03-domain.md",
    },
    {
      src: resolve(templatesRootDir, "foundation", "04-architecture.template.md"),
      dest: resolve(foundationTarget, "04-architecture.md"),
      name: "foundation/04-architecture.md",
    },
    // Lifecycle templates
    {
      src: resolve(templatesRootDir, "lifecycle", "progress.template.md"),
      dest: resolve(lifecycleTarget, "progress.md"),
      name: "lifecycle/progress.md",
    },
    {
      src: resolve(templatesRootDir, "lifecycle", "lessons.template.md"),
      dest: resolve(lifecycleTarget, "lessons.md"),
      name: "lifecycle/lessons.md",
    },
    {
      src: resolve(templatesRootDir, "lifecycle", "context-order.template.md"),
      dest: resolve(lifecycleTarget, "context-order.md"),
      name: "lifecycle/context-order.md",
    },
    // Standards templates
    {
      src: resolve(templatesRootDir, "standards", "definition-of-done.template.md"),
      dest: resolve(standardsTarget, "definition-of-done.md"),
      name: "standards/definition-of-done.md",
    },
    {
      src: resolve(templatesRootDir, "standards", "git-workflow.template.md"),
      dest: resolve(standardsTarget, "git-workflow.md"),
      name: "standards/git-workflow.md",
    },
    {
      src: resolve(templatesRootDir, "standards", "design-system.template.md"),
      dest: resolve(standardsTarget, "design-system.md"),
      name: "standards/design-system.md",
    },
    {
      src: resolve(templatesRootDir, "standards", "coding-standards.template.md"),
      dest: resolve(standardsTarget, "coding-standards.md"),
      name: "standards/coding-standards.md",
    },
    {
      src: resolve(templatesRootDir, "standards", "dependencies.template.md"),
      dest: resolve(standardsTarget, "dependencies.md"),
      name: "standards/dependencies.md",
    },
    {
      src: resolve(templatesRootDir, "standards", "agent-lifecycle.template.md"),
      dest: resolve(standardsTarget, "agent-lifecycle.md"),
      name: "standards/agent-lifecycle.md",
    },
    {
      src: resolve(templatesRootDir, "standards", "runbook.template.md"),
      dest: resolve(standardsTarget, "runbook.md"),
      name: "standards/runbook.md",
    },
  ];

  let createdCount = 0;
  let skippedCount = 0;

  for (const { src, dest, name } of templatesMap) {
    if (existsSync(src)) {
      if (existsSync(dest) && !overwrite) {
        console.log(`  - [SKIPPED] ${name} (already exists, use --force to overwrite)`);
        skippedCount++;
        continue;
      }
      const existed = existsSync(dest);
      let content = readFileSync(src, "utf8");
      content = content.replace(/\{\{PROJECT_TITLE\}\}/g, projectName);
      writeFileSync(dest, content, "utf8");
      console.log(`  [PASS] [${existed ? "UPDATED" : "CREATED"}] ${name}`);
      createdCount++;
    }
  }

  console.log(
    `\n[PASS] Governance 3-pillar documentation suite initialized: ${createdCount} written, ${skippedCount} preserved.`,
  );
}

/**
 * Formats a Prettier-compliant User Story & Acceptance Criteria block matching 02-spec.template.md.
 *
 * @param {number|string} storyNumber
 * @param {string} title
 * @returns {string}
 */
function formatStoryBlock(storyNumber, title) {
  const rows = [
    ["ID", "Given", "When", "Then"],
    [
      `${storyNumber}.1`,
      "Valid initial state and prerequisites met",
      "User triggers the action",
      "Operation succeeds and state transitions",
    ],
    [
      `${storyNumber}.2`,
      "Invalid or malformed inputs",
      "User attempts submission",
      "Request is rejected with a specific domain error",
    ],
  ];
  const widths = [0, 1, 2, 3].map((col) => Math.max(...rows.map((r) => r[col].length), 3));
  const padRow = (r) => `| ${r.map((cell, i) => cell.padEnd(widths[i])).join(" | ")} |`;
  const sepRow = `| ${widths.map((w) => `:${"-".repeat(w - 1)}`).join(" | ")} |`;

  return [
    `### Story ${storyNumber}: ${title}`,
    "",
    "**As a** [user role or system actor],  ",
    "**I want to** [action or capability desired],  ",
    "**So that** [business value or operational benefit achieved].",
    "",
    padRow(rows[0]),
    sepRow,
    padRow(rows[1]),
    padRow(rows[2]),
  ].join("\n");
}

/**
 * Adds a new story to the specification in docs/foundation/02-spec.md.
 * Replaces unfilled template placeholder stories ({{STORY_N_TITLE}}), while refusing
 * to overwrite real stories that already have non-placeholder titles.
 * @param {number|string} storyNumber
 * @param {string} title
 * @param {string} [targetDocsDir]
 */
export function addStory(storyNumber, title, targetDocsDir = getDocsDir()) {
  const specPath = resolve(targetDocsDir, "foundation", "02-spec.md");
  if (!existsSync(specPath)) {
    console.error(`\n[ERROR] Specification file not found at "${specPath}". Run "governance init" first.`);
    return false;
  }

  let currentContent = readFileSync(specPath, "utf8");
  const formattedStory = formatStoryBlock(storyNumber, title);

  // Replace unfilled template placeholder story (e.g. "### Story 1: {{STORY_1_TITLE}}") in place,
  // preserving a blank line before the following "---" separator or next heading so Prettier passes.
  const placeholderRegex = new RegExp(
    `###\\s+Story\\s+${storyNumber}\\s*:\\s*\\{\\{[^}]+\\}\\}[\\s\\S]*?(?:\\r?\\n)+(?=(?:---\\s*(?:\\r?\\n|$)|##\\s+|###\\s+Story\\s+))|###\\s+Story\\s+${storyNumber}\\s*:\\s*\\{\\{[^}]+\\}\\}[\\s\\S]*$`,
    "i",
  );

  if (placeholderRegex.test(currentContent)) {
    currentContent = currentContent.replace(placeholderRegex, (match, offset, full) => {
      const tail = full.slice(offset + match.length);
      return tail.length > 0 ? `${formattedStory}\n\n` : `${formattedStory}\n`;
    });
    writeFileSync(specPath, currentContent, "utf8");
    recordGovernanceWrite(specPath, "new:story", resolveWorkspaceRoot(targetDocsDir));
    console.log(
      `\n[PASS] [SUCCESS] Story ${storyNumber} ("${title}") replaced placeholder in foundation/02-spec.md`,
    );
  } else {
    // Prevent duplicate real story definition
    const storyPattern = new RegExp(`###\\s+Story\\s+${storyNumber}\\b`, "i");
    if (storyPattern.test(currentContent)) {
      console.error(
        `\n[ERROR] Story ${storyNumber} already exists in "${specPath}". Use a new story number.`,
      );
      return false;
    }

    // Insert at the end of Section 4 (before the next "## " section, e.g. "## 5. Non-Functional Requirements")
    const section4Match = currentContent.match(/^##\s+4\b[^\r\n]*/m);
    let insertedInSection4 = false;

    if (section4Match && section4Match.index !== undefined) {
      const afterSection4Start = section4Match.index + section4Match[0].length;
      const tail = currentContent.slice(afterSection4Start);
      const nextHeadingMatch = tail.match(/\r?\n(##\s+[^\r\n]+)/);

      if (nextHeadingMatch && nextHeadingMatch.index !== undefined) {
        const insertPos = afterSection4Start + nextHeadingMatch.index;
        const beforeRaw = currentContent.slice(0, insertPos).trimEnd();
        const afterRaw = currentContent.slice(insertPos).replace(/^\r?\n+/, "");
        const needsLeadingHr = !beforeRaw.endsWith("---");
        const prefix = needsLeadingHr ? "\n\n---\n\n" : "\n\n";
        currentContent = `${beforeRaw}${prefix}${formattedStory}\n\n---\n\n${afterRaw}`;
        insertedInSection4 = true;
      }
    }

    if (!insertedInSection4) {
      currentContent = `${currentContent.trimEnd()}\n\n---\n\n${formattedStory}\n`;
    }

    writeFileSync(specPath, currentContent, "utf8");
    recordGovernanceWrite(specPath, "new:story", resolveWorkspaceRoot(targetDocsDir));
    console.log(
      `\n[PASS] [SUCCESS] Story ${storyNumber} ("${title}") ${insertedInSection4 ? "inserted into Section 4 of" : "appended to"} foundation/02-spec.md`,
    );
  }

  // Update lifecycle/progress.md
  const progressPath = resolve(targetDocsDir, "lifecycle", "progress.md");
  if (existsSync(progressPath)) {
    let progressContent = readFileSync(progressPath, "utf8");
    const progressEntry = `- [ ] Story ${storyNumber}: ${title} (Pending)\n`;
    if (!progressContent.includes(`Story ${storyNumber}:`)) {
      progressContent += progressEntry;
      writeFileSync(progressPath, progressContent, "utf8");
      recordGovernanceWrite(progressPath, "new:story", resolveWorkspaceRoot(targetDocsDir));
      console.log(`[PASS] [UPDATED] lifecycle/progress.md updated with Story ${storyNumber}`);
    }
  }

  return true;
}

/**
 * Creates a new Architecture Decision Record (ADR) in docs/foundation/adr/.
 * @param {string} title
 * @param {string} [targetDocsDir]
 */
export function addAdr(title, targetDocsDir = getDocsDir()) {
  const adrDir = resolve(targetDocsDir, "foundation", "adr");
  if (!existsSync(adrDir)) mkdirSync(adrDir, { recursive: true });

  const existingFiles = readdirSync(adrDir).filter((f) => f.endsWith(".md"));
  const existingNumbers = existingFiles
    .map((f) => {
      const match = f.match(/^([0-9]+)/);
      return match ? parseInt(match[1], 10) : 0;
    })
    .filter((n) => n > 0);
  const maxNum = existingNumbers.length > 0 ? Math.max(...existingNumbers) : 0;
  const nextNum = String(maxNum + 1).padStart(4, "0");
  const slug = slugify(title);
  const fileName = `${nextNum}-${slug}.md`;
  const destPath = resolve(adrDir, fileName);

  if (existsSync(destPath)) {
    console.error(`[FAIL] ADR file "${destPath}" already exists.`);
    return false;
  }

  const templatePath = resolve(templatesRootDir, "foundation", "adr.template.md");
  let content = existsSync(templatePath)
    ? readFileSync(templatePath, "utf8")
    : `# ADR-{{NUMBER}}: {{TITLE}}\n`;

  const today = new Date().toISOString().split("T")[0];
  content = content
    .replace(/\{\{NUMBER\}\}/g, nextNum)
    .replace(/\{\{TITLE\}\}/g, title)
    .replace(/\{\{DATE\}\}/g, today);

  writeFileSync(destPath, content, "utf8");
  recordGovernanceWrite(destPath, "new:adr", resolveWorkspaceRoot(targetDocsDir));
  console.log(`\n[PASS] [CREATED] ADR created at docs/foundation/adr/${fileName}`);
  return true;
}

/**
 * Extracts the ADR status from Markdown content.
 * Returns "UNSET" when the status field is missing, blank, or still an unfilled template placeholder ({{STATUS}}).
 *
 * @param {string} content
 * @returns {string}
 */
export function parseAdrStatus(content) {
  if (!content || typeof content !== "string") return "UNSET";
  const match = content.match(/^\s*(?:\*\*)?Status(?:\*\*)?\s*:\s*([^\n·|]+)/im);
  if (!match) return "UNSET";
  const raw = match[1].replace(/\*\*/g, "").trim();
  if (!raw || /\{\{[^}]+\}\}/.test(raw)) {
    return "UNSET";
  }
  return raw;
}

/**
 * Lists all Architecture Decision Records in the target project.
 * @param {string} [targetDocsDir]
 */
export function listAdrs(targetDocsDir = getDocsDir()) {
  const adrDir = resolve(targetDocsDir, "foundation", "adr");
  if (!existsSync(adrDir)) {
    console.log(`\nNo ADR directory found at ${adrDir}. Run "governance init" first.`);
    return;
  }

  const files = readdirSync(adrDir)
    .filter((f) => f.endsWith(".md"))
    .sort();
  if (files.length === 0) {
    console.log(`\nNo Architecture Decision Records found in ${adrDir}.`);
    console.log(`Run "governance new:adr <title>" to create your first decision.`);
    return;
  }

  console.log(`\n=== Architecture Decision Records (ADRs) ===\nPath: ${adrDir}\n`);
  for (const file of files) {
    const filePath = resolve(adrDir, file);
    const content = readFileSync(filePath, "utf8");
    const titleMatch = content.match(/^#\s+(.+)$/m);

    const title = titleMatch ? titleMatch[1] : file;
    const status = parseAdrStatus(content);
    console.log(`  - [${status.toUpperCase()}] ${file} — ${title}`);
  }
  console.log(`\nTotal: ${files.length} record(s)\n`);
}

/**
 * Displays an aggregated governance status report of the current workspace.
 * @param {string} [targetDocsDir]
 */
export function getStatus(targetDocsDir = getDocsDir()) {
  const projectRoot = existsSync(resolve(process.cwd(), ".governance"))
    ? process.cwd()
    : resolve(targetDocsDir, "..");
  console.log(`\n================================================================`);
  console.log(`   GOVERNANCE STATUS REPORT`);
  console.log(`   Target Workspace: ${projectRoot}`);
  console.log(`================================================================\n`);

  const progressPath = resolve(targetDocsDir, "lifecycle", "progress.md");
  const adrDir = resolve(targetDocsDir, "foundation", "adr");

  // Check Docs initialization
  if (!existsSync(targetDocsDir)) {
    console.log(`[WARN] Governance documentation suite NOT initialized.`);
    console.log(`       Run "governance init [project-name]" to initialize.\n`);
    return;
  }

  console.log(`[PASS] Documentation Suite: Initialized (${targetDocsDir})`);

  // Count ADRs (including UNSET / unfilled templates)
  if (existsSync(adrDir)) {
    const adrs = readdirSync(adrDir).filter((f) => f.endsWith(".md"));
    let unsetCount = 0;
    for (const file of adrs) {
      try {
        const content = readFileSync(resolve(adrDir, file), "utf8");
        if (parseAdrStatus(content) === "UNSET" || /\{\{[A-Z0-9_]+\}\}/.test(content)) {
          unsetCount++;
        }
      } catch {
        // Non-fatal
      }
    }
    if (unsetCount > 0) {
      console.log(
        `[WARN] Architecture Decision Records: ${adrs.length} ADR(s) documented (${unsetCount} UNSET / unfilled)`,
      );
    } else {
      console.log(`[INFO] Architecture Decision Records: ${adrs.length} ADR(s) documented`);
    }
  } else {
    console.log(`[INFO] Architecture Decision Records: 0 (Directory missing)`);
  }

  // Count Stories using traceability matrix as single source of truth (consistent with `governance trace`)
  const matrix = buildTraceabilityMatrix(projectRoot);
  const matrixEntries = Object.values(matrix || {});
  if (matrixEntries.length > 0) {
    const activeEntries = matrixEntries.filter((e) => !e.isDeprecated);
    const verifiedCount = activeEntries.filter((e) => e.status === "VERIFIED").length;
    const pendingCount = activeEntries.length - verifiedCount;
    const deprecatedCount = matrixEntries.length - activeEntries.length;
    const depSuffix = deprecatedCount > 0 ? ` (${deprecatedCount} Deprecated)` : "";
    console.log(
      `[INFO] Stories Lifecycle (from traceability): ${verifiedCount} Verified | ${pendingCount} Pending | Total: ${activeEntries.length}${depSuffix}`,
    );
  } else if (existsSync(progressPath)) {
    const progressContent = readFileSync(progressPath, "utf8");
    const completed = (progressContent.match(/- \[[xX]\]/g) || []).length;
    const pending = (progressContent.match(/- \[ \]/g) || []).length;
    console.log(
      `[INFO] Stories Lifecycle (from progress.md): ${completed} Completed | ${pending} Pending | Total: ${completed + pending}`,
    );
  }

  // Check Agent Rules
  const cursorRules = existsSync(resolve(projectRoot, ".cursorrules"));
  const claudeRules = existsSync(resolve(projectRoot, "CLAUDE.md"));
  const copilotRules = existsSync(resolve(projectRoot, ".github", "copilot-instructions.md"));

  console.log(`[INFO] Agent Rules Configuration:`);
  console.log(`   - .cursorrules: ${cursorRules ? "Configured" : "Not found"}`);
  console.log(`   - CLAUDE.md: ${claudeRules ? "Configured" : "Not found"}`);
  console.log(`   - Copilot instructions: ${copilotRules ? "Configured" : "Not found"}`);

  if (!cursorRules && !claudeRules && !copilotRules) {
    console.log(`[INFO] Tip: Run "governance rules" to generate agent instruction files automatically.\n`);
  } else {
    console.log();
  }
}

/**
 * Creates a new Threat Model for a story in docs/lifecycle/threat-model/.
 * @param {number|string} storyNumber
 * @param {string} [title]
 * @param {string} [targetDocsDir]
 */
export function addThreatModel(storyNumber, title = "Feature Security", targetDocsDir = getDocsDir()) {
  const threatDir = resolve(targetDocsDir, "lifecycle", "threat-model");
  if (!existsSync(threatDir)) mkdirSync(threatDir, { recursive: true });

  const fileName = `story-${storyNumber}.md`;
  const destPath = resolve(threatDir, fileName);

  if (existsSync(destPath)) {
    console.error(`[FAIL] Threat model for Story ${storyNumber} already exists at "${destPath}".`);
    return false;
  }

  const templatePath = resolve(templatesRootDir, "lifecycle", "threat-model.template.md");
  let content = existsSync(templatePath)
    ? readFileSync(templatePath, "utf8")
    : `# Threat Model: Story {{STORY_NUMBER}}\n`;

  const today = new Date().toISOString().split("T")[0];
  content = content
    .replace(/\{\{STORY_NUMBER\}\}/g, String(storyNumber))
    .replace(/\{\{STORY_TITLE\}\}/g, title)
    .replace(/\{\{DATE\}\}/g, today);

  writeFileSync(destPath, content, "utf8");
  recordGovernanceWrite(destPath, "new:threat", resolveWorkspaceRoot(targetDocsDir));
  console.log(`\n[PASS] [CREATED] Threat model created at docs/lifecycle/threat-model/${fileName}`);
  return true;
}

const AGENT_RULES_START_TAG = "<!-- BEGIN GOVERNANCE INVARIANTS -->";
const AGENT_RULES_END_TAG = "<!-- END GOVERNANCE INVARIANTS -->";

/**
 * Builds the canonical managed governance rules block dynamically from the project's
 * Agent Governance Contract (.governance/agent-contract.json merged with defaults).
 *
 * @param {string} [projectRoot]
 * @returns {string}
 */
export function buildManagedAgentRules(projectRoot = process.cwd()) {
  const contract = loadAgentContract(projectRoot);
  const protectedBullets = (contract.protectedPaths || []).map((p) => `  - ${p}`).join("\n");

  const gatewayLines = [];
  if (contract.enforceGateway || contract.forbiddenActions?.arbitraryExecution) {
    gatewayLines.push(
      "- Active Execution Gateway: Route all file modifications and shell commands through `governance exec -- <command>` (or `governance exec --action=<type> --target=<path> -- <command>`). Direct edits outside the gateway fail `governance agent:audit`.",
    );
  }

  const activeForbidden = Object.entries(contract.forbiddenActions || {})
    .filter(([, enabled]) => Boolean(enabled))
    .map(([key]) => key);
  if (activeForbidden.length > 0) {
    gatewayLines.push(`- Forbidden Actions: ${activeForbidden.join(", ")}.`);
  }

  return `${AGENT_RULES_START_TAG}
# AI Agent Governance & Engineering Invariants (Managed by ai-governance-engine)
# Core Law: "No code without proof"

## 1. Core Principles
- Spec-First: Never write production code without an explicit specification and acceptance criteria.
- Test-Driven Development (TDD): Always write failing tests first (red), then implementation (green), then refactor.
- Test Protection: You are strictly forbidden from weakening, commenting out, or deleting existing tests to pass builds.
- Architecture Decision Records (ADRs): Never alter fundamental architecture patterns without consulting or creating an ADR.

## 2. Invariants & Standards
- Result Pattern: Prefer Result/Outcome envelopes over unhandled raw exceptions.
- Domain Boundaries: Respect Hexagonal / Clean Architecture boundaries (Ports & Adapters).
- Design System: Adhere strictly to the 70-20-10 color balance. Never use primary green as a large canvas background.
- Conventional Commits: Formulate atomic commits strictly following conventional commit standards.

## 3. Agent Permission Boundaries & Protected Paths
${gatewayLines.join("\n")}
- The following paths are strictly protected from automated agent modification without explicit human signoff:
${protectedBullets}
- Human Sign-Off: When a human intentionally modifies a protected file, record a SHA-256-bound approval with \`governance approve:change <path> --actor=<name>\` before committing.
- Modifying protected paths or deleting test files will cause an immediate failure during "governance agent:audit".
${AGENT_RULES_END_TAG}`;
}

/**
 * Generates AI agent instructions (.cursorrules, CLAUDE.md, and .github/copilot-instructions.md).
 * Uses managed comment tags to preserve existing user instructions and merge safely.
 * @param {string} [projectRoot]
 */
export function generateAgentRules(projectRoot = process.cwd()) {
  console.log(`\nGenerating AI Agent Governance Rules in: ${projectRoot}...\n`);

  const startTag = AGENT_RULES_START_TAG;
  const endTag = AGENT_RULES_END_TAG;
  const managedRules = buildManagedAgentRules(projectRoot);

  /**
   * Merges managed block into existing file content or creates fresh.
   * @param {string} filePath
   */
  function safeMergeFile(filePath) {
    if (existsSync(filePath)) {
      const existing = readFileSync(filePath, "utf8");
      if (existing.includes(startTag) && existing.includes(endTag)) {
        // Replace existing managed block
        const regex = new RegExp(`${startTag}[\\s\\S]*?${endTag}`, "m");
        const updated = existing.replace(regex, managedRules);
        writeFileSync(filePath, updated, "utf8");
      } else {
        // Append managed block to existing instructions
        const updated = existing.trimEnd() + "\n\n" + managedRules + "\n";
        writeFileSync(filePath, updated, "utf8");
      }
    } else {
      writeFileSync(filePath, managedRules + "\n", "utf8");
    }
  }

  // 1. .cursorrules
  const cursorRulesPath = resolve(projectRoot, ".cursorrules");
  safeMergeFile(cursorRulesPath);
  recordGovernanceWrite(cursorRulesPath, "rules", projectRoot);
  console.log(`  [PASS] [MANAGED] .cursorrules`);

  // 2. CLAUDE.md
  const claudeRulesPath = resolve(projectRoot, "CLAUDE.md");
  safeMergeFile(claudeRulesPath);
  recordGovernanceWrite(claudeRulesPath, "rules", projectRoot);
  console.log(`  [PASS] [MANAGED] CLAUDE.md`);

  // 3. .github/copilot-instructions.md
  const githubDir = resolve(projectRoot, ".github");
  if (!existsSync(githubDir)) mkdirSync(githubDir, { recursive: true });
  const copilotRulesPath = resolve(githubDir, "copilot-instructions.md");
  safeMergeFile(copilotRulesPath);
  recordGovernanceWrite(copilotRulesPath, "rules", projectRoot);
  console.log(`  [PASS] [MANAGED] .github/copilot-instructions.md`);

  console.log(
    `\n[PASS] Agent governance rules successfully integrated without overwriting custom instructions.\n`,
  );
}

/**
 * Verifies that the managed governance invariants block in CLAUDE.md, .cursorrules,
 * and .github/copilot-instructions.md matches what buildManagedAgentRules() generates.
 * Detects tampering or drift in agent rule files during `governance check`.
 *
 * @param {string} [projectRoot]
 * @returns {{ ok: boolean, violations: string[], checkedFiles: string[] }}
 */
export function verifyAgentRulesIntegrity(projectRoot = process.cwd()) {
  const ruleFiles = ["CLAUDE.md", ".cursorrules", ".github/copilot-instructions.md"];
  const expectedBlock = buildManagedAgentRules(projectRoot).replace(/\r\n/g, "\n").trim();
  const violations = [];
  const checkedFiles = [];

  for (const relFile of ruleFiles) {
    const absPath = resolve(projectRoot, relFile);
    if (!existsSync(absPath)) continue;

    const raw = readFileSync(absPath, "utf8").replace(/\r\n/g, "\n");
    const hasStart = raw.includes(AGENT_RULES_START_TAG);
    const hasEnd = raw.includes(AGENT_RULES_END_TAG);

    if (!hasStart && !hasEnd) {
      // Unmanaged custom file — skip unless managed markers were partially stripped
      continue;
    }

    checkedFiles.push(relFile);

    if (!hasStart || !hasEnd) {
      violations.push(
        `${relFile}: managed governance rules markers are corrupted or incomplete. Run "governance rules" to restore.`,
      );
      continue;
    }

    const match = raw.match(new RegExp(`${AGENT_RULES_START_TAG}[\\s\\S]*?${AGENT_RULES_END_TAG}`, "m"));
    const actualBlock = match ? match[0].trim() : "";

    if (actualBlock !== expectedBlock) {
      violations.push(
        `${relFile}: managed governance rules block was modified or drifted from agent-contract.json. Run "governance rules" to restore.`,
      );
    }
  }

  return {
    ok: violations.length === 0,
    violations,
    checkedFiles,
  };
}

/**
 * Installs Git commit-msg hook to validate Conventional Commits before a commit is created.
 * Preserves any existing commit-msg hook by appending safely and fails closed if CLI is missing.
 *
 * @param {string} [projectRoot]
 * @returns {boolean}
 */
export function installCommitMsgHook(projectRoot = process.cwd()) {
  const gitDir = resolve(projectRoot, ".git");
  if (!existsSync(gitDir)) {
    console.error(`\n[ERROR] No .git directory found at "${projectRoot}". Run "git init" first.`);
    return false;
  }

  const hooksDir = resolve(gitDir, "hooks");
  if (!existsSync(hooksDir)) mkdirSync(hooksDir, { recursive: true });

  const hookMarker = "# --- GOVERNANCE COMMIT-MSG VERIFICATION ---";
  const commitMsgSnippet = `
${hookMarker}
if command -v governance >/dev/null 2>&1; then
  governance audit:git --message-file="$1" || exit 1
elif [ -f "./bin/governance.mjs" ]; then
  node ./bin/governance.mjs audit:git --message-file="$1" || exit 1
elif command -v npx >/dev/null 2>&1; then
  npx --yes github:muathrabuouda/ai-governance audit:git --message-file="$1" || exit 1
else
  echo "[FAIL] Governance CLI not found. Commit message validation aborted (Fail-Closed)." >&2
  exit 1
fi
# --- END GOVERNANCE COMMIT-MSG VERIFICATION ---
`;

  const commitMsgPath = resolve(hooksDir, "commit-msg");
  if (existsSync(commitMsgPath)) {
    const existingContent = readFileSync(commitMsgPath, "utf8");
    if (!existingContent.includes(hookMarker)) {
      writeFileSync(commitMsgPath, existingContent.trimEnd() + "\n" + commitMsgSnippet, "utf8");
      console.log(`[PASS] Governance commit-msg hook appended to existing .git/hooks/commit-msg`);
    }
  } else {
    writeFileSync(commitMsgPath, `#!/usr/bin/env sh\n` + commitMsgSnippet, "utf8");
    console.log(`[PASS] New Governance Git commit-msg hook installed at .git/hooks/commit-msg`);
  }

  try {
    chmodSync(commitMsgPath, 0o755);
  } catch {
    // Windows permissions
  }

  return true;
}

/**
 * Installs Git pre-commit and commit-msg enforcement hooks in target repository.
 * Preserves any existing hooks by appending safely and enforces real exit codes.
 * @param {string} [projectRoot]
 */
export function installGitHooks(projectRoot = process.cwd()) {
  const gitDir = resolve(projectRoot, ".git");
  if (!existsSync(gitDir)) {
    console.error(`\n[ERROR] No .git directory found at "${projectRoot}". Run "git init" first.`);
    return false;
  }

  const hooksDir = resolve(gitDir, "hooks");
  if (!existsSync(hooksDir)) mkdirSync(hooksDir, { recursive: true });

  const hookMarker = "# --- GOVERNANCE PRE-COMMIT VERIFICATION ---";
  const governanceSnippet = `
${hookMarker}
echo "[INFO] Running Governance Pre-Commit Verification on project..."
if command -v governance >/dev/null 2>&1; then
  governance check || exit 1
elif command -v npx >/dev/null 2>&1; then
  npx --no-install github:muathrabuouda/ai-governance check || exit 1
fi
# --- END GOVERNANCE PRE-COMMIT ---
`;

  const preCommitPath = resolve(hooksDir, "pre-commit");

  if (existsSync(preCommitPath)) {
    const existingContent = readFileSync(preCommitPath, "utf8");
    if (existingContent.includes(hookMarker)) {
      console.log(`\n[INFO] Governance hook is already installed in .git/hooks/pre-commit.`);
    } else {
      // Append to existing hook without overwriting user's tools (e.g. Pint, Husky, Pest)
      writeFileSync(preCommitPath, existingContent.trimEnd() + "\n" + governanceSnippet, "utf8");
      console.log(`\n[PASS] Governance verification hook appended to existing .git/hooks/pre-commit`);
    }
  } else {
    // Create new executable hook
    const newHook = `#!/usr/bin/env sh\n` + governanceSnippet;
    writeFileSync(preCommitPath, newHook, "utf8");
    console.log(`\n[PASS] New Governance Git pre-commit hook installed at .git/hooks/pre-commit`);
  }

  try {
    chmodSync(preCommitPath, 0o755);
  } catch {
    // Windows permissions
  }

  installCommitMsgHook(projectRoot);
  return true;
}

/**
 * Derives the Ugarit release tag (e.g. "v1.02.29") matching the currently running
 * ai-governance-engine package.json version so generated CI workflows are strictly pinned.
 *
 * @returns {string}
 */
export function getPinnedGovernanceTag() {
  try {
    const pkg = JSON.parse(readFileSync(resolve(rootDir, "package.json"), "utf8"));
    const match = String(pkg.version || "").match(/^(\d+)\.(\d+)\.(\d+)$/);
    if (match) {
      const [, maj, min, pat] = match;
      return `v${Number(maj)}.${String(Number(min)).padStart(2, "0")}.${String(Number(pat)).padStart(2, "0")}`;
    }
  } catch {
    // Fallback below
  }
  return "v1.00.00";
}

/**
 * Returns the pinned GitHub package spec for the running ai-governance-engine release.
 *
 * @returns {string}
 */
export function getPinnedGovernanceSpec() {
  return `github:muathrabuouda/ai-governance#${getPinnedGovernanceTag()}`;
}

/**
 * Audits `.github/workflows/*.{yml,yaml}` for unpinned `github:<owner>/<repo>` package specs
 * (missing `#<tag|sha>` or referencing floating branch refs such as `#main`/`#master`/`#HEAD`).
 *
 * @param {string} [projectRoot]
 * @returns {{ ok: boolean, warnings: string[], scannedFiles: string[] }}
 */
export function auditCiWorkflowPinning(projectRoot = process.cwd()) {
  const workflowsDir = resolve(projectRoot, ".github", "workflows");
  const warnings = [];
  const scannedFiles = [];

  if (!existsSync(workflowsDir)) {
    return { ok: true, warnings, scannedFiles };
  }

  const files = readdirSync(workflowsDir)
    .filter((f) => /\.ya?ml$/i.test(f))
    .sort();
  const pinnedExampleTag = getPinnedGovernanceTag();
  const floatingRefs = new Set(["main", "master", "develop", "head"]);
  const specRegex = /\bgithub:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:#([^\s"'`]+))?/g;

  for (const file of files) {
    const relPath = `.github/workflows/${file}`;
    scannedFiles.push(relPath);
    let content = "";
    try {
      content = readFileSync(resolve(workflowsDir, file), "utf8");
    } catch {
      continue;
    }

    let match;
    while ((match = specRegex.exec(content)) !== null) {
      const fullSpec = match[0];
      const repoSlug = match[1];
      const ref = match[2];
      if (!ref || floatingRefs.has(ref.toLowerCase())) {
        warnings.push(
          `${relPath}: unpinned GitHub package spec "${fullSpec}" — pin to a release tag (e.g. "github:${repoSlug}#${pinnedExampleTag}") or commit SHA.`,
        );
      }
    }
  }

  return {
    ok: warnings.length === 0,
    warnings,
    scannedFiles,
  };
}

/**
 * Verifies that `.github/workflows/governance-gate.yml` (when present) has not been weakened:
 * requires a non-floating pinned `github:muathrabuouda/ai-governance#<tag|sha>` spec running
 * `check --fail-on-review` and a pinned `agent:audit --base=` step for pull requests.
 *
 * @param {string} [projectRoot]
 * @returns {{ ok: boolean, violations: string[], checkedFile: string|null }}
 */
export function verifyCiGateIntegrity(projectRoot = process.cwd()) {
  const relPath = ".github/workflows/governance-gate.yml";
  const absPath = resolve(projectRoot, relPath);
  if (!existsSync(absPath)) {
    return { ok: true, violations: [], checkedFile: null };
  }

  let content = "";
  try {
    content = readFileSync(absPath, "utf8");
  } catch (err) {
    return {
      ok: false,
      violations: [`${relPath}: unable to read CI merge gate workflow (${err.message}).`],
      checkedFile: relPath,
    };
  }

  const floatingRefs = new Set(["main", "master", "develop", "head"]);
  const activeLines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));

  const isPinnedSpec = (line) => {
    const m = line.match(/\bgithub:muathrabuouda\/ai-governance#([^\s"'`]+)/);
    return Boolean(m && m[1] && !floatingRefs.has(m[1].toLowerCase()));
  };

  const hasPinnedFailOnReviewCheck = activeLines.some(
    (line) => isPinnedSpec(line) && /\bcheck\b/.test(line) && /--fail-on-review\b/.test(line),
  );
  const hasPinnedPrDiffAudit = activeLines.some(
    (line) => isPinnedSpec(line) && /\bagent:audit\b/.test(line) && /--base=/.test(line),
  );

  const violations = [];
  if (!hasPinnedFailOnReviewCheck) {
    violations.push(
      `${relPath}: missing pinned "check --fail-on-review" merge gate step (expected github:muathrabuouda/ai-governance#<tag> check --fail-on-review). Run "governance install:ci --force" to restore.`,
    );
  }
  if (!hasPinnedPrDiffAudit) {
    violations.push(
      `${relPath}: missing pinned PR diff audit step (expected github:muathrabuouda/ai-governance#<tag> agent:audit --base=...). Run "governance install:ci --force" to restore.`,
    );
  }

  return {
    ok: violations.length === 0,
    violations,
    checkedFile: relPath,
  };
}

/**
 * Generates an automated GitHub Actions CI/CD governance gate workflow in .github/workflows/governance-gate.yml.
 * Installs target stack dependencies (PHP Composer, Node npm, Gradle) before executing the verification gate.
 * @param {string} [projectRoot]
 * @param {boolean} [force]
 */
export function installCiWorkflow(projectRoot = process.cwd(), force = false) {
  const workflowsDir = resolve(projectRoot, ".github", "workflows");
  if (!existsSync(workflowsDir)) {
    mkdirSync(workflowsDir, { recursive: true });
  }

  const workflowPath = resolve(workflowsDir, "governance-gate.yml");

  if (existsSync(workflowPath) && !force) {
    console.log(
      `[WARN] CI workflow already exists at .github/workflows/governance-gate.yml. Use --force to overwrite.`,
    );
    return false;
  }

  const hasComposer = existsSync(resolve(projectRoot, "composer.json"));
  const hasPackageJson = existsSync(resolve(projectRoot, "package.json"));
  const hasGradle =
    existsSync(resolve(projectRoot, "build.gradle")) || existsSync(resolve(projectRoot, "build.gradle.kts"));
  const hasPython =
    existsSync(resolve(projectRoot, "requirements.txt")) ||
    existsSync(resolve(projectRoot, "pyproject.toml"));

  // Detect PHP version from composer.json
  let phpVersion = "8.4";
  if (hasComposer) {
    try {
      const composer = JSON.parse(readFileSync(resolve(projectRoot, "composer.json"), "utf8"));
      const phpReq = composer?.require?.php;
      if (phpReq) {
        const match = phpReq.match(/(\d+\.\d+)/);
        if (match) phpVersion = match[1];
      }
    } catch {
      // fallback to 8.4
    }
  }

  let stackSteps = "";

  if (hasComposer) {
    stackSteps += `
      - name: Setup PHP
        uses: shivammathur/setup-php@v2
        with:
          php-version: '${phpVersion}'
          extensions: mbstring, xml, ctype, iconv, intl, pdo_sqlite
          coverage: none

      - name: Install Composer Dependencies
        run: composer install --no-interaction --prefer-dist --optimize-autoloader
`;
  }

  if (hasPackageJson) {
    stackSteps += `
      - name: Install Node Dependencies
        run: |
          if [ -f package-lock.json ]; then
            npm ci
          else
            npm install
          fi
`;
  }

  if (hasGradle) {
    stackSteps += `
      - name: Setup Java
        uses: actions/setup-java@v4
        with:
          distribution: 'temurin'
          java-version: 17

      - name: Grant Execute Permission for Gradlew
        run: chmod +x gradlew
`;
  }

  if (hasPython) {
    stackSteps += `
      - name: Setup Python
        uses: actions/setup-python@v5
        with:
          python-version: '3.12'
          cache: 'pip'

      - name: Install Python Dependencies & Test Runners
        run: |
          python -m pip install --upgrade pip
          if [ -f requirements.txt ]; then
            pip install -r requirements.txt
          fi
          pip install pytest mypy
`;
  }

  const pinnedSpec = getPinnedGovernanceSpec();

  const workflowContent = `name: AI Governance Verification Gate

on:
  push:
    branches: [main, master, develop]
  pull_request:
    branches: [main, master, develop]

concurrency:
  group: \${{ github.workflow }}-\${{ github.ref }}
  cancel-in-progress: true

jobs:
  governance-gate:
    name: Verification Pipeline & Invariants
    runs-on: ubuntu-latest

    steps:
      - name: Checkout Code
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Enforce Gitleaks Security Audit
        uses: gitleaks/gitleaks-action@v2
        env:
          GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}

      - name: Setup Node.js Environment
        uses: actions/setup-node@v4
        with:
          node-version: 22
${stackSteps}
      - name: Run AI Governance Verification Gate
        # Merge gate: --fail-on-review fails CI when verdict is REQUIRES_REVIEW (e.g. unfilled ADRs or unpinned workflows).
        # Remove --fail-on-review to allow REQUIRES_REVIEW merges, or add --strict to enforce all optional gates.
        run: |
          npx --yes ${pinnedSpec} check --fail-on-review

      - name: Audit Pull Request Diff Against Agent Contract
        if: github.event_name == 'pull_request'
        run: |
          npx --yes ${pinnedSpec} agent:audit --base=origin/\${{ github.base_ref }}
`;

  writeFileSync(workflowPath, workflowContent, "utf8");
  recordGovernanceWrite(workflowPath, "install:ci", projectRoot);
  console.log(`\n[PASS] Governance CI workflow installed at .github/workflows/governance-gate.yml`);
  console.log(`[INFO] Enforce via GitHub repository settings:`);
  console.log(`       Settings -> Branches -> Add rule (or Rulesets)`);
  console.log(`       Enable "Require status checks to pass before merging"`);
  console.log(`       Select required check: "Verification Pipeline & Invariants"\n`);
  return true;
}
