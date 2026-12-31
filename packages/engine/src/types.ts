// Базовые типы движка. Движок работает по схеме «состояние + действие → новое состояние».

export type PlayerId = string;
export type Org = 'A' | 'B';
export type Side = 'att' | 'def';
export type Direction = 1 | -1;

/** Экземпляр карты багажа. uid уникален в партии, id — тип карты из cards.json. */
export interface Card {
  uid: string;
  id: string;
}

export interface ProfessionSlot {
  id: string;
  /** Профессия открыта (лицом вверх). */
  revealed: boolean;
  /** Для профессий «раз за игру»: уже применена. */
  used: boolean;
  /**
   * Подражатель, скопировавший профессию id у игрока of (решение 6.5).
   * pending — копия только выбрана и ещё не сыграна: если её не сыграть сразу, слот снова становится Подражателем.
   */
  imitator?: { of: PlayerId; pending?: boolean };
}

export interface Player {
  id: PlayerId;
  name: string;
  characterId: string;
  /** Цвет ника в карточке и журнале (случайный при создании партии). */
  color: string;
  affiliation: Org;
  profession: ProfessionSlot;
  hand: Card[];
}

export type TimerKind = 'turn' | 'tradeResponse' | 'support' | 'reaction' | 'choice';

export interface Prompt {
  /** Тип запроса, по нему клиент рисует интерфейс. */
  kind: string;
  /** Кто сейчас может/должен ответить. */
  players: PlayerId[];
  timer: TimerKind;
  /** Меняется, когда таймер надо запустить заново. */
  timerId: number;
  /** Видно всем. */
  public: Record<string, unknown>;
  /** Видно только конкретному игроку. */
  private: Record<PlayerId, Record<string, unknown>>;
}

export interface LogEntry {
  n: number;
  turn: number;
  type: string;
  [k: string]: unknown;
}

export interface LimboCard {
  card: Card;
  owner: PlayerId;
}

export interface GameResult {
  winner: Org | null;
  reason: string;
  by?: PlayerId;
  /** Кто не вернулся после отключения (партия прервана, решение 6.7). */
  left?: PlayerId[];
}

export interface GameConfig {
  timers: Record<TimerKind, number>;
  /** Действие «Есть чё? (Атака)» включено в лобби. */
  esChe?: boolean;
  /** Лог «кто чьи карты смотрел» включён в лобби (в общий журнал пишутся записи type: 'peek'). */
  peekLog?: boolean;
}

export interface GameState {
  version: 1;
  status: 'playing' | 'finished';
  config: GameConfig;
  rng: number;
  uidSeq: number;
  timerSeq: number;
  logSeq: number;
  handLimit: number;
  /** Игроки в порядке мест за столом. */
  players: Player[];
  /** Закрытая принадлежность на столе (нечётное число игроков). */
  table: { org: Org | null; revealed: boolean };
  magister: PlayerId | null;
  /** Колода багажа, [0] — верхняя карта. */
  deck: Card[];
  /** Колода профессий, [0] — верхняя карта. */
  professionDeck: string[];
  /** Сброс профессий (скрыт от игроков). Когда колода кончается, сброс замешивается в новую колоду. */
  professionDiscard: string[];
  removedCards: Card[];
  removedProfessions: string[];
  /** Карты, временно вне руки: в обмене, сыгранные в стычке и т.п. */
  limbo: LimboCard[];
  direction: Direction;
  turnNumber: number;
  currentPlayer: PlayerId;
  /** Действующая Взятка: кто подкупил и кто подкуплен (держит карту). */
  bribe: { briber: PlayerId; bribed: PlayerId } | null;
  /** Компас заблокирован до начала хода этого игрока с номером хода больше указанного. */
  compassLock: { player: PlayerId; turnNumber: number } | null;
  /** Парламентёр: атаки запрещены до начала/конца следующего хода игрока. */
  parliament: { by: PlayerId; until: 'start' | 'end'; turnNumber: number } | null;
  /**
   * Что каждый игрок достоверно знает о чужих принадлежностях (для Подражателя, решение 6.5).
   * knowledge[кто][о ком] = принадлежность; '#table' — карта на столе.
   */
  knowledge?: Record<PlayerId, Record<string, Org>>;
  stack: Frame[];
  prompt: Prompt | null;
  log: LogEntry[];
  privateLog: Record<PlayerId, LogEntry[]>;
  result: GameResult | null;
}

// Кадры стека описаны в frames/*.ts; здесь — общий вид.
export interface FrameBase {
  t: string;
  tid?: number;
  [k: string]: any;
}
export type Frame = FrameBase;

// ---------- Действия игроков ----------

export type Action =
  | { type: 'ok'; seen?: number }
  | { type: 'pass' }
  | { type: 'endTurn' }
  | { type: 'magister' }
  | { type: 'hammer'; uid: string }
  | {
      type: 'trade';
      partner: PlayerId;
      uid: string;
      /** Дипломат: назвать предмет (id карты). */
      diplomat?: string;
      /** Мародёр: потребовать 2 карты. */
      marauder?: boolean;
    }
  | { type: 'attack'; target: PlayerId; quiet?: boolean }
  | { type: 'declare'; allies: PlayerId[]; items: { holder: PlayerId }[] }
  | { type: 'playProfession'; params?: Record<string, any> }
  | { type: 'playItem'; uid: string; params?: Record<string, any> }
  | { type: 'refuse' }
  | { type: 'respond'; uids: string[] }
  | { type: 'support'; side: Side | 'none' }
  | { type: 'choose'; value: any }
  /** Подражатель: скопировать открытую профессию игрока target и сразу её сыграть. */
  | { type: 'imitate'; target: PlayerId }
  | { type: 'imitateCancel' };

export class EngineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineError';
  }
}
