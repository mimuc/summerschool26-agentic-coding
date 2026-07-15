#!/usr/bin/env node
// Programmatic subset of MODEL_VALIDATION.md, runnable by both the method2
// generator (as its self-check loop) and the server (as a post-hoc check).
// Only checks that can be verified statically/structurally — geometry
// fidelity and rendered polycount still need human/visual review.
//
// Usage: node scripts/validate-model.js <path-to-model.js>
// Exit 0 + prints "PASS" on success, exit 1 + prints "FAIL" + errors otherwise.

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ALLOWED_TYPES = ["box", "sphere", "cone", "cylinder", "torus", "plane", "gltf"];
const MAX_FILE_BYTES = 100_000;
const FORBIDDEN_PATTERN =
  /\b(window|document|fetch|XMLHttpRequest|localStorage|require|globalThis)\b|\bFunction\s*\(|\bimport\s*\(/;

function isFiniteNumber(n) {
  return typeof n === "number" && Number.isFinite(n);
}

function isValidVec3(v, errors, label) {
  if (v === undefined) return;
  if (!Array.isArray(v) || v.length !== 3 || !v.every(isFiniteNumber)) {
    errors.push(`${label}: must be a [x,y,z] array of finite numbers, got ${JSON.stringify(v)}`);
  }
}

function isValidColor(c, errors, label) {
  if (c === undefined) return;
  const isHexInt = typeof c === "number" && Number.isFinite(c) && c >= 0 && c <= 0xffffff;
  const isCssString = typeof c === "string" && c.length > 0;
  if (!isHexInt && !isCssString) {
    errors.push(`${label}: color must be a 0xRRGGBB int or a color string, got ${JSON.stringify(c)}`);
  }
}

function validateDescriptor(desc, i, errors) {
  if (typeof desc !== "object" || desc === null) {
    errors.push(`models[${i}]: must be an object`);
    return;
  }
  if (!ALLOWED_TYPES.includes(desc.type)) {
    errors.push(`models[${i}]: unknown type "${desc.type}" (allowed: ${ALLOWED_TYPES.join(", ")})`);
    return;
  }
  isValidVec3(desc.position, errors, `models[${i}].position`);
  isValidVec3(desc.rotation, errors, `models[${i}].rotation`);
  if (desc.scale !== undefined) {
    isValidVec3(desc.scale, errors, `models[${i}].scale`);
    if (Array.isArray(desc.scale) && desc.scale.some((s) => s === 0)) {
      errors.push(`models[${i}].scale: components must be non-zero`);
    }
  }

  if (desc.type === "gltf") {
    if (typeof desc.url !== "string" || !desc.url.trim()) {
      errors.push(`models[${i}]: gltf entries require a non-empty "url" string`);
    }
    return;
  }

  isValidColor(desc.color, errors, `models[${i}].color`);
  ["radius", "height", "width", "depth", "tube"].forEach((key) => {
    if (desc[key] !== undefined && !isFiniteNumber(desc[key])) {
      errors.push(`models[${i}].${key}: must be a finite number, got ${JSON.stringify(desc[key])}`);
    }
  });
}

function validate(filePath) {
  const errors = [];
  const absPath = path.resolve(filePath);

  if (!fs.existsSync(absPath)) {
    return { pass: false, errors: [`File not found: ${filePath}`] };
  }

  const source = fs.readFileSync(absPath, "utf8");

  if (Buffer.byteLength(source, "utf8") > MAX_FILE_BYTES) {
    errors.push(`File exceeds ${MAX_FILE_BYTES} byte limit`);
  }

  const forbiddenMatch = source.match(FORBIDDEN_PATTERN);
  if (forbiddenMatch) {
    errors.push(`Script uses forbidden API/identifier: "${forbiddenMatch[0]}"`);
  }

  let models = null;
  let defineCalls = 0;
  try {
    const sandbox = {
      defineModels(arr) {
        defineCalls += 1;
        models = arr;
      },
      Math,
    };
    vm.createContext(sandbox);
    new vm.Script(source, { filename: path.basename(absPath) }).runInContext(sandbox, {
      timeout: 1000,
    });
  } catch (err) {
    errors.push(`Script threw during evaluation: ${err.message}`);
    return { pass: false, errors };
  }

  if (defineCalls !== 1) {
    errors.push(`Script must call defineModels(...) exactly once (called ${defineCalls} times)`);
  }
  if (!Array.isArray(models)) {
    errors.push("defineModels(...) must be called with an array");
    return { pass: false, errors };
  }
  if (models.length === 0) {
    errors.push("defineModels([...]) array must not be empty");
  }

  models.forEach((desc, i) => validateDescriptor(desc, i, errors));

  return { pass: errors.length === 0, errors };
}

if (require.main === module) {
  const filePath = process.argv[2];
  if (!filePath) {
    console.error("Usage: node scripts/validate-model.js <path-to-model.js>");
    process.exit(2);
  }
  const result = validate(filePath);
  console.log(result.pass ? "PASS" : "FAIL");
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.pass ? 0 : 1);
}

module.exports = { validate };
