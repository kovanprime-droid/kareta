import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { P, act, scenario, uid } from './helpers';

// Автор (партии 37–40): пока никто никого не знает, выгодно только набираться картами — атакой ради ничьей.
describe('Бот: начало партии (автор, партия 40)', () => {
  it('мусор по кругу не гоняет — атакует', () => {
    const s = scenario({ players: [{ hand: ['corrosion', 'broken_mirror', 'contract'], prof: 'doctor' }, { hand: ['dagger'] }, { hand: ['whip'] }, { hand: ['net'] }] });
    const bot = new Bot(P(0), {});
    expect(bot.decide(getPlayerView(s, P(0)))).toMatchObject({ type: 'attack' });
  });

  it('Сумку не отдаёт — атакует', () => {
    const s = scenario({ players: [{ hand: ['bag_a', 'monocle', 'privilege'], aff: 'A', prof: 'doctor' }, { hand: ['dagger'] }, { hand: ['whip'] }, { hand: ['net'] }] });
    const bot = new Bot(P(0), {});
    expect(bot.decide(getPlayerView(s, P(0)))).toMatchObject({ type: 'attack' });
  });

  it('с Кандалами атаковать нельзя — сбрасывает их обменом', () => {
    const s = scenario({ players: [{ hand: ['shackles', 'bag_a'], prof: 'doctor' }, { hand: ['dagger'] }, { hand: ['whip'] }, { hand: ['net'] }] });
    const bot = new Bot(P(0), {});
    expect(bot.decide(getPlayerView(s, P(0)))).toMatchObject({ type: 'trade', uid: uid(s, P(0), 'shackles') });
  });

  it('в ответ на обмен — Монокль, а не Сумка', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['bag_a', 'monocle', 'hammer'] }, { hand: ['whip'] }, { hand: ['net'] }] });
    const bot = new Bot(P(1), {});
    bot.decide(getPlayerView(s, P(1)));
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'dagger') });
    const a: any = bot.decide(getPlayerView(s, P(1)));
    expect(a).toMatchObject({ type: 'respond', uids: [uid(s, P(1), 'monocle')] });
  });
});
