// ======================================================================
// نسخه‌ی تک‌فایلی ربات دنبال‌کننده‌ی قیمت (فلوی کاملاً دکمه‌ای، بدون نیاز به CSS)
// این فایل مخصوص کسانی است که می‌خواهند بدون نصب هیچ‌چیزی روی کامپیوتر،
// فقط از طریق سایت Cloudflare (ویرایشگر آنلاین) کد را بچسبانند.
// منطق دقیقاً همان src/*.js است که در یک فایل ادغام شده.
// ======================================================================


// ---------- utils.js ----------
// تبدیل ارقام فارسی/عربی به انگلیسی و پاک‌سازی جداکننده‌ها
function normalizeDigits(str) {
  const fa = "۰۱۲۳۴۵۶۷۸۹";
  const ar = "٠١٢٣٤٥٦٧٨٩";
  return String(str)
    .replace(/[۰-۹]/g, (d) => fa.indexOf(d))
    .replace(/[٠-٩]/g, (d) => ar.indexOf(d))
    .replace(/[,،]/g, "")
    .trim();
}

// از یک متن آزاد (که کاربر فرستاده یا از صفحه استخراج شده)، اولین عدد معتبر را درمی‌آورد
function extractNumber(text) {
  const cleaned = normalizeDigits(text).replace(/[^\d.]/g, "");
  if (!cleaned) return NaN;
  return parseFloat(cleaned);
}

function formatPrice(n) {
  if (n === null || n === undefined || isNaN(n)) return "نامشخص";
  return n.toLocaleString("en-US");
}

// یک رشته‌ی کوتاه و امن برای استفاده در callback_data و شناسه‌ی آیتم می‌سازد
function makeId(name) {
  const slug = name.trim().toLowerCase().replace(/\s+/g, "-").slice(0, 24);
  return slug || "item";
}

function truncate(str, max) {
  str = String(str).trim();
  return str.length > max ? str.slice(0, max - 1) + "…" : str;
}

// یک عدد «شبیه قیمت»: یا یک عدد با جداکننده‌ی هزارگان (مثل ۷۰۰,۰۰۰)
// یا حداقل ۲ رقم پشت‌سرهم (برای جلوگیری از گرفتن رقم‌های تک‌تنها مثل شماره‌ی مرحله)
// این الگو روی هر سه نوع رقم (فارسی، عربی، انگلیسی) یکسان کار می‌کند.
const PRICE_LIKE = /[\d۰-۹٠-٩]{1,3}(?:[,،][\d۰-۹٠-٩]{3})+|[\d۰-۹٠-٩]{2,}(?:\.[\d۰-۹٠-٩]+)?/g;

// کلمات کلیدی که اگر نزدیک عدد باشند، شانس قیمت‌بودنش را بالا می‌برند.
// نکته: اسم ارزها (دلار، یورو) عمداً اینجا نیستند — در سایت‌های نرخ ارز این کلمات
// توی منو/تیتر/جاهای دیگر هم زیاد تکرار می‌شوند و باعث امتیاز اشتباه می‌شوند؛
// «قیمت» و «نرخ» به‌تنهایی سیگنال کافی و دقیق‌تری هستند.
const HINT_WORDS = [
  "price", "cost", "amount", "value", "rate", "rial", "toman",
  "قیمت", "نرخ", "تومان", "ریال", "مبلغ",
];

// برچسب‌های اصلی و بسیار دقیق «مقدار فعلی» (قوی‌ترین سیگنال)
const PRIMARY_LABEL_WORDS = [
  "نرخ فعلی", "قیمت فعلی", "آخرین نرخ", "آخرین قیمت", "نرخ لحظه", "قیمت لحظه",
  "current price", "last price", "latest price",
];

// کلماتی که یعنی «این عدد همین الان معتبره». توجه: کلمه‌ی «روز» عمداً نیست، چون در
// «بالاترین قیمت روز» و «نرخ روز گذشته» هم هست و امتیاز اشتباه می‌دهد.
const CURRENT_VALUE_HINT_WORDS = [
  "آخرین", "لحظه", "فعلی", "جاری", "اکنون", "الان", "زنده",
  "live", "current", "latest", "now",
];

// کلماتی که یعنی این عدد یک آمار/تاریخچه/مقدار جانبی است، نه خودِ مقدار اصلی
const HISTORICAL_HINT_WORDS = [
  "تاریخچه", "سابقه", "آرشیو", "گذشته", "دیروز", "قبلی",
  "بیشترین", "کمترین", "بالاترین", "پایین ترین", "پایین‌ترین", "بازگشایی",
  "نوسان", "درصد", "تغییر", "میانگین", "حمایت", "مقاومت", "پیوت", "سقف",
  "history", "archive", "previous", "high", "low", "open", "change",
];

// اگر بلافاصله قبل از عدد، چیزی شبیه یک زمان (ساعت:دقیقه) باشد (با ارقام فارسی/عربی/
// انگلیسی)، این عدد تقریباً همیشه یک ردیف جدول تاریخچه است
const TIME_STAMP_PATTERN = /[\d۰-۹٠-٩]{1,2}\s*:\s*[\d۰-۹٠-٩]{2}\s*$/;

// آیا این عدد در بافت متنی‌اش «قیمت» نیست؟ (تکه‌ای از ساعت، تاریخ، درصد، اعشار، تغییر منفی)
// دقت: فقط وقتی تکه‌ی کوتاه (۱ تا ۴ رقمی) باشد؛ قیمت‌های بلند هیچ‌وقت ساعت/تاریخ نیستند،
// حتی اگر قبلشان «:» باشد (مثل «نرخ فعلی: ۲۵۸,۳۲۰,۰۰۰»).
const DIG = "[\\d۰-۹٠-٩]";
const RE_CLOCK_BEFORE = new RegExp(DIG + "\\s*:\\s*$");
const RE_CLOCK_AFTER = new RegExp("^\\s*:\\s*" + DIG);
const RE_DATE_BEFORE = new RegExp(DIG + "\\s*/\\s*$");
const RE_DATE_AFTER = new RegExp("^\\s*/\\s*" + DIG);
const RE_DECIMAL_BEFORE = new RegExp(DIG + "[.٫]$");

function isNonPriceContext(text, index, matchStr) {
  const digits = normalizeDigits(matchStr).replace(/[^\d]/g, "").length;
  const before = text.slice(Math.max(0, index - 6), index);
  const after = text.slice(index + matchStr.length, index + matchStr.length + 6);

  if (digits <= 2 && (RE_CLOCK_BEFORE.test(before) || RE_CLOCK_AFTER.test(after))) return true;
  if (digits <= 4 && (RE_DATE_BEFORE.test(before) || RE_DATE_AFTER.test(after))) return true;
  if (RE_DECIMAL_BEFORE.test(before)) return true; // مثل «23» از «1.23»
  if (/^\s*[%٪]/.test(after)) return true; // درصد
  if (/(?:^|[\s(|])-$/.test(before)) return true; // تغییر منفی مثل «-500»
  return false;
}

// نشانه‌هایی که معمولاً در صفحه‌ی «چالش ضد-ربات» (نه خودِ صفحه‌ی واقعی) دیده می‌شوند.
// بعضی سایت‌های بزرگ (مثلاً فروشگاه‌های پربازدید) به درخواست‌های خودکار، به‌جای
// صفحه‌ی واقعی، یکی از همین صفحات را نشان می‌دهند — که در آن صورت هیچ الگوریتمی
// نمی‌تواند قیمت واقعی را پیدا کند، چون اصلاً در اختیارش قرار نگرفته است.
const BLOCK_PAGE_HINTS = [
  "access denied", "attention required", "checking your browser",
  "just a moment", "captcha", "are you a robot", "are you human",
  "verify you are human", "cloudflare ray id", "403 forbidden",
  "ربات نیستید", "تایید هویت", "تأیید هویت", "دسترسی شما محدود",
  "درخواست شما مسدود", "لطفا کمی صبر کنید",
];

// حدس می‌زند که آیا متنِ دریافتی، صفحه‌ی واقعی بوده یا یک صفحه‌ی مسدودسازی/چالش.
// قطعی نیست (صرفاً یک علامت هشدار)، ولی برای راهنمایی کاربر مفید است.
function looksLikeBlockPage(text) {
  if (!text || text.length < 300) return true; // صفحه‌ی واقعی محصول معمولاً خیلی بزرگ‌تر از این است
  const lower = text.toLowerCase();
  return BLOCK_PAGE_HINTS.some((h) => lower.includes(h));
}


// ---------- storage.js ----------
// ---------- آیتم‌های دنبال‌شونده ----------

async function getItems(env, chatId) {
  const raw = await env.TRACKER_KV.get(`items:${chatId}`);
  return raw ? JSON.parse(raw) : [];
}

async function saveItems(env, chatId, items) {
  await env.TRACKER_KV.put(`items:${chatId}`, JSON.stringify(items));
  await addChatId(env, chatId);
}

async function getAllChatIds(env) {
  const raw = await env.TRACKER_KV.get("chat_ids");
  return raw ? JSON.parse(raw) : [];
}

async function addChatId(env, chatId) {
  const ids = await getAllChatIds(env);
  if (!ids.includes(chatId)) {
    ids.push(chatId);
    await env.TRACKER_KV.put("chat_ids", JSON.stringify(ids));
  }
}

// ---------- وضعیت مکالمه (برای فلوی دکمه‌ای چندمرحله‌ای) ----------
// هر چت یک "state" دارد که مرحله‌ی فعلی گفتگو و داده‌های موقتش را نگه می‌دارد،
// به‌اضافه‌ی id پیامی که داریم ویرایشش می‌کنیم (anchor) تا رابط کاربری تمیز بماند.

async function getState(env, chatId) {
  const raw = await env.TRACKER_KV.get(`state:${chatId}`);
  return raw ? JSON.parse(raw) : null;
}

async function setState(env, chatId, state) {
  await env.TRACKER_KV.put(`state:${chatId}`, JSON.stringify(state), {
    expirationTtl: 60 * 60 * 6, // اگر کاربر وسط کار رهاش کرد، بعد از ۶ ساعت خودش پاک می‌شود
  });
}

async function clearState(env, chatId) {
  await env.TRACKER_KV.delete(`state:${chatId}`);
}


// ---------- telegram.js ----------
const API = (env) => `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}`;

// ساخت ساختار کلید شیشه‌ای تلگرام از روی آرایه‌ی ساده
// rows = [[{text:"...", data:"callback_data"}], [...]]
function kb(rows) {
  return {
    inline_keyboard: rows.map((row) =>
      row.map((btn) => ({ text: btn.text, callback_data: btn.data }))
    ),
  };
}

async function sendMessage(env, chatId, text, keyboard = null) {
  const res = await fetch(`${API(env)}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: keyboard || undefined,
    }),
  });
  const data = await res.json();
  return data?.result?.message_id ?? null;
}

async function editMessage(env, chatId, messageId, text, keyboard = null) {
  const res = await fetch(`${API(env)}/editMessageText`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: keyboard || { inline_keyboard: [] },
    }),
  });
  return res.ok;
}

// اگر پیام قابل ویرایش نبود (مثلاً خیلی قدیمی شده)، یک پیام جدید می‌فرستد
async function renderStep(env, chatId, anchorId, text, keyboard = null) {
  if (anchorId) {
    const ok = await editMessage(env, chatId, anchorId, text, keyboard);
    if (ok) return anchorId;
  }
  return sendMessage(env, chatId, text, keyboard);
}

async function answerCallback(env, callbackQueryId, text = "") {
  await fetch(`${API(env)}/answerCallbackQuery`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ callback_query_id: callbackQueryId, text }),
  });
}


// ---------- scraper.js ----------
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
async function fetchPageData(url, env, opts = {}) {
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

function buildJsonLdCandidates(jsonLdObjects) {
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
function locate(data, locator) {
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
      const winStart = pos + locator.anchor.length;
      const window = text.slice(winStart, winStart + 60);
      // اولین عدد «واقعاً قیمت‌مانند» بعد از برچسب (ساعت/درصد/اعشار/تغییر را رد می‌کنیم)
      for (const m of window.matchAll(PRICE_LIKE)) {
        if (isNonPriceContext(text, winStart + m.index, m[0])) continue;
        const val = extractNumber(m[0]);
        if (!isNaN(val)) return val;
      }
    }
    // عمداً fallback ترتیبی نداریم: وقتی برچسب هست ولی پیدا نمی‌شود، «چندمین عدد صفحه»
    // روی صفحه‌های زنده (جدول‌هایی که دائم ردیف جدید می‌گیرند) می‌پرد روی یک عدد
    // بی‌ربط و باعث هشدار اشتباه می‌شود. بهتر است صادقانه خطا بدهیم.
    throw new Error("برچسب کنار قیمت دیگر توی صفحه پیدا نشد (شاید ساختار سایت عوض شده)؛ آیتم را دوباره اضافه کن");
  }

  // فقط اگر از ابتدا هیچ برچسبی نداشتیم، به شماره‌ی ترتیبی تکیه می‌کنیم (کم‌اعتمادترین حالت)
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
async function fetchPrice(url, locator, env, opts) {
  const data = await fetchPageData(url, env, opts);
  return locate(data, locator);
}


// ---------- discover.js ----------
const ANCHOR_WINDOW = 40; // چند کاراکتر قبل از عدد را برای ساخت anchor بررسی می‌کنیم
const ANCHOR_MAX_LEN = 30; // طول نهایی anchor

// کلماتی که نشان می‌دهند عدد نزدیکشان احتمالاً قیمت نیست (شماره تماس، کد پستی و…)
const NEGATIVE_HINT_WORDS = [
  "تماس", "تلفن", "موبایل", "پشتیبانی", "شماره تماس", "کد پستی",
  "فروشنده", "واتساپ", "تلگرام", "نمابر", "فکس",
];

// تعداد تکرار یک رشته (anchor) در متن، قبل از موقعیت مشخص‌شده
function countOccurrencesBefore(text, needle, beforeIndex) {
  let count = 0;
  let idx = text.indexOf(needle);
  while (idx !== -1 && idx < beforeIndex) {
    count++;
    idx = text.indexOf(needle, idx + 1);
  }
  return count;
}

// شماره موبایل ایرانی: دقیقاً ۱۱ رقم و با ۰۹ شروع می‌شود — این هیچ‌وقت قیمت نیست
function looksLikePhoneNumber(rawDigits) {
  return /^09\d{9}$/.test(rawDigits);
}

// کل متنِ قابل‌مشاهده را برای اعداد شبیه قیمت می‌گردد و برای هرکدام، یک «locator»
// از نوع «text» (انکر متنی + occurrence + fallback ترتیبی) می‌سازد
function buildTextCandidates(text) {
  const results = [];
  const allMatches = [...text.matchAll(PRICE_LIKE)];
  let previousMatchEnd = 0; // برای اینکه anchor یک عدد، محتوای مربوط به عدد قبلی را قورت ندهد

  allMatches.forEach((m, ordinal) => {
    const matchIndex = m.index;
    const value = extractNumber(m[0]);
    if (isNaN(value) || value < 10 || value > 1_000_000_000_000) {
      previousMatchEnd = matchIndex + m[0].length;
      return;
    }

    // شماره موبایل را اصلاً به‌عنوان قیمت در نظر نمی‌گیریم (نه فقط کم‌امتیاز می‌کنیم)
    const rawDigits = normalizeDigits(m[0]).replace(/[^\d]/g, "");
    if (looksLikePhoneNumber(rawDigits)) {
      previousMatchEnd = matchIndex + m[0].length;
      return;
    }

    // تکه‌ی ساعت/تاریخ/درصد/اعشار/تغییر منفی؟ (با بررسی دقیق بافت؛ «نرخ فعلی: ۲۵۸,۳۲۰,۰۰۰»
    // که قبلش «:» است، به‌اشتباه ساعت حساب نمی‌شود چون عدد بلند است)
    if (isNonPriceContext(text, matchIndex, m[0])) {
      previousMatchEnd = matchIndex + m[0].length;
      return;
    }

    // نکته‌ی مهم: وقتی چند عدد به‌هم نزدیک‌اند (مثل «آخرین نرخ ۲۹۸,۰۰۰ ۰.۷۴۴٪ ۱۴:۵۰»)،
    // نباید anchor این عدد از روی برچسب مربوط به عدد *قبلی* ساخته شود؛ پس پنجره را به
    // انتهای عدد قبلی هم محدود می‌کنیم.
    const windowStart = Math.max(0, matchIndex - ANCHOR_WINDOW, previousMatchEnd);
    previousMatchEnd = matchIndex + m[0].length;
    let raw = text.slice(windowStart, matchIndex);
    raw = raw.replace(/[\d۰-۹٠-٩,،.\s]+$/, "");
    const anchor = raw.trim().slice(-ANCHOR_MAX_LEN) || null;

    let occurrence = 0;
    let score = 0;

    if (anchor) {
      const anchorStart = text.lastIndexOf(anchor, matchIndex);
      occurrence = countOccurrencesBefore(text, anchor, anchorStart >= 0 ? anchorStart : matchIndex);

      // «آخرین نرخ»، «قیمت لحظه‌ای» و مشابه: این دقیقاً همان برچسبی است که سایت‌های
      // نرخ ارز/قیمت زنده برای مقدار اصلی استفاده می‌کنند؛ خیلی قوی‌تر از یک
      // کلمه‌ی کلیدی عمومی است.
      if (PRIMARY_LABEL_WORDS.some((w) => anchor.toLowerCase().includes(w))) score += 150;
      else if (CURRENT_VALUE_HINT_WORDS.some((w) => anchor.toLowerCase().includes(w))) score += 100;
      else if (HINT_WORDS.some((w) => anchor.toLowerCase().includes(w))) score += 50;

      if (NEGATIVE_HINT_WORDS.some((w) => anchor.includes(w))) score -= 200;
      if (HISTORICAL_HINT_WORDS.some((w) => anchor.toLowerCase().includes(w))) score -= 80;

      // اگر درست قبل از عدد یک زمان (ساعت:دقیقه) باشد، تقریباً همیشه یعنی این یک
      // ردیف جدول تاریخچه است (مثل جدول‌های نرخ ارز که هر چند دقیقه رکورد جدید
      // اضافه می‌کنند)، نه مقدار اصلی/فعلی — باید به‌شدت کم‌امتیاز شود
      if (TIME_STAMP_PATTERN.test(anchor)) score -= 150;

      score += Math.max(0, 30 - anchor.length);
    } else {
      score -= 10; // بدون anchor، قابلیت اعتماد کمتری دارد (ولی همچنان به‌عنوان آخرین راه نگه داشته می‌شود)
    }

    // عدد صحیح کوچک (مثل «۱۸» در «طلای ۱۸ عیار» یا «۷۵۰») تقریباً هیچ‌وقت قیمت نیست؛
    // مگر اینکه برچسب خیلی قوی داشته باشد که امتیازش را جبران کند
    if (value < 1000 && Number.isInteger(value) && !/[,،.]/.test(m[0])) score -= 60;

    const previewEnd = Math.min(text.length, matchIndex + m[0].length + 15);
    const preview = truncate(normalizeDigits(text.slice(windowStart, previewEnd)), 40);

    results.push({
      locator: { type: "text", anchor, occurrence, ordinal },
      price: value,
      preview,
      score,
    });
  });

  return results;
}

// کلید یکتای هر locator برای دی‌دوپ کردن (مستقل از نوعش)
function locatorKey(locator) {
  if (locator.type === "jsonld") return `jsonld:${locator.blockIndex}:${locator.path.join(".")}`;
  return `text:${locator.anchor}:${locator.occurrence}`;
}

function rankCandidates(results) {
  // اگر چند locator مختلف دقیقاً به یک عدد رسیدند، فقط بهترینش را نگه می‌داریم
  const byPrice = new Map();
  for (const c of results) {
    const existing = byPrice.get(c.price);
    if (!existing || existing.score < c.score) byPrice.set(c.price, c);
  }
  return [...byPrice.values()].sort((a, b) => b.score - a.score).slice(0, 5);
}

// اگر عدد دقیقاً پیدا نشد (مثلاً چون قیمت زنده بین دیدن کاربر و گرفتن ربات عوض شده)،
// نزدیک‌ترین اعداد (تا ۲٪ اختلاف) را برمی‌گرداند و approximate=true می‌گذارد
function matchByValue(results, targetValue) {
  const dedupe = (list) => {
    const seen = new Map();
    for (const c of list) {
      const key = locatorKey(c.locator);
      const existing = seen.get(key);
      if (!existing || existing.score < c.score) seen.set(key, c);
    }
    return [...seen.values()];
  };

  const exact = dedupe(results.filter((c) => Math.abs(c.price - targetValue) < 0.01));
  if (exact.length > 0) {
    return { list: exact.sort((a, b) => b.score - a.score).slice(0, 5), approximate: false };
  }

  const near = dedupe(
    results.filter((c) => Math.abs(c.price - targetValue) / targetValue <= 0.02)
  );
  near.sort(
    (a, b) =>
      Math.abs(a.price - targetValue) - Math.abs(b.price - targetValue) || b.score - a.score
  );
  return { list: near.slice(0, 5), approximate: near.length > 0 };
}

// حدس خودکار: اول دنبال داده‌ی ساختاریافته‌ی رسمی سایت (JSON-LD) می‌گردد، چون خیلی
// دقیق‌تر از حدسِ متنی است و حتی روی سایت‌هایی که قیمت را با جاوااسکریپت می‌سازند هم
// اغلب درست کار می‌کند (چون این داده برای گوگل گذاشته شده، نه برای چشم کاربر).
// env (اختیاری) برای دسترسی به سرویس رندر (در صورت تنظیم‌شدن) استفاده می‌شود.
// خروجی همیشه شامل «blocked» و «usedRender» هم هست: اولی هشدار صفحه‌ی مسدودشده،
// دومی اینکه آیا برای رسیدن به این نتیجه از رندر واقعی (نه HTML خام) استفاده شد —
// که در آن صورت باید روی آیتم ذخیره شود تا چک‌های بعدی هم مستقیم از رندر استفاده کنند.
async function discoverCandidates(url, env) {
  const data = await fetchPageData(url, env);
  const jsonldCandidates = buildJsonLdCandidates(data.jsonLdObjects);
  const textCandidates = buildTextCandidates(data.text);
  return {
    candidates: rankCandidates([...jsonldCandidates, ...textCandidates]),
    blocked: data.looksBlocked,
    usedRender: data.usedRender,
  };
}

// جست‌وجوی دقیق: کاربر عددی را که با چشم روی صفحه دیده می‌دهد، و اینجا دقیقاً
// همان عدد پیدا می‌شود (هم در داده‌ی ساختاریافته، هم در متن صفحه)
async function findByValue(url, targetValue, env) {
  const data = await fetchPageData(url, env);
  const jsonldCandidates = buildJsonLdCandidates(data.jsonLdObjects);
  const textCandidates = buildTextCandidates(data.text);
  const { list, approximate } = matchByValue([...jsonldCandidates, ...textCandidates], targetValue);
  return {
    candidates: list,
    approximate,
    blocked: data.looksBlocked,
    usedRender: data.usedRender,
  };
}


// ---------- index.js ----------
// ---------- متن‌ها و کیبوردهای ثابت ----------

const MAIN_MENU_TEXT =
  "سلام! 👋\nمن می‌تونم قیمت هر صفحه‌ای رو برات دنبال کنم و وقتی به هدفت رسید خبرت کنم.\n\nیکی از گزینه‌ها رو انتخاب کن:";

const MAIN_MENU_KB = kb([
  [{ text: "➕ افزودن آیتم جدید", data: "add" }],
  [{ text: "📋 لیست آیتم‌های من", data: "list" }],
  [{ text: "❓ راهنما", data: "help" }],
]);

const HELP_TEXT =
  "راهنما 📖\n\n➕ <b>افزودن آیتم جدید</b>: فقط لینک صفحه رو بفرست؛ من خودم دنبال عدد قیمت می‌گردم و چندتا گزینه نشونت می‌دم تا انتخاب کنی.\n\n📋 <b>لیست</b>: همه‌ی آیتم‌هات رو می‌بینی و می‌تونی هرکدوم رو بروزرسانی/ویرایش/حذف کنی.\n\nهر چند دقیقه یک‌بار خودم خودکار چک می‌کنم و اگه قیمت به هدف رسید، همین‌جا بهت پیام می‌دم. 🔔";

// ---------- توابع نمایش ----------

function candidatesKeyboard(candidates) {
  const rows = candidates.map((c, idx) => [
    { text: `${formatPrice(c.price)} — ${c.preview}`, data: `pick:${idx}` },
  ]);
  rows.push([{ text: "🔢 هیچ‌کدوم، عدد رو خودم تایپ می‌کنم", data: "byvalue" }]);
  rows.push([{ text: "❌ انصراف", data: "cancel" }]);
  return kb(rows);
}

function notFoundKeyboard() {
  return kb([
    [{ text: "🔢 عدد رو خودم تایپ می‌کنم", data: "byvalue" }],
    [{ text: "❌ انصراف", data: "cancel" }],
  ]);
}

function listView(items) {
  if (items.length === 0) {
    return {
      text: "هنوز هیچ آیتمی اضافه نکردی. بزن بریم اولین آیتم رو اضافه کنیم 👇",
      keyboard: kb([[{ text: "➕ افزودن آیتم جدید", data: "add" }]]),
    };
  }
  const lines = items.map((i) => {
    const icon = i.alerted ? "🔔" : "⏳";
    return `${icon} <b>${i.name}</b> — ${formatPrice(i.lastPrice)}`;
  });
  const text = `📋 آیتم‌های تو:\n\n${lines.join("\n")}\n\nروی هرکدوم بزن برای مدیریتش:`;
  const rows = items.map((i) => [{ text: truncate(i.name, 24), data: `manage:${i.id}` }]);
  rows.push([{ text: "➕ افزودن آیتم جدید", data: "add" }]);
  return { text, keyboard: kb(rows) };
}

function itemDetailText(item) {
  const dirFa = item.direction === "below" ? "📉 ارزون‌تر از" : "📈 گرون‌تر از";
  const status = item.alerted ? "🔔 به هدف رسیده" : "⏳ در انتظار رسیدن به هدف";
  return `<b>${item.name}</b>\n\nآخرین قیمت: ${formatPrice(item.lastPrice)}\nهدف: ${dirFa} ${formatPrice(
    item.targetPrice
  )}\nوضعیت: ${status}`;
}

function itemDetailKeyboard(id) {
  return kb([
    [{ text: "🔄 بروزرسانی الان", data: `refresh:${id}` }],
    [{ text: "✏️ تغییر قیمت هدف", data: `edittarget:${id}` }],
    [{ text: "🗑 حذف این آیتم", data: `delete:${id}` }],
    [{ text: "⬅️ بازگشت به لیست", data: "list" }],
  ]);
}

function uniqueId(items, name) {
  const base = makeId(name);
  let id = base;
  let n = 2;
  while (items.some((i) => i.id === id)) {
    id = `${base}-${n}`;
    n++;
  }
  return id;
}

// ---------- چک کردن یک آیتم (مشترک بین cron و دکمه‌ی «بروزرسانی الان») ----------

async function checkItem(item, env) {
  try {
    const price = await fetchPrice(item.url, item.locator, env, { forceRender: item.needsRender });

    // محافظ: اگر عدد خوانده‌شده خیلی با آخرین قیمت معتبر فرق دارد (بیش از ۴۰٪)، احتمالاً
    // ربات یک عدد بی‌ربط خوانده، نه اینکه قیمت واقعاً این‌قدر پریده. یک‌بار صبر می‌کنیم؛
    // فقط اگر چک بعدی هم تقریباً همان عدد را داد، قبولش می‌کنیم (مثلاً حراج واقعی).
    if (item.lastPrice > 0) {
      const deviation = Math.abs(price - item.lastPrice) / item.lastPrice;
      if (deviation > 0.4) {
        const confirmed =
          item.pendingPrice > 0 && Math.abs(price - item.pendingPrice) / item.pendingPrice < 0.02;
        if (!confirmed) {
          item.pendingPrice = price;
          return { ok: true, justAlerted: false, suspicious: true };
        }
      }
    }
    delete item.pendingPrice;

    item.lastPrice = price;
    const reached =
      item.direction === "below" ? price <= item.targetPrice : price >= item.targetPrice;
    const justAlerted = reached && !item.alerted;
    item.alerted = reached;
    return { ok: true, justAlerted, suspicious: false };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ---------- مدیریت پیام‌های متنی ----------

async function handleMessage(update, env) {
  const msg = update.message;
  if (!msg || !msg.text) return;
  const chatId = msg.chat.id;
  const text = msg.text.trim();

  if (text === "/start" || text === "/help" || text === "/menu") {
    await clearState(env, chatId);
    await sendMessage(env, chatId, MAIN_MENU_TEXT, MAIN_MENU_KB);
    return;
  }

  const state = await getState(env, chatId);
  if (!state || !state.step) {
    await sendMessage(env, chatId, "از دکمه‌ها استفاده کن 👇", MAIN_MENU_KB);
    return;
  }

  const anchor = state.anchor;

  // این دو مرحله فقط با دکمه جلو می‌روند؛ اگر کاربر متن فرستاد، دوباره دکمه‌ها را نشان می‌دهیم
  if (state.step === "pick") {
    await renderStep(env, chatId, anchor, "لطفاً از دکمه‌های بالا یکی رو انتخاب کن 👆", candidatesKeyboard(state.candidates));
    return;
  }
  if (state.step === "direction") {
    await renderStep(
      env,
      chatId,
      anchor,
      "لطفاً از دکمه‌ها انتخاب کن 👆",
      kb([
        [{ text: "📉 وقتی ارزون‌تر شد", data: "dir:below" }],
        [{ text: "📈 وقتی گرون‌تر شد", data: "dir:above" }],
        [{ text: "❌ انصراف", data: "cancel" }],
      ])
    );
    return;
  }

  if (state.step === "url") {
    if (!/^https?:\/\//i.test(text)) {
      await renderStep(
        env,
        chatId,
        anchor,
        "این یه لینک معتبر نیست؛ باید با http:// یا https:// شروع بشه. دوباره امتحان کن:",
        kb([[{ text: "❌ انصراف", data: "cancel" }]])
      );
      return;
    }

    await renderStep(env, chatId, anchor, "🔎 دارم صفحه رو می‌خونم و دنبال قیمت می‌گردم...");

    let candidates, blocked, usedRender;
    try {
      ({ candidates, blocked, usedRender } = await discoverCandidates(text, env));
    } catch (err) {
      await setState(env, chatId, { step: "url", url: text, anchor });
      await renderStep(
        env,
        chatId,
        anchor,
        `❌ نتونستم صفحه رو بخونم:\n${err.message}\n\nمی‌تونی لینک درست رو دوباره بفرستی، یا اگه مطمئنی لینک درسته، بگو چه عددی رو می‌بینی تا خودم پیداش کنم.`,
        notFoundKeyboard()
      );
      return;
    }

    if (candidates.length === 0) {
      await setState(env, chatId, { step: "url", url: text, anchor });
      await renderStep(
        env,
        chatId,
        anchor,
        blocked
          ? "🚫 به‌نظر می‌رسه این سایت صفحه‌ی واقعی رو به ربات نشون نداده (احتمالاً سیستم ضد-ربات/چالش امنیتی داره) — نه یه عدد اشتباه، بلکه اصلاً هیچ قیمتی توی چیزی که گرفتم نبود. این حالت، محدودیت این سایت خاصه، نه چیزی که با تایپ‌کردن عدد حل بشه. اگه سایت دیگه‌ای رو امتحان کنی احتمالاً جواب می‌ده."
          : "نتونستم خودم عدد قیمتی رو پیدا کنم. مشکلی نیست — فقط بگو چه عددی رو روی صفحه می‌بینی تا خودم پیداش کنم:",
        blocked ? kb([[{ text: "❌ انصراف", data: "cancel" }]]) : notFoundKeyboard()
      );
      return;
    }

    await setState(env, chatId, { step: "pick", url: text, candidates, anchor, usedRender });
    await renderStep(
      env,
      chatId,
      anchor,
      blocked
        ? "⚠️ این اعداد رو پیدا کردم، ولی صفحه‌ای که گرفتم شبیه صفحه‌ی واقعی سایت نبود (احتمالاً ضد-ربات سایت جلوشو گرفته)؛ پس این اعداد احتمالاً درست نیستن. اگه می‌خوای امتحان کن، ولی اگه هیچ‌کدوم درست نبود، این سایت با این روش قابل‌دنبال‌کردن نیست:"
        : "این اعداد رو توی صفحه پیدا کردم. کدومش قیمت موردنظرته؟",
      candidatesKeyboard(candidates)
    );
    return;
  }

  if (state.step === "await_value") {
    const target = extractNumber(text);
    if (isNaN(target) || target <= 0) {
      await renderStep(
        env,
        chatId,
        anchor,
        "این یه عدد معتبر نیست. فقط رقمی که روی صفحه می‌بینی رو بفرست، مثلاً 700000",
        kb([[{ text: "❌ انصراف", data: "cancel" }]])
      );
      return;
    }

    await renderStep(env, chatId, anchor, "🔎 دارم دنبال این عدد توی صفحه می‌گردم...");

    let matches, blocked, usedRender, approximate;
    try {
      ({ candidates: matches, blocked, usedRender, approximate } = await findByValue(state.url, target, env));
    } catch (err) {
      await setState(env, chatId, { step: "await_value", url: state.url, anchor });
      await renderStep(env, chatId, anchor, `❌ نتونستم صفحه رو بخونم:\n${err.message}`, kb([[{ text: "❌ انصراف", data: "cancel" }]]));
      return;
    }

    if (matches.length === 0) {
      await setState(env, chatId, { step: "await_value", url: state.url, anchor });
      await renderStep(
        env,
        chatId,
        anchor,
        blocked
          ? "🚫 این عدد رو پیدا نکردم چون اصلاً به‌نظر نمی‌رسه صفحه‌ی واقعی سایت رو گرفته باشم (احتمالاً سیستم ضد-ربات سایت جلوشو گرفته). این محدودیتِ همین سایت خاصه؛ با سایت دیگه‌ای امتحان کن."
          : "همچین عددی رو توی صفحه پیدا نکردم 🤔\n\nیا عدد رو کمی فرق نوشتی (یه بار دیگه دقیق همونی که روی صفحه نوشته رو بفرست)، یا سایت قیمت رو با جاوااسکریپت نشون می‌ده که در اون صورت این روش جواب نمی‌ده.",
        blocked
          ? kb([[{ text: "❌ انصراف", data: "cancel" }]])
          : kb([
              [{ text: "📋 از بین گزینه‌های پیشنهادی خودم", data: "suggest" }],
              [{ text: "❌ انصراف", data: "cancel" }],
            ])
      );
      return;
    }

    if (matches.length === 1 && !approximate) {
      const m = matches[0];
      await setState(env, chatId, { step: "name", url: state.url, locator: m.locator, price: m.price, anchor, usedRender });
      await renderStep(
        env,
        chatId,
        anchor,
        `پیدا شد ✅ (${formatPrice(m.price)})\n\nاین آیتم رو چی صدا کنم؟`,
        kb([[{ text: "❌ انصراف", data: "cancel" }]])
      );
      return;
    }

    // عدد در چند جای صفحه تکرار شده؛ از کاربر می‌خواهیم مشخص کند کدام درست است
    await setState(env, chatId, { step: "pick", url: state.url, candidates: matches, anchor, usedRender });
    await renderStep(
      env,
      chatId,
      anchor,
      approximate
        ? "عدد دقیقاً همین رو پیدا نکردم، ولی این اعداد بهش خیلی نزدیکن (قیمت‌های زنده ممکنه از وقتی که خودت دیدی تا وقتی که من صفحه رو گرفتم عوض شده باشن). کدومش درسته؟"
        : "این عدد رو توی چند جای صفحه پیدا کردم. کدومش قیمت موردنظرته؟",
      candidatesKeyboard(matches)
    );
    return;
  }

  if (state.step === "name") {
    const name = text.slice(0, 40);
    await setState(env, chatId, { ...state, step: "direction", name });
    await renderStep(
      env,
      chatId,
      anchor,
      `باشه، «${name}» رو ثبت می‌کنم.\n\nکِی خبرت کنم؟`,
      kb([
        [{ text: "📉 وقتی ارزون‌تر شد", data: "dir:below" }],
        [{ text: "📈 وقتی گرون‌تر شد", data: "dir:above" }],
        [{ text: "❌ انصراف", data: "cancel" }],
      ])
    );
    return;
  }

  if (state.step === "target") {
    const target = extractNumber(text);
    if (isNaN(target) || target <= 0) {
      await renderStep(
        env,
        chatId,
        anchor,
        "این یه عدد معتبر نیست. فقط رقم بفرست، مثلاً 700000",
        kb([[{ text: "❌ انصراف", data: "cancel" }]])
      );
      return;
    }

    const items = await getItems(env, chatId);
    const id = uniqueId(items, state.name);
    items.push({
      id,
      name: state.name,
      url: state.url,
      locator: state.locator,
      targetPrice: target,
      direction: state.direction,
      lastPrice: state.price,
      alerted: false,
      // اگر پیدا کردن این آیتم از ابتدا به رندر واقعی نیاز داشت، این را به خاطر
      // می‌سپاریم تا چک‌های دوره‌ای بعدی هم مستقیم سراغ رندر بروند (به‌جای اینکه
      // هر بار اول با HTML خام امتحان کنند که از قبل می‌دانیم شکست می‌خورد)
      needsRender: !!state.usedRender,
    });
    await saveItems(env, chatId, items);
    await clearState(env, chatId);

    const dirFa = state.direction === "below" ? "ارزون‌تر" : "گرون‌تر";
    const renderNote = state.usedRender
      ? "\n\n🖥 این سایت نیاز به رندر کامل صفحه داشت؛ چک‌های بعدی ممکنه کمی کندتر از حالت عادی باشن."
      : "";
    await renderStep(
      env,
      chatId,
      anchor,
      `✅ تمام! «${state.name}» اضافه شد.\n\nقیمت فعلی: ${formatPrice(
        state.price
      )}\nهشدار: وقتی ${dirFa} از ${formatPrice(target)} بشه بهت خبر می‌دم.${renderNote}`,
      kb([
        [{ text: "📋 مشاهده لیست", data: "list" }],
        [{ text: "➕ افزودن یکی دیگه", data: "add" }],
      ])
    );
    return;
  }

  if (state.step === "edit_target") {
    const target = extractNumber(text);
    if (isNaN(target) || target <= 0) {
      await renderStep(
        env,
        chatId,
        anchor,
        "این یه عدد معتبر نیست. دوباره امتحان کن:",
        kb([[{ text: "❌ انصراف", data: `manage:${state.itemId}` }]])
      );
      return;
    }

    const items = await getItems(env, chatId);
    const item = items.find((i) => i.id === state.itemId);
    if (!item) {
      await clearState(env, chatId);
      await renderStep(env, chatId, anchor, "این آیتم دیگه وجود نداره.", MAIN_MENU_KB);
      return;
    }
    item.targetPrice = target;
    item.alerted = false;
    await saveItems(env, chatId, items);
    await clearState(env, chatId);
    await renderStep(
      env,
      chatId,
      anchor,
      `✅ هدف بروزرسانی شد.\n\n${itemDetailText(item)}`,
      itemDetailKeyboard(item.id)
    );
    return;
  }
}

// ---------- مدیریت دکمه‌های کلیک‌شده ----------

async function handleCallback(update, env) {
  const cq = update.callback_query;
  const data = cq.data;
  const chatId = cq.message.chat.id;
  const messageId = cq.message.message_id;

  await answerCallback(env, cq.id);

  if (data === "help") {
    await clearState(env, chatId);
    await renderStep(env, chatId, messageId, HELP_TEXT, kb([[{ text: "⬅️ بازگشت", data: "menu" }]]));
    return;
  }

  if (data === "menu") {
    await clearState(env, chatId);
    await renderStep(env, chatId, messageId, MAIN_MENU_TEXT, MAIN_MENU_KB);
    return;
  }

  if (data === "list") {
    await clearState(env, chatId);
    const items = await getItems(env, chatId);
    const { text, keyboard } = listView(items);
    await renderStep(env, chatId, messageId, text, keyboard);
    return;
  }

  if (data === "add") {
    await setState(env, chatId, { step: "url", anchor: messageId });
    await renderStep(
      env,
      chatId,
      messageId,
      "لینک صفحه‌ای که می‌خوای قیمتش رو دنبال کنم رو بفرست 🔗",
      kb([[{ text: "❌ انصراف", data: "cancel" }]])
    );
    return;
  }

  if (data === "cancel") {
    await clearState(env, chatId);
    await renderStep(env, chatId, messageId, MAIN_MENU_TEXT, MAIN_MENU_KB);
    return;
  }

  if (data.startsWith("pick:")) {
    const state = await getState(env, chatId);
    if (!state || state.step !== "pick") {
      await renderStep(env, chatId, messageId, "این مرحله منقضی شده. دوباره از اول شروع کن.", MAIN_MENU_KB);
      return;
    }
    const idx = parseInt(data.split(":")[1], 10);
    const cand = state.candidates[idx];
    if (!cand) {
      await renderStep(env, chatId, messageId, "این گزینه پیدا نشد. دوباره تلاش کن.", candidatesKeyboard(state.candidates));
      return;
    }
    await setState(env, chatId, { step: "name", url: state.url, locator: cand.locator, price: cand.price, anchor: messageId, usedRender: state.usedRender });
    await renderStep(
      env,
      chatId,
      messageId,
      `انتخاب شد ✅ (قیمت فعلی: ${formatPrice(cand.price)})\n\nحالا این آیتم رو چی صدا کنم؟ (یه اسم کوتاه بفرست)`,
      kb([[{ text: "❌ انصراف", data: "cancel" }]])
    );
    return;
  }

  if (data === "byvalue") {
    const state = await getState(env, chatId);
    if (!state || !state.url) {
      await renderStep(env, chatId, messageId, "این مرحله منقضی شده. دوباره از اول شروع کن.", MAIN_MENU_KB);
      return;
    }
    await setState(env, chatId, { step: "await_value", url: state.url, anchor: messageId });
    await renderStep(
      env,
      chatId,
      messageId,
      "چه عددی رو روی صفحه می‌بینی؟ فقط همون رقم رو بفرست، دقیقاً همون‌طور که نوشته (مثلاً 700000 یا 700,000):",
      kb([[{ text: "❌ انصراف", data: "cancel" }]])
    );
    return;
  }

  if (data === "suggest") {
    const state = await getState(env, chatId);
    if (!state || !state.url) {
      await renderStep(env, chatId, messageId, "این مرحله منقضی شده. دوباره از اول شروع کن.", MAIN_MENU_KB);
      return;
    }
    await renderStep(env, chatId, messageId, "🔎 دارم دوباره صفحه رو بررسی می‌کنم...");
    let candidates, blocked, usedRender;
    try {
      ({ candidates, blocked, usedRender } = await discoverCandidates(state.url, env));
    } catch (err) {
      await renderStep(env, chatId, messageId, `❌ نتونستم صفحه رو بخونم:\n${err.message}`, notFoundKeyboard());
      return;
    }
    if (candidates.length === 0) {
      await setState(env, chatId, { step: "url", url: state.url, anchor: messageId });
      await renderStep(
        env,
        chatId,
        messageId,
        blocked
          ? "🚫 به‌نظر می‌رسه این سایت صفحه‌ی واقعی رو به ربات نشون نمی‌ده (احتمالاً ضد-ربات/چالش امنیتی داره). این محدودیتِ همین سایته، نه چیزی که از این طریق حل بشه."
          : "این بار هم چیزی پیدا نکردم. دوباره بگو چه عددی می‌بینی:",
        blocked ? kb([[{ text: "❌ انصراف", data: "cancel" }]]) : notFoundKeyboard()
      );
      return;
    }
    await setState(env, chatId, { step: "pick", url: state.url, candidates, anchor: messageId, usedRender });
    await renderStep(
      env,
      chatId,
      messageId,
      blocked
        ? "⚠️ این اعداد رو پیدا کردم، ولی صفحه‌ای که گرفتم شبیه صفحه‌ی واقعی نبود؛ احتمالاً درست نیستن:"
        : "این اعداد رو پیدا کردم. کدومش درسته؟",
      candidatesKeyboard(candidates)
    );
    return;
  }

  if (data.startsWith("dir:")) {
    const state = await getState(env, chatId);
    if (!state || state.step !== "direction") {
      await renderStep(env, chatId, messageId, "این مرحله منقضی شده. دوباره از اول شروع کن.", MAIN_MENU_KB);
      return;
    }
    const direction = data.split(":")[1];
    await setState(env, chatId, { ...state, step: "target", direction });
    const dirFa = direction === "below" ? "ارزون‌تر" : "گرون‌تر";
    await renderStep(
      env,
      chatId,
      messageId,
      `باشه، وقتی قیمت ${dirFa} از چه عددی شد خبرت کنم؟ (فقط عدد رو بفرست)`,
      kb([[{ text: "❌ انصراف", data: "cancel" }]])
    );
    return;
  }

  if (data.startsWith("manage:")) {
    await clearState(env, chatId);
    const id = data.split(":")[1];
    const items = await getItems(env, chatId);
    const item = items.find((i) => i.id === id);
    if (!item) {
      await renderStep(env, chatId, messageId, "این آیتم دیگه وجود نداره.", MAIN_MENU_KB);
      return;
    }
    await renderStep(env, chatId, messageId, itemDetailText(item), itemDetailKeyboard(id));
    return;
  }

  if (data.startsWith("refresh:")) {
    const id = data.split(":")[1];
    const items = await getItems(env, chatId);
    const item = items.find((i) => i.id === id);
    if (!item) {
      await renderStep(env, chatId, messageId, "این آیتم دیگه وجود نداره.", MAIN_MENU_KB);
      return;
    }
    await renderStep(env, chatId, messageId, `${itemDetailText(item)}\n\n⏳ در حال بروزرسانی...`);
    const result = await checkItem(item, env);
    if (result.ok) {
      await saveItems(env, chatId, items);
      const note = result.suspicious
        ? "\n\n⚠️ عدد خوانده‌شده خیلی با قیمت قبلی فرق داشت؛ برای اطمینان قبولش نکردم و چک بعدی تأییدش می‌کنه."
        : result.justAlerted
        ? "\n\n🔔 به هدف رسید!"
        : "";
      await renderStep(env, chatId, messageId, itemDetailText(item) + note, itemDetailKeyboard(id));
    } else {
      await renderStep(
        env,
        chatId,
        messageId,
        `${itemDetailText(item)}\n\n⚠️ خطا در بروزرسانی: ${result.error}`,
        itemDetailKeyboard(id)
      );
    }
    return;
  }

  if (data.startsWith("edittarget:")) {
    const id = data.split(":")[1];
    await setState(env, chatId, { step: "edit_target", itemId: id, anchor: messageId });
    await renderStep(env, chatId, messageId, "عدد هدف جدید رو بفرست:", kb([[{ text: "❌ انصراف", data: `manage:${id}` }]]));
    return;
  }

  if (data.startsWith("delete:")) {
    const id = data.split(":")[1];
    const items = await getItems(env, chatId);
    const item = items.find((i) => i.id === id);
    if (!item) {
      await renderStep(env, chatId, messageId, "این آیتم دیگه وجود نداره.", MAIN_MENU_KB);
      return;
    }
    await renderStep(
      env,
      chatId,
      messageId,
      `مطمئنی می‌خوای «${item.name}» رو حذف کنی؟`,
      kb([
        [{ text: "✅ بله، حذفش کن", data: `delyes:${id}` }],
        [{ text: "↩️ نه، بیخیال", data: `manage:${id}` }],
      ])
    );
    return;
  }

  if (data.startsWith("delyes:")) {
    const id = data.split(":")[1];
    const items = await getItems(env, chatId);
    const filtered = items.filter((i) => i.id !== id);
    await saveItems(env, chatId, filtered);
    const { text, keyboard } = listView(filtered);
    await renderStep(env, chatId, messageId, `🗑 حذف شد.\n\n${text}`, keyboard);
    return;
  }
}

// ---------- اجرای زمان‌بندی‌شده (cron) ----------

async function runScheduledCheck(env) {
  const chatIds = await getAllChatIds(env);
  for (const chatId of chatIds) {
    const items = await getItems(env, chatId);
    if (items.length === 0) continue;

    let changed = false;
    for (const item of items) {
      const result = await checkItem(item, env);
      if (result.ok) {
        changed = true;
        if (result.justAlerted) {
          await sendMessage(
            env,
            chatId,
            `🔔 «${item.name}» به هدف رسید!\n\nقیمت فعلی: ${formatPrice(item.lastPrice)}\nهدف: ${formatPrice(
              item.targetPrice
            )}`,
            kb([[{ text: "📋 مشاهده لیست", data: "list" }]])
          );
        }
      }
    }
    if (changed) await saveItems(env, chatId, items);
  }
}

// ---------- نقطه‌ی ورود Worker ----------

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);

    if (request.method === "POST" && pathname === "/webhook") {
      const update = await request.json();
      if (update.callback_query) {
        await handleCallback(update, env);
      } else if (update.message) {
        await handleMessage(update, env);
      }
      return new Response("ok");
    }

    return new Response("Price tracker bot is running.");
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runScheduledCheck(env));
  },
};
