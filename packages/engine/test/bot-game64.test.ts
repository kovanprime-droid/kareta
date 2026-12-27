import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { P, scenario, uid } from './helpers';

// Автор (партия 64): Альфа и Бета 9 раз перекинули друг другу Кандалы и ничего не набрали к основной фазе.
describe('Бот: Кандалы (автор, партия 64)', () => {
  it('пока союзник неизвестен — Кандалы случайному игроку', () => {
    const targets = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const s = scenario({ players: [{ hand: ['shackles', 'brick'], prof: 'doctor' }, { hand: ['dagger'] }, { hand: ['whip'] }, { hand: ['net'] }] });
      const bot = new Bot(P(0), { seed });
      const a: any = bot.decide(getPlayerView(s, P(0)));
      expect(a).toMatchObject({ type: 'trade', uid: uid(s, P(0), 'shackles') });
      targets.add(a.partner);
    }
    expect(targets.size).toBeGreaterThan(1);
  });

  const mid = (hand: string[], prof = 'doctor') => {
    const s = scenario({ players: [{ hand, aff: 'A', prof }, { hand: ['brick'], aff: 'A' }, { hand: ['whip'], aff: 'B' }, { hand: ['rum'], aff: 'B' }] });
    const bot: any = new Bot(P(0), {});
    bot.decide(getPlayerView(s, P(0)));
    for (let i = 0; i < 6; i++) bot.b.sameTeam(P(0), P(1), 50);
    return { s, bot };
  };

  it('я сильный атакующий (Головорез с Кинжалом) — передаю Кандалы союзнику', () => {
    const { s, bot } = mid(['shackles', 'dagger', 'hammer'], 'thug');
    expect(bot.decide(getPlayerView(s, P(0)))).toMatchObject({ type: 'trade', partner: P(1), uid: uid(s, P(0), 'shackles') });
  });

  it('противник дважды выиграл в атаке за 10 ходов — Кандалы ему, это важнее Сумки союзнику', () => {
    const { s, bot } = mid(['shackles', 'bag_a', 'hammer']);
    bot.attackWins.set(P(2), [s.turnNumber - 2, s.turnNumber - 5]);
    expect(bot.decide(getPlayerView(s, P(0)))).toMatchObject({ type: 'trade', partner: P(2), uid: uid(s, P(0), 'shackles') });
  });

  it('Кандалы мне передал союзник-атакующий — союзнику их не отдаю, противнику — последними из плохих', () => {
    const { s, bot } = mid(['shackles', 'broken_mirror', 'hammer']);
    bot.shacklesFor = P(1);
    const v = getPlayerView(s, P(0));
    expect(bot.giveScore('shackles', P(1), v)).toBeLessThan(-30);
    expect(bot.forcedGiveRank('shackles', v)).toBeGreaterThan(bot.forcedGiveRank('broken_mirror', v));
    expect(bot.value('shackles', 'A', v)).toBeGreaterThan(bot.value('broken_mirror', 'A', v));
  });
});
