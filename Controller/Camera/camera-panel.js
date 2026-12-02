// Kamera-Tracking im Robot Studio (07 · robot-control-podest.html)
// Zeigt die beiden Kameras des dual_tracker.py im ausklappbaren Seitenpanel,
// gleicht Kamera und 3D-Modell ab und kann den Arm der Kamera folgen lassen.
//
// Achsen im Studio:  X = vor/zurück · Y = links/rechts (rechts = +Y) · Z = hoch
//   Kamera Seite  -> horizontal = X, vertikal = Z
//   Kamera Vorne  -> horizontal = Y, vertikal = Z
(() => {
  'use strict';
  const API = 'http://localhost:8001';
  const host = document.getElementById('cam-panel');
  if (!host) return;

  const CAMS = { side: { label: 'Seite', axes: 'X + Z', armAxis: 0 },
                 front: { label: 'Vorne', axes: 'Y + Z', armAxis: 1 } };
  const store = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem('robot-cam-' + k)); return v == null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('robot-cam-' + k, JSON.stringify(v)); } catch (e) {} },
  };

  // ---------- Aussehen ----------
  const css = document.createElement('style');
  css.textContent = `
  .cam-panel{border-bottom:1px solid var(--line);padding-bottom:18px;margin-bottom:18px}
  .cam-panel .cp-views{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px}
  .cam-panel figure{margin:0;min-width:0}
  .cam-panel .cp-img{position:relative;aspect-ratio:4/3;border-radius:7px;overflow:hidden;background:#1a1a1a;border:1px solid var(--line)}
  .cam-panel .cp-img img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:none}
  .cam-panel .on .cp-img img{display:block}
  .cam-panel .cp-ph{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:6px;color:#8a8a8a;font-size:10px;line-height:1.4}
  .cam-panel .on .cp-ph{display:none}
  .cam-panel .cp-badge{position:absolute;left:6px;top:6px;font-size:9px;letter-spacing:.04em;padding:2px 6px;border-radius:4px;background:#000a;color:#fff}
  .cam-panel .cp-dot{position:absolute;right:6px;top:7px;width:8px;height:8px;border-radius:50%;background:#777}
  .cam-panel .on.found .cp-dot{background:var(--green)}
  .cam-panel .on:not(.found) .cp-dot{background:var(--red)}
  .cam-panel figcaption{font-size:10px;color:var(--muted);margin:5px 0 4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .cam-panel .cp-ctrl{display:flex;gap:4px}
  .cam-panel select,.cam-panel input[type=number]{min-width:0;flex:1;font:inherit;font-size:10px;padding:5px;border:1px solid var(--line);border-radius:6px;background:transparent;color:inherit}
  .cam-panel input[type=number]{width:100%;flex:none}
  .cam-panel button{font-size:10px;padding:6px 8px;width:auto;height:auto;border-radius:6px;flex:none}
  .cam-panel button.cp-on{background:var(--ink);color:var(--bg);border-color:var(--ink)}
  .cam-panel .cp-mini{display:flex;align-items:center;gap:6px;font-size:10px;color:var(--muted);margin-top:5px}
  .cam-panel .cp-mini input[type=checkbox]{margin:0}
  .cam-panel .cp-row{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:10px}
  .cam-panel .cp-row a{font-size:10px;color:var(--muted)}
  .cam-panel .cp-status{font-size:10px;line-height:1.6;margin-top:6px;color:var(--muted)}
  .cam-panel .cp-status.bad{color:var(--red)}
  .cam-panel .cp-step{font-size:10px;letter-spacing:.06em;color:var(--muted);margin:16px 0 0;text-transform:uppercase}
  .cam-panel .cp-read{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:8px;font-variant-numeric:tabular-nums}
  .cam-panel .cp-read div{border:1px solid var(--line);border-radius:7px;padding:6px 8px;font-size:13px}
  .cam-panel .cp-read small{display:block;font-size:9px;color:var(--muted)}
  .cam-panel .check{margin-top:10px}
  `;
  document.head.appendChild(css);

  // ---------- Aufbau ----------
  const camHTML = (cam) => `
    <figure data-cam="${cam}">
      <div class="cp-img"><img alt="Livebild Kamera ${CAMS[cam].label}"><span class="cp-ph">nicht verbunden</span>
        <span class="cp-badge">${CAMS[cam].label.toUpperCase()}</span><span class="cp-dot"></span></div>
      <figcaption>${CAMS[cam].axes} · <span data-r="info">–</span></figcaption>
      <div class="cp-ctrl"><select data-r="pick" aria-label="Kamera ${CAMS[cam].label} auswählen"><option value="">–</option></select>
        <button data-r="conn">An</button></div>
      <label class="cp-mini">mm/px <input type="number" data-r="scale" min="0" step="0.01" placeholder="0" aria-label="Millimeter pro Pixel Kamera ${CAMS[cam].label}"></label>
      <label class="cp-mini"><input type="checkbox" data-r="invert"> Richtung umkehren</label>
    </figure>`;
  host.innerHTML = `
    <h3>Kameras <small>TRACKING</small></h3>
    <div class="cp-status" data-r="status">Verbinde mit Tracker …</div>
    <div class="cp-views">${camHTML('side')}${camHTML('front')}</div>
    <div class="cp-row"><button data-r="scan">Kameras suchen</button><a href="${API}" target="_blank" rel="noopener">Farbfilter einstellen ↗</a></div>

    <div class="cp-step">Abgleich Kamera ↔ Modell</div>
    <div class="cp-row"><button data-r="calib">1 · Abgleichen</button><button data-r="measure">2 · Maßstab messen</button></div>

    <div class="cp-step">Gemessene Greiferposition</div>
    <div class="cp-read"><div><small class="x">X · vor/zurück</small><span data-r="mx">–</span></div>
      <div><small class="y">Y · links/rechts</small><span data-r="my">–</span></div>
      <div><small class="z">Z · Höhe</small><span data-r="mz">–</span></div></div>
    <div class="cp-status" data-r="diff"></div>
    <div class="cp-row"><button data-r="apply">Position übernehmen</button></div>
    <label class="check"><input type="checkbox" data-r="follow"> Arm folgt Kamera</label>
    <div class="small-note" data-r="note">Grüne Markierung am Greifer anbringen. 1 · Arm und Modell in dieselbe Pose bringen, dann „Abgleichen“. 2 · Arm mindestens 3 cm schräg bewegen (vor/zurück, seitlich und hoch zugleich) und „Maßstab messen“.</div>`;

  const r = (name, root = host) => root.querySelector(`[data-r="${name}"]`);
  const ui = {};
  for (const cam of Object.keys(CAMS)) {
    const fig = host.querySelector(`figure[data-cam="${cam}"]`);
    ui[cam] = { fig, img: fig.querySelector('img'), info: r('info', fig), pick: r('pick', fig),
                conn: r('conn', fig), scale: r('scale', fig), invert: r('invert', fig), streaming: false, busy: false };
  }

  const post = (path, body) => fetch(API + path, { method: 'POST', body: JSON.stringify(body) }).then((res) => res.json());
  const note = (text) => { r('note').textContent = text; };
  const fmt = (v) => (v == null || !Number.isFinite(v) ? '–' : Math.round(v) + ' mm');

  // ---------- Verbindung zum 3D-Modell ----------
  function modelTip() {
    try { return geometry(pose).points[3].slice(); } catch (e) { return null; }
  }
  function armLocked() {
    try {
      if (paused) return 'Bewegung pausiert.';
      if (connected && (!ready || !positionSynced)) return 'Zuerst oben „An Roboterposition anpassen“ drücken.';
    } catch (e) {}
    return '';
  }
  function moveArm(p) {
    try { setGoal(p); return true; } catch (e) { note('Arm konnte nicht bewegt werden: ' + e.message); return false; }
  }

  // ---------- Zustand ----------
  let state = null, online = null, scanned = false, lastSent = null;
  let calib = store.get('calib', null); // { ref:[x,y,z], side:[px,py], front:[px,py] }

  const camInfo = (cam) => state && state.cams[cam];
  const isCalibrated = () => calib && state &&
    Object.keys(CAMS).every((c) => camInfo(c).settings.origin_x != null);
  const hasScale = () => state && Object.keys(CAMS).every((c) => camInfo(c).settings.mm_per_px > 0);

  // Kamera-Messung -> Studio-Koordinaten
  function measured() {
    if (!state || !isCalibrated() || !hasScale()) return null;
    const p = state.position;
    if (!p.valid) return null;
    // p.y = horizontal Kamera Seite, p.x = horizontal Kamera Vorne
    return [calib.ref[0] + p.y, calib.ref[1] + p.x, calib.ref[2] + p.z];
  }

  // ---------- Kameras ----------
  async function scan() {
    const b = r('scan');
    b.disabled = true; b.textContent = 'Suche …';
    try {
      const res = await post('/scan', {});
      if (!res.ok) throw new Error(res.error);
      const list = res.cameras;
      const saved = store.get('picks', {});
      for (const [cam, u] of Object.entries(ui)) {
        const keep = u.pick.value || (saved[cam] != null ? String(saved[cam]) : '');
        u.pick.innerHTML = '<option value="">–</option>' + list.map((c) => `<option value="${c.index}">Kamera ${c.index}</option>`).join('');
        if ([...u.pick.options].some((o) => o.value === keep)) u.pick.value = keep;
      }
      const free = list.filter((c) => !c.in_use).map((c) => String(c.index));
      if (!ui.side.pick.value && free[0]) ui.side.pick.value = free[0];
      if (!ui.front.pick.value && free[1] && free[1] !== ui.side.pick.value) ui.front.pick.value = free[1];
      note(list.length ? `${list.length} Kamera(s) gefunden. Pro Ansicht eine wählen und „An“ drücken.`
                       : 'Keine Kamera gefunden. Angeschlossen? Kamerazugriff für Terminal erlaubt?');
      scanned = true;
    } catch (e) {
      note('Kamerasuche fehlgeschlagen: ' + e.message);
    }
    b.disabled = false; b.textContent = 'Neu suchen';
  }

  async function toggleCam(cam) {
    const u = ui[cam], info = camInfo(cam);
    if (!state) return;
    const on = info && info.ok;
    if (!on && u.pick.value === '') { note(`Kamera ${CAMS[cam].label}: zuerst eine Kamera auswählen (ggf. „Kameras suchen“).`); return; }
    u.busy = true; u.conn.disabled = true; u.conn.textContent = '…';
    try {
      const res = await post(on ? '/disconnect' : '/connect', { cam, index: +u.pick.value });
      if (!res.ok) note(`Kamera ${CAMS[cam].label}: ${res.error}`);
      else if (!on) { const picks = store.get('picks', {}); picks[cam] = +u.pick.value; store.set('picks', picks); }
    } catch (e) { note('Tracker nicht erreichbar.'); }
    u.busy = false; u.conn.disabled = false;
  }

  // ---------- Abgleich ----------
  async function calibrate() {
    if (!state) return;
    const missing = Object.keys(CAMS).filter((c) => !camInfo(c).found);
    if (missing.length) { note('Greifer wird nicht erkannt in: ' + missing.map((c) => CAMS[c].label).join(', ') + '. Grüne Markierung sichtbar?'); return; }
    const tip = modelTip();
    if (!tip) { note('Modellposition nicht lesbar.'); return; }
    await Promise.all(Object.keys(CAMS).map((cam) => post('/origin', { cam })));
    calib = { ref: tip, side: camInfo('side').pixel, front: camInfo('front').pixel };
    store.set('calib', calib);
    r('follow').checked = false;
    note(hasScale()
      ? 'Abgeglichen. Die aktuelle Modellposition ist jetzt der Kamera-Nullpunkt.'
      : 'Abgeglichen. Jetzt den Arm mindestens 3 cm schräg bewegen (Modell bewegt sich mit) und „2 · Maßstab messen“.');
  }

  // Maßstab (mm/px) und Richtung aus einer bekannten Bewegung des Arms bestimmen
  async function measureScale() {
    if (!state || !calib) { note('Zuerst „1 · Abgleichen“.'); return; }
    const tip = modelTip();
    const d = tip.map((v, i) => v - calib.ref[i]);
    const results = [];
    for (const cam of Object.keys(CAMS)) {
      const info = camInfo(cam);
      if (!info.found || !calib[cam]) { note(`Kamera ${CAMS[cam].label} sieht den Greifer nicht.`); return; }
      const dh = info.pixel[0] - calib[cam][0];
      const dv = info.pixel[1] - calib[cam][1];
      const armH = d[CAMS[cam].armAxis];
      const armMove = Math.hypot(armH, d[2]);
      const pixMove = Math.hypot(dh, dv);
      if (armMove < 25 || pixMove < 8) { note('Bewegung zu klein: Arm mindestens 3 cm seit dem Abgleich bewegen (in beiden Ansichten sichtbar).'); return; }
      const k = Math.round((armMove / pixMove) * 1000) / 1000;
      const body = { cam, mm_per_px: k };
      if (Math.abs(armH) > 15 && Math.abs(dh) > 4) body.invert_h = Math.sign(dh) !== Math.sign(armH) ? 1 : 0;
      results.push(body);
    }
    await Promise.all(results.map((b) => post('/settings', b)));
    store.set('scale', Object.fromEntries(results.map((b) => [b.cam, b.mm_per_px])));
    note('Maßstab gemessen: ' + results.map((b) => `${CAMS[b.cam].label} ${b.mm_per_px} mm/px`).join(' · ') +
      '. Zum Prüfen den Arm bewegen: Gemessen und Modell sollten übereinstimmen.');
  }

  // ---------- Darstellung ----------
  function setStatus(text, bad) {
    const s = r('status');
    s.textContent = text;
    s.classList.toggle('bad', !!bad);
  }

  function renderOffline() {
    setStatus('Tracker läuft nicht. Im Ordner Controller › Camera „Tracker starten.command“ doppelklicken.', true);
    for (const u of Object.values(ui)) {
      u.fig.classList.remove('on', 'found');
      if (u.streaming) { u.img.removeAttribute('src'); u.streaming = false; }
      u.info.textContent = '–';
      u.conn.disabled = true;
    }
    ['mx', 'my', 'mz'].forEach((k) => (r(k).textContent = '–'));
    r('diff').textContent = '';
  }

  function render() {
    const running = Object.keys(CAMS).filter((c) => camInfo(c).ok).length;
    setStatus(running === 2 ? (state.position.valid ? 'Beide Kameras sehen den Greifer.' : 'Greifer nicht in beiden Bildern erkannt.')
                            : `Tracker verbunden · ${running} von 2 Kameras an.`, running === 2 && !state.position.valid);

    for (const [cam, u] of Object.entries(ui)) {
      const info = camInfo(cam);
      u.fig.classList.toggle('on', info.ok);
      u.fig.classList.toggle('found', info.found);
      if (info.ok && !u.streaming) { u.img.src = `${API}/video/${cam}?t=${Date.now()}`; u.streaming = true; }
      if (!info.ok && u.streaming) { u.img.removeAttribute('src'); u.streaming = false; }
      u.info.textContent = !info.ok ? (info.error ? 'Fehler' : 'aus') : info.found ? 'erkannt' : 'kein Grün';
      u.info.title = info.error || '';
      if (!u.busy) {
        u.conn.disabled = false;
        u.conn.textContent = info.ok ? 'Aus' : 'An';
        u.conn.classList.toggle('cp-on', info.ok);
      }
      u.pick.disabled = info.ok;
      if (info.ok && info.index != null && u.pick.value !== String(info.index)) {
        if (![...u.pick.options].some((o) => o.value === String(info.index))) u.pick.add(new Option('Kamera ' + info.index, info.index));
        u.pick.value = String(info.index);
      }
      if (document.activeElement !== u.scale) u.scale.value = info.settings.mm_per_px || '';
      u.invert.checked = !!info.settings.invert_h;
    }

    r('calib').disabled = running < 2;
    r('measure').disabled = running < 2 || !isCalibrated();

    const m = measured();
    ['mx', 'my', 'mz'].forEach((k, i) => (r(k).textContent = m ? fmt(m[i]) : '–'));
    const tip = modelTip();
    const diff = r('diff');
    if (m && tip) {
      const dist = Math.hypot(m[0] - tip[0], m[1] - tip[1], m[2] - tip[2]);
      diff.textContent = `Abweichung Kamera ↔ Modell: ${Math.round(dist)} mm`;
      diff.classList.toggle('bad', dist > 30);
    } else {
      diff.classList.remove('bad');
      diff.textContent = running < 2 ? '' : !isCalibrated() ? 'Noch nicht abgeglichen.' : !hasScale() ? 'Maßstab fehlt (mm/px).' : '';
    }
    r('apply').disabled = !m;
    r('follow').disabled = !isCalibrated() || !hasScale();
    if (r('follow').disabled) r('follow').checked = false;

    if (m && r('follow').checked && !armLocked()) {
      if (!lastSent || Math.hypot(...m.map((v, i) => v - lastSent[i])) > 4) {
        if (moveArm(m)) lastSent = m;
      }
    }
  }

  // Nach Neustart des Trackers gespeicherten Maßstab wiederherstellen
  async function onOnline() {
    const scale = store.get('scale', {});
    for (const cam of Object.keys(CAMS)) {
      if (!camInfo(cam).settings.mm_per_px && scale[cam]) await post('/settings', { cam, mm_per_px: scale[cam] });
    }
    const anyOn = Object.keys(CAMS).some((c) => camInfo(c).ok);
    if (!anyOn && !scanned) scan();
  }

  async function poll() {
    try {
      const res = await fetch(API + '/state', { cache: 'no-store' });
      state = await res.json();
      if (online !== true) { online = true; onOnline(); }
      render();
    } catch (e) {
      if (online !== false) { online = false; state = null; renderOffline(); }
    }
    setTimeout(poll, online ? 200 : 1500);
  }

  // ---------- Bedienelemente ----------
  r('scan').onclick = scan;
  r('calib').onclick = calibrate;
  r('measure').onclick = measureScale;
  r('apply').onclick = () => {
    const m = measured(), lock = armLocked();
    if (!m) return;
    if (lock) { note(lock); return; }
    if (moveArm(m)) { lastSent = m; note('Modell auf die gemessene Position gesetzt.'); }
  };
  r('follow').onchange = (e) => {
    lastSent = null;
    if (e.target.checked) {
      const lock = armLocked();
      note(lock || 'Arm folgt der grünen Markierung. Bei verbundenem USB fährt auch der echte Arm mit.');
    }
  };
  for (const [cam, u] of Object.entries(ui)) {
    u.conn.onclick = () => toggleCam(cam);
    u.scale.onchange = () => {
      const v = Math.max(0, +u.scale.value || 0);
      post('/settings', { cam, mm_per_px: v });
      const scale = store.get('scale', {}); scale[cam] = v; store.set('scale', scale);
    };
    u.invert.onchange = () => post('/settings', { cam, invert_h: u.invert.checked ? 1 : 0 });
  }

  renderOffline();
  poll();
})();
