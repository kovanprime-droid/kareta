import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { P, scenario } from './helpers';

// Автор (партия 65, ход 10): Бета с одним Кольцом с ядом напал на Гамму, не учтя открытого Телохранителя противника в поддержке.
describe('Бот: Телохранитель поддержки в оценке атаки (автор, партия 65)', () => {
  const pWin = (bodyguard: boolean) => {
    const s = scenario({
      players: [
        { hand: ['poison_ring', 'hammer'], aff: 'B', prof: 'insurer' },
        { hand: ['brick'], aff: 'B' },
        { hand: ['monocle'], aff: 'A' },
        { hand: ['contract'], aff: 'A', prof: 'bodyguard', revealed: bodyguard },
      ],
    });
    const bot: any = new Bot(P(0), {});
    bot.decide(getPlayerView(s, P(0)));
    for (let i = 0; i < 6; i++) bot.b.sameTeam(P(0), P(1), 50);
    for (let i = 0; i < 6; i++) bot.b.sameTeam(P(2), P(3), 50);
    const v = getPlayerView(s, P(0));
    // На самого Телохранителя не идём (недавно проиграл ему) — сравниваем атаку на Гамму.
    bot.lostTo.set(P(3), { turn: v.turnNumber, boost: 99 });
    const atk = bot.bestAttack(v, P(2));
    expect(atk.a.target).toBe(P(2));
    return atk.pWin;
  };
  it('открытый Телохранитель у вероятного защитника снижает шанс победы атаки', () => {
    expect(pWin(true)).toBeLessThan(pWin(false));
  });
});
