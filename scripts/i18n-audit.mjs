/**
 * Internationalization (i18n) Locale Parity & Placeholder Auditor
 * Discovers locale files (JSON, PHP arrays, Android strings.xml), detects missing/extra keys
 * and placeholder mismatches (`{name}`, `{{name}}`, `:name`, `%s`, `%d`, `%1$s`),
 * optionally scans for hard-coded user-facing strings, and writes `.governance/evidence/i18n.json`.
 *
 * @copyright 2026 Muath R Abu Ouda <muathrabuouda@hotmail.com>
 * @license MIT
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { getEvidenceDir } from "./verdict-engine.mjs";

const IGNORED_DIRS = new Set([".git", ".governance", "node_modules", "vendor", "dist", "build", "coverage"]);

/**
 * Flattens a nested JSON object into dot-delimited leaf string entries.
 *
 * @param {object} obj
 * @param {string} [prefix=""]
 * @returns {Record<string, string>}
 */
function flattenJsonMessages(obj, prefix = "") {
  const flat = {};
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return flat;

  for (const [key, val] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (val && typeof val === "object" && !Array.isArray(val)) {
      Object.assign(flat, flattenJsonMessages(val, fullKey));
    } else if (typeof val === "string") {
      flat[fullKey] = val;
    }
  }
  return flat;
}

/**
 * Parses flat `'key' => 'value'` entries from a PHP translation array file.
 *
 * @param {string} content
 * @returns {Record<string, string>}
 */
function parsePhpLocaleFile(content) {
  const entries = {};
  for (const m of content.matchAll(/['"]([A-Za-z0-9_.-]+)['"]\s*=>\s*(['"])((?:\\.|(?!\2).)*)\2/g)) {
    entries[m[1]] = m[3];
  }
  return entries;
}

/**
 * Parses `<string name="key">value</string>` entries from an Android strings.xml file.
 *
 * @param {string} content
 * @returns {Record<string, string>}
 */
function parseAndroidXmlLocaleFile(content) {
  const entries = {};
  for (const m of content.matchAll(/<string\s+name="([^"]+)">([\s\S]*?)<\/string>/g)) {
    entries[m[1]] = m[2].trim();
  }
  return entries;
}

/**
 * Extracts normalized placeholder tokens (`{name}`, `{{name}}`, `:name`, `%s`, `%d`, `%1$s`) from a message.
 *
 * @param {string} text
 * @returns {string[]} Sorted unique placeholder tokens
 */
export function extractPlaceholders(text) {
  if (typeof text !== "string") return [];
  const found = new Set();

  // {{name}} or {name}
  for (const m of text.matchAll(/\{\{\s*[A-Za-z0-9_.]+\s*\}\}|\{[A-Za-z0-9_.]+\}/g)) {
    found.add(m[0].replace(/\s+/g, ""));
  }
  // Laravel/Ruby :placeholder (preceded by start/whitespace/punctuation, not URL schemes)
  for (const m of text.matchAll(/(?:^|[\s([,])(:[a-zA-Z_][a-zA-Z0-9_]*)\b/g)) {
    found.add(m[1]);
  }
  // printf-style %s, %d, %1$s
  for (const m of text.matchAll(/%(?:\d+\$)?[sdif]/g)) {
    found.add(m[0]);
  }

  return [...found].sort();
}

/**
 * Discovers locale files across JSON, PHP, and Android XML conventions.
 *
 * @param {string} projectRoot
 * @returns {Record<string, { files: string[], messages: Record<string, string> }>}
 */
export function discoverLocales(projectRoot = process.cwd()) {
  const locales = {};

  const addLocaleEntries = (localeCode, relFile, messages) => {
    const code = localeCode.toLowerCase();
    if (!locales[code]) locales[code] = { files: [], messages: {} };
    locales[code].files.push(relFile);
    Object.assign(locales[code].messages, messages);
  };

  // 1. JSON directories: locales/*.json, i18n/*.json, src/locales/*.json, src/i18n/*.json, lang/*.json, resources/lang/*.json
  const jsonDirs = ["locales", "i18n", "src/locales", "src/i18n", "lang", "resources/lang"];
  for (const relDir of jsonDirs) {
    const absDir = resolve(projectRoot, relDir);
    if (!existsSync(absDir)) continue;
    let entries = [];
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith(".json")) {
        const localeCode = basename(entry.name, ".json");
        const relFile = `${relDir}/${entry.name}`;
        try {
          const parsed = JSON.parse(readFileSync(join(absDir, entry.name), "utf8"));
          addLocaleEntries(localeCode, relFile, flattenJsonMessages(parsed));
        } catch {
          // Skip invalid JSON
        }
      } else if (entry.isDirectory() && (relDir === "lang" || relDir === "resources/lang")) {
        // 2. PHP locale subdirectories: lang/<locale>/*.php
        const localeCode = entry.name;
        const subDir = join(absDir, localeCode);
        try {
          for (const sub of readdirSync(subDir, { withFileTypes: true })) {
            if (!sub.isFile() || !sub.name.endsWith(".php")) continue;
            const ns = basename(sub.name, ".php");
            const relFile = `${relDir}/${localeCode}/${sub.name}`;
            const raw = parsePhpLocaleFile(readFileSync(join(subDir, sub.name), "utf8"));
            const namespaced = {};
            for (const [k, v] of Object.entries(raw)) {
              namespaced[`${ns}.${k}`] = v;
            }
            addLocaleEntries(localeCode, relFile, namespaced);
          }
        } catch {
          // Skip unreadable subdir
        }
      }
    }
  }

  // 3. Android XML: res/values*/strings.xml
  const resDir = resolve(projectRoot, "res");
  if (existsSync(resDir)) {
    try {
      for (const entry of readdirSync(resDir, { withFileTypes: true })) {
        if (!entry.isDirectory() || !entry.name.startsWith("values")) continue;
        const xmlPath = join(resDir, entry.name, "strings.xml");
        if (!existsSync(xmlPath)) continue;
        const localeCode = entry.name === "values" ? "default" : entry.name.replace(/^values-/, "");
        const relFile = `res/${entry.name}/strings.xml`;
        const msgs = parseAndroidXmlLocaleFile(readFileSync(xmlPath, "utf8"));
        addLocaleEntries(localeCode, relFile, msgs);
      }
    } catch {
      // Skip
    }
  }

  return locales;
}

/**
 * Scans source files under `src/` for hard-coded user-facing string literals in
 * `throw new Error("...")` or `{ error/message: "..." }`, respecting an optional allow-list.
 *
 * @param {string} projectRoot
 * @param {Set<string>} allowList
 * @returns {Array<{ file: string, line: number, text: string }>}
 */
function scanHardcodedStrings(projectRoot, allowList) {
  const findings = [];
  const srcDir = resolve(projectRoot, "src");
  if (!existsSync(srcDir)) return findings;
  const absRoot = resolve(projectRoot);

  function walk(dir) {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) walk(join(dir, entry.name));
      } else if (entry.isFile() && [".js", ".mjs", ".ts", ".tsx", ".jsx"].includes(extname(entry.name))) {
        const full = join(dir, entry.name);
        const rel = full
          .replace(absRoot, "")
          .replace(/^[\\/]/, "")
          .replace(/\\/g, "/");
        if (rel.includes(".test.") || rel.includes(".spec.")) continue;
        const lines = readFileSync(full, "utf8").split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          const matches = [
            ...line.matchAll(/throw\s+new\s+Error\s*\(\s*(['"])([^'"]{3,})\1/g),
            ...line.matchAll(/\b(?:message|error)\s*:\s*(['"])([A-Z][^'"]{3,})\1/g),
          ];
          for (const m of matches) {
            const text = m[2].trim();
            if (allowList.has(text)) continue;
            // Ignore translation key identifiers like "errors.not_found"
            if (/^[a-z0-9_.-]+$/.test(text)) continue;
            findings.push({ file: rel, line: i + 1, text });
          }
        }
      }
    }
  }

  walk(srcDir);
  return findings;
}

/**
 * Runs the full i18n locale parity audit and persists `.governance/evidence/i18n.json`.
 *
 * @param {string} [projectRoot]
 * @param {{ scanHardcoded?: boolean, allowListPath?: string }} [options]
 * @returns {object}
 */
export function runI18nAudit(projectRoot = process.cwd(), options = {}) {
  const locales = discoverLocales(projectRoot);
  const localeCodes = Object.keys(locales).sort();

  if (localeCodes.length === 0) {
    return {
      ok: true,
      hasLocales: false,
      locales: [],
      referenceLocale: null,
      missingKeys: {},
      extraKeys: {},
      placeholderMismatches: [],
      hardcodedStrings: [],
      violations: [],
    };
  }

  const referenceLocale = localeCodes.includes("en")
    ? "en"
    : localeCodes.includes("default")
      ? "default"
      : localeCodes[0];

  const refMessages = locales[referenceLocale].messages;
  const refKeys = new Set(Object.keys(refMessages));

  const missingKeys = {};
  const extraKeys = {};
  const placeholderMismatches = [];
  const violations = [];

  for (const code of localeCodes) {
    if (code === referenceLocale) continue;
    const msgs = locales[code].messages;
    const keys = new Set(Object.keys(msgs));

    const missing = [...refKeys].filter((k) => !keys.has(k)).sort();
    const extra = [...keys].filter((k) => !refKeys.has(k)).sort();

    if (missing.length > 0) {
      missingKeys[code] = missing;
      violations.push(`Locale "${code}" is missing ${missing.length} key(s): ${missing.join(", ")}`);
    }
    if (extra.length > 0) {
      extraKeys[code] = extra;
      violations.push(
        `Locale "${code}" has ${extra.length} extra key(s) not in "${referenceLocale}": ${extra.join(", ")}`,
      );
    }

    for (const k of refKeys) {
      if (!keys.has(k)) continue;
      const expectedPh = extractPlaceholders(refMessages[k]);
      const actualPh = extractPlaceholders(msgs[k]);
      if (expectedPh.join("|") !== actualPh.join("|")) {
        placeholderMismatches.push({
          locale: code,
          key: k,
          expected: expectedPh,
          actual: actualPh,
        });
        violations.push(
          `Placeholder mismatch in "${code}" for key "${k}": expected [${expectedPh.join(", ")}], got [${actualPh.join(", ")}]`,
        );
      }
    }
  }

  let hardcodedStrings = [];
  if (options.scanHardcoded) {
    const allowList = new Set();
    const allowPath = options.allowListPath
      ? resolve(projectRoot, options.allowListPath)
      : resolve(projectRoot, ".governance", "i18n-allowlist.json");
    if (existsSync(allowPath)) {
      try {
        const parsed = JSON.parse(readFileSync(allowPath, "utf8"));
        if (Array.isArray(parsed)) {
          for (const item of parsed) allowList.add(String(item));
        }
      } catch {
        // Non-fatal
      }
    }
    hardcodedStrings = scanHardcodedStrings(projectRoot, allowList);
    for (const h of hardcodedStrings) {
      violations.push(`Hard-coded user string at ${h.file}:${h.line}: "${h.text}"`);
    }
  }

  const report = {
    ok: violations.length === 0,
    hasLocales: true,
    version: "1.0.0",
    timestamp: new Date().toISOString(),
    locales: localeCodes,
    referenceLocale,
    missingKeys,
    extraKeys,
    placeholderMismatches,
    hardcodedStrings,
    violations,
  };

  const evidenceDir = getEvidenceDir(projectRoot);
  writeFileSync(resolve(evidenceDir, "i18n.json"), JSON.stringify(report, null, 2), "utf8");
  return report;
}

/**
 * Formats an i18n audit report for terminal output.
 *
 * @param {object} report
 * @returns {string}
 */
export function formatI18nTerminal(report) {
  const lines = [
    `\n================================================================`,
    `   GOVERNANCE i18n LOCALE PARITY REPORT`,
    `================================================================`,
  ];

  if (!report.hasLocales) {
    lines.push(`[INFO] No locale files detected (checked locales/, i18n/, lang/, res/values*/).`);
    lines.push(`================================================================\n`);
    return lines.join("\n");
  }

  lines.push(`Locales Found:    ${report.locales.join(", ")}`);
  lines.push(`Reference Locale: ${report.referenceLocale}`);

  if (report.ok) {
    lines.push(`\n[PASS] All locale keys and placeholders are in sync.`);
  } else {
    lines.push(`\n[FAIL] ${report.violations.length} i18n parity violation(s) detected:`);
    for (const v of report.violations) {
      lines.push(`  - ${v}`);
    }
  }

  lines.push(`\nEvidence File: .governance/evidence/i18n.json`);
  lines.push(`================================================================\n`);
  return lines.join("\n");
}
