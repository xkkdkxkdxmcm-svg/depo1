/* Tank Arena - oyun motoru (harita, fizik, simulasyon, render) */
window.Engine = (function () {
  'use strict';

  var TAU = Math.PI * 2;
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function angLerp(a, b, t) {
    var d = ((b - a + Math.PI) % TAU + TAU) % TAU - Math.PI;
    return a + d * t;
  }
  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function rr(g, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  /* ---------------- SABITLER ---------------- */
  var MAPW = 1800, MAPH = 1800, WT = 46;
  var TANK_R = 25;
  var SPEED = 195, ACCEL = 9, TURN = 8.5, TURRET = 5.6;
  var FIRE_CD = 0.78, BSPEED = 900, BDMG = 25, BLIFE = 2.6;
  var RESPAWN = 3, INV = 1.6;
  var COLORS = [
    { main: '#5e7a3e', light: '#8eae68', dark: '#3a4d27', glow: '#a8d873' },
    { main: '#8a4038', light: '#c4705f', dark: '#54241e', glow: '#e08a6a' }
  ];

  /* ---------------- HARITA ---------------- */
  function rectDist(r, cx, cy) {
    var nx = clamp(cx, r.x, r.x + r.w), ny = clamp(cy, r.y, r.y + r.h);
    return Math.hypot(cx - nx, cy - ny);
  }
  function overlap(a, b, pad) {
    return a.x - pad < b.x + b.w && a.x + a.w + pad > b.x &&
           a.y - pad < b.y + b.h && a.y + a.h + pad > b.y;
  }
  function buildMap(seed) {
    var rand = rng(seed);
    var walls = [
      { x: 0, y: 0, w: MAPW, h: WT },
      { x: 0, y: MAPH - WT, w: MAPW, h: WT },
      { x: 0, y: 0, w: WT, h: MAPH },
      { x: MAPW - WT, y: 0, w: WT, h: MAPH }
    ];
    var spawns = [{ x: 230, y: MAPH / 2 }, { x: MAPW - 230, y: MAPH / 2 }];
    var clear = function (r) {
      for (var i = 0; i < spawns.length; i++) if (rectDist(r, spawns[i].x, spawns[i].y) < 235) return false;
      for (var j = 0; j < walls.length; j++) if (overlap(r, walls[j], 66)) return false;
      return true;
    };
    var pairs = 0, tries = 0;
    while (pairs < 11 && tries < 500) {
      tries++;
      var w = 78 + rand() * 122, h = 78 + rand() * 122;
      var minX = WT + 90, maxX = MAPW / 2 - 80 - w;
      var minY = WT + 90, maxY = MAPH - WT - 90 - h;
      if (maxX <= minX || maxY <= minY) continue;
      var r = {
        x: Math.round(minX + rand() * (maxX - minX)),
        y: Math.round(minY + rand() * (maxY - minY)),
        w: Math.round(w), h: Math.round(h)
      };
      if (!clear(r)) continue;
      walls.push(r);
      walls.push({ x: MAPW - r.x - r.w, y: r.y, w: r.w, h: r.h });
      pairs++;
    }
    return { w: MAPW, h: MAPH, walls: walls, spawns: spawns };
  }

  function pointInWalls(walls, x, y) {
    for (var i = 0; i < walls.length; i++) {
      var w = walls[i];
      if (x >= w.x && x <= w.x + w.w && y >= w.y && y <= w.y + w.h) return true;
    }
    return false;
  }
  function hasLOS(map, x1, y1, x2, y2) {
    var d = Math.hypot(x2 - x1, y2 - y1), n = Math.ceil(d / 26);
    for (var i = 1; i < n; i++) {
      var t = i / n;
      if (pointInWalls(map.walls, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t)) return false;
    }
    return true;
  }
  function pushOutWalls(p, radius, walls) {
    for (var i = 0; i < walls.length; i++) {
      var w = walls[i];
      var nx = clamp(p.x, w.x, w.x + w.w), ny = clamp(p.y, w.y, w.y + w.h);
      var dx = p.x - nx, dy = p.y - ny, d2 = dx * dx + dy * dy;
      if (d2 < radius * radius) {
        var d = Math.sqrt(d2);
        if (d < 0.0001) {
          var l = p.x - w.x, r = w.x + w.w - p.x, t = p.y - w.y, b = w.y + w.h - p.y;
          var m = Math.min(l, r, t, b);
          if (m === l) p.x = w.x - radius;
          else if (m === r) p.x = w.x + w.w + radius;
          else if (m === t) p.y = w.y - radius;
          else p.y = w.y + w.h + radius;
        } else {
          var k = (radius - d) / d;
          p.x += dx * k; p.y += dy * k;
        }
      }
    }
  }

  /* ---------------- SIMULASYON ---------------- */
  function makePlayer(id, sp) {
    var a = id === 0 ? 0 : Math.PI;
    return {
      id: id, x: sp.x, y: sp.y, hull: a, turret: a, vx: 0, vy: 0,
      hp: 100, alive: true, respawn: 0, reload: 0, recoil: 0, inv: INV, kills: 0,
      input: { mx: 0, my: 0, ax: 0, ay: 0, fire: false }
    };
  }

  function fire(sim, p) {
    var a = p.turret + (Math.random() - 0.5) * 0.025;
    var mx = p.x + Math.cos(a) * 46, my = p.y + Math.sin(a) * 46;
    sim.bullets.push({
      id: sim.nextId++, x: mx, y: my,
      vx: Math.cos(a) * BSPEED, vy: Math.sin(a) * BSPEED,
      owner: p.id, life: BLIFE
    });
    p.recoil = 1;
    sim.events.push({ t: 'shot', x: mx, y: my, a: a, o: p.id });
  }

  function killPlayer(sim, p, by) {
    p.alive = false; p.hp = 0; p.respawn = RESPAWN; p.vx = 0; p.vy = 0;
    sim.events.push({ t: 'boom', x: p.x, y: p.y, s: 1 });
    if (by >= 0 && sim.players[by]) sim.players[by].kills++;
  }

  function respawn(p, map) {
    var sp = map.spawns[p.id];
    p.x = sp.x; p.y = sp.y; p.hp = 100; p.alive = true;
    p.hull = p.id === 0 ? 0 : Math.PI;
    p.turret = p.hull; p.vx = 0; p.vy = 0; p.inv = INV; p.reload = 0.3;
  }

  function stepTank(sim, p, dt) {
    if (!p.alive) {
      p.respawn -= dt;
      if (p.respawn <= 0) respawn(p, sim.map);
      return;
    }
    p.inv = Math.max(0, p.inv - dt);
    p.recoil = Math.max(0, p.recoil - dt * 5);
    p.reload = Math.max(0, p.reload - dt);

    var inp = p.input;
    var mag = Math.hypot(inp.mx, inp.my);
    var tvx = 0, tvy = 0;
    if (mag > 0.12) {
      var k = Math.min(1, mag) / mag;
      tvx = inp.mx * k * SPEED; tvy = inp.my * k * SPEED;
    }
    var a = 1 - Math.exp(-ACCEL * dt);
    p.vx = lerp(p.vx, tvx, a); p.vy = lerp(p.vy, tvy, a);
    p.x += p.vx * dt; p.y += p.vy * dt;

    var sp = Math.hypot(p.vx, p.vy);
    if (sp > 25) {
      p.hull = angLerp(p.hull, Math.atan2(p.vy, p.vx), Math.min(1, TURN * dt * Math.min(1, sp / SPEED)));
    }
    if (Math.hypot(inp.ax, inp.ay) > 0.15) {
      p.turret = angLerp(p.turret, Math.atan2(inp.ay, inp.ax), Math.min(1, TURRET * dt));
    }
    pushOutWalls(p, TANK_R, sim.map.walls);
    p.x = clamp(p.x, TANK_R, MAPW - TANK_R);
    p.y = clamp(p.y, TANK_R, MAPH - TANK_R);

    if (inp.fire && p.reload <= 0) { fire(sim, p); p.reload = FIRE_CD; }
  }

  function stepBullet(sim, b, dt) {
    b.life -= dt;
    if (b.life <= 0) return true;
    var dist = Math.hypot(b.vx, b.vy) * dt;
    var n = Math.max(1, Math.ceil(dist / 9));
    for (var s = 0; s < n; s++) {
      b.x += b.vx * dt / n; b.y += b.vy * dt / n;
      if (b.x < 4 || b.y < 4 || b.x > MAPW - 4 || b.y > MAPH - 4) {
        sim.events.push({ t: 'wall', x: b.x, y: b.y });
        return true;
      }
      if (pointInWalls(sim.map.walls, b.x, b.y)) {
        sim.events.push({ t: 'wall', x: b.x, y: b.y });
        return true;
      }
      for (var i = 0; i < sim.players.length; i++) {
        var p = sim.players[i];
        if (p.id === b.owner || !p.alive) continue;
        if (Math.hypot(p.x - b.x, p.y - b.y) < TANK_R) {
          if (p.inv > 0) { sim.events.push({ t: 'wall', x: b.x, y: b.y }); return true; }
          p.hp -= BDMG;
          sim.events.push({ t: 'hit', x: b.x, y: b.y, o: b.owner });
          if (p.hp <= 0) killPlayer(sim, p, b.owner);
          return true;
        }
      }
    }
    return false;
  }

  function botThink(sim, p, enemy, dt) {
    if (!p.alive || !enemy.alive) {
      p.input.mx = 0; p.input.my = 0; p.input.fire = false;
      return;
    }
    var dx = enemy.x - p.x, dy = enemy.y - p.y;
    var d = Math.hypot(dx, dy) || 1;
    var ux = dx / d, uy = dy / d;
    var mx = 0, my = 0;
    if (d > 520) { mx = ux; my = uy; }
    else if (d < 300) { mx = -ux; my = -uy; }
    else { mx = -uy * 0.95; my = ux * 0.95; }
    var probeX = p.x + mx * 110, probeY = p.y + my * 110;
    if (pointInWalls(sim.map.walls, probeX, probeY)) {
      var t2 = mx; mx = -my; my = t2;
    }
    var lead = d / BSPEED;
    var tx = enemy.x + enemy.vx * lead, ty = enemy.y + enemy.vy * lead;
    var aim = Math.atan2(ty - p.y, tx - p.x) + Math.sin(sim.time * 2.1) * 0.05;
    var err = Math.abs(((aim - p.turret + Math.PI) % TAU + TAU) % TAU - Math.PI);
    p.input.mx = mx; p.input.my = my;
    p.input.ax = Math.cos(aim); p.input.ay = Math.sin(aim);
    p.input.fire = (d < 1000 && err < 0.14 && hasLOS(sim.map, p.x, p.y, enemy.x, enemy.y));
  }

  function createSim(seed, opts) {
    opts = opts || {};
    var map = buildMap(seed);
    var players = [makePlayer(0, map.spawns[0]), makePlayer(1, map.spawns[1])];
    var sim = {
      seed: seed, map: map, players: players, bullets: [], nextId: 1,
      time: 0, events: [], bot: !!opts.bot,
      setInput: function (pid, inp) {
        var p = players[pid];
        if (!p || !inp) return;
        p.input.mx = +inp.mx || 0; p.input.my = +inp.my || 0;
        p.input.ax = +inp.ax || 0; p.input.ay = +inp.ay || 0;
        p.input.fire = !!inp.fire;
      },
      update: function (dt) {
        dt = Math.min(dt, 0.045);
        this.time += dt;
        if (this.bot) botThink(this, players[1], players[0], dt);
        for (var i = 0; i < players.length; i++) stepTank(this, players[i], dt);
        var A = players[0], B = players[1];
        if (A.alive && B.alive) {
          var ddx = B.x - A.x, ddy = B.y - A.y, dd = Math.hypot(ddx, ddy);
          var minD = TANK_R * 2;
          if (dd < minD && dd > 0.001) {
            var push = (minD - dd) / 2, nx = ddx / dd, ny = ddy / dd;
            A.x -= nx * push; A.y -= ny * push;
            B.x += nx * push; B.y += ny * push;
            pushOutWalls(A, TANK_R, this.map.walls);
            pushOutWalls(B, TANK_R, this.map.walls);
          }
        }
        for (var j = this.bullets.length - 1; j >= 0; j--) {
          if (stepBullet(this, this.bullets[j], dt)) this.bullets.splice(j, 1);
        }
        if (this.bullets.length > 40) this.bullets.splice(0, this.bullets.length - 40);
        if (this.events.length > 60) this.events.splice(0, this.events.length - 60);
      },
      drainEvents: function () {
        var e = this.events; this.events = []; return e;
      }
    };
    return sim;
  }

  function r1(v) { return Math.round(v * 10) / 10; }
  function r100(v) { return Math.round(v * 100) / 100; }

  function snapshot(sim) {
    return {
      t: Math.round(sim.time * 1000),
      p: sim.players.map(function (p) {
        return [r1(p.x), r1(p.y), r100(p.hull), r100(p.turret), Math.round(p.hp),
                p.alive ? 1 : 0, r100(p.recoil), p.kills, r100(p.inv)];
      }),
      b: sim.bullets.map(function (b) {
        return [b.id, Math.round(b.x), Math.round(b.y), r100(Math.atan2(b.vy, b.vx))];
      })
    };
  }

  /* ---------------- RENDER ---------------- */
  var MAP_PAD = 340;
  function buildMapCanvas(map) {
    var c = document.createElement('canvas');
    c.width = MAPW + MAP_PAD * 2; c.height = MAPH + MAP_PAD * 2;
    var g = c.getContext('2d');
    g.save();
    g.translate(MAP_PAD, MAP_PAD);
    g.fillStyle = '#161b12';
    g.fillRect(-MAP_PAD, -MAP_PAD, MAPW + MAP_PAD * 2, MAPH + MAP_PAD * 2);
    var rand = rng(99117);
    for (var i = 0; i < 2600; i++) {
      var x = -MAP_PAD + rand() * (MAPW + MAP_PAD * 2), y = -MAP_PAD + rand() * (MAPH + MAP_PAD * 2), s = 5 + rand() * 20;
      var v = rand();
      g.fillStyle = v > 0.5 ? 'rgba(92,108,74,' + (0.028 + rand() * 0.05).toFixed(3) + ')'
                            : 'rgba(6,9,5,' + (0.04 + rand() * 0.08).toFixed(3) + ')';
      g.beginPath(); g.ellipse(x, y, s, s * (0.55 + rand() * 0.6), rand() * TAU, 0, TAU); g.fill();
    }
    for (var d = 0; d < 5200; d++) {
      var dx = -MAP_PAD + rand() * (MAPW + MAP_PAD * 2), dy = -MAP_PAD + rand() * (MAPH + MAP_PAD * 2), dr = 0.8 + rand() * 2.2;
      g.fillStyle = rand() > 0.5 ? 'rgba(150,168,120,' + (0.05 + rand() * 0.08).toFixed(3) + ')'
                                 : 'rgba(0,0,0,' + (0.08 + rand() * 0.12).toFixed(3) + ')';
      g.beginPath(); g.arc(dx, dy, dr, 0, TAU); g.fill();
    }
    g.strokeStyle = 'rgba(255,255,255,0.022)'; g.lineWidth = 2;
    for (var k = -MAP_PAD; k <= MAPW + MAP_PAD; k += 90) {
      g.beginPath(); g.moveTo(k, -MAP_PAD); g.lineTo(k, MAPH + MAP_PAD); g.stroke();
      g.beginPath(); g.moveTo(-MAP_PAD, k); g.lineTo(MAPW + MAP_PAD, k); g.stroke();
    }
    for (var w = 0; w < map.walls.length; w++) drawWall(g, map.walls[w]);
    g.restore();
    return c;
  }

  function drawWall(g, w) {
    g.save();
    g.fillStyle = 'rgba(0,0,0,0.6)';
    rr(g, w.x + 9, w.y + 14, w.w, w.h, 9); g.fill();
    g.fillStyle = '#252c20';
    rr(g, w.x, w.y + 6, w.w, w.h, 9); g.fill();
    var grd = g.createLinearGradient(w.x, w.y, w.x + w.w * 0.55, w.y + w.h);
    grd.addColorStop(0, '#8b9679'); grd.addColorStop(0.42, '#6d785d'); grd.addColorStop(1, '#4e5843');
    g.fillStyle = grd; rr(g, w.x, w.y, w.w, w.h - 6, 9); g.fill();
    g.fillStyle = 'rgba(0,0,0,0.13)';
    rr(g, w.x + 9, w.y + 9, w.w - 18, w.h - 24, 6); g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 2.5;
    rr(g, w.x, w.y, w.w, w.h - 6, 9); g.stroke();
    g.strokeStyle = 'rgba(226,240,200,0.34)'; g.lineWidth = 2.5;
    g.beginPath();
    g.moveTo(w.x + 9, w.y + w.h - 16);
    g.lineTo(w.x + 9, w.y + 9);
    g.lineTo(w.x + w.w - 9, w.y + 9);
    g.stroke();
    g.strokeStyle = 'rgba(0,0,0,0.35)';
    g.beginPath();
    g.moveTo(w.x + w.w - 9, w.y + 9);
    g.lineTo(w.x + w.w - 9, w.y + w.h - 16);
    g.lineTo(w.x + 9, w.y + w.h - 16);
    g.stroke();
    g.fillStyle = 'rgba(0,0,0,0.34)';
    var pads = [[w.x + 17, w.y + 17], [w.x + w.w - 17, w.y + 17],
                [w.x + 17, w.y + w.h - 23], [w.x + w.w - 17, w.y + w.h - 23]];
    for (var i = 0; i < pads.length; i++) {
      g.beginPath(); g.arc(pads[i][0], pads[i][1], 3.6, 0, TAU); g.fill();
      g.beginPath(); g.arc(pads[i][0] - 0.7, pads[i][1] - 0.7, 1.5, 0, TAU);
      g.fillStyle = 'rgba(255,255,255,0.22)'; g.fill();
      g.fillStyle = 'rgba(0,0,0,0.34)';
    }
    g.restore();
  }

  function createRenderer(canvas) {
    var ctx = canvas.getContext('2d');
    var W = 360, H = 640, DPR = 1;
    var mapImg = null;
    var cam = { x: 900, y: 900, s: 0.8 };
    var shake = 0, flash = 0;
    var fx = [];

    function resize() {
      DPR = Math.min(2, window.devicePixelRatio || 1);
      W = window.innerWidth; H = window.innerHeight;
      canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
      canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    }
    window.addEventListener('resize', resize);
    window.addEventListener('orientationchange', function () { setTimeout(resize, 120); });

    function addEvent(e) {
      if (e.t === 'shot') {
        fx.push({ k: 'flash', x: e.x, y: e.y, a: e.a, life: 0.09, max: 0.09 });
        for (var i = 0; i < 5; i++) {
          var sa = e.a + (Math.random() - 0.5) * 1.1;
          fx.push({ k: 'spark', x: e.x, y: e.y, vx: Math.cos(sa) * (60 + Math.random() * 150),
            vy: Math.sin(sa) * (60 + Math.random() * 150), life: 0.18, max: 0.18, s: 2 + Math.random() * 2 });
        }
        shake = Math.min(9, shake + 3.2);
      } else if (e.t === 'hit') {
        for (var j = 0; j < 16; j++) {
          var ha = Math.random() * TAU, hs = 80 + Math.random() * 260;
          fx.push({ k: 'spark', x: e.x, y: e.y, vx: Math.cos(ha) * hs, vy: Math.sin(ha) * hs,
            life: 0.32, max: 0.32, s: 2 + Math.random() * 2.4 });
        }
        fx.push({ k: 'ring', x: e.x, y: e.y, life: 0.3, max: 0.3, r: 34 });
        flash = 0.5;
        shake = Math.min(12, shake + 5);
      } else if (e.t === 'wall') {
        for (var m = 0; m < 7; m++) {
          var wa = Math.random() * TAU;
          fx.push({ k: 'spark', x: e.x, y: e.y, vx: Math.cos(wa) * (50 + Math.random() * 120),
            vy: Math.sin(wa) * (50 + Math.random() * 120), life: 0.2, max: 0.2, s: 1.6 + Math.random() * 1.6 });
        }
      } else if (e.t === 'boom') {
        var sc = e.s || 1;
        fx.push({ k: 'ring', x: e.x, y: e.y, life: 0.55, max: 0.55, r: 120 * sc });
        for (var b = 0; b < 34; b++) {
          var ba = Math.random() * TAU, bs = 90 + Math.random() * 420;
          fx.push({ k: 'spark', x: e.x, y: e.y, vx: Math.cos(ba) * bs, vy: Math.sin(ba) * bs,
            life: 0.5 + Math.random() * 0.4, max: 0.9, s: 2.5 + Math.random() * 3.5 });
        }
        for (var sm = 0; sm < 14; sm++) {
          var sa2 = Math.random() * TAU, ss = 20 + Math.random() * 110;
          fx.push({ k: 'smoke', x: e.x, y: e.y, vx: Math.cos(sa2) * ss, vy: Math.sin(sa2) * ss,
            life: 1.1 + Math.random() * 0.7, max: 1.8, s: 16 + Math.random() * 26 });
        }
        flash = 1;
        shake = 16;
      }
    }

    function updateFx(dt) {
      for (var i = fx.length - 1; i >= 0; i--) {
        var f = fx[i];
        f.life -= dt;
        if (f.life <= 0) { fx.splice(i, 1); continue; }
        if (f.vx) {
          f.x += f.vx * dt; f.y += f.vy * dt;
          var damp = Math.exp(-3.2 * dt);
          f.vx *= damp; f.vy *= damp;
        }
      }
      shake = Math.max(0, shake - dt * 34);
      flash = Math.max(0, flash - dt * 5);
    }

    function drawFx(g) {
      var i, f, k;
      g.save();
      g.globalCompositeOperation = 'lighter';
      for (i = 0; i < fx.length; i++) {
        f = fx[i]; k = f.life / f.max;
        if (f.k === 'spark') {
          g.globalAlpha = clamp(k, 0, 1);
          g.fillStyle = k > 0.6 ? '#fff3c4' : '#ffb050';
          g.beginPath(); g.arc(f.x, f.y, f.s * (0.4 + k * 0.8), 0, TAU); g.fill();
        } else if (f.k === 'ring') {
          g.globalAlpha = clamp(k * 0.8, 0, 1);
          g.strokeStyle = '#ffd08a'; g.lineWidth = 3 + k * 5;
          g.beginPath(); g.arc(f.x, f.y, f.r * (1.15 - k * 0.85), 0, TAU); g.stroke();
        } else if (f.k === 'flash') {
          g.globalAlpha = clamp(k, 0, 1);
          var rad = 16 + (1 - k) * 12;
          var grd = g.createRadialGradient(f.x, f.y, 0, f.x, f.y, rad);
          grd.addColorStop(0, 'rgba(255,255,220,0.95)');
          grd.addColorStop(0.5, 'rgba(255,190,90,0.55)');
          grd.addColorStop(1, 'rgba(255,140,40,0)');
          g.fillStyle = grd;
          g.beginPath(); g.arc(f.x, f.y, rad, 0, TAU); g.fill();
        }
      }
      g.restore();
      g.save();
      for (i = 0; i < fx.length; i++) {
        f = fx[i]; k = f.life / f.max;
        if (f.k === 'smoke') {
          g.globalAlpha = clamp(k * 0.42, 0, 0.42);
          g.fillStyle = '#8a8f84';
          g.beginPath(); g.arc(f.x, f.y, f.s * (1.5 - k * 0.7), 0, TAU); g.fill();
        }
      }
      g.restore();
    }

    function drawTank(g, p, id, time, myId) {
      if (!p.alive) return;
      var c = COLORS[id === myId ? 0 : 1];
      var alpha = 1;
      if (p.inv > 0) alpha = 0.55 + Math.sin(time * 22) * 0.35;

      g.save();
      g.globalAlpha = 0.5;
      g.translate(p.x + 7, p.y + 12);
      g.scale(1, 0.9);
      var sg = g.createRadialGradient(0, 0, 5, 0, 0, 33);
      sg.addColorStop(0, 'rgba(0,0,0,0.6)');
      sg.addColorStop(0.55, 'rgba(0,0,0,0.4)');
      sg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = sg;
      g.beginPath(); g.arc(0, 0, 33, 0, TAU); g.fill();
      g.restore();

      g.save();
      g.globalAlpha = clamp(alpha, 0.25, 1);
      g.translate(p.x, p.y);
      g.rotate(p.hull);
      g.fillStyle = '#131810';
      rr(g, -25, -25, 15, 50, 5); g.fill();
      rr(g, 10, -25, 15, 50, 5); g.fill();
      g.strokeStyle = 'rgba(190,205,165,0.18)'; g.lineWidth = 1.8;
      for (var t = -21; t <= 21; t += 8) {
        g.beginPath(); g.moveTo(-24, t); g.lineTo(-11, t); g.stroke();
        g.beginPath(); g.moveTo(11, t); g.lineTo(24, t); g.stroke();
      }
      var hg = g.createLinearGradient(0, -18, 0, 18);
      hg.addColorStop(0, c.light); hg.addColorStop(0.42, c.main); hg.addColorStop(1, c.dark);
      g.fillStyle = hg; rr(g, -23, -17, 46, 34, 6); g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = 2;
      rr(g, -23, -17, 46, 34, 6); g.stroke();
      g.fillStyle = 'rgba(255,255,255,0.12)';
      rr(g, -20, -13, 27, 7, 3.5); g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.28)'; g.lineWidth = 1.4;
      g.beginPath(); g.moveTo(-19, 9); g.lineTo(19, 9); g.stroke();
      g.fillStyle = 'rgba(0,0,0,0.22)';
      rr(g, -23, 11, 46, 5, 2.5); g.fill();
      g.restore();

      g.save();
      g.globalAlpha = clamp(alpha, 0.25, 1);
      g.translate(p.x, p.y);
      g.rotate(p.turret);
      var rec = (p.recoil || 0) * 7;
      var bg = g.createLinearGradient(0, -5, 0, 5);
      bg.addColorStop(0, '#68725c'); bg.addColorStop(0.5, '#3d4531'); bg.addColorStop(1, '#232a1c');
      g.fillStyle = bg; rr(g, 9 - rec, -4.8, 44, 9.6, 3); g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = 1.4;
      rr(g, 9 - rec, -4.8, 44, 9.6, 3); g.stroke();
      g.fillStyle = '#565f4a'; rr(g, 44 - rec, -6.4, 10, 12.8, 2.6); g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = 1.2;
      rr(g, 44 - rec, -6.4, 10, 12.8, 2.6); g.stroke();
      var tg = g.createRadialGradient(-5, -6, 2, 0, 0, 17);
      tg.addColorStop(0, c.light); tg.addColorStop(0.72, c.main); tg.addColorStop(1, c.dark);
      g.fillStyle = tg; g.beginPath(); g.arc(0, 0, 14.5, 0, TAU); g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.6)'; g.lineWidth = 2; g.stroke();
      g.fillStyle = 'rgba(0,0,0,0.32)';
      g.beginPath(); g.arc(-4, -5, 5.2, 0, TAU); g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.18)'; g.lineWidth = 1.3;
      g.beginPath(); g.arc(-4, -5, 5.2, 0, TAU); g.stroke();
      g.restore();

      if (p.hp < 100) {
        var bw = 52, bh = 6, bx = p.x - bw / 2, by = p.y - 44;
        g.save();
        g.fillStyle = 'rgba(0,0,0,0.62)'; rr(g, bx - 2, by - 2, bw + 4, bh + 4, 4); g.fill();
        var frac = clamp(p.hp / 100, 0, 1);
        g.fillStyle = frac > 0.55 ? '#8fbf58' : (frac > 0.28 ? '#d8b048' : '#c0472f');
        rr(g, bx, by, bw * frac, bh, 3); g.fill();
        g.restore();
      }
    }

    function drawBullets(g, bullets) {
      g.save();
      g.globalCompositeOperation = 'lighter';
      for (var i = 0; i < bullets.length; i++) {
        var b = bullets[i];
        var tx = b.x - Math.cos(b.a) * 26, ty = b.y - Math.sin(b.a) * 26;
        var grd = g.createLinearGradient(tx, ty, b.x, b.y);
        grd.addColorStop(0, 'rgba(255,140,40,0)');
        grd.addColorStop(0.6, 'rgba(255,180,80,0.55)');
        grd.addColorStop(1, 'rgba(255,240,190,0.95)');
        g.strokeStyle = grd; g.lineWidth = 4; g.lineCap = 'round';
        g.beginPath(); g.moveTo(tx, ty); g.lineTo(b.x, b.y); g.stroke();
        g.fillStyle = '#fff6d0';
        g.beginPath(); g.arc(b.x, b.y, 2.8, 0, TAU); g.fill();
      }
      g.restore();
    }

    function drawStick(g, st, side) {
      if (!st || !st.active) return;
      var r = 62;
      g.save();
      g.globalAlpha = 0.5;
      g.strokeStyle = side === 'L' ? 'rgba(170,210,140,0.8)' : 'rgba(230,160,120,0.85)';
      g.lineWidth = 2.5;
      g.beginPath(); g.arc(st.ox, st.oy, r, 0, TAU); g.stroke();
      g.fillStyle = 'rgba(0,0,0,0.22)';
      g.beginPath(); g.arc(st.ox, st.oy, r, 0, TAU); g.fill();
      g.globalAlpha = 0.85;
      g.fillStyle = side === 'L' ? 'rgba(160,205,130,0.65)' : 'rgba(225,150,110,0.7)';
      g.beginPath(); g.arc(st.kx, st.ky, 26, 0, TAU); g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.55)'; g.lineWidth = 2;
      g.beginPath(); g.arc(st.kx, st.ky, 26, 0, TAU); g.stroke();
      g.restore();
    }

    function draw(view, opt) {
      opt = opt || {};
      var my = view.players[opt.myId || 0] || view.players[0];
      var scale = clamp(Math.min(W, H) / 470, 0.55, 1.9);
      if (my && my.alive) {
        var lookAhead = my.turret;
        var txc = my.x + Math.cos(lookAhead) * 46;
        var tyc = my.y + Math.sin(lookAhead) * 46;
        var k = 1 - Math.exp(-6 * (opt.dt || 0.016));
        cam.x = lerp(cam.x, txc, k); cam.y = lerp(cam.y, tyc, k);
      }
      cam.s = scale;
      var halfW = W / (2 * scale), halfH = H / (2 * scale);
      cam.x = clamp(cam.x, halfW, MAPW - halfW);
      cam.y = clamp(cam.y, halfH, MAPH - halfH);
      if (MAPW < W / scale) cam.x = MAPW / 2;
      if (MAPH < H / scale) cam.y = MAPH / 2;

      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      ctx.fillStyle = '#12160f';
      ctx.fillRect(0, 0, W, H);

      var sx = 0, sy = 0;
      if (shake > 0.2) { sx = (Math.random() - 0.5) * shake; sy = (Math.random() - 0.5) * shake; }
      ctx.save();
      ctx.translate(W / 2 + sx, H / 2 + sy);
      ctx.scale(scale, scale);
      ctx.translate(-cam.x, -cam.y);

      if (mapImg) {
        var vx = cam.x - halfW, vy = cam.y - halfH, vw = halfW * 2, vh = halfH * 2;
        ctx.drawImage(mapImg, vx + MAP_PAD, vy + MAP_PAD, vw, vh, vx, vy, vw, vh);
      }
      if (view.players[0] && view.players[1]) {
        drawTank(ctx, view.players[1], 1, view.time || 0, opt.myId || 0);
        drawTank(ctx, view.players[0], 0, view.time || 0, opt.myId || 0);
      }
      drawBullets(ctx, view.bullets || []);
      drawFx(ctx);
      ctx.restore();

      if (flash > 0.01) {
        ctx.fillStyle = 'rgba(255,220,170,' + (flash * 0.12).toFixed(3) + ')';
        ctx.fillRect(0, 0, W, H);
      }
      var vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.78);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(1, 'rgba(0,0,0,0.42)');
      ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);

      var me = view.players[opt.myId || 0];
      if (me && !me.alive) {
        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,0.42)';
        ctx.fillRect(0, 0, W, H);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#e8b48c';
        ctx.font = 'bold 19px Arial, sans-serif';
        ctx.fillText('YENIDEN DOGULUYOR...', W / 2, H / 2 - 6);
        ctx.fillStyle = 'rgba(220,230,210,0.6)';
        ctx.font = '12px Arial, sans-serif';
        ctx.fillText('DUSMAN PUAN KAZANDI', W / 2, H / 2 + 18);
        ctx.restore();
      }

      drawStick(ctx, opt.stickL, 'L');
      drawStick(ctx, opt.stickR, 'R');
    }

    resize();
    return {
      resize: resize, addEvent: addEvent, updateFx: updateFx, draw: draw,
      setMap: function (map) { mapImg = buildMapCanvas(map); },
      worldToScreen: function (x, y) {
        return { x: (x - cam.x) * cam.s + W / 2, y: (y - cam.y) * cam.s + H / 2 };
      }
    };
  }

  /* ---------------- SES ---------------- */
  var sfx = (function () {
    var ac = null, noise = null, on = true;
    function init() {
      if (ac) return;
      try {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        ac = new AC();
        var len = Math.floor(ac.sampleRate * 1.2);
        noise = ac.createBuffer(1, len, ac.sampleRate);
        var d = noise.getChannelData(0);
        for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      } catch (e) { ac = null; }
    }
    function resume() {
      init();
      if (ac && ac.state === 'suspended') { try { ac.resume(); } catch (e) {} }
    }
    function burst(dur, freq, q, gain, type) {
      if (!ac || !noise || !on) return;
      try {
        var src = ac.createBufferSource(); src.buffer = noise;
        var flt = ac.createBiquadFilter(); flt.type = type || 'bandpass';
        flt.frequency.value = freq; flt.Q.value = q;
        var g = ac.createGain();
        var t = ac.currentTime;
        g.gain.setValueAtTime(gain, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        src.connect(flt); flt.connect(g); g.connect(ac.destination);
        src.start(t); src.stop(t + dur + 0.02);
      } catch (e) {}
    }
    function tone(freq, dur, gain, type, slide) {
      if (!ac || !on) return;
      try {
        var o = ac.createOscillator(), g = ac.createGain();
        o.type = type || 'sine';
        var t = ac.currentTime;
        o.frequency.setValueAtTime(freq, t);
        if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, slide), t + dur);
        g.gain.setValueAtTime(gain, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g); g.connect(ac.destination);
        o.start(t); o.stop(t + dur + 0.02);
      } catch (e) {}
    }
    return {
      init: init, resume: resume,
      setOn: function (v) { on = !!v; },
      shot: function () { burst(0.16, 900, 0.9, 0.32); tone(150, 0.13, 0.22, 'sine', 55); },
      hit: function () { burst(0.09, 2400, 1.4, 0.2, 'highpass'); tone(320, 0.07, 0.1, 'square', 160); },
      wall: function () { burst(0.06, 3200, 2, 0.1, 'highpass'); },
      boom: function () { burst(0.75, 260, 0.6, 0.5, 'lowpass'); tone(70, 0.6, 0.35, 'sine', 28); }
    };
  })();

  /* ---------------- ISTEMCI GORUNTUSU ---------------- */
  function makeClientView() {
    var buf = [];
    return {
      push: function (snap, now) {
        buf.push({ s: snap, t: now });
        if (buf.length > 14) buf.shift();
      },
      build: function (now) {
        if (!buf.length) return null;
        var rt = now - 110;
        var a = buf[0], b = buf[0], i;
        if (rt <= buf[0].t) { a = buf[0]; b = buf[0]; }
        else if (rt >= buf[buf.length - 1].t) { a = buf[buf.length - 1]; b = a; }
        else {
          for (i = 0; i < buf.length - 1; i++) {
            if (buf[i].t <= rt && buf[i + 1].t >= rt) { a = buf[i]; b = buf[i + 1]; break; }
          }
        }
        var span = Math.max(1, b.t - a.t);
        var f = clamp((rt - a.t) / span, 0, 1);
        var players = [];
        for (i = 0; i < a.s.p.length; i++) {
          var A = a.s.p[i], B = b.s.p[i] || A;
          players.push({
            id: i, x: lerp(A[0], B[0], f), y: lerp(A[1], B[1], f),
            hull: angLerp(A[2], B[2], f), turret: angLerp(A[3], B[3], f),
            hp: lerp(A[4], B[4], f), alive: B[5] > 0.5,
            recoil: B[6], kills: B[7], inv: B[8]
          });
        }
        var last = buf[buf.length - 1];
        var dtb = clamp((rt - last.t) / 1000, 0, 0.4);
        var bullets = last.s.b.map(function (bb) {
          return { x: bb[1] + Math.cos(bb[3]) * BSPEED * dtb, y: bb[2] + Math.sin(bb[3]) * BSPEED * dtb, a: bb[3] };
        });
        return { players: players, bullets: bullets, time: now / 1000 };
      }
    };
  }

  return {
    buildMap: buildMap, createSim: createSim, snapshot: snapshot,
    createRenderer: createRenderer, makeClientView: makeClientView,
    sfx: sfx, MAPW: MAPW, MAPH: MAPH, COLORS: COLORS
  };
})();
