// Rough size of the context files an agent loads: lines, words, ~tokens (chars / 4).
// It is an estimate; Arabic text usually costs more tokens per word than English.
import { readFileSync, existsSync, globSync } from "node:fs";
import { resolve, relative } from "node:path";

const targetDir = resolve(process.argv[2] ?? process.cwd());

const rootContextFiles = ["CLAUDE.md", ".cursorrules", ".github/copilot-instructions.md", "AGENTS.md"];

const discoveredNested = [
  ...globSync("golden-project/**/AGENTS.md", { cwd: targetDir }),
  ...globSync(".agents/skills/*/SKILL.md", { cwd: targetDir }),
];

const uniqueRelPaths = [...new Set([...rootContextFiles, ...discoveredNested])].filter((rel) =>
  existsSync(resolve(targetDir, rel)),
);

const rootSet = new Set(rootContextFiles);
let total = 0;

for (const rel of uniqueRelPaths) {
  const abs = resolve(targetDir, rel);
  const display = relative(targetDir, abs).replace(/\\/g, "/");
  const s = readFileSync(abs, "utf8");
  const tokens = Math.round(s.length / 4);
  if (rootSet.has(display)) {
    total += tokens;
  }
  console.log(
    `${display.padEnd(36)} ${String(s.split("\n").length).padStart(4)} lines ${String(s.split(/\s+/).filter(Boolean).length).padStart(5)} words ~${tokens} tokens`,
  );
}
console.log(`always loaded (root files): ~${total} tokens; folder rules and skills load only when needed`);
