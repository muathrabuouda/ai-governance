# Changelog

All notable changes to `@muathrabuouda/ai-governance` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [v1.04.01](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.04.01) - 2026-12-26

### Fixed

- Filtered `collectCommitsSinceLastTag()` in `scripts/release-manager.mjs` with `--match "v[0-9]*"` so internal `governance/spec-v*` tags are never counted as `previousTag`, ensuring the first release's `CHANGELOG.md` includes all commits (#50).
- Preserved per-story mutation scores across targeted `governance mutate <story>` runs by merging into `.governance/evidence/mutation.json` so `trace` and governed release records retain scores for every tested story (#50).

## [v1.04.00](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.04.00) - 2026-12-26

### Added

- **Governed Release Engine (`governance release <version>` & `governance release:verify <tag>`):** Added `scripts/release-manager.mjs` enforcing clean tree, fresh `APPROVED` verdict (`--fail-on-review` semantics), verified active stories, passing NFR budgets, i18n parity, and (in `--strict` mode) verified authorized GPG signatures before writing `.governance/releases/<tag>.json`, updating `CHANGELOG.md` from Conventional Commits, committing the release record, and creating an annotated/signed tag embedding `Verdict-Digest` and `Record-Digest` (#49).

### Fixed

- Aligned `governance status` with `governance trace` by reading story lifecycle counts directly from the traceability matrix (`Verified | Pending | Total`) instead of `progress.md` checkboxes (#49).

## [v1.03.01](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.03.01) - 2026-12-26

### Fixed

- Added dedicated acceptance criteria test suite `tests/core/spec-stories.test.mjs` binding all 12 criteria (`1.1`–`4.3`) of the repository's own Stories 1–4 in `docs/foundation/02-spec.md` to real tests and wired it into `npm test`, restoring green `GOVERNANCE VERDICT: [APPROVED]` in CI (#48).
- Eliminated catastrophic regex backtracking in `scripts/traceability.mjs` (`analyzeCriterionTestBinding` and `testBindingRegex`), accelerating repository traceability analysis by >800x (#48).
- Added `GITHUB_BASE_REF` PR range support and optional `gates.git_audit.since_commit` baseline support in `scripts/audit-git.mjs`, setting baseline `4d9a9b9` in `.governance/policy.json` so all new commits are strictly enforced without rewriting pushed history (#48).

## [v1.03.00](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.03.00) - 2026-12-24

### Added

- **Performance NFR Budgets (`governance bench [nfr-id]`):** Added `scripts/bench-engine.mjs` to parse time budgets from `docs/foundation/02-spec.md`, execute `// @nfr <id>` benchmarks in an isolated temporary workspace copy, compute `p50`/`p95` metrics, write `.governance/evidence/bench.json`, display NFR bench status in `governance trace`, and enforce the `performance` policy gate in `governance check` (#47).
- **Legacy Behavior-Preserving Refactor Guard (`governance refactor:check` & `governance new:characterization`):** Added `scripts/refactor-guard.mjs` to verify that refactors preserve existing tests, public module exports, and passing test outcomes across isolated base vs target workspace copies; wired automatic `refactor:check` execution into the `commit-msg` hook for `refactor:` commits; added characterization test scaffolding (`// @characterization <file>`) surfaced in `governance trace` (#47).
- **i18n Locale Parity & Placeholder Auditor (`governance i18n`):** Added `scripts/i18n-audit.mjs` supporting JSON, PHP array, and Android XML locale files, detecting missing/extra keys, placeholder mismatches (`{name}`, `{{name}}`, `:name`, `%s`, `%d`, `%1$s`), optional `--scan-hardcoded` string detection with allow-list support, `.governance/evidence/i18n.json` output, and the `i18n` policy gate in `governance check` (#47).

## [v1.02.34](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.34) - 2026-12-24

### Fixed

- Replaced the unquoted `#` inside the `echo` command of the `#44` test with a POSIX-safe command so `npm test` passes cleanly on Linux/macOS CI (#45).
- Treated approved spec-first stories with no code or test artifacts yet as `PENDING` in `trace` and skipped them in `auditActiveStoryCriteriaVerification()` until implementation begins (while still auditing any story with code/tests or marked `[x]` completed), and scoped `test_addition_only` to tests committed in `HEAD` so agents can rewrite their own new uncommitted test files via `governance exec` (#46).

## [v1.02.33](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.33) - 2026-12-24

### Fixed

- Enforced `auditActiveStoryCriteriaVerification()` across all approved, non-deprecated stories with code or test artifacts regardless of whether they are listed in `docs/lifecycle/progress.md`, and surfaced explicit `WEAK` diagnostics (e.g. `2.3 is WEAK (tautological assertion)`) in `Criteria Traceability` failures (#44).
- Updated `approveSpec()` to automatically register newly approved stories in `docs/lifecycle/progress.md` when missing and record human sign-off for `progress.md` so commits pass with agent hooks installed (#44).

## [v1.02.32](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.32) - 2026-12-24

### Added

- Added user-project mutation testing engine (`scripts/mutation-engine.mjs`, `governance mutate [story] [--max=<n>]`) executing deterministic mutants (boundary flips, numeric constant changes such as `24 -> 12`, boolean/condition negations, and return drops) in an isolated temporary workspace copy without modifying the working tree, writing `.governance/evidence/mutation.json`, and integrating a `mutation` policy gate (`lenient` off, `standard` warn at 70%, `strict` fail at 80%) (#43).

### Fixed

- Added weak/tautological test assertion detection (`CriteriaLifecycle.WEAK`) in `scripts/traceability.mjs` so tests with no assertions or tautologies (`assert.ok(true)`, `expect(true).toBe(true)`, etc.) are marked `WEAK` rather than `BOUND`/`VERIFIED`, and displayed per-story mutation scores in `governance trace` (#43).
- Recorded explicit human sign-off entries in `approveSpec()` for `.governance/state.json` and `docs/foundation/02-spec.md` so commits after `approve:spec` and `new:threat` succeed immediately with agent hooks installed (#43).
- Improved `validateCommitMessage()` in `scripts/audit-git.mjs` to emit specific diagnostics including `"Description must start with a lower-case letter or digit."` when a commit subject starts with an uppercase letter (#43).

## [v1.02.31](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.31) - 2026-12-23

### Fixed

- Added `.github/workflows/governance-gate.yml` to `DEFAULT_AGENT_CONTRACT.protectedPaths`, recorded `governance install:ci` writes in `agent-execution.log` (`actor=governance:install:ci`) so humans can commit fresh CI workflows with agent hooks installed, and added a blocking `CI Gate Integrity` check in `governance check` to fail when the merge gate loses its version pin, `--fail-on-review`, or the PR `agent:audit --base` step (#42).

## [v1.02.30](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.30) - 2026-12-23

### Fixed

- Added commit-range mode (`governance agent:audit --base=<ref>`) to audit `<ref>...HEAD` PR diffs against the Agent Governance Contract (catching weakened/deleted tests, edited existing ADRs, protected path modifications, and unapproved dependencies even when local hooks are bypassed with `--no-verify`), and added the PR diff audit step to `.github/workflows/governance-gate.yml` (#40).
- Pinned the `npx --yes github:muathrabuouda/ai-governance#<tag>` spec generated by `governance install:ci` to the running release version, added a `CI Workflow Pinning` audit in `governance check` to flag unpinned `github:` specs in `.github/workflows/`, and added `--fail-on-review` (enabled by default in the generated CI merge gate) so `REQUIRES_REVIEW` verdicts fail the merge check (#41).

## [v1.02.29](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.29) - 2026-12-23

### Fixed

- Recorded authorized SHA-256 + HEAD bound entries in `agent-execution.log` (`actor=governance:<command>`) for governance scaffolding commands (`rules`, `new:adr`, `new:threat`, `new:story`) so humans can commit their output cleanly with agent hooks installed (#39).
- Permitted creating brand-new ADRs (`status: A` / `??`) under `docs/foundation/adr/` while keeping edits and deletions of existing ADRs strictly blocked by `protectedPaths` and `modifyExistingAdrs` (#39).
- Added `governance approve:change <path> --actor=<name> [--reason=<text>]` for SHA-256 + HEAD bound human sign-off on protected files, blocked autonomous agents from invoking `approve:change` via `governance exec`, and documented the sign-off workflow in managed agent rules and `README.md` (#39).

## [v1.02.28](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.28) - 2026-12-22

### Fixed

- Built `governance rules` dynamically from `.governance/agent-contract.json` (`protectedPaths`, `forbiddenActions`, `enforceGateway`) and added explicit `governance exec` gateway instructions across `CLAUDE.md`, `.cursorrules`, and `.github/copilot-instructions.md` (#35).
- Added `CLAUDE.md`, `.cursorrules`, and `.github/copilot-instructions.md` to `DEFAULT_AGENT_CONTRACT.protectedPaths` and added a blocking `agent_rules_integrity` check in `governance check` to detect tampering or drift in managed rule blocks (#36).
- Updated `scripts/context-size.mjs` (`governance context`) to scan `CLAUDE.md`, `.cursorrules`, `.github/copilot-instructions.md`, and `AGENTS.md` in the target project workspace and report accurate non-zero root token totals (#37).
- Added `--message-file=<path>` validation to `scripts/audit-git.mjs` and installed a fail-closed `.git/hooks/commit-msg` hook in both `governance install:hooks` and `governance agent:install-hook` so non-conventional commit messages are rejected before commit creation (#38).

## [v1.02.27](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.27) - 2026-12-22

### Fixed

- Validated the `"What we protect:"` line in `validateThreatModelFile()` against stub/filler values (`TBD`, `TODO`, `N/A`, etc.) and rejected STRIDE rows with duplicate cells or copy-pasted repetition across rows such as `"same as above"` (#33).
- Added `--strict` as an alias for `--profile=strict` in `governance check` and enforced fail-closed unknown flag rejection (`assertAllowedFlags()`) across CLI commands so typos never silently weaken verification (#34).

## [v1.02.26](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.26) - 2026-12-22

### Fixed

- Added quote-aware `extractUnquotedRedirectTargets()` in `scripts/gateway.mjs` so `>` and `>>` inside single/double quotes (such as JS arrow functions `=>` or literal `'>'` arguments) are ignored while real redirect targets are properly checked and logged (#32).

## [v1.02.25](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.25) - 2026-12-22

### Fixed

- Preserved exact `argv` quoting and spaces in `governance exec -- <cmd> <args...>` by executing multi-argument commands directly with `shell: false` and formatting displayed/logged commands via `formatArgvForDisplay()` (#30).
- Enforced `action: "exec"` shell-safety and inline-evaluation checks (`sh -c`, `bash -c`, `node -e`, `--eval`, `python3 -c`) unconditionally in `interceptShellCommand()` even when the command contains redirects (`>`), pipes (`|`), or `&&` (#31).

## [v1.02.24](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.24) - 2026-12-22

### Fixed

- Enforced fail-closed validation against `VALID_AGENT_ACTIONS` (`write`, `modify`, `delete`, `add_dependency`, `exec`) in `canAgentExecuteAction()` and `governance agent:check`, returning `contract:unknownAction` on unrecognized actions and updating CLI usage/help text to include `exec` (#29).

## [v1.02.23](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.23) - 2026-12-22

### Fixed

- Treated invalid or unauthorized detached GPG signatures (`verdict.json.asc`) as tampering in `verifyVerdictIntegrity()` so `governance verdict` displays `[INTEGRITY FAILURE]`, `TAMPERED / INVALID`, and exits `1` while keeping unsigned verdicts unchanged (#25).
- Verified `gitAttestation` (`commitSha`, `treeHash`, `author`) consistency against hashed `attestation` in `verifyVerdictIntegrity()` and derived `report.md` provenance directly from hashed `attestation` (#26).
- Added `checkVerdictFreshness()` and a `Freshness:` check in `governance evidence:verify` comparing the verdict's commit/tree against current Git `HEAD` and working tree (warning by default, failing with exit `1` under `--strict`) (#27).
- Renamed `Signature:` to `Digest:` and `Signer:` to `Committer:` (showing `Signer:` only when a valid GPG signature is verified), and separated non-blocking dependency warnings into `warnings: []` so `findings.length` matches the reported violation count (#28).

## [v1.02.22](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.22) - 2026-12-22

### Fixed

- Added `--strict` enforcement in `scripts/check-deps.mjs` so missing `package-lock.json` fails the `dependencies` gate under `strict` / `failOnWarning`, and surfaced the lockfile warning in `verdict.json` and `report.md` under `standard` (#22).
- Captured structured `findings` arrays across `spec_integrity`, `threat_modeling`, `secrets` (file/line/rule only, never secret values), `dependencies`, and `git_audit` in `verdict.json` and rendered a `### Detailed Gate Findings` section in `report.md` (#23).
- Updated advisory `on_missing: "warn"` gates to return `REQUIRES_REVIEW` instead of `SKIPPED`, aligned `formatting` and `static_analysis` under `standard`, removed repeated `[WARN]`/`[FAIL]`/`[INFO]` prefixes from stored gate messages, and replaced raw `not_configured` enum text with plain English (#24).

## [v1.02.21](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.21) - 2026-12-21

### Fixed

- Handled per-command `--help` / `-h` in `bin/governance.mjs` without mutating state, rejected unknown flags across commands that join positional arguments (`approve:spec`, `lock:criteria`, `deprecate:story`, `spec:rebaseline`, `init`, `new:adr`, `new:story`, `new:threat`), and skipped appending empty `APPROVE_SPEC` blocks in `scripts/state-guardian.mjs` when no story was added, updated, or pruned (#21).

## [v1.02.20](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.20) - 2026-12-21

### Fixed

- Skipped unfilled template placeholder stories (`{{...}}`) in `governance approve:spec` with `[INFO]` diagnostics, exited non-zero when no real stories exist to approve, and reported placeholder stories as `[INFO]` in Stage 1 instead of blocking failures (#19).
- Preserved the blank line before the `---` horizontal rule when `governance new:story` replaces a template placeholder story so `docs/foundation/02-spec.md` passes `prettier --check` (#20).

## [v1.02.19](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.19) - 2026-12-21

### Fixed

- Reported `[CREATED]` instead of `[UPDATED]` in `governance init` for files that did not previously exist, reserving `[UPDATED]` for `--force` overwrites (#14).
- Updated `governance check` closing line to accurately report gates needing human review when verdict is `REQUIRES_REVIEW`, reserving `"All active verification gates passed!"` for `APPROVED` (#15).
- Allowed `governance new:story <n>` to replace unfilled template placeholder stories (`{{STORY_N_TITLE}}`) on freshly initialized projects while still refusing duplicate real stories (#16).
- Inserted new stories created by `governance new:story` at the end of Section 4 (`## 4. User Stories & Acceptance Criteria`) before `## 5.` using Prettier-compliant template formatting (#17).
- Enforced Stage 2 STRIDE Threat Model coverage for all approved, non-deprecated stories in `.governance/state.json` (in addition to `progress.md`), aligned `governance trace`, and added STRIDE threat models for repository Stories 1, 3, and 4 (#18).

## [v1.02.18](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.18) - 2026-12-20

### Fixed

- Enforced Active Execution Gateway and staged Git index SHA-256 checks across all Git porcelain status codes (`MM`, `AM`, `RM`, `R`, `C`, `AD`, `UU`, etc.), including both old and new paths on renames (#11).
- Persisted `threatModelRequired` in `buildTraceabilityMatrix()` and updated `governance trace` to display `[INFO] Not required (story not active in progress.md)` instead of a false `[FAIL]` when a story is not active in `progress.md` (#12).
- Extended `scripts/traceability.mjs` to recognize `ac_<story>_<n>` test names (`ac_1_1`, `ac_2_3`, `ac_4_1`, etc.) for story linking, criteria binding, and live test result matching on `golden-project` and downstream projects (#13).

## [v1.02.17](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.17) - 2026-12-19

### Fixed

- Rejected zero-test runs in Stage 8 and enforced active-story acceptance criteria verification before verdict generation so deleting all tests or leaving a criterion unverified produces `REJECTED` (#6).
- Bound `governance exec` gateway records in `agent-execution.log` to current Git `HEAD` and post-execution file SHA-256 so direct edits after an earlier `exec` are blocked by `agent:audit` and `verifyGatewayEnforcement` (#7).
- Expanded `scripts/scan-secrets.mjs` to scan all non-binary text files across Python, Java, TSX, INI, TOML, and other languages while skipping vendor/build directories, binary extensions, oversized files (> 1 MB), and files containing NUL bytes (#8).
- Added `governance approvers:add --key=<FPR>` command, printed actionable authorization guidance in `evidence:sign` and `evidence:verify`, and simplified GPG verification failures to a concise single-line diagnostic (#9).
- Set `passed: false, blocking: false` on skipped/not-configured gates, propagated non-zero exit codes on `new:story`/`new:adr`/`new:threat`, printed the resolved `docs/standards/dependencies.md` path in `check-deps`, prefixed every Stage 1/2 violation with `[FAIL]`, printed Stage 6/7 headers when skipped, and removed `Unsigned (Unsigned (...))` duplication in `report.md` (#10).

## [v1.02.16](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.16) - 2026-12-17

### Fixed

- Rejected single-character, repeated-character, and trivial (< 3 letters) filler cells such as `"x"` in STRIDE threat model tables via `isStubOrTrivialCell()` while preserving explicit `"Out of scope: <reason>"` rows (#5).

## [v1.02.15](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.15) - 2026-12-17

### Fixed

- Rejected filler/stub tokens (`TBD`, `TODO`, `N/A`, `xxx`, etc.) per STRIDE row in `validateThreatModelFile()`, naming every unfilled row while accepting explicit `"Out of scope: <reason>"` entries (#2).
- Prevented `governance trace` from reporting `Story [VERIFIED]` or `Threat Model: [PASS]` when a story's threat model is unfilled or invalid (#3).
- Updated `governance check` to warn on unfilled/UNSET ADRs under `standard` profile and fail under `strict` profile, and updated `governance status` to display the UNSET ADR count (#4).

## [v1.02.14](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.14) - 2026-12-17

### Fixed

- Extracted shared `validateThreatModelFile()` in `scripts/state-guardian.mjs` rejecting stub/placeholder tokens (`TBD`, `TODO`, `TBA`, `WIP`, `N/A`, etc.) in STRIDE threat model tables.
- Unified `scripts/traceability.mjs` (`governance trace`) with `validateThreatModelFile()` so empty, unfilled, or `TBD` threat models are reported as `[FAIL]` identically to `governance check`.
- Added `auditAdrFiles()` in `scripts/state-guardian.mjs` and wired advisory `[WARN]` reporting into `governance check` when any ADR has `UNSET` status or unfilled `{{...}}` placeholders.

## [v1.02.13](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.13) - 2026-12-17

### Fixed

- Updated `verifyThreatModelCoverage()` in `scripts/state-guardian.mjs` to validate actual threat model content: rejects empty files, unfilled template placeholders (`{{...}}`), and files lacking substantive STRIDE analysis instead of checking file existence alone.
- Fixed `listAdrs()` and added `parseAdrStatus()` in `scripts/scaffold.mjs` so ADRs with missing or unfilled `Status: {{STATUS}}` fields display `[UNSET]` instead of falsely defaulting to `[ACCEPTED]`.

## [v1.02.12](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.12) - 2026-12-13

### Fixed

- Added `cp` / `copy`, `truncate`, and `tee` intent detection to `parseCommandIntent()` in `scripts/gateway.mjs`, blocking overwrites of existing test files (`modifyExistingTestFiles`) and protected files (`protectedPaths`) while allowing `cp` into brand-new test files under `test_addition_only`.

## [v1.02.11](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.11) - 2026-12-13

### Fixed

- Enforced `test_addition_only` (`forbiddenActions.modifyExistingTestFiles`) in both the Execution Gateway (`canAgentExecuteAction()` and `parseCommandIntent()` for `sed -i` / `perl -i`) and `auditAgentChanges()` so agents cannot weaken or disable assertions in existing test files while still allowing new test file additions.
- Added `mv` / `git mv` / `move` detection in `parseCommandIntent()` so moving test files or protected files is blocked at the gateway (`GATEWAY DENIED`).
- Ensured `package.json` preserves its trailing newline so `npm run format` passes cleanly after release tagging.

## [v1.02.10](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.10) - 2026-12-13

### Fixed

- Converted `package.json` version to strict SemVer 2.0.0 (`1.2.10`, without leading zeros) to restore `npx github:muathrabuouda/ai-governance` and npm install compatibility while preserving Ugarit `xx.xx.xx` Git tags (`v1.02.10`).
- Added `toSemverVersion()` in `scripts/tag-manager.mjs` and updated `createSignedUgaritTag()` so automatic `package.json` sync always writes valid SemVer 2.0.0.

## [v1.02.09](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.09) - 2026-12-13

### Fixed

- Passed explicit `--action` and `--target` flags through `governance exec` into `interceptShellCommand()` so `agent-execution.log` records the real action and file target (while still validating parsed shell intent).
- Excluded internally generated `.governance/evidence/` artifacts (including `agent-execution.log`) from `auditAgentChanges()` working-tree protected-path false positives while keeping direct agent tampering blocked via `canAgentExecuteAction()`.
- Formatted `package.json`, `scripts/repo-map.mjs`, `scripts/scaffold.mjs`, and `scripts/traceability.mjs` so `npm run format` and `npm run check` pass cleanly.

## [v1.02.08](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.08) - 2026-12-13

### Fixed

- Made `agent:install-hook` (`installAgentPreCommitHook`) portable across user repositories by resolving global `governance`, local `./bin/governance.mjs`, or `npx --yes github:muathrabuouda/ai-governance agent:audit`, and failing closed if unavailable.
- Preserved existing `.git/hooks/pre-commit` scripts by appending a marked idempotent block instead of overwriting.

## [v1.02.07](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.07) - 2026-12-13

### Fixed

- Enforced Git `HEAD` root-of-trust inside `loadAgentContract()` so agents cannot relax `.governance/agent-contract.json` in the same uncommitted change to bypass `deleteTestFiles` or other forbidden action rules.
- Removed duplicate `GATEWAY VIOLATION` and `GATEWAY NOTICE` messages in `auditAgentChanges()`.
- Fixed `formatAgentAuditTerminal()` to mark every file with any policy or gateway violation as `[BLOCKED]` (or `[BLOCKED: PROTECTED]`) instead of `[ALLOWED]`.
- Added `agent:init` CLI command matching `README.md` (with `init:contract` retained as an alias) and listed all `agent:*` and `exec` commands in `governance --help`.

## [v1.02.06](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.06) - 2026-12-13

### Added

- `governance evidence:verify` CLI command verifying SHA-256 content digest, verdict-to-gates semantic consistency, and detached GPG signature (`--strict` / `--require-signature`).
- `verifyVerdictIntegrity()` in `scripts/verdict-engine.mjs` to detect hand-edited `verdict.json` files even without GPG signatures.
- `parseTestRunnerOutput()` and `saveExecutionTestReport()` in `scripts/traceability.mjs` to persist `.governance/evidence/test-results.json` automatically during `governance check`.

### Fixed

- Removed dead early `return` inside `loadLatestVerdict()` in `scripts/verdict-engine.mjs` so `governance verdict` verifies digest & GPG signature and exits non-zero on tampered verdicts.
- Captured Stage 8 test runner output in `scripts/stack-runner.mjs` and `bin/governance.mjs` so passing bound acceptance criteria advance from `BOUND` to `PASSED` (`fullyVerified: true`).

## [v1.02.05](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.05) - 2026-12-13

### Fixed

- Added Stripe secret (`sk_live_`/`sk_test_`), restricted (`rk_live_`/`rk_test_`), and webhook (`whsec_`) key detection rules to `scripts/scan-secrets.mjs`.
- Added GitHub fine-grained PAT (`github_pat_`) and Google API key (`AIza...`) detection rules to `scripts/scan-secrets.mjs`.
- Fixed cross-platform Windows path matching for committed `.env` files in `scripts/scan-secrets.mjs`.

## [v1.02.04](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.04) - 2026-12-13

### Fixed

- Bound `state.storyHashes` and `state.deprecatedStories` in `verifyCriteriaIntegrity()` to the latest sealed `specHash` and `DEPRECATE_STORY` records in `auditLog`, closing the `state.json` hash-rewrite bypass.
- Recorded updated `specHash` in `DEPRECATE_STORY` audit blocks inside `deprecateStory()`.
- Removed duplicated attestation block in `generateVerdict()` inside `scripts/verdict-engine.mjs`.

## [v1.02.02](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.02) - 2026-11-29

### Added

- Fail-closed security architecture in `auditAgentChanges()` and `verifyGatewayEnforcement()` preventing execution if Git status fails.
- Inclusion of file deletion operations (`D`, `MD`) in gateway execution audit logs.
- Protection of `.governance/evidence/agent-execution.log` within `DEFAULT_AGENT_CONTRACT.protectedPaths`.
- Non-self-referential cryptographic attestation architecture via OpenPGP detached signatures (`rfc4880-detached-openpgp`) in `verdict-engine.mjs`.
- Automatic synchronization of `package.json` version inside `createSignedUgaritTag()`.

### Fixed

- Synchronized `package.json` to match repository tag `1.02.02`.
- Eliminated state mismatch between `verdict.json` and `report.md` using dynamic `liveAttestation` enrichment.

## [v1.02.01](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.01) - 2026-11-28

### Added

- Deep command inspection in Execution Gateway blocking inline evaluation (`node -e`, `python -c`) and destructive git subcommands (`git checkout --`, `git restore`, `git clean -f`).
- Per-file gateway enforcement in `verifyGatewayEnforcement()` validating working tree files against execution records.
- Fail-closed gateway violation auditing in `auditAgentChanges()` rejecting unlogged file modifications in strict mode.
- Synchronous attestation updates in `signVerdict()` regenerating `report.md` with verified detached GPG signatures.

### Fixed

- Dynamic version resolution in `governance --version` reading directly from `package.json`.
- Prevention of stale detached GPG signature errors in verification report (`report.md`) by unlinking obsolete `.asc` files on regenerated verdicts.
- Harmonized Ugarit Tagging & Versioning standard (`xx.xx.xx`) documentation.

## [v1.02.00](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.02.00) - 2026-11-28

### Added

- Automated Ugarit Tagging Engine (`scripts/tag-manager.mjs`) implementing the ecosystem versioning standard `v[MAJOR].[MINOR].[PATCH]` (`xx.xx.xx`).
- Tagging CLI commands in `bin/governance.mjs`: `tag:next`, `tag:bump`, `tag:audit`, and `tag:prune-legacy`.
- Strict semantic version bumping rules resetting patch to `00` on minor upgrades and both to `00` on major upgrades.
- Cryptographically signed git tag creation via `git tag -s` with automatic GPG executable detection.
- Complete documentation in `docs/standards/git-workflow.md` specifying commit classification, zeroing rules, and remote synchronization.

## [v1.01.02](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.01.02) - 2026-11-28

### Added

- Active Execution Gateway (`scripts/gateway.mjs`) providing real-time pre-execution interception of agent file mutations, shell commands, and package installations with structured audit logging to `.governance/evidence/agent-execution.log`.
- Real-time CLI execution commands: `governance exec` and `governance agent:log`.
- 5-stage Semantic Verification Lifecycle (`PENDING` -> `REFERENCED` -> `BOUND` -> `TESTED` -> `PASSED`) in traceability matrix with test report parsing for Node.js, Jest, Vitest, and Pest.
- Automatic GPG binary resolution (`resolveGpgBinary`) leveraging Git configuration (`git config gpg.program`) and system locations.
- Genuine detached GPG evidence verification (`verdict.json.asc`) validating signer key fingerprints against `authorized-approvers.json`.

### Fixed

- Enforced fail-closed Git tag creation in strict mode: aborts with fatal error rather than degrading silently to unsigned tags.
- Eliminated all ESLint warnings and formatting issues across the entire codebase.
- Configured `.prettierignore` to protect cryptographically signed specification and ledger files.

## [v1.00.00](https://github.com/muathrabuouda/ai-governance/releases/tag/v1.00.00) - 2026-11-22

### Added

- Initial production release of AI Governance (`@muathrabuouda/ai-governance`).
- Architectural Verification Engine & Command-Line Harness (`governance` / `governance` CLI).
- Specification-First Architecture with formal ADR, Domain, and Spec workflows.
- Agent safety hooks for test suite protection (`protect-tests.mjs`) and commit enforcement (`check-commit-msg.mjs`).
- Automated Design System Auditor enforcing 70-20-10 palette and background invariants.
- Model Context Protocol (MCP) Stories server for agent context provisioning.
- 13-stage AI software engineering methodology prompt library (phases 00 to 12).
- Golden reference application showcasing hexagonal boundaries, mutation testing, and benchmark contracts.
- Automated pipeline verifications: secret scanning, pinned dependencies gate, and Conventional Commits audit.
