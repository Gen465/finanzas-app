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

async function newPage(browser, opts = {}) {
  const rest = createFakeRest(fixtures());
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, ...opts });
  const page = await ctx.newPage();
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
  const suites = { step1, step2, tabs, reduced, ...(globalThis.EXTRA_SUITES || {}) };
  for (const [name, fn] of Object.entries(suites)) if (!only.length || only.includes(name)) {
    try { await fn(browser); } catch (e) { ok(false, `${name} crashed: ${e.message.split('\n')[0]}`); }
  }
  await browser.close();
  console.log(`\n${failures ? failures + ' FAILED' : 'ALL PASSED'} · screenshots in ${OUT}`);
  process.exit(failures ? 1 : 0);
})();
