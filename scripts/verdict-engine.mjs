/**
 * Governance Verdict & Evidence Engine
 * Generates cryptographic proof artifacts (verdict.json and report.md)
 * documenting gate verification outcomes, committer attestation, and compliance verdicts.
 *
 * @copyright 2026 Muath R Abu Ouda <muathrabuouda@hotmail.com>
 * @license MIT
 */

import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { GateStatus } from "./policy-engine.mjs";
import { getGitAttestation, isKeyFingerprintAuthorized, loadGovernanceState } from "./state-guardian.mjs";

/**
 * Returns path to .governance/evidence directory in target project.
 * @param {string} projectRoot
 * @returns {string}
 */
export function getEvidenceDir(projectRoot = process.cwd()) {
  const dir = resolve(projectRoot, ".governance", "evidence");
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  return dir;
}

/**
 * Computes sha256 hash of text or object.
 * @param {string|object} data
 * @returns {string}
 */
export function hashData(data) {
  const text = typeof data === "string" ? data : JSON.stringify(data);
  return createHash("sha256").update(text.trim()).digest("hex");
}

/**
 * Generates and persists machine-readable verdict.json and human-readable report.md.
 *
 * @param {object} params
 * @param {Array<object>} params.gateResults
 * @param {object} params.policy
 * @param {Array<object>} params.stacks
 * @param {number} params.startTime
 * @param {string} [projectRoot]
 * @returns {object} The complete verdict payload
 */
export function generateVerdict({ gateResults, policy, stacks, startTime }, projectRoot = process.cwd()) {
  const endTime = Date.now();
  const durationMs = endTime - (startTime || endTime);
  const gitMeta = getGitAttestation(projectRoot);
  const state = loadGovernanceState(projectRoot);

  const failedGates = gateResults.filter((g) => !g.passed && g.blocking);
  const warningGates = gateResults.filter((g) => g.status === GateStatus.REQUIRES_REVIEW);

  let overallVerdict = "APPROVED";
  let summaryReason = "All active verification gates passed";

  if (failedGates.length > 0) {
    overallVerdict = "REJECTED";
    summaryReason = `${failedGates.length} required verification gate(s) failed: ${failedGates.map((g) => g.name || g.key).join(", ")}`;
  } else if (warningGates.length > 0 || policy.profile === "lenient") {
    overallVerdict = "REQUIRES_REVIEW";
    summaryReason =
      warningGates.length > 0
        ? `${warningGates.length} gate(s) completed with warnings or require review: ${warningGates.map((g) => g.name || g.key).join(", ")}`
        : "Executed under lenient policy profile";
  }

  const rawVerdict = {
    version: "1.0.0",
    verdict: overallVerdict,
    summary: summaryReason,
    timestamp: new Date().toISOString(),
    durationMs,
    environment: {
      platform: process.platform,
      nodeVersion: process.version,
      cwd: projectRoot,
    },
    attestation: {
      isGit: gitMeta.isGit,
      userName: gitMeta.userName,
      userEmail: gitMeta.userEmail,
      commitSha: gitMeta.commitSha,
      treeHash: gitMeta.treeHash,
      signatureStatus: gitMeta.signatureStatus || "N",
      signerName: gitMeta.signerName || "",
      signerKey: gitMeta.signerKey || "",
      stateHeadAnchor: state.headAnchor || "unanchored",
    },
    policy: {
      profile: policy.profile,
      failOnWarning: policy.fail_on_warning,
    },
    stacks: stacks.map((s) => ({
      name: s.name,
      type: s.type,
      hasInstalledDeps: s.hasInstalledDeps,
    })),
    gates: gateResults.map((g) => ({
      key: g.key,
      name: g.name,
      required: g.required,
      status: g.status,
      passed: g.passed,
      blocking: g.blocking,
      message: g.message || "",
      findings: Array.isArray(g.findings) ? g.findings : [],
      warnings: Array.isArray(g.warnings) ? g.warnings : [],
    })),
  };

  // Generate cryptographic content digest of verdict payload
  const digestValue = hashData(rawVerdict);
  const verdict = {
    ...rawVerdict,
    contentDigest: {
      algorithm: "sha256",
      value: digestValue,
    },
    gitAttestation: {
      isGit: gitMeta.isGit,
      author: `${gitMeta.userName || "Unknown"} <${gitMeta.userEmail || "unknown"}>`,
      commitSha: gitMeta.commitSha,
      treeHash: gitMeta.treeHash,
      commitSignatureStatus: gitMeta.signatureStatus || "N",
      commitSignerName: gitMeta.signerName || null,
      commitSignerKey: gitMeta.signerKey || null,
      commitSignerFingerprint: gitMeta.signerFingerprint || null,
      verified: gitMeta.signatureStatus === "G",
    },
    evidenceAttestation: {
      signed: false,
      type: "content_digest_only",
      signatureFile: null,
      verified: false,
      signerKey: null,
      description:
        "Unsigned (Integrity guaranteed via SHA-256 Content Digest; run 'governance evidence:sign' to attest)",
    },
    // Retained for backward-compatible consumption
    digitalProof: {
      type: gitMeta.signatureStatus === "G" ? "git-commit-gpg" : "none",
      status: gitMeta.signatureStatus || "N",
      signerName: gitMeta.signerName || null,
      signerKey: gitMeta.signerKey || null,
      signerKeyId: gitMeta.signerKeyId || null,
      signerFingerprint: gitMeta.signerFingerprint || null,
      verified: gitMeta.signatureStatus === "G",
    },
    signature: digestValue,
  };

  const evidenceDir = getEvidenceDir(projectRoot);
  const verdictPath = resolve(evidenceDir, "verdict.json");
  const reportPath = resolve(evidenceDir, "report.md");
  const sigAscPath = resolve(evidenceDir, "verdict.json.asc");

  // Step 1: Initialize fixed attestation protocol declaration before writing to disk
  // Declares the cryptographic proof scheme (RFC 4880 detached OpenPGP) without circular mutation.
  verdict.evidenceAttestation = {
    scheme: "rfc4880-detached-openpgp",
    signatureFile: "verdict.json.asc",
    contentDigestAlgorithm: "sha256",
    contentDigest: verdict.contentDigest.value,
    status: existsSync(sigAscPath) ? "detached_signature_present" : "detached_signature_pending",
    verifier: "governance evidence:verify",
  };

  // Step 2: Write canonical verdict payload to disk
  writeFileSync(verdictPath, JSON.stringify(verdict, null, 2), "utf8");

  // Step 3: Detached Signature Validation
  // If an existing signature file is present, test if it matches the newly generated file.
  // If stale or invalid, delete it to maintain fail-closed integrity.
  if (existsSync(sigAscPath)) {
    const sigVerification = verifyEvidenceSignature(projectRoot);
    if (!sigVerification.verified) {
      try {
        unlinkSync(sigAscPath);
      } catch {
        // Ignore unlink error
      }
      verdict.evidenceAttestation.status = "detached_signature_pending";
    }
  }

  // Step 4: Generate Human-Readable Markdown Report reflecting dynamic verified status
  const currentVerification = verifyEvidenceSignature(projectRoot);
  const reportVerdict = {
    ...verdict,
    liveAttestation: currentVerification.verified
      ? {
          signed: true,
          verified: true,
          signerKey: currentVerification.signerKey,
          description: `Cryptographically verified via detached GPG signature (key: ${currentVerification.signerKey})`,
        }
      : {
          signed: false,
          verified: false,
          signerKey: null,
          description:
            "Unsigned (New verdict generated. Run 'governance evidence:sign' to cryptographically attest)",
        },
  };
  const reportMarkdown = generateReportMarkdown(reportVerdict);
  writeFileSync(reportPath, reportMarkdown, "utf8");

  return verdict;
}

/**
 * Resolves a truthful, consistent badge for a gate result.
 * Prevents skipped or non-configured gates from displaying a false [PASS] badge.
 *
 * @param {object} gate
 * @returns {string} Truthful status badge: [PASS], [FAIL], [SKIP], [NOT CONFIGURED], [WARN]
 */
export function getGateBadge(gate) {
  if (gate.status === GateStatus.PASSED) {
    return "[PASS]";
  }
  if (gate.status === GateStatus.FAILED) {
    return "[FAIL]";
  }
  if (gate.status === GateStatus.SKIPPED) {
    return "[SKIP]";
  }
  if (gate.status === GateStatus.NOT_CONFIGURED) {
    return gate.blocking === false ? "[NOT CONFIGURED]" : gate.passed ? "[NOT CONFIGURED]" : "[FAIL]";
  }
  if (gate.status === GateStatus.REQUIRES_REVIEW) {
    return "[WARN]";
  }
  return gate.passed ? "[PASS]" : "[FAIL]";
}

/**
 * Formats human-readable markdown report from verdict object.
 * @param {object} verdict
 * @returns {string}
 */
export function generateReportMarkdown(verdict) {
  const badgeMap = {
    APPROVED: "[VERDICT: APPROVED]",
    REJECTED: "[VERDICT: REJECTED]",
    REQUIRES_REVIEW: "[VERDICT: REQUIRES REVIEW]",
  };

  const gateRows = verdict.gates
    .map((g) => {
      const statusBadge = getGateBadge(g);
      const requiredStr = g.required ? "Required" : "Optional";
      const safeMessage = String(g.message || "")
        .replace(/\r?\n+/g, "; ")
        .replace(/\|/g, "\\|");
      return `| ${statusBadge} ${g.name} | ${requiredStr} | ${g.status} | ${safeMessage} |`;
    })
    .join("\n");

  const gatesWithDetails = verdict.gates.filter(
    (g) =>
      (Array.isArray(g.findings) && g.findings.length > 0) ||
      (Array.isArray(g.warnings) && g.warnings.length > 0),
  );
  const findingsSection =
    gatesWithDetails.length > 0
      ? `\n### Detailed Gate Findings\n\n${gatesWithDetails
          .map((g) => {
            const items = [
              ...(Array.isArray(g.findings) ? g.findings : []).map(
                (f) => `- ${String(f).replace(/\r?\n+/g, " ")}`,
              ),
              ...(Array.isArray(g.warnings) ? g.warnings : []).map(
                (w) => `- [WARN] ${String(w).replace(/\r?\n+/g, " ")}`,
              ),
            ];
            return `#### ${g.name}\n\n${items.join("\n")}`;
          })
          .join("\n\n")}\n`
      : "";

  const stackList = verdict.stacks.map((s) => `- **${s.name}** (${s.type})`).join("\n");

  // Derive displayed provenance from the hashed attestation block first (never solely from unhashed mirrors)
  const hashedAttest = verdict.attestation || {};
  const gitAttest = verdict.gitAttestation || hashedAttest;
  const displayAuthor = hashedAttest.userName
    ? `${hashedAttest.userName} <${hashedAttest.userEmail || "unknown"}>`
    : gitAttest.author || "Unknown <unknown>";
  const displayCommitSha = hashedAttest.commitSha || gitAttest.commitSha || "0000000000";
  const displayTreeHash = hashedAttest.treeHash || gitAttest.treeHash || "0000000000";
  const sigStatus = hashedAttest.signatureStatus || gitAttest.commitSignatureStatus || "N";
  const gitSigDescription =
    sigStatus === "G"
      ? `Valid (Signed by ${hashedAttest.signerName || gitAttest.commitSignerName || "Verified Key"} [${hashedAttest.signerKey || gitAttest.commitSignerKey || "GPG/SSH"}])`
      : sigStatus === "N"
        ? "Unsigned"
        : `Status ${sigStatus}`;

  const evidenceAttest = verdict.liveAttestation || verdict.evidenceAttestation || {};
  const rawEvidenceDesc = evidenceAttest.description || "SHA-256 Digest Only";
  const evidenceSigDescription = evidenceAttest.signed
    ? `Verified (${rawEvidenceDesc})`
    : /^Unsigned\b/i.test(rawEvidenceDesc)
      ? rawEvidenceDesc
      : `Unsigned (${rawEvidenceDesc})`;

  return `# Governance Verification Report

> **Verdict:** **${badgeMap[verdict.verdict] || verdict.verdict}**  
> **Summary:** ${verdict.summary}  
> **Timestamp:** ${verdict.timestamp} (${verdict.durationMs}ms)  
> **Content Digest (SHA-256):** \`${verdict.contentDigest?.value || verdict.signature}\`  
> **Evidence Digital Attestation:** ${evidenceSigDescription}  
> **Git Commit Attestation:** ${gitSigDescription}

---

## Evidence Integrity & Attestation

- **Content Digest Algorithm:** \`${verdict.contentDigest?.algorithm || "sha256"}\`
- **Digest Value:** \`${verdict.contentDigest?.value || verdict.signature}\`
- **Detached GPG Attestation:** ${evidenceSigDescription}
- **Signature File:** \`${evidenceAttest.signatureFile || "none (run 'governance evidence:sign')"}\`

## Git Provenance & Commit Attestation

- **Committer:** ${displayAuthor}
- **Git Commit:** \`${displayCommitSha.slice(0, 10)}\` (Tree: \`${displayTreeHash.slice(0, 10)}\`)
- **Git Commit Signature:** ${gitSigDescription}
- **State Head Anchor:** \`${(verdict.attestation?.stateHeadAnchor || "unanchored").slice(0, 16)}...\`
- **Policy Profile:** \`${verdict.policy.profile}\` (Fail on warning: ${verdict.policy.failOnWarning})

## Detected Engineering Stacks

${stackList}

---

## Gate Verification Matrix

| Gate | Requirement | Status | Diagnostics & Proof |
| :--- | :--- | :--- | :--- |
${gateRows}
${findingsSection}
---

_Generated automatically by AI Governance Platform — "No code without proof"_
`;
}

/**
 * Compares a verdict's recorded commit/tree against the current Git HEAD and working tree.
 * Detects stale verdicts produced for older commits or modified working trees outside .governance/evidence/.
 *
 * @param {object} verdictData
 * @param {string} [projectRoot]
 * @returns {{
 *   checked: boolean,
 *   fresh: boolean,
 *   commitMatches: boolean,
 *   treeMatches: boolean,
 *   dirtyWorkTree: boolean,
 *   dirtyFiles: string[],
 *   verdictCommit: string|null,
 *   currentHead: string|null,
 *   reason: string|null
 * }}
 */
export function checkVerdictFreshness(verdictData, projectRoot = process.cwd()) {
  const gitMeta = getGitAttestation(projectRoot);
  const verdictCommit = verdictData?.attestation?.commitSha || null;
  const verdictTree = verdictData?.attestation?.treeHash || null;
  const zeroSha = "0000000000000000000000000000000000000000";

  if (!gitMeta.isGit || !verdictCommit || verdictCommit === zeroSha) {
    return {
      checked: false,
      fresh: true,
      commitMatches: true,
      treeMatches: true,
      dirtyWorkTree: false,
      dirtyFiles: [],
      verdictCommit,
      currentHead: gitMeta.isGit ? gitMeta.commitSha : null,
      reason: null,
    };
  }

  const currentHead = gitMeta.commitSha;
  const currentTree = gitMeta.treeHash;
  const commitMatches = verdictCommit === currentHead;
  const treeMatches = !verdictTree || verdictTree === zeroSha || verdictTree === currentTree;

  const dirtyFiles = [];
  try {
    const statusOut = execSync("git status --porcelain -uall", {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    for (const line of statusOut.split(/\r?\n/)) {
      if (line.length < 4) continue;
      const rawPath = line.slice(3).trim();
      const target = (rawPath.includes(" -> ") ? rawPath.split(" -> ")[1] : rawPath)
        .replace(/^"|"$/g, "")
        .replace(/\\/g, "/")
        .replace(/^\.\//, "");
      if (target === ".governance/evidence" || target.startsWith(".governance/evidence/")) {
        continue;
      }
      dirtyFiles.push(target);
    }
  } catch {
    // Non-fatal if git status fails
  }

  const dirtyWorkTree = dirtyFiles.length > 0;
  const fresh = commitMatches && treeMatches && !dirtyWorkTree;

  let reason = null;
  if (!commitMatches) {
    reason = `Verdict is for ${verdictCommit.slice(0, 7)}, HEAD is ${currentHead.slice(0, 7)}`;
  } else if (!treeMatches) {
    reason = `Verdict tree ${verdictTree.slice(0, 7)} differs from HEAD tree ${currentTree.slice(0, 7)}`;
  } else if (dirtyWorkTree) {
    reason = `Working tree has ${dirtyFiles.length} uncommitted change(s) outside .governance/evidence/`;
  }

  return {
    checked: true,
    fresh,
    commitMatches,
    treeMatches,
    dirtyWorkTree,
    dirtyFiles,
    verdictCommit,
    currentHead,
    reason,
  };
}

/**
 * Verifies the cryptographic content digest, semantic consistency, and detached GPG signature
 * of .governance/evidence/verdict.json.
 * Detects manual tampering even when no GPG signature is attached.
 *
 * @param {string} [projectRoot]
 * @returns {{
 *   valid: boolean,
 *   tampered: boolean,
 *   digestValid: boolean,
 *   consistentVerdict: boolean,
 *   computedDigest: string|null,
 *   recordedDigest: string|null,
 *   signaturePresent: boolean,
 *   signatureVerified: boolean,
 *   signerKey: string|null,
 *   signatureError: string|null,
 *   violations: string[],
 *   verdict: object|null
 * }}
 */
export function verifyVerdictIntegrity(projectRoot = process.cwd()) {
  const evidenceDir = resolve(projectRoot, ".governance", "evidence");
  const verdictPath = resolve(evidenceDir, "verdict.json");
  const sigAscPath = resolve(evidenceDir, "verdict.json.asc");

  if (!existsSync(verdictPath)) {
    return {
      valid: false,
      tampered: false,
      digestValid: false,
      consistentVerdict: false,
      computedDigest: null,
      recordedDigest: null,
      signaturePresent: existsSync(sigAscPath),
      signatureVerified: false,
      signerKey: null,
      signatureError: "verdict_file_missing",
      violations: ["Evidence file .governance/evidence/verdict.json not found."],
      verdict: null,
    };
  }

  let data;
  try {
    data = JSON.parse(readFileSync(verdictPath, "utf8"));
  } catch (err) {
    return {
      valid: false,
      tampered: true,
      digestValid: false,
      consistentVerdict: false,
      computedDigest: null,
      recordedDigest: null,
      signaturePresent: existsSync(sigAscPath),
      signatureVerified: false,
      signerKey: null,
      signatureError: "verdict_json_corrupt",
      violations: [`verdict.json is corrupted or invalid JSON: ${err.message}`],
      verdict: null,
    };
  }

  const violations = [];

  // 1. Recompute canonical SHA-256 content digest over the exact payload fields hashed in generateVerdict()
  const canonicalPayload = {
    version: data.version,
    verdict: data.verdict,
    summary: data.summary,
    timestamp: data.timestamp,
    durationMs: data.durationMs,
    environment: data.environment,
    attestation: data.attestation,
    policy: data.policy,
    stacks: data.stacks,
    gates: data.gates,
  };

  const computedDigest = hashData(canonicalPayload);
  const recordedDigest = data.contentDigest?.value || data.signature || null;
  let digestValid = true;

  if (!recordedDigest) {
    digestValid = false;
    violations.push("Missing SHA-256 content digest in verdict.json.");
  } else if (computedDigest !== recordedDigest) {
    digestValid = false;
    violations.push(
      `Content digest mismatch! verdict.json was manually modified (expected ${recordedDigest.slice(0, 12)}..., computed ${computedDigest.slice(0, 12)}...).`,
    );
  }

  if (data.signature && data.signature !== computedDigest) {
    digestValid = false;
    if (!violations.some((v) => v.includes("Content digest mismatch"))) {
      violations.push(
        `Top-level signature digest mismatch in verdict.json (expected ${String(data.signature).slice(0, 12)}..., computed ${computedDigest.slice(0, 12)}...).`,
      );
    }
  }

  if (data.evidenceAttestation?.contentDigest && data.evidenceAttestation.contentDigest !== computedDigest) {
    digestValid = false;
    if (!violations.some((v) => v.includes("Content digest mismatch"))) {
      violations.push("evidenceAttestation.contentDigest does not match computed SHA-256 digest.");
    }
  }

  // 2. Semantic consistency check: verdict status must agree with recorded gate outcomes
  let consistentVerdict = true;
  if (Array.isArray(data.gates)) {
    const blockingFailures = data.gates.filter((g) => !g.passed && g.blocking);
    if (blockingFailures.length > 0 && data.verdict !== "REJECTED") {
      consistentVerdict = false;
      violations.push(
        `Semantic inconsistency: verdict is "${data.verdict}" while ${blockingFailures.length} required blocking gate(s) failed.`,
      );
    }
  }

  // 2b. Provenance consistency check: unhashed gitAttestation fields must agree with hashed attestation
  if (data.gitAttestation && data.attestation) {
    const expectedAuthor = `${data.attestation.userName || "Unknown"} <${data.attestation.userEmail || "unknown"}>`;
    if (
      data.gitAttestation.commitSha !== undefined &&
      data.gitAttestation.commitSha !== data.attestation.commitSha
    ) {
      consistentVerdict = false;
      violations.push(
        `Provenance tampering: gitAttestation.commitSha ("${data.gitAttestation.commitSha}") disagrees with hashed attestation.commitSha ("${data.attestation.commitSha}").`,
      );
    }
    if (
      data.gitAttestation.treeHash !== undefined &&
      data.gitAttestation.treeHash !== data.attestation.treeHash
    ) {
      consistentVerdict = false;
      violations.push(
        `Provenance tampering: gitAttestation.treeHash ("${data.gitAttestation.treeHash}") disagrees with hashed attestation.treeHash ("${data.attestation.treeHash}").`,
      );
    }
    if (data.gitAttestation.author !== undefined && data.gitAttestation.author !== expectedAuthor) {
      consistentVerdict = false;
      violations.push(
        `Provenance tampering: gitAttestation.author ("${data.gitAttestation.author}") disagrees with hashed attestation ("${expectedAuthor}").`,
      );
    }
  }

  // 3. Detached GPG signature verification
  const signaturePresent = existsSync(sigAscPath);
  const sigVerification = signaturePresent
    ? verifyEvidenceSignature(projectRoot)
    : { verified: false, signerName: null, signerKey: null, error: "detached_signature_missing" };

  if (signaturePresent && !sigVerification.verified) {
    violations.push(
      `Detached GPG signature verification failed (${sigVerification.error || "invalid_signature"}).`,
    );
  }

  const tampered = !digestValid || !consistentVerdict || (signaturePresent && !sigVerification.verified);
  const valid = !tampered;
  const freshness = checkVerdictFreshness(data, projectRoot);

  return {
    valid,
    tampered,
    digestValid,
    consistentVerdict,
    computedDigest,
    recordedDigest,
    signaturePresent,
    signatureVerified: sigVerification.verified,
    signerKey: sigVerification.signerKey || null,
    signatureError: sigVerification.error || null,
    freshness,
    violations,
    verdict: data,
  };
}

/**
 * Loads latest verdict from project if exists and enriches with real-time integrity
 * and detached GPG signature verification.
 * @param {string} [projectRoot]
 * @returns {object|null}
 */
export function loadLatestVerdict(projectRoot = process.cwd()) {
  const verdictPath = resolve(projectRoot, ".governance", "evidence", "verdict.json");
  if (!existsSync(verdictPath)) {
    return null;
  }

  const check = verifyVerdictIntegrity(projectRoot);
  if (!check.verdict) {
    return null;
  }

  const data = check.verdict;
  data.integrity = {
    valid: check.valid,
    tampered: check.tampered,
    digestValid: check.digestValid,
    consistentVerdict: check.consistentVerdict,
    violations: check.violations,
  };
  data.liveAttestation = check.signatureVerified
    ? {
        signed: true,
        verified: true,
        signerKey: check.signerKey,
        description: `Cryptographically verified via detached GPG signature (key: ${check.signerKey})`,
      }
    : check.signaturePresent
      ? {
          signed: false,
          verified: false,
          signerKey: check.signerKey,
          description: `INVALID detached GPG signature (${check.signatureError || "verification failed"})`,
        }
      : {
          signed: false,
          verified: false,
          signerKey: null,
          description: "Unsigned (Detached signature missing or invalid)",
        };

  return data;
}

/**
 * Formats a terminal summary of the latest verdict.
 * Rejects tampered verdicts loudly rather than displaying forged approval status.
 * @param {object} verdict
 * @returns {string}
 */
export function formatVerdictTerminal(verdict) {
  if (!verdict) {
    return "[INFO] No governance verdict has been generated yet. Run 'governance check' first.";
  }

  const isTampered = Boolean(verdict.integrity?.tampered);
  const displayVerdict = isTampered ? `TAMPERED / INVALID (claimed: ${verdict.verdict})` : verdict.verdict;

  const lines = [
    `\n================================================================`,
    isTampered ? `   GOVERNANCE VERDICT SUMMARY [INTEGRITY FAILURE]` : `   GOVERNANCE VERDICT SUMMARY`,
    `================================================================`,
    `Verdict:     ${displayVerdict}`,
    `Summary:     ${verdict.summary}`,
    `Timestamp:   ${verdict.timestamp}`,
    `Profile:     ${verdict.policy?.profile || "standard"}`,
    `Committer:   ${verdict.attestation?.userName || "Unknown"} <${verdict.attestation?.userEmail || "unknown"}>`,
    ...(verdict.liveAttestation?.verified && verdict.liveAttestation?.signerKey
      ? [`Signer:      ${verdict.liveAttestation.signerKey}`]
      : []),
    `Commit:      ${verdict.attestation?.commitSha ? verdict.attestation.commitSha.slice(0, 10) : "N/A"}`,
    `Digest:      ${verdict.contentDigest?.value || verdict.signature}`,
    `Integrity:   ${isTampered ? "FAILED (Tampering detected)" : "VERIFIED (SHA-256 digest intact)"}`,
    `Attestation: ${verdict.liveAttestation?.description || verdict.evidenceAttestation?.scheme || "N/A"}`,
    `Evidence:    .governance/evidence/verdict.json`,
    `Report:      .governance/evidence/report.md`,
  ];

  if (isTampered && Array.isArray(verdict.integrity?.violations)) {
    lines.push(`----------------------------------------------------------------`);
    for (const v of verdict.integrity.violations) {
      lines.push(`[FAIL] ${v}`);
    }
  }

  lines.push(`================================================================\n`);

  return lines.join("\n");
}

/**
 * Resolves the GPG executable path using Git configuration, system PATH, or standard binary locations.
 * @param {string} [projectRoot]
 * @returns {string}
 */
export function resolveGpgBinary(projectRoot = process.cwd()) {
  try {
    const gitGpg = execSync("git config gpg.program", {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (gitGpg && existsSync(gitGpg)) return `"${gitGpg}"`;
  } catch {
    // Continue search
  }

  const commonPaths = [
    "C:\\Program Files\\Git\\usr\\bin\\gpg.exe",
    "C:\\Program Files (x86)\\GnuPG\\bin\\gpg.exe",
    "C:\\Program Files\\GnuPG\\bin\\gpg.exe",
  ];
  for (const p of commonPaths) {
    if (existsSync(p)) return `"${p}"`;
  }

  return "gpg";
}

/**
 * Registers an authorized GPG key fingerprint in .governance/authorized-approvers.json.
 * Preserves existing approver entries and allowedGitHubActors when updating the file.
 *
 * @param {string} keyFingerprint - 16 to 40 hex character GPG key ID or full fingerprint
 * @param {string} [projectRoot]
 * @returns {{ added: boolean, alreadyPresent: boolean, fingerprint: string|null, path: string, error: string|null }}
 */
export function registerAuthorizedApprover(keyFingerprint, projectRoot = process.cwd()) {
  const govDir = resolve(projectRoot, ".governance");
  const authFile = resolve(govDir, "authorized-approvers.json");
  const normalized = String(keyFingerprint || "")
    .replace(/\s+/g, "")
    .toUpperCase();

  if (!/^[A-F0-9]{16,40}$/.test(normalized)) {
    return {
      added: false,
      alreadyPresent: false,
      fingerprint: null,
      path: authFile,
      error:
        "Invalid GPG key fingerprint. Provide 16 to 40 hexadecimal characters (e.g. from 'gpg --list-secret-keys --keyid-format=long').",
    };
  }

  if (!existsSync(govDir)) {
    mkdirSync(govDir, { recursive: true });
  }

  let data = {
    allowedKeyFingerprints: [],
    allowedGitHubActors: [],
  };

  if (existsSync(authFile)) {
    try {
      const parsed = JSON.parse(readFileSync(authFile, "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        data = {
          ...parsed,
          allowedKeyFingerprints: Array.isArray(parsed.allowedKeyFingerprints)
            ? parsed.allowedKeyFingerprints
            : [],
        };
      }
    } catch (err) {
      return {
        added: false,
        alreadyPresent: false,
        fingerprint: normalized,
        path: authFile,
        error: `Existing authorized-approvers.json is invalid JSON: ${err.message}`,
      };
    }
  }

  const alreadyPresent = data.allowedKeyFingerprints.some(
    (k) => String(k).replace(/\s+/g, "").toUpperCase() === normalized,
  );
  if (!alreadyPresent) {
    data.allowedKeyFingerprints.push(normalized);
  }

  writeFileSync(authFile, JSON.stringify(data, null, 2) + "\n", "utf8");
  return {
    added: true,
    alreadyPresent,
    fingerprint: normalized,
    path: authFile,
    error: null,
  };
}

/**
 * Formats raw GPG subprocess errors into a concise, human-readable single-line diagnostic.
 * Prevents dumping verbose "Command failed: gpg ..." multi-line output.
 *
 * @param {any} err
 * @returns {string}
 */
export function formatConciseGpgError(err) {
  const combined = [err?.stdout, err?.stderr, err?.message]
    .filter((v) => v !== undefined && v !== null)
    .map((v) => String(v))
    .join("\n");

  const badSigLine = combined.match(/gpg:\s+BAD signature from\s+"([^"]+)"/i);
  if (badSigLine) {
    return `BAD signature from "${badSigLine[1]}"`;
  }

  const gnupgBadSig = combined.match(/\[GNUPG:\]\s+BADSIG\s+([A-Fa-f0-9]+)\s+([^\r\n]+)/);
  if (gnupgBadSig) {
    return `BAD signature from ${gnupgBadSig[2].trim()} (key ${gnupgBadSig[1]})`;
  }

  const noPubKey = combined.match(/\[GNUPG:\]\s+NO_PUBKEY\s+([A-Fa-f0-9]+)/);
  if (noPubKey) {
    return `public key not found (${noPubKey[1]})`;
  }

  const gpgDiagnostic = combined
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => /^gpg:\s+/i.test(l) && !/Signature made/i.test(l) && !/using\s+\w+\s+key/i.test(l));
  if (gpgDiagnostic) {
    return gpgDiagnostic.replace(/^gpg:\s+/i, "");
  }

  const firstLine = String(err?.message || "GPG verification failed")
    .split(/\r?\n/)[0]
    .replace(/^Command failed:\s*/i, "")
    .trim();
  return firstLine || "GPG verification failed";
}

/**
 * Cryptographically signs a verdict file using GPG detached signature.
 * @param {string} [projectRoot]
 * @param {{ keyId?: string }} [options]
 * @returns {{ signed: boolean, signaturePath: string|null, signerKey?: string|null, authorized?: boolean, verificationError?: string|null, error: string|null }}
 */
export function signVerdict(projectRoot = process.cwd(), options = {}) {
  const evidenceDir = getEvidenceDir(projectRoot);
  const verdictPath = resolve(evidenceDir, "verdict.json");
  if (!existsSync(verdictPath)) {
    return { signed: false, signaturePath: null, error: "verdict.json not found" };
  }

  const sigPath = resolve(evidenceDir, "verdict.json.asc");
  let targetKey = options.keyId;
  if (!targetKey) {
    try {
      targetKey = execSync("git config user.signingkey", {
        cwd: projectRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    } catch {
      targetKey = "";
    }
  }
  const keyArg = targetKey ? `-u "${targetKey}"` : "";
  const gpgBin = resolveGpgBinary(projectRoot);

  try {
    execSync(
      `${gpgBin} --batch --yes --armor --detach-sign ${keyArg} --output "${sigPath}" "${verdictPath}"`,
      {
        cwd: projectRoot,
        stdio: ["ignore", "pipe", "ignore"],
      },
    );

    // Verify newly created signature and update report.md with real-time attestation
    const sigVerification = verifyEvidenceSignature(projectRoot);
    let resolvedSignerKey = sigVerification.signerKey || targetKey || null;

    // If authorized-approvers.json is missing, extract actual signer fingerprint from GPG for guidance
    if (!resolvedSignerKey) {
      try {
        const probeOut = execSync(`${gpgBin} --batch --status-fd 1 --verify "${sigPath}" "${verdictPath}"`, {
          cwd: projectRoot,
          stdio: ["ignore", "pipe", "pipe"],
          encoding: "utf8",
        });
        const match = probeOut.match(/\[GNUPG:\]\s+VALIDSIG\s+([A-Fa-f0-9]+)/);
        if (match) resolvedSignerKey = match[1];
      } catch {
        // Non-fatal probe
      }
    }

    if (sigVerification.verified) {
      try {
        const rawVerdict = JSON.parse(readFileSync(verdictPath, "utf8"));
        const reportPath = resolve(evidenceDir, "report.md");
        const updatedVerdict = {
          ...rawVerdict,
          evidenceAttestation: {
            signed: true,
            type: "detached-gpg",
            signatureFile: "verdict.json.asc",
            verified: true,
            signerKey: sigVerification.signerKey,
            description: `Cryptographically verified via detached GPG signature (key: ${sigVerification.signerKey})`,
          },
        };
        const updatedReport = generateReportMarkdown(updatedVerdict);
        writeFileSync(reportPath, updatedReport, "utf8");
      } catch {
        // Report update fallback
      }
    }

    return {
      signed: true,
      signaturePath: sigPath,
      signerKey: resolvedSignerKey,
      authorized: sigVerification.verified,
      verificationError: sigVerification.error,
      error: null,
    };
  } catch (err) {
    return {
      signed: false,
      signaturePath: null,
      error: formatConciseGpgError(err),
    };
  }
}

/**
 * Cryptographically verifies a detached GPG signature on verdict.json.
 * Validates GPG status, checks signature authenticity, and ensures the signer's
 * key fingerprint is authorized in .governance/authorized-approvers.json.
 *
 * @param {string} [projectRoot]
 * @returns {{ verified: boolean, signerName: string|null, signerKey: string|null, error: string|null }}
 */
export function verifyEvidenceSignature(projectRoot = process.cwd()) {
  const evidenceDir = getEvidenceDir(projectRoot);
  const verdictPath = resolve(evidenceDir, "verdict.json");
  const sigAscPath = resolve(evidenceDir, "verdict.json.asc");

  if (!existsSync(verdictPath) || !existsSync(sigAscPath)) {
    return {
      verified: false,
      signerName: null,
      signerKey: null,
      error: !existsSync(sigAscPath) ? "detached_signature_missing" : "verdict_file_missing",
    };
  }

  // Load authorized approvers whitelist - Fail-closed enforcement
  const authFile = resolve(projectRoot, ".governance", "authorized-approvers.json");
  if (!existsSync(authFile)) {
    return {
      verified: false,
      signerName: null,
      signerKey: null,
      error: "missing_authorized_approvers_file",
    };
  }

  let allowedKeys = [];
  try {
    const authData = JSON.parse(readFileSync(authFile, "utf8"));
    if (!Array.isArray(authData.allowedKeyFingerprints) || authData.allowedKeyFingerprints.length === 0) {
      return {
        verified: false,
        signerName: null,
        signerKey: null,
        error: "no_authorized_approvers_configured",
      };
    }
    allowedKeys = authData.allowedKeyFingerprints;
  } catch (err) {
    return {
      verified: false,
      signerName: null,
      signerKey: null,
      error: `corrupt_authorized_approvers_file: ${err.message}`,
    };
  }

  try {
    const gpgBin = resolveGpgBinary(projectRoot);
    const output = execSync(`${gpgBin} --batch --status-fd 1 --verify "${sigAscPath}" "${verdictPath}"`, {
      cwd: projectRoot,
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
    });

    const isGoodSig = output.includes("[GNUPG:] GOODSIG");
    const validSigMatch = output.match(/\[GNUPG:\]\s+VALIDSIG\s+([A-Fa-f0-9]+)/);
    const signerFingerprint = validSigMatch ? validSigMatch[1] : null;

    if (!isGoodSig || !signerFingerprint) {
      return {
        verified: false,
        signerName: null,
        signerKey: signerFingerprint,
        error: "invalid_cryptographic_signature",
      };
    }

    // Check against authorized approvers whitelist (Strict Fail-Closed: unauthorized keys rejected)
    const isAuthorized = isKeyFingerprintAuthorized({ signerFingerprint }, allowedKeys);

    if (!isAuthorized) {
      return {
        verified: false,
        signerName: null,
        signerKey: signerFingerprint,
        error: `unauthorized_signing_key: ${signerFingerprint}`,
      };
    }

    return {
      verified: true,
      signerName: null,
      signerKey: signerFingerprint,
      error: null,
    };
  } catch (err) {
    return {
      verified: false,
      signerName: null,
      signerKey: null,
      error: `gpg_verification_failed: ${formatConciseGpgError(err)}`,
    };
  }
}
