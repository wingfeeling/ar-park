// 動作追蹤：走路距離、蹲下、跳躍（上拋運動檢驗）、爬升高度
//
// 跳躍判斷原理：
//   手機跟著身體騰空時，高度變化接近自由落體的上拋運動。
//   當高度超過站姿基準 TH（6 公分）時開始計時，回落到 TH 以下時停止，得到「空中時間」T。
//   若最高點比 TH 高 h，理想上拋運動的預測時間為 Tpred = 2·√(2h/g)。
//   真正的跳躍 T 與 Tpred 會很接近；把手機慢慢舉高、踮腳時 T 會遠大於 Tpred。
//   考慮追蹤延遲與手部晃動，容許比值 0.5 ~ 2.0，並限制最低跳高 9 公分、空中時間 0.12~0.9 秒。
//
// 爬升判斷：高度升高後穩定維持 2 秒以上（晃動 < 6 公分），視為走上較高的地面，累計爬升高度。
const G = 9.81;
const TH = 0.06;

function median(a) {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
}

export class MotionTracker {
  constructor() { this.reset(); }

  reset() {
    Object.assign(this, {
      distance: 0, crouches: 0, jumps: 0, climb: 0, jumpHeights: [],
      anchor: null, standEye: null, locked: false, counting: false, hist: [],
      airborne: false, upT: 0, peak: 0, raised: false, raisedSince: 0,
      crouching: false, crouchStart: -1, crouchEnd: -10,
      lowSince: -1, preLowStand: null, lowMin: 0, lowMax: 0, rMin: 0, rMax: 0, lastTakeoff: -10, lastT: null,
    });
  }

  start() { this.locked = true; this.counting = true; this.anchor = null; }

  update(t, x, eye, z) {
    const dt = this.lastT == null ? 0 : Math.max(0, t - this.lastT);
    this.lastT = t;

    // 站姿眼睛高度基準
    if (!this.locked) {
      this.hist.push(eye);
      if (this.hist.length > 90) this.hist.shift();
      this.standEye = median(this.hist);
    } else if (!this.airborne && !this.crouching && Math.abs(eye - this.standEye) < 0.05) {
      this.standEye += (eye - this.standEye) * Math.min(1, dt * 0.2);
    }
    if (this.standEye == null) return;
    const rel = eye - this.standEye;

    // 走路距離（錨點法：每移動 10 公分才累計，濾掉手機晃動；速度過快視為追蹤跳點）
    if (this.counting) {
      if (!this.anchor) this.anchor = { x, z, t };
      const d = Math.hypot(x - this.anchor.x, z - this.anchor.z);
      if (d >= 0.1) {
        const sp = d / Math.max(t - this.anchor.t, 1e-3);
        if (sp < 4.5) this.distance += d;
        this.anchor = { x, z, t };
      }
    }

    // 蹲下：眼睛高度比站姿低 max(25cm, 身高眼高的 18%) 並維持 0.15 秒
    const crouchTh = -Math.max(0.25, this.standEye * 0.18);
    if (!this.crouching) {
      if (rel < crouchTh) {
        if (this.crouchStart < 0) this.crouchStart = t;
        else if (t - this.crouchStart > 0.15) {
          this.crouching = true;
          if (this.counting) this.crouches++;
        }
      } else this.crouchStart = -1;
    } else if (rel > -0.12) {
      this.crouching = false; this.crouchStart = -1; this.crouchEnd = t;
    } else {
      // 長時間穩定停在低處 → 視為走到較低的地面，重新校正（不扣除已計的蹲下次數）
      if (t - this.lowSince > 4 && this.lowMax - this.lowMin < 0.06) { this.preLowStand = this.standEye; this.standEye = eye; this.crouching = false; this.crouchEnd = t; }
    }
    if (rel < crouchTh) {
      if (this.lowSince == null || this.lowSince < 0) { this.lowSince = t; this.lowMin = this.lowMax = eye; }
      this.lowMin = Math.min(this.lowMin, eye); this.lowMax = Math.max(this.lowMax, eye);
      if (this.lowMax - this.lowMin >= 0.06) { this.lowSince = t; this.lowMin = this.lowMax = eye; }
    } else this.lowSince = -1;

    // 跳躍：上拋運動檢驗
    if (this.raised) {
      this.rMin = Math.min(this.rMin, eye); this.rMax = Math.max(this.rMax, eye);
      if (rel < TH) this.raised = false;
      else if (t - this.raisedSince > 2) {
        if (this.rMax - this.rMin < 0.06) {
          // 高度穩定維持在較高處 → 判定為走上了較高的地面（爬升），重新校正站姿基準
          const backFromLow = this.preLowStand != null && Math.abs(eye - this.preLowStand) < 0.12;
          if (this.counting && !backFromLow) this.climb += eye - this.standEye;
          this.preLowStand = null;
          this.standEye = eye; this.raised = false;
        } else { this.raisedSince = t; this.rMin = this.rMax = eye; }
      }
    } else if (!this.airborne) {
      if (rel > TH && !this.crouching) { this.airborne = true; this.upT = t; this.peak = rel; }
    } else {
      this.peak = Math.max(this.peak, rel);
      if (t - this.upT > 1.0) {
        this.airborne = false; this.raised = true; this.raisedSince = t; this.rMin = this.rMax = eye;
      } else if (rel < TH) {
        this.airborne = false;
        const T = t - this.upT;
        const hAbove = Math.max(this.peak - TH, 0);
        const Tpred = 2 * Math.sqrt((2 * hAbove) / G);
        const ratio = Tpred > 0 ? T / Tpred : 99;
        this.lastCheck = { T, Tpred, ratio, peak: this.peak };
        if (this.peak >= 0.09 && T >= 0.12 && T <= 0.9 && ratio >= 0.5 && ratio <= 2.0) {
          this.lastTakeoff = this.upT;
          if (this.counting) { this.jumps++; this.jumpHeights.push(this.peak); }
        }
      }
    }

  }

  avgJumpHeight() {
    if (!this.jumpHeights.length) return 0;
    return this.jumpHeights.reduce((a, b) => a + b, 0) / this.jumpHeights.length;
  }
}
