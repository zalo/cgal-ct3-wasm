// CGAL Constrained_triangulation_3 — three.js demo frontend.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import createCT3Module from './dist/ct3.mjs';

// ---------- Sample meshes (polygon soups: points + polygons) ----------
// Each polygon is a CCW-oriented loop of vertex indices. Polygons may have
// more than three vertices; CT3 will conform to them as planar facets.

const SAMPLES = {
  cube: (() => {
    const s = 1.0;
    const points = [
      -s, -s, -s,   s, -s, -s,   s,  s, -s,  -s,  s, -s,
      -s, -s,  s,   s, -s,  s,   s,  s,  s,  -s,  s,  s,
    ];
    const polygons = [
      [0, 3, 2, 1], // -Z
      [4, 5, 6, 7], // +Z
      [0, 1, 5, 4], // -Y
      [2, 3, 7, 6], // +Y
      [1, 2, 6, 5], // +X
      [0, 4, 7, 3], // -X
    ];
    return { points, polygons };
  })(),

  // Two disjoint cubes: a multi-component PLC, valid (no self-intersections).
  cubes: (() => {
    const cube = (cx, cy, cz, s) => {
      const v = [
        [cx-s, cy-s, cz-s], [cx+s, cy-s, cz-s], [cx+s, cy+s, cz-s], [cx-s, cy+s, cz-s],
        [cx-s, cy-s, cz+s], [cx+s, cy-s, cz+s], [cx+s, cy+s, cz+s], [cx-s, cy+s, cz+s],
      ];
      const f = [[0,3,2,1],[4,5,6,7],[0,1,5,4],[2,3,7,6],[1,2,6,5],[0,4,7,3]];
      return { v, f };
    };
    const a = cube(-1.1, 0, 0, 0.6);
    const b = cube( 1.1, 0.3, 0.2, 0.6);
    const points = [];
    a.v.forEach(p => points.push(...p));
    b.v.forEach(p => points.push(...p));
    const off = a.v.length;
    const polygons = [...a.f, ...b.f.map(face => face.map(i => i + off))];
    return { points, polygons };
  })(),

  tetra: (() => {
    const points = [ 0,0,0,  1,0,0,  0,1,0,  0,0,1 ];
    const polygons = [[0,2,1],[0,1,3],[0,3,2],[1,2,3]];
    return { points, polygons };
  })(),

  prism: (() => {
    const h = 1.0;
    const points = [
      0,0,-h,  1,0,-h,  0.5,0.866,-h,
      0,0, h,  1,0, h,  0.5,0.866, h,
    ];
    const polygons = [
      [0,2,1],     // bottom
      [3,4,5],     // top
      [0,1,4,3],   // sides
      [1,2,5,4],
      [2,0,3,5],
    ];
    return { points, polygons };
  })(),

  lshape: (() => {
    // An L-shaped polygon extruded to a prism — exercises non-convex boundary.
    const z0 = -0.5, z1 = 0.5;
    const loop = [
      [0,0],[2,0],[2,1],[1,1],[1,2],[0,2],
    ];
    const points = [];
    loop.forEach(([x,y]) => points.push(x, y, z0));
    loop.forEach(([x,y]) => points.push(x, y, z1));
    const n = loop.length;
    const polygons = [];
    polygons.push(loop.map((_, i) => n - 1 - i));         // bottom (reversed for outward normal)
    polygons.push(loop.map((_, i) => n + i));             // top
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      polygons.push([i, j, n + j, n + i]);                // side quads
    }
    return { points, polygons };
  })(),
};

// ---------- Polygon soup utilities ----------
// WebGL only takes Float32 attribute buffers. The WASM emits Float64Array, and
// `instanceof Float32Array` can be unreliable across realms (popups/iframes),
// so test the constructor name directly and copy when in doubt.
function asFloat32(arr) {
  if (arr && arr.constructor && arr.constructor.name === 'Float32Array') return arr;
  return new Float32Array(arr);
}

// Pack {points: number[], polygons: number[][]} into typed arrays for the WASM call.
function packSoup(soup) {
  const points = new Float64Array(soup.points);
  const totalIdx = soup.polygons.reduce((acc, p) => acc + p.length, 0);
  const indices = new Uint32Array(totalIdx);
  const offsets = new Uint32Array(soup.polygons.length + 1);
  let cursor = 0;
  for (let i = 0; i < soup.polygons.length; i++) {
    offsets[i] = cursor;
    for (let j = 0; j < soup.polygons[i].length; j++) indices[cursor++] = soup.polygons[i][j];
  }
  offsets[soup.polygons.length] = cursor;
  return { points, indices, offsets };
}

// Triangulate an arbitrary planar polygon using a fan from vertex 0 — fine for
// convex/star-shaped polygons; the demo's samples all qualify. Used only for
// drawing the input PLC (the WASM keeps the polygons exact internally).
function fanTriangulate(poly) {
  if (poly.length === 3) return [poly];
  const tris = [];
  for (let i = 1; i + 1 < poly.length; i++) tris.push([poly[0], poly[i], poly[i + 1]]);
  return tris;
}

// ---------- Mesh parsers ----------
function parseOFF(text) {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  let i = 0;
  if (/^OFF/i.test(lines[i])) i++;
  const [nv, nf] = lines[i++].split(/\s+/).map(Number);
  const points = [];
  for (let k = 0; k < nv; k++) {
    const t = lines[i++].split(/\s+/).map(Number);
    points.push(t[0], t[1], t[2]);
  }
  const polygons = [];
  for (let k = 0; k < nf; k++) {
    const t = lines[i++].split(/\s+/).map(Number);
    const n = t[0];
    polygons.push(t.slice(1, 1 + n));
  }
  return { points, polygons };
}

function parseOBJ(text) {
  const points = [];
  const polygons = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('v ')) {
      const t = line.split(/\s+/);
      points.push(parseFloat(t[1]), parseFloat(t[2]), parseFloat(t[3]));
    } else if (line.startsWith('f ')) {
      const t = line.trim().split(/\s+/).slice(1);
      polygons.push(t.map(s => parseInt(s.split('/')[0], 10) - 1));
    }
  }
  return { points, polygons };
}

// ---------- Three.js scene setup ----------
const viewEl = document.getElementById('view');
const overlay = document.getElementById('overlay');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(devicePixelRatio);
viewEl.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0e0f12);
const camera = new THREE.PerspectiveCamera(55, 1, 0.001, 1000);
camera.position.set(3, 2.5, 4);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

scene.add(new THREE.AmbientLight(0xffffff, 0.5));
const dl = new THREE.DirectionalLight(0xffffff, 0.9); dl.position.set(2, 3, 4); scene.add(dl);
const dl2 = new THREE.DirectionalLight(0xffffff, 0.4); dl2.position.set(-3, -1, -2); scene.add(dl2);

const grid = new THREE.GridHelper(10, 20, 0x2a2e36, 0x1c1f25);
grid.position.y = -1.5;
scene.add(grid);

const groupRoot = new THREE.Group();
scene.add(groupRoot);

function clearGroup(g) {
  while (g.children.length) {
    const c = g.children.pop();
    c.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) {
      if (Array.isArray(o.material)) o.material.forEach(m => m.dispose()); else o.material.dispose();
    } });
  }
}

function resize() {
  const w = viewEl.clientWidth, h = viewEl.clientHeight;
  // Skip degenerate sizes — they happen during initial layout and produce
  // an invalid camera aspect (Infinity/NaN) that leaves the canvas in a bad
  // state on the next render.
  if (w <= 0 || h <= 0) return;
  // Pass `true` so three.js sets canvas style.width/height explicitly. Without
  // it, the canvas's intrinsic CSS size falls back to its bitmap width attr,
  // which can blow up the grid column it lives in (replaced-element +
  // ResizeObserver feedback loop).
  renderer.setSize(w, h, true);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(viewEl);
resize();

// Guard the RAF loop so a single bad frame cannot spam the console at 60Hz.
// If `renderer.render` ever throws (e.g. from an unsupported buffer format),
// log once and freeze the loop — the user can still interact with the panel.
let renderHalted = false;
(function loop() {
  requestAnimationFrame(loop);
  if (renderHalted) return;
  try {
    controls.update();
    renderer.render(scene, camera);
  } catch (err) {
    renderHalted = true;
    console.error('Render loop halted:', err);
    setStatus('Render error (halted): ' + (err && err.message ? err.message : err), true);
  }
})();

// ---------- Demo state ----------
const state = {
  module: null,
  soup: null,             // { points, polygons } currently loaded
  bbox: null,             // THREE.Box3 of input
  result: null,           // last triangulation output
  meshes: { input: null, constrained: null, tets: null, wire: null },
};

const ui = {
  status: document.getElementById('status'),
  runBtn: document.getElementById('runBtn'),
  loadSample: document.getElementById('loadSampleBtn'),
  sampleSelect: document.getElementById('sampleSelect'),
  fileInput: document.getElementById('fileInput'),
  showInput: document.getElementById('showInput'),
  showConstrained: document.getElementById('showConstrained'),
  showTets: document.getElementById('showTets'),
  showWire: document.getElementById('showWire'),
  shrink: document.getElementById('shrink'),
  shrinkVal: document.getElementById('shrinkVal'),
  sectionX: document.getElementById('sectionX'),
  stats: document.getElementById('stats'),
};

function setStatus(msg, isError = false) {
  ui.status.textContent = msg;
  ui.status.classList.toggle('error', isError);
}

function frameCamera(box) {
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const radius = Math.max(size.x, size.y, size.z) * 0.5 || 1;
  controls.target.copy(center);
  const dir = new THREE.Vector3(1, 0.7, 1.2).normalize();
  camera.position.copy(center).addScaledVector(dir, radius * 3.5);
  camera.near = radius * 0.01;
  camera.far = radius * 100;
  camera.updateProjectionMatrix();
  grid.position.y = box.min.y - radius * 0.3;
}

// ---------- Mesh builders ----------
function buildInputMeshes(soup) {
  const group = new THREE.Group();

  const triPts = [];
  for (const poly of soup.polygons) {
    for (const tri of fanTriangulate(poly)) {
      for (const idx of tri) {
        triPts.push(soup.points[3*idx], soup.points[3*idx+1], soup.points[3*idx+2]);
      }
    }
  }
  const triGeom = new THREE.BufferGeometry();
  triGeom.setAttribute('position', new THREE.Float32BufferAttribute(triPts, 3));
  triGeom.computeVertexNormals();
  const triMat = new THREE.MeshStandardMaterial({
    color: 0x4cc2ff, transparent: true, opacity: 0.18,
    metalness: 0.0, roughness: 0.9, side: THREE.DoubleSide, depthWrite: false,
  });
  group.add(new THREE.Mesh(triGeom, triMat));

  // Polygon edges (loop boundaries).
  const linePts = [];
  for (const poly of soup.polygons) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i+1) % poly.length];
      linePts.push(soup.points[3*a], soup.points[3*a+1], soup.points[3*a+2],
                   soup.points[3*b], soup.points[3*b+1], soup.points[3*b+2]);
    }
  }
  const lineGeom = new THREE.BufferGeometry();
  lineGeom.setAttribute('position', new THREE.Float32BufferAttribute(linePts, 3));
  group.add(new THREE.LineSegments(lineGeom, new THREE.LineBasicMaterial({ color: 0x4cc2ff })));

  return group;
}

function buildConstrainedMesh(result) {
  const group = new THREE.Group();
  const verts = result.vertices;
  const faces = result.constrainedFacets;
  const ids = result.facetConstraintIds;
  if (!faces.length) return group;

  // Color each constrained facet by its parent polygon id.
  const positions = new Float32Array(faces.length * 3);
  const colors = new Float32Array(faces.length * 3);
  const palette = [];
  const numIds = Math.max(...ids) + 1;
  for (let i = 0; i < Math.max(numIds, 1); i++) {
    const c = new THREE.Color().setHSL((i * 0.61803398875) % 1.0, 0.6, 0.6);
    palette.push([c.r, c.g, c.b]);
  }
  for (let f = 0; f < faces.length / 3; f++) {
    const id = ids[f];
    const c = palette[((id % palette.length) + palette.length) % palette.length] || [1, 0.5, 0.2];
    for (let k = 0; k < 3; k++) {
      const vi = faces[3*f + k];
      positions[9*f + 3*k    ] = verts[3*vi    ];
      positions[9*f + 3*k + 1] = verts[3*vi + 1];
      positions[9*f + 3*k + 2] = verts[3*vi + 2];
      colors[9*f + 3*k    ] = c[0];
      colors[9*f + 3*k + 1] = c[1];
      colors[9*f + 3*k + 2] = c[2];
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 0.75,
    metalness: 0.0, roughness: 0.7,
  });
  group.add(new THREE.Mesh(geom, mat));

  // Wire on top.
  const lineIdx = [];
  for (let f = 0; f < faces.length / 3; f++) {
    const a = 3*f, b = 3*f+1, c = 3*f+2;
    lineIdx.push(a,b, b,c, c,a);
  }
  const wireGeom = new THREE.BufferGeometry();
  wireGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  wireGeom.setIndex(lineIdx);
  group.add(new THREE.LineSegments(wireGeom, new THREE.LineBasicMaterial({ color: 0xff8a4c, transparent: true, opacity: 0.7 })));

  return group;
}

// Builds a "shrunk" rendering of every finite tetrahedron, optionally clipped
// by an x-section plane: each tet is rendered as four triangles, with vertices
// pulled toward the cell centroid. Lets users see interior connectivity.
function buildTetMesh(result, shrink, sectionX) {
  const group = new THREE.Group();
  const verts = result.vertices;
  const tets = result.tetrahedra;
  const numTets = tets.length / 4;
  const positions = [];
  const colors = [];
  const c = new THREE.Color();
  for (let t = 0; t < numTets; t++) {
    const i0 = tets[4*t], i1 = tets[4*t+1], i2 = tets[4*t+2], i3 = tets[4*t+3];
    const ps = [
      [verts[3*i0], verts[3*i0+1], verts[3*i0+2]],
      [verts[3*i1], verts[3*i1+1], verts[3*i1+2]],
      [verts[3*i2], verts[3*i2+1], verts[3*i2+2]],
      [verts[3*i3], verts[3*i3+1], verts[3*i3+2]],
    ];
    const cx = (ps[0][0]+ps[1][0]+ps[2][0]+ps[3][0])/4;
    const cy = (ps[0][1]+ps[1][1]+ps[2][1]+ps[3][1])/4;
    const cz = (ps[0][2]+ps[1][2]+ps[2][2]+ps[3][2])/4;
    if (cx > sectionX) continue;
    const sp = ps.map(p => [
      p[0] + (cx - p[0]) * shrink,
      p[1] + (cy - p[1]) * shrink,
      p[2] + (cz - p[2]) * shrink,
    ]);
    // Four triangular faces (vertex-opposite indices: 1,2,3 / 0,3,2 / 0,1,3 / 0,2,1)
    const faces = [[1,2,3],[0,3,2],[0,1,3],[0,2,1]];
    c.setHSL((t * 0.137) % 1.0, 0.45, 0.55);
    for (const fa of faces) {
      for (const idx of fa) positions.push(sp[idx][0], sp[idx][1], sp[idx][2]);
      for (let k = 0; k < 3; k++) colors.push(c.r, c.g, c.b);
    }
  }
  if (positions.length === 0) return group;
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geom.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 0.8,
    metalness: 0.0, roughness: 0.6,
  });
  group.add(new THREE.Mesh(geom, mat));
  return group;
}

function buildWireframe(result) {
  // The WASM emits Float64Array; WebGL has no double-precision, so convert.
  const verts = asFloat32(result.vertices);
  const tets = result.tetrahedra;
  const indices = [];
  // Six edges per tet (with duplicates across shared edges; cheap to draw).
  const edges = [[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]];
  for (let t = 0; t < tets.length / 4; t++) {
    for (const [a, b] of edges) indices.push(tets[4*t + a], tets[4*t + b]);
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geom.setIndex(indices);
  return new THREE.LineSegments(geom, new THREE.LineBasicMaterial({ color: 0x7ad07a, transparent: true, opacity: 0.25 }));
}

// ---------- Pipeline ----------
function loadSoup(soup) {
  state.soup = soup;
  state.result = null;

  clearGroup(groupRoot);
  state.meshes = { input: null, constrained: null, tets: null, wire: null };

  state.meshes.input = buildInputMeshes(soup);
  groupRoot.add(state.meshes.input);

  const box = new THREE.Box3().setFromBufferAttribute(
    state.meshes.input.children[0].geometry.attributes.position
  );
  state.bbox = box;
  frameCamera(box);

  // Section slider range follows bbox X.
  ui.sectionX.min = box.min.x.toFixed(4);
  ui.sectionX.max = box.max.x.toFixed(4);
  ui.sectionX.step = ((box.max.x - box.min.x) / 200).toFixed(6);
  ui.sectionX.value = ui.sectionX.max;

  applyVisibility();
  updateStats();
  setStatus(`Loaded ${soup.polygons.length} polygons / ${soup.points.length / 3} vertices.`);
  ui.runBtn.disabled = false;
}

function runTriangulation() {
  if (!state.module || !state.soup) return;
  setStatus('Triangulating…');
  ui.runBtn.disabled = true;
  // Defer to next frame so the status repaints before the (synchronous) WASM call.
  requestAnimationFrame(() => {
    try {
      const t0 = performance.now();
      const { points, indices, offsets } = packSoup(state.soup);
      const result = state.module.triangulate(points, indices, offsets);
      const dt = performance.now() - t0;

      // Embind returns a JS object with typed-array fields (already host-side after .slice()).
      state.result = {
        vertices: result.vertices,
        tetrahedra: result.tetrahedra,
        constrainedFacets: result.constrainedFacets,
        facetConstraintIds: result.facetConstraintIds,
        numVertices: result.numVertices,
        numTetrahedra: result.numTetrahedra,
        numConstrainedFacets: result.numConstrainedFacets,
        numInputPolygons: result.numInputPolygons,
        timeMs: dt,
      };

      rebuildResultMeshes();
      updateStats();
      setStatus(`Done in ${dt.toFixed(1)} ms.`);
    } catch (err) {
      console.error(err);
      // Embind throws raw pointers for C++ exceptions; resolve via getExceptionMessage when available.
      let msg = String(err && err.message ? err.message : err);
      try {
        if (typeof err === 'number' && state.module && state.module.getExceptionMessage) {
          msg = state.module.getExceptionMessage(err).join(': ');
        }
      } catch (_) {}
      setStatus('Error: ' + msg, true);
    } finally {
      ui.runBtn.disabled = false;
    }
  });
}

function rebuildResultMeshes() {
  for (const k of ['constrained', 'tets', 'wire']) {
    if (state.meshes[k]) {
      groupRoot.remove(state.meshes[k]);
      state.meshes[k].traverse(o => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose());
      });
      state.meshes[k] = null;
    }
  }
  if (!state.result) return;

  state.meshes.constrained = buildConstrainedMesh(state.result);
  groupRoot.add(state.meshes.constrained);

  const shrink = parseFloat(ui.shrink.value);
  const sectionX = parseFloat(ui.sectionX.value);
  state.meshes.tets = buildTetMesh(state.result, shrink, sectionX);
  groupRoot.add(state.meshes.tets);

  state.meshes.wire = buildWireframe(state.result);
  groupRoot.add(state.meshes.wire);

  applyVisibility();
}

function applyVisibility() {
  if (state.meshes.input) state.meshes.input.visible = ui.showInput.checked;
  if (state.meshes.constrained) state.meshes.constrained.visible = ui.showConstrained.checked;
  if (state.meshes.tets) state.meshes.tets.visible = ui.showTets.checked;
  if (state.meshes.wire) state.meshes.wire.visible = ui.showWire.checked && ui.showTets.checked;
}

function updateStats() {
  const lines = [];
  if (state.soup) {
    lines.push(`<b>Input</b> · ${state.soup.points.length/3} vertices, ${state.soup.polygons.length} polygons`);
  }
  if (state.result) {
    const r = state.result;
    lines.push(`<b>CT3</b> · ${r.numVertices} vertices`);
    lines.push(`     · ${r.numTetrahedra} finite tets`);
    lines.push(`     · ${r.numConstrainedFacets} constrained facets`);
    lines.push(`<b>Time</b> · ${r.timeMs.toFixed(1)} ms`);
  }
  ui.stats.innerHTML = lines.join('<br>') || 'No triangulation computed yet.';
}

// ---------- Wire UI ----------
// "obj:NAME" entries fetch ./samples/NAME.obj at click time. Built-ins are
// drawn from the SAMPLES table directly.
async function loadSelectedSample() {
  const value = ui.sampleSelect.value;
  if (value.startsWith('obj:')) {
    const name = value.slice(4);
    setStatus(`Fetching samples/${name}.obj…`);
    try {
      const res = await fetch(`./samples/${name}.obj`);
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      const text = await res.text();
      loadSoup(parseOBJ(text));
    } catch (err) {
      console.error(err);
      setStatus(`Failed to fetch samples/${name}.obj: ${err.message}`, true);
    }
  } else {
    loadSoup(SAMPLES[value]);
  }
}
ui.loadSample.addEventListener('click', () => { loadSelectedSample(); });
ui.runBtn.addEventListener('click', runTriangulation);
ui.fileInput.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const text = await file.text();
  const soup = file.name.toLowerCase().endsWith('.obj') ? parseOBJ(text) : parseOFF(text);
  loadSoup(soup);
});
for (const id of ['showInput', 'showConstrained', 'showTets', 'showWire']) {
  document.getElementById(id).addEventListener('change', applyVisibility);
}
ui.shrink.addEventListener('input', () => {
  ui.shrinkVal.textContent = parseFloat(ui.shrink.value).toFixed(2);
  if (state.result) {
    const sectionX = parseFloat(ui.sectionX.value);
    if (state.meshes.tets) {
      groupRoot.remove(state.meshes.tets);
      state.meshes.tets.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    }
    state.meshes.tets = buildTetMesh(state.result, parseFloat(ui.shrink.value), sectionX);
    groupRoot.add(state.meshes.tets);
    applyVisibility();
  }
});
ui.sectionX.addEventListener('input', () => {
  if (state.result) {
    if (state.meshes.tets) {
      groupRoot.remove(state.meshes.tets);
      state.meshes.tets.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    }
    state.meshes.tets = buildTetMesh(state.result, parseFloat(ui.shrink.value), parseFloat(ui.sectionX.value));
    groupRoot.add(state.meshes.tets);
    applyVisibility();
  }
});

// ---------- Module init ----------
(async function init() {
  try {
    state.module = await createCT3Module();
    setStatus('WASM ready.');
    ui.runBtn.disabled = !state.soup;
    overlay.classList.add('hidden');
    loadSoup(SAMPLES.cube);
    runTriangulation();
  } catch (err) {
    console.error(err);
    setStatus('Failed to load WASM: ' + err.message, true);
  }
})();
