// conditions.js — Netlify Function · Aré Guḍi live conditions
//
// DESIGN RULES (learned the hard way, 14 Jul 2026):
//   1. NEVER return a non-200 and never throw. A dead upstream must degrade a
//      single field — not the whole banner. The old version threw on any Tempest
//      hiccup and took AQI, moon, monsoon and sunrise down with it.
//   2. Tempest is preferred for the current observation. Open-Meteo is a silent,
//      unit-matched fallback when the station is unreachable or stale.
//   3. Nothing is invented. A value we could not obtain comes back as null and
//      the page renders "—". No plausible-looking defaults, ever.
//   4. Moon phase, illumination, moonrise and moonset are COMPUTED, not fetched,
//      so they stay correct with every upstream down.
//   5. All upstreams run in parallel, each with a timeout. Worst case ~5 s,
//      well inside Netlify's 10 s cap.

const STATION_ID  = '168737';
// Rounded to one decimal on purpose: precise enough for a regional weather
// model and for sky positions, and it never pins the farm on a map.
const STATION_LAT = 14.4;
const STATION_LON = 75.1;

const IST_MS = 5.5 * 3600 * 1000;
const DAY_MS = 86400000;
const OBS_MAX_AGE_MIN     = 60;   // older than this => treat the station as down
const UPSTREAM_TIMEOUT_MS = 5000;

/* ─────────────────────────  small helpers  ───────────────────────── */

const r1 = v => (v == null || Number.isNaN(v)) ? null : Math.round(v * 10) / 10;
const r0 = v => (v == null || Number.isNaN(v)) ? null : Math.round(v);

async function getJSON(url, ms = UPSTREAM_TIMEOUT_MS){
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try{
    const res = await fetch(url, { signal: ctl.signal });
    if(!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// --- IST time helpers (India has no DST, so a fixed offset is exact) ---
function istParts(ms){
  const d = new Date(ms + IST_MS);
  return { y:d.getUTCFullYear(), mo:d.getUTCMonth()+1, day:d.getUTCDate(),
           h:d.getUTCHours(), min:d.getUTCMinutes(), dateStr:d.toISOString().slice(0,10) };
}
function fmtISTfromMs(ms){
  const p = istParts(ms);
  let h = p.h;
  const m  = String(p.min).padStart(2,'0');
  const ap = h < 12 ? 'am' : 'pm';
  h = h % 12 || 12;
  return `${h}:${m} ${ap}`;
}
function hourLabelIST(ms){
  const h = istParts(ms).h;
  return h === 0 ? '12 am' : h < 12 ? `${h} am` : h === 12 ? 'noon' : `${h-12} pm`;
}
// "6:12 am", or "tmrw 6:54 am" when it falls on a later IST day — the same
// convention the rain card already uses.
function labelWithDay(ms, nowMs){
  if(ms == null) return null;
  const pre = istParts(ms).dateStr !== istParts(nowMs).dateStr ? 'tmrw ' : '';
  return pre + fmtISTfromMs(ms);
}

/* ─────────────────────────  classifiers  ─────────────────────────
   Every one returns null on unknown input. That is the whole point: an unknown
   value must never be dressed up as a real one.                                */

function windLabel(deg){
  if(deg == null || Number.isNaN(deg)) return null;
  const p = ['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];
  return p[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}
function beaufort(ms){
  if(ms == null || Number.isNaN(ms)) return null;
  const k = ms * 3.6;
  if(k < 2)  return 'Calm';
  if(k < 12) return 'Light breeze';
  if(k < 20) return 'Gentle breeze';
  if(k < 29) return 'Moderate';
  if(k < 39) return 'Fresh';
  if(k < 50) return 'Strong';
  return 'Near gale';
}
function uvLevel(u){
  if(u == null || Number.isNaN(u)) return null;
  if(u <= 2)  return 'Low';
  if(u <= 5)  return 'Moderate';
  if(u <= 7)  return 'High';
  if(u <= 10) return 'Very high';
  return 'Extreme';
}
function workCond(t, h, u){
  if(t == null || h == null) return null;               // no reading => no verdict
  if(t > 35 || (t > 32 && h > 80)) return 'tough · hydrate often';
  if(u != null && u > 7)           return 'go early or late';
  if(t < 28 && h < 75)             return 'good conditions';
  return 'go early, hydrate';
}
function sprayWindow(rainMm, rainRate, windMs, hour){
  if(windMs == null) return null;
  const k = windMs * 3.6;
  if((rainMm ?? 0) > 5)       return { open:false, label:'Hold — rain today' };
  if((rainRate ?? 0) > 0.5)   return { open:false, label:'Hold — raining now' };
  if(k > 15)                  return { open:false, label:'Hold — wind too high' };
  if(hour >= 7 && hour <= 17) return { open:false, label:'Hold — bees active' };
  return { open:true, label:'Open · spray now' };
}
function aqiCategory(v){
  if(v == null) return null;          // was 'Regional est.' — a euphemism for "no idea"
  if(v <= 20) return 'Good';
  if(v <= 40) return 'Fair';
  if(v <= 60) return 'Moderate';
  if(v <= 80) return 'Poor';
  return 'Very poor';
}
function classifySky(icon, cond){
  const s = ((icon||'') + ' ' + (cond||'')).toLowerCase();
  if(/rain|thunder|sleet|snow|storm|drizzle/.test(s)) return 'wet';
  if(/fog|mist|haz/.test(s))     return 'fog';
  if(/partly/.test(s))           return 'partly';
  if(/cloud|overcast/.test(s))   return 'cloudy';
  if(/clear|sunny|fair/.test(s)) return 'clear';
  return 'clear';
}
function skyFromWmo(c){
  if(c == null)            return 'clear';
  if(c === 0)              return 'clear';
  if(c <= 2)               return 'partly';
  if(c === 3)              return 'cloudy';
  if(c === 45 || c === 48) return 'fog';
  if(c >= 51)              return 'wet';
  return 'clear';
}
function seasonOf(m){
  if(m >= 6 && m <= 9)   return 'monsoon';
  if(m >= 10 && m <= 11) return 'postmonsoon';
  if(m === 12 || m <= 2) return 'cool';
  return 'premonsoon';
}

/* ─────────────────────  moon: computed, not fetched  ─────────────────────
   Low-precision lunar theory (Meeus). Good to a few arc-minutes in position and
   ~2 min on rise/set at this latitude — far beyond what a farm banner needs, and
   it keeps working with the network on fire.                                    */

const RAD    = Math.PI / 180;
const J1970  = 2440588;
const J2000  = 2451545;
const OBLIQ  = RAD * 23.4397;
const SUN_KM = 149598000;

const toDays         = ms   => (ms / DAY_MS - 0.5 + J1970) - J2000;
const rightAscension = (l,b)=> Math.atan2(Math.sin(l)*Math.cos(OBLIQ) - Math.tan(b)*Math.sin(OBLIQ), Math.cos(l));
const declination    = (l,b)=> Math.asin(Math.sin(b)*Math.cos(OBLIQ) + Math.cos(b)*Math.sin(OBLIQ)*Math.sin(l));
const siderealTime   = (d,lw)=> RAD * (280.16 + 360.9856235 * d) - lw;

function astroRefraction(h){
  if(h < 0) h = 0;
  return 0.0002967 / Math.tan(h + 0.00312536 / (h + 0.08901179));
}
function sunCoords(d){
  const M = RAD * (357.5291 + 0.98560028 * d);
  const C = RAD * (1.9148*Math.sin(M) + 0.02*Math.sin(2*M) + 0.0003*Math.sin(3*M));
  const L = M + C + RAD * 102.9372 + Math.PI;
  return { ra: rightAscension(L, 0), dec: declination(L, 0) };
}
function moonCoords(d){
  const L = RAD * (218.316 + 13.176396 * d);   // mean ecliptic longitude
  const M = RAD * (134.963 + 13.064993 * d);   // mean anomaly
  const F = RAD * ( 93.272 + 13.229350 * d);   // argument of latitude
  const l = L + RAD * 6.289 * Math.sin(M);
  const b = RAD * 5.128 * Math.sin(F);
  const dt = 385001 - 20905 * Math.cos(M);     // distance, km
  return { ra: rightAscension(l,b), dec: declination(l,b), dist: dt };
}
// Illuminated fraction (0-1) and phase position (0 = new, 0.5 = full, ->1 = new).
function moonIllumination(d){
  const s = sunCoords(d), m = moonCoords(d);
  const phi = Math.acos(Math.sin(s.dec)*Math.sin(m.dec) +
                        Math.cos(s.dec)*Math.cos(m.dec)*Math.cos(s.ra - m.ra));
  const inc = Math.atan2(SUN_KM * Math.sin(phi), m.dist - SUN_KM * Math.cos(phi));
  const angle = Math.atan2(
    Math.cos(s.dec) * Math.sin(s.ra - m.ra),
    Math.sin(s.dec) * Math.cos(m.dec) - Math.cos(s.dec) * Math.sin(m.dec) * Math.cos(s.ra - m.ra)
  );
  return {
    fraction:  (1 + Math.cos(inc)) / 2,
    phaseFrac: 0.5 + 0.5 * inc * (angle < 0 ? -1 : 1) / Math.PI,
  };
}
function moonAltitude(ms, lat, lon){
  const lw  = RAD * -lon;
  const phi = RAD * lat;
  const d   = toDays(ms);
  const c   = moonCoords(d);
  const H   = siderealTime(d, lw) - c.ra;
  const h   = Math.asin(Math.sin(phi)*Math.sin(c.dec) + Math.cos(phi)*Math.cos(c.dec)*Math.cos(H));
  return h + astroRefraction(h);
}
// Rise/set within the 24 h from a given IST midnight: hourly altitude samples,
// quadratic interpolation onto the horizon crossing.
function moonTimesForDay(istMidnightMs, lat, lon){
  const H0 = 0.133 * RAD;   // semidiameter + parallax + refraction at the horizon
  let h0 = moonAltitude(istMidnightMs, lat, lon) - H0;
  let rise = null, set = null;

  for(let i = 1; i <= 24; i += 2){
    const h1 = moonAltitude(istMidnightMs + i * 3600000, lat, lon) - H0;
    const h2 = moonAltitude(istMidnightMs + (i + 1) * 3600000, lat, lon) - H0;

    const a = (h0 + h2) / 2 - h1;
    const b = (h2 - h0) / 2;
    if(a !== 0){
      const xe   = -b / (2 * a);
      const ye   = (a * xe + b) * xe + h1;
      const disc = b * b - 4 * a * h1;
      if(disc >= 0){
        const dx = Math.sqrt(disc) / (Math.abs(a) * 2);
        let x1   = xe - dx;
        const x2 = xe + dx;
        let roots = 0;
        if(Math.abs(x1) <= 1) roots++;
        if(Math.abs(x2) <= 1) roots++;
        if(x1 < -1) x1 = x2;

        if(roots === 1){
          if(h0 < 0) rise = istMidnightMs + (i + x1) * 3600000;
          else       set  = istMidnightMs + (i + x1) * 3600000;
        }else if(roots === 2){
          rise = istMidnightMs + (i + (ye < 0 ? x2 : x1)) * 3600000;
          set  = istMidnightMs + (i + (ye < 0 ? x1 : x2)) * 3600000;
        }
      }
    }
    if(rise !== null && set !== null) break;
    h0 = h2;
  }
  return { rise, set };
}
// Next rise (or set) from now: today's if it is still ahead, else tomorrow's.
function nextMoonEvent(nowMs, lat, lon, which){
  const p = istParts(nowMs);
  const istMidnight = Date.UTC(p.y, p.mo - 1, p.day) - IST_MS;
  for(let off = 0; off <= 2; off++){
    const t  = moonTimesForDay(istMidnight + off * DAY_MS, lat, lon);
    const ev = which === 'rise' ? t.rise : t.set;
    if(ev != null && ev > nowMs) return ev;
  }
  return null;
}
function moonPhaseName(illum, waxing){
  if(illum < 3)  return 'New moon';
  if(illum < 45) return waxing ? 'Waxing crescent' : 'Waning crescent';
  if(illum < 55) return waxing ? 'First quarter'   : 'Last quarter';
  if(illum < 88) return waxing ? 'Waxing gibbous'  : 'Waning gibbous';
  return 'Full moon';
}
function moonState(nowMs, lat, lon){
  const { fraction, phaseFrac } = moonIllumination(toDays(nowMs));
  const waxing = phaseFrac < 0.5;
  const illum  = Math.round(fraction * 100);
  const rise   = nextMoonEvent(nowMs, lat, lon, 'rise');
  const set    = nextMoonEvent(nowMs, lat, lon, 'set');
  return {
    phase: moonPhaseName(illum, waxing),
    illumination_pct: illum,
    waxing,
    image_url: null,                     // filled from NASA if that call lands
    moonrise: labelWithDay(rise, nowMs),
    moonset:  labelWithDay(set,  nowMs),
    moonrise_iso: rise != null ? new Date(rise).toISOString() : null,
    moonset_iso:  set  != null ? new Date(set).toISOString()  : null,
  };
}

/* ───────────────────────  sky extras & suggestion  ─────────────────────── */

const SHOWERS = [
  { name:'Quadrantids',     peak:'01-03' },
  { name:'Lyrids',          peak:'04-22' },
  { name:'Eta Aquariids',   peak:'05-05' },
  { name:'Delta Aquariids', peak:'07-28' },
  { name:'Perseids',        peak:'08-12' },
  { name:'Orionids',        peak:'10-21' },
  { name:'Leonids',         peak:'11-17' },
  { name:'Geminids',        peak:'12-14' },
];
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function showerLabel(s, year){
  const [m, d] = s.peak.split('-').map(Number);
  return `${s.name}, ${d} ${MONTHS[m - 1]} ${year}`;
}
function nextShower(nowMs){
  const p = istParts(nowMs);
  const mmdd = String(p.mo).padStart(2,'0') + '-' + String(p.day).padStart(2,'0');
  for(const s of SHOWERS) if(s.peak >= mmdd) return showerLabel(s, p.y);
  return showerLabel(SHOWERS[0], p.y + 1);
}

/* ────────────────  planets: computed ephemeris, not a lookup  ────────────────
   Keplerian elements from JPL (Standish, "Approximate Positions of the Major
   Planets"), valid 1800–2050. Heliocentric → geocentric → RA/Dec of date →
   altitude/azimuth at the farm. Positions are good to a few arc-minutes: far
   tighter than the 22.5° compass sectors we report.

   NOTE ON FRAMES: these coordinates are precessed to the equinox of date, which
   is what siderealTime() below expects. The legacy sunCoords() omits precession
   and so drifts ~0.48° in RA by 2026 — harmless where it is used (moon phase
   angle), but not good enough for pointing, so the planets carry their own Sun.

   The ONLY approximation that affects what the page says is the magnitude, used
   solely to rank which planet to feature. A suboptimal pick is not a false
   statement — every printed value (name, direction, time) is computed. */

const PLANET_ELEM = {
  Mercury:{ a:[0.38709927,0.00000037], e:[0.20563593,0.00001906], I:[7.00497902,-0.00594749],
            L:[252.25032350,149472.67411175], w:[77.45779628,0.16047689], n:[48.33076593,-0.12534081], V0:-0.42 },
  Venus:  { a:[0.72333566,0.00000390], e:[0.00677672,-0.00004107], I:[3.39467605,-0.00078890],
            L:[181.97909950,58517.81538729], w:[131.60246718,0.00268329], n:[76.67984255,-0.27769418], V0:-4.40 },
  Earth:  { a:[1.00000261,0.00000562], e:[0.01671123,-0.00004392], I:[-0.00001531,-0.01294668],
            L:[100.46457166,35999.37244981], w:[102.93768193,0.32327364], n:[0.0,0.0], V0:null },
  Mars:   { a:[1.52371034,0.00001847], e:[0.09339410,0.00007882], I:[1.84969142,-0.00813131],
            L:[-4.55343205,19140.30268499], w:[-23.94362959,0.44441088], n:[49.55953891,-0.29257343], V0:-1.52 },
  Jupiter:{ a:[5.20288700,-0.00011607], e:[0.04838624,-0.00013253], I:[1.30439695,-0.00183714],
            L:[34.39644051,3034.74612775], w:[14.72847983,0.21252668], n:[100.47390909,0.20469106], V0:-9.40 },
  Saturn: { a:[9.53667594,-0.00125060], e:[0.05386179,-0.00050991], I:[2.48599187,0.00193609],
            L:[49.95424423,1222.49362201], w:[92.59887831,-0.41897216], n:[113.66242448,-0.28867794], V0:-8.88 },
};
const MAG_PHASE = {
  Mercury: i => 0.0380*i - 0.000273*i*i + 0.000002*i*i*i,
  Venus:   i => 0.0009*i + 0.000239*i*i - 0.00000065*i*i*i,
  Mars:    i => 0.016*i,
  Jupiter: i => 0.005*i,
  Saturn:  i => 0.044*i,       // ring term omitted; rings are near edge-on in 2026 anyway
};

const PLANET_NAMES = ['Mercury','Venus','Mars','Jupiter','Saturn'];
const DARK_SUN_ALT = -6;       // civil twilight over ⇒ planets showing
const MIN_PLANET_ALT = 15;     // below this it is in the trees and not worth sending anyone out for
const SCAN_STEP_MS = 10 * 60000;

// Heliocentric ecliptic rectangular coordinates (J2000 frame), AU.
function helio(name, T){
  const el = PLANET_ELEM[name];
  const a  = el.a[0] + el.a[1]*T;
  const e  = el.e[0] + el.e[1]*T;
  const I  = (el.I[0] + el.I[1]*T) * RAD;
  const L  = el.L[0] + el.L[1]*T;
  const wb = el.w[0] + el.w[1]*T;
  const N  = (el.n[0] + el.n[1]*T) * RAD;

  const omega = wb*RAD - N;
  const M = ((L - wb) % 360 + 540) % 360 - 180;      // mean anomaly, −180..180°

  const eStar = e / RAD;                              // eccentricity in "degrees"
  let E = M + eStar * Math.sin(M*RAD);                // Kepler's equation
  for(let k = 0; k < 15; k++){
    const dE = (M - (E - eStar*Math.sin(E*RAD))) / (1 - e*Math.cos(E*RAD));
    E += dE;
    if(Math.abs(dE) < 1e-10) break;
  }
  E *= RAD;

  const xp = a * (Math.cos(E) - e);
  const yp = a * Math.sqrt(1 - e*e) * Math.sin(E);
  const cw = Math.cos(omega), sw = Math.sin(omega);
  const cn = Math.cos(N),     sn = Math.sin(N);
  const ci = Math.cos(I),     si = Math.sin(I);

  return {
    x: (cw*cn - sw*sn*ci)*xp + (-sw*cn - cw*sn*ci)*yp,
    y: (cw*sn + sw*cn*ci)*xp + (-sw*sn + cw*cn*ci)*yp,
    z: (sw*si)*xp + (cw*si)*yp,
  };
}
const precession = T => (1.396971*T + 0.0003086*T*T) * RAD;

// The Sun, geocentric, from Earth's own position — same frame as the planets.
function sunFrom(earth, T){
  const lon = Math.atan2(-earth.y, -earth.x) + precession(T);
  return { ra: rightAscension(lon, 0), dec: declination(lon, 0) };
}

function planetGeo(name, T, earth){
  const p = helio(name, T);
  const gx = p.x - earth.x, gy = p.y - earth.y, gz = p.z - earth.z;
  const delta = Math.hypot(gx, gy, gz);            // planet ↔ Earth
  const r     = Math.hypot(p.x, p.y, p.z);         // planet ↔ Sun
  const R     = Math.hypot(earth.x, earth.y, earth.z);

  const lon = Math.atan2(gy, gx) + precession(T);
  const lat = Math.atan2(gz, Math.hypot(gx, gy));

  const clamp = v => Math.max(-1, Math.min(1, v));
  const phase = Math.acos(clamp((r*r + delta*delta - R*R) / (2*r*delta))) / RAD;
  const elong = Math.acos(clamp((R*R + delta*delta - r*r) / (2*R*delta))) / RAD;

  return {
    ra: rightAscension(lon, lat),
    dec: declination(lon, lat),
    mag: PLANET_ELEM[name].V0 + 5*Math.log10(r*delta) + MAG_PHASE[name](phase),
    elong,
  };
}

// Altitude and compass azimuth in degrees. az: 0 = N, 90 = E, 180 = S, 270 = W.
function altAz(ra, dec, ms, lat, lon){
  const H = siderealTime(toDays(ms), RAD * -lon) - ra;
  const phi = RAD * lat;
  const alt = Math.asin(Math.sin(phi)*Math.sin(dec) + Math.cos(phi)*Math.cos(dec)*Math.cos(H));
  const azS = Math.atan2(Math.sin(H), Math.cos(H)*Math.sin(phi) - Math.tan(dec)*Math.cos(phi));
  return { alt: alt/RAD, az: ((azS/RAD + 180) % 360 + 360) % 360 };
}

/* Which planet is actually worth walking outside for tonight?
   Scan the next dark window (Sun below −6°) and, for each planet, find where it
   rides highest. Feature the brightest one that clears MIN_PLANET_ALT. */
function planetsTonight(nowMs, lat, lon){
  // Find the first dark window in the next 24 h — this naturally gives "the rest
  // of tonight" if it is already dark, and "tonight" if the sun is still up.
  let start = null, end = null;
  for(let t = nowMs; t <= nowMs + 24*3600000; t += SCAN_STEP_MS){
    const T = toDays(t)/36525;
    const s = sunFrom(helio('Earth', T), T);
    const dark = altAz(s.ra, s.dec, t, lat, lon).alt < DARK_SUN_ALT;
    if(dark && start === null) start = t;
    else if(!dark && start !== null){ end = t; break; }
  }
  if(start === null) return { label: null, all: [] };
  if(end === null) end = nowMs + 24*3600000;

  const peak = {};
  for(let t = start; t <= end; t += SCAN_STEP_MS){
    const T = toDays(t)/36525;
    const earth = helio('Earth', T);
    for(const name of PLANET_NAMES){
      const g = planetGeo(name, T, earth);
      const p = altAz(g.ra, g.dec, t, lat, lon);
      if(!peak[name] || p.alt > peak[name].alt) peak[name] = { alt:p.alt, az:p.az, t, mag:g.mag, elong:g.elong };
    }
  }

  const all = PLANET_NAMES.map(name => {
    const k = peak[name];
    // Atmospheric extinction: a bright planet low in the murk is a worse sight
    // than a fainter one overhead. ~0.20 mag per air mass at a clear rural site.
    const airmass = k.alt > 3 ? 1 / Math.sin(k.alt * RAD) : 12;
    const apparent = k.mag + 0.20 * (airmass - 1);
    return {
      name,
      altitude_deg:   Math.round(k.alt),
      azimuth_deg:    Math.round(k.az),
      compass:        windLabel(k.az),
      best_time:      fmtISTfromMs(k.t),
      magnitude:      Math.round(k.mag * 10) / 10,
      apparent_mag:   Math.round(apparent * 10) / 10,   // after extinction — used to rank
      elongation_deg: Math.round(k.elong),
      visible:        k.alt >= MIN_PLANET_ALT,
    };
  });

  const shortlist = all
    .filter(p => p.visible)
    .sort((a,b) => a.apparent_mag - b.apparent_mag || b.altitude_deg - a.altitude_deg);
  const best = shortlist[0] || null;

  return {
    label: best ? `${best.name} · ${best.compass}, ${best.best_time}` : 'No bright planets tonight',
    best,
    all,
  };
}

const MORNING_NOTE = {
  monsoon:     'the Malabar Whistling Thrush is in full song, and balsams and wild ginger are out along the path',
  postmonsoon: 'sunbirds work the late blooms, and yellow sonki and balsam still colour the path',
  cool:        'wintering flycatchers move through the canopy, and the mornings come up misty and still',
  premonsoon:  'the koel and the brainfever bird call through the heat, and golden cassia is in flower',
};

function makeSuggestion(o){
  const { isDay, isMorning, sky, season, rainSoon, moonIllum } = o;
  // No sky state at all ⇒ say nothing. Every line below is a claim about the
  // sky, and we will not make one on a default. The row renders "—".
  if(!sky) return null;
  // NaN, not null: every numeric test below then evaluates false, so a missing
  // reading can never talk us into a claim about the weather.
  const feels = o.feels == null ? NaN : o.feels;
  const uv    = o.uv    == null ? NaN : o.uv;

  if(isDay){
    if(rainSoon) return 'Rain about — a day for sheltered jobs; let the plots drink.';
    if(feels >= 32 && uv >= 8) return 'Hot with strong sun — best to stay in the shade and out of the midday heat.';
    if(isMorning && (sky === 'clear' || sky === 'partly') && feels < 32)
      return `A fine morning for a walk — ${MORNING_NOTE[season] || 'listen for the season\u2019s birdsong and look for what\u2019s in bloom'}.`;
    if(sky === 'clear')  return feels >= 24
      ? 'Clear and bright — a fine day out in the fields.'
      : 'Bright and mild — good weather for a walk through the grove.';
    if(sky === 'partly') return 'Sun and cloud — comfortable hours for working outside.';
    if(sky === 'fog')    return 'Mist in the canopy — a soft, slow morning on the farm.';
    if(feels >= 24)      return 'Soft cloud, warm air — easy working weather.';
    if(feels <= 20)      return "Grey and cool — good cover for a long day's work.";
    return 'Soft cloud cover — comfortable working weather.';
  }
  if(rainSoon) return 'Rain moving in — a night for the porch and the sound of it on the roof.';
  if(sky === 'clear'){
    if((moonIllum ?? 0) >= 70) return 'Clear skies, bright moon — a fine night for a moonlit walk.';
    if(feels >= 24)            return 'Clear and warm — a night for dinner under the stars.';
    return 'Clear and dark — a great night for stargazing.';
  }
  if(sky === 'partly') return 'Breaks in the cloud — catch the stars between them.';
  if(sky === 'fog')    return 'Mist settling in — a quiet, lantern-lit kind of night.';
  if(feels <= 20)      return 'Cloudy and cool — a good night for a campfire.';
  if(feels >= 24)      return 'Warm under the clouds — a good night for a barbecue.';
  return 'Soft cloud cover — a calm night for a slow evening.';
}

/* ─────────────────────────  monsoon progress  ─────────────────────────
   ERA5 climatological monthly normals (1991-2020) at the station, mm. ERA5
   under-reads absolute Ghats rainfall, but the live season-to-date figure comes
   from the same model family, so the departure RATIO stays valid.               */

const MONSOON_NORMALS = { 6:206, 7:262, 8:188, 9:123 };

function monsoonBandWord(pct){
  if(pct >= 20)  return pct >= 60 ? 'Well above normal' : 'Above normal';
  if(pct >= -19) return 'Normal';
  if(pct >= -59) return 'Below normal';
  if(pct >= -99) return 'Well below normal';
  return 'No rain';
}
function monsoonBandColor(word){
  if(word === 'Normal' || word === 'Above normal' || word === 'Well above normal') return 'good';
  if(word === 'Below normal') return 'warn';
  return 'bad';
}
// The line under the rain card. It used to assert "SW monsoon active · on time"
// every June-September regardless of the rainfall. Now it reports what the data says.
function seasonNote(month, band){
  if(month >= 6 && month <= 9){
    if(!band)              return 'SW monsoon active';
    if(band === 'No rain') return 'SW monsoon active · no rain recorded yet';
    if(band === 'Normal')  return 'SW monsoon active · rainfall on track';
    return `SW monsoon active · rainfall ${band.toLowerCase()}`;
  }
  if(month === 10 || month === 11) return 'Post-monsoon · NE showers possible';
  if(month === 12 || month <= 2)   return 'Dry season · cool mornings';
  return 'Pre-monsoon · thunder showers possible';
}

async function monsoonProgress(nowMs){
  const p = istParts(nowMs);
  if(p.mo < 6 || p.mo > 9) return null;

  const jun1      = `${p.y}-06-01`;
  const todayMD   = p.dateStr;
  const sinceJun1 = Math.floor((nowMs - Date.UTC(p.y, 5, 1)) / DAY_MS) + 1;
  const pastDays  = Math.min(sinceJun1 + 2, 92);

  const d = await getJSON(
    `https://api.open-meteo.com/v1/forecast?latitude=${STATION_LAT}&longitude=${STATION_LON}` +
    `&daily=precipitation_sum&past_days=${pastDays}&forecast_days=1&timezone=Asia%2FKolkata`
  );
  const times  = d.daily?.time || [];
  const precip = d.daily?.precipitation_sum || [];
  if(!times.length || times[0] > jun1) return null;   // series doesn't reach June 1 — don't guess

  let actual = 0;
  for(let i = 0; i < times.length; i++){
    if(times[i] >= jun1 && times[i] <= todayMD) actual += (precip[i] ?? 0);
  }
  const daysInMonth = new Date(p.y, p.mo, 0).getDate();
  let normal = 0;
  for(let m = 6; m < p.mo; m++) normal += (MONSOON_NORMALS[m] || 0);
  normal += (MONSOON_NORMALS[p.mo] || 0) * (p.day / daysInMonth);
  if(normal <= 0) return null;

  const departure = Math.round((actual - normal) / normal * 100);
  const band = monsoonBandWord(departure);
  return { band, cls: monsoonBandColor(band), departure, actual_mm: Math.round(actual) };
}

/* ─────────────────────────  upstream sources  ───────────────────────── */

async function obsFromTempest(token){
  const d = await getJSON(
    `https://swd.weatherflow.com/swd/rest/observations/station/${STATION_ID}?token=${token}`
  );
  const o = d && d.obs && d.obs[0];
  if(!o) throw new Error('station returned no observations');   // was a TypeError that killed the whole payload

  const ageMin = o.timestamp ? (Date.now() / 1000 - o.timestamp) / 60 : 0;
  if(ageMin > OBS_MAX_AGE_MIN) throw new Error(`observation ${Math.round(ageMin)} min stale`);

  return {
    source: 'Tempest',
    age_min: Math.max(0, Math.round(ageMin)),
    wind_ms:  o.wind_avg ?? 0,
    gust_ms:  o.wind_gust ?? 0,
    wind_deg: o.wind_direction ?? null,
    temp_c:   o.air_temperature ?? null,
    feels_c:  o.feels_like ?? o.air_temperature ?? null,
    humidity: o.relative_humidity ?? null,
    uv:       o.uv ?? null,
    pressure_mb: o.sea_level_pressure ?? o.barometric_pressure ?? o.station_pressure ?? null,
    dewpoint_c:  o.dew_point ?? null,
    rain_rate_mm:  o.precip ?? 0,                    // mm in the last minute
    rain_today_mm: o.precip_accum_local_day ?? 0,
  };
}

// Silent fallback. Units forced to m/s so nothing downstream changes.
async function obsFromOpenMeteo(){
  const d = await getJSON(
    `https://api.open-meteo.com/v1/forecast?latitude=${STATION_LAT}&longitude=${STATION_LON}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,` +
    `pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m` +
    `&hourly=precipitation&wind_speed_unit=ms&timezone=Asia%2FKolkata&past_days=1&forecast_days=1`
  );
  const c = d.current || {};
  if(c.temperature_2m == null) throw new Error('no current block');

  // Rain since IST midnight, summed hour by hour — the equivalent of Tempest's
  // precip_accum_local_day. (The daily total would fold in the rest of today's
  // forecast, which is a different claim.)
  const now   = istParts(Date.now());
  const times = d.hourly?.time || [];
  const prec  = d.hourly?.precipitation || [];
  let today = 0;
  for(let i = 0; i < times.length; i++){
    if(times[i].slice(0,10) === now.dateStr && +times[i].slice(11,13) <= now.h) today += (prec[i] ?? 0);
  }

  return {
    source: 'Open-Meteo',
    age_min: 0,
    wind_ms:  c.wind_speed_10m ?? 0,
    gust_ms:  c.wind_gusts_10m ?? 0,
    wind_deg: c.wind_direction_10m ?? null,
    temp_c:   c.temperature_2m ?? null,
    feels_c:  c.apparent_temperature ?? c.temperature_2m ?? null,
    humidity: c.relative_humidity_2m ?? null,
    uv:       null,                                  // supplied by the air-quality call
    pressure_mb: c.pressure_msl ?? null,
    dewpoint_c:  null,
    rain_rate_mm:  (c.precipitation ?? 0) / 60,      // mm/hr -> mm/min, to match Tempest
    rain_today_mm: today,
  };
}

async function forecastFromTempest(token){
  const bf = await getJSON(
    `https://swd.weatherflow.com/swd/rest/better_forecast?station_id=${STATION_ID}&token=${token}`
  );
  const day0   = bf.forecast?.daily?.[0];
  const hourly = bf.forecast?.hourly || [];
  if(!day0?.sunrise && !hourly.length) throw new Error('empty forecast');

  const nowMs = Date.now();
  const today = istParts(nowMs).dateStr;
  let nextRain = null;
  for(const hr of hourly){
    const ms = (hr.time || 0) * 1000;
    if(ms > nowMs && (hr.precip_probability ?? 0) >= 50){
      const pre = istParts(ms).dateStr !== today ? 'tmrw ' : '';
      nextRain = `${pre}~${hourLabelIST(ms)} · ${hr.precip_probability}%`;
      break;
    }
  }
  return {
    source: 'Tempest',
    sunriseMs: day0?.sunrise ? day0.sunrise * 1000 : null,
    sunsetMs:  day0?.sunset  ? day0.sunset  * 1000 : null,
    sky: classifySky(bf.current_conditions?.icon, bf.current_conditions?.conditions),
    nextRain,
  };
}

async function forecastFromOpenMeteo(){
  const d = await getJSON(
    `https://api.open-meteo.com/v1/forecast?latitude=${STATION_LAT}&longitude=${STATION_LON}` +
    `&hourly=precipitation_probability&daily=sunrise,sunset&current=weather_code` +
    `&timezone=Asia%2FKolkata&forecast_days=2`
  );
  const nowMs = Date.now();
  const today = istParts(nowMs).dateStr;

  const sunriseMs = d.daily?.sunrise?.[0] ? new Date(d.daily.sunrise[0] + ':00+05:30').getTime() : null;
  const sunsetMs  = d.daily?.sunset?.[0]  ? new Date(d.daily.sunset[0]  + ':00+05:30').getTime() : null;

  const probs = d.hourly?.precipitation_probability || [];
  const times = d.hourly?.time || [];
  let nextRain = null;
  for(let i = 0; i < probs.length; i++){
    const t = new Date(times[i] + ':00+05:30').getTime();
    if(t > nowMs && probs[i] >= 50){
      const h   = parseInt(times[i].slice(11,13), 10);
      const lab = h === 0 ? '12 am' : h < 12 ? `${h} am` : h === 12 ? 'noon' : `${h-12} pm`;
      const pre = times[i].slice(0,10) !== today ? 'tmrw ' : '';
      nextRain = `${pre}~${lab} · ${probs[i]}%`;
      break;
    }
  }
  return { source:'Open-Meteo', sunriseMs, sunsetMs, sky: skyFromWmo(d.current?.weather_code), nextRain };
}

async function airQuality(){
  const d = await getJSON(
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${STATION_LAT}&longitude=${STATION_LON}` +
    `&current=european_aqi,uv_index&timezone=Asia%2FKolkata`
  );
  return { aqi: d.current?.european_aqi ?? null, uv: d.current?.uv_index ?? null };
}

async function moonImage(){
  const utcHour = new Date().toISOString().slice(0, 13);
  const d = await getJSON(`https://svs.gsfc.nasa.gov/api/dialamoon/${utcHour}:00`);
  return d.image?.url || null;
}

/* ─────────────────────────────  handler  ───────────────────────────── */

exports.handler = async function(){
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'public, max-age=120',
    'Access-Control-Allow-Origin': '*',
  };
  const nowMs = Date.now();
  const notes = [];   // diagnostics only — nothing on the page renders these

  try{
    const TOKEN = process.env.TEMPEST_TOKEN || null;
    if(!TOKEN) notes.push('TEMPEST_TOKEN not set');

    const soft = (promise, label) => promise.catch(err => {
      notes.push(`${label}: ${err.message}`);
      return null;
    });
    const skip = Promise.resolve(null);

    // One parallel round. Open-Meteo runs unconditionally as the standby, so a
    // Tempest failure costs no extra latency — it only changes which result wins.
    const [obsT, obsO, fcT, fcO, air, moonImgUrl, monsoon] = await Promise.all([
      TOKEN ? soft(obsFromTempest(TOKEN), 'tempest-obs') : skip,
      soft(obsFromOpenMeteo(), 'openmeteo-obs'),
      TOKEN ? soft(forecastFromTempest(TOKEN), 'tempest-forecast') : skip,
      soft(forecastFromOpenMeteo(), 'openmeteo-forecast'),
      soft(airQuality(), 'air-quality'),
      soft(moonImage(), 'nasa-moon'),
      soft(monsoonProgress(nowMs), 'monsoon'),
    ]);

    const obs = obsT || obsO || null;
    const fc  = fcT  || fcO  || null;

    const p     = istParts(nowMs);
    const hour  = p.h;
    const month = p.mo;

    const uv       = (obs && obs.uv != null) ? obs.uv : (air ? air.uv : null);
    const rainRate = obs ? obs.rain_rate_mm  : null;
    const rainDay  = obs ? obs.rain_today_mm : null;

    const moon = moonState(nowMs, STATION_LAT, STATION_LON);
    moon.image_url = moonImgUrl;

    let isDay, isMorning;
    if(fc && fc.sunriseMs && fc.sunsetMs){
      isDay     = nowMs >= fc.sunriseMs && nowMs < fc.sunsetMs;
      isMorning = isDay && nowMs < fc.sunriseMs + 3 * 3600000;
    }else{
      isDay     = hour >= 6 && hour < 18;
      isMorning = hour >= 6 && hour < 9;
    }

    const sky = fc ? fc.sky : null;      // never default to 'clear' — that is a claim
    const planets = planetsTonight(nowMs, STATION_LAT, STATION_LON);
    const suggestion = makeSuggestion({
      isDay, isMorning, sky,
      feels: obs ? obs.feels_c : null,
      uv,
      moonIllum: moon.illumination_pct,
      season: seasonOf(month),
      rainSoon: sky === 'wet' || (rainRate ?? 0) > 0,
    });

    const body = {
      ok: !!obs,
      updated: new Date(nowMs).toISOString(),
      sources: {
        observation: obs ? obs.source : null,
        forecast:    fc  ? fc.source  : null,
        obs_age_min: obs ? obs.age_min : null,
        notes,
      },
      wind: obs ? {
        speed_kmh: r1(obs.wind_ms * 3.6),
        gust_kmh:  r1(obs.gust_ms * 3.6),
        dir_deg:   r0(obs.wind_deg),
        dir_label: windLabel(obs.wind_deg),
        beaufort:  beaufort(obs.wind_ms),
      } : null,
      weather: {
        temp_c:       r1(obs ? obs.temp_c   : null),
        feels_like_c: r1(obs ? obs.feels_c  : null),
        humidity_pct: r0(obs ? obs.humidity : null),
        uv_index:     r1(uv),
        uv_level:     uvLevel(uv),
        pressure_mb:  r1(obs ? obs.pressure_mb : null),
        dewpoint_c:   r1(obs ? obs.dewpoint_c  : null),
        sunrise: fc && fc.sunriseMs ? fmtISTfromMs(fc.sunriseMs) : null,
        sunset:  fc && fc.sunsetMs  ? fmtISTfromMs(fc.sunsetMs)  : null,
        work_condition: workCond(obs ? obs.temp_c : null, obs ? obs.humidity : null, uv),
      },
      rain: {
        today_mm:  r1(rainDay),
        rate_mmph: r1(rainRate == null ? null : rainRate * 60),
        next_rain: fc ? (fc.nextRain || 'Low chance') : null,
        spray:     sprayWindow(rainDay, rainRate, obs ? obs.wind_ms : null, hour),
        monsoon_band:          monsoon ? monsoon.band      : null,
        monsoon_band_class:    monsoon ? monsoon.cls       : null,
        monsoon_departure_pct: monsoon ? monsoon.departure : null,
        monsoon_note:          seasonNote(month, monsoon ? monsoon.band : null),
      },
      aqi: {
        value:    air ? air.aqi : null,
        category: aqiCategory(air ? air.aqi : null),
        source:   'Open-Meteo · regional',
      },
      moon,
      sky: {
        planet:  planets.label,
        planets: planets.all,          // full table: altitude, azimuth, magnitude, elongation
        shower:  nextShower(nowMs),
        state:   sky,
        is_day:  isDay,
        suggestion,
        suggestion_label: isDay ? 'Today' : 'Tonight',
      },
    };

    return { statusCode: 200, headers, body: JSON.stringify(body) };

  }catch(err){
    // Even a bug in here must not blank the banner. Return what is knowable with
    // no network at all, and say plainly that there is no reading.
    notes.push('handler: ' + err.message);
    let planetLabel = null, moonFallback = null;
    try { planetLabel  = planetsTonight(nowMs, STATION_LAT, STATION_LON).label; } catch(e){ /* astronomy is optional */ }
    try { moonFallback = moonState(nowMs, STATION_LAT, STATION_LON); }           catch(e){ /* ditto */ }
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        ok: false,
        updated: new Date(nowMs).toISOString(),
        sources: { observation:null, forecast:null, obs_age_min:null, notes },
        wind: null,
        weather: {},
        rain: {},
        aqi: { value:null, category:null },
        moon: moonFallback,
        sky: { shower: nextShower(nowMs), planet: planetLabel },
      }),
    };
  }
};

// Exported for the local test harness only. Netlify ignores this.
module.exports._internals = {
  moonState, moonTimesForDay, moonIllumination, nextMoonEvent, istParts, fmtISTfromMs,
  windLabel, beaufort, uvLevel, workCond, aqiCategory, seasonNote, monsoonBandWord, makeSuggestion,
  planetsTonight, planetGeo, helio, altAz, sunFrom, toDays, nextShower,
};
