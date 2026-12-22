// The land as a table-top model. Each block is one use of the land, its area in proportion to
// its acreage. It is a schematic: the arrangement is not the real one.

import { Mesh, BoxGeometry, IcosahedronGeometry, CircleGeometry, BufferGeometry, Float32BufferAttribute, DoubleSide, Vector3, Raycaster, Vector2, Plane } from 'three';
import { buildPalm } from './palm.js';
import { stage } from './mini.js';
import { material, instanced, applyParams } from './scene.js';
import { toParams, PRESETS } from './state.js';
import { rng, hex } from './util.js';
import * as G from './shaders.js';

// x, z, width, depth in model units: 40 square units to the acre.
export const PLOTS = [
  { id: 'areca', x: 0, z: 0, w: 17.5, d: 16, h: 0.9, top: '#6b3a28' },
  { id: 'forest', x: 17.5, z: 0, w: 12.5, d: 16, h: 0.9, top: '#4a5a38' },
  { id: 'jackfruit', x: 0, z: 16, w: 8.57, d: 4.67, h: 0.9, top: '#75503a' },
  { id: 'mango', x: 8.57, z: 16, w: 8.57, d: 4.67, h: 0.9, top: '#5c6540' },
  { id: 'compost', x: 17.14, z: 16, w: 4.29, d: 4.67, h: 0.9, top: '#5f4636' },
  { id: 'home', x: 21.43, z: 16, w: 4.29, d: 4.67, h: 0.9, top: '#66704a' },
  { id: 'pond', x: 25.72, z: 16, w: 4.28, d: 4.67, h: 0.9, top: '#7d4630' },
];

export function mountLand(root, { still }) {
  const sg = stage(root, { fov: 30, target: [15, 0.5, 10.3], dist: 52, pitch: 36, yaw: -28, still, yawRange: [-80, 80] });
  if (!sg) return null;
  const { scene, U, camera, canvas } = sg;
  const P = toParams({ ...PRESETS.noon, minutes: 9 * 60 + 40, humidity: 30 });
  const R = rng(41);
  const lin = (h, k = 1) => hex(h).map((v) => v * k);
  const GAP = 0.18;
  const blob = new IcosahedronGeometry(1, 1);
  const bp = blob.attributes.position;
  for (let i = 0; i < bp.count; i++) bp.setXYZ(i, bp.getX(i) * 0.6, bp.getY(i) * 0.5 + 0.5, bp.getZ(i) * 0.6);
  blob.computeVertexNormals();
  // A miniature of the grove's own palm crown.
  const src = buildPalm(2, 0);
  const sp0 = src.attributes.position, sa0 = src.attributes.aA;
  const cv = [];
  for (let i = 0; i < sp0.count; i++) {
    const part = sa0.getX(i);
    if (part > 1.5 && part < 3.5) cv.push(sp0.getX(i) * 0.19, (sp0.getY(i) - 9.5) * 0.19 + 1.3, sp0.getZ(i) * 0.19);
  }
  const crown = new BufferGeometry();
  crown.setAttribute('position', new Float32BufferAttribute(cv, 3));
  crown.computeVertexNormals();
  const shadow = new CircleGeometry(1, 12).toNonIndexed();
  shadow.rotateX(-Math.PI / 2);
  const meshes = {};
  const add = (id, geo, pos, col, rigid) => {
    const m = new Mesh(instanced(geo, { iPos: pos, iCol: col }, pos.length / 4), material({ ...U, uRigid: { value: rigid ? 1 : 0 }, uWind: { value: [1, 0, 0.12, 0] } }, G.PROP_VERT, G.PROP_FRAG, { side: DoubleSide }));
    m.frustumCulled = false; scene.add(m);
    (meshes[id] = meshes[id] || []).push({ m, col: col.slice() });
  };
  for (const p of PLOTS) {
    const cx = p.x + p.w / 2, cz = p.z + p.d / 2;
    const base = new BoxGeometry(p.w - GAP, p.h, p.d - GAP).toNonIndexed();
    base.translate(cx, p.h / 2, cz);
    const side = lin('#6a3322');
    const topc = lin(p.top);
    // The top face takes the plot's colour; the sides are cut laterite.
    const cols = [];
    add(p.id, base, [0, 0, 0, 1], [(topc[0] + side[0]) / 2, (topc[1] + side[1]) / 2, (topc[2] + side[2]) / 2, 0], true);
    const cap = new BoxGeometry(p.w - GAP, 0.04, p.d - GAP).toNonIndexed();
    cap.translate(cx, p.h + 0.02, cz);
    add(p.id, cap, [0, 0, 0, 1], [topc[0], topc[1], topc[2], 0], true);
    void cols;
    const pos = [], col = [];
    const shp = [], shc = [];
    const dark = topc.map((v) => v * 0.5);
    const put = (x, y, z, s, c, flat) => { pos.push(x, y, z, s); col.push(c[0], c[1], c[2], R()); shp.push(x + 0.08, p.h + 0.045, z + 0.06, flat || s * 0.62); shc.push(dark[0], dark[1], dark[2], 0); };
    const y = p.h + 0.04;
    if (p.id === 'areca') {
      // Rows of palms either side of a track.
      const stick = new BoxGeometry(0.05, 1.45, 0.05).toNonIndexed(); stick.translate(0, 0.72, 0);
      const cp = [], cc = [];
      const sp = [], scol = []; const tr = lin('#8f9684');
      for (let i = 0; i < 26; i++) for (let k = 0; k < 24; k++) {
        if (i === 12 || i === 13) continue;
        const x = p.x + 0.55 + i * 0.656, z = p.z + 0.5 + k * 0.652;
        sp.push(x, y, z, 1); scol.push(tr[0], tr[1], tr[2], 0);
        const g = lin(['#35582c', '#3f6632', '#4a7038'][Math.floor(R() * 3)]);
        cp.push(x, y, z, 1); cc.push(g[0], g[1], g[2], R());
        shp.push(x + 0.06, p.h + 0.045, z + 0.05, 0.27); shc.push(dark[0], dark[1], dark[2], 0);
      }
      add(p.id, stick, sp, scol, true);
      add(p.id, crown, cp, cc, false);
    } else if (p.id === 'forest') {
      for (let i = 0; i < 150; i++) put(p.x + 0.7 + R() * (p.w - 1.4), y, p.z + 0.7 + R() * (p.d - 1.4), 0.35 + R() * 0.75, lin(['#2c4a28', '#3a5a30', '#4d6a3a', '#243f24', '#5f7440'][Math.floor(R() * 5)]));
    } else if (p.id === 'jackfruit') {
      for (let i = 0; i < 9; i++) for (let k = 0; k < 4; k++) put(p.x + 0.8 + i * 0.88, y, p.z + 0.75 + k * 1.05, 0.2 + R() * 0.06, lin('#47703a'));
    } else if (p.id === 'mango') {
      for (let i = 0; i < 5; i++) for (let k = 0; k < 3; k++) put(p.x + 1.0 + i * 1.65, y, p.z + 0.85 + k * 1.5, 0.62 + R() * 0.12, lin('#32522e'));
    } else if (p.id === 'compost') {
      for (let k = 0; k < 3; k++) put(p.x + 1.0, y - 0.05, p.z + 0.9 + k * 1.3, 0.75, lin('#2e211a'));
      const shed = new BoxGeometry(1.5, 0.9, 2.6).toNonIndexed(); shed.translate(p.x + 3.0, y + 0.45, p.z + 2.3);
      add(p.id, shed, [0, 0, 0, 1], [...lin('#b9b3a4'), 0], true);
    } else if (p.id === 'home') {
      const house = new BoxGeometry(1.9, 1.1, 1.5).toNonIndexed(); house.translate(p.x + 2.1, y + 0.55, p.z + 2.0);
      add(p.id, house, [0, 0, 0, 1], [...lin('#e4dccb'), 0], true);
      const roof = new BoxGeometry(2.2, 0.16, 1.8).toNonIndexed(); roof.translate(p.x + 2.1, y + 1.18, p.z + 2.0);
      add(p.id, roof, [0, 0, 0, 1], [...lin('#7a3b28'), 0], true);
      for (let i = 0; i < 7; i++) put(p.x + 0.5 + R() * 3.2, y, p.z + 0.4 + R() * 0.9 + (i % 2) * 3.0, 0.25 + R() * 0.2, lin(['#47703a', '#c9772f', '#56803f'][i % 3]));
    } else if (p.id === 'pond') {
      // Dug and dry: a pit in the laterite.
      const pit = new BoxGeometry(2.9, 0.05, 1.3).toNonIndexed(); pit.translate(cx, y + 0.01, cz);
      add(p.id, pit, [0, 0, 0, 1], [...lin('#4f2416'), 0], true);
      const floor = new BoxGeometry(2.3, 0.05, 0.8).toNonIndexed(); floor.translate(cx, y + 0.02, cz);
      add(p.id, floor, [0, 0, 0, 1], [...lin('#8a4a30'), 0], true);
    }
    if (pos.length) add(p.id, blob, pos, col, false);
    if (shp.length) add(p.id, shadow, shp, shc, true);
  }

  let selected = null;
  const select = (id, fromCanvas) => {
    selected = id;
    for (const k in meshes) for (const e of meshes[k]) {
      const a = e.m.geometry.attributes.iCol;
      const f = !id || k === id ? 1 : 0.42;
      for (let i = 0; i < a.count; i++) a.setXYZ(i, e.col[i * 4] * f, e.col[i * 4 + 1] * f, e.col[i * 4 + 2] * f);
      a.needsUpdate = true;
    }
    root.dispatchEvent(new CustomEvent('land:select', { detail: { id, fromCanvas }, bubbles: true }));
    if (!sg.st.running) sg.once();
  };
  const ray = new Raycaster();
  const plane = new Plane(new Vector3(0, 1, 0), -0.9);
  let downX = 0;
  canvas.addEventListener('pointerdown', (e) => { downX = e.clientX; });
  canvas.addEventListener('pointerup', (e) => {
    if (Math.abs(e.clientX - downX) > 5) return;
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    const hit = ray.ray.intersectPlane(plane, new Vector3());
    const p = hit && PLOTS.find((q) => hit.x >= q.x && hit.x < q.x + q.w && hit.z >= q.z && hit.z < q.z + q.d);
    if (p) select(p.id, true);
  });
  root.addEventListener('land:pick', (e) => select(e.detail, false));

  sg.st.draw = (time) => {
    applyParams(U, P, time);
    U.uShade.value = [0, 0, 0, 0];
    U.uFog.value = [0.0004, 0.045, 5, 0];
    U.uExposure.value = 0.95;
  };
  sg.go();
  return { select, renderOnce(yaw) { if (yaw != null) sg.st.yaw = sg.st.goal = yaw; sg.once(); sg.once(); return canvas.toDataURL('image/png'); } };
}
