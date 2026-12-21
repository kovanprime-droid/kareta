import React, { useEffect, useRef, useState } from 'react';
import { DEFAULT_TIMERS, PEEK_SECONDS, characterIds } from '@kareta/engine';
import type { PlayerView } from '@kareta/engine';
import { savedName, savedSpectator, tableLink, useTable, TableView } from './net';
import { GAME_NAME, cardName, orgName, profName, profText } from './names';
import { setHandOrder, useHandOrder } from './handOrder';
import { Avatar, CardBack, CardPreview, GameCard, GotItButton, LONG_PRESS_MS, PHONE_QUERY, affCard, showPreview, useMedia } from './ui';
import { artUrl } from './art';
import { PromptControls, describePrompt } from './Prompt';
import { logHidden, logText } from './log';
import { play, useMuted } from './sound';
import { RulesButton } from './Rules';
import { DebugBadge, DebugPanel } from './Debug';
import { useVoice } from './voice';

type Send = (type: string, payload?: unknown) => void;

export function App() {
  const t = useTable();
  const [muted, toggleMute] = useMuted();
  const voice = useVoice(t.send, t.status, !!t.view?.spectator);
  return (
    <div className="app">
      <header>
        <h1>{GAME_NAME}</h1>
        {t.code && <span className="hint">стол {t.code}</span>}
        {t.view?.spectator && <span className="hint spectatorbadge">👁 вы зритель</span>}
        <DebugBadge v={t.view} />
        {t.view && t.view.phase !== 'lobby' && <RulesButton className="inhead" />}
        <button className="mute" onClick={toggleMute} title={muted ? 'Включить звук' : 'Выключить звук'}>
          {muted ? '🔇' : '🔊'}
        </button>
        {t.view && <VoicePanel voice={voice} />}
      </header>
      {t.status === 'reconnecting' && (
        <div className="overlay reconnecting">
          <div className="reveal">
            <div className="reveal-title">📡 Связь с сервером прервалась</div>
            <p>Возвращаемся за стол… Ваше место ждёт вас 5 минут.</p>
            <p className="hint">Окно закроется само, когда связь восстановится.</p>
          </div>
        </div>
      )}
      {t.error && (
        <div className="error" onClick={() => t.setError(null)}>
          {t.error} <span className="hint">(нажмите, чтобы скрыть)</span>
        </div>
      )}
      {t.status === 'lost' ? (
        <Lost onRetry={() => t.join(savedName(t.code), savedSpectator(t.code))} />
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

function VoicePanel({ voice }: { voice: ReturnType<typeof useVoice> }) {
  const v = voice.state;
  const others = v.peers.filter((p) => p.id !== v.me);
  if (!v.on) {
    return (
      <span className="voice">
        <button onClick={voice.join} title="Голосовой чат прямо в игре">
          🎙 Голос
        </button>
        {v.peers.length > 0 && <span className="hint">в голосе: {v.peers.map((p) => p.name).join(', ')}</span>}
        {v.error && <span className="hint voiceerr">{v.error}</span>}
      </span>
    );
  }
  const meSpeaking = !!v.me && v.speaking.has(v.me);
  return (
    <span className="voice">
      {v.needClick && (
        <button onClick={voice.resumeAudio} title="Браузер не включил звук сам">
          🔈 Включить звук
        </button>
      )}
      {v.listenOnly ? (
        <span className="hint" title="Микрофон выключен: вы только слушаете">👂 слушаю</span>
      ) : (
        <button
          className={'voicemic' + (v.muted ? ' off' : '') + (meSpeaking ? ' speaking' : '')}
          onClick={() => voice.setMuted(!v.muted)}
          title={v.muted ? 'Включить микрофон' : 'Выключить микрофон'}
        >
          {v.muted ? '🚫 микрофон выкл.' : '🎙 микрофон вкл.'}
        </button>
      )}
      <button onClick={voice.leave} title="Выйти из голосового чата">
        Выйти из голоса
      </button>
      {v.busy && <span className="hint">подключаемся…</span>}
      {others.map((p) => (
        <span
          key={p.id}
          className={'voicepeer' + (v.speaking.has(p.id) ? ' speaking' : '')}
          title={
            v.failed.has(p.id)
              ? 'Связь с этим игроком не установилась: его сеть не пропускает звук напрямую'
              : v.silent.has(p.id)
                ? 'Связь есть, но звук от игрока не приходит. Пусть он выйдет из голоса и войдёт снова'
              : !p.talk
                ? 'Зритель: только слушает'
                : p.noMic
                  ? 'Браузер не дал доступ к микрофону: только слушает'
                  : p.muted
                  ? 'Микрофон выключен'
                  : ''
          }
        >
          {v.failed.has(p.id) || v.silent.has(p.id) ? '⚠ ' : !p.talk || p.noMic ? '👂 ' : p.muted ? '🚫 ' : v.speaking.has(p.id) ? '🔊 ' : ''}
          {p.name}
        </span>
      ))}
      {v.error && <span className="hint voiceerr">{v.error}</span>}
    </span>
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
  onJoin: (n: string, spectator?: boolean) => void;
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
      {code && (
        <>
          {' '}
          <button type="button" disabled={!ok} onClick={() => onJoin(name.trim(), true)}>
            👁 Смотреть
          </button>
        </>
      )}
      {code ? (
        <p className="hint">
          Если вы уже играли за этим столом и вылетели, введите тот же ник — вернётесь на своё место. «Смотреть» — войти
          зрителем: видно только то, что открыто всем, участвовать нельзя.{' '}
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
      {v.spectator ? (
        <p>
          Вы зритель.{' '}
          <button disabled={n >= 8} onClick={() => send('sit')}>
            Сесть за стол
          </button>
        </p>
      ) : (
        <AvatarPicker v={v} send={send} />
      )}
      <p>
        <RulesButton />
      </p>
      <p>За столом {n} из 8 (нужно минимум 3):</p>
      <ul>
        {v.seats.map((s) => (
          <li key={s.id}>
            {s.bot && '🤖 '}
            {s.name}
            {s.id === v.you && ' (вы)'}
            {s.id === v.host && ' — хозяин стола'}
            {s.bot && isHost && (
              <button className="botremove" title="Убрать бота" onClick={() => send('removeBot', { id: s.id })}>
                ✕
              </button>
            )}
          </li>
        ))}
      </ul>
      {isHost && (
        <p>
          <button disabled={n >= 8} onClick={() => send('addBot')}>
            🤖 Добавить бота
          </button>
        </p>
      )}
      <Spectators v={v} />
      {isHost ? (
        <>
          <label>
            <input type="checkbox" checked={timersOn} onChange={(e) => setTimersOn(e.target.checked)} /> Таймеры включены
          </label>
          <p className="hint">Для игры одному в нескольких вкладках таймеры удобнее выключить.</p>
          <label>
            <input type="checkbox" checked={!!v.esChe} onChange={(e) => send('esChe', { on: e.target.checked })} /> Есть чё?
          </label>
          <p className="hint">Добавляет действие «Есть чё? (Атака)»: остальные решают, вмешиваться ли в стычку.</p>
          <label>
            <input type="checkbox" checked={!!v.peekLog} onChange={(e) => send('peekLog', { on: e.target.checked })} /> Лог подсмотров
          </label>
          <p className="hint">Отдельное окошко «кто чью принадлежность смотрел»: только факт, без самой принадлежности.</p>
          <TimerSettings v={v} send={send} editable={timersOn} />
          <button disabled={n < 3} onClick={() => send('start', { timersOn })}>
            Начать партию
          </button>
          <DebugPanel v={v} timersOn={timersOn} send={send} />
        </>
      ) : (
        <>
          <TimerSettings v={v} send={send} />
          <p className="hint">«Есть чё?»: {v.esChe ? 'включено' : 'выключено'}</p>
          <p className="hint">Лог подсмотров: {v.peekLog ? 'включён' : 'выключен'}</p>
          <p>Ждём, когда хозяин стола начнёт партию.</p>
        </>
      )}
    </div>
  );
}

/** Список зрителей стола (решение 9.1). */
function Spectators({ v }: { v: TableView }) {
  if (!v.spectators.length) return null;
  return (
    <p className="hint spectators">
      👁 Зрители: {v.spectators.map((x) => x.name + (x.id === v.you ? ' (вы)' : '')).join(', ')}
    </p>
  );
}

const TIMER_LABELS: [keyof typeof DEFAULT_TIMERS, string][] = [
  ['turn', 'Ход'],
  ['tradeResponse', 'Ответ на обмен'],
  ['support', 'Выбор стороны в стычке'],
  ['reaction', 'Окна реакции'],
  ['choice', 'Решения (свойства карт, выбор победителя и т. п.)'],
];
const TIMER_MIN = 5;
const TIMER_MAX = 600;

/** Таймеры стола: хозяин меняет до начала партии, остальные видят значения. */
function TimerSettings({ v, send, editable }: { v: TableView; send: Send; editable?: boolean }) {
  const isHost = v.host === v.you && editable !== undefined;
  const [draft, setDraft] = useState<Record<string, string>>({});
  const timers = v.timers ?? DEFAULT_TIMERS;
  const isDefault = TIMER_LABELS.every(([k]) => timers[k] === DEFAULT_TIMERS[k]);
  const change = (k: string, raw: string) => {
    setDraft({ ...draft, [k]: raw });
    const n = Number(raw);
    if (raw !== '' && Number.isInteger(n) && n >= TIMER_MIN && n <= TIMER_MAX) send('timers', { values: { [k]: n } });
  };
  return (
    <div className={'timerset' + (isHost && !editable ? ' off' : '')}>
      <div className="timerset-head">
        <b>Таймеры, секунды</b>
        {isHost && (
          <button
            disabled={isDefault}
            onClick={() => {
              setDraft({});
              send('timers', { values: { ...DEFAULT_TIMERS } });
            }}
          >
            Сбросить
          </button>
        )}
      </div>
      {TIMER_LABELS.map(([k, label]) => {
        const raw = draft[k] ?? String(timers[k]);
        const n = Number(raw);
        const bad = !(Number.isInteger(n) && n >= TIMER_MIN && n <= TIMER_MAX);
        return (
          <label key={k} className="timerrow">
            <span>{label}</span>
            {isHost ? (
              <input
                type="number"
                min={TIMER_MIN}
                max={TIMER_MAX}
                value={raw}
                className={bad ? 'bad' : ''}
                disabled={!editable}
                onChange={(e) => change(k, e.target.value)}
                onBlur={() => setDraft(({ [k]: _, ...rest }) => rest)}
              />
            ) : (
              <b>{timers[k]}</b>
            )}
            {timers[k] !== DEFAULT_TIMERS[k] && <span className="hint">по умолчанию {DEFAULT_TIMERS[k]}</span>}
          </label>
        );
      })}
      {isHost && <div className="hint">От {TIMER_MIN} до {TIMER_MAX} секунд. Ожидание отключившегося игрока (5 минут) не настраивается.</div>}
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

function useSounds(g: PlayerView | null | undefined) {
  const prev = useRef<{ turn: string; status: string; trade: number; logN: number } | null>(null);
  useEffect(() => {
    if (!g) return;
    const myTurn = g.status === 'playing' && g.currentPlayer === g.you ? `${g.turnNumber}` : '';
    const trade = g.prompt?.mine && g.prompt.kind === 'tradeResponse' ? g.prompt.timerId : -1;
    const logN = g.log.length ? g.log[g.log.length - 1].n : 0;
    const p = prev.current;
    prev.current = { turn: myTurn, status: g.status, trade, logN };
    if (!p) return; // первый показ (в том числе после переподключения) — без звуков
    if (g.status === 'finished' && p.status !== 'finished') return play('gameover');
    if (g.log.some((e: any) => e.n > p.logN && e.type === 'attack' && e.defender === g.you)) play('attack');
    else if (trade !== -1 && trade !== p.trade) play('trade');
    else if (myTurn && myTurn !== p.turn) play('turn');
  });
}

/**
 * Горячие клавиши: кнопка с data-hotkey="<код клавиши>" нажимается этой клавишей.
 * Код клавиши не зависит от раскладки (A работает и на русской раскладке). Окно поверх стола — в приоритете.
 */
function useHotkeys() {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
      if (document.querySelector('.rules-overlay')) return; // пока открыты правила, клавиши игры не работают
      const all = [...document.querySelectorAll<HTMLButtonElement>(`button[data-hotkey="${e.code}"]`)].filter(
        (b) => !b.disabled && b.offsetParent !== null,
      );
      const btn = all.find((b) => b.closest('.overlay')) ?? all[0];
      if (!btn) return;
      e.preventDefault();
      (document.activeElement as HTMLElement | null)?.blur?.();
      btn.click();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
}

/**
 * Панель решения не должна прятаться под закреплённой снизу панелью руки:
 * при новом запросе (и когда панель меняет размер) прокручиваем страницу так, чтобы она была видна целиком.
 */
function useKeepVisible(key: string) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const r = el.getBoundingClientRect();
      const hand = document.querySelector('.mine-area');
      const bottom = hand ? hand.getBoundingClientRect().top : window.innerHeight;
      const top = 8;
      if (r.bottom > bottom - 8) window.scrollBy({ top: Math.min(r.bottom - bottom + 12, r.top - top), behavior: 'smooth' });
      else if (r.top < top) window.scrollBy({ top: r.top - top, behavior: 'smooth' });
    };
    fit();
    const ro = new ResizeObserver(() => fit());
    ro.observe(el);
    return () => ro.disconnect();
  }, [key]);
  return ref;
}

function Game({ v, send, skew }: { v: TableView; send: Send; skew: number }) {
  const g = v.game;
  const now = useNow(skew);
  useSounds(g);
  useHotkeys();
  const phone = useMedia(PHONE_QUERY);
  const gp = g?.prompt;
  const dialogRef = useKeepVisible(gp ? `${gp.timerId}:${gp.kind}:${gp.mine}` : '');
  if (!g) return <div className="panel">Вы не участвуете в этой партии.</div>;
  const nm = (id: string) => g.players.find((p) => p.id === id)?.name ?? v.seats.find((s) => s.id === id)?.name ?? id;
  const left = v.deadline ? Math.max(0, Math.ceil((v.deadline - now) / 1000)) : null;
  // Места по кругу: вы всегда внизу, дальше по порядку мест по часовой стрелке.
  const n = g.players.length;
  const myIdx = Math.max(0, g.players.findIndex((p) => p.id === g.you));
  const angle = new Map(g.players.map((p, i) => [p.id, Math.PI / 2 + (((i - myIdx + n) % n) * 2 * Math.PI) / n]));
  const conn = new Map(v.seats.map((s) => [s.id, s.connected]));
  const c = g.combat as any;
  const role = (id: string): string | null => {
    if (c) {
      if (c.attacker === id) return '⚔ атакует';
      if (c.defender === id) return '🛡 защищается';
      const sup = c.supporters.find((x: any) => x.p === id && x.side !== 'none');
      if (sup) return sup.side === 'att' ? '⚔ за атакующего' : '🛡 за защищающегося';
    }
    if (g.trade && (g.trade.offerer === id || g.trade.partner === id || g.trade.third === id)) return '⇄ обмен';
    return null;
  };
  const p = g.prompt;
  const seat = (pl: PlayerView['players'][number]) => {
    const a = angle.get(pl.id)!;
    return (
      <Seat
        key={pl.id}
        pl={pl}
        me={pl.id === g.you}
        current={pl.id === g.currentPlayer && g.status === 'playing'}
        waiting={!!p && p.players.includes(pl.id) && g.status === 'playing'}
        offline={conn.get(pl.id) === false}
        role={role(pl.id)}
        nm={nm}
        compact={phone}
        style={{ left: `${50 + 50 * Math.cos(a)}%`, top: `${50 + 50 * Math.sin(a)}%` }}
      />
    );
  };
  const center = (
    <div className="center">
      <TableInfo g={g} nm={nm} />
      {c && <Combat g={g} nm={nm} angle={angle} />}
      {g.status === 'finished' ? (
        <GameOver g={g} v={v} nm={nm} send={send} />
      ) : (
        p && (
          <div ref={dialogRef} className={'dialog' + (p.mine ? ' mine' : '')}>
            <div className="prompthead">
              <b>{describePrompt(g, nm)}</b>
              {left !== null && <span className={'timer' + (left <= 5 ? ' low' : '')}>⏱ {left} с</span>}
            </div>
            {p.kind === 'window' && (p.public as any).window === 'afterResult' && (
              <p className="afternote">Могут быть сыграны: Кольцо с ядом, Знаток ядов или Врач</p>
            )}
            {p.mine ? (
              <PromptControls key={p.timerId + p.kind} g={g} nm={nm} send={send} />
            ) : p.kind === 'window' && (p.public as any).window === 'rum' && (p.public as any).player === g.you ? (
              <p className="rumwait">Другие игроки могут использовать Ром</p>
            ) : p.kind === 'window' ? (
              <p className="hint">Ожидайте решения других игроков…</p>
            ) : (
              <p className="hint">Ждём: {p.players.map(nm).join(', ')}</p>
            )}
          </div>
        )
      )}
    </div>
  );
  return (
    <>
      <Reveal g={g} nm={nm} onPeekDone={() => v.pause?.peek && v.pause.by === g.you && send('unpause')} />
      <TradeEffects g={g} nm={nm} />
      <CombatNotice g={g} nm={nm} />
      <CardPreview />
      {v.waiting && g.status === 'playing' && <Waiting w={v.waiting} now={now} nm={nm} />}
      {g.status === 'playing' && <PauseBar v={v} g={g} now={now} nm={nm} send={send} />}
      <Spectators v={v} />
      <div className={'board' + (phone ? ' phone' : '')}>
        <div className="tablearea">
          {phone ? (
            <>
              {/* Телефон: все за столом по кругу, как сидят; стрелки показывают направление хода. */}
              <div className="ring">
                <TurnArrows g={g} angle={angle} />
                {g.players.map(seat)}
                <Arrow g={g} angle={angle} />
              </div>
              {center}
            </>
          ) : (
            <div className="felt">
              <TurnArrows g={g} angle={angle} />
              {g.players.map(seat)}
              <Arrow g={g} angle={angle} />
              {center}
            </div>
          )}
          {g.me ? <Me g={g} me={g.me} nm={nm} /> : <p className="hint">Вы смотрите партию как зритель: видно только то, что открыто всем.</p>}
        </div>
        <div className="logs">
          <PeekLog g={g} nm={nm} />
          <Log g={g} nm={nm} />
        </div>
      </div>
    </>
  );
}

/** Стрелки направления хода между соседями по столу; Компас разворачивает их. */
function TurnArrows({ g, angle }: { g: PlayerView; angle: Map<string, number> }) {
  const n = g.players.length;
  const dir = g.direction === -1 ? -1 : 1;
  return (
    <>
      {g.players.map((pl, i) => {
        const nb = g.players[(i + 1) % n];
        let a1 = angle.get(pl.id) ?? 0;
        let a2 = angle.get(nb.id) ?? 0;
        while (a2 <= a1) a2 += 2 * Math.PI;
        const mid = (a1 + a2) / 2;
        // По часовой (порядок мест) угол растёт; стрелка смотрит по касательной в сторону хода.
        const rot = ((mid + (dir === 1 ? Math.PI / 2 : -Math.PI / 2)) * 180) / Math.PI;
        return (
          <div
            key={pl.id}
            className="turnarrow"
            style={{ left: `${50 + 50 * Math.cos(mid)}%`, top: `${50 + 50 * Math.sin(mid)}%`, transform: `translate(-50%, -50%) rotate(${rot}deg)` }}
          >
            ➜
          </div>
        );
      })}
    </>
  );
}

/**
 * Линия между двумя местами через стол: почти прямая, с небольшим изгибом.
 * Концы немного не доводим до мест, чтобы наконечники не прятались под карточками.
 * bend > 0 — изгиб к точке ref, bend < 0 — от неё. Возвращает точки ломаной и середину.
 */
function bentLine(p: number[], q: number[], ref: number[], bend: number, N = 16) {
  const k = 0.12;
  const x1 = p[0] + (q[0] - p[0]) * k;
  const y1 = p[1] + (q[1] - p[1]) * k;
  const x2 = q[0] + (p[0] - q[0]) * k;
  const y2 = q[1] + (p[1] - q[1]) * k;
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  // Нормаль к отрезку, развёрнутая к ref (если середина совпала с ref — в любую сторону).
  let nx = -(y2 - y1) / len;
  let ny = (x2 - x1) / len;
  if (nx * (ref[0] - mx) + ny * (ref[1] - my) < 0) {
    nx = -nx;
    ny = -ny;
  }
  const cx = mx + nx * len * bend;
  const cy = my + ny * len * bend;
  const at = (t: number) => [
    (1 - t) * (1 - t) * x1 + 2 * (1 - t) * t * cx + t * t * x2,
    (1 - t) * (1 - t) * y1 + 2 * (1 - t) * t * cy + t * t * y2,
  ];
  return { pts: Array.from({ length: N + 1 }, (_, i) => at(i / N)), mid: at(0.5) };
}

/** Ломаная из точек в процентах с наконечниками на обоих концах. */
function Polyline({ pts, marker }: { pts: number[][]; marker: string }) {
  const n = pts.length - 1;
  return (
    <>
      {pts.slice(1).map(([x, y], i) => (
        <line
          key={i}
          x1={`${pts[i][0]}%`}
          y1={`${pts[i][1]}%`}
          x2={`${x}%`}
          y2={`${y}%`}
          markerStart={i === 0 ? `url(#${marker})` : undefined}
          markerEnd={i === n - 1 ? `url(#${marker})` : undefined}
        />
      ))}
    </>
  );
}

/** Двойная стрелка между участниками обмена или стычки: через стол, почти по прямой с небольшим изгибом. */
function Arrow({ g, angle }: { g: PlayerView; angle: Map<string, number> }) {
  const c = g.combat as any;
  if (!c && g.trade?.third) return <TriArrow ids={[g.trade.offerer, g.trade.partner, g.trade.third]} angle={angle} />;
  const pair: [string, string, string] | null = c ? [c.attacker, c.defender, '⚔'] : g.trade ? [g.trade.offerer, g.trade.partner, '⇄'] : null;
  if (!pair) return null;
  const R = 0.78;
  const pt = (id: string) => {
    const a = angle.get(id) ?? 0;
    return [50 + 50 * R * Math.cos(a), 50 + 50 * R * Math.sin(a)];
  };
  const { pts, mid } = bentLine(pt(pair[0]), pt(pair[1]), [50, 50], 0.12);
  const kind = c ? 'att' : 'trade';
  return (
    <>
      <svg className={'arrow ' + kind} width="100%" height="100%">
        <defs>
          <marker id={'ah-' + kind} viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" className="head" />
          </marker>
        </defs>
        <Polyline pts={pts} marker={'ah-' + kind} />
      </svg>
      <div className={'arrowicon ' + kind} style={{ left: `${mid[0]}%`, top: `${mid[1]}%` }}>
        {pair[2]}
      </div>
    </>
  );
}

/** Учёный или Перекупщик в обмене: треугольник стрелок между тремя участниками прямо через стол. */
function TriArrow({ ids, angle }: { ids: string[]; angle: Map<string, number> }) {
  const R = 0.78;
  const pt = (id: string) => {
    const a = angle.get(id) ?? 0;
    return [50 + 50 * R * Math.cos(a), 50 + 50 * R * Math.sin(a)];
  };
  const pts = ids.map(pt);
  const cx = (pts[0][0] + pts[1][0] + pts[2][0]) / 3;
  const cy = (pts[0][1] + pts[1][1] + pts[2][1]) / 3;
  // Стороны треугольника слегка выгнуты наружу, чтобы не сходиться в центре.
  const edges = [
    [pts[0], pts[1]],
    [pts[1], pts[2]],
    [pts[2], pts[0]],
  ].map(([p, q]) => bentLine(p, q, [cx, cy], -0.08).pts);
  return (
    <>
      <svg className="arrow trade tri" width="100%" height="100%">
        <defs>
          <marker id="ah-tri" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" className="head" />
          </marker>
        </defs>
        {edges.map((e, i) => (
          <Polyline key={i} pts={e} marker="ah-tri" />
        ))}
      </svg>
      <div className="arrowicon trade" style={{ left: `${cx}%`, top: `${cy}%` }}>
        ⇄
      </div>
    </>
  );
}

/** Выбор аватарки в лобби: занятые другими недоступны; не выбрал — случайная при старте. */
function AvatarPicker({ v, send }: { v: TableView; send: Send }) {
  const mine = v.seats.find((s) => s.id === v.you)?.characterId;
  const owner = new Map(v.seats.filter((s) => s.characterId).map((s) => [s.characterId!, s]));
  return (
    <div className="avatarpick">
      <p>
        Ваша аватарка: {mine ? <b>выбрана</b> : <span className="hint">не выбрана — будет случайная</span>}
      </p>
      <div className="avatars">
        {characterIds().map((id, i) => {
          const o = owner.get(id);
          const taken = !!o && o.id !== v.you;
          const art = artUrl(id);
          return (
            <button
              key={id}
              className={'avatarbtn' + (mine === id ? ' sel' : '') + (taken ? ' taken' : '')}
              disabled={taken}
              title={taken ? `Занята: ${o!.name}` : mine === id ? 'Нажмите ещё раз, чтобы снять выбор' : 'Выбрать'}
              onClick={() => send('avatar', { id: mine === id ? null : id })}
              style={art ? { backgroundImage: `url(${art})` } : undefined}
            >
              {!art && <span>{i + 1}</span>}
              {o && <span className="owner">{o.name}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const REVEAL_TYPES = new Set(['sawInfo', 'sawAffiliation', 'sawHand', 'stole', 'stolen', 'lostCard']);

/** То, что вы только что узнали о другом игроке, — крупно поверх стола. */
function Reveal({ g, nm, onPeekDone }: { g: PlayerView; nm: (id: string) => string; onPeekDone: () => void }) {
  const latest = (): number => Math.max(0, ...g.privateLog.filter((e: any) => REVEAL_TYPES.has(e.type)).map((e) => e.n));
  const seen = useRef<number>(latest());
  const [shown, setShown] = useState<any>(null);
  useEffect(() => {
    // Багаж проигравшего победитель сразу видит в окне выбора карты — отдельное «Вы узнали» не нужно.
    const choosing = g.prompt?.mine && g.prompt.kind === 'winnerTake';
    const fresh = g.privateLog.filter((e: any) => REVEAL_TYPES.has(e.type) && e.n > seen.current && !(choosing && e.type === 'sawHand'));
    seen.current = Math.max(seen.current, latest());
    if (fresh.length) {
      seen.current = latest();
      setShown(fresh[fresh.length - 1]);
    }
  }, [g.privateLog.length]);
  if (!shown) return null;
  const e = shown;
  if (e.type === 'stole' || e.type === 'stolen' || e.type === 'lostCard')
    return (
      <div className="overlay" onClick={() => setShown(null)}>
        <div className="reveal" onClick={(ev) => ev.stopPropagation()}>
          <div className="reveal-title">
            {e.type === 'lostCard' ? (
              <>
                <b>{nm(e.to)}</b> забрал(а) у вас карту
              </>
            ) : e.type === 'stole' ? (
              <>Вы украли у {nm(e.from)}</>
            ) : (
              <>
                <b>{nm(e.by)}</b> украл(а) у вас предмет
              </>
            )}
          </div>
          <div className="reveal-body">
            <GameCard id={e.card} size="lg" />
          </div>
          <GotItButton key={e.n} onClose={() => setShown(null)} />
        </div>
      </div>
    );
  // Багаж по Грамоте или Шпиону: даём время рассмотреть, партия стоит, пока окно открыто.
  const peek = e.type === 'sawHand' && (e.via === 'privilege' || e.via === 'spy');
  const close = () => {
    setShown(null);
    if (peek) onPeekDone();
  };
  return (
    <div className="overlay" onClick={close}>
      <div className={'reveal' + (e.cards ? ' withhand' : '')} onClick={(ev) => ev.stopPropagation()}>
        <div className="reveal-title">
          Вы узнали: <b>{nm(e.player)}</b>
        </div>
        <div className="reveal-body">
          {e.affiliation && (
            <div className="reveal-org">
              <div className="hint">принадлежность</div>
              <GameCard id={affCard(e.affiliation)} size="lg" />
            </div>
          )}
          {e.profession && (
            <div>
              <div className="hint">профессия</div>
              <GameCard id={e.profession} prof size="lg" />
            </div>
          )}
          {e.cards && (
            <div className="reveal-hand">
              <div className="hint">багаж{e.hiddenOne ? ' (+1 спрятана Шкатулкой)' : ''}</div>
              <div className="handcards">
                {e.cards.length ? e.cards.map((c: string, i: number) => <GameCard key={i} id={c} />) : <span className="hint">пусто</span>}
              </div>
            </div>
          )}
        </div>
        <GotItButton key={e.n} seconds={peek ? PEEK_SECONDS : 3} onClose={close} />
      </div>
    </div>
  );
}

const NOTICE_TYPES = new Set(['doctorCancel', 'winnerTookNothing', 'willGiven', 'imitatorAlly', 'rum', 'hammer']);

/** Итог стычки, который должны увидеть все: победитель ничего не взял / проигравший отдал Завещание. */
function CombatNotice({ g, nm }: { g: PlayerView; nm: (id: string) => string }) {
  const log = g.log as any[];
  const latest = (): number => Math.max(0, ...log.filter((e) => NOTICE_TYPES.has(e.type)).map((e) => e.n));
  const seen = useRef<number>(latest());
  const [shown, setShown] = useState<any>(null);
  useEffect(() => {
    const fresh = log.filter((e) => NOTICE_TYPES.has(e.type) && e.n > seen.current);
    if (fresh.length) {
      seen.current = latest();
      setShown(fresh[fresh.length - 1]);
    }
  }, [log.length]);
  if (!shown) return null;
  const e = shown;
  return (
    <div className="overlay" onClick={() => setShown(null)}>
      <div className="reveal" onClick={(ev) => ev.stopPropagation()}>
        <div className="reveal-title">
          {e.type === 'doctorCancel' ? (
            <>
              🩺 <b>{nm(e.player)}</b> играет Врача: последствия стычки отменены
            </>
          ) : e.type === 'hammer' ? (
            <>
              ⚒ <b>{nm(e.player)}</b> использует Молот
            </>
          ) : e.type === 'rum' ? (
            <>
              «{profName(e.cancels)}» не сыграл
            </>
          ) : e.type === 'imitatorAlly' ? (
            <>
              🎭 Подражатель <b>{nm(e.player)}</b> скопировал(а) союзника <b>{nm(e.target)}</b>!
            </>
          ) : e.type === 'willGiven' ? (
            <>
              <b>{nm(e.from)}</b> отдаёт Завещание → <b>{nm(e.to)}</b>
            </>
          ) : (
            <>
              <b>{nm(e.player)}</b> ничего не взял(а)
            </>
          )}
        </div>
        {e.type === 'imitatorAlly' && (
          <div className="reveal-body imitally">
            <div className="imitally-who">
              <AvatarOf g={g} id={e.player} />
              <div>{nm(e.player)}</div>
            </div>
            {e.profession && <GameCard id={e.profession} prof size="lg" />}
            <div className="imitally-who">
              <AvatarOf g={g} id={e.target} />
              <div>{nm(e.target)}</div>
            </div>
            <div className="hint imitally-note">Они в одной команде. Оба меняют профессии на новые из колоды.</div>
          </div>
        )}
        {e.type === 'willGiven' && (
          <div className="reveal-body">
            <GameCard id="will" size="lg" />
          </div>
        )}
        {e.type === 'hammer' && (
          <div className="reveal-body">
            <HammerPile size="lg" />
            <div className="hint">
              <b>{nm(e.player)}</b> уничтожает один свой предмет: он навсегда уходит из игры рубашкой вверх вместе с Молотом. В этот ход —
              только пропуск.
            </div>
          </div>
        )}
        {e.type === 'rum' && (
          <div className="reveal-body">
            <GameCard id="rum" size="lg" />
            <div className="hint">
              Ром сыграл(а) <b>{nm(e.player)}</b> против <b>{nm(e.target)}</b>
            </div>
          </div>
        )}
        <GotItButton key={e.n} seconds={e.type === 'imitatorAlly' ? 10 : 3} onClose={() => setShown(null)} />
      </div>
    </div>
  );
}

/** Молот лицом вверх, под ним уничтоженный предмет рубашкой вверх. */
function HammerPile({ size = 'sm' }: { size?: 'sm' | 'lg' }) {
  return (
    <div className={'hammerpile ' + size}>
      <CardBack />
      <GameCard id="hammer" size={size} />
    </div>
  );
}

function AvatarOf({ g, id }: { g: PlayerView; id: string }) {
  const pl = g.players.find((p) => p.id === id);
  return pl ? <Avatar id={pl.characterId} /> : null;
}

/** После обмена: всем показываем, кто какое обменное свойство сыграл (когда все свойства разыграны). */
function TradeEffects({ g, nm }: { g: PlayerView; nm: (id: string) => string }) {
  const log = g.log as any[];
  // Последний обмен и сыгранные после него обменные свойства.
  const collect = (): { key: number; effects: any[] } | null => {
    let start = -1;
    for (let i = log.length - 1; i >= 0; i--) if (log[i].type === 'tradeDone') { start = i; break; }
    if (start < 0) return null;
    const effects: any[] = [];
    for (let i = start + 1; i < log.length; i++) {
      if (['tradeOffer', 'turnStart', 'attack'].includes(log[i].type)) break;
      if (log[i].type === 'tradeEffect') effects.push(log[i]);
    }
    return { key: log[start].n, effects };
  };
  // Окно закрывается для конкретного набора свойств: если между свойствами был перерыв
  // (например, перебор карт после Сумки) и после закрытия сыграно ещё одно (Зеркало),
  // окно появится снова. Уже прошедший обмен (до открытия страницы) не показываем.
  const stamp = (c: { key: number; effects: any[] } | null) => (c ? c.key + ':' + c.effects.length : '');
  const [closed, setClosed] = useState<string>(() => stamp(collect()));
  const cur = collect();
  if (!cur) return null;
  const { key, effects } = cur;
  const close = () => setClosed(stamp(cur));
  if (closed === stamp(cur)) return null;
  if (!effects.length || g.prompt?.kind === 'tradeEffect') return null;
  return (
    <div className="overlay" onClick={close}>
      <div className="reveal" onClick={(ev) => ev.stopPropagation()}>
        <div className="reveal-title">Обменные свойства</div>
        <div className="teffects">
          {effects.map((e) => (
            <div key={e.n} className="teffect">
              <b>{nm(e.player)}</b> играет
              {e.viaMirror ? (
                <div className="mirrorstack" title="Зеркало копирует свойство карты">
                  <GameCard id="mirror" />
                  <GameCard id={e.card} size="sm" className="mirrorcopy" />
                </div>
              ) : (
                <GameCard id={e.card} />
              )}
              {e.viaMirror && <span className="hint">Зеркало копирует «{cardName(e.card)}»</span>}
            </div>
          ))}
        </div>
        <GotItButton key={key + ':' + effects.length} onClose={close} />
      </div>
    </div>
  );
}

function Seat({
  pl,
  me,
  current,
  waiting,
  offline,
  role,
  style,
  compact,
  nm,
}: {
  nm: (id: string) => string;
  pl: PlayerView['players'][number];
  me: boolean;
  current: boolean;
  waiting: boolean;
  offline: boolean;
  role: string | null;
  style?: React.CSSProperties;
  compact?: boolean;
}) {
  const backs = Math.min(pl.handCount, compact ? 1 : 8);
  return (
    <div className={'seat' + (me ? ' me' : '') + (current ? ' current' : '') + (offline ? ' offline' : '')} style={style}>
      <div className="avwrap">
        <Avatar id={pl.characterId} shield={!!role && role.startsWith('🛡')} />
        {pl.isMagister && (
          <span className="x2badge" title="Магистр: в стычке атака и защита ×2">
            ×2
          </span>
        )}
      </div>
      {!me && (
        <div className="seatprof" title={pl.profession ? undefined : 'Профессия скрыта'}>
          {pl.profession ? <GameCard id={pl.profession} prof size="sm" /> : <CardBack kind="profession" />}
          {pl.imitatorOf && (
            <span className="imitbadge" title={`Подражатель: копия профессии игрока ${nm(pl.imitatorOf)}`}>
              🎭
            </span>
          )}
        </div>
      )}
      <div className="seatbody">
        <div className="seatname">
          {current && '▶ '}
          <span style={pl.color ? { color: pl.color } : undefined}>{pl.name}</span>
          {me && ' (вы)'}
          {pl.isMagister && ' 👑'}
          {waiting && <span title="Ждём решения"> ⏳</span>}
        </div>
        {!me && (
          <div className="backs" title={`Карт в руке: ${pl.handCount}`}>
            {Array.from({ length: backs }, (_, i) => (
              <CardBack key={i} style={{ marginLeft: i ? -26 : 0 }} />
            ))}
            <span className="count">{pl.handCount}</span>
          </div>
        )}
        <div className="seatinfo">
          {me && pl.profession && (
            <span className="profbadge" title={profText(pl.profession)}>
              {pl.imitatorOf ? '🎭' : '⚜'} {profName(pl.profession)}
            </span>
          )}
        </div>
        {role && <div className="role">{role}</div>}
        {offline && <div className="off">отключён</div>}
      </div>
    </div>
  );
}

/** Пауза: любой игрок ставит её на 5 минут, снять раньше может только он сам. */
function PauseBar({ v, g, now, nm, send }: { v: TableView; g: PlayerView; now: number; nm: (id: string) => string; send: Send }) {
  const mmss = (until: number) => {
    const sec = Math.max(0, Math.ceil((until - now) / 1000));
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  };
  if (v.pause?.peek)
    return (
      <div className="panel waiting pausebar">
        ⏸ Игра стоит: <b>{nm(v.pause.by)}</b> смотрит чужой багаж. Продолжится через <b>{mmss(v.pause.deadline)}</b>.{' '}
        {v.pause.by === g.you && <button onClick={() => send('unpause')}>Продолжить игру</button>}
      </div>
    );
  if (v.pause)
    return (
      <div className="panel waiting pausebar">
        ⏸ Пауза. Поставил: <b>{nm(v.pause.by)}</b>. Снимется сама через <b>{mmss(v.pause.deadline)}</b>.{' '}
        {v.pause.by === g.you && <button onClick={() => send('unpause')}>Снять с паузы</button>}
      </div>
    );
  if (!g.me) return null;
  const cd = v.pauseCooldown && v.pauseCooldown > now ? v.pauseCooldown : null;
  return (
    <div className="pausebtn">
      <button disabled={!!cd} onClick={() => send('pause')} title="Остановить партию на 5 минут">
        ⏸ Пауза{cd ? ` (через ${mmss(cd)})` : ''}
      </button>
    </div>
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
    <div className="tableinfo">
      <div className="decks">
        <div className="deck" title="Колода багажа">
          {g.deckCount > 0 ? <CardBack /> : <div className="gcard sm emptyslot">пусто</div>}
          <span>
            Багаж: <b className="deckcount">{g.deckCount}</b>
          </span>
        </div>
        <div className="deck" title="Колода профессий">
          {g.professionDeckCount > 0 ? <CardBack kind="profession" /> : <div className="gcard sm emptyslot prof">пусто</div>}
          <span>
            Профессии: <b className="deckcount">{g.professionDeckCount}</b>
          </span>
        </div>
        <div className="deck" title="Карта принадлежности на столе">
          {!g.table.hasCard ? (
            <span className="hint">нет карты принадлежности</span>
          ) : g.table.revealed ? (
            <GameCard id={affCard(g.table.org)} size="sm" />
          ) : (
            <CardBack kind="affiliation" />
          )}
          <span>Принадлежность</span>
        </div>
        {g.hammer && (
          <div className="deck" title={`Молот сыграл(а) ${nm(g.hammer)}. Под ним уничтоженный предмет рубашкой вверх`}>
            <HammerPile />
            <span>Молот · {nm(g.hammer)}</span>
          </div>
        )}
      </div>
      <div className="hint">
        Ход №{g.turnNumber} · ходит <b>{nm(g.currentPlayer)}</b> · {g.direction === 1 ? 'по часовой ↻' : 'против часовой ↺'} · предел руки {g.handLimit}
        {g.parliament && ' · ⚑ Парламентёр: атаки запрещены'}
        {g.compassLocked && ' · Компас заблокирован'}
      </div>
    </div>
  );
}

function Me({ me: m, nm }: { g: PlayerView; me: NonNullable<PlayerView['me']>; nm: (id: string) => string }) {
  // Порядок карт в руке — только у вас в браузере: перетаскивайте карты мышью.
  const order = useHandOrder();
  const setOrder = setHandOrder;
  const [drag, setDrag] = useState<string | null>(null);
  const pos = (u: string) => {
    const i = order.indexOf(u);
    return i < 0 ? Infinity : i;
  };
  const ordered = [...m.hand].sort((a, b) => pos(a.uid) - pos(b.uid));
  const latest = useRef(ordered);
  latest.current = ordered;
  const touch = useMedia('(hover: none)');
  const handRef = useRef<HTMLDivElement>(null);
  const [ghost, setGhost] = useState<{ id: string; x: number; y: number } | null>(null);
  // Телефон: зажал — карта крупно; зажал и потащил — карта переезжает на новое место в руке.
  useEffect(() => {
    const el = handRef.current;
    if (!touch || !el) return;
    let st: { uid: string; id: string; x: number; y: number; t: number; fired: boolean; dragging: boolean } | null = null;
    const slotAt = (t: EventTarget | null) => (t instanceof Element ? (t.closest('.dragslot') as HTMLElement | null) : null);
    const start = (e: TouchEvent) => {
      const slot = slotAt(e.target);
      if (!slot || e.touches.length !== 1) return;
      const p = e.touches[0];
      const uid = slot.dataset.uid!;
      const s = { uid, id: slot.dataset.id!, x: p.clientX, y: p.clientY, t: 0, fired: false, dragging: false };
      s.t = window.setTimeout(() => {
        s.fired = true;
        showPreview({ id: s.id, prof: false, modal: true });
      }, LONG_PRESS_MS);
      st = s;
    };
    const move = (e: TouchEvent) => {
      if (!st) return;
      const p = e.touches[0];
      const d = Math.hypot(p.clientX - st.x, p.clientY - st.y);
      if (!st.fired) {
        // Сдвинул палец раньше, чем открылась карта, — это прокрутка страницы.
        if (d > 10) {
          clearTimeout(st.t);
          st = null;
        }
        return;
      }
      e.preventDefault(); // карта уже «в руке»: страница не прокручивается
      if (!st.dragging && d > 12) {
        st.dragging = true;
        showPreview(null);
        setDrag(st.uid);
      }
      if (!st.dragging) return;
      setGhost({ id: st.id, x: p.clientX, y: p.clientY });
      // Новое место — по ближайшему центру карты под пальцем.
      const slots = [...el.querySelectorAll<HTMLElement>('.dragslot')];
      let best = -1;
      let bestD = Infinity;
      slots.forEach((s, i) => {
        const r = s.getBoundingClientRect();
        const dd = Math.hypot(p.clientX - (r.left + r.width / 2), p.clientY - (r.top + r.height / 2));
        if (dd < bestD) {
          bestD = dd;
          best = i;
        }
      });
      const ids = latest.current.map((x) => x.uid);
      const from = ids.indexOf(st.uid);
      if (best >= 0 && from >= 0 && best !== from) {
        ids.splice(from, 1);
        ids.splice(best, 0, st.uid);
        setOrder(ids);
      }
    };
    const end = (e: TouchEvent) => {
      if (!st) return;
      clearTimeout(st.t);
      if (st.dragging) {
        setDrag(null);
        setGhost(null);
      }
      if (st.fired) e.preventDefault(); // не превращать отпускание в нажатие
      else if (!st.dragging) showPreview({ id: st.id, prof: false, modal: true }); // короткое касание — тоже крупно
      st = null;
    };
    const cancel = () => {
      if (st) clearTimeout(st.t);
      st = null;
      setDrag(null);
      setGhost(null);
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end, { passive: false });
    el.addEventListener('touchcancel', cancel);
    const noMenu = (e: Event) => e.preventDefault();
    el.addEventListener('contextmenu', noMenu);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', cancel);
      el.removeEventListener('contextmenu', noMenu);
    };
  }, [touch]);
  return (
    <div className="mine-area">
      <div className="mestatus">
        {m.isMagister && <span>👑 вы Магистр</span>}
        {m.bribe && (
          <span>Взятка: {m.bribe.role === 'bribed' ? `вас подкупил(а) ${nm(m.bribe.other)}` : `вы подкупили ${nm(m.bribe.other)}`}</span>
        )}
      </div>
      <div className="myhand">
        <div className="myaff">
          <GameCard id={affCard(m.affiliation)} />
          <div className="hint">принадлежность</div>
        </div>
        <div className="myprof">
          <div className="imitwrap">
            <GameCard id={m.profession.id} prof dim={m.profession.used} />
            {m.profession.imitator && !m.profession.imitator.pending && (
              <span className="imitbadge" title={`Подражатель: копия профессии игрока ${nm(m.profession.imitator.of)}`}>
                🎭
              </span>
            )}
          </div>
          <div className="hint">
            {m.profession.imitator && !m.profession.imitator.pending && `🎭 копия (${nm(m.profession.imitator.of)}), `}
            {m.profession.revealed ? 'открыта' : 'скрыта'}
            {m.profession.used ? ', использована' : ''}
          </div>
        </div>
        <div className="handcards" ref={handRef} style={{ ['--n' as any]: m.hand.length }}>
          {ordered.map((c) => (
            <div
              key={c.uid}
              data-uid={c.uid}
              data-id={c.id}
              draggable={!touch}
              className={'dragslot' + (drag === c.uid ? ' dragging' : '')}
              onDragStart={(e) => {
                setDrag(c.uid);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragEnd={() => setDrag(null)}
              onDragOver={(e) => {
                e.preventDefault();
                if (drag && drag !== c.uid) {
                  const ids = ordered.map((x) => x.uid).filter((u) => u !== drag);
                  ids.splice(ids.indexOf(c.uid) + (ordered.findIndex((x) => x.uid === drag) < ordered.findIndex((x) => x.uid === c.uid) ? 1 : 0), 0, drag);
                  setOrder(ids);
                }
              }}
            >
              <GameCard id={c.id} nopreview={touch} />
            </div>
          ))}
          {m.hand.length === 0 && <span className="hint">У вас нет карт багажа</span>}
        </div>
        {ghost && (
          <div className="dragghost" style={{ left: ghost.x, top: ghost.y }}>
            <GameCard id={ghost.id} nopreview />
          </div>
        )}
      </div>
    </div>
  );
}

function Combat({ g, nm, angle }: { g: PlayerView; nm: (id: string) => string; angle: Map<string, number> }) {
  const c = g.combat as any;
  const fighter = (pid: string, sd: 'att' | 'def', main: boolean) => {
    const ch = g.players.find((p) => p.id === pid)?.characterId;
    const art = ch && ((sd === 'def' && artUrl(ch + '_back')) || artUrl(ch));
    return (
      <div key={pid} className={'fighter ' + (main ? 'main' : 'sup')}>
        <div className="favatar" style={art ? { backgroundImage: `url(${art})` } : undefined}>
          {!art && (sd === 'att' ? '⚔' : '🛡')}
          {g.players.find((p) => p.id === pid)?.isMagister && (
            <span className="x2badge" title="Магистр: очки ×2">
              ×2
            </span>
          )}
        </div>
        <div className="fname">{nm(pid)}</div>
      </div>
    );
  };
  const side = (sd: 'att' | 'def') => (
    <div className={'cside ' + sd}>
      {/* Поддержка атакующего — слева от него, защищающегося — справа; главные бойцы ближе к центру. */}
      <div className="fighters">
        {sd === 'def' && fighter(c.defender, sd, true)}
        {c.supporters.filter((s: any) => s.side === sd).map((s: any) => fighter(s.p, sd, false))}
        {sd === 'att' && fighter(c.attacker, sd, true)}
      </div>
      <div className="cplayed">
        {c.played
          .filter((e: any) => e.side === sd)
          .map((e: any) => {
            const a = angle.get(e.owner) ?? Math.PI / 2;
            const isItem = cardName(e.id) !== e.id;
            return (
              <div key={e.eid} className="flyin" style={{ ['--fx' as any]: `${Math.cos(a) * 320}px`, ['--fy' as any]: `${Math.sin(a) * 220}px` }}>
                <GameCard id={e.id} prof={!isItem} size="sm" />
                <div className="owner">{nm(e.owner)}</div>
              </div>
            );
          })}
      </div>
    </div>
  );
  return (
    <div className="combat">
      <div className="cscore">
        <span className="att">⚔ {c.totals.att}</span>
        <span className="cs-title">Стычка</span>
        <span className="def">{c.totals.def} 🛡</span>
      </div>
      <div className="csides">
        {side('att')}
        <div className="vs">VS</div>
        {side('def')}
      </div>
      {c.played.some((e: any) => e.side !== 'att' && e.side !== 'def') && (
        <div className="cplayed">
          {c.played
            .filter((e: any) => e.side !== 'att' && e.side !== 'def')
            .map((e: any) => (
              <div key={e.eid} className="flyin">
                <GameCard id={e.id} prof={cardName(e.id) === e.id} size="sm" />
                <div className="owner">{nm(e.owner)}</div>
              </div>
            ))}
        </div>
      )}
      {(c.removed.length > 0 || c.forcedWinner) && (
        <div className="hint">
          {c.removed.length > 0 && <>Сняты: {c.removed.map(nm).join(', ')}. </>}
          {c.forcedWinner && <>Победитель назначен: {nm(c.forcedWinner)}.</>}
        </div>
      )}
    </div>
  );
}

/** Ники в журнале — цветом игрока. В тексте имена помечены как \u0001id\u0002. */
function colorNames(text: string, g: PlayerView, nm: (id: string) => string): React.ReactNode[] {
  return text.split(/\u0001(.*?)\u0002/).map((part, i) => {
    if (i % 2 === 0) return part;
    const color = g.players.find((p) => p.id === part)?.color;
    return (
      <b key={i} className="nick" style={color ? { color } : undefined}>
        {nm(part)}
      </b>
    );
  });
}

/** Лог подсмотров: кто чью принадлежность смотрел (если включён в лобби — иначе записей нет). */
function PeekLog({ g, nm }: { g: PlayerView; nm: (id: string) => string }) {
  // После Философа принадлежности перемешаны — показываем только записи после последнего перемешивания.
  const reset = Math.max(0, ...g.log.filter((e) => e.type === 'peekReset').map((e) => e.n));
  const peeks = g.log.filter((e) => e.type === 'peek' && e.n > reset).sort((a, b) => b.n - a.n);
  // Свёрнут ли лог — запоминаем в браузере.
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem('peekLogCollapsed') !== '1';
    } catch {
      return true;
    }
  });
  const toggle = () => {
    const next = !open;
    setOpen(next);
    try {
      localStorage.setItem('peekLogCollapsed', next ? '0' : '1');
    } catch {
      /* без localStorage просто не запоминаем */
    }
  };
  if (!peeks.length) return null;
  return (
    <div className="sidelog peeklog">
      <h3 className="peekhead">
        👁 Кто кого смотрел{!open && <span className="hint"> ({peeks.length})</span>}
        <button className="peektoggle" onClick={toggle} title={open ? 'Свернуть' : 'Развернуть'}>
          {open ? '▲ Свернуть' : '▼ Развернуть'}
        </button>
      </h3>
      {open && (
        <ul>
          {peeks.map((e) => (
            <li key={e.n}>{colorNames(logText(e, (id) => `\u0001${id}\u0002`), g, nm)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Log({ g, nm }: { g: PlayerView; nm: (id: string) => string }) {
  const all = [
    ...g.log.map((e) => ({ e, mine: false })),
    ...g.privateLog.map((e) => ({ e, mine: true })),
  ].sort((a, b) => b.e.n - a.e.n);
  return (
    <div className="sidelog">
      <h3>Журнал</h3>
      <div className="hint">Жёлтым — то, что видите только вы.</div>
      <ul>
        {all
          .filter(({ e }) => !logHidden(e))
          .map(({ e, mine }) => (
            <li key={e.n} className={mine ? 'private' : ''}>
              {colorNames(logText(e, (id) => `\u0001${id}\u0002`), g, nm)}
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
    <div className="dialog mine">
      <h2>Партия окончена</h2>
      <p>
        {r.winner && r.by && r.reason !== 'declared' ? (
          <>
            <b>{nm(r.by)}</b> совершил(а) ошибку. Побеждает <b>{orgName(r.winner)}</b>
          </>
        ) : r.winner ? (
          <>
            Побеждает <b>{orgName(r.winner)}</b>
          </>
        ) : r.reason === 'abandoned' ? (
          <>Партия прервана без победителя: {(r.left ?? []).map(nm).join(', ')} не вернулся за 5 минут</>
        ) : (
          'Без победителя'
        )}
        {r.by && r.reason === 'declared' && <> (объявлял(а): {nm(r.by)})</>}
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
              <td>
                <div className="handcards">
                  {(p.hand ?? []).length ? (p.hand ?? []).map((c: string, i: number) => <GameCard key={i} id={c} size="sm" />) : <span className="hint">пусто</span>}
                </div>
              </td>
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
