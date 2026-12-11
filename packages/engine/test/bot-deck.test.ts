import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { P, scenario } from './helpers';

describe('Бот: состав опустевшей колоды (автор)', () => {
  it('в пустую колоду вернулся Двойник — кто добрал, у того Двойник', () => {
    const s = scenario({ players: [{ hand: ['brick'] }, { hand: ['hammer'] }, { hand: ['rum'] }, { hand: ['net'] }], deck: [] });
    s.deck = [];
    const bot: any = new Bot(P(1), {});
    bot.decide(getPlayerView(s, P(1)));
    const push = (e: any) => s.log.push({ n: s.log.length ? s.log[s.log.length - 1].n + 1 : 0, turn: s.turnNumber, ...e });
    push({ type: 'combatItem', player: P(2), card: 'shotgun', target: null });
    push({ type: 'combatEnd' });
    push({ type: 'tieDraw', player: P(0) });
    bot.decide(getPlayerView(s, P(1)));
    expect(bot.items.expected(P(0), (x: string) => x === 'shotgun')).toBe(1);
  });
});
