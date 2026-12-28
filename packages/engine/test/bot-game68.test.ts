import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { P, scenario } from './helpers';

// Автор (партия 68, ходы 36 и 40): Гамма с одним Кольцом с ядом атаковал Бету под открытым Телохранителем Альфы.
describe('Бот: атака под Телохранителем, Кольцо с ядом (автор, партия 68)', () => {
  const setup = (myHand: string[], bodyguard = true) => {
    const s = scenario({
      players: [
        { hand: myHand, aff: 'B', prof: 'scientist' },
        { hand: ['brick'], aff: 'B' },
        { hand: ['monocle', 'sextant'], aff: 'A' },
        { hand: ['contract', 'compass'], aff: 'A', prof: 'bodyguard', revealed: bodyguard },
      ],
    });
    s.deck = [];
    const bot: any = new Bot(P(0), {});
    bot.decide(getPlayerView(s, P(0)));
    for (let i = 0; i < 6; i++) { bot.b.sameTeam(P(0), P(1), 50); bot.b.sameTeam(P(2), P(3), 50); }
    return { bot, v: getPlayerView(s, P(0)) };
  };
  it('под Телохранителем не иду — атакую самого Телохранителя', () => {
    const { bot, v } = setup(['poison_ring', 'hammer']);
    expect(bot.bestAttack(v).a.target).toBe(P(3));
  });
  it('Кольцо с ядом не превращает любую ничью в победу', () => {
    const { bot, v } = setup(['poison_ring', 'hammer'], false);
    bot.lostTo.set(P(3), { turn: v.turnNumber, boost: 99 });
    expect(bot.bestAttack(v).pWin).toBeLessThan(0.6);
  });
  it('чужой победный предмет при пустой колоде — проигрыш атаки дороже', () => {
    const a = setup(['poison_ring', 'hammer'], false);
    const b = setup(['poison_ring', 'victory_a'], false);
    expect(b.bot.bestAttack(b.v).score).toBeLessThan(a.bot.bestAttack(a.v).score);
  });
});

// Автор (партия 68): есть и Завещание, и Шкатулка — одно отдаю союзнику в ответ на его обмен (вместо Зеркала на Сумку).
describe('Бот: Завещание или Шкатулка союзнику в ответ (автор, партия 68)', () => {
  it('союзник предлагает Сумку — отвечаю Завещанием, не Зеркалом', () => {
    const s = scenario({ players: [{ hand: ['will', 'casket', 'mirror', 'brick'], aff: 'B' }, { hand: ['bag_b'], aff: 'B' }, { hand: ['monocle'], aff: 'A' }, { hand: ['sextant'], aff: 'A' }] });
    const bot: any = new Bot(P(0), {});
    bot.decide(getPlayerView(s, P(0)));
    for (let i = 0; i < 6; i++) bot.b.sameTeam(P(0), P(1), 50);
    const v = getPlayerView(s, P(0));
    const hand = v.me!.hand;
    const legal = hand.map((c: any) => c.uid);
    const a: any = (bot as any).onTradeResponse({ ...v, prompt: { ...(v.prompt ?? {}), timerId: 1 } }, { from: P(1) }, { offered: { id: 'bag_b', uid: 'x' }, legal });
    const id = hand.find((c: any) => c.uid === a.uids[0])!.id;
    expect(['will', 'casket']).toContain(id);
  });
});
