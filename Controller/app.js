// ---------- Kalibrierung (aus der Roboter-Doku, src/receiver/main.cpp) ----------
// USB-Wert 0..4095 wird linear auf den Servo-Bereich [lo, hi] abgebildet, Servo-Mitte 2048, 1 Schritt = 360/4096°.
// Modellwinkel = off + sign * Servo-Winkel (Nullpose: Oberarm senkrecht, Unterarm waagerecht, Werkzeug in Linie).
// Im Modell zeigt Winkel 0 entlang der Wandnormale, Ellbogen -90° = Unterarm im rechten Winkel.
const SERVO_DEG = 360 / 4096;
const AXES = [
  { lo: 800,  hi: 3450, off: 0,   sign: 1 },    // 1 Basis
  { lo: 900,  hi: 3200, off: 0,   sign: -1 },   // 2 Schulter (positiv = Oberarm nach vorne)
  { lo: 1000, hi: 3050, off: -90, sign: -1 },   // 3 Ellbogen (positiv = einklappen)
  { lo: 900,  hi: 3200, off: 0,   sign: -1 },   // 4 Handgelenk-Neigung (positiv = nach unten)
  { lo: 180,  hi: 3900, off: 0,   sign: 1 },    // 5 Handgelenk-Rotation
  { lo: 1230, hi: 2600, off: 0,   sign: 1 },    // 6 Greifer (0..100 % über den Servo-Bereich)
];
const servoToModel = (i, servo) => i === 5 ? (servo - AXES[5].lo) * 100 / (AXES[5].hi - AXES[5].lo)
  : AXES[i].off + AXES[i].sign * (servo - 2048) * SERVO_DEG;
const modelToServo = (i, v) => i === 5 ? AXES[5].lo + v * (AXES[5].hi - AXES[5].lo) / 100
  : 2048 + (v - AXES[i].off) * AXES[i].sign / SERVO_DEG;
// Modell-Grenzen aus den Servo-Anschlägen (Vorzeichen kann die Reihenfolge drehen)
const modelRange = i => {
  const a = servoToModel(i, AXES[i].lo), b = servoToModel(i, AXES[i].hi);
  return { min: Math.floor(Math.min(a, b) * 10) / 10, max: Math.ceil(Math.max(a, b) * 10) / 10 };
};
const rawFromServo = (i, servo) => Math.max(0, Math.min(4095, Math.round((servo - AXES[i].lo) / (AXES[i].hi - AXES[i].lo) * 4095)));
const servoFromRaw = (i, raw) => AXES[i].lo + raw / 4095 * (AXES[i].hi - AXES[i].lo);

// ---------- Modell ----------
// Gelenk 1-3 werden nicht einzeln bedient: sie folgen per inverser Kinematik,
// wenn Gelenk 4 im 3D-Modell gezogen wird. Gelenk 5 und 6 sind separat steuerbar.
const MOTORS = [
  { n: 1, name: 'Basis',        title: 'Basis (Yaw)',          color: '--c1', min: -180, max: 180, unit: '°', v: 45 },
  { n: 2, name: 'Schulter',     title: 'Schulter (Pitch)',     color: '--c2', min: -180, max: 180, unit: '°', v: -30 },
  { n: 3, name: 'Ellenbogen',   title: 'Ellenbogen (Pitch)',   color: '--c3', min: -180, max: 180, unit: '°', v: -120 },
  { n: 4, name: 'Handgelenk 1', title: 'Handgelenk 1 (Pitch)', color: '--c4', min: -180, max: 180, unit: '°', v: -15 },
  { n: 5, name: 'Handgelenk 2', title: 'Handgelenk 2 (Roll)',  color: '--c5', min: -180, max: 180, unit: '°', v: 90 },
  { n: 6, name: 'Greifer',      title: 'Greifer',              color: '--c6', min: 0,    max: 100, unit: '%', v: 25 },
];
MOTORS.forEach((m, i) => { if (i < 5) Object.assign(m, modelRange(i)); });
const DRAG_JOINT = 3;               // Gelenk 4: im 3D-Modell ziehbar, Gelenk 1-3 folgen
const SEPARATE_JOINTS = [4, 5];     // Gelenk 5 und 6: eigene Regler/Karten/Tasten
// Roboter-Mitte (Rohwert 2048 nach "H"): Oberarm waagerecht, Unterarm und Greifer hängen nach unten.
const HOME_POSE = [0, 1, 2, 3, 4, 5].map(i => Math.round(servoToModel(i, servoFromRaw(i, 2048))));   // Befehl "H" = USB-Wert 2048 auf allen Achsen
const PRESETS = {
  'Home':          HOME_POSE,                     // Oberarm waagerecht von der Wand weg, Unterarm hängt nach unten
  'Greifen':       [45, -30, -120, -15, 90, 25],
  'Ablegen':       [-60, -20, -60, 10, 0, 100],
  'Hochgestreckt': [0, 90, 0, 0, 0, 50],          // gerade an der Wand nach oben
};
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const clamp = (v, m) => Math.max(m.min, Math.min(m.max, v));
const rad = d => d * Math.PI / 180;
const deg = r => r * 180 / Math.PI;
const wrap = a => ((a + 540) % 360) - 180;

const VIEW_MODES = {
  orbital: { label: '3D-Sicht', yaw: 45, pitch: 22 },
  front: { label: 'Kamera 1', yaw: 0, pitch: 16 },
  side: { label: 'Kamera 2', yaw: 90, pitch: 18 },
};

let selected = DRAG_JOINT;
let tab = 'control';
const shown = MOTORS.map(m => m.v);   // animierte Anzeige-Werte
const HOME_VIEW = { ...VIEW_MODES.orbital };
let view = { ...HOME_VIEW };
let viewGoal = null;                  // Ziel für animierten Reset der Ansicht
let viewMode = 'orbital';

function syncCameraButtons() {
  document.querySelectorAll('.camera-btn').forEach(btn => btn.classList.toggle('active', btn.dataset.view === viewMode));
  document.getElementById('viewStage').classList.toggle('camera-mode', viewMode !== 'orbital');
  document.querySelectorAll('.camera-feed').forEach(feed => feed.classList.toggle('active', feed.dataset.camera === viewMode));
  document.getElementById('viewHint').textContent = viewMode === 'orbital'
    ? 'Gelenk 4 ziehen · Pfeiltasten = verschieben · Mausrad = zur Wand / von der Wand · Rest ziehen = Ansicht drehen'
    : `${VIEW_MODES[viewMode].label} aktiv`;
}

function setViewMode(mode) {
  const target = VIEW_MODES[mode];
  if (!target) return;
  viewMode = mode;
  viewGoal = { ...target };
  syncCameraButtons();
}

const dirty = new Set();   // Motoren, deren neuer Wert noch an den Roboter gesendet werden muss
let lastLocal = 0;         // Zeitpunkt der letzten Bedienung (für Rückmeldung vom Roboter)

function setValue(i, v) {
  const m = MOTORS[i], before = m.v;
  if (ikGoal) ikGoal[i] = undefined;   // manuelle Bedienung überstimmt die laufende Fahrt dieses Gelenks
  m.v = Math.round(clamp(v, m));
  if (m.v !== before) dirty.add(i);
  lastLocal = Date.now();
  updateLive();
}

// Komplette Pose setzen (Presets, Home) und an den Roboter schicken
function applyPose(vals) {
  ikGoal = vals.map((v, i) => clamp(v, MOTORS[i]));   // fährt weich dorthin (siehe stepIk)
  lastLocal = Date.now();
  render();
}

// Aktualisiert Anzeige, ohne das Panel neu aufzubauen (sonst bricht das Slider-Ziehen ab)
function updateLive() {
  renderCards();
  if (tab !== 'control') return;
  const m = MOTORS[selected], g = document.getElementById('g'), gv = document.getElementById('gv'), sl = document.getElementById('sl');
  if (!g || !gv || !sl) return renderSide();
  const val = Math.round(m.v);
  g.innerHTML = gaugeSvg(m, css(m.color));
  gv.textContent = val + m.unit;
  if (+sl.value !== val) sl.value = val;
}

// ---------- Seitenleiste / Panels ----------
const side = document.getElementById('side');
function renderSide() {
  if (tab === 'presets') {
    side.innerHTML = '<div class="head">Presets</div><h4>Position anfahren</h4><div class="list">' +
      Object.keys(PRESETS).map(k => `<button data-p="${k}"><span>${k}</span><span class="muted">▶</span></button>`).join('') + '</div>';
    side.querySelectorAll('[data-p]').forEach(b => b.onclick = () => applyPose(PRESETS[b.dataset.p]));
    return;
  }
  if (tab === 'scenes') {
    side.innerHTML = `<div class="head">Szenen</div>
      <p class="muted" style="margin-top:12px">Hier können später Bewegungsabläufe (mehrere Presets hintereinander) gespeichert werden.</p>`;
    return;
  }
  if (tab === 'settings') {
    side.innerHTML = `<div class="head">Einstellungen</div>
      <h4>Verbindung</h4>
      <div class="muted" id="connInfo">${port ? 'Verbunden (115200 Baud)' : 'Nicht verbunden – oben links „Verbinden“ klicken (Chrome/Edge).'}</div>
      <h4>Tasten-Schrittweite: <span id="stepV">${stepDeg}</span></h4>
      <div class="slider"><input id="step" type="range" min="1" max="10" value="${stepDeg}"></div>
      <p class="muted">Tasten: T/G = Gelenk 5, Z/H = Gelenk 6 (plus/minus, gedrückt halten).</p>
      <h4>Eigener Befehl</h4>
      <div style="display:flex;gap:6px"><input id="raw" placeholder="z.B. P 1 2048" style="flex:1;padding:6px"><button id="send" class="arrow" style="width:auto;padding:0 12px;border-radius:8px;height:auto">Senden</button></div>
      <div id="log"></div>`;
    side.querySelector('#step').oninput = e => { stepDeg = +e.target.value; side.querySelector('#stepV').textContent = stepDeg; };
    const raw = side.querySelector('#raw');
    const doSend = () => { if (raw.value.trim()) send(raw.value.trim()); raw.value = ''; };
    side.querySelector('#send').onclick = doSend;
    raw.onkeydown = e => { if (e.key === 'Enter') doSend(); };
    const lg = side.querySelector('#log'); lg.textContent = logLines.join('\n'); lg.scrollTop = lg.scrollHeight;
    return;
  }

  const m = MOTORS[selected];
  const col = css(m.color);
  if (selected === DRAG_JOINT) {
    side.innerHTML = `
      <div class="head"><span class="badge" style="background:${col}">${m.n}</span>Gelenk ${m.n} – im 3D-Modell ziehen</div>
      <p class="muted" style="margin-top:12px">Gelenk 4 im Modell greifen und ziehen. Gelenk 1–3 folgen automatisch und müssen nicht einzeln angesteuert werden. Die Pfeiltasten verschieben es in der Wandebene (links/rechts und hoch/runter). Das Mausrad bewegt das Gelenk zur Wand hin bzw. von ihr weg.</p>
      <h4>Aktuelle Winkel</h4>
      <div class="list">${MOTORS.slice(0, 4).map(o => `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 12px;margin-bottom:6px;background:#fff;border:1px solid var(--line);border-radius:8px;font-size:14px">
          <span style="display:flex;align-items:center;gap:8px"><span class="badge" style="background:${css(o.color)}">${o.n}</span>${o.name}</span>
          <b>${Math.round(o.v)}${o.unit}</b></div>`).join('')}</div>`;
    return;
  }

  side.innerHTML = `
    <div class="head"><span class="badge" style="background:${col}">${m.n}</span>Motor ${m.n} – ${m.title}</div>
    <div class="gauge-row">
      <button class="arrow" id="prev">‹</button>
      <div class="gauge"><div id="g" style="width:100%;height:100%">${gaugeSvg(m, col)}</div><div class="val" id="gv">${Math.round(m.v)}${m.unit}</div></div>
      <button class="arrow" id="next">›</button>
    </div>
    <div class="slider"><span>${m.min}${m.unit}</span><input id="sl" type="range" min="${m.min}" max="${m.max}" value="${Math.round(m.v)}"><span>${m.max}${m.unit}</span></div>
    <h4>Schnellsteuerung</h4>
    <div class="quick">${[-10, -1, 1, 10].map(d => `<button data-d="${d}">${d > 0 ? '+' : '−'}${Math.abs(d)}${m.unit}</button>`).join('')}</div>`;
  side.querySelector('#prev').onclick = () => setValue(selected, m.v - 1);
  side.querySelector('#next').onclick = () => setValue(selected, m.v + 1);
  side.querySelector('#sl').oninput = e => setValue(selected, +e.target.value);
  side.querySelectorAll('[data-d]').forEach(b => b.onclick = () => setValue(selected, m.v + +b.dataset.d));
}

function gaugeSvg(m, col) {
  // Bogen über 240° (von 150° bis 390°), Mittelpunkt (75,75), r=62
  const a0 = 150, a1 = 390, r = 62, cx = 75, cy = 75;
  const pt = a => [cx + r * Math.cos(rad(a)), cy + r * Math.sin(rad(a))];
  const arc = (s, e) => { const [x1, y1] = pt(s), [x2, y2] = pt(e); return `M${x1} ${y1} A${r} ${r} 0 ${e - s > 180 ? 1 : 0} 1 ${x2} ${y2}`; };
  const t = (m.v - m.min) / (m.max - m.min);
  return `<svg viewBox="0 0 150 120"><path d="${arc(a0, a1)}" stroke="#dfe4ec" stroke-width="8" fill="none" stroke-linecap="round"/>
    <path d="${arc(a0, a0 + 240 * Math.max(t, 0.001))}" stroke="${col}" stroke-width="8" fill="none" stroke-linecap="round"/></svg>`;
}

// ---------- Karten (Gelenk 4, 5, 6) ----------
const cards = document.getElementById('cards');
function renderCards() {
  cards.innerHTML = [DRAG_JOINT, ...SEPARATE_JOINTS].map(i => {
    const m = MOTORS[i];
    return `
      <div class="card ${i === selected ? 'sel' : ''}" data-i="${i}">
        <div class="t"><span class="badge" style="background:${css(m.color)}">${m.n}</span>${m.name}</div>
        <div class="v">${Math.round(m.v)}${m.unit}</div></div>`;
  }).join('');
  cards.querySelectorAll('.card').forEach(c => c.onclick = () => select(+c.dataset.i));
}
function syncNav() { document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab)); }
document.querySelectorAll('#nav button').forEach(b => b.onclick = () => { tab = b.dataset.tab; syncNav(); renderSide(); });

function render() { renderSide(); renderCards(); }
function select(i) {
  // Gelenk 1-3 haben kein eigenes Panel: sie gehören zur Gruppe von Gelenk 4
  selected = i < DRAG_JOINT ? DRAG_JOINT : i;
  tab = 'control'; syncNav(); render();
}

// ---------- 3D-Ansicht: Roboter hängt mit der Base an der Wand (Ebene y = 0) ----------
// Basisachse zeigt von der Wand weg (+y). Gelenk 1 dreht den Arm um diese Achse,
// Gelenk 2-4 schwenken in der Armebene (aufgespannt von Radialrichtung u und Wandnormale b).
const cv = document.getElementById('cv'), ctx = cv.getContext('2d');
function resize() { const r = cv.getBoundingClientRect(), d = devicePixelRatio || 1; cv.width = r.width * d; cv.height = r.height * d; ctx.setTransform(d, 0, 0, d, 0, 0); }
addEventListener('resize', resize); resize();

const L = { base: 0.7, upper: 2.1, fore: 1.9, wrist: 0.7, grip: 0.8 };
const ORIGIN_Y = 0.45;   // Höhe der Wandbefestigung im Bild (Anteil der Canvas-Höhe)
const projScale = (w, h) => Math.min(w / 9, h / 8.5);

function project(p, w, h) {
  const c = rad(view.yaw), s = rad(view.pitch), k = projScale(w, h);
  const x = p[0] * Math.cos(c) - p[1] * Math.sin(c);
  const depth = p[0] * Math.sin(c) + p[1] * Math.cos(c);
  return [w / 2 + x * k, h * ORIGIN_Y - (p[2] * Math.cos(s) - depth * Math.sin(s)) * k, depth, k];
}

// Bildschirmpunkt -> Weltpunkt auf der Ebene mit konstanter Tiefe
function unproject(sx, sy, depth, w, h) {
  const c = rad(view.yaw), s = rad(view.pitch), k = projScale(w, h);
  const xr = (sx - w / 2) / k, zr = (h * ORIGIN_Y - sy) / k;
  return [xr * Math.cos(c) + depth * Math.sin(c), -xr * Math.sin(c) + depth * Math.cos(c), (zr + depth * Math.sin(s)) / Math.cos(s)];
}

function kinematics(v) {
  const t1 = rad(v[0]);
  const u = [Math.sin(t1), 0, Math.cos(t1)];     // Radialrichtung in der Wandebene
  const b = [0, 1, 0];                           // Wandnormale
  const n = [Math.cos(t1), 0, -Math.sin(t1)];    // senkrecht zur Armebene
  const dir = a => u.map((c, i) => Math.sin(rad(a)) * c + Math.cos(rad(a)) * b[i]);
  const up = a => u.map((c, i) => Math.cos(rad(a)) * c - Math.sin(rad(a)) * b[i]);
  const add = (p, d, l) => [p[0] + d[0] * l, p[1] + d[1] * l, p[2] + d[2] * l];
  const p0 = [0, 0, 0], p1 = [0, L.base, 0];
  const a2 = v[1], a3 = a2 + v[2], a4 = a3 + v[3];
  const p2 = add(p1, dir(a2), L.upper);
  const p3 = add(p2, dir(a3), L.fore);
  const p4 = add(p3, dir(a4), L.wrist);
  const p5 = add(p4, dir(a4), L.grip);
  // Quer-Achse der Greiferbacken: senkrecht zur Armrichtung, durch Roll (Gelenk 5) gedreht
  const r = rad(v[4]), upv = up(a4);
  const jaw = n.map((c, i) => c * Math.cos(r) + upv[i] * Math.sin(r));
  return { pts: [p0, p1, p2, p3, p4, p5], jaw };
}

// Inverse Kinematik: Gelenk 4 (Ende des Unterarms) soll bei T liegen -> Gelenk 1-3 berechnen.
// Die absolute Neigung des Handgelenks bleibt dabei erhalten (Gelenk 4 gleicht aus).
function solveArm(T) {
  const [x, y, z] = T;
  const rho = Math.hypot(x, z);                  // Abstand von der Basisachse
  const eta = Math.max(y - L.base, 0.1);         // Abstand entlang der Basisachse (nicht in die Wand)
  const cur = MOTORS.map((m, i) => ikGoal?.[i] ?? m.v);   // Referenz (laufendes Ziel), damit nichts umspringt

  // Die Basis kann nicht um 180° drehen. Ziele "hinter" der Basisachse (z.B. nach unten) erreicht
  // der Arm stattdessen mit negativem Radius, also Schulter nach hinten gekippt.
  const base = MOTORS[0];
  const t0 = rho > 0.3 ? deg(Math.atan2(x, z)) : cur[0];
  const cands = [t0, t0 > 0 ? t0 - 180 : t0 + 180].filter(t => t >= base.min && t <= base.max);
  const t1 = cands.length ? cands.reduce((a, b) => Math.abs(a - cur[0]) <= Math.abs(b - cur[0]) ? a : b) : clamp(t0, base);
  const radial = x * Math.sin(rad(t1)) + z * Math.cos(rad(t1));

  const reachMax = L.upper + L.fore - 0.01, reachMin = Math.abs(L.upper - L.fore) + 0.01;
  const d = Math.min(reachMax, Math.max(reachMin, Math.hypot(radial, eta)));
  const phi = Math.atan2(radial, eta);
  const cosD = (d * d - L.upper ** 2 - L.fore ** 2) / (2 * L.upper * L.fore);
  const delta = -Math.acos(Math.max(-1, Math.min(1, cosD)));   // Ellbogen knickt nur in eine Richtung (Anschläge)
  const a2 = phi - Math.atan2(L.fore * Math.sin(delta), L.upper + L.fore * Math.cos(delta));

  const a4 = cur[1] + cur[2] + cur[3];           // absolute Neigung des Handgelenks bleibt erhalten
  const v = [t1, deg(a2), deg(delta)];
  v.push(wrap(a4 - (v[1] + v[2])));
  ikGoal = v.map((val, i) => clamp(wrap(val), MOTORS[i]));
}

// Die Gelenke 1-4 fahren weich und mit begrenzter Geschwindigkeit auf das IK-Ziel,
// damit schnelle Mausbewegungen den Roboter nicht ruckartig hin- und herreißen.
let ikGoal = null;
const IK_EASE = 0.08, IK_MAX_STEP = 1;   // Glättung je Frame, max. Grad je Frame (~60°/s)
function stepIk() {
  if (!ikGoal) return;
  let moving = false;
  ikGoal.forEach((g, i) => {
    if (g === undefined) return;
    const max = i === 5 ? IK_MAX_STEP * 1.5 : IK_MAX_STEP;   // Greifer läuft in %
    const diff = i === 5 ? g - MOTORS[i].v : wrap(g - MOTORS[i].v);
    if (Math.abs(diff) < 0.05) return;
    const step = Math.abs(diff) <= max ? diff : Math.max(-max, Math.min(max, diff * IK_EASE));
    MOTORS[i].v = clamp(Math.round((MOTORS[i].v + step) * 10) / 10, MOTORS[i]);
    dirty.add(i); moving = true;
  });
  if (moving) { lastLocal = Date.now(); updateLive(); } else ikGoal = null;
}

let drag = null;        // Ansicht drehen
let jointDrag = null;   // Gelenk 4 ziehen
let dragMoved = false;
let handle = null;      // Bildschirmposition von Gelenk 4
const motorPos = () => MOTORS.map(m => m.v);

// Home: der Roboter kennt "H" (alle Achsen auf 2048 = Mitte). Lokal entspricht das HOME_POSE.
document.getElementById('homeArm').onclick = () => applyPose(HOME_POSE);   // fährt langsam in die Position, die "H" (USB-Wert 2048) entspricht
document.getElementById('homeView').onclick = () => { viewMode = 'orbital'; viewGoal = { ...HOME_VIEW }; syncCameraButtons(); };
document.querySelectorAll('.camera-btn').forEach(btn => btn.onclick = () => setViewMode(btn.dataset.view));

cv.onpointerdown = e => {
  if (viewMode !== 'orbital') return;
  const r = cv.getBoundingClientRect();
  const x = e.clientX - r.left, y = e.clientY - r.top;
  const near = (t, d) => t && Math.hypot(t.x - x, t.y - y) < d;
  dragMoved = false;
  viewGoal = null;
  if (near(handle, 24) || [0, 1, 2, 3].some(i => near(MOTORS[i]._hit, 18))) {
    const depth = project(kinematics(motorPos()).pts[3], r.width, r.height)[2];
    jointDrag = { dx: handle.x - x, dy: handle.y - y, depth };
    if (selected !== DRAG_JOINT || tab !== 'control') select(DRAG_JOINT);
  } else {
    drag = { x: e.clientX, y: e.clientY, yaw: view.yaw, pitch: view.pitch };
  }
  cv.setPointerCapture(e.pointerId);
};
cv.onpointermove = e => {
  const r = cv.getBoundingClientRect();
  if (jointDrag) {
    dragMoved = true;
    solveArm(unproject(e.clientX - r.left + jointDrag.dx, e.clientY - r.top + jointDrag.dy, jointDrag.depth, r.width, r.height));
    return;
  }
  if (!drag) return;
  if (Math.abs(e.clientX - drag.x) > 3 || Math.abs(e.clientY - drag.y) > 3) dragMoved = true;
  view.yaw = drag.yaw + (e.clientX - drag.x) * 0.5;
  view.pitch = Math.max(5, Math.min(80, drag.pitch + (e.clientY - drag.y) * 0.4));
};
cv.onpointerup = cv.onpointercancel = () => { jointDrag = null; drag = null; };

// Mausrad: Gelenk 4 zur Wand hin / von der Wand weg
cv.addEventListener('wheel', e => {
  if (viewMode !== 'orbital') return;
  e.preventDefault();
  const T = kinematics(motorPos()).pts[3].slice();
  T[1] -= Math.max(-100, Math.min(100, e.deltaY)) * 0.0015;
  solveArm(T);
}, { passive: false });

// Klick auf Nummern-Marker wählt den Motor
cv.addEventListener('click', e => {
  if (dragMoved) return;
  const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  const i = MOTORS.findIndex(m => m._hit && Math.hypot(m._hit.x - x, m._hit.y - y) < 16);
  if (i !== -1) select(i);
});

function seg(a, b, w, color) {
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#0006'; ctx.lineWidth = w + 3; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  ctx.strokeStyle = '#ffffff55'; ctx.lineWidth = w * 0.3; ctx.beginPath(); ctx.moveTo(a[0] - w * .15, a[1] - w * .15); ctx.lineTo(b[0] - w * .15, b[1] - w * .15); ctx.stroke();
}

// Kreis in der Wandebene (y = 0)
function wallCircle(radius, w, h) {
  ctx.beginPath();
  for (let i = 0; i <= 32; i++) {
    const t = i / 32 * 2 * Math.PI, p = project([radius * Math.cos(t), 0, radius * Math.sin(t)], w, h);
    i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]);
  }
  ctx.closePath();
}

function frame() {
  const r = cv.getBoundingClientRect(), w = r.width, h = r.height;
  ctx.clearRect(0, 0, w, h);
  stepIk();
  MOTORS.forEach((m, i) => shown[i] += (m.v - shown[i]) * 0.18);
  if (viewGoal) {
    view.yaw += (viewGoal.yaw - view.yaw) * 0.15; view.pitch += (viewGoal.pitch - view.pitch) * 0.15;
    if (Math.abs(viewGoal.yaw - view.yaw) < 0.05 && Math.abs(viewGoal.pitch - view.pitch) < 0.05) { view = { ...viewGoal }; viewGoal = null; }
  }

  // Wand
  const W = 4.2, H = 3.2;
  const corners = [[-W, 0, -H], [W, 0, -H], [W, 0, H], [-W, 0, H]].map(p => project(p, w, h));
  ctx.fillStyle = '#1a2330'; ctx.beginPath();
  corners.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]));
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#374558'; ctx.lineWidth = 2; ctx.stroke();
  ctx.strokeStyle = '#ffffff14'; ctx.lineWidth = 1;
  for (let i = -4; i <= 4; i++) {
    const a = project([i, 0, -H], w, h), b = project([i, 0, H], w, h); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  }
  for (let i = -3; i <= 3; i++) {
    const a = project([-W, 0, i], w, h), b = project([W, 0, i], w, h); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  }

  // Wandplatte der Base
  ctx.fillStyle = '#3a4456'; wallCircle(0.75, w, h); ctx.fill();
  ctx.fillStyle = '#4b566b'; wallCircle(0.5, w, h); ctx.fill();

  const { pts, jaw } = kinematics(shown);
  const P = pts.map(p => project(p, w, h)), k = P[0][3];

  // Segmente
  seg(P[0], P[1], k * 0.5, '#dfe5ee');
  seg(P[1], P[2], k * 0.42, '#eef2f7');
  seg(P[2], P[3], k * 0.36, '#e6ebf2');
  seg(P[3], P[4], k * 0.28, '#d5dce8');

  // Gelenke (farbig); Gelenk 4 ist der Zieh-Griff
  [[1, 0], [1, 1], [2, 2], [3, 3], [4, 4]].forEach(([pi, mi]) => {
    const p = P[pi], sel = mi === selected, grip = mi === DRAG_JOINT;
    ctx.fillStyle = css(MOTORS[mi].color); ctx.globalAlpha = sel ? 1 : .85;
    ctx.beginPath(); ctx.arc(p[0], p[1], k * (grip ? 0.28 : sel ? 0.24 : 0.19), 0, 7); ctx.fill(); ctx.globalAlpha = 1;
    if (sel || grip) { ctx.strokeStyle = '#fff'; ctx.lineWidth = grip ? 3 : 2; ctx.stroke(); }
  });
  handle = { x: P[3][0], y: P[3][1] };

  // Greifer
  const open = 0.08 + 0.3 * shown[5] / 100;
  [-1, 1].forEach(sg => {
    const base = pts[4], tip = pts[5];
    const jb = base.map((x, i) => x + jaw[i] * open * sg);
    const jt = tip.map((x, i) => x + jaw[i] * open * sg * 0.6);
    seg(project(base, w, h), project(jb, w, h), k * 0.1, css('--c6'));
    seg(project(jb, w, h), project(jt, w, h), k * 0.12, '#2aa5a8');
  });

  // Beschriftungen 1..6
  const anch = [P[1], P[1], P[2], P[3], P[4], P[5]];
  const offs = [[-70, 20], [-80, -20], [-60, -40], [20, -50], [40, 45], [60, -10]];
  MOTORS.forEach((m, i) => {
    const a = anch[i], o = offs[i], x = a[0] + o[0], y = a[1] + o[1], col = css(m.color);
    ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(x, y); ctx.stroke();
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, 14, 0, 7); ctx.fill();
    if (i === selected) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5; ctx.stroke(); }
    ctx.fillStyle = '#fff'; ctx.font = 'bold 14px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(m.n, x, y + 1);
    m._hit = { x, y, idx: i };
  });

  // Achsenkreuz
  const ax = [[1, 0, 0, 'X', '#ff6b6b'], [0, 1, 0, 'Y', '#6bd36b'], [0, 0, 1, 'Z', '#5bc0ff']];
  const o = [w - 60, 60];
  ax.forEach(([x, y, z, t, c]) => {
    const a = project([x, y, z], 200, 200), b = project([0, 0, 0], 200, 200);
    const dx = (a[0] - b[0]) * 0.22, dy = (a[1] - b[1]) * 0.22;
    ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(o[0], o[1]); ctx.lineTo(o[0] + dx, o[1] + dy); ctx.stroke();
    ctx.fillStyle = c; ctx.font = 'bold 12px system-ui'; ctx.fillText(t, o[0] + dx * 1.25, o[1] + dy * 1.25);
  });

  requestAnimationFrame(frame);
}

// ---------- Roboter-Anbindung (Web Serial, 115200 Baud) ----------
// Protokoll: "P <achse> <wert>" eine Achse, "A <w1..w6>" alle Achsen, "?" Abfrage.
// Antwort: "POS <w1..w6>". Rohwerte 0..4095, linear auf den Servo-Bereich je Achse (siehe AXES).
const toRaw = (i, v) => rawFromServo(i, modelToServo(i, v));
const fromRaw = (i, r) => Math.round(clamp(servoToModel(i, servoFromRaw(i, r)), MOTORS[i]));
const SEND_INTERVAL_MS = 50;

let port = null, writer = null, reader = null, readDone = null;
let stepDeg = 2;
const logLines = [];

function log(text) {
  logLines.push(text); if (logLines.length > 200) logLines.shift();
  const el = document.getElementById('log');
  if (el) { el.textContent = logLines.join('\n'); el.scrollTop = el.scrollHeight; }
}

function setConn(on) {
  const b = document.getElementById('connect');
  b.textContent = on ? '🔌 Verbunden – Trennen' : '🔌 Verbinden';
  b.classList.toggle('live', on);
  const info = document.getElementById('connInfo');
  if (info) info.textContent = on ? 'Verbunden (115200 Baud)' : 'Nicht verbunden – oben links „Verbinden“ klicken (Chrome/Edge).';
}

async function send(command) {
  if (!writer) return;
  log('> ' + command);
  try { await writer.write(new TextEncoder().encode(command + '\n')); } catch (e) { log('Sendefehler: ' + e.message); }
}

async function connect() {
  if (!('serial' in navigator)) { alert('Web Serial wird nicht unterstützt. Bitte Chrome oder Edge verwenden.'); return; }
  try {
    port = await navigator.serial.requestPort();
    await port.open({ baudRate: 115200 });
  } catch (e) { log('Verbinden fehlgeschlagen: ' + e.message); port = null; return; }
  writer = port.writable.getWriter();
  setConn(true);
  readDone = readLoop();
  send('?');
  // Manche Boards starten beim Öffnen des Ports neu und verschlucken den ersten Befehl
  setTimeout(() => send('?'), 1500);
}

async function readLoop() {
  try {
    reader = port.readable.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const lines = buffer.split('\n'); buffer = lines.pop();
      lines.forEach(l => handleLine(l.trim()));
    }
  } catch (e) { log('Lesefehler: ' + e.message); }
  try { reader.releaseLock(); } catch {}
  try { writer.releaseLock(); } catch {}
  try { await port.close(); } catch {}
  port = writer = reader = null;
  setConn(false);
}

async function disconnect() { try { await reader.cancel(); await readDone; } catch {} }

function handleLine(line) {
  if (!line) return;
  log(line);
  // Rückmeldung nur übernehmen, wenn gerade niemand bedient (sonst springt der Slider zurück)
  if (line.startsWith('POS ') && !dirty.size && Date.now() - lastLocal > 400) {
    line.slice(4).split(' ').forEach((r, i) => { if (i < 6 && !isNaN(+r)) MOTORS[i].v = fromRaw(i, +r); });
    updateLive();
  }
}

// Geänderte Werte gesammelt senden: eine Achse → P, mehrere → A
setInterval(() => {
  if (!dirty.size) return;
  const ids = [...dirty]; dirty.clear();
  send(ids.length === 1 ? `P ${ids[0] + 1} ${toRaw(ids[0], MOTORS[ids[0]].v)}`
                        : 'A ' + MOTORS.map((m, i) => toRaw(i, m.v)).join(' '));
}, SEND_INTERVAL_MS);

document.getElementById('connect').onclick = () => port ? disconnect() : connect();

// ---------- Tastatursteuerung (Gelenk 5 und 6) ----------
const KEYS = [['t', 'g'], ['z', 'h']];   // je Eintrag: [plus, minus] für SEPARATE_JOINTS[idx]
const held = new Set();                  // z.B. "4+" oder "5-"
function keyDir(key) {
  key = key.toLowerCase();
  const idx = KEYS.findIndex(([pos, neg]) => key === pos || key === neg);
  if (idx === -1) return null;
  return `${SEPARATE_JOINTS[idx]}${key === KEYS[idx][0] ? '+' : '-'}`;
}
const typing = e => e.target.tagName === 'INPUT' && e.target.type === 'text';
document.addEventListener('keydown', e => {
  if (typing(e) || e.ctrlKey || e.metaKey) return;
  const d = keyDir(e.key); if (!d) return;
  e.preventDefault(); held.add(d);
  const i = +d[0];
  if (selected !== i || tab !== 'control') select(i);
});
document.addEventListener('keyup', e => { const d = keyDir(e.key); if (d) held.delete(d); });
addEventListener('blur', () => { held.clear(); arrows.clear(); });

// Pfeiltasten: Gelenk 4 in der Wandebene verschieben (links/rechts = X, hoch/runter = Z), Gelenk 1-3 folgen per IK
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
const ARROW_STEP = 0.04;
const arrows = new Set();
document.addEventListener('keydown', e => {
  if (!ARROWS[e.key] || typing(e) || e.ctrlKey || e.metaKey || viewMode !== 'orbital') return;
  e.preventDefault(); arrows.add(e.key);
  if (selected !== DRAG_JOINT || tab !== 'control') select(DRAG_JOINT);
});
document.addEventListener('keyup', e => arrows.delete(e.key));
setInterval(() => {
  if (!arrows.size) return;
  let dx = 0, dz = 0;
  arrows.forEach(k => { dx += ARROWS[k][0]; dz += ARROWS[k][1]; });
  if (!dx && !dz) return;
  // vom aktuellen IK-Ziel ausgehen, damit die Bewegung nicht dem Glätten hinterherläuft
  const T = kinematics(MOTORS.map((m, i) => ikGoal?.[i] ?? m.v)).pts[3].slice();
  T[0] += dx * ARROW_STEP; T[2] += dz * ARROW_STEP;
  solveArm(T);
}, SEND_INTERVAL_MS);
setInterval(() => held.forEach(d => setValue(+d[0], MOTORS[+d[0]].v + (d[1] === '+' ? stepDeg : -stepDeg))), SEND_INTERVAL_MS);

syncCameraButtons();
render();
requestAnimationFrame(frame);
