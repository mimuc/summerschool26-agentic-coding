// method3: visual validation loop. Claude writes a first draft, we render it
// headlessly from four angles (front/side/top/iso) via headless Chrome, and
// feed those screenshots back to Claude (using its Read tool's native image
// support) so it can judge — as a human reviewer would — whether the result
// actually matches the request and is good enough. If not, it revises the
// file with that feedback and we render + judge again, bounded by
// MAX_ATTEMPTS. Screenshots from every attempt are kept alongside the model
// for a visual audit trail.

const fs = require("fs");
const path = require("path");
const {
  ROOT_DIR,
  MODELS_DIR,
  newTargetPath,
  extractConventionDoc,
  readValidationDoc,
  gitStatusSnapshot,
  diffUnexpectedChanges,
  runClaude,
} = require("./shared");
const { validate } = require("../scripts/validate-model");
const { captureScreenshots, ANGLES } = require("../render/capture");
const { createLogger } = require("./logger");

const BASE_URL = `http://localhost:${process.env.PORT || 5000}`;
const MAX_ATTEMPTS = 3;
const WRITE_TIMEOUT_MS = 3 * 60 * 1000;
const WRITE_MAX_BUDGET_USD = "1.00";
const JUDGE_TIMEOUT_MS = 2 * 60 * 1000;
const JUDGE_MAX_BUDGET_USD = "1.50";

function buildCreatePrompt(userPrompt, targetRelPath) {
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

function buildRevisePrompt(userPrompt, targetRelPath, feedback) {
  return `You previously wrote a Three.js model script at ${targetRelPath} for this request: "${userPrompt}"

A visual review of screenshots rendered from that file found it not yet good enough:
${feedback}

Format convention (must still be followed exactly):
${extractConventionDoc()}

Task:
- Edit exactly this file to address the feedback: ${targetRelPath}
- Do not create, edit, or delete any other file.
- Do not print explanations outside the file content.`;
}

function buildJudgePrompt(userPrompt, screenshotRelPaths) {
  const list = screenshotRelPaths.map((p) => `- ${p}`).join("\n");
  return `You are visually reviewing a generated 3D model against the request it was supposed to fulfill.

Original request: "${userPrompt}"

Read each of these rendered screenshots (front, side, top, and a 3/4 isometric view of the same model):
${list}

Judge whether the model plausibly matches the request and is good enough to ship — reasonable proportions, recognizable shape/silhouette for what was asked, sensible placement (not floating/clipping/off to one side), no obviously broken or missing geometry.

Respond with ONLY a single JSON object on the last line of your response, no other text after it, in exactly this shape:
{"approved": true or false, "feedback": "specific, actionable notes — what's wrong and what to change, or why it looks good"}`;
}

function extractJson(text) {
  const matches = text.match(/\{[\s\S]*\}/g);
  if (!matches) return null;
  try {
    return JSON.parse(matches[matches.length - 1]);
  } catch {
    return null;
  }
}

async function generate(userPrompt) {
  const { base, filename, absPath: targetAbsPath, relPath: targetRelPath } =
    newTargetPath(userPrompt);
  const logger = createLogger(`method3-${base}`);
  logger.section(`method3: "${userPrompt}"`);
  logger.info(`target file: ${targetRelPath}`);
  logger.info(`max attempts: ${MAX_ATTEMPTS}, angles: ${ANGLES.join(", ")}`);
  logger.info(`log file: ${logger.filePath}`);

  const before = gitStatusSnapshot();

  const attempts = [];
  let approved = false;
  let lastValidation = null;
  let lastStdout = "";

  for (let attemptNum = 1; attemptNum <= MAX_ATTEMPTS; attemptNum++) {
    logger.section(`Attempt ${attemptNum}/${MAX_ATTEMPTS}`);
    const isFirst = attemptNum === 1;
    const prompt = isFirst
      ? buildCreatePrompt(userPrompt, targetRelPath)
      : buildRevisePrompt(userPrompt, targetRelPath, attempts[attempts.length - 1].feedback);

    logger.info(isFirst ? "writing initial draft" : "revising based on prior feedback");
    const writeResult = await runClaude(prompt, {
      allowedTools: isFirst ? "Write" : "Edit",
      disallowedTools: "Bash",
      timeoutMs: WRITE_TIMEOUT_MS,
      maxBudgetUsd: WRITE_MAX_BUDGET_USD,
      logger,
      label: isFirst ? "create" : "revise",
    });
    lastStdout = writeResult.stdout;

    if (!fs.existsSync(targetAbsPath)) {
      logger.error(`expected file was not created: ${targetRelPath}`);
      const err = new Error("Claude CLI did not produce the expected file");
      err.details = {
        code: writeResult.code,
        stdout: writeResult.stdout.slice(-2000),
        stderr: writeResult.stderr.slice(-2000),
      };
      throw err;
    }

    lastValidation = validate(targetAbsPath);
    logger.info(
      `structural validation: pass=${lastValidation.pass} errors=${lastValidation.errors.length}`
    );
    if (!lastValidation.pass) {
      logger.error(lastValidation.errors.join("\n"));
      attempts.push({
        attempt: attemptNum,
        stage: "structural-validation",
        pass: false,
        feedback: `Automated validator reported errors:\n${lastValidation.errors.join("\n")}`,
      });
      continue; // don't waste a render/judge call on a structurally broken file
    }

    const shotsDir = path.join(MODELS_DIR, `${base}.shots`, `attempt${attemptNum}`);
    logger.info(`rendering screenshots to ${path.relative(ROOT_DIR, shotsDir)}`);
    let screenshots;
    try {
      screenshots = await captureScreenshots(targetRelPath, shotsDir, {
        baseUrl: BASE_URL,
        logger,
      });
    } catch (err) {
      logger.error(`screenshot rendering failed: ${err.message}`);
      attempts.push({
        attempt: attemptNum,
        stage: "render",
        pass: false,
        feedback: `Screenshot rendering failed: ${err.message}`,
      });
      continue;
    }
    const screenshotRelPaths = screenshots.map((s) => path.relative(ROOT_DIR, s.path));
    logger.info(`rendered ${screenshots.length} screenshot(s): ${screenshotRelPaths.join(", ")}`);

    logger.info("sending screenshots to Claude for visual judgement");
    const judgeResult = await runClaude(buildJudgePrompt(userPrompt, screenshotRelPaths), {
      allowedTools: ["Read"],
      disallowedTools: ["Write", "Edit", "Bash", "NotebookEdit"],
      timeoutMs: JUDGE_TIMEOUT_MS,
      maxBudgetUsd: JUDGE_MAX_BUDGET_USD,
      logger,
      label: "judge",
    });
    const verdict = extractJson(judgeResult.text);

    if (!verdict || typeof verdict.approved !== "boolean") {
      logger.error(`judge response was not parseable: ${judgeResult.text.slice(0, 500)}`);
      attempts.push({
        attempt: attemptNum,
        stage: "judge",
        pass: false,
        feedback: `Judge response was not parseable, treating as not approved. Raw: ${judgeResult.text.slice(
          0,
          500
        )}`,
        screenshots: screenshotRelPaths,
      });
      continue;
    }

    logger.info(`verdict: approved=${verdict.approved} feedback="${verdict.feedback}"`);
    attempts.push({
      attempt: attemptNum,
      stage: "judge",
      pass: verdict.approved,
      feedback: verdict.feedback,
      screenshots: screenshotRelPaths,
    });

    if (verdict.approved) {
      approved = true;
      break;
    }
  }

  const after = gitStatusSnapshot();
  const unexpectedChanges = diffUnexpectedChanges(before, after, targetRelPath).filter(
    (line) => !line.includes(`${base}.shots/`)
  );
  if (unexpectedChanges.length) {
    logger.error(`unexpected git changes: ${unexpectedChanges.join(", ")}`);
  }

  const reviewFile = path.join(MODELS_DIR, `${base}.review.json`);
  fs.writeFileSync(
    reviewFile,
    JSON.stringify({ file: filename, approved, checkedAt: new Date().toISOString(), attempts }, null, 2)
  );
  logger.info(`review saved: ${path.relative(ROOT_DIR, reviewFile)}`);
  logger.section(`done: ${filename} (approved=${approved}, attempts=${attempts.length})`);

  return {
    file: filename,
    approved,
    attempts,
    reviewFile: path.basename(reviewFile),
    logFile: path.basename(logger.filePath),
    validation: lastValidation,
    unexpectedChanges,
    stdout: lastStdout.slice(-2000),
  };
}

module.exports = { generate, ANGLES };
