// method1: two-stage generation. Stage A asks Claude to expand the user's
// short request into a detailed written specification (pure text, no tool
// access — it can't touch the filesystem). Stage B feeds that spec back in
// as the grounding for the actual models/*.js write, the same way method0
// works off the raw prompt. The spec is saved alongside the model file
// (same base name, .spec.md extension) so the two stay paired for reference.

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
const { createLogger } = require("./logger");

const SPEC_TIMEOUT_MS = 90 * 1000;
const SPEC_MAX_BUDGET_USD = "0.50";
const MODEL_TIMEOUT_MS = 3 * 60 * 1000;
const MODEL_MAX_BUDGET_USD = "1.00";

function buildSpecPrompt(userPrompt) {
  return `You are a 3D asset designer. Expand the following short model request into a detailed written specification a developer could implement without further clarification.

Cover: overall shape/silhouette, the distinct parts/sub-shapes it breaks down into (each with approximate relative size, position, and rotation), proportions, colors/materials per part, and any notable geometric detail. Keep it grounded in primitives that map onto: box, sphere, cone, cylinder, torus, plane (composed together), since that's what the implementation stage has available.

Respond with only the specification text (plain prose and/or a short list), no code, no file operations, no preamble.

Model request: "${userPrompt}"`;
}

function buildModelPrompt(userPrompt, spec, targetRelPath) {
  return `You are generating a new Three.js model script for a model viewer, based on a pre-written specification.

Format convention (must follow exactly):
${extractConventionDoc()}

Validation criteria the generated file must satisfy:
${readValidationDoc()}

Specification to implement (already written and approved — follow it closely rather than reinterpreting the original request):
---
${spec}
---

Original request (for context only): "${userPrompt}"

Task:
- Create exactly one new file at this path (relative to the current working directory): ${targetRelPath}
- The file must contain only a call to defineModels([...]) implementing the specification above.
- Do not create, edit, or delete any other file.
- Do not print explanations outside the file content.`;
}

async function generate(userPrompt) {
  const { base, filename, absPath: targetAbsPath, relPath: targetRelPath } =
    newTargetPath(userPrompt);
  const spec = pathForBase(base, ".spec.md");

  const logger = createLogger(`method1-${base}`);
  logger.section(`method1: "${userPrompt}"`);
  logger.info(`target file: ${targetRelPath}`);
  logger.info(`spec file: ${spec.relPath}`);
  logger.info(`log file: ${logger.filePath}`);

  const before = gitStatusSnapshot();

  // Stage A: write the spec — no filesystem tools, text response only.
  logger.section("Stage A: specification");
  const specResult = await runClaude(buildSpecPrompt(userPrompt), {
    allowedTools: ["Read"],
    disallowedTools: ["Write", "Edit", "Bash", "NotebookEdit"],
    timeoutMs: SPEC_TIMEOUT_MS,
    maxBudgetUsd: SPEC_MAX_BUDGET_USD,
    logger,
    label: "spec",
  });
  const specText = specResult.text;
  if (!specText) {
    logger.error("Claude did not return a specification");
    const err = new Error("Claude CLI did not return a specification");
    err.details = {
      code: specResult.code,
      stdout: specResult.stdout.slice(-2000),
      stderr: specResult.stderr.slice(-2000),
    };
    throw err;
  }
  logger.info(`spec length: ${specText.length} chars`);

  const specFileContents = `# Model Specification

Request: "${userPrompt}"
Generated: ${new Date().toISOString()}
Model file: ${filename}

---

${specText}
`;
  fs.writeFileSync(spec.absPath, specFileContents);
  logger.info(`spec saved: ${spec.relPath}`);

  // Stage B: implement the model from the spec.
  logger.section("Stage B: model implementation");
  const modelResult = await runClaude(buildModelPrompt(userPrompt, specText, targetRelPath), {
    allowedTools: "Write",
    disallowedTools: "Bash",
    timeoutMs: MODEL_TIMEOUT_MS,
    maxBudgetUsd: MODEL_MAX_BUDGET_USD,
    logger,
    label: "implement",
  });

  const after = gitStatusSnapshot();
  const unexpectedChanges = diffUnexpectedChanges(before, after, [targetRelPath, spec.relPath]);
  if (unexpectedChanges.length) {
    logger.error(`unexpected git changes: ${unexpectedChanges.join(", ")}`);
  }

  if (!fs.existsSync(targetAbsPath)) {
    logger.error(`expected model file was not created: ${targetRelPath}`);
    const err = new Error("Claude CLI did not produce the expected model file");
    err.details = {
      code: modelResult.code,
      stdout: modelResult.stdout.slice(-2000),
      stderr: modelResult.stderr.slice(-2000),
    };
    throw err;
  }

  logger.info(`done: ${filename}`);
  return {
    file: filename,
    specFile: spec.filename,
    logFile: path.basename(logger.filePath),
    unexpectedChanges,
    stdout: modelResult.stdout.slice(-2000),
  };
}

module.exports = { generate };
