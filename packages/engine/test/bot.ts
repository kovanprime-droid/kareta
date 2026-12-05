// Случайный «игрок» для прогонов: пробует случайные действия, при отказе — действие по таймауту.
import { applyAction, timeoutActions } from '../src/engine';
import { Action, GameState, PlayerId } from '../src/types';

export function makeRng(seed: number) {
  let x = seed | 0;
  return () => {
    x = (x + 0x6d2b79f5) | 0;
    let t = Math.imul(x ^ (x >>> 15), x | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickOf<T>(r: () => number, a: T[]): T {
  return a[Math.floor(r() * a.length)];
}

export function randomAction(s: GameState, pid: PlayerId, r: () => number): Action | null {
  const p = s.prompt!;
  const priv: any = p.private[pid] ?? {};
  const me = s.players.find((x) => x.id === pid)!;
  const others = s.players.filter((x) => x.id !== pid).map((x) => x.id);
  const anyCard = () => (me.hand.length ? pickOf(r, me.hand).uid : 'none');
  // Подражатель: иногда копирует доступную профессию.
  if (Array.isArray(priv.imitate) && priv.imitate.length && r() < 0.3) return { type: 'imitate', target: pickOf(r, priv.imitate) };
  if (me.profession.imitator?.pending && r() < 0.2) return { type: 'imitateCancel' };
  switch (p.kind) {
    case 'turn': {
      const roll = r();
      if (priv.canPlayProfession && roll < 0.25)
        return { type: 'playProfession', params: { target: pickOf(r, others), kind: r() < 0.5 ? 'affiliation' : 'hand' } };
      if (priv.canMagister && roll < 0.3) return { type: 'magister' };
      const m: string[] = priv.mainActions;
      if (!m.length) return { type: 'endTurn' };
      const weighted = m.filter((x) => x !== 'declare' || r() < 0.05);
      if (!weighted.length) return { type: 'pass' };
      const a = pickOf(r, weighted);
      if (a === 'trade') {
        const t: any = { type: 'trade', partner: pickOf(r, others), uid: anyCard() };
        if (me.profession.id === 'diplomat' && r() < 0.5) t.diplomat = pickOf(r, ['victory_a', 'victory_b', 'dagger', 'lock', 'rum']);
        if (me.profession.id === 'marauder' && r() < 0.5) t.marauder = true;
        return t;
      }
      if (a === 'attack') return { type: 'attack', target: pickOf(r, others), quiet: !!priv.esChe && r() < 0.5 };
      if (a === 'hammer') return { type: 'hammer', uid: anyCard() };
      if (a === 'declare') {
        const allies = others.filter(() => r() < 0.5);
        const team = [pid, ...allies];
        const n = r() < 0.5 ? 2 : 3;
        return { type: 'declare', allies, items: Array.from({ length: n }, () => ({ holder: pickOf(r, team) })) };
      }
      return { type: a } as Action;
    }
    case 'window': {
      if (r() < 0.6) return { type: 'ok' };
      if (priv.canPlayRum) {
        const rum = me.hand.find((c) => c.id === 'rum');
        if (rum) return { type: 'playItem', uid: rum.uid };
      }
      if (priv.canIntervene) return { type: 'playProfession' };
      const opts: any[] = priv.options ?? [];
      if (!opts.length) return { type: 'ok' };
      const o = pickOf(r, opts);
      const params: any = {};
      if (o.targets) params.target = pickOf(r, o.targets);
      if (o.needsWinner) params.winner = r() < 0.5 ? 'att' : 'def';
      return o.kind === 'item' ? { type: 'playItem', uid: o.uid, params } : { type: 'playProfession', params };
    }
    case 'tradeResponse': {
      if (priv.canRefuse && r() < 0.3) return { type: 'refuse' };
      const legal: string[] = [...priv.legal];
      const uids: string[] = [];
      while (uids.length < priv.count) uids.push(legal.splice(Math.floor(r() * legal.length), 1)[0]);
      return { type: 'respond', uids };
    }
    case 'tieClairvoyant':
      return priv.clairvoyant && r() < 0.5 ? { type: 'playProfession' } : { type: 'ok' };
    case 'quietPoll':
      return { type: 'choose', value: r() < 0.7 ? 'ok' : 'full' };
    case 'defenderPriest':
      return priv.priest && r() < 0.3 ? { type: 'playProfession' } : { type: 'ok' };
    case 'support': {
      if (priv.priest && r() < 0.3) return { type: 'playProfession' };
      return { type: 'support', side: pickOf(r, priv.sides) };
    }
    case 'winnerChoice':
      return { type: 'choose', value: r() < 0.5 ? 'info' : 'luggage' };
    case 'winnerTake':
      return { type: 'choose', value: priv.takeable.length && r() < 0.8 ? pickOf(r, priv.takeable) : null };
    case 'giveWill':
      return { type: 'choose', value: r() < 0.5 };
    case 'tradeEffect':
      return { type: 'choose', value: { use: r() < 0.7, dir: r() < 0.5 ? 1 : -1 } };
    case 'scientistPick':
      return { type: 'choose', value: { uid: (pickOf(r, priv.cards) as any).uid, mode: r() < 0.5 ? 'perform' : 'forbid' } };
    case 'unemployedPick':
      return { type: 'choose', value: pickOf(r, priv.options) };
    case 'diplomatGive':
      return { type: 'choose', value: (pickOf(r, priv.cards) as any).uid };
    case 'resellerAdd':
      return { type: 'choose', value: anyCard() };
    case 'clairvoyantPick': {
      const d = [...priv.deck];
      const v: string[] = [];
      while (v.length < priv.count) v.push(d.splice(Math.floor(r() * d.length), 1)[0].uid);
      return { type: 'choose', value: v };
    }
  }
  return null; // остальное — действием по таймауту
}

export interface StepInfo {
  pid: PlayerId;
  action: Action;
}

/** Один шаг случайной партии. Возвращает новое состояние. */
export function botStep(s: GameState, r: () => number): { s: GameState; info: StepInfo } {
  const pid = pickOf(r, s.prompt!.players);
  const a = randomAction(s, pid, r);
  if (a) {
    const res = applyAction(s, pid, a);
    if (res.ok) return { s: res.state, info: { pid, action: a } };
  }
  const t = timeoutActions(s).find((x) => x.pid === pid) ?? timeoutActions(s)[0];
  const res = applyAction(s, t.pid, t.action);
  if (!res.ok) throw new Error(`Действие по таймауту отклонено: ${res.error} ${JSON.stringify(t)} prompt=${s.prompt!.kind}`);
  return { s: res.state, info: t };
}
