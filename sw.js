// Offline shell for the Finanzas PWA. GET only, on an allowlist; everything else is NOT intercepted (the browser does what it does today).
//   page   (./ and index.html only)    : network first, 4 s timeout, then the cached copy
//   shell  (manifest, icons)            : cache first, refreshed in the background
//   font   (fonts/fonts-a|b|c.css)      : cache first, cached the first time a look asks for it (not at install)
//   cdn    (the exact pinned jsDelivr URLs below) : cache first (the page's integrity attribute still checks the bytes)
//   pass   (Supabase, Microsoft, anything else)   : never touched, never cached. Financial data must not land in Cache Storage.
//
// Maintenance:
//  - Bump CACHE whenever the CDN list changes (and keep it equal to the URLs in index.html: tests/sw.test.js checks that).
//  - To retire this worker: ship an sw.js that, on 'activate', deletes all caches (caches.keys -> caches.delete) and calls
//    self.registration.unregister(); browsers pick it up on the next visit.
const CACHE = 'fin-shell-v2';
const SHELL = ['./', 'index.html', 'manifest.json', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];
const FONTS = ['fonts/fonts-a.css', 'fonts/fonts-b.css', 'fonts/fonts-c.css'];   // the looks' fonts, as data URIs
const CDN = [
  'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.js',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.0/dist/umd/supabase.js',
  'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.core.min.js',
  'https://cdn.jsdelivr.net/npm/@azure/msal-browser@2.38.3/lib/msal-browser.min.js'
];
const PRECACHE_CDN = CDN.slice(0, 2);   // always loaded; SheetJS and MSAL are cached when first used
const PAGE_TIMEOUT_MS = 4000;

// url: string, method: 'GET'..., mode: Request.mode. scope: the worker's own base URL (defaults to its location).
function swRoute(url, method, mode, scope) {
  if (method !== 'GET') return 'pass';
  let u; try { u = new URL(url); } catch (e) { return 'pass'; }
  if (CDN.includes(u.origin + u.pathname)) return u.search ? 'pass' : 'cdn';
  const base = new URL(scope || (typeof self !== 'undefined' && self.registration ? self.registration.scope : url));
  if (u.origin !== base.origin) return 'pass';
  const rel = u.pathname.startsWith(base.pathname) ? u.pathname.slice(base.pathname.length) : null;
  if (rel === null) return 'pass';
  if (rel === '' || rel === 'index.html') return 'page';
  if (SHELL.includes(rel)) return 'shell';
  if (FONTS.includes(rel)) return u.search ? 'pass' : 'font';
  return 'pass';   // any other page (e.g. a doc in the repo) is never stored as the app: swPage caches what it gets as index.html
}

async function swPage(req) {
  const cache = await caches.open(CACHE);
  const net = fetch(req).then(res => { if (res.status === 200) cache.put('index.html', res.clone()); return res; });
  const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), PAGE_TIMEOUT_MS));
  try { return await Promise.race([net, timeout]); }
  catch (e) {
    const hit = await cache.match('index.html');
    if (hit) { net.catch(() => {}); return hit; }
    return net;   // nothing cached yet: wait for the network
  }
}
async function swCacheFirst(req, key, refresh) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(key);
  const get = () => fetch(req).then(res => { if (res.ok && (res.type === 'basic' || res.type === 'cors')) cache.put(key, res.clone()); return res; });
  if (hit) { if (refresh) get().catch(() => {}); return hit; }
  return get();
}

if (typeof self !== 'undefined' && self.addEventListener) {
  self.addEventListener('install', e => {
    e.waitUntil((async () => {
      const cache = await caches.open(CACHE);
      await Promise.all([...SHELL.map(p => cache.add(p === './' ? 'index.html' : p).catch(() => {})), ...PRECACHE_CDN.map(u => cache.add(new Request(u, { mode: 'cors', credentials: 'omit' })).catch(() => {}))]);
      await self.skipWaiting();
    })());
  });
  self.addEventListener('activate', e => {
    e.waitUntil((async () => {
      for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
      await self.clients.claim();
    })());
  });
  self.addEventListener('fetch', e => {
    const r = e.request, route = swRoute(r.url, r.method, r.mode);
    if (route === 'pass') return;   // not intercepted
    if (route === 'page') e.respondWith(swPage(r));
    else if (route === 'shell') e.respondWith(swCacheFirst(r, new URL(r.url).pathname.split('/').pop(), true));
    else e.respondWith(swCacheFirst(r, r.url, false));
  });
}
if (typeof module !== 'undefined') module.exports = { swRoute, CDN, SHELL, FONTS, CACHE };
