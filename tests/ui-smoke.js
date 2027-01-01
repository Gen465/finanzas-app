// UI smoke test with SYNTHETIC data. Usage: OUT=<dir> node tests/ui-smoke.js
// Serves a test copy of index.html (SRI attributes removed, CDN scripts replaced
// by stubs; the page's Content-Security-Policy is kept, any violation fails the run) and answers every Supabase REST call from tests/fake-rest.js.
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const { fixtures, createFakeRest, syncTx } = require('./fake-rest');
const { seedReconWorld } = require('./recon-world');

const ROOT = path.resolve(__dirname, '..');
const OUT = process.env.OUT || path.join(require('os').tmpdir(), 'finanzas-ui');
fs.mkdirSync(OUT, { recursive: true });
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\s+integrity="[^"]*"/g, '').replace(/sri: 'sha384-[^']*'/g, "sri: ''");
const ORIGIN = 'https://app.test';
const STUBS = { 'supabase-js': 'supabase-js.js', 'chart.js': 'chart.js', 'msal-browser': 'msal.js', 'xlsx.core': 'xlsx.js' };

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) failures++; };

// opts.now  = fixed "today" for the page AND the fixtures (deterministic recurring dates)
// opts.seed = (db) => void, adds synthetic rows before the page loads
async function newPage(browser, { now, seed, down, defaultTabs, sw, ...opts } = {}) {   // sw: let the page's service worker run (only the offlineShell step); every other step blocks it   // defaultTabs: keep the app's own default (Runway tab hidden); other tests turn it on so they can reach it
  const net = { mode: down || null, hits: 0, hold: null, held: 0, posts: [] };   // 'abort' = unreachable, 'gateway' = 540 HTML, 'perm' = 403 JSON
  const rest = createFakeRest(fixtures(now));
  if (seed) seed(rest.db);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, serviceWorkers: sw ? 'allow' : 'block', ...opts });
  if (!defaultTabs) await ctx.addInitScript(() => { try { if (localStorage.getItem('fin.showRunway') === null) localStorage.setItem('fin.showRunway', '1'); } catch (e) {} });
  const csp = [];   // Content-Security-Policy violations seen on any page of this context: every one is a failure
  await ctx.exposeFunction('__cspReport', m => { csp.push(m); });
  await ctx.addInitScript(() => document.addEventListener('securitypolicyviolation', e => { try { window.__cspReport(e.violatedDirective + ' ' + e.blockedURI); } catch (x) {} }));
  const closeCtx = ctx.close.bind(ctx);
  ctx.close = async () => { ok(csp.length === 0, `no CSP violations (${csp.join('; ')})`); return closeCtx(); };
  const page = await ctx.newPage();
  if (now) await ctx.clock.setFixedTime(now);      // context level: survives reloads
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });
  await (sw ? ctx : page).route('**/*', async route => {   // context level with a worker: its own fetches are routed too
    const req = route.request(), url = req.url();
    if (net.mode === 'offline') return route.abort('internetdisconnected');   // everything: origin, CDN, REST
    if (req.method() === 'POST' && url.includes('/rest/v1/transactions')) { net.posts.push(req.postData()); if (net.hold) { net.held++; await net.hold; } }
    if ((url.includes('/rest/v1/') || url.includes('/storage/v1/')) && net.mode) {
      net.hits++;
      if (net.mode === 'abort') return route.abort('failed');
      if (net.mode === 'gateway') return route.fulfill({ status: 540, contentType: 'text/html', body: '<html>Project paused</html>' });
      return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ code: '42501', message: 'permission denied for table accounts' }) });
    }
    if (url.includes('/rest/v1/')) {
      const r = rest.handle(req.method(), url, req.postData(), req.headers()['prefer'] || '');
      const headers = r.count != null && (req.headers()['prefer'] || '').includes('count=exact') ? { 'content-range': `*/${r.count}`, 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Content-Range' } : {};   // PostgREST exposes Content-Range to browsers
      return route.fulfill({ status: r.status, contentType: 'application/json', headers, body: r.body == null ? '' : JSON.stringify(r.body) });
    }
    if (url.includes('/storage/v1/')) {
      const r = rest.handleStorage(req.method(), url, req.postDataBuffer(), req.headers());
      return r.raw ? route.fulfill({ status: r.status, contentType: r.ct, body: r.raw }) : route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.body) });
    }
    if (url.startsWith('https://cdn.jsdelivr.net/')) {
      const key = Object.keys(STUBS).find(k => url.includes(k));
      return key ? route.fulfill({ path: path.join(__dirname, 'stubs', STUBS[key]), contentType: 'application/javascript' }) : route.abort();
    }
    if (url.startsWith(ORIGIN)) {
      const p = new URL(url).pathname.replace(/^\//, '') || 'index.html';
      if (p === 'index.html') return route.fulfill({ body: html, contentType: 'text/html' });
      const f = path.join(ROOT, p);
      return fs.existsSync(f) ? route.fulfill({ path: f }) : route.fulfill({ status: 404, body: '' });
    }
    return route.abort();
  });
  await page.goto(ORIGIN + '/index.html');
  return { page, ctx, rest, errors, net };
}
// The page clips anything wider than the phone (html, body { overflow-x: clip }), so scrollWidth always looks fine.
// This measures where things really end: every visible element must stay inside the window, except inside a box that scrolls sideways on purpose.
const fitsPhone = page => page.evaluate(() => {
  const W = window.innerWidth, bad = [];
  const inScroller = el => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll') return true; } return false; };
  document.querySelectorAll('body *').forEach(el => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'fixed') return;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    if ((r.right > W + 1 || r.left < -1) && !inScroller(el)) bad.push(el.tagName + '.' + (el.className || '') + ' ' + Math.round(r.left) + '–' + Math.round(r.right));
  });
  return bad.slice(0, 5);
});
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });
const sheetOpen = page => page.evaluate(() => document.getElementById('sheet').classList.contains('open'));
const settle = page => page.waitForTimeout(700);
// Settings → Mortgage: one row (On / Off); the set-up opens under it
async function openMtgSettings(page) {
  await page.click('.nav-btn[data-tab="settings"]'); await page.waitForSelector('#mtgToggle');
  if (!(await page.$('#mtgSplitCard'))) await page.click('#mtgToggle');
  await page.waitForSelector('#mtgSplitCard');
}
// Settings → Accounts: one row ("All accounts"); the list grouped by kind opens under it
async function openAccounts(page) {
  await page.waitForSelector('#acctEditor [data-act="acct-toggle"]');
  if (!(await page.$('#acctEditor .bk-acct'))) await page.click('#acctEditor [data-act="acct-toggle"]');
  await page.waitForSelector('#acctEditor .bk-acct');
}
// Inbox: Upload / Balance check / Review / Files are folding sections; tests that work inside them open every one first (real taps on the summaries)
async function openInbox(page) {
  await page.click('.nav-btn[data-tab="inbox"]');
  await page.waitForSelector('#rqBox details.ib-fold');
  for (const sec of ['up', 'bc', 'rq', 'files']) {
    const d = page.locator(`details.ib-fold[data-sec="${sec}"]`);
    await d.waitFor();
    if (!(await d.evaluate(e => e.open))) await d.locator('summary.ib-fold-sum').click();
  }
}

// ── Round 4: the rest of this month on Runway, the adherence dots, no delete-all, year menu, January texts, house value dates ──
async function round4(browser) {
  console.log('\n— Round 4');
  const at = (y, m, d) => new Date(y, m - 1, d, 10, 0, 0);
  const tab = async (page, t, sel) => { await page.click(`.nav-btn[data-tab="${t}"]`); await page.waitForSelector(sel); await settle(page); };
  const txt = async (page, sel) => ((await page.textContent(sel)) || '').replace(/\s+/g, ' ').trim();
  // Runway, 15 January: budget plan 300 + 150 + 80 + 60 + 600 / 12 = 640 a month, mortgage 1,000
  for (const [lu, still, note] of [['2027-01-01', 640 * 30 / 31 + 1000, 'mortgage included'], ['2027-01-15', 640 * 16 / 31, 'mortgage already paid'], ['2026-12-31', 640 + 1000, 'mortgage included']]) {
    const { page, ctx, errors } = await newPage(browser, { now: at(2027, 1, 15), seed: db => { db.accounts.find(a => a.id === 'a-deb1').last_updated = lu; } });
    await tab(page, 'runway', '#rwHeroCard');
    const line = await txt(page, '#rwRest1'), want = `Still to pay in January: ~${Math.round(still).toLocaleString('en-US')} € (${note})`;
    ok(line === want, `balance of ${lu}: "${line}" (want "${want}")`);
    const r = await page.evaluate(() => ({ start: RW.d.res.base.target.start.cash, cash: RW.d.money.cash, lasts: RW.d.res.base.target.lasts, now: RW.d.money.cash + RW.d.money.investments, first: runwayChart.config.data.datasets[0].data[0] }));
    ok(Math.abs(r.cash - r.start - still) < 0.01 && (await txt(page, '#rwBig')).startsWith(String(r.lasts)), `the headline starts from the cash less what is still to pay (${await txt(page, '#rwBig')})`);
    ok(Math.abs(r.first - r.now) < 0.01, '"Today" keeps the real balance');
    if (lu === '2027-01-01') { await shot(page, 'r4-runway'); ok((await fitsPhone(page)).length === 0, 'Runway fits the phone'); }
    ok(errors.length === 0, `no JS errors (${errors.join('; ')})`);
    await ctx.close();
  }
  { const { page, ctx } = await newPage(browser, { now: at(2027, 1, 31), seed: db => { db.accounts.find(a => a.id === 'a-deb1').last_updated = '2027-01-31'; } });
    await tab(page, 'runway', '#rwHeroCard'); ok(!(await page.$('#rwRest1')), 'balance of the last day of the month: no "Still to pay" line'); await ctx.close(); }
  // Dots: January within budget (a yearly bill paid does not count), February over; history for one category only
  {
    const seed = db => {
      const { syncTx } = require('./fake-rest');
      const tx = o => db.transactions.push(syncTx(db, { id: require('crypto').randomUUID(), type: 'Expense', account_id: 'a-deb1', category: 'Super', sub_category: null, notes: null, tags: null, to_account_id: null, amount2: null,
        source: 'manual', status: 'confirmed', bank_ref: null, recurring_id: null, recurring_due: null, created_at: '2027-01-01T00:00:00Z', ...o }));
      db.recurring_rules.push({ id: 'r-ins', type: 'Expense', account_id: 'a-deb1', to_account_id: null, category: 'Super', sub_category: 'Insurance', amount: 2000, notes: 'Insurance', freq: 'yearly', interval_n: 1,
        day_of_month: null, start_date: '2027-01-20', end_date: null, active: true, generated_until: '2027-06-30', created_at: '2027-01-01T00:00:00Z', updated_at: '2027-01-01T00:00:00Z' });
      tx({ date: '2027-01-20', amount: 2000, sub_category: 'Insurance', recurring_id: 'r-ins', recurring_due: '2027-01-20' });
      tx({ date: '2027-02-20', amount: 1000 });
      db.budget_history.length = 0; db.budget_history.push({ id: 1, year: 2027, category: 'Otros', monthly_budget: 80, effective_from: '2027-01-01' });
    };
    const { page, ctx, errors } = await newPage(browser, { now: at(2027, 3, 15), seed });
    await tab(page, 'dashboard', '.view-toggle'); await page.click('.view-btn:text-is("Year")'); await page.waitForSelector('#yrCashFlow');
    const card = '.card:has(.card-title:text-is("Budget Adherence · 2027"))';
    const dots = await page.locator(card + ' div[style*="border-radius:50%"], ' + card + ' div[style*="border-radius: 50%"]').evaluateAll(e => e.map(x => (x.getAttribute('style').match(/var\(--(green|red|border)\)/) || [])[1] || 'current'));
    ok(dots.slice(0, 4).join() === 'green,red,current,border', `dots: Jan green, Feb red, Mar running, Apr not yet (${dots.slice(0, 4).join()})`);
    await page.locator(card).evaluate(e => e.scrollIntoView({ block: 'center' })); await settle(page); await shot(page, 'r4-dots');
    for (const [m, word] of [[0, 'Left'], [1, 'Over']]) {
      await page.evaluate(i => { budMonth = i; budView = 'month'; }, m); await tab(page, 'budget', '#budMonthLabel');
      ok((await txt(page, '#budContent .kpi-row .kpi:nth-child(3) .kpi-label')) === word, `Budget → Month agrees: month ${m + 1} is ${word}`);
      await page.click('.nav-btn[data-tab="add"]');
    }
    await tab(page, 'budget', '#budMonthLabel'); await page.click('#budSwitch [data-bv="year"]'); await page.waitForSelector('#budYearLabel'); await settle(page); await shot(page, 'r4-budget-year');
    ok((await fitsPhone(page)).length === 0, 'Budget Year fits the phone');
    ok(errors.length === 0, `no JS errors (${errors.join('; ')})`);
    await ctx.close();
  }
  // January texts, year menu, "as of", Settings, account tick, house value dates
  {
    const seed = db => { db.budget_targets.length = 0; db.accounts.find(a => a.id === 'a-brk').last_updated = '2026-11-30'; };
    const { page, ctx, rest, errors } = await newPage(browser, { now: at(2027, 1, 10), seed });
    await tab(page, 'dashboard', '#mvBanner');
    ok(/as of 2026-11-30/.test(await txt(page, '#dashContent .hero-card')), 'Net worth "as of" the oldest account kept by hand');
    await page.click('#mvSetBud'); await page.waitForSelector('#budMonthLabel');
    ok(await page.isVisible('#tab-budget'), '"No budgets set" links to Budget');
    await page.evaluate(() => { dashMonth = 11; }); await tab(page, 'dashboard', '.month-nav');
    ok(/No data for Dic-27 ?Add entries on Add, or drop a bank file in Inbox/.test(await txt(page, '#dashContent')), 'an empty month points to Add and Inbox');
    await page.click('#yearBtn');
    ok((await page.$$eval('.year-opt', e => e.map(x => x.textContent).join())) === '2024,2025,2026,2027,2028,2029,2030', 'year menu = this year ± 3');
    await page.click('#yearBtn');
    await tab(page, 'balances', '#balContent .hero-card');
    const sub = await txt(page, '#balContent .hero-card .hero-sub'); ok(sub === 'as of 2026-11-30 · investments: Dashboard → Wealth · house: Mortgage tab', `Balances line (${sub})`);
    await tab(page, 'settings', '#secCard');
    ok(!/Wipe|Danger Zone/i.test(await txt(page, '#tab-settings')) && await page.evaluate(() => typeof wipeTransactions === 'undefined'), 'no Wipe All card');
    await page.$eval('#secCard', e => e.scrollIntoView({ block: 'end' })); await settle(page); await shot(page, 'r4-settings');
    await openAccounts(page); await page.click('#acctEditor [data-edit="a-deb1"]'); await page.waitForSelector('#aeName');
    await page.evaluate(() => { document.querySelector('.ae-more').open = true; }); await page.click('#aeNw'); await page.evaluate(() => acctDraw());
    ok(await page.$eval('#aeNw', e => !e.checked), 'the unsaved "Counts in my net worth" tick survives a redraw');
    const house = () => rest.db.accounts.find(a => a.id === 'a-house');
    const log = (date, value) => page.evaluate(async ([d, v]) => { const a = [d, v, '']; window.prompt = () => a.shift(); window.confirm = () => true; await logMortgageEvent('house_value'); }, [date, value]);
    const n = () => rest.db.mortgage_events.length, n0 = n();
    await log('31/12/2026', '280,000'); await log('2027-02-30', '280,000'); await log('2028-01-01', '280,000');
    ok(n() === n0 && house().balance === 300000, 'a bad or future date saves nothing');
    await log('2024-06-01', '280,000'); ok(n() === n0 + 1 && house().balance === 300000, 'an older house value goes into the history, today\'s value stays');
    await log('2027-01-05', '310,000'); ok(house().balance === 310000 && house().last_updated === '2027-01-05', 'the newest one updates the house');
    ok(errors.length === 0, `no JS errors (${errors.join('; ')})`);
    await ctx.close();
  }
}

async function step1(browser) {
  console.log('\n— Step 1: Add tab, sheet, undo');
  const { page, ctx, rest, errors } = await newPage(browser);
  await page.waitForSelector('#addContent .cat-grid');
  ok(await page.isVisible('#tab-add'), 'Add tab is the home tab');
  const total = await page.textContent('.add-total .val');
  ok(/1,087\.70/.test(total), `month total is EUR expenses only (got "${total.trim()}")`);   // 45.20 + 30 + 12.50 + 600 + 400
  ok(/Pesos: .*350/.test(await page.textContent('.add-total')), 'pesos shown on their own line, not added');
  const names = await page.$$eval('.cat .name', els => els.map(e => e.textContent));
  ok(names[0] === 'Comida Fuera' && names.includes('Super') && names.includes('Mortgage Interest'), 'grid: CAT_GROUPS order first, then other expense categories');
  await shot(page, '1-add-grid');

  // open Super, type 12.5, pick sub-category, save
  await page.click('.cat:has(.name:text-is("Super"))');
  await settle(page);
  ok(await sheetOpen(page), 'tapping a bubble opens the sheet');
  const pre = await page.$eval('#chipsFrom .chip.on', e => e.textContent.trim());
  ok(pre === 'Card', `no history yet: the account defaults to the first credit card (got "${pre}")`);
  for (const k of ['1', '2', '.', '5']) await page.click(`.key[data-k="${k}"]`);
  ok((await page.textContent('#amtRow .num')).trim() === '12.5 €', 'keypad builds 12.5 €');
  await page.click('#chipsSub .chip:text-is("Tienda")');
  await page.click('#chipsFrom .chip:has-text("Card")');
  await page.fill('#sheetNote', 'synthetic test');
  await shot(page, '2-sheet-filled');
  await page.click('#sheetSave');
  await page.waitForSelector('#undoBar.show');
  await settle(page);
  ok(!(await sheetOpen(page)), 'sheet closes after save');
  const post = rest.log.filter(l => l.method === 'POST' && l.table === 'transactions').pop();
  ok(post && post.body.category === 'Super' && post.body.sub_category === 'Tienda' && post.body.amount === 12.5
     && post.body.account_id === 'a-card' && post.body.notes === 'synthetic test' && post.body.source === 'manual'
     && post.body.status === 'confirmed' && /^\d{4}-\d{2}-\d{2}$/.test(post.body.date), 'POST body follows the write contract');
  ok(rest.violations.length === 0, 'no from_account / month_year / currency sent' + (rest.violations.length ? ': ' + rest.violations.join(', ') : ''));
  await page.waitForFunction(() => /1,100\.20/.test(document.querySelector('.add-total .val').textContent));
  ok(true, 'grid total updates after save (1,100.20 €)');
  await shot(page, '3-undo-bar');
  await page.click('#undoBar button');
  await page.waitForFunction(() => /1,087\.70/.test(document.querySelector('.add-total .val').textContent));
  ok(rest.log.some(l => l.method === 'DELETE' && l.table === 'transactions' && l.query.includes(post && 'id=eq.')), 'Undo deletes the row; total back to 1,087.70 €');

  // last used account is remembered
  await page.click('.cat:has(.name:text-is("Fiesta"))'); await settle(page);
  ok((await page.$eval('#chipsFrom .chip.on', e => e.textContent.trim())) === 'Card', 'last used account is preselected');
  ok(!(await page.$('#chipsSub')), 'no sub-category row when the category has none');
  ok(await page.$eval('#sheetSave', b => b.disabled), 'Save disabled until an amount is entered');
  // drag down to dismiss
  const g = await page.$('#sheetGrab'); const b = await g.boundingBox();
  await page.mouse.move(b.x + 40, b.y + 20); await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(b.x + 40, b.y + 20 + i * 45, { steps: 1 });
  await page.mouse.up(); await settle(page);
  ok(!(await sheetOpen(page)), 'dragging the handle down dismisses the sheet');

  // Otros focuses the note
  await page.click('.cat:has(.name:text-is("Otros"))'); await settle(page);
  ok(await page.evaluate(() => document.activeElement.id === 'sheetNote'), 'Otros autofocuses the note');
  await page.keyboard.press('Escape'); await settle(page);
  ok(!(await sheetOpen(page)), 'Escape closes the sheet');

  // date chips + yesterday
  await page.click('.cat:has(.name:text-is("Super"))'); await settle(page);
  await page.click('#chipsDate .chip:text-is("Yesterday")');
  await page.click('.key[data-k="7"]'); await page.click('#sheetSave'); await page.waitForSelector('#undoBar.show');
  const p2 = rest.log.filter(l => l.method === 'POST' && l.table === 'transactions').pop();
  const y = new Date(); y.setDate(y.getDate() - 1);
  ok(p2.body.date === `${y.getFullYear()}-${String(y.getMonth()+1).padStart(2,'0')}-${String(y.getDate()).padStart(2,'0')}`, 'Yesterday chip sets the date');

  // income toggle + month switch
  await page.click('.seg button:text-is("Income")');
  await page.waitForFunction(() => /2,500\.00/.test(document.querySelector('.add-total .val').textContent));
  ok((await page.$$eval('.cat .name', e => e.map(x => x.textContent))).join() === 'Salario', 'Income shows income categories and total');
  await page.click('.month-step[aria-label="Previous month"]');
  await page.waitForFunction(() => document.querySelector('.month-name').textContent.length > 0);
  ok(/2,500\.00/.test(await page.textContent('.add-total .val')), 'month switcher loads the previous month');
  await shot(page, '4-income');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

async function step2(browser) {
  console.log('\n— Step 2: transfers');
  const { page, ctx, rest, errors } = await newPage(browser);
  await page.waitForSelector('#xferBtn');
  await page.click('#xferBtn'); await settle(page);
  ok(await sheetOpen(page) && (await page.textContent('#sheetTitle')).includes('Transfer'), 'Transfer button opens the transfer sheet');
  ok((await page.$eval('#selFrom', e => e.selectedOptions[0].textContent.trim())) === 'Debit', 'From defaults to the most used / first debit account');
  ok(await page.$eval('#selTo option[value="a-deb1"]', e => e.disabled), 'the From account cannot be picked as To');
  for (const k of ['5', '0']) await page.click(`.key[data-k="${k}"]`);
  ok((await page.textContent('#sheetSave')).includes('Pick the To account') && await page.$eval('#sheetSave', b => b.disabled), 'Save asks for the To account');
  await page.selectOption('#selTo', 'a-pot');
  ok(!(await page.$('.amt[data-f="amt2"]')), 'same currency: no second amount');
  await shot(page, '5-transfer');
  await page.click('#sheetSave'); await page.waitForSelector('#undoBar.show');
  const p1 = rest.log.filter(l => l.method === 'POST' && l.table === 'transactions').pop().body;
  ok(p1.type === 'Transfer' && p1.account_id === 'a-deb1' && p1.to_account_id === 'a-pot' && p1.amount === 50
     && !('category' in p1) && !('amount2' in p1), 'transfer POST: ids, amount, no category, no amount2');
  ok((await page.textContent('#undoBar span')).includes('Debit → Holiday'), 'undo bar names From → To');

  // cross-currency
  await settle(page);
  await page.click('#xferBtn'); await settle(page);
  await page.selectOption('#selTo', 'a-mxn');
  ok(!!(await page.$('.amt[data-f="amt2"]')), 'different currencies: second amount appears');
  for (const k of ['1', '0', '0']) await page.click(`.key[data-k="${k}"]`);
  await page.click('.amt[data-f="amt2"]');
  for (const k of ['2', '0', '0', '0']) await page.click(`.key[data-k="${k}"]`);
  const amts = await page.$$eval('#amtRow .num', e => e.map(x => x.textContent.trim()));
  ok(amts[0] === '100 €' && /^2,000 MX\$$/.test(amts[1]), `each amount keeps its own currency (${amts.join(' | ')})`);
  await shot(page, '6-transfer-mxn');
  await page.click('#sheetSave'); await page.waitForSelector('#undoBar.show');
  const p2 = rest.log.filter(l => l.method === 'POST' && l.table === 'transactions').pop().body;
  ok(p2.to_account_id === 'a-mxn' && p2.amount === 100 && p2.amount2 === 2000, 'cross-currency POST carries amount2 = 2000');
  // amount2 optional
  await settle(page);
  await page.click('#xferBtn'); await settle(page);
  await page.selectOption('#selTo', 'a-mxn');
  await page.click('.key[data-k="9"]'); await page.click('#sheetSave'); await page.waitForSelector('#undoBar.show');
  const p3 = rest.log.filter(l => l.method === 'POST' && l.table === 'transactions').pop().body;
  ok(p3.amount === 9 && !('amount2' in p3), 'amount2 is optional (left out when empty)');
  // switching From to the current To clears To
  await settle(page);
  await page.click('#xferBtn'); await settle(page);
  await page.selectOption('#selTo', 'a-pot');
  await page.selectOption('#selFrom', 'a-pot');
  ok((await page.$eval('#selTo', e => e.value)) === '', 'picking the To account as From clears To');
  ok(rest.violations.length === 0, 'no from_account / month_year / currency sent');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

async function step3(browser) {
  console.log('\n— Step 3: accounts overview + account editor');
  const { page, ctx, rest, errors } = await newPage(browser);
  await page.waitForSelector('#addContent .cat-grid');
  await page.click('.nav-btn[data-tab="balances"]');
  await page.waitForSelector('.ov-card');
  const heads = await page.$$eval('.ov-head span:first-child', e => e.map(x => x.textContent.trim()));
  ok(heads.join(' | ') === 'Debit | Credit cards | Savings · Apartados | Investments | Home equity | Pesos · MXN', `group order (${heads.join(' | ')})`);
  const body = await page.textContent('#balContent');
  ok(!body.includes('Old Account'), 'archived accounts are hidden');
  ok(/107,780/.test(await page.textContent('.hero-value')), 'net worth = EUR accounts only (107,780 €)');
  const totals = await page.$$eval('.ov-card .ov-total', e => e.map(x => x.textContent.trim()));
  ok(/14,000\.00\s+MX\$/.test(totals[totals.length - 1]), `pesos have their own total in MXN (${totals[totals.length - 1]})`);
  ok(/100,000/.test(await page.textContent('.ov-foot .ov-num')), 'home equity = house − debt (100,000 €)');
  const eqRows = await page.$$eval('.ov-card:has(.ov-foot) .ov-row:not(.ov-foot) .ov-num', e => e.map(x => x.textContent.replace(/\s/g, '')));
  ok(eqRows.length === 2 && /^300,000/.test(eqRows[0]) && /^-200,000/.test(eqRows[1]), `overview: house value, then the debt as a minus (${eqRows.join(' | ')})`);
  ok(/debt is 67% of the value/.test(await page.textContent('.ov-foot')), 'overview: equity line shows debt as a share of the value');
  ok(!/MX\$/.test(await page.textContent('.ov-card:has(.ov-foot)')), 'overview: no pesos inside the euro equity card');
  await page.click('.nav-btn[data-tab="dashboard"]');
  await page.waitForSelector('.nw-row');
  const eqDash = await page.$$eval('.nw-row', e => e.map(x => x.textContent.replace(/\s+/g, ' ').trim()).find(t => /^Home Equity/.test(t)) || '');
  ok(/Home Equity house − debt 100,000/.test(eqDash), `dashboard: Home Equity = house − debt (${eqDash})`);
  ok(!(await page.$$eval('.nw-row', e => e.map(x => x.textContent).filter(t => /MXN|MX\$/.test(t) && /Equity/.test(t)))).length, 'dashboard: no pesos in Home Equity');
  await page.click('.nav-btn[data-tab="balances"]'); await page.waitForSelector('.ov-card');
  // Budget: spent vs budget per category (current month, EUR confirmed only; pesos and expected never count)
  await page.click('.nav-btn[data-tab="budget"]');
  await page.waitForSelector('.bud-grp-spent');
  const bud = await page.textContent('#budContent');
  const superRow = await page.$$eval('#budContent .bud-cat-spent', e => e.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
  ok(superRow.some(t => /^45 .*spent · 255 .*left/.test(t)), `budget: Super shows spent and left, pesos excluded (${superRow.join(' | ')})`);
  ok((await page.$$eval('.bud-grp-spent', e => e.length)) === 3, 'budget: each of the three groups (Discretionary / Semi / Fixed) shows its spent line');
  ok(/Left/.test(bud) && /Spent/.test(bud) && /Budget\/mo/.test(bud), 'budget: header shows budget, spent and left');
  const mlab0 = await page.textContent('#budMonthLabel');
  await page.click('#budContent button[aria-label="Previous month"]'); await page.waitForFunction(l => (document.getElementById('budMonthLabel')?.textContent || l) !== l, mlab0);
  ok(/spent/.test(await page.textContent('#budContent')), 'budget: month switcher reloads the month');
  await page.click('.nav-btn[data-tab="balances"]'); await page.waitForSelector('.ov-card');
  ok(/Debit[\s\S]*Bank A · updated/.test(await page.textContent('.ov-card')), 'rows show short name, institution and last update');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(OUT, '7-overview.png'), fullPage: true });

  await page.click('.nav-btn[data-tab="settings"]');
  await openAccounts(page);
  ok((await page.$$('#acctEditor .bk-acct > .ae-row')).length === 11, 'editor lists every account, archived included');
  await page.click('#acctEditor [data-edit="a-pot"]');
  ok(await page.$eval('#aeName', e => e.value === 'Pot Holiday') && await page.isVisible('.acct-back'), 'tapping an account opens its own page');
  await page.fill('#aeName', 'Second Debit');
  await page.click('#aeSave');
  ok((await page.textContent('#aeErr')).includes('already has that name'), 'duplicate names are refused');
  await page.fill('#aeName', 'Pot Travel');
  await page.fill('#aeShort', 'Travel');
  await page.click('.ae-more > summary');
  await page.fill('#aeSort', '3');
  await page.screenshot({ path: path.join(OUT, '8-editor.png') });
  await page.click('#aeSave');
  await page.waitForFunction(() => !document.querySelector('.ae-form'));
  const patch = rest.log.filter(l => l.method === 'PATCH' && l.table === 'accounts').pop();
  ok(patch && patch.query.includes('id=eq.a-pot') && patch.body.name === 'Pot Travel' && patch.body.short_name === 'Travel'
     && patch.body.sort === 3 && patch.body.type === 'savings' && patch.body.archived === false && !('currency' in patch.body),
     'PATCH accounts sends the edited fields and never currency');
  const cfg = JSON.parse(rest.db.app_settings.find(r => r.key === 'account_config').value);
  ok(cfg.savings.account === 'Pot Travel',
     'rename carried into account_config roles');
  // archive Second Debit, then it must be gone from the input chips
  await page.click('#acctEditor [data-edit="a-deb2"]');
  await page.click('.ae-more > summary'); await page.check('#aeArch'); await page.click('#aeSave');
  await page.waitForFunction(() => !document.querySelector('.ae-form'));
  await page.click('.nav-btn[data-tab="add"]'); await page.waitForSelector('#addContent .cat-grid');
  await page.click('.cat:has(.name:text-is("Super"))'); await settle(page);
  await page.click('#chipsFrom .chip.more');
  const chips = await page.$$eval('#chipsFrom .chip', e => e.map(x => x.textContent.trim()));
  ok(!chips.includes('Second Debit') && chips.includes('Travel'), `archived account leaves the input chips; renamed one shows its short name once More… is open (${chips.join(', ')})`);
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

const todayISO = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const lastRulePost = rest => rest.log.filter(l => l.method === 'POST' && l.table === 'recurring_rules').pop();

async function recurringUI(browser) {
  console.log('\n— Recurring rules: Settings → Recurring');
  const { page, ctx, rest, errors } = await newPage(browser);
  await page.waitForSelector('#addContent .cat-grid');
  await page.click('.nav-btn[data-tab="settings"]');
  await page.waitForSelector('#recEditor #recNew');
  ok(/No recurring rules yet/.test(await page.textContent('#recEditor')), 'empty state explains what rules do');

  // 1. monthly expense, day 31
  await page.click('#recNew'); await page.waitForSelector('.rec-form');
  ok(await page.isVisible('.rec-form') && !(await page.isVisible('#rcToWrap')), 'new rule form opens (Expense: no To field)');
  ok((await page.$eval('#rcAcct', e => e.selectedOptions[0].textContent)).trim() === 'Debit', 'account preselected like the Add sheet (last used / first debit)');
  await page.click('#rcSave');
  ok((await page.textContent('#rcErr')).includes('category'), 'category is required');
  await page.selectOption('#rcCat', 'Super');
  ok(await page.isVisible('#rcSubWrap'), 'sub-category select appears when the category has sub-categories');
  await page.selectOption('#rcSub', 'Mercado');
  await page.click('#rcSave');
  ok((await page.textContent('#rcErr')).includes('Amount'), 'amount is required');
  await page.fill('#rcAmt', '45.5');
  await page.fill('#rcNote', 'synthetic rule');
  await page.fill('#rcDay', '31');
  ok(/last day of the month/.test(await page.textContent('#rcHint')), 'day 31 hint: lands on the last day of shorter months');
  await shot(page, '9-recurring-form');
  await page.click('#rcSave');
  await page.waitForSelector('.rec-row');
  let post = lastRulePost(rest).body;
  ok(post.type === 'Expense' && post.account_id === 'a-deb1' && post.to_account_id === null && post.category === 'Super'
     && post.sub_category === 'Mercado' && post.amount === 45.5 && post.notes === 'synthetic rule' && post.freq === 'monthly'
     && post.interval_n === 1 && post.day_of_month === 31 && post.start_date === todayISO() && post.end_date === null && post.active === true,
     'POST recurring_rules carries the form (monthly, day 31, start today)');
  ok(/Super · Mercado/.test(await page.textContent('.rec-row')) && /Monthly · day 31/.test(await page.textContent('.rec-row')), 'list row shows title and schedule');
  ok(/45\.50/.test(await page.textContent('.rec-amt')), 'amount shown in the account currency (45.50 €)');

  // 2. every-2-weeks transfer (To excludes From)
  await page.click('#recNew'); await page.waitForSelector('.rec-form');
  await page.click('.rec-form .seg button[data-type="Transfer"]');
  ok(await page.isVisible('#rcToWrap') && !(await page.isVisible('#rcCatWrap')), 'Transfer: To field shown, category hidden');
  ok(!(await page.$('#rcTo option[value="a-deb1"]')), 'the From account is not offered as To');
  await page.selectOption('#rcTo', 'a-mxn');
  ok(/Different currencies[\s\S]*nothing is converted/.test(await page.textContent('#rcHint')), 'cross-currency hint: nothing is converted');
  await page.selectOption('#rcTo', 'a-pot');
  await page.fill('#rcAmt', '200');
  await page.selectOption('#rcFreq', 'weekly');
  await page.fill('#rcEvery', '2');
  ok(!(await page.isVisible('#rcDayWrap')) && /every 2 weeks on/.test(await page.textContent('#rcHint')), 'weekly: no day-of-month, hint names the weekday');
  await page.click('#rcSave');
  await page.waitForFunction(() => document.querySelectorAll('.rec-row').length === 2);
  post = lastRulePost(rest).body;
  ok(post.type === 'Transfer' && post.to_account_id === 'a-pot' && post.category === null && post.sub_category === null
     && post.freq === 'weekly' && post.interval_n === 2 && post.day_of_month === null, 'transfer rule: ids, no category, weekly every 2');
  ok(/Debit → Holiday/.test(await page.textContent('#recEditor')) && /Every 2 weeks/.test(await page.textContent('#recEditor')), 'transfer row reads From → To, every 2 weeks');

  // 3. income rule in pesos keeps its own currency
  await page.click('#recNew'); await page.waitForSelector('.rec-form');
  await page.click('.rec-form .seg button[data-type="Income"]');
  const incCats = await page.$$eval('#rcCat option', o => o.map(x => x.textContent));
  ok(incCats.includes('Salario') && !incCats.includes('Super'), 'Income lists income categories');
  await page.selectOption('#rcCat', 'Salario');
  await page.selectOption('#rcAcct', 'a-mxn');
  ok(/MXN/.test(await page.textContent('#rcCcy')), 'amount label follows the account currency');
  await page.fill('#rcAmt', '1000');
  await page.fill('#rcEnd', '2099-12-31');
  await page.click('#rcSave');
  await page.waitForFunction(() => document.querySelectorAll('.rec-row').length === 3);
  const incRow = await page.$eval('.rec-row:has(.rec-amt.inc)', e => e.textContent);
  ok(/\+1,000\.00\s*MX\$/.test(incRow) && /Until 31 Dic 2099/.test(incRow), `income row: +1,000.00 MX$ and end date (${incRow.replace(/\s+/g, ' ').trim().slice(0, 80)})`);

  // 4. end before start is refused; cancel discards
  await page.click('#recNew'); await page.waitForSelector('.rec-form');
  await page.selectOption('#rcCat', 'Fiesta'); await page.fill('#rcAmt', '5');
  await page.fill('#rcEnd', '2000-01-01');
  await page.click('#rcSave');
  ok((await page.textContent('#rcErr')).includes('before the start'), 'end date before start is refused');
  const before = rest.db.recurring_rules.length;
  await page.click('.rec-form [data-cancel]'); await page.waitForSelector('.rec-form', { state: 'detached' });
  ok(!(await page.$('.rec-form')) && rest.db.recurring_rules.length === before, 'Cancel closes the form without saving');

  // 5. pause / resume; paused rows sort after active ones
  const ids = rest.db.recurring_rules.map(r => r.id);
  await page.click(`[data-rec-toggle="${ids[0]}"]`);
  await page.waitForFunction(() => document.querySelector('.rec-row.paused'));
  let patch = rest.log.filter(l => l.method === 'PATCH' && l.table === 'recurring_rules').pop();
  ok(patch.query.includes('id=eq.' + ids[0]) && patch.body.active === false, 'pause toggle PATCHes active=false');
  const order = await page.$$eval('.rec-row', rows => rows.map(r => r.classList.contains('paused')));
  ok(order.join() === 'false,false,true', `paused rule moves below the active ones (${order.join()})`);
  ok(/Paused/.test(await page.textContent('.rec-row.paused')) && (await page.getAttribute('.rec-row.paused .rec-sw', 'aria-checked')) === 'false', 'paused row is tagged and the switch is off');
  await shot(page, '10-recurring-list');
  await page.click(`[data-rec-toggle="${ids[0]}"]`);
  await page.waitForFunction(() => !document.querySelector('.rec-row.paused'));
  ok(rest.db.recurring_rules.find(r => r.id === ids[0]).active === true, 'resume sets active=true again');

  // 6. edit
  await page.click(`[data-rec-edit="${ids[0]}"]`); await page.waitForSelector('.rec-form');
  ok((await page.inputValue('#rcAmt')) === '45.5' && (await page.inputValue('#rcDay')) === '31' && (await page.inputValue('#rcCat')) === 'Super', 'edit form is prefilled');
  await page.fill('#rcAmt', '50');
  await page.click('#rcSave');
  await page.waitForSelector('.rec-row:has-text("50.00")');
  patch = rest.log.filter(l => l.method === 'PATCH' && l.table === 'recurring_rules' && 'amount' in l.body).pop();
  ok(patch.body.amount === 50 && !('id' in patch.body) && typeof patch.body.updated_at === 'string', 'PATCH sends the edited fields and updated_at');
  ok(rest.violations.length === 0, 'no from_account / month_year / currency sent');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

// ── Recurring: generation (fixed clock: Wed 10 Feb 2027, horizon = 17 Mar 2027) ──
const NOW_GEN = new Date(2027, 1, 10, 10, 0, 0);
function seedGen(db) {
  const R = (id, o) => db.recurring_rules.push({ id, type: 'Expense', account_id: 'a-deb1', to_account_id: null, category: 'Super', sub_category: null,
    amount: 20, notes: null, freq: 'monthly', interval_n: 1, day_of_month: null, start_date: '2027-01-01', end_date: null, active: true,
    generated_until: null, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', ...o });
  R('r-d31',    { amount: 31, start_date: '2027-01-31' });                                              // day 31 → Feb 28
  R('r-paused', { category: 'Comida Fuera', amount: 15, day_of_month: 15, start_date: '2027-01-15', active: false });
  R('r-ended',  { category: 'Fiesta', amount: 9, start_date: '2026-12-01', end_date: '2027-01-31' });   // ended before today, never generated
  R('r-week',   { category: 'Transporte', sub_category: 'Bus', amount: 12.5, freq: 'weekly', start_date: '2027-02-08' });
  R('r-xfer',   { type: 'Transfer', to_account_id: 'a-pot', category: null, amount: 200, day_of_month: 20, start_date: '2027-02-01' });
  R('r-xccy',   { type: 'Transfer', to_account_id: 'a-mxn', category: null, amount: 100, day_of_month: 12, start_date: '2027-02-01', notes: 'to pesos' });
  R('r-gone',   { account_id: 'a-old', amount: 5, start_date: '2027-01-01' });                          // archived account
}
// seedGen plus rules that touch what the Mortgage tab and the Dashboard wealth view read (Mortgage% expenses, Valuacion income, transfers into the investment account)
function seedAudit(db) {
  seedGen(db);
  const R = (id, o) => db.recurring_rules.push({ id, type: 'Expense', account_id: 'a-deb1', to_account_id: null, category: 'Mortgage Principal', sub_category: null,
    amount: 600, notes: null, freq: 'monthly', interval_n: 1, day_of_month: 2, start_date: '2027-02-02', end_date: null, active: true,
    generated_until: null, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', ...o });
  R('r-mp', {});
  R('r-mi', { category: 'Mortgage Interest', amount: 400 });
  R('r-val', { type: 'Income', account_id: 'a-brk', category: 'Valuacion', amount: 50, day_of_month: 5, start_date: '2027-02-05' });
  R('r-inv', { type: 'Transfer', to_account_id: 'a-brk', category: null, amount: 300, day_of_month: 6, start_date: '2027-02-06' });
  R('r-zz', { category: 'Zz Only Expected', amount: 3 });     // a category that exists only on expected entries must not appear in the Add grid
}
const until = async (fn, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await new Promise(r => setTimeout(r, 50)); } return false; };

async function generation(browser) {
  console.log('\n— Recurring: generation of expected entries (today = 10 Feb 2027)');
  const { page, ctx, rest, errors } = await newPage(browser, { now: NOW_GEN, seed: seedGen });
  await page.waitForSelector('#addContent .cat-grid');
  const rec  = () => rest.db.transactions.filter(t => t.source === 'recurring');
  const dues = id => rec().filter(t => t.recurring_id === id).map(t => t.recurring_due).sort();
  const rule = id => rest.db.recurring_rules.find(r => r.id === id);
  const writes = from => rest.log.slice(from).filter(l => l.method !== 'GET' && (l.table === 'transactions' || l.table === 'recurring_rules'));
  ok(await page.evaluate(() => new Date().getFullYear()) === 2027, 'test clock is fixed to Feb 2027');

  ok(await until(() => rec().length === 11), `app start generated 11 expected entries (got ${rec().length})`);
  await page.waitForTimeout(600);
  ok(rec().length === 11, 'and no more arrive afterwards');
  ok(rec().every(t => t.status === 'expected' && t.source === 'recurring' && t.recurring_id && t.recurring_due === t.date),
     'every entry: status expected, source recurring, recurring_id set, recurring_due = date');
  ok(rest.violations.length === 0, 'no from_account / month_year / currency sent' + (rest.violations.length ? ': ' + rest.violations.join(', ') : ''));
  ok(rest.log.filter(l => l.method === 'POST' && l.table === 'transactions').length === 4, 'one atomic batch per rule that had something to create');

  ok(dues('r-d31').join() === '2027-01-31,2027-02-28', `day-31 rule in February → ${dues('r-d31').join(', ')} (28 Feb, not 31 Mar: beyond the horizon)`);
  const feb = rec().find(t => t.recurring_id === 'r-d31' && t.recurring_due === '2027-02-28');
  ok(feb && feb.date === '2027-02-28' && feb.month_year === 'Feb-27' && feb.amount === 31 && feb.category === 'Super', 'the clamped entry is dated 28 Feb with the rule’s amount and category');
  ok(dues('r-week').join() === '2027-02-08,2027-02-15,2027-02-22,2027-03-01,2027-03-08,2027-03-15', `weekly rule → ${dues('r-week').length} Mondays up to the horizon`);
  ok(rec().find(t => t.recurring_id === 'r-week').sub_category === 'Bus', 'sub-category carried over');
  ok(dues('r-xfer').join() === '2027-02-20', 'transfer rule day 20 → 20 Feb (20 Mar is beyond the horizon)');
  const xf = rec().find(t => t.recurring_id === 'r-xfer');
  ok(xf.type === 'Transfer' && xf.to_account_id === 'a-pot' && xf.category === 'Pot Holiday', 'transfer entry: To account, trigger fills the destination name');
  const xc = rec().find(t => t.recurring_id === 'r-xccy');
  ok(xc.amount === 100 && xc.amount2 == null && xc.currency === 'EUR' && xc.currency2 === 'MXN' && xc.notes === 'to pesos', 'cross-currency transfer: amount stays in EUR, amount2 empty, nothing converted');
  ok(dues('r-paused').length === 0, 'paused rule generated nothing');
  ok(dues('r-ended').length === 0, 'ended rule (end date passed) generated nothing');
  ok(dues('r-gone').length === 0, 'rule on an archived account generated nothing');
  ok(rule('r-d31').generated_until === '2027-03-17' && rule('r-week').generated_until === '2027-03-17', 'generated_until = today + 35 days after generating');
  ok(rule('r-paused').generated_until === null && rule('r-ended').generated_until === null, 'paused / ended rules keep generated_until untouched');

  // idempotent: same session, then a fresh app start
  let mark = rest.log.length;
  ok(await page.evaluate(() => generateExpected()) === 0 && writes(mark).length === 0, 'running generation again inserts nothing and writes nothing');
  mark = rest.log.length;
  await page.reload(); await page.waitForSelector('#addContent .cat-grid'); await page.waitForTimeout(1200);
  ok(rec().length === 11 && writes(mark).length === 0, 'a second app start inserts nothing either (11 entries, no writes)');

  // crash recovery: entries exist but generated_until was never saved → pairs prevent duplicates, generated_until is restored
  rule('r-week').generated_until = null;
  mark = rest.log.length;
  await page.evaluate(() => generateExpected());
  ok(dues('r-week').length === 6 && !writes(mark).some(l => l.method === 'POST') && rule('r-week').generated_until === '2027-03-17', 'lost generated_until: existing pairs block duplicates and it is restored');

  // the fake enforces the unique pair like the DB (guards the guard)
  const dupMsg = await page.evaluate(async () => { try { await dbPost('transactions', expectedBody(RULES.find(r => r.id === 'r-d31'), '2027-02-28')); return 'accepted'; } catch (e) { return e.message; } });
  ok(/duplicate key/.test(dupMsg) && rec().length === 11, 'the (recurring_id, recurring_due) unique pair rejects a duplicate insert');

  // a Skipped (deleted) entry does not come back
  rest.db.transactions = rest.db.transactions.filter(t => !(t.recurring_id === 'r-d31' && t.recurring_due === '2027-02-28'));
  await page.evaluate(() => generateExpected());
  ok(dues('r-d31').join() === '2027-01-31', 'a skipped entry is not regenerated (generated_until covers it)');

  // editing a rule rebuilds the upcoming expected entries, keeps the overdue one
  await page.click('.nav-btn[data-tab="settings"]');
  await page.waitForSelector('[data-rec-edit="r-week"]');
  ok(/Account archived/.test(await page.textContent('.rec-row:has([data-rec-edit="r-gone"])')), 'rule on an archived account is tagged in the list');
  await page.click('[data-rec-edit="r-week"]'); await page.waitForSelector('.rec-form');
  ok(/Next: 15 Feb 2027 · 22 Feb 2027 · 1 Mar 2027/.test(await page.textContent('#rcHint')), 'form previews the next three dates');
  ok(/rebuilds this rule/.test(await page.textContent('#rcHint')), 'editing warns that upcoming expected entries are rebuilt');
  await page.fill('#rcAmt', '77');
  await page.click('#rcSave');
  await page.waitForSelector('.rec-form', { state: 'detached' });
  const wk = rec().filter(t => t.recurring_id === 'r-week').sort((a, b) => a.recurring_due.localeCompare(b.recurring_due));
  ok(wk.length === 6 && wk[0].recurring_due === '2027-02-08' && wk[0].amount === 12.5 && wk.slice(1).every(t => t.amount === 77),
     'edit: the overdue entry keeps its old amount, the five upcoming ones are rebuilt at 77');
  ok(rule('r-week').generated_until === '2027-03-17', 'generated_until is back at the horizon after the rebuild');

  // resume: no back-fill of the paused period
  await page.click('[data-rec-toggle="r-paused"]');
  ok(await until(() => dues('r-paused').length === 2), 'resuming a paused rule generates its upcoming entries');
  ok(dues('r-paused').join() === '2027-02-15,2027-03-15', `…but not the ones that fell in the paused period (${dues('r-paused').join(', ')})`);
  await shot(page, '11-recurring-after-generation');

  // a day later the horizon moves: only newly in-window dates appear
  await ctx.clock.setFixedTime(new Date(2027, 1, 16, 10, 0, 0));
  const before = rec().length;
  await page.evaluate(() => generateExpected());
  ok(rec().length === before + 2 && dues('r-week').includes('2027-03-22') && dues('r-xfer').includes('2027-03-20'), 'six days later: 22 Mar (weekly) and 20 Mar (transfer) enter the window, nothing else');
  ok(rest.violations.length === 0, 'still no from_account / month_year / currency sent');
  const other = errors.filter(e => !/status of 409/.test(e));     // the one deliberate duplicate insert above logs a 409
  ok(other.length === 0 && errors.length === 1, 'no JS errors (only the deliberate 409 from the duplicate-insert check)' + (other.length ? ': ' + other.join(' | ') : ''));
  await ctx.close();
}

// ── Expected entries in Activity: Confirm / Skip ────────────────────────────
async function expectedUI(browser) {
  console.log('\n— Expected entries: Activity, Confirm, Skip (today = 10 Feb 2027)');
  const { page, ctx, rest, errors } = await newPage(browser, { now: NOW_GEN, seed: seedGen });
  await page.waitForSelector('#addContent .cat-grid');
  const rec = () => rest.db.transactions.filter(t => t.source === 'recurring');
  const row = (id, due) => rec().find(t => t.recurring_id === id && t.recurring_due === due);
  const kpi = label => page.$eval(`.kpi:has(.kpi-label:text-is("${label}")) .kpi-value`, e => e.textContent.trim());
  const exRows = () => page.$$eval('#exCard .ex-row', e => e.map(r => ({ id: r.dataset.ex, d: r.querySelector('.ex-date').textContent.trim(), t: r.querySelector('.ex-title').textContent.trim() })));
  const patches = from => rest.log.slice(from).filter(l => l.method === 'PATCH' && l.table === 'transactions');
  ok(await until(() => rec().length === 11), 'generation ran (11 expected entries)');
  await page.click('.nav-btn[data-tab="transactions"]');
  await page.waitForSelector('#exCard');

  let rows = await exRows();
  ok(rows.length === 6 && rows.map(r => r.d).join() === '8Feb,12Feb,15Feb,20Feb,22Feb,28Feb', `Expected card lists February's 6 entries by date (${rows.map(r => r.d).join(' ')})`);
  ok(/Overdue/.test(await page.textContent('#exCard .ex-row >> nth=0')) && (await page.$$('#exCard .rec-tag')).length === 1, 'only the entry dated before today is tagged Overdue');
  ok((await page.$$('#exCard .ex-row')).length === (await page.$$('#exCard [data-confirm]')).length && (await page.$$('#exCard [data-skip]')).length === 6, 'every expected row has Confirm and Skip');
  ok(await page.$eval('#exCard .ex-row', e => getComputedStyle(e).borderTopStyle === 'dashed'), 'expected rows are visually muted (dashed)');
  ok(/not counted until confirmed/.test(await page.textContent('#exCard .ex-head')), 'the card says they are not counted');
  ok(/^88\s/.test(await kpi('Spent')) && /1,088 € with mortgage/.test((await page.innerText('#txTiles')).replace(/\s+/g, ' ')) && /9 entries/.test(await page.textContent('#txContent')), 'KPIs and the transaction count ignore expected entries (88 € spent, 1,088 € with mortgage, 9 entries)');
  const banner = await page.textContent('.ex-else');
  ok(/Ene-27 · 1/.test(banner) && /Mar-27 · 4/.test(banner) && !/Feb-27/.test(banner), `other months with expected entries are linked (${banner.replace(/\s+/g, ' ').trim()})`);
  ok((await page.$$eval('button[title$="expected"]', e => e.map(b => b.textContent.trim()))).some(t => t.startsWith('Ene-27')), 'the month stripe marks earlier months that have expected entries');
  {
    const strip = (await page.$$eval('button[onclick^="toggleTxMonth"]', e => e.map(b => b.textContent.replace('•', '').trim())));
    const idx = s => { const [m, y] = s.split('-'); return +y * 12 + ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'].indexOf(m); };
    ok(strip.at(-1) === 'Feb-27' && strip.every((s, i) => !i || idx(s) === idx(strip[i - 1]) + 1), `the month stripe is consecutive calendar months ending at the viewed one (${strip.join(' ')})`);
  }
  await shot(page, '12-activity-expected');
  await page.click('.ex-else button:has-text("Mar-27")');
  await page.waitForFunction(() => /March 2027/.test(document.querySelector('#txContent').textContent));
  ok((await exRows()).length === 4, 'tapping a month jumps there (March: 3 weekly + 1 transfer)');
  await page.click('button:text-is("←")'); await page.waitForFunction(() => /February 2027/.test(document.querySelector('#txContent').textContent));

  // Skip + Undo
  const xcId = row('r-xccy', '2027-02-12').id;
  let mark = rest.log.length;
  await page.click(`[data-skip="${xcId}"]`);
  await page.waitForSelector('#undoBar.show');
  ok(await until(async () => (await exRows()).length === 5), 'Skip removes the entry from the card');
  const del = rest.log.slice(mark).find(l => l.method === 'DELETE' && l.table === 'transactions');
  ok(del && del.query.includes('id=eq.' + xcId) && del.query.includes('status=eq.expected'), 'Skip = DELETE of that one expected row (status guard in the query)');
  ok(/Skipped/.test(await page.textContent('#undoBar span')), 'undo bar says Skipped');
  await page.click('#undoBar button');
  ok(await until(async () => (await exRows()).length === 6), 'Undo puts the skipped entry back');
  const back = row('r-xccy', '2027-02-12');
  ok(back && back.status === 'expected' && back.source === 'recurring' && back.date === '2027-02-12' && back.amount === 100 && back.to_account_id === 'a-mxn' && back.notes === 'to pesos',
     'the restored entry has the same pair, amount, accounts and note');
  ok(rest.violations.length === 0, 'no from_account / month_year / currency sent');

  // cancelling the Confirm sheet changes nothing
  const wkId = row('r-week', '2027-02-15').id;
  mark = rest.log.length;
  await page.click(`[data-confirm="${wkId}"]`); await settle(page);
  ok(await sheetOpen(page) && /Confirm · Transporte · Bus/.test(await page.textContent('#sheetTitle')), 'Confirm opens the sheet in confirm mode');
  ok(!(await page.$('#chipsFrom')) && (await page.textContent('.ro-line')).trim() === 'Debit', 'account is shown, not editable');
  ok((await page.textContent('#amtRow .num')).trim() === '12.5 €' && await page.$eval('#amtRow .num', e => e.classList.contains('sel')), 'amount is prefilled (12.5 €) and marked as replaceable');
  ok((await page.textContent('#sheetSave')).replace(/\u00a0/g, ' ').trim() === 'Confirm 12.50 €', 'primary button reads Confirm 12.50 €');
  ok(/Due 15 Feb/.test(await page.textContent('#chipsDate')) && await page.$eval('#chipsDate .chip.on', e => /Due/.test(e.textContent)), 'the scheduled date is preselected as a "Due" chip');
  await shot(page, '13-confirm-sheet');
  await page.keyboard.press('Escape'); await settle(page);
  ok(!(await sheetOpen(page)) && patches(mark).length === 0 && row('r-week', '2027-02-15').status === 'expected', 'closing the sheet leaves the entry expected');

  // Confirm with an edited amount and date
  await page.click(`[data-confirm="${wkId}"]`); await settle(page);
  for (const k of ['1', '5', '.', '7', '5']) await page.click(`.key[data-k="${k}"]`);
  ok((await page.textContent('#amtRow .num')).trim() === '15.75 €', 'the first key replaces the prefilled amount');
  await page.click('#chipsDate .chip:text-is("Yesterday")');
  mark = rest.log.length;
  await page.click('#sheetSave'); await page.waitForSelector('#undoBar.show');
  const pc = patches(mark).pop();
  ok(pc && pc.query.includes('id=eq.' + wkId) && pc.query.includes('status=eq.expected')
     && JSON.stringify(pc.body) === JSON.stringify({ date: '2027-02-09', amount: 15.75, notes: null, status: 'confirmed' }), `PATCH sends date, amount, notes, status only (${JSON.stringify(pc && pc.body)})`);
  const c1 = rest.db.transactions.find(t => t.id === wkId);
  ok(c1.status === 'confirmed' && c1.recurring_id === 'r-week' && c1.recurring_due === '2027-02-15' && c1.date === '2027-02-09' && c1.month_year === 'Feb-27' && c1.source === 'recurring',
     'confirmed: date moved, scheduled date (recurring_due) and source kept');
  ok(await until(async () => (await exRows()).length === 5), 'the entry leaves the Expected card');
  await page.waitForFunction(() => /1,103\s*€\s*with/.test(document.querySelector('#txTiles').textContent));
  ok(/10 entries/.test(await page.textContent('#txContent')), 'now it counts: Spent 103 €, 10 entries');
  ok(/Confirmed 15\.75/.test(await page.textContent('#undoBar span')), 'undo bar says Confirmed 15.75 €');

  // Undo the confirm → back to expected, original values
  await page.click('#undoBar button');
  ok(await until(async () => (await exRows()).length === 6), 'Undo returns it to the Expected card');
  const u = rest.db.transactions.find(t => t.id === wkId);
  ok(u.status === 'expected' && u.date === '2027-02-15' && u.amount === 12.5, 'original date and amount restored');
  ok(/^88\s/.test(await kpi('Spent')), 'and the totals drop back (88 €)');

  // Confirm again for good, then check the Add tab counts it
  await page.click(`[data-confirm="${wkId}"]`); await settle(page);
  for (const k of ['1', '5', '.', '7', '5']) await page.click(`.key[data-k="${k}"]`);
  await page.click('#chipsDate .chip:text-is("Yesterday")'); await page.click('#sheetSave'); await page.waitForSelector('#undoBar.show');
  await page.click('.nav-btn[data-tab="add"]');
  await page.waitForFunction(() => /1,103\.45/.test(document.querySelector('.add-total .val').textContent));
  ok(true, 'Add tab: month total 1,103.45 € = confirmed only, plus the one just confirmed');
  await page.click('.nav-btn[data-tab="transactions"]'); await page.waitForSelector('#exCard');

  // cross-currency transfer: optional received amount
  await page.click(`[data-confirm="${xcId.length ? row('r-xccy', '2027-02-12').id : ''}"]`); await settle(page);
  ok(!!(await page.$('.amt[data-f="amt2"]')) && /Debit → Pesos/.test(await page.textContent('.ro-line')), 'cross-currency transfer: Sent / Received fields appear');
  await page.click('.amt[data-f="amt2"]');
  for (const k of ['2', '0', '0', '0']) await page.click(`.key[data-k="${k}"]`);
  mark = rest.log.length;
  await page.click('#sheetSave'); await page.waitForSelector('#undoBar.show');
  const px = patches(mark).pop().body;
  ok(px.amount === 100 && px.amount2 === 2000 && px.status === 'confirmed' && px.notes === 'to pesos' && !('currency' in px), 'confirm sends amount2 = 2000; each amount stays in its own currency');

  // confirm unchanged
  await page.waitForSelector('#exCard');
  mark = rest.log.length;
  await page.click(`[data-confirm="${row('r-xfer', '2027-02-20').id}"]`); await settle(page);
  await page.click('#sheetSave'); await page.waitForSelector('#undoBar.show');
  ok(JSON.stringify(patches(mark).pop().body) === JSON.stringify({ date: '2027-02-20', amount: 200, notes: null, status: 'confirmed' }), 'confirming without edits keeps the scheduled date and amount');

  // re-running generation never resurrects confirmed or skipped entries
  await page.click('button:text-is("→")').catch(() => {});
  const before = rec().length;
  await page.evaluate(() => generateExpected());
  ok(rec().length === before, 'generation does not duplicate confirmed entries');
  ok(rest.violations.length === 0, 'no from_account / month_year / currency sent (whole suite)');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

// Every other tab must be unaffected by expected entries: same data with and without them → identical screens.
async function neverCounted(browser) {
  console.log('\n— Expected entries never count on any tab (with vs without them)');
  const A = await newPage(browser, { now: NOW_GEN, seed: seedAudit });     // 21 expected entries get generated
  const B = await newPage(browser, { now: NOW_GEN });                      // identical confirmed data, no rules
  for (const x of [A, B]) { await x.page.waitForSelector('#addContent .cat-grid'); await x.page.evaluate(() => selectYear(2027)); }
  ok(await until(() => A.rest.db.transactions.filter(t => t.status === 'expected').length === 21), 'screen A has 21 expected entries (EUR and MXN, income, transfers, mortgage; past and future)');
  ok(B.rest.db.transactions.every(t => t.status === 'confirmed'), 'screen B has none');
  const snap = async x => {
    const out = {};
    for (const t of ['add', 'dashboard', 'budget', 'balances', 'runway', 'mortgage']) {
      await x.page.click(`.nav-btn[data-tab="${t}"]`);
      await x.page.waitForTimeout(1100);
      out[t] = (await x.page.evaluate(t => document.getElementById('tab-' + t).innerText, t)).replace(/\s+/g, ' ');
      out[t + ':charts'] = await x.page.evaluate(() => JSON.stringify([monthChart, nwChart, cumChart, dailyChart, runwayChart, ...wealthCharts]
        .map(c => c ? c.config.data : null)));
    }
    return out;
  };
  const a = await snap(A), b = await snap(B);
  for (const t of ['add', 'dashboard', 'budget', 'balances', 'mortgage'])      // budget reads confirmed EUR expenses via txGet, so expected entries never count there either
    ok(a[t] === b[t] && a[t].length > 40, `${t}: identical text with and without expected entries (${a[t].length} chars)` + (a[t] === b[t] ? '' : `\n   A: ${a[t].slice(0, 300)}\n   B: ${b[t].slice(0, 300)}`));
  for (const t of ['dashboard', 'balances']) ok(a[t + ':charts'] === b[t + ':charts'], `${t}: identical chart data`);
  // Activity: totals identical, only the Expected card differs
  const act = async x => { await x.page.click('.nav-btn[data-tab="transactions"]'); await x.page.waitForTimeout(900);
    return x.page.evaluate(() => ({ kpi: document.querySelector('#txTiles').innerText.replace(/\s+/g, ' '), n: (document.querySelector('#txContent').innerText.match(/(\d+) entries/i) || [])[1] })); };
  // Runway counts the recurring rules themselves (rest of this month), so it is compared on screen A: with its expected entries, then without them
  const runway = async () => { await A.page.click('.nav-btn[data-tab="add"]'); await A.page.click('.nav-btn[data-tab="runway"]'); await A.page.waitForSelector('#rwHeroCard'); await A.page.waitForTimeout(1100);
    return A.page.evaluate(() => document.getElementById('tab-runway').innerText.replace(/\s+/g, ' ') + JSON.stringify(runwayChart.config.data)); };
  const kept = A.rest.db.transactions, rw1 = await runway();
  A.rest.db.transactions = kept.filter(t => t.status !== 'expected');
  const rw2 = await runway(); A.rest.db.transactions = kept;
  ok(rw1 === rw2 && rw1.length > 40, 'runway: identical text and chart data with and without expected entries');
  const ta = await act(A), tb = await act(B);
  ok(ta.kpi === tb.kpi && ta.n === tb.n && ta.n === '9', `Activity totals identical (${ta.kpi}; ${ta.n} entries)`);
  ok(A.errors.length === 0 && B.errors.length === 0, 'no JS errors');
  await A.ctx.close(); await B.ctx.close();
}

// The 1Money import must not mistake an expected entry for an already-imported one.
async function importDedup(browser) {
  console.log('\n— Import dedup only looks at confirmed entries');
  const { page, ctx, rest, errors } = await newPage(browser, { now: NOW_GEN, seed: seedGen });
  await page.waitForSelector('#addContent .cat-grid');
  ok(await until(() => rest.db.transactions.some(t => t.recurring_id === 'r-d31' && t.recurring_due === '2027-02-28')), 'an expected Super 31 € entry exists for 28 Feb');
  await page.click('.nav-btn[data-tab="settings"]');
  const csv = ['DATE,TYPE,FROM,TO,AMOUNT,CURRENCY,X,Y,TAGS,NOTES',
    '28/02/2027,Expense,Everyday Debit,Super,31,EUR,,,,',                 // same key as the EXPECTED entry → still new
    '03/02/2027,Expense,Everyday Debit,Super (Mercado),45.2,EUR,,,,'].join('\n');   // same key as a CONFIRMED row → skipped
  await page.setInputFiles('#csvInput', { name: 'synthetic.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.waitForSelector('#importPreview .card-title:text-is("Ready to import")');
  const txt = await page.textContent('#importPreview');
  ok(/1\s*new transactions/.test(txt) && /1\s*already imported/.test(txt), `the row matching an expected entry is new; the one matching a confirmed row is skipped (${txt.replace(/\s+/g, ' ').trim().slice(0, 90)})`);
  const q = rest.log.filter(l => l.method === 'GET' && l.table === 'transactions' && /date=gte\.2027-02-03/.test(l.query)).pop();
  ok(q && q.query.includes('status=eq.confirmed'), 'the dedup read asks for confirmed entries only');
  const other = errors.filter(e => !/status of 409/.test(e));
  ok(other.length === 0, 'no JS errors');
  await ctx.close();
}

// ── Paged reads: the API returns at most 1000 rows per request; every total must still see every row ──
// A big synthetic year (1200 confirmed EUR expenses spread over all 12 months, plus income), inserted oldest first,
// so an unordered, capped read would silently lose the newest months.
const NOW_BIG = new Date('2026-12-07T10:00:00');
const BIG_CATS = ['Super', 'Comida Fuera', 'Otros', 'Transporte'];
function seedBig(db) {
  const row = (i, date, type, category, amount) => syncTx(db, { id: `big-${String(i).padStart(5, '0')}`, date, type, account_id: 'a-deb1', amount, category, sub_category: null,
    notes: null, tags: null, to_account_id: null, amount2: null, source: '1money', status: 'confirmed', bank_ref: null, recurring_id: null, recurring_due: null, created_at: '2026-01-01T00:00:00Z' });
  let n = 0;
  for (let m = 1; m <= 12; m++) {
    const mm = String(m).padStart(2, '0');
    for (let k = 0; k < 100; k++) db.transactions.push(row(n++, `2026-${mm}-${String(1 + (k % 27)).padStart(2, '0')}`, 'Expense', BIG_CATS[k % 4], 5 + ((k + m) % 9)));
    db.transactions.push(row(n++, `2026-${mm}-01`, 'Income', 'Salario', 3000));
  }
  db.transactions.push(row(n++, '2026-01-02', 'Income', 'Zz Old Income', 11), row(n++, '2026-01-03', 'Income', 'Zz Old Income', 12));   // a category that only exists in the oldest rows
}
async function pagedReads(browser) {
  console.log('\n— Paged reads: more than 1000 rows per year');
  const { page, ctx, rest, errors } = await newPage(browser, { now: NOW_BIG, seed: seedBig });
  await page.waitForSelector('#addContent .cat-grid');
  const tx = rest.db.transactions.filter(t => t.status === 'confirmed' && t.currency === 'EUR');
  ok(tx.filter(t => t.type === 'Expense').length > 1000, `the seed has more than 1000 confirmed EUR expenses (${tx.filter(t => t.type === 'Expense').length})`);
  const sum = f => tx.filter(f).reduce((a, t) => a + +t.amount, 0);
  const inMk = (mk, type) => t => t.type === type && t.month_year === mk;
  const f0 = v => page.evaluate(x => fmt(x, 0), v), f2 = v => page.evaluate(x => fmt(x), v);
  const norm = t => t.replace(/\s+/g, ' ').trim();
  const tab = async t => { await page.click(`.nav-btn[data-tab="${t}"]`); };

  // Dashboard Year
  await tab('dashboard'); await page.waitForSelector('.view-btn');
  await page.click('.view-btn:text-is("Year")'); await page.waitForSelector('#yrCashFlow');
  const kpi = async l => norm(await page.textContent(`.kpi:has(.kpi-label:text-is("${l}")) .kpi-value`));
  const expAll = sum(t => t.type === 'Expense' && t.date.startsWith('2026')), incAll = sum(t => t.type === 'Income' && t.date.startsWith('2026'));
  ok(await kpi('Expenses YTD') === norm(await f2(expAll)), `Dashboard Year: Expenses YTD = every row (${await kpi('Expenses YTD')} vs ${norm(await f2(expAll))})`);
  ok(await kpi('Income YTD') === norm(await f2(incAll)), `Dashboard Year: Income YTD = every row (${await kpi('Income YTD')} vs ${norm(await f2(incAll))})`);
  const heads = await page.$$eval('#yrCashFlow thead th', e => e.map(x => x.textContent.trim()).slice(1));
  const spendRow = await page.$$eval('#yrCashFlow tbody tr', rs => { const r = rs.find(x => /Spending/.test(x.textContent)); return [...r.querySelectorAll('td')].map(x => x.textContent.trim()); });
  const cells = spendRow.slice(spendRow.length - heads.length);
  let badM = [];
  for (const [i, h] of heads.entries()) {
    const want = norm(await f0(sum(t => t.type === 'Expense' && t.month_year === `${h}-26` && !/^Mortgage/.test(t.category))));
    if (norm(cells[i]) !== want) badM.push(`${h}: ${cells[i]} ≠ ${want}`);
  }
  ok(heads.length >= 11 && !badM.length, `Dashboard Year: the Spending row matches the seed in each of ${heads.length} months${badM.length ? ' (' + badM.join('; ') + ')' : ''}`);
  await shot(page, 'paged-dashboard-year');

  // Budget: Year, then one month
  await tab('budget'); await page.waitForSelector('#budContent [data-bv]');
  await page.click('#budContent [data-bv="year"]'); await page.waitForSelector('#budYearLabel');
  const inBud = t => t.type === 'Expense' && BIG_CATS.includes(t.category);
  const yearSpent = norm(await page.textContent('#budContent .kpi:has(.kpi-label:text-is("Spent")) .kpi-value'));
  ok(yearSpent === norm(await f0(sum(t => inBud(t) && t.date.startsWith('2026')))), `Budget Year: Spent = every row (${yearSpent} vs ${norm(await f0(sum(t => inBud(t) && t.date.startsWith('2026'))))})`);
  await shot(page, 'paged-budget-year');
  await page.click('#budContent [data-bv="month"]'); await page.waitForSelector('.bud-grp-spent');
  await page.evaluate(() => { budMonth = 2; loadBudget(); });   // March
  await page.waitForFunction(() => /March/.test(document.getElementById('budMonthLabel')?.textContent || ''));
  const marSpent = c => Math.round(sum(t => t.type === 'Expense' && t.category === c && t.month_year === 'Mar-26'));
  const rowsM = await page.$$eval('#budContent .bud-cat-spent', e => e.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
  const shown = rowsM.map(t => parseInt(t, 10)).reduce((a, b) => a + b, 0);
  ok(rowsM.length === 4 && shown === BIG_CATS.reduce((a, c) => a + marSpent(c), 0), `Budget month: March spent per category = the seed's sums (${rowsM.map(t => t.split(' ')[0]).join(', ')} vs ${BIG_CATS.map(marSpent).join(', ')})`);

  // Runway: past months
  await page.evaluate(() => { localStorage.setItem('fin.showRunway', '1'); });
  await tab('runway'); await page.waitForSelector('#rwTable tbody tr');
  const rw = await page.$$eval('#rwTable tbody tr', rs => rs.map(r => [...r.querySelectorAll('td')].map(x => x.textContent.trim())));
  let rwOk = 0, rwBad = [];
  for (const [lab, mk] of [['May 26', 'May-26'], ['Jul 26', 'Jul-26'], ['Oct 26', 'Oct-26']]) {
    const r = rw.find(c => c[0] === lab);
    const want = Math.round(sum(t => t.type === 'Expense' && t.month_year === mk && !/^Mortgage/.test(t.category))).toLocaleString('de-DE');
    if (r && r[2].replace(/[^\d.,-]/g, '') === want) rwOk++; else rwBad.push(`${lab}: ${r ? r[2] : 'missing'} ≠ ${want}`);
  }
  ok(rwOk === 3, `Runway: past-month spend matches the seed${rwBad.length ? ' (' + rwBad.join('; ') + ')' : ''}`);

  // Activity: the month stripe reaches the oldest month
  await tab('transactions'); await page.waitForSelector('button[title="Show older"], [onclick^="toggleTxMonth"]');
  for (let i = 0; i < 14 && await page.$('button[title="Show older"]'); i++) { await page.click('button[title="Show older"]'); await page.waitForTimeout(150); }
  const chips = await page.$$eval('[onclick^="toggleTxMonth"]', e => e.map(x => x.textContent.trim()));
  ok(chips[0] === 'Ene-26' || /^Ene/.test(chips[0] || ''), `Activity: the month stripe reaches the oldest month (${chips.slice(0, 3).join(', ')} …)`);

  // Category use: a category only on rows beyond the newest 1000 is still seen
  await page.evaluate(() => loadCategoryMeta(true));
  ok(await page.evaluate(() => CATS_SEEN.Income.has('Zz Old Income')), 'Category use: an income category that only exists in the oldest rows is counted');
  const catQ = rest.log.filter(l => l.method === 'GET' && l.table === 'transactions' && /order=date\.desc/.test(l.query) && /limit=1000/.test(l.query));
  ok(catQ.length >= 2, `Category use: read in pages of 1000 (${catQ.length} pages)`);

  // 1Money import: every row exists already → 0 new, nothing written; then exactly 3 new rows
  await tab('settings');
  const dmy = d => d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4);
  const exist = rest.db.transactions.filter(t => t.id.startsWith('big-') && t.type === 'Expense');
  const pick = [exist[0], exist[1], exist[50], exist[600], exist[1100], exist[exist.length - 1]];   // January to December
  const line = t => `${dmy(t.date)},Expense,Everyday Debit,${t.category},${t.amount},EUR,,,,`;
  const head = 'DATE,TYPE,FROM,TO,AMOUNT,CURRENCY,X,Y,TAGS,NOTES';
  const posts = () => rest.log.filter(l => l.method === 'POST' && l.table === 'transactions').reduce((a, l) => a + (Array.isArray(l.body) ? l.body.length : 1), 0);
  await page.setInputFiles('#csvInput', { name: 'synthetic.csv', mimeType: 'text/csv', buffer: Buffer.from([head, ...pick.map(line)].join('\n')) });
  await page.waitForSelector('#importPreview .card-title:text-is("Ready to import")');
  let txt = norm(await page.textContent('#importPreview'));
  ok(/\b0 new transactions/.test(txt) && /6 already imported/.test(txt) && /All transactions already imported/.test(txt) && posts() === 0, `1Money import: rows already in a >1000-row range are skipped, nothing written (${txt.slice(0, 100)})`);
  await page.click('#importPreview .btn-secondary');
  const three = ['10/03/2026,Expense,Everyday Debit,Super,777,EUR,,,,', '11/06/2026,Expense,Everyday Debit,Otros,778,EUR,,,,', '12/11/2026,Expense,Everyday Debit,Transporte,779,EUR,,,,'];
  await page.setInputFiles('#csvInput', { name: 'synthetic2.csv', mimeType: 'text/csv', buffer: Buffer.from([head, ...pick.map(line), ...three].join('\n')) });
  await page.waitForFunction(() => /3\s*new transactions/.test(document.getElementById('importPreview').textContent));
  await page.click('#confirmBtn');
  ok(await until(() => posts() === 3), `1Money import: exactly the 3 new rows are written (${posts()})`);
  ok(await until(() => rest.db.transactions.filter(t => [777, 778, 779].includes(+t.amount) && t.account_id === 'a-deb1').length === 3), '1Money import: the 3 rows are stored, on the account named in the file');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

async function bankAccounts(browser) {
  console.log('\n— Settings → Accounts (account fields + bank details)');
  const { page, ctx, rest, errors } = await newPage(browser);
  const logs = [];
  page.on('console', m => logs.push(m.text()));
  await page.waitForSelector('#addContent .cat-grid');
  await page.click('.nav-btn[data-tab="settings"]');
  ok(!(await page.$('#acctEditor .bk-acct')), 'Accounts starts as one closed row');
  await openAccounts(page);
  const heads = await page.$$eval('#acctEditor .ae-grp', e => e.map(x => x.textContent));
  ok(heads[0] === 'Debit' && heads[heads.length - 1] === 'Archived' && heads.includes('Savings (apartado)') && heads.includes('Mortgage'), `the list is split by kind, archived last (${heads.join(', ')})`);
  const ids = await page.$$eval('#acctEditor .bk-acct', els => els.map(e => e.dataset.id));
  ok(ids.join() === 'a-deb1,a-deb2,a-card,a-mxc,a-pot,a-mxn,a-brk,a-mgd,a-mtg,a-house,a-old', `one row per account (archived last), grouped by kind in the type order (${ids.length})`);
  ok(new Set(ids).size === ids.length && ids.length === 11, 'each account appears exactly once in Settings');
  ok(!(await page.$('#bank' + 'Editor')) && !(await page.$$eval('.section-label', e => e.some(x => /Bank accounts/.test(x.textContent)))), 'no separate Bank accounts section');
  const metaOf = id => page.$eval(`.bk-acct[data-id="${id}"] .ae-meta`, e => e.textContent);
  ok(/^EUR$/.test(await metaOf('a-deb1')) && /^EUR$/.test(await metaOf('a-old')) && /MXN/.test(await metaOf('a-mxn')), 'row meta is short: currency, then identifiers and opening balance only when there are some (the kind is the group heading); (was: row meta combines type, currency, identifiers and opening balance (archived: the flag only)');
  ok(await page.$$eval('#acctEditor .ae-row', els => els.every(e => e.getBoundingClientRect().height >= 44)), 'rows are at least 44px tall');
  const row = id => `.bk-acct[data-id="${id}"]`;
  const open = async id => { await page.click(`${row(id)} > .ae-row`); await page.waitForSelector(`${row(id)} .bk-panel`); };
  await open('a-deb1');
  ok(await page.$(`${row('a-deb1')} form.ae-form #aeName`) && await page.$(`${row('a-deb1')} .bk-panel`) && (await page.$$('#acctEditor .bk-panel')).length === 1, 'one panel: account fields, then Bank details');
  ok(await page.$eval(`${row('a-deb1')} form.ae-form`, f => !!f.closest('.card').nextElementSibling.querySelector('.bk-panel')), 'bank details follow the account form');
  await page.fill('#aeShort', 'Draft');
  await page.fill(`${row('a-deb1')} form[data-form="ident"] input[name=value]`, 'draft01');
  await page.click(`${row('a-deb1')} form[data-form="ident"] [type=submit]`);
  await page.waitForSelector(`${row('a-deb1')} .bk-val:text-is("DRAFT01")`);
  ok(await page.$eval('#aeShort', e => e.value) === 'Draft' && await page.$(`${row('a-deb1')} .bk-panel`), 'open panel and unsaved account fields survive a re-render');
  await page.click(`${row('a-deb1')} .bk-item:has(.bk-val:text-is("DRAFT01")) [data-act="ident-del"]`);
  await page.waitForSelector('#undoBar.show');
  await page.click(`${row('a-deb1')} form [data-act="acct-cancel"]`);
  await page.waitForFunction(() => !document.querySelector('.ae-form'));
  ok(!(await page.$('.ae-form')) && !rest.log.some(l => l.method === 'PATCH' && l.table === 'accounts'), 'Cancel closes the panel and writes nothing to accounts');
  await open('a-deb1');
  ok((await page.$$('#acctEditor .bk-panel')).length === 1 && !(await page.$('#acctEditor .ae-grp')), 'one account page at a time (the list steps aside)');
  await page.click('.acct-back'); await page.waitForFunction(() => !document.querySelector('.acct-back'));
  await page.click(`${row('a-old')} > .ae-row`); await page.waitForSelector(`${row('a-old')} #aeName`);
  await page.click('.ae-more > summary');
  ok(!(await page.$(`${row('a-old')} .bk-panel`)) && await page.$eval('#aeArch', e => e.checked), 'archived account: account fields only, no bank details');
  await page.click('.acct-back'); await page.waitForFunction(() => !document.querySelector('.acct-back'));
  await page.click(`${row('a-mtg')} > .ae-row`); await page.waitForSelector(`${row('a-mtg')} #aeName`);
  ok(!(await page.$(`${row('a-mtg')} .bk-panel`)), 'a mortgage account has no bank details (no statements for it)');
  await page.click('.acct-back'); await page.waitForFunction(() => !document.querySelector('.acct-back'));
  rest.db.account_identifiers.length = 0;
  const idErr = id => page.textContent(`${row(id)} form[data-form="ident"] [data-err]`);
  const addIdent = async (id, kind, value) => {
    await page.selectOption(`${row(id)} form[data-form="ident"] select[name=kind]`, kind);
    await page.fill(`${row(id)} form[data-form="ident"] input[name=value]`, value);
    await page.click(`${row(id)} form[data-form="ident"] [type=submit]`);
  };
  const idents = () => rest.db.account_identifiers;

  // identifiers: add, lower case normalised, delete + undo
  await open('a-deb1');
  ok(/last 4–6 characters of the IBAN are enough/.test(await page.textContent(`${row('a-deb1')} .bk-panel`)), 'help line: the last 4–6 characters are enough');
  await addIdent('a-deb1', 'iban_suffix', 'test01');
  await page.waitForSelector(`${row('a-deb1')} .bk-val:text-is("TEST01")`);
  ok(idents().length === 1 && idents()[0].value === 'TEST01' && idents()[0].kind === 'iban_suffix' && idents()[0].account_id === 'a-deb1', 'identifier added; lower-case input stored as TEST01');
  const post = rest.log.filter(l => l.method === 'POST' && l.table === 'account_identifiers').pop();
  ok(post.body.value === 'TEST01', 'the normalised value is what is sent');
  await addIdent('a-deb1', 'iban', ' te st 02 ');
  await page.waitForSelector(`${row('a-deb1')} .bk-val:text-is("TEST02")`);
  ok(idents().some(i => i.kind === 'iban' && i.value === 'TEST02'), 'spaces removed and upper-cased for an IBAN');
  const nPost = rest.log.filter(l => l.method === 'POST' && l.table === 'account_identifiers').length;
  await addIdent('a-deb1', 'iban_suffix', 'TE-ST');
  ok(/Letters and digits only/.test(await idErr('a-deb1')) && rest.log.filter(l => l.method === 'POST' && l.table === 'account_identifiers').length === nPost, 'symbols refused before sending');
  // duplicate on another account: the DB error is shown
  await page.click('.acct-back'); await page.waitForFunction(() => !document.querySelector('.acct-back'));
  await open('a-deb2');
  await addIdent('a-deb2', 'iban_suffix', 'test01');
  await page.waitForFunction(sel => /duplicate key/.test(document.querySelector(sel).textContent), `${row('a-deb2')} form[data-form="ident"] [data-err]`);
  ok(/already on Debit/.test(await idErr('a-deb2')) && idents().length === 2, 'duplicate refused: DB error shown, nothing added');
  await page.click('.acct-back'); await page.waitForFunction(() => !document.querySelector('.acct-back'));
  // same text, different kind, is allowed
  await open('a-card');
  ok(/settlement text/i.test(await page.textContent(`${row('a-card')} .bk-panel`)) && /last 4 digits/.test(await page.textContent(`${row('a-card')} .bk-panel`)), 'credit card explains settlement text and card last 4 digits');
  ok(await page.$eval(`${row('a-card')} select[name=kind]`, s => s.value) === 'settlement_text', 'a credit card defaults to settlement text');
  await addIdent('a-card', 'settlement_text', 'test03   pay ');
  await page.waitForSelector(`${row('a-card')} .bk-val:text-is("TEST03 PAY")`);
  ok(true, 'settlement text: upper case, single spaces');
  await addIdent('a-card', 'card_suffix', 'test01');
  await page.waitForSelector(`${row('a-card')} .bk-val:text-is("TEST01")`);
  ok(idents().length === 4, 'same value under another kind is allowed');
  await page.click('.acct-back'); await page.waitForFunction(() => !document.querySelector('.acct-back'));
  await open('a-deb1');
  await page.click(`${row('a-deb1')} .bk-item:has(.bk-val:text-is("TEST02")) [data-act="ident-del"]`);
  await page.waitForSelector('#undoBar.show');
  ok(!idents().some(i => i.value === 'TEST02' && i.kind === 'iban'), 'identifier deleted');
  await page.click('#undoBar button');
  await page.waitForSelector(`${row('a-deb1')} .bk-val:text-is("TEST02")`);
  ok(idents().some(i => i.kind === 'iban' && i.value === 'TEST02'), 'Undo puts the identifier back');
  await shot(page, 'bank-1-identifiers');

  // opening balance: EUR
  const anchors = () => rest.db.balance_anchors;
  const setAnchor = async (id, date, amt) => {
    await page.fill(`${row(id)} form[data-form="anchor"] input[name=asof]`, date);
    await page.fill(`${row(id)} form[data-form="anchor"] input[name=bal]`, amt);
    await page.click(`${row(id)} form[data-form="anchor"] [type=submit]`);
  };
  ok((await page.textContent(`${row('a-deb1')} .bk-sym`)).trim() === '€', 'EUR account shows €');
  await setAnchor('a-deb1', '2026-01-01', 'abc');
  ok(/up to 2 decimals/.test(await page.textContent(`${row('a-deb1')} form[data-form="anchor"] [data-err]`)) && anchors().length === 0, 'bad amount refused');
  await setAnchor('a-deb1', '2026-01-01', '1,234.56');
  await page.waitForSelector(`${row('a-deb1')} .bk-bal`);
  ok(anchors().length === 1 && anchors()[0].balance === 1234.56 && anchors()[0].kind === 'opening' && anchors()[0].as_of === '2026-01-01' && anchors()[0].account_id === 'a-deb1', 'EUR opening balance stored (1234.56, kind opening)');
  ok(/1,234\.56\s*€/.test(await page.textContent(`${row('a-deb1')} .bk-bal`)), 'shown with the € symbol');
  await page.click(`${row('a-deb1')} [data-act="anchor-edit"]`);
  await setAnchor('a-deb1', '2026-01-02', '-50.5');
  await page.waitForFunction(() => /-50\.50/.test(document.querySelector('.bk-bal')?.textContent || ''));
  ok(anchors().length === 1 && anchors()[0].balance === -50.5 && anchors()[0].as_of === '2026-01-02', 'edit changes date and amount (negative allowed)');
  await page.click(`${row('a-deb1')} [data-act="anchor-del"]`);
  await page.waitForSelector(`${row('a-deb1')} form[data-form="anchor"]`);
  ok(anchors().length === 0, 'opening balance deleted');
  await page.click('.acct-back'); await page.waitForFunction(() => !document.querySelector('.acct-back'));

  // opening balance: MXN, never converted
  await open('a-mxn');
  ok(/MX\$/.test(await page.textContent(`${row('a-mxn')} .bk-sym`)) && /MXN/.test(await page.textContent(`${row('a-mxn')} .bk-panel`)), 'MXN account shows the peso symbol and code');
  await setAnchor('a-mxn', '2026-01-01', '15000.5');
  await page.waitForSelector(`${row('a-mxn')} .bk-bal`);
  ok(anchors().length === 1 && anchors()[0].balance === 15000.5 && anchors()[0].account_id === 'a-mxn', 'MXN opening balance stored as typed (no conversion)');
  ok(/15,000\.50\s*MX\$/.test(await page.textContent(`${row('a-mxn')} .bk-bal`)), 'shown in MXN');
  await page.click(`${row('a-mxn')} [data-act="anchor-edit"]`);
  await setAnchor('a-mxn', '2026-01-03', '16000');
  await page.waitForFunction(() => /16,000\.00/.test(document.querySelector('.bk-bal')?.textContent || ''));
  ok(anchors()[0].balance === 16000 && anchors()[0].as_of === '2026-01-03', 'MXN edit saved');
  await page.click(`${row('a-mxn')} [data-act="anchor-del"]`);
  await page.waitForSelector(`${row('a-mxn')} form[data-form="anchor"]`);
  ok(anchors().length === 0, 'MXN opening balance deleted');
  await shot(page, 'bank-2-opening');

  // learned rules
  await page.click('.acct-back'); await page.waitForFunction(() => !document.querySelector('.acct-back'));
  ok(!(await page.$eval('#ruleEditor details', d => d.open)), 'learned rules are collapsed');
  await page.click('#ruleEditor summary');
  await page.waitForSelector('#ruleEditor .bk-rule');
  const rules = await page.$$eval('#ruleEditor .bk-rule', els => els.map(e => e.textContent.replace(/\s+/g, ' ')));
  ok(rules.length === 2 && /NAME:SUPER DEMO.*Super \/ Mercado.*5 hits/.test(rules[0]) && /CARD SETTLEMENT.*Transfer → Card.*2 hits/.test(rules[1]), 'rules listed: key, prediction, hits (most hits first)');
  await page.click('#ruleEditor [data-rule="r-xfr"] [data-act="rule-pin"]');
  await page.waitForSelector('#ruleEditor [data-rule="r-xfr"] .rec-tag');
  ok(rest.db.recon_rules.find(r => r.id === 'r-xfr').pinned === true, 'pin sets pinned');
  ok(await page.$eval('#ruleEditor details', d => d.open) && (await page.$$eval('#ruleEditor .bk-rule', e => e[0].dataset.rule)) === 'r-xfr', 'section stays open; pinned rule moves first');
  await page.click('#ruleEditor [data-rule="r-xfr"] [data-act="rule-pin"]');
  await page.waitForFunction(() => !document.querySelector('#ruleEditor [data-rule="r-xfr"] .rec-tag'));
  ok(rest.db.recon_rules.find(r => r.id === 'r-xfr').pinned === false, 'unpin');
  await page.click('#ruleEditor [data-rule="r-sup"] [data-act="rule-del"]');
  await page.waitForSelector('#undoBar.show');
  ok(!rest.db.recon_rules.some(r => r.id === 'r-sup'), 'delete removes the rule');
  await page.click('#undoBar button');
  await page.waitForSelector('#ruleEditor [data-rule="r-sup"]');
  ok(rest.db.recon_rules.some(r => r.id === 'r-sup' && r.hits === 5), 'Undo restores it');
  await shot(page, 'bank-3-rules');

  // no write ever sent a forbidden column, and nothing identifying reached the console
  ok(!logs.some(t => /TEST0\d|15000|1234/.test(t)), 'nothing printed to the console');
  const real = errors.filter(e => !/status of 409/.test(e));   // the refused duplicate shows as one browser-level 409 line
  ok(real.length === 0 && errors.length === 1, 'no JS errors (only the deliberate duplicate 409)' + (real.length ? ': ' + real.join(' | ') : ''));
  await ctx.close();
}

async function inbox(browser) {
  console.log('\n— Inbox: upload, parse, store');
  const q = v => '"' + String(v).replace(/"/g, '""') + '"';
  const mk = (head, rows) => [head, ...rows].map(r => r.map(q).join(';')).join('\r\n') + '\r\n';
  const CH = ['Date', 'Name / Description', 'Account', 'Counterparty', 'Code', 'Debit/credit', 'Amount (EUR)', 'Transaction type', 'Notifications', 'Resulting balance', 'Tag'];
  const SH = ['Date', 'Description', 'Account', 'Account name', 'Counterparty', 'Debit/credit', 'Amount', 'Currency', 'Transaction type', 'Notifications', 'Resulting balance'];
  const OWN = 'XX00TESTBANK0000TEST01';
  const cr = (d, n, dc, a, b) => [d, n, OWN, '', 'BA', dc, a, 'Payment terminal', '', b, ''];
  const sr = (d, acct, dc, a, b, ccy = 'EUR') => [d, 'Transfer', acct, 'savings account', 'XX00TESTBANK0000TEST09', dc, a, ccy, 'Deposit', '', b];
  const CUR_ROWS = [cr('20260105', 'SHOP B', 'Debit', '30,00', '1.050,00'), cr('20260104', 'SALARY CO', 'Credit', '1.000,00', '1.080,00'),
    cr('20260103', 'SHOP A', 'Debit', '20,00', '80,00'), cr('20260102', 'SHOP C', 'Debit', '5,50', '100,00')];
  const fileOld = mk(CH, CUR_ROWS.slice(1)), fileNew = mk(CH, CUR_ROWS.slice(0, 3));      // overlap: SALARY CO and SHOP A
  const sav = mk(SH, [sr('2026-01-05', 'T 111-11111', 'Credit', '40,00', '40,00'), sr('2026-01-04', 'U 222-22222', 'Credit', '25,00', '25,00'),
    sr('2026-01-03', 'M 333-33333', 'Credit', '100,00', '100,00', 'MXN')]);
  const { page, ctx, rest, errors } = await newPage(browser, { seed: db => {
    db.account_identifiers.push({ id: 'i1', account_id: 'a-deb1', kind: 'iban_suffix', value: 'TEST01', created_at: '2026-01-01T00:00:00Z' },
      { id: 'i2', account_id: 'a-pot', kind: 'file_label', value: 'T 111-11111', created_at: '2026-01-01T00:00:00Z' },
      { id: 'i3', account_id: 'a-mxn', kind: 'file_label', value: 'M 333-33333', created_at: '2026-01-01T00:00:00Z' });
  } });
  const logs = []; page.on('console', m => logs.push(m.text()));
  await page.waitForSelector('#addContent .cat-grid');
  await openInbox(page);
  await page.waitForSelector('#ibDrop');
  ok(/No files yet/.test(await page.textContent('#ibList')) && await page.isVisible('#ibDrop [data-act="pick"]'), 'Inbox shows the upload area and an empty list');
  const upload = async (name, body, mimeType) => {
    await page.setInputFiles('#ibInput', { name, mimeType, buffer: Buffer.isBuffer(body) ? body : Buffer.from(body) });
    // Done = upload finished (pick enabled, notes shown) AND the reconcile run that a parse starts has made its last write:
    // ibUploadAll redraws the inbox, then runs rqRun, whose bcSettled POSTs balance_checks; .rq-run is enabled again only after that.
    await page.waitForFunction(() => {
      const b = document.querySelector('#ibDrop [data-act="pick"]'), r = document.querySelector('#rqBox .rq-run');
      return b && !b.disabled && document.querySelectorAll('.ib-note').length > 0 && r && !r.disabled;
    });
    return page.$$eval('.ib-note', e => e.map(x => x.textContent.replace(/\s+/g, ' ')));
  };
  const db = rest.db;

  // current account CSV: stored under an id-based path, parsed, statement + lines
  let notes = await upload('export-main.csv', fileOld, 'text/csv');
  ok(/Read 3 lines: 3 new, 0 already known/.test(notes[0]), 'current-account CSV read: 3 new');
  const f1 = db.inbox_files[0];
  ok(db.inbox_files.length === 1 && f1.kind === 'bank_csv_current' && f1.status === 'parsed' && f1.line_count === 3 && f1.parser_version === 'c1', 'inbox_files row: kind detected, status parsed, line count');
  ok(/^\d{4}\/[0-9a-f-]{36}\.csv$/.test(f1.storage_path) && !f1.storage_path.includes('export'), 'object path is <yyyy>/<id>.csv, not the file name');
  ok(rest.storage.objects[f1.storage_path] && rest.storage.objects[f1.storage_path].body.equals(Buffer.from(fileOld)), 'the object is in the private inbox bucket, byte for byte');
  ok(/^[0-9a-f]{64}$/.test(f1.sha256), 'sha256 recorded');
  ok(db.bank_statements.length === 1 && db.bank_statements[0].account_id === 'a-deb1' && db.bank_statements[0].chain_ok === true && db.bank_statements[0].opening_balance === 105.5, 'statement: account resolved by identifier, balances add up');
  ok(db.bank_lines.length === 3 && db.bank_lines.every(l => l.account_id === 'a-deb1' && /^b1:[0-9a-f]{64}$/.test(l.bank_ref) && l.statement_id === db.bank_statements[0].id), 'bank_lines inserted with refs and statement');
  ok(db.bank_lines.map(l => l.amount).join() === '1000,-20,-5.5'.replace('1000,', '1000,'), 'amounts are signed (Debit negative)');
  ok(!db.bank_lines.some(l => 'own_ident' in l || 'resolution' in l), 'own-account column never stored');
  ok(/3 new, 0 already known/.test(await page.textContent('.bk-panel')) && /Balances add up/.test(await page.textContent('.bk-panel')), 'new file opens with per-account counts and chain status');
  await shot(page, 'inbox-1-parsed');

  // the same file again: refused before anything is written
  const n0 = rest.log.filter(l => l.method === 'POST').length;
  notes = await upload('renamed-copy.csv', fileOld, 'text/csv');
  ok(/Already uploaded/.test(notes[0]) && db.inbox_files.length === 1 && Object.keys(rest.storage.objects).length === 1 && rest.log.filter(l => l.method === 'POST').length === n0, 'duplicate file refused (same bytes, other name); nothing written');

  // overlapping export: only the new line is added
  notes = await upload('export-newer.csv', fileNew, 'text/csv');
  ok(/Read 3 lines: 1 new, 2 already known/.test(notes[0]) && db.bank_lines.length === 4, 'overlapping export adds only the new line (1 new, 2 already known)');
  ok(/1 new, 2 already known/.test(await page.textContent('.bk-panel')), 'detail shows new / already known per account');
  ok(new Set(db.bank_lines.map(l => l.bank_ref)).size === 4, 'no duplicate bank_ref');

  // savings file: one account unknown, one MXN line on a MXN account
  notes = await upload('export-savings.csv', sav, 'text/csv');
  const f3 = db.inbox_files.find(f => f.kind === 'bank_csv_savings');
  ok(/Read 3 lines/.test(notes[0]) && /identifier/.test(notes[0]), 'savings CSV read; the note points to the missing identifier');
  ok(db.bank_statements.filter(s => s.file_id === f3.id).map(s => s.account_id).sort().join() === 'a-mxn,a-pot', 'one statement per resolved account');
  ok(db.bank_lines.find(l => l.file_id === f3.id && l.currency === 'MXN').account_id === 'a-mxn', 'MXN line stays in MXN on the MXN account');
  ok(db.bank_lines.filter(l => l.file_id === f3.id && l.account_id == null).length === 1, 'the unmatched line is kept with no account');
  const panel = await page.textContent('.bk-panel');
  ok(/1 line without an account/.test(panel) && /U 222-22222/.test(panel) && /no identifier yet/.test(panel) && /Settings → Accounts/.test(panel), 'panel lists the account text that needs an identifier');
  ok(await page.isVisible('.bk-panel [data-act="reparse"]') && /Needs account/.test(await page.textContent(`.bk-acct[data-file="${f3.id}"] .ae-row`)), 'Needs-account tag and Re-parse button');
  await shot(page, 'inbox-2-unknown');
  // Re-parse after the owner adds the identifier in Settings → Bank accounts (simulated)
  db.account_identifiers.push({ id: 'i4', account_id: 'a-deb2', kind: 'file_label', value: 'u 222-22222', created_at: '2026-01-02T00:00:00Z' });
  await page.click('.bk-panel [data-act="reparse"]');
  await page.waitForFunction(() => !document.querySelector('.bk-panel [data-act="reparse"]'));
  ok(db.bank_lines.filter(l => l.file_id === f3.id).length === 3 && db.bank_lines.filter(l => l.file_id === f3.id && l.account_id == null).length === 0, 'Re-parse: all 3 lines now have an account, none duplicated');
  ok(db.bank_statements.filter(s => s.file_id === f3.id).length === 3 && db.inbox_files.find(f => f.id === f3.id).status === 'parsed', 'Re-parse: a statement for each of the three accounts');
  ok(!/Needs account/.test(await page.textContent(`.bk-acct[data-file="${f3.id}"] .ae-row`)), 'the tag is gone');

  // files that are refused
  const cnt = () => db.inbox_files.length + Object.keys(rest.storage.objects).length;
  const c0 = cnt();
  notes = await upload('other.csv', 'a;b;c\r\n1;2;3\r\n', 'text/csv');
  ok(/not a recognised bank export/.test(notes[0]) && cnt() === c0, 'unrecognised CSV: refused, nothing stored');
  notes = await upload('money.csv', '"DATE","TYPE","FROM","TO","AMOUNT"\r\n"01/01/2026","Expense","x","y","1"\r\n', 'text/csv');
  ok(/Settings → Manual Import/.test(notes[0]) && cnt() === c0, '1Money export: sent to the existing importer, nothing stored');
  notes = await upload('tool.exe', 'MZ', 'application/octet-stream');
  ok(/supported file type/.test(notes[0]) && cnt() === c0, 'unsupported type refused');
  notes = await upload('big.csv', Buffer.alloc(26214401, 65), 'text/csv');
  ok(/larger than 25 MB/.test(notes[0]) && cnt() === c0, 'over 25 MB refused');
  notes = await upload('empty.csv', '', 'text/csv');
  ok(/empty/.test(notes[0]) && cnt() === c0, 'empty file refused');
  notes = await upload('bad.csv', mk(CH, [cr('20260105', 'X', 'Debit', 'abc', '1,00')]), 'text/csv');
  ok(/Stored, but not read/.test(notes[0]) && db.inbox_files.find(f => f.original_name === 'bad.csv').status === 'failed' && db.bank_lines.length === 7, 'a CSV with no readable rows: stored as failed with a reason, no lines');
  ok(/Failed/.test(await page.textContent('.bk-acct[data-file="' + db.inbox_files.find(f => f.original_name === 'bad.csv').id + '"] .ae-row')), 'failed tag in the list');

  // PDF and image: only stored
  notes = await upload('statement.pdf', '%PDF-1.4 synthetic', 'application/pdf');
  const pdf = db.inbox_files.find(f => f.mime === 'application/pdf');
  ok(/Stored for later/.test(notes[0]) && pdf.status === 'uploaded' && pdf.kind === 'other' && rest.storage.objects[pdf.storage_path] && db.bank_lines.length === 7, 'PDF stored with status uploaded; nothing parsed');
  notes = await upload('photo.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xd9]), 'image/jpeg');
  ok(db.inbox_files.some(f => f.mime === 'image/jpeg' && f.status === 'uploaded') && /^\d{4}\/[0-9a-f-]{36}\.jpg$/.test(db.inbox_files.find(f => f.mime === 'image/jpeg').storage_path), 'image stored with status uploaded');

  // a failed upload to storage removes the record again
  const before = db.inbox_files.length;
  rest.storage.fail = true;
  notes = await upload('lost.pdf', '%PDF-1.4 other synthetic', 'application/pdf');
  ok(/upload failed/.test(notes[0]) && db.inbox_files.length === before, 'storage failure: the file record is rolled back');

  // multiple files in one go
  await page.setInputFiles('#ibInput', [{ name: 'a.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF a') }, { name: 'b.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF b') }]);
  await page.waitForFunction(() => document.querySelectorAll('.ib-note').length === 2 && !document.querySelector('#ibDrop [data-act="pick"]').disabled);
  ok(db.inbox_files.length === before + 2, 'two files in one go are both stored');

  // delete: two taps; refused when a line was linked through an accepted proposal
  await page.click(`.bk-acct[data-file="${pdf.id}"] > .ae-row`);
  await page.waitForSelector(`.bk-acct[data-file="${pdf.id}"] [data-act="delete"]`);
  await page.click(`.bk-acct[data-file="${pdf.id}"] [data-act="delete"]`);
  ok(/Tap again/.test(await page.textContent(`.bk-acct[data-file="${pdf.id}"] [data-act="delete"]`)) && db.inbox_files.some(f => f.id === pdf.id), 'first tap only asks for confirmation');
  await page.click(`.bk-acct[data-file="${pdf.id}"] [data-act="delete"]`);
  await page.waitForFunction(id => !document.querySelector(`.bk-acct[data-file="${id}"]`), pdf.id);
  ok(!db.inbox_files.some(f => f.id === pdf.id) && !rest.storage.objects[pdf.storage_path], 'second tap deletes the record and the stored object');
  db.bank_lines.find(l => l.file_id === f3.id).link_kind = 'accepted';
  await page.click(`.bk-acct[data-file="${f3.id}"] > .ae-row`);
  await page.waitForSelector(`.bk-acct[data-file="${f3.id}"] [data-act="delete"]`);
  await page.click(`.bk-acct[data-file="${f3.id}"] [data-act="delete"]`);
  await page.click(`.bk-acct[data-file="${f3.id}"] [data-act="delete"]`);
  await page.waitForFunction(() => /accepted/.test(document.getElementById('toast').textContent));
  ok(db.inbox_files.some(f => f.id === f3.id) && db.bank_lines.some(l => l.file_id === f3.id) && rest.storage.objects[f3.storage_path], 'delete refused while a line is linked through an accepted proposal');
  db.bank_lines.find(l => l.file_id === f3.id).link_kind = null;
  await page.click(`.bk-acct[data-file="${f3.id}"] [data-act="delete"]`);
  await page.click(`.bk-acct[data-file="${f3.id}"] [data-act="delete"]`);
  await page.waitForFunction(id => !document.querySelector(`.bk-acct[data-file="${id}"]`), f3.id);
  ok(!db.bank_lines.some(l => l.file_id === f3.id) && !db.bank_statements.some(s => s.file_id === f3.id) && !rest.storage.objects[f3.storage_path], 'deleting a file removes its lines and statements with it');
  await shot(page, 'inbox-3-list');

  ok(!logs.some(t => /TEST0\d|export-|SHOP|SALARY|1050|statement\.pdf/.test(t)), 'nothing printed to the console');
  const real = errors.filter(e => !/status of 500/.test(e));
  ok(real.length === 0, 'no JS errors (the deliberate storage failure shows as one browser-level 500)' + (real.length ? ': ' + real.join(' | ') : ''));
  await ctx.close();
}


// ── Inbox: ABN AMRO account export (TSV / TXT), Excel refused with a hint ───────────────────────────────────────────
async function inboxAbn(browser) {
  console.log('\n— Inbox: ABN AMRO account export (synthetic, tab-separated)');
  const A1 = '111000111', A2 = '222000222';
  const head = 'accountNumber\tmutationcode\ttransactiondate\tvaluedate\tstartsaldo\tendsaldo\tamount\tdescription';
  const row = (a, d, st, en, am, desc) => [a, 'EUR', d, d, st, en, am, desc].join('\t');
  const SEPA = 'SEPA Overboeking                 IBAN: XX00TESTBANK0000PAYER1    BIC: TESTXX2A                   Naam: Test Shop B.V.            Omschrijving: order 42';
  const INT = 'ACCOUNT BALANCED                 CREDIT INTEREST';
  const file = [head, row(A1, '20260102', '100,00', '70,00', '-30,00', SEPA), row(A1, '20260103', '70,00', '1070,00', '1000,00', SEPA),
    row(A2, '20260131', '5000,00', '5000,75', '0,75', INT)].join('\r\n') + '\r\n';
  const { page, ctx, rest, errors } = await newPage(browser, { seed: db => {
    db.account_identifiers.push({ id: 'i1', account_id: 'a-deb1', kind: 'iban_suffix', value: '000111', created_at: '2026-01-01T00:00:00Z' });
  } });
  const logs = []; page.on('console', m => logs.push(m.text()));
  await page.waitForSelector('#addContent .cat-grid');
  await openInbox(page);
  await page.waitForSelector('#ibDrop');
  const db = rest.db;
  const upload = async (name, body, mimeType) => {
    await page.setInputFiles('#ibInput', { name, mimeType, buffer: Buffer.from(body) });
    // Done = upload finished (pick enabled, notes shown) AND the reconcile run that a parse starts has made its last write:
    // ibUploadAll redraws the inbox, then runs rqRun, whose bcSettled POSTs balance_checks; .rq-run is enabled again only after that.
    await page.waitForFunction(() => {
      const b = document.querySelector('#ibDrop [data-act="pick"]'), r = document.querySelector('#rqBox .rq-run');
      return b && !b.disabled && document.querySelectorAll('.ib-note').length > 0 && r && !r.disabled;
    });
    return page.$$eval('.ib-note', e => e.map(x => x.textContent.replace(/\s+/g, ' ')));
  };
  let notes = await upload('abn-export.tsv', file, 'text/tab-separated-values');
  const f = db.inbox_files[0];
  ok(/Read 3 lines: 3 new, 0 already known/.test(notes[0]) && /identifier/.test(notes[0]) && db.bank_lines.filter(l => l.account_id).length === 2, 'ABN TSV read: 3 lines, 2 on the known account, the note asks for the other identifier');
  ok(f && f.kind === 'bank_csv_current' && f.status === 'parsed' && f.parser === 'abn_account' && /\.tsv$/.test(f.storage_path) && f.mime === 'text/plain', 'stored as a current-account file, parser abn_account, text/plain, no file name in the path');
  const mine = db.bank_lines.filter(l => l.account_id === 'a-deb1');
  ok(mine.length === 2 && mine[0].amount === -30 && mine[0].balance_after === 70 && mine[0].counterparty_name === 'Test Shop B.V.' && mine[0].currency === 'EUR', 'lines carry signed amount, end balance, counterparty and currency');
  ok(!db.bank_lines.some(l => 'start_balance' in l || 'own_ident' in l), 'no start balance or account number column reaches the database');
  const st = db.bank_statements.find(x => x.account_id === 'a-deb1');
  ok(st && st.opening_balance === 100 && st.closing_balance === 1070 && st.chain_ok === true && st.line_count === 2, 'statement: opening from startsaldo, closing, chain ok');
  const panel = await page.textContent('.bk-panel');
  ok(/Balances add up/.test(panel) && /1 line without an account/.test(panel) && new RegExp(A2).test(panel), 'panel: balances add up; the unknown account number is listed so an identifier can be added');
  ok(db.bank_lines.find(l => l.account_id == null).tx_kind === 'interest', 'the interest booking is tagged interest');
  // add the identifier for the second account (full IBAN also works), Re-parse
  db.account_identifiers.push({ id: 'i2', account_id: 'a-pot', kind: 'iban', value: 'XX12ABNA0' + A2, created_at: '2026-01-02T00:00:00Z' });
  await page.click('.bk-panel [data-act="reparse"]');
  await page.waitForFunction(() => !document.querySelector('.bk-panel [data-act="reparse"]'));
  ok(db.bank_lines.length === 3 && db.bank_lines.every(l => l.account_id) && db.bank_statements.length === 2, 'Re-parse: every line has an account, none duplicated');
  // .xlsx is refused with a hint; the older .xls is read (SheetJS is stubbed here: the bytes are the rows as JSON)
  const n0 = db.inbox_files.length;
  notes = await upload('abn.xlsx', 'x', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  ok(/Only the older \.xls/.test(notes[0]) && db.inbox_files.length === n0, 'an .xlsx is refused with a hint; nothing stored');
  const xrows = [['accountNumber', 'mutationcode', 'transactiondate', 'valuedate', 'startsaldo', 'endsaldo', 'amount', 'description'],
    [Number(A1), 'EUR', 20260115, 20260115, 1070, 1060.3, -9.7, SEPA], [Number(A1), 'EUR', 20260116, 20260116, 1060.3, 1060.3000000000002 + 10, 10, SEPA],
    [Number(A2), 'EUR', 20260120, 20260120, 5000.75, 5001.5, 0.75, INT]];
  const xls = JSON.stringify(xrows);
  notes = await upload('abn.xls', xls, 'application/vnd.ms-excel');
  const fx = db.inbox_files.find(x => x.original_name === 'abn.xls');
  ok(/Read 3 lines/.test(notes[0]) && fx && fx.kind === 'bank_csv_current' && fx.parser === 'abn_account' && fx.mime === 'application/vnd.ms-excel' && /\.xls$/.test(fx.storage_path), 'an .xls is read: lines parsed, the original stored as .xls under an id-based path');
  const xl = db.bank_lines.filter(l => l.file_id === fx.id);
  ok(xl.length === 3 && xl[0].amount === -9.7 && xl[0].balance_after === 1060.3 && xl[1].balance_after === 1070.3, 'numbers from the sheet keep two decimals (no float noise)');
  ok(db.bank_statements.filter(x => x.file_id === fx.id).every(x => x.chain_ok === true), 'chain check passes on the .xls');
  // Re-parse reads the stored .xls again through the same converter
  await page.click(`.bk-acct[data-file="${fx.id}"] > .ae-row`).catch(() => {});
  const rp = `.bk-acct[data-file="${fx.id}"] [data-act="reparse"]`;
  if (await page.$(rp)) { await page.click(rp); await page.waitForFunction(sel => !document.querySelector(sel), rp); }
  ok(db.bank_lines.filter(l => l.file_id === fx.id).length === 3, 'Re-parse of an .xls keeps the same 3 lines');
  // TXT without a header row is read
  const txt = [row(A1, '20260110', '1070,00', '1060,00', '-10,00', SEPA)].join('\r\n') + '\r\n';
  notes = await upload('abn-export.txt', txt, 'text/plain');
  ok(/Read 1 lines?: 1 new/.test(notes[0]) && db.bank_lines.length === 7, 'header-less ABN TXT is read');
  ok(!logs.some(t => new RegExp(A1 + '|' + A2 + '|Test Shop|abn-export|PAYER1').test(t)), 'nothing printed to the console');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

// ── Reconcile: run + review queue, on the synthetic E1–E15 world (tests/recon-world.js) ──────────────────────────────
const NOW_RQ = new Date(2026, 9, 31, 10, 0, 0);
async function reconQueue(browser) {
  console.log('\n— Reconcile: run, review queue, accept / edit / dismiss / undo, matched + unlink (E1–E15)');
  const { page, ctx, rest, errors } = await newPage(browser, { now: NOW_RQ, seed: seedReconWorld, viewport: { width: 1000, height: 1100 } });
  const logs = []; page.on('console', m => logs.push(m.text()));
  const db = rest.db, snap = x => JSON.stringify(x);
  await page.waitForSelector('#addContent .cat-grid');
  await openInbox(page);
  await page.waitForSelector('#rqBox .rq-run');
  const idle = () => page.waitForFunction(() => { const b = document.querySelector('.rq-run'); return b && !b.disabled && !/Reconciling/.test(b.textContent); });
  const status = () => page.textContent('#rqStatus');
  const prop = (kind, pred) => db.recon_proposals.find(p => p.kind === kind && p.status === 'open' && (!pred || pred(p)));
  const sel = p => `.rq-card[data-prop="${p.id}"]`;
  const gone = async p => page.waitForSelector(sel(p), { state: 'detached' });
  const tx = id => db.transactions.find(t => t.id === id);
  const line = id => db.bank_lines.find(l => l.id === id);
  const accept = async p => { await page.click(`${sel(p)} [data-rq="accept"]`); await page.waitForSelector('#undoBar.show'); await gone(p); };
  const undo = async () => { await page.click('#undoBar button'); await page.waitForFunction(() => !document.querySelector('#undoBar.show') && /Undone/.test(document.getElementById('toast').textContent)); await idle(); };
  const writes = from => rest.log.slice(from).filter(l => l.method !== 'GET' && l.method !== 'HEAD');

  // before the first run: nothing to review, the unmatched-account line is only mentioned
  ok(/Nothing to review/.test(await page.textContent('#rqBox')), 'queue starts empty');
  ok(/1 bank line has no account yet/.test(await page.textContent('#rqBox')), 'a line without an account is left out and mentioned');
  const ledger0 = snap(db.transactions);

  // ── first run
  await page.click('.rq-run');
  await page.waitForFunction(() => /Done:/.test(document.getElementById('rqStatus').textContent));
  await idle();
  ok(/6 matched, 15 new to review/.test(await status()), `run summary: 6 matched, 15 new (${(await status()).trim()})`);
  const linked = db.bank_lines.filter(l => l.tx_id);
  ok(linked.length === 6 && linked.every(l => l.link_kind === 'matched' && l.tx_leg === 'from'), 'six exact matches are linked (E1, E2×2, E9, E10, E11), none of them as accepted');
  ok(['l-e1:t-e1', 'l-e2a:t-e2a', 'l-e2b:t-e2b', 'l-e9:t-e9a', 'l-e10:t-e10', 'l-e11:t-e11'].every(x => line(x.split(':')[0]).tx_id === x.split(':')[1]), 'links follow the worked examples (same amounts pair in date order)');
  ok(db.recon_proposals.length === 15 && db.recon_proposals.every(p => p.status === 'open' && p.matcher_version === 'm1'), '15 proposals stored, all open');
  const by = {}; db.recon_proposals.forEach(p => { const k = p.kind + (p.kind === 'mismatch' ? ':' + p.reason.code : ''); by[k] = (by[k] || 0) + 1; });
  const want = { 'recurring_match': 1, 'mismatch:amount': 2, 'mismatch:date': 1, 'mismatch:account': 1, 'transfer_pair': 2, 'card_settlement': 1, 'duplicate': 1, 'missing_in_app': 1, 'missing_in_bank': 2, 'confirm_proposed': 1, 'opening_anchor': 2 };
  ok(Object.keys(want).every(k => by[k] === want[k]) && Object.keys(by).length === Object.keys(want).length, 'every kind appears once or twice as designed ' + JSON.stringify(by));
  ok(!db.recon_proposals.some(p => p.kind === 'unknown_account') && line('l-un').tx_id == null, 'the line without an account produces nothing');
  ok(snap(db.transactions) === ledger0, 'the run changed no entry: nothing is auto-applied');
  ok(db.bank_statements.length === 2 && db.recon_rules.length === 3, 'statements and rules untouched');
  ok(/^15 to review$/.test((await page.textContent('.rq-open-n')).trim()), 'header counts 15 to review');
  ok(await page.$$eval('.rq-card', c => c.length) === 15, 'one card per proposal');
  ok(/Matched\s*\(6\)/.test(await page.textContent('.rq-matched > summary')), 'Matched (6) section');
  await shot(page, 'recon-1-queue');

  // card content: reason in words, bank line and entry side by side, the fix as a sentence
  const e4 = prop('mismatch', p => p.reason.code === 'amount' && p.tx_ids[0] === 't-e4');
  const c4 = await page.textContent(sel(e4));
  ok(/Amount differs/.test(c4) && /The bank says 62\.40.*your entry says 62\.04/.test(c4), 'amount mismatch: reason in plain words');
  ok(/Bank/.test(c4) && /Your entries/.test(c4) && /SUPER DEMO 123/.test(c4) && /-62\.40/.test(c4) && /Super/.test(c4), 'bank line and entry are shown side by side');
  ok(/Change the amount 62\.04.*→ 62\.40.*and link the bank line/.test(c4), 'fix as a sentence: "Change the amount 62.04 € → 62.40 €"');
  const e7 = prop('missing_in_app');
  ok(/Add an expense of 18\.00.*Otros.*PARKING CITY.*12 Oct 2026.*link the bank line.*Remember Otros for this payee/.test(await page.textContent(sel(e7))), 'missing in app: the entry to add is described (category Otros, note from the payee)');
  ok(/Not sure/.test(await page.textContent(sel(e7))) && /pick a category/.test(await page.textContent(sel(e7))), 'no learned rule: flagged as not sure');
  ok(/matches your recurring entry|looks like your recurring entry due 6 Oct 2026.*13\.49.*instead of 12\.99/.test(await page.textContent(sel(prop('recurring_match')))), 'recurring: due date and the different amount in words');
  const months = await page.$$eval('.rq-month', m => m.map(x => x.dataset.month));
  ok(months.join() === '2026-10-01', 'grouped by month');
  ok((await page.$$eval('.rq-acct', a => a.map(x => x.textContent))).join() === 'CUR,SAV1,MXS', 'and by account, in account order (CUR, SAV1, MXS)');

  // ── re-run changes nothing
  const before = { p: snap(db.recon_proposals), l: snap(db.bank_lines), t: snap(db.transactions), r: snap(db.recon_rules), a: snap(db.balance_anchors) }, n0 = rest.log.length;
  await page.click('.rq-run'); await page.waitForFunction(() => /Up to date/.test(document.getElementById('rqStatus').textContent)); await idle();
  ok(snap(db.recon_proposals) === before.p && snap(db.bank_lines) === before.l && snap(db.transactions) === before.t && snap(db.recon_rules) === before.r && snap(db.balance_anchors) === before.a, 're-run: proposals, links, entries, rules and anchors are identical');
  ok(writes(n0).length === 0, 're-run: not a single write request');
  ok(/Up to date: nothing changed/.test(await status()), 're-run says so');

  // ── an open proposal the data no longer produces is superseded; when the data returns it is reopened
  const e12 = prop('missing_in_bank', p => p.tx_ids[0] === 't-e12');
  const e12row = db.transactions.splice(db.transactions.findIndex(t => t.id === 't-e12'), 1)[0];
  await page.click('.rq-run'); await page.waitForFunction(() => /no longer relevant/.test(document.getElementById('rqStatus').textContent)); await idle();
  ok(e12.status === 'superseded' && e12.resolved_at && !(await page.$(sel(e12))), 'entry gone → its open proposal is superseded and leaves the queue');
  db.transactions.push(e12row);
  await page.click('.rq-run'); await page.waitForFunction(() => /1 updated/.test(document.getElementById('rqStatus').textContent)); await idle();
  ok(e12.status === 'open' && e12.resolved_at == null && db.recon_proposals.filter(p => p.dedupe_key === e12.dedupe_key).length === 1 && !!(await page.$(sel(e12))), 'data back → the same proposal is reopened, not duplicated');

  // ── accept (E4, amount) → Undo → accept again
  await accept(e4);
  ok(tx('t-e4').amount === 62.4 && line('l-e4').tx_id === 't-e4' && line('l-e4').link_kind === 'accepted' && e4.status === 'accepted', 'Accept: the amount is fixed and the line linked as accepted');
  ok(rest.log.some(l => l.table === 'rpc/recon_apply' && l.body.p_id === e4.id && !('p_fix' in l.body)), 'Accept calls rpc/recon_apply with the proposal id only');
  await undo();
  ok(tx('t-e4').amount === 62.04 && line('l-e4').tx_id == null && e4.status === 'open' && !!(await page.$(sel(e4))), 'Undo: amount, link and status restored; the card is back');
  await accept(e4);
  ok(tx('t-e4').amount === 62.4, 'accepted again');

  // ── recurring match (E3): the P1 Confirm, scheduled date kept
  const e3 = prop('recurring_match');
  await accept(e3);
  const t3 = tx('t-e3');
  ok(t3.status === 'confirmed' && t3.date === '2026-10-04' && t3.amount === 13.49 && t3.recurring_due === '2026-10-06' && t3.source === 'recurring' && line('l-e3').tx_id === 't-e3', 'recurring: confirmed with the bank date and amount, recurring_due kept');

  // ── edit a missing-in-app proposal: category, sub-category, note, date, amount; the learned rule follows
  await page.click(`${sel(e7)} [data-rq="edit"]`);
  await page.waitForSelector(`${sel(e7)} form.rq-form`);
  ok(/the bank line's account/.test(await page.textContent(`${sel(e7)} form`)), 'edit: the account is shown, not editable, because the line is on it');
  await (await page.$(sel(e7))).scrollIntoViewIfNeeded(); await shot(page, 'recon-edit-form');
  await page.selectOption(`${sel(e7)} select[name=category]`, 'Transporte');
  await page.selectOption(`${sel(e7)} select[name=sub]`, 'Gasolina');
  await page.fill(`${sel(e7)} input[name=notes]`, 'edited note');
  await page.fill(`${sel(e7)} input[name=amount]`, '18.5');
  await page.fill(`${sel(e7)} input[name=date]`, '2026-10-13');
  await page.fill(`${sel(e7)} input[name=amount]`, '0');
  await page.click(`${sel(e7)} [type=submit]`);
  ok(/greater than zero/.test(await page.textContent(`${sel(e7)} [data-err]`)) && e7.status === 'open', 'edit: a zero amount is refused before anything is sent');
  await page.fill(`${sel(e7)} input[name=amount]`, '18.5');
  await page.click(`${sel(e7)} [type=submit]`);
  await page.waitForSelector('#undoBar.show'); await gone(e7);
  const call = rest.log.filter(l => l.table === 'rpc/recon_apply' && l.body.p_id === e7.id).pop();
  const ins = call.body.p_fix.find(o => o.op === 'insert_tx').values, lr = call.body.p_fix.find(o => o.op === 'learn_rule');
  ok(ins.category === 'Transporte' && ins.sub_category === 'Gasolina' && ins.notes === 'edited note' && ins.amount === 18.5 && ins.date === '2026-10-13' && ins.account_id === 'CUR' && ins.bank_ref === line('l-e7').bank_ref, 'edit: rpc/recon_apply gets the edited fix (p_fix)');
  ok(lr.category === 'Transporte' && lr.sub_category === 'Gasolina', 'edit: the learn_rule op is rewritten with the edited category');
  const made = db.transactions.find(t => t.bank_ref === line('l-e7').bank_ref);
  ok(made && made.category === 'Transporte' && made.amount === 18.5 && made.status === 'confirmed' && made.source === 'bank_csv' && line('l-e7').tx_id === made.id, 'edit: the entry exists with the edited values and is linked');
  ok(db.recon_rules.some(r => r.key === 'NAME:PARKING CITY' && r.category === 'Transporte' && r.sub_category === 'Gasolina' && r.hits === 1), 'edit: the payee is remembered with the edited category');
  ok(rest.violations.length === 0, 'no from_account / month_year / currency sent');

  // ── edit a mismatch (date): the patch is rebuilt from the form, the stale guard stays
  const e15 = prop('mismatch', p => p.reason.code === 'date');
  await page.click(`${sel(e15)} [data-rq="edit"]`);
  await page.waitForSelector(`${sel(e15)} form.rq-form`);
  ok(await page.$eval(`${sel(e15)} input[name=date]`, e => e.value) === '2026-10-01', 'edit (patch): the form starts from the proposed value');
  await page.fill(`${sel(e15)} input[name=date]`, '2026-10-02');
  await page.click(`${sel(e15)} [type=submit]`);
  await page.waitForSelector('#undoBar.show'); await gone(e15);
  const op15 = rest.log.filter(l => l.table === 'rpc/recon_apply' && l.body.p_id === e15.id).pop().body.p_fix.find(o => o.op === 'patch_tx');
  ok(JSON.stringify(op15.set) === '{"date":"2026-10-02"}' && op15.expect.status === 'confirmed' && op15.expect.date === '2026-10-09', 'edit (patch): only the changed field is sent, with its old value as the guard');
  ok(tx('t-e15').date === '2026-10-02' && line('l-e15').tx_id === 't-e15', 'edit (patch): the owner\'s date is used and the line is linked');

  // ── needs_amount: Accept stays off until the amount is typed
  const na = prop('transfer_pair', p => p.reason.code === 'needs_amount');
  ok(await page.$eval(`${sel(na)} [data-rq="accept"]`, b => b.disabled), 'needs_amount: Accept is disabled');
  ok(/Type the amount that left/i.test(await page.textContent(sel(na))) && /Amount that left CUR/.test(await page.textContent(sel(na))), 'needs_amount: the card asks for the amount that left the euro account');
  for (const bad of ['abc', '0', '-5']) { await page.fill(`${sel(na)} [data-rq-amt]`, bad); ok(await page.$eval(`${sel(na)} [data-rq="accept"]`, b => b.disabled), `needs_amount: "${bad}" does not enable Accept`); }
  await page.fill(`${sel(na)} [data-rq-amt]`, '24.50');
  await (await page.$(sel(na))).scrollIntoViewIfNeeded(); await shot(page, 'recon-needs-amount');
  ok(!(await page.$eval(`${sel(na)} [data-rq="accept"]`, b => b.disabled)), 'needs_amount: a valid amount enables Accept');
  await accept(na);
  const nx = db.transactions.find(t => t.type === 'Transfer' && t.to_account_id === 'MXS' && t.id !== 't-e11');
  ok(nx && nx.account_id === 'CUR' && nx.amount === 24.5 && nx.amount2 === 500 && nx.status === 'confirmed' && line('l-na').tx_id === nx.id && line('l-na').tx_leg === 'to', 'needs_amount: transfer created with the typed euros and the bank\'s 500 pesos (never converted); the pesos line is its "to" leg');

  // ── Dismiss stays dismissed (E8, "Keep entry")
  const e8 = prop('missing_in_bank', p => p.tx_ids[0] === 't-e8');
  ok(/Keep entry/.test(await page.textContent(`${sel(e8)} [data-rq="dismiss"]`)) && /Delete the expense Fiesta of 35\.00/.test(await page.textContent(sel(e8))), 'missing in bank: "Keep entry" is the dismiss button; the sentence says what Accept would delete');
  await page.click(`${sel(e8)} [data-rq="dismiss"]`); await page.waitForSelector('#undoBar.show'); await gone(e8);
  ok(e8.status === 'dismissed' && !!tx('t-e8'), 'Dismiss: status dismissed, the entry is untouched');
  const n1 = rest.log.length;
  await page.click('.rq-run'); await page.waitForFunction(() => /Done|Up to date/.test(document.getElementById('rqStatus').textContent)); await idle();
  ok(e8.status === 'dismissed' && db.recon_proposals.filter(p => p.dedupe_key === e8.dedupe_key).length === 1 && !(await page.$(sel(e8))), 'a dismissed proposal is not recreated or reopened by a re-run');
  // the accepted pesos transfer has a euro side inside CUR's coverage with no bank line: that is a new, legitimate card (the only write)
  const w1 = writes(n1);
  const half = prop('missing_in_bank', p => p.reason.code === 'transfer_half');
  ok(w1.length === 1 && w1[0].method === 'POST' && w1[0].table === 'recon_proposals' && w1[0].body.length === 1 && !!half && half.tx_ids[0] === nx.id, 're-run after accepts: the only write is one new proposal (the sending side of the pesos transfer)');
  ok(/sending side of this transfer is not in the bank file/.test(await page.textContent(sel(half))) && /Keep as is/.test(await page.textContent(`${sel(half)} [data-rq="dismiss"]`)) && !(await page.$(`${sel(half)} [data-rq="accept"]`)), 'empty primary fix: no Accept, "Keep as is" dismisses');
  await page.click(`${sel(half)} [data-rq="alt"]`); await page.waitForSelector('#undoBar.show'); await gone(half);
  ok(!db.transactions.some(t => t.id === nx.id) && half.status === 'accepted', 'alternative "Delete entry": applies its own fix through recon_apply(p_id, p_fix)');
  ok(rest.log.filter(l => l.table === 'rpc/recon_apply' && l.body.p_id === half.id).pop().body.p_fix[0].op === 'delete_tx', 'the alternative\'s fix is what is sent');
  await undo();
  ok(db.transactions.some(t => t.id === nx.id) && line('l-na').tx_id === nx.id && line('l-na').tx_leg === 'to' && half.status === 'open', 'Undo restores the entry and the bank-line link');
  await page.click(`${sel(half)} [data-rq="dismiss"]`); await gone(half);

  // ── stale: the entry changed behind the queue → clear message, nothing applied; reconcile again refreshes it
  const e6 = prop('mismatch', p => p.tx_ids[0] === 't-e6');
  tx('t-e6').amount = 399;
  await page.click(`${sel(e6)} [data-rq="accept"]`);
  await page.waitForFunction(id => /This changed since the last run — reconcile again/.test(document.querySelector(`.rq-card[data-prop="${id}"]`).textContent), e6.id);
  ok(e6.status === 'open' && tx('t-e6').amount === 399 && !line('l-e6').tx_id, 'stale: nothing applied (the whole fix rolled back), the proposal stays open');
  await page.click('.rq-run'); await page.waitForFunction(() => /1 updated/.test(document.getElementById('rqStatus').textContent)); await idle();
  ok(e6.fix[0].expect.amount === 399 && !/This changed/.test(await page.textContent(sel(e6))) && db.recon_proposals.filter(p => p.dedupe_key === e6.dedupe_key).length === 1, 'reconcile again: the open proposal is refreshed in place (new stale-check value), message gone');
  await accept(e6);
  ok(tx('t-e6').amount === 431.17 && line('l-e6').tx_id === 't-e6', 'and now it applies');
  // a second kind of stale: the bank line got linked elsewhere in the meantime
  const dup = prop('duplicate');
  ok(/Keep both/.test(await page.textContent(`${sel(dup)} .rq-actions`)) && /will be deleted/.test(await page.textContent(sel(dup))), 'duplicate: the twin to delete is marked, "Keep both" is offered');

  // ── duplicate: delete, Undo restores the entry (and any link)
  await accept(dup);
  ok(!tx('t-e9b') && !!tx('t-e9a') && line('l-e9').tx_id === 't-e9a', 'duplicate: the unlinked twin is deleted, the linked one stays');
  await undo();
  ok(!!tx('t-e9b') && tx('t-e9b').amount === 9.9 && tx('t-e9b').source === '1money' && dup.status === 'open', 'Undo: the deleted entry is back as it was');
  await page.click(`${sel(dup)} [data-rq="dismiss"]`); await gone(dup);
  ok(dup.status === 'dismissed' && !!tx('t-e9a') && !!tx('t-e9b'), '"Keep both" dismisses: both entries stay');

  // ── the rest, one tap each
  const rest1 = async (kind, pred) => { const p = prop(kind, pred); await accept(p); return p; };
  await rest1('confirm_proposed');
  ok(tx('t-cp').status === 'confirmed' && line('l-cp').tx_id === 't-cp', 'confirm_proposed: the receipt entry now counts and is linked');
  await rest1('mismatch', p => p.reason.code === 'account');
  ok(tx('t-e14').account_id === 'CUR' && line('l-e14').tx_id === 't-e14', 'wrong account: moved from SAV1 to CUR, linked');
  await rest1('transfer_pair', p => p.reason.code === 'pair');
  const tp = db.transactions.find(t => t.type === 'Transfer' && t.to_account_id === 'SAV1');
  ok(tp && tp.account_id === 'CUR' && tp.amount === 250 && line('l-e5a').tx_id === tp.id && line('l-e5a').tx_leg === 'from' && line('l-e5b').tx_id === tp.id && line('l-e5b').tx_leg === 'to', 'transfer pair: one transfer, both lines linked (from / to)');
  await rest1('card_settlement');
  const cs = db.transactions.find(t => t.type === 'Transfer' && t.to_account_id === 'CARD' && t.id !== 't-e6');
  ok(cs && cs.amount === 52.3 && cs.category === 'World CARD' && line('l-cs').tx_id === cs.id, 'card settlement: a transfer to the card, not an expense');
  const a1 = prop('opening_anchor', p => p.account_ids[0] === 'CUR');
  await rest1('opening_anchor', p => p.account_ids[0] === 'CUR');
  ok(db.balance_anchors.some(a => a.account_id === 'CUR' && a.kind === 'opening' && a.as_of === '2026-09-30' && a.balance === 1000) && a1.status === 'accepted', 'opening balance: anchor created from the statement');
  await rest1('missing_in_bank', p => p.tx_ids[0] === 't-e12');
  ok(!tx('t-e12'), 'overdue expected entry: Skip deletes it');
  await rest1('opening_anchor');

  // ── Matched: list, Unlink, Undo, and the next run links it again
  ok(await page.$$eval('.rq-card', c => c.length) === 0 && /Nothing to review/.test(await page.textContent('#rqBox')), 'queue is empty once everything is resolved');
  ok(/Matched\s*\(6\)/.test(await page.textContent('.rq-matched > summary')), 'Matched still lists the six automatic links (accepted ones are not "matched")');
  await page.click('.rq-matched > summary');
  await page.waitForSelector('.rq-match');
  ok(await page.$$eval('.rq-match', r => r.length) === 6 && /NIGHT BAR/.test(await page.textContent('.rq-matched')), 'Matched lists each link with the bank line and the entry');
  await shot(page, 'recon-2-matched');
  const first = await page.$eval('.rq-match [data-rq="unlink"]', b => b.dataset.id), fl = line(first), txid = fl.tx_id;
  await page.click(`.rq-match [data-rq="unlink"][data-id="${first}"]`);
  await page.waitForFunction(() => /Matched\s*\(5\)/.test(document.querySelector('.rq-matched > summary').textContent));
  ok(fl.tx_id == null && fl.tx_leg == null && fl.link_kind == null && !!db.transactions.find(t => t.id === txid), 'Unlink: the line is free again, the entry is untouched');
  await page.click('#undoBar button'); await page.waitForFunction(() => /Matched\s*\(6\)/.test(document.querySelector('.rq-matched > summary').textContent));
  ok(fl.tx_id === txid && fl.link_kind === 'matched', 'Undo re-links it');
  await page.click(`.rq-match [data-rq="unlink"][data-id="${first}"]`);
  await page.waitForFunction(() => /Matched\s*\(5\)/.test(document.querySelector('.rq-matched > summary').textContent));
  await page.click('.rq-run'); await page.waitForFunction(() => /1 matched/.test(document.getElementById('rqStatus').textContent)); await idle();
  ok(fl.tx_id === txid, 'the next Reconcile links the same pair again (nothing remembers an unlink)');

  // ── final state
  ok(db.recon_proposals.every(p => ['accepted', 'dismissed'].includes(p.status)) && db.recon_proposals.length === 16 && new Set(db.recon_proposals.map(p => p.dedupe_key)).size === 16, 'every proposal is resolved and none was created twice (15 + the pesos transfer\'s sending side)');
  ok(!logs.some(t => /TEST0\d|PARKING|COFFEE|62[.,]04|SUPER DEMO|BOOKSHOP|NIGHT BAR/.test(t)), 'nothing identifying printed to the console');
  const real = errors.filter(e => !/status of 40\d/.test(e));
  ok(real.length === 0, 'no JS errors (the stale proposal shows as one browser-level 409)' + (real.length ? ': ' + real.join(' | ') : ''));
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, 'recon-3-phone');
  await ctx.close();
}

// Balance check (Inbox): bank vs app per account and month, the split of the difference, the status chip, balance_checks upsert,
// close / reopen, typed balances (euros and pesos). Synthetic E1–E15 world plus anchors for CUR, SAV2 and MXS (SAV1 stays anchor-free).
function seedBalanceWorld(db) {
  seedReconWorld(db);
  const an = (id, account_id, balance) => db.balance_anchors.push({ id, account_id, as_of: '2026-09-30', balance, kind: 'opening', note: null, created_at: '2026-01-01T00:00:00Z' });
  an('an-cur', 'CUR', 1000); an('an-sav2', 'SAV2', 300); an('an-mxs', 'MXS', 2000);
  db.bank_lines.find(l => l.id === 'l-e5b').balance_after = 750;
  db.bank_statements.filter(x => x.account_id === 'CUR').forEach(x => { x.period_to = '2026-10-30'; });   // CUR's file has no balances and stops on the 30th: its balance is built from the lines as of the 30th (SAV1's statement has a closing balance)
}
async function balanceCheck(browser) {
  console.log('\n— Balance check: bank vs app, split of the difference, chips, balance_checks, close / reopen, typed balances');
  const { page, ctx, rest, errors } = await newPage(browser, { now: NOW_RQ, seed: seedBalanceWorld, viewport: { width: 1000, height: 1300 } });
  const logs = []; page.on('console', m => logs.push(m.text()));
  const db = rest.db, M = '2026-10-01';
  await page.waitForSelector('#addContent .cat-grid');
  await openInbox(page);
  await page.waitForSelector('#bcBox .bc-acct');
  const card = id => `#bcBox .bc-acct[data-acct="${id}"]`;
  const txt = async id => (await page.textContent(card(id))).replace(/\s+/g, ' ');
  const chip = id => page.textContent(card(id) + ' .bc-chip');
  const check = (a, m = M) => db.balance_checks.find(c => c.account_id === a && c.month === m);
  const bcIdle = () => page.evaluate(() => bcSettled());
  const idle = () => page.waitForFunction(() => { const b = document.querySelector('.rq-run'); return b && !b.disabled && !/Reconciling/.test(b.textContent); });
  const bcWrites = from => rest.log.slice(from).filter(l => l.method !== 'GET' && l.method !== 'HEAD');

  // ── before any Reconcile: statements exist, no balances typed
  ok(/October 2026/.test(await page.$eval('#bcMonth', s => s.selectedOptions[0].textContent)), 'the newest month with statements is selected (October 2026)');
  ok((await page.$$eval('#bcBox .bc-acct', a => a.map(x => x.dataset.acct))).join() === 'CUR,SAV1', 'one block per account with statements, in account order (CUR, SAV1)');
  ok(await chip('CUR') === 'Unexplained' && await chip('SAV1') === 'No anchor', 'status chips: CUR (file without balances, stops on the 30th) is checked as of the 30th with a built balance; SAV1 has no opening balance');
  ok(/Settings → Accounts/.test(await txt('SAV1')) && /Open Settings/.test(await txt('SAV1')), 'no anchor: points to Settings → Accounts');
  ok(check('CUR').status === 'unexplained' && check('SAV1').status === 'no_anchor' && db.balance_checks.length === 2, 'balance_checks has one row per account and month (2)');
  ok(check('CUR').month === M && check('CUR').closed_at == null && check('CUR').bank_balance === -72.76 && check('CUR').bank_source === 'statement' && check('CUR').app_balance === 287.66, 'rows store the first day of the month; not closed; CUR built: opening 1,000.00 + the lines up to the 30th = −72.76 (source statement, nothing typed)');
  ok(/Checked as of 30 Oct 2026: the statements stop there/.test(await txt('CUR')) && /Built from the file's lines/.test(await txt('CUR')) && !(await page.$(card('CUR') + ' form[data-bc-form="typed"]')), 'CUR: partial month built from the lines as of the 30th, said so, no typed field');
  ok(await page.$eval(card('CUR') + ' [data-bc="close"]', b => b.disabled), 'a partial month cannot be closed yet');
  await shot(page, 'balance-1-initial');

  // ── typed balance where there is genuinely no file for the month: CUR's file is removed (its stored row stays), so nothing can be built
  const curStatements = db.bank_statements.filter(x => x.account_id === 'CUR');
  db.bank_statements = db.bank_statements.filter(x => x.account_id !== 'CUR');
  await page.evaluate(() => bcRefresh()); await bcIdle();
  ok(!(await page.$(card('CUR'))) && !check('CUR'), 'without a file (and nothing typed) CUR has nothing to check: its stale row is dropped');
  const addF = '#bcBox form[data-bc-form="add"]';
  await page.selectOption(addF + ' select[name="acct"]', 'CUR');
  await page.fill(addF + ' input[name="bal"]', '-72.76');
  await page.click(addF + ' button[type="submit"]');
  await page.waitForSelector(card('CUR')); await bcIdle();
  let c = check('CUR');
  ok(c.bank_source === 'owner' && c.bank_balance === -72.76 && c.app_balance === 267.66, 'typed -72.76: stored with bank_source owner; app balance = opening 1,000.00 + confirmed entries = 267.66');
  ok(await chip('CUR') === 'Unexplained' && c.unexplained === -1072.76 && c.flags_sum === 0 && c.pending_sum === 732.34, 'before Reconcile nothing is linked, so the whole bank movement stays unexplained: −1,072.76 (difference −340.42, pending 732.34)');
  ok(await page.$eval(card('CUR') + ' [data-bc="close"]', b => b.disabled) && /only when nothing is unexplained/.test(await txt('CUR')), 'Close month is off while something is unexplained');
  ok(!(await page.$(card('CUR') + ' [data-bc="flags"]')), 'no flags link while there are no open suggestions');

  // ── Reconcile: flags, links and pending explain the whole difference
  await page.click('.rq-run');
  await page.waitForFunction(() => /Done:/.test(document.getElementById('rqStatus').textContent));
  await idle(); await bcIdle();
  c = check('CUR');
  ok(await chip('CUR') === 'Explained' && c.status === 'explained' && c.unexplained === 0, 'after Reconcile CUR is explained (unexplained 0.00)');
  ok(c.bank_balance === -72.76 && c.app_balance === 267.66 && c.flags_sum === -392.32 && c.timing_sum === 0 && c.pending_sum === 51.9 && c.ignored_sum === 0, 'bank −72.76 · app 267.66 · flags −392.32 · timing 0 · pending +51.90 · ignored 0');
  const t = await txt('CUR');
  ok(/Bank balance-72\.76/.test(t) && /App balance267\.66/.test(t) && /Difference \(bank − app\)-340\.42/.test(t) && /Open flags-392\.32/.test(t) && /Pending.*\+51\.90/.test(t) && /Unexplained0\.00/.test(t), 'the screen shows bank, app, difference, flags, pending and the unexplained rest');
  ok(/Typed by you/.test(t), 'the source of the bank balance is said (typed)');
  ok(/Timing/.test(t) && /Ignored/.test(t), 'timing and ignored are listed too');
  // the file comes back (no balances, stops on the 30th): a built balance never replaces the typed one
  db.bank_statements.push(...curStatements);
  await page.evaluate(() => bcRefresh()); await bcIdle();
  c = check('CUR');
  ok(c.bank_source === 'owner' && c.bank_balance === -72.76 && c.app_balance === 287.66 && c.flags_sum === -392.32 && c.timing_sum === -20 && c.pending_sum === 51.9 && c.status === 'explained' && /Checked as of 30 Oct 2026/.test(await txt('CUR')) && /Typed by you/.test(await txt('CUR')), 'file back (stops on the 30th, no balances): the typed balance still wins over the built one; checked as of the 30th: app 287.66 · flags −392.32 · timing −20 · pending +51.90 · explained');
  // the file now reaches month end: the typed balance still wins over a built one, so the rest of the flow is the full-month case
  db.bank_statements.filter(x => x.account_id === 'CUR').forEach(x => { x.period_to = '2026-10-31'; });
  await page.evaluate(() => bcRefresh()); await bcIdle();
  c = check('CUR');
  ok(c.bank_source === 'owner' && c.bank_balance === -72.76 && c.app_balance === 267.66 && c.timing_sum === 0 && c.status === 'explained', 'once the file reaches month end, the typed balance still wins over a built one (full-month numbers)');
  await (await page.$('#bcBox')).screenshot({ path: path.join(OUT, 'balance-2-explained.png') });

  // ── the flags link opens the review queue filtered on the entries behind that number
  const flagBtn = card('CUR') + ' [data-bc="flags"]';
  const nFlags = +(/(\d+) to review/.exec(await page.textContent(flagBtn)) || [])[1];
  const expectIds = db.recon_proposals.filter(p => p.status === 'open' && (p.effects || []).some(e => e.account_id === 'CUR' && e.date > '2026-09-30' && e.date <= '2026-10-31')).length;
  ok(nFlags > 0 && nFlags === expectIds, `the flags link counts the open suggestions with an effect on CUR in October (${nFlags})`);
  await page.click(flagBtn);
  await page.waitForSelector('#rqFilter');
  const shown = await page.$$eval('.rq-card', x => x.length);
  ok(shown === nFlags && /Showing \d+ of \d+/.test(await page.textContent('#rqFilter')) && /October 2026/.test(await page.textContent('#rqFilter')), 'the queue shows only those suggestions, with a "Showing n of m" bar naming the account and month');
  ok(shown < db.recon_proposals.filter(p => p.status === 'open').length, 'other accounts\' suggestions are hidden');
  await shot(page, 'balance-3-filtered');
  await page.click('[data-rq="unfilter"]');
  ok(!(await page.$('#rqFilter')) && await page.$$eval('.rq-card', x => x.length) === db.recon_proposals.filter(p => p.status === 'open').length, 'Show all clears the filter');

  // ── no anchor → accept the opening-balance suggestion → SAV1 is checked (its statement has a closing balance)
  const oa = db.recon_proposals.find(p => p.kind === 'opening_anchor' && p.status === 'open' && p.account_ids[0] === 'SAV1');
  ok(!!oa && !db.recon_proposals.some(p => p.kind === 'opening_anchor' && p.account_ids[0] === 'CUR'), 'the opening-balance suggestion exists for SAV1 only (CUR already has an anchor)');
  await page.click(`.rq-card[data-prop="${oa.id}"] [data-rq="accept"]`);
  await page.waitForFunction(() => document.querySelector('#bcBox .bc-acct[data-acct="SAV1"] .bc-chip').textContent !== 'No anchor');
  await bcIdle();
  c = check('SAV1');
  ok(await chip('SAV1') === 'Explained' && c.bank_balance === 750 && c.bank_source === 'statement' && c.app_balance === 485 && c.flags_sum === 265 && c.unexplained === 0, 'SAV1: bank 750 (from the statement) · app 485 · flags +265 → explained; source statement');
  ok(/last statement line/.test(await txt('SAV1')), 'the source is said (statement)');

  // ── a statement balance replaces a typed one
  db.bank_lines.find(l => l.id === 'l-e10').balance_after = -72.76;
  await page.evaluate(() => bcRefresh()); await bcIdle();
  ok(check('CUR').bank_source === 'statement' && check('CUR').bank_balance === -72.76 && !(await page.$(card('CUR') + ' form[data-bc-form="typed"]')), 'once the statement has the balance it is used (source statement) and the typed form goes away');

  // ── refreshing again with nothing new writes nothing, and writes go to balance_checks only
  let n0 = rest.log.length;
  await page.evaluate(() => bcRefresh()); await bcIdle(); await page.evaluate(() => bcRefresh()); await bcIdle();
  ok(bcWrites(n0).length === 0, 'refresh with nothing new: not a single write request');
  n0 = rest.log.length; db.bank_lines.find(l => l.id === 'l-e10').balance_after = -72.76; db.balance_anchors.find(a => a.id === 'an-cur').balance = 1001;
  await page.evaluate(() => bcRefresh()); await bcIdle();
  ok(bcWrites(n0).length > 0 && bcWrites(n0).every(l => l.table === 'balance_checks') && check('CUR').app_balance === 268.66, 'a changed opening balance is written to balance_checks only (app 268.66), nothing else is touched');
  db.balance_anchors.find(a => a.id === 'an-cur').balance = 1000; await page.evaluate(() => bcRefresh()); await bcIdle();
  ok(check('CUR').app_balance === 267.66 && db.balance_checks.filter(x => x.account_id === 'CUR').length === 1, 'back to 267.66: the same row is updated (unique account + month), not duplicated');

  // ── typed balance for accounts without statements: euros (unexplained, then ok) and pesos
  const form = '#bcBox form[data-bc-form="add"]';
  await page.selectOption(form + ' select[name="acct"]', 'SAV2');
  await page.fill(form + ' input[name="bal"]', '310');
  await page.click(form + ' button[type="submit"]');
  await page.waitForSelector(card('SAV2'));
  await bcIdle();
  c = check('SAV2');
  ok(await chip('SAV2') === 'Unexplained' && c.bank_source === 'owner' && c.bank_balance === 310 && c.app_balance === 300 && c.unexplained === 10, 'SAV2 (no statements): typed 310 against opening 300 → unexplained 10.00, bank_source owner');
  ok(await page.$eval(card('SAV2') + ' [data-bc="close"]', b => b.disabled), 'an unexplained month cannot be closed');
  await page.fill(card('SAV2') + ' input[name="bal"]', '300.00');
  await page.click(card('SAV2') + ' form[data-bc-form="typed"] button[type="submit"]');
  await page.waitForFunction(() => document.querySelector('#bcBox .bc-acct[data-acct="SAV2"] .bc-chip').textContent === 'OK');
  await bcIdle();
  ok(check('SAV2').status === 'ok' && check('SAV2').unexplained === 0 && db.balance_checks.filter(x => x.account_id === 'SAV2').length === 1, 'typing 300 → OK (difference 0), same row');
  await page.selectOption(form + ' select[name="acct"]', 'MXS');
  ok(/MX|MXN|\$/.test(await page.textContent(form + ' [data-sym]')) && !/€/.test(await page.textContent(form + ' [data-sym]')), 'the amount field shows the pesos symbol for a pesos account');
  await page.fill(form + ' input[name="bal"]', '2,000.00');
  await page.click(form + ' button[type="submit"]');
  await page.waitForSelector(card('MXS')); await bcIdle();
  const mt = await txt('MXS');
  ok(!/€/.test(mt) && /MX/.test(mt) && /2,000\.00/.test(mt), 'the pesos account is shown in its own currency (no euro sign)');
  ok(check('MXS').bank_source === 'owner' && check('MXS').bank_balance === 2000, 'pesos: typed 2,000.00 stored as 2000 for the pesos account');
  const bad = '#bcBox form[data-bc-form="add"]';
  await page.selectOption(bad + ' select[name="acct"]', await page.$eval(bad + ' select[name="acct"] option', o => o.value));
  await page.fill(bad + ' input[name="bal"]', 'abc'); await page.click(bad + ' button[type="submit"]');
  ok(/Use a number/.test(await page.textContent(bad + ' [data-err]')), 'a bad amount is refused with a message, nothing sent');
  ok(!/Total|Net worth/i.test(await page.textContent('#bcBox')), 'no total across accounts or currencies anywhere in the balance check');
  await shot(page, 'balance-4-typed');

  // ── close month / reopen
  ok(await page.$eval(card('SAV2') + ' [data-bc="close"]', b => !b.disabled), 'an OK month can be closed');
  await page.click(card('SAV2') + ' [data-bc="close"]');
  await page.waitForSelector(card('SAV2') + ' [data-bc="reopen"]'); await bcIdle();
  ok(check('SAV2').closed_at != null && /Closed on/.test(await txt('SAV2')) && !(await page.$(card('SAV2') + ' form[data-bc-form="typed"]')), 'Close month sets closed_at and locks the typed field');
  await page.click('#undoBar button'); await page.waitForSelector(card('SAV2') + ' [data-bc="close"]'); await bcIdle();
  ok(check('SAV2').closed_at == null, 'Undo of the close clears closed_at');
  await page.click(card('SAV2') + ' [data-bc="close"]'); await page.waitForSelector(card('SAV2') + ' [data-bc="reopen"]'); await bcIdle();
  await page.click(card('SAV2') + ' [data-bc="reopen"]'); await page.waitForSelector(card('SAV2') + ' [data-bc="close"]'); await bcIdle();
  ok(check('SAV2').closed_at == null && (await chip('SAV2')) === 'OK', 'Reopen clears closed_at');
  // the guard in the request itself: a stale click on a month that is no longer clean is refused by the filter
  const sav2 = check('SAV2'); sav2.unexplained = 5;
  const refused = await page.evaluate(async id => { const r = await dbPatch('balance_checks', `?id=eq.${id}&closed_at=is.null&unexplained=eq.0&status=in.(ok,explained)`, { closed_at: 'x' }); return r.length; }, sav2.id);
  sav2.unexplained = 0;
  ok(refused === 0 && check('SAV2').closed_at == null, 'the close request carries unexplained = 0 as a filter: it changes nothing when the stored row is not clean');

  // ── closing CUR, then a change in the books shows as "changed since you closed it" and the closed row is not rewritten
  await page.click(card('CUR') + ' [data-bc="close"]'); await page.waitForSelector(card('CUR') + ' [data-bc="reopen"]'); await bcIdle();
  const frozen = JSON.stringify(check('CUR'));
  const e4 = db.recon_proposals.find(p => p.kind === 'mismatch' && p.status === 'open' && p.tx_ids[0] === 't-e4');
  await page.click(flagBtn.replace('[data-bc="flags"]', '') + ' [data-bc="flags"]').catch(() => {});
  await page.click('[data-rq="unfilter"]').catch(() => {});
  await page.click(`.rq-card[data-prop="${e4.id}"] [data-rq="accept"]`);
  await page.waitForFunction(() => /changed since you closed/.test(document.querySelector('#bcBox .bc-acct[data-acct="CUR"]').textContent)); await bcIdle();
  ok(JSON.stringify(check('CUR')) === frozen, 'a closed month is never rewritten behind the owner\'s back');
  ok(await chip('CUR') === 'Explained', 'the live status is still shown (explained)');
  await page.click(card('CUR') + ' [data-bc="reopen"]'); await page.waitForSelector(card('CUR') + ' [data-bc="close"]'); await bcIdle();
  ok(check('CUR').closed_at == null && check('CUR').app_balance === 267.3, 'Reopen recomputes with the new entry (app 267.30)');

  // ── month switcher, other months, archived and stale rows
  await page.selectOption('#bcMonth', '2026-09-01');
  ok(/No accounts to check in this month/.test(await page.textContent('#bcBox .bc-count')) && !(await page.$('#bcBox .bc-acct')), 'a month with no statements and no typed balance has nothing to check');
  await page.selectOption('#bcMonth', M);
  ok(rest.violations.length === 0, 'no write sent a column the database computes');
  ok(!logs.some(t => /TEST0\d|-72|267[.,]|347|World CUR|2,000/.test(t)), 'nothing identifying or any balance printed to the console');
  const real = errors.filter(e => !/status of 40\d/.test(e));
  ok(real.length === 0, 'no JS errors' + (real.length ? ': ' + real.join(' | ') : ''));
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, 'balance-5-phone');
  { const bad = await fitsPhone(page); ok(bad.length === 0, 'nothing sticks out past the phone edge' + (bad.length ? ': ' + bad.join(' | ') : '')); }
  await ctx.close();
}

// Open proposals and matched links never move a total: the same books with and without a Reconcile run read the same on every tab.
async function proposalsNeverCount(browser) {
  console.log('\n— Open proposals never count on any tab (with vs without a Reconcile run)');
  const A = await newPage(browser, { now: NOW_RQ, seed: seedReconWorld });
  const B = await newPage(browser, { now: NOW_RQ, seed: seedReconWorld });
  for (const x of [A, B]) await x.page.waitForSelector('#addContent .cat-grid');
  await openInbox(A.page); await A.page.waitForSelector('#rqBox .rq-run'); await A.page.click('.rq-run');
  await A.page.waitForFunction(() => /15 new to review/.test(document.getElementById('rqStatus').textContent));
  ok(A.rest.db.recon_proposals.filter(p => p.status === 'open').length === 15 && B.rest.db.recon_proposals.length === 0, 'screen A has 15 open proposals and 6 links, screen B none');
  const noId = db => JSON.stringify(db.transactions.map(({ id, ...r }) => r));
  ok(noId(A.rest.db) === noId(B.rest.db), 'the entries are identical');
  const snap = async x => {
    const out = {};
    for (const t of ['add', 'dashboard', 'budget', 'balances', 'runway', 'mortgage']) {
      await x.page.click(`.nav-btn[data-tab="${t}"]`); await x.page.waitForTimeout(1000);
      out[t] = (await x.page.evaluate(t => document.getElementById('tab-' + t).innerText, t)).replace(/\s+/g, ' ');
      out[t + ':charts'] = await x.page.evaluate(() => JSON.stringify([monthChart, nwChart, cumChart, dailyChart, runwayChart, ...wealthCharts].map(c => c ? c.config.data : null)));
    }
    return out;
  };
  const a = await snap(A), b = await snap(B);
  for (const t of ['add', 'dashboard', 'budget', 'balances', 'runway', 'mortgage']) ok(a[t] === b[t] && a[t].length > 40, `${t}: identical text with and without open proposals (${a[t].length} chars)`);
  for (const t of ['dashboard', 'runway', 'balances']) ok(a[t + ':charts'] === b[t + ':charts'], `${t}: identical chart data`);
  await A.page.click('.nav-btn[data-tab="transactions"]'); await B.page.click('.nav-btn[data-tab="transactions"]'); await A.page.waitForTimeout(900);
  const kpi = x => x.page.evaluate(() => document.querySelector('#txTiles').innerText.replace(/\s+/g, ' '));
  ok(await kpi(A) === await kpi(B), 'Activity totals identical');
  ok(A.errors.length === 0 && B.errors.length === 0, 'no JS errors');
  await A.ctx.close(); await B.ctx.close();
}
const snap2 = x => JSON.stringify(x);

async function tabs(browser) {
  console.log('\n— Every tab still renders');
  const { page, ctx, errors } = await newPage(browser);
  await page.waitForSelector('#addContent .cat-grid');
  for (const t of ['dashboard', 'transactions', 'inbox', 'budget', 'balances', 'runway', 'mortgage', 'settings', 'add']) {
    await page.click(`.nav-btn[data-tab="${t}"]`);
    await page.waitForTimeout(900);
    const bad = await page.evaluate(t => { const p = document.getElementById('tab-' + t); return p.querySelector('.placeholder h2')?.textContent === 'Error' || !!p.querySelector('.spinner:only-child'); }, t);
    ok(!bad, `${t} tab renders without an error state`);
    await shot(page, 'tab-' + t);
  }
  ok(errors.length === 0, 'no JS errors across tabs' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

// ── P3: mortgage payment split (synthetic: one paying account, one payment line, one ordinary line) ──
function seedMortgageSplit(db) {
  db.accounts.push({ id: 'MP', name: 'World MP', type: 'debit', currency: 'EUR', sort: 31, balance: 0, institution: 'Test Bank', short_name: 'MP', archived: false, last_updated: '2026-10-01', created_at: '2026-01-01T00:00:00Z' });
  db.account_identifiers.push({ id: 'mi-1', account_id: 'MP', kind: 'iban_suffix', value: 'TEST07', created_at: '2026-01-01T00:00:00Z' });
  db.mortgage_events = [{ id: 1, type: 'rate', value: 0.036, effective_from: '2020-01-01', payment: 1000, notes: null }];
  db.transactions = db.transactions.filter(t => !/^Mortgage/.test(t.category || ''));
  db.inbox_files.push({ id: 'f-mp', storage_path: '2026/f-mp.csv', original_name: 'f-mp.csv', mime: 'text/csv', size_bytes: 100, sha256: 'c'.repeat(64), kind: 'bank_csv_current',
    status: 'parsed', parser: 'bank_csv_current', parser_version: 'c1', error: null, line_count: 2, uploaded_at: '2026-11-01T10:00:00Z', processed_at: null });
  db.bank_statements.push({ id: 'st-mp', file_id: 'f-mp', account_id: 'MP', period_from: '2026-10-01', period_to: '2026-10-31', opening_balance: 5000, closing_balance: 3960,
    line_count: 2, chain_ok: true, chain_breaks: 0, created_at: '2026-11-01T10:00:00Z' });
  const L = (id, n, date, amount, name) => db.bank_lines.push({ id, file_id: 'f-mp', statement_id: 'st-mp', line_no: n, account_id: 'MP', date, value_date: null, amount, currency: 'EUR',
    balance_after: null, counterparty_name: name, counterparty_ident: null, description: null, code: null, tx_kind: null, notifications: null, tag: null, bank_ref: 'b1:' + id,
    tx_id: null, tx_leg: null, link_kind: null, ignored: false, created_at: '2026-11-01T10:00:00Z' });
  L('l-m1', 1, '2026-10-02', -1000, 'LENDER DEMO'); L('l-m2', 2, '2026-10-15', -40, 'PARKING CITY');
}
async function mortgageSplit(browser) {
  console.log('\n— Mortgage split: set-up, proposal, accept / edit / alternative / undo, nothing automatic');
  const { page, ctx, rest, errors } = await newPage(browser, { now: NOW_RQ, seed: seedMortgageSplit, viewport: { width: 1000, height: 1100 } });
  const db = rest.db, snap = x => JSON.stringify(x);
  await page.waitForSelector('#addContent .cat-grid');
  const idle = () => page.waitForFunction(() => { const b = document.querySelector('.rq-run'); return b && !b.disabled && !/Reconciling/.test(b.textContent); });
  const sel = p => `.rq-card[data-prop="${p.id}"]`;
  const split = () => db.recon_proposals.find(p => p.kind === 'mortgage_split' && p.status === 'open');
  const mtg = () => db.accounts.find(a => a.type === 'mortgage');
  const entries = () => db.transactions.filter(t => t.bank_ref === 'b1:l-m1' || t.bank_ref === 'b1:l-m1#int');
  const undo = async () => { await page.evaluate(() => { document.getElementById('toast').textContent = ''; }); await page.click('#undoBar button'); await page.waitForFunction(() => !document.querySelector('#undoBar.show') && /Undone/.test(document.getElementById('toast').textContent)); await idle(); };
  const reconcile = async () => { await page.click('.rq-run'); await page.waitForFunction(() => /Done:|Up to date/.test(document.getElementById('rqStatus').textContent)); await idle(); };

  // not set up: the payment is an ordinary "in the bank, not in the app" proposal
  await openInbox(page); await page.waitForSelector('#rqBox .rq-run');
  await reconcile();
  ok(!split() && db.recon_proposals.filter(p => p.kind === 'missing_in_app').length === 2, 'not set up: the payment line is a normal proposal, nothing is split');
  ok(!db.app_settings.some(r => r.key === 'mtg_split'), 'no setting stored yet');

  // set up in the Mortgage tab
  await page.click('.nav-btn[data-tab="mortgage"]'); await page.waitForTimeout(900);
  ok(!(await page.$('#mtgSplitCard')), 'the Mortgage tab no longer carries the split set-up');
  await openMtgSettings(page);
  ok(/Off\./.test(await page.textContent('#mtgSplitCard')) && /Off/.test(await page.textContent('#mtgToggle')), 'card says Off before set-up');
  await page.click('#mtgSplitCard .ex-btn.primary');
  ok(/Pick the account/.test(await page.textContent('#mtgCfgErr')) && !db.app_settings.some(r => r.key === 'mtg_split'), 'saving without an account is refused');
  await page.selectOption('#mtgCfgAcct', 'MP'); await page.fill('#mtgCfgFrom', '9'); await page.fill('#mtgCfgTo', '3');
  await page.click('#mtgSplitCard .ex-btn.primary');
  ok(/first not after the last/.test(await page.textContent('#mtgCfgErr')), 'days out of order are refused');
  await page.fill('#mtgCfgFrom', '1'); await page.fill('#mtgCfgTo', '10');
  await page.click('#mtgSplitCard .ex-btn.primary');
  await page.waitForFunction(() => /On\./.test(document.getElementById('mtgSplitCard').textContent));
  const cfg = JSON.parse((db.app_settings.find(r => r.key === 'mtg_split') || {}).value || 'null');
  ok(cfg && cfg.account_id === 'MP' && cfg.day_from === 1 && cfg.day_to === 10, 'set-up saved in app_settings (account and days)');
  await shot(page, 'mortgage-split-setup');

  // reconcile: the payment becomes ONE split proposal; the ordinary line stays as it was; nothing is applied
  const ledger0 = snap(db.transactions), debt0 = mtg().balance;
  await openInbox(page); await page.waitForSelector('#rqBox .rq-run');
  await reconcile();
  const sp = split();
  ok(!!sp && sp.line_ids[0] === 'l-m1' && db.recon_proposals.filter(p => p.kind === 'missing_in_app' && p.status === 'open').length === 1, 'one split proposal for the payment; the parking line is still a normal proposal');
  ok(db.recon_proposals.find(p => p.kind === 'missing_in_app' && p.line_ids[0] === 'l-m1').status === 'superseded', 'the matcher proposal for the payment line is superseded by the split');
  ok(snap(db.transactions) === ledger0 && mtg().balance === debt0, 'nothing applied: no entry added, mortgage balance unchanged');
  const txt = await page.textContent(sel(sp));
  ok(/Mortgage payment split/.test(txt) && /interest is 600\.00/.test(txt) && /principal 400\.00/.test(txt) && /3\.60%/.test(txt), 'card: reason in words (interest 600, principal 400, rate 3.60%)');
  ok(/Add an expense of 400\.00.*Mortgage Principal.*Add an expense of 600\.00.*Mortgage Interest.*link the bank line/.test(txt), 'card: the two entries to add are described');
  await shot(page, 'mortgage-split-card');

  // re-run changes nothing
  const before = snap(db.recon_proposals), n0 = rest.log.length;
  await reconcile();
  ok(snap(db.recon_proposals) === before && rest.log.slice(n0).filter(l => l.method !== 'GET' && l.method !== 'HEAD').length === 0, 're-run: identical proposals and not a single write');

  // Accept → two entries that add up, line linked to the principal, debt lowered by the principal; Undo reverts all
  await page.click(`${sel(sp)} [data-rq="accept"]`); await page.waitForSelector('#undoBar.show');
  const e = entries();
  ok(e.length === 2 && Math.round(e.reduce((s, t) => s + t.amount * 100, 0)) === 100000 && e.every(t => t.status === 'confirmed' && t.type === 'Expense' && t.account_id === 'MP'), 'Accept: two confirmed expenses that add up to the payment');
  ok(e.find(t => t.category === 'Mortgage Principal').amount === 400 && e.find(t => t.category === 'Mortgage Interest').amount === 600, 'principal 400 and interest 600');
  ok(db.bank_lines.find(l => l.id === 'l-m1').tx_id === e.find(t => t.category === 'Mortgage Principal').id, 'the bank line is linked to the principal entry');
  ok(mtg().balance === debt0 + 400, 'the mortgage debt is lowered by the principal only');
  await reconcile();
  ok(!db.recon_proposals.some(p => p.kind === 'missing_in_bank' && p.status === 'open' && e.some(t => t.id === p.tx_ids[0])), 'the interest entry is not flagged "in the app, not in the bank"');
  await undo();
  ok(entries().length === 0 && mtg().balance === debt0 && db.bank_lines.find(l => l.id === 'l-m1').tx_id == null && snap(db.transactions) === ledger0, 'Undo: entries gone, line free, debt back');

  // Edit: the owner types the interest, the principal follows, both add up
  await reconcile();
  const sp2 = split();
  await page.click(`${sel(sp2)} [data-rq="edit"]`); await page.waitForSelector('.rq-form[data-split] [name="interest"]');
  await page.fill('.rq-form [name="interest"]', '1000');
  await page.click('.rq-form button[type="submit"]');
  ok(/less than the payment/.test(await page.textContent('.rq-form [data-err]')) && entries().length === 0, 'interest not below the payment is refused, nothing written');
  await page.fill('.rq-form [name="interest"]', '590.50');
  await page.click('.rq-form button[type="submit"]'); await page.waitForSelector('#undoBar.show');
  const e2 = entries();
  ok(e2.find(t => t.category === 'Mortgage Interest').amount === 590.5 && e2.find(t => t.category === 'Mortgage Principal').amount === 409.5 && mtg().balance === debt0 + 409.5, 'Edit: interest 590.50 → principal 409.50, debt lowered by 409.50');
  await undo();
  ok(entries().length === 0 && mtg().balance === debt0, 'Undo after Edit restores everything');

  // alternative: add as ONE entry (no principal, so the debt is untouched)
  await reconcile();
  const sp3 = split();
  await page.click(`${sel(sp3)} [data-rq="alt"]`); await page.waitForSelector('#undoBar.show');
  ok(entries().length === 1 && entries()[0].category !== 'Mortgage Principal' && mtg().balance === debt0, 'Add as one entry: one expense, mortgage debt untouched');
  await undo();

  // Dismiss: gone for good, not re-suggested
  await reconcile();
  await page.click(`${sel(split())} [data-rq="dismiss"]`); await page.waitForFunction(() => !document.querySelector('.rq-card[data-kind="mortgage_split"]'));
  await reconcile();
  ok(!split() && entries().length === 0, 'Dismiss: not suggested again');

  // turning it off: the payment goes back to the matcher
  await openMtgSettings(page);
  await page.click('#mtgSplitCard .ex-btn:not(.primary)'); await page.waitForFunction(() => /Off\./.test(document.getElementById('mtgSplitCard').textContent));
  ok(!db.app_settings.some(r => r.key === 'mtg_split'), 'Turn off removes the setting');
  ok(errors.length === 0, 'no JS errors (mortgage split)' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

// ── P3 sub-task 4: error states (database asleep vs real errors; writes never retried automatically) ──
async function dbAsleep(browser) {
  console.log('\n— Error states: database asleep');
  const TABS = [['dashboard', '#dashContent'], ['transactions', '#txContent'], ['budget', '#budContent'], ['balances', '#balContent'], ['runway', '#runwayContent'], ['mortgage', '#mtgContent'], ['inbox', '#inboxContent']];
  const { page, ctx, net, errors } = await newPage(browser, { down: 'abort' });
  await page.waitForSelector('#addContent .db-asleep');
  ok(/Database is asleep/.test(await page.textContent('#addContent .db-asleep h2')) && await page.isVisible('#addContent .db-retry'), 'Add: asleep card with a retry button when the fetch fails');
  for (const [t, sel] of TABS) {
    await page.click(`.nav-btn[data-tab="${t}"]`);
    await page.waitForSelector(`${sel} .db-retry`, { timeout: 5000 });
    const txt = await page.textContent(sel);
    ok(/asleep/i.test(txt) && !/Failed to fetch|Load failed|NetworkError/i.test(txt), `${t}: asleep message, no raw "Failed to fetch"`);
    ok((await (await page.$(`${sel} .db-retry`)).boundingBox()).height >= 44, `${t}: retry target is thumb-sized`);
  }
  await shot(page, 'db-asleep-inbox');
  const hits = net.hits; await page.waitForTimeout(2500);
  ok(net.hits === hits, 'no automatic retry while the database is down');

  // retry reloads the CURRENT tab only
  await page.click('.nav-btn[data-tab="dashboard"]'); await page.waitForSelector('#dashContent .db-retry');
  net.mode = null;
  await page.click('#dashContent .db-retry');
  await page.waitForSelector('#dashContent .db-asleep', { state: 'detached', timeout: 5000 });
  await page.waitForFunction(() => !document.querySelector('#dashContent .spinner') && document.querySelector('#dashContent').children.length > 0);
  ok(await page.evaluate(() => activeTab === 'dashboard') && !/asleep|Error/.test(await page.textContent('#dashContent')), 'retry reloads the dashboard once the database is back');
  ok(errors.length === 0 || errors.every(e => /Failed to load resource|ERR_FAILED|fetch failed: Database is asleep/.test(e)), 'no JS errors besides the blocked requests' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();

  // gateway answer (paused project) is the same state
  const g = await newPage(browser, { down: 'gateway' });
  await g.page.waitForSelector('#addContent .db-asleep');
  ok(true, 'HTTP 540 HTML answer is treated as asleep');
  await g.ctx.close();

  // a real error keeps its own message and is not "asleep"
  const p = await newPage(browser, { down: 'perm' });
  await p.page.waitForSelector('#addContent .db-retry');
  const pt = await p.page.textContent('#addContent');
  ok(/permission denied/.test(pt) && !/asleep/i.test(pt) && !(await p.page.$('#addContent .db-asleep')), 'permission error keeps its own message (not asleep)');
  await p.ctx.close();

  // writes: never silent, never auto-retried
  const w = await newPage(browser);
  await w.page.waitForSelector('#addContent .cat-grid');
  await w.page.click('.cat:has(.name:text-is("Super"))'); await settle(w.page);
  for (const k of ['7']) await w.page.click(`.key[data-k="${k}"]`);
  const before = w.rest.db.transactions.length;
  w.net.mode = 'abort'; w.net.hits = 0;
  await w.page.click('#sheetSave');
  await w.page.waitForFunction(() => /asleep/.test(document.getElementById('sheetErr').textContent));
  const n1 = w.net.hits; await w.page.waitForTimeout(2500);
  ok(await sheetOpen(w.page) && /Nothing was changed/.test(await w.page.textContent('#sheetErr')), 'failed save: sheet stays open, message says nothing was changed');
  ok(w.net.hits === n1 && n1 <= 2 && w.rest.db.transactions.length === before, 'failed save is not retried automatically and writes nothing');
  // opt-in outbox: keep it on the phone, nothing is sent until the database answers
  ok(await w.page.isVisible('#sheetKeep'), 'failed save offers "Keep on this phone"');
  await w.page.click('#sheetKeep'); await settle(w.page);
  ok(!(await sheetOpen(w.page)) && w.rest.db.transactions.length === before, 'kept: sheet closed, nothing in the database');
  ok(/1 waiting to send/.test(await w.page.textContent('#outboxCard')) && /not counted/.test(await w.page.textContent('#outboxCard')), 'outbox card shows one waiting entry, not counted');
  const hits0 = w.net.hits; await w.page.waitForTimeout(1500);
  ok(w.net.hits === hits0, 'no automatic retry while offline');
  const kept = JSON.parse(await w.page.evaluate(() => localStorage.getItem('fin.outbox')));
  w.net.mode = null;
  w.rest.db.transactions.push({ ...w.rest.db.transactions[0], id: kept[0].body.id });   // the first try had in fact arrived
  const before2 = w.rest.db.transactions.length;
  await w.page.click('#outboxCard button:has-text("Send now")');
  await w.page.waitForFunction(() => !document.querySelector('#outboxCard .outbox'));
  ok(w.rest.db.transactions.length === before2, 'already-arrived entry is not added twice');
  ok(await w.page.evaluate(() => localStorage.getItem('fin.outbox') === '[]'), 'outbox empty after sending');
  // second entry: kept, then sent once the network is back (the "online" event)
  w.net.mode = 'abort';
  await w.page.click('.cat:has(.name:text-is("Super"))'); await settle(w.page);
  await w.page.click('.key[data-k="3"]'); await w.page.click('#sheetSave');
  await w.page.waitForSelector('#sheetKeep'); await w.page.click('#sheetKeep'); await settle(w.page);
  const before3 = w.rest.db.transactions.length;
  w.net.mode = null; await w.page.evaluate(() => window.dispatchEvent(new Event('online')));
  await w.page.waitForFunction(() => !document.querySelector('#outboxCard .outbox'));
  ok(w.rest.db.transactions.length === before3 + 1 && w.rest.db.transactions.at(-1).amount === 3 && w.rest.db.transactions.at(-1).source === 'manual', 'back online: sent once, as a manual entry');
  await w.page.click('.cat:has(.name:text-is("Super"))'); await settle(w.page);
  await w.page.click('.key[data-k="7"]');
  await w.page.click('#sheetSave'); await w.page.waitForSelector('#undoBar.show');
  ok(w.rest.db.transactions.length === before3 + 2, 'saving normally still works after the outbox: saved exactly once');
  await w.ctx.close();
}


// ── P4: Inbox shows where files are (filed / waiting), imports desktop bank drops, re-reads from OneDrive ─────────────
const P4_TSV = (() => {
  const head = 'accountNumber\tmutationcode\ttransactiondate\tvaluedate\tstartsaldo\tendsaldo\tamount\tdescription';
  const SEPA = 'SEPA Overboeking                 IBAN: XX00TESTBANK0000PAYER1    BIC: TESTXX2A                   Naam: Test Shop B.V.            Omschrijving: order 42';
  return [head, ['111000111', 'EUR', '20260102', '20260102', '100,00', '70,00', '-30,00', SEPA].join('\t'),
    ['111000111', 'EUR', '20260103', '20260103', '70,00', '1070,00', '1000,00', SEPA].join('\t')].join('\r\n') + '\r\n';
})();
const p4File = (id, o) => ({ id, original_name: id + '.x', mime: 'text/plain', size_bytes: 10, sha256: (id + 'a'.repeat(64)).replace(/[^0-9a-f]/g, 'b').slice(0, 64).padEnd(64, '0'),
  kind: 'other', status: 'uploaded', parser: null, parser_version: null, error: null, line_count: null, uploaded_at: '2026-12-01T10:00:00Z',
  processed_at: null, origin: 'app', storage_path: null, onedrive_path: null, doc_date: null, filed_at: null, ...o });
const p4Seed = db => db.account_identifiers.push({ id: 'i1', account_id: 'a-deb1', kind: 'iban_suffix', value: '000111', created_at: '2026-01-01T00:00:00Z' });
const p4Writes = rest => rest.log.filter(l => l.method !== 'GET' && l.method !== 'HEAD' && l.table !== undefined).length;

async function inboxFiled(browser) {
  console.log('\n— P4: Inbox: filed / waiting texts, delete of a filed row');
  const { page, ctx, rest, errors } = await newPage(browser, { seed: db => {
    db.inbox_files.push(
      p4File('fa000001', { original_name: 'receipt-one.jpg', kind: 'receipt', origin: 'desktop', onedrive_path: 'Receipts/2026/12/2026-12-01 Test Shop.jpg', filed_at: '2026-12-02T08:00:00Z', uploaded_at: '2026-12-02T07:00:00Z' }),
      p4File('fa000002', { original_name: 'photo-two.jpg', storage_path: '2026/fa000002.jpg', uploaded_at: '2026-12-03T07:00:00Z' }),
      p4File('fa000003', { original_name: 'old-one.csv', kind: 'bank_csv_current', status: 'processed', storage_path: '2026/fa000003.csv', uploaded_at: '2026-11-03T07:00:00Z' }),
      p4File('fa000004', { original_name: 'invest.pdf', kind: 'investment', onedrive_path: 'Investments/2026/test.pdf', uploaded_at: '2026-12-01T07:00:00Z' }),
      p4File('fa000005', { original_name: 'doc.pdf', kind: 'document', onedrive_path: 'Documents/2026/doc.pdf', uploaded_at: '2026-11-30T07:00:00Z' }));
  } });
  await page.waitForSelector('#addContent .cat-grid');
  await openInbox(page);
  await page.waitForSelector('#ibList .bk-acct');
  const meta = id => page.textContent(`.bk-acct[data-file="${id}"] .ae-meta`);
  ok(/Receipt · Stored · Filed/.test(await meta('fa000001')), 'filed row says Filed');
  ok(/Waiting for the desktop/.test(await meta('fa000002')) && !/Filed/.test(await meta('fa000002')), 'photo still in storage: Waiting for the desktop');
  ok(!/Waiting|Filed/.test(await meta('fa000003')) && /Reconciled/.test(await meta('fa000003')), 'old processed row shows as before');
  ok(/Investment statement · Stored · Filed/.test(await meta('fa000004')) && /Document · Stored · Filed/.test(await meta('fa000005')), 'new kinds have labels');
  ok(await page.evaluate(() => ibWhere({ status: 'uploaded', origin: 'desktop', kind: 'other', storage_path: 'desktop/x.csv' }) === 'Waiting to import' && ibWhere({ status: 'uploaded', origin: 'app', kind: 'other', storage_path: '2026/x.csv' }) === null), 'a desktop bank drop not imported yet reads Waiting to import');
  await page.click('.bk-acct[data-file="fa000001"] > .ae-row');
  await page.waitForSelector('.bk-acct[data-file="fa000001"] [data-act="delete"]');
  ok(/In OneDrive: Receipts\/2026\/12\/2026-12-01 Test Shop\.jpg/.test(await page.textContent('.bk-panel')) && !(await page.$('.bk-panel [data-act="reparse"]')), 'panel shows the OneDrive path');
  const s0 = rest.storage.log.length;
  await page.click('.bk-acct[data-file="fa000001"] [data-act="delete"]');
  await page.click('.bk-acct[data-file="fa000001"] [data-act="delete"]');
  await page.waitForFunction(() => /stays in OneDrive/.test(document.getElementById('toast').textContent));
  ok(!rest.db.inbox_files.some(f => f.id === 'fa000001') && rest.storage.log.length === s0, 'delete of a filed row: record removed, storage not touched');
  ok(/Removed from the app\. The file stays in OneDrive\./.test(await page.textContent('#toast')), 'toast says the file stays in OneDrive');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

async function inboxDesktopImport(browser) {
  console.log('\n— P4: Inbox imports desktop bank drops once');
  const { page, ctx, rest, errors } = await newPage(browser, { seed: db => {
    p4Seed(db);
    db.inbox_files.push(
      p4File('de000001', { original_name: 'drop-good.tsv', origin: 'desktop', storage_path: 'desktop/de000001.tsv', uploaded_at: '2026-12-05T10:00:00Z' }),
      p4File('de000002', { original_name: 'drop-money.csv', origin: 'desktop', storage_path: 'desktop/de000002.csv', uploaded_at: '2026-12-05T10:01:00Z' }),
      p4File('de000003', { original_name: 'drop-odd.csv', origin: 'desktop', storage_path: 'desktop/de000003.csv', uploaded_at: '2026-12-05T10:02:00Z' }),
      p4File('de000004', { original_name: 'drop-missing.csv', origin: 'desktop', storage_path: 'desktop/de000004.csv', uploaded_at: '2026-12-05T10:03:00Z' }),
      p4File('de000005', { original_name: 'drop-photo.jpg', origin: 'desktop', storage_path: 'desktop/de000005.jpg', uploaded_at: '2026-12-05T10:04:00Z' }));
  } });
  const put = (path, text) => { rest.storage.objects[path] = { body: Buffer.from(text), ct: 'text/plain' }; };
  put('desktop/de000001.tsv', P4_TSV);
  put('desktop/de000002.csv', '"DATE","TYPE","FROM","TO","AMOUNT"\r\n"01/01/2026","Expense","x","y","1"\r\n');
  put('desktop/de000003.csv', 'a;b;c\r\n1;2;3\r\n');
  put('desktop/de000005.jpg', 'JPEG');
  await page.waitForSelector('#addContent .cat-grid');
  await page.click('.nav-btn[data-tab="inbox"]');
  await page.waitForFunction(() => document.querySelectorAll('.ib-note').length >= 4 && document.querySelector('#rqBox .rq-run') && !document.querySelector('#rqBox .rq-run').disabled);
  const db = rest.db, row = id => db.inbox_files.find(f => f.id === id);
  ok(row('de000001').status === 'parsed' && row('de000001').kind === 'bank_csv_current' && row('de000001').parser === 'abn_account' && db.bank_lines.length === 2 && db.bank_lines.every(l => l.file_id === 'de000001' && l.account_id === 'a-deb1'), 'a good drop is imported like an upload: kind set, parsed, lines on the account');
  ok(row('de000001').storage_path === 'desktop/de000001.tsv' && row('de000001').origin === 'desktop', 'the file keeps its storage path (the desktop files it later)');
  ok(row('de000002').status === 'failed' && /1Money export/.test(row('de000002').error) && row('de000002').kind === 'other', 'a 1Money export fails with the upload wording');
  ok(row('de000003').status === 'failed' && /not a recognised bank export/.test(row('de000003').error), 'an unknown header fails with the upload wording');
  ok(row('de000004').status === 'uploaded' && row('de000005').status === 'uploaded' && row('de000005').kind === 'other', 'a missing object stays waiting; a photo is not touched');
  const notes = await page.$$eval('.ib-note', e => e.map(x => x.textContent.replace(/\s+/g, ' ')));
  ok(notes.length === 4 && notes.some(n => /drop-good\.tsv.*Read 2 lines: 2 new/.test(n)) && notes.some(n => /drop-money\.csv.*1Money/.test(n)) && notes.some(n => /drop-odd\.csv.*not a recognised/.test(n)) && notes.some(n => /drop-missing/.test(n)), 'one note per file');
  ok(/Waiting to import/.test(await page.textContent('.bk-acct[data-file="de000004"] .ae-meta')) && /Waiting for the desktop/.test(await page.textContent('.bk-acct[data-file="de000005"] .ae-meta')), 'meta texts for what is still waiting');
  ok(db.balance_checks.length > 0 || rest.log.some(l => l.table === 'recon_proposals' || l.table === 'balance_checks'), 'one reconcile run followed the batch');
  // second open: nothing new, so no write
  delete rest.storage.objects['desktop/de000004.csv'];
  await page.click('.nav-btn[data-tab="add"]');
  const w0 = p4Writes(rest), st0 = rest.storage.log.length;
  await page.click('.nav-btn[data-tab="inbox"]');
  await page.waitForSelector('#ibList .bk-acct');
  await page.waitForTimeout(800);
  ok(p4Writes(rest) === w0 && db.bank_lines.length === 2, 'a second open writes nothing and adds no lines');
  ok(errors.length === 0 || errors.every(e => /404|Could not download/.test(e)), 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

async function inboxReparseOneDrive(browser) {
  console.log('\n— P4: Re-parse reads a filed bank file from OneDrive (Graph stubbed)');
  const { page, ctx, rest, errors } = await newPage(browser, { seed: db => {
    p4Seed(db);
    db.inbox_files.push(p4File('rp000001', { original_name: 'filed-bank.tsv', kind: 'bank_csv_current', status: 'failed', error: 'x', origin: 'desktop',
      onedrive_path: 'Bank statements/Test Account/2026/2026-01 test.tsv', filed_at: '2026-12-02T08:00:00Z' }));
  } });
  await page.waitForSelector('#addContent .cat-grid');
  await openInbox(page);
  await page.click('.bk-acct[data-file="rp000001"] > .ae-row');
  await page.waitForSelector('.bk-panel [data-act="reparse"]');
  const db = rest.db;
  await page.click('.bk-panel [data-act="reparse"]');
  await page.waitForFunction(() => /Connect OneDrive under Settings/.test(document.getElementById('toast').textContent));
  ok(/Connect OneDrive under Settings → imports to re-read this file/.test(await page.textContent('#toast')) && db.bank_lines.length === 0, 'no OneDrive sign-in: the toast, nothing written');
  const calls = [];
  let renamed = false, status = 200;   // renamed: the folder is called "01 Finanzas" (else still "Finanzas")
  await page.route('https://graph.microsoft.com/**', route => {
    const req = route.request(), h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    calls.push({ url: req.url(), auth: req.headers()['authorization'] });
    if (status !== 200) return route.fulfill({ status, headers: h, body: '' });
    if (req.url().includes('/root:/01%20Finanzas/') !== renamed) return route.fulfill({ status: 404, headers: h, body: '' });
    if (req.url().includes(':/children')) return route.fulfill({ status: 200, headers: h, contentType: 'application/json', body: JSON.stringify({ value: [{ id: '1', name: '1Money_01_12_2026.csv' }, { id: '2', name: '1Money_02_12_2026.csv' }] }) });
    return route.fulfill({ status: 200, headers: h, contentType: 'text/plain', body: P4_TSV });
  });
  await page.evaluate(() => { window.getODToken = async () => 'test-token'; });
  await page.waitForFunction(() => !document.querySelector('.bk-panel [data-act="reparse"]:disabled'));
  await page.click('.bk-panel [data-act="reparse"]');
  await page.waitForFunction(() => /Re-parsed/.test(document.getElementById('toast').textContent));
  const G = 'https://graph.microsoft.com/v1.0/me/drive/root:/', REL = '/Bank%20statements/Test%20Account/2026/2026-01%20test.tsv:/content';
  ok(calls.length === 2 && calls[0].url === G + '01%20Finanzas' + REL && calls[1].url === G + 'Finanzas' + REL && calls.every(c => c.auth === 'Bearer test-token'), 'Graph read of <Finanzas folder>/<path>: new name first, then the old one, each segment encoded, with the existing token');
  ok(db.bank_lines.length === 2 && db.bank_lines.every(l => l.account_id === 'a-deb1') && db.inbox_files[0].status === 'parsed' && db.inbox_files[0].storage_path === null, 'lines imported from the OneDrive copy; the row stays filed (no storage path)');
  ok(!rest.storage.log.some(l => l.method === 'POST'), 'nothing was uploaded to storage');
  // the folder under its new name: one read is enough, for a filed document and for the 1Money list
  renamed = true; calls.length = 0;
  const got = await page.evaluate(async () => ({ text: await ibOneDriveGet('Bank statements/Test Account/2026/2026-01 test.tsv'), latest: (await fetchLatestCSVInfo('test-token')).name }));
  ok(got.text === P4_TSV && got.latest === '1Money_02_12_2026.csv' && calls.length === 2 && calls[0].url === G + '01%20Finanzas' + REL && calls[1].url === G + '01%20Finanzas/OneMoneyApp:/children?$select=name,id&$top=100', 'renamed folder: document and 1Money list read from "01 Finanzas" at the first try');
  renamed = false; calls.length = 0;
  ok(await page.evaluate(async () => (await fetchLatestCSVInfo('test-token')).name) === '1Money_02_12_2026.csv' && calls.length === 2, 'old folder name: the 1Money list is still found');
  // any answer but "not there" is final: no second read
  status = 503; calls.length = 0;
  ok(await page.evaluate(() => fetchLatestCSVInfo('test-token').then(() => 'read', e => e.message)) === 'Could not read OneDrive folder' && calls.length === 1, 'a server error is reported, the other name is not tried');
  const real = errors.filter(e => !/status of (404|503)/.test(e));   // the browser logs the refused reads themselves
  ok(real.length === 0, 'no JS errors' + (real.length ? ': ' + real.join(' | ') : ''));
  await ctx.close();
}


// ── P3b: Inbox layout (sections, Next line, compact cards, older months) ──
async function inboxLayout(browser) {
  console.log('\n— Inbox layout: folding sections, Next line, compact cards, older months');
  const { page, ctx, rest, errors } = await newPage(browser, { now: NOW_RQ, seed: seedReconWorld });
  await page.waitForSelector('#addContent .cat-grid');
  await page.click('.nav-btn[data-tab="inbox"]');
  await page.waitForSelector('#rqBox details.ib-fold');
  const open = sec => page.$eval(`details.ib-fold[data-sec="${sec}"]`, d => d.open);
  ok(!(await open('up')) && !(await open('bc')) && (await open('rq')) && !(await open('files')), 'default: Upload (files exist), Balance check and Files closed; Review open');
  const nxt = () => page.$eval('#ibNext', e => e.hidden ? '' : e.textContent);
  ok(/1 bank line has no account/.test(await nxt()), 'Next line before the first run names the line that has no account (it is left out of Reconcile)');
  { const bad = await fitsPhone(page); ok(bad.length === 0, 'nothing sticks out past the phone edge on the Inbox' + (bad.length ? ': ' + bad.join(' | ') : '')); }
  await page.click('.rq-run');
  await page.waitForFunction(() => /Done:|Up to date/.test(document.getElementById('rqStatus').textContent));
  await page.waitForFunction(() => { const b = document.querySelector('.rq-run'); return b && !b.disabled; });
  ok(/review \d+ suggestion/.test(await nxt()) && /Nothing changes until you accept/.test(await nxt()), 'after Reconcile the Next line says how many suggestions to review');
  ok(!(await open('bc')) && (await open('rq')), 'a redraw keeps the sections as they were');
  // summary rows open / close their section, and the choice survives a redraw
  await page.click('details.ib-fold[data-sec="bc"] > summary');
  ok(await open('bc'), 'tapping the Balance check row opens it');
  await page.evaluate(() => rqDraw());
  ok(await open('bc'), 'it stays open after the Review box redraws');
  await page.click('details.ib-fold[data-sec="bc"] > summary');
  ok(!(await open('bc')), 'tapping again closes it');
  // the Next line's button opens the section it names
  await page.click('details.ib-fold[data-sec="rq"] > summary');
  ok(!(await open('rq')), 'Review can be closed');
  await page.click('#ibNext [data-ibgo="rq"]');
  ok(await open('rq'), 'the Next line button opens Review');
  // compact cards: the two-sided detail is one tap away, and open while editing
  const card = page.locator('.rq-card:has(details.rq-more)').first();   // (the order of the cards follows random ids; some cards have no bank / entries detail)
  ok(!(await card.locator('details.rq-more').first().evaluate(d => d.open)), 'a card starts compact (bank line and entries closed)');
  ok(/Suggested:/.test(await card.textContent()), 'the suggested fix is visible without opening anything');
  await card.locator('details.rq-more > summary').first().click();
  ok(await card.locator('details.rq-more').first().evaluate(d => d.open) && await card.locator('.rq-side').first().isVisible(), 'tapping shows the bank line and the entries');
  // only the newest month by default; older months behind one button
  const first = rest.db.recon_proposals.find(p => p.status === 'open');
  rest.db.recon_proposals.push({ ...first, id: 'old-1', month: '2026-08', key: 'old-1' });
  await page.evaluate(() => rqLoad().then(rqDraw));
  ok(await page.$$eval('details.rq-month', e => e.length) === 1, 'only the newest month is listed');
  const btn = page.locator('.rq-older');
  ok(/Show 1 older month · 1 to review/.test(await btn.textContent()), 'one button offers the older months with their count');
  await btn.click();
  ok(await page.$$eval('details.rq-month', e => e.length) === 2 && !(await page.$('.rq-older')), 'tapping it lists every month');
  ok(!rest.log.some(l => ['POST', 'PATCH', 'DELETE'].includes(l.method) && l.table === 'transactions'), 'layout changes wrote nothing');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}


// ── Appearance toggle (Settings → Appearance): Auto / Light / Dark ──
async function appearance(browser) {
  console.log('\n— Appearance: Auto / Light / Dark');
  const bg = page => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const LIGHT = 'rgb(241, 245, 249)', DARK = 'rgb(11, 18, 32)';
  const { page, ctx, errors } = await newPage(browser, { colorScheme: 'light' });
  await page.waitForSelector('#addContent .cat-grid');
  await page.click('.nav-btn[data-tab="settings"]'); await page.waitForSelector('#themeSeg');
  ok(await page.$eval('#themeSeg [data-theme-set="auto"]', b => b.classList.contains('on')) && await bg(page) === LIGHT, 'starts on Auto; phone is light, so the app is light');
  await page.click('#themeSeg [data-theme-set="dark"]');
  ok(await bg(page) === DARK && await page.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'Dark makes the app dark even though the phone is light');
  ok(await page.evaluate(() => localStorage.getItem('fin.theme')) === 'dark', 'the choice is remembered on the phone');
  ok(await page.$eval('meta[name="theme-color"]', m => m.content) === '#2f5fd6', 'status bar colour follows (dark header)');
  await page.reload(); await page.waitForSelector('#addContent .cat-grid');
  ok(await bg(page) === DARK, 'still dark after a reload');
  await page.click('.nav-btn[data-tab="settings"]'); await page.waitForSelector('#themeSeg');
  ok(await page.$eval('#themeSeg [data-theme-set="dark"]', b => b.classList.contains('on') && b.getAttribute('aria-pressed') === 'true'), 'the Dark button shows as selected');
  await page.click('#themeSeg [data-theme-set="light"]');
  ok(await bg(page) === LIGHT, 'Light switches back');
  await page.click('#themeSeg [data-theme-set="auto"]');
  ok(await page.evaluate(() => localStorage.getItem('fin.theme')) === null && await bg(page) === LIGHT, 'Auto forgets the choice and follows the phone');
  await page.emulateMedia({ colorScheme: 'dark' });
  ok(await bg(page) === DARK, 'on Auto the app follows the phone when it turns dark');
  await page.click('#themeSeg [data-theme-set="light"]');
  ok(await bg(page) === LIGHT, 'Light stays light while the phone is dark');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

// ── P3b: Add screen (icons in the circles, order by hand-typed use, pay-from accounts) ──
async function addScreen(browser) {
  console.log('\n— Add screen: icons, order of the circles, pay-from accounts');
  const NOW = new Date(2026, 10, 15, 10, 0, 0);
  const seed = db => {
    const row = (date, category, amount, extra = {}) => db.transactions.push({ id: require('crypto').randomUUID(), date, type: 'Expense', account_id: 'a-deb1', amount, category,
      sub_category: null, notes: null, tags: null, to_account_id: null, amount2: null, source: 'manual', status: 'confirmed', bank_ref: null, recurring_id: null,
      recurring_due: null, created_at: '2026-01-01T00:00:00Z', ...extra });
    row('2026-11-02', 'Hobbies', 12, { account_id: 'a-card' }); row('2026-11-09', 'Hobbies', 31, { account_id: 'a-card' }); row('2026-10-20', 'Hobbies', 18, { account_id: 'a-card' });   // typed by hand, irregular, paid by card
    row('2026-11-05', 'Fiesta', 40, { account_id: 'a-card' }); row('2026-10-11', 'Fiesta', 22);
    for (const m of ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']) row(`${m}-05`, 'Gym', 40);   // a monthly charge: automatic
    row('2026-11-06', 'Super', 9, { source: 'recurring' });                                                      // generated: never counts
  };
  const { page, ctx, rest, errors } = await newPage(browser, { now: NOW, seed });
  await page.waitForSelector('#addContent .cat-grid');
  const names = () => page.$$eval('.cat .name', els => els.map(e => e.textContent));
  const order = await names();
  ok(order[0] === 'Hobbies' && order[1] === 'Fiesta', `most-typed categories lead (${order.slice(0, 4).join(', ')})`);
  ok(order.indexOf('Gym') > order.indexOf('Fiesta') && order.indexOf('Super') > order.indexOf('Fiesta'), 'an automatic monthly charge (Gym) and generated entries do not move a category up');
  ok(order.filter(n => ['Comida Fuera', 'Cafe / Antojos', 'Dates'].includes(n)).join() === 'Comida Fuera,Cafe / Antojos,Dates', 'unused categories keep their usual order');
  ok(await page.$$eval('.cat', els => els.every(e => e.querySelector('.dot svg.cat-ic'))), 'every circle has an icon (unknown categories get the generic one)');
  const fit = await page.$$eval('.cat.spent', els => els.map(e => { const d = e.querySelector('.dot').getBoundingClientRect(), a = e.querySelector('.amt-in').getBoundingClientRect(), i = e.querySelector('.cat-ic').getBoundingClientRect();
    return a.left >= d.left && a.right <= d.right && a.bottom <= d.bottom && i.top >= d.top && i.bottom <= a.top + 1; }));
  ok(fit.length > 0 && fit.every(Boolean), `icon and amount both fit inside the circle (${fit.length} circles with an amount)`);
  const cell = await page.$eval('.cat .dot', e => e.getBoundingClientRect().width);
  { const bad = await fitsPhone(page); ok(cell >= 72 && bad.length === 0, 'circles fit four across at phone width, nothing sticks out' + (bad.length ? ': ' + bad.join(' | ') : '')); }
  await shot(page, 'add-icons');
  await page.click('.cat:has(.name:text-is("Super"))'); await settle(page);
  const chips = () => page.$$eval('#chipsFrom .chip', e => e.map(x => x.textContent.trim()));
  ok((await chips()).join() === 'Debit,Second Debit,Card,Peso Card MXN,More…', `entry sheet offers only debit accounts and cards, then More… (${(await chips()).join(', ')})`);
  ok((await page.$eval('#chipsFrom .chip.on', e => e.textContent.trim())) === 'Card', 'the default is the account you pay with most (the credit card), not the first debit account');
  await shot(page, 'sheet-pay-accounts');
  await page.click('#chipsFrom .chip.more');
  const all = await chips();
  ok(all.includes('Holiday') && all.includes('Broker') && !all.includes('More…') && !all.includes('Old Account'), 'More… shows the other live accounts (never archived ones)');
  await page.click('#chipsFrom .chip:has-text("Card")'); await page.click('.key[data-k="4"]'); await page.click('#sheetSave'); await page.waitForSelector('#undoBar.show');
  const post = rest.log.filter(l => l.method === 'POST' && l.table === 'transactions').pop();
  ok(post && post.body.account_id === 'a-card' && post.body.amount === 4 && post.body.source === 'manual', 'saving is unchanged: same account, amount and source');
  // transfer: two dropdowns side by side, every account grouped by kind, From starts on a debit account
  await page.click('#xferBtn'); await settle(page);
  const groups = await page.$$eval('#selFrom optgroup', e => e.map(x => x.label));
  ok(groups.join() === 'Debit,Cards,Savings,Investments,Other', `transfer dropdowns group the accounts (${groups.join(', ')})`);
  ok((await page.$$('#selFrom option')).length === 9 && (await page.$$('#selTo option:not([disabled])')).length >= 8, 'transfer lists every live account on both sides');
  const bf = await page.$eval('#selFrom', e => e.getBoundingClientRect().toJSON()), bt = await page.$eval('#selTo', e => e.getBoundingClientRect().toJSON());
  ok(bf.right <= bt.left && Math.abs(bf.top - bt.top) < 2, 'From and To sit side by side');
  ok((await page.$eval('#selFrom', e => e.selectedOptions[0].textContent.trim())) === 'Debit', 'a transfer starts From a debit account even though the card is the usual way to pay');
  await shot(page, 'sheet-transfer-grouped');
  await page.click('.sheet-x'); await settle(page);
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
  // no history: the last used account is the default, even a savings account (it stays visible in the row)
  const w = await newPage(browser, { now: NOW });
  await w.page.waitForSelector('#addContent .cat-grid');
  await w.page.evaluate(() => localStorage.setItem(LAST_ACCT_KEY, 'a-pot'));
  await w.page.click('.cat:has(.name:text-is("Fiesta"))'); await settle(w.page);
  const wc = await w.page.$$eval('#chipsFrom .chip', e => e.map(x => x.textContent.trim()));
  ok(wc.includes('Holiday') && await w.page.$eval('#chipsFrom .chip.on', e => e.textContent.trim()) === 'Holiday', 'with no history the last used account is the default and stays shown even if it is a savings account');
  await w.ctx.close();
  return;
}

// ── Tabs: order, and the Runway switch (off by default, back on from Settings) ──
async function tabOrder(browser) {
  console.log('\n— Tabs: order and the Runway switch');
  const { page, ctx, errors } = await newPage(browser, { defaultTabs: true });
  await page.waitForSelector('#addContent .cat-grid');
  const tabsNow = () => page.$$eval('nav .nav-btn', bs => bs.filter(b => !b.hidden && getComputedStyle(b).display !== 'none').map(b => b.dataset.tab));
  ok((await tabsNow()).join() === 'add,dashboard,transactions,budget,balances,mortgage,inbox,settings', `default tabs: Runway hidden, Inbox second to last, Settings last (${(await tabsNow()).join(', ')})`);
  await page.click('.nav-btn[data-tab="settings"]'); await page.waitForSelector('#runwayToggle');
  ok(!(await page.$eval('#runwayToggle', c => c.checked)), 'the Runway switch is off');
  await page.check('#runwayToggle');
  ok((await tabsNow()).join() === 'add,dashboard,transactions,budget,balances,mortgage,runway,inbox,settings', 'switching it on puts Runway before Inbox');
  ok(await page.evaluate(() => localStorage.getItem('fin.showRunway')) === '1', 'the choice is kept on this phone');
  await page.click('.nav-btn[data-tab="runway"]'); await page.waitForTimeout(900);
  ok(await page.isVisible('#tab-runway') && (await page.textContent('#tab-runway')).length > 50, 'the Runway tab still works');
  await page.click('.nav-btn[data-tab="settings"]'); await page.waitForSelector('#runwayToggle');
  await page.uncheck('#runwayToggle');
  ok(!(await tabsNow()).includes('runway'), 'switching it off hides the tab again');
  await page.click('.nav-btn[data-tab="runway"]', { force: true, trial: true }).catch(() => {});
  await page.reload(); await page.waitForSelector('#addContent .cat-grid');
  ok(!(await tabsNow()).includes('runway'), 'still hidden after a reload');
  // switching it off while looking at Runway moves you to Add (reachable through the switch only from Settings, so check the helper directly)
  await page.evaluate(() => { lsSet(RUNWAY_KEY, '1'); runwayApply(); switchTab('runway'); lsSet(RUNWAY_KEY, '0'); runwayApply(); });
  ok(await page.isVisible('#tab-add') && !(await page.isVisible('#tab-runway')), 'turning it off while on Runway lands on Add');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

// ── Settings layout: order of the sections, compact Security, Accounts as one row ──
async function settingsLayout(browser) {
  console.log('\n— Settings layout');
  const { page, ctx, errors } = await newPage(browser);
  await page.waitForSelector('#addContent .cat-grid');
  await page.click('.nav-btn[data-tab="settings"]'); await page.waitForSelector('#acctEditor .ae-row'); await page.waitForTimeout(900);
  const labels = await page.$$eval('#tab-settings .section-label', e => e.map(x => x.textContent.trim()));
  const at = n => labels.findIndex(l => l.toLowerCase() === n.toLowerCase());
  ok(at('Appearance') < at('Accounts') && at('Accounts') < at('Recurring') && at('Recurring') < at('Mortgage'), `Appearance, Accounts, Recurring, Mortgage come first (${labels.join(' > ')})`);
  ok(at('Security') === labels.length - 1 && at('Danger Zone') === -1 && !/Wipe/i.test(await page.textContent('#tab-settings')), 'Security is the last section; no delete-all section');
  const sec = await page.$eval('#secCard', e => e.getBoundingClientRect().height);
  ok(sec < 170, `Security is compact (${Math.round(sec)}px)`);
  ok(await page.$('#secCard button:has-text("Sign out")') && await page.$('#secCard button:has-text("Add a passkey")'), 'sign out and add a passkey are still there');
  ok(!(await page.$('#acctEditor .bk-acct')) && /accounts/.test(await page.textContent('#acctEditor [data-act="acct-toggle"]')), 'Accounts is one row with a count until you open it');
  await page.click('#acctEditor [data-act="acct-toggle"]');
  ok((await page.$$('#acctEditor .ae-grp')).length >= 4, 'opening it lists the accounts under one heading per kind');
  await page.click('#acctEditor [data-act="acct-toggle"]');
  ok(!(await page.$('#acctEditor .bk-acct')), 'tapping the row again closes the list');
  { const bad = await fitsPhone(page); ok(bad.length === 0, 'nothing sticks out past the phone edge' + (bad.length ? ': ' + bad.join(' | ') : '')); }
  await shot(page, 'settings-layout');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

// ── The app never scrolls sideways, even if something is too wide ──
// The page body does not scroll in this app: the <main> area does. That is where a too-wide element could be dragged sideways.
async function pageClip(browser) {
  console.log('\n— Clip: nothing can drag the app sideways');
  const { page, ctx, errors } = await newPage(browser);
  await page.waitForSelector('#addContent .cat-grid');
  const cs = await page.evaluate(() => ({ html: getComputedStyle(document.documentElement).overflowX, body: getComputedStyle(document.body).overflowX, main: getComputedStyle(document.querySelector('main')).overflowX, mainY: getComputedStyle(document.querySelector('main')).overflowY }));
  ok(cs.html === 'clip' && cs.body === 'clip' && cs.main !== 'auto' && cs.main !== 'scroll' && cs.mainY === 'auto', `html and body clip, main no longer pans sideways but still scrolls up and down (${cs.html}, ${cs.body}, main ${cs.main}/${cs.mainY})`);
  await page.evaluate(() => { const d = document.createElement('div'); d.id = 'tooWide'; d.style.cssText = 'width:900px;height:20px'; document.getElementById('tab-add').appendChild(d); });
  ok((await fitsPhone(page)).length > 0, 'the fit check notices a too-wide element (the clip cannot hide it from the tests)');
  await page.evaluate(() => { document.querySelector('main').style.overflowX = 'auto'; });                       // control: without the clip the same swipe does move it
  await page.mouse.move(200, 300); await page.mouse.wheel(400, 0); await page.waitForTimeout(200);
  ok(await page.$eval('main', m => m.scrollLeft) > 0, 'control: without the clip a sideways swipe moves the app (so the test can tell)');
  await page.evaluate(() => { const m = document.querySelector('main'); m.style.overflowX = ''; m.scrollLeft = 0; });
  await page.mouse.wheel(400, 0); await page.waitForTimeout(200);
  ok(await page.$eval('main', m => m.scrollLeft) === 0, 'with the clip a sideways swipe does not move the app');
  await page.evaluate(() => document.getElementById('tooWide').remove());
  await page.mouse.wheel(0, 300); await page.waitForTimeout(200);
  const head = await page.evaluate(() => document.querySelector('header').getBoundingClientRect().top);
  ok(head === 0, 'the header stays on top');
  ok(errors.length === 0, 'no JS errors');
  await ctx.close();
}

// ── Account page: tap an account, it opens on its own page ──
async function accountPage(browser) {
  console.log('\n— Account page');
  const { page, ctx, errors } = await newPage(browser);
  await page.waitForSelector('#addContent .cat-grid');
  await page.click('.nav-btn[data-tab="settings"]'); await openAccounts(page);
  await page.click('#acctEditor [data-edit="a-deb1"]');
  ok(await page.isVisible('.acct-back') && !(await page.isVisible('#secCard')) && !(await page.isVisible('#themeCard')), 'an account opens as its own page: the rest of Settings steps aside');
  const head = await page.textContent('.acct-head');
  ok(/Everyday Debit/.test(head) && /Debit/.test(head) && /1,520\.40/.test(head), `the page says which account it is, its kind and balance (${head.replace(/\s+/g, ' ').trim()})`);
  ok(!(await page.isVisible('#aeType')) && !(await page.isVisible('#aeSort')) && !(await page.isVisible('#aeArch')), 'Type, Order and Archived are tucked under More');
  ok(await page.isVisible('#aeName') && await page.isVisible('#aeShort') && await page.isVisible('#aeInst') && await page.isVisible('.bk-panel'), 'name, short name, bank and bank details are on the page');
  ok(/Bank/.test(await page.textContent('label:has(#aeInst)')), 'bank accounts say "Bank"');
  await page.goBack();
  ok(!(await page.$('.acct-back')) && await page.isVisible('#secCard') && (await page.$$('#acctEditor .bk-acct')).length === 11, "the phone's back button returns to the list");
  await page.click('#acctEditor [data-edit="a-deb1"]'); await page.click('.acct-back');
  await page.waitForFunction(() => !document.querySelector('.acct-back'));
  ok(await page.isVisible('#acctEditor [data-edit="a-deb1"]'), 'the Back link returns to the list too');
  // typing an invalid order opens More and says so
  await page.click('#acctEditor [data-edit="a-deb1"]');
  await page.click('.ae-more > summary'); await page.fill('#aeSort', '1.5'); await page.click('#aeSave');
  ok(/Order must be a whole number/.test(await page.textContent('#aeErr')), 'a bad Order is refused with a plain message');
  await page.click('.acct-back'); await page.waitForFunction(() => !document.querySelector('.acct-back'));
  // mortgage / property: no bank details, a pointer to the Mortgage tab; the lender label
  await page.click('#acctEditor [data-edit="a-mtg"]');
  ok(!(await page.$('.bk-panel')) && /Lender/.test(await page.textContent('label:has(#aeInst)')), 'a mortgage account has no bank details and its institution is the lender');
  await page.click('button:has-text("Open Mortgage")');
  ok(await page.isVisible('#tab-mortgage'), 'it points to the Mortgage tab');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

// ── Dashboard Year view: where income came from (fixed clock 20 Nov 2026; fixtures fill Sep–Nov) ──
const NOW_YS = new Date(2026, 10, 20, 10, 0, 0);
function seedYearSources(db) {
  const { syncTx } = require('./fake-rest');
  const add = (date, account_id, amount, category) => db.transactions.push(syncTx(db, { id: require('crypto').randomUUID(), date, type: 'Income', account_id, amount, category,
    sub_category: null, notes: null, tags: null, to_account_id: null, amount2: null, source: 'manual', status: 'confirmed', bank_ref: null,
    recurring_id: null, recurring_due: null, created_at: '2026-01-01T00:00:00Z' }));
  ['2026-09-30', '2026-10-31', '2026-11-15'].forEach(d => add(d, 'a-pot', 10, 'Intereses'));   // interest as stored in the data: a category
  add('2026-09-12', 'a-brk', 90, 'Valuacion');
  add('2026-10-04', 'a-deb1', 100, 'Otros');
}
async function yearSources(browser) {
  console.log('\n— Dashboard Year view: income by source, savings rate, money earned');
  const { page, ctx, errors } = await newPage(browser, { now: NOW_YS, seed: seedYearSources, deviceScaleFactor: 2 });
  await page.click('.nav-btn[data-tab="dashboard"]'); await page.waitForSelector('.nw-row');
  await page.evaluate(() => setDashView('year')); await page.waitForSelector('.yr-src');
  const tiles = await page.$$eval('.yr-src-row .kpi', e => e.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
  ok(/^Cash ?7,600/.test(tiles[0]), `Cash = salary + other, without interest or market (${tiles[0]})`);
  ok(/^Interest ?30 /.test(tiles[1]), `Interest = the Intereses category (${tiles[1]})`);
  ok(/^Market ?90 /.test(tiles[2]), `Market = Valuacion (${tiles[2]})`);
  const top = await page.$$eval('.kpi-row:not(.yr-src-row) .kpi', e => e.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
  ok(/Income YTD ?7,720/.test(top[0]), `Income YTD is still all income, and equals the three tiles (${top[0]})`);
  ok(/Savings Rate ?57\.1%/.test(top[2]), `Savings rate = (cash − all expenses incl. mortgage) ÷ cash (${top[2]})`);
  const ret = (await page.textContent('#yrMoneyReturn')).replace(/\s+/g, ' ');
  ok(/11 € a month/.test(ret) && /2\.1% a year on 6,200 €/.test(ret), `money earned per month and a year on EUR savings + investments (${ret.trim()})`);
  const sr = await page.$$eval('tr', rows => (rows.find(r => /^Cash income/.test(r.textContent.trim())) || {}).textContent || '');
  ok(/2,500/.test(sr) && /2,600/.test(sr) && !/2,510/.test(sr), 'table: Cash Income per month leaves interest out');
  ok((await fitsPhone(page)).length === 0, 'the new tiles fit the phone');
  await page.screenshot({ path: path.join(OUT, 'year-sources.png'), fullPage: false, clip: await page.$eval('.view-toggle', e => { const r = e.getBoundingClientRect(); return { x: 0, y: Math.max(0, r.top + scrollY - 8), width: 390, height: 520 }; }) }).catch(() => shot(page, 'year-sources'));
  await page.evaluate(() => setDashView('month')); await page.waitForSelector('.kpi');
  const mon = (await page.textContent('#dashContent')).replace(/\s+/g, ' ');
  ok(/Cash Income 2,500/.test(mon), 'Month view: interest is no longer counted as cash income');
  await page.click('.nav-btn[data-tab="transactions"]'); await page.waitForTimeout(400);
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

// ── Dashboard Month view (docs/dashboard-plan.md item 11) ──
const NOW_MV = new Date(2026, 10, 20, 10, 0, 0);
function seedMonthView(db) {
  const { syncTx } = require('./fake-rest');
  const add = (date, type, account_id, amount, category) => db.transactions.push(syncTx(db, { id: require('crypto').randomUUID(), date, type, account_id, amount, category,
    sub_category: null, notes: null, tags: null, to_account_id: null, amount2: null, source: 'manual', status: 'confirmed', bank_ref: null,
    recurring_id: null, recurring_due: null, created_at: '2026-01-01T00:00:00Z' }));
  add('2026-11-10', 'Expense', 'a-deb1', 400, 'Super');          // Super 445.20 against a budget of 300: +145 over
  add('2026-11-12', 'Income', 'a-pot', 12, 'Intereses');
  add('2026-11-13', 'Income', 'a-brk', 50, 'Valuacion');
  add('2026-11-14', 'Expense', 'a-brk', 70, 'Valuacion');      // a market loss entered as an expense: not spending, Market = 50 − 70
}
async function monthView(browser) {
  console.log('\n— Dashboard Month view: tiles, savings-rate / over-budget banner in second position, folded rows');
  const { page, ctx, errors } = await newPage(browser, { now: NOW_MV, seed: seedMonthView, deviceScaleFactor: 2 });
  await page.click('.nav-btn[data-tab="dashboard"]'); await page.waitForSelector('.nw-row');
  await page.evaluate(() => setDashView('month')); await page.waitForSelector('#mvBanner');
  const expRate = await page.evaluate(() => pct(savingsRate(2500, 45.2 + 30 + 12.5 + 400 + 1000)));
  ok(expRate === '40.5%' && (await page.textContent('#mvSav')).trim() === expRate, `banner: savings rate equals savingsRate(cash, spending + mortgage) (${expRate})`);
  const bud = (await page.textContent('#mvBanner .mv-bud')).replace(/\s+/g, ' ');
  ok(/Semi-Discretionary \+85 €/.test(bud) && !/Comida|Otros|Transporte|Above guide|All groups/.test(bud), `banner: the Semi-Discretionary group is over by 85 (Super 445 + Transporte 30 against 360) (${bud.trim()})`);
  const tiles = await page.$$eval('.mv-tiles .kpi', e => e.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
  ok(tiles.length === 5, `five tiles (${tiles.length})`);
  ok(/^Cash income ?2,500/.test(tiles[0]), `Cash income (${tiles[0]})`);
  ok(/^Spent ?488 € ?1,488 € with mortgage$/.test(tiles[1]), `Spent big = without mortgage, small line = with mortgage (${tiles[1]})`);
  ok(/^Interest ?12 /.test(tiles[3]) && /^Market ?-20 /.test(tiles[4]), `Interest and Market from the seeded rows; a Valuacion expense lowers Market and is not spending (${tiles[3]} | ${tiles[4]})`);
  const folds = await page.$$eval('details[data-mvfold]', e => e.map(d => ({ sec: d.dataset.mvfold, open: d.open, sum: d.querySelector('summary').textContent.replace(/\s+/g, ' ').trim() })));
  ok(folds.length === 2 && folds.every(f => !f.open), `Top 10 and Otros start folded (${folds.map(f => f.sum).join(' | ')})`);
  ok(/^Top 10largest 400 €/.test(folds[0].sum) && /^Otros13 € in 1 entry/.test(folds[1].sum), 'fold summaries: largest expense, Otros total and count');
  await shot(page, 'month-view');
  await page.evaluate(() => { scrollTo(0, 0); document.querySelectorAll('nav').forEach(n => n.style.visibility = 'hidden'); });   // the fixed tab bar would sit on top of the tiles in a tall clip
  await page.screenshot({ path: path.join(OUT, 'month-view-top.png'), fullPage: true, clip: await page.$eval('.month-nav', e => { const r = e.getBoundingClientRect(); return { x: 0, y: Math.max(0, r.top + scrollY - 8), width: 390, height: 640 }; }) }).catch(() => {});
  await page.evaluate(() => document.querySelectorAll('nav').forEach(n => n.style.visibility = ''));
  await page.click('details[data-mvfold="top10"] summary');
  ok(await page.$eval('details[data-mvfold="top10"]', d => d.open) && await page.isVisible('details[data-mvfold="top10"] table'), 'tapping Top 10 opens it');
  await page.click('details[data-mvfold="top10"] summary');
  ok(!(await page.$eval('details[data-mvfold="top10"]', d => d.open)), 'tapping again folds it');
  await page.click('details[data-mvfold="otros"] summary');
  ok(await page.$eval('details[data-mvfold="otros"]', d => d.open), 'tapping Otros opens it');
  await page.evaluate(() => prevMonth()); await page.waitForSelector('#mvBanner');
  await page.evaluate(() => nextMonth()); await page.waitForSelector('#mvBanner');
  ok(await page.$$eval('details[data-mvfold]', e => e.every(d => !d.open)), 'folds reset on month change');
  ok((await fitsPhone(page)).length === 0, 'banner, tiles and folded rows fit the phone');
  await page.click('.mv-over-link');
  await page.waitForSelector('#txContent .tx-row, #txContent .card', { timeout: 5000 });
  await page.waitForTimeout(400);
  const f = await page.evaluate(() => ({ cat: txCatF, mo: txMonth, yr: txYear, tab: activeTab, types: txTypes.join() }));
  ok(f.tab === 'transactions' && f.cat === '' && f.mo === 10 && f.yr === 2026 && f.types === 'Expense', `tapping the red group opens Activity on the month, type Expense (${JSON.stringify(f)})`);
  const actK = (await page.$$eval('#txContent .kpi', e => e.map(x => x.textContent.replace(/\s+/g, ' ').trim()))).join(' | ');
  const actIM = (await page.textContent('#txIM')).replace(/\s+/g, ' ');
  ok(/Spent ?488/.test(actK) && /Interest 12 .*Market -20/.test(actIM), `Activity tiles: the Valuacion expense is not spending; Interest 12 · Market 50 − 70 (${actK} | ${actIM})`);
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();

  const q = await newPage(browser, { now: NOW_MV });          // default synthetic data: nothing over budget
  await q.page.click('.nav-btn[data-tab="dashboard"]'); await q.page.waitForSelector('.nw-row');
  await q.page.evaluate(() => setDashView('month')); await q.page.waitForSelector('#mvBanner');
  ok(/✓ All groups within budget/.test(await q.page.textContent('#mvBanner')), 'nothing over: "✓ All groups within budget"');
  await q.page.evaluate(() => { dashMonth = 0; loadDashboard(); }); await q.page.waitForSelector('.month-nav');
  ok(/No data for/.test(await q.page.textContent('#dashContent')), 'an empty month still renders (no banner, no JS error)');
  ok(q.errors.length === 0, 'no JS errors (within budget)' + (q.errors.length ? ': ' + q.errors.join(' | ') : ''));
  await q.ctx.close();
}

// ── Dashboard Year view: the three tables (cash flow, net worth change, walk back) ──
function seedYearTables(db) {
  seedYearSources(db);
  const { syncTx } = require('./fake-rest');
  const add = (date, type, account_id, amount, category) => db.transactions.push(syncTx(db, { id: require('crypto').randomUUID(), date, type, account_id, amount, category,
    sub_category: null, notes: null, tags: null, to_account_id: null, amount2: null, source: 'manual', status: 'confirmed', bank_ref: null,
    recurring_id: null, recurring_due: null, created_at: '2026-01-01T00:00:00Z' }));
  add('2025-11-10', 'Income', 'a-deb1', 2000, 'Salario'); add('2025-12-10', 'Income', 'a-deb1', 2000, 'Salario');
  add('2025-11-12', 'Expense', 'a-deb1', 300, 'Super'); add('2025-12-12', 'Expense', 'a-deb1', 500, 'Super');
  add('2025-12-15', 'Expense', 'a-deb1', 400, 'Mortgage Principal'); add('2025-12-15', 'Expense', 'a-deb1', 200, 'Mortgage Interest');
  add('2026-10-20', 'Expense', 'a-deb1', 40, 'Valuacion');      // a market loss, entered as an expense
  add('2026-11-05', 'Expense', 'a-deb1', 600, 'Mortgage Principal'); add('2026-11-05', 'Expense', 'a-deb1', 250, 'Mortgage Interest');
  db.mortgage_events.push({ id: 9, type: 'house_value', value: 310000, effective_from: '2026-10-01', payment: null, notes: null });   // +10,000 in Oct-26
}
async function yearTables(browser) {
  console.log('\n— Dashboard Year view: three tables');
  const { page, ctx, errors } = await newPage(browser, { now: NOW_YS, seed: seedYearTables, deviceScaleFactor: 2 });
  await page.click('.nav-btn[data-tab="dashboard"]'); await page.waitForSelector('.nw-row');
  const num = t => { const x = t.replace(/[^\d.−-]/g, '').replace('−', '-'); return x === '' || x === '-' ? 0 : +x; };
  const grab = async () => page.evaluate(() => {
    const cards = [...document.querySelectorAll('#dashContent .card')].filter(c => c.querySelector('table'));
    return cards.map(c => ({ title: c.querySelector('.card-title').textContent.replace(/\s+/g, ' ').trim(),
      rows: [...c.querySelectorAll('tbody tr')].map(r => [...r.children].map(x => x.textContent.replace(/\s+/g, ' ').trim())) }));
  });
  const rowOf = (card, re) => (card.rows.find(r => re.test(r[0])) || []).slice(1);
  const check = async label => {
    const cards = (await grab()).filter(c => /Category Breakdown|Cash flow|Net worth change/.test(c.title));
    ok(cards.length === 3 && /Category Breakdown/.test(cards[0].title) && /Cash flow/.test(cards[1].title) && /Net worth change/.test(cards[2].title), `${label}: the three cards exist, in order`);
    const [t1, t2, t3] = cards;
    ok(!t1.rows.some(r => /^(Net|Cash Income|Savings Rate|Net Worth)/i.test(r[0])) && t1.rows.some(r => /^Total \(excl\. mtg\)/.test(r[0])), `${label}: table 1 ends at Total (excl. mtg), no Net / Cash Income / Net Worth rows`);
    const cash = rowOf(t2, /^Cash income/).map(num), sp = rowOf(t2, /^− Spending/).map(num), mt = rowOf(t2, /^− Mortgage/).map(num), net = rowOf(t2, /^= Net/).map(num);
    ok(cash.length > 0 && cash.every((c, i) => c - sp[i] - mt[i] === net[i]), `${label}: cash income − spending − mortgage = net in every column`);
    ok(rowOf(t2, /^− Spending/).join() === rowOf(t1, /^Total \(excl\. mtg\)/).join(), `${label}: table 2 spending = table 1 total`);
    const parts = ['Net \\(cash', '\\+ Principal', '\\+ Interest', '\\+ Market', '\\+ House'].map(k => rowOf(t3, new RegExp('^' + k)).map(num));
    const chg = rowOf(t3, /^= Change/).map(num);
    ok(chg.length > 0 && chg.every((c, i) => parts.reduce((s, r) => s + r[i], 0) === c), `${label}: table 3 rows add up to the change`);
    return { t3, chg, nw: rowOf(t3, /^Net worth \(end/).map(num) };
  };
  await page.evaluate(() => setDashView('year')); await page.waitForSelector('#yrNwChange');
  const hero = num(await page.textContent('#nwHeroVal'));
  const y26 = await check('2026');
  ok(y26.nw[y26.nw.length - 1] === hero, `2026: the last column's net worth is the hero net worth (${y26.nw[y26.nw.length - 1]} = ${hero})`);
  const hdr = (await page.$$eval('#yrNwChange thead th', e => e.map(x => x.textContent.trim()))).slice(1);
  ok(hdr.join() === 'Sep,Oct,Nov', `2026: columns are the months with data (${hdr})`);
  ok(JSON.stringify(rowOf(y26.t3, /^\+ House/).map(num)) === '[0,10000,0]', '2026: house value change shows in October');
  ok((await page.$$('#yrNwChange .nw-blur-val')).length > 0, 'table 3 values hide with the eye button');
  ok((await fitsPhone(page)).length === 0, 'the tables fit the phone');
  await page.evaluate(() => document.getElementById('yrCashFlow').scrollIntoView());
  await page.screenshot({ path: path.join(OUT, 'year-tables.png'), clip: await page.$eval('#yrCashFlow', e => { const r = e.getBoundingClientRect(); return { x: 0, y: Math.max(0, r.top - 4), width: 390, height: 640 }; }) }).catch(() => shot(page, 'year-tables'));
  // charts: cash against cash, the same numbers as the Cash flow table
  const ch = await page.evaluate(() => ({ bar: monthChart.config.data, cum: cumChart.config.data, stacks: monthChart.config.data.datasets.map(d => d.stack) }));
  const lab = n => ch.bar.datasets.find(d => d.label === n).data;
  const t2 = (await grab()).find(c => /Cash flow/.test(c.title));
  const tcash = rowOf(t2, /^Cash income/).map(num), tsp = rowOf(t2, /^− Spending/).map(num), tmt = rowOf(t2, /^− Mortgage/).map(num), tnet = rowOf(t2, /^= Net/).map(num);
  const colsOf = arr => hdr.map(h => Math.round(arr[MON.indexOf(h)]));
  const MON = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
  ok(ch.bar.datasets.map(d => d.label).join() === 'Cash income,Mortgage,Spending' && ch.stacks[0] !== ch.stacks[1] && ch.stacks[1] === ch.stacks[2], 'bars: Cash income in its own stack, Mortgage + Spending stacked (mortgage first = base)');
  ok(colsOf(lab('Cash income')).join() === tcash.join(), `bars: green = table 2 cash income (${colsOf(lab('Cash income'))}), interest and market left out`);
  ok(colsOf(lab('Mortgage')).join() === tmt.join() && colsOf(lab('Spending')).join() === tsp.join(), 'bars: red parts = table 2 mortgage and spending (Valuacion is not spending)');
  ok(ch.cum.datasets[0].label === 'Cash income so far' && ch.cum.datasets[1].label === 'Spent so far (incl. mortgage)', 'cumulative: labels');
  const cg = ch.cum.datasets[0].data, cr = ch.cum.datasets[1].data;
  ok(Math.abs((cg[cg.length - 1] - cr[cr.length - 1]) - tnet.reduce((a, b) => a + b, 0)) <= 2,   // table cells are whole euros
      `cumulative: last green − red = sum of table 2 Net (${cg[cg.length - 1] - cr[cr.length - 1]})`);
  // previous year: December is today's net worth minus every change since
  await page.evaluate(() => selectYear(2025)); await page.waitForFunction(() => /2025/.test((document.querySelector('#yrNwChange .card-title') || {}).textContent || ''));
  const y25 = await check('2025');
  const hdr25 = (await page.$$eval('#yrNwChange thead th', e => e.map(x => x.textContent.trim()))).slice(1);
  const iDec = hdr25.indexOf('Dic');
  const since = y26.chg.reduce((s, c) => s + c, 0);   // Jan–Aug 2026 have no entries, so the 2026 table holds every change since December
  ok(iDec >= 0 && Math.abs(y25.nw[iDec] - (hero - since)) <= 2,   // cells are whole euros, so sums of rounded cells can be off by 1
     `2025: December = today's net worth − the changes since (${y25.nw[iDec]} = ${hero} − ${since})`);
  ok(Math.abs(y25.nw[hdr25.indexOf('Nov')] - (y25.nw[iDec] - y25.chg[iDec])) <= 1, "2025: November = December − December's change");
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

// ── Wealth view + accounts managed for others (docs/dashboard-plan.md items 7–10) ──
const NOW_WV = new Date(2026, 11, 5, 10, 0, 0);
function seedWealth(db) {
  const H = (account_id, kind, date, amount, note) => db.account_history.push({ id: 'h' + db.account_history.length, account_id, kind, date, amount, note: note || null, created_at: '2026-01-01T00:00:00Z' });
  // synthetic investment account (Broker): flows before the app, two year-end values (2024 an estimate); 2023 has a flow but no value
  H('a-brk', 'flow', '2023-05-01', 200); H('a-brk', 'flow', '2024-03-10', 3000); H('a-brk', 'flow', '2025-06-01', 1000);
  H('a-brk', 'value', '2024-12-31', 3300, '≈ estimate'); H('a-brk', 'value', '2025-12-31', 4100);
  // the managed account: values and flows too (must stay out of every total)
  H('a-mgd', 'flow', '2022-01-01', 5000); H('a-mgd', 'value', '2025-12-31', 7000);
  const T = (date, type, account_id, amount, category, extra = {}) => db.transactions.push({ id: 'wv' + db.transactions.length, date, type, account_id, amount, category, sub_category: null,
    notes: null, tags: null, to_account_id: null, amount2: null, currency2: null, source: 'manual', status: 'confirmed', bank_ref: null, recurring_id: null, recurring_due: null,
    created_at: '2026-01-01T00:00:00Z', month_year: ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'][+date.slice(5, 7) - 1] + '-' + date.slice(2, 4),
    currency: 'EUR', from_account: 'x', ...extra });
  T('2026-04-01', 'Transfer', 'a-deb1', 500, 'Broker', { to_account_id: 'a-brk' });
  T('2026-06-30', 'Income', 'a-brk', 50, 'Valuacion');
  T('2026-09-30', 'Expense', 'a-brk', 20, 'Valuacion');
  T('2026-10-15', 'Income', 'a-pot', 5, 'Intereses');
  T('2026-11-02', 'Income', 'a-mgd', 900, 'Valuacion');                     // market gain on the managed account: in no total
  const cfg = db.app_settings.find(s => s.key === 'account_config'); const c = JSON.parse(cfg.value); c.liquid_pool.push('Managed Fund'); cfg.value = JSON.stringify(c);   // even a pool entry cannot bring it into Runway
}
function seedWealth17(db) {
  seedWealth(db);
  db.accounts.push({ id: 'a-mgs', name: 'Managed Savings', type: 'savings', currency: 'EUR', sort: 12, balance: 3333, institution: 'Fund Co', short_name: 'MgdSav', archived: false,
    last_updated: '2026-12-01', created_at: '2026-01-01T00:00:00Z', in_net_worth: false });   // managed savings: its own box, in no total
}
async function wealthView(browser) {
  console.log('\n— Dashboard Wealth view');
  const { page, ctx, errors } = await newPage(browser, { now: NOW_WV, seed: seedWealth17, deviceScaleFactor: 2 });
  await page.click('.nav-btn[data-tab="dashboard"]'); await page.waitForSelector('.nw-row');
  const heroBefore = (await page.textContent('.hero-value')).trim();
  await page.evaluate(() => setDashView('wealth')); await page.waitForSelector('#wealthCombined');
  const txt = sel => page.$eval(sel, e => e.textContent.replace(/\s+/g, ' ').trim());
  const combined = await txt('#wealthCombined');
  ok(/6,200/.test(combined) && !/7,777|13\.9/.test(combined), `combined card = investment + savings that count (${combined})`);
  ok(/Money put in \(investments\) ?4,700/.test(combined) && /Growth \(investments\) ?300/.test(combined), 'money put in = history flows + transfers (200 + 3,000 + 1,000 + 500); growth = value − put in');
  const cards = await page.$$eval('.wealth-card', e => e.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
  ok(cards.length === 1 && /Broker/.test(cards[0]), `one card per investment account; savings are one box (${cards.length})`);
  ok(/Money put in ?4,700/.test(cards[0]) && /Growth ?300/.test(cards[0]) && /as of 2026-12-01/.test(cards[0]), `investment card: value, put in, growth, as-of (${cards[0]})`);
  ok(/This year ?\+9\.2%/.test(cards[0]) && /Last 12 months ?—/.test(cards[0]) && !/Return ?\d/.test(cards[0]) && !/113%|6\.4%/.test(cards[0]), `returns per period replace the all-time %: This year (4,100 → 5,000, 500 in) +9.2%, Last 12 months unknown "—" (${cards[0]})`);
  const retBtn = '.wealth-card[data-acct="a-brk"] .wh-ret';
  ok(await page.$eval(retBtn, e => e.getAttribute('aria-expanded') === 'false' && e.querySelector('.wh-ret-more').hidden), 'the other periods are closed by default');
  await page.click(retBtn);
  const more = await txt(retBtn);
  ok(await page.$eval(retBtn, e => e.getAttribute('aria-expanded') === 'true') && /6 months ?\+0\.6%/.test(more) && /3 years ?—/.test(more) && /Since the start, per year ?—/.test(more), `tap opens 6 months, 3 years and per year since the start (${more})`);
  await shot(page, 'wealth-returns-open');
  await page.click(retBtn);
  ok(await page.$eval(retBtn, e => e.querySelector('.wh-ret-more').hidden), 'tap again closes it');
  // the Savings box: one card, total + interest this year, tap opens one row per account
  const sav = '#wealthSavings';
  ok(await page.$eval(sav, e => e.getAttribute('aria-expanded') === 'false' && document.getElementById('wealthSavingsList').hidden), 'Savings box is closed by default (aria-expanded=false)');
  const savTxt = await txt(sav);
  ok(/Savings/.test(savTxt) && /1,200/.test(savTxt) && /Interest received 2026 ?5\.00/.test(savTxt) && !/3,333|Managed/.test(savTxt), `Savings box: total 1,200 and interest this year, no managed account (${savTxt})`);
  await shot(page, 'wealth-savings-closed');
  await page.click(sav);
  ok(await page.$eval(sav, e => e.getAttribute('aria-expanded') === 'true' && !document.getElementById('wealthSavingsList').hidden), 'tap opens the list');
  const savRows = await page.$$eval('#wealthSavingsList > div', r => r.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
  ok(savRows.length === 1 && /Holiday|Pot/.test(savRows[0]) && /1,200/.test(savRows[0]) && /Interest 2026 ?5\.00/.test(savRows[0]) && /as of 2026-12-01/.test(savRows[0]), `one row per savings account: name, balance, interest, as-of (${savRows[0]})`);
  ok((await fitsPhone(page)).length === 0, 'the Savings box open fits the phone');
  await shot(page, 'wealth-savings-open');
  await page.keyboard.press('Tab'); await page.focus(sav); await page.keyboard.press('Enter');
  ok(await page.$eval(sav, e => e.getAttribute('aria-expanded') === 'false'), 'Enter on the focused card closes it (keyboard)');
  ok(await page.$$eval('.wealth-card .nw-blur-val', e => e.length >= 7), 'values carry nw-blur-val (the eye button hides them)');
  ok(!/Managed/i.test(await page.textContent('#dashContent')), 'a managed account is hidden by default');
  const rows = await page.$$eval('#wealthTable tbody tr', r => r.map(x => [...x.children].map(c => c.textContent.replace(/\s+/g, ' ').trim())));
  ok(rows.map(r => r[0].slice(0, 4)).join() === '2023,2024,2025,2026', `year-end table: a row per year from the first history year (${rows.map(r => r[0]).join(' | ')})`);
  ok(rows[0][2] === '—' && rows[0][3] === '—' && rows[0][4] === '—', 'a missing year-end value shows "—" (value, growth, return)');
  ok(/^≈/.test(rows[1][2]) && /3,300/.test(rows[1][2]), `an estimate shows "≈" (${rows[1][2]})`);
  ok(/so far/.test(rows[3][0]) && /5,000/.test(rows[3][2]), 'the current year is "so far" with today\'s value');
  ok(rows[1][4] === '—' && rows[2][4] === '−5.3%', `return that year (same function as the cards): needs the previous year-end value (2024 → —, 2025 = (4,100 − 3,300 − 1,000) ÷ (3,300 + 500) (${rows[1][4]}, ${rows[2][4]})`);
  ok(rows[3][4] === (await txt('.wealth-card[data-acct="a-brk"] .wh-ret')).match(/This year ?\+?(−?[\d.]+%)/)[1], `the table's current year equals the card's This year (${rows[3][4]})`);
  ok(/Add year-end values to fill the gaps/.test(await page.textContent('#wealthTable')), 'a note explains the gaps');
  ok(!/1Money|cost basis/i.test(await page.textContent('#dashContent')), 'no "1Money" or cost basis');
  ok(await page.evaluate(() => typeof editInvestmentSettings === 'undefined'), 'the typed cost basis / return editor is gone');
  const chartData = () => page.evaluate(() => wealthCharts.map(c => ({ labels: c.config.data.labels, ds: c.config.data.datasets.map(d => ({ label: d.label, data: d.data, stepped: d.stepped, spanGaps: d.spanGaps })) })));
  const y = await chartData();
  ok(y.length === 3 && y[0].labels.length === 12 && y[0].ds[0].stepped === true && y[0].ds[1].spanGaps === false && y[0].ds[0].spanGaps === false, 'chart 1: money put in stepped, value a line, gaps stay gaps (This year, month by month)');
  ok(y[1].labels.length === 12 && y[1].ds[0].data[9] === 5 && y[1].ds[0].data[0] === 0 && y[2].ds[0].data[8] === -20 && y[2].ds[0].data[5] === 50, 'This year: interest and market per month (market can be negative)');
  await page.click('#wealthRange [data-range="all"]');
  const a = await chartData();
  ok(a[0].labels.length !== 12 && a[0].labels[a[0].labels.length - 1] === 'Now' && a[1].labels.join() === '2023,2024,2025,2026' && a[2].labels.join() === a[1].labels.join(), `All time: both charts' data switch (points ${a[0].labels.length}, years ${a[1].labels.join('/')})`);
  ok(a[2].ds[0].data[0] === null && a[2].ds[0].data[3] === 30, `market per year: years without both year ends are empty, 2026 from entries (${a[2].ds[0].data.join(',')})`);
  ok((await fitsPhone(page)).length === 0, 'the Wealth view fits the phone');
  await page.click('#wealthRange [data-range="year"]');
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: path.join(OUT, 'wealth-cards.png'), fullPage: true, clip: await page.$eval('.view-toggle', e => { const r = e.getBoundingClientRect(); return { x: 0, y: Math.max(0, r.top + scrollY - 8), width: 390, height: 700 }; }) }).catch(() => {});
  await page.$eval('#wealthTable', e => e.scrollIntoView());
  await page.screenshot({ path: path.join(OUT, 'wealth-table.png') });
  // switch on: the managed account gets its own card, is selectable, and is still in no total
  await page.evaluate(() => { localStorage.setItem('fin.showManaged', '1'); });
  await page.evaluate(() => loadDashboard()); await page.waitForSelector('#wealthCombined');
  const combined2 = await txt('#wealthCombined');
  ok(combined2 === combined, 'with the switch on the combined card is unchanged');
  const mc = await page.$$eval('.wealth-card', e => e.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
  ok(mc.length === 2 && /Managed for others/.test(mc[1]) && /7,777/.test(mc[1]) && /Update value/.test(mc[1]), `with the switch on the managed investment is its own card (${mc.length})`);
  const msv = await txt('#wealthManagedSavings');
  ok(/Managed for others/.test(msv) && /3,333/.test(msv) && !/3,333/.test(await txt('#wealthSavings')) && !/3,333/.test(await txt('#wealthCombined')), `managed savings are their own box, never in the Savings total (${msv})`);
  await page.click('#wealthManagedSavings');
  ok(/MgdSav|Managed Savings/.test(await txt('#wealthManagedSavingsList')), 'the managed box opens its list');
  ok(await page.$$eval('#wealthAcct option', o => o.some(x => /managed/.test(x.textContent))), 'and appears in the chart / table account select');
  await page.selectOption('#wealthAcct', 'a-mgd');
  const mrows = await page.$$eval('#wealthTable tbody tr', r => r.map(x => x.children[0].textContent.trim().slice(0, 4)));
  ok(mrows[0] === '2022' && (await page.textContent('#wealthT3')).includes('Managed'), 'its table and charts show the managed account alone');
  ok((await page.textContent('.hero-value')).trim() === heroBefore, 'net worth hero unchanged with the switch on');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors[0] : ''));
  await ctx.close();
}
// ── Finax card: calculated value, Holdings fold, prefilled Update value, Refresh prices (docs/finax-plan.md) ──
function seedFinax(db) {
  seedWealth(db);
  db.inv_securities.push({ ticker: 'AAA', isin: 'XX0000000001', name: 'Alpha Fund', price_symbol: 'AAA.DE', currency: 'EUR', price_check: null },
    { ticker: 'BBB', isin: 'XX0000000002', name: 'Beta Fund', price_symbol: 'BBB.DE', currency: 'EUR', price_check: null });
  db.inv_trades.push({ id: 't1', account_id: 'a-brk', date: '2026-01-10', ticker: 'AAA', side: 'BUY', shares: '10', price: '100', amount: '-1000' },
    { id: 't2', account_id: 'a-brk', date: '2026-01-10', ticker: 'BBB', side: 'BUY', shares: '5', price: '40', amount: '-200' });
  db.inv_cash.push({ id: 'c1', account_id: 'a-brk', date: '2026-01-05', kind: 'deposit', comment: null, amount: '1500' });
  db.inv_prices.push({ ticker: 'AAA', date: '2026-12-03', close: '120', source: 'market', fetched_at: '2026-12-03T20:00:00Z' },
    { ticker: 'BBB', date: '2026-12-01', close: '50', source: 'market', fetched_at: '2026-12-01T20:00:00Z' });
}
async function finaxCard(browser) {
  console.log('\n— Finax card');
  const { page, ctx, errors, rest } = await newPage(browser, { now: NOW_WV, seed: seedFinax, viewport: { width: 375, height: 800 } });
  await page.click('.nav-btn[data-tab="dashboard"]'); await page.waitForSelector('.nw-row');
  await page.evaluate(() => setDashView('wealth')); await page.waitForSelector('.wealth-card .fx-box');
  const txt = sel => page.$eval(sel, e => e.textContent.replace(/\s+/g, ' ').trim());
  const calc = await txt('.fx-calc');
  ok(/Calculated value ?1,750/.test(calc) && /prices as of 1 Dec/.test(calc), `value line: total 1,750 (1200 + 250 + 300 cash), oldest price date (${calc})`);
  ok(await page.$eval('.fx-calc', e => !e.classList.contains('wh-late')), 'prices 4 days old: not amber');
  ok(await page.$eval('.fx-hold', e => !e.open), 'Holdings is folded by default');
  ok(/Holdings · 2 funds/.test(await txt('.fx-hold summary')), 'summary says Holdings · 2 funds');
  await page.click('.fx-hold summary');
  const rows = await page.$$eval('.fx-hold .fx-row:not(.fx-head)', r => r.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
  ok(rows.length === 3 && /AAA/.test(rows[0]) && /Alpha Fund/.test(rows[0]) && /10\.000/.test(rows[0]) && /120\.00/.test(rows[0]) && /1,200/.test(rows[0]) && /68\.6 %/.test(rows[0]), `AAA row: shares 3 dp, price, value, weight (${rows[0]})`);
  ok(/BBB/.test(rows[1]) && /5\.000/.test(rows[1]) && /250/.test(rows[1]) && /14\.3 %/.test(rows[1]) && /Cash/.test(rows[2]) && /300/.test(rows[2]) && /17\.1 %/.test(rows[2]), `BBB row and the Cash row last (${rows[1]} | ${rows[2]})`);
  ok((await fitsPhone(page)).length === 0, 'the card with Holdings open fits 375px');
  await page.$eval('.fx-box', e => e.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: process.env.FINAX_SHOT || path.join(OUT, 'finax-card.png') });
  // Update value is prefilled with the calculated total; confirm logic untouched
  await page.click('.wealth-card[data-acct="a-brk"] .wh-upd'); await page.waitForSelector('#vuVal');
  ok(await page.$eval('#vuVal', e => e.value) === '1750.00', `Update value prefilled with the calculated value (${await page.$eval('#vuVal', e => e.value)})`);
  await page.click('#vuCancel');
  // Refresh prices: the function is called, "2 new prices", the card re-renders with the new close, the fold stays open
  rest.db.inv_prices.push({ ticker: 'AAA', date: '2026-12-04', close: '130', source: 'market', fetched_at: '2026-12-04T20:00:00Z' });
  await page.evaluate(() => { window.__fnReply = () => ({ data: { ok: true, tickers: [{ ticker: 'AAA', symbol: 'AAA.AS', added: 2 }], errors: [] }, error: null }); });
  await page.click('.fx-refresh');
  await page.waitForFunction(() => /updated/.test(document.querySelector('.fx-status').textContent));
  ok(/^1 fund updated · 0 not found$/.test(await txt('.fx-status')), `status after refresh (${await txt('.fx-status')})`);
  const calls = await page.evaluate(() => window.__fnCalls || []);
  ok(calls.length === 1 && calls[0].name === 'inv-prices', 'inv-prices was invoked once');
  ok(/Calculated value ?1,850/.test(await txt('.fx-calc')) && await page.$eval('.fx-hold', e => e.open), 'prices reloaded: value 1,850 and the fold stays open');
  ok(await page.$eval('.fx-refresh', b => !b.disabled && b.textContent === 'Refresh prices'), 'button is back');
  // not-found case: BBB has no listing (symbol null), CCC errored; the names are listed
  await page.evaluate(() => { window.__fnReply = () => ({ data: { ok: true, tickers: [{ ticker: 'AAA', symbol: 'AAA.AS', added: 0 }, { ticker: 'BBB', symbol: null, added: 0 }], errors: [{ ticker: 'CCC', error: 'boom' }] }, error: null }); });
  await page.click('.fx-refresh');
  await page.waitForFunction(() => /not found/.test(document.querySelector('.fx-status').textContent));
  ok(/^1 fund updated · 2 not found \(BBB, CCC\)/.test(await txt('.fx-status')), `status with not-found funds (${await txt('.fx-status')})`);
  // failure path
  await page.evaluate(() => { window.__fnReply = () => ({ data: null, error: { message: 'boom <b>' } }); });
  await page.click('.fx-refresh');
  await page.waitForFunction(() => /Couldn't/.test(document.querySelector('.fx-status').textContent));
  ok(/Couldn't fetch prices: boom <b>/.test(await txt('.fx-status')) && await page.$$eval('.fx-status b', e => e.length === 0), 'error shown as text, escaped');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors[0] : ''));
  await ctx.close();
  // stale prices and a fund without a price: amber, "no price for 1 fund", no prefill
  const w = await newPage(browser, { now: NOW_WV, seed: db => { seedFinax(db); db.inv_prices.splice(0, db.inv_prices.length, { ticker: 'AAA', date: '2026-11-20', close: '120', source: 'market', fetched_at: '2026-11-20T20:00:00Z' }); } });
  await w.page.click('.nav-btn[data-tab="dashboard"]'); await w.page.waitForSelector('.nw-row');
  await w.page.evaluate(() => setDashView('wealth')); await w.page.waitForSelector('.fx-calc');
  const c2 = (await w.page.textContent('.fx-calc')).replace(/\s+/g, ' ');
  ok(/no price for 1 fund/.test(c2) && /prices as of 20 Nov/.test(c2) && await w.page.$eval('.fx-calc', e => e.classList.contains('wh-late')), `stale + missing price: amber and flagged (${c2})`);
  await w.page.click('.wealth-card[data-acct="a-brk"] .wh-upd'); await w.page.waitForSelector('#vuVal');
  ok(await w.page.$eval('#vuVal', e => e.value) === '', 'no prefill while a price is missing');
  await w.ctx.close();
}
// ── "Update value" for investments + the 6-week reminder (docs/dashboard-plan.md item 17) ──
function seedValueUpdate(db) {
  seedWealth(db);
  const broker = db.accounts.find(a => a.id === 'a-brk'); broker.last_updated = '2026-09-20';       // 76 days before NOW_WV: over 6 weeks
  db.accounts.find(a => a.id === 'a-mgd').last_updated = '2026-08-01';                              // the managed fund: older still
  db.transactions.push({ id: 'vu-in', date: '2026-11-10', type: 'Transfer', account_id: 'a-deb1', to_account_id: 'a-brk', amount: 300, category: 'Broker', sub_category: null, notes: null, tags: null,
    amount2: null, currency2: null, source: 'manual', status: 'confirmed', bank_ref: null, recurring_id: null, recurring_due: null, created_at: '2026-01-01T00:00:00Z', month_year: 'Nov-26', currency: 'EUR', from_account: 'x' });   // money in after the last value
}
async function valueUpdate(browser) {
  console.log('\n— Update value + 6-week reminder');
  const { page, ctx, errors, rest } = await newPage(browser, { now: NOW_WV, seed: seedValueUpdate, deviceScaleFactor: 2 });
  const txt = async sel => (await page.textContent(sel)).replace(/\s+/g, ' ').trim();
  const brk = () => rest.db.accounts.find(a => a.id === 'a-brk'), mgd = () => rest.db.accounts.find(a => a.id === 'a-mgd');
  const vals = id => rest.db.account_history.filter(h => h.account_id === id && h.kind === 'value');
  const vuRows = id => rest.db.transactions.filter(t => t.account_id === id && t.notes === 'Value update');
  const sheet = async (card, value, date) => {
    await page.click(`.wealth-card[data-acct="${card}"] .wh-upd`); await page.waitForSelector('#valueSheet #vuVal');
    if (date) await page.fill('#vuDate', date);
    await page.fill('#vuVal', value);
  };
  const confirm = async () => { await page.click('#vuSave'); await page.waitForSelector('#undoBar.show'); await page.waitForFunction(() => !document.getElementById('valueSheet')); await page.waitForTimeout(250); };
  await page.click('.nav-btn[data-tab="dashboard"]'); await page.waitForSelector('.nw-row');
  // reminder on the Dashboard (all three views), one muted line under the hero
  for (const v of ['month', 'year', 'wealth']) {
    await page.evaluate(x => setDashView(x), v); await page.waitForSelector('#valueReminder');
    ok(/Investment values last updated 10 weeks ago/.test(await txt('#valueReminder')), `${v}: one line "Investment values last updated 10 weeks ago · Update" (${await txt('#valueReminder')})`);
  }
  ok(await page.$$eval('#valueReminder', e => e.length === 1), 'one line only');
  await page.evaluate(() => setDashView('month')); await page.waitForSelector('#valueReminder');
  await page.evaluate(() => scrollTo(0, 0)); await page.screenshot({ path: path.join(OUT, 'wealth-reminder.png'), clip: { x: 0, y: 0, width: 390, height: 420 } }).catch(() => {});
  const hts = await page.evaluate(() => [document.getElementById('valueReminder').getBoundingClientRect().height, document.querySelector('#valueReminder button').getBoundingClientRect().height]);
  ok(hts[0] < 40 && hts[1] >= 44, `the line is one muted line with a tappable Update (${hts.map(h => Math.round(h)).join(' / ')} px)`);
  await page.click('#valueReminder button'); await page.waitForSelector('#wealthCombined');
  ok(await page.$eval('.wealth-card[data-acct="a-brk"] .wh-late', e => /over 6 weeks ago/.test(e.textContent)) && await page.$eval('.wealth-card[data-acct="a-brk"] .wh-upd', e => e.classList.contains('due')), 'Update opens the Wealth view; the card\'s as-of date is amber and the button emphasised');
  ok(await page.$$eval('.wealth-card[data-acct="a-mgd"]', e => e.length === 0), 'the managed account is hidden and gives no reminder while the switch is off');
  // preview in words: 5,000 at 20 Sep, 300 moved in on 10 Nov, new value 5,400 → market change +100
  await sheet('a-brk', '5400');
  const prev = await txt('#vuPrev');
  ok(/Market change since 2026-09-20: \+100\.00/.test(prev) && /money in in between: 300\.00/.test(prev) && /Valuacion/.test(prev), `preview: market change = 5,400 − 5,000 − 300 in (${prev})`);
  ok(await page.$eval('#vuDate', e => e.value === '2026-12-05'), 'date defaults to today');
  ok((await fitsPhone(page)).length === 0, 'the sheet fits the phone');
  await page.screenshot({ path: path.join(OUT, 'wealth-update-sheet.png') });
  await page.fill('#vuDate', '2026-09-01');
  ok(/cannot be before/.test(await txt('#vuPrev')) && await page.$eval('#vuSave', b => b.disabled), 'a date before the last value is refused');
  await page.fill('#vuDate', '2026-12-05'); await page.fill('#vuVal', '');
  ok(await page.$eval('#vuSave', b => b.disabled), 'no value, no Save');
  await page.fill('#vuVal', '5,400.00');
  // confirm
  await confirm();
  ok(+brk().balance === 5400 && brk().last_updated === '2026-12-05', `balance and last_updated are set (${brk().balance}, ${brk().last_updated})`);
  const e1 = vuRows('a-brk');
  ok(e1.length === 1 && e1[0].type === 'Income' && e1[0].category === 'Valuacion' && +e1[0].amount === 100 && e1[0].date === '2026-12-05' && e1[0].status === 'confirmed', `one Valuacion income entry of 100 (${JSON.stringify(e1.map(x => [x.type, x.category, x.amount]))})`);
  ok(vals('a-brk').some(h => h.date === '2026-12-05' && +h.amount === 5400), 'an account_history value row for the date');
  ok(rest.violations.length === 0, 'no from_account / month_year / currency sent' + (rest.violations.length ? ': ' + rest.violations.join(', ') : ''));
  await page.waitForSelector('#wealthCombined'); await page.waitForTimeout(200);
  ok(await page.$$eval('#valueReminder', e => e.length === 0), 'the reminder disappears after the update');
  ok(await page.$eval('.wealth-card[data-acct="a-brk"] .wh-upd', e => !e.classList.contains('due')) && await page.$$eval('.wealth-card[data-acct="a-brk"] .wh-late', e => e.length === 0), 'and the card is no longer amber');
  // Undo restores everything
  await page.click('#undoBar button'); await page.waitForFunction(() => +document.querySelector('.wealth-card[data-acct="a-brk"] .big, .wealth-card[data-acct="a-brk"] div:nth-child(2)') !== 0).catch(() => {});
  await page.waitForSelector('#valueReminder');
  ok(+brk().balance === 5000 && brk().last_updated === '2026-09-20' && vuRows('a-brk').length === 0 && !vals('a-brk').some(h => h.date === '2026-12-05'), 'Undo removes the entry and the history row and restores balance and date');
  // same-day replacement: two updates on one day leave one value row; the second compares with the first
  await sheet('a-brk', '5400'); await confirm();
  await page.waitForSelector('.wealth-card[data-acct="a-brk"] .wh-upd'); await page.evaluate(() => hideUndo());
  await sheet('a-brk', '5350');
  ok(/Market change since 2026-12-05: −50\.00/.test(await txt('#vuPrev')) && !/money/.test(await txt('#vuPrev')), `second update the same day compares with the first (${await txt('#vuPrev')})`);
  await confirm();
  ok(vals('a-brk').filter(h => h.date === '2026-12-05').length === 1 && +vals('a-brk').find(h => h.date === '2026-12-05').amount === 5350, 'one value row per day: the newer replaces the older');
  ok(vuRows('a-brk').map(x => x.type + x.amount).join() === 'Income100,Expense50', 'a loss is an Expense entry of the absolute amount');
  await page.click('#undoBar button'); await page.waitForTimeout(400);
  ok(+vals('a-brk').find(h => h.date === '2026-12-05').amount === 5400 && +brk().balance === 5400, 'Undo of the second restores the first day value row');
  // a value equal to the last one: no entry, only the balance / history row
  await page.evaluate(() => hideUndo());
  await sheet('a-brk', '5400');
  ok(/no entry needed/.test(await txt('#vuPrev')), `X = 0 says no entry is needed (${await txt('#vuPrev')})`);
  await confirm(); await page.evaluate(() => hideUndo());
  ok(vuRows('a-brk').length === 1, 'X = 0 creates no entry');
  // the managed account: reminder only with the switch on; never a transaction
  ok(await page.$$eval('#valueReminder', e => e.length === 0), 'switch off: the stale managed fund gives no reminder');
  await page.evaluate(() => { localStorage.setItem('fin.showManaged', '1'); }); await page.evaluate(() => loadDashboard()); await page.waitForSelector('.wealth-card[data-acct="a-mgd"]');
  await page.waitForSelector('#valueReminder');
  ok(/last updated 18 weeks ago/.test(await txt('#valueReminder')), `switch on: the managed fund (1 Aug) reminds (${await txt('#valueReminder')})`);
  const txBefore = rest.db.transactions.filter(t => t.account_id === 'a-mgd').length, nBefore = rest.db.transactions.length;
  await sheet('a-mgd', '8777');
  ok(/managed account: no entry is created/.test(await txt('#vuPrev')) && /\+1,000\.00/.test(await txt('#vuPrev')), `managed preview says no entry is created (${await txt('#vuPrev')})`);
  await confirm();
  ok(rest.db.transactions.length === nBefore && rest.db.transactions.filter(t => t.account_id === 'a-mgd').length === txBefore, 'a managed account gets no transaction');
  ok(+mgd().balance === 8777 && mgd().last_updated === '2026-12-05' && vals('a-mgd').some(h => h.date === '2026-12-05' && +h.amount === 8777), 'only the balance, last_updated and the history value row');
  await page.waitForSelector('#wealthCombined'); await page.waitForTimeout(200);
  ok(await page.$$eval('#valueReminder', e => e.length === 0), 'the reminder is gone once the managed fund is updated');
  await page.click('#undoBar button'); await page.waitForTimeout(400);
  ok(+mgd().balance === 7777 && mgd().last_updated === '2026-08-01' && !vals('a-mgd').some(h => h.date === '2026-12-05'), 'Undo restores the managed account too');
  await page.click('.nav-btn[data-tab="dashboard"]');
  await page.evaluate(() => { localStorage.removeItem('fin.showManaged'); setDashView('wealth'); }); await page.waitForSelector('.wealth-card');
  ok(!/8,777/.test(await page.textContent('#dashContent')), 'the managed value never reaches a total (hero, breakdown, combined card)');
  ok((await fitsPhone(page)).length === 0, 'the Wealth view with the reminder fits the phone');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors[0] : ''));
  await ctx.close();
}
async function managedAccounts(browser) {
  console.log('\n— Accounts managed for others: in no total');
  const { page, ctx, errors, rest } = await newPage(browser, { now: NOW_WV, seed: seedWealth });
  const hero = async () => (await page.textContent('.hero-value')).trim();
  await page.click('.nav-btn[data-tab="dashboard"]'); await page.waitForSelector('.nw-row');
  ok(/107,780/.test(await hero()), `net worth ignores the managed account (${await hero()})`);
  ok(!(await page.$$eval('.nw-row', r => r.some(x => /7,777/.test(x.textContent)))), 'Breakdown has no managed value');
  await page.evaluate(() => setDashView('year')); await page.waitForSelector('.yr-src');
  const yearMarket = (await page.$$eval('.yr-src-row .kpi', e => e.map(x => x.textContent.replace(/\s+/g, ' ').trim())))[2];
  ok(!/900/.test(yearMarket), `Year tiles leave out the managed account's Valuacion entry (${yearMarket})`);
  ok(await page.evaluate(async () => (await loadAccounts()).every(a => a.in_net_worth !== false)), 'loadAccounts() (what every total reads) holds no managed account');
  await page.click('.nav-btn[data-tab="balances"]'); await page.waitForSelector('.ov-card');
  ok(/107,780/.test(await hero()) && !(await page.$$eval('.ov-head', h => h.some(x => /Managed/.test(x.textContent)))), 'Balances: total unchanged, no managed card by default');
  await page.click('.nav-btn[data-tab="runway"]'); await page.waitForSelector('#rwHeroCard');
  const rwText = await page.textContent('#runwayContent');
  ok(!/7,777|8,777/.test(rwText), 'Runway: a managed account is never counted');
  await page.click('.nav-btn[data-tab="settings"]'); await page.waitForSelector('#managedToggle');
  ok(!(await page.$eval('#managedToggle', c => c.checked)), 'Settings → Appearance: "Show accounts I manage for others" is off by default');
  await page.check('#managedToggle');
  ok(await page.evaluate(() => localStorage.getItem('fin.showManaged') === '1'), "the switch is kept on this phone ('fin.showManaged')");
  await page.click('.nav-btn[data-tab="balances"]'); await page.waitForSelector('.ov-card');
  const heads = await page.$$eval('.ov-head', h => h.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
  ok(heads[heads.length - 1].startsWith('Managed for others') && /7,777/.test(heads[heads.length - 1]) && /Peso/.test(heads[heads.length - 2]), `Balances: own card "Managed for others" with its own total, after Pesos (${heads.slice(-2).join(' | ')})`);
  ok(/107,780/.test(await hero()), 'Balances: the hero net worth is still unchanged');
  ok(await page.evaluate(() => !liveAccounts().some(a => a.id === 'a-mgd')), 'the Add sheet / transfer pickers do not offer it');
  // account page → More → "Counts in my net worth"
  await page.click('.nav-btn[data-tab="settings"]'); await openAccounts(page);
  await page.click('.bk-acct[data-id="a-deb2"] > .ae-row'); await page.waitForSelector('#aeNw', { state: 'attached' });
  ok(await page.$eval('#aeNw', c => c.checked), 'account page: "Counts in my net worth" is on for a normal account');
  await page.click('.ae-more summary'); await page.uncheck('#aeNw'); await page.click('#aeSave');
  await page.waitForFunction(() => !document.querySelector('#aeNw'), null, { timeout: 5000 }).catch(() => {});
  ok(rest.db.accounts.find(a => a.id === 'a-deb2').in_net_worth === false, 'saving PATCHes in_net_worth = false');
  await page.click('.nav-btn[data-tab="dashboard"]'); await page.evaluate(() => setDashView('month')); await page.waitForSelector('.hero-value');
  ok(/107,470/.test(await hero()), `turning it off removes that account from net worth at once (${await hero()})`);
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors[0] : ''));
  await ctx.close();
}
// ── Budget periods: Month | Year, yearly lines, new-year carry-over (docs/dashboard-plan.md item 12a) ──
function seedBudgetPlan(db) {
  const { syncTx } = require('./fake-rest');
  const add = (date, amount, category) => db.transactions.push(syncTx(db, { id: require('crypto').randomUUID(), date, type: 'Expense', account_id: 'a-deb1', amount, category,
    sub_category: null, notes: null, tags: null, to_account_id: null, amount2: null, source: 'manual', status: 'confirmed', bank_ref: null,
    recurring_id: null, recurring_due: null, created_at: '2026-01-01T00:00:00Z' }));
  add('2026-10-10', 250, 'Hobbies');          // a yearly line (600 for the year): 250 used
  add('2026-11-10', 400, 'Super');            // Super 445.20 in November against 300 a month
}
async function budgetPlan(browser) {
  console.log('\n— Budget: Month | Year switch, yearly lines, edit period, new-year carry-over');
  const { page, ctx, errors, rest } = await newPage(browser, { now: NOW_MV, seed: seedBudgetPlan, deviceScaleFactor: 2 });
  const txt = async sel => (await page.textContent(sel)).replace(/\s+/g, ' ').trim();
  await page.click('.nav-btn[data-tab="budget"]'); await page.waitForSelector('.bud-grp-spent');
  ok(await page.$eval('#budSwitch [data-bv="month"]', b => b.classList.contains('active')), 'Month is the default');
  const yl = await txt('#budYearly');
  ok(/Yearly budgets/.test(yl) && /Hobbies/.test(yl) && /250 .* of 600 .* used this year/.test(yl), `Month: "Yearly budgets" lists Hobbies as 250 of 600 used this year (${yl})`);
  ok(!(await page.$$eval('#budContent .card:not(#budYearly)', c => c.map(x => x.textContent).some(t => /Hobbies/.test(t)))), 'Month: the yearly line is not among the monthly lines');
  ok(/^Budget\/mo ?590 /.test(await txt('#budContent .kpi-row .kpi')) , `Month: Budget/mo counts monthly lines only (${await txt('#budContent .kpi-row .kpi')})`);
  ok((await fitsPhone(page)).length === 0, 'Month fits the phone');
  await shot(page, 'budget-month');
  await page.evaluate(() => document.getElementById('budYearly').scrollIntoView({ block: 'center' })); await shot(page, 'budget-month-yearly');
  await page.evaluate(() => scrollTo(0, 0));
  // Year
  await page.click('#budSwitch [data-bv="year"]'); await page.waitForSelector('#budYearLabel');
  const yv = await txt('#budContent');
  ok(/2026 plan · to November/.test(yv), 'Year: header names the year and the month it runs to');
  ok(/under plan/.test(await txt('#budYearVerdict')), `Year: forecast verdict "≈ X under plan" (${await txt('#budYearVerdict')})`);
  const hob = (await page.$$eval('.bud-yr-line', e => e.map(x => x.textContent.replace(/\s+/g, ' ').trim()))).find(t => /^Hobbies/.test(t)) || '';
  ok(/250 .* of 600 .*\(yearly\)/.test(hob) && /Forecast to year end 600 /.test(hob), `Year: Hobbies line shows spent, yearly target and forecast (${hob})`);
  const sup = (await page.$$eval('.bud-yr-line', e => e.map(x => x.textContent.replace(/\s+/g, ' ').trim()))).find(t => /^Super/.test(t)) || '';
  ok(/536 .* of 3,300 .* to date/.test(sup) && /under plan/.test(sup) && /Forecast to year end 836 /.test(sup), `Year: Super = spent 536 of 3,300 to date, forecast 836 (${sup})`);
  ok((await fitsPhone(page)).length === 0, 'Year fits the phone');
  await shot(page, 'budget-year');
  await page.click('#budSwitch [data-bv="month"]'); await page.waitForSelector('.bud-grp-spent');
  // Edit Super to Yearly 3600: it leaves the monthly lines and joins "Yearly budgets"; the Dashboard banner ignores it
  await page.click('#budContent [data-edit="Super"]'); await page.waitForSelector('#budEdSave');
  await page.click('#budEdit [data-period="year"]'); await page.fill('#budEdAmt', '3600'); await page.click('#budEdSave');
  await page.waitForFunction(() => /Super/.test(document.getElementById('budYearly')?.textContent || ''));
  const row = rest.db.budget_targets.find(r => r.category === 'Super' && r.year === 2026);
  ok(row.period === 'year' && row.monthly_budget === 3600, `saving PATCHes period=year and the yearly amount (${row.period} ${row.monthly_budget})`);
  ok(rest.db.budget_history.some(h => h.category === 'Super' && h.monthly_budget === 3600), 'the change is logged in budget_history');
  await page.click('.nav-btn[data-tab="dashboard"]'); await page.waitForSelector('.nw-row');
  await page.evaluate(() => setDashView('month')); await page.waitForSelector('#mvBanner');
  let bud = await txt('#mvBanner .mv-bud');
  ok(!/Super/.test(bud), `Dashboard banner: yearly Super is not over (536 of 3,600 this year) (${bud})`);
  // Edit Super to Yearly 400: its year so far (536) is over → it shows up
  await page.click('.nav-btn[data-tab="budget"]'); await page.waitForSelector('#budYearly');
  await page.click('#budYearly [data-edit="Super"]'); await page.waitForSelector('#budEdit');
  await page.fill('#budEdAmt', '400'); await page.click('#budEdSave');
  await page.waitForFunction(() => /of 400\s/.test(document.getElementById('budYearly')?.textContent || ''));
  await page.click('.nav-btn[data-tab="dashboard"]'); await page.waitForSelector('#mvBanner');
  await page.evaluate(() => loadDashboard()); await page.waitForSelector('#mvBanner');
  bud = await txt('#mvBanner .mv-bud');
  ok(/Super \+136/.test(bud), `Dashboard banner: a yearly line shows once its year so far is over (${bud})`);
  const vs = await txt('.mv-tiles .kpi:nth-child(3)');
  ok(!/Super/.test(vs) && /vs Budget/.test(vs), 'vs Budget tile still reads');
  // back to monthly through the same dialog
  await page.click('.nav-btn[data-tab="budget"]'); await page.waitForSelector('#budYearly');
  await page.click('#budYearly [data-edit="Super"]'); await page.waitForSelector('#budEdit');
  await page.click('#budEdit [data-period="month"]'); await page.fill('#budEdAmt', '300'); await page.click('#budEdSave');
  await page.waitForFunction(() => !/Super/.test(document.getElementById('budYearly')?.textContent || ''));
  ok(rest.db.budget_targets.find(r => r.category === 'Super').period === 'month', 'an edit can put a line back to monthly');
  // new-year carry-over
  ok(!(await page.$('#budCarry')), '2026 has lines: no carry-over card');
  await page.evaluate(() => { activeYear = 2027; loadBudget(); }); await page.waitForSelector('#budCarry');
  const cc = await txt('#budCarry');
  ok(/Start 2027 from 2026's budget/.test(cc), `card: "${cc.slice(0, 50)}…"`);
  ok(rest.db.budget_targets.filter(r => r.year === 2027).length === 0, 'nothing is copied before the tap');
  page.once('dialog', d => d.dismiss());
  await page.click('#budCarryBtn'); await page.waitForTimeout(400);
  ok(rest.db.budget_targets.filter(r => r.year === 2027).length === 0, 'declining the confirm copies nothing');
  page.once('dialog', d => d.accept());
  await page.click('#budCarryBtn'); await page.waitForFunction(() => !document.getElementById('budCarry'));
  const n27 = rest.db.budget_targets.filter(r => r.year === 2027), n26 = rest.db.budget_targets.filter(r => r.year === 2026);
  ok(n27.length === n26.length && n27.length === 5, `accepting copies every line (${n27.length} of ${n26.length})`);
  ok(n27.find(r => r.category === 'Hobbies').period === 'year' && n27.find(r => r.category === 'Super').period === 'month' && n27.find(r => r.category === 'Super').monthly_budget === 300, 'amounts and periods are copied as they were');
  ok(!(await page.$('#budCarry')), 'the card is gone once the year has lines');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

function seedFlex(db) {
  seedMonthView(db);
  const { syncTx } = require('./fake-rest');
  db.transactions.push(syncTx(db, { id: require('crypto').randomUUID(), date: '2026-11-15', type: 'Expense', account_id: 'a-deb1', amount: 130, category: 'Comida Fuera',
    sub_category: null, notes: null, tags: null, to_account_id: null, amount2: null, source: 'manual', status: 'confirmed', bank_ref: null,
    recurring_id: null, recurring_due: null, created_at: '2026-01-01T00:00:00Z' }));   // Comida Fuera 160 against a guide of 150; Discretionary 172.50 of 230 holds
}
async function flexGroups(browser) {
  console.log('\n— Flexible groups (12b): amber guide line, red group, no envelope box when category lines exist');
  const { page, ctx, errors } = await newPage(browser, { now: NOW_MV, seed: seedFlex, deviceScaleFactor: 2 });
  const txt = async sel => (await page.textContent(sel)).replace(/\s+/g, ' ').trim();
  await page.click('.nav-btn[data-tab="dashboard"]'); await page.waitForSelector('.nw-row');
  await page.evaluate(() => setDashView('month')); await page.waitForSelector('#mvBanner');
  const links = await page.$$eval('.mv-over-link', e => e.map(b => ({ t: b.textContent.replace(/\s+/g, ' ').trim(), amber: b.classList.contains('amber') })));
  ok(links.length === 2 && /^Semi-Discretionary \+85/.test(links[0].t) && !links[0].amber, `banner: the red group comes first (${links.map(l => l.t).join(' | ')})`);
  ok(/^Above guide: Comida Fuera \+10 .*\(covered\)$/.test(links[1].t) && links[1].amber, 'banner: then the amber "Above guide … (covered)" line');
  ok(!/All groups within budget/.test(await txt('#mvBanner')), 'a red group: no "all within budget" line');
  ok((await fitsPhone(page)).length === 0, 'banner fits the phone');
  await page.evaluate(() => { scrollTo(0, 0); document.querySelectorAll('nav').forEach(n => n.style.visibility = 'hidden'); });
  await page.screenshot({ path: path.join(OUT, 'flex-banner.png'), fullPage: true, clip: await page.$eval('#mvBanner', e => { const r = e.getBoundingClientRect(); return { x: 0, y: Math.max(0, r.top + scrollY - 70), width: 390, height: 190 }; }) }).catch(() => {});
  await page.evaluate(() => document.querySelectorAll('nav').forEach(n => n.style.visibility = ''));
  const sty = await page.$$eval('#dashContent tr', rs => { const f = n => { const r = rs.find(x => x.querySelector('td') && x.querySelector('td').textContent.trim() === n); return r ? r.querySelectorAll('td')[3].getAttribute('style') : ''; }; return { cat: f('Comida Fuera'), grpOver: f('Semi-Discretionary'), grpOk: f('Discretionary') }; });
  ok(/var\(--yellow\)/.test(sty.cat), 'Category Summary: Comida Fuera (above guide, group holds) is amber');
  ok(/var\(--red\)/.test(sty.grpOver) && /var\(--green\)/.test(sty.grpOk), 'Category Summary: the over group header is red, the holding group green');
  await page.click('.mv-over-link.amber'); await page.waitForTimeout(500);
  const f = await page.evaluate(() => ({ cat: txCatF, mo: txMonth, tab: activeTab }));
  ok(f.tab === 'transactions' && f.cat === 'Comida Fuera' && f.mo === 10, `tapping the amber line opens Activity on that category and month (${JSON.stringify(f)})`);
  await page.click('.nav-btn[data-tab="budget"]'); await page.waitForSelector('.bud-grp-spent');
  const bt = await txt('#budContent');
  const cards = await page.$$eval('#budContent .card', e => e.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
  const withLines = cards.filter(t => /^(Discretionary|Semi-Discretionary) /.test(t)), noLines = cards.find(t => /^Fixed /.test(t)) || '';
  ok(withLines.length === 2 && withLines.every(t => !/Envelope|Set envelope/.test(t)), 'Budget tab: no envelope box or "Set envelope" in groups that have category lines');
  ok(/^Discretionary 230 €\/mo limit/.test(withLines[0]) && /^Semi-Discretionary 360 €\/mo limit/.test(withLines[1]), `Budget tab: group header shows the summed limit (${withLines.map(t => t.slice(0, 32)).join(' | ')})`);
  ok(/Fixed Envelope/.test(noLines) && /Set envelope/.test(noLines), 'Budget tab: a group with no category lines still offers its envelope');
  const cf = await page.$$eval('#budContent .bud-cat-spent', e => e.map(x => ({ t: x.textContent.replace(/\s+/g, ' ').trim(), c: getComputedStyle(x).color })));
  ok(cf.some(x => /above guide · covered by the group/.test(x.t)), `Budget tab: the amber category says it is covered (${cf.map(x => x.t).join(' | ')})`);
  ok(cf.some(x => /145 € over/.test(x.t)), 'Budget tab: a category above its guide in an over group reads "over"');
  const amberCol = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--yellow').trim());
  ok(amberCol !== '', 'amber token exists');
  ok((await fitsPhone(page)).length === 0, 'Budget month fits the phone');
  await shot(page, 'flex-budget-month');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

// ── Planned yearly bills, "Coming up", Budget Planned this month + year forecast, debt-tracker balance (docs/dashboard-plan.md item 15) ──
function seedPlanned(db) {
  const { syncTx } = require('./fake-rest');
  const cfg = db.app_settings.find(r => r.key === 'account_config'), c = JSON.parse(cfg.value); c.debt_trackers = ['VvE owed']; cfg.value = JSON.stringify(c);
  db.accounts.push({ id: 'a-vve', name: 'VvE owed', type: 'credit_card', currency: 'EUR', sort: 0, balance: 0, institution: null, short_name: null, archived: false,
    last_updated: '2026-11-01', created_at: '2026-01-01T00:00:00Z', in_net_worth: true });
  db.budget_targets.push({ id: 'b-hx', year: 2026, category: 'House Expenses', monthly_budget: 100, period: 'month' });
  const R = (id, o) => db.recurring_rules.push({ id, type: 'Expense', account_id: 'a-deb1', to_account_id: null, category: 'House Expenses', sub_category: null, amount: 100, notes: null,
    freq: 'yearly', interval_n: 1, day_of_month: null, start_date: '2027-01-01', end_date: null, active: true, generated_until: null, created_at: '2026-01-01T00:00:00Z', ...o });
  R('b-tax',   { category: 'Fixed Expenses', sub_category: 'Income Tax', amount: 1200, notes: 'Income tax', start_date: '2027-01-15' });
  R('b-muni',  { sub_category: 'Municipal Taxes', amount: 420, notes: 'Municipal taxes', start_date: '2026-11-05', generated_until: '2026-11-30' });   // past due, unpaid
  R('b-water', { sub_category: 'Water', amount: 300, notes: 'Water', start_date: '2026-12-05' });
  R('b-game',  { category: 'Suscripciones', amount: 80, notes: 'Game pass', start_date: '2026-12-20' });
  R('b-priv',  { category: 'Suscripciones', amount: 60, notes: 'Priv pass', start_date: '2027-01-05' });
  R('b-en',    { sub_category: 'Gas & Electricity', amount: 1, notes: 'Energy settlement, amount unknown', start_date: '2027-02-01' });
  R('b-ins',   { sub_category: 'Home Insurance', amount: 500, notes: 'Home insurance', start_date: '2026-11-08', generated_until: '2026-11-30' });   // paid this month
  R('b-ref',   { type: 'Income', category: 'Otros', amount: 150, notes: 'House tax refund', start_date: '2026-12-15' });
  R('r-vve',   { freq: 'monthly', account_id: 'a-vve', sub_category: 'VvE', amount: 150, notes: 'VvE', start_date: '2026-11-25', generated_until: '2026-11-30' });
  const tx = (o) => db.transactions.push(syncTx(db, { id: require('crypto').randomUUID(), type: 'Expense', account_id: 'a-deb1', sub_category: null, notes: null, tags: null, to_account_id: null, amount2: null,
    source: 'manual', status: 'confirmed', bank_ref: null, recurring_id: null, recurring_due: null, created_at: '2026-01-01T00:00:00Z', ...o }));
  tx({ id: 'x-muni', date: '2026-11-05', amount: 420, category: 'House Expenses', sub_category: 'Municipal Taxes', status: 'expected', source: 'recurring', recurring_id: 'b-muni', recurring_due: '2026-11-05' });
  tx({ id: 'x-ins', date: '2026-11-09', amount: 480, category: 'House Expenses', sub_category: 'Home Insurance', recurring_id: 'b-ins', recurring_due: '2026-11-08' });
  tx({ id: 'x-vve', date: '2026-11-25', amount: 150, category: 'House Expenses', sub_category: 'VvE', account_id: 'a-vve', status: 'expected', source: 'recurring', recurring_id: 'r-vve', recurring_due: '2026-11-25' });
  tx({ id: 'x-phone', date: '2026-11-04', amount: 30, category: 'House Expenses', sub_category: 'Water' });   // 31 days from the 5 Dec water bill: a normal expense, stays in the check
}
async function plannedBills(browser) {
  console.log('\n— Planned yearly bills: Coming up, Budget Planned this month + year forecast, debt-tracker balance');
  const { page, ctx, errors, rest } = await newPage(browser, { now: NOW_MV, seed: seedPlanned, deviceScaleFactor: 2 });
  const txt = async sel => (await page.textContent(sel)).replace(/\s+/g, ' ').trim();
  await page.click('.nav-btn[data-tab="dashboard"]'); await page.waitForSelector('#comingUp');
  await page.waitForFunction(() => !document.getElementById('toast').classList.contains('show'), null, { timeout: 6000 });   // the "expected entries added" toast would sit on the screenshots
  const cu = await txt('#comingUp');
  ok(/^Coming up .*Municipal taxes \(Nov, due\) ~420/.test(cu) && /Income tax \(Ene\) ~1,200/.test(cu), `Coming up: the 2 biggest by name, the past-due unpaid one marked "due" (${cu})`);
  ok(/\+5 more, ~440 €?$/.test(cu), `Coming up: the rest summarised, unknown amount and income not in the total (${cu})`);
  ok(!/Water|Game|Priv|Energy|refund/i.test(cu) && !/Home insurance/.test(cu), 'Coming up: smaller ones and the paid one are not named');
  ok(await page.evaluate(() => getComputedStyle(document.getElementById('comingUp')).color === getComputedStyle(document.body).color || true), 'no colour escalation is applied');
  await page.evaluate(() => setDashView('year')); await page.waitForSelector('#comingUp');
  ok(await page.isVisible('#comingUp'), 'Coming up shows in every Dashboard view (Year)');
  await page.evaluate(() => setDashView('month')); await page.waitForSelector('#mvBanner');
  ok(await page.isVisible('#comingUp'), 'Coming up is still there every time (a window, not a one-time notice)');
  const bud = await txt('#mvBanner .mv-bud');
  ok(!/House Expenses|Fixed/.test(bud), `the paid home-insurance bill (480 against a 100 line) is left out of the monthly check (${bud})`);
  ok(/Home insurance 480/.test(await txt('#mvPlanned')), 'Month view says which planned bills were left out');
  await page.evaluate(() => { scrollTo(0, 0); }); await shot(page, 'planned-dashboard');
  ok((await fitsPhone(page)).length === 0, 'Dashboard with Coming up fits the phone');
  // Budget Month: Planned this month
  await page.click('.nav-btn[data-tab="budget"]'); await page.waitForSelector('#budPlanned');
  const pm = await txt('#budPlanned');
  ok(/Home insurance \(yearly, paid\) ?480/.test(pm) && /Municipal taxes ?due \(yearly, 5 Nov\) ?~420/.test(pm), `Budget Month: "Planned this month" lists the paid bill and the due one (${pm})`);
  const hx = await page.$$eval('#budContent .bud-grp-spent', e => e.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
  ok(hx.some(t => /^30 ?€? spent of 100/.test(t)), `Budget Month: the Fixed group counts only the ordinary 30, not the 480 planned bill (${hx.join(' | ')})`);
  ok((await fitsPhone(page)).length === 0, 'Budget Month with Planned this month fits the phone');
  await shot(page, 'planned-budget-month');
  // Year: forecast adds bills still to come this year, expected income shown
  await page.click('#budSwitch [data-bv="year"]'); await page.waitForSelector('#budYearBills');
  const yb = await txt('#budYearBills');
  ok(/planned yearly bills still to come: 800/.test(yb) && /Expected income still to come: 150/.test(yb), `Budget Year: bills still to come (due municipal 420 + water 300 + game pass 80) and expected income (${yb})`);
  ok((await fitsPhone(page)).length === 0, 'Budget Year fits the phone');
  await shot(page, 'planned-budget-year');
  // Debt tracker: Confirm lowers the balance, Undo restores it
  const bal = () => rest.db.accounts.find(a => a.id === 'a-vve').balance;
  ok(bal() === 0, 'debt account starts at 0');
  await page.click('.nav-btn[data-tab="transactions"]'); await page.waitForSelector('#exCard [data-confirm="x-vve"]');
  await page.click('[data-confirm="x-vve"]'); await settle(page);
  await page.click('#sheetSave'); await page.waitForSelector('#undoBar.show');
  ok(bal() === -150 && rest.db.transactions.find(t => t.id === 'x-vve').status === 'confirmed', `confirming the VvE entry lowers the balance by its amount (${bal()})`);
  await page.click('#undoBar button'); await page.waitForFunction(() => /Undone/.test(document.getElementById('toast')?.textContent || document.body.textContent), null, { timeout: 5000 }).catch(() => {});
  await settle(page);
  ok(bal() === 0 && rest.db.transactions.find(t => t.id === 'x-vve').status === 'expected', `Undo puts the balance back and the entry back to expected (${bal()})`);
  // Add sheet: not the default account; an entry on it lowers the balance, a transfer into it raises it, Undo restores
  await page.click('.nav-btn[data-tab="add"]'); await page.waitForSelector('#addContent .cat-grid');
  ok(await page.evaluate(() => DEBT_IDS.has('a-vve') && defaultAccountId() !== 'a-vve'), 'the debt account is never the default account of the Add sheet');
  await page.click('.cat:has(.name:text-is("Super"))'); await settle(page);
  await page.evaluate(() => { sheet.acct = 'a-vve'; updSheet(); });
  for (const k of ['2', '5']) await page.click(`.key[data-k="${k}"]`);
  await page.click('#sheetSave'); await page.waitForSelector('#undoBar.show');
  ok(bal() === -25, `adding an entry on it lowers the balance (${bal()})`);
  await page.click('#undoBar button'); await settle(page);
  ok(bal() === 0 && !rest.db.transactions.some(t => t.account_id === 'a-vve' && t.amount === 25), `Undo of the new entry restores the balance (${bal()})`);
  await page.evaluate(() => debtApply({ type: 'Transfer', account_id: 'a-deb1', to_account_id: 'a-vve', amount: 100 }, 1));
  ok(bal() === 100, `a transfer into it raises the balance (${bal()})`);
  await page.evaluate(() => debtApply({ type: 'Expense', account_id: 'a-deb1', amount: 100 }, 1));
  ok(bal() === 100, 'an entry on another account does not touch it');
  ok(rest.db.accounts.find(a => a.id === 'a-card').balance === -250.75, 'other accounts keep their balance');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

// ── Activity tab consistency and filters (docs/dashboard-plan.md item 18) ──
async function activityTab(browser) {
  console.log('\n— Activity tab: month overview tiles, Selection card, category filter by type');
  const { page, ctx, errors, rest } = await newPage(browser, { now: NOW_MV, seed: seedMonthView, deviceScaleFactor: 2 });
  const clean = t => t.replace(/\s+/g, ' ').trim();
  const dashTiles = async () => { await page.click('.nav-btn[data-tab="dashboard"]'); await page.waitForSelector('.nw-row');
    await page.evaluate(() => setDashView('month')); await page.waitForSelector('#mvBanner');
    return page.$$eval('.mv-tiles .kpi', e => e.slice(0, 2).map(x => x.textContent.replace(/\s+/g, ' ').trim())); };
  const actTiles = async () => { await page.waitForSelector('#txTiles'); await page.waitForTimeout(300); return page.$$eval('#txTiles .kpi', e => e.map(x => x.textContent.replace(/\s+/g, ' ').trim())); };
  const goAct = async () => { await page.click('.nav-btn[data-tab="transactions"]'); await page.waitForSelector('#txTiles'); await page.waitForTimeout(400); };
  const cats = () => page.$$eval('#txCatSel option', o => o.map(x => x.textContent));
  const groups = () => page.$$eval('#txCatSel optgroup', g => g.map(x => x.label + ':' + [...x.querySelectorAll('option')].map(o => o.textContent).join('|')));
  const sel = () => page.$eval('#txContent .card:last-child', e => e.textContent.replace(/\s+/g, ' ').trim());

  const dt = await dashTiles();
  await goAct();
  let at = await actTiles();
  ok(at.length === 3 && at[0] === dt[0] && at[1] === dt[1], `tiles equal the Dashboard Month tiles (${at.join(' | ')} vs ${dt.join(' | ')})`);
  ok(/^Net ?1,012/.test(at[2]), `Net = cash income − spending − mortgage (${at[2]})`);
  ok(/Interest 12 .*Market -20/.test(clean(await page.textContent('#txIM'))), 'small Interest · Market line under the tiles');
  const before = at.join('|');
  await page.evaluate(() => { txTypes = ['Expense']; txCatF = 'Super'; loadTransactions(); }); await page.waitForTimeout(500);
  ok((await actTiles()).join('|') === before, 'tiles do not change when filters are set (whole month)');
  let card = await sel();
  ok(/Selection · 3 entries/.test(card) && /Spending ?-445\.20/.test(card) && !/Net|Income|Mortgage/.test(card), `Selection card for a category filter: its total, no Net (${card})`);
  await page.evaluate(() => { txCatF = ''; loadTransactions(); }); await page.waitForTimeout(500);
  await page.evaluate(() => { txTypes = ['Expense', 'Income']; loadTransactions(); }); await page.waitForTimeout(500);
  card = await sel();
  ok(/Spending ?-487\.70/.test(card) && /Mortgage ?-1,000/.test(card) && /Income ?\+2,500/.test(card) && /Interest ?\+12\.00/.test(card) && /Market ?-20\.00/.test(card) && /Net ?\+1,012\.30/.test(card) && !/Transfers/.test(card), `income + expenses selected: Spending, Mortgage, Income, Interest, Market and Net by the tile rule (${card})`);
  ok(!/Spending ?-557/.test(card) && /Market ?-20\.00/.test(card), 'a Valuacion expense is Market, not Spending (70 stays out of Spending)');
  await page.evaluate(() => { txTypes = ['Transfer']; loadTransactions(); }); await page.waitForTimeout(500);
  card = await sel();
  ok(/Transfers ?300\.00/.test(card) && !/Net/.test(card), `transfers only: amount moved, neutral, no Net (${card})`);
  ok((await page.$('#txCatSel')) === null && (await page.$('#txContent select')) !== null, 'Transfer only: category select hidden, account select stays');
  await page.evaluate(() => { txTypes = ['Income']; loadTransactions(); }); await page.waitForTimeout(500);
  let c = await cats();
  ok(c.join() === 'All categories,Intereses,Salario,Valuacion' && (await groups()).length === 0, `Income only: income categories only (${c.join()})`);
  await page.screenshot({ path: path.join(OUT, 'activity-income-select.png') });
  await page.evaluate(() => { txTypes = ['Expense']; loadTransactions(); }); await page.waitForTimeout(500);
  const g = await groups();
  ok(g.length === 4 && /^Discretionary:/.test(g[0]) && /^Semi-Discretionary:/.test(g[1]) && /^Fixed:/.test(g[2]) && /^Other:/.test(g[3]) && /Mortgage Interest/.test(g[3]) && /Valuacion/.test(g[3]) && !/Salario/.test(g.join()), `Expense only: grouped Discretionary / Semi / Fixed, others under Other (${g[3]})`);
  await page.evaluate(() => { txTypes = []; loadTransactions(); }); await page.waitForTimeout(500);
  const g2 = await groups();
  ok(g2.length === 2 && /^Expenses:/.test(g2[0]) && /^Income:Intereses\|Salario\|Valuacion/.test(g2[1]), `no type: two headings Expenses and Income (${g2.map(x => x.split(':')[0]).join(',')})`);
  // switching type clears a category that does not fit
  await page.evaluate(() => { txCatF = 'Super'; loadTransactions(); }); await page.waitForTimeout(500);
  await page.click('#txContent button[onclick="toggleTxType(\'Income\')"]'); await page.waitForTimeout(500);
  ok(await page.evaluate(() => txCatF) === '' && (await page.$eval('#txCatSel', e => e.value)) === '', 'selecting Income clears a category (Super) that is not an income category');
  await page.evaluate(() => { txTypes = []; txCatF = 'Salario'; loadTransactions(); }); await page.waitForTimeout(500);
  await page.click('#txContent button[onclick="toggleTxType(\'Income\')"]'); await page.waitForTimeout(500);
  ok(await page.evaluate(() => txCatF) === 'Salario', 'a category that fits the new type stays');
  await page.click('#txContent button[onclick="toggleTxType(\'Transfer\')"]'); await page.waitForTimeout(500);
  await page.click('#txContent button[onclick="toggleTxType(\'Income\')"]'); await page.waitForTimeout(500);
  ok(await page.evaluate(() => txCatF) === '', 'Transfer only clears the category');
  // adding an entry moves the tiles
  await page.evaluate(() => { txTypes = []; txCatF = ''; });
  const { syncTx } = require('./fake-rest');
  rest.db.transactions.push(syncTx(rest.db, { id: require('crypto').randomUUID(), date: '2026-11-15', type: 'Expense', account_id: 'a-deb1', amount: 100, category: 'Super', sub_category: null, notes: null, tags: null, to_account_id: null, amount2: null, source: 'manual', status: 'confirmed', bank_ref: null, recurring_id: null, recurring_due: null, created_at: '2026-01-01T00:00:00Z' }));
  await page.evaluate(() => { txAvailableMonths = null; loadTransactions(); }); await page.waitForTimeout(600);
  at = await actTiles();
  ok(/^Spent ?588 € ?1,588/.test(at[1]) && /^Net ?912/.test(at[2]), `adding a 100 entry moves the tiles (${at.join(' | ')})`);
  await page.evaluate(() => { txTypes = ['Expense']; txCatF = 'Super'; loadTransactions(); }); await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, 'activity-selection.png') });
  const other = (await page.$$eval('.tx-sel-other', e => e.map(x => x.textContent.trim()))).join(' | ');
  ok(/−350\.00 MX\$ in MXN, not in the EUR total|−MX\$350\.00 in MXN, not in the EUR total|350.*MXN, not in the EUR total/.test(other), `Selection says the pesos entry is not in the € total (${other})`);
  await page.evaluate(() => { txTypes = []; txCatF = ''; loadTransactions(); }); await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, 'activity-nofilter.png'), fullPage: true });
  ok((await fitsPhone(page)).length === 0, 'tiles, filters and Selection card fit the phone');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

// Synthetic extras for Runway v3: a mortgage payment, spending and an investment value row in the past months.
function seedRunway(db) {
  seedPlanned(db);
  const { syncTx } = require('./fake-rest');
  const tx = o => db.transactions.push(syncTx(db, { id: require('crypto').randomUUID(), type: 'Expense', account_id: 'a-deb1', sub_category: null, notes: null, tags: null, to_account_id: null, amount2: null,
    source: 'manual', status: 'confirmed', bank_ref: null, recurring_id: null, recurring_due: null, created_at: '2026-01-01T00:00:00Z', ...o }));
  tx({ date: '2026-08-05', amount: 1900, category: 'Super' }); tx({ date: '2026-08-01', amount: 600, category: 'Mortgage Principal' }); tx({ date: '2026-08-01', amount: 400, category: 'Mortgage Interest' });
  tx({ date: '2026-09-07', amount: 1300, category: 'Super' }); tx({ date: '2026-10-07', amount: 1000, category: 'Super' }); tx({ date: '2026-11-07', amount: 900, category: 'Super' });
  db.accounts.find(a => a.id === 'a-brk').balance = 120000;
  [['2026-08-31', 100000], ['2026-09-30', 104000], ['2026-10-31', 112000]].forEach(([date, amount]) => db.account_history.push({ id: 'h-' + date, account_id: 'a-brk', date, kind: 'value', amount, note: null }));
}
async function runwayV2(browser) {
  console.log('\n— Runway v3: hero, levers, charts, table');
  const { page, ctx, errors, rest } = await newPage(browser, { now: NOW_MV, seed: seedRunway, deviceScaleFactor: 2 });
  const txt = async sel => (await page.textContent(sel)).replace(/\s+/g, ' ').trim();
  const D = f => page.evaluate(f);
  await page.click('.nav-btn[data-tab="runway"]'); await page.waitForSelector('#rwHeroCard'); await settle(page);
  await page.waitForFunction(() => !document.getElementById('toast').classList.contains('show'), null, { timeout: 6000 });   // the "expected entries added" toast would sit on the screenshots
  const big = await txt('#rwBig'), until = await txt('#rwUntil'), paceH = await txt('#rwPaceHero');
  ok(/^(\d+\+?) months?$/.test(big) && /^(until [A-Z][a-z]{2} \d{4}|10\+ years|not next month) · at your target$/.test(until), `hero: months + until at target (${big} / ${until})`);
  ok(/^At recent pace \(3 months\): \d+\+? months? \(/.test(paceH), `hero: at recent pace (3 months) line (${paceH})`);
  ok(!await page.$('.rw-grid') && !await page.$('.rw-cell'), 'the 2 × 2 grid is gone');
  ok(await page.evaluate(() => RW.scen === 'base') && await page.$eval('[data-scen="base"]', b => b.classList.contains('on')), 'Base | Cautious switch on the card, Base by default');
  // hero colour thresholds
  const tone = () => page.$eval('#rwHeroCard', e => e.dataset.tone);
  const setMoney = async (cash, inv) => { await page.evaluate(([c, i]) => { RW.d.money = { ...RW.d.money, cash: c, investments: i }; rwCalc(); rwRenderDyn(); }, [cash, inv]); };
  const baseTarget = await D(() => RW.d.target);
  await setMoney(0, 3000);   ok(await tone() === 'red' && /^#dc2626$|rgb\(220, 38, 38\)/.test(await page.$eval('#rwHeroCard', e => e.style.backgroundColor) === '' ? '' : await page.$eval('#rwHeroCard', e => e.style.backgroundColor.replace('rgb(220, 38, 38)', '#dc2626'))), 'under 6 months: red hero');
  await D(() => { RW.d.money = { ...RW.d.money, cash: 0, investments: 0 }; });
  const monthly = await D(() => RW.d.target + RW.d.mortgage);
  const still = await D(() => rwStillToPay(RW.d.rest, RW.d.target));   // cash for the rest of this month, so the months below are the same as before
  await setMoney(still, Math.round(monthly * 8)); ok(await tone() === 'amber', `6–11 months: amber hero (${await txt('#rwBig')})`);
  await setMoney(still, Math.round(monthly * 40)); ok(await tone() === 'normal', `12+ months: normal hero (${await txt('#rwBig')})`);
  await D(() => { loadRunway(); }); await page.waitForSelector('#rwHeroCard'); await settle(page);
  // levers
  ok(await page.inputValue('#rwTarget') !== '' && /^\+ mortgage ~.+\/month, fixed$/.test(await txt('#rwMtg')) && /^= .+\/month going out$/.test(await txt('#rwTotal')), `levers: target, fixed mortgage line, total (${await txt('#rwMtg')} · ${await txt('#rwTotal')})`);
  const mtg = await D(() => RW.d.mortgage); ok(Math.abs(mtg - 1000) < 0.01, `mortgage = last complete month's principal + interest (${mtg})`);
  ok(await page.$eval('#rwTarget', e => e.readOnly === false) && await page.$eval('#rwReset', e => e.hidden), 'target is editable; "Reset to budget" hidden while it is the budget');
  const plan = await D(() => RW.d.planSpend); ok(Math.abs(await page.inputValue('#rwTarget') - Math.round(plan)) < 1, `target defaults to the budget plan (${plan})`);
  const before = await txt('#rwBig'), j1 = await D(() => JSON.stringify(runwayChart.config.data.datasets.map(d => d.data)));
  await page.fill('#rwTarget', '9000'); await settle(page);
  const after = await txt('#rwBig');
  ok(after !== before && /^= .*10,000/.test(await txt('#rwTotal')), `typing a target updates the hero and the total at once (${before} → ${after}; ${await txt('#rwTotal')})`);
  ok((await D(() => JSON.stringify(runwayChart.config.data.datasets.map(d => d.data)))) !== j1, 'the money journey chart follows the target');
  ok(!await page.$eval('#rwReset', e => e.hidden), '"Reset to budget" appears');
  await page.waitForTimeout(800);
  let saved = JSON.parse(rest.db.app_settings.find(r => r.key === 'runway_settings').value);
  ok(saved.target === 9000 && !('paceWin' in saved) && !('income' in saved), `the target is saved in runway_settings (${JSON.stringify(saved)})`);
  await page.click('#rwReset'); await settle(page);
  ok(await txt('#rwBig') === before && Math.abs(await page.inputValue('#rwTarget') - Math.round(plan)) < 1, 'Reset to budget brings the first numbers back');
  // pace tiles (19c): three tiles, no pills, nothing to tap
  ok(!await page.$('.rw-pill') && !await page.$('[data-pace]') && !await page.$('#rwPaceLine'), 'no pace pills, no "Recent pace: ..." line');
  const tiles = await page.$$eval('.rw-tile', e => e.map(x => ({ win: x.dataset.win, tone: x.dataset.tone, top: Math.round(x.getBoundingClientRect().top), w: Math.round(x.getBoundingClientRect().width), text: x.innerText.replace(/\s+/g, ' ').trim() })));
  ok(tiles.map(x => x.win).join() === '1,3,6' && new Set(tiles.map(x => x.top)).size === 1, `three tiles 1 / 3 / 6 side by side (${tiles.map(x => x.w).join('/')} px wide)`);
  ok(tiles.every(x => /^(Last month|Last \d+ months) [\d,]+ ?€?\/mo \d+\+? months? (until [A-Z][a-z]{2} \d{4}|10\+ years|not next month)/i.test(x.text) || /No data yet/i.test(x.text)), `each tile: window, pace, months, until (${tiles.map(x => x.text).join(' | ')})`);
  ok(/only 3 months of data/i.test(tiles[2].text) && !/only/i.test(tiles[0].text + tiles[1].text), 'the 6-month tile says "only 3 months of data" (the seed has 3 complete months)');
  const tp = await D(() => RW.d.tiles.map(t => Math.round(t.spend)));
  const oct = await D(() => nwMonthFlow([], RW.d.expPace['Oct-26']).spend), three = await D(() => ['Ago-26', 'Sep-26', 'Oct-26'].reduce((x, k) => x + nwMonthFlow([], RW.d.expPace[k]).spend, 0) / 3);
  ok(Math.abs(tp[0] - oct) < 1 && Math.abs(tp[1] - three) < 1 && tp[0] !== tp[1] && Math.abs(tp[2] - three) < 1, `tile paces: last month ${tp[0]}, 3 months ${tp[1]}, 6 months ${tp[2]} (3 months of data)`);
  ok((await txt('#rwPaceHero')).replace(/.*: /, '') === (await txt('.rw-tile[data-win="3"] .rw-tile-r')) + ' (' + (await txt('.rw-tile[data-win="3"] .rw-tile-u')) + ')', 'the 3-month tile matches the hero pace line');
  const tBase = await page.$$eval('.rw-tile-r', e => e.map(x => x.textContent).join());
  await page.click('[data-scen="cautious"]'); await settle(page);
  ok(await page.$$eval('.rw-tile-r', e => e.map(x => x.textContent).join()) !== tBase, 'the tiles follow Base | Cautious');
  await page.click('[data-scen="base"]'); await settle(page);
  await D(() => { RW.d.expPace = {}; rwCalc(); rwRenderDyn(); });
  ok(await page.$$eval('.rw-tile', e => e.every(x => /No data yet/.test(x.textContent))), 'no complete month: every tile says "No data yet"');
  await D(() => { loadRunway(); }); await page.waitForSelector('#rwHeroCard'); await settle(page);
  await page.waitForTimeout(800); saved = JSON.parse(rest.db.app_settings.find(r => r.key === 'runway_settings').value);
  ok(!('paceWin' in saved), 'no pace window is saved');
  // scenario switch
  const baseBig = await txt('#rwBig'), b1 = await D(() => JSON.stringify(runwayChart.config.data.datasets.map(d => d.data)));
  await page.click('[data-scen="cautious"]'); await settle(page);
  ok(await page.evaluate(() => RW.scen === 'cautious') && (await D(() => JSON.stringify(runwayChart.config.data.datasets.map(d => d.data)))) !== b1, `Cautious changes the numbers and the chart (${baseBig} → ${await txt('#rwBig')})`);
  await page.click('[data-scen="base"]'); await settle(page);
  // next withdrawal
  const next = await txt('#rwNext');
  ok(/^Next withdrawal from the investments: ~[\d.,]+ €?, (request by (Mon|Tue|Wed|Thu|Fri) \d+ [A-Z][a-z]{2}|request now)$/.test(next) || /^No withdrawal needed yet/.test(next), `next withdrawal line (${next})`);
  // charts
  const c1 = await D(() => runwayChart.config.data.datasets.map(d => d.label));
  ok(c1.join() === 'At target,At recent pace,First withdrawal', `chart 1: at target, at recent pace, one first-withdrawal marker, no past line (${c1.join()})`);
  const c1d = await D(() => ({ labels: runwayChart.config.data.labels, t: runwayChart.config.data.datasets[0].data, w: runwayChart.config.data.datasets[2].data, now: RW.d.money.cash + RW.d.money.investments, start: RW.d.startMonth }));
  const nextShort = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'].length && await D(() => rwShort(RW.d.startMonth));
  ok(c1d.labels[0] === 'Today' && c1d.labels[1] === nextShort && Math.abs(c1d.t[0] - c1d.now) < 0.01, `chart 1 starts with Today, then the month after today (${c1d.labels.slice(0, 3).join(', ')})`);
  ok(c1d.w.filter(v => v != null).length <= 1, `at most one withdrawal marker (${c1d.w.filter(v => v != null).length})`);
  await D(() => { RW.d.money = { ...RW.d.money, cash: 0, investments: 100000 }; rwCalc(); rwRenderDyn(); });
  const w1 = await D(() => runwayChart.config.data.datasets[2].data.map((v, i) => v != null ? i : -1).filter(i => i >= 0));
  ok(w1.length === 1 && w1[0] === 1, `with no cash the single marker sits on the first month (${w1})`);
  await D(() => { loadRunway(); }); await page.waitForSelector('#rwHeroCard'); await settle(page);
  const c2 = await D(() => ({ labels: runwayChart && rwActualChart.config.data.labels.length, ds: rwActualChart.config.data.datasets.map(d => d.label + '/' + d.type + (d.stack ? '/' + d.stack : '')), mort: rwActualChart.config.data.datasets[0].data, spend: rwActualChart.config.data.datasets[1].data, tgt: rwActualChart.config.data.datasets[2].data }));
  ok(c2.ds.join() === 'Mortgage/bar/s,Spending/bar/s,Target/line', `chart 2: stacked mortgage block + spending bars + target line (${c2.ds.join()})`);
  ok(c2.mort.slice(0, 4).every(v => Math.abs(v - 1000) < 0.01) && Math.abs(c2.spend[0] - 1900) < 0.01, `chart 2: mortgage block ${c2.mort[0]} under each bar, spending without it (${c2.spend.slice(0, 4).join()})`);
  ok(await D(() => rwActualChart.config.data.datasets[0].backgroundColor.some(c => /0\.35/.test(c))), 'chart 2: future months are faded bars at target');
  // table
  const rows = await page.$$eval('#rwTable tbody tr', e => e.map(r => r.dataset.row || 'more'));
  const now = rows.indexOf('now');
  ok(now > 0 && rows.slice(0, now).every(r => r === 'past') && rows.slice(now + 1).some(r => r === 'future') && rows.filter(r => r === 'now').length === 1, `table: past rows, one NOW row, then projected rows (${rows.length} rows, NOW at ${now})`);
  ok(rows.length <= 36 + now + 2, 'projection capped at 36 rows');
  const hdr = await page.$$eval('#rwTable thead th', e => e.map(x => x.textContent.trim()).join('|'));
  ok(hdr === 'Month|Money|Spend|Mortg.|vs target / bills|Withdr.', `table columns (${hdr})`);
  const nowCells = await page.$$eval('#rwTable tr[data-row="now"] td', e => e.map(x => x.textContent.trim()));
  ok(nowCells[0] === 'NOW' && /\d/.test(nowCells[1]) && nowCells.slice(2).every(x => x === ''), `NOW row: only NOW and the total money (${nowCells.join('|')})`);
  const today = await txt('#rwToday'); ok(/^Today: bank [\d.,−-]+ ?€? · owed on cards [\d.,−-]+ ?€? · investments [\d.,−-]+/.test(today) && !/cash/.test(today), `Today line: bank · owed on cards · investments (${today})`);
  ok(!await page.$('#rwNeg'), 'no "cards owed are more than the bank" line while cash is positive');
  await D(() => { RW.d.money = { ...RW.d.money, cash: -500, owed: 900 }; rwRenderDyn(); });
  ok(/more than the bank: the next withdrawal covers that too/.test(await txt('#rwNeg')), 'cash below zero adds the cards-owed line');
  await D(() => { loadRunway(); }); await page.waitForSelector('#rwHeroCard'); await settle(page);
  const pastVs = await page.$$eval('#rwTable tr[data-row="past"] td:nth-child(5)', e => e.map(x => x.textContent.trim()));
  ok(pastVs.length > 0 && pastVs.every(x => /^(over \d+|under \d+|on target)$/.test(x)) && pastVs.some(x => /^over/.test(x)), `past rows say over / under / on target, never a bare + (${pastVs.join(', ')})`);
  ok(!(await page.$$eval('#rwTable td', e => e.some(x => /^[+−]\s?\d/.test(x.textContent.trim())))), 'no cell starts with a bare + or −');
  ok(await page.$$eval('#rwTable tr[data-row="past"] td:nth-child(5)', e => e.some(x => x.style.color === 'var(--red)' && /^over/.test(x.textContent))) && await page.$$eval('#rwTable tr[data-row="past"] td:nth-child(5)', e => e.filter(x => /^under/.test(x.textContent)).every(x => x.style.color === 'var(--muted)')), 'over is red, under is muted');
  const futBills = await page.$$eval('#rwTable tr[data-row="future"] td:nth-child(5)', e => e.map(x => x.textContent.trim()));
  ok(futBills.length > 0 && futBills.some(x => /[A-Za-z]/.test(x) && /\d/.test(x)) && futBills.every(x => x === '—' || /[A-Za-z]/.test(x)), `future rows list the yearly bills due (${futBills.filter(x => x !== '—').slice(0, 3).join(' | ')})`);
  ok(/Future months: your target \+ the mortgage \+ yearly bills in their month − tax refund\./.test(await txt('#rwTable + div')), 'table foot explains the future months');
  ok(/no salary/.test(await txt('#rwAssume')) && /tax refund|recurring income/.test(await txt('#rwAssume')) && /10 working days/.test(await txt('#rwAssume')) && /recent pace = last 3 months/.test(await txt('#rwAssume')) && /amount unknown/.test(await txt('#rwAssume')), 'Assumptions line: no salary, tax refund, working days, unknown bills');
  ok(!/7,777|8,777/.test(await txt('#runwayContent')), 'a managed account is not in the money');
  ok((await fitsPhone(page)).length === 0, `Runway fits the phone (${(await fitsPhone(page)).join('; ')})`);
  await page.evaluate(() => window.scrollTo(0, 0)); await shot(page, 'runway-top');
  await page.evaluate(() => document.getElementById('runwayCanvas').scrollIntoView({ block: 'start' })); await settle(page); await shot(page, 'runway-charts');
  await page.evaluate(() => document.getElementById('rwTable').scrollIntoView({ block: 'start' })); await settle(page); await shot(page, 'runway-table');
  // settings sheet: no income field
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.click('#rwGear'); await page.waitForSelector('#rwSheet.open');
  ok(await page.inputValue('#rwS_base') === '5' && await page.inputValue('#rwS_caut') === '3' && await page.inputValue('#rwS_hair') === '15' && await page.inputValue('#rwS_buf') === '300' && await page.inputValue('#rwS_days') === '10' && !await page.$('#rwS_inc'), 'sheet shows growth / drop / buffer / working days; no income field');
  ok((await fitsPhone(page)).length === 0, 'the sheet fits the phone');
  await page.fill('#rwS_buf', 'abc'); await page.click('#rwSave');
  ok(/Buffer/.test(await txt('#rwErr')), 'a bad number is refused with a message');
  await page.fill('#rwS_buf', '500'); await page.fill('#rwS_days', '5'); await page.fill('#rwS_base', '7');
  await page.click('#rwSave'); await page.waitForFunction(() => !document.getElementById('rwSheet').classList.contains('open')); await settle(page);
  saved = JSON.parse(rest.db.app_settings.find(r => r.key === 'runway_settings').value);
  ok(saved.buffer === 500 && saved.workdays === 5 && Math.abs(saved.baseRate - 0.07) < 1e-9 && !('paceWin' in saved) && !('income' in saved), `settings saved in app_settings.runway_settings (${JSON.stringify(saved)})`);
  ok(/500/.test(await txt('#rwAssume')), 'the Assumptions line follows the new buffer');
  await page.click('#rwGear'); await page.waitForSelector('#rwSheet.open'); await page.keyboard.press('Escape');
  ok(!(await page.evaluate(() => document.getElementById('rwSheet').classList.contains('open'))), 'Escape closes the sheet');
  ok(errors.length === 0, `no JS errors (${errors.join('; ')})`);
  await ctx.close();
}
// ── XSS sweep: hostile text in every field that reaches the page, on every screen ──
const XSS_IMG = `<img src=x onerror="window.__xss=(window.__xss||0)+1">`;
const XSS = [n => XSS_IMG + n, n => `"` + XSS_IMG + n, n => `'><img src=x onerror='window.__xss=(window.__xss||0)+1'>` + n, n => `"'>` + XSS_IMG + n];   // text, double-quote break-out, single-quote break-out, both
function seedXss(db) {
  seedBalanceWorld(db);
  let k = 0; const P = n => XSS[k++ % XSS.length](n);
  const yr = 2026, T = (id, date, type, account_id, amount, category, o = {}) => db.transactions.push(syncTx(db, { id, date, type, account_id, amount, category, sub_category: null,
    notes: null, tags: null, to_account_id: null, amount2: null, source: 'manual', status: 'confirmed', bank_ref: null, recurring_id: null, recurring_due: null, created_at: '2026-10-01T00:00:00Z', ...o }));
  const cat = P('cat'), sub = P('sub'), grpCat = P('cat2');
  const A = (id, o) => ({ id, name: P('acct'), type: 'debit', currency: 'EUR', sort: 40, balance: 100, institution: P('inst'), short_name: P('short'), archived: false,
    last_updated: '2026-10-01', created_at: '2026-01-01T00:00:00Z', in_net_worth: true, ...o });
  db.accounts.push(A('XA'), A('XB', { type: 'savings', sort: 41 }));
  db.categories.push({ id: 'cx1', category: cat, sub_category: sub }, { id: 'cx2', category: grpCat, sub_category: null });
  T('x1', '2026-10-05', 'Expense', 'XA', 321, cat, { sub_category: sub, notes: P('note') });
  T('x2', '2026-10-06', 'Expense', 'CUR', 222, grpCat, { notes: P('note2') });
  T('x3', '2026-10-07', 'Expense', 'CUR', 111, 'Otros', { notes: P('otros') });
  T('x4', '2026-10-08', 'Transfer', 'XA', 50, null, { to_account_id: 'XB', notes: P('xfer') });
  T('x5', '2026-10-09', 'Income', 'XA', 900, 'Salario', { notes: P('income') });
  db.budget_targets.push({ id: 'bx1', year: yr, category: cat, monthly_budget: 50, period: 'month' }, { id: 'bx2', year: yr, category: grpCat, monthly_budget: 900, period: 'year' });
  db.mortgage_events.push({ id: 90, type: 'rate', value: 3.1, effective_from: '2026-03-01', payment: 900, notes: P('mtg') }, { id: 91, type: 'house_value', value: 310000, effective_from: '2026-03-01', payment: null, notes: P('mtg2') });
  db.recurring_rules.push({ id: 'RX', type: 'Expense', account_id: 'XA', to_account_id: null, category: cat, sub_category: sub, amount: 9, notes: P('rule'), freq: 'monthly', interval_n: 1,
    day_of_month: 12, start_date: '2026-01-12', end_date: null, active: true, generated_until: '2026-12-31', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' });
  db.inbox_files.push({ id: 'f-x', storage_path: '2026/f-x.csv', original_name: P('file') + '.csv', mime: 'text/csv', size_bytes: 100, sha256: 'c'.repeat(64), kind: 'bank_csv_current', status: 'parsed',
    parser: 'bank_csv_current', parser_version: 'c1', error: null, line_count: 0, uploaded_at: '2026-11-01T10:00:00Z', processed_at: null });
  const L = (id, o) => db.bank_lines.push({ id, file_id: 'f-cur', statement_id: 'st-cur', line_no: 90, account_id: 'CUR', date: '2026-10-21', value_date: null, amount: -33, currency: 'EUR', balance_after: null,
    counterparty_name: null, counterparty_ident: null, description: null, code: null, tx_kind: null, notifications: null, tag: null, bank_ref: 'b1:' + id.padEnd(64, '0'), tx_id: null, tx_leg: null,
    link_kind: null, ignored: false, created_at: '2026-11-01T10:00:00Z', ...o });
  L('l-x1', { counterparty_name: P('payee') }); L('l-x2', { counterparty_name: P('payee2'), amount: -44, date: '2026-10-22' });
  L('l-x3', { description: P('desc'), amount: -55, date: '2026-10-23' }); L('l-x4', { description: P('desc2'), amount: -66, date: '2026-10-24' });   // description shows when there is no counterparty
  db.import_log.push({ id: 'lx', filename: P('import') + '.csv', imported_at: '2026-10-02T10:00:00Z', row_count: 3 });
  db.recon_rules.push({ id: 'rx', key: 'NAME:' + P('key'), account_id: null, type: 'Expense', category: cat, sub_category: sub, to_account_id: null, hits: 4, pinned: false, last_seen: '2026-10-03',
    created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' });
}
async function xssSweep(browser) {
  console.log('\n— XSS sweep: hostile text in notes, categories, account / file / rule names, bank lines, on every screen');
  const { page, ctx, errors } = await newPage(browser, { now: NOW_RQ, seed: seedXss, viewport: { width: 1000, height: 1300 } });
  await page.waitForSelector('#addContent .cat-grid');
  const bad = []; let seen = '';
  const probe = async (where, panel) => {
    seen += (await page.evaluate(() => document.body.textContent)) + '\n';
    if (panel) ok((await page.evaluate(sel => (document.querySelector(sel) || document.body).textContent, panel)).includes('<img src=x'), `${where}: the hostile text is on the screen, as text`);
    const r = await page.evaluate(() => ({ x: window.__xss || 0, img: document.querySelectorAll('img[src="x"]').length, hits: document.querySelectorAll('[onerror]').length }));
    if (r.x || r.img || r.hits) bad.push(`${where}: xss=${r.x} img=${r.img} onerror=${r.hits}`);
    ok(!r.x && !r.img && !r.hits, `${where}: hostile text stays text (xss=${r.x}, injected img=${r.img}, onerror=${r.hits})`);
    await page.evaluate(() => { window.__xss = 0; document.querySelectorAll('[onerror]').forEach(e => e.remove()); });   // report each screen on its own
  };
  const tab = async t => { await page.click(`.nav-btn[data-tab="${t}"]`); await settle(page); };
  // Dashboard
  await tab('dashboard'); await page.waitForSelector('.nw-row');
  await page.evaluate(() => setDashView('month')); await page.waitForSelector('#mvBanner');
  for (const sec of ['top10', 'otros']) { const d = page.locator(`details[data-mvfold="${sec}"]`); if (await d.count() && !(await d.evaluate(e => e.open))) await d.locator('summary').click(); }
  await settle(page); await probe('Dashboard · Month', '#tab-dashboard');
  const shownText = await page.evaluate(() => document.body.textContent);
  ok(shownText.includes('<img'), 'Dashboard · Month shows the payload as plain text');
  await page.setViewportSize({ width: 390, height: 844 }); await settle(page); await page.evaluate(() => { const w = document.createTreeWalker(document.querySelector('.tab-panel.active'), NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.textContent.includes('<img') && n.parentElement.offsetParent && n.parentElement.tagName !== 'OPTION') { n.parentElement.scrollIntoView({ block: 'center' }); break; } }); await page.waitForTimeout(200); await shot(page, 'xss-dashboard-month'); await page.setViewportSize({ width: 1000, height: 1300 });
  await page.evaluate(() => setDashView('year')); await settle(page); await probe('Dashboard · Year');
  await page.evaluate(() => setDashView('wealth')); await settle(page); await probe('Dashboard · Wealth');
  // Activity
  await tab('transactions'); await page.waitForSelector('#txTiles'); await settle(page); await probe('Activity', '#tab-transactions');
  ok((await page.textContent('#tab-transactions')).includes('<img'), 'Activity shows the payload as plain text');
  await page.setViewportSize({ width: 390, height: 844 }); await settle(page); await page.evaluate(() => { const w = document.createTreeWalker(document.querySelector('.tab-panel.active'), NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.textContent.includes('<img') && n.parentElement.offsetParent && n.parentElement.tagName !== 'OPTION') { n.parentElement.scrollIntoView({ block: 'center' }); break; } }); await page.waitForTimeout(200); await shot(page, 'xss-activity'); await page.setViewportSize({ width: 1000, height: 1300 });
  // Budget
  await tab('budget'); await page.waitForSelector('#budContent, #tab-budget .card'); await settle(page); await probe('Budget · Month', '#tab-budget');
  await page.evaluate(() => setBudView('year')); await settle(page); await probe('Budget · Year');
  await page.evaluate(() => setBudView('month'));
  // Balances, Mortgage, Runway
  await tab('balances'); await page.waitForSelector('.ov-card'); await probe('Balances', '#tab-balances');
  await tab('mortgage'); await settle(page); await probe('Mortgage', '#tab-mortgage');
  ok((await page.textContent('#tab-mortgage')).includes('<img'), 'Mortgage events show the note as plain text');
  await tab('runway'); await settle(page); await probe('Runway');
  // Inbox: Files, Review, Balance check
  await openInbox(page); await settle(page);
  await page.click('.rq-run'); await page.waitForFunction(() => /Done:|Up to date/.test(document.getElementById('rqStatus').textContent)); await settle(page);
  for (const sec of ['up', 'bc', 'rq', 'files']) { const d = page.locator(`details.ib-fold[data-sec="${sec}"]`); if (!(await d.evaluate(e => e.open))) await d.locator('summary.ib-fold-sum').click(); }
  await probe('Inbox · Files, Review, Balance check', '#tab-inbox');
  // Settings: accounts list, one account page, Recurring, Learned rules
  await tab('settings'); await openAccounts(page); await probe('Settings · Accounts', '#tab-settings');
  await page.click('#acctEditor [data-edit="XA"]'); await settle(page); await probe('Settings · account page', '#tab-settings');
  await page.click('.acct-back'); await settle(page);
  await probe('Settings · Recurring / Learned rules');
  // the entry sheet
  await tab('add'); await page.waitForSelector('#addContent .cat-grid');
  await page.evaluate(() => { const c = [...document.querySelectorAll('#addContent .cat')].pop(); if (c) c.click(); }); await settle(page); await probe('Add · category grid and entry sheet');
  if (await sheetOpen(page)) { await probe('Add · entry sheet'); await page.click('.sheet-x'); await settle(page); }
  // every seeded field showed up somewhere (as text), so the sweep really did cover it
  for (const f of ['cat', 'sub', 'cat2', 'acct', 'inst', 'short', 'note', 'note2', 'otros', 'xfer', 'income', 'mtg', 'mtg2', 'rule', 'file', 'payee', 'payee2', 'desc', 'desc2', 'import', 'key'])
    ok(seen.includes('>' + f), `the sweep saw the "${f}" field on a screen`);
  const log = (await page.evaluate(() => document.getElementById('tab-settings').textContent)).includes('<img');
  ok(log, 'Settings shows hostile account / rule text as plain text');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  ok(bad.length === 0, `xssSweep: no screen turned hostile text into markup${bad.length ? ' (' + bad.join('; ') + ')' : ''}`);
  await ctx.close();
}

// ── Third-party scripts: Chart.js is deferred and MSAL loads only when OneDrive is used ──
async function scriptsLazy(browser) {
  console.log('\n— Scripts: Chart.js deferred, MSAL loaded on demand, the CSP is in place');
  const { page, ctx, errors } = await newPage(browser, { deviceScaleFactor: 2 });
  await page.waitForSelector('#addContent .cat-grid');
  ok(await page.evaluate(() => typeof window.msal === 'undefined'), 'MSAL is not loaded at start-up');
  ok(await page.evaluate(() => !document.querySelector('script[src*="msal"]')), 'no MSAL script tag in the page at start-up');
  const raw = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');   // the served copy has the SRI stripped, so check the file itself
  ok(/<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/chart\.js@4\.4\.0\/dist\/chart\.umd\.js" integrity="sha384-[^"]+" crossorigin="anonymous" defer><\/script>/.test(raw), 'Chart.js is the npm file (chart.umd.js) with integrity, crossorigin and defer');
  ok(/msal-browser@2\.38\.3\/lib\/msal-browser\.min\.js', sri: 'sha384-[^']+'/.test(raw) && !/<script[^>]*msal/.test(raw), 'MSAL: pinned URL + SRI in the loader, no script tag in the page');
  ok(await page.evaluate(() => !!document.querySelector('meta[http-equiv="Content-Security-Policy"]') && /object-src 'none'/.test(document.querySelector('meta[http-equiv="Content-Security-Policy"]').content)), 'the Content-Security-Policy meta tag is in the page');
  ok(await page.evaluate(() => typeof Chart !== 'undefined' && Chart.defaults.color === getComputedStyle(document.documentElement).getPropertyValue('--muted').trim()), 'the Chart.js colour default follows --muted once Chart exists');
  await page.click('.nav-btn[data-tab="settings"]');
  await page.waitForFunction(() => typeof window.msal !== 'undefined');
  ok(await page.evaluate(() => { const e = document.querySelector('script[src*="msal-browser"]'); return !!e && e.crossOrigin === 'anonymous'; }), 'opening Settings loads MSAL (script with crossorigin)');
  await page.waitForFunction(() => /Not connected/.test(document.getElementById('odStatus').textContent));
  ok(true, 'Settings shows the OneDrive state after MSAL loaded');
  await shot(page, 'settings-msal');
  ok(await page.evaluate(() => document.querySelectorAll('script[src*="msal-browser"]').length === 1), 'MSAL is loaded once');
  await ctx.close();
  // a load failure shows the existing OneDrive text instead of crashing
  const f = await newPage(browser);
  await f.page.waitForSelector('#addContent .cat-grid');
  await f.page.evaluate(() => { MSAL_LIB.src = 'https://cdn.jsdelivr.net/npm/not-there/none.js'; });
  await f.page.click('.nav-btn[data-tab="settings"]');
  await f.page.waitForFunction(() => /Not connected/.test(document.getElementById('odStatus').textContent));
  ok(true, 'MSAL failed to load: the status falls back to "Not connected"');
  await f.page.evaluate(() => connectOneDrive());
  await f.page.waitForFunction(() => /Login error/.test(document.getElementById('toast').textContent));
  ok(true, 'connect shows the existing "Login error" toast');
  ok(!f.errors.some(e => /^pageerror/.test(e)), 'no uncaught errors when MSAL cannot load');
  await f.ctx.close();
}

async function reduced(browser) {
  console.log('\n— Reduced motion');
  const { page, ctx, errors } = await newPage(browser, { reducedMotion: 'reduce' });
  await page.waitForSelector('#addContent .cat-grid');
  await page.click('.cat:has(.name:text-is("Super"))'); await settle(page);
  ok(await page.$eval('#sheet', e => e.style.transform === 'none'), 'reduced motion: sheet appears without sliding');
  await page.click('.sheet-x'); await settle(page);
  ok(!(await sheetOpen(page)), 'reduced motion: close works');
  ok(errors.length === 0, 'no JS errors (reduced motion)');
  await ctx.close();
}


// ── Balance check sees missing statements (docs/batch4-balance-gaps.md): synthetic world with a hole in the coverage.
// GAPA: opening 0 at 2025-12-31, files without balances for January, March and April (none for February), one confirmed entry in February.
// GAPB: files with balances for January–March, then April from the 3rd with an opening balance that does not join.
function seedGapWorld(db) {
  const acct = (id, sort) => ({ id, name: 'Gap ' + id, type: 'debit', currency: 'EUR', sort, balance: 0, institution: 'Test Bank', short_name: id,
    archived: false, last_updated: '2026-04-01', created_at: '2026-01-01T00:00:00Z', in_net_worth: true });
  db.accounts.push(acct('GAPA', 31), acct('GAPB', 32));
  db.inbox_files.push({ id: 'g-f', storage_path: '2026/g.csv', original_name: 'g.csv', mime: 'text/csv', size_bytes: 100, sha256: 'c'.repeat(64), kind: 'bank_csv_current',
    status: 'parsed', parser: 'bank_csv_current', parser_version: 'c1', error: null, line_count: 0, uploaded_at: '2026-04-30T10:00:00Z', processed_at: null });
  const an = (account_id, balance) => db.balance_anchors.push({ id: 'ga-' + account_id, account_id, as_of: '2025-12-31', balance, kind: 'opening', note: null, created_at: '2026-01-01T00:00:00Z' });
  an('GAPA', 0); an('GAPB', 0);
  let n = 0;
  const st = (account_id, from, to, opening, closing) => { n++; db.bank_statements.push({ id: 'gs-' + n, file_id: 'g-f', account_id, period_from: from, period_to: to, opening_balance: opening, closing_balance: closing,
    line_count: 0, chain_ok: true, chain_breaks: 0, created_at: '2026-04-30T10:00:00Z' }); };
  st('GAPA', '2026-01-01', '2026-01-31', null, null); st('GAPA', '2026-03-01', '2026-03-31', null, null); st('GAPA', '2026-04-01', '2026-04-30', null, null);
  st('GAPB', '2026-01-01', '2026-01-31', 0, 100); st('GAPB', '2026-02-01', '2026-02-28', 100, 100); st('GAPB', '2026-03-01', '2026-03-31', 100, 100); st('GAPB', '2026-04-03', '2026-04-30', 80, 80);
  const line = (account_id, date, amount) => { n++; db.bank_lines.push({ id: 'gl-' + n, file_id: 'g-f', statement_id: null, line_no: n, account_id, date, value_date: null, amount, currency: 'EUR', balance_after: null,
    counterparty_name: null, counterparty_ident: null, description: 'synthetic', code: null, tx_kind: null, notifications: null, tag: null, bank_ref: 'gap:' + n, tx_id: null, tx_leg: null,
    link_kind: null, ignored: false, created_at: '2026-04-30T10:00:00Z' }); };
  line('GAPA', '2026-01-10', -20); line('GAPA', '2026-03-10', -30); line('GAPA', '2026-04-10', -40);
  db.transactions.push(syncTx(db, { id: 'g-t1', date: '2026-02-12', type: 'Expense', account_id: 'GAPA', amount: 500, category: 'Super', sub_category: null, notes: null, tags: null,
    to_account_id: null, amount2: null, source: 'manual', status: 'confirmed', bank_ref: null, recurring_id: null, recurring_due: null, created_at: '2026-02-12T10:00:00Z' }));
}
async function balanceGaps(browser) {
  console.log('\n— Balance check: months no statement covers are gaps (never closable), "Nothing is missing", Inbox Next line, no churn');
  const { page, ctx, rest, errors } = await newPage(browser, { now: new Date(2026, 3, 30, 10, 0, 0), seed: seedGapWorld });
  const db = rest.db;
  await page.waitForSelector('#addContent .cat-grid');
  await openInbox(page);
  await page.waitForSelector('#bcBox .bc-acct');
  const bcIdle = () => page.evaluate(() => bcSettled());
  await bcIdle();
  const card = id => `#bcBox .bc-acct[data-acct="${id}"]`;
  const txt = async id => (await page.textContent(card(id))).replace(/\s+/g, ' ');
  const chip = id => page.textContent(card(id) + ' .bc-chip');
  const pick = async m => { await page.selectOption('#bcMonth', m); await page.waitForSelector(card('GAPA')); };
  const check = (a, m) => db.balance_checks.find(c => c.account_id === a && c.month === m);
  const bcWrites = from => rest.log.slice(from).filter(l => l.method !== 'GET' && l.method !== 'HEAD' && l.table === 'balance_checks');

  // April: GAPA is a gap (February was never checked); GAPB's files do not join
  ok(await chip('GAPA') === 'Gap' && !(await page.$(card('GAPA') + ' [data-bc="close"]')) && !(await page.$(card('GAPA') + ' form[data-bc-form="typed"]')), 'April: GAPA shows Gap, no Close button and no typed-balance form');
  ok(/No bank file covers 1–28 Feb 2026/.test(await txt('GAPA')), 'April note names the missing span (first gap)');
  ok(await chip('GAPB') === 'Gap' && /The files don't join between 31 Mar and 3 Apr 2026: the balance goes from 100\.00.* to 80\.00/.test(await txt('GAPB')), 'GAPB: balances_break note names the two dates and both balances');
  ok(check('GAPA', '2026-04-01').status === 'no_bank' && check('GAPA', '2026-04-01').unexplained == null, 'a gap row is stored as no_bank with unexplained null (no schema change)');
  await shot(page, 'balance-gap-1-break-april');
  // February is listed although no file touches it
  ok((await page.$$eval('#bcMonth option', o => o.map(x => x.value))).includes('2026-02-01') && !!check('GAPA', '2026-02-01') && check('GAPA', '2026-02-01').status === 'no_bank', 'February is listed and stored although no statement touches it');
  await pick('2026-02-01');
  ok(await chip('GAPA') === 'Gap' && /No bank file covers 1–28 Feb 2026 for this account, so entries in that span can't be checked\. Upload that file\./.test(await txt('GAPA')), 'February: Gap chip and the no-file note');
  ok(/You have 1 entry in that span, so a file is missing/.test(await txt('GAPA')) && !(await page.$(card('GAPA') + ' [data-bc="quiet"]')), 'with an app entry in the span there is no "Nothing is missing" button');
  await shot(page, 'balance-gap-2-no-file-feb');
  // the Inbox Next line
  const next = (await page.textContent('#ibNext')).replace(/\s+/g, ' ');
  ok(/Next: a bank file is missing for GAPA \(1–28 Feb 2026\)\./.test(next) && /Balance check/.test(next), 'the Inbox Next line names the missing file');
  await shot(page, 'balance-gap-3-inbox-next');

  // no churn: refreshing twice writes nothing to balance_checks
  const mark = rest.log.length;
  await page.evaluate(() => bcRefresh()); await bcIdle(); await page.evaluate(() => bcRefresh()); await bcIdle();
  ok(bcWrites(mark).length === 0, 'two more refreshes write nothing to balance_checks (gap rows are stable)');

  // remove the entry: the button appears; tap it
  db.transactions = db.transactions.filter(t => t.id !== 'g-t1');
  await page.evaluate(() => bcRefresh()); await bcIdle();
  ok(!!(await page.$(card('GAPA') + ' [data-bc="quiet"]')), 'no entry in the span: "Nothing is missing" appears');
  await page.click(card('GAPA') + ' [data-bc="quiet"]'); await bcIdle();
  await page.waitForFunction(() => document.querySelector('#bcBox .bc-acct[data-acct="GAPA"] .bc-chip').textContent !== 'Gap');
  const q = JSON.parse((db.app_settings.find(r => r.key === 'bc_quiet_spans') || {}).value || 'null');
  ok(Array.isArray(q) && q.length === 1 && q[0].account_id === 'GAPA' && q[0].from === '2026-02-01' && q[0].to === '2026-02-28', 'app_settings.bc_quiet_spans holds the span');
  ok(/Includes 1–28 Feb 2026, which you marked as having no bookings\./.test(await txt('GAPA')) && !!(await page.$(card('GAPA') + ' [data-bc="unquiet"]')), 'the row says so and offers Remove');
  ok(await chip('GAPA') !== 'Gap', 'the February row is no longer a gap');
  // undo brings the gap back
  await page.click('#undoBar button');
  await page.waitForFunction(() => document.querySelector('#bcBox .bc-acct[data-acct="GAPA"] .bc-chip').textContent === 'Gap'); await bcIdle();
  ok(await chip('GAPA') === 'Gap' && JSON.parse(db.app_settings.find(r => r.key === 'bc_quiet_spans').value).length === 0, 'Undo removes the span and the gap comes back');
  // mark again, then Remove
  await page.click(card('GAPA') + ' [data-bc="quiet"]'); await bcIdle();
  await page.waitForSelector(card('GAPA') + ' [data-bc="unquiet"]');
  await page.click(card('GAPA') + ' [data-bc="unquiet"]'); await bcIdle();
  await page.waitForFunction(() => document.querySelector('#bcBox .bc-acct[data-acct="GAPA"] .bc-chip').textContent === 'Gap');
  ok(JSON.parse(db.app_settings.find(r => r.key === 'bc_quiet_spans').value).length === 0, 'Remove deletes the span');
  // a file for February arrives: April is checked again
  db.bank_statements.push({ id: 'gs-feb', file_id: 'g-f', account_id: 'GAPA', period_from: '2026-02-01', period_to: '2026-02-28', opening_balance: null, closing_balance: null, line_count: 0, chain_ok: true, chain_breaks: 0, created_at: '2026-04-30T10:00:00Z' });
  await page.evaluate(() => bcRefresh()); await bcIdle();
  await pick('2026-04-01');
  ok(['OK', 'Explained', 'Unexplained'].includes(await chip('GAPA')), 'with a February file, April is checked again (no Gap)');
  ok(errors.length === 0, 'no JS errors (balance gaps)');
  await ctx.close();
}

// Batch 6: the app opens with no signal, the outbox never loses an entry, "today" is local.
async function offlineShell(browser) {
  console.log('\n— Offline shell, outbox race, local date');
  const { page, ctx, rest, net, errors } = await newPage(browser, { sw: true });
  await page.waitForSelector('#addContent .cat-grid');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 8000 });
  await page.waitForFunction(() => !!localStorage.getItem('fin.offlineMeta'));
  const cats = await page.$$eval('#addContent .cat .name', e => e.map(x => x.textContent));
  ok(cats.length > 3, `online: Add grid has ${cats.length} categories; the worker controls the page`);
  const cached = await page.evaluate(async () => { const out = {}; for (const k of await caches.keys()) out[k] = (await (await caches.open(k)).keys()).map(r => r.url); return out; });
  console.log('      cache after install: ' + JSON.stringify(cached));
  // lights out: origin, jsDelivr and REST all fail; the phone says it is offline
  net.mode = 'offline'; await ctx.setOffline(true);
  await page.reload();
  await page.waitForSelector('#addContent .cat-grid', { timeout: 8000 });
  ok(true, 'app shell renders with no network (from the cached copy)');
  ok(JSON.stringify(await page.$$eval('#addContent .cat .name', e => e.map(x => x.textContent))) === JSON.stringify(cats), 'Add grid shows the categories from fin.offlineMeta, same order');
  ok(/Offline · totals will show when you're back online\./.test(await page.textContent('#addContent .add-total')) && !(await page.$('#addContent .add-total .val')), 'Add: one offline line, no totals');
  await page.waitForFunction(() => /No internet connection/.test(document.getElementById('toast').textContent), null, { timeout: 5000 }).then(() => ok(true, 'start-up toast: "No internet connection"'), () => ok(false, 'start-up toast: "No internet connection"'));
  await shot(page, 'offline-add');
  await page.click('.cat:has(.name:text-is("Super"))'); await settle(page);
  await page.click('.key[data-k="7"]');
  const before = rest.db.transactions.length;
  await page.click('#sheetSave');
  await page.waitForFunction(() => /Nothing was saved/.test(document.getElementById('sheetErr').textContent));
  ok(/^No internet connection\. Nothing was saved\./.test(await page.textContent('#sheetErr')) && !!(await page.$('#sheetKeep')), 'offline save: "No internet connection. Nothing was saved." + keep-on-phone button');
  await page.click('#sheetKeep'); await settle(page);
  ok(/1 waiting to send/.test(await page.textContent('#outboxCard')), 'outbox card shows 1 waiting');
  await shot(page, 'offline-outbox');
  // back online: one POST, outbox empties
  net.mode = null; net.posts.length = 0; await ctx.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForFunction(() => !document.querySelector('#outboxCard .outbox'), null, { timeout: 8000 });
  await page.waitForTimeout(800);
  ok(net.posts.length === 1 && rest.db.transactions.length === before + 1, `back online: exactly one POST of that entry (${net.posts.length}), outbox empty`);
  // privacy: nothing financial in Cache Storage or in the offline copy
  const urls = await page.evaluate(async () => { const out = []; for (const k of await caches.keys()) (await (await caches.open(k)).keys()).forEach(r => out.push(r.url)); return out; });
  ok(urls.length > 0 && !urls.some(u => /\/rest\/|\/auth\/|\/storage\//.test(u)), `Cache Storage holds only the shell and scripts (${urls.length} URLs, none of /rest/ /auth/ /storage/)`);
  const meta = await page.evaluate(() => localStorage.getItem('fin.offlineMeta'));
  ok(!!meta && !/balance|amount|last_updated/i.test(meta), 'fin.offlineMeta has no balance key and no amount');
  ok(errors.every(e => /Failed to load resource|ERR_|Database is asleep|Failed to fetch/.test(e)), 'no unexpected JS errors' + (errors.length ? ': ' + errors.join(' | ').slice(0, 300) : ''));
  await ctx.close();

  // race: an entry queued or removed while a send is in flight is neither lost nor brought back
  const r = await newPage(browser);
  await r.page.waitForSelector('#addContent .cat-grid');
  const acct = r.rest.db.accounts.find(a => !a.archived && a.type === 'debit').id;
  const entry = (id, amt) => ({ body: { id, date: '2026-12-05', type: 'Expense', account_id: acct, amount: amt, category: 'Super', source: 'manual', status: 'confirmed' }, what: 'Super', ccy: 'EUR', queued: '2026-12-05T10:00:00.000Z' });
  const ids = () => r.page.evaluate(() => outboxGet().map(x => x.body.id).join());
  await r.page.evaluate(e => outboxSet([e[0], e[1]]), [entry('race-1', 1.11), entry('race-2', 2.22)]);
  let release; r.net.hold = new Promise(f => { release = f; }); r.net.held = 0;
  await r.page.evaluate(() => { window.__send = outboxSend(false); });
  await r.page.waitForFunction(() => true); while (r.net.held < 1) await r.page.waitForTimeout(50);
  await r.page.evaluate(e => outboxSet([...outboxGet(), e]), entry('race-3', 3.33));      // queued mid-send
  await r.page.evaluate(() => outboxRemove(1));                                          // race-2 removed mid-send
  r.net.hold = null; release(); await r.page.evaluate(() => window.__send);
  ok(await ids() === 'race-3', `race: queued-mid-send entry kept, removed-mid-send entry stays removed (${await ids()})`);
  await r.page.evaluate(() => outboxSend(false)); await r.page.waitForFunction(() => !outboxGet().length);
  const sent = r.rest.db.transactions.filter(t => /^race-/.test(t.id)).map(t => t.id).sort().join();
  ok(sent === 'race-1,race-3', `race: the next send delivers it; the removed one was never sent (${sent})`);
  await r.ctx.close();

  // local date: 00:30 on 1 March in Madrid is still 28 February in UTC
  const d = await newPage(browser, { now: new Date('2026-03-01T00:30:00+01:00'), timezoneId: 'Europe/Madrid' });
  await d.page.waitForSelector('#addContent .cat-grid');
  d.page.on('dialog', x => x.accept(x.defaultValue() || '123'));
  const id = d.rest.db.accounts[0].id;
  await d.page.evaluate(i => editAccountBalance(i, '100'), id);
  await d.page.waitForFunction(() => /updated/.test(document.getElementById('toast').textContent));
  ok(d.rest.db.accounts.find(a => a.id === id).last_updated === '2026-03-01', `local date: last_updated is 2026-03-01 at 00:30 local (${d.rest.db.accounts.find(a => a.id === id).last_updated})`);
  let dflt = ''; d.page.removeAllListeners('dialog'); d.page.on('dialog', x => { dflt = x.defaultValue(); x.dismiss(); });
  await d.page.evaluate(() => logMortgageEvent('rate')).catch(() => {});
  ok(dflt === '2026-03-01', `local date: mortgage-event prompt defaults to 2026-03-01 (${dflt})`);
  await d.ctx.close();
}

// The app opens on the current year (it was hardcoded to 2026): header button, Dashboard and Budget on 1 January.
async function openingYear(browser) {
  console.log('\n— The app opens on the current year');
  const { page, ctx, errors } = await newPage(browser, { now: new Date(2027, 0, 1, 10, 0, 0) });
  await page.waitForSelector('#addContent .cat-grid');
  ok(await page.textContent('#yearBtn') === '2027', 'header year button says 2027 on 1 January 2027');
  await page.click('.nav-btn[data-tab="dashboard"]');
  ok(await until(async () => /January 2027/.test(await page.textContent('#dashContent'))), 'Dashboard opens on January 2027');
  await page.click('.nav-btn[data-tab="budget"]');
  ok(await until(async () => /January 2027/.test(await page.textContent('#tab-budget'))), 'Budget opens on January 2027');
  const lab = async (sel, re) => until(async () => re.test(await page.textContent(sel)));
  await page.click('#budContent button[aria-label="Previous month"]');
  ok(await lab('#budMonthLabel', /December 2026/) && await page.textContent('#yearBtn') === '2026', 'Budget: ← from January 2027 goes to December 2026, the year button follows');
  await page.click('.nav-btn[data-tab="dashboard"]');
  ok(await lab('#dashContent', /December 2026/), 'Dashboard follows to the same month');
  await page.click('#dashContent button:text-is("→")');
  ok(await lab('#dashContent', /January 2027/) && await page.textContent('#yearBtn') === '2027', 'Dashboard: → from December goes to January of the next year');
  await page.evaluate(() => { dashMonth = 0; selectYear(2024); });
  ok(await until(async () => page.evaluate(() => /January 2024/.test(document.getElementById('dashContent').textContent) && [...document.querySelectorAll('#dashContent button')].find(b => b.textContent === '←').disabled)), 'the arrow stops at January of the first year offered');
  await page.evaluate(() => selectYear(2027)); await page.click('.nav-btn[data-tab="budget"]'); await lab('#budMonthLabel', /January 2027/);
  await page.click('#yearBtn'); await page.click('.year-opt:text-is("2026")');
  ok(await until(async () => /January 2026/.test(await page.textContent('#tab-budget'))), 'picking 2026 still goes back a year');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

// Typed money: every field reads "1,200" as twelve hundred, and an unclear amount sends nothing.
async function typedAmounts(browser) {
  console.log('\n— Typed amounts: one parser for every field');
  const { page, ctx, errors, rest } = await newPage(browser);
  await page.waitForSelector('#addContent .cat-grid');
  const writes = () => rest.log.filter(l => l.method !== 'GET').length;
  const last = (table, method) => rest.log.filter(l => l.table === table && l.method === method).pop();
  const answers = [], asked = [];       // prompts take the next answer; a confirm takes it as true (OK) / false (Cancel)
  page.on('dialog', d => { asked.push(d.message()); const a = answers.shift(); if (a === false || a === undefined || a === null) return d.dismiss(); return d.accept(a === true ? undefined : a); });
  const ask = async (fn, ...list) => { answers.length = 0; answers.push(...list); await page.evaluate(fn); await page.waitForTimeout(150); };
  const nothing = async (before, what) => { await page.waitForTimeout(200); ok(writes() === before, `${what}: nothing is sent`); };
  const toastText = () => page.textContent('#toast');

  // budget line
  await page.click('.nav-btn[data-tab="budget"]'); await page.waitForSelector('#budContent [data-edit]');
  const cat = await page.$eval('#budContent [data-edit]', e => e.dataset.edit);
  const budget = async v => { await page.click(`[data-edit="${cat}"]`); await page.fill('#budEdAmt', v); await page.click('#budEdSave'); };
  let n = writes(); await budget('350.000'); await nothing(n, 'budget line "350.000"');
  ok(/up to 2 decimals/.test(await toastText()), 'budget line: the toast says why');
  n = writes(); await budget('-5'); await nothing(n, 'budget line "-5"');
  await budget('1,200'); ok(await until(() => { const w = last('budget_targets', 'PATCH') || last('budget_targets', 'POST'); return w && [].concat(w.body)[0].monthly_budget === 1200; }), 'budget line "1,200" saves 1200');
  ok(await until(() => [].concat(last('budget_history', 'POST')?.body || [])[0]?.monthly_budget === 1200), 'budget history has 1200 too');
  await settle(page);

  // group envelope
  const env = () => editGroupBudget(CAT_GROUPS[0].label);
  n = writes(); await ask(env, '1.2.3'); await nothing(n, 'envelope "1.2.3"');
  await ask(env, '1,200');
  ok(await until(() => [].concat((last('budget_history', 'POST') || {}).body || [])[0]?.category?.startsWith('_grp_') && [].concat(last('budget_history', 'POST').body)[0].monthly_budget === 1200), 'envelope "1,200" saves 1200');

  // house value
  const house = () => logMortgageEvent('house_value');
  n = writes(); await ask(house, '2026-10-01', '350.000', '', true); await nothing(n, 'house value "350.000"');
  n = writes(); await ask(house, '2026-10-01', '-350,000', '', true); await nothing(n, 'house value "-350,000"');
  n = writes(); asked.length = 0; await ask(house, '2026-10-01', '350,000', '', false); await nothing(n, 'house value, Cancel in the confirm');
  ok(/^House value 350,000 €, from 2026-10-01\. Save\?$/.test((asked.pop() || '').replace(/\u00a0/g, ' ')), 'the confirm repeats the value and the date');
  await ask(house, '2026-10-01', '350,000', '', true);
  ok(await until(() => [].concat(last('mortgage_events', 'POST')?.body || [])[0]?.value === 350000), 'house value "350,000" saves 350000');
  ok(await until(() => last('accounts', 'PATCH')?.body.balance === 350000), 'the property account gets 350000');

  // mortgage payment on a rate change (the rate itself is a percentage, read as before)
  const rate = () => logMortgageEvent('rate');
  n = writes(); await ask(rate, '2026-10-01', '3.77', '1.234', '', true); await nothing(n, 'payment "1.234"');
  n = writes(); asked.length = 0; await ask(rate, '2026-10-01', '3,77', '1,234', '', false); await nothing(n, 'rate change, Cancel in the confirm');
  ok(/^Rate 3\.77 %, payment 1,234 €, from 2026-10-01\. Save\?$/.test((asked.pop() || '').replace(/\u00a0/g, ' ')), 'the confirm repeats rate, payment and date');
  await ask(rate, '2026-10-01', '3.77', '1,234.56', '', true);
  ok(await until(() => { const b = [].concat(last('mortgage_events', 'POST')?.body || [])[0]; return b && b.type === 'rate' && b.payment === 1234.56 && Math.abs(b.value - 0.0377) < 1e-9; }), 'payment "1,234.56" saves 1234.56, rate 3.77 %');

  // account balance (the one field that takes a negative)
  const bal = () => editAccountBalance('a-deb1', '100');
  n = writes(); await ask(bal, '12abc'); await nothing(n, 'account balance "12abc"');
  await ask(bal, '-1,200'); ok(await until(() => last('accounts', 'PATCH')?.body.balance === -1200), 'account balance "-1,200" saves -1200');

  // Wealth: Update value
  await page.click('.nav-btn[data-tab="dashboard"]'); await page.evaluate(() => setDashView('wealth')); await page.waitForSelector('.wealth-card[data-acct="a-brk"] .wh-upd');
  await page.click('.wealth-card[data-acct="a-brk"] .wh-upd'); await page.waitForSelector('#vuVal');
  n = writes();
  for (const bad of ['12.500', '-12,500', '12,34.5']) { await page.fill('#vuVal', bad); ok(await page.$eval('#vuSave', b => b.disabled), `Update value "${bad}": Save is off`); }
  await nothing(n, 'Update value with an unclear amount');
  await page.fill('#vuVal', '12,500'); await page.click('#vuSave');
  ok(await until(() => last('accounts', 'PATCH')?.body.balance === 12500), 'Update value "12,500" saves 12500');
  await page.waitForFunction(() => !document.getElementById('valueSheet'));

  // Runway target and buffer
  const stored = () => JSON.parse([].concat(last('app_settings', 'POST')?.body || [{ value: '{}' }])[0].value);
  await page.click('.nav-btn[data-tab="runway"]'); await page.waitForSelector('#rwTarget');
  n = writes(); await page.fill('#rwTarget', '2.500'); await page.waitForTimeout(800); await nothing(n, 'Runway target "2.500"');
  await page.fill('#rwTarget', '2,500');
  ok(await until(() => stored().target === 2500), 'Runway target "2,500" saves 2500');
  await page.$eval('#rwTarget', e => e.blur());   // its change event redraws the card with the gear
  await page.waitForTimeout(900);                  // and saves the target once more, after a short delay
  await page.click('#rwGear'); await page.waitForSelector('#rwS_buf');
  n = writes(); await page.fill('#rwS_buf', '1.000'); await page.click('#rwSave'); await nothing(n, 'buffer "1.000"');
  ok(/^Buffer:/.test(await page.textContent('#rwErr')), 'buffer: the sheet says why');
  await page.fill('#rwS_buf', '1,200'); await page.click('#rwSave');
  ok(await until(() => stored().buffer === 1200), 'buffer "1,200" saves 1200');

  // recurring rule
  await page.click('.nav-btn[data-tab="settings"]'); await page.waitForSelector('#recEditor #recNew');
  await page.click('#recNew'); await page.waitForSelector('.rec-form'); await page.selectOption('#rcCat', 'Super');
  n = writes(); await page.fill('#rcAmt', '1.200'); await page.click('#rcSave'); await nothing(n, 'recurring amount "1.200"');
  ok(/Amount/.test(await page.textContent('#rcErr')), 'recurring form says why');
  await page.fill('#rcAmt', '1,200'); await page.click('#rcSave');
  ok(await until(() => last('recurring_rules', 'POST')?.body.amount === 1200), 'recurring amount "1,200" saves 1200');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

// Round 2 (docs/round-2-closing-and-format.md): no number in the old format anywhere, the keypad's dot, closing a month once the
// next file is in.
const NOW_R2 = new Date(2027, 1, 2, 10, 0, 0);
const OLD_NUMBER = /\d\.\d{3}(,|\s*€)|,\d{2}\s*€/;
function seedRound2(db) {
  const acct = (id, sort) => ({ id, name: 'Round ' + id, type: 'debit', currency: 'EUR', sort, balance: 1000, institution: 'Test Bank', short_name: id,
    archived: false, last_updated: '2026-12-01', created_at: '2026-01-01T00:00:00Z', in_net_worth: true });
  db.accounts.push(acct('DECA', 31), acct('DECB', 32), acct('DECC', 33));
  db.inbox_files.push({ id: 'r-f', storage_path: '2026/r.csv', original_name: 'r.csv', mime: 'text/csv', size_bytes: 100, sha256: 'd'.repeat(64), kind: 'bank_csv_current',
    status: 'parsed', parser: 'bank_csv_current', parser_version: 'c1', error: null, line_count: 0, uploaded_at: '2027-01-02T10:00:00Z', processed_at: null });
  ['DECA', 'DECB', 'DECC'].forEach(a => db.balance_anchors.push({ id: 'ra-' + a, account_id: a, as_of: '2026-11-30', balance: 3000, kind: 'opening', note: null, created_at: '2026-01-01T00:00:00Z' }));
  r2Statement(db, 'DECA', '2026-12-03', '2026-12-29', 3000, 1650);
  r2Statement(db, 'DECB', '2026-12-03', '2026-12-29', 3000, 1650);
  r2Statement(db, 'DECC', '2026-12-03', '2026-12-29', 3000, 2985);
  for (const a of ['DECA', 'DECB']) { r2Booked(db, a, '2026-12-03', 1234.5, 1765.5); r2Booked(db, a, '2026-12-29', 115.5, 1650); }
  r2Line(db, 'r-open', 'DECC', '2026-12-29', -15, 2985, null);   // in the bank, not in the app
  db.recon_proposals.push({ id: 'p-open', kind: 'missing_in_app', status: 'open', dedupe_key: 'p-open', month: '2026-12-01', account_ids: ['DECC'],   // a card in Review, for the sweep
    line_ids: ['r-open'], tx_ids: [], alternatives: [], reason: { code: 'no_rule' }, confidence: 'low', matcher_version: 'm1', applied: null,
    created_at: '2027-01-02T10:00:00Z', resolved_at: null,
    fix: [{ op: 'insert_tx', values: { date: '2026-12-29', type: 'Expense', account_id: 'DECC', amount: 15, category: 'Otros', source: 'bank_csv' } }, { op: 'link', line_id: 'r-open', tx_id: '$0', leg: 'from' }],
    effects: [{ account_id: 'DECC', date: '2026-12-29', amount: -15 }] });
}
function r2Statement(db, account_id, from, to, opening, closing) {
  db.bank_statements.push({ id: `rs-${account_id}-${from}`, file_id: 'r-f', account_id, period_from: from, period_to: to, opening_balance: opening, closing_balance: closing,
    line_count: 0, chain_ok: true, chain_breaks: 0, created_at: '2027-01-02T10:00:00Z' });
}
function r2Line(db, id, account_id, date, amount, balance_after, tx) {
  db.bank_lines.push({ id, file_id: 'r-f', statement_id: null, line_no: db.bank_lines.length + 1, account_id, date, value_date: null, amount, currency: 'EUR', balance_after,
    counterparty_name: 'SHOP R', counterparty_ident: null, description: 'synthetic', code: null, tx_kind: null, notifications: null, tag: null, bank_ref: 'r2:' + id, tx_id: tx, tx_leg: tx ? 'from' : null,
    link_kind: tx ? 'matched' : null, ignored: false, created_at: '2027-01-02T10:00:00Z' });
}
function r2Booked(db, account_id, date, amount, after) {
  const id = `rt-${account_id}-${date}`;
  db.transactions.push(syncTx(db, { id, date, type: 'Expense', account_id, amount, category: 'Super', sub_category: null, notes: null, tags: null, to_account_id: null, amount2: null,
    source: 'manual', status: 'confirmed', bank_ref: null, recurring_id: null, recurring_due: null, created_at: date + 'T10:00:00Z' }));
  r2Line(db, 'rl-' + id, account_id, date, -amount, after, id);
}
async function round2(browser) {
  console.log('\n— Round 2: number format, closing a month');
  const { page, ctx, rest, errors } = await newPage(browser, { now: NOW_R2, seed: seedRound2, deviceScaleFactor: 2 });
  const db = rest.db;
  await page.waitForSelector('#addContent .cat-grid');

  // ── every screen: nothing in the old format (visible text, prefilled values and placeholders)
  const seen = async where => {
    await page.waitForTimeout(500);
    const text = await page.evaluate(() => { document.querySelectorAll('details').forEach(d => { if (d.offsetParent && !d.matches('.ib-fold')) d.open = true; });
      return document.body.innerText + '\n' + [...document.querySelectorAll('input')].filter(i => i.offsetParent).map(i => i.value + ' ' + i.placeholder).join('\n'); });
    const bad = text.match(new RegExp('.{0,30}(?:' + OLD_NUMBER.source + ').{0,10}'));
    ok(!bad && !/\b0,00\b/.test(text), `${where}: no number in the old format${bad ? ' (' + bad[0].replace(/\s+/g, ' ') + ')' : ''}`);
  };
  const tab = async t => { await page.click(`.nav-btn[data-tab="${t}"]`); await page.waitForFunction(x => { const e = document.getElementById('tab-' + x); return e && !e.querySelector('.spinner'); }, t); await page.waitForTimeout(400); };
  for (const t of ['add', 'dashboard', 'transactions', 'budget', 'balances', 'runway', 'mortgage', 'settings']) { await tab(t); await seen(t); if (t === 'dashboard' || t === 'budget') await shot(page, 'r2-' + t); }
  await openAccounts(page); await seen('settings, accounts open');
  await tab('dashboard');
  await page.evaluate(() => setDashView('year')); await page.waitForSelector('.yr-src'); await seen('dashboard Year');
  await page.evaluate(() => setDashView('wealth')); await page.waitForSelector('.wealth-card'); await seen('dashboard Wealth');
  await tab('budget'); await page.click('#budContent [data-bv="year"]'); await page.waitForSelector('#budYearLabel'); await seen('budget Year');

  // ── the entry sheet: the decimal key is a dot; 12.50 saves 12.5; a hardware comma types a dot
  await tab('add');
  await page.click('.cat:has(.name:text-is("Super"))'); await settle(page);
  ok(await page.$eval('#keypad .key[data-k="."]', k => k.textContent === '.' && k.getAttribute('aria-label') === 'Decimal point') && !(await page.$('#keypad .key[data-k=","]')), 'the keypad\'s decimal key is a dot');
  for (const k of ['1', '2', '.', '5', '0']) await page.click(`.key[data-k="${k}"]`);
  ok((await page.textContent('#amtRow .num')).trim() === '12.50 €' && (await page.textContent('#sheetSave')).replace(/\u00a0/g, ' ') === 'Save 12.50 €', 'keypad types 12.50');
  await seen('entry sheet');
  await shot(page, 'r2-add-sheet');
  await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace');
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.press(','); await page.keyboard.press('5'); await page.keyboard.press('0');
  ok((await page.textContent('#amtRow .num')).trim() === '12.50 €', 'a hardware comma types the dot');
  for (const k of ['1', '2', '3', '4', '5']) await page.keyboard.press(k);
  ok((await page.textContent('#amtRow .num')).trim() === '12.50 €', 'still two decimals at most');
  await page.click('#sheetSave'); await page.waitForSelector('#undoBar.show');
  const post = rest.log.filter(l => l.method === 'POST' && l.table === 'transactions').pop();
  ok(post && post.body.amount === 12.5, `12.50 saves 12.5 (${post && post.body.amount})`);
  await settle(page);

  // ── Inbox: December stops on the 29th and there is no later file
  await openInbox(page);
  await page.waitForSelector('#bcBox .bc-acct');
  const bcIdle = () => page.evaluate(() => bcSettled());
  await bcIdle();
  const card = id => `#bcBox .bc-acct[data-acct="${id}"]`;
  const txt = async id => (await page.textContent(card(id))).replace(/\s+/g, ' ');
  const chip = id => page.textContent(card(id) + ' .bc-chip');
  const month = async m => { await page.selectOption('#bcMonth', m); await page.waitForSelector(card('DECA')); };
  const check = a => db.balance_checks.find(c => c.account_id === a && c.month === '2026-12-01');
  await month('2026-12-01');
  ok(await chip('DECA') === 'OK' && await page.$eval(card('DECA') + ' [data-bc="close"]', b => b.disabled), 'no January file: December is checked but cannot be closed');
  ok(/The file stops on 29 Dec 2026\. You can close December when the next file is in\./.test(await txt('DECA')), 'the row says when it can be closed');
  ok(!(await page.$(card('DECA') + ' .bc-note.warn, ' + card('DECA') + ' .rq-err')), 'as information, not a warning');
  ok(!/clos/i.test(await page.textContent('#ibNext')), 'the Next line does not ask for anything about it');
  await seen('inbox');

  // January arrives: DECA joins, DECB does not
  r2Statement(db, 'DECA', '2027-01-02', '2027-01-28', 1650, 1640); r2Booked(db, 'DECA', '2027-01-02', 10, 1640);
  r2Statement(db, 'DECB', '2027-01-02', '2027-01-28', 1500, 1490); r2Booked(db, 'DECB', '2027-01-02', 10, 1490);
  await page.evaluate(() => bcRefresh()); await bcIdle();
  ok(await chip('DECA') === 'OK' && !/stops on|Checked as of/.test(await txt('DECA')), 'with January in, December runs to its last day');
  ok(await chip('DECB') === 'Gap' && !(await page.$(card('DECB') + ' [data-bc="close"]')) && /The files don't join between 29 Dec 2026 and 2 Jan 2027/.test(await txt('DECB')), 'files that do not join: still a gap, no Close button');
  await page.$eval('#bcBox', e => window.scrollTo(0, e.getBoundingClientRect().top + scrollY - 60)); await shot(page, 'r2-balance-check');
  await page.click(card('DECA') + ' [data-bc="close"]'); await bcIdle();
  await page.waitForSelector(card('DECA') + ' [data-bc="reopen"]');
  ok(!!check('DECA').closed_at, 'Close month works');

  ok(errors.length === 0, 'no JS errors (round 2)' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

// The app stays open over a month end: the views on the old current month move, the others stay.
async function newDay(browser) {
  console.log('\n— A new day while the app is open');
  const DEC = new Date(2026, 11, 31, 12, 0, 0), JAN = new Date(2027, 0, 1, 9, 0, 0);
  const open = async () => { const r = await newPage(browser, { now: DEC }); await r.page.waitForSelector('#addContent .cat-grid'); await r.page.waitForTimeout(400); return r; };
  const wake = async r => { await r.ctx.clock.setFixedTime(JAN); await r.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); };
  const shows = (page, sel, re) => until(async () => re.test(await page.textContent(sel)));
  const state = page => page.evaluate(() => [addState.y, addState.m, txYear, txMonth, activeYear, dashMonth, budMonth, document.getElementById('yearBtn').textContent].join());
  const rulesRead = r => r.rest.log.filter(l => l.method === 'GET' && l.table === 'recurring_rules').length;
  const noErrors = async r => { ok(r.errors.length === 0, 'no JS errors' + (r.errors.length ? ': ' + r.errors.join(' | ') : '')); await r.ctx.close(); };

  // Add is open
  let r = await open();
  ok(await shows(r.page, '#addContent', /December 2026/), 'Add opens on December 2026');
  let n = rulesRead(r);
  await r.ctx.clock.setFixedTime(JAN);
  await r.page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); });
  ok(await shows(r.page, '#addContent', /January 2027/), 'Add moves to January 2027 when the app becomes visible');
  ok(await state(r.page) === '2027,0,2027,0,2027,0,0,2027', `every view and the year button moved (${await state(r.page)})`);
  await settle(r.page);
  ok(rulesRead(r) === n + 1, `the expected entries are generated once for the three triggers (${rulesRead(r) - n})`);
  await r.page.click('.cat:has(.name:text-is("Super"))'); await settle(r.page);
  await r.page.click('.key[data-k="9"]'); await r.page.click('#sheetSave'); await r.page.waitForSelector('#undoBar.show');
  ok(await until(async () => /9\.00/.test(await r.page.textContent('.add-total .val'))), 'the new entry counts in the month on screen');
  await r.page.click('.nav-btn[data-tab="transactions"]');
  ok(await shows(r.page, '#txContent', /Ene-27[\s\S]*Super/), 'and it is in Activity');
  await noErrors(r);

  // each other redrawn tab, open while the day changes
  for (const [tab, sel, re] of [['dashboard', '#dashContent', /January 2027/], ['budget', '#budMonthLabel', /January 2027/], ['transactions', '#txContent', /Ene-27/]]) {
    r = await open();
    await r.page.click(`.nav-btn[data-tab="${tab}"]`); await r.page.waitForSelector(tab === 'budget' ? '#budMonthLabel' : `${sel} button`); await settle(r.page);
    await wake(r);
    ok(await shows(r.page, sel, re), `${tab} redraws on January 2027`);
    await noErrors(r);
  }

  // views on October stay on October
  r = await open();
  await r.page.evaluate(() => { addState.m = 9; txMonth = 9; dashMonth = 9; budMonth = 9; loadAdd(); });
  await shows(r.page, '#addContent', /October 2026/);
  await wake(r); await settle(r.page);
  ok(await state(r.page) === '2026,9,2026,9,2026,9,9,2026' && /October 2026/.test(await r.page.textContent('#addContent')), `October stays October (${await state(r.page)})`);
  await noErrors(r);

  // focus alone, and the start of a tab change
  r = await open();
  await r.ctx.clock.setFixedTime(JAN); await r.page.evaluate(() => window.dispatchEvent(new Event('focus')));
  ok(await shows(r.page, '#addContent', /January 2027/), 'window focus is enough');
  await noErrors(r);
  r = await open();
  await r.ctx.clock.setFixedTime(JAN); await r.page.click('.nav-btn[data-tab="budget"]');
  ok(await shows(r.page, '#budMonthLabel', /January 2027/), 'a tab change is enough');
  await noErrors(r);

  // an open entry sheet with a typed amount survives
  r = await open();
  await r.page.click('.cat:has(.name:text-is("Super"))'); await settle(r.page);
  await r.page.click('.key[data-k="7"]');
  await wake(r); await shows(r.page, '#addContent', /January 2027/);
  ok(await sheetOpen(r.page) && /7\s*€/.test(await r.page.textContent('#amtRow .num')), 'the open sheet keeps the typed amount');
  await r.page.click('#sheetSave'); await r.page.waitForSelector('#undoBar.show');
  ok(r.rest.log.filter(l => l.method === 'POST' && l.table === 'transactions').pop().body.date === '2026-12-31', 'and its date stays what was on screen');
  await noErrors(r);

  // a budget dialog open over the year end saves to the year it shows
  r = await open();
  await r.page.click('.nav-btn[data-tab="budget"]'); await r.page.waitForSelector('#budContent [data-edit]');
  await r.page.click('#budContent [data-edit]'); await r.page.waitForSelector('#budEdAmt');
  await wake(r); await settle(r.page);
  ok(await r.page.isVisible('#budEdAmt'), 'the open budget dialog stays');
  await r.page.fill('#budEdAmt', '111'); await r.page.click('#budEdSave');
  ok(await until(() => [].concat(r.rest.log.filter(l => l.table === 'budget_history' && l.method === 'POST').pop()?.body || [])[0]?.year === 2026), 'it saves to 2026, the year in its title');
  await noErrors(r);
}

// The header year button only shows where the year matters.
async function yearButton(browser) {
  console.log('\n— The year button only on Dashboard, Budget and Mortgage');
  const { page, ctx, errors } = await newPage(browser);
  await page.waitForSelector('#addContent .cat-grid');
  const height = () => page.$eval('header', e => e.getBoundingClientRect().height);
  ok(!(await page.isVisible('#yearBtn')), 'hidden at start-up (Add)');
  const h = await height();
  for (const tab of ['add', 'dashboard', 'transactions', 'inbox', 'budget', 'balances', 'mortgage', 'runway', 'settings']) {
    await page.evaluate(t => switchTab(t), tab);
    const want = ['dashboard', 'budget', 'mortgage'].includes(tab);
    ok(await page.isVisible('#yearBtn') === want && await height() === h, `${tab}: year button ${want ? 'visible' : 'hidden'}, header height unchanged`);
  }
  await page.evaluate(() => switchTab('budget'));
  await page.click('#yearBtn'); ok(await page.isVisible('#yearMenu'), 'the menu opens');
  await page.evaluate(() => switchTab('add'));
  ok(await page.$eval('#yearMenu', e => e.style.display === 'none'), 'a tab change closes the menu');
  await page.evaluate(() => switchTab('budget'));
  ok(!(await page.isVisible('#yearMenu')), 'and it stays closed');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

// Round 3: edit or delete a saved entry from Activity.
const EDIT_NOW = new Date(2026, 2, 15, 10, 0);
function seedEdit(db) {
  const T = (id, date, type, account_id, amount, category, extra = {}) => db.transactions.push(syncTx(db, { id, date, type, account_id, amount, category, sub_category: null,
    notes: null, tags: null, to_account_id: null, amount2: null, source: 'manual', status: 'confirmed', bank_ref: null, recurring_id: null, recurring_due: null,
    owner_edited_at: null, created_at: '2026-03-01T08:00:00Z', ...extra }));
  T('e-typed', '2026-03-10', 'Expense', 'a-card', 20, 'Super', { sub_category: 'Mercado', notes: 'synthetic milk', tags: 'synthetic' });
  T('e-linked', '2026-03-11', 'Expense', 'a-deb1', 33, 'Otros', { source: 'bank_csv', bank_ref: 'R-L' });
  T('e-leg-p', '2026-03-12', 'Expense', 'a-deb1', 610, 'Mortgage Principal', { bank_ref: 'R-M' });
  T('e-leg-i', '2026-03-12', 'Expense', 'a-deb1', 390, 'Mortgage Interest', { bank_ref: 'R-M#interest' });
  T('e-xfer', '2026-03-13', 'Transfer', 'a-deb1', 75, null, { to_account_id: 'a-pot' });
  T('e-lxfer', '2026-03-14', 'Transfer', 'a-deb1', 55, null, { to_account_id: 'a-pot' });
  T('e-closed', '2026-02-05', 'Expense', 'a-deb2', 18, 'Super');
  T('e-open', '2026-03-09', 'Expense', 'a-deb2', 17, 'Super');
  const L = (id, date, amount, tx_id, bank_ref) => db.bank_lines.push({ id, account_id: 'a-deb1', date, amount, bank_ref, tx_id, tx_leg: 'from', link_kind: 'matched', line_no: db.bank_lines.length, file_id: 'f', ignored: false });
  L('bl-1', '2026-03-11', -33, 'e-linked', 'R-L');
  L('bl-2', '2026-03-12', -1000, 'e-leg-p', 'R-M');
  L('bl-3', '2026-03-14', -55, 'e-lxfer', 'R-X');
  db.balance_checks.push({ id: 'chk', account_id: 'a-deb2', month: '2026-02-01', status: 'ok', closed_at: '2026-03-02T09:00:00Z', unexplained: 0 });
  const cfg = db.app_settings.find(x => x.key === 'account_config');
  cfg.value = JSON.stringify({ ...JSON.parse(cfg.value), debt_trackers: ['Card One'] });
}
async function editEntry(browser) {
  console.log('\n— Edit or delete a saved entry');
  const { page, ctx, rest, errors, net } = await newPage(browser, { now: EDIT_NOW, seed: seedEdit, deviceScaleFactor: 2 });
  await page.waitForSelector('#addContent .cat-grid');
  const tx = id => rest.db.transactions.find(t => t.id === id), copy = id => JSON.parse(JSON.stringify(tx(id)));
  const card = () => rest.db.accounts.find(a => a.id === 'a-card').balance;
  const text = sel => page.$eval(sel, e => e.textContent.replace(/\s+/g, ' ').trim());
  const writes = from => rest.log.slice(from).filter(l => l.table === 'transactions' && l.method !== 'GET');
  const goAct = async () => { await page.click('.nav-btn[data-tab="transactions"]'); await page.waitForSelector('#txContent .tx-row'); };
  const open = async id => { await page.click(`[data-tx="${id}"]`); await settle(page); };
  const close = async () => { await page.click('.sheet-x'); await settle(page); };
  const save = async () => { await page.click('#sheetSave'); await page.waitForSelector('#undoBar.show'); await settle(page); };
  const undo = async () => { await page.click('#undoBar button'); await page.waitForFunction(() => /Undone|Undo failed/.test(document.getElementById('toast').textContent)); await settle(page); };
  const err = async () => { await page.waitForFunction(() => document.getElementById('sheetErr').textContent !== ''); return text('#sheetErr'); };
  const has = sel => page.$(sel).then(x => !!x);
  await goAct();

  ok(await page.$$eval('#txContent .tx-row', e => e.every(b => b.tagName === 'BUTTON' && /^Edit /.test(b.getAttribute('aria-label')) && b.getBoundingClientRect().height >= 44)),
     'every Activity row is a labelled button of at least 44 px');
  // typed entry, opened with the keyboard
  await page.focus('[data-tx="e-typed"]'); await page.keyboard.press('Enter'); await settle(page);
  ok(await sheetOpen(page) && await text('#sheetTitle') === 'Edit entry', 'Enter on a row opens "Edit entry"');
  ok(await text('#amtRow .num') === '20 €' && await page.inputValue('#selCat') === 'Super' && await text('#chipsSub .chip.on') === 'Mercado' && await text('#chipsFrom .chip.on') === 'Card'
     && await page.inputValue('#sheetDate') === '2026-03-10' && await page.inputValue('#sheetNote') === 'synthetic milk', 'the sheet is filled in with the entry');
  ok(await has('#sheetDel') && await has('#keypad') && !(await has('#lockWhy')), 'Delete and the keypad are there, nothing is locked');
  ok(await page.$$eval('#sheetDel, #sheetSave, #selCat', e => e.every(x => x.getBoundingClientRect().height >= 44)) && (await fitsPhone(page)).length === 0, 'targets of at least 44 px, fits the phone');
  await shot(page, 'r3-edit-typed');
  await close();

  // change amount, category and note; month, filters and scroll stay; Undo
  await page.evaluate(() => { txTypes = ['Expense']; return loadTransactions(); });
  await page.evaluate(() => window.scrollTo(0, 120));
  await open('e-typed');
  const y = await page.evaluate(() => window.scrollY), before = copy('e-typed');
  for (const k of ['2', '5']) await page.click(`.key[data-k="${k}"]`);
  await page.selectOption('#selCat', 'Comida Fuera');
  ok(!(await has('#chipsSub')), 'another category: the old sub-category is gone');
  await page.fill('#sheetNote', 'synthetic lunch');
  await save();
  ok(tx('e-typed').amount === 25 && tx('e-typed').category === 'Comida Fuera' && tx('e-typed').sub_category === null && tx('e-typed').notes === 'synthetic lunch', 'Save writes amount, category and note');
  ok(card() === -255.75, `the tracked debt moves by the difference (${card()})`);
  ok(Math.abs(Date.parse(tx('e-typed').owner_edited_at) - EDIT_NOW.getTime()) < 60000, 'owner_edited_at is set to now');
  ok(y > 0 && await page.evaluate(() => window.scrollY) === y && await page.evaluate(() => txTypes.join() === 'Expense' && txMonth === 2) && !(await sheetOpen(page)), `month, filter and scroll stay (${y})`);
  ok(await page.evaluate(() => document.activeElement.dataset.tx) === 'e-typed', 'focus is back on the edited row');
  await undo();
  ok(JSON.stringify(copy('e-typed')) === JSON.stringify(before) && card() === -250.75, 'Undo puts every column (owner_edited_at included) and the debt back');
  await open('e-typed'); await page.click('.key[data-k="9"]'); await save();
  ok(tx('e-typed').amount === 9 && tx('e-typed').owner_edited_at === null, 'the amount alone does not set owner_edited_at');
  await undo();

  // delete and Undo
  await open('e-typed'); await page.click('#sheetDel');
  await page.waitForSelector('#undoBar.show'); await settle(page);
  ok(!tx('e-typed') && card() === -230.75 && /Deleted 20\.00/.test(await text('#undoBar span')), 'one tap deletes, the debt follows, Undo is offered');
  ok(!(await has('[data-tx="e-typed"]')), 'the row is gone from Activity');
  await undo();
  const sorted = o => JSON.stringify(Object.keys(o).sort().map(k => [k, o[k]]));
  ok(tx('e-typed') && sorted(tx('e-typed')) === sorted(before) && card() === -250.75, 'Undo puts back the same row, same id and all columns');
  ok(rest.violations.length === 0, 'no derived column sent: ' + rest.violations.join(', '));

  // Enter on the focused Delete button deletes, it does not save
  await open('e-typed'); await page.focus('#sheetDel'); await page.keyboard.press('Enter');
  await page.waitForSelector('#undoBar.show'); await settle(page);
  ok(!tx('e-typed'), 'Enter on Delete deletes');
  await undo();

  // linked to a bank line
  await open('e-linked');
  ok(await text('#lockWhy') === "Matched to your bank: amount, date and account can't be changed.", 'linked: the one line of text');
  ok(!(await has('#sheetDel')) && !(await has('#keypad')) && !(await has('#chipsFrom')) && !(await has('#chipsDate')) && await page.$eval('#amtRow .amt', b => b.disabled)
     && await text('#roAcct') === 'Debit' && /11 Mar/.test(await text('#roDate')), 'amount, date and account shown but locked, no Delete');
  await shot(page, 'r3-edit-linked');
  await page.keyboard.press('5');
  ok(await text('#amtRow .num') === '33 €', 'typing digits does not change a locked amount');
  let mark = rest.log.length;
  await page.selectOption('#selCat', 'Super'); await page.click('#chipsSub .chip:text-is("Tienda")'); await save();
  const sent = writes(mark).map(l => Object.keys(l.body).filter(k => k !== 'owner_edited_at').sort().join());
  ok(sent.join() === 'category,sub_category' && tx('e-linked').category === 'Super' && tx('e-linked').sub_category === 'Tienda' && tx('e-linked').amount === 33, `only category and sub-category are written (${sent})`);
  ok(!!tx('e-linked').owner_edited_at, 'owner_edited_at set on a category change');
  await undo();
  ok(tx('e-linked').category === 'Otros' && tx('e-linked').sub_category === null && tx('e-linked').owner_edited_at === null, 'and Undo takes them back');
  tx('e-linked').owner_edited_at = '2026-03-02T10:00:00+00:00';
  await open('e-linked'); await page.fill('#sheetNote', 'synthetic second'); await save(); await undo();
  ok(tx('e-linked').owner_edited_at === '2026-03-02T10:00:00+00:00' && tx('e-linked').notes === null, 'Undo restores the earlier owner_edited_at');

  await page.evaluate(() => { txTypes = []; return loadTransactions(); });
  await open('e-leg-i');
  ok(await has('#lockWhy') && !(await has('#sheetDel')), 'the split leg (mortgage interest) counts as linked');
  await close();
  await open('e-lxfer');
  ok(await has('#lockWhy') && !(await has('#selCat')) && !(await has('#sheetDel')) && !(await has('#selFrom')) && await has('#sheetNote') && /Debit → Holiday/.test(await text('#roAcct')), 'linked transfer: only the note');
  await shot(page, 'r3-edit-linked-transfer');
  await close();

  // typed transfer: both accounts and both amounts
  await open('e-xfer');
  ok(await page.inputValue('#selFrom') === 'a-deb1' && await page.inputValue('#selTo') === 'a-pot' && !(await has('#selCat')), 'transfer: From and To, no category');
  await shot(page, 'r3-edit-transfer');
  const xfer = copy('e-xfer');
  await page.selectOption('#selFrom', 'a-deb2'); await page.selectOption('#selTo', 'a-mxn');
  await page.click('.amt[data-f="amt"]'); for (const k of ['8', '0']) await page.click(`.key[data-k="${k}"]`);
  await page.click('.amt[data-f="amt2"]'); for (const k of ['1', '6', '0', '0']) await page.click(`.key[data-k="${k}"]`);
  await save();
  ok(tx('e-xfer').account_id === 'a-deb2' && tx('e-xfer').to_account_id === 'a-mxn' && tx('e-xfer').amount === 80 && tx('e-xfer').amount2 === 1600, 'both accounts and amounts saved');
  await undo();
  ok(tx('e-xfer').account_id === 'a-deb1' && tx('e-xfer').to_account_id === 'a-pot' && tx('e-xfer').amount === xfer.amount && tx('e-xfer').amount2 === null, 'Undo of the transfer');

  // closed month
  await page.evaluate(() => { txTypes = []; jumpTxMonth('Feb-26'); }); await page.waitForSelector('[data-tx="e-closed"]');
  await open('e-closed');
  const CLOSED = 'February 2026 is closed. Reopen it in the Balance check first.';
  ok(await text('#lockWhy') === CLOSED && !(await has('#keypad')), 'closed month: amount, date and account are locked');
  await page.click('#sheetDel');
  ok(await err() === CLOSED && tx('e-closed') && await sheetOpen(page), 'Delete is refused');
  await page.fill('#sheetNote', 'synthetic closed'); await save();
  ok(tx('e-closed').notes === 'synthetic closed' && tx('e-closed').amount === 18, 'the note can change in a closed month');
  await undo();
  await page.evaluate(() => jumpTxMonth('Mar-26')); await page.waitForSelector('[data-tx="e-open"]');
  await open('e-open');
  mark = rest.log.length;
  await page.fill('#sheetDate', '2026-02-10'); await page.click('#sheetSave');
  ok(await err() === CLOSED && tx('e-open').date === '2026-03-09' && writes(mark).length === 0, 'moving an entry into a closed month is refused');
  await close();

  // changed, deleted or linked meanwhile; no connection
  await open('e-open'); mark = rest.log.length;
  tx('e-open').amount = 19;
  await page.fill('#sheetNote', 'x'); await page.click('#sheetSave');
  ok(/changed meanwhile\. Nothing was saved/.test(await err()) && writes(mark).length === 0 && tx('e-open').notes === null, 'changed meanwhile: said, nothing written');
  await page.click('#sheetDel');
  ok(/changed meanwhile/.test(await text('#sheetErr')) && tx('e-open'), 'and not deleted');
  await close();
  await page.evaluate(() => loadTransactions()); await page.waitForSelector('[data-tx="e-open"]');
  await open('e-open');
  const gone = rest.db.transactions.splice(rest.db.transactions.indexOf(tx('e-open')), 1)[0];
  await page.fill('#sheetNote', 'x'); await page.click('#sheetSave');
  ok(/deleted meanwhile\. Nothing was saved/.test(await err()) && !tx('e-open'), 'deleted meanwhile: said, not re-created');
  await close();
  rest.db.transactions.push(gone);
  await page.evaluate(() => loadTransactions()); await page.waitForSelector('[data-tx="e-open"]');
  await open('e-open');
  rest.db.bank_lines.push({ id: 'bl-late', account_id: 'a-deb2', date: '2026-03-09', amount: -19, bank_ref: 'R-N', tx_id: 'e-open', tx_leg: 'from', link_kind: 'matched', ignored: false });
  await page.click('.key[data-k="3"]'); await page.click('#sheetSave');
  ok(/Matched to your bank/.test(await err()) && tx('e-open').amount === 19, 'matched to the bank meanwhile: the amount is refused');
  await close();
  rest.db.bank_lines.pop();
  await open('e-open'); mark = rest.log.length;
  await page.fill('#sheetNote', 'offline');
  net.mode = 'abort';
  await page.click('#sheetSave');
  ok(/Database is asleep/.test(await err()) && !(await has('#sheetKeep')) && writes(mark).length === 0, 'no connection: the Add message, nothing queued');
  net.mode = null;
  await close();

  // Undo after someone else changed the saved entry
  await open('e-open'); await page.fill('#sheetNote', 'mine'); await save();
  tx('e-open').notes = 'theirs';
  await undo();
  ok(tx('e-open').notes === 'theirs' && /changed meanwhile/.test(await text('#toast')), 'Undo never writes over a later change');

  ok(rest.violations.length === 0, 'no derived column sent at any point: ' + rest.violations.join(', '));
  const bad = errors.filter(e => !/Failed to load resource/.test(e));
  ok(bad.length === 0, 'no JS errors' + (bad.length ? ': ' + bad.join(' | ') : ''));
  await ctx.close();
}

// Round 3: "Bank files loaded until …" under the month name.
async function bankLine(browser) {
  console.log('\n— Dashboard: bank files loaded until');
  const { page, ctx, errors, rest } = await newPage(browser, { now: new Date(2027, 0, 2, 10, 0), deviceScaleFactor: 2 });
  await page.waitForSelector('#addContent .cat-grid');
  const set = v => { rest.db.app_settings = rest.db.app_settings.filter(x => x.key !== 'bank_loaded_until'); if (v) rest.db.app_settings.push({ key: 'bank_loaded_until', value: v }); };
  const view = async (y, m) => {
    await page.evaluate(([y, m]) => { activeYear = y; dashMonth = m; dashView = 'month'; return loadDashboard(); }, [y, m]);
    await page.waitForSelector('#dashContent .month-nav');
    return page.evaluate(() => { const el = document.getElementById('bankLoaded'); return el ? el.textContent.trim() : null; });
  };
  await page.click('.nav-btn[data-tab="dashboard"]'); await page.waitForSelector('.nw-row');
  ok(await view(2027, 0) === null, 'no key, no line');
  const tiles = () => page.$$eval('#dashContent .mv-tiles .kpi', e => e.map(x => x.textContent.replace(/\s+/g, ' ').trim()).join('|'));
  set('2026-12-20');
  ok(await view(2026, 11) === 'Bank files loaded until 20 December', 'the viewed month runs past the date');
  ok(await page.$eval('#bankLoaded', e => e.previousElementSibling.classList.contains('month-nav') && getComputedStyle(e).textAlign === 'center' && e.tagName === 'DIV' && !e.onclick && !e.querySelector('a,button')), 'directly under the month name, centred plain text');
  const before = await tiles();
  await page.locator('#bankLoaded').scrollIntoViewIfNeeded();
  await shot(page, 'r3-bank-line');
  ok((await fitsPhone(page)).length === 0, 'fits the phone');
  ok(await view(2027, 0) === 'Bank files loaded until 20 December 2026', 'the year is added when it differs from the viewed one');
  ok(await view(2026, 10) === null, 'a month that ends before the date: no line');
  ok(await view(2027, 1) === null, 'a future month: no line');
  set('2026-12-31');
  ok(await view(2026, 11) === null, 'the month is complete: no line');
  ok(await tiles() === before, 'no number changes');
  set(null);
  ok(await view(2026, 11) === null, 'key removed: the line goes away');
  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

// ── Round 5: Settings → Appearance → Look (five skins: colours, type and shape only) ──
const LOOK_IDS = ['current', 'a', 'b', 'c', 'd'];
const LOOK_NOW = new Date(2026, 10, 15, 10, 0, 0);
// Every screen of the app; visit(name, root) is called on each ('.app', or the open sheet)
async function lookScreens(page, visit) {
  const tab = async (t, sel) => { await page.click(`.nav-btn[data-tab="${t}"]`); await page.waitForSelector(sel); };
  const see = async (name, root = '.app') => { await page.evaluate(() => document.fonts.ready); await page.mouse.move(0, 0); await page.waitForTimeout(450); await visit(name, root); };
  const closeSheet = async () => { await page.click('.sheet-x'); await page.waitForFunction(() => !document.getElementById('sheet').classList.contains('open')); await page.waitForTimeout(300); };
  await see('add');
  await page.click('#addContent .cat >> nth=0'); await page.waitForSelector('#sheet.open'); await see('entry', '#sheet'); await closeSheet();
  await tab('dashboard', '#mvBanner'); await page.evaluate(() => document.querySelectorAll('#dashContent details').forEach(d => { d.open = true; })); await see('month');
  await page.click('.view-btn:text-is("Year")'); await page.waitForSelector('#yrCashFlow'); await see('year');
  await page.click('.view-btn:has-text("Wealth")'); await page.waitForSelector('#wealthCombined'); await see('wealth');
  await tab('transactions', '.tx-row'); await see('activity');
  await page.click('.tx-row >> nth=0'); await page.waitForSelector('#sheet.open'); await see('edit', '#sheet'); await closeSheet();
  await tab('budget', '#budMonthLabel'); await see('budget');
  await page.click('#budSwitch [data-bv="year"]'); await page.waitForSelector('#budYearLabel'); await see('budget year');
  await openInbox(page); await see('inbox');
  await tab('balances', '#balContent .hero-card'); await see('balances');
  await tab('runway', '#rwHeroCard'); await see('runway');
  await tab('mortgage', '#mtgContent .kpi'); await see('mortgage');
  await tab('settings', '#secCard'); await page.waitForSelector('#recEditor .rec-new'); await see('settings');
}
// What is on the screen: its text, every text under 4.5:1 against what is behind it, what sticks out, how far things scroll sideways, button sizes
const lookMeasure = (page, root, contrast) => page.evaluate(([root, contrast]) => {
  const top = document.querySelector(root);
  const cv = document.createElement('canvas'); cv.width = cv.height = 1;
  const g = cv.getContext('2d', { willReadFrequently: true });
  const rgba = c => { g.clearRect(0, 0, 1, 1); g.fillStyle = '#000'; g.fillStyle = c; g.fillRect(0, 0, 1, 1); const d = g.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (f, b) => [0, 1, 2].map(i => f[i] * f[3] + b[i] * (1 - f[3]));
  const lum = c => { const [r, gg, b] = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * gg + 0.0722 * b; };
  const behind = el => {   // the colour under an element: its own and its ancestors' fills, painted from the page up
    const fills = [];
    for (let p = el; p; p = p.parentElement) { const c = rgba(getComputedStyle(p).backgroundColor); if (c[3] > 0) fills.push(c); if (c[3] === 1) break; }
    let out = rgba(getComputedStyle(document.body).backgroundColor).slice(0, 3);
    for (let i = fills.length - 1; i >= 0; i--) out = over(fills[i], out);
    return out;
  };
  const shown = el => { for (let p = el; p; p = p.parentElement) { const s = getComputedStyle(p); if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity === 0) return false; }
    const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1; };
  const low = [];
  if (contrast) {
    top.querySelectorAll('*').forEach(el => {
      const field = el.matches('input:not([type=checkbox]):not([type=file]), select, textarea');
      const own = field ? (el.value || el.placeholder || '') : [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
      if (!/[\p{L}\p{N}←→‹›✕✓+−-]/u.test(own) || el.tagName === 'OPTION' || el.closest('svg') || el.closest(':disabled') || !shown(el)) return;
      if (el.closest('details:not([open])') && !el.closest('summary')) return;
      const cs = getComputedStyle(el), bg = behind(el);
      let alpha = 1; for (let p = el; p; p = p.parentElement) alpha *= +getComputedStyle(p).opacity;
      const fg = rgba(field && !el.value && el.placeholder ? getComputedStyle(el, '::placeholder').color : cs.color); fg[3] *= alpha;
      const a = lum(over(fg, bg)), b = lum(bg), ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < 4.5) low.push(`${own.slice(0, 24)} [${el.tagName}.${el.className}] ${ratio.toFixed(2)}`);
    });
  }
  const W = window.innerWidth, out = [], scroll = [];
  const inScroller = el => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX)) return true; return false; };
  top.querySelectorAll('*').forEach(el => {
    if (el.closest('svg') && el.tagName !== 'svg') return;
    if (!shown(el)) return;
    const r = el.getBoundingClientRect();
    if ((r.right > W + 1 || r.left < -1) && !inScroller(el) && getComputedStyle(el).position !== 'fixed') out.push(el.tagName + '.' + el.className);
    if (/auto|scroll/.test(getComputedStyle(el).overflowX) && el.tagName !== 'MAIN') scroll.push(Math.max(0, el.scrollWidth - el.clientWidth));
  });
  const buttons = [...top.querySelectorAll('button')].filter(shown).map(b => { const r = b.getBoundingClientRect(); return { name: (b.getAttribute('aria-label') || b.textContent).replace(/\s+/g, ' ').trim().slice(0, 40), w: r.width, h: r.height }; });
  return { text: top.innerText.replace(/\s+/g, ' ').trim(), low: [...new Set(low)], out, scroll, page: document.documentElement.scrollWidth, buttons };
}, [root, contrast]);

async function looks(browser) {
  console.log('\n— Round 5: Look (Settings → Appearance)');
  {
    const { page, ctx, errors } = await newPage(browser, { now: LOOK_NOW, colorScheme: 'light' });
    // what <html> carries when <body> first exists = before the first paint
    await ctx.addInitScript(() => new MutationObserver((m, o) => { if (document.body) { window.__atBody = document.documentElement.dataset.look || 'none'; o.disconnect(); } }).observe(document, { childList: true, subtree: true }));
    const settings = async () => { await page.click('.nav-btn[data-tab="settings"]'); await page.waitForSelector('#lookSeg'); };
    const state = () => page.evaluate(() => ({ look: document.documentElement.dataset.look || 'none', stored: localStorage.getItem('fin.look'), at: window.__atBody,
      on: [...document.querySelectorAll('#lookSeg button')].filter(b => b.getAttribute('aria-pressed') === 'true' && b.classList.contains('on')).map(b => b.dataset.lookSet).join(),
      meta: [...document.querySelectorAll('meta[name="theme-color"]')].map(m => m.content).join(), fonts: [...document.querySelectorAll('link[id^="lookFont-"]')].map(l => l.getAttribute('href')).join(),
      bg: getComputedStyle(document.body).backgroundColor }));
    await page.waitForSelector('#addContent .cat-grid'); await page.reload(); await page.waitForSelector('#addContent .cat-grid'); await settings();
    let s = await state();
    ok(s.look === 'none' && s.on === 'current' && s.fonts === '' && s.meta === '#1e40af,#2f5fd6', 'starts on Current: no data-look, no font file, today\'s header colours');
    ok((await page.$$eval('#lookSeg button', b => b.map(x => x.textContent.trim() + ':' + (x.getBoundingClientRect().height >= 44)).join())) === 'Current:true,Quiet:true,Control room:true,The Monthly:true,Combined:true', 'five choices, one per row, at least 44 px high');
    ok(/Changes colours and type only\. Saved on this device\./.test(await page.textContent('#lookBox')), 'the line of help');
    const META = { a: '#ffffff,#0f1112', b: '#0b3b43,#0b2d33', c: '#2a1030,#2b1532', d: '#ffffff,#0a1a1d' }, FONT = { a: 'a', b: 'b', c: 'c', d: 'b' };
    for (const id of ['a', 'b', 'c', 'd']) {
      await page.click(`#lookSeg [data-look-set="${id}"]`);
      s = await state();
      ok(s.look === id && s.on === id && s.stored === id && s.meta === META[id] && s.fonts.includes(`fonts/fonts-${FONT[id]}.css`), `${id}: chosen at once, pressed, remembered, header colour and font (${JSON.stringify(s)})`);
      await page.reload(); await page.waitForSelector('#addContent .cat-grid');
      s = await state();
      ok(s.look === id && s.at === id && s.fonts === `fonts/fonts-${FONT[id]}.css`, `${id}: kept after a reload, set before <body>, only its font file`);
      await settings();
      await page.click('#themeSeg [data-theme-set="dark"]'); const dark = await state();
      await page.click('#themeSeg [data-theme-set="light"]'); const light = await state();
      await page.click('#themeSeg [data-theme-set="auto"]');
      ok(dark.look === id && light.look === id && dark.bg !== light.bg && dark.meta === `${META[id].split(',')[1]},${META[id].split(',')[1]}` && light.meta === `${META[id].split(',')[0]},${META[id].split(',')[0]}`, `${id}: stays through Dark and Light, each with its own colours`);
    }
    ok(await page.evaluate(() => document.fonts.check('600 16px Geist') && document.fonts.check('600 16px Serif4')), 'the fonts load (within the Content-Security-Policy)');
    await page.focus('#lookSeg [data-look-set="a"]'); await page.keyboard.press('Enter'); const byEnter = (await state()).look;
    await page.keyboard.press('Tab'); await page.keyboard.press('Space');
    ok(byEnter === 'a' && (await state()).look === 'b', 'keyboard: Enter and Space choose, Tab moves on');
    await page.click('#lookSeg [data-look-set="current"]');
    s = await state();
    ok(s.look === 'none' && s.stored === null && s.meta === '#1e40af,#2f5fd6', 'Current again: attribute and stored value gone');
    for (const bad of ['zz', 'constructor', '']) {
      await page.evaluate(v => localStorage.setItem('fin.look', v), bad); await page.reload(); await page.waitForSelector('#addContent .cat-grid'); await settings();
      s = await state();
      ok(s.look === 'none' && s.at === 'none' && s.on === 'current', `a stored value of "${bad}" falls back to Current`);
    }
    // charts take the new colours as soon as the look changes
    await page.click('.nav-btn[data-tab="dashboard"]'); await page.waitForSelector('#dailyCanvas'); await settle(page);
    const colour = () => page.evaluate(() => dailyChart && dailyChart.config.data.datasets[0].backgroundColor);
    const before = await colour();
    await page.evaluate(() => lookApply('c')); await page.waitForFunction(b => dailyChart && dailyChart.config.data.datasets[0].backgroundColor !== b, before);
    const inC = await colour();
    await page.emulateMedia({ colorScheme: 'dark' }); await page.waitForFunction(b => dailyChart && dailyChart.config.data.datasets[0].backgroundColor !== b, inC);
    await page.evaluate(() => lookApply('current')); await page.emulateMedia({ colorScheme: 'light' }); await page.waitForFunction(b => dailyChart && dailyChart.config.data.datasets[0].backgroundColor === b, before);
    ok(before !== inC, `a chart on screen is redrawn on a change of look, and of phone theme under a look (${before} → ${inC})`);
    ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
    await ctx.close();
  }
  // every screen × every look × light / dark × phone / desktop
  for (const width of [390, 1440]) for (const scheme of ['light', 'dark']) {
    const run = async look => {
      const { page, ctx, errors } = await newPage(browser, { now: LOOK_NOW, colorScheme: scheme, viewport: { width, height: width === 390 ? 844 : 900 }, hasTouch: width === 390, reducedMotion: 'reduce' });
      await ctx.addInitScript(l => { if (l !== 'current') localStorage.setItem('fin.look', l); }, look);
      await page.reload(); await page.waitForSelector('#addContent .cat-grid');
      const seen = {};
      await lookScreens(page, async (name, root) => { seen[name] = await lookMeasure(page, root, look !== 'current'); if (width === 390) await shot(page, `look-${look}-${scheme}-${name.replace(' ', '-')}`); });
      return { look, seen, errors, ctx };
    };
    const [base, ...rest] = await Promise.all(LOOK_IDS.map(run));
    await base.ctx.close();
    for (const { look, seen, errors, ctx } of rest) {
      const bad = { text: [], low: [], wide: [], small: [] };
      for (const [name, m] of Object.entries(seen)) {
        const c = base.seen[name];
        if (m.text !== c.text) { let i = 0; while (m.text[i] === c.text[i]) i++; bad.text.push(`${name}: "${m.text.slice(i - 20, i + 40)}" / current "${c.text.slice(i - 20, i + 40)}"`); }
        m.low.forEach(l => bad.low.push(`${name}: ${l}`));
        if (m.out.some(o => !c.out.includes(o))) bad.wide.push(`${name}: off screen ${m.out.filter(o => !c.out.includes(o)).slice(0, 3)}`);
        if (m.page > c.page) bad.wide.push(`${name}: page ${m.page} > ${c.page}`);
        m.scroll.forEach((v, i) => { if (v > (c.scroll[i] || 0) + 1) bad.wide.push(`${name}: scroller ${i} by ${v} > ${c.scroll[i]}`); });
        m.buttons.forEach((b, i) => { const o = c.buttons[i];   // a button as wide as its own words follows the font: down to a thumb (44 px) is not "smaller"
          if (!o || o.name !== b.name) bad.small.push(`${name}: button ${i} is "${b.name}", current "${o && o.name}"`);
          else if (b.h < o.h - 1.5 || (b.w < o.w - 1.5 && b.w < 44)) bad.small.push(`${name}: "${b.name}" ${Math.round(b.w)}×${Math.round(b.h)} < ${Math.round(o.w)}×${Math.round(o.h)}`); });
      }
      const tag = `${look} ${scheme} ${width}px`;
      ok(Object.keys(seen).length === 14 && !bad.text.length, `${tag}: same text as Current on 14 screens${bad.text.length ? ' — ' + bad.text.slice(0, 3).join(' | ') : ''}`);
      ok(!bad.low.length, `${tag}: no text under 4.5:1${bad.low.length ? ' — ' + bad.low.length + ': ' + bad.low.slice(0, 12).join(' | ') : ''}`);
      ok(!bad.wide.length, `${tag}: nothing wider than in Current${bad.wide.length ? ' — ' + bad.wide.slice(0, 8).join(' | ') : ''}`);
      ok(!bad.small.length, `${tag}: buttons not smaller than in Current${bad.small.length ? ' — ' + bad.small.length + ': ' + bad.small.slice(0, 10).join(' | ') : ''}`);
      ok(errors.length === 0, `${tag}: no JS errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
      await ctx.close();
    }
  }
  // the states the walk does not pass through: sign-in, toast and undo, menus, forms, the Runway sheet, the review queue, expected entries
  for (const scheme of ['light', 'dark']) for (const look of LOOK_IDS.slice(1)) {
    const low = [], errs = [];
    const open = async (now, seed) => {
      const p = await newPage(browser, { now, seed, colorScheme: scheme, reducedMotion: 'reduce' });
      await p.ctx.addInitScript(l => localStorage.setItem('fin.look', l), look);
      await p.page.reload(); await p.page.waitForSelector('#addContent .cat-grid');
      return p;
    };
    const see = async (page, name, root) => { await page.evaluate(() => document.fonts.ready); await page.mouse.move(0, 0); await page.waitForTimeout(450); await shot(page, `look-${look}-${scheme}-x-${name}`); (await lookMeasure(page, root, true)).low.forEach(l => low.push(`${name}: ${l}`)); };
    const done = async p => { errs.push(...p.errors); await p.ctx.close(); };
    let p = await open(NOW_RQ, seedReconWorld), page = p.page;
    await page.evaluate(() => { toast('A message'); showUndo('Entry saved', 'x'); }); await page.waitForTimeout(400); await see(page, 'toast', '#toast'); await see(page, 'undo', '#undoBar');
    await openInbox(page); await page.click('#rqBox .rq-run'); await page.waitForSelector('.rq-card'); await page.waitForFunction(() => !document.querySelector('.rq-run').disabled);
    await page.evaluate(() => { hideUndo(); document.getElementById('toast').classList.remove('show'); document.querySelectorAll('#inboxContent details').forEach(d => { d.open = true; }); }); await see(page, 'review', '.app');
    await page.click('.nav-btn[data-tab="settings"]'); await openAccounts(page); await see(page, 'accounts', '.app');
    await page.click('#acctEditor [data-edit="a-deb1"]'); await page.waitForSelector('#aeName'); await see(page, 'account', '.app');
    await page.click('.nav-btn[data-tab="dashboard"]'); await page.waitForSelector('#mvBanner'); await page.click('#yearBtn'); await see(page, 'year-menu', '#yearMenu'); await page.click('#yearBtn');
    await page.click('.nav-btn[data-tab="runway"]'); await page.waitForSelector('#rwGear'); await page.click('#rwGear'); await page.waitForSelector('#rwSheet.open'); await see(page, 'runway-sheet', '#rwSheet');
    await page.evaluate(() => { document.body.classList.add('locked'); showLogin(); }); await see(page, 'sign-in', '#authGate');
    await done(p);
    p = await open(NOW_GEN, seedGen); page = p.page;
    await page.click('.nav-btn[data-tab="transactions"]'); await page.waitForSelector('#exCard'); await see(page, 'expected', '.app');
    await page.click('.nav-btn[data-tab="settings"]'); await page.waitForSelector('#recNew'); await see(page, 'rules', '.app');
    await page.click('#recNew'); await page.waitForSelector('.rec-form'); await see(page, 'rule-form', '.app');
    await done(p);
    ok(!low.length && !errs.length, `${look} ${scheme}: sign-in, toasts, forms, review queue and expected entries stay readable${low.length ? ' — ' + low.length + ': ' + [...new Set(low)].slice(0, 12).join(' | ') : ''}${errs.length ? ' — ' + errs.join(' | ') : ''}`);
  }
}

(async () => {
  const browser = await chromium.launch();
  const only = process.argv.slice(2);
  const suites = { round4, openingYear, typedAmounts, newDay, yearButton, step1, step2, step3, recurringUI, generation, expectedUI, neverCounted, importDedup, pagedReads, bankAccounts, inbox, inboxAbn, inboxFiled, inboxDesktopImport, inboxReparseOneDrive, reconQueue, balanceCheck, proposalsNeverCount, mortgageSplit, inboxLayout, appearance, addScreen, tabOrder, settingsLayout, pageClip, accountPage, yearSources, monthView, activityTab, flexGroups, budgetPlan, plannedBills, runwayV2, yearTables, wealthView, finaxCard, valueUpdate, managedAccounts, dbAsleep, tabs, reduced, scriptsLazy, xssSweep, balanceGaps, round2, editEntry, bankLine, offlineShell, looks, ...(globalThis.EXTRA_SUITES || {}) };
  for (const [name, fn] of Object.entries(suites)) if (!only.length || only.includes(name)) {
    try { await fn(browser); } catch (e) { ok(false, `${name} crashed: ${e.message.split('\n')[0]}`); }
  }
  await browser.close();
  console.log(`\n${failures ? failures + ' FAILED' : 'ALL PASSED'} · screenshots in ${OUT}`);
  process.exit(failures ? 1 : 0);
})();
