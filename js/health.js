// Crop health: reads the satellite image files, paints them inside block outlines, and lists the weak areas found in them.
import { h, put, num, date, get, all, lines, legend, panel, empty, table, update, toast, needEditor } from './core.js';
import { edit } from './records.js';

const link = (href, ...k) => h('a', { href: '#/' + href }, ...k);
export const VIEWS = [['now', 'Canopy now'], ['change', 'Change since the image before'], ['block', 'Against its own block']];
// Color stops for each view: value, then red, green, blue
const RAMP = { now: [[10, 150, 90, 40], [20, 214, 160, 88], [28, 240, 222, 170], [35, 160, 208, 170], [42, 58, 150, 118], [52, 8, 78, 66]], change: [[-10, 150, 70, 10], [-4, 232, 176, 106], [0, 244, 244, 240], [4, 140, 204, 200], [12, 0, 112, 106]], block: [[-35, 130, 50, 8], [-18, 212, 130, 50], [-7, 244, 216, 172], [0, 236, 241, 238], [8, 150, 206, 200], [18, 0, 112, 106]] };
const mix = (r, v) => { if (v <= r[0][0]) return r[0].slice(1); for (let i = 1; i < r.length; i++) if (v <= r[i][0]) { const k = (v - r[i - 1][0]) / (r[i][0] - r[i - 1][0]); return [1, 2, 3].map(c => Math.round(r[i - 1][c] + (r[i][c] - r[i - 1][c]) * k)); } return r.at(-1).slice(1); };
export const colorAt = (view, v) => `rgb(${mix(RAMP[view], v).join()})`;
const ENDS = { now: ['Thin canopy', 'Full canopy'], change: ['Lost canopy', 'Gained canopy'], block: ['Weaker than its block', 'Stronger'] };
export const rampKey = view => { const r = RAMP[view], a = r[0][0], z = r.at(-1)[0] - a; return h('div', { class: 'ramp' }, h('span', ENDS[view][0]), h('i', { style: `background:linear-gradient(90deg,${r.map(s => `rgb(${s.slice(1).join()}) ${Math.round(100 * (s[0] - a) / z)}%`).join()})` }), h('span', ENDS[view][1])); };

let idx = null; const files = new Map();
export const index = () => idx ||= fetch('health/index.json').then(r => r.ok ? r.json() : null).catch(() => null).then(j => { if (!j) idx = null; return j; });
export const areas = () => all('v_weak_areas', { order: 'id.asc' }).catch(() => null);
export const readings = block => get('canopy_readings', { block_id: 'in.(' + block.join() + ')', order: 'image_date,block_id', select: 'block_id,image_date,canopy_index' });
/** One ranch's images, as numbers: 0 means no reading. */
export function images(rid) {
  if (!files.has(rid)) files.set(rid, index().then(async x => { const r = x && x.ranches[rid]; if (!r) return null; const im = new Image(); im.src = `health/${rid}.png`; await im.decode(); const c = document.createElement('canvas'); c.width = r.w; c.height = r.h * x.dates.length; const g = c.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' }); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data, v = new Float32Array(c.width * c.height); for (let i = 0; i < v.length; i++) v[i] = d[i * 4] / x.scale; return { ...r, v, dates: x.dates, n: r.w * r.h }; }).catch(e => { files.delete(rid); throw e; }));
  return files.get(rid);
}
export const valueAt = (im, t, view, lng, lat, avg) => { const [x0, y0, x1, y1] = im.box, c = Math.floor((lng - x0) / (x1 - x0) * im.w), r = Math.floor((y1 - lat) / (y1 - y0) * im.h); if (c < 0 || r < 0 || c >= im.w || r >= im.h) return null; const i = r * im.w + c, v = im.v[t * im.n + i]; if (!v) return null; return view === 'now' ? v : view === 'change' ? t ? v - im.v[(t - 1) * im.n + i] : null : avg ? 100 * (v / avg - 1) : null; };
/** Paints one date inside the given outlines and returns it as a picture for the map. */
export function picture(im, t, view, outlines) {
  const { w, h: H, v, n, box } = im, low = document.createElement('canvas'), K = Math.max(2, Math.min(6, Math.floor(1800 / Math.max(w, H)))), out = document.createElement('canvas'); low.width = w; low.height = H; out.width = w * K; out.height = H * K; const g = low.getContext('2d'), o = out.getContext('2d');
  o.imageSmoothingEnabled = true; o.imageSmoothingQuality = 'high'; const X = x => (x - box[0]) / (box[2] - box[0]) * out.width, Y = y => (box[3] - y) / (box[3] - box[1]) * out.height;
  const layer = fn => { const p = g.createImageData(w, H), has = new Uint8Array(n); for (let i = 0; i < n; i++) { const a = v[t * n + i], z = a ? fn(a, i) : null; if (z === null) continue; const c = mix(RAMP[view], z); p.data.set([...c, 255], i * 4); has[i] = 1; }
    // spread the edge colors outward so smoothing doesn't fade the block's border
    for (let k = 0; k < 2; k++) { const was = has.slice(); for (let i = 0; i < n; i++) if (!was[i]) for (const q of [i - 1, i + 1, i - w, i + w]) if (q >= 0 && q < n && was[q]) { p.data.set(p.data.subarray(q * 4, q * 4 + 4), i * 4); has[i] = 1; break; } } g.putImageData(p, 0, 0); };
  const cut = ss => { o.save(); o.beginPath(); for (const s of ss) for (const poly of s.type === 'Polygon' ? [s.coordinates] : s.coordinates) for (const ring of poly) ring.forEach((p, i) => i ? o.lineTo(X(p[0]), Y(p[1])) : o.moveTo(X(p[0]), Y(p[1]))); o.clip('evenodd'); o.drawImage(low, 0, 0, out.width, out.height); o.restore(); };
  if (view === 'block') for (const b of outlines) { if (!b.avg) continue; layer(a => 100 * (a / b.avg - 1)); cut([b.shape]); } else { if (view === 'change' && !t) return null; layer((a, i) => view === 'now' ? a : v[(t - 1) * n + i] ? a - v[(t - 1) * n + i] : null); for (const b of outlines) cut([b.shape]); }
  return { url: out.toDataURL('image/png'), corners: [[box[0], box[3]], [box[2], box[3]], [box[2], box[1]], [box[0], box[1]]] };
}

// ---- weak areas ----
const tone = s => ({ Open: 'warn', 'Work order': 'good', Checked: 'good', Recovered: '' }[s] || '');
export const status = a => h('span', { class: 'tag ' + tone(a.status) }, a.status === 'Work order' && a.work_order_number ? 'Work order ' + a.work_order_number : a.status);
export const sentence = a => `${num(a.acres, 1)} acres on the ${a.location} ${a.status === 'Recovered' ? 'were' : 'are'} ${num(a.below_pct)}% below the rest of the block.`;
export async function setStatus(a, s, more = {}) { if (!await needEditor()) return; try { await update('weak_areas', a.id, { status: s, ...more }); toast(s === 'Checked' ? 'Marked as checked.' : s === 'Open' ? 'Back on the list.' : 'Saved.'); } catch (e) { toast(e.message); } }
export const startOrder = a => { const d = new Date(Date.now() + 2 * 864e5); return edit('work_orders', null, { defaults: { ranch_id: a.ranch_id, work_order_number: 'CH-' + String(a.id).padStart(3, '0'), title: `Check weak area in block ${a.block_number}, ${a.location}`, operation: 'Repairs & Maintenance', task: `${num(a.acres, 1)} acres. Check first: ${a.check_first}`, due_date: d.toLocaleDateString('en-CA') }, made: async r => { await update('weak_areas', a.id, { status: 'Work order', work_order_id: r.id }); } }); };
export const buttons = a => h('div', { class: 'row' }, a.status === 'Open' && h('button', { class: 'btn tiny', onclick: () => startOrder(a) }, 'Start work order'), a.status === 'Open' ? h('button', { class: 'btn tiny', onclick: () => setStatus(a, 'Checked') }, 'Mark checked') : a.status === 'Checked' && h('button', { class: 'btn tiny', onclick: () => setStatus(a, 'Open') }, 'Put back on list'));
export const card = a => h('div', { class: 'weak' }, h('div', { class: 'row', style: 'justify-content:space-between' }, h('b', a.pattern), status(a)), h('p', sentence(a)), h('p', { class: 'small' }, h('b', 'Check first: '), a.check_first), h('p', { class: 'muted small' }, a.status === 'Recovered' ? `Seen ${date(a.first_seen)} to ${date(a.last_seen)}, then recovered.` : `First seen ${date(a.first_seen)}.`), buttons(a));
/** The to-do list on the Field page. */
export async function weakPanel(rid) {
  const a = await areas(); if (!a || !a.length) return null; const mine = a.filter(x => !rid || x.ranch_id === +rid), open = mine.filter(x => x.status === 'Open').sort((p, q) => q.acres * q.below_pct - p.acres * p.below_pct), done = mine.length - open.length, x = await index();
  return panel('Weak areas to check', `Parts of a block well below the rest of it, worst first. ${x ? `Newest image ${date(x.dates.at(-1))}. ` : ''}A weak area shows where to look, not what’s wrong.`, h('span', { class: 'row' }, h('span', { class: 'tag' }, 'Simulated images'), link(`map${rid ? '/' + rid : ''}?color=health`, 'See on the map')),
    open.length ? table([{ k: 'ranch', t: 'Block', f: (v, r) => [link(`map/${r.ranch_id}?color=health&block=${r.block_id}`, `${rid ? '' : v + ' '}${rid ? 'Block' : 'block'} ${r.block_number}`), h('div', { class: 'muted small' }, r.crop)] }, { k: 'acres', t: 'Acres', r: 1, f: v => num(v, 1) }, { k: 'below_pct', t: 'Below block', r: 1, f: v => num(v) + '%' }, { k: 'location', t: 'Where', f: v => v[0].toUpperCase() + v.slice(1) }, { k: 'first_seen', t: 'First seen', f: date, nw: 1 }, { k: 'check_first', t: 'Check first' }, { k: 'id', t: '', f: (_, r) => buttons(r) }], open.slice(0, 6)) : empty(mine.length ? 'Nothing left to check here.' : 'No weak areas on this ranch.'), open.length > 6 && h('p', { style: 'margin-top:12px' }, link('records/weak_areas', `See all ${open.length}`)), done > 0 && h('p', { class: 'muted small', style: 'margin-top:10px' }, `${done} more ${done === 1 ? 'has' : 'have'} been checked, sent out as a work order, or recovered.`));
}
/** A block's season against blocks of the same crop and similar age. */
export async function seasonChart(b, blocks) {
  const same = blocks.filter(x => x.id !== b.id && x.crop === b.crop && +x.planted_acres), near = same.filter(x => Math.abs((x.year_planted || 0) - (b.year_planted || 0)) <= 4), peers = near.length >= 3 ? near : same, r = await readings([b.id, ...peers.map(x => x.id).slice(0, 80)]), xs = [...new Set(r.map(x => x.image_date))]; if (!r.some(x => x.block_id === b.id)) return empty('No images for this block.');
  const mine = xs.map(d => { const x = r.find(z => z.image_date === d && z.block_id === b.id); return x ? +x.canopy_index : null; }), other = xs.map(d => { const z = r.filter(q => q.image_date === d && q.block_id !== b.id); return z.length ? z.reduce((t, q) => t + +q.canopy_index, 0) / z.length : null; });
  return h('div', h('h3', { style: 'margin:18px 0 6px' }, 'Canopy this season'), legend([['var(--teal)', 'This block', 1], ...(peers.length ? [['#8093ab', `Average of ${num(peers.length)} other blocks (${b.crop}${near.length >= 3 ? ', near its age' : ''})`, 1]] : [])]), lines(xs, [{ name: 'This block', color: 'var(--teal)', data: mine }, ...(peers.length ? [{ name: 'Others', color: '#8093ab', data: other, dash: 1 }] : [])], { fmt: v => num(v), h: 170, xl: (d, full) => full ? date(d) : new Date(d + 'T00:00').toLocaleDateString('en-US', { month: 'short' }), at: (d, i) => i === 0 || d.slice(5, 7) !== xs[i - 1].slice(5, 7) && +d.slice(5, 7) % 2 === 1 }));
}
