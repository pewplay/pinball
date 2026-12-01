// ================================================================
//  PINBALL — PewPlay
//  @bg #0a0716
//  @accent #ff4fd8
//  @files art.js
//  Flipper al neon: respingenti, fionde, bersagli a caduta e corsie
//  luminose che aumentano il moltiplicatore. Tre palline.
// ================================================================
(function () {
  'use strict';
  const { clamp, sfx, store, lerp } = PP;
  const A = PP.art;

  const GAME_ID = 'pinball';
  const TW = 400, TH = 720, R = 9, G = 900;

  // segmenti fissi [x1,y1,x2,y2, rimbalzo]
  const WALLS = [];
  const seg = (a, b, c, d, e = 0.55) => WALLS.push([a, b, c, d, e]);
  // bordo esterno con cupola in alto
  seg(20, 700, 20, 170); seg(370, 700, 370, 200);                    // pareti, a destra la corsia di lancio
  seg(392, 720, 392, 140); seg(370, 668, 392, 668, 0.1);
  for (let k = 0; k < 14; k++) { const a0 = Math.PI + k / 14 * Math.PI, a1 = Math.PI + (k + 1) / 14 * Math.PI; seg(206 + Math.cos(a0) * 186, 170 + Math.sin(a0) * 150, 206 + Math.cos(a1) * 186, 170 + Math.sin(a1) * 150); }
  // guide verso i flipper
  seg(20, 560, 112, 628); seg(370, 560, 278, 628);
  // fionde (lato attivo)
  const SLINGS = [[62, 470, 100, 560, 1.4], [328, 470, 290, 560, 1.4]];
  seg(62, 470, 62, 540); seg(62, 540, 100, 560); seg(328, 470, 328, 540); seg(328, 540, 290, 560);
  // deviatore in alto a destra della corsia di lancio
  const BUMPERS = [{ x: 150, y: 210, r: 26 }, { x: 250, y: 210, r: 26 }, { x: 200, y: 290, r: 26 }];
  const LANES = [{ x: 140 }, { x: 200 }, { x: 260 }];
  const DROPS = [{ x: 40, y: 330 }, { x: 40, y: 365 }, { x: 40, y: 400 }];

  let ball, flips, score, balls, mult, lanes, drops, plunge, launched, over, lit, msg, msgT, saveT, best, nudgeT;
  let geo = {};

  function prep() {
    flips = [{ x: 112, y: 628, len: 74, dir: 1, a: 0.5, up: false }, { x: 278, y: 628, len: 74, dir: -1, a: 0.5, up: false }];
    score = 0; balls = 3; mult = 1; lanes = [0, 0, 0]; drops = [1, 1, 1]; over = false; lit = {}; msg = ''; msgT = 0; nudgeT = 0;
    best = store.get('best', 0);
    newBall();
  }
  function start() { prep(); store.set('played', store.get('played', 0) + 1); }
  function newBall() { ball = { x: 381, y: 657, vx: 0, vy: 0 }; plunge = 0; launched = false; saveT = 6; }
  function say(t) { msg = t; msgT = 1.8; }
  function add(p) { score += p * mult; }

  // ── FISICA ──────────────────────────────────────
  function collideSeg(x1, y1, x2, y2, e, kick) {
    const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
    let t = ((ball.x - x1) * dx + (ball.y - y1) * dy) / L2; t = clamp(t, 0, 1);
    const px = x1 + t * dx, py = y1 + t * dy, ox = ball.x - px, oy = ball.y - py, d = Math.hypot(ox, oy);
    if (d >= R || d === 0) return false;
    const nx = ox / d, ny = oy / d;
    ball.x = px + nx * R; ball.y = py + ny * R;
    const vn = ball.vx * nx + ball.vy * ny;
    if (vn < 0) { ball.vx -= (1 + e) * vn * nx; ball.vy -= (1 + e) * vn * ny; if (kick) { ball.vx += nx * kick * 300; ball.vy += ny * kick * 300; } }
    return vn < -40;
  }
  function flipperSeg(f) {
    const ang = f.dir > 0 ? f.a : Math.PI - f.a;
    return [f.x, f.y, f.x + Math.cos(ang) * f.len, f.y + Math.sin(ang) * f.len];
  }
  function step(dt) {
    // guida curva in cima alla corsia di lancio: la pallina piega verso sinistra
    if (ball.x > 360 && ball.y < 175 && ball.vy < 0) { const sp = Math.hypot(ball.vx, ball.vy); ball.vx = -sp * 0.75; ball.vy = -sp * 0.66; }
    ball.vy += G * dt;
    ball.x += ball.vx * dt; ball.y += ball.vy * dt;
    for (const w of WALLS) if (collideSeg(w[0], w[1], w[2], w[3], w[4])) sfx.tone(220, 0.02, 'triangle', 0.03);
    for (const s of SLINGS) if (collideSeg(s[0], s[1], s[2], s[3], 0.4, 1.4 / 1)) { add(10); sfx.tone(520, 0.05, 'square', 0.05); lit['s' + s[0]] = 0.15; }
    for (const b of BUMPERS) {
      const dx = ball.x - b.x, dy = ball.y - b.y, d = Math.hypot(dx, dy);
      if (d < b.r + R) {
        const nx = dx / d, ny = dy / d; ball.x = b.x + nx * (b.r + R); ball.y = b.y + ny * (b.r + R);
        const vn = ball.vx * nx + ball.vy * ny; ball.vx -= 2 * vn * nx; ball.vy -= 2 * vn * ny;
        ball.vx += nx * 260; ball.vy += ny * 260;
        add(100); lit[`b${b.x}${b.y}`] = 0.2; sfx.tone(660 + b.x, 0.08, 'square', 0.06); PP.shake = 2;
      }
    }
    // flipper: segmento che ruota, con spinta dalla velocità angolare
    for (const f of flips) {
      const [x1, y1, x2, y2] = flipperSeg(f);
      const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
      let t = clamp(((ball.x - x1) * dx + (ball.y - y1) * dy) / L2, 0, 1);
      const rad = lerp(7, 4, t);
      const px = x1 + t * dx, py = y1 + t * dy, ox = ball.x - px, oy = ball.y - py, d = Math.hypot(ox, oy);
      if (d < R + rad && d > 0) {
        const nx = ox / d, ny = oy / d;
        ball.x = px + nx * (R + rad); ball.y = py + ny * (R + rad);
        // velocità della superficie del flipper nel punto di contatto
        const w = f.w || 0, r = t * f.len, th = f.dir > 0 ? f.a : Math.PI - f.a, dth = f.dir > 0 ? w : -w;
        const sx = -Math.sin(th) * r * dth, sy = Math.cos(th) * r * dth;
        const rvx = ball.vx - sx, rvy = ball.vy - sy, vn = rvx * nx + rvy * ny;
        if (vn < 0) { ball.vx -= 1.25 * vn * nx; ball.vy -= 1.25 * vn * ny; }
      }
    }
    // bersagli a caduta
    DROPS.forEach((t, i) => { if (drops[i] && ball.x - R < t.x + 8 && Math.abs(ball.y - t.y) < 16 && ball.vx < 0) { drops[i] = 0; ball.vx = Math.abs(ball.vx) * 0.6; add(250); sfx.tone(880, 0.08, 'triangle', 0.08); if (!drops.some(Boolean)) { mult = Math.min(5, mult + 1); add(2000); say(`Targets cleared · x${mult}`); setTimeout(() => { drops = [1, 1, 1]; }, 1500); } } });
    // corsie in alto
    LANES.forEach((l, i) => { if (Math.abs(ball.x - l.x) < 12 && ball.y < 120 && ball.y > 90 && !lanes[i]) { lanes[i] = 1; add(50); sfx.tone(990, 0.06, 'sine', 0.07); if (lanes.every(Boolean)) { lanes = [0, 0, 0]; mult = Math.min(5, mult + 1); add(1000); say(`Lanes complete · x${mult}`); } } });
    const sp = Math.hypot(ball.vx, ball.vy); if (sp > 1400) { ball.vx *= 1400 / sp; ball.vy *= 1400 / sp; }
  }

  function update(dt) {
    if (!ball || over) return;
    dt = Math.min(dt, 1 / 30);
    for (const k in lit) { lit[k] -= dt; if (lit[k] <= 0) delete lit[k]; }
    msgT -= dt; nudgeT -= dt;
    const L = PP.keys.ArrowLeft || PP.keys.KeyZ || PP.keys.ShiftLeft || touchL || autoL, Rr = PP.keys.ArrowRight || PP.keys.Slash || PP.keys.ShiftRight || touchR || autoR;
    [L, Rr].forEach((on, i) => {
      const f = flips[i], target = on ? -0.45 : 0.5, prev = f.a;
      if (on && !f.up) sfx.tone(160, 0.04, 'square', 0.05);
      f.up = on;
      f.a = on ? Math.max(target, f.a - dt * 18) : Math.min(target, f.a + dt * 12);
      f.w = (f.a - prev) / dt;
    });
    if (!launched) {
      if (auto) { plunge += dt; if (plunge >= 0.8) { ball.vy = -1700; launched = true; plunge = 0; } }
      else if (PP.keys.Space || PP.keys.ArrowDown || pulling) plunge = Math.min(1, plunge + dt * 1.4);
      else if (plunge > 0) { ball.vy = -1250 - plunge * 700; launched = true; sfx.noise(0.2, 0.08, 800); plunge = 0; }
      return;
    }
    saveT -= dt;
    if (ball.x > 370 && ball.y > 640 && Math.abs(ball.vy) < 60) { ball.x = 381; ball.y = 657; ball.vx = ball.vy = 0; launched = false; return; }
    const n = 8;
    for (let k = 0; k < n; k++) step(dt / n);
    if (auto) { autoL = ball.x < 200 && ball.y > 560 && ball.vy > 0; autoR = ball.x >= 200 && ball.y > 560 && ball.vy > 0; }
    if (ball.y > TH + 20) {
      if (saveT > 0 && !auto) { say('Ball saved!'); newBall(); return; }
      balls--; mult = 1;
      sfx.tone(300, 0.5, 'sawtooth', 0.06, 80);
      if (balls <= 0 && !auto) return end();
      if (auto) balls = 3;
      say(`${balls} ball${balls === 1 ? '' : 's'} left`);
      newBall();
    }
  }
  function nudge() {
    if (nudgeT > 0 || !launched) return;
    nudgeT = 1.2; ball.vx += (Math.random() - 0.5) * 220; ball.vy -= 120; PP.shake = 6; sfx.noise(0.1, 0.06, 300);
  }
  function end() {
    over = true;
    const rec = score > best; if (rec) store.set('best', score);
    PP.game.overDelay = 600;
    PP.result({ title: 'Game over', score, record: rec && best > 0, best: Math.max(best, score) });
  }

  // ── DISEGNO ─────────────────────────────────────
  function layout() { const W = PP.W, H = PP.H, s = Math.min(W / (TW + 20), (H - 6) / TH); geo = { W, H, s, x0: (W - TW * s) / 2, y0: (H - TH * s) / 2 + 3 }; }
  function neon(ctx, path, col, w) {
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = A.alpha(col, 0.25); ctx.lineWidth = w * 3.5; path(); ctx.stroke();
    ctx.strokeStyle = col; ctx.lineWidth = w; path(); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = w * 0.35; path(); ctx.stroke();
    ctx.restore();
  }
  function draw(ctx, W, H) {
    if (!ball) prep();
    layout();
    ctx.fillStyle = '#05030b'; ctx.fillRect(0, 0, W, H);
    const s = geo.s;
    ctx.save(); ctx.translate(geo.x0, geo.y0); ctx.scale(s, s);
    // piano di gioco: legno scuro laccato con illustrazione astratta
    ctx.save(); ctx.beginPath(); ctx.moveTo(20, 720); ctx.lineTo(20, 170); ctx.ellipse(206, 170, 186, 150, 0, Math.PI, 0); ctx.lineTo(392, 720); ctx.closePath(); ctx.clip();
    const g = ctx.createLinearGradient(0, 0, 0, TH); g.addColorStop(0, '#1b0f3a'); g.addColorStop(0.6, '#2a0f40'); g.addColorStop(1, '#120820');
    ctx.fillStyle = g; ctx.fillRect(0, 0, TW, TH);
    ctx.globalAlpha = 0.25; ctx.fillStyle = A.pat(ctx, 'clouds', { seed: 77, scale: 1.5 }); ctx.fillRect(0, 0, TW, TH); ctx.globalAlpha = 1;
    // raggi luminosi e stella dietro i respingenti
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 12; k++) { const a = k / 12 * Math.PI * 2 + PP.time * 0.1; ctx.fillStyle = 'rgba(255,79,216,.05)'; ctx.beginPath(); ctx.moveTo(200, 250); ctx.lineTo(200 + Math.cos(a) * 300, 250 + Math.sin(a) * 300); ctx.lineTo(200 + Math.cos(a + 0.15) * 300, 250 + Math.sin(a + 0.15) * 300); ctx.fill(); }
    ctx.restore();
    ctx.font = `900 34px ${PP.FONT}`; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(255,79,216,.18)'; ctx.fillText('NEON', 200, 440); ctx.fillText('NIGHTS', 200, 476);
    // freccette luminose di moltiplicatore
    for (let k = 1; k <= 5; k++) { const on = mult >= k; ctx.fillStyle = on ? '#ffd23f' : 'rgba(255,210,63,.15)'; ctx.beginPath(); ctx.moveTo(150 + k * 17, 520); ctx.lineTo(158 + k * 17, 508); ctx.lineTo(166 + k * 17, 520); ctx.fill(); }
    PP.text(`x${mult}`, 200, 540, 13, mult > 1 ? '#ffd23f' : 'rgba(255,210,63,.3)', 'center', 900);
    ctx.restore();
    // pareti al neon
    neon(ctx, () => { ctx.beginPath(); ctx.moveTo(20, 700); ctx.lineTo(20, 170); ctx.ellipse(206, 170, 186, 150, 0, Math.PI, 0); ctx.lineTo(392, 720); }, '#5fd0ff', 2.5);
    neon(ctx, () => { ctx.beginPath(); ctx.moveTo(370, 700); ctx.lineTo(370, 200); }, '#5fd0ff', 2);
    neon(ctx, () => { ctx.beginPath(); ctx.moveTo(20, 560); ctx.lineTo(112, 628); ctx.moveTo(370, 560); ctx.lineTo(278, 628); }, '#5fd0ff', 2.5);
    // fionde
    for (const sl of [[62, 470, 62, 540, 100, 560], [328, 470, 328, 540, 290, 560]]) {
      ctx.fillStyle = lit['s' + sl[0]] ? 'rgba(255,79,216,.6)' : 'rgba(255,79,216,.18)';
      ctx.beginPath(); ctx.moveTo(sl[0], sl[1]); ctx.lineTo(sl[2], sl[3]); ctx.lineTo(sl[4], sl[5]); ctx.closePath(); ctx.fill();
      neon(ctx, () => { ctx.beginPath(); ctx.moveTo(sl[0], sl[1]); ctx.lineTo(sl[2], sl[3]); ctx.lineTo(sl[4], sl[5]); ctx.closePath(); }, '#ff4fd8', 2);
    }
    // corsie in alto
    LANES.forEach((l, i) => { ctx.strokeStyle = 'rgba(95,208,255,.5)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(l.x - 18, 80); ctx.lineTo(l.x - 18, 120); ctx.moveTo(l.x + 18, 80); ctx.lineTo(l.x + 18, 120); ctx.stroke(); if (lanes[i]) A.glow(ctx, l.x, 104, 20, '#ffd23f', 0.8); ctx.fillStyle = lanes[i] ? '#ffd23f' : 'rgba(255,210,63,.25)'; ctx.beginPath(); ctx.arc(l.x, 104, 5, 0, 7); ctx.fill(); });
    // bersagli a caduta
    DROPS.forEach((t, i) => { if (!drops[i]) { ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.fillRect(t.x - 2, t.y - 12, 6, 24); return; } const gg = ctx.createLinearGradient(t.x, 0, t.x + 10, 0); gg.addColorStop(0, '#ffd23f'); gg.addColorStop(1, '#b37a00'); ctx.fillStyle = gg; ctx.fillRect(t.x - 2, t.y - 12, 10, 24); A.glow(ctx, t.x + 3, t.y, 16, '#ffd23f', 0.3); });
    // respingenti
    for (const b of BUMPERS) {
      const on = lit[`b${b.x}${b.y}`];
      A.glow(ctx, b.x, b.y, b.r * (on ? 2.6 : 1.8), '#ff4fd8', on ? 0.8 : 0.35);
      A.disc(ctx, b.x, b.y, b.r, on ? '#ff9ae8' : '#c02a9a', { depth: 6 });
      A.disc(ctx, b.x, b.y - 2, b.r * 0.6, '#f5f0ff', { depth: 3 });
      PP.text('100', b.x, b.y - 2, 10, '#c02a9a', 'center', 900);
    }
    // flipper
    for (const f of flips) {
      const [x1, y1, x2, y2] = flipperSeg(f);
      ctx.save(); ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(0,0,0,.4)'; ctx.lineWidth = 15; ctx.beginPath(); ctx.moveTo(x1 + 3, y1 + 5); ctx.lineTo(x2 + 3, y2 + 5); ctx.stroke();
      ctx.strokeStyle = '#f4f1ea'; ctx.lineWidth = 14; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.strokeStyle = '#ff4fd8'; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.restore();
      A.ball(ctx, x1, y1, 7, '#c0c6d0');
    }
    // stantuffo di lancio
    const py = 668 + plunge * 30;
    ctx.fillStyle = '#3a2a4a'; ctx.fillRect(374, 668, 16, 52);
    A.panel(ctx, 374, py, 16, 30, 3, '#c0392b', { depth: 2 });
    if (!launched) PP.text('▲', 381, 612 - Math.abs(Math.sin(PP.time * 4)) * 6, 12, '#ffd23f', 'center', 900);
    // pallina d'acciaio con riflesso
    if (ball.y < TH + 20) { A.shadow(ctx, ball.x + 3, ball.y + 5, R, R * 0.6, 0.4); A.ball(ctx, ball.x, ball.y, R, '#c8ced8', { light: 0.7 }); ctx.fillStyle = 'rgba(255,120,230,.35)'; ctx.beginPath(); ctx.arc(ball.x + R * 0.3, ball.y + R * 0.35, R * 0.35, 0, 7); ctx.fill(); }
    // vetro: riflesso diagonale
    ctx.save(); ctx.beginPath(); ctx.moveTo(20, 720); ctx.lineTo(20, 170); ctx.ellipse(206, 170, 186, 150, 0, Math.PI, 0); ctx.lineTo(392, 720); ctx.closePath(); ctx.clip(); ctx.globalAlpha = 0.05; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(40, 0); ctx.lineTo(160, 0); ctx.lineTo(40, 720); ctx.lineTo(-80, 720); ctx.fill(); ctx.restore();
    ctx.restore();
    PP.drawFx();
    // tabellone
    PP.text(`${score}`, 14, 28, 24, '#fff', 'left', 900);
    PP.text(`ball ${Math.min(3, 4 - balls)}/3 · best ${Math.max(best || 0, score)}`, 14, 49, 11.5, 'rgba(255,255,255,.7)', 'left', 650);
    if (msgT > 0) PP.text(msg, W / 2, geo.y0 + 380 * s, 20, '#ffd23f', 'center', 900);
    if (!launched && !auto && PP.state === 'playing') PP.text(touchUI ? 'Hold the right side to pull, release to launch' : 'Hold Space to pull the plunger', W / 2, geo.y0 + 600 * s, 12, 'rgba(255,255,255,.75)', 'center', 700);
  }

  // ── INPUT ───────────────────────────────────────
  let touchL = false, touchR = false, pulling = false, touchUI = false, auto = false, autoL = false, autoR = false;
  const ids = new Map();
  function pointerDown(p) {
    if (!ball) return;
    if (p.type === 'touch') touchUI = true;
    const right = p.x > PP.W / 2;
    if (!launched && right) { pulling = true; ids.set(p.id, 'pull'); return; }
    ids.set(p.id, right ? 'R' : 'L');
    if (right) touchR = true; else touchL = true;
  }
  function pointerUp(p) {
    const k = ids.get(p.id); ids.delete(p.id);
    if (k === 'pull') pulling = false;
    if (k === 'L') touchL = [...ids.values()].includes('L');
    if (k === 'R') touchR = [...ids.values()].includes('R');
  }
  function keyDown(code) { if (code === 'KeyN' || code === 'ArrowUp') nudge(); }

  function demo(n) {
    start(); auto = true;
    score = [0, 12450, 48200, 1800][n]; mult = [1, 2, 4, 1][n]; lanes = [[0, 0, 0], [1, 0, 1], [1, 1, 0], [0, 0, 0]][n]; drops = [[1, 1, 1], [1, 0, 1], [0, 0, 1], [1, 1, 1]][n];
    if (n === 1) { ball = { x: 230, y: 330, vx: -200, vy: -300 }; launched = true; }
    if (n === 2) { ball = { x: 160, y: 590, vx: 80, vy: 200 }; launched = true; }
  }
  const _start = start;

  function icon(c, S) {
    c.fillStyle = '#1b0f3a'; c.fillRect(0, 0, S, S);
    A.glow(c, S / 2, S * 0.35, S * 0.6, '#ff4fd8', 0.3);
    const k = S / 260;
    c.save(); c.scale(k, k);
    for (const [x, y] of [[80, 90], [180, 90], [130, 160]]) { A.glow(c, x, y, 60, '#ff4fd8', 0.4); A.disc(c, x, y, 30, '#c02a9a', { depth: 6 }); A.disc(c, x, y - 2, 18, '#f5f0ff', { depth: 3 }); }
    c.lineCap = 'round'; c.strokeStyle = '#f4f1ea'; c.lineWidth = 16; c.beginPath(); c.moveTo(40, 225); c.lineTo(110, 205); c.moveTo(220, 225); c.lineTo(150, 205); c.stroke();
    c.strokeStyle = '#ff4fd8'; c.lineWidth = 7; c.stroke();
    A.ball(c, 130, 200, 14, '#c8ced8', { light: 0.7 });
    c.restore();
  }

  PP.run({
    id: GAME_ID,
    title: 'Pinball',
    intro: 'A neon pinball table with bumpers, slingshots, drop targets and lit lanes.\nLight all three top lanes or knock down every target to raise the multiplier.',
    stats: () => [{ label: 'Best', value: store.get('best', 0), hi: true }, { label: 'Games', value: store.get('played', 0) }],
    pauseText: () => `${score} points · x${mult}`,
    start() { auto = false; autoL = autoR = false; _start(); }, update, draw, pointerDown, pointerUp, keyDown, demo, icon,
  });
})();
