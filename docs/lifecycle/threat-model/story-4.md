# Threat model — story 4: Agent Boundary & Protected Path Enforcement

What we protect: immutable governance files, existing test suites (`test_addition_only`), approved dependencies, and Active Execution Gateway audit integrity.

| Threat (STRIDE)        | How it could happen here                                         | Control                                                                        | Test or check                    |
| :--------------------- | :--------------------------------------------------------------- | :----------------------------------------------------------------------------- | :------------------------------- |
| Spoofing               | Agent declares benign `--target` while running `rm tests/...`    | `interceptShellCommand()` validates both declared and parsed shell targets     | `governance-core.test.mjs`       |
| Tampering              | Agent edits `.governance/agent-contract.json` to weaken rules    | `loadAgentContract()` loads authoritative contract from Git `HEAD`             | `governance-core.test.mjs`       |
| Repudiation            | Direct edit after an earlier `governance exec` reuses old log    | Gateway binds records to `HEAD` and SHA-256 of working tree and staged index   | `governance-core.test.mjs` (#7/#11) |
| Information disclosure | Out of scope: agent contract contains only path rules, no PII    | Out of scope: no secrets or user data are stored in `agent-contract.json`      | N/A (policy metadata only)       |
| Denial of service      | Missing `governance` binary in pre-commit hook silently allows commit | Pre-commit hook fails closed (`exit 1`) when CLI is unavailable             | `governance-core.test.mjs`       |
| Elevation of privilege | Inline `node -e` or `sed -i`/`cp` disables test assertions       | `canAgentExecuteAction()` blocks inline exec and mutations to existing tests   | `governance-core.test.mjs`       |
