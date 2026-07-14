/* conditions-banner.js — Live conditions panel for Aré Guḍi
   Calls /api/conditions and populates the banner.

   RULES:
   · A field we don't have stays "—". It never shows a stale or invented value.
   · fmt() returns null when the value is null, so set() skips it. Do NOT
     concatenate before the guard — "null°C" is how the old version leaked
     nulls straight onto the page.
   · A dead feed says so, plainly, and keeps retrying.
   · The moon disc is DRAWN from the real illumination, never a fixed shape. */
(function(){
  var ENDPOINT   = '/api/conditions';
  var REFRESH_MS = 120000;                 // 2 min
  var RETRIES    = [15000, 30000, 60000];  // backoff after a failure

  var lastUpdatedMs = null;
  var failures      = 0;
  var hasObs        = false;
  var timer         = null;

  /* --- compass needle --- */
  var needle = document.getElementById('ag-needle');
  var currentRot = 0, targetRot = null;
  function easeNeedle(){
    if(targetRot != null && needle){
      currentRot += (targetRot - currentRot) * 0.06;
      needle.style.transform = 'rotate(' + currentRot.toFixed(2) + 'deg)';
    }
    requestAnimationFrame(easeNeedle);
  }
  easeNeedle();

  /* --- clock + freshness stamp --- */
  function stampText(){
    if(lastUpdatedMs == null) return failures ? 'feed unavailable · retrying' : 'connecting…';
    if(!hasObs)               return 'sensor feed unavailable';
    var s = Math.max(0, Math.floor((Date.now() - lastUpdatedMs) / 1000));
    if(s < 5)  return 'updated just now';
    if(s < 60) return 'updated ' + s + ' second' + (s === 1 ? '' : 's') + ' ago';
    var m = Math.floor(s / 60);
    if(m < 60) return 'updated ' + m + ' minute' + (m === 1 ? '' : 's') + ' ago';
    var h = Math.floor(m / 60);
    return 'updated ' + h + ' hour' + (h === 1 ? '' : 's') + ' ago';
  }
  function tick(){
    var c = document.getElementById('ag-clock');
    if(c) c.textContent = new Date().toLocaleTimeString('en-GB');
    var s = document.getElementById('ag-stamp');
    if(s) s.textContent = stampText();
  }
  tick(); setInterval(tick, 1000);

  /* --- helpers --- */
  // Returns null (not "null mm") when v is missing, so set() leaves the "—".
  function fmt(v, suffix, prefix){
    if(v === null || v === undefined || v === '') return null;
    return (prefix || '') + v + (suffix || '');
  }
  function set(id, val){
    var e = document.getElementById(id);
    if(e && val !== null && val !== undefined) e.textContent = val;
  }
  function attr(id, name, val){ var e = document.getElementById(id); if(e && val != null) e.setAttribute(name, val); }
  function show(id){ var e = document.getElementById(id); if(e) e.style.display = ''; }
  function hide(id){ var e = document.getElementById(id); if(e) e.style.display = 'none'; }
  function cls(id, c){
    var e = document.getElementById(id);
    if(e && c){ e.className = e.className.replace(/ ?ag-good| ?ag-warn| ?ag-bad/g, ''); e.classList.add(c); }
  }
  function aqiColor(v){
    if(v === null || v === undefined) return null;   // unknown ⇒ leave the colour alone
    if(v <= 40) return 'ag-good';
    if(v <= 60) return 'ag-warn';
    return 'ag-bad';
  }

  /* --- moon disc, drawn from the real illuminated fraction ---
     Lit region = limb semicircle on the lit side + terminator half-ellipse whose
     x-radius is R·|1 − 2f|. f=0 → no area (new); f=0.5 → straight terminator
     (quarter); f=1 → full disc. Lit side is the right when waxing. */
  function moonPath(f, waxing){
    var cx = 48, cy = 48, R = 40;
    var rx = (R * Math.abs(1 - 2 * f)).toFixed(2);
    var limb = waxing ? 1 : 0;
    var term = waxing ? (f > 0.5 ? 1 : 0) : (f > 0.5 ? 0 : 1);
    return 'M ' + cx + ',' + (cy - R) +
           ' A ' + R + ',' + R + ' 0 0,' + limb + ' ' + cx + ',' + (cy + R) +
           ' A ' + rx + ',' + R + ' 0 0,' + term + ' ' + cx + ',' + (cy - R) + ' Z';
  }
  function drawMoon(illumPct, waxing){
    if(illumPct === null || illumPct === undefined) return;
    var d = moonPath(illumPct / 100, !!waxing);
    var lit  = document.getElementById('ag-moon-lit');
    var clip = document.getElementById('ag-moon-lit-clip');
    if(lit)  lit.setAttribute('d', d);
    if(clip) clip.setAttribute('d', d);
  }

  /* --- main populate --- */
  function populate(d){
    d = d || {};
    var w = d.wind, we = d.weather || {}, r = d.rain || {}, a = d.aqi || {}, m = d.moon || {}, s = d.sky || {};

    hasObs = !!(d.ok && w);

    /* wind — the whole block is absent when there is no observation */
    if(w){
      if(w.dir_deg !== null && w.dir_deg !== undefined) targetRot = w.dir_deg;
      set('ag-wind-dir',  w.dir_label);
      set('ag-wind-deg',  fmt(w.dir_deg, '°'));
      set('ag-wind-spd',  w.speed_kmh);
      set('ag-wind-gust', w.gust_kmh);
      set('ag-wind-bft',  w.beaufort && w.dir_label ? w.beaufort + ' · ' + w.dir_label : w.beaufort);
    }

    /* weather */
    set('ag-feels',    fmt(we.feels_like_c, '°C'));
    set('ag-humidity', fmt(we.humidity_pct, '%'));
    set('ag-uv',       (we.uv_index != null && we.uv_level) ? we.uv_index + ' · ' + we.uv_level : fmt(we.uv_index));
    set('ag-sun',      (we.sunrise && we.sunset) ? '↑ ' + we.sunrise + ' · ↓ ' + we.sunset : null);
    set('ag-work',     we.work_condition);
    if(we.work_condition) cls('ag-work-pill', we.work_condition.indexOf('good') === 0 ? 'ag-good' : 'ag-warn');

    /* rain */
    set('ag-rain-today', fmt(r.today_mm, ' mm'));
    set('ag-rain-sub',   r.today_mm == null ? null : (r.today_mm > 0 ? 'rain today' : 'dry today'));
    set('ag-rain-next',  r.next_rain);
    if(r.monsoon_band){
      set('ag-monsoon', r.monsoon_band);
      cls('ag-monsoon', 'ag-' + (r.monsoon_band_class || 'warn'));
    }
    set('ag-monsoon-note', r.monsoon_note);        // now its own <span>; the dot survives
    if(r.spray){
      set('ag-spray', r.spray.label);
      cls('ag-spray-pill', r.spray.open ? 'ag-good' : 'ag-warn');
    }

    /* AQI */
    set('ag-aqi-val', a.value === null || a.value === undefined ? null : a.value);
    set('ag-aqi-cat', a.category);
    cls('ag-aqi-val', aqiColor(a.value));

    /* moon — always drawn from the computed illumination; the NASA photo is a bonus */
    drawMoon(m.illumination_pct, m.waxing);
    if(m.image_url){
      var img = document.getElementById('ag-moon-img');
      if(img) img.src = m.image_url;
      show('ag-moon-photo'); hide('ag-moon-svg');
    }
    set('ag-moon-phase', m.phase);
    set('ag-moon-illum', fmt(m.illumination_pct, '% lit'));
    set('ag-moonrise',   m.moonrise);

    /* sky */
    set('ag-planet', s.planet);
    set('ag-shower', s.shower);
    var sg = document.getElementById('ag-suggest');
    if(sg && s.suggestion){
      sg.innerHTML = '<b>' + (s.suggestion_label || 'Tonight') + ' \u2014</b> ' + s.suggestion;
    }

    /* which source the reading came from — invisible, but there in devtools */
    if(d.sources) attr('ag-stamp', 'data-obs-source', d.sources.observation || 'none');

    lastUpdatedMs = d.updated ? new Date(d.updated).getTime() : Date.now();

    /* home-page strip (only if those elements exist) */
    set('ag-h-temp',  fmt(we.temp_c, '°C'));
    set('ag-h-tsub',  (we.feels_like_c != null && we.humidity_pct != null)
                        ? 'feels ' + we.feels_like_c + '° · ' + we.humidity_pct + '% humidity' : null);
    set('ag-h-wind',  w ? w.dir_label : null);
    set('ag-h-wsub',  (w && w.speed_kmh != null) ? w.speed_kmh + ' km/h · gust ' + w.gust_kmh : null);
    set('ag-h-rain',  fmt(r.today_mm, ' mm'));
    set('ag-h-rsub',  r.spray ? r.spray.label : null);
    set('ag-h-stamp', d.updated ? 'updated ' + new Date(d.updated).toLocaleTimeString('en-GB') + ' IST' : null);

    tick();
  }

  /* --- fetch loop, with backoff on failure --- */
  function schedule(ms){
    if(timer) clearTimeout(timer);
    timer = setTimeout(load, ms);
  }
  function load(){
    fetch(ENDPOINT, { cache: 'no-store' })
      .then(function(res){
        if(!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function(d){
        failures = 0;
        populate(d);
        schedule(REFRESH_MS);
      })
      .catch(function(err){
        console.warn('conditions-banner:', err.message);
        var wait = RETRIES[Math.min(failures, RETRIES.length - 1)];
        failures++;
        tick();                 // stamp now reads "feed unavailable · retrying"
        schedule(wait);
      });
  }
  load();
})();
