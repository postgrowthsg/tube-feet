// The wall's engine: the star's physics, its arms, the pentagon tiles and all drawing.
// Ported from the agreed canvas mock (looks/underside-sim.js, 26 Dec). No Firebase in here:
// wall.js feeds it pulls and reads back where the star is.
import {
  W, H, CX, CY, R, VMAX, GRIP, GRIP_R, LAND_MS, COLOURS, FONT, corners, edgePoint, nearestCorner, angTo,
} from './geo.js';

const SC = R / 262, STAR = 0.62 * SC;          // star and tile scale follow the corner radius
const K = 8, R0 = 27 * STAR;                    // joints per arm, body radius

function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function towards(v, goal, rate, dt) { const d = goal - v, m = rate * dt; return Math.abs(d) <= m ? goal : v + (d > 0 ? m : -m); }
function mix(a, b, t) {
  const pa = [1, 3, 5].map((i) => parseInt(a.substr(i, 2), 16)), pb = [1, 3, 5].map((i) => parseInt(b.substr(i, 2), 16));
  return 'rgb(' + pa.map((v, i) => Math.round(v + (pb[i] - v) * t)).join(',') + ')';
}
const TILE = COLOURS.levels.map((c, i) => mix('#ffffff', c, [0.9, 0.85, 0.9][i]));   // each level as one solid colour

export function wrap(ctx, text, max) {
  const words = String(text).split(' '), lines = [];
  let line = '';
  words.forEach((w) => { const t = line ? line + ' ' + w : w; if (ctx.measureText(t).width > max && line) { lines.push(line); line = w; } else line = t; });
  lines.push(line);
  return lines;
}

// ---------- the playspace ----------
export function geometry(n) {
  const V = corners(n);
  const edges = V.map((p, i) => {
    const q = V[(i + 1) % V.length], ex = q.x - p.x, ey = q.y - p.y, l = Math.hypot(ex, ey);
    let nx = -ey / l, ny = ex / l;
    if ((CX - p.x) * nx + (CY - p.y) * ny < 0) { nx = -nx; ny = -ny; }
    return { x: p.x, y: p.y, nx, ny };
  });
  return { n, V, edges, plates: cairo({ edges }) };
}
function inside(g, x, y, m) {
  for (const e of g.edges) if ((x - e.x) * e.nx + (y - e.y) * e.ny < -m) return false;
  return true;
}
function clamp(g, p) {
  for (let it = 0; it < 3; it++) g.edges.forEach((e) => {
    const d = (p.x - e.x) * e.nx + (p.y - e.y) * e.ny;
    if (d < 0) { p.x -= e.nx * d; p.y -= e.ny * d; }
  });
}
// the Cairo pentagon tiling, clipped to the polygon
function cairo(g) {
  const L = 50 * SC, h = 0.19, list = [], r = rng(77), out = [];
  const black = (i, j) => ((((i + j) % 2) + 2) % 2) === 0;
  for (let i = -14; i <= 14; i++) for (let j = -9; j <= 9; j++) {
    list.push(black(i, j - 1)
      ? [[i, j], [i + 0.5 - h, j - 0.5], [i + 0.5 + h, j - 0.5], [i + 1, j], [i + 0.5, j + 0.5 - h]]
      : [[i, j], [i + 0.5, j - 0.5 + h], [i + 1, j], [i + 0.5 + h, j + 0.5], [i + 0.5 - h, j + 0.5]]);
    list.push(!black(i - 1, j)
      ? [[i, j], [i + 0.5 - h, j + 0.5], [i, j + 1], [i - 0.5, j + 0.5 + h], [i - 0.5, j + 0.5 - h]]
      : [[i, j], [i + 0.5, j + 0.5 - h], [i + 0.5, j + 0.5 + h], [i, j + 1], [i - 0.5 + h, j + 0.5]]);
  }
  list.forEach((pl) => {
    const pts = pl.map((p) => [CX + p[0] * L, CY + p[1] * L]);
    let cx = 0, cy = 0;
    pts.forEach((p) => { cx += p[0]; cy += p[1]; });
    cx /= 5; cy /= 5;
    if (!inside(g, cx, cy, 0)) return;
    const path = new Path2D();
    pts.forEach((p, k) => { const x = (p[0] - cx) * 1.02, y = (p[1] - cy) * 1.02; if (k) path.lineTo(x, y); else path.moveTo(x, y); });
    path.closePath();
    out.push({ x: cx, y: cy, path, ph: r() * 6.283, ph2: r() * 6.283, lvl: 0, next: 0, flipT: -1, sy: 1, col: 0 });
  });
  return out;
}

// ---------- the star ----------
export function newStar(seed) {
  const r = rng(seed >>> 0 || 1);
  const st = {
    x: CX, y: CY, vx: 0, vy: 0, rot: -Math.PI / 2 + (r() - 0.5) * 0.6, t: 0,
    revealT: 0, anchor: -1, anchorK: -1, anchorAng: undefined, pulls: [], trail: [], trailT: 0, onBack: true, arm: [],
  };
  for (let i = 0; i < 5; i++) {
    const A = {
      rest: st.rot + (i * Math.PI * 2) / 5 + (r() - 0.5) * 0.14, len: 116 * STAR * (0.9 + r() * 0.18), curve: (r() - 0.5) * 0.4,
      w: 0, d: 0, pts: [],
    };
    A.rr = rng(Math.floor(r() * 1e9)); A.pose = A.goal = A.curve * 0.9; A.res = 0; A.pa = A.rest; A.nextT = 1 + A.rr() * 4;
    A.wr = 0.75 + A.rr() * 0.5; A.pr = 0.16 + A.rr() * 0.12; A.aim = 0;
    for (let k = 0; k <= K; k++) A.pts.push([0, 0]);
    st.arm.push(A);
  }
  arms(st, 0, true, false);
  return st;
}

// The reveal: the arm nearest the anchor corner straightens first and bends to point at it (D2).
export function setAnchor(st, g, anchorK) {
  st.revealT = st.t;
  st.anchorK = anchorK == null ? -1 : anchorK;
  st.anchor = -1;
  if (st.anchorK >= 0) {
    const v = g.V[st.anchorK], ad = Math.atan2(v.y - st.y, v.x - st.x);
    let bd = 9;
    st.arm.forEach((A, i) => { const dd = Math.abs(angTo(A.rest, ad)); if (dd < bd) { bd = dd; st.anchor = i; } });
  }
}

// One physics step. pulls: [{a (phone angle), s (strength now), blind}], N: feet counted for speed.
export function step(st, g, dt, { live, pulls, N, tug }) {
  st.t += dt;
  let tx = 0, ty = 0;
  st.pulls = [];
  if (live) {
    let nx = 0, ny = 0;
    for (const p of pulls) {
      if (!(p.s > 0)) continue;
      const aim = edgePoint(p.a, g.n), a = Math.atan2(aim.y - st.y, aim.x - st.x);
      const v = g.V[nearestCorner(p.a, g.n)], d = Math.hypot(v.x - st.x, v.y - st.y);
      const grip = d < GRIP_R ? 1 + (GRIP * (GRIP_R - d)) / GRIP_R : 1;   // the arm reaching a corner grips it
      nx += Math.cos(a) * p.s * grip; ny += Math.sin(a) * p.s * grip;
      st.pulls.push([a, p.s, p.blind]);
    }
    const n = Math.max(1, N || 1);
    tx = (nx / n) * VMAX; ty = (ny / n) * VMAX;
  }
  if (st.anchorK >= 0) st.anchorAng = Math.atan2(g.V[st.anchorK].y - st.y, g.V[st.anchorK].x - st.x);
  // a heavy body: slow to get going (1.4 s), quicker to settle; no bobbing
  const tau = Math.hypot(tx, ty) < Math.hypot(st.vx, st.vy) ? 0.95 : 1.4, k0 = Math.min(1, dt / tau);
  st.vx += (tx - st.vx) * k0; st.vy += (ty - st.vy) * k0;
  st.x += st.vx * dt; st.y += st.vy * dt;
  clamp(g, st);
  st.onBack = !live && !st.revealT;
  arms(st, dt, false, !!tug);
  if (live && st.t - st.trailT >= 0.25) { st.trail.push([Math.round(st.x), Math.round(st.y)]); st.trailT = st.t; }
}

// Each arm is a nearly rigid jointed chain. It holds a pose and shifts at irregular times at a constant
// rate (no easing). The arm facing the way of travel leads; trailing arms drag.
function arms(st, dt, snap, tug) {
  const sp = Math.hypot(st.vx, st.vy), hd = Math.atan2(st.vy, st.vx), t = st.t;
  st.arm.forEach((A) => {
    let c = Math.cos(angTo(A.rest, hd)), moving = Math.min(1, Math.max(0, (sp - 0.3) / 4));
    const onBack = st.onBack;
    if (t >= A.nextT || (onBack && A.nextT - t > 2.6)) {
      A.goal = onBack ? A.curve + (A.rr() - 0.5) * 1.1 : A.curve * 0.9 + (A.rr() - 0.5) * 0.38;
      A.nextT = t + (onBack ? 1 + A.rr() * 1.6 : 2.8 + A.rr() * 5);
    }
    const isAnchor = st.anchor >= 0 && st.arm[st.anchor] === A, since = t - st.revealT;
    if (isAnchor && since < 2.5) { moving = 1; c = Math.max(c, 0.95); }
    A.aim = towards(A.aim, isAnchor && since < 4 ? 1 : 0, isAnchor && since < 4 ? 1.6 : 0.8, dt);
    // tug of war (after the dry run, D11): an arm pulled towards a less popular option leans and hangs back
    let hold = 0;
    if (tug) {
      let fs = 0, fx = 0, fy = 0;
      st.pulls.forEach((q) => { let w = Math.cos(angTo(A.rest, q[0])); if (w <= 0) return; w = Math.pow(w, 6) * q[1]; fs += w; fx += Math.cos(q[0]) * w; fy += Math.sin(q[0]) * w; });
      const rg = Math.min(1, fs / 1.2) * Math.min(1, Math.max(0, (0.5 - c) / 0.8)) * Math.max(0.25, moving);
      if (fs > 0) A.pa = Math.atan2(fy, fx);
      A.res = towards(A.res, rg, rg > A.res ? 0.9 * A.wr : 0.3 * A.wr, dt);
      hold = A.res;
    }
    A.pose = towards(A.pose, A.goal, onBack ? 0.55 : A.pr, dt);
    const wg = (c > 0 ? Math.pow(c, 3) : 0) * moving, dg = (c < -0.2 ? -c : 0) * moving;
    A.w = towards(A.w, wg, (wg > A.w ? 1.4 : 2.1) * A.wr * (0.4 + 0.6 * Math.max(0, c)), dt);
    A.d = towards(A.d, dg, (dg > A.d ? 0.6 : 0.9) * A.wr, dt);
    const bend = A.pose * (1 - 0.85 * A.w) * (1 - 0.6 * A.d * (1 - hold));
    let tilt = Math.max(-0.8, Math.min(0.8, angTo(A.rest, A.pa))) * hold;
    if (A.aim > 0 && st.anchorAng !== undefined) tilt += Math.max(-0.9, Math.min(0.9, angTo(A.rest, st.anchorAng))) * A.aim;
    const seg = (A.len / K) * (1 + 0.14 * A.w + 0.04 * A.d + 0.2 * hold);
    A.pts[0] = [st.x + Math.cos(A.rest) * R0, st.y + Math.sin(A.rest) * R0];
    for (let k = 1; k <= K; k++) {
      const u = k / K, ang = A.rest + bend * u + tilt * u, prev = A.pts[k - 1];
      const tx = prev[0] + Math.cos(ang) * seg, ty = prev[1] + Math.sin(ang) * seg, cur = A.pts[k];
      const s = snap ? 1 : 1 - Math.exp(-dt * (45 - 11 * u) * (1 - 0.8 * hold * u));
      const x = cur[0] + (tx - cur[0]) * s, y = cur[1] + (ty - cur[1]) * s;
      const dx = x - prev[0], dy = y - prev[1], dl = Math.hypot(dx, dy) || 1;
      A.pts[k] = [prev[0] + (dx / dl) * seg, prev[1] + (dy / dl) * seg];
    }
  });
}

// ---------- tiles: colour shows where feet pull, not who (§6) ----------
// beams: [{a (direction from the star), s, blind}], joined: everyone counted for "most of the room".
export function updateTiles(g, st, beams, { show, joined, now, flips, instant }) {
  const T2 = Math.max(1.5, 0.15 * joined), T3 = Math.max(3, 0.35 * joined);   // deep pink / green (assumed)
  const thr = [0.4, T2, T3];
  for (const c of g.plates) {
    let I = 0;
    if (show && beams.length) {
      const dx = c.x - st.x, dy = c.y - st.y, d = Math.hypot(dx, dy), phi = Math.atan2(dy, dx);
      let Ib = 0, nb = 0;
      for (const b of beams) {
        const cs = Math.cos(angTo(b.a, phi)); if (cs <= 0) continue;
        const add = b.s * Math.pow(cs, 22);
        if (b.blind) { Ib += add; if (add > 0.25) nb++; } else I += add;
      }
      if (nb >= 2 || I >= 0.4) I += Ib;      // blind print: a lone blind pull stays hidden (D15)
      I *= Math.min(1, d / 60);
    }
    // levels change only when clearly past a threshold (assumed): up at the threshold, down at 85% of it
    let target = c.flipT >= 0 ? c.next : c.lvl;
    while (target < 3 && I >= thr[target]) target++;
    while (target > 0 && I < thr[target - 1] * 0.85) target--;
    if (instant || !flips) { c.lvl = target; c.next = target; c.col = target; c.sy = 1; c.flipT = -1; continue; }
    if (c.flipT < 0 && target !== c.lvl) {
      const since = st.revealT ? st.t - st.revealT : 9;
      c.next = target; c.flipT = now + (since < 1.2 ? Math.max(0, 0.35 - since) + Math.hypot(c.x - st.x, c.y - st.y) / 1400 : 0);
    }
    c.sy = 1; c.col = c.lvl;
    if (c.flipT >= 0) {
      const pr = (now - c.flipT) / 0.35;
      if (pr >= 1) { c.lvl = c.next; c.flipT = -1; c.col = c.lvl; }
      else if (pr >= 0) { c.sy = Math.max(0.06, Math.abs(Math.cos(pr * Math.PI))); c.col = pr < 0.5 ? c.lvl : c.next; }
    }
  }
}

// ---------- drawing ----------
export function clear(ctx) {
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
  ctx.fillStyle = COLOURS.ground; ctx.fillRect(0, 0, W, H);
}

export function drawTiles(ctx, g) {
  for (let L = 1; L <= 3; L++) {
    ctx.fillStyle = TILE[L - 1];
    for (const c of g.plates) {
      if (c.col !== L) continue;
      ctx.save(); ctx.translate(c.x, c.y); ctx.scale(1.03, 1.03 * c.sy); ctx.fill(c.path); ctx.restore();
    }
  }
}

export function drawTrail(ctx, st, alpha) {
  if (!st.trail.length || alpha <= 0) return;
  ctx.save(); ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = 0.55 * alpha;
  ctx.strokeStyle = COLOURS.trail; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(CX, CY);
  st.trail.forEach((p) => ctx.lineTo(p[0], p[1]));
  ctx.lineTo(st.x, st.y); ctx.stroke(); ctx.restore();
}

// col: fill colour; madre: show the pale madreporite (right side up only)
export function drawStar(ctx, st, col, madre) {
  ctx.save();
  ctx.beginPath();
  let first = null;
  st.arm.forEach((A, i) => {
    const P = A.pts, left = [], right = [];
    for (let k = 0; k <= K; k++) {
      const a = P[Math.max(0, k - 1)], b = P[Math.min(K, k + 1)], tx = b[0] - a[0], ty = b[1] - a[1], tl = Math.hypot(tx, ty) || 1;
      const nx = -ty / tl, ny = tx / tl, u = k / K, hw = (21 - 15 * Math.pow(u, 0.85)) * STAR * (1 - 0.15 * A.w * u);
      left.push([P[k][0] - nx * hw, P[k][1] - ny * hw]); right.push([P[k][0] + nx * hw, P[k][1] + ny * hw]);
    }
    const prevRest = st.arm[(i + 4) % 5].rest, mid = prevRest + angTo(prevRest, A.rest) / 2;
    const web = [st.x + Math.cos(mid) * R0 * 0.95, st.y + Math.sin(mid) * R0 * 0.95];
    if (i === 0) { ctx.moveTo(left[0][0], left[0][1]); first = { web, p: left[0] }; }
    else ctx.quadraticCurveTo(web[0], web[1], left[0][0], left[0][1]);
    for (let k = 1; k <= K; k++) { const m = k < K ? [(left[k][0] + left[k + 1][0]) / 2, (left[k][1] + left[k + 1][1]) / 2] : left[K]; ctx.quadraticCurveTo(left[k][0], left[k][1], m[0], m[1]); }
    const e = P[K], f = P[K - 1], ex = e[0] - f[0], ey = e[1] - f[1], el = Math.hypot(ex, ey) || 1;
    ctx.quadraticCurveTo(e[0] + (ex / el) * 10 * STAR, e[1] + (ey / el) * 10 * STAR, right[K][0], right[K][1]);
    for (let k = K - 1; k >= 0; k--) { const m2 = k > 0 ? [(right[k][0] + right[k - 1][0]) / 2, (right[k][1] + right[k - 1][1]) / 2] : right[0]; ctx.quadraticCurveTo(right[k][0], right[k][1], m2[0], m2[1]); }
  });
  ctx.quadraticCurveTo(first.web[0], first.web[1], first.p[0], first.p[1]);
  ctx.closePath();
  ctx.globalAlpha = 0.96; ctx.fillStyle = col; ctx.fill();
  if (madre) {
    const mr = st.rot + Math.PI / 5;
    ctx.globalAlpha = 0.5; ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(st.x + Math.cos(mr) * 9 * STAR, st.y + Math.sin(mr) * 9 * STAR, 4.5 * STAR + 0.5, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

// The star's colour: pale underside before the reveal, deepening to blue over LAND_MS after it.
export function starLook(revealedMsAgo) {
  if (revealedMsAgo == null || revealedMsAgo < 0) return { col: COLOURS.under, madre: false };
  const p = Math.min(1, revealedMsAgo / LAND_MS);
  return { col: p >= 1 ? COLOURS.star : mix(COLOURS.under, COLOURS.star, p), madre: p > 0.5 };
}

// Option labels sit a little beyond their corner so the arms never cover them. "None of these" is muted.
export function drawLabels(ctx, g, names, boldK) {
  ctx.save();
  g.V.forEach((v) => {
    const k = v.k, c = Math.cos(v.a), s = Math.sin(v.a), side = Math.abs(c) > 0.3, strong = k === boldK;
    ctx.font = (strong ? '600 ' : '400 ') + '20px ' + FONT;
    ctx.fillStyle = k === 0 && !strong ? COLOURS.muted : COLOURS.ink;
    ctx.globalAlpha = 1; ctx.textBaseline = 'middle';
    const lines = side ? wrap(ctx, names[k] || '', 150) : [names[k] || ''], lh = 23;
    const x = v.x + c * 28;
    let y = v.y + s * 24;
    if (!side) y += s > 0 ? 10 : -10;
    ctx.textAlign = side ? (c < 0 ? 'right' : 'left') : 'center';
    let top = y - ((lines.length - 1) * lh) / 2;
    if (!side && s < 0) top = y - (lines.length - 1) * lh;
    lines.forEach((ln, i) => ctx.fillText((strong && i === 0 ? '\u2192 ' : '') + ln, x, top + i * lh));
  });
  ctx.restore();
}

// The question, centred at the top and as large as fits (40 px down to 28 px, then two lines).
export function drawQuestion(ctx, text, withKey) {
  ctx.save();
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = COLOURS.ink; ctx.globalAlpha = 1;
  let qs = 40; ctx.font = `600 ${qs}px ${FONT}`;
  while (qs > 28 && ctx.measureText(text).width > W - 160) { qs -= 2; ctx.font = `600 ${qs}px ${FONT}`; }
  const ql = ctx.measureText(text).width > W - 160 ? wrap(ctx, text, W - 160) : [text];
  const qy = ql.length > 1 ? 52 : 68;
  ql.forEach((ln, i) => ctx.fillText(ln, W / 2, qy + i * (qs + 6)));
  const below = qy + (ql.length - 1) * (qs + 6);
  if (withKey) {
    const ly = below + 40;
    ctx.font = `400 17px ${FONT}`; ctx.textAlign = 'left';
    const keys = [['a few', 1], ['more', 2], ['most', 3]], lead = 'feet pulling this way:';
    let lw = ctx.measureText(lead).width;
    keys.forEach((kk) => { lw += 20 + 26 + ctx.measureText(kk[0]).width; });
    let kx = W / 2 - lw / 2;
    ctx.globalAlpha = 0.88; ctx.fillStyle = COLOURS.ink; ctx.fillText(lead, kx, ly); kx += ctx.measureText(lead).width + 20;
    keys.forEach((kk) => {
      ctx.globalAlpha = 1; ctx.fillStyle = TILE[kk[1] - 1]; ctx.fillRect(kx, ly - 14, 18, 18); kx += 26;
      ctx.globalAlpha = 0.88; ctx.fillStyle = COLOURS.ink; ctx.fillText(kk[0], kx, ly); kx += ctx.measureText(kk[0]).width + 20;
    });
  }
  ctx.restore();
  return below;
}

export function drawHud(ctx, left, right) {
  ctx.save();
  ctx.font = `400 18px ${FONT}`; ctx.fillStyle = COLOURS.ink; ctx.globalAlpha = 0.88; ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left'; ctx.fillText(left || '', 40, 700);
  ctx.textAlign = 'right'; ctx.fillText(right || '', W - 40, 700);
  ctx.restore();
}

export function drawCentred(ctx, lines, y0, size = 26, colour = COLOURS.ink) {
  ctx.save();
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = colour;
  lines.forEach((ln, i) => {
    const big = i === 0;
    ctx.font = `${big ? 600 : 400} ${big ? size : Math.round(size * 0.72)}px ${FONT}`;
    ctx.globalAlpha = big ? 1 : 0.8;
    ctx.fillText(ln, W / 2, y0 + i * size * 1.45);
  });
  ctx.restore();
}
