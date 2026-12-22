// One planting station: a 10 ft square of the plantation cut out of the ground, with its palm,
// pepper vine, drip line and trench, lit the way the farm is lit now. A compass ring shows where
// the wind is coming from, and the palm and its leaves move with the live wind.

import { Mesh, ShaderMaterial, PlaneGeometry, BoxGeometry, RingGeometry, BufferGeometry, Float32BufferAttribute, DoubleSide, Group, Vector3 } from 'three';
import { stage } from './mini.js';
import { material, instanced, applyParams } from './scene.js';
import { buildPalm } from './palm.js';
import { toParams, lerpParams, skyVec } from './state.js';
import { SPACING as S } from './layout.js';
import { rng, hex } from './util.js';
import * as G from './shaders.js';

const SIDE_FRAG = /* glsl */ `
varying vec3 vWorld;
varying vec3 vN;
void main() {
  float d = -vWorld.y;
  float n = texture2D(uNoise, vec2(vWorld.x + vWorld.z, vWorld.y) * 0.35).g;
  vec3 soil = mix(sr(vec3(0.50, 0.22, 0.13)), sr(vec3(0.68, 0.32, 0.18)), n);
  vec3 topsoil = mix(sr(vec3(0.13, 0.10, 0.08)), sr(vec3(0.24, 0.17, 0.12)), n);
  vec3 alb = mix(topsoil, soil, smoothstep(0.10, 0.2 + n * 0.08, d));
  alb *= mix(1.0, 0.6, uWet);
  vec3 N = normalize(vN);
  vec3 col = alb * (mix(uGndAmb, uSkyAmb, 0.6) + uLightCol * (0.25 + 0.75 * max(dot(N, uLightDir), 0.0)) * 0.6);
  gl_FragColor = vec4(finish(col), 1.0);
}`;
const SIDE_VERT = /* glsl */ `
varying vec3 vWorld;
varying vec3 vN;
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; vN = normal; gl_Position = projectionMatrix * viewMatrix * w; }`;

export function mountStation(root, { onFeed, liveState, still }) {
  const sg = stage(root, { fov: 34, target: [S, 1.7, 0], dist: 13.6, pitch: 15, yaw: 28, still });
  if (!sg) return null;
  const { scene, U } = sg;
  U.uSolo.value = 1;

  const top = new Mesh(new PlaneGeometry(S, S), material(U, G.GROUND_VERT, G.GROUND_FRAG));
  top.rotation.x = -Math.PI / 2; top.position.set(S, 0, 0); scene.add(top);
  const block = new Mesh(new BoxGeometry(S, 1.15, S), material(U, SIDE_VERT, SIDE_FRAG));
  block.position.set(S, -0.58, 0); scene.add(block);

  const palm = new Mesh(instanced(buildPalm(0, 1), { iPos: [S, 0, 0.6, 1], iVar: [0.37, 0.9, 1.05, 0] }, 1), material(U, G.PALM_VERT, G.PALM_FRAG, { side: DoubleSide }));
  palm.frustumCulled = false; scene.add(palm);

  // Drip line along the row, and a loop round the palm.
  const black = hex('#15171a');
  const prop = (geo) => {
    const m = new Mesh(instanced(geo, { iPos: [0, 0, 0, 1], iCol: [black[0], black[1], black[2], 0] }, 1), material({ ...U, uRigid: { value: 1 }, uWind: { value: [1, 0, 0, 0] } }, G.PROP_VERT, G.PROP_FRAG, { side: DoubleSide }));
    m.frustumCulled = false; scene.add(m); return m;
  };
  const line = new BoxGeometry(0.04, 0.04, S).toNonIndexed();
  line.translate(S + 0.42, 0.035, 0);
  prop(line);
  const loop = new RingGeometry(0.4, 0.45, 28).toNonIndexed();
  loop.rotateX(-Math.PI / 2); loop.translate(S, 0.04, 0);
  prop(loop);

  // Compass ring round the block, with the wind marked on it.
  const flat = (c) => new ShaderMaterial({ uniforms: { c: { value: new Vector3(c[0], c[1], c[2]) } }, vertexShader: 'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}', fragmentShader: 'uniform vec3 c; void main(){gl_FragColor=vec4(c,1.0);}', side: DoubleSide });
  const pale = flat([0.78, 0.82, 0.9]);
  const RR = 2.45;
  const compass = new Group();
  compass.position.set(S, -0.02, 0);
  const ring = new Mesh(new RingGeometry(RR - 0.012, RR + 0.012, 120), pale);
  ring.rotation.x = -Math.PI / 2; compass.add(ring);
  for (let i = 0; i < 36; i++) {
    const len = i % 9 === 0 ? 0.3 : i % 3 === 0 ? 0.17 : 0.09;
    const t = new Mesh(new PlaneGeometry(0.022, len), pale);
    const a = (i / 36) * Math.PI * 2, r = RR + len / 2;
    t.position.set(Math.sin(a) * r, 0, Math.cos(a) * r);
    t.rotation.order = 'YXZ'; t.rotation.set(-Math.PI / 2, a, 0);
    compass.add(t);
  }
  const tri = new BufferGeometry();
  tri.setAttribute('position', new Float32BufferAttribute([-0.24, 0, RR + 0.75, 0.24, 0, RR + 0.75, 0, 0, RR + 0.08], 3));
  const arrow = new Mesh(tri, flat([0.94, 0.55, 0.18]));
  compass.add(arrow);
  scene.add(compass);

  // Rain.
  const R = rng(3); const drops = []; for (let i = 0; i < 1400; i++) drops.push(R(), R(), R(), R());
  const streak = new BufferGeometry();
  streak.setAttribute('position', new Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
  const rain = new Mesh(instanced(streak, { iDrop: drops }, 1400), material(U, G.RAIN_VERT, G.RAIN_FRAG, { transparent: true, depthWrite: false, side: DoubleSide }));
  rain.frustumCulled = false; scene.add(rain);

  const windLabel = root.querySelector('[data-wind-at]');
  const north = root.querySelector('[data-north-at]');
  if (north) north.dataset.callout = [S, 0, RR + 0.3].join(',');
  let override = null;
  let cur = toParams(liveState());
  let tgt = cur;
  const retarget = () => {
    const s = override || liveState();
    tgt = toParams(s);
    const v = skyVec(s.windFrom, 0);
    arrow.rotation.y = Math.atan2(v[0], v[2]);
    arrow.visible = s.live !== false || !!override;
    if (windLabel) { windLabel.dataset.callout = [S + v[0] * (RR + 0.5), 0, v[2] * (RR + 0.5)].join(','); windLabel.hidden = !arrow.visible; }
  };
  const key = new Vector3(0.45, 0.62, 0.64).normalize();
  sg.st.draw = (time) => {
    cur = lerpParams(cur, tgt, 0.05);
    applyParams(U, cur, time);
    U.uFog.value = [0, 0.045, 5, 0];
    // The diagram stays readable at night and in mist: a soft key light is added when the real
    // light is weak. Its colour still follows the hour.
    const lum = U.uLightCol.value.x * 0.3 + U.uLightCol.value.y * 0.6 + U.uLightCol.value.z * 0.1;
    const need = Math.max(0.6, 1 - lum / 1.2);
    U.uLightDir.value.lerp(key, need).normalize();
    U.uLightCol.value.addScaledVector(new Vector3(0.8, 0.9, 1.15), need * 1.1);
    U.uSkyAmb.value.addScaledVector(new Vector3(0.42, 0.46, 0.56), 0.6 + need * 0.5);
    U.uGndAmb.value.addScaledVector(new Vector3(0.3, 0.2, 0.15), 0.5);
    U.uExposure.value = 1.15;
    rain.visible = cur.rain > 0.01;
  };
  retarget(); cur = tgt;
  onFeed(() => { if (!override) retarget(); });
  sg.go();
  return { renderOnce(state, yaw) { override = state || null; retarget(); cur = tgt; if (yaw != null) sg.st.yaw = sg.st.goal = yaw; sg.st.time = 9; sg.once(); sg.once(); return sg.canvas.toDataURL('image/png'); } };
}
