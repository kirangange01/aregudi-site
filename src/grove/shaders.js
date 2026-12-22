// GLSL for the grove. Light is worked out in linear colour and tone-mapped at the end.

export const COMMON = /* glsl */ `
precision highp float;
uniform float uTime;
uniform vec3 uLightDir;
uniform vec3 uLightCol;
uniform vec3 uSkyAmb;
uniform vec3 uGndAmb;
uniform vec3 uFogCol;
uniform vec3 uFogGlow;
uniform vec4 uFog;      // density at the ground, height falloff, glow tightness
uniform vec4 uShade;    // xy shadow offset per metre of height, z strength, w softness
uniform float uWet;
uniform float uLush;
uniform float uExposure;
uniform sampler2D uNoise;
const float S = 3.048;

vec3 sr(vec3 c) { return pow(c, vec3(2.2)); }
float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }

// 1 where a palm stands on lattice cell c. Column 0 is the track.
float palmAt(vec2 c) {
  return step(0.5, abs(c.x)) * step(abs(c.x), 47.5) * step(-31.5, c.y) * step(c.y, 0.5);
}
// How much crown hangs over point q of the ground plane.
float crownCover(vec2 q) {
  vec2 g = q / S;
  vec2 c0 = floor(g);
  float keep = 1.0;
  for (int j = 0; j < 2; j++) {
    for (int i = 0; i < 2; i++) {
      vec2 c = c0 + vec2(float(i), float(j));
      vec2 d = (g - c) * S;
      float r = length(d);
      float ang = atan(d.y, d.x) + hash21(c) * 6.2831;
      float lobes = 0.55 + 0.45 * cos(ang * 8.0);
      float cov = (1.0 - smoothstep(0.9, 2.3, r)) * mix(1.0, lobes, smoothstep(0.5, 1.7, r)) * palmAt(c);
      keep *= 1.0 - cov;
    }
  }
  return 1.0 - keep;
}
float sunlit(vec3 p) {
  if (uShade.z <= 0.0) return 1.0;
  vec2 q = p.xz + uShade.xy * max(10.3 - p.y, 0.0);
  float c = mix(crownCover(q), 0.72, uShade.w);
  return 1.0 - c * uShade.z;
}
float fogAmount(vec3 ro, vec3 p) {
  vec3 d = p - ro;
  float t = length(d);
  float b = uFog.y;
  float k = abs(d.y) < 0.01 ? exp(-b * ro.y) : (exp(-b * ro.y) - exp(-b * p.y)) / (b * d.y);
  return 1.0 - exp(-uFog.x * k * t);
}
vec3 applyFog(vec3 col, vec3 ro, vec3 p) {
  float f = fogAmount(ro, p);
  float g = pow(max(dot(normalize(p - ro), uLightDir), 0.0), uFog.z);
  return mix(col, mix(uFogCol, uFogGlow, g), f);
}
vec3 finish(vec3 c) {
  c *= uExposure;
  c = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
  return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
}
`;

export const PALM_VERT = /* glsl */ `
attribute vec4 aA;    // part, height fraction, distance along the frond, tip weight
attribute vec2 aB;    // phase, tint
attribute vec4 iPos;  // x, z, yaw, height scale
attribute vec4 iVar;  // seed, ripeness (below 0: no bunch), vine scale, survey mark
uniform vec4 uWind;   // blow direction x and z, speed, gust
uniform float uSolo;
varying vec3 vWorld;
varying vec3 vN;
varying vec4 vA;
varying vec2 vB;
varying vec4 vI;
varying vec2 vT;
const float H0 = 9.5;

void main() {
  float part = aA.x;
  vec3 p = position;
  float hs = iPos.w;
  float top = H0 * hs;
  if (part < 0.5) p.y *= hs;
  else if (part > 4.5 && part < 5.5) p.y = 0.3 + (p.y - 0.3) * iVar.z;
  else p.y += H0 * (hs - 1.0);
  if (part > 3.5 && part < 4.5 && iVar.y < 0.0) p = vec3(0.0, top - 0.3, 0.0);

  float cy = cos(iPos.z), sy = sin(iPos.z);
  mat2 rot = mat2(cy, sy, -sy, cy);
  p.xz = rot * p.xz;
  vec3 n = normal;
  n.xz = rot * n.xz;
  vec2 base = iPos.xy;
  float seed = iVar.x;

  vec2 wd = uWind.xy;
  vec2 wp = vec2(-wd.y, wd.x);
  float spd = uWind.z, gust = uWind.w;
  float along = dot(base, wd), across = dot(base, wp);
  float front = sin(along * 0.085 - uTime * (0.55 + 1.3 * spd) + sin(across * 0.045 + uTime * 0.11) * 1.7);
  float gnow = smoothstep(0.2, 1.0, front);
  float sway = sin(uTime * (0.9 + 0.35 * seed) + seed * 6.28 + along * 0.05);
  float sway2 = sin(uTime * 0.63 + seed * 12.7);
  float bend = top * (0.010 * spd + 0.034 * spd * spd + 0.05 * gust * gnow + (0.003 + 0.012 * spd) * sway);
  vec2 push = wd * bend + wp * top * (0.002 + 0.004 * spd) * sway2;
  float hf = clamp(p.y / top, 0.0, 1.12);
  float k = hf * hf;
  p.xz += push * k;
  p.y -= dot(push, push) * k * 0.5 / top;

  float s = aA.z, tw = aA.w;
  float blow = 0.24 * spd + 0.55 * gust * gnow;
  if (part > 1.5 && part < 3.5 || part > 5.5) {
    float fl = sin(uTime * (3.0 + 5.0 * fract(aB.x * 7.0)) + aB.x * 40.0 + s * 5.0 + seed * 9.0);
    p.xz += wd * (s * s * blow + tw * (0.10 * spd + 0.26 * gust * gnow));
    p.y -= s * s * (0.08 * spd + 0.16 * gust * gnow);
    p.y += sin(uTime * (1.4 + seed) + aB.x * 20.0) * s * s * (0.012 + 0.05 * spd);
    p += vec3(wd.x, 0.7, wd.y) * fl * tw * (0.005 + 0.035 * spd + 0.07 * gust * gnow);
  } else if (part > 4.5) {
    float fl = sin(uTime * (2.5 + 4.0 * aB.x) + aB.x * 31.0 + seed * 5.0);
    p += n * fl * tw * (0.004 + 0.02 * spd + 0.035 * gust * gnow);
  }

  vec3 world = vec3(base.x, 0.0, base.y) + p;
  vWorld = world;
  vN = n;
  vA = aA;
  vA.y = hf;
  vB = aB;
  vI = iVar;
  vT = vec2(uv.x, part < 0.5 ? position.y * hs : uv.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`;

export const PALM_FRAG = /* glsl */ `
uniform float uSolo;
uniform float uMark;
varying vec3 vWorld;
varying vec3 vN;
varying vec4 vA;
varying vec2 vB;
varying vec4 vI;
varying vec2 vT;

void main() {
  int part = int(vA.x + 0.5);
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 alb;
  float trans = 0.0, spec = 0.0, ao = 1.0, under = 1.0;
  float hf = vA.y;

  if (part == 0) {
    float h = vT.y;
    float n1 = texture2D(uNoise, vec2(vT.x * 0.9 + vI.x * 3.1, h * 0.11)).r;
    float n2 = texture2D(uNoise, vec2(vT.x * 2.3 + vI.x, h * 0.55)).g;
    vec3 grey = mix(sr(vec3(0.27, 0.26, 0.22)), sr(vec3(0.52, 0.51, 0.45)), n1);
    vec3 green = mix(sr(vec3(0.26, 0.36, 0.17)), sr(vec3(0.44, 0.53, 0.26)), n1);
    alb = mix(grey, green, smoothstep(0.5, 0.9, hf + (n1 - 0.5) * 0.25));
    float rings = h * mix(5.0, 8.5, hf);
    float f = fract(rings);
    float keep = clamp(1.0 - fwidth(rings) * 1.6, 0.0, 1.0);
    float node = smoothstep(0.09, 0.0, f) + smoothstep(0.93, 1.0, f);
    float pale = smoothstep(0.08, 0.14, f) * (1.0 - smoothstep(0.14, 0.34, f));
    alb *= 1.0 - 0.5 * node * keep;
    alb += 0.07 * pale * keep;
    float lichen = smoothstep(0.6, 0.72, n2) * (1.0 - smoothstep(0.45, 0.75, hf));
    alb = mix(alb, sr(vec3(0.70, 0.72, 0.66)), lichen * 0.6);
    alb *= mix(0.55, 1.0, smoothstep(0.0, 0.1, hf));
    alb *= mix(1.0, 0.5, uWet);
    spec = 0.3 * uWet;
    ao = mix(0.5, 1.0, hf);
  } else if (part == 1) {
    float n1 = texture2D(uNoise, vec2(vT.x * 3.0, vT.y * 0.2 + vI.x)).r;
    alb = mix(sr(vec3(0.38, 0.52, 0.27)), sr(vec3(0.56, 0.67, 0.38)), n1 * 0.6 + vT.y * 0.4);
    spec = 0.22 + 0.3 * uWet;
  } else if (part == 2) {
    alb = sr(vec3(0.50, 0.58, 0.24));
  } else if (part == 3) {
    float age = vB.y;
    vec3 young = sr(vec3(0.30, 0.48, 0.14));
    vec3 mature = sr(vec3(0.10, 0.27, 0.09));
    vec3 old = sr(vec3(0.36, 0.44, 0.14));
    alb = mix(young, mature, smoothstep(0.0, 0.4, age));
    alb = mix(alb, old, smoothstep(0.82, 1.0, age));
    alb *= mix(0.8, 1.12, vA.w) * mix(0.9, 1.1, fract(vB.x * 13.0));
    alb *= mix(1.0, 0.78, uWet);
    trans = 0.7;
    spec = 0.12 + 0.35 * uWet;
    ao = mix(0.62, 1.0, vA.z);
    under = 0.0;
  } else if (part == 4) {
    float ripe = clamp(vI.y + (vB.y - 0.5) * 0.8, 0.0, 1.0);
    alb = mix(sr(vec3(0.27, 0.40, 0.12)), sr(vec3(0.93, 0.47, 0.08)), smoothstep(0.35, 0.62, ripe));
    spec = 0.2;
    ao = 0.8;
  } else if (part == 5) {
    alb = mix(sr(vec3(0.07, 0.24, 0.08)), sr(vec3(0.30, 0.50, 0.12)), vB.y * vB.y * vB.y);
    alb = mix(alb, sr(vec3(0.16, 0.36, 0.10)), step(0.5, fract(vB.x * 5.0)) * 0.5);
    alb *= mix(1.0, 0.8, uWet);
    trans = 0.45;
    spec = 0.2 + 0.3 * uWet;
    ao = 0.75;
  } else {
    alb = mix(sr(vec3(0.46, 0.34, 0.17)), sr(vec3(0.62, 0.50, 0.30)), vB.y);
    trans = 0.3;
    under = 0.0;
  }

  float lit = mix(1.0, sunlit(vWorld), under * (1.0 - uSolo));
  float ndl = dot(N, uLightDir);
  float diff = max(ndl, 0.0);
  float vdl = max(dot(-V, uLightDir), 0.0);
  float back = max(-ndl, 0.0) * trans * (0.3 + 0.9 * vdl * vdl);
  vec3 amb = mix(uGndAmb, uSkyAmb, N.y * 0.5 + 0.5) * ao;
  vec3 col = alb * (amb + uLightCol * lit * (diff + back * vec3(1.1, 1.25, 0.55)));
  vec3 Hh = normalize(uLightDir + V);
  col += uLightCol * lit * pow(max(dot(N, Hh), 0.0), 28.0) * spec;
  col += uSkyAmb * spec * 0.4 * pow(1.0 - max(dot(N, V), 0.0), 3.0);
  // Survey mark: palms in rows already surveyed carry a small light on the crown, seen from above.
  if (uMark > 0.0 && vI.w > 0.5 && part == 1) col = mix(col, sr(vec3(0.96, 0.55, 0.12)) * 3.0, uMark);
  col = applyFog(col, cameraPosition, vWorld);
  gl_FragColor = vec4(finish(col), 1.0);
}
`;

export const GROUND_VERT = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

export const GROUND_FRAG = /* glsl */ `
uniform vec3 uSkyRef;
uniform float uSolo;
varying vec3 vWorld;

float trunkShadow(vec2 p) {
  // Thin shadows of the trunks, walked back toward the light across the lattice.
  if (uShade.z <= 0.02) return 0.0;
  vec2 dir = uShade.xy;
  float reach = length(dir);
  if (reach < 0.05) return 0.0;
  vec2 d = dir / reach;
  float L = reach * 9.5;
  float sh = 0.0;
  for (int k = 0; k < 9; k++) {
    float t0 = float(k) * S;
    if (t0 > L + S) break;
    vec2 c = floor((p - d * t0) / S + 0.5);
    vec2 rel = p - c * S;
    float t = dot(rel, d);
    float w = abs(dot(rel, vec2(-d.y, d.x)));
    float width = 0.09 + t * 0.012;
    float m = (1.0 - smoothstep(width, width + 0.05 + t * 0.02, w)) * step(0.0, t) * (1.0 - smoothstep(L * 0.7, L, t)) * palmAt(c);
    sh = max(sh, m);
  }
  return sh * (1.0 - uShade.w * 0.6);
}

void main() {
  vec3 p = vWorld;
  float dist = length(cameraPosition - p);
  float far = smoothstep(25.0, 90.0, dist);
  float n1 = texture2D(uNoise, p.xz * 0.045).r;
  float n2 = texture2D(uNoise, p.xz * 0.21).g;
  float n3 = texture2D(uNoise, p.xz * 0.9).b;
  float n4 = texture2D(uNoise, p.xz * 0.012).a;

  vec3 soil = mix(sr(vec3(0.36, 0.17, 0.11)), sr(vec3(0.55, 0.26, 0.16)), n2);
  soil = mix(soil, sr(vec3(0.46, 0.22, 0.14)), far);
  soil *= mix(0.86, 1.1, n3);
  vec3 grass = mix(sr(vec3(0.10, 0.21, 0.08)), sr(vec3(0.23, 0.36, 0.12)), n2 * 0.7 + n3 * 0.3);
  grass = mix(grass, sr(vec3(0.52, 0.52, 0.24)), (1.0 - uLush) * 0.55);
  vec3 litter = sr(vec3(0.64, 0.50, 0.32));

  vec2 g = p.xz / S;
  vec2 cell = floor(g + 0.5);
  vec2 rel = (g - cell) * S;
  float inside = step(abs(g.x), 47.9) * step(-32.0, g.y) * step(g.y, 0.9);
  float hasPalm = palmAt(cell);

  // Ground cover: thick between the rows, thinner on the track and round each palm.
  float cover = smoothstep(0.5 - 0.38 * uLush, 0.7 - 0.3 * uLush, n1 * 0.55 + n2 * 0.45 + 0.12);
  float high = smoothstep(30.0, 90.0, cameraPosition.y);
  cover = mix(cover, smoothstep(0.25, 0.6, n4 * 0.7 + n2 * 0.3), high);
  cover = max(cover, (1.0 - inside) * (0.55 + 0.35 * n4));
  float ax = abs(p.x);
  float track = 1.0 - smoothstep(1.45, 1.9, ax);
  float median = (1.0 - smoothstep(0.28, 0.5, ax)) * smoothstep(0.3, 0.55, n2 + n3 * 0.3);
  float verge = smoothstep(1.3, 1.9, ax) * (1.0 - smoothstep(2.3, 2.9, ax));
  cover = mix(cover, median, track);
  cover = max(cover, verge * smoothstep(0.25, 0.6, n2 + 0.25 * uLush));
  float basin = hasPalm * (1.0 - smoothstep(0.55, 0.95, length(rel) + (n3 - 0.5) * 0.3));
  cover *= 1.0 - basin * 0.85;

  vec3 alb = mix(soil, grass, cover);
  alb = mix(alb, soil * 0.62, basin * 0.6);
  float lit2 = smoothstep(0.72, 0.8, n3 * 0.6 + n2 * 0.4) * (1.0 - track) * inside;
  alb = mix(alb, litter, lit2 * 0.7 * (1.0 - far));
  // Wheel ruts.
  float rut = (1.0 - smoothstep(0.28, 0.42, abs(ax - 0.9))) * (1.0 - cover);
  alb *= 1.0 - 0.16 * rut;
  alb = mix(alb, vec3(dot(alb, vec3(0.3, 0.5, 0.2))) * vec3(1.25, 0.9, 0.75), 0.3 * track);
  // Trenches midway between the rows.
  float tr = abs(fract(g.x) - 0.5) * S;
  float tw = fwidth(p.x) * 1.2;
  float trench = (1.0 - smoothstep(0.16, 0.2 + tw, tr)) * inside * step(1.0, abs(g.x)) * (1.0 - smoothstep(60.0, 110.0, dist));
  alb = mix(alb, sr(vec3(0.33, 0.14, 0.09)), trench * 0.85);

  float wetness = uWet * (0.6 + 0.4 * n1);
  alb *= mix(1.0, 0.52, wetness);

  float lit = sunlit(p) * (1.0 - trunkShadow(p.xz) * uShade.z * 0.9);
  lit = mix(lit, 1.0, uSolo);
  lit *= 1.0 - trench * 0.45;
  vec3 col = alb * (uSkyAmb * 0.9 + uGndAmb * 0.25 + uLightCol * 0.62 * max(uLightDir.y, 0.0) * lit);

  // Standing water in the ruts and trenches, and a wet sheen everywhere else.
  vec3 V = normalize(cameraPosition - p);
  float fres = pow(1.0 - max(V.y, 0.0), 4.0);
  float puddle = uWet * smoothstep(0.52, 0.6, n1 * 0.5 + n2 * 0.5 + rut * 0.22 + trench * 0.3) * (1.0 - cover);
  col = mix(col, uSkyRef * 0.8, clamp(puddle * (0.2 + 0.7 * fres) + wetness * fres * 0.3, 0.0, 0.9));

  col = applyFog(col, cameraPosition, p);
  gl_FragColor = vec4(finish(col), 1.0);
}
`;

export const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0);
  gl_Position = p.xyww;
}
`;

export const SKY_FRAG = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunDir;
uniform vec3 uSunDisc;
uniform vec3 uMoonDir;
uniform float uMoonGlow;
uniform float uCloud;
uniform float uStars;
uniform vec2 uDrift;
varying vec3 vDir;

void main() {
  vec3 d = normalize(vDir);
  float up = max(d.y, 0.0);
  vec3 col = mix(uHorizon, uZenith, pow(up, 0.42));
  float sd = max(dot(d, uSunDir), 0.0);
  col += uSunDisc * (pow(sd, 6.0) * 0.22 + pow(sd, 40.0) * 0.5 + smoothstep(0.9994, 0.9998, sd) * 12.0);
  float md = max(dot(d, uMoonDir), 0.0);
  col += vec3(0.55, 0.66, 1.0) * uMoonGlow * (pow(md, 30.0) * 0.10 + pow(md, 400.0) * 0.5);

  // Stars.
  vec3 q = d * 190.0;
  vec3 c = floor(q);
  float h = fract(sin(dot(c, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  float star = step(0.9965, h) * (1.0 - smoothstep(0.0, 0.42, length(fract(q) - 0.5)));
  star *= 0.6 + 0.4 * sin(uTime * (1.0 + h * 3.0) + h * 80.0);

  // Cloud.
  vec2 uv = d.xz / (d.y + 0.16) * 0.06 + uDrift;
  float n = texture2D(uNoise, uv).a * 0.62 + texture2D(uNoise, uv * 2.7).r * 0.38;
  float cover = smoothstep(0.78 - uCloud * 0.62, 0.98 - uCloud * 0.55, n) * smoothstep(0.0, 0.16, d.y);
  vec3 cloudCol = mix(uHorizon * 1.05 + uSunDisc * 0.12, uZenith * 0.75 + uHorizon * 0.3, n * 0.6);
  col += vec3(1.0) * star * uStars * (1.0 - cover) * smoothstep(0.02, 0.25, d.y) * 1.6;
  col = mix(col, cloudCol, cover * 0.85);

  // Mist between here and the sky.
  float f = 1.0 - exp(-uFog.x * exp(-uFog.y * cameraPosition.y) / (uFog.y * max(d.y, 0.004)));
  float g = pow(max(dot(d, uLightDir), 0.0), uFog.z);
  col = mix(col, mix(uFogCol, uFogGlow, g), f);
  gl_FragColor = vec4(finish(col), 1.0);
}
`;

export const MOON_VERT = /* glsl */ `
uniform vec3 uMoonDir;
uniform float uMoonSize;
varying vec2 vUv;
void main() {
  vUv = uv * 2.0 - 1.0;
  vec3 c = cameraPosition + uMoonDir * 700.0;
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), uMoonDir));
  vec3 upv = cross(uMoonDir, right);
  vec3 w = c + (right * vUv.x + upv * vUv.y) * uMoonSize * 700.0;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}
`;

export const MOON_FRAG = /* glsl */ `
uniform float uIllum;
uniform float uWaxing;
uniform float uMoonShow;
varying vec2 vUv;
void main() {
  float r2 = dot(vUv, vUv);
  if (r2 > 1.0) discard;
  vec3 n = vec3(vUv, sqrt(1.0 - r2));
  // A sphere lit from the side by the angle that gives this lit fraction.
  float a = acos(clamp(2.0 * uIllum - 1.0, -1.0, 1.0));
  vec3 L = vec3(sin(a) * uWaxing, 0.0, cos(a));
  float lit = smoothstep(-0.02, 0.06, dot(n, L));
  float mare = texture2D(uNoise, vUv * 0.33 + 0.4).r * 0.6 + texture2D(uNoise, vUv * 0.9).g * 0.4;
  vec3 col = vec3(0.93, 0.92, 0.86) * mix(0.62, 1.0, smoothstep(0.35, 0.6, mare)) * (0.75 + 0.25 * n.z);
  col = col * lit * 1.5 + vec3(0.05, 0.07, 0.12) * (1.0 - lit);
  float edge = 1.0 - smoothstep(0.93, 1.0, r2);
  gl_FragColor = vec4(pow(col, vec3(1.0 / 2.2)), edge * uMoonShow);
}
`;

export const RAIN_VERT = /* glsl */ `
attribute vec4 iDrop; // x, y, z in a box round the camera, speed
uniform vec4 uWind;
uniform float uRain;
varying float vAlpha;
void main() {
  vec3 box = vec3(26.0, 15.0, 30.0);
  float fall = 9.0 * (0.75 + 0.5 * iDrop.w);
  vec3 vel = vec3(uWind.x * uWind.z * 9.0, -fall, uWind.y * uWind.z * 9.0);
  vec3 o = iDrop.xyz * box + vel * uTime;
  vec3 c = cameraPosition + vec3(0.0, 5.0, -9.0);
  o = mod(o - c + box * 0.5, box) - box * 0.5 + c;
  vec3 dir = normalize(vel);
  vec3 w = o + dir * position.y * (0.45 + 0.4 * iDrop.w);
  vec3 side = normalize(cross(dir, w - cameraPosition));
  w += side * position.x * 0.011;
  float d = length(w - cameraPosition);
  vAlpha = uRain * (0.22 + 0.3 * iDrop.w) * smoothstep(0.6, 2.5, d) * (1.0 - smoothstep(16.0, 26.0, d));
  vAlpha *= step(fract(iDrop.w * 91.7), uRain * 1.2);
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}
`;

export const RAIN_FRAG = /* glsl */ `
varying float vAlpha;
void main() {
  vec3 col = finish(uSkyAmb * 2.2 + uFogCol * 0.6);
  gl_FragColor = vec4(col, vAlpha);
}
`;

export const MIST_VERT = /* glsl */ `
attribute vec4 iSheet; // z, y, phase, scale
varying vec2 vUv;
varying vec3 vWorld;
varying float vPhase;
void main() {
  vUv = uv;
  vPhase = iSheet.z;
  vec3 w = vec3(position.x * 150.0, iSheet.y + position.y * 9.0 * iSheet.w, iSheet.x);
  vWorld = w;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}
`;

export const MIST_FRAG = /* glsl */ `
uniform float uMist;
uniform vec4 uWind;
varying vec2 vUv;
varying vec3 vWorld;
varying float vPhase;
void main() {
  vec2 uv = vec2(vWorld.x * 0.012 + vPhase + uTime * 0.006 * (0.4 + uWind.z * 3.0) * sign(uWind.x + 0.001), vUv.y * 0.35 + vPhase * 3.0);
  float n = texture2D(uNoise, uv).a * 0.65 + texture2D(uNoise, uv * 2.3).r * 0.35;
  float a = smoothstep(0.38, 0.8, n) * smoothstep(0.0, 0.3, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
  float d = length(vWorld - cameraPosition);
  a *= uMist * 0.5 * smoothstep(5.0, 16.0, d) * (1.0 - smoothstep(3.0, 16.0, cameraPosition.y));
  float g = pow(max(dot(normalize(vWorld - cameraPosition), uLightDir), 0.0), uFog.z);
  gl_FragColor = vec4(finish(mix(uFogCol, uFogGlow, g)), a);
}
`;

export const PROP_VERT = /* glsl */ `
attribute vec4 iPos;  // x, y, z, scale
attribute vec4 iCol;  // r, g, b, sway
uniform vec4 uWind;
uniform float uRigid;
varying vec3 vWorld;
varying vec3 vN;
varying vec3 vC;
void main() {
  vec3 p = position * vec3(iPos.w, iPos.w * mix(0.7 + 0.6 * fract(iCol.a * 7.3), 1.0, uRigid), iPos.w);
  float a = iCol.a * 6.2831 * (1.0 - uRigid);
  float c = cos(a), s = sin(a);
  p.xz = mat2(c, s, -s, c) * p.xz;
  vec3 n = normal;
  n.xz = mat2(c, s, -s, c) * n.xz;
  vec3 w = iPos.xyz + p;
  float h = max(position.y, 0.0);
  w.xz += uWind.xy * h * h * iPos.w * (0.05 * uWind.z + 0.02 * sin(uTime * 1.7 + iCol.a * 30.0) * (0.3 + uWind.z));
  vWorld = w;
  vN = n;
  vC = iCol.rgb;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}
`;

export const PROP_FRAG = /* glsl */ `
varying vec3 vWorld;
varying vec3 vN;
varying vec3 vC;
void main() {
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  float ndl = dot(N, uLightDir);
  vec3 amb = mix(uGndAmb, uSkyAmb, N.y * 0.5 + 0.5);
  vec3 col = vC * mix(1.0, 0.75, uWet) * (amb + uLightCol * (max(ndl, 0.0) + max(-ndl, 0.0) * 0.35) * sunlit(vWorld));
  col = applyFog(col, cameraPosition, vWorld);
  gl_FragColor = vec4(finish(col), 1.0);
}
`;
