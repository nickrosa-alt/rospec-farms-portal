// Shell: navigation, role switch, crop year, routing.
import { h, put, configured, store, get, user, isEditor, checkEditor, onAuth, signInBox, signOut } from './core.js';
import * as V from './views.js';
import { outlook } from './public.js';
import { map } from './map.js';
import { ask, askBar, addon } from './ask.js';

const NAV = { home: 'Home', ask: 'Ask', map: 'Map', outlook: 'Outlook', ranches: 'Ranches', harvest: 'Harvest', sprays: 'Sprays', labs: 'Labs', weather: 'Weather', money: 'Money', prices: 'Prices', olives: 'Olives', records: 'Records' };
const ROLES = { manager: ['Farm manager', ['home', 'ask', 'map', 'ranches', 'harvest', 'sprays', 'outlook', 'labs', 'weather', 'money', 'prices', 'olives', 'records']], owner: ['Owner', ['home', 'ask', 'money', 'map', 'harvest', 'outlook', 'ranches', 'prices', 'sprays', 'labs', 'weather', 'records']], field: ['Field and PCA', ['home', 'map', 'sprays', 'ask', 'labs', 'weather', 'outlook', 'ranches', 'harvest', 'olives', 'records']] };
const PAGES = { outlook, ask, map, ranches: V.ranches, ranch: V.ranch, block: V.block, harvest: V.harvest, sprays: V.sprays, labs: V.labs, weather: V.weather, money: V.moneyPage, prices: V.prices, olives: V.olives, records: V.records, setup: V.setup }, BOOKS = ['home', 'ranches', 'ranch', 'money'] /* the ledger starts in 2024 */, YEARLY = ['map', 'home', 'ranches', 'ranch', 'block', 'harvest', 'money'];
const asked = new URLSearchParams(location.search).get('view'); let role = ROLES[asked] ? asked : store.get('role'), year = null, years = [], run = 0, hasAsk = false; if (!ROLES[role]) role = 'manager';
const app = document.getElementById('app'), side = h('aside', { class: 'side' }), top = h('div', { class: 'top' }), main = h('main', { id: 'main', tabindex: -1 }), tabs = h('nav', { class: 'tabs', 'aria-label': 'Main, phone' });
const route = () => { const [p, s] = (location.hash.replace(/^#\/?/, '') || 'home').split('?'), [name, id] = p.split('/'); return { name, id, q: Object.fromEntries(new URLSearchParams(s || '')) }; };
const go = c => { const r = route(), q = { ...r.q, ...c }; for (const k in q) if (!q[k]) delete q[k]; const s = new URLSearchParams(q).toString(); location.hash = '#/' + r.name + (r.id ? '/' + r.id : '') + (s ? '?' + s : ''); };
const on = n => ({ ranch: 'ranches', block: 'ranches', setup: 'records' }[n] || n);

function frame() {
  const r = route(), items = ROLES[role][1].filter(k => k !== 'ask' || hasAsk), a = k => h('a', { href: '#/' + k, class: on(r.name) === k ? 'on' : null, 'aria-current': on(r.name) === k ? 'page' : null, onclick: () => side.classList.remove('open') }, NAV[k]);
  put(side, h('a', { class: 'brand', href: '#/home' }, 'Rospec Farms', h('span', 'Demo portal')), h('nav', { class: 'nav', 'aria-label': 'Main' }, items.map(a)), h('div', { class: 'foot' }, 'Rospec Farms and its records are fictional. Weather, water, USDA and cost figures are real public data. Built by ', h('a', { href: 'https://www.rospecinsights.com/' }, 'Rospec Insights'), '.'));
  put(top, h('div', { class: 'seg', role: 'group', 'aria-label': 'View as' }, Object.entries(ROLES).map(([k, [t]]) => h('button', { 'aria-pressed': String(k === role), onclick: () => { role = k; store.set('role', k); if (location.hash === '#/home') render(); else location.hash = '#/home'; } }, t))), h('span', { class: 'grow' }),
    YEARLY.includes(r.name) && !['bills', 'transactions'].includes(r.q.tab) && years.length > 0 && h('label', { class: 'row small muted' }, r.name === 'money' ? 'Year' : 'Crop year', h('select', { onchange: e => { year = +e.target.value; render(); } }, years.filter(y => y >= 2024 || !BOOKS.includes(r.name)).map(y => h('option', { value: y, selected: y === year }, y)))),
    user() ? h('span', { class: 'row small' }, h('span', { class: 'muted' }, isEditor ? 'Editing as ' + user() : user() + ' (view only)'), h('button', { class: 'btn tiny', onclick: signOut }, 'Sign out')) : h('button', { class: 'btn', onclick: () => signInBox() }, 'Sign in to edit'));
  put(tabs, items.slice(0, 4).map(a), h('button', { onclick: () => side.classList.toggle('open') }, 'More'));
}
async function render(soft) {
  const n = ++run, r = route(), y = scrollY; frame(); soft = soft === true && main.childElementCount > 0 && !main.querySelector('.load'); main.style.minHeight = soft ? main.offsetHeight + 'px' : ''; if (!soft) put(main, h('p', { class: 'load' }, 'Loading…'));
  try {
    if (!years.length) { const a = await get('v_ranch_yield', { select: 'crop_year', order: 'crop_year.desc', limit: 1 }), z = await get('v_ranch_yield', { select: 'crop_year', order: 'crop_year', limit: 1 }); if (a.length) { years = Array.from({ length: a[0].crop_year - z[0].crop_year }, (_, i) => a[0].crop_year - i); year = years[0]; frame(); } else if (r.name !== 'setup') { location.hash = '#/setup'; return; } }
    if (BOOKS.includes(r.name) && year < 2024) { year = years[0]; frame(); }
    const f = r.name === 'home' ? V[role] : PAGES[r.name]; const bar = r.name === 'home' ? await askBar() : null, el = f ? await f({ ...r, year, go, role }) : h('div', h('h1', 'Page not found'), h('p', h('a', { href: '#/home' }, 'Go to the home page')));
    if (n !== run) return; put(main, bar, el); if (soft) scrollTo(0, y); document.title = (el.querySelector('h1') || { textContent: 'Portal' }).textContent + ' | Rospec Farms';
  } catch (e) { if (n === run) put(main, h('div', { class: 'err' }, e.message), h('button', { class: 'btn', onclick: () => render() }, 'Try again')); console.error(e); }
}
let lastPage = '';
if (!configured) put(app, h('main', { style: 'max-width:640px;margin:8vh auto' }, h('h1', 'One step left'), h('p', { style: 'margin:12px 0' }, 'Open config.js and paste in the two values from your Supabase project (Project Settings, then API): the project URL and the publishable key. Save it and reload this page.'), h('p', { class: 'muted' }, 'The full steps are in SETUP.md.')));
else { put(app, h('div', { class: 'shell' }, side, h('div', { style: 'min-width:0' }, top, main)), tabs); addEventListener('hashchange', () => { const p = route(), k = p.name + '/' + p.id; render(); if (k !== lastPage) scrollTo(0, 0); lastPage = k; }); onAuth(() => { if (route().name === 'setup') years = []; render(true); });
  let dirty = false; const settle = () => { if (dirty && !document.querySelector('dialog[open]')) { dirty = false; render(true); } }; addEventListener('rf-changed', () => { dirty = true; settle(); }); document.addEventListener('close', () => setTimeout(settle), true); Promise.all([checkEditor(), addon().then(s => { hasAsk = !!s; })]).then(() => render()); }
