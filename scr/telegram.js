const API = (env) => `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}`;

// ساخت ساختار کلید شیشه‌ای تلگرام از روی آرایه‌ی ساده
// rows = [[{text:"...", data:"callback_data"}], [...]]
export function kb(rows) {
  return {
    inline_keyboard: rows.map((row) =>
      row.map((btn) => ({ text: btn.text, callback_data: btn.data }))
    ),
  };
}

export async function sendMessage(env, chatId, text, keyboard = null) {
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

export async function editMessage(env, chatId, messageId, text, keyboard = null) {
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
export async function renderStep(env, chatId, anchorId, text, keyboard = null) {
  if (anchorId) {
    const ok = await editMessage(env, chatId, anchorId, text, keyboard);
    if (ok) return anchorId;
  }
  return sendMessage(env, chatId, text, keyboard);
}

export async function answerCallback(env, callbackQueryId, text = "") {
  await fetch(`${API(env)}/answerCallbackQuery`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ callback_query_id: callbackQueryId, text }),
  });
}
