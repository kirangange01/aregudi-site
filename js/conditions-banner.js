/* Live conditions. Polls /api/conditions every two minutes and fills in the readings.

   Rules:
   - A reading we do not have shows "—". It is never replaced with a stale or made-up value.
   - fmt() returns null for a missing value, and set() then puts back the text the page started
     with. So a reading that was there and is lost goes back to a dash.
   - The page says where the reading came from: the farm's own station, or a regional weather
     model when the station is not reporting. Model values are never labelled as the station.
   - A dead feed says so and keeps retrying.
   - The moon disc is drawn from the real lit fraction. */
(function () {
  var ENDPOINT = '/api/conditions';
  var REFRESH_MS = 120000;
  var RETRIES = [15000, 30000, 60000];

  var lastUpdatedMs = null, failures = 0, hasObs = false, timer = null;

  var needle = document.getElementById('ag-needle');
  var currentRot = 0, targetRot = null;
  var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function easeNeedle() {
    if (needle) {
      if (targetRot != null) {
        currentRot = calm ? targetRot : currentRot + (targetRot - currentRot) * 0.06;
        needle.setAttribute('transform', 'rotate(' + currentRot.toFixed(2) + ' 80 80)');
        needle.removeAttribute('opacity');
      } else {
        currentRot = 0;
        needle.removeAttribute('transform');
        needle.setAttribute('opacity', '0.25');
      }
    }
    if (needle && !calm && targetRot != null && Math.abs(targetRot - currentRot) > 0.05) requestAnimationFrame(easeNeedle);
  }
  function each(id, fn) {
    var list = document.querySelectorAll('#' + id + ', [data-ag="' + id + '"]');
    for (var i = 0; i < list.length; i++) fn(list[i]);
  }
  function stampText() {
    if (lastUpdatedMs == null) return failures ? 'feed unavailable, retrying' : 'connecting';
    if (failures) return 'feed unavailable, retrying';
    if (!hasObs) return 'no reading from the station or the model';
    var s = Math.max(0, Math.floor((Date.now() - lastUpdatedMs) / 1000));
    if (s < 5) return 'updated just now';
    if (s < 60) return 'updated ' + s + ' second' + (s === 1 ? '' : 's') + ' ago';
    var m = Math.floor(s / 60);
    if (m < 60) return 'updated ' + m + ' minute' + (m === 1 ? '' : 's') + ' ago';
    var h = Math.floor(m / 60);
    return 'updated ' + h + ' hour' + (h === 1 ? '' : 's') + ' ago';
  }
  function tick() {
    var now = new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata' });
    each('ag-clock', function (e) { e.textContent = now; });
    each('ag-clock-short', function (e) { e.textContent = now.slice(0, 5); });
    each('ag-stamp', function (e) { e.textContent = stampText(); });
  }
  tick();
  setInterval(tick, 1000);

  function fmt(v, suffix, prefix) {
    if (v === null || v === undefined || v === '') return null;
    return (prefix || '') + v + (suffix || '');
  }
  /* The feed joins some phrases with a dash or a dot. The page uses plain punctuation. */
  function tidy(s) {
    if (s === null || s === undefined) return null;
    return String(s).replace(/\s+\u2014\s+/g, ': ').replace(/\s+\u00b7\s+/g, ', ');
  }
  function set(id, val) {
    each(id, function (e) {
      if (e.__first === undefined) e.__first = e.textContent;
      e.textContent = (val === null || val === undefined) ? e.__first : val;
    });
  }
  function cls(id, c) {
    each(id, function (e) {
      e.className = e.className.replace(/ ?ag-good| ?ag-warn| ?ag-bad/g, '');
      if (c) e.classList.add(c);
    });
  }
  function aqiColor(v) {
    if (v === null || v === undefined) return null;
    if (v <= 40) return 'ag-good';
    if (v <= 60) return 'ag-warn';
    return 'ag-bad';
  }

  /* Lit region: the limb semicircle on the lit side plus a half-ellipse terminator. */
  function moonPath(f, waxing) {
    var cx = 48, cy = 48, R = 40;
    var rx = (R * Math.abs(1 - 2 * f)).toFixed(2);
    var limb = waxing ? 1 : 0;
    var term = waxing ? (f > 0.5 ? 1 : 0) : (f > 0.5 ? 0 : 1);
    return 'M ' + cx + ',' + (cy - R) + ' A ' + R + ',' + R + ' 0 0,' + limb + ' ' + cx + ',' + (cy + R) +
      ' A ' + rx + ',' + R + ' 0 0,' + term + ' ' + cx + ',' + (cy - R) + ' Z';
  }
  function drawMoon(pct, waxing) {
    if (pct === null || pct === undefined) return;
    var d = moonPath(pct / 100, !!waxing);
    ['ag-moon-lit', 'ag-moon-lit-clip'].forEach(function (id) {
      var e = document.getElementById(id);
      if (e) e.setAttribute('d', d);
    });
  }

  var SOURCES = {
    'Tempest': 'Reading from the farm\u2019s own weather station.',
    'Open-Meteo': 'Reading from a regional weather model (Open-Meteo). The farm\u2019s own station is not reporting.'
  };
  var SOURCES_SHORT = { 'Tempest': 'farm station', 'Open-Meteo': 'regional weather model' };

  function populate(d) {
    d = d || {};
    var w = d.wind, we = d.weather || {}, r = d.rain || {}, a = d.aqi || {}, m = d.moon || {}, s = d.sky || {};
    hasObs = !!(d.ok && w);

    var wd = w || {};
    targetRot = (wd.dir_deg === null || wd.dir_deg === undefined) ? null : wd.dir_deg;
    set('ag-wind-dir', wd.dir_label);
    set('ag-wind-deg', fmt(wd.dir_deg, '\u00b0'));
    set('ag-wind-spd', wd.speed_kmh);
    set('ag-wind-gust', wd.gust_kmh);
    set('ag-wind-bft', wd.beaufort);
    easeNeedle();

    set('ag-temp', fmt(we.temp_c, '\u00b0C'));
    set('ag-feels', fmt(we.feels_like_c, '\u00b0C'));
    set('ag-humidity', fmt(we.humidity_pct, '%'));
    set('ag-uv', (we.uv_index != null && we.uv_level) ? we.uv_index + ', ' + we.uv_level.toLowerCase() : fmt(we.uv_index));
    set('ag-sunrise', we.sunrise);
    set('ag-sunset', we.sunset);
    set('ag-work', tidy(we.work_condition));
    cls('ag-work', we.work_condition ? (we.work_condition.indexOf('good') === 0 ? 'ag-good' : 'ag-warn') : null);

    set('ag-rain-today', fmt(r.today_mm, ' mm'));
    set('ag-rain-sub', r.today_mm == null ? null : (r.today_mm > 0 ? 'rain today' : 'dry today'));
    set('ag-rain-next', tidy(r.next_rain));
    set('ag-monsoon', r.monsoon_band || null);
    cls('ag-monsoon', r.monsoon_band ? 'ag-' + (r.monsoon_band_class || 'warn') : null);
    var rows = document.querySelectorAll('[data-ag-row="monsoon"]');
    for (var i = 0; i < rows.length; i++) rows[i].hidden = !r.monsoon_band;
    set('ag-monsoon-note', tidy(r.monsoon_note));
    set('ag-spray', r.spray ? tidy(r.spray.label) : null);
    cls('ag-spray', r.spray ? (r.spray.open ? 'ag-good' : 'ag-warn') : null);

    set('ag-aqi-val', a.value === null || a.value === undefined ? null : a.value);
    set('ag-aqi-cat', a.category);
    cls('ag-aqi-val', aqiColor(a.value));

    drawMoon(m.illumination_pct, m.waxing);
    if (m.image_url) {
      var img = document.getElementById('ag-moon-img');
      var ph = document.getElementById('ag-moon-photo');
      var sv = document.getElementById('ag-moon-svg');
      if (ph && !img) {
        img = document.createElement('img');
        img.id = 'ag-moon-img';
        img.alt = 'The moon as it looks now, from NASA';
        img.width = 92; img.height = 92;
        img.style.cssText = 'width:100%;height:100%;object-fit:cover;transform:scale(1.2)';
        ph.appendChild(img);
      }
      if (img && ph && sv) { img.src = m.image_url; ph.hidden = false; sv.style.display = 'none'; }
    } else {
      var ph2 = document.getElementById('ag-moon-photo'), sv2 = document.getElementById('ag-moon-svg');
      if (ph2 && sv2) { ph2.hidden = true; sv2.style.display = ''; }
    }
    set('ag-moon-phase', m.phase);
    set('ag-moon-illum', fmt(m.illumination_pct, '% lit'));
    set('ag-moonrise', m.moonrise);

    set('ag-planet', tidy(s.planet));
    set('ag-shower', s.shower);
    set('ag-suggest', tidy(s.suggestion));
    set('ag-suggest-label', s.suggestion ? (s.suggestion_label || 'Today') : null);

    var src = d.sources ? d.sources.observation : null;
    each('ag-source', function (e) {
      e.textContent = SOURCES[src] || 'No reading right now, from the station or the model.';
      e.setAttribute('data-obs-source', src || 'none');
    });
    each('ag-source-short', function (e) { e.textContent = SOURCES_SHORT[src] || 'no reading right now'; });
    each('ag-dot', function (e) { e.classList.toggle('live', hasObs); });

    lastUpdatedMs = d.updated ? new Date(d.updated).getTime() : Date.now();
    tick();
  }

  function announce(d) {
    window.__conditions = d;
    try { window.dispatchEvent(new CustomEvent('aregudi:conditions', { detail: d })); } catch (e) { /* older browsers */ }
  }
  function schedule(ms) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(load, ms);
  }
  function load() {
    fetch(ENDPOINT, { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (d) {
        failures = 0;
        populate(d);
        announce(d);
        schedule(REFRESH_MS);
      })
      .catch(function (err) {
        if (window.console) console.warn('conditions:', err.message);
        var wait = RETRIES[Math.min(failures, RETRIES.length - 1)];
        failures++;
        tick();
        announce(null);
        schedule(wait);
      });
  }
  load();
})();
