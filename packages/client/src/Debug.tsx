// Отладочный режим: хозяин стола задаёт раздачу. Работает, только если ключ совпал с DEBUG_KEY на сервере.
import { useEffect, useState } from 'react';
import { LUGGAGE, PROFESSIONS } from '@kareta/engine';
import type { Rig } from '@kareta/engine';
import type { TableView } from './net';
import { cardName, orgName, profName } from './names';

type Send = (type: string, payload?: unknown) => void;

const KEY_STORE = 'kareta.debugKey';
const RIG_STORE = 'kareta.debugRig';

function store(): Storage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

// Ссылка вида ?debug=КЛЮЧ включает режим на этом компьютере; ключ убираем из адресной строки.
(() => {
  const q = new URLSearchParams(location.search);
  const k = q.get('debug');
  if (k === null) return;
  if (k.trim()) store()?.setItem(KEY_STORE, k.trim());
  else store()?.removeItem(KEY_STORE);
  q.delete('debug');
  const rest = q.toString();
  history.replaceState(null, '', location.pathname + (rest ? `?${rest}` : ''));
})();

const debugKey = () => store()?.getItem(KEY_STORE) ?? null;

/** Что хозяин задал для одного игрока (по нику, чтобы пережить перезапуск стола). */
interface Want {
  profession: string;
  affiliation: '' | 'A' | 'B';
  hand: string[];
}
interface Saved {
  players: Record<string, Want>;
  tableOrg: '' | 'A' | 'B';
  deckTop: string[];
  first: string; // ник
}
const EMPTY: Saved = { players: {}, tableOrg: '', deckTop: [], first: '' };
const emptyWant = (): Want => ({ profession: '', affiliation: '', hand: [] });

function load(): Saved {
  try {
    return { ...EMPTY, ...JSON.parse(store()?.getItem(RIG_STORE) ?? '{}') };
  } catch {
    return EMPTY;
  }
}

/** Название карты; у двух Сумок одинаковое, поэтому добавляем принадлежность. */
const label = (id: string) =>
  id === 'bag_a' ? `${cardName(id)} (${orgName('A')})` : id === 'bag_b' ? `${cardName(id)} (${orgName('B')})` : cardName(id);

const PROF_IDS = [...PROFESSIONS.map((p) => p.id)].sort((a, b) => profName(a).localeCompare(profName(b), 'ru'));
const CARD_IDS = [...LUGGAGE.map((c) => c.id)].sort((a, b) => label(a).localeCompare(label(b), 'ru'));

/** Пометка для всех за столом, что партия отладочная. */
export function DebugBadge({ v }: { v: TableView | null }) {
  if (!v?.debug) return null;
  return (
    <span className="hint" title="Раздачу задал хозяин стола в отладочном режиме">
      🛠 отладочная партия
    </span>
  );
}

function Cards({ ids, onChange }: { ids: string[]; onChange: (ids: string[]) => void }) {
  return (
    <span>
      {ids.map((id, i) => (
        <button key={i} className="hint" title="Убрать" onClick={() => onChange(ids.filter((_, j) => j !== i))}>
          {label(id)} ✕
        </button>
      ))}{' '}
      <select value="" onChange={(e) => e.target.value && onChange([...ids, e.target.value])}>
        <option value="">+ карта…</option>
        {CARD_IDS.map((id) => (
          <option key={id} value={id}>
            {label(id)}
          </option>
        ))}
      </select>
    </span>
  );
}

/** Панель в лобби: видна только хозяину стола и только на компьютере, где введён ключ. */
export function DebugPanel({ v, timersOn, send }: { v: TableView; timersOn: boolean; send: Send }) {
  const [key, setKey] = useState(debugKey);
  const [saved, setSaved] = useState<Saved>(load);
  useEffect(() => {
    store()?.setItem(RIG_STORE, JSON.stringify(saved));
  }, [saved]);
  if (!key || v.host !== v.you) return null;

  const n = v.seats.length;
  const want = (name: string): Want => saved.players[name] ?? emptyWant();
  const setWant = (name: string, w: Partial<Want>) =>
    setSaved({ ...saved, players: { ...saved.players, [name]: { ...want(name), ...w } } });

  function start() {
    const rig: Rig = { players: {}, deckTop: saved.deckTop };
    for (const s of v.seats) {
      const w = want(s.name);
      rig.players![s.id] = {
        profession: w.profession || undefined,
        affiliation: w.affiliation || undefined,
        hand: w.hand,
      };
    }
    if (n % 2 === 1 && saved.tableOrg) rig.tableOrg = saved.tableOrg;
    const first = v.seats.find((s) => s.name === saved.first)?.id;
    send('start', { timersOn, debug: { key, rig, firstPlayer: first } });
  }

  return (
    <div className="panel" style={{ borderStyle: 'dashed', marginTop: 12 }}>
      <h3>🛠 Отладочная раздача</h3>
      <p className="hint">
        Пустое поле — случайно. Меньше двух карт — доберётся случайными до двух. Места — в порядке лобби. Все за столом
        увидят пометку «отладочная партия».
      </p>
      <table>
        <thead>
          <tr>
            <th>Игрок</th>
            <th>Профессия</th>
            <th>Принадлежность</th>
            <th>Багаж на руке</th>
          </tr>
        </thead>
        <tbody>
          {v.seats.map((s) => {
            const w = want(s.name);
            return (
              <tr key={s.id}>
                <td>{s.name}</td>
                <td>
                  <select value={w.profession} onChange={(e) => setWant(s.name, { profession: e.target.value })}>
                    <option value="">случайно</option>
                    {PROF_IDS.map((id) => (
                      <option key={id} value={id}>
                        {profName(id)}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <select
                    value={w.affiliation}
                    onChange={(e) => setWant(s.name, { affiliation: e.target.value as Want['affiliation'] })}
                  >
                    <option value="">случайно</option>
                    <option value="A">{orgName('A')}</option>
                    <option value="B">{orgName('B')}</option>
                  </select>
                </td>
                <td>
                  <Cards ids={w.hand} onChange={(hand) => setWant(s.name, { hand })} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {n % 2 === 1 && (
        <p>
          Принадлежность на столе:{' '}
          <select value={saved.tableOrg} onChange={(e) => setSaved({ ...saved, tableOrg: e.target.value as Saved['tableOrg'] })}>
            <option value="">случайно</option>
            <option value="A">{orgName('A')}</option>
            <option value="B">{orgName('B')}</option>
          </select>
        </p>
      )}
      <p>
        Сверху колоды (первая вытянется первой): <Cards ids={saved.deckTop} onChange={(deckTop) => setSaved({ ...saved, deckTop })} />
      </p>
      <p>
        Первым ходит:{' '}
        <select value={saved.first} onChange={(e) => setSaved({ ...saved, first: e.target.value })}>
          <option value="">случайно</option>
          {v.seats.map((s) => (
            <option key={s.id} value={s.name}>
              {s.name}
            </option>
          ))}
        </select>
      </p>
      <button disabled={n < 3} onClick={start}>
        Начать отладочную партию
      </button>{' '}
      <button onClick={() => setSaved(EMPTY)}>Очистить</button>{' '}
      <button
        onClick={() => {
          store()?.removeItem(KEY_STORE);
          setKey(null);
        }}
      >
        Выключить отладку на этом компьютере
      </button>
    </div>
  );
}
