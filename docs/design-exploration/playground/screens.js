// Every screen besides Month and Add, for all four designs. The content is shared; each design passes a kit K:
//   id, nav(on), lead(o) = how a screen opens, bud(row) = one budget line, bal(row) = one account, year = 'spark' | 'table' on the phone.
const A2 = n => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '\u00a0€';
const sgn = n => (n > 0 ? '+' : n < 0 ? '−' : '') + eur(Math.abs(n));
const num = s => /\d/.test(s || '') ? +String(s).replace(/[^\d.-]/g, '') : null;
const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dLong = s => +s.slice(8) + ' ' + MON[+s.slice(5, 7) - 1], WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const M3 = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
let CHS = [];
const chart = s => `<div class="ch" data-i="${CHS.push(s) - 1}"></div>`;
const legend = l => `<p class="lg">${l.map(([c, t]) => `<span><i class="${c}"></i>${t}</span>`).join('')}</p>`;
const opts = (l, on, label = '') => `<div class="views v2" role="group" aria-label="${label || 'View'}">${l.map(t => `<button aria-pressed="${t === on}">${t}</button>`).join('')}</div>`;
const chips = (l, on) => `<div class="chips">${l.map(t => `<button class="chip" aria-pressed="${[].concat(on).includes(t)}">${t}</button>`).join('')}</div>`;
const btn = (t, c = '') => `<button class="btn ${c}">${t}</button>`;
const li = (n, v, s = '', c = '') => `<div class="li ${c}"><span class="n">${n}${s ? `<small>${s}</small>` : ''}</span><span class="v">${v}</span></div>`;
const tbl = (head, rows, c = '') => `<div class="tw" tabindex="0"><table class="t ${c}"><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr class="${r.c || ''}">${(r.r || r).map(x => `<td>${x}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const more = (t, s = '') => ui.fold(t, s);
// n of 12 columns on the computer
const sec = (t, body, { w = 12, note = '', act = '', c = '' } = {}) => `<section class="s w${w} pan ${c}">${t ? `<div class="sh"><h3>${t}</h3>${act}</div>` : ''}${note ? `<p class="soft">${note}</p>` : ''}${body}</section>`;

function drawChart(el, s) {
  const go = () => {
    const w = el.clientWidth; if (!w) return;
    const h = s.h || 190, n = s.labels.length, all = s.series.flatMap(x => x.data).filter(v => v != null);
    const st = s.type === 'stack', tot = i => s.series.filter(x => !x.line).reduce((a, x) => a + (x.data[i] || 0), 0);
    let mx = Math.max(...(st ? s.labels.map((_, i) => tot(i)) : all), ...(s.ref ? [s.ref[0]] : []), ...s.series.filter(x => x.line).flatMap(x => x.data).filter(Boolean)), mn = s.min || 0;
    const step = [1, 2, 2.5, 5, 10].map(k => k * 10 ** Math.floor(Math.log10((mx - mn) / 3))).find(k => (mx - mn) / k <= 4) || (mx - mn) / 3; mx = Math.ceil(mx / step) * step; mn = Math.floor(mn / step) * step;
    const lab = v => v >= 1000 ? (v / 1000).toLocaleString('en-US') + 'k' : v, L = 38, R = 6, T = 8, B = 22, x = i => L + (w - L - R) * (i + .5) / n, y = v => T + (h - T - B) * (1 - (v - mn) / (mx - mn)), slot = (w - L - R) / n;
    let o = '';
    for (let v = mn; v <= mx + 1e-6; v += step) o += `<line class="${v === mn ? 'base' : 'gridl'}" x1="${L}" x2="${w - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 7}" y="${y(v) + 4}" text-anchor="end">${lab(Math.round(v * 10) / 10)}</text>`;
    const ev = Math.ceil(n / Math.floor((w - L) / (s.lw || 30)));
    s.labels.forEach((l, i) => { if (i % ev === 0) o += `<text x="${x(i)}" y="${h - 5}" text-anchor="${i === n - 1 && slot < 20 ? 'end' : 'middle'}">${l}</text>`; });
    const bars = s.series.filter(k => !k.line), bw = st || bars.length === 1 ? Math.min(28, slot * .62) : Math.min(15, slot * .4);
    if (s.type !== 'line') s.labels.forEach((l, i) => { let base = 0; bars.forEach((k, j) => { const v = k.data[i]; if (!v) return;
      const X = st || bars.length === 1 ? x(i) - bw / 2 : x(i) + (j - bars.length / 2) * (bw + 1), y1 = y(base + v), y2 = y(base) - (st && base ? 1.5 : 0); o += `<rect class="${k.c}${k.hi && k.hi(v, i) ? ' hi' : ''}" x="${X.toFixed(1)}" y="${y1.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, y2 - y1).toFixed(1)}" rx="1.5"><title>${l} ${k.n}: ${eur(v)}</title></rect>`; if (st) base += v; }); });
    s.series.filter(k => k.line || s.type === 'line').forEach(k => { const p = k.data.map((v, i) => v == null ? null : [x(i), y(v)]).filter(Boolean); if (!p.length) return; const d = p.map(q => q.map(z => z.toFixed(1)).join()).join(' ');
      if (k.area) o += `<polygon class="ar" points="${p[0][0]},${y(mn)} ${d} ${p[p.length - 1][0]},${y(mn)}"/>`; o += `<polyline class="ln ${k.c}" points="${d}"/>`; const q = p[p.length - 1]; o += `<circle class="dt ${k.c}" cx="${q[0]}" cy="${q[1]}" r="4"/>`; });
    if (s.ref) o += `<line class="rf" x1="${L}" x2="${w - R}" y1="${y(s.ref[0])}" y2="${y(s.ref[0])}"/><text class="rt" x="${w - R}" y="${y(s.ref[0]) - 5}" text-anchor="end">${s.ref[1]}</text>`;
    el.innerHTML = `<svg width="${w}" height="${h}" role="img" aria-label="${s.alt}">${o}</svg>`;
  };
  new ResizeObserver(go).observe(el); go();
}
const spark = (d, lim) => { const m = Math.max(...d, 1); return `<svg class="sp" viewBox="0 0 88 22" aria-hidden="true">${d.map((v, i) => { const h = v ? Math.max(1.5, 21 * v / m) : 1; return `<rect class="${lim && v > lim ? 'ov' : ''}" x="${i * 8}" y="${22 - h}" width="6" height="${h}"/>`; }).join('')}</svg>`; };

function buildScreens(K) {
  const say = (plain, sentence) => K.id === 'c' ? sentence : plain;
  const page = (name, lead, body, c = '') => `${K.nav(name)}${K.lead({ name, ...lead })}<main class="gx ${c}">${body}</main>`.replace(/(\d) (€|MX\$)/g, '$1\u00a0$2');
  const wide = () => innerWidth >= 900;
  const dash = v => ui.views().replace(/aria-pressed="(true|false)">(\w+)/g, (_, a, n) => `aria-pressed="${n === v}">${n}`);
  const bv = v => opts(['Month', 'Year'], v), Y = '2026';
  // ---- numbers of the year
  const yt = W.yt[0], cf = W.yt[1], G = ['DISCRETIONARY', 'SEMI-DISCRETIONARY', 'FIXED'], lim = [470, 530, 295];
  const cells = r => r.slice(1).map(x => num(x.split(' €')[0]) || 0), yr = yt.slice(1).filter(r => r.length > 2), row = n => yr.find(r => r[0].toUpperCase() === n);
  const vac = cells(row('VACACIONES')), over = M3.slice(0, 11).map((_, i) => G.map((g, j) => cells(row(g))[i] - (j ? 0 : vac[i]) - lim[j]).map((d, j) => d > 0 ? [G[j][0] + G[j].slice(1).toLowerCase(), d] : 0).filter(Boolean));
  const inc = W.yc[0].sets[0].data, mor = W.yc[0].sets[1].data, spe = W.yc[0].sets[2].data, nw = W.yc[1].sets[0].data, cum = W.yc[2].sets;
  const D0 = { 'Comida Fuera': 180, 'Cafe / Antojos': 50, Fiesta: 90, Hobbies: 50, 'Ropa/Zapatos': 40, Otros: 60, Super: 420, Transporte: 80, Suscripciones: 30, 'House Expenses': 160, 'Fixed Expenses': 100, Gym: 35 };
  const cl = s => s.toLowerCase().replace(/(^|-)[a-z]/g, x => x.toUpperCase());
  const S = {};

  S.year = () => page('Dashboard', { ctl: dash('Year'), y: 1, num: '35.3%', cap: 'of 2026 income kept so far', sent: 'You have kept 35% of your income in 2026',
    stand: `That is <b>17,144 €</b> of 48,332 €, from January to November.`, kpi: [['Income', '48,332 €'], ['Expenses', '31,188 €', 'with mortgage'], ['Savings rate', '35.3%'], ['Kept', '17,144 €']], meter: [31188 / 48332 * 100, 0, '31,188 € spent', '48,332 € came in'] },
  sec(say('Income and expenses', 'July was the only month that ate nearly all its income'), legend([['c2', 'Cash income'], ['c1', 'Spending'], ['c3', 'Mortgage']]) + chart({ type: 'stack', labels: M3, h: 210, alt: 'Income against spending and mortgage per month', series: [{ n: 'Mortgage', c: 'c3', data: mor }, { n: 'Spending', c: 'c1', data: spe }, { n: 'Cash income', c: 'c2', line: 1, data: inc.map(v => v || null) }] }), { w: 7 }) +
  sec(say('Net worth', 'Net worth grew 35,875 € since January'), chart({ type: 'line', labels: M3.slice(0, 11), h: 236, min: 120000, alt: 'Net worth from January to November', series: [{ n: 'Net worth', c: 'c1', area: 1, data: nw }] }), { w: 5, note: '171,009 € now, 135,134 € in January. The scale starts at 120k.' }) +
  sec(say('Budget kept', `${over.slice(0, 10).filter(o => !o.length).length} of 10 finished months stayed inside every limit`), `<div class="ad">${M3.map((m, i) => { const o = i < 10 ? over[i] : null; return `<div class="${o && o.length ? 'ov' : o ? '' : 'na'}"><b>${m}</b><span>${!o ? (i === 10 ? 'open' : '—') : o.length ? '+' + o.reduce((s, x) => s + x[1], 0) + ' €' : 'kept'}</span></div>`; }).join('')}</div>`, { w: 7, note: 'A month is over when one of the three groups passes its limit.' }) +
  sec(say('Where income came from', 'Nearly all of it is salary'), li('Cash', '48,180 €', 'salary and other') + li('Interest', '152 €', 'paid to you') + li('Market', '—', 'on paper') + li('Your money earned', '14 € a month', 'about 0.3% a year on 55,071 €'), { w: 5 }) +
  sec(say('Categories', 'Where the year went'), yearCats(), { w: 12, c: 'yc', note: wide() || K.year === 'table' ? 'Spending without the mortgage.' : 'Each small bar is one month, January to November.' }) +
  sec(say('Running total', 'Income has pulled away from spending'), legend([['c2', 'Cash income'], ['c1', 'Spent, with mortgage']]) + chart({ type: 'line', labels: M3.slice(0, 11), h: 200, alt: 'Income and spending added up over the year', series: [{ n: 'Income', c: 'c2', data: cum[0].data }, { n: 'Spent', c: 'c1', data: cum[1].data }] }), { w: 5 }) +
  sec('Cash flow', cash(), { w: 7, c: 'yc' }));
  function yearCats() {
    if (!wide() && K.year === 'spark') return yr.filter(r => !/^Total/.test(r[0])).map(r => { const c = cells(r), t = c.reduce((a, b) => a + b, 0), g = G.includes(r[0]), nm = g ? cl(r[0]) : r[0]; return `<div class="ys ${g ? 'gr' : ''}"><span class="n">${nm}</span>${spark(c)}<span class="v">${eur(t)}<small>${eur(t / 11)} a month</small></span></div>`; }).join('') + `<div class="ys gr"><span class="n">Total</span>${spark(spe.slice(0, 11))}<span class="v">${eur(spe.reduce((a, b) => a + b, 0))}</span></div>` + more('Every month as a table');
    const short = v => v ? v.toLocaleString('en-US') : '—';
    return tbl(['€', ...M3.slice(0, 11), 'Year'], yr.map(r => { const g = G.indexOf(r[0]), c = cells(r), l = D0[r[0]]; return { c: g >= 0 || /^Total/.test(r[0]) ? 'gr' : '', r: [g >= 0 ? cl(r[0]) : /^Total/.test(r[0]) ? 'Total' : r[0], ...c.map(v => l && v > l ? `<b class="al">${short(v)}</b>` : short(v)), `<b>${short(c.reduce((a, b) => a + b, 0))}</b>`] }; }), 'yr') + '<p class="soft tn">Coloured amounts are over that category’s monthly guide.</p>';
  }
  function cash() {
    const kept = inc.map((v, i) => v - mor[i] - spe[i]).slice(0, 11), rate = cf[cf.length - 1].slice(1);
    if (!wide() && K.year === 'spark') return M3.slice(0, 11).map((m, i) => li(m, sgn(kept[i]), `${rate[i]} of income kept`)).reverse().join('');
    return tbl(['€', ...M3.slice(0, 11)], [['Cash income', ...inc.slice(0, 11).map(v => v.toLocaleString('en-US'))], ['Spending', ...spe.slice(0, 11).map(v => v.toLocaleString('en-US'))], ['Mortgage', ...mor.slice(0, 11).map(v => v.toLocaleString('en-US'))], { c: 'gr', r: ['Kept', ...kept.map(v => v.toLocaleString('en-US'))] }, ['Savings rate', ...rate.map(r => Math.round(parseFloat(r)) + '%')]], 'yr');
  }

  const inv = (n, v, put, gr, y) => `<div class="iv"><div class="li gr"><span class="n">${n}</span><span class="v">${v}</span></div>${li('Money put in', put) + li('Growth', gr) + li('This year', y) + li('Last 12 months', '—')}<div class="row2"><span class="soft">as of 15 November</span>${btn('Update value')}</div></div>`;
  S.wealth = () => page('Dashboard', { ctl: dash('Wealth'), y: 1, num: '55,071 €', cap: 'in savings and investments', sent: 'Your savings and investments stand at 55,071 €', stand: `Investments have grown <b>9,271 €</b> beyond the 34,450 € you put in.`,
    kpi: [['Money put in', '34,450 €', 'investments'], ['Growth', '9,271 €', 'investments'], ['Interest', '152 €', 'received in 2026']] },
  sec('Savings', li('Balance', '11,350 €') + li('Interest received in 2026', '152.24 €'), { w: 4 }) + sec('Investments', inv('Broker', '31,241 €', '24,100 €', '7,141 €', '+8.5%') + inv('Index Fund', '12,480 €', '10,350 €', '2,130 €', '+8.8%') + '<p class="soft">Tap one for 6 months, 3 years and per year.</p>', { w: 8, c: 'two' }) +
  sec(say('Broker: put in and value', 'The broker is worth 7,141 € more than you put in'), opts(['Broker', 'Index Fund'], 'Broker') + opts(['This year', 'All time'], 'This year') + legend([['c1', 'Value'], ['c2', 'Money put in']]) + chart({ type: 'line', labels: M3, h: 200, alt: 'Money put in and value of the broker account', series: [{ n: 'Money put in', c: 'c2', data: W.wc[0].sets[0].data }, { n: 'Value', c: 'c1', data: W.wc[0].sets[1].data }] }), { w: 6 }) +
  sec('Interest received, all accounts', chart({ type: 'bar', labels: M3, h: 150, alt: 'Interest received per month', series: [{ n: 'Interest', c: 'c1', data: W.wc[1].sets[0].data }] }), { w: 6, note: 'Paid in March, June and September.' }) +
  sec('Market change', '<p class="em">No market changes logged in 2026. They appear here after you use Update value.</p>', { w: 6 }) +
  sec('Broker at year end', ['2025|17,500 €|22,380 €|4,880 €|27.9%', '2026 so far|24,100 €|31,241 €|7,141 €|8.5%'].map(r => { const [y, p, v, g, x] = r.split('|'); return `<div class="iv"><div class="li gr"><span class="n">${y}</span><span class="v">${v}</span></div>${li('Money put in', p) + li('Growth', g) + li('Return', x)}</div>`; }).join(''), { w: 6 }));

  // ---- activity
  const amt = t => t.x ? `−${t.v.toLocaleString('en-US')} MX$` : t.k === 'Income' ? `<span class="in">+${eur(t.v)}</span>` : t.k === 'Transfer' ? eur(t.v) : '−' + eur(t.v);
  const txr = t => `<button class="tx">${t.k === 'Transfer' ? I.swap : catIc(t.c)}<span class="n">${t.c}<small>${[t.s, t.n, t.k === 'Transfer' ? 'Transfer' : t.a].filter(Boolean).join(' · ')}</small></span><span class="v">${amt(t)}</span></button>`;
  const day = s => `${WD[new Date(s + 'T12:00').getDay()]} ${+s.slice(8)}`;
  S.activity = () => {
    const days = [...new Set(W.tx.map(t => t.d))], cut = '2026-11-15';
    const list = l => l.map(d => { const r = W.tx.filter(t => t.d === d), s = r.filter(t => t.k === 'Expense' && !t.x).reduce((a, t) => a + t.v, 0); return `<div class="dy"><h4><span>${day(d)}</span><small>${s ? eur(s) + ' spent' : ''}</small></h4>${r.map(txr).join('')}</div>`; }).join('');
    const exp = W.exp.slice().reverse().map(t => `<div class="ex"><span class="n">${t.c}<small>${+t.d.slice(8)} Nov · ${t.n} · ${t.a}</small></span><span class="v">−${A2(t.v)}</span><span class="bt">${btn('Skip')}${btn('Confirm', 'pri')}</span></div>`).join('');
    const filt = `<div class="ff">${opts(['All', 'Income', 'Expenses', 'Transfers'], 'All')}<div class="sel2"><button class="sel">All accounts${I.down}</button><button class="sel">All categories${I.down}</button></div></div>`;
    return page('Activity', { ctl: '', m: 1, num: '1,609 €', cap: 'came in more than went out', sent: 'November is 1,609 € up so far', stand: '<b>4,120 €</b> came in and 2,511 € went out, mortgage included.', kpi: [['Net', '1,609 €'], ['Cash income', '4,120 €'], ['Spent', '1,071 €', K.id === 'd' ? '108 € of it after the bank files' : '2,511 € with mortgage']] },
      `<div class="s w4 sd">${sec('Expected', exp, { note: 'Not counted until you confirm.' })}</div><div class="s w8 lst">${sec('', filt, { c: 'fp' })}${K.id === 'd' ? sec('After the bank files', list(days.filter(d => d > cut)), { note: 'Typed since 15 November. Not in “left” until the files arrive.' }) + sec('In the bank files, to 15 November', list(days.filter(d => d <= cut))) : sec(say('Entries', 'Day by day'), list(days))}</div>`, 'act');
  };

  // ---- budget
  S.budget = () => { const cs = K.case && K.case(); const d = cs || { groups: D.groups.map(g => ({ ...g, cats: g.cats.map(c => [c[0], c[1], c[2]]) })), spent: D.spent };
    const left = 1295 - Math.round(d.spent), o = left < 0; return page('Budget', { ctl: bv('Month'), m: 1, cs, num: eur(Math.abs(left)), cap: o ? 'over a 1,295 € budget' : 'left of 1,295 €', alert: o, sent: cs ? cs.sent : `${eur(left)} of November’s budget is left`, stand: cs ? cs.stand : 'The first two groups carry the choices. Fixed bills are nearly all paid.',
      kpi: [[o ? 'Over' : 'Left', eur(Math.abs(left))], ['Spent', eur(d.spent)], ['Budget', '1,295 €', 'a month']], meter: [d.spent / 12.95, cs ? cs.tick : 60, `${eur(d.spent)} spent`, '1,295 €', o] },
    d.groups.map(g => { const df = Math.round(g.a) - g.b; return sec(g.name, `<div class="gt"><span>${eur(g.a)} of ${eur(g.b)}</span><b class="${df > 0 ? 'al' : ''}">${eur(Math.abs(df))} ${df > 0 ? 'over' : 'left'}</b></div>${ui.bar(g.a / g.b * 100, df > 0)}` + g.cats.filter(c => c[2]).map(c => K.bud(c, 'mo')).join('') + (g.key === 'disc' ? `<div class="li"><span class="n">Dates<small>no guide set</small></span><span class="v">${btn('Set')}</span></div>` : ''), { w: 4, c: 'bg k-' + g.key }); }).join('') +
    sec('Yearly budgets', K.bud(['Vacaciones', 1698, 1800], 'yr'), { w: 4, note: 'Checked on the year, not the month.' }) + sec('', more('How limits and guides work'), { w: 8, c: 'fp' })); };
  // parse the app's own Budget, Year figures
  const bys = (() => { const t = W.by.replace(/\u00a0/g, ' ').split('\n').map(s => s.trim()).filter(Boolean), o = []; let g; t.forEach((s, i) => { let m; if (G.includes(s)) o.push(g = { name: cl(s), key: ['disc', 'semi', 'fix'][G.indexOf(s)], head: [t[i + 1], t[i + 2], t[i + 3]], cats: [] }); else if (g && (m = (t[i + 2] || '').match(/^([\d,]+) € of ([\d,]+) €(?: to date · ([\d,]+))?/)) && /Forecast/.test(t[i + 3])) { const f = t[i + 3].match(/([\d,]+) € · plan ([\d,]+)/); g.cats.push([s.replace(/ ?yearly$/, ''), num(m[1]), num(m[2]), num(f[1]), num(f[2])]); } }); return o; })();
  S.budgetyear = () => page('Budget', { ctl: bv('Year'), y: 1, num: '277 €', cap: 'under plan by the end of the year, at this pace', sent: 'You are heading for 277 € under plan this year', stand: 'Spent <b>15,348 €</b> of the 16,045 € planned to November.', kpi: [['Forecast', '17,063 €', 'to year end'], ['Spent', '15,348 €'], ['Plan to date', '16,045 €']], meter: [15348 / 17340 * 100, 16045 / 17340 * 100, '15,348 € spent', 'year plan 17,340 €'] },
    bys.map(g => { const s = g.head[1].match(/([\d,]+) € spent of ([\d,]+)/), a = num(s[1]), b = num(s[2]), f = g.head[2].match(/([\d,]+) € · year plan ([\d,]+)/); const d = num(f[1]) - num(f[2]);
      return sec(g.name, `<div class="gt"><span>Forecast ${f[1]} € of ${f[2]} €</span><b class="${d > 0 ? 'al' : ''}">${eur(Math.abs(d))} ${d > 0 ? 'over' : 'under'}</b></div>${ui.bar(a / b * 100, a > b)}` + g.cats.map(c => { const e = c[3] - c[4]; return `<div class="by"><span class="n">${c[0]}<small>${c[1].toLocaleString('en-US')} of ${c[2].toLocaleString('en-US')} € ${c[0] === 'Vacaciones' ? 'for the year' : 'to date'}</small></span><span class="v">${eur(c[3])}<small class="${e > 0 ? 'al' : ''}">${e === 0 ? 'on plan' : eur(Math.abs(e)) + (e > 0 ? ' over' : ' under')}</small></span>${ui.bar(c[1] / c[2] * 100, e > 0)}</div>`; }).join(''), { w: 4, c: 'bg k-' + g.key }); }).join('') + sec('', more('How the forecast is made'), { c: 'fp' }));

  // ---- balances
  S.balances = c => { const L = W.bal[c === 'long' || c === 'many' ? c : 'base'], many = c === 'many', nwv = many ? 224189 : 171009, by = n => L.find(g => g.n === n).now;
    const g = b => { const ch = b.now - b.t[1]; return sec(b.n, (K.balh || '') + b.rows.map(K.bal).join(''), { w: 6, act: `<strong class="gtv">${A2(b.now).replace('-', '−')}</strong>`, c: 'bl' }); };
    const cash_ = by('Debit') + by('Credit cards');
    const eq = sec('Home', li('House', '412,000 €', 'value') + li('Mortgage', '−298,400 €', 'Lender Z · still owed') + li('Equity', '113,600 €', 'debt is 72% of the value', 'gr'), { w: 6, act: '<strong class="gtv">113,600 €</strong>' });
    const mx = sec('Pesos', li(c === 'long' ? 'Cuenta de ahorro familiar en pesos' : 'Pesos', '48,200.00 MX$', 'Banco X') + li('Peso Card', '−3,150.00 MX$', 'Banco X'), { w: 6, act: '<strong class="gtv">45,050.00 MX$</strong>', note: 'Not in net worth, never converted.' });
    return page('Balances', { ctl: '', num: eur(nwv), cap: 'net worth, 15 November 2026', eye: 1, sent: `You own ${eur(nwv)} after debts`, stand: 'Balances are from the bank files, as of <b>15 November</b>.', kpi: [['Net worth', eur(nwv), '15 November'], ['Cash', eur(cash_), 'debit less cards'], ['Savings', eur(by('Savings'))], ['Investments', eur(by('Investments'))]] },
      `<div class="s w6 cl">${L.slice(0, 3).map(g).join('')}</div><div class="s w6 cl">${L.slice(3).map(g).join('')}${eq}${mx}</div>`, 'bals'); };

  // ---- mortgage
  S.mortgage = () => { const h = W.mt[0], past = h.slice(1).filter(r => r.length === 5 && !/projected/i.test(r[0])), rows = past.slice(0, 11).reverse(), fut = h.slice(1).filter(r => r.length === 5).slice(11);
    const mr = r => `<div class="li"><span class="n">${r[0].replace(' now', '')}<small>interest ${r[1]}, principal ${r[2]}</small></span><span class="v">${r[4]}</span></div>`;
    return page('Mortgage', { ctl: '', num: '113,600 €', cap: 'of the house is yours', sent: 'You own 27.6% of your house', stand: 'At this pace you reach a 65% loan-to-value in <b>November 2030</b>.', kpi: [['Equity', '113,600 €'], ['House value', '412,000 €'], ['Still owed', '298,400 €'], ['Loan-to-value', '72.4%']], meter: [72.4, 65, '72.4% owed', 'target 65%, November 2030'] },
      sec(say('Last payment', 'November’s payment: 57% was interest'), li('Interest', '820.00 €', 'cost of borrowing') + li('Principal', '620.00 €', 'lowers the debt') + legend([['c2', 'Interest'], ['c1', 'Principal']]) + `<div class="spl"><i class="c2" style="flex:820"></i><i class="c1" style="flex:620"></i></div>`, { w: 6, note: 'November 2026, 1,440.00 €' }) +
      sec('2026 so far', li('Interest paid', '9,130.00 €') + li('Principal paid', '6,710.00 €') + li('Total payments', '15,840.00 €', '', 'gr'), { w: 6 }) +
      sec('Month by month', `<p class="soft ch0">What is still owed after each payment of 1,440.00 €</p>` + rows.slice(0, 6).map(mr).join('') + more('January to May') + `<h4 class="sub">Coming</h4>` + fut.slice(0, 3).map(mr).join('') + more('March to May 2027'), { w: 6 }) +
      `<div class="s w6 cl">` + sec('Rate', li('3.35%', '1,440.00 €', 'since February 2025'), { act: btn('Log change') }) + sec('House value', li('412,000 €', '+3.5%', 'since June 2026') + li('398,000 €', '', 'February 2025 to May 2026'), { act: btn('Log change') }) + '</div>'); };

  // ---- runway
  S.runway = () => { const rr = W.rt[0].slice(1), past = rr.filter(r => r.length === 6).slice(0, 10), i0 = rr.findIndex(r => /now/i.test(r[0])), fut = rr.slice(i0 + 1).filter(r => r.length === 6 && /\d/.test(r[1])), j = W.rc[0], n = 22, nn = v => v == null ? null : Math.max(0, v);
    const a = W.rc[1], hist = past.slice().reverse();
    return page('Runway', { ctl: opts(['Base', 'Cautious'], 'Base', 'Scenario'), num: '19', unit: 'months', cap: 'without a salary, until June 2028', sent: 'Without a salary, your money lasts until June 2028', stand: 'That is <b>19 months</b> at your target of 1,445 € plus the mortgage. No withdrawal is needed before March 2027.',
      kpi: [['Money lasts', '19 months', 'until June 2028'], ['Going out', '2,885 €', 'a month, with mortgage'], ['First withdrawal', 'March 2027']] },
    sec(say('Your money over time', 'Bank money first, then the investments'), legend([['c1', 'At target'], ['c2', 'At recent pace']]) + chart({ type: 'line', labels: j.labels.slice(0, n), h: 230, lw: 58, alt: 'Money left, month by month', series: [{ n: 'Recent pace', c: 'c2', data: j.sets[1].data.slice(0, n).map(nn) }, { n: 'At target', c: 'c1', area: 1, data: j.sets[0].data.slice(0, n).map(nn) }] }), { w: 8, note: 'Today: bank 14,174 €, investments 43,721 €, owed on cards 486 €.' }) +
    sec(say('What if', 'Try another monthly target'), `<div class="wi"><span>Spending a month, without mortgage</span><strong>1,445 €</strong><div class="sld"><i style="width:46%"></i><b style="left:46%"></b></div></div>` + li('Mortgage', '1,440 €', 'fixed') + li('Going out', '2,885 €', 'a month', 'gr'), { w: 4 }) +
    sec(say('At the pace you really spend', 'At your real pace it is about the same'), [['Last month', '1,289 €', '20 months', 'July 2028'], ['Last 3 months', '1,244 €', '20 months', 'July 2028'], ['Last 6 months', '1,472 €', '19 months', 'June 2028']].map(r => li(r[0], r[2], `${r[1]} a month, until ${r[3]}`)).join('') + '<p class="soft tn">Still to pay in November: about 745 €. The mortgage is paid.</p>', { w: 4 }) +
    sec('Spending against the target', legend([['c1', 'Spending'], ['c3', 'Mortgage']]) + chart({ type: 'stack', labels: a.labels.slice(0, 13), h: 200, lw: 46, alt: 'Spending and mortgage per month against the target', ref: [2885, ''], series: [{ n: 'Mortgage', c: 'c3', data: a.sets[0].data.slice(0, 13) }, { n: 'Spending', c: 'c1', data: a.sets[1].data.slice(0, 13) }] }), { w: 8, note: 'The dashed line is the target with mortgage, 2,885 €. From December on it is a forecast.' }) +
    sec('Coming up', fut.slice(0, 6).map(r => li(r[0], r[1] + ' €', [`${r[2]} + ${r[3]} out`, /\d/.test(r[4]) ? r[4] + ' €' : '', num(r[5]) ? 'withdraw ' + r[5] + ' €' : ''].filter(Boolean).join(' · '))).join('') + more('Every month to June 2028'), { w: 6, note: 'Money at the end of the month' }) +
    sec('What happened', hist.slice(0, 6).map(r => li(r[0], r[1] + ' €', `${r[2]} + ${r[3]} out · ${r[4].replace(/(\d+)$/, x => (+x).toLocaleString('en-US') + ' €')}`)).join('') + more('January to April'), { w: 6, note: 'Money at the end of the month' })); };

  // ---- inbox
  S.inbox = () => { const c = (t, d, why, sug, b, ns) => `<div class="rv"><h4><span>${t}</span>${ns ? '<em class="tag">Not sure</em>' : ''}<small>${d}</small></h4><p>${why}</p><p class="sg">${sug}</p><div class="bt3">${btn('Accept', 'pri')}${b.map(x => btn(x)).join('')}</div></div>`;
    return page('Inbox', { ctl: '', num: '15', cap: 'suggestions to review', sent: '15 suggestions are waiting for you', stand: 'Nothing changes until you accept.', kpi: [['To review', '15'], ['Matched', '6'], ['Files', '2']] },
      `<div class="s w8 lst">` + sec('Review, October 2026', c('Amount differs', '28 Oct', 'The bank says 431.17 €. Your entry says 400.00 €.', 'Change 400.00 € to <b>431.17 €</b> and link the bank line.', ['Edit', 'Dismiss']) +
        c('Date differs', '1 Oct', 'Same amount, but your entry is dated 9 October.', 'Change the date to <b>1 October</b> and link the bank line.', ['Edit', 'Dismiss']) +
        c('Credit card payment', '11 Oct', 'This settles your credit card, so it is a transfer, not spending.', 'Add a transfer of <b>52.30 €</b> from Current to Card.', ['Edit', 'Dismiss']) +
        c('In the bank, not in the app', '12 Oct', 'Nothing is learned for this payee yet, so check the category.', 'Add an expense of <b>18.00 €</b> in Otros, PARKING CITY.', ['Edit', 'Dismiss'], 1) +
        c('Possible duplicate', '22 Oct', 'Two entries for one bank line.', 'Delete the expense Cafe / Antojos of <b>9.90 €</b>.', ['Keep both']) + more('10 more suggestions'), { act: btn('Reconcile') }) + `</div><div class="s w4 cl">` +
      sec('Balance check', li('Current', btn('Set'), 'needs an opening balance') + li('Holiday pot', btn('Set'), 'needs an opening balance'), { note: 'October 2026' }) + sec('Files', more('Upload', 'Choose files') + more('Matched', '6 lines') + more('Uploaded files', '2')) + '</div>'); };

  // ---- settings
  S.settings = () => { const sw = (t, s, on) => `<div class="li"><span class="n">${t}<small>${s}</small></span><button class="sw" role="switch" aria-checked="${on}" aria-label="${t}"><i></i></button></div>`;
    return page('Settings', { ctl: '', plain: 1 }, sec('Appearance', opts(['Auto', 'Light', 'Dark'], 'Auto') + sw('Show Runway', 'Hiding it loses nothing', true) + sw('Show accounts I manage for others', 'Never counted in your totals', false), { w: 6 }) +
      sec('Accounts', more('All accounts', '11') + more('Learned rules', '2'), { w: 6 }) +
      sec('Recurring', [['Gym', '−32.90 €', 'Monthly, day 6 · Debit'], ['House Expenses', '−318.00 €', 'Yearly, 4 December · Home insurance'], ['House Expenses', '−186.00 €', 'Yearly, 15 February · Water board tax'], ['Suscripciones', '−13.99 €', 'Monthly, day 28 · Music'], ['Transporte', '−64.00 €', 'Monthly, day 30 · Travel card']].map(r => li(r[0], r[1], r[2])).join(''), { w: 6, act: btn('New rule') }) +
      sec('Mortgage and property', more('Split mortgage payments', 'Off') + more('House value', '412,000 €') + more('Still owed', '298,400 €'), { w: 6 }) +
      sec('Import', li('OneDrive', btn('Connect'), 'not connected') + li('CSV file', btn('Choose file'), 'duplicates are skipped') + more('Import history', '1'), { w: 6 }) +
      sec('Security', li('Signed in', btn('Sign out'), 'owner@example.test') + li('Test passkey', btn('Remove'), 'added 1 January 2026') + `<div class="row2">${btn('Add a passkey on this device')}</div>`, { w: 6 })); };

  // ---- sheets over another screen
  const kp_ = `<div class="keys">${['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'].map(k => `<button ${k === '⌫' ? 'aria-label="Delete digit"' : ''}>${k}</button>`).join('')}</div>`;
  const over_ = (behind, inner, c = '') => `<div class="beh" inert>${behind}</div><div class="scrim"></div><div class="sheet ${c}" role="dialog" aria-modal="true">${inner}</div>`;
  const acc = { base: ['Debit', 'Second Debit', 'Card', 'Peso Card MXN', 'More'], long: ['Joint household current account (everyday payments)', 'International Rewards Credit Card Platinum', 'Second Debit', 'More'], many: ['Debit', 'Card', 'Second Debit', 'Travel Debit', 'Card Two', 'More, 17 accounts'] };
  const sheet = (t, v, on, dates, d, foot, c, cat) => `<div class="hd"><h3>${t}</h3><button class="x" aria-label="Close">${svg('<path d="M6 6l12 12M18 6L6 18"/>')}</button></div><p class="amt">${v}</p>${cat ? `<div class="fl"><span>Category</span><button class="sel">${cat}${I.down}</button></div>` : ''}
    <div class="fl"><span>Account</span>${chips(acc[c] || acc.base, on)}</div><div class="fl"><span>Date</span>${chips(dates, d)}</div><div class="fl"><span>Note</span><button class="sel note">Optional</button></div>${kp_}<div class="ft">${foot}</div>`;
  S.entry = c => over_(S.addv ? S.addv() : '', sheet('Comida Fuera', '24.50 €', c === 'long' ? acc.long[1] : 'Card', ['Today', 'Yesterday', 'Other day'], 'Today', btn('Save 24.50 €', 'pri big'), c));
  S.edit = () => over_(S.activity(), sheet('Edit entry', '3.46 €', 'Card', ['Today', 'Yesterday', '11 Nov 2026'], '11 Nov 2026', btn('Delete', 'del') + btn('Save 3.46 €', 'pri big'), 'base', 'Cafe / Antojos'));
  S.more = () => over_((S.dashv || S.year)(), `<div class="hd"><h3>More</h3><button class="x" aria-label="Close">${svg('<path d="M6 6l12 12M18 6L6 18"/>')}</button></div>${[['Balances', 'Net worth 171,009 €'], ['Mortgage', '298,400 € still owed'], ['Runway', '19 months'], ['Inbox', '15 to review'], ['Settings', '']].map(([n, s]) => `<button class="mi">${navIc(n)}<span>${n}</span><small>${s}</small>${I.next}</button>`).join('')}`, 'mo');
  return S;
}
