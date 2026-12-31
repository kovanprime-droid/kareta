// Учёт карт у других игроков: что бот достоверно видел или сам отдал, и насколько это ещё верно.
import { LUGGAGE } from '../data';
import type { PlayerId } from '../types';

/** Карты в одном экземпляре (почти все предметы): увидел у одного — у остальных её нет (автор, партия 72). */
const UNIQUE = new Set(LUGGAGE.filter((c: any) => (c.count ?? 1) === 1).map((c) => c.id));

interface Known {
  id: string;
  /** Вероятность, что карта всё ещё у игрока. */
  p: number;
}

export class ItemTracker {
  private known = new Map<PlayerId, Known[]>();

  list(pid: PlayerId): Known[] {
    let l = this.known.get(pid);
    if (!l) this.known.set(pid, (l = []));
    return l;
  }

  /** Видел всю руку игрока. */
  see(pid: PlayerId, cards: string[]): void {
    for (const id of cards) this.elsewhere(pid, id);
    this.known.set(pid, cards.map((id) => ({ id, p: 1 })));
  }

  /** Игрок точно получил карту. */
  gained(pid: PlayerId, id: string): void {
    this.elsewhere(pid, id);
    this.list(pid).push({ id, p: 1 });
  }

  /** pid держит эти карты (например, я сам): у остальных их нет. */
  holding(pid: PlayerId, ids: string[]): void {
    for (const id of ids) {
      if (!UNIQUE.has(id)) continue;
      for (const [q, l] of this.known) if (q !== pid && l.some((k) => k.id === id)) this.known.set(q, l.filter((k) => k.id !== id));
    }
  }

  /** Единственная карта точно у pid: у остальных её больше нет. */
  private elsewhere(pid: PlayerId, id: string): void {
    if (!UNIQUE.has(id)) return;
    for (const [q, l] of this.known) {
      if (q === pid) {
        // у самого держателя — не больше одной записи
        const i = l.findIndex((k) => k.id === id);
        if (i >= 0) l.splice(i, 1);
        continue;
      }
      this.known.set(q, l.filter((k) => k.id !== id));
    }
  }

  /** Игрок, возможно, получил карту (с вероятностью p). */
  gainedMaybe(pid: PlayerId, id: string, p: number): void {
    this.list(pid).push({ id, p });
  }

  /** Игрок отдал неизвестную карту; handBefore — сколько у него было карт. */
  lostUnknown(pid: PlayerId, handBefore: number, times = 1): void {
    const n = Math.max(1, handBefore);
    for (let t = 0; t < times; t++) {
      for (const k of this.list(pid)) k.p *= 1 - 1 / Math.max(1, n - t);
    }
    this.prune(pid);
  }

  /** Игрок отдал известную карту. */
  lostKnown(pid: PlayerId, id: string): void {
    const l = this.list(pid);
    let best = -1;
    l.forEach((k, i) => {
      if (k.id === id && (best < 0 || k.p > l[best].p)) best = i;
    });
    if (best >= 0) l.splice(best, 1);
  }

  /** Ожидаемое число карт, подходящих под условие. */
  expected(pid: PlayerId, pred: (id: string) => boolean): number {
    return this.list(pid).reduce((s, k) => s + (pred(k.id) ? k.p : 0), 0);
  }

  /** Известные карты, подходящие под условие, по убыванию уверенности. */
  find(pid: PlayerId, pred: (id: string) => boolean): Known[] {
    return this.list(pid)
      .filter((k) => pred(k.id))
      .sort((a, b) => b.p - a.p);
  }

  forgetAll(): void {
    this.known.clear();
  }

  private prune(pid: PlayerId): void {
    this.known.set(
      pid,
      this.list(pid).filter((k) => k.p > 0.05),
    );
  }
}
