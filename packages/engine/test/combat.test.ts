import { describe, expect, it } from 'vitest';
import { applyTimeout } from '../src/engine';
import { P, act, attack, hand, lastLog, okAll, pl, priv, reject, scenario, uid , declareAttack } from './helpers';

const totals = (s: any) => (s.prompt!.public as any).totals;
const opts = (s: any, pid: string) => ((s.prompt!.private[pid] as any)?.options ?? []) as any[];
const playProf = (s: any, pid: string, params: any = {}) => okAll(act(s, pid, { type: 'playProfession', params }));

describe('Стычка (спецификация 5)', () => {
  it('поддержка, подсчёт и выбор победителя «информация»', () => {
    let s = scenario({ players: [{ hand: ['net'] }, { hand: ['rum'] }, { hand: ['whip'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1), { [P(2)]: 'att', [P(3)]: 'none' });
    expect(s.prompt?.kind).toBe('window');
    expect(totals(s)).toEqual({ att: 2, def: 1 });
    s = okAll(s); // окно розыгрыша
    s = okAll(s); // окно после итога
    expect(lastLog(s, 'combatResult')).toMatchObject({ winner: P(0) });
    expect(s.prompt?.kind).toBe('winnerChoice');
    s = act(s, P(0), { type: 'choose', value: 'info' });
    expect(priv(s, P(0), 'sawInfo')).toMatchObject({ player: P(1), affiliation: pl(s, P(1)).affiliation });
    // В общем журнале выбор без содержимого (решение 6.6).
    expect(lastLog(s, 'winnerChoice')).toEqual(expect.objectContaining({ choice: 'info' }));
    expect(JSON.stringify(s.log)).not.toContain('"affiliation":');
    // Решение 8.8: Страховщика нет — окна после действия победителя нет.
    expect(s.prompt?.kind).toBe('turn');
  });

  it('открытая профессия (не Священник): вопрос про Священника защищающемуся не задаётся', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['rum'], prof: 'doctor', revealed: true }, { hand: ['whip'] }, { hand: ['hammer'] }] });
    s = act(s, P(0), { type: 'attack', target: P(1) });
    expect(s.prompt?.kind).not.toBe('defenderPriest');
    // Открытый, ещё не сыгранный Священник — вопрос остаётся.
    let t = scenario({ players: [{ hand: ['dagger'] }, { hand: ['rum'], prof: 'priest', revealed: true }, { hand: ['whip'] }, { hand: ['hammer'] }] });
    t = act(t, P(0), { type: 'attack', target: P(1) });
    expect(t.prompt?.kind).toBe('defenderPriest');
  });

  it('ничья: атакующий с открытой профессией (не Провидец) тянет карту без вопроса', () => {
    let s = scenario({ players: [{ hand: ['net'], prof: 'doctor', revealed: true }, { hand: ['rum'] }, { hand: ['whip'] }, { hand: ['hammer'] }], deck: ['dagger'] });
    s = attack(s, P(0), P(1));
    s = okAll(okAll(s));
    expect(hand(s, P(0))).toEqual(['dagger', 'net']);
  });

  it('ничья: атакующий тянет верхнюю карту багажа', () => {
    let s = scenario({ players: [{ hand: ['net'] }, { hand: ['rum'] }, { hand: ['whip'] }, { hand: ['hammer'] }], deck: ['dagger'] });
    s = attack(s, P(0), P(1));
    s = okAll(okAll(s));
    // Перед добором атакующего спрашивают про Провидца (всегда, чтобы не выдавать профессию).
    expect(s.prompt?.kind).toBe('tieClairvoyant');
    expect((s.prompt!.private[P(0)] as any).clairvoyant).toBe(false);
    s = act(s, P(0), { type: 'ok' });
    expect(hand(s, P(0))).toEqual(['dagger', 'net']);
  });

  it('ничья: атакующий Провидец перекладывает колоду и тянет выбранную карту', () => {
    let s = scenario({
      players: [{ prof: 'clairvoyant', hand: ['net'] }, { hand: ['rum'] }, { hand: ['whip'] }, { hand: ['hammer'] }],
      deck: ['dagger', 'gloves', 'shotgun'],
      deckExact: true,
    });
    s = attack(s, P(0), P(1));
    s = okAll(okAll(s));
    expect(s.prompt?.kind).toBe('tieClairvoyant');
    expect((s.prompt!.private[P(0)] as any).clairvoyant).toBe(true);
    s = okAll(act(s, P(0), { type: 'playProfession' })); // окно Рома
    expect(s.prompt?.kind).toBe('clairvoyantPick');
    const sh = s.deck.find((c) => c.id === 'shotgun')!.uid;
    const gl = s.deck.find((c) => c.id === 'gloves')!.uid;
    s = act(s, P(0), { type: 'choose', value: [sh, gl] });
    // Верхнюю (Двойник) тянет атакующий, Перчатки остаются сверху колоды.
    expect(hand(s, P(0))).toEqual(['net', 'shotgun']);
    expect(s.deck[0].id).toBe('gloves');
    expect(s.prompt?.kind).toBe('turn');
  });

  it('Провидец одноразовый: после розыгрыша на следующей ничьей его сыграть нельзя', () => {
    let s = scenario({
      players: [{ prof: 'clairvoyant', hand: ['net'] }, { hand: ['rum'] }, { hand: ['whip'] }, { hand: ['hammer'] }],
      deck: ['dagger', 'gloves', 'shotgun'],
    });
    s = attack(s, P(0), P(1));
    s = okAll(okAll(s));
    s = okAll(act(s, P(0), { type: 'playProfession' }));
    s = act(s, P(0), { type: 'choose', value: s.deck.slice(0, 2).map((c) => c.uid) });
    expect(pl(s, P(0)).profession.used).toBe(true);
    // Ничья закончила ход; круг ходов, снова ход P0 и снова ничья.
    for (let i = 0; i < 3; i++) s = okAll(act(s, s.currentPlayer, { type: 'endTurn' }));
    expect(s.currentPlayer).toBe(P(0));
    s = attack(s, P(0), P(1));
    s = okAll(okAll(s));
    // Провидец уже открыт и использован — вопрос не задаётся, атакующий сразу тянет карту.
    expect(s.prompt?.kind).not.toBe('tieClairvoyant');
    expect(lastLog(s, 'tieDraw')).toMatchObject({ player: P(0) });
  });

  it('поддержка всегда по часовой от защищающегося, даже после Компаса', () => {
    for (const d of [1, -1] as const) {
      let s = scenario({ players: [{ hand: ['net'] }, { hand: ['rum'] }, { hand: ['whip'] }, { hand: ['hammer'] }, { hand: ['dagger'] }, { hand: ['gloves'] }] });
      s.direction = d;
      s = declareAttack(s, P(0), P(2));
      const order: string[] = [];
      while (s.prompt?.kind === 'support') {
        order.push(s.prompt.players[0]);
        s = act(s, s.prompt.players[0], { type: 'support', side: 'none' });
      }
      expect(order).toEqual([P(3), P(4), P(5), P(1)]);
    }
  });

  it('ничья при пустой колоде — вопроса про Провидца нет', () => {
    let s = scenario({ players: [{ prof: 'clairvoyant', hand: ['net'] }, { hand: ['rum'] }, { hand: ['whip'] }, { hand: ['hammer'] }], deck: [], deckExact: true });
    s = attack(s, P(0), P(1));
    s = okAll(okAll(s));
    expect(s.prompt?.kind).toBe('turn');
  });

  it('боевые предметы: Кинжал атакующему, Перчатки защитнику, Ножи/Хлыст только поддержке своей стороны', () => {
    let s = scenario({
      players: [{ hand: ['dagger', 'gloves'] }, { hand: ['net'] }, { hand: ['throwing_knives', 'whip'] }, { hand: ['hammer'] }],
    });
    s = attack(s, P(0), P(1), { [P(2)]: 'att' });
    expect(opts(s, P(0)).map((o) => o.id)).toEqual(['dagger']);
    expect(opts(s, P(1)).map((o) => o.id)).toEqual([]);
    expect(opts(s, P(2)).map((o) => o.id)).toEqual(['throwing_knives']);
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    s = act(s, P(2), { type: 'playItem', uid: uid(s, P(2), 'throwing_knives') });
    expect(totals(s)).toEqual({ att: 4, def: 1 });
    // После стычки многоразовые предметы вернулись в руки.
    s = okAll(okAll(s));
    s = act(s, P(0), { type: 'choose', value: 'info' });
    s = okAll(s);
    expect(hand(s, P(0))).toEqual(['dagger', 'gloves']);
    expect(hand(s, P(2))).toEqual(['throwing_knives', 'whip']);
  });

  it('каждая сыгранная карта перезапускает окно', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['gloves'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1));
    s = act(s, P(0), { type: 'ok' });
    s = act(s, P(2), { type: 'ok' });
    s = act(s, P(1), { type: 'playItem', uid: uid(s, P(1), 'gloves') });
    expect(s.prompt!.players.sort()).toEqual([P(0), P(1), P(2), P(3)]);
  });

  it('решение 4.1: Двойник удваивает только собственный вклад на момент розыгрыша (пример из таблицы)', () => {
    const base = () =>
      attack(
        scenario({ players: [{ hand: ['dagger', 'shotgun'], prof: 'thug' }, { hand: ['rum'] }, { hand: ['throwing_knives'] }, { hand: ['hammer'] }] }),
        P(0),
        P(1),
      );
    // Головорез → Двойник → Кинжал = 2·2 + 1 = 5
    let s = playProf(base(), P(0));
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'shotgun') });
    expect(totals(s).att).toBe(4);
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    expect(totals(s).att).toBe(5);
    // Головорез → Кинжал → Двойник = 3·2 = 6
    let t = playProf(base(), P(0));
    t = act(t, P(0), { type: 'playItem', uid: uid(t, P(0), 'dagger') });
    t = act(t, P(0), { type: 'playItem', uid: uid(t, P(0), 'shotgun') });
    expect(totals(t).att).toBe(6);
  });

  it('решение 4.1: поддержка Двойником не удваивается', () => {
    let s = scenario({ players: [{ hand: ['shotgun'] }, { hand: ['rum'] }, { hand: ['throwing_knives'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1), { [P(2)]: 'att' });
    s = act(s, P(2), { type: 'playItem', uid: uid(s, P(2), 'throwing_knives') });
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'shotgun') });
    // атакующий 1 → 2, поддержка 1 + ножи 1 = 2 → итого 4
    expect(totals(s).att).toBe(4);
  });

  it('Двойник и Флюгер уходят в колоду после стычки', () => {
    let s = scenario({ players: [{ hand: ['shotgun', 'net'] }, { hand: ['rum'] }, { hand: ['whip'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1));
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'shotgun') });
    s = okAll(okAll(s));
    s = act(s, P(0), { type: 'choose', value: 'info' });
    s = okAll(s);
    expect(hand(s, P(0))).toEqual(['net']);
    expect(s.deck.some((c) => c.id === 'shotgun')).toBe(true);
  });

  it('Флюгер забирает усиливающий предмет противника', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['weather_vane'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1));
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    expect(totals(s)).toEqual({ att: 2, def: 1 });
    const o = opts(s, P(1)).find((x) => x.id === 'weather_vane');
    s = act(s, P(1), { type: 'playItem', uid: o.uid, params: { target: o.targets[0] } });
    expect(totals(s)).toEqual({ att: 1, def: 2 });
  });

  it('решение 4.3: не участвуя, можно играть только Врача и Знатока ядов', () => {
    let s = scenario({ players: [{ hand: ['net'] }, { hand: ['rum'] }, { hand: ['dagger', 'throwing_knives'], prof: 'poison_mixer' }, { hand: ['hammer'], prof: 'doctor' }] });
    s = attack(s, P(0), P(1));
    expect(opts(s, P(2)).map((o) => o.id)).toEqual(['poison_mixer']);
    expect(opts(s, P(3))).toEqual([]);
    s = okAll(s);
    expect(opts(s, P(3)).map((o) => o.id)).toEqual(['doctor']);
  });

  it('Знаток ядов назначает победителя', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['rum'] }, { hand: ['net'], prof: 'poison_mixer' }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1));
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    s = playProf(s, P(2), { winner: 'def' });
    s = okAll(okAll(s));
    expect(lastLog(s, 'combatResult')).toMatchObject({ winner: P(1) });
  });

  it('решение 8.10: Знаток ядов в окне стычки сразу переводит к окну после подсчёта', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['gloves'] }, { hand: ['net'], prof: 'poison_mixer' }, { hand: ['hammer'], prof: 'doctor' }] });
    s = attack(s, P(0), P(1));
    expect((s.prompt!.public as any).window).toBe('combat');
    s = playProf(s, P(2), { winner: 'def' });
    // окно Рома пройдено (Рома ни у кого нет) — окно стычки больше не открывается
    expect((s.prompt!.public as any).window).toBe('afterResult');
    expect(lastLog(s, 'combatTotals')).toBeTruthy();
    expect(opts(s, P(3)).map((o) => o.id)).toEqual(['doctor']);
    expect(opts(s, P(0))).toEqual([]); // Кинжал уже не сыграть
    s = okAll(s);
    expect(lastLog(s, 'combatResult')).toMatchObject({ winner: P(1) });
  });

  it('решение 8.10: Врач после Знатока ядов отменяет последствия', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['gloves'] }, { hand: ['net'], prof: 'poison_mixer' }, { hand: ['hammer'], prof: 'doctor' }] });
    s = attack(s, P(0), P(1));
    s = playProf(s, P(2), { winner: 'def' });
    s = playProf(s, P(3));
    expect(s.prompt?.kind).toBe('turn');
    expect(lastLog(s, 'combatResult')).toBeUndefined();
    expect(lastLog(s, 'winnerChoice')).toBeUndefined();
  });

  it('решение 8.10: Ром отменил Знатока ядов — окно стычки продолжается', () => {
    let s = scenario({ players: [{ hand: ['dagger', 'rum'] }, { hand: ['gloves'] }, { hand: ['net'], prof: 'poison_mixer' }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1));
    s = act(s, P(2), { type: 'playProfession', params: { winner: 'def' } });
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'rum') });
    expect((s.prompt!.public as any).window).toBe('combat');
    expect(opts(s, P(0)).map((o) => o.id)).toEqual(['dagger']);
    expect((s.prompt!.public as any).forcedWinner).toBeNull();
  });

  it('Кольцо с ядом: при ничьей побеждает владелец', () => {
    let s = scenario({ players: [{ hand: ['net'] }, { hand: ['poison_ring', 'gloves'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1));
    s = okAll(s);
    const ring = opts(s, P(1)).find((o) => o.id === 'poison_ring');
    expect(ring).toBeTruthy();
    s = act(s, P(1), { type: 'playItem', uid: ring.uid });
    s = okAll(s);
    expect(lastLog(s, 'combatResult')).toMatchObject({ winner: P(1) });
  });

  it('Врач: последствий нет, ход атакующего заканчивается', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['rum'] }, { hand: ['net'] }, { hand: ['hammer'], prof: 'doctor' }] });
    s = attack(s, P(0), P(1));
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    s = okAll(s);
    s = playProf(s, P(3));
    expect(s.prompt?.kind).toBe('turn');
    expect((s.stack[0] as any).step).toBe('end');
    expect(lastLog(s, 'winnerChoice')).toBeUndefined();
    expect(hand(s, P(0))).toEqual(['dagger']);
    expect(lastLog(s, 'doctorCancel')).toMatchObject({ player: P(3) });
  });

  it('Ром отменяет Врача; профессия считается использованной', () => {
    let s = scenario({ players: [{ hand: ['dagger', 'rum'] }, { hand: ['net'] }, { hand: ['whip'] }, { hand: ['hammer'], prof: 'doctor' }] });
    s = attack(s, P(0), P(1));
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    s = okAll(s);
    s = act(s, P(3), { type: 'playProfession' });
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'rum') });
    expect(pl(s, P(3)).profession).toMatchObject({ revealed: true, used: true });
    s = okAll(s);
    expect(s.prompt?.kind).toBe('winnerChoice');
    expect(lastLog(s, 'doctorCancel')).toBeUndefined();
  });

  it('решение 8.6: сыгравший профессию не участвует в окне Рома', () => {
    let s = scenario({ players: [{ hand: ['dagger', 'rum'] }, { hand: ['net'] }, { hand: ['whip'] }, { hand: ['hammer'], prof: 'doctor' }] });
    s = attack(s, P(0), P(1));
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    s = okAll(s);
    s = act(s, P(3), { type: 'playProfession' });
    expect((s.prompt!.public as any).window).toBe('rum');
    expect(s.prompt!.players).not.toContain(P(3));
    expect(s.prompt!.players).toContain(P(0));
  });

  it('решение 4.4: снятый с боя (Сети) — разовые предметы в колоду, многоразовые в руку', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['rum'] }, { hand: ['net', 'throwing_knives'] }, { hand: ['whip', 'shotgun'] }] });
    s = attack(s, P(0), P(1), { [P(2)]: 'att', [P(3)]: 'def' });
    s = act(s, P(3), { type: 'playItem', uid: uid(s, P(3), 'whip') });
    const net = opts(s, P(2)).find((o) => o.id === 'net');
    s = act(s, P(2), { type: 'playItem', uid: net.uid, params: { target: P(3) } });
    expect(hand(s, P(3))).toEqual(['shotgun', 'whip']);
    expect(totals(s)).toEqual({ att: 2, def: 1 });
    // Снятый ничего не может играть.
    expect(opts(s, P(3))).toEqual([]);
  });

  it('решение 4.5: Гипнотизёр снимает одного игрока за стычку', () => {
    let s = scenario({ players: [{ hand: ['dagger'], prof: 'hypnotist' }, { hand: ['rum'] }, { hand: ['net'] }, { hand: ['whip'] }] });
    s = attack(s, P(0), P(1), { [P(2)]: 'def', [P(3)]: 'def' });
    s = playProf(s, P(0), { target: P(2) });
    expect((s.prompt!.public as any).removed).toEqual([P(2)]);
    expect(opts(s, P(0)).map((o) => o.id)).toEqual(['dagger']);
  });

  it('решение 4.6: Предводитель — только когда перевес у защиты, раз за стычку', () => {
    let s = scenario({ players: [{ hand: ['net'], prof: 'leader' }, { hand: ['rum'] }, { hand: ['whip'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1), { [P(2)]: 'def' });
    expect(opts(s, P(0)).map((o) => o.id)).toEqual(['leader']);
    s = act(s, P(2), { type: 'playItem', uid: uid(s, P(2), 'whip') });
    s = playProf(s, P(0), { target: P(2) });
    // Перебежчик перешёл к атаке, Хлыст вернулся ему в руку.
    expect(totals(s)).toEqual({ att: 2, def: 1 });
    expect(hand(s, P(2))).toEqual(['whip']);
    expect(opts(s, P(0))).toEqual([]);
  });

  it('решение 4.7: Иллюзионист отменяет усиливающие предметы, но не +1 профессий; отменённые нельзя сыграть снова', () => {
    let s = scenario({ players: [{ hand: ['dagger'], prof: 'thug' }, { hand: ['gloves'], prof: 'illusionist' }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1));
    s = playProf(s, P(0));
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    expect(totals(s).att).toBe(3);
    s = playProf(s, P(1));
    expect(totals(s).att).toBe(2);
    expect(hand(s, P(0))).toEqual(['dagger']);
    expect(opts(s, P(0))).toEqual([]);
    expect(opts(s, P(1)).map((o) => o.id)).toEqual(['gloves']);
  });

  it('Дуэлянт: поддержки нет, +1', () => {
    let s = scenario({ players: [{ hand: ['net'] }, { hand: ['rum'], prof: 'duelist' }, { hand: ['whip'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1), { [P(2)]: 'att', [P(3)]: 'att' });
    expect(totals(s)).toEqual({ att: 3, def: 1 });
    s = playProf(s, P(1));
    expect(totals(s)).toEqual({ att: 1, def: 2 });
  });

  it('Священник отменяет стычку, атакующий с 2+ картами отдаёт одну', () => {
    let s = scenario({ players: [{ hand: ['dagger', 'net'] }, { hand: ['rum'] }, { hand: ['whip'], prof: 'priest' }, { hand: ['hammer'] }] });
    s = declareAttack(s, P(0), P(1));
    expect((s.prompt!.private[P(2)] as any).priest).toBe(true);
    s = act(s, P(2), { type: 'playProfession' });
    s = okAll(s);
    expect(s.prompt?.kind).toBe('priestGive');
    s = act(s, P(0), { type: 'choose', value: uid(s, P(0), 'net') });
    expect(hand(s, P(2))).toEqual(['net', 'whip']);
    expect((s.stack[0] as any).step).toBe('end');
  });

  it('Священник: у атакующего одна карта — ничего не отдаёт', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['rum'] }, { hand: ['whip'], prof: 'priest' }, { hand: ['hammer'] }] });
    s = declareAttack(s, P(0), P(1));
    s = act(s, P(2), { type: 'playProfession' });
    s = okAll(s);
    expect(s.prompt?.kind).toBe('turn');
    expect(hand(s, P(0))).toEqual(['dagger']);
  });

  it('грабёж: победитель видит багаж и забирает предмет', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['victory_a', 'gloves'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1));
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    s = okAll(okAll(s));
    s = act(s, P(0), { type: 'choose', value: 'luggage' });
    expect(priv(s, P(0), 'sawHand')).toMatchObject({ cards: ['victory_a', 'gloves'] });
    s = act(s, P(0), { type: 'choose', value: uid(s, P(1), 'victory_a') });
    s = okAll(s);
    expect(hand(s, P(0))).toEqual(['dagger', 'victory_a']);
  });

  it('победитель ничего не взял — публичная запись в журнале для всех', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['victory_a', 'gloves'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1));
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    s = okAll(okAll(s));
    s = act(s, P(0), { type: 'choose', value: 'luggage' });
    s = act(s, P(0), { type: 'choose', value: null });
    expect(lastLog(s, 'winnerTookNothing')).toMatchObject({ player: P(0), from: P(1) });
    expect(hand(s, P(1)).sort()).toEqual(['gloves', 'victory_a']);
  });

  it('решение 4.8: забрали единственную карту — победитель отдаёт любую свою, включая Замок', () => {
    let s = scenario({ players: [{ hand: ['dagger', 'lock'] }, { hand: ['victory_a'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1));
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    s = okAll(okAll(s));
    s = act(s, P(0), { type: 'choose', value: 'luggage' });
    s = act(s, P(0), { type: 'choose', value: uid(s, P(1), 'victory_a') });
    expect(s.prompt?.kind).toBe('winnerGiveBack');
    s = act(s, P(0), { type: 'choose', value: uid(s, P(0), 'lock') });
    s = okAll(s);
    expect(hand(s, P(1)).includes('lock')).toBe(true);
  });

  it('решение 4.2: Шкатулка — спрятанную карту забрать нельзя', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['casket', 'victory_a', 'gloves'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1));
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    s = okAll(okAll(s));
    s = act(s, P(0), { type: 'choose', value: 'luggage' });
    expect(s.prompt?.kind).toBe('casketHide');
    s = act(s, P(1), { type: 'choose', value: uid(s, P(1), 'victory_a') });
    expect(priv(s, P(0), 'sawHand')).toMatchObject({ cards: ['casket', 'gloves'], hiddenOne: true });
    reject(s, P(0), { type: 'choose', value: uid(s, P(1), 'victory_a') });
    s = act(s, P(0), { type: 'choose', value: uid(s, P(1), 'casket') });
    s = okAll(s);
    expect(hand(s, P(0))).toEqual(['casket', 'dagger']);
  });

  it('Шкатулка: проигравший может спрятать предмет, сыгранный в этой стычке', () => {
    let s = scenario({ players: [{ hand: ['dagger', 'casket', 'victory_a'] }, { hand: ['gloves'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1), { [P(2)]: 'def' });
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    s = act(s, P(1), { type: 'playItem', uid: uid(s, P(1), 'gloves') });
    s = okAll(okAll(s));
    expect(lastLog(s, 'combatResult')).toMatchObject({ winner: P(1) });
    s = act(s, P(1), { type: 'choose', value: 'luggage' });
    expect(s.prompt?.kind).toBe('casketHide');
    // Кинжал уже вернулся в руку проигравшего и доступен для Шкатулки.
    expect(s.prompt?.private[P(0)].cards).toContain(uid(s, P(0), 'dagger'));
    s = act(s, P(0), { type: 'choose', value: uid(s, P(0), 'dagger') });
    expect(priv(s, P(1), 'sawHand')).toMatchObject({ cards: ['casket', 'victory_a'], hiddenOne: true });
    reject(s, P(1), { type: 'choose', value: uid(s, P(0), 'dagger') });
    s = act(s, P(1), { type: 'choose', value: uid(s, P(0), 'casket') });
    s = okAll(s);
    expect(hand(s, P(0)).sort()).toEqual(['dagger', 'victory_a']);
    expect(hand(s, P(1)).sort()).toEqual(['casket', 'gloves']);
  });

  it('решение 4.2: Шкатулку нельзя спрятать в саму себя', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['casket', 'victory_a'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1));
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    s = okAll(okAll(s));
    s = act(s, P(0), { type: 'choose', value: 'luggage' });
    expect(s.prompt?.kind).toBe('casketHide');
    expect(s.prompt?.private[P(1)].cards).toEqual([uid(s, P(1), 'victory_a')]);
    reject(s, P(1), { type: 'choose', value: uid(s, P(1), 'casket') });
    // По таймауту прячется другая карта, а не Шкатулка.
    s = applyTimeout(s);
    expect(priv(s, P(0), 'sawHand')).toMatchObject({ cards: ['casket'], hiddenOne: true });
  });

  it('Шкатулка — единственная карта: прятать нечего, победитель видит и забирает её', () => {
    let s = scenario({ players: [{ hand: ['dagger', 'lock'] }, { hand: ['casket'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1));
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    s = okAll(okAll(s));
    s = act(s, P(0), { type: 'choose', value: 'luggage' });
    expect(s.prompt?.kind).toBe('winnerTake');
    expect(priv(s, P(0), 'sawHand')).toMatchObject({ cards: ['casket'], hiddenOne: false });
    s = act(s, P(0), { type: 'choose', value: uid(s, P(1), 'casket') });
    // Решение 4.8: забрали единственную карту — победитель отдаёт свою.
    expect(s.prompt?.kind).toBe('winnerGiveBack');
    s = act(s, P(0), { type: 'choose', value: uid(s, P(0), 'lock') });
    s = okAll(s);
    expect(hand(s, P(1))).toContain('lock');
    expect(hand(s, P(1))).not.toContain('casket');
    expect(hand(s, P(0)).sort()).toEqual(['casket', 'dagger']);
  });

  it('победитель видит и может забрать предмет, сыгранный проигравшим в этой стычке', () => {
    let s = scenario({ players: [{ hand: ['dagger', 'victory_a'] }, { hand: ['gloves'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1), { [P(2)]: 'def' });
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    s = act(s, P(1), { type: 'playItem', uid: uid(s, P(1), 'gloves') });
    s = okAll(okAll(s));
    s = act(s, P(1), { type: 'choose', value: 'luggage' });
    expect(priv(s, P(1), 'sawHand')).toMatchObject({ cards: ['victory_a', 'dagger'] });
    s = act(s, P(1), { type: 'choose', value: uid(s, P(0), 'dagger') });
    s = okAll(s);
    expect(hand(s, P(1)).sort()).toEqual(['dagger', 'gloves']);
  });

  it('Завещание заменяет выбор победителя: сначала победитель выбирает, потом проигравший решает', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['will', 'victory_a'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1));
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    s = okAll(okAll(s));
    expect(s.prompt?.kind).toBe('winnerChoice');
    s = act(s, P(0), { type: 'choose', value: 'luggage' });
    expect(s.prompt?.kind).toBe('giveWill');
    expect(s.prompt?.public).toMatchObject({ player: P(1), winner: P(0), choice: 'luggage' });
    s = act(s, P(1), { type: 'choose', value: true });
    s = okAll(s);
    expect(hand(s, P(0))).toEqual(['dagger', 'will']);
    expect(hand(s, P(1))).toEqual(['victory_a']);
    expect(priv(s, P(0), 'sawHand')).toBeUndefined();
  });

  it('Завещание не отдано — выполняется выбор победителя', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['will', 'victory_a'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1));
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    s = okAll(okAll(s));
    s = act(s, P(0), { type: 'choose', value: 'info' });
    expect(s.prompt?.kind).toBe('giveWill');
    s = act(s, P(1), { type: 'choose', value: false });
    expect(priv(s, P(0), 'sawInfo')).toMatchObject({ player: P(1) });
    expect(hand(s, P(1))).toEqual(['victory_a', 'will']);
  });

  it('Страховщик: проиграв, берёт карту из колоды после действия победителя', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['victory_a'], prof: 'insurer' }, { hand: ['rum'] }, { hand: ['hammer'] }], deck: ['gloves'] });
    s = attack(s, P(0), P(1));
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    s = okAll(okAll(s));
    s = act(s, P(0), { type: 'choose', value: 'info' });
    // Решение 8.8: окно только у проигравшего Страховщика.
    expect((s.prompt!.public as any).window).toBe('afterWinner');
    expect(s.prompt!.players).toEqual([P(1)]);
    expect(opts(s, P(1)).map((o) => o.id)).toEqual(['insurer']);
    s = playProf(s, P(1));
    expect(hand(s, P(1))).toEqual(['gloves', 'victory_a']);
  });

  it('Страховщик: при пустой колоде багажа свойство не активируется', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['victory_a'], prof: 'insurer' }, { hand: ['rum'] }, { hand: ['hammer'] }], deck: [], deckExact: true });
    s = attack(s, P(0), P(1));
    s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
    s = okAll(okAll(s));
    s = act(s, P(0), { type: 'choose', value: 'info' });
    // Окна Страховщика нет: стычка закончена.
    expect((s.prompt!.public as any).window).not.toBe('afterWinner');
    expect(s.stack.some((f) => f.kind === 'combat')).toBe(false);
    expect(hand(s, P(1))).toEqual(['victory_a']);
  });

  it('Магистр даёт 2 очка в стычке', () => {
    let s = scenario({ players: [{ hand: ['net'] }, { hand: ['rum'] }, { hand: ['whip'] }], magister: 0, table: 'A' });
    s = attack(s, P(0), P(1));
    expect(totals(s)).toEqual({ att: 2, def: 1 });
  });

  it('Кандалы и Парламентёр запрещают атаку', () => {
    const s = scenario({ players: [{ hand: ['shackles', 'net'] }, { hand: ['rum'] }, { hand: ['whip'] }, { hand: ['hammer'] }] });
    expect((s.prompt!.private[P(0)] as any).mainActions).not.toContain('attack');
    reject(s, P(0), { type: 'attack', target: P(1) });
  });

  it('решение 6.4: таймаут поддержки — не участвует', () => {
    let s = scenario({ players: [{ hand: ['net'] }, { hand: ['rum'] }, { hand: ['whip'] }, { hand: ['hammer'] }] });
    s = declareAttack(s, P(0), P(1));
    s = applyTimeout(s);
    expect(lastLog(s, 'support')).toMatchObject({ player: P(2), side: 'none' });
  });

  it('решение 7.12: защищающийся играет Священника до любой поддержки', () => {
    let s = scenario({ players: [{ hand: ['dagger', 'net'] }, { hand: ['rum'], prof: 'priest' }, { hand: ['whip'] }, { hand: ['hammer'] }] });
    s = act(s, P(0), { type: 'attack', target: P(1) });
    expect(s.prompt?.kind).toBe('defenderPriest');
    expect(s.prompt?.players).toEqual([P(1)]);
    s = act(s, P(1), { type: 'playProfession' });
    s = okAll(s); // окно Рома
    expect(s.prompt?.kind).toBe('priestGive');
    s = act(s, P(0), { type: 'choose', value: uid(s, P(0), 'net') });
    expect(hand(s, P(1))).toEqual(['net', 'rum']);
    expect(lastLog(s, 'support')).toBeUndefined();
  });

  it('решение 7.12: запрос получает любой защищающийся (не выдаёт, есть ли Священник); Ром отменяет — идёт поддержка', () => {
    let s = scenario({ players: [{ hand: ['dagger', 'rum'] }, { hand: ['net'] }, { hand: ['whip'] }, { hand: ['hammer'] }] });
    s = act(s, P(0), { type: 'attack', target: P(1) });
    expect(s.prompt?.kind).toBe('defenderPriest');
    expect((s.prompt!.private[P(1)] as any).priest).toBe(false);
    reject(s, P(1), { type: 'playProfession' });
    let t = scenario({ players: [{ hand: ['dagger', 'rum'] }, { hand: ['net'], prof: 'priest' }, { hand: ['whip'] }, { hand: ['hammer'] }] });
    t = act(t, P(0), { type: 'attack', target: P(1) });
    t = act(t, P(1), { type: 'playProfession' });
    t = act(t, P(0), { type: 'playItem', uid: uid(t, P(0), 'rum') });
    expect(t.prompt?.kind).toBe('support');
  });
});

describe('«Есть чё? (Атака)» (решение 8.15)', () => {
  const mk = () => {
    const s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['gloves'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    s.config.esChe = true;
    return s;
  };
  // Решение 8.15 (уточнение): сначала опрос «Есть чё?», потом вопрос защищающемуся про Священника.
  const start = (s: any) => act(s, P(0), { type: 'attack', target: P(1), quiet: true });
  const afterPriest = (s: any) => (s.prompt?.kind === 'defenderPriest' ? act(s, P(1), { type: 'ok' }) : s);

  it('выключено в лобби — действие запрещено', () => {
    const s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['gloves'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    reject(s, P(0), { type: 'attack', target: P(1), quiet: true });
  });

  it('все нажали Ок — все воздерживаются, сразу бой', () => {
    let s = start(mk());
    expect(s.prompt?.kind).toBe('quietPoll');
    expect([...s.prompt!.players].sort()).toEqual([P(2), P(3)]);
    s = act(s, P(2), { type: 'choose', value: 'ok' });
    s = act(s, P(3), { type: 'choose', value: 'ok' });
    expect(lastLog(s, 'quietResult')).toMatchObject({ full: false });
    expect(s.prompt?.kind).toBe('defenderPriest'); // потом — Священник защищающегося
    s = afterPriest(s);
    expect(s.prompt?.kind).not.toBe('support');
    expect(lastLog(s, 'support')).toBeUndefined();
  });

  it('хоть один выбрал Полный бой — обычная поддержка', () => {
    let s = start(mk());
    s = act(s, P(3), { type: 'choose', value: 'full' });
    expect(lastLog(s, 'quietResult')).toMatchObject({ full: true });
    s = afterPriest(s);
    expect(s.prompt?.kind).toBe('support');
  });

  it('таймаут — как Ок', () => {
    let s = start(mk());
    s = applyTimeout(s);
    expect(lastLog(s, 'quietResult')).toMatchObject({ full: false });
  });

  it('подкупленный среди поддержки — вопрос не задаётся, сразу обычная поддержка', () => {
    let s = mk();
    s.bribe = { briber: P(0), bribed: P(2) } as any;
    s = start(s);
    expect(lastLog(s, 'quietResult')).toMatchObject({ full: true, bribe: true });
    s = afterPriest(s);
    expect(s.prompt?.kind).toBe('support');
  });

  it('взятка у атакующего или защищающегося — «Есть чё?» работает как обычно', () => {
    let s = mk();
    s.bribe = { briber: P(2), bribed: P(1) } as any;
    s = start(s);
    expect(s.prompt?.kind).toBe('quietPoll');
  });

  it('кто выбрал Полный бой — видно всем', () => {
    let s = start(mk());
    s = act(s, P(3), { type: 'choose', value: 'full' });
    expect(lastLog(s, 'quietFull')).toMatchObject({ player: P(3) });
  });
});
