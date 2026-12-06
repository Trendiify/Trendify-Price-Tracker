import { sendMessage, renderStep, answerCallback, kb } from "./telegram.js";
import {
  getItems,
  saveItems,
  getAllChatIds,
  getState,
  setState,
  clearState,
} from "./storage.js";
import { fetchPrice } from "./scraper.js";
import { discoverCandidates, findByValue } from "./discover.js";
import { formatPrice, extractNumber, makeId, truncate } from "./utils.js";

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
    item.lastPrice = price;
    const reached =
      item.direction === "below" ? price <= item.targetPrice : price >= item.targetPrice;
    const justAlerted = reached && !item.alerted;
    if (reached) item.alerted = true;
    else item.alerted = false;
    return { ok: true, justAlerted };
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

    let matches, blocked, usedRender;
    try {
      ({ candidates: matches, blocked, usedRender } = await findByValue(state.url, target, env));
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

    if (matches.length === 1) {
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
      "این عدد رو توی چند جای صفحه پیدا کردم. کدومش قیمت موردنظرته؟",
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
      const note = result.justAlerted ? "\n\n🔔 به هدف رسید!" : "";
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
