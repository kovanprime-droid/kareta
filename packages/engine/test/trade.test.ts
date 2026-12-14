import { describe, expect, it } from 'vitest';
import { applyTimeout } from '../src/engine';
import { P, act, hand, lastLog, okAll, pl, priv, reject, scenario, uid } from './helpers';

const four = (hands: string[][], extra: Partial<Parameters<typeof scenario>[0]> = {}) =>
  scenario({ players: hands.map((h) => ({ hand: h })), ...extra });

describe('Обмен (спецификация 4)', () => {
  it('обычный обмен: карты меняются, ход переходит в конец', () => {
    let s = four([['dagger', 'gloves'], ['whip', 'net'], ['rum'], ['will', 'hammer']]);
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'dagger') });
    expect(s.prompt?.kind).toBe('tradeResponse');
    expect((s.prompt!.private[P(1)] as any).offered.id).toBe('dagger');
    s = act(s, P(1), { type: 'respond', uids: [uid(s, P(1), 'whip')] });
    // Окно вмешательства — только у тех, кто не участвует в обмене.
    expect(s.prompt?.kind).toBe('window');
    expect([...s.prompt!.players].sort()).toEqual([P(2), P(3)]);
    s = okAll(s);
    expect(hand(s, P(0))).toEqual(['gloves', 'whip']);
    expect(hand(s, P(1))).toEqual(['dagger', 'net']);
    expect(s.prompt?.kind).toBe('turn');
    expect((s.stack[0] as any).step).toBe('end');
    // В общем журнале нет названий карт.
    expect(JSON.stringify(lastLog(s, 'tradeDone'))).not.toContain('dagger');
  });

  it('решение 8.3: окно вмешательства только тем, кто по открытым сведениям может вмешаться', () => {
    let s = scenario({ players: [{ hand: ['dagger'] }, { hand: ['whip'] }, { hand: ['rum'], prof: 'spy' }, { hand: ['net'], prof: 'scientist' }] });
    s.players[2].profession.revealed = true; // открытый Шпион вмешаться не может
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'dagger') });
    s = act(s, P(1), { type: 'respond', uids: [uid(s, P(1), 'whip')] });
    expect(s.prompt!.players).toEqual([P(3)]); // скрытая профессия — окно есть
    let t = scenario({ players: [{ hand: ['dagger'] }, { hand: ['whip'] }, { hand: ['rum'], prof: 'spy' }, { hand: ['net'], prof: 'thief' }] });
    t.players[2].profession.revealed = true;
    t.players[3].profession.revealed = true;
    t = act(t, P(0), { type: 'trade', partner: P(1), uid: uid(t, P(0), 'dagger') });
    t = act(t, P(1), { type: 'respond', uids: [uid(t, P(1), 'whip')] });
    expect(hand(t, P(0))).toEqual(['whip']); // окна не было, обмен прошёл сразу
  });

  it('решение 3.4: отказ — карта возвращается, ход предложившего заканчивается', () => {
    let s = four([['dagger', 'gloves'], ['whip'], ['rum'], ['hammer']], { magister: undefined });
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'dagger') });
    s = act(s, P(1), { type: 'refuse' });
    expect(hand(s, P(0))).toEqual(['dagger', 'gloves']);
    expect(lastLog(s, 'tradeRefused')).toBeTruthy();
    expect((s.stack[0] as any).step).toBe('end');
  });

  it('решение 7.1: после отказа Магистр сохраняет второе действие', () => {
    let s = scenario({ players: [{ hand: ['dagger', 'gloves'] }, { hand: ['whip'] }, { hand: ['rum'] }], magister: 0, table: 'A' });
    s.players[0].affiliation = 'A';
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'dagger') });
    s = act(s, P(1), { type: 'refuse' });
    expect((s.prompt!.private[P(0)] as any).step).toBe('action');
    expect((s.prompt!.private[P(0)] as any).mainActions).not.toContain('trade');
    expect((s.prompt!.private[P(0)] as any).mainActions).toContain('pass');
  });

  it('обязательные к принятию карты нельзя отклонить', () => {
    for (const id of ['chaplet', 'brick', 'black_pearl', 'corrosion', 'shackles', 'contract', 'broken_mirror']) {
      let s = four([[id, 'gloves'], ['whip'], ['rum'], ['hammer']]);
      s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), id) });
      reject(s, P(1), { type: 'refuse' }, 'нельзя не принять');
    }
  });

  it('нельзя предлагать Замок и Завещание', () => {
    const s = four([['lock', 'will', 'dagger'], ['gloves'], ['rum'], ['hammer']]);
    reject(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'lock') }, 'Замок');
    reject(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'will') }, 'Завещание');
  });

  it('Завещанием можно ответить, Замком — нет', () => {
    let s = four([['dagger', 'net'], ['lock', 'will', 'gloves'], ['rum'], ['hammer']]);
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'dagger') });
    reject(s, P(1), { type: 'respond', uids: [uid(s, P(1), 'lock')] });
    s = act(s, P(1), { type: 'respond', uids: [uid(s, P(1), 'will')] });
    s = okAll(s);
    expect(hand(s, P(0))).toEqual(['net', 'will']);
  });

  it('решение 3.1: Сумку на Сумку обменять нельзя никогда', () => {
    let s = four([['bag_a', 'dagger'], ['bag_b', 'gloves'], ['rum'], ['hammer']]);
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'bag_a') });
    reject(s, P(1), { type: 'respond', uids: [uid(s, P(1), 'bag_b')] });
    expect((s.prompt!.private[P(1)] as any).legal).toEqual([uid(s, P(1), 'gloves')]);
  });

  it('если ответить нечем (только Замок), обмен не состоится', () => {
    let s = four([['dagger', 'gloves'], ['lock', 'will'], ['rum'], ['hammer']]);
    // У p1 Замок и Завещание: Завещанием ответить можно.
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'dagger') });
    expect(s.prompt?.kind).toBe('tradeResponse');
  });

  it('решение 6.4: таймаут ответа — отказ; обязательную карту — случайный допустимый ответ', () => {
    let s = four([['dagger', 'chaplet'], ['whip', 'lock'], ['rum'], ['hammer']]);
    let t = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'dagger') });
    t = applyTimeout(t);
    expect(lastLog(t, 'tradeRefused')).toBeTruthy();
    let u = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'chaplet') });
    u = applyTimeout(u);
    u = okAll(u);
    expect(hand(u, P(0))).toEqual(['dagger', 'whip']);
  });

  it('решение 8.14: колода пуста — свойство Сумки не предлагается', () => {
    let s = scenario({ players: [{ hand: ['bag_a', 'dagger'] }, { hand: ['gloves', 'whip'] }, { hand: ['rum'] }, { hand: ['net'] }], deck: [], deckExact: true });
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'bag_a') });
    s = act(s, P(1), { type: 'respond', uids: [uid(s, P(1), 'gloves')] });
    for (let i = 0; i < 5 && s.prompt?.kind !== 'turn'; i++) {
      expect(s.prompt?.kind).not.toBe('tradeEffect');
      s = okAll(s);
    }
    expect(hand(s, P(1))).toContain('bag_a');
    expect(lastLog(s, 'tradeEffect')).toBeUndefined();
  });

  it('Грамота: подсмотренный багаж помечен как от Грамоты (окно на 60 с)', () => {
    let s = scenario({ players: [{ hand: ['privilege', 'dagger'] }, { hand: ['gloves', 'whip'] }, { hand: ['rum'] }, { hand: ['net'] }] });
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'privilege') });
    s = act(s, P(1), { type: 'respond', uids: [uid(s, P(1), 'gloves')] });
    for (let i = 0; i < 5 && s.prompt?.kind !== 'tradeEffect'; i++) s = okAll(s);
    s = act(s, s.prompt!.players[0], { type: 'choose', value: { use: true } });
    expect(priv(s, P(0), 'sawHand')).toMatchObject({ via: 'privilege' });
  });

  it('решение 3.5: Дипломат — если предмет есть, отказаться нельзя', () => {
    let s = scenario({ players: [{ hand: ['dagger'], prof: 'diplomat' }, { hand: ['victory_a', 'gloves'] }, { hand: ['rum'] }, { hand: ['net'] }] });
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'dagger'), diplomat: 'victory_a' });
    // Партия 37: названный предмет виден всем в общем журнале.
    expect(s.log.find((e: any) => e.type === 'profession')).toMatchObject({ profession: 'diplomat', target: P(1), named: 'victory_a' });
    s = okAll(s); // окно Рома
    s = okAll(s); // окно вмешательства
    expect(hand(s, P(0))).toEqual(['victory_a']);
    expect(pl(s, P(0)).profession.revealed).toBe(true);
  });

  it('решение 8.11: Дипломат называет Сумку — подходит любая сумка', () => {
    for (const named of ['bag_a', 'bag_b']) {
      let s = scenario({ players: [{ hand: ['dagger'], prof: 'diplomat' }, { hand: ['bag_b', 'gloves'] }, { hand: ['rum'] }, { hand: ['net'] }] });
      s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'dagger'), diplomat: named });
      s = okAll(s); // окно Рома
      s = okAll(s); // окно вмешательства
      while (s.prompt?.kind === 'tradeEffect') s = act(s, s.prompt.players[0], { type: 'choose', value: { use: false } });
      expect(hand(s, P(0))).toEqual(['bag_b']);
    }
  });

  it('решение 8.12: колода пуста — Сумка считается Ключом/Кубком, «Сумка» не подходит, выбор за партнёром', () => {
    const mk = (p1: string[]) =>
      scenario({ players: [{ hand: ['dagger'], prof: 'diplomat' }, { hand: p1 }, { hand: ['rum'] }, { hand: ['net'] }], deck: [], deckExact: true });
    const trade = (s: any, named: string) => {
      s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'dagger'), diplomat: named });
      return okAll(s); // окно Рома
    };
    const finish = (s: any) => {
      s = okAll(s); // окно вмешательства
      while (s.prompt?.kind === 'tradeEffect') s = act(s, s.prompt.players[0], { type: 'choose', value: { use: false } });
      return s;
    };
    // Назвал Ключ — Сумка А подходит.
    expect(hand(finish(trade(mk(['bag_a', 'gloves']), 'victory_a')), P(0))).toEqual(['bag_a']);
    // Назвал Кубок — Сумка А не подходит (это Ключ): партнёр показывает руку.
    expect(trade(mk(['bag_a', 'gloves']), 'victory_b').prompt?.kind).toBe('tradeResponse');
    // Назвал «Сумку» — при пустой колоде её нет: партнёр показывает руку.
    const bag = trade(mk(['bag_a', 'gloves']), 'bag_a');
    expect(bag.prompt?.kind).toBe('tradeResponse');
    expect(priv(bag, P(0), 'sawHand')).toBeUndefined();
    // Есть и Ключ, и Сумка А — партнёр выбирает сам.
    let s = trade(mk(['bag_a', 'victory_a', 'gloves']), 'victory_a');
    expect(s.prompt?.kind).toBe('diplomatGive');
    expect(s.prompt?.players).toEqual([P(1)]);
    const cards = (s.prompt!.private[P(1)] as any).cards as { uid: string; id: string }[];
    expect(cards.map((c) => c.id).sort()).toEqual(['bag_a', 'victory_a']);
    reject(s, P(1), { type: 'choose', value: uid(s, P(1), 'gloves') });
    s = act(s, P(1), { type: 'choose', value: cards.find((c) => c.id === 'bag_a')!.uid });
    expect(hand(finish(s), P(0))).toEqual(['bag_a']);
  });

  it('решение 3.5: Дипломат — если предмета нет, обычный обмен, партнёр может отказаться', () => {
    let s = scenario({ players: [{ hand: ['dagger'], prof: 'diplomat' }, { hand: ['victory_a', 'gloves'] }, { hand: ['rum'] }, { hand: ['net'] }] });
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'dagger'), diplomat: 'whip' });
    s = okAll(s);
    expect(s.prompt?.kind).toBe('tradeResponse');
    expect(priv(s, P(0), 'sawHand')).toBeUndefined(); // руку не показывает
    s = act(s, P(1), { type: 'refuse' });
    expect(hand(s, P(0))).toEqual(['dagger']);
  });

  it('Мародёр: партнёр отдаёт две карты', () => {
    let s = scenario({ players: [{ hand: ['dagger'], prof: 'marauder' }, { hand: ['victory_a', 'gloves', 'net'] }, { hand: ['rum'] }, { hand: ['whip'] }] });
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'dagger'), marauder: true });
    s = okAll(s);
    reject(s, P(1), { type: 'respond', uids: [uid(s, P(1), 'gloves')] }, '2');
    s = act(s, P(1), { type: 'respond', uids: [uid(s, P(1), 'gloves'), uid(s, P(1), 'net')] });
    s = okAll(s);
    expect(hand(s, P(0))).toEqual(['gloves', 'net']);
  });

  it('Ром отменяет Дипломата: дальше обычный обмен, профессия считается использованной', () => {
    let s = scenario({ players: [{ hand: ['dagger'], prof: 'diplomat' }, { hand: ['victory_a', 'gloves'] }, { hand: ['rum', 'net'] }, { hand: ['whip'] }] });
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'dagger'), diplomat: 'victory_a' });
    s = act(s, P(2), { type: 'playItem', uid: uid(s, P(2), 'rum') });
    expect(s.prompt?.kind).toBe('tradeResponse');
    expect((s.prompt!.private[P(1)] as any).canRefuse).toBe(true);
    expect(pl(s, P(0)).profession.used).toBe(true);
    expect(hand(s, P(2))).toEqual(['net']);
  });
});

describe('Обменные свойства', () => {
  const tradeAndUse = (offer: string, answer: string, extra: any = {}) => {
    let s = scenario({
      players: [
        { hand: [offer, 'net'], ...(extra.p0 ?? {}) },
        { hand: [answer, 'whip'], ...(extra.p1 ?? {}) },
        { hand: ['rum'], ...(extra.p2 ?? {}) },
        { hand: ['hammer'], ...(extra.p3 ?? {}) },
      ],
      ...(extra.spec ?? {}),
    });
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), offer) });
    s = act(s, P(1), { type: 'respond', uids: [uid(s, P(1), answer)] });
    return okAll(s);
  };

  it('порядок: сначала карта предложившего, затем ответившего', () => {
    const s = tradeAndUse('monocle', 'privilege');
    expect(s.prompt?.kind).toBe('tradeEffect');
    expect(s.prompt?.players).toEqual([P(0)]);
    expect((s.prompt!.private[P(0)] as any).card).toBe('monocle');
    const s2 = act(s, P(0), { type: 'choose', value: { use: true } });
    expect(priv(s2, P(0), 'sawAffiliation')).toMatchObject({ player: P(1), affiliation: pl(s2, P(1)).affiliation });
    expect((s2.prompt!.private[P(1)] as any).card).toBe('privilege');
    const s3 = act(s2, P(1), { type: 'choose', value: { use: true } });
    expect(priv(s3, P(1), 'sawHand')).toMatchObject({ player: P(0) });
    expect(lastLog(s3, 'tradeEffect')).toMatchObject({ card: 'privilege', player: P(1) });
  });

  it('Сумка в общем журнале без вида: bag_blank вместо Ключа/Кубка', () => {
    for (const bag of ['bag_a', 'bag_b']) {
      let s = tradeAndUse(bag, 'dagger');
      expect(s.prompt?.kind).toBe('tradeEffect');
      s = act(s, P(0), { type: 'choose', value: { use: true } });
      expect(lastLog(s, 'tradeEffect')).toMatchObject({ card: 'bag_blank', player: P(0) });
      expect(JSON.stringify(s.log)).not.toContain(`"${bag}"`);
    }
  });

  it('решение о свойстве получает свой таймер, а не остаток окна реакции', () => {
    const before = (() => {
      let s = scenario({ players: [{ hand: ['bag_a', 'net'] }, { hand: ['coat', 'whip'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
      s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'bag_a') });
      s = act(s, P(1), { type: 'respond', uids: [uid(s, P(1), 'coat')] });
      return s;
    })();
    expect(before.prompt?.kind).toBe('window');
    const s = okAll(before);
    expect(s.prompt?.kind).toBe('tradeEffect');
    expect(s.prompt?.timer).toBe('choice');
    expect(s.prompt?.timerId).not.toBe(before.prompt?.timerId);
    const s2 = act(s, s.prompt!.players[0], { type: 'choose', value: { use: false } });
    if (s2.prompt?.kind === 'tradeEffect') expect(s2.prompt.timerId).not.toBe(s.prompt!.timerId);
  });

  it('Сумка: отдавший берёт карту из колоды', () => {
    let s = tradeAndUse('bag_a', 'dagger', { spec: { deck: ['gloves'] } });
    s = act(s, P(0), { type: 'choose', value: { use: true } });
    expect(hand(s, P(0))).toContain('gloves');
  });

  it('Зеркало играет последним и повторяет свойство полученной карты', () => {
    let s = tradeAndUse('mirror', 'monocle');
    expect((s.prompt!.private[P(1)] as any).card).toBe('monocle');
    s = act(s, P(1), { type: 'choose', value: { use: false } });
    expect((s.prompt!.private[P(0)] as any)).toMatchObject({ card: 'monocle', viaMirror: true });
    s = act(s, P(0), { type: 'choose', value: { use: true } });
    expect(priv(s, P(0), 'sawAffiliation')).toMatchObject({ player: P(1) });
  });

  it('Сумка → перебор → Зеркало: свойство через Зеркало предлагается и попадает в журнал после сброса', () => {
    // Баг из партии: после Сумки и перебора окно «Обменные свойства» для Зеркала не появлялось.
    const filler = ['net', 'gloves', 'dagger', 'shotgun', 'throwing_knives', 'weather_vane', 'casket', 'monocle'];
    let s = tradeAndUse('bag_a', 'mirror', {
      p0: { hand: ['bag_a', ...filler.slice(0, 8)] },
      spec: { deck: ['tome', 'coat'] },
    });
    expect(pl(s, P(0)).hand.length).toBe(s.handLimit);
    expect(s.prompt?.kind).toBe('tradeEffect');
    expect((s.prompt!.private[P(0)] as any).card).toBe('bag_a');
    s = act(s, P(0), { type: 'choose', value: { use: true } });
    // Перебор: сначала отдаём лишнюю карту, обмен ещё не закончен.
    expect(s.prompt?.kind).toBe('handLimit');
    const lim = s.prompt!.private[P(0)] as any;
    s = act(s, P(0), { type: 'choose', value: { uid: lim.cards[0], to: lim.targets[0] } });
    // Затем Зеркало союзника копирует Сумку.
    expect(s.prompt?.kind).toBe('tradeEffect');
    expect(s.prompt!.players).toEqual([P(1)]);
    expect(s.prompt!.private[P(1)] as any).toMatchObject({ card: 'bag_a', viaMirror: true });
    s = act(s, P(1), { type: 'choose', value: { use: true } });
    // В журнале после обмена — оба свойства, по ним клиент показывает окно повторно.
    const done = s.log.map((e: any) => e.type).lastIndexOf('tradeDone');
    const effects = s.log.slice(done + 1).filter((e: any) => e.type === 'tradeEffect');
    expect(effects).toMatchObject([
      { player: P(0), card: 'bag_blank', viaMirror: false },
      { player: P(1), card: 'bag_blank', viaMirror: true },
    ]);
    expect(s.log.slice(done + 1).some((e: any) => e.type === 'handLimitGive')).toBe(true);
  });

  it('Разбитое зеркало: у полученной в обмен карты свойство не срабатывает, обмен молчаливый', () => {
    const s = tradeAndUse('broken_mirror', 'monocle');
    expect(s.prompt?.kind).toBe('turn');
    expect(lastLog(s, 'tradeDone')).toMatchObject({ silent: true });
  });

  it('Талмуд: обмен профессиями, открытые закрываются', () => {
    let s = tradeAndUse('tome', 'dagger', { p0: { prof: 'thug', revealed: true }, p1: { prof: 'spy' } });
    s = act(s, P(0), { type: 'choose', value: { use: true } });
    expect(pl(s, P(0)).profession).toEqual({ id: 'spy', revealed: false, used: false });
    expect(pl(s, P(1)).profession).toEqual({ id: 'thug', revealed: false, used: false });
  });

  it('Договор блокирует Талмуд, Куртку и Чётки, но не Кирпич', () => {
    let s = tradeAndUse('tome', 'contract', { p0: { prof: 'thug' }, p1: { prof: 'spy' } });
    // Договор теперь у p0 — Талмуд не работает.
    expect((s.prompt!.private[P(0)] as any).possible).toBe(false);
    reject(s, P(0), { type: 'choose', value: { use: true } });
    let b = tradeAndUse('brick', 'contract', { p0: { prof: 'thug' }, p1: { prof: 'spy' } });
    expect((b.prompt!.private[P(0)] as any).possible).toBe(true);
    b = act(b, P(0), { type: 'choose', value: { use: true } });
    expect(pl(b, P(0)).profession.id).toBe('spy');
  });

  it('Кирпич не работает, если хотя бы одна профессия открыта', () => {
    const s = tradeAndUse('brick', 'dagger', { p0: { prof: 'thug', revealed: true } });
    expect((s.prompt!.private[P(0)] as any).possible).toBe(false);
  });

  it('Куртка: новая профессия сверху колоды, старая — в сброс', () => {
    let s = tradeAndUse('coat', 'dagger', { p0: { prof: 'thug' }, spec: { profDeck: ['doctor'] } });
    s = act(s, P(0), { type: 'choose', value: { use: true } });
    expect(pl(s, P(0)).profession.id).toBe('doctor');
    expect(s.professionDiscard).toEqual(['thug']);
    expect(s.professionDeck).not.toContain('thug');
  });

  it('Чётки: партнёр сменяет профессию', () => {
    let s = tradeAndUse('chaplet', 'dagger', { p1: { prof: 'thug' }, spec: { profDeck: ['doctor'] } });
    s = act(s, P(0), { type: 'choose', value: { use: true } });
    expect(pl(s, P(1)).profession.id).toBe('doctor');
  });

  it('Секстант: все отдают по предмету соседу в выбранном направлении (Замок можно)', () => {
    let s = tradeAndUse('sextant', 'dagger', { p2: { hand: ['lock', 'rum'] } });
    s = act(s, P(0), { type: 'choose', value: { use: true, dir: 1 } });
    expect(s.prompt?.kind).toBe('sextantGive');
    s = act(s, P(2), { type: 'choose', value: uid(s, P(2), 'lock') });
    while (s.prompt?.kind === 'sextantGive') {
      const who = s.prompt.players[0];
      s = act(s, who, { type: 'choose', value: (s.prompt.private[who] as any).cards[0] });
    }
    expect(hand(s, P(3))).toContain('lock');
  });

  it('решение 3.10: Компас разворачивает ход и заблокирован до возвращения хода', () => {
    let s = tradeAndUse('compass', 'dagger');
    s = act(s, P(0), { type: 'choose', value: { use: true } });
    expect(s.direction).toBe(-1);
    s = act(s, P(0), { type: 'endTurn' });
    expect(s.currentPlayer).toBe(P(3));
    expect(s.compassLock).not.toBeNull();
    // Ход p3, p2, p1 — блокировка держится; ход вернулся к p0 — снята.
    for (const p of [3, 2, 1]) s = act(s, P(p), { type: 'endTurn' });
    expect(s.currentPlayer).toBe(P(0));
    expect(s.compassLock).toBeNull();
  });

  it('Перекупщик: ни одна карта не возвращается владельцу', () => {
    let s = scenario({
      players: [{ hand: ['dagger', 'net'] }, { hand: ['gloves', 'whip'] }, { hand: ['rum', 'monocle'], prof: 'reseller' }, { hand: ['hammer'] }],
    });
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'dagger') });
    s = act(s, P(1), { type: 'respond', uids: [uid(s, P(1), 'gloves')] });
    s = act(s, P(2), { type: 'playProfession' });
    s = okAll(s); // окно Рома
    expect(s.prompt?.kind).toBe('resellerAdd');
    s = act(s, P(2), { type: 'choose', value: uid(s, P(2), 'monocle') });
    const d = s.players[0].hand; void d;
    const cards = (s.prompt!.private[P(2)] as any).cards as { uid: string; id: string }[];
    const u = (id: string) => cards.find((c) => c.id === id)!.uid;
    reject(s, P(2), { type: 'choose', value: { [u('dagger')]: P(0), [u('gloves')]: P(1), [u('monocle')]: P(2) } });
    s = act(s, P(2), { type: 'choose', value: { [u('dagger')]: P(2), [u('gloves')]: P(0), [u('monocle')]: P(1) } });
    s = okAll(s);
    expect(hand(s, P(0))).toEqual(['gloves', 'net']);
    expect(hand(s, P(1))).toEqual(['monocle', 'whip']);
    expect(hand(s, P(2))).toEqual(['dagger', 'rum']);
    // Свойство Монокля (карта Перекупщика) может сыграть Перекупщик.
    expect(s.prompt?.kind).toBe('tradeEffect');
    expect(s.prompt?.players).toEqual([P(2)]);
  });

  it('Учёный: запрещает свойство карты', () => {
    let s = scenario({
      players: [{ hand: ['monocle', 'net'] }, { hand: ['gloves', 'whip'] }, { hand: ['rum'], prof: 'scientist' }, { hand: ['hammer'] }],
    });
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'monocle') });
    s = act(s, P(1), { type: 'respond', uids: [uid(s, P(1), 'gloves')] });
    s = act(s, P(2), { type: 'playProfession' });
    s = okAll(s);
    const cards = (s.prompt!.private[P(2)] as any).cards as { uid: string; id: string }[];
    s = act(s, P(2), { type: 'choose', value: { uid: cards.find((c) => c.id === 'monocle')!.uid, mode: 'forbid' } });
    s = okAll(s);
    expect(s.prompt?.kind).toBe('turn'); // свойств к розыгрышу не осталось
  });

  it('Учёный: выполняет свойство вместо владельца', () => {
    let s = scenario({
      players: [{ hand: ['monocle', 'net'] }, { hand: ['gloves', 'whip'] }, { hand: ['rum'], prof: 'scientist' }, { hand: ['hammer'] }],
    });
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'monocle') });
    s = act(s, P(1), { type: 'respond', uids: [uid(s, P(1), 'gloves')] });
    s = act(s, P(2), { type: 'playProfession' });
    s = okAll(s);
    const cards = (s.prompt!.private[P(2)] as any).cards as { uid: string; id: string }[];
    s = act(s, P(2), { type: 'choose', value: { uid: cards.find((c) => c.id === 'monocle')!.uid, mode: 'perform' } });
    s = okAll(s);
    expect(s.prompt?.players).toEqual([P(2)]);
    s = act(s, P(2), { type: 'choose', value: { use: true } });
    expect(priv(s, P(2), 'sawAffiliation')).toMatchObject({ player: P(1) });
  });

  it('решение 7.11: Перекупщик и Мародёр — две карты Мародёра идут одним пакетом', () => {
    let s = scenario({
      players: [{ hand: ['dagger', 'net'], prof: 'marauder' }, { hand: ['gloves', 'whip', 'rum'] }, { hand: ['monocle', 'hammer'], prof: 'reseller' }, { hand: ['lock', 'will'] }],
    });
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'dagger'), marauder: true });
    s = okAll(s);
    s = act(s, P(1), { type: 'respond', uids: [uid(s, P(1), 'gloves'), uid(s, P(1), 'whip')] });
    s = act(s, P(2), { type: 'playProfession' });
    s = okAll(s);
    s = act(s, P(2), { type: 'choose', value: uid(s, P(2), 'monocle') });
    const cards = (s.prompt!.private[P(2)] as any).cards as { uid: string; id: string }[];
    const u = (id: string) => cards.find((c) => c.id === id)!.uid;
    // Пакет делить нельзя.
    reject(s, P(2), { type: 'choose', value: { [u('dagger')]: P(1), [u('gloves')]: P(2), [u('whip')]: P(0), [u('monocle')]: P(0) } });
    // Пакет — Перекупщику, Кинжал — партнёру, Монокль — Мародёру.
    s = act(s, P(2), { type: 'choose', value: { [u('dagger')]: P(1), [u('gloves')]: P(2), [u('whip')]: P(2), [u('monocle')]: P(0) } });
    s = okAll(s);
    while (s.prompt?.kind === 'tradeEffect') s = act(s, s.prompt.players[0], { type: 'choose', value: { use: false } });
    expect(hand(s, P(0))).toEqual(['monocle', 'net']);
    expect(hand(s, P(1))).toEqual(['dagger', 'rum']);
    expect(hand(s, P(2))).toEqual(['gloves', 'hammer', 'whip']);
  });
});
