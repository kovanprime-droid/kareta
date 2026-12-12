// Построение заданных ситуаций для тестов.
import { expect } from 'vitest';
import { LUGGAGE, PROFESSIONS } from '../src/data';
import { advance, applyAction } from '../src/engine';
import { createGame } from '../src/setup';
import { Action, Card, GameState, Org, PlayerId } from '../src/types';

export interface PlayerSpec {
  hand?: string[];
  prof?: string;
  aff?: Org;
  revealed?: boolean;
}
export interface ScenarioSpec {
  players: PlayerSpec[];
  /** Верх колоды багажа (первая — верхняя). */
  deck?: string[];
  /** true — в колоде только deck, остальные карты убраны из игры. По умолчанию остаток идёт под низ колоды. */
  deckExact?: boolean;
  /** Верх колоды профессий. */
  profDeck?: string[];
  table?: Org | null;
  current?: number;
  magister?: number;
  seed?: number;
}

export const P = (i: number) => `p${i}`;

/** Состояние, где у игроков ровно указанные карты. Ход у current (по умолчанию p0), шаг «начало хода». */
export function scenario(spec: ScenarioSpec): GameState {
  const n = spec.players.length;
  const s = createGame({
    players: spec.players.map((_, i) => ({ id: P(i), name: `Игрок ${i}` })),
    seed: spec.seed ?? 1,
    shuffleSeats: false,
    firstPlayer: P(spec.current ?? 0),
  });
  // Все карты багажа заново.
  const pool: Card[] = [];
  let seq = 0;
  for (const d of LUGGAGE) for (let i = 0; i < d.count; i++) pool.push({ uid: `c${++seq}`, id: d.id });
  const takeCard = (id: string): Card => {
    const i = pool.findIndex((c) => c.id === id);
    if (i < 0) throw new Error(`В сценарии слишком много карт ${id}`);
    return pool.splice(i, 1)[0];
  };
  const profPool = PROFESSIONS.map((p) => p.id);
  const takeProf = (id: string) => {
    const i = profPool.indexOf(id);
    if (i < 0) throw new Error(`Профессия ${id} уже занята`);
    profPool.splice(i, 1);
    return id;
  };
  spec.players.forEach((ps, i) => {
    const p = s.players[i];
    p.hand = (ps.hand ?? []).map(takeCard);
    if (ps.aff) p.affiliation = ps.aff;
  });
  // Профессии: указанные, остальным — свободные (не из profDeck).
  spec.players.forEach((ps, i) => {
    if (ps.prof) s.players[i].profession = { id: takeProf(ps.prof), revealed: !!ps.revealed, used: false };
  });
  const deckTop = (spec.profDeck ?? []).map(takeProf);
  const boring = ['spy', 'thief', 'unemployed', 'bureaucrat', 'strategist', 'clairvoyant', 'parliamentarian', 'revolutionary', 'philosopher', 'thug', 'grand_master', 'bodyguard'];
  spec.players.forEach((ps, i) => {
    if (!ps.prof) {
      const free = boring.find((b) => profPool.includes(b)) ?? profPool[0];
      s.players[i].profession = { id: takeProf(free), revealed: false, used: false };
    }
  });
  s.professionDeck = [...deckTop, ...profPool];
  s.removedProfessions = [];
  s.professionDiscard = [];
  s.deck = (spec.deck ?? []).map(takeCard);
  s.removedCards = [];
  if (spec.deckExact) s.removedCards.push(...pool);
  else s.deck.push(...pool);
  // Принадлежности: если не заданы — чередуем A/B и уравниваем картой на столе.
  if (spec.table !== undefined) s.table = { org: spec.table, revealed: false };
  const unspecified = spec.players.every((p) => !p.aff);
  if (unspecified) s.players.forEach((p, i) => (p.affiliation = i % 2 === 0 ? 'A' : 'B'));
  if (n % 2 === 1 && spec.table === undefined) {
    const a = s.players.filter((p) => p.affiliation === 'A').length;
    s.table = { org: a < n - a ? 'A' : 'B', revealed: false };
  }
  if (n % 2 === 0 && spec.table === undefined) s.table = { org: null, revealed: false };
  s.magister = spec.magister !== undefined ? P(spec.magister) : null;
  s.uidSeq = 100;
  s.log = [];
  s.privateLog = Object.fromEntries(s.players.map((p) => [p.id, []]));
  s.turnNumber = 0;
  s.stack = [{ t: 'turn', player: P(spec.current ?? 0), step: 'begin' }];
  s.prompt = null;
  advance(s);
  return s;
}

export function uid(s: GameState, pid: PlayerId, id: string, nth = 0): string {
  const cs = s.players.find((p) => p.id === pid)!.hand.filter((c) => c.id === id);
  if (!cs[nth]) throw new Error(`У ${pid} нет карты ${id}`);
  return cs[nth].uid;
}

export function act(s: GameState, pid: PlayerId, a: Action): GameState {
  const r = applyAction(s, pid, a);
  if (!r.ok) throw new Error(`Действие ${JSON.stringify(a)} игрока ${pid} отклонено: ${r.error} (запрос ${s.prompt?.kind})`);
  return r.state;
}

export function reject(s: GameState, pid: PlayerId, a: Action, msgPart?: string): void {
  const r = applyAction(s, pid, a);
  expect(r.ok, `ожидали отказ для ${JSON.stringify(a)}`).toBe(false);
  if (msgPart) expect(r.error).toContain(msgPart);
}

/** Все, кого ждёт окно реакции, жмут «Ок». */
export function okAll(s: GameState): GameState {
  const kind = s.prompt?.kind;
  const tid = s.prompt?.timerId;
  while (s.prompt && s.prompt.kind === 'window' && s.prompt.kind === kind && s.prompt.timerId === tid) {
    s = act(s, s.prompt.players[0], { type: 'ok' });
  }
  return s;
}

/** Закрывать окна, пока не появится запрос другого типа. */
export function okWindows(s: GameState): GameState {
  while (s.prompt && s.prompt.kind === 'window') s = act(s, s.prompt.players[0], { type: 'ok' });
  return s;
}

export function hand(s: GameState, pid: PlayerId): string[] {
  return s.players.find((p) => p.id === pid)!.hand.map((c) => c.id).sort();
}
export function pl(s: GameState, pid: PlayerId) {
  return s.players.find((p) => p.id === pid)!;
}
export function lastLog(s: GameState, type: string) {
  return [...s.log].reverse().find((e) => e.type === type);
}
export function priv(s: GameState, pid: PlayerId, type: string) {
  return [...(s.privateLog[pid] ?? [])].reverse().find((e) => e.type === type);
}

/** Атака: все в очереди поддержки выбирают по списку (по умолчанию «не участвую»). */
export function attack(s: GameState, att: PlayerId, def: PlayerId, support: Record<PlayerId, 'att' | 'def' | 'none'> = {}): GameState {
  s = declareAttack(s, att, def);
  while (s.prompt?.kind === 'support') {
    const who = s.prompt.players[0];
    s = act(s, who, { type: 'support', side: support[who] ?? 'none' });
  }
  return s;
}

/** Объявить атаку и пропустить запрос «Священник защищающегося». */
export function declareAttack(s: GameState, att: PlayerId, def: PlayerId): GameState {
  s = act(s, att, { type: 'attack', target: def });
  if (s.prompt?.kind === 'defenderPriest') s = act(s, def, { type: 'ok' });
  return s;
}
