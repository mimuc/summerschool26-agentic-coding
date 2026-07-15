// Offscreen render target used by render/capture.js (puppeteer). Loads one
// model script and frames it from a single fixed angle, then flags
// window.__renderDone (or __renderError) so the driver knows when to
// screenshot / bail out.

import * as THREE from "three";
import { createModelLoader } from "../scene-builder.js";

const params = new URLSearchParams(location.search);
const modelPath = params.get("model");
const angle = params.get("angle") || "iso";
const size = parseInt(params.get("size") || "512", 10);

const CAMERA_DIRECTIONS = {
  front: [0, 0, 1],
  side: [1, 0, 0],
  top: [0, 1, 0.0001],
  iso: [0.75, 0.65, 0.75],
};

async function main() {
  if (!modelPath) throw new Error("missing ?model= query param");

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x222222);

  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);

  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(size, size);
  renderer.setPixelRatio(1);
  document.body.appendChild(renderer.domElement);

  scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.2));
  const dirLight = new THREE.DirectionalLight(0xffffff, 1.5);
  dirLight.position.set(5, 10, 7);
  scene.add(dirLight);
  scene.add(new THREE.GridHelper(20, 20, 0x555555, 0x333333));

  const modelLoader = createModelLoader(scene);
  const res = await fetch(`/${modelPath}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`failed to fetch ${modelPath}: HTTP ${res.status}`);
  const text = await res.text();
  await modelLoader.loadText(text);

  const box = new THREE.Box3().setFromObject(modelLoader.group);
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const center = sphere.isEmpty() ? new THREE.Vector3(0, 0, 0) : sphere.center;
  const radius = sphere.isEmpty() || sphere.radius === 0 ? 1 : sphere.radius;
  const distance = radius * 3;

  const dir = new THREE.Vector3(...(CAMERA_DIRECTIONS[angle] || CAMERA_DIRECTIONS.iso)).normalize();
  camera.position.copy(center).addScaledVector(dir, distance);
  camera.up.set(0, angle === "top" ? 0 : 1, angle === "top" ? -1 : 0);
  camera.lookAt(center);
  camera.updateProjectionMatrix();

  renderer.render(scene, camera);
  window.__renderDone = true;
}

main().catch((err) => {
  console.error(err);
  window.__renderError = err.message;
});
