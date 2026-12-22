// Dependency gate: every dependency is pinned to an exact version AND approved in docs/dependencies.md.
// Usage: node scripts/check-deps.mjs [targetDir] [--strict]   (exit 1 on any problem)
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { getGovernanceDocsRelDir } from "./scaffold.mjs";

const cliArgs = process.argv.slice(2);
const isStrict = cliArgs.includes("--strict");
const positionalArgs = cliArgs.filter((a) => !a.startsWith("-"));
const targetDir = positionalArgs[0] ?? process.cwd();
const pkgPath = resolve(targetDir, "package.json");

if (!existsSync(pkgPath)) {
  console.log(`deps: No package.json found in "${targetDir}" (skipped).`);
  process.exit(0);
}

const ALLOWED_LICENSES = ["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC"];
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
const deps = { ...pkg.dependencies, ...pkg.devDependencies };

const docsRel = getGovernanceDocsRelDir(targetDir);
const standardDepsPath = resolve(targetDir, `${docsRel}/standards/dependencies.md`);
const legacyDepsPath = resolve(targetDir, `${docsRel}/dependencies.md`);
const useStandardPath = existsSync(standardDepsPath);
const depsPath = useStandardPath ? standardDepsPath : legacyDepsPath;
const depsRelLabel = useStandardPath ? `${docsRel}/standards/dependencies.md` : `${docsRel}/dependencies.md`;

if (!existsSync(depsPath)) {
  console.log(`deps: No ${depsRelLabel} found in "${targetDir}" (skipped).`);
  process.exit(0);
}

const approved = new Map(
  readFileSync(depsPath, "utf8")
    .split("\n")
    .filter((l) => /^\| [@a-z0-9]/.test(l))
    .map((l) =>
      l
        .split("|")
        .slice(1, -1)
        .map((c) => c.trim()),
    )
    .map(([name, version, license]) => [name, { version, license }]),
);

const problems = [];
for (const [name, range] of Object.entries(deps)) {
  const row = approved.get(name);
  if (!/^\d+\.\d+\.\d+$/.test(range)) problems.push(`${name}: "${range}" is not pinned to an exact version`);
  if (!row) problems.push(`${name}: not in ${depsRelLabel} — a person must approve it first`);
  else {
    if (row.version !== range)
      problems.push(`${name}: package.json has ${range}, approved version is ${row.version}`);
    if (!ALLOWED_LICENSES.includes(row.license))
      problems.push(`${name}: license ${row.license} is not allowed`);
  }
}
if (!existsSync(resolve(targetDir, "package-lock.json"))) {
  const lockMsg = "no package-lock.json — CI must use `npm ci` with a committed lockfile";
  if (isStrict) {
    problems.push(lockMsg);
  } else {
    console.error(`warning: ${lockMsg}`);
  }
}

if (problems.length) {
  console.error(problems.map((p) => "[FAIL] " + p).join("\n"));
  process.exit(1);
}
console.log(`deps ok: ${Object.keys(deps).length} pinned and approved`);
