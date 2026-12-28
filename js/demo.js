// The "how it works" demo: your phone and the wall side by side, with a pretend room of nine other feet.
// Runs entirely in this browser with the real wall engine. No database, nothing saved.
import { W, H, BLIND_MS, HOLD_MS, ARRIVE, COLOURS, cornerAngle, cornerNames, nearestCorner, edgePoint, strength, fmtClock, esc } from './geo.js';
import * as E from './engine.js';

const QUESTION = {
  text: 'Which ONE thing should we start in 2027?',
  options: ['Monthly repair café', 'A zine about Singapore', 'Seed swap'],
  order: [0, 1, 2],
};
const NAMES = cornerNames(QUESTION), N_OPT = NAMES.length - 1, ROOM = 10;   // you + nine pretend feet
const STEP4_SECS = 45;     // time left in the round when step 4 starts (the real round is 60 s)

const STEPS = [
  {
    title: 'You’re one tube foot',
    body: 'Everyone in the room has the question on their own phone. Drag from the centre of the pad towards the option you want: further means stronger. The first 8 seconds are a <strong>blind pull</strong>. The wall hides every direction, so the room’s first instincts are recorded before anyone can see which way the others lean.',
    try: 'Try it: drag towards an option on your phone.',
    point: 'phone',
  },
  {
    title: 'The reveal',
    body: 'Now the star wakes up and turns blue. It crawls towards wherever the feet are pulling, all at once. The tiles show where the room leans: pale pink where a few pull, deep pink for more, green when most of the room pulls that way. Names never appear on the wall, only directions.',
    try: 'Try it: switch to another option and watch the star respond. Your pull counts as much as anyone’s.',
    point: 'wall',
  },
  {
    title: 'Fade and renew',
    body: 'Lift your finger and your pull fades to half over about 18 seconds, then holds there. Tap the pad to bring it back to full strength, or drag back to the centre to let go. So the star follows the people who keep holding on, and the room can change its mind.',
    try: 'Try it: let go and watch the line on your phone fade, then tap to renew.',
    point: 'phone',
  },
  {
    title: 'Landing, or not yet',
    body: 'When the star reaches an option and stays there for 2 seconds, the room has decided. If the round’s 60 seconds run out first, the wall says <strong>Not yet</strong>. That’s a result too: the room talks it over, and the facilitator can run it again.',
    try: 'Watch: some of the room is coming round. Pull with them or against them.',
    point: 'wall',
  },
];

// ---------- state ----------
const S = { step: 0, phase: 'blind', blindStart: 0, liveAt: 0, endsAt: 0, outcome: null, endedAt: 0, holdK: -1, holdT: 0, star: null, feet: [], me: null };
const g = E.geometry(N_OPT);
const rnd = (() => { let a = 12345; return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; }; })();
const now = () => performance.now();

// The pretend room: where each of the nine feet pulls in the blind pull and once the room can see.
const BLIND = [1, 1, 1, 1, 2, 2, 3, 3, 0];
const LIVE = [1, 1, 1, 1, 2, 2, 3, 3, 0];
function makeFeet() {
  S.feet = BLIND.map((c, i) => ({
    corner: c, jitter: (rnd() - 0.5) * 0.5, s: 0.6 + rnd() * 0.4, t: 0, placed: false,
    placeAt: 400 + rnd() * 4600,                    // ms into the blind pull
    renew: i < 6, nextRenew: 0,                      // six keep renewing; three let their pull fade
    switchTo: i === 6 ? 2 : -1, switchAt: 7000,      // one seed-swap foot drifts to the zine after the reveal
  }));
}
const angleFor = (f) => cornerAngle(f.corner, N_OPT) + f.jitter;

function resetBlind() {
  S.phase = 'blind'; S.blindStart = 0; S.liveAt = 0; S.endsAt = 0; S.outcome = null; S.endedAt = 0; S.holdK = -1; S.holdT = 0;
  S.star = E.newStar(7); S.me = null; makeFeet();
}
function startBlind() { if (!S.blindStart) S.blindStart = now(); }

function reveal() {
  const t = now();
  for (const f of S.feet) if (!f.placed) { f.placed = true; f.t = t; }
  // the anchor arm points at a clear blind favourite (≥40% of blind pulls, no tie, a third of the room pulled)
  const tally = Array.from({ length: N_OPT + 1 }, () => 0);
  const blindPulls = S.feet.map((f) => f.corner);
  if (S.me && S.me.s > 0) blindPulls.push(nearestCorner(S.me.a, N_OPT));
  blindPulls.forEach((c) => tally[c]++);
  const best = tally.indexOf(Math.max(...tally)), ties = tally.filter((v) => v === tally[best]).length;
  const anchorK = blindPulls.length >= ROOM / 3 && tally[best] >= 0.4 * blindPulls.length && ties === 1 ? best : null;
  S.phase = 'live'; S.liveAt = t;
  S.feet.forEach((f, i) => { f.corner = LIVE[i]; f.nextRenew = t + 3000 + rnd() * 6000; });
  E.setAnchor(S.star, g, anchorK);
}

function resetLive() {
  resetBlind();
  const t = now();
  S.blindStart = t - BLIND_MS;
  S.feet.forEach((f) => { f.placed = true; f.t = t - 3000; });
  reveal();
}

// Step 4: four feet come round to whichever option the room already leans towards.
function converge() {
  const tally = Array.from({ length: N_OPT + 1 }, () => 0);
  pulls().forEach((p) => { if (p.corner > 0) tally[p.corner] += p.s; });
  const lead = tally.indexOf(Math.max(...tally.slice(1)), 1);
  const t = now();
  let moved = 0;
  S.feet.forEach((f) => {
    if (moved < 4 && f.corner !== lead) { f.corner = lead; f.t = t; moved++; }
    f.renew = true; f.nextRenew = t + 2000 + rnd() * 4000;
  });
  S.endsAt = t + STEP4_SECS * 1000;
}

// Every pull still holding, with its strength right now.
function pulls() {
  const t = now(), out = [];
  for (const f of S.feet) {
    if (!f.placed) continue;
    const p = { a: angleFor(f), s: f.s, t: f.t };
    const s = strength(p, t, S.liveAt);
    out.push({ a: p.a, s, blind: S.liveAt ? f.t < S.liveAt : true, corner: f.corner });
  }
  if (S.me && S.me.s > 0) {
    const s = strength(S.me, t, S.liveAt);
    out.push({ a: S.me.a, s, blind: S.liveAt ? S.me.t < S.liveAt : true, corner: nearestCorner(S.me.a, N_OPT), me: true });
  }
  return out;
}

// ---------- the pretend room's clock ----------
function updateRoom() {
  const t = now();
  if (S.phase === 'blind' && S.blindStart) {
    for (const f of S.feet) if (!f.placed && t - S.blindStart >= f.placeAt) { f.placed = true; f.t = t; }
  }
  if (S.phase === 'live') {
    for (const f of S.feet) {
      if (f.switchTo >= 0 && S.step < 3 && t - S.liveAt >= f.switchAt) { f.corner = f.switchTo; f.switchTo = -1; f.t = t; }
      if (f.renew && t >= f.nextRenew) { f.t = Math.max(f.t, t); f.nextRenew = t + 6000 + rnd() * 6000; }
    }
  }
}

// ---------- the wall ----------
const cv = document.getElementById('wall'), ctx = cv.getContext('2d');
function fitCanvas() {
  const dpr = Math.min(2, window.devicePixelRatio || 1), w = cv.clientWidth;
  cv.width = Math.round(w * dpr); cv.height = Math.round((w * 9 / 16) * dpr);
}
let acc = 0;
function drawWall(dt) {
  const t = now(), ps = pulls();
  acc += dt;
  while (acc >= 1 / 60) {
    acc -= 1 / 60;
    E.step(S.star, g, 1 / 60, { live: S.phase === 'live', pulls: ps, N: ROOM, tug: false });
  }
  if (S.phase === 'live' && S.step === 3) checkEnd(dt);
  const st = S.star;
  const beams = S.phase === 'live' || S.phase === 'ended'
    ? ps.filter((p) => p.s > 0.02).map((p) => { const aim = edgePoint(p.a, N_OPT); return { a: Math.atan2(aim.y - st.y, aim.x - st.x), s: p.s, blind: p.blind }; })
    : [];
  E.updateTiles(g, st, beams, { show: beams.length > 0, joined: ROOM, now: t / 1000, flips: false, instant: false });

  const k = cv.width / W;
  ctx.setTransform(k, 0, 0, k, 0, 0);
  E.clear(ctx);
  E.drawTiles(ctx, g);
  if (S.phase === 'ended') E.drawTrail(ctx, st, Math.min(1, (t - S.endedAt) / 800));
  const o = S.outcome || {};
  E.drawLabels(ctx, g, NAMES, S.phase === 'ended' ? (o.kind === 'option' ? o.corner : o.kind === 'none' ? 0 : -1) : -1);
  E.drawQuestion(ctx, QUESTION.text, true);
  let hud = '';
  if (S.phase === 'blind') hud = !S.blindStart ? 'Blind pull · waiting for you' : blindLeft() > 0 ? `Blind pull · directions hidden · ${Math.ceil(blindLeft() / 1000)} s` : 'Blind pull over · press Next for the reveal';
  else if (S.phase === 'live') hud = 'Live ' + fmtClock((t - S.liveAt) / 1000);
  else hud = o.kind === 'option' ? 'Reached: ' + NAMES[o.corner] : o.kind === 'none' ? 'None of these' : 'Not yet';
  const holding = ps.filter((p) => p.s > 0).length;
  E.drawHud(ctx, hud, `${holding} ${holding === 1 ? 'foot' : 'feet'} holding on`);
  const look = E.starLook(S.phase === 'live' || S.phase === 'ended' ? t - S.liveAt : null);
  E.drawStar(ctx, st, look.col, look.madre);
}
const blindLeft = () => (S.blindStart ? S.blindStart + BLIND_MS - now() : BLIND_MS);

function checkEnd(dt) {
  const st = S.star;
  let near = -1;
  for (const v of g.V) if (Math.hypot(v.x - st.x, v.y - st.y) < ARRIVE) near = v.k;
  if (near >= 0 && near === S.holdK) {
    S.holdT += dt * 1000;
    if (S.holdT >= HOLD_MS) return end(near === 0 ? { kind: 'none', corner: 0 } : { kind: 'option', corner: near });
  } else { S.holdK = near; S.holdT = 0; }
  if (now() >= S.endsAt) end({ kind: 'notyet' });
}
function end(outcome) { S.phase = 'ended'; S.outcome = outcome; S.endedAt = now(); renderPop(); }

// ---------- the phone ----------
const phone = document.getElementById('phone');
const VB = 340, C = 170, RMAX = 102, DEAD = 14, PADX = 44, VBW = VB + 2 * PADX;
function renderPhone() {
  const labels = NAMES.map((text, k) => {
    const a = cornerAngle(k, N_OPT), c = Math.cos(a), sn = Math.sin(a), side = Math.abs(c) > 0.3;
    const rad = side ? 112 : 136, x = ((C + PADX + rad * c) / VBW) * 100, y = ((C + VB * 0.04 + rad * sn) / (VB * 1.08)) * 100;
    const tf = side ? (c < 0 ? 'translate(-100%,-50%)' : 'translate(0,-50%)') : 'translate(-50%,-50%)';
    const w = side ? Math.min(30, (c < 0 ? x : 100 - x) - 1) : 40;
    return `<div class="opt${k === 0 ? ' none' : ''}" data-k="${k}" style="left:${x}%;top:${y}%;width:${w.toFixed(1)}%;transform:${tf};text-align:${side ? (c < 0 ? 'right' : 'left') : 'center'}">${esc(text)}</div>`;
  }).join('');
  phone.innerHTML = `
    <div class="top">Question 1 of 1</div>
    <p class="q">${esc(QUESTION.text)}</p>
    <p class="status" id="phaseLine"></p>
    <div class="pad-wrap" id="pad" role="application" aria-label="Drag from the centre towards the option you want. Further means stronger. Tap to renew. Drag back to the centre to let go.">
      <svg viewBox="${-PADX} ${-VB * 0.04} ${VBW} ${VB * 1.08}" aria-hidden="true">
        <circle cx="${C}" cy="${C}" r="9" fill="#d9d6d1"></circle>
        <line id="leg" x1="${C}" y1="${C}" x2="${C}" y2="${C}" stroke="#2f9bd6" stroke-width="12" stroke-linecap="round"></line>
        <circle id="touch" cx="${C}" cy="${C}" r="0" fill="rgba(43,39,36,0.12)"></circle>
      </svg>
      ${labels}
    </div>
    <div class="meter" id="meter"></div>
    <p class="hint" id="hint"></p>`;
  setupPad();
}

let drag = null, holdTimer = 0, tapAt = 0;
function setupPad() {
  const pad = document.getElementById('pad');
  const toLocal = (ev) => {
    const b = pad.getBoundingClientRect(), scale = VBW / b.width;
    return { x: (ev.clientX - b.left) * scale - PADX - C, y: (ev.clientY - b.top) * scale - VB * 0.04 - C };
  };
  pad.addEventListener('pointerdown', (ev) => {
    if (S.phase === 'ended') return;
    ev.preventDefault();
    pad.setPointerCapture(ev.pointerId);
    const p = toLocal(ev);
    drag = { id: ev.pointerId, t0: now(), x0: p.x, y0: p.y, moved: false, last: p };
    clearInterval(holdTimer);
    holdTimer = setInterval(() => { if (drag && drag.moved && S.me && S.me.s > 0) S.me.t = now(); }, 1000);   // a held finger renews
  });
  pad.addEventListener('pointermove', (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    const p = toLocal(ev);
    drag.last = p;
    if (!drag.moved && Math.hypot(p.x - drag.x0, p.y - drag.y0) < 8) return;
    drag.moved = true;
    applyPoint(p);
  });
  const endDrag = (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    clearInterval(holdTimer);
    const p = toLocal(ev), quick = !drag.moved && now() - drag.t0 < 350;
    drag = null;
    if (quick) { if (S.me && S.me.s > 0) { S.me.t = now(); tapAt = now(); } }   // a tap renews to full strength
    else applyPoint(p);
  };
  pad.addEventListener('pointerup', endDrag);
  pad.addEventListener('pointercancel', endDrag);
}

function applyPoint(p) {
  if (S.phase === 'ended') return;
  const len = Math.hypot(p.x, p.y);
  const s = len < DEAD ? 0 : Math.min(1, (len - DEAD) / (RMAX - DEAD));   // drag back to the centre lets go
  const a = s > 0 ? Math.atan2(p.y, p.x) : (S.me?.a ?? 0);
  S.me = { a, s, t: now() };
  if (s > 0 && S.phase === 'blind' && !S.blindStart) { startBlind(); renderPop(); }
}

function tickPhone() {
  const leg = document.getElementById('leg');
  if (!leg) return;
  const t = now(), p = S.me, s = p?.s || 0;
  const held = s > 0 ? strength(p, t, S.liveAt) : 0, frac = s > 0 ? held / s : 0;
  const len = 9 + s * (RMAX - 9);
  leg.setAttribute('x2', s > 0 ? C + len * Math.cos(p.a) : C); leg.setAttribute('y2', s > 0 ? C + len * Math.sin(p.a) : C);
  leg.setAttribute('opacity', s > 0 ? Math.max(0.5, frac).toFixed(2) : 0);
  const touch = document.getElementById('touch'), tp = (t - tapAt) / 500;
  if (drag && drag.last) { touch.setAttribute('cx', C + drag.last.x); touch.setAttribute('cy', C + drag.last.y); touch.setAttribute('r', 30); touch.setAttribute('opacity', 1); }
  else if (tp < 1) { touch.setAttribute('cx', C); touch.setAttribute('cy', C); touch.setAttribute('r', (20 + 40 * tp).toFixed(1)); touch.setAttribute('opacity', (1 - tp).toFixed(2)); }
  else touch.setAttribute('r', 0);

  const near = s > 0 ? String(nearestCorner(p.a, N_OPT)) : '';
  const won = S.phase === 'ended' && S.outcome?.corner != null ? String(S.outcome.corner) : '';
  phone.querySelectorAll('.opt').forEach((el) => { el.classList.toggle('near', el.dataset.k === near && !won); el.classList.toggle('won', el.dataset.k === won); });

  const line = document.getElementById('phaseLine'), hint = document.getElementById('hint'), meter = document.getElementById('meter');
  if (S.phase === 'blind') {
    line.textContent = S.blindStart ? (blindLeft() > 0 ? `Blind pull: ${Math.ceil(blindLeft() / 1000)} s` : 'Blind pull: done') : 'Blind pull: 8 s';
    hint.textContent = s > 0 ? 'The room can’t see where you point yet.' : 'Drag from the centre towards what you want. Further means stronger.';
  } else if (S.phase === 'live') {
    line.textContent = S.step === 3 ? `Live · ${fmtClock((S.endsAt - t) / 1000)} left` : 'Live';
    hint.textContent = drag ? 'Holding on.' : s <= 0 ? 'Drag from the centre to pull. You can switch any time.'
      : frac < 0.99 ? 'Lifted: your pull fades to half and holds. Tap to renew, or drag back to the centre to let go.' : 'Pulling. Tap to renew.';
  } else {
    const o = S.outcome || {};
    line.innerHTML = `<strong>${o.kind === 'option' ? 'Reached: ' + esc(NAMES[o.corner]) : o.kind === 'none' ? 'None of these' : 'Not yet'}</strong>`;
    hint.textContent = 'Look up: the room is talking.';
  }
  meter.innerHTML = s > 0 && S.phase !== 'ended'
    ? `Your pull <span class="bar"><i style="width:${Math.round(held * 100)}%"></i></span> ${Math.round(held * 100)}%`
    : '';
}

// ---------- the pop-up ----------
const pop = document.getElementById('pop'), stage = document.getElementById('stage');
function renderPop() {
  const sp = STEPS[S.step], last = S.step === STEPS.length - 1, ended = S.phase === 'ended';
  const blindDone = S.step === 0 && S.blindStart && blindLeft() <= 0;
  let body = sp.body, tryLine = sp.try;
  if (last && ended) {
    const o = S.outcome;
    tryLine = o.kind === 'option' ? `The room reached “${esc(NAMES[o.corner])}”. Afterwards, the facilitator can see how the room’s first instincts (the blind pull) compare with where it ended up.`
      : o.kind === 'none' ? 'The room landed on “None of these”: a clear no to every option.'
      : 'This time the room didn’t settle. In a real session the facilitator would invite the room to talk, then run it again.';
  }
  pop.innerHTML = `
    <div class="tag">Step ${S.step + 1} of ${STEPS.length}</div>
    <h2>${sp.title}</h2>
    <p>${body}</p>
    <p class="try">${tryLine}</p>
    <div class="nav">
      <div class="dots" aria-hidden="true">${STEPS.map((_, i) => `<i class="${i === S.step ? 'on' : ''}"></i>`).join('')}</div>
      ${S.step > 0 ? '<button class="btn quiet" id="back">Back</button>' : ''}
      ${!last ? `<button class="btn solid${blindDone ? ' pulse' : ''}" id="next">${S.step === 0 ? 'Next: the reveal' : 'Next'}</button>` : ''}
      ${last ? `<button class="btn ${ended ? 'solid' : ''}" id="again">Start over</button><a class="btn quiet" href="./">Back to Tube Feet</a>` : ''}
    </div>`;
  const b = pop.querySelector('#back'), n = pop.querySelector('#next'), a = pop.querySelector('#again');
  if (b) b.onclick = () => go(S.step - 1);
  if (n) n.onclick = () => go(S.step + 1);
  if (a) a.onclick = () => go(0);
  document.getElementById('phoneView').classList.toggle('on', sp.point === 'phone');
  document.getElementById('wallView').classList.toggle('on', sp.point === 'wall');
  placeArrow();
}
function placeArrow() {
  const target = document.getElementById(STEPS[S.step].point === 'phone' ? 'phoneView' : 'wallView');
  const sb = stage.getBoundingClientRect(), tb = target.getBoundingClientRect();
  pop.style.setProperty('--arrow', `${Math.round(tb.left - sb.left + tb.width / 2 - 10)}px`);
}

function go(to) {
  const from = S.step;
  to = Math.max(0, Math.min(STEPS.length - 1, to));
  if (to === 0) resetBlind();
  else if (from === 0 && to === 1) { if (!S.blindStart) S.blindStart = now() - BLIND_MS; reveal(); }
  else if (to < from && (S.phase === 'ended' || from === 3)) resetLive();
  S.step = to;
  if (to === 3) converge();
  renderPop();
}

// ---------- run ----------
resetBlind();
renderPhone();
renderPop();
fitCanvas();
window.addEventListener('resize', () => { fitCanvas(); placeArrow(); });
let lastT = now(), lastPopCheck = false;
function frame(t) {
  const dt = Math.min(0.1, (t - lastT) / 1000);
  lastT = t;
  try {
    updateRoom();
    drawWall(dt);
    tickPhone();
    const blindDone = S.step === 0 && !!S.blindStart && blindLeft() <= 0;
    if (blindDone !== lastPopCheck) { lastPopCheck = blindDone; renderPop(); }
  } catch (e) { console.error(e); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
