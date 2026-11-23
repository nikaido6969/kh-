// ===== レースエンジン =====
const CC_BASE = { 100: 26.5, 150: 34.5, 200: 44 }; // 従来比 -20%（ノリノリ加速で伸びる）
const GRASSY = ['grass', 'meadow', 'swampgrass', 'leaves', 'islandgrass', 'junglefloor']; // 芝生・草地は減速なし
const LOOSE = ['gravel', 'dirt', 'trail', 'mudpath', 'forest', 'moon', 'meadow', 'sand', 'seabed', 'redsand', 'cliff'];
const DUSTCOL = { gravel: 0xc8bca8, dirt: 0xa07a4a, trail: 0xb89a70, mudpath: 0x6a5030, forest: 0x8a6a40, moon: 0xb8b8c0, meadow: 0xa8b878, sand: 0xe8d4a0, redsand: 0xd08a50, cliff: 0xb0a090 };
const MT_COL = [0xffffff, 0x4ac8ff, 0xffa020, 0xd060ff];
const MT_TIME = [0, 0.55, 1.05, 1.65];

// ---------- 入力 ----------
const Input = {
  keys: {}, sens: 0.85, gyroOn: true, gyroLive: false, gyroZero: null, tilt: 0,
  touch: { ax: null, a: false, b: false, drift: false, item: false }, autoAccel: U.isTouch, tilt: 0,
  st: { steer: 0, accel: false, brake: false, drift: false, item: false, back: false, look: false },
  prevItem: false, prevDrift: false, itemEdge: false, driftEdge: false,
  init() {
    addEventListener('keydown', e => { this.keys[e.code] = true; if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code) && GAME && GAME.running) e.preventDefault(); });
    addEventListener('keyup', e => { this.keys[e.code] = false; });
    addEventListener('blur', () => { this.keys = {}; });
  },
  poll() {
    const k = this.keys, t = this.touch;
    let steer = 0;
    if (k.ArrowLeft || k.KeyA) steer -= 1;
    if (k.ArrowRight || k.KeyD) steer += 1;
    if (t.ax != null) steer += t.ax;
    if (this.gyroOn && this.tilt) steer += this.tilt;
    let accel = !!(k.ArrowUp || k.KeyW || k.KeyX) || t.a;
    let brake = !!(k.ArrowDown || k.KeyS || k.KeyZ) || t.b;
    let drift = !!(k.Space || k.ShiftLeft || k.ShiftRight || k.KeyR) || t.drift;
    let item = !!(k.KeyE || k.KeyQ || k.ControlLeft || k.KeyF) || t.item;
    let look = !!k.KeyC;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (!p) continue;
      const ax = p.axes[0] || 0; if (Math.abs(ax) > 0.15) steer += ax;
      const b = (i) => p.buttons[i] && p.buttons[i].pressed;
      if (b(14)) steer -= 1; if (b(15)) steer += 1;
      if (b(0) || b(7) && false) accel = true;
      if (b(1)) brake = true;
      if (b(5) || b(7)) drift = true;
      if (b(4) || b(6)) item = true;
      if (b(2)) look = true;
      if (b(12)) this.up = true;
    }
    if (this.autoAccel && !brake) accel = true;
    // タッチは押しっぱなしで自動ドリフト

    steer = U.clamp(steer, -1, 1);
    this.itemEdge = item && !this.prevItem; this.prevItem = item;
    this.driftEdge = drift && !this.prevDrift; this.prevDrift = drift;
    const magic = !!k.KeyM || t.magic; this.magicEdge = magic && !this.prevMagic; this.prevMagic = magic;
    const jump = !!(k.KeyJ || k.KeyV) || t.jump;
    this.jumpEdge = jump && !this.prevJump; this.prevJump = jump;
    Object.assign(this.st, { steer, accel, brake, drift, item, back: brake, look });
    return this.st;
  },
};

// ---------- パーティクル ----------
class Particles {
  constructor(scene) {
    this.pool = []; this.scene = scene;
    const tex = U.glowTex();
    for (let i = 0; i < 900; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      sp.visible = false; sp.renderOrder = 6; scene.add(sp);
      this.pool.push({ sp, life: 0, max: 1, v: new THREE.Vector3(), g: 0, s0: 1, s1: 0 });
    }
    this.i = 0;
  }
  emit(pos, vel, col, life, s0, s1, g = 0, additive = true) {
    const p = this.pool[this.i]; this.i = (this.i + 1) % this.pool.length;
    p.sp.position.copy(pos); p.v.copy(vel); p.sp.material.color.setHex(col);
    p.sp.material.blending = additive ? THREE.AdditiveBlending : THREE.NormalBlending;
    p.life = p.max = life; p.s0 = s0; p.s1 = s1; p.g = g; p.sp.visible = true;
  }
  update(dt) {
    for (const p of this.pool) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) { p.sp.visible = false; continue; }
      p.v.y -= p.g * dt;
      p.sp.position.addScaledVector(p.v, dt);
      const t = 1 - p.life / p.max;
      const s = p.s0 + (p.s1 - p.s0) * t; p.sp.scale.set(s, s, s);
      p.sp.material.opacity = Math.min(1, p.life / p.max * 1.5);
    }
  }
}

// ---------- カート ----------
let KART_ID = 0;
class Kart {
  constructor(game, ch, o) {
    this.game = game; this.ch = ch; this.id = o.id ?? ('k' + (KART_ID++));
    this.name = o.name || ch.name; this.type = o.type; // player / ai / remote
    this.isPlayer = o.type === 'player'; this.isAI = o.type === 'ai'; this.isRemote = o.type === 'remote';
    const [spd, acc, hnd, wgt] = ch.st;
    this.vmax = game.ccBase * (0.93 + 0.035 * spd);
    this.accK = 0.8 + 0.13 * acc;
    this.turn = 1.5 + 0.13 * hnd;
    this.weight = wgt;
    const m = buildRacerModel(ch);
    this.model = m; game.scene.add(m.root);
    const sh = new THREE.Mesh(new THREE.CircleGeometry(1.25, 16), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }));
    sh.renderOrder = 1; game.scene.add(sh); this.shadow = sh;
    this.glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: U.glowTex(), color: 0xffffaa, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.glow.scale.set(5, 5, 5); this.glow.visible = false; game.scene.add(this.glow);
    Object.assign(this, {
      dist: 0, d: 0, h: 0, vh: 0, yaw: 0, v: 0, grounded: true, airT: 0, drift: 0, driftCharge: 0, mt: 0, slide: 0,
      boostT: 0, boostCol: 0, spinT: 0, knockT: 0, starT: 0, shrinkT: 0, ufoT: 0, inkT: 0, respawnT: 0, fallT: -1, offEdge: false, fromGap: false,
      item: null, itemN: 0, rollT: 0, finished: false, finishTime: 0, lap: 0, rank: 0, lastSafe: 0, trick: false, trickT: 0, spinVis: 0, flipVis: 0,
      steerVis: 0, wheelRot: 0, aiOff: 0, aiOffT: 0, aiItemT: 0, skill: 1, rb: 1, input: { steer: 0, accel: false, brake: false, drift: false }, prevDrift: false, prevItem: false,
      netT: null, rubber: 1, padCool: 0, flow: 0, wallCd: 0, draftT: 0, squash: 0,
      blindT: 0, sleepT: 0, flatT: 0, gasT: 0, hoverT: 0, zoneT: 0, eyeburnT: 0, bellyT: 0, giantT: 0, invT: 0, shieldT: 0, windT: 0, windDir: 0,
      hammerT: 0, reverseT: 0, grabT: 0, gunT: 0, fireT: 0, laser: null, slick: false, slickSteer: 0, balloons: 10, out: false, outT: 0, hp: 0,
    });
  }
  get progress() { return this.finished ? 1e9 - this.finishTime : this.dist; }
}

// ---------- ゲーム本体 ----------
class Game {
  constructor(renderer) {
    this.renderer = renderer; this.running = false; this.paused = false;
    this.fr = { p: new THREE.Vector3(), t: new THREE.Vector3(), u: new THREE.Vector3(), r: new THREE.Vector3() };
    this.tmp = { a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), m: new THREE.Matrix4(), q: new THREE.Quaternion() };
  }

  setup(cfg) {
    this.dispose();
    this.cfg = cfg;
    this.def = stageDef(cfg.course);
    this.battle = cfg.mode === 'battle';
    this.ccBase = (CC_BASE[cfg.cc] || 34.5) * (this.battle ? 0.7 : 1);
    this.laps = cfg.laps || 3;
    const scene = new THREE.Scene(); this.scene = scene;
    const th = this.def.theme;
    scene.fog = new THREE.Fog(th.fog, 60, th.fogFar);
    this.baseFog = { c: new THREE.Color(th.fog), near: 60, far: th.fogFar };
    scene.add(new THREE.HemisphereLight(new THREE.Color(th.skyBot).lerp(new THREE.Color(0xffffff), 0.45), th.ground != null ? new THREE.Color(th.ground).multiplyScalar(0.6) : 0x302838, th.amb * 0.8));
    const sun = new THREE.DirectionalLight(0xfff0d8, th.sun * 1.15); sun.position.set(200, 400, 120); scene.add(sun); scene.add(sun.target); this.sun = sun;
    this.track = new Track(this.def); this.track.buildScene(scene);
    this.camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.3, 4000);
    this.camPos = new THREE.Vector3(); this.camUp = new THREE.Vector3(0, 1, 0); this.camLook = new THREE.Vector3(); this.camInit = false;
    this.particles = new Particles(scene);
    // カート
    this.karts = [];
    cfg.racers.forEach((r, i) => {
      const k = new Kart(this, CHARS.find(c => c.id === r.ch) || CHARS[0], r);
      const row = Math.floor(i / 2);
      k.dist = (this.track.open ? this.track.startS : 0) - 8 - row * 6.5; k.d = (i % 2 ? 1 : -1) * this.track.hw[0] * 0.45;
      k.lastSafe = k.dist;
      k.skill = r.skill || 1;
      this.karts.push(k);
    });
    this.player = this.karts.find(k => k.isPlayer);
    if (this.battle) this.setupBattle();
    this.npcs = []; this.npcT = 22 + Math.random() * 15;
    // アイテムボックス
    this.boxes = [];
    const bgeo = new THREE.BoxGeometry(1.7, 1.7, 1.7);
    const bmat = new THREE.MeshStandardMaterial({ map: U.itemBoxTex(), transparent: true, opacity: 0.85, emissive: 0xffffff, emissiveMap: U.itemBoxTex(), emissiveIntensity: 0.5 });
    let rows = this.track.itemRows;
    if (this.battle && rows.length) { const N = this.track.N, cnt = rows.length * 4; rows = []; for (let q = 0; q < cnt; q++) { let j = Math.round((q + 0.5) * N / cnt) % N, t = 0; while ((this.track.flags[j] & (1 | 8 | 16)) && t++ < 40) j = (j + 1) % N; rows.push(j); } }
    for (const j of rows) {
      const hw = this.track.hw[j];
      const nB = hw > 15 ? 12 : 8;
      for (let bi = 0; bi < nB; bi++) { const f = -0.86 + 1.72 * bi / (nB - 1);
        const m = new THREE.Mesh(bgeo, bmat); scene.add(m);
        const b = { s: j * this.track.ds, d: f * hw, alive: true, t: 0, mesh: m };
        this.placeOnTrack(m, b.s, b.d, 1.3); this.boxes.push(b);
      }
    }
    // ダッシュ板
    this.pads = [];
    const pgeo = new THREE.PlaneGeometry(3.2, 5);
    const pmat = new THREE.MeshBasicMaterial({ map: U.boostTex(), transparent: true, opacity: 0.95, side: THREE.DoubleSide });
    for (const j of this.track.boosts) {
      for (const f of [-0.35, 0.35]) {
        const s = j * this.track.ds, d = f * this.track.hw[j];
        const m = new THREE.Mesh(pgeo, pmat);
        this.track.frame(s, this.fr);
        const mat = new THREE.Matrix4().makeBasis(this.fr.r, this.fr.t, this.fr.u);
        m.quaternion.setFromRotationMatrix(mat);
        m.position.copy(this.fr.p).addScaledVector(this.fr.r, d).addScaledVector(this.fr.u, 0.06 + this.track.lerpArr(this.track.off, s));
        scene.add(m); this.pads.push({ s, d });
      }
    }
    this.projs = []; this.projId = 0;
    // 交通
    this.traffic = [];
    if (this.def.traffic) {
      for (let i = 0; i < this.def.traffic; i++) {
        const onc = i % 2 === 1;
        const c = { dist: (i + 0.5) / this.def.traffic * this.track.L, d: (onc ? 1 : -1) * this.track.hw[0] * 0.48, v: onc ? -17 : 15, mesh: this.makeCar(i) };
        scene.add(c.mesh); this.traffic.push(c);
      }
    }
    this.setupGimmicks();
    this.setupScenery();
    this.setupWeather();
    // UFO
    this.ufoMesh = new THREE.Group();
    mk(this.ufoMesh, GEO.sph(1.6, 16, 8), 0xc0c8d8, 0, 0, 0, { s: [1.6, 0.35, 1.6], mo: { m: 0.8, r: 0.2 } });
    mk(this.ufoMesh, GEO.sph(0.8, 12, 8), 0x7dffb0, 0, 0.4, 0, { mo: { op: 0.7, e: 0x20a060 } });
    this.ufoMesh.visible = false; scene.add(this.ufoMesh);
    // 状態
    this.time = 0; this.raceT = -4.0; this.started = false; this.finishedAll = false; this.countShown = 4;
    this.finalLapShown = false; this.resultsShown = false; this.rocket = { first: null };
    this.running = true; this.paused = false;
    HUD.setup(this);
    this.classicName = null;
    const mus = Object.assign({}, this.def.music);
    if (this.battle) { const keys = Object.keys(CLASSICS); mus.classic = keys[Math.floor(Math.random() * keys.length)]; this.classicName = CLASSICS[mus.classic].name; }
    SND.startBGM(mus); SND.setMode('wait');
    SND.startEngine();
  }

  makeCar(i) {
    const g = new THREE.Group();
    const cols = [0xffffff, 0xf4f4f4, 0x3a6ad8, 0xd8d8d8, 0xffd23a, 0x8ad84a];
    const col = cols[i % cols.length];
    if (i % 3 === 0) { // 軽トラ
      mk(g, GEO.box(1.7, 1.4, 1.4), col, 0, 1.1, 1.0);
      mk(g, GEO.box(1.6, 0.6, 0.05), 0x6a90b0, 0, 1.4, 1.72, { mo: { e: 0x203040 } });
      mk(g, GEO.box(1.7, 0.5, 2.2), col, 0, 0.75, -0.8);
      mk(g, GEO.box(1.72, 0.4, 0.05), col, 0, 1.15, -1.9);
    } else {
      mk(g, GEO.box(1.8, 0.9, 3.8), col, 0, 0.8, 0);
      mk(g, GEO.box(1.6, 0.7, 2.0), col, 0, 1.55, -0.2);
      mk(g, GEO.box(1.5, 0.55, 0.05), 0x6a90b0, 0, 1.55, 0.82, { mo: { e: 0x203040 } });
    }
    for (const [x, z] of [[-0.85, 1.2], [0.85, 1.2], [-0.85, -1.2], [0.85, -1.2]]) mk(g, GEO.cyl(0.35, 0.35, 0.3, 10), 0x1a1a1a, x, 0.35, z, { r: [0, 0, Math.PI / 2] });
    mk(g, GEO.box(0.4, 0.2, 0.05), 0xffffa0, -0.6, 0.85, 1.92, { mo: { e: 0xffffa0 } });
    mk(g, GEO.box(0.4, 0.2, 0.05), 0xffffa0, 0.6, 0.85, 1.92, { mo: { e: 0xffffa0 } });
    return g;
  }

  placeOnTrack(obj, s, d, h, yaw = 0) {
    const fr = this.track.frame(s, this.fr);
    const F = this.tmp.a.copy(fr.t).multiplyScalar(Math.cos(yaw)).addScaledVector(fr.r, Math.sin(yaw));
    const Lf = this.tmp.b.crossVectors(fr.u, F);
    this.tmp.m.makeBasis(Lf, fr.u, F);
    obj.quaternion.setFromRotationMatrix(this.tmp.m);
    obj.position.copy(fr.p).addScaledVector(fr.r, d).addScaledVector(fr.u, h + this.track.lerpArr(this.track.off, s));
  }

  dispose() {
    this.running = false;
    SND.stopBGM(); SND.stopEngine();
    if (this.scene) {
      this.scene.traverse(o => { if (o.geometry) o.geometry.dispose(); });
      this.scene = null;
    }
  }

  // ===== メインループ =====
  update(dt) {
    if (!this.running || this.paused) return;
    dt = Math.min(dt, 1 / 30);
    this.time += dt;
    this.raceT += dt;
    // カウントダウン
    if (!this.started) {
      const c = Math.ceil(-this.raceT);
      if (c < this.countShown && c >= 1) { this.countShown = c; HUD.msg(String(c), 0.9, 'count'); SND.play('count'); }
      const inp = Input.poll();
      if (this.player && inp.accel && this.rocket.first === null) this.rocket.first = this.raceT;
      if (this.player && !inp.accel) this.rocket.first = null;
      if (this.raceT >= 0) {
        this.started = true; HUD.msg('GO!', 1.0, 'go'); SND.play('go'); SND.setMode('normal');
        if (this.classicName) setTimeout(() => HUD.toast('🎼 BGM：' + this.classicName), 900);
        if (this.player && this.rocket.first !== null) {
          const t = this.rocket.first;
          if (t > -1.7 && t < -0.9) { this.player.boostT = 1.0; this.player.v = this.player.vmax * 0.8; SND.play('boost'); HUD.msg('ロケットスタート！', 1.2, 'small'); }
        }
        for (const k of this.karts) if (k.isAI && Math.random() < 0.5) k.boostT = 0.6 + Math.random() * 0.4;
      }
    }
    // 入力
    if (this.player) {
      const inp = this.started ? Input.poll() : { steer: 0, accel: false, brake: false, drift: false };
      if (this.started) {
        Object.assign(this.player.input, inp);
        this.player.input.driftEdge = Input.driftEdge; this.player.input.itemEdge = Input.itemEdge; this.player.input.jumpEdge = Input.jumpEdge; this.player.input.magicEdge = Input.magicEdge;
      }
      if (this.player.finished) this.aiInput(this.player, dt);
    }
    for (const k of this.karts) if (k.isAI) this.aiInput(k, dt);
    // 物理
    for (const k of this.karts) {
      if (k.isRemote) this.remoteUpdate(k, dt);
      else this.physics(k, dt);
    }
    this.collideKarts();
    if (this.battle) this.updateBattle(dt);
    if (this.started) { this.updateNPC(dt); this.updateGimmicks(dt); }
    this.updateProjs(dt);
    this.updateBoxes(dt);
    this.updateTraffic(dt);
    this.updateRanks();
    for (const k of this.karts) this.visual(k, dt);
    this.particles.update(dt);
    this.updateCamera(dt);
    this.updateScenery(dt);
    if (this.wx) this.updateWeather(dt);
    if (this.player) SND.setSkid(this.player.drift && this.player.grounded && Math.abs(this.player.v) > 8 ? Math.min(1, Math.abs(this.player.v) / 30) : 0);
    this.updateMagicFx(dt);
    HUD.update(this, dt);
    if (this.player) { SND.setEngine(this.player.v, this.player.boostT > 0); const p = this.player; SND.setWake((p.wet || (p.inWater && p.waterDepth < 2.4)) && p.grounded ? U.clamp(Math.abs(p.v) / 40, 0, 1) : 0); }
    if (WATER_MODE && this.track && this.track.waterMats) for (const wm of this.track.waterMats) { wm.map.offset.y -= dt * 0.25; wm.map.offset.x = Math.sin(this.time * 0.6) * 0.03; }
    if (window.NET && NET.active) NET.tick(this, dt);
  }

  // ----- AI -----
  aiInput(k, dt) {
    if (this.battle) return this.battleAI(k, dt);
    if (this.track.open && k.finished) { const inp = k.input; inp.accel = false; inp.brake = k.v > 3; inp.steer = U.clamp(-k.yaw * 2 - k.d * 0.05, -1, 1); inp.itemEdge = false; return; }
    const tr = this.track, inp = k.input;
    const s = tr.wrap(k.dist);
    k.aiOffT -= dt;
    if (k.aiOffT <= 0) { k.aiOffT = 1.5 + Math.random() * 3; k.aiOffTarget = (Math.random() - 0.5) * 0.7; }
    k.aiOff = U.damp(k.aiOff, k.aiOffTarget || 0, 0.8, dt);
    const la = 9 + Math.max(0, k.v) * 0.32;
    const hw = tr.lerpArr(tr.hw, s + la);
    let tD = tr.lerpArr(tr.ai, s + la) + k.aiOff * hw;
    // 障害物回避
    for (const p of this.projs) {
      if (p.type !== 'natto') continue;
      const ds = this.dDist(p.dist, k.dist);
      if (ds > 0 && ds < 28 && Math.abs(p.d - tD) < 2.5) tD += (p.d > tD ? -1 : 1) * 3;
    }
    for (const c of this.traffic) {
      const ds = this.dDist(c.dist, k.dist);
      if (ds > -3 && ds < 32 && Math.abs(c.d - tD) < 3.2) tD = c.d + (k.d > c.d ? 3.6 : -3.6);
    }
    tD = U.clamp(tD, -hw + 1.5, hw - 1.5);
    const yawDes = Math.atan2(tD - k.d, la);
    const kap = tr.lerpArr(tr.kap, s + Math.max(0, k.v) * 0.12);
    const turnRate = k.turn * Math.min(1, Math.abs(k.v) / 14) * (1 - 0.18 * Math.abs(k.v) / k.vmax) || 0.3;
    let need = kap * k.v + U.wrapA(yawDes - k.yaw) * 3.2;
    if (k.inkT > 0) need += Math.sin(this.time * 3 + k.id.length) * 1.2;
    inp.steer = U.clamp(need / Math.max(0.3, turnRate), -1, 1);
    inp.accel = true; inp.brake = false; inp.drift = false; inp.driftEdge = false;
    if (Math.abs(k.yaw) > 1.6) inp.steer = -Math.sign(k.yaw);
    // アイテム
    inp.itemEdge = false;
    if (k.item && k.rollT <= 0) {
      k.aiItemT -= dt;
      if (k.aiItemT <= 0) {
        let use = true;
        if (k.item === 'natto') use = this.karts.some(o => o !== k && this.dDist(k.dist, o.dist) > 0 && this.dDist(k.dist, o.dist) < 25) || Math.random() < 0.02;
        if (k.item === 'nut') use = this.karts.some(o => o !== k && this.dDist(o.dist, k.dist) > 0 && this.dDist(o.dist, k.dist) < 40 && Math.abs(o.d - k.d) < 3) || Math.random() < 0.01;
        if (use) { inp.itemEdge = true; k.aiItemT = 0.6 + Math.random() * 1.5; }
      }
    }
  }

  dDist(a, b) { // a - b を周回考慮で
    if (this.track.open) return a - b;
    let x = a - b; const L = this.track.L;
    x = ((x % L) + L * 1.5) % L - L / 2; return x;
  }

  // ----- 物理 -----
  physics(k, dt) {
    const tr = this.track, def = this.def, inp = k.input;
    const s = tr.wrap(k.dist);
    const [i] = tr.idx(s);
    const hw = tr.hw[i], sh = tr.sh[i], fl = tr.flags[i];
    // タイマー
    k.boostT = Math.max(0, k.boostT - dt); k.spinT = Math.max(0, k.spinT - dt); k.knockT = Math.max(0, k.knockT - dt);
    k.starT = Math.max(0, k.starT - dt); k.shrinkT = Math.max(0, k.shrinkT - dt); k.inkT = Math.max(0, k.inkT - dt);
    k.padCool = Math.max(0, k.padCool - dt);
    if (k.ufoT > 0) { k.ufoT -= dt; if (k.ufoT <= 0) { k.ufoT = 0; k.boostT = 0.8; } }
    if (k.respawnT > 0) { k.respawnT -= dt; k.v = 0; if (k.respawnT > 0) return; }
    if (k.rollT > 0) { k.rollT -= dt; if (k.rollT <= 0) { k.rollT = 0; if (k.isPlayer) SND.play('item'); k.aiItemT = 0.8 + Math.random() * 2.5; } else if (k.isPlayer && Math.random() < 0.5) SND.play('roll'); }
    this.updateStatus(k, dt);
    if (k.out) { k.v = 0; return; }
    k.wobbleT = Math.max(0, (k.wobbleT || 0) - dt); k.stumbleT = Math.max(0, (k.stumbleT || 0) - dt);
    const locked = !this.started || k.spinT > 0 || k.knockT > 0 || k.sleepT > 0 || k.flatT > 0.8;
    // アイテム使用
    if (!locked && inp.itemEdge && k.item && k.rollT <= 0) this.useItem(k, inp);
    this.updateMagic(k, dt, inp);
    // 最高速
    // ノリノリ加速：ぶつからずに走り続けるほど最高速が伸びる
    if (this.started && !locked && k.v > k.vmax * 0.6) k.flow = Math.min(1, k.flow + dt / 13); else if (k.v < k.vmax * 0.3) k.flow = Math.max(0, k.flow - dt * 0.25);
    k.wallCd = Math.max(0, k.wallCd - dt); k.squash = Math.max(0, k.squash - dt * 5);
    const VM = k.vmax * (1 + 0.32 * k.flow);
    let vm = VM * k.rb * (k.isAI ? k.skill : 1);
    if (k.shrinkT > 0) vm *= 0.72;
    if (k.flatT > 0) vm *= 0.6; if (k.gasT > 0) vm *= 0.7; if (k.bellyT > 0) vm *= 0.5; if (k.giantT > 0) vm *= 0.78;
    if (k.grabT > 0) vm *= 0.45; if (k.windT > 0) vm *= 0.8; if (k.zoneT > 0) vm *= 1.05; if (k.hoverT > 0) vm *= 1.1;
    const off = Math.abs(k.d) > hw + 0.4 && !(fl & 1);
    const shSurf = def.shSurf;
    const hardSh = ['sidewalk', 'steel', 'neon2', 'rock2', 'jupiter2'].includes(shSurf);
    k.wet = WATER_MODE && this.track.wet && this.track.wet[this.track.idx(k.dist)[0]] === 1;
    if (k.isPlayer && k.wetPrev !== undefined && k.wet !== k.wetPrev && k.grounded && k.v > 12) { SND.splash(0.5); for (let i = 0; i < 4; i++) this.dust(k, 0xeaf6ff); HUD.toast(k.wet ? '🌊 水上ステージ！' : '🛣️ 陸上ステージ！'); }
    k.wetPrev = k.wet;
    let pen = 1;
    if (off && (k.grounded || k.jumped || k.hop) && k.boostT <= 0 && k.starT <= 0 && k.ufoT <= 0) pen = k.wet ? 0.88 : GRASSY.includes(shSurf) ? 1 : hardSh ? 0.88 : shSurf === 'mud' ? 0.45 : 0.55;
    vm *= pen;
    const wy = this._worldY(k);
    const inWater = def.water != null && wy < def.water;
    if (inWater) vm *= 0.94;
    k.waterDepth = def.water != null ? def.water - wy : -99;
    if (k.inWater !== inWater) { if (k.inWater !== undefined) this.waterSplash(k, inWater); k.inWater = inWater; }
    if (k.boostT > 0) vm = Math.max(vm, VM * 1.24);
    if (k.rideT > 0) vm = Math.max(vm, VM * 1.85);
    if (k.starT > 0) vm = Math.max(vm, VM * 1.12);
    const ufo = k.ufoT > 0;
    if (ufo) vm = VM * 1.5;
    // 縦方向
    if (ufo) {
      k.v = U.damp(k.v, vm, 3, dt);
    } else if (!locked) {
      if (inp.accel && !inp.brake) {
        if (k.v < vm && k.grounded) { const x = U.clamp(k.v / vm, 0, 1); k.v += k.accK * vm * (0.9 * Math.pow(1 - x, 0.75) + 0.015) * dt; }
      } else if (inp.brake) {
        if (k.v > 0) k.v -= 42 * dt; else k.v = Math.max(-11, k.v - 16 * dt);
      } else k.v -= Math.sign(k.v) * Math.min(Math.abs(k.v), 9 * dt);
      if (k.boostT > 0 && k.v < vm && k.grounded) k.v += 75 * dt;
    } else {
      k.v *= Math.exp(-(k.knockT > 0 ? 1.0 : 1.2) * dt);
    }
    if (k.v > vm) k.v -= (k.v - vm) * Math.min(1, (pen < 1 ? 3.5 : 1.8) * dt);
    if (k.grounded && !ufo && !(fl & 16) && tr.Uv[i * 3 + 1] > 0.5) {
      const slope = tr.T[i * 3 + 1] * Math.cos(k.yaw);
      k.v -= def.gravity * 0.55 * slope * dt;
    }
    // ハンドリング
    const sp = Math.abs(k.v);
    let turnRate = k.turn * Math.min(1, sp / 13) * (1 - 0.16 * Math.min(1.3, sp / k.vmax));
    turnRate *= 1.6 * (this.battle ? 1.3 : 1);   // 曲がりやすさ（バトルはさらに+30%）
    if (!k.grounded) turnRate *= 0.55;
    turnRate *= this.wetGrip || 1;
    if (inWater) turnRate *= 0.9;
    let yawRate = 0;
    if (k.isPlayer && !k.finished) { const tg = inp.steer || 0; k.steerS = U.damp(k.steerS || 0, tg, Math.abs(tg) < Math.abs(k.steerS || 0) ? 16 : 14, dt); } else k.steerS = inp.steer || 0;
    let steer = locked ? 0 : k.steerS;
    if (k.reverseT > 0) steer = -steer;
    if (k.gasT > 0 || k.eyeburnT > 0) steer += Math.sin(this.time * 4 + k.weight) * 0.5;
    if (k.slick) { k.slickSteer = U.damp(k.slickSteer, steer, 1.6, dt); steer = k.slickSteer; k.d += Math.sin(this.time * 1.7 + k.weight) * 2.2 * dt; }
    if (k.zoneT > 0) turnRate *= 1.35;
    if (k.slick) turnRate *= 0.75;
    const sfNow = tr.surfAt(s);
    k.loose = k.grounded && (k.wet || LOOSE.includes(sfNow));
    if (k.loose) { turnRate *= 0.9; k.slideX = U.damp(k.slideX || 0, steer * Math.min(1, k.v / 30) * 0.32, 3, dt); } else k.slideX = U.damp(k.slideX || 0, 0, 5, dt);
    if (k.windT > 0) k.d += (k.windDir || -Math.sign(k.d || 1)) * 9 * dt;
    // ジャンプ & ドリフト
    if (!locked && !ufo && inp.jumpEdge) {
      if (k.grounded) { k.vh = 10.5 * Math.sqrt(def.gravity / 30) + Math.max(0, k.wvy || 0); k.grounded = false; k.airT = 0; k.hop = false; k.jumped = true; if (k.isPlayer) SND.play('hop'); }
      else if (!k.trick && k.airT < 0.7) { k.trick = true; k.trickT = 0; if (k.isPlayer) { SND.play('hop'); HUD.toast('🤸 ジャンプアクション！'); } }
      inp.jumpEdge = false;
    }
    if (!locked && !ufo && inp.driftEdge && k.grounded) {
      k.vh = 5.2 + Math.max(0, k.wvy || 0); k.grounded = false; k.airT = 0; k.hop = true; if (k.isPlayer) SND.play('hop');
    }
    if (!locked && !ufo && inp.driftEdge && !k.grounded && !k.hop && k.airT < 0.35 && k.vh > 3 && !k.trick) { k.trick = true; k.trickT = 0; if (k.isPlayer) SND.play('hop'); }
    if (!locked && !ufo && inp.drift && !k.drift && Math.abs(steer) > 0.35 && k.v > 15 && (k.grounded || k.hop)) {
      k.drift = Math.sign(steer); k.driftCharge = 0; k.mt = 0;
    }
    if (k.landT > 0) {   // ジャンプ着地から0.3秒以内にハンドルを切るとドリフト
      k.landT -= dt;
      if (k.grounded && !k.drift && !locked && !ufo && Math.abs(inp.steer || 0) > 0.3 && k.v > 14) { k.drift = Math.sign(inp.steer); k.driftCharge = 0; k.mt = 0; k.autoDrift = true; k.landDrift = true; k.landT = 0; this.smokeBurst(k, 10); if (k.isPlayer) { SND.play('hop'); this.dust(k, 0xd8c8a8); } }
    }
    if (k.drift) {
      const held = inp.drift || (k.autoDrift && Math.abs(steer) > 0.15 && steer * k.drift > -0.25);
      if (!held || k.v < 10 || locked || ufo) {
        k.autoDrift = false;
        if (k.mt > 0 && !locked && !k.landDrift) { this.chargeMagic(k, 0.04 * k.mt); k.boostT = Math.max(k.boostT, MT_TIME[k.mt]); k.boostCol = k.mt; if (k.isPlayer) SND.play('boost'); }
        k.drift = 0; k.mt = 0; k.driftCharge = 0; k.landDrift = false;
      } else {
        const base = 0.8 + 0.48 * steer * k.drift;
        yawRate = k.drift * turnRate * base * 1.08;
        if (k.grounded && !k.landDrift) k.driftCharge += dt * (0.75 + 0.95 * Math.max(0, steer * k.drift)) * (k.isAI ? 0 : 1);
        const lv = k.driftCharge > 3.0 ? 3 : k.driftCharge > 1.9 ? 2 : k.driftCharge > 0.95 ? 1 : 0;
        if (lv > k.mt) { k.mt = lv; if (k.isPlayer) SND.play('mt1'); }
      }
    } else {
      yawRate = steer * turnRate * Math.sign(k.v || 1);
    }
    if (ufo) { // 自動操縦
      const tD = tr.lerpArr(tr.ai, s + 20);
      const kap = tr.lerpArr(tr.kap, s + 5);
      k.d = U.damp(k.d, tD, 2, dt); k.yaw = U.damp(k.yaw, 0, 6, dt); yawRate = 0;
      k.yaw += kap * k.v * dt * 0; // 軌道に沿う
    }
    k.slide = U.damp(k.slide, k.drift * 0.42 + (k.slideX || 0), 6, dt);
    k.yaw += yawRate * dt;
    if (k.rideT > 0) { // 巨大ミサイル：自動操縦で道なりに爆走
      k.rideT -= dt;
      const aiD = U.clamp(tr.lerpArr(tr.ai, k.dist + 20), -tr.hw[i] * 0.6, tr.hw[i] * 0.6);
      k.d = U.damp(k.d, aiD, 1.8, dt); k.yaw = U.damp(k.yaw, 0, 7, dt); k.v = Math.max(k.v, vm * 0.97);
      if (k.rideT <= 0 && k.grounded) { k.vh = 5; k.grounded = false; k.airT = 0; if (k.isPlayer) SND.play('hop'); }
    }
    if (k.isPlayer && !k.drift && k.grounded && Math.abs(inp.steer || 0) < 0.08 && Math.abs(k.yaw) < 0.5) k.yaw = U.damp(k.yaw, 0, 1.6, dt); // 手を離すと道なりに戻る
    // トラック曲率
    const kap = tr.lerpArr(tr.kap, s);
    const scale = U.clamp(1 / (1 - kap * k.d), 0.6, 1.7);
    const dsA = k.v * Math.cos(k.yaw) * dt * scale;
    if (!ufo) k.yaw -= kap * dsA;
    k.dist += dsA;
    k.d += k.v * Math.sin(k.yaw) * dt;
    k.yaw = U.wrapA(k.yaw);
    // 壁
    const s2 = tr.wrap(k.dist);
    const [i2] = tr.idx(s2);
    const fl2 = tr.flags[i2];
    const edge = tr.hw[i2] + tr.sh[i2] - 0.8;
    if (!(fl2 & 2)) {
      if (Math.abs(k.d) > edge) {
        const sg = Math.sign(k.d); k.d = sg * edge;
        if (k.yaw * sg > 0) {
          const imp = Math.abs(Math.sin(k.yaw));
          k.yaw = U.damp(k.yaw, sg * 0.015, 14, dt);           // 向きはほぼそのまま、壁と平行にじわっと戻す
          k.v -= Math.min(k.v, 7 * imp * dt * 10 * 0.1 + 5 * imp * dt); // こすれ抵抗
          if (k.wallCd <= 0 && imp > 0.2 && k.v > 8) {
            k.wallCd = 0.45; k.v *= 1 - 0.16 * imp; k.flow = Math.max(0, k.flow - 0.3 * imp);
            if (k.isPlayer) { SND.play('wall'); HUD.shake(0.1 * imp); } this.spark(k, 0xffd080, 4);
          }
          if (imp > 0.7 && k.drift) { k.drift = 0; k.mt = 0; }
        }
      }
    } else if (Math.abs(k.d) > tr.hw[i2] + tr.sh[i2] + 0.6 && !k.offEdge && !ufo) {
      k.offEdge = true; k.grounded = false;
    }
    // 垂直
    let g = def.gravity;
    if (inWater) g *= 0.45;
    let sOff = tr.lerpArr(tr.off, s2);
    if (k.hoverT > 0) sOff = Math.max(sOff, 0) + 1.8;
    const gap = ((fl2 & 1) && k.hoverT <= 0) || k.offEdge;
    const by = tr.baseY(s2), worldMode = tr.Uv[i2 * 3 + 1] > 0.75;
    const dBase = (k.baseY == null || !worldMode) ? 0 : U.clamp(by - k.baseY, -3, 3);
    k.baseY = by;
    if (ufo) { k.h = U.damp(k.h, 1.2, 4, dt); k.vh = 0; k.grounded = true; k.offEdge = false; }
    else if (k.grounded) {
      if (gap) { k.grounded = false; k.fromGap = true; k.vh = Math.max(k.vh, k.wvy || 0); }
      else {
        const nv = (sOff - k.h) / dt, pred = k.vh - g * dt;
        const vsurf = nv + dBase / dt, wpred = (k.wvy || 0) - g * dt;
        if (worldMode && vsurf < wpred - 5 && k.v > 20 && k.respawnT <= 0) { k.grounded = false; k.vh = wpred; k.airT = 0; k.hop = false; }
        else if (!worldMode && nv < pred - 6 && sOff < k.h) { k.grounded = false; k.vh = pred; k.airT = 0; k.hop = false; }
        else { k.h = sOff; k.vh = U.clamp(nv, -30, 30); k.wvy = U.clamp(vsurf, -45, 45); }
      }
    }
    if (!k.grounded && !ufo) {
      k.vh -= g * dt; k.h += k.vh * dt - dBase; k.airT += dt;
      if (k.trick) k.trickT += dt;
      if (gap) k.fromGap = true;
      if (!gap && k.h <= sOff) {
        if (k.fromGap && k.h < sOff - 1.6) { this.fallOut(k, true); return; }
        if (k.airT > 0.3) k.squash = 1;
        k.h = sOff; k.grounded = true; k.vh = 0; k.fromGap = false;
        if (k.hop || k.jumped) k.landT = 0.3;
        k.jumped = false;
        if (k.airT > 0.6 && k.isPlayer) { HUD.shake(Math.min(0.5, k.airT * 0.25)); this.dust(k, 0xd8c8a8); this.dust(k, 0xd8c8a8); }
        if (k.airT > 0.35 && k.isPlayer) SND.play('land');
        if (k.trick) this.chargeMagic(k, 0.03);
        k.trick = false; k.hop = false; k.airT = 0;
      }
      if (k.h < -14) { this.fallOut(k, !!(fl2 & 1)); return; }
    }
    if (k.grounded && !(fl2 & 1) && Math.abs(k.d) < tr.hw[i2] && !k.offEdge) k.lastSafe = k.dist;
    // ダッシュ板
    // スリップストリーム
    if (!this.battle && !k.isRemote && k.v > 18 && k.grounded) {
      let beh = false;
      for (const o of this.karts) { if (o === k || o.out) continue; const dd = this.dDist(o.dist, k.dist); if (dd > 3 && dd < 17 && Math.abs(o.d - k.d) < 1.7) { beh = true; break; } }
      k.draftT = beh ? k.draftT + dt : Math.max(0, k.draftT - dt * 2);
      if (beh && k.draftT > 0.4 && Math.random() < 0.5) this.particles.emit(k.model.root.position.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2, 0.6 + Math.random(), (Math.random() - 0.5) * 2)), this.fwdVec(k).multiplyScalar(-14), 0xffffff, 0.25, 0.25, 0.05, 0);
      if (k.draftT > 1.3) { k.draftT = 0; k.boostT = Math.max(k.boostT, 1.1); k.boostCol = 1; if (k.isPlayer) { SND.play('boost'); HUD.toast('💨 スリップストリーム！'); } }
    }
    if (k.padCool <= 0 && k.h < 1.2) for (const p of this.pads) {
      if (Math.abs(this.dDist(k.dist, p.s)) < 2.5 && Math.abs(k.d - p.d) < 2.0) {
        k.boostT = Math.max(k.boostT, 1.15); k.boostCol = 2; k.padCool = 0.4; if (k.isPlayer) SND.play('boost');
      }
    }
    // ラップ
    if (this.battle) return;
    if (tr.open) {
      const togo = tr.finishS - k.dist;
      if (k.isPlayer && togo < 500 && !k.last500 && k.dist > tr.startS) { k.last500 = true; HUD.msg('ラスト500m！', 2, 'final'); SND.play('final'); if (SND.bgm) { SND.bgm.fast = 1.12; SND.bgm.trans = 1; } }
      k.lap = 1;
      if (!k.finished && k.dist >= tr.finishS) this.finish(k);
    } else {
      const lap = Math.floor(k.dist / tr.L) + 1;
      if (lap !== k.lap) {
        if (lap > k.lap && k.lap >= 1 && k.isPlayer && lap <= this.laps) {
          if (lap === this.laps) { HUD.msg('FINAL LAP', 2, 'final'); SND.play('final'); if (SND.bgm) { SND.bgm.fast = 1.12; SND.bgm.trans = 1; } }
          else { HUD.msg('LAP ' + lap, 1.2, 'small'); SND.play('lap'); }
        }
        k.lap = lap;
      }
      if (!k.finished && k.dist >= this.laps * tr.L) this.finish(k);
    }
    // 粒子
    if (!k.wet && k.grounded && k.v > 20 && off && !hardSh && Math.random() < 0.5) this.dust(k, shSurf === 'grass' ? 0x9ac86a : 0xa07a4a);
    if (inWater && k.waterDepth > 2.4 && Math.random() < 0.3) this.bubble(k);
    if (!k.wet && k.loose && k.v > 18 && !inWater && Math.random() < (Math.abs(k.slideX || 0) * 1.6 + 0.25) && (!this.player || k.model.root.position.distanceTo(this.camera.position) < 60)) this.dust(k, DUSTCOL[sfNow] || 0xc8b090);
    if (k.isPlayer && tr.open) this.paceNote(k, dt);
    this.waterSpray(k, dt);
  }

  _worldY(k) { const fr = this.track.frame(k.dist, this.fr); return fr.p.y + fr.r.y * k.d + fr.u.y * k.h; }

  paceNote(k, dt) {
    k.noteT = (k.noteT || 0) - dt; if (k.noteT > 0) return; k.noteT = 0.3;
    const tr = this.track, s = k.dist;
    let note = null;
    for (let a = 40; a < 150; a += 3) { const f = tr.flagAt(s + a); if (f & 1) { note = { t: 'ジャンプ！ 全開で', ic: '⤴', key: 'gap' + Math.round((s + a) / 50) }; break; } }
    if (!note) for (let a = 40; a < 130; a += 4) if (tr.lerpArr(tr.off, s + a) > 1.5) { note = { t: 'ジャンプ台', ic: '⤴', key: 'ramp' + Math.round((s + a) / 50) }; break; }
    if (!note) {
      let maxK = 0, sum = 0, at = 0;
      for (let a = 45; a < 125; a += 2) { const kk = tr.lerpArr(tr.kap, s + a); sum += kk * 2; if (Math.abs(kk) > Math.abs(maxK)) { maxK = kk; at = a; } }
      const r = Math.abs(maxK) > 1e-4 ? 1 / Math.abs(maxK) : 1e9;
      const lv = r < 20 ? 1 : r < 30 ? 2 : r < 42 ? 3 : r < 60 ? 4 : r < 90 ? 5 : 0;
      if (lv) {
        const deg = Math.abs(sum) * 57.3, dir = maxK > 0 ? '右' : '左';
        note = { t: `${dir}${lv}${lv === 1 ? ' ヘアピン' : lv === 2 ? ' きつい' : ''}${deg > 110 ? ' ロング' : ''}`, ic: maxK > 0 ? '↱' : '↰', key: dir + lv + Math.round((s + at) / 60), lv };
      } else {
        const y0 = tr.baseY(s + 40), y1 = tr.baseY(s + 90);
        if (y1 - y0 < -14) note = { t: '急な下り', ic: '↘', key: 'dn' + Math.round(s / 60) };
        else if (y1 - y0 > 14) note = { t: '急な登り', ic: '↗', key: 'up' + Math.round(s / 60) };
      }
    }
    if (note && note.key !== this.lastNote) { this.lastNote = note.key; HUD.note(note); if (note.lv && note.lv <= 2) SND.play('note'); }
  }

  fallOut(k, gap) {
    if (k.isPlayer) { SND.play('fall'); HUD.msg('回収中…', 1.2, 'small'); }
    let s = k.lastSafe;
    if (gap) { // 穴の先へ
      let d = k.dist; let n = 0;
      while ((this.track.flagAt(d) & 1) && n < 200) { d += 2; n++; }
      s = d + 3;
    }
    k.dist = s; k.d = U.clamp(this.track.lerpArr(this.track.ai, s), -3, 3); k.h = 0; k.vh = 0; k.v = 0; k.yaw = 0;
    k.baseY = null; k.wvy = 0;
    k.grounded = true; k.offEdge = false; k.fromGap = false; k.drift = 0; k.mt = 0; k.respawnT = 1.3; k.trick = false; k.hop = false;
    k.lastSafe = s;
  }

  finish(k) {
    k.finished = true; k.finishTime = this.raceT;
    if (k.isPlayer) {
      SND.play('finish'); HUD.msg('FINISH!', 3, 'go'); this.fireworks(k.model.root.position);
      if (SND.bgm) { SND.bgm.fast = 0.9; SND.bgm.trans = 0; } SND.setMode('goal'); this.horror(false);
      setTimeout(() => this.showResults(), 3500);
    }
  }

  showResults() {
    if (this.resultsShown || !this.running) return;
    this.resultsShown = true;
    if (this.cfg.onResults) this.cfg.onResults(this.results());
  }

  results() {
    if (this.battle) return this.battleResults();
    const L = this.track.open ? this.track.finishS : this.track.L * this.laps;
    return this.karts.map(k => {
      let t = k.finishTime;
      if (!k.finished) { const rem = Math.max(0, L - Math.max(0, k.dist)); t = this.raceT + rem / Math.max(15, k.vmax * 0.9); }
      return { k, t, est: !k.finished };
    }).sort((a, b) => a.t - b.t);
  }

  updateBoxes(dt) {
    for (const b of this.boxes) {
      if (!b.alive) { b.t -= dt; if (b.t <= 0) { b.alive = true; b.mesh.visible = true; b.mesh.scale.setScalar(0.1); } continue; }
      if (b.mesh.scale.x < 1) b.mesh.scale.setScalar(Math.min(1, b.mesh.scale.x + dt * 3));
      b.mesh.rotation.y += dt * 1.6; b.mesh.rotation.x += dt * 0.7;
      for (const k of this.karts) {
        if (k.respawnT > 0) continue;
        if (Math.abs(this.dDist(k.dist, b.s)) < 1.8 && Math.abs(k.d - b.d) < 1.8 && k.h < 3) {
          b.alive = false; b.t = 1.6; b.mesh.visible = false;
          for (let i = 0; i < 8; i++) this.particles.emit(b.mesh.position, new THREE.Vector3((Math.random() - 0.5) * 12, Math.random() * 10, (Math.random() - 0.5) * 12), [0xff7ad8, 0x7ad8ff, 0xffe07a][i % 3], 0.6, 1, 0.2, 12);
          if (!k.isRemote) this.chargeMagic(k, 0.08);
          if (!k.isRemote && !k.finished && this.itemCount(k) < 3) this.rollItem(k);
          break;
        }
      }
    }
  }

  updateTraffic(dt) {
    for (const c of this.traffic) {
      c.dist += c.v * dt;
      if (this.track.open && c.dist < this.track.startS + 30) c.dist = this.track.finishS - 30;
      const hw = this.track.lerpArr(this.track.hw, c.dist);
      c.d = Math.sin(this.time * 0.45 + c.ph) * hw * 0.65;
      const fl = this.track.flagAt(c.dist);
      c.mesh.visible = !(fl & (1 | 16));
      this.placeOnTrack(c.mesh, c.dist, c.d, c.h || 0, 0);
      if (c.roll) c.mesh.rotateX(-this.time * 4); else c.mesh.rotateY(Math.sin(this.time * 2 + c.ph) * 0.6);
      if (!c.mesh.visible) continue;
      for (const k of this.karts) {
        if (k.isRemote || k.respawnT > 0 || k.out || k.invT > 0) continue;
        if (Math.abs(this.dDist(k.dist, c.dist)) < c.r && Math.abs(k.d - c.d) < c.r && k.h < c.r + 1) {
          if (k.starT > 0 || k.ufoT > 0) continue;
          this.damage(k, c.kind, { noBalloon: true }); k.invT = Math.max(k.invT, 1.2);
          if (k.isPlayer) HUD.toast(c.msg);
        }
      }
    }
  }

  collideKarts() {
    const ks = this.karts;
    for (let a = 0; a < ks.length; a++) for (let b = a + 1; b < ks.length; b++) {
      const A = ks[a], B = ks[b];
      if (A.respawnT > 0 || B.respawnT > 0 || A.out || B.out) continue;
      const gr = (A.giantT > 0 ? 4 : 0) + (B.giantT > 0 ? 4 : 0) + (A.rideT > 0 || B.rideT > 0 ? 1.6 : 0) + (A.starT > 0 || B.starT > 0 ? 0.6 : 0);
      const ds = this.dDist(A.dist, B.dist);
      if (Math.abs(ds) > 2.2 + gr) continue;
      const dd = A.d - B.d;
      if (Math.abs(dd) > 1.55 + gr || Math.abs(A.h - B.h) > 1.6 + gr) continue;
      // 無敵
      const aInv = A.starT > 0 || A.ufoT > 0, bInv = B.starT > 0 || B.ufoT > 0;
      if (aInv && !bInv && !B.isRemote) { this.curSrc = A.id; this.hitKart(B, 'knock'); this.curSrc = null; continue; }
      if (bInv && !aInv && !A.isRemote) { this.curSrc = B.id; this.hitKart(A, 'knock'); this.curSrc = null; continue; }
      const wA = A.weight * (A.shrinkT > 0 ? 0.3 : 1), wB = B.weight * (B.shrinkT > 0 ? 0.3 : 1);
      if (A.shrinkT > 0 && B.shrinkT <= 0 && !A.isRemote && Math.abs(dd) < 1) { A.spinT = Math.max(A.spinT, 0.8); }
      if (B.shrinkT > 0 && A.shrinkT <= 0 && !B.isRemote && Math.abs(dd) < 1) { B.spinT = Math.max(B.spinT, 0.8); }
      const ov = 1.55 + gr - Math.abs(dd);
      const sg = Math.sign(dd || (a - b));
      const tot = wA + wB;
      const push = Math.min(ov, 0.28) ;
      if (!A.isRemote) A.d += sg * push * (wB / tot);
      if (!B.isRemote) B.d -= sg * push * (wA / tot);
      if (Math.abs(ds) < 1.2) {
        if (!A.isRemote && ds < 0) A.v *= 0.985; if (!B.isRemote && ds > 0) B.v *= 0.985;
      }
      if ((A.isPlayer || B.isPlayer) && ov > 0.7 && this.time - (this.bumpAt || 0) > 0.6) { this.bumpAt = this.time; SND.play('wall'); }
    }
  }

  updateRanks() {
    const sorted = this.battle ? this.karts.slice().sort((a, b) => (a.out - b.out) || (b.balloons - a.balloons) || (b.outT - a.outT)) : this.karts.slice().sort((a, b) => b.progress - a.progress);
    sorted.forEach((k, i) => k.rank = i);
    // ラバーバンド
    const humans = this.karts.filter(k => !k.isAI);
    const ref = humans.length ? humans.reduce((s, k) => s + k.dist, 0) / humans.length : 0;
    for (const k of this.karts) {
      if (!k.isAI) { k.rb = 1; continue; }
      const diff = ref - k.dist;
      k.rb = 1 + U.clamp(diff / 260, -0.09, 0.11);
    }
  }

  // ----- リモート -----
  remoteUpdate(k, dt) {
    const n = k.netT; if (!n) return;
    const L = this.track.L;
    let target = n.dist + n.v * Math.min(0.25, (performance.now() - n.at) / 1000);
    let diff = target - k.dist;
    if (Math.abs(diff) > 30) k.dist = target; else k.dist += diff * Math.min(1, dt * 10);
    k.d = U.damp(k.d, n.d, 10, dt); k.h = U.damp(k.h, n.h, 12, dt); k.yaw = U.damp(k.yaw, n.yaw, 10, dt); k.v = n.v;
    k.drift = n.dr; k.mt = n.mt; k.boostT = n.b ? 0.1 : 0; k.boostCol = n.bc || 1; k.starT = n.st ? 0.2 : 0; k.shrinkT = n.sh ? 0.2 : 0; k.ufoT = n.u ? 0.2 : 0;
    k.spinT = n.sp ? 0.2 : 0; k.knockT = n.kn ? 0.2 : 0; k.grounded = n.g; k.respawnT = n.rs ? 0.2 : 0;
    k.slide = U.damp(k.slide, k.drift * 0.42, 6, dt);
    k.input.steer = n.s || 0;
    if (n.fin && !k.finished) { k.finished = true; k.finishTime = n.ft; }
    k.lap = Math.floor(k.dist / L) + 1;
  }

  // ----- 見た目 -----
  visual(k, dt) {
    const tr = this.track, fr = tr.frame(k.dist, this.fr);
    const m = k.model;
    k.spinVis += (k.spinT > 0 ? 16 : 0) * dt;
    if (k.wobbleT > 0) k.spinVis = Math.sin(this.time * 38) * 0.28 * (k.wobbleT / 0.5); if (k.spinT <= 0) k.spinVis = U.damp(k.spinVis, Math.round(k.spinVis / (Math.PI * 2)) * Math.PI * 2, 8, dt);
    k.flipVis = k.knockT > 0 ? k.flipVis + 9 * dt : U.damp(k.flipVis, Math.round(k.flipVis / (Math.PI * 2)) * Math.PI * 2, 10, dt);
    const fy = k.yaw + k.slide + k.spinVis;
    const F = this.tmp.a.copy(fr.t).multiplyScalar(Math.cos(fy)).addScaledVector(fr.r, Math.sin(fy));
    const Lf = this.tmp.b.crossVectors(fr.u, F);
    this.tmp.m.makeBasis(Lf, fr.u, F);
    m.root.quaternion.setFromRotationMatrix(this.tmp.m);
    if (k.flipVis) m.root.rotateX(-k.flipVis);
    if (k.stumbleT > 0) m.root.rotateX(-Math.sin(k.stumbleT / 0.35 * Math.PI) * 0.35);
    m.root.rotateZ(k.steerVis * (k.drift ? 0.2 : 0.09) * Math.min(1, Math.abs(k.v) / 25));
    if (!k.grounded && !k.trick) m.root.rotateX(U.clamp(-k.vh * 0.02, -0.3, 0.3));
    if (k.trick) m.root.rotateZ(k.trickT * 14);
    const lift = k.respawnT > 0 ? k.respawnT * 6 : 0;
    m.root.position.copy(fr.p).addScaledVector(fr.r, k.d).addScaledVector(fr.u, k.h + lift + (k.ufoT > 0 ? 0 : 0));
    const sc = (k.giantT > 0 ? 10 : k.shrinkT > 0 ? 0.5 : 1) * 1.2;
    const cur = k.scaleBase = U.damp(k.scaleBase ?? 1, sc, 5, dt);
    let gx = 1, gz = 1, gy = 1;
    if (k.puffT > 0) { k.puffT -= dt; const p = 1 + Math.min(1.5, k.puffT * 1.4); gx = gy = gz = p; }
    if (k.stretchT > 0) { k.stretchT -= dt; gz = 1 + Math.abs(Math.sin((0.6 - k.stretchT) * 18)) * 1.2; gx = 0.65; }
    m.root.scale.set(cur * gx * (1 + 0.12 * k.squash), (k.flatT > 0 ? cur * 0.18 : cur) * gy * (1 - 0.28 * k.squash), cur * gz * (1 + 0.12 * k.squash));
    m.root.visible = !k.out && !(k.respawnT > 0 && Math.floor(this.time * 15) % 2) && !(k.invT > 0 && this.battle && Math.floor(this.time * 20) % 2);
    this.visualExtra(k, fr, dt);
    // 影
    const so = tr.lerpArr(tr.off, k.dist);
    const gap = tr.flagAt(k.dist) & 1;
    k.shadow.visible = !gap && !k.offEdge;
    k.shadow.position.copy(fr.p).addScaledVector(fr.r, k.d).addScaledVector(fr.u, so + 0.05);
    this.tmp.m.makeBasis(fr.r, fr.t, fr.u); k.shadow.quaternion.setFromRotationMatrix(this.tmp.m);
    const shs = Math.max(0.3, 1 - (k.h - so) * 0.08) * sc; k.shadow.scale.set(shs, shs, shs);
    // ホイール
    k.wheelRot += k.v * dt / 0.32;
    k.steerVis = U.damp(k.steerVis, k.isPlayer ? (k.steerS || 0) : (k.input.steer || 0), 10, dt);
    for (const w of m.kart.wheels) { w.tire.parent.rotation.x = k.wheelRot; if (w.front) w.g.rotation.y = -k.steerVis * 0.45; }
    m.drv.rotation.z = -k.steerVis * 0.18;
    if (k.wet && !k.out) { // 波でゆらゆら・船首が上がる・航跡しぶき
      const bob = Math.sin(this.time * 3.1 + k.id.length) * 0.07 * (k.grounded ? 1 : 0);
      m.root.position.addScaledVector(fr.u, bob);
      if (k.grounded) m.root.rotateX(-Math.min(0.13, Math.abs(k.v) * 0.0032) + Math.sin(this.time * 2.3 + k.id.length) * 0.025);
      const camD = this.player ? m.root.position.distanceTo(this.camera.position) : 30;
      if (k.grounded && Math.abs(k.v) > 9 && Math.random() < (k.isPlayer ? 0.08 : 0.2) && camD < 70 && (k.isPlayer || camD > 14)) {
        const F = this.fwdVec(k), R = fr.r, sd = Math.random() < 0.5 ? -1 : 1;
        this.particles.emit(m.root.position.clone().addScaledVector(F, -1.4).addScaledVector(R, sd * 0.6), R.clone().multiplyScalar(sd * (2 + Math.random() * 3)).addScaledVector(F, -2).add(new THREE.Vector3(0, 1.5 + Math.random() * 2, 0)), 0xffffff, 0.28, 0.45, 0.3, 12);
      }
    }
    m.anim(this.time + k.id.length);
    // ブースト炎
    const bc = k.ufoT > 0 ? 0x7dffb0 : k.starT > 0 ? 0xffe060 : MT_COL[Math.max(1, k.boostCol)];
    for (const f of m.kart.flames) { f.visible = k.boostT > 0 || k.ufoT > 0; f.material.color.setHex(bc); f.scale.set(1, 1 + Math.random() * 0.8, 1); }
    // 無敵
    k.glow.visible = k.starT > 0;
    if (k.starT > 0) { k.glow.position.copy(m.root.position).addScaledVector(fr.u, 1); k.glow.material.color.setHSL((this.time * 2) % 1, 1, 0.6); }
    // UFO
    if (k.ufoT > 0 && (k.isPlayer || !this.ufoMesh.userData.owner || this.ufoMesh.userData.owner === k.id)) {
      this.ufoMesh.visible = true; this.ufoMesh.userData.owner = k.id;
      this.ufoMesh.position.copy(m.root.position).addScaledVector(fr.u, 4.2); this.ufoMesh.quaternion.copy(m.root.quaternion); this.ufoMesh.rotateY(this.time * 4);
    } else if (this.ufoMesh.userData.owner === k.id) { this.ufoMesh.visible = false; this.ufoMesh.userData.owner = null; }
    // ドリフト火花
    if (k.drift && k.grounded && Math.random() < 0.8) {
      const col = MT_COL[k.mt];
      for (const sd of [-1, 1]) {
        const p = this.tmp.c.copy(m.root.position).addScaledVector(F, -1.0).addScaledVector(Lf, sd * 0.8).addScaledVector(fr.u, 0.2);
        const vel = new THREE.Vector3().copy(F).multiplyScalar(-4).addScaledVector(fr.u, 3 + Math.random() * 3).addScaledVector(Lf, (Math.random() - 0.5) * 4);
        this.particles.emit(p, vel, col, 0.25, k.mt ? 0.9 : 0.5, 0.1, 10);
      }
    }
    if (k.drift && k.grounded && Math.random() < (k.isPlayer ? 0.95 : 0.45)) {   // タイヤの煙
      for (const sd of [-1, 1]) {
        const p = this.tmp.c.copy(m.root.position).addScaledVector(F, -1.2).addScaledVector(Lf, sd * 0.9).addScaledVector(fr.u, 0.35);
        const vel = new THREE.Vector3().copy(F).multiplyScalar(-2 - Math.random() * 2).addScaledVector(fr.u, 1.2 + Math.random() * 1.6).addScaledVector(Lf, -k.drift * (2 + Math.random() * 2));
        this.particles.emit(p, vel, this.smokeCol || 0xd8d4cc, 1.1 + Math.random() * 0.5, 0.9, 3.6 + Math.random() * 1.5, -0.6, false);
      }
    }
    if (k.boostT > 0 && Math.random() < 0.6) {
      const p = this.tmp.c.copy(m.root.position).addScaledVector(F, -1.7).addScaledVector(fr.u, 0.5);
      this.particles.emit(p, new THREE.Vector3().copy(F).multiplyScalar(-6), bc, 0.25, 1.2, 0.2, 0);
    }
    if (k.starT > 0 && Math.random() < 0.4) this.particles.emit(m.root.position.clone().addScaledVector(fr.u, 1 + Math.random()), new THREE.Vector3((Math.random() - 0.5) * 6, 3, (Math.random() - 0.5) * 6), 0xffffff, 0.4, 0.7, 0.1, 0);
  }

  spark(k, col, n) {
    const pos = k.model.root.position;
    for (let i = 0; i < n; i++) this.particles.emit(pos, new THREE.Vector3((Math.random() - 0.5) * 12, Math.random() * 8, (Math.random() - 0.5) * 12), col, 0.4, 0.8, 0.1, 15);
  }
  smokeBurst(k, n) {
    const p = k.model.root.position;
    for (let i = 0; i < n; i++) this.particles.emit(p.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2.5, 0.4, (Math.random() - 0.5) * 2.5)), new THREE.Vector3((Math.random() - 0.5) * 6, 1 + Math.random() * 2.5, (Math.random() - 0.5) * 6), this.smokeCol || 0xd8d4cc, 1.3, 1.2, 4.5, -0.5, false);
    if (k.isPlayer) SND.play('skid');
  }
  dust(k, col) {
    if (k.wet) col = 0xeaf6ff;
    const p = k.model.root.position.clone();
    this.particles.emit(p, new THREE.Vector3((Math.random() - 0.5) * 3, 2 + Math.random() * 2, (Math.random() - 0.5) * 3), col, 0.6, 1.0, 2.5, 0, false);
  }
  bubble(k) {
    const p = k.model.root.position.clone(); p.y += 1;
    this.particles.emit(p, new THREE.Vector3((Math.random() - 0.5) * 2, 4 + Math.random() * 3, (Math.random() - 0.5) * 2), 0xbfe8ff, 1.2, 0.4, 0.8, -1);
  }

  // ----- カメラ -----
  updateCamera(dt) {
    const k = this.player || this.karts[0];
    if (!k) return;
    const fr = this.track.frame(k.dist, this.fr);
    const fy = k.yaw + k.slide * 0.35 + (k.spinT > 0 ? 0 : 0);
    const F = new THREE.Vector3().copy(fr.t).multiplyScalar(Math.cos(fy)).addScaledVector(fr.r, Math.sin(fy));
    const kp = k.model.root.position;
    this.lookBackT = Math.max(0, (this.lookBackT || 0) - dt);
    const look = Input.st.look || this.lookBackT > 0;
    const back = look ? -1 : 1;
    const big = Math.max(1, (k.scaleBase || 1.2) / 1.2, k.rideT > 0 ? 1.45 : 1);   // 巨大化中はカメラも引く（画面が埋まらないように）
    const dist = ((innerWidth < innerHeight ? 6.4 : 5.7) + Math.min(1.3, Math.max(0, k.v) * 0.012) + (k.boostT > 0 ? 0.6 : 0)) * big;
    const want = new THREE.Vector3().copy(kp).addScaledVector(F, -dist * back).addScaledVector(fr.u, (2.35 + (this.started ? 0 : 0.6)) * big);
    const lookAt = new THREE.Vector3().copy(kp).addScaledVector(F, 3.5 * back * big).addScaledVector(fr.u, 1.1 * big);
    if (!this.camInit || look !== this.lastLook) { this.camPos.copy(want); this.camUp.copy(fr.u); this.camLook.copy(lookAt); this.camInit = true; this.lastLook = look; }
    const kk = 1 - Math.exp(-dt * 9);
    this.camPos.lerp(want, kk); this.camLook.lerp(lookAt, 1 - Math.exp(-dt * 16));
    this.camUp.lerp(fr.u, 1 - Math.exp(-dt * 5)).normalize();
    const c = this.camera;
    c.position.copy(this.camPos);
    if (HUD.shakeT > 0) c.position.add(new THREE.Vector3((Math.random() - 0.5), (Math.random() - 0.5), (Math.random() - 0.5)).multiplyScalar(HUD.shakeT * 0.8));
    c.up.copy(this.camUp); c.lookAt(this.camLook);
    const port = innerWidth < innerHeight;
    const fov = (port ? 84 : 68) + Math.min(14, Math.max(0, k.v) * 0.16) + (k.boostT > 0 ? 6 : 0);
    c.fov = U.damp(c.fov, fov, 4, dt); c.updateProjectionMatrix();
    // 水中/トンネル演出
    const def = this.def, sc = this.scene;
    if (!WATER_MODE && def.water != null && c.position.y < def.water) { sc.fog.color.setHex(def.waterColor ? new THREE.Color(def.waterColor).multiplyScalar(0.5).getHex() : 0x1a6aa8); sc.fog.near = 5; sc.fog.far = 160; }
    else { sc.fog.color.copy(this.baseFog.c); sc.fog.near = this.baseFog.near; sc.fog.far = this.baseFog.far; }
    if (this.track.sky) this.track.sky.position.copy(c.position);
  }

  render() {
    if (!this.scene) return;
    this.renderer.render(this.scene, this.camera);
  }
}

// ---------- HUD ----------
const HUD = {
  el: {}, shakeT: 0, msgT: 0,
  init() {
    for (const id of ['hud', 'hpos', 'hlap', 'htime', 'hitem', 'hitemi', 'hitemn', 'hspeed', 'hmsg', 'hmap', 'hink', 'hflash', 'hlines', 'hmt']) this.el[id] = document.getElementById(id);
    this.mapCtx = this.el.hmap.getContext('2d');
  },
  setup(g) {
    this.el.hud.style.display = 'block';
    const tr = g.track, b = tr.bounds;
    const W = 170, pad = 10;
    const sx = (W - pad * 2) / Math.max(b.maxX - b.minX, b.maxZ - b.minZ);
    this.map = { sx, ox: pad + ((W - pad * 2) - (b.maxX - b.minX) * sx) / 2 - b.minX * sx, oz: pad + ((W - pad * 2) - (b.maxZ - b.minZ) * sx) / 2 - b.minZ * sx };
    const cv = document.createElement('canvas'); cv.width = cv.height = W;
    const c = cv.getContext('2d');
    c.lineCap = c.lineJoin = 'round';
    for (const [w, col] of [[9, 'rgba(0,0,0,0.35)'], [5, 'rgba(255,255,255,0.95)']]) {
      c.strokeStyle = col; c.lineWidth = w; c.beginPath();
      for (let j = 0; j <= tr.N; j += 3) { const q = j % tr.N; const x = tr.P[q * 3] * sx + this.map.ox, y = tr.P[q * 3 + 2] * sx + this.map.oz; j ? c.lineTo(x, y) : c.moveTo(x, y); }
      if (!tr.open) c.closePath(); c.stroke();
    }
    this.mapBg = cv;
    this.el.hink.style.opacity = 0;
  },
  hide() { this.el.hud.style.display = 'none'; this.horror(false); this.clearBlind(); },
  magic(k) {
    const v = Math.min(1, k.magic || 0), full = v >= 1, M = MAGIC[k.ch.id];
    for (const id of ['bMagic', 'hmagic']) {
      const e = document.getElementById(id); if (!e) continue;
      e.style.setProperty('--p', (v * 100).toFixed(1) + '%'); e.classList.toggle('full', full);
      if (id === 'bMagic') { const pc = full ? '' : Math.floor(v * 100) + '%'; if (e.dataset.pct !== pc) e.dataset.pct = pc; const sm = e.querySelector('small'); const tx = full ? '発動！' : '魔法'; if (sm && sm.textContent !== tx) sm.textContent = tx; }
    }
    const n = document.getElementById('hmagicN'); if (n && M && n.textContent !== M.name) n.textContent = M.name;
  },
  cutin(k, M) {
    const e = document.getElementById('hcutin'); if (!e) return;
    e.innerHTML = `<div class="cbg" style="--mc:#${M.col.toString(16).padStart(6, '0')}"></div><img src="${UI.thumbs[k.ch.id]}" alt=""><div class="ctx"><small>${k.ch.rare ? '★ RARE MAGIC ★' : 'MAGIC'}</small><b>${M.name}</b><span>「${M.line}」</span></div>`;
    e.className = ''; void e.offsetWidth; e.className = 'on' + (k.ch.rare ? ' rare' : '');
  },
  eraser() { const e = document.getElementById('hfun'); e.innerHTML = '<div class="eraser">消</div>'; e.className = 'on er'; setTimeout(() => e.className = '', 1600); },
  slash() { const e = document.getElementById('hfun'); e.innerHTML = '<div class="slash"></div>'; e.className = 'on sl'; setTimeout(() => e.className = '', 900); },
  note(n) { const e = document.getElementById('hnote'); if (!e) return; e.innerHTML = `<i>${n.ic}</i><b>${n.t}</b>`; e.className = ''; void e.offsetWidth; e.className = 'on' + (n.lv && n.lv <= 2 ? ' hot' : n.lv ? ' curve' : ''); },
  short(t) {
    t = String(t).replace(/（[^）]*）|\([^)]*\)/g, '').replace(/「|」/g, '').trim();
    const cut = t.search(/[！!。…]/); if (cut > 3) t = t.slice(0, cut + (t[cut] === '！' || t[cut] === '!' ? 1 : 0));
    return t.length > 15 ? t.slice(0, 14) + '…' : t;
  },
  toast(t, raw) { const box = document.getElementById('htoasts'); const e = document.createElement('div'); e.className = 'toast' + (raw ? ' hitt' : ''); e.textContent = raw ? t : this.short(t); box.appendChild(e); while (box.children.length > 2) box.firstChild.remove(); setTimeout(() => e.remove(), 1900); },
  blind(style) { const e = document.getElementById('hblind'); e.className = 'on ' + style; clearTimeout(this.bT); },
  clearBlind() { const e = document.getElementById('hblind'); if (e) e.className = ''; },
  status(k) {
    const cv = document.getElementById('cv');
    if (k.blindT <= 0 && document.getElementById('hblind').className) this.clearBlind();
    const blur = k.eyeburnT > 0 ? 6 : 0;
    const f = (blur ? `blur(${blur}px) ` : '') + (k.gasT > 0 ? 'hue-rotate(60deg) saturate(1.6) ' : '') + (k.reverseT > 0 ? 'invert(0.15) ' : '');
    if (cv.style.filter !== f) cv.style.filter = f;
    document.getElementById('hgas').style.opacity = k.gasT > 0 ? 0.55 : 0;
  },
  status(k) {
    const e = document.getElementById('hstat'); if (!e) return;
    const L = [[k.rideT, '🚀', 'ミサイル爆走'], [k.rideT > 0 ? 0 : k.starT, '⭐', '無敵'], [k.shieldT, '🩹', 'バリア'], [k.giantT, '🫛', '巨大化'], [k.shrinkT, '🐜', 'ちびっこ'], [k.ghostT, '👻', 'すり抜け'], [k.hoverT, '🟪', '浮遊'], [k.boostT > 0.25 && !(k.rideT > 0) ? k.boostT : 0, '💨', '加速'],
      [k.blindT, '🙈', '視界わるい'], [k.sleepT, '💤', '止まってる'], [k.gasT, '☠️', '毒ガス'], [k.reverseT, '🔄', '操作が逆'], [k.windT, '🌀', '強風'], [k.wiggleT, '〰️', 'くねくね'], [k.slick ? 9 : 0, '🫘', 'ねばねば']];
    let h = ''; for (const [t, ic, n] of L) if (t > 0) h += `<span class="${['🙈', '💤', '☠️', '🔄', '🌀', '〰️', '🫘', '🐜'].includes(ic) ? 'bad' : 'good'}">${ic} ${n}${t < 9 ? ' <small>' + t.toFixed(1) + '秒</small>' : ''}</span>`;
    if (h !== this.statH) { this.statH = h; e.innerHTML = h; }
  },
  hitMark() { const e = document.getElementById('hhit'); if (!e) return; e.classList.remove('on'); void e.offsetWidth; e.classList.add('on'); },
  itemCard(icon, name, line) { const e = document.getElementById('hicard'); if (!e) return; e.innerHTML = `<i>${icon}</i><div><b>${name}</b><span>${this.short(line || '')}</span></div>`; e.classList.remove('on'); void e.offsetWidth; e.classList.add('on'); },
  horror(on) { const e = document.getElementById('hhorror'); if (e) e.classList.toggle('on', on); },
  banner(name, line) { const e = document.getElementById('hbanner'); e.innerHTML = `<b>${name}</b><span>${this.short(line)}</span>`; e.className = 'on'; clearTimeout(this.banT); this.banT = setTimeout(() => e.className = '', 3200); },
  glitch() { const e = document.getElementById('hflash'); e.style.transition = 'none'; e.style.background = '#000'; e.style.opacity = 0.7; requestAnimationFrame(() => { e.style.transition = 'opacity 0.3s'; e.style.opacity = 0; setTimeout(() => e.style.background = '#fff', 300); }); },
  msg(t, dur, cls) { const e = this.el.hmsg; e.textContent = t; e.className = 'show ' + (cls || ''); this.msgT = dur; },
  shake(a) { this.shakeT = Math.max(this.shakeT, a); },
  flash() { const e = this.el.hflash; e.style.transition = 'none'; e.style.opacity = 0.9; requestAnimationFrame(() => { e.style.transition = 'opacity 0.8s'; e.style.opacity = 0; }); },
  ink() { const e = this.el.hink; e.style.transition = 'none'; e.style.opacity = 0.5; setTimeout(() => { e.style.transition = 'opacity 2.5s'; e.style.opacity = 0; }, 2000); },
  fmt(t) { if (t < 0) t = 0; const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + s.toFixed(3).padStart(6, '0'); },
  update(g, dt) {
    this.shakeT = Math.max(0, this.shakeT - dt);
    if (this.msgT > 0) { this.msgT -= dt; if (this.msgT <= 0) this.el.hmsg.className = ''; }
    const k = g.player; if (!k) return;
    this.magic(k);
    this.status(k);
    this.el.hpos.innerHTML = (k.rank + 1) + '<small>位</small>';
    this.el.hpos.className = 'r' + Math.min(k.rank + 1, 4);
    if (g.battle) {
      this.el.hlap.innerHTML = '🎈×' + k.balloons;
      const bt = Math.max(0, g.battleT); this.el.htime.textContent = '残り ' + Math.floor(bt / 60) + ':' + String(Math.floor(bt % 60)).padStart(2, '0') + '　👤' + g.karts.filter(o => !o.out).length;
    } else {
      if (g.track.open) { const togo = Math.max(0, g.track.finishS - Math.max(g.track.startS, k.dist)); this.el.hlap.innerHTML = '🏁 残り <b>' + (togo >= 1000 ? (togo / 1000).toFixed(2) + '</b>km' : Math.round(togo) + '</b>m'); }
      else this.el.hlap.textContent = 'LAP ' + U.clamp(k.lap, 1, g.laps) + '/' + g.laps;
      this.el.htime.textContent = this.fmt(k.finished ? k.finishTime : g.raceT);
    }
    this.el.hspeed.innerHTML = Math.round(Math.abs(k.v) * 3.6) + '<small>km/h</small>';
    if (k.rollT > 0) { const keys = Object.keys(g.battle ? BATTLE_TABLE : ITEMS).filter(x => !ITEMS[x].sp); this.el.hitemi.textContent = ITEMS[keys[Math.floor(g.time * 14) % keys.length]].icon; this.el.hitemn.textContent = ''; }
    else if (k.item) { this.el.hitemi.textContent = ITEMS[k.item].icon; this.el.hitemn.textContent = k.itemN > 1 ? '×' + k.itemN : ''; }
    else { this.el.hitemi.textContent = ''; this.el.hitemn.textContent = ''; }
    for (let i = 0; i < 2; i++) { const e = document.getElementById('hbag' + i); if (!e) continue; const b = k.bag && k.bag[i]; const ic = b ? ITEMS[b.id].icon + (b.n > 1 ? '<small>×' + b.n + '</small>' : '') : ''; if (e.innerHTML !== ic) e.innerHTML = ic; e.classList.toggle('has', !!b); }
    const bi = document.getElementById('bItemI'); if (bi) { const ic = this.el.hitemi.textContent || '🎁'; if (bi.textContent !== ic) bi.textContent = ic; bi.parentNode.style.opacity = this.el.hitemi.textContent ? 1 : 0.55; }
    this.el.hlines.style.opacity = k.boostT > 0 || k.ufoT > 0 ? 1 : Math.max(0, (k.v - k.vmax * 1.2) / (k.vmax * 0.2));
    this.el.hmt.style.background = k.drift ? '#' + MT_COL[k.mt].toString(16).padStart(6, '0') : 'transparent';
    const fe = document.getElementById('hflowb'); if (fe) { fe.style.width = (k.flow * 100) + '%'; fe.parentNode.classList.toggle('max', k.flow >= 0.99); }
    this.el.hmt.style.width = k.drift ? Math.min(100, k.driftCharge / 3 * 100) + '%' : '0';
    // ミニマップ
    const c = this.mapCtx, mp = this.map;
    c.clearRect(0, 0, 170, 170); c.drawImage(this.mapBg, 0, 0);
    const sorted = g.karts.slice().sort((a, b) => (a.isPlayer ? 1 : 0) - (b.isPlayer ? 1 : 0));
    for (const o of sorted) {
      if (o.out) continue;
      const p = o.model.root.position;
      const x = p.x * mp.sx + mp.ox, y = p.z * mp.sx + mp.oz;
      c.fillStyle = '#' + o.ch.color.toString(16).padStart(6, '0');
      c.strokeStyle = o.isPlayer ? '#ff2a5a' : o.isRemote ? '#2a8aff' : '#222';
      c.lineWidth = o.isPlayer ? 3 : 1.5;
      if (o.isPlayer) { const F = g.fwdVec(o), a = Math.atan2(F.z, F.x); c.save(); c.translate(x, y); c.rotate(a); c.beginPath(); c.moveTo(10, 0); c.lineTo(-6, 6.5); c.lineTo(-3, 0); c.lineTo(-6, -6.5); c.closePath(); c.fillStyle = '#ff2a5a'; c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 2; c.stroke(); c.restore(); }
      else { c.beginPath(); c.arc(x, y, 4, 0, 7); c.fill(); c.stroke(); }
      if (g.battle && !o.isPlayer) { c.fillStyle = '#fff'; c.font = 'bold 9px sans-serif'; c.fillText(o.balloons, x + 5, y - 4); }
    }
    for (const n of g.npcs || []) { const p = n.m.g.position; c.fillStyle = '#000'; c.font = '12px sans-serif'; c.fillText('👻', p.x * mp.sx + mp.ox - 6, p.z * mp.sx + mp.oz + 4); }
  },
};
