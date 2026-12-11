import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { P, act, scenario, uid } from './helpers';

function enemyBot(s: any, me: number, enemies: number[]) {
  const bot = new Bot(P(me), {});
  bot.decide(getPlayerView(s, P(me)));
  const b = (bot as any).b;
  for (const e of enemies) for (let i = 0; i < 6; i++) b.sameTeam(P(me), P(e), 0.02);
  return bot;
}

describe('Бот: Дипломат, Мародёр, Подражатель (автор)', () => {
  it('Дипломат: называет боёвку, которую точно видел у противника', () => {
    const s = scenario({ players: [{ hand: ['black_pearl', 'hammer'], prof: 'diplomat', aff: 'A' }, { hand: ['dagger', 'brick'], aff: 'B' }, { hand: ['rum'], aff: 'B' }, { hand: ['net'], aff: 'A' }] });
    const bot = enemyBot(s, 0, [1, 2]);
    (bot as any).items.gained(P(1), 'dagger');
    const a: any = bot.decide(getPlayerView(s, P(0)));
    expect(a).toMatchObject({ type: 'trade', partner: P(1), diplomat: 'dagger', uid: uid(s, P(0), 'black_pearl') });
    const s2 = act(s, P(0), a);
    expect(s2.status).toBe('playing');
  });

  it('Мародёр: обязательную к приёму карту противнику — требую две', () => {
    const s = scenario({ players: [{ hand: ['brick'], prof: 'marauder', aff: 'A' }, { hand: ['dagger', 'gloves', 'whip'], aff: 'B' }, { hand: ['rum'], aff: 'B' }] });
    const bot = enemyBot(s, 0, [1, 2]);
    const a: any = bot.decide(getPlayerView(s, P(0)));
    expect(a).toMatchObject({ type: 'trade', uid: uid(s, P(0), 'brick'), marauder: true });
  });

  it('Подражатель: копирует открытую сильную профессию уверенного противника и сразу играет', () => {
    let s = scenario({ players: [{ hand: ['brick', 'hammer'], prof: 'imitator', aff: 'A' }, { hand: ['dagger'], prof: 'spy', revealed: true, aff: 'B' }, { hand: ['rum'], aff: 'B' }, { hand: ['net'], aff: 'A' }] });
    const bot = enemyBot(s, 0, [1]);
    const priv: any = s.prompt!.private?.[P(0)];
    expect(priv?.imitate).toContain(P(1));
    const a: any = bot.decide(getPlayerView(s, P(0)));
    expect(a).toEqual({ type: 'imitate', target: P(1) });
    s = act(s, P(0), a);
    const b: any = bot.decide(getPlayerView(s, P(0)));
    expect(['playProfession', 'imitateCancel']).toContain(b.type);
    s = act(s, P(0), b);
  });
});
