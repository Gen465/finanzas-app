// Shared by the three concepts: formatting, icons, the spending chart, screen and theme. Looks live in each concept's own CSS.
const eur = n => Math.round(n).toLocaleString('en-US') + '\u00a0€';
const pct = n => Math.round(n) + '%';
const svg = (body, cls = 'ic') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const catIc = c => svg(CAT_ICONS[c.toLowerCase()] || CAT_ICONS.otros);
const NAV_IC = {
  Add: '<path d="M12 5v14M5 12h14"/>', Dashboard: '<path d="M4 20V11M10 20V4M16 20v-6M21 20H3"/>',
  Activity: '<path d="M8 6h12M8 12h12M8 18h12"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>',
  Budget: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.2"/><path d="M12 12h.01"/>',
  Balances: '<path d="M4 7.500h14.500A1.500 1.5 0 0 1 20 9v9a1.500 1.5 0 0 1-1.5 1.500h-13A1.500 1.5 0 0 1 4 18V6.500A1.500 1.5 0 0 1 5.5 5H17"/><path d="M16 13.500h.01"/>',
  Mortgage: '<path d="M3.500 11.500L12 4l8.500 7.5"/><path d="M6 10v10h12V10"/><path d="M10 20v-5.500h4V20"/>',
  Runway: '<path d="M4 19h16M5 5v14"/><path d="M5 7c5 0 7 9 15 9"/>',
  Inbox: '<path d="M4 13l2.500-8h11L20 13v6H4z"/><path d="M4 13h4.500l1 2.500h5l1-2.500H20"/>',
  Settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  More: '<path stroke-width="2.6" d="M6 12h.01M12 12h.01M18 12h.01"/>',
};
const navIc = n => svg(NAV_IC[n]);
const I = { prev: svg('<path d="M14.500 6l-6 6 6 6"/>'), next: svg('<path d="M9.500 6l6 6-6 6"/>'), down: svg('<path d="M7 10l5 5 5-5"/>'),
  eye: svg('<path d="M2.500 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>'),
  swap: svg('<path d="M4 9h15l-4-4M20 15H5l4 4"/>') };
// Same controls everywhere; each concept styles them
const ui = {
  views: () => `<div class="views" role="group" aria-label="View"><button aria-pressed="true">Month</button><button aria-pressed="false">Year</button><button aria-pressed="false">Wealth</button></div>`,
  month: () => `<div class="month"><button aria-label="Previous month">${I.prev}</button><h2>${D.month}</h2><button aria-label="Next month">${I.next}</button></div>`,
  year: () => `<button class="year">${D.year}${I.down}</button>`,
  conn: () => `<span class="conn" title="Connected"><i></i><span>Connected</span></span>`,
  eye: () => `<button class="eye" aria-label="Hide balances">${I.eye}</button>`,
  seg: () => `<div class="seg" role="group" aria-label="Type"><button aria-pressed="true">Expenses</button><button aria-pressed="false">Income</button></div>`,
  // budget bar: fill = spent, tick = today
  bar: (v, over, day) => `<span class="bar${over ? ' over' : ''}"><i style="width:${Math.min(v, 100)}%"></i>${day ? `<b style="left:${D.day / D.days * 100}%"></b>` : ''}</span>`,
  fold: (t, s) => `<button class="fold"><span>${t}</span><span class="s">${s}</span>${I.next}</button>`,
};
// Running total against budget on ONE scale; daily amounts in their own strip below.
function spendChart(el, o) {
  const draw = () => {
    const W = el.clientWidth; if (!W) return;
    const H = o.h, S = o.strip, L = o.left, R = o.right, T = 22, B = 22, mx = Math.max(1400, D.spent * 1.08), n = D.days;
    const x = d => L + (W - L - R) * (d - .5) / n, y = v => T + (H - T) * (1 - v / mx);
    let c = 0; const cum = D.daily.map(v => c += v);
    const pts = cum.map((v, i) => `${x(i + 1).toFixed(1)},${y(v).toFixed(1)}`), last = [x(D.day), y(cum[D.day - 1])];
    const dm = Math.max(...D.daily), y0 = H + 14 + S, bw = Math.max(3, (W - L - R) / n - 3), hi = D.daily.indexOf(dm);
    const t = (X, Y, s, k = '', a = 'start') => `<text x="${X.toFixed(1)}" y="${Y.toFixed(1)}" class="${k}" text-anchor="${a}">${s}</text>`;
    el.innerHTML = `<svg width="${W}" height="${y0 + B}" role="img" aria-label="Running total ${eur(D.spent)} on day ${D.day}, budget ${eur(D.budget)}">` +
      (o.ticks || []).map(v => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>` + t(L - 8, y(v) + 4, v.toLocaleString('en-US'), 'ax', 'end')).join('') +
      `<line class="base" x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}"/>` +
      `<line class="bud" x1="${L}" x2="${W - R}" y1="${y(D.budget)}" y2="${y(D.budget)}"/>` + t(L + 2, y(D.budget) - 7, `Budget ${eur(D.budget)}`, 'budt') +
      `<line class="now" x1="${last[0]}" x2="${last[0]}" y1="${last[1]}" y2="${y0}"/>` +
      `<polygon class="area" points="${x(1)},${y(0)} ${pts.join(' ')} ${last[0]},${y(0)}"/><line class="pace" x1="${x(1)}" y1="${y(D.budget / n)}" x2="${x(n)}" y2="${y(D.budget)}"/><polyline class="cum" points="${pts.join(' ')}"/>` +
      `<circle class="dot" cx="${last[0]}" cy="${last[1]}" r="4.500"/>` + t(last[0] - 9, last[1] - 5, `${eur(D.spent)}`, 'big', 'end') +
      t(x(23.5), y(D.budget * 23.5 / n) + 20, 'even pace', 'pacet') +
      D.daily.map((v, i) => `<rect class="day${i === hi ? ' hi' : ''}" x="${(x(i + 1) - bw / 2).toFixed(1)}" y="${(y0 - S * v / dm).toFixed(1)}" width="${bw.toFixed(1)}" height="${(S * v / dm).toFixed(1)}" rx="${o.rx || 0}"><title>${i + 1} ${D.monthShort}: ${eur(v)}</title></rect>`).join('') +
      `<line class="base" x1="${L}" x2="${W - R}" y1="${y0}" y2="${y0}"/>` +
      (D.day < 21 ? t(last[0] + 9, y0 - 24, 'spent per day', 'pacet') + t(last[0] + 9, y0 - 8, `most: ${eur(dm)}`, 'pacet') : '') +
      [1, 6, 12, 24, 30].filter(d => Math.abs(d - D.day) > 3).concat(D.day).map(d => t(x(d), y0 + 17, d === D.day ? (d === n ? n : 'day ' + d) : d, d === D.day ? 'ax today' : 'ax', 'middle')).join('') + '</svg>';
  };
  new ResizeObserver(draw).observe(el); draw();
}
// #<screen>[.<case>]-<theme>[-live], such as #dashboard-light, #balances.many-dark. "live" = one design used like the app:
// its menu opens the screens, and swiping (or dragging, or the arrow keys) goes to the next one. Moving around is all it does.
const FLOW = ['add', 'dashboard', 'year', 'wealth', 'activity', 'budget', 'budgetyear', 'balances', 'mortgage', 'runway', 'inbox', 'settings'];
function start(screens) {
  const body = document.body, app = document.getElementById('app'); let live = false, now = 'dashboard';
  const tell = () => parent !== window && parent.postMessage({ concept: body.dataset.concept, screen: live ? now : null, h: document.querySelector('.sheet') ? 0 : Math.ceil(document.querySelector('main').getBoundingClientRect().bottom + scrollY) }, '*');
  const show = (s, cs) => {
    now = s; body.dataset.screen = s;
    CHS = []; app.innerHTML = (screens[s] || screens.dashboard)(cs);
    document.querySelectorAll('.ch').forEach(e => drawChart(e, CHS[e.dataset.i]));
    const c = document.getElementById('chart'); if (c) spendChart(c, screens.chart(innerWidth));
    const on = document.querySelector('nav [aria-current]'), n = on && on.closest('nav'); if (n && n.scrollWidth > n.clientWidth) n.scrollLeft = on.offsetLeft - 100;
    scrollTo(0, 0); tell();
  };
  const go = () => {
    const [sc, th, lv] = (location.hash.slice(1) || 'dashboard-light').split('-'), [s, cs] = sc.split('.');
    document.documentElement.dataset.theme = th === 'dark' ? 'dark' : 'light';
    live = lv === 'live'; body.classList.toggle('live', live); show(s, cs);
  };
  // --- live
  const parts = () => [...app.children].filter(e => e.tagName !== 'NAV' && !e.matches('.scrim,.sheet')), calm = matchMedia('(prefers-reduced-motion: reduce)');
  const move = (s, dir = 0) => { show(s); if (dir && !calm.matches) parts().forEach(e => e.animate([{ transform: `translateX(${dir * 56}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' })); };
  const step = d => { const s = FLOW[FLOW.indexOf(now) + d]; if (s) move(s, d); return !!s; };
  const close = () => app.querySelectorAll('.scrim,.sheet').forEach(e => e.remove());
  const open = (s, title) => { // the sheet alone, over the screen you are on
    const keep = { ...body.dataset }, t = document.createElement('template'); t.innerHTML = screens[s]('');
    for (const k in body.dataset) if (!(k in keep)) delete body.dataset[k]; Object.assign(body.dataset, keep);
    close(); app.append(...t.content.querySelectorAll('.scrim,.sheet'));
    if (title) app.querySelector('.sheet h3').textContent = title; app.querySelector('.sheet .x').focus({ preventScroll: true });
  };
  const sub = { Month: ['dashboard', 'budget'], Year: ['year', 'budgetyear'], Wealth: ['wealth'] };
  addEventListener('click', e => {
    if (!live) return; const b = e.target.closest('button'), t = b && (b.querySelector('span') || b).textContent.trim();
    if (e.target.closest('.scrim') || (b && b.matches('.x,.ft .btn'))) return close(); if (!b) return;
    if (b.closest('nav') || b.matches('.mi')) { const s = (b.getAttribute('aria-label') || t).toLowerCase(); return s === 'more' ? open('more') : move(s); }
    if (b.matches('.cat')) return open('entry', b.querySelector(':scope > span:not(.t)').textContent);
    if (b.matches('.tx')) return open('edit');
    if (b.closest('.views') && sub[t]) { const bud = now.startsWith('budget'), s = sub[t][bud ? 1 : 0]; if (s && (bud || ['dashboard', 'year', 'wealth'].includes(now))) move(s); }
  });
  let p = null; const drag = x => parts().forEach(e => e.style.transform = x ? `translateX(${x}px)` : '');
  addEventListener('pointerdown', e => { p = live && e.isPrimary && !e.button && !app.querySelector('.sheet') && !scrollsX(e.target) ? { x: e.clientX, y: e.clientY, d: 0 } : null; });
  const scrollsX = el => { for (; el && el !== body; el = el.parentElement) if (el.scrollWidth > el.clientWidth + 12 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true; return false; };
  addEventListener('pointermove', e => { if (!p) return; const dx = e.clientX - p.x, dy = e.clientY - p.y; if (!p.on) { if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) return void (p = null); if (Math.abs(dx) < 10) return; p.on = true; }
    const end = !FLOW[FLOW.indexOf(now) + (dx < 0 ? 1 : -1)]; p.d = dx; drag(dx * (end ? .15 : .6)); });
  const drop = ok => { if (!p) return; const q = p; p = null; if (!q.on) return; drag(0); block = true; setTimeout(() => block = false, 60); if (ok && Math.abs(q.d) > 50) step(q.d < 0 ? 1 : -1); };
  let block = false; addEventListener('click', e => { if (block) { e.stopImmediatePropagation(); e.preventDefault(); block = false; } }, true);
  addEventListener('pointerup', () => drop(true)); addEventListener('pointercancel', () => drop(false));
  const key = k => k === 'ArrowRight' ? step(1) : k === 'ArrowLeft' ? step(-1) : k === 'Escape' && close();
  addEventListener('keydown', e => { if (live && (e.key === 'Escape' || !app.querySelector('.sheet'))) key(e.key); });
  addEventListener('message', e => { if (live && e.source === parent && e.data && e.data.key) { if (e.data.key !== 'Escape' && app.querySelector('.sheet')) close(); key(e.data.key); } });
  addEventListener('hashchange', go); addEventListener('resize', tell); go();
  document.fonts.ready.then(tell);
}
