// 資料存取：有設定 API_BASE（Cloudflare Worker + D1）就存雲端，否則存在本機 localStorage。
import { API_BASE } from './config.js';
import { getIdToken } from './auth.js';
import { storage } from './safe-storage.js';

const remote = (user) => !!API_BASE && user && !user.guest;
const lk = (user, k) => `arpark_${k}_${user.uid}`;
const lget = (user, k, d) => { try { return JSON.parse(storage.getItem(lk(user, k))) ?? d; } catch { return d; } };
const lset = (user, k, v) => storage.setItem(lk(user, k), JSON.stringify(v));

async function api(path, opts = {}) {
  const token = await getIdToken();
  const res = await fetch(API_BASE.replace(/\/$/, '') + path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`API ${res.status}`);
  return res.json();
}

export async function getProfile(user) {
  if (remote(user)) {
    try { const p = (await api('/api/profile')).profile; if (p) lset(user, 'profile', p); return p; }
    catch (e) { console.warn(e); }
  }
  return lget(user, 'profile', null);
}

export async function saveProfile(user, profile) {
  lset(user, 'profile', profile);
  if (remote(user)) await api('/api/profile', { method: 'PUT', body: JSON.stringify(profile) });
  return profile;
}

export async function addRun(user, run) {
  const runs = lget(user, 'runs', []);
  runs.push(run);
  lset(user, 'runs', runs.slice(-500));
  if (remote(user)) {
    try { await api('/api/runs', { method: 'POST', body: JSON.stringify(run) }); }
    catch (e) { console.warn('上傳紀錄失敗，已先存在本機', e); }
  }
}

export async function listRuns(user) {
  if (remote(user)) {
    try { const r = (await api('/api/runs?days=180')).runs; lset(user, 'runs', r); return r; }
    catch (e) { console.warn(e); }
  }
  return lget(user, 'runs', []);
}
