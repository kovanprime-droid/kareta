import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { P, act, attack, okAll, scenario, uid } from './helpers';

function know(bot: any, me: number, allies: number[], enemies: number[]) {
  const b = bot.b;
  for (let i = 0; i < 6; i++) {
    for (const a of allies) b.sameTeam(P(me), P(a), 50);
    for (const e of enemies) b.sameTeam(P(me), P(e), 0.02);
  }
}

describe('Бот: партии 29–36 (автор)', () => {
  it('обязательный ответ противнику — по порядку автора (Монокль раньше Кольца и Сумки)', () => {
    let s = scenario({ players: [{ hand: ['black_pearl', 'hammer'], aff: 'A' }, { hand: ['poison_ring', 'bag_b', 'monocle'], aff: 'B' }, { hand: ['rum'], aff: 'B' }, { hand: ['net'], aff: 'A' }] });
    const bot = new Bot(P(1), {});
    bot.decide(getPlayerView(s, P(1)));
    know(bot, 1, [2], [0, 3]);
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'black_pearl') });
    expect(bot.decide(getPlayerView(s, P(1)))).toEqual({ type: 'respond', uids: [uid(s, P(1), 'monocle')] });
  });

  it('Взятка заставляет поддержать противника против союзника — отменяю бой Священником', () => {
    let s = scenario({ players: [{ hand: ['bribe', 'dagger'], aff: 'A' }, { hand: ['hammer'], aff: 'B' }, { hand: ['brick', 'rum'], prof: 'priest', aff: 'B' }, { hand: ['net'], aff: 'A' }], current: 2 });
    const bot = new Bot(P(2), {});
    bot.decide(getPlayerView(s, P(2)));
    know(bot, 2, [1], [0, 3]);
    s = act(s, P(2), { type: 'trade', partner: P(0), uid: uid(s, P(2), 'brick') });
    s = act(s, P(0), { type: 'respond', uids: [uid(s, P(0), 'bribe')] });
    for (let i = 0; i < 10 && s.prompt && s.prompt.kind !== 'turn'; i++) {
      if (s.prompt.kind === 'window') s = okAll(s);
      else if (s.prompt.kind === 'tradeEffect') s = act(s, s.prompt.players[0], { type: 'choose', value: { use: false } });
      else break;
    }
    // ход p3, потом p0 нападает на p1
    for (let i = 0; i < 6 && s.prompt?.kind === 'turn' && s.prompt.players[0] !== P(0); i++) {
      const who = s.prompt.players[0];
      const main: string[] = (s.prompt.private as any)?.[who]?.main ?? [];
      s = act(s, who, { type: main.includes('pass') ? 'pass' : 'endTurn' } as any);
    }
    expect(s.prompt?.players[0]).toBe(P(0));
    s = act(s, P(0), { type: 'attack', target: P(1) });
    for (let i = 0; i < 10 && s.prompt && s.prompt.kind !== 'support'; i++) s = act(s, s.prompt.players[0], { type: 'ok' });
    expect(s.prompt?.kind).toBe('support');
    expect(s.prompt!.players).toContain(P(2));
    expect(bot.decide(getPlayerView(s, P(2)))).toEqual({ type: 'playProfession' });
  });

  it('начало партии: разовое (Двойник) не трачу, если напавший никого не смотрел', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['shotgun'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1));
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    const bot = new Bot(P(1), {});
    expect(bot.decide(getPlayerView(s, P(1)))).toEqual({ type: 'ok' });
  });

  it('начало партии: напавший уже кого-то смотрел — трачу, чтобы не проиграть', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['shotgun'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1));
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    const bot = new Bot(P(1), {});
    bot.decide(getPlayerView(s, P(1)));
    (bot as any).looked.add(P(0) + '|' + P(2));
    expect(bot.decide(getPlayerView(s, P(1)))).toMatchObject({ type: 'playItem', uid: uid(s, P(1), 'shotgun') });
  });

  it('у команды нет Сумки, атаковать противника нечем — иду на союзника в ничью', () => {
    const s = scenario({ players: [{ hand: ['victory_a', 'casket'], aff: 'A' }, { hand: ['hammer'], aff: 'A' }, { hand: ['dagger', 'gloves'], aff: 'B' }, { hand: ['rum'], aff: 'B' }] });
    const bot = new Bot(P(0), {});
    bot.decide(getPlayerView(s, P(0)));
    know(bot, 0, [1], [2, 3]);
    const a: any = bot.decide(getPlayerView(s, P(0)));
    expect(a).toEqual({ type: 'attack', target: P(1) });
  });
});
