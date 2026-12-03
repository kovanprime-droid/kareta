// Отладочный режим: заданная раздача только по секретному ключу сервера.
import { describe, expect, it } from 'vitest';
import { Table } from '../src/table.ts';

function table(debugKey?: string) {
  const t = new Table({ now: () => 0, setTimer: () => 0, clearTimer: () => {}, debugKey });
  for (const n of ['Аня', 'Боря', 'Вера', 'Гоша']) t.join(n, n + '-key');
  return t;
}
const rig = { players: { p1: { profession: 'revolutionary', hand: ['mirror', 'weather_vane'] }, p3: { affiliation: 'B' as const } } };

describe('отладочный режим', () => {
  it('без DEBUG_KEY на сервере отладочная партия не начинается', () => {
    const t = table();
    expect(t.start('p1', false, { key: '', rig })).toMatch(/выключен/);
    expect(t.start('p1', false, { key: 'что угодно', rig })).toMatch(/выключен/);
    expect(t.state).toBeNull();
  });

  it('с неверным ключом не начинается', () => {
    const t = table('секрет');
    expect(t.start('p1', false, { key: 'не тот', rig })).toMatch(/Неверный ключ/);
    expect(t.checkDebugKey('не тот')).toMatch(/Неверный ключ/);
    expect(t.state).toBeNull();
  });

  it('с верным ключом раздаёт по заказу, места как в лобби, первый ход задан', () => {
    const t = table('секрет');
    expect(t.checkDebugKey('секрет')).toBeNull();
    expect(t.start('p1', false, { key: 'секрет', rig, firstPlayer: 'p3' })).toBeNull();
    const s = t.state!;
    expect(s.players.map((p) => p.name)).toEqual(['Аня', 'Боря', 'Вера', 'Гоша']);
    expect(s.players[0].profession.id).toBe('revolutionary');
    expect(s.players[0].hand.map((c) => c.id).sort()).toEqual(['mirror', 'weather_vane']);
    expect(s.players[2].affiliation).toBe('B');
    expect(s.currentPlayer).toBe('p3');
    // Все за столом видят, что партия отладочная; чужие руки и принадлежности по-прежнему скрыты.
    const v = t.viewFor('p2');
    expect(v.debug).toBe(true);
    const json = JSON.stringify(v);
    expect(json).not.toContain('weather_vane');
    expect(json).not.toContain('revolutionary');
    expect(v.game!.players.every((p) => !('affiliation' in p) && !('hand' in p))).toBe(true);
  });

  it('только хозяин стола; ошибка раздачи возвращается текстом', () => {
    const t = table('секрет');
    expect(t.start('p2', false, { key: 'секрет', rig })).toMatch(/хозяин/);
    expect(t.start('p1', false, { key: 'секрет', rig: { players: { p1: { hand: ['mirror', 'mirror'] } } } })).toMatch(
      /больше раз/,
    );
    expect(t.state).toBeNull();
  });

  it('обычная партия — без пометки отладки', () => {
    const t = table('секрет');
    expect(t.start('p1', false)).toBeNull();
    expect(t.viewFor('p1').debug).toBe(false);
  });
});
