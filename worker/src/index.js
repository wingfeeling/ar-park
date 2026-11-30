// Cloudflare Worker：驗證 Firebase 登入 Token，並把資料存到 D1 資料庫
// 路由：
//   GET  /api/profile           取得個人資料
//   PUT  /api/profile           更新個人資料
//   POST /api/runs              新增一筆闖關紀錄
//   GET  /api/runs?days=180     取得最近的闖關紀錄

const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let jwksCache = { keys: null, exp: 0 };

function b64urlToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}
const b64urlJSON = (s) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));

async function getKeys() {
  if (jwksCache.keys && Date.now() < jwksCache.exp) return jwksCache.keys;
  const res = await fetch(JWKS_URL);
  const { keys } = await res.json();
  const maxAge = +(/max-age=(\d+)/.exec(res.headers.get('cache-control') || '')?.[1] || 3600);
  jwksCache = { keys, exp: Date.now() + maxAge * 1000 };
  return keys;
}

async function verifyFirebaseToken(token, projectId) {
  const [h, p, sig] = token.split('.');
  if (!h || !p || !sig) throw new Error('bad token');
  const header = b64urlJSON(h), payload = b64urlJSON(p);
  if (header.alg !== 'RS256') throw new Error('bad alg');
  const jwk = (await getKeys()).find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('unknown kid');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(sig), new TextEncoder().encode(`${h}.${p}`));
  if (!ok) throw new Error('bad signature');
  const now = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId || payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('bad audience');
  if (payload.exp < now || payload.iat > now + 300 || !payload.sub) throw new Error('expired');
  return payload;
}

function cors(env, req) {
  const origin = req.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const ok = allowed.includes(origin) || allowed.includes('*');
  return {
    'Access-Control-Allow-Origin': ok ? origin : allowed[0] || '',
    'Access-Control-Allow-Methods': 'GET,PUT,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

const num = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null; };

export default {
  async fetch(req, env) {
    const headers = cors(env, req);
    if (req.method === 'OPTIONS') return new Response(null, { headers });
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
    const url = new URL(req.url);

    let user;
    try {
      const auth = req.headers.get('Authorization') || '';
      user = await verifyFirebaseToken(auth.replace(/^Bearer\s+/i, ''), env.FIREBASE_PROJECT_ID);
    } catch (e) {
      return json({ error: 'unauthorized' }, 401);
    }
    const uid = user.sub;

    try {
      if (url.pathname === '/api/profile' && req.method === 'GET') {
        const row = await env.DB.prepare('SELECT nickname, gender, height_cm, weight_kg FROM users WHERE uid = ?').bind(uid).first();
        return json({ profile: row ? { nickname: row.nickname, gender: row.gender, heightCm: row.height_cm, weightKg: row.weight_kg } : null });
      }
      if (url.pathname === '/api/profile' && req.method === 'PUT') {
        const b = await req.json();
        const nickname = String(b.nickname || '').trim().slice(0, 20);
        const gender = ['male', 'female', 'other'].includes(b.gender) ? b.gender : 'other';
        const h = num(b.heightCm, 50, 260), w = num(b.weightKg, 10, 400);
        if (!nickname) return json({ error: 'nickname required' }, 400);
        const now = Date.now();
        await env.DB.prepare(`INSERT INTO users (uid, email, nickname, gender, height_cm, weight_kg, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(uid) DO UPDATE SET email=excluded.email, nickname=excluded.nickname, gender=excluded.gender,
          height_cm=excluded.height_cm, weight_kg=excluded.weight_kg, updated_at=excluded.updated_at`)
          .bind(uid, user.email || null, nickname, gender, h, w, now, now).run();
        return json({ ok: true });
      }
      if (url.pathname === '/api/runs' && req.method === 'POST') {
        const b = await req.json();
        await env.DB.prepare(`INSERT INTO runs (uid, course_id, success, duration_s, distance_m, crouches, jumps, climb_m, calories, hearts_left, mode, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .bind(uid, String(b.courseId || '').slice(0, 40), b.success ? 1 : 0, num(b.durationS, 0, 86400), num(b.distanceM, 0, 100000),
            num(b.crouches, 0, 100000), num(b.jumps, 0, 100000), num(b.climbM, 0, 10000), num(b.calories, 0, 100000),
            num(b.heartsLeft, 0, 99), String(b.mode || 'ar').slice(0, 10), Date.now()).run();
        return json({ ok: true });
      }
      if (url.pathname === '/api/runs' && req.method === 'GET') {
        const days = num(url.searchParams.get('days') || 180, 1, 3650);
        const since = Date.now() - days * 864e5;
        const { results } = await env.DB.prepare(`SELECT course_id, success, duration_s, distance_m, crouches, jumps, climb_m, calories, hearts_left, mode, created_at
          FROM runs WHERE uid = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 1000`).bind(uid, since).all();
        return json({ runs: results.map((r) => ({
          courseId: r.course_id, success: !!r.success, durationS: r.duration_s, distanceM: r.distance_m, crouches: r.crouches,
          jumps: r.jumps, climbM: r.climb_m, calories: r.calories, heartsLeft: r.hearts_left, mode: r.mode, createdAt: r.created_at,
        })) });
      }
      return json({ error: 'not found' }, 404);
    } catch (e) {
      return json({ error: 'server error' }, 500);
    }
  },
};
