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
  ok(await page.$eval('#exCard .ex-row', e => getComputedStyle(e).borderLeftStyle === 'dashed'), 'expected rows are visually muted (dashed)');
  ok(/not counted until confirmed/.test(await page.textContent('#exCard .ex-head')), 'the card says they are not counted');
  ok(/1\.088/.test(await kpi('Expenses')) && /9 transactions/.test(await page.textContent('#txContent')), 'KPIs and the transaction count ignore expected entries (1.088 € spent, 9 transactions)');
  const banner = await page.textContent('.ex-else');
  ok(/Ene-27 · 1/.test(banner) && /Mar-27 · 4/.test(banner) && !/Feb-27/.test(banner), `other months with expected entries are linked (${banner.replace(/\s+/g, ' ').trim()})`);
  ok((await page.$$eval('button[title$="expected"]', e => e.map(b => b.textContent.trim()))).some(t => t.startsWith('Ene-27')), 'the month stripe marks earlier months that have expected entries');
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
  ok((await page.textContent('#amtRow .num')).trim() === '12,5 €' && await page.$eval('#amtRow .num', e => e.classList.contains('sel')), 'amount is prefilled (12,5 €) and marked as replaceable');
  ok((await page.textContent('#sheetSave')).replace(/\u00a0/g, ' ').trim() === 'Confirm 12,50 €', 'primary button reads Confirm 12,50 €');
  ok(/Due 15 Feb/.test(await page.textContent('#chipsDate')) && await page.$eval('#chipsDate .chip.on', e => /Due/.test(e.textContent)), 'the scheduled date is preselected as a "Due" chip');
  await shot(page, '13-confirm-sheet');
  await page.keyboard.press('Escape'); await settle(page);
  ok(!(await sheetOpen(page)) && patches(mark).length === 0 && row('r-week', '2027-02-15').status === 'expected', 'closing the sheet leaves the entry expected');

  // Confirm with an edited amount and date
  await page.click(`[data-confirm="${wkId}"]`); await settle(page);
  for (const k of ['1', '5', ',', '7', '5']) await page.click(`.key[data-k="${k}"]`);
  ok((await page.textContent('#amtRow .num')).trim() === '15,75 €', 'the first key replaces the prefilled amount');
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
  await page.waitForFunction(() => /1\.103/.test(document.querySelector('.kpi-row').textContent));
  ok(/10 transactions/.test(await page.textContent('#txContent')), 'now it counts: Expenses 1.103 €, 10 transactions');
  ok(/Confirmed 15,75/.test(await page.textContent('#undoBar span')), 'undo bar says Confirmed 15,75 €');

  // Undo the confirm → back to expected, original values
  await page.click('#undoBar button');
  ok(await until(async () => (await exRows()).length === 6), 'Undo returns it to the Expected card');
  const u = rest.db.transactions.find(t => t.id === wkId);
  ok(u.status === 'expected' && u.date === '2027-02-15' && u.amount === 12.5, 'original date and amount restored');
  ok(/1\.088/.test(await kpi('Expenses')), 'and the totals drop back (1.088 €)');

  // Confirm again for good, then check the Add tab counts it
  await page.click(`[data-confirm="${wkId}"]`); await settle(page);
  for (const k of ['1', '5', ',', '7', '5']) await page.click(`.key[data-k="${k}"]`);
  await page.click('#chipsDate .chip:text-is("Yesterday")'); await page.click('#sheetSave'); await page.waitForSelector('#undoBar.show');
  await page.click('.nav-btn[data-tab="add"]');
  await page.waitForFunction(() => /1\.103,45/.test(document.querySelector('.add-total .val').textContent));
  ok(true, 'Add tab: month total 1.103,45 € = confirmed only, plus the one just confirmed');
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
      out[t + ':charts'] = await x.page.evaluate(() => JSON.stringify([monthChart, nwChart, cumChart, dailyChart, runwayChart, rwActualChart, wealthChart1, wealthChart2]
        .map(c => c ? c.config.data : null)));
    }
    return out;
  };
  const a = await snap(A), b = await snap(B);
  for (const t of ['add', 'dashboard', 'budget', 'balances', 'runway', 'mortgage'])      // budget reads budget_targets only
    ok(a[t] === b[t] && a[t].length > 40, `${t}: identical text with and without expected entries (${a[t].length} chars)` + (a[t] === b[t] ? '' : `\n   A: ${a[t].slice(0, 300)}\n   B: ${b[t].slice(0, 300)}`));
  for (const t of ['dashboard', 'runway', 'balances']) ok(a[t + ':charts'] === b[t + ':charts'], `${t}: identical chart data`);
  // Activity: totals identical, only the Expected card differs
  const act = async x => { await x.page.click('.nav-btn[data-tab="transactions"]'); await x.page.waitForTimeout(900);
    return x.page.evaluate(() => ({ kpi: document.querySelector('.kpi-row').innerText.replace(/\s+/g, ' '), n: (document.querySelector('#txContent').innerText.match(/(\d+) transactions/i) || [])[1] })); };
  const ta = await act(A), tb = await act(B);
  ok(ta.kpi === tb.kpi && ta.n === tb.n && ta.n === '9', `Activity totals identical (${ta.kpi}; ${ta.n} transactions)`);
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

async function bankAccounts(browser) {
  console.log('\n— Settings → Bank accounts');
  const { page, ctx, rest, errors } = await newPage(browser);
  const logs = [];
  page.on('console', m => logs.push(m.text()));
  await page.waitForSelector('#addContent .cat-grid');
  await page.click('.nav-btn[data-tab="settings"]');
  await page.waitForSelector('#bankEditor .bk-acct');
  const ids = await page.$$eval('#bankEditor .bk-acct', els => els.map(e => e.dataset.id));
  ok(ids.join() === 'a-deb1,a-deb2,a-card,a-pot,a-brk,a-mxn,a-mxc,a-house,a-mtg', `one row per non-archived account, ordered by sort (${ids.length})`);
  const row = id => `.bk-acct[data-id="${id}"]`;
  const open = async id => { await page.click(`${row(id)} > .ae-row`); await page.waitForSelector(`${row(id)} .bk-panel`); };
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
  await page.click(`${row('a-deb1')} > .ae-row`);
  await open('a-deb2');
  await addIdent('a-deb2', 'iban_suffix', 'test01');
  await page.waitForFunction(sel => /duplicate key/.test(document.querySelector(sel).textContent), `${row('a-deb2')} form[data-form="ident"] [data-err]`);
  ok(/already on Debit/.test(await idErr('a-deb2')) && idents().length === 2, 'duplicate refused: DB error shown, nothing added');
  await page.click(`${row('a-deb2')} > .ae-row`);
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
  await page.click(`${row('a-card')} > .ae-row`);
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
  await setAnchor('a-deb1', '2026-01-01', '1.234,56');
  await page.waitForSelector(`${row('a-deb1')} .bk-bal`);
  ok(anchors().length === 1 && anchors()[0].balance === 1234.56 && anchors()[0].kind === 'opening' && anchors()[0].as_of === '2026-01-01' && anchors()[0].account_id === 'a-deb1', 'EUR opening balance stored (1234.56, kind opening)');
  ok(/1\.234,56\s*€/.test(await page.textContent(`${row('a-deb1')} .bk-bal`)), 'shown with the € symbol');
  await page.click(`${row('a-deb1')} [data-act="anchor-edit"]`);
  await setAnchor('a-deb1', '2026-01-02', '-50,5');
  await page.waitForFunction(() => /-50,50/.test(document.querySelector('.bk-bal')?.textContent || ''));
  ok(anchors().length === 1 && anchors()[0].balance === -50.5 && anchors()[0].as_of === '2026-01-02', 'edit changes date and amount (negative allowed)');
  await page.click(`${row('a-deb1')} [data-act="anchor-del"]`);
  await page.waitForSelector(`${row('a-deb1')} form[data-form="anchor"]`);
  ok(anchors().length === 0, 'opening balance deleted');
  await page.click(`${row('a-deb1')} > .ae-row`);

  // opening balance: MXN, never converted
  await open('a-mxn');
  ok(/MX\$/.test(await page.textContent(`${row('a-mxn')} .bk-sym`)) && /MXN/.test(await page.textContent(`${row('a-mxn')} .bk-panel`)), 'MXN account shows the peso symbol and code');
  await setAnchor('a-mxn', '2026-01-01', '15000,5');
  await page.waitForSelector(`${row('a-mxn')} .bk-bal`);
  ok(anchors().length === 1 && anchors()[0].balance === 15000.5 && anchors()[0].account_id === 'a-mxn', 'MXN opening balance stored as typed (no conversion)');
  ok(/15\.000,50\s*MX\$/.test(await page.textContent(`${row('a-mxn')} .bk-bal`)), 'shown in MXN');
  await page.click(`${row('a-mxn')} [data-act="anchor-edit"]`);
  await setAnchor('a-mxn', '2026-01-03', '16000');
  await page.waitForFunction(() => /16\.000,00/.test(document.querySelector('.bk-bal')?.textContent || ''));
  ok(anchors()[0].balance === 16000 && anchors()[0].as_of === '2026-01-03', 'MXN edit saved');
  await page.click(`${row('a-mxn')} [data-act="anchor-del"]`);
  await page.waitForSelector(`${row('a-mxn')} form[data-form="anchor"]`);
  ok(anchors().length === 0, 'MXN opening balance deleted');
  await shot(page, 'bank-2-opening');

  // learned rules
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
  await page.click('.nav-btn[data-tab="inbox"]');
  await page.waitForSelector('#ibDrop');
  ok(/No files yet/.test(await page.textContent('#ibList')) && await page.isVisible('#ibDrop [data-act="pick"]'), 'Inbox shows the upload area and an empty list');
  const upload = async (name, body, mimeType) => {
    await page.setInputFiles('#ibInput', { name, mimeType, buffer: Buffer.isBuffer(body) ? body : Buffer.from(body) });
    await page.waitForFunction(() => { const b = document.querySelector('#ibDrop [data-act="pick"]'); return b && !b.disabled && document.querySelectorAll('.ib-note').length > 0; });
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
  ok(/1 line without an account/.test(panel) && /U 222-22222/.test(panel) && /no identifier yet/.test(panel) && /Settings → Bank accounts/.test(panel), 'panel lists the account text that needs an identifier');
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
  const suites = { step1, step2, step3, recurringUI, generation, expectedUI, neverCounted, importDedup, bankAccounts, inbox, tabs, reduced, ...(globalThis.EXTRA_SUITES || {}) };
  for (const [name, fn] of Object.entries(suites)) if (!only.length || only.includes(name)) {
    try { await fn(browser); } catch (e) { ok(false, `${name} crashed: ${e.message.split('\n')[0]}`); }
  }
  await browser.close();
  console.log(`\n${failures ? failures + ' FAILED' : 'ALL PASSED'} · screenshots in ${OUT}`);
  process.exit(failures ? 1 : 0);
})();
