/* Field log. Reads data/fieldlog.json and fills every [data-fieldlog] list.
   data-limit="3" shows the newest three. The entries are also written into the HTML, so the
   log reads without JavaScript; this script replaces them with whatever the file holds now. */
(function () {
  var lists = document.querySelectorAll('[data-fieldlog]');
  if (!lists.length || !window.fetch) return;
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function when(s) {
    var p = String(s).split('-');
    if (p.length === 3) return (+p[2]) + ' ' + MONTHS[+p[1] - 1].slice(0, 3) + ' ' + p[0];
    if (p.length === 2) return MONTHS[+p[1] - 1] + ' ' + p[0];
    return s;
  }
  function el(tag, text) { var e = document.createElement(tag); if (text) e.textContent = text; return e; }
  function item(en) {
    var li = el('li');
    var t = el('time', when(en.date));
    t.setAttribute('datetime', en.date);
    li.appendChild(t);
    li.appendChild(el('p', en.text));
    if (en.photo && en.photo.src) {
      var f = el('figure');
      var pic = el('picture');
      var so = el('source'); so.type = 'image/avif'; so.srcset = en.photo.src + '-480.avif';
      var img = el('img'); img.src = en.photo.src + '-480.jpg'; img.alt = en.photo.alt || ''; img.loading = 'lazy';
      if (en.photo.width) { img.width = en.photo.width; img.height = en.photo.height; }
      pic.appendChild(so); pic.appendChild(img); f.appendChild(pic);
      if (en.photo.caption) f.appendChild(el('figcaption', en.photo.caption));
      li.appendChild(f);
    }
    return li;
  }
  fetch('data/fieldlog.json', { cache: 'no-cache' })
    .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(function (d) {
      var entries = (d && d.entries) || [];
      if (!entries.length) return;
      lists.forEach(function (list) {
        var n = +list.getAttribute('data-limit') || entries.length;
        var frag = document.createDocumentFragment();
        entries.slice(0, n).forEach(function (en) { frag.appendChild(item(en)); });
        list.textContent = '';
        list.appendChild(frag);
      });
    })
    .catch(function () { /* the entries already in the page stay */ });
})();
