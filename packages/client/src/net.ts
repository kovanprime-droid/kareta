import { useEffect, useRef, useState } from 'react';
import { Client, Room } from '@colyseus/sdk';
import type { TableView } from '../../server/src/table.ts';

export type { TableView };

// В режиме разработки (vite на 5173) сервер на 2567, иначе тот же адрес, что и страница.
const endpoint = location.port === '5173' ? `${location.protocol}//${location.hostname}:2567` : location.origin;

// Ник и ключ хранятся в sessionStorage: у каждой вкладки свой игрок, перезагрузка возвращает на место.
const KEY = 'kareta.me';
export function savedMe(): { name: string; key: string } | null {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
  } catch {
    return null;
  }
}

export function useTable() {
  const [view, setView] = useState<TableView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'joining' | 'joined'>('idle');
  const room = useRef<Room | null>(null);
  const skew = useRef(0);

  async function join(name: string) {
    setStatus('joining');
    setError(null);
    const key = savedMe()?.key ?? crypto.randomUUID();
    try {
      const r = await new Client(endpoint).joinOrCreate('kareta', { name, key });
      room.current = r;
      sessionStorage.setItem(KEY, JSON.stringify({ name, key }));
      r.onMessage('view', (v: TableView) => {
        skew.current = v.serverNow - Date.now();
        setView(v);
      });
      r.onMessage('error', (e: string) => setError(e));
      r.onLeave(() => {
        room.current = null;
        setStatus('idle');
        setView(null);
        setError('Соединение с сервером потеряно. Обновите страницу.');
      });
      setStatus('joined');
    } catch (e: any) {
      setStatus('idle');
      setError(String(e?.message ?? e));
    }
  }

  useEffect(() => {
    const me = savedMe();
    if (me?.name) join(me.name);
    return () => {
      room.current?.leave();
    };
  }, []);

  const send = (type: string, payload?: unknown) => {
    setError(null);
    room.current?.send(type, payload);
  };

  return { view, error, setError, status, join, send, skew };
}
