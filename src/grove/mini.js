// A small stage for the two diagram scenes: transparent canvas, a camera that orbits a point,
// drag and arrow keys to turn it, labels set in the margins with leader lines to points in space,
// and a loop that stops when the scene is off screen.

import { WebGLRenderer, PerspectiveCamera, Scene, Vector3 } from 'three';
import { sharedUniforms, makeNoise } from './scene.js';
import { DEG, clamp } from './util.js';

const NS = 'http://www.w3.org/2000/svg';

export function stage(root, { fov = 34, target = [0, 0, 0], dist = 30, pitch = 30, yaw = 0, still = false, yawRange = null }) {
  const canvas = root.querySelector('canvas');
  if (!canvas) return null;
  let renderer;
  try {
    renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: still });
  } catch (e) {
    return null;
  }
  renderer.setClearColor(0x000000, 0);
  const scene = new Scene();
  const camera = new PerspectiveCamera(fov, 1, 0.3, 900);
  const U = sharedUniforms(makeNoise(128));
  const labels = [...root.querySelectorAll('[data-callout]')].map((el) => ({ el }));
  let svg = null;
  if (labels.length) {
    svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'leaders');
    svg.setAttribute('aria-hidden', 'true');
    canvas.after(svg);
    for (const l of labels) {
      l.line = document.createElementNS(NS, 'line');
      l.dot = document.createElementNS(NS, 'circle');
      l.dot.setAttribute('r', '3.5');
      svg.append(l.line, l.dot);
    }
  }
  const st = { yaw, goal: yaw, pitch, dist, time: 0, running: false, visible: true, draw: null, target };

  const place = () => {
    const y = st.yaw * DEG, p = st.pitch * DEG;
    camera.position.set(target[0] + Math.sin(y) * Math.cos(p) * st.dist, target[1] + Math.sin(p) * st.dist, target[2] + Math.cos(y) * Math.cos(p) * st.dist);
    camera.lookAt(target[0], target[1], target[2]);
    camera.updateMatrixWorld();
  };
  // Labels go to whichever margin is nearer their point, stacked so that none touches another.
  const layout = () => {
    if (!labels.length) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const sides = { left: [], right: [] };
    for (const l of labels) {
      const at = l.el.dataset.callout.split(',').map(Number);
      const v = new Vector3(at[0], at[1], at[2]).project(camera);
      l.x = ((v.x + 1) / 2) * w;
      l.y = ((1 - v.y) / 2) * h;
      l.w = l.el.offsetWidth;
      l.h = l.el.offsetHeight;
      sides[(l.el.dataset.side || (l.x < w / 2 ? 'left' : 'right'))].push(l);
    }
    for (const side of ['left', 'right']) {
      const list = sides[side].sort((a, b) => a.y - b.y);
      let floor = 6;
      for (const l of list) { l.top = Math.max(l.y - l.h / 2, floor); floor = l.top + l.h + 7; }
      let ceil = h - 6;
      for (let i = list.length - 1; i >= 0; i--) { const l = list[i]; l.top = Math.min(l.top, ceil - l.h); ceil = l.top - 7; }
      for (const l of list) {
        const left = side === 'left' ? 4 : w - 4 - l.w;
        l.el.classList.add('on');
        l.el.style.transform = `translate(${left.toFixed(1)}px, ${l.top.toFixed(1)}px)`;
        const ex = side === 'left' ? left + l.w + 3 : left - 3;
        const off = l.y < 4 || l.y > h - 4;
        l.line.setAttribute('x1', ex); l.line.setAttribute('y1', l.top + l.h / 2);
        l.line.setAttribute('x2', l.x); l.line.setAttribute('y2', clamp(l.y, 0, h));
        l.dot.setAttribute('cx', l.x); l.dot.setAttribute('cy', l.y);
        l.dot.style.display = off ? 'none' : '';
      }
    }
  };
  const size = () => {
    const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const once = () => {
    st.yaw += (st.goal - st.yaw) * 0.12;
    place();
    if (st.draw) st.draw(st.time);
    renderer.render(scene, camera);
    layout();
  };
  let last = 0;
  const frame = (now) => {
    if (!st.running) return;
    st.time += Math.min(0.1, (now - last) / 1000 || 0.016);
    last = now;
    once();
    requestAnimationFrame(frame);
  };
  const start = () => {
    if (st.running || still || !st.visible || document.hidden) return;
    st.running = true;
    last = performance.now();
    requestAnimationFrame(frame);
  };
  const stop = () => { st.running = false; };
  const turn = (d) => {
    st.goal += d;
    if (yawRange) st.goal = clamp(st.goal, yawRange[0], yawRange[1]);
    if (!st.running) { st.yaw = st.goal; once(); }
  };

  let dragX = null;
  canvas.addEventListener('pointerdown', (e) => { dragX = e.clientX; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => { if (dragX != null) { turn((dragX - e.clientX) * 0.4); dragX = e.clientX; } });
  const end = () => { dragX = null; };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  root.querySelectorAll('[data-turn]').forEach((b) => b.addEventListener('click', () => turn(+b.dataset.turn)));
  canvas.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') { turn(-20); e.preventDefault(); }
    if (e.key === 'ArrowRight') { turn(20); e.preventDefault(); }
  });

  size();
  new ResizeObserver(() => { size(); if (!st.running) once(); }).observe(canvas);
  new IntersectionObserver((es) => { st.visible = es[0].isIntersecting; st.visible ? start() : stop(); }).observe(root);
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));

  return { renderer, scene, camera, U, st, canvas, start, stop, once, turn, go() { root.classList.add('scene-on'); once(); start(); } };
}
