/**
 * Secret Scanner Gate
 * Fails if tracked or workspace text files contain exposed credentials or secrets.
 * Usage: node scripts/scan-secrets.mjs [dir]
 * Integrates with gitleaks if available, falls back to enhanced internal regex pattern scanner.
 *
 * @copyright 2026 Muath R Abu Ouda <muathrabuouda@hotmail.com>
 * @license MIT
 */

import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/**
 * Built-in credential detection rules.
 * @type {Array<[string, RegExp]>}
 */
export const SECRET_RULES = [
  ["private key", /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ["Anthropic API key", /sk-ant-[A-Za-z0-9_-]{20,}/],
  ["OpenAI API key", /sk-(?:live|proj)?[A-Za-z0-9_-]{20,}/],
  ["Stripe secret key", /sk_(?:live|test)_[0-9A-Za-z]{16,}/],
  ["Stripe restricted key", /rk_(?:live|test)_[0-9A-Za-z]{16,}/],
  ["Stripe webhook secret", /whsec_[0-9A-Za-z]{16,}/],
  ["AWS access key ID", /AKIA[0-9A-Z]{16}/],
  ["GitHub token", /gh[pousr]_[A-Za-z0-9]{36,}/],
  ["GitHub fine-grained token", /github_pat_[A-Za-z0-9_]{22,}/],
  ["GitLab personal access token", /glpat-[A-Za-z0-9_-]{20,}/],
  ["Google API key", /AIza[0-9A-Za-z_-]{35}/],
  ["Slack token", /xox[baprs]-[0-9]{10,}-[A-Za-z0-9]+/],
  [
    "Generic credential assignment",
    /(password|passwd|secret|api_?key|auth_token)\s*[:=]\s*["'][^"'\s]{8,}["']/i,
  ],
  ["Database connection URI with credentials", /(postgres|mysql|mongodb|redis):\/\/[^:\s]+:[^@\s]+@/i],
];

const SKIP = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "coverage",
  ".governance",
  "vendor",
  ".venv",
  "venv",
  "__pycache__",
  "target",
  ".gradle",
  ".next",
  ".nuxt",
  ".cache",
  "out",
]);
const BINARY_EXTENSIONS =
  /\.(?:png|jpe?g|gif|webp|ico|bmp|svgz|pdf|zip|tar|gz|bz2|xz|7z|rar|woff2?|ttf|eot|otf|mp3|mp4|wav|ogg|webm|mov|avi|exe|dll|so|dylib|class|jar|war|pyc|pyo|wasm|bin|dat|db|sqlite3?|lockb)$/i;
const MAX_SCAN_FILE_BYTES = 1024 * 1024; // 1 MB
const ALLOW = /scan-secrets|\.test\.ts$/; // the scanner and its fixtures may contain patterns

/**
 * Recursively yields scannable text and environment file paths inside a directory.
 * Scans all text files across languages (Python, Java, TSX, Go, Rust, INI, TOML, etc.)
 * while skipping build/vendor directories, known binary extensions, and oversized files.
 *
 * @param {string} dir
 * @returns {Generator<string>}
 */
function* walkScannableFiles(dir) {
  try {
    for (const name of readdirSync(dir)) {
      if (SKIP.has(name)) continue;
      const p = join(dir, name);
      const st = statSync(p);
      if (st.isDirectory()) {
        yield* walkScannableFiles(p);
      } else if (st.isFile()) {
        // Always include .env* files even before extension filtering
        if (name.startsWith(".env")) {
          yield p;
          continue;
        }
        if (BINARY_EXTENSIONS.test(name)) continue;
        if (st.size > MAX_SCAN_FILE_BYTES) continue;
        yield p;
      }
    }
  } catch {
    // Directory might be inaccessible
  }
}

/**
 * Scans a target directory using internal regex rules and optional allowlist.
 * @param {string} targetDir
 * @returns {string[]} List of finding descriptions
 */
export function scanSecretsInDirectory(targetDir) {
  const allowlistPath = join(targetDir, ".governance", "secret-allowlist.json");
  let allowlistPatterns = [];
  if (existsSync(allowlistPath)) {
    try {
      const list = JSON.parse(readFileSync(allowlistPath, "utf8"));
      if (Array.isArray(list)) allowlistPatterns = list.map((p) => new RegExp(p));
    } catch {
      // fallback
    }
  }

  const findings = [];
  for (const f of walkScannableFiles(targetDir)) {
    if (/(^|[\\/])\.env(\.|$)/.test(f) && !f.endsWith(".env.example")) {
      findings.push(`${f}: .env file must not be committed to repository`);
      continue;
    }
    if (ALLOW.test(f)) continue;
    try {
      const rawBuf = readFileSync(f);
      // Skip binary files containing NUL bytes in the first 8 KB
      const probeLen = Math.min(rawBuf.length, 8192);
      if (rawBuf.subarray(0, probeLen).includes(0)) continue;

      rawBuf
        .toString("utf8")
        .split("\n")
        .forEach((line, i) => {
          if (allowlistPatterns.some((pattern) => pattern.test(line))) return;
          for (const [name, re] of SECRET_RULES) {
            if (re.test(line)) {
              findings.push(`${f}:${i + 1}: ${name}`);
            }
          }
        });
    } catch {
      // Binary or unreadable file
    }
  }

  return findings;
}

const isDirectExecution =
  process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);

if (isDirectExecution) {
  const targetDir = process.argv[2] ?? process.cwd();

  // 1. Check if Gitleaks is installed in system PATH
  try {
    const gitleaksCheck = spawnSync("gitleaks", ["version"], { stdio: "ignore" });
    if (gitleaksCheck.status === 0) {
      console.log(`[INFO] Gitleaks detected. Executing deep security scanner in "${targetDir}"...`);
      const gitleaksRun = spawnSync("gitleaks", ["dir", targetDir, "--no-banner", "--verbose"], {
        stdio: "inherit",
      });
      if (gitleaksRun.status === 0) {
        console.log("[PASS] Gitleaks secret scan passed. Zero secrets detected.");
        process.exit(0);
      } else {
        console.error("[FAIL] Gitleaks detected exposed secrets or credentials!");
        process.exit(1);
      }
    }
  } catch {
    // Gitleaks not found in path, proceed to internal scanner
  }

  // 2. Enhanced Internal Secret Scanner
  const findings = scanSecretsInDirectory(targetDir);
  if (findings.length) {
    console.error(findings.map((x) => "[FAIL] " + x).join("\n"));
    process.exit(1);
  }

  console.log("secrets ok");
}
