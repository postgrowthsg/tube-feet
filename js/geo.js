// Shared rules for every page: geometry, timing and how a pull fades (spec v1.1, 26 Dec).
// The wall is a 1280 × 720 stage. The options sit on the corners of a regular polygon, one corner per
// option plus "none of these" at the bottom. Phones use the same angles, so pointing at a label on your
// phone points at the same corner on the wall.

export const W = 1280, H = 720;
export const CX = 640, CY = 414, R = 215;     // polygon centre and corner radius (spec §6 layout)

export const BLIND_MS = 8000;      // blind pull (§4.5)
export const FADE_MS = 18000;      // a lifted pull fades to half strength over this long, then holds (§5, D5)
export const HOLD_MS = 2000;       // the star must stay at a corner this long to win (D4)
export const LAND_MS = 500;        // reveal: the star deepens from pale to blue (§4.5)
export const OFFLINE_LET_GO_MS = 30000;  // a phone gone for longer lets go (assumed, §5)
export const DEFAULT_ROUND_SECS = 60;    // live round (confirmed 26 Dec)

// Physics, tuned in looks/sim-rooms.js (§10): distances are in corner radii.
export const VMAX = 0.048 * R;     // px per second with everyone pulling one way at full strength
export const ARRIVE = 0.38 * R;    // the star counts as at a corner within this distance
export const GRIP = 3, GRIP_R = 0.7 * R;  // pulls towards a nearby corner count up to 3× (§6)

export const COLOURS = {
  ink: '#2b2724', muted: '#77716a', ground: '#ffffff',
  star: '#2f9bd6', under: '#b9dcf1', trail: '#8fc3e6',
  levels: ['#f7bcc6', '#ee6f9b', '#08965a'],   // a few / more / most (§6)
};
export const FONT = '"IBM Plex Sans", "Helvetica Neue", Arial, sans-serif';

// Corner k (0 = none, 1..n = options) sits at this angle (radians, clockwise because screen y points down).
export function cornerAngle(k, n) { return Math.PI / 2 + (k * 2 * Math.PI) / (n + 1); }
export function corners(n) {
  const out = [];
  for (let k = 0; k <= n; k++) { const a = cornerAngle(k, n); out.push({ k, a, x: CX + R * Math.cos(a), y: CY + R * Math.sin(a) }); }
  return out;
}

export function norm(a) { const t = a % (2 * Math.PI); return t < 0 ? t + 2 * Math.PI : t; }
export function angDiff(a, b) { const d = Math.abs(norm(a) - norm(b)); return d > Math.PI ? 2 * Math.PI - d : d; }
export function angTo(a, b) { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }

// The corner a pull at angle a points closest to (0 = none).
export function nearestCorner(a, n) {
  let best = 0, bestD = Infinity;
  for (let k = 0; k <= n; k++) { const d = angDiff(a, cornerAngle(k, n)); if (d < bestD) { bestD = d; best = k; } }
  return best;
}

// Where a pull at angle a aims: the point on the polygon's edge in that direction from the centre.
// "Your foot pulls the star towards the edge point you aim at, wherever the star is" (§5).
export function edgePoint(a, n) {
  const V = corners(n), dx = Math.cos(a), dy = Math.sin(a);
  let best = Infinity;
  for (let i = 0; i < V.length; i++) {
    const p = V[i], q = V[(i + 1) % V.length];
    const ex = q.x - p.x, ey = q.y - p.y, den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((p.x - CX) * ey - (p.y - CY) * ex) / den;      // along the ray
    const u = ((p.x - CX) * dy - (p.y - CY) * dx) / den;      // along the edge
    if (t > 0 && u >= -1e-6 && u <= 1 + 1e-6 && t < best) best = t;
  }
  if (!isFinite(best)) best = R;
  return { x: CX + dx * best, y: CY + dy * best };
}

// A question's options in corner order: order[k-1] is the option index shown at corner k.
// Old questions without an order keep their written order.
export function optionList(q) {
  const o = q?.options;
  if (!o) return [];
  return Array.isArray(o) ? o.filter((x) => x != null) : Object.keys(o).sort().map((k) => o[k]);
}
export function cornerNames(q) {
  const opts = optionList(q), n = opts.length;
  const order = Array.isArray(q?.order) && q.order.length === n ? q.order : opts.map((_, i) => i);
  const names = ['None of these'];
  for (let k = 1; k <= n; k++) names[k] = opts[order[k - 1]] ?? '';
  return names;
}
export function shuffledOrder(n) {
  const a = Array.from({ length: n }, (_, i) => i);
  const r = crypto.getRandomValues(new Uint32Array(n));
  for (let i = n - 1; i > 0; i--) { const j = r[i] % (i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// How strongly a pull holds right now (0–1). During the blind pull nothing fades; after the reveal
// a lifted pull fades to half over FADE_MS from its last touch, then holds (D5). Renewing resets it.
export function strength(pull, now, liveAt) {
  if (!pull || !(pull.s > 0)) return 0;
  if (!liveAt || now < liveAt) return pull.s;
  const start = Math.max(pull.t || 0, liveAt);
  const age = Math.max(0, now - start);
  return pull.s * Math.max(0.5, 1 - (0.5 * age) / FADE_MS);
}

export function fmtClock(secs) { const s = Math.max(0, Math.floor(secs)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

// Short random code for a session, without look-alike characters.
export function newCode(len = 6) {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let s = '';
  const r = crypto.getRandomValues(new Uint32Array(len));
  for (let i = 0; i < len; i++) s += abc[r[i] % abc.length];
  return s;
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
