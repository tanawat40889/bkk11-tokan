// แคชเฉพาะไฟล์ของเว็บเอง ข้อมูลสมาชิก (Supabase คนละ origin) ไม่ถูกแคช
// network-first: ออนไลน์ได้ไฟล์ล่าสุดเสมอ แคชใช้ตอนออฟไลน์เท่านั้น
const CACHE = 'tokan-shell-v1'; // cache storage ใช้ร่วมกันทั้ง origin จึงลบเฉพาะที่ขึ้นต้น tokan-
const SHELL = [
  './', 'style.css', 'form1050.css', 'loader.js', 'qrcode.js', 'forms-spec.js', 'signature.js', 'form1050.js', 'xlsx.js', 'app.js',
  'manifest.webmanifest', 'assets/loader-icon.png', 'assets/bkk11-logo.png', 'assets/logo-512.png', 'assets/favicon-64.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('tokan-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || !url.href.startsWith(self.registration.scope)) return;
  const key = url.origin + url.pathname; // ตัด query (เช่น ?m=รหัสสมาชิก) ไม่ให้ค้างในแคช
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(e.request, { cache: 'no-cache' });
      if (res.ok) e.waitUntil(cache.put(key, res.clone()));
      return res;
    } catch (err) {
      const hit = await cache.match(key);
      if (hit) return hit;
      throw err;
    }
  })());
});
