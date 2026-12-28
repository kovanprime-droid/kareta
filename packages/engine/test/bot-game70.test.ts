import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { P, scenario } from './helpers';

// Автор (партия 70, ход 22): Гамма по Священнику отдал kovan Взятку; Бета, зная, что Взятка у Гаммы, тут же напал на Гамму
// и проиграл — kovan был обязан встать за Гамму.
describe('Бот: чужая Взятка (автор, партия 70)', () => {
  const setup = () => {
    const s = scenario({
      players: [
        { hand: ['dagger', 'brick'], aff: 'A', prof: 'scientist' },
        { hand: ['mirror', 'sextant'], aff: 'A' },
        { hand: ['monocle'], aff: 'B' },
        { hand: ['contract', 'compass'], aff: 'B' },
      ],
    });
    const bot: any = new Bot(P(0), {});
    bot.decide(getPlayerView(s, P(0)));
    for (let i = 0; i < 6; i++) { bot.b.sameTeam(P(0), P(1), 50); bot.b.sameTeam(P(2), P(3), 50); }
    return { bot, v: getPlayerView(s, P(0)) };
  };
  it('Взятка у противника, он отдаёт карту на выбор моему союзнику — союзник, вероятно, подкуплен', () => {
    const { bot } = setup();
    bot.items.gained(P(3), 'bribe');
    bot.guessBribe(P(3), P(1), 0.85);
    expect(bot.bribeGuess).toMatchObject({ briber: P(3), bribed: P(1) });
    expect(bot.bribeGuess.p).toBeGreaterThan(0.7);
  });
  it('подкупленный союзник встанет в защиту подкупившего — атака на него хуже', () => {
    const a = setup();
    const before = a.bot.bestAttack(a.v, P(3)).pWin;
    a.bot.bribeGuess = { briber: P(3), bribed: P(1), p: 0.85 };
    const after = a.bot.bestAttack(a.v, P(3)).pWin;
    expect(after).toBeLessThan(before - 0.15);
  });
});
