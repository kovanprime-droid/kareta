import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { P, act, scenario, uid } from './helpers';

// Автор (партии 58, 63): союзники-боты перекидывали друг другу один Кубок в ответ на обмен — пинг-понг.
describe('Бот: без пинг-понга победным предметом (автор, партии 58, 63)', () => {
  const setup = (hand: string[]) => {
    let s = scenario({ players: [{ hand: ['brick'], aff: 'B' }, { hand, aff: 'B' }, { hand: ['whip'], aff: 'A' }, { hand: ['rum'], aff: 'A' }] });
    const bot: any = new Bot(P(1), {});
    bot.decide(getPlayerView(s, P(1)));
    for (let i = 0; i < 6; i++) bot.b.sameTeam(P(0), P(1), 50);
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'brick') });
    return { s, bot };
  };
  it('Кубок, который союзник только что отдал, обратно не возвращает', () => {
    const { s, bot } = setup(['victory_b', 'hammer']);
    bot.gotFrom.set('victory_b', { from: P(0), turn: s.turnNumber });
    const a = bot.decide(getPlayerView(s, P(1)));
    expect(a).toMatchObject({ type: 'respond', uids: [uid(s, P(1), 'hammer')] });
  });
  it('есть карта с обменным свойством — отдаёт её, а не наш победный предмет', () => {
    const { s, bot } = setup(['victory_b', 'sextant']);
    const a = bot.decide(getPlayerView(s, P(1)));
    expect(a).toMatchObject({ type: 'respond', uids: [uid(s, P(1), 'sextant')] });
  });
});
