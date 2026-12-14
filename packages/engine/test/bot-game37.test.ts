import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { P, scenario, uid } from './helpers';

describe('Бот: партия 37 (автор)', () => {
  it('союзник атакует — бот меняется с ним боёвкой, а не суёт мусор врагу', () => {
    const s = scenario({ players: [{ hand: ['contract', 'dagger', 'compass'], aff: 'A' }, { hand: ['net'], aff: 'A' }, { hand: ['whip'], aff: 'B' }, { hand: ['rum'], aff: 'B' }], deck: [], deckExact: true });
    const bot = new Bot(P(0), {});
    bot.decide(getPlayerView(s, P(0)));
    const b = (bot as any).b;
    for (let i = 0; i < 6; i++) b.sameTeam(P(0), P(1), 50);
    for (let i = 0; i < 6; i++) b.sameTeam(P(0), P(2), 0.02);
    (bot as any).lastAttackTurn.set(P(1), s.turnNumber);
    const a: any = bot.decide(getPlayerView(s, P(0)));
    expect(a).toMatchObject({ type: 'trade', partner: P(1), uid: uid(s, P(0), 'dagger') });
  });

  it('порог объявления — 90%, даже если союзник известен только по поведению', () => {
    const s = scenario({ players: [{ hand: ['net'] }, { hand: ['whip'] }, { hand: ['rum'] }, { hand: ['brick'] }] });
    const bot: any = new Bot(P(0), {});
    bot.decide(getPlayerView(s, P(0)));
    const v = getPlayerView(s, P(0));
    expect(bot.declareNeed(v, { action: { type: 'declare', allies: [P(1)], items: [] } })).toBe(0.9);
    expect(bot.hardKnown(P(1))).toBe(false);
  });
});
