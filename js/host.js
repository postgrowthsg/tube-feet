// Facilitator controls, designed phone-first (§3). Nicknames can appear here and in results, never on the wall.
import {
  r, S, param, whenSignedIn, ensureAnon, hostSignIn, hostSignOut, onValue, get, set, update, remove, runTransaction, serverTimestamp, serverNow,
} from './fb.js';
import {
  newCode, esc, optionList, cornerNames, shuffledOrder, cornerAngle, fmtClock, DEFAULT_ROUND_SECS,
} from './geo.js';
import { analyse } from './analyse.js';

const app = document.getElementById('app');
const sid = (param('s') || '').toUpperCase();
const anonTest = !!param('anon');
const qs = anonTest ? '&anon=1' : '';

const st = {
  meta: null, questions: {}, feet: {}, names: {}, online: {}, sugg: {}, votes: {}, cards: {}, events: {}, attempts: {}, wall: null,
  review: null, reviewFor: null,
};

boot();

async function boot() {
  let u = await whenSignedIn();
  if (!u && anonTest) u = await ensureAnon();
  if (!u || (u.isAnonymous && !anonTest)) return gate('');
  try { await get(r('sessions')); } catch (e) {
    return gate(`Signed in as ${u.email || 'a guest'}, but this account can’t run sessions. Use the Postgrowth Google account.`, true);
  }
  if (!sid) return sessionList();
  sessionView();
}

function gate(msg, canSignOut) {
  app.innerHTML = `
    <h1>Tube Feet · controls</h1>
    <p>Sign in with the Postgrowth Google account to run a session.</p>
    <div class="row"><button class="btn solid" id="in">Sign in with Google</button>${canSignOut ? '<button class="btn" id="out">Sign out</button>' : ''}</div>
    <p class="muted small">${esc(msg)}</p>`;
  document.getElementById('in').onclick = async () => { try { await hostSignIn(); location.reload(); } catch (e) { alert(e.message); } };
  if (canSignOut) document.getElementById('out').onclick = async () => { await hostSignOut(); location.reload(); };
}

// ---------- sessions list ----------
async function sessionList() {
  const all = (await get(r('sessions'))).val() || {};
  const list = Object.keys(all).map((k) => ({ sid: k, ...(all[k].meta || {}) })).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  app.innerHTML = `
    <h1>Tube Feet · sessions</h1>
    <form id="newForm" class="panel">
      <div class="field"><label for="title">New session name</label><input id="title" type="text" maxlength="80" placeholder="Postgrowth meetup, January" required></div>
      <button class="btn solid" type="submit">Create session</button>
    </form>
    <section class="list">
      ${list.length ? list.map((s) => `
        <div class="spread item">
          <div><div>${esc(s.title || '(untitled)')}</div><div class="tag">${esc(s.sid)} · ${s.createdAt ? new Date(s.createdAt).toLocaleString('en-SG', { timeZone: 'Asia/Singapore' }) : ''}</div></div>
          <div class="row"><a class="btn small" href="host.html?s=${esc(s.sid)}${qs}">Open</a><a class="btn small quiet" href="results.html?s=${esc(s.sid)}${qs}">Results</a></div>
        </div>`).join('') : '<p class="muted">No sessions yet.</p>'}
    </section>`;
  document.getElementById('newForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = newCode();
    await set(r(S(code, 'meta')), { title: document.getElementById('title').value.trim(), createdAt: serverTimestamp(), current: null });
    location.href = `host.html?s=${code}${qs}`;
  });
}

// ---------- one session ----------
function sessionView() {
  const joinUrl = new URL('./?s=' + sid, location.href).href;
  app.innerHTML = `
    <div class="spread"><a href="host.html${anonTest ? '?anon=1' : ''}" class="small">← All sessions</a><span class="tag">Code ${esc(sid)}</span></div>
    <h1 id="title"></h1>
    <div class="row">
      <a class="btn small" href="wall.html?s=${esc(sid)}${qs}" target="_blank" rel="noopener">Open the wall</a>
      <button class="btn small" id="copyJoin">Copy join link</button>
      <a class="btn small" href="results.html?s=${esc(sid)}${qs}" target="_blank" rel="noopener">Results</a>
    </div>
    <p class="small muted" id="people"></p>
    <p class="small" id="wallState"></p>
    <section id="now"></section>
    <section class="stack"><h2>Questions</h2><div id="queue" class="panel"></div></section>
    <section>
      <details id="addBox" class="panel" open>
        <summary>Add a question</summary>
        <form id="addForm" class="stack">
          <div class="field"><label for="qText">Question (one pick, e.g. “Which ONE thing should we start in 2027?”)</label><input id="qText" type="text" maxlength="140" required></div>
          <fieldset class="field plain">
            <legend class="label">Where do the options come from?</legend>
            <label class="chk"><input type="radio" name="mode" value="suggest" checked> Room suggests</label>
            <label class="chk"><input type="radio" name="mode" value="set"> I set the options</label>
          </fieldset>
          <div class="field" id="setOpts" hidden><label for="qOpts">Options, one per line (2 to 5, up to 32 characters)</label><textarea id="qOpts" rows="4"></textarea></div>
          <div class="row">
            <div class="field grow" id="nBox"><label for="qN">Options on the wall</label><select id="qN"><option>2</option><option>3</option><option selected>4</option><option>5</option></select></div>
            <div class="field grow"><label for="qSecs">Live round (seconds)</label><input id="qSecs" type="number" min="20" max="600" step="10" value="${DEFAULT_ROUND_SECS}"></div>
          </div>
          <label class="chk"><input type="checkbox" id="qSilent" checked> Silent round (the room pulls without talking; say so before Start)</label>
          <button class="btn solid" type="submit">Add question</button>
        </form>
      </details>
    </section>
    <section>
      <details class="panel" id="botBox"><summary>Test bots (dry run only)</summary>
        <p class="small muted">Bots join as extra feet and pull on their own: about half lean towards one option, some switch mid-round. Keep this page open while they run. They show in results as “Bot 1”, “Bot 2”…</p>
        <div class="row"><input id="botN" type="number" min="1" max="14" value="8" style="width:90px" aria-label="Number of bots"><button class="btn small" id="botAdd">Add bots</button><button class="btn small quiet" id="botRm">Remove all bots</button></div>
        <p class="small" id="botState"></p>
      </details>
    </section>
    <section>
      <details class="panel"><summary>Delete this session</summary>
        <p class="small">This deletes everything: questions, pulls, nicknames and results. It can’t be undone.</p>
        <button class="btn danger" id="del">Delete session ${esc(sid)}</button>
      </details>
    </section>`;

  document.getElementById('copyJoin').onclick = async () => {
    try { await navigator.clipboard.writeText(joinUrl); document.getElementById('copyJoin').textContent = 'Copied'; } catch { prompt('Join link', joinUrl); }
  };
  const form = document.getElementById('addForm');
  form.querySelectorAll('input[name=mode]').forEach((el) => el.addEventListener('change', () => {
    const own = form.mode.value === 'set';
    document.getElementById('setOpts').hidden = !own;
    document.getElementById('nBox').hidden = own;
  }));
  form.addEventListener('submit', addQuestion);
  document.getElementById('del').onclick = async () => {
    if (!confirm(`Delete session ${sid} and all its data? This can’t be undone.`)) return;
    stopBots();
    await remove(r(S(sid)));
    location.href = 'host.html' + (anonTest ? '?anon=1' : '');
  };
  document.getElementById('botAdd').onclick = () => addBots(Math.max(1, Math.min(14, parseInt(document.getElementById('botN').value, 10) || 8)));
  document.getElementById('botRm').onclick = removeBots;

  onValue(r(S(sid, 'meta')), (s) => {
    st.meta = s.val();
    if (!st.meta) { app.innerHTML = '<p>This session doesn’t exist (or was deleted). <a href="host.html">All sessions</a></p>'; return; }
    document.getElementById('title').textContent = st.meta.title || '(untitled)';
    attachCurrent();
    paint();
  });
  onValue(r(S(sid, 'questions')), (s) => { st.questions = s.val() || {}; paint(); });
  onValue(r(S(sid, 'feet')), (s) => { st.feet = s.val() || {}; paint(); });
  onValue(r(S(sid, 'names')), (s) => { st.names = s.val() || {}; paint(); });
  onValue(r(S(sid, 'online')), (s) => { st.online = s.val() || {}; paint(); });
  onValue(r(S(sid, 'wall')), (s) => { st.wall = s.val(); });
  setInterval(paintWall, 1000);
}

const attached = new Set();
function attachCurrent() {
  const qid = st.meta?.current;
  if (!qid || attached.has(qid)) return;
  attached.add(qid);
  onValue(r(S(sid, 'sugg', qid)), (s) => { st.sugg[qid] = s.val() || {}; paint(); });
  onValue(r(S(sid, 'votes', qid)), (s) => { st.votes[qid] = s.val() || {}; paint(); });
  onValue(r(S(sid, 'cards', qid)), (s) => { st.cards[qid] = s.val() || {}; paint(); });
  onValue(r(S(sid, 'events', qid)), (s) => { st.events[qid] = Object.values(s.val() || {}); });
  onValue(r(S(sid, 'attempts', qid)), (s) => { st.attempts[qid] = s.val() || {}; paint(); });
}

const ordered = () => Object.keys(st.questions).sort((a, b) => (st.questions[a].order ?? 0) - (st.questions[b].order ?? 0));
const onlineCount = () => Object.keys(st.online).filter((u) => st.online[u] === true && st.feet[u]).length;
const isBot = (u) => u.startsWith('bot-');

async function addQuestion(e) {
  e.preventDefault();
  const f = e.target;
  const text = document.getElementById('qText').value.trim();
  const mode = f.mode.value;
  const roundSecs = Math.max(20, Math.min(600, parseInt(document.getElementById('qSecs').value, 10) || DEFAULT_ROUND_SECS));
  const question = { text, mode, roundSecs, silent: document.getElementById('qSilent').checked, phase: 'waiting', order: Date.now(), attempt: 0 };
  if (mode === 'set') {
    const opts = document.getElementById('qOpts').value.split('\n').map((x) => x.trim()).filter(Boolean);
    if (opts.length < 2 || opts.length > 5) { alert('Please give 2 to 5 options, one per line.'); return; }
    if (opts.some((o) => o.length > 32)) { alert('Keep each option to 32 characters or fewer, so it fits on the wall and phones.'); return; }
    question.options = opts; question.n = opts.length; question.typed = true;
  } else question.n = parseInt(document.getElementById('qN').value, 10) || 4;
  const qid = 'q' + Date.now().toString(36);
  await set(r(S(sid, 'questions', qid)), question);
  if (!st.meta.current) await update(r(S(sid, 'meta')), { current: qid });
  f.reset();
  document.getElementById('qSecs').value = DEFAULT_ROUND_SECS;
  document.getElementById('qSilent').checked = true;
  document.getElementById('setOpts').hidden = true;
  document.getElementById('nBox').hidden = false;
}

// Don't redraw a box while someone is typing in it.
function busy(el) { return el && el.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName); }

let paintQueued = false;
function paint() {
  if (paintQueued) return;
  paintQueued = true;
  requestAnimationFrame(() => { paintQueued = false; paintPeople(); paintQueue(); paintNow(); paintBots(); });
}

function paintPeople() {
  const el = document.getElementById('people');
  if (!el) return;
  const total = Object.keys(st.feet).length, bots = Object.keys(st.feet).filter(isBot).length;
  el.textContent = `${onlineCount()} feet connected · ${total} joined in total${bots ? ` (${bots} bots)` : ''}`;
}

// The wall sends a heartbeat every second; if it stops during a round, offer a restart (§9).
function paintWall() {
  const el = document.getElementById('wallState');
  if (!el) return;
  const qq = st.meta?.current ? st.questions[st.meta.current] : null;
  const age = st.wall?.t ? serverNow() - st.wall.t : Infinity;
  const running = qq && ['ready', 'blind', 'live'].includes(qq.phase);
  if (age < 3000) { el.innerHTML = '<span class="muted">Wall: connected</span>'; return; }
  if (!running) { el.innerHTML = `<span class="muted">Wall: ${st.wall ? 'not open right now' : 'not opened yet'}. Open it on the projector laptop before the round.</span>`; return; }
  el.innerHTML = `<span class="warn">Wall: no signal for ${isFinite(age) ? Math.round(age / 1000) + ' s' : 'a while'}. Is the wall page open on the projector laptop?</span>
    ${qq.phase !== 'ready' ? ' <button class="btn small" id="restart">Restart this round</button>' : ''}`;
  const b = document.getElementById('restart');
  if (b) b.onclick = () => { if (confirm('Restart this round? This attempt is kept in the results, marked as interrupted.')) newAttempt(st.meta.current, 'interrupted'); };
}

function paintQueue() {
  const el = document.getElementById('queue');
  if (!el) return;
  const ids = ordered();
  if (!ids.length) { el.innerHTML = '<p class="muted">No questions yet. Add one below.</p>'; return; }
  const cur = st.meta?.current, curPhase = cur ? st.questions[cur]?.phase : null;
  const roundOn = ['suggest', 'review', 'filter', 'blind', 'live'].includes(curPhase);
  el.innerHTML = ids.map((id, i) => {
    const qq = st.questions[id], o = qq.outcome;
    const result = qq.parked ? ' · parked as an open thread' : qq.phase === 'ended' ? (o?.kind === 'option' ? ` · → ${esc(optionList(qq)[o.k])}` : o?.kind === 'none' ? ' · → none of these' : ' · → not yet') : '';
    return `<div class="qitem">
      <div class="txt"><div>${id === cur ? '<strong>Now:</strong> ' : ''}${esc(qq.text)}</div>
        <div class="tag">${qq.mode === 'set' ? 'set options' : 'room suggests'} · ${qq.roundSecs}s · ${qq.silent === false ? 'talking' : 'silent'} · ${esc(qq.phase)}${result}</div></div>
      <div class="row">
        ${i > 0 ? `<button class="btn small quiet" data-up="${id}" aria-label="Move up">↑</button>` : ''}
        ${id !== cur && !roundOn ? `<button class="btn small" data-go="${id}">Make current</button>` : ''}
        ${id !== cur ? `<button class="btn small quiet" data-rm="${id}" aria-label="Remove question">✕</button>` : ''}
      </div></div>`;
  }).join('');
  el.querySelectorAll('[data-up]').forEach((b) => { b.onclick = () => {
    const ids2 = ordered(), i = ids2.indexOf(b.dataset.up), a = ids2[i - 1], c = ids2[i];
    update(r(S(sid, 'questions')), { [`${a}/order`]: st.questions[c].order, [`${c}/order`]: st.questions[a].order });
  }; });
  el.querySelectorAll('[data-go]').forEach((b) => { b.onclick = () => update(r(S(sid, 'meta')), { current: b.dataset.go }); });
  el.querySelectorAll('[data-rm]').forEach((b) => { b.onclick = () => { if (confirm('Remove this question?')) remove(r(S(sid, 'questions', b.dataset.rm))); }; });
}

function setPhase(qid, phase, extra = {}) { return update(r(S(sid, 'questions', qid)), { phase, phaseAt: serverTimestamp(), ...extra }); }

let timerInt = 0;
function paintNow() {
  const box = document.getElementById('now');
  if (!box || busy(box)) return;
  clearInterval(timerInt);
  const qid = st.meta?.current, qq = qid ? st.questions[qid] : null;
  if (!qq) {
    box.innerHTML = `<div class="panel now"><p class="big">Nothing running.</p><p class="muted">Add a question, or make one current. Meanwhile the wall shows the join QR code.</p></div>`;
    return;
  }
  const phase = qq.phase || 'waiting', online = onlineCount();
  let body = '';
  if (phase === 'waiting') {
    body = `<p class="muted">The wall shows the join QR code. Open the question when the room is ready.</p>
      <button class="btn solid" id="open">Open question</button>`;
  } else if (phase === 'suggest') {
    const sugg = st.sugg[qid] || {};
    const c = Object.keys(sugg).filter((u) => sugg[u] && Object.keys(sugg[u]).length).length;
    body = `<p class="big">${c} of ${online} have suggested</p>
      <p class="muted small">Suggestions stay hidden until you press Done. There’s no timer: press it when it slows down.</p>
      <button class="btn solid" id="doneSugg">Done: tidy up suggestions</button>`;
  } else if (phase === 'review') body = reviewHtml(qid);
  else if (phase === 'filter') body = filterHtml(qid, qq, online);
  else if (phase === 'ready') {
    const opts = st.optDraft?.[qid] || optionList(qq);
    body = `<p class="small muted">Options on the wall (2 to 5, up to 32 characters). They’re placed in a random order each round.</p>
      <div id="optEdit" class="stack">
        ${opts.map((o, i) => `<div class="row"><input type="text" maxlength="32" value="${esc(o)}" data-opt="${i}" aria-label="Option ${i + 1}" class="grow"><button class="btn small quiet" data-delopt="${i}" aria-label="Remove option">✕</button></div>`).join('')}
      </div>
      <div class="row">${opts.length < 5 ? '<button class="btn small" id="addOpt">+ Option</button>' : ''}<button class="btn small" id="saveOpts">Save options</button></div>
      <div class="note">${qq.silent === false ? 'Tell the room: <strong>you can talk while pulling</strong>.' : 'Tell the room: <strong>silent round</strong>, pull without talking.'}${qq.typed || qq.edited ? ' You typed or edited these options yourself, so read them out before you start.' : ''}</div>
      <button class="btn blue" id="startRound" ${opts.length < 2 ? 'disabled' : ''}>Start the round (8 s blind pull first)</button>`;
  } else if (phase === 'blind') {
    body = `<p class="big">Blind pull…</p><p class="muted small">The wall reveals after 8 seconds.</p><button class="btn danger" id="endNow">End now</button>`;
  } else if (phase === 'live') {
    body = `<p class="big" id="left"></p><p class="muted small">Add time only when someone in the room asks.</p>
      <div class="row"><button class="btn" id="plus30">+30 s</button><button class="btn danger" id="endNow">End now</button></div>`;
  } else if (phase === 'ended') body = endedHtml(qid, qq);

  box.innerHTML = `<div class="panel now"><div class="tag">Now · ${esc(phase)}${qq.attempt ? ` · attempt ${qq.attempt + 1}` : ''}</div><p class="qtext">${esc(qq.text)}</p>${body}</div>`;
  wireNow(qid, qq, phase);
}

function endedHtml(qid, qq) {
  const o = qq.outcome || {}, cn = cornerNames(qq);
  const res = o.kind === 'option' ? `Reached: ${esc(cn[o.corner] ?? optionList(qq)[o.k])}` : o.kind === 'none' ? 'None of these' : `Not yet${o.by ? ' (you ended it)' : ''}`;
  const a = analyse(qq, st.events[qid] || [], st.names);
  // closeness after "Not yet" shows here and in results only, never on the wall (D4)
  let close = '';
  if (o.kind === 'notyet' && qq.close) {
    const opts = optionList(qq);
    const rows = opts.map((t, i) => [t, qq.close['o' + i] || 0]).concat([['None of these', qq.close.none || 0]]).sort((x, y) => y[1] - x[1]);
    close = `<div class="stack small"><div class="label">How close the star got</div>${rows.map(([t, v]) => `<div class="closeRow"><span>${esc(t)}</span><span class="bar"><i style="width:${Math.round(v * 100)}%"></i></span></div>`).join('')}</div>`;
  }
  const notYets = Object.values(st.attempts[qid] || {}).filter((x) => x.outcome?.kind === 'notyet').length + (o.kind === 'notyet' ? 1 : 0);
  const ids = ordered(), next = ids[ids.indexOf(qid) + 1];
  const park = o.kind === 'notyet' && notYets >= 2 && !qq.parked;
  return `<p class="big">${res}</p>
    <div class="note"><div class="label">Blind vs final (read out if you choose)</div>${esc(a.line)}</div>
    ${close}
    ${park ? '<p class="small">That’s a second “Not yet”. The plan: park it as an open thread and move on.</p>' : '<p class="muted small">Take your time talking it over. Nothing moves on until you say so.</p>'}
    <div class="row">
      ${park ? '<button class="btn solid" id="park">Park as an open thread</button>' : ''}
      ${next ? `<button class="btn ${park ? '' : 'solid'}" id="next">Next question</button>` : `<button class="btn ${park ? '' : 'solid'}" id="finish">Finish: back to the QR code</button>`}
      <button class="btn" id="rerun">Re-run this question</button>
    </div>`;
}

function wireNow(qid, qq, phase) {
  const $ = (id) => document.getElementById(id);
  if ($('open')) $('open').onclick = () => setPhase(qid, qq.mode === 'set' ? 'ready' : 'suggest', qq.mode === 'set' ? { order: shuffledOrder(optionList(qq).length) } : {});
  if ($('doneSugg')) $('doneSugg').onclick = () => { st.review = null; setPhase(qid, 'review'); };
  if (phase === 'review') wireReview(qid, qq);
  if (phase === 'filter') wireFilter(qid);
  if ($('startRound')) $('startRound').onclick = async () => {
    await saveOptions(qid);
    const fresh = st.questions[qid], n = optionList(fresh).length;
    await Promise.all([remove(r(S(sid, 'pulls', qid))), remove(r(S(sid, 'events', qid))), remove(r(S(sid, 'star', qid)))]);
    const order = Array.isArray(fresh.order) && fresh.order.length === n ? fresh.order : shuffledOrder(n);   // same places as the ready screen
    await setPhase(qid, 'blind', { order, outcome: null, blind: null, liveAt: null, endsAt: null, endedAt: null, close: null, nFeet: null });
  };
  if ($('saveOpts')) $('saveOpts').onclick = () => saveOptions(qid);
  // keep unsaved edits if the box redraws (someone joins, etc.)
  document.querySelectorAll('[data-opt]').forEach((el) => { el.oninput = () => { st.optDraft = { [qid]: [...document.querySelectorAll('[data-opt]')].map((x) => x.value) }; }; });
  if ($('addOpt')) $('addOpt').onclick = async () => {
    const opts = readOptEdits(); opts.push('New option'); st.optDraft = null;
    await update(r(S(sid, 'questions', qid)), { options: opts, n: opts.length, edited: true, order: shuffledOrder(opts.length) });
  };
  document.querySelectorAll('[data-delopt]').forEach((b) => { b.onclick = async () => {
    const opts = readOptEdits(); opts.splice(+b.dataset.delopt, 1); st.optDraft = null;
    await update(r(S(sid, 'questions', qid)), { options: opts, n: opts.length, edited: true, order: shuffledOrder(opts.length) });
  }; });
  if ($('plus30')) $('plus30').onclick = () => update(r(S(sid, 'questions', qid)), { endsAt: (qq.endsAt || serverNow()) + 30000, extended: (qq.extended || 0) + 30 });
  if ($('endNow')) $('endNow').onclick = () => {
    if (!confirm('End this round now? It will count as “not yet”.')) return;
    update(r(S(sid, 'questions', qid)), { phase: 'ended', endedAt: serverTimestamp(), outcome: { kind: 'notyet', by: 'facilitator' } });
  };
  if ($('rerun')) $('rerun').onclick = () => newAttempt(qid, 'rerun');
  if ($('park')) $('park').onclick = () => update(r(S(sid, 'questions', qid)), { parked: true });
  if ($('next')) $('next').onclick = () => { const ids = ordered(); update(r(S(sid, 'meta')), { current: ids[ids.indexOf(qid) + 1] }); };
  if ($('finish')) $('finish').onclick = () => update(r(S(sid, 'meta')), { current: null });
  if (phase === 'live') {
    const tickFn = () => { const now = serverNow(); if ($('left')) $('left').textContent = `${fmtClock(((qq.endsAt || now) - now) / 1000)} left`; };
    tickFn();
    timerInt = setInterval(tickFn, 500);
  }
}

// A re-run is a new attempt; the old one is kept for the results (§7).
async function newAttempt(qid, why) {
  const qq = st.questions[qid];
  const [pulls, events, star] = await Promise.all([get(r(S(sid, 'pulls', qid))), get(r(S(sid, 'events', qid))), get(r(S(sid, 'star', qid)))]);
  const keep = {};
  ['text', 'options', 'order', 'phaseAt', 'liveAt', 'endedAt', 'endsAt', 'outcome', 'blind', 'nFeet', 'close', 'roundSecs', 'silent', 'extended'].forEach((k) => { if (qq[k] !== undefined) keep[k] = qq[k]; });
  keep.why = why;
  keep.events = events.val() || null;
  keep.pulls = pulls.val() || null;
  keep.trail = star.val()?.trail || null;
  if (qq.liveAt || events.exists()) await set(r(S(sid, 'attempts', qid, String(qq.attempt || 0))), keep);
  await Promise.all([remove(r(S(sid, 'pulls', qid))), remove(r(S(sid, 'events', qid))), remove(r(S(sid, 'star', qid)))]);
  await setPhase(qid, 'ready', { order: shuffledOrder(optionList(qq).length), attempt: (qq.attempt || 0) + 1, outcome: null, blind: null, liveAt: null, endsAt: null, endedAt: null, close: null, nFeet: null, extended: null });
}

function readOptEdits() { return [...document.querySelectorAll('[data-opt]')].map((el) => el.value.trim().slice(0, 32)).filter(Boolean); }
async function saveOptions(qid) {
  const opts = readOptEdits();
  st.optDraft = null;
  const before = optionList(st.questions[qid]);
  if (opts.length >= 2) await update(r(S(sid, 'questions', qid)), { options: opts, n: opts.length, ...(JSON.stringify(opts) !== JSON.stringify(before) ? { edited: true } : {}), ...(opts.length !== before.length ? { order: shuffledOrder(opts.length) } : {}) });
}

// ---------- review: merge, fix, remove (without names: the review is about ideas, not people) ----------
function buildReview(qid) {
  if (st.reviewFor === qid && st.review) return;
  const sugg = st.sugg[qid] || {}, list = [];
  for (const u of Object.keys(sugg)) for (const k of Object.keys(sugg[u] || {})) list.push({ id: `${u}-${k}`, text: sugg[u][k], orig: sugg[u][k], n: 1, merged: [], sel: false });
  list.sort((a, b) => a.text.localeCompare(b.text));
  st.review = list; st.removed = []; st.reviewFor = qid;
}

function reviewHtml(qid) {
  buildReview(qid);
  const list = st.review;
  return `<p class="muted small">${list.length} suggestions. Fix typos, tick duplicates and merge them, remove anything off-topic. The wall will list what you merged or removed.</p>
    <div id="revList">
      ${list.map((s, i) => `<div class="sugg">
        <input type="checkbox" data-sel="${i}" ${s.sel ? 'checked' : ''} aria-label="Select for merging">
        <input type="text" maxlength="60" value="${esc(s.text)}" data-edit="${i}" aria-label="Suggestion text">
        <span class="tag">${s.n > 1 ? `×${s.n}` : ''}</span>
        <button class="btn small quiet" data-del="${i}" aria-label="Remove suggestion">✕</button>
      </div>`).join('') || '<p class="muted">No suggestions came in. You can type options by hand instead.</p>'}
    </div>
    <div class="row"><button class="btn small" id="merge">Merge ticked</button><button class="btn solid" id="toFilter" ${list.length ? '' : 'disabled'}>Start sorting (agree / disagree)</button></div>
    <details><summary class="small">Skip sorting and type the options by hand</summary><button class="btn small" id="byHand">Use the first ones as options, then edit</button></details>`;
}

function wireReview(qid, qq) {
  const box = document.getElementById('now');
  box.querySelectorAll('[data-sel]').forEach((el) => { el.onchange = () => { st.review[+el.dataset.sel].sel = el.checked; }; });
  box.querySelectorAll('[data-edit]').forEach((el) => { el.oninput = () => { st.review[+el.dataset.edit].text = el.value; }; });
  box.querySelectorAll('[data-del]').forEach((el) => { el.onclick = () => { const [gone] = st.review.splice(+el.dataset.del, 1); st.removed.push(gone.text); rePaint(); }; });
  const m = document.getElementById('merge');
  if (m) m.onclick = () => {
    const sel = st.review.filter((s) => s.sel);
    if (sel.length < 2) { alert('Tick two or more to merge.'); return; }
    const keep = sel[0];
    keep.merged = [...keep.merged, ...sel.slice(1).flatMap((s) => [s.text, ...s.merged])];
    keep.n = sel.reduce((t, s) => t + s.n, 0); keep.sel = false;
    st.review = st.review.filter((s) => !s.sel || s === keep);
    rePaint();
  };
  const go = document.getElementById('toFilter');
  if (go) go.onclick = async () => {
    const cards = {};
    st.review.forEach((s, i) => { const t = s.text.trim().slice(0, 60); if (t) cards['c' + String(i).padStart(2, '0')] = { text: t, from: s.n, r: Math.random() }; });
    const tidy = { merged: st.review.filter((s) => s.merged.length).map((s) => `${s.merged.join(', ')} → ${s.text.trim()}`), removed: st.removed.slice() };
    await set(r(S(sid, 'cards', qid)), cards);
    await setPhase(qid, 'filter', { tidy });
  };
  const bh = document.getElementById('byHand');
  if (bh) bh.onclick = async () => {
    const opts = st.review.map((s) => s.text.trim().slice(0, 32)).filter(Boolean).slice(0, Math.max(2, qq.n || 4));
    while (opts.length < 2) opts.push('Option ' + (opts.length + 1));
    await update(r(S(sid, 'questions', qid)), { options: opts, n: opts.length, edited: true });
    await setPhase(qid, 'ready', { order: shuffledOrder(opts.length) });
  };
}
function rePaint() { const box = document.getElementById('now'); if (document.activeElement && box.contains(document.activeElement)) document.activeElement.blur(); paintNow(); }

// ---------- filter: live ranking, lock the top N ----------
function ranking(qid) {
  const cards = st.cards[qid] || {}, votes = st.votes[qid] || {};
  const rows = Object.keys(cards).sort().map((cid) => {
    let a = 0, d = 0, p = 0;
    for (const u of Object.keys(votes)) { const v = votes[u]?.[cid]; if (v === 'a') a++; else if (v === 'd') d++; else if (v === 'p') p++; }
    return { cid, text: cards[cid].text, a, d, p, score: a - d, tie: cards[cid].r ?? 0 };
  });
  rows.sort((x, y) => y.score - x.score || y.a - x.a || x.tie - y.tie);   // agrees minus disagrees; ties: more agrees, then a stored random number (§4.3)
  return rows;
}

function filterHtml(qid, qq, online) {
  const total = Object.keys(st.cards[qid] || {}).length, votes = st.votes[qid] || {};
  const done = Object.keys(votes).filter((u) => Object.keys(votes[u] || {}).length >= total && total > 0).length;
  const rows = ranking(qid), n = qq.n || 4;
  return `<p class="big">${done} of ${online} finished sorting</p>
    <div class="wide"><table><thead><tr><th>#</th><th>Suggestion</th><th>Agree</th><th>Disagree</th><th>Pass</th></tr></thead><tbody>
      ${rows.map((x, i) => `<tr${i < n ? ' class="top"' : ''}><td>${i + 1}</td><td>${esc(x.text)}${x.text.length > 32 ? ' <span class="warn small">(over 32 characters: shorten in the next step)</span>' : ''}</td><td>${x.a}</td><td>${x.d}</td><td>${x.p}</td></tr>`).join('')}
    </tbody></table></div>
    <div class="row"><label for="lockN" class="small muted">Put the top</label><select id="lockN" style="width:auto">${[2, 3, 4, 5].map((k) => `<option ${k === n ? 'selected' : ''}>${k}</option>`).join('')}</select><span class="small muted">on the wall</span></div>
    <button class="btn solid" id="lock">Lock options</button>`;
}

function wireFilter(qid) {
  const b = document.getElementById('lock');
  if (!b) return;
  b.onclick = async () => {
    const n = parseInt(document.getElementById('lockN').value, 10) || 4;
    const full = ranking(qid).slice(0, n).map((x) => x.text);
    const opts = full.map((t) => t.slice(0, 32));
    while (opts.length < 2) opts.push('Option ' + (opts.length + 1));
    await update(r(S(sid, 'questions', qid)), { options: opts, n: opts.length, ...(full.some((t) => t.length > 32) ? { edited: true } : {}) });
    await setPhase(qid, 'ready', { order: shuffledOrder(opts.length) });
  };
}

// ---------- test bots ----------
// Bots are extra feet for the dry run (§10). They pull like people in the simulation: about half lean
// to one favourite option, the rest spread out; some switch to the favourite mid-round; two in three renew.
let botTimer = 0, botPlan = { key: '', bots: {} };
function paintBots() {
  const el = document.getElementById('botState');
  if (!el) return;
  const bots = Object.keys(st.feet).filter(isBot).length;
  el.textContent = bots ? `${bots} bots in the session. They pull during each round while this page stays open.` : '';
  if (bots && !botTimer) botTimer = setInterval(botTick, 250);
  if (!bots) stopBots();
}
function stopBots() { clearInterval(botTimer); botTimer = 0; }

async function addBots(k) {
  const existing = Object.keys(st.feet).filter(isBot).length;
  for (let i = 0; i < k; i++) {
    const res = await runTransaction(r(S(sid, 'counter')), (c) => (c || 0) + 1);
    const uid = `bot-${existing + i + 1}-${Math.random().toString(36).slice(2, 6)}`;
    await set(r(S(sid, 'feet', uid)), { n: res.snapshot.val(), at: serverTimestamp() });
    await set(r(S(sid, 'names', uid)), `Bot ${existing + i + 1}`);
    await set(r(S(sid, 'online', uid)), true);
  }
}
async function removeBots() {
  const ids = Object.keys(st.feet).filter(isBot);
  const upd = {};
  ids.forEach((u) => { upd[`feet/${u}`] = null; upd[`names/${u}`] = null; upd[`online/${u}`] = null; });
  if (ids.length) await update(r(S(sid)), upd);
  stopBots();
}

function botTick() {
  const qid = st.meta?.current, qq = qid ? st.questions[qid] : null;
  if (!qq || !(qq.phase === 'blind' || qq.phase === 'live')) return;
  const n = optionList(qq).length, now = serverNow();
  const key = qid + ':' + (qq.attempt || 0);
  if (botPlan.key !== key) {
    const fav = 1 + Math.floor(Math.random() * n);
    botPlan = { key, fav, bots: {} };
    Object.keys(st.feet).filter(isBot).forEach((u) => {
      const leans = Math.random() < 0.5, corner = leans ? fav : Math.floor(Math.random() * (n + 1));
      botPlan.bots[u] = {
        corner, s: 0.6 + Math.random() * 0.4, at: 1000 + Math.random() * 5000, done: false,
        renew: Math.random() < 2 / 3 ? 15000 + Math.random() * 15000 : 0, last: 0,
        switchAt: !leans && Math.random() < 0.35 ? 10000 + Math.random() * 25000 : 0, switched: false,
      };
    });
  }
  const t0 = qq.phaseAt || now;
  for (const [u, b] of Object.entries(botPlan.bots)) {
    if (!st.feet[u]) continue;
    const since = now - t0;
    let write = false, kind = 'start';
    if (!b.done && since >= b.at) { b.done = true; write = true; }
    if (qq.phase === 'live' && qq.liveAt) {
      const live = now - qq.liveAt;
      if (b.switchAt && !b.switched && live >= b.switchAt) { b.switched = true; b.corner = botPlan.fav; write = true; kind = 'move'; }
      else if (b.done && b.renew && now - b.last >= b.renew) { write = true; kind = 'renew'; }
    }
    if (!write) continue;
    b.last = now;
    const a = Math.round((cornerAngle(b.corner, n) + (Math.random() - 0.5) * 0.12) * 10000) / 10000;
    const s = Math.round(b.s * 1000) / 1000;
    set(r(S(sid, 'pulls', qid, u)), { a, s, t: serverTimestamp() }).catch(() => {});
    set(r(S(sid, 'events', qid, u + '-' + Math.round(now))), { u, k: kind, a, s, t: serverTimestamp() }).catch(() => {});
  }
}
