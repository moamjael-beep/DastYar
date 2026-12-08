// ════════════════════════════════════════════════════════════════════
// 🆕 فایل جامع Edge Function «ev-sync» v287.0 (جفت فایل SQL v287.0)
// ════════════════════════════════════════════════════════════════════
// ▶ هدف: تابع سروری «ev-sync» — رویدادها (F1/Snooker/Tennis) را fetch،
//   فیلتر، پاک‌سازی و در جدول net_events + گروه EVSRV + تسک‌های آینه ذخیره
//   می‌کند. کلاینت v287.0 همین یک تابع را صدا می‌زند.
//
// 🆕 v287.0 — دو تغییر نسبت به v285.0:
//   ① Deno.cron هر ۳۰ دقیقه: تابع حالا خودکار در سرور اجرا می‌شود، بدون
//     نیاز به فراخوانی کلاینت. (Supabase Edge Runtime از Deno.cron پشتیبانی
//     می‌کند — در Deploy فعال است.)
//   ② احیا نسخهٔ FN_VERSION به v287.0 برای تطابق با کلاینت.
//
// ▶ راهنمای استقرار:
//   ۱) Supabase Dashboard → Edge Functions → ev-sync → ویرایش
//   ۲) کل این فایل را در index.ts پیست → Deploy
//   ۳) Secret: SUPABASE_URL و SUPABASE_SERVICE_ROLE_KEY از env پروژه خوانده
//      می‌شوند (پیش‌فرض هستند). برای کارِ Deno.cron این دو حتماً باید set
//      باشند (داشبورد ← Edge Functions ← ev-sync ← Secrets).
//   ۴) پس از Deploy، cron خودکار فعال می‌شود — نیازی به pg_cron نیست (ولی
//      فایل SQL هم pg_cron را ثبت می‌کند به‌عنوان fallback).
//
// ▶ جدول‌ها/سیاست‌ها در فایل ۱ (server-setup-v287.0.sql) ساخته می‌شوند —
//   اول آن فایل را اجرا کنید، بعد این تابع را Deploy کنید.
// ════════════════════════════════════════════════════════════════════
//
// ════════════════════════════════════════════════════════════════════
// 🔧 v283.0 (BA-283.0) — Edge Function سروری «ev-sync» برای Supabase
// ════════════════════════════════════════════════════════════════════
// تغییر نسبت به v282.6 — دو درخواست کاربر:
//   ① «رویدادهای سروری غیرقابل تغییر باشند در تمام کلیدها و محتوای
//     جزییات؛ فقط جزییات باز شود و کاربر ببیند؛ بعد از ۱۲ ساعت انجام‌شده
//     بشود»:
//     • mirrorTasks: تسک آینه که ۱۲ ساعت از شروعش گذشته → done=true +
//       completed_at (PATCH)؛ تسک‌های تازه‌ساختهٔ گذشته از ۱۲ ساعت هم با
//       done=true ساخته می‌شوند. کلاینت هم گارد نمایشی ۱۲ ساعت دارد.
//     • سمت کلاینت: همهٔ دکمه‌ها (انجام/ویرایش/حذف/لغو/معلق/پین/گروه/فوری/
//       مسئول/شخص) برای تسک‌های owner_id='ev-sync' برداشته شد — فقط
//       «جزییات» باز می‌شود و فقط‌خواندنی نمایش داده می‌شود.
//   ② «جستجوی آپارات و آنتن با تنظیمات کاربر هم برای سرور اضافه شود ولی
//     در گروه اضافه نکند؛ هر بار کاربر دستی سروری را می‌فشارد همهٔ
//     جستجوهای صفحه در فضای سرور انجام شود و در پایین صفحه برای اد کردن
//     دستی یا دیدن — اگرچه تکراری در گروه باشد — نمایش داده شود»:
//     • srcAnten دیگر در net_events ذخیره نمی‌شود (گروهِ خودکارِ آنتن
//       حذف شد — تسک‌های آینهٔ یتیم همان‌جا با قانون یتیم پاک می‌شوند).
//     • srcAparat جدید (API واقعی aparatsport.ir — پورتِ پارسر کلاینت).
//     • هر دو با تنظیمات کاربر (کلمات خواسته/ناخواسته + کلید ردهٔ سنی که
//       کلاینت می‌فرستد) فیلتر می‌شوند و در پاسخ به‌صورت آرایهٔ manual
//       برمی‌گردند — بدون ذخیره، بدون گروه؛ کلاینت در «بخش پایین» پنل با
//       دکمهٔ افزودن دستی (حتی تکراری) و دیدن نشان می‌دهد.
// تغییر نسبت به v282.5 — فارسی‌سازی کامل نام‌ها/تورنمنت‌ها + رفع باگ فاحش
//   jalali (تقویم ICU) + ستون query + purgeStale + قانون یتیم.
// تغییر نسبت به v281 — بدون Secret (کلید از apikey) + پاک‌سازی گذشته‌ها.
// این فایل متنِ مرجع استقرار است (راهنمای سروری برنامه به همین فایل
// ارجاع می‌دهد). راه‌اندازی: داشبورد → Edge Functions → Deploy a new
// function → Via Editor → Name = ev-sync → کل متن main.ts را با همین
// فایل جایگزین → Deploy. Secret لازم نیست (اختیاری فقط برای کرون).
// ════════════════════════════════════════════════════════════════════

// ── ۱) ثابت‌ها ─────────────────────────────────────────────────────
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, GET, OPTIONS',
};
const FN_VERSION = 'v289.27-2026-12-07-per-user-symbols';
// 🔧 v289.21 (الزام کاربر: per-user): EVSRV_CODE به‌جای ثابت، متغیر mutable است
// که در handler بر اساس uid کاربر ست می‌شود (EVSRV-<uid>). اگر uid نیست، fallback
// به EVSRV (قدیمی). همهٔ توابع از همین متغیر می‌خوانند.
let EVSRV_CODE = 'EVSRV';          // کد دعوت گروه رویدادها (per-user — v289.21)
// 🔧 v289.27: uid صریح کاربر برای ست کردن user_id در net_events و net_symbols.
let EVSRV_UID = '';                // per-user — برای فیلتر دقیق‌تر از group_code
const FSIGN = 'SW9D1eZo';           // هدر فید فلش‌اسکور (سرور آزاد می‌فرستد)

// 🔧 ① v282.1: خواندن env با API درست — Deno.env.get (نه property!)
// قبلاً DB.SUPABASE_URL می‌خواند که روی Deno.env همیشه undefined بود.
function envGet(name: string): string {
  try {
    const D = (globalThis as any).Deno;
    if (D && D.env && typeof D.env.get === 'function') return D.env.get(name) || '';
    const P = (globalThis as any).process;
    if (P && P.env) return P.env[name] || '';
  } catch (e) { /* مجوز env نبود */ }
  return '';
}

// 🔧 ② v282.1: کلید DB از خودِ درخواست — بدون هیچ Secret‌ای
// ترتیب: Secret service_role (کرون بیرونی) → هدر apikey → Authorization →
// query apikey → env پیش‌فرض تابع‌ها (SUPABASE_ANON_KEY روی Deploy از
// داشبورد خودکار هست).
function resolveKey(req: Request, u: URL): { key: string, src: string } {
  const sr = envGet('SUPABASE_SERVICE_ROLE') || envGet('SUPABASE_SERVICE_ROLE_KEY');
  if (sr) return { key: sr, src: 'Secret service_role' };
  const ak = req.headers.get('apikey') || '';
  if (ak) return { key: ak, src: 'هدر apikey درخواست (RLS باز)' };
  const auth = req.headers.get('authorization') || '';
  if (auth.toLowerCase().indexOf('bearer ') === 0 && auth.slice(7).trim()) {
    return { key: auth.slice(7).trim(), src: 'هدر Authorization درخواست (RLS باز)' };
  }
  const qk = u.searchParams.get('apikey') || '';
  if (qk) return { key: qk, src: 'query-string apikey (RLS باز)' };
  const an = envGet('SUPABASE_ANON_KEY') || envGet('SUPABASE_PUBLISHABLE_KEY');
  if (an) return { key: an, src: 'env پیش‌فرض تابع (anon)' };
  return { key: '', src: 'هیچ' };
}

// آدرس پروژه: host خودِ درخواست؛ env فقط override (برای کرون)
function resolveBaseUrl(u: URL): string {
  const envU = envGet('SUPABASE_URL') || envGet('SUPABASE_PROJECT_URL');
  return (envU || ('https://' + u.host)).replace(/\/$/, '');
}

// فرهنگ‌های فارسی (همان NET-side ولی مینیمال — کافی برای همهٔ موارد اصلی)
const FA = {
  // 🔧 v282.6: فرهنگ بازیکنان بسیار کامل‌تر شد؛ تطبیق در faLookup با
  // کلیدِ طولانی‌ترین اول انجام می‌شود («gary wilson» قبل از «wilson»)
  players: {
    // — تنیس —
    'jannik sinner': 'یانیک سینر', 'sinner': 'یانیک سینر',
    'novak djokovic': 'نوواک دیوکوویچ', 'djokovic': 'نوواک دیوکوویچ',
    'carlos alcaraz': 'کارلوس آلکاراز', 'alcaraz': 'کارلوس آلکاراز',
    'alexander zverev': 'الکساندر زورف', 'zverev': 'الکساندر زورف',
    'daniil medvedev': 'دنیل مدودف', 'medvedev': 'دنیل مدودف',
    'rafael nadal': 'رافائیل نادال', 'nadal': 'رافائیل نادال',
    'stefanos tsitsipas': 'استفانوس تسیسیپاس', 'tsitsipas': 'استفانوس تسیسیپاس',
    'holger rune': 'هولگر رونه', 'rune': 'هولگر رونه',
    'casper ruud': 'کاسپر رود', 'ruud': 'کاسپر رود',
    'taylor fritz': 'تیلور فریتز', 'fritz': 'تیلور فریتز',
    'andrey rublev': 'آندری روبلف', 'rublev': 'آندری روبلف',
    'jack draper': 'جک دراپر', 'draper': 'جک دراپر',
    'ben shelton': 'بن شلتون', 'shelton': 'بن شلتون',
    'lorenzo musetti': 'لورنزو موستی', 'musetti': 'لورنزو موستی',
    'alex de minaur': 'الکس دی مینور', 'de minaur': 'الکس دی مینور', 'minaur': 'الکس دی مینور',
    'hubert hurkacz': 'هوبرت هرکاچ', 'hurkacz': 'هوبرت هرکاچ',
    'alexei popyrin': 'الکسی پوپیرین', 'popyrin': 'الکسی پوپیرین',
    'tommy paul': 'تامی پل',
    'karen khachanov': 'کارن خاچانوف', 'khachanov': 'کارن خاچانوف',
    'grigor dimitrov': 'گریگور دیمیتروف', 'dimitrov': 'گریگور دیمیتروف',
    'marin cilic': 'مارین چیلیچ', 'cilic': 'مارین چیلیچ',
    'auger-aliassime': 'فلیکس اوج-الیاسیم', 'aliassime': 'فلیکس اوج-الیاسیم',
    'sebastian korda': 'سباستین کوردا', 'korda': 'سباستین کوردا',
    'frances tiafoe': 'فرانسیس تیافو', 'tiafoe': 'فرانسیس تیافو',
    'cameron norrie': 'کامرون نوری', 'norrie': 'کامرون نوری',
    'alexander bublik': 'الکساندر بوبلیک', 'bublik': 'الکساندر بوبلیک',
    'arthur fils': 'آرتور فیس', 'fils': 'آرتور فیس',
    'matteo berrettini': 'ماتئو برتینی', 'berrettini': 'ماتئو برتینی',
    // — اسنوکر —
    'ronnie osullivan': 'راننی اوسالیوان', 'osullivan': 'راننی اوسالیوان', 'o\'sullivan': 'راننی اوسالیوان', 'os sullivan': 'راننی اوسالیوان',
    'hossein vafaei': 'حسین وفایی', 'vafaei': 'حسین وفایی',
    'judd trump': 'جاد ترامپ', 'trump': 'جاد ترامپ',
    'mark selby': 'مارک سلبی', 'selby': 'مارک سلبی',
    'neil robertson': 'نیل رابرتسون', 'robertson': 'نیل رابرتسون',
    'mark allen': 'مارک آلن', 'allen': 'مارک آلن',
    'john higgins': 'جان هیگینز', 'higgins': 'جان هیگینز',
    'gary wilson': 'گری ویلسون',
    'kyren wilson': 'کرن ویلسون', 'wilson': 'کرن ویلسون',
    'shaun murphy': 'شان مورفی', 'murphy': 'شان مورفی',
    'stuart bingham': 'استوارت بینگام', 'bingham': 'استوارت بینگام',
    'ding junhui': 'دینگ جونهوی', 'ding': 'دینگ جونهوی',
    'mark williams': 'مارک ویلیامز', 'williams': 'مارک ویلیامز',
    'ali carter': 'علی کارتر', 'carter': 'علی کارتر',
    'robert milkins': 'رابرت میلکینز', 'milkins': 'رابرت میلکینز',
    'barry hawkins': 'بری هاکینز', 'hawkins': 'بری هاکینز',
    'jack lisowski': 'جک لیسوفسکی', 'lisowski': 'جک لیسوفسکی',
    'luca brecel': 'لوکا برسل', 'brecel': 'لوکا برسل',
    'ben woollaston': 'بن وولستون', 'woollaston': 'بن وولستون',
    'ben mertens': 'بن مرتنس', 'mertens': 'بن مرتنس',
    'si jiahui': 'سی جاهوئی',
    'zhang anda': 'ژانگ آندا',
    'xiao guodong': 'شیائو گودونگ',
    'chris wakelin': 'کریس واکلین', 'wakelin': 'کریس واکلین'
  } as Record<string, string>,
  f1hosts: {
    'Qatar': 'قطر', 'United Arab Emirates': 'ابوظبی', 'UAE': 'ابوظبی', 'Abu Dhabi': 'ابوظبی',
    'Australia': 'استرالیا', 'Austria': 'اتریش', 'Azerbaijan': 'آذربایجان', 'Bahrain': 'بحرین',
    'Belgium': 'بلژیک', 'Brazil': 'برزیل', 'Canada': 'کانادا', 'China': 'چین',
    'Great Britain': 'بریتانیا', 'UK': 'بریتانیا', 'Hungary': 'مجارستان', 'Italy': 'ایتالیا',
    'Japan': 'ژاپن', 'Mexico': 'مکزیک', 'Monaco': 'موناکو', 'Netherlands': 'هلند',
    'Singapore': 'سنگاپور', 'Spain': 'اسپانیا', 'USA': 'آمریکا', 'United States': 'آمریکا',
    'France': 'فرانسه', 'Portugal': 'پرتغال', 'Saudi Arabia': 'عربستان', 'Turkey': 'ترکیه'
  } as Record<string, string>,
  f1sess: {
    'FirstPractice': 'تمرین آزاد ۱', 'SecondPractice': 'تمرین آزاد ۲', 'ThirdPractice': 'تمرین آزاد ۳',
    'Qualifying': 'تعیین خط', 'Sprint': 'اسپرینت (مسابقهٔ کوتاه)', 'SprintQualifying': 'تعیین خط اسپرینت',
    'SprintShootout': 'تعیین خط اسپرینت'
  } as Record<string, string>,
  // 🔧 v282.6: نام تورنمنت‌ها (در sub و متن تسک آینه فارسی می‌شود) —
  // کلیدهای بیرون از فرهنگ صادقانه لاتین می‌مانند (ترجمهٔ جعلی ممنوع)
  tours: {
    // — اسنوکر —
    'uk championship': 'قهرمانی بریتانیا',
    'world championship': 'قهرمانی جهان',
    'german masters': 'مسترز آلمان',
    'welsh open': 'اوپن ولز',
    'scottish open': 'اوپن اسکاتلند',
    'english open': 'اوپن انگلستان',
    'northern ireland open': 'اوپن ایرلند شمالی',
    'champion of champions': 'قهرمان قهرمانان',
    'players championship': 'قهرمانی بازیکنان',
    'tour championship': 'قهرمانی تور',
    'international championship': 'قهرمانی بین‌المللی',
    'saudi arabian snooker masters': 'مسترز عربستان', 'saudi arabia masters': 'مسترز عربستان', 'saudi masters': 'مسترز عربستان',
    'shanghai masters': 'مسترز شانگهای',
    'world grand prix': 'گرندپری جهان', 'grand prix': 'گرندپری جهان',
    'championship league': 'لیگ قهرمانی',
    'british open': 'اوپن بریتانیا',
    'world open': 'اوپن جهان',
    'wuhan open': 'اوپن ووهان',
    'xian open': 'اوپن شی‌آن', 'xi an open': 'اوپن شی‌آن',
    'china open': 'اوپن چین',
    'indian open': 'اوپن هند',
    'gibraltar open': 'اوپن جبل‌الطارق',
    'shoot out': 'شوت‌اوت',
    // — تنیس —
    'nitto atp finals': 'فینال‌های ای‌تی‌پی', 'atp finals': 'فینال‌های ای‌تی‌پی',
    'wta finals': 'فینال‌های دبلیوتی‌ای',
    'next gen finals': 'فینال نسل آینده', 'next gen': 'فینال نسل آینده',
    'wimbledon': 'ویمبلدون',
    'australian open': 'اوپن استرالیا',
    'roland garros': 'رولان گاروس', 'french open': 'رولان گاروس',
    'us open': 'اوپن آمریکا',
    'indian wells': 'ایندیان ولز',
    'miami open': 'اوپن میامی',
    'madrid open': 'اوپن مادرید',
    'internazionali': 'اوپن ایتالیا', 'italian open': 'اوپن ایتالیا',
    'national bank open': 'مسترز کانادا', 'canada masters': 'مسترز کانادا', 'canadian open': 'مسترز کانادا',
    'cincinnati': 'سینسیناتی',
    'rolex paris masters': 'مسترز پاریس', 'paris masters': 'مسترز پاریس',
    'monte-carlo': 'مونت‌کارلو', 'monte carlo': 'مونت‌کارلو',
    'barcelona open': 'اوپن بارسلونا',
    'dubai duty free': 'دوبی', 'dubai': 'دوبی',
    'qatar open': 'اوپن قطر', 'doha': 'اوپن قطر',
    'erste bank open': 'اوپن وین', 'vienna open': 'اوپن وین',
    'swiss indoors': 'بازل',
    'united cup': 'یونایتد کاپ',
    'davis cup': 'دیویس کاپ',
    'queens club': 'تنیس کویینز', "queen's club": 'تنیس کویینز',
    'eastbourne': 'ایستبورن',
    'halle': 'هاله',
    'stuttgart': 'اشتوتگارت',
    'hamburg': 'هامبورگ',
    'munich': 'مونیخ',
    'washington': 'واشینگتن',
    'winston salem': 'وینستون‌سیلم',
    'tokyo': 'توکیو',
    'zhuhai': 'ژوهای',
    'astana': 'آستانه',
    'metz': 'متز',
    'chengdu': 'چنگدو',
    'hangzhou': 'هانگژو'
  } as Record<string, string>,
  // 🔧 v282.6: نام دورها (اسنوکر) — longest-first تطبیق؛ «final» فقط وقتی
  // می‌گیرد که «quarter-final»/«semi-final» نگرفته باشند
  rounds: {
    'last 128': 'مرحلهٔ مقدماتی',
    'last 64': 'مرحلهٔ ۶۴ نفره',
    'last 32': 'مرحلهٔ ۳۲ نفره',
    'last 16': 'مرحلهٔ ۱۶ نفره', 'last sixteen': 'مرحلهٔ ۱۶ نفره',
    'quarter-final': 'یک‌چهارم نهایی', 'quarter final': 'یک‌چهارم نهایی', 'quarters': 'یک‌چهارم نهایی',
    'semi-final': 'نیمه‌نهایی', 'semi final': 'نیمه‌نهایی', 'semis': 'نیمه‌نهایی',
    'round robin': 'مرحلهٔ گروهی',
    'first round': 'دور اول', 'round 1': 'دور اول',
    'second round': 'دور دوم', 'round 2': 'دور دوم',
    'third round': 'دور سوم', 'round 3': 'دور سوم',
    'final': 'فینال'
  } as Record<string, string>
};
const FA_DIGITS = ['۰','۱','۲','۳','۴','۵','۶','۷','۸','۹'];
function toFaDigits(s: string): string { return String(s).replace(/[0-9]/g, d => FA_DIGITS[+d]); }

// 🔧 v282.2: فرهنگ fa→en برای سرچ — ورودی فارسی کاربر (مثل «یانیک سینر»)
// به عبارت لاتینِ قابل‌سرچ ترجمه می‌شود؛ کلیدهای بلندتر اول‌اند تا
// «یانیک سینر» قبل از «سینر» ترجمه شود (partial match با indexOf).
const FA_EN: Record<string, string> = {
  'یانیک سینر': 'sinner', 'سینر': 'sinner',
  'نوواک دیوکوویچ': 'djokovic', 'دیوکوویچ': 'djokovic',
  'کارلوس آلکاراز': 'alcaraz', 'آلکاراز': 'alcaraz',
  'الکساندر زورف': 'zverev', 'زورف': 'zverev',
  'دنیل مدودف': 'medvedev', 'مدودف': 'medvedev',
  'رافائیل نادال': 'nadal', 'نادال': 'nadal',
  'استفانوس تسیسیپاس': 'tsitsipas', 'تسیسیپاس': 'tsitsipas',
  'هولگر رونه': 'rune', 'رونه': 'rune',
  'کاسپر رود': 'ruud', 'رود': 'ruud',
  'تیلور فریتز': 'fritz', 'فریتز': 'fritz',
  'آندری روبلف': 'rublev', 'روبلف': 'rublev',
  'جک دراپر': 'draper', 'دراپر': 'draper',
  'بن شلتون': 'shelton', 'شلتون': 'shelton',
  'لورنزو موستی': 'musetti', 'موستی': 'musetti',
  'الکس دی مینور': 'de minaur', 'دی مینور': 'de minaur',
  'هوبرت هرکاچ': 'hurkacz', 'هرکاچ': 'hurkacz',
  'حسین وفایی': 'hossein vafaei', 'وفایی': 'hossein vafaei',
  'جاد ترامپ': 'judd trump', 'ترامپ': 'judd trump',
  'راننی اوسالیوان': 'ronnie osullivan', 'اوسالیوان': 'ronnie osullivan',
  'مارک سلبی': 'mark selby', 'سلبی': 'mark selby'
};
// ورودی نالاتین → ترجمه با فرهنگ؛ نامعلوم → متن اصلی + پیام صادقانه
function searchTerm(raw: string): { term: string, note: string } {
  const q = String(raw || '').trim();
  if (!q) return { term: 'sinner', note: '' };
  if (!/[^\x00-\x7F]/.test(q)) return { term: q, note: '' };   // لاتین — همان
  for (const k of Object.keys(FA_EN)) {
    if (q.indexOf(k) >= 0) return { term: FA_EN[k], note: 'نام فارسی «' + q + '» → سرچ با «' + FA_EN[k] + '»' };
  }
  return { term: q, note: 'نام فارسی در فرهنگ ترجمه نیست — سرچ با متن اصلی (معمولاً بی‌نتیجه؛ نام لاتین مثل Sinner را امتحان کنید)' };
}

// ── ۲) UTC → تهران + تاریخ شمسی (بدون کتابخانه — الگوریتم بروجردی) ──
function tehranParts(utcIso: string): { date: string, time: string } {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const p: any = {};
  f.formatToParts(new Date(utcIso)).forEach((x: any) => { p[x.type] = x.value; });
  let h = parseInt(p.hour, 10); if (h === 24) h = 0;
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${String(h).padStart(2,'0')}:${p.minute}` };
}
// 🔧 v282.6 — باگ تاریخ شمسی کامل اصلاح شد: الگوریتم دستی قبلی دو واریانت
// گاه‌شماری را قاطی کرده بود (gy کم نمی‌شد و زنجیرهٔ mod ها خراب بود) و
// خروجی کاملاً غلط می‌داد (مثلاً 2026-11-28 → «۱۹۸۹/۲۵۱/۳۲۶» به‌جای
// «۱۴۰۵/۰۹/۰۷»). حالا تقویم رسمی فارسی ICU (Intl DateTimeFormat با
// ca-persian) — مرجع و دقیق برای تمام بازهٔ امروزی (۱۱۷۸–۱۶۳۳ ق).
function jalali(ymd: string): string {
  const p = String(ymd || '').split('-').map(Number);
  if (!p[0] || !p[1] || !p[2]) return '';
  try {
    // ظهر UTC → هیچ منطقه‌زمانی سروری روز را جابه‌جا نمی‌کند
    const f = new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn', { year: 'numeric', month: 'numeric', day: 'numeric' });
    const o: Record<string, string> = {};
    f.formatToParts(new Date(Date.UTC(p[0], p[1] - 1, p[2], 12))).forEach((x: any) => { o[x.type] = String(x.value); });
    const y = (o.year || '').replace(/\D/g, '');
    const m = (o.month || '').replace(/\D/g, '');
    const d = (o.day || '').replace(/\D/g, '');
    if (!y || !m || !d) return '';
    return toFaDigits(y + '/' + m.padStart(2, '0') + '/' + d.padStart(2, '0'));
  } catch (e) { return ''; }
}
function rowFromUtc(utcIso: string, title: string, sub: string, src: string, query?: string) {
  const t = tehranParts(utcIso);
  return { date: t.date, time: t.time, dateJ: jalali(t.date), title, sub, src, query: query || '' };
}

// ── ۳) fetch سروری با timeout + زنجیرهٔ واسطه (روش یکسان v280) ───
// 🔧 v289.26 (قانون ۱۱ — «دیروز کار می‌کرد، امروز نه»): ریشهٔ hang پیدا شد —
//   api.allorigins.win down شده بود. زنجیرهٔ پشت‌سرهمِ ۶ واسطه × ۸s = ۴۸s
//   برای هر منبعِ failشده → کل تابع hang. راه‌حل: ۱) واسطه‌ها به‌جای پشت‌سرهم،
//   همزمان (Promise.race) امتحان می‌شوند — اولین جوابِ موفق برنده، بقیه cancel.
//   ۲) allorigins از زنجیره حذف شد (down شده). ۳) User-Agent مرورگر به fetchT
//   اضافه شد (WST با هدر سالم است، بدون هدر ۴۰۳).
const UA_BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
async function fetchT(u: string, hdrs: Record<string,string> | null, ms: number): Promise<{ ok: boolean, status: number, text: string, err: string }> {
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), ms);
  try {
    // 🔧 v289.26: User-Agent مرورگر پیش‌فرض (مگر اینکه هدر سفارشی ارث برده باشد)
    const finalHdrs: Record<string,string> = { 'User-Agent': UA_BROWSER, 'Accept': 'application/json, text/plain, */*' };
    if (hdrs) for (const k of Object.keys(hdrs)) finalHdrs[k] = hdrs[k];
    const r = await fetch(u, { headers: finalHdrs, signal: ctl.signal });
    const t = await r.text();
    clearTimeout(to);
    return { ok: true, status: r.status, text: t, err: '' };
  } catch (e: any) {
    clearTimeout(to);
    return { ok: false, status: 0, text: '', err: String((e && e.message) || e) };
  }
}
// 🔧 v289.26: واسطه‌ها — allorigins حذف (down شده). بقیه با Promise.race همزمان.
const RELAYS = [
  (u: string) => 'https://proxy.corsfix.com/?' + u,
  (u: string) => 'https://r.jina.ai/' + u,
  (u: string) => 'https://api.cors.lol/?url=' + encodeURIComponent(u),
  (u: string) => 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(u),
];
// مستقیم اول؛ اگر شکست → همهٔ واسطه‌ها همزمان (Promise.race) — اولین جواب برنده.
async function getJson(u: string, hdrs?: Record<string,string>): Promise<any> {
  let r = await fetchT(u, hdrs, 12000);
  if (r.ok && r.status === 200 && r.text) { try { return JSON.parse(r.text); } catch (e) { /* نه JSON — واسطه */ } }
  if (hdrs && Object.keys(hdrs).length) return null;   // واسطه‌های عمومی هدر سفارشی فوروارد نمی‌کنند
  // 🔧 v289.26: همزمان — هر کدام ۸s timeout، اولین ۲۰۰/جواب برنده. اگر همه fail
  //   شدند، null برمی‌گردد (نه ۴۸s hang).
  const tries = RELAYS.map((mk) => fetchT(mk(u), {}, 8000).then((rr) => {
    if (rr.ok && rr.status === 200 && rr.text) {
      let t = rr.text;
      try { const j = JSON.parse(t); if (j && typeof j.contents === 'string') t = j.contents; } catch (e) { /* خام */ }
      try { return JSON.parse(t); } catch (e2) { /* بدنهٔ فید متن است */ }
    }
    return null;
  }));
  // اولین non-null برنده؛ اگر همه null → null
  return new Promise<any>((resolve) => {
    let pending = tries.length;
    if (pending === 0) return resolve(null);
    for (const p of tries) {
      p.then((v) => {
        if (v !== null) resolve(v);
        else { pending--; if (pending === 0) resolve(null); }
      }).catch(() => { pending--; if (pending === 0) resolve(null); });
    }
  });
}
// فید متنی فلش‌اسکور (p_) — مستقیم با هدر؛ متن خام (حتی خالی = جواب واقعی)
async function getFeedText(u: string): Promise<string | null> {
  const r = await fetchT(u, { 'x-fsign': FSIGN }, 10000);
  if (r.ok) return r.text;   // 200 (حتی 0-byte) یا خطای HTML-401 (متن <HTML>)
  return null;
}

// ── ۴) پنج منبع — همان منطق کلاینت ولی سمت سرور ────────────────────
type EvRow = { date: string, time: string, dateJ: string, title: string, sub: string, src: string, query: string };

async function srcSnooker(name: string): Promise<{ rows: EvRow[], log: string[] }> {
  const log: string[] = []; const rows: EvRow[] = [];
  try {
    // 🔧 v289.35 (الزام کاربر: «صفحه wst.tv/tournaments/ را بگرد — ۲ تورنمنت فعال
    //   وجود دارد روی view matches and draw کلیک کن حسین وفایی را میبینی»):
    //   ریشهٔ مشکل v289.34: /v2/ بدون پارامتر فقط فصل ۲۰۲۴/۲۰۲۵ را برمی‌گرداند،
    //   نه فصل فعلی. API واقعی WST: /v2/?season=YYYY که فصلِ شروع‌شده از ژوئن YYYY
    //   را برمی‌گرداند (مثلاً season=2026 → تورنمنت‌های ژوئن ۲۰۲۶ تا می ۲۰۲۷).
    //   فصل اسنوکر در ژوئن شروع می‌شود، پس:
    //     - اگر ماه >= ژوئن (۶): فصل فعلی = سال جاری.
    //     - اگر ماه < ژوئن: فصل فعلی = سال قبل (فصل هنوز در جریان است).
    //   هر دو فصل (فعلی + قبلی) fetch می‌شوند تا هیچ تورنمنتی از قلم نیفتد.
    const now = new Date();
    const yr = now.getUTCFullYear();
    const mo = now.getUTCMonth() + 1;   // ۱-۱۲
    const curSeason = mo >= 6 ? yr : yr - 1;
    const prevSeason = curSeason - 1;
    const BASE = 'https://tournaments.snooker.web.gc.wstservices.co.uk/v2/';
    // فصل فعلی و قبلی را به‌صورت موازی fetch کن.
    const [curRes, prevRes] = await Promise.all([
      getJson(BASE + '?season=' + curSeason),
      getJson(BASE + '?season=' + prevSeason),
    ]);
    const curItems = ((curRes && curRes.data) || []);
    const prevItems = ((prevRes && prevRes.data) || []);
    // merge + dedup بر اساس id.
    const byId: Record<string, any> = {};
    for (const t of curItems.concat(prevItems)) {
      const id = String((t && t.id) || '');
      if (id && !byId[id]) byId[id] = t;
    }
    const items = Object.values(byId);
    const nowMs = Date.now();
    const mapT = (t: any) => {
      const a = (t.attributes || {});
      return { id: String(t.id || ''), name: String(a.name || ''), startDate: String(a.startDate || ''), endDate: String(a.endDate || ''), matchCount: a.matchCount || 0 };
    };
    const mapped = items.map(mapT);
    // فیلتر: matchCount>0 (یعنی «view matches and draw» دارد) و endDate >= امروز-۳۰روز
    // (آینده، در حال اجرا، یا تازه‌تمام‌شده). سورت بر اساس startDate نزولی (جدیدترین/آینده اول).
    const sinceMs = nowMs - 30 * 86400000;
    let withMatches = mapped
      .filter((t: any) => t.matchCount > 0 && t.id)
      .filter((t: any) => { const ed = Date.parse(t.endDate); return !isNaN(ed) && ed >= sinceMs; })
      .sort((a: any, b: any) => (a.startDate < b.startDate ? 1 : -1));
    if (withMatches.length === 0) {
      // fallback: ۱۸۰ روز (فاصلهٔ بین تورنمنت‌ها).
      const since180 = nowMs - 180 * 86400000;
      withMatches = mapped
        .filter((t: any) => t.matchCount > 0 && t.id)
        .filter((t: any) => { const ed = Date.parse(t.endDate); return !isNaN(ed) && ed >= since180; })
        .sort((a: any, b: any) => (a.startDate < b.startDate ? 1 : -1));
      log.push('WST: ۳۰ روز نتیجه نداد، ۱۸۰ روز بررسی شد');
    }
    withMatches = withMatches.slice(0, 25);   // حداکثر ۲۵ تورنمنت اخیر/آینده (محدودیت زمانی)
    log.push('WST فصل ' + curSeason + '/' + prevSeason + ': ' + withMatches.length + ' تورنمنت دارای بازی (از ' + items.length + ')');
    const toks = String(name || '').toLowerCase().split(/\s+/).filter(Boolean);
    const seen: Record<string, boolean> = {};
    for (const t of withMatches) {
      if (rows.length >= 15) break;
      try {
        const det = await getJson(BASE + t.id);
        const ms = ((det && det.data && det.data.attributes) || {}).matches || [];
        const ta = (det && det.data && det.data.attributes) || {};
        const tourName = ta.name || t.name;
        for (const m of ms) {
          const nm = String(m.name || '').toLowerCase();
          if (!toks.length || !toks.every((tk: string) => nm.indexOf(tk) >= 0)) continue;
          const stRaw = String(m.startDateTime || '').replace(' ', 'T') + 'Z';
          const st = Date.parse(stRaw);
          if (isNaN(st)) continue;
          // فقط بازی‌های آینده (Scheduled) یا تازه‌تمام‌شده (برای لااقب داشتن چیزی).
          const status = String(m.status || '');
          if (status !== 'Scheduled' && status !== 'In Progress' && st < now - 86400000) continue;
          if (seen[m.matchID]) continue;
          seen[m.matchID] = true;
          const hp = m.homePlayer || {}, ap = m.awayPlayer || {};
          const n1 = ((hp.firstName || '') + ' ' + (hp.surname || '')).trim();
          const n2 = ((ap.firstName || '') + ' ' + (ap.surname || '')).trim();
          rows.push(rowFromUtc(new Date(st).toISOString(),
            '🎱 اسنوکر: ' + faName(n1) + ' — ' + faName(n2),
            (faTour(String(tourName || '')) || '') + (m.round ? ' | ' + faRound(String(m.round)) : ''),
            'wst.tv', normName(name)));
        }
      } catch (e: any) { /* ادامهٔ تورنمنت بعدی */ }
    }
    rows.sort((a, b) => String(a.date + a.time).localeCompare(String(b.date + b.time)));
    log.push('🎱 اسنوکر: ' + rows.length + ' بازی (آینده/اخیر) برای «' + name + '»');
  } catch (e: any) { log.push('اسنوکر خطا: ' + String((e && e.message) || e)); }
  return { rows, log };
}
// 🔧 v282.6: تطبیق فرهنگ با کلیدِ طولانی‌ترین اول — «gary wilson» قبل از
// «wilson»، «mark allen» قبل از «allen»، «quarter-final» قبل از «final»
function faLookup(dict: Record<string, string>, s: string): string {
  const raw = String(s || '');
  const t = raw.toLowerCase().trim();
  if (!t) return raw;
  const keys = Object.keys(dict).sort((a, b) => b.length - a.length);
  for (const k of keys) if (t.indexOf(k) >= 0) return dict[k];
  return raw;   // نامعلوم → همان متن اصلی — ترجمهٔ جعلی ممنوع (بخش ۶ اسپک)
}
function faName(n: string): string { return faLookup(FA.players, n); }
function faTour(t: string): string { return faLookup(FA.tours, t); }
function faRound(r: string): string { const s = String(r || '').trim(); return s ? faLookup(FA.rounds, s) : ''; }
// پیکربندی نامی نرمال‌شده (برای ستون query — مقایسهٔ تغییر نام/ریست)
function normName(q: string): string { return String(q || '').trim().toLowerCase().replace(/\s+/g, ' '); }

async function srcF1(): Promise<{ rows: EvRow[], log: string[] }> {
  const log: string[] = []; const rows: EvRow[] = [];
  try {
    const d = await getJson('https://api.jolpi.ca/ergast/f1/current/next.json');
    const race = (d && d.MRData && d.MRData.RaceTable && d.MRData.RaceTable.Races || [])[0];
    if (!race) { log.push('Ergast گرندپری نداد'); return { rows, log }; }
    const cEn = (race.Circuit && race.Circuit.Location && race.Circuit.Location.country) || '';
    const cFa = FA.f1hosts[cEn] || cEn;
    const round = race.round || '';
    const yr = new Date().getFullYear();
    log.push('گرندپری بعدی: ' + cFa + (round ? ' — دور ' + round : ''));
    const now = Date.now();
    for (const k of Object.keys(FA.f1sess)) {
      const s = race[k];
      if (!s || !s.date || !s.time) continue;
      const st = Date.parse(s.date + 'T' + String(s.time).replace(/(\.\d+)?Z$/, 'Z'));
      if (isNaN(st) || st < now) continue;
      rows.push(rowFromUtc(new Date(st).toISOString(),
        '🏎️ گرندپری ' + cFa + ' — ' + FA.f1sess[k],
        'فرمول ۱ ' + toFaDigits(String(yr)) + (round ? ' | دور ' + toFaDigits(round) : ''), 'ergast (F1)'));
    }
    const rt = String(race.time || '').replace(/(\.\d+)?Z$/, 'Z');
    if (race.date && rt) {
      const st = Date.parse(race.date + 'T' + rt);
      if (!isNaN(st) && st >= now) {
        rows.push(rowFromUtc(new Date(st).toISOString(),
          '🏎️ گرندپری ' + cFa + ' — مسابقهٔ اصلی',
          'فرمول ۱ ' + toFaDigits(String(yr)) + (round ? ' | دور ' + toFaDigits(round) : ''), 'ergast (F1)'));
      }
    }
    rows.sort((a, b) => String(a.date + a.time).localeCompare(String(b.date + b.time)));
    log.push('F1: ' + rows.length + ' سشن آینده');
  } catch (e: any) { log.push('F1 خطا: ' + String((e && e.message) || e)); }
  return { rows, log };
}

async function srcTennis(q: string): Promise<{ rows: EvRow[], log: string[] }> {
  const log: string[] = []; const rows: EvRow[] = [];
  try {
    // 🔧 v282.2: ورودی فارسی → ترجمه با فرهنگ FA_EN (مثل «یانیک سینر»→sinner)
    const st = searchTerm(q);
    if (st.note) log.push(st.note);
    const s = await getJson('https://s.livesport.services/api/v2/search?l=en&project-id=107&q=' + encodeURIComponent(st.term) + '&sp=2&exact=false&filter=v2');
    const cand = (Array.isArray(s) ? s : []).filter((x: any) => x && x.type && x.type.id === 3 && x.sport && x.sport.id === 2 && x.id);
    if (!cand.length) {
      log.push('بازیکن «' + st.term + '» پیدا نشد' + (/[^\x00-\x7F]/.test(q) ? ' — نام لاتین را امتحان کنید (مثل Sinner)' : ''));
      return { rows, log };
    }
    const best = cand[0];
    log.push('بازیکن: ' + best.name + ' (id ' + best.id + ')');
    // فید p_ — سرور مستقیم با هدر می‌خواند (پرفلایت CORS قانونِ مرورگر است نه سرور!)
    const txt = await getFeedText('https://global.flashscore.ninja/107/x/feed/p_2_0_' + best.id + '_0_en_1');
    if (txt === null) { log.push('فید بازیکن خوانده نشد (شبکه)'); return { rows, log }; }
    // پارس legacy فلش‌اسکور — همان evParseFlashFeed
    const parts = txt.split('¬~');
    let tourn = '';
    const now = Date.now();
    for (const part of parts) {
      if (part.indexOf('ZA÷') === 0) { tourn = part.slice(3).split('¬')[0]; continue; }
      if (part.indexOf('AA÷') !== 0) continue;
      const get = (k: string) => { const m = part.match(new RegExp('(?:^|¬)' + k + '÷([^¬]*)')); return m ? m[1] : ''; };
      const ad = parseInt(get('AD'), 10);
      if (!ad) continue;
      const pxA = String(get('PX') || '').split('/'), pyA = String(get('PY') || '').split('/');
      if (pxA.indexOf(best.id) < 0 && pyA.indexOf(best.id) < 0) continue;
      const st = ad * 1000;
      if (st < now - 30 * 60 * 1000) continue;   // فقط پیش‌رو (گرِیس ۳۰ دقیقه)
      rows.push(rowFromUtc(new Date(st).toISOString(),
        '🎾 تنیس: ' + faName(get('CX') || get('AE') || 'بازیکن ۱') + ' — ' + faName(get('AF') || get('FK') || 'بازیکن ۲'),
        // 🔧 v282.6: نام تورنمنت فارسی می‌شود (ATP Finals → فینال‌های ای‌تی‌پی)
        faTour(tourn), 'tennis24.com', normName(q)));
    }
    rows.sort((a, b) => String(a.date + a.time).localeCompare(String(b.date + b.time)));
    log.push('تنیس: ' + rows.length + ' مسابقهٔ پیش‌رو (فید ' + txt.length + 'B)');
    if (!txt.trim()) log.push('فید خالی — بازیکن فعلاً مسابقهٔ ثبت‌شده‌ای ندارد (جواب واقعی سایت)');
  } catch (e: any) { log.push('تنیس خطا: ' + String((e && e.message) || e)); }
  return { rows, log };
}

// ════════════════════════════════════════════════════════════════════
// 🔧 v289.23 (الزام کاربر: «جستجوی بسکتبال و فوتبال کار نمیکند مگر میشود
//   بارسلونا و لس آنجلس لیکرز بازی بعدی نداشته باشند»): پیاده‌سازی واقعی
//   منابع NBA و فوتبال با ESPN API (رایگان، بدون توکن، CORS باز — تست قانون ۱۱
//   تأیید شد: لیکرز ۵۹ بازی آینده، بارسلونا ۱۶ بازی).
//   - NBA: site.api.espn.com/.../basketball/nba/teams/{slug}/schedule
//   - Soccer: site.api.espn.com/.../soccer/{league}/teams/{id}/schedule
// ════════════════════════════════════════════════════════════════════

const NBA_TEAM_SLUGS: Record<string, string> = {
  'los angeles lakers': 'lal', 'lakers': 'lal', 'لیکرز': 'lal', 'لس آنجلس لیکرز': 'lal',
  'boston celtics': 'bos', 'celtics': 'bos', 'سلتیکس': 'bos', 'بوستون سلتیکس': 'bos',
  'golden state warriors': 'gsw', 'warriors': 'gsw', 'واریرز': 'gsw',
  'brooklyn nets': 'bkn', 'nets': 'bkn',
  'new york knicks': 'nyk', 'knicks': 'nyk',
  'philadelphia 76ers': 'phi', '76ers': 'phi', 'sixers': 'phi',
  'milwaukee bucks': 'mil', 'bucks': 'mil',
  'chicago bulls': 'chi', 'bulls': 'chi',
  'miami heat': 'mia', 'heat': 'mia',
  'dallas mavericks': 'dal', 'mavericks': 'dal', 'mavs': 'dal',
  'denver nuggets': 'den', 'nuggets': 'den',
  'phoenix suns': 'pho', 'suns': 'pho',
  'la clippers': 'lac', 'clippers': 'lac',
  'portland trail blazers': 'por', 'trail blazers': 'por', 'blazers': 'por',
  'sacramento kings': 'sac', 'kings': 'sac',
  'san antonio spurs': 'sa', 'spurs': 'sa',
  'oklahoma city thunder': 'okc', 'thunder': 'okc',
  'utah jazz': 'utah', 'jazz': 'utah',
  'minnesota timberwolves': 'min', 'timberwolves': 'min', 'wolves': 'min',
  'new orleans pelicans': 'no', 'pelicans': 'no',
  'memphis grizzlies': 'mem', 'grizzlies': 'mem',
  'houston rockets': 'hou', 'rockets': 'hou',
  'detroit pistons': 'det', 'pistons': 'det',
  'cleveland cavaliers': 'cle', 'cavaliers': 'cle', 'cavs': 'cle',
  'indiana pacers': 'ind', 'pacers': 'ind',
  'atlanta hawks': 'atl', 'hawks': 'atl',
  'charlotte hornets': 'cha', 'hornets': 'cha',
  'orlando magic': 'orl', 'magic': 'orl',
  'washington wizards': 'wsh', 'wizards': 'wsh',
  'toronto raptors': 'tor', 'raptors': 'tor',
};

// mapping نام تیم فوتبال → {league, id, enName} ESPN. enName برای تطبیق با
//   scoreboard (که نام انگلیسی دارد) استفاده می‌شود — مخصوصاً وقتی کاربر
//   فارسی می‌دهد (مثلاً «بارسلونا» → «barcelona»).
const FB_TEAM_IDS: Record<string, { league: string, id: string, enName: string }> = {
  'barcelona': { league: 'esp.1', id: '83', enName: 'barcelona' }, 'بارسلونا': { league: 'esp.1', id: '83', enName: 'barcelona' }, 'fc barcelona': { league: 'esp.1', id: '83', enName: 'barcelona' },
  'real madrid': { league: 'esp.1', id: '109', enName: 'real madrid' }, 'رئال مادرید': { league: 'esp.1', id: '109', enName: 'real madrid' }, 'madrid': { league: 'esp.1', id: '109', enName: 'real madrid' },
  'atletico madrid': { league: 'esp.1', id: '1068', enName: 'atletico madrid' }, 'atlético madrid': { league: 'esp.1', id: '1068', enName: 'atletico madrid' }, 'اتلتیکو مادرید': { league: 'esp.1', id: '1068', enName: 'atletico madrid' },
  'athletic club': { league: 'esp.1', id: '93', enName: 'athletic club' }, 'athletic bilbao': { league: 'esp.1', id: '93', enName: 'athletic club' },
  'sevilla': { league: 'esp.1', id: '95', enName: 'sevilla' }, 'سویا': { league: 'esp.1', id: '95', enName: 'sevilla' },
  'valencia': { league: 'esp.1', id: '94', enName: 'valencia' }, 'والنسیا': { league: 'esp.1', id: '94', enName: 'valencia' },
  'villarreal': { league: 'esp.1', id: '102', enName: 'villarreal' }, 'ویارئال': { league: 'esp.1', id: '102', enName: 'villarreal' },
  'real sociedad': { league: 'esp.1', id: '111', enName: 'real sociedad' },
  'manchester city': { league: 'eng.1', id: '387', enName: 'manchester city' }, 'man city': { league: 'eng.1', id: '387', enName: 'manchester city' }, 'منچستر سیتی': { league: 'eng.1', id: '387', enName: 'manchester city' },
  'manchester united': { league: 'eng.1', id: '360', enName: 'manchester united' }, 'man united': { league: 'eng.1', id: '360', enName: 'manchester united' }, 'man utd': { league: 'eng.1', id: '360', enName: 'manchester united' }, 'منچستر یونایتد': { league: 'eng.1', id: '360', enName: 'manchester united' },
  'liverpool': { league: 'eng.1', id: '363', enName: 'liverpool' }, 'لیورپول': { league: 'eng.1', id: '363', enName: 'liverpool' },
  'chelsea': { league: 'eng.1', id: '370', enName: 'chelsea' }, 'چلسی': { league: 'eng.1', id: '370', enName: 'chelsea' },
  'arsenal': { league: 'eng.1', id: '359', enName: 'arsenal' }, 'آرسنال': { league: 'eng.1', id: '359', enName: 'arsenal' },
  'tottenham': { league: 'eng.1', id: '367', enName: 'tottenham' }, 'spurs': { league: 'eng.1', id: '367', enName: 'tottenham' }, 'تاتنهام': { league: 'eng.1', id: '367', enName: 'tottenham' },
  'newcastle': { league: 'eng.1', id: '371', enName: 'newcastle' },
  'juventus': { league: 'ita.1', id: '100', enName: 'juventus' }, 'یوونتوس': { league: 'ita.1', id: '100', enName: 'juventus' },
  'inter milan': { league: 'ita.1', id: '111', enName: 'inter milan' }, 'inter': { league: 'ita.1', id: '111', enName: 'inter milan' }, 'اینتر میلان': { league: 'ita.1', id: '111', enName: 'inter milan' },
  'ac milan': { league: 'ita.1', id: '103', enName: 'ac milan' }, 'milan': { league: 'ita.1', id: '103', enName: 'ac milan' }, 'میلان': { league: 'ita.1', id: '103', enName: 'ac milan' },
  'napoli': { league: 'ita.1', id: '115', enName: 'napoli' }, 'ناپولی': { league: 'ita.1', id: '115', enName: 'napoli' },
  'roma': { league: 'ita.1', id: '121', enName: 'roma' }, 'آ.اس رم': { league: 'ita.1', id: '121', enName: 'roma' },
  'lazio': { league: 'ita.1', id: '113', enName: 'lazio' }, 'لاتزیو': { league: 'ita.1', id: '113', enName: 'lazio' },
  'bayern munich': { league: 'ger.1', id: '132', enName: 'bayern munich' }, 'bayern': { league: 'ger.1', id: '132', enName: 'bayern munich' }, 'بایرن مونیخ': { league: 'ger.1', id: '132', enName: 'bayern munich' },
  'borussia dortmund': { league: 'ger.1', id: '174', enName: 'borussia dortmund' }, 'dortmund': { league: 'ger.1', id: '174', enName: 'borussia dortmund' }, 'دورتموند': { league: 'ger.1', id: '174', enName: 'borussia dortmund' },
  'leverkusen': { league: 'ger.1', id: '134', enName: 'leverkusen' },
  'paris saint-germain': { league: 'fra.1', id: '160', enName: 'paris saint-germain' }, 'psg': { league: 'fra.1', id: '160', enName: 'paris saint-germain' }, 'پاری سن ژرمن': { league: 'fra.1', id: '160', enName: 'paris saint-germain' },
};
// 🔧 v289.33: نام فارسی لیگ‌های فوتبال ESPN — در sub رویداد قرار می‌گیرد تا
//   کاربر بداند این مسابقه در کدام لیگ/جام است.
const FB_LEAGUE_FA: Record<string, string> = {
  'esp.1': 'لالیگا', 'eng.1': 'لیگ برتر انگلیس', 'ita.1': 'سری آ',
  'ger.1': 'بوندسلیگا', 'fra.1': 'لیگ ۱ فرانسه',
  'uefa.champions': 'لیگ قهرمانان اروپا', 'uefa.europa': 'لیگ اروپا',
  'uefa.europa.conf': 'لیگ کنفرانس اروپا',
  'esp.copa_del_rey': 'کوپا دل ری', 'eng.fa': 'جام حذفی انگلیس',
  'eng.league_cup': 'جام اتحادیه انگلیس', 'ita.coppa_italia': 'کوپا ایتالیا',
  'ger.dfb': 'جام حذفی آلمان', 'fra.coupe_de_france': 'جام حذفی فرانسه',
};

async function resolveNbaTeam(name: string): Promise<string | null> {
  const q = normName(name);
  if (NBA_TEAM_SLUGS[q]) return NBA_TEAM_SLUGS[q];
  try {
    const d = await getJson('https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams');
    for (const s of (d.sports || [])) {
      for (const l of (s.leagues || [])) {
        for (const t of (l.teams || [])) {
          const tm = t.team || {};
          const dn = normName(tm.displayName || '');
          const ab = normName(tm.abbreviation || '');
          if (dn === q || dn.indexOf(q) >= 0 || q.indexOf(dn) >= 0 || ab === q) {
            return tm.abbreviation ? tm.abbreviation.toLowerCase() : null;
          }
        }
      }
    }
  } catch (e: any) {}
  return null;
}

async function resolveFbTeam(name: string): Promise<{ league: string, id: string, enName: string } | null> {
  const q = normName(name);
  if (FB_TEAM_IDS[q]) return FB_TEAM_IDS[q];
  const leagues = ['esp.1', 'eng.1', 'ita.1', 'ger.1', 'fra.1', 'uefa.champions'];
  for (const lg of leagues) {
    try {
      const d = await getJson('https://site.api.espn.com/apis/site/v2/sports/soccer/' + lg + '/teams');
      for (const s of (d.sports || [])) {
        for (const l of (s.leagues || [])) {
          for (const t of (l.teams || [])) {
            const tm = t.team || {};
            const dn = normName(tm.displayName || '');
            const nm = normName(tm.name || '');
            if (dn === q || dn.indexOf(q) >= 0 || q.indexOf(dn) >= 0 || nm === q || nm.indexOf(q) >= 0) {
              return { league: lg, id: String(tm.id || ''), enName: dn || nm };
            }
          }
        }
      }
    } catch (e: any) {}
  }
  return null;
}

async function srcNba(name: string): Promise<{ rows: EvRow[], log: string[] }> {
  const log: string[] = []; const rows: EvRow[] = [];
  try {
    const slug = await resolveNbaTeam(name);
    if (!slug) { log.push('🏀 NBA: تیم «' + name + '» پیدا نشد (نام را به انگلیسی یا مخفف بیاورید: Lakers، BOS، ...)'); return { rows, log }; }
    const d = await getJson('https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/' + slug + '/schedule');
    const evs = (d && d.events) || [];
    const now = Date.now();
    for (const e of evs) {
      const dt = e.date || '';
      if (!dt) continue;
      const st = Date.parse(dt);
      if (isNaN(st) || st < now) continue;
      const title = '🏀 NBA: ' + (e.name || '');
      // 🔧 v289.33: sub شامل «NBA | فصل عادی/پلی‌آف» + مکان.
      const comp0 = (e.competitions && e.competitions[0]) || {};
      const venue = (comp0.venue && comp0.venue.fullName) || '';
      const subParts = ['ان‌بی‌ای'];
      // playoff/regular از notes یا season تشخیص.
      const notes = comp0.notes || [];
      let rnd = '';
      for (const n of notes) { if (n && (n.headline || (n.type && n.type.name))) { rnd = n.headline || n.type.name; break; } }
      if (rnd) subParts.push(rnd);
      if (venue) subParts.push(venue);
      const sub = subParts.join(' | ');
      rows.push(rowFromUtc(new Date(st).toISOString(), title, sub, 'espn.com/nba', normName(name)));
      if (rows.length >= 10) break;
    }
    rows.sort((a, b) => String(a.date + a.time).localeCompare(String(b.date + b.time)));
    log.push('🏀 NBA («' + name + '» → ' + slug + '): ' + rows.length + ' بازی پیش‌رو');
  } catch (e: any) { log.push('🏀 NBA خطا: ' + String((e && e.message) || e)); }
  return { rows, log };
}

async function srcFootball(name: string): Promise<{ rows: EvRow[], log: string[] }> {
  const log: string[] = []; const rows: EvRow[] = [];
  try {
    const team = await resolveFbTeam(name);
    if (!team) { log.push('⚽ فوتبال: تیم «' + name + '» پیدا نشد (نام را به انگلیسی بیاورید: Barcelona، Real Madrid، Liverpool، ...)'); return { rows, log }; }
    // 🔧 v289.23 (تست قانون ۱۱): ESPN soccer schedule فقط گذشته را می‌دهد
    //   (فصل ۲۰۲۶ تمام شده، ۲۰۲۷ شروع نشده). راه‌حل: scoreboard چندروزه را fetch
    //   می‌کنیم (۲۱ روز آینده) و تیم را در نام ایونت فیلتر می‌کنیم. این ۲ بازی
    //   برای بارسلونا در ۱۴ روز آینده پیدا کرد (۱۲ و ۱۹ دسامبر).
    //   🔧 v289.23: enName برای تطبیق (کاربر فارسی «بارسلونا» → «barcelona»).
    const teamLower = normName(team.enName || name);
    const seen: Record<string, boolean> = {};
    const leagues = [team.league, 'uefa.champions', 'uefa.europa'];
    // ۲۱ روز آینده را به‌صورت چند روزه در یک درخواست fetch کنیم (ESPN تک‌روزه کار می‌کند).
    const now = Date.now();
    for (let i = 0; i < 21 && rows.length < 10; i++) {
      const d = new Date(now + i * 86400000);
      const yyyy = d.getUTCFullYear();
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      const dd = String(d.getUTCDate()).padStart(2, '0');
      const dateStr = `${yyyy}${mm}${dd}`;
      for (const lg of leagues) {
        try {
          const d_obj = await getJson('https://site.api.espn.com/apis/site/v2/sports/soccer/' + lg + '/scoreboard?dates=' + dateStr);
          const evs = (d_obj && d_obj.events) || [];
          for (const e of evs) {
            const evName = normName(e.name || '') + ' ' + normName(e.shortName || '');
            // تطبیق نام تیم: نام کاربر یا کلمات آن در نام ایونت باشد.
            const toks = teamLower.split(/\s+/).filter((t: string) => t.length > 2);
            const matched = toks.length > 0 && toks.every((t: string) => evName.indexOf(t) >= 0);
            if (!matched) continue;
            const dt = e.date || '';
            if (!dt) continue;
            const st = Date.parse(dt);
            if (isNaN(st) || st < now) continue;
            const key = lg + '|' + dt + '|' + (e.name || '');
            if (seen[key]) continue;
            seen[key] = true;
            // 🔧 v289.33: نام لیگ فارسی + هفته/دور به sub اضافه شود.
            const leagueFa = FB_LEAGUE_FA[lg] || lg;
            // هفته/دور از notes یا season.displayName استخراج.
            const comp = (e.competitions && e.competitions[0]) || {};
            const notes = comp.notes || [];
            let roundInfo = '';
            for (const n of notes) {
              const h = n && n.headline || '';
              const tn = (n && n.type && n.type.name) || '';
              if (h || tn) { roundInfo = h || tn; break; }
            }
            const seasonName = (e.season && e.season.slug) || '';
            const title = '⚽ فوتبال: ' + (e.name || '');
            const subParts = [leagueFa];
            if (roundInfo) subParts.push(roundInfo);
            else if (seasonName) subParts.push(seasonName);
            const compNames = (comp.competitors ? ' | ' + comp.competitors.map((c: any) => (c.team || {}).displayName).join(' vs ') : '');
            const sub = subParts.join(' | ') + compNames;
            rows.push(rowFromUtc(new Date(st).toISOString(), title, sub, 'espn.com/soccer', normName(name)));
            if (rows.length >= 10) break;
          }
        } catch (e: any) {}
      }
    }
    rows.sort((a, b) => String(a.date + a.time).localeCompare(String(b.date + b.time)));
    log.push('⚽ فوتبال («' + name + '» → ' + team.league + '/' + team.id + '): ' + rows.length + ' بازی پیش‌رو (۲۱ روز)');
  } catch (e: any) { log.push('⚽ فوتبال خطا: ' + String((e && e.message) || e)); }
  return { rows, log };
}

async function srcAnten(): Promise<{ rows: EvRow[], log: string[] }> {
  const log: string[] = []; const rows: EvRow[] = [];
  try {
    // سرور مستقیم می‌خواند (CORS قانونِ مرورگر است) — ۳ صفحه مثل کلاینت
    const seen: Record<string, boolean> = {};
    for (let off = 0; off <= 240; off += 120) {
      const d = await getJson('https://api2.anten.ir/programs?offset=' + off + '&count=120&type=1&withoutExternalToken=true&getFeatured=true&clientPlatform=4');
      if (!d || !d.calendar || !d.calendar.length) break;
      let got = 0;
      for (const day of d.calendar) {
        const dt = day.date || ''; if (!dt) continue;
        for (const it of (day.items || [])) {
          const p = (it && it.program) || {}; if (!p.title) continue;
          if (p.id != null && seen[p.id]) continue;
          if (p.id != null) seen[p.id] = true;
          const st = p.startAt ? Date.parse(p.startAt) : NaN;
          if (!isNaN(st) && st < Date.now() - 5 * 60 * 1000) continue;
          rows.push({ date: dt, time: (p.startAt ? String(p.startAt).split('T')[1].slice(0,5) : ''), dateJ: jalali(dt.replace(/\//g,'-')), title: p.title, sub: p.sportName || '', src: 'anten.ir', query: '' });
          got++;
        }
      }
      if (got === 0) break;
    }
    log.push('آنتن: ' + rows.length + ' پخش آینده');
  } catch (e: any) { log.push('آنتن خطا: ' + String((e && e.message) || e)); }
  return { rows, log };
}

// ── ۴‌ب) 🔧 v283.0: آپارات‌اسپورت — پورتِ پارسر واقعی کلاینت ─────────
// «جستجوی آپارات و آنتن با تنظیمات کاربر هم برای سرور اضافه شود» —
// API واقعی www.aparatsport.ir برای ۱۱ روز آینده؛ خروجی فقط در آرایهٔ
// manual پاسخ می‌رود (در گروه/net_events ذخیره نمی‌شود).
function evFutureDates(n: number): string[] {
  const out: string[] = [];
  const now = new Date();
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit' });
  for (let i = 0; i < n; i++) out.push(f.format(new Date(now.getTime() + i * 86400000)));
  return out;
}
async function srcAparat(): Promise<{ rows: EvRow[], log: string[] }> {
  const log: string[] = []; const rows: EvRow[] = [];
  try {
    const timeRe = /([01]?\d|2[0-3]):[0-5]\d|[۰-۹]{1,2}:[۰-۹]{2}/;
    const asg = (o: any, keys: string[]): string => { for (const k of keys) { if (o && typeof o[k] === 'string' && o[k].trim()) return o[k].trim(); } return ''; };
    let days = 0;
    for (const dateStr of evFutureDates(11)) {
      let d: any = null;
      try { d = await getJson('https://www.aparatsport.ir/api/fa/v1/sport/sport/get_match_list_data?date=' + dateStr + '&device_type=website'); } catch (e) { d = null; }
      if (!d) continue;
      let list: any[] | null = null;
      if (Array.isArray(d)) list = d;
      else if (d && Array.isArray(d.data)) list = d.data;
      else if (d && d.data && Array.isArray(d.data.data)) list = d.data.data;
      else if (d && Array.isArray(d.matches)) list = d.matches;
      else if (d && d.data && Array.isArray(d.data.matches)) list = d.data.matches;
      if (!list) continue;
      let got = 0;
      for (const raw of list) {
        const m = (raw && (raw.attributes || raw.metadata || raw)) || {};
        if (m.status && m.status !== 'scheduled' && m.status !== 'upcoming') continue;
        const t1 = asg(m, ['team1_f_tag_name', 'team1_tag_name', 'home_f_tag_name']);
        const t2 = asg(m, ['team2_f_tag_name', 'team2_tag_name', 'away_f_tag_name']);
        let title = asg(m, ['title', 'name', 'videoTitle']);
        if (!title && t1 && t2) title = t1 + ' - ' + t2;
        const tag = asg(m, ['sport_tag_name', 'tag_name', 'league_name']);
        if (!title && tag) title = tag;
        if (!title) continue;
        const tstr = (JSON.stringify(m).match(timeRe) || [''])[0];
        const time = tstr ? tstr.replace(/[۰-۹]/g, (c: string) => String(c.charCodeAt(0) - 0x06F0)) : '';
        rows.push({ date: dateStr.replace(/\//g, '-'), time: time, dateJ: jalali(dateStr.replace(/\//g, '-')), title: title, sub: tag, src: 'aparatsport.ir', query: '' });
        got++;
      }
      if (got) days++;
    }
    log.push('آپارات‌اسپورت: ' + rows.length + ' مسابقه در ' + days + ' روز');
  } catch (e: any) { log.push('آپارات‌اسپورت خطا: ' + String((e && e.message) || e)); }
  return { rows, log };
}

// ── ۴‌ج) 🔧 v283.0: فیلتر «تنظیمات کاربر» سمت سرور — پورتِ evMatches ─
// ورودی: آرایهٔ کلمات خواسته/ناخواستهٔ کاربر (JSON در پارامتر) + کلید
// ردهٔ سنی. نرمال‌سازی همان کلاینت (نیم‌فاصله → فاصله).
const EV_EXCLUDE_AGE_RE = /زیر\s*[۰-۹0-9]{1,2}/;
function evNormFa(t: string): string { return String(t || '').replace(/\u200c/g, ' ').replace(/\s+/g, ' ').trim(); }
function parseWordList(s: string | null): string[] {
  try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a.map(x => String(x || '')).filter(Boolean).slice(0, 60) : []; } catch (e) { return []; }
}
function evMatchesServer(r: EvRow, wanted: string[], unwanted: string[], agere: boolean): boolean {
  const s2 = evNormFa((r.title || '') + ' ' + (r.sub || '')).toLowerCase();
  for (const w of unwanted) if (s2.indexOf(evNormFa(w).toLowerCase()) >= 0) return false;
  if (agere && EV_EXCLUDE_AGE_RE.test(s2)) return false;
  if (!wanted.length) return false;   // بدون خواسته = هیچی (همان منطق evMatches کلاینت)
  for (const w of wanted) if (s2.indexOf(evNormFa(w).toLowerCase()) >= 0) return true;
  return false;
}

// ── ۵) پارس ردیف‌های فیلتر «خواسته/ناخواسته» (حالت کامل) ────────────
// (فیلتر در کلاینت اعمال می‌شود؛ سرور همه را ذخیره می‌کند تا فیلترِ هر
//  کاربر روی دادهٔ کامل بماند — ولی برای سبکی: فقط ۶۰ روز اول)
function filterWindow(rows: EvRow[]): EvRow[] {
  const cutoff = Date.now() + 60 * 24 * 3600 * 1000;
  return rows.filter(r => { const st = Date.parse(r.date + 'T' + r.time + ':00Z'); return !isNaN(st) && st < cutoff; });
}

// ── ۶) ذخیره با upsert به net_events — 🔧 v282.1: url/key از درخواست ──
async function insertBatch(rows: EvRow[], baseUrl: string, key: string): Promise<{ ok: boolean, n: number, err: string }> {
  if (!rows.length) return { ok: true, n: 0, err: '' };
  if (!baseUrl || !key) {
    return { ok: false, n: 0, err: 'کلیدی به تابع نرسید — نه Secret است نه apikey درخواست؛ برنامه را با نسخهٔ v282.1+ باز کنید یا متن تابع را دوباره Deploy کنید' };
  }
  const url = baseUrl + '/rest/v1/net_events?on_conflict=ev_key';
  const payload = rows.map(r => ({
    ev_key: r.src + '|' + r.date + '|' + r.time + '|' + r.title.slice(0, 120),
    group_code: EVSRV_CODE,
    // 🔧 v289.27: user_id صریح برای فیلتر per-user در کلاینت.
    user_id: EVSRV_UID || null,
    title: r.title, sub: r.sub || '', src: r.src,
    // 🔧 v282.6: پیکربندی نامی سازندهٔ ردیف (اسنوکر/تنیس) — مبنای purgeStale
    query: r.query || '',
    ev_date: r.date, ev_time: r.time, date_j: r.dateJ,
    starts_at: (function(){ try {
      // 🔧 v282.5: date/time تهران‌محلی است — با '+03:30' نه 'Z' (قبلاً
      // ۳/۵ ساعت جلوتر ثبت می‌شد؛ مرتب‌سازی/پاک‌سازیِ دقیق‌تر شد)
      return new Date(r.date + 'T' + (r.time || '00:00') + ':00+03:30').toISOString();
    } catch(e) { return null; } })()
  }));
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), 15000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + key,
        'apikey': key,
        'Content-Type': 'application/json',
        'Prefer': 'resolution=merge-duplicates,return=minimal'
      },
      body: JSON.stringify(payload),
      signal: ctl.signal
    });
    clearTimeout(to);
    if (!res.ok) {
      const t = await res.text();
      return { ok: false, n: 0, err: 'HTTP ' + res.status + ': ' + t.slice(0, 180) };
    }
    return { ok: true, n: rows.length, err: '' };
  } catch (e: any) {
    clearTimeout(to);
    return { ok: false, n: 0, err: String((e && e.message) || e) };
  }
}

// ── ۶‌ب) 🔧 v282.5: ساخت/پیدا کردن ردیف واقعی گروه «رویدادها» ──────
// تا v282.4 این گروه «مجازی» بود — هیچ ردیفی در net_groups نداشت؛
// پیوستن دستی «گروهی با این کد پیدا نشد» می‌داد. حالا تابع خودش
// می‌سازد (idempotent) و id را برمی‌گرداند (برای تسک‌های آینه).
// 🔧 v289.27 (الزام کاربر): per-user — نام گروه «شبکه‌ای» (نه «مشترک»).
//   هر کاربر گروه جداگانه دارد (EVSRV-<uid>). fallback قدیمی «EVSRV» حذف شد.
async function ensureEvsrvGroup(baseUrl: string, key: string): Promise<string> {
  if (!baseUrl || !key) return '';
  try {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 10000);
    // 🔧 v289.27: نام گروه «رویدادها (شبکه‌ای)» + شناسهٔ کوتاه کاربر
    const _shortId = EVSRV_CODE.startsWith('EVSRV-') ? EVSRV_CODE.slice(6, 14) : 'شبکه‌ای';
    const res = await fetch(baseUrl + '/rest/v1/net_groups?on_conflict=code', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + key, 'apikey': key, 'Content-Type': 'application/json',
        'Prefer': 'resolution=merge-duplicates,return=representation'
      },
      body: JSON.stringify([{ code: EVSRV_CODE, name: 'رویدادها (شبکه‌ای ' + _shortId + ')', created_by: 'ev-sync' }]),
      signal: ctl.signal
    });
    const t = await res.text();
    clearTimeout(to);
    if (res.ok) {
      try { const d = JSON.parse(t); if (Array.isArray(d) && d[0] && d[0].id) return String(d[0].id); } catch (e) {}
    }
    // fallback: بخوان (گروه قبلاً توسط اسکریپت SQL یا کلاینت ساخته شده)
    const gRes = await fetch(baseUrl + '/rest/v1/net_groups?code=eq.' + EVSRV_CODE + '&select=id&limit=1', {
      headers: { 'Authorization': 'Bearer ' + key, 'apikey': key }
    });
    if (gRes.ok) { const g = await gRes.json(); if (Array.isArray(g) && g[0] && g[0].id) return String(g[0].id); }
    return '';
  } catch (e: any) { return ''; }
}

// ── ۶‌ج) 🔧 v283.0: خروج ردیف‌های آنتن/آپارات از جدول گروه ──────────
// «جستجوی آپارات و آنتن … ولی در گروه اضافه نکند» — ردیف‌های قدیمیِ
// v282.x (ازجمله آینده‌ها) حذف می‌شوند؛ تسک آینه‌شان با قانون یتیم همان
// اجرا پاک می‌شود. جدیدها دیگر ساخته نمی‌شوند (فقط manual در پاسخ).
async function purgeManualSources(baseUrl: string, key: string): Promise<string> {
  if (!baseUrl || !key) return '';
  let ok = 0;
  for (const src of ['anten.ir', 'aparatsport.ir']) {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 10000);
    try {
      const res = await fetch(baseUrl + '/rest/v1/net_events?src=eq.' + src, {
        method: 'DELETE',
        headers: { 'Authorization': 'Bearer ' + key, 'apikey': key },
        signal: ctl.signal
      });
      clearTimeout(to);
      if (res.ok) ok++;
    } catch (e: any) { clearTimeout(to); }
  }
  return (ok === 2) ? 'خروج آنتن/آپارات از گروه ✓' : 'خروج آنتن/آپارات: ناقص';
}

// ── ۶‌ج) 🔧 v282.6: پاک‌سازی ردیف‌های مغایر با پیکربندی فعلی نام ────
// درخواست کاربر: «وقتی نام تنیسور یا اسنوکر باز تغییر می‌کند یا پاک
// می‌کنیم و به پیش‌فرض برمی‌گردیم، موارد جست‌وجوشدهٔ قبلی که با تنظیم
// جدید مغایرت دارند حذف شوند». ردیف‌های wst.tv و tennis24.com که ستون
// query آنها با نامِ فعلی فرق دارد (یا null = ردیف‌های پیش از v282.6)
// حذف می‌شوند. فقط روی اجرای «صریح» (پارامتر tennis/snooker در درخواست
// — کلاینت همیشه می‌فرستد حتی وقتی کادر خالی است = پیش‌فرض)؛ کرون
// بیرونیِ بدون پارامتر هیچ‌چیز را پاک نمی‌کند. تسک‌های آینهٔ یتیم همان
// ردیف‌ها را mirrorTasks در همان اجرا پاک می‌کند (قانون یتیم).
async function purgeStale(baseUrl: string, key: string, snookerQ: string, tennisQ: string, explicit: boolean): Promise<string> {
  if (!explicit || !baseUrl || !key) return '';
  const targets: Array<[string, string]> = [['wst.tv', normName(snookerQ)], ['tennis24.com', normName(tennisQ)]];
  const msgs: string[] = [];
  for (const [src, cur] of targets) {
    if (!cur) continue;
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 10000);
    try {
      // query.is.null → ردیف‌های قدیمی پیش از v282.6 (هم مغایرت‌اند)؛
      // query.neq.<cur> → ردیف‌های بازیکن/تنظیم قبلی
      const res = await fetch(baseUrl + '/rest/v1/net_events?src=eq.' + encodeURIComponent(src)
        + '&or=(query.is.null,query.neq.' + encodeURIComponent(cur) + ')', {
        method: 'DELETE',
        headers: { 'Authorization': 'Bearer ' + key, 'apikey': key },
        signal: ctl.signal
      });
      clearTimeout(to);
      msgs.push((res.ok ? '✓' : 'HTTP ' + res.status));
    } catch (e: any) { clearTimeout(to); msgs.push('خطا'); }
  }
  return msgs.length ? 'پاک‌سازی مغایرت با تنظیم نام (اسنوکر/تنیس): ' + msgs.join(' / ') : '';
}

// ── ۶‌ج) 🔧 v282.5: تسک‌های آینه — هر رویداد یک تسک واقعی در گروه ──
// نگاشت پایدار: net_tasks.subgroup_id = ev_key (کلید یکتای رویداد) و
// owner_id = 'ev-sync'. هر اجرا: ① همهٔ رویدادها را می‌خواند ② تسک‌های
// آینهٔ موجود را می‌خواند ③ نبود → ساخت (یک POST گروهی) ④ هست ولی
// عنوان/سررسید عوض شده → PATCH ⑤ کاربر حذفش کرده (deleted=true) →
// دیگر ساخته نمی‌شود ⑥ دوبله (اجرای هم‌زمان دو کلاینت) → اضافی حذف.
// سررسید = «YYYY-MM-DDTHH:MM» تهران‌محلی (متن — قالب v282.3 تسک‌ها)؛
// بدون ساعت = فقط تاریخ (یادآور بی‌صدا — همان قاعدهٔ برنامه).
function evMirrorText(r: { title: string, sub: string, time: string, dateJ: string }): string {
  return r.title + (r.time ? ' — ' + r.time : '') + (r.dateJ ? ' — ' + r.dateJ : '') + (r.sub ? ' — ' + r.sub : '');
}
function evMirrorDeadline(d: string, t: string): string {
  return d ? (t ? d + 'T' + t : d) : '';
}
// 🔧 v283.0: «بعد از ۱۲ ساعت از آن انجام شد بشود» — سررسید آینهٔ
// («YYYY-MM-DDTHH:MM» تهران‌محلی) + ۱۲ ساعت ≤ حال سرور → انجام‌شده
function evMirrorDone(dl: string): boolean {
  const s = String(dl || '');
  if (s.length < 10) return false;
  try {
    const st = Date.parse((s.length > 10 ? s : s + 'T00:00') + ':00+03:30');
    if (isNaN(st)) return false;
    return Date.now() >= st + 12 * 3600 * 1000;
  } catch (e) { return false; }
}

async function mirrorTasks(baseUrl: string, key: string, groupId: string, log: string[]): Promise<void> {
  if (!baseUrl || !key || !groupId) { log.push('آینهٔ تسک‌ها: گروه/کلید نبود'); return; }
  try {
    const hdrs = { 'Authorization': 'Bearer ' + key, 'apikey': key, 'Content-Type': 'application/json' };
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 15000);
    // ① رویدادها + ② تسک‌های آینهٔ موجود
    const [evRes, tkRes] = await Promise.all([
      fetch(baseUrl + '/rest/v1/net_events?group_code=eq.' + EVSRV_CODE + '&select=ev_key,title,sub,ev_date,ev_time,date_j&order=starts_at.asc&limit=500', { headers: hdrs, signal: ctl.signal }),
      fetch(baseUrl + '/rest/v1/net_tasks?group_id=eq.' + groupId + '&owner_id=eq.ev-sync&select=id,title,deadline,deleted,done,subgroup_id&limit=500', { headers: hdrs, signal: ctl.signal })
    ]);
    const evRows = evRes.ok ? await evRes.json() : [];
    const tkRows = tkRes.ok ? await tkRes.json() : [];
    if (!evRes.ok || !tkRes.ok) { log.push('آینهٔ تسک‌ها: خواندن جدول‌ها نشد (HTTP ' + evRes.status + '/' + tkRes.status + ')'); clearTimeout(to); return; }
    clearTimeout(to);
    const byKey: Record<string, any[]> = {};
    (tkRows as any[]).forEach(t => { const k = String(t.subgroup_id || ''); if (!k) return; (byKey[k] = byKey[k] || []).push(t); });
    const newTasks: any[] = [];
    let upd = 0, skipDeleted = 0, orphanLog = '';
    const seenKeys: Record<string, boolean> = {};
    for (const r of (evRows as any[])) {
      const k = String(r.ev_key || ''); if (!k) continue;
      seenKeys[k] = true;
      const want = evMirrorText({ title: String(r.title || ''), sub: String(r.sub || ''), time: String(r.ev_time || ''), dateJ: String(r.date_j || '') });
      const dl = evMirrorDeadline(String(r.ev_date || ''), String(r.ev_time || ''));
      const ex = byKey[k];
      if (ex && ex.length) {
        const alive = ex.filter(t => !t.deleted);
        if (!alive.length) { skipDeleted++; continue; }   // کاربر حذف کرده — دوباره نمی‌سازیم
        const t0 = alive[0];
        const wantDone = evMirrorDone(dl);   // 🔧 v283.0: ۱۲ ساعت بعد از شروع = انجام‌شده
        const needTitle = String(t0.title || '') !== want || String(t0.deadline || '') !== dl;
        const needDone = wantDone && t0.done !== true;
        if (needTitle || needDone) {
          const patch: Record<string, any> = {};
          if (needTitle) { patch.title = want; patch.deadline = dl; }
          if (needDone) { patch.done = true; patch.completed_at = new Date().toISOString(); }
          await fetch(baseUrl + '/rest/v1/net_tasks?id=eq.' + t0.id, { method: 'PATCH', headers: hdrs, body: JSON.stringify(patch) });
          upd++;
        }
        // دوبله‌های اجرای هم‌زمان — اضافی‌ها حذف
        for (let i = 1; i < alive.length; i++) {
          await fetch(baseUrl + '/rest/v1/net_tasks?id=eq.' + alive[i].id, { method: 'DELETE', headers: hdrs });
        }
      } else {
        newTasks.push({
          group_id: groupId, title: want, deadline: dl || null,
          owner_id: 'ev-sync', owner_name: 'رویدادهای سروری',
          // 🔧 v283.0: رویدادِ ۱۲ ساعت گذشته → مستقیم «انجام‌شده» ساخته می‌شود
          done: evMirrorDone(dl), completed_at: evMirrorDone(dl) ? new Date().toISOString() : null,
          deleted: false, subgroup_id: k
        });
      }
    }
    // 🔧 v282.6: تسک‌های یتیم — subgroup_id که دیگر هیچ رویدادی ندارد
    // (مثل تسکِ ردیف‌های پاک‌شدهٔ purgeStale بعد از تغییر نام بازیکن) →
    // حذف تا گروه بی‌درنگ با پاک‌سازی جدول تمیز شود
    const orphanIds: string[] = [];
    (tkRows as any[]).forEach(t => { const k = String(t.subgroup_id || ''); if (k && !seenKeys[k]) orphanIds.push(String(t.id)); });
    if (orphanIds.length) {
      const delRes = await fetch(baseUrl + '/rest/v1/net_tasks?owner_id=eq.ev-sync&or=('
        + orphanIds.slice(0, 60).map(id => 'id.eq.' + id).join(',') + ')',
        { method: 'DELETE', headers: hdrs });
      orphanLog = ' — ' + (delRes.ok ? toFaDigits(String(orphanIds.length)) : 'تلاش ناموفق') + ' تسک یتیم حذف شد';
    }
    if (newTasks.length) {
      const ctl2 = new AbortController();
      const to2 = setTimeout(() => ctl2.abort(), 15000);
      const res2 = await fetch(baseUrl + '/rest/v1/net_tasks', { method: 'POST', headers: hdrs, body: JSON.stringify(newTasks), signal: ctl2.signal });
      clearTimeout(to2);
      log.push('آینهٔ تسک‌ها: ' + (res2.ok ? newTasks.length + ' تسک ساخته شد' : 'ساخت دسته‌ای نشد (HTTP ' + res2.status + ')') + (upd ? '، ' + upd + ' به‌روز شد' : '') + (skipDeleted ? '، ' + skipDeleted + ' حذف‌شده دست نخورد' : '') + orphanLog);
    } else {
      log.push('آینهٔ تسک‌ها ✓ (تسک‌ها همگام‌اند' + (upd ? ' — ' + upd + ' به‌روز شد' : '') + (skipDeleted ? ' — ' + skipDeleted + ' حذف‌شدهٔ دستی حفظ شد' : '') + orphanLog + ')');
    }
  } catch (e: any) { log.push('آینهٔ تسک‌ها خطا: ' + String((e && e.message) || e)); }
}

// ── ۶‌د) 🔧 v282.5: پاک‌سازی تسک‌های آینهٔ منقضی ───────────────────
// تسک آینه سررسید متنِ «YYYY-MM-DDTHH:MM» تهران‌محلی دارد (بدون ساعت =
// فقط تاریخ) — مقایسهٔ متنی لغت‌نامه‌ای درست کار می‌کند؛ هر رویدادی که
// ۲۴ ساعت از شروعش گذشته → تسک آینه‌اش سخت‌حذف (کلاینت‌ها با سینک بعدی
// از فهرست پاک می‌کنند). مستقل از starts_at (فرمت قدیمیِ اشتباه هم بی‌ضرر).
async function cleanupPastTasks(baseUrl: string, key: string): Promise<string> {
  if (!baseUrl || !key) return '';
  try {
    const cut = new Date(Date.now() - 24 * 3600 * 1000)
      .toLocaleString('sv-SE', { timeZone: 'Asia/Tehran' })   // «YYYY-MM-DD HH:MM:SS»
      .replace(' ', 'T').slice(0, 16);
    const res = await fetch(baseUrl + '/rest/v1/net_tasks?owner_id=eq.ev-sync&deadline=lt.' + encodeURIComponent(cut), {
      method: 'DELETE',
      headers: { 'Authorization': 'Bearer ' + key, 'apikey': key }
    });
    return res.ok ? '' : 'پاک‌سازی تسک‌های منقضی: HTTP ' + res.status;
  } catch (e: any) { return 'پاک‌سازی تسک‌های منقضی: ' + String((e && e.message) || e); }
}

// ── ۶‌ب) 🔧 v282.1: پاک‌سازی رویدادهای گذشته (قول v281 — حالا واقعی) ──
// ردیف‌های EVSRV که شروع‌شان بیش از ۲۴ ساعت گذشته است حذف می‌شوند؛
// شکستش غیرمرگبار است (فقط در لاگ).
async function cleanupPast(baseUrl: string, key: string): Promise<string> {
  if (!baseUrl || !key) return 'پاک‌سازی: کلید/آدرس نبود';
  const cutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), 10000);
  try {
    const res = await fetch(baseUrl + '/rest/v1/net_events?group_code=eq.' + EVSRV_CODE + '&starts_at=lt.' + encodeURIComponent(cutoff), {
      method: 'DELETE',
      headers: { 'Authorization': 'Bearer ' + key, 'apikey': key },
      signal: ctl.signal
    });
    clearTimeout(to);
    return res.ok ? 'پاک‌سازی گذشته ✓' : 'پاک‌سازی: HTTP ' + res.status;
  } catch (e: any) {
    clearTimeout(to);
    return 'پاک‌سازی ناموفق: ' + String((e && e.message) || e);
  }
}

// ── ۷) پاسخ استاندارد + OPTIONS ───────────────────────────────────
function json(obj: any, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } });
}

// ─── 🆕 v287.0: Deno.cron — اجرای خودکار هر ۳۰ دقیقه ─────────────────
// این cron خودِ تابع ev-sync را با service_role key فراخوانی می‌کند تا
// رویدادها هر ۳۰ دقیقه fetch و sync شوند، بدون نیاز به دکمهٔ کاربر.
// Supabase Edge Runtime از Deno.cron پشتیبانی می‌کند — در Deploy فعال است.
// نیاز: SUPABASE_URL و SUPABASE_SERVICE_ROLE_KEY در Secrets تابع set باشند.
try {
  Deno.cron('ev-sync-30m', '*/30 * * * *', async () => {
    const supaUrl = (Deno.env.get('SUPABASE_URL') || '').replace(/\/$/, '');
    const srKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SERVICE_ROLE_KEY') || '';
    if (!supaUrl || !srKey) {
      console.log('[ev-sync cron] SUPABASE_URL یا SERVICE_ROLE_KEY set نیست — پرش');
      return;
    }
    // فراخوانی POST به خودِ تابع با حالت «all» (منابع پیش‌فرض، بدون پارامتر کاربر)
    try {
      const r = await fetch(`${supaUrl}/functions/v1/ev-sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${srKey}`,
          'apikey': srKey,
        },
        body: JSON.stringify({ source: 'cron', mode: 'all', tennis: 'Jannik Sinner', snooker: 'HOSSEIN VAFAEI' }),
      });
      console.log('[ev-sync cron] status=' + r.status + ' ts=' + new Date().toISOString());
    } catch (e: any) {
      console.log('[ev-sync cron] خطا: ' + ((e && e.message) || e));
    }
  });
} catch (e: any) {
  // در محیط‌هایی که Deno.cron ندارند (local test) — بی‌صدا رد شو
  console.log('[ev-sync] Deno.cron در دسترس نیست (local؟): ' + ((e && e.message) || e));
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { status: 200, headers: CORS });
  // 🔧 v289.24 (تست قانون ۱۱ — «تابع سروری جواب نداد»): timeout کلی ۲۵s.
  //   ریشه: تابع قدیمی روی سرور hang می‌کرد (fetch به منبع مسدود بدون timeout
  //   کلی). حالا کل اجرا در یک Promise.race با timeout ۲۵s پیچیده شده. اگر
  //   زمان بگذرد، پاسخ صادقانه ۵۰۴ برمی‌گردد (به‌جای hang ابدی).
  const HARD_TIMEOUT_MS = 25000;
  const work = handleEvSync(req);
  const timer = new Promise<Response>((resolve) => {
    setTimeout(() => {
      resolve(json({
        ok: false, fn: 'ev-sync', version: FN_VERSION,
        err: 'timeout (۲۵ ثانیه) — احتمالاً یکی از منابع ورزشی هنگ کرده؛ دوباره تلاش کنید یا تیک‌ها را کم کنید',
        logs: ['⏱ timeout کلی ۲۵s'], ts: new Date().toISOString()
      }, 504));
    }, HARD_TIMEOUT_MS);
  });
  return Promise.race([work, timer]);
});

async function handleEvSync(req: Request): Promise<Response> {
  const u = new URL(req.url);
  // GET = اجرای کامل با پارامترهای query (اینستراتژی کلاینت v281: GET بدون
  // هدر سفارشی = بدون پیش‌فرایتِ مرورگر → همیشه مستقیم می‌گذرد) — POST هم پذیرفته.
  let tennisQ = '', snookerQ = '';
  let bodyObj: any = null;
  // 🔧 v282.6: پارامتر «صریح» — کلاینت همیشه tennis/snooker را می‌فرستد
  // (حتی خالی = پیش‌فرض) → پاک‌سازی مغایرت‌ها فعال؛ کرون بیرونیِ بدون
  // پارامتر فقط می‌خواند/منقضی‌ها را پاک می‌کند و ردیف‌های پیکربندی
  // کاربران را دست نمی‌زند
  let explicit = false;
  // 🔧 v289.21 (الزام کاربر): per-user — uid برای کد گروه مجزا + تیک‌های
  //   فعال‌سازی + نام تیم NBA/فوتبال.
  let uid = '';
  let nbaTeam = '';
  let fbTeam = '';
  let enableWst = true, enableF1 = true, enableTennis = true, enableNba = true, enableFootball = true;
  if (req.method === 'GET') {
    explicit = u.searchParams.has('tennis') || u.searchParams.has('snooker');
    tennisQ = (u.searchParams.get('tennis') || 'Jannik Sinner').trim() || 'Jannik Sinner';
    snookerQ = (u.searchParams.get('snooker') || 'HOSSEIN VAFAEI').trim() || 'HOSSEIN VAFAEI';
    uid = (u.searchParams.get('uid') || '').trim();
    nbaTeam = (u.searchParams.get('nba') || 'Los Angeles Lakers').trim() || 'Los Angeles Lakers';
    fbTeam = (u.searchParams.get('football') || 'FC Barcelona').trim() || 'FC Barcelona';
    enableWst = u.searchParams.get('enable_wst') !== '0';
    enableF1 = u.searchParams.get('enable_f1') !== '0';
    enableTennis = u.searchParams.get('enable_tennis') !== '0';
    enableNba = u.searchParams.get('enable_nba') !== '0';
    enableFootball = u.searchParams.get('enable_football') !== '0';
  } else if (req.method === 'POST') {
    try {
      const body = await req.json();
      bodyObj = body;
      explicit = ('tennis' in body) || ('snooker' in body);
      tennisQ = String(body.tennis || 'Jannik Sinner'); snookerQ = String(body.snooker || 'HOSSEIN VAFAEI');
      uid = String(body.uid || '').trim();
      nbaTeam = String(body.nba || 'Los Angeles Lakers').trim() || 'Los Angeles Lakers';
      fbTeam = String(body.football || 'FC Barcelona').trim() || 'FC Barcelona';
      enableWst = body.enable_wst !== 0 && body.enable_wst !== '0';
      enableF1 = body.enable_f1 !== 0 && body.enable_f1 !== '0';
      enableTennis = body.enable_tennis !== 0 && body.enable_tennis !== '0';
      enableNba = body.enable_nba !== 0 && body.enable_nba !== '0';
      enableFootball = body.enable_football !== 0 && body.enable_football !== '0';
    } catch (e) { tennisQ = 'Jannik Sinner'; snookerQ = 'HOSSEIN VAFAEI'; }
  } else {
    return json({ ok: true, fn: 'ev-sync', version: FN_VERSION, ts: new Date().toISOString() });
  }
  // 🔧 v289.21: کد گروه per-user. اگر uid هست: EVSRV-<uid>. اگر نه: EVSRV (قدیمی).
  const evsrvCode = uid ? ('EVSRV-' + uid) : 'EVSRV';
  EVSRV_CODE = evsrvCode;  // 🔧 v289.21: ست کردن متغیر سراسری برای استفادهٔ توابع.
  EVSRV_UID = uid;          // 🔧 v289.27: uid صریح برای user_id در net_events.

  // 🔧 v282.1: بدون Secret — آدرس از host درخواست، کلید از apikey درخواست
  const baseUrl = resolveBaseUrl(u);
  const keyRes = resolveKey(req, u);
  if (!keyRes.key) {
    return json({
      ok: false, fn: 'ev-sync', version: FN_VERSION,
      err: 'کلیدی به تابع نرسید — نه Secret است نه apikey درخواست؛ برنامه را با نسخهٔ v282.1+ باز کنید',
      logs: ['کلید: هیچ (نه Secret، نه هدر apikey، نه query، نه env پیش‌فرض)'], ts: new Date().toISOString()
    });
  }

  const logs: string[] = [];
  logs.push('نسخهٔ تابع: ' + FN_VERSION + ' — کلید از: ' + keyRes.src);
  logs.push('گروه per-user: ' + evsrvCode + (uid ? ' (uid=' + uid.slice(0,8) + '...)' : ' (بدون uid — fallback)'));
  logs.push('تیک‌ها: wst=' + (enableWst?1:0) + ' f1=' + (enableF1?1:0) + ' tennis=' + (enableTennis?1:0) + ' nba=' + (enableNba?1:0) + ' football=' + (enableFootball?1:0));
  const allRows: EvRow[] = [];
  try {
    // 🔧 v289.21: فقط بخش‌های تیک‌دار جستجو می‌شوند. اگر تیک یک بخش خاموش
    //   باشد، آن بخش در کشف اتوماتیک سرور نیاید.
    if (enableWst) { const s1 = await srcSnooker(snookerQ); allRows.push(...s1.rows); logs.push(...s1.log); }
    else logs.push('🎱 اسنوکر: تیک خاموش — رد شد');
    if (enableF1) { const s2 = await srcF1(); allRows.push(...s2.rows); logs.push(...s2.log); }
    else logs.push('🏎️ فرمول ۱: تیک خاموش — رد شد');
    if (enableTennis) { const s3 = await srcTennis(tennisQ); allRows.push(...s3.rows); logs.push(...s3.log); }
    else logs.push('🎾 تنیس: تیک خاموش — رد شد');
    // 🔧 v289.23: NBA + فوتبال با ESPN API واقعی (تست قانون ۱۱ تأیید شد).
    if (enableNba) { const s4 = await srcNba(nbaTeam); allRows.push(...s4.rows); logs.push(...s4.log); }
    else logs.push('🏀 NBA: تیک خاموش — رد شد');
    if (enableFootball) { const s5 = await srcFootball(fbTeam); allRows.push(...s5.rows); logs.push(...s5.log); }
    else logs.push('⚽ فوتبال: تیک خاموش — رد شد');

    // 🔧 v283.0: آنتن/آپارات دیگر در گروه نیست — «با تنظیمات کاربر هم برای
    // سرور اضافه شود ولی در گروه اضافه نکند»: با کلمات خواسته/ناخواسته +
    // کلید ردهٔ سنیِ کلاینت فیلتر و فقط به‌صورت آرایهٔ manual در پاسخ
    // برمی‌گردد (کلاینت در بخش پایین پنل با افزودن دستی — حتی تکراری —
    // یا دیدن نشان می‌دهد). کرون بیرونیِ بدون پارامتر این واکشی را نمی‌گیرد.
    let manual: EvRow[] = [];
    if (explicit) {
      const wanted = parseWordList(req.method === 'GET' ? u.searchParams.get('wanted') : String((bodyObj && bodyObj.wanted) || '[]'));
      const unwanted = parseWordList(req.method === 'GET' ? u.searchParams.get('unwanted') : String((bodyObj && bodyObj.unwanted) || '[]'));
      const agere = (req.method === 'GET' ? u.searchParams.get('agere') : String((bodyObj && bodyObj.agere) || '1')) !== '0';
      const m1 = await srcAnten(); logs.push(...m1.log);
      const m2 = await srcAparat(); logs.push(...m2.log);
      const manualAll = m1.rows.concat(m2.rows);
      manual = manualAll.filter(r => evMatchesServer(r, wanted, unwanted, agere)).slice(0, 80);
      logs.push('دستی (آنتن/آپارات) بعد از فیلتر شما: ' + manual.length + ' مورد — در بخش پایین پنل؛ در گروه نیست');
    }
    logs.push(await purgeManualSources(baseUrl, keyRes.key));

    const win = filterWindow(allRows);
    logs.push(await cleanupPast(baseUrl, keyRes.key));   // v282.1: پاک‌سازی واقعی گذشته‌ها
    // 🔧 v282.6: ردیف‌های مغایر با پیکربندی نام فعلی (تغییر نام یا ریست
    // به پیش‌فرض) — قبل از ذخیرهٔ ردیف‌های جدید
    const pg = await purgeStale(baseUrl, keyRes.key, snookerQ, tennisQ, explicit);
    if (pg) logs.push(pg);
    const ins = await insertBatch(win, baseUrl, keyRes.key);
    logs.push('ذخیره: ' + ins.n + ' ردیف' + (ins.err ? ' — خطا: ' + ins.err : ' ✓'));
    // 🔧 v282.5: گروه واقعی «رویدادها» + تسک‌های آینه — حتی بدون رویداد تازه
    // اجرا می‌شود تا آینه همیشه self-heal بماند (ساخت/به‌روزرسانی/حذف یتیم/منقضی)
    const cl = await cleanupPastTasks(baseUrl, keyRes.key);
    if (cl) logs.push(cl);
    const gid = await ensureEvsrvGroup(baseUrl, keyRes.key);
    // 🔧 v289.27: تشخیص service_role — اگر نباشد، تسک‌های آینه ساخته نمی‌شوند
    // (RLS روی net_tasks/net_groups insert فقط برای authenticated/service_role است).
    const _hasServiceRole = !!(envGet('SUPABASE_SERVICE_ROLE') || envGet('SUPABASE_SERVICE_ROLE_KEY'));
    if (gid) {
      logs.push('گروه «رویدادها (شبکه‌ای)» ✓ id=' + gid.slice(0,8) + ' code=' + EVSRV_CODE + (_hasServiceRole ? ' (service_role)' : ' (anon — RLS ممکن است سد کند)'));
    } else {
      logs.push('گروه «رویدادها»: ساخت/خواندن نشد — ' + (!_hasServiceRole ? 'SUPABASE_SERVICE_ROLE_KEY در Secrets تابع set نیست (تسک‌های آینه ساخته نمی‌شوند)' : 'RLS/GRANT روی net_groups را چک کنید'));
    }
    await mirrorTasks(baseUrl, keyRes.key, gid, logs);

    return json({
      ok: ins.ok || win.length === 0,
      err: ins.err || '',
      fn: 'ev-sync', version: FN_VERSION,
      n_total: allRows.length, n_saved: ins.n,
      rows: win.slice(0, 60),        // کلاینت بلافاصله رندر می‌کند
      // 🔧 v283.0: نتایج آنتن/آپارات با تنظیمات کاربر — بدون گروه؛ بخش پایین پنل
      manual: manual, n_manual: manual.length,
      logs: logs, ts: new Date().toISOString()
    });
  } catch (e: any) {
    return json({ ok: false, err: String((e && e.message) || e), fn: 'ev-sync', version: FN_VERSION, logs, ts: new Date().toISOString() }, 500);
  }
}
