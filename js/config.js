// ============================================================
//  AR 遊樂運動場 — 設定檔（部署前請填寫 Firebase 與 API 設定）
// ============================================================

// 1) Firebase 專案設定：Firebase Console → 專案設定 → 一般 → 你的應用程式 → SDK 設定
//    留空時網站會以「訪客模式」運作（資料只存在本機瀏覽器）。
export const FIREBASE_CONFIG = {
  apiKey: '',
  authDomain: '',
  projectId: '',
  appId: '',
};

// 2) Cloudflare Worker（D1 資料庫 API）網址，例如 'https://ar-park-api.你的帳號.workers.dev'
//    留空時資料會存在瀏覽器 localStorage。
export const API_BASE = '';

// 3) 遊戲參數（之後想調難度就改這裡）
export const GAME = {
  maxHearts: 5,            // 起始愛心數
  trapOpacity: 0.8,        // 機關物件不透明度：透明度 20% = 不透明度 0.8（若要 20% 不透明，改成 0.2）
  invulnSeconds: 1.5,      // 被打中後的無敵時間（秒），避免同一個機關連續扣血
  lavaBurnSeconds: 2.5,    // 站在岩漿裡超過幾秒扣 1 顆心
  edgeTolerance: 0.2,      // 步道邊緣容錯（公尺），追蹤誤差不會誤判踩岩漿
  scanRadius: 15,          // 掃描範圍（公尺）
  scanTargetCells: 30,     // 掃描完成門檻：偵測到幾個 1m² 的地板格
  maxGroundDiff: 0.2,      // 運動場範圍內地面最高與最低的高度差上限（公尺），超過代表不是平地或有障礙物，不能放置
  scanMinSeconds: 3,       // 最少掃描秒數
  scanGoodDist: 4.5,       // 量地面高度只採用離手機幾公尺內的點（太遠、手機拿太平時，AR 量到的高度誤差很大）
  trapCountdown: 3,        // 大石球、刺刺滾輪出發前在場外倒數幾秒
  resumeTolerance: 0.15,   // 暫停後要站回原位的容許誤差（公尺）
  resumeCountdown: 3,      // 站回原位按「繼續」後倒數幾秒才恢復
  autoPauseLostSeconds: 0.8, // AR 追蹤中斷超過幾秒自動暫停
  // 跳躍判斷參數（一般不用改；偵測太嚴可以把 minPeak、minUpV 調小）
  jump: { minPeak: 0.06, minUpV: 0.55, minDownV: 0.35, ratioMin: 0.4, ratioMax: 3.0 },
};

// 4) 訪客預設資料：訪客不用填任何資料就能直接玩，卡路里用這組數值估算
export const GUEST_PROFILE = { nickname: '訪客玩家', gender: 'other', heightCm: 165, weightKg: 60 };
