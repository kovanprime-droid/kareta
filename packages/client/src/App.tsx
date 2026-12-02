import { useEffect, useState } from 'react';
import type { PlayerView } from '@kareta/engine';
import { savedName, tableLink, useTable, TableView } from './net';
import { GAME_NAME, cardName, orgName, profName, sideName } from './names';
import { CardLabel, ProfLabel } from './ui';
import { PromptControls, describePrompt } from './Prompt';
import { logText } from './log';

type Send = (type: string, payload?: unknown) => void;

export function App() {
  const t = useTable();
  return (
    <div className="app">
      <header>
        <h1>{GAME_NAME}</h1>
        {t.code && <span className="hint">стол {t.code}</span>}
        <span className="hint">черновой интерфейс</span>
      </header>
      {t.status === 'reconnecting' && (
        <div className="error">Связь с сервером прервалась. Возвращаемся за стол… Ваше место ждёт вас 5 минут.</div>
      )}
      {t.error && (
        <div className="error" onClick={() => t.setError(null)}>
          {t.error} <span className="hint">(нажмите, чтобы скрыть)</span>
        </div>
      )}
      {t.status === 'lost' ? (
        <Lost onRetry={() => t.join(savedName(t.code))} />
      ) : !t.view ? (
        <Join code={t.code} busy={t.status === 'joining'} onJoin={t.join} onCreate={t.create} />
      ) : t.view.phase === 'lobby' ? (
        <Lobby v={t.view} code={t.code!} send={t.send} />
      ) : (
        <Game v={t.view} send={t.send} skew={t.skew.current} />
      )}
    </div>
  );
}

function Lost({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="panel">
      <h2>Нет связи с сервером</h2>
      <p>Проверьте интернет и вернитесь за стол. Если партия идёт, ваше место ждёт вас 5 минут.</p>
      <button onClick={onRetry}>Вернуться за стол</button>
    </div>
  );
}

function Join({
  code,
  busy,
  onJoin,
  onCreate,
}: {
  code: string | null;
  busy: boolean;
  onJoin: (n: string) => void;
  onCreate: (n: string) => void;
}) {
  const [name, setName] = useState(savedName(code));
  const ok = !busy && !!name.trim();
  return (
    <form
      className="panel"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        code ? onJoin(name.trim()) : onCreate(name.trim());
      }}
    >
      <h2>{code ? `Вход за стол ${code}` : 'Новый стол'}</h2>
      <p>Ваш ник:</p>
      <input autoFocus value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />{' '}
      <button disabled={!ok}>{busy ? 'Подождите…' : code ? 'Войти' : 'Создать стол'}</button>
      {code ? (
        <p className="hint">
          Если вы уже играли за этим столом и вылетели, введите тот же ник — вернётесь на своё место.{' '}
          <a href={location.pathname}>Создать свой стол</a>
        </p>
      ) : (
        <p className="hint">Вы станете хозяином стола и получите ссылку, которую нужно отправить друзьям.</p>
      )}
    </form>
  );
}

function InviteLink({ code }: { code: string }) {
  const link = tableLink(code);
  const [copied, setCopied] = useState(false);
  return (
    <div className="invite">
      <p>Ссылка для друзей:</p>
      <input readOnly value={link} size={link.length} onFocus={(e) => e.target.select()} />{' '}
      <button
        type="button"
        onClick={() => {
          navigator.clipboard?.writeText(link).then(() => setCopied(true), () => {});
        }}
      >
        {copied ? 'Скопировано ✓' : 'Скопировать'}
      </button>
    </div>
  );
}

function Lobby({ v, code, send }: { v: TableView; code: string; send: Send }) {
  const [timersOn, setTimersOn] = useState(true);
  const isHost = v.host === v.you;
  const n = v.seats.length;
  return (
    <div className="panel">
      <h2>Лобби</h2>
      <InviteLink code={code} />
      <p>За столом {n} из 8 (нужно минимум 3):</p>
      <ul>
        {v.seats.map((s) => (
          <li key={s.id}>
            {s.name}
            {s.id === v.you && ' (вы)'}
            {s.id === v.host && ' — хозяин стола'}
          </li>
        ))}
      </ul>
      {isHost ? (
        <>
          <label>
            <input type="checkbox" checked={timersOn} onChange={(e) => setTimersOn(e.target.checked)} /> Таймеры включены
          </label>
          <p className="hint">Для игры одному в нескольких вкладках таймеры удобнее выключить.</p>
          <button disabled={n < 3} onClick={() => send('start', { timersOn })}>
            Начать партию
          </button>
        </>
      ) : (
        <p>Ждём, когда хозяин стола начнёт партию.</p>
      )}
    </div>
  );
}

function useNow(skew: number) {
  const [now, setNow] = useState(Date.now() + skew);
  useEffect(() => {
    const i = setInterval(() => setNow(Date.now() + skew), 250);
    return () => clearInterval(i);
  }, [skew]);
  return now;
}

function Game({ v, send, skew }: { v: TableView; send: Send; skew: number }) {
  const g = v.game;
  const now = useNow(skew);
  useEffect(() => {
    // Горячая клавиша «Ок» в окнах реакции.
    const h = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.key !== 'Enter' || tag === 'INPUT' || tag === 'SELECT' || tag === 'BUTTON') return;
      if (g?.prompt?.mine && ['window', 'defenderPriest'].includes(g.prompt.kind)) send('action', { type: 'ok' });
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [g?.prompt?.timerId, g?.prompt?.mine, g?.prompt?.kind]);
  if (!g) return <div className="panel">Вы не участвуете в этой партии.</div>;
  const nm = (id: string) => g.players.find((p) => p.id === id)?.name ?? v.seats.find((s) => s.id === id)?.name ?? id;
  const left = v.deadline ? Math.max(0, Math.ceil((v.deadline - now) / 1000)) : null;
  return (
    <>
    {v.waiting && g.status === 'playing' && <Waiting w={v.waiting} now={now} nm={nm} />}
    <div className="game">
      <div className="col">
        <TableInfo g={g} nm={nm} />
        <Players g={g} v={v} nm={nm} />
        <Me g={g} nm={nm} />
      </div>
      <div className="col">
        {g.status === 'finished' ? (
          <GameOver g={g} v={v} nm={nm} send={send} />
        ) : (
          g.prompt && (
            <div className={'panel prompt' + (g.prompt.mine ? ' mine' : '')}>
              <div className="prompthead">
                <b>{describePrompt(g, nm)}</b>
                {left !== null && <span className={'timer' + (left <= 5 ? ' low' : '')}>⏱ {left} с</span>}
              </div>
              {g.prompt.mine ? (
                <PromptControls key={g.prompt.timerId + g.prompt.kind} g={g} nm={nm} send={send} />
              ) : (
                <p className="hint">Ждём: {g.prompt.players.map(nm).join(', ')}</p>
              )}
            </div>
          )
        )}
        {g.combat && <Combat g={g} nm={nm} />}
        {g.trade && (
          <div className="panel">
            <h3>Обмен</h3>
            {nm(g.trade.offerer)} → {nm(g.trade.partner)}
          </div>
        )}
        <Log g={g} nm={nm} />
      </div>
    </div>
    </>
  );
}

function Waiting({ w, now, nm }: { w: NonNullable<TableView['waiting']>; now: number; nm: (id: string) => string }) {
  const sec = Math.max(0, Math.ceil((w.deadline - now) / 1000));
  const mmss = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  return (
    <div className="panel waiting">
      Ждём, пока вернётся <b>{w.players.map(nm).join(', ')}</b> (нужно его решение). Осталось <b>{mmss}</b>. Если не вернётся, партия
      закончится без победителя.
    </div>
  );
}

function TableInfo({ g, nm }: { g: PlayerView; nm: (id: string) => string }) {
  return (
    <div className="panel">
      <h3>Стол</h3>
      <div>
        Ход №{g.turnNumber}, ходит <b>{nm(g.currentPlayer)}</b>, направление: {g.direction === 1 ? 'по порядку мест ↓' : 'против порядка ↑'}
      </div>
      <div>
        Колода багажа: {g.deckCount}, колода профессий: {g.professionDeckCount}, предел руки: {g.handLimit}
      </div>
      <div>
        Карта принадлежности на столе:{' '}
        {!g.table.hasCard ? 'нет' : g.table.revealed ? <b>{orgName(g.table.org)}</b> : 'закрыта'}
      </div>
      {g.parliament && <div>⚑ Парламентёр: атаки запрещены</div>}
      {g.compassLocked && <div>Компас заблокирован</div>}
    </div>
  );
}

function Players({ g, v, nm }: { g: PlayerView; v: TableView; nm: (id: string) => string }) {
  const conn = new Map(v.seats.map((s) => [s.id, s.connected]));
  return (
    <div className="panel">
      <h3>Игроки (по порядку мест)</h3>
      <table>
        <tbody>
          {g.players.map((p) => (
            <tr key={p.id} className={p.id === g.currentPlayer ? 'current' : ''}>
              <td>{p.id === g.currentPlayer ? '▶' : ''}</td>
              <td>
                <b>{p.name}</b>
                {p.id === g.you && ' (вы)'}
                {p.isMagister && ' 👑 Магистр'}
                {conn.get(p.id) === false && <span className="off"> (отключён)</span>}
              </td>
              <td>карт: {p.handCount}</td>
              <td>{p.profession ? <ProfLabel id={p.profession} text={false} /> : <span className="hint">профессия скрыта</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="hint">Карты в руке: {nm(g.you)} видит только свои.</div>
    </div>
  );
}

function Me({ g, nm }: { g: PlayerView; nm: (id: string) => string }) {
  const m = g.me;
  return (
    <div className="panel me">
      <h3>Вы</h3>
      <div>
        Принадлежность: <b>{orgName(m.affiliation)}</b>
        {m.isMagister && ' 👑 вы Магистр'}
      </div>
      <div>
        Профессия: <ProfLabel id={m.profession.id} />{' '}
        <span className="hint">
          ({m.profession.revealed ? 'открыта' : 'скрыта'}
          {m.profession.used ? ', уже использована' : ''})
        </span>
      </div>
      {m.bribe && (
        <div>
          Взятка: {m.bribe.role === 'bribed' ? `вас подкупил ${nm(m.bribe.other)}` : `вы подкупили ${nm(m.bribe.other)}`}
        </div>
      )}
      <h4>Ваш багаж ({m.hand.length})</h4>
      <ul className="hand">
        {m.hand.map((c) => (
          <li key={c.uid}>
            <CardLabel id={c.id} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function Combat({ g, nm }: { g: PlayerView; nm: (id: string) => string }) {
  const c = g.combat as any;
  const sideList = (side: string) => c.supporters.filter((s: any) => s.side === side).map((s: any) => nm(s.p));
  return (
    <div className="panel combat">
      <h3>Стычка</h3>
      <div>
        ⚔ Атакует: <b>{nm(c.attacker)}</b> {sideList('att').length > 0 && <>+ {sideList('att').join(', ')}</>}
      </div>
      <div>
        🛡 Защищается: <b>{nm(c.defender)}</b> {sideList('def').length > 0 && <>+ {sideList('def').join(', ')}</>}
      </div>
      {c.removed.length > 0 && <div>Сняты: {c.removed.map(nm).join(', ')}</div>}
      {c.played.length > 0 && (
        <ul>
          {c.played.map((e: any) => (
            <li key={e.eid}>
              {nm(e.owner)}: {cardName(e.id) !== e.id ? cardName(e.id) : profName(e.id)} (за {sideName(e.side)})
            </li>
          ))}
        </ul>
      )}
      <div>
        Счёт: атака <b>{c.totals.att}</b> — защита <b>{c.totals.def}</b>
        {c.forcedWinner && <> · победитель назначен: {nm(c.forcedWinner)}</>}
      </div>
    </div>
  );
}

function Log({ g, nm }: { g: PlayerView; nm: (id: string) => string }) {
  const all = [
    ...g.log.map((e) => ({ e, mine: false })),
    ...g.privateLog.map((e) => ({ e, mine: true })),
  ].sort((a, b) => b.e.n - a.e.n);
  return (
    <div className="panel log">
      <h3>Журнал</h3>
      <div className="hint">Жёлтым — то, что видите только вы.</div>
      <ul>
        {all.map(({ e, mine }) => (
          <li key={e.n} className={mine ? 'private' : ''}>
            {logText(e, nm)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function GameOver({ g, v, nm, send }: { g: PlayerView; v: TableView; nm: (id: string) => string; send: Send }) {
  const r = g.result!;
  const isHost = v.host === v.you;
  return (
    <div className="panel prompt mine">
      <h2>Партия окончена</h2>
      <p>
        {r.winner ? (
          <>
            Победила <b>{orgName(r.winner)}</b>
          </>
        ) : r.reason === 'abandoned' ? (
          <>Партия прервана без победителя: {(r.left ?? []).map(nm).join(', ')} не вернулся за 5 минут</>
        ) : (
          'Без победителя'
        )}
        {r.by && <> (объявлял: {nm(r.by)})</>}
      </p>
      <table>
        <tbody>
          {g.players.map((p) => (
            <tr key={p.id}>
              <td>
                <b>{p.name}</b>
              </td>
              <td>{orgName(p.affiliation)}</td>
              <td>{p.profession ? profName(p.profession) : ''}</td>
              <td>{(p.hand ?? []).map(cardName).join(', ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {isHost ? (
        <p>
          <button onClick={() => send('start', { timersOn: v.timersOn })}>Новая партия (те же места)</button>{' '}
          <button onClick={() => send('toLobby')}>Вернуться в лобби</button>
        </p>
      ) : (
        <p className="hint">Новую партию начинает хозяин стола.</p>
      )}
    </div>
  );
}
