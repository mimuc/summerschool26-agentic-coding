# Model Validation Criteria

Checklist for validating generated model scripts (`models/*.js`) before they're accepted into the viewer. Intended for use by the (future) model-generation pipeline behind `POST /api/model-requests`.

## 1. Code correctness

- [ ] Script parses without syntax errors.
- [ ] Script calls `defineModels([...])` exactly once, with an array argument.
- [ ] No runtime errors when `eval`'d (no undefined refs, no exceptions thrown).
- [ ] No network/global side effects beyond calling `defineModels` (no fetch, no DOM writes, no timers).
- [ ] Every descriptor's `type` is one of the supported types (`box`, `sphere`, `cone`, `cylinder`, `torus`, `plane`, `gltf`), or a documented new type main.js has been updated to handle.
- [ ] Numeric fields (`position`, `rotation`, `scale`, `radius`, `height`, etc.) are finite numbers — no `NaN`/`Infinity`.
- [ ] Colors are valid hex ints (`0xRRGGBB`) or valid CSS color strings.
- [ ] `gltf` entries have a resolvable `url`.

## 2. Geometry integrity

- [ ] No NaN/undefined vertex positions or degenerate (zero-area) faces.
- [ ] Normals present or computable (`computeVertexNormals` doesn't throw).
- [ ] Mesh is manifold enough to render without visible z-fighting or holes from bad winding order.
- [ ] Bounding box is non-zero in all three axes (not flattened to a plane/point by mistake).
- [ ] No overlapping/duplicate geometry stacked at the same transform (common generation artifact).
- [ ] UV coordinates present if a material references a texture.

## 3. Polygon budget

- [ ] Single model stays under a sane triangle ceiling (e.g. **50k tris** for a hero object, **5k tris** for a background/prop object — tune per scene).
- [ ] Total scene triangle count stays under a target frame-budget ceiling (e.g. **500k tris**) so the viewer holds 60fps on mid-range hardware.
- [ ] No unnecessary subdivision — polygon density roughly matches visual detail (flag models that are all polycount with no visible payoff).
- [ ] LOD or simplification applied for complex/organic geometry where a primitive or low-poly proxy would suffice.

## 5. Transform & placement sanity

- [ ] Model's scale/position keep it within the visible scene bounds (not spawning off-screen or absurdly large/small relative to the grid).
- [ ] Scale factors are positive and non-zero (a `0` or negative scale silently vanishes/inverts geometry).
- [ ] Rotation values are in radians, not accidentally in degrees.

## 6. Performance & load cost

- [ ] `gltf` file size is reasonable (e.g. <5MB) to keep load times acceptable.

## 7. Security / sandboxing

Relevant because model scripts are loaded via `eval()`.

- [ ] Script contains no attempts to access `window`, `document`, `fetch`, `XMLHttpRequest`, `localStorage`, or other browser APIs outside the `defineModels` data call.
- [ ] Script contains no dynamic code execution (`eval`, `Function(...)`, `import()`) of its own.
- [ ] `gltf` `url` values point to trusted/expected origins (same-origin or an explicit allowlist), not arbitrary external URLs.
- [ ] Script size is bounded (e.g. <100KB) to reject pathological/malformed generations early.
