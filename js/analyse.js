// What happened in one round, from the pull log (§7). Used by the controls (the one-line summary, D14)
// and by the results page, so both always agree.
import { cornerNames, nearestCorner, strength } from './geo.js';

// round: a question (or an archived attempt) with order, options, liveAt, endedAt, outcome, nFeet.
// events: [{u, k, a, s, t}]. names: {uid: nickname}.
export function analyse(round, events, names = {}) {
  const cn = cornerNames(round), n = cn.length - 1;
  const liveAt = round.liveAt || 0;
  const evs = (events || []).slice().sort((a, b) => a.t - b.t);
  const endAt = round.endedAt || (evs.length ? evs[evs.length - 1].t : liveAt);
  const byFoot = {};
  for (const e of evs) (byFoot[e.u] = byFoot[e.u] || []).push(e);

  const feet = [];
  for (const u of Object.keys(byFoot)) {
    const list = byFoot[u];
    const before = list.filter((e) => e.t <= liveAt);
    const lastBlind = before[before.length - 1];
    const blind = liveAt && lastBlind && lastBlind.s > 0 ? { corner: nearestCorner(lastBlind.a, n), s: lastBlind.s } : null;
    const switches = [];
    let cur = blind ? blind.corner : null;
    for (const e of list) {
      if (e.t <= liveAt || !(e.s > 0)) continue;
      const c = nearestCorner(e.a, n);
      if (cur !== null && c !== cur) switches.push({ t: e.t - liveAt, from: cur, to: c });
      cur = c;
    }
    // final pull: still holding at 10% or more when the round ended; otherwise "let go" (§7)
    const last = list.filter((e) => e.t <= endAt).pop();
    let final = null;
    if (last) {
      const held = strength({ a: last.a, s: last.s, t: last.t }, endAt, liveAt);
      final = held >= 0.1 ? { corner: nearestCorner(last.a, n), s: held } : { corner: null, letGo: true };
    }
    // time spent pulling after the reveal
    let pulling = 0;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!(e.s > 0)) continue;
      const from = Math.max(e.t, liveAt), to = Math.min(i + 1 < list.length ? list[i + 1].t : endAt, endAt);
      if (to > from) pulling += to - from;
    }
    const firstLive = list.find((e) => e.t > liveAt && e.s > 0);
    feet.push({ u, name: names[u] || '(no name)', blind, switches, final, pulling, joinedLate: !blind && !!firstLive, events: list });
  }
  feet.sort((a, b) => a.name.localeCompare(b.name));

  const blindTally = Array.from({ length: n + 1 }, () => 0), finalTally = Array.from({ length: n + 1 }, () => 0);
  feet.forEach((f) => { if (f.blind) blindTally[f.blind.corner]++; if (f.final && !f.final.letGo) finalTally[f.final.corner]++; });
  const withBlind = feet.filter((f) => f.blind);
  const changed = withBlind.filter((f) => f.final && !f.final.letGo && f.final.corner !== f.blind.corner).length;
  const letGo = withBlind.filter((f) => f.final && f.final.letGo).length;
  const joinedLate = feet.filter((f) => f.joinedLate).length;
  const total = round.nFeet || feet.length;

  return { round, names: cn, n, feet, liveAt, endAt, blindTally, finalTally, withBlind: withBlind.length, changed, letGo, joinedLate, total, line: summaryLine(cn, blindTally, changed, letGo, joinedLate, total, withBlind.length) };
}

// The one line Harper may read out (D14), e.g. "Blind: most leaned towards the zine. 5 of 14 changed their pick."
function summaryLine(cn, tally, changed, letGo, late, total, withBlind) {
  if (!withBlind) return 'Nobody pulled during the blind pull.';
  const max = Math.max(...tally), tops = tally.map((v, k) => (v === max ? k : -1)).filter((k) => k >= 0);
  const nm = (k) => (k === 0 ? '“none of these”' : `“${cn[k]}”`);
  let s = tops.length === 1 ? `Blind: most leaned towards ${nm(tops[0])}.` : `Blind: split between ${tops.map(nm).join(' and ')}.`;
  s += ` ${changed} of ${total} changed their pick`;
  if (letGo) s += `, ${letGo} let go`;
  if (late) s += `, ${late} joined after the reveal`;
  return s + '.';
}

export function placeName(cn, corner) { return corner === 0 ? 'none of these' : corner == null ? '—' : cn[corner] || '?'; }
export function fmtT(ms) { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
