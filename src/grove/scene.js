// The grove: 94 rows of areca palm with pepper on the trunks, a track down the middle,
// drawn under whatever light, wind, mist and rain the state describes.

import {
  WebGLRenderer, PerspectiveCamera, Scene, Mesh, ShaderMaterial, BufferGeometry, InstancedBufferGeometry,
  InstancedBufferAttribute, Float32BufferAttribute, DataTexture, Vector3, RepeatWrapping,
  LinearMipmapLinearFilter, LinearFilter, RGBAFormat, UnsignedByteType, DoubleSide, BackSide, PlaneGeometry,
  IcosahedronGeometry, BoxGeometry, CircleGeometry,
} from 'three';
import { DEG, clamp, lerp, smooth, rng, hex } from './util.js';
import { SPACING, ROWS, HALF, PER_ROW, TOTAL, DEPTH, PALM_HEIGHT, eachPalm } from './layout.js';
import { buildPalm } from './palm.js';
import * as G from './shaders.js';

export function makeNoise(size = 256) {
  const R = rng(11);
  const data = new Uint8Array(size * size * 4);
  const layer = (n) => {
    const a = new Float32Array(n * n);
    for (let i = 0; i < a.length; i++) a[i] = R();
    return (x, y) => {
      const fx = x * n, fy = y * n;
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      let tx = fx - x0, ty = fy - y0;
      tx = tx * tx * (3 - 2 * tx);
      ty = ty * ty * (3 - 2 * ty);
      const g = (i, j) => a[(((j % n) + n) % n) * n + (((i % n) + n) % n)];
      return lerp(lerp(g(x0, y0), g(x0 + 1, y0), tx), lerp(g(x0, y0 + 1), g(x0 + 1, y0 + 1), tx), ty);
    };
  };
  const fbm = (base, oct) => {
    const ls = [];
    for (let o = 0; o < oct; o++) ls.push(layer(base << o));
    return (x, y) => {
      let v = 0, w = 0.5, t = 0;
      for (const l of ls) { v += l(x, y) * w; t += w; w *= 0.5; }
      return v / t;
    };
  };
  const ch = [fbm(4, 5), fbm(8, 4), fbm(32, 2), fbm(2, 6)];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    for (let c = 0; c < 4; c++) {
      const v = ch[c](x / size, y / size);
      data[(y * size + x) * 4 + c] = clamp((v - 0.5) * 1.9 + 0.5, 0, 1) * 255;
    }
  }
  const t = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

// Uniforms every material shares. Each material gets the same value holders.
export function sharedUniforms(noise) {
  const v3 = () => ({ value: new Vector3() });
  return {
    uTime: { value: 0 }, uLightDir: v3(), uLightCol: v3(), uSkyAmb: v3(), uGndAmb: v3(), uFogCol: v3(), uFogGlow: v3(),
    uFog: { value: [0.004, 0.045, 5, 0] }, uShade: { value: [0, 0, 0, 0] }, uWet: { value: 0 }, uLush: { value: 0.7 },
    uExposure: { value: 1 }, uNoise: { value: noise }, uWind: { value: [1, 0, 0.1, 0.1] }, uSolo: { value: 0 }, uMark: { value: 0 }, uRigid: { value: 0 },
    uSkyRef: v3(), uZenith: v3(), uHorizon: v3(), uSunDir: v3(), uSunDisc: v3(), uMoonDir: v3(), uMoonGlow: { value: 0 },
    uCloud: { value: 0 }, uStars: { value: 0 }, uDrift: { value: [0, 0] }, uMoonSize: { value: 0.027 }, uIllum: { value: 1 },
    uWaxing: { value: 1 }, uMoonShow: { value: 0 }, uRain: { value: 0 }, uMist: { value: 0 },
  };
}

export function applyParams(U, p, time) {
  U.uTime.value = time;
  U.uLightDir.value.fromArray(p.lightDir).normalize();
  U.uLightCol.value.fromArray(p.lightCol);
  U.uSkyAmb.value.fromArray(p.skyAmb);
  U.uGndAmb.value.fromArray(p.gndAmb);
  U.uFogCol.value.fromArray(p.fogCol);
  U.uFogGlow.value.fromArray(p.fogGlow);
  U.uFog.value = p.fog;
  U.uShade.value = p.shade;
  U.uWet.value = p.wet;
  U.uLush.value = p.lush;
  U.uExposure.value = p.exposure;
  U.uWind.value = p.wind;
  U.uSkyRef.value.fromArray(p.horizon).lerp(new Vector3().fromArray(p.zenith), 0.35);
  U.uZenith.value.fromArray(p.zenith);
  U.uHorizon.value.fromArray(p.horizon);
  U.uSunDir.value.fromArray(p.sunDir).normalize();
  U.uSunDisc.value.fromArray(p.sunDisc);
  U.uMoonDir.value.fromArray(p.moonDir).normalize();
  U.uMoonGlow.value = p.moonShow * p.moonIllum;
  U.uCloud.value = p.cloud;
  U.uStars.value = p.stars;
  U.uDrift.value = [time * 0.0012 * (0.5 + p.wind[2] * 4) * p.wind[0], time * 0.0012 * (0.5 + p.wind[2] * 4) * p.wind[1]];
  U.uIllum.value = p.moonIllum;
  U.uWaxing.value = p.moonWaxing;
  U.uMoonShow.value = p.moonShow;
  U.uRain.value = p.rain;
  U.uMist.value = p.mist;
}

export function material(U, vert, frag, extra = {}) {
  return new ShaderMaterial({
    uniforms: U,
    vertexShader: G.COMMON + vert,
    fragmentShader: G.COMMON + frag,
    ...extra,
  });
}

export function instanced(geo, attrs, count) {
  const g = new InstancedBufferGeometry();
  g.index = geo.index;
  for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]);
  for (const k in attrs) g.setAttribute(k, new InstancedBufferAttribute(new Float32Array(attrs[k]), 4));
  g.instanceCount = count;
  return g;
}

export class Grove {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: !!opts.still });
    this.renderer.setClearColor(0x8fa3a8, 1);
    this.scene = new Scene();
    this.camera = new PerspectiveCamera(46, 1.6, 0.25, 1600);
    this.U = sharedUniforms(makeNoise());
    this.rise = 0;
    this.pointer = [0, 0];
    this.eased = [0, 0];
    this.small = false;
    this.maxDpr = 2;
    this.dpr = 1;
    this.sets = [];
    this.build();
  }

  build() {
    const U = this.U;
    const sc = this.scene;

    const sky = new Mesh(new IcosahedronGeometry(1, 3), material(U, G.SKY_VERT, G.SKY_FRAG, { side: BackSide, depthWrite: false, depthTest: false }));
    sky.renderOrder = -10;
    sky.frustumCulled = false;
    sc.add(sky);

    const ground = new Mesh(new PlaneGeometry(2400, 2400), material(U, G.GROUND_VERT, G.GROUND_FRAG));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, 0, -DEPTH / 2);
    ground.frustumCulled = false;
    sc.add(ground);

    this.palmMat = material(U, G.PALM_VERT, G.PALM_FRAG, { side: DoubleSide });
    this.geos = [0, 1, 2].map((lod) => (lod < 2 ? [0, 1, 2] : [0, 2]).map((v) => buildPalm(lod, v)));

    // Moon: a disc shaded as a sphere, lit to the phase.
    const moon = new Mesh(new PlaneGeometry(2, 2), material(U, G.MOON_VERT, G.MOON_FRAG, { transparent: true, depthWrite: false, side: DoubleSide }));
    moon.frustumCulled = false;
    moon.renderOrder = -5;
    sc.add(moon);

    this.buildProps();

    // Drifting mist between the rows.
    const sheets = [];
    const R = rng(5);
    for (let i = 0; i < 9; i++) sheets.push(-6 - i * 10.5 - R() * 4, 1.5 + R() * 2.5, R(), 0.7 + R() * 0.8);
    const mist = new Mesh(instanced(new PlaneGeometry(2, 2), { iSheet: sheets }, 9), material(U, G.MIST_VERT, G.MIST_FRAG, { transparent: true, depthWrite: false, side: DoubleSide }));
    mist.frustumCulled = false;
    mist.renderOrder = 5;
    sc.add(mist);
    this.mist = mist;

    // Rain.
    const drops = [];
    const n = 2600;
    for (let i = 0; i < n; i++) drops.push(R(), R(), R(), R());
    const streak = new BufferGeometry();
    streak.setAttribute('position', new Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
    const rain = new Mesh(instanced(streak, { iDrop: drops }, n), material(U, G.RAIN_VERT, G.RAIN_FRAG, { transparent: true, depthWrite: false, side: DoubleSide }));
    rain.frustumCulled = false;
    rain.renderOrder = 6;
    sc.add(rain);
    this.rainMesh = rain;
  }

  buildProps() {
    const U = this.U;
    const R = rng(23);
    const lin = (h, k = 1) => hex(h).map((v) => v * k);
    // Ground cover in tufts beside the track and between the near rows.
    const blade = [];
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * 6.28 + R();
      const w = 0.05;
      const lean = 0.25 + R() * 0.3;
      const c = [Math.cos(a), Math.sin(a)];
      blade.push(c[0] * 0.05 - c[1] * w, 0, c[1] * 0.05 + c[0] * w, c[0] * 0.05 + c[1] * w, 0, c[1] * 0.05 - c[0] * w, c[0] * lean, 1, c[1] * lean);
    }
    const tuft = new BufferGeometry();
    tuft.setAttribute('position', new Float32BufferAttribute(blade, 3));
    tuft.computeVertexNormals();
    const tp = [], tc = [];
    const greens = ['#2f5f1e', '#447a26', '#274f1c', '#5a8a30', '#386c22'];
    let nt = 0;
    for (let i = 0; i < 30000 && nt < 11000; i++) {
      const z = 7 - Math.pow(R(), 1.9) * 48;
      const x = (R() - 0.5) * 2 * (5 + (7 - z) * 0.45);
      const ax = Math.abs(x);
      if (ax > 0.42 && ax < 1.5) continue;
      const col = lin(greens[Math.floor(R() * greens.length)], 0.5);
      tp.push(x, 0, z, (ax < 0.42 ? 0.07 : 0.26) + R() * (ax < 0.42 ? 0.1 : 0.3));
      tc.push(col[0], col[1], col[2], R());
      nt++;
    }
    this.tufts = this.addProp(tuft, tp, tc, nt, true);

    // Bamboo and forest on the boundary.
    const blob = new IcosahedronGeometry(1, 1);
    const bp = blob.attributes.position;
    for (let i = 0; i < bp.count; i++) {
      const y = bp.getY(i);
      bp.setXYZ(i, bp.getX(i) * 0.55, y * 0.5 + 0.5, bp.getZ(i) * 0.55);
    }
    // Smooth shading, so the boundary reads as foliage and not as facets.
    const nn = [];
    for (let i = 0; i < bp.count; i++) { const v = new Vector3(bp.getX(i) / 0.55, (bp.getY(i) - 0.5) / 0.5, bp.getZ(i) / 0.55).normalize(); nn.push(v.x, v.y, v.z); }
    blob.setAttribute('normal', new Float32BufferAttribute(nn, 3));
    const fp = [], fc = [];
    let nf = 0;
    const edge = HALF * SPACING + 9;
    // Each tree is a cluster of leaf masses, darker low down, so it reads as a crown from above.
    const lite = (this.renderer.domElement.clientWidth || window.innerWidth) < 700;
    const ring = (x, z) => {
      const s = 6 + R() * 6;
      const col = lin(['#27481f', '#2f5327', '#1f3d1c', '#3c5f29'][Math.floor(R() * 4)], 0.75);
      const cx = x + (R() - 0.5) * 5, cz = z + (R() - 0.5) * 6;
      const n = lite ? 2 : 5;
      for (let k = 0; k < n; k++) {
        const a = R() * 6.283, d = k ? s * (0.2 + R() * 0.24) : 0;
        const h = k ? s * (0.04 + R() * 0.34) : s * 0.36;
        const ps = s * (k ? 0.36 + R() * 0.22 : 0.6);
        const shade = 0.42 + 0.62 * Math.min(1, (h + ps) / s) + (R() - 0.5) * 0.18;
        fp.push(cx + Math.cos(a) * d, h - 0.5, cz + Math.sin(a) * d, ps);
        fc.push(col[0] * shade, col[1] * shade, col[2] * shade, R());
        nf++;
      }
    };
    for (let x = -edge - 12; x <= edge + 12; x += 4.5) { ring(x, -DEPTH - 12); ring(x, -DEPTH - 20); ring(x, 26); }
    for (let z = -DEPTH - 10; z <= 26; z += 4.5) { ring(-edge - 4, z); ring(edge + 4, z); }
    this.addProp(blob, fp, fc, nf, false);

    // Bee boxes on their stands, in the plantation as they are on the farm.
    const box = new BoxGeometry(0.46, 0.36, 0.4).toNonIndexed();
    box.translate(0, 1.08, 0);
    const post = new BoxGeometry(0.05, 0.9, 0.05).toNonIndexed();
    post.translate(0, 0.45, 0);
    const hive = new BufferGeometry();
    for (const k of ['position', 'normal']) {
      hive.setAttribute(k, new Float32BufferAttribute([...box.attributes[k].array, ...post.attributes[k].array], 3));
    }
    const hg = lin('#0f8a3c', 0.9);
    const hp = [], hc = [];
    [[-4.4, -7.8], [-4.5, -20.2], [4.6, -32.5]].forEach(([x, z], i) => { hp.push(x, 0, z, 1); hc.push(hg[0], hg[1], hg[2], 0.14 + i * 1e-4); });
    this.addProp(hive, hp, hc, 3, false, true);

    // Survey marks: one above the crown of each palm in the rows already surveyed.
    this.markMat = new ShaderMaterial({
      uniforms: { uMark: this.U.uMark },
      vertexShader: 'attribute vec4 iPos; void main(){ vec3 w = vec3(iPos.x, iPos.y, iPos.z) + position.xzy * vec3(1.0, 1.0, -1.0) * iPos.w; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); }',
      fragmentShader: 'uniform float uMark; void main(){ gl_FragColor = vec4(1.0, 0.62, 0.16, uMark); }',
      transparent: true, depthWrite: false,
    });
  }

  addProp(geo, pos, col, count, sway, rigid) {
    const g = instanced(geo, { iPos: pos, iCol: col }, count);
    const U = sway ? this.U : { ...this.U, uWind: { value: [1, 0, 0, 0] }, uRigid: { value: rigid ? 1 : 0 } };
    const m = new Mesh(g, material(U, G.PROP_VERT, G.PROP_FRAG, { side: DoubleSide }));
    m.frustumCulled = false;
    this.scene.add(m);
    return m;
  }

  // Which palms are drawn, and at what detail, for this screen. surveyed: number of rows marked.
  populate(surveyed = 0) {
    for (const m of this.sets) { this.scene.remove(m); m.geometry.dispose(); }
    this.sets = [];
    if (this.marks) { this.scene.remove(this.marks); this.marks.geometry.dispose(); }
    if (this.high) { this.scene.remove(this.high); this.high.geometry.dispose(); }
    const allP = [], allV = [];
    const cam = this.restPos();
    const tv = Math.tan((this.camera.fov / 2) * DEG);
    const half = Math.atan(tv * this.camera.aspect) + 14 * DEG;
    const near = this.small ? [9, 24] : [14, 40];
    const lists = this.geos.map((vs) => vs.map(() => ({ front: [[], []], back: [[], []] })));
    const R = rng(77);
    const mp = [];
    eachPalm((row, i, x, z) => {
      const hs = 0.88 + R() * 0.24;
      const yaw = R() * 6.2832;
      const seed = R();
      const ripe = R() < 0.42 ? -1 : R();
      const vineS = 0.5 + R() * 0.8;
      const v = Math.floor(R() * 3);
      const dx = x - cam[0], dz = cam[2] - z;
      const d = Math.hypot(dx, dz);
      const lod = d < near[0] ? 0 : d < near[1] ? 1 : 2;
      const inView = d < 7 || (dz > -1 && Math.abs(Math.atan2(dx, dz)) < half);
      const marked = row <= surveyed ? 1 : 0;
      const l = lists[lod][lod === 2 ? v % 2 : v][inView ? 'front' : 'back'];
      l[0].push(x, z, yaw, hs);
      l[1].push(seed, ripe, vineS, marked);
      allP.push(x, z, yaw, hs);
      allV.push(seed, ripe, vineS, marked);
      if (marked) mp.push(x, PALM_HEIGHT * hs + 2.7, z, 0.8);
    });
    this.drawn = [0, 0, 0];
    lists.forEach((vs, lod) => vs.forEach((l, v) => {
      const nFront = l.front[0].length / 4;
      const n = nFront + l.back[0].length / 4;
      if (!n) return;
      const g = instanced(this.geos[lod][v], { iPos: l.front[0].concat(l.back[0]), iVar: l.front[1].concat(l.back[1]) }, nFront);
      const m = new Mesh(g, this.palmMat);
      m.frustumCulled = false;
      m.userData = { front: nFront, all: n };
      this.scene.add(m);
      this.sets.push(m);
      this.drawn[lod] += nFront;
    }));
    // Seen from high above, every palm is drawn as a light crown.
    this.highGeo = this.highGeo && this.highLite === this.small ? this.highGeo : buildPalm(3, 0, this.small);
    this.highLite = this.small;
    this.high = new Mesh(instanced(this.highGeo, { iPos: allP, iVar: allV }, allP.length / 4), this.palmMat);
    this.high.frustumCulled = false;
    this.high.visible = false;
    this.scene.add(this.high);
    const disc = new CircleGeometry(1, 8);
    this.marks = new Mesh(instanced(disc, { iPos: mp }, mp.length / 4), this.markMat);
    this.marks.frustumCulled = false;
    this.marks.renderOrder = 4;
    this.scene.add(this.marks);
  }

  restPos() { return this.small ? [0.1, 1.62, 4.2] : [0.12, 1.62, 5.6]; }

  resize(w, h, dpr) {
    this.small = w < 700 || w / h < 0.9;
    this.maxDpr = this.small ? 1.5 : 2;
    this.dpr = Math.min(dpr || 1, this.maxDpr);
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.fov = w / h < 0.9 ? 64 : w / h < 1.25 ? 54 : 46;
    this.camera.updateProjectionMatrix();
    this.populate(this.surveyed || 0);
  }

  setSurveyed(rows) { this.surveyed = rows; this.populate(rows); }

  // Camera: at rest it stands on the track looking south. As rise goes to 1 it lifts through the
  // gap in the canopy to look down on every row.
  place(time) {
    const c = this.camera;
    const a = c.aspect;
    const tv = Math.tan((c.fov / 2) * DEG);
    const r = clamp(this.rise, 0, 1);
    const e = r * r * (3 - 2 * r);
    this.eased[0] += (this.pointer[0] - this.eased[0]) * 0.04;
    this.eased[1] += (this.pointer[1] - this.eased[1]) * 0.04;
    const rest = this.restPos();
    const still = 1 - smooth(0, 0.15, r);
    const px = rest[0] + (Math.sin(time * 0.21) * 0.1 + this.eased[0] * 0.5) * still;
    const py = rest[1] + Math.sin(time * 0.33) * 0.02 * still;
    const pitch = (a < 0.9 ? 13 : 9.5) * DEG - this.eased[1] * 0.02 * still;
    const t0 = [px * 0.6 + this.eased[0] * 0.8 * still, py + Math.tan(pitch) * 20, rest[2] - 20];

    const land = a >= 1;
    const span = (ROWS * SPACING) / 2 + 12, deep = DEPTH / 2 + 14;
    const h = land ? Math.max(span / (tv * a), deep / tv) : Math.max(span / tv, deep / (tv * a));
    const mid = [0, 0, -DEPTH / 2];
    const tilt = 0.24;
    const up1 = land ? [0, 0, -1] : [1, 0, 0];
    const p1 = [mid[0] - up1[0] * h * tilt, h, mid[2] - up1[2] * h * tilt];

    // Lift straight up first, then travel.
    const ey = smooth(0, 0.75, r), ex = smooth(0.2, 1, r);
    c.position.set(lerp(px, p1[0], ex), lerp(py, p1[1], ey * ey), lerp(rest[2], p1[2], ex));
    const tg = smooth(0.05, 0.8, r);
    const target = new Vector3(lerp(t0[0], mid[0], tg), lerp(t0[1], mid[1], tg), lerp(t0[2], mid[2], tg));
    const ue = smooth(0.25, 0.9, r);
    c.up.set(lerp(0, up1[0], ue), lerp(1, 0, ue), lerp(0, up1[2], ue)).normalize();
    c.lookAt(target);
    c.updateMatrixWorld();
    const all = r > 0.02;
    const up = c.position.y > 70;
    for (const m of this.sets) { m.geometry.instanceCount = all ? m.userData.all : m.userData.front; m.visible = !up; }
    this.high.visible = up;
    this.tufts.visible = !up;
    this.U.uMark.value = smooth(0.55, 0.95, r) * (this.surveyed ? 1 : 0);
    this.marks.visible = this.U.uMark.value > 0.01;
    this.mist.visible = r < 0.5;
    void e;
  }

  render(params, time) {
    applyParams(this.U, params, time);
    this.rainMesh.visible = params.rain > 0.01;
    this.place(time);
    this.renderer.render(this.scene, this.camera);
  }

  // Screen position (0..1 from the top left) of a point in the grove, or null if behind the camera.
  project(x, y, z) {
    const v = new Vector3(x, y, z).project(this.camera);
    if (v.z > 1 || v.z < -1) return null;
    return [(v.x + 1) / 2, (1 - v.y) / 2];
  }

  info() {
    let tris = 0;
    this.scene.traverse((m) => { if (m.isMesh && m.visible && m.geometry.instanceCount) tris += (m.geometry.attributes.position.count / 3) * m.geometry.instanceCount; });
    return { rows: ROWS, perRow: PER_ROW, palms: TOTAL, spacingFt: 10, drawn: this.drawn, triangles: Math.round(tris), dpr: this.dpr };
  }

  dispose() { this.renderer.dispose(); }
}
