// method2: same starting point as method0, but the prompt hands Claude a goal
// and an automated validator (scripts/validate-model.js) it can run itself
// via Bash. Claude is instructed to write, validate, fix, and re-validate in
// a loop until the validator reports PASS (bounded attempt count), instead
// of stopping after a single draft. We then independently re-run the same
// validator server-side — Claude's own "PASS" claim isn't trusted blindly.

const fs = require("fs");
const path = require("path");
const {
  newTargetPath,
  pathForBase,
  extractConventionDoc,
  readValidationDoc,
  gitStatusSnapshot,
  diffUnexpectedChanges,
  runClaude,
} = require("./shared");
const { validate } = require("../scripts/validate-model");
const { createLogger } = require("./logger");

const TIMEOUT_MS = 6 * 60 * 1000;
const MAX_BUDGET_USD = "2.00";
const MAX_ATTEMPTS = 6;

function buildPrompt(userPrompt, targetRelPath) {
  return `You are generating a new Three.js model script for a model viewer, using a goal-directed validation loop.

Format convention (must follow exactly):
${extractConventionDoc()}

Validation criteria the generated file must satisfy:
${readValidationDoc()}

You also have an automated validator. After writing or editing the file, run it via Bash:
  node scripts/validate-model.js ${targetRelPath}
It prints PASS or FAIL plus a JSON list of concrete structural/type/security errors. It cannot judge visual quality, exact polygon count, or placement — use your own judgement against the full criteria above for those.

Process:
1. Write a first attempt to exactly this path (relative to the current working directory): ${targetRelPath}
2. Run the validator on it.
3. If it reports FAIL, read the reported errors, Edit the file to fix them, then validate again.
4. Repeat until the validator reports PASS and you've also reviewed the file yourself against the criteria the validator can't check.
5. Stop as soon as PASS is achieved. Cap yourself at ${MAX_ATTEMPTS} validation attempts — if still failing after that, leave your best attempt in place and briefly note the remaining issues in your final message.
6. Do not create, edit, or delete any other file.

User request: "${userPrompt}"`;
}

async function generate(userPrompt) {
  const { base, filename, absPath: targetAbsPath, relPath: targetRelPath } =
    newTargetPath(userPrompt);
  const logger = createLogger(`method2-${base}`);
  logger.section(`method2: "${userPrompt}"`);
  logger.info(`target file: ${targetRelPath}`);
  logger.info(`max attempts (Claude's internal validation loop): ${MAX_ATTEMPTS}`);
  logger.info(`log file: ${logger.filePath}`);

  const prompt = buildPrompt(userPrompt, targetRelPath);
  const before = gitStatusSnapshot();

  // Claude's write/validate/fix loop happens inside this single call — every
  // Bash(validate) invocation and Edit it makes streams in and is logged as
  // it happens (see runClaude's stream-json handling).
  const { stdout, stderr, code } = await runClaude(prompt, {
    allowedTools: ["Write", "Edit", "Read", "Bash(node scripts/validate-model.js *)"],
    timeoutMs: TIMEOUT_MS,
    maxBudgetUsd: MAX_BUDGET_USD,
    logger,
    label: "write-validate-fix loop",
  });

  const after = gitStatusSnapshot();
  const unexpectedChanges = diffUnexpectedChanges(before, after, targetRelPath);
  if (unexpectedChanges.length) {
    logger.error(`unexpected git changes: ${unexpectedChanges.join(", ")}`);
  }

  if (!fs.existsSync(targetAbsPath)) {
    logger.error(`expected file was not created: ${targetRelPath}`);
    const err = new Error("Claude CLI did not produce the expected file");
    err.details = { code, stdout: stdout.slice(-2000), stderr: stderr.slice(-2000) };
    throw err;
  }

  // Independent re-check — do not just trust Claude's self-reported PASS.
  logger.section("Independent server-side validation");
  const validation = validate(targetAbsPath);
  logger.info(`pass=${validation.pass} errors=${validation.errors.length}`);
  if (!validation.pass) logger.error(validation.errors.join("\n"));

  const validationFile = pathForBase(base, ".validation.json");
  fs.writeFileSync(
    validationFile.absPath,
    JSON.stringify(
      { file: filename, checkedAt: new Date().toISOString(), ...validation },
      null,
      2
    )
  );
  logger.info(`validation result saved: ${validationFile.relPath}`);
  logger.info(`done: ${filename}`);

  return {
    file: filename,
    validationFile: validationFile.filename,
    logFile: path.basename(logger.filePath),
    unexpectedChanges,
    validation,
    stdout: stdout.slice(-2000),
  };
}

module.exports = { generate };
