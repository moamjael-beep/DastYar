// 🔧 v289.145: کارگر محلی تشخیص گفتار (Whisper q8: whisper-tiny روی گوشی، whisper-base روی رایانه)
// کاملاً درون مرورگر؛ مدل، توکنایزر، کتابخانهٔ transformers و onnxruntime-web همه از همین پوشهٔ
// vendor/whisper بارگذاری می‌شوند (هیچ CDN یا سرور خارجی در کار نیست).
// ورودی: {type:'load', model} یا {type:'run', id, model, audio:Float32Array(16k mono), language}
// خروجی: {type:'boot'}، {type:'progress'|...}، {type:'ready', ms, model}، {type:'result', id, text, ms}، {type:'error', ...}
// 🔧 v289.145: اگر مدل سبک whisper-tiny روی میزبان موجود نباشد (پوشهٔ آن بارگذاری نشده باشد)،
// کارگر خودکار به whisper-base برمی‌گردد و در پیام ready نام مدل واقعی را برمی‌گرداند.
import { pipeline, env } from './transformers.min.js';

// قفل مسیرها روی فایل‌های محلی همین پوشه — هرگز مدل از اینترنت گرفته نشود
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = new URL('./models/', import.meta.url).href;
env.backends.onnx.wasm.wasmPaths = {
  mjs: new URL('./ort/ort-wasm-simd-threaded.mjs', import.meta.url).href,
  wasm: new URL('./ort/ort-wasm-simd-threaded.wasm', import.meta.url).href
};
// بدون SharedArrayBuffer (بدون هدر COOP/COEP) فقط تک‌رشته‌ای پایدار است
env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.wasm.proxy = false;

const FALLBACK_MODEL = 'whisper-base';
let asr = null;
let currentModel = '';

// 🔧 v289.144: transformers.js (۴٫۳٫۲) وقتی allowRemoteModels=false است و localModelPath یک
// نشانی http(s) محلی است، وجود tokenizer_config.json / preprocessor_config.json را فقط از
// کش مرورگر (transformers-cache) بررسی می‌کند (تابع داخلی Pt فقط کش را می‌بیند) و در پروفایل
// تازه آن‌ها را «موجود» نمی‌بیند؛ نتیجه: tokenizer/processor برابر null می‌ماند و در زمان
// اجرا خطای «Cannot read properties of null (reading 'feature_extractor')» می‌دهد.
// راه‌حل بدون دست‌زدن به کتابخانه: همین دو فایل کوچک متادیتا را از مسیر محلی vendor می‌خوانیم
// و پیش از ساخت pipeline در همان کش استاندارد کتابخانه (env.cacheKey) ثبت می‌کنیم تا
// راستی‌آزمایی وجود فایل موفق شود و هیچ درخواستی به huggingface یا اینترنت نرود.
async function seedLocalMeta(model) {
  try {
    if (typeof caches === 'undefined') return;
    const key = env.cacheKey || 'transformers-cache';
    const cache = await caches.open(key);
    const base = new URL('./models/' + model + '/', import.meta.url).href;
    const files = ['tokenizer_config.json', 'preprocessor_config.json'];
    for (let i = 0; i < files.length; i++) {
      const url = base + files[i];
      let hit = null;
      try { hit = await cache.match(url); } catch (e) {}
      if (hit) continue;
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) continue;
      const buf = await res.arrayBuffer();
      await cache.put(url, new Response(buf, {
        status: 200,
        headers: { 'content-type': 'application/json', 'content-length': String(buf.byteLength) }
      }));
    }
  } catch (e) {}
}

async function loadModel(model, progressCb) {
  if (asr && currentModel === model) return asr;
  if (asr && currentModel !== model) {
    // فقط یک مدل در هر Worker بارگذاری می‌شود؛ در صورت تغییر نام، نمونهٔ قبلی رها می‌شود
    asr = null;
    currentModel = '';
  }
  await seedLocalMeta(model);
  asr = await pipeline('automatic-speech-recognition', model, {
    dtype: 'q8',
    device: 'wasm',
    progress_callback: function (p) { try { progressCb(p); } catch (e) {} }
  });
  currentModel = model;
  return asr;
}

// 🔧 v289.145: تلاش برای مدل درخواستی و در صورت شکست (مثلاً نبودن پوشهٔ whisper-tiny روی میزبان)
// جایگزینی خودکار با whisper-base
async function loadWithFallback(model, progressCb) {
  try {
    return await loadModel(model, progressCb);
  } catch (e) {
    if (model !== FALLBACK_MODEL) {
      try {
        return await loadModel(FALLBACK_MODEL, progressCb);
      } catch (e2) {
        throw e2;
      }
    }
    throw e;
  }
}

self.onmessage = async (ev) => {
  const m = (ev && ev.data) || {};
  try {
    if (m.type === 'load') {
      const t0 = performance.now();
      const model = m.model || FALLBACK_MODEL;
      await loadWithFallback(model, function (p) {
        if (p && p.status === 'progress') {
          self.postMessage({
            type: 'progress', file: String(p.file || ''), loaded: Number(p.loaded) || 0,
            total: Number(p.total) || 0, progress: Number(p.progress) || 0
          });
        }
      });
      self.postMessage({ type: 'ready', ms: Math.round(performance.now() - t0), model: currentModel });
    } else if (m.type === 'run') {
      const t0 = performance.now();
      const model = m.model || currentModel || FALLBACK_MODEL;
      const pipe = await loadWithFallback(model, function () {});
      const opts = { task: 'transcribe' };
      // زبان همیشه صریح فرستاده می‌شود تا Whisper به‌جای حدس‌زدن (و توهم انگلیسی) با زبان درست کار کند
      if (m.language) opts.language = String(m.language);
      const res = await pipe(m.audio, opts);
      self.postMessage({
        type: 'result', id: m.id || 0, text: String((res && res.text) || ''),
        ms: Math.round(performance.now() - t0), model: currentModel
      });
    }
  } catch (e) {
    self.postMessage({
      type: 'error', id: m.id || 0, stage: m.type || 'unknown',
      message: (e && e.message) ? String(e.message) : String(e),
      stack: String((e && e.stack) || '').slice(0, 800)
    });
  }
};

self.postMessage({ type: 'boot' });
