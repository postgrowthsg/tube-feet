// Shared geometry, timing and colours for Tube Feet.
// The wall is a 1280 × 720 stage. Options sit on an ellipse around the centre;
// "none of these" always sits at the bottom. Phones use the same angles on a circle.

export const W = 1280, H = 720;
export const CX = 640, CY = 380;   // where the star starts
export const RX = 460, RY = 250;   // the ring the options sit on

export const BLIND_MS = 8000;      // blind pull length (spec §4.5)
export const FADE_MS = 18000;      // a pull fades to nothing this long after the last touch (spec §9)
export const VMAX = 14;            // px per second with everyone pulling one way at full strength (~20 s to an option)
export const ARRIVE = 100;         // star centre this close to an option = it has reached it
export const FLIP_MS = 1400;       // the righting animation

// Foot colours: Postgrowth archive category colours first, then extras that read on white.
export const PALETTE = [
  ['red', '#b23a2b'], ['blue', '#2b6f8a'], ['mustard', '#c4881a'], ['purple', '#6e4c9e'],
  ['navy', '#2f3f78'], ['pink', '#b8417a'], ['brown', '#7a5634'], ['green', '#4f8a2c'],
  ['teal', '#2b8a7a'], ['plum', '#8a2b5c'], ['olive', '#5c6b1f'], ['grey', '#6f665b'],
  ['black', '#26221d'], ['lilac', '#9a7fc9'], ['sky', '#4a90c2'], ['rust', '#a0522d'],
];
export function colourFor(n) {
  const [name, hex] = PALETTE[((n || 1) - 1) % PALETTE.length];
  return { name, hex };
}

// Angles (radians, 0 = right, clockwise because screen y points down).
// "none" takes the bottom slot; the n options share the rest evenly.
export function slotAngles(n) {
  const step = (2 * Math.PI) / (n + 1);
  const base = Math.PI / 2;
  const options = [];
  for (let k = 0; k < n; k++) options.push(norm(base + (k + 1) * step));
  return { options, none: base };
}

export function norm(a) {
  const t = a % (2 * Math.PI);
  return t < 0 ? t + 2 * Math.PI : t;
}
export function angDiff(a, b) {
  const d = Math.abs(norm(a) - norm(b));
  return d > Math.PI ? 2 * Math.PI - d : d;
}

// The point on the wall's ring at angle a.
export function ringPoint(a) {
  return { x: CX + RX * Math.cos(a), y: CY + RY * Math.sin(a) };
}

// Which place a pull at angle a points closest to: an option index, or "none".
export function nearestPlace(a, n) {
  const s = slotAngles(n);
  let best = 'none', bestD = angDiff(a, s.none);
  s.options.forEach((t, k) => {
    const d = angDiff(a, t);
    if (d < bestD) { best = k; bestD = d; }
  });
  return best;
}

// How strongly a pull still holds right now (0–1).
// During the blind pull nothing fades; the fade clock starts at the reveal (spec §4.5, assumed).
export function adhesion(pull, now, phase, liveAt) {
  if (!pull || !(pull.s > 0)) return 0;
  if (phase === 'blind') return pull.s;
  const start = Math.max(pull.t || 0, liveAt || 0);
  const age = now - start;
  if (age <= 0) return pull.s;
  return pull.s * Math.max(0, 1 - age / FADE_MS);
}

// Short random code for a session, without look-alike characters.
export function newCode(len = 6) {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let s = '';
  const r = crypto.getRandomValues(new Uint32Array(len));
  for (let i = 0; i < len; i++) s += abc[r[i] % abc.length];
  return s;
}

// Five-armed star outline, arms can stretch individually (lead arm).
// rot = angle of arm 0; stretch = array of 5 factors (1 = normal).
export function starPoints(rot, stretch, R = 100, r = 42) {
  const pts = [];
  for (let i = 0; i < 5; i++) {
    const a = rot + (i * 2 * Math.PI) / 5;
    const tip = R * (stretch ? stretch[i] : 1);
    pts.push([tip * Math.cos(a), tip * Math.sin(a)]);
    const b = a + Math.PI / 5;
    pts.push([r * Math.cos(b), r * Math.sin(b)]);
  }
  return pts.map(([x, y]) => x.toFixed(1) + ',' + y.toFixed(1)).join(' ');
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
