import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { createModelLoader } from "./scene-builder.js";

const statusEl = document.getElementById("status");
const setStatus = (msg) => (statusEl.textContent = msg);

// ---- scene setup ----
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x111111);

const camera = new THREE.PerspectiveCamera(
  50,
  window.innerWidth / window.innerHeight,
  0.1,
  1000
);
camera.position.set(4, 4, 8);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(window.devicePixelRatio);
document.getElementById("app").appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0.5, 0);
controls.enableDamping = true;

scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.2));
const dirLight = new THREE.DirectionalLight(0xffffff, 1.5);
dirLight.position.set(5, 10, 7);
scene.add(dirLight);

scene.add(new THREE.GridHelper(20, 20, 0x444444, 0x222222));
scene.add(new THREE.AxesHelper(2));

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---- model group management ----
const modelLoader = createModelLoader(scene);

async function loadModelsFromText(sourceText, label) {
  try {
    const count = await modelLoader.loadText(sourceText);
    setStatus(`Loaded ${count} model(s) from ${label}.`);
  } catch (err) {
    setStatus(`Error evaluating ${label}:\n${err.message}`);
    console.error(err);
  }
}

async function loadModelsFromUrl(url) {
  setStatus(`Fetching ${url}...`);
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    await loadModelsFromText(text, url);
  } catch (err) {
    setStatus(`Failed to fetch ${url}:\n${err.message}`);
    console.error(err);
  }
}

const scriptSelect = document.getElementById("scriptSelect");

async function refreshScriptList(selectName) {
  try {
    const res = await fetch("/api/models");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { scripts } = await res.json();
    scriptSelect.innerHTML = "";
    scripts.forEach((name) => {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = name;
      scriptSelect.appendChild(opt);
    });
    if (selectName) scriptSelect.value = selectName;
    return scripts;
  } catch (err) {
    console.error("Failed to list model scripts:", err);
    return [];
  }
}

document.getElementById("reload").addEventListener("click", () => {
  const name = scriptSelect.value || "models.js";
  loadModelsFromUrl(`models/${name}`);
});

scriptSelect.addEventListener("change", () => {
  loadModelsFromUrl(`models/${scriptSelect.value}`);
});

// ---- model requests ----
const requestInput = document.getElementById("requestInput");
const requestStatus = document.getElementById("requestStatus");
const paradigmSelect = document.getElementById("paradigmSelect");
const requestSubmit = document.getElementById("requestSubmit");

async function loadParadigms() {
  try {
    const res = await fetch("/api/paradigms");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { paradigms } = await res.json();
    paradigmSelect.innerHTML = "";
    paradigms.forEach((name) => {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = name;
      paradigmSelect.appendChild(opt);
    });
  } catch (err) {
    console.error("Failed to list paradigms:", err);
  }
}

requestSubmit.addEventListener("click", async () => {
  const prompt = requestInput.value.trim();
  const paradigm = paradigmSelect.value;
  if (!prompt || !paradigm) return;
  requestSubmit.disabled = true;
  requestStatus.textContent = `Generating with ${paradigm}... this can take a minute.`;
  try {
    const res = await fetch(`/api/generate/${paradigm}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    requestStatus.textContent = `Created models/${data.file}`;
    requestInput.value = "";
    await refreshScriptList(data.file);
    await loadModelsFromUrl(`models/${data.file}`);
  } catch (err) {
    requestStatus.textContent = `Generation failed:\n${err.message}`;
    console.error(err);
  } finally {
    requestSubmit.disabled = false;
  }
});

// initial load
(async () => {
  const scripts = await refreshScriptList();
  const initial = scripts.includes("models.js") ? "models.js" : scripts[0];
  if (initial) loadModelsFromUrl(`models/${initial}`);
  else setStatus("No model scripts found in models/.");
  loadParadigms();
})();

// ---- render loop ----
function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}
animate();
