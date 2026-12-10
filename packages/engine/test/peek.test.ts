import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { P, act, attack, okAll, scenario, uid } from './helpers';

const peeks = (s: any) => s.log.filter((e: any) => e.type === 'peek').map(({ viewer, target, target2, what }: any) => ({ viewer, target, what, ...(target2 ? { target2 } : {}) }));
const on = (s: any) => {
  s.config.peekLog = true;
  return s;
};

describe('Лог подсмотров (настройка лобби)', () => {
  it('выключен — записей нет', () => {
    let s = scenario({ players: [{ prof: 'spy', hand: ['dagger'] }, { hand: ['whip'] }, { hand: ['rum'] }, { hand: ['net'] }] });
    s = okAll(act(s, P(0), { type: 'playProfession', params: { target: P(1), kind: 'hand' } }));
    expect(peeks(s)).toEqual([]);
  });

  it('Шпион: принадлежность пишется (без самой принадлежности), багаж — нет', () => {
    let s = on(scenario({ players: [{ prof: 'spy', hand: ['dagger'] }, { hand: ['victory_a', 'whip'] }, { hand: ['rum'] }, { hand: ['net'] }] }));
    s = okAll(act(s, P(0), { type: 'playProfession', params: { target: P(1), kind: 'hand' } }));
    expect(peeks(s)).toEqual([]);

    let s2 = on(scenario({ players: [{ prof: 'spy', hand: ['dagger'] }, { hand: ['whip'] }, { hand: ['rum'] }, { hand: ['net'] }] }));
    s2 = okAll(act(s2, P(0), { type: 'playProfession', params: { target: P(2), kind: 'affiliation' } }));
    expect(peeks(s2)).toEqual([{ viewer: P(0), target: P(2), what: 'affiliation' }]);
    // Другой игрок видит факт, но не саму принадлежность.
    const v = getPlayerView(s2, P(3));
    expect(v.log.some((e) => e.type === 'peek')).toBe(true);
    expect(JSON.stringify(v.log)).not.toContain('"affiliation":');
  });

  it('победа в стычке: «информация» и «багаж»', () => {
    let s = on(scenario({ players: [{ hand: ['net'] }, { hand: ['rum'] }, { hand: ['whip'] }, { hand: ['hammer'] }] }));
    s = attack(s, P(0), P(1), { [P(2)]: 'att', [P(3)]: 'none' });
    s = okAll(okAll(s));
    s = act(s, P(0), { type: 'choose', value: 'info' });
    expect(peeks(s)).toEqual([{ viewer: P(0), target: P(1), what: 'info' }]);

    let s2 = on(scenario({ players: [{ hand: ['dagger'] }, { hand: ['victory_a', 'gloves'] }, { hand: ['rum'] }, { hand: ['hammer'] }] }));
    s2 = attack(s2, P(0), P(1));
    s2 = act(s2, P(0), { type: 'playItem', uid: uid(s2, P(0), 'dagger') });
    s2 = okAll(okAll(s2));
    s2 = act(s2, P(0), { type: 'choose', value: 'luggage' });
    expect(peeks(s2)).toEqual([]);
  });

  it('Грамота (багаж) не пишется', () => {
    let s = on(scenario({ players: [{ hand: ['privilege', 'dagger'] }, { hand: ['gloves', 'whip'] }, { hand: ['rum'] }, { hand: ['net'] }] }));
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'privilege') });
    s = act(s, P(1), { type: 'respond', uids: [uid(s, P(1), 'gloves')] });
    for (let i = 0; i < 5 && s.prompt?.kind !== 'tradeEffect'; i++) s = okAll(s);
    s = act(s, s.prompt!.players[0], { type: 'choose', value: { use: true } });
    expect(peeks(s)).toEqual([]);
  });

  it('Учёный: карты обмена не пишутся, Монокль его руками — пишется', () => {
    let s = on(scenario({ players: [{ hand: ['monocle', 'net'] }, { hand: ['gloves', 'whip'] }, { hand: ['rum'], prof: 'scientist' }, { hand: ['hammer'] }] }));
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'monocle') });
    s = act(s, P(1), { type: 'respond', uids: [uid(s, P(1), 'gloves')] });
    s = okAll(act(s, P(2), { type: 'playProfession' }));
    const cards = (s.prompt!.private[P(2)] as any).cards as { uid: string; id: string }[];
    s = act(s, P(2), { type: 'choose', value: { uid: cards.find((c) => c.id === 'monocle')!.uid, mode: 'perform' } });
    s = okAll(s);
    s = act(s, P(2), { type: 'choose', value: { use: true } });
    expect(peeks(s)).toEqual([{ viewer: P(2), target: P(1), what: 'affiliation' }]);
  });

  it('Философ: в журнал пишется сброс, после него лог начинается заново', () => {
    let s = on(scenario({ players: [{ prof: 'spy', hand: ['dagger'] }, { prof: 'philosopher', hand: ['whip'] }, { hand: ['rum'] }, { hand: ['net'] }] }));
    s = okAll(act(s, P(0), { type: 'playProfession', params: { target: P(2), kind: 'affiliation' } }));
    s = act(s, P(0), { type: 'endTurn' });
    for (let i = 0; i < 5 && s.currentPlayer !== P(1); i++) s = okAll(s);
    s = okAll(act(s, P(1), { type: 'playProfession' }));
    const types = s.log.filter((e: any) => e.type === 'peek' || e.type === 'peekReset').map((e: any) => e.type);
    expect(types).toEqual(['peek', 'peekReset']);
  });

  it('Философ при выключенном логе — сброса нет', () => {
    let s = scenario({ players: [{ prof: 'philosopher', hand: ['dagger'] }, { hand: ['whip'] }, { hand: ['rum'] }, { hand: ['net'] }] });
    s = okAll(act(s, P(0), { type: 'playProfession' }));
    expect(s.log.some((e: any) => e.type === 'peekReset')).toBe(false);
  });
});
