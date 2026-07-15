// Drives headless Chrome (via puppeteer-core, no bundled browser download)
// to load render/viewer.html for a given model and grab a screenshot from
// each requested angle. Requires the app's own Express server to already be
// running, since the render page fetches the model script over HTTP.

const fs = require("fs");
const path = require("path");
const puppeteer = require("puppeteer-core");

const ANGLES = ["front", "side", "top", "iso"];
const DEFAULT_SIZE = 512;
const RENDER_TIMEOUT_MS = 15000;

const CANDIDATE_CHROME_PATHS = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium-browser",
  "/usr/bin/chromium",
].filter(Boolean);

function findChromeExecutable() {
  const found = CANDIDATE_CHROME_PATHS.find((p) => fs.existsSync(p));
  if (!found) {
    throw new Error(
      "No Chrome/Chromium executable found for screenshot rendering. Set CHROME_PATH env var."
    );
  }
  return found;
}

// modelRelPath: e.g. "models/foo-123.js" (relative to server root)
// outDir: absolute directory to write "<angle>.png" files into
async function captureScreenshots(
  modelRelPath,
  outDir,
  { baseUrl, angles = ANGLES, size = DEFAULT_SIZE, logger } = {}
) {
  fs.mkdirSync(outDir, { recursive: true });

  const browser = await puppeteer.launch({
    executablePath: findChromeExecutable(),
    headless: true,
  });

  const shots = [];
  try {
    for (const angle of angles) {
      const page = await browser.newPage();
      const startedAt = Date.now();
      try {
        await page.setViewport({ width: size, height: size });
        const url = `${baseUrl}/render/viewer.html?model=${encodeURIComponent(
          modelRelPath
        )}&angle=${angle}&size=${size}`;
        await page.goto(url, { waitUntil: "load", timeout: RENDER_TIMEOUT_MS });
        await page.waitForFunction(
          () => window.__renderDone === true || Boolean(window.__renderError),
          { timeout: RENDER_TIMEOUT_MS }
        );
        const renderError = await page.evaluate(() => window.__renderError || null);
        if (renderError) throw new Error(`render failed for angle "${angle}": ${renderError}`);

        const canvas = await page.$("canvas");
        if (!canvas) throw new Error(`no canvas found for angle "${angle}"`);
        const outPath = path.join(outDir, `${angle}.png`);
        await canvas.screenshot({ path: outPath });
        shots.push({ angle, path: outPath });
        logger?.info(`  [render] ${angle} -> ${outPath} (${Date.now() - startedAt}ms)`);
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }

  return shots;
}

module.exports = { captureScreenshots, ANGLES };
