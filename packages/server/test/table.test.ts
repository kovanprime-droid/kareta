import { describe, expect, it } from 'vitest';
import { Table } from '../src/table.ts';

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
    pending: () => timers.length,
  };
}

function table3() {
  const c = fakeClock();
  const t = new Table(c.hooks);
  for (const n of ['Аня', 'Боря', 'Вова']) t.join(n, n + '-key');
  return { t, c };
}

describe('стол: лобби и вход', () => {
  it('первый вошедший — хозяин, ник уникален', () => {
    const { t } = table3();
    expect(t.host).toBe(t.seats[0].id);
    expect(t.join('аня', 'other')).toMatchObject({ ok: false });
  });

  it('начать может только хозяин и только от 3 игроков', () => {
    const c = fakeClock();
    const t = new Table(c.hooks);
    t.join('А', 'a');
    t.join('Б', 'b');
    expect(t.start(t.host!, true)).toMatch(/от 3/);
    t.join('В', 'v');
    expect(t.start(t.seats[1].id, true)).toMatch(/хозяин/);
    expect(t.start(t.host!, true)).toBeNull();
    expect(t.state?.players).toHaveLength(3);
  });

  it('выбор аватарки: занятую взять нельзя, выбор уходит в партию, остальным случайная', () => {
    const { t } = table3();
    const [a, b, v] = t.seats;
    expect(t.chooseAvatar(a.id, 'char_3')).toBeNull();
    expect(t.chooseAvatar(b.id, 'char_3')).toMatch(/другой игрок/);
    expect(t.chooseAvatar(b.id, 'char_99')).toMatch(/Нет такой/);
    expect(t.chooseAvatar(b.id, 'char_14')).toBeNull();
    expect(t.viewFor(a.id).seats.find((s) => s.id === a.id)?.characterId).toBe('char_3');
    t.start(t.host!, false);
    const ch = (id: string) => t.state!.players.find((p) => p.id === id)!.characterId;
    expect(ch(a.id)).toBe('char_3');
    expect(ch(b.id)).toBe('char_14');
    expect(ch(v.id)).toMatch(/^char_\d+$/);
    expect(t.chooseAvatar(a.id, 'char_5')).toMatch(/до начала партии/);
  });

  it('во время партии новый ник не пускают, а отключившийся возвращается по нику', () => {
    const { t } = table3();
    t.start(t.host!, false);
    expect(t.join('Гоша', 'g')).toMatchObject({ ok: false });
    const boria = t.seats.find((s) => s.name === 'Боря')!;
    // Пока Боря на связи, с чужим ключом занять его место нельзя.
    expect(t.join('Боря', 'чужой')).toMatchObject({ ok: false });
    t.disconnect(boria.id);
    expect(t.join('Боря', 'новая-вкладка')).toMatchObject({ ok: true, seat: { id: boria.id } });
  });
});

describe('стол: что видит игрок', () => {
  it('чужие руки и принадлежности не попадают в вид игрока', () => {
    const { t } = table3();
    t.start(t.host!, false);
    for (const s of t.seats) {
      const v = t.viewFor(s.id);
      for (const p of v.game!.players) {
        expect(p).not.toHaveProperty('hand');
        expect(p).not.toHaveProperty('affiliation');
      }
      const json = JSON.stringify(v);
      for (const other of t.state!.players.filter((p) => p.id !== s.id)) {
        for (const c of other.hand) expect(json).not.toContain(`"${c.uid}"`);
      }
    }
  });
});

describe('стол: таймеры', () => {
  it('по истечении таймера хода ход переходит дальше', () => {
    const { t, c } = table3();
    t.start(t.host!, true);
    const first = t.state!.currentPlayer;
    expect(t.deadline).toBe(1000 + 90_000);
    c.advance(90_000);
    expect(t.state!.currentPlayer).not.toBe(first);
  });

  it('без таймеров ничего не истекает', () => {
    const { t, c } = table3();
    t.start(t.host!, false);
    const first = t.state!.currentPlayer;
    expect(c.pending()).toBe(0);
    c.advance(10 * 60_000);
    expect(t.state!.currentPlayer).toBe(first);
  });

  it('действие игрока перезапускает таймер на новый запрос', () => {
    const { t, c } = table3();
    t.start(t.host!, true);
    c.advance(80_000);
    expect(t.act(t.state!.currentPlayer, { type: 'endTurn' })).toBeNull();
    expect(t.deadline).toBe(1000 + 80_000 + 90_000);
    expect(c.pending()).toBe(1);
  });
});

describe('стол: отключение во время партии (решение 6.7)', () => {
  const WAIT = 5 * 60_000;

  it('ждём только когда нужно решение отключившегося', () => {
    const { t, c } = table3();
    t.start(t.host!, true);
    const cur = t.state!.currentPlayer;
    const other = t.seats.find((s) => s.id !== cur)!;
    t.disconnect(other.id);
    // Решение нужно от текущего игрока: обычный таймер идёт, ожидания нет.
    expect(t.waitDeadline).toBeNull();
    expect(t.viewFor(cur).waiting).toBeNull();
    expect(t.deadline).not.toBeNull();
  });

  it('если нужно решение отключившегося, таймер хода стоит, партия ждёт 5 минут', () => {
    const { t, c } = table3();
    t.start(t.host!, true);
    const cur = t.state!.currentPlayer;
    t.disconnect(cur);
    expect(t.deadline).toBeNull();
    expect(t.waitDeadline).toBe(1000 + WAIT);
    expect(t.viewFor(t.seats.find((s) => s.id !== cur)!.id).waiting).toEqual({ players: [cur], deadline: 1000 + WAIT });
    c.advance(WAIT - 1000);
    expect(t.state!.status).toBe('playing');
    expect(t.state!.currentPlayer).toBe(cur); // ход не пропущен по таймеру
  });

  it('вернулся вовремя — ожидание снимается, таймер хода начинается заново', () => {
    const { t, c } = table3();
    t.start(t.host!, true);
    const cur = t.state!.currentPlayer;
    const seat = t.seats.find((s) => s.id === cur)!;
    t.disconnect(cur);
    c.advance(4 * 60_000);
    expect(t.join(seat.name, 'другая-вкладка')).toMatchObject({ ok: true, seat: { id: cur } });
    expect(t.waitDeadline).toBeNull();
    expect(t.deadline).toBe(1000 + 4 * 60_000 + 90_000);
    c.advance(2 * 60_000);
    expect(t.state!.status).toBe('playing');
  });

  it('не вернулся за 5 минут — партия без победителя', () => {
    const { t, c } = table3();
    let pushed = 0;
    t.onTimeout = () => pushed++;
    t.start(t.host!, true);
    const cur = t.state!.currentPlayer;
    t.disconnect(cur);
    c.advance(WAIT);
    expect(t.state!.status).toBe('finished');
    expect(t.state!.result).toMatchObject({ winner: null, reason: 'abandoned', left: [cur] });
    expect(t.state!.log.at(-1)).toMatchObject({ type: 'gameOver', reason: 'abandoned' });
    expect(t.waitDeadline).toBeNull();
    expect(c.pending()).toBe(0);
    expect(pushed).toBe(1);
  });

  it('с выключенными таймерами тоже ждём 5 минут', () => {
    const { t, c } = table3();
    t.start(t.host!, false);
    t.disconnect(t.state!.currentPlayer);
    c.advance(WAIT);
    expect(t.state!.status).toBe('finished');
  });

  it('ожидание начинается, когда очередь доходит до отключившегося', () => {
    const { t, c } = table3();
    t.start(t.host!, true);
    const cur = t.state!.currentPlayer;
    const next = t.state!.players[(t.state!.players.findIndex((p) => p.id === cur) + 1) % 3].id;
    const nextNext = t.state!.players[(t.state!.players.findIndex((p) => p.id === cur) + 2) % 3].id;
    // Отключились оба соседа: ход переходит дальше направо или налево — кто-то из них ходит следующим.
    t.disconnect(next);
    t.disconnect(nextNext);
    expect(t.waitDeadline).toBeNull();
    expect(t.act(cur, { type: 'endTurn' })).toBeNull();
    expect(t.absent()).toEqual([t.state!.prompt!.players[0]]);
    expect(t.waitDeadline).toBe(1000 + WAIT);
  });

  it('новую партию нельзя начать, пока кто-то отключён; из лобби он уходит', () => {
    const { t, c } = table3();
    t.start(t.host!, false);
    const away = t.state!.currentPlayer;
    t.disconnect(away);
    c.advance(WAIT);
    expect(t.state!.status).toBe('finished');
    expect(t.host).not.toBe(away);
    expect(t.start(t.host!, false)).toMatch(/Не все за столом/);
    expect(t.toLobby(t.host!)).toBeNull();
    expect(t.seats.find((s) => s.id === away)).toBeUndefined();
  });
});

describe('Настройка таймеров в лобби', () => {
  it('хозяин меняет таймеры, партия идёт с новыми значениями', () => {
    const { t } = table3();
    expect(t.setTimers(t.host!, { turn: 45, choice: 30 })).toBeNull();
    expect(t.viewFor(t.host!).timers).toMatchObject({ turn: 45, choice: 30, reaction: 15 });
    expect(t.start(t.host!, true)).toBeNull();
    expect(t.state!.config.timers.turn).toBe(45);
    expect(t.deadline).toBe(1000 + 45_000);
  });

  it('не хозяин, неверные значения и смена во время партии отклоняются', () => {
    const { t } = table3();
    const other = t.seats.find((s) => s.id !== t.host)!.id;
    expect(t.setTimers(other, { turn: 30 })).toMatch(/хозяин/);
    expect(t.setTimers(t.host!, { turn: 2 })).toMatch(/от 5 до 600/);
    expect(t.setTimers(t.host!, { turn: 12.5 })).toMatch(/целое/);
    expect(t.timers.turn).toBe(90);
    t.start(t.host!, true);
    expect(t.setTimers(t.host!, { turn: 30 })).toMatch(/до начала/);
  });
});

describe('Лог подсмотров в лобби', () => {
  it('хозяин включает, все видят, партия идёт с настройкой; не хозяин и во время партии — нельзя', () => {
    const { t } = table3();
    const other = t.seats.find((s) => s.id !== t.host)!.id;
    expect(t.viewFor(other).peekLog).toBe(false);
    expect(t.setPeekLog(other, true)).toMatch(/хозяин/);
    expect(t.setPeekLog(t.host!, true)).toBeNull();
    expect(t.viewFor(other).peekLog).toBe(true);
    expect(t.start(t.host!, false)).toBeNull();
    expect(t.state!.config.peekLog).toBe(true);
    expect(t.setPeekLog(t.host!, false)).toMatch(/до начала/);
  });
});

describe('«Есть чё?» в лобби', () => {
  it('хозяин включает, все видят, партия идёт с настройкой; не хозяин и во время партии — нельзя', () => {
    const { t } = table3();
    const other = t.seats.find((s) => s.id !== t.host)!.id;
    expect(t.viewFor(other).esChe).toBe(false);
    expect(t.setEsChe(other, true)).toMatch(/хозяин/);
    expect(t.setEsChe(t.host!, true)).toBeNull();
    expect(t.viewFor(other).esChe).toBe(true);
    expect(t.start(t.host!, false)).toBeNull();
    expect(t.state!.config.esChe).toBe(true);
    expect(t.setEsChe(t.host!, false)).toMatch(/до начала/);
  });
});

describe('стол: зрители (решения 9.1–9.2)', () => {
  it('зритель входит и в лобби, и во время партии, ник не пересекается с игроками', () => {
    const { t } = table3();
    expect(t.watch('аня', 'x')).toMatchObject({ ok: false });
    const w = t.watch('Дина', 'd');
    expect(w.ok).toBe(true);
    expect(t.join('Дина', 'other')).toMatchObject({ ok: false });
    t.start(t.host!, false);
    const late = t.watch('Егор', 'e');
    expect(late.ok).toBe(true);
    expect(t.viewFor(t.seats[0].id).spectators.map((x) => x.name)).toEqual(['Дина', 'Егор']);
  });

  it('зритель видит только открытое: ни рук, ни принадлежностей, ни личного', () => {
    const { t } = table3();
    const w = t.watch('Дина', 'd');
    if (!w.ok) throw new Error();
    t.start(t.host!, false);
    const v = t.viewFor(w.spectator.id);
    expect(v.spectator).toBe(true);
    expect(v.game?.spectator).toBe(true);
    expect(v.game?.me).toBeNull();
    expect(v.game?.privateLog).toEqual([]);
    expect(v.game?.prompt?.mine).toBe(false);
    expect(v.game?.prompt?.private).toBeNull();
    const json = JSON.stringify(v);
    for (const p of t.state!.players) for (const c of p.hand) expect(json).not.toContain(`"${c.uid}"`);
    expect(json).not.toContain('"affiliation"');
    expect(v.game?.players.map((p) => p.handCount)).toEqual(t.state!.players.map((p) => p.hand.length));
  });

  it('зритель не может действовать', () => {
    const { t } = table3();
    const w = t.watch('Дина', 'd');
    if (!w.ok) throw new Error();
    expect(t.start(w.spectator.id, false)).toMatch(/хозяин/);
    t.start(t.host!, false);
    const cur = t.state!.currentPlayer;
    expect(t.act(w.spectator.id, { type: 'endTurn' } as any)).not.toBeNull();
    expect(t.state!.currentPlayer).toBe(cur);
  });

  it('зритель садится за стол только в лобби', () => {
    const { t } = table3();
    const w = t.watch('Дина', 'd');
    if (!w.ok) throw new Error();
    const r = t.sit(w.spectator.id);
    expect(r.ok).toBe(true);
    expect(t.seats.map((s) => s.name)).toContain('Дина');
    expect(t.spectators).toHaveLength(0);
    t.start(t.host!, false);
    const e = t.watch('Егор', 'e');
    if (!e.ok) throw new Error();
    expect(t.sit(e.spectator.id)).toMatchObject({ ok: false });
  });

  it('зритель возвращается под тем же ником после обрыва', () => {
    const { t } = table3();
    const w = t.watch('Дина', 'd');
    if (!w.ok) throw new Error();
    t.unwatch(w.spectator.id, false);
    expect(t.viewFor(t.seats[0].id).spectators).toHaveLength(0);
    const again = t.watch('Дина', 'другая-вкладка');
    expect(again).toMatchObject({ ok: true, spectator: { id: w.spectator.id } });
  });
});

describe('стол: пауза', () => {
  const MIN5 = 5 * 60_000;

  it('пауза замораживает таймер и действия; снимает только поставивший, таймер продолжается с остатка', () => {
    const { t, c } = table3();
    t.start(t.host!, true);
    const cur = t.state!.currentPlayer;
    const other = t.seats.find((s) => s.id !== cur)!.id;
    c.advance(30_000);
    expect(t.setPause(other)).toBeNull();
    expect(t.viewFor(cur).pause).toEqual({ by: other, deadline: 1000 + 30_000 + MIN5 });
    expect(t.deadline).toBeNull();
    expect(t.act(cur, { type: 'endTurn' })).toMatch(/паузе/);
    expect(t.setPause(cur)).toMatch(/уже на паузе/);
    c.advance(2 * 60_000);
    expect(t.state!.currentPlayer).toBe(cur);
    expect(t.unpause(cur)).toMatch(/только тот/);
    expect(t.unpause(other)).toBeNull();
    expect(t.viewFor(cur).pause).toBeNull();
    // Оставалось 60 секунд из 90.
    expect(t.deadline).toBe(1000 + 30_000 + 2 * 60_000 + 60_000);
    expect(t.act(cur, { type: 'endTurn' })).toBeNull();
  });

  it('пауза снимается сама через 5 минут; после неё у игрока кулдаун 5 минут', () => {
    const { t, c } = table3();
    t.start(t.host!, true);
    const me = t.seats[0].id;
    expect(t.setPause(me)).toBeNull();
    c.advance(MIN5);
    expect(t.pause).toBeNull();
    expect(t.deadline).toBe(1000 + MIN5 + 90_000);
    expect(t.viewFor(me).pauseCooldown).toBe(1000 + MIN5 + MIN5);
    expect(t.setPause(me)).toMatch(/через/);
    // Другой игрок может.
    const other = t.seats[1].id;
    expect(t.setPause(other)).toBeNull();
    expect(t.unpause(other)).toBeNull();
    c.advance(MIN5);
    expect(t.setPause(me)).toBeNull();
  });

  it('паузу ставят только игроки и только во время партии', () => {
    const { t } = table3();
    expect(t.setPause(t.seats[0].id)).toMatch(/во время партии/);
    t.start(t.host!, true);
    const w = t.watch('Дина', 'd');
    if (!w.ok) throw new Error();
    expect(t.setPause(w.spectator.id)).toMatch(/только игроки/);
  });

  it('на паузе не ждут отключившихся; после снятия ожидание начинается', () => {
    const { t, c } = table3();
    t.start(t.host!, true);
    const cur = t.state!.currentPlayer;
    const other = t.seats.find((s) => s.id !== cur)!.id;
    t.disconnect(cur);
    expect(t.waitDeadline).not.toBeNull();
    expect(t.setPause(other)).toBeNull();
    expect(t.waitDeadline).toBeNull();
    c.advance(MIN5);
    // Пауза кончилась сама, ожидание отключившегося пошло заново.
    expect(t.state!.status).toBe('playing');
    expect(t.waitDeadline).toBe(1000 + MIN5 + MIN5);
  });
});

describe('стол: просмотр багажа (Шпион, Грамота) ставит партию на паузу', () => {
  function spyTable() {
    const c = fakeClock();
    const t = new Table({ ...c.hooks, debugKey: 'k' });
    for (const n of ['Аня', 'Боря', 'Вова', 'Гоша']) t.join(n, n + '-key');
    const rig = { players: { p1: { profession: 'spy', hand: ['dagger'] }, p2: { hand: ['whip', 'rum'] } } };
    expect(t.start('p1', true, { key: 'k', rig, firstPlayer: 'p1' })).toBeNull();
    return { t, c };
  }
  /** Закрыть окна реакции, пока Шпион не сработает. */
  function okUntilPaused(t: Table) {
    for (let i = 0; i < 20 && !t.pause && t.state!.prompt?.kind === 'window'; i++) t.act(t.state!.prompt!.players[0], { type: 'ok' });
  }

  it('Шпион смотрит багаж: 60 с паузы, без кулдауна; закрыл окно — игра идёт дальше', () => {
    const { t, c } = spyTable();
    expect(t.act('p1', { type: 'playProfession', params: { target: 'p2', kind: 'hand' } })).toBeNull();
    okUntilPaused(t);
    const saw = t.state!.privateLog.p1.find((e: any) => e.type === 'sawHand');
    expect(saw).toMatchObject({ player: 'p2', via: 'spy' });
    expect(t.pause).toMatchObject({ by: 'p1', peek: true, deadline: 1000 + 60_000 });
    expect(t.deadline).toBeNull();
    const prompt = t.state!.prompt!;
    expect(t.act(prompt.players[0], { type: 'ok' })).toMatch(/паузе/);
    expect(t.unpause('p2')).toMatch(/только тот/);
    expect(t.unpause('p1')).toBeNull();
    expect(t.pause).toBeNull();
    expect(t.viewFor('p1').pauseCooldown).toBeNull();
    expect(t.deadline).not.toBeNull();
  });

  it('Шпион: пауза снимается сама через 60 секунд', () => {
    const { t, c } = spyTable();
    t.act('p1', { type: 'playProfession', params: { target: 'p2', kind: 'hand' } });
    okUntilPaused(t);
    expect(t.pause?.peek).toBe(true);
    c.advance(59_000);
    expect(t.pause).not.toBeNull();
    c.advance(1_000);
    expect(t.pause).toBeNull();
    expect(t.viewFor('p1').pauseCooldown).toBeNull();
  });

  it('Шпион смотрит принадлежность — паузы нет', () => {
    const { t } = spyTable();
    t.act('p1', { type: 'playProfession', params: { target: 'p2', kind: 'affiliation' } });
    okUntilPaused(t);
    expect(t.state!.privateLog.p1.some((e: any) => e.type === 'sawAffiliation')).toBe(true);
    expect(t.pause).toBeNull();
  });
});
