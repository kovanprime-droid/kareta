import { CHARACTER_COUNT, LUGGAGE, PROFESSIONS, REMOVED_AT_3 } from './data';
import { addPrivate, pick, shuffle } from './state';
import { Card, GameConfig, GameState, Org, Player, PlayerId, TimerKind } from './types';
import { advance } from './engine';

export const DEFAULT_TIMERS: Record<TimerKind, number> = {
  turn: 90,
  tradeResponse: 30,
  support: 20,
  reaction: 15,
  choice: 60, // решение 7.8
};

/** Принадлежности в игре по числу игроков (спецификация, раздел 2). */
export const AFFILIATIONS_BY_COUNT: Record<number, number> = { 3: 2, 4: 2, 5: 3, 6: 3, 7: 4, 8: 4 };

export interface NewGameOptions {
  /** Игроки в порядке мест. Если shuffleSeats не false, места перемешиваются. */
  players: { id: PlayerId; name: string; characterId?: string }[];
  seed: number;
  /** false — сохранить порядок мест (следующая партия в той же комнате). */
  shuffleSeats?: boolean;
  /** Кто ходит первым. По умолчанию — случайный игрок. */
  firstPlayer?: PlayerId;
  timers?: Partial<Record<TimerKind, number>>;
}

export function characterIds(): string[] {
  return Array.from({ length: CHARACTER_COUNT }, (_, i) => `char_${i + 1}`);
}

export function createGame(opts: NewGameOptions): GameState {
  const n = opts.players.length;
  if (n < 3 || n > 8) throw new Error('Игроков должно быть от 3 до 8');
  const config: GameConfig = { timers: { ...DEFAULT_TIMERS, ...(opts.timers ?? {}) } };
  const s: GameState = {
    version: 1,
    status: 'playing',
    config,
    rng: opts.seed | 0,
    uidSeq: 0,
    timerSeq: 0,
    logSeq: 0,
    handLimit: Math.ceil(36 / n),
    players: [],
    table: { org: null, revealed: false },
    magister: null,
    deck: [],
    professionDeck: [],
    removedCards: [],
    removedProfessions: [],
    limbo: [],
    direction: 1,
    turnNumber: 0,
    currentPlayer: '',
    bribe: null,
    compassLock: null,
    parliament: null,
    stack: [],
    prompt: null,
    log: [],
    privateLog: {},
    result: null,
  };

  // 1. Места.
  const seats = [...opts.players];
  if (opts.shuffleSeats !== false) shuffle(s, seats);

  // 2. Персонажи: выбранные в лобби, остальным — случайные свободные.
  const taken = new Set(seats.map((p) => p.characterId).filter(Boolean));
  const free = shuffle(s, characterIds().filter((c) => !taken.has(c)));

  // 3. Профессии (Подражатель исключён, решение 6.5 — его нет в cards.json).
  const profs = shuffle(s, PROFESSIONS.map((p) => p.id));

  // 4. Принадлежности.
  const k = AFFILIATIONS_BY_COUNT[n];
  const affs: Org[] = shuffle(s, [...Array(k).fill('A'), ...Array(k).fill('B')]);

  for (const sp of seats) {
    const p: Player = {
      id: sp.id,
      name: sp.name,
      characterId: sp.characterId ?? free.pop()!,
      affiliation: affs.pop()!,
      profession: { id: profs.pop()!, revealed: false, used: false },
      hand: [],
    };
    s.players.push(p);
    s.privateLog[p.id] = [];
  }
  s.professionDeck = profs;
  if (affs.length > 0) s.table.org = affs.pop()!; // нечётное число: одна карта на столе
  if (affs.length !== 0) throw new Error('внутренняя ошибка раздачи принадлежностей');

  // 5. Багаж.
  let cards: Card[] = [];
  for (const def of LUGGAGE) {
    for (let i = 0; i < def.count; i++) cards.push({ uid: `c${++s.uidSeq}`, id: def.id });
  }
  if (n === 3) {
    for (const c of cards.filter((c) => REMOVED_AT_3.has(c.id))) s.removedCards.push(c);
    cards = cards.filter((c) => !REMOVED_AT_3.has(c.id));
  }
  const bags = cards.filter((c) => c.id === 'bag_a' || c.id === 'bag_b');
  const rest = shuffle(s, cards.filter((c) => c.id !== 'bag_a' && c.id !== 'bag_b'));
  const dealPile = shuffle(s, [...rest.splice(0, 2 * n - 2), ...bags]);
  for (const p of s.players) p.hand.push(dealPile.pop()!, dealPile.pop()!);
  s.deck = rest;

  for (const p of s.players) {
    addPrivate(s, p.id, {
      type: 'setup',
      affiliation: p.affiliation,
      profession: p.profession.id,
      hand: p.hand.map((c) => c.id),
    });
  }

  // 6. Первый ход.
  const first = opts.firstPlayer ?? pick(s, s.players).id;
  s.currentPlayer = first;
  s.stack.push({ t: 'turn', player: first, step: 'begin' });
  advance(s);
  return s;
}
