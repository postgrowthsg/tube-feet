// The wall: the whole sea star, projected. It never shows nicknames, numbers per option or controls (§6).
// It is the one place that runs the physics and decides when a round ends (§9).
import {
  r, S, param, whenSignedIn, ensureAnon, hostSignIn, onValue, get, set, update, runTransaction, serverNow, serverTimestamp,
} from './fb.js';
import {
  W, H, CX, CY, BLIND_MS, HOLD_MS, LAND_MS, OFFLINE_LET_GO_MS, DEFAULT_ROUND_SECS, ARRIVE, COLOURS, FONT,
  cornerNames, optionList, nearestCorner, edgePoint, strength, fmtClock,
} from './geo.js';
import * as E from './engine.js';

const sid = (param('s') || '').toUpperCase();
const FULL = param('look') === 'full';       // tile flips and tug-of-war arms come after the dry run (D11)
const $ = (id) => document.getElementById(id);
const cv = $('wall'), ctx = cv.getContext('2d');
const WALL_ID = Math.random().toString(36).slice(2, 10);

const st = {
  meta: null, questions: {}, feet: {}, online: {}, pulls: {}, sugg: {}, votes: {}, cards: {}, wall: null,
  qid: null, roundKey: '', g: null, gN: 0, star: null, seen: new Set(), offlineSince: {},
  holdK: -1, holdT: 0, ending: false, revealing: false, savedEnd: '', lastSave: 0, restoredKey: '', active: false,
  claimed: false, sawPre: '', sawLive: '',
};

$('fs').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {});
});
window.addEventListener('resize', fit);

boot();

async function boot() {
  if (!sid) { document.body.innerHTML = '<p style="padding:24px;font-family:sans-serif">Open the wall from the controls page (it needs ?s=CODE).</p>'; return; }
  let u = await whenSignedIn();
  if (!u && param('anon')) u = await ensureAnon();      // test helper only; the rules decide access
  if (!u || (u.isAnonymous && !param('anon'))) return showGate('');
  try { await get(r(S(sid, 'feet'))); } catch (e) {    // only the facilitator can read this
    return showGate('This account can’t open the wall. Sign in with the Postgrowth Google account.');
  }
  await Promise.all([document.fonts.load(`400 20px ${FONT}`), document.fonts.load(`600 20px ${FONT}`)]).catch(() => {});
  // one wall only (§9): if another screen is showing the wall right now, ask before taking over
  const w = (await get(r(S(sid, 'wall')))).val();
  await new Promise((res) => setTimeout(res, 600));    // let the server clock offset arrive
  if (w && w.id && serverNow() - (w.t || 0) < 4000) {
    $('gate').classList.remove('hidden');
    $('gate').innerHTML = `<h1>The wall is already open on another screen</h1>
      <p>Only one screen should run the wall, because it decides when each round ends.</p>
      <button class="btn solid" id="take">Show the wall here instead</button>`;
    await new Promise((res) => { $('take').onclick = res; });
    $('gate').classList.add('hidden');
  }
  $('stage').classList.remove('hidden');
  fit();
  listen();
  heartbeat();
  requestAnimationFrame(frame);
}

function showGate(msg) {
  $('gate').classList.remove('hidden');
  $('gateMsg').textContent = msg;
  $('signin').onclick = async () => { try { await hostSignIn(); location.reload(); } catch (e) { $('gateMsg').textContent = e.message; } };
}

// The controls watch this to know the wall is alive (§9).
function heartbeat() {
  // whichever screen claimed the wall last wins; an older one goes quiet
  const beat = () => {
    if (st.claimed && st.wall && st.wall.id && st.wall.id !== WALL_ID) { st.active = false; return; }
    st.claimed = true; st.active = true;
    set(r(S(sid, 'wall')), { id: WALL_ID, t: serverTimestamp() }).catch(() => {});
  };
  beat();
  setInterval(beat, 1000);
}

function listen() {
  onValue(r(S(sid, 'meta')), (s) => { st.meta = s.val(); switchQuestion(st.meta?.current || null); });
  onValue(r(S(sid, 'questions')), (s) => { st.questions = s.val() || {}; });
  onValue(r(S(sid, 'feet')), (s) => { st.feet = s.val() || {}; });
  onValue(r(S(sid, 'online')), (s) => {
    st.online = s.val() || {};
    const now = serverNow();
    for (const u of Object.keys(st.online)) {
      if (st.online[u] === true) delete st.offlineSince[u];
      else if (!st.offlineSince[u]) st.offlineSince[u] = now;
    }
  });
  onValue(r(S(sid, 'wall')), (s) => { st.wall = s.val(); });
}

const qListeners = new Set();
function switchQuestion(qid) {
  if (qid === st.qid) return;
  st.qid = qid; st.roundKey = '';
  if (!qid || qListeners.has(qid)) return;
  qListeners.add(qid);
  onValue(r(S(sid, 'pulls', qid)), (s) => { st.pulls[qid] = s.val() || {}; });
  onValue(r(S(sid, 'sugg', qid)), (s) => { st.sugg[qid] = s.val() || {}; });
  onValue(r(S(sid, 'votes', qid)), (s) => { st.votes[qid] = s.val() || {}; });
  onValue(r(S(sid, 'cards', qid)), (s) => { st.cards[qid] = s.val() || {}; });
}

const q = () => (st.qid ? st.questions[st.qid] : null);
const onlineIds = () => Object.keys(st.online).filter((u) => st.online[u] === true && st.feet[u]);
function hash(s) { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }

// Fit the 1280 × 720 stage to the window, sharp on high-density screens.
let view = { s: 1, ox: 0, oy: 0, dpr: 1 };
function fit() {
  const dpr = Math.min(2, window.devicePixelRatio || 1), w = window.innerWidth, h = window.innerHeight;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  cv.style.width = w + 'px'; cv.style.height = h + 'px';
  const s = Math.min(w / W, h / H);
  view = { s, ox: (w - W * s) / 2, oy: (h - H * s) / 2, dpr };
}
function begin() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = COLOURS.ground; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.setTransform(view.dpr * view.s, 0, 0, view.dpr * view.s, view.dpr * view.ox, view.dpr * view.oy);
}

// ---------- the frame loop ----------
let lastT = performance.now(), acc = 0;
function frame(t) {
  const dt = Math.min(0.1, (t - lastT) / 1000);
  lastT = t;
  try { tick(dt); } catch (e) { console.error(e); }
  requestAnimationFrame(frame);
}

function tick(dt) {
  begin();
  const question = q();
  const phase = question?.phase || 'waiting';
  if (!question || phase === 'waiting') return drawLobby(question);
  if (['suggest', 'review', 'filter'].includes(phase)) return drawPhaseScreen(question, phase);

  const names = cornerNames(question), n = names.length - 1;
  if (n < 2) return drawPhaseScreen(question, 'ready-empty');
  if (!st.g || st.gN !== n) { st.g = E.geometry(n); st.gN = n; }
  const g = st.g, now = serverNow();

  // a fresh round (or re-run) starts from the centre
  const key = st.qid + ':' + (question.attempt || 0) + ':' + (phase === 'ready' || phase === 'blind' ? 'pre' : question.liveAt || '');
  if (st.roundKey !== key) {
    const fresh = phase === 'ready' || phase === 'blind';
    if (fresh || !st.star || !st.roundKey.startsWith(st.qid + ':' + (question.attempt || 0) + ':')) {
      st.star = E.newStar(hash(st.qid + (question.attempt || 0)));
      st.holdK = -1; st.holdT = 0; st.ending = false;
      if (fresh) st.seen = new Set();
    }
    st.roundKey = key;
  }
  const star = st.star;

  // who counts for speed: feet online at some point in this question before the reveal (§6)
  const prefix = st.qid + ':' + (question.attempt || 0);
  if (phase === 'ready' || phase === 'blind') { onlineIds().forEach((u) => st.seen.add(u)); st.sawPre = prefix; }
  if (phase === 'live') st.sawLive = st.qid + ':' + question.liveAt;

  // restore the star's place after a reload mid-round
  if ((phase === 'live' || phase === 'ended') && st.restoredKey !== key) {
    st.restoredKey = key;
    if (!star.revealT && st.sawPre !== prefix) {     // this screen didn't watch the blind pull
      E.setAnchor(star, g, question.blind?.anchorK ?? null);
      star.revealT = star.t - 10;     // no landing animation after a reload
      get(r(S(sid, 'star', st.qid))).then((s) => {
        const v = s.val();
        if (v && v.liveAt === question.liveAt) { star.x = v.x; star.y = v.y; star.trail = v.trail || []; }
      }).catch(() => {});
    }
  }

  const liveAt = question.liveAt || 0;
  const pulls = livePulls(question, phase === 'ended' ? question.endedAt || now : now, n);
  const joined = question.nFeet || Math.max(1, st.seen.size, pulls.length);

  if (phase === 'blind' && now >= (question.phaseAt || now) + BLIND_MS) reveal(question, n);

  // physics on a fixed clock
  acc += dt;
  while (acc >= 1 / 60) {
    acc -= 1 / 60;
    E.step(star, g, 1 / 60, { live: phase === 'live', pulls, N: joined, tug: FULL });
  }
  if (phase === 'live' && !star.revealT) E.setAnchor(star, g, question.blind?.anchorK ?? null);

  // the tiles: where feet pull (only after the reveal)
  const beams = phase === 'live' || phase === 'ended'
    ? pulls.filter((p) => p.s > 0.02).map((p) => { const aim = edgePoint(p.a, n); return { a: Math.atan2(aim.y - star.y, aim.x - star.x), s: p.s, blind: p.blind }; })
    : [];
  E.updateTiles(g, star, beams, { show: beams.length > 0, joined, now: performance.now() / 1000, flips: FULL, instant: false });

  // endings
  if (phase === 'live') { checkEnd(question, g, n, now, dt); saveStar(question, now); }
  if (phase === 'ended') saveEnd(question, g, n);

  // ---- draw ----
  E.drawTiles(ctx, g);
  const endedAgo = phase === 'ended' ? (now - (question.endedAt || now)) / 1000 : -1;
  if (phase === 'ended') E.drawTrail(ctx, star, Math.min(1, Math.max(0, endedAgo / 0.8)));
  const o = question.outcome || {};
  const boldK = phase === 'ended' ? (o.kind === 'option' ? o.corner : o.kind === 'none' ? 0 : -1) : -1;
  E.drawLabels(ctx, g, names, boldK);
  E.drawQuestion(ctx, question.text || '', true);
  let hud = '';
  if (phase === 'ready') hud = question.silent === false ? 'Get ready · you can talk while pulling' : 'Get ready · silent round: pull without talking';
  else if (phase === 'blind') hud = `Blind pull · directions hidden · ${Math.max(0, Math.ceil(((question.phaseAt || now) + BLIND_MS - now) / 1000))} s`;
  else if (phase === 'live') hud = 'Live ' + fmtClock((now - liveAt) / 1000);
  else if (o.kind === 'option') hud = 'Reached: ' + (names[o.corner] || '');
  else if (o.kind === 'none') hud = 'None of these';
  else hud = 'Not yet';
  const holding = pulls.filter((p) => p.s > 0).length;
  const right = phase === 'ready' ? `${onlineIds().length} ${onlineIds().length === 1 ? 'foot' : 'feet'} joined` : `${holding} ${holding === 1 ? 'foot' : 'feet'} holding on`;
  E.drawHud(ctx, hud, right);
  const look = E.starLook(phase === 'live' || phase === 'ended' ? now - liveAt : null);
  E.drawStar(ctx, star, look.col, look.madre);
  if (!st.active) E.drawCentred(ctx, ['This screen is no longer the wall', 'Another screen took over. Close this one.'], 300, 34, COLOURS.ink);
}

// Every pull still holding, with how strongly it holds at time `at`.
function livePulls(question, at, n) {
  const pulls = st.pulls[st.qid] || {}, liveAt = question.liveAt || 0, out = [];
  for (const u of Object.keys(pulls)) {
    const p = pulls[u];
    if (!p || !(p.s > 0) || !st.feet[u]) continue;
    const off = st.offlineSince[u];
    if (off && at - off > OFFLINE_LET_GO_MS) continue;     // a phone gone for over 30 s lets go
    const s = strength(p, at, liveAt);
    if (s <= 0) continue;
    out.push({ u, a: p.a, s, blind: !!liveAt && (p.t || 0) < liveAt, corner: nearestCorner(p.a, n) });
  }
  return out;
}

// ---------- the reveal ----------
function reveal(question, n) {
  if (st.revealing || !st.active) return;
  st.revealing = true;
  const pulls = livePulls(question, serverNow(), n);
  const tally = Array.from({ length: n + 1 }, () => 0);
  pulls.forEach((p) => { tally[p.corner]++; });
  const pullers = pulls.length;
  const nFeet = Math.max(1, st.seen.size, pullers);
  let best = 0; tally.forEach((v, k) => { if (v > tally[best]) best = k; });
  const ties = tally.filter((v) => v === tally[best]).length;
  // anchor arm only if one option holds 40%+ of the blind pulls, no tie, and a third of feet pulled (§4.5)
  let anchorK = null, reason = '';
  if (pullers < nFeet / 3 || pullers === 0) reason = 'few pulled';
  else if (tally[best] < 0.4 * pullers || ties > 1) reason = 'split';
  else anchorK = best;
  runTransaction(r(S(sid, 'questions', st.qid)), (cur) => {
    if (!cur || cur.phase !== 'blind') return;     // already revealed
    const liveAt = serverNow();
    cur.phase = 'live';
    cur.liveAt = liveAt;
    cur.endsAt = liveAt + (cur.roundSecs || DEFAULT_ROUND_SECS) * 1000;
    cur.nFeet = nFeet;
    cur.blind = { tally, anchorK, reason, pullers };
    return cur;
  }).catch((e) => console.error(e)).finally(() => { st.revealing = false; });
}

// ---------- endings ----------
function checkEnd(question, g, n, now, dt) {
  if (st.ending || !st.active) return;
  const star = st.star;
  let near = -1;
  for (const v of g.V) if (Math.hypot(v.x - star.x, v.y - star.y) < ARRIVE) near = v.k;
  if (near >= 0 && near === st.holdK) {
    st.holdT += dt * 1000;
    if (st.holdT >= HOLD_MS) {
      const order = Array.isArray(question.order) ? question.order : optionList(question).map((_, i) => i);
      return endRound(near === 0 ? { kind: 'none', corner: 0 } : { kind: 'option', corner: near, k: order[near - 1] });
    }
  } else { st.holdK = near; st.holdT = 0; }
  if (question.endsAt && now >= question.endsAt) endRound({ kind: 'notyet' });
}

function endRound(outcome) {
  st.ending = true;
  runTransaction(r(S(sid, 'questions', st.qid)), (cur) => {
    if (!cur || cur.phase !== 'live') return;
    cur.phase = 'ended';
    cur.endedAt = serverNow();
    cur.outcome = outcome;
    return cur;
  }).catch((e) => { console.error(e); st.ending = false; });
}

function saveStar(question, now) {
  if (now - st.lastSave < 2000 || !st.active) return;
  st.lastSave = now;
  const s = st.star;
  set(r(S(sid, 'star', st.qid)), { x: Math.round(s.x), y: Math.round(s.y), trail: s.trail, liveAt: question.liveAt }).catch(() => {});
}

// After any ending (arrival, time, or End now): keep the trail and how close the star got to each corner.
function saveEnd(question, g, n) {
  const key = st.qid + ':' + question.liveAt;
  if (st.savedEnd === key || !st.active || !question.liveAt || st.sawLive !== key) return;   // only a wall that watched it live
  st.savedEnd = key;
  const s = st.star, pts = [[CX, CY], ...s.trail, [s.x, s.y]];
  const order = Array.isArray(question.order) ? question.order : optionList(question).map((_, i) => i);
  const close = {};
  g.V.forEach((v) => {
    const startD = Math.hypot(v.x - CX, v.y - CY);
    const best = Math.min(...pts.map((p) => Math.hypot(v.x - p[0], v.y - p[1])));
    const c = Math.max(0, Math.min(1, Math.round((1 - (best - ARRIVE) / (startD - ARRIVE)) * 100) / 100));
    close[v.k === 0 ? 'none' : 'o' + order[v.k - 1]] = c;
  });
  update(r(S(sid, 'star', st.qid)), { x: Math.round(s.x), y: Math.round(s.y), trail: s.trail, liveAt: question.liveAt }).catch(() => {});
  update(r(S(sid, 'questions', st.qid)), { close }).catch(() => {});
}

// ---------- screens without the star ----------
let qrCache = { url: '', qr: null };
function drawLobby(question) {
  const url = new URL('./?s=' + sid, location.href).href;
  if (qrCache.url !== url) {
    try { const qr = qrcode(0, 'M'); qr.addData(url); qr.make(); qrCache = { url, qr }; } catch (e) { qrCache = { url, qr: null }; }
  }
  const online = onlineIds().length;
  const qx = 200, qy = 170, size = 380;
  if (qrCache.qr) {
    const m = qrCache.qr.getModuleCount(), cell = size / m;
    ctx.fillStyle = COLOURS.ink;
    for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) if (qrCache.qr.isDark(i, j)) ctx.fillRect(qx + j * cell, qy + i * cell, Math.ceil(cell), Math.ceil(cell));
  }
  const x = 660;
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = COLOURS.ink;
  ctx.font = `600 44px ${FONT}`;
  E.wrap(ctx, st.meta?.title || 'Tube Feet', 520).slice(0, 2).forEach((ln, i) => ctx.fillText(ln, x, 230 + i * 52));
  ctx.font = `400 26px ${FONT}`;
  ctx.fillText('Scan to become one tube foot.', x, 330);
  ctx.fillStyle = COLOURS.muted; ctx.font = `400 22px ${FONT}`;
  ctx.fillText('Or go to ' + url.replace(/^https?:\/\//, '').replace(/\?.*$/, ''), x, 376);
  ctx.fillText('and type the code', x, 406);
  ctx.fillStyle = COLOURS.ink; ctx.font = `600 40px ${FONT}`;
  ctx.fillText(sid.split('').join(' '), x, 462);
  ctx.font = `400 24px ${FONT}`;
  ctx.fillText(`${online} ${online === 1 ? 'foot has' : 'feet have'} joined`, x, 530);
  if (question?.text) { ctx.fillStyle = COLOURS.muted; ctx.font = `400 20px ${FONT}`; E.wrap(ctx, 'Next: ' + question.text, 520).slice(0, 2).forEach((ln, i) => ctx.fillText(ln, x, 580 + i * 28)); }
}

function drawPhaseScreen(question, phase) {
  E.drawQuestion(ctx, question.text || '', false);
  const online = onlineIds().length;
  const sugg = st.sugg[st.qid] || {}, cards = st.cards[st.qid] || {}, votes = st.votes[st.qid] || {};
  if (phase === 'suggest') {
    const c = Object.keys(sugg).filter((u) => sugg[u] && Object.keys(sugg[u]).length).length;
    E.drawCentred(ctx, [`${c} of ${online} have suggested`, 'Up to two ideas each, on your phone. Nobody sees them yet.'], 360, 40);
  } else if (phase === 'review') {
    E.drawCentred(ctx, ['Tidying the suggestions', 'Merging duplicates and fixing typos. Sorting starts in a moment.'], 360, 40);
  } else if (phase === 'filter') {
    const total = Object.keys(cards).length;
    const done = Object.keys(votes).filter((u) => Object.keys(votes[u] || {}).length >= total && total > 0).length;
    E.drawCentred(ctx, [`${done} of ${online} finished sorting`, 'Agree, disagree or pass on each idea, on your phone.'], 300, 40);
    // what was removed or merged before sorting is shown to the room (D6)
    const tidy = question.tidy || {};
    const lines = [...(tidy.merged || []).map((m) => 'Merged: ' + m), ...(tidy.removed || []).map((m) => 'Removed: ' + m)];
    if (lines.length) {
      ctx.save(); ctx.textAlign = 'center'; ctx.fillStyle = COLOURS.muted; ctx.font = `400 19px ${FONT}`;
      ctx.fillText('Tidied before sorting', W / 2, 440);
      lines.slice(0, 7).forEach((ln, i) => ctx.fillText(ln.length > 90 ? ln.slice(0, 88) + '…' : ln, W / 2, 474 + i * 28));
      if (lines.length > 7) ctx.fillText(`and ${lines.length - 7} more`, W / 2, 474 + 7 * 28);
      ctx.restore();
    }
  } else {
    E.drawCentred(ctx, ['Getting the options ready'], 380, 36);
  }
}
