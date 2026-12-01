import * as THREE from 'three';
import { GAME } from '../config.js';
import { marbleTexture, arrowTexture, alertTexture, glowTexture, countdownTexture } from './textures.js';

// 場外倒數牌：機關出發前顯示 3、2、1
function makeCountSprite(root) {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: countdownTexture(3), transparent: true, depthTest: false, depthWrite: false }));
  sp.scale.set(0.6, 0.6, 1); sp.renderOrder = 10; sp.visible = false;
  root.add(sp);
  return sp;
}
function setCount(sp, n) { const tex = countdownTexture(n); if (sp.material.map !== tex) { sp.material.map = tex; sp.material.needsUpdate = true; } }

const trapMat = (p) => new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.1, ...p, transparent: true, opacity: GAME.trapOpacity });

// ---------- 滾動大石球：在兩線道的通道中，朝玩家所在線道滾過來，要閃到另一條線道 ----------
class BallTrap {
  constructor(model, def, root, emit) {
    this.def = def; this.emit = emit;
    const cs = model.cs;
    this.r = 0.4;
    this.speed = def.speed || 1.6;
    this.dir = def.dir || 1;
    this.laneZ = def.lanes.map((r) => model.toLocal(0, r).z);
    const xa = model.toLocal(def.cols[0], 0).x - cs / 2, xb = model.toLocal(def.cols[1], 0).x + cs / 2;
    this.minX = xa; this.maxX = xb;
    this.minZ = Math.min(...this.laneZ) - cs / 2; this.maxZ = Math.max(...this.laneZ) + cs / 2;
    // 起點放在運動場外面，倒數時玩家看得到球在場外等著
    const B = model.bounds();
    this.x0 = this.dir > 0 ? Math.min(xa - 0.3, B.minX - 0.6) : Math.max(xb + 0.3, B.maxX + 0.6);
    this.x1 = this.dir > 0 ? xb + 0.3 : xa - 0.3;
    this.cd = makeCountSprite(root);

    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(this.r, 28, 20), trapMat({ map: marbleTexture() }));
    root.add(this.mesh);
    this.arrows = this.laneZ.map((z) => {
      const tex = arrowTexture();
      const len = xb - xa;
      tex.repeat.set(len / 0.6, 1);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(len, 0.6),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
      m.rotation.set(-Math.PI / 2, 0, this.dir > 0 ? 0 : Math.PI);
      m.position.set((xa + xb) / 2, 0.035, z);
      root.add(m);
      return m;
    });
    this.reset();
  }
  reset() {
    this.state = 'idle'; this.timer = 1.5; this.mesh.visible = false; this.hitDone = false; this.cd.visible = false; this.lastN = 0;
    this.arrows.forEach((a) => (a.visible = false));
  }
  inZone(p, m = 0) { return p.x > this.minX - m && p.x < this.maxX + m && p.z > this.minZ - m && p.z < this.maxZ + m; }
  update(dt, t, p) {
    this.timer -= dt;
    let res = null;
    if (this.state === 'idle') {
      if (this.timer <= 0) {
        if (this.inZone(p, 2.5)) {
          this.state = 'warn'; this.timer = GAME.trapCountdown || 3; this.lastN = 0;
          if (this.inZone(p) && Math.random() < 0.75) {
            let best = 0;
            this.laneZ.forEach((z, i) => { if (Math.abs(p.z - z) < Math.abs(p.z - this.laneZ[best])) best = i; });
            this.lane = best;
          } else this.lane = Math.floor(Math.random() * this.laneZ.length);
          this.arrows[this.lane].visible = true;
          this.mesh.visible = true; this.mesh.position.set(this.x0, this.r, this.laneZ[this.lane]);
          this.cd.visible = true; this.cd.position.set(this.x0, this.r * 2 + 0.45, this.laneZ[this.lane]);
        } else this.timer = 0.5;
      }
    } else if (this.state === 'warn') {
      const a = this.arrows[this.lane];
      a.material.opacity = 0.35 + 0.6 * Math.abs(Math.sin(t * 10));
      a.material.map.offset.x -= dt * 1.5;
      const n = Math.max(1, Math.ceil(this.timer));
      if (n !== this.lastN) { this.lastN = n; setCount(this.cd, n); this.emit?.('trapCount', { n, kind: 'ball' }); }
      this.cd.position.y = this.r * 2 + 0.45 + Math.abs(Math.sin(t * 6)) * 0.08;
      this.mesh.rotation.z = Math.sin(t * 14) * 0.08; // 在場外蠢蠢欲動
      if (this.inZone(p, 1)) res = { hint: `⚠️ 大石球 ${n} 秒後滾出來！快閃到另一條線道！`, pri: 3 };
      if (this.timer <= 0) {
        this.state = 'roll'; this.x = this.x0; this.hitDone = false;
        this.mesh.visible = true; a.visible = false; this.cd.visible = false;
        this.emit?.('ballRoll', { dur: Math.abs(this.x1 - this.x0) / this.speed });
      }
    } else if (this.state === 'roll') {
      const z = this.laneZ[this.lane];
      this.x += this.dir * this.speed * dt;
      this.mesh.position.set(this.x, this.r, z);
      this.mesh.rotation.z -= (this.dir * this.speed * dt) / this.r;
      if (this.inZone(p, 0.5)) res = { hint: '🪨 大石球來了！閃開！', pri: 3 };
      if (!this.hitDone && Math.hypot(p.x - this.x, p.z - z) < this.r + 0.18) {
        this.hitDone = true;
        res = { hit: true, msg: '被大石球撞到了！' };
      }
      if ((this.dir > 0 && this.x >= this.x1) || (this.dir < 0 && this.x <= this.x1)) {
        this.state = 'idle'; this.timer = Math.max(0.8, (this.def.every || 4.5) - 1.3 - (this.maxX - this.minX) / this.speed);
        this.mesh.visible = false;
      }
    }
    return res;
  }
  markers() {
    if (this.state === 'roll') return [{ x: this.x, z: this.laneZ[this.lane], color: '#8d6e63' }];
    if (this.state === 'warn') return [{ x: this.x0, z: this.laneZ[this.lane], color: '#8d6e63', ring: true }];
    return [];
  }
}

// ---------- 刺刺滾輪：上半身高度從前方滾過來，要蹲下躲開 ----------
class RollerTrap {
  constructor(model, def, root, emit) {
    this.def = def; this.emit = emit;
    const cs = model.cs;
    this.speed = def.speed || 1.0;
    this.dir = def.dir || -1;
    this.z = model.toLocal(0, def.row).z;
    const xa = model.toLocal(def.cols[0], 0).x - cs / 2, xb = model.toLocal(def.cols[1], 0).x + cs / 2;
    this.minX = xa; this.maxX = xb;
    const B = model.bounds();
    this.x0 = this.dir > 0 ? Math.min(xa, B.minX - 0.5) : Math.max(xb, B.maxX + 0.5); // 起點在場外
    this.x1 = this.dir > 0 ? xb : xa;
    this.cd = makeCountSprite(root);
    this.len = cs * 0.95;

    this.group = new THREE.Group();
    this.wheel = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, this.len, 20), trapMat({ color: '#7b3cff', emissive: '#3a0ca3', emissiveIntensity: 0.4 }));
    body.rotation.x = Math.PI / 2;
    this.wheel.add(body);
    const spikeGeo = new THREE.ConeGeometry(0.045, 0.13, 10);
    const spikeMat = trapMat({ color: '#e0e0e0', metalness: 0.8, roughness: 0.2 });
    const rings = 6, per = 8;
    for (let i = 0; i < rings; i++) {
      const zz = -this.len / 2 + 0.07 + (i * (this.len - 0.14)) / (rings - 1);
      for (let k = 0; k < per; k++) {
        const a = (k / per) * Math.PI * 2 + (i % 2) * 0.4;
        const s = new THREE.Mesh(spikeGeo, spikeMat);
        s.position.set(Math.cos(a) * 0.17, Math.sin(a) * 0.17, zz);
        s.rotation.z = a - Math.PI / 2;
        this.wheel.add(s);
      }
    }
    // 兩端彩色輪蓋
    for (const s of [-1, 1]) {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.03, 20), trapMat({ color: '#ffd23f' }));
      cap.rotation.x = Math.PI / 2; cap.position.z = (s * this.len) / 2;
      this.wheel.add(cap);
    }
    this.group.add(this.wheel);
    root.add(this.group);
    this.reset();
  }
  reset() { this.state = 'idle'; this.timer = 2; this.group.visible = false; this.hitDone = false; this.cd.visible = false; this.lastN = 0; }
  inRow(p, m = 0) { return Math.abs(p.z - this.z) < 0.5 + m && p.x > this.minX - m && p.x < this.maxX + m; }
  update(dt, t, p) {
    this.timer -= dt;
    let res = null;
    const y = (p.standEye || 1.5) - 0.02;
    if (this.state === 'idle') {
      if (this.timer <= 0) {
        if (this.inRow(p, 2.5)) {
          this.state = 'warn'; this.timer = GAME.trapCountdown || 3; this.lastN = 0;
          this.x = this.x0; this.group.visible = true; this.cd.visible = true;
        } else this.timer = 0.5;
      }
    } else if (this.state === 'warn') {
      this.wheel.rotation.z += dt * 14;
      this.group.position.set(this.x, y, this.z);
      const n = Math.max(1, Math.ceil(this.timer));
      if (n !== this.lastN) { this.lastN = n; setCount(this.cd, n); this.emit?.('trapCount', { n, kind: 'roller' }); }
      this.cd.position.set(this.x, y + 0.5 + Math.abs(Math.sin(t * 6)) * 0.08, this.z);
      if (this.inRow(p, 1)) res = { hint: `⚙️ 刺刺滾輪 ${n} 秒後出發！準備蹲下！`, pri: 3 };
      if (this.timer <= 0) {
        this.state = 'roll'; this.hitDone = false; this.cd.visible = false;
        this.emit?.('rollerRoll', { dur: Math.abs(this.x1 - this.x0) / this.speed });
      }
    } else if (this.state === 'roll') {
      this.x += this.dir * this.speed * dt;
      this.wheel.rotation.z += (this.dir < 0 ? 1 : -1) * dt * 8;
      this.group.position.set(this.x, y, this.z);
      const ahead = (p.x - this.x) * this.dir; // >0 表示滾輪正朝玩家前進
      if (this.inRow(p, 0.3) && ahead > -0.3 && ahead < 2.5) res = { hint: '⬇️ 蹲下！刺刺滾輪來了！', pri: 4 };
      if (!this.hitDone && Math.abs(p.x - this.x) < 0.28 && Math.abs(p.z - this.z) < 0.6 &&
          p.eye > (p.standEye || 1.5) - 0.28) {
        this.hitDone = true;
        res = { hit: true, msg: '被刺刺滾輪打到了！記得蹲低一點！' };
      }
      if ((this.dir > 0 && this.x >= this.x1) || (this.dir < 0 && this.x <= this.x1)) {
        this.state = 'idle'; this.group.visible = false; this.cd.visible = false;
        this.timer = Math.max(1, (this.def.every || 5.5) - (this.maxX - this.minX) / this.speed);
      }
    }
    return res;
  }
  markers() { return this.group.visible ? [{ x: this.x, z: this.z, color: '#7b3cff' }] : []; }
}

// ---------- 岩漿縫：要用跳的跨過去 ----------
class JumpGap {
  constructor(model, def) {
    const p = model.toLocal(def.cell[0], def.cell[1]);
    this.x = p.x; this.z = p.z; this.half = 0.22; this.w = model.cs / 2 + 0.1;
    this.reset();
  }
  reset() { this.side = null; this.pending = null; }
  update(dt, t, p, active) {
    let res = null;
    const inX = Math.abs(p.x - this.x) < this.w;
    const dz = p.z - this.z;
    if (inX) {
      const s = dz > this.half ? 1 : dz < -this.half ? -1 : 0;
      if (s !== 0) {
        if (this.side && s !== this.side && active) {
          const ok = p.airborne || t - p.lastTakeoff < 1.5;
          if (!ok) this.pending = t;
        }
        this.side = s;
      }
      if (Math.abs(dz) < 1.4 && !p.airborne) res = { hint: '⬆️ 前面有岩漿縫，跳過去！', pri: 2 };
    } else if (Math.abs(p.x - this.x) > 1.5) this.side = null;
    if (this.pending != null) {
      if (p.lastTakeoff >= this.pending - 1.5) this.pending = null;      // 落地後才判定成功的跳躍（容許偵測延遲）
      else if (t - this.pending > 1.3) { this.pending = null; res = { hit: true, msg: '沒有跳過去，腳被岩漿燙到了！' }; }
    }
    return res;
  }
  markers() { return []; }
}

// ---------- 火球區：隨機落下火球，地上紅圈＋驚嘆號提示落點 ----------
class FireZone {
  constructor(model, def, root, emit) {
    this.def = def; this.emit = emit;
    this.cs = model.cs;
    this.cells = def.cells.map(([c, r]) => model.toLocal(c, r));
    this.warnDur = 1.6; this.fallDur = 0.7; this.height = 4;
    const alertTex = alertTexture(), glow = glowTexture();
    this.items = [];
    for (let i = 0; i < 5; i++) {
      const mark = new THREE.Group();
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.62, 40), new THREE.MeshBasicMaterial({ color: '#ff1f3d', transparent: true, depthWrite: false, side: THREE.DoubleSide }));
      const fill = new THREE.Mesh(new THREE.CircleGeometry(0.5, 40), new THREE.MeshBasicMaterial({ color: '#ff1f3d', transparent: true, opacity: 0.22, depthWrite: false }));
      const bang = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.42), new THREE.MeshBasicMaterial({ map: alertTex, transparent: true, depthWrite: false }));
      bang.position.z = 0.002;
      mark.add(ring, fill, bang);
      mark.rotation.x = -Math.PI / 2;
      const floatBang = new THREE.Sprite(new THREE.SpriteMaterial({ map: alertTex, transparent: true, depthWrite: false }));
      floatBang.scale.set(0.32, 0.32, 1);
      const ball = new THREE.Mesh(new THREE.SphereGeometry(0.22, 18, 14), trapMat({ color: '#ff6a00', emissive: '#ff3300', emissiveIntensity: 1.2 }));
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: GAME.trapOpacity }));
      halo.scale.set(0.9, 0.9, 1);
      ball.add(halo);
      const burst = new THREE.Mesh(new THREE.SphereGeometry(0.5, 20, 14), new THREE.MeshBasicMaterial({ color: '#ffb020', transparent: true, opacity: 0.6, depthWrite: false }));
      root.add(mark, floatBang, ball, burst);
      const it = { mark, ring, floatBang, ball, burst, state: 'free', t0: 0, x: 0, z: 0 };
      this.items.push(it);
    }
    this.reset();
  }
  reset() {
    this.timer = 0.6;
    this.items.forEach((it) => { it.state = 'free'; it.mark.visible = it.floatBang.visible = it.ball.visible = it.burst.visible = false; });
  }
  inZone(x, z, m = 0) {
    const h = this.cs / 2 + m;
    return this.cells.some((c) => Math.abs(x - c.x) < h && Math.abs(z - c.z) < h);
  }
  spawn(t, p) {
    const it = this.items.find((i) => i.state === 'free');
    if (!it) return;
    let x, z, tries = 0;
    do {
      if (Math.random() < 0.6 && this.inZone(p.x, p.z)) {
        const a = Math.random() * Math.PI * 2, d = Math.random() * 0.5;
        x = p.x + Math.cos(a) * d; z = p.z + Math.sin(a) * d;
      } else {
        const c = this.cells[Math.floor(Math.random() * this.cells.length)];
        x = c.x + (Math.random() - 0.5) * 0.7; z = c.z + (Math.random() - 0.5) * 0.7;
      }
      tries++;
    } while ((!this.inZone(x, z) || this.items.some((o) => o !== it && o.state === 'warn' && Math.hypot(o.x - x, o.z - z) < 0.9)) && tries < 8);
    if (!this.inZone(x, z)) return;
    Object.assign(it, { state: 'warn', t0: t, x, z });
    it.mark.position.set(x, 0.03, z); it.mark.visible = true;
    it.floatBang.position.set(x, 0.9, z); it.floatBang.visible = true;
    it.fell = false;
    this.emit?.('fireWarn', { near: Math.hypot(p.x - x, p.z - z) < 1 });
  }
  update(dt, t, p) {
    let res = null;
    this.timer -= dt;
    if (this.timer <= 0) {
      if (this.inZone(p.x, p.z, 1.2)) this.spawn(t, p);
      this.timer = (this.def.every || 1.1) * (0.7 + Math.random() * 0.6);
    }
    let danger = false;
    for (const it of this.items) {
      if (it.state === 'free') continue;
      const age = t - it.t0;
      if (it.state === 'warn') {
        const pulse = 1 + 0.08 * Math.sin(age * 18);
        it.mark.scale.set(pulse, pulse, 1);
        it.ring.material.opacity = 0.6 + 0.4 * Math.abs(Math.sin(age * 9));
        it.floatBang.position.y = 0.9 + Math.sin(age * 8) * 0.08;
        if (Math.hypot(p.x - it.x, p.z - it.z) < 0.75) danger = true;
        const fallStart = this.warnDur - this.fallDur;
        if (age > fallStart) {
          const u = Math.min(1, (age - fallStart) / this.fallDur);
          it.ball.visible = true;
          if (!it.fell) { it.fell = true; this.emit?.('fireFall', { dist: Math.hypot(p.x - it.x, p.z - it.z) }); }
          it.ball.position.set(it.x, 0.22 + this.height * (1 - u * u), it.z);
        }
        if (age >= this.warnDur) {
          it.state = 'boom'; it.t0 = t;
          it.mark.visible = it.floatBang.visible = it.ball.visible = false;
          it.burst.visible = true; it.burst.position.set(it.x, 0.1, it.z);
          this.emit?.('boom', { dist: Math.hypot(p.x - it.x, p.z - it.z) });
          if (Math.hypot(p.x - it.x, p.z - it.z) < 0.6 && p.eye < 2.6) res = { hit: true, msg: '被火球砸中了！' };
        }
      } else if (it.state === 'boom') {
        const u = age / 0.45;
        it.burst.scale.setScalar(0.3 + u * 1.2);
        it.burst.material.opacity = 0.6 * (1 - u);
        if (u >= 1) { it.state = 'free'; it.burst.visible = false; }
      }
    }
    if (!res) {
      if (danger) res = { hint: '🔥 火球要掉下來了！快離開紅圈！', pri: 5 };
      else if (this.inZone(p.x, p.z, 0.3)) res = { hint: '☄️ 火球區！看地上的紅圈，躲開它！', pri: 1 };
    }
    return res;
  }
  markers() { return this.items.filter((i) => i.state === 'warn').map((i) => ({ x: i.x, z: i.z, color: '#ff1f3d', ring: true })); }
}

export function createTraps(model, defs, root, emit) {
  return (defs || []).map((d) => {
    if (d.type === 'ball') return new BallTrap(model, d, root, emit);
    if (d.type === 'roller') return new RollerTrap(model, d, root, emit);
    if (d.type === 'jump') return new JumpGap(model, d, root, emit);
    if (d.type === 'fire') return new FireZone(model, d, root, emit);
    return null;
  }).filter(Boolean);
}
