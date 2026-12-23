// Pinecove Grand Prix — an original pseudo-3D kart racer.
// Coastal pine-and-lighthouse circuit at golden hour. Eight karts, three laps,
// drift boosts and item boxes. Everything is drawn in code on a 2D canvas;
// all sound is synthesized with WebAudio. No network, no external assets.

const W = 1280, H = 720;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const overlap = (x1, w1, x2, w2, pct = 1) => {
  const half = pct / 2;
  return !(x1 + w1 * half < x2 - w2 * half || x1 - w1 * half > x2 + w2 * half);
};
function mulberry(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const params = new URLSearchParams(location.search);
const rng = mulberry(Number(params.get('seed')) || 20261223);

// ---------------------------------------------------------------- track model
const SEG = 200;              // segment length (world units)
const RUMBLE = 3;             // segments per rumble-strip colour swap
const ROAD_W = 2100;          // road half-width (world units)
const CAM_H = 1150;           // camera height
const CAM_DEPTH = 0.84;       // 1 / tan(fov/2)
const DRAW_DIST = 110;        // segments drawn ahead
const FOG_DENSITY = 4.2;
const MAX_SPEED = 12500;      // world units / second
const TOTAL_LAPS = 3;
const CENTRIFUGAL = 0.31;

const segments = [];
let trackLength = 0;

function lastY() { return segments.length === 0 ? 0 : segments[segments.length - 1].p2.world.y; }
function addSegment(curve, y) {
  const n = segments.length;
  segments.push({
    index: n,
    curve,
    p1: { world: { y: lastY(), z: n * SEG }, camera: {}, screen: {} },
    p2: { world: { y, z: (n + 1) * SEG }, camera: {}, screen: {} },
    sprites: [], karts: [], boxes: [], slicks: [],
    fog: 0, clip: 0, looped: false,
    color: Math.floor(n / RUMBLE) % 2,
  });
}
function addRoad(enter, hold, leave, curve, dy) {
  const startY = lastY();
  const endY = startY + dy * SEG;
  const total = enter + hold + leave;
  for (let n = 0; n < enter; n++)
    addSegment(curve * (n / enter), lerp(startY, endY, n / total));
  for (let n = 0; n < hold; n++)
    addSegment(curve, lerp(startY, endY, (enter + n) / total));
  for (let n = 0; n < leave; n++)
    addSegment(curve * (1 - n / leave), lerp(startY, endY, (enter + hold + n) / total));
}
const easeInOut = (a, b, t) => a + (b - a) * (-Math.cos(t * Math.PI) / 2 + 0.5);

function buildTrack() {
  segments.length = 0;
  // A flowing coastal lap: start straight, lighthouse sweep, pine esses,
  // cliff climb, hairpin, beach straight, final bend back to the line.
  addRoad(25, 25, 25, 0, 0);        // start / finish straight
  addRoad(30, 30, 30, 2.2, 6);      // gentle right, rising
  addRoad(25, 25, 25, -3.4, -4);    // left sweep past the lighthouse
  addRoad(20, 20, 20, 4.6, 10);     // pine esses, climbing
  addRoad(20, 20, 20, -4.8, 8);
  addRoad(35, 35, 35, 1.6, -16);    // cliff descent
  addRoad(22, 26, 22, -5.6, 0);     // hairpin
  addRoad(40, 40, 40, 0.6, 4);      // beach straight
  addRoad(28, 28, 28, 3.8, -2);     // final bend
  addRoad(18, 18, 18, -1.8, 0);     // run to the line
  // Smooth the join back to y=0 so the loop has no step.
  const drift = lastY();
  for (let i = 0; i < segments.length; i++) {
    const t = i / segments.length;
    segments[i].p1.world.y -= drift * t;
    segments[i].p2.world.y -= drift * ((i + 1) / segments.length);
  }
  trackLength = segments.length * SEG;
  decorate();
}

const SPRITE_KINDS = ['pine', 'pine', 'pine', 'rock', 'sign', 'lamp', 'bush', 'flag'];
function decorate() {
  const r = mulberry(777);
  for (let i = 10; i < segments.length; i++) {
    const seg = segments[i];
    if (i % 4 === 0) {
      const side = r() < 0.5 ? -1 : 1;
      seg.sprites.push({ kind: SPRITE_KINDS[Math.floor(r() * SPRITE_KINDS.length)],
        offset: side * (2.1 + r() * 2.6), scale: 0.85 + r() * 0.7, seed: r() });
    }
    if (i % 7 === 3) {
      const side = r() < 0.5 ? -1 : 1;
      seg.sprites.push({ kind: r() < 0.7 ? 'pine' : 'rock',
        offset: side * (1.55 + r() * 0.8), scale: 0.7 + r() * 0.5, seed: r() });
    }
  }
  // Landmarks: lighthouse on the left sweep, grandstand at the line, arch.
  const at = (frac) => segments[Math.floor(frac * segments.length) % segments.length];
  at(0.30).sprites.push({ kind: 'lighthouse', offset: -4.6, scale: 2.6, seed: 0.3 });
  at(0.62).sprites.push({ kind: 'lighthouse', offset: 5.2, scale: 2.0, seed: 0.7 });
  segments[4].sprites.push({ kind: 'stand', offset: 3.6, scale: 1.1, seed: 0.1 });
  segments[4].sprites.push({ kind: 'stand', offset: -3.6, scale: 1.1, seed: 0.9 });
  segments[2].sprites.push({ kind: 'arch', offset: 0, scale: 1, seed: 0 });
  // Item-box rows: five rows of three, spread around the lap.
  for (const frac of [0.10, 0.34, 0.52, 0.74, 0.90]) {
    const seg = at(frac);
    for (const x of [-0.55, 0, 0.55])
      seg.boxes.push({ x, taken: 0, spin: r() * 6.28 });
  }
}

function findSegment(z) {
  const zz = ((z % trackLength) + trackLength) % trackLength;
  return segments[Math.floor(zz / SEG) % segments.length];
}

// ------------------------------------------------------------------- racers
const RACERS = [
  { name: 'YOU',   body: '#e83a3a', trim: '#ffd23f', helmet: '#ffffff', pace: 1.00 },
  { name: 'MIRA',  body: '#2e9be6', trim: '#ffffff', helmet: '#123a6d', pace: 0.985 },
  { name: 'JUNIPER', body: '#37b24d', trim: '#fff3bf', helmet: '#0b3d20', pace: 0.972 },
  { name: 'SOL',   body: '#f59f00', trim: '#7a2e0e', helmet: '#fff3bf', pace: 0.995 },
  { name: 'VIOLET', body: '#845ef7', trim: '#e5dbff', helmet: '#2b1055', pace: 0.962 },
  { name: 'PEARL', body: '#f1f3f5', trim: '#e64980', helmet: '#e64980', pace: 0.978 },
  { name: 'BRAM',  body: '#495057', trim: '#ffd43b', helmet: '#212529', pace: 0.955 },
  { name: 'CORAL', body: '#ff6b6b', trim: '#0b7285', helmet: '#0b7285', pace: 0.988 },
];
const ITEMS = [
  { id: 'tonic',  label: 'TURBO TONIC',  glyph: '▲', color: '#ff922b' },
  { id: 'aegis',  label: 'AEGIS BUBBLE', glyph: '◯', color: '#4dabf7' },
  { id: 'slick',  label: 'KELP SLICK',   glyph: '◆', color: '#51cf66' },
  { id: 'seeker', label: 'SEEKER BUBBLE', glyph: '◎', color: '#da77f2' },
];

function makeKart(def, i) {
  return {
    def, idx: i, isPlayer: i === 0,
    s: 0,            // total distance along race (can be negative on grid)
    x: 0,            // lateral offset, -1..1 is on the road
    speed: 0, steerVis: 0, driftDir: 0, driftCharge: 0,
    boost: 0, shield: 0, spin: 0, bumpCd: 0,
    item: null, roulette: 0, finished: false, finishTime: 0,
    lane: 0, laneTimer: rng() * 3, aiItemTimer: 4 + rng() * 8,
    wobble: rng() * 6.28, lapShown: 1,
  };
}

const G = {
  state: 'title',        // title | countdown | race | paused | finished
  time: 0, raceTime: 0, countdown: 0, lastCount: 4,
  karts: [], player: null, position: 8, message: '', messageT: 0,
  seekers: [], particles: [], skyOffset: 0, hillOffset: 0,
  muted: false, help: false, results: [], shot: params.get('shot') || '',
  shake: 0, finalLapShown: false,
};

function resetRace() {
  G.karts = RACERS.map(makeKart);
  G.player = G.karts[0];
  // Starting grid: two columns behind the line, player in 8th (last row).
  const order = [1, 2, 3, 4, 5, 6, 7, 0];
  order.forEach((kartIdx, slot) => {
    const k = G.karts[kartIdx];
    const row = Math.floor(slot / 2), col = slot % 2;
    k.s = -1400 - row * 1150;
    k.x = col === 0 ? -0.42 : 0.42;
    k.lane = k.x;
  });
  for (const seg of segments) { seg.slicks.length = 0; for (const b of seg.boxes) b.taken = 0; }
  G.seekers.length = 0; G.particles.length = 0;
  G.raceTime = 0; G.position = 8; G.message = ''; G.messageT = 0;
  G.finalLapShown = false; G.results = [];
}
const lapOf = (k) => clamp(Math.floor(k.s / trackLength) + 1, 1, TOTAL_LAPS);
const raceDist = () => TOTAL_LAPS * trackLength;

function computePositions() {
  const sorted = [...G.karts].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.s - a.s;
  });
  sorted.forEach((k, i) => { k.place = i + 1; });
  G.position = G.player.place;
  return sorted;
}

// --------------------------------------------------------------------- input
const keys = {};
addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code))
    e.preventDefault();
  if (e.repeat) return;
  keys[e.code] = true;
  audio.unlock();
  if (e.code === 'KeyM') { G.muted = !G.muted; audio.setMuted(G.muted); }
  if (e.code === 'KeyH') G.help = !G.help;
  if (e.code === 'Enter' || e.code === 'NumpadEnter') {
    if (G.state === 'title' || G.state === 'finished') startCountdown();
  }
  if (e.code === 'KeyR' && G.state !== 'title') startCountdown();
  if (e.code === 'KeyP' || e.code === 'Escape') {
    if (G.state === 'race' || G.state === 'countdown') { G.prevState = G.state; G.state = 'paused'; }
    else if (G.state === 'paused') G.state = G.prevState || 'race';
  }
  if (['KeyE', 'KeyX', 'KeyF'].includes(e.code)) useItem(G.player);
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
canvas.addEventListener('pointerdown', () => {
  audio.unlock();
  if (G.state === 'title' || G.state === 'finished') startCountdown();
});
const held = (...codes) => codes.some((c) => keys[c]);

// --------------------------------------------------------------------- audio
const audio = {
  ctx: null, engine: null, engineGain: null, master: null,
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.master = this.ctx.createGain();
      this.master.gain.value = G.muted ? 0 : 0.5;
      this.master.connect(this.ctx.destination);
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      const sub = this.ctx.createOscillator();
      sub.type = 'square';
      const filt = this.ctx.createBiquadFilter();
      filt.type = 'lowpass'; filt.frequency.value = 700; filt.Q.value = 2;
      this.engineGain = this.ctx.createGain(); this.engineGain.gain.value = 0;
      osc.connect(filt); sub.connect(filt); filt.connect(this.engineGain);
      this.engineGain.connect(this.master);
      osc.start(); sub.start();
      this.engine = { osc, sub, filt };
    } catch { /* audio is optional */ }
  },
  setMuted(m) { if (this.master) this.master.gain.value = m ? 0 : 0.5; },
  engineUpdate(speedPct, racing) {
    if (!this.engine) return;
    const f = 55 + speedPct * 165;
    this.engine.osc.frequency.setTargetAtTime(f, this.ctx.currentTime, 0.05);
    this.engine.sub.frequency.setTargetAtTime(f / 2, this.ctx.currentTime, 0.05);
    this.engine.filt.frequency.setTargetAtTime(400 + speedPct * 1600, this.ctx.currentTime, 0.08);
    this.engineGain.gain.setTargetAtTime(racing ? 0.05 + speedPct * 0.05 : 0, this.ctx.currentTime, 0.1);
  },
  tone(freq, dur, type = 'sine', vol = 0.18, slideTo = null, delay = 0) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    o.connect(g); g.connect(this.master); o.start(t0); o.stop(t0 + dur + 0.02);
  },
  noise(dur, vol = 0.15, freq = 900) {
    if (!this.ctx) return;
    const n = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const src = this.ctx.createBufferSource(); src.buffer = buf;
    const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq;
    const g = this.ctx.createGain(); g.gain.value = vol;
    src.connect(f); f.connect(g); g.connect(this.master); src.start();
  },
  beep(final) { this.tone(final ? 880 : 440, final ? 0.5 : 0.22, 'square', 0.12); },
  pickup() { [660, 880, 1320].forEach((f, i) => this.tone(f, 0.14, 'triangle', 0.16, null, i * 0.07)); },
  boost() { this.noise(0.55, 0.2, 1400); this.tone(300, 0.5, 'sawtooth', 0.07, 900); },
  hit() { this.noise(0.25, 0.22, 300); this.tone(160, 0.3, 'square', 0.14, 60); },
  shieldUp() { this.tone(520, 0.35, 'sine', 0.15, 1040); },
  fanfare() { [523, 659, 784, 1046, 784, 1046].forEach((f, i) =>
    this.tone(f, 0.32, 'triangle', 0.18, null, i * 0.16)); },
};

// ------------------------------------------------------------------ gameplay
function startCountdown() {
  resetRace();
  G.state = 'countdown';
  G.countdown = 3.6; G.lastCount = 4;
}
function showMessage(text, dur = 2.2) { G.message = text; G.messageT = dur; }

function grantItem(kart) {
  // Racers further back draw stronger items.
  const place = kart.place || 4;
  const pool = place <= 2 ? ['slick', 'aegis', 'tonic']
    : place <= 5 ? ['tonic', 'aegis', 'slick', 'seeker']
    : ['tonic', 'tonic', 'seeker', 'aegis'];
  const id = pool[Math.floor(rng() * pool.length)];
  kart.item = ITEMS.find((i) => i.id === id);
  kart.roulette = kart.isPlayer ? 0.7 : 0;
  if (kart.isPlayer) audio.pickup();
}

function spinKart(kart, cause) {
  if (kart.shield > 0) {
    kart.shield = 0;
    if (kart.isPlayer) { showMessage('AEGIS BLOCKED IT!', 1.4); audio.shieldUp(); }
    burst(kart, '#4dabf7', 14);
    return;
  }
  if (kart.spin > 0) return;
  kart.spin = 1.15;
  kart.speed *= 0.25;
  burst(kart, '#ffe066', 12);
  if (kart.isPlayer) { showMessage(cause || 'SPUN OUT!', 1.4); audio.hit(); G.shake = 0.35; }
}

function useItem(kart) {
  if (!kart || G.state !== 'race' || !kart.item || kart.roulette > 0 || kart.spin > 0) return;
  const item = kart.item;
  kart.item = null;
  if (item.id === 'tonic') {
    kart.boost = Math.max(kart.boost, 1.6);
    if (kart.isPlayer) { showMessage('TURBO TONIC!', 1.1); audio.boost(); }
  } else if (item.id === 'aegis') {
    kart.shield = 9;
    if (kart.isPlayer) { showMessage('AEGIS BUBBLE UP', 1.1); audio.shieldUp(); }
  } else if (item.id === 'slick') {
    const seg = findSegment(kart.s - SEG * 2);
    seg.slicks.push({ x: kart.x, owner: kart.idx, age: 0 });
    if (kart.isPlayer) showMessage('KELP SLICK DROPPED', 1.1);
  } else if (item.id === 'seeker') {
    const ahead = G.karts.filter((k) => k !== kart && !k.finished && k.s > kart.s)
      .sort((a, b) => a.s - b.s)[0];
    G.seekers.push({ s: kart.s + SEG, x: kart.x, speed: MAX_SPEED * 1.25,
      target: ahead || null, owner: kart.idx, life: 7 });
    if (kart.isPlayer) { showMessage(ahead ? `SEEKER → ${ahead.def.name}` : 'SEEKER AWAY!', 1.2);
      audio.tone(900, 0.4, 'sine', 0.14, 1600); }
  }
}

function burst(kart, color, n) {
  for (let i = 0; i < n; i++)
    G.particles.push({ s: kart.s, x: kart.x, vx: (rng() - 0.5) * 1.6,
      vy: rng() * 90 + 30, h: 20, life: 0.5 + rng() * 0.4, color, size: 3 + rng() * 5 });
}

function updatePlayer(dt) {
  const p = G.player;
  const seg = findSegment(p.s);
  const speedPct = p.speed / MAX_SPEED;
  const autopilot = !!G.shot && G.state === 'race';
  const steer = autopilot && G.shot === 'drift' ? 1
    : (held('ArrowLeft', 'KeyA') ? -1 : 0) + (held('ArrowRight', 'KeyD') ? 1 : 0);
  const accelKey = held('ArrowUp', 'KeyW');
  const brakeKey = held('ArrowDown', 'KeyS');
  const driftKey = held('ShiftLeft', 'ShiftRight', 'Space') || (autopilot && G.shot === 'drift');

  if (p.spin > 0) {
    p.spin -= dt;
    p.speed = Math.max(0, p.speed - MAX_SPEED * 0.55 * dt);
  } else {
    // Steering (drift turns harder and charges a boost).
    const wantDrift = (driftKey || (autopilot && G.shot === 'drift')) && steer !== 0
      && p.speed > MAX_SPEED * 0.42;
    if (wantDrift && p.driftDir === 0) p.driftDir = steer;
    if (p.driftDir !== 0) {
      if (!driftKey && !autopilot) {
        if (p.driftCharge > 0.55) {
          p.boost = Math.max(p.boost, 0.7 + p.driftCharge * 0.9);
          showMessage(p.driftCharge > 1.4 ? 'SUPER DRIFT BOOST!' : 'DRIFT BOOST!', 1.1);
          audio.boost();
        }
        p.driftDir = 0; p.driftCharge = 0;
      } else if (steer === 0 && !autopilot) {
        p.driftDir = 0; p.driftCharge = 0;
      } else {
        p.driftCharge = Math.min(2, p.driftCharge + dt);
        if (Math.random() < 0.75)
          G.particles.push({ s: p.s - 60, x: p.x - p.driftDir * 0.16,
            vx: -p.driftDir * (0.6 + Math.random()), vy: 25 + Math.random() * 45, h: 6,
            life: 0.45, color: p.driftCharge > 1.4 ? '#ff922b' : p.driftCharge > 0.55 ? '#4dabf7' : '#e9ecef',
            size: 4 + Math.random() * 5 });
      }
    }
    const dx = dt * 1.30 * Math.min(1, speedPct * 2.2) * (p.driftDir !== 0 ? 1.45 : 1);
    const steerIn = autopilot && G.shot === 'drift' ? 0.55
      : autopilot ? clamp(-p.x * 1.6 - seg.curve * 0.10, -1, 1) : steer;
    p.x += steerIn * dx;
    p.steerVis = lerp(p.steerVis, steerIn, Math.min(1, dt * 10));
    // Centrifugal push on bends.
    p.x -= dx * speedPct * seg.curve * CENTRIFUGAL * (p.driftDir !== 0 ? 0.55 : 1);
    p.x = clamp(p.x, -2.6, 2.6);

    const offRoad = Math.abs(p.x) > 1.02;
    let top = MAX_SPEED * (p.boost > 0 ? 1.32 : 1);
    if (offRoad && p.boost <= 0) top = MAX_SPEED * 0.42;
    if (accelKey || autopilot) p.speed += MAX_SPEED * 0.40 * dt * Math.max(0, 1 - p.speed / (top * 1.06));
    else p.speed -= MAX_SPEED * 0.16 * dt;
    if (brakeKey) p.speed -= MAX_SPEED * 0.85 * dt;
    if (offRoad && p.speed > top) p.speed -= MAX_SPEED * 0.75 * dt;
    if (p.driftDir !== 0) p.speed -= MAX_SPEED * 0.045 * dt;
    p.speed = clamp(p.speed, 0, MAX_SPEED * 1.38);
    if (offRoad && p.speed > MAX_SPEED * 0.3) G.shake = Math.max(G.shake, 0.06);
  }
  p.s += p.speed * dt;
  commonKartUpdate(p, dt);
}

function updateAI(k, dt) {
  const seg = findSegment(k.s);
  if (k.spin > 0) {
    k.spin -= dt;
    k.speed = Math.max(0, k.speed - MAX_SPEED * 0.55 * dt);
  } else {
    // Rubber-banding keeps the pack honest but beatable.
    const gap = k.s - G.player.s;
    const rubber = clamp(1 - gap / 90000, 0.93, 1.075);
    let top = MAX_SPEED * k.def.pace * rubber * (k.boost > 0 ? 1.3 : 1);
    top *= 1 - Math.min(0.20, Math.abs(seg.curve) * 0.028);
    if (Math.abs(k.x) > 1.02 && k.boost <= 0) top = Math.min(top, MAX_SPEED * 0.45);
    const accel = MAX_SPEED * 0.34 * Math.max(-0.4, 1 - k.speed / (top * 1.05));
    k.speed = clamp(k.speed + accel * dt, 0, MAX_SPEED * 1.36);
    // Lane choice: wander, lean into bends, avoid the kart directly ahead.
    k.laneTimer -= dt;
    if (k.laneTimer <= 0) { k.laneTimer = 1.6 + rng() * 2.6; k.lane = (rng() * 2 - 1) * 0.72; }
    let target = k.lane - seg.curve * 0.045;
    for (const other of G.karts) {
      if (other === k) continue;
      const ds = other.s - k.s;
      if (ds > 0 && ds < SEG * 2.2 && Math.abs(other.x - k.x) < 0.34)
        target = k.x + (k.x <= other.x ? -0.55 : 0.55);
    }
    const prevX = k.x;
    k.x += clamp(target - k.x, -dt * 0.85, dt * 0.85);
    k.x -= dt * 1.4 * (k.speed / MAX_SPEED) * seg.curve * CENTRIFUGAL * 0.55;
    k.x = clamp(k.x, -1.35, 1.35);
    k.steerVis = lerp(k.steerVis, clamp((k.x - prevX) / Math.max(dt, 0.001) * 0.7, -1, 1),
      Math.min(1, dt * 8));
    // Occasional item use.
    k.aiItemTimer -= dt;
    if (k.item && k.aiItemTimer <= 0) { useItem(k); k.aiItemTimer = 5 + rng() * 9; }
  }
  k.s += k.speed * dt;
  commonKartUpdate(k, dt);
}

function commonKartUpdate(k, dt) {
  k.boost = Math.max(0, k.boost - dt);
  k.shield = Math.max(0, k.shield - dt);
  k.bumpCd = Math.max(0, k.bumpCd - dt);
  k.roulette = Math.max(0, k.roulette - dt);
  // Item boxes (check the last few segments: at full speed a kart can
  // cross a whole segment between frames).
  const seg = findSegment(k.s);
  const nearSegs = [0, -1, -2].map((o) =>
    segments[(seg.index + o + segments.length) % segments.length]);
  for (const box of nearSegs.flatMap((sg) => sg.boxes)) {
    if (box.taken <= 0 && !k.item && Math.abs(box.x - k.x) < 0.30 && k.speed > 500) {
      box.taken = 3;
      grantItem(k);
      if (k.isPlayer) burst(k, '#ffd43b', 10);
    }
  }
  // Kelp slicks.
  for (const slick of nearSegs.flatMap((sg) => sg.slicks)) {
    if (slick.owner !== k.idx && slick.age > 0.4 && Math.abs(slick.x - k.x) < 0.30
        && k.speed > MAX_SPEED * 0.25) {
      spinKart(k, 'KELP SLICK!');
      slick.age = -999; // consumed
    }
  }
  for (const sg of nearSegs) sg.slicks = sg.slicks.filter((s) => s.age > -100);
  // Kart-on-kart bumps.
  if (k.bumpCd <= 0) {
    for (const other of G.karts) {
      if (other === k) continue;
      if (Math.abs(other.s - k.s) < SEG * 0.85 && Math.abs(other.x - k.x) < 0.34) {
        const push = k.x <= other.x ? -1 : 1;
        k.x += push * 0.10;
        if (k.speed > other.speed + MAX_SPEED * 0.18) {
          k.speed = other.speed + MAX_SPEED * 0.05;
          if (k.isPlayer) { audio.hit(); G.shake = Math.max(G.shake, 0.14); }
        }
        k.bumpCd = 0.35;
        break;
      }
    }
  }
  // Lap / finish bookkeeping.
  const lap = lapOf(k);
  if (k.isPlayer && lap !== k.lapShown) {
    k.lapShown = lap;
    if (lap === TOTAL_LAPS && !G.finalLapShown) {
      G.finalLapShown = true;
      showMessage('FINAL LAP!', 2.4);
      audio.tone(784, 0.3, 'triangle', 0.18); audio.tone(1046, 0.4, 'triangle', 0.18, null, 0.18);
    } else if (lap > 1) showMessage(`LAP ${lap}`, 1.6);
  }
  if (!k.finished && k.s >= raceDist()) {
    k.finished = true;
    k.finishTime = G.raceTime;
    if (k.isPlayer) finishRace();
  }
}

function finishRace() {
  computePositions();
  // Project unfinished rivals' times so the results table is complete.
  G.results = [...G.karts].sort((a, b) => (b.s - a.s)).map((k) => ({
    name: k.def.name, body: k.def.body, isPlayer: k.isPlayer,
    time: k.finished ? k.finishTime
      : G.raceTime + Math.max(0, raceDist() - k.s) / (MAX_SPEED * 0.82),
    place: k.place,
  })).sort((a, b) => a.place - b.place);
  G.state = 'finished';
  audio.fanfare();
  audio.engineUpdate(0, false);
}

function updateSeekers(dt) {
  for (const sk of G.seekers) {
    sk.life -= dt;
    if (sk.target && !sk.target.finished) {
      sk.x += clamp(sk.target.x - sk.x, -dt * 1.7, dt * 1.7);
      if (sk.s >= sk.target.s - SEG * 0.4 && Math.abs(sk.x - sk.target.x) < 0.42) {
        spinKart(sk.target, 'SEEKER BUBBLE HIT!');
        sk.life = 0;
        if (sk.owner === 0) showMessage(`SEEKER HIT ${sk.target.def.name}!`, 1.5);
      }
    }
    sk.s += sk.speed * dt;
  }
  G.seekers = G.seekers.filter((s) => s.life > 0);
}

function update(dt) {
  G.time += dt;
  G.messageT = Math.max(0, G.messageT - dt);
  G.shake = Math.max(0, G.shake - dt);
  for (const seg of segments) {
    for (const b of seg.boxes) { b.taken = Math.max(0, b.taken - dt); b.spin += dt * 2.4; }
    for (const s of seg.slicks) s.age += dt;
  }
  for (const pt of G.particles) {
    pt.life -= dt; pt.x += pt.vx * dt; pt.h += pt.vy * dt; pt.vy -= 260 * dt;
    if (pt.h < 0) pt.h = 0;
  }
  G.particles = G.particles.filter((p) => p.life > 0);

  if (G.state === 'countdown') {
    G.countdown -= dt;
    const c = Math.ceil(G.countdown - 0.6);
    if (c !== G.lastCount && c >= 0) { G.lastCount = c; audio.beep(c === 0); }
    if (G.countdown <= 0.6) {
      G.state = 'race';
      showMessage('GO!', 1.0);
      // A held accelerator at GO earns a small launch boost.
      if (held('ArrowUp', 'KeyW') || G.shot) G.player.boost = 0.55;
    }
  } else if (G.state === 'race') {
    G.raceTime += dt;
    updatePlayer(dt);
    for (const k of G.karts) if (!k.isPlayer) updateAI(k, dt);
    updateSeekers(dt);
    computePositions();
  } else if (G.state === 'finished') {
    // Let the field roll on behind the results panel.
    for (const k of G.karts) { k.speed *= (1 - dt * 0.25); k.s += k.speed * dt; }
  }
  const p = G.player;
  if (p) {
    const seg = findSegment(p.s);
    G.skyOffset = (G.skyOffset + seg.curve * (p.speed / MAX_SPEED) * dt * 6) % W;
    G.hillOffset = (G.hillOffset + seg.curve * (p.speed / MAX_SPEED) * dt * 22) % W;
    audio.engineUpdate(p.speed / MAX_SPEED, G.state === 'race' || G.state === 'countdown');
  }
}

// ----------------------------------------------------------------- rendering
const PLAYER_Z = 1050; // camera sits this far behind the player kart

function project(p, cameraX, cameraY, cameraZ) {
  p.camera.x = cameraX; // caller passes player-offset-minus-curve-accumulation
  p.camera.y = (p.world.y || 0) - cameraY;
  p.camera.z = (p.world.z || 0) - cameraZ;
  p.screen.scale = CAM_DEPTH / Math.max(1, p.camera.z);
  p.screen.x = Math.round(W / 2 + p.screen.scale * p.camera.x * W / 2);
  p.screen.y = Math.round(H / 2 - p.screen.scale * p.camera.y * H / 2);
  p.screen.w = Math.round(p.screen.scale * ROAD_W * W / 2);
}
function poly(x1, y1, x2, y2, x3, y3, x4, y4, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.lineTo(x4, y4);
  ctx.closePath(); ctx.fill();
}
function rrect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
}

function drawSky() {
  const grad = ctx.createLinearGradient(0, 0, 0, H * 0.62);
  grad.addColorStop(0, '#27407c');
  grad.addColorStop(0.42, '#6f9fd0');
  grad.addColorStop(0.74, '#f7c98b');
  grad.addColorStop(1, '#ffe3ae');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
  // Low sun with a warm halo.
  const sunX = W * 0.72 - (G.skyOffset % 240), sunY = H * 0.34;
  const halo = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, 190);
  halo.addColorStop(0, 'rgba(255,236,170,0.95)');
  halo.addColorStop(0.25, 'rgba(255,196,110,0.55)');
  halo.addColorStop(1, 'rgba(255,170,90,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(sunX - 200, sunY - 200, 400, 400);
  ctx.fillStyle = '#fff3c4';
  ctx.beginPath(); ctx.arc(sunX, sunY, 42, 0, 6.29); ctx.fill();
  // Drifting clouds.
  ctx.fillStyle = 'rgba(255,240,225,0.85)';
  for (let i = 0; i < 7; i++) {
    const cx = ((i * 263 - G.skyOffset * (0.4 + i * 0.06)) % (W + 320) + W + 320) % (W + 320) - 160;
    const cy = 46 + (i % 3) * 52 + Math.sin(i * 2.1) * 10;
    const s = 0.7 + (i % 4) * 0.22;
    for (const [ox, oy, r] of [[0, 0, 34], [36, 6, 26], [-38, 8, 24], [8, -14, 26]]) {
      ctx.beginPath(); ctx.ellipse(cx + ox * s, cy + oy * s, r * s * 1.5, r * s * 0.62, 0, 0, 6.29); ctx.fill();
    }
  }
  // Two silhouette hill layers (parallax with steering through bends).
  for (const [amp, base, color, par] of [[46, 372, '#5b7fa6', 0.35], [64, 396, '#33526e', 0.8]]) {
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 16) {
      const y = base - Math.abs(Math.sin((x + G.hillOffset * par) * 0.0042)) * amp
        - Math.sin((x + G.hillOffset * par) * 0.013) * 12;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
  }
}

const PALETTE = [
  { grass: '#5da34b', rumble: '#f8f3e3', road: '#51515e', lane: '#f5eeda' },
  { grass: '#4f9642', rumble: '#d64545', road: '#484854', lane: null },
];

function renderRoad() {
  const p = G.player;
  const camS = p.s - PLAYER_Z;
  // Segment world-z lives within one lap, so wrap the camera into the lap too.
  const camSmod = ((camS % trackLength) + trackLength) % trackLength;
  const base = findSegment(camSmod);
  const basePct = (((camS % SEG) + SEG) % SEG) / SEG;
  const playerSeg = findSegment(p.s);
  const playerPct = (((p.s % SEG) + SEG) % SEG) / SEG;
  const playerY = lerp(playerSeg.p1.world.y, playerSeg.p2.world.y, playerPct);
  let maxY = H;
  let x = 0, dx = -(base.curve * basePct);

  for (const seg of segments) seg.karts.length = 0;
  for (const k of G.karts) if (!k.isPlayer) findSegment(k.s).karts.push(k);

  for (let n = 0; n < DRAW_DIST; n++) {
    const seg = segments[(base.index + n) % segments.length];
    seg.looped = seg.index < base.index;
    seg.fog = Math.pow(n / DRAW_DIST, 2) * (FOG_DENSITY / 5);
    seg.clip = maxY;
    const camZ = camSmod - (seg.looped ? trackLength : 0);
    seg.p1.world.x = x; seg.p2.world.x = x + dx;
    project(seg.p1, x - p.x * ROAD_W, playerY + CAM_H, camZ);
    project(seg.p2, x + dx - p.x * ROAD_W, playerY + CAM_H, camZ);
    x += dx; dx += seg.curve;
    if (seg.p1.camera.z <= CAM_DEPTH || seg.p2.screen.y >= seg.p1.screen.y
        || seg.p2.screen.y >= maxY) continue;
    drawSegment(seg);
    maxY = seg.p1.screen.y;
  }
  // Sprites, boxes, slicks and rival karts, far to near.
  for (let n = DRAW_DIST - 1; n > 0; n--) {
    const seg = segments[(base.index + n) % segments.length];
    if (seg.p1.camera.z <= CAM_DEPTH) continue;
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, W, seg.clip); ctx.clip();
    for (const spr of seg.sprites) drawSprite(spr, seg);
    for (const slick of seg.slicks) drawSlick(slick, seg);
    for (const box of seg.boxes) if (box.taken <= 0) drawItemBox(box, seg);
    for (const k of seg.karts) drawRival(k, seg);
    for (const sk of G.seekers) if (findSegment(sk.s) === seg) drawSeeker(sk, seg);
    ctx.restore();
  }
  drawParticles(camS, playerY);
}

function drawSegment(seg) {
  const c = PALETTE[seg.color];
  const p1 = seg.p1.screen, p2 = seg.p2.screen;
  ctx.fillStyle = c.grass;
  ctx.fillRect(0, p2.y, W, p1.y - p2.y);
  const r1 = p1.w / 7, r2 = p2.w / 7;
  poly(p1.x - p1.w - r1, p1.y, p1.x - p1.w, p1.y, p2.x - p2.w, p2.y, p2.x - p2.w - r2, p2.y, c.rumble);
  poly(p1.x + p1.w + r1, p1.y, p1.x + p1.w, p1.y, p2.x + p2.w, p2.y, p2.x + p2.w + r2, p2.y, c.rumble);
  poly(p1.x - p1.w, p1.y, p1.x + p1.w, p1.y, p2.x + p2.w, p2.y, p2.x - p2.w, p2.y, c.road);
  if (seg.index <= 1) {
    // Chequered start / finish line.
    const cols = 10;
    for (let i = 0; i < cols; i++) {
      const t0 = i / cols, t1 = (i + 1) / cols;
      const xa1 = lerp(p1.x - p1.w, p1.x + p1.w, t0), xb1 = lerp(p1.x - p1.w, p1.x + p1.w, t1);
      const xa2 = lerp(p2.x - p2.w, p2.x + p2.w, t0), xb2 = lerp(p2.x - p2.w, p2.x + p2.w, t1);
      poly(xa1, p1.y, xb1, p1.y, xb2, p2.y, xa2, p2.y,
        (i + seg.index) % 2 ? '#14141c' : '#f8f9fa');
    }
  } else if (c.lane) {
    const lw1 = Math.max(1, p1.w / 42), lw2 = Math.max(1, p2.w / 42);
    for (const laneX of [-0.34, 0.34]) {
      poly(p1.x + laneX * p1.w - lw1, p1.y, p1.x + laneX * p1.w + lw1, p1.y,
        p2.x + laneX * p2.w + lw2, p2.y, p2.x + laneX * p2.w - lw2, p2.y, c.lane);
    }
  }
  if (seg.fog > 0.02) {
    ctx.fillStyle = `rgba(255,196,140,${Math.min(0.72, seg.fog)})`;
    ctx.fillRect(0, p2.y, W, p1.y - p2.y);
  }
}

// Screen placement helper for anything sitting on a segment.
function segPoint(seg, offsetX, frac = 0) {
  const scale = lerp(seg.p1.screen.scale, seg.p2.screen.scale, frac);
  return {
    x: lerp(seg.p1.screen.x, seg.p2.screen.x, frac) + scale * offsetX * ROAD_W * W / 2,
    y: lerp(seg.p1.screen.y, seg.p2.screen.y, frac),
    scale,
    roadHalf: scale * ROAD_W * W / 2,
  };
}

function drawItemBox(box, seg) {
  const pt = segPoint(seg, box.x, 0.5);
  const size = pt.roadHalf * 0.30;
  if (size < 3) return;
  const bob = Math.sin(G.time * 3.2 + box.spin) * size * 0.10;
  const cy = pt.y - size * 0.72 + bob;
  ctx.save();
  ctx.translate(pt.x, cy);
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath(); ctx.ellipse(0, size * 0.78 - bob, size * 0.42, size * 0.11, 0, 0, 6.29); ctx.fill();
  const squish = 0.72 + Math.abs(Math.cos(box.spin)) * 0.28;
  ctx.scale(squish, 1);
  const grad = ctx.createLinearGradient(0, -size / 2, 0, size / 2);
  grad.addColorStop(0, '#ffe066'); grad.addColorStop(1, '#f08c00');
  ctx.fillStyle = grad;
  rrect(-size / 2, -size / 2, size, size, size * 0.16); ctx.fill();
  ctx.lineWidth = Math.max(1.5, size * 0.06);
  ctx.strokeStyle = '#fff8e1'; ctx.stroke();
  ctx.fillStyle = '#7a3b00';
  ctx.font = `900 ${size * 0.68}px "Trebuchet MS",sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('?', 0, size * 0.04);
  ctx.restore();
}

function drawSlick(slick, seg) {
  const pt = segPoint(seg, slick.x, 0.5);
  const w = pt.roadHalf * 0.42;
  if (w < 3) return;
  ctx.fillStyle = 'rgba(24,80,40,0.88)';
  ctx.beginPath(); ctx.ellipse(pt.x, pt.y - w * 0.05, w / 2, w * 0.13, 0, 0, 6.29); ctx.fill();
  ctx.fillStyle = 'rgba(140,230,160,0.65)';
  ctx.beginPath(); ctx.ellipse(pt.x - w * 0.14, pt.y - w * 0.09, w * 0.16, w * 0.035, -0.3, 0, 6.29); ctx.fill();
}

function drawSeeker(sk, seg) {
  const frac = (((sk.s % SEG) + SEG) % SEG) / SEG;
  const pt = segPoint(seg, sk.x, frac);
  const r = pt.roadHalf * 0.16;
  if (r < 2) return;
  const cy = pt.y - r * 1.5 + Math.sin(G.time * 9) * r * 0.15;
  const grad = ctx.createRadialGradient(pt.x - r * 0.3, cy - r * 0.3, r * 0.1, pt.x, cy, r);
  grad.addColorStop(0, 'rgba(243,216,255,0.95)');
  grad.addColorStop(1, 'rgba(150,60,220,0.75)');
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.arc(pt.x, cy, r, 0, 6.29); ctx.fill();
  ctx.strokeStyle = '#e5c8ff'; ctx.lineWidth = Math.max(1, r * 0.09); ctx.stroke();
}

function drawParticles(camS, playerY) {
  for (const pt of G.particles) {
    const dz = pt.s - camS;
    if (dz < 60 || dz > SEG * DRAW_DIST) continue;
    const seg = findSegment(pt.s);
    const frac = (((pt.s % SEG) + SEG) % SEG) / SEG;
    const base = segPoint(seg, pt.x, frac);
    const size = pt.size * base.scale * 900;
    if (size < 0.6) continue;
    ctx.globalAlpha = clamp(pt.life * 1.8, 0, 1);
    ctx.fillStyle = pt.color;
    ctx.beginPath();
    ctx.arc(base.x, base.y - pt.h * base.scale * 260, size, 0, 6.29);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// ------------------------------------------------------------- track sprites
function drawSprite(spr, seg) {
  const pt = segPoint(seg, spr.offset);
  const u = pt.roadHalf * spr.scale; // one road-half-width at this depth, scaled
  if (u < 2) return;
  const { x, y } = pt;
  ctx.save();
  ctx.translate(x, y);
  if (spr.kind === 'pine') {
    const hgt = u * 1.55, wid = u * 0.62;
    ctx.fillStyle = '#5d3a1e';
    ctx.fillRect(-u * 0.045, -hgt * 0.22, u * 0.09, hgt * 0.22);
    const greens = ['#175c33', '#1e7342', '#27894f'];
    for (let i = 0; i < 3; i++) {
      const ty = -hgt * (0.16 + i * 0.27), tw = wid * (1 - i * 0.26);
      ctx.fillStyle = greens[i];
      ctx.beginPath();
      ctx.moveTo(-tw / 2, ty); ctx.lineTo(tw / 2, ty); ctx.lineTo(0, ty - hgt * 0.42);
      ctx.closePath(); ctx.fill();
    }
  } else if (spr.kind === 'rock') {
    ctx.fillStyle = '#868e96';
    ctx.beginPath();
    ctx.moveTo(-u * 0.34, 0); ctx.lineTo(-u * 0.2, -u * 0.34); ctx.lineTo(u * 0.08, -u * 0.44);
    ctx.lineTo(u * 0.36, -u * 0.16); ctx.lineTo(u * 0.3, 0); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#adb5bd';
    ctx.beginPath();
    ctx.moveTo(-u * 0.2, -u * 0.34); ctx.lineTo(u * 0.08, -u * 0.44);
    ctx.lineTo(u * 0.1, -u * 0.1); ctx.lineTo(-u * 0.08, -u * 0.08); ctx.closePath(); ctx.fill();
  } else if (spr.kind === 'bush') {
    for (const [ox, oy, r, c] of [[-0.2, -0.12, 0.2, '#2b8a3e'], [0.05, -0.2, 0.26, '#37b24d'],
        [0.28, -0.1, 0.17, '#2b8a3e']]) {
      ctx.fillStyle = c;
      ctx.beginPath(); ctx.arc(ox * u, oy * u, r * u, 0, 6.29); ctx.fill();
    }
    ctx.fillStyle = '#ffd43b';
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.arc((Math.sin(spr.seed * 40 + i * 2.4) * 0.24) * u, (-0.16 - (i % 2) * 0.1) * u,
        Math.max(1, u * 0.025), 0, 6.29);
      ctx.fill();
    }
  } else if (spr.kind === 'sign') {
    ctx.fillStyle = '#6d4c2f';
    ctx.fillRect(-u * 0.025, -u * 0.5, u * 0.05, u * 0.5);
    ctx.fillStyle = '#1971c2';
    rrect(-u * 0.26, -u * 0.74, u * 0.52, u * 0.26, u * 0.04); ctx.fill();
    ctx.strokeStyle = '#e7f5ff'; ctx.lineWidth = Math.max(1, u * 0.02); ctx.stroke();
    ctx.fillStyle = '#fff';
    const dir = spr.offset > 0 ? -1 : 1;
    ctx.beginPath();
    ctx.moveTo(dir * u * 0.15, -u * 0.61); ctx.lineTo(-dir * u * 0.09, -u * 0.69);
    ctx.lineTo(-dir * u * 0.09, -u * 0.53); ctx.closePath(); ctx.fill();
  } else if (spr.kind === 'lamp') {
    ctx.strokeStyle = '#343a40'; ctx.lineWidth = Math.max(1.5, u * 0.045);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -u * 1.05);
    ctx.quadraticCurveTo(0, -u * 1.22, (spr.offset > 0 ? -1 : 1) * u * 0.3, -u * 1.2); ctx.stroke();
    const lx = (spr.offset > 0 ? -1 : 1) * u * 0.3;
    const glow = ctx.createRadialGradient(lx, -u * 1.16, 1, lx, -u * 1.16, u * 0.34);
    glow.addColorStop(0, 'rgba(255,240,180,0.95)'); glow.addColorStop(1, 'rgba(255,220,140,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(lx, -u * 1.16, u * 0.34, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#fff3bf';
    ctx.beginPath(); ctx.arc(lx, -u * 1.16, Math.max(1.5, u * 0.07), 0, 6.29); ctx.fill();
  } else if (spr.kind === 'flag') {
    ctx.strokeStyle = '#e9ecef'; ctx.lineWidth = Math.max(1.5, u * 0.035);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -u * 1.25); ctx.stroke();
    const cols = ['#e83a3a', '#ffd23f', '#2e9be6', '#37b24d'];
    const wave = Math.sin(G.time * 5 + spr.seed * 9) * u * 0.05;
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = cols[(i + Math.floor(spr.seed * 4)) % 4];
      const fy = -u * 1.25 + i * u * 0.17;
      ctx.beginPath();
      ctx.moveTo(0, fy); ctx.lineTo(u * 0.42, fy + u * 0.07 + wave); ctx.lineTo(0, fy + u * 0.15);
      ctx.closePath(); ctx.fill();
    }
  } else if (spr.kind === 'lighthouse') {
    const hgt = u * 1.9, bw = u * 0.34;
    ctx.fillStyle = '#6c757d';
    ctx.beginPath(); ctx.ellipse(0, -u * 0.03, u * 0.55, u * 0.14, 0, 0, 6.29); ctx.fill();
    for (let i = 0; i < 5; i++) {
      const t0 = i / 5, t1 = (i + 1) / 5;
      const w0 = bw * (1 - t0 * 0.38), w1 = bw * (1 - t1 * 0.38);
      ctx.fillStyle = i % 2 ? '#e83a3a' : '#f8f9fa';
      ctx.beginPath();
      ctx.moveTo(-w0, -hgt * t0); ctx.lineTo(w0, -hgt * t0);
      ctx.lineTo(w1, -hgt * t1); ctx.lineTo(-w1, -hgt * t1);
      ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = '#212529';
    ctx.fillRect(-bw * 0.72, -hgt - u * 0.1, bw * 1.44, u * 0.1);
    const lampY = -hgt - u * 0.24;
    const glow = ctx.createRadialGradient(0, lampY, 1, 0, lampY, u * 0.75);
    glow.addColorStop(0, 'rgba(255,244,190,0.95)'); glow.addColorStop(1, 'rgba(255,230,160,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(0, lampY, u * 0.75, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#ffe98a';
    rrect(-bw * 0.5, lampY - u * 0.13, bw, u * 0.26, u * 0.04); ctx.fill();
    ctx.fillStyle = '#c92a2a';
    ctx.beginPath();
    ctx.moveTo(-bw * 0.78, lampY - u * 0.13); ctx.lineTo(bw * 0.78, lampY - u * 0.13);
    ctx.lineTo(0, lampY - u * 0.42); ctx.closePath(); ctx.fill();
  } else if (spr.kind === 'stand') {
    const wdt = u * 1.5, hgt = u * 0.78;
    ctx.fillStyle = '#495057';
    ctx.fillRect(-wdt / 2, -hgt * 0.55, wdt, hgt * 0.55);
    const crowd = ['#ffd43b', '#ff8787', '#74c0fc', '#b2f2bb', '#e5dbff', '#fff'];
    for (let row = 0; row < 4; row++)
      for (let i = 0; i < 14; i++) {
        ctx.fillStyle = crowd[Math.floor(Math.abs(Math.sin(i * 7.3 + row * 3.1 + spr.seed * 20)) * 6) % 6];
        ctx.beginPath();
        ctx.arc(-wdt / 2 + (i + 0.5) * wdt / 14, -hgt * (0.62 + row * 0.1),
          Math.max(1, u * 0.045), 0, 6.29);
        ctx.fill();
      }
    ctx.fillStyle = '#1971c2';
    ctx.beginPath();
    ctx.moveTo(-wdt * 0.58, -hgt * 1.02); ctx.lineTo(wdt * 0.58, -hgt * 1.02);
    ctx.lineTo(wdt * 0.44, -hgt * 1.22); ctx.lineTo(-wdt * 0.44, -hgt * 1.22);
    ctx.closePath(); ctx.fill();
  } else if (spr.kind === 'arch') {
    const half = pt.roadHalf * 1.22, top = -pt.roadHalf * 0.98;
    ctx.fillStyle = '#212529';
    ctx.fillRect(-half - pt.roadHalf * 0.07, top, pt.roadHalf * 0.14, -top);
    ctx.fillRect(half - pt.roadHalf * 0.07, top, pt.roadHalf * 0.14, -top);
    const bh = pt.roadHalf * 0.30;
    ctx.fillStyle = '#123a6d';
    rrect(-half - pt.roadHalf * 0.1, top - bh, (half + pt.roadHalf * 0.1) * 2, bh, bh * 0.18);
    ctx.fill();
    // Chequered trim along the banner.
    const sq = bh * 0.34;
    for (let i = 0; i * sq < half * 2; i++) {
      ctx.fillStyle = i % 2 ? '#f8f9fa' : '#14141c';
      ctx.fillRect(-half + i * sq, top - sq, sq, sq);
    }
    ctx.fillStyle = '#ffd23f';
    ctx.font = `900 ${bh * 0.52}px "Trebuchet MS",sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('PINECOVE GRAND PRIX', 0, top - bh * 0.62);
  }
  ctx.restore();
}

// ---------------------------------------------------------------- kart drawing
function drawKartShape(cx, bottomY, w, kart, opts = {}) {
  const h = w * 0.78;
  const d = kart.def;
  ctx.save();
  ctx.translate(cx, bottomY);
  // Shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.30)';
  ctx.beginPath(); ctx.ellipse(0, -h * 0.015, w * 0.52, h * 0.075, 0, 0, 6.29); ctx.fill();
  const tilt = (kart.driftDir || 0) * 0.16 + (kart.steerVis || 0) * 0.07;
  ctx.rotate(tilt);
  if (kart.spin > 0) ctx.scale(Math.max(0.18, Math.abs(Math.cos(G.time * 16))), 1);
  const bounce = opts.bounce || 0;
  ctx.translate(0, bounce);
  // Boost flames.
  if (kart.boost > 0) {
    for (const fx of [-0.20, 0.20]) {
      const fl = h * (0.34 + Math.random() * 0.22);
      const grad = ctx.createLinearGradient(0, -h * 0.16, 0, -h * 0.16 + fl);
      grad.addColorStop(0, '#fff3bf'); grad.addColorStop(0.4, '#ff922b');
      grad.addColorStop(1, 'rgba(232,58,58,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(fx * w - w * 0.055, -h * 0.16);
      ctx.lineTo(fx * w + w * 0.055, -h * 0.16);
      ctx.lineTo(fx * w, -h * 0.16 + fl);
      ctx.closePath(); ctx.fill();
    }
  }
  // Rear wheels.
  for (const side of [-1, 1]) {
    ctx.fillStyle = '#16161d';
    rrect(side * w * 0.50 - w * 0.105, -h * 0.34, w * 0.21, h * 0.34, w * 0.07); ctx.fill();
    ctx.fillStyle = '#343a40';
    rrect(side * w * 0.50 - w * 0.07, -h * 0.29, w * 0.14, h * 0.24, w * 0.05); ctx.fill();
    ctx.fillStyle = d.trim;
    ctx.beginPath(); ctx.arc(side * w * 0.50, -h * 0.17, w * 0.045, 0, 6.29); ctx.fill();
    // Front wheels peeking out.
    ctx.fillStyle = '#16161d';
    rrect(side * w * 0.40 - w * 0.06, -h * 0.52, w * 0.12, h * 0.20, w * 0.04); ctx.fill();
  }
  // Body shell.
  const bodyGrad = ctx.createLinearGradient(0, -h * 0.62, 0, -h * 0.08);
  bodyGrad.addColorStop(0, d.body); bodyGrad.addColorStop(1, shade(d.body, -38));
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(-w * 0.44, -h * 0.10);
  ctx.quadraticCurveTo(-w * 0.47, -h * 0.44, -w * 0.30, -h * 0.54);
  ctx.lineTo(w * 0.30, -h * 0.54);
  ctx.quadraticCurveTo(w * 0.47, -h * 0.44, w * 0.44, -h * 0.10);
  ctx.quadraticCurveTo(0, -h * 0.015, -w * 0.44, -h * 0.10);
  ctx.closePath(); ctx.fill();
  // Side pods + trim stripe.
  ctx.fillStyle = d.trim;
  rrect(-w * 0.40, -h * 0.30, w * 0.80, h * 0.075, h * 0.035); ctx.fill();
  // Exhausts.
  ctx.fillStyle = '#868e96';
  for (const fx of [-0.20, 0.20]) {
    ctx.beginPath(); ctx.ellipse(fx * w, -h * 0.17, w * 0.052, h * 0.045, 0, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#212529';
    ctx.beginPath(); ctx.ellipse(fx * w, -h * 0.17, w * 0.032, h * 0.028, 0, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#868e96';
  }
  // Number plate.
  ctx.fillStyle = '#f8f9fa';
  rrect(-w * 0.11, -h * 0.47, w * 0.22, h * 0.17, w * 0.03); ctx.fill();
  ctx.fillStyle = '#212529';
  ctx.font = `900 ${h * 0.145}px "Trebuchet MS",sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(kart.idx + 1), 0, -h * 0.382);
  // Spoiler.
  ctx.fillStyle = shade(d.body, -22);
  ctx.fillRect(-w * 0.30, -h * 0.66, w * 0.05, h * 0.16);
  ctx.fillRect(w * 0.25, -h * 0.66, w * 0.05, h * 0.16);
  ctx.fillStyle = d.body;
  rrect(-w * 0.46, -h * 0.74, w * 0.92, h * 0.095, h * 0.04); ctx.fill();
  ctx.fillStyle = d.trim;
  rrect(-w * 0.46, -h * 0.74, w * 0.92, h * 0.032, h * 0.016); ctx.fill();
  // Seat + driver torso.
  ctx.fillStyle = '#2b2b33';
  rrect(-w * 0.20, -h * 0.78, w * 0.40, h * 0.34, w * 0.09); ctx.fill();
  ctx.fillStyle = shade(d.body, 26);
  rrect(-w * 0.165, -h * 0.80, w * 0.33, h * 0.30, w * 0.10); ctx.fill();
  // Arms reaching to the wheel.
  ctx.strokeStyle = shade(d.body, 10);
  ctx.lineWidth = w * 0.075; ctx.lineCap = 'round';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * w * 0.15, -h * 0.72);
    ctx.quadraticCurveTo(side * w * 0.30, -h * 0.66, side * w * 0.24, -h * 0.56);
    ctx.stroke();
  }
  // Helmet with stripe and visor shadow.
  const hy = -h * 0.92, hr = w * 0.152;
  ctx.fillStyle = d.helmet;
  ctx.beginPath(); ctx.arc(0, hy, hr, 0, 6.29); ctx.fill();
  ctx.save();
  ctx.beginPath(); ctx.arc(0, hy, hr, 0, 6.29); ctx.clip();
  ctx.fillStyle = d.body;
  ctx.fillRect(-hr * 0.34, hy - hr, hr * 0.68, hr * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.beginPath(); ctx.ellipse(-hr * 0.42, hy - hr * 0.45, hr * 0.34, hr * 0.2, -0.6, 0, 6.29); ctx.fill();
  ctx.restore();
  ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = Math.max(1, w * 0.012);
  ctx.beginPath(); ctx.arc(0, hy, hr, 0, 6.29); ctx.stroke();
  // Shield bubble.
  if (kart.shield > 0) {
    ctx.fillStyle = 'rgba(120,200,255,0.16)';
    ctx.strokeStyle = 'rgba(160,220,255,0.85)';
    ctx.lineWidth = Math.max(1.5, w * 0.014);
    ctx.beginPath(); ctx.ellipse(0, -h * 0.52, w * 0.60, h * 0.62, 0, 0, 6.29);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.beginPath(); ctx.ellipse(-w * 0.30, -h * 0.92, w * 0.13, h * 0.07, -0.6, 0, 6.29); ctx.fill();
  }
  ctx.restore();
  // Name tag for rivals.
  if (opts.nameTag && w > 46) {
    ctx.save();
    ctx.font = `800 ${clamp(w * 0.13, 11, 21)}px "Trebuchet MS",sans-serif`;
    const tw = ctx.measureText(d.name).width + 16;
    ctx.fillStyle = 'rgba(10,16,34,0.72)';
    rrect(cx - tw / 2, bottomY - h * 1.30, tw, clamp(w * 0.17, 17, 27), 8); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(d.name, cx, bottomY - h * 1.30 + clamp(w * 0.085, 9, 14));
    ctx.restore();
  }
}
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const r = clamp((n >> 16) + amt, 0, 255);
  const g = clamp(((n >> 8) & 0xff) + amt, 0, 255);
  const b = clamp((n & 0xff) + amt, 0, 255);
  return `rgb(${r},${g},${b})`;
}
function drawRival(k, seg) {
  if (k.s - (G.player.s - PLAYER_Z) < 650) return; // beside/behind camera
  const frac = (((k.s % SEG) + SEG) % SEG) / SEG;
  const pt = segPoint(seg, k.x, frac);
  const w = pt.roadHalf * 0.44;
  if (w < 4) return;
  drawKartShape(pt.x, pt.y, w, k, { nameTag: true });
}
function drawPlayer() {
  const p = G.player;
  const speedPct = p.speed / MAX_SPEED;
  const bounce = Math.abs(p.x) > 1.02 && p.speed > 800
    ? Math.sin(G.time * 46) * 3.2 : Math.sin(G.time * 18) * speedPct * 1.4;
  drawKartShape(W / 2, H - 26, 318, p, { bounce });
  // Speed streaks at boost.
  if (p.boost > 0) {
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 3; ctx.lineCap = 'round';
    for (let i = 0; i < 14; i++) {
      const ang = (i / 14) * 6.28 + Math.sin(i * 7.7) * 0.2;
      const r0 = 330 + ((G.time * 900 + i * 137) % 260);
      ctx.beginPath();
      ctx.moveTo(W / 2 + Math.cos(ang) * r0, H / 2 + Math.sin(ang) * r0 * 0.62);
      ctx.lineTo(W / 2 + Math.cos(ang) * (r0 + 64), H / 2 + Math.sin(ang) * (r0 + 64) * 0.62);
      ctx.stroke();
    }
  }
}

// ----------------------------------------------------------------------- HUD
const ORDINAL = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];
function fmtTime(t) {
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}
function pill(x, y, w, h, fill = 'rgba(10,16,34,0.72)') {
  ctx.fillStyle = fill;
  rrect(x, y, w, h, 14); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 2; ctx.stroke();
}
function text(str, x, y, size, color = '#fff', align = 'left', weight = 900) {
  ctx.font = `${weight} ${size}px "Trebuchet MS",sans-serif`;
  ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillText(str, x + 2, y + 2);
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}

function drawHUD() {
  const p = G.player;
  // Lap + position, top-left.
  pill(22, 20, 252, 78);
  text(`LAP ${lapOf(p)}/${TOTAL_LAPS}`, 40, 60, 46, '#ffd23f');
  pill(22, 108, 252, 78);
  text(ORDINAL[G.position - 1], 40, 148, 46, '#fff');
  text('/ 8', 168, 152, 30, '#b9c6dd');
  // Race timer, top-right.
  pill(W - 238, 20, 216, 62);
  text(fmtTime(G.raceTime), W - 130, 52, 36, '#fff', 'center');
  // Item slot, bottom-left.
  pill(22, H - 128, 196, 106);
  text('ITEM  [E]', 40, H - 104, 17, '#b9c6dd');
  if (p.item && p.roulette > 0) {
    const spinItem = ITEMS[Math.floor(G.time * 14) % ITEMS.length];
    text(spinItem.glyph, 66, H - 58, 52, spinItem.color, 'center');
    text('···', 140, H - 58, 30, '#fff', 'center');
  } else if (p.item) {
    text(p.item.glyph, 66, H - 58, 52, p.item.color, 'center');
    ctx.font = '800 19px "Trebuchet MS",sans-serif';
    const words = p.item.label.split(' ');
    text(words[0], 108, H - 72, 20, '#fff');
    text(words.slice(1).join(' '), 108, H - 46, 20, '#fff');
  } else {
    text('—', 66, H - 58, 44, '#5b6b84', 'center');
    text('grab a ?', 108, H - 58, 19, '#8fa3bf');
  }
  if (p.shield > 0) text(`AEGIS ${Math.ceil(p.shield)}s`, 40, H - 140, 18, '#74c0fc');
  // Drift charge bar.
  if (p.driftDir !== 0 || p.boost > 0) {
    const bw = 300, bx = W / 2 - bw / 2, by = H - 52;
    pill(bx - 8, by - 8, bw + 16, 34, 'rgba(10,16,34,0.6)');
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    rrect(bx, by, bw, 18, 9); ctx.fill();
    const frac = p.boost > 0 ? 1 : clamp(p.driftCharge / 2, 0, 1);
    ctx.fillStyle = p.boost > 0 ? '#ff922b' : p.driftCharge > 1.4 ? '#ff922b'
      : p.driftCharge > 0.55 ? '#4dabf7' : '#ced4da';
    if (frac > 0.02) { rrect(bx, by, bw * frac, 18, 9); ctx.fill(); }
    text(p.boost > 0 ? 'BOOST!' : 'DRIFT', W / 2, by + 9, 15, '#fff', 'center');
  }
  // Speedometer, bottom-right.
  const kmh = Math.round(p.speed / MAX_SPEED * 118);
  pill(W - 252, H - 128, 230, 106);
  text(String(kmh), W - 108, H - 72, 62, p.boost > 0 ? '#ff922b' : '#fff', 'center');
  text('km/h', W - 108, H - 32, 20, '#b9c6dd', 'center');
  drawProgress();
  // Centre message.
  if (G.messageT > 0 && G.state === 'race') {
    const scale = 1 + Math.max(0, G.messageT - 1.9) * 0.5;
    ctx.save();
    ctx.translate(W / 2, 190); ctx.scale(scale, scale);
    text(G.message, 0, 0, 54, '#ffd23f', 'center');
    ctx.restore();
  }
  text('↑ drive · ←→ steer · SHIFT drift · E item · P pause · M mute',
    W / 2, H - 14, 15, 'rgba(255,255,255,0.75)', 'center', 700);
}

function drawProgress() {
  // Vertical race-progress bar: chequered top = finish, dots = all 8 karts.
  const bx = W - 52, by = 118, bh = 372;
  pill(bx - 16, by - 34, 58, bh + 62, 'rgba(10,16,34,0.55)');
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = i % 2 ? '#f8f9fa' : '#14141c';
    ctx.fillRect(bx - 8 + i * 11, by - 24, 11, 11);
    ctx.fillStyle = i % 2 ? '#14141c' : '#f8f9fa';
    ctx.fillRect(bx - 8 + i * 11, by - 13, 11, 11);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 4; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(bx + 14, by + 6); ctx.lineTo(bx + 14, by + bh); ctx.stroke();
  for (const k of [...G.karts].sort((a, b) => a.isPlayer ? 1 : -1)) {
    const frac = clamp(k.s / raceDist(), 0, 1);
    const y = by + bh - frac * bh;
    ctx.fillStyle = k.def.body;
    ctx.beginPath(); ctx.arc(bx + 14, y, k.isPlayer ? 11 : 8, 0, 6.29); ctx.fill();
    ctx.strokeStyle = k.isPlayer ? '#ffd23f' : 'rgba(255,255,255,0.85)';
    ctx.lineWidth = k.isPlayer ? 3.5 : 2; ctx.stroke();
  }
  text('FIN', bx + 14, by + bh + 22, 13, '#b9c6dd', 'center', 800);
}

function drawCountdown() {
  const c = Math.ceil(G.countdown - 0.6);
  if (c < 1) return;
  // Start lights.
  const lx = W / 2, ly = 118;
  pill(lx - 118, ly - 40, 236, 80, 'rgba(10,16,34,0.82)');
  for (let i = 0; i < 3; i++) {
    const lit = 3 - c >= i;
    ctx.fillStyle = lit ? '#e83a3a' : '#3a3f4a';
    ctx.beginPath(); ctx.arc(lx - 68 + i * 68, ly, 26, 0, 6.29); ctx.fill();
    if (lit) {
      ctx.fillStyle = 'rgba(255,120,120,0.35)';
      ctx.beginPath(); ctx.arc(lx - 68 + i * 68, ly, 36, 0, 6.29); ctx.fill();
    }
  }
  text(String(c), W / 2, 268, 120, '#ffd23f', 'center');
  text('Hold ↑ for a launch boost!', W / 2, 348, 26, '#fff', 'center');
}

function drawTitle() {
  ctx.fillStyle = 'rgba(8,12,30,0.42)';
  ctx.fillRect(0, 0, W, H);
  const pw = 780, ph = 486, px = W / 2 - pw / 2, py = 92;
  ctx.fillStyle = 'rgba(10,18,40,0.88)';
  rrect(px, py, pw, ph, 26); ctx.fill();
  ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 4; ctx.stroke();
  // Chequered ribbon.
  const sq = 26;
  for (let i = 0; i * sq < pw - 40; i++) {
    ctx.fillStyle = i % 2 ? '#f8f9fa' : '#14141c';
    ctx.fillRect(px + 20 + i * sq, py + 18, sq, 15);
    ctx.fillStyle = i % 2 ? '#14141c' : '#f8f9fa';
    ctx.fillRect(px + 20 + i * sq, py + 33, sq, 15);
  }
  text('PINECOVE', W / 2, py + 104, 84, '#ffd23f', 'center');
  text('GRAND PRIX', W / 2, py + 172, 84, '#fff', 'center');
  text('8 karts · 3 laps · one golden-hour coastal circuit', W / 2, py + 222, 24, '#b9c6dd', 'center', 700);
  const rows = [
    ['↑ / W', 'accelerate        ↓ / S  brake'],
    ['← → / A D', 'steer'],
    ['SHIFT / SPACE + steer', 'drift — release for a boost'],
    ['E / X', 'use item (Tonic, Aegis, Slick, Seeker)'],
    ['P pause · R restart · M mute · H help', ''],
  ];
  rows.forEach(([a, b], i) => {
    text(a, px + 70, py + 272 + i * 36, 22, '#74c0fc');
    text(b, px + 390, py + 272 + i * 36, 22, '#e7edf7', 'left', 700);
  });
  if (Math.sin(G.time * 4) > -0.35)
    text('▶  PRESS ENTER TO RACE', W / 2, py + ph - 42, 34, '#51cf66', 'center');
}

function drawResults() {
  ctx.fillStyle = 'rgba(8,12,30,0.45)';
  ctx.fillRect(0, 0, W, H);
  const pw = 640, ph = 560, px = W / 2 - pw / 2, py = 66;
  ctx.fillStyle = 'rgba(10,18,40,0.92)';
  rrect(px, py, pw, ph, 24); ctx.fill();
  ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 4; ctx.stroke();
  const sq = 24;
  for (let i = 0; i * sq < pw - 40; i++) {
    ctx.fillStyle = i % 2 ? '#f8f9fa' : '#14141c';
    ctx.fillRect(px + 20 + i * sq, py + 16, sq, 14);
    ctx.fillStyle = i % 2 ? '#14141c' : '#f8f9fa';
    ctx.fillRect(px + 20 + i * sq, py + 30, sq, 14);
  }
  const mine = G.results.find((r) => r.isPlayer);
  text('FINISH!', W / 2, py + 82, 52, '#ffd23f', 'center');
  text(`You placed ${ORDINAL[mine.place - 1]} of 8`, W / 2, py + 130, 32, '#fff', 'center');
  G.results.forEach((r, i) => {
    const y = py + 184 + i * 40;
    if (r.isPlayer) {
      ctx.fillStyle = 'rgba(255,210,63,0.20)';
      rrect(px + 28, y - 18, pw - 56, 36, 10); ctx.fill();
    }
    text(ORDINAL[r.place - 1], px + 56, y, 26, r.place === 1 ? '#ffd23f' : '#b9c6dd');
    ctx.fillStyle = r.body;
    ctx.beginPath(); ctx.arc(px + 140, y, 13, 0, 6.29); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
    text(r.name, px + 168, y, 26, r.isPlayer ? '#ffd23f' : '#fff');
    text(fmtTime(r.time), px + pw - 56, y, 26, '#e7edf7', 'right');
  });
  if (Math.sin(G.time * 4) > -0.35)
    text('▶  ENTER / R — RACE AGAIN', W / 2, py + ph - 34, 28, '#51cf66', 'center');
}

function drawOverlayPanel(title, lines) {
  ctx.fillStyle = 'rgba(8,12,30,0.55)';
  ctx.fillRect(0, 0, W, H);
  const pw = 620, ph = 120 + lines.length * 38, px = W / 2 - pw / 2, py = H / 2 - ph / 2;
  ctx.fillStyle = 'rgba(10,18,40,0.92)';
  rrect(px, py, pw, ph, 22); ctx.fill();
  ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 3; ctx.stroke();
  text(title, W / 2, py + 52, 44, '#ffd23f', 'center');
  lines.forEach((line, i) => text(line, W / 2, py + 112 + i * 38, 23, '#e7edf7', 'center', 700));
}

function render() {
  ctx.save();
  if (G.shake > 0)
    ctx.translate((Math.random() - 0.5) * G.shake * 26, (Math.random() - 0.5) * G.shake * 18);
  drawSky();
  renderRoad();
  drawPlayer();
  ctx.restore();
  if (G.state !== 'title') drawHUD();
  if (G.state === 'countdown') drawCountdown();
  if (G.state === 'title') drawTitle();
  if (G.state === 'finished') drawResults();
  if (G.state === 'paused')
    drawOverlayPanel('PAUSED', ['P / Esc — resume', 'R — restart race', 'M — mute']);
  else if (G.help)
    drawOverlayPanel('HOW TO RACE', [
      '↑/W accelerate · ↓/S brake · ←→/AD steer',
      'Hold SHIFT while steering to drift;',
      'release with a full bar for a big boost.',
      'Drive through ? boxes, press E to use the item.',
      'Turbo Tonic boosts · Aegis blocks one hit',
      'Kelp Slick drops behind · Seeker hunts ahead.',
      'Grass and sand slow you down. 3 laps. Good luck!',
    ]);
}

// ------------------------------------------------------- screenshot staging
function stageShot(kind) {
  resetRace();
  const p = G.player;
  if (kind === 'grid') {
    G.state = 'countdown';
    G.countdown = 2.6; G.lastCount = 2;
    return;
  }
  G.state = 'race';
  if (kind === 'cover' || kind === 'drift') {
    // Lap 2, mid-pack, item boxes and rivals in view.
    p.s = trackLength * (kind === 'drift' ? 1.295 : 1.225);
    p.x = kind === 'drift' ? 0.28 : 0.10;
    p.speed = MAX_SPEED * 0.94;
    p.lapShown = 2;
    p.item = ITEMS.find((i) => i.id === (kind === 'drift' ? 'seeker' : 'tonic'));
    const ahead = [2600, 5400, 9800];
    const behind = [-2400, -5200, -8600, -12500];
    G.karts.forEach((k, i) => {
      if (k.isPlayer) return;
      const slot = i - 1;
      k.s = p.s + (slot < 3 ? ahead[slot] : behind[slot - 3]);
      k.x = [-0.45, 0.38, -0.1, 0.5, -0.55, 0.15, -0.3][slot];
      k.lane = k.x;
      k.speed = MAX_SPEED * 0.92;
      k.lapShown = 2;
    });
    G.raceTime = 38.42;
    if (kind === 'drift') {
      p.driftDir = 1; p.driftCharge = 1.72; p.boost = 2.4;
      showMessage('DRIFT BOOST!', 2.0);
    } else {
      showMessage('LAP 2', 2.0);
    }
    computePositions();
    return;
  }
  if (kind === 'results') {
    G.raceTime = 46.87;
    const order = [0, 3, 1, 7, 2, 5, 4, 6];
    order.forEach((kartIdx, place) => {
      const k = G.karts[kartIdx];
      k.s = raceDist() + (8 - place) * 900;
      k.x = (place % 3 - 1) * 0.4;
      k.speed = MAX_SPEED * 0.55;
      k.finished = true;
      k.finishTime = 46.87 + place * 1.37;
    });
    p.s = raceDist() + 7200;
    finishRace();
  }
}

// ----------------------------------------------------------------- main loop
buildTrack();
resetRace();
if (G.shot) stageShot(G.shot);
let lastTs = performance.now();
function frame(ts) {
  const dt = clamp((ts - lastTs) / 1000, 0, 0.05);
  lastTs = ts;
  if (!(G.shot === 'grid' && G.state === 'countdown')) update(dt);
  else { G.time += dt; }
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Small hook so automated play-tests can drive and inspect the game.
window.__kart = {
  get state() { return G.state; },
  snapshot() {
    const p = G.player;
    return {
      state: G.state, raceTime: +G.raceTime.toFixed(2),
      player: { s: Math.round(p.s), x: +p.x.toFixed(2), speed: Math.round(p.speed),
        lap: lapOf(p), place: G.position, item: p.item ? p.item.id : null,
        boost: +p.boost.toFixed(2), shield: +p.shield.toFixed(2), spin: +p.spin.toFixed(2),
        driftCharge: +p.driftCharge.toFixed(2), finished: p.finished },
      karts: G.karts.map((k) => ({ name: k.def.name, s: Math.round(k.s),
        speed: Math.round(k.speed), place: k.place, finished: k.finished })),
      trackLength, segments: segments.length,
    };
  },
  start: () => startCountdown(),
  give: (id) => { G.player.item = ITEMS.find((i) => i.id === id) || null; G.player.roulette = 0; },
  use: () => useItem(G.player),
  teleport: (s, x = 0) => { G.player.s = s; G.player.x = x; },
  setSpeed: (v) => { G.player.speed = v; },
  stage: (kind) => stageShot(kind),
};
