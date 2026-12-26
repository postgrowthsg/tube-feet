// Results for the facilitator: per-foot timeline, blind vs final, CSV export (spec §7).
import { r, S, param, whenSignedIn, ensureAnon, hostSignIn, get } from './fb.js';
import { RX, RY, FADE_MS, nearestPlace, colourFor, esc } from './geo.js';

const app = document.getElementById('app');
const sid = (param('s') || '').toUpperCase();

boot();

async function boot() {
  let u = await whenSignedIn();
  if (!u && param('anon')) u = await ensureAnon();
  if (!u || (u.isAnonymous && !param('anon'))) return gate();
  let data;
  try {
    data = (await get(r(S(sid)))).val();
  } catch (e) {
    return gate('This account can’t see results. Sign in with the Postgrowth Google account.');
  }
  if (!data) { app.innerHTML = `<p>No session called ${esc(sid)}.</p>`; return; }
  render(data);
}

function gate(msg = '') {
  app.innerHTML = `<h1>Tube Feet · results</h1><p>Sign in with the Postgrowth Google account to see results.</p>
    <button class="btn solid" id="in">Sign in with Google</button><p class="muted small">${esc(msg)}</p>`;
  document.getElementById('in').onclick = async () => { try { await hostSignIn(); location.reload(); } catch (e) { alert(e.message); } };
}

const optionList = (q) => {
  const o = q?.options;
  if (!o) return [];
  return Array.isArray(o) ? o.filter((x) => x != null) : Object.keys(o).sort().map((k) => o[k]);
};
const placeName = (q, p) => (p === 'none' ? 'none of these' : optionList(q)[p] ?? '?');
const fmtT = (ms) => { const s = Math.round(ms / 1000); return `${s < 0 ? '−' : ''}${Math.floor(Math.abs(s) / 60)}:${String(Math.abs(s) % 60).padStart(2, '0')}`; };
// The blind sum is a direction on screen; turn it into the ring angle used by pulls.
const screenToRing = (angle) => Math.atan2(Math.sin(angle) / RY, Math.cos(angle) / RX);

function analyse(sess, qid) {
  const q = sess.questions[qid];
  const n = optionList(q).length;
  const evs = Object.values(sess.events?.[qid] || {}).sort((a, b) => a.t - b.t);
  const byFoot = {};
  for (const e of evs) (byFoot[e.u] = byFoot[e.u] || []).push(e);
  const liveAt = q.liveAt || 0;
  const endAt = q.endedAt || (evs.length ? evs[evs.length - 1].t + FADE_MS : liveAt);
  const feet = [];
  for (const u of Object.keys(byFoot)) {
    const list = byFoot[u];
    const blindEv = [...list].reverse().find((e) => e.t <= liveAt);
    const blind = blindEv && blindEv.s > 0 ? { place: nearestPlace(blindEv.a, n), s: blindEv.s } : null;
    const switches = [];
    let cur = blind ? blind.place : null;
    for (const e of list) {
      if (e.t <= liveAt || !(e.s > 0)) continue;
      const p = nearestPlace(e.a, n);
      if (cur !== null && p !== cur) switches.push({ t: e.t - liveAt, from: cur, to: p });
      cur = p;
    }
    const last = [...list].reverse().find((e) => e.s > 0);
    const lastAny = list[list.length - 1];
    const final = lastAny && lastAny.s > 0 ? { place: nearestPlace(lastAny.a, n), s: lastAny.s } : (last ? { place: nearestPlace(last.a, n), s: 0, letGo: true } : null);
    // time actively pulling after the reveal: each touch holds until the next touch or until it fades out
    let held = 0;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!(e.s > 0)) continue;
      const from = Math.max(e.t, liveAt);
      const next = i + 1 < list.length ? list[i + 1].t : Infinity;
      const to = Math.min(next, from + FADE_MS, endAt);
      if (to > from) held += to - from;
    }
    feet.push({ u, n: sess.feet?.[u]?.n, name: sess.names?.[u] || '(no name)', blind, switches, final, held, events: list.length });
  }
  feet.sort((a, b) => (a.n || 0) - (b.n || 0));
  const withBlind = feet.filter((f) => f.blind);
  const drifted = withBlind.filter((f) => f.final && f.final.place !== f.blind.place).length;
  const blindPlace = q.blind && q.blind.mag > 0.001 ? nearestPlace(screenToRing(q.blind.angle), n) : null;
  return { q, n, feet, evs, liveAt, blindPlace, drifted, withBlind: withBlind.length };
}

function outcomeText(q) {
  const o = q.outcome || {};
  if (o.kind === 'option') return `chose “${optionList(q)[o.k]}”`;
  if (o.kind === 'none') return 'none of these';
  if (o.kind === 'notyet') return `not yet${o.by ? ' (ended by facilitator)' : ''}`;
  return q.phase === 'ended' ? '?' : `not run yet (${q.phase || 'waiting'})`;
}

function render(sess) {
  const qids = Object.keys(sess.questions || {}).sort((a, b) => (sess.questions[a].order ?? 0) - (sess.questions[b].order ?? 0));
  const results = qids.map((qid) => ({ qid, ...analyse(sess, qid) }));
  app.innerHTML = `
    <div class="row" style="justify-content:space-between">
      <a href="host.html?s=${esc(sid)}" class="small">← controls</a><span class="small muted">code ${esc(sid)}</span>
    </div>
    <h1>${esc(sess.meta?.title || 'Tube Feet')} · results</h1>
    <p class="muted small">Only visible to the facilitator. Nicknames are never shown on the wall.</p>
    <div class="row">
      <button class="btn" data-csv="rounds">rounds.csv</button>
      <button class="btn" data-csv="events">events.csv (every pull)</button>
      <button class="btn" data-csv="suggestions">suggestions.csv</button>
      <button class="btn" data-csv="votes">votes.csv</button>
    </div>
    ${results.map((x) => questionHtml(sess, x)).join('')}`;
  app.querySelectorAll('[data-csv]').forEach((b) => b.onclick = () => download(sess, results, b.dataset.csv));
}

function questionHtml(sess, x) {
  const { q, feet } = x;
  const close = q.close || {};
  const closeTxt = q.outcome?.kind === 'notyet'
    ? optionList(q).map((o, k) => `${o}: ${Math.round((close[k] || 0) * 100)}%`).concat(`none of these: ${Math.round((close.none || 0) * 100)}%`).join(' · ')
    : '';
  const foot = (f) => {
    const c = colourFor(f.n);
    return `<tr>
      <td><span class="dot" style="background:${c.hex}"></span> ${esc(f.name)}<div class="small muted">${c.name} foot</div></td>
      <td>${f.blind ? `${esc(placeName(q, f.blind.place))} <span class="muted">(${Math.round(f.blind.s * 100)}%)</span>` : '<span class="muted">no blind pull</span>'}</td>
      <td>${f.switches.length ? f.switches.map((s) => `<div class="sw">${fmtT(s.t)} ${esc(placeName(q, s.from))} → ${esc(placeName(q, s.to))}</div>`).join('') : '<span class="muted">none</span>'}</td>
      <td>${f.final ? `${esc(placeName(q, f.final.place))} ${f.final.letGo ? '<span class="muted">(let go)</span>' : `<span class="muted">(${Math.round(f.final.s * 100)}%)</span>`}` : ''}</td>
      <td>${Math.round(f.held / 1000)} s</td>
    </tr>`;
  };
  return `<section class="q">
    <h2>${esc(q.text)}</h2>
    <div class="summary">
      <div><div class="k">blind pull pointed to (anchor arm)</div>${x.blindPlace !== null ? esc(placeName(q, x.blindPlace)) : '<span class="muted">nobody pulled</span>'}</div>
      <div><div class="k">where the star ended</div>${esc(outcomeText(q))}</div>
      <div><div class="k">changed their mind after the blind pull</div>${x.withBlind ? `${x.drifted} of ${x.withBlind} feet (${Math.round((x.drifted / x.withBlind) * 100)}%)` : '–'}</div>
      <div><div class="k">feet that pulled</div>${feet.length}</div>
    </div>
    ${closeTxt ? `<p class="small muted">How close it got: ${esc(closeTxt)}</p>` : ''}
    ${feet.length ? `<div class="wide"><table>
      <thead><tr><th>foot</th><th>blind pull</th><th>switches (time after reveal)</th><th>final pull</th><th>kept pulling</th></tr></thead>
      <tbody>${feet.map(foot).join('')}</tbody></table></div>` : '<p class="muted">No pulls recorded.</p>'}
  </section>`;
}

function csvCell(v) {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function toCsv(rows) { return rows.map((row) => row.map(csvCell).join(',')).join('\n') + '\n'; }

function download(sess, results, kind) {
  const title = sess.meta?.title || sid;
  let rows = [];
  if (kind === 'rounds') {
    rows.push(['question', 'mode', 'options', 'blind pull pointed to', 'outcome', 'feet that pulled', 'feet with blind pull', 'changed mind', 'closeness (not yet)']);
    for (const x of results) {
      const q = x.q;
      rows.push([q.text, q.mode, optionList(q).join(' | '), x.blindPlace !== null ? placeName(q, x.blindPlace) : '', outcomeText(q), x.feet.length, x.withBlind, x.drifted, JSON.stringify(q.close || {})]);
    }
  } else if (kind === 'events') {
    rows.push(['question', 'nickname', 'foot colour', 'kind', 'angle (degrees)', 'strength', 'nearest place', 'time (SGT)', 'seconds after reveal']);
    for (const x of results) {
      for (const e of x.evs) {
        const f = x.feet.find((ff) => ff.u === e.u);
        rows.push([x.q.text, f?.name, colourFor(f?.n).name, e.k, Math.round((e.a * 180) / Math.PI), e.s, e.s > 0 ? placeName(x.q, nearestPlace(e.a, x.n)) : '',
          new Date(e.t).toLocaleString('en-SG', { timeZone: 'Asia/Singapore' }), x.liveAt ? ((e.t - x.liveAt) / 1000).toFixed(1) : '']);
      }
    }
  } else if (kind === 'suggestions') {
    rows.push(['question', 'nickname', 'idea']);
    for (const x of results) {
      const sg = sess.sugg?.[x.qid] || {};
      for (const u of Object.keys(sg)) for (const k of Object.keys(sg[u] || {})) rows.push([x.q.text, sess.names?.[u], sg[u][k]]);
    }
  } else if (kind === 'votes') {
    rows.push(['question', 'nickname', 'card', 'vote']);
    const word = { a: 'agree', d: 'disagree', p: 'pass' };
    for (const x of results) {
      const cards = sess.cards?.[x.qid] || {};
      const vs = sess.votes?.[x.qid] || {};
      for (const u of Object.keys(vs)) for (const cid of Object.keys(vs[u] || {})) rows.push([x.q.text, sess.names?.[u], cards[cid]?.text, word[vs[u][cid]]]);
    }
  }
  const blob = new Blob(['﻿' + toCsv(rows)], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `tube-feet ${title} ${kind}.csv`.replace(/[\\/:*?"<>|]/g, '-');
  document.body.appendChild(a); a.click(); a.remove();
}
