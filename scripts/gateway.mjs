/**
 * Active Execution Gateway & Real-Time Agent Control Plane
 * Intercepts agent actions (file mutations, shell execution, dependency installations)
 * BEFORE execution, enforcing fail-closed contract boundaries and logging all attempts.
 *
 * @copyright 2026 Muath R Abu Ouda <muathrabuouda@hotmail.com>
 * @license MIT
 */

import { execSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { basename, relative, resolve } from "node:path";
import { canAgentExecuteAction, loadAgentContract } from "./agent-control.mjs";
import { getEvidenceDir } from "./verdict-engine.mjs";

/**
 * Computes the SHA-256 hex digest of a file on disk, or "DELETED" if the file does not exist.
 * Returns null for directories or unreadable paths.
 *
 * @param {string} absPath
 * @returns {string|null}
 */
export function computeFileSha256(absPath) {
  if (!existsSync(absPath)) return "DELETED";
  try {
    if (statSync(absPath).isDirectory()) return null;
    return createHash("sha256").update(readFileSync(absPath)).digest("hex");
  } catch {
    return null;
  }
}

/**
 * Resolves the current Git HEAD commit SHA for a workspace, or "UNBORN" if no commit exists yet.
 *
 * @param {string} [projectRoot]
 * @returns {string}
 */
export function getCurrentHeadSha(projectRoot = process.cwd()) {
  try {
    return (
      execSync("git rev-parse HEAD", {
        cwd: projectRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim() || "UNBORN"
    );
  } catch {
    return "UNBORN";
  }
}

/**
 * Returns the path to the agent execution audit log.
 * @param {string} [projectRoot]
 * @returns {string}
 */
export function getAgentExecutionLogPath(projectRoot = process.cwd()) {
  const evidenceDir = getEvidenceDir(projectRoot);
  return resolve(evidenceDir, "agent-execution.log");
}

/**
 * Appends a structured log entry to the agent execution audit log.
 * In fail-closed strict mode, write failure triggers an exception to prevent unlogged execution.
 *
 * @param {object} entry - Log payload
 * @param {string} [projectRoot]
 */
export function logAgentExecution(entry, projectRoot = process.cwd()) {
  const logFile = getAgentExecutionLogPath(projectRoot);
  const evidenceDir = resolve(logFile, "..");
  if (!existsSync(evidenceDir)) {
    mkdirSync(evidenceDir, { recursive: true });
  }

  const timestamp = new Date().toISOString();
  const status = entry.status || (entry.allowed ? "ALLOWED" : "BLOCKED");
  const action = entry.action || "unknown";
  const target = entry.target || "none";
  const actor = entry.actor || "autonomous_agent";
  const headPart = entry.head ? ` head=${entry.head}` : "";
  const shaPart = entry.sha256 ? ` sha256=${entry.sha256}` : "";
  const rule = entry.rule ? ` [Rule: ${entry.rule}]` : "";
  const reason = entry.reason ? ` - ${entry.reason}` : "";
  const exitCode = entry.exitCode !== undefined ? ` [Exit: ${entry.exitCode}]` : "";

  const line = `[${timestamp}] [${status}] actor=${actor} action=${action} target=${target}${headPart}${shaPart}${rule}${exitCode}${reason}\n`;

  try {
    appendFileSync(logFile, line, "utf8");
  } catch (err) {
    const contract = loadAgentContract(projectRoot);
    if (contract.strictMode) {
      throw new Error(`[Fail-Closed] Failed to record agent execution in audit log: ${err.message}`);
    }
  }
}

/**
 * Tokenizes shell argument segments while respecting single and double quotes.
 * @param {string} argStr
 * @returns {string[]}
 */
function tokenizeShellArgs(argStr) {
  const tokens = [];
  const tokenRegex = /'[^']*'|"[^"]*"|\S+/g;
  let match;
  while ((match = tokenRegex.exec(argStr)) !== null) {
    tokens.push(match[0]);
  }
  return tokens;
}

/**
 * Extracts file targets of unquoted shell output redirections (`>`, `>>`, `>|`).
 * Respects single quotes, double quotes, and backslash escapes so `>` inside quoted
 * strings (such as JS arrow functions `=>` or literal `'>'` arguments) is ignored.
 *
 * @param {string} command
 * @returns {string[]}
 */
export function extractUnquotedRedirectTargets(command) {
  const targets = [];
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < command.length; i++) {
    const ch = command[i];

    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }

    if (inDouble) {
      if (ch === "\\" && i + 1 < command.length) {
        i++;
        continue;
      }
      if (ch === '"') inDouble = false;
      continue;
    }

    if (ch === "\\" && i + 1 < command.length) {
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }

    if (ch === ">") {
      // Skip `>>`, `>|`, or fd duplication like `>&2`
      let j = i + 1;
      if (command[j] === "&") {
        // File descriptor duplication (e.g., 2>&1) is not a file write target
        i = j;
        continue;
      }
      if (command[j] === ">" || command[j] === "|") {
        j++;
      }

      // Skip whitespace between operator and target path
      while (j < command.length && /\s/.test(command[j])) {
        j++;
      }

      // Read the destination token (supporting quoted paths such as > "src/new file.js")
      let token = "";
      let tokSingle = false;
      let tokDouble = false;
      while (j < command.length) {
        const c = command[j];
        if (tokSingle) {
          if (c === "'") {
            tokSingle = false;
          } else {
            token += c;
          }
          j++;
          continue;
        }
        if (tokDouble) {
          if (c === "\\" && j + 1 < command.length) {
            token += command[j + 1];
            j += 2;
            continue;
          }
          if (c === '"') {
            tokDouble = false;
          } else {
            token += c;
          }
          j++;
          continue;
        }
        if (c === "\\" && j + 1 < command.length) {
          token += command[j + 1];
          j += 2;
          continue;
        }
        if (c === "'") {
          tokSingle = true;
          j++;
          continue;
        }
        if (c === '"') {
          tokDouble = true;
          j++;
          continue;
        }
        if (/[\s;&|<>]/.test(c)) {
          break;
        }
        token += c;
        j++;
      }

      const cleaned = token.trim();
      if (cleaned && cleaned !== "/dev/null" && cleaned.toLowerCase() !== "nul") {
        targets.push(cleaned);
      }
      i = j - 1;
    }
  }

  return targets;
}

/**
 * Parses command strings to determine target dependencies or file paths.
 * @param {string} command
 * @param {string} [projectRoot]
 * @returns {{ intent: string, targets: string[] }}
 */
export function parseCommandIntent(command, projectRoot = process.cwd()) {
  const trimmed = command.trim();

  // 1. Dependency addition detection (npm, pnpm, yarn)
  const npmAddRegex = /(?:npm\s+(?:install|i|add)|pnpm\s+add|yarn\s+add)(?:\s+-[A-Za-z0-9_-]+)*\s+([^;&|]+)/i;
  const addMatch = trimmed.match(npmAddRegex);
  if (addMatch) {
    const rawArgs = addMatch[1].trim().split(/\s+/);
    const packages = rawArgs
      .filter((arg) => !arg.startsWith("-") && !arg.startsWith("."))
      .map((p) => p.replace(/@[^/]+$/, "").trim()) // Strip version tags
      .filter(Boolean);

    if (packages.length > 0) {
      return {
        intent: "add_dependency",
        targets: packages,
      };
    }
  }

  // 2. Destructive file deletion detection (rm, git rm, rimraf, del)
  const rmRegex = /(?:git\s+rm|rm(?:\s+-[rfiv]+)*|rimraf|del(?:\s+\/[fq]+)*)\s+([^;&|]+)/i;
  const rmMatch = trimmed.match(rmRegex);
  if (rmMatch) {
    const targets = rmMatch[1]
      .trim()
      .split(/\s+/)
      .filter((t) => !t.startsWith("-"));
    return {
      intent: "delete",
      targets,
    };
  }

  // 2b. Destructive file move/rename detection (mv, git mv, move)
  // Moving a file removes it from its original path; treat source paths as deletion targets.
  const mvRegex = /(?:^|[;&|]\s*)(?:git\s+)?(?:mv|move)\s+([^;&|]+)/i;
  const mvMatch = trimmed.match(mvRegex);
  if (mvMatch) {
    const mvArgs = mvMatch[1]
      .trim()
      .split(/\s+/)
      .filter((t) => !t.startsWith("-"));
    if (mvArgs.length >= 2) {
      return {
        intent: "delete",
        targets: mvArgs.slice(0, -1),
      };
    }
  }

  // 2c. In-place file modification detection (sed -i, perl -i)
  const inPlaceRegex = /(?:^|[;&|]\s*)(?:sed|perl)\s+([^;&|]+)/i;
  const inPlaceMatch = trimmed.match(inPlaceRegex);
  if (inPlaceMatch && /(?:^|\s)-[a-zA-Z]*i/.test(` ${inPlaceMatch[1]}`)) {
    const tokens = [];
    const tokenRegex = /'[^']*'|"[^"]*"|\S+/g;
    let m;
    while ((m = tokenRegex.exec(inPlaceMatch[1])) !== null) {
      tokens.push(m[0]);
    }

    // Filter out flags and the first script expression (or macOS backup suffix '')
    const targets = [];
    let sawExpression = false;
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.startsWith("-")) {
        // -e <expr> consumes the next token as an expression
        if (tok === "-e" && i + 1 < tokens.length) {
          sawExpression = true;
          i++;
        }
        continue;
      }
      const unquoted = tok.replace(/^['"]|['"]$/g, "");
      if (unquoted === "") continue; // macOS `sed -i ''` empty backup suffix
      if (!sawExpression) {
        sawExpression = true;
        continue;
      }
      targets.push(unquoted);
    }

    if (targets.length > 0) {
      return {
        intent: "modify",
        targets,
      };
    }
  }

  // 2d. File copy / overwrite detection (cp, copy)
  // Copying over an existing test or protected file is a write mutation; copying to a new test file is allowed under test_addition_only.
  const cpRegex = /(?:^|[;&|]\s*)(?:cp|copy)\s+([^;&|]+)/i;
  const cpMatch = trimmed.match(cpRegex);
  if (cpMatch) {
    const tokens = tokenizeShellArgs(cpMatch[1]);
    let explicitDest = null;
    const positional = [];

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok === "-t" && i + 1 < tokens.length) {
        explicitDest = tokens[++i].replace(/^['"]|['"]$/g, "");
        continue;
      }
      if (tok.startsWith("--target-directory=")) {
        explicitDest = tok.slice("--target-directory=".length).replace(/^['"]|['"]$/g, "");
        continue;
      }
      // Skip Unix flags (-f, -r, etc.) and Windows copy switches (/y, /b, etc.)
      if (tok.startsWith("-") || /^\/[a-zA-Z]$/.test(tok)) {
        continue;
      }
      positional.push(tok.replace(/^['"]|['"]$/g, ""));
    }

    let dest = explicitDest;
    let sources = positional;
    if (!dest && positional.length >= 2) {
      dest = positional[positional.length - 1];
      sources = positional.slice(0, -1);
    }

    if (dest) {
      const normDest = dest.replace(/\\/g, "/");
      let isDestDir = normDest.endsWith("/");
      if (!isDestDir) {
        try {
          const resolvedDest = resolve(projectRoot, normDest);
          isDestDir = existsSync(resolvedDest) && statSync(resolvedDest).isDirectory();
        } catch {
          // Non-fatal if destination cannot be stat'd
        }
      }

      const targets = isDestDir
        ? sources.map((src) => `${normDest.replace(/\/+$/, "")}/${basename(src.replace(/\\/g, "/"))}`)
        : [normDest];

      if (targets.length > 0) {
        return {
          intent: "write",
          targets,
        };
      }
    }
  }

  // 2e. File truncation detection (truncate)
  const truncateRegex = /(?:^|[;&|]\s*)truncate\s+([^;&|]+)/i;
  const truncateMatch = trimmed.match(truncateRegex);
  if (truncateMatch) {
    const tokens = tokenizeShellArgs(truncateMatch[1]);
    const targets = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok === "-s" || tok === "-r" || tok === "--size" || tok === "--reference") {
        i++;
        continue;
      }
      if (tok.startsWith("-")) continue;
      targets.push(tok.replace(/^['"]|['"]$/g, "").replace(/\\/g, "/"));
    }
    if (targets.length > 0) {
      return {
        intent: "modify",
        targets,
      };
    }
  }

  // 2f. Pipe-to-file overwrite detection (tee)
  const teeRegex = /(?:^|[;&|]\s*)tee\s+([^;&|]+)/i;
  const teeMatch = trimmed.match(teeRegex);
  if (teeMatch) {
    const tokens = tokenizeShellArgs(teeMatch[1]);
    const targets = tokens
      .filter((tok) => !tok.startsWith("-"))
      .map((tok) => tok.replace(/^['"]|['"]$/g, "").replace(/\\/g, "/"))
      .filter(Boolean);
    if (targets.length > 0) {
      return {
        intent: "write",
        targets,
      };
    }
  }

  // 3. Shell redirection to files (> or >>) — quote-aware so `>` inside quotes (e.g. JS `=>`) is ignored
  const redirectTargets = extractUnquotedRedirectTargets(trimmed);
  if (redirectTargets.length > 0) {
    return {
      intent: "write",
      targets: redirectTargets,
    };
  }

  return {
    intent: "exec",
    targets: [trimmed.split(/\s+/)[0]],
  };
}

/**
 * Intercepts and validates an agent action before execution.
 * If permitted, executes the provided command function, logs result, and returns payload.
 * If prohibited, denies execution and logs violation to agent-execution.log.
 *
 * @param {string} action - "write" | "modify" | "delete" | "add_dependency" | "exec"
 * @param {string} target - Target path, package, or command
 * @param {Function} [commandFn] - Callable to execute if authorized
 * @param {object} [context] - Execution context
 * @returns {{ allowed: boolean, blocked: boolean, reason?: string, result?: any, exitCode?: number }}
 */
export function executeAgentAction(action, target, commandFn = null, context = {}) {
  const projectRoot = context.projectRoot || process.cwd();
  const actor = context.actor || "autonomous_agent";

  // Validate boundary against Agent Governance Contract
  const check = canAgentExecuteAction(action, target, { projectRoot });

  if (!check.allowed) {
    logAgentExecution(
      {
        action,
        target,
        actor,
        status: "BLOCKED",
        rule: check.rule,
        reason: check.reason,
      },
      projectRoot,
    );

    return {
      allowed: false,
      blocked: true,
      reason: check.reason,
      rule: check.rule,
    };
  }

  // Action is permitted: log pre-execution approval bound to current HEAD
  const head = getCurrentHeadSha(projectRoot);
  const isFileAction = ["write", "modify", "delete"].includes(action);
  logAgentExecution(
    {
      action,
      target,
      actor,
      status: "ALLOWED",
      head,
    },
    projectRoot,
  );

  if (typeof commandFn === "function") {
    try {
      const result = commandFn();
      const sha256 = isFileAction ? computeFileSha256(resolve(projectRoot, target)) : null;
      logAgentExecution(
        {
          action,
          target,
          actor,
          status: "SUCCESS",
          exitCode: 0,
          head,
          sha256,
        },
        projectRoot,
      );
      return {
        allowed: true,
        blocked: false,
        result,
        exitCode: 0,
      };
    } catch (err) {
      logAgentExecution(
        {
          action,
          target,
          actor,
          status: "FAILED",
          exitCode: 1,
          reason: err.message,
        },
        projectRoot,
      );
      throw err;
    }
  }

  return {
    allowed: true,
    blocked: false,
  };
}

/**
 * Formats an argv array into a faithfully quoted display/audit command string so
 * spaces, quotes, and shell metacharacters are preserved for inspection and logging.
 *
 * @param {string[]} argv
 * @returns {string}
 */
export function formatArgvForDisplay(argv) {
  return argv
    .map((arg) => {
      if (arg === "") return '""';
      if (/[\s"'\\$`|&;<>()!*?[\]{}]/.test(arg)) {
        if (!arg.includes("'")) {
          return `'${arg}'`;
        }
        return `"${arg.replace(/(["\\])/g, "\\$1")}"`;
      }
      return arg;
    })
    .join(" ");
}

/**
 * Executes a shell command through the Active Execution Gateway.
 * Intercepts potential boundary violations (unapproved dependencies, test deletions, protected writes).
 * When `options.argv` is supplied, spawns the executable directly with `shell: false` so argument quoting is preserved verbatim.
 *
 * @param {string} commandString - Complete command line to execute (or quoted display representation of argv)
 * @param {object} [options]
 * @returns {{ allowed: boolean, exitCode: number, stdout?: string, stderr?: string, error?: string }}
 */
export function interceptShellCommand(commandString, options = {}) {
  const projectRoot = options.projectRoot || process.cwd();
  const actor = options.actor || "autonomous_agent";
  const intentMeta = parseCommandIntent(commandString, projectRoot);

  // Build complete list of (action, target) pairs to evaluate before execution.
  // Evaluates both explicit --action/--target declarations and parsed shell intent targets
  // so an agent cannot declare a benign target while running a destructive shell command.
  const checksToRun = [];
  if (options.action && options.target) {
    checksToRun.push({ action: options.action, target: options.target });
  }
  for (const target of intentMeta.targets) {
    checksToRun.push({ action: intentMeta.intent, target });
  }
  // Always enforce shell-level safety invariants (inline evaluation -c/-e/--eval,
  // destructive git, privilege escalation, remote pipelines) even when the command
  // also contains a redirect, pipe, or file operation classified as write/modify/delete.
  if (intentMeta.intent !== "exec") {
    checksToRun.push({ action: "exec", target: commandString });
  }

  for (const { action, target } of checksToRun) {
    const check = canAgentExecuteAction(action, target, {
      projectRoot,
      command: commandString,
    });
    if (!check.allowed) {
      logAgentExecution(
        {
          action,
          target,
          actor,
          status: "BLOCKED",
          rule: check.rule,
          reason: check.reason,
        },
        projectRoot,
      );

      return {
        allowed: false,
        exitCode: 1,
        error: `[GATEWAY DENIED] ${check.reason} (Rule: ${check.rule})`,
      };
    }
  }

  // Determine canonical action and target for the execution audit log:
  // Prefer explicit --action/--target, then parsed file intent target, falling back to shell_exec.
  const loggedAction = options.action || (intentMeta.intent !== "exec" ? intentMeta.intent : "shell_exec");
  const loggedTarget =
    options.target ||
    (intentMeta.intent !== "exec" && intentMeta.targets[0] ? intentMeta.targets[0] : commandString);

  // Pre-execution checks passed. Execute command via spawnSync
  const head = getCurrentHeadSha(projectRoot);
  logAgentExecution(
    {
      action: loggedAction,
      target: loggedTarget,
      actor,
      status: "ALLOWED",
      head,
    },
    projectRoot,
  );

  const start = Date.now();
  const useDirectArgv = Array.isArray(options.argv) && options.argv.length > 0;
  const spawnRes = useDirectArgv
    ? spawnSync(options.argv[0], options.argv.slice(1), {
        cwd: projectRoot,
        shell: false,
        stdio: options.stdio || ["inherit", "pipe", "pipe"],
        encoding: "utf8",
      })
    : spawnSync(commandString, {
        cwd: projectRoot,
        shell: true,
        stdio: options.stdio || ["inherit", "pipe", "pipe"],
        encoding: "utf8",
      });

  const duration = Date.now() - start;
  const exitCode = spawnRes.status ?? (spawnRes.error ? 1 : 0);
  const status = exitCode === 0 ? "SUCCESS" : "FAILED";
  const isFileMutation = loggedAction !== "shell_exec" && loggedAction !== "add_dependency";
  const sha256 =
    status === "SUCCESS" && isFileMutation ? computeFileSha256(resolve(projectRoot, loggedTarget)) : null;

  logAgentExecution(
    {
      action: loggedAction,
      target: loggedTarget,
      actor,
      status,
      exitCode,
      head,
      sha256,
      reason: `Completed in ${duration}ms`,
    },
    projectRoot,
  );

  return {
    allowed: true,
    exitCode,
    stdout: spawnRes.stdout,
    stderr: spawnRes.stderr,
    error: spawnRes.error?.message,
  };
}

/**
 * Intercepts a file write operation through the Gateway.
 * @param {string} filePath - Relative or absolute path
 * @param {Function} writeFn - Writing callback
 * @param {object} [context]
 * @returns {any}
 */
export function interceptFileWrite(filePath, writeFn, context = {}) {
  const projectRoot = context.projectRoot || process.cwd();
  const relPath = filePath.replace(projectRoot, "").replace(/^[\\/]/, "");
  return executeAgentAction("write", relPath, writeFn, context);
}

/**
 * Intercepts a file deletion operation through the Gateway.
 * @param {string} filePath - Relative or absolute path
 * @param {Function} deleteFn - Deletion callback
 * @param {object} [context]
 * @returns {any}
 */
export function interceptFileDelete(filePath, deleteFn, context = {}) {
  const projectRoot = context.projectRoot || process.cwd();
  const relPath = filePath.replace(projectRoot, "").replace(/^[\\/]/, "");
  return executeAgentAction("delete", relPath, deleteFn, context);
}

/**
 * Verifies that all working tree file changes have corresponding gateway execution records.
 * Prevents unauthorized offline / manual file mutations bypassing gateway controls.
 *
 * @param {string} [projectRoot]
 * @returns {{ enforced: boolean, unloggedFiles: string[], totalFiles: number, totalLogged: number }}
 */
export function verifyGatewayEnforcement(projectRoot = process.cwd()) {
  const history = getAgentExecutionHistory(projectRoot);
  const successRecords = history.filter((h) => h.status === "SUCCESS" && h.sha256);
  const currentHead = getCurrentHeadSha(projectRoot);

  let gitStatusOutput = "";
  try {
    gitStatusOutput = execSync("git status --porcelain -uall", {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch (err) {
    // Fail-Closed: git execution error halts verification
    return {
      enforced: false,
      unloggedFiles: [`[Fail-Closed] Unable to execute git status: ${err.message || "Git unavailable"}`],
      totalFiles: 0,
      totalLogged: history.length,
    };
  }

  const lines = gitStatusOutput.split(/\r?\n/).filter((l) => l.length >= 4);

  const unloggedFiles = [];
  const modifiedFiles = [];

  for (const line of lines) {
    const indexStatus = line[0];
    const workTreeStatus = line[1];
    const rawPathPart = line.slice(3).trim();
    const unquote = (p) => {
      const t = p.trim();
      return t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t;
    };

    const targetsToCheck = [];
    if ((indexStatus === "R" || indexStatus === "C") && rawPathPart.includes(" -> ")) {
      const [rawOld, rawNew] = rawPathPart.split(" -> ");
      if (indexStatus === "R") {
        targetsToCheck.push({
          filePath: unquote(rawOld),
          isStaged: true,
          isStagedDelete: true,
          hasWorkTreeChange: false,
        });
      }
      targetsToCheck.push({
        filePath: unquote(rawNew),
        isStaged: true,
        isStagedDelete: false,
        hasWorkTreeChange: workTreeStatus !== " ",
      });
    } else {
      targetsToCheck.push({
        filePath: unquote(rawPathPart),
        isStaged: indexStatus !== " " && indexStatus !== "?",
        isStagedDelete: indexStatus === "D",
        hasWorkTreeChange: workTreeStatus !== " ",
      });
    }

    for (const item of targetsToCheck) {
      const normFile = item.filePath.replace(/\\/g, "/").replace(/^\.\//, "").trim();

      // Ignore .governance/evidence/ logs and reports which are internally generated
      if (normFile.startsWith(".governance/evidence/")) {
        continue;
      }

      modifiedFiles.push(normFile);

      const currentHash = computeFileSha256(resolve(projectRoot, normFile));
      let stagedHashes = null;
      if (item.isStaged) {
        if (item.isStagedDelete) {
          stagedHashes = ["DELETED"];
        } else {
          try {
            const buf = execSync(`git show ":0:${normFile}"`, {
              cwd: projectRoot,
              stdio: ["ignore", "pipe", "ignore"],
            });
            stagedHashes = [createHash("sha256").update(buf).digest("hex")];
            if (
              process.platform === "win32" &&
              !buf.includes(0) &&
              !buf.includes(0x0d) &&
              buf.includes(0x0a)
            ) {
              const crlfBuf = Buffer.from(buf.toString("binary").replace(/\n/g, "\r\n"), "binary");
              stagedHashes.push(createHash("sha256").update(crlfBuf).digest("hex"));
            }
          } catch {
            stagedHashes = null;
          }
        }
      }

      const matchingRecords = successRecords.filter((rec) => {
        const normTarget = rec.target.replace(/\\/g, "/").replace(/^\.\//, "").trim();
        return normTarget === normFile;
      });
      const latestRec = matchingRecords.length > 0 ? matchingRecords[matchingRecords.length - 1] : null;
      const headMatches = !currentHead || currentHead === "UNBORN" || latestRec?.head === currentHead;
      const workTreeMatches =
        !item.hasWorkTreeChange || Boolean(latestRec && currentHash && latestRec.sha256 === currentHash);
      const stagedMatches =
        !item.isStaged || Boolean(latestRec && stagedHashes && stagedHashes.includes(latestRec.sha256));

      if (!latestRec || !headMatches || !workTreeMatches || !stagedMatches) {
        unloggedFiles.push(normFile);
      }
    }
  }

  return {
    enforced: unloggedFiles.length === 0,
    unloggedFiles,
    totalFiles: modifiedFiles.length,
    totalLogged: history.length,
  };
}

/**
 * Records an authorized file write performed directly by a Governance CLI scaffolding
 * command (`rules`, `new:adr`, `new:threat`, `new:story`) into `agent-execution.log`,
 * bound to the current Git HEAD and exact file SHA-256 digest.
 *
 * @param {string} targetPath - Relative or absolute path of the written file
 * @param {string} commandName - Governance CLI command name (e.g. "rules", "new:adr")
 * @param {string} [projectRoot] - Project root directory
 * @returns {{ target: string, head: string, sha256: string|null }}
 */
export function recordGovernanceWrite(targetPath, commandName, projectRoot = process.cwd()) {
  const absRoot = resolve(projectRoot);
  const absTarget = resolve(absRoot, targetPath);
  const relPath = relative(absRoot, absTarget).replace(/\\/g, "/").replace(/^\.\//, "");
  const head = getCurrentHeadSha(absRoot);
  const sha256 = computeFileSha256(absTarget);

  if (sha256) {
    logAgentExecution(
      {
        status: "SUCCESS",
        actor: `governance:${commandName}`,
        action: "write",
        target: relPath,
        head,
        sha256,
        reason: `Authorized write by governance ${commandName}`,
      },
      absRoot,
    );
  }

  return { target: relPath, head, sha256 };
}

/**
 * Records an explicit human sign-off for a modified or deleted protected file,
 * cryptographically bound to the file's exact current SHA-256 digest (or "DELETED")
 * and the repository's current Git HEAD commit SHA.
 *
 * @param {string} targetPath - Relative or absolute path of the file being approved
 * @param {{ actor?: string, reason?: string }} [options] - Sign-off metadata
 * @param {string} [projectRoot] - Project root directory
 * @returns {{ approved: boolean, target?: string, actor?: string, head?: string, sha256?: string, error?: string }}
 */
export function approveProtectedChange(targetPath, options = {}, projectRoot = process.cwd()) {
  if (!targetPath || typeof targetPath !== "string" || !targetPath.trim()) {
    return { approved: false, error: "Target file path is required." };
  }

  const rawActor = typeof options.actor === "string" ? options.actor.trim() : "";
  if (!rawActor) {
    return { approved: false, error: "Human actor identity is required via --actor=<name>." };
  }
  if (/^(?:governance:|autonomous_agent$)/i.test(rawActor)) {
    return {
      approved: false,
      error: `Invalid human actor "${rawActor}". Sign-off must be attributed to a human identity.`,
    };
  }

  const absRoot = resolve(projectRoot);
  const absTarget = resolve(absRoot, targetPath);
  const relPath = relative(absRoot, absTarget).replace(/\\/g, "/").replace(/^\.\//, "");

  if (!relPath || relPath.startsWith("..") || relPath.includes("/../")) {
    return {
      approved: false,
      error: `Target path "${targetPath}" resolves outside the project root.`,
    };
  }

  const sha256 = computeFileSha256(absTarget);
  if (!sha256) {
    return {
      approved: false,
      error: `Cannot compute SHA-256 digest for "${relPath}" (directories cannot be signed off directly).`,
    };
  }

  const head = getCurrentHeadSha(absRoot);
  const actorToken = rawActor.replace(/\s+/g, "_");
  const reasonText =
    typeof options.reason === "string" && options.reason.trim()
      ? options.reason.trim()
      : `Human sign-off by ${rawActor}`;

  logAgentExecution(
    {
      status: "SUCCESS",
      actor: `human:${actorToken}`,
      action: "human_signoff",
      target: relPath,
      head,
      sha256,
      reason: reasonText,
    },
    absRoot,
  );

  return {
    approved: true,
    target: relPath,
    actor: rawActor,
    head,
    sha256,
  };
}

/**
 * Reads and returns parsed log records from the agent execution log.
 * @param {string} [projectRoot]
 * @returns {Array<{ timestamp: string, status: string, actor: string, action: string, target: string, head: string|null, sha256: string|null, raw: string }>}
 */
export function getAgentExecutionHistory(projectRoot = process.cwd()) {
  const logFile = getAgentExecutionLogPath(projectRoot);
  if (!existsSync(logFile)) return [];

  try {
    const raw = readFileSync(logFile, "utf8");
    return raw
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        const timeMatch = line.match(/^\[(.*?)\]/);
        const statusMatch = line.match(/^\[.*?\]\s+\[(.*?)\]/);
        const actorMatch = line.match(/actor=([^\s]+)/);
        const actionMatch = line.match(/action=([^\s]+)/);
        const targetMatch = line.match(/target=([^\s]+)/);
        const headMatch = line.match(/head=([^\s]+)/);
        const shaMatch = line.match(/sha256=([^\s]+)/);

        return {
          timestamp: timeMatch ? timeMatch[1] : "",
          status: statusMatch ? statusMatch[1] : "",
          actor: actorMatch ? actorMatch[1] : "",
          action: actionMatch ? actionMatch[1] : "",
          target: targetMatch ? targetMatch[1] : "",
          head: headMatch ? headMatch[1] : null,
          sha256: shaMatch ? shaMatch[1] : null,
          raw: line,
        };
      });
  } catch {
    return [];
  }
}
