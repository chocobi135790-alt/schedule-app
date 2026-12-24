/* 앱처럼 설치했을 때 인터넷이 없어도 열리도록 화면 파일을 저장해 둠 */
const CACHE = 'schedule-v0.62-c13bfac';
const FILES = [
  './', './index.html', './mobile.html', './css/style.css', './css/mobile.css', './css/records.css', './css/aikit.css', './manifest.webmanifest',
  './js/korean.js', './js/parser.js', './js/sync.js', './js/ics.js', './js/records.js', './js/aikit.js', './js/app.js', './js/ai.js', './js/mobile.js',
  './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// 같은 주소의 파일: 저장된 것을 먼저 보여주고, 뒤에서 새 버전을 받아 둠
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const hit = await cache.match(e.request, { ignoreSearch: true });
    const fresh = fetch(e.request).then((res) => {
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    }).catch(() => hit);
    return hit || fresh;
  }));
});
