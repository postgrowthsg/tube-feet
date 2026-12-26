// Results for the facilitator (§7): what happened in each round, blind vs final, per-foot strips, CSV export.
// Nicknames appear here only; the wall never shows them.
import { r, S, param, whenSignedIn, ensureAnon, hostSignIn, get } from './fb.js';
import { esc, optionList, cornerNames, nearestCorner, BLIND_MS } from './geo.js';
import { analyse, placeName, fmtT } from './analyse.js';

const app = document.getElementById('app');
const sid = (param('s') || '').toUpperCase();
const qs = param('anon') ? '&anon=1' : '';
// strip colours follow the option, not its place on the wall (places reshuffle each attempt); none = grey
const OPT_COL = ['#2f9bd6', '#d9789b', '#5f9f6e', '#c79a2e', '#6b5fa8'], NONE_COL = '#b8b3ac';
const colFor = (rd, k) => (k === 0 ? NONE_COL : OPT_COL[(Array.isArray(rd.order) ? rd.order[k - 1] : k - 1) % OPT_COL.length]);
// corners listed in option order (1st option first), none last
const cornersByOption = (rd, n) => Array.from({ length: n }, (_, k) => k + 1).sort((a, b) => (rd.order?.[a - 1] ?? a) - (rd.order?.[b - 1] ?? b)).concat(0);

boot();

async function boot() {
  let u = await whenSignedIn();
  if (!u && param('anon')) u = await ensureAnon();
  if (!u || (u.isAnonymous && !param('anon'))) return gate();
  let data;
  try { data = (await get(r(S(sid)))).val(); } catch (e) { return gate('This account can’t see results. Sign in with the Postgrowth Google account.'); }
  if (!data) { app.innerHTML = `<p>No session called ${esc(sid)}.</p>`; return; }
  render(data);
}

function gate(msg = '') {
  app.innerHTML = `<h1>Tube Feet · results</h1><p>Sign in with the Postgrowth Google account to see results.</p>
    <button class="btn solid" id="in">Sign in with Google</button><p class="muted small">${esc(msg)}</p>`;
  document.getElementById('in').onclick = async () => { try { await hostSignIn(); location.reload(); } catch (e) { alert(e.message); } };
}

// Every round of every question: archived attempts first, then the current one.
function rounds(sess) {
  const qids = Object.keys(sess.questions || {}).sort((a, b) => (sess.questions[a].order ?? 0) - (sess.questions[b].order ?? 0));
  return qids.map((qid) => {
    const q = sess.questions[qid];
    const atts = sess.attempts?.[qid] || {};
    const list = Object.keys(atts).sort((a, b) => +a - +b).map((k) => ({ ...atts[k], attemptNo: +k + 1, archived: true, events: Object.values(atts[k].events || {}) }));
    if (q.liveAt || q.phase === 'ended') list.push({ ...q, attemptNo: (q.attempt || 0) + 1, archived: false, events: Object.values(sess.events?.[qid] || {}) });
    return { qid, q, rounds: list.map((rd) => ({ ...rd, a: analyse(rd, rd.events, sess.names || {}) })) };
  });
}

function outcomeText(rd) {
  const o = rd.outcome || {}, cn = cornerNames(rd);
  if (o.kind === 'option') return `Reached “${cn[o.corner] ?? optionList(rd)[o.k]}”`;
  if (o.kind === 'none') return 'None of these';
  if (o.kind === 'notyet') return `Not yet${o.by ? ' (ended by the facilitator)' : ''}`;
  if (rd.why === 'interrupted') return 'Interrupted (wall dropped out)';
  return 'Not finished';
}

function render(sess) {
  const all = rounds(sess);
  app.innerHTML = `
    <div class="spread"><a href="host.html?s=${esc(sid)}${qs}" class="small">← Controls</a><span class="tag">Code ${esc(sid)}</span></div>
    <h1>${esc(sess.meta?.title || 'Tube Feet')} · results</h1>
    <p class="muted small">Only the facilitator sees this page. Nicknames are never shown on the wall.</p>
    <div class="row">
      <button class="btn small" data-csv="rounds">rounds.csv</button>
      <button class="btn small" data-csv="events">events.csv (every pull)</button>
      <button class="btn small" data-csv="suggestions">suggestions.csv</button>
      <button class="btn small" data-csv="votes">votes.csv</button>
    </div>
    ${all.length ? all.map((x) => questionHtml(x)).join('') : '<p class="muted">No questions in this session yet.</p>'}`;
  app.querySelectorAll('[data-csv]').forEach((b) => { b.onclick = () => download(sess, all, b.dataset.csv); });
}

function questionHtml(x) {
  const parked = x.q.parked ? ' <span class="tag">parked as an open thread</span>' : '';
  if (!x.rounds.length) return `<section class="q"><h2>${esc(x.q.text)}${parked}</h2><p class="muted">Not run yet (${esc(x.q.phase || 'waiting')}).</p></section>`;
  return `<section class="q"><h2>${esc(x.q.text)}${parked}</h2>${x.rounds.map((rd) => roundHtml(rd, x.rounds.length > 1)).join('')}</section>`;
}

function roundHtml(rd, many) {
  const a = rd.a, cn = a.names;
  const dur = rd.liveAt && rd.endedAt ? fmtT(rd.endedAt - rd.liveAt) : '–';
  const corners = cornersByOption(rd, a.n);
  const tallies = `<table class="tally"><thead><tr><th>Option</th><th>Blind</th><th>Final</th></tr></thead><tbody>
    ${corners.map((k) => `<tr><td><span class="sw" style="background:${colFor(rd, k)}"></span>${k === 0 ? 'None of these' : esc(placeName(cn, k))}</td><td>${a.blindTally[k]}</td><td>${a.finalTally[k]}</td></tr>`).join('')}
  </tbody></table>`;
  let close = '';
  if (rd.outcome?.kind === 'notyet' && rd.close) {
    const rows = optionList(rd).map((t, i) => [t, rd.close['o' + i] || 0]).concat([['None of these', rd.close.none || 0]]).sort((p, q) => q[1] - p[1]);
    close = `<div class="stack small"><div class="label">How close the star got</div>${rows.map(([t, v]) => `<div class="closeRow"><span>${esc(t)}</span><span class="bar"><i style="width:${Math.round(v * 100)}%"></i></span></div>`).join('')}</div>`;
  }
  const anchor = rd.blind ? (rd.blind.anchorK != null ? `Anchor arm pointed at “${esc(placeName(cn, rd.blind.anchorK))}”` : `No anchor arm (${rd.blind.reason === 'few pulled' ? 'too few pulled' : 'the blind pull was split'})`) : '';
  return `<div class="round">
    ${many ? `<div class="tag">Attempt ${rd.attemptNo}${rd.why === 'interrupted' ? ' · interrupted' : ''}</div>` : ''}
    <div class="summary">
      <div><div class="k">Result</div>${esc(outcomeText(rd))}</div>
      <div><div class="k">Live time</div>${dur}${rd.extended ? ` <span class="muted small">(+${rd.extended} s added)</span>` : ''}</div>
      <div><div class="k">Feet holding on at the reveal</div>${a.total}</div>
      <div><div class="k">${rd.silent === false ? 'Talking round' : 'Silent round'}</div>${rd.roundSecs || '–'} s set</div>
    </div>
    <p class="line">${esc(a.line)}</p>
    ${anchor ? `<p class="small muted">${anchor}.</p>` : ''}
    <div class="cols">${tallies}${close}</div>
    ${a.feet.length ? stripsHtml(rd, a) + detailsHtml(a) : '<p class="muted">No pulls recorded.</p>'}
  </div>`;
}

// One strip per foot: blind pull on the left of the line, then the live round. Colour = the corner pulled towards,
// fading as the pull fades; gaps = not pulling.
function stripsHtml(rd, a) {
  const t0 = (rd.liveAt || a.endAt) - BLIND_MS, t1 = Math.max(a.endAt, t0 + 1000);
  const W = 600, H = 16, x = (t) => ((Math.max(t0, Math.min(t1, t)) - t0) / (t1 - t0)) * W;
  const rowsSvg = a.feet.map((f) => {
    const segs = [];
    f.events.forEach((e, i) => {
      if (!(e.s > 0)) return;
      const end = i + 1 < f.events.length ? f.events[i + 1].t : t1;
      const k = nearestCorner(e.a, a.n);
      const w = x(end) - x(e.t);
      if (w > 0.5) segs.push(`<rect x="${x(e.t).toFixed(1)}" y="2" width="${w.toFixed(1)}" height="${H - 4}" fill="${colFor(rd, k)}" opacity="${(0.35 + 0.65 * e.s).toFixed(2)}"/>`);
    });
    return `<div class="strip"><span class="nm">${esc(f.name)}</span><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(f.name)}’s pulls over time">
      <rect x="0" y="${H / 2 - 0.5}" width="${W}" height="1" fill="#e4e1dc"/>${segs.join('')}
      ${rd.liveAt ? `<rect x="${x(rd.liveAt).toFixed(1)}" y="0" width="1.5" height="${H}" fill="#2b2724"/>` : ''}</svg></div>`;
  }).join('');
  return `<div class="strips"><div class="strip head"><span class="nm"></span><div class="axis"><span style="left:0">blind</span><span style="left:${(x(rd.liveAt || t0) / W * 100).toFixed(1)}%">reveal</span><span style="right:0">${fmtT(t1 - (rd.liveAt || t0))}</span></div></div>${rowsSvg}</div>`;
}

function detailsHtml(a) {
  const cn = a.names;
  return `<details><summary class="small">Details for each foot</summary><div class="wide"><table>
    <thead><tr><th>Foot</th><th>Blind pull</th><th>Switches (after the reveal)</th><th>Final pull</th><th>Pulling for</th></tr></thead>
    <tbody>${a.feet.map((f) => `<tr>
      <td>${esc(f.name)}${f.joinedLate ? '<div class="small muted">joined after the reveal</div>' : ''}</td>
      <td>${f.blind ? `${esc(placeName(cn, f.blind.corner))} <span class="muted">(${Math.round(f.blind.s * 100)}%)</span>` : '<span class="muted">none</span>'}</td>
      <td>${f.switches.length ? f.switches.map((s) => `<div>${fmtT(s.t)} ${esc(placeName(cn, s.from))} → ${esc(placeName(cn, s.to))}</div>`).join('') : '<span class="muted">none</span>'}</td>
      <td>${f.final ? (f.final.letGo ? '<span class="muted">let go</span>' : `${esc(placeName(cn, f.final.corner))} <span class="muted">(${Math.round(f.final.s * 100)}%)</span>`) : ''}</td>
      <td>${Math.round(f.pulling / 1000)} s</td></tr>`).join('')}</tbody></table></div></details>`;
}

function csvCell(v) { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
const toCsv = (rows) => rows.map((row) => row.map(csvCell).join(',')).join('\n') + '\n';
const sgt = (t) => (t ? new Date(t).toLocaleString('en-SG', { timeZone: 'Asia/Singapore' }) : '');

function download(sess, all, kind) {
  const rows = [];
  if (kind === 'rounds') {
    rows.push(['question', 'attempt', 'options', 'silent', 'result', 'live seconds', 'feet at reveal', 'blind tally', 'final tally', 'changed pick', 'let go', 'joined late', 'summary', 'closeness (not yet)', 'started (SGT)']);
    for (const x of all) for (const rd of x.rounds) {
      const a = rd.a, cn = a.names, tally = (t) => cn.map((nm, k) => `${placeName(cn, k)}: ${t[k]}`).join(' | ');
      rows.push([x.q.text, rd.attemptNo, optionList(rd).join(' | '), rd.silent === false ? 'no' : 'yes', outcomeText(rd), rd.liveAt && rd.endedAt ? Math.round((rd.endedAt - rd.liveAt) / 1000) : '',
        a.total, tally(a.blindTally), tally(a.finalTally), a.changed, a.letGo, a.joinedLate, a.line, rd.close ? JSON.stringify(rd.close) : '', sgt(rd.phaseAt)]);
    }
  } else if (kind === 'events') {
    rows.push(['question', 'attempt', 'nickname', 'kind', 'angle (degrees)', 'strength', 'nearest option', 'time (SGT)', 'seconds after reveal']);
    for (const x of all) for (const rd of x.rounds) {
      const a = rd.a;
      for (const e of rd.events.slice().sort((p, q) => p.t - q.t)) {
        rows.push([x.q.text, rd.attemptNo, sess.names?.[e.u] || '', e.k, Math.round((e.a * 180) / Math.PI), e.s, e.s > 0 ? placeName(a.names, nearestCorner(e.a, a.n)) : '', sgt(e.t), rd.liveAt ? ((e.t - rd.liveAt) / 1000).toFixed(1) : '']);
      }
    }
  } else if (kind === 'suggestions') {
    rows.push(['question', 'nickname', 'idea']);
    for (const x of all) { const sg = sess.sugg?.[x.qid] || {}; for (const u of Object.keys(sg)) for (const k of Object.keys(sg[u] || {})) rows.push([x.q.text, sess.names?.[u], sg[u][k]]); }
  } else if (kind === 'votes') {
    rows.push(['question', 'nickname', 'card', 'vote']);
    const word = { a: 'agree', d: 'disagree', p: 'pass' };
    for (const x of all) {
      const cards = sess.cards?.[x.qid] || {}, vs = sess.votes?.[x.qid] || {};
      for (const u of Object.keys(vs)) for (const cid of Object.keys(vs[u] || {})) rows.push([x.q.text, sess.names?.[u], cards[cid]?.text, word[vs[u][cid]]]);
    }
  }
  const blob = new Blob(['\ufeff' + toCsv(rows)], { type: 'text/csv;charset=utf-8' });
  const el = document.createElement('a');
  el.href = URL.createObjectURL(blob);
  el.download = `tube-feet ${sess.meta?.title || sid} ${kind}.csv`.replace(/[\\/:*?"<>|]/g, '-');
  document.body.appendChild(el); el.click(); el.remove();
}
