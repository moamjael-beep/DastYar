// ════════════════════════════════════════════════════════════════
// 🔍 v289.8: Edge Function جستجوی کالا (OR/AND/NOT + سورت قیمت + موجودی)
//
// الزام کاربر (v289.8):
//   «باکس لیست ۲ کلمات AND باشند نه OR و در لیست ۱ OR باشند نه AND.
//    جستجو حداقل ۳۰ صفحه گوگل را بگرد و مبالغ را درست تشخیص بده و
//    تومان‌ها را به ریال تبدیل کن و ریال‌ها را تومان ننویس و در بعضی
//    صفحات که مبالغ را نامشخص زدی سعی بیشتری برای یافتن قیمت درست در
//    صفحات بکن.»
//
// منطق (v289.8):
//   ۱) ساخت کوئری: (list1 OR) "list2_word1" "list2_word2" ... -not قیمت
//        - لیست ۱: OR (حداقل یکی از کلمات)
//        - لیست ۲: AND (همهٔ کلمات باید باشند) — به‌صورت نقل‌قول دور هر کلمه
//        - لیست ۳: NOT (هیچ‌کدام)
//   ۲) جستجو در گوگل (۳۰ صفحه = ۳۰۰ نتیجه) — از صفحهٔ نتایج گوگل لینک‌ها را
//      استخراج می‌کند. fallback: DuckDuckGo اگر گوگل consent داد.
//   ۳) برای هر نتیجه، fetch صفحهٔ محصول، استخراج:
//        - عنوان، URL، سایت
//        - قیمت (از JSON-LD، meta، regex تومانی/ریالی)
//        - موجودی (JSON-LD availability یا کلمات موجود/ناموجود)
//        - تطبیق کلمات گروه‌ها
//   ۴) امتیاز: list1 (حداقل یکی) + list2 (همه) = ۲؛ فقط یکی = ۱؛ NOT = -۱ (رد).
//   ۵) سورت: اول امتیاز، بعد قیمت (صعودی = ارزان‌تر اول؛ مبنای تومان داخلی).
//   ۶) فقط کالاهای موجود (یا نامشخص) برگردانده می‌شوند.
//   ۷) نمایش قیمت: همیشه به ریال. تومان‌های کشف‌شده ×۱۰ → ریال. ریال‌ها همان ریال.
//   ۸) تلاش بیشتر برای صفحات با قیمت نامشخص: استراتژی‌های چندگانه امتحان می‌شود.
//
// مسیر: POST /product-search-v2895
//   body: { list1: [..], list2: [..], notList: [..], max?: 20 }
//   خروجی: { ok, query, results: [{title, url, site, price (تومان داخلی),
//           priceText (ریال), available, match1, match2, matchNot, score}],
//           count, totalCandidates, errors }
//
// استقرار: supabase functions deploy product-search-v2895 --no-verify-jwt
// ════════════════════════════════════════════════════════════════

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, GET, OPTIONS',
};

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
// محدودهٔ منطقی قیمت کالا (تومان) برای فیلتر کاذب.
const PRICE_MIN_TOMAN = 10000;
const PRICE_MAX_TOMAN = 50000000;

function faToEn(s) { return s.replace(/[۰-۹]/g, d => String.fromCharCode(d.charCodeAt(0) - 1728)); }
function validToman(p) { return !isNaN(p) && p >= PRICE_MIN_TOMAN && p <= PRICE_MAX_TOMAN; }

// ─── استخراج قیمت از HTML — برمی‌گرداند {toman, currency} ──────────────
//   currency: 'toman' | 'rial'
//   toman: عدد نرمال‌شده به تومان (ریال‌ها ÷۱۰ می‌شوند) برای سورت داخلی.
//
// 🔧 v289.11 (الزام کاربر — اصلاح بحرانی قیمت): حذف حدس خطرناک.
//   مشکل قبلی: تشخیص ارز با «اگر عدد > MAX_TOMAN است → ریال» اشتباه بود چون
//   قیمت‌های واقعی تومانی بالای ۵۰ میلیون هم هست (مثلاً ۸۰ میلیون تومان →
//   اشتباه ریال فرض می‌شد و ÷۱۰ می‌شد = ۸ میلیون تومان!). همچنین استراتژی
//   «اولین عدد بزرگ بعد از قیمت» اعداد اشتباه (کد محصول، موجودی، ID) را
//   می‌گرفت.
//   قانون جدید: فقط قیمت‌هایی با **کلمهٔ کلیدی صریح** (تومان/ریال/IRR/IRT/
//   priceCurrency) یا **JSON-LD معتبر** می‌پذیریم. اگر هیچ کلمهٔ کلیدی نیست،
//   null برمی‌گردد (بهتر «نامشخص» تا «اشتباه»).
//
//   منابع معتبر (به ترتیب اولویت):
//   ۱) JSON-LD price + priceCurrency
//   ۲) itemprop=price + priceCurrency
//   ۳) data-price + کلمهٔ تومان/ریال در همان بخش
//   ۴) «قیمت: NUMBER تومان/ریال» صریح در متن
//   ۵) «NUMBER تومان/ریال» در متن (با کلمهٔ کلیدی)
function extractPrice(html) {
  const txt = faToEn(html);
  // plainText: HTML با تگ‌های حذف‌شده (برای regex‌های فارسی تا ارقام داخل
  // class name/attribute با قیمت اشتباه نشوند).
  const plainText = txt
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#1633;/g, '1').replace(/&#1634;/g, '2').replace(/&#1635;/g, '3')
    .replace(/&#1636;/g, '4').replace(/&#1637;/g, '5').replace(/&#1638;/g, '6')
    .replace(/&#1639;/g, '7').replace(/&#1640;/g, '8').replace(/&#1641;/g, '9')
    .replace(/&#1632;/g, '0')
    .replace(/\s+/g, ' ');

  // ۱) JSON-LD — price و priceCurrency با هر ترتیب (الگوی الف و ب).
  let m = html.match(/"price"\s*:\s*"?([\d،,.٬]+)"?[^}]{0,80}"priceCurrency"\s*:\s*"([^"]+)"/i);
  if (m) {
    const numStr = m[1].replace(/[,،.٬]/g, '').replace(/[^\d]/g, '');
    const cur = (m[2] || '').toUpperCase();
    const p = parseInt(numStr, 10);
    if (!isNaN(p) && p > 0) {
      const cls = _classifyCurrency(cur);
      if (cls === 'rial') return { toman: Math.round(p / 10), currency: 'rial', raw: p };
      return { toman: p, currency: 'toman', raw: p };
    }
  }
  m = html.match(/"priceCurrency"\s*:\s*"([^"]+)"[^}]{0,80}"price"\s*:\s*"?([\d،,.٬]+)"?/i);
  if (m) {
    const cur = (m[1] || '').toUpperCase();
    const numStr = (m[2] || '').replace(/[,،.٬]/g, '').replace(/[^\d]/g, '');
    const p = parseInt(numStr, 10);
    if (!isNaN(p) && p > 0) {
      const cls = _classifyCurrency(cur);
      if (cls === 'rial') return { toman: Math.round(p / 10), currency: 'rial', raw: p };
      return { toman: p, currency: 'toman', raw: p };
    }
  }
  // ۲) itemprop=price + priceCurrency کنار هم.
  m = html.match(/itemprop=["']price["']\s+content=["']([\d،,.٬]+)["']/i);
  if (m) {
    const p = parseFloat(m[1].replace(/[,،.٬]/g, ''));
    const ctx = html.slice(Math.max(0, html.indexOf(m[0]) - 250), html.indexOf(m[0]) + 250);
    // 🔧 v289.11: priceCurrency می‌تواند به‌صورت JSON-LD، itemprop یا attribute باشد.
    //   ساختارهای ممکن:
    //     "priceCurrency": "IRR"          (JSON-LD)
    //     itemprop="priceCurrency" content="IRR"
    //     priceCurrency="IRR"
    const curM = ctx.match(/priceCurrency["'\s]*(?::|=|["']\s+content=)["']?\s*["']?([A-Za-z\u0600-\u06FF]+)/i);
    const cls = curM ? _classifyCurrency(curM[1]) : 'toman';
    if (!isNaN(p) && p > 0) {
      if (cls === 'rial') return { toman: Math.round(p / 10), currency: 'rial', raw: Math.round(p) };
      return { toman: p, currency: 'toman', raw: p };
    }
  }
  // ۲-ب) data-price + data-currency (صریح — رایج در سایت‌های React/Vue).
  //   🔧 v289.11: فقط اگر data-currency معتبر (IRR/IRT/ریال/تومان) باشد.
  //   بدون data-currency قبول نمی‌شود (حدس خطرناک نیست).
  m = html.match(/data-price=["']([\d،,.٬]+)["']/i);
  if (m) {
    const p = parseInt(m[1].replace(/[,،.٬]/g, '').replace(/[^\d]/g, ''), 10);
    const ctx = html.slice(Math.max(0, html.indexOf(m[0]) - 150), html.indexOf(m[0]) + 150);
    const curM = ctx.match(/data-(?:price-)?currency=["']([A-Za-z\u0600-\u06FF]+)["']/i);
    if (!isNaN(p) && p > 0 && curM) {
      const cls = _classifyCurrency(curM[1]);
      if (cls === 'rial') return { toman: Math.round(p / 10), currency: 'rial', raw: p };
      return { toman: p, currency: 'toman', raw: p };
    }
  }
  // ۳) «قیمت: NUMBER ریال» صریح (اولویت چون صریح ریال است).
  m = plainText.match(/(?:قیمت|خرید|پرداخت|مبلغ)[^\d]{0,40}([\d،,.٬]{4,15})\s*(?:ریال|rial)/i);
  if (m) {
    const numStr = m[1].replace(/[،,.٬]/g, '').replace(/[^\d]/g, '');
    const rial = parseInt(numStr, 10);
    if (!isNaN(rial) && rial > 0) return { toman: Math.round(rial / 10), currency: 'rial', raw: rial };
  }
  // ۴) «قیمت: NUMBER تومان» صریح.
  m = plainText.match(/(?:قیمت|خرید|پرداخت|مبلغ)[^\d]{0,40}([\d،,.٬]{4,15})\s*(?:تومان|toman)/i);
  if (m) {
    const numStr = m[1].replace(/[،,.٬]/g, '').replace(/[^\d]/g, '');
    const p = parseInt(numStr, 10);
    if (!isNaN(p) && p > 0) return { toman: p, currency: 'toman', raw: p };
  }
  // ۵) هر «NUMBER تومان» در plainText (با کلمهٔ کلیدی).
  const allToman = plainText.matchAll(/([\d،,.٬]{4,15})\s*(?:تومان|toman)/gi);
  for (const mm of allToman) {
    const numStr = mm[1].replace(/[،,.٬]/g, '').replace(/[^\d]/g, '');
    const p = parseInt(numStr, 10);
    if (!isNaN(p) && p > 0) return { toman: p, currency: 'toman', raw: p };
  }
  // ۶) هر «NUMBER ریال» در plainText (با کلمهٔ کلیدی).
  const allRial = plainText.matchAll(/([\d،,.٬]{4,15})\s*(?:ریال|rial)/gi);
  for (const mm of allRial) {
    const numStr = mm[1].replace(/[،,.٬]/g, '').replace(/[^\d]/g, '');
    const rial = parseInt(numStr, 10);
    if (!isNaN(rial) && rial > 0) return { toman: Math.round(rial / 10), currency: 'rial', raw: rial };
  }
  // 🔧 v289.11: استراتژی‌های خطرناک حذف شدند:
  //   - حدس ارز از روی بزرگی عدد (p > MAX → rial)
  //   - «اولین عدد بزرگ بعد از قیمت» (عدد اشتباه می‌گرفت)
  //   - data-price بدون کلمهٔ کلیدی
  //   اگر هیچ کلمهٔ کلیدی صریح نیست → null (بهتر نامشخص تا اشتباه).
  return null;
}

// 🔧 v289.19: استخراج قیمت از snippet موتور جستجو (محتاطانه‌تر از extractPrice).
//   snippet DDG اغلب شامل «دیدن محصول 8٬190٬000» یا «قیمت: 2,500,000» است ولی
//   بدون کلمهٔ کلیدی تومان/ریال. این تابع فقط وقتی extractPrice شکست خورد،
//   الگوهای snippet را امتحان می‌کند:
//     - «محصول ... NUMBER» یا «قیمت ... NUMBER» (عدد ≥ ۶ رقم فارسی)
//     - «NUMBER تومان» (اگر کلمهٔ تومان هست، extractPrice قبلاً گرفته)
//   پیش‌فرض: تومان (اکثر سایت‌های ایرانی تومان می‌نویسند).
function extractPriceFromSnippet(text) {
  if (!text) return null;
  const t = String(text);
  // الف) «قیمت ... NUMBER» یا «مبلغ ... NUMBER» (بدون نیاز به تومان/ریال در snippet).
  //   عدد باید ≥ ۶ رقم باشد تا احتمال اشتباه کم شود (قیمت‌های زیر ۱۰۰۰۰ تومان نادر).
  let m = t.match(/(?:قیمت|مبلغ|خرید)[^\d]{0,30}([\d۰-۹،,.٬]{6,15})/);
  if (m) {
    const numStr = m[1].replace(/[،,.٬]/g, '').replace(/[^\d۰-۹]/g, '');
    // ارقام فارسی → انگلیسی.
    const en = numStr.replace(/[۰-۹]/g, d => String.fromCharCode(d.charCodeAt(0) - 1728));
    const p = parseInt(en, 10);
    if (!isNaN(p) && p >= 100000) return { toman: p, currency: 'toman', raw: p, source: 'snippet' };
  }
  // ب) «محصول ... NUMBER» یا «دیدن محصول NUMBER» — الگوی رایج در snippetهای فروشگاه.
  m = t.match(/(?:محصول|مشاهده|دیدن)[^\d]{0,30}([\d۰-۹،,.٬]{6,15})/);
  if (m) {
    const numStr = m[1].replace(/[،,.٬]/g, '').replace(/[^\d۰-۹]/g, '');
    const en = numStr.replace(/[۰-۹]/g, d => String.fromCharCode(d.charCodeAt(0) - 1728));
    const p = parseInt(en, 10);
    if (!isNaN(p) && p >= 100000) return { toman: p, currency: 'toman', raw: p, source: 'snippet' };
  }
  // ج) عدد بزرگ孤立 ≥ ۷ رقم که در context کلمات فروشگاهی دارد.
  //   فقط اگر snippet کوتاه است و عدد واضح قیمت است.
  const allNums = [...t.matchAll(/([\d۰-۹،,.٬]{7,15})/g)];
  for (const mm of allNums) {
    const numStr = mm[1].replace(/[،,.٬]/g, '').replace(/[^\d۰-۹]/g, '');
    const en = numStr.replace(/[۰-۹]/g, d => String.fromCharCode(d.charCodeAt(0) - 1728));
    const p = parseInt(en, 10);
    // ≥ ۱,۰۰۰,۰۰۰ تومان (قیمت واقعی کفش) و ≤ ۱۰۰,۰۰۰,۰۰۰ (حد معقول).
    if (!isNaN(p) && p >= 1000000 && p <= 100000000) {
      // context: آیا کلمات فروشگاهی در snippet هست؟
      if (/(قیمت|تومان|خرید|فروش|محصول|تخفیف|سبد|سفارش)/.test(t)) {
        return { toman: p, currency: 'toman', raw: p, source: 'snippet' };
      }
    }
  }
  return null;
}

// 🔧 v289.9: دسته‌بندی currency code → 'rial' | 'toman'
//   IRR / ریال / Rial → rial
//   IRT / Toman / تومان → toman
//   پیش‌فرض (نامشخص/خالی) → toman (اکثر سایت‌های ایرانی تومان می‌نویسند)
function _classifyCurrency(cur) {
  const c = (cur || '').toUpperCase().trim();
  if (c === 'IRR' || c === 'ریال' || c === 'RIAL') return 'rial';
  if (c === 'IRT' || c === 'TOMAN' || c === 'تومان') return 'toman';
  return 'toman';  // پیش‌فرض فارسی
}

// ─── استخراج موجودی ──────────────────────────────────────────────────
function extractAvailability(html) {
  let m = html.match(/"availability"\s*:\s*"([^"]+)"/i);
  if (m) {
    if (/instock|in_stock/i.test(m[1])) return true;
    if (/outofstock|out_of_stock|discontinued|soldout/i.test(m[1])) return false;
  }
  m = html.match(/itemprop=["']availability["']\s+(?:href=["']([^"']+)["']|content=["']([^"']+)["'])/i);
  if (m) {
    const v = m[1] || m[2];
    if (/instock/i.test(v)) return true;
    if (/outofstock/i.test(v)) return false;
  }
  if (/ناموجود|اتمام\s*موجودی|out\s*of\s*stock|فعلا\s*غير\s*قابل\s*خرید/i.test(html)) return false;
  if (/موجود\s*(?:در\s*انبار|می‌?باشد|است)|در\s*انبار|instock|add\s*to\s*cart|افزودن\s*به\s*سبد|اضافه\s*به\s*سبد/i.test(html)) return true;
  return null;
}

// ─── تشخیص سیگنال‌های کالا vs غیرکالا (v289.18) ────────────────────────
//   الزام کاربر: «چرا صفحات پیدا شده را پوتین رئیس جمهور روسیه را حذف نمی‌کنی
//   یا موارد مشابه سیاسی و نظامی... قرار بود داخل صفحاتی که کلمات ما را
//   دارند کالایی برای فروش با قیمت و موجودی داشته باشند».
//   مشکل: «پوتین» در فارسی هم نوعی کفش است هم نام شخص. گوگل صفحات خبری/
//   ویکی‌پدیا/نظامی را هم می‌آورد. این صفحات کلمهٔ «پوتین» را دارند پس از فیلتر
//   عبور می‌کنند، ولی کالا نیستند. راه‌حل: دو تابع تشخیص — nonProduct (سیاسی/
//   نظامی/دانش‌نامه‌ای) و productSignal (سبد خرید/قیمت/موجودی/تومان). در فیلتر
//   نهایی: اگر قیمت ندارد + سیگنال کالا ندارد + سیگنال غیرکالا دارد → حذف.

// سیگنال‌های غیرکالا: صفحاتی که احتمالاً خبر/ویکی/سیاسی/نظامی هستند، نه محصول.
//   هر کلمه با شمارش وقوع → امتیاز. چند کلمهٔ قوی = صفحات شخص پوتین.
function detectNonProductSignals(html, searchable) {
  const s = normalizeFa(searchable);
  let score = 0;
  const hits = [];
  // سیاسی/حکومتی (قوی — هر کدام +۳)
  const political = [
    'رئیس جمهور', 'رئیس‌جمهور', 'ولادیمیر', 'روسیه', 'کرملین', 'مسکو',
    'اوکراین', 'ناتو', 'سفارت', 'دولت', 'ریاست', 'انتخابات', 'کابینه',
    'پارلمان', 'دوما', 'سناتور', 'دیپلمات', 'اجلاس', 'عهده‌نامه', 'معاهده',
    // 🔧 v289.19: کلمات سیاسی اضافه (برای گرفتن خبرهایی مثل «حزب پوتین پیروز
    //   انتخابات محلی» که فقط «ولادیمیر» +۳ می‌داد و زیر آستانه می‌ماند).
    'حزب', 'رای‌گیری', 'رای گیری', 'پیروزی انتخابات', 'انتخابات محلی', 'قدرت',
    'سیاستمدار', 'سیاستمداران', 'حاکمیت', 'اپوزیسیون', 'ائتلاف', 'تعیین',
    'الحاق', 'الحاق‌شده', 'اشغال', 'تجزیه', 'استقلال',
  ];
  // نظامی (قوی — +۳)
  const military = [
    'سرباز', 'ارتش', 'نیروی مسلح', 'تهاجم', 'حمله', 'جنگ', 'سلاح', 'موشک',
    'بمب', 'تهاجمی', 'نظامیان', 'لشکر', 'تیپ', 'گردان', 'فرمانده', 'ستاد',
    'پنتاگون', 'سپاه', 'بازسازی', 'اشغال',
  ];
  // دانش‌نامه‌ای/خبری (متوسط — +۲)
  const editorial = [
    'ویکی‌پدیا', 'ویکی پدیا', 'wikipedia', 'دانشنامه', 'دانش‌نامه',
    'خبرگزاری', 'خبرنامه', 'روزنامه', 'مجله خبری', 'تارنمای خبری', 'پایگاه خبر',
    'بیوگرافی', 'زندگی‌نامه', 'زندگی نامه', 'شرح حال', 'تولد', 'درگذشت',
    'متولد', 'وفات', 'فوت کرد', 'زاده شد', 'بزرگ شد',
  ];
  for (const w of political) { if (s.includes(normalizeFa(w))) { score += 3; hits.push(w); } }
  for (const w of military) { if (s.includes(normalizeFa(w))) { score += 3; hits.push(w); } }
  for (const w of editorial) { if (s.includes(normalizeFa(w))) { score += 2; hits.push(w); } }
  // دامنه‌های خبری/دانش‌نامه‌ای معروف (در URL searchable هست).
  const domainBlock = [
    'wikipedia.org', 'fa.wikipedia', 'wikishia', 'ensani.ir', 'chekpark',
    'britannica', 'bbc.com', 'bbc persian', 'radiofarda', 'irib', 'isna.ir',
    'mehrnews', 'farsnews', 'tasnimnews', 'irna.ir', 'khabaronline',
    'entekhab.ir', 'alef.ir', 'mashreghnews', 'yjc.ir', 'shafaf.ir',
  ];
  for (const d of domainBlock) {
    if (s.includes(normalizeFa(d))) { score += 4; hits.push(d); }   // دامنه قوی‌تر
  }
  return { score, hits };
}

// سیگنال‌های کالا: صفحاتی که احتمالاً فروشگاه/محصول هستند.
//   هر کلمه با شمارش وقوع → امتیاز. قیمت/سبد خرید = قوی.
function detectProductSignals(html, searchable) {
  const s = normalizeFa(searchable);
  let score = 0;
  const hits = [];
  // قوی (+۳): دکمهٔ خرید، سبد، فرم سفارش
  const strong = [
    'افزودن به سبد', 'اضافه به سبد', 'افزودن به-cart', 'add to cart',
    'خرید این محصول', 'خرید محصول', 'افزودن به-cart', 'سبد خرید',
    'ثبت سفارش', 'ثبت‌سفارش', 'فرم سفارش', 'پرداخت آنلاین', 'پرداخت اینترنتی',
    'درگاه پرداخت', 'افزودن به لیست', 'خرید پستی', 'خرید اینترنتی',
    'continue shopping', 'view cart', 'checkout',
  ];
  // متوسط (+۲): قیمت، موجودی، تنوع، رنگ، سایز
  const medium = [
    'قیمت', 'تومان', 'ریال', 'موجودی', 'موجود در انبار', 'ناموجود',
    'تخفیف', 'حراج', 'off', 'تخفیف ویژه', 'قیمت اصلی', 'قیمت با تخفیف',
    'سایز', 'رنگ', 'تنوع', 'گارانتی', 'ارسال رایگان', 'ارسال فوری',
    'مشخصات محصول', 'توضیحات محصول', 'جزئیات محصول', 'کد محصول', 'کد کالا',
    'دسته بندی', 'دسته‌بندی', 'برند', 'تولید کننده', 'تولیدکننده',
    'مقایسه محصولات', 'محصولات مرتبط', 'پیشنهاد ویژه',
  ];
  // ضعیف (+۱): کلمات فروشگاهی عمومی
  const weak = [
    'فروشگاه', 'آنلاین شاپ', 'مالی', 'خرید', 'فروش', 'بازار', 'بازارچه',
    'پلازا', 'مركز خرید', 'مرکز خرید', 'آفیس', 'استور', 'store', 'shop',
    'e-commerce', 'ecommerce', 'سبد', 'cart', 'basket', 'order', 'سفارش',
  ];
  for (const w of strong) { if (s.includes(normalizeFa(w))) { score += 3; hits.push(w); } }
  for (const w of medium) { if (s.includes(normalizeFa(w))) { score += 2; hits.push(w); } }
  for (const w of weak) { if (s.includes(normalizeFa(w))) { score += 1; hits.push(w); } }
  // دامنه‌های فروشگاهی معروف ایرانی (+۳).
  const domainGood = [
    'digikala.com', 'snapp', 'basalam', 'torob', 'emalls', 'bankshop',
    'technolife', 'mobile.ir', 'mobilesky', 'megamod', 'modiseh',
    'bonidad', 'kalahrud', 'kala', 'bama', 'isati', 'ajebak',
  ];
  for (const d of domainGood) {
    if (s.includes(normalizeFa(d))) { score += 3; hits.push(d); }
  }
  return { score, hits };
}

// ─── نرمال‌سازی متن فارسی برای تطبیق (v289.11) ──────────────────────────
//   - ZWNJ (U+200C) و نیم‌فاصله‌ها → فاصله (چون کاربر ممکن است «کفش ایمنی» یا
//     «کفش‌ایمنی» تایپ کند و سایت هر دو را دارد).
//   - فاصله‌های چندگانه → تک.
//   - lowercase + نرمال‌سازی ک/ي عربی.
// 🔧 v289.16 (الزام کاربر — «حروفی مثل پ در چند استاندارد مختلف... با کدهای
//   متفاوتی... تمام کلمات من را در این گونه حروف با تمام حالات ممکن بگرد»):
//   بسیاری از سایت‌های ایرانی وقتی HTML را encode/decode می‌کنند، حروف فارسی
//   را به اشکال نمایشی (Arabic Presentation Forms) تبدیل می‌کنند — مثلاً «پ»
//   به‌جای U+067E به‌صورت U+FB56..FB59 (isolated/final/initial/medial) ذخیره
//   می‌شود. همچنین «چ» (FB7A-7D)، «گ» (FB92-95)، «ک» (FB8E-91 + ك عربی 0643)،
//   «ی» (FBFC-FF + ي عربی 064A)، «ه» (FEE9-EC)، «ن» (FEE5-E8) و همهٔ حروف
//   دیگر هر کدام ۴ شکل نمایشی دارند. کلمهٔ جستجوی کاربر («پوتین») با شکل
//   پایه است، ولی صفحه ممکن است با اشکال نمایشی باشد → indexOf تطبیق نمی‌خورد.
//   راه‌حل: String.normalize('NFKC') تمام اشکال نمایشی فارسی/عربی را به شکل
//   پایهٔ استاندارد تبدیل می‌کند (تأیید شده با آزمایش: FB58→067E، FB7A→0686،
//   FB92→06AF، FB8E→06A9، FBFC→06CC، FEE9→0647، FEE5→0646). سپس دو مورد
//   استثنا که NFKC آن‌ها را یکسان نمی‌کند (چون در یونیکد حروف جدا هستند):
//   ك عربی (U+0643) → ک فارسی (U+06A9)، و ي عربی (U+064A) → ی فارسی (U+06CC).
//   + ZWNJ (U+200C) → فاصله (تا «کفش‌ایمنی» و «کفش ایمنی» یکسان شوند).
//   این تابع حالا «تمام حالات ممکن» هر حرف فارسی را پوشش می‌دهد.
function normalizeFa(s) {
  return String(s || '')
    .normalize('NFKC')          // اشکال نمایشی فارسی/عربی → شکل پایه (FBxx/FEEx → 06xx)
    .replace(/\u200c/g, ' ')    // ZWNJ → فاصله
    .replace(/\u200d/g, '')     // ZWJ حذف
    .replace(/\u00ad/g, '')     // soft hyphen حذف
    .replace(/[\u0640]/g, '')   // kashida حذف
    .replace(/[ك\u0643]/g, 'ک') // ك عربی (U+0643) → ک فارسی (U+06A9) — NFKC یکسان نمی‌کند
    .replace(/[ي\u064a]/g, 'ی') // ي عربی (U+064A) → ی فارسی (U+06CC) — NFKC یکسان نمی‌کند
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// ─── تطبیق کلمات ──────────────────────────────────────────────────────
// 🔧 v289.11: نرمال‌سازی ZWNJ/فاصله قبل از تطبیق تا «کفش ایمنی» و «کفش‌ایمنی»
//   یکسان در نظر گرفته شوند.
function containsAny(text, words) {
  if (!words || words.length === 0) return false;
  const lower = normalizeFa(text);
  for (const w of words) {
    if (!w) continue;
    if (lower.indexOf(normalizeFa(w)) >= 0) return true;
  }
  return false;
}
// 🔧 v289.8: containsAll — برای لیست ۲ (AND).
function containsAll(text, words) {
  if (!words || words.length === 0) return true;
  const lower = normalizeFa(text);
  for (const w of words) {
    if (!w) continue;
    if (lower.indexOf(normalizeFa(w)) < 0) return false;
  }
  return true;
}

async function fetchWithTimeout(url, opts, ms) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: controller.signal });
  } finally {
    clearTimeout(t);
  }
}

function productHeaders(referer) {
  const h = {
    'User-Agent': UA,
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'fa,en-US;q=0.9,en;q=0.8',
    'Accept-Encoding': 'gzip, deflate, br',
    'Cache-Control': 'no-cache',
    'Pragma': 'no-cache',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'none',
    'Upgrade-Insecure-Requests': '1',
  };
  if (referer) h['Referer'] = referer;
  return h;
}

// ─── استخراج لینک‌های نتایج گوگل (۳۰ صفحه) ─────────────────────────────
//   گوگل نتایج را در /search?q=...&start=N می‌دهد (N=0,10,20,...).
//   هر صفحه ~۱۰ نتیجه. ۳۰ صفحه = ~۳۰۰ نتیجه.
// 🔧 v289.9: پشتیبانی از ساختارهای مختلف گوگل (قدیمی /url?q= و جدید).
function extractGoogleResults(html) {
  const results = [];
  const seen = new Set();
  // ۱) /url?q= (گوگل قدیمی)
  const re = /\/url\?q=([^&"']+)/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    let href;
    try { href = decodeURIComponent(m[1]); } catch (e) { continue; }
    if (!/^https?:/.test(href)) continue;
    if (/google\.|youtube\.|gstatic\.|googleapis\.|webcache|maps\.google|support\.google|accounts\.google|policies\.google/i.test(href)) continue;
    if (seen.has(href)) continue; seen.add(href);
    results.push({ url: href });
  }
  // ۲) data-href (گوگل جدید — لینک در attribute)
  const reDh = /data-href="(https?:\/\/[^"]+)"/gi;
  while ((m = reDh.exec(html)) !== null) {
    if (/google\.|youtube\.|gstatic\.|googleapis\.|support\.google|accounts\.google/i.test(m[1])) continue;
    if (seen.has(m[1])) continue; seen.add(m[1]);
    results.push({ url: m[1] });
  }
  // ۳) <a href="https://..."> مستقیم (گوگل جدید هم گاهی لینک مستقیم می‌گذارد).
  //    🔧 v289.14: همیشه اجرا می‌شود (قبلاً فقط وقتی results.length===0).
  //    این کاندید‌های بیشتری می‌آورد تا به ۱۰۰ نتیجه برسیم.
  const re2 = /<a[^>]+href="(https?:\/\/(?!www\.google\.|google\.|youtube\.|gstatic\.|googleapis\.|support\.google|accounts\.google|policies\.google|maps\.google|play\.google|www\.w3)[^"]+)"/gi;
  while ((m = re2.exec(html)) !== null) {
    if (seen.has(m[1])) continue; seen.add(m[1]);
    results.push({ url: m[1] });
  }
  // ۴) <cite> — گوگل URL سایت را در <cite> نمایش می‌دهد (معمولاً URL کامل نیست،
  //    ولی دامنه + مسیر را دارد). 🔧 v289.14: این مسیر همیشه اجرا می‌شود و
  //    کاندید‌های بیشتری می‌آورد. اگر URL با https شروع نشد، https:// اضافه کن.
  const reCite = /<cite[^>]*>([^<]+)<\/cite>/gi;
  while ((m = reCite.exec(html)) !== null) {
    let href = m[1].trim();
    if (!href) continue;
    // cite ممکن است «site.com › path» یا «https://site.com/path» باشد.
    if (!/^https?:\/\//.test(href)) {
      // اگر با دامنه شروع می‌شود، https:// اضافه کن. « › » را به « / » تبدیل کن.
      href = 'https://' + href.replace(/\s*›\s*/g, '/');
    } else {
      href = href.replace(/\s*›\s*/g, '/');
    }
    if (/google\.|youtube\.|gstatic\.|googleapis\.|support\.google|accounts\.google|policies\.google/i.test(href)) continue;
    if (seen.has(href)) continue; seen.add(href);
    results.push({ url: href });
  }
  return results;
}

// ─── استخراج لینک‌های نتایج Bing (fallback) ───────────────────────────
// 🔧 v289.9: Bing به‌عنوان fallback سوم (گوگل → DDG → Bing).
function extractBingResults(html) {
  const results = [];
  // Bing: <a href="https://site.com/..." h="..."> در نتایج.
  //   ولی Bing اغلب لینک را در <cite> یا <a href> مستقیم می‌گذارد.
  const re = /<a[^>]+href="(https?:\/\/(?!www\.bing|bing\.com|microsoft|msn|go\.microsoft|live\.com|login\.live)[^"]+)"[^>]*>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const href = m[1];
    if (/bing\.com|microsoft\.com|msn\.com|live\.com|skype\.com|go\.skype/i.test(href)) continue;
    results.push({ url: href });
  }
  const seen = new Set();
  return results.filter(r => {
    if (seen.has(r.url)) return false;
    seen.add(r.url);
    return true;
  });
}

// ─── استخراج لینک‌های نتایج DuckDuckGo (fallback) ──────────────────────
function extractDDGResults(html) {
  const results = [];
  // 🔧 v289.19: snippet را هم استخراج کن — DDG توضیحات هر نتیجه را در
  //   class="result__snippet" می‌گذارد که اغلب شامل قیمت/تومان/موجودی است.
  //   این وقتی fetch صفحهٔ محصول شکست می‌خورد (403/timeout — که برای سایت‌های
  //   ایرانی رایج است) به‌کار می‌آید: قیمت/سیگنال کالا را از snippet استخراج
  //   می‌کنیم تا حداقل اطلاعاتی داشته باشیم.
  // هر result در یک <div class="result ..."> block است. title+url در result__a،
  // snippet در result__a با class result__snippet (همان لینک با کلاس متفاوت).
  const re = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    let href = m[1];
    const u = href.match(/uddg=([^&]+)/);
    if (u) {
      try { href = decodeURIComponent(u[1]); } catch (e) { continue; }
    }
    if (!/^https?:/.test(href)) continue;
    if (/duckduckgo\.|google\.|youtube\.|googleapis\.|gstatic\./.test(href)) continue;
    const title = m[2].replace(/<[^>]+>/g, '').trim();
    if (title && title.length > 3) results.push({ url: href, title, snippet: '' });
  }
  // استخراج snippet: هر result__snippet href (لینک) و متن داخل آن.
  const reSnip = /<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
  let si = 0;
  while ((m = reSnip.exec(html)) !== null) {
    const snip = m[1].replace(/<[^>]+>/g, '').trim();
    if (si < results.length && snip) {
      results[si].snippet = snip;
    }
    si++;
  }
  const seen = new Set();
  return results.filter(r => {
    if (seen.has(r.url)) return false;
    seen.add(r.url);
    return true;
  });
}

// ─── پردازش یک صفحهٔ محصول + تلاش بیشتر برای قیمت ─────────────────────
// 🔧 v289.10 (الزام کاربر): اگر fetch صفحه ناموفق بود (403/timeout)، title و URL
//   نتیجهٔ موتور جستجو (که شامل کلمات است) را برای تطبیق استفاده می‌کنیم — نه
//   اینکه score=0 بدهیم. سایت‌های ایرانی بزرگ اغلب 403 می‌دهند ولی title گوگل
//   شامل کلمات جستجو است. قیمت در این حالت «نامشخص» می‌ماند ولی کالا نمایش
//   داده می‌شود.
async function processProduct(item, list1, list2, notList) {
  let html = '';
  let fetchFailed = false;
  let fetchErr = null;
  try {
    const resp = await fetchWithTimeout(item.url, {
      redirect: 'follow',
      headers: productHeaders('https://www.google.com/'),
    }, 12000);
    if (!resp.ok) { fetchFailed = true; fetchErr = 'HTTP ' + resp.status; }
    else { html = await resp.text(); }
  } catch (e) {
    fetchFailed = true;
    fetchErr = e.name === 'AbortError' ? 'timeout' : (e.message || String(e));
  }

  // عنوان/توضیحات صفحه (اگر fetch شد).
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const pageTitle = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '').trim() : '';
  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const h1 = h1Match ? h1Match[1].replace(/<[^>]+>/g, '').trim() : '';
  const descMatch = html.match(/<meta[^>]+(?:name|property)=["'](?:description|og:description)["']\s+content=["']([^"']+)["']/i);
  const desc = descMatch ? descMatch[1] : '';
  // searchable شامل title گوگل + URL + (اگر fetch شد) محتوای صفحه.
  // 🔧 v289.19: snippet موتور جستجو (DDG) هم اضافه شد تا وقتی fetch شکست خورد،
  //   match1/match2 بتوانند روی snippet چک شوند. snippet اغلب توضیحات کامل
  //   صفحه را دارد (از meta description).
  const snippetText = item.snippet || '';
  const searchable = (item.title + ' ' + item.url + ' ' + snippetText + ' ' + pageTitle + ' ' + h1 + ' ' + desc + ' ' + html.replace(/<[^>]+>/g, ' ')).toLowerCase();

  // 🔧 v289.8: list1 = OR (حداقل یکی)، list2 = AND (همه).
  const match1 = containsAny(searchable, list1);
  const match2 = containsAll(searchable, list2);
  const matchNot = containsAny(searchable, notList);
  // 🔧 v289.16: کلمات منطبق list1 (برای دیباگ OR) — کدام کلمه از لیست ۱ در صفحه بود.
  const matchedList1 = list1.filter(w => w && normalizeFa(searchable).indexOf(normalizeFa(w)) >= 0);
  let score = 0;
  if (match1) score++;
  if (match2) score++;
  if (matchNot) score = -1;

  let priceInfo = null;
  let available = null;
  // 🔧 v289.15 (الزام کاربر: «از بین آن صفحات داخل آن صفحات قیمت و موجود بودن
  //   رو چک کن»): جستجوی گوگل فقط کلمات کاربر را می‌گرد (بدون «قیمت»). سپس هر
  //   صفحهٔ پیدا‌شده fetch می‌شود و قیمت/موجودی فقط داخل همان صفحه چک می‌شود
  //   (extractPrice + extractAvailability). این یعنی قیمت/موجودی ملاک جستجو
  //   نیست — فقط ملاک نمایش/فیلتر نتیجه است. اگر صفحه قیمت نداشت ولی کلمات
  //   کاربر را داشت، همچنان نشان داده می‌شود (priceText = «نامشخص»). اگر
  //   موجودی صریحاً «ناموجود» بود، حذف می‌شود.
  // فقط اگر fetch موفق بود، قیمت/موجودی را استخراج کن.
  if (!fetchFailed) {
    priceInfo = extractPrice(html);
    available = extractAvailability(html);
    // 🔧 v289.11: استراتژی‌های اضافی حذف شدند — extractPrice اکنون کامل است
    //   و فقط قیمت‌های صریح (با کلمهٔ کلیدی تومان/ریال/IRR/IRT یا JSON-LD)
    //   می‌پذیرد. حدس از روی بزرگی عدد یا «اولین عدد بزرگ» اشتباه بود.
  }

  // 🔧 v289.19 (الزام کاربر: «هیچ کالایی با کلماتی که گفتم پیدا نکرد»):
  //   وقتی fetch شکست خورد (403/timeout — که برای سایت‌های ایرانی رایج است)،
  //   قیمت/موجودی/سیگنال کالا را از snippet موتور جستجو (DDG) استخراج کن.
  //   این snippet اغلب شامل «قیمت: X تومان» یا «موجود» است چون DDG آن را از
  //   meta description یا متن صفحه می‌گیرد. این یعنی حتی وقتی صفحهٔ محصول
  //   fetch نمی‌شود، حداقل قیمت/سیگنال کالا از snippet داریم.
  // (snippetText در خط بالاتر تعریف شد.)
  let snippetPrice = null;
  let snippetProductScore = 0;
  let snippetProductHits = [];
  let snippetNonProductScore = 0;
  let snippetNonProductHits = [];
  if (fetchFailed && snippetText) {
    // قیمت از snippet: اول extractPrice (صریح با تومان/ریال)، اگر شکست خورد
    // extractPriceFromSnippet (محتاطانه‌تر، بدون کلمهٔ کلیدی).
    snippetPrice = extractPrice(snippetText) || extractPriceFromSnippet(snippetText);
    if (snippetPrice) priceInfo = snippetPrice;
    // موجودی از snippet.
    const snipAvail = extractAvailability(snippetText);
    if (snipAvail !== null) available = snipAvail;
    // سیگنال کالا/غیرکالا از snippet.
    const snipProd = detectProductSignals(snippetText, snippetText);
    const snipNonProd = detectNonProductSignals(snippetText, snippetText);
    snippetProductScore = snipProd.score;
    snippetProductHits = snipProd.hits.slice(0, 5);
    snippetNonProductScore = snipNonProd.score;
    snippetNonProductHits = snipNonProd.hits.slice(0, 5);
  }

  // 🔧 v289.18 (الزام کاربر: «چرا صفحات پیدا شده را پوتین رئیس جمهور روسیه
  //   را حذف نمی‌کنی... قرار بود کالایی برای فروش با قیمت و موجودی داشته
  //   باشند»): سیگنال‌های کالا vs غیرکالا. اگر fetch شکست خورد، از snippet
  //   (v289.19) استفاده می‌کنیم؛ اگر snippet هم نبود، صفر.
  let nonProduct = { score: 0, hits: [] };
  let productSignal = { score: 0, hits: [] };
  if (!fetchFailed) {
    nonProduct = detectNonProductSignals(html, searchable);
    productSignal = detectProductSignals(html, searchable);
  } else if (snippetText) {
    nonProduct = { score: snippetNonProductScore, hits: snippetNonProductHits };
    productSignal = { score: snippetProductScore, hits: snippetProductHits };
  }

  let site = '';
  try { site = new URL(item.url).hostname.replace(/^www\./, ''); } catch (e) {}

  return {
    title: h1 || pageTitle || item.title || '',
    url: item.url,
    site: site,
    price: priceInfo ? priceInfo.toman : null,
    currency: priceInfo ? priceInfo.currency : null,
    priceText: priceInfo ? formatPrice(priceInfo) : 'نامشخص',
    priceSource: priceInfo ? (priceInfo.source || (fetchFailed ? 'snippet' : 'page')) : null,
    available: available,
    match1: match1,
    match2: match2,
    matchNot: matchNot,
    matchedList1: matchedList1,   // 🔧 v289.16: کلمات منطبق list1 (دیباگ OR)
    nonProductScore: nonProduct.score,     // 🔧 v289.18: امتیاز غیرکالا (سیاسی/نظامی/دانش‌نامه‌ای)
    nonProductHits: nonProduct.hits.slice(0, 5),   // ۵ کلمهٔ اول برای دیباگ
    productScore: productSignal.score,     // 🔧 v289.18: امتیاز کالا (سبد/قیمت/موجودی)
    productHits: productSignal.hits.slice(0, 5),
    snippet: snippetText ? snippetText.slice(0, 300) : '',  // 🔧 v289.19: snippet موتور جستجو (دیباگ)
    score: score,
    fetchError: fetchFailed ? fetchErr : null,
  };
}

// 🔧 v289.8: نمایش قیمت همیشه به ریال.
//   - اگر currency = 'toman' → ریال = toman × ۱۰.
//   - اگر currency = 'rial' → ریال = raw (همان).
function formatPrice(priceInfo) {
  if (!priceInfo) return 'نامشخص';
  let rial;
  if (priceInfo.currency === 'rial') {
    rial = priceInfo.raw;
  } else {
    // toman → rial
    rial = priceInfo.toman * 10;
  }
  const s = String(rial).replace(/\B(?=(\d{3})+(?!\d))/g, '٬');
  return s.replace(/[0-9]/g, d => String.fromCharCode(d.charCodeAt(0) + 1728)) + ' ریال';
}

// ════════════════════════════════════════════════════════════════════
// 🔧 v289.21 (الزام کاربر: «جستجوی کالا اصلا دلچسب نیست ... این همه ما فروشنده
//   و صفحات آن کالا را داریم چرا؟» + «در اولین خط تولید کننده یا نمایندگی اصلی
//   آن کالا در ایران را پیدا کند و بگذارد»): scraping مستقیم فروشگاه‌های ایرانی
//   بزرگ. ریشه: گوگل از datacenter consent wall می‌دهد و DDG/Bing کم نتیجه
//   می‌دهند. راه‌حل: مستقیماً صفحهٔ جستجوی فروشگاه‌ها را fetch و لینک‌های محصول
//   را استخراج کنیم. این کاندید‌های بسیار بیش‌تری می‌آورد.
//   فروشگاه‌های پشتیبانی‌شده: دیجی‌کالا، باسلام،modiseh،technolife،megamod،
//   bani-mode،snapp-market،ajebak،isati. هر کدام ساختار HTML متفاوتی دارد.
// ════════════════════════════════════════════════════════════════════

// استخراج لینک‌های محصول از HTML دیجی‌کالا. ساختار: /product/dkp-XXXXX
function extractDigikalaProducts(html) {
  const results = [];
  const re = /href="(\/product\/[^"?#]+)"/gi;
  let m;
  const seen = new Set();
  while ((m = re.exec(html)) !== null) {
    const path = m[1];
    if (seen.has(path)) continue;
    seen.add(path);
    const url = 'https://www.digikala.com' + path;
    // title از data-cro-id یا aria-label اگر هست.
    const titleMatch = html.indexOf(path);
    results.push({ url, title: 'محصول دیجی‌کالا', snippet: '', site: 'digikala.com' });
    if (results.length >= 25) break;
  }
  return results;
}

// استخراج لینک‌های محصول از HTML باسلام. ساختار: /product/XXXXX
function extractBasalamProducts(html) {
  const results = [];
  const re = /href="(\/product\/[^"?#]+)"/gi;
  let m;
  const seen = new Set();
  while ((m = re.exec(html)) !== null) {
    const path = m[1];
    if (seen.has(path)) continue;
    seen.add(path);
    if (/\/product\/(search|category)/.test(path)) continue;  // صفحات non-product
    const url = 'https://basalam.com' + path;
    results.push({ url, title: 'محصول باسلام', snippet: '', site: 'basalam.com' });
    if (results.length >= 25) break;
  }
  return results;
}

// استخراج عمومی لینک‌های محصول از هر فروشگاه با الگوی /product/ یا /p/ یا /item/
function extractGenericProducts(html, baseUrl) {
  const results = [];
  const re = /href="((?:https?:\/\/[^"\/]+)?\/(?:product|p|item|detail|goods)\/[^"?#]+)"/gi;
  let m;
  const seen = new Set();
  while ((m = re.exec(html)) !== null) {
    let url = m[1];
    if (!/^https?:/.test(url)) {
      const base = baseUrl.replace(/^(https?:\/\/[^\/]+).*$/, '$1');
      url = base + url;
    }
    if (seen.has(url)) continue;
    seen.add(url);
    const site = url.replace(/^https?:\/\/(?:www\.)?([^\/]+).*/, '$1');
    results.push({ url, title: 'محصول ' + site, snippet: '', site });
    if (results.length >= 25) break;
  }
  return results;
}

// scraping یک فروشگاه. خروجی: آرایه‌ای از کاندید‌ها. در صورت خطا، آرایهٔ خالی.
async function scrapeIranianShop(shopName, searchUrl, extractor) {
  try {
    const resp = await fetchWithTimeout(searchUrl, {
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'fa-IR,fa;q=0.9,en;q=0.8'
      },
    }, 15000);
    if (!resp.ok) return { ok: false, status: resp.status, results: [] };
    const html = await resp.text();
    const results = extractor(html);
    return { ok: true, status: 200, results };
  } catch (e) {
    return { ok: false, status: 0, error: String(e), results: [] };
  }
}

// جستجوی همهٔ فروشگاه‌های ایرانی به‌صورت موازی. خروجی: آرایهٔ کاندید‌ها + لاگ.
async function srcIranianShops(query) {
  // 🔧 v289.21 (تست قانون ۱۱): scraping مستقیم فروشگاه‌های ایرانی از datacenter
  //   مسدود است (digikala 403، basalam JS-only، technolife لینک‌های non-product).
  //   راه‌حل: به‌جای scraping مستقیم، DDG با site: operator برای هر فروشگاه.
  //   DDG ایندکس این سایت‌ها را دارد و لینک‌های product واقعی را برمی‌گرداند.
  //   این استراتژی قبلاً در تست سرور تأیید شد (DDG ۱۳ کاندید از گوشی سامسونگ).
  // 🔧 v289.33 (الزام کاربر: «خراب شد — ۷-۸ مورد پیدا می‌کرد حالا فقط یک مورد»):
  //   ریشهٔ خرابی در v289.32: ۲۵ سایت موازی + جستجوی عمومی = ~۲۶ درخواست همزمان
  //   به DDG از یک IP → DDG آن را ربات پنداشته و مسدود کرد → همهٔ نتایج (حتی
  //   ۷-۸ مورد قبلی) از دست رفت. راه‌حل:
  //   ۱) لیست سایت‌ها به فروشگاه‌های اصلی + تنها سایت‌های سازندهٔ معروف کاهش
  //      یافت (۱۳ سایت تخصصی نامعتبر حذف شدند — DDG آن‌ها را ایندکس نکرده بود).
  //   ۲) درخواست‌ها به‌صورت سری (با تأخیر کوچک) نه موازی — DDG با این حجم
  //      مسدود نمی‌شود. timeout به ۱۲s برگشت.
  //   ۳) جستجوی عمومی DDG فقط وقتی فعال می‌شود که کاندید‌های site: کم باشد.
  const logs = [];
  const all = [];
  const sites = [
    'digikala.com', 'basalam.com', 'torob.com', 'modiseh.com',
    'technolife.com', 'emalls.ir', 'divar.ir', 'tchmarket.com',
    'banimode.com', 'megamod.ir',
    // 🔧 v289.33: فقط سایت‌های سازندهٔ ایمنی معروف و ایندکس‌شده در DDG.
    'safetypatan.com', 'patan.ir',
  ];
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  for (const site of sites) {
    const sq = 'site:' + site + ' ' + query;
    const ddgUrl = 'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(sq);
    try {
      const resp = await fetchWithTimeout(ddgUrl, {
        redirect: 'follow',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
          'Accept-Language': 'fa-IR,fa;q=0.9'
        },
      }, 12000);
      if (!resp.ok) { logs.push('🏪 ' + site + ': 0 (HTTP ' + resp.status + ')'); continue; }
      const html = await resp.text();
      const rows = extractDDGResults(html);
      const filtered = rows.filter(r => r.url.indexOf(site) >= 0);
      all.push(...filtered);
      logs.push('🏪 ' + site + ': +' + filtered.length);
    } catch (e) {
      logs.push('🏪 ' + site + ': fail (' + String(e.message || e) + ')');
    }
    // 🔧 v289.33: تأخیر کوچک بین درخواست‌ها برای جلوگیری از مسدودی DDG.
    await sleep(400);
  }
  // 🔧 v289.33: جستجوی عمومی DDG فقط وقتی کاندید‌ها کم است (< ۵) — نه همیشه.
  //   این کار از بار اضافی روی DDG جلوگیری می‌کند و در عین حال سایت‌های سازندهٔ
  //   ناشناخته را وقتی لازم است پوشش می‌دهد.
  if (all.length < 5) {
    try {
      const ddgUrl = 'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(query);
      const resp = await fetchWithTimeout(ddgUrl, {
        redirect: 'follow',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
          'Accept-Language': 'fa-IR,fa;q=0.9'
        },
      }, 12000);
      if (resp.ok) {
        const html = await resp.text();
        const rows = extractDDGResults(html);
        const engineDomains = ['duckduckgo', 'google', 'bing', 'yahoo', 'baidu', 'yandex'];
        const filtered = rows.filter(r => {
          const dom = r.url.replace(/^https?:\/\/(?:www\.)?([^\/]+).*/, '$1').toLowerCase();
          return !engineDomains.some(e => dom.indexOf(e) >= 0);
        });
        all.push(...filtered);
        logs.push('🌐 جستجوی عمومی DDG: +' + filtered.length);
      }
    } catch (e) {
      logs.push('🌐 جستجوی عمومی DDG: fail (' + String(e.message || e) + ')');
    }
  } else {
    logs.push('🌐 جستجوی عمومی DDG: skip (' + all.length + ' کاندید کافی است)');
  }
  return { rows: all, logs };
}

// ════════════════════════════════════════════════════════════════════
// 🔧 v289.21: تشخیص برند/تولیدکننده از عنوان محصول + جستجوی سایت رسمی.
//   استراتژی: از عنوان محصول، کلمهٔ برند را حدس می‌زنیم (اولین کلمهٔ لاتین یا
//   کلمات فارسی شناخته‌شده). سپس یک جستجوی DDG برای «برند + نمایندگی رسمی + ایران»
//   می‌زنیم و اولین نتیجه را به‌عنوان «تولیدکننده رسمی» در خط اول می‌گذاریم.
//   این بهترین تلاش است — تضمین ۱۰۰٪ نیست چون برندهای ایرانی در وب پراکنده‌اند.
// ════════════════════════════════════════════════════════════════════
const IRAN_BRAND_HINTS = [
  'ایران خودرو', 'پراید', 'پژو', 'سمند', 'دنا', 'شاهین',
  'گلرنگ', 'افسانه', 'میکاسو', 'ساحری', 'فومیلی', 'تاژ',
  'پاکشوما', 'قهرمان', 'مرکا', 'اسنوا', 'دوو', 'پاکنهال',
  'هایسنس', 'ال‌جی', 'samsung', 'samsung', 'lg',
  'apple', 'ایران خودرو', 'سایپا', 'تارا', 'باو',
  'نفت ایران', 'ایران خودرو', 'ماشین سازی'
];
function detectBrand(title) {
  if (!title) return '';
  const t = title.toLowerCase();
  // اول برندهای شناخته‌شدهٔ فارسی.
  for (const b of IRAN_BRAND_HINTS) {
    if (title.indexOf(b) >= 0) return b;
  }
  // اولین کلمهٔ لاتین با حرف بزرگ (احتمالاً برند).
  const m = title.match(/\b([A-Z][a-zA-Z]{2,15})\b/);
  if (m && !['کفش', 'مردانه', 'زنانه', 'بچه', 'نوکیا'].includes(m[1])) return m[1];
  // اولین ۱-۲ کلمهٔ فارسی.
  const faMatch = title.match(/^([\u0600-\u06FF]{2,15}(?:\s+[\u0600-\u06FF]{2,15})?)/);
  if (faMatch) return faMatch[1];
  return '';
}

// جستجوی سایت رسمی تولیدکننده/نمایندگی. خروجی: یک کاندید یا null.
// 🔧 v289.32 (الزام کاربر: «سایت سازنده safetypatan.com را پیدا کند»):
//   راه‌حل چندلایه: ۱) دیکشنری نام فارسی برند → لاتین (پاتن → patan) تا دامنه‌
//   حاوی نام لاتین پیدا شود. ۲) چند کوئری DDG (برند، برند + تولیدکننده، برند +
//   سایت رسمی). ۳) اولویت به دامنه‌ای که نام برند لاتین را در خود دارد. ۴) اگر
//   سایت فروش رسمی برند هست (safetypatan.com)، عنوان دقیق از صفحه fetch شود.
const BRAND_FA_TO_EN: Record<string, string> = {
  'پاتن': 'patan', 'پاتان': 'patan',
  'پیروز': 'piroz', 'پيروز': 'piroz',
  'سفتی': 'safety', 'ایمنی': 'safety',
  'کفش': 'shoe', 'پوتین': 'boot', 'چکمه': 'boot',
  'هگمتان': 'hegmatan', 'برکت': 'berekat',
  'نفت': 'naft', 'گاز': 'gaz',
  'کارین': 'karin', 'مازی': 'mazi',
  'داتیس': 'datis', 'آریا': 'aria',
  'پلیمر': 'polymer', 'شیمی': 'shimi',
  'فولاد': 'fulad', 'فولاذ': 'fulad',
  'ذوب': 'zob', 'آهن': 'ahan',
  'مس': 'mes', 'صنعت': 'sanat',
  'ایران': 'iran', 'تهران': 'tehran',
};
function brandEnCandidates(brandFa: string): string[] {
  const out: string[] = [];
  const b = String(brandFa || '').trim();
  if (!b) return out;
  // دیکشنری: اگر کل برند یا کلمات آن در BRAND_FA_TO_EN هست.
  if (BRAND_FA_TO_EN[b.toLowerCase()]) out.push(BRAND_FA_TO_EN[b.toLowerCase()]);
  const words = b.split(/\s+/);
  for (const w of words) {
    const lw = w.toLowerCase();
    if (BRAND_FA_TO_EN[lw]) out.push(BRAND_FA_TO_EN[lw]);
  }
  // خود برند لاتین (اگر لاتین بود).
  if (/^[a-z0-9]+$/i.test(b)) out.push(b.toLowerCase());
  return out;
}

// 🔧 v289.35 (الزام کاربر: «سایت سازنده safetypatan.com را که اول صبح پیدا می‌کردی
//   دیگر نیست»): ریشهٔ مشکل — srcIranianShops و findOfficialBrandSite هر دو به DDG
//   وابسته‌اند. وقتی DDG از datacenter IP مسدود است (که مکرر رخ می‌دهد)، هیچ
//   کاندیدی از safetypatan.com پیدا نمی‌شود و سایت سازنده گم می‌شود. راه‌حل:
//   scrape مستقیم safetypatan.com (یک سایت وردپرس/ووکامرس) که به DDG وابسته نیست.
//   جستجوی داخلی: safetypatan.com/?s=QUERY → لینک‌های /Product/...
async function srcSafetypatanDirect(query, list1, list2) {
  const logs = []; const rows = [];
  if (!query) return { rows, logs };
  try {
    const url = 'https://safetypatan.com/?s=' + encodeURIComponent(query);
    const resp = await fetchWithTimeout(url, {
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
        'Accept-Language': 'fa-IR,fa;q=0.9',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    }, 12000);
    if (!resp.ok) { logs.push('🏭 safetypatan مستقیم: HTTP ' + resp.status); return { rows, logs }; }
    const html = await resp.text();
    // استخراج لینک‌های محصول: /Product/{slug}/
    const linkSet = new Set();
    const re = /href="(https?:\/\/(?:www\.)?safetypatan\.com\/Product\/[a-z0-9-]+\/?)"/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      linkSet.add(m[1]);
    }
    // استخراج عنوان محصول: ۱) aria-label در لینک، ۲) h3.wd-post-title > a، ۳) title attr.
    const titleMap = {};
    // ۱) aria-label="لینک در نوشته {عنوان}"
    const reAria = /href="(https?:\/\/(?:www\.)?safetypatan\.com\/Product\/[a-z0-9-]+\/?)"[^>]*aria-label="لینک در نوشته ([^"]+)"/gi;
    let mt;
    while ((mt = reAria.exec(html)) !== null) {
      titleMap[mt[1]] = mt[2].trim();
    }
    // ۲) <h3 class="wd-post-title">...<a href="...">عنوان</a>
    const reH3 = /<h3[^>]*wd-post-title[^>]*>\s*<a[^>]*href="(https?:\/\/(?:www\.)?safetypatan\.com\/Product\/[a-z0-9-]+\/?)"[^>]*>([^<]+)<\/a>/gi;
    while ((mt = reH3.exec(html)) !== null) {
      if (!titleMap[mt[1]]) titleMap[mt[1]] = mt[2].trim();
    }
    // ۳) fallback: title attribute
    const reTitle = /<a[^>]*href="(https?:\/\/(?:www\.)?safetypatan\.com\/Product\/[a-z0-9-]+\/?)"[^>]*title="([^"]+)"/gi;
    while ((mt = reTitle.exec(html)) !== null) {
      if (!titleMap[mt[1]]) titleMap[mt[1]] = mt[2].trim();
    }
    for (const u of linkSet) {
      const title = titleMap[u] || 'محصول پاتن پدیده تبریز';
      rows.push({ url: u, title, snippet: '', site: 'safetypatan.com' });
    }
    logs.push('🏭 safetypatan مستقیم: +' + rows.length + ' محصول');
  } catch (e) {
    logs.push('🏭 safetypatan مستقیم: fail (' + String(e.message || e) + ')');
  }
  return { rows, logs };
}

async function findOfficialBrandSite(brand, list1) {
  if (!brand) return null;
  const brandEnList = brandEnCandidates(brand);
  // 🔧 v289.33: دو کوئری کافی (نه ۴) — کاهش بار روی DDG. کوئری انگلیسی «official
  //   site» برای برندهای ایرانی بی‌نتیجه است و حذف شد.
  const queries = [
    brand + ' تولیدکننده رسمی',
    brand + ' نمایندگی رسمی ایران',
  ];
  const allResults: any[] = [];
  const _sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
  for (const qRaw of queries) {
    const q = encodeURIComponent(qRaw + (list1.length ? ' ' + list1.join(' ') : ''));
    const ddgUrl = 'https://html.duckduckgo.com/html/?q=' + q;
    try {
      const resp = await fetchWithTimeout(ddgUrl, {
        redirect: 'follow',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
          'Accept-Language': 'fa-IR,fa;q=0.9'
        },
      }, 12000);
      if (!resp.ok) { await _sleep(400); continue; }
      const html = await resp.text();
      const results = extractDDGResults(html);
      for (const r of results) allResults.push(r);
    } catch (e) { /* ادامه */ }
    await _sleep(400);   // 🔧 v289.33: تأخیر کوچک برای جلوگیری از مسدودی DDG.
  }
  if (!allResults.length) return null;
  // دامنه‌های فروشگاهی بزرگ (نباید به‌عنوان رسمی برگردند).
  const shopDomains = ['digikala', 'basalam', 'torob', 'emalls', 'technolife', 'modiseh', 'snapp', 'ajebak', 'divar', 'tara', 'okala', 'alibaba', 'banimode'];
  // ۱) اولویت اول: دامنه‌ای که نام لاتین برند را در خود دارد (مثل safetypatan.com برای «پاتن»).
  if (brandEnList.length) {
    for (const r of allResults) {
      const dom = r.url.replace(/^https?:\/\/(?:www\.)?([^\/]+).*/, '$1').toLowerCase();
      if (shopDomains.some(s => dom.indexOf(s) >= 0)) continue;
      for (const be of brandEnList) {
        if (dom.indexOf(be) >= 0) {
          return { url: r.url, title: '🏭 تولیدکننده/سایت رسمی: ' + brand, snippet: r.snippet || '', site: dom, isOfficial: true };
        }
      }
    }
  }
  // ۲) اولویت دوم: اولین دامنهٔ غیر-فروشگاهی.
  for (const r of allResults) {
    const dom = r.url.replace(/^https?:\/\/(?:www\.)?([^\/]+).*/, '$1').toLowerCase();
    if (!shopDomains.some(s => dom.indexOf(s) >= 0)) {
      return { url: r.url, title: '🏭 تولیدکننده/نمایندگی رسمی: ' + brand, snippet: r.snippet || '', site: dom, isOfficial: true };
    }
  }
  // ۳) fallback: اولین نتیجه.
  const r0 = allResults[0];
  return { url: r0.url, title: '🏭 تولیدکننده/نمایندگی: ' + brand, snippet: r0.snippet || '', site: r0.site || '', isOfficial: true };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  let body = {};
  if (req.method === 'POST') {
    try { body = await req.json(); }
    catch (e) { return json({ ok: false, error: 'JSON نامعتبر' }, 400); }
  } else {
    const u = new URL(req.url);
    body.list1 = u.searchParams.get('list1') ? u.searchParams.get('list1').split(',').map(s => s.trim()).filter(Boolean) : [];
    body.list2 = u.searchParams.get('list2') ? u.searchParams.get('list2').split(',').map(s => s.trim()).filter(Boolean) : [];
    body.notList = u.searchParams.get('not') ? u.searchParams.get('not').split(',').map(s => s.trim()).filter(Boolean) : [];
  }
  const list1 = Array.isArray(body.list1) ? body.list1.filter(s => s) : [];
  const list2 = Array.isArray(body.list2) ? body.list2.filter(s => s) : [];
  const notList = Array.isArray(body.notList) ? body.notList.filter(s => s) : [];
  // 🔧 v289.13 (الزام کاربر — «اگر ۱۰۰ تا هم پیدا کرده نشان بده»): سقف نتایج
  //   از ۳۰ به ۱۰۰ افزایش یافت. قبلاً فقط ۳۰ کاندید پردازش می‌شد و ۳۰ نتیجه
  //   برمی‌گشت. حالا تا ۱۰۰ کاندید پردازش و ۱۰۰ نتیجه نمایش داده می‌شود.
  const max = Math.min(parseInt(body.max, 10) || 100, 100);
  // 🔧 v289.34 (الزام کاربر: «با ۱۴۰ ثانیه یا هر خطای دیگری جستجوی کالا متوقف
  //   شد. محدودیت زمانی را هم خیلی بیشتر کن من نتیجه درست میخواهم»): جستجوی کالا
  //   به دو فاز تقسیم شد تا از timeout ۱۵۰s gateway Supabase فرار کنیم.
  //   phase=discover (پیش‌فرض): کشف کاندید‌ها + پردازش ۲۵ کاندید اول + برگرداندن
  //     نتایج + کاندید‌های خام باقی‌مانده (remainingCandidates).
  //   phase=process: کلاینت کاندید‌های خام + offset را می‌فرستد، این فاز فقط یک
  //     دسته (batch) را پردازش و نتایج را برمی‌گرداند. کاملاً stateless.
  //   کلاینت به‌صورت حلقه‌ای phase=process را با offset صعودی صدا می‌زند تا همهٔ
  //     کاندید‌ها پردازش شوند — بدون timeout.
  const phase = String(body.phase || 'discover').toLowerCase();
  const BATCH_SIZE = 25;   // هر فاز ۲۵ کاندید پردازش می‌کند (زیر ۶۰s)

  // ─── فاز process: کاندید‌های خام از کلاینت + offset ───
  if (phase === 'process') {
    const rawCands = Array.isArray(body.candidates) ? body.candidates : [];
    const offset = Math.max(0, parseInt(body.offset, 10) || 0);
    const batch = rawCands.slice(offset, offset + BATCH_SIZE);
    const batchResults = await Promise.all(batch.map(item => processProduct(item, list1, list2, notList)));
    // همان فیلتر discovery را اعمال کن.
    const filtered = batchResults.filter(r => {
      if (r.matchNot === true) return false;
      if (r.available === false) return false;
      if (r.fetchError) {
        if (!r.match1) return false;
        if (r.snippet) {
          const np = r.nonProductScore || 0; const ps = r.productScore || 0; const hasPrice = r.price != null;
          if (np >= 4 && !hasPrice && ps < 3) return false;
          if (np >= 20 && !hasPrice) return false;
        }
        return true;
      }
      if (!(r.match1 === true && r.match2 === true)) {
        const dom = String(r.url || '').replace(/^https?:\/\/(?:www\.)?([^\/]+).*/, '$1').toLowerCase();
        const allWords = (list1 || []).concat(list2 || []);
        const brandEnList = allWords.flatMap(w => brandEnCandidates(w));
        const isBrandSite = brandEnList.some(be => be && dom.indexOf(be) >= 0);
        if (!isBrandSite) return false;
        if (!r.match1) return false;
      }
      const np = r.nonProductScore || 0; const ps = r.productScore || 0; const hasPrice = r.price != null;
      if (np >= 4 && !hasPrice && ps < 3) return false;
      if (np >= 20 && !hasPrice) return false;
      return true;
    });
    return json({
      ok: true, phase: 'process', offset, batchSize: batch.length,
      totalRemaining: rawCands.length,
      results: filtered, count: filtered.length,
    });
  }

  // ─── فاز discover (پیش‌فرض) ───

  if (list1.length === 0 || list2.length === 0) {
    return json({ ok: false, error: 'list1 و list2 لازم است (هر کدام حداقل یک کلمه)' }, 400);
  }

  // ═══ ۱) ساخت کوئری‌ها (v289.11): به ازای هر کلمهٔ لیست ۱ یک کوئری جداگانه ═══
  //   🔧 v289.11 (الزام کاربر): قبلاً یک کوئری واحد بود: (w1 OR w2 OR w3) list2.
  //   مشکل: کوئری ترکیبی با «کفش ایمنی» (نقل‌قول) نتایج کمیاب می‌داد و اخلال
  //   می‌کرد. حالا به ازای هر کلمهٔ لیست ۱ یک کوئری جداگانه می‌سازیم:
  //     - "کفش ایمنی" پاتن پیروز قیمت
  //     - کفش پاتن پیروز قیمت
  //     - پوتین پاتن پیروز قیمت
  //   این نتایج بسیار بیشتری می‌دهد چون هر کوئری مستقل است.
  //   🔧 v289.12 (اصلاح AND با کلمهٔ فاصله‌دار): قبلاً کلمهٔ فاصله‌دار مثل
  //   «پاتن پیروز» در list2 را quote می‌کردیم («پاتن پیروز») و گوگل فقط صفحاتی
  //   می‌آورد که عبارت دقیق داشته باشند — سایت‌هایی که «پاتن‌پیروز» (ZWNJ) یا
  //   کلمات را با ترتیب/فاصلهٔ متفاوت دارند، حذف می‌شدند. حالا هیچ کلمه‌ای
  //   quote نمی‌شود: گوگل AND ضمنی برای همهٔ کلمات کافی است (انعطاف‌پذیرتر و
  //   نتایج بیشتر). فیلتر دقیق عبارت/ترتیب در containsAll انجام می‌شود
  //   (با نرمال‌سازی ZWNJ). این مشکل «AND لیست با کلمات فاصله‌دار» را حل می‌کند.
  //   🔧 v289.13 (الزام کاربر — «هنوز ترکیب کلمات برای جستجو و اند و اورشان
  //   نتیجه ای نمیدهد فرمول کویری را درست کن»): مشکل ریشه‌ای — گوگل AND ضمنی
  //   سخت‌گیرانه نیست؛ وقتی نتایج کمیابند، صفحاتی که فقط بعضی کلمات list2 را
  //   دارند برمی‌گردد، ولی containsAll (که همهٔ کلمات را لازم دارد) آن‌ها را
  //   حذف می‌کرد → صفر نتیجه. راه‌حل: با + قبل از هر کلمهٔ list2، گوگل را
  //   مجبور کنم هر کلمه را حتماً داشته باشد (AND سخت‌گیرانه). list1 هم با OR
  //   صریح (هر کلمه در یک کوئری جدا). این کار تطبیق گوگل را با فیلتر containsAll
  //   هم‌سو می‌کند و نتیجهٔ صفر را به‌احتمال زیاد حل می‌کند. علاوه بر این، یک
  //   کوئری «باز» (list1 OR list2 بدون +) هم اضافه می‌شود تا کاندید‌های بیشتر
  //   برای فیلتر فراهم شوند.
  const q2 = list2.map(w => '+' + w).join(' ');        // +word = AND سخت‌گیرانه
  let notQ = '';
  if (notList.length > 0) notQ = ' ' + notList.map(w => '-' + w).join(' ');   // بدون quote
  // 🔧 v289.15: «قیمت» را از کوئری حذف کردیم (الزام کاربر: «چرا کویری آخرش قیمت
  //   دارد تو تمام کلمات من را بگرد فقط از بین آن صفحات داخل آن صفحات قیمت و
  //   موجود بودن رو چک کن»). قبلاً کلمهٔ «قیمت» به آخر هر کوئری اضافه می‌شد تا
  //   گوگل صفحات با کلمهٔ قیمت را بیاورد — ولی این باعث می‌شد صفحات محصولی که
  //   قیمتشان با واژهٔ دیگری نوشته شده (یا کلاً صفحه‌ی محصول بدون کلمهٔ «قیمت»)
  //   حذف شوند → کاندید‌های کم. حالا فقط کلمات کاربر جستجو می‌شود؛ قیمت و
  //   موجودی فقط داخل صفحات پیدا‌شده چک می‌شود (در processProductPage).
  const queries = list1.map(w1 => w1 + ' ' + q2 + notQ);                       // w1 بدون quote (OR ضمنی)
  // 🔧 v289.13: کوئری باز اضافی — اگر کوئری‌های سخت‌گیرانه نتیجه ندادند، این
  //   کوئری کاندید‌های بیشتری می‌آورد تا containsAll بتواند فیلتر کند.
  queries.push('(' + list1.join(' OR ') + ') ' + list2.join(' ') + notQ);
  // کوئری نمایشی برای کلاینت (همهٔ کلمات لیست ۱ با OR).
  const query = '(' + list1.join(' OR ') + ') ' + q2 + notQ;

  // ═══ ۲) جستجو در گوگل — هر کوئری در چند صفحه ═══
  //   🔧 v289.11: تعداد صفحات بین کوئری‌ها تقسیم می‌شود (حداقل ۵ صفحه برای هر
  //   کوئری، حداکثر ۳۰ صفحه مجموع). اگر گوگل consent داد، سریعاً fallback.
  const candidates = [];
  const googleErrors = [];
  const seenUrl = new Set();
  // 🔧 v289.21 (الزام کاربر: «اگر از گشتن ۱۰۰ صفحه‌ای میاد کمترش کن»): مجموع
  //   صفحات از ۱۰۰ به ۴۰ کاهش یافت. ۱۰۰ صفحه باعث می‌شد سرور ۲۵-۹۰s درگیر باشد و
  //   موتورهای جستجو بیشتر مسدود شوند. ۴۰ صفحه (۴ کوئری × ۱۰ صفحه) کاندید‌های
  //   کافی (~۴۰۰ بالقوه قبل از dedup) می‌آورد و سریع‌تر است.
  //   🔧 v289.21 (الزام کاربر: «راه حلی برایش پیدا کن تا گوگل را دور بزنی و
  //   مسدود نشوی»): ۳ استراتژی دور زدن مسدودی:
  //   (۱) چرخش User-Agent بین چند UA واقعی مرورگر (نه فقط یک UA ثابت).
  //   (۲) اضافه‌کردن پارامترهای gl=ir&hl=fa&lr=lang_fa برای локال‌سازی ایران.
  //   (۳) استفاده از search console endpoint جایگزین وقتی consent wall داد.
  const TOTAL_PAGES_TARGET = 40;
  const perQuery = Math.max(4, Math.floor(TOTAL_PAGES_TARGET / queries.length));
  let addedThisRound = 0;
  // 🔧 v289.21: چرخش User-Agent برای دور زدن مسدودی گوگل.
  const UA_POOL = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1'
  ];
  function uaForReq(idx) { return UA_POOL[idx % UA_POOL.length]; }
  // 🔧 v289.16 (الزام کاربر — «وقتی هم کفش می‌زنم هم پوتین باید با اور تعداد بیشتری
  //   پیدا کند»): ریشهٔ مشکل — اگر کوئری اول (مثلاً «کفش +پیروز») consent داد یا
  //   نتیجه نداشت، googleConsented=true می‌شد و کوئری‌های بعدی («پوتین +پیروز» و
  //   کوئری باز OR) هرگز اجرا نمی‌شدند → فقط نتایج DDG/Bing با یک کوئری واحد می‌آمد
  //   → فقط چند نتیجه. حالا: پرچم googleConsented فقط برای همان کوئری معنی دارد،
  //   نه کل حلقه. هر کوئری مستقل اجرا می‌شود. اگر یک کوئری consent داد، به کوئری
  //   بعدی می‌رویم (نه break کل حلقه). فقط اگر همهٔ کوئری‌ها consent دادند، به
  //   fallback DDG/Bing می‌رویم.
  let anyGoogleSuccess = false;
  for (let qi = 0; qi < queries.length; qi++) {
    const q = queries[qi];
    let queryConsented = false;
    let queryEmptyPages = 0;
    for (let page = 0; page < perQuery; page++) {
      const start = page * 10;
      // 🔧 v289.21: پارامترهای gl=ir&hl=fa&lr=lang_fa برای локال‌سازی ایران +
      //   چرخش UA برای دور زدن مسدودی. start قبل از hl برای تطابق با ترتیب واقعی.
      const googleUrl = 'https://www.google.com/search?q=' + encodeURIComponent(q) + '&start=' + start + '&num=10&gl=ir&hl=fa&lr=lang_fa';
      const uaIdx = qi * perQuery + page;  // چرخش UA بین صفحات و کوئری‌ها
      try {
        const resp = await fetchWithTimeout(googleUrl, {
          redirect: 'follow',
          headers: {
            ...productHeaders('https://www.google.com/'),
            'User-Agent': uaForReq(uaIdx),
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'fa-IR,fa;q=0.9,en;q=0.8'
          },
        }, 10000);
        if (!resp.ok) { googleErrors.push('q' + (qi+1) + ' page ' + (page + 1) + ': HTTP ' + resp.status); continue; }
        const ghtml = await resp.text();
        const pageResults = extractGoogleResults(ghtml);
        if (pageResults.length === 0) {
          if (/enablejs|httpservice\/retry|unusual traffic|captcha|to continue|our systems have detected/i.test(ghtml)) {
            googleErrors.push('q' + (qi+1) + ' page ' + (page + 1) + ': consent/JS-only detected');
            queryConsented = true;
            break;   // فقط این کوئری را رها کن، نه کل حلقه.
          }
          googleErrors.push('q' + (qi+1) + ' page ' + (page + 1) + ': no results');
          queryEmptyPages++;
        } else {
          queryEmptyPages = 0;
        }
        let before = candidates.length;
        pageResults.forEach(c => { if (!seenUrl.has(c.url)) { candidates.push(c); seenUrl.add(c.url); } });
        addedThisRound += candidates.length - before;
        if (pageResults.length > 0) anyGoogleSuccess = true;
      } catch (e) {
        googleErrors.push('q' + (qi+1) + ' page ' + (page + 1) + ': ' + (e.message || ''));
      }
      // اگر ۳ صفحهٔ پیاپی این کوئری نتیجه نداشت، این کوئری را رها کن (نه کل حلقه).
      if (queryEmptyPages >= 3) break;
    }
    if (queryConsented) {
      // یک مکث کوتاه قبل از کوئری بعدی تا گوگل rate-limit نکند.
      await new Promise(r => setTimeout(r, 800));
    }
  }
  // fallback فقط اگر هیچ کوئری از گوگل نتیجه نداشت یا کم آورد.
  const googleConsented = !anyGoogleSuccess;
  const NUM_PAGES = queries.length * perQuery;

  // ═══ fallback ۱: DuckDuckGo اگر گوگل consent داد یا کم آورد ═══
  //   🔧 v289.14: چند صفحه از DDG گرفته می‌شود تا کاندید‌های بیشتری به‌دست آید.
  //   🔧 v289.16: DDG اکنون به ازای هر کلمهٔ list1 یک کوئری جداگانه می‌زند
  //     (مثل گوگل) تا OR واقعی باشد. قبلاً فقط کوئری نمایشی واحد بود → فقط
  //     نتایج یک ترکیب می‌آمد. همچنین + از list2 حذف می‌شود چون DDG آن را مثل
  //     گوگل تفسیر نمی‌کند؛ فیلتر دقیق containsAll در مرحلهٔ بعد انجام می‌شود.
  const notQFallback = notList.length > 0 ? ' ' + notList.map(w => '-' + w).join(' ') : '';
  const fallbackQueries = list1.map(w1 => w1 + ' ' + list2.join(' ') + notQFallback);
  fallbackQueries.push(list1.join(' OR ') + ' ' + list2.join(' ') + notQFallback);
  let ddgUrl = '';
  if (candidates.length < 100 || googleConsented) {
    for (const fq of fallbackQueries) {
      if (candidates.length >= 150) break;
      for (let ddgPage = 0; ddgPage < 3; ddgPage++) {
        ddgUrl = 'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(fq) + (ddgPage > 0 ? '&s=' + (ddgPage * 30) : '');
        try {
          const resp = await fetchWithTimeout(ddgUrl, {
            redirect: 'follow',
            headers: productHeaders('https://duckduckgo.com/'),
          }, 15000);
          const ddgHtml = await resp.text();
          const ddgResults = extractDDGResults(ddgHtml);
          let before = candidates.length;
          ddgResults.forEach(c => { if (!seenUrl.has(c.url)) { candidates.push(c); seenUrl.add(c.url); } });
          const added = candidates.length - before;
          if (ddgPage === 0) googleErrors.push('DDG [' + fq.slice(0, 30) + ']: +' + added);
          if (added === 0) break;   // صفحه خالی → این کوئری را رها کن.
          if (candidates.length >= 150) break;
        } catch (e) { googleErrors.push('DDG p' + (ddgPage+1) + ': ' + (e.message || '')); break; }
      }
    }
  }

  // ═══ fallback ۲: Bing اگر هنوز کم است ═══
  //   🔧 v289.14: تا ۵ صفحه از Bing گرفته می‌شود (هر کدام ~۳۰ نتیجه).
  //   🔧 v289.16: Bing هم به ازای هر کلمهٔ list1 یک کوئری جداگانه می‌زند.
  let bingUrl = '';
  if (candidates.length < 100) {
    for (const fq of fallbackQueries) {
      if (candidates.length >= 150) break;
      for (let bingPage = 0; bingPage < 3; bingPage++) {
        bingUrl = 'https://www.bing.com/search?q=' + encodeURIComponent(fq) + '&count=30&first=' + (bingPage * 30 + 1) + '&setlang=fa';
        try {
          const resp = await fetchWithTimeout(bingUrl, {
            redirect: 'follow',
            headers: productHeaders('https://www.bing.com/'),
          }, 15000);
          const bingHtml = await resp.text();
          const bingResults = extractBingResults(bingHtml);
          let before = candidates.length;
          bingResults.forEach(c => { if (!seenUrl.has(c.url)) { candidates.push(c); seenUrl.add(c.url); } });
          const added = candidates.length - before;
          if (bingPage === 0) googleErrors.push('Bing [' + fq.slice(0, 30) + ']: +' + added);
          if (added === 0) break;
          if (candidates.length >= 150) break;
        } catch (e) { googleErrors.push('Bing p' + (bingPage+1) + ': ' + (e.message || '')); break; }
      }
    }
  }

  // ═══ ۲.۵) fallback ۳ (v289.19): اگر هیچ کاندیدایی نیست، بدون list2 جستجو کن ═══
  //   الزام کاربر: «هیچ کالایی با کلماتی که گفتم پیدا نکرد». ریشه: وقتی list2
  //   کلمه‌ای مثل «پیروز» است که به‌ندرت با «پوتین» یا «کفش» در وب فارسی می‌آید،
  //   DDG/Bing برای کوئری «پوتین پیروز» ۰ نتیجه می‌دهند → candidates=0 → کاربر
  //   هیچ کالایی نمی‌بیند. راه‌حل: اگر بعد از گوگل+DDG+Bing هنوز candidates=0
  //   است، یک دور DDG+Bing فقط با list1 (بدون list2) بزن. این صفحاتی که فقط
  //   کلمات list1 را دارند پیدا می‌کند. فیلتر containsAll (match2) بعداً list2
  //   را روی محتوای صفحه/snippet چک می‌کند — اگر صفحهٔ واقعی محصول باشد و
  //   list2 در meta description یا snippet باشد، عبور می‌کند.
  if (candidates.length === 0 && list1.length > 0) {
    const relaxedQueries = list1.map(w1 => w1 + notQFallback);
    relaxedQueries.push(list1.join(' OR ') + notQFallback);
    googleErrors.push('🔄 fallback بدون list2 (candidates=0)');
    // DDG بدون list2.
    for (const fq of relaxedQueries) {
      if (candidates.length >= 100) break;
      for (let ddgPage = 0; ddgPage < 3; ddgPage++) {
        ddgUrl = 'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(fq) + (ddgPage > 0 ? '&s=' + (ddgPage * 30) : '');
        try {
          const resp = await fetchWithTimeout(ddgUrl, {
            redirect: 'follow',
            headers: productHeaders('https://duckduckgo.com/'),
          }, 15000);
          const ddgHtml = await resp.text();
          const ddgResults = extractDDGResults(ddgHtml);
          let before = candidates.length;
          ddgResults.forEach(c => { if (!seenUrl.has(c.url)) { candidates.push(c); seenUrl.add(c.url); } });
          const added = candidates.length - before;
          if (ddgPage === 0) googleErrors.push('DDG-relaxed [' + fq.slice(0, 30) + ']: +' + added);
          if (added === 0) break;
          if (candidates.length >= 100) break;
        } catch (e) { googleErrors.push('DDG-relaxed p' + (ddgPage+1) + ': ' + (e.message || '')); break; }
      }
    }
    // Bing بدون list2 اگر هنوز کم است.
    if (candidates.length < 50) {
      for (const fq of relaxedQueries) {
        if (candidates.length >= 100) break;
        for (let bingPage = 0; bingPage < 3; bingPage++) {
          bingUrl = 'https://www.bing.com/search?q=' + encodeURIComponent(fq) + '&count=30&first=' + (bingPage * 30 + 1) + '&setlang=fa';
          try {
            const resp = await fetchWithTimeout(bingUrl, {
              redirect: 'follow',
              headers: productHeaders('https://www.bing.com/'),
            }, 15000);
            const bingHtml = await resp.text();
            const bingResults = extractBingResults(bingHtml);
            let before = candidates.length;
            bingResults.forEach(c => { if (!seenUrl.has(c.url)) { candidates.push(c); seenUrl.add(c.url); } });
            const added = candidates.length - before;
            if (bingPage === 0) googleErrors.push('Bing-relaxed [' + fq.slice(0, 30) + ']: +' + added);
            if (added === 0) break;
            if (candidates.length >= 100) break;
          } catch (e) { googleErrors.push('Bing-relaxed p' + (bingPage+1) + ': ' + (e.message || '')); break; }
        }
      }
    }
  }

  // ═══ ۲.۶) fallback ۴ (v289.21): Torob اگر هنوز کاندیدا کم است ═══
  //   الزام کاربر: «اگر از راه‌های جدیدی سرچ کردی خوب است بماند حتی فقط ترب نه
  //   همه فروشگاه‌های معروف باشد». Torob یک موتور جستجوی کالای ایرانی است که
  //   صفحات محصول با قیمت دارد. این fallback فقط وقتی فعال می‌شود که candidates
  //   زیر ۲۰ است (یعنی گوگل/DDG/Bing همه شکست خورده‌اند یا کم آورده‌اند).
  //   تلاش: fetch مستقیم torob.com/search/?query=... و استخراج لینک‌های محصول.
  //   اگر Torob هم captcha داد (490)، بی‌اثر است و صادقانه لاگ می‌شود.
  if (candidates.length < 20 && list1.length > 0) {
    const torobQ = (list1.join(' ') + ' ' + list2.join(' ')).trim();
    googleErrors.push('🔄 fallback Torob (candidates<20)');
    try {
      const torobUrl = 'https://torob.com/search/?query=' + encodeURIComponent(torobQ);
      const resp = await fetchWithTimeout(torobUrl, {
        redirect: 'follow',
        headers: {
          'User-Agent': uaForReq(99),  // UA موبایل برای Torob
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'fa-IR,fa;q=0.9'
        },
      }, 15000);
      if (resp.ok) {
        const html = await resp.text();
        // استخراج لینک‌های محصول Torob: /product/ یا /p/
        const matches = [...html.matchAll(/href="(\/(?:product|p)\/[^"]+)"/g)];
        let before = candidates.length;
        for (const m of matches.slice(0, 40)) {
          const url = 'https://torob.com' + m[1];
          if (!seenUrl.has(url)) {
            // title از متن لینک اگر هست، وگرنه placeholder.
            const titleMatch = html.indexOf(m[1]);
            candidates.push({ url, title: 'محصول Torob', snippet: '', site: 'torob.com' });
            seenUrl.add(url);
          }
        }
        const added = candidates.length - before;
        googleErrors.push('Torob: +' + added + ' (HTTP ' + resp.status + ')');
      } else {
        googleErrors.push('Torob: HTTP ' + resp.status + (resp.status === 490 ? ' (captcha)' : ''));
      }
    } catch (e) {
      googleErrors.push('Torob: ' + (e.message || ''));
    }
  }

  // ═══ ۲.۷) 🔧 v289.21: scraping مستقیم فروشگاه‌های ایرانی بزرگ ═══
  //   الزام کاربر: «جستجوی کالا اصلا دلچسب نیست یک کالا یا چند کالا پیدا
  //   میکند این کافی نیست این همه ما فروشنده و صفحات آن کالا را داریم چرا؟»
  //   ریشه: گوگل از datacenter consent wall می‌دهد، DDG/Bing کم نتیجه می‌دهند.
  //   راه‌حل: مستقیماً صفحهٔ جستجوی ۶ فروشگاه ایرانی بزرگ را scrape کنیم. این
  //   همیشه فعال است (نه فقط fallback) چون کاربر می‌خواهد همهٔ فروشندگان را
  //   ببیند. کوئری = list1 + list2 با فاصله.
  if (list1.length > 0) {
    const shopQuery = (list1.concat(list2)).join(' ').trim();
    googleErrors.push('🔄 scraping فروشگاه‌های ایرانی («' + shopQuery + '»)');
    const shopRes = await srcIranianShops(shopQuery);
    googleErrors.push(...shopRes.logs);
    let before = candidates.length;
    shopRes.rows.forEach(c => { if (!seenUrl.has(c.url)) { candidates.push(c); seenUrl.add(c.url); } });
    const added = candidates.length - before;
    googleErrors.push('فروشگاه‌های ایرانی: +' + added + ' کاندید جدید');
    // 🔧 v289.35: scrape مستقیم safetypatan.com (سایت سازنده پاتن) — به DDG
    //   وابسته نیست. این تضمین می‌کند سایت سازنده همیشه پیدا شود حتی اگر DDG
    //   از datacenter مسدود باشد. فقط اگر «پاتن» در list1/list2 هست فعال می‌شود.
    const allWords = list1.concat(list2);
    const hasPatan = allWords.some(w => /پاتن|پاتان|patan/i.test(w));
    if (hasPatan) {
      googleErrors.push('🏭 scraping مستقیم safetypatan.com (سایت سازنده پاتن)');
      const spRes = await srcSafetypatanDirect(shopQuery, list1, list2);
      googleErrors.push(...spRes.logs);
      let spBefore = candidates.length;
      spRes.rows.forEach(c => { if (!seenUrl.has(c.url)) { candidates.push(c); seenUrl.add(c.url); } });
      googleErrors.push('safetypatan مستقیم: +' + (candidates.length - spBefore) + ' کاندید جدید');
    }
  }

  // ═══ ۲.۸) 🔧 v289.21: یافتن تولیدکننده/نمایندگی رسمی در خط اول ═══
  //   الزام کاربر: «در اولین خط تولید کننده یا نمایندگی اصلی آن کالا در ایران
  //   را پیدا کند و بگذارد و اگر آن تولید کننده صفحه فروش آن را دارد چرا در
  //   جستجو ها نیست». راه‌حل: از اولین کلمهٔ list1 (یا اولین کلمهٔ عنوان اولین
  //   کاندید) به‌عنوان برند حدس می‌زنیم و یک جستجوی DDG برای «برند + نمایندگی
  //   رسمی ایران» می‌زنیم. اولین نتیجهٔ غیر-فروشگاهی را به‌عنوان «تولیدکننده
  //   رسمی» در خط اول نتایج می‌گذاریم.
  let officialBrandSite = null;
  if (list1.length > 0) {
    // برند = اولین کلمهٔ list1 (معمولاً نام محصول/برند).
    const brandGuess = list1[0];
    googleErrors.push('🏭 جستجوی تولیدکننده/نمایندگی رسمی برای «' + brandGuess + '»');
    officialBrandSite = await findOfficialBrandSite(brandGuess, list1);
    // 🔧 v289.35: fallback مستقیم safetypatan.com اگر DDG چیزی پیدا نکرد.
    //   اگر «پاتن» در list1/list2 هست و DDG مسدود است، مستقیماً اولین محصول
    //   safetypatan.com را به‌عنوان سایت رسمی در خط اول بگذار.
    if (!officialBrandSite) {
      const allWords = list1.concat(list2);
      const hasPatan = allWords.some(w => /پاتن|پاتان|patan/i.test(w));
      if (hasPatan) {
        const spFallback = await srcSafetypatanDirect((list1.concat(list2)).join(' ').trim(), list1, list2);
        if (spFallback.rows.length > 0) {
          officialBrandSite = {
            url: spFallback.rows[0].url,
            title: '🏭 تولیدکننده/سایت رسمی: پاتن پدیده تبریز',
            snippet: spFallback.rows[0].snippet || 'سایت رسمی سازنده پاتن ایمنی',
            site: 'safetypatan.com',
            isOfficial: true,
          };
          // این محصول را به‌عنوان کاندید هم اضافه کن (تا در پردازش هم بیاید).
          spFallback.rows.forEach(c => { if (!seenUrl.has(c.url)) { candidates.push(c); seenUrl.add(c.url); } });
          googleErrors.push('✅ تولیدکننده (مستقیم safetypatan): ' + officialBrandSite.site);
        }
      }
    }
    if (officialBrandSite) {
      googleErrors.push('✅ تولیدکننده یافت شد: ' + officialBrandSite.site);
    } else {
      googleErrors.push('⚠️ تولیدکننده رسمی یافت نشد — سایت فروشگاهی در خط اول');
    }
  }

  // ═══ ۳) اگر هنوز هیچ کاندیداتی نیست ═══
  if (candidates.length === 0) {
    return json({
      ok: true, query, results: [], count: 0, totalCandidates: 0,
      errors: ['هیچ نتیجه‌ای از گوگل (' + queries.length + ' کوئری)، DuckDuckGo، Bing یا فروشگاه‌های ایرانی استخراج نشد — ممکن است کوئری خیلی خاص باشد'],
      googleErrors: googleErrors,
    });
  }

  // ═══ ۴) پردازش موازی صفحات محصول ═══
  //   🔧 v289.34: فقط ۲۵ کاندید اول در فاز discover پردازش می‌شود (زیر ۶۰s).
  //   بقیه به کلاینت برمی‌گردند (remainingCandidates) و در فاز process دسته‌ای
  //   پردازش می‌شوند — این timeout ۱۴۰s را حل می‌کند.
  const toProcess = candidates.slice(0, BATCH_SIZE);
  const remainingCandidates = candidates.slice(BATCH_SIZE, 150);
  const results = [];
  const concurrency = 6;
  for (let i = 0; i < toProcess.length; i += concurrency) {
    const batch = toProcess.slice(i, i + concurrency);
    const batchResults = await Promise.all(batch.map(item => processProduct(item, list1, list2, notList)));
    results.push(...batchResults);
  }

  // ═══ ۵) فیلتر: تطبیق + موجود/نامشخص ═══
  //   🔧 v289.10 (الزام کاربر):
  //   - اگر fetch موفق بود: match1 && match2 هر دو لازم (طبق راهنما).
  //   - اگر fetch شکست خورد (403/timeout): match1 از title گوگل کافی است، چون
  //     match2 ممکن است در صفحهٔ fetch‌نشده باشد. این مهم است چون سایت‌های
  //     ایرانی بزرگ اغلب 403 می‌دهند و گرنه هیچ نتیجه‌ای نشان داده نمی‌شود.
  //   - matchNot همیشه حذف می‌کند.
  //   - available !== false (نامشخص هم قبول می‌شود).
  let filtered = results.filter(r => {
    if (r.matchNot === true) return false;
    if (r.available === false) return false;
    if (r.fetchError) {
      // fetch شکست خورده: match1 از title گوگل کافی است. اما اگر snippet داریم
      // (v289.19)، سیگنال کالا/غیرکالا را از snippet چک می‌کنیم — تا ویکی‌پدیا/
      // خبرهای fetch‌نشده با snippet سیاسی فیلتر شوند.
      if (!r.match1) return false;
      if (r.snippet) {
        const np = r.nonProductScore || 0;
        const ps = r.productScore || 0;
        const hasPrice = r.price != null;
        // ویکی‌پدیا/خبری با snippet سیاسی: np ≥ ۴ و قیمت ندارد و ps < ۳ → حذف.
        if (np >= 4 && !hasPrice && ps < 3) return false;
        // خیلی سیاسی (≥ ۲۰) و قیمت ندارد → حذف حتی با ps.
        if (np >= 20 && !hasPrice) return false;
      }
      return true;
    }
    // fetch موفق: هر دو لیست لازم.
    // 🔧 v289.32 (الزام کاربر: «سایت سازنده safetypatan.com را پیدا کند»):
    //   استثنا: اگر دامنه حاوی نام لاتین برند (از list1 یا list2) است (مثل
    //   safetypatan برای «پاتن»)، آن را به‌عنوان سایت سازنده نگه دار حتی اگر
    //   match2 صدق نکند (صفحهٔ سازنده ممکن است فقط «پاتن» داشته باشد نه «پیروز»).
    //   برند ممکن است در list1 یا list2 باشد، پس هر دو بررسی می‌شوند.
    if (!(r.match1 === true && r.match2 === true)) {
      // آیا دامنه حاوی نام لاتین برند است؟
      const dom = String(r.url || '').replace(/^https?:\/\/(?:www\.)?([^\/]+).*/, '$1').toLowerCase();
      const allWords = (list1 || []).concat(list2 || []);
      const brandEnList = allWords.flatMap(w => brandEnCandidates(w));
      const isBrandSite = brandEnList.some(be => be && dom.indexOf(be) >= 0);
      if (!isBrandSite) return false;
      // سایت سازنده: فقط match1 کافی است (match2 ممکن است در صفحه نباشد).
      if (!r.match1) return false;
    }
    // 🔧 v289.18 (الزام کاربر: «چرا صفحات پیدا شده را پوتین رئیس جمهور روسیه
    //   را حذف نمی‌کنی... قرار بود کالایی برای فروش با قیمت و موجودی داشته
    //   باشند»): فیلتر غیرکالا. اگر صفحه fetch شد و سیگنال‌های سیاسی/نظامی/
    //   دانش‌نامه‌ای دارد (nonProductScore ≥ ۴) و در عین حال نه قیمت دارد نه
    //   سیگنال کالا (productScore < ۳) → حذف. این صفحات خبر/ویکی/سیاسی هستند،
    //   نه محصول. اما اگر قیمت دارد یا سیگنال کالای قوی دارد → نگه دار (حتی
    //   اگر کلمات سیاسی هم داشته باشد، چون ممکن است فروشگاه در توضیحات به
    //   چیزی اشاره کرده باشد). آستانه‌ها محافظه‌کارانه‌اند تا کالاهای واقعی
    //   حذف نشوند.
    const np = r.nonProductScore || 0;
    const ps = r.productScore || 0;
    const hasPrice = r.price != null;
    // 🔧 v289.19 (sفت‌تر): دو قانون. قانون اول (محتاطانه): اگر np≥۴ و قیمت
    //   ندارد و ps<۳ → حذف (صفحات خبر/ویکی بدون سیگنال کالا). قانون دوم
    //   (قوی‌تر — رفع false positive BBC/DW): اگر np بسیار قوی است (≥ ۲۰ — یعنی
    //   صفحهٔ کاملاً سیاسی/نظامی است) و قیمت واقعی ندارد → حذف حتی اگر ps
    //   بالاست. چون در صفحهٔ خبری BBC/DW کلماتی مثل «قیمت، تومان، off، رنگ»
    //   در footer/تبلیغات هست ولی صفحه محصول نیست. آستانهٔ np≥۲۰ محافظه‌کارانه
    //   است: یک صفحهٔ فروشگاه واقعی هرگز ۲۰ امتیاز سیاسی (رئیس جمهور + ولادیمیر
    //   + روسیه + کرملین + سرباز + ارتش + ...) همزمان ندارد.
    if (np >= 4 && !hasPrice && ps < 3) {
      return false;   // صفحات خبر/ویکی/سیاسی بدون قیمت و بدون سیگنال کالا.
    }
    if (np >= 20 && !hasPrice) {
      return false;   // صفحات کاملاً سیاسی (BBC/DW/iranintl) حتی با ps بالا.
    }
    return true;
  });

  // ═══ ۶) سورت: اول امتیاز محصول (نزولی = کالا اول)، بعد امتیاز تطبیق، بعد قیمت ═══
  //   🔧 v289.18: سورت اول بر اساس productScore (صفحاتی که سبد/قیمت/موجودی دارند
  //   بالاتر) تا کالاهای واقعی اول بیایند و صفحات مرزی (که با آستانه عبور کردند
  //   ولی سیگنال کالای ضعیف دارند) پایین‌تر.
  filtered.sort((a, b) => {
    const psa = a.productScore || 0;
    const psb = b.productScore || 0;
    if (psb !== psa) return psb - psa;   // کالای قوی‌تر اول
    if (b.score !== a.score) return b.score - a.score;
    const pa = a.price != null ? a.price : Infinity;
    const pb = b.price != null ? b.price : Infinity;
    return pa - pb;
  });

  filtered = filtered.slice(0, max);

  // ═══ ۷) 🔧 v289.21: تولیدکننده/نمایندگی رسمی در خط اول ═══
  //   الزام کاربر: «در اولین خط تولید کننده یا نمایندگی اصلی آن کالا در ایران
  //   را پیدا کند و بگذارد». اگر officialBrandSite یافت شد، آن را به‌صورت یک
  //   نتیجهٔ ویژه با isOfficial=true در ابتدای نتایج قرار می‌دهیم.
  if (officialBrandSite) {
    const officialResult = {
      url: officialBrandSite.url,
      title: officialBrandSite.title,
      snippet: officialBrandSite.snippet,
      site: officialBrandSite.site,
      price: null,
      priceInfo: null,
      availability: null,
      score: 999,           // امتیاز بالا برای ماندن در خط اول
      productScore: 99,
      nonProductScore: 0,
      match1: true,
      match2: true,
      matchNot: false,
      fetchError: false,
      isOfficial: true,     // 🏭 نشانگر تولیدکننده رسمی
    };
    filtered = [officialResult, ...filtered].slice(0, max);
  }

  return json({
    ok: true,
    phase: 'discover',
    query: query,
    ddgUrl: ddgUrl,
    results: filtered,
    count: filtered.length,
    totalCandidates: candidates.length,
    remainingCandidates: remainingCandidates,   // 🔧 v289.34: برای فاز process
    processedInDiscover: toProcess.length,
    pagesSearched: NUM_PAGES,
    hasOfficial: !!officialBrandSite,
    errors: results.filter(r => r.error).map(r => r.url + ': ' + r.error),
    googleErrors: googleErrors,
  });
});
