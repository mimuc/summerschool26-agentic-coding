// Shared model-loading logic used by both the interactive viewer (main.js)
// and the offscreen screenshot renderer (render/viewer.js), so the two
// never drift apart on what a model descriptor means.

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

export function evalModelsScript(sourceText) {
  let collected = null;
  function defineModels(arr) {
    collected = arr;
  }
  // eslint-disable-next-line no-eval
  eval(sourceText);
  return collected;
}

function applyTransform(obj, desc) {
  const [px, py, pz] = desc.position || [0, 0, 0];
  const [rx, ry, rz] = desc.rotation || [0, 0, 0];
  const [sx, sy, sz] = desc.scale || [1, 1, 1];
  obj.position.set(px, py, pz);
  obj.rotation.set(rx, ry, rz);
  obj.scale.set(sx, sy, sz);
}

function buildGeometry(desc) {
  switch (desc.type) {
    case "box":
      return new THREE.BoxGeometry(desc.width || 1, desc.height || 1, desc.depth || 1);
    case "sphere":
      return new THREE.SphereGeometry(desc.radius || 0.5, 32, 16);
    case "cone":
      return new THREE.ConeGeometry(desc.radius || 0.5, desc.height || 1, 32);
    case "cylinder":
      return new THREE.CylinderGeometry(
        desc.radius || 0.5,
        desc.radius || 0.5,
        desc.height || 1,
        32
      );
    case "torus":
      return new THREE.TorusGeometry(desc.radius || 0.5, desc.tube || 0.2, 16, 48);
    case "plane":
      return new THREE.PlaneGeometry(desc.width || 1, desc.height || 1);
    default:
      return null;
  }
}

// Manages a single model group within `scene`, reloadable via loadText().
export function createModelLoader(scene) {
  let modelGroup = new THREE.Group();
  scene.add(modelGroup);
  const gltfLoader = new GLTFLoader();

  function clear() {
    scene.remove(modelGroup);
    modelGroup.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => m.dispose());
      }
    });
    modelGroup = new THREE.Group();
    scene.add(modelGroup);
  }

  // Resolves once this descriptor's geometry (sync primitives, or async
  // gltf) has actually been added to the scene.
  function addModel(desc) {
    if (desc.type === "gltf") {
      return new Promise((resolve) => {
        gltfLoader.load(
          desc.url,
          (gltf) => {
            applyTransform(gltf.scene, desc);
            modelGroup.add(gltf.scene);
            resolve();
          },
          undefined,
          (err) => {
            console.error(`Failed to load gltf "${desc.url}":`, err);
            resolve();
          }
        );
      });
    }

    const geometry = buildGeometry(desc);
    if (!geometry) {
      console.warn(`Unknown model type "${desc.type}"`, desc);
      return Promise.resolve();
    }
    const material = new THREE.MeshStandardMaterial({ color: desc.color ?? 0xcccccc });
    const mesh = new THREE.Mesh(geometry, material);
    applyTransform(mesh, desc);
    mesh.castShadow = true;
    modelGroup.add(mesh);
    return Promise.resolve();
  }

  // Loads sourceText, replacing whatever was previously loaded. Resolves
  // with the model count once every descriptor (including gltf assets) has
  // finished loading.
  async function loadText(sourceText) {
    clear();
    const models = evalModelsScript(sourceText);
    if (!Array.isArray(models)) {
      throw new Error("did not call defineModels([...]) with an array");
    }
    await Promise.all(models.map(addModel));
    return models.length;
  }

  return {
    loadText,
    get group() {
      return modelGroup;
    },
  };
}
