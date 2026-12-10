// Обмен: предложение → ответ → окно вмешательства → передача → обменные свойства.
import { BAGS, LUGGAGE, TRADE_EFFECT, VICTORY } from '../data';
import type { FrameHandler } from '../engine';
import {
  addLog,
  addPeek,
  addPrivate,
  allIds,
  changeProfessionFromDeck,
  check,
  drawLuggage,
  fail,
  giveCard,
  hasCard,
  isActiveBribe,
  limboToOwner,
  mustAccept,
  player,
  pop,
  professionAvailable,
  push,
  removeFromHand,
  setPrompt,
  swapProfessions,
  takeFromLimbo,
  toLimbo,
  peekShuffle,
} from '../state';
import { Action, Card, Frame, GameState, PlayerId } from '../types';
import { startProfession } from './profession';

function limboCard(s: GameState, uid: string): { card: Card; owner: PlayerId } {
  const l = s.limbo.find((x) => x.card.uid === uid);
  if (!l) throw new Error('карта обмена потерялась');
  return l;
}

export function validateTrade(
  s: GameState,
  pid: PlayerId,
  a: { partner: PlayerId; uid: string; diplomat?: string; marauder?: boolean },
): void {
  check(a.partner !== pid && s.players.some((p) => p.id === a.partner), 'Выберите другого игрока');
  const c = player(s, pid).hand.find((x) => x.uid === a.uid);
  check(c, 'Этой карты нет у вас на руке');
  check(c.id !== 'lock', 'Замок нельзя предлагать к обмену');
  check(c.id !== 'will', 'Завещание нельзя предлагать к обмену');
  check(!isActiveBribe(s, c), 'Действующую Взятку нельзя отдать');
  if (a.diplomat !== undefined) {
    check(professionAvailable(s, pid, 'diplomat'), 'У вас нет доступного Дипломата');
    check(LUGGAGE.some((d) => d.id === a.diplomat), 'Назовите предмет');
  }
  if (a.marauder) check(professionAvailable(s, pid, 'marauder'), 'У вас нет доступного Мародёра');
  check(!(a.diplomat !== undefined && a.marauder), 'Только одна профессия');
}

export function startTrade(
  s: GameState,
  pid: PlayerId,
  a: { partner: PlayerId; uid: string; diplomat?: string; marauder?: boolean },
): void {
  toLimbo(s, pid, a.uid);
  addLog(s, { type: 'tradeOffer', from: pid, to: a.partner });
  const f: Frame = {
    t: 'trade',
    offerer: pid,
    partner: a.partner,
    offered: a.uid,
    diplomat: null,
    marauder: false,
    response: [],
    step: 'respond',
    oks: [],
    reseller: null,
    scientist: null,
    assign: null,
    queue: null,
    qi: 0,
  };
  push(s, f);
  if (a.diplomat !== undefined || a.marauder) {
    f.step = 'diplomat';
    startProfession(s, pid, { target: a.partner, named: a.diplomat, marauder: !!a.marauder }, 'trade');
  }
}

/** Применение профессий в контексте обмена (вызывается из кадра профессии). */
export function applyTradeProfession(s: GameState, pf: Frame, cancelled: boolean): void {
  const tf = s.stack[s.stack.indexOf(pf) - 1];
  if (!cancelled) {
    switch (pf.id) {
      case 'diplomat':
        tf.diplomat = pf.params.named;
        break;
      case 'marauder':
        tf.marauder = true;
        break;
      case 'reseller':
        tf.reseller = { player: pf.player, step: 'add', card: null };
        tf.step = 'reseller';
        break;
      case 'scientist':
        tf.scientist = { player: pf.player, uid: null, mode: null };
        tf.step = 'scientist';
        break;
    }
  }
  if (cancelled && (pf.id === 'reseller' || pf.id === 'scientist')) {
    tf.step = 'intervene';
    tf.oks = [];
    delete tf.tid;
  }
  pop(s, pf);
}

/** Чем партнёр может ответить. */
function legalResponses(s: GameState, f: Frame): Card[] {
  const offered = limboCard(s, f.offered).card;
  return player(s, f.partner).hand.filter(
    (c) =>
      c.id !== 'lock' && // Замком отвечать нельзя
      !isActiveBribe(s, c) &&
      !(BAGS[offered.id] && BAGS[c.id]), // Сумку на Сумку нельзя (решение 3.1)
  );
}

function needCount(s: GameState, f: Frame): number {
  return Math.min(f.marauder ? 2 : 1, legalResponses(s, f).length);
}

function tradeCards(s: GameState, f: Frame): { uid: string; id: string; owner: PlayerId }[] {
  const uids: string[] = [f.offered, ...f.response, ...(f.reseller?.card ? [f.reseller.card] : [])];
  return uids.map((uid) => {
    const l = limboCard(s, uid);
    return { uid, id: l.card.id, owner: l.owner };
  });
}

function refuse(s: GameState, f: Frame, reason: string): void {
  limboToOwner(s, f.offered);
  addLog(s, { type: 'tradeRefused', from: f.offerer, to: f.partner, reason });
  // Решения 3.4 и 7.1: действие предложившего закончено; второе действие Магистра сохраняется.
  pop(s, f);
}

function canIntervene(s: GameState, f: Frame, pid: PlayerId): string | null {
  if (pid === f.offerer || pid === f.partner) return null;
  const prof = player(s, pid).profession.id;
  if (prof === 'reseller' && professionAvailable(s, pid, prof) && !f.reseller && !f.scientist) {
    const hasCardToAdd = player(s, pid).hand.some((c) => c.id !== 'lock' && c.id !== 'will' && !isActiveBribe(s, c));
    return hasCardToAdd ? prof : null;
  }
  if (prof === 'scientist' && professionAvailable(s, pid, prof) && !f.scientist) return prof;
  return null;
}

/**
 * Решение 8.3: окно вмешательства — только тем, про кого по открытым сведениям нельзя сказать, что он не может вмешаться.
 * Скрытая профессия — окно есть (иначе пауза выдала бы её); открытая — только если это доступные Перекупщик или Учёный.
 */
function mayIntervenePublic(s: GameState, f: Frame, pid: PlayerId): boolean {
  if (pid === f.offerer || pid === f.partner) return false;
  if (f.scientist) return false; // после Учёного вмешаться уже никто не может
  const prof = player(s, pid).profession;
  if (!prof.revealed) return true;
  if (prof.id === 'reseller') return !f.reseller && professionAvailable(s, pid, prof.id);
  if (prof.id === 'scientist') return professionAvailable(s, pid, prof.id);
  return false;
}

// Перекупщик (решение 7.11): две карты Мародёра — один «пакет», он уходит целиком к одному игроку.
// Каждый из трёх участников получает ровно одну «единицу» (карту или пакет), ни одна не возвращается владельцу.
function validResellerAssign(s: GameState, f: Frame, value: any): boolean {
  if (!value || typeof value !== 'object') return false;
  const r = f.reseller.player;
  const units: { uids: string[]; owner: PlayerId }[] = [
    { uids: [f.offered], owner: f.offerer },
    { uids: [...f.response], owner: f.partner },
    { uids: [f.reseller.card], owner: r },
  ];
  const got = new Set<PlayerId>();
  for (const u of units) {
    const to = value[u.uids[0]];
    if (!u.uids.every((x) => value[x] === to)) return false; // пакет не делится
    if (to === u.owner) return false;
    if (to !== f.offerer && to !== f.partner && to !== r) return false;
    if (got.has(to)) return false;
    got.add(to);
  }
  return got.size === 3;
}

/** Все допустимые распределения Перекупщика (для таймаута и тестов). */
export function resellerOptions(s: GameState, f: Frame): Record<string, PlayerId>[] {
  const cards = tradeCards(s, f);
  const targets = [f.offerer, f.partner, f.reseller.player];
  const res: Record<string, PlayerId>[] = [];
  const rec = (i: number, cur: Record<string, PlayerId>) => {
    if (i === cards.length) {
      if (validResellerAssign(s, f, cur)) res.push({ ...cur });
      return;
    }
    for (const t of targets) {
      cur[cards[i].uid] = t;
      rec(i + 1, cur);
    }
  };
  rec(0, {});
  return res;
}

// ---------- Обменные свойства ----------

interface EffectEntry {
  uid: string;
  id: string;
  giver: PlayerId;
  receiver: PlayerId;
  viaMirror?: boolean;
}

function buildQueue(s: GameState, f: Frame): EffectEntry[] {
  const assign: { uid: string; id: string; from: PlayerId; to: PlayerId }[] = f.assign;
  const reseller = f.reseller?.player;
  const orderOf = (from: PlayerId) => (from === f.offerer ? 0 : from === f.partner ? 1 : 2);
  const sorted = [...assign].sort((a, b) => orderOf(a.from) - orderOf(b.from));
  // Разбитое зеркало: у карты, полученной владельцем Разбитого зеркала, свойства не срабатывают.
  const bm = assign.find((a) => a.id === 'broken_mirror');
  const disabled = new Set<string>();
  if (bm) for (const a of assign) if (a.to === bm.from) disabled.add(a.uid);

  const sci = f.scientist && f.scientist.uid ? f.scientist : null;
  const main: EffectEntry[] = [];
  let mirror: EffectEntry | null = null;
  for (const a of sorted) {
    if (!TRADE_EFFECT.has(a.id) || disabled.has(a.uid)) continue;
    let giver = a.from;
    if (sci && sci.uid === a.uid) {
      if (sci.mode === 'forbid') continue;
      giver = sci.player; // Учёный выполняет свойство вместо владельца
    }
    const e = { uid: a.uid, id: a.id, giver, receiver: a.to };
    if (a.id === 'mirror') mirror = { ...e, receiver: a.from };
    else main.push(e);
  }
  if (mirror) {
    // Зеркало последним: владелец Зеркала использует свойства полученных им карт.
    const mirrorOwner = assign.find((a) => a.uid === mirror!.uid)!.from;
    for (const a of sorted) {
      if (a.to !== mirrorOwner || !TRADE_EFFECT.has(a.id) || a.id === 'mirror' || disabled.has(a.uid)) continue;
      main.push({ uid: a.uid, id: a.id, giver: mirror.giver, receiver: a.from, viaMirror: true });
    }
  }
  void reseller;
  return main;
}

/** Возможно ли применить обменное свойство (если нет — можно только отказаться). */
function effectPossible(s: GameState, e: EffectEntry): boolean {
  switch (e.id) {
    case 'coat':
      return !hasCard(s, e.giver, 'contract') && s.professionDeck.length > 0;
    case 'chaplet':
      return !hasCard(s, e.receiver, 'contract') && s.professionDeck.length > 0;
    case 'tome':
      return !hasCard(s, e.giver, 'contract') && !hasCard(s, e.receiver, 'contract') && e.giver !== e.receiver;
    case 'brick':
      return !player(s, e.giver).profession.revealed && !player(s, e.receiver).profession.revealed && e.giver !== e.receiver;
    case 'compass':
      return s.compassLock === null;
    default:
      return true;
  }
}

function applyEffect(s: GameState, f: Frame, e: EffectEntry, params: any): void {
  // Сумки в общем журнале без вида (Ключ или Кубок), чтобы остальные не узнали, какая это Сумка.
  const shown = BAGS[e.id] ? 'bag_blank' : e.id;
  addLog(s, { type: 'tradeEffect', player: e.giver, card: shown, target: e.receiver, viaMirror: !!e.viaMirror });
  switch (e.id) {
    case 'bag_a':
    case 'bag_b':
      drawLuggage(s, e.giver);
      break;
    case 'coat':
      changeProfessionFromDeck(s, e.giver);
      break;
    case 'chaplet':
      changeProfessionFromDeck(s, e.receiver);
      break;
    case 'tome':
    case 'brick':
      swapProfessions(s, e.giver, e.receiver);
      break;
    case 'monocle':
      addPrivate(s, e.giver, { type: 'sawAffiliation', player: e.receiver, affiliation: player(s, e.receiver).affiliation });
      addPeek(s, e.giver, e.receiver, 'affiliation');
      break;
    case 'privilege':
      addPrivate(s, e.giver, { type: 'sawHand', player: e.receiver, cards: player(s, e.receiver).hand.map((c) => c.id), via: 'privilege' });
      addPeek(s, e.giver, e.receiver, 'hand');
      break;
    case 'sextant': {
      const dir = params?.dir;
      check(dir === 1 || dir === -1, 'Секстант: выберите направление');
      push(s, { t: 'sextant', dir, choices: {} });
      break;
    }
    case 'compass':
      s.direction = s.direction === 1 ? -1 : 1;
      // Решение 3.10: заблокирован, пока ход не вернётся к игроку, в чей ход сработал.
      s.compassLock = { player: s.currentPlayer, turnNumber: s.turnNumber };
      break;
  }
}

/** Карты партнёра, подходящие под требование Дипломата (решения 3.5, 8.11, 8.12). */
function diplomatMatches(s: GameState, f: Frame): Card[] {
  const named: string = f.diplomat;
  const isBag = (id: string) => id.startsWith('bag_');
  return legalResponses(s, f).filter((c) => {
    // Пока колода пуста, Сумки — это Ключ и Кубок: «Сумки» как таковой нет, а Ключ (Кубок) — это и Сумка своей организации.
    if (s.deck.length === 0) return !isBag(named) && (c.id === named || (BAGS[c.id] !== undefined && VICTORY[named] === BAGS[c.id]));
    // «Сумка» — любая сумка, конкретную потребовать нельзя.
    return c.id === named || (isBag(c.id) && isBag(named));
  });
}

function diplomatGive(s: GameState, f: Frame, uid: string): void {
  toLimbo(s, f.partner, uid);
  f.response = [uid];
  addLog(s, { type: 'tradeAccepted', from: f.offerer, to: f.partner, forced: true });
  f.step = 'intervene';
  delete f.tid;
}

// ---------- Кадр обмена ----------

export const tradeHandler: FrameHandler = {
  run(s, f) {
    switch (f.step) {
      case 'diplomat': {
        if (f.diplomat) {
          const matches = diplomatMatches(s, f);
          if (matches.length) {
            // У партнёра есть названный предмет: отказаться нельзя.
            // Решение 8.12: подходят разные карты (Ключ и Сумка А при пустой колоде) — партнёр выбирает сам.
            if (new Set(matches.map((c) => c.id)).size > 1) {
              f.choices = matches.map((c) => c.uid);
              f.step = 'diplomatGive';
              delete f.tid;
              return;
            }
            diplomatGive(s, f, matches[0].uid);
            return;
          }
          // Решение 3.5: названного предмета нет — обычный обмен (руку не показывает: программа сама проверяет).
          addLog(s, { type: 'diplomatMiss', player: f.partner });
        }
        f.step = 'respond';
        return;
      }
      case 'diplomatGive': {
        const hand = player(s, f.partner).hand;
        setPrompt(s, f, 'diplomatGive', [f.partner], 'choice', { player: f.partner, from: f.offerer }, {
          [f.partner]: { named: f.diplomat, cards: f.choices.map((u: string) => ({ uid: u, id: hand.find((c) => c.uid === u)!.id })) },
        });
        return;
      }
      case 'respond': {
        const legal = legalResponses(s, f);
        if (legal.length === 0) {
          refuse(s, f, 'noLegalCard');
          return;
        }
        const offered = limboCard(s, f.offered).card;
        setPrompt(s, f, 'tradeResponse', [f.partner], 'tradeResponse', { from: f.offerer, to: f.partner }, {
          [f.partner]: {
            offered: offered,
            canRefuse: !mustAccept(offered.id),
            count: needCount(s, f),
            legal: legal.map((c) => c.uid),
          },
        });
        return;
      }
      case 'intervene': {
        // Участники обмена вмешаться не могут, окно им не показываем.
        const waiting = allIds(s).filter((p) => mayIntervenePublic(s, f, p) && !f.oks.includes(p));
        if (waiting.length === 0) {
          f.step = 'swap';
          delete f.tid;
          return;
        }
        const priv: Record<string, Record<string, unknown>> = {};
        for (const p of allIds(s)) priv[p] = { canIntervene: canIntervene(s, f, p) };
        setPrompt(s, f, 'window', waiting, 'reaction', { window: 'tradeIntervene', from: f.offerer, to: f.partner }, priv);
        return;
      }
      case 'reseller': {
        const r = f.reseller.player;
        const see = { cards: tradeCards(s, f).map((c) => ({ uid: c.uid, id: c.id, owner: c.owner })) };
        if (f.reseller.step === 'add') {
          setPrompt(s, f, 'resellerAdd', [r], 'choice', { player: r }, { [r]: see });
        } else {
          setPrompt(s, f, 'resellerAssign', [r], 'choice', { player: r }, { [r]: { ...see, marauderPackage: f.response.length === 2 ? [...f.response] : null } });
        }
        return;
      }
      case 'scientist': {
        const sc = f.scientist.player;
        setPrompt(s, f, 'scientistPick', [sc], 'choice', { player: sc }, {
          [sc]: { cards: tradeCards(s, f).map((c) => ({ uid: c.uid, id: c.id, owner: c.owner })) },
        });
        return;
      }
      case 'swap': {
        if (!f.assign) {
          f.assign = [
            { uid: f.offered, to: f.partner },
            ...f.response.map((uid: string) => ({ uid, to: f.offerer })),
          ];
        }
        const done: any[] = [];
        for (const a of f.assign) {
          const l = takeFromLimbo(s, a.uid);
          done.push({ uid: a.uid, id: l.card.id, from: l.owner, to: a.to });
        }
        // Сначала все карты сняты, затем выданы (Взятка срабатывает при переходе).
        for (const d of done) giveCard(s, { uid: d.uid, id: d.id }, d.from, d.to);
        for (const d of done) addPrivate(s, d.to, { type: 'received', card: d.id, from: d.from });
        f.assign = done;
        addLog(s, { type: 'tradeDone', from: f.offerer, to: f.partner, reseller: f.reseller?.player ?? null, silent: done.some((d) => d.id === 'broken_mirror') });
        f.queue = buildQueue(s, f);
        f.qi = 0;
        f.step = 'effects';
        delete f.tid; // у решения о свойстве свой полный таймер, не остаток окна реакции
        return;
      }
      case 'effects': {
        // Решение 8.14: при пустой колоде свойство Сумки не предлагается вовсе.
        while (f.qi < f.queue.length && BAGS[f.queue[f.qi].id] !== undefined && s.deck.length === 0) f.qi++;
        if (f.qi >= f.queue.length) {
          pop(s, f);
          return;
        }
        const e: EffectEntry = f.queue[f.qi];
        setPrompt(s, f, 'tradeEffect', [e.giver], 'choice', { player: e.giver }, {
          [e.giver]: { card: e.id, target: e.receiver, viaMirror: !!e.viaMirror, possible: effectPossible(s, e) },
        });
        return;
      }
    }
    throw new Error(`trade: неизвестный шаг ${f.step}`);
  },

  input(s, f, pid, a: Action) {
    switch (f.step) {
      case 'diplomatGive': {
        check(a.type === 'choose' && f.choices.includes(a.value), 'Выберите одну из подходящих карт');
        diplomatGive(s, f, a.value);
        return;
      }
      case 'respond': {
        const offered = limboCard(s, f.offered).card;
        if (a.type === 'refuse') {
          check(!mustAccept(offered.id), 'Эту карту нельзя не принять');
          refuse(s, f, 'refused');
          return;
        }
        check(a.type === 'respond', 'Ответьте на обмен');
        const need = needCount(s, f);
        const legal = legalResponses(s, f).map((c) => c.uid);
        check(a.uids.length === need && new Set(a.uids).size === need, `Нужно отдать карт: ${need}`);
        check(a.uids.every((u) => legal.includes(u)), 'Этой картой нельзя ответить');
        for (const u of a.uids) toLimbo(s, f.partner, u);
        f.response = [...a.uids];
        addLog(s, { type: 'tradeAccepted', from: f.offerer, to: f.partner });
        f.step = 'intervene';
        delete f.tid;
        return;
      }
      case 'intervene': {
        if (a.type === 'ok') {
          if (!f.oks.includes(pid)) f.oks.push(pid);
          return;
        }
        check(a.type === 'playProfession', 'Неизвестное действие');
        check(canIntervene(s, f, pid), 'Сейчас вы не можете вмешаться');
        f.oks = [];
        delete f.tid;
        startProfession(s, pid, { target: f.offerer, target2: f.partner }, 'trade');
        return;
      }
      case 'reseller': {
        check(a.type === 'choose', 'Сделайте выбор');
        const r = f.reseller.player;
        if (f.reseller.step === 'add') {
          const c = player(s, r).hand.find((x) => x.uid === a.value);
          check(c && c.id !== 'lock' && c.id !== 'will' && !isActiveBribe(s, c), 'Эту карту нельзя добавить');
          toLimbo(s, r, c.uid);
          f.reseller.card = c.uid;
          f.reseller.step = 'assign';
          addPrivate(s, r, { type: 'sawTradeCards', cards: tradeCards(s, f).map((x) => x.id) });
          addPeek(s, r, f.offerer, 'trade', f.partner);
          delete f.tid;
          return;
        }
        check(validResellerAssign(s, f, a.value), 'Неверное распределение карт');
        f.assign = tradeCards(s, f).map((c) => ({ uid: c.uid, to: a.value[c.uid] }));
        f.step = 'intervene';
        f.oks = [];
        delete f.tid;
        return;
      }
      case 'scientist': {
        check(a.type === 'choose', 'Сделайте выбор');
        const v = a.value ?? {};
        check(tradeCards(s, f).some((c) => c.uid === v.uid), 'Выберите карту из обмена');
        check(v.mode === 'perform' || v.mode === 'forbid', 'Выполнить или запретить?');
        f.scientist.uid = v.uid;
        f.scientist.mode = v.mode;
        addPrivate(s, f.scientist.player, { type: 'sawTradeCards', cards: tradeCards(s, f).map((x) => x.id) });
        addPeek(s, f.scientist.player, f.offerer, 'trade', f.partner);
        f.step = 'intervene';
        f.oks = [];
        delete f.tid;
        return;
      }
      case 'effects': {
        check(a.type === 'choose', 'Использовать свойство?');
        const e: EffectEntry = f.queue[f.qi];
        const v = a.value ?? {};
        f.qi++;
        delete f.tid;
        if (v.use) {
          check(effectPossible(s, e), 'Это свойство сейчас не работает');
          applyEffect(s, f, e, v);
        }
        return;
      }
    }
    fail('Сейчас этого сделать нельзя');
  },

  timeout(s, f) {
    const P = s.prompt!.players;
    switch (f.step) {
      case 'diplomatGive':
        return [{ pid: f.partner, action: { type: 'choose', value: f.choices[0] } }];
      case 'respond': {
        const offered = limboCard(s, f.offered).card;
        if (!mustAccept(offered.id)) return [{ pid: f.partner, action: { type: 'refuse' } }];
        // Решение 6.4: обязан принять — случайная допустимая карта.
        const legal = legalResponses(s, f);
        const uids = peekShuffle(s, legal).slice(0, needCount(s, f)).map((c) => c.uid);
        return [{ pid: f.partner, action: { type: 'respond', uids } }];
      }
      case 'intervene':
        return P.map((pid) => ({ pid, action: { type: 'ok' } as Action }));
      case 'reseller': {
        const r = f.reseller.player;
        if (f.reseller.step === 'add') {
          const c = player(s, r).hand.find((x) => x.id !== 'lock' && x.id !== 'will' && !isActiveBribe(s, x))!;
          return [{ pid: r, action: { type: 'choose', value: c.uid } }];
        }
        return [{ pid: r, action: { type: 'choose', value: resellerOptions(s, f)[0] } }];
      }
      case 'scientist':
        return [{ pid: f.scientist.player, action: { type: 'choose', value: { uid: f.offered, mode: 'forbid' } } }];
      case 'effects':
        return [{ pid: P[0], action: { type: 'choose', value: { use: false } } }];
    }
    return [];
  },
};

export { removeFromHand };
