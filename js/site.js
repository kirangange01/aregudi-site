/* Menu, footer year, plot picker for the land model, and the visit type carried in the link. */
(function () {
  var toggle = document.querySelector('.menu');
  var nav = document.querySelector('.nav');
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && nav.classList.contains('open')) {
        nav.classList.remove('open');
        toggle.setAttribute('aria-expanded', 'false');
        toggle.focus();
      }
    });
  }
  var y = document.querySelector('[data-year]');
  if (y) y.textContent = new Date().getFullYear();

  /* Land model: the buttons and the 3D blocks pick the same plot. Without 3D every plot shows. */
  var land = document.querySelector('[data-land]');
  var buttons = document.querySelectorAll('[data-plot-btn]');
  var plots = document.querySelectorAll('[data-plot]');
  function show(id) {
    buttons.forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-plot-btn') === id)); });
    plots.forEach(function (p) { p.hidden = p.getAttribute('data-plot') !== id; });
  }
  if (land && buttons.length) {
    var wrap = document.querySelector('.plot-list');
    var started = false;
    var start = function () {
      if (started || !land.classList.contains('scene-on')) return;
      started = true;
      if (wrap) wrap.classList.add('has-land');
      show('areca');
      land.dispatchEvent(new CustomEvent('land:pick', { detail: 'areca' }));
    };
    buttons.forEach(function (b) {
      b.addEventListener('click', function () {
        start();
        var id = b.getAttribute('data-plot-btn');
        show(id);
        land.dispatchEvent(new CustomEvent('land:pick', { detail: id }));
      });
    });
    land.addEventListener('land:select', function (e) { if (e.detail && e.detail.fromCanvas) show(e.detail.id); });
    var tries = 0;
    var wait = setInterval(function () { start(); if (started || ++tries > 40) clearInterval(wait); }, 250);
  }

  var type = document.getElementById('visit_type');
  var m = /[?&]type=([a-z-]+)/.exec(location.search);
  if (type && m) type.value = m[1];
})();
