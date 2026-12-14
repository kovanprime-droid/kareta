import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { P, act, attack, scenario, uid } from './helpers';

describe('Бот: стычки и Монокль (автор, партия 21)', () => {
  it('при ничьей защищающийся играет Перчатки: стараемся победить и в защите', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['gloves'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1));
    expect((s.prompt!.public as any).totals).toEqual({ att: 1, def: 1 });
    const a: any = new Bot(P(1), {}).decide(getPlayerView(s, P(1)));
    expect(a).toMatchObject({ type: 'playItem', uid: uid(s, P(1), 'gloves') });
  });

  it('с Кольцом с ядом в руке защищающийся ничью не трогает — заберёт её Кольцом', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['gloves', 'poison_ring'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1));
    const a: any = new Bot(P(1), {}).decide(getPlayerView(s, P(1)));
    expect(a).toMatchObject({ type: 'ok' });
  });

  it('Монокль: отказ от него — маркер обмана; в начале бот Монокль сам не предлагает (автор, партия 40)', () => {
    let s = scenario({ players: [{ hand: ['monocle', 'hammer', 'rum'], prof: 'doctor' }, { hand: ['dagger'] }, { hand: ['whip'] }, { hand: ['net'] }] });
    const bot = new Bot(P(0), {});
    expect(bot.decide(getPlayerView(s, P(0)))).toMatchObject({ type: 'attack' });
    const a: any = { type: 'trade', partner: P(1), uid: uid(s, P(0), 'monocle') };
    (bot as any).myTradeCard = { id: 'monocle', partner: P(1) };
    (bot as any).shownTo.add(a.partner); // уже показал себя ему союзником
    s = act(s, P(0), a);
    s = act(s, a.partner, { type: 'refuse' });
    bot.decide(getPlayerView(s, P(0)));
    expect((bot as any).pAlly(a.partner)).toBeLessThan(0.05);
  });

  it('Монокль «от неизвестно кого» в начале: отказ — не маркер обмана (автор, партия 28)', () => {
    let s = scenario({ players: [{ hand: ['monocle', 'hammer', 'rum'], prof: 'doctor' }, { hand: ['dagger'] }, { hand: ['whip'] }, { hand: ['net'] }] });
    const bot = new Bot(P(0), {});
    bot.decide(getPlayerView(s, P(0)));
    const a: any = { type: 'trade', partner: P(1), uid: uid(s, P(0), 'monocle') };
    (bot as any).myTradeCard = { id: 'monocle', partner: P(1) };
    s = act(s, P(0), a);
    s = act(s, a.partner, { type: 'refuse' });
    bot.decide(getPlayerView(s, P(0)));
    expect((bot as any).pAlly(a.partner)).toBeGreaterThan(0.2);
  });
});
