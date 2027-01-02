// Zusatz fuer die Raspberry-Pi-Fassung: Tonausgang, Reiter "System", Warnungen, Vorhoeren im Browser, Sicherung.
// Wird von control.js nur geladen, wenn der Player auf einem Raspberry Pi laeuft.
(function () {
  'use strict';
  window.WVT_PI = function (x) {
    var h = x.h, post = x.post, toast = x.toast, S = x.S;
    var st = null, waiters = [], remote = false;
    function L(de, en) { return window.I18N.lang === 'de' ? de : en; }
    function gb(n) { return x.fmtN(Math.round(n / 1e8) / 10) + ' GB'; }
    var WARN = {
      nosound: function () { return L('Keine Tonausgabe: Die gewählte Soundkarte ist nicht bereit.', 'No sound: the selected sound card is not ready.'); },
      usblost: function () { return L('USB-Soundkarte getrennt: ', 'USB sound card disconnected: ') + st.audio.lostUsb + (st.audio.current ? L('. Ton kommt jetzt über: ', '. Sound now comes from: ') + st.audio.current : ''); },
      undervolt: function () { return L('Unterspannung: Bitte ein stärkeres Netzteil verwenden.', 'Undervoltage: please use a stronger power supply.'); },
      hot: function () { return L('Der Raspberry Pi ist zu heiß und wird langsamer.', 'The Raspberry Pi is too hot and slows down.'); },
      sd: function () { return L('Die Speicherkarte meldet Fehler. Bitte die Konfiguration sichern und die Karte bald tauschen.', 'The memory card reports errors. Please save the configuration and replace the card soon.'); },
      sdro: function () { return L('Die Speicherkarte ist nur noch lesbar. Änderungen gehen verloren. Bitte die Konfiguration sichern und die Karte tauschen.', 'The memory card is read-only now. Changes will be lost. Please save the configuration and replace the card.'); },
      disk: function () { return L('Die Speicherkarte ist fast voll.', 'The memory card is almost full.'); },
      mem: function () { return L('Der Arbeitsspeicher ist fast voll.', 'Memory is almost full.'); }
    };

    var badge = h('button', { type: 'button', class: 'btn piwarn', hidden: true, onclick: function () { S.setTab = 'system'; x.openSettings(); } });
    if (!S.only && !S.plPage) document.querySelector('#top .tools').insertBefore(badge, document.getElementById('stopall'));
    function poll() {
      return fetch('/api/pi').then(function (r) { return r.json(); }).then(function (j) {
        st = j;
        var w = j.warnings;
        badge.hidden = !w.length;
        badge.textContent = '⚠ ' + L('System', 'System') + (w.length > 1 ? ' (' + w.length + ')' : '');
        badge.title = w.map(function (k) { return WARN[k] ? WARN[k]() : k; }).join('\n');
        x.updateMeters();
        netPoll();
        updPoll();
        waiters = waiters.filter(function (f) { return f() !== false; });
      }).catch(function () {});
    }
    poll();
    setInterval(poll, 3000);
    // fn wird bei jedem neuen Messwert gerufen, solange el im Fenster steht
    function live(el, fn) { var first = true; if (st) fn(); waiters.push(function () { if (!first && !el.isConnected) return false; first = false; fn(); return true; }); poll(); }

    // ---------- Tonausgang ----------
    function outputTab(card, field) {
      var sel = h('select', {}), buf = h('select', {}), info = h('div', { class: 'hint' }), prev = h('select', {}), pnote = h('div', {}), key = '';
      prev.addEventListener('change', function () { save({ preview: prev.value }); });
      [['fast', L('Schnell (etwa 30 ms)', 'Fast (about 30 ms)')], ['normal', L('Normal (etwa 60 ms)', 'Normal (about 60 ms)')], ['safe', L('Sicher (etwa 130 ms)', 'Safe (about 130 ms)')]].forEach(function (b) { buf.appendChild(h('option', { value: b[0], text: b[1] })); });
      var save = function (p) { post('/api/pi/output', p).then(function () { setTimeout(poll, 500); }).catch(function () { toast(x.t('offline'), true); }); };
      sel.addEventListener('change', function () { save({ output: sel.value }); });
      buf.addEventListener('change', function () { save({ buffer: buf.value }); });
      live(sel, function () {
        var a = st.audio, k = JSON.stringify([a.cards, a.setting, a.current]);
        if (k !== key) {
          key = k;
          sel.textContent = '';
          sel.appendChild(h('option', { value: 'auto', text: L('Automatisch (USB vor Klinke vor HDMI)', 'Automatic (USB, then headphone jack, then HDMI)') }));
          a.cards.forEach(function (c) { sel.appendChild(h('option', { value: c.id, text: c.label })); });
          if (a.setting.output !== 'auto' && !a.cards.some(function (c) { return c.id === a.setting.output; })) sel.appendChild(h('option', { value: a.setting.output, text: a.setting.output + x.t('outMissingTag') }));
          sel.value = a.setting.output;
          buf.value = a.setting.buffer;
          prev.textContent = '';
          prev.appendChild(h('option', { value: 'browser', text: L('Webbrowser (dieses Gerät)', 'Web browser (this device)') }));
          prev.appendChild(h('option', { value: 'main', text: L('Ausgang des Raspberry Pi (Publikum hört mit)', 'Raspberry Pi output (audience hears it)') }));
          a.cards.forEach(function (c) { if (c.label !== a.current || c.id === a.setting.preview) prev.appendChild(h('option', { value: c.id, text: L('Eigene Soundkarte: ', 'Separate sound card: ') + c.label })); });
          var pv = a.setting.preview;
          if (pv !== 'browser' && pv !== 'main' && !a.cards.some(function (c) { return c.id === pv; })) prev.appendChild(h('option', { value: pv, text: pv + x.t('outMissingTag') }));
          prev.value = pv;
        }
        pnote.className = a.setting.preview === 'main' || (a.setting.preview !== 'browser' && a.preview === 'browser') ? 'note' : 'hint';
        pnote.textContent = a.setting.preview === 'main' ? L('Achtung: Das Vorhören läuft über denselben Ausgang wie die Jingles.', 'Careful: preview uses the same output as the jingles.')
          : a.setting.preview === 'browser' ? L('Der Ton kommt aus dem Gerät, an dem Sie gerade bedienen.', 'Sound comes from the device you are using.')
            : a.preview === 'browser' ? L('Diese Soundkarte fehlt oder wird gerade für die Jingles gebraucht. Bis dahin wird im Webbrowser vorgehört.', 'This sound card is missing or currently used for the jingles. Until then preview plays in the web browser.')
              : L('Nur das Vorhören läuft über diese Soundkarte.', 'Only preview uses this sound card.');
        info.textContent = a.ok ? L('Aktiv: ', 'Active: ') + (a.current || '–') + (a.ms ? ' · ' + a.ms + ' ms' : '') : WARN.nosound();
      });
      return [card(L('Tonausgang', 'Sound output'), L('Alle Buttons und Playlists laufen über diesen Ausgang. HDMI geht nur mit angeschlossenem Bildschirm oder Gerät.', 'All buttons and playlists use this output. HDMI needs a connected display or device.'), [
        field(L('Soundkarte', 'Sound card'), sel), info,
        field(L('Verzögerung', 'Latency'), buf), h('div', { class: 'hint', text: L('Bei Dropouts „Sicher“ wählen. Beim Umschalten setzt der Ton kurz aus.', 'If you hear dropouts choose “Safe”. Sound stops briefly when switching.') }),
        h('div', { class: 'row' }, [h('button', { type: 'button', class: 'btn', text: L('Testton (links, dann rechts)', 'Test tone (left, then right)'), onclick: function () { post('/api/pi/tone', {}); } })])
      ]), card(L('Vorhören', 'Preview'), L('Wo das Vorhören im Button-Editor zu hören ist.', 'Where preview in the button editor is heard.'), [field(L('Vorhör-Ausgang', 'Preview output'), prev), pnote])];
    }

    // ---------- Reiter System ----------
    function dur(s) {
      var d = Math.floor(s / 86400), hh = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60;
      return (d ? d + L(' Tage ', ' days ') : '') + hh + ' h ' + m + ' min';
    }
    // Knoepfe mit Rueckfrage, die direkt darunter aufklappt: [{ a: Aktion, text, more, ask, yes, wait }]
    function actions(list) {
      var box = h('div', { class: 'askbox', role: 'group', hidden: true }), btns = [];
      function run(o) {
        box.textContent = '';
        post('/api/pi/action', { action: o.a }).then(function (r) {
          if (!r || !r.ok) { done(); return toast(L('Das hat nicht geklappt.', 'That did not work.'), true); }
          box.appendChild(h('b', { role: 'status', text: o.wait }));
          btns.forEach(function (b) { b.disabled = true; });
          if (o.a !== 'poweroff') setTimeout(function again() { fetch('/api/state').then(function (q2) { if (!q2.ok) throw 0; location.reload(); }).catch(function () { setTimeout(again, 2000); }); }, o.a === 'restart' ? 3000 : 15000);
        }).catch(function () { done(); toast(x.t('offline'), true); });
      }
      function done(b) { box.hidden = true; btns.forEach(function (k) { k.setAttribute('aria-expanded', 'false'); }); if (b) b.focus(); }
      list.forEach(function (o) {
        var b = h('button', { type: 'button', class: 'btn' + (o.a === 'poweroff' ? ' danger' : ''), 'aria-expanded': 'false', text: o.text + ' …', onclick: function () {
          if (b.getAttribute('aria-expanded') === 'true') return done();
          done();
          b.setAttribute('aria-expanded', 'true');
          var no = h('button', { type: 'button', class: 'btn', text: x.t('cancel'), onclick: function () { done(b); } });
          box.textContent = '';
          [h('b', { text: o.ask }), h('div', { text: o.more }), h('div', { class: 'row' }, [no, h('button', { type: 'button', class: 'btn alert', text: o.yes || o.text, onclick: function () { run(o); } })])].forEach(function (k) { box.appendChild(k); });
          box.hidden = false;
          no.focus();
          if (box.scrollIntoView) box.scrollIntoView({ block: 'nearest' });
        } });
        btns.push(b);
      });
      return h('div', {}, [h('div', { class: 'row', style: 'margin:6px 0' }, btns), box]);
    }
    function offAction() {
      return { a: 'poweroff', text: L('Herunterfahren', 'Shut down'), ask: L('Den Raspberry Pi herunterfahren?', 'Shut down the Raspberry Pi?'), more: L('Danach lässt er sich nur am Gerät wieder einschalten.', 'It can only be switched on again at the device.'),
        wait: L('Der Raspberry Pi fährt herunter. Etwa 15 Sekunden warten, dann den Strom trennen.', 'The Raspberry Pi is shutting down. Wait about 15 seconds before unplugging.') };
    }
    function powerCard(card) {
      return card(L('Ausschalten', 'Switch off'), L('Vor dem Trennen vom Strom immer herunterfahren. Der laufende Ton stoppt dabei.', 'Always shut down before unplugging. Playing sound stops.'), [actions([offAction()])]);
    }
    // ---------- IP-Adresse ----------
    function netErr(e) {
      return { ip: L('Die IP-Adresse ist ungültig. Beispiel: 192.168.1.50', 'The IP address is invalid. Example: 192.168.1.50'), mask: L('Die Subnetzmaske ist ungültig. Üblich: 255.255.255.0', 'The subnet mask is invalid. Usual: 255.255.255.0'),
        gw: L('Das Gateway muss im selben Netz liegen wie die IP-Adresse. Ohne Internet darf es leer bleiben.', 'The gateway must be in the same network as the IP address. Leave it empty without internet.'), dns: L('DNS ist ungültig. Erlaubt sind bis zu drei Adressen.', 'DNS is invalid. Up to three addresses are allowed.'),
        taken: L('Diese Adresse benutzt schon ein anderes Gerät im Netz.', 'This address is already used by another device.'), busy: L('Es läuft schon eine Umstellung.', 'A change is already in progress.') }[e] || L('Das hat nicht geklappt: ', 'That did not work: ') + e;
    }
    function toNum(ip) { return ip.split('.').reduce(function (a, v) { return a * 256 + Number(v); }, 0); }
    function netUrl(ip) { return ip ? 'http://' + ip + ':' + (S.info.webPort || 61090) : 'http://' + (st ? st.host : 'jingleplayer') + '.local'; }
    function layer(kids) {
      var old = document.getElementById('pinet');
      if (old) old.remove();
      var b = h('div', { id: 'pinet', class: 'back', role: 'dialog', 'aria-modal': 'true' }, [h('div', { class: 'dialog' }, kids)]);
      document.body.appendChild(b);
      return b;
    }
    function netAsk(cur, o) {
      var auto = o.method === 'auto', url = netUrl(auto ? '' : o.ip.trim());
      var other = !auto && cur.ip && /^[\d.]+$/.test(o.ip.trim()) && o.ip.trim().split('.').slice(0, 3).join() !== cur.ip.split('.').slice(0, 3).join();
      var go = h('button', { type: 'button', class: 'btn act', text: L('Verstanden, jetzt umstellen', 'Understood, change now') });
      var box = layer([
        h('h2', { text: auto ? L('Die Adresse wird automatisch vergeben', 'The address will be assigned automatically') : L('Die Adresse ändert sich auf ', 'The address changes to ') + o.ip.trim() }),
        h('ol', { class: 'netsteps' }, [
          h('li', { text: L('Diese Seite verliert gleich die Verbindung. Laufender Ton spielt weiter.', 'This page will lose its connection. Playing sound continues.') }),
          h('li', {}, [L('Öffnen Sie innerhalb von 2 Minuten ', 'Within 2 minutes open '), h('b', { text: url }), auto ? L('. Klappt das nicht, steht die Adresse am HDMI-Bildschirm oder im Router.', '. If that fails, see the HDMI screen or your router.') : '.']),
          h('li', {}, [L('Klicken Sie dort auf ', 'Click '), h('b', { text: L('„Adresse behalten“', '“Keep address”') }), L('.', ' there.')])
        ]),
        h('div', { class: 'note' }, [h('b', { text: L('Schutz gegen Aussperren: ', 'Lock-out protection: ') }), L('Ohne diesen Klick stellt der Raspberry Pi nach 2 Minuten von selbst die alte Einstellung wieder her. Bei einem Tippfehler müssen Sie also nur abwarten.', 'Without this click the Raspberry Pi restores the old setting by itself after 2 minutes. If you made a typing mistake, just wait.')]),
        other ? h('div', { class: 'note' }, [L('Die neue Adresse liegt in einem anderen Netz. Ihr PC oder Handy erreicht sie nur, wenn es selbst eine Adresse aus diesem Netz hat.', 'The new address is in a different network. Your PC or phone can only reach it with an address from that network.')]) : null,
        h('div', { class: 'actions' }, [h('button', { type: 'button', class: 'btn', text: x.t('cancel'), onclick: function () { box.remove(); } }), go])
      ]);
      go.addEventListener('click', function () {
        go.disabled = true;
        post('/api/pi/net', o).then(function (r) {
          if (!r || !r.ok) { box.remove(); toast(netErr(r && r.error), true); return; }
          netWait(url, auto);
        }).catch(function () { box.remove(); toast(x.t('offline'), true); });
      });
      go.focus();
    }
    // Alte Seite: zaehlt herunter, versucht die neue Adresse und wechselt von selbst dorthin
    var waiting = null;
    function netWait(url, auto) {
      var end = Date.now() + 125000, left = h('b', {}), seen = false;
      layer([h('h2', { text: L('Adresse wird umgestellt …', 'Changing the address …') }),
        h('p', {}, [L('Jetzt öffnen: ', 'Open now: '), h('a', { class: 'netlink', href: url + (auto ? '' : '/control'), text: url })]),
        h('p', { text: L('Diese Seite versucht, von selbst dorthin zu wechseln.', 'This page tries to go there by itself.') }),
        h('p', {}, [L('Ohne Bestätigung gilt die alte Adresse wieder in ', 'Without confirmation the old address returns in '), left])]);
      clearInterval(waiting);
      waiting = setInterval(function () {
        var s = Math.round((end - Date.now()) / 1000);
        left.textContent = Math.max(0, s) + ' s';
        if (s <= -8) { clearInterval(waiting); location.reload(); return; }
        if (s % 3 === 0 && !seen && s < 120 && url.replace(/^http:\/\//, '') !== location.host) {
          fetch(url + '/assets/icon.png?' + Date.now(), { mode: 'no-cors', cache: 'no-store' }).then(function () { if (seen) return; seen = true; clearInterval(waiting); location.href = url + (auto ? '' : '/control'); }).catch(function () {});
        }
      }, 1000);
    }
    // Jede Seite, die den Pi noch oder wieder erreicht, bietet die Bestaetigung an
    var keepBox = null, lastFail = null;
    function netPoll() {
      var n = st.netChange || {}, p = n.pending;
      if (lastFail !== null && n.failed && n.failed !== lastFail) {
        clearInterval(waiting); var w = document.getElementById('pinet'); if (w) w.remove();
        toast(n.failed === 'apply' ? L('Die neue Adresse ließ sich nicht einstellen, die alte gilt weiter.', 'The new address could not be set, the old one remains.') : L('Nicht bestätigt: Die alte Adresse gilt wieder.', 'Not confirmed: the old address is active again.'), true);
      }
      lastFail = n.failed || '';
      if (!p) { if (keepBox) { keepBox.remove(); keepBox = null; } return; }
      if (!keepBox || !keepBox.isConnected) {
        clearInterval(waiting);
        var num = h('div', { class: 'netcount' });
        var act = function (a, ok) { return function (e) { e.target.disabled = true; post('/api/pi/net/' + a, {}).then(function (r) { if (r && r.ok) { keepBox.remove(); keepBox = null; toast(ok); if (S.setTab === 'system' && document.querySelector('.drawer')) x.openSettings(); } else { e.target.disabled = false; toast(netErr('?'), true); } }).catch(function () { e.target.disabled = false; toast(x.t('offline'), true); }); }; };
        keepBox = layer([h('h2', { text: L('Neue Adresse behalten?', 'Keep the new address?') }),
          h('p', { text: L('Sie erreichen den Player unter ', 'You reach the player at ') + location.host + '.' }), num,
          h('p', { text: L('Danach stellt der Raspberry Pi die alte Einstellung wieder her.', 'After that the Raspberry Pi restores the old setting.') }),
          h('div', { class: 'actions' }, [h('button', { type: 'button', class: 'btn', text: L('Alte Adresse zurück', 'Restore old address'), onclick: act('revert', L('Die alte Adresse wird wiederhergestellt.', 'The old address is being restored.')) }),
            h('button', { type: 'button', class: 'btn act', text: L('Adresse behalten', 'Keep address'), onclick: act('keep', L('Die Adresse ist gespeichert.', 'The address is saved.')) })])]);
        keepBox._n = num;
      }
      keepBox._n.textContent = p.left + ' s';
    }
    function netForm(c, field) {
      var inp = function (v, ph) { return h('input', { type: 'text', value: v, placeholder: ph || '', inputmode: 'decimal', autocomplete: 'off' }); };
      var m = h('select', {}, [h('option', { value: 'auto', text: L('Automatisch (DHCP)', 'Automatic (DHCP)') }), h('option', { value: 'manual', text: L('Feste Adresse', 'Fixed address') })]);
      m.value = c.method;
      var ip = inp(c.ip), mask = inp(c.mask), gw = inp(c.gw, L('leer = kein Internet', 'empty = no internet')), dns = inp(c.dns, L('leer = kein Internet', 'empty = no internet'));
      var fix = h('div', { class: 'cols2' }, [field(L('IP-Adresse', 'IP address'), ip), field(L('Subnetzmaske', 'Subnet mask'), mask), field('Gateway', gw), field('DNS', dns)]);
      var hint = h('div', { class: 'hint', text: L('Die feste Adresse am besten außerhalb des Bereichs wählen, den der Router automatisch vergibt.', 'Choose a fixed address outside the range your router assigns automatically.') });
      var show = function () { fix.hidden = hint.hidden = m.value === 'auto'; fix.style.display = m.value === 'auto' ? 'none' : ''; };
      m.addEventListener('change', show); show();
      return h('div', { class: 'netform', hidden: true }, [field(L('Vergabe', 'Assignment'), m), fix, hint,
        h('div', { class: 'row' }, [h('button', { type: 'button', class: 'btn', text: L('Speichern …', 'Save …'), onclick: function () { netAsk(c, { dev: c.dev, method: m.value, ip: ip.value, mask: mask.value, gw: gw.value, dns: dns.value }); } })])]);
    }
    function mbit(n) { return n >= 1e6 ? x.fmtN(Math.round(n / 1e5) / 10) + ' Mbit/s' : (n ? Math.max(1, Math.round(n / 1000)) : 0) + ' kbit/s'; }
    // Je Anschluss: Angaben (laufend erneuert) und das Formular zum Aendern der Adresse
    function netBody(field) {
      var top = h('tbody', {}), box = h('div', {}), note = h('div', {}), nm = null, key = '', secs = {};
      fetch('/api/pi/net').then(function (r) { return r.json(); }).then(function (r) {
        nm = {};
        if (!r.ok) note.appendChild(h('div', { class: 'note', text: L('Die IP-Adresse lässt sich auf diesem System nicht ändern (NetworkManager fehlt).', 'The IP address cannot be changed on this system (NetworkManager missing).') }));
        else r.list.forEach(function (c) { nm[c.dev] = c; });
        draw();
      }).catch(function () { nm = {}; });
      function build(d) {
        var c = nm && nm[d], tb = h('tbody', {}), kids = [h('div', { class: 'subh', text: isWifi(d) ? L('WLAN', 'Wi-Fi') : 'LAN' }), h('table', { class: 'itbl kv' }, [tb])];
        if (c) {
          var f = netForm(c, field), b = h('button', { type: 'button', class: 'btn small', 'aria-expanded': 'false', text: L('IP-Adresse ändern …', 'Change IP address …'), onclick: function () { f.hidden = !f.hidden; b.setAttribute('aria-expanded', String(!f.hidden)); } });
          kids.push(h('div', { class: 'row', style: 'margin-top:8px' }, [b]), f);
        }
        secs[d] = tb;
        box.appendChild(h('div', {}, kids));
      }
      function isWifi(d) { return nm && nm[d] ? nm[d].type === 'wifi' : /^wl/.test(d); }
      function draw() {
        if (!st) return;
        var ips = {};
        st.net.forEach(function (n) { (ips[n.name] = ips[n.name] || []).push(n.address); });
        var devs = Object.keys(ips);
        Object.keys(nm || {}).forEach(function (d) { if (devs.indexOf(d) < 0) devs.push(d); });
        devs.sort(function (a, b) { return isWifi(a) - isWifi(b) || (a < b ? -1 : 1); });
        var k = (nm ? 1 : 0) + devs.join();
        if (k !== key) { key = k; box.textContent = ''; secs = {}; devs.forEach(build); }
        top.textContent = '';
        row(top, L('Adresse im Browser', 'Address in the browser'), st.host + '.local');
        devs.forEach(function (d) {
          var tb = secs[d], l = (st.links || {})[d], c = nm && nm[d];
          tb.textContent = '';
          row(tb, L('IP-Adresse', 'IP address'), (ips[d] || ['–']).join(', ') + (c ? ' · ' + (c.method === 'manual' ? L('fest', 'fixed') : L('automatisch', 'automatic')) : ''));
          if (st.wifi && st.wifi.dev === d) row(tb, L('Signalstärke', 'Signal strength'), String(st.wifi.dbm).replace('-', '−') + ' dBm (' + (st.wifi.dbm >= -60 ? L('gut', 'good') : st.wifi.dbm >= -72 ? L('mittel', 'fair') : L('schwach', 'weak')) + ')', st.wifi.dbm < -72);
          if (!l) return;
          if (l.speed && !isWifi(d)) row(tb, L('Geschwindigkeit', 'Speed'), l.speed + ' Mbit/s');
          row(tb, L('Datenverkehr', 'Traffic'), '↓ ' + mbit(l.down) + ' · ↑ ' + mbit(l.up));
          if (l.mac) row(tb, L('MAC-Adresse', 'MAC address'), l.mac.toUpperCase());
        });
      }
      live(top, draw);
      return [h('table', { class: 'itbl kv' }, [top]), box, note];
    }
    function row(body, k, v, bad) { body.appendChild(h('tr', {}, [h('td', { text: k }), h('td', { class: bad ? 'pibad' : '', text: v })])); }

    // ---------- Update ----------
    function updErr(e) {
      return { format: L('Das ist kein Update-Paket für den Raspberry Pi.', 'This is not an update package for the Raspberry Pi.'), unsigned: L('Dieses Paket ist nicht unterschrieben. Ältere Pakete lassen sich nur von Hand installieren.', 'This package is not signed. Older packages can only be installed manually.'),
        signature: L('Die Unterschrift stimmt nicht. Das Paket wird nicht installiert.', 'The signature is wrong. The package will not be installed.'), damaged: L('Das Paket ist beschädigt. Bitte neu herunterladen.', 'The package is damaged. Please download it again.'),
        playing: L('Es läuft noch Ton. Bitte erst stoppen, dann noch einmal „Jetzt installieren“.', 'Sound is still playing. Stop it first, then click “Install now” again.'), busy: L('Es läuft schon ein Update.', 'An update is already running.'), network: L('Keine Verbindung zu GitHub. Hat der Raspberry Pi Internet?', 'No connection to GitHub. Does the Raspberry Pi have internet access?'), none: L('Bitte die Datei noch einmal auswählen.', 'Please choose the file again.') }[e] || L('Das hat nicht geklappt: ', 'That did not work: ') + e;
    }
    function updBody() {
      var info = h('div', { class: 'hint' });
      var btn = h('button', { type: 'button', class: 'btn', text: L('Update-Datei auswählen …', 'Choose update file …'), onclick: function () {
        var i = h('input', { type: 'file' });
        i.addEventListener('change', function () {
          var f = i.files && i.files[0];
          if (!f) return;
          if (!/\.zip$/i.test(f.name)) { toast(updErr('format'), true); return; }
          btn.disabled = true;
          var r = new XMLHttpRequest();
          r.open('POST', '/api/pi/update');
          r.upload.onprogress = function (e) { if (e.lengthComputable) info.textContent = e.loaded < e.total ? L('Wird übertragen: ', 'Uploading: ') + Math.round(100 * e.loaded / e.total) + ' %' : L('Paket wird geprüft …', 'Checking package …'); };
          r.onerror = function () { btn.disabled = false; info.textContent = ''; toast(x.t('offline'), true); };
          r.onload = function () {
            btn.disabled = false; info.textContent = '';
            var j = null;
            try { j = JSON.parse(r.responseText); } catch (e) { /* unten */ }
            if (!j || !j.ok) { toast(updErr(j ? j.error : '?'), true); return; }
            updAsk(j);
          };
          r.send(f);
        });
        i.click();
      } });
      var find = h('button', { type: 'button', class: 'btn', text: L('Nach Updates suchen', 'Check for updates'), onclick: function () {
        find.disabled = true; info.textContent = L('Suche …', 'Checking …');
        post('/api/pi/update/search', {}).then(function (r) {
          find.disabled = false; info.textContent = '';
          if (!r || !r.ok) { toast(updErr(r ? r.error : '?'), true); return; }
          if (r.state === 'current') { info.textContent = L('Aktuell: Es gibt keine neuere Version als ', 'Up to date: there is no newer version than ') + r.current + '.'; return; }
          if (r.state === 'nopi') { info.textContent = L('Version ', 'Version ') + r.latest + L(' gibt es nur für Windows.', ' is available for Windows only.'); return; }
          info.textContent = L('Version ', 'Version ') + r.latest + L(' ist verfügbar. ', ' is available. ');
          var get = h('button', { type: 'button', class: 'btn small act', text: L('Herunterladen', 'Download'), onclick: function () {
            find.disabled = btn.disabled = true; info.textContent = L('Wird geladen und geprüft …', 'Downloading and checking …');
            post('/api/pi/update/fetch', {}).then(function (j) { find.disabled = btn.disabled = false; info.textContent = ''; if (!j || !j.ok) toast(updErr(j ? j.error : '?'), true); else updAsk(j); }).catch(function () { find.disabled = btn.disabled = false; info.textContent = ''; toast(x.t('offline'), true); });
          } });
          info.appendChild(get);
        }).catch(function () { find.disabled = false; info.textContent = ''; toast(x.t('offline'), true); });
      } });
      return [h('div', { class: 'row', style: 'margin-top:6px' }, [find, btn]), info, h('div', { class: 'hint', text: L('Die Suche fragt GitHub nur auf Knopfdruck und braucht Internet. Ohne Internet die neue Version als ZIP-Datei auswählen. Buttons, Einstellungen und Audiodateien bleiben erhalten. Angenommen werden nur unterschriebene Pakete.', 'The check asks GitHub only on click and needs internet access. Without internet choose the new version as a ZIP file. Buttons, settings and audio files are kept. Only signed packages are accepted.') })];
    }
    function updAsk(j) {
      var go = h('button', { type: 'button', class: 'btn act', text: L('Jetzt installieren', 'Install now') });
      var box = layer([h('h2', { text: L('Update installieren?', 'Install update?') }),
        h('table', { class: 'itbl' }, [h('tbody', {}, [h('tr', {}, [h('td', { text: L('Installiert', 'Installed') }), h('td', { text: j.current })]), h('tr', {}, [h('td', { text: L('Neu', 'New') }), h('td', {}, [h('b', { text: j.version })])])])]),
        j.direction === 'older' ? h('div', { class: 'note', text: L('Achtung: Das ist eine ältere Version.', 'Careful: this is an older version.') }) : null,
        j.direction === 'same' ? h('div', { class: 'note info', text: L('Diese Version ist schon installiert. Sie wird noch einmal installiert.', 'This version is already installed. It will be installed again.') }) : null,
        j.packages && j.packages.length ? h('div', { class: 'note', text: L('Diese Version braucht zusätzliche Programme. Der Raspberry Pi muss dafür Internet haben: ', 'This version needs additional software. The Raspberry Pi needs internet access: ') + j.packages.join(', ') }) : null,
        h('p', { text: L('Der Player ist etwa eine Minute nicht erreichbar und startet dann neu. Startet die neue Version nicht, kommt die alte von selbst zurück. Bitte so lange den Strom nicht trennen.', 'The player is unavailable for about a minute and then restarts. If the new version does not start, the old one returns by itself. Do not unplug the power meanwhile.') }),
        h('div', { class: 'actions' }, [h('button', { type: 'button', class: 'btn', text: x.t('cancel'), onclick: function () { box.remove(); } }), go])]);
      go.addEventListener('click', function () {
        go.disabled = true;
        post('/api/pi/update/install', {}).then(function (r) { if (!r || !r.ok) { go.disabled = false; toast(updErr(r && r.error), true); return; } updWait(j.version); }).catch(function () { go.disabled = false; toast(x.t('offline'), true); });
      });
    }
    var updating = false;
    function updWait(to) {
      if (updating) return;
      updating = true;
      var t0 = Date.now(), txt = h('p', {});
      layer([h('h2', { text: L('Update läuft …', 'Updating …') }), h('div', { class: 'updspin', 'aria-hidden': 'true' }), txt, h('p', { class: 'hint', text: L('Die Seite lädt sich danach von selbst neu. Strom bitte nicht trennen.', 'The page reloads by itself afterwards. Do not unplug the power.') })]);
      setInterval(function () { txt.textContent = (to ? 'Version ' + to + ' · ' : '') + Math.round((Date.now() - t0) / 1000) + ' s'; }, 500);
      (function look() {
        setTimeout(function () {
          fetch('/api/pi', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) { if (j.update && j.update.state !== 'running') location.reload(); else look(); }).catch(look);
        }, 2000);
      })();
    }
    // Ergebnis nach dem Neuladen einmal melden; laeuft gerade ein Update, zeigen das alle Seiten
    function updPoll() {
      var u = st.update;
      if (!u || updating) return; // laeuft das Update noch auf dieser Seite, meldet die neu geladene Seite das Ergebnis
      if (u.state === 'running') { updWait(u.to); return; }
      var k = 'wvt.update', seen = '';
      try { seen = localStorage.getItem(k) || ''; } catch (e) { /* ok */ }
      if (seen === String(u.at)) return;
      try { localStorage.setItem(k, String(u.at)); } catch (e) { return; }
      if (Date.now() - u.at > 30 * 60000) return;
      if (u.state === 'ok') { toast(L('Update fertig: Version ', 'Update finished: version ') + u.to); return; }
      var box = layer([h('h2', { text: L('Das Update hat nicht geklappt', 'The update did not work') }), h('p', { text: L('Version ', 'Version ') + (u.to || '?') + L(' ließ sich nicht installieren. Es läuft weiter Version ', ' could not be installed. Still running version ') + st.version + L('. Buttons und Dateien sind unverändert.', '. Buttons and files are unchanged.') }),
        h('p', { class: 'hint', text: L('Für die Fehlersuche bitte unter System das Protokoll speichern.', 'For troubleshooting please save the log under System.') }), h('div', { class: 'actions' }, [h('button', { type: 'button', class: 'btn act', text: x.t('close'), onclick: function () { box.remove(); } })])]);
    }

    // ---------- Reiter Stream Deck ----------
    function deckTab(card, field) {
      var info = h('div', {}), pan = h('input', { type: 'checkbox' }), br = h('input', { type: 'range', min: '5', max: '100', step: '5' }), key = '', hold = false;
      var save = function (o) { return post('/api/pi/deck', o).catch(function () { toast(x.t('offline'), true); }); };
      pan.addEventListener('change', function () { save({ panic: pan.checked }); });
      br.addEventListener('input', function () { hold = true; });
      br.addEventListener('change', function () { save({ bright: Number(br.value) }).then(function () { hold = false; }); });
      live(info, function () {
        var d = st.deck, k = JSON.stringify(d);
        if (k === key) return;
        key = k;
        pan.checked = d.panic;
        if (!hold) br.value = d.bright;
        info.textContent = '';
        if (!d.list.length) info.appendChild(h('div', { class: 'hint', text: L('Kein Stream Deck angeschlossen. Es wird beim Einstecken von selbst erkannt.', 'No Stream Deck connected. It is detected automatically when plugged in.') }));
        d.list.forEach(function (e) { info.appendChild(h('div', { class: e.ok ? 'note info' : 'note', text: e.ok ? L('Verbunden: ', 'Connected: ') + e.name + ' (' + e.keys + L(' Tasten)', ' keys)') : e.name + ': ' + (e.err === 'model' ? L('Dieses Modell wird nicht unterstützt.', 'This model is not supported.') : L('Lässt sich nicht öffnen. Bitte aus- und wieder einstecken.', 'Cannot be opened. Please unplug and reconnect.')) })); });
      });
      function tbl(rows) { return h('table', { class: 'itbl' }, [h('tbody', {}, rows.map(function (r) { return h('tr', {}, r.map(function (c) { return h('td', { text: c }); })); }))]); }
      return [card('Stream Deck', L('Direkt am USB-Anschluss des Raspberry Pi. Unterstützt werden Elgato Stream Deck mit 32 Tasten und Stream Deck +.', 'Connected directly to the Raspberry Pi by USB. Supports Elgato Stream Deck with 32 keys and Stream Deck +.'), [info,
        h('label', { class: 'check' }, [pan, h('span', { text: L('Panic-Taste anzeigen', 'Show panic key') })]), h('div', { class: 'hint', text: L('Stoppt sofort beim Drücken alles, ohne Ausblenden. Ausgeschaltet liegt dort ein weiterer Jingle.', 'Stops everything immediately when pressed. When off, one more jingle uses this key.') }),
        field(L('Helligkeit', 'Brightness'), br)]),
      card(L('Belegung', 'Layout'), L('Die Jingles erscheinen in der Reihenfolge der Bank, leere Felder werden übersprungen. Das Stream Deck blättert unabhängig von den Browsern.', 'Jingles appear in bank order, empty cells are skipped. The Stream Deck pages independently of the browsers.'), [tbl([
        [L('32 Tasten', '32 keys'), L('28 Jingles, Zurück, Weiter, Stop all, Panic', '28 jingles, back, next, stop all, panic')],
        ['Stream Deck +', L('7 Jingles, Panic', '7 jingles, panic')],
        [L('Regler 1', 'Dial 1'), L('Master-Lautstärke, drücken: Stop all', 'Master volume, press: stop all')],
        [L('Regler 2', 'Dial 2'), L('Playlist-Lautstärke, drücken: Start/Pause', 'Playlist volume, press: play/pause')],
        [L('Regler 3', 'Dial 3'), L('Seite blättern', 'Change page')],
        [L('Regler 4', 'Dial 4'), L('Bank wechseln', 'Change bank')]])]),
      h('div', { class: 'hint', text: L('Elgato und Stream Deck sind Marken ihrer Inhaber. Dieser Player ist kein Produkt von Elgato.', 'Elgato and Stream Deck are trademarks of their owners. This player is not a product of Elgato.') })];
    }

    // Klappbare Karte; was offen ist, merkt sich der Browser
    function fold(key, title, open, kids) {
      var mem = {};
      try { mem = JSON.parse(localStorage.getItem('wvt.pi.fold') || '{}') || {}; } catch (e) { /* ok */ }
      var sum = h('span', { class: 'sum' }), head = h('summary', {}, [h('h3', { text: title }), sum]), d = h('details', { class: 'card fold' }, [head, h('div', { class: 'foldin' }, kids)]);
      d.open = key in mem ? !!mem[key] : open;
      head.addEventListener('click', function () {
        setTimeout(function () { try { var m = JSON.parse(localStorage.getItem('wvt.pi.fold') || '{}') || {}; m[key] = d.open; localStorage.setItem('wvt.pi.fold', JSON.stringify(m)); } catch (e) { /* ok */ } }, 0);
      });
      d._sum = function (text, cls) { if (sum.textContent !== text) sum.textContent = text; sum.className = 'sum' + (cls ? ' ' + cls : ''); };
      return d;
    }
    // Kleiner Verlauf: Durchschnitt orange, Hoechstwert blau, feste Skala 0 bis 100 %
    function graph(title) {
      var NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), now = h('span', {}), small = h('small', {});
      svg.setAttribute('viewBox', '0 0 100 34'); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('role', 'img');
      var lines = ['max', 'avg'].map(function (c) { var l = document.createElementNS(NS, 'polyline'); l.setAttribute('class', c); svg.appendChild(l); return l; });
      var el = h('div', { class: 'graph' }, [h('div', {}, [h('span', { text: title }), now]), svg, small]);
      el._set = function (cur, d, keep) {
        now.textContent = cur + ' %';
        small.textContent = 'Ø ' + d.avg + ' % · max. ' + d.max + ' %';
        svg.setAttribute('aria-label', title + ': ' + small.textContent);
        var n = d.points.length, step = 100 / (keep - 1);
        lines.forEach(function (l, i) {
          var p = d.points.map(function (v, k) { return (100 - (n - 1 - k) * step).toFixed(1) + ',' + (33 - 0.32 * Math.min(100, v[1 - i])).toFixed(1); });
          if (n === 1) p.unshift((100 - step / 2).toFixed(1) + ',' + p[0].split(',')[1]);
          l.setAttribute('points', p.join(' '));
        });
      };
      return el;
    }

    function systemTab(card, field) {
      var warn = h('div', {}), hw = h('tbody', {}), au = h('tbody', {}), sw = h('tbody', {}), dv = h('tbody', {});
      var gc = graph(L('Prozessor', 'CPU')), gm = graph(L('Arbeitsspeicher', 'Memory'));
      function kv(b) { return h('table', { class: 'itbl kv' }, [b]); }
      function sub(text) { return h('div', { class: 'subh', text: text }); }
      var fHw = fold('hw', 'Hardware', true, [warn, h('div', { class: 'graphs' }, [gc, gm]),
        h('div', { class: 'glegend' }, [h('i', {}), h('span', { text: L('Durchschnitt', 'Average') }), h('i', {}), h('span', { text: L('Höchstwert', 'Maximum') + ' · ' + L('letzte 5 Minuten', 'last 5 minutes') })]),
        kv(hw), sub(L('Ton und Bedienung', 'Sound and control')), kv(au)]);
      var fNet = fold('net', L('Netzwerk', 'Network'), true, netBody(field));
      var fSw = fold('sw', 'Software', false, [kv(sw), sub(L('Update für den Jingle Player', 'Jingle Player update'))].concat(updBody()));
      var fDv = fold('dev', L('Gerät', 'Device'), false, [kv(dv), sub(L('Neustart und Ausschalten', 'Restart and shutdown')), actions([
          { a: 'restart', text: L('Player neu starten', 'Restart player'), ask: L('Den Player neu starten?', 'Restart the player?'), more: L('Der laufende Ton stoppt.', 'Playing sound stops.'), yes: L('Neu starten', 'Restart'), wait: L('Der Player startet neu …', 'The player is restarting …') },
          { a: 'reboot', text: L('Raspberry Pi neu starten', 'Reboot Raspberry Pi'), ask: L('Den Raspberry Pi neu starten?', 'Reboot the Raspberry Pi?'), more: L('Der laufende Ton stoppt.', 'Playing sound stops.'), yes: L('Neu starten', 'Reboot'), wait: L('Der Raspberry Pi startet neu …', 'The Raspberry Pi is rebooting …') },
          offAction()
        ]), h('div', { class: 'hint', text: L('Der laufende Ton stoppt dabei. Vor dem Trennen vom Strom immer herunterfahren.', 'Playing sound stops. Always shut down before unplugging.') })]);
      var fLog = fold('log', L('Protokoll', 'Log'), false, [h('div', { class: 'hint', text: L('Für die Fehlersuche. Enthält Systemzustand, Meldungen und Dateinamen.', 'For troubleshooting. Contains system status, messages and file names.') }),
        h('div', { class: 'row', style: 'margin-top:8px' }, [h('a', { class: 'btn', style: 'text-decoration:none', href: '/api/pi/log', text: L('Protokoll speichern', 'Save log') })])]);
      var wkey = '';
      live(hw, function () {
        var a = st.audio, th = st.throttle, W = st.warnings;
        warn.textContent = '';
        W.forEach(function (k) { warn.appendChild(h('div', { class: 'note', text: WARN[k] ? WARN[k]() : k })); });
        if (!W.length) warn.appendChild(h('div', { class: 'okbox', text: L('Alles in Ordnung.', 'Everything is fine.') }));
        fHw._sum(W.length ? L('Bitte prüfen', 'Please check') : L('Alles in Ordnung', 'Everything is fine'), W.length ? 'bad' : 'ok');
        if (W.join() !== wkey) { wkey = W.join(); if (wkey) fHw.open = true; }
        gc._set(st.cpu, st.hist.cpu, st.hist.keep);
        gm._set(st.mem.total ? Math.round(100 * (1 - st.mem.free / st.mem.total)) : 0, st.hist.mem, st.hist.keep);
        hw.textContent = ''; au.textContent = ''; sw.textContent = ''; dv.textContent = '';
        row(hw, L('Temperatur', 'Temperature'), st.temp == null ? '–' : x.fmtN(st.temp) + ' °C', st.temp >= 80);
        if (th) {
          row(hw, L('Stromversorgung', 'Power supply'), th.undervolt ? L('zu schwach', 'too weak') : th.wasUndervolt ? L('war seit dem Einschalten zeitweise zu schwach', 'was too weak at times since power-on') : L('in Ordnung', 'fine'), th.undervolt || th.wasUndervolt);
          var slow = th.throttled || th.hot || th.capped, was = th.wasThrottled || th.wasHot || th.wasCapped;
          if (slow || was) row(hw, L('Gedrosselt', 'Throttled'), slow ? L('ja, jetzt', 'yes, now') : L('jetzt nicht, aber seit dem Einschalten aufgetreten', 'not now, but occurred since power-on'), true);
        }
        if (st.disk) row(hw, L('Speicherkarte frei', 'Free card space'), gb(st.disk.free) + L(' von ', ' of ') + gb(st.disk.total), W.indexOf('disk') >= 0);
        if (st.sd) row(hw, L('Speicherkarte', 'Memory card'), st.sd === 'ro' ? L('nur noch lesbar', 'read-only') : L('meldet Fehler', 'reports errors'), true);
        row(au, L('Soundkarte', 'Sound card'), a.ok ? a.current || '–' : L('nicht bereit', 'not ready'), !a.ok);
        if (a.format) row(au, L('Tonformat', 'Audio format'), x.fmtN(a.format.rate / 1000) + ' kHz' + (a.format.bits ? ', ' + a.format.bits + L(' Bit', ' bit') : ''));
        row(au, L('Dropouts seit Start', 'Dropouts since start'), String(a.xruns + a.starved), a.xruns + a.starved > 0);
        row(au, 'Stream Deck', st.deck.list.filter(function (d) { return d.ok; }).map(function (d) { return d.name; }).join(', ') || L('nicht angeschlossen', 'not connected'));
        if (a.decoding) row(au, L('Dateien werden eingelesen', 'Files being prepared'), String(a.decoding));
        row(sw, 'Jingle Player', st.version);
        row(sw, st.os.name, st.os.version + ', ' + st.os.bits + L(' Bit', ' bit'));
        fSw._sum('Player ' + st.version);
        var mod = st.model.replace(/ Rev [\d.]+$/, '');
        if (mod) row(dv, L('Modell', 'Model'), mod);
        row(dv, L('Eingeschaltet seit', 'Powered on for'), dur(st.uptime));
        row(dv, L('Player läuft seit', 'Player running for'), dur(st.up));
        fDv._sum(mod.replace(/ Model .*$/, ''));
        fNet._sum(st.net.length ? st.net[0].address : L('nicht verbunden', 'not connected'));
      });
      return [fHw, fNet, fSw, fDv, fLog, h('div', { class: 'hint', text: 'Raspberry Pi is a trademark of Raspberry Pi Ltd.' })];
    }

    // ---------- Vorhoeren im Browser ----------
    // Der Ton kommt stueckweise als PCM und wird lueckenlos aneinandergehaengt; so beginnt er sofort, auch bei langen Dateien.
    var RATE = 48000, ctx = null, run = 0, aud = { id: '', pos: 0, dur: 0, playing: false };
    function stopAud() {
      run++;
      aud.playing = false;
      if (ctx) { var c = ctx; ctx = null; c.close().catch(function () {}); }
      return Promise.resolve({ ok: true });
    }
    function audition(o) {
      stopAud();
      var me = ++run, p = o.params, id = o.id, b = S.cfg.buttons[id], inf = S.rt.loaded[id];
      if (!b || !inf || !inf.ok) return Promise.resolve({ ok: false });
      var F = function (s) { return Math.round((s || 0) * RATE); };
      var total = F(inf.dur), hi = p.hi > 0 ? Math.min(total, F(p.hi)) : total, ls = F(p.loopStart), le = Math.min(F(p.loopEnd), hi), looping = le > ls + 2400;
      var pos = F(p.from), segs = [], timer = null;
      if (looping && pos >= le) looping = false;
      ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: RATE });
      var g = ctx.createGain(), at = 0, first = true, C = ctx;
      g.gain.value = Math.pow(10, (b.gainDb || 0) / 20);
      g.connect(C.destination);
      C.resume();
      aud = { id: id, pos: p.from, dur: inf.dur, playing: true };
      function fail() { if (me === run) { stopAud(); if (S.hook) S.hook(); toast(L('Vorhören nicht möglich.', 'Preview not possible.'), true); } }
      function more() {
        if (me !== run) return;
        if (pos >= hi) return;
        var ahead = at - C.currentTime;
        if (!first && ahead > 6) return void setTimeout(more, 500);
        var end = looping ? le : hi, n = Math.min(first ? RATE : RATE * 4, end - pos), a = pos;
        fetch('/api/pi/pcm?id=' + encodeURIComponent(id) + '&from=' + a + '&n=' + n).then(function (r) { if (!r.ok) throw 0; return r.arrayBuffer(); }).then(function (ab) {
          if (me !== run) return;
          var d = new Int16Array(ab), k = d.length >> 1;
          if (!k) return fail();
          var buf = C.createBuffer(2, k, RATE), l = buf.getChannelData(0), r = buf.getChannelData(1);
          for (var i = 0; i < k; i++) { l[i] = d[i * 2] / 16384; r[i] = d[i * 2 + 1] / 16384; }
          var s = C.createBufferSource();
          s.buffer = buf; s.connect(g);
          if (first || at < C.currentTime + 0.01) at = C.currentTime + 0.06;
          at = Math.round(at * RATE) / RATE;
          s.start(at);
          segs.push({ t: at, a: a, n: k });
          at += k / RATE; first = false;
          pos = a + k;
          if (looping && pos >= le) pos = ls;
          more();
        }).catch(fail);
      }
      more();
      timer = setInterval(function () {
        if (me !== run) return clearInterval(timer);
        var now = C.currentTime;
        while (segs.length > 1 && segs[1].t <= now) segs.shift();
        if (segs[0] && now >= segs[0].t) aud.pos = (segs[0].a + Math.min(segs[0].n, (now - segs[0].t) * RATE)) / RATE;
        if (!first && pos >= hi && now >= at) { clearInterval(timer); stopAud(); }
        if (S.hook) S.hook();
      }, 60);
      return Promise.resolve({ ok: true });
    }

    // ---------- Sicherung ----------
    function exportConfig(withAudio) {
      var a = h('a', { href: '/api/pi/backup?audio=' + (withAudio ? '1' : '0') });
      a.setAttribute('download', '');
      document.body.appendChild(a); a.click(); a.remove();
      toast(L('Die Sicherung wird erstellt, der Download startet gleich.', 'The backup is being created, the download will start shortly.'));
      return Promise.resolve({ canceled: true }); // keine weitere Meldung
    }
    function importConfig() {
      return new Promise(function (done) {
        var i = h('input', { type: 'file' });
        i.addEventListener('change', function () {
          var f = i.files && i.files[0];
          if (!f) return done(null);
          if (!/\.wvtjp$/i.test(f.name)) return done({ ok: false, error: L('Das ist keine Sicherung (.wvtjp).', 'This is not a backup (.wvtjp).') });
          if (!window.confirm(L('Alle Buttons, Bänke, Playlists und Einstellungen werden durch die Sicherung ersetzt. Laufender Ton stoppt. Fortfahren?', 'All buttons, banks, playlists and settings will be replaced by the backup. Playing sound stops. Continue?'))) return done(null);
          var r = new XMLHttpRequest();
          r.open('POST', '/api/pi/restore?name=' + encodeURIComponent(f.name));
          r.upload.onprogress = function (e) { if (e.lengthComputable) toast(e.loaded < e.total ? L('Sicherung wird übertragen: ', 'Uploading backup: ') + Math.round(100 * e.loaded / e.total) + ' %' : L('Sicherung wird entpackt …', 'Unpacking backup …')); };
          r.onload = function () {
            var j = null;
            try { j = JSON.parse(r.responseText); } catch (e) { /* unten */ }
            if (j && !j.ok) j.error = j.error === 'format' ? L('Das ist keine gültige Sicherung.', 'This is not a valid backup.') : j.error === 'too-new' ? L('Die Sicherung stammt aus einer neueren Version.', 'The backup was made by a newer version.') : L('Laden fehlgeschlagen: ', 'Loading failed: ') + j.error;
            done(j || { ok: false });
          };
          r.onerror = function () { done({ ok: false, error: x.t('offline') }); };
          r.send(f);
        });
        i.click();
      });
    }
    function relink() { return post('/api/pi/relink', {}).catch(function () { return { ok: false }; }); }

    return {
      L: L, outputTab: outputTab, deckTab: deckTab, systemTab: systemTab, powerCard: powerCard, exportConfig: exportConfig, importConfig: importConfig, relink: relink,
      outLabel: function () { return st ? (st.audio.ok ? st.audio.current || '–' : L('Kein Ton', 'No sound')) : '…'; },
      // Vorhoeren im Browser oder am Pi, je nach Einstellung
      audition: function (o, op) {
        if (o.op !== 'audition') { stopAud(); if (!remote) return Promise.resolve({ ok: true }); remote = false; return op(o); }
        remote = !!(st && st.audio.preview !== 'browser');
        if (!remote) return audition(o);
        stopAud();
        return op(o);
      },
      aud: function (r) { return remote ? r : aud; }
    };
  };
})();
