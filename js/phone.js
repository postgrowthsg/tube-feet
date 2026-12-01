// The participant's phone: you are one tube foot.
// You only ever see your own foot and the option directions, never the star (spec §5, Q-A).
import {
  db, r, S, param, ensureAnon, onValue, set, get, push, runTransaction, serverTimestamp, onDisconnect, serverNow,
} from './fb.js';
import { slotAngles, colourFor, adhesion, nearestPlace, BLIND_MS, esc } from './geo.js';

const app = document.getElementById('app');
const sid = (param('s') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const st = {
  uid: null, meta: undefined, foot: undefined, questions: {}, current: null,
  pull: null, mySugg: {}, cards: null, myVotes: {}, screenKey: '', joining: false,
};

if (!sid) {
  renderNoCode();
} else {
  start().catch((e) => fail(e));
}

function renderNoCode() {
  app.innerHTML = `
    <h1 class="big">Tube Feet</h1>
    <p>Scan the QR code on the wall, or type the session code.</p>
    <form id="codeForm" class="field">
      <label for="code">Session code</label>
      <input id="code" type="text" autocomplete="off" autocapitalize="characters" maxlength="8" required>
      <button class="btn solid" type="submit">Go</button>
    </form>`;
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
    if (cur !== st.current) st.pull = null;   // a new question starts with no pull
    st.current = cur;
    render();
  });
  onValue(r(S(sid, 'questions')), (s) => { st.questions = s.val() || {}; render(); });
  onValue(r(S(sid, 'feet', st.uid)), (s) => {
    st.foot = s.val();
    if (st.foot) goOnline();
    render();
  }, () => { st.foot = null; render(); });
}

let onlineSet = false;
function goOnline() {
  if (onlineSet) return;
  onlineSet = true;
  const me = r(S(sid, 'online', st.uid));
  onValue(r('.info/connected'), (s) => {
    if (s.val() === true) {
      onDisconnect(me).set(false).then(() => set(me, true)).catch(() => {});
    }
  });
}

// Per-question listeners, attached once per question.
const attached = new Set();
function attachQuestion(qid) {
  if (attached.has(qid)) return;
  attached.add(qid);
  onValue(r(S(sid, 'sugg', qid, st.uid)), (s) => { st.mySugg[qid] = s.val() || {}; }, () => {});
  onValue(r(S(sid, 'cards', qid)), (s) => { st.cards = st.cards || {}; st.cards[qid] = s.val() || {}; render(); }, () => {});
  onValue(r(S(sid, 'votes', qid, st.uid)), (s) => { st.myVotes[qid] = s.val() || {}; render(); }, () => {});
  get(r(S(sid, 'pulls', qid, st.uid))).then((s) => {
    if (s.exists() && st.current === qid) { st.pull = s.val(); }
  }).catch(() => {});
}

function q() { return st.current ? st.questions[st.current] : null; }
function optionList(question) {
  const o = question?.options;
  if (!o) return [];
  return Array.isArray(o) ? o.filter((x) => x != null) : Object.keys(o).sort().map((k) => o[k]);
}

// ---------- screens ----------

function render() {
  if (st.meta === undefined) return;
  if (st.meta === null) {
    app.innerHTML = `<h1 class="big">No session called ${esc(sid)}</h1><p>Check the code on the wall, or ask the facilitator.</p>`;
    st.screenKey = 'nosession';
    return;
  }
  if (st.foot === undefined) return;
  if (!st.foot) { renderJoin(); return; }

  const question = q();
  if (question) attachQuestion(st.current);
  const phase = question?.phase || 'waiting';
  let sub = '';
  if (phase === 'filter') {
    const cards = st.cards?.[st.current] || {};
    const left = Object.keys(cards).filter((c) => !(st.myVotes[st.current] || {})[c]).length;
    sub = `${Object.keys(cards).length}-${left}`;
  }
  // blind → live keeps the same pad on screen, so a drag in progress isn't interrupted
  const phaseKey = phase === 'blind' || phase === 'live' ? 'pad' : phase;
  const key = [st.current, phaseKey, sub, question?.text, JSON.stringify(question?.options || null), JSON.stringify(question?.outcome || null)].join('|');
  if (key === st.screenKey) return;
  st.screenKey = key;

  if (phase === 'suggest') return renderSuggest(question);
  if (phase === 'review') return renderMessage(question, 'The facilitator is gathering the suggestions…');
  if (phase === 'filter') return renderFilter(question);
  if (phase === 'ready') return renderReady(question);
  if (phase === 'blind' || phase === 'live') return renderPad(question);
  if (phase === 'ended') return renderEnded(question);
  renderWaiting();
}

function youLine() {
  const c = colourFor(st.foot.n);
  return `<div class="you"><span class="dot" style="background:${c.hex}"></span><span>You’re the ${c.name} foot on the wall</span></div>`;
}

function header(question, right = '') {
  const ids = Object.keys(st.questions).sort((a, b) => (st.questions[a].order ?? 0) - (st.questions[b].order ?? 0));
  const i = ids.indexOf(st.current) + 1;
  return `<div class="top"><span>question ${i} of ${ids.length}</span><span id="phaseTag">${right}</span></div>
          <div class="q">${esc(question.text)}</div>`;
}

function renderJoin() {
  if (st.screenKey === 'join') return;
  st.screenKey = 'join';
  app.innerHTML = `
    <h1 class="big">${esc(st.meta.title || 'Tube Feet')}</h1>
    <p>You’ll be one tube foot of a sea star. Together, everyone’s feet decide where it goes.</p>
    <form id="joinForm" class="card">
      <div class="field">
        <label for="nick">Your nickname</label>
        <input id="nick" type="text" maxlength="30" autocomplete="nickname" required>
      </div>
      <p class="small muted" style="margin:0">Only the facilitator sees your nickname, in the results afterwards. Results are kept until they delete the session.</p>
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
      const n = res.snapshot.val();
      await set(r(S(sid, 'feet', st.uid)), { n, at: serverTimestamp() });
      await set(r(S(sid, 'names', st.uid)), nick);
    } catch (err) {
      st.joining = false;
      fail(err);
    }
  });
}

function renderWaiting() {
  app.innerHTML = `
    <h1 class="big">You’re in.</h1>
    ${youLine()}
    <p class="muted">Look up at the wall. Waiting for the next question…</p>`;
}

function renderMessage(question, msg) {
  app.innerHTML = `${header(question)}<p class="muted">${esc(msg)}</p>${youLine()}`;
}

function renderSuggest(question) {
  const mine = st.mySugg[st.current] || {};
  app.innerHTML = `
    ${header(question, 'suggesting')}
    <form id="sForm" class="card">
      <p class="small muted" style="margin:0">Up to two ideas. Nobody sees them until the facilitator is ready.</p>
      ${[0, 1].map((i) => `
        <div class="field">
          <label for="s${i}">Idea ${i + 1}${i ? ' (optional)' : ''}</label>
          <input id="s${i}" type="text" maxlength="60" value="${esc(mine[i] || '')}">
          <div class="count"><span id="c${i}">${(mine[i] || '').length}</span>/60</div>
        </div>`).join('')}
      <button class="btn solid" type="submit">Send</button>
      <p id="sent" class="small muted ${mine[0] || mine[1] ? '' : 'hidden'}" style="margin:0">Sent. You can still change them until the facilitator moves on.</p>
    </form>
    ${youLine()}`;
  [0, 1].forEach((i) => {
    const el = document.getElementById('s' + i);
    el.addEventListener('input', () => { document.getElementById('c' + i).textContent = el.value.length; });
  });
  document.getElementById('sForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = {};
    [0, 1].forEach((i) => { const v = document.getElementById('s' + i).value.trim().slice(0, 60); if (v) val[i] = v; });
    try {
      await set(r(S(sid, 'sugg', st.current, st.uid)), Object.keys(val).length ? val : null);
      document.getElementById('sent').classList.remove('hidden');
    } catch (err) { fail(err); }
  });
}

// Same shuffled order every time for this person and question.
function seededShuffle(arr, seedStr) {
  let h = 2166136261;
  for (const ch of seedStr) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    h ^= h << 13; h ^= h >>> 17; h ^= h << 5;
    const j = Math.abs(h) % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function renderFilter(question) {
  const cards = st.cards?.[st.current] || {};
  const votes = st.myVotes[st.current] || {};
  const order = seededShuffle(Object.keys(cards).sort(), st.uid + st.current);
  const next = order.find((c) => !votes[c]);
  const done = order.length - order.filter((c) => !votes[c]).length;
  if (!order.length) return renderMessage(question, 'Getting the suggestions ready…');
  if (!next) {
    app.innerHTML = `${header(question, 'sorting')}<p>All done. Waiting for the others…</p>${youLine()}`;
    return;
  }
  app.innerHTML = `
    ${header(question, `${done + 1} of ${order.length}`)}
    <div class="card">
      <p class="big" style="margin:0">${esc(cards[next].text)}</p>
      <div class="vote">
        <button class="btn" data-v="a">Agree</button>
        <button class="btn" data-v="d">Disagree</button>
        <button class="btn quiet" data-v="p">Pass</button>
      </div>
    </div>
    ${youLine()}`;
  app.querySelectorAll('[data-v]').forEach((b) => b.addEventListener('click', async () => {
    app.querySelectorAll('[data-v]').forEach((x) => { x.disabled = true; });
    try { await set(r(S(sid, 'votes', st.current, st.uid, next)), b.dataset.v); } catch (err) { fail(err); }
  }));
}

function renderReady(question) {
  st.pull = null;   // a fresh (or re-run) round starts with no pull
  const opts = optionList(question);
  app.innerHTML = `
    ${header(question, 'get ready')}
    <p class="muted">The round starts soon. You’ll drag your foot towards what you want.</p>
    <ul>${opts.map((o) => `<li>${esc(o)}</li>`).join('')}<li class="muted">none of these</li></ul>
    ${youLine()}`;
}

function renderEnded(question) {
  const opts = optionList(question);
  const o = question.outcome || {};
  let msg = 'The round has ended.';
  if (o.kind === 'option') msg = `The star chose: ${esc(opts[o.k] ?? '')}`;
  else if (o.kind === 'none') msg = 'The star chose “none of these”. Time to rethink.';
  else if (o.kind === 'notyet') msg = 'Not yet: the room didn’t settle. Look at the wall.';
  app.innerHTML = `${header(question, 'ended')}<p class="big">${msg}</p><p class="muted">Talk it over. Waiting for the next question…</p>${youLine()}`;
}

// ---------- the tube foot pad ----------

let raf = 0;
function renderPad(question) {
  cancelAnimationFrame(raf);
  const opts = optionList(question);
  const n = opts.length;
  const slots = slotAngles(n);
  const c = colourFor(st.foot.n);
  const labels = opts.map((text, k) => {
    const a = slots.options[k];
    return `<div class="opt" data-k="${k}" style="left:${50 + 38 * Math.cos(a)}%;top:${50 + 38 * Math.sin(a)}%">${esc(text)}</div>`;
  }).join('') + `<div class="opt none" data-k="none" style="left:50%;top:${50 + 38}%">none of these</div>`;

  app.innerHTML = `
    ${header(question, '')}
    <div class="pad-wrap" id="pad" role="application" aria-label="Drag from the centre towards the option you want. Further means stronger. Tap to hold on.">
      <svg viewBox="0 0 340 340" aria-hidden="true">
        <circle cx="170" cy="170" r="118" fill="none" stroke="rgba(38,34,29,0.18)" stroke-width="1.2" stroke-dasharray="2 6"></circle>
        <circle cx="170" cy="170" r="30" fill="none" stroke="${c.hex}" stroke-opacity="0.18" stroke-width="4"></circle>
        <circle id="ring" cx="170" cy="170" r="30" fill="none" stroke="${c.hex}" stroke-width="4" stroke-linecap="round" stroke-dasharray="0 189" transform="rotate(-90 170 170)"></circle>
        <line id="leg" x1="170" y1="170" x2="170" y2="170" stroke="${c.hex}" stroke-width="4" stroke-linecap="round"></line>
        <circle cx="170" cy="170" r="17" fill="${c.hex}"></circle>
        <circle id="tip" cx="170" cy="170" r="0" fill="${c.hex}"></circle>
      </svg>
      ${labels}
    </div>
    <p class="small muted" style="margin:0">Drag towards what you want. Further means stronger. Let go and your pull slowly fades. Tap to hold on.</p>
    ${youLine()}`;
  setupPad(question, n);
  tick();
}

const RMAX = 118;      // pad px (in the 340 viewBox) for full strength
const DEAD = 16;       // drag this close to the centre = no pull
let drag = null;
let lastWrite = 0, lastLog = 0, pendingWrite = null;

function setupPad(question, n) {
  const pad = document.getElementById('pad');
  const toLocal = (ev) => {
    const b = pad.getBoundingClientRect();
    const scale = 340 / b.width;
    return { x: (ev.clientX - b.left) * scale - 170, y: (ev.clientY - b.top) * scale - 170 };
  };
  pad.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    pad.setPointerCapture(ev.pointerId);
    const p = toLocal(ev);
    drag = { id: ev.pointerId, t0: performance.now(), x0: p.x, y0: p.y, moved: false, started: false };
  });
  pad.addEventListener('pointermove', (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    const p = toLocal(ev);
    if (!drag.moved && Math.hypot(p.x - drag.x0, p.y - drag.y0) < 8) return;
    drag.moved = true;
    applyPoint(p, drag.started ? 'move' : 'start');
    drag.started = true;
  });
  const end = (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    const p = toLocal(ev);
    const quick = !drag.moved && performance.now() - drag.t0 < 350;
    drag = null;
    if (quick && st.pull && st.pull.s > 0) {
      writePull(st.pull.a, st.pull.s, 'renew', true);
    } else {
      applyPoint(p, 'release', true);
    }
  };
  pad.addEventListener('pointerup', end);
  pad.addEventListener('pointercancel', end);
}

function applyPoint(p, kind, force = false) {
  const len = Math.hypot(p.x, p.y);
  const s = len < DEAD ? 0 : Math.min(1, (len - DEAD) / (RMAX - DEAD));
  const a = s > 0 ? Math.atan2(p.y, p.x) : (st.pull?.a ?? 0);
  writePull(a, s, kind, force);
}

function writePull(a, s, kind, force) {
  const qid = st.current;
  a = Math.round(a * 10000) / 10000;
  s = Math.round(s * 1000) / 1000;
  st.pull = { a, s, t: serverNow() };   // local copy for the display
  const now = performance.now();
  const doWrite = () => {
    lastWrite = performance.now();
    set(r(S(sid, 'pulls', qid, st.uid)), { a, s, t: serverTimestamp() }).catch((e) => console.warn(e));
  };
  if (force || now - lastWrite > 100) { clearTimeout(pendingWrite); doWrite(); }
  else { clearTimeout(pendingWrite); pendingWrite = setTimeout(doWrite, 100); }
  if (kind !== 'move' || now - lastLog > 250) {
    lastLog = now;
    push(r(S(sid, 'events', qid)), { u: st.uid, k: kind, a, s, t: serverTimestamp() }).catch((e) => console.warn(e));
  }
}

function tick() {
  const question = q();
  const ring = document.getElementById('ring');
  if (!question || !ring || !(question.phase === 'blind' || question.phase === 'live')) return;
  const now = serverNow();
  const p = st.pull;
  const eff = adhesion(p, now, question.phase, question.liveAt);
  const s = p?.s || 0;
  const frac = s > 0 ? eff / s : 0;
  ring.setAttribute('stroke-dasharray', `${(frac * 188.5).toFixed(1)} 189`);
  const len = 17 + s * (RMAX - 17);
  const x2 = 170 + len * Math.cos(p?.a || 0), y2 = 170 + len * Math.sin(p?.a || 0);
  const leg = document.getElementById('leg'), tip = document.getElementById('tip');
  leg.setAttribute('x2', s > 0 ? x2 : 170); leg.setAttribute('y2', s > 0 ? y2 : 170);
  leg.setAttribute('opacity', s > 0 ? (0.35 + 0.65 * frac).toFixed(2) : 0);
  tip.setAttribute('cx', x2); tip.setAttribute('cy', y2); tip.setAttribute('r', s > 0 ? 11 : 0);
  tip.setAttribute('opacity', s > 0 ? (0.35 + 0.65 * frac).toFixed(2) : 0);

  const n = optionList(question).length;
  const near = s > 0 ? String(nearestPlace(p.a, n)) : '';
  document.querySelectorAll('.opt').forEach((el) => el.classList.toggle('near', el.dataset.k === near));

  const tag = document.getElementById('phaseTag');
  if (tag) {
    if (question.phase === 'blind') {
      const left = Math.max(0, Math.ceil((question.phaseAt + BLIND_MS - now) / 1000));
      tag.innerHTML = `<span class="pill">blind pull · ${left}s</span>`;
    } else {
      const left = Math.max(0, Math.ceil(((question.endsAt || now) - now) / 1000));
      tag.innerHTML = `<span class="pill">live · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}</span>`;
    }
  }
  raf = requestAnimationFrame(tick);
}
