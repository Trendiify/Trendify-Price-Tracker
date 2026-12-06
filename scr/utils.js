// تبدیل ارقام فارسی/عربی به انگلیسی و پاک‌سازی جداکننده‌ها
export function normalizeDigits(str) {
  const fa = "۰۱۲۳۴۵۶۷۸۹";
  const ar = "٠١٢٣٤٥٦٧٨٩";
  return String(str)
    .replace(/[۰-۹]/g, (d) => fa.indexOf(d))
    .replace(/[٠-٩]/g, (d) => ar.indexOf(d))
    .replace(/[,،]/g, "")
    .trim();
}

// از یک متن آزاد (که کاربر فرستاده یا از صفحه استخراج شده)، اولین عدد معتبر را درمی‌آورد
export function extractNumber(text) {
  const cleaned = normalizeDigits(text).replace(/[^\d.]/g, "");
  if (!cleaned) return NaN;
  return parseFloat(cleaned);
}

export function formatPrice(n) {
  if (n === null || n === undefined || isNaN(n)) return "نامشخص";
  return n.toLocaleString("en-US");
}

// یک رشته‌ی کوتاه و امن برای استفاده در callback_data و شناسه‌ی آیتم می‌سازد
export function makeId(name) {
  const slug = name.trim().toLowerCase().replace(/\s+/g, "-").slice(0, 24);
  return slug || "item";
}

export function truncate(str, max) {
  str = String(str).trim();
  return str.length > max ? str.slice(0, max - 1) + "…" : str;
}

// یک عدد «شبیه قیمت»: یا یک عدد با جداکننده‌ی هزارگان (مثل ۷۰۰,۰۰۰)
// یا حداقل ۲ رقم پشت‌سرهم (برای جلوگیری از گرفتن رقم‌های تک‌تنها مثل شماره‌ی مرحله)
// این الگو روی هر سه نوع رقم (فارسی، عربی، انگلیسی) یکسان کار می‌کند.
export const PRICE_LIKE = /[\d۰-۹٠-٩]{1,3}(?:[,،][\d۰-۹٠-٩]{3})+|[\d۰-۹٠-٩]{2,}(?:\.[\d۰-۹٠-٩]+)?/g;

// کلمات کلیدی که اگر نزدیک عدد باشند، شانس قیمت‌بودنش را بالا می‌برند
export const HINT_WORDS = [
  "price", "cost", "amount", "value", "rate", "rial", "toman",
  "قیمت", "نرخ", "تومان", "ریال", "مبلغ", "دلار", "یورو",
];

// نشانه‌هایی که معمولاً در صفحه‌ی «چالش ضد-ربات» (نه خودِ صفحه‌ی واقعی) دیده می‌شوند.
// بعضی سایت‌های بزرگ (مثلاً فروشگاه‌های پربازدید) به درخواست‌های خودکار، به‌جای
// صفحه‌ی واقعی، یکی از همین صفحات را نشان می‌دهند — که در آن صورت هیچ الگوریتمی
// نمی‌تواند قیمت واقعی را پیدا کند، چون اصلاً در اختیارش قرار نگرفته است.
export const BLOCK_PAGE_HINTS = [
  "access denied", "attention required", "checking your browser",
  "just a moment", "captcha", "are you a robot", "are you human",
  "verify you are human", "cloudflare ray id", "403 forbidden",
  "ربات نیستید", "تایید هویت", "تأیید هویت", "دسترسی شما محدود",
  "درخواست شما مسدود", "لطفا کمی صبر کنید",
];

// حدس می‌زند که آیا متنِ دریافتی، صفحه‌ی واقعی بوده یا یک صفحه‌ی مسدودسازی/چالش.
// قطعی نیست (صرفاً یک علامت هشدار)، ولی برای راهنمایی کاربر مفید است.
export function looksLikeBlockPage(text) {
  if (!text || text.length < 300) return true; // صفحه‌ی واقعی محصول معمولاً خیلی بزرگ‌تر از این است
  const lower = text.toLowerCase();
  return BLOCK_PAGE_HINTS.some((h) => lower.includes(h));
}
