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

// Автор (партия 67): союзник выиграл несколько атак подряд — атакующий он, бот его поддержка.
describe('Бот: союзник-атакующий (автор, партия 67)', () => {
  const setup = (hand: string[], enemy: string[] = ['rum']) => {
    const s = scenario({ players: [{ hand, aff: 'A', prof: 'scientist' }, { hand: ['sextant'], aff: 'A' }, { hand: enemy, aff: 'B' }, { hand: ['tome'], aff: 'B' }] });
    s.turnNumber = 20;
    const bot: any = new Bot(P(0), {});
    bot.decide(getPlayerView(s, P(0)));
    for (let i = 0; i < 6; i++) { bot.b.sameTeam(P(0), P(1), 50); bot.b.sameTeam(P(2), P(3), 50); }
    for (let i = 0; i < 6; i++) bot.b.sameTeam(P(0), P(2), 0.02);
    bot.attackWins.set(P(1), [14, 16, 18]);
    return { s, bot, v: getPlayerView(s, P(0)) };
  };
  it('союзник атакует успешно — он атакующий, а не я', () => {
    const { bot, v } = setup(['dagger', 'brick']);
    expect(bot.allyAttacker(v)).toBe(P(1));
    expect(bot.strongAttacker(v)).toBe(false);
  });
  it('Кинжал — союзнику-атакующему', () => {
    const { s, bot } = setup(['dagger', 'brick', 'mirror']);
    const t: any = bot.bestTrade(getPlayerView(s, P(0)));
    expect(t.a).toMatchObject({ type: 'trade', partner: P(1), uid: uid(s, P(0), 'dagger') });
  });
  it('Флюгер: у противника Кинжал, на руке ценное — себе оставляю', () => {
    const { s, bot, v } = setup(['weather_vane', 'victory_a', 'bag_a'], ['dagger']);
    bot.items.gained(P(2), 'dagger');
    expect(bot.supportGive('weather_vane', v)).toBeLessThan(0);
    const a: any = bot.decide(getPlayerView(s, P(0)));
    expect(a.type === 'trade' && a.uid === uid(s, P(0), 'weather_vane')).toBe(false);
  });
  it('Флюгер: противник безоружен, на руке пусто — союзнику', () => {
    const { bot, v } = setup(['weather_vane', 'brick']);
    expect(bot.supportGive('weather_vane', v)).toBeGreaterThan(0);
  });
  it('Метательные ножи держу, но при Хлысте и Сетях без своей защиты одно отдаю', () => {
    const one = setup(['throwing_knives', 'brick']);
    expect(one.bot.supportGive('throwing_knives', one.v)).toBeLessThan(0);
    const two = setup(['whip', 'net', 'victory_a', 'bag_a'], ['dagger']);
    two.bot.items.gained(P(2), 'dagger');
    expect(two.bot.supportGive('net', two.v)).toBeGreaterThan(0);
  });
});
