/* Tank Arena - arayuz, dokunmatik kontrol ve oyun dongusu */
(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  var canvas = $('game');
  var R = Engine.createRenderer(canvas);
  var screens = ['menu', 'screenCreate', 'screenJoin', 'screenWait'];
  var mode = 'menu';
  var sim = null, cview = null, myId = 0, pendingEvents = [], netAcc = 0;
  var stickL = { active: false, id: null, ox: 0, oy: 0, kx: 0, ky: 0 };
  var stickR = { active: false, id: null, ox: 0, oy: 0, kx: 0, ky: 0 };
  var STICK_R = 62;

  function show(id) {
    for (var i = 0; i < screens.length; i++) {
      var el = $(screens[i]);
      if (screens[i] === id) el.classList.remove('hidden');
      else el.classList.add('hidden');
    }
  }
  function setMsg(id, txt) { var el = $(id); if (el) el.textContent = txt || ''; }
  var toastT = 0;
  function toast(txt) {
    var t = $('toast');
    t.textContent = txt;
    t.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(function () { t.classList.remove('show'); }, 2800);
  }

  /* ---------------- DOKUNMATIK ---------------- */
  function stickDown(e) {
    if (mode === 'menu') return;
    Engine.sfx.resume();
    var side = e.clientX < window.innerWidth * 0.5 ? stickL : stickR;
    if (side.active) return;
    side.active = true; side.id = e.pointerId;
    side.ox = e.clientX; side.oy = e.clientY;
    side.kx = e.clientX; side.ky = e.clientY;
  }
  function updateStick(s, e) {
    var dx = e.clientX - s.ox, dy = e.clientY - s.oy;
    var d = Math.hypot(dx, dy);
    if (d > STICK_R) { dx = dx / d * STICK_R; dy = dy / d * STICK_R; }
    s.kx = s.ox + dx; s.ky = s.oy + dy;
  }
  canvas.addEventListener('pointerdown', function (e) {
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    stickDown(e);
  });
  canvas.addEventListener('pointermove', function (e) {
    if (stickL.active && stickL.id === e.pointerId) updateStick(stickL, e);
    if (stickR.active && stickR.id === e.pointerId) updateStick(stickR, e);
  });
  function pointerEnd(e) {
    if (stickL.active && stickL.id === e.pointerId) stickL.active = false;
    if (stickR.active && stickR.id === e.pointerId) stickR.active = false;
  }
  canvas.addEventListener('pointerup', pointerEnd);
  canvas.addEventListener('pointercancel', pointerEnd);

  function readInput() {
    var mx = 0, my = 0, ax = 0, ay = 0, fire = false;
    if (stickL.active) {
      mx = (stickL.kx - stickL.ox) / STICK_R;
      my = (stickL.ky - stickL.oy) / STICK_R;
      var m = Math.hypot(mx, my);
      if (m > 1) { mx /= m; my /= m; }
      if (m < 0.14) { mx = 0; my = 0; }
    }
    if (stickR.active) {
      var dx = stickR.kx - stickR.ox, dy = stickR.ky - stickR.oy;
      var d = Math.hypot(dx, dy);
      if (d > 10) { ax = dx / d; ay = dy / d; fire = true; }
    }
    return { mx: mx, my: my, ax: ax, ay: ay, fire: fire };
  }

  /* ---------------- HUD ---------------- */
  function updateHUD(view) {
    if (!view || !view.players || view.players.length < 2) return;
    var me = view.players[myId] || view.players[0];
    var en = view.players[1 - myId] || view.players[1];
    var h0 = $('hp0'), h1 = $('hp1');
    var a = clamp(me.hp, 0, 100), b = clamp(en.hp, 0, 100);
    h0.style.width = a + '%';
    h1.style.width = b + '%';
    h0.className = a < 32 ? 'low' : '';
    h1.className = b < 32 ? 'low' : '';
    $('score0').textContent = me.kills || 0;
    $('score1').textContent = en.kills || 0;
  }
  function setNet(txt) { $('netinfo').textContent = txt; }

  /* ---------------- SES ---------------- */
  function playSfx(e) {
    if (e.t === 'shot') Engine.sfx.shot();
    else if (e.t === 'hit') Engine.sfx.hit();
    else if (e.t === 'wall') Engine.sfx.wall();
    else if (e.t === 'boom') Engine.sfx.boom();
  }

  /* ---------------- OYUN ---------------- */
  function simView() {
    return {
      players: sim.players.map(function (p) {
        return { id: p.id, x: p.x, y: p.y, hull: p.hull, turret: p.turret,
                 hp: p.hp, alive: p.alive, recoil: p.recoil, inv: p.inv, kills: p.kills };
      }),
      bullets: sim.bullets.map(function (b) {
        return { x: b.x, y: b.y, a: Math.atan2(b.vy, b.vx) };
      }),
      time: sim.time
    };
  }

  function startGame(m, im) {
    mode = m; myId = im;
    stickL.active = false; stickR.active = false;
    hud.classList.remove('hidden');
    show('');
    setNet(m === 'practice' ? 'ANTREMAN' : 'P2P BAGLANDI');
  }

  function backToMenu(msg) {
    Net.close();
    mode = 'menu'; sim = null; cview = null;
    hud.classList.add('hidden');
    stickL.active = false; stickR.active = false;
    show('menu');
    if (msg) setMsg('msgJoin', msg);
  }

  /* ---------------- AG ---------------- */
  function hostHandlers() {
    return {
      onOpen: function () { setMsg('msgWait', 'Oda acildi. Arkadasin bekleniyor...'); },
      onConnect: function () {
        var seed = Math.floor(Math.random() * 900000) + 1000;
        sim = Engine.createSim(seed, {});
        R.setMap(sim.map);
        startGame('host', 0);
        Net.send({ t: 'start', seed: seed, you: 1 });
      },
      onData: function (d) {
        if (!d) return;
        if (d.t === 'input') sim.setInput(1, d.i);
      },
      onClose: function () { backToMenu(); toast('Arkadasin oyundan ayrildi.'); },
      onError: function (m) { setMsg('msgWait', m); }
    };
  }

  function joinHandlers() {
    return {
      onConnect: function () { setMsg('msgJoin', 'Odaya baglandi, oyun basliyor...'); },
      onData: function (d) {
        if (!d) return;
        if (d.t === 'start') {
          var map = Engine.buildMap(d.seed);
          R.setMap(map);
          cview = Engine.makeClientView();
          startGame('client', d.you === 0 ? 0 : 1);
          show('');
        } else if (d.t === 'state') {
          if (!cview) return;
          cview.push(d.s, performance.now());
          if (d.e && d.e.length) {
            for (var i = 0; i < d.e.length; i++) { R.addEvent(d.e[i]); playSfx(d.e[i]); }
          }
        }
      },
      onClose: function () { backToMenu(); toast('Oda kapandi. Baglanti kesildi.'); },
      onError: function (m) { setMsg('msgJoin', m); }
    };
  }

  /* ---------------- DONGU ---------------- */
  var lastT = 0;
  function loop(t) {
    requestAnimationFrame(loop);
    var dt = lastT ? Math.min(0.05, (t - lastT) / 1000) : 0.016;
    lastT = t;
    if (mode === 'menu') return;

    var inp = readInput();

    if (mode === 'practice' || mode === 'host') {
      sim.setInput(0, inp);
      sim.update(dt);
      var evs = sim.drainEvents();
      for (var i = 0; i < evs.length; i++) { R.addEvent(evs[i]); playSfx(evs[i]); }
      if (mode === 'host') {
        pendingEvents = pendingEvents.concat(evs);
        netAcc += dt;
        if (netAcc >= 0.05) {
          netAcc = 0;
          Net.send({ t: 'state', s: Engine.snapshot(sim), e: pendingEvents });
          pendingEvents = [];
        }
      }
      R.updateFx(dt);
      var v = simView();
      R.draw(v, { myId: myId, dt: dt, stickL: stickL, stickR: stickR });
      updateHUD(v);
    } else if (mode === 'client') {
      netAcc += dt;
      if (netAcc >= 0.033) { netAcc = 0; Net.send({ t: 'input', i: inp }); }
      R.updateFx(dt);
      var cv = cview ? cview.build(performance.now()) : null;
      if (cv) {
        R.draw(cv, { myId: myId, dt: dt, stickL: stickL, stickR: stickR });
        updateHUD(cv);
      }
    }
  }
  requestAnimationFrame(loop);

  /* ---------------- BUTONLAR ---------------- */
  function guardRoom(name, msgEl) {
    var n = String(name || '').trim().toLowerCase();
    if (n.length < 3) { setMsg(msgEl, 'Oda adi en az 3 karakter olmali.'); return null; }
    if (!/^[a-z0-9]+$/.test(n)) { setMsg(msgEl, 'Sadece harf ve rakam kullan.'); return null; }
    if (n.length > 16) { setMsg(msgEl, 'Oda adi en fazla 16 karakter.'); return null; }
    return n;
  }

  $('btnPlay').addEventListener('click', function () {
    Engine.sfx.resume();
    var seed = Math.floor(Math.random() * 900000) + 1000;
    sim = Engine.createSim(seed, { bot: true });
    R.setMap(sim.map);
    startGame('practice', 0);
  });

  $('btnCreate').addEventListener('click', function () {
    Engine.sfx.resume();
    setMsg('msgCreate', '');
    show('screenCreate');
    setTimeout(function () { $('inputCreate').focus(); }, 150);
  });

  $('btnJoin').addEventListener('click', function () {
    Engine.sfx.resume();
    setMsg('msgJoin', '');
    show('screenJoin');
    setTimeout(function () { $('inputJoin').focus(); }, 150);
  });

  $('btnCreateGo').addEventListener('click', function () {
    Engine.sfx.resume();
    var n = guardRoom($('inputCreate').value, 'msgCreate');
    if (!n) return;
    setMsg('msgCreate', '');
    $('roomCode').textContent = n;
    setMsg('msgWait', 'Oda aciliyor...');
    show('screenWait');
    Net.host(n, hostHandlers());
  });

  $('btnJoinGo').addEventListener('click', function () {
    Engine.sfx.resume();
    var n = guardRoom($('inputJoin').value, 'msgJoin');
    if (!n) return;
    setMsg('msgJoin', 'Odaya baglaniliyor...');
    Net.join(n, joinHandlers());
  });

  $('btnWaitBack').addEventListener('click', function () { backToMenu(); });

  var backs = document.querySelectorAll('[data-back]');
  for (var i = 0; i < backs.length; i++) {
    backs[i].addEventListener('click', function () { Net.close(); show('menu'); });
  }

  $('btnExit').addEventListener('click', function () { backToMenu(); });

  var inputs = [$('inputCreate'), $('inputJoin')];
  for (var k = 0; k < inputs.length; k++) {
    inputs[k].addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); this.blur(); }
    });
  }
})();
