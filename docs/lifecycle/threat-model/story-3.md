# Threat model — story 3: Cryptographic Verdict & Provenance Ledger

What we protect: integrity of `.governance/evidence/verdict.json`, authenticity of detached GPG signatures, and truthful status badges in `report.md`.

| Threat (STRIDE)        | How it could happen here                                         | Control                                                                      | Test or check                   |
| :--------------------- | :--------------------------------------------------------------- | :--------------------------------------------------------------------------- | :------------------------------ |
| Spoofing               | Unauthorized GPG key signs a forged `verdict.json.asc`           | `verifyEvidenceSignature()` enforces `authorized-approvers.json` fail-closed | `governance-core.test.mjs` (#9) |
| Tampering              | Manual edit changes `"REJECTED"` to `"APPROVED"` in `verdict.json` | `verifyVerdictIntegrity()` recomputes SHA-256 digest and checks consistency  | `governance-core.test.mjs`      |
| Repudiation            | Stale `.asc` signature from an older run validates a new verdict | `generateVerdict()` deletes stale signatures before finalizing `report.md`   | `governance-core.test.mjs`      |
| Information disclosure | Raw GPG subprocess stderr leaks local host paths and flags       | `formatConciseGpgError()` normalizes GPG errors into a single clean line     | `governance-core.test.mjs` (#9) |
| Denial of service      | Corrupted `verdict.json` crashes CLI verification commands       | `verifyVerdictIntegrity()` catches JSON parse errors and flags tampering     | `governance-core.test.mjs`      |
| Elevation of privilege | Skipped optional gates report `passed: true` and `[PASS]` badges | `evaluateGate()` sets `passed: false, blocking: false` and truthful badges   | `governance-core.test.mjs` (#10) |
