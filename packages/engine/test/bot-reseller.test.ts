import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { P, act, scenario, uid } from './helpers';

function setup(sure: boolean) {
  let s = scenario({
    players: [
      { hand: ['bag_b', 'hammer'], aff: 'B' },
      { hand: ['rum', 'whip'], aff: 'B' },
      { hand: ['black_pearl', 'dagger'], prof: 'reseller', aff: 'A' },
      { hand: ['net'], aff: 'A' },
    ],
  });
  const bot = new Bot(P(2), {});
  bot.decide(getPlayerView(s, P(2)));
  const b = (bot as any).b;
  if (sure) for (let i = 0; i < 6; i++) { b.sameTeam(P(2), P(0), 0.02); b.sameTeam(P(2), P(1), 0.02); }
  s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'bag_b') });
  s = act(s, P(1), { type: 'respond', uids: [uid(s, P(1), 'whip')] });
  expect((s.prompt!.public as any).window).toBe('tradeIntervene');
  return { s, bot };
}

describe('Бот: Перекупщик (автор)', () => {
  it('обмен двух уверенных противников — вмешиваюсь, отдаю плохое, Сумку забираю себе', () => {
    let { s, bot } = setup(true);
    const a = bot.decide(getPlayerView(s, P(2)));
    expect(a).toEqual({ type: 'playProfession' });
    s = act(s, P(2), a!);
    for (let i = 0; i < 5 && s.prompt?.kind === 'window'; i++) s = act(s, s.prompt.players[0], { type: 'ok' });
    expect(s.prompt?.kind).toBe('resellerAdd');
    const add: any = bot.decide(getPlayerView(s, P(2)));
    expect(add.value).toBe(uid(s, P(2), 'black_pearl'));
    s = act(s, P(2), add);
    expect(s.prompt?.kind).toBe('resellerAssign');
    const asg: any = bot.decide(getPlayerView(s, P(2)));
    const bag = Object.entries(asg.value).find(([u]) => (s.prompt!.private as any)[P(2)]?.cards?.find((c: any) => c.uid === u)?.id === 'bag_b' || false);
    s = act(s, P(2), asg);
    expect(s.players[2].hand.some((c) => c.id === 'bag_b') || bag?.[1] === P(2)).toBe(true);
  });

  it('противники неизвестны — не вмешиваюсь', () => {
    const { s, bot } = setup(false);
    expect(bot.decide(getPlayerView(s, P(2)))).toEqual({ type: 'ok' });
  });
});

describe('Бот: Учёный (автор)', () => {
  it('обмен двух уверенных противников с Сумкой — вмешиваюсь и сам выполняю Сумку', () => {
    let s = scenario({
      players: [
        { hand: ['bag_b', 'hammer'], aff: 'B' },
        { hand: ['rum', 'whip'], aff: 'B' },
        { hand: ['black_pearl', 'dagger'], prof: 'scientist', aff: 'A' },
        { hand: ['net'], aff: 'A' },
      ],
    });
    const bot = new Bot(P(2), {});
    bot.decide(getPlayerView(s, P(2)));
    const b = (bot as any).b;
    for (let i = 0; i < 6; i++) { b.sameTeam(P(2), P(0), 0.02); b.sameTeam(P(2), P(1), 0.02); }
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'bag_b') });
    s = act(s, P(1), { type: 'respond', uids: [uid(s, P(1), 'whip')] });
    const a = bot.decide(getPlayerView(s, P(2)));
    expect(a).toEqual({ type: 'playProfession' });
    s = act(s, P(2), a!);
    for (let i = 0; i < 5 && s.prompt?.kind === 'window'; i++) s = act(s, s.prompt.players[0], { type: 'ok' });
    expect(s.prompt?.kind).toBe('scientistPick');
    const pick: any = bot.decide(getPlayerView(s, P(2)));
    const bagUid = ((s.prompt!.private as any)[P(2)].cards as any[]).find((c) => c.id === 'bag_b').uid;
    expect(pick.value).toEqual({ uid: bagUid, mode: 'perform' });
    s = act(s, P(2), pick);
  });
});
