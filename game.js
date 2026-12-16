/* Pinball — PewPlay original retro-diner table, revised shell.
 * Core kept from the original game: domed playfield, three pop
 * bumpers (100), two slingshots (10), three rollover lanes (50) and
 * three drop targets (250) that raise the bonus multiplier to x5
 * (+1000 / +2000), ball save after launch, nudge, steel ball with
 * real flipper surface velocity. Everything (art, sound) is
 * generated in code.
 * Revision: common pp-start/pp-panel shell, light/dark table, three
 * modes (Gentle 5 balls + longer flippers + 8s save / Classic the
 * original numbers / Turbo x1.5 faster with shorter flippers),
 * plunger power that matters (a soft pull falls back to the
 * plunger: before, even the weakest pull made the full orbit),
 * fixed-step physics at 480 Hz, drop-target reset on the game clock
 * instead of setTimeout (it fired during pause), scoring cooldown
 * so one bumper contact cannot count many times, tilt if you nudge
 * too often, ball search if the ball settles in the flipper-pivot
 * valley (it could rest there forever), Continue between balls,
 * HUD chips with shapes+labels, menu autopilot never writes the
 * best score.
 * Rifacimento profondo 16/12/2026: identità retro-diner teal/
 * crema/coral (via il neon viola), zero barre, modalità alto
 * sinistra, punteggio grande alto centro, fullscreen rosso anche
 * in menu, pad flipper touch fantasma. Fisica e numeri invariati. */
(function () {
  'use strict';

  var GAME_ID = 'pinball';
  var TAU = Math.PI * 2;
  var TW = 400, TH = 720, R = 9;      // table size, ball radius (original)

  /* Storage: keys prefixed with the game id. Old keys kept: the old
     best (best) is the Classic best; played/muted keep their formats
     (JSON-encoded, as the old kit wrote them). */
  var store = {
    get: function (k, d) {
      try {
        var v = localStorage.getItem(GAME_ID + ':' + k);
        if (v === null) return d;
        try { return JSON.parse(v); } catch (e) { return v; }
      } catch (e) { return d; }
    },
    set: function (k, v) {
      try { localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v)); } catch (e) { /* ignore */ }
    },
    del: function (k) {
      try { localStorage.removeItem(GAME_ID + ':' + k); } catch (e) { /* ignore */ }
    }
  };

  // Gentle: more balls, longer flippers, long save. Classic: the
  // original numbers. Turbo: faster ball, shorter flippers, short
  // save, score and a half again.
  var MODES = {
    gentle:  { label: 'Gentle',  balls: 5, save: 8,  flipLen: 77, grav: 900,  cap: 1400, mult: 1 },
    classic: { label: 'Classic', balls: 3, save: 6,  flipLen: 74, grav: 900,  cap: 1400, mult: 1 },
    turbo:   { label: 'Turbo',   balls: 3, save: 4,  flipLen: 70, grav: 1000, cap: 1520, mult: 1.5 }
  };
  var BEST_KEY = { gentle: 'best:gentle', classic: 'best', turbo: 'best:turbo' };
  var mode = 'classic';
  if (MODES[store.get('mode', '')]) mode = store.get('mode', 'classic');
  function conf() { return MODES[mode]; }
  var bests = {
    gentle: +store.get(BEST_KEY.gentle, 0) || 0,
    classic: +store.get(BEST_KEY.classic, 0) || 0,
    turbo: +store.get(BEST_KEY.turbo, 0) || 0
  };

  /* DOM */
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var $ = function (id) { return document.getElementById(id); };
  var ui = {
    hudMode: $('hud-mode'), hudModeName: $('hud-mode-name'),
    hudModeSub: $('hud-mode-sub'), scoreboard: $('scoreboard'),
    sbScore: $('sb-score'), sbBall: $('sb-ball'), sbMult: $('sb-mult'),
    sbNote: $('sb-note'), touchPads: $('touch-pads'),
    padLeft: $('pad-left'), padRight: $('pad-right'),
    msg: $('msg'), keysHint: $('keys-hint'),
    btnPause: $('btn-pause'), btnSound: $('btn-sound'), btnFs: $('btn-fullscreen'),
    sr: $('sr-status'), start: $('start'), record: $('record'),
    btnContinue: $('btn-continue'),
    overlay: $('overlay'), ovTitle: $('ov-title'), ovName: $('ov-name'),
    ovText: $('ov-text'), ovStats: $('ov-stats'),
    ovPrimary: $('ov-primary'), ovSecondary: $('ov-secondary')
  };
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function isDark() { return document.documentElement.getAttribute('data-theme') === 'dark'; }
  function announce(m) { if (ui.sr) ui.sr.textContent = m; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }

  /* Sound: tiny Web Audio synth (bumper clack, sling thock, chimes) */
  var Snd = {
    ac: null, muted: store.get('muted', false) === true,
    init: function () {
      if (!this.ac) {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (AC) { try { this.ac = new AC(); } catch (e) { this.ac = null; } }
      }
      if (this.ac && this.ac.state === 'suspended') this.ac.resume();
    },
    setMuted: function (m) { this.muted = m; store.set('muted', m); },
    ok: function () { return this.ac && this.ac.state === 'running' && !this.muted; },
    tone: function (f0, f1, dur, type, vol, delay) {
      if (!this.ok()) return;
      var t = this.ac.currentTime + (delay || 0);
      var o = this.ac.createOscillator(), g = this.ac.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
      g.gain.setValueAtTime(vol || 0.08, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(this.ac.destination);
      o.start(t); o.stop(t + dur + 0.02);
    },
    noise: function (dur, vol, freq, delay) {
      if (!this.ok()) return;
      var t = this.ac.currentTime + (delay || 0);
      var n = Math.floor(this.ac.sampleRate * dur);
      var buf = this.ac.createBuffer(1, n, this.ac.sampleRate);
      var ch = buf.getChannelData(0);
      for (var i = 0; i < n; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / n);
      var src = this.ac.createBufferSource(); src.buffer = buf;
      var f = this.ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq || 800;
      var g = this.ac.createGain(); g.gain.value = vol || 0.06;
      src.connect(f); f.connect(g); g.connect(this.ac.destination);
      src.start(t);
    },
    wall: function () { this.tone(220, 180, 0.03, 'triangle', 0.025); },
    flip: function () { this.tone(160, 120, 0.04, 'square', 0.045); },
    bumper: function (x) { this.tone(660 + x, 520 + x, 0.08, 'square', 0.055); this.noise(0.04, 0.04, 4000); },
    sling: function () { this.tone(520, 340, 0.06, 'square', 0.05); },
    lane: function () { this.tone(990, 1320, 0.07, 'sine', 0.06); },
    drop: function () { this.tone(880, 660, 0.08, 'triangle', 0.07); this.noise(0.05, 0.05, 2500); },
    multUp: function () { this.tone(660, 660, 0.09, 'triangle', 0.08); this.tone(880, 880, 0.1, 'triangle', 0.08, 0.09); this.tone(1320, 1320, 0.14, 'triangle', 0.08, 0.18); },
    launch: function () { this.noise(0.2, 0.07, 900); this.tone(300, 700, 0.15, 'sine', 0.04); },
    nudge: function () { this.noise(0.1, 0.06, 300); },
    tilt: function () { this.tone(400, 400, 0.15, 'square', 0.06); this.tone(400, 400, 0.15, 'square', 0.06, 0.2); },
    drain: function () { this.tone(300, 80, 0.5, 'sawtooth', 0.055); },
    saved: function () { this.tone(740, 1180, 0.16, 'triangle', 0.08); },
    over: function () { this.tone(520, 520, 0.14, 'triangle', 0.07); this.tone(390, 390, 0.14, 'triangle', 0.07, 0.15); this.tone(260, 260, 0.24, 'triangle', 0.07, 0.3); }
  };
  function syncSoundBtn() {
    ui.btnSound.setAttribute('aria-pressed', Snd.muted ? 'false' : 'true');
    ui.btnSound.setAttribute('aria-label', Snd.muted ? 'Sound off' : 'Sound on');
  }

  /* Table geometry (original) */
  var WALLS = [];
  function seg(a, b, c, d, e) { WALLS.push([a, b, c, d, e == null ? 0.55 : e]); }
  seg(20, 700, 20, 170); seg(370, 700, 370, 200);              // side walls, launch lane on the right
  seg(392, 720, 392, 140); seg(370, 668, 392, 668, 0.1);       // lane outer wall + plunger floor
  for (var k = 0; k < 14; k++) {                               // domed top
    var a0 = Math.PI + k / 14 * Math.PI, a1 = Math.PI + (k + 1) / 14 * Math.PI;
    seg(206 + Math.cos(a0) * 186, 170 + Math.sin(a0) * 150,
        206 + Math.cos(a1) * 186, 170 + Math.sin(a1) * 150);
  }
  seg(20, 560, 112, 628); seg(370, 560, 278, 628);             // inlane guides to the flippers
  var SLINGS = [[62, 470, 100, 560], [328, 470, 290, 560]];    // active slingshot faces
  seg(62, 470, 62, 540); seg(62, 540, 100, 560);
  seg(328, 470, 328, 540); seg(328, 540, 290, 560);
  var BUMPERS = [{ x: 150, y: 210, r: 26 }, { x: 250, y: 210, r: 26 }, { x: 200, y: 290, r: 26 }];
  var LANES = [{ x: 140 }, { x: 200 }, { x: 260 }];
  var DROPS = [{ x: 40, y: 330 }, { x: 40, y: 365 }, { x: 40, y: 400 }];

  /* State */
  var state = 'menu'; // menu | playing | paused | over
  var ball = { x: 381, y: 657, vx: 0, vy: 0 };
  var flips = [];
  var score = 0, ballsLeft = 3, mult = 1;
  var lanes = [0, 0, 0], drops = [1, 1, 1];
  var plunge = 0, launched = false, entered = false, attempted = false;
  var saveT = 0, dropTimer = -1, nudgeT = 0, nudgeHeat = 0, tilt = false;
  var lit = {}, msgT = 0, shake = 0, time = 0, panelT = -1, record = false;
  var bumperCd = [0, 0, 0], slingCd = [0, 0], wallSndT = 0, laneCd = 0, stuckT = 0;
  var parts = [], floats = [];
  var auto = false, autoRestart = false, autoHold = [0, 0], autoRest = [0, 0], autoPlunge = -1, autoPower = 0.85;
  var autoChoice = [null, null];
  function mulberry(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  var autoRng = mulberry(20261214);
  var geo = { W: 0, H: 0, s: 1, x0: 0, y0: 0 };
  var hudCache = '';

  function prep() {
    var len = conf().flipLen;
    flips = [
      { x: 112, y: 628, len: len, dir: 1, a: 0.5, up: false, w: 0 },
      { x: 278, y: 628, len: len, dir: -1, a: 0.5, up: false, w: 0 }
    ];
    score = 0; ballsLeft = conf().balls; mult = 1;
    lanes = [0, 0, 0]; drops = [1, 1, 1];
    lit = {}; msgT = 0; shake = 0; tilt = false; nudgeHeat = 0; nudgeT = 0;
    dropTimer = -1; record = false; parts = []; floats = [];
    newBall();
  }
  function newBall() {
    ball = { x: 381, y: 657, vx: 0, vy: 0 };
    plunge = 0; launched = false; entered = false; attempted = false;
    saveT = conf().save; tilt = false; nudgeHeat = 0;
    bumperCd = [0, 0, 0]; slingCd = [0, 0];
  }
  function ballNumber() { return conf().balls - ballsLeft + 1; }
  function say(t) {
    ui.msg.textContent = t;
    ui.msg.classList.remove('hidden');
    msgT = 1.8;
  }
  function add(p, x, y) {
    var v = Math.round(p * mult * conf().mult);
    score += v;
    if (!auto && score > bests[mode]) {
      bests[mode] = score;
      store.set(BEST_KEY[mode], score);
      record = true;
    }
    if (x != null && state === 'playing') {
      floats.push({ x: x, y: y - 18, text: '+' + v, t: 0 });
      if (floats.length > 8) floats.shift();
    }
  }
  function burst(x, y, col, n) {
    if (reduced) n = Math.min(n, 6);
    for (var i = 0; i < n; i++) {
      var a = Math.random() * TAU, v = 40 + Math.random() * 130;
      parts.push({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 40,
                   t: 0, life: 0.4 + Math.random() * 0.4, col: col });
    }
  }

  /* Continue: saved between balls (ball waiting on the plunger), so
     quitting mid-ball resumes at the start of that ball. */
  function saveGame() {
    if (score > 0 || ballsLeft < conf().balls) {
      store.set('save', { mode: mode, score: score, ballsLeft: ballsLeft,
                          mult: mult, lanes: lanes.slice(), drops: drops.slice() });
    } else {
      store.del('save');
    }
    refreshContinue();
  }
  function loadSave() {
    var s = store.get('save', null);
    if (!s || !MODES[s.mode] || !(s.ballsLeft >= 1)) return null;
    return s;
  }
  function refreshContinue() {
    var s = loadSave();
    if (s && state === 'menu') {
      ui.btnContinue.textContent = 'Continue ' + MODES[s.mode].label +
        ' · ' + s.score + ' points · ball ' +
        (MODES[s.mode].balls - s.ballsLeft + 1) + '/' + MODES[s.mode].balls;
      ui.btnContinue.classList.remove('hidden');
    } else {
      ui.btnContinue.classList.add('hidden');
    }
  }

  function start(m, opts) {
    opts = opts || {};
    if (MODES[m]) { mode = m; store.set('mode', m); }
    Snd.init();
    auto = false; autoRestart = false; autoPlunge = -1;
    prep();
    if (opts.resume) {
      var s = loadSave();
      if (s) {
        mode = s.mode; prep();
        score = s.score; ballsLeft = s.ballsLeft; mult = s.mult || 1;
        lanes = s.lanes.slice(); drops = s.drops.slice();
      }
    } else if (!opts.quiet) {
      store.set('played', (+store.get('played', 0) || 0) + 1);
      store.del('save');
    }
    state = 'playing';
    ui.start.classList.add('hidden');
    ui.overlay.classList.add('hidden');
    ui.hudMode.classList.remove('hidden');
    ui.scoreboard.classList.remove('hidden');
    ui.keysHint.classList.remove('hidden');
    syncTouchPads();
    hudCache = '';
    announce(conf().label + ' pinball. Ball ' + ballNumber() + ' of ' +
             conf().balls + '. Hold Space or the right side to pull the plunger, left and right sides work the flippers.');
  }
  function toMenu() {
    state = 'menu'; auto = true; autoRestart = true; autoPower = 0.85; autoPlunge = 0.85;
    prep();
    ui.overlay.classList.add('hidden');
    ui.hudMode.classList.add('hidden');
    ui.scoreboard.classList.add('hidden');
    ui.touchPads.classList.add('hidden');
    ui.keysHint.classList.add('hidden');
    ui.msg.classList.add('hidden');
    ui.start.classList.remove('hidden');
    refreshRecord();
    refreshContinue();
  }
  function refreshRecord() {
    ui.record.textContent =
      'Best — Gentle ' + bests.gentle + ' · Classic ' + bests.classic +
      ' · Turbo ' + bests.turbo + ' · Games ' + (+store.get('played', 0) || 0);
  }
  function showPanel(eyebrow, title, text, primary, onPrimary, stats) {
    ui.ovTitle.textContent = eyebrow;
    ui.ovName.textContent = title;
    ui.ovText.textContent = text;
    ui.ovStats.innerHTML = '';
    (stats || []).forEach(function (st) {
      var d = document.createElement('div');
      d.className = 'ov-stat';
      var b = document.createElement('b'); b.textContent = st[0];
      var sp = document.createElement('span'); sp.textContent = st[1];
      d.appendChild(b); d.appendChild(sp);
      ui.ovStats.appendChild(d);
    });
    ui.ovPrimary.textContent = primary;
    ui.ovPrimary.onclick = function () { Snd.init(); onPrimary(); };
    ui.ovSecondary.onclick = function () { toMenu(); };
    ui.overlay.classList.remove('hidden');
    ui.ovPrimary.focus();
  }
  function pause() {
    if (state !== 'playing') return;
    state = 'paused';
    clearInput();
    if (!launched) saveGame();
    showPanel('Paused', 'Pinball',
      score + ' points · ball ' + ballNumber() + '/' + conf().balls +
      ' · multiplier ×' + mult + (tilt ? ' · TILT' : '') + '.',
      'Resume', resume);
    announce('Paused at ' + score + ' points.');
  }
  function resume() {
    if (state !== 'paused') return;
    state = 'playing';
    ui.overlay.classList.add('hidden');
    announce('Playing again.');
  }
  function endGame() {
    state = 'over';
    clearInput();
    store.del('save');
    Snd.over();
    panelT = 0.6;
    announce('Game over. ' + score + ' points' +
             (record ? ', a new ' + conf().label + ' best!' : '.'));
  }
  function showOverPanel() {
    showPanel(conf().label + (record ? ' · New best!' : ''), 'Game over',
      'The last ball drained at ' + score + ' points.',
      'Play again', function () { start(mode); },
      [[String(score), 'Score'], [String(bests[mode]), 'Best ' + conf().label],
       [String(+store.get('played', 0) || 0), 'Games']]);
  }

  /* Physics (original table and numbers; fixed step) */
  function collideSeg(x1, y1, x2, y2, e, kick) {
    var dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
    var t = clamp(((ball.x - x1) * dx + (ball.y - y1) * dy) / L2, 0, 1);
    var px = x1 + t * dx, py = y1 + t * dy;
    var ox = ball.x - px, oy = ball.y - py, d = Math.hypot(ox, oy);
    if (d >= R || d === 0) return false;
    var nx = ox / d, ny = oy / d;
    ball.x = px + nx * R; ball.y = py + ny * R;
    var vn = ball.vx * nx + ball.vy * ny;
    if (vn < 0) {
      ball.vx -= (1 + e) * vn * nx;
      ball.vy -= (1 + e) * vn * ny;
      if (kick) { ball.vx += nx * kick * 300; ball.vy += ny * kick * 300; }
    }
    return vn < -40;
  }
  function flipperSeg(f) {
    var ang = f.dir > 0 ? f.a : Math.PI - f.a;
    return [f.x, f.y, f.x + Math.cos(ang) * f.len, f.y + Math.sin(ang) * f.len];
  }
  function physics(dt) {
    // curved guide at the top of the launch lane bends the ball left
    if (ball.x > 360 && ball.y < 175 && ball.vy < 0) {
      var sp0 = Math.hypot(ball.vx, ball.vy);
      ball.vx = -sp0 * 0.75; ball.vy = -sp0 * 0.66;
    }
    ball.vy += conf().grav * dt;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    if (!entered && ball.x < 360) entered = true;
    for (var i = 0; i < WALLS.length; i++) {
      var w = WALLS[i];
      if (collideSeg(w[0], w[1], w[2], w[3], w[4], 0) && wallSndT <= 0) {
        Snd.wall(); wallSndT = 0.06;
      }
    }
    for (i = 0; i < SLINGS.length; i++) {
      var s = SLINGS[i];
      if (collideSeg(s[0], s[1], s[2], s[3], 0.4, 1.4) && slingCd[i] <= 0) {
        slingCd[i] = 0.09;
        add(10, (s[0] + s[2]) / 2, (s[1] + s[3]) / 2);
        Snd.sling();
        lit['s' + i] = 0.15;
      }
    }
    for (i = 0; i < BUMPERS.length; i++) {
      var b = BUMPERS[i];
      var dx = ball.x - b.x, dy = ball.y - b.y, d = Math.hypot(dx, dy);
      if (d < b.r + R && d > 0) {
        var nx = dx / d, ny = dy / d;
        ball.x = b.x + nx * (b.r + R); ball.y = b.y + ny * (b.r + R);
        var vn = ball.vx * nx + ball.vy * ny;
        ball.vx -= 2 * vn * nx; ball.vy -= 2 * vn * ny;
        ball.vx += nx * 260; ball.vy += ny * 260;
        if (bumperCd[i] <= 0) {
          bumperCd[i] = 0.09;
          add(100, b.x, b.y);
          Snd.bumper(b.x);
          lit['b' + i] = 0.2;
          if (!reduced) shake = Math.max(shake, 2);
          burst(ball.x, ball.y, '#e4572e', 8);
        }
      }
    }
    // flippers: rotating segment, push from its surface velocity
    for (i = 0; i < flips.length; i++) {
      var f = flips[i], sg = flipperSeg(f);
      var fdx = sg[2] - sg[0], fdy = sg[3] - sg[1], L2 = fdx * fdx + fdy * fdy;
      var t = clamp(((ball.x - sg[0]) * fdx + (ball.y - sg[1]) * fdy) / L2, 0, 1);
      var rad = lerp(7, 4, t);
      var px = sg[0] + t * fdx, py = sg[1] + t * fdy;
      var ox = ball.x - px, oy = ball.y - py, dd = Math.hypot(ox, oy);
      if (dd < R + rad && dd > 0) {
        var fnx = ox / dd, fny = oy / dd;
        ball.x = px + fnx * (R + rad); ball.y = py + fny * (R + rad);
        var th = f.dir > 0 ? f.a : Math.PI - f.a, dth = f.dir > 0 ? f.w : -f.w;
        var sx = -Math.sin(th) * (t * f.len) * dth;
        var sy = Math.cos(th) * (t * f.len) * dth;
        var fvn = (ball.vx - sx) * fnx + (ball.vy - sy) * fny;
        if (fvn < 0) { ball.vx -= 1.25 * fvn * fnx; ball.vy -= 1.25 * fvn * fny; }
      }
    }
    // drop targets
    for (i = 0; i < DROPS.length; i++) {
      var tg = DROPS[i];
      if (drops[i] && ball.x - R < tg.x + 8 && Math.abs(ball.y - tg.y) < 16 && ball.vx < 0) {
        drops[i] = 0;
        ball.vx = Math.abs(ball.vx) * 0.6;
        add(250, tg.x + 14, tg.y);
        Snd.drop();
        burst(tg.x + 8, tg.y, '#f2b632', 10);
        if (!drops.some(Boolean)) {
          mult = Math.min(5, mult + 1);
          add(2000, 200, 380);
          say('Targets cleared · ×' + mult);
          announce('All drop targets down. Multiplier ×' + mult + '.');
          Snd.multUp();
          dropTimer = 1.5; // on the game clock: frozen in pause
        }
      }
    }
    // rollover lanes
    for (i = 0; i < LANES.length; i++) {
      if (!lanes[i] && laneCd <= 0 && Math.abs(ball.x - LANES[i].x) < 12 &&
          ball.y < 120 && ball.y > 90) {
        lanes[i] = 1;
        add(50, LANES[i].x, 104);
        Snd.lane();
        lit['l' + i] = 0.25;
        if (lanes.every(Boolean)) {
          lanes = [0, 0, 0];
          laneCd = 0.8; // ball still in the lane: do not re-light it
          mult = Math.min(5, mult + 1);
          add(1000, 200, 150);
          say('Lanes complete · ×' + mult);
          announce('All lanes lit. Multiplier ×' + mult + '.');
          Snd.multUp();
        }
      }
    }
    var sp = Math.hypot(ball.vx, ball.vy), cap = conf().cap;
    if (sp > cap) { ball.vx *= cap / sp; ball.vy *= cap / sp; }
  }

  /* Input */
  var keys = {};
  var touchL = false, touchR = false, pulling = false, touchUI = false;
  var pointerIds = new Map();
  function clearInput() {
    keys = {}; touchL = touchR = pulling = false;
    pointerIds.clear();
  }
  function flipperInput() {
    if (tilt) return [false, false];
    if (auto) return autoInput();
    return [
      !!(keys.ArrowLeft || keys.KeyZ || keys.ShiftLeft || touchL),
      !!(keys.ArrowRight || keys.Slash || keys.ShiftRight || touchR)
    ];
  }
  function pullInput() {
    return !!(keys.Space || keys.ArrowDown || pulling);
  }
  function nudge() {
    if (state !== 'playing' || !launched || !entered || nudgeT > 0 || tilt) return;
    nudgeT = 1.0;
    nudgeHeat += 1;
    ball.vx += (Math.random() - 0.5) * 220;
    ball.vy -= 120;
    if (!reduced) shake = Math.max(shake, 6);
    Snd.nudge();
    if (nudgeHeat >= 3) {
      tilt = true;
      say('TILT!');
      announce('Tilt! The flippers are dead until the ball drains.');
      Snd.tilt();
    }
  }
  /* Autopilot (menu backdrop, screenshots, balance checks): flips
     when the ball drops toward a flipper, never holds a trap shut. */
  function autoInput() {
    var out = [false, false];
    for (var i = 0; i < 2; i++) {
      var inZone = i === 0 ? (ball.x > 55 && ball.x < 198) : (ball.x >= 198 && ball.x < 345);
      var trapped = ball.y > 590 && Math.hypot(ball.vx, ball.vy) < 55;
      if (!launched || !entered || ball.y < 540 || ball.vy < 0) autoChoice[i] = null;
      if (autoRest[i] > 0 || trapped) continue;
      if (launched && entered && inZone && ball.y > 560 && ball.vy > 30) {
        if (!autoChoice[i]) {
          // decide once per approach, like a player: sometimes late
          // or not at all, so simulated games actually drain
          autoChoice[i] = { flip: autoRng() < 0.65, atY: 594 + autoRng() * 40 };
        }
        if (autoChoice[i].flip && ball.y >= autoChoice[i].atY) {
          out[i] = true;
          autoHold[i] += 1 / 480;
          if (autoHold[i] > 0.35) { autoRest[i] = 0.22; autoHold[i] = 0; out[i] = false; }
        }
      } else {
        autoHold[i] = 0;
      }
    }
    return out;
  }

  function launch(power) {
    // A soft pull falls back to the plunger, a medium one drops in
    // near the lanes, a full pull makes the orbit. (Original minimum
    // already made the full orbit, so power did not matter.)
    ball.vy = -(880 + clamp(power, 0, 1) * 820);
    ball.vx = 0;
    launched = true;
    attempted = true;
    plunge = 0;
    Snd.launch();
  }
  function drain() {
    if (saveT > 0 && entered && !auto) {
      say('◎ Ball saved!');
      announce('Ball saved. Launch again.');
      Snd.saved();
      newBall();
      saveGame();
      return;
    }
    Snd.drain();
    ballsLeft--;
    mult = 1;
    tilt = false; nudgeHeat = 0;
    if (ballsLeft <= 0) {
      if (auto && autoRestart) { prep(); autoPlunge = autoPower; return; }
      endGame();
      return;
    }
    say('● ' + ballsLeft + (ballsLeft === 1 ? ' ball' : ' balls') + ' left');
    announce('Ball drained. ' + ballsLeft + ' left. Multiplier reset.');
    newBall();
    if (!auto) saveGame();
  }

  function step(dt) {
    if (state === 'over' || state === 'paused') return;
    time += dt;
    for (var k in lit) { lit[k] -= dt; if (lit[k] <= 0) delete lit[k]; }
    if (msgT > 0) { msgT -= dt; if (msgT <= 0) ui.msg.classList.add('hidden'); }
    nudgeT -= dt;
    nudgeHeat = Math.max(0, nudgeHeat - dt * 0.4);
    wallSndT -= dt;
    laneCd -= dt;
    for (var i = 0; i < 3; i++) bumperCd[i] -= dt;
    slingCd[0] -= dt; slingCd[1] -= dt;
    autoRest[0] -= dt; autoRest[1] -= dt;
    if (dropTimer > 0) {
      dropTimer -= dt;
      if (dropTimer <= 0) drops = [1, 1, 1];
    }
    for (i = parts.length - 1; i >= 0; i--) {
      var p = parts[i];
      p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 300 * dt;
      if (p.t > p.life) parts.splice(i, 1);
    }
    for (i = floats.length - 1; i >= 0; i--) {
      floats[i].t += dt; floats[i].y -= 34 * dt;
      if (floats[i].t > 1.1) floats.splice(i, 1);
    }
    if (shake > 0) { shake *= Math.pow(0.001, dt); if (shake < 0.2) shake = 0; }

    var input = flipperInput();
    for (i = 0; i < 2; i++) {
      var f = flips[i], target = input[i] ? -0.45 : 0.5, prev = f.a;
      if (input[i] && !f.up && state === 'playing') Snd.flip();
      f.up = input[i];
      f.a = input[i] ? Math.max(target, f.a - dt * 18)
                     : Math.min(target, f.a + dt * 12);
      f.w = (f.a - prev) / dt;
    }

    if (!launched) {
      if (auto) {
        plunge += dt * 1.4;
        if (plunge >= (autoPlunge > 0 ? autoPlunge : 0.85)) {
          launch(plunge);
          autoPlunge = clamp(autoPower + (autoRng() - 0.5) * 0.18, 0.3, 1);
        }
      } else if (pullInput()) {
        plunge = Math.min(1, plunge + dt * 1.4);
      } else if (plunge > 0) {
        launch(plunge);
      }
      return;
    }
    if (entered) saveT -= dt;
    physics(dt);
    // weak launch or a ball that found its way back: reset on plunger
    if (ball.x > 370 && ball.y > 640 && Math.abs(ball.vy) < 60) {
      var wasEntered = entered;
      ball.x = 381; ball.y = 657; ball.vx = 0; ball.vy = 0;
      launched = false; entered = false; plunge = 0;
      if (!auto && attempted && !wasEntered) {
        say('Too soft — hold longer!');
        announce('Too soft. Hold the plunger longer for a stronger launch.');
      }
      attempted = false;
      return;
    }
    // Ball search (real tables do this): a ball that settles dead,
    // e.g. in the valley where the inlane guide meets the flipper
    // pivot, gets a pulse back into play. Holding a flipper up to
    // trap the ball is exempt.
    if (entered && !flips[0].up && !flips[1].up &&
        Math.hypot(ball.vx, ball.vy) < 30) {
      stuckT += dt;
      if (stuckT > 1.5) {
        stuckT = 0;
        ball.vx += ball.x < 195 ? 150 : -150;
        ball.vy = -170;
        if (state === 'playing') {
          say('Ball search');
          announce('The ball settled; ball search pulses it back into play.');
        }
        Snd.nudge();
      }
    } else {
      stuckT = 0;
    }
    if (ball.y > TH + 20) drain();
  }

  /* Drawing */
  function layout() {
    var W = canvas.clientWidth || window.innerWidth;
    var H = canvas.clientHeight || window.innerHeight;
    var top = H < 520 ? 84 : (W <= 640 ? 158 : 122);
    var bottom = H < 520 ? 8 : 34;
    var s = Math.min((W - 16) / (TW + 24), (H - top - bottom) / TH);
    geo = { W: W, H: H, s: s, x0: (W - TW * s) / 2,
            y0: top + (H - top - bottom - TH * s) / 2 };
  }
  function resize() {
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round((canvas.clientWidth || window.innerWidth) * dpr);
    canvas.height = Math.round((canvas.clientHeight || window.innerHeight) * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    layout();
  }
  window.addEventListener('resize', resize);

  function palette() {
    if (isDark()) return {
      bg0: '#0a1e24', bg1: '#12343c', field0: '#14666b', field1: '#0f5258', field2: '#0a353c',
      rail: '#f3e9d2', coral: '#f0703f', coralDeep: '#c7431f', gold: '#f2b632',
      word: 'rgba(243,233,210,.20)', ray: 'rgba(243,233,210,.055)',
      slingFill: 'rgba(240,112,63,.22)', slingLit: 'rgba(240,112,63,.7)',
      laneOff: 'rgba(242,182,50,.3)', dim: 'rgba(243,233,210,.65)',
      flipBody: '#fff6e3', star: 'rgba(243,233,210,.35)'
    };
    return {
      bg0: '#e8d9b8', bg1: '#f6ecd4', field0: '#1b7a80', field1: '#14666b', field2: '#0d4a52',
      rail: '#fff6e3', coral: '#e4572e', coralDeep: '#b53a17', gold: '#f2b632',
      word: 'rgba(255,246,227,.22)', ray: 'rgba(255,246,227,.06)',
      slingFill: 'rgba(228,87,46,.25)', slingLit: 'rgba(228,87,46,.75)',
      laneOff: 'rgba(242,182,50,.35)', dim: 'rgba(255,246,227,.7)',
      flipBody: '#fff6e3', star: 'rgba(20,80,86,.3)'
    };
  }
  function alpha(hex, a) {
    var n = parseInt(hex.slice(1), 16);
    return 'rgba(' + (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + a + ')';
  }
  function rail(path, col, w) {
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = alpha(col, 0.22); ctx.lineWidth = w * 3.5; path(); ctx.stroke();
    ctx.strokeStyle = col; ctx.lineWidth = w; path(); ctx.stroke();
    ctx.strokeStyle = isDark() ? 'rgba(255,255,255,.7)' : 'rgba(255,255,255,.85)';
    ctx.lineWidth = w * 0.35; path(); ctx.stroke();
    ctx.restore();
  }
  function glow(x, y, r, col, a) {
    var g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, alpha(col, a));
    g.addColorStop(1, alpha(col, 0));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  }
  function tablePath() {
    ctx.beginPath();
    ctx.moveTo(20, 720); ctx.lineTo(20, 170);
    ctx.ellipse(206, 170, 186, 150, 0, Math.PI, 0);
    ctx.lineTo(392, 720); ctx.closePath();
  }
  function draw() {
    layout();
    var W = geo.W, H = geo.H, pal = palette(), i;
    var bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, pal.bg1); bg.addColorStop(1, pal.bg0);
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    // pavimento a scacchi da diner fuori dal tavolo
    ctx.fillStyle = pal.star;
    var tile = 46;
    for (var ty = 0; ty * tile < H; ty++) for (var tx = 0; tx * tile < W; tx++) {
      if ((tx + ty) % 2) continue;
      var rx = tx * tile, ry = ty * tile;
      if (rx + tile > geo.x0 - 10 && rx < geo.x0 + TW * geo.s + 10 &&
          ry + tile > geo.y0 - 10 && ry < geo.y0 + TH * geo.s + 10) continue;
      ctx.globalAlpha = 0.16;
      ctx.fillRect(rx, ry, tile, tile);
    }
    ctx.globalAlpha = 1;
    ctx.save();
    if (shake > 0 && !reduced) {
      ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    }
    ctx.translate(geo.x0, geo.y0);
    ctx.scale(geo.s, geo.s);
    // mobile del flipper: ombra e cornice cromata
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 26; ctx.shadowOffsetY = 12;
    ctx.fillStyle = pal.field2;
    tablePath(); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = isDark() ? '#8fa8a5' : '#c8ced8';
    ctx.lineWidth = 5;
    tablePath(); ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    // playfield
    ctx.save(); tablePath(); ctx.clip();
    var g = ctx.createLinearGradient(0, 0, 0, TH);
    g.addColorStop(0, pal.field0); g.addColorStop(0.6, pal.field1); g.addColorStop(1, pal.field2);
    ctx.fillStyle = g; ctx.fillRect(0, 0, TW, TH);
    ctx.save();
    if (isDark()) ctx.globalCompositeOperation = 'lighter';
    for (var k = 0; k < 12; k++) {
      var a = k / 12 * TAU + (reduced ? 0 : time * 0.1);
      ctx.fillStyle = pal.ray;
      ctx.beginPath();
      ctx.moveTo(200, 250);
      ctx.lineTo(200 + Math.cos(a) * 300, 250 + Math.sin(a) * 300);
      ctx.lineTo(200 + Math.cos(a + 0.15) * 300, 250 + Math.sin(a + 0.15) * 300);
      ctx.fill();
    }
    ctx.restore();
    ctx.font = '900 34px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = pal.word;
    ctx.fillText('FLIPPER', 200, 440);
    ctx.fillText('FEVER', 200, 476);
    // multiplier chevrons + value (shape and number, not colour alone)
    for (k = 1; k <= 5; k++) {
      ctx.fillStyle = mult >= k ? pal.gold : alpha(pal.gold, 0.18);
      ctx.beginPath();
      ctx.moveTo(150 + k * 17, 520); ctx.lineTo(158 + k * 17, 508); ctx.lineTo(166 + k * 17, 520);
      ctx.closePath(); ctx.fill();
    }
    ctx.font = '900 15px system-ui, sans-serif';
    ctx.fillStyle = mult > 1 ? pal.gold : alpha(pal.gold, 0.45);
    ctx.fillText('×' + mult, 200, 540);
    ctx.restore();
    // walls
    rail(function () {
      ctx.beginPath(); ctx.moveTo(20, 700); ctx.lineTo(20, 170);
      ctx.ellipse(206, 170, 186, 150, 0, Math.PI, 0); ctx.lineTo(392, 720);
    }, pal.rail, 2.5);
    rail(function () {
      ctx.beginPath(); ctx.moveTo(370, 700); ctx.lineTo(370, 200);
    }, pal.rail, 2);
    rail(function () {
      ctx.beginPath();
      ctx.moveTo(20, 560); ctx.lineTo(112, 628);
      ctx.moveTo(370, 560); ctx.lineTo(278, 628);
    }, pal.rail, 2.5);
    // slingshots
    var slingShapes = [[62, 470, 62, 540, 100, 560], [328, 470, 328, 540, 290, 560]];
    for (i = 0; i < 2; i++) {
      var sl = slingShapes[i];
      ctx.fillStyle = lit['s' + i] ? pal.slingLit : pal.slingFill;
      ctx.beginPath();
      ctx.moveTo(sl[0], sl[1]); ctx.lineTo(sl[2], sl[3]); ctx.lineTo(sl[4], sl[5]);
      ctx.closePath(); ctx.fill();
      rail(function () {
        ctx.beginPath();
        ctx.moveTo(sl[0], sl[1]); ctx.lineTo(sl[2], sl[3]); ctx.lineTo(sl[4], sl[5]);
        ctx.closePath();
      }, pal.coral, 2);
      // ▲ marker so the active face reads without colour
      ctx.fillStyle = pal.coral;
      var mx = i === 0 ? 74 : 316, my = 522;
      ctx.beginPath();
      ctx.moveTo(mx, my - 7); ctx.lineTo(mx + 6, my + 5); ctx.lineTo(mx - 6, my + 5);
      ctx.closePath(); ctx.fill();
    }
    // rollover lanes: lamp + ✓ when lit (no fake divider walls)
    for (i = 0; i < LANES.length; i++) {
      var lx = LANES[i].x;
      ctx.strokeStyle = alpha(pal.rail, 0.55); ctx.lineWidth = 2;
      ctx.setLineDash([4, 5]);
      ctx.beginPath();
      ctx.moveTo(lx - 18, 82); ctx.lineTo(lx - 18, 122);
      ctx.moveTo(lx + 18, 82); ctx.lineTo(lx + 18, 122);
      ctx.stroke(); ctx.setLineDash([]);
      if (lanes[i] || lit['l' + i]) glow(lx, 104, 22, '#f2b632', 0.75);
      ctx.fillStyle = lanes[i] ? '#f2b632' : pal.laneOff;
      ctx.beginPath(); ctx.arc(lx, 104, 7, 0, TAU); ctx.fill();
      ctx.strokeStyle = pal.gold; ctx.lineWidth = 1.5; ctx.stroke();
      if (lanes[i]) {
        ctx.strokeStyle = '#5c3d00'; ctx.lineWidth = 2; ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(lx - 3.5, 104); ctx.lineTo(lx - 1, 107); ctx.lineTo(lx + 4, 100.5);
        ctx.stroke();
      }
    }
    // drop targets: gold ▼ plates, flat slot when down
    for (i = 0; i < DROPS.length; i++) {
      var tg = DROPS[i];
      if (!drops[i]) {
        ctx.fillStyle = alpha(pal.dim, 0.35);
        ctx.fillRect(tg.x - 2, tg.y - 12, 6, 24);
        continue;
      }
      glow(tg.x + 3, tg.y, 17, '#f2b632', 0.3);
      var gg = ctx.createLinearGradient(tg.x, 0, tg.x + 10, 0);
      gg.addColorStop(0, '#f2b632'); gg.addColorStop(1, '#b37a00');
      ctx.fillStyle = gg;
      ctx.fillRect(tg.x - 2, tg.y - 12, 10, 24);
      ctx.fillStyle = '#5c3d00';
      ctx.beginPath();
      ctx.moveTo(tg.x + 3, tg.y + 5); ctx.lineTo(tg.x + 7, tg.y - 3); ctx.lineTo(tg.x - 1, tg.y - 3);
      ctx.closePath(); ctx.fill();
    }
    // pop bumpers
    for (i = 0; i < BUMPERS.length; i++) {
      var b = BUMPERS[i], on = lit['b' + i];
      glow(b.x, b.y, b.r * (on ? 2.6 : 1.8), pal.coral, on ? 0.8 : 0.35);
      ctx.fillStyle = alpha('#000000', 0.35);
      ctx.beginPath(); ctx.ellipse(b.x, b.y + b.r * 0.72, b.r * 0.92, b.r * 0.3, 0, 0, TAU); ctx.fill();
      var bgd = ctx.createRadialGradient(b.x - 8, b.y - 10, 4, b.x, b.y, b.r);
      bgd.addColorStop(0, on ? '#ffb08a' : pal.coral);
      bgd.addColorStop(1, pal.coralDeep);
      ctx.fillStyle = bgd;
      ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, TAU); ctx.fill();
      ctx.fillStyle = '#fff6e3';
      ctx.beginPath(); ctx.arc(b.x, b.y - 2, b.r * 0.6, 0, TAU); ctx.fill();
      ctx.font = '900 11px system-ui, sans-serif';
      ctx.fillStyle = pal.coralDeep;
      ctx.fillText('100', b.x, b.y - 2);
    }
    // flippers
    for (i = 0; i < flips.length; i++) {
      var f = flips[i], sg = flipperSeg(f);
      ctx.save(); ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 15;
      ctx.beginPath(); ctx.moveTo(sg[0] + 3, sg[1] + 5); ctx.lineTo(sg[2] + 3, sg[3] + 5); ctx.stroke();
      ctx.strokeStyle = tilt ? '#9aa5a3' : pal.flipBody; ctx.lineWidth = 14;
      ctx.beginPath(); ctx.moveTo(sg[0], sg[1]); ctx.lineTo(sg[2], sg[3]); ctx.stroke();
      ctx.strokeStyle = tilt ? '#6d7a78' : pal.coral; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(sg[0], sg[1]); ctx.lineTo(sg[2], sg[3]); ctx.stroke();
      ctx.restore();
      ctx.fillStyle = '#c0c6d0';
      ctx.beginPath(); ctx.arc(sg[0], sg[1], 7, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.8)';
      ctx.beginPath(); ctx.arc(sg[0] - 2, sg[1] - 2, 2.4, 0, TAU); ctx.fill();
    }
    // ball-save lamp by the drain
    if (launched && entered && saveT > 0 && state === 'playing') {
      glow(195, 688, 20, '#f2b632', 0.55);
      ctx.strokeStyle = pal.gold; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(195, 688, 8, 0, TAU); ctx.stroke();
      ctx.fillStyle = pal.gold;
      ctx.beginPath(); ctx.arc(195, 688, 3, 0, TAU); ctx.fill();
    }
    // plunger + power gauge
    var py = 668 + plunge * 30;
    ctx.fillStyle = isDark() ? '#0a2e33' : '#0a3d43';
    ctx.fillRect(374, 668, 16, 52);
    ctx.fillStyle = '#c0392b';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(374, py, 16, 30, 3); else ctx.rect(374, py, 16, 30);
    ctx.fill();
    if (!launched && state === 'playing') {
      // gauge: soft (falls back) / drop-in / full orbit zones
      var gx = 356, gy0 = 500, gh = 160;
      ctx.fillStyle = alpha(pal.dim, 0.25);
      ctx.fillRect(gx, gy0, 8, gh);
      ctx.fillStyle = pal.gold;
      ctx.fillRect(gx, gy0 + gh * (1 - plunge), 8, gh * plunge);
      ctx.strokeStyle = pal.dim; ctx.lineWidth = 1;
      ctx.strokeRect(gx, gy0, 8, gh);
      [0.08, 0.35].forEach(function (z) {
        ctx.beginPath();
        ctx.moveTo(gx - 3, gy0 + gh * (1 - z)); ctx.lineTo(gx + 11, gy0 + gh * (1 - z));
        ctx.stroke();
      });
      ctx.font = '900 13px system-ui, sans-serif';
      ctx.fillStyle = pal.gold;
      var bob = reduced ? 0 : Math.abs(Math.sin(time * 4)) * 6;
      ctx.fillText('▲', 381, 612 - bob);
      var hint = touchUI ? 'Hold the right side, release to launch'
                         : 'Hold Space, release to launch';
      ctx.font = '800 14.5px system-ui, sans-serif';
      var hw = ctx.measureText(hint).width + 26;
      ctx.fillStyle = 'rgba(13,47,52,.82)';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(195 - hw / 2, 572, hw, 27, 13.5);
      else ctx.rect(195 - hw / 2, 572, hw, 27);
      ctx.fill();
      ctx.fillStyle = '#fff6e3';
      ctx.fillText(hint, 195, 586);
    }
    // steel ball
    if (ball.y < TH + 20) {
      ctx.fillStyle = 'rgba(0,0,0,.35)';
      ctx.beginPath(); ctx.ellipse(ball.x + 3, ball.y + 5, R, R * 0.6, 0, 0, TAU); ctx.fill();
      var sgd = ctx.createRadialGradient(ball.x - 3, ball.y - 4, 1, ball.x, ball.y, R);
      sgd.addColorStop(0, '#ffffff'); sgd.addColorStop(0.45, '#c8ced8'); sgd.addColorStop(1, '#6d7686');
      ctx.fillStyle = sgd;
      ctx.beginPath(); ctx.arc(ball.x, ball.y, R, 0, TAU); ctx.fill();
      ctx.fillStyle = alpha(pal.coral, 0.35);
      ctx.beginPath(); ctx.arc(ball.x + R * 0.3, ball.y + R * 0.35, R * 0.35, 0, TAU); ctx.fill();
    }
    // particles + floating points
    for (i = 0; i < parts.length; i++) {
      var p = parts[i];
      ctx.globalAlpha = Math.max(0, 1 - p.t / p.life);
      ctx.fillStyle = p.col;
      ctx.beginPath(); ctx.arc(p.x, p.y, 2.4, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.font = '900 15px system-ui, sans-serif';
    for (i = 0; i < floats.length; i++) {
      var fl = floats[i];
      ctx.globalAlpha = Math.max(0, 1 - fl.t / 1.1);
      ctx.fillStyle = pal.gold;
      ctx.fillText(fl.text, fl.x, fl.y);
    }
    ctx.globalAlpha = 1;
    // glass reflection
    ctx.save(); tablePath(); ctx.clip();
    ctx.globalAlpha = isDark() ? 0.05 : 0.10;
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(40, 0); ctx.lineTo(160, 0); ctx.lineTo(40, 720); ctx.lineTo(-80, 720);
    ctx.fill();
    ctx.restore();
    ctx.restore();
    updateHud();
    syncTouchPads();
  }
  function updateHud() {
    if (state === 'menu') return;
    var saveOn = launched && entered && saveT > 0;
    var key = score + '|' + ballNumber() + '|' + mult + '|' + saveOn + '|' + tilt + '|' + mode;
    if (key === hudCache) return;
    hudCache = key;
    ui.hudModeName.textContent = conf().label + (mode === 'turbo' ? ' ×1.5' : '');
    ui.hudModeSub.textContent = conf().balls + ' balls · ball save ' + conf().save + 's';
    ui.sbScore.textContent = String(score);
    ui.sbBall.textContent = ballNumber() + '/' + conf().balls;
    ui.sbMult.textContent = '×' + mult;
    ui.sbNote.textContent = tilt ? 'TILT!' : (saveOn ? '◎ BALL SAVE' : '');
    ui.sbNote.className = 'sb-note' + (tilt ? ' tilt' : '');
  }
  /* Pad touch: visibili solo su schermi touch, fantasma a riposo,
     pieni mentre il dito è giù. Il tocco resta sul canvas. */
  function syncTouchPads() {
    var show = touchUI && state === 'playing';
    ui.touchPads.classList.toggle('hidden', !show);
    if (!show) return;
    ui.padLeft.classList.toggle('active', touchL);
    ui.padRight.classList.toggle('active', touchR || pulling);
    ui.padRight.textContent = !launched ? 'HOLD TO LAUNCH ▲' : 'RIGHT FLIPPER ▶';
  }

  /* Main loop: fixed-step simulation (480 Hz), render each frame.
     Paused is truly frozen; the menu runs the autopilot backdrop. */
  var last = 0, acc = 0;
  function frame(ts) {
    requestAnimationFrame(frame);
    if (!last) last = ts;
    var dt = Math.min(0.1, (ts - last) / 1000);
    last = ts;
    if (panelT > 0) {
      panelT -= dt;
      if (panelT <= 0 && state === 'over') showOverPanel();
    }
    if (state === 'playing' || state === 'menu') {
      acc += dt;
      var h = 1 / 480, n = 0;
      while (acc >= h && n < 48) { step(h); acc -= h; n++; }
      if (n === 48) acc = 0;
    }
    draw();
  }

  /* Pointer: left/right halves are the flippers; before launch the
     right side pulls the plunger instead. */
  canvas.addEventListener('pointerdown', function (e) {
    Snd.init();
    if (state !== 'playing') return;
    if (e.pointerType === 'touch') { touchUI = true; syncTouchPads(); }
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    var right = e.clientX > window.innerWidth / 2;
    if (!launched && right) {
      pulling = true;
      pointerIds.set(e.pointerId, 'pull');
      return;
    }
    pointerIds.set(e.pointerId, right ? 'R' : 'L');
    if (right) touchR = true; else touchL = true;
  });
  function pointerEnd(e) {
    var k = pointerIds.get(e.pointerId);
    pointerIds.delete(e.pointerId);
    if (k === 'pull') pulling = false;
    if (k === 'L') touchL = Array.from(pointerIds.values()).indexOf('L') >= 0;
    if (k === 'R') touchR = Array.from(pointerIds.values()).indexOf('R') >= 0;
  }
  canvas.addEventListener('pointerup', pointerEnd);
  canvas.addEventListener('pointercancel', pointerEnd);
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  window.addEventListener('keydown', function (e) {
    if (e.code === 'KeyM') {
      Snd.init(); Snd.setMuted(!Snd.muted); syncSoundBtn();
      return;
    }
    if (e.code === 'Escape' && fsElement()) return; // Esc esce dal fullscreen, niente pausa
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (state === 'playing') pause();
      else if (state === 'paused') resume();
      return;
    }
    if (state !== 'playing') return;
    if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Space'].indexOf(e.code) >= 0) {
      e.preventDefault();
    }
    Snd.init();
    keys[e.code] = true;
    if ((e.code === 'KeyN' || e.code === 'ArrowUp') && !e.repeat) nudge();
  });
  window.addEventListener('keyup', function (e) { keys[e.code] = false; });
  window.addEventListener('blur', function () { if (state === 'playing') pause(); });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state === 'playing') pause();
  });

  /* Buttons */
  function bindMode(id, m) {
    $(id).addEventListener('click', function (e) {
      start(m);
      e.currentTarget.blur();
    });
  }
  bindMode('btn-gentle', 'gentle');
  bindMode('btn-classic', 'classic');
  bindMode('btn-turbo', 'turbo');
  ui.btnContinue.addEventListener('click', function (e) {
    var s = loadSave();
    if (s) start(s.mode, { resume: true });
    e.currentTarget.blur();
  });
  ui.btnPause.addEventListener('click', function (e) {
    e.currentTarget.blur();
    if (state === 'playing') pause(); else if (state === 'paused') resume();
  });
  // Fullscreen: pulsante rosso dentro il gioco, anche in menu.
  // Safari iPhone non ha il fullscreen degli elementi: nascosto.
  // Se la richiesta viene rifiutata (iframe senza allowfullscreen) si nasconde.
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { ui.btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) ui.btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  ui.btnFs.addEventListener('click', function (e) {
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { ui.btnFs.classList.add('hidden'); });
    } catch (err) { ui.btnFs.classList.add('hidden'); }
    e.currentTarget.blur();
  });
  ui.btnFs.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
  ui.btnSound.addEventListener('click', function (e) {
    Snd.init(); Snd.setMuted(!Snd.muted); syncSoundBtn();
    e.currentTarget.blur();
  });

  /* Screenshot/test hook: arrange(n) puts a real autopilot game on
     screen in mode n; simulate() runs whole autopilot games for
     balance numbers; state() reads the table. */
  function arrange(n) {
    var modes = ['gentle', 'classic', 'turbo'];
    var target = [1200, 2500, 1800][n] || 0;
    start(modes[n] || 'classic', { quiet: true });
    auto = true; autoRestart = true;
    autoRng = mulberry(7919 + n * 104729);
    autoPower = [0.8, 0.95, 0.85][n] || 0.9;
    autoPlunge = autoPower;
    var guard = 0;
    while (state === 'playing' && guard++ < 480 * 180) {
      step(1 / 480);
      if (score >= target && launched && entered &&
          ball.y > 230 && ball.y < 540) break;
    }
    msgT = 0;
    ui.msg.classList.add('hidden');
  }
  function simulate(m, power, maxSec) {
    start(m, { quiet: true });
    auto = true; autoRestart = false;
    autoRng = mulberry(31337 + Math.round(power * 10000) +
                       m.length * 1013904223);
    autoPower = power;
    autoPlunge = power;
    var t = 0, ballT = 0, ballTimes = [], prevBalls = ballsLeft, saves = 0;
    var prevLaunched = false;
    while (state === 'playing' && t < (maxSec || 600)) {
      step(1 / 480);
      t += 1 / 480;
      if (launched && entered) ballT += 1 / 480;
      if (ballsLeft < prevBalls) {
        ballTimes.push(+ballT.toFixed(1));
        ballT = 0;
        prevBalls = ballsLeft;
      }
      if (prevLaunched && !launched && entered === false && ballT > 0 && saveT >= conf().save - 0.01) saves++;
      prevLaunched = launched;
    }
    return {
      mode: m, power: power, score: score, seconds: +t.toFixed(1),
      ballTimes: ballTimes, over: state === 'over'
    };
  }
  window.__pinball = {
    arrange: arrange,
    start: start,
    simulate: simulate,
    launch: function (power) { if (!launched) launch(power); },
    setBall: function (x, y, vx, vy) {
      ball = { x: x, y: y, vx: vx || 0, vy: vy || 0 };
      launched = true; entered = x < 360;
    },
    step: function (seconds) {
      var n = Math.round(seconds * 480);
      for (var i = 0; i < n; i++) step(1 / 480);
    },
    state: function () {
      return {
        state: state, mode: mode, score: score, best: bests[mode],
        ballsLeft: ballsLeft, ball: ballNumber(), mult: mult,
        lanes: lanes.slice(), drops: drops.slice(),
        launched: launched, entered: entered, plunge: plunge,
        saveT: +saveT.toFixed(2), tilt: tilt, auto: auto,
        ballX: Math.round(ball.x), ballY: Math.round(ball.y),
        flipA: flips.map(function (f) { return +f.a.toFixed(2); }),
        played: +store.get('played', 0) || 0, muted: Snd.muted,
        hasSave: !!loadSave()
      };
    }
  };

  resize();
  toMenu();
  syncSoundBtn();
  requestAnimationFrame(frame);
})();
