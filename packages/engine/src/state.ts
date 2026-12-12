// Вспомогательные функции работы с состоянием. Все изменяют state на месте:
// движок клонирует состояние один раз в начале applyAction.
import { BAGS, MUST_ACCEPT, VICTORY, cardDef, profDef } from './data';
import {
  Card,
  EngineError,
  Frame,
  GameState,
  Org,
  Player,
  PlayerId,
  Prompt,
  TimerKind,
} from './types';

// ---------- Случайность (только на сервере, внутри состояния) ----------

/** mulberry32: детерминированный генератор, состояние хранится в s.rng. */
export function rand(s: GameState): number {
  s.rng = (s.rng + 0x6d2b79f5) | 0;
  let t = s.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export function randInt(s: GameState, n: number): number {
  return Math.floor(rand(s) * n);
}
export function shuffle<T>(s: GameState, arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randInt(s, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
/** Случайный порядок без изменения состояния (для действий по таймауту). */
export function peekShuffle<T>(s: GameState, arr: T[]): T[] {
  let x = (s.rng ^ 0x9e3779b9 ^ (s.timerSeq * 2654435761)) | 0;
  const next = () => {
    x = (x + 0x6d2b79f5) | 0;
    let t = Math.imul(x ^ (x >>> 15), x | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
export function pick<T>(s: GameState, arr: T[]): T {
  return arr[randInt(s, arr.length)];
}

// ---------- Игроки ----------

export function fail(msg: string): never {
  throw new EngineError(msg);
}
export function check(cond: unknown, msg: string): asserts cond {
  if (!cond) fail(msg);
}

export function player(s: GameState, id: PlayerId): Player {
  const p = s.players.find((x) => x.id === id);
  if (!p) fail(`Нет игрока ${id}`);
  return p;
}
export function seatOf(s: GameState, id: PlayerId): number {
  return s.players.findIndex((p) => p.id === id);
}
/** Следующий игрок по направлению. */
export function nextPlayer(s: GameState, id: PlayerId, dir = s.direction): PlayerId {
  const n = s.players.length;
  return s.players[(seatOf(s, id) + dir + n) % n].id;
}
/** Все игроки по порядку, начиная со следующего после id (сам id в конце). */
export function playersAfter(s: GameState, id: PlayerId, dir = s.direction): PlayerId[] {
  const res: PlayerId[] = [];
  let cur = id;
  for (let i = 0; i < s.players.length; i++) {
    cur = nextPlayer(s, cur, dir);
    res.push(cur);
  }
  return res;
}
export function allIds(s: GameState): PlayerId[] {
  return s.players.map((p) => p.id);
}

// ---------- Карты ----------

export function hasCard(s: GameState, pid: PlayerId, id: string): boolean {
  return player(s, pid).hand.some((c) => c.id === id);
}
export function findInHand(s: GameState, pid: PlayerId, uid: string): Card {
  const c = player(s, pid).hand.find((x) => x.uid === uid);
  if (!c) fail('Этой карты нет у вас на руке');
  return c;
}
export function removeFromHand(s: GameState, pid: PlayerId, uid: string): Card {
  const p = player(s, pid);
  const i = p.hand.findIndex((x) => x.uid === uid);
  if (i < 0) fail('Этой карты нет на руке');
  return p.hand.splice(i, 1)[0];
}

export function isActiveBribe(s: GameState, c: Card): boolean {
  return c.id === 'bribe' && s.bribe !== null;
}

/** Можно ли вообще отдать карту другому игроку (Замок — особый случай, решает вызывающий). */
export function isGivable(s: GameState, c: Card, allowLock: boolean): boolean {
  if (isActiveBribe(s, c)) return false;
  if (c.id === 'lock' && !allowLock) return false;
  return true;
}

/**
 * Переход карты от игрока к игроку любым способом.
 * Здесь же срабатывает Взятка: при любом переходе от одного игрока к другому она становится действующей.
 */
export function giveCard(s: GameState, card: Card, from: PlayerId | null, to: PlayerId): void {
  if (card.id === 'bribe' && from !== null && from !== to) {
    check(s.bribe === null, 'Действующую Взятку нельзя отдать');
    s.bribe = { briber: from, bribed: to };
    addPrivate(s, to, { type: 'bribed', by: from });
    addPrivate(s, from, { type: 'bribedOther', who: to });
  }
  player(s, to).hand.push(card);
}

/** Передать карту из руки одного игрока в руку другого. */
export function transferFromHand(s: GameState, from: PlayerId, to: PlayerId, uid: string): Card {
  const c = findInHand(s, from, uid);
  check(!isActiveBribe(s, c), 'Действующую Взятку нельзя отдать');
  removeFromHand(s, from, uid);
  giveCard(s, c, from, to);
  return c;
}

/** Взять верхнюю карту багажа. Пустая колода — ничего не происходит (решение 3.9). */
export function drawLuggage(s: GameState, pid: PlayerId): Card | null {
  const c = s.deck.shift();
  if (!c) return null;
  player(s, pid).hand.push(c);
  addPrivate(s, pid, { type: 'drew', card: c.id });
  return c;
}

/** Вернуть карту в колоду багажа на случайное место (см. вопросы: «вернуть в колоду»). */
export function returnToDeck(s: GameState, c: Card): void {
  const pos = randInt(s, s.deck.length + 1);
  s.deck.splice(pos, 0, c);
}

export function toLimbo(s: GameState, pid: PlayerId, uid: string): Card {
  const c = removeFromHand(s, pid, uid);
  s.limbo.push({ card: c, owner: pid });
  return c;
}
export function takeFromLimbo(s: GameState, uid: string): { card: Card; owner: PlayerId } {
  const i = s.limbo.findIndex((l) => l.card.uid === uid);
  if (i < 0) throw new Error(`Карты ${uid} нет в лимбе`);
  return s.limbo.splice(i, 1)[0];
}
export function limboToOwner(s: GameState, uid: string): void {
  const l = takeFromLimbo(s, uid);
  player(s, l.owner).hand.push(l.card);
}

// ---------- Профессии ----------

export function canChangeProfession(s: GameState, pid: PlayerId): boolean {
  return true;
}

/** Положить профессию в сброс. Философ вместо этого уходит из игры. */
export function discardProfessionCard(s: GameState, id: string): void {
  if (id === 'philosopher') s.removedProfessions.push(id);
  else s.professionDiscard.push(id);
}

/** Убрать профессию игрока в сброс (Копия Подражателя — это карта Подражателя). */
function discardProfession(s: GameState, pid: PlayerId): void {
  const p = player(s, pid);
  discardProfessionCard(s, p.profession.imitator ? 'imitator' : p.profession.id);
}

/** Можно ли взять профессию: в колоде или в сбросе (он замешается). */
export function professionsLeft(s: GameState): number {
  return s.professionDeck.length + s.professionDiscard.length;
}

/** Взять верхнюю профессию. Если колода пуста — сброс замешивается в новую колоду. */
export function drawProfession(s: GameState): string | undefined {
  if (s.professionDeck.length === 0 && s.professionDiscard.length > 0) {
    s.professionDeck = shuffle(s, s.professionDiscard);
    s.professionDiscard = [];
    addLog(s, { type: 'professionDeckReshuffled' });
  }
  return s.professionDeck.shift();
}

/** Сменить профессию на верхнюю из колоды (Куртка, Чётки, Бюрократ). */
export function changeProfessionFromDeck(s: GameState, pid: PlayerId): void {
  const top = drawProfession(s);
  if (!top) return;
  discardProfession(s, pid);
  player(s, pid).profession = { id: top, revealed: false, used: false };
  addPrivate(s, pid, { type: 'newProfession', profession: top });
}

/** Обмен профессиями. Открытые профессии снова закрываются, кроме использованного Философа. */
export function swapProfessions(s: GameState, a: PlayerId, b: PlayerId): void {
  const pa = player(s, a);
  const pb = player(s, b);
  const reset = (x: Player['profession']) =>
    x.imitator
      ? { id: 'imitator', revealed: false, used: false } // закрытый Подражатель снова становится самим собой
      : x.id === 'philosopher' && x.used
        ? { ...x }
        : { id: x.id, revealed: false, used: false };
  const na = reset(pb.profession);
  const nb = reset(pa.profession);
  pa.profession = na;
  pb.profession = nb;
  addPrivate(s, a, { type: 'newProfession', profession: na.id });
  addPrivate(s, b, { type: 'newProfession', profession: nb.id });
}

export function revealProfession(s: GameState, pid: PlayerId): void {
  const p = player(s, pid);
  p.profession.revealed = true;
  if (profDef(p.profession.id).oncePerGame) p.profession.used = true;
}

/** Может ли игрок сейчас играть свою профессию (с учётом «раз за игру»). */
export function professionAvailable(s: GameState, pid: PlayerId, id: string): boolean {
  const p = player(s, pid);
  if (p.profession.id !== id) return false;
  if (profDef(id).oncePerGame && p.profession.used) return false;
  return true;
}

// ---------- Победные предметы ----------

/** Сколько победных предметов организации org засчитывается у игрока (с учётом Сумок и Коррозии). */
export function victoryCount(s: GameState, pid: PlayerId, org: Org): number {
  const p = player(s, pid);
  let n = 0;
  for (const c of p.hand) {
    if (VICTORY[c.id] === org) n++;
    if (BAGS[c.id] === org && s.deck.length === 0) n++;
  }
  // Коррозия «съедает» один победный предмет своей организации владельца.
  if (n > 0 && org === p.affiliation && p.hand.some((c) => c.id === 'corrosion')) n--;
  return n;
}

export function isMinority(s: GameState, org: Org): boolean {
  if (s.table.org === null) return false;
  // Карта на столе принадлежит той организации, которой меньше среди игроков.
  return s.table.org === org;
}

// ---------- Журнал ----------

export function addLog(s: GameState, e: Omit<LogEntryInput, 'n' | 'turn'>): void {
  s.log.push({ n: ++s.logSeq, turn: s.turnNumber, ...e } as any);
}
/**
 * Лог подсмотров принадлежностей (включается в лобби): кто чью принадлежность узнал.
 * Пишется только факт, сама принадлежность — никогда.
 * what: affiliation — принадлежность, info — принадлежность и профессия (победа в стычке).
 */
export function addPeek(s: GameState, viewer: PlayerId, target: PlayerId, what: 'affiliation' | 'info'): void {
  if (!s.config.peekLog) return;
  addLog(s, { type: 'peek', viewer, target, what });
}
export function addPrivate(s: GameState, pid: PlayerId, e: Omit<LogEntryInput, 'n' | 'turn'>): void {
  (s.privateLog[pid] ??= []).push({ n: ++s.logSeq, turn: s.turnNumber, ...e } as any);
  // Подражатель (решение 6.5): запоминаем, кто чью принадлежность видел.
  if ((e.type === 'sawAffiliation' || e.type === 'sawInfo') && typeof e.player === 'string' && e.affiliation) {
    learn(s, pid, e.player, e.affiliation as Org);
  }
}

// ---------- Знания о принадлежностях (Подражатель) ----------

export function learn(s: GameState, who: PlayerId, about: string, org: Org): void {
  if (who === about) return;
  ((s.knowledge ??= {})[who] ??= {})[about] = org;
}
export function forget(s: GameState, who: PlayerId, about: string): void {
  if (s.knowledge?.[who]) delete s.knowledge[who][about];
}
type LogEntryInput = { type: string; [k: string]: unknown };

// ---------- Стек и запросы ----------

export function top(s: GameState): Frame {
  return s.stack[s.stack.length - 1];
}
export function push(s: GameState, f: Frame): void {
  s.stack.push(f);
}
export function pop(s: GameState, f: Frame): void {
  check(top(s) === f, 'внутренняя ошибка: снимается не верхний кадр');
  s.stack.pop();
}
export function parentOf(s: GameState, f: Frame): Frame {
  const i = s.stack.indexOf(f);
  return s.stack[i - 1];
}
export function findFrame(s: GameState, t: string): Frame | undefined {
  for (let i = s.stack.length - 1; i >= 0; i--) if (s.stack[i].t === t) return s.stack[i];
  return undefined;
}

export function newTimer(s: GameState, f: Frame): void {
  f.tid = ++s.timerSeq;
}

export function setPrompt(
  s: GameState,
  f: Frame,
  kind: string,
  players: PlayerId[],
  timer: TimerKind,
  pub: Record<string, unknown> = {},
  priv: Record<PlayerId, Record<string, unknown>> = {},
): void {
  if (f.tid === undefined) newTimer(s, f);
  const p: Prompt = { kind, players, timer, timerId: f.tid!, public: pub, private: priv };
  s.prompt = p;
}

export function endGame(s: GameState, winner: Org | null, reason: string, by?: PlayerId): void {
  s.status = 'finished';
  s.result = { winner, reason, by };
  s.prompt = null;
  addLog(s, { type: 'gameOver', winner, reason, by });
}

export function mustAccept(id: string): boolean {
  return MUST_ACCEPT.has(id);
}
export { cardDef };
