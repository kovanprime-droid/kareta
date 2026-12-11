import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { P, act, okAll, scenario, uid } from './helpers';

describe('Бот: партия 28 (автор)', () => {
  it('наблюдатель: обмен начали с предложения Сумки — почти наверняка союз', () => {
    let s = scenario({ players: [{ hand: ['brick'] }, { hand: ['bag_a', 'hammer'] }, { hand: ['rum', 'whip'] }, { hand: ['net'] }], current: 1 });
    const bot = new Bot(P(0), {});
    bot.decide(getPlayerView(s, P(0)));
    s = act(s, P(1), { type: 'trade', partner: P(2), uid: uid(s, P(1), 'bag_a') });
    s = act(s, P(2), { type: 'respond', uids: [uid(s, P(2), 'whip')] });
    for (let i = 0; i < 10 && s.prompt && s.prompt.kind !== 'turn'; i++) {
      if (s.prompt.kind === 'window') s = okAll(s);
      else if (s.prompt.kind === 'tradeEffect') s = act(s, s.prompt.players[0], { type: 'choose', value: { use: true } });
      else break;
    }
    expect(s.log.some((e: any) => e.type === 'tradeEffect' && e.card === 'bag_blank')).toBe(true);
    bot.decide(getPlayerView(s, P(0)));
    expect((bot as any).b.pSame(P(1), P(2))).toBeGreaterThan(0.85);
  });

  it('плохую карту — уверенному противнику, а не пустой обмен с союзником', () => {
    const s = scenario({ players: [{ hand: ['black_pearl', 'brick', 'privilege'] }, { hand: ['dagger'] }, { hand: ['whip'] }, { hand: ['net'] }] });
    const bot = new Bot(P(0), {});
    bot.decide(getPlayerView(s, P(0)));
    const b = (bot as any).b;
    for (let i = 0; i < 6; i++) b.sameTeam(P(0), P(1), 50);
    for (let i = 0; i < 6; i++) b.sameTeam(P(0), P(2), 0.02);
    const a: any = bot.decide(getPlayerView(s, P(0)));
    expect(a).toMatchObject({ type: 'trade', uid: uid(s, P(0), 'black_pearl') });
    expect((bot as any).pAlly(a.partner)).toBeLessThan(0.15);
  });

  it('победа ждёт пустой колоды — бессмысленно не атакуем', () => {
    const s = scenario({ players: [{ hand: ['victory_a', 'dagger', 'gloves', 'shotgun'], aff: 'A' }, { hand: ['victory_a', 'victory_a', 'bag_a'], aff: 'A' }, { hand: ['brick'], aff: 'B' }, { hand: ['hammer'], aff: 'B' }] });
    const bot = new Bot(P(0), {});
    bot.decide(getPlayerView(s, P(0)));
    const b = (bot as any).b;
    for (let i = 0; i < 6; i++) b.sameTeam(P(0), P(1), 50);
    const it = (bot as any).items;
    it.gained(P(1), 'victory_a');
    it.gained(P(1), 'bag_a');
    expect((bot as any).waitDeck(getPlayerView(s, P(0)))).toBe(true);
    const a: any = bot.decide(getPlayerView(s, P(0)));
    expect(a.type).not.toBe('attack');
  });
});
