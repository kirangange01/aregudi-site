// Entry point. Mounts whichever 3D scene the page asks for:
//   [data-grove]    the live grove on the home page
//   [data-station]  one planting station under the live sky, on the live data page
//   [data-land]     the block model of the land, on the farm page
// Each one leaves the plain HTML in place if WebGL is missing or the visitor asks for less motion.

import { Grove } from './scene.js';
import { PRESETS, fromConditions, toParams, lerpParams } from './state.js';
import { clamp } from './util.js';
import { mountStation } from './station.js';
import { mountLand } from './land.js';

const reduce = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const query = new URLSearchParams(location.search);
const STILL = query.has('still'); // test mode: no draw loop, frames on request

// The latest reading, shared by the scenes. The conditions script announces each one.
const feed = { data: undefined, listeners: [] };
window.addEventListener('aregudi:conditions', (e) => {
  feed.data = e.detail || null;
  feed.listeners.forEach((f) => f(feed.data));
});
if (window.__conditions !== undefined) feed.data = window.__conditions;
export function onFeed(fn) {
  feed.listeners.push(fn);
  if (feed.data !== undefined) fn(feed.data);
}
export function liveState() {
  const s = fromConditions(feed.data, new Date());
  return s || { ...PRESETS.morning, live: false };
}

function mountGrove(root) {
  const canvas = root.querySelector('canvas');
  if (!canvas) return null;
  let grove;
  try {
    grove = new Grove(canvas, { still: STILL });
  } catch (err) {
    root.classList.add('grove-failed');
    document.documentElement.classList.remove('has-grove');
    return null;
  }
  const scroller = root.closest('[data-grove-scroll]') || root;
  const note = root.querySelector('[data-grove-note]');
  const buttons = [...root.querySelectorAll('[data-grove-state]')];
  const callouts = [...root.querySelectorAll('[data-callout]')].map((el) => ({
    el,
    wide: el.hasAttribute('data-wide'),
    at: el.dataset.callout.split(',').map(Number),
    from: +(el.dataset.from || 0),
    to: +(el.dataset.to || 1),
  }));
  const surveyed = +(root.dataset.surveyed || 0);

  let preview = null; // name of a preset being previewed, or null for live
  let current = toParams(liveState());
  let target = current;
  let running = false;
  let visible = true;
  let time = 0;
  let last = 0;
  let slow = 0;

  const size = () => {
    const r = root.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width));
    const h = Math.max(1, Math.round(canvas.clientHeight || r.height));
    grove.surveyed = surveyed;
    grove.resize(w, h, window.devicePixelRatio);
  };
  const retarget = () => {
    const s = preview ? PRESETS[preview] : liveState();
    target = toParams(s);
    root.dataset.sky = target.day > 0.5 ? 'day' : 'night';
    if (note) {
      note.hidden = !preview && (s.live !== false || feed.data === undefined);
      note.textContent = preview ? `Preview: ${PRESETS[preview].label}. Not the current reading.` : 'No live reading right now. Showing a typical morning.';
    }
    buttons.forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.groveState === 'live' ? null : b.dataset.groveState) === preview)));
  };
  const progress = () => {
    const r = scroller.getBoundingClientRect();
    const travel = r.height - window.innerHeight;
    return travel > 40 ? clamp((-r.top - window.innerHeight * 0.12) / (travel - window.innerHeight * 0.12), 0, 1) : 0;
  };
  const place = () => {
    const r = grove.rise;
    root.style.setProperty('--rise', r.toFixed(3));
    // A label is shown only where it fits: inside the picture and clear of the header, the
    // text, the buttons and every other label. It may sit left or right of its point.
    const W = canvas.clientWidth, H = canvas.clientHeight;
    const box = root.getBoundingClientRect();
    const taken = [];
    root.querySelectorAll('.top, .hero-copy, .states, .hero-strip, .hero-plan, .grove-note').forEach((e) => {
      if (e.hidden || +getComputedStyle(e).opacity < 0.05) return;
      const b = e.getBoundingClientRect();
      if (b.width) taken.push([b.left - box.left - 6, b.top - box.top - 6, b.right - box.left + 6, b.bottom - box.top + 6]);
    });
    const hits = (q) => taken.some((t) => q[0] < t[2] && q[2] > t[0] && q[1] < t[3] && q[3] > t[1]);
    for (const c of callouts) {
      const p = r >= c.from && r <= c.to && !(c.wide && W < 1100) ? grove.project(c.at[0], c.at[1], c.at[2]) : null;
      let on = false;
      if (p) {
        const x = p[0] * W, y = p[1] * H;
        const s = c.el.firstElementChild;
        const w = s.offsetWidth, h = s.offsetHeight;
        for (const left of [false, true]) {
          const q = left ? [x - 14 - w, y - h / 2, x + 5, y + h / 2] : [x - 5, y - h / 2, x + 14 + w, y + h / 2];
          if (q[0] < 8 || q[2] > W - 8 || q[1] < 8 || q[3] > H - 8 || hits(q)) continue;
          on = true;
          taken.push(q);
          c.el.classList.toggle('left', left);
          c.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
          break;
        }
      }
      c.el.classList.toggle('on', on);
    }
  };
  const frame = (now) => {
    if (!running) return;
    const dt = Math.min(0.1, (now - last) / 1000 || 0.016);
    last = now;
    time += dt;
    current = lerpParams(current, target, 1 - Math.exp(-dt * 1.6));
    grove.rise += (progress() - grove.rise) * (1 - Math.exp(-dt * 7));
    grove.render(current, time);
    place();
    // Ease the load on slow devices: drop resolution before dropping frames.
    slow = dt > 0.042 ? slow + 1 : Math.max(0, slow - 1);
    if (slow > 40 && grove.dpr > 1) {
      slow = 0;
      grove.dpr = Math.max(1, grove.dpr - 0.25);
      grove.renderer.setPixelRatio(grove.dpr);
      grove.renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    }
    requestAnimationFrame(frame);
  };
  const start = () => {
    if (running || STILL || !visible || document.hidden) return;
    running = true;
    last = performance.now();
    requestAnimationFrame(frame);
  };
  const stop = () => { running = false; };

  size();
  retarget();
  current = target;
  grove.render(current, 0);
  place();
  root.classList.add('grove-on');

  new ResizeObserver(() => { size(); if (!running) { grove.render(current, time); place(); } }).observe(root);
  new IntersectionObserver((es) => { visible = es[0].isIntersecting; visible ? start() : stop(); }).observe(root);
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  root.addEventListener('pointermove', (e) => {
    const r = root.getBoundingClientRect();
    grove.pointer = [((e.clientX - r.left) / r.width) * 2 - 1, ((e.clientY - r.top) / r.height) * 2 - 1];
  });
  buttons.forEach((b) => b.addEventListener('click', () => {
    preview = b.dataset.groveState === 'live' ? null : b.dataset.groveState;
    retarget();
  }));
  onFeed(() => { if (!preview) retarget(); });
  setInterval(() => { if (!preview) retarget(); }, 60000);
  start();

  return {
    grove,
    pause: stop,
    resume: start,
    info: () => grove.info(),
    // The state the live feed gives at a chosen moment. For tests.
    stateAt: (iso) => fromConditions(feed.data, new Date(iso)) || { ...PRESETS.morning, live: false },
    // Draw one frame of a named preset or a state object. opts: { t, rise, capture }.
    renderOnce(state, opts = {}) {
      stop();
      const s = typeof state === 'string' ? PRESETS[state] : state || liveState();
      current = target = toParams(s);
      if (opts.rise != null) grove.rise = opts.rise;
      time = opts.t == null ? 12 : opts.t;
      grove.eased = [0, 0];
      grove.pointer = [0, 0];
      grove.render(current, time);
      place();
      return opts.capture ? canvas.toDataURL('image/jpeg', 0.92) : grove.info();
    },
  };
}

function boot() {
  if (reduce() && !STILL) return;
  const api = {};
  const g = document.querySelector('[data-grove]');
  if (g) Object.assign(api, mountGrove(g) || {});
  const s = document.querySelector('[data-station]');
  if (s) api.station = mountStation(s, { onFeed, liveState, still: STILL });
  const l = document.querySelector('[data-land]');
  if (l) api.land = mountLand(l, { onFeed, liveState, still: STILL });
  window.__grove = api;
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
