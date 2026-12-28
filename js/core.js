// Small building blocks: DOM, formatting, data access, sign-in, dialogs, charts.
const C = window.PORTAL_CONFIG || {};
export const configured = !!(C.supabaseUrl && C.supabaseKey);
const store = { get(k) { try { return JSON.parse(localStorage.getItem('rf.' + k)); } catch { return null; } }, set(k, v) { try { v === null ? localStorage.removeItem('rf.' + k) : localStorage.setItem('rf.' + k, JSON.stringify(v)); } catch { /* private window */ } } };
export { store };

// ---- DOM: text is always inserted as text, so data can never run as code ----
export function h(tag, attrs, ...kids) {
  const svg = /^(svg|g|path|rect|line|text|circle|title)$/.test(tag), e = svg ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  if (attrs && (attrs instanceof Node || typeof attrs !== 'object' || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'class') e.setAttribute('class', v); else if (k === 'value') e.value = v; else if (k === 'style') e.style.cssText = v; else e.setAttribute(k, v === true ? '' : v);
  }
  add(e, kids); return e;
}
function add(e, kids) { for (const k of kids) { if (k === null || k === undefined || k === false) continue; Array.isArray(k) ? add(e, k) : e.append(k instanceof Node ? k : document.createTextNode(k)); } }
export const put = (el, ...k) => { el.replaceChildren(); add(el, k); return el; };

// ---- formatting ----
const has = v => v !== null && v !== undefined && v !== '' && !Number.isNaN(v);
export const num = (v, d = 0) => has(v) ? Number(v).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: d }) : '–';
export const usd = (v, d = 0) => has(v) ? (Number(v) < 0 ? '−$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–';
export const short = v => { if (!has(v)) return '–'; const a = Math.abs(v), s = v < 0 ? '−$' : '$'; return a >= 1e6 ? s + (a / 1e6).toFixed(a >= 1e8 ? 0 : 1) + 'M' : a >= 1e4 ? s + Math.round(a / 1e3) + 'K' : s + Math.round(a).toLocaleString('en-US'); };
export const pct = (v, d = 0) => has(v) ? (v < 0 ? '−' : '') + Math.abs(v).toFixed(d) + '%' : '–';
export const date = v => { if (!v) return '–'; const [y, m, d] = String(v).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); };
export const month = (v, long) => { const [y, m] = String(v).split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString('en-US', long ? { month: 'long', year: 'numeric' } : { month: 'short' }); };
export const change = (now, was) => has(now) && has(was) && Number(was) !== 0 ? 100 * (now - was) / Math.abs(was) : null;
export const sum = (a, k) => a.reduce((t, x) => t + (Number(typeof k === 'function' ? k(x) : x[k]) || 0), 0);

// ---- sign-in ----
let session = store.get('session'); export let isEditor = false; const listeners = [];
export const onAuth = f => listeners.push(f); export const user = () => session && session.email;
async function auth(path, body) {
  const r = await fetch(C.supabaseUrl + '/auth/v1/' + path, { method: 'POST', headers: { apikey: C.supabaseKey, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(/invalid/i.test(j.msg || j.error_code || j.error_description || '') ? 'That email and password don’t match.' : /confirm/i.test(j.msg || '') ? 'This email hasn’t been confirmed yet. Check your inbox.' : (j.msg || 'Sign-in didn’t work. Try again.')); return j;
}
const keep = j => { session = { token: j.access_token, refresh: j.refresh_token, exp: Date.now() + j.expires_in * 1000, email: j.user.email }; store.set('session', session); };
let refreshing = null;
async function token() {
  if (!session) return null;
  if (Date.now() > session.exp - 60000) { refreshing ||= auth('token?grant_type=refresh_token', { refresh_token: session.refresh }).then(keep).catch(() => { session = null; isEditor = false; store.set('session', null); listeners.forEach(f => f()); toast('Your sign-in expired. Sign in again to edit.'); }).finally(() => { refreshing = null; }); await refreshing; }
  return session && session.token;
}
export async function checkEditor() { isEditor = false; if (session) { try { isEditor = await rpc('is_editor') === true; } catch { /* stays read-only */ } } return isEditor; }
export async function signIn(email, password) { keep(await auth('token?grant_type=password', { email, password })); await checkEditor(); listeners.forEach(f => f()); }
export async function signOut() { const t = session && session.token; session = null; isEditor = false; store.set('session', null); cache.clear(); if (t) fetch(C.supabaseUrl + '/auth/v1/logout', { method: 'POST', headers: { apikey: C.supabaseKey, authorization: 'Bearer ' + t } }).catch(() => {}); listeners.forEach(f => f()); }

// ---- data ----
const cache = new Map(); export const clearCache = () => cache.clear();
const plain = e => ({ '23503': 'Other records still use this one. Change or delete those first.', '23505': 'A record with these details already exists.', '42501': 'Only editors can change data. Sign in with an editor account.', '23502': 'A required field is empty.', '22P02': 'One of the values isn’t in the right format.', '57014': 'That took too long. Narrow the filters and try again.' }[e.code] || (e.code === '23514' && /check constraint/.test(e.message || '') ? 'One of the values is outside its allowed range.' : e.message) || 'The database didn’t respond. Try again.');
async function call(path, opt = {}) {
  const t = await token(), H = { apikey: C.supabaseKey, 'content-type': 'application/json', ...(opt.headers || {}) };
  if (t) H.authorization = 'Bearer ' + t; else if (C.supabaseKey.startsWith('eyJ')) H.authorization = 'Bearer ' + C.supabaseKey;
  let r; try { r = await fetch(C.supabaseUrl + '/rest/v1/' + path, { ...opt, headers: H }); } catch { throw new Error('Can’t reach the database. Check your connection, or the demo database may be asleep.'); }
  const x = await r.text(); let j = null; try { j = x ? JSON.parse(x) : null; } catch { /* not json */ }
  if (!r.ok) { const e = new Error(plain(j || {})); e.code = j && j.code; throw e; } return { data: j, range: r.headers.get('content-range') };
}
const qs = (q, extra) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries({ ...q, ...extra })) if (v !== undefined && v !== null && v !== '') p.append(k, v); return p.toString(); };
export function get(table, q = {}) { const u = table + '?' + qs(q); if (!cache.has(u)) cache.set(u, call(u).then(r => r.data).catch(e => { cache.delete(u); throw e; })); return cache.get(u); }
export async function all(table, q = {}) { const out = []; for (let o = 0; ; o += 1000) { const r = (await call(table + '?' + qs({ order: 'id.asc', ...q }, { limit: 1000, offset: o }))).data; out.push(...r); if (r.length < 1000) return out; } }
export async function page(table, q, limit, offset) { const r = await call(table + '?' + qs(q, { limit, offset }), { headers: { prefer: 'count=exact' } }); return { rows: r.data, total: Number((r.range || '/0').split('/')[1]) || 0 }; }
export function rpc(fn, args = {}) { const k = 'rpc ' + fn + JSON.stringify(args), write = /^(save|clear|finish|is_)/.test(fn); if (!write && cache.has(k)) return cache.get(k); const p = call('rpc/' + fn, { method: 'POST', body: JSON.stringify(args) }).then(r => r.data).catch(e => { cache.delete(k); throw e; }); if (!write) cache.set(k, p); else if (fn !== 'is_editor') { cache.clear(); if (fn === 'save_transaction') return p.then(changed); } return p; }
// Every successful change announces itself; the shell then refreshes the page behind the form.
const changed = x => { cache.clear(); dispatchEvent(new Event('rf-changed')); return x; };
export async function insert(table, rows, quiet) { cache.clear(); const r = await call(table, { method: 'POST', body: JSON.stringify(rows), headers: { prefer: quiet ? 'return=minimal' : 'return=representation' } }); return quiet ? null : changed(r.data); }
/** Adds rows, or replaces the ones that share the same key. */
export async function upsert(table, rows, key) { return changed((await call(`${table}?on_conflict=${key}`, { method: 'POST', body: JSON.stringify(rows), headers: { prefer: 'resolution=merge-duplicates,return=representation' } })).data); }
const one = r => { if (!r.data || !r.data.length) throw new Error('Nothing was changed. The record may be gone, or you may not be an editor.'); return r.data[0]; };
export async function update(table, id, v) { return changed(one(await call(`${table}?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify(v), headers: { prefer: 'return=representation' } }))); }
export async function remove(table, id) { return changed(one(await call(`${table}?id=eq.${id}`, { method: 'DELETE', headers: { prefer: 'return=representation' } }))); }

/** Sends a question to the add-on's server function and hands back each progress line as it arrives. */
export async function askAI(body, on) {
  const t = await token(); if (!t) throw new Error('Sign in to ask a question.'); let r; try { r = await fetch((C.askUrl || C.supabaseUrl + '/functions/v1/ask'), { method: 'POST', headers: { apikey: C.supabaseKey, authorization: 'Bearer ' + t, 'content-type': 'application/json' }, body: JSON.stringify(body) }); } catch { throw new Error('Can’t reach the AI service. Check your connection and try again.'); }
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.message || 'The AI service didn’t respond. Try again.'); }
  const rd = r.body.getReader(), dec = new TextDecoder(); let buf = ''; for (;;) { const { value, done } = await rd.read(); buf += done ? dec.decode() : dec.decode(value, { stream: true }); const l = buf.split('\n'); buf = l.pop(); for (const x of l) if (x.trim()) on(JSON.parse(x)); if (done) { if (buf.trim()) on(JSON.parse(buf)); return; } }
}

// ---- dialogs and messages ----
export function toast(t) { document.querySelectorAll('.toast').forEach(x => x.remove()); const e = h('div', { class: 'toast', role: 'status' }, t); (document.querySelector('dialog[open]:last-of-type') || document.body).append(e); setTimeout(() => e.remove(), 3600); }
export function dialog(title, body, foot, { small, sub, onclose } = {}) {
  const d = h('dialog', { class: small ? 'sm' : '', 'aria-label': title }); const close = () => d.close();
  d.append(h('div', { class: 'dh' }, h('div', h('h2', title), sub && h('p', { class: 'muted small' }, sub)), h('button', { class: 'btn tiny', onclick: close }, 'Close')), h('div', { class: 'db' }, body)); if (foot) d.append(h('div', { class: 'df' }, foot));
  d.addEventListener('close', () => { d.remove(); onclose && onclose(); }); document.body.append(d); d.showModal(); d.close_ = close; return d;
}
export function confirmBox(title, text, yes) { return new Promise(res => { let ok = false; const d = dialog(title, h('p', text), [h('button', { class: 'btn', onclick: () => d.close() }, 'Cancel'), h('button', { class: 'btn danger', onclick: () => { ok = true; d.close(); } }, yes)], { small: true, onclose: () => res(ok) }); }); }
export function signInBox(why) {
  return new Promise(res => {
    const err = h('div'), em = h('input', { type: 'email', required: true, autocomplete: 'username' }), pw = h('input', { type: 'password', required: true, autocomplete: 'current-password' }), b = h('button', { class: 'btn main', type: 'submit' }, 'Sign in'); let ok = false;
    const f = h('form', { onsubmit: async ev => { ev.preventDefault(); b.disabled = true; put(err); try { await signIn(em.value.trim(), pw.value); ok = isEditor; d.close(); toast(isEditor ? 'Signed in. You can edit now.' : 'Signed in, but this account can only view.'); } catch (x) { put(err, h('p', { class: 'err' }, x.message)); b.disabled = false; } } },
      h('p', { class: 'muted', style: 'margin-bottom:14px' }, why || 'Anyone can look around. Signing in lets invited editors add, change and delete records.'), err, h('label', { class: 'field' }, 'Email', em), h('label', { class: 'field', style: 'margin:12px 0 16px' }, 'Password', pw), b);
    const d = dialog('Sign in to edit', f, null, { small: true, onclose: () => res(ok) }); em.focus();
  });
}
export const needEditor = async () => isEditor || (user() ? (toast('This account can only view. Ask for editor access.'), false) : signInBox());

// ---- pieces ----
export const panel = (title, sub, right, ...body) => h('section', { class: 'panel' }, h('div', { class: 'ph' }, h('h2', title), right, sub && h('p', sub)), ...body);
export const empty = t => h('p', { class: 'empty' }, t);
export function table(cols, rows, { onrow, total, cls } = {}) {
  if (!rows.length) return empty('Nothing here for these filters.');
  const cell = (c, r) => h('td', { class: c.r ? 'r' : c.nw ? 'nowrap' : null }, c.f ? c.f(r[c.k], r) : (r[c.k] ?? '–'));
  const go = r => ({ class: 'click', tabindex: 0, onclick: e => { if (!e.target.closest('a,button')) onrow(r); }, onkeydown: e => { if (e.key === 'Enter' && e.target.tagName === 'TR') onrow(r); } });
  return h('div', { class: 'tw' }, h('table', { class: cls }, h('thead', h('tr', cols.map(c => h('th', { class: c.r ? 'r' : null, scope: 'col' }, c.t)))), h('tbody', rows.map(r => h('tr', onrow ? go(r) : { class: r._cls }, cols.map(c => cell(c, r)))), total && h('tr', { class: 'total' }, cols.map(c => cell(c, total))))));
}
export const pick = (label, opts, val, onchange, all_) => h('label', label, h('select', { onchange: e => onchange(e.target.value) }, all_ && h('option', { value: '' }, all_), opts.map(o => { const [v, t] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v, selected: String(v) === String(val ?? '') }, t); })));
export const wrap = (fn) => { const el = h('div', h('p', { class: 'load' }, 'Loading…')); fn().then(x => put(el, x)).catch(e => put(el, h('p', { class: 'err' }, e.message))); return el; };

// ---- charts ----
const nice = m => { if (!m) return 1; const p = 10 ** Math.floor(Math.log10(m)), f = m / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; };
function tipFor(box) { let t; return { show(x, y, ...k) { if (!t || !t.isConnected) box.append(t = h('div', { class: 'tip' })); put(t, ...k); const w = box.clientWidth, half = t.offsetWidth / 2; t.style.left = Math.max(half, Math.min(w - half, x)) + 'px'; t.style.top = Math.max(t.offsetHeight, y - 10) + 'px'; }, hide() { if (t) { t.remove(); t = null; } } }; }
const draw = (box, fn) => { let w = 0; new ResizeObserver(() => { const n = Math.round(box.clientWidth); if (n && Math.abs(n - w) > 4) { w = n; box.replaceChildren(fn(n)); } }).observe(box); return box; };
export const legend = items => h('div', { class: 'legend' }, items.map(([c, t, line]) => h('span', h('i', { style: `background:${c}` + (line ? ';height:3px;vertical-align:4px' : '') }), t)));
/** Horizontal bars with an optional marker for budget or last year. */
export function hbars(rows, { fmt = num, mark, value = 'v', name = 'n', markName = 'Budget', label, onrow } = {}) {
  const box = h('div', { class: 'chart' }), tip = tipFor(box);
  return draw(box, w => {
    const rh = 29, L = Math.min(170, w * .36), R = 72, W = w - L - R, max = Math.max(...rows.map(r => Math.max(r[value] || 0, (mark && r[mark]) || 0)), 0) || 1, s = h('svg', { viewBox: `0 0 ${w} ${rows.length * rh + 4}`, role: 'img', 'aria-label': label || 'Bar chart' });
    rows.forEach((r, i) => {
      const y = i * rh + 4, bw = Math.max(0, W * (r[value] || 0) / max), g = h('g', { style: onrow ? 'cursor:pointer' : null, onclick: onrow && (() => onrow(r)), onmousemove: () => tip.show(L + bw, y + 6, h('b', r[name]), fmt(r[value]), mark && has(r[mark]) && h('div', `${markName} ${fmt(r[mark])}`)), onmouseleave: tip.hide });
      const nm = String(r[name]), cap = Math.floor(L / 7.1);
      g.append(h('rect', { x: 0, y: y - 2, width: w, height: rh, fill: 'transparent' }), h('text', { x: L - 10, y: y + 15, 'text-anchor': 'end', class: 'lab' }, nm.length > cap ? nm.slice(0, cap - 1) + '…' : nm));
      if (bw > 0) g.append(h('path', { d: `M${L} ${y + 3}h${Math.max(0, bw - 3)}q3 0 3 3v10q0 3 -3 3h-${Math.max(0, bw - 3)}z`, fill: 'var(--teal)' }));
      if (mark && has(r[mark])) g.append(h('rect', { x: L + W * r[mark] / max - 1.5, y: y - 1, width: 3, height: 24, fill: 'var(--navy)', stroke: '#fff', 'stroke-width': 1 }));
      g.append(h('text', { x: L + Math.max(bw, mark && has(r[mark]) ? W * r[mark] / max : 0) + 8, y: y + 15, class: 'num' }, fmt(r[value]))); s.append(g);
    }); return s;
  });
}
/** Lines over an ordered set of x labels. series: [{name,color,data:[..],dash}] */
export function lines(xs, series, { fmt = num, h: H = 230, xl = String, every, at, label, zero = true } = {}) {
  const box = h('div', { class: 'chart' }), tip = tipFor(box);
  return draw(box, w => {
    const vals = series.flatMap(s => s.data).filter(has), hi = Math.max(...vals, 0), lo = Math.min(...vals, zero ? 0 : Infinity), st = nice((hi - (zero ? Math.min(lo, 0) : lo)) / 4), y0 = Math.floor(lo / st) * st, y1 = Math.ceil(hi / st) * st || 1;
    const L = 52, R = 12, T = 10, B = 26, X = i => L + (xs.length < 2 ? .5 : i / (xs.length - 1)) * (w - L - R), Y = v => T + (1 - (v - y0) / (y1 - y0 || 1)) * (H - T - B), s = h('svg', { viewBox: `0 0 ${w} ${H}`, role: 'img', 'aria-label': label || series.map(x => x.name).join(', ') });
    for (let v = y0; v <= y1 + st / 9; v += st) s.append(h('line', { x1: L, x2: w - R, y1: Y(v), y2: Y(v), stroke: Math.abs(v) < st / 9 ? 'var(--ghost)' : 'var(--line-2)' }), h('text', { x: L - 8, y: Y(v) + 4, 'text-anchor': 'end' }, fmt(v)));
    const step = every || Math.ceil(xs.length / Math.max(2, Math.floor((w - L) / 62))); xs.forEach((x, i) => { if (at ? at(x, i, w) : i % step === 0) s.append(h('text', { x: X(i), y: H - 6, 'text-anchor': i === 0 ? 'start' : i === xs.length - 1 ? 'end' : 'middle' }, xl(x))); });
    for (const q of series) { let d = '', pen = false; q.data.forEach((v, i) => { if (!has(v)) { pen = false; return; } d += (pen ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1); pen = true; }); s.append(h('path', { d, fill: 'none', stroke: q.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-dasharray': q.dash ? '5 4' : null })); if (xs.length <= 14) q.data.forEach((v, i) => has(v) && s.append(h('circle', { cx: X(i), cy: Y(v), r: 4, fill: q.color, stroke: '#fff', 'stroke-width': 2 }))); }
    const cross = h('line', { y1: T, y2: H - B, stroke: 'var(--ghost)', visibility: 'hidden' }); s.append(cross);
    s.addEventListener('pointermove', e => { const b = s.getBoundingClientRect(), px = (e.clientX - b.left) * w / b.width, i = Math.max(0, Math.min(xs.length - 1, Math.round((px - L) / (w - L - R) * (xs.length - 1)))); cross.setAttribute('x1', X(i)); cross.setAttribute('x2', X(i)); cross.setAttribute('visibility', 'visible'); tip.show(X(i), T + 40, h('b', xl(xs[i], true)), series.map(q => has(q.data[i]) && h('div', `${q.name}: ${fmt(q.data[i], true)}`))); });
    s.addEventListener('pointerleave', () => { tip.hide(); cross.setAttribute('visibility', 'hidden'); }); return s;
  });
}
