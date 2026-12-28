import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { P, scenario } from './helpers';

// Автор (партия 66, ход 31): Бета Бюрократом сменил Гамме уже использованного Священника — Гамма получил свежего Провидца.
describe('Бот: Бюрократ (автор, партия 66)', () => {
  const setup = (enemyProf: string, enemyUsed: boolean, allyProf: string, allyUsed: boolean, seed = 1) => {
    const s = scenario({
      players: [
        { hand: ['hammer'], aff: 'B', prof: 'bureaucrat' },
        { hand: ['brick'], aff: 'B', prof: allyProf, revealed: true },
        { hand: ['monocle'], aff: 'A', prof: enemyProf, revealed: true },
        { hand: ['contract'], aff: 'A' },
      ],
    });
    const bot: any = new Bot(P(0), { seed });
    bot.decide(getPlayerView(s, P(0)));
    for (let i = 0; i < 6; i++) bot.b.sameTeam(P(0), P(1), 50);
    if (enemyUsed) bot.usedProf.add(P(2));
    if (allyUsed) bot.usedProf.add(P(1));
    const v = getPlayerView(s, P(0));
    return bot.ownTurnProfession(v, 'start');
  };
  it('использованного Священника противника не трогает', () => {
    expect(setup('priest', true, 'thug', false)).toBeNull();
  });
  it('неиспользованный Священник противника (Великая троица) — меняет ему, даже если союзнику тоже можно', () => {
    for (let seed = 1; seed <= 6; seed++) expect(setup('priest', false, 'clairvoyant', true, seed)).toMatchObject({ params: { target: P(2) } });
  });
  it('у союзника потрачена разовая профессия — освежает её', () => {
    expect(setup('priest', true, 'clairvoyant', true)).toMatchObject({ params: { target: P(1) } });
  });
  it('сильная профессия противника не из троицы и потраченная у союзника — 50/50', () => {
    const t = new Set<string>();
    for (let seed = 1; seed <= 16; seed++) t.add(setup('thug', false, 'clairvoyant', true, seed)?.params?.target);
    expect(t).toEqual(new Set([P(1), P(2)]));
  });
});
