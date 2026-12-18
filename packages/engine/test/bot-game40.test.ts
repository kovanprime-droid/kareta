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

describe('Бот: прикрыть от атакующего с известным Кинжалом (автор)', () => {
  const setup = (pAtt: number) => {
    let s = scenario({ players: [{ hand: ['net'], prof: 'doctor' }, { hand: ['dagger', 'hammer'] }, { hand: ['whip'] }, { hand: ['rum'] }], current: 1 });
    const bot: any = new Bot(P(0), {});
    bot.decide(getPlayerView(s, P(0)));
    bot.items.gained(P(1), 'dagger');
    if (pAtt > 0.5) for (let i = 0; i < 6; i++) bot.b.sameTeam(P(0), P(1), 50);
    s = act(s, P(1), { type: 'attack', target: P(2) });
    for (let i = 0; i < 5 && s.prompt && !s.prompt.players.includes(P(0)); i++) s = act(s, s.prompt.players[0], s.prompt.kind === 'support' ? { type: 'support', side: 'none' } : { type: 'ok' });
    return bot.decide(getPlayerView(s, P(0)));
  };
  it('не знаю атакующего — встаю за защищающегося', () => {
    expect(setup(0)).toMatchObject({ type: 'support', side: 'def' });
  });
  it('атакующий — мой уверенный союзник — не прикрываю', () => {
    expect(setup(1)).not.toMatchObject({ side: 'def' });
  });
});

describe('Бот: партия 43 (автор)', () => {
  it('подкупленный встал за противника — карты и профессию за него не играет', () => {
    const s = scenario({ players: [{ hand: ['net'], prof: 'illusionist' }, { hand: ['dagger'] }, { hand: ['whip'] }, { hand: ['rum'] }] });
    const bot: any = new Bot(P(0), {});
    bot.decide(getPlayerView(s, P(0)));
    for (let i = 0; i < 6; i++) bot.b.sameTeam(P(0), P(1), 50);
    for (let i = 0; i < 6; i++) bot.b.sameTeam(P(0), P(2), 0.02);
    const c = { attacker: P(1), defender: P(2), supporters: [{ p: P(0), side: 'def' }] };
    expect(bot.wantedSide(c)).toBeNull();
    expect(bot.wantedSide({ ...c, supporters: [{ p: P(0), side: 'att' }] })).toBe('att');
  });
});

describe('Бот: партия 47 (автор)', () => {
  const run = (looked: boolean) => {
    let s = scenario({ players: [{ hand: ['net'], prof: 'doctor' }, { hand: ['dagger'] }, { hand: ['whip'] }, { hand: ['rum'] }], current: 1 });
    const bot: any = new Bot(P(0), {});
    bot.decide(getPlayerView(s, P(0)));
    if (looked) bot.looked.add(`${P(3)}|${P(2)}`);
    s = act(s, P(1), { type: 'attack', target: P(2) });
    for (let i = 0; i < 6 && s.prompt && s.prompt.kind !== 'window'; i++) {
      const who = s.prompt.players[0];
      s = act(s, who, s.prompt.kind === 'support' ? { type: 'support', side: who === P(3) ? 'att' : 'none' } : { type: 'ok' });
    }
    bot.decide(getPlayerView(s, P(0)));
    return bot.b.pSame(P(3), P(1));
  };
  it('поддержка от того, кто ещё никого не смотрел, — слабый сигнал', () => {
    const blind = run(false);
    const seen = run(true);
    expect(blind).toBeLessThan(0.6);
    expect(seen).toBeGreaterThan(blind + 0.1);
  });
});

describe('Бот: партия 53 (автор)', () => {
  it('ответ союзнику без Сумки: смена профессии важнее нашего победного предмета', () => {
    let s = scenario({ players: [{ hand: ['dagger'], prof: 'spy', aff: 'B' }, { hand: ['chaplet', 'victory_b', 'hammer'], aff: 'B' }, { hand: ['whip'], aff: 'A' }, { hand: ['rum'], aff: 'A' }], deck: [], deckExact: true });
    const bot: any = new Bot(P(1), {});
    bot.decide(getPlayerView(s, P(1)));
    for (let i = 0; i < 6; i++) bot.b.sameTeam(P(1), P(0), 50);
    // профессия союзника открыта и использована
    s.players[0].profession.revealed = true;
    s.players[0].profession.used = true;
    bot.usedProf.add(P(0));
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'dagger') });
    expect(bot.decide(getPlayerView(s, P(1)))).toMatchObject({ type: 'respond', uids: [uid(s, P(1), 'chaplet')] });
  });

  it('союзник только что отдал мне наш победный предмет — обратно не возвращаю', () => {
    const s = scenario({ players: [{ hand: ['net'], aff: 'B' }, { hand: ['victory_b', 'hammer'], aff: 'B', prof: 'doctor' }, { hand: ['whip'], aff: 'A' }, { hand: ['rum'], aff: 'A' }] });
    const bot: any = new Bot(P(1), {});
    const v = getPlayerView(s, P(1));
    bot.decide(v);
    for (let i = 0; i < 6; i++) bot.b.sameTeam(P(1), P(0), 50);
    for (let i = 0; i < 6; i++) bot.b.sameTeam(P(1), P(2), 0.02);
    const before = bot.giveScore('victory_b', P(0), v);
    bot.gotFrom.set('victory_b', { from: P(0), turn: v.turnNumber });
    expect(bot.giveScore('victory_b', P(0), v)).toBeLessThan(before - 10);
  });
});
