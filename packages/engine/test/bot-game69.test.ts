import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { P, scenario } from './helpers';

// Автор (партия 69): Бета с Предводителем, Флюгером и Двойником в середине игры ни разу не атаковал противника.
describe('Бот: атаки в середине игры (автор, партия 69)', () => {
  const setup = (hand: string[], prof: string, enemy: string[] = ['monocle', 'sextant']) => {
    const s = scenario({
      players: [
        { hand, aff: 'A', prof },
        { hand: ['coat', 'privilege'], aff: 'A' },
        { hand: enemy, aff: 'B' },
        { hand: ['contract', 'compass'], aff: 'B' },
      ],
    });
    const bot: any = new Bot(P(0), {});
    bot.decide(getPlayerView(s, P(0)));
    for (let i = 0; i < 6; i++) { bot.b.sameTeam(P(0), P(1), 50); bot.b.sameTeam(P(2), P(3), 50); }
    return { s, bot, v: getPlayerView(s, P(0)) };
  };
  it('Предводитель и Флюгер входят в силу атаки', () => {
    const plain = setup(['lock', 'weather_vane', 'shotgun'], 'scientist');
    const leader = setup(['lock', 'weather_vane', 'shotgun'], 'leader');
    expect(leader.bot.myBoost('att', leader.v)).toBe(plain.bot.myBoost('att', plain.v) + 1);
    expect(plain.bot.myBoost('att', plain.v)).toBe(2);
  });
  it('Предводитель, Флюгер и Двойник — атакует противника, а не союзника ради ничьей', () => {
    const { s, bot } = setup(['lock', 'weather_vane', 'shotgun', 'mirror'], 'leader');
    const a: any = bot.decide(getPlayerView(s, P(0)));
    expect(a.type).toBe('attack');
    expect([P(2), P(3)]).toContain(a.target);
  });
  it('видел у противника боевые предметы — есть зачем зайти ещё раз; Хлыст и Метательные ножи — не повод', () => {
    const combat = setup(['dagger', 'shotgun'], 'scientist');
    combat.bot.items.see(P(2), ['rum', 'net']);
    const support = setup(['dagger', 'shotgun'], 'scientist');
    support.bot.items.see(P(2), ['whip', 'throwing_knives']);
    expect(combat.bot.bestAttack(combat.v, P(2)).score).toBeGreaterThan(support.bot.bestAttack(support.v, P(2)).score);
  });
});
