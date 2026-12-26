/**
 * Governed Release & Tag Verification Engine
 * Binds Git release tags to fresh APPROVED governance verdicts, cryptographic signatures,
 * verified story criteria, NFR budgets, i18n parity, and generated CHANGELOG entries.
 *
 * @copyright 2026 Muath R Abu Ouda <muathrabuouda@hotmail.com>
 * @license MIT
 */

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadPolicy } from "./policy-engine.mjs";
import { getEvidenceDir, verifyVerdictIntegrity } from "./verdict-engine.mjs";
import { auditActiveStoryCriteriaVerification, buildTraceabilityMatrix } from "./traceability.mjs";
import { extractNfrBudgets, loadLatestBenchReport } from "./bench-engine.mjs";
import { runI18nAudit } from "./i18n-audit.mjs";
import { recordGovernanceWrite } from "./gateway.mjs";

/**
 * Normalizes a release version string into a tag name (`v<version>`).
 * Rejects empty strings or illegal tag characters.
 *
 * @param {string} rawVersion
 * @returns {string|null}
 */
export function normalizeReleaseTag(rawVersion) {
  const trimmed = String(rawVersion || "").trim();
  if (!trimmed) return null;
  const tag = trimmed.startsWith("v") ? trimmed : `v${trimmed}`;
  if (!/^v\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(tag)) {
    return null;
  }
  return tag;
}

/**
 * Computes canonical SHA-256 digest of a release record (excluding `recordDigest`).
 *
 * @param {object} record
 * @returns {string}
 */
function computeReleaseRecordDigest(record) {
  const clone = { ...record };
  delete clone.recordDigest;
  return createHash("sha256").update(JSON.stringify(clone)).digest("hex");
}

/**
 * Checks whether the Git working tree has uncommitted changes outside `.governance/evidence/`.
 *
 * @param {string} projectRoot
 * @returns {{ clean: boolean, dirtyFiles: string[], error?: string }}
 */
function checkCleanTreeForRelease(projectRoot) {
  try {
    const raw = execFileSync("git", ["status", "--porcelain", "-uall"], {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const dirtyFiles = raw
      .split(/\r?\n/)
      .filter((l) => l.length >= 4)
      .map((l) => l.slice(3).trim().replace(/^"|"$/g, "").replace(/\\/g, "/"))
      .filter((p) => !p.startsWith(".governance/evidence/"));
    return { clean: dirtyFiles.length === 0, dirtyFiles };
  } catch (err) {
    return { clean: false, dirtyFiles: [], error: err.message };
  }
}

/**
 * Collects commits since the most recent reachable Git tag (or all commits on HEAD).
 *
 * @param {string} projectRoot
 * @returns {{ lastTag: string|null, commits: Array<{ sha: string, subject: string }> }}
 */
function collectCommitsSinceLastTag(projectRoot) {
  let lastTag = null;
  try {
    lastTag =
      execFileSync("git", ["describe", "--tags", "--abbrev=0", "--match", "v[0-9]*"], {
        cwd: projectRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim() || null;
  } catch {
    lastTag = null;
  }

  const rangeArgs = lastTag
    ? ["log", `${lastTag}..HEAD`, "--pretty=format:%H%x09%s"]
    : ["log", "--pretty=format:%H%x09%s"];

  let out = "";
  try {
    out = execFileSync("git", rangeArgs, {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return { lastTag, commits: [] };
  }

  const commits = out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const [sha, ...rest] = line.split("\t");
      return { sha, subject: rest.join("\t") };
    });

  return { lastTag, commits };
}

/**
 * Builds a Keep-a-Changelog section from Conventional Commits since the last tag.
 *
 * @param {string} tag
 * @param {Array<{ sha: string, subject: string }>} commits
 * @returns {string}
 */
function buildChangelogSection(tag, commits) {
  const today = new Date().toISOString().split("T")[0];
  const added = [];
  const fixed = [];
  const changed = [];

  for (const c of commits) {
    const subj = c.subject.trim();
    if (/^feat(?:\([^)]*\))?:/i.test(subj)) {
      added.push(subj);
    } else if (/^fix(?:\([^)]*\))?:/i.test(subj)) {
      fixed.push(subj);
    } else if (!/^chore\(release\):/i.test(subj)) {
      changed.push(subj);
    }
  }

  const lines = [`## [${tag}] - ${today}`, ""];
  if (added.length > 0) {
    lines.push("### Added", "");
    for (const a of added) lines.push(`- ${a}`);
    lines.push("");
  }
  if (fixed.length > 0) {
    lines.push("### Fixed", "");
    for (const f of fixed) lines.push(`- ${f}`);
    lines.push("");
  }
  if (changed.length > 0) {
    lines.push("### Changed", "");
    for (const ch of changed) lines.push(`- ${ch}`);
    lines.push("");
  }
  if (added.length === 0 && fixed.length === 0 && changed.length === 0) {
    lines.push("### Changed", "", `- Release ${tag}.`, "");
  }

  return lines.join("\n").trimEnd();
}

/**
 * Prepends a release section into CHANGELOG.md (creating the file if absent).
 *
 * @param {string} projectRoot
 * @param {string} tag
 * @param {Array<{ sha: string, subject: string }>} commits
 * @returns {string} Path to CHANGELOG.md
 */
function updateChangelogFile(projectRoot, tag, commits) {
  const changelogPath = resolve(projectRoot, "CHANGELOG.md");
  const section = buildChangelogSection(tag, commits);

  if (!existsSync(changelogPath)) {
    const initial = `# Changelog\n\nAll notable changes to this project will be documented in this file.\n\n${section}\n`;
    writeFileSync(changelogPath, initial, "utf8");
    return changelogPath;
  }

  const existing = readFileSync(changelogPath, "utf8");
  const firstHeading = existing.match(/^##\s+/m);
  if (firstHeading && firstHeading.index !== undefined) {
    const updated =
      existing.slice(0, firstHeading.index) + section + "\n\n" + existing.slice(firstHeading.index);
    writeFileSync(changelogPath, updated, "utf8");
  } else {
    writeFileSync(changelogPath, `${existing.trimEnd()}\n\n${section}\n`, "utf8");
  }
  return changelogPath;
}

/**
 * Creates a governed release: validates all release gates, writes `.governance/releases/<tag>.json`,
 * updates `CHANGELOG.md`, commits the release record, and creates an annotated/signed Git tag
 * carrying the verdict digest and release record digest.
 *
 * @param {string} versionArg
 * @param {{ strict?: boolean }} [options]
 * @param {string} [projectRoot]
 * @returns {object}
 */
export function createGovernedRelease(versionArg, options = {}, projectRoot = process.cwd()) {
  const tag = normalizeReleaseTag(versionArg);
  if (!tag) {
    return {
      ok: false,
      violations: [
        `Invalid release version "${versionArg || ""}". Expected format like "v1.0.0" or "1.0.0".`,
      ],
    };
  }

  const violations = [];

  // 1. Check tag does not already exist
  try {
    const existingTag = execFileSync("git", ["tag", "-l", tag], {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (existingTag === tag) {
      violations.push(`Git tag "${tag}" already exists.`);
    }
  } catch (err) {
    return {
      ok: false,
      tag,
      violations: [`[Fail-Closed] Not a valid Git repository: ${err.message}`],
    };
  }

  // 2. Resolve current HEAD
  let sourceCommit = "";
  try {
    sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch (err) {
    return {
      ok: false,
      tag,
      violations: [`[Fail-Closed] Unable to resolve HEAD commit: ${err.message}`],
    };
  }

  // 3. Clean working tree outside .governance/evidence/
  const treeCheck = checkCleanTreeForRelease(projectRoot);
  if (!treeCheck.clean) {
    violations.push(
      treeCheck.error
        ? `Unable to inspect working tree: ${treeCheck.error}`
        : `Working tree is dirty (${treeCheck.dirtyFiles.length} uncommitted file(s) outside .governance/evidence/: ${treeCheck.dirtyFiles.slice(0, 5).join(", ")}). Commit or stash changes first.`,
    );
  }

  // 4. Fresh, intact, APPROVED verdict (--fail-on-review semantics)
  let policy;
  try {
    policy = loadPolicy(projectRoot, options.strict ? "strict" : undefined);
  } catch (err) {
    return { ok: false, tag, violations: [`Policy error: ${err.message}`] };
  }
  const isStrict =
    Boolean(options.strict) || policy.profile === "strict" || Boolean(policy.strictKeyEnforcement);

  const evidenceDir = getEvidenceDir(projectRoot);
  const verdictPath = resolve(evidenceDir, "verdict.json");
  let verdictObj = null;
  if (existsSync(verdictPath)) {
    try {
      verdictObj = JSON.parse(readFileSync(verdictPath, "utf8"));
    } catch {
      verdictObj = null;
    }
  }

  const verifyRes = verifyVerdictIntegrity(projectRoot);
  if (!verifyRes.valid) {
    violations.push(
      ...(verifyRes.violations.length > 0 ? verifyRes.violations : ["Verdict integrity check failed."]),
    );
  }
  if (!verdictObj || verdictObj.verdict !== "APPROVED") {
    violations.push(
      `Release requires an APPROVED verdict (current: ${verdictObj ? verdictObj.verdict : "MISSING"}). Run "governance check --fail-on-review" first.`,
    );
  }
  if (verifyRes.freshness?.checked && !verifyRes.freshness.fresh) {
    violations.push(`Verdict is stale: ${verifyRes.freshness.reason}`);
  }
  if (isStrict && !verifyRes.signatureVerified) {
    violations.push(
      `Strict release requires a verified detached GPG signature from an authorized approver (${verifyRes.signatureError || "missing_signature"}). Run "governance evidence:sign".`,
    );
  }

  // 5. All active stories VERIFIED
  const matrix = buildTraceabilityMatrix(projectRoot);
  const criteriaAudit = auditActiveStoryCriteriaVerification(matrix, projectRoot);
  if (!criteriaAudit.ok) {
    violations.push(...criteriaAudit.violations);
  }
  for (const [sNum, entry] of Object.entries(matrix)) {
    if (!entry || entry.isDeprecated || !entry.isApproved || !entry.hasSpec) continue;
    const hasArtifacts =
      (Array.isArray(entry.implementations) && entry.implementations.length > 0) ||
      (Array.isArray(entry.tests) && entry.tests.length > 0);
    if (hasArtifacts && entry.status !== "VERIFIED") {
      violations.push(
        `Story ${sNum} is "${entry.status}" (all active stories must be VERIFIED before release).`,
      );
    }
  }

  // 6. NFR performance budgets passing (when budgeted NFRs exist)
  const budgetedNfrs = extractNfrBudgets(projectRoot).filter((n) => n.budgetMs !== null);
  let nfrResults = [];
  if (budgetedNfrs.length > 0) {
    const benchReport = loadLatestBenchReport(projectRoot);
    if (!benchReport || !Array.isArray(benchReport.results)) {
      violations.push(
        "Budgeted NFRs exist in 02-spec.md, but .governance/evidence/bench.json is missing. Run 'governance bench'.",
      );
    } else {
      nfrResults = benchReport.results;
      const byId = new Map(benchReport.results.map((r) => [r.id, r]));
      for (const nfr of budgetedNfrs) {
        const b = byId.get(nfr.id);
        if (!b || b.status !== "PASSED") {
          violations.push(`Performance ${nfr.id} did not pass (${b ? b.status : "NOT_MEASURED"}).`);
        }
      }
    }
  }

  // 7. i18n parity passing (when locale files exist)
  const i18nReport = runI18nAudit(projectRoot);
  if (i18nReport.hasLocales && !i18nReport.ok) {
    violations.push(
      `i18n parity check failed (${i18nReport.violations.length} violation(s)). Run 'governance i18n'.`,
    );
  }

  if (violations.length > 0) {
    return { ok: false, tag, violations };
  }

  // Build release record
  const { lastTag, commits } = collectCommitsSinceLastTag(projectRoot);
  const sigPath = resolve(evidenceDir, "verdict.json.asc");
  const detachedSignature = existsSync(sigPath) ? readFileSync(sigPath, "utf8").trim() : null;

  const storiesSummary = {};
  for (const [sNum, entry] of Object.entries(matrix)) {
    if (entry.isDeprecated) continue;
    storiesSummary[sNum] = {
      status: entry.status,
      criteriaTotal: entry.criteriaTraceability?.totalCriteria || 0,
      criteriaPassed: entry.criteriaTraceability?.passedCriteria?.length || 0,
      mutation: entry.mutation
        ? {
            score: entry.mutation.score,
            killed: entry.mutation.killed,
            total: entry.mutation.total,
            survived: entry.mutation.survived,
          }
        : null,
    };
  }

  const verdictDigest = verdictObj.contentDigest?.value || verdictObj.signature || "";
  const releaseRecord = {
    version: tag,
    releasedAt: new Date().toISOString(),
    sourceCommit,
    previousTag: lastTag,
    verdict: {
      status: verdictObj.verdict,
      digest: verdictDigest,
      timestamp: verdictObj.timestamp,
      profile: verdictObj.policyProfile,
    },
    signature: {
      signed: verifyRes.signaturePresent,
      verified: verifyRes.signatureVerified,
      signerKey: verifyRes.signerKey || null,
      detachedSignature,
    },
    stories: storiesSummary,
    nfrs: nfrResults,
    i18n: {
      checked: i18nReport.hasLocales,
      ok: i18nReport.ok,
      locales: i18nReport.locales,
    },
    commitsSinceLastTag: commits,
  };
  releaseRecord.recordDigest = computeReleaseRecordDigest(releaseRecord);

  // Write release record & update CHANGELOG.md
  const releasesDir = resolve(projectRoot, ".governance", "releases");
  mkdirSync(releasesDir, { recursive: true });
  const recordRelPath = `.governance/releases/${tag}.json`;
  const recordAbsPath = resolve(projectRoot, recordRelPath);
  writeFileSync(recordAbsPath, JSON.stringify(releaseRecord, null, 2) + "\n", "utf8");
  recordGovernanceWrite(recordAbsPath, "release", projectRoot);

  const changelogAbsPath = updateChangelogFile(projectRoot, tag, commits);
  recordGovernanceWrite(changelogAbsPath, "release", projectRoot);

  // Stage release record, CHANGELOG.md, and unignored evidence files
  const filesToStage = [recordRelPath, "CHANGELOG.md"];
  for (const evFile of [
    ".governance/evidence/verdict.json",
    ".governance/evidence/verdict.json.asc",
    ".governance/evidence/report.md",
  ]) {
    const absEv = resolve(projectRoot, evFile);
    if (!existsSync(absEv)) continue;
    const ig = spawnSync("git", ["check-ignore", "-q", evFile], { cwd: projectRoot });
    if (ig.status !== 0) {
      filesToStage.push(evFile);
    }
  }

  execFileSync("git", ["add", ...filesToStage], {
    cwd: projectRoot,
    stdio: ["ignore", "pipe", "pipe"],
  });

  const commitArgs = ["commit", "-m", `chore(release): release ${tag}`];
  if (!isStrict) {
    commitArgs.splice(1, 0, "--no-gpg-sign");
  }
  const commitRes = spawnSync("git", commitArgs, {
    cwd: projectRoot,
    encoding: "utf8",
  });
  if (commitRes.status !== 0) {
    return {
      ok: false,
      tag,
      violations: [`Failed to commit release record: ${(commitRes.stderr || commitRes.stdout).trim()}`],
    };
  }

  const releaseCommit = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: projectRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();

  const tagMessage = [
    `Release ${tag}`,
    "",
    `Source-Commit: ${sourceCommit}`,
    `Verdict: ${verdictObj.verdict}`,
    `Verdict-Digest: ${verdictDigest}`,
    `Record-Digest: ${releaseRecord.recordDigest}`,
    `Signer-Key: ${verifyRes.signerKey || "unsigned"}`,
  ].join("\n");

  const tagArgs = isStrict ? ["tag", "-s", tag, "-m", tagMessage] : ["tag", "-a", tag, "-m", tagMessage];
  const tagRes = spawnSync("git", tagArgs, {
    cwd: projectRoot,
    encoding: "utf8",
  });
  if (tagRes.status !== 0) {
    return {
      ok: false,
      tag,
      violations: [`Failed to create Git tag "${tag}": ${(tagRes.stderr || tagRes.stdout).trim()}`],
    };
  }

  return {
    ok: true,
    tag,
    sourceCommit,
    releaseCommit,
    recordPath: recordRelPath,
    verdictDigest,
    recordDigest: releaseRecord.recordDigest,
    signerKey: verifyRes.signerKey || null,
    violations: [],
  };
}

/**
 * Verifies a governed release tag against its embedded release record, verdict digest,
 * commit ancestry, release-commit scope, and (in strict mode) authorized approver signature.
 *
 * @param {string} tagName
 * @param {{ strict?: boolean }} [options]
 * @param {string} [projectRoot]
 * @returns {object}
 */
export function verifyGovernedRelease(tagName, options = {}, projectRoot = process.cwd()) {
  const tag = String(tagName || "").trim();
  if (!tag) {
    return { valid: false, tag: "", violations: ["Tag name is required."] };
  }

  const violations = [];

  // 1. Resolve tagged commit
  let taggedCommit = "";
  try {
    taggedCommit = execFileSync("git", ["rev-list", "-n", "1", tag], {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return { valid: false, tag, violations: [`Git tag "${tag}" does not exist.`] };
  }

  // 2. Read tag annotation message
  let tagContents = "";
  try {
    tagContents = execFileSync("git", ["tag", "-l", "--format=%(contents)", tag], {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    tagContents = "";
  }

  const tagVerdictDigest = tagContents.match(/^Verdict-Digest:\s*(\S+)/m)?.[1] || null;
  const tagRecordDigest = tagContents.match(/^Record-Digest:\s*(\S+)/m)?.[1] || null;
  const tagSourceCommit = tagContents.match(/^Source-Commit:\s*(\S+)/m)?.[1] || null;

  if (!tagVerdictDigest || !tagRecordDigest) {
    violations.push(
      `Tag "${tag}" is not a governed release tag (missing Verdict-Digest / Record-Digest in tag annotation).`,
    );
  }

  // 3. Read release record directly from the tagged commit
  const recordRelPath = `.governance/releases/${tag}.json`;
  let record = null;
  try {
    const raw = execFileSync("git", ["show", `${tag}:${recordRelPath}`], {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    record = JSON.parse(raw);
  } catch {
    violations.push(
      `Release record "${recordRelPath}" not found or unreadable in tagged commit ${taggedCommit.slice(0, 8)}.`,
    );
    return { valid: false, tag, taggedCommit, violations };
  }

  // 4. Verify record digest integrity
  const recomputedDigest = computeReleaseRecordDigest(record);
  if (recomputedDigest !== record.recordDigest) {
    violations.push("Release record SHA-256 digest mismatch (record was tampered with).");
  }
  if (tagRecordDigest && tagRecordDigest !== recomputedDigest) {
    violations.push("Tag annotation Record-Digest does not match release record content.");
  }

  // 5. Verify verdict status & digest binding
  if (record.verdict?.status !== "APPROVED") {
    violations.push(
      `Release record verdict is "${record.verdict?.status || "UNKNOWN"}" (expected APPROVED).`,
    );
  }
  if (tagVerdictDigest && tagVerdictDigest !== record.verdict?.digest) {
    violations.push("Tag annotation Verdict-Digest does not match release record verdict digest.");
  }

  // 6. Verify sourceCommit is the immediate parent of the tagged release commit
  try {
    const parentSha = execFileSync("git", ["rev-parse", `${taggedCommit}^`], {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (record.sourceCommit !== parentSha) {
      violations.push(
        `Release sourceCommit (${String(record.sourceCommit).slice(0, 8)}) does not match parent of tagged commit (${parentSha.slice(0, 8)}).`,
      );
    }
    if (tagSourceCommit && tagSourceCommit !== record.sourceCommit) {
      violations.push("Tag annotation Source-Commit does not match release record sourceCommit.");
    }

    // 7. Verify release commit only modified release/changelog/evidence files
    const changedInRelease = execFileSync("git", ["diff", "--name-only", `${parentSha}..${taggedCommit}`], {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split(/\r?\n/)
      .map((l) => l.trim().replace(/\\/g, "/"))
      .filter(Boolean);

    const allowedReleaseFile = (p) =>
      p === recordRelPath || p === "CHANGELOG.md" || p.startsWith(".governance/evidence/");
    const unexpected = changedInRelease.filter((p) => !allowedReleaseFile(p));
    if (unexpected.length > 0) {
      violations.push(
        `Release commit modified unexpected file(s) outside release/evidence/CHANGELOG: ${unexpected.join(", ")}.`,
      );
    }
  } catch (err) {
    violations.push(`Unable to verify release commit ancestry: ${err.message}`);
  }

  // 8. Strict signature verification
  if (options.strict) {
    if (!record.signature?.verified || !record.signature?.signerKey) {
      violations.push(
        "Strict release verification requires a verified authorized approver signature in the release record.",
      );
    }
  }

  return {
    valid: violations.length === 0,
    tag,
    taggedCommit,
    sourceCommit: record.sourceCommit,
    verdictDigest: record.verdict?.digest || null,
    recordDigest: record.recordDigest || null,
    signerKey: record.signature?.signerKey || null,
    violations,
  };
}

/**
 * Formats `governance release` output for terminal display.
 *
 * @param {object} res
 * @returns {string}
 */
export function formatReleaseTerminal(res) {
  const lines = [
    `\n================================================================`,
    `   GOVERNED RELEASE ENGINE`,
    `================================================================`,
  ];
  if (res.ok) {
    lines.push(`[PASS] Governed release ${res.tag} created successfully!`);
    lines.push(`  Release Record:  ${res.recordPath}`);
    lines.push(`  Source Commit:   ${res.sourceCommit.slice(0, 12)}`);
    lines.push(`  Release Commit:  ${res.releaseCommit.slice(0, 12)}`);
    lines.push(`  Verdict Digest:  ${String(res.verdictDigest).slice(0, 16)}...`);
    lines.push(`  Record Digest:   ${String(res.recordDigest).slice(0, 16)}...`);
    lines.push(`  Signer Key:      ${res.signerKey || "unsigned (standard mode)"}`);
  } else {
    lines.push(`[FAIL] Governed release ${res.tag || ""} refused (${res.violations.length} violation(s)):`);
    for (const v of res.violations) {
      lines.push(`  - ${v}`);
    }
  }
  lines.push(`================================================================\n`);
  return lines.join("\n");
}

/**
 * Formats `governance release:verify` output for terminal display.
 *
 * @param {object} res
 * @returns {string}
 */
export function formatReleaseVerifyTerminal(res) {
  const lines = [
    `\n================================================================`,
    `   GOVERNED RELEASE VERIFICATION`,
    `================================================================`,
    `Tag:            ${res.tag}`,
  ];
  if (res.taggedCommit) lines.push(`Tagged Commit:  ${res.taggedCommit.slice(0, 12)}`);
  if (res.sourceCommit) lines.push(`Source Commit:  ${res.sourceCommit.slice(0, 12)}`);
  if (res.verdictDigest) lines.push(`Verdict Digest: ${String(res.verdictDigest).slice(0, 16)}...`);
  if (res.signerKey) lines.push(`Signer Key:     ${res.signerKey}`);

  if (res.valid) {
    lines.push(`\n[PASS] Release ${res.tag} verified: tag, release record, and verdict digest match.`);
  } else {
    lines.push(`\n[FAIL] Release ${res.tag} verification failed (${res.violations.length} violation(s)):`);
    for (const v of res.violations) {
      lines.push(`  - ${v}`);
    }
  }
  lines.push(`================================================================\n`);
  return lines.join("\n");
}
