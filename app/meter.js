'use strict';
// Pegelmeter in der Kopfleiste: oben der lauteste Ausgang, auf Wunsch darunter jeder Ausgang einzeln.
// Werte kommen vom Player: [[Ausgang, links dB, rechts dB, zerrt links, zerrt rechts], ...], null = Stille.
(function () {
  var FALL = 26, HOLD = 1200, CLIP = 10000, LATE = 400; // dB je Sekunde; ms
  var V = window.Volume;
  function bar() {
    var el = document.createElement('div');
    el.className = 'mtr';
    el.innerHTML = '<b></b><u></u><i></i>';
    var c = el.children;
    return { el: el, cover: c[0], clip: c[1], line: c[2], to: -99, cur: -99, peak: -99, peakAt: 0, clipAt: -1e9, w: -1 };
  }
  function pair(box) { var p = [bar(), bar()]; p.forEach(function (b) { box.appendChild(b.el); }); p.at = 0; return p; }

  window.WVT_METER = function (box, rows) {
    var main = pair(box), single = {}, run = false, last = 0;
    var out = document.createElement('div');
    out.className = 'mout';
    function scale() {
      var sc = document.createElement('div');
      sc.className = 'mscale';
      sc.setAttribute('aria-hidden', 'true');
      [-60, -40, -20, -10, -5, 0].forEach(function (d) { var s = document.createElement('span'); s.textContent = String(-d); s.style.left = 100 * V.dbToPos(d) + '%'; sc.appendChild(s); });
      return sc;
    }
    box.appendChild(scale());
    box.appendChild(out);

    function feed(p, v, now) {
      p.at = now;
      for (var i = 0; i < 2; i++) {
        var d = v[i] == null ? -99 : Math.min(0, v[i]);
        p[i].to = d;
        if (d > p[i].cur) p[i].cur = d; // kurze Spitzen nicht zwischen zwei Bildern verlieren
        if (v[i + 2]) p[i].clipAt = now;
      }
    }
    function draw(p, now, dt) {
      var busy = false;
      if (now - p.at > LATE) p[0].to = p[1].to = -99;
      p.forEach(function (b) {
        b.cur = Math.max(b.to, b.cur - FALL * dt);
        if (b.cur < -60) b.cur = -99;
        if (b.cur >= b.peak) { b.peak = b.cur; b.peakAt = now; } else if (now - b.peakAt > HOLD) b.peak -= 30 * dt;
        if (b.peak < -60) b.peak = -99;
        var clip = now - b.clipAt < CLIP, w = b.el.clientWidth;
        b.cover.style.transform = 'scaleX(' + (1 - V.dbToPos(b.cur)) + ')';
        b.clip.style.visibility = clip ? 'visible' : 'hidden';
        b.line.style.visibility = b.peak > -99 ? 'visible' : 'hidden';
        b.line.style.transform = 'translateX(' + Math.max(0, V.dbToPos(b.peak) * w - 2) + 'px)';
        if (clip || b.peak > -99 || b.to > -99) busy = true;
      });
      return busy;
    }
    function tick(now) {
      var dt = Math.min(0.2, (now - last) / 1000), busy = draw(main, now, dt);
      last = now;
      Object.keys(single).forEach(function (k) { if (draw(single[k], now, dt)) busy = true; });
      if (busy) requestAnimationFrame(tick); else run = false;
    }
    function go() { if (!run) { run = true; last = performance.now(); requestAnimationFrame(tick); } }

    return {
      // Zeile unter der Skala: Name des Ausgangs
      name: function (text) { out.textContent = text; out.title = text; },
      level: function (list) {
        var now = performance.now(), m = [null, null, 0, 0];
        list.forEach(function (x) {
          for (var i = 0; i < 2; i++) {
            if (x[i + 1] != null && (m[i] == null || x[i + 1] > m[i])) m[i] = x[i + 1];
            if (x[i + 3]) m[i + 2] = 1;
          }
          if (single[x[0]]) feed(single[x[0]], x.slice(1), now);
        });
        feed(main, m, now);
        go();
      },
      // Zeile mit einem Meter je Ausgang; names: [{ key, text }]
      outputs: function (names) {
        var old = single;
        single = {};
        rows.textContent = '';
        names.forEach(function (n) {
          var d = document.createElement('div'), t = document.createElement('div'), b = document.createElement('div');
          t.className = 'mname'; t.textContent = n.text; t.title = n.text;
          b.className = 'meter';
          d.appendChild(t); d.appendChild(b); rows.appendChild(d);
          if (old[n.key]) { single[n.key] = old[n.key]; old[n.key].forEach(function (x) { b.appendChild(x.el); }); } else single[n.key] = pair(b);
          b.appendChild(scale());
        });
        go();
      }
    };
  };
})();
