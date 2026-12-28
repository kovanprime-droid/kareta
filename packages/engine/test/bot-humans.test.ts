import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { P, scenario, uid } from './helpers';

// Автор (разбор партий людей №19 и №20).
describe('Бот: уроки партий людей (автор)', () => {
  const setup = (hand: string[], enemy: string[], deckEmpty = false) => {
    const s = scenario({
      players: [
        { hand, aff: 'B', prof: 'scientist' },
        { hand: ['mirror'], aff: 'B' },
        { hand: enemy, aff: 'A' },
        { hand: ['sextant'], aff: 'A' },
      ],
    });
    if (deckEmpty) s.deck = [];
    const bot: any = new Bot(P(0), {});
    bot.decide(getPlayerView(s, P(0)));
    for (let i = 0; i < 6; i++) { bot.b.sameTeam(P(0), P(1), 50); bot.b.sameTeam(P(2), P(3), 50); }
    return { s, bot, v: getPlayerView(s, P(0)) };
  };
  it('Сумка союзнику важнее атаки «нет наших предметов» (партия 54 не перебивает 53)', () => {
    const { s, bot } = setup(['bag_b', 'dagger', 'shotgun', 'brick'], ['monocle']);
    const a: any = bot.decide(getPlayerView(s, P(0)));
    expect(a).toMatchObject({ type: 'trade', partner: P(1), uid: uid(s, P(0), 'bag_b') });
  });
  it('победил: не уверен, где боёвка, — забираю Кинжал, а не наш победный предмет', () => {
    const { s, bot, v } = setup(['brick'], ['dagger', 'victory_b', 'monocle', 'privilege', 'compass']);
    bot.combat = { att: P(0), def: P(2) };
    const cards = s.players[2].hand;
    const a: any = bot.onWinnerTake(v, { cards, takeable: cards.map((c: any) => c.uid) });
    expect(a.value).toBe(uid(s, P(2), 'dagger'));
  });
  it('победил: знаю все руки и с Перчатками и Двойником меня не пробить — забираю наш победный предмет', () => {
    const { s, bot, v } = setup(['gloves', 'shotgun'], ['dagger', 'victory_b'], true);
    bot.items.see(P(2), ['dagger', 'victory_b']);
    bot.items.see(P(3), ['sextant']);
    bot.combat = { att: P(0), def: P(2) };
    const cards = s.players[2].hand;
    const a: any = bot.onWinnerTake(v, { cards, takeable: cards.map((c: any) => c.uid) });
    expect(a.value).toBe(uid(s, P(2), 'victory_b'));
  });
  it('готов объявить победу при пустой колоде — от обмена отказываюсь, но Коррозию отдаю', () => {
    const { s, bot, v } = setup(['victory_b', 'corrosion', 'will'], ['monocle'], true);
    bot.readyToDeclare = () => true;
    const legal = s.players[0].hand.map((c: any) => c.uid);
    const a: any = bot.onTradeResponse({ ...v, prompt: { ...(v.prompt ?? {}), timerId: 1 } }, { from: P(1) }, { offered: { id: 'rum', uid: 'x' }, legal, count: 1, canRefuse: true });
    expect(a).toEqual({ type: 'respond', uids: [uid(s, P(0), 'corrosion')] });
    const s2 = setup(['victory_b', 'will', 'brick'], ['monocle'], true);
    s2.bot.readyToDeclare = () => true;
    const legal2 = s2.s.players[0].hand.map((c: any) => c.uid);
    expect(s2.bot.onTradeResponse({ ...s2.v, prompt: { ...(s2.v.prompt ?? {}), timerId: 1 } }, { from: P(1) }, { offered: { id: 'rum', uid: 'x' }, legal: legal2, count: 1, canRefuse: true })).toEqual({ type: 'refuse' });
  });
});
