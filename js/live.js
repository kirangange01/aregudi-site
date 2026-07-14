/* live.js — field readings, BirdNET, and trail-camera strip
   Reads data/live.json, which the Pi / n8n pipeline overwrites. No API token in
   the browser.

   THE RULE THAT MATTERS: a reading older than MAX_AGE_H is NOT shown. The old
   version rendered whatever was in the file and stamped it with a time-only
   label ("updated 08:40 IST"), so a six-week-old snapshot read as this morning.
   A stale feed is now indistinguishable from no feed — which is the truth. */
(function () {
  if (!document.querySelector('[data-live], [data-trailcam], [data-r-moist]')) return;

  var SRC       = window.AREGUDI_LIVE_URL || 'data/live.json';
  var MAX_AGE_H = 6;                      // older than this ⇒ treat as not connected
  var DASH      = '\u2014';

  function ageHours(iso) {
    var t = new Date(iso).getTime();
    if (isNaN(t)) return Infinity;
    return (Date.now() - t) / 3600000;
  }

  function rel(iso) {
    var t = new Date(iso).getTime();
    if (isNaN(t)) return '';
    var mins = Math.round((Date.now() - t) / 60000);
    if (mins < 1)  return 'just now';
    if (mins < 60) return mins + ' min ago';
    var hrs = Math.round(mins / 60);
    if (hrs < 24)  return hrs + ' hr ago';
    return Math.round(hrs / 24) + ' d ago';
  }

  /* Time only if it is today; otherwise the date too. A time-only stamp on an
     old reading is what made the stale feed look live. */
  function stamp(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var opts = { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' };
    var sameDay = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) ===
                  new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    if (!sameDay) { opts.day = '2-digit'; opts.month = 'short'; }
    return 'updated ' + d.toLocaleString('en-IN', opts) + ' IST';
  }

  function set(sel, val) {
    if (val === null || val === undefined || val === '') return;
    document.querySelectorAll(sel).forEach(function (el) { el.textContent = val; });
  }

  /* Nothing usable: every reading reads "—" and the strip says so. */
  function blank(message) {
    ['[data-r-moist]', '[data-r-ph]', '[data-r-soiltemp]', '[data-r-airtemp]',
     '[data-r-rain]', '[data-r-wind]', '[data-weather-v]', '[data-sensor-v]',
     '[data-bird-v]'].forEach(function (s) { set(s, DASH); });
    ['[data-weather-s]', '[data-sensor-s]'].forEach(function (s) { set(s, ' '); });
    set('[data-bird-s]', 'awaiting first detection');
    set('[data-stamp]', message);
    set('[data-tc-cap]', 'Camera not yet installed');
  }

  function trailcam(t) {
    var frame = document.querySelector('[data-tc-frame]');
    if (!frame) return;
    if (t && t.image && !t.has_human) {
      var img = frame.querySelector('[data-tc-img]');
      if (img) img.style.backgroundImage = 'url("' + t.image + '")';
      frame.classList.add('has-img');
      set('[data-tc-cap]', (t.label ? t.label + ' · ' : 'Latest frame · ') + (t.time ? rel(t.time) : 'just now'));
    } else {
      set('[data-tc-cap]', 'No capture yet — camera installs on the next visit');
    }
  }

  fetch(SRC, { cache: 'no-store' })
    .then(function (r) { if (!r.ok) throw new Error('feed ' + r.status); return r.json(); })
    .then(function (d) {
      /* Gate 1 — is the feed live at all? */
      if (!d || !d.updated || ageHours(d.updated) > MAX_AGE_H) {
        blank('field nodes not yet connected');
        return;
      }

      var w = d.weather || {}, b = d.bird || {}, s = d.sensors || {};

      set('[data-weather-v]',  w.temp_c != null ? w.temp_c + '°C' : DASH);
      var ws = [];
      if (w.condition)          ws.push(w.condition);
      if (w.rain_today_mm != null) ws.push(w.rain_today_mm + ' mm today');
      if (w.wind_kph != null)   ws.push(w.wind_kph + ' km/h wind');
      set('[data-weather-s]',   ws.join(' · '));
      set('[data-r-airtemp]',   w.temp_c != null ? w.temp_c + '°C' : DASH);
      set('[data-r-rain]',      w.rain_today_mm != null ? w.rain_today_mm + ' mm' : DASH);
      set('[data-r-wind]',      w.wind_kph != null ? w.wind_kph + ' km/h' : DASH);

      set('[data-bird-v]',      b.species || DASH);
      var bs = [];
      if (b.kannada) bs.push(b.kannada);
      if (b.time)    bs.push('heard ' + rel(b.time));
      set('[data-bird-s]',      bs.length ? bs.join(' · ') : 'awaiting first detection');

      set('[data-sensor-v]',    s.online != null ? s.online + '/' + (s.total || '?') + ' live' : DASH);
      var ss = [];
      if (s.last_soil_pct != null) ss.push('soil ' + s.last_soil_pct + '%');
      if (s.last_soil_time)        ss.push(rel(s.last_soil_time));
      set('[data-sensor-s]',    ss.join(' · '));
      set('[data-r-moist]',     s.soil_moist_pct != null ? s.soil_moist_pct + '%' : DASH);
      set('[data-r-ph]',        s.soil_ph != null ? s.soil_ph : DASH);
      set('[data-r-soiltemp]',  s.soil_temp_c != null ? s.soil_temp_c + '°C' : DASH);

      trailcam(d.trailcam);
      set('[data-stamp]', stamp(d.updated));
    })
    .catch(function () {
      blank('field nodes not yet connected');
    });
})();
