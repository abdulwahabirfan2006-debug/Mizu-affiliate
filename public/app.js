const $ = (s, el = document) => el.querySelector(s);
const app = $('#app');
const modal = $('#modal');
const state = { search: '', user: null, settings: {}, appUrl: '', google: false, days: 30, metric: 'sales', table: false, data: null, authMode: 'login' };

// ---------- Safe HTML ----------
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const render = (v) => (Array.isArray(v) ? v.map(render).join('') : v instanceof Safe ? v.s : v === false || v == null ? '' : esc(v));
const html = (parts, ...vals) => new Safe(parts.reduce((out, p, i) => out + p + (i < vals.length ? render(vals[i]) : ''), ''));

// ---------- Helpers ----------
// ---------- Page data cache: open pages instantly, then refresh quietly ----------
const cache = new Map(); // path -> { data, at }
let useCache = false;
const refreshing = new Set();
function refresh(path) {
  const hit = cache.get(path);
  if (refreshing.has(path) || (hit && Date.now() - hit.at < 4000)) return;
  refreshing.add(path);
  request(path).then((data) => {
    const changed = JSON.stringify(cache.get(path)?.data) !== JSON.stringify(data);
    cache.set(path, { data, at: Date.now() });
    const typing = document.activeElement?.closest?.('main form, main .search');
    if (changed && state.user && !modal.open && !typing) show();
  }).catch(() => {}).finally(() => refreshing.delete(path));
}
async function api(path, method = 'GET', body) {
  if (method !== 'GET') cache.clear();
  else if (path !== '/me') {
    const hit = cache.get(path);
    if (useCache && hit) { refresh(path); return hit.data; }
    const data = await request(path);
    cache.set(path, { data, at: Date.now() });
    return data;
  }
  return request(path, method, body);
}
/** Load the pages in the menu ahead of time, so moving between them is instant */
function prefetch() {
  const paths = ['/overview?days=30', '/products', '/discounts', '/orders', '/payouts', ...(isAdmin() ? ['/affiliates', '/settings'] : [])];
  for (const p of paths) if (!cache.has(p)) request(p).then((data) => cache.set(p, { data, at: Date.now() })).catch(() => {});
}
async function request(path, method = 'GET', body) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && state.user) { state.user = null; show(); }
    throw new Error(data.error || 'Something went wrong');
  }
  return data;
}
const money = (minor, cur = state.settings.currency) =>
  `${cur === 'PKR' ? 'Rs' : cur}\u00a0${(minor / 100).toLocaleString('en-PK', { maximumFractionDigits: minor % 100 ? 2 : 0, minimumFractionDigits: minor % 100 ? 2 : 0 })}`;
const count = (n) => Number(n || 0).toLocaleString('en-PK');
const date = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const isAdmin = () => state.user.role === 'admin';
const brand = () => html`<div class="brand">${state.settings.logo_url ? html`<img class="logo" src="${state.settings.logo_url}" alt="">` : html`<span class="mark"></span>`}${state.settings.store_name}</div>`;
const rulesList = () => html`<ul class="rules">${state.settings.rules.split('\n').filter((r) => r.trim()).map((r) => html`<li>${r}</li>`)}</ul>`;
// Ask Shopify for a smaller image so it loads fast on mobile
const thumbUrl = (url) => (url.includes('cdn.shopify.com') ? `${url}${url.includes('?') ? '&' : '?'}width=600` : url);
const link = (productId) => `${state.appUrl}/r/${state.user.code}${productId ? `?p=${productId}` : ''}`;

let toastTimer;
function toast(message, error) {
  const t = $('#toast');
  (modal.open ? modal : document.body).append(t);
  t.textContent = message;
  t.className = error ? 'error' : '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.textContent = ''; }, 4500);
}
async function copy(value) {
  try { await navigator.clipboard.writeText(value); toast('Copied'); } catch {
    openModal('Copy', html`<form method="dialog"><input readonly value="${value}" aria-label="Link"><button>Close</button></form>`);
    $('input', modal).select();
  }
}

const STATUS = {
  pending: ['wait', '◷', 'Payment pending'], holding: ['info', '◐', 'Return period'], approved: ['ok', '✓', 'Approved'],
  review: ['wait', '!', 'In review'], rejected: ['bad', '✕', 'No commission'], cancelled: ['bad', '✕', 'Cancelled'], refunded: ['off', '↺', 'Refunded'],
  active: ['ok', '✓', 'Active'], blocked: ['bad', '✕', 'Blocked'], synced: ['ok', '✓', 'Live on Shopify'],
  manual: ['wait', '!', 'Create it in Shopify'], disabled: ['off', '–', 'Off'], requested: ['wait', '◷', 'Pending'], paid: ['ok', '✓', 'Paid'],
};
const chip = (s) => { const [cls, icon, label] = s === 'pending-user' ? ['wait', '◷', 'Awaiting approval'] : STATUS[s]; return html`<span class="chip ${cls}"><span aria-hidden="true">${icon}</span>${label}</span>`; };

const head = (title, sub, actions = '') => html`<div class="head"><div><h1>${title}</h1><p>${sub}</p></div><div class="row">${actions}</div></div>`;
const empty = (title, textLine, action = '') => html`<div class="empty"><h3>${title}</h3><p>${textLine}</p>${action}</div>`;
/** columns: [label, cell(row), isNumber] */
const table = (columns, rows) => html`<div class="table"><table class="stack">
  <thead><tr>${columns.map(([l, , n]) => html`<th class="${n ? 'num' : ''}">${l}</th>`)}</tr></thead>
  <tbody>${rows.map((r) => html`<tr>${columns.map(([l, f, n]) => html`<td data-label="${l}" class="${n ? 'num' : ''}"><div>${f(r)}</div></td>`)}</tr>`)}</tbody></table></div>`;
const stat = (label, value) => html`<div class="stat"><span>${label}</span><b>${value}</b></div>`;

function openModal(title, body) {
  modal.innerHTML = html`<h2>${title}</h2>${body}`.s;
  if (!modal.open) modal.showModal();
}
const field = (label, name, attrs = '', hint = '') => html`<label>${label}<input name="${name}" ${new Safe(attrs)}>${hint && html`<small>${hint}</small>`}</label>`;
const val = (v) => `value="${esc(v)}"`;
// ---------- Install as an app (PWA on phone/computer, APK on Android) ----------
const APK_URL = 'https://github.com/abdulwahabirfan2006-debug/Mizu-affiliate/releases/latest/download/mizu-affiliate.apk';
let installPrompt = null;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true || document.referrer.startsWith('android-app://');
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = /android/i.test(navigator.userAgent);
const installButton = () => (standalone() ? '' : html`<button type="button" class="mini install" data-act="install">Install app</button>`);
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });
addEventListener('appinstalled', () => { installPrompt = null; document.querySelectorAll('.install').forEach((b) => b.remove()); toast('App installed. Open it from your home screen.'); });
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
const buttons = (label) => html`<div class="row"><button>${label}</button><button type="button" class="ghost" data-act="close">Back</button></div>`;

// ---------- Chart ----------
const METRICS = { sales: 'Sales', commission: 'Commission', clicks: 'Clicks', carts: 'Add to carts', orders: 'Orders' };
const isMoney = (m) => m === 'sales' || m === 'commission';
const shortDay = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

function chart(series) {
  const m = state.metric;
  const fmt = (v) => (isMoney(m) ? money(v) : count(v));
  if (state.table) {
    return table([['Date', (r) => shortDay(r.date)], [METRICS[m], (r) => fmt(r[m]), true]], [...series].reverse());
  }
  const values = series.map((r) => (isMoney(m) ? r[m] / 100 : r[m]));
  const peak = Math.max(...values, 0);
  const unit = 10 ** Math.floor(Math.log10(peak || 1));
  let top = [1, 2, 4, 6, 8, 10].map((k) => k * unit).find((v) => v >= peak) || 10 * unit;
  if (!isMoney(m)) top = Math.max(4, Math.ceil(top / 4) * 4);
  const W = Math.max(300, Math.min(1180, $('main').clientWidth - 80));
  const H = 250, L = 52, B = 24, T = 8;
  const step = (W - L) / series.length;
  const bw = Math.max(2, Math.min(24, step - 2));
  const y = (v) => T + (H - T - B) * (1 - v / top);
  const compact = (v) => Intl.NumberFormat('en', { notation: 'compact' }).format(v);
  const every = Math.ceil(series.length / Math.max(2, Math.floor((W - L) / 80)));
  return html`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily ${METRICS[m]}, last ${series.length} days">
    ${[0, 0.25, 0.5, 0.75, 1].map((f) => html`<line class="grid" x1="${L}" x2="${W}" y1="${y(top * f)}" y2="${y(top * f)}"/><text x="${L - 9}" y="${y(top * f) + 4}" text-anchor="end">${compact(top * f)}</text>`)}
    ${series.map((r, i) => {
      const x = L + i * step + (step - bw) / 2;
      const h = values[i] ? Math.max(2, H - B - y(values[i])) : 0;
      const rad = Math.min(4, bw / 2, h);
      const base = H - B;
      return html`${h > 0 && html`<path class="bar" d="M${x} ${base}v${-(h - rad)}q0 ${-rad} ${rad} ${-rad}h${bw - 2 * rad}q${rad} 0 ${rad} ${rad}v${h - rad}z"/>`}
        <rect class="hit" x="${L + i * step}" y="${T}" width="${step}" height="${H - T - B}" tabindex="0" data-tip="${shortDay(r.date)}: ${fmt(r[m])}" aria-label="${shortDay(r.date)}: ${fmt(r[m])}"/>
        ${(series.length - 1 - i) % every === 0 && html`<text x="${Math.min(x + bw / 2, W - 20)}" y="${H - 5}" text-anchor="middle">${shortDay(r.date)}</text>`}`;
    })}
  </svg>`;
}
const chartPanel = (series) => html`<section class="panel"><header>
    <div class="seg" role="group" aria-label="Chart data">${Object.entries(METRICS).map(([k, l]) => html`<button data-act="metric" data-v="${k}" aria-pressed="${state.metric === k}">${l}</button>`)}</div>
    <button class="link" data-act="table">${state.table ? 'Show chart' : 'Show table'}</button>
  </header><div class="chart">${chart(series)}</div></section>`;

const period = () => html`<div class="seg" role="group" aria-label="Period">${[7, 30, 90].map((d) => html`<button data-act="days" data-v="${d}" aria-pressed="${state.days === d}">${d} days</button>`)}</div>`;

function wallet(b, action) {
  return html`<section class="wallet"><div class="top"><div><p>Ready to withdraw</p><div class="big">${money(b.available)}</div></div>${action}</div>
    <ol class="flow">
      <li><span>Payment pending</span><b>${money(b.pending)}</b></li>
      <li><span>Return period (${state.settings.hold_days} days)</span><b>${money(b.holding)}</b></li>
      <li class="now"><span>Available</span><b>${money(b.available)}</b></li>
      <li><span>Paid to you</span><b>${money(b.paid)}</b></li>
    </ol>${b.requested > 0 && html`<p>Payout request of ${money(b.requested)} is pending.</p>`}</section>`;
}

/** Statuses that earn no commission, and how to tell the creator why */
const LOST = { cancelled: 'was cancelled', rejected: 'earned no commission (not delivered or removed by admin)', refunded: 'was refunded' };

function lostNotice(orders) {
  const recent = orders.filter((o) => LOST[o.status] && Date.now() - Date.parse(o.created_at) < 30 * 86400000);
  if (!recent.length) return '';
  return html`<div class="notice" role="status"><b>These orders will not earn commission</b>
    <ul>${recent.slice(0, 5).map((o) => html`<li>Order ${o.name} (${date(o.created_at)}) ${LOST[o.status]}.</li>`)}</ul>
    <a href="#orders">See ${recent.length > 5 ? `all ${recent.length} orders` : 'my sales'}</a></div>`;
}

const orderColumns = () => [
  ['Order', (o) => html`<b>${o.name}</b><div class="muted small">${date(o.created_at)}</div>`],
  ...(isAdmin() ? [['Affiliate', (o) => o.affiliate]] : []),
  ['Source', (o) => html`<span>${o.method === 'link' ? 'Link ' : ''}${o.code && html`<code>${o.code}</code>`}</span>`],
  ['Sale', (o) => money(o.sales, o.currency), true],
  ['Commission', (o) => (LOST[o.status] ? html`${money(0, o.currency)}<div class="muted small">not earned</div>` : money(o.commission, o.currency)), true],
  ['Status', (o) => chip(o.status)],
];

// ---------- Pages ----------
const pages = {
  async overview() {
    const ordersReq = isAdmin() ? null : api('/orders');
    const d = await api(`/overview?days=${state.days}`);
    state.data = d;
    const t = d.totals;
    const stats = html`<div class="stats">${[
      stat('Clicks', count(t.clicks)), stat('Unique visitors', count(t.visitors)), stat('Add to carts', count(t.carts)), stat('Orders', count(t.orders)),
      stat('Add-to-cart rate', `${(t.visitors ? (t.carts / t.visitors) * 100 : 0).toFixed(1)}%`), stat('Link conversion', `${t.conversion.toFixed(1)}%`), stat('Sales', money(t.sales)), stat(isAdmin() ? 'Commission' : 'Your commission', money(t.commission)),
    ]}</div>`;
    if (!isAdmin()) {
      const { orders } = await ordersReq;
      return html`${head(`Hi, ${state.user.name.split(' ')[0]}`, 'Your earnings and performance', period())}
        ${lostNotice(orders)}
        ${wallet(d.balance, html`<div class="row"><button class="invert" data-act="copy" data-v="${link()}">Copy my store link</button></div>`)}
        ${stats}${chartPanel(d.series)}`;
    }
    const todo = [['affiliates', d.todo.affiliates, 'affiliates awaiting approval'], ['payouts', d.todo.payouts, 'payout requests pending'], ['orders', d.todo.reviews, 'orders to review']].filter((x) => x[1]);
    return html`${head('Overview', 'How your affiliate program is doing', period())}
      ${todo.length > 0 && html`<div class="notice row">${todo.map(([p, n, l]) => html`<a href="#${p}">${n} ${l}</a>`)}</div>`}
      ${stats}${chartPanel(d.series)}
      <section class="panel"><header><h2>Top affiliates</h2></header>${d.top.length ? table([
        ['Affiliate', (a) => html`<b>${a.name}</b>`], ['Clicks', (a) => count(a.clicks), true], ['Add to carts', (a) => count(a.carts), true], ['Orders', (a) => count(a.orders), true],
        ['Sales', (a) => money(a.sales), true], ['Commission', (a) => money(a.commission), true],
      ], d.top) : empty('No affiliates yet', 'Affiliates can sign up themselves, or you can create their account.', html`<a href="#affiliates">Add affiliate</a>`)}</section>`;
  },

  async products() {
    const d = await api('/products');
    state.data = d;
    const add = html`<button class="ghost" data-act="import">Import from Shopify</button><button data-act="product">Add product</button>`;
    return html`${head(isAdmin() ? 'Products' : 'My links', isAdmin() ? 'Products your affiliates can promote' : 'Copy a link, share it, earn commission on every sale', isAdmin() ? add : '')}
      ${d.products.length > 0 && html`<form class="search" role="search"><label class="searchbox"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg><input type="search" name="q" value="${state.search}" placeholder="Search products, e.g. iPhone 15 cover" aria-label="Search products" autocomplete="off" enterkeyhint="search"></label></form>`}
      ${d.products.length ? html`<div class="products">${d.products.map((p) => {
        const rate = p.commission_rate ?? d.myRate;
        return html`<article class="product" data-search="${p.title.toLowerCase()}"><div class="thumb">${p.title.slice(0, 1).toUpperCase()}${p.image_url && html`<img src="${thumbUrl(p.image_url)}" alt="" loading="lazy">`}</div>
          <div class="body"><div><h3>${p.title}</h3><div class="muted small">${count(p.clicks)} clicks · ${count(p.carts)} add to carts${!p.active && ' (hidden)'}</div></div>
            <div class="price"><b>${money(p.price)}</b>${rate != null ? html`<span class="chip ok">${rate}% commission</span>` : html`<span class="chip off">Default rate</span>`}</div>
            ${isAdmin() ? html`<div class="row"><button class="ghost mini" data-act="product" data-id="${p.id}">Edit</button><button class="danger mini" data-act="delete-product" data-id="${p.id}">Delete</button></div>`
              : html`<div><div class="muted small">About ${money(Math.round((p.price * rate) / 100))} per sale</div><button data-act="copy" data-v="${link(p.id)}" style="width:100%;margin-top:8px">Copy affiliate link</button></div>`}
          </div></article>`;
      })}</div><p class="no-match muted" hidden>No products match your search.</p>` : html`<section class="panel">${isAdmin() ? empty('No products yet', 'Import them from Shopify or add them by hand.') : empty('No products yet', 'Products will appear here as soon as the store adds them.')}</section>`}`;
  },

  async affiliates() {
    const d = await api('/affiliates');
    state.data = d;
    return html`${head('Affiliates', 'Influencers and their performance', html`<button data-act="affiliate-new">Add affiliate</button>`)}
      <section class="panel">${d.affiliates.length ? table([
        ['Affiliate', (a) => html`<b>${a.name}</b><div class="muted small">${a.email}${a.social && html`<br>${a.social}`}</div>`],
        ['Status', (a) => chip(a.status === 'pending' ? 'pending-user' : a.status)],
        ['Clicks', (a) => count(a.clicks), true], ['Orders', (a) => count(a.orders), true], ['Sales', (a) => money(a.sales), true],
        ['Available', (a) => money(a.balance.available), true],
        ['Rate', (a) => `${a.commission_rate ?? state.settings.default_commission}%`, true],
        ['', (a) => html`<div class="row">${a.status === 'pending' && html`<button class="mini" data-act="status" data-id="${a.id}" data-v="active">Approve</button>`}<button class="ghost mini" data-act="affiliate-edit" data-id="${a.id}">Manage</button></div>`],
      ], d.affiliates) : empty('No affiliates yet', `Send influencers this link so they can sign up: ${state.appUrl}`)}</section>`;
  },

  async discounts() {
    const d = await api('/discounts');
    state.data = d;
    return html`${head('Discount codes', isAdmin() ? 'Each affiliate gets their own code, and sales are tracked by code too' : 'Give this code to your followers', isAdmin() ? html`<button data-act="discount-new">Create code</button>` : '')}
      <section class="panel">${d.discounts.length ? table([
        ['Code', (c) => html`<code>${c.code}</code>`],
        ...(isAdmin() ? [['Affiliate', (c) => c.affiliate]] : []),
        ['Discount', (c) => `${c.percent}%`, true], ['Orders', (c) => count(c.orders), true],
        ['Status', (c) => chip(!isAdmin() && c.status !== 'disabled' ? 'active' : c.status)],
        ['', (c) => c.status !== 'disabled' && html`<div class="row"><button class="ghost mini" data-act="copy" data-v="${c.code}">Copy</button>${isAdmin() && html`<button class="danger mini" data-act="discount-off" data-id="${c.id}">Turn off</button>`}</div>`],
      ], d.discounts) : empty('No codes yet', isAdmin() ? 'Create the first code for an affiliate.' : 'The store owner will create a code for you.')}</section>`;
  },

  async orders() {
    const d = await api('/orders');
    const cols = orderColumns();
    if (isAdmin()) cols.push(['', (o) => {
      if (o.status === 'review') return html`<div class="row"><button class="mini" data-act="review" data-id="${o.id}" data-v="approve">Approve</button><button class="danger mini" data-act="review" data-id="${o.id}" data-v="reject">Reject</button></div>`;
      if (o.status === 'rejected') return html`<button class="ghost mini" data-act="review" data-id="${o.id}" data-v="approve">Restore commission</button>`;
      return ['pending', 'holding', 'approved'].includes(o.status) && html`<button class="danger mini" data-act="not-delivered" data-id="${o.id}">Not delivered</button>`;
    }]);
    return html`${head(isAdmin() ? 'Sales' : 'My sales', 'Shopify orders that came through an affiliate link or code')}
      ${isAdmin() && d.orders.some((o) => o.status === 'review') && html`<div class="notice">"In review" means the buyer's email or phone matches the affiliate's. Check it and decide.</div>`}
      <section class="panel">${d.orders.length ? table(cols, d.orders) : empty('No sales yet', 'The first affiliate order will show here as soon as it comes in.')}</section>`;
  },

  async payouts() {
    const d = await api('/payouts');
    state.data = d;
    const cols = [
      ['Date', (p) => date(p.created_at)],
      ...(isAdmin() ? [['Affiliate', (p) => html`<b>${p.affiliate}</b>`]] : []),
      ['Amount', (p) => money(p.amount), true],
      ['Send to', (p) => html`${p.method}<div class="muted small">${p.account}</div>`],
      ['Status', (p) => html`${chip(p.status)}${p.reference && html`<div class="muted small">${p.reference}</div>`}`],
    ];
    if (isAdmin()) cols.push(['', (p) => p.status === 'requested' && html`<div class="row"><button class="mini" data-act="payout" data-id="${p.id}" data-v="paid">Mark as paid</button><button class="danger mini" data-act="payout" data-id="${p.id}" data-v="rejected">Reject</button></div>`]);
    const b = d.balance;
    const ready = b && b.available > 0 && b.available >= state.settings.min_payout * 100 && !b.requested;
    return html`${head('Payouts', isAdmin() ? 'Send the money first (JazzCash, Easypaisa, bank), then mark it as paid' : `Minimum payout: ${money(state.settings.min_payout * 100)}`)}
      ${b && wallet(b, html`<button class="invert" data-act="request-payout" ${new Safe(ready ? '' : 'disabled')}>Request payout</button>`)}
      <section class="panel">${d.payouts.length ? table(cols, d.payouts) : empty('No payouts yet', isAdmin() ? 'Affiliate requests will appear here.' : 'Send a request once your balance reaches the minimum.')}</section>`;
  },

  async rules() {
    return html`${head('Rules', 'For every creator in the program')}<section class="panel">${state.settings.rules ? rulesList() : empty('No rules yet', 'The store owner will write the rules here.')}</section>`;
  },

  async settings() {
    const passwordPanel = html`<section class="panel"><header><h2>Change password</h2></header><form data-form="password">
      ${field('Current password', 'current', 'type="password" required autocomplete="current-password"')}
      ${field('New password', 'password', 'type="password" required minlength="10" autocomplete="new-password"')}<div><button>Change password</button></div></form></section>`;
    if (!isAdmin()) {
      const u = state.user;
      return html`${head('Settings', 'Payment details and account')}<div class="two">
        <section class="panel"><header><h2>Payment details</h2></header><form data-form="profile">
          <label>Method<select name="payout_method">${['', 'JazzCash', 'Easypaisa', 'Bank transfer', 'Other'].map((m) => html`<option value="${m}" ${new Safe(m === u.payout_method ? 'selected' : '')}>${m || 'Choose'}</option>`)}</select></label>
          ${field('Account detail', 'payout_account', `maxlength="200" ${val(u.payout_account)}`, 'Account name and number / IBAN')}
          ${field('Phone', 'phone', val(u.phone))}${field('Social media link', 'social', val(u.social))}<div><button>Save</button></div></form></section>${passwordPanel}</div>`;
    }
    const { settings: s, shopify: sh } = await api('/settings');
    const num = (label, key, hint) => field(label, key, `type="number" step="any" min="0" required ${val(s[key])}`, hint);
    return html`${head('Settings', 'Program rules and Shopify connection')}<div class="two">
      <section class="panel"><header><h2>Program</h2></header><form data-form="settings">
        ${field('Program name', 'store_name', `required maxlength="60" ${val(s.store_name)}`)}
        ${field('Logo link', 'logo_url', `type="url" ${val(s.logo_url === '/logo.png' ? '' : s.logo_url)}`, 'Leave empty to use the round Mizu logo')}
        <label>Rules<textarea name="rules" rows="7" maxlength="3000">${s.rules}</textarea><small>One rule per line. If you change the commission %, change it here too.</small></label>
        ${field('Store link', 'storefront_url', `type="url" placeholder="https://yourstore.com" ${val(s.storefront_url)}`, 'Affiliate links send customers here. Products are also imported from here')}
        <div class="fields">${num('Default commission %', 'default_commission')}${field('Currency', 'currency', `required maxlength="3" ${val(s.currency)}`)}
          ${num('Days a link is remembered', 'cookie_days')}${num('Return period (days)', 'hold_days', 'Commission is held for this many days after payment')}
          ${num('Minimum payout', 'min_payout')}${num('Timezone (minutes from UTC)', 'tz_offset', 'Pakistan = 300')}</div>
        <label>Auto-apply the affiliate's discount on link visits<select name="auto_apply_discount"><option value="1" ${new Safe(s.auto_apply_discount ? 'selected' : '')}>Yes</option><option value="0" ${new Safe(s.auto_apply_discount ? '' : 'selected')}>No</option></select></label>
        <div><button>Save</button></div></form></section>
      <div style="display:grid;gap:22px;min-width:0">
      <section class="panel"><header><h2>Shopify connection</h2>${sh.connected ? html`<span class="chip ok">✓ API keys added</span>` : html`<span class="chip wait">! Not connected</span>`}</header>
        <div style="display:grid;gap:14px">
          <p class="muted">${sh.store || 'Products are imported from the store link for now. To track sales, add your Shopify keys in Railway Variables.'}</p>
          <div><h3>1. Order webhooks</h3><p class="small muted">${sh.webhookSecret ? 'Signing secret is set.' : 'Signing secret is not set yet (Railway Variables).'}</p></div>
          <div class="copybox"><code>${sh.webhookUrl}</code><button class="ghost mini" data-act="copy" data-v="${sh.webhookUrl}">Copy</button></div>
          <div><button data-act="webhooks" ${new Safe(sh.connected && sh.https ? '' : 'disabled')}>Set up webhooks automatically</button>${!sh.https && html`<p class="small muted" style="margin-top:8px">This needs the app's https address.</p>`}</div>
          <div><h3>2. Tracking code in your theme</h3><p class="small muted">Go to Online Store, Themes, Edit code, and paste it in theme.liquid just before &lt;/body&gt;.</p></div>
          <div class="copybox"><code>${sh.snippet}</code><button class="ghost mini" data-act="copy" data-v="${sh.snippet}">Copy</button></div>
        </div></section>${passwordPanel}</div></div>`;
  },
};

const NAV_ICONS = {
  overview: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/></svg>',
  products: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
  affiliates: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.5"/><path d="M16.5 14.2A5 5 0 0 1 21.5 19"/></svg>',
  discounts: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12l-8 8-9-9V3h8z"/><circle cx="7.5" cy="7.5" r="1.2"/></svg>',
  orders: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 20V10"/><path d="M12 20V4"/><path d="M19 20v-7"/></svg>',
  payouts: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="6" width="18" height="13" rx="3"/><path d="M3 10h18"/></svg>',
  rules: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3h8l4 4v14H7z"/><path d="M10 12h6M10 16h6"/></svg>',
  settings: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
};
const NAV = {
  admin: { overview: 'Overview', products: 'Products', affiliates: 'Affiliates', discounts: 'Discount codes', orders: 'Sales', payouts: 'Payouts', settings: 'Settings' },
  affiliate: { overview: 'Overview', products: 'My links', discounts: 'Discount codes', orders: 'My sales', payouts: 'Payouts', rules: 'Rules', settings: 'Settings' },
};

// ---------- Auth screen ----------
const PUBLIC_TITLE = document.title; // Google shows this name (index.html)
function authScreen() {
  const signup = state.authMode === 'signup';
  document.title = PUBLIC_TITLE;
  app.innerHTML = html`<div class="auth"><section class="pitch">${brand()}
      <div><h1>Share. Sell. Earn.</h1><p>Share your link or discount code. Earn ${state.settings.default_commission}% commission on every sale, with every rupee tracked on your dashboard.</p><p>This is the affiliate program of <a href="https://www.mizupk.com" target="_blank" rel="noopener">Mizu (mizupk.com)</a>, for creators in Pakistan.</p></div>
      <ol class="flow"><li><span>Step one</span><b>Join</b></li><li><span>Then</span><b>Share link</b></li><li><span>On each order</span><b>Commission</b></li><li class="now"><span>Finally</span><b>Payout</b></li></ol></section>
    <section class="formside"><div><h2>${signup ? 'Become an affiliate' : 'Login'}</h2>
      ${state.google && html`<button type="button" class="google" data-act="google"><svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.2l7.8 6.1C12.3 13.6 17.6 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z"/><path fill="#FBBC05" d="M10.4 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.3.8-4.7l-7.8-6.1C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.8l7.8-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.4 0-11.7-4.1-13.6-9.8l-7.8 6.1C6.6 42.6 14.6 48 24 48z"/></svg>${signup ? 'Apply with Google' : 'Continue with Google'}</button>${signup && state.settings.rules ? html`<p class="small muted">Read and tick the rules below first.</p>` : ''}<div class="or">or with email</div>`}
      <form data-form="${signup ? 'signup' : 'login'}">
        ${signup && field('Full name', 'name', 'required maxlength="60" autocomplete="name"')}
        ${field('Email', 'email', 'type="email" required autocomplete="email"')}
        ${signup && html`${field('Phone', 'phone', 'type="tel" required autocomplete="tel"')}${field('Instagram / TikTok / YouTube link', 'social', 'maxlength="200"')}`}
        ${field('Password', 'password', `type="password" required ${signup ? 'minlength="10" autocomplete="new-password"' : 'autocomplete="current-password"'}`, signup ? 'At least 10 characters' : '')}
        ${signup && state.settings.rules && html`<div><h3>Rules</h3>${rulesList()}</div>
          <label class="agree"><input type="checkbox" name="accept_rules" value="1" required>I have read and accept the rules</label>`}
        <button>${signup ? 'Send application' : 'Log in'}</button></form>
      <p class="muted">${signup ? 'Already have an account?' : 'Want to become an affiliate?'} <button class="link" data-act="auth">${signup ? 'Log in' : 'Apply now'}</button></p>${installButton()}</div></section></div>`.s;
}

let renderId = 0;
async function show() {
  if (!state.user) {
    if (location.hash === '#apply') state.authMode = 'signup'; // the website's "Become a creator" link
    return authScreen();
  }
  const nav = NAV[state.user.role];
  const page = location.hash.slice(1) in nav ? location.hash.slice(1) : 'overview';
  const mine = ++renderId;
  if (!$('.shell')) app.innerHTML = '<div class="shell"><aside class="side"></aside><main></main></div>';
  $('.side').innerHTML = html`${brand()}
    <nav>${Object.entries(nav).map(([k, l]) => html`<a href="#${k}" ${new Safe(k === page ? 'aria-current="page"' : '')}>${new Safe(NAV_ICONS[k] || '')}<span>${l}</span></a>`)}</nav>
    <div class="who"><span>${state.user.name}${state.user.code && html`<br>Code: ${state.user.code}`}</span><div class="row">${installButton()}<button class="mini" data-act="logout">Logout</button></div></div>`.s;
  document.title = `${nav[page]} · ${state.settings.store_name}`;
  $('.side nav [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  try {
    useCache = true;
    const pending = pages[page]();
    useCache = false;
    const content = await pending;
    if (mine === renderId && state.user) { $('main').innerHTML = content.s; applySearch(); }
  } catch (e) {
    if (mine === renderId && state.user) $('main').innerHTML = html`<section class="panel">${empty('The page did not load', e.message, html`<button data-act="retry">Try again</button>`)}</section>`.s;
  }
}

async function boot() {
  const me = await api('/me');
  Object.assign(state, { user: me.user, settings: me.settings, appUrl: me.appUrl, google: me.google });
  if (!me.user) cache.clear();
  await show();
  if (me.user) prefetch();
  const auth = new URLSearchParams(location.search).get('auth');
  if (auth && GOOGLE_MESSAGES[auth]) {
    history.replaceState(null, '', `/${location.hash}`);
    toast(...GOOGLE_MESSAGES[auth]);
  }
}

/** Messages after coming back from Google sign-in: [text, isError] */
const GOOGLE_MESSAGES = {
  applied: ['Application received. You can log in once you are approved.'],
  pending: ['Your account is still awaiting approval', true],
  blocked: ['This account is blocked', true],
  rules: ['No account with this Google email yet. Tick the rules box, then apply with Google.', true],
  failed: ['Google sign-in did not work. Please try again.', true],
  off: ['Google sign-in is not set up yet.', true],
};

// ---------- Actions ----------
const actions = {
  close: () => modal.close(),
  retry: () => show(),
  auth: () => { state.authMode = state.authMode === 'login' ? 'signup' : 'login'; authScreen(); },
  copy: (el) => copy(el.dataset.v),
  install: async () => {
    if (installPrompt) {
      installPrompt.prompt();
      const { outcome } = await installPrompt.userChoice;
      installPrompt = null;
      if (outcome === 'accepted') toast('Installing the app...');
      return;
    }
    const steps = isIOS
      ? html`<ol class="steps"><li>Open this page in <b>Safari</b>.</li><li>Tap the <b>Share</b> button (square with an arrow).</li><li>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li></ol>`
      : isAndroid
        ? html`<p><a class="btn" href="${APK_URL}">Download Android app (APK)</a></p><p class="small muted">After downloading, open the file and allow "Install unknown apps" if your phone asks. Or in Chrome: tap the menu (three dots), then <b>Install app</b> / <b>Add to Home screen</b>.</p>`
        : html`<ol class="steps"><li>Open this page in <b>Chrome</b> or <b>Edge</b>.</li><li>Click the install icon at the right end of the address bar, or open the menu and choose <b>Install Mizu Affiliate</b> (Edge: Apps, Install this site as an app).</li></ol>`;
    openModal('Install Mizu Affiliate', html`${steps}<div class="row" style="margin-top:16px"><button type="button" class="ghost" data-act="close">Close</button></div>`);
  },
  google: () => {
    const box = $('[name="accept_rules"]');
    if (box && !box.checked) { box.focus(); return toast('Tick the rules box first', true); }
    location.href = `/auth/google${state.authMode === 'signup' ? '?accept=1' : ''}`;
  },
  logout: async () => { await api('/logout', 'POST'); state.user = null; location.hash = ''; await boot(); },
  days: (el) => { state.days = Number(el.dataset.v); show(); },
  metric: (el) => { state.metric = el.dataset.v; redrawChart(); },
  table: () => { state.table = !state.table; redrawChart(); },
  import: async () => { toast('Importing...'); const r = await api('/products/import', 'POST'); toast(`${r.imported} products imported`); show(); },
  product: (el) => {
    const p = state.data.products.find((x) => x.id === Number(el.dataset.id));
    openModal(p ? 'Edit product' : 'Add product', html`<form data-form="product" data-id="${p?.id || ''}">
      ${field('Name', 'title', `required ${val(p?.title)}`)}
      ${field('Shopify product link or handle', 'handle', `required ${val(p?.handle)}`, 'Example: https://yourstore.com/products/wall-shelf')}
      <div class="fields">${field('Price', 'price', `type="number" step="0.01" min="0" required ${val(p ? p.price / 100 : '')}`)}
      ${field('Commission %', 'commission_rate', `type="number" step="0.1" min="0" max="90" ${val(p?.commission_rate)}`, 'Empty = affiliate or default rate')}</div>
      <p class="small muted">A product added by hand only earns commission when its name matches the Shopify name. Importing is better.</p>
      ${field('Image link', 'image_url', `type="url" ${val(p?.image_url)}`)}
      <label>Show to affiliates<select name="active"><option value="1">Yes</option><option value="" ${new Safe(p && !p.active ? 'selected' : '')}>No</option></select></label>
      ${buttons(p ? 'Save' : 'Add product')}</form>`);
  },
  'delete-product': async (el) => { if (confirm('Delete this product?')) { await api(`/products/${el.dataset.id}`, 'DELETE'); toast('Product deleted'); show(); } },
  'affiliate-new': () => openModal('Add affiliate', html`<form data-form="affiliate-new">
    ${field('Name', 'name', 'required')}${field('Email', 'email', 'type="email" required')}${field('Phone', 'phone', 'type="tel"')}
    ${field('Temporary password', 'password', 'required minlength="10"', 'Send it to the affiliate. They can change it in Settings')}${buttons('Create account')}</form>`),
  'affiliate-edit': (el) => {
    const a = state.data.affiliates.find((x) => x.id === Number(el.dataset.id));
    openModal(a.name, html`<form data-form="affiliate-edit" data-id="${a.id}">
      <p class="muted">${a.email}${a.phone && ` · ${a.phone}`}<br>Ref code: <code>${a.code}</code></p>
      ${field('Commission %', 'commission_rate', `type="number" step="0.1" min="0" max="90" ${val(a.commission_rate)}`, `Empty = default ${state.settings.default_commission}%. Applies to new orders.`)}
      ${field('New password', 'password', 'minlength="10"', 'Fill in only to reset it')}
      ${buttons('Save')}
      <div>${a.status === 'blocked' ? html`<button type="button" class="ghost" data-act="status" data-id="${a.id}" data-v="active">Reactivate account</button>`
        : html`<button type="button" class="danger" data-act="status" data-id="${a.id}" data-v="blocked">Block account</button>`}</div></form>`);
  },
  status: async (el) => {
    if (el.dataset.v === 'blocked' && !confirm('Block this affiliate? Their links will stop being tracked.')) return;
    await api(`/affiliates/${el.dataset.id}`, 'PUT', { status: el.dataset.v }); modal.close(); toast(el.dataset.v === 'active' ? 'Affiliate activated' : 'Affiliate blocked'); show();
  },
  'discount-new': async () => {
    const { affiliates } = await api('/affiliates');
    const list = affiliates.filter((a) => a.status === 'active');
    if (!list.length) return toast('Approve an affiliate first', true);
    openModal('Create discount code', html`<form data-form="discount">
      <label>Affiliate<select name="affiliate_id">${list.map((a) => html`<option value="${a.id}">${a.name}</option>`)}</select></label>
      ${field('Code', 'code', 'required minlength="3" maxlength="30" pattern="[A-Za-z0-9_\\-]+" placeholder="AYESHA10"')}
      ${field('Discount %', 'percent', 'type="number" min="1" max="90" value="10" required')}${buttons('Create code')}</form>`);
  },
  'discount-off': async (el) => {
    if (!confirm('Turn off this code?')) return;
    const r = await api(`/discounts/${el.dataset.id}/disable`, 'POST');
    toast(r.manual ? 'Code turned off. Turn it off in Shopify admin too.' : 'Code turned off'); show();
  },
  review: async (el) => { await api(`/orders/${el.dataset.id}`, 'PUT', { decision: el.dataset.v }); modal.close(); toast(el.dataset.v === 'approve' ? 'Order approved' : 'Commission removed'); show(); },
  'not-delivered': (el) => openModal('Order not delivered?', html`<p>The commission for this order will be removed.</p><div class="row" style="margin-top:16px"><button data-act="review" data-id="${el.dataset.id}" data-v="reject">Yes, remove commission</button><button class="ghost" data-act="close">Back</button></div>`),
  'request-payout': async () => { await api('/payouts', 'POST'); toast('Payout request sent'); show(); },
  payout: (el) => {
    const paid = el.dataset.v === 'paid';
    const p = state.data.payouts.find((x) => x.id === Number(el.dataset.id));
    openModal(paid ? 'Confirm payment' : 'Reject request', html`<form data-form="payout" data-id="${p.id}" data-v="${el.dataset.v}">
      <p>${p.affiliate}: <b>${money(p.amount)}</b><br><span class="muted">${p.method}, ${p.account}</span></p>
      ${field(paid ? 'Transaction ID' : 'Reason', 'reference', 'maxlength="100"')}${buttons(paid ? 'Mark as paid' : 'Reject')}</form>`);
  },
  webhooks: async () => {
    const { results } = await api('/shopify/webhooks', 'POST');
    openModal('Webhooks', html`<form method="dialog">${results.map((r) => html`<p>${r.ok ? '✓' : '✕'} ${r.topic}: ${r.message}</p>`)}<button>OK</button></form>`);
  },
};

const forms = {
  login: async (d) => { await api('/login', 'POST', d); location.hash = 'overview'; await boot(); },
  signup: async (d) => { await api('/signup', 'POST', d); state.authMode = 'login'; authScreen(); toast('Application received. Log in once you are approved.'); },
  product: async (d, f) => { await api(f.dataset.id ? `/products/${f.dataset.id}` : '/products', f.dataset.id ? 'PUT' : 'POST', { ...d, active: d.active === '1' }); return 'Product saved'; },
  'affiliate-new': async (d) => { await api('/affiliates', 'POST', d); return 'Affiliate account created'; },
  'affiliate-edit': async (d, f) => { await api(`/affiliates/${f.dataset.id}`, 'PUT', d); return 'Saved'; },
  discount: async (d) => { const r = await api('/discounts', 'POST', d); return r.synced ? 'Code created on Shopify' : 'Code saved. Create it in Shopify too with the same name and %.'; },
  payout: async (d, f) => { await api(`/payouts/${f.dataset.id}`, 'PUT', { ...d, status: f.dataset.v }); return f.dataset.v === 'paid' ? 'Marked as paid' : 'Request rejected'; },
  profile: async (d) => { await api('/profile', 'PUT', d); await boot(); return 'Details saved'; },
  settings: async (d) => { await api('/settings', 'PUT', d); await boot(); return 'Settings saved'; },
  password: async (d) => { await api('/password', 'POST', d); return 'Password changed'; },
};

function redrawChart() {
  const section = $('.chart')?.closest('section');
  if (!section) return;
  const focus = document.activeElement?.dataset?.act;
  const v = document.activeElement?.dataset?.v;
  section.outerHTML = chartPanel(state.data.series).s;
  if (focus) $(`[data-act="${focus}"]${v ? `[data-v="${v}"]` : ''}`)?.focus();
}

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  el.disabled = true;
  try { await actions[el.dataset.act](el); } catch (err) { toast(err.message, true); } finally { el.disabled = false; }
});
// ---------- Product search ----------
/** Words people type, matched to the words used in product names */
const SAME = { cover: ['case'], case: ['cover'], pouch: ['case', 'cover'] };
/** Each typed word with its singular forms and other names: "covers" also finds "case" */
const words = (q) => q.toLowerCase().split(/\s+/).filter(Boolean).map((w) => {
  const forms = [w];
  if (w.length > 3) {
    if (w.endsWith('ies')) forms.push(`${w.slice(0, -3)}y`);
    if (w.endsWith('ves')) forms.push(`${w.slice(0, -3)}f`);
    if (w.endsWith('es')) forms.push(w.slice(0, -2));
    if (w.endsWith('s')) forms.push(w.slice(0, -1));
  }
  return forms.flatMap((f) => [f, ...(SAME[f] || [])]);
});
function applySearch() {
  const list = $('.products');
  if (!list) return;
  const want = words(state.search);
  let shown = 0;
  for (const card of list.children) {
    const name = card.dataset.search;
    const hit = want.every((forms) => forms.some((f) => name.includes(f)));
    card.hidden = !hit;
    if (hit) shown++;
  }
  $('.no-match').hidden = shown > 0;
}
document.addEventListener('input', (e) => {
  if (e.target.name !== 'q' || !e.target.closest('.search')) return;
  state.search = e.target.value;
  applySearch();
});
document.addEventListener('submit', async (e) => {
  if (e.target.closest('.search')) { e.preventDefault(); document.activeElement?.blur(); return; }
  const form = e.target.closest('[data-form]');
  if (!form) return;
  e.preventDefault();
  const button = $('button:not([type="button"])', form);
  button.disabled = true;
  try {
    const message = await forms[form.dataset.form](Object.fromEntries(new FormData(form)), form);
    if (message) { if (modal.open) modal.close(); toast(message); await show(); }
  } catch (err) { toast(err.message, true); } finally { button.disabled = false; }
});

const tip = $('#tip');
const showTip = (e) => {
  const el = e.target.closest?.('[data-tip]');
  tip.hidden = !el;
  if (!el) return;
  const r = el.getBoundingClientRect();
  tip.textContent = el.dataset.tip;
  tip.style.left = `${Math.max(80, Math.min(innerWidth - 80, r.x + r.width / 2))}px`;
  tip.style.top = `${Math.max(40, r.y + 20)}px`;
};
document.addEventListener('pointerover', showTip);
document.addEventListener('focusin', showTip);
document.addEventListener('scroll', () => { tip.hidden = true; }, true);
// Show the product's first letter in place of a broken image
document.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.remove(); }, true);
let resize;
addEventListener('resize', () => { clearTimeout(resize); resize = setTimeout(() => state.user && redrawChart(), 150); });
addEventListener('hashchange', () => { modal.close(); tip.hidden = true; show(); scrollTo(0, 0); });
// Opening screen of the installed app: black, MIZU / AFFILIATE (the Android app shows its own first)
const splash = $('#splash');
const splashStart = performance.now();
if (document.referrer.startsWith('android-app://')) splash?.remove();
const hideSplash = () => setTimeout(() => { splash?.classList.add('out'); setTimeout(() => splash?.remove(), 500); }, Math.max(0, 900 - (performance.now() - splashStart)));
boot().catch(() => { app.textContent = 'Could not connect to the server. Refresh the page.'; }).finally(hideSplash);
