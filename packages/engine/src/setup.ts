import { CHARACTER_COUNT, LUGGAGE, PROFESSIONS, REMOVED_AT_3 } from './data';
import { addPrivate, pick, shuffle } from './state';
import { Card, GameConfig, GameState, Org, Player, PlayerId, TimerKind } from './types';
import { advance } from './engine';

/** Сколько секунд даётся на просмотр багажа по Грамоте и Шпиону; на это время партия стоит. */
export const PEEK_SECONDS = 60;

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
  /** Отладочная раздача: что задано — кладётся как есть, остальное раздаётся случайно. */
  rig?: Rig;
  /** Включено ли действие «Есть чё? (Атака)». */
  esChe?: boolean;
  /** Вести лог «кто чьи карты смотрел». */
  peekLog?: boolean;
}

/** Отладочная раздача для одного игрока. */
export interface RigPlayer {
  profession?: string;
  affiliation?: Org;
  /** Карты багажа на руке. Меньше двух — добирается случайными до двух. */
  hand?: string[];
}

/** Отладочная раздача (только для проверки ситуаций, в обычной партии не используется). */
export interface Rig {
  players?: Record<PlayerId, RigPlayer>;
  /** Карта принадлежности на столе (только при нечётном числе игроков). */
  tableOrg?: Org;
  /** Карты сверху колоды багажа, по порядку: первая вытягивается первой. */
  deckTop?: string[];
}

export function characterIds(): string[] {
  return Array.from({ length: CHARACTER_COUNT }, (_, i) => `char_${i + 1}`);
}

export const NICK_COLORS = ['#ff6b6b', '#ffa94d', '#ffd43b', '#69db7c', '#38d9a9', '#4dabf7', '#9775fa', '#f783ac'];

export function createGame(opts: NewGameOptions): GameState {
  const n = opts.players.length;
  if (n < 3 || n > 8) throw new Error('Игроков должно быть от 3 до 8');
  const config: GameConfig = { timers: { ...DEFAULT_TIMERS, ...(opts.timers ?? {}) }, esChe: !!opts.esChe, peekLog: !!opts.peekLog };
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
    professionDiscard: [],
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
  // Цвета ников: яркие, хорошо читаются на тёмном фоне, ни одного чёрного.
  const colors = shuffle(s, [...NICK_COLORS]);

  // 3. Профессии (25 карт, включая Подражателя — решение 6.5).
  const rig = opts.rig;
  const rp = (id: PlayerId): RigPlayer => rig?.players?.[id] ?? {};
  if (rig?.players) {
    for (const id of Object.keys(rig.players)) {
      if (!seats.some((p) => p.id === id)) throw new Error(`Отладочная раздача: нет игрока ${id}`);
    }
  }
  const wantProf = seats.map((p) => rp(p.id).profession).filter((x): x is string => !!x);
  for (const id of wantProf) {
    if (!PROFESSIONS.some((p) => p.id === id)) throw new Error(`Отладочная раздача: нет профессии ${id}`);
  }
  if (new Set(wantProf).size !== wantProf.length) throw new Error('Отладочная раздача: одна профессия выбрана дважды');
  const profs = shuffle(s, PROFESSIONS.map((p) => p.id).filter((id) => !wantProf.includes(id)));

  // 4. Принадлежности.
  const k = AFFILIATIONS_BY_COUNT[n];
  const affPool: Org[] = [...Array(k).fill('A'), ...Array(k).fill('B')];
  const takeAff = (o: Org, who: string) => {
    const i = affPool.indexOf(o);
    if (i < 0) throw new Error(`Отладочная раздача: карт принадлежности «${o}» в игре только ${k} (${who})`);
    affPool.splice(i, 1);
  };
  for (const sp of seats) {
    const o = rp(sp.id).affiliation;
    if (o) takeAff(o, sp.name);
  }
  if (rig?.tableOrg) {
    if (n % 2 === 0) throw new Error('Отладочная раздача: при чётном числе игроков на столе нет карты принадлежности');
    takeAff(rig.tableOrg, 'стол');
  }
  const affs: Org[] = shuffle(s, affPool);

  for (const sp of seats) {
    const p: Player = {
      id: sp.id,
      name: sp.name,
      characterId: sp.characterId ?? free.pop()!,
      color: colors.pop()!,
      affiliation: rp(sp.id).affiliation ?? affs.pop()!,
      profession: { id: rp(sp.id).profession ?? profs.pop()!, revealed: false, used: false },
      hand: [],
    };
    s.players.push(p);
    s.privateLog[p.id] = [];
  }
  s.professionDeck = profs;
  if (rig?.tableOrg) s.table.org = rig.tableOrg;
  else if (affs.length > 0) s.table.org = affs.pop()!; // нечётное число: одна карта на столе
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
  if (rig) dealRigged(s, rig, cards, n);
  else {
    const bags = cards.filter((c) => c.id === 'bag_a' || c.id === 'bag_b');
    const rest = shuffle(s, cards.filter((c) => c.id !== 'bag_a' && c.id !== 'bag_b'));
    const dealPile = shuffle(s, [...rest.splice(0, 2 * n - 2), ...bags]);
    for (const p of s.players) p.hand.push(dealPile.pop()!, dealPile.pop()!);
    s.deck = rest;
  }

  for (const p of s.players) {
    addPrivate(s, p.id, {
      type: 'setup',
      affiliation: p.affiliation,
      profession: p.profession.id,
      hand: p.hand.map((c) => c.id),
    });
  }

  // 6. Первый ход.
  if (opts.firstPlayer && !s.players.some((p) => p.id === opts.firstPlayer)) throw new Error('Первый игрок не за столом');
  const first = opts.firstPlayer ?? pick(s, s.players).id;
  s.currentPlayer = first;
  s.stack.push({ t: 'turn', player: first, step: 'begin' });
  advance(s);
  return s;
}

/**
 * Отладочный багаж: заданные карты — на руки и сверху колоды, остальным игрокам
 * добираются случайные до двух карт. Не заданные Сумки, как и в обычной раздаче,
 * идут на руки в первую очередь; если свободных мест на руках нет — в колоду.
 */
function dealRigged(s: GameState, rig: Rig, cards: Card[], n: number): void {
  const pool = [...cards];
  const take = (id: string): Card => {
    const i = pool.findIndex((c) => c.id === id);
    if (i < 0) {
      if (!LUGGAGE.some((d) => d.id === id)) throw new Error(`Отладочная раздача: нет карты ${id}`);
      if (n === 3 && REMOVED_AT_3.has(id)) throw new Error(`Отладочная раздача: карта ${id} убрана из игры при 3 игроках`);
      throw new Error(`Отладочная раздача: карта ${id} выбрана больше раз, чем есть в колоде`);
    }
    return pool.splice(i, 1)[0];
  };
  for (const p of s.players) for (const id of rig.players?.[p.id]?.hand ?? []) p.hand.push(take(id));
  const top = (rig.deckTop ?? []).map(take);
  const free = s.players.reduce((a, p) => a + Math.max(0, 2 - p.hand.length), 0);
  const bags = pool.filter((c) => c.id === 'bag_a' || c.id === 'bag_b');
  const rest = shuffle(s, pool.filter((c) => c.id !== 'bag_a' && c.id !== 'bag_b'));
  const dealBags = bags.slice(0, free);
  const dealPile = shuffle(s, [...rest.splice(0, free - dealBags.length), ...dealBags]);
  for (const p of s.players) while (p.hand.length < 2) p.hand.push(dealPile.pop()!);
  s.deck = [...top, ...shuffle(s, [...rest, ...bags.slice(free)])];
}
