import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { P, scenario } from './helpers';

// Автор (партия 54): все наши победные предметы у противников, а боты команды A 20 ходов менялись друг с другом ерундой.
// Решение: если ни у меня, ни у уверенного союзника нет наших предметов — атакую противника, когда уверен в своих силах.
describe('Бот: наших предметов в команде нет (автор, партия 54)', () => {
  const setup = (hand: string[]) => {
    const s = scenario({
      players: [
        { hand, aff: 'A', prof: 'doctor' },
        { hand: ['hammer', 'brick'], aff: 'A' },
        { hand: ['victory_a', 'rum'], aff: 'B' },
        { hand: ['victory_a', 'lock'], aff: 'B' },
      ],
      
    });
    const bot: any = new Bot(P(0), {});
    bot.decide(getPlayerView(s, P(0)));
    for (let i = 0; i < 6; i++) {
      bot.b.sameTeam(P(0), P(1), 50);
    }
    return { a: bot.decide(getPlayerView(s, P(0))), pW: bot.bestAttack(getPlayerView(s, P(0)))?.pWin };
  };
  it('есть перевес (Кинжал и Перчатки) — атакует, а не меняется с союзником', () => {
    const r = setup(['dagger', 'gloves', 'monocle']);
    expect(r.a.type).toBe('attack');
    expect([P(2), P(3)]).toContain(r.a.target);
  });
  it('перевеса нет — меняется, как раньше', () => {
    const r = setup(['monocle', 'privilege', 'coat']);
    // Ничья с союзником ради карты (старое правило) допустима, противника не атакует.
    expect(r.a.type === 'attack' && [P(2), P(3)].includes(r.a.target)).toBe(false);
  });
});
