// House Expenses service worker: offline copy of the page + web push notifications.
// Bump CACHE_NAME together with APP_VERSION in index.html.
const CACHE_NAME = 'house-expenses-v7.89.2';
const APP_SHELL = ['./', 'index.html', 'manifest.json', 'icon-512.png', 'fonts/inter.woff2'];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(APP_SHELL)).catch(() => {}));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => (k !== CACHE_NAME && k !== 'share-in' ? caches.delete(k) : null)));
    // (7.84) The browser starts fetching the page while this worker is still waking up (navigation preload)
    if (self.registration.navigationPreload) { try { await self.registration.navigationPreload.enable(); } catch (err) { /* not offered */ } }
    await self.clients.claim();
  })());
});

// Only this site's own files are handled. The data API, images and CDNs always go straight to the network.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  // Shared into the app from another app (manifest share_target): keep the photos and text for the page, then open it
  if (req.method === 'POST' && new URL(req.url).pathname.endsWith('/share-in')) { e.respondWith(shareIn(req)); return; }
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    // Network first so updates show up straight away; the saved page when offline, or when the network is slow
    // (7.60: no answer within 2.5 s on a weak signal). The download carries on and is kept for next time.
    const net = Promise.resolve(e.preloadResponse).catch(() => null).then((pre) => pre || fetch(req)).then((res) => {
      // only the app's own page is kept as it (not another file opened directly, which would replace it offline)
      if (res.ok && /\/(index\.html)?$/.test(url.pathname) && (res.headers.get('content-type') || '').includes('text/html')) { const copy = res.clone(); return caches.open(CACHE_NAME).then((c) => c.put('index.html', copy)).then(() => res, () => res); }
      return res;
    });
    e.waitUntil(net.catch(() => {}));
    const saved = () => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('index.html'));
    e.respondWith(new Promise((resolve) => {
      let done = false; const give = (r) => { if (!done && r) { done = true; resolve(r); } };
      const slow = setTimeout(() => saved().then(give), 2500);
      net.then((res) => { clearTimeout(slow); give(res); }, () => { clearTimeout(slow); saved().then((hit) => { give(hit); if (!hit) resolve(Response.error()); }); });
    }));
    return;
  }
  // Static files only (the update checker fetches index.html?t=… and must always reach the network)
  if (/\/(manifest\.json|icon-512\.png|fonts\/inter\.woff2)$/.test(url.pathname)) {
    e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req)));
  }
  // The Urdu / Pashto fonts and (7.88) the export makers in lib/: fetched the first time they're needed, then kept for offline
  if (/\/(fonts\/(?!inter\.)[\w-]+\.woff2|lib\/[\w.-]+\.js)$/.test(url.pathname)) {
    e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE_NAME).then((c) => c.put(req, copy)); } return res; })));
  }
});

// (7.84) Installed website (Chrome, Edge): now and then the browser wakes this worker to fetch the newest page, so the
// saved copy is up to date next time it opens without internet. The page asks for it (registerPeriodicRefresh).
self.addEventListener('periodicsync', (e) => {
  if (e.tag !== 'refresh-page') return;
  e.waitUntil((async () => {
    const res = await fetch('index.html', { cache: 'no-store' }).catch(() => null);
    if (res && res.ok && /text\/html/.test(res.headers.get('content-type') || '')) await (await caches.open(CACHE_NAME)).put('index.html', res);
  })());
});

// Notification sent by the Cloudflare Worker when someone else changes something
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
  const title = d.title || 'House Expenses';
  const body = d.body || 'Something changed';
  e.waitUntil((async () => {
    // Open pages refresh their data straight away
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    wins.forEach((w) => w.postMessage({ type: 'push', title, body }));
    // Buttons (7.46): where tapping leads, e.g. "Pay Ali" / "Settle up" on a reminder
    const go = typeof d.go === 'string' && GO_RE.test(d.go) ? d.go : '';
    const actions = (Array.isArray(d.actions) ? d.actions : []).filter((a) => a && typeof a.title === 'string' && typeof a.action === 'string' && GO_RE.test(a.action))
      .slice(0, 2).map((a) => ({ action: a.action, title: a.title.slice(0, 30) }));
    await self.registration.showNotification(title, {
      body,
      icon: 'icon-512.png',
      badge: 'icon-512.png',
      data: { url: self.registration.scope, go },
      actions,
    });
  })());
});

const GO_RE = /^(settle|shopping|notices|calendar|meters|meterphoto|gotit:[^<>"'&\/]{1,40}|pay:[^<>"'&\/]{1,40}|rsvp:[A-Za-z0-9_-]{1,40}(:[01])?|(note|react):[A-Za-z0-9_-]{1,40})$/; // rsvp: Going / Can't go on a new event (7.65); note / 👍 (7.89.1)
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const data = e.notification.data || {};
  // A button goes where it says; tapping the notification itself never pays anyone: a payment reminder opens Settle up
  const tap = GO_RE.test(data.go || '') ? (/^(pay|gotit):/.test(data.go) ? 'settle' : data.go) : '';
  const go = GO_RE.test(e.action || '') ? e.action : tap;
  const base = data.url || self.registration.scope;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (w.url.startsWith(self.registration.scope) && 'focus' in w) { await w.focus(); if (go) w.postMessage({ type: 'go', go }); return; }
    }
    return self.clients.openWindow(go ? new URL('index.html?go=' + encodeURIComponent(go), base).href : base);
  })());
});

// ---- Share target: a receipt photo or a payment message shared from another app. The page (index.html?action=share)
//      picks them up from the 'share-in' cache and opens the add box with them. ----
async function shareIn(req) {
  // A real share comes from the phone's share sheet (no web page behind it). A form on some other website posting
  // here must not be able to fill in the add box.
  const site = req.headers.get('Sec-Fetch-Site');
  if (site && site !== 'none' && site !== 'same-origin') return Response.redirect(new URL('index.html', self.registration.scope).href, 303);
  try {
    const form = await req.formData();
    const files = form.getAll('photos').filter((f) => f && typeof f === 'object' && /^image\//.test(f.type || '')).slice(0, 10);
    await caches.delete('share-in');
    const cache = await caches.open('share-in');
    await Promise.all(files.map((f, i) => cache.put('share-in/file-' + i, new Response(f, { headers: { 'Content-Type': f.type } }))));
    const s = (k) => String(form.get(k) || '').slice(0, 1000);
    await cache.put('share-in/meta', new Response(JSON.stringify({ count: files.length, names: files.map((f) => String(f.name || '').slice(0, 100)), title: s('title'), text: s('text'), url: s('url') }), { headers: { 'Content-Type': 'application/json' } }));
  } catch (err) { /* nothing usable: just open the app */ }
  return Response.redirect(new URL('index.html?action=share', self.registration.scope).href, 303);
}
