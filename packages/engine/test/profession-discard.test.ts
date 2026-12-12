import { describe, expect, it } from 'vitest';
import { getPlayerView, getSpectatorView } from '../src/view';
import { checkInvariants } from './invariants';
import { P, act, lastLog, okAll, pl, scenario, uid } from './helpers';

// Решение автора: сменённые профессии уходят в скрытый сброс (Философ — из игры).
// Когда колода профессий кончается, сброс (без Философа) перемешивается в новую колоду.

const bureaucrat = (p1prof: string, profDeck: string[], discard: string[]) => {
  let s = scenario({ players: [{ hand: ['net'], prof: 'bureaucrat' }, { hand: ['rum'], prof: p1prof }, { hand: ['whip'] }] });
  // Остальные профессии — вне игры, чтобы колода и сброс были ровно такими, как задано.
  const keep = new Set([...profDeck, ...discard]);
  s.removedProfessions.push(...s.professionDeck.filter((x) => !keep.has(x)));
  s.professionDeck = [...profDeck];
  s.professionDiscard = [...discard];
  return okAll(act(s, P(0), { type: 'playProfession', params: { target: P(1) } }));
};

describe('Сброс профессий', () => {
  it('Бюрократ: старая профессия цели уходит в сброс, а не в колоду', () => {
    const s = bureaucrat('thug', ['doctor', 'priest'], []);
    expect(pl(s, P(1)).profession.id).toBe('doctor');
    expect(s.professionDiscard).toEqual(['thug']);
    expect(s.professionDeck).toEqual(['priest']);
    checkInvariants(s);
  });

  it('Пустая колода: сброс перемешивается в новую колоду, новая профессия берётся из неё', () => {
    const s = bureaucrat('thug', [], ['doctor', 'priest', 'clairvoyant']);
    const got = pl(s, P(1)).profession.id;
    expect(['doctor', 'priest', 'clairvoyant']).toContain(got);
    expect([...s.professionDeck].sort()).toEqual(['doctor', 'priest', 'clairvoyant'].filter((x) => x !== got).sort());
    // Старая профессия ложится в уже новый сброс, а не замешивается обратно.
    expect(s.professionDiscard).toEqual(['thug']);
    expect(lastLog(s, 'professionDeckReshuffled')).toBeTruthy();
    checkInvariants(s);
  });

  it('Пустая колода и пустой сброс: Бюрократ ничего не меняет', () => {
    const s = bureaucrat('thug', [], []);
    expect(pl(s, P(1)).profession.id).toBe('thug');
    expect(s.professionDiscard).toEqual([]);
  });

  it('Философ (даже неиспользованный) уходит из игры, а не в сброс', () => {
    const s = bureaucrat('philosopher', ['doctor'], []);
    expect(pl(s, P(1)).profession.id).toBe('doctor');
    expect(s.professionDiscard).not.toContain('philosopher');
    expect(s.professionDeck).not.toContain('philosopher');
    expect(s.removedProfessions).toContain('philosopher');
    checkInvariants(s);
  });

  it('Философ не попадает в новую колоду при перемешивании сброса', () => {
    const s = bureaucrat('philosopher', [], ['priest']);
    expect(lastLog(s, 'professionDeckReshuffled')).toBeTruthy();
    expect(pl(s, P(1)).profession.id).toBe('priest');
    expect(s.professionDeck).toEqual([]);
    expect(s.professionDiscard).toEqual([]);
    expect(s.removedProfessions).toContain('philosopher');
    checkInvariants(s);
  });

  it('Куртка доступна, если колода пуста, но в сбросе есть профессии', () => {
    let s = scenario({ players: [{ hand: ['coat', 'net'], prof: 'thug' }, { hand: ['dagger', 'whip'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    s.removedProfessions.push(...s.professionDeck.filter((x) => x !== 'doctor'));
    s.professionDeck = [];
    s.professionDiscard = ['doctor'];
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'coat') });
    s = act(s, P(1), { type: 'respond', uids: [uid(s, P(1), 'dagger')] });
    s = okAll(s);
    expect((s.prompt!.private[P(0)] as any).possible).toBe(true);
    s = act(s, P(0), { type: 'choose', value: { use: true } });
    expect(pl(s, P(0)).profession.id).toBe('doctor');
    expect(s.professionDiscard).toEqual(['thug']);
  });

  it('Безработный: если в колоде меньше 3 профессий, добирает из перемешанного сброса', () => {
    let s = scenario({ players: [{ hand: ['net'], prof: 'unemployed' }, { hand: ['rum'] }, { hand: ['whip'] }] });
    s.removedProfessions.push(...s.professionDeck.filter((x) => !['doctor', 'thug', 'priest'].includes(x)));
    s.professionDeck = ['doctor'];
    s.professionDiscard = ['thug', 'priest'];
    s = okAll(act(s, P(0), { type: 'playProfession' }));
    const opts = (s.prompt!.private[P(0)] as any).options as string[];
    expect(opts[0]).toBe('doctor');
    expect([...opts].sort()).toEqual(['doctor', 'priest', 'thug']);
    expect(s.professionDiscard).toEqual([]);
  });

  it('Сброс профессий не виден игрокам', () => {
    const s = bureaucrat('thug', ['doctor'], ['clairvoyant']);
    for (const v of [getPlayerView(s, P(0)), getPlayerView(s, P(1)), getSpectatorView(s)]) {
      const json = JSON.stringify(v);
      expect(json).not.toContain('professionDiscard');
      expect(json).not.toContain('"clairvoyant"');
    }
  });
});
