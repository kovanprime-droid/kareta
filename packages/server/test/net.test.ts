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

describe('сеть: зрители (решения 9.1–9.2)', () => {
  it('зритель входит посреди партии, видит только открытое и не может действовать', async () => {
    const a = await createTable();
    const b = await joinTable(a.room.roomId, 'Боря');
    const c = await joinTable(a.room.roomId, 'Вова');
    await until(() => a.last()?.seats.length === 3);
    a.room.send('start', { timersOn: false });
    await until(() => [a, b, c].every((p) => p.last()?.game));
    const w = wire(await new Client(URL).joinById(a.room.roomId, { name: 'Дина', key: 'd', spectator: true }));
    await until(() => !!w.last()?.game);
    expect(w.last().spectator).toBe(true);
    expect(w.last().game!.me).toBeNull();
    await until(() => a.last().spectators.some((x) => x.name === 'Дина'));
    const json = JSON.stringify(w.views);
    for (const p of [a, b, c]) for (const card of p.last().game!.me!.hand) expect(json).not.toContain(`"${card.uid}"`);
    expect(json).not.toContain('"affiliation"');
    const turn = w.last().game!.turnNumber;
    w.room.send('action', { type: 'endTurn' });
    await until(() => w.errors.length > 0);
    expect(w.errors[0]).toMatch(/Зрители/);
    expect(a.last().game!.turnNumber).toBe(turn);
    await w.room.leave();
    await until(() => a.last().spectators.length === 0);
    for (const p of [a, b, c]) p.room.leave();
  });

  it('зритель в лобби садится за стол', async () => {
    const a = await createTable();
    const w = wire(await new Client(URL).joinById(a.room.roomId, { name: 'Дина', key: 'd', spectator: true }));
    await until(() => !!w.last());
    w.room.send('sit');
    await until(() => w.last()?.spectator === false && a.last()?.seats.length === 2);
    expect(a.last().spectators).toHaveLength(0);
    a.room.leave();
    w.room.leave();
  });
});

describe('сеть: голосовой чат', () => {
  type Peers = { you: string | null; peers: { id: string; name: string; muted: boolean; talk: boolean }[] };
  function voice(p: Player) {
    const v = { peers: [] as Peers[], signals: [] as { from: string; data: unknown }[], last: () => v.peers[v.peers.length - 1] };
    p.room.onMessage('voice:peers', (m: Peers) => v.peers.push(m));
    p.room.onMessage('voice:signal', (m: { from: string; data: unknown }) => v.signals.push(m));
    return v;
  }

  it('игроки входят в голос, сервер передаёт сигналы, зритель только слушает', async () => {
    const a = await createTable();
    const b = await joinTable(a.room.roomId, 'Боря');
    const c = await joinTable(a.room.roomId, 'Вова');
    const [va, vb, vc] = [voice(a), voice(b), voice(c)];
    await until(() => a.last()?.seats.length === 3);
    a.room.send('start', { timersOn: false });
    await until(() => [a, b, c].every((p) => p.last()?.game));
    const w = wire(await new Client(URL).joinById(a.room.roomId, { name: 'Дина', key: 'd', spectator: true }));
    const vw = voice(w);
    await until(() => !!w.last());

    a.room.send('voice:join');
    b.room.send('voice:join');
    w.room.send('voice:join');
    await until(() => va.last()?.peers.length === 3);
    const ida = a.last().you;
    const idb = b.last().you;
    expect(va.last().you).toBe(ida);
    expect(vc.last().you).toBeNull(); // Вова не в голосе, но видит, кто там
    expect(vc.last().peers.map((x) => x.name).sort()).toEqual(['Аня', 'Боря', 'Дина']);
    const spec = va.last().peers.find((x) => x.name === 'Дина')!;
    expect(spec.talk).toBe(false);
    expect(va.last().peers.find((x) => x.id === idb)!.talk).toBe(true);
    // В списке нет ничего о командах и картах.
    expect(JSON.stringify(va.peers)).not.toMatch(/affiliation|team|hand/);

    a.room.send('voice:signal', { to: idb, data: { sdp: 'x' } });
    await until(() => vb.signals.length === 1);
    expect(vb.signals[0]).toEqual({ from: ida, data: { sdp: 'x' } });
    // Не в голосе — сигнал не уходит.
    c.room.send('voice:signal', { to: idb, data: { sdp: 'y' } });
    a.room.send('voice:mute', { muted: true });
    await until(() => vb.last()?.peers.find((x) => x.id === ida)?.muted === true);
    expect(vb.signals).toHaveLength(1);

    b.room.send('voice:leave');
    await until(() => va.last()?.peers.length === 2);
    await w.room.leave();
    await until(() => va.last()?.peers.length === 1);
    expect(vw.peers.length).toBeGreaterThan(0);
    for (const p of [a, b, c]) p.room.leave();
  });

  it('зритель сел за стол — выходит из голоса и может войти уже игроком', async () => {
    const a = await createTable();
    const va = voice(a);
    const w = wire(await new Client(URL).joinById(a.room.roomId, { name: 'Дина', key: 'd', spectator: true }));
    const vw = voice(w);
    await until(() => !!w.last());
    w.room.send('voice:join');
    await until(() => va.last()?.peers.length === 1);
    w.room.send('sit');
    await until(() => va.last()?.peers.length === 0);
    w.room.send('voice:join');
    await until(() => va.last()?.peers.length === 1);
    expect(va.last().peers[0].talk).toBe(true);
    expect(vw.last().you).toBe(w.last().you);
    a.room.leave();
    w.room.leave();
  });
});
