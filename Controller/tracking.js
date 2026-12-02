// ---------- Kamera-Tracking: grüner Punkt = Ziel von Gelenk 4 (Roboterkopf) ----------
// Nutzt solveArm() aus app.js. Gelenk 1-3 folgen per IK, stepIk() fährt weich (max. ~60°/s) und
// schickt die geänderten Werte über "dirty" an den Roboter, sobald USB verbunden ist.
// Modellkoordinaten: x = rechts, z = hoch (Wandebene), y = Abstand von der Wand.
(() => {
  const stage = document.getElementById('viewStage');
  const tools = stage.querySelector('.tools');

  const TR = {
    on: false, stream: null, token: 0, W: 160, H: 120, sm: null, lastSeen: 0, driving: false, lastT: null,
    s: { h_min: 35, h_max: 85, s_min: 80, v_min: 50, min_area: 40 },
  };

  // --- Oberfläche ---
  const btn = document.createElement('button');
  btn.id = 'trkToggle'; btn.textContent = '📷 Tracking';
  btn.title = 'Kamera-Tracking: grüner Punkt steuert den Roboterkopf';
  tools.appendChild(btn);

  const panel = document.createElement('div');
  panel.id = 'trkPanel'; panel.hidden = true;
  panel.innerHTML = `
    <div class="trk-head">Kamera-Tracking <small>grüner Punkt</small></div>
    <select id="trkCam" aria-label="Kamera"><option value="">Standardkamera</option></select>
    <button id="trkStart" class="trk-main">Tracking starten</button>
    <canvas id="trkView" width="320" height="240" title="Ins Bild klicken, um die Zielfarbe zu übernehmen"></canvas>
    <div id="trkStatus" role="status">Aus. Grünen Gegenstand in die Kamera halten, der Roboterkopf folgt ihm. Ins Bild klicken wählt eine andere Farbe.</div>
    <label>Abstand zur Wand <span id="trkDepthV">2.2</span><input id="trkDepth" type="range" min="0.9" max="3.6" step="0.1" value="2.2"></label>
    <label>Reichweite <span id="trkScaleV">100</span> %<input id="trkScale" type="range" min="30" max="130" step="5" value="100"></label>
    <label>Glättung <span id="trkSmoothV">60</span> %<input id="trkSmooth" type="range" min="0" max="90" step="5" value="60"></label>
    <label class="trk-check"><input type="checkbox" id="trkFlip"> Links / rechts umkehren</label>
    <details><summary>Farbfilter (HSV)</summary><div id="trkHsv"></div></details>
    <div class="trk-note">Ohne USB bewegt sich nur das Modell. Mit USB folgt auch der Roboter. Es gibt hier keine Kollisionsprüfung: Arm frei halten. Geht das Ziel verloren, hält der Roboter an.</div>`;
  stage.appendChild(panel);
  const $ = id => document.getElementById(id);

  btn.onclick = () => { panel.hidden = !panel.hidden; btn.classList.toggle('live', !panel.hidden || TR.on); };
  [['trkDepth', 'trkDepthV'], ['trkScale', 'trkScaleV'], ['trkSmooth', 'trkSmoothV']]
    .forEach(([i, o]) => $(i).oninput = () => { $(o).textContent = $(i).value; });

  [['h_min', 'Farbton min', 0, 179], ['h_max', 'Farbton max', 0, 179], ['s_min', 'Sättigung min', 0, 255],
   ['v_min', 'Helligkeit min', 0, 255], ['min_area', 'Mindestgröße', 0, 1500]].forEach(([k, name, lo, hi]) => {
    const l = document.createElement('label'); l.dataset.key = k;
    l.innerHTML = `${name} <span>${TR.s[k]}</span><input type="range" min="${lo}" max="${hi}" value="${TR.s[k]}">`;
    const inp = l.querySelector('input'), out = l.querySelector('span');
    inp.oninput = () => { TR.s[k] = +inp.value; out.textContent = inp.value; };
    $('trkHsv').appendChild(l);
  });
  const setHsv = (k, v) => {
    TR.s[k] = v; const l = $('trkHsv').querySelector(`[data-key=${k}]`);
    l.querySelector('input').value = v; l.querySelector('span').textContent = v;
  };

  // --- Farberkennung (HSV im OpenCV-Format) ---
  const video = document.createElement('video'); video.muted = true; video.playsInline = true;
  const work = document.createElement('canvas'); work.width = TR.W; work.height = TR.H;
  const wctx = work.getContext('2d', { willReadFrequently: true });
  const view = $('trkView'), vctx = view.getContext('2d');
  const mask = new Uint8Array(TR.W * TR.H), seen = new Uint8Array(TR.W * TR.H), stack = new Int32Array(TR.W * TR.H);

  function hsv(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d) {
      if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
      h *= 30; if (h < 0) h += 180;
    }
    return [h, mx ? d / mx * 255 : 0, mx];
  }

  function detect() {
    const { W, H } = TR, px = wctx.getImageData(0, 0, W, H).data, { h_min, h_max, s_min, v_min, min_area } = TR.s;
    for (let i = 0; i < W * H; i++) {
      const c = hsv(px[4 * i], px[4 * i + 1], px[4 * i + 2]);
      mask[i] = c[0] >= h_min && c[0] <= h_max && c[1] >= s_min && c[2] >= v_min ? 1 : 0;
    }
    seen.fill(0);
    let best = null;
    for (let s = 0; s < W * H; s++) {
      if (!mask[s] || seen[s]) continue;
      let sp = 0, area = 0, sx = 0, sy = 0;
      stack[sp++] = s; seen[s] = 1;
      while (sp) {
        const p = stack[--sp], x = p % W, y = (p / W) | 0;
        area++; sx += x; sy += y;
        if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[sp++] = p - 1; }
        if (x < W - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[sp++] = p + 1; }
        if (y > 0 && mask[p - W] && !seen[p - W]) { seen[p - W] = 1; stack[sp++] = p - W; }
        if (y < H - 1 && mask[p + W] && !seen[p + W]) { seen[p + W] = 1; stack[sp++] = p + W; }
      }
      if (area >= min_area && (!best || area > best.area)) best = { x: sx / area, y: sy / area, area };
    }
    return best;
  }

  // Mit USB erst fahren, wenn das Board seine echte Position gemeldet hat (sonst springt es zur Modell-Startpose).
  let gotPos = false;
  const origHandleLine = handleLine;
  handleLine = line => { if (line && line.startsWith('POS ')) gotPos = true; return origHandleLine(line); };

  const status = s => { $('trkStatus').textContent = s; btn.classList.toggle('live', !panel.hidden || TR.on); };

  // Bildposition (0..1) -> Ziel für Gelenk 4 in der Wandebene
  function target(u, v) {
    const k = +$('trkScale').value / 100, R = 2.0 * k, flip = $('trkFlip').checked ? -1 : 1;
    return [(u - 0.5) * 2 * R * flip, +$('trkDepth').value, (0.5 - v) * 2 * R];
  }

  function stopDriving() {
    if (!TR.driving) return;
    TR.driving = false; TR.lastT = null;
    ikGoal = null;   // Bewegung anhalten, Gelenke bleiben, wo sie sind
  }

  function loop() {
    if (!TR.on) return;
    requestAnimationFrame(loop);
    if (video.readyState < 2) return;
    const { W, H } = TR;
    wctx.save(); wctx.scale(-1, 1); wctx.drawImage(video, -W, 0, W, H); wctx.restore();
    const hit = detect(), now = performance.now();
    vctx.drawImage(work, 0, 0, view.width, view.height);
    if (!hit) {
      if (now - TR.lastSeen > 400) { stopDriving(); TR.sm = null; status('Ziel verloren · Roboter hält.'); }
      return;
    }
    TR.lastSeen = now;
    const a = +$('trkSmooth').value / 100;
    TR.sm = TR.sm ? { x: TR.sm.x + (hit.x - TR.sm.x) * (1 - a), y: TR.sm.y + (hit.y - TR.sm.y) * (1 - a) } : { x: hit.x, y: hit.y };
    const k = view.width / W;
    vctx.strokeStyle = '#ffb347'; vctx.lineWidth = 2; vctx.beginPath(); vctx.arc(TR.sm.x * k, TR.sm.y * k, 10, 0, 7); vctx.stroke();
    vctx.fillStyle = '#f33'; vctx.beginPath(); vctx.arc(hit.x * k, hit.y * k, 3, 0, 7); vctx.fill();

    const T = target(TR.sm.x / W, TR.sm.y / H);
    if (port && !gotPos) { status('USB verbunden · warte auf die Positionsmeldung des Roboters …'); return; }
    if (!port) gotPos = false;
    status((port ? 'Roboter folgt · ' : 'Modell folgt · ') + `x ${T[0].toFixed(2)} · z ${T[2].toFixed(2)} · Abstand ${T[1].toFixed(1)}`);
    if (!TR.lastT || Math.hypot(T[0] - TR.lastT[0], T[1] - TR.lastT[1], T[2] - TR.lastT[2]) > 0.01) {
      TR.lastT = T; TR.driving = true;
      solveArm(T);
    }
  }

  view.onclick = e => {
    if (!TR.on) return;
    const r = view.getBoundingClientRect();
    const x = Math.min(TR.W - 1, Math.round((e.clientX - r.left) / r.width * TR.W));
    const y = Math.min(TR.H - 1, Math.round((e.clientY - r.top) / r.height * TR.H));
    const p = wctx.getImageData(x, y, 1, 1).data, c = hsv(p[0], p[1], p[2]);
    if (c[1] < 40) { status('Zu wenig Farbe an dieser Stelle. Bitte auf den bunten Gegenstand klicken.'); return; }
    setHsv('h_min', Math.max(0, Math.round(c[0] - 12))); setHsv('h_max', Math.min(179, Math.round(c[0] + 12)));
    setHsv('s_min', Math.max(40, Math.round(c[1] * .5))); setHsv('v_min', Math.max(30, Math.round(c[2] * .4)));
    status('Zielfarbe übernommen (Farbton ' + Math.round(c[0]) + ').');
  };

  async function listCameras() {
    try {
      const list = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput'), sel = $('trkCam'), cur = sel.value;
      sel.innerHTML = '<option value="">Standardkamera</option>' + list.map((d, i) =>
        `<option value="${d.deviceId}">${(d.label || 'Kamera ' + (i + 1)).replace(/</g, '&lt;')}</option>`).join('');
      sel.value = cur;
    } catch {}
  }

  function stop(note) {
    TR.on = false; TR.token++; stopDriving();
    if (TR.stream) { TR.stream.getTracks().forEach(t => t.stop()); TR.stream = null; }
    video.srcObject = null; TR.sm = null;
    $('trkStart').textContent = 'Tracking starten';
    vctx.clearRect(0, 0, view.width, view.height);
    status(note || 'Aus.');
  }

  $('trkStart').onclick = async () => {
    if (TR.on) { stop(); return; }
    if (!navigator.mediaDevices) { status('Kamera nur über http://localhost oder https verfügbar, nicht über file://.'); return; }
    const token = ++TR.token;
    status('Kamera wird gestartet …');
    try {
      const id = $('trkCam').value;
      const stream = await navigator.mediaDevices.getUserMedia({
        video: id ? { deviceId: { exact: id }, width: 640, height: 480 } : { width: 640, height: 480 }, audio: false });
      if (token !== TR.token) { stream.getTracks().forEach(t => t.stop()); return; }
      TR.stream = stream;
      stream.getVideoTracks()[0].addEventListener('ended', () => { if (TR.stream === stream) stop('Tracking-Kamera getrennt.'); });
      video.srcObject = stream; await video.play();
      TR.on = true; TR.lastSeen = performance.now();
      $('trkStart').textContent = 'Tracking stoppen';
      status('Tracking aktiv.'); listCameras();
      requestAnimationFrame(loop);
    } catch (e) { status('Kamerazugriff fehlgeschlagen: ' + e.message); }
  };

  addEventListener('pagehide', () => stop());
})();
