// Google 帳號登入（Firebase Authentication）。第一次登入即自動註冊。
import { FIREBASE_CONFIG } from './config.js';
import { storage } from './safe-storage.js';

const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
let fb = null;
const GUEST_KEY = 'arpark_guest';

export const firebaseReady = () => !!(FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.projectId);

export function currentGuest() {
  try { return JSON.parse(storage.getItem(GUEST_KEY) || 'null'); } catch { return null; }
}

export async function initAuth(onChange) {
  if (!firebaseReady()) { onChange(currentGuest()); return; }
  const appMod = await import(SDK + 'firebase-app.js');
  const authMod = await import(SDK + 'firebase-auth.js');
  const app = appMod.initializeApp(FIREBASE_CONFIG);
  const auth = authMod.getAuth(app);
  auth.languageCode = 'zh-TW';
  fb = { auth, m: authMod };
  try { await authMod.getRedirectResult(auth); } catch (e) { console.warn('redirect result', e); }
  authMod.onAuthStateChanged(auth, (u) => {
    if (u) onChange({ uid: u.uid, email: u.email, name: u.displayName, photo: u.photoURL, guest: false });
    else onChange(currentGuest());
  });
}

export async function signInWithGoogle() {
  if (!fb) throw new Error('尚未設定 Firebase');
  const { m, auth } = fb;
  const provider = new m.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    await m.signInWithPopup(auth, provider);
  } catch (e) {
    if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/cancelled-popup-request'].includes(e.code)) {
      await m.signInWithRedirect(auth, provider);
    } else throw e;
  }
}

export function signInGuest() {
  const g = { uid: 'guest-' + Math.random().toString(36).slice(2, 10), guest: true, name: '訪客' };
  storage.setItem(GUEST_KEY, JSON.stringify(g));
  return g;
}

export function clearGuest() { storage.removeItem(GUEST_KEY); }

export async function getIdToken() {
  return fb?.auth.currentUser ? fb.auth.currentUser.getIdToken() : null;
}

export async function signOut() {
  storage.removeItem(GUEST_KEY);
  if (fb?.auth.currentUser) await fb.m.signOut(fb.auth);
}
