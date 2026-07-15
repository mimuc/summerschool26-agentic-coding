const express = require("express");
const fs = require("fs");
const path = require("path");
const { createLogger } = require("./generators/logger");

const requestLog = createLogger("server");

const app = express();
const PORT = process.env.PORT || 5000;
const MODELS_DIR = path.join(__dirname, "models");

app.use(express.json());
app.use(express.static(__dirname));

const api = express.Router();
api.get("/health", (req, res) => res.json({ ok: true }));

api.get("/models", (req, res) => {
  fs.readdir(MODELS_DIR, (err, files) => {
    if (err) return res.status(500).json({ error: err.message });
    const scripts = files.filter((f) => f.endsWith(".js"));
    res.json({ scripts });
  });
});

const generators = {
  'Prompt': require("./generators/method0"),
  'Spec': require("./generators/method1"),
  'Validation': require("./generators/method2"),
  'LLM-as-a-judge': require("./generators/method3"),
};

api.get("/paradigms", (req, res) => {
  res.json({ paradigms: Object.keys(generators) });
});

api.post("/generate/:paradigm", async (req, res) => {
  const { paradigm } = req.params;
  const { prompt } = req.body || {};
  if (!prompt || typeof prompt !== "string") {
    return res.status(400).json({ error: "prompt (string) is required" });
  }
  const generator = generators[paradigm];
  if (!generator) {
    return res.status(404).json({ error: `Unknown paradigm "${paradigm}"` });
  }
  const startedAt = Date.now();
  requestLog.section(`POST /api/generate/${paradigm}`);
  requestLog.info(`prompt: "${prompt}"`);
  try {
    const result = await generator.generate(prompt);
    requestLog.info(
      `[${paradigm}] succeeded in ${Date.now() - startedAt}ms -> ${result.file} (see ${
        result.logFile || "generator log"
      })`
    );
    res.json({ status: "ok", ...result });
  } catch (err) {
    requestLog.error(`[${paradigm}] failed after ${Date.now() - startedAt}ms: ${err.message}`);
    console.error(`[${paradigm}] generation failed:`, err);
    res.status(500).json({ error: err.message, details: err.details });
  }
});

app.use("/api", api);

app.listen(PORT, () => {
  console.log(`Viewer running at http://localhost:${PORT}`);
});
