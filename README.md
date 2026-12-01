# 🎡 AR 遊樂運動場

用手機鏡頭把真實的平地變成「岩漿迷宮」：閃大石球、蹲下躲刺刺滾輪、跳過岩漿縫、躲開火球雨，抵達終點！

- 前端：純 HTML / CSS / JavaScript + Three.js + WebXR，**不用安裝 Node.js、不用打包**，檔案直接放上 **GitHub Pages** 就能跑
- 登入：**Firebase Authentication**（Google 帳號，第一次登入就等於註冊）
- 資料庫：**Cloudflare Workers + D1**（沒設定時會自動改用瀏覽器 localStorage）

---

## 📁 專案結構

```
index.html              單頁網站（登入、資料、選單、遊戲畫面）
css/style.css           遊樂園風格樣式
js/config.js            ★ 部署設定（Firebase、API 網址、遊戲參數）
js/courses.js           ★ 運動場設計（迷宮格子、機關）— 新增不同大小的場地改這裡
js/main.js              畫面流程
js/auth.js              Google 登入
js/store.js             資料存取（雲端 / 本機）
js/profile.js           BMI、統計、運動建議
js/calories.js          卡路里公式
js/fx.js                過關星星＋彩色紙片動畫
js/audio.js             背景音樂與音效（瀏覽器即時合成，不用音檔）
js/music.js             背景音樂樂譜（公有領域古典名曲）
js/game/engine.js       AR 掃描、放置、遊戲迴圈、岩漿判定、預覽模式
js/game/traps.js        機關：大石球、刺刺滾輪、岩漿縫、火球區
js/game/tracker.js      走路距離、蹲下、跳躍（上拋運動檢驗）、爬升
js/game/course-builder.js  運動場 3D 模型
worker/                 Cloudflare Worker API + D1 資料表
```

---

## 🚀 部署步驟（全部在網頁上操作，不用安裝任何軟體）

### 1. GitHub Pages
1. 在 GitHub 建立新的 repository（Public）。
2. 按 **Add file → Upload files**，把解壓縮後 `ar-park` 資料夾**裡面**的檔案和資料夾（`index.html`、`css`、`js`、`worker`、`README.md`）整批拖進去，按 **Commit changes**。
3. **Settings → Pages → Build and deployment**：Source 選 **Deploy from a branch**，Branch 選 **main**、資料夾選 **/ (root)**，按 Save。
4. 等 1～2 分鐘，網址會是 `https://你的帳號.github.io/repo名稱/`（GitHub Pages 預設就是 HTTPS，AR 一定要 HTTPS）。
5. 之後要改程式，直接在 GitHub 網頁上點檔案 → 鉛筆圖示編輯 → Commit，幾分鐘後網站就會更新。

### 2. Firebase（Google 登入）
1. 到 [Firebase Console](https://console.firebase.google.com/) 建立專案。
2. **Authentication → Sign-in method** → 啟用 **Google**。
3. **Authentication → Settings → Authorized domains** → 新增 `你的帳號.github.io`。
4. **專案設定 → 一般 → 你的應用程式** → 新增「網頁應用程式」（`</>` 圖示），把畫面上的 `apiKey / authDomain / projectId / appId` 填進 `js/config.js` 的 `FIREBASE_CONFIG`。
   - Firebase 的網頁 apiKey 本來就是公開在前端的識別碼，安全性靠「授權網域」和後端驗證登入 Token。
5. 沒填 Firebase 時，網站只能用訪客試玩，資料只存在那台裝置的瀏覽器。

### 3. Cloudflare D1 資料庫 + Worker API（在 Cloudflare 網頁後台操作）
1. **建立資料庫**：Cloudflare 後台 → **Storage & Databases → D1** → **Create database**，名稱填 `ar-park`。
2. **建立資料表**：進入 `ar-park` 資料庫 → **Console** 分頁 → 把 `worker/schema.sql` 的內容整個貼上 → **Execute**。
3. **建立 Worker**：**Workers & Pages → Create → Create Worker** → 名稱填 `ar-park-api` → Deploy → **Edit code**，把預設程式全部刪掉，貼上 `worker/src/index.js` 的內容 → **Deploy**。
4. **連接資料庫**：Worker → **Settings → Bindings → Add → D1 database**，Variable name 填 `DB`，資料庫選 `ar-park`。
5. **設定變數**：Worker → **Settings → Variables and Secrets → Add**：
   - `FIREBASE_PROJECT_ID` = 你的 Firebase 專案 ID
   - `ALLOWED_ORIGINS` = `https://你的帳號.github.io`
6. Worker 的網址（像 `https://ar-park-api.你的帳號.workers.dev`）填到 `js/config.js` 的 `API_BASE`。

Worker 會用 Google 公開金鑰驗證每個請求的 Firebase 登入 Token，每個人只能讀寫自己的資料。
（`worker/wrangler.toml` 是給習慣用指令列部署的人用的，用網頁後台部署可以忽略。）

---

## 📱 裝置支援

| 裝置 | 狀態 |
|---|---|
| Android + Chrome（需「Google Play 服務 for AR」） | ✅ 完整 AR 遊玩 |
| iPhone / iPad Safari | ⚠️ Safari 目前不支援 WebXR AR，只能用「預覽模式」 |
| 電腦 | 🎮 預覽模式（WASD 移動、空白鍵跳、C 蹲下） |

> 「掃描建模」的實作方式：用 WebXR 的 **hit-test** 持續偵測地面（並在支援時使用 **plane-detection** 平面偵測），把偵測到的地板記錄成 1m² 的格子（範圍 15 公尺內），累積到門檻就算建模完成。放置運動場時會檢查 10×10 範圍內有多少比例的地板被掃描到，不足時會提醒玩家。瀏覽器的 WebXR 目前無法取得完整的 3D 網格，所以不會偵測家具等障礙物，**場地淨空要靠玩家自己確認**。

---

## 🎮 遊戲規則與判定

- 起始 **5 顆愛心**（`config.js` 的 `maxHearts`）。被機關打到扣 1 顆，之後有 1.5 秒無敵時間。
- 踩進岩漿會出現紅色警告；回到原本的步道沒事，站在岩漿超過 2.5 秒扣 1 顆。
- **從岩漿直接穿越到另一條步道**（沿步道走需要超過 2 格才能到）→ 愛心直接歸零。
- 機關不透明度 `trapOpacity: 0.8`（透明度 20%）；若想要「只有 20% 不透明」改成 `0.2`。

### 機關
| 機關 | 怎麼躲 |
|---|---|
| 🪨 大石球 | 出發前先在場外等著，頭上顯示 3、2、1 倒數，地上箭頭閃爍表示哪一線道要滾過來，閃到另一條 |
| ⚙️ 刺刺滾輪 | 出發前在場外倒數 3 秒，然後在上半身高度朝玩家滾來，要蹲低（眼睛高度降 28 公分以上） |
| ⬆️ 岩漿縫 | 走到附近會提示「跳過去」，跨越時沒偵測到跳躍會扣血 |
| ☄️ 火球區 | 地上出現紅圈＋驚嘆號 1.6 秒後火球落下，要跑出紅圈 |

### 跳躍判斷（兩種方法，任一種成立就算）
**方法 1：手機高度＋上拋運動**
手機高度超過站姿 3 公分開始計時，回落時停止，得到空中時間 **T**、最高點 **h**，同時量上升和下降的速度。
理想上拋運動的預測時間 **Tpred = 2·√(2(h−0.03)/g)**。成立條件：
- 最高點 ≥ 6 公分
- 上升速度 ≥ 0.55 m/s、下降速度 ≥ 0.35 m/s（慢慢舉高手機、踮腳時速度很慢，不算）
- 0.4 ≤ T / Tpred ≤ 3.0（AR 追蹤有延遲，會把曲線抹平，所以容許範圍比理論寬）
- 和上一次上下起伏相隔 ≥ 0.55 秒（跑步時手機會規律快速晃動，不算跳）

**方法 2：加速度計失重偵測**
人在空中時手機跟著自由落體，加速度計讀數會掉到 0.5g 以下；落地瞬間會有 1.35g 以上的衝擊。
失重持續 0.17～0.9 秒、且 0.35 秒內出現落地衝擊，就算一次跳躍。這個方法不受 AR 追蹤延遲、跳躍時鏡頭模糊影響。

兩種方法同時偵測到同一次跳躍只算一次。起跳前的下蹲預備動作不會被算成「蹲下」。
參數在 `config.js` 的 `GAME.jump`，實測太嚴可以把 `minPeak`、`minUpV` 調小。
網址後面加 `?debug` 會在畫面上顯示即時的高度、速度、加速度，以及上一次判斷的結果和沒過的原因。

### 暫停
- 闖關中左邊有大大的 **暫停** 鍵：計時、機關全部停住，音樂變小聲。
- 地上會出現光圈標示暫停時站的位置，面板上的小雷達和文字會告訴你「往前 40 公分、往右 30 公分」。
- 要站回原位 **15 公分內**（`resumeTolerance`）才能按繼續，接著倒數 3 秒；倒數時離開原位會取消。
- 切到別的 App、關螢幕，或 AR 鏡頭追蹤中斷超過 0.8 秒，都會**自動暫停**。

### 地面掃描與平地判斷
- 手機拿太平時，準星會打到很遠的地面，AR 量到的高度誤差可達幾十公分，所以會誤判成高低不平。
- 現在**只用離手機 4.5 公尺內的點**來量高度（`scanGoodDist`），遠的點只算「有掃到」。
- 每格地面取多次量測的中位數，高低差用第 10 與第 90 百分位數相減，一兩格量錯不會影響結果。
- 掃描時畫面會提示手機角度，建議**往下傾斜 30～50°**，對著前方 1～4 公尺的地面。

### 音樂與音效
全部由瀏覽器的 Web Audio 即時合成，沒有任何音檔，也沒有錄音版權問題。旋律來自作曲家已過世超過 70 年的公有領域古典名曲：
- 選單／掃描：《The Entertainer》— Scott Joplin（1902）
- 闖關中：《天堂與地獄》康康舞曲 Galop infernal — Jacques Offenbach（1858）；剩 2 顆心以下會加快
- 過關：《快樂頌》— Beethoven（1824）
- 音效：按鈕、掃描、放置、開始哨音、機關倒數嗶聲、石球滾動、滾輪轉動、火球警報與爆炸、受傷、岩漿、跳躍、蹲下、暫停、過關、失敗，全部是原創合成。
- 右上角 🔊 可切換：音樂＋音效 → 只有音效 → 全部關閉。

### 其他統計
- **走路距離**：每移動 10 公分累計一次（濾掉手機晃動），速度超過 4.5 m/s 視為追蹤跳點不計。
- **蹲下**：眼睛高度比站姿低 max(25 公分, 眼高 18%) 並維持 0.15 秒。
- **爬升高度**：高度升高後穩定維持 2 秒以上（晃動 < 6 公分），視為走上較高的地面。平地上通常是 0。

### 卡路里公式
```
總消耗 = 基礎代謝 + 走路 + 跳躍 + 蹲下 + 爬升
基礎代謝 = 1 MET × 體重(kg) × 時間(小時)
走路     = 0.5 × 體重 × 距離(公里)
跳躍     = 次數 × 體重 × 9.81 × (平均跳高 + 0.15) ÷ 0.25 ÷ 4184
蹲下     = 次數 × 0.0045 × 體重
爬升     = 體重 × 9.81 × 爬升高度 ÷ 0.20 ÷ 4184
```
僅為依動作量的粗略估計。

### BMI 與建議
依衛福部國民健康署成人標準：< 18.5 過輕、18.5–24 健康、24–27 過重、≥ 27 肥胖。建議內容刻意保守，並標示「非醫療建議」。

---

## 🧩 新增不同大小的運動場
在 `js/courses.js` 新增一筆：
```js
{
  id: 'my-8x8', name: '我的 8×8 場', size: '8 × 8 公尺', cell: 1, difficulty: 2, emoji: '🎢',
  color: 'linear-gradient(135deg,#3ee0cf,#7b8cff)', desc: '…', available: true,
  grid: [ /* 8 個字串，每個 8 字元，S 入口 G 終點 . 步道 # 岩漿 J 岩漿縫 */ ],
  traps: [ /* ball / roller / jump / fire */ ],
}
```
`cell` 可改格子大小（公尺）。

## 🧪 本機測試
```bash
python3 -m http.server 8000
# 開 http://localhost:8000 ，用「預覽模式」測試
```
手機實測 AR 必須用 HTTPS（可以直接用 GitHub Pages 的網址）。

## 👤 訪客與註冊
- 訪客按「免登入，馬上試玩」就直接進選單，不用填任何資料；卡路里用 `js/config.js` 的 `GUEST_PROFILE`（預設 165 公分、60 公斤）估算。
- 選單、個人資料頁、結算畫面都會提示訪客用 Google 免費註冊。註冊後，訪客時期的闖關紀錄會自動搬到新帳號。

## ⚠️ 安全設計
- 每次進入關卡、每次「再挑戰一次」之前，都會顯示安全注意事項，玩家必須勾選三項確認才能開始：
  戶外平坦空地（公園廣場、操場）、周圍 15 公尺內淨空、會隨時留意真實環境。
- 掃描時只記錄**接近水平**的地面（傾斜小於約 14°）。
- 放置運動場時，若範圍內地面的高低差超過 20 公分（`GAME.maxGroundDiff`），代表可能是斜坡、台階或有桌椅等障礙物，**不允許放置**。
- 沒掃描到的區域系統無法確認，會提醒玩家親自確認。
