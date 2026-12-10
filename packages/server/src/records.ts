// Записи партий в базе Supabase (таблица game_records), чтобы разбирать партии и учить ботов.
// Настройка — переменные окружения SUPABASE_URL и SUPABASE_KEY (секретный ключ проекта).
// Без них записи не сохраняются, игра работает как обычно.
import type { GameRecord } from './table.ts';

const TABLE = 'game_records';

function config(): { url: string; key: string } | null {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
  const key = process.env.SUPABASE_KEY?.trim();
  return url && key ? { url, key } : null;
}

function headers(key: string): Record<string, string> {
  const h: Record<string, string> = { apikey: key, 'Content-Type': 'application/json' };
  // Старые ключи (JWT) передаются ещё и как Bearer; новые sb_secret_… — только в apikey.
  if (!key.startsWith('sb_')) h.Authorization = `Bearer ${key}`;
  return h;
}

export function recordsEnabled(): boolean {
  return config() !== null;
}

/** Сохранить запись. Ошибки только в лог сервера: запись не важнее игры. */
export async function saveRecord(rec: GameRecord): Promise<void> {
  const c = config();
  if (!c) return;
  const row: Record<string, unknown> = {
    players: rec.seats.length,
    bots: rec.seats.filter((s) => s.bot).length,
    finished: rec.finishedAt !== null,
    winner: rec.final?.result?.winner ?? null,
    reason: rec.final?.result?.reason ?? null,
    creator: rec.creator ?? null,
    record: rec,
  };
  const post = (body: Record<string, unknown>) =>
    fetch(`${c.url}/rest/v1/${TABLE}`, {
      method: 'POST',
      headers: { ...headers(c.key), Prefer: 'return=minimal' },
      body: JSON.stringify(body),
    });
  try {
    let res = await post(row);
    if (!res.ok) {
      const text = await res.text();
      // Колонки creator ещё нет в таблице — сохраняем без неё (ник создателя остаётся внутри record).
      if (res.status === 400 && text.includes('creator')) {
        const { creator: _c, ...rest } = row;
        res = await post(rest);
        if (!res.ok) console.error('Запись партии не сохранена:', res.status, await res.text());
        else console.error('В таблице game_records нет колонки creator — см. README.');
      } else console.error('Запись партии не сохранена:', res.status, text);
    }
  } catch (e) {
    console.error('Запись партии не сохранена:', (e as Error).message);
  }
}

/** Последние записи (для выгрузки по /records). */
export async function loadRecords(limit: number): Promise<unknown[]> {
  const c = config();
  if (!c) return [];
  const res = await fetch(`${c.url}/rest/v1/${TABLE}?select=*&order=id.desc&limit=${limit}`, { headers: headers(c.key) });
  if (!res.ok) throw new Error(`Supabase ответил ${res.status}: ${await res.text()}`);
  return (await res.json()) as unknown[];
}
