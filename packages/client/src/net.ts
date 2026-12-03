import { useEffect, useRef, useState } from 'react';
import { Client, Room } from '@colyseus/sdk';
import type { TableView } from '../../server/src/table.ts';

export type { TableView };

// В режиме разработки (vite на 5173) сервер на 2567, иначе тот же адрес, что и страница.
const endpoint = location.port === '5173' ? `${location.protocol}//${location.hostname}:2567` : location.origin;

// Коды закрытия с сервера (packages/server/src/room.ts).
const CLOSE_REPLACED = 4100;
const CLOSE_REJECTED = 4101;
/** Сколько пытаемся вернуться сами после обрыва (решение 6.7: партия ждёт 5 минут). */
const RECONNECT_FOR_MS = 5 * 60 * 1000;

/** Код стола из ссылки (?t=ABC234). */
export function tableCodeFromUrl(): string | null {
  const t = new URLSearchParams(location.search).get('t');
  return t ? t.trim().toUpperCase() : null;
}

export function tableLink(code: string): string {
  return `${location.origin}${location.pathname}?t=${code}`;
}

// Ключ игрока: секрет «это я», хранится в браузере для пары «стол + ник».
// Любая вкладка этого браузера с тем же ником возвращается на то же место.
// Ник вкладки — в sessionStorage: после перезагрузки вкладка сама входит обратно.
function storage(kind: 'local' | 'session'): Storage | null {
  try {
    return kind === 'local' ? localStorage : sessionStorage;
  } catch {
    return null;
  }
}
function keyFor(code: string, name: string): string {
  const k = `kareta.key.${code}.${name.toLowerCase()}`;
  let key = storage('local')?.getItem(k) ?? null;
  if (!key) {
    key = crypto.randomUUID();
    storage('local')?.setItem(k, key);
  }
  return key;
}
/** Вкладка смотрит стол как зритель (чтобы после перезагрузки войти так же). */
export function savedSpectator(code: string | null): boolean {
  return !!code && storage('session')?.getItem(`kareta.watch.${code}`) === '1';
}
export function savedName(code: string | null): string {
  return (code && storage('session')?.getItem(`kareta.tab.${code}`)) || storage('local')?.getItem('kareta.name') || '';
}
function remember(code: string, name: string, key: string) {
  storage('local')?.setItem(`kareta.key.${code}.${name.toLowerCase()}`, key);
  storage('local')?.setItem('kareta.name', name);
  storage('session')?.setItem(`kareta.tab.${code}`, name);
}
function forgetTab(code: string) {
  storage('session')?.removeItem(`kareta.tab.${code}`);
  storage('session')?.removeItem(`kareta.watch.${code}`);
}

function russianError(e: any): string {
  const msg = String(e?.message ?? e);
  if (/not found|no rooms found|could not be found/i.test(msg))
    return 'Стол не найден. Возможно, он закрылся: стол закрывается, если за ним 5 минут никого нет. Создайте новый стол.';
  if (/failed to fetch|networkerror|econnrefused|load failed/i.test(msg)) return 'Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.';
  return msg;
}

/** Сообщения голосового чата с сервера: передаются в voice.ts. */
type VoiceListener = (type: 'voice:peers' | 'voice:signal', msg: any) => void;
const voiceListeners = new Set<VoiceListener>();
export function onVoiceMessage(fn: VoiceListener): () => void {
  voiceListeners.add(fn);
  return () => voiceListeners.delete(fn);
}

export type Status = 'idle' | 'joining' | 'joined' | 'reconnecting' | 'lost';

export function useTable() {
  const [code, setCode] = useState<string | null>(tableCodeFromUrl());
  const [view, setView] = useState<TableView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>('idle');
  const room = useRef<Room | null>(null);
  const skew = useRef(0);

  function attach(r: Room, tableCode: string, name: string, key: string) {
    room.current = r;
    remember(tableCode, name, key);
    // Автопереподключение: пробуем вернуться столько, сколько партия нас ждёт.
    r.reconnection.maxDelay = 3000;
    r.reconnection.minUptime = 1000;
    r.reconnection.maxRetries = Math.ceil(RECONNECT_FOR_MS / 3000);
    r.onMessage('view', (v: TableView) => {
      skew.current = v.serverNow - Date.now();
      setView(v);
    });
    r.onMessage('error', (e: string) => setError(e));
    r.onMessage('voice:peers', (m) => voiceListeners.forEach((fn) => fn('voice:peers', m)));
    r.onMessage('voice:signal', (m) => voiceListeners.forEach((fn) => fn('voice:signal', m)));
    r.onDrop(() => setStatus('reconnecting'));
    r.onReconnect(() => {
      setStatus('joined');
      setError(null);
    });
    r.onLeave((closeCode: number, reason?: string) => {
      if (room.current !== r) return;
      room.current = null;
      setView(null);
      if (closeCode === CLOSE_REPLACED) {
        forgetTab(tableCode);
        setStatus('idle');
        setError('Вы открыли этот стол в другой вкладке. Играйте там или войдите здесь снова.');
      } else if (closeCode === CLOSE_REJECTED) {
        setStatus('idle');
        setError(reason || 'Не удалось вернуться за стол.');
      } else {
        setStatus('lost');
      }
    });
    setStatus('joined');
  }

  /** Создать новый стол и сесть за него первым (хозяином). */
  async function create(name: string) {
    setStatus('joining');
    setError(null);
    const key = crypto.randomUUID();
    try {
      const r = await new Client(endpoint).create('kareta', { name, key });
      history.replaceState(null, '', `?t=${r.roomId}`);
      setCode(r.roomId);
      attach(r, r.roomId, name, key);
    } catch (e) {
      setStatus('idle');
      setError(russianError(e));
    }
  }

  /** Войти за стол из ссылки (или вернуться на своё место). spectator — смотреть, не участвуя. */
  async function join(name: string, spectator = false) {
    if (!code) return;
    setStatus('joining');
    setError(null);
    const key = keyFor(code, name);
    try {
      const r = await new Client(endpoint).joinById(code, spectator ? { name, key, spectator: true } : { name, key });
      attach(r, code, name, key);
      if (spectator) storage('session')?.setItem(`kareta.watch.${code}`, '1');
      else storage('session')?.removeItem(`kareta.watch.${code}`);
    } catch (e) {
      setStatus('idle');
      setError(russianError(e));
    }
  }

  useEffect(() => {
    // Перезагрузка вкладки: возвращаемся за стол под тем же ником.
    const name = code ? storage('session')?.getItem(`kareta.tab.${code}`) : null;
    if (name) join(name, savedSpectator(code));
    return () => {
      room.current?.leave();
    };
  }, []);

  useEffect(() => {
    // Пока вкладка за столом, раз в 4 минуты стучимся на сервер: бесплатный хостинг не засыпает посреди партии.
    if (status !== 'joined' && status !== 'reconnecting') return;
    const i = setInterval(() => {
      fetch(`${endpoint}/health`).catch(() => {});
    }, 4 * 60 * 1000);
    return () => clearInterval(i);
  }, [status]);

  // Зритель сел за стол: после перезагрузки вкладка входит игроком.
  useEffect(() => {
    if (code && view && !view.spectator) storage('session')?.removeItem(`kareta.watch.${code}`);
  }, [code, view?.spectator]);

  const send = (type: string, payload?: unknown) => {
    setError(null);
    room.current?.send(type, payload);
  };

  return { code, view, error, setError, status, create, join, send, skew };
}
