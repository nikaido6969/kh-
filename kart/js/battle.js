// ===== 風船バトル & 見た目追加 =====
const BATTLE_TIME = 180;
Object.assign(Game.prototype, {
  hitKart(k, kind) { this.damage(k, kind, {}); },

  setupBattle() {
    const L = this.track.L, n = this.karts.length;
    this.karts.forEach((k, i) => {
      k.dist = i * L / n + 5; k.d = ((i % 3) - 1) * 10; k.yaw = 0; k.lastSafe = k.dist; k.balloons = 10;
      const g = new THREE.Group(); k.balGroup = g; k.bal = [];
      const base = new THREE.Color(k.ch.color);
      for (let j = 0; j < 10; j++) {
        const c = base.clone().offsetHSL((j % 5) * 0.12, 0.2, 0.05);
        const b = new THREE.Group();
        const sp = new THREE.Mesh(GEO.sph(0.34, 10, 8), new THREE.MeshStandardMaterial({ color: c, roughness: 0.25, metalness: 0.1, emissive: c, emissiveIntensity: 0.15 }));
        sp.scale.set(1, 1.2, 1); b.add(sp);
        const st = new THREE.Mesh(GEO.cyl(0.01, 0.01, 1.1, 3), U.mat(0xffffff)); st.position.y = -0.85; b.add(st);
        const a = (j - 4.5) * 0.3;
        b.position.set(Math.sin(a) * 1.2, 2.3 + (j % 2) * 0.5, -0.5 - Math.cos(a) * 0.6);
        g.add(b); k.bal.push(b);
      }
      k.model.root.add(g);
    });
    this.battleT = BATTLE_TIME; this.battleEnd = false;
    this.setupObstacles();
  },

  setupObstacles() {
    const tr = this.track, def = this.def, types = def.obstacles || ['rock'], rng = U.rng(def.id.length * 13 + 5);
    const OB = { rock: [2.3, 1.4], bigtree: [2.8, 0.5], bush: [1.8, 1.3], moonrock: [2.2, 1.7], coral: [1.9, 1.5], pillar: [2.8, 0.6], lavarock: [2.1, 1.5], crystal: [1.9, 1.7], lollipop: [1.3, 1], mushroom: [2.3, 0.7], flowerclump: [1.3, 1.3], asteroid: [3, 0.45], tentacle_s: [1.5, 1.5], tree: [1.5, 1], pine: [1.5, 1], coralbig: [2, 1], palm: [1.2, 1], cloudlet: [2, 1.4], crater: null };
    const n = Math.round(U.clamp(tr.L * tr.hw[0] * 2 / 1900, 12, 60));
    this.obstacles = [];
    let tries = 0;
    while (this.obstacles.length < n && tries++ < n * 20) {
      const type = types[Math.floor(rng() * types.length)], spec = OB[type]; if (spec === null) continue;
      const [r, sc] = spec || [2, 1];
      const j = Math.floor(rng() * tr.N); if (tr.flags[j] & (1 | 8 | 16)) continue;
      const s = j * tr.ds, d = (rng() * 2 - 1) * (tr.hw[j] - 6);
      if (tr.itemRows.some(ir => Math.abs(ir * tr.ds - s) < 9)) continue;
      if (this.karts.some(k => Math.abs(this.dDist(k.dist, s)) < 10 && Math.abs(k.d - d) < 8)) continue;
      if (this.obstacles.some(o => Math.abs(this.dDist(o.s, s)) < 9 && Math.abs(o.d - d) < 9)) continue;
      const g = new THREE.Group(); const parts = DECO[type] ? DECO[type]() : DECO.rock();
      for (const p of parts) { const m = new THREE.Mesh(p.geo, p.mat); m.applyMatrix4(p.m); m.castShadow = true; g.add(m); }
      g.scale.setScalar(sc * (0.9 + rng() * 0.3)); this.scene.add(g);
      this.placeOnTrack(g, s, d, tr.lerpArr(tr.off, s) * 0, 0); g.rotateY(rng() * 6.28);
      this.obstacles.push({ s, d, r, g });
    }
  },

  hitObstacle(dist, d, pad = 0) {
    if (!this.obstacles) return null;
    for (const o of this.obstacles) { const dx = this.dDist(dist, o.s), dd = d - o.d; if (Math.abs(dx) < o.r + pad && Math.abs(dd) < o.r + pad && dx * dx + dd * dd < (o.r + pad) * (o.r + pad)) return o; }
    return null;
  },

  updateBalloons(k) { if (k.bal) k.bal.forEach((b, j) => b.visible = j < k.balloons); },

  popBalloons(k, n) {
    for (let i = 0; i < n && k.balloons > 0; i++) {
      k.balloons--;
      const b = k.bal && k.bal[k.balloons];
      if (b) { const p = new THREE.Vector3(); b.getWorldPosition(p); for (let q = 0; q < 12; q++) this.particles.emit(p, new THREE.Vector3((Math.random() - 0.5) * 14, Math.random() * 10, (Math.random() - 0.5) * 14), k.ch.color, 0.5, 1, 0.2, 10); }
    }
    this.updateBalloons(k);
    SND.play('pop');
    if (k.balloons <= 0 && !k.out) {
      k.out = true; k.outT = this.raceT;
      this.spark(k, 0xffffff, 40);
      if (k.isPlayer) { HUD.msg('風船ゼロ…脱落！', 2.5, 'final'); SND.play('fate'); }
      else if (this.player) HUD.toast(`💥 ${k.name} 脱落！`);
    }
  },

  updateBattle(dt) {
    if (this.obstacles) for (const k of this.karts) {
      if (k.isRemote || k.out || k.h > 3) continue;
      const pad = 1.1 * (k.giantT > 0 ? 4 : 1);
      const o = this.hitObstacle(k.dist, k.d, pad); if (!o) continue;
      const dx = this.dDist(k.dist, o.s), dd = k.d - o.d, len = Math.hypot(dx, dd) || 1, pen = o.r + pad - len;
      k.dist += dx / len * pen; k.d += dd / len * pen;
      const into = (Math.cos(k.yaw) * dx + Math.sin(k.yaw) * dd) / len;
      if (into < -0.2) { k.v *= 0.93; k.yaw += (Math.sin(k.yaw) * dx - Math.cos(k.yaw) * dd > 0 ? -1 : 1) * 1.6 * dt; if (k.isPlayer && k.v > 10 && this.time - (this.obAt || 0) > 0.5) { this.obAt = this.time; SND.play('wall'); } }
    }
    if (!this.started || this.battleEnd) return;
    this.battleT -= dt;
    const alive = this.karts.filter(k => !k.out);
    if (this.battleT <= 30 && !this.lastCall) { this.lastCall = true; HUD.msg('残り30秒！', 1.5, 'final'); if (SND.bgm) SND.bgm.fast = 1.15; }
    if (alive.length <= 1 || this.battleT <= 0 || (this.player && this.player.out)) {
      this.battleEnd = true;
      const win = alive.length === 1 ? alive[0] : null;
      const iWon = this.player && !this.player.out && (win === this.player || this.player.rank === 0);
      HUD.msg(iWon ? '勝利！🎉' : 'しゅうりょう！', 3, 'go'); if (iWon) this.fireworks(this.player.model.root.position);
      SND.play('finish'); if (SND.bgm) SND.bgm.fast = 1;
      setTimeout(() => this.showResults(), this.player && this.player.out ? 2000 : 3200);
    }
  },

  battleResults() {
    return this.karts.slice().sort((a, b) => a.rank - b.rank).map(k => ({ k, t: k.balloons, est: false, battle: true }));
  },

  battleAI(k, dt) {
    const tr = this.track, inp = k.input;
    if (k.out) { inp.accel = false; inp.steer = 0; return; }
    const s = tr.wrap(k.dist);
    let tgt = null, tDist = 1e9, tD = 0;
    // 標的：近い敵（プレイヤー優先気味）
    for (const o of this.karts) {
      if (o === k || o.out) continue;
      const dd = Math.hypot(this.dDist(o.dist, k.dist), o.d - k.d) * (o.isPlayer ? 0.95 : 1);
      if (dd < tDist) { tDist = dd; tgt = o; }
    }
    let ds = 30, dl = 0;
    if (!k.item && k.rollT <= 0) { // アイテム箱を取りに行く
      let bb = null, bd = 90;
      for (const b of this.boxes) { if (!b.alive) continue; const dd = Math.hypot(this.dDist(b.s, k.dist), b.d - k.d); if (dd < bd) { bd = dd; bb = b; } }
      if (bb && (bd < tDist || !tgt)) { ds = this.dDist(bb.s, k.dist); dl = bb.d - k.d; }
      else if (tgt) { ds = this.dDist(tgt.dist, k.dist); dl = tgt.d - k.d; }
    } else if (tgt) { ds = this.dDist(tgt.dist, k.dist); dl = tgt.d - k.d; }
    if (k.balloons <= 2 && tgt && tDist < 25) { ds = -ds; dl = -dl; } // 逃げる
    if (Math.abs(ds) < 0.5) ds = 0.5;
    if (this.obstacles) { const fwd = Math.cos(k.yaw) >= 0 ? 1 : -1; for (const o of this.obstacles) { const ox = this.dDist(o.s, k.dist) * fwd, od = o.d - k.d; if (ox > 0 && ox < 16 && Math.abs(od) < o.r + 2.5) { dl += (od > 0 ? -1 : 1) * (o.r + 4) * 2; ds = Math.max(Math.abs(ds), 8) * Math.sign(ds || 1); break; } } }
    let des = Math.atan2(dl, ds);
    const edge = tr.hw[Math.floor(s / tr.ds) % tr.N] + tr.sh[0] - 5;
    if (Math.abs(k.d) > edge && Math.sign(Math.sin(des)) === Math.sign(k.d)) des = Math.atan2(-k.d * 0.5, Math.cos(des) >= 0 ? 10 : -10);
    const kap = tr.lerpArr(tr.kap, s);
    const turnRate = k.turn * Math.min(1, Math.abs(k.v) / 13) || 0.3;
    const err = U.wrapA(des - k.yaw);
    inp.steer = U.clamp((err * 3 + kap * k.v * Math.cos(k.yaw)) / Math.max(0.4, turnRate), -1, 1);
    inp.accel = true; inp.brake = false; inp.drift = false; inp.driftEdge = false;
    if (k.gasT > 0 || k.blindT > 0) inp.steer += Math.sin(this.time * 3) * 0.6;
    // 武器
    inp.itemEdge = false;
    if (k.item && k.rollT <= 0) {
      k.aiItemT -= dt;
      const facing = Math.abs(err) < 0.35;
      let use = k.aiItemT < -6;
      switch (k.item) {
        case 'hammer': use = use || tDist < 8; break;
        case 'mgun': case 'tako': case 'waterb': case 'eda': case 'bazooka': use = use || (facing && tDist < 45); break;
        case 'mine': use = use || (tgt && this.dDist(tgt.dist, k.dist) < 0 && tDist < 30); break;
        case 'gasoline': case 'natto': use = use || (tgt && this.dDist(tgt.dist, k.dist) < 0 && tDist < 25); break;
        default: use = use || k.aiItemT < 0;
      }
      if (use) { inp.itemEdge = true; k.aiItemT = 1 + Math.random() * 2; }
    }
  },

  // ---- カートの追加ビジュアル ----
  visualExtra(k, fr, dt) {
    const root = k.model.root;
    if (k.bal) k.bal.forEach((b, j) => { b.rotation.z = Math.sin(this.time * 3 + j) * 0.15; b.position.y = 2.3 + (j % 2) * 0.5 + Math.sin(this.time * 2.5 + j * 1.3) * 0.08; });
    if (k.hoverT > 0 && !k.cush) {
      k.cush = new THREE.Group();
      for (let i = 0; i < 3; i++) mk(k.cush, GEO.box(1.8, 0.32, 2), [0x8a3ad8, 0xd83a6a, 0x3a8ad8][i], 0, -0.25 - i * 0.36, 0, { r: [0, i * 0.3, 0] });
      root.add(k.cush);
    }
    if (k.cush) k.cush.visible = k.hoverT > 0;
    if (k.rideT > 0 && !k.rideM) { // 巨大ミサイル
      const g = new THREE.Group(), red = U.mat(0xe02a3a, { m: 0.3, r: 0.3 }), wht = U.mat(0xf4f4f4, { m: 0.3, r: 0.3 });
      mk(g, GEO.cyl(1.25, 1.25, 4.6, 18), 0, 0, 1.3, -0.2, { mat: wht, r: [Math.PI / 2, 0, 0] });
      mk(g, GEO.cyl(1.27, 1.27, 0.7, 18), 0, 0, 1.3, 0.9, { mat: red, r: [Math.PI / 2, 0, 0] });
      mk(g, GEO.cone(1.25, 2.2, 18), 0, 0, 1.3, 3.2, { mat: red, r: [Math.PI / 2, 0, 0] });
      for (let i = 0; i < 4; i++) { const f = mk(g, GEO.box(0.12, 1.3, 1.3), 0, 0, 1.3, -2.1, { mat: red }); f.rotation.z = i * Math.PI / 2; f.translateY(1.3); }
      mk(g, GEO.cyl(0.9, 1.1, 0.5, 14), 0, 0, 1.3, -2.7, { mat: U.mat(0x333840, { m: 0.6 }), r: [Math.PI / 2, 0, 0] });
      const fl = new THREE.Mesh(GEO.cone(0.95, 3.2, 12), new THREE.MeshBasicMaterial({ color: 0xffa030, transparent: true, opacity: 0.85 })); fl.rotation.x = -Math.PI / 2; fl.position.set(0, 1.3, -4.4); g.add(fl); g.userData.fl = fl;
      k.rideM = g; root.add(g);
    }
    if (k.rideM) {
      k.rideM.visible = k.rideT > 0;
      if (k.rideT > 0) { const fl = k.rideM.userData.fl; fl.scale.set(1 + Math.random() * 0.3, 1 + Math.random() * 0.5, 1); k.rideM.rotation.z = Math.sin(this.time * 30) * 0.03;
        if (Math.random() < 0.6) this.particles.emit(root.position.clone().addScaledVector(this.fwdVec(k), -4.5).add(new THREE.Vector3(0, 1.3, 0)), new THREE.Vector3((Math.random() - 0.5) * 3, Math.random() * 2, (Math.random() - 0.5) * 3), Math.random() < 0.5 ? 0xffa030 : 0x888888, 0.7, 0.6, 0.5, 0); }
    }
    if (k.shieldT > 0 && !k.shieldSp) {
      k.shieldSp = new THREE.Sprite(new THREE.SpriteMaterial({ map: U.glowTex(), color: 0xe8f8ff, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }));
      k.shieldSp.scale.set(3.6, 3.6, 3.6); k.shieldSp.position.y = 0.9; root.add(k.shieldSp);
    }
    if (k.shieldSp) k.shieldSp.visible = k.shieldT > 0;
    if (k.hammerT > 0 && !k.ham) {
      k.ham = new THREE.Group();
      const ban = mk(k.ham, GEO.tor(2.2, 0.75, Math.PI * 0.9), 0xffd83a, 0, 3.2, 0, { r: [0, Math.PI / 2, 0], mo: { r: 0.4 } });
      mk(k.ham, GEO.cyl(0.25, 0.25, 0.8, 6), 0x5a3a1a, 0, 1.0, 0);
      ban.scale.set(1, 1, 1.2);
      root.add(k.ham);
    }
    if (k.ham) { k.ham.visible = k.hammerT > 0; if (k.hammerT > 0) k.ham.rotation.x = -1.4 + (1 - k.hammerT / 0.6) * 2.8; }
    const p = root.position;
    if (k.sleepT > 0 && Math.random() < 0.15) this.particles.emit(p.clone().add(new THREE.Vector3(0, 2, 0)), new THREE.Vector3(0.5, 2, 0), 0x9ad8ff, 1, 0.5, 1, 0);
    if (k.gasT > 0 && Math.random() < 0.4) this.particles.emit(p.clone().add(new THREE.Vector3(0, 1, 0)), new THREE.Vector3((Math.random() - 0.5) * 2, 1.5, (Math.random() - 0.5) * 2), 0x7ad84a, 0.8, 1, 2, 0, false);
    if (k.slick && Math.random() < 0.15) this.particles.emit(p.clone(), new THREE.Vector3(0, 0.5, 0), 0xc8a060, 0.6, 0.4, 0.8, 0, false);
    if (k.flatT > 0 && k.flatT > 1.5 && Math.random() < 0.3) this.particles.emit(p.clone().add(new THREE.Vector3(0, 0.6, 0)), new THREE.Vector3((Math.random() - 0.5) * 6, 3, (Math.random() - 0.5) * 6), 0x9ad8ff, 0.3, 0.6, 0.1, 0);
  },
});
