// Розыгрыш профессий: вскрытие → окно Рома → эффект.
import { OWN_TURN_PROFESSIONS, profDef } from '../data';
import type { FrameHandler } from '../engine';
import {
  addLog,
  addPeek,
  addPrivate,
  allIds,
  forget,
  learn,
  changeProfessionFromDeck,
  discardProfessionCard,
  drawProfession,
  check,
  fail,
  findFrame,
  giveCard,
  isActiveBribe,
  parentOf,
  player,
  pop,
  push,
  randInt,
  removeFromHand,
  returnToDeck,
  revealProfession,
  setPrompt,
  shuffle,
} from '../state';
import { Action, Frame, GameState, Org, PlayerId } from '../types';
import { finalizeImitate, IMITATOR, someoneDeducesAllies } from '../imitator';
import { applyCombatProfession, cannotHarm, combatParticipants } from './combat';
import { applyTradeProfession } from './trade';
import { turnFrame } from './turn';

/** Цель-игрок из параметров: другой существующий игрок. */
function targetOther(s: GameState, pid: PlayerId, params: Record<string, any>): PlayerId {
  const t = params.target;
  check(typeof t === 'string' && t !== pid && s.players.some((p) => p.id === t), 'Выберите другого игрока');
  return t;
}

export function validateOwnTurnProfession(s: GameState, pid: PlayerId, params: Record<string, any>): void {
  const id = player(s, pid).profession.id;
  check(OWN_TURN_PROFESSIONS.has(id), 'Эту профессию нельзя сыграть в начале или конце хода');
  switch (id) {
    case 'bureaucrat':
    case 'thief':
    case 'strategist':
      targetOther(s, pid, params);
      break;
    case 'spy':
      targetOther(s, pid, params);
      check(params.kind === 'affiliation' || params.kind === 'hand', 'Шпион: выберите «принадлежность» или «багаж»');
      break;
  }
}

/** Публичная часть параметров профессии для журнала. */
function publicParams(id: string, params: Record<string, any>): Record<string, unknown> {
  const res: Record<string, unknown> = {};
  if (params.target) res.target = params.target;
  if (id === 'spy') res.kind = params.kind;
  if (id === 'poison_mixer') res.winner = params.winner;
  // Дипломат называет предмет вслух — его видят все.
  if (params.named) res.named = String(params.named).startsWith('bag_') ? 'bag_blank' : params.named;
  return res;
}

/** Вскрыть профессию и запустить её розыгрыш (с окном Рома). */
export function startProfession(s: GameState, pid: PlayerId, params: Record<string, any>, ctx?: string): void {
  const id = player(s, pid).profession.id;
  const prevRevealed = player(s, pid).profession.revealed;
  const imitOf = player(s, pid).profession.imitator?.of;
  finalizeImitate(s, pid); // Подражатель: копия сыграна
  revealProfession(s, pid);
  addLog(s, { type: 'profession', player: pid, profession: id, ...publicParams(id, params) });
  // Решение 6.5: если уже можно доказать, что скопирован союзник, эффект не срабатывает —
  // сразу объявление и смена обеих профессий (после снятия кадра).
  if (imitOf && someoneDeducesAllies(s, pid, imitOf)) {
    push(s, { t: 'prof', player: pid, id, params, ctx: ctx ?? null, prevRevealed, phase: turnFrame(s).step, step: 'effect', cancelled: true });
    return;
  }
  push(s, {
    t: 'prof',
    player: pid,
    id,
    params,
    ctx: ctx ?? null,
    prevRevealed,
    phase: turnFrame(s).step,
    step: 'rum',
    cancelled: false,
  });
}

// ---------- Окно Рома ----------

function rumEligible(s: GameState, pid: PlayerId, prof: Frame): boolean {
  if (!player(s, pid).hand.some((c) => c.id === 'rum')) return false;
  const combat = findFrame(s, 'combat');
  if (combat) {
    // В стычке Ром могут играть только участники (решение 4.3).
    if (!combatParticipants(combat).includes(pid)) return false;
    if (cannotHarm(s, combat, pid, prof.player)) return false;
  }
  return true;
}

export const rumHandler: FrameHandler = {
  run(s, f) {
    const prof = parentOf(s, f);
    // Сыгравший профессию в окне Рома не участвует (решение 8.6).
    const ids = allIds(s).filter((p) => p !== prof.player);
    const waiting = ids.filter((p) => !f.oks.includes(p));
    if (waiting.length === 0) {
      pop(s, f);
      return;
    }
    const priv: Record<string, Record<string, unknown>> = {};
    for (const p of ids) priv[p] = { canPlayRum: rumEligible(s, p, prof) };
    setPrompt(s, f, 'window', waiting, 'reaction', { window: 'rum', profession: prof.id, player: prof.player }, priv);
  },
  input(s, f, pid, a) {
    const prof = parentOf(s, f);
    if (a.type === 'ok') {
      if (!f.oks.includes(pid)) f.oks.push(pid);
      return;
    }
    if (a.type === 'playItem') {
      check(rumEligible(s, pid, prof), 'Сейчас вы не можете сыграть Ром');
      const c = player(s, pid).hand.find((x) => x.uid === a.uid);
      check(c && c.id === 'rum', 'Выберите карту Ром');
      returnToDeck(s, removeFromHand(s, pid, c.uid));
      prof.cancelled = true;
      addLog(s, { type: 'rum', player: pid, cancels: prof.id, target: prof.player });
      pop(s, f);
      return;
    }
    fail('Неизвестное действие');
  },
  timeout(s, f) {
    return s.prompt!.players.map((pid) => ({ pid, action: { type: 'ok' } as Action }));
  },
};

// ---------- Кадр профессии ----------

export const profHandler: FrameHandler = {
  run(s, f) {
    if (f.step === 'rum') {
      f.step = 'effect';
      push(s, { t: 'rum', oks: [] });
      return;
    }
    if (f.cancelled) {
      if (f.ctx) onCancelled(s, f); // снимает кадр сам
      else pop(s, f);
      return;
    }
    effect(s, f);
  },
  input(s, f, pid, a) {
    check(a.type === 'choose', 'Нужно сделать выбор');
    effectInput(s, f, pid, a.value);
  },
  timeout(s, f) {
    return [{ pid: s.prompt!.players[0], action: { type: 'choose', value: defaultChoice(s, f) } }];
  },
};

function onCancelled(s: GameState, f: Frame): void {
  if (f.ctx === 'combat') applyCombatProfession(s, f, true);
  if (f.ctx === 'trade') applyTradeProfession(s, f, true);
}

/** Эффект профессии. Либо снимает кадр, либо ставит запрос. */
function effect(s: GameState, f: Frame): void {
  const pid: PlayerId = f.player;
  if (f.ctx === 'combat') {
    applyCombatProfession(s, f, false);
    return;
  }
  if (f.ctx === 'trade') {
    applyTradeProfession(s, f, false);
    return;
  }
  const p = f.params;
  switch (f.id) {
    case 'unemployed': {
      if (!f.options) {
        f.options = [];
        for (let i = 0; i < 3; i++) {
          const top = drawProfession(s);
          if (!top) break;
          f.options.push(top);
        }
        if (f.options.length === 0) {
          pop(s, f);
          return;
        }
        addPrivate(s, pid, { type: 'sawProfessions', professions: [...f.options] });
      }
      setPrompt(s, f, 'unemployedPick', [pid], 'choice', {}, { [pid]: { options: f.options } });
      return;
    }
    case 'bureaucrat':
      changeProfessionFromDeck(s, p.target);
      addLog(s, { type: 'professionChanged', player: p.target });
      break;
    case 'thief': {
      const victim = player(s, p.target);
      const pool = victim.hand.filter((c) => !isActiveBribe(s, c)); // действующую Взятку откладывают
      if (pool.length > 0) {
        const c = pool[randInt(s, pool.length)]; // решение 3.7: случайная карта, выбирает сервер
        removeFromHand(s, victim.id, c.uid);
        giveCard(s, c, victim.id, pid);
        addPrivate(s, pid, { type: 'stole', from: victim.id, card: c.id });
        addPrivate(s, victim.id, { type: 'stolen', by: pid, card: c.id });
      }
      break;
    }
    case 'parliamentarian':
      s.parliament = { by: pid, until: f.phase === 'end' ? 'end' : 'start', turnNumber: s.turnNumber };
      break;
    case 'clairvoyant': {
      if (s.deck.length === 0) break;
      if (!f.seen) {
        f.seen = true;
        addPrivate(s, pid, { type: 'sawDeck', cards: s.deck.map((c) => c.id) });
      }
      setPrompt(s, f, 'clairvoyantPick', [pid], 'choice', {}, {
        [pid]: { deck: s.deck.map((c) => ({ uid: c.uid, id: c.id })), count: Math.min(2, s.deck.length) },
      });
      return;
    }
    case 'revolutionary':
      pop(s, f);
      push(s, { t: 'revolution', player: pid, step: 'collect', given: {} });
      return;
    case 'strategist': {
      const a = player(s, pid);
      const b = player(s, p.target);
      strategistKnowledge(s, a.id, b.id);
      if (a.affiliation !== b.affiliation) {
        [a.affiliation, b.affiliation] = [b.affiliation, a.affiliation];
        // Решение 5.5 / спецификация 10: статус Магистра переходит к партнёру.
        if (s.magister === a.id) s.magister = b.id;
        else if (s.magister === b.id) s.magister = a.id;
      }
      addPrivate(s, a.id, { type: 'newAffiliation', affiliation: a.affiliation });
      addPrivate(s, b.id, { type: 'newAffiliation', affiliation: b.affiliation });
      break;
    }
    case 'philosopher': {
      const cards: Org[] = s.players.map((x) => x.affiliation);
      if (s.table.org) cards.push(s.table.org);
      shuffle(s, cards);
      for (const x of s.players) {
        x.affiliation = cards.pop()!;
        addPrivate(s, x.id, { type: 'newAffiliation', affiliation: x.affiliation });
      }
      if (s.table.org) s.table = { org: cards.pop()!, revealed: false };
      s.magister = null;
      s.knowledge = {}; // всё, что игроки знали о чужих принадлежностях, устарело
      if (s.config.peekLog) addLog(s, { type: 'peekReset', player: pid }); // лог подсмотров начинается заново
      break;
    }
    case 'spy': {
      const t = player(s, p.target);
      if (p.kind === 'affiliation') addPrivate(s, pid, { type: 'sawAffiliation', player: t.id, affiliation: t.affiliation });
      else addPrivate(s, pid, { type: 'sawHand', player: t.id, cards: t.hand.map((c) => c.id), via: 'spy' });
      if (p.kind === 'affiliation') addPeek(s, pid, t.id, 'affiliation');
      break;
    }
    default:
      throw new Error(`Профессия ${f.id} не играется в свой ход`);
  }
  pop(s, f);
}

/**
 * Стратег меняет принадлежности a и b, только если они разные.
 * Кто знал обе — знает и новые; кто знал одну — больше не знает её.
 * Сами a и b узнают принадлежность друг друга: у b теперь бывшая принадлежность a, и наоборот.
 */
function strategistKnowledge(s: GameState, a: PlayerId, b: PlayerId): void {
  const oa = player(s, a).affiliation;
  const ob = player(s, b).affiliation;
  for (const o of s.players) {
    if (o.id === a || o.id === b) continue;
    const k = s.knowledge?.[o.id] ?? {};
    const ka = k[a];
    const kb = k[b];
    if (ka && kb) {
      learn(s, o.id, a, kb);
      learn(s, o.id, b, ka);
    } else {
      forget(s, o.id, a);
      forget(s, o.id, b);
    }
  }
  learn(s, a, b, oa);
  learn(s, b, a, ob);
}

function effectInput(s: GameState, f: Frame, pid: PlayerId, value: any): void {
  if (f.ctx === 'combat' || f.ctx === 'trade') fail('Неожиданный выбор');
  switch (f.id) {
    case 'unemployed': {
      check(typeof value === 'string' && f.options.includes(value), 'Выберите одну из трёх профессий');
      const me = player(s, pid);
      const old = me.profession.imitator ? IMITATOR : me.profession.id;
      const rest = [...f.options];
      rest.splice(rest.indexOf(value), 1);
      me.profession = { id: value, revealed: false, used: false };
      // Решение автора: и отвергнутые профессии, и сам Безработный уходят в сброс.
      for (const id of [...rest, old]) discardProfessionCard(s, id);
      addPrivate(s, pid, { type: 'newProfession', profession: value });
      addLog(s, { type: 'professionChanged', player: pid });
      pop(s, f);
      return;
    }
    case 'clairvoyant': {
      const need = Math.min(2, s.deck.length);
      check(Array.isArray(value) && value.length === need && new Set(value).size === need, `Выберите ${need} карты`);
      const chosen = value.map((uid: string) => {
        const i = s.deck.findIndex((c) => c.uid === uid);
        check(i >= 0, 'Такой карты нет в колоде');
        return s.deck.splice(i, 1)[0];
      });
      shuffle(s, s.deck);
      s.deck.unshift(...chosen); // value[0] окажется сверху
      pop(s, f);
      return;
    }
  }
  fail('Неожиданный выбор');
}

function defaultChoice(s: GameState, f: Frame): any {
  if (f.id === 'unemployed') return f.options[0];
  if (f.id === 'clairvoyant') return s.deck.slice(0, Math.min(2, s.deck.length)).map((c) => c.uid);
  return null;
}

export { profDef };
