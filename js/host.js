// Facilitator controls. Works on a phone or a laptop (spec §3, Q15). Nicknames appear here, never on the wall.
import {
  r, S, param, whenSignedIn, ensureAnon, hostSignIn, hostSignOut, onValue, get, set, update, remove, serverTimestamp, serverNow,
} from './fb.js';
import { newCode, esc, colourFor } from './geo.js';

const app = document.getElementById('app');
const sid = (param('s') || '').toUpperCase();
const anonTest = !!param('anon');
const qs = anonTest ? '&anon=1' : '';

const st = {
  meta: null, questions: {}, feet: {}, names: {}, online: {}, sugg: {}, votes: {}, cards: {},
  review: null, reviewFor: null,
};

boot();

async function boot() {
  let u = await whenSignedIn();
  if (!u && anonTest) u = await ensureAnon();
  if (!u || (u.isAnonymous && !anonTest)) return gate('');
  try {
    await get(r('sessions'));
  } catch (e) {
    return gate(`Signed in as ${u.email || 'a guest'}, but this account can’t run sessions. Use the Postgrowth Google account.`, true);
  }
  if (!sid) return sessionList();
  sessionView();
}

function gate(msg, canSignOut) {
  app.innerHTML = `
    <h1>Tube Feet · controls</h1>
    <p>Sign in with the Postgrowth Google account to run a session.</p>
    <div class="row">
      <button class="btn solid" id="in">Sign in with Google</button>
      ${canSignOut ? '<button class="btn" id="out">Sign out</button>' : ''}
    </div>
    <p class="muted small">${esc(msg)}</p>`;
  document.getElementById('in').onclick = async () => {
    try { await hostSignIn(); location.reload(); } catch (e) { alert(e.message); }
  };
  if (canSignOut) document.getElementById('out').onclick = async () => { await hostSignOut(); location.reload(); };
}

// ---------- sessions list ----------

async function sessionList() {
  const snap = await get(r('sessions'));
  const all = snap.val() || {};
  const list = Object.keys(all).map((k) => ({ sid: k, ...(all[k].meta || {}) })).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  app.innerHTML = `
    <h1>Tube Feet · sessions</h1>
    <form id="newForm" class="box">
      <div class="field"><label for="title">New session name</label><input id="title" type="text" maxlength="80" placeholder="Postgrowth meetup, 20 Dec" required></div>
      <button class="btn solid" type="submit">Create session</button>
    </form>
    <section>
      ${list.length ? list.map((s) => `
        <div class="row" style="justify-content:space-between;border-top:1px solid var(--rule);padding-top:10px">
          <div><div>${esc(s.title || '(untitled)')}</div><div class="tag">${esc(s.sid)} · ${s.createdAt ? new Date(s.createdAt).toLocaleString('en-SG') : ''}</div></div>
          <div class="row"><a class="btn small" href="host.html?s=${esc(s.sid)}${qs}">Open</a><a class="btn small" href="results.html?s=${esc(s.sid)}${qs}">Results</a></div>
        </div>`).join('') : '<p class="muted">No sessions yet.</p>'}
    </section>`;
  document.getElementById('newForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = document.getElementById('title').value.trim();
    const code = newCode();
    await set(r(S(code, 'meta')), { title, createdAt: serverTimestamp(), current: null });
    location.href = `host.html?s=${code}${qs}`;
  });
}

// ---------- one session ----------

function sessionView() {
  const joinUrl = new URL('./?s=' + sid, location.href).href;
  app.innerHTML = `
    <div class="row" style="justify-content:space-between">
      <a href="host.html${anonTest ? '?anon=1' : ''}" class="small">← all sessions</a>
      <span class="tag">code ${esc(sid)}</span>
    </div>
    <h1 id="title"></h1>
    <div class="row">
      <a class="btn small" href="wall.html?s=${esc(sid)}${qs}" target="_blank" rel="noopener">Open the wall</a>
      <button class="btn small" id="copyJoin">Copy join link</button>
      <a class="btn small" href="results.html?s=${esc(sid)}${qs}" target="_blank" rel="noopener">Results</a>
    </div>
    <p class="small muted" id="people"></p>
    <section id="now"></section>
    <section>
      <h2>Questions</h2>
      <div id="queue" class="box"></div>
    </section>
    <section>
      <details id="addBox" class="box" open>
        <summary>Add a question</summary>
        <form id="addForm" style="display:flex;flex-direction:column;gap:12px">
          <div class="field"><label for="qText">Question</label><input id="qText" type="text" maxlength="140" required></div>
          <fieldset class="field" style="border:0;padding:0;margin:0">
            <legend class="small muted">Where do the options come from?</legend>
            <label class="chk"><input type="radio" name="mode" value="suggest" checked> Room suggests</label>
            <label class="chk"><input type="radio" name="mode" value="set"> I set the options</label>
          </fieldset>
          <div class="field" id="setOpts" hidden>
            <label for="qOpts">Options, one per line (2 to 5)</label>
            <textarea id="qOpts" rows="4"></textarea>
          </div>
          <div class="row">
            <div class="field" id="nBox" style="flex:1 1 140px"><label for="qN">Options on the wall</label>
              <select id="qN"><option>2</option><option>3</option><option selected>4</option><option>5</option></select></div>
            <div class="field" style="flex:1 1 140px"><label for="qSecs">Round length (seconds)</label>
              <input id="qSecs" type="number" min="20" max="600" step="10" value="90"></div>
          </div>
          <button class="btn solid" type="submit">Add question</button>
        </form>
      </details>
    </section>
    <section>
      <details class="box"><summary>Delete this session</summary>
        <p class="small">This deletes everything: questions, pulls, nicknames and results. It can’t be undone.</p>
        <button class="btn danger" id="del">Delete session ${esc(sid)}</button>
      </details>
    </section>`;

  document.getElementById('copyJoin').onclick = async () => {
    try { await navigator.clipboard.writeText(joinUrl); document.getElementById('copyJoin').textContent = 'Copied'; } catch { prompt('Join link', joinUrl); }
  };
  const form = document.getElementById('addForm');
  form.querySelectorAll('input[name=mode]').forEach((el) => el.addEventListener('change', () => {
    const set_ = form.mode.value === 'set';
    document.getElementById('setOpts').hidden = !set_;
    document.getElementById('nBox').hidden = set_;
  }));
  form.addEventListener('submit', addQuestion);
  document.getElementById('del').onclick = async () => {
    if (!confirm(`Delete session ${sid} and all its data? This can’t be undone.`)) return;
    await remove(r(S(sid)));
    location.href = 'host.html' + (anonTest ? '?anon=1' : '');
  };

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
}

const attached = new Set();
function attachCurrent() {
  const qid = st.meta?.current;
  if (!qid || attached.has(qid)) return;
  attached.add(qid);
  onValue(r(S(sid, 'sugg', qid)), (s) => { st.sugg[qid] = s.val() || {}; paint(); });
  onValue(r(S(sid, 'votes', qid)), (s) => { st.votes[qid] = s.val() || {}; paint(); });
  onValue(r(S(sid, 'cards', qid)), (s) => { st.cards[qid] = s.val() || {}; paint(); });
}

const ordered = () => Object.keys(st.questions).sort((a, b) => (st.questions[a].order ?? 0) - (st.questions[b].order ?? 0));
const onlineCount = () => Object.keys(st.online).filter((u) => st.online[u] === true && st.feet[u]).length;
const optionList = (question) => {
  const o = question?.options;
  if (!o) return [];
  return Array.isArray(o) ? o.filter((x) => x != null) : Object.keys(o).sort().map((k) => o[k]);
};
const nick = (u) => st.names[u] || '(no name)';

async function addQuestion(e) {
  e.preventDefault();
  const f = e.target;
  const text = document.getElementById('qText').value.trim();
  const mode = f.mode.value;
  const roundSecs = Math.max(20, Math.min(600, parseInt(document.getElementById('qSecs').value, 10) || 90));
  const q = { text, mode, roundSecs, phase: 'waiting', order: Date.now() };
  if (mode === 'set') {
    const opts = document.getElementById('qOpts').value.split('\n').map((x) => x.trim().slice(0, 60)).filter(Boolean);
    if (opts.length < 2 || opts.length > 5) { alert('Please give 2 to 5 options, one per line.'); return; }
    q.options = opts;
    q.n = opts.length;
  } else {
    q.n = parseInt(document.getElementById('qN').value, 10) || 4;
  }
  const qid = 'q' + Date.now().toString(36);
  await set(r(S(sid, 'questions', qid)), q);
  if (!st.meta.current) await update(r(S(sid, 'meta')), { current: qid });
  f.reset();
  document.getElementById('setOpts').hidden = true;
  document.getElementById('nBox').hidden = false;
}

// Don't redraw a box while someone is typing in it.
function busy(el) { return el && el.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName); }

let paintQueued = false;
function paint() {
  if (paintQueued) return;
  paintQueued = true;
  requestAnimationFrame(() => { paintQueued = false; paintPeople(); paintQueue(); paintNow(); });
}

function paintPeople() {
  const el = document.getElementById('people');
  if (!el) return;
  const total = Object.keys(st.feet).length;
  el.textContent = `${onlineCount()} feet connected · ${total} joined in total`;
}

function paintQueue() {
  const el = document.getElementById('queue');
  if (!el) return;
  const ids = ordered();
  if (!ids.length) { el.innerHTML = '<p class="muted" style="margin:0">No questions yet. Add one below.</p>'; return; }
  const cur = st.meta?.current;
  const curPhase = cur ? st.questions[cur]?.phase : null;
  const roundOn = ['suggest', 'review', 'filter', 'blind', 'live'].includes(curPhase);
  el.innerHTML = ids.map((id, i) => {
    const qq = st.questions[id];
    const o = qq.outcome;
    const result = qq.phase === 'ended' ? (o?.kind === 'option' ? `→ ${esc(optionList(qq)[o.k])}` : o?.kind === 'none' ? '→ none of these' : '→ not yet') : '';
    return `<div class="qitem">
      <div class="txt">
        <div>${id === cur ? '<strong>Now:</strong> ' : ''}${esc(qq.text)}</div>
        <div class="tag">${qq.mode === 'set' ? 'set options' : 'room suggests'} · ${qq.roundSecs}s · ${esc(qq.phase)} ${result}</div>
      </div>
      <div class="row">
        ${i > 0 ? `<button class="btn small" data-up="${id}" aria-label="Move up">↑</button>` : ''}
        ${id !== cur && !roundOn ? `<button class="btn small" data-go="${id}">Make current</button>` : ''}
        ${id !== cur ? `<button class="btn small quiet" data-rm="${id}" aria-label="Remove question">✕</button>` : ''}
      </div>
    </div>`;
  }).join('');
  el.querySelectorAll('[data-up]').forEach((b) => b.onclick = () => {
    const ids2 = ordered(); const i = ids2.indexOf(b.dataset.up);
    const a = ids2[i - 1], c = ids2[i];
    update(r(S(sid, 'questions')), { [`${a}/order`]: st.questions[c].order, [`${c}/order`]: st.questions[a].order });
  });
  el.querySelectorAll('[data-go]').forEach((b) => b.onclick = () => update(r(S(sid, 'meta')), { current: b.dataset.go }));
  el.querySelectorAll('[data-rm]').forEach((b) => b.onclick = () => {
    if (confirm('Remove this question?')) remove(r(S(sid, 'questions', b.dataset.rm)));
  });
}

function setPhase(qid, phase, extra = {}) {
  return update(r(S(sid, 'questions', qid)), { phase, phaseAt: serverTimestamp(), ...extra });
}

let timerInt = 0;
function paintNow() {
  const box = document.getElementById('now');
  if (!box || busy(box)) return;
  clearInterval(timerInt);
  const qid = st.meta?.current;
  const qq = qid ? st.questions[qid] : null;
  if (!qq) {
    box.innerHTML = `<div class="box now"><p class="big" style="margin:0">Nothing running.</p><p class="muted" style="margin:0">Add a question, or make one current. The wall shows the join QR code meanwhile.</p></div>`;
    return;
  }
  const phase = qq.phase || 'waiting';
  const online = onlineCount();
  let body = '';

  if (phase === 'waiting') {
    body = `<p class="muted">The wall is showing the join QR code. Open the question when the room is ready.</p>
      <button class="btn solid" id="open">Open question</button>`;
  } else if (phase === 'suggest') {
    const sugg = st.sugg[qid] || {};
    const c = Object.keys(sugg).filter((u) => sugg[u] && Object.keys(sugg[u]).length).length;
    body = `<p class="big">${c} of ${online} have suggested</p>
      <p class="muted small">Suggestions stay hidden until you press Done.</p>
      <button class="btn solid" id="doneSugg">Done: tidy up suggestions</button>`;
  } else if (phase === 'review') {
    body = reviewHtml(qid);
  } else if (phase === 'filter') {
    body = filterHtml(qid, qq, online);
  } else if (phase === 'ready') {
    const opts = optionList(qq);
    body = `<p class="muted small">Options on the wall (2 to 5). Edit if needed, then start.</p>
      <div id="optEdit" style="display:flex;flex-direction:column;gap:8px">
        ${opts.map((o, i) => `<div class="row"><input type="text" maxlength="60" value="${esc(o)}" data-opt="${i}" aria-label="Option ${i + 1}" style="flex:1 1 200px"><button class="btn small quiet" data-delopt="${i}" aria-label="Remove option">✕</button></div>`).join('')}
      </div>
      <div class="row">
        ${opts.length < 5 ? '<button class="btn small" id="addOpt">+ option</button>' : ''}
        <button class="btn small" id="saveOpts">Save options</button>
      </div>
      <button class="btn solid" id="startRound" ${opts.length < 2 ? 'disabled' : ''}>Start the round (8 s blind pull first)</button>`;
  } else if (phase === 'blind') {
    body = `<p class="big">Blind pull…</p><p class="muted small" id="blindHint">The wall flips the star after 8 seconds. Keep the wall open.</p>
      <button class="btn danger" id="endNow">End now</button>`;
  } else if (phase === 'live') {
    body = `<p class="big" id="left"></p>
      <div class="row"><button class="btn" id="plus30">+30 s</button><button class="btn danger" id="endNow">End now</button></div>`;
  } else if (phase === 'ended') {
    const o = qq.outcome || {};
    const res = o.kind === 'option' ? `The star chose: ${esc(optionList(qq)[o.k])}` : o.kind === 'none' ? 'None of these: the room wants to rethink.' : 'Not yet: the room didn’t settle.';
    const ids = ordered();
    const next = ids[ids.indexOf(qid) + 1];
    body = `<p class="big">${res}</p>
      <p class="muted small">Take your time talking it over. Nothing moves on until you say so.</p>
      <div class="row">
        ${next ? '<button class="btn solid" id="next">Next question</button>' : '<button class="btn solid" id="finish">Finish: back to the QR code</button>'}
        <button class="btn" id="rerun">Re-run this round</button>
      </div>`;
  }

  box.innerHTML = `<div class="box now"><div class="tag">now · ${esc(phase)}</div><p style="margin:0;font-weight:500">${esc(qq.text)}</p>${body}</div>`;
  wireNow(qid, qq, phase);
}

function wireNow(qid, qq, phase) {
  const $ = (id) => document.getElementById(id);
  if ($('open')) $('open').onclick = () => {
    if (qq.mode === 'set') setPhase(qid, 'ready');
    else setPhase(qid, 'suggest');
  };
  if ($('doneSugg')) $('doneSugg').onclick = () => { st.review = null; setPhase(qid, 'review'); };
  if (phase === 'review') wireReview(qid, qq);
  if (phase === 'filter') wireFilter(qid, qq);
  if ($('startRound')) $('startRound').onclick = async () => {
    await saveOptions(qid);
    await remove(r(S(sid, 'pulls', qid)));
    await remove(r(S(sid, 'events', qid)));
    await remove(r(S(sid, 'star', qid)));
    await setPhase(qid, 'blind', { outcome: null, blind: null, liveAt: null, endsAt: null, endedAt: null, close: null });
  };
  if ($('saveOpts')) $('saveOpts').onclick = () => saveOptions(qid);
  if ($('addOpt')) $('addOpt').onclick = async () => {
    const opts = readOptEdits(); opts.push('New option');
    await update(r(S(sid, 'questions', qid)), { options: opts, n: opts.length });
  };
  document.querySelectorAll('[data-delopt]').forEach((b) => b.onclick = async () => {
    const opts = readOptEdits(); opts.splice(+b.dataset.delopt, 1);
    await update(r(S(sid, 'questions', qid)), { options: opts, n: opts.length });
  });
  if ($('plus30')) $('plus30').onclick = () => update(r(S(sid, 'questions', qid)), { endsAt: (qq.endsAt || serverNow()) + 30000 });
  if ($('endNow')) $('endNow').onclick = () => {
    if (!confirm('End this round now? It will count as “not yet”.')) return;
    update(r(S(sid, 'questions', qid)), { phase: 'ended', endedAt: serverTimestamp(), outcome: { kind: 'notyet', by: 'facilitator' } });
  };
  if ($('rerun')) $('rerun').onclick = () => setPhase(qid, 'ready', { outcome: null });
  if ($('next')) $('next').onclick = () => {
    const ids = ordered();
    update(r(S(sid, 'meta')), { current: ids[ids.indexOf(qid) + 1] });
  };
  if ($('finish')) $('finish').onclick = () => update(r(S(sid, 'meta')), { current: null });

  if (phase === 'live' || phase === 'blind') {
    const tickFn = () => {
      const now = serverNow();
      if (phase === 'live' && $('left')) {
        const left = Math.max(0, Math.ceil(((qq.endsAt || now) - now) / 1000));
        $('left').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} left`;
      }
      if (phase === 'blind' && $('blindHint') && now > (qq.phaseAt || now) + 12000) {
        $('blindHint').textContent = 'Still waiting for the wall. Is the wall page open on the projector laptop?';
      }
    };
    tickFn();
    timerInt = setInterval(tickFn, 500);
  }
}

function readOptEdits() {
  return [...document.querySelectorAll('[data-opt]')].map((el) => el.value.trim().slice(0, 60)).filter(Boolean);
}
async function saveOptions(qid) {
  const opts = readOptEdits();
  if (opts.length >= 2) await update(r(S(sid, 'questions', qid)), { options: opts, n: opts.length });
}

// ---------- review: merge, fix, remove ----------

function buildReview(qid) {
  if (st.reviewFor === qid && st.review) return;
  const sugg = st.sugg[qid] || {};
  const list = [];
  for (const u of Object.keys(sugg)) {
    for (const k of Object.keys(sugg[u] || {})) {
      list.push({ id: `${u}-${k}`, text: sugg[u][k], from: [u], sel: false });
    }
  }
  st.review = list;
  st.reviewFor = qid;
}

function reviewHtml(qid) {
  buildReview(qid);
  const list = st.review;
  return `<p class="muted small">${list.length} suggestions. Fix typos, tick duplicates and merge them, remove anything off-topic. Only you can see these.</p>
    <div id="revList">
      ${list.map((s, i) => `<div class="sugg">
        <input type="checkbox" data-sel="${i}" ${s.sel ? 'checked' : ''} aria-label="Select for merging">
        <input type="text" maxlength="60" value="${esc(s.text)}" data-edit="${i}" aria-label="Suggestion text">
        <span class="who">${s.from.map((u) => esc(nick(u))).join(', ')}</span>
        <button class="btn small quiet" data-del="${i}" aria-label="Remove suggestion">✕</button>
      </div>`).join('') || '<p class="muted">No suggestions came in. You can type options by hand instead.</p>'}
    </div>
    <div class="row">
      <button class="btn small" id="merge">Merge ticked</button>
      <button class="btn solid" id="toFilter" ${list.length ? '' : 'disabled'}>Start sorting (agree / disagree)</button>
    </div>
    <details><summary class="small">Skip sorting and type the options by hand</summary>
      <button class="btn small" id="byHand">Use the first 4 as options, then edit</button>
    </details>`;
}

function wireReview(qid, qq) {
  const box = document.getElementById('now');
  box.querySelectorAll('[data-sel]').forEach((el) => el.onchange = () => { st.review[+el.dataset.sel].sel = el.checked; });
  box.querySelectorAll('[data-edit]').forEach((el) => el.oninput = () => { st.review[+el.dataset.edit].text = el.value; });
  box.querySelectorAll('[data-del]').forEach((el) => el.onclick = () => { st.review.splice(+el.dataset.del, 1); rePaint(); });
  const m = document.getElementById('merge');
  if (m) m.onclick = () => {
    const sel = st.review.filter((s) => s.sel);
    if (sel.length < 2) { alert('Tick two or more to merge.'); return; }
    const keep = sel[0];
    keep.from = [...new Set(sel.flatMap((s) => s.from))];
    keep.sel = false;
    st.review = st.review.filter((s) => !s.sel || s === keep);
    rePaint();
  };
  const go = document.getElementById('toFilter');
  if (go) go.onclick = async () => {
    const cards = {};
    st.review.forEach((s, i) => { const t = s.text.trim().slice(0, 60); if (t) cards['c' + String(i).padStart(2, '0')] = { text: t, from: s.from.length }; });
    await set(r(S(sid, 'cards', qid)), cards);
    await setPhase(qid, 'filter');
  };
  const bh = document.getElementById('byHand');
  if (bh) bh.onclick = async () => {
    const opts = st.review.map((s) => s.text.trim().slice(0, 60)).filter(Boolean).slice(0, Math.max(2, qq.n || 4));
    while (opts.length < 2) opts.push('Option ' + (opts.length + 1));
    await update(r(S(sid, 'questions', qid)), { options: opts, n: opts.length });
    await setPhase(qid, 'ready');
  };
}
function rePaint() {
  const box = document.getElementById('now');
  if (document.activeElement && box.contains(document.activeElement)) document.activeElement.blur();
  paintNow();
}

// ---------- filter: live ranking, lock top N ----------

function ranking(qid) {
  const cards = st.cards[qid] || {};
  const votes = st.votes[qid] || {};
  const rows = Object.keys(cards).sort().map((cid, idx) => {
    let a = 0, d = 0, p = 0;
    for (const u of Object.keys(votes)) { const v = votes[u]?.[cid]; if (v === 'a') a++; else if (v === 'd') d++; else if (v === 'p') p++; }
    return { cid, idx, text: cards[cid].text, a, d, p, score: a - d };
  });
  rows.sort((x, y) => y.score - x.score || y.a - x.a || x.idx - y.idx);   // ties: more agrees, then earlier (spec §4.3)
  return rows;
}

function filterHtml(qid, qq, online) {
  const total = Object.keys(st.cards[qid] || {}).length;
  const votes = st.votes[qid] || {};
  const done = Object.keys(votes).filter((u) => Object.keys(votes[u] || {}).length >= total && total > 0).length;
  const rows = ranking(qid);
  const n = qq.n || 4;
  return `<p class="big">${done} of ${online} finished sorting</p>
    <table><thead><tr><th>#</th><th>suggestion</th><th>agree</th><th>disagree</th><th>pass</th></tr></thead><tbody>
      ${rows.map((x, i) => `<tr${i < n ? ' style="font-weight:500"' : ''}><td>${i + 1}</td><td>${esc(x.text)}</td><td>${x.a}</td><td>${x.d}</td><td>${x.p}</td></tr>`).join('')}
    </tbody></table>
    <div class="row">
      <label for="lockN" class="small muted">Put the top</label>
      <select id="lockN">${[2, 3, 4, 5].map((k) => `<option ${k === n ? 'selected' : ''}>${k}</option>`).join('')}</select>
      <span class="small muted">on the wall</span>
    </div>
    <button class="btn solid" id="lock">Lock options</button>`;
}

function wireFilter(qid) {
  const b = document.getElementById('lock');
  if (!b) return;
  b.onclick = async () => {
    const n = parseInt(document.getElementById('lockN').value, 10) || 4;
    const opts = ranking(qid).slice(0, n).map((x) => x.text);
    while (opts.length < 2) opts.push('Option ' + (opts.length + 1));
    await update(r(S(sid, 'questions', qid)), { options: opts, n: opts.length });
    await setPhase(qid, 'ready');
  };
}
