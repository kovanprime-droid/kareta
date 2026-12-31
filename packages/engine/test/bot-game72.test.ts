import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { act, attack, P, scenario, uid } from './helpers';

// Отзыв игрока по партии 72 (решения автора).
describe('Партия 72', () => {
  it('«Пас», нажатый до того, как на стол лёг новый предмет, не засчитывается', () => {
    let s = scenario({ players: [{ hand: ['weather_vane'] }, { hand: ['gloves'] }, { hand: ['brick'] }, { hand: ['mirror'] }] });
    s = attack(s, P(0), P(1));
    expect(s.prompt?.kind).toBe('window');
    const old = s.prompt!.timerId;
    s = act(s, P(1), { type: 'playItem', uid: uid(s, P(1), 'gloves'), params: {} } as any);
    expect(s.prompt!.timerId).not.toBe(old);
    s = act(s, P(0), { type: 'ok', seen: old });
    expect(s.prompt!.players).toContain(P(0)); // пас не засчитан — Флюгер ещё можно сыграть
    s = act(s, P(0), { type: 'ok', seen: s.prompt!.timerId });
    expect(s.prompt?.players ?? []).not.toContain(P(0));
  });

  const setup = (hand: string[], enemy: string[] = ['compass']) => {
    const s = scenario({
      players: [
        { hand, aff: 'B', prof: 'scientist' },
        { hand: ['mirror'], aff: 'B' },
        { hand: enemy, aff: 'A' },
        { hand: ['sextant'], aff: 'A' },
      ],
    });
    const bot: any = new Bot(P(0), {});
    bot.decide(getPlayerView(s, P(0)));
    for (let i = 0; i < 6; i++) { bot.b.sameTeam(P(0), P(1), 50); bot.b.sameTeam(P(2), P(3), 50); }
    return { s, bot, v: getPlayerView(s, P(0)) };
  };

  it('единственная карта, замеченная у одного игрока, у других из памяти вычёркивается', () => {
    const { bot } = setup(['brick']);
    bot.items.gained(P(1), 'poison_ring');
    bot.items.gained(P(2), 'poison_ring');
    expect(bot.items.expected(P(1), (x: string) => x === 'poison_ring')).toBe(0);
    expect(bot.items.expected(P(2), (x: string) => x === 'poison_ring')).toBe(1);
  });

  it('Ром: всегда против Телохранителя противника и против Дуэлянта, когда без Рома проиграем', () => {
    const { bot, v } = setup(['rum', 'brick']);
    const combat = { attacker: P(1), defender: P(2), supporters: [{ p: P(3), side: 'def' }], totals: { att: 2, def: 2 }, played: [] };
    const vv = { ...v, combat };
    expect(bot.onRum(vv, { player: P(3), profession: 'bodyguard' }, { canPlayRum: true })).toMatchObject({ type: 'playItem' });
    expect(bot.onRum(vv, { player: P(2), profession: 'duelist' }, { canPlayRum: true })).toMatchObject({ type: 'playItem' });
    expect(bot.onRum(vv, { player: P(1), profession: 'thug' }, { canPlayRum: true })).toEqual({ type: 'ok' }); // профессия союзника
  });

  it('собрал наши победные предметы — Жемчужину отдаю союзнику, а не противнику', () => {
    const { s, bot } = setup(['victory_b', 'victory_b', 'black_pearl', 'corrosion']);
    const a: any = bot.decide(getPlayerView(s, P(0)));
    expect(a).toMatchObject({ type: 'trade', partner: P(1), uid: uid(s, P(0), 'black_pearl') });
  });

  it('вежливость: у нас нет Сумок, у противника есть — предлагаю ему Грамоту', () => {
    const { s, bot } = setup(['privilege', 'brick'], ['bag_a', 'bag_b']);
    bot.items.see(P(2), ['bag_a', 'bag_b']);
    bot.shacklesFor = null;
    bot.strongEnemyAttacker = () => undefined;
    const vv = getPlayerView(s, P(0));
    const a: any = bot.bestTrade(vv, -Infinity);
    expect(a.a).toMatchObject({ type: 'trade', partner: P(2), uid: uid(s, P(0), 'privilege') });
  });

  it('вежливость: у нас обе Сумки, противник предложил Монокль — отвечаю своей Сумкой', () => {
    const { s, bot, v } = setup(['bag_a', 'bag_b', 'dagger']);
    const legal = s.players[0].hand.map((c: any) => c.uid);
    const a: any = bot.onTradeResponse({ ...v, prompt: { ...(v.prompt ?? {}), timerId: 7 } }, { from: P(2) }, { offered: { id: 'monocle', uid: 'x' }, legal, count: 1, canRefuse: false });
    expect(a).toEqual({ type: 'respond', uids: [uid(s, P(0), 'bag_b')] });
  });
});
