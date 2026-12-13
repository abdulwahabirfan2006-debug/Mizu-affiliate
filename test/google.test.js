import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';

const idToken = (claims) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;

async function setup(person) {
  const config = loadConfig({
    APP_URL: 'http://localhost:3998', ADMIN_EMAIL: 'admin@t.test', ADMIN_PASSWORD: 'admin-pass-123',
    GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 'gsecret', SHOPIFY_STORE: '', SHOPIFY_CLIENT_ID: '', SHOPIFY_CLIENT_SECRET: '', SHOPIFY_ACCESS_TOKEN: '',
  });
  const db = openDb(':memory:');
  const fakeFetch = async (url) => {
    assert.equal(url, 'https://oauth2.googleapis.com/token');
    return Response.json({ id_token: idToken({ aud: 'gid', iss: 'https://accounts.google.com', exp: Date.now() / 1000 + 300, email_verified: true, ...person }) });
  };
  const server = createApp({ config, db, fetchImpl: fakeFetch });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const go = (path, cookie = '') => fetch(base + path, { redirect: 'manual', headers: { Cookie: cookie } });
  /** Start, then come back from Google with the state the server set */
  const signIn = async (accept) => {
    const start = await go(`/auth/google${accept ? '?accept=1' : ''}`);
    assert.equal(start.status, 302);
    const to = new URL(start.headers.get('location'));
    assert.equal(to.host, 'accounts.google.com');
    const state = to.searchParams.get('state');
    return go(`/auth/google/callback?code=c&state=${encodeURIComponent(state)}`, `g_state=${state}`);
  };
  return { db, go, signIn, close: () => server.close() };
}

test('google: new person must accept rules, then applies as pending affiliate', async (t) => {
  const s = await setup({ email: 'Sara@Gmail.com', name: 'Sara Khan' });
  t.after(s.close);
  assert.match((await s.signIn(false)).headers.get('location'), /auth=rules.*#apply/);
  assert.equal(s.db.get('SELECT COUNT(*) AS n FROM users WHERE email = ?', 'sara@gmail.com').n, 0);
  assert.match((await s.signIn(true)).headers.get('location'), /auth=applied/);
  const row = s.db.get('SELECT * FROM users WHERE email = ?', 'sara@gmail.com');
  assert.equal(row.status, 'pending');
  assert.equal(row.name, 'Sara Khan');
  assert.match((await s.signIn(false)).headers.get('location'), /auth=pending/);
  s.db.run("UPDATE users SET status = 'active' WHERE id = ?", row.id);
  const ok = await s.signIn(false);
  assert.equal(ok.headers.get('location'), '/#overview');
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  const me = await (await s.go('/api/me', cookie)).json();
  assert.equal(me.user.email, 'sara@gmail.com');
  assert.equal(me.google, true);
});

test('google: wrong state or audience is refused', async (t) => {
  const s = await setup({ email: 'a@b.com', aud: 'someone-else' });
  t.after(s.close);
  assert.match((await s.go('/auth/google/callback?code=c&state=abc', 'g_state=xyz')).headers.get('location'), /auth=failed/);
  assert.match((await s.signIn(true)).headers.get('location'), /auth=failed/);
});

test('round logo is served and is the default', async (t) => {
  const s = await setup({ email: 'a@b.com' });
  t.after(s.close);
  const res = await s.go('/logo.png');
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.equal((await (await s.go('/api/me')).json()).settings.logo_url, '/logo.png');
});
