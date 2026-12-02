// Предел руки, Секстант, Революционер.
import type { FrameHandler } from '../engine';
import {
  addLog,
  addPrivate,
  allIds,
  check,
  fail,
  giveCard,
  isActiveBribe,
  nextPlayer,
  peekShuffle,
  player,
  pop,
  removeFromHand,
  setPrompt,
  transferFromHand,
} from '../state';
import { Action, Card, Frame, GameState, PlayerId } from '../types';

// ---------- Предел руки (спецификация 7) ----------

function limitTargets(s: GameState, pid: PlayerId): PlayerId[] {
  const others = s.players.filter((p) => p.id !== pid);
  const min = Math.min(...others.map((p) => p.hand.length));
  return others.filter((p) => p.hand.length === min).map((p) => p.id);
}
function limitCards(s: GameState, pid: PlayerId): Card[] {
  // Замок и действующую Взятку отдать нельзя.
  return player(s, pid).hand.filter((c) => c.id !== 'lock' && !isActiveBribe(s, c));
}

export const handLimitHandler: FrameHandler = {
  run(s, f) {
    const p = player(s, f.player);
    if (p.hand.length <= s.handLimit || limitCards(s, f.player).length === 0) {
      pop(s, f);
      return;
    }
    setPrompt(s, f, 'handLimit', [f.player], 'choice', { player: f.player, limit: s.handLimit }, {
      [f.player]: { cards: limitCards(s, f.player).map((c) => c.uid), targets: limitTargets(s, f.player) },
    });
  },
  input(s, f, pid, a) {
    check(a.type === 'choose', 'Выберите карту и игрока');
    const { uid, to } = a.value ?? {};
    check(limitCards(s, pid).some((c) => c.uid === uid), 'Эту карту отдать нельзя');
    check(limitTargets(s, pid).includes(to), 'Отдать можно только игроку с наименьшим числом карт');
    transferFromHand(s, pid, to, uid);
    addLog(s, { type: 'handLimitGive', from: pid, to });
    addPrivate(s, to, { type: 'received', card: player(s, to).hand[player(s, to).hand.length - 1].id, from: pid });
    pop(s, f);
  },
  timeout(s, f) {
    // Решение 6.4: избыток карт — случайно.
    const uid = peekShuffle(s, limitCards(s, f.player))[0].uid;
    const to = peekShuffle(s, limitTargets(s, f.player))[0];
    return [{ pid: f.player, action: { type: 'choose', value: { uid, to } } }];
  },
};

// ---------- Секстант: все одновременно отдают по предмету соседу ----------

function sextantCards(s: GameState, pid: PlayerId): Card[] {
  return player(s, pid).hand.filter((c) => !isActiveBribe(s, c)); // Замок можно
}

export const sextantHandler: FrameHandler = {
  run(s, f) {
    const waiting = allIds(s).filter((p) => !(p in f.choices) && sextantCards(s, p).length > 0);
    if (waiting.length > 0) {
      const priv: Record<string, Record<string, unknown>> = {};
      for (const p of waiting) priv[p] = { cards: sextantCards(s, p).map((c) => c.uid), to: nextPlayer(s, p, f.dir) };
      setPrompt(s, f, 'sextantGive', waiting, 'choice', { dir: f.dir }, priv);
      return;
    }
    const moving: { card: Card; from: PlayerId; to: PlayerId }[] = [];
    for (const [pid, uid] of Object.entries(f.choices as Record<string, string>)) {
      moving.push({ card: removeFromHand(s, pid, uid), from: pid, to: nextPlayer(s, pid, f.dir) });
    }
    for (const m of moving) {
      giveCard(s, m.card, m.from, m.to);
      addPrivate(s, m.to, { type: 'received', card: m.card.id, from: m.from });
    }
    addLog(s, { type: 'sextantDone', dir: f.dir });
    pop(s, f);
  },
  input(s, f, pid, a) {
    check(a.type === 'choose', 'Выберите предмет');
    check(!(pid in f.choices), 'Вы уже выбрали');
    check(sextantCards(s, pid).some((c) => c.uid === a.value), 'Эту карту отдать нельзя');
    f.choices[pid] = a.value;
  },
  timeout(s, f) {
    return s.prompt!.players.map((pid) => ({
      pid,
      action: { type: 'choose', value: peekShuffle(s, sextantCards(s, pid))[0].uid } as Action,
    }));
  },
};

// ---------- Революционер ----------

function revCards(s: GameState, pid: PlayerId): Card[] {
  return player(s, pid).hand.filter((c) => !isActiveBribe(s, c)); // Замок можно отдать (комментарий к Замку)
}

/** Проверка перераспределения: каждый отдавший (кроме Революционера) получает ровно одну карту, остальные — Революционеру. */
function validRevAssign(s: GameState, f: Frame, value: any): string | null {
  if (!value || typeof value !== 'object') return 'Распределите все карты';
  const R: PlayerId = f.player;
  const pool: string[] = f.pool;
  const forced: string[] = f.forced;
  const count = new Map<PlayerId, number>();
  for (const uid of pool) {
    const to = value[uid];
    if (!s.players.some((p) => p.id === to)) return 'Каждую карту нужно кому-то отдать';
    if (forced.includes(uid) && to !== R) return 'Полученную Взятку Революционер оставляет себе';
    count.set(to, (count.get(to) ?? 0) + 1);
  }
  const givers = Object.keys(f.given).filter((p) => p !== R);
  const free = pool.length - forced.length;
  const needEach = Math.min(givers.length, free);
  let served = 0;
  for (const [to, n] of count) {
    if (to === R) continue;
    if (!givers.includes(to)) return 'Отдавать можно только тем, кто отдал карту';
    if (n !== 1) return 'Каждый получает ровно одну карту';
    served++;
  }
  if (served !== needEach) return 'Каждый отдавший должен получить карту';
  return null;
}

export const revolutionHandler: FrameHandler = {
  run(s, f) {
    const R: PlayerId = f.player;
    if (f.step === 'collect') {
      const waiting = allIds(s).filter((p) => !(p in f.given) && revCards(s, p).length > 0);
      if (waiting.length > 0) {
        const priv: Record<string, Record<string, unknown>> = {};
        for (const p of waiting) priv[p] = { cards: revCards(s, p).map((c) => c.uid) };
        setPrompt(s, f, 'revolutionGive', waiting, 'choice', { player: R }, priv);
        return;
      }
      const pool: string[] = [];
      const forced: string[] = [];
      const moving: { card: Card; from: PlayerId }[] = [];
      for (const [pid, uid] of Object.entries(f.given as Record<string, string>)) {
        moving.push({ card: removeFromHand(s, pid, uid), from: pid });
      }
      for (const m of moving) {
        giveCard(s, m.card, m.from, R);
        pool.push(m.card.uid);
        if (m.card.id === 'bribe' && m.from !== R) forced.push(m.card.uid); // обязан оставить себе
      }
      addPrivate(s, R, { type: 'sawRevolution', cards: moving.map((m) => ({ from: m.from, card: m.card.id })) });
      f.pool = pool;
      f.forced = forced;
      f.origin = Object.fromEntries(moving.map((m) => [m.card.uid, m.from]));
      f.step = 'distribute';
      delete f.tid;
    }
    if (f.pool.length === 0) {
      pop(s, f);
      return;
    }
    setPrompt(s, f, 'revolutionDistribute', [R], 'choice', { player: R }, {
      [R]: { pool: f.pool, forced: f.forced, origin: f.origin, givers: Object.keys(f.given) },
    });
  },
  input(s, f, pid, a) {
    check(a.type === 'choose', 'Сделайте выбор');
    if (f.step === 'collect') {
      check(!(pid in f.given), 'Вы уже отдали');
      check(revCards(s, pid).some((c) => c.uid === a.value), 'Эту карту отдать нельзя');
      f.given[pid] = a.value;
      return;
    }
    const err = validRevAssign(s, f, a.value);
    if (err) fail(err);
    const R: PlayerId = f.player;
    for (const uid of f.pool as string[]) {
      const to = a.value[uid];
      if (to === R) continue;
      const c = transferFromHand(s, R, to, uid);
      addPrivate(s, to, { type: 'received', card: c.id, from: R });
    }
    addLog(s, { type: 'revolutionDone', player: R });
    pop(s, f);
  },
  timeout(s, f) {
    if (f.step === 'collect') {
      return s.prompt!.players.map((pid) => ({
        pid,
        action: { type: 'choose', value: peekShuffle(s, revCards(s, pid))[0].uid } as Action,
      }));
    }
    return [{ pid: f.player, action: { type: 'choose', value: defaultRevAssign(s, f) } }];
  },
};

/** По умолчанию: вернуть карты прежним владельцам (полученную Взятку — оставить). */
export function defaultRevAssign(s: GameState, f: Frame): Record<string, PlayerId> {
  const R: PlayerId = f.player;
  const res: Record<string, PlayerId> = {};
  const givers = Object.keys(f.given).filter((p) => p !== R);
  const unserved = givers.filter((g) => !(f.pool as string[]).some((u) => f.origin[u] === g && !f.forced.includes(u)));
  for (const uid of f.pool as string[]) {
    if (f.forced.includes(uid)) res[uid] = R;
    else if (f.origin[uid] !== R) res[uid] = f.origin[uid];
    else res[uid] = unserved.shift() ?? R;
  }
  return res;
}
