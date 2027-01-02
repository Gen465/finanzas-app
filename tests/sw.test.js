// Unit tests for the offline worker's routing (sw.js). Usage: node tests/sw.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.resolve(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'sw.js'), 'utf8'), html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const mod = { exports: {} };
new Function('module', 'self', 'caches', src)(mod, undefined, {});   // no listeners without a real worker scope
const { swRoute, CDN, SHELL, FONTS, CACHE } = mod.exports;
let failed = 0, passed = 0;
const t = (name, fn) => { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); } };
const eq = assert.strictEqual;
const S = 'https://owner.github.io/finanzas-app/';
const r = (url, m = 'GET', mode = 'no-cors') => swRoute(url, m, mode, S);
t('a navigation to another page in the scope is not the app (never stored as index.html)', () => { eq(r(S + 'docs/review.md', 'GET', 'navigate'), 'pass'); eq(r(S + 'sw.js', 'GET', 'navigate'), 'pass'); });
t('page: navigation, scope root and index.html', () => { eq(r(S, 'GET', 'navigate'), 'page'); eq(r(S + 'index.html'), 'page'); eq(r(S + 'index.html?x=1'), 'page'); });
t('shell: manifest and icons', () => { for (const f of ['manifest.json', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png']) eq(r(S + f), 'shell', f); });
t('cdn: each pinned jsDelivr URL', () => { CDN.forEach(u => eq(r(u), 'cdn', u)); });
t('cdn: another version or file of the same library is not cached', () => { eq(r('https://cdn.jsdelivr.net/npm/chart.js@4.5.0/dist/chart.umd.js'), 'pass'); eq(r(CDN[0] + '?v=2'), 'pass'); });
t('pass: Supabase REST, auth, storage, realtime', () => {
  for (const u of ['https://abc.supabase.co/rest/v1/transactions?select=*', 'https://abc.supabase.co/auth/v1/token?grant_type=refresh_token', 'https://abc.supabase.co/storage/v1/object/x', 'https://abc.supabase.co/realtime/v1/websocket']) eq(r(u), 'pass', u);
});
t('pass: Microsoft Graph, login, OneDrive', () => { for (const u of ['https://graph.microsoft.com/v1.0/me/drive', 'https://login.microsoftonline.com/common/oauth2/v2.0/token', 'https://x.sharepoint.com/f', 'https://onedrive.live.com/x']) eq(r(u), 'pass', u); });
t('pass: any non-GET, even on the page or the CDN', () => { for (const m of ['POST', 'PATCH', 'DELETE', 'PUT', 'HEAD']) { eq(r(S + 'index.html', m), 'pass'); eq(r(CDN[0], m), 'pass'); eq(r('https://abc.supabase.co/rest/v1/transactions', m), 'pass'); } });
t('pass: other same-origin files and other origins', () => { eq(r(S + 'PLAN.md'), 'pass'); eq(r(S + 'tests/ui-smoke.js'), 'pass'); eq(r('https://example.com/index.html'), 'pass'); eq(r('not a url'), 'pass'); });
t('every jsDelivr URL used in index.html is in the CDN list', () => {
  const used = [...new Set(html.match(/https:\/\/cdn\.jsdelivr\.net\/npm\/[^"'\s;]+/g))];
  assert(used.length >= 4, 'found ' + used.length);
  used.forEach(u => assert(CDN.includes(u), 'missing in sw.js: ' + u));
  CDN.forEach(u => assert(used.includes(u), 'in sw.js but not used by index.html: ' + u));
});
t('cache name is versioned', () => assert(/^fin-shell-v\d+$/.test(CACHE)));
t('font: the three look fonts, cache first on first use, never at install', () => {
  for (const f of ['fonts/fonts-a.css', 'fonts/fonts-b.css', 'fonts/fonts-c.css']) { eq(r(S + f), 'font', f); assert(!SHELL.includes(f), 'precached: ' + f); }
  eq(r(S + 'fonts/fonts-a.css?v=2'), 'pass'); eq(r(S + 'fonts/other.css'), 'pass'); eq(r(S + 'fonts/fonts-a.css', 'POST'), 'pass');
});
t('font: the list matches the files in fonts/ and what index.html asks for; data URIs only', () => {
  assert.deepStrictEqual(fs.readdirSync(path.join(root, 'fonts')).sort(), FONTS.map(f => f.slice(6)).sort());
  assert(html.includes("'fonts/fonts-' + f + '.css'"));
  for (const id of ['a', 'b', 'c']) assert(html.includes(`font: '${id}'`), 'no look asks for font ' + id);
  FONTS.forEach(f => assert(!/url\((?!data:)/.test(fs.readFileSync(path.join(root, f), 'utf8')), 'outside url in ' + f));
});
t('the cache was bumped for the looks', () => assert(+CACHE.split('-v')[1] >= 2));
console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
