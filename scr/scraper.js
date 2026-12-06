import { extractNumber, PRICE_LIKE, looksLikeBlockPage } from "./utils.js";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36";

// برای جلوگیری از مصرف زیاد CPU روی صفحات خیلی بزرگ، بیش از این مقدار بایت خام نمی‌خوانیم
const MAX_BYTES = 2_000_000;
// سقف نهایی طول متنِ پاک‌شده (بعد از حذف تگ‌ها، معمولاً خیلی کوچک‌تر از HTML خام است)
const MAX_TEXT_LENGTH = 500_000;
// جلوگیری از پیمایش خیلی عمیق در JSON-LDهای غیرعادی
const JSONLD_MAX_DEPTH = 14;

// کلیدهایی که معمولاً قیمت واقعی محصول را در schema.org/Product نگه می‌دارند
const JSONLD_PRICE_KEYS = new Set(["price", "lowprice", "highprice"]);

// ============================================================================
// چرا این‌طور؟
// قبلاً از HTMLRewriter (پارسر DOM واقعیِ Cloudflare) استفاده می‌کردیم، ولی این پارسر
// نسبت به HTML نامعتبر/ناقص بسیار سخت‌گیر است و روی صفحات مدرن (مثل اپ‌های Next.js که
// HTML را به‌صورت استریم و تکه‌تکه می‌فرستند) با خطای «No end tag» کاملاً متوقف می‌شود.
// برای حل ریشه‌ای این مشکل، هیچ پارسر واقعی HTML استفاده نمی‌کنیم: فقط با چند عبارت
// باقاعده‌ی ساده، تگ‌ها را پاک می‌کنیم. این روش هرگز خطا نمی‌دهد.
//
// نکته‌ی دوم و مهم‌تر: روی خیلی از فروشگاه‌های بزرگ (دیجی‌کالا، ویراکالا و مشابه‌ها)،
// قیمتی که واقعاً روی صفحه دیده می‌شود با جاوااسکریپت و *بعد از* بارگذاری اولیه ساخته
// می‌شود، پس اصلاً در HTML خامی که سرور می‌فرستد وجود ندارد. اما این سایت‌ها معمولاً
// برای اینکه گوگل بتواند قیمت را در نتایج جستجو نشان بدهد، قیمت واقعی را هم به‌صورت
// داده‌ی ساختاریافته (JSON-LD با schema.org/Product) در خودِ HTML می‌گذارند. اینجا
// این بلوک‌ها را جدا از بقیه‌ی متن بررسی می‌کنیم و وقتی پیدا شوند، به‌خاطر دقتشان
// اولویت بسیار بالاتری نسبت به حدس‌های متنی می‌گیرند.
// ============================================================================

// اگر RENDER_SERVICE_URL تنظیم شده باشد (سرویس Rendertron روی Render.com)، صفحه را
// با یک مرورگر واقعی (headless Chrome) باز می‌کند و HTML کاملاً رندرشده را برمی‌گرداند
// — یعنی همان چیزی که یک کاربر واقعی در مرورگرش می‌بیند، شامل قیمتی که با جاوااسکریپت
// ساخته می‌شود. الگوی آدرس طبق مستندات خودِ Rendertron: GET /render/<url>، که در آن
// فقط بخش query-string آدرس هدف باید percent-encode شود.
async function fetchRenderedHtml(url, env) {
  if (!env || !env.RENDER_SERVICE_URL) {
    throw new Error("سرویس رندر تنظیم نشده");
  }
  const target = new URL(url);
  const suffix = `${target.origin}${target.pathname}${encodeURIComponent(target.search)}`;
  const base = env.RENDER_SERVICE_URL.replace(/\/+$/, "");
  const renderUrl = `${base}/render/${suffix}`;

  const res = await fetch(renderUrl, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`سرویس رندر جواب نداد (HTTP ${res.status})`);
  return readCapped(res);
}

// یک HTML را پردازش می‌کند و متن/JSON-LD/تشخیص «صفحه‌ی مسدود» را برمی‌گرداند
function processHtml(html) {
  const text = htmlToVisibleText(html);
  const jsonLdObjects = extractJsonLdObjects(html);
  // اگر صفحه JSON-LD معتبر داشته باشد تقریباً قطعاً صفحه‌ی واقعی است (صفحات چالش
  // هیچ‌وقت داده‌ی schema.org ندارند)، پس حتی اگر کوتاه باشد، blocked حساب نمی‌شود.
  const looksBlocked = jsonLdObjects.length === 0 && looksLikeBlockPage(text);
  return { text, jsonLdObjects, looksBlocked };
}

// env اختیاری است (برای دسترسی به RENDER_SERVICE_URL). opts.forceRender یعنی از
// همان ابتدا سراغ نسخه‌ی رندرشده برو (برای آیتم‌هایی که از قبل می‌دانیم فقط با رندر
// واقعی جواب می‌دهند، تا وقت تلف نشود روی تلاش اول که شکست می‌خورد).
export async function fetchPageData(url, env, opts = {}) {
  const { forceRender = false } = opts;

  if (forceRender) {
    const html = await fetchRenderedHtml(url, env);
    return { ...processHtml(html), usedRender: true };
  }

  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`خطا در دریافت صفحه (HTTP ${res.status})`);
  const html = await readCapped(res);
  const direct = processHtml(html);

  // اگر نسخه‌ی خام مشکوک بود (صفحه‌ی چالش/خالی) و سرویس رندر در دسترس است،
  // یک‌بار هم با رندر واقعی (اجرای جاوااسکریپت) امتحان می‌کنیم
  if (direct.looksBlocked && env && env.RENDER_SERVICE_URL) {
    try {
      const renderedHtml = await fetchRenderedHtml(url, env);
      const rendered = processHtml(renderedHtml);
      if (!rendered.looksBlocked) {
        return { ...rendered, usedRender: true };
      }
    } catch (_) {
      // رندر هم جواب نداد؛ نتیجه‌ی خام (هرچند مشکوک) را برمی‌گردانیم
    }
  }

  return { ...direct, usedRender: false };
}

// خواندن بدنه‌ی پاسخ با سقف مشخص روی تعداد بایت‌ها، تا صفحات خیلی بزرگ وقت/CPU زیادی نگیرند
async function readCapped(res) {
  if (!res.body || !res.body.getReader) {
    return res.text(); // محیط‌هایی که stream reader ندارند
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let html = "";
  let bytesRead = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytesRead += value.byteLength;
    html += decoder.decode(value, { stream: true });
    if (bytesRead >= MAX_BYTES) {
      try {
        await reader.cancel();
      } catch (_) {
        /* مهم نیست */
      }
      break;
    }
  }
  html += decoder.decode();
  return html;
}

// تگ‌هایی که معمولاً جداکننده‌ی دو بخش متفاوت از صفحه‌اند (نه وسط یک کلمه/عدد)؛
// فقط برای همین‌ها موقع حذف، یک فاصله جایگزین می‌شود.
const BLOCK_TAGS = new Set([
  "div", "p", "br", "li", "ul", "ol", "tr", "td", "th", "table", "thead",
  "tbody", "tfoot", "h1", "h2", "h3", "h4", "h5", "h6", "section", "article",
  "header", "footer", "nav", "aside", "main", "form", "fieldset", "figure",
  "figcaption", "blockquote", "pre", "hr", "dl", "dt", "dd",
]);

function htmlToVisibleText(html) {
  let text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");

  // نکته‌ی مهم: خیلی سایت‌ها (از جمله فروشگاه‌های بزرگ) هر رقم قیمت را در یک تگ
  // inline جدا می‌گذارند (مثلاً <span>4</span><span>8</span>...). اگر این تگ‌ها را
  // هم مثل بقیه با یک فاصله جایگزین کنیم، عدد از هم می‌پاشد ("4 8" به‌جای "48").
  // پس فقط تگ‌های بلوکی (div، p، br و…) با فاصله جایگزین می‌شوند؛ تگ‌های inline
  // (span، b، i، a و…) بدون فاصله حذف می‌شوند تا ارقام چسبیده به هم بمانند.
  text = text.replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)[^>]*>/g, (_, tagName) =>
    BLOCK_TAGS.has(tagName.toLowerCase()) ? " " : ""
  );

  text = text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));

  // کاراکترهای نامرئی (zero-width) که بعضی سایت‌ها عمداً یا سهواً وسط اعداد می‌گذارند
  text = text.replace(/[\u200B\u2060\uFEFF]/g, "");

  text = text.replace(/\s+/g, " ").trim();

  if (text.length > MAX_TEXT_LENGTH) text = text.slice(0, MAX_TEXT_LENGTH);

  return text;
}

// همه‌ی بلوک‌های <script type="application/ld+json"> را جدا و پارس می‌کند
function extractJsonLdObjects(html) {
  const blocks = [...html.matchAll(/<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  const objects = [];
  for (const b of blocks) {
    try {
      objects.push(JSON.parse(b[1].trim()));
    } catch (_) {
      // JSON نامعتبر بود؛ نادیده می‌گیریم، نه خطا می‌دهیم (طبق همون فلسفه‌ی "هرگز crash نکن")
    }
  }
  return objects;
}

// داخل یک آبجکت JSON-LD دنبال کلیدهای قیمتی می‌گردد و مسیر دسترسی به هرکدام را برمی‌گرداند
function collectJsonLdPrices(node, out, path = [], depth = 0) {
  if (depth > JSONLD_MAX_DEPTH || node === null || typeof node !== "object") return;

  if (Array.isArray(node)) {
    node.forEach((item, i) => collectJsonLdPrices(item, out, [...path, i], depth + 1));
    return;
  }

  for (const [key, value] of Object.entries(node)) {
    if (JSONLD_PRICE_KEYS.has(key.toLowerCase()) && (typeof value === "number" || typeof value === "string")) {
      const num = typeof value === "number" ? value : extractNumber(value);
      if (!isNaN(num) && num > 0) out.push({ price: num, path: [...path, key] });
    }
    if (value && typeof value === "object") collectJsonLdPrices(value, out, [...path, key], depth + 1);
  }
}

export function buildJsonLdCandidates(jsonLdObjects) {
  const results = [];
  jsonLdObjects.forEach((obj, blockIndex) => {
    const found = [];
    collectJsonLdPrices(obj, found);
    for (const { price, path } of found) {
      results.push({
        locator: { type: "jsonld", blockIndex, path },
        price,
        preview: "داده‌ی رسمی سایت (schema.org)",
        score: 1000, // داده‌ی ساختاریافته خیلی قابل‌اعتمادتر از حدس متنی است
      });
    }
  });
  return results;
}

function getByPath(root, path) {
  let cur = root;
  for (const key of path) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[key];
  }
  return cur;
}

// با استفاده از «locator» دوباره همان عدد را در داده‌ی فعلی صفحه پیدا می‌کند.
// دو نوع locator پشتیبانی می‌شود:
//  - "jsonld": مسیر دقیق داخل داده‌ی ساختاریافته‌ی سایت (دقیق‌ترین حالت)
//  - "text" (یا بدون type، برای سازگاری با آیتم‌های قدیمی‌تر): انکر متنی + fallback ترتیبی
export function locate(data, locator) {
  if (!locator) throw new Error("اطلاعات لازم برای پیدا کردن قیمت موجود نیست");

  if (locator.type === "jsonld") {
    const obj = data.jsonLdObjects[locator.blockIndex];
    if (obj !== undefined) {
      const val = getByPath(obj, locator.path);
      const num = typeof val === "number" ? val : extractNumber(String(val ?? ""));
      if (!isNaN(num)) return num;
    }
    throw new Error("داده‌ی ساختاریافته‌ی سایت (JSON-LD) دیگر پیدا نشد یا تغییر کرده");
  }

  // نوع «text»
  const text = data.text;
  if (locator.anchor) {
    const positions = [];
    let idx = text.indexOf(locator.anchor);
    while (idx !== -1) {
      positions.push(idx);
      idx = text.indexOf(locator.anchor, idx + 1);
    }
    const pos = positions[locator.occurrence] ?? positions[positions.length - 1];
    if (pos !== undefined) {
      const after = text.slice(pos + locator.anchor.length, pos + locator.anchor.length + 60);
      const m = after.match(PRICE_LIKE);
      if (m) {
        const val = extractNumber(m[0]);
        if (!isNaN(val)) return val;
      }
    }
  }

  // fallback: اگر انکر پیدا نشد، بر اساس اینکه این عدد چندمین عدد شبیه قیمت در کل صفحه بود امتحان می‌کنیم
  if (typeof locator.ordinal === "number") {
    const all = [...text.matchAll(PRICE_LIKE)];
    if (all[locator.ordinal]) {
      const val = extractNumber(all[locator.ordinal][0]);
      if (!isNaN(val)) return val;
    }
  }

  throw new Error("عدد قیمت دیگر توی صفحه پیدا نشد (شاید ساختار سایت تغییر کرده)");
}

// گرفتن قیمت فعلی یک آیتم (برای چک‌های دوره‌ای و بروزرسانی دستی)
export async function fetchPrice(url, locator, env, opts) {
  const data = await fetchPageData(url, env, opts);
  return locate(data, locator);
}
