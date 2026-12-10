import { Room, Client } from '@colyseus/core';
import { randomInt, randomUUID } from 'node:crypto';
import { RECONNECT_WAIT_MS, Table } from './table.ts';
import type { DebugStart } from './table.ts';
import { saveRecord } from './records.ts';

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

interface VoiceMember {
  id: string;
  sid: string;
  name: string;
  muted: boolean;
  /** false — только слушает (зритель). */
  talk: boolean;
  /** Браузер не дал микрофон: игрок только слушает. */
  noMic?: boolean;
  /** Номер входа в голос: изменился — остальные пересобирают связь с этим участником. */
  gen: number;
}

/** Предел размера одного служебного сообщения голоса. */
const VOICE_SIGNAL_MAX = 20000;

/**
 * Серверы для установки связи между браузерами.
 * VOICE_ICE — JSON-массив серверов целиком (заменяет список по умолчанию).
 * VOICE_ICE_URL — ссылка, по которой сервис TURN (например, Metered) выдаёт свежие пароли посредника:
 * сервер сам забирает их и добавляет к списку. Нужен игрокам за VPN и строгими сетями.
 */
const STATIC_ICE: unknown[] = (() => {
  try {
    const v = process.env.VOICE_ICE ? JSON.parse(process.env.VOICE_ICE) : null;
    if (Array.isArray(v)) return v;
  } catch {}
  // Публичные STUN Google и Cloudflare из России не отвечают, поэтому первым идёт STUN Яндекса.
  return [
    { urls: 'stun:stun.rtc.yandex.net:3478' },
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ];
})();

const ICE_URL = process.env.VOICE_ICE_URL?.trim() || '';
const ICE_REFRESH_MS = 30 * 60 * 1000;
let fetchedIce: unknown[] = [];
let fetchedAt = 0;
let fetching: Promise<void> | null = null;

/** Забрать свежие пароли посредника, если их пора обновить. */
export function refreshIce(): Promise<void> {
  if (!ICE_URL || Date.now() - fetchedAt < ICE_REFRESH_MS) return Promise.resolve();
  fetching ??= (async () => {
    try {
      const r = await fetch(ICE_URL, { signal: AbortSignal.timeout(5000) });
      const v = await r.json();
      const list = Array.isArray(v) ? v : Array.isArray(v?.iceServers) ? v.iceServers : null;
      if (r.ok && list) {
        fetchedIce = list;
        fetchedAt = Date.now();
      } else console.warn('VOICE_ICE_URL: неожиданный ответ', r.status);
    } catch (e) {
      console.warn('VOICE_ICE_URL: не удалось получить серверы', String(e));
    } finally {
      fetching = null;
    }
  })();
  return fetching;
}

export function iceServers(): unknown[] {
  return [...STATIC_ICE, ...fetchedIce];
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
  /** Голосовой чат: id участника (место или зритель) → кто в голосе. Состав команд сюда не попадает. */
  voice = new Map<string, VoiceMember>();
  private voiceGen = 0;

  onCreate() {
    this.roomId = tableCode();
    // Стол не закрывается сразу, когда все отвалились: ждём EMPTY_ROOM_MS.
    this.autoDispose = false;
    this.table = new Table({
      now: () => Date.now(),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h as NodeJS.Timeout),
      debugKey: process.env.DEBUG_KEY?.trim() || undefined,
      saveRecord: (rec) => void saveRecord(rec),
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
    this.onMessage('esChe', (client, msg: { on?: unknown }) => {
      if (this.spectatorBlocked(client)) return;
      this.reply(client, this.table.setEsChe(this.seat(client), msg?.on));
    });
    this.onMessage('peekLog', (client, msg: { on?: unknown }) => {
      if (this.spectatorBlocked(client)) return;
      this.reply(client, this.table.setPeekLog(this.seat(client), msg?.on));
    });
    this.onMessage('timers', (client, msg: { values?: unknown }) => {
      if (this.spectatorBlocked(client)) return;
      this.reply(client, this.table.setTimers(this.seat(client), msg?.values));
    });
    this.onMessage('avatar', (client, msg: { id?: string | null }) => {
      if (this.spectatorBlocked(client)) return;
      this.reply(client, this.table.chooseAvatar(this.seat(client), typeof msg?.id === 'string' ? msg.id : null));
    });
    this.onMessage('addBot', (client) => {
      if (this.spectatorBlocked(client)) return;
      this.reply(client, this.table.addBot(this.seat(client)));
    });
    this.onMessage('removeBot', (client, msg: { id?: unknown }) => {
      if (this.spectatorBlocked(client)) return;
      this.reply(client, this.table.removeBot(this.seat(client), msg?.id));
    });
    this.onMessage('toLobby', (client) => {
      if (this.spectatorBlocked(client)) return;
      this.reply(client, this.table.toLobby(this.seat(client)));
    });
    this.onMessage('pause', (client) => {
      if (this.spectatorBlocked(client)) return;
      this.reply(client, this.table.setPause(this.seat(client)));
    });
    this.onMessage('unpause', (client) => {
      if (this.spectatorBlocked(client)) return;
      this.reply(client, this.table.unpause(this.seat(client)));
    });
    this.onMessage('action', (client, action) => {
      if (this.spectatorBlocked(client)) return;
      this.reply(client, this.table.act(this.seat(client), action));
    });
    this.onMessage('voice:join', (client) => this.voiceJoin(client));
    this.onMessage('voice:leave', (client) => this.voiceRemove(client.sessionId));
    this.onMessage('voice:mute', (client, msg: { muted?: unknown; noMic?: unknown }) => {
      const m = this.voiceMember(client);
      if (!m) return;
      m.muted = msg?.muted !== false;
      m.noMic = msg?.noMic === true;
      this.voiceBroadcast();
    });
    this.onMessage('voice:signal', (client, msg: { to?: unknown; data?: unknown }) => {
      // Сервер только передаёт служебные сообщения WebRTC между участниками голоса, звук идёт напрямую.
      const from = this.voiceMember(client);
      if (!from || typeof msg?.to !== 'string' || msg.to === from.id) return;
      const to = this.voice.get(msg.to);
      if (!to || !this.voiceValid(to)) return;
      if (JSON.stringify(msg.data ?? null).length > VOICE_SIGNAL_MAX) return;
      this.clients.find((c) => c.sessionId === to.sid)?.send('voice:signal', { from: from.id, data: msg.data });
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
    this.voiceRemove(client.sessionId);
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
    this.voiceRemove(client.sessionId);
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

  /** Id участника для голоса: место за столом или зритель. */
  private participant(client: Client): { id: string; spectator: boolean } | null {
    const seat = this.seatOf.get(client.sessionId);
    if (seat && this.clientOfSeat.get(seat) === client.sessionId) return { id: seat, spectator: false };
    const spec = this.specOf.get(client.sessionId);
    if (spec) return { id: spec, spectator: true };
    return null;
  }

  private voiceJoin(client: Client) {
    const p = this.participant(client);
    if (!p) return;
    this.voiceRemove(client.sessionId, false);
    const name = this.who.get(client.sessionId)?.name ?? '';
    // Зрители только слушают (решение по голосовому чату).
    this.voice.set(p.id, { id: p.id, sid: client.sessionId, name, muted: false, talk: !p.spectator, gen: ++this.voiceGen });
    // Сначала получаем пароли посредника (если он настроен), потом рассылаем список.
    void refreshIce().then(() => this.voiceBroadcast());
  }

  private voiceMember(client: Client): VoiceMember | null {
    const p = this.participant(client);
    const m = p ? this.voice.get(p.id) : undefined;
    return m && m.sid === client.sessionId ? m : null;
  }

  /** Участник всё ещё тот же: место/зрителя держит та же вкладка. */
  private voiceValid(m: VoiceMember): boolean {
    const c = this.clients.find((x) => x.sessionId === m.sid);
    if (!c) return false;
    const p = this.participant(c);
    return !!p && p.id === m.id && m.talk === !p.spectator;
  }

  private voiceRemove(sid: string, broadcast = true) {
    let changed = false;
    for (const [id, m] of this.voice) if (m.sid === sid) {
      this.voice.delete(id);
      changed = true;
    }
    if (changed && broadcast) this.voiceBroadcast();
  }

  /** Всем за столом: кто сейчас в голосе. Только ники и микрофоны, без скрытой информации. */
  voiceBroadcast() {
    for (const [id, m] of this.voice) if (!this.voiceValid(m)) this.voice.delete(id);
    const peers = [...this.voice.values()].map(({ id, name, muted, talk, noMic, gen }) => ({ id, name, muted, talk, noMic: !!noMic, gen }));
    for (const c of this.clients) {
      const p = this.participant(c);
      const m = p ? this.voice.get(p.id) : undefined;
      c.send('voice:peers', { you: m && m.sid === c.sessionId ? m.id : null, peers, iceServers: iceServers() });
    }
  }

  pushViews() {
    // Место сменилось (зритель сел, вкладку заменили) — голос этой вкладки сбрасывается.
    if ([...this.voice.values()].some((m) => !this.voiceValid(m))) this.voiceBroadcast();
    for (const c of this.clients) {
      const seat = this.seatOf.get(c.sessionId);
      if (seat && this.clientOfSeat.get(seat) === c.sessionId) c.send('view', this.table.viewFor(seat));
      const spec = this.specOf.get(c.sessionId);
      if (spec && this.table.spectators.some((x) => x.id === spec && x.connected)) c.send('view', this.table.viewFor(spec));
    }
  }
}
