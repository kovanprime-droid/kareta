import { describe, expect, it } from 'vitest';
import { swapProfessions } from '../src/state';
import { getPlayerView } from '../src/view';
import { GameState } from '../src/types';
import { P, act, attack, lastLog, okAll, pl, reject, scenario } from './helpers';
import { checkInvariants } from './invariants';

const imitateList = (s: GameState, pid: string) => ((s.prompt!.private[pid] as any)?.imitate ?? []) as string[];
const opts = (s: GameState, pid: string) => ((s.prompt!.private[pid] as any)?.options ?? []) as any[];

// По умолчанию: p0 и p2 — «A», p1 и p3 — «B».
describe('Подражатель (решение 6.5)', () => {
  it('копирует открытую профессию «своего хода» противника и сразу её играет', () => {
    let s = scenario({
      players: [{ prof: 'imitator', hand: ['monocle'] }, { prof: 'spy', revealed: true, hand: ['mirror'] }, { hand: ['privilege'] }, { hand: ['corrosion'] }],
    });
    expect(s.prompt?.kind).toBe('turn');
    expect(imitateList(s, P(0))).toEqual([P(1)]);
    s = act(s, P(0), { type: 'imitate', target: P(1) });
    // Пока копия не сыграна, её никто не видит.
    expect(getPlayerView(s, P(2)).players[0].profession).toBeNull();
    expect((s.prompt!.private[P(0)] as any).canPlayProfession).toBe(true);
    s = okAll(act(s, P(0), { type: 'playProfession', params: { target: P(3), kind: 'hand' } }));
    expect(lastLog(s, 'imitated')).toMatchObject({ player: P(0), target: P(1), profession: 'spy' });
    expect(pl(s, P(0)).profession).toMatchObject({ id: 'spy', revealed: true, imitator: { of: P(1) } });
    const v = getPlayerView(s, P(2));
    expect(v.players[0]).toMatchObject({ profession: 'spy', imitatorOf: P(1) });
    // Никто не может доказать, что это союзник, — копия действует.
    expect(lastLog(s, 'imitatorAlly')).toBeUndefined();
    checkInvariants(s);
  });

  it('нельзя скопировать то, что сейчас не применить (Великий мастер вне защиты)', () => {
    const s = scenario({
      players: [{ prof: 'imitator', hand: ['monocle'] }, { prof: 'grand_master', revealed: true, hand: ['mirror'] }, { hand: ['privilege'] }, { hand: ['corrosion'] }],
    });
    expect(imitateList(s, P(0))).toEqual([]);
    reject(s, P(0), { type: 'imitate', target: P(1) }, 'нельзя');
  });

  it('закрытую профессию скопировать нельзя', () => {
    const s = scenario({
      players: [{ prof: 'imitator', hand: ['monocle'] }, { prof: 'spy', hand: ['mirror'] }, { hand: ['privilege'] }, { hand: ['corrosion'] }],
    });
    reject(s, P(0), { type: 'imitate', target: P(1) });
  });

  it('Великий мастер копируется только защищающимся, в стычке', () => {
    let s = scenario({
      players: [{ prof: 'imitator', hand: ['monocle'] }, { hand: ['mirror'] }, { hand: ['privilege'] }, { prof: 'grand_master', revealed: true, hand: ['corrosion'] }],
      current: 1,
    });
    s = attack(s, P(1), P(0));
    expect(s.prompt?.kind).toBe('window');
    expect(imitateList(s, P(0))).toEqual([P(3)]);
    s = act(s, P(0), { type: 'imitate', target: P(3) });
    expect(opts(s, P(0)).map((o) => o.id)).toEqual(['grand_master']);
    s = okAll(act(s, P(0), { type: 'playProfession' }));
    expect((s.prompt!.public as any).totals).toEqual({ att: 1, def: 2 });
    expect(pl(s, P(0)).profession).toMatchObject({ id: 'grand_master', revealed: true, imitator: { of: P(3) } });
  });

  it('выбранную копию не сыграли — Подражатель остаётся самим собой (Ок или «Отменить»)', () => {
    let s = scenario({
      players: [{ prof: 'imitator', hand: ['monocle'] }, { hand: ['mirror'] }, { hand: ['privilege'] }, { prof: 'grand_master', revealed: true, hand: ['corrosion'] }],
      current: 1,
    });
    s = attack(s, P(1), P(0));
    let c = act(s, P(0), { type: 'imitate', target: P(3) });
    c = act(c, P(0), { type: 'imitateCancel' });
    expect(pl(c, P(0)).profession).toEqual({ id: 'imitator', revealed: false, used: false });
    expect(imitateList(c, P(0))).toEqual([P(3)]);
    c = act(c, P(0), { type: 'imitate', target: P(3) });
    c = act(c, P(0), { type: 'ok' });
    expect(pl(c, P(0)).profession).toEqual({ id: 'imitator', revealed: false, used: false });
    checkInvariants(c);
  });

  it('скопировал союзника, а тот знает принадлежность Подражателя — обе профессии сразу меняются', () => {
    let s = scenario({
      players: [{ prof: 'imitator', hand: ['monocle'] }, { hand: ['mirror'] }, { prof: 'spy', revealed: true, hand: ['privilege'] }, { hand: ['corrosion'] }],
      profDeck: ['thief', 'bureaucrat'],
    });
    s.knowledge = { [P(2)]: { [P(0)]: 'A' } };
    s = act(s, P(0), { type: 'imitate', target: P(2) });
    s = okAll(act(s, P(0), { type: 'playProfession', params: { target: P(3), kind: 'hand' } }));
    // Решение 6.5: союзник уже известен — копия вскрывается, но эффект не срабатывает.
    expect(lastLog(s, 'profession')).toMatchObject({ player: P(0), profession: 'spy' });
    expect(s.privateLog[P(0)].some((e) => e.type === 'sawHand')).toBe(false);
    expect(lastLog(s, 'imitatorAlly')).toMatchObject({ player: P(0), target: P(2) });
    expect(pl(s, P(0)).profession).toEqual({ id: 'thief', revealed: false, used: false });
    expect(pl(s, P(2)).profession).toEqual({ id: 'bureaucrat', revealed: false, used: false });
    expect(s.professionDiscard).toContain('imitator');
    expect(s.professionDiscard).toContain('spy');
    checkInvariants(s);
  });

  it('союзника можно вычислить методом исключения', () => {
    let s = scenario({
      players: [{ prof: 'imitator', hand: ['monocle'] }, { hand: ['mirror'] }, { prof: 'spy', revealed: true, hand: ['privilege'] }, { hand: ['corrosion'] }],
      profDeck: ['thief', 'bureaucrat'],
    });
    // p1 («B») знает только, что p3 — «B». Значит, p0 и p2 — оба «A».
    s.knowledge = { [P(1)]: { [P(3)]: 'B' } };
    s = act(s, P(0), { type: 'imitate', target: P(2) });
    s = okAll(act(s, P(0), { type: 'playProfession', params: { target: P(3), kind: 'hand' } }));
    expect(lastLog(s, 'imitatorAlly')).toMatchObject({ player: P(0), target: P(2) });
    expect(s.privateLog[P(0)].some((e) => e.type === 'sawHand')).toBe(false);
  });

  it('скопировал противника, даже если все всё знают, — копия остаётся', () => {
    let s = scenario({
      players: [{ prof: 'imitator', hand: ['monocle'] }, { prof: 'spy', revealed: true, hand: ['mirror'] }, { hand: ['privilege'] }, { hand: ['corrosion'] }],
    });
    s.knowledge = { [P(2)]: { [P(0)]: 'A', [P(1)]: 'B', [P(3)]: 'B' } };
    s = act(s, P(0), { type: 'imitate', target: P(1) });
    s = okAll(act(s, P(0), { type: 'playProfession', params: { target: P(3), kind: 'hand' } }));
    expect(lastLog(s, 'imitatorAlly')).toBeUndefined();
    expect(pl(s, P(0)).profession.imitator).toEqual({ of: P(1) });
  });

  it('копия союзника действует, пока кто-нибудь не узнает; новые сведения проверяются сразу', () => {
    let s = scenario({
      players: [{ prof: 'imitator', hand: ['monocle'] }, { hand: ['mirror'] }, { prof: 'spy', revealed: true, hand: ['privilege'] }, { hand: ['corrosion'] }],
      profDeck: ['thief', 'bureaucrat'],
    });
    s = act(s, P(0), { type: 'imitate', target: P(2) });
    s = okAll(act(s, P(0), { type: 'playProfession', params: { target: P(3), kind: 'hand' } }));
    expect(lastLog(s, 'imitatorAlly')).toBeUndefined();
    expect(s.privateLog[P(0)].some((e) => e.type === 'sawHand')).toBe(true); // никто не знал — эффект сработал
    // p3 подсматривает принадлежности (как Шпион или победа в стычке).
    s = structuredClone(s);
    s.knowledge = { [P(3)]: { [P(0)]: 'A', [P(2)]: 'A' } };
    s = act(s, P(0), { type: 'endTurn' });
    expect(lastLog(s, 'imitatorAlly')).toMatchObject({ player: P(0), target: P(2) });
  });

  it('Шпион и победа в стычке записывают, кто чью принадлежность видел', () => {
    let s = scenario({
      players: [{ prof: 'spy', hand: ['dagger'] }, { hand: ['monocle'] }, { hand: ['mirror'] }, { hand: ['privilege'] }],
    });
    s = okAll(act(s, P(0), { type: 'playProfession', params: { target: P(1), kind: 'affiliation' } }));
    expect(s.knowledge?.[P(0)]).toEqual({ [P(1)]: 'B' });
  });

  it('Стратег: кто знал одного из двоих — забывает; сами двое узнают друг друга', () => {
    let s = scenario({
      players: [{ prof: 'strategist', hand: ['monocle'] }, { hand: ['mirror'] }, { hand: ['privilege'] }, { hand: ['corrosion'] }],
    });
    s.knowledge = { [P(2)]: { [P(1)]: 'B' }, [P(3)]: { [P(0)]: 'A', [P(1)]: 'B' } };
    s = okAll(act(s, P(0), { type: 'playProfession', params: { target: P(1) } }));
    expect(s.knowledge![P(2)]).toEqual({});
    expect(s.knowledge![P(3)]).toEqual({ [P(0)]: 'B', [P(1)]: 'A' });
    expect(s.knowledge![P(0)]).toEqual({ [P(1)]: 'A' });
    expect(s.knowledge![P(1)]).toEqual({ [P(0)]: 'B' });
  });

  it('оригинал ушёл (Бюрократ) — Подражатель меняется на новую профессию', () => {
    let s = scenario({
      players: [{ prof: 'imitator', hand: ['monocle'] }, { prof: 'spy', revealed: true, hand: ['mirror'] }, { hand: ['privilege'] }, { prof: 'bureaucrat', hand: ['corrosion'] }],
      profDeck: ['thief', 'unemployed'],
    });
    s = act(s, P(0), { type: 'imitate', target: P(1) });
    s = okAll(act(s, P(0), { type: 'playProfession', params: { target: P(2), kind: 'hand' } }));
    for (let i = 0; i < 3; i++) s = act(s, s.prompt!.players[0], { type: 'endTurn' });
    expect(s.currentPlayer).toBe(P(3));
    s = okAll(act(s, P(3), { type: 'playProfession', params: { target: P(1) } }));
    expect(pl(s, P(1)).profession.id).toBe('thief');
    expect(lastLog(s, 'imitatorLost')).toMatchObject({ player: P(0), target: P(1) });
    expect(pl(s, P(0)).profession).toEqual({ id: 'unemployed', revealed: false, used: false });
    expect(s.professionDiscard).toContain('imitator');
    checkInvariants(s);
  });

  it('копия закрылась при обмене профессиями — у нового владельца снова закрытый Подражатель', () => {
    let s = scenario({
      players: [{ prof: 'imitator', hand: ['monocle'] }, { prof: 'spy', revealed: true, hand: ['mirror'] }, { hand: ['privilege'] }, { hand: ['corrosion'] }],
    });
    s = act(s, P(0), { type: 'imitate', target: P(1) });
    s = okAll(act(s, P(0), { type: 'playProfession', params: { target: P(2), kind: 'hand' } }));
    const other = pl(s, P(2)).profession.id;
    swapProfessions(s, P(0), P(2));
    expect(pl(s, P(2)).profession).toEqual({ id: 'imitator', revealed: false, used: false });
    expect(pl(s, P(0)).profession).toEqual({ id: other, revealed: false, used: false });
  });

  it('использованный Философ копируется и срабатывает ещё раз; сведения о принадлежностях сбрасываются', () => {
    let s = scenario({
      players: [{ prof: 'imitator', hand: ['monocle'] }, { prof: 'philosopher', hand: ['mirror'] }, { hand: ['privilege'] }, { hand: ['corrosion'] }],
    });
    pl(s, P(1)).profession = { id: 'philosopher', revealed: true, used: true };
    s.knowledge = { [P(2)]: { [P(3)]: 'B' } };
    for (let i = 0; i < 4; i++) s = act(s, s.prompt!.players[0], { type: 'endTurn' });
    expect(s.currentPlayer).toBe(P(0));
    expect(imitateList(s, P(0))).toEqual([P(1)]);
    s = act(s, P(0), { type: 'imitate', target: P(1) });
    s = okAll(act(s, P(0), { type: 'playProfession' }));
    expect(lastLog(s, 'profession')).toMatchObject({ player: P(0), profession: 'philosopher' });
    expect(s.knowledge).toEqual({});
    expect(pl(s, P(0)).profession).toMatchObject({ id: 'philosopher', revealed: true, imitator: { of: P(1) } });
    checkInvariants(s);
  });

  it('Дипломат копируется при обмене в свой ход', () => {
    let s = scenario({
      players: [{ prof: 'imitator', hand: ['net', 'dagger'] }, { prof: 'diplomat', revealed: true, hand: ['rum'] }, { hand: ['monocle'] }, { hand: ['mirror'] }],
    });
    expect(imitateList(s, P(0))).toEqual([P(1)]);
    s = act(s, P(0), { type: 'imitate', target: P(1) });
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: pl(s, P(0)).hand[0].uid, diplomat: 'rum' });
    expect(lastLog(s, 'imitated')).toMatchObject({ player: P(0), profession: 'diplomat' });
  });

  it('проигравший Подражатель может скопировать открытого Страховщика', () => {
    let s = scenario({
      players: [{ prof: 'imitator', hand: ['monocle'] }, { hand: ['dagger', 'compass'] }, { hand: ['mirror'] }, { prof: 'insurer', revealed: true, hand: ['privilege'] }],
      current: 1,
      deck: ['rum'],
    });
    s = attack(s, P(1), P(0));
    s = okAll(act(s, P(1), { type: 'playItem', uid: pl(s, P(1)).hand.find((c) => c.id === 'dagger')!.uid }));
    s = okAll(s);
    expect(s.prompt?.kind).toBe('winnerChoice');
    s = act(s, P(1), { type: 'choose', value: 'info' });
    expect(s.prompt?.kind).toBe('window');
    expect((s.prompt!.public as any).window).toBe('afterWinner');
    expect(imitateList(s, P(0))).toEqual([P(3)]);
    s = act(s, P(0), { type: 'imitate', target: P(3) });
    s = okAll(act(s, P(0), { type: 'playProfession' }));
    expect(pl(s, P(0)).hand.map((c) => c.id)).toContain('rum');
  });

  it('при пустой колоде багажа проигравший Подражатель не получает окно Страховщика', () => {
    let s = scenario({
      players: [{ prof: 'imitator', hand: ['monocle'] }, { hand: ['dagger', 'compass'] }, { hand: ['mirror'] }, { prof: 'insurer', revealed: true, hand: ['privilege'] }],
      current: 1,
      deck: [],
      deckExact: true,
    });
    s = attack(s, P(1), P(0));
    s = okAll(act(s, P(1), { type: 'playItem', uid: pl(s, P(1)).hand.find((c) => c.id === 'dagger')!.uid }));
    s = okAll(s);
    s = act(s, P(1), { type: 'choose', value: 'info' });
    expect((s.prompt!.public as any).window).not.toBe('afterWinner');
  });

  it('двух Знатоков ядов в одной стычке не бывает', () => {
    let s = scenario({
      players: [
        { prof: 'imitator', hand: ['monocle'], aff: 'A' },
        { hand: ['mirror'], aff: 'B' },
        { prof: 'poison_mixer', hand: ['privilege'], aff: 'B' },
        { hand: ['corrosion'], aff: 'A' },
      ],
      current: 1,
    });
    s = attack(s, P(1), P(3), { [P(0)]: 'def', [P(2)]: 'att' });
    s = act(s, P(2), { type: 'playProfession', params: { winner: 'att' } });
    s = okAll(s); // окно Рома
    expect((s.prompt!.public as any).window).toBe('afterResult');
    expect(pl(s, P(2)).profession.revealed).toBe(true);
    expect(imitateList(s, P(0))).toEqual([]);
    reject(s, P(0), { type: 'imitate', target: P(2) });
  });
  it('ничья: атакующий Подражатель может скопировать открытого Провидца', () => {
    let s = scenario({
      players: [{ prof: 'imitator', hand: ['net'] }, { prof: 'clairvoyant', revealed: true, hand: ['rum'] }, { hand: ['whip'] }, { hand: ['hammer'] }],
      deck: ['dagger', 'gloves'],
      deckExact: true,
    });
    s = attack(s, P(0), P(1));
    s = okAll(okAll(s));
    expect(s.prompt?.kind).toBe('tieClairvoyant');
    expect(imitateList(s, P(0))).toEqual([P(1)]);
    s = act(s, P(0), { type: 'imitate', target: P(1) });
    s = okAll(act(s, P(0), { type: 'playProfession' }));
    expect(s.prompt?.kind).toBe('clairvoyantPick');
  });
});
