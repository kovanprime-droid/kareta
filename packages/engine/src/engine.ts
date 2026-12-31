import { Action, EngineError, Frame, GameState, PlayerId } from './types';
import { addLog, check, giveCard, isActiveBribe, player, playersAfter, removeFromHand, drawLuggage, top } from './state';
import { turnHandler } from './frames/turn';
import { profHandler, rumHandler } from './frames/profession';
import { tradeHandler } from './frames/trade';
import { combatHandler } from './frames/combat';
import { handLimitHandler, sextantHandler, revolutionHandler } from './frames/misc';
import {
  copyCandidates,
  imitatorChecks,
  imitatorReady,
  pendingImitator,
  professionOffered,
  revertPending,
  startImitate,
} from './imitator';

export interface FrameHandler {
  /** Продвинуть кадр: изменить стек или выставить s.prompt. */
  run(s: GameState, f: Frame): void;
  /** Обработать ответ игрока на текущий запрос. */
  input(s: GameState, f: Frame, pid: PlayerId, a: Action): void;
  /** Действия по умолчанию при истечении таймера. */
  timeout(s: GameState, f: Frame): { pid: PlayerId; action: Action }[];
}

const handlers: Record<string, FrameHandler> = {
  turn: turnHandler,
  prof: profHandler,
  rum: rumHandler,
  trade: tradeHandler,
  combat: combatHandler,
  handlimit: handLimitHandler,
  sextant: sextantHandler,
  revolution: revolutionHandler,
};

/** Карты, которые не считаются «настоящими» для правила пустой руки. */
function onlyDeadCards(s: GameState, pid: PlayerId): boolean {
  return player(s, pid).hand.every((c) => c.id === 'lock' || c.id === 'will' || isActiveBribe(s, c));
}

const PAUSE_NORMALIZE = new Set(['combat', 'handlimit', 'sextant', 'revolution']);

/**
 * Правила «сразу же»: пустая рука — взять карту; лишние карты — отдать.
 * Не проверяются, пока карты «в пути» (обмен, стычка).
 */
function normalize(s: GameState): boolean {
  if (s.limbo.length > 0) return false;
  if (s.stack.some((f) => PAUSE_NORMALIZE.has(f.t))) return false;
  const order = playersAfter(s, s.currentPlayer).reverse(); // начиная с текущего
  order.unshift(order.pop()!);
  for (const pid of order) {
    while (onlyDeadCards(s, pid) && s.deck.length > 0) {
      drawLuggage(s, pid);
      addLog(s, { type: 'emptyHandDraw', player: pid });
    }
  }
  for (const pid of order) {
    const p = player(s, pid);
    if (p.hand.length > s.handLimit && p.hand.some((c) => c.id !== 'lock' && !isActiveBribe(s, c))) {
      s.stack.push({ t: 'handlimit', player: pid });
      return true;
    }
  }
  return false;
}

export function advance(s: GameState, sim = false): void {
  for (let guard = 0; guard < 100000; guard++) {
    if (s.status === 'finished') {
      s.prompt = null;
      return;
    }
    if (normalize(s)) continue;
    if (imitatorChecks(s)) continue;
    const f = top(s);
    s.prompt = null;
    handlers[f.t].run(s, f);
    if (s.prompt) {
      if (!sim) annotateImitate(s);
      return;
    }
  }
  throw new Error('Движок зациклился');
}

/** Подражатель: какие профессии игрок может скопировать прямо сейчас (их можно сразу сыграть). */
function annotateImitate(s: GameState): void {
  const pr = s.prompt!;
  for (const pid of pr.players) {
    if (!imitatorReady(s, pid)) continue;
    const ok: PlayerId[] = [];
    for (const t of copyCandidates(s, pid)) {
      const c: GameState = structuredClone({ ...s, log: [], privateLog: {} });
      startImitate(c, pid, t);
      advance(c, true);
      if (professionOffered(c, pid)) ok.push(t);
    }
    if (ok.length) pr.private[pid] = { ...(pr.private[pid] ?? {}), imitate: ok };
  }
}

function isProfessionPlay(a: Action): boolean {
  return a.type === 'playProfession' || (a.type === 'trade' && (a.diplomat !== undefined || !!a.marauder));
}

export interface ApplyResult {
  ok: boolean;
  state: GameState;
  error?: string;
}

/** Главная функция: состояние + действие игрока → новое состояние. Исходное состояние не меняется. */
export function applyAction(state: GameState, pid: PlayerId, action: Action): ApplyResult {
  const s: GameState = structuredClone(state);
  try {
    check(s.status === 'playing', 'Партия окончена');
    check(s.prompt !== null, 'Сейчас не ждём действий');
    check(s.prompt.players.includes(pid), 'Сейчас не ваше решение');
    // «Ок»/«Пас», нажатый до того, как окно обновилось (на стол лёг новый предмет), не засчитываем:
    // игрок ещё не видел изменения (партия 72: пас пришёл через 0,3 с после Хлыста).
    if (action.type === 'ok' && typeof action.seen === 'number' && action.seen !== s.prompt.timerId) return { ok: true, state };
    if (action.type === 'imitate') {
      check(!pendingImitator(s), 'Копия уже выбрана');
      startImitate(s, pid, action.target);
      advance(s); // запрос пересчитывается так, будто у игрока скопированная профессия
      check(professionOffered(s, pid), 'Эту профессию сейчас сыграть нельзя');
      return { ok: true, state: s };
    }
    if (action.type === 'imitateCancel') {
      check(pendingImitator(s) === pid, 'Нечего отменять');
      revertPending(s);
      advance(s);
      return { ok: true, state: s };
    }
    // Выбранную копию нужно сыграть сразу; любое другое действие её отменяет.
    const pend = pendingImitator(s);
    if (pend && !(pend === pid && isProfessionPlay(action))) revertPending(s);
    const f = top(s);
    handlers[f.t].input(s, f, pid, action);
    revertPending(s);
    advance(s);
    return { ok: true, state: s };
  } catch (e) {
    if (e instanceof EngineError) return { ok: false, state, error: e.message };
    throw e;
  }
}

/** Что сделать, если вышел таймер текущего запроса (решение 6.4). Сервер применяет действия по очереди. */
export function timeoutActions(s: GameState): { pid: PlayerId; action: Action }[] {
  if (s.status !== 'playing' || !s.prompt) return [];
  const f = top(s);
  return handlers[f.t].timeout(s, f);
}

/** Применить все действия по таймауту текущего запроса. */
export function applyTimeout(state: GameState): GameState {
  let s = state;
  const timerId = s.prompt?.timerId;
  for (const { pid, action } of timeoutActions(s)) {
    if (s.prompt?.timerId !== timerId) break;
    if (!s.prompt?.players.includes(pid)) continue;
    const r = applyAction(s, pid, action);
    if (!r.ok) throw new Error(`Таймаут: недопустимое действие по умолчанию (${r.error})`);
    s = r.state;
  }
  return s;
}

/**
 * Решение 6.7: отключившийся игрок не вернулся, пока игра ждала его решения, —
 * партия заканчивается без победителя. Исходное состояние не меняется.
 */
export function abandonGame(state: GameState, left: PlayerId[]): GameState {
  if (state.status !== 'playing') return state;
  const s: GameState = structuredClone(state);
  s.status = 'finished';
  s.result = { winner: null, reason: 'abandoned', left: [...left] };
  s.prompt = null;
  addLog(s, { type: 'gameOver', winner: null, reason: 'abandoned', left: [...left] });
  return s;
}

export { removeFromHand, giveCard };
