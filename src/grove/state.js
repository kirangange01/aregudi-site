// Turns a reading from /api/conditions into what the scenes need: where the light is, what colour
// the sky and mist are, how hard the wind blows and from where, whether it rains, what the moon
// looks like. Nothing here invents a reading: with no feed the scenes show a typical morning and
// the page says so.

import { DEG, clamp, lerp, smooth, hex, mix3, scale3, ramp } from './util.js';

const IST_MIN = 330;
// Karnataka lies around 15 degrees north. Used only to shape the sun's arc across the sky.
const LATITUDE = 15 * DEG;

export function parseClock(s) {
  const m = /^(\d{1,2}):(\d{2})\s*(am|pm)$/i.exec(String(s || '').trim());
  if (!m) return null;
  let h = +m[1] % 12;
  if (/pm/i.test(m[3])) h += 12;
  return h * 60 + +m[2];
}

export function farmClock(date) {
  const d = new Date(date.getTime() + IST_MIN * 60000);
  const start = Date.UTC(d.getUTCFullYear(), 0, 0);
  return {
    minutes: d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60,
    day: Math.floor((d.getTime() - start) / 86400000),
    month: d.getUTCMonth() + 1,
  };
}

// Compass bearing (0 north, 90 east) and elevation, in degrees, to a unit vector.
// The ground view looks south down -z, so west is +x and north is +z.
export function skyVec(az, el) {
  const a = az * DEG;
  const e = el * DEG;
  return [-Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)];
}

export function sunPosition(minutes, sunrise, sunset, day) {
  const decl = -23.44 * DEG * Math.cos(((2 * Math.PI) / 365) * (day + 10));
  const noon = (sunrise + sunset) / 2;
  const H = ((minutes - noon) / 4) * DEG;
  const sinEl = Math.sin(LATITUDE) * Math.sin(decl) + Math.cos(LATITUDE) * Math.cos(decl) * Math.cos(H);
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(LATITUDE) - Math.tan(decl) * Math.cos(LATITUDE)) / DEG + 180;
  return { az: (az + 360) % 360, el: Math.asin(clamp(sinEl, -1, 1)) / DEG };
}

// Named states: used when the feed is down, for the preview buttons and for test renders.
export const PRESETS = {
  morning: { label: 'a typical morning', minutes: 7 * 60 + 12, sunrise: 409, sunset: 1086, day: 356, month: 12, windFrom: 80, windKmh: 5, gustKmh: 9, humidity: 96, sky: 'fog', rainRate: 0, rainToday: 0, moon: { up: false, illum: 0.5, waxing: true, p: 0.5 } },
  dawn: { label: 'misty dawn', minutes: 7 * 60 + 12, sunrise: 409, sunset: 1086, day: 356, month: 12, windFrom: 80, windKmh: 5, gustKmh: 9, humidity: 96, sky: 'fog', rainRate: 0, rainToday: 0, moon: { up: false, illum: 0.5, waxing: true, p: 0.5 } },
  noon: { label: 'dry-season noon', minutes: 12 * 60 + 20, sunrise: 415, sunset: 1110, day: 45, month: 2, windFrom: 91, windKmh: 10, gustKmh: 24, humidity: 36, sky: 'clear', rainRate: 0, rainToday: 0, moon: { up: false, illum: 0.5, waxing: true, p: 0.5 } },
  rain: { label: 'monsoon rain', minutes: 15 * 60 + 30, sunrise: 365, sunset: 1140, day: 200, month: 7, windFrom: 245, windKmh: 31, gustKmh: 48, humidity: 97, sky: 'wet', rainRate: 6.2, rainToday: 42.5, moon: { up: false, illum: 0.5, waxing: true, p: 0.5 } },
  night: { label: 'night with the moon', minutes: 22 * 60 + 30, sunrise: 409, sunset: 1086, day: 356, month: 12, windFrom: 85, windKmh: 6, gustKmh: 11, humidity: 74, sky: 'clear', rainRate: 0, rainToday: 0, moon: { up: true, illum: 0.95, waxing: true, p: 0.42 } },
};

// From the feed's JSON to a plain state. Returns null when there is no usable observation.
export function fromConditions(d, now) {
  if (!d || !d.ok || !d.wind) return null;
  const we = d.weather || {};
  const r = d.rain || {};
  const m = d.moon || {};
  const sk = d.sky || {};
  const c = farmClock(now || new Date());
  const sunrise = parseClock(we.sunrise);
  const sunset = parseClock(we.sunset);
  const t = (now || new Date()).getTime();
  const rise = m.moonrise_iso ? Date.parse(m.moonrise_iso) : NaN;
  const set = m.moonset_iso ? Date.parse(m.moonset_iso) : NaN;
  let up = false;
  let p = 0.5;
  if (!isNaN(set) && (isNaN(rise) || set < rise) && set > t) {
    up = true; // it sets before it next rises, so it is in the sky now
    const span = 12.4 * 3600000;
    p = clamp(1 - (set - t) / span, 0.02, 0.98);
  }
  return {
    live: true,
    source: d.sources ? d.sources.observation : null,
    minutes: c.minutes,
    day: c.day,
    month: c.month,
    sunrise: sunrise == null ? 390 : sunrise,
    sunset: sunset == null ? 1110 : sunset,
    windFrom: d.wind.dir_deg == null ? 90 : d.wind.dir_deg,
    windKmh: d.wind.speed_kmh || 0,
    gustKmh: d.wind.gust_kmh || d.wind.speed_kmh || 0,
    humidity: we.humidity_pct == null ? 60 : we.humidity_pct,
    sky: sk.state || 'partly',
    rainRate: r.rate_mmph || 0,
    rainToday: r.today_mm || 0,
    moon: { up, p, illum: (m.illumination_pct == null ? 50 : m.illumination_pct) / 100, waxing: m.waxing !== false },
  };
}

const K = (rows) => rows.map(([x, h]) => [x, typeof h === 'string' ? hex(h) : h]);
const ZENITH = K([[-18, '#04060d'], [-8, '#0a1230'], [-3, '#1d2f66'], [1, '#34508f'], [6, '#4a74b6'], [14, '#5589cb'], [30, '#3a78d2'], [60, '#2c6ccc']]);
const HORIZON = K([[-18, '#090d1c'], [-8, '#1a2347'], [-3, '#7a5f7c'], [1, '#e7a57a'], [6, '#f0cda6'], [14, '#e6edf0'], [30, '#e9f0f3'], [60, '#eaf1f4']]);
const SUNCOL = K([[-4, '#ff7a45'], [1, '#ff9a5c'], [6, '#ffc58a'], [14, '#ffe2b8'], [30, '#fff3dd'], [60, '#fffaee']]);
const SUNINT = [[-4, 0], [-1, 0.12], [1, 0.9], [6, 2.0], [14, 2.7], [30, 3.2], [60, 3.4]];
const CLOUD = { clear: 0.04, partly: 0.42, cloudy: 0.86, fog: 0.7, wet: 1 };
const BLOCK = { clear: 0, partly: 0.22, cloudy: 0.8, fog: 0.72, wet: 0.93 };

// From a state to shader inputs.
export function toParams(s) {
  const sun = sunPosition(s.minutes, s.sunrise, s.sunset, s.day);
  const el = sun.el;
  const day = smooth(-7, 5, el);
  const cloud = CLOUD[s.sky] == null ? 0.4 : CLOUD[s.sky];
  const block = BLOCK[s.sky] == null ? 0.2 : BLOCK[s.sky];
  const rain = s.rainRate > 0 ? clamp(0.25 + Math.log10(1 + s.rainRate) * 0.6, 0, 1) : 0;
  const wet = clamp(Math.max(rain * 1.5, s.rainToday > 1 ? 0.6 : 0, s.sky === 'wet' ? 0.8 : 0), 0, 1);

  // Mist: humid air, more so on a cool morning.
  const morning = smooth(180, 0, s.minutes - s.sunrise) * smooth(-90, 0, s.minutes - s.sunrise);
  let mist = smooth(62, 98, s.humidity);
  if (s.sky === 'fog') mist = Math.max(mist, 0.9);
  mist = clamp(mist * (1 + 0.35 * morning) + rain * 0.25, 0, 1.2);
  const fogDen = 0.0028 + 0.0014 * day * smooth(20, 60, s.humidity) + 0.0009 * day + 0.025 * mist * mist;

  const moon = s.moon || { up: false, illum: 0, waxing: true, p: 0.5 };
  const moonUp = moon.up ? 1 : 0;
  const moonAz = lerp(-27, 27, moon.p); // degrees right of the view axis; it crosses the frame as it crosses the sky
  const moonEl = lerp(13, 24, Math.sin(Math.PI * moon.p));
  const moonDir = skyVec(180 + moonAz, moonEl);
  const moonLight = moonUp * moon.illum * (1 - block * 0.85) * (1 - day);

  // Sky.
  const grey = mix3(hex('#9aa5ac'), hex('#66727a'), rain);
  const greyH = mix3(hex('#c6cfd3'), hex('#87939a'), rain);
  const white = scale3(hex('#a9bfcc'), 0.6 + 0.4 * smooth(0, 25, el));
  let zen = ramp(ZENITH, el);
  let hor = ramp(HORIZON, el);
  const dimmed = (c) => scale3(c, 0.06 + 0.94 * day);
  const ovZ = s.sky === 'fog' ? scale3(white, 0.92) : grey;
  const ovH = s.sky === 'fog' ? white : greyH;
  zen = mix3(zen, dimmed(ovZ), cloud * 0.92);
  hor = mix3(hor, dimmed(ovH), cloud);
  const nightGlow = scale3(hex('#263866'), 0.5 * moonLight + 0.03 * (1 - day));
  zen = [zen[0] + nightGlow[0] * 0.5, zen[1] + nightGlow[1] * 0.5, zen[2] + nightGlow[2] * 0.5];
  hor = [hor[0] + nightGlow[0], hor[1] + nightGlow[1], hor[2] + nightGlow[2]];

  // Light.
  const sunDir = skyVec(sun.az, Math.max(el, 1.5));
  const sunI = ramp(SUNINT, el) * (1 - block);
  const sunC = scale3(ramp(SUNCOL, el), sunI);
  const moonC = scale3(hex('#9fb6ee'), 0.5 * moonLight);
  const useMoon = sunI < 0.02 && moonLight > 0;
  const lightDir = useMoon ? moonDir : sunDir;
  const lightCol = useMoon ? moonC : sunC;
  const direct = useMoon ? moonLight * 0.9 : sunI / 3.2;

  const ambDay = lerp(0.55, 1.0, cloud);
  const skyAmb = scale3(mix3(zen, hor, 0.55), (0.35 + 0.95 * day * ambDay) * (1 - 0.4 * Math.min(mist, 1)));
  const nightAmb = scale3(hex('#22305c'), (0.11 + 0.35 * moonLight) * (1 - day));
  const sa = [skyAmb[0] + nightAmb[0], skyAmb[1] + nightAmb[1], skyAmb[2] + nightAmb[2]];
  const gndAmb = scale3(mix3(hex('#8a5038'), hex('#56683c'), 0.45), 0.1 + 0.3 * day + 0.16 * (lightCol[0] + lightCol[1]));

  // Mist takes the colour of the sky near the horizon, and glows toward the light.
  const fogBase = mix3(hor, scale3(white, 0.05 + 0.95 * day), 0.4 * mist * day * (1 - rain));
  const fogCol = [fogBase[0] + nightAmb[0] * 0.6, fogBase[1] + nightAmb[1] * 0.6, fogBase[2] + nightAmb[2] * 0.6];
  const glow = useMoon ? scale3(hex('#b8c8f0'), 0.55 * moonLight) : scale3(ramp(SUNCOL, el), 0.3 * sunI * (0.4 + 0.6 * smooth(30, 2, el)));
  const fogGlow = [fogCol[0] + glow[0], fogCol[1] + glow[1], fogCol[2] + glow[2]];

  // Shade on the ground: offset of a crown's shadow per metre of height, and how hard its edge is.
  const le = Math.max(lightDir[1], 0.08);
  const hl = Math.hypot(lightDir[0], lightDir[2]) || 1;
  const reach = Math.min(Math.sqrt(1 - le * le) / le, 6);
  const shade = [(-lightDir[0] / hl) * reach, (-lightDir[2] / hl) * reach, clamp(direct * 1.25, 0, 0.95), smooth(1.2, 5, reach) * 0.7];

  // Wind: the direction it blows toward, speed and gustiness on a 0 to 1 scale.
  const from = skyVec(s.windFrom, 0);
  const spd = clamp(s.windKmh / 45, 0, 1.3);
  const gust = clamp((s.gustKmh - s.windKmh) / 28, 0, 1);

  const lush = [0.55, 0.45, 0.4, 0.4, 0.5, 0.85, 1, 1, 1, 0.95, 0.9, 0.75][(s.month || 1) - 1];

  return {
    sun, el, day, cloud, rain, wet, mist, lush,
    zenith: zen, horizon: hor,
    sunDir: skyVec(sun.az, el), sunDisc: scale3(ramp(SUNCOL, el), (1 - block) * smooth(-2, 3, el)),
    moonDir, moonUp, moonIllum: moon.illum, moonWaxing: moon.waxing ? 1 : -1, moonShow: moonUp * (1 - day) * (1 - cloud * 0.9),
    lightDir, lightCol, skyAmb: sa, gndAmb,
    fogCol, fogGlow, fog: [fogDen, 0.045, lerp(3, 7, day), 0],
    shade,
    wind: [-from[0], -from[2], spd, gust],
    exposure: lerp(1.5, 1.04, day),
    stars: (1 - day) * (1 - cloud),
  };
}

export function lerpParams(a, b, t) {
  const out = {};
  for (const k in b) {
    const x = a[k];
    const y = b[k];
    if (Array.isArray(y) && Array.isArray(x)) out[k] = y.map((v, i) => lerp(x[i], v, t));
    else if (typeof y === 'number' && typeof x === 'number') out[k] = lerp(x, y, t);
    else out[k] = y;
  }
  return out;
}
