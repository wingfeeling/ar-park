import * as THREE from 'three';
import { GAME } from '../config.js';
import { CourseModel } from '../course-model.js';
import { buildCourseScene } from './course-builder.js';
import { createTraps } from './traps.js';
import { MotionTracker } from './tracker.js';
import { PALETTE } from './textures.js';

const tmpV = new THREE.Vector3();
const tmpM = new THREE.Matrix4();
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

export class GameEngine {
  static async arSupported() {
    try { return !!(navigator.xr && (await navigator.xr.isSessionSupported('immersive-ar'))); }
    catch { return false; }
  }

  constructor(container, overlayRoot, handlers = {}) {
    this.container = container; this.overlayRoot = overlayRoot; this.h = handlers;
    const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1;
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: !mobile, alpha: true, powerPreference: 'high-performance' }));
    r.setPixelRatio(Math.min(window.devicePixelRatio, mobile ? 1.5 : 2));
    // 手機記憶體不足時 WebGL 會被系統收回，這時提示玩家而不是整個畫面卡住
    r.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this._crash(new Error('3D 畫面被系統中斷（可能是手機記憶體不足）'));
    });
    r.setSize(window.innerWidth, window.innerHeight);
    r.xr.enabled = true;
    r.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(r.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.02, 80);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x9977cc, 1.7));
    const dl = new THREE.DirectionalLight(0xffffff, 1.4); dl.position.set(3, 8, 4); this.scene.add(dl);

    this.clock = new THREE.Clock();
    this.tracker = new MotionTracker();
    this.tracker.onEvent = (type, info) => { this.emit(type, info); this.h.onMotion?.(type, info); };
    this.rt = 0;            // 真實時間（畫面動畫用，暫停時也會走）
    this.frozen = false;    // 暫停時遊戲時間停止
    this.lostSince = -1;
    this._onDeviceMotion = (e) => this.tracker.motion(performance.now() / 1000, e.accelerationIncludingGravity);
    this.mode = null; this.phase = 'idle';
    this.viewerPos = new THREE.Vector3(0, 1.6, 0);
    this.viewerQuat = new THREE.Quaternion();
    this.hearts = GAME.maxHearts;
    this.lastHint = null;
    this.hitPos = new THREE.Vector3();
    this.hit = null;
    this.errCount = 0;
    this.lastUiT = -1;
    this._dotColor = new THREE.Color();
    this.preview = { keys: {}, yaw: 0, pitch: 0, crouch: 0, crouchHeld: false, jumpV: 0, jumpY: 0, joy: { x: 0, y: 0 }, baseEye: 1.6 };
    this._buildHelpers();
    this._bindPreviewInput();
    window.addEventListener('resize', () => this._resize());
  }

  emit(type, data) { try { this.h.onSfx?.(type, data || {}); } catch (e) { console.warn(e); } }

  // ---------------- 輔助物件：準星、掃描點、運動場範圍框、預覽地板 ----------------
  _buildHelpers() {
    const ret = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.12, 0.16, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.03, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ff4fa3' }));
    ret.add(ring, dot); ret.visible = false;
    this.reticle = ret; this.scene.add(ret);

    this.dotCap = 2000;
    this.dots = new THREE.InstancedMesh(new THREE.CircleGeometry(0.035, 8).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.85 }), this.dotCap);
    this.dots.count = 0; this.dots.frustumCulled = false;
    this.scene.add(this.dots);

    this.previewEnv = new THREE.Group();
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#cdeccf' }));
    const grid = new THREE.GridHelper(60, 60, '#9fd3a5', '#b5dfb9'); grid.position.y = 0.001;
    this.previewEnv.add(ground, grid); this.previewEnv.visible = false;
    this.scene.add(this.previewEnv);
  }

  loadCourse(def) {
    if (this.courseRoot) this.scene.remove(this.courseRoot);
    if (this.footprint) this.scene.remove(this.footprint);
    this.def = def;
    this.model = new CourseModel(def);
    this.courseRoot = new THREE.Group();
    this.built = buildCourseScene(this.model);
    this.courseRoot.add(this.built.root);
    this.traps = createTraps(this.model, def.traps, this.courseRoot, (type, d) => this.emit(type, d));
    // 暫停時的「站回這裡」標記：綠色圓圈＋光柱
    const pm = new THREE.Group();
    const tol = GAME.resumeTolerance || 0.15;
    pm.add(new THREE.Mesh(new THREE.RingGeometry(tol, tol + 0.06, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#00e676', transparent: true, opacity: 0.95, depthWrite: false })));
    pm.add(new THREE.Mesh(new THREE.RingGeometry(0.45, 0.5, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.7, depthWrite: false })));
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.2, 12, 1, true), new THREE.MeshBasicMaterial({ color: '#00e676', transparent: true, opacity: 0.35, depthWrite: false }));
    beam.position.y = 1.1; pm.add(beam);
    pm.children.forEach((m) => (m.renderOrder = 5));
    pm.position.y = 0.04; pm.visible = false;
    this.pauseMark = pm; this.courseRoot.add(pm);
    this.courseRoot.visible = false;
    this.scene.add(this.courseRoot);

    // 放置時的範圍框
    const b = this.model.bounds();
    const fp = new THREE.Group();
    const pts = [[b.minX, b.minZ], [b.maxX, b.minZ], [b.maxX, b.maxZ], [b.minX, b.maxZ], [b.minX, b.minZ]].map(([x, z]) => new THREE.Vector3(x, 0.02, z));
    fp.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: '#00f0ff' })));
    const fill = new THREE.Mesh(new THREE.PlaneGeometry(b.maxX - b.minX, b.maxZ - b.minZ).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#00f0ff', transparent: true, opacity: 0.12, depthWrite: false }));
    fill.position.set((b.minX + b.maxX) / 2, 0.01, (b.minZ + b.maxZ) / 2);
    fp.add(fill);
    // 迷宮預覽（只畫步道）
    const tile = new THREE.PlaneGeometry(this.model.cs * 0.9, this.model.cs * 0.9).rotateX(-Math.PI / 2);
    const tmat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.35, depthWrite: false });
    for (let r = 0; r < this.model.rows; r++) for (let c = 0; c < this.model.cols; c++) {
      if (!this.model.walkable(c, r)) continue;
      const p = this.model.toLocal(c, r);
      const m = new THREE.Mesh(tile, tmat); m.position.set(p.x, 0.015, p.z); fp.add(m);
    }
    fp.visible = false;
    this.footprint = fp; this.scene.add(fp);
  }

  // ---------------- 啟動 ----------------
  async startAR() {
    const session = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['hit-test'],
      optionalFeatures: ['dom-overlay'],
      domOverlay: { root: this.overlayRoot },
    });
    this.renderer.xr.setReferenceSpaceType('local');
    await this.renderer.xr.setSession(session);
    this.session = session;
    const viewer = await session.requestReferenceSpace('viewer');
    this.hitSource = await session.requestHitTestSource({ space: viewer });
    session.addEventListener('end', () => {
      this.hitSource = null; this.session = null;
      const wasActive = this.mode === 'ar';
      this._halt();
      if (wasActive) this.h.onSessionEnd?.();
    });
    this.mode = 'ar';
    this.lostSince = -1;
    window.addEventListener('devicemotion', this._onDeviceMotion);
    this.scene.background = null;
    this.previewEnv.visible = false;
    this.renderer.domElement.style.filter = '';
    // AR 時畫面由相機＋XR 圖層繪製；網頁上的畫布要藏起來，否則會蓋住相機畫面
    this.renderer.domElement.style.visibility = 'hidden';
    this._beginScan();
    this.renderer.setAnimationLoop((time, frame) => this._loop(frame));
  }

  startPreview() {
    this.mode = 'preview';
    this.renderer.domElement.style.visibility = '';
    this.scene.background = new THREE.Color('#bfe9ff');
    this.previewEnv.visible = true;
    const pv = this.preview;
    pv.yaw = 0; pv.pitch = -0.12; pv.crouch = 0; pv.jumpY = 0; pv.jumpV = 0;
    this.camera.position.set(0, pv.baseEye, 2.2);
    this._beginScan();
    this.renderer.setAnimationLoop((time, frame) => this._loop(frame));
  }

  _halt() {
    this.renderer.setAnimationLoop(null);
    window.removeEventListener('devicemotion', this._onDeviceMotion);
    this.frozen = false;
    if (this.pauseMark) this.pauseMark.visible = false;
    this.mode = null; this.phase = 'idle';
    if (this.courseRoot) this.courseRoot.visible = false;
    if (this.footprint) this.footprint.visible = false;
    this.reticle.visible = false; this.dots.count = 0;
    this.renderer.domElement.style.visibility = '';
    this._setGray(false);
  }

  _crash(err) {
    console.error(err);
    const s = this.session;
    const cb = this.h.onError;
    this.mode = null;
    this._halt();
    if (s) s.end().catch(() => {});
    cb?.(err);
  }

  stop() {
    const s = this.session;
    this.mode = null;
    this._halt();
    if (s) s.end().catch(() => {});
  }

  // ---------------- 掃描 ----------------
  _beginScan() {
    this.phase = 'scan';
    // cells：每 1m² 一格。n = 掃到幾次（算覆蓋率），ys = 近距離量到的高度（算高低差）
    this.scan = { cells: new Map(), floorYs: [], allYs: [], goodCells: 0, startT: this.time || 0, origin: null, lastDot: null, progress: 0, sim: 0, aim: null };
    this.dots.count = 0;
    this.dots.visible = true;
    if (this.courseRoot) this.courseRoot.visible = false;
  }

  _addDot(p) {
    const s = this.scan;
    if (s.lastDot && s.lastDot.distanceTo(p) < 0.12) return false;
    if (s.lastDot) s.lastDot.copy(p); else s.lastDot = p.clone();
    if (this.dots.count >= this.dotCap) return false;
    const i = this.dots.count++;
    tmpM.makeTranslation(p.x, p.y + 0.005, p.z);
    this.dots.setMatrixAt(i, tmpM);
    this.dots.setColorAt(i, this._dotColor.set(PALETTE[i % PALETTE.length]));
    this.dots.instanceMatrix.needsUpdate = true;
    if (this.dots.instanceColor) this.dots.instanceColor.needsUpdate = true;
    return true;
  }

  floorY() {
    let a = this.scan?.floorYs;
    if (!a || !a.length) a = this.scan?.allYs;
    if (!a || !a.length) return 0;
    const s = [...a].sort((x, y) => x - y);
    return s[Math.floor(s.length / 2)];
  }

  _scanAccumulate(t) {
    const s = this.scan;
    if (this.mode === 'ar') {
      if (!s.origin) s.origin = this.viewerPos.clone();
      const h = this.hit;
      // 手機往下的角度（0° = 拿平對著前方，90° = 直直朝下）
      const f = tmpV.set(0, 0, -1).applyQuaternion(this.viewerQuat);
      const down = (Math.asin(Math.max(-1, Math.min(1, -f.y))) * 180) / Math.PI;
      let dist = null;
      if (h && h.y < this.viewerPos.y - 0.4 && Math.hypot(h.x - s.origin.x, h.z - s.origin.z) <= GAME.scanRadius) {
        dist = Math.hypot(h.x - this.viewerPos.x, h.z - this.viewerPos.z);
        // 手機拿太平時，準星打到很遠的地面，AR 估出來的高度誤差可以到幾十公分，
        // 所以只用近距離（預設 4.5 公尺內）的點來量高低差；遠的點只算「有掃到」。
        const good = dist <= (GAME.scanGoodDist || 4.5);
        const key = Math.floor(h.x) + ',' + Math.floor(h.z);
        let cell = s.cells.get(key);
        if (!cell) { cell = { n: 0, ys: [] }; s.cells.set(key, cell); }
        cell.n++;
        s.allYs.push(h.y); if (s.allYs.length > 300) s.allYs.shift();
        if (good) {
          if (cell.ys.length === 2) s.goodCells++;
          cell.ys.push(h.y); if (cell.ys.length > 41) cell.ys.shift();
          s.floorYs.push(h.y); if (s.floorYs.length > 300) s.floorYs.shift();
        }
        if (this._addDot(h)) this.emit('scanDot');
      }
      s.aim = { down, dist, aimed: !!h };
    } else {
      // 預覽模式：模擬掃描
      s.sim += 1;
      const rad = Math.min(7, 1 + (t - s.startT) * 2);
      for (let k = 0; k < 3; k++) {
        const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * rad;
        const p = new THREE.Vector3(Math.sin(a) * d, 0, 1 - Math.cos(a) * d - 3);
        const key = Math.floor(p.x) + ',' + Math.floor(p.z);
        if (!s.cells.has(key)) { s.cells.set(key, { n: 3, ys: [0, 0, 0] }); s.goodCells++; }
        s.lastDot = null; if (this._addDot(p) && k === 0 && s.sim % 4 === 0) this.emit('scanDot');
      }
    }
  }

  _updateScan(t) {
    this._scanAccumulate(t);
    const s = this.scan;
    // 進度只算「近距離量過高度」的格子，鼓勵玩家把手機往下對著附近地面掃
    const cellProg = s.goodCells / GAME.scanTargetCells;
    const timeOk = t - s.startT >= GAME.scanMinSeconds;
    s.progress = Math.min(1, cellProg);
    if (t - this.lastUiT > 0.2 || s.progress >= 1) {
      this.lastUiT = t;
      this.h.onScanProgress?.(timeOk ? s.progress : Math.min(s.progress, 0.95), { cells: s.goodCells, aim: this.mode === 'ar' ? s.aim : null });
    }
    if (s.progress >= 1 && timeOk) {
      this.phase = 'place';
      this.emit('scanDone');
      this.h.onScanDone?.();
    }
  }

  // ---------------- 放置運動場 ----------------
  _updatePlace() {
    if (this.mode === 'ar') this._scanAccumulate(0);
    let valid = false, coverage = 1, slope = 0, measured = 0;
    const fp = this.footprint;
    if (this.mode === 'ar') {
      if (this.hit) {
        valid = true;
        const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.viewerQuat);
        fp.position.set(this.hit.x, this.floorY(), this.hit.z);
        fp.rotation.set(0, Math.atan2(-f.x, -f.z), 0);
        fp.visible = true;
        // 檢查運動場範圍內的地板有多少被掃描到
        fp.updateMatrixWorld();
        let n = 0, hitN = 0;
        const hs = [];
        const seen = new Set();
        for (let r = 0; r < this.model.rows; r++) for (let c = 0; c < this.model.cols; c++) {
          const p = this.model.toLocal(c, r);
          tmpV.set(p.x, 0, p.z).applyMatrix4(fp.matrixWorld);
          n++;
          const key = Math.floor(tmpV.x) + ',' + Math.floor(tmpV.z);
          const cell = this.scan.cells.get(key);
          if (!cell) continue;
          hitN++;
          // 每格用近距離樣本的中位數（至少 3 個樣本才採用），排除單次量測的離群值
          if (cell.ys.length >= 3 && !seen.has(key)) { seen.add(key); hs.push(median(cell.ys)); }
        }
        coverage = hitN / n;
        measured = hs.length;
        // 高低差：用第 10 與第 90 百分位數相減，不讓一兩格量錯的值決定結果
        if (hs.length >= 5) {
          hs.sort((a, b) => a - b);
          slope = hs[Math.ceil(0.9 * (hs.length - 1))] - hs[Math.floor(0.1 * (hs.length - 1))];
        } else slope = hs.length >= 2 ? Math.max(...hs) - Math.min(...hs) : 0;
        if (slope > GAME.maxGroundDiff) valid = false;
      } else fp.visible = false;
    } else {
      valid = true; fp.position.set(0, 0, 0); fp.rotation.set(0, 0, 0); fp.visible = true;
    }
    this.placeValid = valid;
    const now = this.time || 0;
    if (now - this.lastUiT > 0.2) { this.lastUiT = now; this.h.onPlaceUpdate?.({ valid, coverage, slope, measured, aimed: this.mode !== 'ar' || !!this.hit }); }
  }

  confirmPlace() {
    if (this.phase !== 'place' || !this.placeValid) return false;
    this.courseRoot.position.copy(this.footprint.position);
    this.courseRoot.rotation.copy(this.footprint.rotation);
    this.courseRoot.visible = true;
    this.footprint.visible = false; this.reticle.visible = false; this.dots.visible = false;
    this._resetRun();
    this.phase = 'ready';
    this.emit('place');
    this.h.onPlaced?.();
    return true;
  }

  rescan() { this.footprint.visible = false; this._beginScan(); }

  // ---------------- 闖關流程 ----------------
  _resetRun() {
    this.hearts = GAME.maxHearts;
    this.invulnUntil = 0;
    this.inLava = false; this.lavaT = 0;
    this.lastCell = { c: this.model.sc, r: this.model.sr };
    this.tracker.reset();
    this.traps.forEach((tr) => tr.reset());
    this._setGray(false);
    this.lastHint = null;
    this.frozen = false; this.pausePos = null;
    if (this.pauseMark) this.pauseMark.visible = false;
    this.h.onHearts?.(this.hearts, null);
  }

  arm() { if (this.phase === 'ready') this.phase = 'armed'; }

  retry() {
    if (!this.model) return;
    this._resetRun();
    this.phase = 'ready';
    this.h.onPlaced?.();
  }

  _startRun(t) {
    this.phase = 'run';
    this.runStart = t;
    this.tracker.start();
    this.lastCell = { c: this.model.sc, r: this.model.sr };
    this.emit('start');
    this.h.onRunStart?.();
  }

  // ---------------- 暫停 ----------------
  // 暫停：計時和機關全部停止，記下玩家位置；要站回原位（誤差 15 公分內）才能繼續
  pause(reason = 'user') {
    if (this.phase === 'resuming') { this.phase = 'paused'; this.h.onPause?.(reason); return true; }
    if (this.phase !== 'run') return false;
    const p = this._player();
    this.pausePos = { x: p.x, z: p.z };
    this.pauseMark.position.set(p.x, 0.04, p.z); this.pauseMark.visible = true;
    this.phase = 'paused'; this.frozen = true; this.lastPauseUi = -1;
    if (this.inLava) { this.inLava = false; this.h.onLava?.(false); }
    this.lastHint = ''; this.h.onHint?.('');
    this.emit('pause');
    this.h.onPause?.(reason);
    return true;
  }

  requestResume() {
    if (this.phase !== 'paused' || !this.pauseOk) return false;
    this.phase = 'resuming'; this.resumeEnd = performance.now() / 1000 + (GAME.resumeCountdown || 3); this.lastCdN = 0;
    return true;
  }

  _updatePaused(dt) {
    const p = this._player();
    this.lastPlayer = p;
    const dx = this.pausePos.x - p.x, dz = this.pausePos.z - p.z;
    const dist = Math.hypot(dx, dz);
    const h = p.heading;
    // 換算成玩家面對方向的「前後、左右」
    const fwd = dx * Math.sin(h) - dz * Math.cos(h);
    const right = dx * Math.cos(h) + dz * Math.sin(h);
    const ok = dist <= (GAME.resumeTolerance || 0.15) && !this.trackingLost;
    this.pauseOk = ok;
    this.pauseMark.children[0].material.color.set(ok ? '#00e676' : '#ffd23f');
    this.pauseMark.children[1].material.opacity = 0.4 + 0.4 * Math.abs(Math.sin(this.rt * 4));
    let cd = 0;
    if (this.phase === 'resuming') {
      if (!ok) {
        this.phase = 'paused';
        this.emit('resumeCancel');
        this.h.onPauseUpdate?.({ dist, fwd, right, ok, cd: 0, cancelled: true, lost: this.trackingLost });
        return;
      }
      this.resumeCd = this.resumeEnd - performance.now() / 1000; // 用真實時間倒數，畫面卡頓也準
      cd = Math.max(1, Math.ceil(this.resumeCd));
      if (cd !== this.lastCdN) { this.lastCdN = cd; this.emit('resumeCount', { n: cd }); }
      if (this.resumeCd <= 0) {
        this.phase = 'run'; this.frozen = false;
        this.pauseMark.visible = false;
        this.tracker.resume();
        this.invulnUntil = (this.time || 0) + 1.0; // 恢復後 1 秒保護時間
        this.emit('resume');
        this.h.onResume?.();
        return;
      }
    }
    if (this.rt - this.lastPauseUi > 0.12 || this.phase === 'resuming') {
      this.lastPauseUi = this.rt;
      this.h.onPauseUpdate?.({ dist, fwd, right, ok, cd, lost: this.trackingLost });
    }
    this.h.onFrame?.(p, [{ x: this.pausePos.x, z: this.pausePos.z, color: ok ? '#00e676' : '#ffd23f', ring: true }]);
  }

  _player() {
    const pos = this.mode === 'ar' ? this.viewerPos : this.camera.position;
    const q = this.mode === 'ar' ? this.viewerQuat : this.camera.quaternion;
    this.courseRoot.updateMatrixWorld();
    const l = this.courseRoot.worldToLocal(tmpV.copy(pos));
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(q).applyQuaternion(this.courseRoot.quaternion.clone().invert());
    return { x: l.x, z: l.z, eye: l.y, heading: Math.atan2(dir.x, -dir.z) };
  }

  _stats(t) {
    const tr = this.tracker;
    return {
      durationS: Math.max(0, t - (this.runStart ?? t)),
      distanceM: tr.distance, crouches: tr.crouches, jumps: tr.jumps,
      climbM: tr.climb, avgJumpH: tr.avgJumpHeight(),
      hearts: this.hearts, maxHearts: GAME.maxHearts,
    };
  }

  _damage(t, msg, force = false) {
    if (this.phase !== 'run') return;
    if (!force && t < this.invulnUntil) return;
    this.hearts = Math.max(0, this.hearts - 1);
    this.invulnUntil = t + GAME.invulnSeconds;
    navigator.vibrate?.(220);
    this.emit('hit', { hearts: this.hearts });
    this.h.onHearts?.(this.hearts, msg);
    if (this.hearts <= 0) this._fail(t, msg);
  }

  _instantDeath(t, msg) {
    this.hearts = 0;
    navigator.vibrate?.([200, 80, 400]);
    this.emit('hit', { hearts: 0 });
    this.h.onHearts?.(0, msg);
    this._fail(t, msg);
  }

  _fail(t, msg) {
    this.phase = 'fail';
    this.emit('fail');
    this._setGray(true);
    this.h.onFail?.(this._stats(t), msg);
  }

  _win(t) {
    this.phase = 'win';
    this.emit('win');
    navigator.vibrate?.([80, 60, 80, 60, 200]);
    this.h.onWin?.(this._stats(t));
  }

  _lava(t, dt, p, consider) {
    const res = this.model.resolve(p.x, p.z, GAME.edgeTolerance);
    if (!res.lava) {
      if (this.inLava) {
        this.inLava = false; this.h.onLava?.(false);
        if (this.model.graphDist(this.lastCell, res, 3) > 2) {
          this._instantDeath(t, '從岩漿直接穿越到別條路，被岩漿吞沒了！');
          return;
        }
      }
      this.lastCell = { c: res.c, r: res.r };
    } else {
      if (!this.inLava) { this.inLava = true; this.lavaT = 0; this.h.onLava?.(true); this.emit('lava'); }
      this.lavaT += dt;
      consider({ text: '🔥 你踩進岩漿了！快回到原本的步道上！', pri: 6 });
      if (this.lavaT >= GAME.lavaBurnSeconds) { this.lavaT = 0; this._damage(t, '在岩漿裡待太久，被燙傷了！', true); }
    }
  }

  _updateGame(dt, t) {
    const p = this._player();
    this.tracker.update(t, p.x, p.eye, p.z);
    p.standEye = this.tracker.standEye ?? 1.5;
    p.airborne = this.tracker.airborne;
    p.lastTakeoff = this.tracker.lastTakeoff;
    this.lastPlayer = p;

    let hint = null;
    const consider = (h) => { if (h && (!hint || h.pri > hint.pri)) hint = h; };
    const active = this.phase === 'run';
    if (this.phase === 'ready' || this.phase === 'armed' || this.phase === 'run') {
      for (const tr of this.traps) {
        const r = tr.update(dt, t, p, active);
        if (!r) continue;
        if (r.hit && active) this._damage(t, r.msg);
        if (r.hint) consider({ text: r.hint, pri: r.pri || 1 });
      }
    }
    if (this.phase === 'armed') {
      const c = this.model.cellOf(p.x, p.z);
      if (c.c === this.model.sc && c.r === this.model.sr) this._startRun(t);
      else consider({ text: '🎪 走進入口拱門，開始計時！', pri: 0 });
    }
    if (this.phase === 'run') {
      this._lava(t, dt, p, consider);
      const c = this.model.cellOf(p.x, p.z);
      if (this.phase === 'run' && c.c === this.model.gc && c.r === this.model.gr) this._win(t);
    }
    const text = this.phase === 'run' || this.phase === 'armed' ? hint?.text || '' : '';
    if (text !== this.lastHint) { this.lastHint = text; this.h.onHint?.(text); }
    if (this.phase === 'run') this.h.onTick?.(this._stats(t));
    this.h.onFrame?.(p, this.traps.flatMap((tr) => tr.markers()));
  }

  // ---------------- 每一幀 ----------------
  _loop(frame) {
    try { this._frame(frame); this.errCount = 0; }
    catch (e) {
      // 偶發錯誤略過這一幀；連續出錯才停止並提示玩家，避免畫面無聲無息地卡死
      console.error(e);
      if (++this.errCount > 30) this._crash(e);
    }
  }

  _frame(frame) {
    const dt = Math.min(this.clock.getDelta(), 0.1);
    this.rt += dt;
    if (!this.frozen) this.time = (this.time || 0) + dt; // 遊戲時間（暫停時停止）
    const t = this.time;
    if (this.mode === 'preview') this._updatePreview(dt);
    if (this.mode === 'ar' && frame) this._processXRFrame(frame);
    // AR 追蹤中斷太久（鏡頭被遮住、太暗、晃太快）→ 自動暫停，避免玩家在看不到正確畫面時繼續跑
    this.trackingLost = this.mode === 'ar' && this.lostSince >= 0 && this.rt - this.lostSince > 0.3;
    if (this.phase === 'run' && this.mode === 'ar' && this.lostSince >= 0 && this.rt - this.lostSince > (GAME.autoPauseLostSeconds || 0.8)) this.pause('lost');

    if (this.phase === 'scan' || this.phase === 'place') {
      if (this.mode === 'ar' && this.hit) { this.reticle.visible = true; this.reticle.position.copy(this.hit); }
      else this.reticle.visible = false;
    }
    if (this.phase === 'scan') this._updateScan(t);
    else if (this.phase === 'place') this._updatePlace();
    else if (this.phase === 'paused' || this.phase === 'resuming') this._updatePaused(dt);
    else if (this.courseRoot && this.courseRoot.visible) this._updateGame(dt, t);

    if (this.built) this.built.update(this.rt);
    this.renderer.render(this.scene, this.camera);
  }

  _processXRFrame(frame) {
    const ref = this.renderer.xr.getReferenceSpace();
    const vp = frame.getViewerPose(ref);
    if (!vp || vp.emulatedPosition) { if (this.lostSince < 0) this.lostSince = this.rt; }
    else this.lostSince = -1;
    if (vp) {
      const p = vp.transform.position, o = vp.transform.orientation;
      this.viewerPos.set(p.x, p.y, p.z); this.viewerQuat.set(o.x, o.y, o.z, o.w);
    }
    this.hit = null;
    if (!vp) return; // 追蹤暫時遺失（鏡頭被遮住、太暗），這一幀不做偵測
    if (this.hitSource && (this.phase === 'scan' || this.phase === 'place')) {
      const res = frame.getHitTestResults(this.hitSource);
      if (res.length) {
        const pose = res[0].getPose(ref);
        if (pose) {
          tmpM.fromArray(pose.transform.matrix);
          const e = tmpM.elements;
          // 法向量接近正上方（傾斜 < 約 14°）才算地板
          if (e[5] > 0.97) this.hit = this.hitPos.set(e[12], e[13], e[14]);
        }
      }
    }
  }

  _setGray(on) {
    this.renderer.domElement.style.filter = on && this.mode === 'preview' ? 'grayscale(1) brightness(0.8)' : '';
    this.scene.traverse((o) => {
      if (!o.material) return;
      (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => {
        if (m.uniforms?.uGray) { m.uniforms.uGray.value = on ? 1 : 0; return; }
        for (const key of ['color', 'emissive']) {
          const c = m[key]; if (!c) continue;
          const store = '_orig_' + key;
          if (on) {
            if (m.userData[store] === undefined) m.userData[store] = c.getHex();
            const l = c.r * 0.3 + c.g * 0.59 + c.b * 0.11;
            c.setRGB(l * 0.7, l * 0.7, l * 0.7);
          } else if (m.userData[store] !== undefined) {
            c.setHex(m.userData[store]); delete m.userData[store];
          }
        }
      });
    });
  }

  // ---------------- 預覽模式操作（無 AR 裝置時用鍵盤/觸控模擬） ----------------
  _bindPreviewInput() {
    const pv = this.preview;
    const map = { KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b', KeyA: 'l', KeyD: 'r', ArrowLeft: 'tl', ArrowRight: 'tr', KeyQ: 'tl', KeyE: 'tr' };
    window.addEventListener('keydown', (e) => {
      if (this.mode !== 'preview') return;
      if (map[e.code]) { pv.keys[map[e.code]] = true; e.preventDefault(); }
      if (e.code === 'Space') { this.previewJump(); e.preventDefault(); }
      if (e.code === 'KeyC' || e.code === 'ShiftLeft') pv.crouchHeld = true;
    });
    window.addEventListener('keyup', (e) => {
      if (map[e.code]) pv.keys[map[e.code]] = false;
      if (e.code === 'KeyC' || e.code === 'ShiftLeft') pv.crouchHeld = false;
    });
    const el = this.renderer.domElement;
    let drag = null;
    el.addEventListener('pointerdown', (e) => { if (this.mode === 'preview') { drag = { x: e.clientX, y: e.clientY }; el.setPointerCapture(e.pointerId); } });
    el.addEventListener('pointermove', (e) => {
      if (!drag) return;
      pv.yaw -= (e.clientX - drag.x) * 0.005;
      pv.pitch = Math.max(-1.2, Math.min(1.2, pv.pitch - (e.clientY - drag.y) * 0.004));
      drag = { x: e.clientX, y: e.clientY };
    });
    el.addEventListener('pointerup', () => (drag = null));
    el.addEventListener('pointercancel', () => (drag = null));
  }

  setJoystick(x, y) { this.preview.joy.x = x; this.preview.joy.y = y; }
  setCrouch(on) { this.preview.crouchHeld = on; }
  previewJump() { const pv = this.preview; if (pv.jumpY === 0 && pv.crouch < 0.1) pv.jumpV = 2.4; }

  _updatePreview(dt) {
    const pv = this.preview, k = pv.keys;
    if (k.tl) pv.yaw += dt * 1.8;
    if (k.tr) pv.yaw -= dt * 1.8;
    const fwd = (k.f ? 1 : 0) - (k.b ? 1 : 0) - pv.joy.y;
    const str = (k.r ? 1 : 0) - (k.l ? 1 : 0) + pv.joy.x;
    const sp = 1.5;
    const fx = -Math.sin(pv.yaw), fz = -Math.cos(pv.yaw);
    const rx = Math.cos(pv.yaw), rz = -Math.sin(pv.yaw);
    const cam = this.camera;
    cam.position.x += (fx * fwd + rx * str) * sp * dt;
    cam.position.z += (fz * fwd + rz * str) * sp * dt;
    const target = pv.crouchHeld ? 0.55 : 0;
    pv.crouch += (target - pv.crouch) * Math.min(1, dt * 10);
    if (pv.jumpV !== 0 || pv.jumpY > 0) {
      pv.jumpV -= 9.81 * dt; pv.jumpY += pv.jumpV * dt;
      if (pv.jumpY <= 0) { pv.jumpY = 0; pv.jumpV = 0; }
    }
    cam.position.y = pv.baseEye - pv.crouch + pv.jumpY;
    cam.rotation.set(pv.pitch, pv.yaw, 0, 'YXZ');
  }

  _resize() {
    if (this.renderer.xr.isPresenting) return;
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }
}
