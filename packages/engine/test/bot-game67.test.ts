import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { P, scenario, uid } from './helpers';

// Автор (партия 67, ходы 36 и 40): Гамма дважды сунул союзнику-атакующему Кандалы, которые тот ему передал.
describe('Бот: Кандалы союзника-атакующего (автор, партия 67)', () => {
  const setup = (hand: string[], prof: string) => {
    const s = scenario({ players: [{ hand, aff: 'A', prof }, { hand: ['throwing_knives', 'net'], aff: 'A' }, { hand: ['whip'], aff: 'B' }, { hand: ['rum'], aff: 'B' }] });
    const bot: any = new Bot(P(0), {});
    bot.decide(getPlayerView(s, P(0)));
    for (let i = 0; i < 6; i++) bot.b.sameTeam(P(0), P(1), 50);
    bot.items.gained(P(1), 'throwing_knives');
    bot.items.gained(P(1), 'net');
    return { s, bot };
  };
  it('своей силы нет, у союзника Сети и Метательные ножи — я не атакующий, Кандалы ему не отдаю', () => {
    const { s, bot } = setup(['shackles', 'bag_a', 'brick'], 'scientist');
    const a: any = bot.decide(getPlayerView(s, P(0)));
    expect(a.type === 'trade' && a.partner === P(1) && a.uid === uid(s, P(0), 'shackles')).toBe(false);
  });
  it('Кандалы мне передал союзник — даже будучи атакующим, ему их не возвращаю', () => {
    const { s, bot } = setup(['shackles', 'dagger', 'brick'], 'thug');
    bot.shacklesFor = P(1);
    const a: any = bot.decide(getPlayerView(s, P(0)));
    expect(a.type === 'trade' && a.partner === P(1) && a.uid === uid(s, P(0), 'shackles')).toBe(false);
  });
});
