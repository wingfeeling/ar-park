import { GAME, GUEST_PROFILE } from './config.js';
import { COURSES } from './courses.js';
import { initAuth, signInWithGoogle, signInGuest, signOut, firebaseReady, currentGuest, clearGuest } from './auth.js';
import { getProfile, saveProfile, addRun, listRuns } from './store.js';
import { bmi, bmiCategory, adviceFor, computeStats, fmtTime } from './profile.js';
import { estimateCalories } from './calories.js';
import { celebrate } from './fx.js';
import { audio } from './audio.js';

const $ = (s) => document.querySelector(s);
const HEART_SVG = '<svg viewBox="0 0 24 22" width="1em" height="1em"><path d="M12 21.3l-1.5-1.3C5.4 15.4 2 12.3 2 8.5 2 5.4 4.4 3 7.5 3c1.7 0 3.4.8 4.5 2.1C13.1 3.8 14.8 3 16.5 3 19.6 3 22 5.4 22 8.5c0 3.8-3.4 6.9-8.5 11.5L12 21.3z" fill="#ff2d6f" stroke="#fff" stroke-width="1.6"/></svg>';
const state = { user: null, profile: null, course: null, engine: null, mode: null, stopFx: null, lastStats: null };

// ---------------- 畫面切換 ----------------
function show(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
  window.scrollTo(0, 0);
}
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 1800);
}

// ---------------- 聲音 ----------------
// 瀏覽器規定使用者點過畫面才能出聲，所以第一次點擊時啟動音訊
['pointerdown', 'keydown', 'touchend'].forEach((ev) => document.addEventListener(ev, () => audio.unlock(), { capture: true, passive: true }));
document.addEventListener('click', (e) => {
  const b = e.target.closest('button, .course .btn');
  if (b && !b.disabled && !b.dataset.nosfx) audio.play('click');
}, true);
document.addEventListener('change', (e) => { if (e.target.matches('input[type=checkbox], input[type=radio]')) audio.play('tick'); }, true);
function refreshSoundButtons() { document.querySelectorAll('.btn-sound').forEach((b) => { b.textContent = audio.modeIcon(); b.title = audio.modeLabel(); }); }
document.querySelectorAll('.btn-sound').forEach((b) => {
  b.dataset.nosfx = '1';
  b.addEventListener('click', () => { audio.unlock(); audio.cycleMode(); refreshSoundButtons(); audio.play('toggle'); toast(audio.modeIcon() + ' ' + audio.modeLabel()); });
});
refreshSoundButtons();

// ---------------- 登入 ----------------
$('#btn-google').addEventListener('click', async () => {
  $('#login-msg').textContent = '';
  try { await signInWithGoogle(); }
  catch (e) { $('#login-msg').textContent = '登入失敗：' + (e.message || e.code); }
});
$('#btn-guest').addEventListener('click', () => onUser(signInGuest()));
// 訪客 → 註冊：登入 Google 後就是正式帳號
async function upgradeFromGuest() {
  if (!firebaseReady()) { toast('網站還沒開放帳號註冊，請先繼續試玩'); return; }
  try { await signInWithGoogle(); }
  catch (e) { toast('登入失敗：' + (e.message || e.code)); }
}
document.querySelectorAll('[data-signup]').forEach((b) => b.addEventListener('click', upgradeFromGuest));
$('#btn-logout').addEventListener('click', async () => { await signOut(); onUser(null); });

async function onUser(user) {
  state.user = user;
  audio.music('menu');
  if (!user) {
    show('screen-login');
    if (!firebaseReady()) {
      $('#btn-google').disabled = true;
      $('#login-msg').textContent = '（網站管理者尚未設定 Firebase，目前可先用訪客身分試玩）';
    }
    return;
  }
  // 訪客升級成正式帳號：把訪客時期的闖關紀錄搬到新帳號
  const guest = !user.guest && currentGuest();
  if (guest) {
    try {
      const old = await listRuns(guest);
      for (const r of old) await addRun(user, r);
      if (old.length) toast(`已把訪客時的 ${old.length} 筆紀錄存到你的帳號`);
    } catch (e) { console.warn('搬移訪客紀錄失敗', e); }
    clearGuest();
  }
  state.profile = await getProfile(user);
  // 訪客不用填資料，直接用預設值開始玩
  if (user.guest && !state.profile?.nickname) state.profile = { ...GUEST_PROFILE };
  if (!state.profile || !state.profile.nickname) openSetup(true);
  else renderMenu();
}

// ---------------- 個人資料設定 ----------------
const form = $('#profile-form');
function updateBmiLive() {
  const v = bmi(+form.heightCm.value, +form.weightKg.value);
  const c = bmiCategory(v);
  $('#bmi-live').innerHTML = v ? `BMI：<b style="color:${c.color}">${v.toFixed(1)}</b>（${c.label}）` : 'BMI：—';
}
form.addEventListener('input', updateBmiLive);
function openSetup(first) {
  const p = state.profile || {};
  form.nickname.value = p.nickname || state.user?.name || '';
  form.heightCm.value = p.heightCm || '';
  form.weightKg.value = p.weightKg || '';
  const g = form.querySelector(`input[name=gender][value="${p.gender || 'other'}"]`); if (g) g.checked = true;
  $('#btn-setup-cancel').classList.toggle('hidden', !!first);
  updateBmiLive();
  show('screen-setup');
}
$('#btn-setup-cancel').addEventListener('click', () => renderProfile());
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const p = {
    nickname: form.nickname.value.trim().slice(0, 20),
    gender: form.gender.value,
    heightCm: +(+form.heightCm.value).toFixed(1),
    weightKg: +(+form.weightKg.value).toFixed(1),
  };
  if (!p.nickname) return;
  try { state.profile = await saveProfile(state.user, p); }
  catch (err) { alert('儲存到雲端失敗，已先存在這台裝置：' + err.message); state.profile = p; }
  renderMenu();
});

// ---------------- 運動場選單 ----------------
function setAvatar(el) {
  if (state.user?.photo) { el.style.backgroundImage = `url("${state.user.photo}")`; el.textContent = ''; }
  else { el.style.backgroundImage = ''; el.textContent = '🙂'; }
}
function renderMenu() {
  setAvatar($('#menu-avatar'));
  $('#menu-name').textContent = state.profile?.nickname || '玩家';
  $('#menu-sub').textContent = state.user?.guest ? '訪客模式' : state.user?.email || '';
  document.querySelectorAll('.guest-only').forEach((el) => el.classList.toggle('hidden', !state.user?.guest));
  const list = $('#course-list');
  list.innerHTML = '';
  for (const c of COURSES) {
    const el = document.createElement('div');
    el.className = 'course' + (c.available ? '' : ' locked');
    el.style.background = c.color;
    el.innerHTML = `<div class="emo">${c.emoji}</div><h3>${c.name}</h3>
      <div class="meta">📐 ${c.size}　難度 ${'★'.repeat(c.difficulty)}${'☆'.repeat(5 - c.difficulty)}</div>
      <p>${c.desc}</p><button class="btn">${c.available ? '進入運動場 ▶' : '🔒 即將推出'}</button>`;
    if (c.available) el.querySelector('.btn').addEventListener('click', () => openGame(c));
    list.appendChild(el);
  }
  show('screen-menu');
}
$('#btn-to-profile').addEventListener('click', () => renderProfile());
$('#btn-profile-back').addEventListener('click', () => renderMenu());
$('#btn-edit-profile').addEventListener('click', () => openSetup(false));

// ---------------- 個人資料／統計頁 ----------------
function chartSVG(weeks) {
  const W = 640, H = 220, pad = 30, bw = (W - pad * 2) / weeks.length;
  const max = Math.max(5, ...weeks.map((w) => w.kcal)) * 1.1;
  const cols = ['#ff5fa2', '#ffd23f', '#3ee0cf', '#7b8cff', '#ff8c42', '#9bf06b', '#c77dff', '#ff5fa2'];
  let s = `<svg viewBox="0 0 ${W} ${H + 30}" role="img" aria-label="每週卡路里">`;
  weeks.forEach((w, i) => {
    const h = ((H - pad) * w.kcal) / max, x = pad + i * bw + 8, y = H - h;
    const d = new Date(w.start);
    s += `<rect x="${x}" y="${y}" width="${bw - 16}" height="${Math.max(h, 2)}" rx="10" fill="${cols[i]}"/>`;
    s += `<text x="${x + (bw - 16) / 2}" y="${y - 6}" text-anchor="middle" font-size="15" font-weight="700" fill="#2b1748">${Math.round(w.kcal)}</text>`;
    s += `<text x="${x + (bw - 16) / 2}" y="${H + 20}" text-anchor="middle" font-size="13" fill="#7a6a93">${i === weeks.length - 1 ? '本週' : `${d.getMonth() + 1}/${d.getDate()}`}</text>`;
  });
  return s + `<line x1="${pad}" y1="${H}" x2="${W - pad}" y2="${H}" stroke="#eadcff" stroke-width="2"/></svg>`;
}
async function renderProfile() {
  const p = state.profile || {};
  setAvatar($('#pf-avatar'));
  $('#pf-name').textContent = p.nickname || '玩家';
  const gl = { male: '男', female: '女', other: '不透露' }[p.gender] || '—';
  $('#pf-meta').textContent = `性別：${gl}　身高 ${p.heightCm || '—'} 公分　體重 ${p.weightKg || '—'} 公斤`;
  const v = bmi(p.heightCm, p.weightKg), c = bmiCategory(v);
  $('#pf-bmi').innerHTML = `<b>${v ? v.toFixed(1) : '—'}</b><span>BMI${c ? '・' + c.label : ''}</span>`;
  $('#pf-bmi').style.background = c ? c.color : '#aaa';
  $('#pf-advice').innerHTML = adviceFor(c).map((a) => `<li>${a}</li>`).join('');
  show('screen-profile');
  const runs = (await listRuns(state.user)).sort((a, b) => b.createdAt - a.createdAt);
  const st = computeStats(runs);
  $('#pf-stats').innerHTML = [
    ['🏆 闖關成功', `${st.success}<small> 次</small>`],
    ['💔 闖關失敗', `${st.fail}<small> 次</small>`],
    ['🎯 成功率', `${Math.round(st.rate * 100)}<small> %</small>`],
    ['📅 闖關頻率', `${st.perWeek.toFixed(1)}<small> 次/週</small>`],
    ['🗓️ 近 30 天運動', `${st.activeDays30}<small> 天</small>`],
    ['🔥 本週消耗', `${Math.round(st.thisWeekKcal)}<small> kcal</small>`],
    ['⚡ 最佳過關時間', st.bestTime != null ? fmtTime(st.bestTime) : '—'],
    ['🕒 最近一次', st.last ? new Date(st.last).toLocaleDateString('zh-TW') : '—'],
  ].map(([k, v]) => `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('');
  $('#pf-chart').className = 'chart';
  $('#pf-chart').innerHTML = chartSVG(st.weeks);
  $('#pf-runs').innerHTML = runs.length ? runs.slice(0, 12).map((r) => {
    const course = COURSES.find((c) => c.id === r.courseId);
    return `<div class="run"><span><span class="tag ${r.success ? 'ok' : 'no'}">${r.success ? '成功' : '失敗'}</span> ${course?.name || r.courseId}</span>
      <span>${fmtTime(r.durationS)}・${Math.round(r.calories)} kcal・${new Date(r.createdAt).toLocaleDateString('zh-TW')}</span></div>`;
  }).join('') : '<p class="muted">還沒有紀錄，快去挑戰第一個運動場吧！</p>';
}

// ---------------- 遊戲 ----------------
const panels = ['#panel-pause', '#panel-safety', '#panel-error', '#panel-intro', '#panel-scan', '#panel-place', '#panel-ready', '#overlay-fail', '#overlay-win', '#panel-results'];
function panel(id) {
  panels.forEach((p) => $(p).classList.toggle('hidden', p !== id));
  $('#preview-controls').classList.toggle('hidden', !(state.mode === 'preview' && (!id || id === '#panel-pause')));
  $('#btn-pause').classList.toggle('hidden', id !== null || !state.running);
}

// 每次進入關卡（含再挑戰）前都要看安全注意事項，並逐項勾選確認
let afterSafety = null;
function askSafety(next) {
  afterSafety = next;
  document.querySelectorAll('#safety-checks input').forEach((c) => (c.checked = false));
  $('#btn-safety-ok').disabled = true;
  $('#panel-safety').scrollTop = 0;
  panel('#panel-safety');
}
$('#safety-checks').addEventListener('change', () => {
  $('#btn-safety-ok').disabled = ![...document.querySelectorAll('#safety-checks input')].every((c) => c.checked);
});
$('#btn-safety-ok').addEventListener('click', () => { const f = afterSafety; afterSafety = null; f?.(); });
$('#btn-safety-back').addEventListener('click', () => closeGame());

function renderHearts(el, n, popIndex = -1) {
  el.innerHTML = '';
  for (let i = 0; i < GAME.maxHearts; i++) {
    const s = document.createElement('span');
    s.className = 'h' + (i >= n ? ' lost' : '') + (i === popIndex ? ' pop' : '');
    s.innerHTML = HEART_SVG;
    el.appendChild(s);
  }
}

async function ensureEngine() {
  if (state.engine) return state.engine;
  const { GameEngine } = await import('./game/engine.js');
  state.engine = new GameEngine($('#game-canvas'), $('#game'), {
    onScanProgress: (p, info) => {
      $('#scan-bar').style.width = Math.round(p * 100) + '%';
      $('#scan-info').textContent = `已量好高度的地面 ${info.cells} 格（${Math.round(p * 100)}%）`;
      // 手機角度提示：拿太平時準星會打到很遠的地面，高度量不準
      const a = info.aim, el = $('#scan-aim');
      let msg = '', cls = 'ok';
      if (a) {
        if (a.down < 20) { msg = `📐 手機太平了（約往下 ${Math.max(0, Math.round(a.down))}°），請往下傾斜到 30～50°，對著前方 1～4 公尺的地面`; cls = 'warn'; }
        else if (a.dist != null && a.dist > 4.5) { msg = '📐 掃到的地面太遠，請再往下傾斜一點'; cls = 'warn'; }
        else if (a.down > 75) { msg = '📐 手機稍微抬高一點，對著前方 1～4 公尺的地面'; cls = 'warn'; }
        else if (!a.aimed) { msg = '🔎 還沒找到地面，慢慢左右移動手機'; cls = 'warn'; }
        else msg = `👍 角度很好（往下約 ${Math.round(a.down)}°），慢慢轉一圈、走動掃過整個區域`;
      }
      el.textContent = msg; el.className = 'aim ' + cls; el.classList.toggle('hidden', !msg);
    },
    onScanDone: () => panel('#panel-place'),
    onPlaceUpdate: ({ valid, coverage, slope, measured, aimed }) => {
      $('#btn-place').disabled = !valid;
      const diff = measured >= 2 ? `高低差約 ${Math.round(slope * 100)} 公分（量了 ${measured} 格）` : '';
      $('#place-info').innerHTML = !aimed ? '⚠️ 請把鏡頭對準平坦的地面'
        : !valid ? `⛔ 這個範圍的地面${diff}，可能是斜坡、台階或有障礙物，不能放置。請換到平地或轉個方向；如果你確定是平地，可以按「重新掃描」，手機往下傾斜 30～50° 再掃一次。`
        : coverage >= 0.7 ? `🟢 範圍內地面已掃描 ${Math.round(coverage * 100)}%，是平地${diff ? '，' + diff : ''}`
        : `🟡 範圍內只掃描到 ${Math.round(coverage * 100)}% 的地面。沒掃到的地方系統無法確認，請親自確認整個 ${state.course.size} 的區域都是淨空平地，或繼續掃描。`;
    },
    onError: (err) => {
      $('#error-msg').textContent = err?.message || String(err);
      $('#hud').classList.add('hidden');
      panel('#panel-error');
    },
    onPlaced: () => {
      panel('#panel-ready');
      $('#hud').classList.remove('hidden');
      $('#timer').textContent = '00:00.0';
      updateCounters({ distanceM: 0, crouches: 0, jumps: 0 });
      $('#lava-vignette').classList.remove('on');
    },
    onRunStart: () => {
      toast('⏱️ 開始計時！衝啊！');
      state.running = true; $('#btn-pause').classList.remove('hidden');
      audio.setTempo(1); audio.music('game');
    },
    onSfx: (type, d) => {
      if (type === 'jump' || type === 'crouch') return; // 由 onMotion 處理
      audio.play(type, d);
      if (type === 'hit' && d.hearts > 0 && d.hearts <= 2) audio.setTempo(1.12); // 快沒血了，音樂加快
    },
    onMotion: (type, info) => {
      const ph = state.engine?.phase;
      if (!['ready', 'armed', 'run'].includes(ph)) return;
      audio.play(type, info);
      const label = type === 'jump' ? '🦘 跳躍' : '🙇 蹲下';
      motionPop(info.counted ? `${label} +1` : `${label}偵測到了！`);
    },
    onPause: (reason) => {
      state.running = false;
      $('#pause-reason').textContent = reason === 'lost' ? '📷 鏡頭追蹤中斷，已自動暫停（可能是鏡頭被擋住、太暗或晃太快）'
        : reason === 'hidden' ? '📱 離開了遊戲畫面，已自動暫停' : '計時和機關都停住了，先處理好狀況再繼續。';
      $('#resume-count').classList.add('hidden');
      $('#hint').classList.remove('show');
      panel('#panel-pause');
      audio.setDuck(0.25);
    },
    onPauseUpdate: (u) => updatePauseGuide(u),
    onResume: () => {
      state.running = true;
      panel(null);
      $('#resume-count').classList.add('hidden');
      toast('▶️ 繼續闖關！');
      audio.setDuck(1);
    },
    onTick: (s) => { $('#timer').textContent = fmtTime(s.durationS); updateCounters(s); },
    onHearts: (n, msg) => {
      renderHearts($('#hearts'), n, msg ? n : -1);
      if (msg) {
        toast(`💥 ${msg}`);
        const f = $('#hit-flash'); f.classList.add('on'); setTimeout(() => f.classList.remove('on'), 120);
      }
    },
    onHint: (text) => { const h = $('#hint'); h.textContent = text; h.classList.toggle('show', !!text); },
    onLava: (on) => $('#lava-vignette').classList.toggle('on', on),
    onFrame: (p, markers) => drawMinimap(p, markers),
    onFail: (stats, msg) => { state.running = false; $('#btn-pause').classList.add('hidden'); audio.music(null); setTimeout(() => { if (state.engine?.phase === 'fail') audio.music('menu'); }, 2600); finishRun(false, stats, msg); },
    onWin: (stats) => {
      state.running = false; $('#btn-pause').classList.add('hidden');
      audio.music(null); setTimeout(() => { if (state.engine?.phase === 'win') audio.music('win'); }, 1500);
      finishRun(true, stats);
    },
    onSessionEnd: () => closeGame(),
  });
  return state.engine;
}

// 跳躍／蹲下偵測到時的小提示（讓玩家知道動作有被算到）
let popTimer;
function motionPop(text) {
  const el = $('#motion-pop');
  el.textContent = text; el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  clearTimeout(popTimer); popTimer = setTimeout(() => el.classList.remove('show'), 1100);
}

// 暫停時引導玩家站回原位
function updatePauseGuide({ dist, fwd, right, ok, cd, cancelled, lost }) {
  const cm = (v) => Math.max(5, Math.round(Math.abs(v) * 100 / 5) * 5);
  let txt;
  if (lost) txt = '📷 正在重新定位…請把鏡頭對著地面慢慢移動';
  else if (ok) txt = '✅ 位置正確，可以繼續了！';
  else {
    const parts = [];
    if (Math.abs(fwd) >= 0.05) parts.push(`往${fwd > 0 ? '前' : '後'} ${cm(fwd)} 公分`);
    if (Math.abs(right) >= 0.05) parts.push(`往${right > 0 ? '右' : '左'} ${cm(right)} 公分`);
    txt = parts.join('、') || '再靠近一點';
  }
  $('#pause-guide').textContent = txt;
  $('#pause-guide').className = 'guide ' + (ok ? 'ok' : 'no');
  $('#pause-dist').textContent = `離原位 ${Math.round(dist * 100)} 公分（要在 ${Math.round((GAME.resumeTolerance || 0.15) * 100)} 公分內）`;
  $('#btn-resume').disabled = !ok || cd > 0;
  // 小雷達：中心是玩家（朝上是面對的方向），綠點是要回去的位置
  const r = 46, scale = r / Math.max(0.6, Math.min(3, dist * 1.3));
  const x = Math.max(-r, Math.min(r, right * scale)), y = Math.max(-r, Math.min(r, -fwd * scale));
  $('#radar-dot').setAttribute('cx', 60 + x); $('#radar-dot').setAttribute('cy', 60 + y);
  $('#radar-dot').setAttribute('fill', ok ? '#00e676' : '#ffb300');
  $('#radar-tol').setAttribute('r', Math.max(3, (GAME.resumeTolerance || 0.15) * scale));
  $('#radar-tol').setAttribute('cx', 60 + x); $('#radar-tol').setAttribute('cy', 60 + y);
  const rc = $('#resume-count');
  if (cd > 0) { rc.classList.remove('hidden'); if (rc.textContent !== String(cd)) { rc.textContent = cd; rc.classList.remove('pulse'); void rc.offsetWidth; rc.classList.add('pulse'); } }
  else rc.classList.add('hidden');
  if (cancelled) toast('⚠️ 離開原位了，請站回去再按繼續');
}

function updateCounters(s) {
  $('#c-dist').textContent = `🚶 ${s.distanceM.toFixed(1)} m`;
  $('#c-crouch').textContent = `⬇️ ${s.crouches}`;
  $('#c-jump').textContent = `⬆️ ${s.jumps}`;
}

function drawMinimap(p, markers) {
  const cv = $('#minimap'), g = cv.getContext('2d'), m = state.engine.model;
  const n = Math.max(m.rows, m.cols), s = cv.width / n;
  g.clearRect(0, 0, cv.width, cv.height);
  const toPx = (x, z) => [((x / m.cs + m.sc) + 0.5) * s, (m.rows - 1 - (-z / m.cs + m.sr) + 0.5) * s];
  for (let r = 0; r < m.rows; r++) for (let c = 0; c < m.cols; c++) {
    const t = m.type(c, r);
    g.fillStyle = t === '#' ? 'rgba(255,90,20,.75)' : t === 'S' ? '#2ee86b' : t === 'G' ? '#ffd23f' : t === 'J' ? '#ff9f1c' : 'rgba(255,255,255,.85)';
    g.fillRect(c * s + 0.5, (m.rows - 1 - r) * s + 0.5, s - 1, s - 1);
  }
  for (const k of markers) {
    const [x, y] = toPx(k.x, k.z);
    g.beginPath(); g.arc(x, y, s * 0.35, 0, Math.PI * 2);
    if (k.ring) { g.strokeStyle = k.color; g.lineWidth = 2; g.stroke(); } else { g.fillStyle = k.color; g.fill(); }
  }
  const [px, py] = toPx(p.x, p.z);
  g.save(); g.translate(px, py); g.rotate(p.heading);
  g.fillStyle = '#7b3cff'; g.strokeStyle = '#fff'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(0, -s * 0.6); g.lineTo(s * 0.4, s * 0.4); g.lineTo(-s * 0.4, s * 0.4); g.closePath(); g.fill(); g.stroke();
  g.restore();
}

async function openGame(course) {
  state.course = course;
  state.mode = null;
  state.running = false;
  audio.music('menu');
  $('#app').classList.add('hidden');
  $('#game').classList.remove('hidden');
  $('#hud').classList.add('hidden');
  $('#preview-controls').classList.add('hidden');
  $('#intro-title').textContent = `${course.emoji} ${course.name}`;
  $('#intro-size').textContent = course.size;
  $('#safety-size').textContent = course.size;
  askSafety(() => panel('#panel-intro'));
  const engine = await ensureEngine();
  engine.loadCourse(course);
  renderHearts($('#hearts'), GAME.maxHearts);
  const { GameEngine } = await import('./game/engine.js');
  const ok = await GameEngine.arSupported();
  $('#btn-start-scan').disabled = !ok;
  $('#intro-ar-msg').textContent = ok ? '' : '這個瀏覽器不支援 WebXR AR（例如 iPhone Safari 或電腦）。可以先用預覽模式體驗；正式遊玩請用 Android 的 Chrome。';
}

$('#btn-start-scan').addEventListener('click', async () => {
  try {
    state.mode = 'ar';
    panel('#panel-scan');
    await state.engine.startAR();
  } catch (e) {
    console.error(e);
    panel('#panel-intro');
    $('#intro-ar-msg').textContent = '無法啟動 AR：' + (e.message || e) + '。請確認已允許相機權限。';
  }
});
$('#btn-preview').addEventListener('click', () => {
  state.mode = 'preview';
  panel('#panel-scan');
  state.engine.startPreview();
});
$('#btn-place').addEventListener('click', () => state.engine.confirmPlace());
$('#btn-rescan').addEventListener('click', () => { panel('#panel-scan'); state.engine.rescan(); });
$('#btn-go').addEventListener('click', () => { panel(null); state.engine.arm(); });
// 暫停／繼續
$('#btn-pause').addEventListener('click', () => state.engine?.pause('user'));
$('#btn-resume').addEventListener('click', () => {
  if (state.engine?.requestResume()) { $('#btn-resume').disabled = true; }
  else toast('📍 請先站回原位（15 公分內）');
});
$('#btn-pause-quit').addEventListener('click', () => { if (confirm('要結束這次闖關、回運動場選單嗎？這次的進度不會保存。')) closeGame(); });
// 切到別的 App、關螢幕時自動暫停
document.addEventListener('visibilitychange', () => { if (document.hidden && state.engine?.phase === 'run') state.engine.pause('hidden'); });
$('#btn-exit-game').addEventListener('click', () => { if (confirm('要離開運動場嗎？這次的進度不會保存。')) closeGame(); });

function closeGame() {
  state.stopFx?.(); state.stopFx = null;
  state.running = false;
  $('#btn-pause').classList.add('hidden');
  audio.setDuck(1); audio.setTempo(1); audio.music('menu');
  state.engine?.stop();
  $('#game').classList.add('hidden');
  $('#app').classList.remove('hidden');
  renderMenu();
}

async function finishRun(success, stats, msg) {
  $('#hint').classList.remove('show');
  $('#lava-vignette').classList.remove('on');
  const cal = estimateCalories({ ...stats, weightKg: state.profile?.weightKg });
  state.lastStats = { ...stats, cal };
  const run = {
    courseId: state.course.id, success, durationS: +stats.durationS.toFixed(2), distanceM: +stats.distanceM.toFixed(2),
    crouches: stats.crouches, jumps: stats.jumps, climbM: +stats.climbM.toFixed(2), calories: +cal.total.toFixed(2),
    heartsLeft: stats.hearts, mode: state.mode, createdAt: Date.now(),
  };
  addRun(state.user, run); // 預覽模式也會記錄（mode 欄位會標示 preview），方便測試
  if (success) {
    panel('#overlay-win');
    state.stopFx = celebrate($('#fx-canvas'));
  } else {
    setTimeout(() => {
      $('#fail-msg').textContent = msg || '愛心用完了！';
      $('#fail-stats').textContent = `用時 ${fmtTime(stats.durationS)}・走了 ${stats.distanceM.toFixed(1)} 公尺・約消耗 ${cal.total.toFixed(1)} kcal`;
      panel('#overlay-fail');
    }, 500);
  }
}

function showResults() {
  state.stopFx?.(); state.stopFx = null;
  const s = state.lastStats;
  renderHearts($('#res-hearts'), s.hearts);
  $('#res-grid').innerHTML = [
    ['⏱️ 闖關時間', fmtTime(s.durationS)],
    ['🚶 走了多遠', `${s.distanceM.toFixed(1)} m`],
    ['⬇️ 蹲下次數', `${s.crouches} 次`],
    ['⬆️ 跳躍次數', `${s.jumps} 次`],
    ['🧗 爬升高度', `${s.climbM.toFixed(2)} m`],
    ['❤️ 剩餘愛心', `${s.hearts} / ${s.maxHearts}`],
  ].map(([k, v]) => `<div><small>${k}</small><b>${v}</b></div>`).join('') +
    `<div class="wide"><small>🔥 估計消耗卡路里</small><b>${s.cal.total.toFixed(1)} kcal</b></div>`;
  const P = s.cal.parts;
  $('#res-formula').innerHTML = `
    <p>總消耗 = 基礎代謝 + 走路 + 跳躍 + 蹲下 + 爬升</p>
    <ul>
      <li>基礎代謝 1 MET × 體重 × 時間(小時)：${P.base.toFixed(2)} kcal</li>
      <li>走路 0.5 × 體重 × 距離(公里)：${P.walk.toFixed(2)} kcal</li>
      <li>跳躍 次數 × 體重 × 9.81 × (跳高+0.15m) ÷ 25% 效率 ÷ 4184：${P.jump.toFixed(2)} kcal</li>
      <li>蹲下 次數 × 0.0045 × 體重：${P.squat.toFixed(2)} kcal</li>
      <li>爬升 體重 × 9.81 × 高度 ÷ 20% 效率 ÷ 4184：${P.climb.toFixed(2)} kcal</li>
    </ul>
    ${s.cal.usedDefaultWeight ? '<p>（尚未填寫體重，以 60 公斤估算）</p>' : ''}
    <p>此為依動作量的粗略估計，僅供參考。</p>`;
  panel('#panel-results');
}

$('#btn-to-results').addEventListener('click', showResults);
const retry = () => { state.stopFx?.(); state.stopFx = null; audio.setTempo(1); audio.music('menu'); askSafety(() => state.engine.retry()); };
$('#btn-fail-retry').addEventListener('click', retry);
$('#btn-res-retry').addEventListener('click', retry);
$('#btn-fail-menu').addEventListener('click', closeGame);
$('#btn-res-menu').addEventListener('click', closeGame);
$('#btn-error-menu').addEventListener('click', closeGame);
$('#btn-error-retry').addEventListener('click', () => { const c = state.course; closeGame(); if (c) openGame(c); });
$('#btn-res-profile').addEventListener('click', () => { closeGame(); renderProfile(); });

// 預覽模式：虛擬搖桿與按鈕
(() => {
  const joy = $('#joystick'), knob = $('#joy-knob');
  let id = null;
  const move = (e) => {
    const r = joy.getBoundingClientRect();
    let x = (e.clientX - r.left - r.width / 2) / (r.width / 2), y = (e.clientY - r.top - r.height / 2) / (r.height / 2);
    const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
    knob.style.transform = `translate(${x * 34}px, ${y * 34}px)`;
    state.engine?.setJoystick(x, y);
  };
  joy.addEventListener('pointerdown', (e) => { id = e.pointerId; joy.setPointerCapture(id); move(e); });
  joy.addEventListener('pointermove', (e) => { if (e.pointerId === id) move(e); });
  const end = () => { id = null; knob.style.transform = ''; state.engine?.setJoystick(0, 0); };
  joy.addEventListener('pointerup', end); joy.addEventListener('pointercancel', end);
  $('#pv-jump').addEventListener('pointerdown', (e) => { e.preventDefault(); state.engine?.previewJump(); });
  const c = $('#pv-crouch');
  c.addEventListener('pointerdown', (e) => { e.preventDefault(); state.engine?.setCrouch(true); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => c.addEventListener(ev, () => state.engine?.setCrouch(false)));
})();

if (new URLSearchParams(location.search).has('debug')) {
  window.arpark = state; window.arparkAudio = audio;
  // 除錯面板：顯示跳躍判斷的即時數值，方便實地調整
  const d = document.createElement('pre'); d.id = 'debug'; $('#game').appendChild(d);
  setInterval(() => {
    const e = state.engine; if (!e || $('#game').classList.contains('hidden')) return;
    const tr = e.tracker, lp = e.lastPlayer, c = tr.lastCheck;
    d.textContent = [
      `phase ${e.phase}`,
      lp ? `眼高 ${lp.eye.toFixed(3)} 站姿 ${(tr.standEye ?? 0).toFixed(3)} 差 ${((lp.eye - (tr.standEye ?? 0)) * 100).toFixed(1)}cm` : '',
      `速度 ${tr.vel.toFixed(2)} m/s  加速度 ${tr.accSeen ? tr.acc.g.toFixed(2) + 'g' : '無'}`,
      `跳 ${tr.jumps} 蹲 ${tr.crouches}`,
      c ? `上次判斷(${c.src}) ${c.why} 高${(c.peak * 100).toFixed(1)}cm T${c.T.toFixed(2)}s` + (c.ratio ? ` 比${c.ratio.toFixed(2)} 升${c.up.toFixed(2)} 降${c.down.toFixed(2)}` : '') : '',
    ].join('\n');
  }, 150);
}

// 啟動
initAuth(onUser).catch((e) => {
  console.error(e);
  show('screen-login');
  $('#login-msg').textContent = '登入服務載入失敗：' + e.message;
});
