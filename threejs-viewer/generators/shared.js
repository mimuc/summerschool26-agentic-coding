// Common helpers used by every generation paradigm (method0, method1, ...).

const { spawn, execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT_DIR = path.join(__dirname, "..");
const MODELS_DIR = path.join(ROOT_DIR, "models");
const CONVENTION_FILE = path.join(MODELS_DIR, "models.js");
const VALIDATION_FILE = path.join(ROOT_DIR, "MODEL_VALIDATION.md");

function slugify(text) {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "model";
}

function pathForBase(base, ext) {
  const filename = `${base}${ext}`;
  const absPath = path.join(MODELS_DIR, filename);
  return { filename, absPath, relPath: path.relative(ROOT_DIR, absPath) };
}

function newTargetPath(userPrompt, ext = ".js") {
  const base = `${slugify(userPrompt)}-${Date.now()}`;
  return { base, ...pathForBase(base, ext) };
}

// Pull the leading comment block out of models/models.js so generators
// always see the current defineModels() convention, not a copy that can
// drift out of sync.
function extractConventionDoc() {
  const src = fs.readFileSync(CONVENTION_FILE, "utf8");
  const lines = src.split("\n");
  const comment = [];
  for (const line of lines) {
    if (line.startsWith("//")) comment.push(line.replace(/^\/\/ ?/, ""));
    else if (comment.length) break;
  }
  return comment.join("\n");
}

function readValidationDoc() {
  return fs.readFileSync(VALIDATION_FILE, "utf8");
}

function gitStatusSnapshot() {
  try {
    return execFileSync("git", ["status", "--porcelain"], {
      cwd: ROOT_DIR,
      encoding: "utf8",
    });
  } catch {
    return null; // not a git repo, or git unavailable — skip the safety check
  }
}

function diffUnexpectedChanges(before, after, expectedRelPaths) {
  if (before === null || after === null) return [];
  const expected = new Set([].concat(expectedRelPaths));
  const beforeLines = new Set(before.split("\n").filter(Boolean));
  const afterLines = after.split("\n").filter(Boolean);
  return afterLines.filter((line) => {
    const filePath = line.slice(3).trim();
    return !beforeLines.has(line) && !expected.has(filePath);
  });
}

// Runs one Claude CLI turn (which may itself be a multi-tool-call agentic
// loop, e.g. method2's write/validate/fix cycle). Always streams NDJSON
// (--output-format stream-json) so every tool call and result inside that
// loop can be logged as it happens, not just the final outcome — pass
// `logger` (see logger.js) to capture that. Returns the final assistant
// text as `text`, plus the raw event stream for anything more detailed.
function runClaude(
  prompt,
  { allowedTools, disallowedTools, timeoutMs, maxBudgetUsd, logger, label }
) {
  // --allowedTools/--disallowedTools are variadic CLI options: each tool
  // pattern must be its own argv token (spawn() does no shell parsing, so a
  // single "Write Edit Bash(...)" string would arrive as one literal token).
  const args = [
    "-p",
    prompt,
    "--permission-mode",
    "acceptEdits",
    "--allowedTools",
    ...[].concat(allowedTools),
    "--output-format",
    "stream-json",
    "--verbose",
    "--no-session-persistence",
    "--max-budget-usd",
    String(maxBudgetUsd),
  ];
  if (disallowedTools) args.push("--disallowedTools", ...[].concat(disallowedTools));

  const tag = label ? ` (${label})` : "";
  logger?.info(
    `spawning claude${tag}: allowedTools=[${[].concat(allowedTools).join(", ")}]` +
      (disallowedTools ? ` disallowedTools=[${[].concat(disallowedTools).join(", ")}]` : "") +
      ` timeout=${timeoutMs}ms budget=$${maxBudgetUsd} promptLength=${prompt.length}`
  );
  const startedAt = Date.now();

  return new Promise((resolve, reject) => {
    const child = spawn("claude", args, { cwd: ROOT_DIR, timeout: timeoutMs });
    let stdout = "";
    let stderr = "";
    let lineBuffer = "";
    const events = [];
    let result = null;

    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      lineBuffer += chunk;
      const lines = lineBuffer.split("\n");
      lineBuffer = lines.pop(); // may be an incomplete line — keep for next chunk
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const evt = JSON.parse(line);
          events.push(evt);
          if (evt.type === "result") result = evt;
          logger?.logClaudeEvent(evt);
        } catch {
          logger?.info(`  [unparsed stdout] ${line.slice(0, 300)}`);
        }
      }
    });
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", (code) => {
      logger?.info(`claude exited${tag}: code=${code} duration=${Date.now() - startedAt}ms`);
      resolve({ stdout, stderr, code, events, result, text: result?.result?.trim() || "" });
    });
  });
}

module.exports = {
  ROOT_DIR,
  MODELS_DIR,
  slugify,
  newTargetPath,
  pathForBase,
  extractConventionDoc,
  readValidationDoc,
  gitStatusSnapshot,
  diffUnexpectedChanges,
  runClaude,
};
