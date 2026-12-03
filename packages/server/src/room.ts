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
  maxClients = 40;
  table!: Table;
  /** sessionId клиента → место за столом. */
  seatOf = new Map<string, string>();
  /** Какой клиент сейчас держит место. */
  clientOfSeat = new Map<string, string>();
  /** Ник и ключ клиента: нужны, чтобы вернуть его на место после обрыва связи. */
  who = new Map<string, { name: string; key: string; spectator?: boolean }>();
  /** sessionId клиента → id зрителя. */
  specOf = new Map<string, string>();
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

    this.onMessage('sit', (client) => {
      const id = this.specOf.get(client.sessionId);
      if (!id) return this.reply(client, 'Вы уже за столом');
      const r = this.table.sit(id);
      if (!r.ok) return this.reply(client, r.error);
      this.specOf.delete(client.sessionId);
      const me = this.who.get(client.sessionId)!;
      this.take(client, r.seat.id, { name: me.name, key: me.key });
    });
    this.onMessage('start', (client, msg: { timersOn?: boolean; debug?: DebugStart }) => {
      if (this.spectatorBlocked(client)) return;
      const debug = msg?.debug && typeof msg.debug === 'object' ? msg.debug : undefined;
      this.reply(client, this.table.start(this.seat(client), msg?.timersOn !== false, debug));
    });
    this.onMessage('timers', (client, msg: { values?: unknown }) => {
      if (this.spectatorBlocked(client)) return;
      this.reply(client, this.table.setTimers(this.seat(client), msg?.values));
    });
    this.onMessage('avatar', (client, msg: { id?: string | null }) => {
      if (this.spectatorBlocked(client)) return;
      this.reply(client, this.table.chooseAvatar(this.seat(client), typeof msg?.id === 'string' ? msg.id : null));
    });
    this.onMessage('toLobby', (client) => {
      if (this.spectatorBlocked(client)) return;
      this.reply(client, this.table.toLobby(this.seat(client)));
    });
    this.onMessage('action', (client, action) => {
      if (this.spectatorBlocked(client)) return;
      this.reply(client, this.table.act(this.seat(client), action));
    });
    this.checkEmpty();
  }

  onJoin(client: Client, options: { name?: string; key?: string; spectator?: boolean }) {
    const key = typeof options?.key === 'string' && options.key ? options.key.slice(0, 100) : randomUUID();
    if (options?.spectator === true) {
      const w = this.table.watch(options?.name ?? '', key);
      if (!w.ok) throw new Error(w.error);
      this.watchAs(client, w.spectator.id, { name: w.spectator.name, key, spectator: true });
      return;
    }
    const r = this.table.join(options?.name ?? '', key);
    if (!r.ok) throw new Error(r.error);
    this.take(client, r.seat.id, { name: r.seat.name, key });
  }

  /** Связь оборвалась без выхода: держим место, SDK сам переподключится. */
  onDrop(client: Client) {
    const spec = this.specOf.get(client.sessionId);
    if (spec) {
      this.table.unwatch(spec, false);
      this.pushViews();
      this.allowReconnection(client, RECONNECT_WAIT_MS / 1000);
      return;
    }
    if (!this.seatOf.has(client.sessionId)) return; // вкладку заменили или не пустили обратно
    this.release(client);
    this.allowReconnection(client, RECONNECT_WAIT_MS / 1000);
  }

  onReconnect(client: Client) {
    const me = this.who.get(client.sessionId);
    if (me?.spectator) {
      const w = this.table.watch(me.name, me.key);
      if (!w.ok) {
        this.specOf.delete(client.sessionId);
        client.leave(CLOSE_REJECTED, w.error);
        return;
      }
      this.watchAs(client, w.spectator.id, me);
      return;
    }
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
    const spec = this.specOf.get(client.sessionId);
    if (spec) {
      this.specOf.delete(client.sessionId);
      this.table.unwatch(spec, true);
    }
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

  private watchAs(client: Client, specId: string, me: { name: string; key: string; spectator?: boolean }) {
    // Тот же зритель в другой вкладке: старую отключаем.
    for (const [sid, id] of this.specOf) {
      if (id === specId && sid !== client.sessionId) {
        this.specOf.delete(sid);
        this.clients.find((c) => c.sessionId === sid)?.leave(CLOSE_REPLACED, 'Вы открыли этот стол в другой вкладке');
      }
    }
    this.specOf.set(client.sessionId, specId);
    this.who.set(client.sessionId, me);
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
    // Зритель ничего не может делать в партии (решение 9.1).
    return this.seatOf.get(client.sessionId) ?? '';
  }

  /** Сообщение от зрителя, кроме «сесть за стол», — отказ. */
  private spectatorBlocked(client: Client): boolean {
    if (!this.specOf.has(client.sessionId)) return false;
    client.send('error', 'Зрители только смотрят партию');
    return true;
  }

  private reply(client: Client, error: string | null) {
    if (error) client.send('error', error);
    this.pushViews();
  }

  pushViews() {
    for (const c of this.clients) {
      const seat = this.seatOf.get(c.sessionId);
      if (seat && this.clientOfSeat.get(seat) === c.sessionId) c.send('view', this.table.viewFor(seat));
      const spec = this.specOf.get(c.sessionId);
      if (spec && this.table.spectators.some((x) => x.id === spec && x.connected)) c.send('view', this.table.viewFor(spec));
    }
  }
}
