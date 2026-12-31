// Бот: играет за одно место, видит только PlayerView своего игрока (то же, что видел бы человек),
// отвечает теми же действиями, что и люди. Никакой скрытой информации о чужих руках и командах.
import { BAGS, LUGGAGE, MUST_ACCEPT, profDef, TRADE_EFFECT, VICTORY } from '../data';
import type { Action, LogEntry, Org, PlayerId } from '../types';
import type { PlayerView } from '../view';
import { Beliefs, other } from './beliefs';
import { ItemTracker } from './items';

export interface BotOptions {
  /** Для детерминированных прогонов. */
  seed?: number;
  /** Насколько бот должен быть уверен в победе, чтобы объявить её (0..1). */
  declareConfidence?: number;
}

/** Сила свидетельств «эти двое в одной команде». >1 — за, <1 — против. */
export const EV: Record<string, number> = {
  support: 2.4,
  supportAgainst: 0.5,
  // Автор (партия 47): поддержавший ещё никого не смотрел — слабый сигнал.
  supportBlind: 1.25,
  supportAgainstBlind: 0.85,
  attack: 0.8, // Автор: в начале все нападают на всех ради ничьей — атака мало что говорит
  tradeOffer: 1.05,
  // Обмен состоялся между двумя другими игроками (обе стороны согласились).
  tradeDone: 1.15,
  // Видно, что X отдал Сумку Y: Сумку отдают союзнику (автор).
  bagSeen: 1.8,
  // Автор (партия 28): один из пары смотрел другого, и они меняются Сумкой — 1–2 обмена достаточно.
  bagAfterSeen: 6,
  // Автор: обмен начали с предложения Сумки — почти 100% союз.
  bagOffered: 12,
  // Автор (партия 28): отказ от Монокля в начале, «от неизвестно кого», — нормален.
  monocleRefusedEarly: 0.7,
  // Автор: отказ в обмене — не показатель (хороший обмен примут и от противника).
  tradeRefused: 1,
  monocleRefused: 0.03,
  badAnswer: 0.85,
  // Прогоны показали: выбор карты для передачи — шумный сигнал (часто его диктуют правила), поэтому слабый.
  gaveMyItem: 1.3,
  gaveEnemyItem: 1,
  gaveBad: 1,
  gaveBribe: 1,
  netTarget: 0.4,
  hypnoTarget: 0.5,
  leaderTarget: 0.6,
  rum: 0.6,
  thief: 0.7,
  bureaucrat: 0.7,
  poisonFor: 4,
  poisonAgainst: 0.3,
  doctorFor: 2,
  priestFor: 1.8,
  quietFullFor: 1.3,
};

/** Насколько осторожно считать вероятности при объявлении победы. */
export let DECLARE_TEMPER = 0.35;
export function setDeclareTemper(x: number): void {
  DECLARE_TEMPER = x;
}

/** Называть ли при объявлении предметы, виденные у союзников. */
const ALLY_ITEMS = false;

const TRIO = new Set(['priest', 'doctor', 'poison_mixer']);
const BAD = new Set(['black_pearl', 'corrosion', 'shackles', 'contract', 'broken_mirror']);
const RETURNS = new Set(['rum', 'weather_vane', 'shotgun', 'net']);
const POLITE_ASK = new Set(['monocle', 'privilege', 'hammer', 'compass', 'mirror', 'brick']);
const LOOT_MINOR = new Set(['coat', 'compass', 'casket']);
const LOOT_COMBAT = new Set(['dagger', 'gloves', 'poison_ring', 'shotgun', 'weather_vane', 'rum', 'net']);
const SUPPORT_ITEMS = new Set(['throwing_knives', 'net', 'whip']);
const COMBAT_ITEMS = new Set(['shotgun', 'weather_vane', 'net', 'rum', 'poison_ring', 'dagger', 'gloves', 'whip', 'throwing_knives']);
const OWN_TURN = new Set(['unemployed', 'bureaucrat', 'thief', 'parliamentarian', 'clairvoyant', 'revolutionary', 'strategist', 'philosopher', 'spy']);
/** Насколько профессия полезна в руках (для Безработного, Талмуда и т.п.). */
const PROF_RANK: Record<string, number> = {
  poison_mixer: 9,
  doctor: 8, // Великая троица: Священник, Врач, Знаток ядов (автор)
  spy: 8,
  thug: 6,
  grand_master: 6,
  bodyguard: 5,
  duelist: 6,
  hypnotist: 6,
  leader: 5,
  illusionist: 5,
  priest: 8,
  thief: 6,
  clairvoyant: 5,
  revolutionary: 4,
  diplomat: 6,
  marauder: 4,
  reseller: 4,
  scientist: 4,
  insurer: 4,
  bureaucrat: 3,
  parliamentarian: 3,
  unemployed: 3,
  strategist: 2,
  philosopher: 1,
  imitator: 3,
};

function makeRng(seed: number) {
  let x = seed | 0;
  return () => {
    x = (x + 0x6d2b79f5) | 0;
    let t = Math.imul(x ^ (x >>> 15), x | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Card = { uid: string; id: string };

export class Bot {
  readonly id: PlayerId;
  private opts: Required<BotOptions>;
  private rng: () => number;
  private b: Beliefs | null = null;
  private items = new ItemTracker();
  private lastN = 0;
  /** Профессии, которые бот знает у других (видел при победе в стычке). */
  private profKnown = new Map<PlayerId, string>();
  /** Отложенный эффект Стратега/Философа (ждём, не отменит ли Ром). */
  private pendingProf: { id: string; player: PlayerId; target?: PlayerId } | null = null;
  /** Текущая стычка (по общему журналу). */
  private combat: { att: PlayerId; def: PlayerId; totals?: { att: number; def: number }; sup?: Map<PlayerId, string> } | null = null;
  /** Автор (партия 70): чужая Взятка — кто, вероятно, кого подкупил (по переходам карт на выбор). */
  private bribeGuess: { briber: PlayerId; bribed: PlayerId; p: number } | null = null;
  /** Кого подкупил я (до отработки долга). */
  private myBribed: PlayerId | null = null;
  /** Текущий обмен (по общему журналу). */
  private trade: { from: PlayerId; to: PlayerId } | null = null;
  /** Что бот отдаёт в текущем обмене. */
  private myTradeCard: { id: string; partner: PlayerId } | null = null;
  /** Что бот видел в колоде (Провидец). */
  private deckSeen: string[] | null = null;
  /** Сколько раз кто отказал боту в обмене. */
  private refusals = new Map<PlayerId, number>();
  /** Карты, которые могут лежать в колоде, когда её состав известен (после того как она опустела); иначе null. */
  private deckPool: string[] | null = null;
  private pendingReturns: string[] = [];
  private monocleRefused = new Set<PlayerId>();
  /** Кому бот уже показал себя союзником (поддержал, отдал Сумку или свой предмет). */
  private shownTo = new Set<PlayerId>();
  /** Кто смотрел кого (принадлежность или руку): Монокль, Шпион, Грамота, победа в стычке. */
  private looked = new Set<string>();
  private lastOffer: { from: PlayerId; to: PlayerId } | null = null;
  /** Чтобы не повторять одно и то же: кому что предлагал. */
  private offered = new Map<string, number>();
  private lastAttackTurn = new Map<PlayerId, number>();
  /** Кто чью принадлежность мог видеть (Шпион, Монокль, информация после победы, лог подсмотров). */
  private seen = new Map<PlayerId, Set<PlayerId>>();
  private markSeen(a: PlayerId, b: PlayerId): void {
    this.looked.add(a + '|' + b);
    if (!this.seen.has(a)) this.seen.set(a, new Set());
    this.seen.get(a)!.add(b);
  }
  private hasSeen(a: PlayerId, b: PlayerId): boolean {
    return !!this.seen.get(a)?.has(b);
  }
  private hands = new Map<PlayerId, number>();
  /** Кто уже сыграл свою профессию «раз за игру». */
  private usedProf = new Set<PlayerId>();
  /** Когда бот последний раз видел руку игрока (Грамота и т.п.). */
  private sawHandAt = new Map<PlayerId, number>();
  /** Кому бот проиграл, нападая, и с какой своей прибавкой. */
  private lostTo = new Map<PlayerId, { turn: number; boost: number }>();
  /** От кого и на каком ходу пришла карта (по id), чтобы не гонять её туда-обратно. */
  private gotFrom = new Map<string, { from: PlayerId; turn: number }>();
  /** Победы игроков в стычках, где они атаковали: номера ходов (автор, партия 64: Кандалы сильному атакующему). */
  private attackWins = new Map<PlayerId, number[]>();
  /** Кандалы мне отдал союзник-атакующий: держу их у себя, ему не возвращаю (автор, партия 64). */
  private shacklesFor: PlayerId | null = null;
  private view: PlayerView | null = null;

  constructor(id: PlayerId, opts: BotOptions = {}) {
    this.id = id;
    this.opts = { seed: opts.seed ?? 1, declareConfidence: opts.declareConfidence ?? 0.9 };
    this.rng = makeRng(this.opts.seed);
  }

  // ---------------------------------------------------------------- наблюдение

  private observe(v: PlayerView): void {
    if (!v.me) return;
    this.view = v;
    const ids = v.players.map((p) => p.id);
    if (!this.b) this.b = new Beliefs(ids, this.id, v.me.affiliation as Org);
    for (const p of v.players) this.hands.set(p.id, p.handCount);
    const entries = [...v.log, ...v.privateLog].filter((e) => e.n > this.lastN).sort((a, b) => a.n - b.n);
    for (const e of entries) {
      this.resolvePending(e);
      this.onEntry(e, v);
      this.lastN = Math.max(this.lastN, e.n);
    }
    // Окно Рома закрылось без отмены — эффект состоялся.
    const pr = v.prompt;
    if (this.pendingProf && !(pr && pr.kind === 'window' && (pr.public as any).window === 'rum')) this.applyPending(v);
    // Своя принадлежность могла смениться (Стратег/Философ) — сверяемся.
    if (this.b.myOrg !== v.me.affiliation) this.b.reset(v.me.affiliation as Org);
    // Колода опустела — дальше её состав известен: туда попадают только сыгранные разовые предметы.
    if (v.deckCount === 0) this.deckPool = [];
    else if (this.deckPool && v.deckCount > this.deckPool.length) this.deckPool = null;
    if (v.table.revealed && v.table.org) this.b.knowTable(v.table.org as Org);
  }

  private resolvePending(e: LogEntry): void {
    if (!this.pendingProf) return;
    if (e.type === 'rum' && e.target === this.pendingProf.player && e.cancels === this.pendingProf.id) {
      this.pendingProf = null;
    }
  }

  private applyPending(v: PlayerView): void {
    const pp = this.pendingProf!;
    this.pendingProf = null;
    if (pp.id === 'strategist' && pp.target) {
      const involved = pp.player === this.id || pp.target === this.id;
      if (!involved) this.b!.swap(pp.player, pp.target);
    }
    void v;
  }

  private onEntry(e: LogEntry, v: PlayerView): void {
    const b = this.b!;
    const me = this.id;
    const P = (x: unknown) => x as PlayerId;
    switch (e.type) {
      // ---------- общий журнал
      case 'attack':
        this.combat = { att: P(e.attacker), def: P(e.defender) };
        // Тихая атака («Есть чё?») того, кто не видел принадлежность защищающегося, — не улика:
        // так набирают карты на ничьих, пока состав неясен (автор, партия 17).
        if (!(e.quiet && !this.hasSeen(P(e.attacker), P(e.defender)))) b.sameTeam(P(e.attacker), P(e.defender), EV.attack);
        this.lastAttackTurn.set(P(e.attacker), e.turn);
        break;
      case 'combatTotals':
        if (this.combat) this.combat.totals = { att: e.att as number, def: e.def as number };
        break;
      case 'combatResult':
        // Проиграл, нападая, — запоминаем: на этого игрока без нового преимущества не идём (автор).
        if (e.winner && e.winner === e.attacker) {
          const w = P(e.attacker);
          this.attackWins.set(w, [...(this.attackWins.get(w) ?? []), e.turn as number]);
        }
        if (e.attacker === me && e.winner !== me) this.lostTo.set(P(e.defender), { turn: e.turn as number, boost: this.view ? this.myBoost('att', this.view) : 0 });
        break;
      case 'combatEnd': {
        // Подкупленный выступил в стычке подкупившего — долг закрыт (или подкупа не было).
        const g = this.bribeGuess;
        const c = this.combat;
        if (g && c && (c.att === g.briber || c.def === g.briber) && c.sup?.has(g.bribed)) this.bribeGuess = null;
        this.combat = null;
        // Разовые боевые предметы стычки ушли в колоду (автор: в пустой колоде лежат известные карты).
        if (this.deckPool) this.deckPool.push(...this.pendingReturns);
        this.pendingReturns = [];
        break;
      }
      case 'drew': {
        // Я взял карту из колоды известного состава — её там больше нет.
        const i = this.deckPool ? this.deckPool.indexOf(e.card as string) : -1;
        if (i >= 0) this.deckPool!.splice(i, 1);
        break;
      }
      case 'tieDraw':
      case 'emptyHandDraw':
        this.drewFromDeck(P(e.player));
        break;
      case 'support': {
        const c = this.combat;
        if (c) (c.sup ??= new Map()).set(P(e.player), e.side as string);
        if (!c || e.side === 'none') break;
        const pl = P(e.player);
        const mine = e.side === 'att' ? c.att : c.def;
        const theirs = e.side === 'att' ? c.def : c.att;
        if (pl === me) {
          this.shownTo.add(mine);
          break;
        }
        // Автор (партия 47): поддержка от того, кто ещё никого не смотрел, — слабый сигнал: он сам гадает
        // (Бета встал за Альфу при 61%, и Альфа отдал ему Сумку).
        const blind = this.early() && !this.lookedAny(pl);
        b.sameTeam(pl, mine, blind ? EV.supportBlind : EV.support, true);
        b.sameTeam(pl, theirs, blind ? EV.supportAgainstBlind : EV.supportAgainst, true);
        break;
      }
      case 'quietFull':
        break;
      case 'tradeOffer':
        this.trade = { from: P(e.from), to: P(e.to) };
        this.lastOffer = { from: P(e.from), to: P(e.to) };
        if (e.from !== me && e.to !== me) b.sameTeam(P(e.from), P(e.to), EV.tradeOffer);
        break;
      case 'tradeRefused':
        this.trade = null;
        // Отказ взять мой Монокль — однозначный маркер обмана (автор): союзнику скрывать нечего.
        if (e.from === me && e.reason === 'refused' && this.myTradeCard?.id === 'monocle' && this.myTradeCard.partner === P(e.to)) {
          // Сильный маркер — только если я уже показал себя ему союзником; иначе отказ «от неизвестно кого» нормален (автор, партия 28).
          if (this.shownTo.has(P(e.to))) {
            this.monocleRefused.add(P(e.to));
            b.sameTeam(me, P(e.to), EV.monocleRefused);
          } else b.sameTeam(me, P(e.to), EV.monocleRefusedEarly);
        }
        this.myTradeCard = null;
        if (e.from === me) this.refusals.set(P(e.to), (this.refusals.get(P(e.to)) ?? 0) + 1);
        if (e.to !== me) b.sameTeam(P(e.from), P(e.to), EV.tradeRefused);
        break;
      case 'tradeDone': {
        const from = P(e.from);
        const to = P(e.to);
        if (from !== me && to !== me && !e.reseller) {
          // Ответ на обмен — карта на выбор; противнику могли сунуть Взятку.
          this.guessBribe(to, from, 0.6);
          this.guessBribe(from, to, 0.3);
        }
        if (from !== me && to !== me && !e.reseller) b.sameTeam(from, to, EV.tradeDone);
        const res = e.reseller ? P(e.reseller) : null;
        for (const x of [from, to, ...(res ? [res] : [])]) {
          if (x === me) continue;
          // Карту, которую бот получил от партнёра, он знает (received); прочие — неизвестны.
          const direct = !res && (from === me || to === me);
          if (!direct) this.items.lostUnknown(x, (this.hands.get(x) ?? 3) + 1);
        }
        if (this.myTradeCard && !res && (from === me || to === me)) {
          this.items.gained(this.myTradeCard.partner, this.myTradeCard.id);
          const id = this.myTradeCard.id;
          if (BAGS[id] || VICTORY[id] === this.myOrg) this.shownTo.add(this.myTradeCard.partner);
        }
        this.myTradeCard = null;
        this.trade = null;
        break;
      }
      case 'professionChanged':
        this.usedProf.delete(P(e.player));
        this.profKnown.delete(P(e.player));
        break;
      case 'peek':
        this.markSeen(P(e.viewer), P(e.target));
        break;
      case 'peekReset':
        this.seen.delete(P(e.player));
        break;
      case 'winnerChoice':
        if (e.choice === 'info' && this.combat) this.markSeen(P(e.player), P(e.player) === this.combat.att ? this.combat.def : this.combat.att);
        break;
      case 'tradeEffect':
        if (e.card === 'bag_blank') this.drewFromDeck(P(e.player));
        if (e.card === 'monocle') this.markSeen(P(e.player), P(e.target));
        if (e.card === 'privilege') this.looked.add(e.player + '|' + e.target);
        if (e.card === 'bag_blank' && e.player !== me && e.target !== me) {
          const x = P(e.player);
          const y = P(e.target);
          // Автор (партия 28): обмен начали с Сумки — почти наверняка союз; меняются Сумкой после того,
          // как один посмотрел другого, — тоже сильный сигнал. Сигналы о Сумке считаются отдельной серией.
          const offered = this.lastOffer?.from === x && this.lastOffer?.to === y;
          const looked = this.looked.has(x + '|' + y) || this.looked.has(y + '|' + x);
          const k = offered ? EV.bagOffered : looked ? EV.bagAfterSeen : EV.bagSeen;
          b.sameTeam(x, y, k, false, 'bag');
        }
        if (e.card === 'tome' || e.card === 'brick' || e.card === 'coat' || e.card === 'chaplet') {
          // Чётки меняют профессию только партнёру, Куртка — только сыгравшему, Талмуд и Кирпич — обоим.
          const changed = e.card === 'chaplet' ? [e.target] : e.card === 'coat' ? [e.player] : [e.player, e.target];
          for (const x of changed) {
            if (!x) continue;
            this.usedProf.delete(P(x));
            this.profKnown.delete(P(x));
          }
        }
        // Обменное свойство раскрывает карту: она теперь у получателя.
        if (e.target !== me && e.card !== 'bag_blank') this.items.gained(P(e.target), e.card as string);
        break;
      case 'combatItem': {
        const pl = P(e.player);
        if (RETURNS.has(e.card as string)) this.pendingReturns.push(e.card as string);
        if (e.card === 'net' && e.target) b.sameTeam(pl, P(e.target), EV.netTarget);
        if (pl !== me && !RETURNS.has(e.card as string)) this.items.gained(pl, e.card as string);
        break;
      }
      case 'profession': {
        const pl = P(e.player);
        const id = e.profession as string;
        this.profKnown.set(pl, id);
        if (profDef(id).oncePerGame) this.usedProf.add(pl);
        const t = e.target ? P(e.target) : null;
        if (id === 'spy' && t) this.markSeen(pl, t);
        if (id === 'insurer') this.drewFromDeck(pl);
        if (pl === me) break;
        switch (id) {
          case 'hypnotist':
            if (t) b.sameTeam(pl, t, EV.hypnoTarget);
            break;
          case 'leader':
            if (t) b.sameTeam(pl, t, EV.leaderTarget);
            break;
          case 'thief':
            if (t) {
              b.sameTeam(pl, t, EV.thief);
              if (t !== me) this.items.lostUnknown(t, (this.hands.get(t) ?? 3) + 1);
            }
            break;
          case 'bureaucrat':
            if (t) b.sameTeam(pl, t, EV.bureaucrat);
            break;
          case 'poison_mixer':
            if (this.combat && e.winner) {
              const w = e.winner === 'att' ? this.combat.att : this.combat.def;
              const l = e.winner === 'att' ? this.combat.def : this.combat.att;
              b.sameTeam(pl, w, EV.poisonFor);
              b.sameTeam(pl, l, EV.poisonAgainst);
            }
            break;
          case 'doctor':
            if (this.combat?.totals) {
              const t2 = this.combat.totals;
              const loser = t2.att > t2.def ? this.combat.def : t2.def > t2.att ? this.combat.att : null;
              if (loser) b.sameTeam(pl, loser, EV.doctorFor);
            }
            break;
          case 'priest':
            if (this.combat) b.sameTeam(pl, this.combat.def, EV.priestFor);
            break;
          case 'strategist':
          case 'philosopher':
            this.pendingProf = { id, player: pl, target: t ?? undefined };
            break;
        }
        break;
      }
      case 'rum':
        if (this.deckPool) this.deckPool.push('rum');
        if (e.player !== me) b.sameTeam(P(e.player), P(e.target), EV.rum);
        if (e.player !== me) this.items.lostKnown(P(e.player), 'rum');
        break;
      case 'magisterClaim':
        b.knowTable(e.tableOrg as Org);
        if (e.player !== me) b.knowOrg(P(e.player), e.tableOrg as Org);
        break;
      case 'imitatorAlly':
        b.knowAllies(P(e.player), P(e.target));
        break;
      case 'winnerTook':
        if (e.from !== me && e.player !== me) this.items.lostUnknown(P(e.from), (this.hands.get(P(e.from)) ?? 3) + 1);
        break;
      case 'winnerGaveBack':
        if (e.player !== me) this.items.lostUnknown(P(e.player), (this.hands.get(P(e.player)) ?? 3) + 1);
        break;
      case 'willGiven':
        if (e.from !== me) this.items.lostKnown(P(e.from), 'will');
        if (e.to !== me) this.items.gained(P(e.to), 'will');
        break;
      case 'handLimitGive':
      case 'priestPaid':
        if (e.from !== me && e.to !== me) this.guessBribe(P(e.from), P(e.to), 0.85);
        if (e.from !== me) this.items.lostUnknown(P(e.from), (this.hands.get(P(e.from)) ?? 3) + 1);
        break;
      case 'hammer':
        if (e.player !== me) this.items.lostUnknown(P(e.player), (this.hands.get(P(e.player)) ?? 3) + 2);
        break;
      case 'sextantDone':
      case 'revolutionDone':
        for (const p of v.players) if (p.id !== me) this.items.lostUnknown(p.id, p.handCount + 1);
        break;

      // ---------- личный журнал
      case 'sawInfo':
        b.knowOrg(P(e.player), e.affiliation as Org);
        this.profKnown.set(P(e.player), e.profession as string);
        break;
      case 'sawAffiliation':
        b.knowOrg(P(e.player), e.affiliation as Org);
        break;
      case 'sawHand':
        this.sawHandAt.set(P(e.player), this.view?.turnNumber ?? 0);
        this.items.see(P(e.player), e.cards as string[]);
        this.inferFromHand(P(e.player), e.cards as string[]);
        break;
      case 'sawDeck':
        this.deckSeen = [...(e.cards as string[])];
        break;
      case 'newAffiliation':
        if (this.pendingProf?.id === 'philosopher') {
          this.pendingProf = null;
          b.reset(e.affiliation as Org);
          this.items.forgetAll();
        } else if (this.pendingProf?.id === 'strategist') {
          const pp = this.pendingProf;
          this.pendingProf = null;
          const otherP = pp.player === me ? pp.target! : pp.player;
          const oldMine = b.myOrg;
          const newMine = e.affiliation as Org;
          // Партнёр по Стратегу теперь с моей прежней принадлежностью, у него была моя новая.
          b.knowOrg(otherP, newMine);
          b.reset(newMine);
          b.knowOrg(otherP, oldMine);
        } else if (e.affiliation !== b.myOrg) {
          b.reset(e.affiliation as Org);
        }
        break;
      case 'received': {
        const from = P(e.from);
        const card = e.card as string;
        this.gotFrom.set(card, { from, turn: this.view?.turnNumber ?? 0 });
        if (card === 'shackles') this.shacklesFor = this.b && this.pAlly(from) > 0.85 ? from : null;
        this.items.lostKnown(from, card);
        // Сам выбор карты в обмене — свидетельство; при пределе руки и т.п. — слабее.
        const strong = this.trade !== null && (this.trade.from === from || this.trade.to === from);
        const isOfferedCard = this.trade !== null && this.trade.from === from && this.trade.to === me;
        if (!isOfferedCard) this.cardEvidence(from, card, strong ? 1 : 0.5);
        // На мою хорошую карту ответили плохой — скорее противник.
        if (this.trade && this.trade.from === me && this.trade.to === from && this.myTradeCard && this.view) {
          const gave = this.value(this.myTradeCard.id, this.myOrg, this.view);
          if (gave >= 3 && this.value(card, this.myOrg, this.view) <= 0) b.sameTeam(from, me, EV.badAnswer);
        }
        break;
      }
      case 'lostCard':
        this.items.gained(P(e.to), e.card as string);
        break;
      // Взятку отдал я: держатель известен; пока долг не отработан, избавиться от неё он не может (автор, партия 70).
      case 'bribedOther':
        this.myBribed = P(e.who);
        this.items.lostKnown(this.myBribed, 'bribe');
        this.items.gained(this.myBribed, 'bribe');
        break;
      case 'bribePaid':
        if (this.myBribed) {
          this.items.lostKnown(this.myBribed, 'bribe');
          this.items.gained(this.myBribed, 'bribe');
        }
        this.myBribed = null;
        break;
      case 'stolen':
        this.items.gained(P(e.by), e.card as string);
        break;
      case 'stole':
        this.items.lostKnown(P(e.from), e.card as string);
        break;
    }
  }

  /** Игрок from отдал игроку to карту на выбор: если у from, вероятно, Взятка — to, вероятно, подкуплен (автор, партия 70). */
  private guessBribe(from: PlayerId, to: PlayerId, k: number): void {
    if (!this.b) return;
    const have = this.myBribed === from ? 1 : Math.min(1, this.items.expected(from, (x) => x === 'bribe'));
    if (have < 0.3) return;
    // Противнику Взятку суют почти наверняка, союзнику — редко.
    const enemy = 1 - this.b.pSame(from, to);
    const p = have * k * (0.15 + 0.85 * enemy);
    if (p < 0.2) return;
    if (!this.bribeGuess || p >= this.bribeGuess.p) this.bribeGuess = { briber: from, bribed: to, p };
    this.items.gainedMaybe(to, 'bribe', p);
  }

  /** Вероятная Взятка игрока q: кто его подкупил и с какой вероятностью. */
  private bribeOf(q: PlayerId, v: PlayerView): { briber: PlayerId; p: number } | null {
    const mine = v.me!.bribe;
    if (mine && mine.role === 'briber' && mine.other === q) return { briber: this.id, p: 1 };
    if (mine && mine.role === 'bribed' && q === this.id) return { briber: mine.other, p: 1 };
    const g = this.bribeGuess;
    if (g && g.bribed === q && g.briber !== q) return { briber: g.briber, p: g.p };
    return null;
  }

  /** Свидетельство по карте, которую игрок from выбрал отдать боту. */
  private cardEvidence(from: PlayerId, card: string, power: number): void {
    const b = this.b!;
    const pw = (k: number) => Math.pow(k, power);
    const o = VICTORY[card] ?? BAGS[card];
    if (o) {
      if (o === b.myOrg) b.sameTeam(from, this.id, pw(VICTORY[card] ? EV.gaveMyItem : 1.6));
      else b.sameTeam(from, this.id, pw(EV.gaveEnemyItem));
    } else if (BAD.has(card)) b.sameTeam(from, this.id, pw(EV.gaveBad));
    else if (card === 'bribe') b.sameTeam(from, this.id, pw(EV.gaveBribe));
  }

  /** Рука игрока немного говорит о его организации: свои победные предметы обычно держат. */
  private inferFromHand(pid: PlayerId, cards: string[]): void {
    const b = this.b!;
    let a = 0;
    let bb = 0;
    for (const c of cards) {
      if (VICTORY[c] === 'A') a++;
      if (VICTORY[c] === 'B') bb++;
    }
    if (a === bb) return;
    const lean: Org = a > bb ? 'A' : 'B';
    const k = 1 + 0.5 * Math.abs(a - bb);
    b.soft((h) => (b.org(h, pid) === lean ? k : 1));
  }

  // ---------------------------------------------------------------- оценки

  private get myOrg(): Org {
    return this.b!.myOrg;
  }

  /** Ценность карты для игрока организации org (положительная — хорошо иметь). */
  private value(id: string, org: Org, v: PlayerView, holderItems = 1): number {
    const deck = v.deckCount;
    // Ценности предметов — по таблице автора (решения от 06.12):
    // чужие победные отдаём в последнюю очередь, пока не уверены, что у команды их 3+; свой победный — без раздумий.
    const deny = org === this.myOrg && this.teamEnemyItems(v) >= 3 ? 1.5 : 9.5;
    // Автор: свой победный по ценности ниже всех боевых предметов.
    if (VICTORY[id]) return VICTORY[id] === org ? 4 : deny;
    if (BAGS[id]) {
      // Сумка — ценнейший предмет: набирать багаж быстрее противника — основа основ.
      if (deck === 0) return BAGS[id] === org ? 4 : deny;
      // Если есть выбор, себе оставляем Сумку противника.
      return BAGS[id] === org ? 9 : 9.3;
    }
    const early = deck > 12;
    switch (id) {
      // Боевые: одноразовые ценнее, затем Кольцо с ядом, затем Кинжал и Перчатки, затем Хлыст и Метательные ножи.
      case 'shotgun':
      case 'weather_vane':
      case 'net':
      case 'rum': // автор: Ром — одноразовый, как остальные одноразовые
        return 6;
      case 'poison_ring':
        return 5.5;
      case 'dagger':
      case 'gloves':
        return 5;
      case 'whip':
      case 'throwing_knives':
        return 4.5;
      // Смена профессии (своей слабой/использованной или союзника) — второй приоритет после Сумки.
      case 'coat':
      case 'chaplet':
      case 'tome':
        return 5;
      // Компас: несколько ходов подряд, оттянуть атаку опасного противника, передать ход себе/союзнику.
      case 'compass':
        return 5.5;
      case 'will':
        return 2.5;
      case 'casket':
        return 2;
      // Можно смело отдавать; Зеркало чуть ценнее в начале игры (и в паре с Сумкой).
      case 'mirror':
        return (early ? 1.5 : 0.5) + (v.me!.hand.some((c) => BAGS[c.id]) ? 2 : 0);
      case 'monocle':
      case 'privilege':
      case 'hammer':
      case 'brick':
        return 0.5;
      // Негативные — смело отдаём, в первую очередь Взятку и Договор.
      case 'bribe':
      case 'contract':
        return -6;
      case 'black_pearl':
        return -5;
      case 'corrosion':
        return holderItems > 0 ? -5 : -4;
      case 'shackles':
        // Держу Кандалы за союзника-атакующего — сливаю их последними из плохих (автор, партия 64).
        return this.shacklesFor && this.view?.me?.hand.some((c) => c.id === 'shackles') ? -3 : -4;
      case 'broken_mirror':
        return -3.5;
      // Замок: от него почти не избавиться — большую часть игры худшая карта; в эндшпиле хуже Коррозия и Жемчужина (автор, партия 24).
      case 'lock':
        return deck > 8 ? -7 : -3;
      default:
        return 0.5;
    }
  }

  /** Сколько победных предметов противника (с Сумкой) держит моя команда, по моим сведениям. */
  private teamEnemyItems(v: PlayerView): number {
    const en = other(this.myOrg);
    const isEn = (id: string) => VICTORY[id] === en || BAGS[id] === en;
    let n = v.me!.hand.filter((c) => isEn(c.id)).length;
    for (const p of this.others(v)) if (this.pAlly(p) > 0.8) n += this.items.expected(p, isEn);
    return n;
  }

  /** Сколько наших победных предметов (Сумка — при пустой колоде) у меня и у уверенных союзников, по моим сведениям. */
  private teamOwnItems(v: PlayerView): number {
    const own = (id: string) => VICTORY[id] === this.myOrg || (BAGS[id] === this.myOrg && v.deckCount === 0);
    let n = v.me!.hand.filter((c) => own(c.id)).length;
    for (const p of this.others(v)) if (this.pAlly(p) > 0.85) n += this.items.expected(p, own);
    return n;
  }

  /**
   * Кто в команде собирает наши победные предметы и потом объявляет победу.
   * Правило одно для всех ботов команды: кто уже держит 2+ своих предмета — тот и собирает,
   * иначе — первый по месту за столом среди уверенно определённой команды.
   */
  private collector(v: PlayerView): PlayerId | null {
    const t = this.b!.bestTeam();
    if (t.p < 0.85) return null;
    if (this.myItemCount(v) >= 2) return this.id;
    const team = [this.id, ...t.allies];
    for (const p of v.players) if (team.includes(p.id)) return p.id;
    return null;
  }

  /** Плохая карта, мешающая мне объявить победу: у меня 2+ наших победных предмета. */
  private junkForAlly(v: PlayerView): Card | null {
    const hand = v.me!.hand;
    const raw = hand.filter((c) => VICTORY[c.id] === this.myOrg || (BAGS[c.id] === this.myOrg && v.deckCount === 0)).length;
    if (raw < 2) return null;
    return hand.find((c) => c.id === 'black_pearl') ?? hand.find((c) => c.id === 'corrosion') ?? null;
  }

  /** Сколько у меня засчитываемых победных предметов своей организации. */
  private myItemCount(v: PlayerView): number {
    const hand = v.me!.hand;
    let n = 0;
    for (const c of hand) {
      if (VICTORY[c.id] === this.myOrg) n++;
      if (BAGS[c.id] === this.myOrg && v.deckCount === 0) n++;
    }
    if (n > 0 && hand.some((c) => c.id === 'corrosion')) n--;
    return n;
  }

  /** Выигрыш команды от передачи карты игроку to (с учётом того, что я её теряю). */
  private giveScore(id: string, to: PlayerId, v: PlayerView): number {
    const pA = this.b!.pAlly(to);
    const mine = this.myItemCount(v);
    const lose = -this.value(id, this.myOrg, v, mine);
    const forAlly = this.value(id, this.myOrg, v, 1);
    const forEnemy = this.value(id, other(this.myOrg), v, 1);
    let s = lose + pA * forAlly - (1 - pA) * forEnemy;
    if (id === 'bribe' && !v.me!.bribe) s += (1 - pA) * 2; // подкупленный противник обязан поддержать
    // Плохую карту союзнику не суём: она мешает ему и сбивает его с толку.
    if (BAD.has(id)) s -= pA * 4;
    // Кандалы держу за союзника-атакующего: союзникам их не отдаю (автор, партия 64).
    if (id === 'shackles' && this.shacklesFor && pA > 0.5) s -= 50;
    // Свой победный предмет — собирающему союзнику.
    if (VICTORY[id] === this.myOrg || (BAGS[id] === this.myOrg && v.deckCount === 0)) {
      const col = this.collector(v);
      // Автор (партия 53): союзник сам только что отдал мне этот предмет — обратно не возвращаю (пинг-понг Кубком).
      const got = this.gotFrom.get(id);
      const justGave = got && got.from === to && v.turnNumber - got.turn <= 8;
      if (col === to && pA > 0.85 && !justGave) s += 12;
    }
    // Автор (партия 67): союзник успешно атакует — я его поддержка. Кандалы ему не отдаю; чисто атакующее — ему,
    // Флюгер и Двойник — только если я и без них не голый; поддержку держу, но лишнюю отдаю, если своей защиты нет.
    if (pA > 0.85 && this.allyAttacker(v) === to) s += this.supportGive(id, v);
    return s;
  }

  /** Сдвиг оценки передачи предмета союзнику-атакующему (автор, партия 67). */
  private supportGive(id: string, v: PlayerView): number {
    if (id === 'shackles') return -50;
    if (id === 'dagger' || id === 'poison_ring') return 6;
    if (id === 'weather_vane' || id === 'shotgun') return this.exposure(v, id) < 0.5 ? 5 : -6;
    if (SUPPORT_ITEMS.has(id)) {
      const n = v.me!.hand.filter((c) => SUPPORT_ITEMS.has(c.id)).length;
      return n >= 2 && this.myDefense(v) < 1 && this.exposure(v) >= 0.5 ? 4 : -4;
    }
    return 0;
  }

  /** Уверенный союзник, который как атакующий выиграл 2+ стычки за последние 10 ходов (автор, партия 67). */
  private allyAttacker(v: PlayerView): PlayerId | undefined {
    let best: PlayerId | undefined;
    let bestN = 1;
    for (const p of this.others(v)) {
      if (this.pAlly(p) <= 0.85) continue;
      const n = (this.attackWins.get(p) ?? []).filter((t) => v.turnNumber - t <= 10).length;
      if (n > bestN) { best = p; bestN = n; }
    }
    if (!best) return undefined;
    const mine = (this.attackWins.get(this.id) ?? []).filter((t) => v.turnNumber - t <= 10).length;
    return mine >= bestN ? undefined : best;
  }

  /** Моя защита без предмета `without`: свои Перчатки, Флюгер, Двойник, Великий мастер и поддержка союзников. */
  private myDefense(v: PlayerView, without?: string): number {
    const hand = v.me!.hand.map((c) => c.id);
    const drop = without ? hand.indexOf(without) : -1;
    if (drop >= 0) hand.splice(drop, 1);
    let n = 0;
    if (hand.includes('gloves')) n++;
    if (hand.includes('weather_vane')) n++;
    if (hand.includes('shotgun')) n += 1.5;
    if (this.myProf(v) === 'grand_master') n++;
    for (const p of this.others(v)) {
      if (this.pAlly(p) <= 0.85) continue;
      if (this.items.expected(p, (x) => x === 'whip') >= 0.8) n++;
      if (this.theirProf(p, v) === 'bodyguard') n++;
    }
    return n;
  }

  /** Насколько меня можно пробить и сколько при этом потерять (0..1+); без предмета `without`. */
  private exposure(v: PlayerView, without?: string): number {
    let att = 0;
    for (const p of this.others(v)) {
      const e = 1 - this.pAlly(p);
      if (e < 0.5) continue;
      att += e * this.items.expected(p, (x) => x === 'dagger' || x === 'shotgun' || x === 'weather_vane' || x === 'throwing_knives');
      const prof = this.theirProf(p, v);
      if (prof === 'thug' || prof === 'duelist' || prof === 'hypnotist' || prof === 'leader') att += e;
    }
    const risk = 1 / (1 + Math.exp(-1.5 * (att + 0.5 - this.myDefense(v, without))));
    const hand = v.me!.hand.filter((c) => c.id !== without);
    let stake = hand.filter((c) => VICTORY[c.id] || BAGS[c.id] || COMBAT_ITEMS.has(c.id)).length / 3;
    if (hand.some((c) => c.id === 'will' || c.id === 'casket')) stake *= 0.5;
    return risk * Math.min(1.5, stake) * 2;
  }


  private pAlly(p: PlayerId): number {
    return this.b!.pAlly(p);
  }

  private uncertainty(p: PlayerId): number {
    const x = this.pAlly(p);
    return 4 * x * (1 - x);
  }

  private others(v: PlayerView): PlayerId[] {
    return v.players.filter((p) => p.id !== this.id).map((p) => p.id);
  }

  /** Сколько победных предметов организации org (с учётом Сумок при пустой колоде) где-то вне известных мест. */
  private expectedItems(pid: PlayerId, org: Org, v: PlayerView): number {
    const isItem = (id: string) => VICTORY[id] === org || (v.deckCount === 0 && BAGS[id] === org);
    const known = this.items.expected(pid, isItem);
    // Неизвестные карты игрока: доля неучтённых предметов.
    const hand = v.players.find((p) => p.id === pid)!.handCount;
    const knownCount = this.items.list(pid).reduce((s, k) => s + k.p, 0);
    const unknownCards = Math.max(0, hand - knownCount);
    let total = 3 + (v.deckCount === 0 ? 1 : 0);
    let accounted = v.me!.hand.filter((c) => isItem(c.id)).length;
    let unknownPool = v.deckCount;
    for (const p of v.players) {
      if (p.id === this.id) continue;
      accounted += this.items.expected(p.id, isItem);
      const kc = this.items.list(p.id).reduce((s, k) => s + k.p, 0);
      unknownPool += Math.max(0, p.handCount - kc);
    }
    const free = Math.max(0, total - accounted);
    void total;
    total = 0;
    return known + (unknownPool > 0 ? (unknownCards * free) / unknownPool : 0);
  }

  /** Сколько наших победных предметов, по моим сведениям, лежит в колоде багажа. */
  private expectedInDeck(org: Org, v: PlayerView): number {
    if (v.deckCount === 0) return 0;
    const isItem = (id: string) => VICTORY[id] === org;
    let accounted = v.me!.hand.filter((c) => isItem(c.id)).length;
    let unknownPool = v.deckCount;
    for (const p of v.players) {
      if (p.id === this.id) continue;
      accounted += this.items.expected(p.id, isItem);
      const kc = this.items.list(p.id).reduce((s, k) => s + k.p, 0);
      unknownPool += Math.max(0, p.handCount - kc);
    }
    const free = Math.max(0, 3 - accounted);
    return unknownPool > 0 ? (free * v.deckCount) / unknownPool : 0;
  }

  /** Оценка силы в стычке: ожидаемые очки сторон, если att атакует def. */
  private combatEstimate(att: PlayerId, def: PlayerId, v: PlayerView): { att: number; def: number } {
    const base = (p: PlayerId) => (v.players.find((x) => x.id === p)!.isMagister ? 2 : 1);
    let a = base(att);
    let d = base(def);
    for (const p of v.players) {
      if (p.id === att || p.id === def) continue;
      const q = p.id === this.id ? 1 : 0.55;
      const sa = this.b!.pSame(p.id, att);
      const sd = this.b!.pSame(p.id, def);
      // Подкупленный выступает за подкупившего (автор, партия 70).
      const br = this.bribeOf(p.id, v);
      const pb = br && (br.briber === att || br.briber === def) ? br.p : 0;
      // Поддерживают ту сторону, с которой в одной команде (если обе — свои или обе чужие, не вступают).
      a += q * ((1 - pb) * sa * (1 - sd) + (br?.briber === att ? pb : 0)) * base(p.id);
      d += q * ((1 - pb) * sd * (1 - sa) + (br?.briber === def ? pb : 0)) * base(p.id);
    }
    return { att: a, def: d };
  }

  /** Проигравший с оставшимися у него предметами не пробьёт мою защиту, и я знаю, где боёвка (автор). */
  private counterSafe(loser: PlayerId, v: PlayerView): boolean {
    const unknown = this.others(v).filter((p) => this.pAlly(p) < 0.5).reduce((a, p) => a + this.unknownCards(p, v), 0);
    if (unknown > 2) return false;
    return this.myDefense(v) >= this.theirBoost(loser, 'att', v) + 1;
  }

  private readyToDeclare(v: PlayerView): boolean {
    try {
      const plan = this.declarePlan(v);
      return !!plan && plan.p >= this.declareNeed(v, plan);
    } catch {
      return false;
    }
  }

  /** Сколько карт в руке игрока мне неизвестно. */
  private unknownCards(p: PlayerId, v: PlayerView): number {
    const n = v.players.find((x) => x.id === p)?.handCount ?? 0;
    const known = this.items.list(p).reduce((a, k: any) => a + (k.p ?? 1), 0);
    return Math.max(0, n - known);
  }

  /** Сколько очков я могу добавить в стычке сам (предметы и профессия). */
  private myBoost(role: 'att' | 'def' | 'supAtt' | 'supDef', v: PlayerView): number {
    const hand = v.me!.hand.map((c) => c.id);
    let n = 0;
    if (role === 'att' && hand.includes('dagger')) n++;
    if (role === 'def' && hand.includes('gloves')) n++;
    if (role === 'supAtt' && hand.includes('throwing_knives')) n++;
    if (role === 'supDef' && hand.includes('whip')) n++;
    if ((role === 'att' || role === 'def') && hand.includes('shotgun')) n += 1.5;
    const prof = this.myProf(v);
    if (prof === 'thug' && role === 'att') n++;
    if (prof === 'grand_master' && role === 'def') n++;
    if (prof === 'bodyguard' && (role === 'supAtt' || role === 'supDef')) n++;
    if (prof === 'duelist' && (role === 'att' || role === 'def')) n += 0.5;
    // Автор (партия 69): Предводитель переманивает защитника поддержки на сторону атаки; Флюгер обращает чужой предмет.
    if (prof === 'leader' && role === 'att') n += 1;
    if ((role === 'att' || role === 'def') && hand.includes('weather_vane')) n += 0.5;
    return n;
  }

  /** Сколько Сумок у нашей команды: мои плюс известные у уверенных союзников. */
  private teamBags(v: PlayerView): number {
    let n = v.me!.hand.filter((c) => BAGS[c.id]).length;
    for (const p of this.others(v)) if (this.pAlly(p) > 0.85) n += Math.min(1, this.items.expected(p, (x) => !!BAGS[x]));
    return n;
  }

  /** Известная профессия игрока, ещё годная к игре (открытая или подсмотренная). */
  private theirProf(p: PlayerId, v: PlayerView): string | null {
    const pl = v.players.find((x) => x.id === p);
    const id = (pl?.professionRevealed && pl.profession) || this.profKnown.get(p) || null;
    if (!id) return null;
    if (profDef(id).oncePerGame && this.usedProf.has(p)) return null;
    return id;
  }

  /** Сколько игрок p добавит себе в стычке по тому, что бот о нём знает (предметы и профессия). */
  private theirBoost(p: PlayerId, role: 'att' | 'def', v: PlayerView): number {
    const has = (id: string) => Math.min(1, this.items.expected(p, (x) => x === id));
    let n = 0;
    n += role === 'att' ? has('dagger') : has('gloves');
    n += 1.5 * has('shotgun');
    n += 0.5 * has('weather_vane');
    const prof = this.theirProf(p, v);
    if (prof === 'thug' && role === 'att') n++;
    if (prof === 'grand_master' && role === 'def') n++;
    if (prof === 'duelist') n += 0.5;
    if (prof === 'poison_mixer' || prof === 'doctor') n += 1;
    return n;
  }

  /** Прибавка, которую игрок точно может сыграть сам (почти наверняка известные Кинжал/Перчатки/Двойник, Головорез/Великий мастер). */
  /** Союзник-атакующий: атаковал за последние 10 ходов или известна атакующая профессия. */
  private isAttacker(p: PlayerId, v: PlayerView): boolean {
    const last = this.lastAttackTurn.get(p);
    if (last !== undefined && v.turnNumber - last <= 10) return true;
    const prof = this.theirProf(p, v);
    return prof === 'thug' || prof === 'duelist' || prof === 'hypnotist' || prof === 'leader';
  }

  private sureBoost(p: PlayerId, role: 'att' | 'def', v: PlayerView): number {
    const sure = (id: string) => (this.items.expected(p, (x) => x === id) >= 0.8 ? 1 : 0);
    // Только многоразовое: одноразовый предмет союзника (Двойник) бережём — лучше сыграю свой (автор, партия 14).
    let n = role === 'att' ? sure('dagger') : sure('gloves');
    const prof = this.theirProf(p, v);
    if (prof === 'thug' && role === 'att') n++;
    if (prof === 'grand_master' && role === 'def') n++;
    return n;
  }

  /** Доступная профессия бота (или null). */
  private myProf(v: PlayerView): string | null {
    const p = v.me!.profession;
    if (p.imitator && !p.revealed) return null;
    if (profDef(p.id).oncePerGame && p.used) return null;
    return p.id;
  }

  // ---------------------------------------------------------------- победа

  /** Лучшее объявление победы и вероятность, что оно верное. */
  /** Порог уверенности для объявления. Вчетвером (двое на двое) вариантов состава мало, ложных «стай» не бывает —
   * можно чуть смелее; прогоны: 0 ошибок на 30 партиях вчетвером при 0.92, а при 5+ игроках нужен 0.95. */
  private declareNeed(_v: PlayerView, _plan?: { action: Action } | null): number {
    // Автор (партия 37): порог 90% во всех случаях — Бета с тремя Кубками ждал 95% и упустил победу.
    return this.opts.declareConfidence;
  }

  private declarePlan(v: PlayerView): { action: Action; p: number } | null {
    // Объявление необратимо: считаем осторожно, поведение весит вдвое меньше твёрдых фактов.
    this.b!.temper = DECLARE_TEMPER;
    try {
      return this.declarePlanInner(v);
    } finally {
      this.b!.temper = 1;
    }
  }

  private declarePlanInner(v: PlayerView): { action: Action; p: number } | null {
    const b = this.b!;
    if (v.me!.hand.some((c) => c.id === 'black_pearl')) return null;
    const mine = this.myItemCount(v);
    if (mine === 0) return null;
    const team = b.bestTeam();
    const isItem = (id: string) => VICTORY[id] === this.myOrg || (v.deckCount === 0 && BAGS[id] === this.myOrg);
    // Кандидаты: свои предметы (точно) и известные предметы у предполагаемых союзников.
    const cands: { holder: PlayerId; p: number }[] = [];
    for (let i = 0; i < mine; i++) cands.push({ holder: this.id, p: 1 });
    for (const a of team.allies) {
      const known = this.items.find(a, isItem);
      // Коррозию у союзника учитываем, если знаем о ней.
      const corr = this.items.expected(a, (id) => id === 'corrosion');
      let skip = corr > 0.5 ? 1 : 0;
      for (const k of known) {
        if (skip > 0) {
          skip--;
          continue;
        }
        // Предмет союзника называем, только если почти уверены, что он всё ещё у него.
        // Прогоны: сведения о чужой руке устаревают незаметно — объявляем только по своим предметам.
        if (ALLY_ITEMS && k.p >= 0.97) cands.push({ holder: a, p: k.p * (1 - 0.6 * corr) });
      }
    }
    cands.sort((x, y) => y.p - x.p);
    const pMin = b.pMinority();
    let best: { action: Action; p: number } | null = null;
    for (const need of [2, 3]) {
      if (cands.length < need) continue;
      const pNeed = need === 2 ? pMin : 1 - pMin;
      if (pNeed <= 0) continue;
      const chosen = cands.slice(0, need);
      const pItems = chosen.reduce((s, c) => s * c.p, 1);
      // Вероятность, что состав верный И нужное число предметов совпадает.
      const pTeamAndNeed = b.prob((h) => {
        const allies = b.ids.filter((x) => x !== this.id && b.org(h, x) === this.myOrg);
        if (allies.length !== team.allies.length || !allies.every((x) => team.allies.includes(x))) return false;
        const minority = h.table === this.myOrg;
        return need === 2 ? minority : !minority;
      });
      const p = pTeamAndNeed * pItems;
      if (!best || p > best.p) best = { action: { type: 'declare', allies: team.allies, items: chosen.map((c) => ({ holder: c.holder })) }, p };
    }
    return best;
  }

  // ---------------------------------------------------------------- решения

  /** Главная функция: что делать, видя этот вид игры. null — бот не знает, пусть сработает действие по таймауту. */
  /** Последний decide отложил ответ: бот ждёт ответа союзника в том же окне. Спросить снова, когда запрос изменится. */
  deferred = false;

  decide(v: PlayerView): Action | null {
    this.deferred = false;
    this.observe(v);
    // Мои карты ни у кого больше нет.
    if (v.me) this.items.holding(this.id, v.me.hand.map((c) => c.id));
    const pr = v.prompt;
    if (!pr || !pr.mine || !v.me || v.status !== 'playing') return null;
    const priv: any = pr.private ?? {};
    // Подражатель (автор): копирую открытую сильную неотработанную профессию уверенного противника,
    // если её можно сыграть прямо сейчас. Копию играю сразу; если решение другое — отменяю копию.
    if (v.me.profession.imitator?.pending) {
      const a = this.decideMain(v, pr, priv);
      const isProf = a && (a.type === 'playProfession' || (a.type === 'trade' && ((a as any).diplomat !== undefined || (a as any).marauder)));
      return isProf ? a : { type: 'imitateCancel' };
    }
    if (Array.isArray(priv.imitate)) {
      const key = `${v.turnNumber}:${pr.kind}:${(pr.public as any)?.window ?? ''}`;
      if (this.imitTried !== key) {
        const t = (priv.imitate as PlayerId[]).find((x) => {
          const pl = v.players.find((q) => q.id === x)!;
          return this.pAlly(x) < 0.1 && (PROF_RANK[pl.profession ?? ''] ?? 0) >= 6 && !this.usedProf.has(x);
        });
        if (t) {
          this.imitTried = key;
          return { type: 'imitate', target: t };
        }
      }
    }
    return this.decideMain(v, pr, priv);
  }

  private imitTried = '';

  private decideMain(v: PlayerView, pr: NonNullable<PlayerView['prompt']>, priv: any): Action | null {
    switch (pr.kind) {
      case 'turn':
        return this.onTurn(v, priv);
      case 'tradeResponse':
        return this.onTradeResponse(v, pr.public as any, priv);
      case 'window':
        return this.onWindow(v, pr.public as any, priv);
      case 'support':
        return this.onSupport(v, pr.public as any, priv);
      case 'defenderPriest':
        return this.onDefenderPriest(v, pr.public as any, priv);
      case 'quietPoll':
        return this.onQuietPoll(v, pr.public as any);
      case 'tieClairvoyant':
        return priv.clairvoyant ? { type: 'playProfession' } : { type: 'ok' };
      case 'winnerChoice':
        return this.onWinnerChoice(v);
      case 'winnerTake':
        return this.onWinnerTake(v, priv);
      case 'winnerGiveBack':
      case 'priestGive':
        return { type: 'choose', value: this.worstCardFor(v, priv.cards, this.loserOrPriest(v, pr.public as any)) };
      case 'giveWill':
        return this.onGiveWill(v);
      case 'scientistPick':
        return { type: 'choose', value: this.scientistPick(v, priv) };
      case 'resellerAdd':
        return { type: 'choose', value: this.resellerAdd(v) };
      case 'resellerAssign':
        return { type: 'choose', value: this.resellerAssign(v, priv) };
      case 'casketHide':
        return { type: 'choose', value: this.bestCard(v, priv.cards) };
      case 'tradeEffect':
        return this.onTradeEffect(v, priv);
      case 'handLimit': {
        const best = this.bestGive(v, priv.cards, priv.targets);
        return { type: 'choose', value: best };
      }
      case 'sextantGive':
        return { type: 'choose', value: this.bestGive(v, priv.cards, [priv.to]).uid };
      case 'diplomatGive':
        return { type: 'choose', value: this.worstCardFor(v, priv.cards.map((c: Card) => c.uid), (pr.public as any).from) };
      case 'unemployedPick':
        return { type: 'choose', value: [...priv.options].sort((a: string, b: string) => (PROF_RANK[b] ?? 0) - (PROF_RANK[a] ?? 0))[0] };
      case 'clairvoyantPick':
        return { type: 'choose', value: this.clairvoyantPick(v, priv) };
      case 'revolutionGive':
        return { type: 'choose', value: this.worstCardFor(v, priv.cards, (pr.public as any).player) };
      case 'revolutionDistribute':
        return { type: 'choose', value: this.revolutionDistribute(v, priv) };
    }
    return null;
  }

  // ---------- ход

  private onTurn(v: PlayerView, priv: any): Action {
    const step: string = priv.step;
    const main: string[] = priv.mainActions ?? [];
    // Магистр: только если почти уверен, что карта на столе — моей организации.
    if (priv.canMagister && this.b!.hasTable && this.b!.hardProb((h) => h.table === this.myOrg) === 1) return { type: 'magister' };
    if (priv.canPlayProfession) {
      const a = this.ownTurnProfession(v, step);
      if (a) return a;
    }
    if (main.length === 0) return { type: 'endTurn' };

    // Объявление победы.
    if (main.includes('declare')) {
      const plan = this.declarePlan(v);
      if (plan && plan.p >= this.declareNeed(v, plan)) return plan.action;
    }

    const options: { a: Action; score: number }[] = [];
    if (main.includes('hammer')) {
      const bad = v.me!.hand.find((c) => c.id === 'black_pearl' || c.id === 'lock' || (c.id === 'corrosion' && this.myItemCount(v) > 0));
      if (bad) options.push({ a: { type: 'hammer', uid: bad.uid }, score: 3 });
    }
    // Автор (партии 37–40): пока никто никого не знает, выгодно только набираться картами — атакой ради ничьей.
    // Мусор по кругу не гоняем, Сумку не отдаём, Монокль и Грамоту — только в ответ на обмен.
    // Исключение — Кандалы: с ними атаковать нельзя, сбрасываю их обменом.
    if (this.early() && v.deckCount > 0) {
      const early = this.earlyTurn(v, main);
      if (early) return early;
    }
    // Автор (партия 72): у меня наши победные предметы и Коррозия или Жемчужина — быстрее отдать плохое союзнику
    // и объявить победу самому. Противнику не отдаю: вернётся и помешает объявить.
    const junk = main.includes('trade') ? this.junkForAlly(v) : null;
    if (junk) {
      const ally = this.others(v).filter((p) => this.pAlly(p) > 0.85).sort((a, b) => this.pAlly(b) - this.pAlly(a))[0];
      if (ally) options.push({ a: { type: 'trade', partner: ally, uid: junk.uid }, score: 45 });
    }
    // Автор (партия 64): Кандалы. Я сильный атакующий — передаю их уверенному союзнику; иначе — сильному атакующему противнику,
    // чтобы его остановить (это важнее Сумки союзнику).
    const sh = main.includes('trade') ? v.me!.hand.find((c) => c.id === 'shackles') : undefined;
    if (sh) {
      // Кандалы мне передал союзник-атакующий — держу их, союзникам не отдаю (партия 67).
      const ally = this.strongAttacker(v) && !this.shacklesFor ? this.others(v).filter((p) => this.pAlly(p) > 0.85).sort((a, b) => this.pAlly(b) - this.pAlly(a))[0] : undefined;
      const to = ally ?? this.strongEnemyAttacker(v);
      if (to) options.push({ a: { type: 'trade', partner: to, uid: sh.uid }, score: 40 });
    }
    // Автор (партия 28): победа команды ждёт только пустой колоды — бессмысленных атак не делаем, добираем карты.
    const atk = main.includes('attack') && !this.waitDeck(v) ? this.bestAttack(v) : null;
    const tr = main.includes('trade') ? this.bestTrade(v, atk?.score ?? -Infinity) : null;
    if (tr && atk && v.deckCount === 0 && tr.score > -3 && atk.score < 4) {
      // Колода пуста (автор, партия 14): обмен — отдать союзнику нужное, дать команде сыграть хорошее,
      // сбросить плохое противнику — важнее слабой атаки; атака — предпоследнее, пропуск — последнее.
      tr.score = Math.max(tr.score, atk.score + 0.1, 0.6);
    } else if (tr && v.deckCount === 0 && tr.score > -3) tr.score = Math.max(tr.score, 0.6);
    // Пропуск — последний приоритет (автор): не вредный обмен с уверенным союзником лучше пропуска
    // и в середине игры (партия 24: Бета и Альфа пропускали ход, держа карты для союзника).
    // Отдать плохую карту уверенному противнику — тоже лучше пропуска.
    else if (tr && this.safeTrade(tr, v)) tr.score = Math.max(tr.score, 0.55);
    // Пропуск — крайняя мера (автор): почти нейтральный обмен (например, Кирпич или Молот противнику) лучше пропуска.
    else if (tr && tr.score >= -1) tr.score = Math.max(tr.score, 0.51);
    // Автор (партия 24): без уверенного перевеса не атакуем ради ничьей/карты — её можно взять обменом.
    // Не вредный обмен тогда важнее; пропуск — всё равно последний.
    if (tr && atk && v.deckCount > 0 && atk.pWin < 0.6 && this.safeTrade(tr, v)) tr.score = Math.max(tr.score, atk.score + 0.1);
    // Автор (партия 54): у меня и у уверенных союзников нет ни одного нашего победного предмета —
    // пустой обмен к победе не ведёт. Атакую противника, если уверен в своих силах (перевес, не ничья).
    // Боёвку союзнику-атакующему (синергия, партия 37) это правило не перебивает.
    const synergy = tr?.a.type === 'trade' && this.pAlly(tr.a.partner) > 0.85 && this.isAttacker(tr.a.partner, v) &&
      COMBAT_ITEMS.has(v.me!.hand.find((c) => c.uid === (tr.a as any).uid)?.id ?? '');
    // Сумка союзнику — первая (автор, партия 53): обмен Сумкой не пустой, правило 54 его не перебивает.
    const bagGift = tr?.a.type === 'trade' && v.deckCount > 0 && this.pAlly(tr.a.partner) > 0.85 &&
      !!BAGS[v.me!.hand.find((c) => c.uid === (tr.a as any).uid)?.id ?? ''];
    if (atk && !synergy && !bagGift && atk.pWin >= 0.5 && this.pAlly((atk.a as any).target) < 0.25 && this.teamOwnItems(v) < 0.5)
      atk.score = Math.max(atk.score, (tr?.score ?? 0) + 0.1, 1);
    if (tr) options.push(tr);
    if (atk) options.push(atk);
    if (main.includes('trade')) {
      const pt = this.profTrade(v);
      if (pt) options.push(pt);
    }
    // Автор: у команды нет Сумки и нет сил её отбить — ходим на союзника в ничью (атакующий добирает карту).
    if (main.includes('attack') && v.deckCount > 0 && this.teamBags(v) < 0.5 && (!atk || atk.pWin < 0.6)) {
      const ally = this.others(v).filter((p) => this.pAlly(p) > 0.85).sort((a, b) => this.pAlly(b) - this.pAlly(a))[0];
      // Ничья с союзником важнее пустого обмена, но не полезного (Сумка, плохое противнику, свой предмет собирающему).
      if (ally) options.push({ a: { type: 'attack', target: ally }, score: 2 });
    }
    options.sort((x, y) => y.score - x.score);
    if (options.length && options[0].score > 0.5) {
      const a = options[0].a;
      if (a.type === 'trade') {
        const c = v.me!.hand.find((x) => x.uid === a.uid)!;
        // Мародёр (автор): отдаю противнику карту, которую обязаны принять, — пусть отдаст две.
        if (this.myProf(v) === 'marauder' && !a.diplomat && MUST_ACCEPT.has(c.id) && this.pAlly(a.partner) < 0.15 && this.hand(v, a.partner) >= 2)
          (a as any).marauder = true;
        this.myTradeCard = { id: c.id, partner: a.partner };
        const k = `${a.partner}:${c.id}`;
        this.offered.set(k, (this.offered.get(k) ?? 0) + 1);
      }
      return a;
    }
    return main.includes('pass') ? { type: 'pass' } : { type: 'endTurn' };
  }

  /** Я сильный атакующий: атакующая профессия или сильный расклад (Кинжал у меня, Метательные ножи у союзника и т.п.) — автор, партия 64. */
  private strongAttacker(v: PlayerView): boolean {
    const prof = this.myProf(v);
    // Союзник успешно атакует, а я нет — атакующий он, не я (автор, партия 67).
    if (this.allyAttacker(v)) return false;
    if (prof === 'thug' || prof === 'duelist' || prof === 'hypnotist' || prof === 'leader') return true;
    let n = this.myBoost('att', v);
    // Нужна и своя сила (партия 67): одни Сети и Метательные ножи союзника не делают атакующим меня.
    if (n < 1) return false;
    for (const p of this.others(v)) {
      if (this.pAlly(p) <= 0.85) continue;
      const has = (id: string) => (this.items.expected(p, (x) => x === id) >= 0.8 ? 1 : 0);
      n += has('throwing_knives') + has('net');
    }
    return n >= 2;
  }

  /** Уверенный противник, который как атакующий выиграл 2+ стычки за последние 10 ходов (автор, партия 64). */
  private strongEnemyAttacker(v: PlayerView): PlayerId | undefined {
    let best: PlayerId | undefined;
    let bestN = 1;
    for (const p of this.others(v)) {
      if (this.pAlly(p) >= 0.15) continue;
      const n = (this.attackWins.get(p) ?? []).filter((t) => v.turnNumber - t <= 10).length;
      if (n > bestN) { best = p; bestN = n; }
    }
    return best;
  }

  /** Ход в начале партии (состав неизвестен): только атака ради ничьей; Кандалы — сбросить. */
  private earlyTurn(v: PlayerView, main: string[]): Action | null {
    const sh = v.me!.hand.find((c) => c.id === 'shackles');
    if (sh && main.includes('trade') && !main.includes('attack')) {
      // Автор (партия 64): пока союзник неизвестен — случайному игроку (иначе двое перекидывают их друг другу).
      const others = this.others(v);
      const to = others[Math.floor(this.rng() * others.length)];
      this.myTradeCard = { id: sh.id, partner: to };
      const k = `${to}:${sh.id}`;
      this.offered.set(k, (this.offered.get(k) ?? 0) + 1);
      return { type: 'trade', partner: to, uid: sh.uid };
    }
    if (!main.includes('attack')) return null;
    const atk = this.bestAttack(v);
    return atk ? atk.a : null;
  }

  /** Не вредный обмен: с уверенным союзником или плохая карта уверенному противнику (автор: лучше пропуска и слабой атаки). */
  private safeTrade(tr: { a: Action; score: number }, v: PlayerView): boolean {
    if (tr.a.type !== 'trade' || tr.score <= -3) return false;
    const a = tr.a;
    const pA = this.pAlly(a.partner);
    const id = v.me!.hand.find((c) => c.uid === a.uid)?.id ?? '';
    return pA > 0.85 || (pA < 0.15 && BAD.has(id));
  }

  private ownTurnProfession(v: PlayerView, step: string): Action | null {
    const prof = v.me!.profession.id;
    const others = this.others(v);
    const byUnc = [...others].sort((a, b) => this.uncertainty(b) - this.uncertainty(a));
    const enemies = [...others].sort((a, b) => this.pAlly(a) - this.pAlly(b));
    void step;
    switch (prof) {
      case 'spy': {
        const t = byUnc[0];
        const notHard = others.filter((p) => !this.hardKnown(p));
        if (this.readyButUnsure(v) && notHard.length) return { type: 'playProfession', params: { target: notHard.sort((a, b) => this.uncertainty(b) - this.uncertainty(a))[0], kind: 'affiliation' } };
        if (this.uncertainty(t) > 0.5) return { type: 'playProfession', params: { target: t, kind: 'affiliation' } };
        // Состав ясен — посмотреть багаж союзника, чтобы знать предметы для объявления.
        const ally = others.filter((p) => this.pAlly(p) > 0.85).sort((a, b) => this.hand(v, b) - this.hand(v, a))[0];
        if (ally && v.turnNumber > 6) return { type: 'playProfession', params: { target: ally, kind: 'hand' } };
        return null;
      }
      case 'thief': {
        const t = enemies.filter((p) => this.pAlly(p) < 0.4 && this.hand(v, p) > 0).sort((a, b) => this.expectedItems(b, this.myOrg, v) - this.expectedItems(a, this.myOrg, v))[0];
        return t ? { type: 'playProfession', params: { target: t } } : null;
      }
      case 'bureaucrat': {
        // Автор (партия 66): использованную разовую профессию противника не трогаю — это ему подарок.
        // Цель — противник с открытой сильной неиспользованной профессией, либо уверенный союзник
        // с потраченной разовой профессией (освежить, как Талмудом). Противник из Великой троицы — всегда он,
        // иначе при обеих целях — 50/50.
        const pl = (p: PlayerId) => v.players.find((x) => x.id === p)!;
        const enemy = others.find((p) => {
          const prof = pl(p).professionRevealed ? this.theirProf(p, v) : null;
          return this.pAlly(p) < 0.3 && !!prof && (PROF_RANK[prof] ?? 0) >= 5;
        });
        const ally = others.find((p) => {
          const q = pl(p);
          return this.pAlly(p) > 0.85 && q.professionRevealed && !!q.profession && profDef(q.profession).oncePerGame && this.usedProf.has(p);
        });
        let t = enemy ?? ally;
        if (enemy && ally && !TRIO.has(this.theirProf(enemy, v) ?? '') && this.rng() < 0.5) t = ally;
        return t ? { type: 'playProfession', params: { target: t } } : null;
      }
      case 'unemployed':
        return { type: 'playProfession', params: {} };
      case 'clairvoyant':
        if (v.deckCount >= 4 && v.turnNumber > 2) return { type: 'playProfession', params: {} };
        return null;
      case 'revolutionary':
        // Полезно, когда уже понятно, кто свой.
        if (this.b!.bestTeam().p > 0.6) return { type: 'playProfession', params: {} };
        return null;
      case 'parliamentarian': {
        // Прикрыться от атак, если держу свои предметы и есть явные противники.
        if (this.myItemCount(v) >= 2 && enemies.some((p) => this.pAlly(p) < 0.3)) return { type: 'playProfession', params: {} };
        return null;
      }
      default:
        return null;
    }
  }

  /** Моя хорошая одноразовая профессия уже использована (её стоит «закрыть» Талмудом). */
  private usedStrong(v: PlayerView): boolean {
    const p = v.me!.profession;
    return p.used && p.revealed && profDef(p.id).oncePerGame && (PROF_RANK[p.id] ?? 0) >= 5;
  }

  private theirUsedStrong(v: PlayerView, t: PlayerId): boolean {
    const p = v.players.find((x) => x.id === t)!;
    return p.professionRevealed && !!p.profession && profDef(p.profession).oncePerGame && (PROF_RANK[p.profession] ?? 0) >= 5 && this.usedProf.has(t);
  }

  /**
   * Бонус карте смены профессии (Чётки, Талмуд, Куртка) в обмене с уверенным союзником:
   * у кого-то из нас отработанная или слабая профессия (автор, партия 27).
   * Талмуд — первым, если речь о Великой троице: она вернётся в команду свежей.
   */
  private profFixBonus(id: string, p: PlayerId, v: PlayerView): number {
    if (this.pAlly(p) <= 0.85) return 0;
    const trio = (x: string | null) => TRIO.has(x ?? '');
    if (id === 'tome') {
      if (this.usedStrong(v)) return trio(this.myProf(v)) ? 14 : 12;
      if (this.theirUsedStrong(v, p)) return trio(this.theirProf(p, v)) ? 14 : 12;
      return 0;
    }
    if (id === 'chaplet') return this.theirProfWeak(v, p) ? 13 : 0;
    // Куртка: сменить свою; своя в порядке — отдать союзнику с отработанной, пусть сменит он (автор).
    if (id === 'coat') return this.myProfWeak(v) ? 12 : this.theirProfWeak(v, p) ? 11 : 0;
    return 0;
  }

  /** Моя профессия слабая или уже использована (её стоит сменить). */
  private myProfWeak(v: PlayerView): boolean {
    const p = v.me!.profession;
    if (profDef(p.id).oncePerGame && p.used) return true;
    return (PROF_RANK[p.id] ?? 3) < 4;
  }

  /** У игрока открытая слабая или использованная профессия. */
  private theirProfWeak(v: PlayerView, t: PlayerId): boolean {
    const p = v.players.find((x) => x.id === t)!;
    if (!p.professionRevealed || !p.profession) return false;
    if (profDef(p.profession).oncePerGame && this.usedProf.has(t)) return true;
    return (PROF_RANK[p.profession] ?? 3) < 4;
  }

  /** Принадлежность игрока известна наверняка (видел сам или выведено). */
  private hardKnown(p: PlayerId): boolean {
    const x = this.b!.hardProb((h) => this.b!.org(h, p) === this.myOrg);
    return x === 0 || x === 1;
  }

  /**
   * Победа команды уже собрана или ждёт только пустой колоды: с Сумками нашей организации (они станут предметами,
   * когда колода опустеет) у нас с уверенными союзниками достаточно предметов (автор, партия 28).
   * Тогда бессмысленных атак не делаем и не возвращаем предметы в колоду — союзник объявит победу.
   */
  private waitDeck(v: PlayerView): boolean {
    const need = this.b!.pMinority() > 0.5 ? 2 : 3;
    let items = v.me!.hand.filter((c) => VICTORY[c.id] === this.myOrg).length;
    let bags = v.me!.hand.filter((c) => BAGS[c.id] === this.myOrg).length;
    let ally = false;
    for (const p of this.others(v)) {
      if (this.pAlly(p) <= 0.85) continue;
      ally = true;
      items += this.items.expected(p, (x) => VICTORY[x] === this.myOrg);
      bags += Math.min(1, this.items.expected(p, (x) => BAGS[x] === this.myOrg));
    }
    if (!ally || items + bags < need - 0.3) return false;
    // Сам готов объявить, но не уверен в составе — атака ради информации осмысленна.
    return !this.readyButUnsure(v);
  }

  /**
   * Учёный в обмене противников: Сумку, Монокль, Грамоту выполняю сам (добираю карту или смотрю получателя);
   * иначе запрещаю самое полезное им обменное свойство.
   */
  private scientistPick(v: PlayerView, priv: any): { uid: string; mode: 'perform' | 'forbid' } {
    const cards: { uid: string; id: string }[] = priv.cards;
    const perform = cards.find((c) => BAGS[c.id] && v.deckCount > 0) ?? cards.find((c) => c.id === 'monocle' || c.id === 'privilege');
    if (perform) return { uid: perform.uid, mode: 'perform' };
    const fx = cards.filter((c) => TRADE_EFFECT.has(c.id));
    const worth = (id: string) => (['tome', 'chaplet', 'coat', 'compass', 'sextant', 'mirror'].includes(id) ? 5 : 1);
    fx.sort((a, b) => worth(b.id) - worth(a.id));
    return { uid: (fx[0] ?? cards[0]).uid, mode: 'forbid' };
  }

  /**
   * Дипломат и Мародёр в своём ходу (автор).
   * Дипломат: предмет, который бот точно видел у уверенного противника; приоритет — боёвка,
   * потом Сумка, Куртка, Чётки, потом победные предметы. Мародёр: собираю победу, у союзника два наших предмета.
   */
  private profTrade(v: PlayerView): { a: Action; score: number } | null {
    const prof = this.myProf(v);
    if (prof !== 'diplomat' && prof !== 'marauder') return null;
    // Автор (партия 40): в начале Сумку не отдаю, Монокль и Грамоту — только в ответ на обмен.
    const early = this.early() && v.deckCount > 0;
    const hand = v.me!.hand.filter((c) => c.id !== 'lock' && c.id !== 'will' && c.id !== 'bribe' && !(early && (BAGS[c.id] || c.id === 'monocle' || c.id === 'privilege')));
    if (!hand.length) return null;
    const own = (id: string) => this.value(id, this.myOrg, v) + 0.5 * this.value(id, other(this.myOrg), v) - (BAD.has(id) ? 5 : 0);
    if (prof === 'diplomat') {
      const tiers: [string[], number][] = [
        [[...COMBAT_ITEMS], 3.5],
        [['bag_a', 'bag_b', 'coat', 'chaplet'], 3],
        [['victory_a', 'victory_b'], 2.5],
      ];
      const give = [...hand].sort((a, b) => own(a.id) - own(b.id))[0];
      for (const [ids, score] of tiers) {
        for (const p of this.others(v)) {
          if (this.pAlly(p) >= 0.15) continue;
          const id = ids.find((x) => this.items.expected(p, (y) => y === x) >= 0.9);
          // Обмен с Дипломатом — это ещё и сброс моей худшей карты противнику.
          if (id) return { a: { type: 'trade', partner: p, uid: give.uid, diplomat: id } as Action, score: score + Math.max(0, this.giveScore(give.id, p, v)) };
        }
      }
      return null;
    }
    // Мародёр: союзник с двумя нашими предметами, а собираю я.
    if (this.collector(v) !== this.id) return null;
    for (const p of this.others(v)) {
      if (this.pAlly(p) <= 0.85) continue;
      if (this.items.expected(p, (x) => VICTORY[x] === this.myOrg) < 1.6) continue;
      const give = [...hand].filter((c) => !BAD.has(c.id) && VICTORY[c.id] !== this.myOrg).sort((a, b) => own(a.id) - own(b.id))[0];
      if (give) return { a: { type: 'trade', partner: p, uid: give.uid, marauder: true } as Action, score: 4 };
    }
    return null;
  }

  /**
   * Порядок карт для обязательного ответа противнику (автор): 1 — отдаю первым, 8 — держу до последнего.
   */
  private forcedGiveRank(id: string, v: PlayerView): number {
    if (id === 'shackles' && this.shacklesFor) return 1.5; // держу за союзника — последними из плохих (автор, партия 64)
    if (BAD.has(id) || id === 'bribe') return 1;
    if (['brick', 'hammer', 'monocle', 'privilege'].includes(id)) return 2;
    if (['compass', 'sextant', 'casket', 'mirror'].includes(id)) return 3;
    if (VICTORY[id] === this.myOrg) return v.me!.hand.filter((c) => VICTORY[c.id] === this.myOrg).length >= 3 ? 8 : 4;
    if (id === 'throwing_knives' || id === 'whip') return 5;
    if (id === 'dagger' || id === 'gloves') return 6;
    if (RETURNS.has(id) || id === 'poison_ring') return 7;
    if (BAGS[id] || VICTORY[id]) return 8;
    return 4;
  }

  /** Игрок уже смотрел кого-то (Монокль, Шпион, Грамота, победа в стычке). */
  private lookedAny(p: PlayerId): boolean {
    for (const k of this.looked) if (k.startsWith(p + '|')) return true;
    return false;
  }

  /** Начало партии: никто никого толком не знает (автор: копить карты, разовое не тратить). */
  private early(): boolean {
    return this.b!.bestTeam().p < 0.6;
  }

  /** Перекупщик: добавляю свою самую плохую для нас карту (она уйдёт противнику). */
  private resellerAdd(v: PlayerView): string {
    const hand = v.me!.hand.filter((c) => c.id !== 'lock' && c.id !== 'will' && !(c.id === 'bribe' && v.me!.bribe));
    const score = (id: string) => this.value(id, this.myOrg, v) + this.value(id, other(this.myOrg), v) * 0.5 - (BAD.has(id) ? 5 : 0);
    hand.sort((a, b) => score(a.id) - score(b.id));
    return hand[0].uid;
  }

  /** Перекупщик: лучшее для нас себе, противникам — худшее для них; ни одна карта не возвращается владельцу. */
  private resellerAssign(v: PlayerView, priv: any): Record<string, PlayerId> {
    const cards: { uid: string; id: string; owner: PlayerId }[] = priv.cards;
    const pkg: string[] | null = priv.marauderPackage;
    const units: { uids: string[]; ids: string[]; owner: PlayerId }[] = [];
    for (const c of cards) {
      if (pkg && pkg.includes(c.uid)) {
        const u = units.find((x) => x.uids.some((y) => pkg.includes(y)));
        if (u) { u.uids.push(c.uid); u.ids.push(c.id); continue; }
      }
      units.push({ uids: [c.uid], ids: [c.id], owner: c.owner });
    }
    const people = [...new Set(cards.map((c) => c.owner))];
    if (!people.includes(this.id)) people.push(this.id);
    const unitScore = (u: { ids: string[] }, to: PlayerId) =>
      u.ids.reduce((s, id) => s + (to === this.id ? this.value(id, this.myOrg, v) : -this.value(id, other(this.myOrg), v) * (1 - this.pAlly(to)) + this.value(id, this.myOrg, v) * this.pAlly(to)), 0);
    let best: { val: Record<string, PlayerId>; s: number } | null = null;
    const perm = (arr: PlayerId[]): PlayerId[][] => (arr.length <= 1 ? [arr] : arr.flatMap((x, i) => perm([...arr.slice(0, i), ...arr.slice(i + 1)]).map((r) => [x, ...r])));
    for (const order of perm(people)) {
      if (units.some((u, i) => order[i] === u.owner)) continue;
      const sc = units.reduce((s, u, i) => s + unitScore(u, order[i]), 0);
      if (!best || sc > best.s) {
        const val: Record<string, PlayerId> = {};
        units.forEach((u, i) => u.uids.forEach((x) => (val[x] = order[i])));
        best = { val, s: sc };
      }
    }
    return best!.val;
  }

  /** У меня хватает своих предметов, но для объявления не хватает уверенности. */
  private readyButUnsure(v: PlayerView): boolean {
    const need = this.b!.pMinority() > 0.5 ? 2 : 3;
    if (this.myItemCount(v) < need) return false;
    const plan = this.declarePlan(v);
    return !!plan && plan.p < this.declareNeed(v, plan);
  }

  /** Руку игрока видел недавно — Грамота сейчас ничего нового не даст. */
  private privilegeGain(p: PlayerId, v: PlayerView): number {
    const at = this.sawHandAt.get(p);
    return at !== undefined && v.turnNumber - at < 12 ? 0 : 1;
  }

  /** Карта недавно пришла от этого игрока: не возвращаем её туда-обратно (кроме явного противника). */
  private bounceBack(id: string, p: PlayerId, v: PlayerView): number {
    const g = this.gotFrom.get(id);
    if (!g || g.from !== p || v.turnNumber - g.turn > 12) return 0;
    // Сумку союзнику туда-обратно передавать полезно: оба добирают карты.
    if (BAGS[id] && this.pAlly(p) > 0.85) return 0;
    return this.pAlly(p) < 0.2 && BAD.has(id) ? 0 : 3;
  }

  private hand(v: PlayerView, p: PlayerId): number {
    return v.players.find((x) => x.id === p)!.handCount;
  }

  private bestTrade(v: PlayerView, myAttack = -Infinity): { a: Action; score: number } | null {
    // Взятку в обмен не предлагаем вовсе: её никто не примет, а ход пропадёт (автор).
    const hand = v.me!.hand.filter((c) => c.id !== 'lock' && c.id !== 'will' && c.id !== 'bribe');
    if (!hand.length) return null;
    const col = this.collector(v);
    const teamKnown = this.b!.bestTeam().p > 0.85;
    let best: { a: Action; score: number } | null = null;
    // Лучший обмен с уверенным союзником картой, которую ему не вредно получить.
    let bestAlly: { a: Action; score: number } | null = null;
    const hasBag = v.deckCount > 0 && hand.some((c) => BAGS[c.id]);
    const politeUids = new Set<string>();
    for (const p of this.others(v)) {
      const pA = this.pAlly(p);
      const refused = this.refusals.get(p) ?? 0;
      for (const c of hand) {
        let s = this.giveScore(c.id, p, v);
        const raw = s;
        // Обменные свойства, которые сыграю я: Монокль — узнать принадлежность, Грамота — руку.
        if (c.id === 'monocle') s += 6 * this.uncertainty(p);
        if (c.id === 'privilege') s += this.privilegeGain(p, v) * (2 + (pA > 0.7 ? 2 : 0) + 2 * this.uncertainty(p));
        s -= this.bounceBack(c.id, p, v);
        if (BAGS[c.id] && v.deckCount > 0) {
          // Сумка даёт мне добрать карту; отдать её союзнику — первый приоритет (автор).
          // Союзник известен — Сумку ему в первую очередь (они с союзником добирают карты по очереди),
          // но сильная атака важнее (автор: пользоваться атакующей позицией).
          s += 1 + 6 * Math.max(0, pA - 0.5) * 2 + (pA > 0.85 ? 14 : 0); // автор (партия 53): Сумка союзнику — первая, Грамота её не перебивает
          // Правило вежливости: по Сумке в команде, пока в колоде 5+ карт. Обе Сумки у нашей команды —
          // отдаю противнику Сумку своей организации (Сумку противника оставляем себе).
          if (this.teamBags(v) >= 2 && v.deckCount >= 5) {
            if (pA < 0.3) s += BAGS[c.id] === this.myOrg ? 25 : 10;
            else s -= 10;
          }
        }
        // Правило вежливости, просьба (автор, партия 72): у нашей команды нет Сумок, у противника есть —
        // предлагаю ему не очень плохую карту (Монокль, Грамоту, Молот…), в ответ он отдаёт Сумку.
        const polite = POLITE_ASK.has(c.id) && v.deckCount >= 5 && pA < 0.3 && this.teamBags(v) < 0.3 && this.items.expected(p, (x) => !!BAGS[x]) >= 0.5;
        if (polite) {
          s += 9;
          politeUids.add(`${p}:${c.uid}`);
        }
        // Куртка: сменить свою слабую или использованную профессию; Чётки — помочь в этом союзнику.
        // Есть Сумка — сначала Сумка; нет — смена профессии важнее прочих обменов (автор, партия 27).
        const fix = this.profFixBonus(c.id, p, v);
        if (fix > 0) s += hasBag ? 4 : fix;
        else if (c.id === 'coat' && this.myProfWeak(v)) s += 4;
        // Своя профессия хорошая — Куртку можно передать союзнику (свою не меняю), пусть он сменит свою.
        else if (c.id === 'coat' && pA > 0.85) s += 3;
        // Ожидаемый ответ: союзник с одним своим предметом может прислать его мне.
        // Собирающий просит предметы у союзников (предлагает им ненужную карту).
        if (col === this.id && pA > 0.85 && !VICTORY[c.id] && this.value(c.id, this.myOrg, v) < 3)
          s += 6 * Math.min(1, this.expectedItems(p, this.myOrg, v));
        // Середина игры: обмен с союзником почти всегда полезнее, чем совать плохую карту противнику.
        if (pA > 0.85 && teamKnown) s += 0.3;
        // У союзника Сумка — предлагаю ему обмен ненужной картой, чтобы он мог отдать Сумку в ответ (автор).
        if (pA > 0.85 && v.deckCount > 0 && !BAGS[c.id] && this.value(c.id, this.myOrg, v) < 3 && this.items.expected(p, (x) => !!BAGS[x]) >= 0.7) s += 4;
        // «Хранитель»: чужой победный предмет — союзнику-Великому мастеру, у него его отнимут в последнюю очередь.
        if (VICTORY[c.id] === other(this.myOrg) && pA > 0.85 && this.myProf(v) !== 'grand_master' && this.theirProf(p, v) === 'grand_master') s += 4;
        // Сам атаковать не уверен — боевые предметы отдаю союзнику, который атакует (автор, партия 14).
        if (COMBAT_ITEMS.has(c.id) && pA > 0.85 && myAttack < 1 && this.isAttacker(p, v)) s += 3;
        // Талмуд: закрыть свою использованную сильную профессию, поменявшись с союзником.
        // Великая троица в команде должна работать (автор): использовал — Талмудом отдаю её союзнику свежей.
        // Противник скорее откажет.
        const pAccept = BAD.has(c.id) || polite ? 1 : Math.max(0.15, pA + 0.3 * (1 - pA) - 0.25 * refused);
        s = s * pAccept;
        const k = `${p}:${c.id}`;
        s -= 1.5 * (this.offered.get(k) ?? 0);
        if (!best || s > best.score) best = { a: { type: 'trade', partner: p, uid: c.uid }, score: s };
        if (pA > 0.85 && !BAD.has(c.id) && raw > -3 && (!bestAlly || s > bestAlly.score)) bestAlly = { a: { type: 'trade', partner: p, uid: c.uid }, score: s };
      }
    }
    // Монокль — проверить потенциального союзника, важнее любого другого обмена (автор, партия 21).
    const mono = hand.find((c) => c.id === 'monocle');
    if (mono) {
      const cand = this.others(v)
        .filter((p) => !this.hardKnown(p) && !this.monocleRefused.has(p) && (this.offered.get(`${p}:monocle`) ?? 0) < 2)
        .sort((a, b) => this.pAlly(b) - this.pAlly(a))[0];
      if (cand) return { a: { type: 'trade', partner: cand, uid: mono.uid }, score: Math.max(best?.score ?? 0, 2) };
    }
    // Правило автора: обмен с союзником важнее, чем сбросить плохую карту противнику. Просьба о Сумке по вежливости — не сброс.
    const bt = best?.a as any;
    if (bestAlly && best && best !== bestAlly && bestAlly.score > -2 && !politeUids.has(`${bt.partner}:${bt.uid}`)) {
      const b = best.a as Extract<Action, { type: 'trade' }>;
      const bc = hand.find((x) => x.uid === b.uid)!;
      // Автор (партия 37): обмен с союзником гораздо важнее, чем совать плохую карту противнику —
      // союзник получает ход для своих карт. Обмен занимает место сброса и с атакой сравнивается так же.
      if (this.pAlly(b.partner) <= 0.85 && BAD.has(bc.id)) return { a: bestAlly.a, score: Math.max(bestAlly.score + 0.5, best.score) };
      // Оценка — своя, а не от сброса: иначе обмен с союзником перебивает выгодную атаку (партия 12).
      if (this.pAlly(b.partner) <= 0.85 && best.score - bestAlly.score < 6)
        return { a: bestAlly.a, score: Math.max(bestAlly.score, 1) + 0.5 };
    }
    return best;
  }

  private bestAttack(v: PlayerView, only?: PlayerId): { a: Action; score: number; pWin: number } | null {
    let best: { a: Action; score: number; pWin: number } | null = null;
    const mine = this.myItemCount(v);
    for (const p of this.others(v)) {
      if (only && p !== only) continue;
      const pA = this.pAlly(p);
      if (pA > 0.6) continue;
      const est = this.combatEstimate(this.id, p, v);
      // Известные боевые предметы и профессия защищающегося (Перчатки, Великий мастер и т.п.) — автор.
      // Известные предметы поддержки (автор: помнить, где лежит боёвка): Метательные ножи — за атаку, Хлыст — за защиту,
      // Сети — против чужой поддержки; вес — вероятность, что игрок встанет на эту сторону.
      let sup = 0;
      for (const q of this.others(v)) {
        if (q === p) continue;
        const has = (id: string) => Math.min(1, this.items.expected(q, (x) => x === id));
        const br = this.bribeOf(q, v);
        const pb = br && (br.briber === this.id || br.briber === p) ? br.p : 0;
        const onAtt = (1 - pb) * this.pAlly(q) * (1 - this.b!.pSame(q, p)) + (br?.briber === this.id ? pb : 0);
        const onDef = (1 - pb) * this.b!.pSame(q, p) * (1 - this.pAlly(q)) + (br?.briber === p ? pb : 0);
        sup += onAtt * (has('throwing_knives') + has('net')) - onDef * (has('whip') + has('net'));
        // Открытый Телохранитель поддержки — многоразовые +1 своей стороне (автор, партия 65).
        if (this.theirProf(q, v) === 'bodyguard') sup += onAtt - onDef;
        // Неизвестные карты в руке могут оказаться боевыми (автор, партия 68: к концу партии руки полные).
        sup += (onAtt * 0.05 - onDef * 0.06) * this.unknownCards(q, v);
      }
      const hidden = 0.07 * this.unknownCards(p, v);
      const margin = est.att + this.myBoost('att', v) + sup - est.def - this.theirBoost(p, 'def', v) - hidden - 0.3;
      // Исходы: ничья вероятна при равных силах (1 на 1 без карт — ничья, атакующий добирает карту).
      let pTie = 0.65 * Math.exp(-margin * margin * 1.5);
      let pWin = (1 - pTie) / (1 + Math.exp(-1.8 * margin));
      let pLose = 1 - pTie - pWin;
      // Кольцо с ядом: ничья достаётся владельцу Кольца.
      const ringThem = Math.min(1, this.items.expected(p, (x) => x === 'poison_ring'));
      const ringMe = v.me!.hand.some((c) => c.id === 'poison_ring') ? 1 : 0;
      // Автор (партия 68): Кольцо не гарантирует победу — до ничьей противник может успеть сыграть свой предмет. Считаем наполовину.
      if (ringMe) { const k = 0.5 * (1 - ringThem); pWin += pTie * k; pTie *= 1 - k; }
      else if (ringThem) { const k = 0.5 * ringThem; pLose += pTie * k; pTie *= 1 - k; }
      const myItemsThere = this.expectedItems(p, this.myOrg, v);
      const theirItems = this.expectedItems(p, other(this.myOrg), v);
      // Автор (партия 69): чужие победные предметы нужны, пока у нашей команды их меньше двух (чужая Сумка тоже считается).
      const isTheirs = (x: string) => VICTORY[x] === other(this.myOrg) || BAGS[x] === other(this.myOrg);
      const theirOurs = v.me!.hand.filter((c) => isTheirs(c.id)).length +
        this.others(v).filter((q) => this.pAlly(q) > 0.85).reduce((a, q) => a + this.items.expected(q, isTheirs), 0);
      let loot = Math.min(1, myItemsThere) * 10 + Math.min(1, theirItems) * (theirOurs >= 2 ? 2 : 6);
      // Видел руку противника (победил его): есть боевые предметы — есть зачем зайти ещё раз. Хлыст и Метательные ножи — не повод.
      loot += Math.min(4, 2.5 * this.items.expected(p, (x) => LOOT_COMBAT.has(x)));
      // Ром, Куртка, Компас, Шкатулка — тоже повод зайти ещё раз (автор).
      loot += Math.min(2, 1.5 * this.items.expected(p, (x) => LOOT_MINOR.has(x)));
      // Автор (партия 68): Телохранитель в защите себе не помогает — его атакую, чтобы забрать полезное.
      const targetProf = this.theirProf(p, v);
      if (targetProf === 'bodyguard' && pA < 0.25) loot += 3;
      // Предметы для победы собраны, не хватает уверенности в составе — нужна твёрдая информация.
      const ready = this.readyButUnsure(v);
      const info = 8 * this.uncertainty(p) + (ready && !this.hardKnown(p) ? 8 : 0);
      const gain = (1 - pA) * Math.max(loot * (pA < 0.25 ? 1 : 0.6), info) - Math.max(0, pA - 0.3) * 6;
      // Автор (партия 68): чужой победный предмет у меня при пустой колоде — остальные почти наверняка у противника,
      // проиграть его — отдать им недостающий.
      const theirsHeld = v.me!.hand.filter((c) => VICTORY[c.id] === other(this.myOrg)).length;
      const loseCost = (1 - pA) * (3 + mine * 4 + (v.deckCount === 0 ? 6 : v.deckCount < 5 ? 3 : 0) * theirsHeld);
      // Ничья: добор верхней карты колоды (может оказаться нашим предметом).
      const tieVal = v.deckCount > 0 ? 1.5 + (10 * this.expectedInDeck(this.myOrg, v)) / v.deckCount : 0;
      let s = pWin * gain + pTie * tieVal - pLose * loseCost - Math.max(0, pA - 0.45) * 8;
      // Затянувшаяся партия: команды держат чужие предметы, победа возможна только отбором — нападаем смелее.
      if (pA < 0.2 && v.turnNumber > 120) s += Math.min(5, (v.turnNumber - 120) / 40);
      // Недавно проиграл этому игроку, а преимущества с тех пор не прибавилось — не нападаю (автор).
      const lost = this.lostTo.get(p);
      if (lost && v.turnNumber - lost.turn < 30 && this.myBoost('att', v) <= lost.boost) s -= 6;
      const last = this.lastAttackTurn.get(this.id);
      if (last !== undefined && v.turnNumber - last < 2) s -= 1;
      // «Хранитель» (автор, партия 20): Великий мастер почти не нападает — он держит чужие победные предметы под защитой.
      if (this.myProf(v) === 'grand_master') s -= 2;
      // Автор: в начале, пока никто никого не знает, атаки ради ничьей нужны; потом — без уверенности не атакуем.
      if (v.deckCount > 0 && pWin < 0.6 && this.b!.bestTeam().p >= 0.6) s = Math.min(s, 0.3);
      // Автор (партия 68): подставляться под Телохранителя в защите цели — как атаковать Великого мастера: только с большой уверенностью.
      const guarded = targetProf === 'grand_master' ||
        this.others(v).some((q) => q !== p && this.theirProf(q, v) === 'bodyguard' && this.b!.pSame(q, p) * (1 - this.pAlly(q)) > 0.5);
      if (guarded && pWin < 0.8 && pA < 0.5) s -= 8;
      if (!best || s > best.score) best = { a: { type: 'attack', target: p }, score: s, pWin };
    }
    return best;
  }

  // ---------- обмен

  private onTradeResponse(v: PlayerView, pub: any, priv: any): Action {
    const from: PlayerId = pub.from;
    const offered: Card = priv.offered;
    // Сам предложенный предмет — свидетельство.
    if (!this.trade || this.trade.from !== from || (this as any)._evid !== v.prompt!.timerId) {
      (this as any)._evid = v.prompt!.timerId;
      this.cardEvidence(from, offered.id, 1);
    }
    const legal: string[] = priv.legal;
    const pA = this.pAlly(from);
    const handById = new Map(v.me!.hand.map((c) => [c.uid, c]));
    const mine = this.myItemCount(v);
    // Автор (партия 72): я собрал наши победные предметы — Коррозию и Жемчужину отдаю союзнику, чтобы объявить самому.
    // Правило вежливости, ответ (автор, партия 72): противник предложил не плохую карту, а у нашей команды обе Сумки —
    // отдаю ему Сумку, лучше со своим победным предметом.
    if (v.deckCount >= 5 && pA < 0.3 && priv.count === 1 && !BAD.has(offered.id) && offered.id !== 'bribe' && this.teamBags(v) >= 2) {
      const bags = legal.filter((uid) => BAGS[handById.get(uid)!.id]).sort((a, b) => Number(BAGS[handById.get(b)!.id] === this.myOrg) - Number(BAGS[handById.get(a)!.id] === this.myOrg));
      if (bags.length) return { type: 'respond', uids: [bags[0]] };
    }
    const junk = pA > 0.85 ? this.junkForAlly(v) : null;
    if (junk && legal.includes(junk.uid) && priv.count === 1) return { type: 'respond', uids: [junk.uid] };
    // Ответ: самые выгодные для команды карты.
    // Взятку союзнику в ответ не отдаём совсем (решение автора от 10.12).
    const hasBag = v.deckCount > 0 && legal.some((uid) => BAGS[handById.get(uid)!.id]);
    const hasFx = legal.some((uid) => TRADE_EFFECT.has(handById.get(uid)!.id));
    const scored = legal
      .filter((uid) => !(handById.get(uid)!.id === 'bribe' && pA > 0.5))
      .map((uid) => {
        const c = handById.get(uid)!;
        let s = this.giveScore(c.id, from, v);
        // Союзник просит (предложил не свой предмет), а у меня один свой предмет — отдаю ему.
        if (VICTORY[c.id] === this.myOrg && from === this.collector(v) && from !== this.id && pA > 0.85) s += 4;
        if (VICTORY[c.id] && pA > 0.85) {
          // Автор (партии 58, 63): не пинг-понг — победный предмет, который этот союзник только что отдал мне, в ответ не возвращаю.
          const got = this.gotFrom.get(c.id);
          if (got && got.from === from && v.turnNumber - got.turn <= 8) s -= 25;
          // У меня 2+ наших предмета — коплю, отдаю только если это лучший из вариантов.
          if (VICTORY[c.id] === this.myOrg && mine >= 2) s -= 8;
        }
        if (c.id === 'monocle') s += 6 * this.uncertainty(from);
        if (c.id === 'privilege') s += this.privilegeGain(from, v) * (2 + 2 * this.uncertainty(from));
        // Отвечать той же картой (Кубок на Кубок) — пустой обмен.
        if (c.id === offered.id) s -= 3;
        // Союзнику в ответ — Сумку (оба добираем карты), если её можно отдать. Автор (партия 53): порядок ответа
        // союзнику — Сумка, потом смена профессии, потом наш победный предмет.
        if (BAGS[c.id] && v.deckCount > 0 && pA > 0.85) s += 30;
        // Связка Сумка + Зеркало (автор, партия 17): союзник даёт Сумку, отвечаю Зеркалом — и сам добираю по её свойству.
        if (c.id === 'mirror' && BAGS[offered.id] && v.deckCount > 1 && pA > 0.85) s += 9;
        // Автор (партия 68): есть и Завещание, и Шкатулка — одно отдаю союзнику в ответ (важнее Зеркала, Сумка в ответ — важнее всего).
        if ((c.id === 'will' || c.id === 'casket') && pA > 0.85 && v.me!.hand.some((x) => x.id === 'will') && v.me!.hand.some((x) => x.id === 'casket'))
          s += c.id === 'will' ? 12 : 11;
        // Нет Сумки для ответа — в приоритете смена профессии (автор, партия 27).
        if (!hasBag) {
          const fix = this.profFixBonus(c.id, from, v);
          if (fix > 0) s += fix + 10;
        }
        // Автор (партия 40): пока никто никого не знает, Сумку не отдаю и в ответ.
        if (BAGS[c.id] && v.deckCount > 0 && this.early()) s -= 20;
        return { uid, s };
      })
      .sort((a, b) => b.s - a.s);
    // Автор (партии 58, 63): союзнику в ответ карта с обменным свойством лучше победного предмета.
    if (pA > 0.85 && hasFx) {
      const fxBest = Math.max(...scored.filter((x) => TRADE_EFFECT.has(handById.get(x.uid)!.id)).map((x) => x.s));
      for (const x of scored) if (VICTORY[handById.get(x.uid)!.id]) x.s = Math.min(x.s, fxBest - 1);
      scored.sort((a, b) => b.s - a.s);
    }
    // Автор (партия 29–36): ответ уверенному противнику обязателен — отдаю по порядку, от ненужного к ценному.
    if (!priv.canRefuse && pA < 0.15 && legal.length >= priv.count) {
      const ranked = legal
        .map((uid) => ({ uid, r: this.forcedGiveRank(handById.get(uid)!.id, v), val: this.value(handById.get(uid)!.id, this.myOrg, v) }))
        .sort((a, b) => a.r - b.r || a.val - b.val);
      const uids = ranked.slice(0, priv.count).map((x) => x.uid);
      const c0 = handById.get(uids[0])!;
      this.myTradeCard = { id: c0.id, partner: from };
      return { type: 'respond', uids };
    }
    const resp = scored.slice(0, priv.count).map((x) => x.uid);
    const gain = this.value(offered.id, this.myOrg, v, mine) + (offered.id === 'monocle' || offered.id === 'privilege' ? -1.5 * (1 - pA) : 0);
    const respCost = scored.slice(0, priv.count).reduce((s, x) => s + x.s, 0);
    // Автор (партии людей, №20): колода пуста и я объявлю победу в свой ход — обмен только мешает.
    // Коррозию и Чёрную жемчужину при этом отдаю в ответ, прочее не трогаю.
    if (v.deckCount === 0 && this.readyToDeclare(v)) {
      const junk = legal.filter((uid) => ['corrosion', 'black_pearl'].includes(handById.get(uid)!.id));
      if (junk.length >= priv.count) return { type: 'respond', uids: junk.slice(0, priv.count) };
      if (priv.canRefuse) return { type: 'refuse' };
    }
    // Взятку не принимаем никогда: принявший обязан поддержать того, кто её дал (решение автора от 10.12).
    if (priv.canRefuse && offered.id === 'bribe') return { type: 'refuse' };
    if (priv.canRefuse) {
      const total = gain + respCost;
      // Противнику отказываем, если обмен не выгоден явно.
      if (total < (pA > 0.6 ? -3 : 0.5)) return { type: 'refuse' };
    }
    if (resp.length < priv.count) return priv.canRefuse ? { type: 'refuse' } : { type: 'respond', uids: legal.slice(0, priv.count) };
    const c = handById.get(resp[0])!;
    this.myTradeCard = { id: c.id, partner: from };
    return { type: 'respond', uids: resp };
  }

  private onTradeEffect(v: PlayerView, priv: any): Action {
    if (!priv.possible) return { type: 'choose', value: { use: false } };
    const target: PlayerId = priv.target;
    const pA = this.pAlly(target);
    const myProf = v.me!.profession;
    const myRank = (myProf.used && profDef(myProf.id).oncePerGame) ? 0 : PROF_RANK[myProf.id] ?? 3;
    let use = false;
    let dir: 1 | -1 = 1;
    switch (priv.card) {
      case 'bag_a':
      case 'bag_b':
      case 'monocle':
      case 'privilege':
        use = true;
        break;
      case 'coat':
        use = myRank < 4;
        break;
      case 'chaplet':
        // Чётки — помочь союзнику сменить слабую или использованную профессию.
        use = pA > 0.75 && this.theirProfWeak(v, target);
        break;
      case 'tome':
        if (pA > 0.85 && (this.usedStrong(v) || this.theirUsedStrong(v, target))) {
          use = true;
          break;
        }
      // falls through
      case 'brick': {
        const t = v.players.find((p) => p.id === target)!;
        const theirRank = t.professionRevealed ? PROF_RANK[t.profession ?? ''] ?? 3 : 4;
        use = myRank < 3 && theirRank > myRank && pA < 0.5;
        break;
      }
      case 'sextant': {
        // Направление, в котором мой сосед скорее союзник (ему я отдам карту).
        const n = v.players.length;
        const i = v.players.findIndex((p) => p.id === this.id);
        const next = v.players[(i + 1) % n].id;
        const prev = v.players[(i - 1 + n) % n].id;
        dir = this.pAlly(next) >= this.pAlly(prev) ? 1 : -1;
        use = Math.max(this.pAlly(next), this.pAlly(prev)) > 0.6;
        break;
      }
      case 'compass': {
        // Развернуть ход, если так следующим ходит союзник (или я), а не вероятный противник.
        const n = v.players.length;
        const i = v.players.findIndex((p) => p.id === v.currentPlayer);
        const at = (k: number) => v.players[(((i + k) % n) + n) % n].id;
        const pa = (p: PlayerId) => (p === this.id ? 1 : this.pAlly(p));
        const nextNow = at(v.direction);
        const nextRev = at(-v.direction);
        use = pa(nextRev) - pa(nextNow) > 0.35;
        break;
      }
    }
    return { type: 'choose', value: { use, dir } };
  }

  // ---------- стычка

  private onSupport(v: PlayerView, pub: any, priv: any): Action {
    const sides: string[] = priv.sides;
    const att: PlayerId = pub.attacker;
    const def: PlayerId = pub.defender;
    if (sides.length === 1) {
      // Взятка заставляет поддержать противника против союзника — отменяю бой Священником (автор).
      const forced = sides[0] === 'att' ? att : sides[0] === 'def' ? def : null;
      const otherMain = forced === att ? def : att;
      if (priv.priest && forced && this.pAlly(forced) < 0.3 && this.pAlly(otherMain) > 0.7) return { type: 'playProfession' };
      return { type: 'support', side: sides[0] as any };
    }
    const pa = this.pAlly(att);
    const pd = this.pAlly(def);
    // Священник: отменить стычку, если противник атакует союзника, похоже, побеждает (с учётом известных
    // предметов и Кольца с ядом) и союзнику есть что терять (автор, партия 27).
    if (priv.priest && pa < 0.3 && pd > 0.7) {
      const t = pub.totals ?? { att: 1, def: 1 };
      const margin = t.def + this.theirBoost(def, 'def', v) - t.att - this.theirBoost(att, 'att', v);
      const valuable = this.items.expected(def, (x) => this.isValuable(x)) >= 0.5 || this.hand(v, def) >= 4;
      if (this.priestLosing(margin, att, def, v) && valuable) return { type: 'playProfession' };
    }
    // Автор (партия 40+): атакующий с известной многоразовой боёвкой (Кинжал) грабит одного и того же —
    // прикрываю защищающегося до ничьей, если атакующий не мой уверенный союзник, а защищающийся не уверенный враг.
    if (pa < 0.85 && pd >= 0.15 && sides.includes('def') && this.items.expected(att, (x) => x === 'dagger') >= 0.8) {
      const t = pub.totals ?? { att: 1, def: 1 };
      const attT = t.att + 1;
      const defT = t.def + (this.items.expected(def, (x) => x === 'gloves') >= 0.8 ? 1 : 0);
      if (attT > defT) return { type: 'support', side: 'def' };
    }
    if (pa - pd > 0.35 && pa > 0.6) return { type: 'support', side: 'att' };
    if (pd - pa > 0.35 && pd > 0.6) return { type: 'support', side: 'def' };
    return { type: 'support', side: 'none' };
  }

  private onDefenderPriest(v: PlayerView, pub: any, priv: any): Action {
    if (!priv.priest) return { type: 'ok' };
    const att: PlayerId = pub.attacker;
    if (this.pAlly(att) > 0.85) return { type: 'ok' }; // союзник ходит в ничью ради карты
    const est = this.combatEstimate(att, this.id, v);
    // Автор (партия 27): Священник в защите — если, скорее всего, проигрываю (известные боевые предметы, Кольцо с ядом
    // у атакующего) и теряю ценное: любой победный предмет (свой или противника), Сумку или боевой предмет.
    const margin = est.def + this.myBoost('def', v) - est.att - this.theirBoost(att, 'att', v);
    const valuable = v.me!.hand.some((c) => this.isValuable(c.id));
    if (this.priestLosing(margin, att, this.id, v) && valuable) return { type: 'playProfession' };
    return { type: 'ok' };
  }

  /** Игрок взял карту из колоды. Если состав колоды известен — у него одна из этих карт (одна — значит точно она). */
  private drewFromDeck(p: PlayerId): void {
    const pool = this.deckPool;
    if (!pool || !pool.length) return;
    if (p === this.id) return; // свою карту увижу в личном журнале
    if (pool.length === 1) {
      this.items.gained(p, pool[0]);
      pool.length = 0;
      return;
    }
    for (const id of new Set(pool)) this.items.gainedMaybe(p, id, pool.filter((x) => x === id).length / pool.length);
  }

  /** Ценное, что жалко отдать победителю: победные предметы (любые), Сумки, боевые предметы. */
  private isValuable(id: string): boolean {
    return !!VICTORY[id] || !!BAGS[id] || COMBAT_ITEMS.has(id);
  }

  /** Защита, скорее всего, проигрывает: margin = защита − атака с известными прибавками. Ничья проиграна, если у
   *  атакующего известное Кольцо с ядом (а у защищающегося нет). У атакующего 2+ предмета — Священник ещё и заберёт
   *  один, поэтому играем и при равенстве (автор). */
  private priestLosing(margin: number, att: PlayerId, def: PlayerId, v: PlayerView): boolean {
    const ringAtt = this.items.expected(att, (x) => x === 'poison_ring') >= 0.5;
    const ringDef = def === this.id ? v.me!.hand.some((c) => c.id === 'poison_ring') : this.items.expected(def, (x) => x === 'poison_ring') >= 0.5;
    if (margin < -0.3) return true;
    if (margin < 0.3 && ringAtt && !ringDef) return true;
    return margin < 0.3 && !ringDef && this.hand(v, att) >= 2 && v.deckCount < 20;
  }

  private onQuietPoll(v: PlayerView, pub: any): Action {
    const pa = this.pAlly(pub.attacker);
    const pd = this.pAlly(pub.defender);
    if (Math.abs(pa - pd) > 0.5 && Math.max(pa, pd) > 0.7) return { type: 'choose', value: 'full' };
    return { type: 'choose', value: 'ok' };
  }

  /** За кого я в текущей стычке: 'att' / 'def' / null. */
  private myCombatSide(c: any): 'att' | 'def' | null {
    if (c.attacker === this.id) return 'att';
    if (c.defender === this.id) return 'def';
    const sp = (c.supporters ?? []).find((x: any) => x.p === this.id);
    return sp ? sp.side : null;
  }

  /** Какую сторону бот хочет видеть победителем: 'att' / 'def' / null. */
  private wantedSide(c: any): 'att' | 'def' | null {
    const mySide = this.myCombatSide(c);
    // Поддерживаю уверенного противника — значит, меня заставили (Взятка). Отработать её — только встать на его
    // сторону: помогать ему картами и профессией не нужно (партия 43: Альфа сыграл Иллюзиониста против своего).
    if (mySide && c.attacker !== this.id && c.defender !== this.id) {
      const main = mySide === 'att' ? c.attacker : c.defender;
      if (this.pAlly(main) < 0.15) return null;
    }
    if (mySide) return mySide;
    const pa = this.pAlly(c.attacker);
    const pd = this.pAlly(c.defender);
    if (pa - pd > 0.5 && pa > 0.75) return 'att';
    if (pd - pa > 0.5 && pd > 0.75) return 'def';
    return null;
  }

  private onWindow(v: PlayerView, pub: any, priv: any): Action | null {
    const w = pub.window;
    if (w === 'rum') return this.onRum(v, pub, priv);
    if (w === 'tradeIntervene') {
      // Перекупщик (автор): вмешиваемся только в обмен двух уверенных противников.
      // Учёный — по тому же принципу (автор).
      if ((priv.canIntervene === 'reseller' || priv.canIntervene === 'scientist') && this.pAlly(pub.from) < 0.15 && this.pAlly(pub.to) < 0.15) return { type: 'playProfession' };
      return { type: 'ok' };
    }
    const opts: any[] = priv.options ?? [];
    if (!opts.length) return { type: 'ok' };
    const c = pub; // publicCombat
    const want = this.wantedSide(c);
    if (!want) return { type: 'ok' };
    const t = c.totals as { att: number; def: number };
    const mineT = t[want];
    const theirT = t[want === 'att' ? 'def' : 'att'];
    const role = this.myCombatSide(c);
    // Стычка двух уверенных союзников — это ход в ничью ради карты (автор): ничего не играем.
    const allyOrMe = (p: PlayerId) => p === this.id || this.pAlly(p) > 0.85;
    if (allyOrMe(c.attacker) && allyOrMe(c.defender)) return { type: 'ok' };
    // Начало партии (автор): копим карты — разовое и Врача не тратим. Но если на меня напал игрок,
    // который уже кого-то смотрел, проигрывать ему рискованно: трачу, чтобы не проиграть (ничьей достаточно).
    const early = this.early();
    const threat = role === 'def' && this.lookedAny(c.attacker);
    const forced = c.forcedWinner as PlayerId | null;
    const wantedPlayer = want === 'att' ? c.attacker : c.defender;
    const otherPlayer = want === 'att' ? c.defender : c.attacker;

    if (w === 'afterResult') {
      // Кольцо с ядом при ничьей, Знаток ядов, Врач.
      const ring = opts.find((o) => o.id === 'poison_ring');
      if (ring && !forced && t.att === t.def) return { type: 'playItem', uid: ring.uid };
      // Ничья — не поражение (атакующий только добирает карту): Врача и Знатока ядов на неё не тратим (автор).
      const losing = forced ? forced === otherPlayer : theirT > mineT;
      if (!losing) return { type: 'ok' };
      const pm = opts.find((o) => o.id === 'poison_mixer');
      if (pm && this.pAlly(wantedPlayer) > 0.75 && this.pAlly(otherPlayer) < 0.3) return { type: 'playProfession', params: { winner: want } };
      const doc = opts.find((o) => o.id === 'doctor');
      // Врач — сильная профессия; играем, когда теряем ценное.
      // Автор (партия 27): как Священник, но после поражения — если проигравший теряет ценное
      // (любой победный предмет, Сумку или боевой предмет).
      const lossValuable = wantedPlayer === this.id
        ? v.me!.hand.some((x) => this.isValuable(x.id))
        : this.pAlly(wantedPlayer) > 0.8 && (this.items.expected(wantedPlayer, (x) => this.isValuable(x)) >= 0.5 || this.hand(v, wantedPlayer) >= 4);
      if (doc && this.pAlly(otherPlayer) < 0.3 && lossValuable && (!early || this.lookedAny(c.attacker))) return { type: 'playProfession' };
      return { type: 'ok' };
    }

    if (w === 'afterWinner') {
      const ins = opts.find((o) => o.id === 'insurer');
      return ins ? { type: 'playProfession' } : { type: 'ok' };
    }

    // Окно стычки: играем, только если наша сторона не выигрывает (берём самое дешёвое средство).
    // Стараемся победить и в защите (автор): ничья защищающемуся ничего не даёт, а победа в защите — лучший исход
    // (противник потратил ход и проиграл, а победитель смотрит карту или багаж). К тому же ничью может забрать
    // Кольцо с ядом атакующего (партия 21: Гамма держал Перчатки, Слав дважды взял ничью Кольцом).
    const losing = early && threat ? theirT > mineT : theirT >= mineT;
    if (!losing || forced === wantedPlayer) return { type: 'ok' };
    // Кольцо с ядом спасёт ничью позже: если я главный и с Кольцом, а сейчас ничья — ждём.
    if (t.att === t.def && (role === 'att' || role === 'def') && v.me!.hand.some((x) => x.id === 'poison_ring')) return { type: 'ok' };
    // Сколько не хватает: где достаточно ничьей (начало, угрожающий атакующий) — до ничьей, иначе до победы.
    // Кольцо с ядом у нашего бойца — ничья его (автор, партия 51): ничьей достаточно.
    const ringOurs = wantedPlayer === this.id ? v.me!.hand.some((x) => x.id === 'poison_ring') : this.items.expected(wantedPlayer, (x) => x === 'poison_ring') >= 0.7;
    const deficit = theirT - mineT + ((early && threat) || ringOurs ? 0 : 1);
    // Бои разыгрываем с минимальными затратами (автор): если у нашего главного бойца известно Кольцо с ядом
    // (а сейчас ничья) или своя прибавка закрывает разрыв — ничего не играю, пусть играет он.
    if (wantedPlayer !== this.id) {
      const ringAlly = this.items.expected(wantedPlayer, (x) => x === 'poison_ring') >= 0.7;
      if (t.att === t.def && ringAlly) return { type: 'ok' };
      // Ждём своего бойца, только пока он сам не ответил в этом окне: бот откладывает ответ, а не говорит «ок»
      // (иначе его «ок» окончательный). Боец уже пропустил — прибавки не будет, играю сам
      // (партия 14: Эпсилон ждал Двойника от kovan, а тот его не сыграл, и Метательные ножи остались в руке).
      // Уже сыгранное бойцом в этой стычке не ждём повторно (партия 51: ждал Головореза kovan, а он уже сыгран).
      const usedHere = ((c.played ?? []) as any[]).filter((e) => e.owner === wantedPlayer && ['dagger', 'gloves', 'thug', 'grand_master'].includes(e.id)).length;
      if (this.sureBoost(wantedPlayer, want, v) - usedHere >= deficit) {
        if (!v.prompt!.players.includes(wantedPlayer)) {
          // боец ответил — дальше по общим правилам
        } else {
          this.deferred = true;
          return null;
        }
      }
    }
    const played: any[] = c.played ?? [];
    const enemyBoosters = played.filter((e) => e.side !== want && ['dagger', 'gloves', 'throwing_knives', 'whip', 'shotgun', 'weather_vane'].includes(e.id));
    const enemySupporters = (c.supporters ?? []).filter((x: any) => x.side !== want).map((x: any) => x.p);
    const cost: Record<string, number> = {
      thug: 0.5, grand_master: 0.5, bodyguard: 0.5, // многоразовые: дёшево, но раскрывают профессию
      dagger: 1, gloves: 1, throwing_knives: 1, whip: 1,
      net: 1.5, weather_vane: 1.6, hypnotist: 1.2, leader: 1.2, shotgun: 2,
      illusionist: 2.5, duelist: 3, poison_mixer: 6,
    };
    const candidates: { id: string; a: Action; gain: number; cost: number }[] = [];
    // Победа ждёт пустой колоды: в атаке не играю предметы, которые возвращаются в колоду. Отбиваться — можно (автор).
    const keepDeck = want === 'att' && this.waitDeck(v);
    for (const o of opts) {
      if (keepDeck && o.kind === 'item' && RETURNS.has(o.id)) continue;
      if (early && !threat && o.kind === 'item' && RETURNS.has(o.id)) continue;
      let gain = 0;
      let params: any = {};
      switch (o.id) {
        case 'thug':
        case 'grand_master':
        case 'bodyguard':
        case 'dagger':
        case 'gloves':
        case 'throwing_knives':
        case 'whip':
          gain = 1;
          break;
        case 'shotgun':
          gain = Math.max(1, played.filter((e) => e.owner === this.id).reduce((s, e) => s + (e.value ?? 0), 0) + 1);
          break;
        case 'weather_vane': {
          const tgt = played.find((e) => e.side !== want && o.targets.includes(e.eid));
          if (!tgt) continue;
          params = { target: tgt.eid };
          gain = 2 * (tgt.value ?? 1);
          break;
        }
        case 'net': {
          const tgt = enemySupporters.find((p: PlayerId) => o.targets.includes(p));
          if (!tgt) continue;
          params = { target: tgt };
          gain = 1 + played.filter((e) => e.owner === tgt).reduce((s, e) => s + (e.value ?? 0), 0);
          break;
        }
        case 'hypnotist':
        case 'leader': {
          const tgt = enemySupporters.find((p: PlayerId) => o.targets.includes(p));
          if (!tgt) continue;
          params = { target: tgt };
          gain = (o.id === 'leader' ? 2 : 1) + played.filter((e) => e.owner === tgt).reduce((s, e) => s + (e.value ?? 0), 0);
          break;
        }
        case 'illusionist':
          gain = enemyBoosters.reduce((s, e) => s + (e.value ?? 1), 0) - played.filter((e) => e.side === want && ['dagger', 'gloves', 'throwing_knives', 'whip', 'shotgun', 'weather_vane'].includes(e.id)).reduce((s, e) => s + (e.value ?? 1), 0);
          if (gain <= 0) continue;
          break;
        case 'duelist':
          gain = enemySupporters.length - (c.supporters ?? []).filter((x: any) => x.side === want).length + 1;
          if (gain <= 0) continue;
          break;
        case 'poison_mixer':
          if (!(this.pAlly(wantedPlayer) > 0.75 && this.pAlly(otherPlayer) < 0.3)) continue;
          params = { winner: want };
          gain = 99;
          break;
        default:
          continue;
      }
      candidates.push({ id: o.id, a: o.kind === 'item' ? { type: 'playItem', uid: o.uid, params } : { type: 'playProfession', params }, gain, cost: cost[o.id] ?? 2 });
    }
    if (!candidates.length) return { type: 'ok' };
    // Сначала то, что закрывает разрыв, из этого — самое дешёвое; иначе — лучшее соотношение.
    const enough = candidates.filter((x) => x.gain >= deficit).sort((a, b) => a.cost - b.cost);
    if (enough.length) return enough[0].a;
    // Автор (партия 40): всего, что у меня есть, не хватает даже вместе — ничего не играю, берегу карты
    // (Гамма сыграл Двойника при 1:3, проигрыш остался проигрышем).
    if (candidates.reduce((s, x) => s + x.gain, 0) < deficit) {
      // Многоразовые профессии (Телохранитель, Головорез, Великий мастер) ничего не тратят — играю всегда,
      // остальное может добавить союзник (автор, партия 51).
      const free = candidates.find((x) => x.id === 'bodyguard' || x.id === 'thug' || x.id === 'grand_master');
      return free ? free.a : { type: 'ok' };
    }
    candidates.sort((a, b) => b.gain / b.cost - a.gain / a.cost);
    return candidates[0].a;
  }

  private onRum(v: PlayerView, pub: any, priv: any): Action {
    if (!priv.canPlayRum) return { type: 'ok' };
    const rum = v.me!.hand.find((c) => c.id === 'rum');
    if (!rum) return { type: 'ok' };
    const pl: PlayerId = pub.player;
    const prof: string = pub.profession;
    if (this.pAlly(pl) > 0.35) return { type: 'ok' };
    // Автор (партия 72): в стычке Ромом всегда поддерживаю свою сторону против Головореза, Телохранителя,
    // Великого мастера, Гипнотизёра и Предводителя противника. И против любой другой профессии, если без Рома проиграем.
    const c: any = v.combat;
    if (c && pl !== this.id) {
      const want = this.wantedSide(c);
      const sideOf = (p: PlayerId) => (p === c.attacker ? 'att' : p === c.defender ? 'def' : (c.supporters ?? []).find((x: any) => x.p === p)?.side);
      const theirs = sideOf(pl);
      if (want && theirs && theirs !== want) {
        if (['thug', 'bodyguard', 'grand_master', 'hypnotist', 'leader'].includes(prof)) return { type: 'playItem', uid: rum.uid };
        const t = c.totals ?? { att: 0, def: 0 };
        const ahead = t[want] >= t[want === 'att' ? 'def' : 'att'];
        if (ahead && ['duelist', 'illusionist', 'poison_mixer', 'doctor', 'priest'].includes(prof)) return { type: 'playItem', uid: rum.uid };
      }
    }
    const harmful: Record<string, number> = {
      poison_mixer: 3, doctor: 2, priest: 2, hypnotist: 2, leader: 2, duelist: 2, thug: 1, grand_master: 1, bodyguard: 1,
      thief: 2, spy: 1.5, strategist: 2, philosopher: 1.5, revolutionary: 1.5, diplomat: 2, marauder: 1.5, reseller: 1.5,
      scientist: 1, bureaucrat: 1, illusionist: 1.5, clairvoyant: 1, insurer: 0.5, unemployed: 0.5, parliamentarian: 1,
    };
    let score = (harmful[prof] ?? 1) * (1 - this.pAlly(pl));
    // В стычке Ром важен, только если исход ещё на кону.
    if (this.combat && ['thug', 'grand_master', 'bodyguard'].includes(prof)) score *= 0.8;
    return score >= 1.4 ? { type: 'playItem', uid: rum.uid } : { type: 'ok' };
  }

  private onWinnerChoice(v: PlayerView): Action {
    const c = this.combat;
    const loser = c ? (c.att === this.id ? c.def : c.att) : null;
    if (!loser) return { type: 'choose', value: 'info' };
    const u = this.uncertainty(loser);
    const pA = this.pAlly(loser);
    if (this.readyButUnsure(v) && !this.hardKnown(loser)) return { type: 'choose', value: 'info' };
    // Не ясно, кто он, — смотрим принадлежность; ясно, что противник, — забираем предмет.
    if (u > 0.55) return { type: 'choose', value: 'info' };
    if (pA < 0.5) return { type: 'choose', value: 'luggage' };
    // Союзник: можно забрать у него свой предмет (собрать у себя) или просто посмотреть багаж.
    return { type: 'choose', value: 'luggage' };
  }

  private onWinnerTake(v: PlayerView, priv: any): Action {
    const c = this.combat;
    const loser = c ? (c.att === this.id ? c.def : c.att) : null;
    const cards: Card[] = priv.cards;
    const takeable: string[] = priv.takeable;
    if (loser) this.items.see(loser, cards.map((x) => x.id));
    const pA = loser ? this.pAlly(loser) : 0.5;
    let best: { uid: string; s: number } | null = null;
    for (const x of cards) {
      if (!takeable.includes(x.uid)) continue;
      // Мне — ценность карты, ему — потеря.
      let s = this.value(x.id, this.myOrg, v) - pA * this.value(x.id, this.myOrg, v) + (1 - pA) * this.value(x.id, other(this.myOrg), v);
      // Правило вежливости: по Сумке в команде — у нас Сумка есть, последнюю у противника не забираем, пока в колоде 5+ карт.
      if (BAGS[x.id] && v.deckCount >= 5 && this.teamBags(v) >= 1 && pA < 0.5) s -= 20;
      // Автор (партия 12): колода ещё большая, а у нашей команды уже есть предмет противника, без которого
      // он не победит, — важнее забрать у него боевой предмет, чтобы он не усилился и не пошёл в контратаку.
      if (COMBAT_ITEMS.has(x.id) && v.deckCount >= 10 && pA < 0.5 && this.teamEnemyItems(v) >= 1) s += 6;
      // Автор (партии людей, №20): победный предмет вместо боёвки — только если уверен, что с ней он меня не пробьёт,
      // и знаю, где боевые предметы. Малейшее сомнение — забираю боёвку.
      else if (COMBAT_ITEMS.has(x.id) && pA < 0.5 && loser && !this.counterSafe(loser, v)) s += 6;
      if (!best || s > best.s) best = { uid: x.uid, s };
    }
    if (!best || best.s <= 0.5) return { type: 'choose', value: null };
    const card = cards.find((x) => x.uid === best!.uid)!;
    if (loser) this.items.lostKnown(loser, card.id);
    return { type: 'choose', value: best.uid };
  }

  private onGiveWill(v: PlayerView): Action {
    const c = this.combat;
    const winner = c ? (c.att === this.id ? c.def : c.att) : null;
    if (!winner) return { type: 'choose', value: false };
    // Союзнику — незачем. Противник только смотрит принадлежность — Завещание не отдаём (автор).
    if (this.pAlly(winner) >= 0.6) return { type: 'choose', value: false };
    const choice = (v.prompt?.public as any)?.choice;
    if (choice !== 'luggage') return { type: 'choose', value: false };
    // Забирает из багажа — отдаём Завещание, только если в руке есть что-то ценнее него (победные, Сумки, боевые).
    const willV = this.value('will', this.myOrg, v);
    const worth = v.me!.hand.filter((c) => c.id !== 'will').some((c) => Math.max(this.value(c.id, this.myOrg, v), this.value(c.id, other(this.myOrg), v)) > willV);
    return { type: 'choose', value: worth };
  }

  private loserOrPriest(v: PlayerView, pub: any): PlayerId | null {
    if (pub.priest) return pub.priest;
    const c = this.combat;
    if (!c) return null;
    return c.att === this.id ? c.def : c.att;
  }

  /** Карта, которую выгоднее всего отдать игроку to (или наименее ценная, если to неизвестен). */
  private worstCardFor(v: PlayerView, uids: string[], to: PlayerId | null): string {
    const hand = new Map(v.me!.hand.map((c) => [c.uid, c]));
    let best: { uid: string; s: number } | null = null;
    for (const uid of uids) {
      const c = hand.get(uid);
      if (!c) continue;
      const s = to ? this.giveScore(c.id, to, v) : -this.value(c.id, this.myOrg, v);
      if (!best || s > best.s) best = { uid, s };
    }
    return best?.uid ?? uids[0];
  }

  private bestCard(v: PlayerView, uids: string[]): string {
    const hand = new Map(v.me!.hand.map((c) => [c.uid, c]));
    let best: { uid: string; s: number } | null = null;
    for (const uid of uids) {
      const c = hand.get(uid);
      if (!c) continue;
      const s = this.value(c.id, this.myOrg, v);
      if (!best || s > best.s) best = { uid, s };
    }
    return best?.uid ?? uids[0];
  }

  private bestGive(v: PlayerView, uids: string[], targets: PlayerId[]): { uid: string; to: PlayerId } {
    const hand = new Map(v.me!.hand.map((c) => [c.uid, c]));
    let best: { uid: string; to: PlayerId; s: number } | null = null;
    for (const to of targets) {
      for (const uid of uids) {
        const c = hand.get(uid);
        if (!c) continue;
        let s = this.giveScore(c.id, to, v);
        // Слить Взятку при пределе руки или по Секстанту — первый приоритет, лучше противнику (автор).
        if (c.id === 'bribe') s += 100 - 20 * this.pAlly(to);
        if (!best || s > best.s) best = { uid, to, s };
      }
    }
    const r = best ?? { uid: uids[0], to: targets[0] };
    const c = hand.get(r.uid);
    if (c) this.items.gained(r.to, c.id);
    return { uid: r.uid, to: r.to };
  }

  private clairvoyantPick(v: PlayerView, priv: any): string[] {
    const deck: Card[] = priv.deck;
    const score = (c: Card) => this.value(c.id, this.myOrg, v);
    return [...deck].sort((a, b) => score(b) - score(a)).slice(0, priv.count).map((c) => c.uid);
  }

  private revolutionDistribute(v: PlayerView, priv: any): Record<string, PlayerId> {
    const pool: string[] = priv.pool;
    const forced: string[] = priv.forced;
    const origin: Record<string, PlayerId> = priv.origin;
    const givers: PlayerId[] = priv.givers;
    const idOf = (uid: string) => v.me!.hand.find((c) => c.uid === uid)?.id ?? 'unknown';
    // Ценность карты uid у игрока p для моей команды.
    const worth = (uid: string, p: PlayerId) => {
      const id = idOf(uid);
      const pA = p === this.id ? 1 : this.pAlly(p);
      return pA * this.value(id, this.myOrg, v) - (1 - pA) * this.value(id, other(this.myOrg), v);
    };
    // Перебор распределений (игроков не больше 8): каждому отдавшему — ровно одна карта.
    let best: { m: Record<string, PlayerId>; s: number } | null = null;
    const used = new Set<string>();
    const cur: Record<string, PlayerId> = {};
    const free = pool.filter((u) => !forced.includes(u));
    const receivers = forced.length ? givers.filter((g) => g !== this.id) : givers;
    for (const u of forced) cur[u] = this.id;
    let budget = 50000;
    const rec = (i: number, s: number) => {
      if (budget-- <= 0) return;
      if (i === receivers.length) {
        if (!best || s > best.s) best = { m: { ...cur }, s };
        return;
      }
      const g = receivers[i];
      for (const u of free) {
        if (used.has(u)) continue;
        used.add(u);
        cur[u] = g;
        rec(i + 1, s + worth(u, g));
        used.delete(u);
        delete cur[u];
      }
    };
    rec(0, 0);
    if (best) {
      for (const [uid, p] of Object.entries((best as { m: Record<string, PlayerId> }).m)) if (p !== this.id) this.items.gained(p, idOf(uid));
      return (best as { m: Record<string, PlayerId> }).m;
    }
    return Object.fromEntries(pool.map((u) => [u, origin[u]]));
  }
}

/** Все id карт багажа (для проверок). */
export const LUGGAGE_IDS = LUGGAGE.map((c) => c.id);

/** Для отладки прогонов. */
export function botAccuracy(b: Bot, v: PlayerView, truth: Record<PlayerId, Org>): number {
  const x = b as any;
  x.observe(v);
  const others = v.players.filter((p) => p.id !== b.id);
  let s = 0;
  for (const p of others) {
    const pa = x.b.pAlly(p.id);
    s += truth[p.id] === truth[b.id] ? pa : 1 - pa;
  }
  return s / others.length;
}

export function botDebug(b: Bot, v: PlayerView): Record<string, unknown> {
  const x = b as any;
  x.observe(v);
  const plan = x.declarePlan(v);
  return { team: x.b.bestTeam(), items: x.myItemCount(v), plan: plan && { p: +plan.p.toFixed(2), items: plan.action.items.length } };
}
