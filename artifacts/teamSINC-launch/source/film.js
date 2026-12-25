// The film: window.render(seconds) puts every element where it belongs at that moment.
// 120 beats a minute: a beat is 0.5 seconds, a bar is 2 seconds. music.py uses the same times.
import { CANVAS, LOGO } from './data.js';

export const LENGTH = 64;
const stage = document.getElementById('stage');
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const at = (t, start, length) => clamp((t - start) / length);
const out = (p) => 1 - (1 - p) ** 4;
const inOut = (p) => (p < 0.5 ? 8 * p ** 4 : 1 - (-2 * p + 2) ** 4 / 2);
const into = (p) => p ** 3;
const back = (p) => 1 + 2.2 * (p - 1) ** 3 + 1.2 * (p - 1) ** 2;
const mix = (a, b, p) => a + (b - a) * p;

const add = (parent, className, style = {}, html = '') => {
  const e = document.createElement('div'); e.className = className; e.innerHTML = html;
  Object.assign(e.style, style); parent.append(e); return e;
};
const px = (v) => `${v}px`;
const move = (e, x = 0, y = 0, scale = 1, opacity = 1) => { e.style.transform = `translate(${x}px, ${y}px) scale(${scale})`; e.style.opacity = opacity; };

/** A close-up of a real page. k = pixels of the film for one CSS pixel of the page. */
const cut = (parent, name, width, height, { left = 84, top, k = 912 / width, radius = 18, card = true }) => {
  const e = add(parent, `cut${card ? ' card' : ''}`, { left: px(left), top: px(top), width: px(width * k), height: px(height * k), borderRadius: px(radius * k) }, `<img src="screens/${name}.webp">`);
  return Object.assign(e, { k, left, top });
};
const cover = (parent, k, x, y, w, h, background) => add(parent, 'abs', { left: px(x * k), top: px(y * k), width: px(w * k), height: px(h * k), background });

const scenes = [];
const scene = (start, end, look, build) => {
  const el = add(stage, `scene ${look}`); const parts = []; const s = { el, start, end, parts };
  s.on = (run) => parts.push(run);
  s.title = (from, lines, { top = 190, size, until } = {}) => {
    const e = add(el, 'title', { top: px(top), ...(size && { fontSize: px(size) }) }, lines.map((l) => `<span class="line"><span>${l}</span></span>`).join(''));
    const spans = [...e.querySelectorAll('.line > span')];
    s.on((t) => spans.forEach((span, i) => { const p = out(at(t, from + i * 0.09, 0.6)); const q = until ? into(at(t, until + i * 0.04, 0.3)) : 0; span.style.transform = `translateY(${mix(125, 0, p) - 125 * q}%)`; }));
    return e;
  };
  s.sub = (from, text, top, until) => { const e = add(el, 'sub', { top: px(top) }, text); s.on((t) => move(e, 0, mix(24, 0, out(at(t, from, 0.6))), 1, at(t, from, 0.35) * (1 - at(t, until ?? 999, 0.2)))); return e; };
  s.rise = (e, from, { distance = 900, until, lift = 0 } = {}) => s.on((t) => { const p = out(at(t, from, 0.75)); const q = until ? inOut(at(t, until, 0.6)) : 0; move(e, 0, mix(distance, 0, p) - q * 1900 - lift * at(t, from, end - from), 1, t < from ? 0 : 1); });
  s.tap = (x, y, when) => { const e = add(el, 'tap', { left: px(x), top: px(y) }); s.on((t) => { const p = at(t, when, 0.45); move(e, 0, 0, mix(0.35, 1.25, out(p)), p > 0 && p < 1 ? 1 - p : 0); }); };
  /** How the scene opens: a circle, or a box that grows out of something in the scene before. */
  s.circle = (from, x, y, length = 0.55, r0 = 0) => s.on((t) => { const p = into(at(t, from, length)); el.style.clipPath = p >= 1 ? 'none' : `circle(${t < from ? 0 : mix(r0, 2200, p)}px at ${x}px ${y}px)`; });
  s.box = (from, [x, y, w, h], r, length = 0.55) => s.on((t) => { const p = inOut(at(t, from, length)); el.style.clipPath = p >= 1 ? 'none' : t < from ? 'circle(0)' : `inset(${mix(y, 0, p)}px ${mix(1080 - x - w, 0, p)}px ${mix(1920 - y - h, 0, p)}px ${mix(x, 0, p)}px round ${mix(r, 0, p)}px)`; });
  build(s); scenes.push(s); return s;
};

// The logo: three heads and three bodies around a shared middle.
const HEADS = LOGO.filter((p) => p.n < 4000); const BODIES = LOGO.filter((p) => p.n >= 4000); const MIDDLE = [250, 300];
const logo = (parent, size, x, y, color) => {
  const e = add(parent, 'abs', { left: px(x - size / 2), top: px(y - (size * 270) / 512), width: px(size), height: px(size) }, `<svg viewBox="0 0 512 512" width="100%" height="100%" style="overflow:visible;display:block;fill:${color}"><g class="all">${BODIES.map((p) => `<path class="body" d="${p.d}"/>`).join('')}${HEADS.map((p) => `<path class="head" d="${p.d}"/>`).join('')}</g></svg>`);
  const q = (s) => [...e.querySelectorAll(s)];
  return { e, all: q('.all')[0], heads: q('.head'), bodies: q('.body'), toUnit: (px0, py0) => [((px0 - (x - size / 2)) * 512) / size, ((py0 - (y - (size * 270) / 512)) * 512) / size], toStage: ([ux, uy]) => [x - size / 2 + (ux * size) / 512, y - (size * 270) / 512 + (uy * size) / 512] };
};
const joinBodies = (mark, t, from) => mark.bodies.forEach((b, i) => { const p = out(at(t, from + i * 0.07, 0.7)); b.setAttribute('transform', `rotate(${mix(-150, 0, p)} ${MIDDLE}) translate(${MIDDLE.map((m) => m * (1 - p))}) scale(${p})`); b.style.opacity = p > 0 ? 1 : 0; });

function build() {
  // 0 to 8: three full stops become the three people of the logo
  const LINES = [['Chats in', 'one app'], ['Tasks in', 'another'], ['Receipts in', 'a drawer']];
  scene(0, 8.2, 'dark', (s) => {
    const texts = LINES.map((l, i) => add(s.el, 'title', { top: px(330 + i * 400), fontSize: '158px', lineHeight: '1.04' }, l.map((w) => `<span class="line"><span>${w}</span></span>`).join('')));
    const ends = texts.map((e) => { const r = e.querySelectorAll('.line > span')[1].getBoundingClientRect(); const o = stage.getBoundingClientRect(); return [r.right - o.left + 26, r.bottom - o.top - 47]; });
    texts.forEach((e, i) => { const spans = [...e.querySelectorAll('.line > span')]; const from = i - 0.35; s.on((t) => { spans.forEach((x, j) => { x.style.transform = `translateY(${mix(120, 0, out(at(t, from + j * 0.07, 0.4)))}%)`; }); const next = i < 2 ? at(t, i + 0.75, 0.3) : 0; const gone = at(t, 2.95, 0.35); e.style.opacity = (1 - 0.62 * next) * (1 - gone); }); });
    const mark = logo(s.el, 940, 540, 700, '#fff'); const order = [0, 1, 2];
    s.on((t) => {
      mark.heads.forEach((h, k) => { const i = order[k]; const [cx, cy] = HEADS[k].c; const [ux, uy] = mark.toUnit(...ends[i]); const p = inOut(at(t, 3 + i * 0.08, 0.85)); const pop = back(at(t, i + 0.12, 0.3)); const small = 0.32; const bend = Math.sin(p * Math.PI) * 46; h.setAttribute('transform', `translate(${mix(ux, cx, p) + bend} ${mix(uy, cy, p)}) scale(${mix(small, 1, p) * clamp(pop, 0, 2)}) translate(${-cx} ${-cy})`); });
      joinBodies(mark, t, 3.75);
      const z = Math.exp(into(at(t, 7.25, 0.75)) * Math.log(70)); const beat = t > 4 && t < 7.25 ? 0.03 * Math.exp(-((t - 4) % 1) * 5) : 0;
      mark.all.setAttribute('transform', `translate(${MIDDLE}) scale(${z * (1 + beat)}) translate(${MIDDLE.map((m) => -m)})`);
    });
    s.title(4.5, ['Introducing', 'the new TeamSinc', 'workspace'], { top: 1240, size: 112, until: 7.15 });
  });

  // 8 to 15: the camera follows one task through an automation
  const node = (id) => { const [x, y, w, h] = CANVAS.nodes.find((n) => n.id === id).r; return [x * 4, (y - 175) * 4, w * 4, h * 4]; };
  const edge = (a, b) => CANVAS.edges.find((e) => e.id.startsWith(`${a}|`) && e.id.endsWith(`|${b}`)).p.map(([x, y]) => [x * 4, (y - 175) * 4]);
  const way = [[edge('start', 's1'), 9.5, 0.7], [edge('s1', 's2'), 11, 0.8], [edge('s2', 's5'), 12.5, 0.8]];
  const along = (p, v) => { const f = v * (p.length - 1); const i = Math.min(p.length - 2, Math.floor(f)); return [0, 1].map((a) => mix(p[i][a], p[i + 1][a], f - i)); };
  const middle = (id) => { const [x, y, w, h] = node(id); return [x + w / 2, y + h / 2]; };
  const dotAt = (t) => { let spot = way[0][0][0]; for (const [p, from, len] of way) if (t >= from) spot = along(p, inOut(at(t, from, len))); return spot; };
  const cam = (t) => { let [x, y] = middle('start'); [['s1', 9.45], ['s2', 10.95], ['s5', 12.45]].forEach(([id, from]) => { const p = inOut(at(t, from, 0.9)); const m = middle(id); x = mix(x, m[0], p); y = mix(y, m[1], p); }); const far = inOut(at(t, 13.4, 0.9)); return [mix(x, 1290, far), mix(y, 1560, far), mix(0.84, 0.385, far)]; };
  const onScreen = (t, [x, y]) => { const [cx, cy, z] = cam(t); return [540 + (x - cx) * z, 1130 + (y - cy) * z]; };
  scene(7.3, 15.6, 'dark', (s) => {
    const hole = logo(s.el, 940, 540, 700, 'transparent').toStage(MIDDLE);
    s.on((t) => { const z = Math.exp(into(at(t, 7.25, 0.75)) * Math.log(70)); s.el.style.clipPath = t >= 8 ? 'none' : `circle(${50 * z}px at ${hole[0]}px ${hole[1]}px)`; });
    const board = add(s.el, 'abs', { left: 0, top: 0, width: '4008px', height: '3100px', transformOrigin: '0 0' }, '<img src="screens/canvas.webp" style="position:absolute;width:4008px">');
    const rings = [['start', 8.6], ['s1', 10.2], ['s2', 11.8], ['s5', 13.3]].map(([id, from]) => { const [x, y, w, h] = node(id); return [add(board, 'abs', { left: px(x), top: px(y), width: px(w), height: px(h), borderRadius: '64px', border: '9px solid #fff' }), from]; });
    const dot = add(board, 'abs', { width: '64px', height: '64px', margin: '-32px', borderRadius: '50%', background: '#fff', boxShadow: '0 0 60px 16px rgb(255 255 255 / 0.45)' });
    s.on((t) => { const [x, y, z] = cam(t); board.style.transform = `translate(${540 - x * z}px, ${1130 - y * z}px) scale(${z})`; board.style.opacity = at(t, 7.7, 0.4); rings.forEach(([e, from], i) => { const next = rings[i + 1]?.[1] ?? 99; e.style.opacity = t < from ? 0 : mix(1, 0.28, at(t, next - 0.5, 0.4)); e.style.transform = `scale(${mix(1.05, 1, out(at(t, from, 0.35)))})`; }); const [dx, dy] = dotAt(t); dot.style.left = px(dx); dot.style.top = px(dy); dot.style.opacity = at(t, 9.2, 0.15); });
    add(s.el, 'abs', { left: 0, right: 0, top: 0, height: '700px', background: 'linear-gradient(#000 74%, transparent)' });
    s.title(8.15, ['Draw the steps once.', 'They run themselves.']); s.sub(8.7, 'With conditions, waits and approvals', 440);
  });

  // 15 to 20: services. The scene opens from the dot, and its last button opens the next one
  const K = 912 / 366; const cardTop = (i) => 580 + i * 152;
  scene(14.6, 20.6, 'light', (s) => {
    const [x, y] = onScreen(14.6, dotAt(14.6)); s.circle(14.55, x, y, 0.55, 14);
    s.title(15, ['Works with the tools', 'you already use']); s.sub(15.4, 'And with MCP tools your admins allow<br>Available after account connection', 440);
    [['gmail', 326], ['calendar', 345], ['github', 456], ['mcp', 194], ['drive', 285]].forEach(([name, h], i) => { const e = cut(s.el, name, 366, h, { top: cardTop(i) }); s.rise(e, 15.5 + i * 0.75, { distance: 1500 }); });
  });

  // 20 to 27: the Copilot
  const task = { k: 2.95, top: 930, left: 84 };
  scene(19.7, 27.6, 'dark', (s) => {
    s.box(19.65, [84 + 21 * K, cardTop(4) + 229 * K, 62 * K, 37 * K], 12 * K);
    s.title(20.1, ['Say what you need.', 'Copilot does it.']); s.sub(20.5, 'It sees and does only what you may', 440);
    const ask = cut(s.el, 'ask', 370, 68, { top: 760, left: 78, card: false, radius: 0, k: 2.5 }); const paper = '#171717';
    const rows = [[16, 15, 282], [16, 35, 146]].map(([x, y, w]) => ({ x, w, e: cover(ask, 2.5, x, y, w + 6, 19, paper) })); const caret = add(ask, 'abs', { width: '5px', height: '48px', background: '#fff' });
    s.on((t) => {
      const typed = at(t, 20.9, 1.9) * (282 + 146); rows.forEach((r, i) => { const done = clamp(typed - (i ? 282 : 0), 0, r.w); r.e.style.left = px((r.x + done) * 2.5); r.e.style.width = px((r.w + 6 - done) * 2.5); });
      const second = typed > 282; caret.style.left = px((16 + (second ? typed - 282 : typed) + 1) * 2.5); caret.style.top = px((second ? 35 : 15) * 2.5); caret.style.opacity = t < 22.9 && (typed > 0 && typed < 428 || (t * 2) % 1 < 0.5) ? 1 : 0;
      const p = out(at(t, 20.3, 0.7)); const up = inOut(at(t, 23.25, 0.6)); const press = Math.sin(at(t, 23, 0.2) * Math.PI) * 0.02; move(ask, 0, mix(700, 0, p) - up * 150, 1 - press, p > 0 ? 1 - 0.45 * up : 0);
    });
    s.tap(78 + 347 * 2.5, 760 + 45 * 2.5, 23);
    const card = cut(s.el, 'task', 298, 201, { ...task, radius: 14 }); const shut = cover(card, 2.95, 2, 40, 294, 160, '#0a0a0a'); const done = cover(card, 2.95, 250, 10, 44, 24, '#0a0a0a');
    s.on((t) => { const p = out(at(t, 23.75, 0.7)); move(card, 0, mix(1100, 0, p), 1 + 0.02 * at(t, 24, 3), p > 0 ? 1 : 0); const o = inOut(at(t, 24, 0.9)); shut.style.top = px(mix(40, 199, o) * 2.95); shut.style.height = px(mix(160, 0, o) * 2.95); done.style.opacity = t < 25 ? 1 : 0; });
    s.tap(84 + 272 * 2.95, 930 + 22 * 2.95, 25);
  });

  // 27 to 31: knowledge
  scene(26.5, 31.6, 'light', (s) => {
    s.circle(26.5, 84 + 272 * 2.95, 930 + 22 * 2.95);
    s.title(27, ['Write it down once.', 'Find it every time.'], { until: 30.45 }); s.sub(27.4, 'Guides with versions, reviews and search', 440, 30.45);
    const list = cut(s.el, 'articles', 366, 193, { top: 590 }); s.on((t) => { const q = inOut(at(t, 30.4, 0.6)); move(list, 0, mix(1200, 0, out(at(t, 27.25, 0.75))) - 60 * inOut(at(t, 28.6, 0.7)) - 1900 * q, mix(1, 0.94, inOut(at(t, 28.6, 0.7))), t < 27.25 ? 0 : 1); });
    s.tap(84 + 90 * K, 590 + 25 * K, 28.3);
    const page = cut(s.el, 'article', 366, 487, { top: 660 }); s.rise(page, 28.6, { distance: 1400, until: 30.4 });
  });

  // 31 to 38: clients, and what they see themselves
  scene(30.6, 35.1, 'light', (s) => {
    s.on((t) => { s.el.style.background = t < 31.1 ? 'transparent' : '#fff'; });
    s.title(30.85, ['Look after', 'every client']); s.sub(31.2, 'Deals, notes and the next follow-up', 440);
    s.rise(cut(s.el, 'clients', 366, 193, { top: 590 }), 30.75, { distance: 1500, lift: 14 }); s.rise(cut(s.el, 'deals', 366, 278, { top: 1106 }), 31, { distance: 1500, lift: 26 });
  });
  const P = 912 / 358;
  scene(34.4, 38.6, 'dark', (s) => {
    s.circle(34.4, 540, 1500);
    s.title(34.9, ['Give them a portal', 'of their own']); s.sub(35.3, 'They see only what you share', 440);
    s.rise(cut(s.el, 'answer', 358, 197, { top: 590 }), 35, { distance: 1500 }); s.rise(cut(s.el, 'project', 358, 426, { top: 1126 }), 35.3, { distance: 1500, lift: 30 });
    s.tap(84 + 52 * P, 590 + 161 * P, 37.2);
  });

  // 38 to 42: joining. The button the client pressed opens the scene
  const J = 912 / 364; const tick = [84 + 34 * J, 560 + 460 * J];
  scene(37.45, 42.6, 'light', (s) => {
    s.box(37.4, [84 + 17 * P, 590 + 142 * P, 71 * P, 38 * P], 12 * P);
    s.title(38, ['A clear start for', 'new people']); s.sub(38.4, 'Mentor, equipment, access and first steps', 440);
    const states = [0, 1, 2, 3].map((i) => cut(s.el, `join${i}`, 364, 678, { top: 560, radius: 0, card: false })); const when = [0, 39.5, 40.3, 41.1];
    s.on((t) => { const p = out(at(t, 38.2, 0.75)); states.forEach((e, i) => move(e, 0, mix(1400, 0, p), 1, t >= 38.2 && t >= when[i] ? 1 : 0)); });
    [[260 - 25, 39.4], [401 - 25, 40.2], [460, 41]].forEach(([y, from]) => s.tap(tick[0], 560 + y * J, from));
  });

  // 42 to 46: learning
  const bar = [84, 580 + 161 * K, 324 * K, 6 * K];
  scene(41.5, 46.6, 'dark', (s) => {
    s.circle(41.5, ...tick);
    s.title(42, ['See which skills', 'the team needs']); s.sub(42.4, 'And who can help, or how to learn it', 440);
    const gap = cut(s.el, 'gap', 366, 178, { top: 760 }); s.rise(gap, 42.2, { until: 43.75, distance: 1300 }); s.tap(84 + 155 * K, 760 + 155 * K, 43.5);
    const path = cut(s.el, 'path', 366, 176, { top: 580, radius: 0, card: false }); s.rise(path, 43.95, { distance: 1500 }); const badge = cover(path, K, 254, 0, 112, 34, '#000'); const rest = cover(path, K, 0, 161, 324, 6, '#262626'); const count = cover(path, K, 330, 155, 36, 20, '#000');
    const steps = cut(s.el, 'steps', 366, 439, { top: 1060 }); s.rise(steps, 44.1, { distance: 1500 }); const ticks = [30, 127, 227, 318].map((y) => add(steps, 'abs', { left: px(16 * K), top: px((y - 13) * K), width: px(26 * K), height: px(26 * K), background: '#0a0a0a' }, `<div style="position:absolute;inset:${1 * K}px;border-radius:50%;border:${1.2 * K}px solid #6b6b6b"></div>`));
    s.on((t) => { const n = [44.6, 44.9, 45.2, 45.5].map((f) => at(t, f, 0.25)); ticks.forEach((e, i) => { e.style.opacity = 1 - n[i]; }); const p = n.reduce((a, b) => a + out(b), 0) / 4; rest.style.left = px(324 * p * K); rest.style.width = px(324 * (1 - p) * K); badge.style.opacity = count.style.opacity = p < 1 ? 1 : 0; });
  });

  // 46 to 50: expenses. The full bar of the path becomes the page
  const nov = [84 + 295 * K, 700 + 82 * K, 26 * K, 103 * K];
  scene(45.8, 50.6, 'light', (s) => {
    s.box(45.8, bar, 3 * K);
    s.title(46.2, ['From the receipt', 'to the money back']); s.sub(46.6, 'With approvals, budgets and reports', 440);
    ['train', 'hotel', 'domain', 'snacks'].forEach((n, i) => s.rise(cut(s.el, `row-${n}`, 364, 96, { top: 600 + i * 268, radius: 14 }), 46.4 + i * 0.3, { distance: 1300, until: 48 + i * 0.05 }));
    const chart = cut(s.el, 'chart', 366, 223, { top: 700 }); s.rise(chart, 48.3, { distance: 1500 });
    s.rise(cut(s.el, 'totals', 366, 193, { top: 1296 }), 48.5, { distance: 1500 }); const hide = [[266, 132, 28], [294, 66, 28], [322, 144, 30]].map(([x, y, w]) => ({ y, h: 184.6 - y, e: cover(chart, K, x, y, w, 184.6 - y, '#fafafa') })); s.on((t) => hide.forEach((b, i) => { b.e.style.height = px(b.h * (1 - out(at(t, 48.8 + i * 0.15, 0.7))) * K); }));
  });

  // 50 to 54: the overview for leaders
  scene(49.8, 54.3, 'dark', (s) => {
    s.box(49.8, nov, 3 * K);
    s.title(50.2, ['Know what needs', 'attention today'], { until: 53.75 }); s.sub(50.6, 'Every figure comes from your records', 440, 53.75);
    const list = cut(s.el, 'attention', 366, 402, { top: 590 }); const stops = [45, 104, 164, 224, 283, 343, 402];
    s.on((t) => { const p = out(at(t, 50.35, 0.7)); let h = 45; stops.slice(1).forEach((v, i) => { h += (v - stops[i]) * out(at(t, 50.6 + i * 0.25, 0.35)); }); list.style.height = px(h * K); const q = inOut(at(t, 52.4, 0.7)); move(list, 0, mix(1300, 0, p) - 70 * q - 1900 * inOut(at(t, 53.7, 0.6)), mix(1, 0.94, q), t < 50.35 ? 0 : 1); });
    s.rise(cut(s.el, 'projects', 366, 432, { top: 680 }), 52.4, { distance: 1400, until: 53.7 });
  });

  // 54 to 58: everything that was there before
  scene(54, 58.6, 'dark', (s) => {
    s.on((t) => { s.el.style.background = t < 54.4 ? 'transparent' : '#000'; });
    const wall = add(s.el, 'abs', { inset: 0 }); const w = 500; const k = w / 390; const columns = [['chat', 'room'], ['goals', 'plan']].map((names, c) => { const e = add(wall, 'abs', { left: px(30 + c * 520), top: 0, width: px(w), height: '10px' }); names.forEach((n, i) => cut(e, n, 390, 830, { left: 0, top: i * (830 * k + 20), k, radius: 26 })); return e; });
    s.on((t) => { const p = out(at(t, 54, 0.9)); const run = at(t, 54, 4.2); move(columns[0], 0, mix(2100, 640, p) - run * 420); move(columns[1], 0, mix(2500, 300, p) + run * 260 - 60); });
    add(s.el, 'abs', { left: 0, right: 0, top: 0, height: '760px', background: 'linear-gradient(#000 70%, transparent)' });
    s.title(54.2, ['Chats, meetings,', 'projects and goals', 'are all still here']);
  });

  // 58 to 64: the three people meet again
  scene(57.4, 64, 'light', (s) => {
    s.circle(57.4, 540, 960);
    const mark = logo(s.el, 760, 540, 720, '#000');
    s.on((t) => { mark.heads.forEach((h, i) => { const [cx, cy] = HEADS[i].c; const p = out(at(t, 57.75 + i * 0.12, 0.6)); const d = [cx - MIDDLE[0], cy - MIDDLE[1]].map((v) => v * mix(2.6, 0, p)); h.setAttribute('transform', `translate(${d})`); h.style.opacity = p > 0 ? 1 : 0; }); joinBodies(mark, t, 58); const beat = t > 58.4 ? 0.025 * Math.exp(-((t - 58) % 2) * 4) : 0; mark.all.setAttribute('transform', `translate(${MIDDLE}) scale(${1 + beat}) translate(${MIDDLE.map((m) => -m)})`); });
    const name = s.title(58.5, ['TeamSinc'], { top: 1110, size: 156 }); const line = s.sub(58.95, 'One workspace for the whole team', 1306); [name, line].forEach((e) => Object.assign(e.style, { left: 0, right: 0, textAlign: 'center' })); line.style.color = '#333'; line.style.fontSize = '54px';
    const address = add(s.el, 'abs', { left: '180px', width: '720px', top: '1450px', height: '124px', borderRadius: '62px', background: '#000', color: '#fff', font: '600 50px/124px Outfit', textAlign: 'center' }, 'team.sincommunity.in'); s.on((t) => { const p = at(t, 59.5, 0.5); move(address, 0, mix(60, 0, out(p)), mix(0.9, 1, out(p)), at(p, 0, 0.5)); });
    const by = s.sub(60, 'A product of SINC', 1622); Object.assign(by.style, { left: 0, right: 0, textAlign: 'center', fontSize: '40px' });
  });
}

window.render = (t) => { for (const s of scenes) { const shown = t >= s.start && t < s.end; s.el.style.display = shown ? 'block' : 'none'; if (shown) for (const run of s.parts) run(t); } };
await document.fonts.load('700 100px Outfit'); await document.fonts.load('600 50px Outfit'); await document.fonts.load('500 46px Outfit');
build();
await Promise.all([...document.images].map((i) => i.decode()));
window.render(0); window.ready = true;

// Opened by hand, it plays without sound. render.mjs asks for single frames instead.
if (!location.search.includes('frames')) { const zero = performance.now(); const play = () => { window.render(((performance.now() - zero) / 1000) % LENGTH); requestAnimationFrame(play); }; play(); }
