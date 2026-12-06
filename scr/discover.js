import { fetchPageData, buildJsonLdCandidates } from "./scraper.js";
import { extractNumber, normalizeDigits, truncate, PRICE_LIKE, HINT_WORDS } from "./utils.js";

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

  allMatches.forEach((m, ordinal) => {
    const matchIndex = m.index;
    const value = extractNumber(m[0]);
    if (isNaN(value) || value < 10 || value > 1_000_000_000_000) return;

    // شماره موبایل را اصلاً به‌عنوان قیمت در نظر نمی‌گیریم (نه فقط کم‌امتیاز می‌کنیم)
    const rawDigits = normalizeDigits(m[0]).replace(/[^\d]/g, "");
    if (looksLikePhoneNumber(rawDigits)) return;

    const windowStart = Math.max(0, matchIndex - ANCHOR_WINDOW);
    let raw = text.slice(windowStart, matchIndex);
    raw = raw.replace(/[\d۰-۹٠-٩,،.\s]+$/, "");
    const anchor = raw.trim().slice(-ANCHOR_MAX_LEN) || null;

    let occurrence = 0;
    let score = 0;

    if (anchor) {
      const anchorStart = text.lastIndexOf(anchor, matchIndex);
      occurrence = countOccurrencesBefore(text, anchor, anchorStart >= 0 ? anchorStart : matchIndex);
      if (HINT_WORDS.some((w) => anchor.toLowerCase().includes(w))) score += 50;
      if (NEGATIVE_HINT_WORDS.some((w) => anchor.includes(w))) score -= 200;
      score += Math.max(0, 30 - anchor.length);
    } else {
      score -= 10; // بدون anchor، قابلیت اعتماد کمتری دارد (ولی همچنان به‌عنوان آخرین راه نگه داشته می‌شود)
    }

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

function matchByValue(results, targetValue) {
  const filtered = results.filter((c) => Math.abs(c.price - targetValue) < 0.01);
  const seen = new Map();
  for (const c of filtered) {
    const key = locatorKey(c.locator);
    const existing = seen.get(key);
    if (!existing || existing.score < c.score) seen.set(key, c);
  }
  return [...seen.values()].sort((a, b) => b.score - a.score).slice(0, 5);
}

// حدس خودکار: اول دنبال داده‌ی ساختاریافته‌ی رسمی سایت (JSON-LD) می‌گردد، چون خیلی
// دقیق‌تر از حدسِ متنی است و حتی روی سایت‌هایی که قیمت را با جاوااسکریپت می‌سازند هم
// اغلب درست کار می‌کند (چون این داده برای گوگل گذاشته شده، نه برای چشم کاربر).
// env (اختیاری) برای دسترسی به سرویس رندر (در صورت تنظیم‌شدن) استفاده می‌شود.
// خروجی همیشه شامل «blocked» و «usedRender» هم هست: اولی هشدار صفحه‌ی مسدودشده،
// دومی اینکه آیا برای رسیدن به این نتیجه از رندر واقعی (نه HTML خام) استفاده شد —
// که در آن صورت باید روی آیتم ذخیره شود تا چک‌های بعدی هم مستقیم از رندر استفاده کنند.
export async function discoverCandidates(url, env) {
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
export async function findByValue(url, targetValue, env) {
  const data = await fetchPageData(url, env);
  const jsonldCandidates = buildJsonLdCandidates(data.jsonLdObjects);
  const textCandidates = buildTextCandidates(data.text);
  return {
    candidates: matchByValue([...jsonldCandidates, ...textCandidates], targetValue),
    blocked: data.looksBlocked,
    usedRender: data.usedRender,
  };
}
