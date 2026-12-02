import { Room, Client } from '@colyseus/core';
import { randomUUID } from 'node:crypto';
import { Table } from './table.ts';

export class KaretaRoom extends Room {
  maxClients = 16;
  table!: Table;
  /** sessionId клиента → место за столом. */
  seatOf = new Map<string, string>();
  /** Какой клиент сейчас держит место. */
  clientOfSeat = new Map<string, string>();

  onCreate() {
    this.autoDispose = true;
    this.table = new Table({
      now: () => Date.now(),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h as NodeJS.Timeout),
    });
    this.table.onTimeout = () => this.pushViews();

    this.onMessage('start', (client, msg: { timersOn?: boolean }) => {
      this.reply(client, this.table.start(this.seat(client), msg?.timersOn !== false));
    });
    this.onMessage('toLobby', (client) => {
      this.reply(client, this.table.toLobby(this.seat(client)));
    });
    this.onMessage('action', (client, action) => {
      this.reply(client, this.table.act(this.seat(client), action));
    });
  }

  onJoin(client: Client, options: { name?: string; key?: string }) {
    const key = typeof options?.key === 'string' && options.key ? options.key : randomUUID();
    const r = this.table.join(options?.name ?? '', key);
    if (!r.ok) throw new Error(r.error);
    // Если место держала другая вкладка (перезагрузка), отключаем её.
    const prev = this.clientOfSeat.get(r.seat.id);
    if (prev && prev !== client.sessionId) {
      this.seatOf.delete(prev);
      this.clients.find((c) => c.sessionId === prev)?.leave();
    }
    this.seatOf.set(client.sessionId, r.seat.id);
    this.clientOfSeat.set(r.seat.id, client.sessionId);
    this.pushViews();
  }

  onLeave(client: Client) {
    const seat = this.seatOf.get(client.sessionId);
    this.seatOf.delete(client.sessionId);
    if (seat && this.clientOfSeat.get(seat) === client.sessionId) {
      this.clientOfSeat.delete(seat);
      this.table.disconnect(seat);
    }
    this.pushViews();
  }

  onDispose() {
    this.table.dispose();
  }

  private seat(client: Client): string {
    return this.seatOf.get(client.sessionId) ?? '';
  }

  private reply(client: Client, error: string | null) {
    if (error) client.send('error', error);
    this.pushViews();
  }

  pushViews() {
    for (const c of this.clients) {
      const seat = this.seatOf.get(c.sessionId);
      if (seat) c.send('view', this.table.viewFor(seat));
    }
  }
}
