import { useSyncExternalStore } from 'react';

/** Порядок карт в руке, который игрок выставил у себя (только в этом браузере). */
let order: string[] = [];
const listeners = new Set<() => void>();

export function setHandOrder(next: string[]): void {
  order = next;
  listeners.forEach((l) => l());
}

export function useHandOrder(): string[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => order,
  );
}

/** Отсортировать карты так же, как они лежат в руке. Чужие карты остаются в прежнем порядке, в конце. */
export function sortByHand<T>(items: T[], uidOf: (x: T) => string, ord: string[] = order): T[] {
  const pos = (u: string) => {
    const i = ord.indexOf(u);
    return i < 0 ? Infinity : i;
  };
  return items
    .map((x, i) => ({ x, i }))
    .sort((a, b) => pos(uidOf(a.x)) - pos(uidOf(b.x)) || a.i - b.i)
    .map((e) => e.x);
}
