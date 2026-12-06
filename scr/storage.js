// ---------- آیتم‌های دنبال‌شونده ----------

export async function getItems(env, chatId) {
  const raw = await env.TRACKER_KV.get(`items:${chatId}`);
  return raw ? JSON.parse(raw) : [];
}

export async function saveItems(env, chatId, items) {
  await env.TRACKER_KV.put(`items:${chatId}`, JSON.stringify(items));
  await addChatId(env, chatId);
}

export async function getAllChatIds(env) {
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

export async function getState(env, chatId) {
  const raw = await env.TRACKER_KV.get(`state:${chatId}`);
  return raw ? JSON.parse(raw) : null;
}

export async function setState(env, chatId, state) {
  await env.TRACKER_KV.put(`state:${chatId}`, JSON.stringify(state), {
    expirationTtl: 60 * 60 * 6, // اگر کاربر وسط کار رهاش کرد، بعد از ۶ ساعت خودش پاک می‌شود
  });
}

export async function clearState(env, chatId) {
  await env.TRACKER_KV.delete(`state:${chatId}`);
}
