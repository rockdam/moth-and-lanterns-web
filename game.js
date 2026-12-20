/* Moth & Lanterns — core game (logic + canvas rendering). No DOM access here,
   so the same file runs in the browser and in offline tests. */
(function (root) {
  'use strict';

  var BAND = 720;            // playable world height in units
  var STEP = 1 / 240;        // fixed physics step (same result at any refresh rate)
  var FLY_SPEED = 760;
  var MOTH_R = 9;
  var CAPTURE_PAD = 12;
  var MAX_FLY = 2.1;

  var PALETTES = [
    { id: 'ember',  cost: 0,   a: '#ffb36b', b: '#e8613c', glow: 'rgba(255,170,90,0.55)', dot: '#fff2c9' },
    { id: 'moon',   cost: 100, a: '#e8eefc', b: '#9fb3e8', glow: 'rgba(200,215,255,0.55)', dot: '#ffffff' },
    { id: 'jade',   cost: 200, a: '#9ff0c4', b: '#2fa889', glow: 'rgba(120,240,190,0.5)', dot: '#e9fff4' },
    { id: 'rose',   cost: 350, a: '#ffc2dc', b: '#e05a93', glow: 'rgba(255,150,200,0.5)', dot: '#fff0f7' },
    { id: 'aurora', cost: 600, a: '#b8f3ff', b: '#9b6bff', glow: 'rgba(170,160,255,0.55)', dot: '#f4ecff' },
    { id: 'gold',   cost: 1000, a: '#fff1a6', b: '#d99a1e', glow: 'rgba(255,215,100,0.6)', dot: '#ffffff' }
  ];

  // Skins only change how the moth looks; they never change play.
  var NO_PERKS = { dust: 0, perfect: 0, burn: 0, magnet: 0, cloud: 0, star: 0 };

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }

  // smooth 1D value noise for hills
  function hash(n) { var s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); }
  function noise1(x) {
    var i = Math.floor(x), f = x - i; var u = f * f * (3 - 2 * f);
    return lerp(hash(i), hash(i + 1), u);
  }

  // ---------- night scenes: the sky changes every 12 lanterns ----------
  // f is how full the moon is (1 full, 0.5 half, 0.25 a thin crescent).
  var SCENE_EVERY = 12; // lanterns per night scene
  var THEMES = [
    { id: 'village', sky: ['#07061c', '#181238', '#35205a', '#5a2f66'], neb: ['215,140,210', '140,130,230'], haze: '160,100,170',
      hills: ['#2e1f50', '#20163a', '#130d25'], rim: '190,160,225', mist: '110,80,150',
      kinds: [null, 'trees', 'town'], moon: { f: 1, tint: 'warm', r: 1 }, fx: null },
    { id: 'lake', sky: ['#020a22', '#082a52', '#145083', '#2e85a8'], neb: ['120,200,230', '110,140,240'], haze: '90,150,190',
      hills: ['#174a6e', '#0e3352', '#061a2e'], rim: '150,205,240', mist: '70,130,170',
      kinds: [null, 'trees', 'lake'], moon: { f: 0.78, tint: 'cool', r: 0.95 }, fx: 'fireflies' },
    { id: 'aurora', sky: ['#010812', '#04202e', '#0b3a44', '#1d6058'], neb: ['120,240,200', '140,170,255'], haze: '110,190,170',
      hills: ['#1b3249', '#12243a', '#0a1624'], rim: '215,240,255', mist: '90,160,170',
      kinds: ['peaks', 'trees', 'trees'], moon: { f: 0.28, tint: 'cool', r: 0.9 }, fx: 'aurora' },
    { id: 'blossom', sky: ['#1a0a22', '#3d1640', '#7a2e62', '#c4628a'], neb: ['255,160,200', '200,140,230'], haze: '220,130,170',
      hills: ['#5a2552', '#3e1840', '#220c26'], rim: '255,195,225', mist: '170,90,140',
      kinds: [null, 'blossom', 'town'], moon: { f: 0.52, tint: 'pink', r: 0.95 }, fx: 'petals' },
    { id: 'reeds', sky: ['#0a0a24', '#2a1a3a', '#7a3a3a', '#e08a48'], neb: ['255,190,120', '200,140,200'], haze: '230,150,90',
      hills: ['#4a2a2a', '#331c22', '#1a0e12'], rim: '255,205,150', mist: '170,110,90',
      kinds: [null, 'trees', 'reeds'], moon: { f: 1, tint: 'harvest', r: 1.3, low: true }, fx: 'fireflies' }
  ];
  var MOON_TINTS = {
    warm: { c: ['#fffbf1', '#f6e9cf', '#e8d3ae'], halo: '255,236,205', maria: '176,150,118', dark: '#2b2340' },
    cool: { c: ['#ffffff', '#e8effc', '#c6d3ee'], halo: '205,222,255', maria: '138,152,186', dark: '#16223a' },
    pink: { c: ['#fff8fb', '#fbe4ef', '#efc5d8'], halo: '255,212,232', maria: '186,140,160', dark: '#2e1a30' },
    harvest: { c: ['#fff2d4', '#ffcf86', '#ec9a4e'], halo: '255,175,95', maria: '196,112,62', dark: '#2e1a20' }
  };

  function lanternY(L, t) {
    if (L.kind !== 'drift') return L.y0;
    return L.y0 + L.amp * Math.sin((t * Math.PI * 2) / L.per + L.phase);
  }

  function create(opts) {
    opts = opts || {};
    var hooks = opts.hooks || {};
    var text = opts.text || function (k) { return k; };
    var g = {};

    function emit(name, a, b) { if (hooks[name]) hooks[name](a, b); }

    g.view = { w: 1280, h: 720, dpr: 1, scale: 1, vw: 1280, vh: 720, portrait: false };
    g.palette = PALETTES[0];
    g.perks = NO_PERKS;
    g.hintFlags = { flicker: false, cloud: false };
    g.controlHint = 'any';
    g.insets = { top: 0, left: 0, bottom: 0 };

    g.resize = function (w, h, dpr) {
      var v = g.view;
      v.w = w; v.h = h; v.dpr = dpr || 1;
      v.scale = Math.min(h / BAND, w / (h > w ? 520 : 640));
      v.vw = w / v.scale; v.vh = h / v.scale;
      v.portrait = h > w;
    };

    g.reset = function (seed) {
      g.rng = mulberry32((seed === undefined ? (Math.random() * 1e9) : seed) | 0);
      // Effects get their own random numbers, so sparkles never change the level.
      g.fx = mulberry32(((seed === undefined ? 7 : seed) ^ 0x5bd1e995) | 0);
      g.t = 0;
      g.mode = 'play';
      g.lanterns = []; g.dust = []; g.clouds = []; g.particles = []; g.popups = []; g.rings = []; g.flash = 0; g.flashC = '255,240,190'; g.bg = { cur: 0, prev: 0, k: 1 };
      g.score = 0; g.combo = 0; g.bestCombo = 0; g.runDust = 0; g.reached = 0; g.dustCarry = 0;
      g.deathT = 0; g.deathReason = ''; g.hintStage = 0; g.hintT = 0; g.queuedLeap = false;
      g.tipText = ''; g.tipT = 0;
      g.lanterns.push(makeLantern(0, 220, 380, 56, 2.0, 'normal'));
      for (var i = 1; i < 8; i++) addLantern();
      var L0 = g.lanterns[0];
      g.moth = { state: 'orbit', L: L0, ang: Math.PI * 0.62, dir: 1, x: 0, y: 0, vx: 0, vy: 0, flyT: 0, from: null, px: 0, py: 0, face: 0 };
      placeOnOrbit();
      g.moth.px = g.moth.x; g.moth.py = g.moth.y;
      g.cam = { x: 0, y: 0, px: 0, shake: 0 };
      g.cam.x = targetCamX(); g.cam.px = g.cam.x;
      g.cam.y = camY();
      g.acc = 0;
    };

    function makeLantern(i, x, y, r, spd, kind) {
      return { i: i, x: x, y0: y, y: y, r: r, spd: spd, kind: kind, amp: 0, per: 3, phase: 0,
        burn: 0, burnMax: 2, lit: true, visited: i === 0, pulse: g.rng() * 6 };
    }

    function addLantern() {
      var prev = g.lanterns[g.lanterns.length - 1];
      var i = prev.i + 1;
      var rng = g.rng;
      var d = clamp((i - 3) / 45, 0, 1);
      var L;
      if (i <= 3) {
        // onboarding: straight, slow, close
        L = makeLantern(i, prev.x + 205, 380 + (i === 2 ? -30 : 0), 56, 1.9, 'normal');
      } else {
        var r = lerp(56, 43, d) + (rng() - 0.5) * 8;
        var gap = lerp(205, 300, d) + (rng() - 0.35) * 50;
        gap = Math.max(gap, prev.r + r + 80);
        var dy = (rng() * 2 - 1) * lerp(110, 190, d);
        var y = clamp(prev.y0 + dy, 140, 580);
        var spd = lerp(2.0, 3.3, d) * (0.9 + rng() * 0.2);
        var kind = 'normal';
        var roll = rng();
        if (i >= 12 && roll < lerp(0.15, 0.3, d)) kind = 'flicker';
        else if (i >= 7 && roll < lerp(0.35, 0.6, d)) kind = 'drift';
        L = makeLantern(i, prev.x + gap, y, r, spd, kind);
        if (kind === 'drift') {
          L.amp = lerp(45, 105, d) * (0.7 + rng() * 0.3);
          L.y0 = clamp(L.y0, 120 + L.amp, 600 - L.amp);
          L.per = lerp(4.2, 2.6, d) * (0.85 + rng() * 0.3);
          L.phase = rng() * Math.PI * 2;
        }
        if (kind === 'flicker') L.burnMax = Math.max(lerp(2.6, 1.6, d), (Math.PI * 2 / spd) * 1.15 + 0.35);
        if (kind === 'flicker') L.burnMax *= 1 + g.perks.burn / 100;
        L.y = lanternY(L, g.t);
        // Earlier clouds must still leave a clear way from prev to this lantern.
        keepFair(prev, L);
        // storm clouds from lantern 16, placed on the way between two lanterns
        if (i >= 16 && prev.kind !== 'drift' && kind !== 'drift' && rng() < lerp(0.3, 0.55, d)) addCloud(prev, L, d);
      }
      g.lanterns.push(L);
      addDust(prev, L);
    }

    function addDust(a, b) {
      var rng = g.rng;
      var dx = b.x - a.x, dy = b.y0 - a.y0, len = Math.hypot(dx, dy);
      var nx = -dy / len, ny = dx / len;
      var bend = (rng() - 0.5) * 70;
      var big = b.i % 7 === 0;
      var n = 3;
      for (var k = 0; k < n; k++) {
        var t = 0.32 + 0.18 * k;
        var off = Math.sin(t * Math.PI) * bend;
        g.dust.push({ x: a.x + dx * t + nx * off, y: a.y0 + dy * t + ny * off, v: 1, got: false, bob: rng() * 6, big: false });
      }
      if (big) {
        var side = rng() < 0.5 ? -1 : 1;
        g.dust.push({ x: a.x + dx * 0.5 + nx * side * 95, y: clamp(a.y0 + dy * 0.5 + ny * side * 95, 90, 630), v: 5, got: false, bob: rng() * 6, big: true });
      }
    }

    // ---------- storm clouds: always on the way, never a dead end ----------
    // A leap is a straight line from a point on the orbit. These helpers count,
    // over the whole orbit and both turning directions, which leaps reach the
    // next lantern, and which of those a cloud could touch while it sways.
    var SWAY_STEPS = [-1, -0.5, 0, 0.5, 1];
    function leapLines(a, b) {
      var out = [], R = b.r + CAPTURE_PAD - 3;
      for (var dir = -1; dir <= 1; dir += 2) {
        for (var k = 0; k < 360; k++) {
          var th = k / 360 * Math.PI * 2;
          var px = a.x + Math.cos(th) * a.r, py = a.y0 + Math.sin(th) * a.r;
          var tx = -Math.sin(th) * dir, ty = Math.cos(th) * dir;
          var wx = b.x - px, wy = b.y0 - py, sp = wx * tx + wy * ty;
          if (sp <= 0) continue;
          var d2 = wx * wx + wy * wy - sp * sp;
          if (d2 > R * R) continue;
          var len = sp - Math.sqrt(R * R - d2);
          if (len / FLY_SPEED > MAX_FLY) continue;
          out.push({ dir: dir, px: px, py: py, tx: tx, ty: ty, len: len, center: Math.sqrt(d2) < b.r * 0.3 });
        }
      }
      return out;
    }
    function segDist(ln, cx, cy) {
      var s = (cx - ln.px) * ln.tx + (cy - ln.py) * ln.ty;
      s = Math.max(0, Math.min(ln.len, s));
      return Math.hypot(ln.px + ln.tx * s - cx, ln.py + ln.ty * s - cy);
    }
    // 'clear' when no sway position touches the line, 'hit' when every one does
    function cloudOnLine(ln, c) {
      var hits = 0;
      for (var q = 0; q < SWAY_STEPS.length; q++) {
        var cy = c.y0 + SWAY_STEPS[q] * c.swayA, hit = false;
        for (var p = 0; p < c.puffs.length && !hit; p++) {
          var pf = c.puffs[p];
          if (segDist(ln, c.x + pf.ox, cy + pf.oy) < pf.r * 0.85 + MOTH_R * 0.6 + 12) hit = true;
        }
        if (hit) hits++;
      }
      return hits === 0 ? 'clear' : 'touch';
    }
    // For each turning direction: how many leaps work at all, and how many stay clear.
    function fairness(a, b, clouds) {
      var lines = leapLines(a, b), res = { '-1': { all: 0, clear: 0, center: 0 }, '1': { all: 0, clear: 0, center: 0 } };
      for (var i = 0; i < lines.length; i++) {
        var ln = lines[i], r = res[ln.dir]; r.all++;
        var ok = true;
        for (var j = 0; j < clouds.length && ok; j++) if (Math.abs(clouds[j].x - (a.x + b.x) / 2) < (b.x - a.x) / 2 + 160 && cloudOnLine(ln, clouds[j]) !== 'clear') ok = false;
        if (ok) { r.clear++; if (ln.center) r.center++; }
      }
      return res;
    }
    // At least half of the working leaps stay clear (a bit less for a late pinch).
    function isFair(f, need) {
      need = need || 0.5;
      for (var k in f) { var r = f[k]; if (r.all && r.clear < Math.max(4, r.all * need)) return false; }
      return true;
    }
    function keepFair(a, b) {
      if (a.kind === 'drift' || b.kind === 'drift') return;
      var tries = 0;
      while (g.clouds.length && !isFair(fairness(a, b, g.clouds), 0.36) && tries++ < 4) {
        // drop the nearest cloud that is not on screen yet
        var best = -1, bd = 1e9;
        for (var j = 0; j < g.clouds.length; j++) {
          var c = g.clouds[j]; if (c.x < g.cam.x + g.view.vw + 200) continue;
          var dd = Math.abs(c.x - (a.x + b.x) / 2); if (dd < bd) { bd = dd; best = j; }
        }
        if (best < 0) break;
        g.clouds.splice(best, 1);
      }
    }
    function makeCloud(x, y, size, rng) {
      var c = { x: x, y0: y, y: y, s: size, swayA: 8 + rng() * 12, swayP: 3 + rng() * 2, ph: rng() * 6, puffs: [] };
      for (var k = 0; k < 4; k++) c.puffs.push({ ox: (k - 1.5) * size * 0.62, oy: (k % 2 ? -0.28 : 0.08) * size, r: size * (0.62 + rng() * 0.22) });
      return c;
    }
    function clearOfOrbits(c) {
      for (var j = Math.max(0, g.lanterns.length - 4); j < g.lanterns.length + 1; j++) {
        var L = j < g.lanterns.length ? g.lanterns[j] : null; if (!L) continue;
        for (var p = 0; p < c.puffs.length; p++) {
          var pf = c.puffs[p];
          if (Math.hypot(L.x - c.x - pf.ox, L.y0 - c.y0 - pf.oy) < L.r + pf.r * 0.85 + c.swayA + MOTH_R + 14 + L.amp) return false;
        }
      }
      return true;
    }
    // Three ways to use a cloud: block one side of the way (gate), guard one
    // side of the landing, or (later) pinch the way from both sides so only a
    // leap near the middle, the Perfect line, gets through.
    function addCloud(a, b, d) {
      var rng = g.rng;
      var dx = b.x - a.x, dy = b.y0 - a.y0, len = Math.hypot(dx, dy);
      var nx = -dy / len, ny = dx / len;
      var base = fairness(a, b, g.clouds);
      for (var attempt = 0; attempt < 16; attempt++) {
        var roll = rng(), side = rng() < 0.5 ? -1 : 1, set = [];
        if (d > 0.55 && roll < lerp(0.08, 0.3, d)) {
          var tP = 0.45 + rng() * 0.12, gap = 70 + rng() * 40, sz = 24 + rng() * 6;
          for (var sd = -1; sd <= 1; sd += 2) set.push(makeCloud(a.x + dx * tP + nx * sd * gap, a.y0 + dy * tP + ny * sd * gap, sz, rng));
        } else if (roll < 0.7) {
          var tG = 0.38 + rng() * 0.24, off = 45 + rng() * 60;
          set.push(makeCloud(a.x + dx * tG + nx * side * off, a.y0 + dy * tG + ny * side * off, 30 + rng() * 12, rng));
        } else {
          var tA = 0.64 + rng() * 0.1, offA = 55 + rng() * 55;
          set.push(makeCloud(a.x + dx * tA + nx * side * offA, a.y0 + dy * tA + ny * side * offA, 28 + rng() * 10, rng));
        }
        var ok = true;
        for (var q = 0; q < set.length && ok; q++) { var cc = set[q]; if (cc.y0 < 60 || cc.y0 > 660 || !clearOfOrbits(cc)) ok = false; }
        if (!ok) continue;
        var f = fairness(a, b, g.clouds.concat(set));
        if (!isFair(f, set.length > 1 ? 0.36 : 0.5)) continue;
        // it has to matter: it must take away a real share of the leaps
        var blocked = 0, total = 0, midOk = true;
        for (var k in f) {
          blocked += base[k].clear - f[k].clear; total += base[k].clear;
          // the middle of the way (where a Perfect goes) stays open
          if (f[k].center < base[k].center * 0.8) midOk = false;
        }
        if (!midOk) continue;
        if (total === 0 || blocked < total * 0.2) continue;
        for (q = 0; q < set.length; q++) g.clouds.push(set[q]);
        return;
      }
    }

    function placeOnOrbit() {
      var m = g.moth, L = m.L;
      m.x = L.x + Math.cos(m.ang) * L.r;
      m.y = L.y + Math.sin(m.ang) * L.r;
      m.face = m.ang + (m.dir > 0 ? Math.PI / 2 : -Math.PI / 2);
    }

    function camY() { var v = g.view; return v.portrait ? (BAND - v.vh) * 0.8 : (BAND - v.vh) / 2; }

    function targetCamX() {
      var m = g.moth;
      var fx = m.state === 'orbit' ? m.L.x : m.x;
      return fx - g.view.vw * (g.view.portrait ? 0.26 : 0.3);
    }

    g.leap = function () { if (g.mode === 'play') g.queuedLeap = true; };

    function doLeap() {
      var m = g.moth;
      if (m.state !== 'orbit') return;
      var L = m.L;
      var tx = -Math.sin(m.ang) * m.dir, ty = Math.cos(m.ang) * m.dir;
      m.vx = tx * FLY_SPEED; m.vy = ty * FLY_SPEED;
      m.state = 'fly'; m.flyT = 0; m.from = L;
      if (g.hintStage === 0) g.hintStage = 0; // hint stays until first landing
      emit('leap');
    }

    function capture(L) {
      var m = g.moth;
      var vx = m.vx / FLY_SPEED, vy = m.vy / FLY_SPEED;
      var cx = L.x - m.x, cy = L.y - m.y;
      var perp = Math.abs(vx * cy - vy * cx);
      var perfect = perp < (L.r + CAPTURE_PAD) * 0.3 * (1 + g.perks.perfect / 100);
      var rx = m.x - L.x, ry = m.y - L.y;
      var cross = rx * m.vy - ry * m.vx;
      m.dir = cross >= 0 ? 1 : -1;
      m.ang = Math.atan2(ry, rx);
      m.state = 'orbit'; m.L = L; m.from = null;
      placeOnOrbit();
      var gained = 0, label = '';
      if (L.i > g.reached) {
        var skipped = L.i - g.reached - 1;
        gained = 1 + skipped * 2;
        if (perfect) { g.combo++; gained += g.combo; label = text('perfect') + (g.combo > 1 ? ' ×' + g.combo : ''); }
        else { g.combo = 0; }
        if (skipped > 0) label = (label ? label + '  ' : '') + text('skip');
        g.bestCombo = Math.max(g.bestCombo, g.combo);
        g.reached = L.i;
        g.score += gained;
        while (g.lanterns[g.lanterns.length - 1].i < g.reached + 7) addLantern();
        emit('land', { perfect: perfect, combo: g.combo, gained: gained, first: !L.visited });
      } else {
        g.combo = 0;
        emit('land', { perfect: false, combo: 0, gained: 0, first: false });
      }
      L.visited = true;
      // Landing feedback (drawing only; it never changes the simulation).
      var lv = perfect ? Math.min(g.combo, 10) : 0;
      var tint = comboTint(lv);
      if (gained > 0) {
        var main = perfect ? text('perfect') : text('good');
        var sub = perfect && g.combo > 1 ? text('combo') + ' ×' + g.combo : '';
        if (skipped > 0) sub = (sub ? sub + '  ' : '') + text('skip');
        g.popups.push({ x: L.x, y: L.y - L.r - 30, txt: '+' + gained, main: main, sub: sub, t: 0, perfect: perfect, lv: lv, c: tint });
      }
      L.flash = perfect ? 1 : 0.45;
      m.squash = perfect ? 1 : 0.5;
      if (perfect) {
        g.rings.push({ x: L.x, y: L.y, r0: L.r * 0.6, r1: L.r * (2.1 + lv * 0.08), t: 0, life: 0.5, c: tint, w: 5 });
        if (lv >= 3) g.rings.push({ x: L.x, y: L.y, r0: L.r * 0.4, r1: L.r * (2.8 + lv * 0.1), t: -0.08, life: 0.6, c: '255,255,255', w: 3 });
        g.rings.push({ x: L.x, y: L.y, rays: 8 + Math.min(lv, 6) * 2, r0: L.r * 0.5, r1: L.r * 1.7, t: 0, life: 0.32, c: tint, w: 3 });
        g.cam.shake = Math.max(g.cam.shake, Math.min(0.3, 0.14 + lv * 0.018));
        g.flash = Math.min(0.5, 0.18 + lv * 0.03); g.flashC = tint;
        burst(L.x, L.y, 22 + lv * 3, 'rgb(' + tint + ')', 230 + lv * 12);
        burst(m.x, m.y, 10, '#ffffff', 160);
      } else {
        burst(m.x, m.y, 10, '#ffd39a', 120);
      }
      if (g.hintStage === 0) { g.hintStage = 1; g.hintT = 0; }
      if (L.kind === 'flicker' && !g.hintFlags.flicker) { g.hintFlags.flicker = true; tip(text('tipFlicker')); emit('flag', 'flicker'); }
    }

    function tip(s) { g.tipText = s; g.tipT = 0; }
    // Combo colours: warm gold, then orange, pink, violet and cyan as the chain grows.
    function comboTint(lv) {
      var c = ['255,236,150', '255,236,150', '255,200,110', '255,160,120', '255,130,180', '205,140,255', '150,180,255', '120,225,255', '140,255,220', '200,255,160', '255,255,255'];
      return c[Math.max(0, Math.min(c.length - 1, lv))];
    }

    function die(reason) {
      if (g.mode !== 'play') return;
      g.mode = 'dead'; g.deathT = 0; g.deathReason = reason;
      g.cam.shake = 0.35;
      burst(g.moth.x, g.moth.y, 30, g.palette.a, 240);
      emit('death', reason);
    }

    function burst(x, y, n, color, spd) {
      for (var k = 0; k < n; k++) {
        var a = g.fx() * Math.PI * 2, s = spd * (0.3 + g.fx() * 0.7);
        g.particles.push({ x: x, y: y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.5 + g.fx() * 0.5, t: 0, c: color, sz: 1.5 + g.fx() * 2.5 });
      }
    }

    function update(dt) {
      g.t += dt;
      var m = g.moth;
      m.px = m.x; m.py = m.y; g.cam.px = g.cam.x;
      var i, L;
      for (i = 0; i < g.lanterns.length; i++) { L = g.lanterns[i]; L.y = lanternY(L, g.t); L.pulse += dt; }
      for (i = 0; i < g.clouds.length; i++) { var c = g.clouds[i]; c.y = c.y0 + Math.sin(g.t * Math.PI * 2 / c.swayP + c.ph) * c.swayA; }

      if (g.mode === 'play') {
        if (hooks.onStep) hooks.onStep(g);
        if (g.queuedLeap) { g.queuedLeap = false; doLeap(); }
        if (m.state === 'orbit') {
          L = m.L;
          m.ang += L.spd * m.dir * dt;
          placeOnOrbit();
          if (L.kind === 'flicker' && L.lit) {
            L.burn += dt;
            if (L.burn >= L.burnMax) { L.lit = false; die('out'); }
          }
        } else if (m.state === 'fly') {
          m.flyT += dt;
          m.x += m.vx * dt; m.y += m.vy * dt;
          m.face = Math.atan2(m.vy, m.vx);
          if (g.fx() < 0.6) g.particles.push({ x: m.x, y: m.y, vx: (g.fx() - 0.5) * 30, vy: (g.fx() - 0.5) * 30, life: 0.45, t: 0, c: g.palette.a, sz: 1.2 + g.fx() * 1.8 });
          // clouds
          for (i = 0; i < g.clouds.length; i++) {
            var cl = g.clouds[i];
            for (var p = 0; p < cl.puffs.length; p++) {
              var pf = cl.puffs[p];
              if (Math.hypot(m.x - (cl.x + pf.ox), m.y - (cl.y + pf.oy)) < (pf.r * 0.85 + MOTH_R * 0.6) * (1 - g.perks.cloud / 100)) { die('cloud'); break; }
            }
            if (g.mode !== 'play') break;
          }
          if (g.mode === 'play') {
            for (i = 0; i < g.lanterns.length; i++) {
              L = g.lanterns[i];
              if (!L.lit) continue;
              if (L === m.from && m.flyT < 0.18) continue;
              if (Math.abs(L.x - m.x) > 120) continue;
              if (Math.hypot(L.x - m.x, L.y - m.y) < L.r + CAPTURE_PAD) { capture(L); break; }
            }
          }
          if (m.state === 'fly' && g.mode === 'play') {
            var v = g.view, top = Math.min(-90, g.cam.y - 50), bot = Math.max(BAND + 90, g.cam.y + v.vh + 50);
            if (m.flyT > MAX_FLY || m.y < top || m.y > bot || m.x < g.cam.x - 120 || m.x > g.cam.x + v.vw + 160) die('lost');
          }
        }
        // glowdust
        for (i = 0; i < g.dust.length; i++) {
          var d = g.dust[i];
          if (d.got) continue;
          var reach = (d.big ? 30 : 24) + g.perks.magnet;
          if (Math.abs(d.x - m.x) < reach + 16 && Math.hypot(d.x - m.x, d.y - m.y) < reach) {
            var val = d.v * (1 + g.perks.dust / 100) * (d.big ? 1 + g.perks.star / 100 : 1) + g.dustCarry;
            var whole = Math.floor(val); g.dustCarry = val - whole;
            d.got = true; g.runDust += whole; emit('dust', whole);
            burst(d.x, d.y, d.big ? 14 : 6, '#fff6c8', 120);
          }
        }
        // first-time cloud tip
        if (!g.hintFlags.cloud) {
          for (i = 0; i < g.clouds.length; i++) {
            if (g.clouds[i].x < g.cam.x + g.view.vw * 0.85) { g.hintFlags.cloud = true; tip(text('tipCloud')); emit('flag', 'cloud'); break; }
          }
        }
      } else {
        g.deathT += dt;
        if (m.state === 'orbit' && !m.L.lit) { m.y += 220 * dt * Math.min(1, g.deathT * 3); }
      }

      // camera
      var tx = targetCamX();
      g.cam.x += (tx - g.cam.x) * Math.min(1, dt * 3.2);
      g.cam.y = camY();
      if (g.cam.shake > 0) g.cam.shake = Math.max(0, g.cam.shake - dt);

      for (i = g.particles.length - 1; i >= 0; i--) {
        var pt = g.particles[i]; pt.t += dt;
        if (pt.t >= pt.life) { g.particles.splice(i, 1); continue; }
        pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vx *= 1 - dt * 2.5; pt.vy *= 1 - dt * 2.5;
      }
      for (i = g.popups.length - 1; i >= 0; i--) { g.popups[i].t += dt; if (g.popups[i].t > 1.3) g.popups.splice(i, 1); }
      for (i = g.rings.length - 1; i >= 0; i--) { g.rings[i].t += dt; if (g.rings[i].t > g.rings[i].life) g.rings.splice(i, 1); }
      g.flash = Math.max(0, g.flash - dt * 2.2);
      if (m.squash) m.squash = Math.max(0, m.squash - dt * 4);
      for (i = 0; i < g.lanterns.length; i++) if (g.lanterns[i].flash) g.lanterns[i].flash = Math.max(0, g.lanterns[i].flash - dt * 2.4);
      g.hintT += dt; g.tipT += dt;
      // a new night scene every 25 lanterns, faded in over a couple of seconds
      var sceneI = Math.floor(g.reached / SCENE_EVERY) % THEMES.length;
      if (sceneI !== g.bg.cur) { g.bg.prev = g.bg.cur; g.bg.cur = sceneI; g.bg.k = 0; g.bg.bannerT = 0; g.bg.name = text('th_' + THEMES[sceneI].id); }
      if (g.bg.k < 1) g.bg.k = Math.min(1, g.bg.k + dt / 1.4);
      if (g.bg.bannerT !== undefined) g.bg.bannerT += dt;
      if (g.hintStage === 1 && g.hintT > 4) g.hintStage = 2;

      // cull far-behind objects
      var cut = g.cam.x - 600;
      while (g.lanterns.length > 3 && g.lanterns[0].x < cut && g.lanterns[0] !== m.L) g.lanterns.shift();
      while (g.dust.length && g.dust[0].x < cut) g.dust.shift();
      while (g.clouds.length && g.clouds[0].x < cut) g.clouds.shift();
    }

    g.frame = function (dt) {
      g.acc += Math.min(dt, 0.1);
      var n = 0;
      while (g.acc >= STEP && n < 60) { update(STEP); g.acc -= STEP; n++; }
    };
    g.step = function () { update(STEP); };

    // ---------------- rendering ----------------
    // Everything below is drawing only: it never touches g.rng, so visuals can
    // change without changing the game's results.
    var stars = null, farLanterns = null;
    function initStars() {
      var r = mulberry32(7); stars = []; farLanterns = [];
      for (var k = 0; k < 230; k++) {
        var yy = r(); yy = yy * yy;
        stars.push({ x: r() * 2400, y: yy, s: 0.5 + r() * r() * 2.4, tw: r() * 6, warm: r() < 0.25 });
      }
      for (var j = 0; j < 22; j++) farLanterns.push({ x: r() * 2600, y: r(), sp: 0.4 + r() * 0.8, sz: 0.55 + r() * 0.7, ph: r() * 6 });
    }

    var BGA = 1; // fade of the scene being drawn (for the switch between scenes)
    function drawSky(ctx, w, h, camX, t, s, moon, T) {
      var grd = ctx.createLinearGradient(0, 0, 0, h);
      grd.addColorStop(0, T.sky[0]); grd.addColorStop(0.42, T.sky[1]);
      grd.addColorStop(0.72, T.sky[2]); grd.addColorStop(1, T.sky[3]);
      ctx.fillStyle = grd; ctx.fillRect(0, 0, w, h);
      if (!stars) initStars();
      var big = Math.max(w, h);
      // milky way: a soft diagonal band
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      var span = w * 1.6, moff = ((camX * 0.02 * s) % span + span) % span;
      for (var k = 0; k < 16; k++) {
        var u = k / 15;
        var cx = ((u * span - moff) % span + span) % span - w * 0.3;
        var cy = h * (0.08 + 0.42 * u) + (hash(k * 5.3) - 0.5) * h * 0.1;
        var rr = (0.1 + hash(k + 2.7) * 0.09) * big;
        var col = k % 3 === 0 ? T.neb[0] : T.neb[1];
        var mg0 = ctx.createRadialGradient(cx, cy, 0, cx, cy, rr);
        mg0.addColorStop(0, 'rgba(' + col + ',0.075)'); mg0.addColorStop(1, 'rgba(' + col + ',0)');
        ctx.fillStyle = mg0; ctx.fillRect(cx - rr, cy - rr, rr * 2, rr * 2);
      }
      ctx.restore();
      // stars
      var off = camX * 0.08 * s, tile = 2400 * s;
      for (var i = 0; i < stars.length; i++) {
        var st = stars[i];
        var x = ((st.x * s - off) % tile + tile) % tile;
        if (x > w) continue;
        var y = st.y * h * 0.78;
        var a = 0.4 + 0.5 * Math.sin(t * 1.7 + st.tw);
        var sz = st.s * s;
        ctx.fillStyle = (st.warm ? 'rgba(255,225,190,' : 'rgba(235,240,255,') + a.toFixed(3) + ')';
        if (st.s > 1.9) {
          ctx.globalAlpha = a * 0.6 * BGA;
          ctx.fillRect(x - sz * 2.2, y - 0.4 * s, sz * 4.4, 0.8 * s);
          ctx.fillRect(x - 0.4 * s, y - sz * 2.2, 0.8 * s, sz * 4.4);
          ctx.globalAlpha = BGA;
        }
        ctx.beginPath(); ctx.arc(x, y, sz * 0.6, 0, Math.PI * 2); ctx.fill();
      }
      // a shooting star now and then
      var per = 9, n = Math.floor(t / per), ph = (t - n * per) / 0.9;
      if (ph < 1) {
        var sx = w * (0.15 + hash(n * 7.1) * 0.6), sy = h * (0.06 + hash(n * 3.3) * 0.22);
        var len = 140 * s, dx = Math.cos(0.45), dy = Math.sin(0.45);
        var hx = sx + dx * len * ph * 2.2, hy = sy + dy * len * ph * 2.2;
        var sg = ctx.createLinearGradient(hx, hy, hx - dx * len, hy - dy * len);
        var fa = Math.sin(ph * Math.PI);
        sg.addColorStop(0, 'rgba(255,250,235,' + (0.9 * fa).toFixed(3) + ')'); sg.addColorStop(1, 'rgba(255,250,235,0)');
        ctx.strokeStyle = sg; ctx.lineWidth = 1.6 * s; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(hx - dx * len, hy - dy * len); ctx.stroke();
        ctx.lineCap = 'butt';
      }
      // moon (far away, so it barely moves)
      var M = T.moon;
      var mx = w * (w > h ? 0.8 : 0.72), my = h * (w > h ? (M.low ? 0.3 : 0.2) : (M.low ? 0.22 : 0.16)), mr = 46 * s * M.r;
      if (moon) { mx = w * moon[0]; my = h * moon[1]; }
      if (moon !== null) drawMoon(ctx, mx, my, mr, M, t);
      if (T.fx === 'aurora') drawAurora(ctx, w, h, t, s);
      // far-off sky lanterns drifting up (decoration only)
      var ltile = 2600 * s, loff = camX * 0.05 * s;
      for (var q = 0; q < farLanterns.length; q++) {
        var fl = farLanterns[q];
        var lx = ((fl.x * s - loff) % ltile + ltile) % ltile;
        if (lx > w + 10) continue;
        var yy = ((fl.y - t * 0.006 * fl.sp) % 1 + 1) % 1;
        var ly = h * (0.12 + yy * 0.6) + Math.sin(t * 0.8 + fl.ph) * 3 * s;
        var z = fl.sz * s, fa2 = 0.35 + 0.25 * Math.sin(t * 2 + fl.ph);
        var lg = ctx.createRadialGradient(lx, ly, 0, lx, ly, 9 * z);
        lg.addColorStop(0, 'rgba(255,170,90,' + (0.5 * fa2).toFixed(3) + ')'); lg.addColorStop(1, 'rgba(255,170,90,0)');
        ctx.fillStyle = lg; ctx.fillRect(lx - 9 * z, ly - 9 * z, 18 * z, 18 * z);
        ctx.fillStyle = 'rgba(255,200,130,' + (0.55 + fa2).toFixed(3) + ')';
        ctx.beginPath(); ctx.moveTo(lx - 2.4 * z, ly - 3 * z); ctx.lineTo(lx + 2.4 * z, ly - 3 * z);
        ctx.lineTo(lx + 1.6 * z, ly + 3 * z); ctx.lineTo(lx - 1.6 * z, ly + 3 * z); ctx.fill();
      }
    }

    // A softly shaded moon: sphere light, dark seas, a few craters with lit
    // rims, the night side faintly lit by earthshine, and its phase.
    function drawMoon(ctx, mx, my, mr, M, t) {
      var C = MOON_TINTS[M.tint] || MOON_TINTS.warm;
      var halo = ctx.createRadialGradient(mx, my, mr * 0.8, mx, my, mr * 4.6);
      var hs = 0.18 + 0.14 * M.f;
      halo.addColorStop(0, 'rgba(' + C.halo + ',' + hs.toFixed(3) + ')'); halo.addColorStop(0.35, 'rgba(' + C.halo + ',' + (hs * 0.34).toFixed(3) + ')'); halo.addColorStop(1, 'rgba(' + C.halo + ',0)');
      ctx.fillStyle = halo; ctx.fillRect(mx - mr * 4.6, my - mr * 4.6, mr * 9.2, mr * 9.2);
      // night side
      var ga = ctx.globalAlpha; ctx.globalAlpha = ga * 0.82;
      ctx.fillStyle = C.dark; ctx.beginPath(); ctx.arc(mx, my, mr, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = ga;
      var es = ctx.createRadialGradient(mx, my, 0, mx, my, mr);
      es.addColorStop(0, 'rgba(' + C.halo + ',0.10)'); es.addColorStop(1, 'rgba(' + C.halo + ',0.03)');
      ctx.fillStyle = es; ctx.fill();
      // lit part
      ctx.save();
      ctx.beginPath();
      if (M.f >= 0.999) ctx.arc(mx, my, mr, 0, Math.PI * 2);
      else {
        var rx = mr * Math.abs(2 * M.f - 1);
        ctx.arc(mx, my, mr, -Math.PI / 2, Math.PI / 2, false);
        ctx.ellipse(mx, my, Math.max(0.01, rx), mr, 0, Math.PI / 2, -Math.PI / 2, M.f < 0.5);
      }
      ctx.closePath(); ctx.clip();
      var mb = ctx.createRadialGradient(mx - mr * 0.38, my - mr * 0.4, mr * 0.05, mx, my, mr * 1.02);
      mb.addColorStop(0, C.c[0]); mb.addColorStop(0.65, C.c[1]); mb.addColorStop(1, C.c[2]);
      ctx.fillStyle = mb; ctx.fillRect(mx - mr, my - mr, mr * 2, mr * 2);
      // seas
      var seas = [[-0.28, -0.22, 0.34, 0.16], [0.18, 0.12, 0.3, 0.13], [-0.05, 0.4, 0.22, 0.1], [0.38, -0.3, 0.2, 0.09]];
      for (var q = 0; q < seas.length; q++) {
        var sx = mx + seas[q][0] * mr, sy = my + seas[q][1] * mr, sr = seas[q][2] * mr;
        var sg = ctx.createRadialGradient(sx, sy, 0, sx, sy, sr);
        sg.addColorStop(0, 'rgba(' + C.maria + ',' + (seas[q][3] * 2.2).toFixed(3) + ')'); sg.addColorStop(0.7, 'rgba(' + C.maria + ',' + (seas[q][3]).toFixed(3) + ')'); sg.addColorStop(1, 'rgba(' + C.maria + ',0)');
        ctx.fillStyle = sg; ctx.fillRect(sx - sr, sy - sr, sr * 2, sr * 2);
      }
      // craters: dark bowl, lit lower-right rim
      var cr = [[-0.42, 0.15, 0.1], [0.3, 0.42, 0.08], [0.12, -0.46, 0.07], [0.52, 0.12, 0.06], [-0.18, -0.52, 0.05], [-0.55, -0.2, 0.05]];
      ctx.lineWidth = Math.max(0.6, mr * 0.012);
      for (var c = 0; c < cr.length; c++) {
        var ccx = mx + cr[c][0] * mr, ccy = my + cr[c][1] * mr, ccr = cr[c][2] * mr;
        ctx.fillStyle = 'rgba(' + C.maria + ',0.32)'; ctx.beginPath(); ctx.arc(ccx, ccy, ccr, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.beginPath(); ctx.arc(ccx, ccy, ccr, 0.1, Math.PI * 0.9); ctx.stroke();
      }
      // soft limb darkening on the terminator side
      var lg = ctx.createRadialGradient(mx - mr * 0.2, my - mr * 0.2, mr * 0.6, mx, my, mr);
      lg.addColorStop(0, 'rgba(0,0,0,0)'); lg.addColorStop(1, 'rgba(60,40,60,0.18)');
      ctx.fillStyle = lg; ctx.fillRect(mx - mr, my - mr, mr * 2, mr * 2);
      ctx.restore();
      // bright rim on the lit edge
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = Math.max(0.8, mr * 0.025);
      ctx.beginPath(); ctx.arc(mx, my, mr - ctx.lineWidth / 2, -Math.PI * 0.42, Math.PI * 0.42); ctx.stroke();
    }

    // Northern lights: slow ribbons that brighten towards their lower edge.
    function drawAurora(ctx, w, h, t, s) {
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      var cols = [['120,255,190', 0.22], ['170,140,255', 0.13], ['120,230,255', 0.1]];
      for (var r = 0; r < 3; r++) {
        var y0 = h * (0.1 + r * 0.07), amp = h * 0.05, hgt = h * (0.14 - r * 0.02);
        var gr = ctx.createLinearGradient(0, y0 - amp - hgt, 0, y0 + amp);
        gr.addColorStop(0, 'rgba(' + cols[r][0] + ',0)');
        gr.addColorStop(0.75, 'rgba(' + cols[r][0] + ',' + (cols[r][1] * BGA).toFixed(3) + ')');
        gr.addColorStop(1, 'rgba(' + cols[r][0] + ',0)');
        ctx.fillStyle = gr; ctx.beginPath();
        var step = Math.max(12, w / 40), x;
        for (x = 0; x <= w + step; x += step) {
          var yy = y0 + Math.sin(x / w * 5 + t * 0.25 + r * 1.7) * amp + Math.sin(x / w * 13 + t * 0.6 + r) * amp * 0.25;
          if (x === 0) ctx.moveTo(x, yy - hgt); else ctx.lineTo(x, yy - hgt * (0.7 + 0.3 * Math.sin(x / w * 9 + t * 0.4 + r)));
        }
        for (x = w + step; x >= 0; x -= step) ctx.lineTo(x, y0 + Math.sin(x / w * 5 + t * 0.25 + r * 1.7) * amp + Math.sin(x / w * 13 + t * 0.6 + r) * amp * 0.25);
        ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    }

    // Small screen-space life: fireflies or falling petals.
    function drawFx(ctx, w, h, t, s, kind) {
      var i, n;
      if (kind === 'fireflies') {
        n = 16;
        for (i = 0; i < n; i++) {
          var fx = ((hash(i * 3.1) * w + Math.sin(t * 0.3 + i) * 40 * s) % w + w) % w;
          var fy = h * (0.6 + hash(i * 7.7) * 0.35) + Math.sin(t * 0.7 + i * 2) * 14 * s;
          var on = Math.max(0, Math.sin(t * 1.6 + i * 1.3));
          if (on < 0.05) continue;
          var r = 7 * s;
          var gg = ctx.createRadialGradient(fx, fy, 0, fx, fy, r);
          gg.addColorStop(0, 'rgba(225,255,150,' + (0.8 * on * BGA).toFixed(3) + ')'); gg.addColorStop(1, 'rgba(200,255,120,0)');
          ctx.fillStyle = gg; ctx.fillRect(fx - r, fy - r, r * 2, r * 2);
        }
      } else if (kind === 'petals') {
        n = 22;
        for (i = 0; i < n; i++) {
          var sp = 0.6 + hash(i * 2.3) * 0.8;
          var px = ((hash(i * 5.9) * w - t * 26 * sp * s) % w + w) % w;
          var py = ((hash(i * 9.1) * h + t * 38 * sp * s) % h + h) % h;
          ctx.save(); ctx.translate(px + Math.sin(t * 1.2 + i) * 10 * s, py); ctx.rotate(t * (0.8 + sp) + i);
          ctx.fillStyle = 'rgba(255,196,222,' + (0.75 * BGA).toFixed(3) + ')';
          ctx.beginPath(); ctx.ellipse(0, 0, 3.4 * s, 2 * s, 0, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
        }
      }
    }

    function peakY(wx, base, amp) { return base - (Math.pow(1 - Math.abs(noise1(wx) * 2 - 1), 1.6) * 0.78 + noise1(wx * 3.1) * 0.22) * amp; }

    function hillY(wx, base, amp) { return base - (noise1(wx) * 0.7 + noise1(wx * 2.3) * 0.3) * amp; }

    function drawHills(ctx, w, h, camX, s, par, base, amp, freq, color, seedOff, kind, rim, t) {
      var off = camX * par, stepPx = 8;
      var yf = kind === 'peaks' ? peakY : hillY;
      if (kind === 'peaks') { amp *= 1.22; freq *= 1.5; }
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.moveTo(0, h);
      for (var x = 0; x <= w + stepPx; x += stepPx) ctx.lineTo(x, yf((x / s + off) * freq + seedOff, base, amp) * s);
      ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
      if (kind === 'peaks') {
        // snow on the tops
        ctx.save(); ctx.clip();
        var sn = ctx.createLinearGradient(0, (base - amp) * s, 0, (base - amp * 0.45) * s);
        sn.addColorStop(0, 'rgba(225,240,255,0.42)'); sn.addColorStop(1, 'rgba(235,246,255,0)');
        ctx.fillStyle = sn; ctx.fillRect(0, (base - amp) * s, w, amp * 0.55 * s);
        ctx.restore();
      }
      if (rim) {
        ctx.strokeStyle = rim; ctx.lineWidth = 1.5 * s;
        ctx.beginPath();
        for (var x2 = 0; x2 <= w + stepPx; x2 += stepPx) {
          var yy = yf((x2 / s + off) * freq + seedOff, base, amp) * s;
          if (x2 === 0) ctx.moveTo(x2, yy); else ctx.lineTo(x2, yy);
        }
        ctx.stroke();
      }
      var unit, startI, i, hx, gy;
      if (kind === 'trees') {
        unit = 26; startI = Math.floor(off / unit) - 1;
        ctx.fillStyle = color;
        for (i = startI; i < startI + w / s / unit + 3; i++) {
          if (hash(i * 1.37 + 5) < 0.38) continue;
          hx = (i * unit - off + hash(i) * 12) * s;
          gy = hillY((i * unit + hash(i) * 12) * freq + seedOff, base, amp) * s + 3 * s;
          var th = (22 + hash(i + 3) * 30) * s, tw = th * 0.42;
          ctx.beginPath();
          for (var lv = 0; lv < 3; lv++) {
            var ty = gy - th * (lv / 3) * 0.75;
            ctx.moveTo(hx - tw * (1 - lv * 0.22) / 2, ty);
            ctx.lineTo(hx, ty - th * 0.5);
            ctx.lineTo(hx + tw * (1 - lv * 0.22) / 2, ty);
          }
          ctx.fill();
        }
      }
      if (kind === 'blossom') {
        unit = 46; startI = Math.floor(off / unit) - 1;
        for (i = startI; i < startI + w / s / unit + 3; i++) {
          if (hash(i * 1.91 + 3) < 0.35) continue;
          hx = (i * unit - off + hash(i) * 16) * s;
          gy = hillY((i * unit + hash(i) * 16) * freq + seedOff, base, amp) * s + 2 * s;
          var tr = (14 + hash(i + 4) * 12) * s;
          ctx.fillStyle = color; ctx.fillRect(hx - 1.6 * s, gy - tr * 1.3, 3.2 * s, tr * 1.3);
          ctx.beginPath(); ctx.arc(hx, gy - tr * 1.5, tr, 0, Math.PI * 2); ctx.arc(hx - tr * 0.8, gy - tr * 1.15, tr * 0.7, 0, Math.PI * 2); ctx.arc(hx + tr * 0.8, gy - tr * 1.2, tr * 0.72, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = 'rgba(255,170,205,0.22)';
          ctx.beginPath(); ctx.arc(hx - tr * 0.2, gy - tr * 1.8, tr * 0.55, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = 'rgba(255,205,228,0.55)';
          for (var pd = 0; pd < 5; pd++) { ctx.beginPath(); ctx.arc(hx + (hash(i * 3 + pd) - 0.5) * tr * 1.8, gy - tr * (1.1 + hash(i * 5 + pd) * 0.9), 1.3 * s, 0, Math.PI * 2); ctx.fill(); }
        }
      }
      if (kind === 'reeds') {
        unit = 7; startI = Math.floor(off / unit) - 1;
        ctx.strokeStyle = color; ctx.lineWidth = 1.6 * s; ctx.lineCap = 'round';
        ctx.beginPath();
        var tips = [];
        for (i = startI; i < startI + w / s / unit + 3; i++) {
          hx = (i * unit - off + hash(i) * 5) * s;
          gy = hillY((i * unit) * freq + seedOff, base, amp) * s + 4 * s;
          var rh = (26 + hash(i + 2) * 34) * s, sw = Math.sin((t || 0) * 1.4 + i * 0.35) * 5 * s;
          ctx.moveTo(hx, gy); ctx.quadraticCurveTo(hx + sw * 0.3, gy - rh * 0.6, hx + sw, gy - rh);
          if (hash(i * 4.4) > 0.72) tips.push([hx + sw, gy - rh]);
        }
        ctx.stroke(); ctx.lineCap = 'butt';
        ctx.fillStyle = 'rgba(255,225,190,0.32)';
        for (i = 0; i < tips.length; i++) { ctx.beginPath(); ctx.ellipse(tips[i][0], tips[i][1] - 4 * s, 2.6 * s, 7 * s, 0.15, 0, Math.PI * 2); ctx.fill(); }
      }
      if (kind === 'town') {
        unit = 90; startI = Math.floor(off / unit) - 1;
        for (i = startI; i < startI + w / s / unit + 3; i++) {
          if (hash(i * 3.7 + 11) < 0.45) continue;
          hx = (i * unit - off) * s;
          gy = hillY((i * unit) * freq + seedOff, base, amp) * s;
          var bw = (34 + hash(i) * 22) * s, bh = (30 + hash(i + 5) * 40) * s, roof = (12 + hash(i + 8) * 10) * s;
          ctx.fillStyle = color;
          ctx.fillRect(hx, gy - bh, bw, bh + 6 * s);
          ctx.beginPath(); ctx.moveTo(hx - 5 * s, gy - bh + 1); ctx.lineTo(hx + bw / 2, gy - bh - roof); ctx.lineTo(hx + bw + 5 * s, gy - bh + 1); ctx.fill();
          if (hash(i + 21) > 0.5) ctx.fillRect(hx + bw * 0.68, gy - bh - roof * 0.9, 5 * s, roof * 0.7);
          if (rim) {
            ctx.strokeStyle = rim; ctx.lineWidth = 1.2 * s;
            ctx.beginPath(); ctx.moveTo(hx - 5 * s, gy - bh + 1); ctx.lineTo(hx + bw / 2, gy - bh - roof); ctx.stroke();
          }
          var wins = [[0.28, 0.6], [0.62, 0.6], [0.45, 0.3]];
          for (var wi = 0; wi < wins.length; wi++) {
            if (hash(i * 2.1 + wi * 9.3) < 0.42) continue;
            var wx = hx + bw * wins[wi][0], wy = gy - bh * wins[wi][1];
            var on = 0.75 + 0.25 * Math.sin(hash(i + wi) * 40);
            var wg = ctx.createRadialGradient(wx + 3 * s, wy + 3.5 * s, 0, wx + 3 * s, wy + 3.5 * s, 14 * s);
            wg.addColorStop(0, 'rgba(255,190,100,' + (0.35 * on).toFixed(3) + ')'); wg.addColorStop(1, 'rgba(255,190,100,0)');
            ctx.fillStyle = wg; ctx.fillRect(wx - 11 * s, wy - 10.5 * s, 28 * s, 28 * s);
            ctx.fillStyle = 'rgba(255,205,125,' + (0.92 * on).toFixed(3) + ')';
            ctx.fillRect(wx, wy, 6 * s, 7 * s);
            ctx.fillStyle = color; ctx.fillRect(wx + 2.6 * s, wy, 0.9 * s, 7 * s);
          }
        }
      }
    }

    function drawScene(ctx, w, h, camX, s, t, yOff, moon, T) {
      drawSky(ctx, w, h, camX, t, s, moon, T);
      ctx.save(); ctx.translate(0, yOff);
      var hh = h - yOff;
      // haze behind the hills
      var hz = ctx.createLinearGradient(0, 470 * s, 0, 640 * s);
      hz.addColorStop(0, 'rgba(' + T.haze + ',0)'); hz.addColorStop(1, 'rgba(' + T.haze + ',0.18)');
      ctx.fillStyle = hz; ctx.fillRect(0, 470 * s, w, 170 * s);
      drawHills(ctx, w, hh, camX, s, 0.12, 560, 170, 0.004, T.hills[0], 3.1, T.kinds[0], T.kinds[0] === 'peaks' ? 'rgba(' + T.rim + ',0.16)' : null, t);
      drawHills(ctx, w, hh, camX, s, 0.28, 640, 120, 0.006, T.hills[1], 17.7, T.kinds[1], 'rgba(' + T.rim + ',0.12)', t);
      var mist = ctx.createLinearGradient(0, 600 * s, 0, 700 * s);
      mist.addColorStop(0, 'rgba(' + T.mist + ',0)'); mist.addColorStop(1, 'rgba(' + T.mist + ',0.16)');
      ctx.fillStyle = mist; ctx.fillRect(0, 600 * s, w, 100 * s);
      if (T.kinds[2] === 'lake') drawLake(ctx, w, hh, camX, s, t, T, moon);
      else drawHills(ctx, w, hh, camX, s, 0.5, 700, 70, 0.009, T.hills[2], 41.3, T.kinds[2], 'rgba(' + T.rim + ',0.14)', t);
      ctx.restore();
      var fog = ctx.createLinearGradient(0, h * 0.74, 0, h);
      fog.addColorStop(0, 'rgba(' + T.mist + ',0)'); fog.addColorStop(1, 'rgba(' + T.mist + ',0.2)');
      ctx.fillStyle = fog; ctx.fillRect(0, h * 0.74, w, h * 0.26);
      if (T.fx && T.fx !== 'aurora') drawFx(ctx, w, h, t, s, T.fx);
    }

    // Still water with the moon's path shimmering on it.
    function drawLake(ctx, w, h, camX, s, t, T, moon) {
      var top = 668 * s;
      var wg = ctx.createLinearGradient(0, top, 0, h);
      wg.addColorStop(0, T.hills[1]); wg.addColorStop(1, T.hills[2]);
      ctx.fillStyle = wg; ctx.fillRect(0, top, w, h - top);
      ctx.strokeStyle = 'rgba(' + T.rim + ',0.35)'; ctx.lineWidth = 1.2 * s;
      ctx.beginPath(); ctx.moveTo(0, top); ctx.lineTo(w, top); ctx.stroke();
      var mxr = moon ? w * moon[0] : w * (w > h ? 0.8 : 0.72);
      for (var k = 0; k < 14; k++) {
        var yy = top + (6 + k * 7) * s, ww = (60 - k * 2.5 + Math.sin(t * 2 + k) * 8) * s;
        ctx.fillStyle = 'rgba(255,245,220,' + (0.28 - k * 0.016).toFixed(3) + ')';
        ctx.fillRect(mxr - ww / 2 + Math.sin(t * 1.3 + k * 1.7) * 6 * s, yy, ww, 1.6 * s);
      }
      var off = camX * 0.5;
      ctx.fillStyle = 'rgba(' + T.rim + ',0.12)';
      for (var i = 0; i < 26; i++) {
        var lx = ((hash(i * 4.3) * w * 1.3 - off * s) % w + w) % w, ly = top + (8 + hash(i * 2.9) * 70) * s;
        ctx.fillRect(lx, ly, (14 + hash(i) * 30) * s, 1 * s);
      }
    }

    function drawBackground(ctx, w, h, camX, s, t, yOff, moon) {
      var bg = g.bg || { cur: 0, prev: 0, k: 1 };
      if (bg.k < 1) {
        BGA = 1; drawScene(ctx, w, h, camX, s, t, yOff, moon, THEMES[bg.prev]);
        BGA = bg.k; ctx.globalAlpha = bg.k; drawScene(ctx, w, h, camX, s, t, yOff, moon, THEMES[bg.cur]);
        ctx.globalAlpha = 1; BGA = 1;
      } else drawScene(ctx, w, h, camX, s, t, yOff, moon, THEMES[bg.cur]);
    }

    function lanternPath(ctx, tw, bw, hh) {
      ctx.beginPath();
      ctx.moveTo(-tw / 2 + 4, -hh / 2);
      ctx.quadraticCurveTo(0, -hh / 2 - 5, tw / 2 - 4, -hh / 2);
      ctx.quadraticCurveTo(tw / 2 + 1, -hh / 2 + 1, tw / 2, -hh / 2 + 6);
      ctx.bezierCurveTo(tw / 2 + 1, -hh / 6, bw / 2 + 3, hh / 4, bw / 2, hh / 2);
      ctx.lineTo(-bw / 2, hh / 2);
      ctx.bezierCurveTo(-bw / 2 - 3, hh / 4, -tw / 2 - 1, -hh / 6, -tw / 2, -hh / 2 + 6);
      ctx.quadraticCurveTo(-tw / 2 - 1, -hh / 2 + 1, -tw / 2 + 4, -hh / 2);
      ctx.closePath();
    }

    function drawLantern(ctx, L, t, active, burnFrac) {
      var x = L.x, y = L.y, lit = L.lit;
      var flick = L.kind === 'flicker';
      var seed = (L.i || 0) * 1.7;
      var flame = lit ? (0.85 + 0.15 * Math.sin(L.pulse * 9) * Math.sin(L.pulse * 5.3)) : 0;
      if (flick && lit && burnFrac > 0.6) flame *= 0.6 + 0.4 * Math.abs(Math.sin(L.pulse * 22));
      var warm = flick ? '160,220,255' : '255,175,85';
      // orbit ring
      ctx.save();
      ctx.strokeStyle = lit ? (active ? 'rgba(255,232,190,0.5)' : 'rgba(255,220,170,0.17)') : 'rgba(150,140,170,0.12)';
      ctx.lineWidth = active ? 2.2 : 1.5; ctx.lineCap = 'round';
      ctx.setLineDash([2, 9]); ctx.lineDashOffset = -t * 12;
      ctx.beginPath(); ctx.arc(x, y, L.r, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
      // glow (wide bloom + warm core)
      var fl = L.flash || 0;
      if (lit) {
        var gr = L.r * (1.9 + fl * 0.9);
        flame = Math.min(1.8, flame + fl * 0.9);
        var gg = ctx.createRadialGradient(x, y + 6, 2, x, y, gr);
        gg.addColorStop(0, 'rgba(' + warm + ',' + (0.34 * flame).toFixed(3) + ')');
        gg.addColorStop(0.45, 'rgba(' + warm + ',' + (0.12 * flame).toFixed(3) + ')');
        gg.addColorStop(1, 'rgba(' + warm + ',0)');
        ctx.fillStyle = gg; ctx.beginPath(); ctx.arc(x, y, gr, 0, Math.PI * 2); ctx.fill();
      }
      var tw = 38, bw = 25, hh = 48;
      ctx.save(); ctx.translate(x, y); ctx.rotate(Math.sin(t * 1.3 + seed) * 0.05);
      if (fl > 0) { var bo = Math.sin(fl * Math.PI) * 0.14 * fl; ctx.scale(1 + bo, 1 - bo * 0.6); }
      lanternPath(ctx, tw, bw, hh);
      var body;
      if (!lit) {
        body = ctx.createLinearGradient(0, -hh / 2, 0, hh / 2);
        body.addColorStop(0, '#3d3654'); body.addColorStop(1, '#262139');
      } else {
        body = ctx.createRadialGradient(0, hh / 2 - 8, 1, 0, hh / 2 - 12, hh * 1.05);
        if (flick) { body.addColorStop(0, '#ffffff'); body.addColorStop(0.3, '#d8f3ff'); body.addColorStop(0.75, '#82c6ea'); body.addColorStop(1, '#4f8fc4'); }
        else { body.addColorStop(0, '#fff7d6'); body.addColorStop(0.3, '#ffcf78'); body.addColorStop(0.75, '#f3853f'); body.addColorStop(1, '#c9502c'); }
      }
      ctx.fillStyle = body; ctx.fill();
      // paper ribs
      ctx.save(); ctx.clip();
      ctx.strokeStyle = lit ? (flick ? 'rgba(40,90,140,0.28)' : 'rgba(140,55,25,0.3)') : 'rgba(0,0,0,0.28)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (var k = -2; k <= 2; k++) {
        var tx = k * tw * 0.2, bx = k * bw * 0.2;
        ctx.moveTo(tx, -hh / 2 - 4); ctx.quadraticCurveTo(tx * 1.12, 0, bx, hh / 2);
      }
      ctx.stroke();
      // top band + side shading
      ctx.fillStyle = lit ? 'rgba(110,40,20,0.28)' : 'rgba(0,0,0,0.25)';
      ctx.fillRect(-tw, -hh / 2 - 6, tw * 2, 8);
      var sh = ctx.createLinearGradient(-tw / 2, 0, tw / 2, 0);
      sh.addColorStop(0, 'rgba(60,20,40,0.28)'); sh.addColorStop(0.3, 'rgba(60,20,40,0)'); sh.addColorStop(0.7, 'rgba(60,20,40,0)'); sh.addColorStop(1, 'rgba(60,20,40,0.32)');
      ctx.fillStyle = sh; ctx.fillRect(-tw, -hh, tw * 2, hh * 2);
      ctx.restore();
      // rim at the bottom
      ctx.fillStyle = lit ? '#6e3118' : '#1c1829';
      ctx.beginPath(); ctx.ellipse(0, hh / 2, bw / 2 + 1.5, 2.6, 0, 0, Math.PI * 2); ctx.fill();
      // flame
      if (lit) {
        var fh = 11 * flame, fy = hh / 2 - 5;
        var fg = ctx.createRadialGradient(0, fy - fh * 0.3, 0, 0, fy - fh * 0.3, fh);
        if (flick) { fg.addColorStop(0, '#ffffff'); fg.addColorStop(0.5, '#cff4ff'); fg.addColorStop(1, 'rgba(120,200,255,0)'); }
        else { fg.addColorStop(0, '#ffffff'); fg.addColorStop(0.45, '#ffe58a'); fg.addColorStop(1, 'rgba(255,140,60,0)'); }
        ctx.fillStyle = fg;
        ctx.beginPath();
        ctx.moveTo(0, fy - fh * 1.15);
        ctx.quadraticCurveTo(4.5, fy - fh * 0.2, 0, fy + 2);
        ctx.quadraticCurveTo(-4.5, fy - fh * 0.2, 0, fy - fh * 1.15);
        ctx.fill();
      }
      ctx.restore();
      // rising embers
      if (lit) {
        for (var e = 0; e < 3; e++) {
          var ph = ((t * 0.55 + e / 3 + hash(seed + 1)) % 1);
          var ex = x + Math.sin(ph * 7 + e * 2 + seed) * 7;
          var ey = y - hh / 2 - ph * 34;
          ctx.fillStyle = 'rgba(' + (flick ? '210,240,255' : '255,210,140') + ',' + ((1 - ph) * 0.75).toFixed(3) + ')';
          ctx.beginPath(); ctx.arc(ex, ey, 1.4 * (1 - ph * 0.5), 0, Math.PI * 2); ctx.fill();
        }
      }
      // burn-out timer ring for blue lanterns
      if (flick && lit) {
        ctx.save(); ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(x, y, L.r + 7, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = burnFrac > 0.66 ? 'rgba(255,125,125,0.95)' : 'rgba(190,235,255,0.9)';
        ctx.beginPath();
        ctx.arc(x, y, L.r + 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.001, 1 - burnFrac));
        ctx.stroke(); ctx.restore();
      }
    }

    // A plush-toy moth: very round felt body, stubby round wings with stitched edges.
    function mothWing(ctx, pal) {
      ctx.fillStyle = pal.b; ctx.beginPath(); ctx.arc(-8, -8, 6, 0, Math.PI * 2); ctx.fill();
      var wg = ctx.createRadialGradient(-3, -14, 1, -1, -11, 8.5);
      wg.addColorStop(0, '#ffffff'); wg.addColorStop(0.25, pal.a); wg.addColorStop(1, pal.a);
      ctx.fillStyle = wg; ctx.beginPath(); ctx.arc(-1, -11, 8, 0, Math.PI * 2); ctx.fill();
      ctx.setLineDash([1.6, 1.6]); ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 0.9;
      ctx.beginPath(); ctx.arc(-1, -11, 6.2, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    }

    function drawMoth(ctx, x, y, face, t, pal, scale) {
      scale = scale || 1;
      ctx.save(); ctx.translate(x, y); ctx.rotate(face); ctx.scale(scale, scale);
      var gg = ctx.createRadialGradient(0, 0, 1, 0, 0, 30);
      gg.addColorStop(0, pal.glow); gg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gg; ctx.beginPath(); ctx.arc(0, 0, 30, 0, Math.PI * 2); ctx.fill();
      var flap = 0.45 + 0.55 * Math.abs(Math.sin(t * 22));
      for (var side = -1; side <= 1; side += 2) {
        ctx.save(); ctx.scale(1, side * flap); mothWing(ctx, pal); ctx.restore();
      }
      var bg = ctx.createRadialGradient(-1, -3, 1, 0, 0, 11);
      bg.addColorStop(0, '#fffdf7'); bg.addColorStop(1, '#efdcc4');
      ctx.fillStyle = bg; ctx.beginPath(); ctx.ellipse(0, 0, 10, 8, 0, 0, Math.PI * 2); ctx.fill();
      // antennae with round felt tips
      ctx.strokeStyle = '#cdb597'; ctx.lineWidth = 1.4; ctx.lineCap = 'round';
      ctx.beginPath();
      for (var sd = -1; sd <= 1; sd += 2) { ctx.moveTo(8, sd * 4); ctx.quadraticCurveTo(12, sd * 5, 12, sd * 9); }
      ctx.stroke(); ctx.lineCap = 'butt';
      ctx.fillStyle = pal.a; ctx.beginPath(); ctx.arc(12, -9.5, 2, 0, Math.PI * 2); ctx.arc(12, 9.5, 2, 0, Math.PI * 2); ctx.fill();
      // eyes with a sparkle
      ctx.fillStyle = '#2a1c22';
      ctx.beginPath(); ctx.arc(5.5, -3, 1.7, 0, Math.PI * 2); ctx.arc(5.5, 3, 1.7, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(6.1, -3.6, 0.6, 0, Math.PI * 2); ctx.arc(6.1, 2.4, 0.6, 0, Math.PI * 2); ctx.fill();
      // cheeks
      ctx.fillStyle = 'rgba(255,140,150,0.45)';
      ctx.beginPath(); ctx.ellipse(3.6, -5.6, 1.5, 1, 0, 0, Math.PI * 2); ctx.ellipse(3.6, 5.6, 1.5, 1, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    function drawSparkle(ctx, x, y, r, a) {
      ctx.save(); ctx.translate(x, y);
      var gg = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 2.6);
      gg.addColorStop(0, 'rgba(255,240,190,' + (0.6 * a).toFixed(3) + ')'); gg.addColorStop(1, 'rgba(255,240,190,0)');
      ctx.fillStyle = gg; ctx.beginPath(); ctx.arc(0, 0, r * 2.6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,250,225,' + a.toFixed(3) + ')';
      ctx.beginPath();
      ctx.moveTo(0, -r); ctx.quadraticCurveTo(0, 0, r, 0); ctx.quadraticCurveTo(0, 0, 0, r);
      ctx.quadraticCurveTo(0, 0, -r, 0); ctx.quadraticCurveTo(0, 0, 0, -r); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,' + a.toFixed(3) + ')';
      ctx.beginPath(); ctx.arc(0, 0, r * 0.22, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    // Grumpy thundercloud: dark, rains, flashes lightning, frowns. Hitbox is the puffs, unchanged.
    function cloudShape(ctx, c, dx, dy, grow) {
      ctx.beginPath();
      for (var p = 0; p < c.puffs.length; p++) {
        var pf = c.puffs[p];
        ctx.moveTo(c.x + pf.ox + dx + pf.r + grow, c.y + pf.oy + dy);
        ctx.arc(c.x + pf.ox + dx, c.y + pf.oy + dy, pf.r + grow, 0, Math.PI * 2);
      }
    }

    function drawCloud(ctx, c, t) {
      var S = c.s, cx = c.x, cy = c.y;
      // lightning timing: a double flash every few seconds, different per cloud
      var per = 2.6 + hash(c.ph * 7.1) * 1.4;
      var lt = (t + c.ph * 3) % per;
      var flash = lt < 0.09 ? 1 : (lt > 0.16 && lt < 0.23 ? 0.7 : 0);
      var warn = 0.55 + 0.45 * Math.sin(t * 3 + c.ph);
      ctx.save();
      // danger aura
      var ag = ctx.createRadialGradient(cx, cy, S * 0.4, cx, cy, S * 2.1);
      ag.addColorStop(0, 'rgba(150,110,255,' + (0.16 + 0.08 * warn + 0.25 * flash) + ')');
      ag.addColorStop(1, 'rgba(150,110,255,0)');
      ctx.fillStyle = ag; ctx.beginPath(); ctx.arc(cx, cy, S * 2.1, 0, Math.PI * 2); ctx.fill();
      // rain: slanted streaks fading downward
      ctx.lineCap = 'round';
      for (var k = 0; k < 16; k++) {
        var rx = cx - S * 1.05 + k * S * 0.14 + hash(k * 1.7 + c.ph) * 6;
        var ph = (t * 1.9 + hash(k * 3.3 + c.ph)) % 1;
        var ry = cy + S * 0.4 + ph * S * 1.5;
        ctx.strokeStyle = 'rgba(170,195,255,' + (0.55 * (1 - ph)) + ')';
        ctx.lineWidth = 1.8;
        ctx.beginPath(); ctx.moveTo(rx, ry); ctx.lineTo(rx - 4, ry + 11); ctx.stroke();
      }
      // lightning bolt
      if (flash > 0) {
        var seed = Math.floor((t + c.ph * 3) / per);
        var bx = cx + (hash(seed * 2.3 + c.ph) - 0.5) * S * 1.1, by = cy + S * 0.45;
        ctx.strokeStyle = 'rgba(255,245,190,' + flash + ')'; ctx.lineWidth = 3.6; ctx.lineJoin = 'round';
        ctx.shadowColor = 'rgba(255,240,160,0.95)'; ctx.shadowBlur = 14;
        ctx.beginPath(); ctx.moveTo(bx, by);
        for (var z = 1; z <= 4; z++) { bx += (z % 2 ? 1 : -1) * (7 + hash(seed + z) * 9); by += S * 0.4; ctx.lineTo(bx, by); }
        ctx.stroke(); ctx.shadowBlur = 0;
      }
      // soft shadow under the body
      ctx.fillStyle = 'rgba(10,8,28,0.35)'; cloudShape(ctx, c, 0, 6, 1); ctx.fill();
      // moonlit rim
      ctx.fillStyle = 'rgba(215,210,255,0.7)'; cloudShape(ctx, c, 0, -2.5, 2); ctx.fill();
      // body as one shape, dark gradient
      var bg = ctx.createLinearGradient(0, cy - S, 0, cy + S * 0.8);
      bg.addColorStop(0, '#7a74aa'); bg.addColorStop(0.5, '#4a4478'); bg.addColorStop(1, '#2a2546');
      ctx.fillStyle = bg; cloudShape(ctx, c, 0, 0, 0); ctx.fill();
      // inner billows
      ctx.save(); cloudShape(ctx, c, 0, 0, 0); ctx.clip();
      for (var q = 0; q < c.puffs.length; q++) {
        var pf = c.puffs[q];
        ctx.fillStyle = 'rgba(140,132,200,0.22)';
        ctx.beginPath(); ctx.arc(cx + pf.ox - pf.r * 0.25, cy + pf.oy - pf.r * 0.35, pf.r * 0.55, 0, Math.PI * 2); ctx.fill();
      }
      var sh = ctx.createLinearGradient(0, cy, 0, cy + S * 0.75);
      sh.addColorStop(0, 'rgba(15,12,35,0)'); sh.addColorStop(1, 'rgba(15,12,35,0.45)');
      ctx.fillStyle = sh; ctx.fillRect(cx - S * 2, cy, S * 4, S);
      if (flash > 0) {
        var fg = ctx.createRadialGradient(cx, cy, 2, cx, cy, S * 1.3);
        fg.addColorStop(0, 'rgba(255,250,215,' + (0.75 * flash) + ')'); fg.addColorStop(1, 'rgba(200,190,255,' + (0.2 * flash) + ')');
        ctx.fillStyle = fg; ctx.fillRect(cx - S * 2, cy - S * 2, S * 4, S * 4);
      }
      ctx.restore();
      // grumpy face
      var fx = cx + S * 0.05, fy = cy + S * 0.02, e = S * 0.2;
      ctx.strokeStyle = '#17142c'; ctx.lineWidth = Math.max(2.2, S * 0.07); ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(fx - e * 1.7, fy - e * 0.95); ctx.lineTo(fx - e * 0.55, fy - e * 0.45);
      ctx.moveTo(fx + e * 1.7, fy - e * 0.95); ctx.lineTo(fx + e * 0.55, fy - e * 0.45);
      ctx.stroke();
      ctx.fillStyle = '#17142c';
      ctx.beginPath(); ctx.arc(fx - e, fy, e * 0.36, 0, Math.PI * 2); ctx.arc(fx + e, fy, e * 0.36, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(fx, fy + e * 1.25, e * 0.5, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
      ctx.restore();
    }

    g.render = function (ctx, alpha) {
      var v = g.view, s = v.scale, dpr = v.dpr;
      var W = v.w * dpr, H = v.h * dpr;
      alpha = alpha === undefined ? g.acc / STEP : alpha;
      var camX = lerp(g.cam.px, g.cam.x, alpha);
      var shx = 0, shy = 0;
      if (g.cam.shake > 0) { shx = (Math.sin(g.t * 90) * 7) * g.cam.shake; shy = (Math.cos(g.t * 77) * 7) * g.cam.shake; }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      drawBackground(ctx, W, H, camX, s * dpr, g.t, -g.cam.y * s * dpr);
      ctx.setTransform(s * dpr, 0, 0, s * dpr, (-camX + shx) * s * dpr, (-g.cam.y + shy) * s * dpr);
      var left = camX - 120, right = camX + v.vw + 120;
      var i;
      for (i = 0; i < g.clouds.length; i++) { var c = g.clouds[i]; if (c.x > left - 100 && c.x < right + 100) drawCloud(ctx, c, g.t); }
      for (i = 0; i < g.dust.length; i++) {
        var d = g.dust[i]; if (d.got || d.x < left || d.x > right) continue;
        drawSparkle(ctx, d.x, d.y + Math.sin(g.t * 3 + d.bob) * 4, d.big ? 9 : 5.5, 0.75 + 0.25 * Math.sin(g.t * 5 + d.bob));
      }
      var m = g.moth;
      for (i = 0; i < g.lanterns.length; i++) {
        var L = g.lanterns[i]; if (L.x < left - 60 || L.x > right + 60) continue;
        drawLantern(ctx, L, g.t, m.state === 'orbit' && m.L === L, L.kind === 'flicker' ? L.burn / L.burnMax : 0);
      }
      for (i = 0; i < g.particles.length; i++) {
        var pt = g.particles[i]; var a = 1 - pt.t / pt.life;
        ctx.globalAlpha = a; ctx.fillStyle = pt.c;
        ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.sz, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      for (i = 0; i < g.rings.length; i++) {
        var rg = g.rings[i]; if (rg.t < 0) continue;
        var rk = rg.t / rg.life, ease = 1 - Math.pow(1 - rk, 3);
        var rr = rg.r0 + (rg.r1 - rg.r0) * ease;
        ctx.strokeStyle = 'rgba(' + rg.c + ',' + (1 - rk).toFixed(3) + ')';
        ctx.lineWidth = rg.w * (1 - rk * 0.7); ctx.lineCap = 'round';
        ctx.beginPath();
        if (rg.rays) {
          for (var ri = 0; ri < rg.rays; ri++) {
            var ra = ri / rg.rays * Math.PI * 2 + 0.2;
            ctx.moveTo(rg.x + Math.cos(ra) * rr * 0.72, rg.y + Math.sin(ra) * rr * 0.72);
            ctx.lineTo(rg.x + Math.cos(ra) * rr, rg.y + Math.sin(ra) * rr);
          }
        } else ctx.arc(rg.x, rg.y, rr, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (!(g.mode === 'dead' && m.state === 'fly')) {
        var mx = lerp(m.px, m.x, alpha), my = lerp(m.py, m.y, alpha);
        if (g.mode === 'dead') ctx.globalAlpha = Math.max(0, 1 - g.deathT * 1.5);
        var sq = m.squash || 0;
        if (sq > 0) {
          var sb = Math.sin(sq * Math.PI) * 0.22 * sq;
          ctx.save(); ctx.translate(mx, my); ctx.scale(1 + sb, 1 - sb * 0.7); ctx.translate(-mx, -my);
          drawMoth(ctx, mx, my, m.face, g.t, g.palette, 1.2);
          ctx.restore();
        } else drawMoth(ctx, mx, my, m.face, g.t, g.palette, 1.2);
        ctx.globalAlpha = 1;
      }
      // popups
      for (i = 0; i < g.popups.length; i++) {
        var pp = g.popups[i]; var k = pp.t / 1.3;
        var rise = (1 - Math.pow(1 - Math.min(1, pp.t / 0.5), 3)) * 34;
        // pop in with a little overshoot, then hold, then fade
        var pk = Math.min(1, pp.t / 0.18), pop = pk < 1 ? 0.4 + 0.75 * pk + Math.sin(pk * Math.PI) * 0.35 : 1;
        ctx.globalAlpha = k < 0.7 ? 1 : Math.max(0, 1 - (k - 0.7) / 0.3);
        ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
        ctx.save(); ctx.translate(pp.x, pp.y - rise); ctx.scale(pop, pop);
        ctx.lineJoin = 'round';
        if (pp.perfect) {
          var big = 44 + Math.min(pp.lv, 10) * 3.2;
          ctx.font = '900 ' + big.toFixed(0) + 'px ' + FONT;
          ctx.lineWidth = 9; ctx.strokeStyle = 'rgba(40,16,40,0.75)'; ctx.strokeText(pp.main, 0, -34);
          var tg = ctx.createLinearGradient(0, -34 - big * 0.8, 0, -34);
          tg.addColorStop(0, '#ffffff'); tg.addColorStop(1, 'rgb(' + pp.c + ')');
          ctx.shadowColor = 'rgba(' + pp.c + ',0.9)'; ctx.shadowBlur = 16;
          ctx.fillStyle = tg; ctx.fillText(pp.main, 0, -34);
          ctx.shadowBlur = 0;
          ctx.font = '800 27px ' + FONT;
          ctx.lineWidth = 6; ctx.strokeText(pp.txt + (pp.sub ? '  ' + pp.sub : ''), 0, -4);
          ctx.fillStyle = 'rgb(' + pp.c + ')'; ctx.fillText(pp.txt + (pp.sub ? '  ' + pp.sub : ''), 0, -4);
        } else {
          ctx.font = '700 22px ' + FONT;
          ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(30,16,40,0.6)';
          var line = pp.txt + '  ' + pp.main + (pp.sub ? '  ' + pp.sub : '');
          ctx.strokeText(line, 0, -4);
          ctx.fillStyle = 'rgba(255,226,200,0.92)'; ctx.fillText(line, 0, -4);
        }
        ctx.restore();
      }
      ctx.globalAlpha = 1; ctx.shadowBlur = 0; ctx.shadowColor = 'rgba(0,0,0,0)';
      if (g.flash > 0.01) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        var vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
        vg.addColorStop(0, 'rgba(' + g.flashC + ',0)');
        vg.addColorStop(1, 'rgba(' + g.flashC + ',' + g.flash.toFixed(3) + ')');
        ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
      }
      // the new scene's name, large in the middle, for a moment
      if (g.bg.name && g.bg.bannerT < 2.4) {
        var bt = g.bg.bannerT, ba = bt < 0.3 ? bt / 0.3 : bt > 1.8 ? Math.max(0, (2.4 - bt) / 0.6) : 1;
        var bu = Math.max(0.8, Math.min(1.6, Math.min(v.w / 700, v.h / 520))) * dpr;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = ba; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
        var by = H * 0.3 - (1 - Math.min(1, bt / 0.5)) * 14 * bu;
        var bg2 = ctx.createLinearGradient(0, by - 60 * bu, 0, by + 60 * bu);
        bg2.addColorStop(0, 'rgba(10,6,24,0)'); bg2.addColorStop(0.5, 'rgba(10,6,24,0.38)'); bg2.addColorStop(1, 'rgba(10,6,24,0)');
        ctx.fillStyle = bg2; ctx.fillRect(0, by - 60 * bu, W, 120 * bu);
        ctx.font = '900 ' + Math.round(40 * bu) + 'px ' + FONT;
        ctx.lineWidth = 7 * bu; ctx.strokeStyle = 'rgba(20,10,35,0.7)'; ctx.strokeText(g.bg.name, W / 2, by);
        ctx.shadowColor = 'rgba(255,230,180,0.8)'; ctx.shadowBlur = 18 * bu;
        ctx.fillStyle = '#fff4d8'; ctx.fillText(g.bg.name, W / 2, by);
        ctx.shadowBlur = 0; ctx.globalAlpha = 1; ctx.textBaseline = 'alphabetic';
      }
      drawHud(ctx);
    };

    var FONT = opts.font || 'system-ui, -apple-system, "Segoe UI", Roboto, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';

    // HUD-only animation state (never touches the simulation)
    var hud = { score: 0, pop: 0, combo: 0, comboPop: 0, dust: -1, dustPop: 0 };

    function pill(ctx, x, y, w, h, fill, stroke) {
      roundRect(ctx, x, y, w, h, h / 2);
      ctx.fillStyle = fill; ctx.fill();
      if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = Math.max(1, h * 0.045); ctx.stroke(); }
    }

    function drawHud(ctx) {
      var v = g.view, dpr = v.dpr;
      var u = Math.max(0.75, Math.min(1.6, Math.min(v.w / 900, v.h / 520))) * dpr;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      var W = v.w * dpr, H = v.h * dpr;
      var ins = g.insets || {};
      var topPad = (ins.top || 0) * dpr;
      var dt = Math.max(0, Math.min(0.1, g.t - (hud.lastT === undefined ? g.t : hud.lastT)));
      hud.lastT = g.t;
      if (g.score !== hud.score) { if (g.score > hud.score) hud.pop = 1; hud.score = g.score; }
      if (g.combo !== hud.combo) { if (g.combo > hud.combo) hud.comboPop = 1; hud.combo = g.combo; }
      hud.pop = Math.max(0, hud.pop - dt * 4);
      hud.comboPop = Math.max(0, hud.comboPop - dt * 3.5);
      ctx.textBaseline = 'alphabetic';

      // score: big warm number with a soft glow and a thin dark outline
      var sc = 1 + 0.18 * hud.pop * hud.pop;
      var sy = topPad + 58 * u;
      ctx.save();
      ctx.translate(W / 2, sy - 16 * u); ctx.scale(sc, sc); ctx.translate(0, 16 * u);
      ctx.textAlign = 'center';
      ctx.font = '900 ' + Math.round(48 * u) + 'px ' + FONT;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(30,14,48,0.55)'; ctx.lineWidth = 6 * u;
      ctx.strokeText(String(g.score), 0, 0);
      ctx.shadowColor = 'rgba(255,190,110,' + (0.55 + 0.35 * hud.pop) + ')'; ctx.shadowBlur = (14 + 14 * hud.pop) * u;
      var sg = ctx.createLinearGradient(0, -38 * u, 0, 4 * u);
      sg.addColorStop(0, '#ffffff'); sg.addColorStop(1, '#ffe2a8');
      ctx.fillStyle = sg;
      ctx.fillText(String(g.score), 0, 0);
      ctx.restore();
      ctx.shadowBlur = 0;

      // best score, small and quiet under the score
      var best = opts.best ? opts.best() : 0;
      var below = sy + 24 * u;
      if (g.mode === 'play' && best > 0) {
        ctx.textAlign = 'center';
        ctx.font = '700 ' + Math.round(13 * u) + 'px ' + FONT;
        var beat = g.score > best;
        ctx.fillStyle = beat ? 'rgba(255,226,140,0.95)' : 'rgba(255,246,230,0.6)';
        ctx.fillText((beat ? '★ ' : '') + text('best') + ' ' + Math.max(best, g.score), W / 2, below);
        below += 12 * u;
      }

      // combo chip
      if (g.combo > 1 && g.mode === 'play') {
        var cs = 1 + 0.25 * hud.comboPop;
        var label = text('combo') + ' ×' + g.combo;
        ctx.font = '800 ' + Math.round(15 * u) + 'px ' + FONT;
        var cw = ctx.measureText(label).width + 26 * u, ch = 26 * u;
        ctx.save();
        ctx.translate(W / 2, below + 8 * u + ch / 2); ctx.scale(cs, cs);
        var cg = ctx.createLinearGradient(0, -ch / 2, 0, ch / 2);
        cg.addColorStop(0, '#ffd88a'); cg.addColorStop(1, '#f39a4a');
        ctx.shadowColor = 'rgba(255,170,80,0.6)'; ctx.shadowBlur = 12 * u * (0.5 + hud.comboPop);
        pill(ctx, -cw / 2, -ch / 2, cw, ch, cg, null);
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#3a1a08'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(label, 0, 1 * u);
        ctx.restore();
        ctx.textBaseline = 'alphabetic';
      }

      // glowdust pill, top left
      var dust = (opts.bankDust ? opts.bankDust() : 0) + g.runDust;
      if (hud.dust >= 0 && dust > hud.dust) hud.dustPop = 1;
      hud.dust = dust;
      hud.dustPop = Math.max(0, hud.dustPop - dt * 3);
      ctx.font = '800 ' + Math.round(17 * u) + 'px ' + FONT;
      var dtxt = String(dust);
      var dw = ctx.measureText(dtxt).width + 48 * u, dh = 34 * u;
      var lx = ((ins.left || 0) + 14) * dpr, ly = topPad + 14 * dpr;
      pill(ctx, lx, ly, dw, dh, 'rgba(18,12,42,0.55)', 'rgba(255,220,160,0.22)');
      var ds = 1 + 0.35 * hud.dustPop;
      ctx.save(); ctx.setTransform(u * ds, 0, 0, u * ds, lx + 18 * u, ly + dh / 2); drawSparkle(ctx, 0, 0, 8, 1); ctx.restore();
      ctx.fillStyle = '#fff2c6'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(dtxt, lx + 34 * u, ly + dh / 2 + 1 * u);
      ctx.textBaseline = 'alphabetic';

      // hints
      ctx.textAlign = 'center';
      var hint = '';
      if (g.mode === 'play') {
        if (g.hintStage === 0) hint = text(g.controlHint === 'tap' ? 'hintTap' : g.controlHint === 'click' ? 'hintClick' : 'hintAny');
        else if (g.hintStage === 1) hint = text('hintPerfect');
        if (g.tipT < 3.2 && g.tipText) hint = g.tipText;
      }
      if (hint) {
        var a = g.hintStage === 0 ? 0.8 + 0.2 * Math.sin(g.t * 4) : 1;
        if (g.tipT < 3.2 && g.tipText) a = Math.min(1, (3.2 - g.tipT) * 2);
        ctx.globalAlpha = a;
        ctx.font = '700 ' + Math.round(19 * u) + 'px ' + FONT;
        var tw = Math.min(ctx.measureText(hint).width, W - 80 * u);
        var by = H - ((ins.bottom || 0) * dpr) - 40 * u;
        var hh = 40 * u;
        pill(ctx, W / 2 - tw / 2 - 20 * u, by - hh / 2, tw + 40 * u, hh, 'rgba(18,12,42,0.6)', 'rgba(255,220,160,0.25)');
        ctx.fillStyle = '#fff6e6'; ctx.textBaseline = 'middle';
        ctx.fillText(hint, W / 2, by + 1 * u, W - 80 * u);
        ctx.textBaseline = 'alphabetic';
        ctx.globalAlpha = 1;
      }
      ctx.shadowBlur = 0;
    }

    function roundRect(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
    }

    g.drawMoth = drawMoth;
    g.drawCloud = drawCloud;
    g.drawLantern = drawLantern;
    g.drawBackground = drawBackground;
    g.drawSparkle = drawSparkle;

    // Look-ahead used by the offline test bot only: would leaping now reach a new lantern?
    g.previewLeap = function () {
      var m = g.moth; if (m.state !== 'orbit') return null;
      var x = m.x, y = m.y;
      var vx = -Math.sin(m.ang) * m.dir * FLY_SPEED, vy = Math.cos(m.ang) * m.dir * FLY_SPEED;
      var t = g.t, dt = 1 / 120;
      for (var f = 0; f < MAX_FLY / dt; f++) {
        t += dt; x += vx * dt; y += vy * dt;
        for (var c = 0; c < g.clouds.length; c++) {
          var cl = g.clouds[c]; var cy = cl.y0 + Math.sin(t * Math.PI * 2 / cl.swayP + cl.ph) * cl.swayA;
          for (var p = 0; p < cl.puffs.length; p++) {
            var pf = cl.puffs[p];
            if (Math.hypot(x - (cl.x + pf.ox), y - (cy + pf.oy)) < pf.r * 0.85 + MOTH_R * 0.6 + 6) return { hit: 'cloud' };
          }
        }
        for (var i = 0; i < g.lanterns.length; i++) {
          var L = g.lanterns[i];
          if (!L.lit || (L === m.L && f * dt < 0.18)) continue;
          var ly = lanternY(L, t);
          if (Math.hypot(L.x - x, ly - y) < L.r + CAPTURE_PAD) {
            var ux = vx / FLY_SPEED, uy = vy / FLY_SPEED, cx = L.x - x, cy2 = ly - y;
            return { L: L, perp: Math.abs(ux * cy2 - uy * cx) / (L.r + CAPTURE_PAD), t: f * dt };
          }
        }
        if (y < -90 || y > BAND + 90) return { hit: 'out' };
      }
      return { hit: 'lost' };
    };

    g.reset(opts.seed);
    return g;
  }

  root.MothGame = { create: create, PALETTES: PALETTES, BAND: BAND, STEP: STEP };
})(typeof window !== 'undefined' ? window : globalThis);
