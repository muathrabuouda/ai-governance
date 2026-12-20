# Threat model — story 1: Multi-Stack Policy Gate Pipeline

What we protect: deterministic gate execution order, fail-closed policy evaluation, and accurate test-execution reporting across detected stacks.

| Threat (STRIDE)        | How it could happen here                                      | Control                                                                | Test or check                   |
| :--------------------- | :------------------------------------------------------------ | :--------------------------------------------------------------------- | :------------------------------ |
| Spoofing               | Crafted package script mimics a passing test runner with 0 tests | Stage 8 parses test counts and rejects 0-test runs (`parseTestSummaryCount`) | `governance-core.test.mjs` (#6) |
| Tampering              | Corrupted or modified `.governance/policy.json` relaxes gates | `loadPolicy()` validates schema and fails closed on malformed JSON     | `governance-core.test.mjs`      |
| Repudiation            | Gate failure is hidden behind an optimistic exit code         | Required blocking gate failures force `REJECTED` and non-zero exit     | `governance-core.test.mjs`      |
| Information disclosure | Stack runner leaks environment secrets in diagnostic output   | Secret scanner runs prior to verdict generation (`scan-secrets.mjs`)   | `governance-core.test.mjs` (#8) |
| Denial of service      | Missing toolchain crashes pipeline without actionable context | `detectStacks()` marks missing runners `NOT_CONFIGURED` cleanly        | `governance-core.test.mjs`      |
| Elevation of privilege | Unknown policy profile silently falls back to lenient mode    | `loadPolicy()` throws fail-closed error on unknown profile names       | `governance-core.test.mjs`      |
