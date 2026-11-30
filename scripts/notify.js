const { TG_BOT_TOKEN, TG_CHAT_ID, SUPABASE_URL, SUPABASE_KEY } = process.env;
const WINDOW_MIN = 15; // сповіщати, коли лишилось <= 15 хв

const headers = {
  apikey: SUPABASE_KEY,
  Authorization: `Bearer ${SUPABASE_KEY}`,
  "Content-Type": "application/json",
};

function compute(m) {
  const fullPallets = Math.max(m.palletNum - 1, 0);
  const doneAtEntry = fullPallets * m.perPallet + m.onCurrent;
  const remainingAtEntry = Math.max(m.total - doneAtEntry, 0) * m.cycle;
  const finish = m.enteredAt + remainingAtEntry * 1000;
  return { finish, remainingSec: (finish - Date.now()) / 1000 };
}

// html = true: повідомлення таймера (з <b>), false: звичайний текст з додатку
async function tg(text, html = true) {
  const body = html
    ? { chat_id: TG_CHAT_ID, text, parse_mode: "HTML" }
    : { chat_id: TG_CHAT_ID, text };
  const r = await fetch(`https://api.telegram.org/bot${TG_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error("Telegram: " + (await r.text()));
}

(async () => {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/machines?select=id,data`, { headers });
  if (!res.ok) throw new Error("Supabase: " + (await res.text()));
  const rows = await res.json();
  console.log("Записей в базе:", rows.length);

  // 1) Повідомлення, підтверджені в додатку (кнопка TG✉️): відправляємо й видаляємо з черги
  for (const row of rows) {
    const m = row.data;
    if (!m || m.kind !== "tg_message" || !m.text) continue;
    try {
      await tg(m.text, false);
      await fetch(`${SUPABASE_URL}/rest/v1/machines?id=eq.${row.id}`, { method: "DELETE", headers });
      console.log("Надіслано повідомлення з додатку");
    } catch (e) {
      console.error(e.message);
    }
  }

  // 2) Сповіщення таймера про кінець злиття
  for (const row of rows) {
    const m = row.data;
    if (!m || (m.kind && m.kind !== "zlyttya")) continue;
    if (m.notified10) continue;

    const { finish, remainingSec } = compute(m);
    if (remainingSec <= 0 || remainingSec > WINDOW_MIN * 60) continue;

    const mins = Math.max(1, Math.round(remainingSec / 60));
    const time = new Date(finish).toLocaleTimeString("uk-UA", {
      hour: "2-digit", minute: "2-digit", timeZone: "Europe/Warsaw",
    });
    await tg(`⏱️ <b>${m.machine}</b>: до кінця злиття ~${mins} хв (о ${time})`
      + (m.zlittyaNum ? `\nЗлиття №${m.zlittyaNum}` : "")
      + (m.etiketkaNum ? `\nЕтикетка №${m.etiketkaNum}` : ""));
    console.log("Надіслано:", m.machine);

    await fetch(`${SUPABASE_URL}/rest/v1/machines?id=eq.${row.id}`, {
      method: "PATCH",
      headers: { ...headers, Prefer: "return=minimal" },
      body: JSON.stringify({ data: { ...m, notified10: true } }),
    });
  }
})().catch(e => { console.error(e); process.exit(1); });
