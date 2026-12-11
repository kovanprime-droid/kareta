import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { addLog } from '../src/state';
import { P, act, scenario, uid } from './helpers';

// Партия 27: у союзника отработан Священник, у бота Чётки.
function setup(botHand: string[], allyOffer = 'privilege') {
  const s = scenario({
    players: [
      { hand: [allyOffer, 'rum'], prof: 'priest', revealed: true, aff: 'B' },
      { hand: botHand, aff: 'B' },
      { hand: ['dagger'], aff: 'A' },
      { hand: ['hammer'], aff: 'A' },
    ],
  });
  s.players[0].profession.used = true;
  addLog(s, { type: 'profession', player: P(0), profession: 'priest' } as any);
  const bot = new Bot(P(1), {});
  bot.decide(getPlayerView(s, P(1)));
  const b = (bot as any).b;
  for (let i = 0; i < 6; i++) b.sameTeam(P(1), P(0), 50);
  return { s, bot };
}

describe('Бот: смена отработанной профессии союзника (автор, партия 27)', () => {
  it('в ответ союзнику без Сумки — Чётки, а не Зеркало', () => {
    const { s: s0, bot } = setup(['chaplet', 'mirror', 'whip']);
    const s = act(s0, P(0), { type: 'trade', partner: P(1), uid: uid(s0, P(0), 'privilege') });
    expect(s.prompt?.kind).toBe('tradeResponse');
    expect(bot.decide(getPlayerView(s, P(1)))).toEqual({ type: 'respond', uids: [uid(s, P(1), 'chaplet')] });
  });

  it('нет Чёток, но есть Куртка — в ответ союзнику Куртка', () => {
    const { s: s0, bot } = setup(['coat', 'mirror', 'whip']);
    const s = act(s0, P(0), { type: 'trade', partner: P(1), uid: uid(s0, P(0), 'privilege') });
    expect(bot.decide(getPlayerView(s, P(1)))).toEqual({ type: 'respond', uids: [uid(s, P(1), 'coat')] });
  });

  it('есть Сумка — в ответ союзнику Сумка', () => {
    const { s: s0, bot } = setup(['chaplet', 'bag_b', 'whip']);
    const s = act(s0, P(0), { type: 'trade', partner: P(1), uid: uid(s0, P(0), 'privilege') });
    expect(bot.decide(getPlayerView(s, P(1)))).toEqual({ type: 'respond', uids: [uid(s, P(1), 'bag_b')] });
  });

  it('Чётки, сыгранные союзником на меня, не «обновляют» его собственную профессию', () => {
    const { s, bot } = setup(['mirror']);
    (bot as any).onEntry({ n: 999, type: 'tradeEffect', card: 'chaplet', player: P(0), target: P(2) }, getPlayerView(s, P(1)));
    expect((bot as any).usedProf.has(P(0))).toBe(true);
  });
});
