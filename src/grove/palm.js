// Areca palm geometry, built once on the CPU at three levels of detail.
// Parts: 0 trunk, 1 crownshaft, 2 frond rib, 3 leaflet, 4 nut, 5 pepper leaf, 6 dry frond.

import { BufferGeometry, Float32BufferAttribute } from 'three';
import { DEG, rng, lerp, smooth, add, sub, mul, mad, cross, norm } from './util.js';
import { PALM_HEIGHT as H } from './layout.js';

const Y = [0, 1, 0];
export const SHAFT = 1.05; // crownshaft length, metres

class Builder {
  constructor() {
    this.p = [];
    this.n = [];
    this.uv = [];
    this.a = [];
    this.b = [];
  }
  vert(p, n, a, b, uv) {
    this.p.push(p[0], p[1], p[2]);
    this.n.push(n[0], n[1], n[2]);
    this.a.push(a[0], a[1], a[2], a[3]);
    this.b.push(b[0], b[1]);
    this.uv.push(uv ? uv[0] : 0, uv ? uv[1] : 0);
  }
  // Flat triangle: one normal for all three corners.
  flat(v0, v1, v2, a0, a1, a2, b) {
    let n = norm(cross(sub(v1, v0), sub(v2, v0)));
    if (n[1] < 0) {
      n = mul(n, -1);
      this.vert(v0, n, a0, b);
      this.vert(v2, n, a2, b);
      this.vert(v1, n, a1, b);
      return;
    }
    this.vert(v0, n, a0, b);
    this.vert(v1, n, a1, b);
    this.vert(v2, n, a2, b);
  }
  // Tube around the y axis through rings of [y, radius, aHeight, uvV]; smooth normals.
  tube(rings, sides, part, b) {
    for (let j = 0; j < rings.length - 1; j++) {
      const r0 = rings[j];
      const r1 = rings[j + 1];
      for (let k = 0; k < sides; k++) {
        const t0 = (k / sides) * Math.PI * 2;
        const t1 = ((k + 1) / sides) * Math.PI * 2;
        const c0 = [Math.cos(t0), 0, Math.sin(t0)];
        const c1 = [Math.cos(t1), 0, Math.sin(t1)];
        const q = (r, c) => [c[0] * r[1], r[0], c[2] * r[1]];
        const A = (r) => [part, r[2], 0, 0];
        const u0 = k / sides;
        const u1 = (k + 1) / sides;
        this.vert(q(r0, c0), c0, A(r0), b, [u0, r0[3]]);
        this.vert(q(r1, c0), c0, A(r1), b, [u0, r1[3]]);
        this.vert(q(r1, c1), c1, A(r1), b, [u1, r1[3]]);
        this.vert(q(r0, c0), c0, A(r0), b, [u0, r0[3]]);
        this.vert(q(r1, c1), c1, A(r1), b, [u1, r1[3]]);
        this.vert(q(r0, c1), c1, A(r0), b, [u1, r0[3]]);
      }
    }
  }
  geometry() {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aA', new Float32BufferAttribute(this.a, 4));
    g.setAttribute('aB', new Float32BufferAttribute(this.b, 2));
    return g;
  }
}

function trunk(B, lod) {
  const sides = [7, 5, 3, 3][lod];
  const segs = [10, 6, 3, 1][lod];
  const rings = [];
  for (let j = 0; j <= segs; j++) {
    const f = j / segs;
    const y = f * H;
    const r = 0.118 - 0.03 * f + 0.035 * Math.exp(-y * 3.5);
    rings.push([y, r, f, y]);
  }
  B.tube(rings, sides, 0, [0, 0]);
}

function crownshaft(B, lod) {
  const sides = [7, 5, 3][lod];
  const prof = lod === 2 ? [[0, 0.1], [0.3, 0.125], [1, 0.07]] : [[0, 0.088], [0.1, 0.128], [0.32, 0.124], [0.7, 0.098], [1, 0.07]];
  const rings = prof.map(([t, r]) => [H - 0.02 + t * SHAFT, r, 1, t]);
  B.tube(rings, sides, 1, [0, 0]);
}

// One feather frond. age 0 is the newest, upright leaf; 1 the oldest, arched right over.
function frond(B, lod, R, az, age, part, lite) {
  const dry = part === 6;
  const radial = [Math.cos(az), 0, Math.sin(az)];
  const side = [-Math.sin(az), 0, Math.cos(az)];
  const theta0 = dry ? -30 * DEG : lerp(80, 26, Math.pow(age, 0.9)) * DEG;
  const bend = dry ? 55 * DEG : lerp(36, 108, age) * DEG;
  const L = (dry ? 1.7 : lerp(1.5, 2.1, smooth(0, 0.4, age))) * (0.92 + 0.16 * R());
  const phase = R();
  const tint = dry ? R() : Math.min(1, age + (R() - 0.5) * 0.12);
  const segs = [8, 5, 3, lite ? 1 : 2][lod];
  const base = [radial[0] * 0.05, dry ? H + 0.08 : H + SHAFT - 0.05, radial[2] * 0.05];
  const pts = [];
  let P = base;
  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const th = theta0 - bend * Math.pow(u, 1.3);
    const t = add(mul(radial, Math.cos(th)), mul(Y, Math.sin(th)));
    const up = add(mul(radial, -Math.sin(th)), mul(Y, Math.cos(th)));
    pts.push({ u, P, t, up });
    P = mad(P, t, L / segs);
  }
  const at = (u) => {
    const f = Math.min(segs - 1e-4, u * segs);
    const i = Math.floor(f);
    const k = f - i;
    const a = pts[i];
    const b = pts[i + 1];
    return { P: add(mul(a.P, 1 - k), mul(b.P, k)), t: norm(add(mul(a.t, 1 - k), mul(b.t, k))), up: norm(add(mul(a.up, 1 - k), mul(b.up, k))) };
  };
  const bb = [phase, tint];
  const leafLen = (u) => 0.7 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.08 + 0.9 * u)), 0.55);

  if (lod >= 2) {
    // Far palms: one drooping strip each side of the rib.
    for (const s of [-1, 1]) {
      for (let i = 0; i < segs; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const out = (q) => {
          const l = leafLen(Math.max(0.2, q.u)) * 0.95;
          const d = norm(add(mul(side, s * 0.75), mul(q.t, 0.35)));
          return add(mad(q.P, d, l * 0.6), [0, -l * 0.62, 0]);
        };
        const A = (q, w) => [part, 1, q.u, w];
        B.flat(a.P, b.P, out(b), A(a, 0), A(b, 0), A(b, 1), bb);
        B.flat(a.P, out(b), out(a), A(a, 0), A(b, 1), A(a, 1), bb);
      }
    }
    return;
  }

  // Rib.
  const rr = (u) => lerp(0.024, 0.006, u);
  for (let i = 0; i < segs; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const A = (q) => [dry ? 6 : 2, 1, q.u, 0];
    if (lod === 0) {
      for (let k = 0; k < 3; k++) {
        const ang = (k / 3) * Math.PI * 2;
        const ang2 = ((k + 1) / 3) * Math.PI * 2;
        const o = (q, an) => add(q.P, add(mul(side, Math.cos(an) * rr(q.u)), mul(q.up, Math.sin(an) * rr(q.u))));
        B.flat(o(a, ang), o(b, ang), o(b, ang2), A(a), A(b), A(b), bb);
        B.flat(o(a, ang), o(b, ang2), o(a, ang2), A(a), A(b), A(a), bb);
      }
    } else {
      const o = (q, s) => mad(q.P, side, s * rr(q.u) * 1.6);
      B.flat(o(a, -1), o(b, -1), o(b, 1), A(a), A(b), A(b), bb);
      B.flat(o(a, -1), o(b, 1), o(a, 1), A(a), A(b), A(a), bb);
    }
  }

  // Leaflets: held out from the rib, then hanging like a curtain.
  const M = lod === 0 ? 34 : 9;
  const wide = lod === 0 ? 0.04 : 0.14;
  for (let m = 0; m < M; m++) {
    const u = lerp(0.16, 0.98, (m + 0.5) / M);
    const q = at(u);
    const len = leafLen(u) * (0.9 + 0.2 * R());
    const sweep = (32 + 20 * u) * DEG;
    const lift = (dry ? -10 : lerp(24, 4, age)) * DEG;
    const droop = (dry ? 85 : lerp(42, 80, age) + 12 * R()) * DEG;
    for (const s of [-1, 1]) {
      const d0 = norm(add(mul(side, s * Math.cos(sweep)), mul(q.t, Math.sin(sweep))));
      const mid = mad(q.P, norm(add(mul(d0, Math.cos(lift)), mul(q.up, Math.sin(lift)))), len * 0.45);
      const tip = mad(mid, norm(add(mul(d0, Math.cos(droop)), mul(Y, -Math.sin(droop)))), len * 0.55);
      const w = wide * (u > 0.9 ? 1.5 : 1);
      const b0 = mad(q.P, q.t, -w * 0.5);
      const b1 = mad(q.P, q.t, w * 0.5);
      const m0 = mad(mid, q.t, -w * 0.58);
      const m1 = mad(mid, q.t, w * 0.58);
      const A = (tw) => [part, 1, u, tw];
      const lb = [phase + m * 0.013, tint];
      B.flat(b0, b1, m1, A(0), A(0), A(0.5), lb);
      B.flat(b0, m1, m0, A(0), A(0.5), A(0.5), lb);
      B.flat(m0, m1, tip, A(0.5), A(0.5), A(1), lb);
    }
  }
}

// Low-poly nut: an octahedron.
function nut(B, c, r, ry, b) {
  const px = [c[0] + r, c[1], c[2]];
  const nx = [c[0] - r, c[1], c[2]];
  const py = [c[0], c[1] + ry, c[2]];
  const ny = [c[0], c[1] - ry, c[2]];
  const pz = [c[0], c[1], c[2] + r];
  const nz = [c[0], c[1], c[2] - r];
  const A = [4, 1, 0, 0];
  const f = (x, y, z) => {
    const n = norm(sub(add(add(x, y), z), mul(c, 3)));
    B.vert(x, n, A, b);
    B.vert(y, n, A, b);
    B.vert(z, n, A, b);
  };
  f(px, py, pz); f(pz, py, nx); f(nx, py, nz); f(nz, py, px);
  f(pz, ny, px); f(nx, ny, pz); f(nz, ny, nx); f(px, ny, nz);
}

function bunches(B, lod, R, count) {
  for (let i = 0; i < count; i++) {
    const az = R() * Math.PI * 2;
    const c = [Math.cos(az) * 0.17, H - 0.42 - R() * 0.12, Math.sin(az) * 0.17];
    if (lod >= 2) {
      nut(B, c, 0.16, 0.3, [R(), R()]);
      continue;
    }
    const n = lod === 0 ? 30 : 8;
    const r = lod === 0 ? 0.034 : 0.075;
    for (let k = 0; k < n; k++) {
      const a = R() * Math.PI * 2;
      const rad = Math.sqrt(R()) * 0.15;
      const y = (R() - 0.35) * 0.5;
      nut(B, [c[0] + Math.cos(a) * rad, c[1] + y, c[2] + Math.sin(a) * rad], r, r * 1.25, [R(), R()]);
    }
  }
}

// Heart-shaped pepper leaves spiralling up the lower trunk.
const HEART = [[0, -1], [0.62, -0.05], [0.42, 0.62], [0, 0.42], [-0.42, 0.62], [-0.62, -0.05]];
function vine(B, lod, R) {
  if (lod === 3) return;
  if (lod === 2) {
    const rings = [[0.35, 0.2, 0.04, 0], [1.6, 0.27, 0.17, 0.5], [2.9, 0.18, 0.3, 1]];
    B.tube(rings, 3, 5, [0.3, 0.35]);
    return;
  }
  const n = lod === 0 ? 120 : 34;
  const size = lod === 0 ? 0.085 : 0.15;
  const top = 2.9;
  for (let i = 0; i < n; i++) {
    const h = lerp(0.3, top, Math.pow((i + R()) / n, 1.5));
    const a = h * 4.6 + R() * 2.4;
    const O = [Math.cos(a), 0, Math.sin(a)];
    const T = [-Math.sin(a), 0, Math.cos(a)];
    const N = norm(add(add(O, mul(Y, 0.15 + 0.4 * R())), mul(T, (R() - 0.5) * 0.9)));
    const U = norm(sub(Y, mul(N, N[1])));
    const Rt = cross(U, N);
    const s = size * (0.7 + 0.6 * R());
    const c = mad([0, h, 0], O, 0.13 + R() * 0.1 * (1.3 - h / top));
    const b = [R(), R()];
    const pt = (q) => add(add(c, mul(Rt, q[0] * s)), add(mul(U, q[1] * s), mul(N, -(Math.abs(q[0]) * 0.45 + q[1] * q[1] * 0.2) * s)));
    const hf = h / H;
    for (let k = 0; k < 6; k++) {
      const p0 = pt(HEART[k]);
      const p1 = pt(HEART[(k + 1) % 6]);
      B.vert(c, N, [5, hf, 0, 0.2], b);
      B.vert(p0, N, [5, hf, 0, 1], b);
      B.vert(p1, N, [5, hf, 0, 1], b);
    }
  }
}

// variant: 0, 1 or 2. Each has its own number of fronds; variant 1 carries a dry hanging frond.
// lod 3 is the crown-only palm used when the camera is high above; lite makes it lighter still.
export function buildPalm(lod, variant, lite) {
  const R = rng(1009 + variant * 77);
  const B = new Builder();
  trunk(B, lod);
  if (lod < 3) crownshaft(B, lod);
  const count = lod === 3 && lite ? 6 : [8, 9, 7][variant];
  const start = R() * 6.28;
  for (let i = 0; i < count; i++) {
    const age = count === 1 ? 0 : i / (count - 1);
    frond(B, lod, R, start + i * 2.39996 + (R() - 0.5) * 0.3, age, 3, lite);
  }
  if (variant === 1 && lod < 2) frond(B, lod, R, start + 1.1, 1, 6);
  if (!(lod === 3 && lite)) bunches(B, lod, R, lod === 3 || variant === 2 ? 1 : 2);
  vine(B, lod, R);
  return B.geometry();
}
