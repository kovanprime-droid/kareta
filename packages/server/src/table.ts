// Стол: лобби + партия + таймеры. Без сети, чтобы проверять автотестами.
import { randomInt } from 'node:crypto';
import { applyAction, applyTimeout, createGame, getPlayerView } from '@kareta/engine';
import type { Action, GameState, PlayerView } from '@kareta/engine';

export interface Seat {
  id: string;
  name: string;
  key: string;
  connected: boolean;
}

export interface TableView {
  you: string;
  phase: 'lobby' | 'game';
  host: string | null;
  seats: { id: string; name: string; connected: boolean }[];
  timersOn: boolean;
  game: PlayerView | null;
  /** Когда истечёт текущий таймер (мс от эпохи сервера), если он идёт. */
  deadline: number | null;
  serverNow: number;
}

export interface TableHooks {
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(h: unknown): void;
}

export const MAX_PLAYERS = 8;
export const MIN_PLAYERS = 3;

export class Table {
  seats: Seat[] = [];
  host: string | null = null;
  state: GameState | null = null;
  timersOn = true;
  deadline: number | null = null;
  private timer: unknown = null;
  private timerFor: number | null = null;
  private seq = 0;

  constructor(private hooks: TableHooks) {}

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
        return { ok: true, seat: same };
      }
      return { ok: false, error: 'Этот ник уже занят' };
    }
    if (this.state) return { ok: false, error: 'Партия уже идёт. Войти можно только под ником игрока из партии.' };
    if (this.seats.length >= MAX_PLAYERS) return { ok: false, error: 'За столом уже 8 игроков' };
    const seat: Seat = { id: `p${++this.seq}`, name, key, connected: true };
    this.seats.push(seat);
    if (!this.host) this.host = seat.id;
    return { ok: true, seat };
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
      this.host = (this.seats.find((s) => s.connected) ?? this.seats[0])?.id ?? null;
    }
  }

  start(by: string, timersOn: boolean): string | null {
    if (by !== this.host) return 'Начать партию может только хозяин стола';
    if (this.state && this.state.status === 'playing') return 'Партия уже идёт';
    const n = this.seats.length;
    if (n < MIN_PLAYERS || n > MAX_PLAYERS) return `Нужно от ${MIN_PLAYERS} до ${MAX_PLAYERS} игроков, сейчас ${n}`;
    const prev = this.state;
    this.timersOn = !!timersOn;
    this.state = createGame({
      players: this.seats.map((s) => ({ id: s.id, name: s.name })),
      seed: randomInt(1, 2 ** 31 - 1),
      // Следующая партия: места сохраняются, первым ходит объявивший победу.
      shuffleSeats: prev === null,
      firstPlayer: prev?.result?.by,
    });
    if (prev === null) {
      // Порядок мест из движка становится порядком за столом.
      const order = this.state.players.map((p) => p.id);
      this.seats.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    }
    this.syncTimer();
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
    const r = applyAction(this.state, seatId, action);
    if (!r.ok) return r.error ?? 'Нельзя';
    this.state = r.state;
    this.syncTimer();
    return null;
  }

  /** Вызывается, когда истёк таймер. Возвращает true, если состояние изменилось. */
  fireTimeout(timerId: number): boolean {
    const s = this.state;
    if (!s || s.status !== 'playing' || !s.prompt || s.prompt.timerId !== timerId) return false;
    this.state = applyTimeout(s);
    this.syncTimer();
    return true;
  }

  onTimeout: () => void = () => {};

  private syncTimer(): void {
    const p = this.state?.status === 'playing' ? this.state.prompt : null;
    if (!p || !this.timersOn) {
      this.clear();
      return;
    }
    if (this.timerFor === p.timerId) return;
    this.clear();
    const ms = this.state!.config.timers[p.timer] * 1000;
    const id = p.timerId;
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
    this.clear();
  }

  viewFor(seatId: string): TableView {
    const inGame = !!this.state && this.state.players.some((p) => p.id === seatId);
    return {
      you: seatId,
      phase: this.state ? 'game' : 'lobby',
      host: this.host,
      seats: this.seats.map((s) => ({ id: s.id, name: s.name, connected: s.connected })),
      timersOn: this.timersOn,
      game: this.state && inGame ? getPlayerView(this.state, seatId) : null,
      deadline: this.deadline,
      serverNow: this.hooks.now(),
    };
  }
}
