// The wall: the whole sea star, projected. It never shows nicknames or numbers (spec §6).
// It is also the one place that runs the physics and decides when a round ends (spec §9).
import {
  r, S, param, auth, whenSignedIn, ensureAnon, hostSignIn, onValue, get, set, update, runTransaction, serverNow,
} from './fb.js';
import {
  CX, CY, RX, RY, BLIND_MS, VMAX, ARRIVE, FLIP_MS, slotAngles, ringPoint, adhesion, colourFor, starPoints, angDiff, esc,
} from './geo.js';

const sid = (param('s') || '').toUpperCase();
const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';

const st = {
  meta: null, questions: {}, feet: {}, online: {}, pulls: {}, sugg: {}, votes: {}, cards: {},
  qid: null, x: CX, y: CY, vx: 0, vy: 0, trail: [], minDist: {}, lastSample: 0, lastSave: 0,
  ending: false, endedFor: new Set(), revealing: false, restoredFor: null,
};

$('fs').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {});
});

boot();

async function boot() {
  if (!sid) { document.body.innerHTML = '<p style="padding:24px">Open the wall from the controls page (it needs ?s=CODE).</p>'; return; }
  let u = await whenSignedIn();
  if (!u && param('anon')) u = await ensureAnon();      // test helpers only; the rules decide access
  if (!u || u.isAnonymous && !param('anon')) return showGate('');
  try {
    await get(r(S(sid, 'feet')));     // only the facilitator can read this
  } catch (e) {
    return showGate('This account can’t open the wall. Sign in with the Postgrowth Google account.');
  }
  $('gate').classList.add('hidden');
  $('stage').classList.remove('hidden');
  listen();
  requestAnimationFrame(frame);
}

function showGate(msg) {
  $('gate').classList.remove('hidden');
  $('gateMsg').textContent = msg;
  $('signin').onclick = async () => {
    try { await hostSignIn(); location.reload(); } catch (e) { $('gateMsg').textContent = e.message; }
  };
}

function listen() {
  onValue(r(S(sid, 'meta')), (s) => { st.meta = s.val(); switchQuestion(st.meta?.current || null); });
  onValue(r(S(sid, 'questions')), (s) => { st.questions = s.val() || {}; });
  onValue(r(S(sid, 'feet')), (s) => { st.feet = s.val() || {}; });
  onValue(r(S(sid, 'online')), (s) => { st.online = s.val() || {}; });
}

const qListeners = new Set();
function switchQuestion(qid) {
  if (qid === st.qid) return;
  st.qid = qid;
  resetStar();
  if (!qid || qListeners.has(qid)) return;
  qListeners.add(qid);
  onValue(r(S(sid, 'pulls', qid)), (s) => { st.pulls[qid] = s.val() || {}; });
  onValue(r(S(sid, 'sugg', qid)), (s) => { st.sugg[qid] = s.val() || {}; });
  onValue(r(S(sid, 'votes', qid)), (s) => { st.votes[qid] = s.val() || {}; });
  onValue(r(S(sid, 'cards', qid)), (s) => { st.cards[qid] = s.val() || {}; });
}

function resetStar() {
  st.x = CX; st.y = CY; st.vx = 0; st.vy = 0; st.trail = []; st.minDist = {}; st.ending = false; st.restoredFor = null;
}

const q = () => (st.qid ? st.questions[st.qid] : null);
const optionList = (question) => {
  const o = question?.options;
  if (!o) return [];
  return Array.isArray(o) ? o.filter((x) => x != null) : Object.keys(o).sort().map((k) => o[k]);
};
const onlineIds = () => Object.keys(st.online).filter((u) => st.online[u] === true && st.feet[u]);
function hash(s) { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967295; }

// ---------- frame loop ----------

let lastT = performance.now();
let layoutKey = '';
function frame(t) {
  const dt = Math.min(0.1, (t - lastT) / 1000);
  lastT = t;
  try { step(dt, t / 1000); } catch (e) { console.error(e); }
  requestAnimationFrame(frame);
}

function step(dt, secs) {
  const question = q();
  const phase = question?.phase || 'waiting';
  const now = serverNow();

  // Lobby / text-only phases
  const starPhases = ['ready', 'blind', 'live', 'ended'];
  if (!question || !starPhases.includes(phase)) {
    drawLobbyOrStatus(question, phase);
    return;
  }
  $('lobby').classList.add('hidden');
  $('status').textContent = '';

  const opts = optionList(question);
  const n = opts.length;
  const slots = slotAngles(n);
  drawPlaces(question, opts, slots);
  $('title').textContent = question.text || '';

  // Restore position after a reload mid-round
  if (st.restoredFor !== st.qid && (phase === 'live' || phase === 'ended')) {
    st.restoredFor = st.qid;
    get(r(S(sid, 'star', st.qid))).then((s) => {
      const v = s.val();
      if (v) { st.x = v.x; st.y = v.y; st.trail = v.trail || []; st.minDist = v.minDist || {}; }
    }).catch(() => {});
  }

  if (phase === 'ready') {
    resetIfFresh();
    $('timer').textContent = '';
    $('banner').textContent = '';
    drawBackFeet(secs);
    drawStar({ back: true, rot: -Math.PI / 2, flip: 1, secs });
    drawTrail();
    return;
  }

  if (phase === 'blind') {
    resetIfFresh();
    const left = Math.max(0, Math.ceil((question.phaseAt + BLIND_MS - now) / 1000));
    $('timer').textContent = `blind pull · ${left}s`;
    $('banner').textContent = '';
    drawBackFeet(secs);
    drawStar({ back: true, rot: -Math.PI / 2, flip: 1, secs });
    drawTrail();
    if (now >= question.phaseAt + BLIND_MS) reveal(question, n);
    return;
  }

  const blindAngle = question.blind?.angle ?? -Math.PI / 2;
  const sinceLive = now - (question.liveAt || now);
  const flipP = Math.min(1, Math.max(0, sinceLive / FLIP_MS));

  if (phase === 'live') {
    st.sawLive = st.qid;
    $('banner').textContent = '';
    const left = Math.max(0, Math.ceil(((question.endsAt || now) - now) / 1000));
    $('timer').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    if (flipP >= 1) physics(dt, question, n, slots, now);
    drawLiveFeet(question, now, slots);
    drawStar({ back: false, rot: blindAngle, flip: flipP, flipAxis: blindAngle, secs });
    drawTrail();
    headingTint(slots, n);
    sampleAndSave(now, slots, n);
    if (flipP >= 1) checkEnd(question, slots, n, now);
    return;
  }

  // ended
  $('timer').textContent = '';
  const o = question.outcome || {};
  // Only a wall that watched this round live saves its trail (a wall reloaded afterwards just shows the saved one).
  if (!st.endedFor.has(st.qid) && st.sawLive === st.qid) { st.endedFor.add(st.qid); finishRecord(question, slots, n); }
  $('banner').textContent = o.kind === 'notyet' ? 'Not yet. The room didn’t settle.' : o.kind === 'none' ? 'None of these. Time to rethink.' : '';
  drawLiveFeet(question, now, slots, true);
  drawStar({ back: false, rot: blindAngle, flip: 1, secs, still: true });
  drawTrail();
}

let freshFor = null;
function resetIfFresh() {
  // A round that is (re)starting begins from the centre with a clean trail.
  const key = st.qid + ':' + (q()?.phaseAt || '');
  if (freshFor !== key) { freshFor = key; resetStar(); st.endedFor.delete(st.qid); }
}

// ---------- the reveal (righting) ----------

function reveal(question, n) {
  if (st.revealing) return;
  st.revealing = true;
  const pulls = st.pulls[st.qid] || {};
  let bx = 0, by = 0, count = 0;
  for (const u of Object.keys(pulls)) {
    const p = pulls[u];
    if (!(p?.s > 0)) continue;
    const P = ringPoint(p.a);
    const d = Math.hypot(P.x - CX, P.y - CY) || 1;
    bx += p.s * (P.x - CX) / d; by += p.s * (P.y - CY) / d; count++;
  }
  const mag = Math.hypot(bx, by);
  const angle = mag > 0.001 ? Math.atan2(by, bx) : -Math.PI / 2;   // nobody pulled → flip towards the top (assumed)
  const qref = r(S(sid, 'questions', st.qid));
  runTransaction(qref, (cur) => {
    if (!cur || cur.phase !== 'blind') return;   // someone else already revealed
    const liveAt = serverNow();
    cur.phase = 'live';
    cur.liveAt = liveAt;
    cur.endsAt = liveAt + FLIP_MS + (cur.roundSecs || 90) * 1000;
    cur.blind = { angle, mag: Math.round(mag * 1000) / 1000, pullers: count };
    return cur;
  }).catch((e) => console.error(e)).finally(() => { st.revealing = false; });
}

// ---------- physics ----------

function physics(dt, question, n, slots, now) {
  const pulls = st.pulls[st.qid] || {};
  const N = Math.max(1, onlineIds().length);
  let fx = 0, fy = 0;
  for (const u of Object.keys(pulls)) {
    const e = adhesion(pulls[u], now, 'live', question.liveAt);
    if (e <= 0) continue;
    const P = ringPoint(pulls[u].a);
    const dx = P.x - st.x, dy = P.y - st.y;
    const d = Math.hypot(dx, dy);
    if (d < 1) continue;
    fx += e * dx / d; fy += e * dy / d;
  }
  fx /= N; fy /= N;
  const k = Math.min(1, dt * 1.5);
  st.vx += (VMAX * fx - st.vx) * k;
  st.vy += (VMAX * fy - st.vy) * k;
  st.x += st.vx * dt; st.y += st.vy * dt;
  // stay inside the ring
  const ex = (st.x - CX) / RX, ey = (st.y - CY) / RY, rr = Math.hypot(ex, ey);
  if (rr > 1) { st.x = CX + (ex / rr) * RX; st.y = CY + (ey / rr) * RY; }
  // closest approach to each place, for "not yet"
  const places = placesList(slots, n);
  for (const pl of places) {
    const d = Math.hypot(pl.x - st.x, pl.y - st.y);
    st.minDist[pl.key] = Math.min(st.minDist[pl.key] ?? Infinity, d);
  }
}

function placesList(slots, n) {
  const out = slots.options.map((a, k) => ({ key: String(k), k, a, ...ringPoint(a) }));
  out.push({ key: 'none', k: 'none', a: slots.none, ...ringPoint(slots.none) });
  return out;
}

function checkEnd(question, slots, n, now) {
  if (st.ending) return;
  for (const pl of placesList(slots, n)) {
    if (Math.hypot(pl.x - st.x, pl.y - st.y) < ARRIVE) {
      return endRound(pl.k === 'none' ? { kind: 'none' } : { kind: 'option', k: pl.k });
    }
  }
  if (question.endsAt && now >= question.endsAt) endRound({ kind: 'notyet' });
}

function endRound(outcome) {
  st.ending = true;
  const qref = r(S(sid, 'questions', st.qid));
  runTransaction(qref, (cur) => {
    if (!cur || cur.phase !== 'live') return;
    cur.phase = 'ended';
    cur.endedAt = serverNow();
    cur.outcome = outcome;
    return cur;
  }).catch((e) => { console.error(e); st.ending = false; });
}

// After any ending (arrival, timeout, or the facilitator's End now): save the trail and closeness.
function finishRecord(question, slots, n) {
  const start = { x: CX, y: CY };
  const close = {};
  for (const pl of placesList(slots, n)) {
    const startD = Math.hypot(pl.x - start.x, pl.y - start.y);
    const best = st.minDist[pl.key] ?? startD;
    close[pl.key] = Math.max(0, Math.min(1, Math.round((1 - (best - ARRIVE) / (startD - ARRIVE)) * 100) / 100));
  }
  update(r(S(sid, 'star', st.qid)), { x: st.x, y: st.y, trail: st.trail, minDist: st.minDist, close }).catch(() => {});
  if (question.outcome && question.outcome.kind) {
    update(r(S(sid, 'questions', st.qid)), { close }).catch(() => {});
  }
}

function sampleAndSave(now, slots, n) {
  if (now - st.lastSample > 400) {
    st.lastSample = now;
    st.trail.push([Math.round(st.x), Math.round(st.y)]);
  }
  if (now - st.lastSave > 2000) {
    st.lastSave = now;
    set(r(S(sid, 'star', st.qid)), { x: st.x, y: st.y, trail: st.trail, minDist: st.minDist }).catch(() => {});
  }
}

// ---------- drawing ----------

function drawLobbyOrStatus(question, phase) {
  $('places').innerHTML = ''; $('feet').innerHTML = ''; $('star').innerHTML = ''; $('trail').setAttribute('d', '');
  $('timer').textContent = ''; $('banner').textContent = '';
  const online = onlineIds().length;
  if (!question || phase === 'waiting') {
    $('title').textContent = '';
    $('status').textContent = '';
    const key = 'lobby:' + online + ':' + (question?.text || '');
    if (layoutKey === key) return;
    layoutKey = key;
    const url = new URL('./?s=' + sid, location.href).href;
    let qrSvg = '';
    try { const qr = qrcode(0, 'M'); qr.addData(url); qr.make(); qrSvg = qr.createSvgTag(8, 0); } catch (e) { qrSvg = ''; }
    $('lobby').classList.remove('hidden');
    $('lobby').innerHTML = `
      <div class="qr" role="img" aria-label="QR code to join">${qrSvg}</div>
      <div class="info">
        <h1>${esc(st.meta?.title || 'Tube Feet')}</h1>
        <p class="big">Scan to become a tube foot.</p>
        <p class="big muted">or go to ${esc(url.replace(/^https?:\/\//, '').replace(/\?.*$/, ''))} and type</p>
        <p class="code">${esc(sid)}</p>
        <p class="big">${online} ${online === 1 ? 'foot has' : 'feet have'} joined</p>
        ${question ? `<p class="big muted">Next: ${esc(question.text)}</p>` : ''}
      </div>`;
    return;
  }
  $('lobby').classList.add('hidden');
  layoutKey = '';
  $('title').textContent = question.text || '';
  const sugg = st.sugg[st.qid] || {};
  const cards = st.cards[st.qid] || {};
  const votes = st.votes[st.qid] || {};
  if (phase === 'suggest') {
    const c = Object.keys(sugg).filter((u) => sugg[u] && Object.keys(sugg[u]).length).length;
    $('status').textContent = `${c} of ${online} have suggested`;
  } else if (phase === 'review') {
    $('status').textContent = 'Gathering the suggestions…';
  } else if (phase === 'filter') {
    const total = Object.keys(cards).length;
    const done = Object.keys(votes).filter((u) => Object.keys(votes[u] || {}).length >= total && total > 0).length;
    $('status').textContent = `${done} of ${online} finished sorting`;
  } else {
    $('status').textContent = '';
  }
  // a small resting star while people write and sort
  const g = $('star');
  g.innerHTML = '';
  const poly = document.createElementNS(NS, 'polygon');
  poly.setAttribute('points', starPoints(-Math.PI / 2, null, 70, 30));
  poly.setAttribute('transform', `translate(${CX} ${CY})`);
  poly.setAttribute('fill', 'var(--star)');
  poly.setAttribute('stroke', 'var(--star)');
  poly.setAttribute('stroke-width', '8');
  poly.setAttribute('stroke-linejoin', 'round');
  g.appendChild(poly);
}

let placesKey = '';
function drawPlaces(question, opts, slots) {
  const key = JSON.stringify(opts) + '|' + (question.outcome ? JSON.stringify(question.outcome) : '') + '|' + JSON.stringify(question.close || {});
  if (key !== placesKey) {
    placesKey = key;
    const o = question.outcome || {};
    const close = question.phase === 'ended' && o.kind === 'notyet' ? (question.close || {}) : null;
    const html = opts.map((text, k) => {
      const P = ringPoint(slots.options[k]);
      const chosen = o.kind === 'option' && o.k === k;
      const bar = close ? `<span class="close"><i style="width:${Math.round((close[k] || 0) * 100)}%"></i></span>` : '';
      return `<div class="place${chosen ? ' chosen' : ''}" data-k="${k}" style="left:${(P.x / 1280) * 100}%;top:${(P.y / 720) * 100}%">${esc(text)}${bar}</div>`;
    }).join('');
    const N = ringPoint(slots.none);
    const noneChosen = o.kind === 'none';
    const noneBar = close ? `<span class="close"><i style="width:${Math.round((close.none || 0) * 100)}%"></i></span>` : '';
    $('places').innerHTML = html + `<div class="place none${noneChosen ? ' chosen' : ''}" data-k="none" style="left:${(N.x / 1280) * 100}%;top:${(N.y / 720) * 100}%">none of these${noneBar}</div>`;
  }
}

function headingTint(slots, n) {
  const speed = Math.hypot(st.vx, st.vy);
  let best = null;
  if (speed > VMAX * 0.12) {
    const m = Math.atan2(st.vy, st.vx);
    let bestD = 0.6;   // within ~35°
    for (const pl of placesList(slots, n)) {
      const d = angDiff(m, Math.atan2(pl.y - st.y, pl.x - st.x));
      if (d < bestD) { bestD = d; best = pl.key; }
    }
  }
  document.querySelectorAll('.place').forEach((el) => el.classList.toggle('heading', el.dataset.k === best));
}

function drawTrail() {
  const tr = st.trail;
  const pts = [[CX, CY], ...tr, [Math.round(st.x), Math.round(st.y)]];
  $('trail').setAttribute('d', tr.length ? 'M' + pts.map((p) => p.join(',')).join(' L') : '');
}

function line(g, x1, y1, x2, y2, colour, width, opacity) {
  const l = document.createElementNS(NS, 'line');
  l.setAttribute('x1', x1.toFixed(1)); l.setAttribute('y1', y1.toFixed(1));
  l.setAttribute('x2', x2.toFixed(1)); l.setAttribute('y2', y2.toFixed(1));
  l.setAttribute('stroke', colour); l.setAttribute('stroke-width', width); l.setAttribute('opacity', opacity);
  g.appendChild(l);
  const c = document.createElementNS(NS, 'circle');
  c.setAttribute('cx', x2.toFixed(1)); c.setAttribute('cy', y2.toFixed(1)); c.setAttribute('r', width * 2.1);
  c.setAttribute('fill', colour); c.setAttribute('opacity', opacity);
  g.appendChild(c);
}

// On its back: feet wave about, showing nothing about anyone's pull.
function drawBackFeet(secs) {
  const g = $('feet');
  g.innerHTML = '';
  for (const u of onlineIds()) {
    const h = hash(u);
    // spread evenly by foot number (golden angle), so the waving gives nothing away
    const a = (st.feet[u].n || 1) * 2.39996 + 0.6 * Math.sin(secs * 1.3 + h * 20);
    const len = 70 + 25 * Math.sin(secs * 2.1 + h * 31);
    const c = colourFor(st.feet[u].n).hex;
    line(g, st.x + 40 * Math.cos(a), st.y + 40 * Math.sin(a), st.x + (40 + len) * Math.cos(a), st.y + (40 + len) * Math.sin(a), c, 2.4, 0.9);
  }
}

// Right side up: each foot points where it pulls; length = how strongly it still holds.
function drawLiveFeet(question, now, slots, frozen) {
  const g = $('feet');
  g.innerHTML = '';
  const pulls = st.pulls[st.qid] || {};
  const ids = new Set([...onlineIds(), ...Object.keys(pulls).filter((u) => st.feet[u])]);
  for (const u of ids) {
    const c = colourFor(st.feet[u]?.n).hex;
    const p = pulls[u];
    const e = frozen ? (p?.s || 0) * 0.6 : adhesion(p, now, 'live', question.liveAt);
    let a;
    if (p && p.s > 0) {
      const P = ringPoint(p.a);
      a = Math.atan2(P.y - st.y, P.x - st.x);
    } else {
      a = (st.feet[u]?.n || 1) * 2.39996;
    }
    const resting = !(e > 0.03);
    const L = resting ? 14 : 50 + 80 * e;
    line(g, st.x + 50 * Math.cos(a), st.y + 50 * Math.sin(a), st.x + (50 + L) * Math.cos(a), st.y + (50 + L) * Math.sin(a), c, resting ? 2 : 2.6, resting ? 0.3 : 0.95);
  }
}

function drawStar({ back, rot, flip, flipAxis = 0, secs, still }) {
  const g = $('star');
  g.innerHTML = '';
  const speed = Math.hypot(st.vx, st.vy) / VMAX;
  const m = Math.atan2(st.vy, st.vx);
  const stretch = [0, 1, 2, 3, 4].map((i) => {
    const armA = rot + (i * 2 * Math.PI) / 5;
    const lead = still ? 0 : Math.pow(Math.max(0, Math.cos(armA - m)), 3) * Math.min(1, speed);
    return 1 + 0.14 * lead + (still ? 0 : 0.02 * Math.sin(secs * 2 + i));
  });
  // flip: 0 → 1 means on its back → turned over. Before the reveal (flip=1 with back=true) it is simply on its back.
  let showBack = back, scale = 1;
  if (!back && flip < 1) { scale = Math.cos(Math.PI * flip); showBack = flip < 0.5; }
  const deg = (flipAxis * 180) / Math.PI;
  const dx = !back && flip < 1 ? Math.cos(flipAxis) * 24 * flip : 0;
  const dy = !back && flip < 1 ? Math.sin(flipAxis) * 24 * flip : 0;
  const wrap = document.createElementNS(NS, 'g');
  wrap.setAttribute('transform', `translate(${(st.x + dx).toFixed(1)} ${(st.y + dy).toFixed(1)}) rotate(${deg.toFixed(1)}) scale(${Math.abs(scale).toFixed(3)} 1) rotate(${(-deg).toFixed(1)})`);
  const poly = document.createElementNS(NS, 'polygon');
  poly.setAttribute('points', starPoints(rot, stretch));
  poly.setAttribute('stroke-linejoin', 'round');
  if (showBack) {
    poly.setAttribute('fill', 'var(--star-back)');
    poly.setAttribute('stroke', 'var(--star)');
    poly.setAttribute('stroke-width', '4');
  } else {
    poly.setAttribute('fill', 'var(--star)');
    poly.setAttribute('stroke', 'var(--star)');
    poly.setAttribute('stroke-width', '10');
  }
  wrap.appendChild(poly);
  if (!showBack) {
    for (let i = 0; i < 5; i++) {
      const a = rot + (i * 2 * Math.PI) / 5;
      const l = document.createElementNS(NS, 'line');
      l.setAttribute('x1', (14 * Math.cos(a)).toFixed(1)); l.setAttribute('y1', (14 * Math.sin(a)).toFixed(1));
      l.setAttribute('x2', (86 * stretch[i] * Math.cos(a)).toFixed(1)); l.setAttribute('y2', (86 * stretch[i] * Math.sin(a)).toFixed(1));
      l.setAttribute('stroke', 'var(--brick)'); l.setAttribute('stroke-width', '2'); l.setAttribute('stroke-linecap', 'round');
      l.setAttribute('stroke-dasharray', '1 7'); l.setAttribute('opacity', '0.7');
      wrap.appendChild(l);
    }
    const c = document.createElementNS(NS, 'circle');
    c.setAttribute('r', 8); c.setAttribute('fill', 'var(--brick)');
    wrap.appendChild(c);
  } else {
    // underside: the five grooves where the tube feet run
    for (let i = 0; i < 5; i++) {
      const a = rot + (i * 2 * Math.PI) / 5;
      const l = document.createElementNS(NS, 'line');
      l.setAttribute('x1', '0'); l.setAttribute('y1', '0');
      l.setAttribute('x2', (80 * Math.cos(a)).toFixed(1)); l.setAttribute('y2', (80 * Math.sin(a)).toFixed(1));
      l.setAttribute('stroke', 'var(--star)'); l.setAttribute('stroke-width', '2.5'); l.setAttribute('stroke-linecap', 'round');
      wrap.appendChild(l);
    }
  }
  g.appendChild(wrap);
}
