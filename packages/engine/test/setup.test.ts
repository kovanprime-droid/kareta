import { describe, expect, it } from 'vitest';
import { createGame } from '../src/setup';
import { getPlayerView } from '../src/view';

const game = (n: number, seed = 1) =>
  createGame({ players: Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}` })), seed });

describe('Подготовка партии (спецификация 2)', () => {
  it.each([
    [3, 12, true],
    [4, 9, false],
    [5, 8, true],
    [6, 6, false],
    [7, 6, true],
    [8, 5, false],
  ])('%i игроков: предел руки %i, карта на столе: %s', (n, limit, table) => {
    const s = game(n);
    expect(s.handLimit).toBe(limit);
    expect(s.table.org !== null).toBe(table);
    expect(s.players.every((p) => p.hand.length === 2)).toBe(true);
    // Обе Сумки всегда розданы игрокам.
    const dealt = s.players.flatMap((p) => p.hand.map((c) => c.id));
    expect(dealt).toContain('bag_a');
    expect(dealt).toContain('bag_b');
    expect(s.professionDeck.length).toBe(24 - n);
    const total = s.players.reduce((a, p) => a + p.hand.length, 0) + s.deck.length + s.removedCards.length;
    expect(total).toBe(36);
    // Принадлежностей поровну.
    const affs = s.players.map((p) => p.affiliation).concat(s.table.org ? [s.table.org] : []);
    expect(affs.filter((a) => a === 'A').length).toBe(affs.length / 2);
  });

  it('при 3 игроках убраны Чёрная жемчужина, Коррозия и Кандалы', () => {
    const s = game(3);
    expect(s.removedCards.map((c) => c.id).sort()).toEqual(['black_pearl', 'corrosion', 'shackles']);
  });

  it('одинаковый seed — одинаковая раздача, разный — разная', () => {
    expect(JSON.stringify(game(5, 42).players)).toBe(JSON.stringify(game(5, 42).players));
    expect(JSON.stringify(game(5, 42).players)).not.toBe(JSON.stringify(game(5, 43).players));
  });

  it('порядок мест можно сохранить, первый ход можно задать (решения 2.6, 2.8)', () => {
    const s = createGame({
      players: ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id })),
      seed: 5,
      shuffleSeats: false,
      firstPlayer: 'c',
    });
    expect(s.players.map((p) => p.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(s.currentPlayer).toBe('c');
    expect(s.prompt?.kind).toBe('turn');
    expect(s.config.timers).toEqual({ turn: 90, tradeResponse: 30, support: 20, reaction: 15, choice: 60 });
  });

  it('персонаж из лобби сохраняется, остальным — случайные свободные (решение 2.5)', () => {
    const s = createGame({
      players: [
        { id: 'a', name: 'a', characterId: 'char_7' },
        { id: 'b', name: 'b' },
        { id: 'c', name: 'c' },
      ],
      seed: 3,
    });
    const ids = s.players.map((p) => p.characterId);
    expect(s.players.find((p) => p.id === 'a')!.characterId).toBe('char_7');
    expect(new Set(ids).size).toBe(3);
  });

  it('игрок не видит чужие руки, принадлежности и карту на столе', () => {
    const s = game(5);
    const v = getPlayerView(s, 'p0');
    const json = JSON.stringify(v);
    for (const p of s.players.filter((x) => x.id !== 'p0')) for (const c of p.hand) expect(json, `${c.uid} ${json.slice(json.indexOf(`"${c.uid}"`) - 200, json.indexOf(`"${c.uid}"`) + 20)}`).not.toContain(`"${c.uid}"`);
    expect(v.players.every((p) => p.affiliation === undefined && p.hand === undefined)).toBe(true);
    expect(v.table).toEqual({ hasCard: true, revealed: false, org: null });
    expect(v.me!.hand.length).toBe(2);
  });
});
