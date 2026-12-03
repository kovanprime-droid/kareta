import { Room, Client } from '@colyseus/core';
import { randomInt, randomUUID } from 'node:crypto';
import { RECONNECT_WAIT_MS, Table } from './table.ts';
import type { DebugStart } from './table.ts';

/** Код закрытия, когда место за столом заняла другая вкладка того же игрока. */
export const CLOSE_REPLACED = 4100;
/** Код закрытия, когда вернуться за стол не получилось (например, партия началась без вас). */
export const CLOSE_REJECTED = 4101;
/** Сколько стол живёт без единого подключённого игрока. */
export const EMPTY_ROOM_MS = 5 * 60 * 1000;

// Код стола для ссылки: без похожих символов (0/O, 1/I/L).
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function tableCode(): string {
  let s = '';
  for (let i = 0; i < 6; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return s;
}

export class KaretaRoom extends Room {
  maxClients = 16;
  table!: Table;
  /** sessionId клиента → место за столом. */
  seatOf = new Map<string, string>();
  /** Какой клиент сейчас держит место. */
  clientOfSeat = new Map<string, string>();
  /** Ник и ключ клиента: нужны, чтобы вернуть его на место после обрыва связи. */
  who = new Map<string, { name: string; key: string }>();
  private emptyTimer: NodeJS.Timeout | null = null;

  onCreate() {
    this.roomId = tableCode();
    // Стол не закрывается сразу, когда все отвалились: ждём EMPTY_ROOM_MS.
    this.autoDispose = false;
    this.table = new Table({
      now: () => Date.now(),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h as NodeJS.Timeout),
      debugKey: process.env.DEBUG_KEY?.trim() || undefined,
    });
    this.table.onTimeout = () => this.pushViews();

    this.onMessage('start', (client, msg: { timersOn?: boolean; debug?: DebugStart }) => {
      const debug = msg?.debug && typeof msg.debug === 'object' ? msg.debug : undefined;
      this.reply(client, this.table.start(this.seat(client), msg?.timersOn !== false, debug));
    });
    this.onMessage('timers', (client, msg: { values?: unknown }) => {
      this.reply(client, this.table.setTimers(this.seat(client), msg?.values));
    });
    this.onMessage('avatar', (client, msg: { id?: string | null }) => {
      this.reply(client, this.table.chooseAvatar(this.seat(client), typeof msg?.id === 'string' ? msg.id : null));
    });
    this.onMessage('toLobby', (client) => {
      this.reply(client, this.table.toLobby(this.seat(client)));
    });
    this.onMessage('action', (client, action) => {
      this.reply(client, this.table.act(this.seat(client), action));
    });
    this.checkEmpty();
  }

  onJoin(client: Client, options: { name?: string; key?: string }) {
    const key = typeof options?.key === 'string' && options.key ? options.key.slice(0, 100) : randomUUID();
    const r = this.table.join(options?.name ?? '', key);
    if (!r.ok) throw new Error(r.error);
    this.take(client, r.seat.id, { name: r.seat.name, key });
  }

  /** Связь оборвалась без выхода: держим место, SDK сам переподключится. */
  onDrop(client: Client) {
    if (!this.seatOf.has(client.sessionId)) return; // вкладку заменили или не пустили обратно
    this.release(client);
    this.allowReconnection(client, RECONNECT_WAIT_MS / 1000);
  }

  onReconnect(client: Client) {
    const me = this.who.get(client.sessionId);
    const r = me ? this.table.join(me.name, me.key) : null;
    if (!r || !r.ok) {
      client.leave(CLOSE_REJECTED, r && !r.ok ? r.error : 'Не удалось вернуться за стол');
      return;
    }
    const holder = this.clientOfSeat.get(r.seat.id);
    if (holder && holder !== client.sessionId) {
      // Пока связи не было, игрок уже вернулся из другой вкладки.
      client.leave(CLOSE_REPLACED, 'Вы уже играете в другой вкладке');
      return;
    }
    this.take(client, r.seat.id, me!);
  }

  onLeave(client: Client) {
    this.release(client);
    this.who.delete(client.sessionId);
  }

  onDispose() {
    this.table.dispose();
    if (this.emptyTimer) clearTimeout(this.emptyTimer);
  }

  private take(client: Client, seatId: string, me: { name: string; key: string }) {
    // Если место держала другая вкладка (перезагрузка), отключаем её.
    const prev = this.clientOfSeat.get(seatId);
    if (prev && prev !== client.sessionId) {
      this.seatOf.delete(prev);
      this.clients.find((c) => c.sessionId === prev)?.leave(CLOSE_REPLACED, 'Вы вошли за этот стол в другой вкладке');
    }
    this.seatOf.set(client.sessionId, seatId);
    this.clientOfSeat.set(seatId, client.sessionId);
    this.who.set(client.sessionId, me);
    this.checkEmpty();
    this.pushViews();
  }

  private release(client: Client) {
    const seat = this.seatOf.get(client.sessionId);
    this.seatOf.delete(client.sessionId);
    if (seat && this.clientOfSeat.get(seat) === client.sessionId) {
      this.clientOfSeat.delete(seat);
      this.table.disconnect(seat);
    }
    this.checkEmpty();
    this.pushViews();
  }

  /** Никого нет за столом — через EMPTY_ROOM_MS стол закрывается. */
  private checkEmpty() {
    const empty = this.clientOfSeat.size === 0;
    if (empty && !this.emptyTimer) {
      this.emptyTimer = setTimeout(() => this.disconnect(), EMPTY_ROOM_MS);
    } else if (!empty && this.emptyTimer) {
      clearTimeout(this.emptyTimer);
      this.emptyTimer = null;
    }
  }

  private seat(client: Client): string {
    return this.seatOf.get(client.sessionId) ?? '';
  }

  private reply(client: Client, error: string | null) {
    if (error) client.send('error', error);
    this.pushViews();
  }

  pushViews() {
    for (const c of this.clients) {
      const seat = this.seatOf.get(c.sessionId);
      if (seat && this.clientOfSeat.get(seat) === c.sessionId) c.send('view', this.table.viewFor(seat));
    }
  }
}
