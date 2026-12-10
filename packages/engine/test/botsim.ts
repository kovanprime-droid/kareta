// Прогон партий: боты против случайных игроков и друг против друга (без сети и браузера).
import { applyAction, timeoutActions } from '../src/engine';
import { createGame } from '../src/setup';
import { getPlayerView } from '../src/view';
import { Bot, BotOptions } from '../src/bot/bot';
import { Action, GameState, Org, PlayerId } from '../src/types';
import { makeRng, randomAction } from './bot';

export type Seat = 'bot' | 'random' | 'passive' | { bot: BotOptions };

export interface SimResult {
  winner: Org | null;
  reason: string;
  by?: PlayerId;
  turns: number;
  steps: number;
  orgs: Record<PlayerId, Org>;
  botFallbacks: number;
}

/** Одна партия. seats[i] — кто играет за место p{i}. */
export function simulate(seats: Seat[], seed: number, opts: { maxSteps?: number; maxTurns?: number; esChe?: boolean; assign?: (s: GameState) => Seat[] } = {}): SimResult {
  const n = seats.length;
  const r = makeRng(seed * 7919 + 13);
  let s = createGame({ players: seats.map((_, i) => ({ id: `p${i}`, name: `P${i}` })), seed, esChe: opts.esChe });
  const kinds = opts.assign ? opts.assign(s) : seats;
  const bots = new Map<PlayerId, Bot>();
  kinds.forEach((k, i) => {
    if (k === 'bot') bots.set(`p${i}`, new Bot(`p${i}`, { seed: seed * 31 + i }));
    else if (typeof k === 'object') bots.set(`p${i}`, new Bot(`p${i}`, { seed: seed * 31 + i, ...k.bot }));
  });
  const orgsAtStart = Object.fromEntries(s.players.map((p) => [p.id, p.affiliation]));
  let steps = 0;
  let fallbacks = 0;
  const max = opts.maxSteps ?? 20000;
  while (s.status === 'playing' && steps < max && s.turnNumber < (opts.maxTurns ?? Infinity)) {
    steps++;
    const prompt = s.prompt!;
    // Бот может отложить ответ (ждёт союзника в окне стычки) — тогда отвечает другой; отложили все — таймаут.
    const order = [...prompt.players].sort(() => r() - 0.5);
    let pid = order[0];
    let action: Action | null = null;
    let bot = bots.get(pid);
    for (const q of order) {
      pid = q;
      bot = bots.get(q);
      if (!bot) break;
      action = bot.decide(getPlayerView(s, q));
      if (action || !bot.deferred) break;
    }
    const kind = kinds[s.players.findIndex((p) => p.id === pid)];
    if (bot) {
      // решение уже принято в цикле выше
    } else if (kind === 'random' || kind === 'passive') {
      action = randomAction(s, pid, r);
      // «Пассивный» случайный игрок не объявляет победу и Магистра (иначе он сам себя губит).
      if (kind === 'passive' && action && (action.type === 'declare' || action.type === 'magister')) action = { type: 'endTurn' };
    }
    if (action) {
      const res = applyAction(s, pid, action);
      if (res.ok) {
        s = res.state;
        continue;
      }
      if (bot) {
        fallbacks++;
        if (process.env.BOT_DEBUG) console.log('отказ:', res.error, JSON.stringify(action), prompt.kind);
      }
    }
    const t = timeoutActions(s).find((x) => x.pid === pid) ?? timeoutActions(s)[0];
    const res = applyAction(s, t.pid, t.action);
    if (!res.ok) throw new Error(`таймаут отклонён: ${res.error}`);
    s = res.state;
  }
  // Последняя принадлежность (после Философа/Стратега) — по итоговому состоянию.
  const orgs = Object.fromEntries(s.players.map((p) => [p.id, p.affiliation]));
  void orgsAtStart;
  return { winner: s.result?.winner ?? null, reason: s.result?.reason ?? 'unfinished', by: s.result?.by, turns: s.turnNumber, steps, orgs, botFallbacks: fallbacks };
}
