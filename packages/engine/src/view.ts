// Что видит конкретный игрок. Только это уходит на клиент.
import { findFrame } from './state';
import { totals as combatTotals } from './frames/combat';
import { GameState, PlayerId } from './types';

export interface PlayerView {
  /** Для зрителя — пустая строка. */
  you: PlayerId;
  /** Вид зрителя: только открытая информация, без своей руки. */
  spectator: boolean;
  status: GameState['status'];
  result: GameState['result'];
  handLimit: number;
  direction: 1 | -1;
  turnNumber: number;
  currentPlayer: PlayerId;
  /** У зрителя null. */
  me: {
    hand: { uid: string; id: string }[];
    affiliation: string;
    profession: { id: string; revealed: boolean; used: boolean; imitator?: { of: PlayerId; pending?: boolean } };
    isMagister: boolean;
    bribe: { role: 'briber' | 'bribed'; other: PlayerId } | null;
  } | null;
  players: {
    id: PlayerId;
    name: string;
    characterId: string;
    color: string;
    handCount: number;
    profession: string | null;
    professionRevealed: boolean;
    /** Открытая профессия — копия Подражателя, скопированная у этого игрока. */
    imitatorOf?: PlayerId;
    isMagister: boolean;
    /** Только после конца партии. */
    affiliation?: string;
    hand?: string[];
  }[];
  table: { hasCard: boolean; revealed: boolean; org: string | null };
  /** Кто сыграл Молот (он лежит на столе лицом вверх, под ним уничтоженный предмет рубашкой вверх). Сам предмет не раскрывается. */
  hammer: PlayerId | null;
  deckCount: number;
  professionDeckCount: number;
  parliament: boolean;
  compassLocked: boolean;
  combat: Record<string, unknown> | null;
  trade: { offerer: PlayerId; partner: PlayerId; step: string; /** Учёный или Перекупщик, вступивший в обмен. */ third: PlayerId | null } | null;
  prompt: {
    kind: string;
    players: PlayerId[];
    mine: boolean;
    timer: string;
    timerId: number;
    public: Record<string, unknown>;
    private: Record<string, unknown> | null;
  } | null;
  log: GameState['log'];
  privateLog: GameState['log'];
}

export function getPlayerView(s: GameState, pid: PlayerId): PlayerView {
  if (!s.players.some((p) => p.id === pid)) throw new Error('Нет такого игрока');
  return buildView(s, pid);
}

/** Вид зрителя: то же, что видит любой игрок о чужих местах, без своей руки и личных сведений. */
export function getSpectatorView(s: GameState): PlayerView {
  return buildView(s, null);
}

function buildView(s: GameState, pid: PlayerId | null): PlayerView {
  const me = pid === null ? null : s.players.find((p) => p.id === pid)!;
  const over = s.status === 'finished';
  const combat = findFrame(s, 'combat');
  const trade = findFrame(s, 'trade');
  let bribe: NonNullable<PlayerView['me']>['bribe'] = null;
  if (pid !== null && s.bribe?.briber === pid) bribe = { role: 'briber', other: s.bribe.bribed };
  if (pid !== null && s.bribe?.bribed === pid) bribe = { role: 'bribed', other: s.bribe.briber };
  return {
    you: pid ?? '',
    spectator: pid === null,
    status: s.status,
    result: s.result,
    handLimit: s.handLimit,
    direction: s.direction,
    turnNumber: s.turnNumber,
    currentPlayer: s.currentPlayer,
    me: me
      ? {
          hand: me.hand.map((c) => ({ uid: c.uid, id: c.id })),
          affiliation: me.affiliation,
          profession: { ...me.profession },
          isMagister: s.magister === pid,
          bribe,
        }
      : null,
    players: s.players.map((p) => ({
      id: p.id,
      name: p.name,
      characterId: p.characterId,
      color: p.color,
      handCount: p.hand.length,
      profession: p.profession.revealed || over ? p.profession.id : null,
      professionRevealed: p.profession.revealed,
      ...(p.profession.imitator && !p.profession.imitator.pending && (p.profession.revealed || over) ? { imitatorOf: p.profession.imitator.of } : {}),
      isMagister: s.magister === p.id,
      ...(over ? { affiliation: p.affiliation, hand: p.hand.map((c) => c.id) } : {}),
    })),
    table: {
      hasCard: s.table.org !== null,
      revealed: s.table.revealed || over,
      org: s.table.revealed || over ? s.table.org : null,
    },
    hammer: (s.log.find((e: any) => e.type === 'hammer') as any)?.player ?? null,
    deckCount: s.deck.length,
    professionDeckCount: s.professionDeck.length,
    parliament: s.parliament !== null,
    compassLocked: s.compassLock !== null,
    combat: combat
      ? {
          attacker: combat.att,
          defender: combat.def,
          step: combat.step,
          supporters: combat.supporters,
          removed: combat.removed,
          played: combat.entries.map((e: any) => ({ eid: e.eid, owner: e.owner, id: e.id, side: e.side })),
          totals: combatTotals(s, combat),
          forcedWinner: combat.forced,
        }
      : null,
    trade: trade ? { offerer: trade.offerer, partner: trade.partner, step: trade.step, third: trade.reseller?.player ?? trade.scientist?.player ?? null } : null,
    prompt: s.prompt
      ? {
          kind: s.prompt.kind,
          players: s.prompt.players,
          mine: pid !== null && s.prompt.players.includes(pid),
          timer: s.prompt.timer,
          timerId: s.prompt.timerId,
          public: s.prompt.public,
          private: pid !== null ? s.prompt.private[pid] ?? null : null,
        }
      : null,
    log: s.log,
    privateLog: pid !== null ? s.privateLog[pid] ?? [] : [],
  };
}
