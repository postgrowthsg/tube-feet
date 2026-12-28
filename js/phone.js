// The participant's phone: you are one tube foot.
// You only ever see your own pull and the option directions, never the star (§5, Q-A).
import {
  r, S, param, ensureAnon, onValue, set, get, push, runTransaction, serverTimestamp, onDisconnect, serverNow,
} from './fb.js';
import { BLIND_MS, cornerAngle, cornerNames, nearestCorner, strength, fmtClock, esc } from './geo.js';

const app = document.getElementById('app');
const sid = (param('s') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const st = {
  uid: null, meta: undefined, foot: undefined, questions: {}, current: null, connected: true,
  pull: null, mySugg: {}, cards: {}, myVotes: {}, screenKey: '', joining: false, roundKey: '',
};

if (!sid) renderNoCode(); else start().catch((e) => fail(e));

function renderNoCode() {
  app.innerHTML = `
    <h1>Tube Feet</h1>
    <p>Scan the QR code on the wall, or type the session code.</p>
    <form id="codeForm" class="card">
      <div class="field"><label for="code">Session code</label>
      <input id="code" type="text" autocomplete="off" autocapitalize="characters" maxlength="8" required></div>
      <button class="btn solid" type="submit">Go</button>
    </form>
    <div class="card">
      <p>New to Tube Feet? Try it with a pretend room: your phone and the wall side by side, explained step by step.</p>
      <a class="btn" href="demo.html">See how it works</a>
    </div>`;
  document.getElementById('codeForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const c = document.getElementById('code').value.trim().toUpperCase();
    if (c) location.search = '?s=' + encodeURIComponent(c);
  });
}

function fail(e) {
  console.error(e);
  app.innerHTML = `<p>Something went wrong: ${esc(e.message || e)}</p><p><button class="btn" onclick="location.reload()">Try again</button></p>`;
}

async function start() {
  const user = await ensureAnon();
  st.uid = user.uid;
  onValue(r(S(sid, 'meta')), (s) => {
    st.meta = s.val();
    const cur = st.meta?.current || null;
    if (cur !== st.current) st.pull = null;     // a new question starts with no pull
    st.current = cur;
    render();
  });
  onValue(r(S(sid, 'questions')), (s) => { st.questions = s.val() || {}; render(); });
  onValue(r(S(sid, 'feet', st.uid)), (s) => { st.foot = s.val(); if (st.foot) goOnline(); render(); }, () => { st.foot = null; render(); });
  onValue(r('.info/connected'), (s) => { st.connected = s.val() !== false; paintOffline(); });
}

// Presence: the wall counts feet that are online. The screen stays awake while you're in.
let onlineSet = false, wake = null;
function goOnline() {
  if (onlineSet) return;
  onlineSet = true;
  const me = r(S(sid, 'online', st.uid));
  onValue(r('.info/connected'), (s) => {
    if (s.val() === true) onDisconnect(me).set(false).then(() => set(me, true)).catch(() => {});
  });
  keepAwake();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); });
}
async function keepAwake() {
  try { if ('wakeLock' in navigator && !wake) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } } catch (e) { /* not supported */ }
}

const attached = new Set();
function attachQuestion(qid) {
  if (attached.has(qid)) return;
  attached.add(qid);
  onValue(r(S(sid, 'sugg', qid, st.uid)), (s) => { st.mySugg[qid] = s.val() || {}; }, () => {});
  onValue(r(S(sid, 'cards', qid)), (s) => { st.cards[qid] = s.val() || {}; render(); }, () => {});
  onValue(r(S(sid, 'votes', qid, st.uid)), (s) => { st.myVotes[qid] = s.val() || {}; render(); }, () => {});
}

const q = () => (st.current ? st.questions[st.current] : null);

// ---------- screens ----------
function render() {
  if (st.meta === undefined) return;
  if (st.meta === null) {
    app.innerHTML = `<h1>No session called ${esc(sid)}</h1><p>Check the code on the wall, or ask the facilitator.</p>`;
    st.screenKey = 'nosession';
    return;
  }
  if (st.foot === undefined) return;
  if (!st.foot) return renderJoin();
  const question = q();
  if (question) attachQuestion(st.current);
  const phase = question?.phase || 'waiting';

  // a fresh round or a re-run starts with no pull; pick up an existing pull after a reload
  const rk = st.current + ':' + (question?.attempt || 0);
  if (st.roundKey !== rk) {
    st.roundKey = rk; st.pull = null;
    if (phase === 'blind' || phase === 'live') {
      get(r(S(sid, 'pulls', st.current, st.uid))).then((s) => { if (s.exists() && st.roundKey === rk) st.pull = s.val(); }).catch(() => {});
    }
  }
  let sub = '';
  if (phase === 'filter') {
    const cards = st.cards[st.current] || {};
    sub = `${Object.keys(cards).length}-${Object.keys(cards).filter((c) => !(st.myVotes[st.current] || {})[c]).length}`;
  }
  // blind → live keeps the same pad, so a drag in progress isn't interrupted
  const phaseKey = phase === 'blind' || phase === 'live' ? 'pad' : phase;
  const key = [rk, phaseKey, sub, question?.text, JSON.stringify(question?.options || null), JSON.stringify(question?.order || null), JSON.stringify(question?.outcome || null), question?.silent].join('|');
  if (key === st.screenKey) return;
  st.screenKey = key;

  if (phase === 'suggest') return renderSuggest(question);
  if (phase === 'review') return renderMessage(question, 'The facilitator is tidying the suggestions. Sorting starts in a moment.');
  if (phase === 'filter') return renderFilter(question);
  if (phase === 'ready') return renderReady(question);
  if (phase === 'blind' || phase === 'live') return renderPad(question);
  if (phase === 'ended') return renderEnded(question);
  renderWaiting();
}

function header(question, right = '') {
  const ids = Object.keys(st.questions).sort((a, b) => (st.questions[a].order ?? 0) - (st.questions[b].order ?? 0));
  return `<div class="top"><span>Question ${ids.indexOf(st.current) + 1} of ${ids.length}</span><span>${right}</span></div>
    <div class="q">${esc(question.text)}</div>`;
}
function offlineBox() { return `<div id="offline" class="offline ${st.connected ? 'hidden' : ''}">Not reaching the wall. Check your signal; your pull will carry on when you’re back.</div>`; }
function paintOffline() {
  const el = document.getElementById('offline');
  if (el) el.classList.toggle('hidden', st.connected);
  const pad = document.getElementById('pad');
  if (pad) pad.style.opacity = st.connected ? '1' : '0.45';
}

function renderJoin() {
  if (st.screenKey === 'join') return;
  st.screenKey = 'join';
  app.innerHTML = `
    <h1>${esc(st.meta.title || 'Tube Feet')}</h1>
    <p>You’ll be one tube foot of a sea star. Everyone pulls at once, on their own phone, and the star on the wall moves towards what the room wants.</p>
    <form id="joinForm" class="card">
      <div class="field">
        <label for="nick">Your nickname</label>
        <input id="nick" type="text" maxlength="30" autocomplete="nickname" required>
      </div>
      <p class="small muted">Your pulls, votes and ideas are saved with your nickname. Only the facilitator sees them. They’re kept until the facilitator deletes the session. Open this in Safari or Chrome.</p>
      <button class="btn solid" type="submit" id="joinBtn">Join</button>
    </form>`;
  document.getElementById('joinForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (st.joining) return;
    const nick = document.getElementById('nick').value.trim().slice(0, 30);
    if (!nick) return;
    st.joining = true;
    document.getElementById('joinBtn').disabled = true;
    try {
      const res = await runTransaction(r(S(sid, 'counter')), (c) => (c || 0) + 1);
      await set(r(S(sid, 'feet', st.uid)), { n: res.snapshot.val(), at: serverTimestamp() });
      await set(r(S(sid, 'names', st.uid)), nick);
    } catch (err) { st.joining = false; fail(err); }
  });
}

function renderWaiting() {
  app.innerHTML = `<h1>You’re in.</h1><p class="muted">Look up at the wall. The next question appears here when it starts.</p>${offlineBox()}`;
}
function renderMessage(question, msg) { app.innerHTML = `${header(question)}<p class="status muted">${esc(msg)}</p>${offlineBox()}`; }

function renderSuggest(question) {
  const mine = st.mySugg[st.current] || {};
  app.innerHTML = `
    ${header(question, 'Suggesting')}
    <form id="sForm" class="card">
      <p class="small muted">Up to two ideas. Nobody sees them until the facilitator is ready.</p>
      ${[0, 1].map((i) => `
        <div class="field">
          <label for="s${i}">Idea ${i + 1}${i ? ' (optional)' : ''}</label>
          <input id="s${i}" type="text" maxlength="60" value="${esc(mine[i] || '')}">
          <div class="count"><span id="c${i}">${(mine[i] || '').length}</span>/60</div>
        </div>`).join('')}
      <button class="btn solid" type="submit">Send</button>
      <p id="sent" class="small muted ${mine[0] || mine[1] ? '' : 'hidden'}">Sent. You can still change them until the facilitator moves on.</p>
    </form>${offlineBox()}`;
  [0, 1].forEach((i) => {
    const el = document.getElementById('s' + i);
    el.addEventListener('input', () => { document.getElementById('c' + i).textContent = el.value.length; });
  });
  document.getElementById('sForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = {};
    [0, 1].forEach((i) => { const v = document.getElementById('s' + i).value.trim().slice(0, 60); if (v) val[i] = v; });
    try { await set(r(S(sid, 'sugg', st.current, st.uid)), Object.keys(val).length ? val : null); document.getElementById('sent').classList.remove('hidden'); } catch (err) { fail(err); }
  });
}

// Same shuffled order every time for this person and question (§4.3).
function seededShuffle(arr, seedStr) {
  let h = 2166136261;
  for (const ch of seedStr) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; const j = Math.abs(h) % (i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function renderFilter(question) {
  const cards = st.cards[st.current] || {}, votes = st.myVotes[st.current] || {};
  const order = seededShuffle(Object.keys(cards).sort(), st.uid + st.current);
  const next = order.find((c) => !votes[c]);
  const done = order.length - order.filter((c) => !votes[c]).length;
  if (!order.length) return renderMessage(question, 'Getting the suggestions ready…');
  if (!next) { app.innerHTML = `${header(question, 'Sorting')}<p class="status">All done. Waiting for the others…</p>${offlineBox()}`; return; }
  app.innerHTML = `
    ${header(question, `${done + 1} of ${order.length}`)}
    <div class="card">
      <p class="big">${esc(cards[next].text)}</p>
      <div class="vote">
        <button class="btn solid" data-v="a">Agree</button>
        <button class="btn solid" data-v="d">Disagree</button>
        <button class="btn" data-v="p">Pass</button>
      </div>
    </div>${offlineBox()}`;
  app.querySelectorAll('[data-v]').forEach((b) => b.addEventListener('click', async () => {
    app.querySelectorAll('[data-v]').forEach((x) => { x.disabled = true; });
    try { await set(r(S(sid, 'votes', st.current, st.uid, next)), b.dataset.v); } catch (err) { fail(err); }
  }));
}

function renderReady(question) {
  st.pull = null;
  const names = cornerNames(question);
  app.innerHTML = `
    ${header(question, 'Get ready')}
    <p class="status">${question.silent === false ? 'You can talk while pulling.' : 'Silent round: pull without talking.'}</p>
    <div class="card">
      <p class="small muted">In a moment you’ll drag from the centre towards what you want. The first 8 seconds are blind: the room can’t see where anyone points.</p>
      <ul class="opts">${names.slice(1).map((o) => `<li>${esc(o)}</li>`).join('')}<li class="muted">None of these</li></ul>
    </div>${offlineBox()}`;
}

function renderEnded(question) {
  const names = cornerNames(question), o = question.outcome || {};
  let msg = 'The round has ended.';
  if (o.kind === 'option') msg = 'Reached: ' + esc(names[o.corner] ?? '');
  else if (o.kind === 'none') msg = 'None of these';
  else if (o.kind === 'notyet') msg = 'Not yet';
  app.innerHTML = `${header(question, '')}<p class="status strong">${msg}</p><p class="hint">Look up: the room is talking. The next question appears here when it starts.</p>${offlineBox()}`;
}

// ---------- the tube foot pad ----------
const VB = 340, C = 170, RMAX = 102, DEAD = 14;   // viewBox units: full strength at RMAX, no pull inside DEAD
const PADX = 44, VBW = VB + 2 * PADX;             // side margins so long side labels fit on narrow phones
let raf = 0;
function renderPad(question) {
  cancelAnimationFrame(raf);
  const names = cornerNames(question), n = names.length - 1;
  const labels = names.map((text, k) => {
    // side labels start just beyond the longest pull line and run outwards, so the line never crosses them
    const a = cornerAngle(k, n), c = Math.cos(a), sn = Math.sin(a), side = Math.abs(c) > 0.3;
    const rad = side ? 112 : 136, x = ((C + PADX + rad * c) / VBW) * 100, y = ((C + VB * 0.04 + rad * sn) / (VB * 1.08)) * 100;
    const tf = side ? (c < 0 ? 'translate(-100%,-50%)' : 'translate(0,-50%)') : 'translate(-50%,-50%)';
    const al = side ? (c < 0 ? 'right' : 'left') : 'center';
    const w = side ? Math.min(30, (c < 0 ? x : 100 - x) - 1) : 36;   // never past the screen edge
    return `<div class="opt${k === 0 ? ' none' : ''}" data-k="${k}" style="left:${x}%;top:${y}%;width:${w.toFixed(1)}%;transform:${tf};text-align:${al}">${esc(text)}</div>`;
  }).join('');
  app.innerHTML = `
    ${header(question, '')}
    <p class="status" id="phaseLine"></p>
    <div class="pad-wrap" id="pad" role="application" aria-label="Drag from the centre towards the option you want. Further means stronger. Tap to renew. Drag back to the centre to let go.">
      <svg viewBox="${-PADX} ${-VB * 0.04} ${VBW} ${VB * 1.08}" aria-hidden="true">
        <circle cx="${C}" cy="${C}" r="9" fill="#d9d6d1"></circle>
        <line id="leg" x1="${C}" y1="${C}" x2="${C}" y2="${C}" stroke="#2f9bd6" stroke-width="12" stroke-linecap="round"></line>
        <circle id="touch" cx="${C}" cy="${C}" r="0" fill="rgba(43,39,36,0.12)"></circle>
      </svg>
      ${labels}
    </div>
    <p class="hint" id="hint"></p>
    ${offlineBox()}`;
  setupPad(question, n);
  paintOffline();
  tick();
}

let drag = null, holdTimer = 0, lastWrite = 0, lastLog = 0, pendingWrite = null;
function setupPad(question, n) {
  const pad = document.getElementById('pad');
  const toLocal = (ev) => {
    const b = pad.getBoundingClientRect(), scale = VBW / b.width;
    return { x: (ev.clientX - b.left) * scale - PADX - C, y: (ev.clientY - b.top) * scale - VB * 0.04 - C };
  };
  pad.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    pad.setPointerCapture(ev.pointerId);
    const p = toLocal(ev);
    drag = { id: ev.pointerId, t0: performance.now(), x0: p.x, y0: p.y, moved: false, started: false, last: p };
    // a held finger renews once a second (§5)
    clearInterval(holdTimer);
    holdTimer = setInterval(() => { if (drag && drag.started && st.pull && st.pull.s > 0) writePull(st.pull.a, st.pull.s, 'renew', true); }, 1000);
  });
  pad.addEventListener('pointermove', (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    const p = toLocal(ev);
    drag.last = p;
    if (!drag.moved && Math.hypot(p.x - drag.x0, p.y - drag.y0) < 8) return;
    drag.moved = true;
    applyPoint(p, drag.started ? 'move' : 'start');
    drag.started = true;
  });
  const end = (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    clearInterval(holdTimer);
    const p = toLocal(ev), quick = !drag.moved && performance.now() - drag.t0 < 350;
    drag = null;
    if (quick) { if (st.pull && st.pull.s > 0) { writePull(st.pull.a, st.pull.s, 'renew', true); flashTap(); } }
    else applyPoint(p, 'release', true);
  };
  pad.addEventListener('pointerup', end);
  pad.addEventListener('pointercancel', end);
}

function applyPoint(p, kind, force = false) {
  const len = Math.hypot(p.x, p.y);
  const s = len < DEAD ? 0 : Math.min(1, (len - DEAD) / (RMAX - DEAD));   // drag back to the centre lets go
  const a = s > 0 ? Math.atan2(p.y, p.x) : (st.pull?.a ?? 0);
  writePull(a, s, kind, force);
}

function writePull(a, s, kind, force) {
  const qid = st.current, question = q();
  if (!question || !(question.phase === 'blind' || question.phase === 'live')) return;
  a = Math.round(a * 10000) / 10000;
  s = Math.round(s * 1000) / 1000;
  st.pull = { a, s, t: serverNow() };
  const now = performance.now();
  const doWrite = () => { lastWrite = performance.now(); set(r(S(sid, 'pulls', qid, st.uid)), { a, s, t: serverTimestamp() }).catch((e) => console.warn(e)); };
  if (force || now - lastWrite > 100) { clearTimeout(pendingWrite); doWrite(); }   // 10 a second while dragging
  else { clearTimeout(pendingWrite); pendingWrite = setTimeout(doWrite, 100); }
  if (kind !== 'move' || now - lastLog > 250) {                                       // the log keeps 4 a second
    lastLog = now;
    push(r(S(sid, 'events', qid)), { u: st.uid, k: kind, a, s, t: serverTimestamp() }).catch((e) => console.warn(e));
  }
}

let tapAt = 0;
function flashTap() { tapAt = performance.now(); }

function tick() {
  const question = q(), leg = document.getElementById('leg');
  if (!question || !leg || !(question.phase === 'blind' || question.phase === 'live')) return;
  const now = serverNow(), p = st.pull, s = p?.s || 0;
  const held = s > 0 ? strength(p, now, question.liveAt) : 0, frac = s > 0 ? held / s : 0;
  const len = 9 + s * (RMAX - 9);
  const x2 = C + len * Math.cos(p?.a || 0), y2 = C + len * Math.sin(p?.a || 0);
  leg.setAttribute('x2', s > 0 ? x2 : C); leg.setAttribute('y2', s > 0 ? y2 : C);
  leg.setAttribute('opacity', s > 0 ? Math.max(0.5, frac).toFixed(2) : 0);
  const touch = document.getElementById('touch'), tp = (performance.now() - tapAt) / 500;
  if (drag && drag.last) { touch.setAttribute('cx', C + drag.last.x); touch.setAttribute('cy', C + drag.last.y); touch.setAttribute('r', 30); }
  else if (tp < 1) { touch.setAttribute('cx', C); touch.setAttribute('cy', C); touch.setAttribute('r', (20 + 40 * tp).toFixed(1)); touch.setAttribute('opacity', (1 - tp).toFixed(2)); }
  else touch.setAttribute('r', 0);
  if (!(tp < 1)) touch.setAttribute('opacity', 1);

  const n = cornerNames(question).length - 1;
  const near = s > 0 ? String(nearestCorner(p.a, n)) : '';
  document.querySelectorAll('.opt').forEach((el) => el.classList.toggle('near', el.dataset.k === near));

  const line = document.getElementById('phaseLine'), hint = document.getElementById('hint');
  if (question.phase === 'blind') {
    line.textContent = `Blind pull: ${Math.max(0, Math.ceil(((question.phaseAt || now) + BLIND_MS - now) / 1000))} s`;
    hint.textContent = s > 0 ? 'The room can’t see where you point yet.' : 'Drag from the centre towards what you want. Further means stronger.';
  } else {
    const left = ((question.endsAt || now) - now) / 1000;
    line.textContent = 'Live · ' + fmtClock(left) + ' left';
    hint.textContent = drag ? 'Holding on.' : s <= 0 ? 'Drag from the centre to pull. You can switch any time.'
      : frac < 0.99 ? 'Lifted: your pull fades to half and holds. Tap to renew, or drag back to the centre to let go.' : 'Pulling. Tap to renew.';
  }
  raf = requestAnimationFrame(tick);
}
