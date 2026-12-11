import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { P, act, scenario } from './helpers';

describe('Бот: Священник в защите (автор, партия 27)', () => {
  it('теряю ценное (чужой победный предмет) и атакующий сильнее — играю Священника', () => {
    let s = scenario({ players: [{ hand: ['dagger', 'brick', 'hammer'], prof: 'thug', revealed: true }, { hand: ['victory_b'], prof: 'priest' }, { hand: ['rum'] }, { hand: ['net'] }] });
    s = act(s, P(0), { type: 'attack', target: P(1) });
    expect(s.prompt?.kind).toBe('defenderPriest');
    expect(new Bot(P(1), {}).decide(getPlayerView(s, P(1)))).toEqual({ type: 'playProfession' });
  });
  it('терять нечего — Священника не трачу', () => {
    let s = scenario({ players: [{ hand: ['dagger', 'brick', 'hammer'], prof: 'thug', revealed: true }, { hand: ['mirror'], prof: 'priest' }, { hand: ['rum'] }, { hand: ['net'] }] });
    s = act(s, P(0), { type: 'attack', target: P(1) });
    expect(new Bot(P(1), {}).decide(getPlayerView(s, P(1)))).toEqual({ type: 'ok' });
  });
});

describe('Бот: Врач после поражения (автор, партия 27)', () => {
  it('проиграл и теряю ценное (чужой победный предмет) — играю Врача', async () => {
    const { okAll, uid, attack } = await import('./helpers');
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['victory_b'], prof: 'doctor' }, { hand: ['rum'] }, { hand: ['net'] }] });
    s = attack(s, P(0), P(1));
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    s = okAll(s);
    expect((s.prompt!.public as any).window).toBe('afterResult');
    const a: any = new Bot(P(1), {}).decide(getPlayerView(s, P(1)));
    expect(a).toMatchObject({ type: 'playProfession' });
  });
});
