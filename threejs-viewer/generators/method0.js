// method0: hands the request straight to the Claude Code CLI as a one-shot
// agentic task. Claude reads the conventions/validation criteria we feed it
// in the prompt and writes a new models/*.js file itself via its Write tool.
// No self-checking — whatever it writes on the first pass is the result.

const fs = require("fs");
const path = require("path");
const {
  newTargetPath,
  extractConventionDoc,
  readValidationDoc,
  gitStatusSnapshot,
  diffUnexpectedChanges,
  runClaude,
} = require("./shared");
const { createLogger } = require("./logger");

const TIMEOUT_MS = 3 * 60 * 1000;
const MAX_BUDGET_USD = "1.00";

function buildPrompt(userPrompt, targetRelPath) {
  return `You are generating a new Three.js model script for a model viewer.

Format convention (must follow exactly):
${extractConventionDoc()}

Validation criteria the generated file must satisfy:
${readValidationDoc()}

Task:
- Create exactly one new file at this path (relative to the current working directory): ${targetRelPath}
- The file must contain only a call to defineModels([...]) describing a scene for the request below.
- Do not create, edit, or delete any other file.
- Do not print explanations outside the file content.

User request: "${userPrompt}"`;
}

async function generate(userPrompt) {
  const { base, filename, absPath: targetAbsPath, relPath: targetRelPath } =
    newTargetPath(userPrompt);
  const logger = createLogger(`method0-${base}`);
  logger.section(`method0: "${userPrompt}"`);
  logger.info(`target file: ${targetRelPath}`);
  logger.info(`log file: ${logger.filePath}`);

  const prompt = buildPrompt(userPrompt, targetRelPath);
  const before = gitStatusSnapshot();

  const { stdout, stderr, code } = await runClaude(prompt, {
    allowedTools: "Write",
    disallowedTools: "Bash",
    timeoutMs: TIMEOUT_MS,
    maxBudgetUsd: MAX_BUDGET_USD,
    logger,
    label: "create",
  });

  const after = gitStatusSnapshot();
  const unexpectedChanges = diffUnexpectedChanges(before, after, targetRelPath);
  if (unexpectedChanges.length) {
    logger.error(`unexpected git changes outside ${targetRelPath}: ${unexpectedChanges.join(", ")}`);
  }

  if (!fs.existsSync(targetAbsPath)) {
    logger.error(`expected file was not created: ${targetRelPath}`);
    const err = new Error("Claude CLI did not produce the expected file");
    err.details = { code, stdout: stdout.slice(-2000), stderr: stderr.slice(-2000) };
    throw err;
  }

  logger.info(`done: ${filename}`);
  return {
    file: filename,
    logFile: path.basename(logger.filePath),
    unexpectedChanges,
    stdout: stdout.slice(-2000),
  };
}

module.exports = { generate };
