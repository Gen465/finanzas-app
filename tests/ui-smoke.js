// UI smoke test with SYNTHETIC data. Usage: OUT=<dir> node tests/ui-smoke.js
// Serves a test copy of index.html (SRI attribute removed, CDN scripts replaced
// by stubs) and answers every Supabase REST call from tests/fake-rest.js.
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const { fixtures, createFakeRest } = require('./fake-rest');

const ROOT = path.resolve(__dirname, '..');
const OUT = process.env.OUT || path.join(require('os').tmpdir(), 'finanzas-ui');
fs.mkdirSync(OUT, { recursive: true });
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\s+integrity="[^"]*"/g, '');
const ORIGIN = 'https://app.test';
const STUBS = { 'supabase-js': 'supabase-js.js', 'chart.js': 'chart.js', 'msal-browser': 'msal.js' };

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) failures++; };

// opts.now  = fixed "today" for the page AND the fixtures (deterministic recurring dates)
// opts.seed = (db) => void, adds synthetic rows before the page loads
async function newPage(browser, { now, seed, ...opts } = {}) {
  const rest = createFakeRest(fixtures(now));
  if (seed) seed(rest.db);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, ...opts });
  const page = await ctx.newPage();
  if (now) await ctx.clock.setFixedTime(now);      // context level: survives reloads
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });
  await page.route('**/*', async route => {
    const req = route.request(), url = req.url();
    if (url.includes('/rest/v1/')) {
      const r = rest.handle(req.method(), url, req.postData(), req.headers()['prefer'] || '');
      return route.fulfill({ status: r.status, contentType: 'application/json', body: r.body == null ? '' : JSON.stringify(r.body) });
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
  return { page, ctx, rest, errors };
}
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });
const sheetOpen = page => page.evaluate(() => document.getElementById('sheet').classList.contains('open'));
const settle = page => page.waitForTimeout(700);

async function step1(browser) {
  console.log('\n— Step 1: Add tab, sheet, undo');
  const { page, ctx, rest, errors } = await newPage(browser);
  await page.waitForSelector('#addContent .cat-grid');
  ok(await page.isVisible('#tab-add'), 'Add tab is the home tab');
  const total = await page.textContent('.add-total .val');
  ok(/1\.087,70/.test(total), `month total is EUR expenses only (got "${total.trim()}")`);   // 45,20 + 30 + 12,50 + 600 + 400
  ok(/Pesos: .*350/.test(await page.textContent('.add-total')), 'pesos shown on their own line, not added');
  const names = await page.$$eval('.cat .name', els => els.map(e => e.textContent));
  ok(names[0] === 'Comida Fuera' && names.includes('Super') && names.includes('Mortgage Interest'), 'grid: CAT_GROUPS order first, then other expense categories');
  await shot(page, '1-add-grid');

  // open Super, type 12,5, pick sub-category, save
  await page.click('.cat:has(.name:text-is("Super"))');
  await settle(page);
  ok(await sheetOpen(page), 'tapping a bubble opens the sheet');
  const pre = await page.$eval('#chipsFrom .chip.on', e => e.textContent.trim());
  ok(pre === 'Debit', `account defaults to first debit by sort (got "${pre}")`);
  for (const k of ['1', '2', ',', '5']) await page.click(`.key[data-k="${k}"]`);
  ok((await page.textContent('#amtRow .num')).trim() === '12,5 €', 'keypad builds 12,5 €');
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
  await page.waitForFunction(() => /1\.100,20/.test(document.querySelector('.add-total .val').textContent));
  ok(true, 'grid total updates after save (1.100,20 €)');
  await shot(page, '3-undo-bar');
  await page.click('#undoBar button');
  await page.waitForFunction(() => /1\.087,70/.test(document.querySelector('.add-total .val').textContent));
  ok(rest.log.some(l => l.method === 'DELETE' && l.table === 'transactions' && l.query.includes(post && 'id=eq.')), 'Undo deletes the row; total back to 1.087,70 €');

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
  await page.waitForFunction(() => /2\.500,00/.test(document.querySelector('.add-total .val').textContent));
  ok((await page.$$eval('.cat .name', e => e.map(x => x.textContent))).join() === 'Salario', 'Income shows income categories and total');
  await page.click('.month-step[aria-label="Previous month"]');
  await page.waitForFunction(() => document.querySelector('.month-name').textContent.length > 0);
  ok(/2\.500,00/.test(await page.textContent('.add-total .val')), 'month switcher loads the previous month');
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
  ok((await page.$eval('#chipsFrom .chip.on', e => e.textContent.trim())) === 'Debit', 'From defaults to the last used / first debit account');
  ok(await page.$eval('#chipsTo .chip[data-to="a-deb1"]', e => e.disabled), 'the From account cannot be picked as To');
  for (const k of ['5', '0']) await page.click(`.key[data-k="${k}"]`);
  ok((await page.textContent('#sheetSave')).includes('Pick the To account') && await page.$eval('#sheetSave', b => b.disabled), 'Save asks for the To account');
  await page.click('#chipsTo .chip:has-text("Holiday")');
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
  await page.click('#chipsTo .chip:has-text("Pesos")');
  ok(!!(await page.$('.amt[data-f="amt2"]')), 'different currencies: second amount appears');
  for (const k of ['1', '0', '0']) await page.click(`.key[data-k="${k}"]`);
  await page.click('.amt[data-f="amt2"]');
  for (const k of ['2', '0', '0', '0']) await page.click(`.key[data-k="${k}"]`);
  const amts = await page.$$eval('#amtRow .num', e => e.map(x => x.textContent.trim()));
  ok(amts[0] === '100 €' && /^2\.000 MX\$$/.test(amts[1]), `each amount keeps its own currency (${amts.join(' | ')})`);
  await shot(page, '6-transfer-mxn');
  await page.click('#sheetSave'); await page.waitForSelector('#undoBar.show');
  const p2 = rest.log.filter(l => l.method === 'POST' && l.table === 'transactions').pop().body;
  ok(p2.to_account_id === 'a-mxn' && p2.amount === 100 && p2.amount2 === 2000, 'cross-currency POST carries amount2 = 2000');
  // amount2 optional
  await settle(page);
  await page.click('#xferBtn'); await settle(page);
  await page.click('#chipsTo .chip:has-text("Pesos")');
  await page.click('.key[data-k="9"]'); await page.click('#sheetSave'); await page.waitForSelector('#undoBar.show');
  const p3 = rest.log.filter(l => l.method === 'POST' && l.table === 'transactions').pop().body;
  ok(p3.amount === 9 && !('amount2' in p3), 'amount2 is optional (left out when empty)');
  // switching From to the current To clears To
  await settle(page);
  await page.click('#xferBtn'); await settle(page);
  await page.click('#chipsTo .chip:has-text("Holiday")');
  await page.click('#chipsFrom .chip:has-text("Holiday")');
  ok(!(await page.$('#chipsTo .chip.on')), 'picking the To account as From clears To');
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
  ok(/107\.780/.test(await page.textContent('.hero-value')), 'net worth = EUR accounts only (107.780 €)');
  const totals = await page.$$eval('.ov-card .ov-total', e => e.map(x => x.textContent.trim()));
  ok(/14\.000,00\s+MX\$/.test(totals[totals.length - 1]), `pesos have their own total in MXN (${totals[totals.length - 1]})`);
  ok(/100\.000/.test(await page.textContent('.ov-foot .ov-num')), 'home equity = house − debt (100.000 €)');
  ok(/Debit[\s\S]*Bank A · updated/.test(await page.textContent('.ov-card')), 'rows show short name, institution and last update');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(OUT, '7-overview.png'), fullPage: true });

  await page.click('.nav-btn[data-tab="settings"]');
  await page.waitForSelector('#acctEditor .ae-row');
  ok((await page.$$('#acctEditor .ae-row')).length === 10, 'editor lists every account, archived included');
  await page.click('#acctEditor [data-edit="a-pot"]');
  ok(await page.$eval('#aeName', e => document.activeElement === e && e.value === 'Pot Holiday'), 'tapping an account opens its form inline');
  await page.fill('#aeName', 'Second Debit');
  await page.click('#aeSave');
  ok((await page.textContent('#aeErr')).includes('already has that name'), 'duplicate names are refused');
  await page.fill('#aeName', 'Pot Travel');
  await page.fill('#aeShort', 'Travel');
  await page.fill('#aeSort', '3');
  await page.screenshot({ path: path.join(OUT, '8-editor.png') });
  await page.click('#aeSave');
  await page.waitForFunction(() => !document.querySelector('.ae-form'));
  const patch = rest.log.filter(l => l.method === 'PATCH' && l.table === 'accounts').pop();
  ok(patch && patch.query.includes('id=eq.a-pot') && patch.body.name === 'Pot Travel' && patch.body.short_name === 'Travel'
     && patch.body.sort === 3 && patch.body.type === 'savings' && patch.body.archived === false && !('currency' in patch.body),
     'PATCH accounts sends the edited fields and never currency');
  const cfg = JSON.parse(rest.db.app_settings.find(r => r.key === 'account_config').value);
  ok(cfg.savings.account === 'Pot Travel' && cfg.liquid_pool.includes('Pot Travel') && !cfg.liquid_pool.includes('Pot Holiday'),
     'rename carried into account_config roles and liquid pool');
  // archive Second Debit, then it must be gone from the input chips
  await page.click('#acctEditor [data-edit="a-deb2"]');
  await page.check('#aeArch'); await page.click('#aeSave');
  await page.waitForFunction(() => !document.querySelector('.ae-form'));
  await page.click('.nav-btn[data-tab="add"]'); await page.waitForSelector('#addContent .cat-grid');
  await page.click('.cat:has(.name:text-is("Super"))'); await settle(page);
  const chips = await page.$$eval('#chipsFrom .chip', e => e.map(x => x.textContent.trim()));
  ok(!chips.includes('Second Debit') && chips.includes('Travel'), `archived account leaves the input chips; renamed one shows its short name (${chips.join(', ')})`);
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
  await page.fill('#rcAmt', '45,5');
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
  ok(/45,50/.test(await page.textContent('.rec-amt')), 'amount shown in the account currency (45,50 €)');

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
  ok(/\+1\.000,00\s*MX\$/.test(incRow) && /Until 31 Dic 2099/.test(incRow), `income row: +1.000,00 MX$ and end date (${incRow.replace(/\s+/g, ' ').trim().slice(0, 80)})`);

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
  ok((await page.inputValue('#rcAmt')) === '45,5' && (await page.inputValue('#rcDay')) === '31' && (await page.inputValue('#rcCat')) === 'Super', 'edit form is prefilled');
  await page.fill('#rcAmt', '50');
  await page.click('#rcSave');
  await page.waitForSelector('.rec-row:has-text("50,00")');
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

async function tabs(browser) {
  console.log('\n— Every tab still renders');
  const { page, ctx, errors } = await newPage(browser);
  await page.waitForSelector('#addContent .cat-grid');
  for (const t of ['dashboard', 'transactions', 'budget', 'balances', 'runway', 'mortgage', 'settings', 'add']) {
    await page.click(`.nav-btn[data-tab="${t}"]`);
    await page.waitForTimeout(900);
    const bad = await page.evaluate(t => { const p = document.getElementById('tab-' + t); return p.querySelector('.placeholder h2')?.textContent === 'Error' || !!p.querySelector('.spinner:only-child'); }, t);
    ok(!bad, `${t} tab renders without an error state`);
    await shot(page, 'tab-' + t);
  }
  ok(errors.length === 0, 'no JS errors across tabs' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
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

(async () => {
  const browser = await chromium.launch();
  const only = process.argv.slice(2);
  const suites = { step1, step2, step3, recurringUI, generation, tabs, reduced, ...(globalThis.EXTRA_SUITES || {}) };
  for (const [name, fn] of Object.entries(suites)) if (!only.length || only.includes(name)) {
    try { await fn(browser); } catch (e) { ok(false, `${name} crashed: ${e.message.split('\n')[0]}`); }
  }
  await browser.close();
  console.log(`\n${failures ? failures + ' FAILED' : 'ALL PASSED'} · screenshots in ${OUT}`);
  process.exit(failures ? 1 : 0);
})();
