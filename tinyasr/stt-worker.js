// 🔧 v289.147: کارگر محلی تشخیص گفتار — موتور TinyASR (متن‌باز، مجوز Apache-2.0، github.com/dkaraush/tinyasr)
// با مدل دوزبانهٔ «en-fa» (مدل‌های huggingface.co/TelegramMessenger/TinyASR) که فارسی و انگلیسی را با هم پوشش می‌دهد.
// همهٔ دارایی‌ها از همین پوشهٔ vendor/tinyasr بارگذاری می‌شوند؛ هیچ CDN یا سرور خارجی در کار نیست.
// فایل‌ها: tinyasr.manifest.json (تعریف کامل)، هستهٔ WASM (نسخهٔ relaxed در صورت پشتیبانی مرورگر وگرنه نسخهٔ ساده)،
// silero_vad.onnx.gz و مدل en-fa.tzf.gz که به تکه‌های ≤ ۵٬۰۰۰٬۰۰۰ بایت (en-fa.tzf.gz.part1..N) شکسته شده است.
// ورودی: {type:'load', model} یا {type:'run', id, model, audio:Float32Array(16k mono), language}
// خروجی: {type:'boot'}، {type:'progress', file, loaded, total, progress}، {type:'ready', ms, model, wasm, bytes}،
//        {type:'result', id, text, ms, model}، {type:'error', id, stage, message, stack}
// مسیر بارگذاری: manifest خوانده و سخت‌گیرانه اعتبارسنجی می‌شود؛ سپس WASM، VAD و تکه‌های مدل به ترتیب با بررسی
// اندازه و sha256 هر فایل/تکه گرفته می‌شوند؛ مدل فشرده به صورت جریانی با DecompressionStream باز می‌شود تا حافظه
// اضافه برای نسخهٔ فشرده و بازشده هم‌زمان گرفته نشود؛ سپس tinyasr_load یک‌بار صدا زده می‌شود. هر «run» یک
// tinyasr_file_new با زبان صریح (fa یا en) و beam=1 می‌سازد، صدا را در گام‌های ۸۰٬۰۰۰ نمونه می‌دهد و متن را برمی‌گرداند.
// هیچ URL/CDN خارجی در کد نیست (فقط آدرس نسبی همین پوشه).

const ENGINE_MODEL = 'tinyasr-en-fa';
const MANIFEST_NAME = 'tinyasr.manifest.json';
const MANIFEST_FORMAT = 'yadavar-tinyasr-manifest-v1';
const CHUNK_MAX_BYTES = 10000000; // سقف هر فایل/تکه در پروژه (گیت‌هاب: هیچ فایلی > ۲۰MB)
const MAX_PARTS = 64;
const MAX_MODEL_RAW_BYTES = 512 * 1024 * 1024; // سقف ایمنی مدل باز‌شده
const MAX_MODEL_GZ_BYTES = 256 * 1024 * 1024; // سقف ایمنی مجموع تکه‌های فشردهٔ مدل (هر تکه ≤ ۱۰MB)
const BEAM = 1; // حریصانه (سریع‌ترین) مثل نسخهٔ دموی رسمی TinyASR
const PUSH_SAMPLES = 80000; // گام تغذیهٔ صدا به tinyasr_file_push
const LANGS = ['fa', 'en'];
const BASE_URL = new URL('./', import.meta.url);

const state = {
  ex: null, MEM: null, model: 0, ready: false, loading: false,
  wasmKind: '', actualModel: ENGINE_MODEL, bytesLoaded: 0, bytesTotal: 0
};

// ─── اعتبارسنجی manifest ──────────────────────────────────────────────
function validName(n) {
  return typeof n === 'string' && n.length > 0 && n.length <= 140 &&
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(n) && n.indexOf('..') < 0;
}
function validSha(s) {
  return typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
}
function validSize(n) {
  return typeof n === 'number' && isFinite(n) && n > 0 && Math.floor(n) === n && n <= CHUNK_MAX_BYTES;
}
function validTotalSize(n) {
  return typeof n === 'number' && isFinite(n) && n > 0 && Math.floor(n) === n && n <= MAX_MODEL_GZ_BYTES;
}
function validAsset(a, suffix, allowLarge) {
  if (!a || typeof a !== 'object') return false;
  if (!validName(a.name) || (suffix && !a.name.endsWith(suffix))) return false;
  if (!(allowLarge ? validTotalSize(a.size) : validSize(a.size))) return false;
  if (!validSha(a.sha256)) return false;
  return true;
}
function isValidManifest(man) {
  if (!man || typeof man !== 'object' || man.format !== MANIFEST_FORMAT) return false;
  if (man.model !== 'en-fa') return false;
  if (!Array.isArray(man.langs) || man.langs.indexOf('fa') < 0 || man.langs.indexOf('en') < 0) return false;
  if (!validAsset(man.vad, '.onnx.gz')) return false;
  if (!Array.isArray(man.wasm) || man.wasm.length < 1 || man.wasm.length > 4) return false;
  for (let i = 0; i < man.wasm.length; i++) if (!validAsset(man.wasm[i], '.wasm')) return false;
  if (!validAsset(man.modelFile, '.tzf.gz', true)) return false;
  if (!Array.isArray(man.parts) || man.parts.length < 1 || man.parts.length > MAX_PARTS) return false;
  if (man.count !== undefined && man.count !== man.parts.length) return false;
  let sum = 0;
  const seen = Object.create(null);
  for (let i = 0; i < man.parts.length; i++) {
    const p = man.parts[i];
    if (!p || typeof p !== 'object' || !validName(p.name) || !validSize(p.size) || !validSha(p.sha256)) return false;
    if (seen[p.name]) return false;
    seen[p.name] = true;
    sum += p.size;
  }
  if (sum !== man.modelFile.size) return false;
  return true;
}

// ─── ابزارهای بایت/هش/پیشرفت ─────────────────────────────────────────
function hexOf(buf) {
  const b = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16);
  return s;
}
async function sha256Hex(bytes) {
  try {
    const st = (typeof crypto !== 'undefined' && crypto && crypto.subtle) ? crypto.subtle : null;
    if (!st || typeof st.digest !== 'function') return null;
    return hexOf(await st.digest('SHA-256', bytes));
  } catch (e) { return null; }
}
function reportProgress() {
  const total = state.bytesTotal || 0;
  const loaded = Math.min(state.bytesLoaded, total || state.bytesLoaded);
  self.postMessage({
    type: 'progress', file: ENGINE_MODEL, loaded: loaded, total: total,
    progress: total > 0 ? loaded / total : 0
  });
}
function advance(n) {
  if (!(n > 0)) return;
  state.bytesLoaded += n;
  reportProgress();
}

// ─── دریافت فایل با بررسی دقیق اندازه (مستقل از هدر content-length پاسخ) ───
async function downloadInto(url, label, expectedSize, onChunk) {
  let res;
  try { res = await fetch(url); } catch (e) { throw new Error(label + ' دریافت نشد (خطای شبکه)'); }
  if (!res || !res.ok) throw new Error(label + ' دریافت نشد (HTTP ' + (res ? res.status : '?') + ')');
  const out = new Uint8Array(expectedSize);
  let got = 0;
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    for (;;) {
      const step = await reader.read();
      if (step.done) break;
      const chunk = step.value;
      if (!chunk || !chunk.length) continue;
      if (got + chunk.length > expectedSize) {
        try { await reader.cancel(); } catch (e) {}
        throw new Error(label + ' بزرگ‌تر از اندازهٔ اعلام‌شده (' + expectedSize + ' بایت) است');
      }
      out.set(chunk, got);
      got += chunk.length;
      if (onChunk) onChunk(chunk.length);
    }
  } else {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > expectedSize) throw new Error(label + ' بزرگ‌تر از اندازهٔ اعلام‌شده (' + expectedSize + ' بایت) است');
    out.set(buf, 0);
    got = buf.length;
    if (onChunk) onChunk(got);
  }
  if (got !== expectedSize) {
    throw new Error(label + ' ناقص است: ' + got + ' بایت به‌جای ' + expectedSize + ' بایت');
  }
  return out;
}
async function fetchVerified(asset, label, onChunk) {
  const bytes = await downloadInto(new URL(asset.name, BASE_URL).href, label, asset.size, onChunk);
  const hex = await sha256Hex(bytes);
  if (hex !== null && hex !== asset.sha256) {
    throw new Error(label + ' با چکیدهٔ SHA-256 مطابقت ندارد');
  }
  return bytes;
}

// ─── گشودن gzip ───────────────────────────────────────────────────────
async function gunzipBytes(u8, label) {
  if (!(u8.length >= 2 && u8[0] === 0x1f && u8[1] === 0x8b)) return u8;
  if (typeof DecompressionStream !== 'function') {
    throw new Error('مرورگر شما از باز کردن فشرده‌سازی gzip (DecompressionStream) پشتیبانی نمی‌کند');
  }
  try {
    const stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch (e) {
    throw new Error('باز کردن فایل فشردهٔ ' + label + ' ناموفق بود');
  }
}

// ─── مدل تکه‌ای: هر تکه جداگانه بررسی و به جریان gzip داده می‌شود ─────────
async function downloadModel(man, onChunk) {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('مرورگر شما از باز کردن فشرده‌سازی gzip (DecompressionStream) پشتیبانی نمی‌کند');
  }
  const parts = man.parts;
  const totalRaw = man.modelFile.size;
  const ds = new DecompressionStream('gzip');
  const writer = ds.writable.getWriter();
  const readPromise = (async function () {
    const reader = ds.readable.getReader();
    const pieces = [];
    let got = 0;
    for (;;) {
      const step = await reader.read();
      if (step.done) break;
      const c = step.value;
      if (!c || !c.length) continue;
      got += c.length;
      if (got > MAX_MODEL_RAW_BYTES) {
        try { await reader.cancel(); } catch (e) {}
        throw new Error('حجم مدل باز‌شدهٔ TinyASR غیرمنتظره بزرگ است');
      }
      pieces.push(c);
    }
    const out = new Uint8Array(got);
    let off = 0;
    for (let i = 0; i < pieces.length; i++) { out.set(pieces[i], off); off += pieces[i].length; }
    return out;
  })();
  readPromise.catch(function () {});
  function gzErr() {
    return new Error('باز کردن فایل فشردهٔ مدل (' + man.modelFile.name + ') ناموفق بود؛ فایل ناقص یا خراب است');
  }
  try {
    let off = 0;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      const label = 'تکهٔ ' + (i + 1) + ' از ' + parts.length + ' مدل (' + p.name + ')';
      const pb = await downloadInto(new URL(p.name, BASE_URL).href, label, p.size, onChunk);
      const hex = await sha256Hex(pb);
      if (hex !== null && hex !== p.sha256) {
        throw new Error(label + ' با چکیدهٔ SHA-256 مطابقت ندارد');
      }
      off += p.size;
      if (off > totalRaw) {
        throw new Error('مجموع تکه‌های مدل از اندازهٔ اعلام‌شده (' + totalRaw + ' بایت) بزرگ‌تر است');
      }
      try { await writer.write(pb); } catch (we) { throw gzErr(); }
    }
    if (off !== totalRaw) {
      throw new Error('مجموع تکه‌های مدل کامل نیست: ' + off + ' بایت به‌جای ' + totalRaw + ' بایت');
    }
    try { await writer.close(); } catch (ce) { throw gzErr(); }
    try { return await readPromise; } catch (re) { throw gzErr(); }
  } catch (e) {
    try { await writer.abort(e); } catch (e2) {}
    try { await readPromise; } catch (e2) {}
    throw e;
  }
}

// ─── دسترسی به حافظهٔ WASM ────────────────────────────────────────────
function memU8() { return new Uint8Array(state.MEM.buffer); }
function str(p) {
  if (!p) return '';
  const m = memU8();
  let e = p;
  const lim = Math.min(m.length, p + 65536);
  while (e < lim && m[e]) e++;
  return new TextDecoder().decode(m.subarray(p, e));
}
function put(bytes) {
  const ex = state.ex;
  const p = ex.tinyasr_alloc(bytes.length);
  if (!p) throw new Error('حافظهٔ موتور TinyASR کافی نیست');
  new Uint8Array(ex.memory.buffer).set(bytes, p);
  return [p, bytes.length];
}
function free(pair) {
  try { if (pair && state.ex) state.ex.tinyasr_dealloc(pair[0], pair[1]); } catch (e) {}
}
function cstr(s) {
  return put(new TextEncoder().encode(s + '\0'));
}
function withPcm(a, fn) {
  const ex = state.ex;
  const n = a.length * 4;
  const p = ex.tinyasr_alloc(n);
  if (!p) throw new Error('حافظهٔ موتور TinyASR کافی نیست');
  new Float32Array(ex.memory.buffer, p, a.length).set(a);
  try { return fn(p); } finally { try { ex.tinyasr_dealloc(p, n); } catch (e) {} }
}

// ─── بارگذاری کامل موتور (یک‌بار) ──────────────────────────────────────
async function doLoad() {
  state.ex = null; state.MEM = null; state.model = 0; state.ready = false;
  state.bytesLoaded = 0; state.bytesTotal = 0; state.wasmKind = '';

  let mres = null;
  try { mres = await fetch(new URL(MANIFEST_NAME, BASE_URL).href, { cache: 'no-cache' }); } catch (e) { mres = null; }
  if (!mres || !mres.ok) {
    throw new Error('فایل تعریف موتور TinyASR دریافت نشد' + (mres ? ' (HTTP ' + mres.status + ')' : ' (خطای شبکه)'));
  }
  let man = null;
  try { man = await mres.json(); } catch (e) { man = null; }
  if (!isValidManifest(man)) {
    throw new Error('فایل تعریف موتور TinyASR (tinyasr.manifest.json) نامعتبر یا ناقص است');
  }
  state.bytesTotal = man.wasm[0].size + man.vad.size + man.modelFile.size;
  state.bytesLoaded = 0;
  reportProgress();

  // ۱) هستهٔ WASM: نسخهٔ relaxed در صورت پشتیبانی مرورگر، وگرنه نسخهٔ ساده
  let wasmBytes = await fetchVerified(man.wasm[0], 'هستهٔ WASM موتور TinyASR (' + man.wasm[0].name + ')', advance);
  let wasmKind = 'relaxed';
  let okWasm = false;
  try { okWasm = WebAssembly.validate(wasmBytes); } catch (e) { okWasm = false; }
  if (!okWasm && man.wasm.length > 1) {
    const plain = man.wasm[1];
    state.bytesTotal += plain.size;
    wasmBytes = await fetchVerified(plain, 'هستهٔ WASM موتور TinyASR (' + plain.name + ')', advance);
    wasmKind = 'plain';
    try { okWasm = WebAssembly.validate(wasmBytes); } catch (e) { okWasm = false; }
  }
  if (!okWasm) throw new Error('هستهٔ WASM موتور TinyASR در این مرورگر قابل اجرا نیست');
  let ex = null;
  try {
    ex = new WebAssembly.Instance(new WebAssembly.Module(wasmBytes), {
      env: { now: function () { return performance.now() / 1000; } }
    }).exports;
  } catch (e) {
    throw new Error('راه‌اندازی هستهٔ WASM موتور TinyASR ناموفق بود');
  }
  if (!ex || typeof ex.tinyasr_load !== 'function' || typeof ex.tinyasr_file_new !== 'function' || !ex.memory) {
    throw new Error('هستهٔ WASM موتور TinyASR ناقص است (صادرات tinyasr_load/tinyasr_file_new/memory پیدا نشد)');
  }
  state.ex = ex; state.MEM = ex.memory;

  // ۲) فایل VAD (gzip → Silero VAD v5/v6)
  const vadGz = await fetchVerified(man.vad, 'فایل VAD موتور TinyASR (' + man.vad.name + ')', advance);
  const vadRaw = await gunzipBytes(vadGz, man.vad.name);

  // ۳) مدل تکه‌ای (en-fa.tzf.gz.part1..N) → جریان gzip → مدل خام
  const modelRaw = await downloadModel(man, advance);

  // ۴) tinyasr_load (مدل و VAD را کپی می‌کند؛ پس از آن بافرهای موقت آزاد می‌شوند)
  const a = put(modelRaw), v = put(vadRaw);
  const err = ex.tinyasr_alloc(512);
  if (!err) { free(a); free(v); throw new Error('حافظهٔ موتور TinyASR کافی نیست'); }
  new Uint8Array(ex.memory.buffer)[err] = 0;
  const m = ex.tinyasr_load(a[0], a[1], v[0], v[1], err, 512);
  const em = str(err);
  free(a); free(v);
  try { ex.tinyasr_dealloc(err, 512); } catch (e) {}
  if (!m) throw new Error('بارگذاری مدل TinyASR ناموفق بود' + (em ? ': ' + em : ''));

  state.model = m;
  state.wasmKind = wasmKind;
  state.actualModel = ENGINE_MODEL;
  state.ready = true;
}
async function loadEngine() {
  if (state.ready && state.ex && state.model) return;
  state.loading = true;
  try { await doLoad(); }
  catch (e) {
    state.ex = null; state.MEM = null; state.model = 0; state.ready = false;
    throw e;
  } finally { state.loading = false; }
}

// ─── تبدیل گفتار به متن (یک زبان صریح در هر اجرا) ──────────────────────
function wordsToText(words) {
  let s = '';
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const t = (w && typeof w.text === 'string') ? w.text : '';
    if (!t) continue;
    if (t === '\n' || t === '\n\n') { s += t; continue; }
    if (s && !w.join && s.charAt(s.length - 1) !== '\n') s += ' ';
    s += t;
  }
  return s.replace(/\n{3,}/g, '\n\n').trim();
}
function toFloat32(a) {
  if (a instanceof Float32Array) return a;
  if (a instanceof ArrayBuffer) return new Float32Array(a);
  if (a && a.buffer instanceof ArrayBuffer && typeof a.length === 'number') {
    return new Float32Array(a.buffer, a.byteOffset || 0, a.length);
  }
  return null;
}
function transcribe(audio, lang) {
  const ex = state.ex;
  const l = cstr(lang);
  const err = ex.tinyasr_alloc(512);
  if (!l[0] || !err) {
    free(l);
    if (err) { try { ex.tinyasr_dealloc(err, 512); } catch (e) {} }
    throw new Error('حافظهٔ موتور TinyASR کافی نیست');
  }
  new Uint8Array(ex.memory.buffer)[err] = 0;
  let f = 0, em = '';
  try {
    f = ex.tinyasr_file_new(state.model, l[0], BEAM, err, 512);
    em = str(err);
  } finally {
    free(l);
    try { ex.tinyasr_dealloc(err, 512); } catch (e) {}
  }
  if (!f) throw new Error('شروع تشخیص TinyASR ناموفق بود' + (em ? ': ' + em : ''));
  const words = [];
  function drain() {
    for (;;) {
      const r = ex.tinyasr_file_next(f);
      if (!r) break;
      try {
        const ws = JSON.parse(str(r));
        if (Array.isArray(ws)) for (let i = 0; i < ws.length; i++) words.push(ws[i]);
      } catch (e) {}
    }
  }
  try {
    for (let off = 0; off < audio.length; off += PUSH_SAMPLES) {
      const end = Math.min(off + PUSH_SAMPLES, audio.length);
      const ch = (off === 0 && end === audio.length) ? audio : audio.subarray(off, end);
      withPcm(ch, function (p) { ex.tinyasr_file_push(f, p, ch.length); });
      drain();
    }
    ex.tinyasr_file_finish(f);
    drain();
  } finally {
    try { ex.tinyasr_file_free(f); } catch (e) {}
  }
  return wordsToText(words);
}

// ─── پیام‌ها (پردازش سریالی: run تا پایان load صبر می‌کند) ───────────────
async function handleMessage(m) {
  try {
    if (m.type === 'load') {
      const t0 = performance.now();
      await loadEngine();
      self.postMessage({
        type: 'ready', ms: Math.round(performance.now() - t0), model: state.actualModel,
        wasm: state.wasmKind, bytes: state.bytesLoaded
      });
    } else if (m.type === 'run') {
      const t0 = performance.now();
      await loadEngine();
      const audio = toFloat32(m.audio);
      if (!audio || !audio.length) {
        self.postMessage({ type: 'result', id: m.id || 0, text: '', ms: 0, model: state.actualModel });
        return;
      }
      const lang = String(m.language || 'fa').toLowerCase();
      if (LANGS.indexOf(lang) < 0) {
        throw new Error('زبان درخواستی برای موتور TinyASR پشتیبانی نمی‌شود (فقط fa یا en)');
      }
      const text = transcribe(audio, lang);
      self.postMessage({
        type: 'result', id: m.id || 0, text: text,
        ms: Math.round(performance.now() - t0), model: state.actualModel
      });
    }
  } catch (e) {
    self.postMessage({
      type: 'error', id: m.id || 0, stage: m.type || 'unknown',
      message: (e && e.message) ? String(e.message) : String(e),
      stack: String((e && e.stack) || '').slice(0, 800)
    });
  }
}
let chain = Promise.resolve();
self.onmessage = function (ev) {
  const m = (ev && ev.data) || {};
  chain = chain.then(function () { return handleMessage(m); }).catch(function (e) {
    self.postMessage({
      type: 'error', id: m.id || 0, stage: m.type || 'unknown',
      message: (e && e.message) ? String(e.message) : String(e),
      stack: String((e && e.stack) || '').slice(0, 800)
    });
  });
};

self.postMessage({ type: 'boot' });
