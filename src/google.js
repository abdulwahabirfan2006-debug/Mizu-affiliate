import { randomId, now, hashPassword } from './util.js';
import { startSession, newAffiliateCode } from './auth.js';

const STATE_COOKIE = 'g_state';

/** Sign in with Google (OAuth). Existing users log in; new people apply as affiliates. */
export function createGoogle({ config, db, fetchImpl = fetch }) {
  const { clientId, clientSecret } = config.google;
  const enabled = Boolean(clientId && clientSecret);
  const redirectUri = `${config.appUrl}/auth/google/callback`;
  const secure = config.appUrl.startsWith('https:') ? '; Secure' : '';
  const back = (res, params, hash = '') => {
    res.writeHead(302, { Location: `/?${new URLSearchParams(params)}${hash}`, 'Cache-Control': 'no-store', 'Set-Cookie': `${STATE_COOKIE}=; Path=/auth/google; HttpOnly; SameSite=Lax; Max-Age=0${secure}` });
    res.end();
  };

  function start(req, res, url) {
    if (!enabled) return back(res, { auth: 'off' });
    const accept = url.searchParams.get('accept') === '1' ? '1' : '0';
    const state = `${randomId(18)}.${accept}`;
    const params = new URLSearchParams({
      client_id: clientId, redirect_uri: redirectUri, response_type: 'code',
      scope: 'openid email profile', state, prompt: 'select_account',
    });
    res.writeHead(302, {
      Location: `https://accounts.google.com/o/oauth2/v2/auth?${params}`,
      'Cache-Control': 'no-store',
      'Set-Cookie': `${STATE_COOKIE}=${state}; Path=/auth/google; HttpOnly; SameSite=Lax; Max-Age=600${secure}`,
    });
    res.end();
  }

  async function profile(code) {
    const res = await fetchImpl('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code' }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.id_token) throw new Error(`token exchange failed (${res.status})`);
    // The token came straight from Google over TLS, so its claims can be read without checking the signature
    const claims = JSON.parse(Buffer.from(data.id_token.split('.')[1], 'base64url').toString('utf8'));
    if (claims.aud !== clientId || !['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss)) throw new Error('token not meant for this app');
    if (claims.exp * 1000 < Date.now()) throw new Error('token expired');
    if (!claims.email || claims.email_verified === false || claims.email_verified === 'false') throw new Error('email not verified');
    return { email: String(claims.email).toLowerCase(), name: String(claims.name || claims.email.split('@')[0]).slice(0, 60) };
  }

  async function callback(req, res, url) {
    if (!enabled) return back(res, { auth: 'off' });
    const cookieState = (req.headers.cookie || '').match(/(?:^|;\s*)g_state=([^;]+)/)?.[1];
    const state = url.searchParams.get('state');
    const code = url.searchParams.get('code');
    if (!code || !state || state !== cookieState) return back(res, { auth: 'failed' });
    let person;
    try { person = await profile(code); } catch (e) { console.error(`Google login: ${e.message}`); return back(res, { auth: 'failed' }); }

    const row = db.get('SELECT * FROM users WHERE email = ?', person.email);
    if (row) {
      if (row.status === 'pending') return back(res, { auth: 'pending' });
      if (row.status === 'blocked') return back(res, { auth: 'blocked' });
      startSession(db, config, res, row.id);
      res.writeHead(302, { Location: '/#overview', 'Cache-Control': 'no-store' });
      return res.end();
    }
    const accepted = state.endsWith('.1') || !db.settings().rules;
    if (!accepted) return back(res, { auth: 'rules' }, '#apply');
    db.run(
      `INSERT INTO users (role, name, email, phone, social, pass_hash, status, code, created_at)
       VALUES ('affiliate', ?, ?, '', '', ?, 'pending', ?, ?)`,
      person.name, person.email, hashPassword(randomId(24)), newAffiliateCode(db, person.name), now(),
    );
    return back(res, { auth: 'applied' });
  }

  return { enabled, start, callback };
}
