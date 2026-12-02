// Сеть целиком: настоящий сервер Colyseus и настоящий клиентский SDK, без браузера.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, Room } from '@colyseus/sdk';
import type { Server } from '@colyseus/core';
import { makeServer } from '../src/app.ts';
import type { TableView } from '../src/table.ts';

const PORT = 25670 + Math.floor(Math.random() * 1000);
const URL = `http://localhost:${PORT}`;
let server: Server;

beforeAll(async () => {
  server = makeServer();
  await server.listen(PORT);
});
afterAll(async () => {
  await server.gracefullyShutdown(false);
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Player {
  room: Room;
  views: TableView[];
  errors: string[];
  left: number[];
  last(): TableView;
}

function wire(room: Room): Player {
  room.reconnection.minUptime = 0;
  room.reconnection.minDelay = 50;
  room.reconnection.delay = 50;
  const p: Player = {
    room,
    views: [],
    errors: [],
    left: [],
    last: () => p.views[p.views.length - 1],
  };
  room.onMessage('view', (v: TableView) => p.views.push(v));
  room.onMessage('error', (e: string) => p.errors.push(e));
  room.onLeave((code) => p.left.push(code));
  return p;
}

async function until(cond: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('не дождались');
    await sleep(20);
  }
}

async function createTable(name = 'Аня') {
  return wire(await new Client(URL).create('kareta', { name, key: name + '-key' }));
}
async function joinTable(id: string, name: string, key = name + '-key') {
  return wire(await new Client(URL).joinById(id, { name, key }));
}

describe('сеть: столы по ссылке', () => {
  it('стол получает короткий код, друзья входят по нему', async () => {
    const a = await createTable();
    expect(a.room.roomId).toMatch(/^[A-Z2-9]{6}$/);
    const b = await joinTable(a.room.roomId, 'Боря');
    const c = await joinTable(a.room.roomId, 'Вова');
    await until(() => a.last()?.seats.length === 3);
    expect(a.last().host).toBe(a.last().you);
    for (const p of [a, b, c]) p.room.leave();
  });

  it('столы не видят друг друга', async () => {
    const a = await createTable('Аня');
    const x = await createTable('Аня'); // тот же ник за другим столом — можно
    await until(() => !!a.last() && !!x.last());
    expect(a.room.roomId).not.toBe(x.room.roomId);
    expect(a.last().seats).toHaveLength(1);
    expect(x.last().seats).toHaveLength(1);
    a.room.leave();
    x.room.leave();
  });

  it('несуществующий стол — понятная ошибка', async () => {
    await expect(new Client(URL).joinById('NOSUCH', { name: 'Гоша', key: 'g' })).rejects.toThrow();
  });

  it('занятый ник не пускают', async () => {
    const a = await createTable();
    await expect(joinTable(a.room.roomId, 'аня', 'чужой')).rejects.toThrow(/занят/);
    a.room.leave();
  });
});

describe('сеть: скрытая информация', () => {
  it('каждому приходят только свои карты и своя принадлежность', async () => {
    const a = await createTable();
    const b = await joinTable(a.room.roomId, 'Боря');
    const c = await joinTable(a.room.roomId, 'Вова');
    await until(() => a.last()?.seats.length === 3);
    a.room.send('start', { timersOn: false });
    const ps = [a, b, c];
    await until(() => ps.every((p) => p.last()?.game));
    for (const p of ps) {
      const v = p.last();
      const g = v.game as any;
      const json = JSON.stringify(p.views);
      for (const other of g.players.filter((x: any) => x.id !== v.you)) {
        expect(other).not.toHaveProperty('hand');
        expect(other).not.toHaveProperty('affiliation');
      }
      // Ни в одном сообщении нет чужих карт: сравниваем с тем, что пришло другим.
      for (const q of ps.filter((q) => q !== p)) {
        const mine = (q.last().game as any).me ?? (q.last().game as any).players.find((x: any) => x.id === q.last().you);
        for (const card of mine?.hand ?? []) expect(json).not.toContain(`"${card.uid}"`);
      }
    }
    for (const p of ps) p.room.leave();
  });
});

describe('сеть: переподключение', () => {
  async function game3() {
    const a = await createTable();
    const b = await joinTable(a.room.roomId, 'Боря');
    const c = await joinTable(a.room.roomId, 'Вова');
    await until(() => a.last()?.seats.length === 3);
    a.room.send('start', { timersOn: false });
    await until(() => [a, b, c].every((p) => p.last()?.game));
    return [a, b, c];
  }
  const seatOf = (p: Player, name: string) => p.last().seats.find((s) => s.name === name)!;

  it('обрыв связи: место держится, клиент сам возвращается', async () => {
    const [a, b, c] = await game3();
    const n = b.views.length;
    (b.room as any).connection.transport.ws.close(); // как будто пропал интернет (без выхода)
    await until(() => b.views.length > n && seatOf(a, 'Боря').connected);
    expect(b.left).toEqual([]);
    expect(b.last().game).toBeTruthy();
    for (const p of [a, b, c]) p.room.leave();
  });

  it('та же ссылка и ник в другой вкладке того же браузера: старая вкладка отключается', async () => {
    const [a, b, c] = await game3();
    // Ключ игрока хранится в браузере, поэтому у новой вкладки он тот же.
    const b2 = await joinTable(a.room.roomId, 'Боря');
    await until(() => b.left.length === 1);
    expect(b.left[0]).toBe(4100);
    expect(b2.last().you).toBe(b.last().you);
    expect(b2.last().game).toBeTruthy();
    for (const p of [a, b2, c]) p.room.leave();
  });

  it('вышел совсем — другие видят, что он отключён, и он может вернуться по нику', async () => {
    const [a, b, c] = await game3();
    await b.room.leave();
    await until(() => seatOf(a, 'Боря').connected === false);
    const b2 = await joinTable(a.room.roomId, 'Боря', 'другой-браузер');
    await until(() => seatOf(a, 'Боря').connected === true);
    expect(b2.last().game).toBeTruthy();
    for (const p of [a, b2, c]) p.room.leave();
  });

  it('новый ник во время партии не пускают', async () => {
    const [a, b, c] = await game3();
    await expect(joinTable(a.room.roomId, 'Гоша')).rejects.toThrow(/Партия уже идёт/);
    for (const p of [a, b, c]) p.room.leave();
  });
});
