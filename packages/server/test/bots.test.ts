import { describe, expect, it } from 'vitest';
import { abandonGame, applyAction, applyTimeout } from '@kareta/engine';
import type { GameState } from '@kareta/engine';
import { Table } from '../src/table.ts';
import type { GameRecord } from '../src/table.ts';

/** Воспроизвести партию по записи. */
function replay(rec: GameRecord): GameState {
  let s = rec.initial;
  for (const x of rec.actions) {
    if ('p' in x) {
      const r = applyAction(s, x.p, x.a);
      if (!r.ok) throw new Error(r.error);
      s = r.state;
    } else if ('timeout' in x) s = applyTimeout(s);
    else s = abandonGame(s, x.abandon);
  }
  return s;
}

function fakeClock() {
  let now = 1000;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let seq = 0;
  return {
    hooks: {
      now: () => now,
      setTimer: (fn: () => void, ms: number) => {
        const t = { at: now + ms, fn, id: ++seq };
        timers.push(t);
        return t.id;
      },
      clearTimer: (h: unknown) => {
        const i = timers.findIndex((t) => t.id === h);
        if (i >= 0) timers.splice(i, 1);
      },
      botDelay: () => 10,
    },
    advance(ms: number) {
      now += ms;
      for (const t of [...timers].sort((a, b) => a.at - b.at)) {
        if (t.at <= now && timers.includes(t)) {
          timers.splice(timers.indexOf(t), 1);
          t.fn();
        }
      }
    },
  };
}

describe('боты за столом', () => {
  it('хозяин добавляет и убирает ботов в лобби; другие не могут', () => {
    const c = fakeClock();
    const t = new Table(c.hooks);
    t.join('Аня', 'a');
    t.join('Боря', 'b');
    expect(t.addBot(t.seats[1].id)).toMatch(/хозяин/);
    expect(t.addBot(t.host!)).toBeNull();
    expect(t.addBot(t.host!)).toBeNull();
    expect(t.seats.map((s) => s.name)).toEqual(['Аня', 'Боря', 'Альфа Бот', 'Бета Бот']);
    expect(t.viewFor(t.host!).seats[2].bot).toBe(true);
    expect(t.removeBot(t.seats[1].id, t.seats[2].id)).toMatch(/хозяин/);
    expect(t.removeBot(t.host!, t.seats[1].id)).toMatch(/Нет такого бота/);
    expect(t.removeBot(t.host!, t.seats[2].id)).toBeNull();
    expect(t.seats.map((s) => s.name)).toEqual(['Аня', 'Боря', 'Бета Бот']);
    // Ник бота занят.
    expect(t.join('Бета Бот', 'x')).toMatchObject({ ok: false });
    for (let i = 0; i < 5; i++) t.addBot(t.host!);
    expect(t.seats).toHaveLength(8);
    expect(t.addBot(t.host!)).toMatch(/8/);
  });

  it('хозяин уходит — хозяином становится человек, а не бот', () => {
    const c = fakeClock();
    const t = new Table(c.hooks);
    t.join('Аня', 'a');
    t.addBot(t.host!);
    t.join('Боря', 'b');
    t.disconnect(t.seats[0].id);
    expect(t.seats.find((s) => s.id === t.host)?.name).toBe('Боря');
  });

  it('партия человека с ботами идёт: боты ходят сами, человек — по таймауту', () => {
    const c = fakeClock();
    const t = new Table(c.hooks);
    t.join('Аня', 'a');
    for (let i = 0; i < 4; i++) t.addBot(t.host!);
    t.setTimers(t.host!, { turn: 5, tradeResponse: 5, support: 5, reaction: 5, choice: 5 });
    expect(t.start(t.host!, true)).toBeNull();
    let ticks = 0;
    while (t.state!.status === 'playing' && ticks < 200000) {
      c.advance(20);
      ticks++;
    }
    // Партия может затянуться (команды держат чужие предметы), но боты должны играть: атаки, обмены, ходы.
    const types = new Set(t.state!.log.map((e) => e.type));
    // Раздача случайная: сильные боты иногда объявляют победу раньше 50-го хода — это честная партия.
    if (t.state!.status === 'finished') {
      expect(t.state!.result?.reason).toBe('declared');
      expect(t.state!.turnNumber).toBeGreaterThan(10);
    } else expect(t.state!.turnNumber).toBeGreaterThan(50);
    expect(types.has('attack') && types.has('tradeDone')).toBe(true);
  }, 120_000);

  it('запись партии людей: сохраняется в конце и по ней партия воспроизводится до того же итога', () => {
    const c = fakeClock();
    const saved: GameRecord[] = [];
    const t = new Table({ ...c.hooks, saveRecord: (r) => saved.push(r) });
    for (const n of ['Аня', 'Боря', 'Вова', 'Гена']) t.join(n, n);
    t.setTimers(t.host!, { turn: 5, tradeResponse: 5, support: 5, reaction: 5, choice: 5 });
    t.start(t.host!, true);
    // Люди ходят как придётся: часть ходов — атаки и обмены, остальное — по таймауту.
    let ticks = 0;
    while (t.state!.status === 'playing' && ticks < 3000) {
      const s = t.state!;
      const pr = s.prompt!;
      const pid = pr.players[0];
      const priv: any = pr.private[pid] ?? {};
      if (pr.kind === 'turn' && priv.mainActions?.includes('attack') && ticks % 3 === 0) {
        const target = s.players.find((p) => p.id !== pid)!.id;
        t.act(pid, { type: 'attack', target });
      } else c.advance(5000);
      ticks++;
    }
    t.dispose(); // стол закрылся посреди партии — запись всё равно сохраняется
    expect(saved).toHaveLength(1);
    const rec = saved[0];
    expect(rec.seats.every((s) => !s.bot)).toBe(true);
    expect(rec.creator).toBe('Аня');
    expect(rec.actions.some((x) => 'p' in x)).toBe(true);
    expect(rec.actions.some((x) => 'timeout' in x)).toBe(true);
    const s = replay(JSON.parse(JSON.stringify(rec)));
    expect(s.log).toEqual(rec.final!.log);
    expect(s.status).toBe(rec.final!.status);
  }, 120_000);

  it('партия с ботами тоже записывается, ходы ботов помечены и воспроизводятся', () => {
    const c = fakeClock();
    const saved: GameRecord[] = [];
    const t = new Table({ ...c.hooks, saveRecord: (r) => saved.push(r) });
    t.join('Аня', 'a');
    t.join('Боря', 'b');
    t.addBot(t.host!);
    t.start(t.host!, true);
    for (let i = 0; i < 200; i++) c.advance(1000);
    t.dispose();
    expect(saved).toHaveLength(1);
    const rec = saved[0];
    expect(rec.seats.filter((s) => s.bot)).toHaveLength(1);
    expect(rec.actions.some((x) => 'bot' in x && x.bot)).toBe(true);
    const s = replay(JSON.parse(JSON.stringify(rec)));
    expect(s.log).toEqual(rec.final!.log);
  });
});
