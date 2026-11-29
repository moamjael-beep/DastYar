// ════════════════════════════════════════════════════════════════════
// 🛡️ سرویس ورکر (Service Worker) برنامهٔ «کاوشگر قیمت»
// ════════════════════════════════════════════════════════════════════
//
// 📌 سرویس ورکر چیست؟
//    یک «مغز پنهان» در پس‌زمینهٔ مرورگر که حتی وقتی صفحه بسته است
//    هم کار می‌کند. کارهای مهم این فایل:
//
//    1) ذخیرهٔ آفلاین: وقتی اینترنت قطع است، برنامه از حافظهٔ پنهان
//       (cache) بارگذاری می‌شود و آخرین نتایجِ ذخیره‌شده قابل دیدن است.
//
//    2) آپدیت خودکار: هر بار صفحه باز می‌شود، نسخهٔ تازه از گیت‌هاب
//       چک می‌شود (فایل سبک version.txt ~۵۰ بایت) و اگر نسخه عوض
//       شده باشد، کش به‌روز و صفحه رفرش می‌شود.
//
// 🚨 مهم‌ترین قانون این سرویس‌ورکر (BA-019):
//    در «هیچ» درخواستی که به دامنهٔ دیگری می‌رود (API سایت‌ها و
//    واسطه‌های CORS) مداخله نمی‌کنیم — نه کش می‌کنیم، نه پاسخ دستکاری
//    می‌کنیم. return بدون respondWith = رفتار پیش‌فرض مرورگر (شبکهٔ
//    خالص). این کار جواب‌های جستجو را هرگز «کهنه» نمی‌کند.
// ════════════════════════════════════════════════════════════════════


// ────────────────────────────────────────────────────────────────────
// 📦 بخش ۱: تنظیمات پایه
// ────────────────────────────────────────────────────────────────────
// نام «نسخهٔ حافظهٔ پنهان». هر بار که کد تغییر کرد و در گیت‌هاب گذاشتید،
// این را بالا ببرید تا مرورگر فایل‌های جدید را دوباره دانلود کند.
// 🔧 باید با APP_VERSION در index.html و version.txt هماهنگ بماند (BA-023).
const CACHE_NAME = 'pricescout-cache-v100';

// فهرست «پوستهٔ برنامه» (App Shell) — فقط همین‌ها در کش نصب اولیه می‌آیند.
// ⚠️ عمداً هیچ فایل بیرونی (CDN/فونت) در لیست نیست — برنامه ۱۰۰٪ از
//    حافظهٔ دستگاه بالا می‌آید.
const APP_SHELL = [
  './',                       // صفحهٔ ریشه
  './index.html',             // صفحهٔ اصلی برنامه
  './manifest.json',          // معرفی PWA
  './version.txt'             // رشتهٔ نسخه (~۵۰ بایت — مبنای چک آپدیت)
];


// ────────────────────────────────────────────────────────────────────
// ♻️ بخش ۲: رویداد «نصب» (Install)
// ────────────────────────────────────────────────────────────────────
// فقط یک‌بار اجرا می‌شود: دانلود پوستهٔ برنامه و ذخیره در کش.
// شکست دانلود یک فایل، کل نصب را نمی‌شکند (Promise.allSettled).
self.addEventListener('install', (event) => {
  console.log('[PSW] Installing...');
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.allSettled(
        APP_SHELL.map(async (url) => {
          try {
            const res = await fetch(url, { cache: 'no-store' });
            if (res.ok || res.type === 'opaque') {
              await cache.put(url.startsWith('./') ? new Request(url) : url, res.clone());
            }
          } catch(e) {
            console.warn('[PSW] Cache failed for', url, e);
          }
        })
      );
      // بلافاصله فعال شو — بدون انتظار برای بسته شدن تب‌های دیگر
      await self.skipWaiting();
    })()
  );
});


// ────────────────────────────────────────────────────────────────────
// ♻️ بخش ۳: رویداد «فعال‌سازی» (Activate)
// ────────────────────────────────────────────────────────────────────
// پاک‌سازی کش‌های نسخهٔ قدیمی + به‌دست گرفتن کنترل صفحات باز +
// آپدیت proactive پوسته در پس‌زمینه.
self.addEventListener('activate', (event) => {
  console.log('[PSW] Activating...', CACHE_NAME);
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))
      );
      await self.clients.claim();
      try {
        const clientList = await clients.matchAll({ includeUncontrolled: true });
        clientList.forEach(c => c.postMessage({ type: 'RELOAD_PLEASE', version: CACHE_NAME }));
      } catch(e) { /* نادیده بگیر */ }
      updateAppShellInBackground();
    })()
  );
});

// به‌روزرسانی سبک پوسته — اول فقط version.txt (~۵۰ بایت) چک می‌شود؛
// اگر نسخه فرق داشت، HTML کامل دانلود و کش می‌شود (صرفه‌جویی اینترنت).
async function updateAppShellInBackground() {
  try {
    const cache = await caches.open(CACHE_NAME);

    // گام ۱: نسخهٔ تازه از شبکه
    const versionRes = await fetch('./version.txt?_rc=1', { cache: 'no-store' });
    if (!versionRes || !versionRes.ok) {
      console.log('[PSW] version.txt fetch failed — skipping update');
      return;
    }
    const freshVersion = (await versionRes.text()).trim();

    // گام ۲: نسخهٔ کش‌شده
    const versionReq = new Request('./version.txt');
    const cachedRes = await cache.match(versionReq);
    let cachedVersion = '';
    if (cachedRes) cachedVersion = (await cachedRes.text()).trim();

    // گام ۳: اگر یکسان بود — صرف‌نظر
    if (freshVersion === cachedVersion && cachedVersion !== '') {
      console.log('[PSW] Same version (' + freshVersion + ') — skip');
      return;
    }

    // گام ۴: نسخه فرق داشت — HTML کامل + manifest به‌روزرسانی شود
    console.log('[PSW] New version: ' + freshVersion + ' — updating shell');
    const htmlRes = await fetch('./index.html', { cache: 'no-store' });
    if (htmlRes && htmlRes.ok) {
      await cache.put(new Request('./index.html'), htmlRes);
      const vr2 = await fetch('./version.txt?_rc=1', { cache: 'no-store' });
      if (vr2 && vr2.ok) await cache.put(versionReq, vr2);
      const manRes = await fetch('./manifest.json', { cache: 'no-store' });
      if (manRes && manRes.ok) await cache.put(new Request('./manifest.json'), manRes);

      // به صفحات باز بگو خودشان را رفرش کنند
      const clientList = await clients.matchAll({ includeUncontrolled: true, type: 'window' });
      clientList.forEach(c => c.postMessage({
        type: 'RELOAD_PLEASE',
        version: freshVersion,
        reason: 'new_version_from_github'
      }));
    }
  } catch(e) {
    console.log('[PSW] Background update skipped (offline or error):', e.message);
  }
}


// ────────────────────────────────────────────────────────────────────
// 🌐 بخش ۴: رویداد «fetch» — مدیریت درخواست‌های شبکه
// ────────────────────────────────────────────────────────────────────
// استراتژی:
//   ۱) cross-origin (API سایت‌ها، واسطه‌های CORS) → هیچ مداخله‌ای (BA-019)
//   ۲) HTML هم‌دامنه → «اول کش، سپس به‌روزرسانی پس‌زمینه» (بوت لحظه‌ای)
//   ۳) فایل‌های ثابت هم‌دامنه → «اول کش»
//   ۴) درخواست‌های _rc / vcheck / fresh → همیشه شبکهٔ خالص
self.addEventListener('fetch', (event) => {
  // فقط GET — بقیه دست‌نخورده
  if (event.request.method !== 'GET') return;

  let url;
  try { url = new URL(event.request.url); } catch(e) { return; }

  // درخواست‌های غیر HTTP (file:// و ...) را رد کن
  if (!url.protocol.startsWith('http')) return;

  // 🚨 استثنای مهم ۱: هر درخواست cross-origin بدون مداخله رد می‌شود.
  //    این‌ها همان API سایت‌ها و واسطه‌های CORS برنامه‌اند؛ پاسخ‌شان
  //    باید همیشه «تازه» باشد — نه از کش SW.
  if (url.origin !== self.location.origin) return;

  // استثنای ۲: چک «واقعی» اتصال (_rc) — باید به شبکه برود
  if (url.searchParams.has('_rc')) {
    event.respondWith(
      fetch(event.request).catch(() => new Response('offline', { status: 503, statusText: 'Offline' }))
    );
    return;
  }

  // استثنای ۳: چک نسخه (vcheck / fresh) — شبکهٔ خالص، بدون کش
  if (url.searchParams.has('vcheck') || url.searchParams.has('fresh')) {
    event.respondWith(
      fetch(event.request, { cache: 'no-store' })
        .then(res => {
          if (res && res.ok) {
            const cleanUrl = new Request(url.pathname);
            const resClone = res.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(cleanUrl, resClone)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(event.request).then(c => c || new Response('offline', { status: 503 })))
    );
    return;
  }

  // تشخیص HTML در برابر فایل ثابت
  const acceptHeader = event.request.headers.get('accept') || '';
  const isHTMLRequest =
    event.request.mode === 'navigate' ||
    acceptHeader.includes('text/html') ||
    url.pathname.endsWith('.html') ||
    url.pathname === '/' ||
    url.pathname.endsWith('/');

  if (isHTMLRequest) {
    // ─── HTML: stale-while-revalidate — بوت لحظه‌ای از کش + آپدیت پس‌زمینه
    event.respondWith(
      (async () => {
        const cached = await caches.match(event.request);
        if (cached) {
          event.waitUntil(updateAppShellInBackground());
          return cached;
        }
        try {
          const res = await fetch(event.request, { cache: 'no-cache' });
          if (res && (res.ok || res.type === 'opaque')) {
            const resClone = res.clone();
            const cache = await caches.open(CACHE_NAME);
            await cache.put(event.request, resClone);
          }
          return res;
        } catch(e) {
          return new Response(
            '<!DOCTYPE html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>آفلاین</title></head>' +
            '<body style="font-family:Tahoma;direction:rtl;text-align:center;padding:50px;">' +
            '<h2>این صفحه آفلاین است</h2>' +
            '<p>برای دسترسی به این صفحه، ابتدا یک‌بار در حالت آنلاین باز کنید تا کش شود.</p>' +
            '<p><a href="./index.html">صفحهٔ اصلی کاوشگر قیمت</a></p>' +
            '</body></html>',
            { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
          );
        }
      })()
    );
  } else {
    // ─── فایل ثابت هم‌دامنه: اول کش، بعد شبکه
    event.respondWith(
      (async () => {
        const cached = await caches.match(event.request);
        if (cached) return cached;
        try {
          const res = await fetch(event.request);
          if (res.ok) {
            const resClone = res.clone();
            const cache = await caches.open(CACHE_NAME);
            await cache.put(event.request, resClone);
          }
          return res;
        } catch(e) {
          return new Response('', { status: 504, statusText: 'Offline' });
        }
      })()
    );
  }
});


// ────────────────────────────────────────────────────────────────────
// 📨 بخش ۵: پیام‌های صفحه و آینده
// ────────────────────────────────────────────────────────────────────
// در حال حاضر فقط دو پیام لازم است؛ بقیه برای آینده آماده‌اند.
self.addEventListener('message', (event) => {
  console.log('[PSW] Message:', event.data);
  if (!event.data) return;
  switch (event.data.type) {
    // «الان فعال شو» — وقتی نسخهٔ جدیدی منتظر فعال‌سازی است
    case 'SKIP_WAITING':
      self.skipWaiting();
      break;

    // «کش را به‌روزرسانی کن» — best-effort، اگر آفلاین باشد نادیده گرفته می‌شود
    case 'UPDATE_CACHE':
      event.waitUntil(updateAppShellInBackground());
      break;

    // «تمام کش‌ها را پاک کن»
    case 'CLEAR_CACHE':
      event.waitUntil(
        (async () => {
          const keys = await caches.keys();
          await Promise.all(keys.map(k => caches.delete(k)));
          const clientList = await clients.matchAll({ includeUncontrolled: true });
          clientList.forEach(c => c.postMessage({ type: 'CACHE_CLEARED' }));
        })()
      );
      break;
  }
});
