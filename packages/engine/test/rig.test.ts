import { describe, expect, it } from 'vitest';
import { createGame } from '../src/setup';
import type { Rig } from '../src/setup';

const ids = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));
const rigged = (n: number, rig: Rig, seed = 1) => createGame({ players: ids(n), seed, shuffleSeats: false, rig });
const total = (s: ReturnType<typeof createGame>) =>
  s.players.reduce((a, p) => a + p.hand.length, 0) + s.deck.length + s.removedCards.length;

describe('Отладочная раздача', () => {
  it('заданные профессии, принадлежности и карты попадают к нужным игрокам', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const s = rigged(
        5,
        {
          players: {
            p0: { profession: 'revolutionary', affiliation: 'A', hand: ['mirror', 'weather_vane'] },
            p2: { affiliation: 'A', hand: ['bag_b'] },
            p4: { profession: 'spy' },
          },
          tableOrg: 'B',
          deckTop: ['dagger', 'monocle'],
        },
        seed,
      );
      const p = Object.fromEntries(s.players.map((x) => [x.id, x]));
      expect(p.p0.profession.id).toBe('revolutionary');
      expect(p.p4.profession.id).toBe('spy');
      expect(p.p0.affiliation).toBe('A');
      expect(p.p2.affiliation).toBe('A');
      expect(s.table.org).toBe('B');
      // Принадлежностей по-прежнему поровну.
      const affs = s.players.map((x) => x.affiliation).concat([s.table.org!]);
      expect(affs.filter((a) => a === 'A').length).toBe(3);
      expect(p.p0.hand.map((c) => c.id).sort()).toEqual(['mirror', 'weather_vane']);
      expect(p.p2.hand.map((c) => c.id)).toContain('bag_b');
      // Две карты у каждого (бывает и третья: её мог сразу добрать эффект начала хода).
      expect(s.players.every((x) => x.hand.length >= 2)).toBe(true);
      // Незаданная Сумка А роздана кому-то из остальных.
      expect(s.players.flatMap((x) => x.hand.map((c) => c.id))).toContain('bag_a');
      expect(total(s)).toBe(36);
      expect(new Set(s.players.map((x) => x.profession.id)).size).toBe(5);
      expect(s.professionDeck).not.toContain('revolutionary');
    }
  });

  it('сверху колоды лежат заданные карты по порядку', () => {
    const hand = (a: string, b: string) => ({ hand: [a, b] });
    const s = rigged(4, {
      players: { p0: hand('bag_a', 'gloves'), p1: hand('bag_b', 'rum'), p2: hand('net', 'coat'), p3: hand('tome', 'brick') },
      deckTop: ['dagger', 'monocle', 'mirror'],
    });
    expect(s.deck.slice(0, 3).map((c) => c.id)).toEqual(['dagger', 'monocle', 'mirror']);
    expect(total(s)).toBe(36);
  });

  it('на руку можно дать больше двух карт; колода уменьшается на столько же', () => {
    const s = rigged(4, { players: { p1: { hand: ['victory_a', 'victory_a', 'victory_a', 'mirror'] } } });
    expect(s.players[1].hand.map((c) => c.id)).toEqual(['victory_a', 'victory_a', 'victory_a', 'mirror']);
    expect(total(s)).toBe(36);
    expect(s.players.flatMap((x) => x.hand.map((c) => c.id))).toEqual(expect.arrayContaining(['bag_a', 'bag_b']));
  });

  it('если свободных мест на руках нет, незаданные Сумки уходят в колоду', () => {
    const hand = (a: string, b: string) => ({ hand: [a, b] });
    const s = rigged(3, { players: { p0: hand('dagger', 'gloves'), p1: hand('whip', 'rum'), p2: hand('net', 'will') } });
    expect(s.deck.map((c) => c.id)).toEqual(expect.arrayContaining(['bag_a', 'bag_b']));
    expect(total(s)).toBe(36);
  });

  it('первый ход и порядок мест задаются', () => {
    const s = createGame({ players: ids(4), seed: 3, shuffleSeats: false, firstPlayer: 'p2', rig: {} });
    expect(s.players.map((p) => p.id)).toEqual(['p0', 'p1', 'p2', 'p3']);
    expect(s.currentPlayer).toBe('p2');
  });

  it.each([
    [{ players: { p0: { profession: 'spy' }, p1: { profession: 'spy' } } }, 'дважды'],
    [{ players: { p0: { profession: 'nobody' } } }, 'нет профессии'],
    [{ players: { p0: { affiliation: 'A' }, p1: { affiliation: 'A' }, p2: { affiliation: 'A' } } }, 'только 2'],
    [{ tableOrg: 'A' }, 'чётном'],
    [{ players: { p0: { hand: ['mirror', 'mirror'] } } }, 'больше раз'],
    [{ deckTop: ['nothing'] }, 'нет карты'],
    [{ players: { zz: {} } }, 'нет игрока'],
  ] as [Rig, string][])('ошибка: %j', (rig, msg) => {
    expect(() => rigged(4, rig)).toThrow(msg);
  });

  it('при 3 игроках убранные карты дать нельзя', () => {
    expect(() => rigged(3, { players: { p0: { hand: ['shackles'] } } })).toThrow('убрана');
  });

  it('без отладочной раздачи всё как раньше (тот же seed — та же раздача)', () => {
    const a = createGame({ players: ids(5), seed: 42 });
    const b = createGame({ players: ids(5), seed: 42 });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
