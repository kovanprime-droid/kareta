// Стол: лобби + партия + таймеры. Без сети, чтобы проверять автотестами.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { Bot, DEFAULT_TIMERS, PEEK_SECONDS, abandonGame, timeoutActions, applyAction, applyTimeout, characterIds, createGame, getPlayerView, getSpectatorView } from '@kareta/engine';
import type { Action, GameState, PlayerView, Rig, TimerKind } from '@kareta/engine';

export interface Seat {
  id: string;
  name: string;
  key: string;
  connected: boolean;
  /** Выбранная в лобби аватарка (персонаж). Нет — случайная при старте. */
  characterId?: string;
  /** Место занимает бот (играет сервер). */
  bot?: boolean;
}

/** Зритель: смотрит партию, не участвуя (решения 9.1–9.2). */
export interface Spectator {
  id: string;
  name: string;
  key: string;
  connected: boolean;
}

export interface TableView {
  you: string;
  /** Эта вкладка — зритель. */
  spectator: boolean;
  spectators: { id: string; name: string }[];
  phase: 'lobby' | 'game';
  host: string | null;
  seats: { id: string; name: string; connected: boolean; characterId?: string; bot?: boolean }[];
  timersOn: boolean;
  /** Длительность таймеров в секундах (настраивает хозяин стола в лобби). */
  timers: Record<TimerKind, number>;
  /** Включено ли действие «Есть чё? (Атака)». */
  esChe: boolean;
  /** Включён ли лог «кто чьи карты смотрел». */
  peekLog: boolean;
  /** Партия с отладочной раздачей (видно всем за столом). */
  debug: boolean;
  game: PlayerView | null;
  /** Когда истечёт текущий таймер (мс от эпохи сервера), если он идёт. */
  deadline: number | null;
  /** Игра ждёт отключившихся (решение 6.7): кого и до какого момента. */
  waiting: { players: string[]; deadline: number } | null;
  /** Пауза: кто поставил и когда она снимется сама. peek — игрок смотрит багаж (Грамота, Шпион). */
  pause: { by: string; deadline: number; peek?: true } | null;
  /** До какого момента этому игроку нельзя ставить новую паузу. */
  pauseCooldown: number | null;
  serverNow: number;
}

export interface TableHooks {
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(h: unknown): void;
  /** Сохранить запись партии (для разбора и обучения ботов). Нет — записи не сохраняются. */
  saveRecord?: (rec: GameRecord) => void;
  /** Задержка хода бота, мс (по умолчанию 0,7–1,6 с, чтобы за ботом можно было следить). */
  botDelay?: () => number;
  /** Секретный ключ отладочного режима (переменная окружения DEBUG_KEY). Нет ключа — режим выключен. */
  debugKey?: string;
}

/**
 * Запись партии: начальное состояние + все действия по порядку. Движок детерминирован,
 * поэтому по записи партию можно воспроизвести шаг за шагом. В конце — полный журнал и руки всех.
 */
export interface GameRecord {
  v: 1;
  startedAt: string;
  finishedAt: string | null;
  seed: number;
  debug: boolean;
  timersOn: boolean;
  seats: { id: string; name: string; bot: boolean }[];
  /** Ник того, кто создал стол (первым сел за него). */
  creator?: string | null;
  initial: GameState;
  /** t — мс от начала; a — действие игрока p; timeout — сработал таймер; abandon — партия прервана. */
  actions: ({ t: number; p: string; a: Action; bot?: true } | { t: number; timeout: true } | { t: number; abandon: string[] })[];
  final: GameState | null;
}

/** Запрос отладочной партии от хозяина стола. */
export interface DebugStart {
  key: string;
  rig: Rig;
  /** Кто ходит первым. Нет — случайный игрок. */
  firstPlayer?: string;
}

function sameKey(a: string, b: string): boolean {
  const h = (x: string) => createHash('sha256').update(x).digest();
  return timingSafeEqual(h(a), h(b));
}

export const MAX_PLAYERS = 8;
export const MAX_SPECTATORS = 20;
export const MIN_PLAYERS = 3;
/** Решение 6.7: сколько игра ждёт решения отключившегося игрока. */
export const RECONNECT_WAIT_MS = 5 * 60 * 1000;
/** Пауза длится до 5 минут. */
export const PAUSE_MS = 5 * 60 * 1000;
/** После паузы игрок 5 минут не может поставить новую. */
export const PAUSE_COOLDOWN_MS = 5 * 60 * 1000;
/** Пределы настройки таймеров, секунды. */
export const TIMER_MIN = 5;
export const TIMER_MAX = 600;
export const BOT_NAMES = ['Альфа Бот', 'Бета Бот', 'Гамма Бот', 'Дельта Бот', 'Эпсилон Бот', 'Зета Бот', 'Эта Бот', 'Тета Бот'];

export class Table {
  seats: Seat[] = [];
  spectators: Spectator[] = [];
  private specSeq = 0;
  host: string | null = null;
  /** Ник создателя стола: первый, кто сел за стол (для записей партий). */
  creatorName: string | null = null;
  state: GameState | null = null;
  timersOn = true;
  timers: Record<TimerKind, number> = { ...DEFAULT_TIMERS };
  esChe = false;
  peekLog = false;
  debug = false;
  deadline: number | null = null;
  private timer: unknown = null;
  private timerFor: number | null = null;
  private seq = 0;
  /** Ожидание отключившихся: таймер и момент, когда партия прервётся. */
  waitDeadline: number | null = null;
  private waitTimer: unknown = null;
  /** Пауза: всё стоит, таймеры заморожены. */
  pause: { by: string; deadline: number; peek?: true } | null = null;
  private pauseTimer: unknown = null;
  /** Сколько оставалось таймеру решения, когда поставили паузу. */
  private frozen: { timerId: number; ms: number } | null = null;
  /** Когда каждому игроку снова можно ставить паузу. */
  pauseCooldown = new Map<string, number>();

  /** Мозги ботов текущей партии. */
  private bots = new Map<string, Bot>();
  private botTimers: unknown[] = [];
  /** Запись текущей партии. */
  private rec: GameRecord | null = null;
  private recStart = 0;

  constructor(private hooks: TableHooks) {}

  /** Хозяин стола добавляет бота (только в лобби). */
  addBot(by: string): string | null {
    if (by !== this.host) return 'Добавить бота может только хозяин стола';
    if (this.state) return 'Ботов можно добавлять только в лобби';
    if (this.seats.length >= MAX_PLAYERS) return 'За столом уже 8 игроков';
    const taken = new Set(this.seats.map((s) => s.name.toLowerCase()));
    const name = BOT_NAMES.find((n) => !taken.has(n.toLowerCase())) ?? `Бот ${this.seq + 1}`;
    this.seats.push({ id: `p${++this.seq}`, name, key: randomBytes(16).toString('hex'), connected: true, bot: true });
    return null;
  }

  /** Хозяин стола убирает бота (только в лобби). */
  removeBot(by: string, seatId: unknown): string | null {
    if (by !== this.host) return 'Убрать бота может только хозяин стола';
    if (this.state) return 'Ботов можно убирать только в лобби';
    const seat = this.seats.find((s) => s.id === seatId && s.bot);
    if (!seat) return 'Нет такого бота';
    this.seats = this.seats.filter((s) => s !== seat);
    return null;
  }

  isBot(seatId: string): boolean {
    return !!this.seats.find((s) => s.id === seatId)?.bot;
  }

  private clearBots(): void {
    for (const h of this.botTimers) this.hooks.clearTimer(h);
    this.botTimers = [];
  }

  /** Запланировать ответы ботов на текущий запрос. */
  private scheduleBots(): void {
    this.clearBots();
    const s = this.state;
    if (!s || s.status !== 'playing' || !s.prompt || this.pause) return;
    for (const pid of s.prompt.players) {
      if (!this.bots.has(pid)) continue;
      const ms = this.hooks.botDelay ? this.hooks.botDelay() : 700 + randomInt(900);
      this.botTimers.push(this.hooks.setTimer(() => this.botMove(pid), ms));
    }
  }

  /** Ход бота: он видит только свой вид игры и ходит обычным действием. */
  private botMove(pid: string): void {
    const s = this.state;
    const bot = this.bots.get(pid);
    if (!s || !bot || s.status !== 'playing' || !s.prompt?.players.includes(pid) || this.pause) return;
    let err: string | null = 'нет решения';
    try {
      const action = bot.decide(getPlayerView(s, pid));
      // Бот ждёт ответа союзника в том же окне — спросим его снова, когда запрос изменится (или сработает таймер).
      if (!action && bot.deferred) return;
      if (action) err = this.act(pid, action);
    } catch (e) {
      err = String((e as Error)?.message ?? e);
    }
    if (err) {
      // Бот не справился — действие по таймауту (как у человека, который не ответил).
      const t = this.state && timeoutActions(this.state).find((x) => x.pid === pid);
      if (t) this.act(pid, t.action);
    }
    this.onTimeout();
  }

  /** Вход за стол по нику. key — секрет вкладки, чтобы после перезагрузки вернуться на своё место. */
  join(rawName: string, key: string): { ok: true; seat: Seat } | { ok: false; error: string } {
    const name = String(rawName ?? '').trim().slice(0, 20);
    if (!name) return { ok: false, error: 'Введите ник' };
    const same = this.seats.find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (same) {
      // Тот же ник: возвращаемся на своё место (своя вкладка — всегда, чужая — если игрок отключён).
      if (same.key === key || !same.connected) {
        same.key = key;
        same.connected = true;
        this.syncTimer();
        return { ok: true, seat: same };
      }
      return { ok: false, error: 'Этот ник уже занят' };
    }
    const watcher = this.spectators.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (watcher && watcher.key !== key) return { ok: false, error: 'Этот ник уже занят зрителем' };
    if (this.state)
      return { ok: false, error: 'Партия уже идёт. Войти можно под ником игрока из партии или смотреть как зритель.' };
    if (this.seats.length >= MAX_PLAYERS) return { ok: false, error: 'За столом уже 8 игроков' };
    const seat: Seat = { id: `p${++this.seq}`, name, key, connected: true };
    this.seats.push(seat);
    if (!this.host) this.host = seat.id;
    if (this.creatorName === null) this.creatorName = name;
    return { ok: true, seat };
  }

  /** Вход зрителем по нику (решение 9.2: в любой момент, и в лобби, и во время партии). */
  watch(rawName: string, key: string): { ok: true; spectator: Spectator } | { ok: false; error: string } {
    const name = String(rawName ?? '').trim().slice(0, 20);
    if (!name) return { ok: false, error: 'Введите ник' };
    if (this.seats.some((s) => s.name.toLowerCase() === name.toLowerCase())) return { ok: false, error: 'Этот ник уже занят игроком' };
    const same = this.spectators.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (same) {
      if (same.key === key || !same.connected) {
        same.key = key;
        same.connected = true;
        return { ok: true, spectator: same };
      }
      return { ok: false, error: 'Этот ник уже занят зрителем' };
    }
    if (this.spectators.filter((x) => x.connected).length >= MAX_SPECTATORS) return { ok: false, error: `Зрителей уже ${MAX_SPECTATORS}` };
    const spectator: Spectator = { id: `s${++this.specSeq}`, name, key, connected: true };
    this.spectators.push(spectator);
    return { ok: true, spectator };
  }

  isSpectator(id: string): boolean {
    return this.spectators.some((x) => x.id === id);
  }

  /** Зритель ушёл: связь оборвалась (ждём возврата) или вышел совсем. */
  unwatch(id: string, gone: boolean): void {
    if (gone) this.spectators = this.spectators.filter((x) => x.id !== id);
    else {
      const x = this.spectators.find((y) => y.id === id);
      if (x) x.connected = false;
    }
  }

  /** Зритель садится за стол игроком (только в лобби). */
  sit(id: string): { ok: true; seat: Seat } | { ok: false; error: string } {
    const x = this.spectators.find((y) => y.id === id);
    if (!x) return { ok: false, error: 'Вы не зритель' };
    if (this.state) return { ok: false, error: 'Сесть за стол можно только в лобби' };
    this.spectators = this.spectators.filter((y) => y !== x);
    const r = this.join(x.name, x.key);
    if (!r.ok) this.spectators.push(x);
    return r;
  }

  disconnect(seatId: string): void {
    const seat = this.seats.find((s) => s.id === seatId);
    if (!seat) return;
    seat.connected = false;
    if (!this.state) {
      // В лобби отключившийся просто уходит.
      this.seats = this.seats.filter((s) => s !== seat);
    }
    if (this.host === seatId || !this.seats.some((s) => s.id === this.host)) {
      this.host = (this.seats.find((s) => s.connected && !s.bot) ?? this.seats.find((s) => !s.bot))?.id ?? null;
    }
    this.syncTimer();
  }

  private connected(seatId: string): boolean {
    return this.seats.find((s) => s.id === seatId)?.connected ?? false;
  }

  /** Есть ли у ключа право на отладочный режим. */
  checkDebugKey(key: unknown): string | null {
    if (!this.hooks.debugKey) return 'Отладочный режим выключен на сервере (не задан DEBUG_KEY)';
    if (typeof key !== 'string' || !sameKey(key, this.hooks.debugKey)) return 'Неверный ключ отладочного режима';
    return null;
  }

  start(by: string, timersOn: boolean, debug?: DebugStart): string | null {
    if (by !== this.host) return 'Начать партию может только хозяин стола';
    if (debug) {
      const bad = this.checkDebugKey(debug.key);
      if (bad) return bad;
    }
    if (this.state && this.state.status === 'playing') return 'Партия уже идёт';
    const n = this.seats.length;
    const away = this.seats.filter((s) => !s.connected);
    if (away.length)
      return `Не все за столом: ${away.map((s) => s.name).join(', ')}. Дождитесь их или вернитесь в лобби, чтобы играть без них.`;
    if (n < MIN_PLAYERS || n > MAX_PLAYERS) return `Нужно от ${MIN_PLAYERS} до ${MAX_PLAYERS} игроков, сейчас ${n}`;
    const prev = this.state;
    const players = this.seats.map((s) => ({ id: s.id, name: s.name, characterId: s.characterId }));
    const seed = randomInt(1, 2 ** 31 - 1);
    let next: GameState;
    try {
      next = debug
        ? // Отладка: места в порядке лобби, раздача по заказу хозяина.
          createGame({ players, seed, timers: this.timers, esChe: this.esChe, peekLog: this.peekLog, shuffleSeats: false, firstPlayer: debug.firstPlayer || undefined, rig: debug.rig ?? {} })
        : createGame({
            players,
            seed,
            timers: this.timers,
            esChe: this.esChe,
            peekLog: this.peekLog,
            // Следующая партия: места сохраняются, первым ходит объявивший победу.
            shuffleSeats: prev === null,
            firstPlayer: prev?.result?.by,
          });
    } catch (e) {
      return String((e as Error)?.message ?? e);
    }
    this.timersOn = !!timersOn;
    this.debug = !!debug;
    this.state = next;
    this.recStart = this.hooks.now();
    // Записываем все партии, и с ботами тоже: так можно сравнить игру ботов с игрой людей (решение автора от 10.12).
    this.rec = {
      v: 1,
      startedAt: new Date(this.recStart).toISOString(),
      finishedAt: null,
      seed,
      debug: !!debug,
      timersOn: !!timersOn,
      seats: this.seats.map((s) => ({ id: s.id, name: s.name, bot: !!s.bot })),
      creator: this.creatorName,
      initial: structuredClone(next),
      actions: [],
      final: null,
    };
    this.bots = new Map(this.seats.filter((s) => s.bot).map((s) => [s.id, new Bot(s.id, { seed: randomInt(1, 2 ** 31 - 1) })]));
    this.endPause(false);
    this.pauseCooldown.clear();
    if (prev === null) {
      // Порядок мест из движка становится порядком за столом.
      const order = this.state.players.map((p) => p.id);
      this.seats.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    }
    this.syncTimer();
    return null;
  }

  /** Настройка таймеров хозяином стола до начала партии. Значения — секунды. */
  setTimers(by: string, values: unknown): string | null {
    if (by !== this.host) return 'Таймеры настраивает только хозяин стола';
    if (this.state && this.state.status === 'playing') return 'Таймеры меняются только до начала партии';
    if (!values || typeof values !== 'object') return 'Неверные значения таймеров';
    const next = { ...this.timers };
    for (const k of Object.keys(DEFAULT_TIMERS) as TimerKind[]) {
      const v = (values as Record<string, unknown>)[k];
      if (v === undefined) continue;
      if (typeof v !== 'number' || !Number.isInteger(v) || v < TIMER_MIN || v > TIMER_MAX)
        return `Таймер — целое число секунд от ${TIMER_MIN} до ${TIMER_MAX}`;
      next[k] = v;
    }
    this.timers = next;
    return null;
  }

  /** Хозяин стола включает/выключает «Есть чё?» до начала партии. */
  setEsChe(by: string, on: unknown): string | null {
    if (by !== this.host) return '«Есть чё?» включает только хозяин стола';
    if (this.state && this.state.status === 'playing') return 'Настройки меняются только до начала партии';
    this.esChe = on === true;
    return null;
  }

  /** Хозяин стола включает/выключает лог подсмотров до начала партии. */
  setPeekLog(by: string, on: unknown): string | null {
    if (by !== this.host) return 'Лог подсмотров включает только хозяин стола';
    if (this.state && this.state.status === 'playing') return 'Настройки меняются только до начала партии';
    this.peekLog = on === true;
    return null;
  }

  /** Выбор аватарки в лобби (или между партиями). null — снять выбор. */
  chooseAvatar(seatId: string, characterId: string | null): string | null {
    const seat = this.seats.find((s) => s.id === seatId);
    if (!seat) return 'Вас нет за столом';
    if (this.state && this.state.status === 'playing') return 'Аватарку можно выбрать только до начала партии';
    if (characterId === null) {
      delete seat.characterId;
      return null;
    }
    if (!characterIds().includes(characterId)) return 'Нет такой аватарки';
    if (this.seats.some((s) => s !== seat && s.characterId === characterId)) return 'Эту аватарку уже выбрал другой игрок';
    seat.characterId = characterId;
    return null;
  }

  /** Вернуться в лобби после конца партии (например, чтобы сменился состав). */
  toLobby(by: string): string | null {
    if (by !== this.host) return 'Только хозяин стола';
    if (this.state && this.state.status === 'playing') return 'Партия ещё идёт';
    this.state = null;
    this.seats = this.seats.filter((s) => s.connected);
    this.syncTimer();
    return null;
  }

  act(seatId: string, action: Action): string | null {
    if (!this.state) return 'Партия ещё не началась';
    if (this.pause) return 'Партия на паузе';
    const seq = this.state.logSeq;
    const r = applyAction(this.state, seatId, action);
    if (!r.ok) return r.error ?? 'Нельзя';
    this.state = r.state;
    this.rec?.actions.push({ t: this.hooks.now() - this.recStart, p: seatId, a: action, ...(this.isBot(seatId) ? { bot: true as const } : {}) });
    this.syncTimer();
    this.peekPause(seq);
    return null;
  }

  /** Игрок ставит паузу на 5 минут: таймеры стоят, ходить нельзя. */
  setPause(seatId: string): string | null {
    const s = this.state;
    if (!s || s.status !== 'playing') return 'Пауза возможна только во время партии';
    if (!s.players.some((p) => p.id === seatId)) return 'Паузу ставят только игроки';
    if (this.pause) return 'Партия уже на паузе';
    const until = this.pauseCooldown.get(seatId) ?? 0;
    const now = this.hooks.now();
    if (until > now) return `Новую паузу можно поставить через ${Math.ceil((until - now) / 1000)} с`;
    this.freeze(seatId, PAUSE_MS, false);
    return null;
  }

  /** Остановить партию: таймер решения замораживается, боты не ходят. */
  private freeze(by: string, ms: number, peek: boolean): void {
    const now = this.hooks.now();
    // Запоминаем, сколько оставалось текущему таймеру, и останавливаем его.
    if (this.timer !== null && this.timerFor !== null && this.deadline !== null)
      this.frozen = { timerId: this.timerFor, ms: Math.max(1000, this.deadline - now) };
    this.clear();
    this.clearWait();
    this.clearBots();
    this.pause = { by, deadline: now + ms, ...(peek ? { peek: true as const } : {}) };
    this.pauseTimer = this.hooks.setTimer(() => {
      this.pauseTimer = null;
      this.endPause(true);
      this.onTimeout();
    }, ms);
  }

  /**
   * Игрок (не бот, на связи) только что получил чужой багаж по Грамоте или Шпиону —
   * партия стоит, пока он смотрит (до PEEK_SECONDS или пока не закроет окно).
   */
  private peekPause(sinceSeq: number): void {
    const s = this.state;
    if (!s || s.status !== 'playing' || this.pause) return;
    for (const [pid, log] of Object.entries(s.privateLog)) {
      if (this.isBot(pid) || !this.connected(pid)) continue;
      const hit = log.some((e: any) => e.n > sinceSeq && e.type === 'sawHand' && (e.via === 'privilege' || e.via === 'spy'));
      if (hit) {
        this.freeze(pid, PEEK_SECONDS * 1000, true);
        return;
      }
    }
  }

  /** Снять паузу раньше может только тот, кто её поставил. */
  unpause(seatId: string): string | null {
    if (!this.pause) return 'Партия не на паузе';
    if (this.pause.by !== seatId) return 'Снять паузу может только тот, кто её поставил';
    this.endPause(true);
    return null;
  }

  private endPause(resume: boolean): void {
    if (this.pauseTimer !== null) this.hooks.clearTimer(this.pauseTimer);
    this.pauseTimer = null;
    const p = this.pause;
    this.pause = null;
    if (!p) return;
    if (!resume) {
      this.frozen = null;
      return;
    }
    // Просмотр багажа — не настоящая пауза: ограничение на новую паузу не ставим.
    if (!p.peek) this.pauseCooldown.set(p.by, this.hooks.now() + PAUSE_COOLDOWN_MS);
    this.syncTimer();
  }

  /** Вызывается, когда истёк таймер. Возвращает true, если состояние изменилось. */
  fireTimeout(timerId: number): boolean {
    const s = this.state;
    if (!s || s.status !== 'playing' || !s.prompt || s.prompt.timerId !== timerId) return false;
    const seq = s.logSeq;
    this.state = applyTimeout(s);
    this.rec?.actions.push({ t: this.hooks.now() - this.recStart, timeout: true });
    this.syncTimer();
    this.peekPause(seq);
    return true;
  }

  onTimeout: () => void = () => {};

  /** Отключившиеся не вернулись за 5 минут: партия без победителя. */
  private fireAbandon(): void {
    const left = this.absent();
    if (!this.state || left.length === 0) return;
    this.state = abandonGame(this.state, left);
    this.rec?.actions.push({ t: this.hooks.now() - this.recStart, abandon: [...left] });
    this.syncTimer();
    this.onTimeout();
  }

  private clearWait(): void {
    if (this.waitTimer !== null) this.hooks.clearTimer(this.waitTimer);
    this.waitTimer = null;
    this.waitDeadline = null;
  }

  /** Отключившиеся игроки, чьё решение нужно сейчас. */
  absent(): string[] {
    const p = this.state?.status === 'playing' ? this.state.prompt : null;
    return p ? p.players.filter((id) => !this.connected(id)) : [];
  }

  /** Отдать запись партии на сохранение (один раз: в конце партии или при закрытии стола). */
  private flushRecord(): void {
    const rec = this.rec;
    if (!rec || !this.state) return;
    this.rec = null;
    rec.final = structuredClone(this.state);
    if (this.state.status === 'finished') rec.finishedAt = new Date(this.hooks.now()).toISOString();
    try {
      this.hooks.saveRecord?.(rec);
    } catch {
      // запись не важнее игры
    }
  }

  private syncTimer(): void {
    if (this.state?.status === 'finished' && this.rec) this.flushRecord();
    this.syncTimerInner();
    this.scheduleBots();
  }

  private syncTimerInner(): void {
    if (this.pause) {
      // На паузе всё стоит; таймеры запустятся заново, когда её снимут.
      if (this.state?.status !== 'playing') this.endPause(false);
      else return;
    }
    const p = this.state?.status === 'playing' ? this.state.prompt : null;
    // Решение 6.7: нужно решение отключившегося — обычный таймер стоит, ждём до 5 минут.
    if (p && this.absent().length > 0) {
      this.clear();
      if (this.waitTimer === null) {
        this.waitDeadline = this.hooks.now() + RECONNECT_WAIT_MS;
        this.waitTimer = this.hooks.setTimer(() => {
          this.waitTimer = null;
          this.waitDeadline = null;
          this.fireAbandon();
        }, RECONNECT_WAIT_MS);
      }
      return;
    }
    this.clearWait();
    if (!p || !this.timersOn) {
      this.clear();
      return;
    }
    if (this.timerFor === p.timerId) return;
    this.clear();
    const id = p.timerId;
    // После паузы таймер продолжает с того места, где остановился.
    const ms = this.frozen?.timerId === id ? this.frozen.ms : this.state!.config.timers[p.timer] * 1000;
    this.frozen = null;
    this.timerFor = id;
    this.deadline = this.hooks.now() + ms;
    this.timer = this.hooks.setTimer(() => {
      this.timer = null;
      if (this.fireTimeout(id)) this.onTimeout();
    }, ms);
  }

  private clear(): void {
    if (this.timer !== null) this.hooks.clearTimer(this.timer);
    this.timer = null;
    this.timerFor = null;
    this.deadline = null;
  }

  dispose(): void {
    // Стол закрывается посреди партии — сохраняем то, что успели сыграть.
    if (this.rec && this.rec.actions.length > 0) this.flushRecord();
    this.clearBots();
    this.clear();
    this.clearWait();
    this.endPause(false);
  }

  viewFor(seatId: string): TableView {
    const spectator = this.isSpectator(seatId);
    const inGame = !spectator && !!this.state && this.state.players.some((p) => p.id === seatId);
    return {
      you: seatId,
      spectator,
      spectators: this.spectators.filter((x) => x.connected).map((x) => ({ id: x.id, name: x.name })),
      phase: this.state ? 'game' : 'lobby',
      host: this.host,
      seats: this.seats.map((s) => ({ id: s.id, name: s.name, connected: s.connected, characterId: s.characterId, ...(s.bot ? { bot: true } : {}) })),
      timersOn: this.timersOn,
      timers: { ...this.timers },
      esChe: this.esChe,
      peekLog: this.peekLog,
      debug: !!this.state && this.debug,
      game: !this.state ? null : inGame ? getPlayerView(this.state, seatId) : spectator ? getSpectatorView(this.state) : null,
      deadline: this.deadline,
      waiting: this.waitDeadline !== null ? { players: this.absent(), deadline: this.waitDeadline } : null,
      pause: this.pause ? { ...this.pause } : null,
      pauseCooldown: (this.pauseCooldown.get(seatId) ?? 0) > this.hooks.now() ? this.pauseCooldown.get(seatId)! : null,
      serverNow: this.hooks.now(),
    };
  }
}
