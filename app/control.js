/* Wacker-VT Jingle Player – Bedienoberflaeche (Tablet, Handy, PC). */
(function () {
  'use strict';
  var t = function (k) { return window.I18N.t(k); };
  var $ = function (id) { return document.getElementById(id); };
  var COLORS = ['navy', 'orange', 'green', 'red', 'blue', 'teal', 'purple', 'grey', 'black'];
  var VOL = window.Volume;
  var S = { only: 0, cfg: null, rt: null, local: false, info: {}, version: '', edit: false, online: false, hot: {}, dragFrom: null, view: 'banks', setTab: 'general', dock: lsGet('wvt.dock', '0') === '1', panels: [] };
  var SPK_SVG = '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true" focusable="false"><path d="M3 9v6h4l5 4V5L7 9H3z" fill="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  var LOOP_SVG = '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true" focusable="false"><path d="M18.55 7.41A8 8 0 1 1 11.30 4.03" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><polygon points="12.20,7.37 15.49,3.66 11.60,0.59" fill="currentColor"/></svg>';
  var bridge = window.wvt || null; // nur in der Electron-App am Player-Rechner

  function h(tag, props, kids) {
    var el = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      var v = props[k];
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'html') el.innerHTML = v; // nur feste, eigene Zeichenketten
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else if (v !== false && v != null) el.setAttribute(k, v);
    });
    (kids || []).forEach(function (c) { if (c) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return el;
  }
  (function () { var m = /^\/bank\/?(\d+)$/.exec(location.pathname); S.only = m ? Number(m[1]) : 0; S.plPage = /^\/playlist\/?$/.test(location.pathname); })();
  function bankNo(b) { return b.n || (S.cfg.banks.indexOf(b) + 1); }
  function lsGet(k, d) { try { return localStorage.getItem(k) || d; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  // ---------- Verbindung ----------
  // Raspberry-Pi-Fassung (app/pi.js); unter Windows null. ext: Zusatzfunktionen des Programms (Fenster bzw. Pi)
  var pi = null;
  var ext = window.wvt || {};
  function audOp(o) { return pi ? pi.audition(o, op) : op(o); }
  function post(url, body) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json(); });
  }
  function cmd(line) { return post('/api/cmd', { line: line }).catch(function () { setOnline(false); }); }
  // Regler, der schon beim Ziehen wirkt: immer nur ein Befehl unterwegs, hoechstens alle 50 ms, am Ende immer der letzte Wert.
  // busy() ist wahr, solange gezogen oder gesendet wird (dann folgt der Regler dem Player nicht).
  function liveSlider(el, line, show) {
    var want = null, sent = null, flying = false, timer = null, hold = 0, down = false;
    function pump() {
      timer = null;
      if (flying || want === null || want === sent) return;
      // sent/want sind dB-Werte
      flying = true; sent = want;
      cmd(line + ' ' + VOL.wire(sent)).then(function () { flying = false; hold = Date.now() + 400; if (want !== sent && !timer) timer = setTimeout(pump, 50); });
    }
    function cur() { return VOL.posToDb(el.value / 1000); }
    function set() { want = cur(); hold = Date.now() + 400; if (!timer && !flying) timer = setTimeout(pump, sent === null ? 0 : 50); }
    el.addEventListener('pointerdown', function () { down = true; });
    ['pointerup', 'pointercancel', 'blur'].forEach(function (n) { el.addEventListener(n, function () { down = false; }); });
    el.addEventListener('input', function () { show(cur()); set(); });
    el.addEventListener('change', function () { down = false; show(cur()); set(); });
    // Pfeiltasten: 0,5 dB, Bild auf/ab: 3 dB
    el.addEventListener('keydown', function (e) {
      var d = { ArrowUp: 0.5, ArrowRight: 0.5, ArrowDown: -0.5, ArrowLeft: -0.5, PageUp: 3, PageDown: -3 }[e.key];
      if (!d) return;
      e.preventDefault();
      el.value = Math.round(VOL.dbToPos(VOL.step(cur(), d)) * 1000);
      el.dispatchEvent(new Event('input'));
    });
    return { busy: function () { return down || flying || Date.now() < hold; }, follow: function () { want = sent = null; } };
  }
  function volText(db) { return VOL.fmt(db, window.I18N.lang); }
  function dbOf(v) { return typeof v === 'number' ? v : -Infinity; } // null = stumm
  function setVol(el, out, db, live) {
    var pos = String(Math.round(VOL.dbToPos(db) * 1000)), txt = volText(db);
    if (el.value !== pos) { if (live) live.follow(); el.value = pos; }
    if (out.textContent !== txt) { out.textContent = txt; el.setAttribute('aria-valuetext', txt); }
  }
  var masterLive = null;
  function followMaster(v) {
    if (masterLive && masterLive.busy()) return;
    setVol($('master'), $('masterOut'), v, masterLive);
  }

  function op(o) {
    return post('/api/config', o).then(function (r) {
      if (r && r.ok === false) toast(errText(r.error), true);
      else if (r) normWatch(o.op === 'normalizeAll' ? r.ids : o.op === 'addButtons' ? r.added : o.op === 'updateButtons' && o.patch.normalize ? o.ids : null);
      return r;
    }).catch(function () { toast(t('offline'), true); return { ok: false }; });
  }
  function errText(e) {
    var m = { undo: 'undoGone', full: 'full', 'local-only': 'localOnly', forbidden: 'noEdit', occupied: 'bankOcc', none: 'noFile', 'no-preview-output': 'noPreviewOut', taken: 'groupTaken', last: 'bankLast', exists: 'mdExists', ext: 'upExt', name: 'upName', path: 'upName', missing: 'mdMissing', 'in-use': 'mdInUseErr' };
    return m[e] ? t(m[e]) : String(e || 'Fehler');
  }

  var toastTimer = null;
  function toast(msg, err) {
    var el = $('toast');
    el.textContent = msg;
    el.className = 'show' + (err ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = ''; }, 2600);
  }

  function setOnline(on) {
    S.online = on;
    updateBanner();
  }
  function updateBanner() {
    var b = $('banner');
    var msg = '';
    var warn = false;
    if (!S.online) msg = t('offline');
    else if (S.rt && !S.rt.audioReady) { msg = t('audioOff'); warn = true; }
    else if (!pi && S.rt && S.rt.missingOutputs && S.rt.missingOutputs.length) { msg = t('outMissing') + S.rt.missingOutputs.join(', '); warn = true; }
    else if (S.rt && S.rt.asioErrors && Object.keys(S.rt.asioErrors).length) { var k0 = Object.keys(S.rt.asioErrors)[0]; msg = t('asioErr') + k0 + ': ' + S.rt.asioErrors[k0]; warn = true; }
    else if (S.local && S.info && S.info.tcpError) { msg = t('tcpErr'); warn = true; }
    var miss = !msg && !!ext.relink && S.rt && S.rt.missingCount > 0;
    if (miss) { msg = t('missingBanner').replace('{n}', String(S.rt.missingCount)); warn = true; }
    b.hidden = !msg;
    b.textContent = msg;
    b.className = warn ? 'warn' : '';
    if (miss) b.appendChild(h('button', { type: 'button', class: 'btn small', text: t('relinkBtn'), onclick: function () { relinkDialog(); } }));
  }

  function connect() {
    var es = new EventSource('/api/events');
    es.addEventListener('config', function (e) { S.cfg = JSON.parse(e.data); setOnline(true); onConfig(); });
    es.addEventListener('state', function (e) { S.rt = JSON.parse(e.data); setOnline(true); onState(); });
    es.addEventListener('level', function (e) { if (!S.only && !S.plPage) meter.level(JSON.parse(e.data)); });
    es.onerror = function () { setOnline(false); };
  }

  // ---------- Darstellung ----------
  function applyTheme() {
    var th = lsGet('wvt.theme', 'light');
    document.documentElement.setAttribute('data-theme', th);
    $('logo').src = th === 'dark' ? '/assets/logo-dark.svg?c=' + 'hellblau' : '/assets/logo.svg';
  }
  function applyTexts() {
    window.I18N.apply();
    $('subtitle').textContent = t('subtitle');
    $('editBtn').textContent = S.edit ? t('editOn') : t('edit');
    $('editBtn').className = 'btn' + (S.edit ? ' primary' : '');
    $('ver').textContent = 'v' + S.version;
    $('chlog').textContent = t('changelog');
    document.body.classList.toggle('edit', S.edit);
    updateSel();
  }

  // ---------- Tasten und Baenke ----------
  function fmt(sec) {
    sec = Math.max(0, Math.round(sec));
    return Math.floor(sec / 60) + ':' + ('0' + (sec % 60)).slice(-2);
  }
  function curBank() {
    if (S.only) return S.cfg.banks.filter(function (b) { return bankNo(b) === S.only; })[0] || null;
    return (S.cfg && S.cfg.banks[S.rt ? S.rt.bank : 0]) || (S.cfg && S.cfg.banks[0]);
  }

  function onConfig() {
    rebuildHot();
    followMaster(S.rt ? dbOf(S.rt.masterDb) : VOL.pctToDb(S.cfg.settings.master));
    renderBanks();
    renderGrid();
    renderPlayers();
    if (S.rt) onState();
  }

  function showBank(i) {
    var was = S.view;
    S.view = 'banks';
    if (was !== 'banks') { applyView(); renderBanks(); }
    cmd('BANK ' + (i + 1));
  }
  function delBank(b, after) {
    var n = b.cells.filter(Boolean).length;
    var msg = (n ? t('bankDelConfirmN') : t('bankDelConfirm0')).replace('%n', b.name).replace('%c', String(n));
    if (window.confirm(msg)) op({ op: 'deleteBank', id: b.id }).then(function () { if (after) after(); });
  }
  // Bewegte Balken an den Reitern: zeigen, wo gerade Ton laeuft (Bank: Taste dieser Bank, Playlist: Wiedergabe oder Pause)
  function eqIcon() { return h('span', { class: 'eq', 'aria-hidden': 'true' }, [h('i'), h('i'), h('i')]); }
  function updateTabs() {
    if (!S.rt || !S.cfg) return;
    var now = Date.now(), ids = {};
    S.rt.playing.forEach(function (p) { ids[p.id] = true; });
    S.tabHold = S.tabHold || {};
    document.querySelectorAll('#banks .tab[data-bank]').forEach(function (tab) {
      var b = S.cfg.banks[Number(tab.getAttribute('data-bank'))];
      var run = !!b && b.cells.some(function (c) { return c && ids[c]; });
      if (run) S.tabHold[b.id] = now;
      var on = run || (!!b && S.tabHold[b.id] && now - S.tabHold[b.id] < 450);
      tab.classList.toggle('eq-run', !!on);
      var base = b ? b.name : '';
      tab.setAttribute('aria-label', on ? base + ' – ' + (window.I18N.lang === 'en' ? 'playing' : 'läuft') : base);
    });
    var pl = document.querySelector('#banks .pltab');
    if (pl) {
      var st = S.rt.player ? S.rt.player.state : 'stopped';
      pl.classList.toggle('eq-run', st === 'playing');
      pl.classList.toggle('eq-pause', st === 'paused');
      pl.setAttribute('aria-label', t('playlistTab') + (st === 'playing' ? ' – ' + (window.I18N.lang === 'en' ? 'playing' : 'läuft') : (st === 'paused' ? ' – Pause' : '')));
    }
  }
  setInterval(updateTabs, 300);

  function renderBanks() {
    var nav = $('banks');
    nav.textContent = '';
    var cur = S.rt ? S.rt.bank : 0;
    nav.hidden = !!(S.only || S.plPage);
    if (S.only || S.plPage) return;
    var drag = function (tab, i) {
      var timer = null;
      var clear = function () { clearTimeout(timer); timer = null; tab.classList.remove('over'); };
      tab.addEventListener('dragover', function (e) {
        if (!S.edit || !S.dragFrom) return;
        e.preventDefault();
        tab.classList.add('over');
        // Taste ueber einem Reiter halten: Bank oeffnet sich, dann auf dem gewuenschten Platz ablegen
        if (!timer && !(S.view === 'banks' && i === (S.rt ? S.rt.bank : 0))) timer = setTimeout(function () { timer = null; showBank(i); }, 600);
      });
      tab.addEventListener('dragleave', clear);
      tab.addEventListener('drop', function (e) {
        clear();
        if (!S.edit || !S.dragFrom) return;
        e.preventDefault();
        var from = S.dragFrom; S.dragFrom = null;
        op({ op: 'moveButton', from: from, to: { bank: i, index: -1 } });
      });
    };
    S.cfg.banks.forEach(function (b, i) {
      var active = S.view === 'banks' && i === cur;
      var tab = h('button', { class: 'tab' + (active ? ' active' : ''), type: 'button', onclick: function () { showBank(i); } }, [eqIcon(), h('span', { text: b.name })]);
      tab.setAttribute('data-bank', String(i));
      if (S.edit && S.local && S.cfg.banks.length > 1) {
        tab.appendChild(h('span', { class: 'tabx', role: 'button', title: t('bankDelX'), 'aria-label': t('bankDelX'), text: '×', onclick: function (e) { e.stopPropagation(); delBank(b); } }));
      }
      drag(tab, i);
      nav.appendChild(tab);
    });
    nav.appendChild(h('button', { class: 'tab pltab' + (S.view === 'pl' ? ' active' : ''), type: 'button', onclick: function () { S.view = 'pl'; applyView(); renderBanks(); } }, [eqIcon(), h('span', { text: t('playlistTab') })]));
    updateTabs();
    if (canEditPl()) nav.appendChild(h('button', { class: 'tab add', text: t('addBank'), onclick: function () { op({ op: 'addBank' }); } }));
  }

  // Ausgang der Taste (eigener oder ueber die Gruppe), null = Standardausgang
  function outOf(b) {
    if (b.output) return { label: b.output, via: '' };
    var g = (S.cfg.groups || []).filter(function (x) { return x.name === b.group; })[0];
    if (g && g.output) return { label: g.output, via: g.name };
    return null;
  }
  function outIcon(b) {
    var o = outOf(b);
    if (!o || o.label === S.cfg.settings.defaultOutput) return null;
    return h('span', { class: 'outico', title: t('padOutTitle') + ': ' + o.label + (o.via ? ' (' + t('viaGroup') + ' ' + o.via + ')' : ''), html: SPK_SVG });
  }

  // Auf dem Raspberry Pi startet eine Taste erst, wenn ihre Datei eingelesen ist
  function playPad(id) {
    if (pi && S.rt && !S.rt.loaded[id]) return toast(t('padWait'), true);
    cmd('PLAY ' + id);
  }
  function renderGrid() {
    var g = $('grid');
    g.textContent = '';
    var bank = curBank();
    if (!bank) return;
    g.style.gridTemplateColumns = 'repeat(' + bank.cols + ', minmax(var(--padmin, 0px), 1fr))';
    var bi = S.cfg.banks.indexOf(bank);
    bank.cells.forEach(function (id, i) {
      var b = id && S.cfg.buttons[id];
      var el;
      if (!b) {
        el = h('div', { class: 'slot', text: S.edit ? '+' : '', title: t('empty'), onclick: function () { if (S.edit && !S.multi) addFiles(bi, i); } });
      } else {
        el = h('div', { class: 'pad c-' + b.color, 'data-id': b.id, title: b.id }, [
          h('div', { class: 'name', text: b.name }),
          h('div', { class: 'meta' }, [h('span', { class: 'time' }), outIcon(b), h('span', { class: 'hk', text: b.hotkey || '' })]),
          h('div', { class: 'bar' }, [h('i'), h('b', { class: 'lm', hidden: true }), h('b', { class: 'lm', hidden: true })]),
          h('button', { class: 'exitbtn', type: 'button', title: t('exitLoop'), 'aria-label': t('exitLoop'), html: LOOP_SVG, onclick: function (e) { e.stopPropagation(); cmd('EXIT ' + b.id); } }),
          h('button', { class: 'stopbtn', type: 'button', title: 'Stop', 'aria-label': 'Stop', text: '■', onclick: function (e) { e.stopPropagation(); cmd('STOP ' + b.id); } })
        ]);
        el.appendChild(h('span', { class: 'spin', 'aria-hidden': 'true' }));
        el.addEventListener('click', function (e) {
          if (S.edit && (S.multi || e.ctrlKey || e.metaKey || e.shiftKey)) return pickPad(bank, i, b.id, e.shiftKey);
          if (S.edit) openEditor(b.id); else playPad(b.id);
        });
        if (S.edit && S.multi) {
          el.setAttribute('role', 'checkbox'); el.tabIndex = 0;
          el.appendChild(h('span', { class: 'pick', 'aria-hidden': 'true' }));
          el.addEventListener('keydown', function (e) { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); pickPad(bank, i, b.id, e.shiftKey); } });
        }
        // Rechtsklick (am Touchgeraet langes Druecken): Einstellungen der Taste, ohne den Bearbeiten-Knopf
        el.addEventListener('contextmenu', function (e) {
          e.preventDefault();
          if (S.multi) return;
          if (!S.local && !(S.cfg && S.cfg.settings.webEdit)) return toast(t('noEdit'), true);
          openEditor(b.id);
        });
        if (S.edit && !S.multi) {
          el.draggable = true;
          el.addEventListener('dragstart', function (e) { S.dragFrom = { bank: bi, index: i }; e.dataTransfer.setData('text/x-wvt', String(i)); e.dataTransfer.effectAllowed = 'move'; });
        }
      }
      el.addEventListener('dragover', function (e) { if (S.edit) { e.preventDefault(); el.classList.add('over'); } });
      el.addEventListener('dragleave', function () { el.classList.remove('over'); });
      el.addEventListener('drop', function (e) {
        el.classList.remove('over');
        if (!S.edit) return;
        e.preventDefault();
        var files = e.dataTransfer.files;
        if (files && files.length) {
          if (!bridge) {
            if (!canWebEdit()) return toast(t('noEdit'), true);
            var dl = Array.prototype.slice.call(files);
            uploadFiles(dl, 'Jingles').then(function (rels) { if (rels.length) addWithNorm(bi, i, rels, true); });
            return;
          }
          var paths = [];
          for (var k = 0; k < files.length; k++) { var p = bridge.pathForFile(files[k]); if (p) paths.push(p); }
          if (paths.length) addWithNorm(bi, i, paths);
        } else if (S.dragFrom) {
          op({ op: 'moveButton', from: S.dragFrom, to: { bank: bi, index: i } });
        }
        S.dragFrom = null;
      });
      g.appendChild(el);
    });
    updatePads();
    updateSel();
  }

  // ---------- Mehrfachauswahl: mehrere Tasten gemeinsam aendern ----------
  S.sel = {};
  var selAnchor = null, undoToken = null;
  var COLOR_DE = { navy: 'Navy', orange: 'Orange', green: 'Grün', red: 'Rot', blue: 'Blau', teal: 'Türkis', purple: 'Violett', gray: 'Grau', grey: 'Grau', black: 'Schwarz' };
  function setMulti(on) {
    S.multi = !!on && S.edit;
    if (!S.multi) S.sel = {};
    selAnchor = null;
    renderGrid();
  }
  function selIds() { return S.cfg ? Object.keys(S.sel).filter(function (id) { return S.cfg.buttons[id]; }) : []; }
  function pickPad(bank, i, id, range) {
    var fresh = !S.multi;
    if (fresh) { S.multi = true; S.sel = {}; }
    if (range && selAnchor && selAnchor.bank === bank.id) {
      for (var k = Math.min(i, selAnchor.i); k <= Math.max(i, selAnchor.i); k++) if (bank.cells[k]) S.sel[bank.cells[k]] = 1;
    } else {
      if (S.sel[id]) delete S.sel[id]; else S.sel[id] = 1;
      selAnchor = { bank: bank.id, i: i };
    }
    if (fresh) renderGrid(); else updateSel();
  }
  function updateSel() {
    var mb = $('multiBtn'), bar = $('selbar');
    var show = !!(S.edit && S.cfg && S.view !== 'pl');
    mb.hidden = !show;
    mb.textContent = t('multi');
    mb.className = 'btn' + (S.multi ? ' primary' : '');
    mb.setAttribute('aria-pressed', String(!!S.multi));
    document.body.classList.toggle('multi', !!S.multi);
    bar.hidden = !(show && S.multi);
    if (!S.cfg || !S.multi) return;
    document.querySelectorAll('.pad').forEach(function (el) {
      var on = !!S.sel[el.getAttribute('data-id')];
      el.classList.toggle('sel', on);
      el.setAttribute('aria-checked', String(on));
    });
    if (bar.hidden) return;
    var ids = selIds(), n = ids.length, bank = curBank();
    var other = bank ? ids.filter(function (id) { return bank.cells.indexOf(id) < 0; }).length : 0;
    var label = h('span', { class: 'seln', text: n > 1 ? t('multiN').replace('{n}', String(n)) : n ? t('multi1') : t('multi0') });
    if (other) label.appendChild(h('small', { text: t('multiOther').replace('{n}', String(other)) }));
    bar.textContent = '';
    bar.appendChild(label);
    if (undoToken) bar.appendChild(h('button', { type: 'button', class: 'btn', text: t('multiUndo'), onclick: function () {
      var tok = undoToken; undoToken = null;
      op({ op: 'undoButtons', token: tok }).then(function (r) { if (r && r.ok) toast(t('multiUndone')); updateSel(); });
    } }));
    bar.appendChild(h('button', { type: 'button', class: 'btn', text: t('multiBank'), onclick: function () {
      var b = curBank(); if (b) b.cells.forEach(function (id) { if (id) S.sel[id] = 1; }); updateSel();
    } }));
    if (!n) return;
    bar.appendChild(h('button', { type: 'button', class: 'btn', text: t('multiNone'), onclick: function () { S.sel = {}; selAnchor = null; updateSel(); } }));
    bar.appendChild(h('button', { type: 'button', class: 'btn danger', text: t('multiDel'), onclick: function () {
      var del = selIds();
      if (!window.confirm(t('multiDelConfirm').replace('{n}', String(del.length)))) return;
      op({ op: 'deleteButtons', ids: del }).then(function (r) { if (r && r.ok) { S.sel = {}; updateSel(); } });
    } }));
    bar.appendChild(h('button', { type: 'button', class: 'btn primary', text: t('multiEdit'), onclick: openMulti }));
  }

  function openMulti() {
    var ids = selIds(), n = ids.length;
    if (!n) return;
    var KEEP = '__keep', all = ids.map(function (id) { return S.cfg.buttons[id]; });
    var fields = []; // {name, el, changed(), put(patch)}
    // Zeigt, was die Tasten gerade haben: gemeinsamer Wert oder "verschieden"
    function now(key, fmtv) {
      var v = all[0][key];
      return t('nowIs') + ': ' + (all.every(function (b) { return b[key] === v; }) ? fmtv(v) : t('nowMix'));
    }
    function add(name, key, kids, fmtv, changed, put, wide) {
      var el = h('div', { class: 'field' + (wide ? ' wide' : '') }, [h('div', { class: 'lab', text: name })].concat(kids, [h('div', { class: 'hint', text: now(key, fmtv) })]));
      fields.push({ name: name, el: el, changed: changed, put: put });
      return el;
    }
    function pickSel(name, key, opts) {
      var sel = h('select', { 'aria-label': name }, [h('option', { value: KEEP, text: t('keep') })].concat(opts.map(function (o) { return h('option', { value: o[0], text: o[1] }); })));
      return add(name, key, [sel], function (v) { var o = opts.filter(function (x) { return x[0] === String(v); })[0]; return o ? o[1] : String(v); },
        function () { return sel.value !== KEEP; }, function (p) { p[key] = sel.value; });
    }
    function numField(name, key) {
      var inp = dec(0, { min: 0, max: 30, step: 0.1 });
      inp.value = ''; inp.setAttribute('aria-label', name);
      inp.addEventListener('blur', function () { if (!inp.value.trim()) inp.classList.remove('bad'); });
      nums.push(inp);
      return add(name + ' (' + t('multiEmpty') + ')', key, [inp], function (v) { return fmtN(v) + ' s'; }, function () { return inp.value.trim() !== ''; }, function (p) { p[key] = pv(inp); });
    }
    var nums = [];

    var color = null;
    var keepBtn = h('button', { type: 'button', class: 'sw keep', 'aria-pressed': 'true', text: t('keep') });
    var sw = h('div', { class: 'swatches' }, [keepBtn].concat(COLORS.map(function (c) { return h('button', { type: 'button', class: 'sw c-' + c, 'data-c': c, 'aria-pressed': 'false', title: c, 'aria-label': c }); })));
    sw.addEventListener('click', function (e) {
      var bt = e.target.closest ? e.target.closest('.sw') : null;
      if (!bt) return;
      color = bt.getAttribute('data-c');
      sw.querySelectorAll('.sw').forEach(function (x) { x.setAttribute('aria-pressed', String(x === bt)); });
      refresh();
    });
    var fColor = add(t('color'), 'color', [sw], function (v) { return window.I18N.lang === 'de' && COLOR_DE[v] ? COLOR_DE[v] : v; }, function () { return !!color; }, function (p) { p.color = color; }, true);

    var gm = h('select', { 'aria-label': t('gainShort') }, [[KEEP, t('keep')], ['set', t('gainSet')], ['rel', t('gainRel')], ['norm', t('gainNorm')]].map(function (o) { return h('option', { value: o[0], text: o[1] }); }));
    var gv = dec(0, { min: -72, max: 72, step: 0.5 }); gv.value = ''; gv.setAttribute('aria-label', 'dB');
    var gh = h('div', { class: 'hint' });
    var gRow = h('div', { class: 'row', style: 'margin-top:6px', hidden: true }, [gv, gh]);
    gm.addEventListener('change', function () {
      gRow.style.display = gm.value === 'set' || gm.value === 'rel' ? '' : 'none';
      gv.value = ''; gv.classList.remove('bad');
      gh.textContent = gm.value === 'rel' ? t('gainRelHint') : 'dB (-60 … 12)';
      if (gRow.style.display === '') gv.focus();
    });
    gRow.hidden = false; gRow.style.display = 'none';
    var fGain = add(t('gainShort'), 'gainDb', [gm, gRow], function (v) { return fmtN(v) + ' dB'; }, function () { return gm.value !== KEEP; }, function (p) {
      if (gm.value === 'norm') p.normalize = true; else p[gm.value === 'rel' ? 'gainRel' : 'gainDb'] = pv(gv);
    }, true);

    var onOff = [['true', t('yes')], ['false', t('no')]];
    var fLoop = pickSel(t('loop'), 'loop', onOff);
    var out = outPicker(KEEP, t('outInherit'), { value: KEEP, text: t('keep') });
    var od = out.querySelector('select');
    od.insertBefore(od.querySelector('option[value="' + KEEP + '"]'), od.firstChild);
    var fOut = add(t('outButton'), 'output', [out], function (v) { return v || t('outInherit'); }, function () { return out.value !== KEEP; }, function (p) { p.output = out.value; }, true);

    var groups = (S.cfg.groups || []).map(function (g) { return g.name; });
    var gs = h('select', { 'aria-label': t('groupShort') }, [h('option', { value: KEEP, text: t('keep') }), h('option', { value: '', text: t('groupNone') })]
      .concat(groups.map(function (g) { return h('option', { value: 'g:' + g, text: g }); }), [h('option', { value: '+', text: t('groupNew') })]));
    var gn = h('input', { type: 'text', maxlength: '40', 'aria-label': t('groupNewName'), style: 'margin-top:6px;display:none' });
    gs.addEventListener('change', function () { gn.style.display = gs.value === '+' ? '' : 'none'; if (gs.value === '+') gn.focus(); });
    var fGroup = add(t('groupShort'), 'group', [gs, gn], function (v) { return v || t('groupNone'); }, function () { return gs.value !== KEEP; }, function (p) { p.group = gs.value === '+' ? gn.value.trim() : gs.value.slice(2); }, true);

    var sum = h('div', { class: 'msum', 'aria-live': 'polite' });
    var go = h('button', { type: 'button', class: 'btn primary', text: t('multiApply').replace('{n}', String(n)), onclick: apply });
    function changed() { return fields.filter(function (f) { return f.changed(); }); }
    function refresh() {
      var c = changed();
      fields.forEach(function (f) { f.el.classList.toggle('chg', f.changed()); });
      sum.textContent = c.length ? t('multiChanges') + ': ' + c.map(function (f) { return f.name.replace(/ in s \(.*\)$/, ''); }).join(', ') : t('multiNothing');
    }
    function apply() {
      var c = changed();
      if (!c.length) return toast(t('multiNothing'), true);
      if (anyBad(nums.filter(function (x) { return x.value.trim() !== ''; })) || ((gm.value === 'set' || gm.value === 'rel') && isNaN(gv._parse()))) { if (isNaN(gv._parse())) gv.classList.add('bad'); return toast(t('invalidNum'), true); }
      if (gs.value === '+' && !gn.value.trim()) { gn.focus(); return toast(t('groupNewName'), true); }
      var patch = {};
      c.forEach(function (f) { f.put(patch); });
      if ('loop' in patch) patch.loop = patch.loop === 'true';
      op({ op: 'updateButtons', ids: ids, patch: patch }).then(function (r) {
        if (!r || r.ok === false) return;
        undoToken = r.undo || null;
        closeLayer();
        toast(t('multiDone').replace('{n}', String(r.n)) + (r.limited ? ' – ' + t('multiLimited').replace('{n}', String(r.limited)) : ''));
        updateSel();
      });
    }
    function close() { if (changed().length && !window.confirm(t('unsaved'))) return; closeLayer(); }
    var dlg = h('div', { class: 'dialog mdlg', role: 'dialog', 'aria-label': t('multiTitle').replace('{n}', String(n)) }, [
      h('h2', { text: t('multiTitle').replace('{n}', String(n)) }),
      h('p', { class: 'hint', text: t('multiHint') }),
      h('div', { class: 'mgrid' }, [
        fColor, fGain,
        numField(t('fadeInShort') + ' in s', 'fadeIn'), numField(t('fadeOutShort') + ' in s', 'fadeOut'),
        fLoop,
        pickSel(t('retrigger'), 'retrigger', ['restart', 'toggle', 'ignore'].map(function (v) { return [v, t('rt_' + v)]; })),
        pickSel(t('stopOthers'), 'stopOthers', ['off', 'group', 'bank', 'all'].map(function (v) { return [v, t('so_' + v)]; })),
        pickSel(t('duck'), 'duck', [['', t('duckInherit')], ['on', t('duckOn')], ['off', t('duckOff')]]),
        fOut, fGroup
      ]),
      h('div', { class: 'actions' }, [sum, h('button', { type: 'button', class: 'btn', text: t('cancel'), onclick: close }), go])
    ]);
    dlg.addEventListener('input', refresh); dlg.addEventListener('change', refresh);
    var back = h('div', { class: 'back' }, [dlg]);
    back.addEventListener('mousedown', function (e) { if (e.target === back) close(); });
    closeLayer();
    $('layer').appendChild(back);
    refresh();
    keepBtn.focus();
  }

  // ---------- Medienordner: Hochladen aus dem Browser ----------
  function pickBrowserFiles(multi) {
    return new Promise(function (resolve) {
      var inp = h('input', { type: 'file', accept: 'audio/*,.wav,.mp3,.flac,.ogg,.m4a,.aac,.opus', style: 'display:none' });
      if (multi !== false) inp.multiple = true;
      inp.addEventListener('change', function () { resolve(Array.prototype.slice.call(inp.files || [])); inp.remove(); });
      inp.addEventListener('cancel', function () { resolve([]); inp.remove(); });
      document.body.appendChild(inp);
      inp.click();
    });
  }
  // Dateien nacheinander hochladen; gibt die Namen im Medienordner zurueck
  function uploadFiles(files, dir) {
    var done = [], i = 0, total = files.length;
    function next() {
      if (i >= total) { toast(t('upDone').replace('{n}', String(done.length))); return Promise.resolve(done); }
      var f = files[i++];
      toast(t('upBusy').replace('{i}', String(i)).replace('{n}', String(total)).replace('{f}', f.name));
      return fetch('/api/upload?dir=' + encodeURIComponent(dir || '') + '&name=' + encodeURIComponent(f.name), { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: f })
        .then(function (r) { return r.json().catch(function () { return { ok: false }; }); })
        .then(function (r) {
          if (r && r.ok) done.push(r.path);
          else toast(f.name + ': ' + upErr(r && r.error), true);
          return next();
        }).catch(function () { toast(t('offline'), true); return done; });
    }
    return next();
  }
  function upErr(e) {
    var m = { ext: 'upExt', 'too-large': 'upBig', empty: 'upEmpty', forbidden: 'noEdit', name: 'upName' };
    return m[e] ? t(m[e]) : String(e || 'Fehler');
  }
  function canWebEdit() { return !!(S.local || (S.cfg && S.cfg.settings.webEdit)); }

  function addFiles(bi, index) {
    if (!bridge) {
      if (!canWebEdit()) return toast(t('noEdit'), true);
      return pickBrowserFiles().then(function (fl) {
        if (fl.length) uploadFiles(fl, 'Jingles').then(function (rels) { if (rels.length) addWithNorm(bi, index, rels, true); });
      });
    }
    bridge.pickFiles().then(function (paths) {
      if (paths && paths.length) addWithNorm(bi, index, paths);
    });
  }

  // Beim Hinzufuegen fragen, ob die neuen Tasten lautheitsnormalisiert werden sollen (abschaltbar)
  function addWithNorm(bi, index, paths, isMedia) {
    var base = { op: 'addButtons', bank: bi, index: index };
    base[isMedia ? 'mediaFiles' : 'files'] = paths;
    if (!S.cfg.settings.normalizeAsk) return op(base);
    var remember = h('input', { type: 'checkbox' });
    var go = function (choice) {
      closeLayer();
      if (remember.checked) {
        op({ op: 'updateSettings', patch: { normalize: choice === 'on', normalizeAsk: false } }).then(function () { return op(base); });
      } else {
        base.normalize = choice;
        op(base);
      }
    };
    var d = h('div', { class: 'dialog' }, [
      h('h2', { text: t('normAskTitle') }),
      h('p', { text: t('normAskText').replace('{n}', String(paths.length)).replace('{t}', fmtN(S.cfg.settings.normalizeTarget)) }),
      h('label', { class: 'check' }, [remember, h('span', { text: t('normRemember') })]),
      h('div', { class: 'actions' }, [
        h('button', { class: 'btn', type: 'button', text: t('cancel'), onclick: closeLayer }),
        h('button', { class: 'btn', type: 'button', text: t('normNo'), onclick: function () { go('off'); } }),
        h('button', { class: 'btn primary', type: 'button', text: t('normYes'), onclick: function () { go('on'); } })
      ])
    ]);
    var back = h('div', { class: 'back' }, [d]);
    back.addEventListener('mousedown', function (e) { if (e.target === back) closeLayer(); });
    $('layer').textContent = ''; $('layer').appendChild(back);
  }

  // Fehlende Dateien suchen: Ordner waehlen, der Player sucht dort samt Unterordnern
  function relinkDialog(n) {
    if (!ext.relink) return;
    var cnt = n != null ? n : (S.rt && S.rt.missingCount) || 0;
    var info = h('p', { text: t('relinkText').replace('{n}', String(cnt)) });
    var goBtn = h('button', { class: 'btn primary', type: 'button', text: pi ? pi.L('Im Medienordner suchen', 'Search the media folder') : t('relinkChoose') });
    var cancelBtn = h('button', { class: 'btn', type: 'button', text: t('cancel'), onclick: closeLayer });
    goBtn.addEventListener('click', function () {
      goBtn.disabled = true; cancelBtn.disabled = true; info.textContent = t('relinkBusy');
      ext.relink().then(function (r) {
        closeLayer();
        if (!r || r.canceled) return;
        if (!r.ok) return toast(r.error || t('offline'), true);
        var rest = r.ambiguous + r.notFound;
        var msg = t('relinkResult').replace('{f}', String(r.found)).replace('{n}', String(r.total));
        if (r.ambiguous) msg += ' ' + t('relinkAmb').replace('{a}', String(r.ambiguous));
        if (r.notFound) msg += ' ' + t('relinkNone').replace('{m}', String(r.notFound));
        toast(msg, rest > 0);
      });
    });
    var d = h('div', { class: 'dialog' }, [
      h('h2', { text: t('relinkTitle') }), info,
      h('div', { class: 'actions' }, [cancelBtn, goBtn])
    ]);
    var back = h('div', { class: 'back' }, [d]);
    back.addEventListener('mousedown', function (e) { if (e.target === back) closeLayer(); });
    $('layer').textContent = ''; $('layer').appendChild(back);
  }

  // Alle Tasten auf einmal angleichen (mit Rueckfrage, weil Handwerte ueberschrieben werden)
  // Aenderungsprotokoll (aus CHANGELOG.md, neueste Version oben)
  function changelogDialog() {
    var body = h('div', { class: 'chbody', text: '…' });
    var d = h('div', { class: 'dialog chlog' }, [
      h('h2', { text: t('changelog') }), body,
      h('div', { class: 'actions' }, [h('button', { class: 'btn primary', type: 'button', text: t('close'), onclick: closeLayer })])
    ]);
    var back = h('div', { class: 'back' }, [d]);
    back.addEventListener('mousedown', function (e) { if (e.target === back) closeLayer(); });
    closeLayer(); $('layer').appendChild(back);
    fetch('/api/changelog').then(function (r) { return r.json(); }).then(function (j) {
      var secs = [], cur = null;
      String(j.text || '').split(/\r?\n/).forEach(function (ln) {
        var m = /^##\s+(.*)$/.exec(ln);
        if (m) { cur = { title: m[1], items: [] }; secs.push(cur); return; }
        var li = /^\s*[-*]\s+(.*)$/.exec(ln);
        if (li && cur) cur.items.push(li[1]);
      });
      var vnum = function (x) { var m = /(\d+)\.(\d+)\.(\d+)/.exec(x.title); return m ? (+m[1]) * 1e6 + (+m[2]) * 1e3 + (+m[3]) : 0; };
      secs.sort(function (a, b) { return vnum(b) - vnum(a); });
      if (!secs.length) { body.textContent = t('changelogNone'); return; }
      body.textContent = '';
      secs.forEach(function (sc) {
        body.appendChild(h('h3', { text: sc.title }));
        body.appendChild(h('ul', {}, sc.items.map(function (it) {
          var li = h('li', {});
          it.split(/(\*\*[^*]+\*\*)/).forEach(function (part) {
            if (/^\*\*[^*]+\*\*$/.test(part)) li.appendChild(h('strong', { text: part.slice(2, -2) }));
            else if (part) li.appendChild(document.createTextNode(part.replace(/`/g, '')));
          });
          return li;
        })));
      });
    }).catch(function () { body.textContent = t('changelogNone'); });
  }

  function normAllDialog() {
    var go = function (onlyUnset) {
      closeLayer();
      op({ op: 'normalizeAll', onlyUnset: onlyUnset }).then(function (r) {
        if (r && r.ok) toast(t('normAllDone').replace('{n}', String(r.applied + r.pending)));
      });
    };
    var d = h('div', { class: 'dialog' }, [
      h('h2', { text: t('normAllTitle') }),
      h('p', { text: t('normAllText').replace('{t}', fmtN(S.cfg.settings.normalizeTarget)) }),
      h('div', { class: 'actions' }, [
        h('button', { class: 'btn', type: 'button', text: t('cancel'), onclick: closeLayer }),
        h('button', { class: 'btn', type: 'button', text: t('normAllUnset'), onclick: function () { go(true); } }),
        h('button', { class: 'btn primary', type: 'button', text: t('normAllEvery'), onclick: function () { go(false); } })
      ])
    ]);
    var back = h('div', { class: 'back' }, [d]);
    back.addEventListener('mousedown', function (e) { if (e.target === back) closeLayer(); });
    $('layer').textContent = ''; $('layer').appendChild(back);
  }

  // Nach dem Angleichen: Buttons nennen, die wegen ihrer Spitzen nicht laut genug werden.
  // Wartet, bis alle betroffenen Messungen fertig sind.
  var normIds = [], normTimer = null, normStart = 0;
  function normWatch(ids) {
    if (!ids || !ids.length) return;
    normIds = normIds.concat(ids.filter(function (id) { return normIds.indexOf(id) < 0; }));
    normStart = Date.now();
    clearTimeout(normTimer);
    normTimer = setTimeout(normCheck, 700); // der neue Stand des Players muss erst da sein
  }
  function normCheck() {
    var rt = S.rt || {}, busy = (rt.measuring && rt.measuring.ids) || [];
    if (normIds.some(function (id) { return busy.indexOf(id) >= 0; }) && Date.now() - normStart < 30 * 60000) { normTimer = setTimeout(normCheck, 400); return; }
    var names = normIds.filter(function (id) {
      var m = rt.loudness && rt.loudness[id], b = S.cfg.buttons[id];
      return b && m && m.limited && m.auto != null && m.auto === b.gainDb;
    }).map(function (id) { return S.cfg.buttons[id].name; });
    normIds = [];
    if (!names.length) return;
    var old = document.querySelector('.normnote');
    if (old) old.remove();
    var n = names.length, more = n - 10, box = h('div', { class: 'normnote', role: 'status' }, [
      h('b', { text: n === 1 ? t('normMiss1') : t('normMissN').replace('{n}', String(n)) }),
      h('p', { text: names.slice(0, 10).join(', ') + (more > 0 ? ' ' + t('normMissMore').replace('{n}', String(more)) : '') }),
      h('p', { class: 'hint', text: t('normMissWhy') }),
      h('div', { class: 'row' }, [h('button', { type: 'button', class: 'btn small', text: t('close'), onclick: function () { box.remove(); } })])
    ]);
    document.body.appendChild(box);
  }

  // Pegelmeter: Zeile mit einzelnen Ausgaengen nur bei mehreren Ausgaengen (nicht auf dem Raspberry Pi)
  var meter = null, metersKey = '';
  function updateMeters() {
    if (S.only || S.plPage) return;
    var outs = (!pi && S.rt && S.rt.meterOutputs) || [], many = outs.length > 1, open = many && lsGet('wvt.meters', '0') === '1';
    var key = JSON.stringify([outs, open, window.I18N.lang]);
    if (key === metersKey) return;
    metersKey = key;
    $('metersBtn').hidden = !many;
    $('metersBtn').setAttribute('aria-pressed', String(open));
    $('meters').hidden = !open;
    meter.outputs(open ? outs.map(function (o) { return { key: o, text: o || t('outWin') }; }) : []);
  }

  // Fortschrittsbalken unten rechts, solange gemessen wird
  var measEl = null;
  function updateMeasure() {
    var m = S.rt && S.rt.measuring;
    var on = !!(m && m.total > 0);
    if (!on) { if (measEl) measEl.hidden = true; return; }
    if (!measEl) {
      measEl = h('div', { class: 'measbar', role: 'status' }, [h('div', { class: 'meastxt' }), h('div', { class: 'minibar' }, [h('div')])]);
      document.body.appendChild(measEl);
    }
    measEl.hidden = false;
    measEl.querySelector('.meastxt').textContent = t('measProgress').replace('{d}', String(m.done)).replace('{n}', String(m.total));
    measEl.querySelector('.minibar > div').style.width = Math.round(100 * m.done / m.total) + '%';
  }

  function onState() {
    // Master-Regler folgt dem Player (auch wenn ein anderes Gerät ihn verstellt hat)
    if (S.rt) followMaster(dbOf(S.rt.masterDb));
    if (!S.cfg) return;
    if (!S.only && S.rt.bank !== S.shownBank) { S.shownBank = S.rt.bank; renderBanks(); renderGrid(); } else updatePads();
    updateTabs();
    updateBanner();
    updatePlayers();
    updateOuts();
    updateMeters();
    updateStartHint();
    updateMeasure();
    if (S.hook) S.hook();
  }

  // Einstiegshinweis: solange keine Taste existiert, zeigt eine Sprechblase auf "Bearbeiten"
  function updateStartHint() {
    var el = $('starthint');
    var btn = $('editBtn');
    var want = !!(S.cfg && S.local && !S.only && !S.edit && Object.keys(S.cfg.buttons).length === 0 && btn && btn.offsetParent !== null);
    if (!want) { if (el) el.style.display = 'none'; return; }
    if (!el) {
      el = h('div', { id: 'starthint', class: 'starthint', role: 'note' });
      document.body.appendChild(el);
    }
    el.textContent = t('startHint');
    el.style.display = 'block';
    var r = btn.getBoundingClientRect();
    var w = el.offsetWidth;
    var cx = r.left + r.width / 2;
    var left = Math.max(8, Math.min(window.innerWidth - w - 8, cx - w / 2));
    el.style.left = left + 'px';
    el.style.top = (r.bottom + 12) + 'px';
    el.style.setProperty('--arrow', Math.round(cx - left) + 'px');
  }
  window.addEventListener('resize', function () { updateStartHint(); });

  // Lage des Loop-Bereichs im Wiedergabebereich (0..1), null ohne gueltigen Loop-Bereich
  function loopRange(b, info) {
    if (!b || !b.loopRegion || !info || !info.dur) return null;
    var end = b.outPoint > 0 ? Math.min(b.outPoint, info.dur) : info.dur, len = end - b.inPoint;
    if (!(len > 0) || b.loopStart < b.inPoint || b.loopEnd > end + 1e-3 || b.loopEnd - b.loopStart < 0.05) return null;
    return [(b.loopStart - b.inPoint) / len, Math.min(1, (b.loopEnd - b.inPoint) / len)];
  }

  function updatePads() {
    if (!S.rt) return;
    S.shownBank = S.rt.bank;
    var play = {};
    S.rt.playing.forEach(function (p) { play[p.id] = p; });
    document.querySelectorAll('.pad').forEach(function (el) {
      var id = el.getAttribute('data-id');
      var p = play[id];
      var info = S.rt.loaded[id];
      var b = S.cfg.buttons[id];
      el.classList.toggle('playing', !!p && !p.fading);
      el.classList.toggle('fading', !!p && !!p.fading);
      el.classList.toggle('looping', !!p && !!p.looping && !p.fading);
      el.classList.toggle('missing', !!info && info.ok === false);
      el.classList.toggle('loading', !info && !p);
      var dur = p && p.dur ? p.dur : info && info.dur ? info.dur : 0;
      var time = el.querySelector('.time');
      var bar = el.querySelector('.bar i');
      if (p && p.looping) { if (!time.firstChild || time.firstChild.nodeType !== 1) { time.innerHTML = '<span class="li">' + LOOP_SVG + '</span>Loop'; } }
      else if (p && p.dur && !b.loop) { time.textContent = '-' + fmt(p.dur - p.pos); }
      else if (p) { if (b.loop) { if (!time.firstChild || time.firstChild.nodeType !== 1) time.innerHTML = '<span class="li">' + LOOP_SVG + '</span>'; } else time.textContent = ''; }
      else { time.textContent = !info ? t('padLoading') : info.ok === false ? t('missing') : (dur ? fmt(dur) : ''); }
      bar.style.width = p && p.dur ? Math.min(100, Math.max(0, p.pos / p.dur * 100)) + '%' : '0';
      // Loop-Bereich: zwei gelbe Marken, bis die Taste den Loop verlaesst (beim naechsten Start wieder da)
      var lr = loopRange(b, info);
      var showLm = !!lr && (!p || !!p.looping);
      el.querySelectorAll('.lm').forEach(function (m, k) {
        m.hidden = !showLm;
        if (showLm) m.style.left = 'clamp(4px, calc(' + (lr[k] * 100).toFixed(2) + '% - 2px), calc(100% - 9px))';
      });
    });
  }

  // ---------- Playlist ----------
  var IC = {
    prev: '<svg viewBox="0 0 24 24" width="1.2em" height="1.2em" aria-hidden="true"><path d="M6 5h2v14H6zM20 5v14L9 12z" fill="currentColor"/></svg>',
    next: '<svg viewBox="0 0 24 24" width="1.2em" height="1.2em" aria-hidden="true"><path d="M16 5h2v14h-2zM4 5v14l11-7z" fill="currentColor"/></svg>',
    play: '<svg viewBox="0 0 24 24" width="1.4em" height="1.4em" aria-hidden="true"><path d="M7 4v16l13-8z" fill="currentColor"/></svg>',
    pause: '<svg viewBox="0 0 24 24" width="1.4em" height="1.4em" aria-hidden="true"><path d="M6 4h4v16H6zM14 4h4v16h-4z" fill="currentColor"/></svg>',
    stop: '<svg viewBox="0 0 24 24" width="1.2em" height="1.2em" aria-hidden="true"><path d="M6 6h12v12H6z" fill="currentColor"/></svg>'
  };
  var PLUI = [];
  function askName(title, initial, cb) {
    var inp = h('input', { type: 'text', value: initial || '', maxlength: '40' });
    var ok = function () { var v = inp.value.trim(); closeLayer(); if (v) cb(v); };
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    var d = h('div', { class: 'dialog' }, [h('h2', { text: title }), inp,
      h('div', { class: 'actions' }, [h('button', { class: 'btn', type: 'button', text: t('cancel'), onclick: closeLayer }), h('button', { class: 'btn act', type: 'button', text: 'OK', onclick: ok })])]);
    var back = h('div', { class: 'back' }, [d]);
    back.addEventListener('mousedown', function (e) { if (e.target === back) closeLayer(); });
    $('layer').textContent = ''; $('layer').appendChild(back);
    setTimeout(function () { inp.focus(); inp.select(); }, 0);
  }
  // Playlists bearbeiten: am Player-Rechner immer, per Web nur wenn Web-Bearbeitung erlaubt ist (sonst nur abspielen)
  function canEditPl() { return !!(S.local || (S.cfg && S.cfg.settings.webEdit)); }

  function playerView(compact) {
    var P = S.cfg.player;
    var lists = S.cfg.playlists || [];
    var cur = lists.filter(function (l) { return l.id === P.list; })[0] || null;
    var edit = canEditPl();
    var single = P.mode === 'single';
    var ui = { rows: [] };
    var root = h('div', { class: 'pl' + (compact ? ' compact' : '') });

    var sel = h('select', { 'aria-label': t('playlist') }, lists.map(function (l) { return h('option', { value: l.id, text: l.name }); }));
    sel.value = P.list;
    sel.addEventListener('change', function () {
      // Laeuft gerade ein Titel, beendet der Wechsel die Wiedergabe: erst nachfragen
      var rp = S.rt && S.rt.player;
      if (rp && rp.state !== 'stopped' && !window.confirm(t('plSwitchConfirm'))) { sel.value = P.list; return; }
      cmd('PLAYLIST SELECT ' + sel.value);
    });
    var head = h('div', { class: 'plhead' }, [lists.length ? sel : h('span', { class: 'hint', text: t('plNone') })]);
    if (edit) {
      head.appendChild(h('button', { type: 'button', class: 'btn small', text: '+', title: t('plNew'), 'aria-label': t('plNew'), onclick: function () {
        askName(t('plNamePrompt'), '', function (nm) { op({ op: 'addPlaylist', name: nm }).then(function (r) { if (r && r.id) op({ op: 'setPlayer', patch: { list: r.id } }); }); });
      } }));
      if (cur) {
        head.appendChild(h('button', { type: 'button', class: 'btn small', text: t('plRename'), onclick: function () { askName(t('plNamePrompt'), cur.name, function (nm) { op({ op: 'renamePlaylist', id: cur.id, name: nm }); }); } }));
        head.appendChild(h('button', { type: 'button', class: 'btn small danger', text: t('plDelete'), onclick: function () { if (window.confirm(t('plDeleteConfirm'))) op({ op: 'deletePlaylist', id: cur.id }); } }));
      }
    }
    root.appendChild(head);

    ui.title = h('div', { class: 'pltitle' });
    ui.tag = h('span', { class: 'plduck', text: t('plDuckedTag'), hidden: true });
    ui.time = h('span', { class: 'pltime' });
    ui.bar = h('i');
    ui.toggle = h('button', { type: 'button', class: 'btn plbig', 'aria-label': t('plPlay'), title: t('plPlay'), html: IC.play, onclick: function () { cmd('PLAYLIST TOGGLE'); } });
    ui.barBox = h('div', { class: 'bar seek', role: 'slider', 'aria-label': t('plSeek') }, [ui.bar]);
    // Klicken oder Ziehen setzt die Position im laufenden/pausierten Titel
    var seekAt = function (e) {
      var p = S.rt && S.rt.player;
      if (!p || p.state === 'stopped' || p.list !== P.list || !p.dur) return null;
      var r = ui.barBox.getBoundingClientRect();
      return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * p.dur;
    };
    var seeking = false;
    ui.barBox.addEventListener('pointerdown', function (e) {
      var s = seekAt(e);
      if (s == null) return;
      seeking = true;
      ui.seekPos = s; ui.seekLast = null; ui.seekSent = 0;
      try { ui.barBox.setPointerCapture(e.pointerId); } catch (x) {}
      ui.bar.style.width = Math.min(100, s / S.rt.player.dur * 100) + '%';
    });
    ui.barBox.addEventListener('pointermove', function (e) {
      if (!seeking) return;
      var s = seekAt(e);
      if (s == null) return;
      ui.seekPos = s;
      ui.bar.style.width = Math.min(100, s / S.rt.player.dur * 100) + '%';
      ui.time.textContent = fmt(s) + ' / ' + fmt(S.rt.player.dur);
      // beim Ziehen direkt mitspringen (gedrosselt)
      var now = Date.now();
      if (now - (ui.seekSent || 0) >= 150) { ui.seekSent = now; ui.seekLast = s; cmd('PLAYLIST SEEK ' + (Math.round(s * 10) / 10)); }
    });
    var endSeek = function (e) {
      if (!seeking) return;
      seeking = false;
      var s = seekAt(e);
      if (s == null) s = ui.seekPos;
      if (s !== ui.seekLast) cmd('PLAYLIST SEEK ' + (Math.round(s * 10) / 10));
      ui.seekLast = null; ui.seekSent = 0;
    };
    ui.barBox.addEventListener('pointerup', endSeek);
    ui.barBox.addEventListener('pointercancel', function () { seeking = false; });
    ui.isSeeking = function () { return seeking; };
    root.appendChild(h('div', { class: 'plnow' }, [ui.title, h('div', { class: 'plmeta' }, [ui.time, ui.tag]), ui.barBox]));
    root.appendChild(h('div', { class: 'pltrans' }, [
      h('button', { type: 'button', class: 'btn', 'aria-label': t('plPrev'), title: t('plPrev'), html: IC.prev, onclick: function () { cmd('PLAYLIST PREV'); } }),
      ui.toggle,
      h('button', { type: 'button', class: 'btn', 'aria-label': t('plStop'), title: t('plStop'), html: IC.stop, onclick: function () { cmd('PLAYLIST STOP'); } }),
      h('button', { type: 'button', class: 'btn', 'aria-label': t('plNext'), title: t('plNext'), html: IC.next, onclick: function () { cmd('PLAYLIST NEXT'); } })
    ]));
    var vol = h('input', { type: 'range', min: '0', max: '1000', step: '1', value: '0', 'aria-label': t('plVolume') });
    var vout = h('output', {});
    var volLive = liveSlider(vol, 'PLAYLIST VOLUME', function (db) { vout.textContent = volText(db); });
    setVol(vol, vout, S.rt && S.rt.player ? dbOf(S.rt.player.volumeDb) : VOL.pctToDb(P.volume), null);
    ui.follow = function (v) {
      if (typeof v !== 'number') return;
      if (!volLive.busy()) setVol(vol, vout, v, volLive);
    };
    root.appendChild(h('label', { class: 'plvol' }, [h('span', { text: t('plVolume') }), vol, vout]));
    var rpNext = { off: 'all', all: 'one', one: 'off' };
    var rpName = { off: t('plOff'), all: t('plAll'), one: t('plOne') };
    root.appendChild(h('div', { class: 'plopts' }, [
      h('button', { type: 'button', class: 'btn small' + (P.repeat !== 'off' ? ' primary' : ''), text: t('plRepeat') + ': ' + rpName[P.repeat], onclick: function () { cmd('PLAYLIST REPEAT ' + rpNext[P.repeat].toUpperCase()); } }),
      h('button', { type: 'button', class: 'btn small' + (P.shuffle ? ' primary' : ''), 'aria-pressed': String(!!P.shuffle), text: t('plShuffle'), onclick: function () { cmd('PLAYLIST SHUFFLE TOGGLE'); } }),
      h('button', { type: 'button', class: 'btn small' + (single ? ' primary' : ''), 'aria-pressed': String(single), title: t('plSingleHint'), text: t('plSingle'), onclick: function () { cmd('PLAYLIST MODE TOGGLE'); } })
    ]));

    var list = h('ol', { class: 'pllist' });
    var tracks = cur ? cur.tracks : [];
    var addPaths = function (paths, at, isMedia) { if (paths && paths.length && cur) { var o = { op: 'addTracks', id: cur.id, index: at }; o[isMedia ? 'mediaFiles' : 'files'] = paths; op(o); } };
    var addBrowser = function (fl, at) { if (fl.length) uploadFiles(fl, 'Playlist').then(function (rels) { addPaths(rels, at, true); }); };
    tracks.forEach(function (tr, i) {
      var li = h('li', { class: 'plrow', tabindex: '0' }, [h('span', { class: 'pln', text: String(i + 1) }), h('span', { class: 'plname', text: tr.name })]);
      if (cur && S.rt && S.rt.missingTracks && (S.rt.missingTracks[cur.id] || []).indexOf(i + 1) >= 0) li.classList.add('miss');
      // Anklicken waehlt nur aus; abgespielt wird erst mit dem Play-Knopf
      li.addEventListener('click', function () { cmd('PLAYLIST PICK ' + (i + 1)); });
      li.addEventListener('keydown', function (e) { if (e.key === 'Enter') cmd('PLAYLIST PICK ' + (i + 1)); });
      if (edit) {
        li.setAttribute('draggable', 'true');
        li.appendChild(h('button', { type: 'button', class: 'plx', 'aria-label': t('plRemove'), title: t('plRemove'), text: '×', onclick: function (e) { e.stopPropagation(); if (window.confirm(t('plRemoveConfirm').replace('%n', tr.name))) op({ op: 'removeTrack', id: cur.id, index: i }); } }));
        li.addEventListener('dragstart', function (e) { S.plDrag = i; e.dataTransfer.setData('text/x-wvt-track', String(i)); e.dataTransfer.effectAllowed = 'move'; });
        li.addEventListener('dragend', function () { S.plDrag = null; });
      }
      ui.rows.push(li);
      list.appendChild(li);
    });
    if (!tracks.length && cur) list.appendChild(h('li', { class: 'plempty hint', text: t('plEmpty') }));
    if (edit && cur) {
      // Einfuegeposition: obere Zeilenhaelfte = davor, untere = danach
      var rowAt = function (e) {
        var r = e.target.closest ? e.target.closest('.plrow') : null;
        if (!r) return tracks.length;
        var b = r.getBoundingClientRect();
        return ui.rows.indexOf(r) + (e.clientY > b.top + b.height / 2 ? 1 : 0);
      };
      var clearMarks = function () { ui.rows.forEach(function (x) { x.classList.remove('dropbefore', 'dropafter'); }); };
      list.addEventListener('dragover', function (e) {
        e.preventDefault();
        clearMarks();
        var r = e.target.closest ? e.target.closest('.plrow') : null;
        if (r) { var b = r.getBoundingClientRect(); r.classList.add(e.clientY > b.top + b.height / 2 ? 'dropafter' : 'dropbefore'); }
      });
      list.addEventListener('dragleave', function (e) { if (e.target === list) clearMarks(); });
      list.addEventListener('drop', function (e) {
        e.preventDefault();
        var at = rowAt(e);
        clearMarks();
        if (S.plDrag != null) { var from = S.plDrag; S.plDrag = null; op({ op: 'moveTrack', id: cur.id, from: from, to: at > from ? at - 1 : at }); return; }
        if (!bridge) { if (!canWebEdit()) return toast(t('noEdit'), true); return addBrowser(Array.prototype.slice.call(e.dataTransfer.files), at); }
        var files = e.dataTransfer.files, paths = [];
        for (var k = 0; k < files.length; k++) { var p = bridge.pathForFile(files[k]); if (p) paths.push(p); }
        addPaths(paths, at);
      });
    }
    root.appendChild(list);
    if (edit && cur && canWebEdit()) {
      root.appendChild(h('button', { type: 'button', class: 'btn small', text: t('plAdd'), onclick: function () { if (bridge) bridge.pickFiles().then(function (p) { addPaths(p); }); else pickBrowserFiles().then(function (fl) { addBrowser(fl); }); } }));
    }

    ui.update = function () {
      var p = S.rt && S.rt.player;
      if (!p) return;
      var mine = p.list === P.list;
      var nextTr = mine && p.next > 0 && cur && cur.tracks[p.next - 1] ? cur.tracks[p.next - 1].name : '';
      ui.title.textContent = mine && p.name ? p.name : (nextTr ? t('plUpNext') + ': ' + nextTr : (p.state === 'stopped' || !mine ? t('plNowStopped') : ''));
      var show = mine && p.state !== 'stopped';
      if (!ui.isSeeking()) {
        ui.time.textContent = show ? fmt(p.pos) + (p.dur ? ' / ' + fmt(p.dur) : '') : '';
        ui.bar.style.width = show && p.dur ? Math.min(100, p.pos / p.dur * 100) + '%' : '0';
      }
      ui.tag.hidden = !p.ducked;
      ui.follow(dbOf(p.volumeDb));
      var playing = p.state === 'playing';
      // Einzelmodus: der Knopf spielt immer den naechsten Titel an (statt zu pausieren)
      var asPause = playing && !single;
      var tip = single && playing ? t('plPlayNext') : (asPause ? t('plPause') : t('plPlay'));
      ui.toggle.innerHTML = asPause ? IC.pause : IC.play;
      ui.toggle.classList.toggle('act', playing);
      ui.toggle.setAttribute('aria-label', tip);
      ui.toggle.title = tip;
      var outg = mine && p.outgoing ? p.outgoing : [];
      ui.rows.forEach(function (li, i) {
        var out = outg.indexOf(i + 1) >= 0;
        li.classList.toggle('cur', (show && i === p.index - 1) || out);
        li.classList.toggle('xf', out && !(show && i === p.index - 1));
        li.classList.toggle('next', mine && i === p.next - 1);
      });
    };
    PLUI.push(ui);
    ui.update();
    return root;
  }

  function renderPlayers() {
    PLUI = [];
    if (!S.cfg) return;
    var full = $('plfull'), side = $('side');
    full.textContent = ''; side.textContent = '';
    if (S.only) return;
    if (S.view === 'pl') full.appendChild(playerView(false));
    else if (S.dock) side.appendChild(playerView(true));
  }
  function updatePlayers() { PLUI.forEach(function (u) { u.update(); }); }
  function applyView() {
    if (S.only) S.view = 'banks';
    if (S.plPage) S.view = 'pl';
    var pl = S.view === 'pl';
    $('grid').hidden = pl;
    $('plfull').hidden = !pl;
    var dock = S.dock && !pl && !S.only && !S.plPage;
    $('side').hidden = !dock;
    document.body.classList.toggle('docked', dock);
    updateSel();
    renderPlayers();
  }

  // ---------- Anzeige der genutzten Ausgaenge (Kopfleiste) ----------
  function updateOuts() {
    var box = $('outs');
    var list = (S.rt && S.rt.outputs) || [];
    var key = JSON.stringify([list, window.I18N.lang, pi && pi.outLabel()]);
    if (box._key === key) return;
    box._key = key;
    box.textContent = '';
    list.forEach(function (o) {
      var name = pi ? pi.outLabel() : o.label || t('outWin');
      var parts = [];
      if (o.buttons) parts.push(o.buttons + ' ' + t('outsButtons'));
      if (o.music) parts.push(t('outsMusic'));
      var chip = h('span', { class: 'outchip' + (o.isDefault ? '' : ' diff'), title: (o.isDefault ? '' : t('outsDifferent') + ': ') + name + ' – ' + parts.join(', ') }, [
        h('span', { class: 'oi', html: SPK_SVG }), h('span', { class: 'on', text: name }), h('span', { class: 'oc', text: parts.join(' · ') })
      ]);
      box.appendChild(chip);
    });
  }

  // ---------- Tastenkuerzel ----------
  function combo(e) {
    var k = e.key;
    if (['Control', 'Shift', 'Alt', 'Meta'].indexOf(k) >= 0) return '';
    if (k === ' ') k = 'Space';
    if (k.length === 1) k = k.toUpperCase();
    var parts = [];
    if (e.ctrlKey) parts.push('Ctrl');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');
    if (e.metaKey) parts.push('Meta');
    parts.push(k);
    return parts.join('+');
  }
  function rebuildHot() {
    S.hot = {};
    Object.keys(S.cfg.buttons).forEach(function (id) { var hk = S.cfg.buttons[id].hotkey; if (hk) S.hot[hk] = id; });
  }
  document.addEventListener('keydown', function (e) {
    if (!S.cfg || e.repeat) return;
    var tg = e.target;
    if (tg && (tg.tagName === 'INPUT' || tg.tagName === 'SELECT' || tg.tagName === 'TEXTAREA')) return;
    if ($('layer').firstChild) return;
    var c = combo(e);
    if (!c) return;
    if (S.cfg.settings.panicKey && c === S.cfg.settings.panicKey) { e.preventDefault(); return cmd('PANIC'); }
    var id = S.hot[c];
    if (id) { e.preventDefault(); playPad(id); }
  });

  // ---------- Dialoge ----------
  // Beim Schliessen eines Dialogs (egal wie: Knopf, Esc, Klick daneben) einmal aufraeumen, z. B. das Vorhoeren beenden
  var layerCleanup = null;
  function closeLayer() {
    var f = layerCleanup;
    layerCleanup = null;
    if (f) { try { f(); } catch (e) { /* ok */ } }
    $('layer').textContent = '';
  }
  function field(label, input, hint) {
    return h('div', { class: 'field' }, [h('label', { text: label }), input, hint ? h('div', { class: 'hint', text: hint }) : null]);
  }
  // Dezimalfeld: Komma und Punkt, Begrenzung beim Verlassen, Pfeiltasten, rot bei ungueltiger Eingabe
  function fmtBytes(n) {
    if (n >= 1073741824) return fmtN(Math.round(n / 107374182.4) / 10) + ' GB';
    if (n >= 1048576) return fmtN(Math.round(n / 104857.6) / 10) + ' MB';
    return Math.max(0, Math.round(n / 1024)) + ' KB';
  }
  function fmtN(n) {
    var s = String(Math.round(n * 1000) / 1000);
    return window.I18N.lang === 'de' ? s.replace('.', ',') : s;
  }
  function dec(v, o) {
    o = o || {};
    var min = o.min == null ? 0 : o.min, max = o.max == null ? 86400 : o.max, step = o.step || 0.1;
    var el = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'dec', value: fmtN(v) });
    el._parse = function () {
      var s = el.value.trim().replace(',', '.');
      if (!/^-?(\d+\.?\d*|\.\d+)$/.test(s)) return NaN;
      return parseFloat(s);
    };
    el._fix = function () {
      var n = el._parse();
      if (isNaN(n)) { el.classList.add('bad'); return; }
      el.classList.remove('bad');
      n = Math.min(max, Math.max(min, n));
      if (o.int) n = Math.round(n);
      el.value = fmtN(n);
    };
    el.addEventListener('input', function () { el.classList.toggle('bad', isNaN(el._parse())); });
    el.addEventListener('change', el._fix);
    el.addEventListener('blur', el._fix);
    el.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      var n = el._parse();
      if (isNaN(n)) n = min;
      n += (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
      n = Math.min(max, Math.max(min, Math.round(n * 1000) / 1000));
      el.value = fmtN(n);
      el.classList.remove('bad');
      el.dispatchEvent(new Event('input'));
    });
    return el;
  }
  function pv(el, def) {
    var n = el._parse();
    return isNaN(n) ? (def || 0) : n;
  }
  function anyBad(list) { return list.some(function (e) { return isNaN(e._parse()); }); }

  // Ausgabegeraete: zwei Felder. 1. Geraet bzw. ASIO-Treiber, 2. Kanaele (nur bei ASIO: Stereopaare oder Mono)
  function outPicker(value, firstLabel, extra) {
    var devs = (S.rt && S.rt.devices) || [];
    var asio = (S.rt && S.rt.asioDevices) || [];
    var drivers = [];
    asio.forEach(function (d) { if (drivers.indexOf(d.driver) < 0) drivers.push(d.driver); });
    var dev = h('select', { 'aria-label': t('chDevice') });
    dev.appendChild(h('option', { value: '', text: firstLabel }));
    if (extra) dev.appendChild(h('option', { value: extra.value, text: extra.text }));
    devs.forEach(function (d) { dev.appendChild(h('option', { value: d, text: d })); });
    drivers.forEach(function (d) { dev.appendChild(h('option', { value: 'asio:' + d, text: 'ASIO: ' + d })); });
    var ch = h('select', { 'aria-label': t('chChannels'), hidden: true });
    var wrap = h('div', { class: 'outpick' }, [dev, ch]);
    var cur = value || '';
    function chText(d) { return (d.mono ? t('chSingle') : t('chPair')) + ' ' + d.label.slice(('ASIO: ' + d.driver + ' ').length); }
    function fillCh(driver, sel) {
      ch.textContent = '';
      var list = asio.filter(function (d) { return d.driver === driver; });
      list.filter(function (d) { return !d.mono; }).concat(list.filter(function (d) { return d.mono; })).forEach(function (d) { ch.appendChild(h('option', { value: d.label, text: chText(d) })); });
      ch.value = sel || (ch.firstChild ? ch.firstChild.value : '');
      ch.hidden = false;
    }
    function show(v) {
      cur = v || '';
      var d = asio.filter(function (x) { return x.label === cur; })[0];
      if (d) { dev.value = 'asio:' + d.driver; fillCh(d.driver, cur); return; }
      ch.hidden = true;
      if (cur && cur !== (extra && extra.value) && devs.indexOf(cur) < 0) {
        dev.appendChild(h('option', { value: cur, text: cur + t('outMissingTag') }));
      }
      dev.value = cur;
    }
    dev.addEventListener('change', function (e) {
      e.stopPropagation();
      if (dev.value.indexOf('asio:') === 0) fillCh(dev.value.slice(5), '');
      else ch.hidden = true;
      cur = dev.value.indexOf('asio:') === 0 ? ch.value : dev.value;
      wrap.dispatchEvent(new Event('change', { bubbles: true }));
    });
    ch.addEventListener('change', function (e) { e.stopPropagation(); cur = ch.value; wrap.dispatchEvent(new Event('change', { bubbles: true })); });
    Object.defineProperty(wrap, 'value', { get: function () { return cur; }, set: function (v) { show(v); } });
    show(cur);
    return wrap;
  }
  function duckSelect(value, inheritLabel) {
    var sel = h('select', {}, [h('option', { value: '', text: inheritLabel }), h('option', { value: 'on', text: t('duckOn') }), h('option', { value: 'off', text: t('duckOff') })]);
    sel.value = value || '';
    return sel;
  }

  function openEditor(id) {
    var b = S.cfg.buttons[id];
    if (!b) return;
    var color = b.color;
    var fileVal = b.file;
    var mediaFileVal = '';
    var name = h('input', { type: 'text', value: b.name, maxlength: '80' });
    var gain = dec(b.gainDb, { min: -60, max: 12, step: 0.5 });
    var fin = dec(b.fadeIn, { min: 0, max: 30, step: 0.1 });
    var fout = dec(b.fadeOut, { min: 0, max: 30, step: 0.1 });
    var loop = h('input', { type: 'checkbox' }); loop.checked = b.loop;
    var rt = h('select', {}, ['restart', 'toggle', 'ignore'].map(function (v) { return h('option', { value: v, text: t('rt_' + v) }); }));
    rt.value = b.retrigger;
    // Gruppe: Auswahl der vorhandenen Gruppen oder neu anlegen (wird mit der Taste gespeichert)
    var groupNames = (S.cfg.groups || []).map(function (g) { return g.name; });
    if (b.group && groupNames.indexOf(b.group) < 0) groupNames.push(b.group);
    var groupVal = b.group;
    var groupSel = h('select', {});
    var newRow = h('div', { class: 'row', hidden: true });
    var newName = h('input', { type: 'text', maxlength: '40', 'aria-label': t('groupNewName') });
    function fillGroups() {
      groupSel.textContent = '';
      groupSel.appendChild(h('option', { value: '', text: t('groupNone') }));
      groupNames.forEach(function (n) { groupSel.appendChild(h('option', { value: 'g:' + n, text: n })); });
      groupSel.appendChild(h('option', { value: '+', text: t('groupNew') }));
      groupSel.value = groupVal ? 'g:' + groupVal : '';
    }
    function createGroup() {
      var nm = newName.value.trim();
      if (!nm) return;
      var ex = groupNames.filter(function (n) { return n.toLowerCase() === nm.toLowerCase(); })[0];
      if (!ex) { groupNames.push(nm); ex = nm; }
      groupVal = ex; newName.value = ''; newRow.hidden = true; fillGroups();
    }
    groupSel.addEventListener('change', function () {
      if (groupSel.value === '+') { newRow.hidden = false; newName.focus(); groupSel.value = groupVal ? 'g:' + groupVal : ''; }
      else { groupVal = groupSel.value ? groupSel.value.slice(2) : ''; newRow.hidden = true; }
    });
    newName.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); createGroup(); } });
    newRow.appendChild(newName);
    newRow.appendChild(h('button', { type: 'button', class: 'btn small', text: t('groupCreate'), onclick: createGroup }));
    fillGroups();
    var outSel = outPicker(b.output, t('outInherit'));
    var duckSel = duckSelect(b.duck, t('duckInherit'));
    var normInfo = h('div', { class: 'hint normline' });
    var measBtn = h('button', { type: 'button', class: 'btn small', text: t('normMeasure'), onclick: function () { op({ op: 'measureLoud', id: id }); } });
    var normBtn = h('button', { type: 'button', class: 'btn small', text: t('normApply') });
    var normBar = h('div', { class: 'minibar normbar', hidden: true }, [h('div')]);
    var stopOth = h('select', {}, ['off', 'group', 'bank', 'all'].map(function (v) { return h('option', { value: v, text: t('so_' + v) }); }));
    stopOth.value = b.stopOthers;

    // ---- Wiedergabebereich: Wellenform, Start/Ende, Loop-Bereich, Loop-Vorschlag ----
    var info0 = S.rt && S.rt.loaded[id];
    var fileDur = info0 && info0.ok ? info0.dur : 0;
    var peaks = null;
    var inI = dec(b.inPoint, { step: 0.01 }), outI = dec(b.outPoint, { step: 0.01 }), lsI = dec(b.loopStart, { step: 0.01 }), leI = dec(b.loopEnd, { step: 0.01 });
    var region = h('input', { type: 'checkbox' }); region.checked = b.loopRegion;
    var canvas = h('canvas', { class: 'wave', height: '84' });
    var cands = h('div', { class: 'cands' });
    var suggestBtn = h('button', { type: 'button', class: 'btn small', text: t('suggest') });
    // Beide Beschriftungen liegen uebereinander: der Knopf ist immer so breit wie die laengere, nichts springt
    var audA = h('span', { text: '▶ ' + t('audition') }), audB = h('span', { text: '■ ' + t('auditionStop') });
    var audBtn = h('button', { type: 'button', class: 'btn small act swap' }, [audA, audB]);
    function audLabel(on) { audA.style.visibility = on ? 'hidden' : ''; audB.style.visibility = on ? '' : 'hidden'; }
    audLabel(false);
    var whole = h('input', { type: 'checkbox' });
    var timeLbl = h('span', { class: 'ptime', text: '' });
    var auditioning = false;
    var auditGuard = 0;
    var timeW = 0;
    var ph = 0; // Playhead (Sekunden in der Datei)
    var seenAnalysis = false;
    var candRange = null, candPage = 0, candKey = '';
    function nv(i) { return Math.max(0, pv(i, 0)); }
    function setv(i, n) { i.value = fmtN(n); i.classList.remove('bad'); }
    function effOut() { return nv(outI) > 0 ? nv(outI) : fileDur; }
    // Suchbereich der Loop-Vorschlaege = Start und Ende, wie sie gerade im Editor stehen
    function rangeNow() { var o = nv(outI); return { from: nv(inI), to: fileDur && o >= fileDur - 0.005 ? 0 : o }; }
    function dropCands() {
      if (!candRange) return;
      var r = rangeNow();
      if (r.from === candRange.from && r.to === candRange.to) return;
      candRange = null; seenAnalysis = false; candKey = '';
      cands.textContent = '';
      cands.appendChild(h('div', { class: 'hint', text: t('candStale') }));
    }
    function drawWave() {
      dropCands();
      var w = canvas.clientWidth || 540, hgt = 84, dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(hgt * dpr);
      var c = canvas.getContext('2d');
      c.scale(dpr, dpr);
      var cs = getComputedStyle(document.documentElement);
      var col = function (n) { return cs.getPropertyValue(n).trim(); };
      c.fillStyle = col('--wvt-bg'); c.fillRect(0, 0, w, hgt);
      if (!peaks || !fileDur) { c.fillStyle = col('--wvt-muted'); c.font = '12px sans-serif'; c.fillText(t('waveNone'), 10, 46); return; }
      var X = function (sec) { return (sec / fileDur) * w; };
      var o = effOut();
      if (region.checked && nv(leI) > nv(lsI)) { c.fillStyle = 'rgba(231,143,10,.22)'; c.fillRect(X(nv(lsI)), 0, X(nv(leI)) - X(nv(lsI)), hgt); }
      var n = peaks.length / 2, mid = hgt / 2;
      for (var i = 0; i < n; i++) {
        var x = (i / n) * w, sec = (i / n) * fileDur;
        c.fillStyle = (sec < nv(inI) || sec > o) ? col('--wvt-border') : col('--wvt-primary');
        var y1 = mid - peaks[i * 2 + 1] * mid * 0.95, y2 = mid - peaks[i * 2] * mid * 0.95;
        c.fillRect(x, y1, Math.max(1, w / n), Math.max(1, y2 - y1));
      }
      var mark = function (sec, color, label, dx) {
        var x = X(sec);
        c.fillStyle = color; c.fillRect(x - 1, 0, 2, hgt);
        c.font = '700 10px sans-serif'; c.fillText(label, Math.min(w - 12, Math.max(2, x + dx)), 10);
      };
      mark(nv(inI), '#2e9e5b', 'S', 3);
      mark(o, '#c62828', 'E', -10);
      if (region.checked) { mark(nv(lsI), '#e78f0a', 'L', 3); mark(nv(leI), '#e78f0a', 'L', -10); }
      var px = X(Math.min(ph, fileDur));
      c.fillStyle = col('--wvt-text'); c.fillRect(px - 1, 0, 2, hgt);
      c.beginPath(); c.moveTo(px - 5, 0); c.lineTo(px + 5, 0); c.lineTo(px, 7); c.closePath(); c.fill();
    }
    function tfmt(sec) {
      sec = Math.max(0, sec);
      var m = Math.floor(sec / 60), r = sec - m * 60;
      var rs = (Math.round(r * 10) / 10).toFixed(1);
      if (r < 9.95) rs = '0' + rs;
      if (rs.charAt(0) === '6') { m += 1; rs = '00.0'; }
      return m + ':' + (window.I18N.lang === 'de' ? rs.replace('.', ',') : rs);
    }
    function updTime() {
      // Breite einmal mit dem laengsten Text messen, damit beim Abspielen nichts wandert
      if (fileDur && timeW !== fileDur && timeLbl.isConnected) {
        timeLbl.style.minWidth = '0'; timeLbl.textContent = tfmt(fileDur) + ' / ' + tfmt(fileDur);
        timeLbl.style.minWidth = Math.ceil(timeLbl.getBoundingClientRect().width) + 'px'; timeW = fileDur;
      }
      timeLbl.textContent = fileDur ? tfmt(ph) + ' / ' + tfmt(fileDur) : '';
    }
    var dragKey = null;
    function markers() {
      var m = [{ k: 'in', i: inI, v: nv(inI) }, { k: 'out', i: outI, v: effOut() }];
      if (region.checked) m.push({ k: 'ls', i: lsI, v: nv(lsI) }, { k: 'le', i: leI, v: nv(leI) });
      return m;
    }
    canvas.addEventListener('pointerdown', function (e) {
      if (!fileDur) return;
      var r = canvas.getBoundingClientRect(), x = e.clientX - r.left, best = null, bd = 14;
      markers().forEach(function (m) { var d = Math.abs((m.v / fileDur) * r.width - x); if (d < bd) { bd = d; best = m; } });
      canvas.setPointerCapture(e.pointerId);
      if (!best) { dragKey = { k: 'ph' }; movePh(e); return; }
      dragKey = best;
    });
    function movePh(e) {
      var r = canvas.getBoundingClientRect();
      ph = Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * fileDur * 100) / 100;
      updTime(); drawWave();
    }
    canvas.addEventListener('pointermove', function (e) {
      if (!dragKey) return;
      if (dragKey.k === 'ph') return movePh(e);
      var r = canvas.getBoundingClientRect();
      var v = Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * fileDur * 100) / 100;
      setv(dragKey.i, (dragKey.k === 'out' && v >= fileDur - 0.005) ? 0 : v);
      drawWave();
    });
    canvas.addEventListener('pointerup', function () {
      var wasPh = dragKey && dragKey.k === 'ph';
      dragKey = null;
      if (wasPh && auditioning) startAudition(); // Springen waehrend des Vorhoerens
    });
    [inI, outI, lsI, leI, region].forEach(function (el) { el.addEventListener('input', drawWave); el.addEventListener('change', drawWave); });

    function renderCands(a) {
      var key = JSON.stringify([a, candPage]);
      if (key === candKey) return;
      candKey = key;
      cands.textContent = '';
      if (!a) return;
      if (a.status === 'running') { cands.appendChild(h('div', { class: 'hint', text: t('analyzing') })); return; }
      if (a.info && a.info.reason === 'short') { cands.appendChild(h('div', { class: 'hint', text: t('candShort') })); return; }
      if (a.status === 'error' || !a.cands.length) { cands.appendChild(h('div', { class: 'hint', text: t('noLoop') })); return; }
      cands.appendChild(h('div', { class: 'hint', text: t('candTitle') }));
      var row = h('div', { class: 'row' });
      var N = 5, pages = Math.ceil(a.cands.length / N), pg = candPage % pages;
      a.cands.slice(pg * N, pg * N + N).forEach(function (c) {
        row.appendChild(h('button', { type: 'button', class: 'btn small', title: t('similarity') + ' ' + Math.round(c.score * 100) + ' %', text: c.start.toFixed(2) + ' – ' + c.end.toFixed(2) + ' s  (' + Math.round(c.score * 100) + ' %)', onclick: function () {
          setv(lsI, c.start); setv(leI, c.end); region.checked = true;
          drawWave();
        } }));
      });
      cands.appendChild(row);
      if (pages > 1) {
        cands.appendChild(h('div', { class: 'row candmore' }, [
          h('button', { type: 'button', class: 'btn small', text: t('candMore'), onclick: function () { candPage = (pg + 1) % pages; renderCands(a); } }),
          h('span', { class: 'hint', text: (pg * N + 1 === a.cands.length ? '{b} / {n}' : t('candCount')).replace('{a}', String(pg * N + 1)).replace('{b}', String(Math.min(a.cands.length, pg * N + N))).replace('{n}', String(a.cands.length)) })
        ]));
      }
    }
    suggestBtn.addEventListener('click', function () {
      if (anyBad([inI, outI])) return toast(t('invalidNum'), true);
      var r = rangeNow();
      candRange = r; candPage = 0; candKey = ''; seenAnalysis = false;
      renderCands({ status: 'running' });
      op({ op: 'analyzeLoop', id: id, from: r.from, to: r.to }).then(function (res) {
        if (candRange !== r) return;
        if (res && res.ok === false) { renderCands({ status: 'error', cands: [] }); return; }
        seenAnalysis = true;
        if (S.hook) S.hook();
      });
    });
    function auditParams() {
      var lo = whole.checked ? 0 : nv(inI), hi = whole.checked ? 0 : effOut();
      var from = ph;
      if (from < lo || (hi && from >= hi - 0.02)) from = lo;
      var p = { from: from, hi: hi };
      if (region.checked && nv(leI) > nv(lsI)) { p.loopStart = nv(lsI); p.loopEnd = nv(leI); }
      return p;
    }
    function startAudition() {
      auditioning = true; auditGuard = Date.now() + 1000;
      audLabel(true);
      audOp({ op: 'audition', id: id, params: auditParams() }).then(function (r) {
        if (r && r.ok === false) { auditioning = false; audLabel(false); }
      });
    }
    function stopAudition() {
      auditioning = false; audLabel(false);
      audOp({ op: 'auditionStop' });
    }
    function toggleAudition() { if (auditioning) stopAudition(); else startAudition(); }
    audBtn.addEventListener('click', toggleAudition);
    var onKey = function (e) {
      if (e.key !== ' ' || e.repeat) return;
      var tg = e.target;
      if (tg && (tg.tagName === 'INPUT' || tg.tagName === 'SELECT' || tg.tagName === 'TEXTAREA' || tg.tagName === 'BUTTON')) return;
      e.preventDefault(); toggleAudition();
    };
    document.addEventListener('keydown', onKey);
    function showNorm() {
      var m = S.rt && S.rt.loudness && S.rt.loudness[id];
      var busy = S.rt && S.rt.measuring && (S.rt.measuring.ids || []).indexOf(id) >= 0;
      normBar.hidden = !busy;
      normBtn.disabled = !m || busy;
      measBtn.disabled = busy;
      if (busy) { normInfo.textContent = t('normMeasuring'); return; }
      if (!m) { normInfo.textContent = t('normNone'); return; }
      var s = t('normLufs') + ': ' + fmtN(m.lufs) + ' LUFS';
      if (m.propose != null) s += ' · ' + t('normPropose') + ': ' + (m.propose > 0 ? '+' : '') + fmtN(m.propose) + ' dB' + (m.limited ? ' (' + t('normLimited') + ')' : '');
      if (m.short) s += ' · ' + t('normShort');
      normInfo.textContent = s;
    }
    normBtn.addEventListener('click', function () {
      var m = S.rt && S.rt.loudness && S.rt.loudness[id];
      if (m && m.propose != null) gain.value = fmtN(m.propose);
      gain.dispatchEvent(new Event('input', { bubbles: true }));
    });
    S.hook = function () {
      showNorm();
      var a = S.rt && S.rt.analysis && S.rt.analysis[id];
      if (seenAnalysis && a && candRange && a.from === candRange.from && a.to === candRange.to) renderCands(a);
      var i2 = S.rt && S.rt.loaded[id];
      if (i2 && i2.ok && i2.dur !== fileDur) { fileDur = i2.dur; loadPeaks(); }
      var au = pi ? pi.aud(S.rt && S.rt.audition) : S.rt && S.rt.audition;
      if (auditioning) {
        if (au && au.id === id && au.playing) { auditGuard = 0; if (!dragKey) { ph = au.pos; updTime(); drawWave(); } }
        else if (Date.now() > auditGuard) { auditioning = false; audLabel(false); if (au && au.id === id && !dragKey) { ph = Math.min(au.pos, fileDur); updTime(); drawWave(); } }
      }
    };
    function loadPeaks() {
      fetch('/api/peaks?id=' + encodeURIComponent(id)).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
        if (d && d.peaks) { peaks = d.peaks; fileDur = d.dur || fileDur; }
        updTime(); drawWave();
      }).catch(function () {});
    }
    var hk = h('input', { type: 'text', value: b.hotkey, readonly: true, placeholder: t('hotkeyHint') });
    hk.addEventListener('keydown', function (e) {
      e.preventDefault();
      if (e.key === 'Tab') return;
      var c = combo(e);
      if (c) hk.value = c === 'Escape' || c === 'Backspace' ? '' : c;
    });
    var fileInfo = h('div', { class: 'pathline', text: fileVal });
    var sw = h('div', { class: 'swatches' }, COLORS.map(function (c) {
      var bt = h('button', { type: 'button', class: 'sw c-' + c, 'aria-pressed': String(c === color), title: c });
      bt.addEventListener('click', function () { color = c; sw.querySelectorAll('.sw').forEach(function (x) { x.setAttribute('aria-pressed', String(x === bt)); }); });
      return bt;
    }));
    var fileRow = null;
    if (bridge) {
      fileRow = h('div', { class: 'field' }, [h('label', { text: t('file') }), fileInfo,
        h('div', {}, [h('button', { type: 'button', class: 'btn small', text: t('pick'), onclick: function () {
          bridge.pickFiles(false).then(function (p) { if (p && p[0]) { fileVal = p[0]; fileInfo.textContent = fileVal; } });
        } })])]);
    } else if (canWebEdit()) {
      fileRow = h('div', { class: 'field' }, [h('label', { text: t('file') }), fileInfo,
        h('div', {}, [h('button', { type: 'button', class: 'btn small', text: t('upReplace'), onclick: function () {
          pickBrowserFiles(false).then(function (fl) {
            if (fl.length) uploadFiles(fl.slice(0, 1), 'Jingles').then(function (rels) { if (rels[0]) { mediaFileVal = rels[0]; fileInfo.textContent = rels[0]; } });
          });
        } })])]);
    } else {
      fileRow = h('div', { class: 'field' }, [h('label', { text: t('file') }), fileInfo]);
    }
    var line = 'PLAY ' + id;
    var copy = h('div', { class: 'copyline' }, [h('code', { text: line }), h('button', { type: 'button', class: 'btn small', text: t('copyCmd'), onclick: function () {
      var done = function () { toast(t('copied')); };
      if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(line).then(done, done);
      else { var ta = h('textarea', {}); ta.value = line; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (e) {} ta.remove(); done(); }
    } })]);

    function values() {
      return JSON.stringify([name.value, fileVal, mediaFileVal, color, gain.value, fin.value, fout.value, loop.checked, rt.value, hk.value, inI.value, outI.value, lsI.value, leI.value, region.checked, stopOth.value, groupVal, outSel.value, duckSel.value]);
    }
    function closeDlg() {
      closeLayer();
    }
    // Vorhoeren wird immer beendet, sobald das Fenster zugeht (auch mit Esc oder Klick daneben)
    var cleanupDone = false;
    var editCleanup = function () {
      if (cleanupDone) return;
      cleanupDone = true;
      S.hook = null;
      document.removeEventListener('keydown', onKey);
      audOp({ op: 'auditionStop' });
    };
    var start = values();
    function close() {
      if (values() !== start && !window.confirm(t('unsaved'))) return;
      closeDlg();
    }
    // Speichern steht auch oben rechts, damit man nicht bis nach unten scrollen muss
    var doDelete = function () {
      if (window.confirm(t('delConfirm'))) op({ op: 'deleteButton', id: id }).then(closeDlg);
    };
    var TRASH_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M6 6l1 14h10l1-14"/><path d="M10 11v5M14 11v5"/></svg>';
    var doSave = function () {
          if (anyBad([gain, fin, fout, inI, outI, lsI, leI])) return toast(t('invalidNum'), true);
          var o = nv(outI); if (fileDur && o >= fileDur - 0.005) o = 0;
          if (region.checked && !(nv(lsI) >= nv(inI) - 1e-6 && nv(leI) > nv(lsI) && (o === 0 || nv(leI) <= o + 1e-6))) return toast(t('loopInvalid'), true);
          var patch = { inPoint: nv(inI), outPoint: o, loopRegion: region.checked, loopStart: nv(lsI), loopEnd: nv(leI), stopOthers: stopOth.value, name: name.value.trim() || b.name, color: color, gainDb: pv(gain), fadeIn: pv(fin), fadeOut: pv(fout), loop: loop.checked, retrigger: rt.value, group: groupVal, output: outSel.value, duck: duckSel.value, hotkey: hk.value };
          if (bridge && fileVal !== b.file) patch.file = fileVal;
          if (!bridge && mediaFileVal) patch.mediaFile = mediaFileVal;
          op({ op: 'updateButton', id: id, patch: patch }).then(function (r) { if (r && r.ok !== false) { closeDlg(); toast(t('saved')); } });
    };
    var dlg = h('div', { class: 'dialog' }, [
      h('div', { class: 'dlghead' }, [h('h2', { text: t('editTitle') }), h('span', { class: 'dlgacts' }, [h('button', { class: 'btn danger small icon', type: 'button', title: t('del'), 'aria-label': t('del'), html: TRASH_SVG, onclick: doDelete }), h('button', { class: 'btn primary small', type: 'button', text: t('save'), onclick: doSave })])]),
      field(t('name'), name),
      fileRow,
      h('div', { class: 'field' }, [h('div', { class: 'lab', text: t('id') }), copy]),
      h('div', { class: 'field' }, [h('div', { class: 'lab', text: t('color') }), sw]),
      h('div', { class: 'row' }, [field(t('gain'), gain), field(t('fadeIn'), fin), field(t('fadeOut'), fout)]),
      h('div', { class: 'row normrow' }, [normInfo, normBtn, measBtn]),
      normBar,
      h('label', { class: 'check' }, [loop, h('span', { text: t('loop') })]),
      h('div', { class: 'field' }, [h('div', { class: 'lab', text: t('rangeSec') }), canvas]),
      h('div', { class: 'row audrow' }, [audBtn, timeLbl, h('label', { class: 'check' }, [whole, h('span', { text: t('auditionWhole') })])]),
      h('div', { class: 'hint', text: t('auditionHint') }),
      h('div', { class: 'row' }, [field(t('inPoint'), inI), field(t('outPoint'), outI)]),
      h('label', { class: 'check' }, [region, h('span', { text: t('loopRegion') })]),
      h('div', { class: 'row' }, [field(t('loopStart'), lsI), field(t('loopEnd'), leI)]),
      h('div', { class: 'row' }, [suggestBtn]),
      cands,
      h('div', { class: 'row' }, [field(t('retrigger'), rt), field(t('outButton'), outSel)]),
      h('div', { class: 'row' }, [field(t('duck'), duckSel)]),
      h('div', { class: 'field' }, [h('label', { text: t('group') }), groupSel, newRow, h('div', { class: 'hint', text: t('groupHelp') })]),
      field(t('stopOthers'), stopOth),
      field(t('hotkey'), hk),
      h('div', { class: 'actions' }, [
        h('button', { class: 'btn danger left', text: t('del'), onclick: doDelete }),
        h('button', { class: 'btn', text: t('cancel'), onclick: close }),
        h('button', { class: 'btn primary', text: t('save'), onclick: doSave })
      ])
    ]);
    var back = h('div', { class: 'back' }, [dlg]);
    back.addEventListener('mousedown', function (e) { if (e.target === back) close(); });
    closeLayer(); // ein evtl. noch offener Dialog raeumt zuerst auf
    layerCleanup = editCleanup;
    $('layer').appendChild(back);
    name.focus();
    showNorm();
    ph = nv(inI);
    loadPeaks();
  }

  // ---------- Links: anklickbar, kopieren, QR-Code ----------
  function copyText(text) {
    var done = function () { toast(t('copied')); };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, done);
    else { var ta = h('textarea', {}); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (e) {} ta.remove(); done(); }
  }
  function showQr(url) {
    var svg;
    try { svg = window.WVTQR.svg(url, 320); } catch (e) { return toast(String(e.message || e), true); }
    var back = h('div', { class: 'qrback' });
    var box = h('div', { class: 'qrbox' }, [h('b', { text: t('qrTitle') })]);
    var holder = h('div', { html: svg });
    box.appendChild(holder);
    box.appendChild(h('code', { text: url }));
    box.appendChild(h('div', { class: 'actions' }, [h('button', { class: 'btn', type: 'button', text: t('close'), onclick: function () { back.remove(); } })]));
    back.appendChild(box);
    back.addEventListener('mousedown', function (e) { if (e.target === back) back.remove(); });
    document.body.appendChild(back);
  }
  function linkRow(url) {
    return h('div', { class: 'linkrow' }, [
      h('a', { href: url, target: '_blank', rel: 'noopener', title: t('openLink'), text: url }),
      h('button', { type: 'button', class: 'btn small', text: t('copy'), onclick: function () { copyText(url); } }),
      h('button', { type: 'button', class: 'btn small', text: t('qrBtn'), onclick: function () { showQr(url); } })
    ]);
  }
  function baseUrl() {
    var a = (S.info && S.info.addresses) || [];
    var port = (S.info && S.info.webPort) || S.cfg.settings.webPort;
    return a.length ? 'http://' + a[0] + ':' + port : location.origin;
  }

  // Werksreset: erst fragen (Sicherung anbieten, Endgueltigkeit nennen), dann zuruecksetzen. Sprache bleibt.
  function resetDialog() {
    var doReset = function () {
      op({ op: 'resetAll' }).then(function (r) {
        if (!r || r.ok === false) return toast(t('offline'), true);
        try { Object.keys(localStorage).forEach(function (k) { if (k.indexOf('wvt.') === 0 && k !== 'wvt.lang') localStorage.removeItem(k); }); } catch (e) { /* ok */ }
        S.dock = false; S.view = 'banks'; S.setTab = 'general';
        closeLayer(); applyTheme(); refreshAll();
        toast(t('resetDone') + (r.restart ? '. ' + t('resetRestart') : ''));
      });
    };
    var acts = [h('button', { class: 'btn', type: 'button', text: t('cancel'), onclick: closeLayer })];
    if (ext.exportConfig) {
      acts.push(h('button', { class: 'btn act', type: 'button', text: t('resetSaveFirst'), onclick: function () {
        ext.exportConfig(true).then(function (r) {
          if (!r || r.canceled) return;
          if (!r.ok) return toast(r.error || t('offline'), true);
          doReset();
        });
      } }));
    }
    acts.push(h('button', { class: 'btn alert', type: 'button', text: t('resetNow'), onclick: doReset }));
    var d = h('div', { class: 'dialog' }, [h('h2', { text: t('resetTitle') }), h('p', { text: t('resetWarn') }), h('div', { class: 'actions' }, acts)]);
    var back = h('div', { class: 'back' }, [d]);
    back.addEventListener('mousedown', function (e) { if (e.target === back) closeLayer(); });
    $('layer').textContent = ''; $('layer').appendChild(back);
  }

  function openSettings() {
    var st = S.cfg.settings;
    var bank = curBank();
    var tab = S.setTab || 'general';
    var tabsDef = [['general', 'tabGeneral'], ['output', 'tabOutput'], ['buttons', 'tabButtons'], ['music', 'tabMusic']];
    if (S.local || st.webEdit) tabsDef.push(['media', 'tabMedia']);
    if (S.local) tabsDef.push(['web', 'tabWeb']);
    if (pi) tabsDef.push(['deck', 'Stream Deck'], ['system', 'System']);
    tabsDef.push(['info', 'tabInfo']);
    if (!tabsDef.some(function (x) { return x[0] === tab; })) tab = 'general';
    function card(title, hint, kids) {
      return h('section', { class: 'card' }, [h('h3', { text: title }), hint ? h('div', { class: 'hint', text: hint }) : null].concat(kids || []));
    }
    function reopen() {
      var d = $('layer').querySelector('.drawer');
      var top = d ? d.scrollTop : 0;
      closeLayer(); openSettings();
      var d2 = $('layer').querySelector('.drawer');
      if (d2) d2.scrollTop = top;
    }
    function setting(key, label, min, max) {
      var i = dec(st[key], { min: min == null ? 0 : min, max: max == null ? 30 : max, step: 0.5 });
      i.addEventListener('change', function () { if (isNaN(i._parse())) return; var p = {}; p[key] = pv(i); op({ op: 'updateSettings', patch: p }); });
      return field(label, i);
    }
    var body = [];

    if (tab === 'general') {
      var lang = h('select', {}, [h('option', { value: 'de', text: 'Deutsch' }), h('option', { value: 'en', text: 'English' })]);
      lang.value = window.I18N.lang;
      lang.addEventListener('change', function () { window.I18N.set(lang.value); refreshAll(); closeLayer(); openSettings(); });
      var theme = h('select', {}, [h('option', { value: 'light', text: t('themeLight') }), h('option', { value: 'dark', text: t('themeDark') })]);
      theme.value = lsGet('wvt.theme', 'light');
      theme.addEventListener('change', function () { lsSet('wvt.theme', theme.value); applyTheme(); });
      var bk = [];
      if (ext.exportConfig) {
        var wa = h('input', { type: 'checkbox' }); wa.checked = true;
        bk.push(h('label', { class: 'check' }, [wa, h('span', { text: t('backupAudio') })]), h('div', { class: 'hint', text: t('backupAudioHint') }),
          h('div', { class: 'row' }, [
            h('button', { type: 'button', class: 'btn', text: t('backupSave'), onclick: function () {
              ext.exportConfig(wa.checked).then(function (r) {
                if (!r || r.canceled) return;
                if (!r.ok) return toast(r.error || t('offline'), true);
                toast(t('backupSaved') + ': ' + r.files + ' ' + t('backupFiles') + (r.missing ? ', ' + r.missing + ' ' + t('backupMissing') : ''), !!r.missing);
              });
            } }),
            h('button', { type: 'button', class: 'btn', text: t('backupLoad'), onclick: function () {
              ext.importConfig().then(function (r) {
                if (!r || r.canceled) return;
                if (!r.ok) return toast(r.error || t('offline'), true);
                S.setTab = 'general'; closeLayer(); toast(t('backupLoaded'));
                if (r.missing > 0) setTimeout(function () { relinkDialog(r.missing); }, 300);
              });
            } })
          ]));
      } else bk.push(h('div', { class: 'hint', text: t('backupLocal') }));
      body.push(card(t('deviceSec'), '', [h('div', { class: 'cols2' }, [field(t('language'), lang), field(t('theme'), theme)])]),
        pi ? pi.powerCard(card) : null,
        card(t('backupSec'), t('backupHint'), bk));
      if (S.local) body.push(card(t('resetSec'), t('resetHint'), [h('button', { type: 'button', class: 'btn danger', text: t('resetBtn'), onclick: resetDialog })]));
    }

    if (pi && tab === 'system') body = pi.systemTab(card, field);
    if (pi && tab === 'deck') body = pi.deckTab(card, field);
    if (pi && tab === 'output') body = pi.outputTab(card, field);
    else if (tab === 'output') {
      var defOut = outPicker(st.defaultOutput, t('outWin'));
      defOut.addEventListener('change', function () { op({ op: 'updateSettings', patch: { defaultOutput: defOut.value } }); });
      var prevOut = outPicker(st.previewOutput, t('outNone'), { value: '@main', text: t('outPatch') });
      prevOut.addEventListener('change', function () { op({ op: 'updateSettings', patch: { previewOutput: prevOut.value } }); });
      var oc = [field(t('defaultOutput'), defOut), field(t('previewOutput'), prevOut)];
      if (S.rt && S.rt.devices && !S.rt.devicesLabeled) oc.push(h('div', { class: 'note', text: t('outNoNames') }));
      body.push(card(t('outputsSec'), t('outHint'), oc));
      if (S.local) {
        var ar = h('select', {}, [44100, 48000, 88200, 96000].map(function (r) { return h('option', { value: String(r), text: r + ' Hz' }); }));
        ar.value = String(st.asioRate || 48000);
        var arNote = h('div', { class: 'note info', text: t('restartNote'), hidden: true });
        ar.addEventListener('change', function () { op({ op: 'updateSettings', patch: { asioRate: Number(ar.value) } }); arNote.hidden = false; });
        var ak = [field(t('asioRate'), ar), arNote];
        if (S.rt && !S.rt.asioReady) ak.push(h('div', { class: 'note', text: t('asioCoreOff') }));
        else if (S.rt && S.rt.asioReady && !(S.rt.asioDevices || []).length) ak.push(h('div', { class: 'hint', text: t('asioNone') }));
        ak.push(h('img', { src: '/assets/asio-compatible-logo.png', alt: 'ASIO Compatible', style: 'width:60px;height:auto;display:block;margin-top:8px' }));
        ak.push(h('div', { class: 'hint', text: window.WVT_LEGAL.asioTrademark }));
        body.push(card('ASIO®', '', ak));
      }
    }

    if (tab === 'buttons') {
      var cntText = function (n) { return ' · ' + n + ' ' + (n === 1 ? t('btnOne') : t('groupTasten')); };
      var pk = h('input', { type: 'text', value: st.panicKey, readonly: true, placeholder: t('hotkeyHint') });
      pk.addEventListener('keydown', function (e) {
        e.preventDefault();
        if (e.key === 'Tab') return;
        var c = combo(e);
        if (!c) return;
        pk.value = c === 'Escape' || c === 'Backspace' ? '' : c;
        op({ op: 'updateSettings', patch: { panicKey: pk.value } });
      });
      body.push(card(t('playSec'), t('ctxHint'), [h('div', { class: 'cols3' }, [setting('panicFade', t('panicFade')), setting('newButtonFadeOut', t('newFade')), field(t('panicKey'), pk)])]));
      if (S.local || st.webEdit) {
        var lk = [];
        S.cfg.banks.forEach(function (b) {
          var n = b.cells.filter(Boolean).length;
          var bn = h('input', { type: 'text', value: b.name, maxlength: '40' });
          var bc = dec(b.cols, { min: 1, max: 12, step: 1, int: true }); var br = dec(b.rows, { min: 1, max: 12, step: 1, int: true });
          bn.addEventListener('change', function () { op({ op: 'updateBank', id: b.id, patch: { name: bn.value } }); });
          var sz = function () { op({ op: 'updateBank', id: b.id, patch: { cols: pv(bc, b.cols), rows: pv(br, b.rows) } }).then(function (r) { if (r && r.ok === false) { bc.value = fmtN(b.cols); br.value = fmtN(b.rows); } }); };
          bc.addEventListener('change', sz); br.addEventListener('change', sz);
          lk.push(h('div', { class: 'setrow bank' }, [field(t('bkName') + cntText(n), bn), field(t('cols'), bc), field(t('rows'), br),
            S.cfg.banks.length > 1 ? h('button', { type: 'button', class: 'btn small danger', text: t('delGroup'), onclick: function () { delBank(b, reopen); } }) : null]));
        });
        lk.push(h('button', { type: 'button', class: 'btn small', text: t('addBank'), onclick: function () { op({ op: 'addBank' }).then(reopen); } }));
        body.push(card(t('banksListSec'), '', lk));
      }
      var gk = [];
      (S.cfg.groups || []).forEach(function (g) {
        var cnt = Object.keys(S.cfg.buttons).filter(function (k) { return S.cfg.buttons[k].group === g.name; }).length;
        var gn = h('input', { type: 'text', value: g.name, maxlength: '40' });
        gn.addEventListener('change', function () {
          var nm = gn.value.trim();
          if (!nm || nm === g.name) { gn.value = g.name; return; }
          op({ op: 'renameGroup', name: g.name, to: nm }).then(function (r) { if (r && r.ok === false) gn.value = g.name; else reopen(); });
        });
        var go = outPicker(g.output, t('defaultOutput'));
        go.addEventListener('change', function () { op({ op: 'updateGroup', name: g.name, patch: { output: go.value } }); });
        var gdk = duckSelect(g.duck, t('duckGroupInherit'));
        gdk.addEventListener('change', function () { op({ op: 'updateGroup', name: g.name, patch: { duck: gdk.value } }); });
        var gd = h('button', { type: 'button', class: 'btn small danger', text: t('delGroup'), onclick: function () {
          if (window.confirm(t('groupDelConfirm'))) op({ op: 'deleteGroup', name: g.name }).then(reopen);
        } });
        gk.push(h('div', { class: 'setrow' + (pi ? ' two' : '') }, [field(t('bkName') + cntText(cnt), gn), pi ? null : field(t('outButton'), go), field(t('duck'), gdk), gd]));
      });
      var ng = h('input', { type: 'text', maxlength: '40', 'aria-label': t('groupNewName') });
      var addG = function () { var nm = ng.value.trim(); if (nm) op({ op: 'addGroup', name: nm }).then(reopen); };
      ng.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addG(); } });
      gk.push(h('div', { class: 'row' }, [ng, h('button', { type: 'button', class: 'btn small', text: t('groupNew'), onclick: addG })]));
      body.push(card(t('groupsSec'), t('groupsHint'), gk));
    }

    if (tab === 'music') {
      var pc = h('div', { class: 'cols2' });
      var pOut = outPicker(S.cfg.player.output, t('defaultOutput'));
      pOut.addEventListener('change', function () { op({ op: 'setPlayer', patch: { output: pOut.value } }); });
      if (S.local && !pi) pc.appendChild(field(t('plOutput'), pOut));
      var xf = dec(S.cfg.player.crossfade, { min: 0, max: 12, step: 0.5 });
      xf.addEventListener('change', function () { if (!isNaN(xf._parse())) op({ op: 'setPlayer', patch: { crossfade: pv(xf) } }); });
      pc.appendChild(field(t('plCrossfade'), xf));
      var dock = h('input', { type: 'checkbox' }); dock.checked = S.dock;
      dock.addEventListener('change', function () { S.dock = dock.checked; lsSet('wvt.dock', S.dock ? '1' : '0'); applyView(); });
      body.push(card(t('playerSec'), '', [pc]));
      var de = h('input', { type: 'checkbox' }); de.checked = !!st.duckEnabled;
      de.addEventListener('change', function () { op({ op: 'updateSettings', patch: { duckEnabled: de.checked } }); });
      body.push(card(t('duckSec'), t('duckHint'), [
        h('label', { class: 'check' }, [de, h('span', { text: t('duckGlobal') })]),
        h('div', { class: 'cols3' }, [setting('duckDb', t('duckDb'), -60, 0), setting('duckAttack', t('duckAttack'), 0, 10), setting('duckRelease', t('duckRelease'), 0, 20)])
      ]));
      body.push(card(t('plViewSec'), '', [h('label', { class: 'check' }, [dock, h('span', { text: t('plDock') })])]));
    }

    if (tab === 'web' && S.local) {
      var tcp = dec(st.tcpPort, { min: 1, max: 65535, step: 1, int: true }); var udp = dec(st.udpPort, { min: 1, max: 65535, step: 1, int: true }); var oscp = dec(st.oscPort, { min: 1, max: 65535, step: 1, int: true }); var web = dec(st.webPort, { min: 1, max: 65535, step: 1, int: true });
      var remote = h('input', { type: 'checkbox' }); remote.checked = st.webRemote;
      var wedit = h('input', { type: 'checkbox' }); wedit.checked = st.webEdit;
      var note = h('div', { class: 'note info', text: t('restartNote'), hidden: true });
      var save = function (p) { op({ op: 'updateSettings', patch: p }).then(function (r) { if (r && r.restart) note.hidden = false; }); };
      tcp.addEventListener('change', function () { if (!isNaN(tcp._parse())) save({ tcpPort: pv(tcp) }); });
      udp.addEventListener('change', function () { if (!isNaN(udp._parse())) save({ udpPort: pv(udp) }); });
      oscp.addEventListener('change', function () { if (!isNaN(oscp._parse())) save({ oscPort: pv(oscp) }); });
      web.addEventListener('change', function () { if (!isNaN(web._parse())) save({ webPort: pv(web) }); });
      remote.addEventListener('change', function () { save({ webRemote: remote.checked }); });
      wedit.addEventListener('change', function () { save({ webEdit: wedit.checked }); });
      var addr = ((S.info && S.info.addresses) || []).map(function (a) { return linkRow('http://' + a + ':' + (S.info.webPort || st.webPort) + '/control'); });
      var nk = [h('div', { class: 'cols4' }, [field(t('tcpPort'), tcp), field(t('udpPort'), udp), field(t('oscPort'), oscp), field(t('webPort'), web)]),
        pi ? null : h('label', { class: 'check' }, [remote, h('span', { text: t('webRemote') })]),
        pi ? null : h('label', { class: 'check' }, [wedit, h('span', { text: t('webEdit') })]), note];
      if (addr.length) nk.push(h('div', { class: 'field' }, [h('div', { class: 'lab', text: t('reach') })].concat(addr)));
      if (S.info && S.info.webFallback) nk.push(h('div', { class: 'note', text: t('webFall') + ' ' + S.info.webPort }));
      if (S.info && S.info.tcpError) nk.push(h('div', { class: 'note', text: t('tcpErr') }));
      body.push(card(t('netSec'), '', nk));
      var released = (st.webBanks && st.webBanks.length) ? st.webBanks : S.cfg.banks.map(function (b) { return b.id; });
      var bankKids = [];
      S.cfg.banks.forEach(function (b, i) {
        var cb = h('input', { type: 'checkbox' }); cb.checked = released.indexOf(b.id) >= 0;
        cb.addEventListener('change', function () {
          var next = S.cfg.banks.map(function (x) { return x.id; }).filter(function (id) { return id === b.id ? cb.checked : released.indexOf(id) >= 0; });
          if (!next.length) { cb.checked = true; return toast(t('webBanksHint'), true); }
          var all = next.length === S.cfg.banks.length;
          save({ webBanks: all ? [] : next });
          released = next;
        });
        bankKids.push(h('div', { class: 'bankrow' }, [pi ? h('span', { text: b.name }) : h('label', { class: 'check' }, [cb, h('span', { text: b.name })]), linkRow(baseUrl() + '/bank/' + (i + 1))]));
      });
      body.push(card(t('webBanksSec'), pi ? '' : t('webBanksHint'), bankKids));
      body.push(card(t('webPlSec'), t('webPlHint'), [linkRow(baseUrl() + '/playlist')]));
    }

    if (tab === 'media') {
      var mdDir = S.mediaDir || '';
      var rootEl = h('div', { class: 'pathline', text: '…' });
      var listEl = h('div', { class: 'mdlist' });
      var sizeWeb = h('div', { class: 'mdsize', text: '' });
      var crumbEl = h('div', { class: 'mdcrumb' });
      // Eingabezeile direkt im Dateibereich (window.prompt gibt es in Electron nicht)
      var promptEl = h('div', { class: 'mdprompt' });
      var ask = function (label, initial, cb) {
        promptEl.textContent = '';
        var inp = h('input', { type: 'text', value: initial || '' });
        var close = function () { promptEl.textContent = ''; };
        var ok = function () { var v = inp.value.trim(); close(); if (v) cb(v); };
        inp.addEventListener('keydown', function (e) {
          e.stopPropagation();
          if (e.key === 'Enter') ok();
          else if (e.key === 'Escape') close();
        });
        promptEl.appendChild(h('label', {}, [h('span', { text: label }), inp]));
        promptEl.appendChild(h('button', { type: 'button', class: 'btn small act', text: 'OK', onclick: ok }));
        promptEl.appendChild(h('button', { type: 'button', class: 'btn small', text: t('cancel'), onclick: close }));
        inp.focus();
        inp.select();
      };
      var mop = function (o) {
        return post('/api/media', Object.assign({ dir: mdDir }, o)).then(function (r) { if (r && r.ok === false && r.error !== 'in-use') toast(errText(r.error), true); return r; })
          .catch(function () { toast(t('offline'), true); return { ok: false }; });
      };
      var fmtSize = function (n) { return n >= 1048576 ? fmtN(n / 1048576) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; };
      var load = function () {
        fetch('/api/media?dir=' + encodeURIComponent(mdDir)).then(function (r) { return r.json(); }).then(function (j) {
          if (!j || !j.ok) { mdDir = ''; S.mediaDir = ''; listEl.textContent = t('mdNone'); return; }
          if (j.root) rootEl.textContent = j.root;
          fetch('/api/media?stats=1').then(function (r) { return r.json(); }).then(function (x) { if (x && x.ok) sizeWeb.textContent = t('mdSize').replace('{s}', fmtBytes(x.size)).replace('{n}', String(x.count)); }).catch(function () {});
          drawCrumb();
          listEl.textContent = '';
          if (!j.entries.length) listEl.appendChild(h('div', { class: 'hint', text: t('mdEmpty') }));
          j.entries.forEach(function (e) {
            var isDir = e.type === 'dir';
            var rel = (mdDir ? mdDir + '/' : '') + e.name;
            var name = h('button', { type: 'button', class: 'mdname' + (isDir ? ' dir' : ''), text: (isDir ? '📁 ' : '♪ ') + e.name });
            if (isDir) name.addEventListener('click', function () { mdDir = rel; S.mediaDir = rel; load(); });
            var meta = h('span', { class: 'mdmeta', text: isDir ? '' : fmtSize(e.size) + (e.used ? ' · ' + t('mdUsed').replace('{n}', String(e.used)) : '') });
            var acts = h('span', { class: 'mdacts' });
            if (!isDir) acts.appendChild(h('button', { type: 'button', class: 'btn small', text: t('mdAsButton'), onclick: function () {
              op({ op: 'addButtons', bank: S.rt ? S.rt.bank : 0, index: 0, mediaFiles: [rel] }).then(function (r) { if (r && r.ok) toast(t('mdAdded')); });
            } }));
            acts.appendChild(h('button', { type: 'button', class: 'btn small', text: t('mdRename'), onclick: function () {
              ask(t('mdRenamePrompt'), e.name, function (nn) { if (nn !== e.name) mop({ op: 'rename', name: e.name, newName: nn }).then(load); });
            } }));
            acts.appendChild(h('button', { type: 'button', class: 'btn small danger', text: t('mdDelete'), onclick: function () {
              var q = isDir ? t('mdDeleteDir').replace('%n', e.name) : t('mdDeleteFile').replace('%n', e.name);
              if (!window.confirm(q)) return;
              mop({ op: 'delete', name: e.name }).then(function (r) {
                if (r && r.error === 'in-use') {
                  if (window.confirm(t('mdInUse').replace('{n}', String(r.used)))) return mop({ op: 'delete', name: e.name, force: true }).then(load);
                  return undefined;
                }
                return load();
              });
            } }));
            listEl.appendChild(h('div', { class: 'mdrow' }, [name, meta, acts]));
          });
        }).catch(function () { listEl.textContent = t('offline'); });
      };
      var drawCrumb = function () {
        crumbEl.textContent = '';
        var parts = mdDir ? mdDir.split('/') : [];
        var go = function (n) { mdDir = parts.slice(0, n).join('/'); S.mediaDir = mdDir; load(); };
        crumbEl.appendChild(h('button', { type: 'button', class: 'mdc', text: t('mdRoot'), onclick: function () { go(0); } }));
        parts.forEach(function (p, i) {
          crumbEl.appendChild(document.createTextNode(' / '));
          crumbEl.appendChild(h('button', { type: 'button', class: 'mdc', text: p, onclick: function () { go(i + 1); } }));
        });
      };
      var doUpload = function (fl) { if (fl.length) uploadFiles(fl, mdDir).then(load); };
      // Am Player-Rechner: Dateien ueber den Windows-Dialog in diesen Ordner kopieren
      var doImport = function (paths) {
        if (!paths || !paths.length) return;
        mop({ op: 'import', files: paths }).then(function (r) { if (r && r.ok) toast(t('mdImported').replace('{n}', String(r.copied))); load(); });
      };
      var tools = h('div', { class: 'row' }, [
        h('button', { type: 'button', class: 'btn act', text: bridge ? t('mdImport') : t('mdUpload'), onclick: function () { if (bridge) bridge.pickFiles().then(doImport); else pickBrowserFiles().then(doUpload); } }),
        h('button', { type: 'button', class: 'btn', text: t('mdNewDir'), onclick: function () {
          ask(t('mdNewDirPrompt'), '', function (nn) { mop({ op: 'mkdir', name: nn }).then(load); });
        } })
      ]);
      var zone = h('div', { class: 'mdzone' }, [sizeWeb, crumbEl, tools, promptEl, listEl, h('div', { class: 'hint', text: t('mdDropHint') })]);
      zone.addEventListener('dragover', function (e) { e.preventDefault(); zone.classList.add('over'); });
      zone.addEventListener('dragleave', function () { zone.classList.remove('over'); });
      zone.addEventListener('drop', function (e) {
        e.preventDefault(); zone.classList.remove('over');
        var fl = Array.prototype.slice.call(e.dataTransfer.files || []);
        if (bridge) doImport(fl.map(function (f) { return bridge.pathForFile(f); }).filter(Boolean));
        else doUpload(fl);
      });
      if (S.local && !pi) {
        var chg = h('button', { type: 'button', class: 'btn small', text: t('mdChange'), onclick: function () {
          if (!bridge || !bridge.pickDir) return;
          bridge.pickDir(rootEl.textContent).then(function (dir) { if (dir) op({ op: 'updateSettings', patch: { mediaDir: dir } }).then(function () { S.mediaDir = ''; toast(t('mdChanged')); reopen(); }); });
        } });
        var dflt = h('button', { type: 'button', class: 'btn small', text: t('mdDefault'), onclick: function () { op({ op: 'updateSettings', patch: { mediaDir: '' } }).then(function () { S.mediaDir = ''; reopen(); }); } });
        var cp = h('input', { type: 'checkbox' }); cp.checked = !!st.copyToMedia;
        cp.addEventListener('change', function () { op({ op: 'updateSettings', patch: { copyToMedia: cp.checked } }); });
        var opn = h('button', { type: 'button', class: 'btn small act', text: t('mdOpen'), onclick: function () { if (bridge && bridge.openPath) bridge.openPath(rootEl.textContent); } });
        // Groesse des Ordners
        var sizeEl = h('div', { class: 'mdsize', text: '' });
        var showSize = function () {
          fetch('/api/media?stats=1').then(function (r) { return r.json(); }).then(function (j) {
            if (j && j.ok) sizeEl.textContent = t('mdSize').replace('{s}', fmtBytes(j.size)).replace('{n}', String(j.count));
          }).catch(function () {});
        };
        showSize();
        // Genutzte Dateien von ausserhalb (z. B. USB-Stick) in den Medienordner uebernehmen
        var consEl = h('div', { class: 'mdprompt' });
        var runCons = function () {
          consEl.textContent = '';
          var txt = h('div', { class: 'mdconsq', text: t('mdConsBusy') });
          var bar = h('div', { class: 'minibar mdbar' }, [h('div', { style: 'width:0%' })]);
          var stop = h('button', { type: 'button', class: 'btn small', text: t('cancel'), onclick: function () { stop.disabled = true; post('/api/media', { op: 'consolidateCancel' }); } });
          consEl.appendChild(txt); consEl.appendChild(bar); consEl.appendChild(stop);
          var poll = function () {
            post('/api/media', { op: 'consolidateStatus' }).then(function (j) {
              if (!j || j.ok === false) { consEl.textContent = ''; return; }
              var pct = j.bytesTotal ? Math.round(100 * j.bytes / j.bytesTotal) : (j.total ? Math.round(100 * j.done / j.total) : 100);
              bar.firstChild.style.width = Math.min(100, pct) + '%';
              txt.textContent = t('mdConsBusy').replace('{d}', String(j.done)).replace('{n}', String(j.total)).replace('{s}', fmtBytes(j.bytes)).replace('{t}', fmtBytes(j.bytesTotal)) + (j.current ? ' \u00B7 ' + j.current : '');
              if (j.running) return setTimeout(poll, 300);
              consEl.textContent = '';
              var msg = (j.cancelled ? t('mdConsCancelled') + ' ' : '') + t('mdConsDone').replace('{n}', String(j.copied));
              if (j.failed || j.missing) msg += ' ' + t('mdConsProblem').replace('{f}', String(j.failed + j.missing));
              toast(msg, !!(j.failed || j.missing));
              showSize();
            }).catch(function () { consEl.textContent = ''; });
          };
          post('/api/media', { op: 'consolidate' }).then(function (r) {
            if (!r || r.ok === false) { consEl.textContent = ''; return toast(errText(r && r.error), true); }
            poll();
          }).catch(function () { toast(t('offline'), true); });
        };
        var cons = h('button', { type: 'button', class: 'btn small', text: t('mdCons'), onclick: function () {
          consEl.textContent = '';
          post('/api/media', { op: 'plan' }).then(function (r) {
            if (!r || r.ok === false) return toast(errText(r && r.error), true);
            if (!r.count) return toast(r.missing ? t('mdConsMissing').replace('{n}', String(r.missing)) : t('mdConsNone'));
            var txt = t('mdConsAsk').replace('{n}', String(r.count)).replace('{s}', fmtBytes(r.bytes));
            if (r.missing) txt += ' ' + t('mdConsMissing').replace('{n}', String(r.missing));
            consEl.appendChild(h('div', { class: 'mdconsq', text: txt }));
            consEl.appendChild(h('button', { type: 'button', class: 'btn small act', text: t('mdConsCopy'), onclick: runCons }));
          }).catch(function () { toast(t('offline'), true); });
        } });
        body.push(card(t('mdFolder'), t('mdFolderHint'), [rootEl, sizeEl, h('div', { class: 'row' }, [opn, chg, dflt]),
          h('label', { class: 'check' }, [cp, h('span', { text: t('mdCopy') })]), h('div', { class: 'hint', text: t('mdCopyHint') }),
          h('div', { class: 'row' }, [cons]), consEl, h('div', { class: 'hint', text: t('mdConsHint') })]));
      }
      if (S.local && !pi) {
        // Am Player-Rechner genuegt der Windows-Dateibrowser; nur den Pfad des Ordners holen
        fetch('/api/media?dir=').then(function (r) { return r.json(); }).then(function (j) { if (j && j.root) rootEl.textContent = j.root; }).catch(function () {});
      } else {
        body.push(card(t('mdFiles'), pi ? '' : t('mdWebHint'), [zone]));
        load();
      }
      if (ext.relink) body.push(card(t('filesSec'), t('filesHint'), [h('div', { class: 'row' }, [h('button', { type: 'button', class: 'btn small', text: t('relinkBtn'), onclick: function () { relinkDialog(); } })])]));
      var nz = h('input', { type: 'checkbox' }); nz.checked = !!st.normalize;
      nz.addEventListener('change', function () { op({ op: 'updateSettings', patch: { normalize: nz.checked } }); });
      var na = h('input', { type: 'checkbox' }); na.checked = st.normalizeAsk !== false;
      na.addEventListener('change', function () { op({ op: 'updateSettings', patch: { normalizeAsk: na.checked } }); });
      body.push(card(t('normSec'), t('normHint'), [
          h('label', { class: 'check' }, [nz, h('span', { text: t('normGlobal') })]),
          h('div', { class: 'cols2' }, [setting('normalizeTarget', t('normTarget'), -40, -6)]),
          h('label', { class: 'check' }, [na, h('span', { text: t('normAskSet') })]),
          h('div', { class: 'row' }, [h('button', { type: 'button', class: 'btn small', text: t('normAll'), onclick: normAllDialog })])
        ]));
    }

    if (tab === 'info') {
      var de = window.I18N.lang === 'de';
      var host = ((S.info && S.info.addresses) || [])[0] || location.hostname || 'localhost';
      var ports = { tcp: st.tcpPort, udp: st.udpPort, osc: st.oscPort, web: (S.info && S.info.webPort) || st.webPort };
      var tbl = function (head, rows) {
        return h('table', { class: 'itbl' }, [h('thead', {}, [h('tr', {}, head.map(function (x) { return h('th', { text: x }); }))])].concat(
          [h('tbody', {}, rows.map(function (r) { return h('tr', {}, r.map(function (x, i) { return h('td', i === 0 ? {} : {}, i === 0 ? [h('code', { text: x })] : [document.createTextNode(x)]); })); }))]));
      };
      body.push(card(t('infoConn'), t('infoConnHint'), [tbl([t('infoProto'), t('infoPort'), t('infoUse')], [
        ['TCP', host + ':' + ports.tcp, de ? 'Textbefehle mit Antwort, Zustandsmeldungen (Companion)' : 'Text commands with reply, status events (Companion)'],
        ['UDP', host + ':' + ports.udp, de ? 'Textbefehle ohne Antwort' : 'Text commands, no reply'],
        ['OSC', host + ':' + ports.osc + ' (UDP)', de ? 'OSC-Nachrichten und Bundles, ohne Antwort' : 'OSC messages and bundles, no reply'],
        ['HTTP', host + ':' + ports.web, de ? 'Weboberfläche und /api/cmd' : 'Web interface and /api/cmd']])]));
      var first = null;
      S.cfg.banks.forEach(function (b, bi) { b.cells.forEach(function (id, i) { if (id && !first) first = { id: id, addr: (bi + 1) + '/' + (Math.floor(i / b.cols) + 1) + '/' + ((i % b.cols) + 1) }; }); });
      var ex = first ? first : { id: 'gong', addr: '1/1/1' };
      body.push(card(t('infoRefs'), t('infoRefsText'), [h('div', { class: 'hint', text: t('infoEx') + ': PLAY ' + ex.id + '   |   PLAY ' + ex.addr })]));
      var cmds = [
        ['PLAY <ref>', de ? 'Button starten (im Loop-Bereich: Ausstieg)' : 'Start button (inside loop region: exit)'],
        ['STOP <ref> [sek]', de ? 'Button stoppen, optional mit Ausblendzeit' : 'Stop button, optional fade time'],
        ['TOGGLE <ref>', de ? 'Start/Stopp umschalten' : 'Toggle start/stop'],
        ['FADEOUT <ref> [sek]', de ? 'Ausblenden (wie STOP)' : 'Fade out (like STOP)'],
        ['EXIT <ref>', de ? 'Aus dem Loop-Bereich herauslaufen' : 'Run out of the loop region'],
        ['PANIC', de ? 'Alles sofort stoppen (Buttons und Playlist)' : 'Stop everything immediately (buttons and playlist)'],
        ['STOPALL [sek]', de ? 'Alle Jingle-Buttons ausblenden (Playlist läuft weiter)' : 'Fade out all jingle buttons (playlist keeps playing)'],
        ['MASTER -12dB | -inf | DB', de ? 'Gesamtlautstärke in dB setzen (0 bis −60, -inf = stumm), DB fragt ab' : 'Set master volume in dB (0 to −60, -inf = mute), DB queries'],
        ['MASTER STEP -3dB', de ? 'Um so viel dB leiser oder lauter' : 'Quieter or louder by this many dB'],
        ['MASTER [0-100]', de ? 'Dasselbe als Pegel in Prozent (100 = 0 dB)' : 'The same as level in percent (100 = 0 dB)'],
        ['BANK <nr|name|NEXT|PREV>', de ? 'Bank umschalten' : 'Switch bank'],
        ['BUTTONS', de ? 'Button-Liste als JSON (Companion-Autodiscovery)' : 'Button list as JSON (Companion discovery)'],
        ['STATE', de ? 'Zustand als JSON' : 'State as JSON'],
        ['UPDATES ON|OFF', de ? 'Ereigniszeilen EVENT … (nur TCP)' : 'EVENT lines (TCP only)'],
        ['VERSION', de ? 'Programmversion' : 'Program version']];
      body.push(card(t('infoCmds'), t('infoCmdsHint'), [tbl([t('infoCmd'), t('infoMeaning')], cmds)]));
      var pcmds = [
        ['PLAYLIST SEEK <sek>', de ? 'Position im laufenden oder pausierten Titel setzen' : 'Set the position in the playing or paused track'],
        ['PLAYLIST PICK <nr>', de ? 'Titel nur auswählen (spielt nicht ab; Start mit PLAY, während des Spielens als Nächstes)' : 'Select a track only (does not play; start with PLAY, while playing it comes next)'],
        ['PLAYLIST PLAY [nr]', de ? 'Starten (Titel nr), im Einzelmodus: nächster Titel' : 'Start (track nr), in single mode: next track'],
        ['PLAYLIST PAUSE|TOGGLE|STOP', de ? 'Pause, Start/Pause, Stopp' : 'Pause, play/pause, stop'],
        ['PLAYLIST NEXT|PREV', de ? 'Nächster/vorheriger Titel' : 'Next/previous track'],
        ['PLAYLIST TRACK <nr>', de ? 'Titel nr spielen (ab 1)' : 'Play track nr (from 1)'],
        ['PLAYLIST SELECT <nr|name>', de ? 'Playlist wählen' : 'Select playlist'],
        ['PLAYLIST VOLUME …', de ? 'Lautstärke, Angaben wie bei MASTER (-12dB, STEP -3dB, 0-100)' : 'Volume, values as for MASTER (-12dB, STEP -3dB, 0-100)'],
        ['PLAYLIST REPEAT OFF|ALL|ONE', de ? 'Wiederholen' : 'Repeat'],
        ['PLAYLIST SHUFFLE ON|OFF|TOGGLE', de ? 'Zufallswiedergabe' : 'Shuffle'],
        ['PLAYLIST MODE SINGLE|CONTINUOUS|TOGGLE', de ? 'Einzelmodus oder alle nacheinander' : 'Single mode or continuous'],
        ['PLAYLISTS', de ? 'Playlists und Zustand als JSON' : 'Playlists and state as JSON']];
      body.push(card(t('infoPl'), '', [tbl([t('infoCmd'), t('infoMeaning')], pcmds)]));
      var ocmds = [
        ['/play/' + ex.id, 'PLAY ' + ex.id],
        ['/play/' + ex.addr, 'PLAY ' + ex.addr],
        ['/play "' + ex.addr + '"', de ? 'Button auch als Argument' : 'Button as argument too'],
        ['/stop/' + ex.id + ' 1.5', 'STOP ' + ex.id + ' 1.5'],
        ['/toggle/…  /fadeout/…  /exit/…', de ? 'wie die Textbefehle' : 'like the text commands'],
        ['/panic   /stopall [sek]', 'PANIC, STOPALL'],
        ['/master "-12dB"   /master/step -3   /master 80', 'MASTER -12dB, MASTER STEP -3, MASTER 80'],
        ['/bank/2', 'BANK 2'],
        ['/playlist/next   /playlist/play 3', 'PLAYLIST NEXT, PLAYLIST PLAY 3'],
        ['/playlist/repeat/all   /playlist/mode/single', 'PLAYLIST REPEAT ALL, PLAYLIST MODE SINGLE']];
      body.push(card(t('infoOsc'), t('infoOscHint'), [tbl([t('infoOscAddr'), t('infoMeaning')], ocmds)]));
      var webl = [
        ['http://' + host + ':' + ports.web + '/control', de ? 'Steuer-Oberfläche (Handy, Tablet, Rechner)' : 'Control surface (phone, tablet, computer)'],
        ['http://' + host + ':' + ports.web + '/bank/1', de ? 'Nur Bank 1 (1, 2, … je Bank; nur freigegebene Bänke)' : 'Bank 1 only (1, 2, … per bank; released banks only)'],
        ['POST /api/cmd {"line":"PLAY ' + ex.id + '"}', de ? 'Dieselben Textbefehle per HTTP' : 'The same text commands via HTTP'],
        ['GET /api/state', de ? 'Konfiguration und Zustand als JSON' : 'Configuration and state as JSON']];
      body.push(card(t('infoWeb'), '', [tbl([t('infoUse'), t('infoMeaning')], webl)]));
      var LG = window.WVT_LEGAL, lt = de ? LG.de : LG.en;
      body.push(card(lt.title, '', [
        h('p', {}, [document.createTextNode(lt.license), h('a', { href: LG.repoPlayer, target: '_blank', rel: 'noopener', text: LG.repoPlayer })]),
        h('p', { text: lt.free }),
        h('p', { text: lt.liability }),
        h('p', { text: lt.content }),
        pi ? null : h('img', { src: '/assets/asio-compatible-logo.png', alt: 'ASIO Compatible', style: 'width:70px;height:auto;display:block;margin:6px 0' }),
        pi ? null : h('p', { text: LG.asioTrademark }),
        pi ? null : h('p', {}, [h('button', { type: 'button', class: 'btn', text: de ? 'Nach Updates suchen' : 'Check for updates', onclick: function (ev) {
          var btn = ev.target, out = btn.parentNode.querySelector('.upres');
          btn.disabled = true; out.textContent = de ? 'Suche …' : 'Checking …';
          post('/api/checkupdate', {}).then(function (r) {
            btn.disabled = false; out.textContent = '';
            if (!r || !r.ok) { out.textContent = de ? 'Die Prüfung ist fehlgeschlagen (keine Verbindung zu GitHub?).' : 'The check failed (no connection to GitHub?).'; return; }
            if (r.state === 'newer') {
              out.appendChild(document.createTextNode((de ? 'Neue Version ' : 'New version ') + r.latest + (de ? ' verfügbar (installiert: ' : ' available (installed: ') + r.current + '). '));
              out.appendChild(h('a', { href: r.url, target: '_blank', rel: 'noopener', text: de ? 'Zur Download-Seite' : 'Open download page' }));
            } else if (r.state === 'current') out.textContent = (de ? 'Aktuell: Version ' : 'Up to date: version ') + r.current + '.';
            else out.textContent = de ? 'Es gibt noch keine veröffentlichte Version.' : 'No release has been published yet.';
          }).catch(function () { btn.disabled = false; out.textContent = de ? 'Die Prüfung ist fehlgeschlagen.' : 'The check failed.'; });
        } }), h('span', { class: 'upres hint', style: 'margin-left:10px' }),
          h('div', { class: 'hint', text: de ? 'Nur auf Knopfdruck. Der Player prüft nie von selbst und sendet keine Daten außer der Anfrage an GitHub.' : 'Only on click. The player never checks by itself and sends no data apart from the request to GitHub.' })]),
        pi ? null : h('p', {}, [h('button', { type: 'button', class: 'btn', text: de ? 'ASIO-Protokoll speichern' : 'Save ASIO log', onclick: function (ev) {
          var btn = ev.target, out = btn.parentNode.querySelector('.logres');
          btn.disabled = true; out.textContent = '';
          post('/api/asiolog', {}).then(function (r) {
            btn.disabled = false;
            if (!r || typeof r.text !== 'string') { out.textContent = de ? 'Das Protokoll ist nicht verfügbar.' : 'The log is not available.'; return; }
            var a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob([r.text], { type: 'text/plain;charset=utf-8' }));
            a.download = 'WVT-ASIO-Protokoll.txt';
            document.body.appendChild(a); a.click(); a.remove();
            out.textContent = de ? 'Gespeichert als WVT-ASIO-Protokoll.txt (Download-Ordner bzw. Speichern-Dialog).' : 'Saved as WVT-ASIO-Protokoll.txt.';
          }).catch(function () { btn.disabled = false; out.textContent = de ? 'Das Protokoll ist nicht verfügbar.' : 'The log is not available.'; });
        } }), h('span', { class: 'logres hint', style: 'margin-left:10px' }),
          h('div', { class: 'hint', text: de ? 'Nur für die Fehlersuche bei ASIO-Problemen. Es wird nichts automatisch gespeichert; das Protokoll enthält Treibernamen, Einstellungen und Fehler, keine Dateiinhalte.' : 'For troubleshooting ASIO problems only. Nothing is saved automatically; the log contains driver names, settings and errors, no file contents.' })]),
        h('p', {}, [document.createTextNode(lt.third + ' '), h('a', { href: '/legal/THIRD-PARTY-LICENSES.txt', target: '_blank', rel: 'noopener', text: 'THIRD-PARTY-LICENSES.txt' }), document.createTextNode(' · '), pi ? h('a', { href: '/api/pi/licenses', target: '_blank', rel: 'noopener', text: 'THIRD-PARTY-PI.txt' }) : null, pi ? document.createTextNode(' · ') : null, h('a', { href: '/legal/LICENSE.txt', target: '_blank', rel: 'noopener', text: 'LICENSE (GPLv3)' })])]));
    }

    var tabs = h('div', { class: 'stabs', role: 'tablist' }, tabsDef.map(function (d) {
      return h('button', { type: 'button', role: 'tab', class: 'stab' + (d[0] === tab ? ' active' : ''), 'aria-selected': String(d[0] === tab), text: d[0] === 'system' || d[0] === 'deck' ? d[1] : t(d[1]), onclick: function () { S.setTab = d[0]; reopen(); } });
    }));
    var head = h('div', { class: 'dhead' }, [h('h2', { text: t('settingsTitle') }), h('button', { type: 'button', class: 'xclose', 'aria-label': t('close'), title: t('close'), text: '×', onclick: closeLayer })]);
    var drawer = h('div', { class: 'drawer' }, [head, tabs].concat(body, [h('div', { class: 'actions' }, [h('button', { class: 'btn act', text: t('close'), onclick: closeLayer })])]));
    var back = h('div', { class: 'back drawer-back' }, [drawer]);
    back.addEventListener('mousedown', function (e) { if (e.target === back) closeLayer(); });
    $('layer').textContent = '';
    $('layer').appendChild(back);
  }

  // Bank-Link (/bank/N) und Seite /playlist: nur das Noetigste in der Kopfleiste, kein Master
  function applyOnly() {
    if (!S.only && !S.plPage) return;
    ['panic', 'settingsBtn', 'editBtn', 'multiBtn'].forEach(function (id) { $(id).hidden = true; });
    document.querySelector('#top .master').hidden = true;
    S.edit = false;
    if (S.plPage) { $('stopall').hidden = true; $('subtitle').textContent = t('playlistTab'); return; }
    var b = curBank();
    if (b) $('subtitle').textContent = b.name;
  }
  function refreshAll() {
    applyTheme(); applyTexts(); applyOnly();
    if (S.cfg) { renderBanks(); renderGrid(); applyView(); updateOuts(); updateMeters(); }
  }

  // ---------- Start ----------
  $('panic').addEventListener('click', function () { cmd('PANIC'); });
  $('stopall').addEventListener('click', function () {
    if (!S.only) return cmd('STOPALL');
    // Bank-Link: nur die Jingles dieser Seite ausblenden
    var b = curBank();
    if (!b || !S.rt) return;
    var fade = S.cfg.settings.panicFade;
    S.rt.playing.forEach(function (p) { if (b.cells.indexOf(p.id) >= 0) cmd('STOP ' + p.id + ' ' + fade); });
  });
  $('editBtn').addEventListener('click', function () {
    if (!S.local && !(S.cfg && S.cfg.settings.webEdit)) return toast(t('noEdit'), true);
    S.edit = !S.edit; if (!S.edit) { S.multi = false; S.sel = {}; } applyTexts(); renderBanks(); renderGrid(); renderPlayers(); updateStartHint();
  });
  $('settingsBtn').addEventListener('click', openSettings);
  $('multiBtn').addEventListener('click', function () { setMulti(!S.multi); });
  masterLive = liveSlider($('master'), 'MASTER', function (db) { $('masterOut').textContent = volText(db); });
  meter = window.WVT_METER($('meter'), $('meters'));
  $('metersBtn').addEventListener('click', function () { lsSet('wvt.meters', lsGet('wvt.meters', '0') === '1' ? '0' : '1'); updateMeters(); });
  $('chlog').addEventListener('click', function (e) { e.preventDefault(); changelogDialog(); });
  document.addEventListener('keydown', function (e) { if (e.key !== 'Escape' || (e.target && e.target.readOnly)) return; if ($('layer').firstChild) closeLayer(); else if (S.multi) setMulti(false); });
  // Dateien nicht versehentlich im Fenster oeffnen
  window.addEventListener('dragover', function (e) { e.preventDefault(); });
  window.addEventListener('drop', function (e) { e.preventDefault(); });

  function begin() { refreshAll(); onConfig(); setOnline(true); connect(); }
  fetch('/api/state').then(function (r) { return r.json(); }).then(function (s) {
    S.version = s.version; S.local = s.local; S.info = s.info || {}; S.cfg = s.config; S.rt = s.runtime;
    if (!S.info.pi) return begin();
    return new Promise(function (ok, no) {
      var sc = document.createElement('script');
      sc.src = '/static/pi.js'; sc.onload = ok; sc.onerror = no;
      document.head.appendChild(sc);
    }).then(function () {
      pi = window.WVT_PI({ h: h, post: post, toast: toast, t: t, fmtN: fmtN, S: S, openSettings: function () { closeLayer(); openSettings(); }, updateOuts: updateOuts });
      ext = pi;
      document.body.classList.add('pi');
      begin();
    });
  }).catch(function () { setOnline(false); setTimeout(function () { location.reload(); }, 2000); });
  applyTheme(); applyTexts();
})();
