import { describe, expect, it } from 'vitest';
import { applyTimeout } from '../src/engine';
import { victoryCount } from '../src/state';
import { getPlayerView } from '../src/view';
import { P, act, attack, hand, lastLog, okAll, pl, priv, reject, scenario, uid , declareAttack } from './helpers';

const giveBribe = (extra: any = {}) => {
  // p0 отдаёт Взятку p2 в обмене.
  let s = scenario({
    players: [{ hand: ['bribe', 'net'] }, { hand: ['rum'] }, { hand: ['dagger', 'whip'] }, { hand: ['hammer'] }],
    ...extra,
  });
  s = act(s, P(0), { type: 'trade', partner: P(2), uid: uid(s, P(0), 'bribe') });
  s = act(s, P(2), { type: 'respond', uids: [uid(s, P(2), 'dagger')] });
  s = okAll(s);
  return act(s, P(0), { type: 'endTurn' });
};

describe('Взятка (спецификация 6, решения 3.8)', () => {
  it('переход от игрока к игроку делает её действующей; отдать её нельзя', () => {
    let s = giveBribe();
    expect(s.bribe).toEqual({ briber: P(0), bribed: P(2) });
    expect(getPlayerView(s, P(2)).me!.bribe).toEqual({ role: 'bribed', other: P(0) });
    expect(getPlayerView(s, P(1)).me!.bribe).toBeNull();
    s = act(s, P(1), { type: 'endTurn' });
    reject(s, P(2), { type: 'trade', partner: P(3), uid: uid(s, P(2), 'bribe') }, 'Взятку');
  });

  it('решение 3.8а: Взятка из колоды приходит неактивной', () => {
    const s = scenario({ players: [{ hand: ['lock'] }, { hand: ['rum'] }, { hand: ['net'] }, { hand: ['hammer'] }], deck: ['bribe', 'dagger'] });
    // У p0 только Замок → он сразу берёт карту. Неактивная Взятка — обычная карта, больше не берёт.
    expect(hand(s, P(0))).toEqual(['bribe', 'lock']);
    expect(s.bribe).toBeNull();
  });

  it('подкупленный обязан поддержать подкупившего; после оплаченной стычки Взятка — обычная карта', () => {
    let s = giveBribe();
    // Ход p1: атакует p0 (подкупившего). p2 обязан встать за защиту.
    s = declareAttack(s, P(1), P(0));
    expect(s.prompt?.players).toEqual([P(2)]);
    expect((s.prompt!.private[P(2)] as any).sides).toEqual(['def']);
    s = act(s, P(2), { type: 'support', side: 'def' });
    s = act(s, P(3), { type: 'support', side: 'none' });
    s = okAll(okAll(s));
    s = act(s, P(0), { type: 'choose', value: 'info' });
    s = okAll(s);
    expect(s.bribe).toBeNull();
    // Решение 3.8в: при следующей передаче подкупает снова.
    s = act(s, P(1), { type: 'endTurn' });
    s = act(s, P(2), { type: 'trade', partner: P(3), uid: uid(s, P(2), 'bribe') });
    s = act(s, P(3), { type: 'respond', uids: [uid(s, P(3), 'hammer')] });
    s = okAll(s);
    expect(s.bribe).toEqual({ briber: P(2), bribed: P(3) });
  });

  it('решение 3.8б: подкупленный атакует подкупившего — обязательство не выполнено', () => {
    let s = giveBribe();
    s = act(s, P(1), { type: 'endTurn' });
    s = attack(s, P(2), P(0));
    s = okAll(okAll(s));
    while (s.prompt?.kind !== 'turn') {
      const w = s.prompt!.players[0];
      s = s.prompt!.kind === 'window' || s.prompt!.kind === 'tieClairvoyant' ? act(s, w, { type: 'ok' }) : act(s, w, { type: 'choose', value: s.prompt!.kind === 'winnerChoice' ? 'info' : false });
    }
    expect(s.bribe).toEqual({ briber: P(0), bribed: P(2) });
  });

  it('подкупленный не может вредить стороне подкупившего (Сети, Знаток ядов)', () => {
    let s = scenario({
      players: [{ hand: ['dagger'] }, { hand: ['rum'] }, { hand: ['whip'] }, { hand: ['throwing_knives'] }, { hand: ['bribe', 'net'], prof: 'poison_mixer' }],
    });
    s.bribe = { briber: P(1), bribed: P(4) };
    s = attack(s, P(0), P(1), { [P(2)]: 'def', [P(3)]: 'att', [P(4)]: 'def' });
    const o = (s.prompt!.private[P(4)] as any).options as any[];
    expect(o.find((x) => x.id === 'net').targets).toEqual([P(3)]);
    reject(s, P(4), { type: 'playProfession', params: { winner: 'att' } }, 'Подкупленный');
    s = act(s, P(4), { type: 'playProfession', params: { winner: 'def' } });
    expect(s.prompt?.kind).toBe('window');
  });

  it('Вор не может украсть действующую Взятку', () => {
    let s = giveBribe();
    // p2 держит Взятку и whip. Вор у p1.
    s.players[1].profession = { id: 'thief', revealed: false, used: false };
    s.professionDeck = s.professionDeck.filter((x) => x !== 'thief');
    const before = hand(s, P(2));
    for (let i = 0; i < 5; i++) {
      let t = act(s, P(1), { type: 'playProfession', params: { target: P(2) } });
      t = okAll(t);
      // У p2 только Взятка и Хлыст: Вор всегда берёт Хлыст, p2 остаётся с одной Взяткой и сразу берёт карту.
      expect(hand(t, P(1))).toContain('whip');
      expect(hand(t, P(2))).toContain('bribe');
      expect(hand(t, P(2))).not.toContain('whip');
      expect(hand(t, P(2)).length).toBe(2);
      void before;
      s.rng += 17;
    }
  });

  it('Вор, укравший неактивную Взятку, считается подкупленным', () => {
    let s = scenario({ players: [{ hand: ['net'], prof: 'thief' }, { hand: ['bribe'] }, { hand: ['rum'] }, { hand: ['hammer'] }], deck: ['dagger'] });
    s = act(s, P(0), { type: 'playProfession', params: { target: P(1) } });
    s = okAll(s);
    expect(s.bribe).toEqual({ briber: P(1), bribed: P(0) });
    expect(lastLog(s, 'emptyHandDraw')).toMatchObject({ player: P(1) });
  });

  it('решение 6.4: по таймауту поддержки подкупленный встаёт за подкупившего', () => {
    let s = giveBribe();
    s = declareAttack(s, P(1), P(0));
    s = applyTimeout(s);
    expect(lastLog(s, 'support')).toMatchObject({ player: P(2), side: 'def' });
  });
});

describe('Ход', () => {
  it('решение 3.6: профессии «в свой ход» — в начале или в конце, не после первого действия Магистра', () => {
    let s = scenario({ players: [{ hand: ['net', 'dagger'], prof: 'spy' }, { hand: ['rum'] }, { hand: ['whip'] }], magister: 0, table: 'A' });
    s.players[0].affiliation = 'A';
    expect((s.prompt!.private[P(0)] as any).canPlayProfession).toBe(true);
    s = act(s, P(0), { type: 'pass' });
    expect((s.prompt!.private[P(0)] as any).step).toBe('action');
    expect((s.prompt!.private[P(0)] as any).canPlayProfession).toBe(false);
    s = declareAttack(s, P(0), P(1));
    while (s.prompt?.kind !== 'turn') {
      const w = s.prompt!.players[0];
      s = s.prompt!.kind === 'window' ? act(s, w, { type: 'ok' }) : s.prompt!.kind === 'support' ? act(s, w, { type: 'support', side: 'none' }) : act(s, w, { type: 'choose', value: 'info' });
    }
    expect((s.prompt!.private[P(0)] as any).step).toBe('end');
    expect((s.prompt!.private[P(0)] as any).canPlayProfession).toBe(true);
  });

  it('решение 8.2: делать нечего — ход заканчивается сам', () => {
    // 4 игрока: карты принадлежности на столе нет, Магистра не объявить; профессия не «в свой ход».
    let s = scenario({ players: [{ hand: ['net'], prof: 'grand_master' }, { hand: ['rum'] }, { hand: ['whip'] }, { hand: ['hammer'] }] });
    s = act(s, P(0), { type: 'pass' });
    expect(s.currentPlayer).toBe(P(1));
    expect(lastLog(s, 'turnEnd')).toMatchObject({ player: P(0) });
  });

  it('решение 8.2: есть профессия конца хода — ход ждёт игрока', () => {
    let s = scenario({ players: [{ hand: ['net'], prof: 'spy' }, { hand: ['rum'] }, { hand: ['whip'] }, { hand: ['hammer'] }] });
    s = act(s, P(0), { type: 'pass' });
    expect(s.currentPlayer).toBe(P(0));
    expect((s.prompt!.private[P(0)] as any).step).toBe('end');
  });

  it('Магистр делает два разных действия', () => {
    let s = scenario({ players: [{ hand: ['net', 'dagger'] }, { hand: ['rum'] }, { hand: ['whip'] }], magister: 0, table: 'A' });
    s = act(s, P(0), { type: 'pass' });
    expect((s.prompt!.private[P(0)] as any).mainActions).not.toContain('pass');
    reject(s, P(0), { type: 'pass' });
  });

  it('решение 6.4: таймаут хода — пропуск, ход переходит дальше', () => {
    let s = scenario({ players: [{ hand: ['net'] }, { hand: ['rum'] }, { hand: ['whip'] }, { hand: ['hammer'] }] });
    s = applyTimeout(s);
    expect(s.currentPlayer).toBe(P(1));
  });

  it('Молот: уничтожает предмет, после него только пропуск', () => {
    let s = scenario({ players: [{ hand: ['hammer', 'lock', 'net'] }, { hand: ['rum'] }, { hand: ['whip'] }], magister: 0, table: 'A' });
    s = act(s, P(0), { type: 'hammer', uid: uid(s, P(0), 'lock') });
    expect(hand(s, P(0))).toEqual(['net']);
    expect(s.removedCards.map((c) => c.id).sort()).toEqual(['hammer', 'lock']);
    expect(priv(s, P(0), 'hammerDestroyed')).toMatchObject({ card: 'lock' });
    expect(JSON.stringify(lastLog(s, 'hammer'))).not.toContain('lock');
    expect((s.prompt!.private[P(0)] as any).mainActions).toEqual(['pass']);
  });

  it('Молот на столе: все видят, кто сыграл, но не уничтоженный предмет', () => {
    let s = scenario({ players: [{ hand: ['hammer', 'lock', 'net'] }, { hand: ['rum'] }, { hand: ['whip'] }], magister: 0, table: 'A' });
    expect(getPlayerView(s, P(1)).hammer).toBeNull();
    s = act(s, P(0), { type: 'hammer', uid: uid(s, P(0), 'lock') });
    for (const v of [getPlayerView(s, P(1)), getPlayerView(s, P(2))]) {
      expect(v.hammer).toBe(P(0));
      expect(JSON.stringify(v)).not.toContain('lock');
    }
    expect(getPlayerView(s, P(0)).hammer).toBe(P(0));
  });

  it('Парламентёр: атаки запрещены до начала следующего хода сыгравшего', () => {
    let s = scenario({ players: [{ hand: ['net'], prof: 'parliamentarian' }, { hand: ['rum'] }, { hand: ['whip'] }] });
    s = okAll(act(s, P(0), { type: 'playProfession' }));
    s = act(s, P(0), { type: 'endTurn' });
    reject(s, P(1), { type: 'attack', target: P(2) });
    s = act(s, P(1), { type: 'endTurn' });
    s = act(s, P(2), { type: 'endTurn' });
    expect((s.prompt!.private[P(0)] as any).mainActions).toContain('attack');
  });
});

describe('Рука (спецификация 7)', () => {
  it('лишние карты сразу отдаются игроку с наименьшим числом карт; Замок отдать нельзя', () => {
    let s = scenario({ players: [{ hand: ['lock', 'net', 'dagger', 'gloves', 'whip'] }, { hand: ['rum', 'bag_a'] }, { hand: ['hammer'] }, { hand: ['victory_a', 'victory_b', 'monocle', 'tome'] }, { hand: ['coat'] }, { hand: ['chaplet', 'brick'] }, { hand: ['casket', 'will', 'mirror'] }, { hand: ['sextant', 'compass'] }] });
    // 8 игроков: предел 5. Дадим p0 шестую карту обменом.
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'net') });
    s = act(s, P(1), { type: 'respond', uids: [uid(s, P(1), 'rum')] });
    s = okAll(s);
    expect(s.prompt?.kind).toBe('turn');
    s = act(s, P(0), { type: 'endTurn' });
    // У p1 теперь bag_a + net = 2. Пусть p1 даст p0 ещё карту.
    s = act(s, P(1), { type: 'trade', partner: P(0), uid: uid(s, P(1), 'net') });
    s = act(s, P(0), { type: 'respond', uids: [uid(s, P(0), 'rum')] });
    s = okAll(s);
    expect(pl(s, P(0)).hand.length).toBe(5);
  });

  it('предел руки: при превышении — запрос, по таймауту — случайно (решение 6.4)', () => {
    let s = scenario({ players: [{ hand: ['lock', 'bag_a', 'dagger', 'gloves', 'whip'] }, { hand: ['rum', 'net'] }, { hand: ['hammer'] }, { hand: ['victory_a'] }, { hand: ['coat'] }, { hand: ['chaplet'] }, { hand: ['casket'] }, { hand: ['sextant'] }], deck: ['monocle'] });
    s = act(s, P(0), { type: 'trade', partner: P(1), uid: uid(s, P(0), 'bag_a') });
    s = act(s, P(1), { type: 'respond', uids: [uid(s, P(1), 'rum')] });
    s = okAll(s);
    s = act(s, P(0), { type: 'choose', value: { use: true } }); // Сумка: берём карту → 6 карт
    expect(s.prompt?.kind).toBe('handLimit');
    const pr = s.prompt!.private[P(0)] as any;
    expect(pr.cards).not.toContain(uid(s, P(0), 'lock'));
    expect(pr.targets.length).toBeGreaterThan(0);
    s = applyTimeout(s);
    expect(pl(s, P(0)).hand.length).toBe(5);
  });

  it('пустая рука или только Замок/Завещание/действующая Взятка — сразу берёт карту; пустая колода — ничего (решение 3.9)', () => {
    const s = scenario({ players: [{ hand: ['will'] }, { hand: ['rum'] }, { hand: ['net'] }], deck: ['dagger'], deckExact: true });
    expect(hand(s, P(0))).toEqual(['dagger', 'will']);
    const t = scenario({ players: [{ hand: [] }, { hand: ['rum'] }, { hand: ['net'] }], deck: [], deckExact: true });
    expect(hand(t, P(0))).toEqual([]);
    expect(t.prompt?.kind).toBe('turn');
  });
});

describe('Объявление победы (спецификация 9, решения 5.x)', () => {
  const four = (hands: string[][], affs = ['A', 'B', 'A', 'B'] as ('A' | 'B')[], extra: any = {}) =>
    scenario({ players: hands.map((h, i) => ({ hand: h, aff: affs[i] })), ...extra });

  it('верное объявление: все союзники и 3 предмета — победа организации', () => {
    let s = four([['victory_a', 'victory_a'], ['rum'], ['victory_a'], ['net']]);
    s = act(s, P(0), { type: 'declare', allies: [P(2)], items: [{ holder: P(0) }, { holder: P(0) }, { holder: P(2) }] });
    expect(s.result).toMatchObject({ winner: 'A', reason: 'declared' });
    const v = getPlayerView(s, P(1));
    expect(v.players.every((p) => p.affiliation && p.hand)).toBe(true);
  });

  it('лишний союзник или неверный держатель — победа другой организации', () => {
    const s = four([['victory_a', 'victory_a'], ['rum'], ['victory_a'], ['net']]);
    expect(act(s, P(0), { type: 'declare', allies: [P(2), P(1)], items: [{ holder: P(0) }, { holder: P(0) }, { holder: P(2) }] }).result).toMatchObject({ winner: 'B', reason: 'wrongAllies' });
    expect(act(s, P(0), { type: 'declare', allies: [P(2)], items: [{ holder: P(0) }, { holder: P(2) }, { holder: P(2) }] }).result).toMatchObject({ winner: 'B', reason: 'wrongItems' });
  });

  it('решение 5.1: без своего предмета или с Чёрной жемчужиной — автоматический проигрыш', () => {
    const s = four([['victory_b', 'net'], ['rum'], ['victory_a', 'victory_a', 'victory_a'], ['dagger']]);
    // Решение 8.4: без своего предмета кнопки «Победа» нет, движок не принимает объявление.
    expect((s.prompt!.private[P(0)] as any).mainActions).not.toContain('declare');
    reject(s, P(0), { type: 'declare', allies: [P(2)], items: [{ holder: P(2) }, { holder: P(2) }, { holder: P(2) }] });
    const t = four([['victory_a', 'black_pearl'], ['rum'], ['victory_a', 'victory_a'], ['dagger']]);
    expect(act(t, P(0), { type: 'declare', allies: [P(2)], items: [{ holder: P(0) }, { holder: P(2) }, { holder: P(2) }] }).result).toMatchObject({ winner: 'B', reason: 'blackPearl' });
  });

  it('решение 5.2: предмет, «съеденный» Коррозией, не считается', () => {
    const s = four([['victory_a', 'victory_a', 'corrosion'], ['rum'], ['victory_a'], ['net']]);
    expect(victoryCount(s, P(0), 'A')).toBe(1);
    expect(act(s, P(0), { type: 'declare', allies: [P(2)], items: [{ holder: P(0) }, { holder: P(0) }, { holder: P(2) }] }).result?.winner).toBe('B');
  });

  it('решение 3.2/3.3: Сумка — победный предмет только при пустой колоде', () => {
    const full = four([['victory_a', 'bag_a'], ['rum'], ['victory_a'], ['net']], undefined, { deck: ['dagger'] });
    expect(victoryCount(full, P(0), 'A')).toBe(1);
    const empty = four([['victory_a', 'bag_a'], ['rum'], ['victory_a'], ['net']], undefined, { deck: [], deckExact: true });
    expect(victoryCount(empty, P(0), 'A')).toBe(2);
    const w = act(empty, P(0), { type: 'declare', allies: [P(2)], items: [{ holder: P(0) }, { holder: P(0) }, { holder: P(2) }] });
    expect(w.result?.winner).toBe('A');
  });

  it('решение 5.4: меньшинство побеждает с 2 предметами; большинство с 2 — проигрывает', () => {
    // 3 игрока: A у p0, B у p1 и p2, на столе A → A в меньшинстве.
    const s = scenario({ players: [{ hand: ['victory_a', 'victory_a'], aff: 'A' }, { hand: ['victory_b', 'victory_b'], aff: 'B' }, { hand: ['net'], aff: 'B' }], table: 'A' });
    expect(act(s, P(0), { type: 'declare', allies: [], items: [{ holder: P(0) }, { holder: P(0) }] }).result?.winner).toBe('A');
    expect(act(s, P(0), { type: 'declare', allies: [], items: [{ holder: P(0) }, { holder: P(0) }, { holder: P(0) }] }).result?.winner).toBe('B');
    const t = scenario({ players: [{ hand: ['rum'], aff: 'A' }, { hand: ['victory_b', 'victory_b'], aff: 'B' }, { hand: ['net'], aff: 'B' }], table: 'A', current: 1 });
    expect(act(t, P(1), { type: 'declare', allies: [P(2)], items: [{ holder: P(1) }, { holder: P(1) }] }).result?.winner).toBe('A');
  });

  it('решение 5.3: Магистр — объявление не тратит действие, два действия уже в этом ходу', () => {
    let s = scenario({ players: [{ hand: ['net', 'dagger'], aff: 'A' }, { hand: ['rum'], aff: 'B' }, { hand: ['whip'], aff: 'B' }], table: 'A' });
    s = act(s, P(0), { type: 'magister' });
    expect(s.magister).toBe(P(0));
    expect(s.table.revealed).toBe(true);
    expect((s.prompt!.private[P(0)] as any).actionsLeft).toBe(2);
    expect(getPlayerView(s, P(1)).table).toEqual({ hasCard: true, revealed: true, org: 'A' });
  });

  it('Магистр: карта на столе не совпала — организация объявившего проигрывает', () => {
    const s = scenario({ players: [{ hand: ['net'], aff: 'A' }, { hand: ['rum'], aff: 'A' }, { hand: ['whip'], aff: 'B' }], table: 'B' });
    expect(act(s, P(0), { type: 'magister' }).result).toMatchObject({ winner: 'B', reason: 'magisterFailed' });
  });

  it('решение 5.5: Стратег меняется принадлежностями; статус Магистра переходит к партнёру', () => {
    let s = scenario({ players: [{ hand: ['net'], aff: 'A', prof: 'strategist' }, { hand: ['rum'], aff: 'B' }, { hand: ['whip'], aff: 'B' }], table: 'A', magister: 0 });
    s = okAll(act(s, P(0), { type: 'playProfession', params: { target: P(1) } }));
    expect(pl(s, P(0)).affiliation).toBe('B');
    expect(pl(s, P(1)).affiliation).toBe('A');
    expect(s.magister).toBe(P(1));
  });

  it('решение 5.5: Философ перераздаёт принадлежности, Магистра больше нет, Философ остаётся открытым', () => {
    let s = scenario({ players: [{ hand: ['net'], prof: 'philosopher' }, { hand: ['rum'] }, { hand: ['whip'] }], table: 'A', magister: 1 });
    s.table.revealed = true;
    s = okAll(act(s, P(0), { type: 'playProfession' }));
    expect(s.magister).toBeNull();
    expect(s.table.revealed).toBe(false);
    expect(pl(s, P(0)).profession).toMatchObject({ id: 'philosopher', revealed: true, used: true });
    // Философ после Талмуда остаётся открытым.
  });
});

describe('Профессии своего хода', () => {
  it('Шпион: цель и вид проверки в общем журнале, результат — только Шпиону', () => {
    let s = scenario({ players: [{ hand: ['net'], prof: 'spy' }, { hand: ['rum', 'dagger'] }, { hand: ['whip'] }] });
    s = okAll(act(s, P(0), { type: 'playProfession', params: { target: P(1), kind: 'hand' } }));
    expect(lastLog(s, 'profession')).toMatchObject({ profession: 'spy', target: P(1), kind: 'hand' });
    expect(priv(s, P(0), 'sawHand')).toMatchObject({ player: P(1), cards: ['rum', 'dagger'] });
  });

  it('Ром отменяет Шпиона', () => {
    let s = scenario({ players: [{ hand: ['net'], prof: 'spy' }, { hand: ['rum', 'dagger'] }, { hand: ['whip'] }] });
    s = act(s, P(0), { type: 'playProfession', params: { target: P(1), kind: 'hand' } });
    s = act(s, P(1), { type: 'playItem', uid: uid(s, P(1), 'rum') });
    expect(priv(s, P(0), 'sawHand')).toBeUndefined();
    expect(pl(s, P(0)).profession.used).toBe(true);
    expect(s.deck.some((c) => c.id === 'rum')).toBe(true);
  });

  it('Безработный: из 3 верхних профессий оставляет одну', () => {
    let s = scenario({ players: [{ hand: ['net'], prof: 'unemployed' }, { hand: ['rum'] }, { hand: ['whip'] }], profDeck: ['doctor', 'thug', 'priest'] });
    s = okAll(act(s, P(0), { type: 'playProfession' }));
    expect((s.prompt!.private[P(0)] as any).options).toEqual(['doctor', 'thug', 'priest']);
    s = act(s, P(0), { type: 'choose', value: 'thug' });
    expect(pl(s, P(0)).profession).toEqual({ id: 'thug', revealed: false, used: false });
    expect(s.professionDiscard).toEqual(['doctor', 'priest', 'unemployed']);
    expect(s.professionDeck).not.toContain('unemployed');
  });

  it('Бюрократ меняет профессию другому игроку', () => {
    let s = scenario({ players: [{ hand: ['net'], prof: 'bureaucrat' }, { hand: ['rum'], prof: 'thug' }, { hand: ['whip'] }], profDeck: ['doctor'] });
    reject(s, P(0), { type: 'playProfession', params: { target: P(0) } });
    s = okAll(act(s, P(0), { type: 'playProfession', params: { target: P(1) } }));
    expect(pl(s, P(1)).profession.id).toBe('doctor');
  });

  it('Провидец кладёт две выбранные карты на верх колоды', () => {
    let s = scenario({ players: [{ hand: ['net'], prof: 'clairvoyant' }, { hand: ['rum'] }, { hand: ['whip'] }], deck: ['dagger', 'gloves', 'victory_a', 'victory_b'], deckExact: true });
    s = okAll(act(s, P(0), { type: 'playProfession' }));
    const deck = (s.prompt!.private[P(0)] as any).deck as { uid: string; id: string }[];
    const u = (id: string) => deck.find((c) => c.id === id)!.uid;
    s = act(s, P(0), { type: 'choose', value: [u('victory_b'), u('victory_a')] });
    expect(s.deck.slice(0, 2).map((c) => c.id)).toEqual(['victory_b', 'victory_a']);
  });

  it('Революционер: все отдают по предмету, полученную Взятку оставляет себе', () => {
    let s = scenario({ players: [{ hand: ['net', 'dagger'], prof: 'revolutionary' }, { hand: ['rum', 'gloves'] }, { hand: ['whip', 'bribe'] }] });
    s = okAll(act(s, P(0), { type: 'playProfession' }));
    s = act(s, P(0), { type: 'choose', value: uid(s, P(0), 'net') });
    s = act(s, P(1), { type: 'choose', value: uid(s, P(1), 'rum') });
    s = act(s, P(2), { type: 'choose', value: uid(s, P(2), 'bribe') });
    expect(s.prompt?.kind).toBe('revolutionDistribute');
    expect(s.bribe).toEqual({ briber: P(2), bribed: P(0) });
    const pr = s.prompt!.private[P(0)] as any;
    const id = (x: string) => pr.pool.find((u: string) => s.players[0].hand.find((c) => c.uid === u)?.id === x);
    reject(s, P(0), { type: 'choose', value: { [id('bribe')]: P(2), [id('net')]: P(0), [id('rum')]: P(1) } });
    // Решение 8.9: каждый, включая Революционера, получает ровно одну карту.
    reject(s, P(0), { type: 'choose', value: { [id('bribe')]: P(0), [id('net')]: P(0), [id('rum')]: P(2) } });
    s = act(s, P(0), { type: 'choose', value: { [id('bribe')]: P(0), [id('net')]: P(2), [id('rum')]: P(1) } });
    expect(hand(s, P(0))).toEqual(['bribe', 'dagger']);
    expect(hand(s, P(2))).toEqual(['net', 'whip']);
  });

  it('решение 8.9: Революционер раздаёт по одной карте всем, включая себя; по таймауту всё возвращается', () => {
    let s = scenario({ players: [{ hand: ['net', 'dagger'], prof: 'revolutionary' }, { hand: ['rum', 'gloves'] }, { hand: ['whip', 'coat'] }] });
    s = okAll(act(s, P(0), { type: 'playProfession' }));
    s = act(s, P(0), { type: 'choose', value: uid(s, P(0), 'net') });
    s = act(s, P(1), { type: 'choose', value: uid(s, P(1), 'rum') });
    s = act(s, P(2), { type: 'choose', value: uid(s, P(2), 'whip') });
    const pr = s.prompt!.private[P(0)] as any;
    const id = (x: string) => pr.pool.find((u: string) => s.players[0].hand.find((c) => c.uid === u)?.id === x);
    // Себе две карты оставить нельзя.
    reject(s, P(0), { type: 'choose', value: { [id('net')]: P(0), [id('rum')]: P(0), [id('whip')]: P(1) } });
    s = act(s, P(0), { type: 'choose', value: { [id('net')]: P(1), [id('rum')]: P(2), [id('whip')]: P(0) } });
    expect(hand(s, P(0))).toEqual(['dagger', 'whip']);
    expect(hand(s, P(1))).toEqual(['gloves', 'net']);
    expect(hand(s, P(2))).toEqual(['coat', 'rum']);
  });
});
