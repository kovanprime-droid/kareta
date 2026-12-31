import { sortByHand, useHandOrder } from './handOrder';
// Панель решения: что сейчас нужно сделать этому игроку.
import { useEffect, useState } from 'react';
import type { PlayerView } from '@kareta/engine';
import { ALL_LUGGAGE, cardName, profName, profText, sideName } from './names';
import { CardLabel, CardSelect, ConfirmButton, GameCard, PlayerButtons, PlayerSelect, ProfLabel } from './ui';

type Send = (type: string, payload?: unknown) => void;
type Ctx = { g: PlayerView; nm: (id: string) => string; act: (a: unknown) => void };
type Any = Record<string, any>;

const WINDOW_TEXT: Record<string, string> = {
  rum: 'Вскрыта профессия. Можно сыграть Ром, чтобы отменить её.',
  tradeIntervene: 'Окно вмешательства в обмен (Перекупщик, Учёный).',
  combat: 'Розыгрыш стычки: участники играют предметы и профессии.',
  afterResult: 'Окно после подсчёта стычки (Кольцо с ядом, Знаток ядов, Врач).',
  afterWinner: 'Окно после действия победителя (Страховщик).',
};

/** Что происходит сейчас — видят все. */
export function describePrompt(g: PlayerView, nm: (id: string) => string): string {
  const p = g.prompt;
  if (!p) return '';
  const pub = p.public as Any;
  switch (p.kind) {
    case 'turn':
      return `Ход игрока ${nm(pub.player)} (${pub.step === 'end' ? 'конец хода' : pub.step === 'start' ? 'начало хода' : 'действие'})`;
    case 'window':
      if (pub.window === 'rum') return `${nm(pub.player)} вскрывает «${profName(pub.profession)}». Можно сыграть Ром.`;
      if (pub.window === 'tradeIntervene') return `Обмен ${nm(pub.from)} ↔ ${nm(pub.to)}: окно вмешательства`;
      if (pub.window === 'afterResult') {
        const w = pub.forcedWinner ?? (pub.totals?.att > pub.totals?.def ? pub.attacker : pub.totals?.def > pub.totals?.att ? pub.defender : null);
        const res = w === pub.attacker ? `Победа атаки (${nm(w)})` : w === pub.defender ? `Победа защиты (${nm(w)})` : 'Ничья';
        return `Результат стычки: ${res}`;
      }
      return WINDOW_TEXT[pub.window] ?? 'Окно реакции';
    case 'tradeResponse':
      return `${nm(pub.to)} отвечает на обмен от ${nm(pub.from)}`;
    case 'defenderPriest':
      return `${nm(pub.defender)} решает, как встретить атаку`;
    case 'tieClairvoyant':
      return `Ничья. ${nm(pub.attacker)} берёт карту багажа`;
    case 'quietPoll':
      return `Есть чё? ${nm(pub.attacker)} атакует ${nm(pub.defender)}`;
    case 'support':
      return `${nm(pub.player)} выбирает, кого поддержать`;
    case 'priestGive':
      return `Атакующий отдаёт предмет Священнику ${nm(pub.priest)}`;
    case 'giveWill':
      return `${nm(pub.player)} решает, отдать ли Завещание`;
    case 'winnerChoice':
      return `${nm(pub.player)} выбирает награду за победу`;
    case 'casketHide':
      return `${nm(pub.player)} прячет карту Шкатулкой`;
    case 'winnerTake':
      return `${nm(pub.player)} смотрит багаж проигравшего`;
    case 'winnerGiveBack':
      return `${nm(pub.player)} отдаёт свой предмет проигравшему`;
    case 'tradeEffect':
      return `${nm(pub.player)} решает, использовать ли обменное свойство`;
    case 'scientistPick':
      return `Учёный ${nm(pub.player)} выбирает карту`;
    case 'diplomatGive':
      return `${nm(pub.player)} выбирает, что отдать Дипломату`;
    case 'resellerAdd':
    case 'resellerAssign':
      return `Перекупщик ${nm(pub.player)} распределяет карты`;
    case 'unemployedPick':
      return 'Безработный выбирает профессию';
    case 'clairvoyantPick':
      return 'Провидец смотрит колоду';
    case 'handLimit':
      return `${nm(pub.player)} отдаёт лишнюю карту (предел ${pub.limit})`;
    case 'sextantGive':
      return `Секстант: все передают по предмету ${pub.dir === 1 ? 'по часовой стрелке' : 'против часовой стрелки'}`;
    case 'revolutionGive':
      return `Революция: все отдают по предмету игроку ${nm(pub.player)}`;
    case 'revolutionDistribute':
      return `Революционер ${nm(pub.player)} раздаёт карты`;
  }
  return p.kind;
}

export function PromptControls({ g, nm, send }: { g: PlayerView; nm: (id: string) => string; send: Send }) {
  return (
    <>
      <ImitateBar g={g} nm={nm} act={(a) => send('action', a)} />
      <PromptInner g={g} nm={nm} send={send} />
    </>
  );
}

/** Подражатель (решение 6.5): скопировать открытую профессию, которую можно сыграть прямо сейчас. */
function ImitateBar({ g, nm, act }: Ctx) {
  const priv = (g.prompt?.private ?? {}) as Any;
  const prof = g.me?.profession;
  if (prof?.imitator?.pending) {
    return (
      <div className="imitatebar">
        🎭 Подражатель копирует «{profName(prof.id)}» у {nm(prof.imitator.of)}. Сыграйте её сейчас — иначе копия не состоится.{' '}
        <button className="back" onClick={() => act({ type: 'imitateCancel' })}>
          Отменить копирование
        </button>
      </div>
    );
  }
  const list: string[] = priv.imitate ?? [];
  if (!list.length) return null;
  return (
    <div className="imitatebar">
      🎭 Подражатель: скопировать{' '}
      {list.map((pid) => {
        const id = g.players.find((x) => x.id === pid)?.profession ?? '';
        return (
          <button key={pid} title={profText(id)} onClick={() => act({ type: 'imitate', target: pid })}>
            «{profName(id)}» ({nm(pid)})
          </button>
        );
      })}
    </div>
  );
}

function PromptInner({ g, nm, send }: { g: PlayerView; nm: (id: string) => string; send: Send }) {
  const p = g.prompt!;
  const ctx: Ctx = { g, nm, act: (a) => send('action', a) };
  const priv = (p.private ?? {}) as Any;
  const pub = (p.public ?? {}) as Any;
  switch (p.kind) {
    case 'turn':
      return <Turn {...ctx} priv={priv} />;
    case 'window':
      return <Window {...ctx} priv={priv} />;
    case 'tradeResponse':
      return <TradeResponse {...ctx} priv={priv} />;
    case 'defenderPriest':
      return (
        <div>
          <p>Вас атакуют. Можно сыграть Священника до выбора поддержки.</p>
          {priv.priest && <button onClick={() => ctx.act({ type: 'playProfession' })}>Сыграть Священника</button>}{' '}
          <OkButton onClick={() => ctx.act({ type: 'ok', seen: ctx.g.prompt?.timerId })} />
        </div>
      );
    case 'tieClairvoyant':
      return (
        <div>
          <p>Ничья: вы возьмёте верхнюю карту багажа.{priv.clairvoyant ? ' Перед этим можно сыграть Провидца.' : ''}</p>
          <div className="row okrow">
            {priv.clairvoyant && <button onClick={() => ctx.act({ type: 'playProfession' })}>Сыграть Провидца</button>}{' '}
            <OkButton onClick={() => ctx.act({ type: 'ok', seen: ctx.g.prompt?.timerId })} />
          </div>
        </div>
      );
    case 'quietPoll':
      return (
        <div>
          <p className="step">Пусть сами разбираются?</p>
          <p className="hint">Если все нажмут «Ок», поддержки не будет. Хватит одного «Полный бой» — бой по обычным правилам.</p>
          <div className="row okrow">
            <button className="big" data-hotkey="KeyF" onClick={() => ctx.act({ type: 'choose', value: 'full' })}>
              Полный бой <span className="hk">(F)</span>
            </button>{' '}
            <OkButton onClick={() => ctx.act({ type: 'choose', value: 'ok' })} />
          </div>
        </div>
      );
    case 'support':
      return (
        <div>
          <p>Кого вы поддерживаете в стычке?</p>
          <div className="actions">
            {(priv.sides as string[]).map((s) => {
              const c = g.combat as Any;
              const who = s === 'att' ? c?.attacker : s === 'def' ? c?.defender : null;
              return (
                <button
                  key={s}
                  className={'big' + (s === 'none' ? ' back' : '')}
                  data-hotkey={s === 'att' ? 'KeyA' : s === 'def' ? 'KeyD' : 'Space'}
                  onClick={() => ctx.act({ type: 'support', side: s })}
                >
                  {s === 'none' ? (
                    <>
                      Не участвую <span className="hk">(Пробел)</span>
                    </>
                  ) : (
                    <>
                      {`${s === 'att' ? '⚔' : '🛡'} За ${who ? nm(who) : sideName(s)} `}
                      <span className="hk">({s === 'att' ? 'A' : 'D'})</span>
                    </>
                  )}
                </button>
              );
            })}
          </div>
          {priv.priest && <button onClick={() => ctx.act({ type: 'playProfession' })}>Сыграть Священника</button>}
        </div>
      );
    case 'priestGive':
      return <PickOwn {...ctx} uids={priv.cards} text="Выберите предмет, который отдадите Священнику" button="Отдать" />;
    case 'giveWill':
      return (
        <div>
          <p>
            Вы проиграли. {nm(pub.winner)} выбирает:{' '}
            <b>{pub.choice === 'luggage' ? 'забрать карту из вашего багажа' : 'посмотреть вашу принадлежность и профессию'}</b>.
          </p>
          <p>Отдать Завещание победителю вместо этого?</p>
          <button onClick={() => ctx.act({ type: 'choose', value: true })}>Да, отдать Завещание</button>{' '}
          <button onClick={() => ctx.act({ type: 'choose', value: false })}>Нет</button>
        </div>
      );
    case 'winnerChoice':
      return (
        <div>
          <p>Вы победили. Что выбираете?</p>
          <button onClick={() => ctx.act({ type: 'choose', value: 'info' })}>Посмотреть профессию и принадлежность</button>{' '}
          <button onClick={() => ctx.act({ type: 'choose', value: 'luggage' })}>Посмотреть багаж и забрать предмет</button>
        </div>
      );
    case 'casketHide':
      return <PickOwn {...ctx} uids={priv.cards} text="Шкатулка: выберите карту, которую спрячете от победителя" button="Спрятать" />;
    case 'winnerTake':
      return (
        <div>
          <p>
            Багаж проигравшего. Нажмите на карту, чтобы забрать её.
            {!!([...g.privateLog].reverse().find((e: Any) => e.type === 'sawHand') as Any)?.hiddenOne && ' Ещё одна карта спрятана Шкатулкой.'}
          </p>
          <div className="cardpick">
            {(priv.cards as Any[]).map((c) => {
              const ok = (priv.takeable as string[]).includes(c.uid);
              return (
                <div key={c.uid} className={'takeslot' + (ok ? '' : ' disabled')} title={ok ? undefined : 'Активную Взятку забрать нельзя'}>
                  <GameCard id={c.id} dim={!ok} onClick={ok ? () => ctx.act({ type: 'choose', value: c.uid }) : undefined} />
                  {!ok && <div className="hint">нельзя забрать</div>}
                </div>
              );
            })}
          </div>
          <button onClick={() => ctx.act({ type: 'choose', value: null })}>Ничего не брать</button>
        </div>
      );
    case 'winnerGiveBack':
      return <PickOwn {...ctx} uids={priv.cards} text="Вы забрали единственный предмет. Отдайте проигравшему любой свой" button="Отдать" />;
    case 'tradeEffect':
      return <TradeEffect {...ctx} priv={priv} />;
    case 'scientistPick':
      return <Scientist {...ctx} priv={priv} />;
    case 'diplomatGive':
      return (
        <div>
          <p>
            Дипломат {nm((g.prompt!.public as Any).from)} требует «{cardName(priv.named)}». Колода пуста, поэтому подходит и Сумка. Выберите,
            что отдать:
          </p>
          <div className="cardpick">
            {(priv.cards as Any[]).map((c) => (
              <GameCard key={c.uid} id={c.id} onClick={() => ctx.act({ type: 'choose', value: c.uid })} />
            ))}
          </div>
        </div>
      );
    case 'resellerAdd':
      return (
        <div>
          <p>Карты в обмене: {(priv.cards as Any[]).map((c) => `${cardName(c.id)} (от ${nm(c.owner)})`).join(', ')}</p>
          <PickOwn
            {...ctx}
            uids={g.me!.hand.filter((c) => c.id !== 'lock' && c.id !== 'will').map((c) => c.uid)}
            text="Перекупщик: добавьте свой предмет в обмен"
            button="Добавить"
          />
        </div>
      );
    case 'resellerAssign':
      return <ResellerAssign {...ctx} priv={priv} />;
    case 'unemployedPick':
      return (
        <div>
          <p>Выберите новую профессию:</p>
          {(priv.options as string[]).map((id) => (
            <div key={id} className="row">
              <button onClick={() => ctx.act({ type: 'choose', value: id })}>Взять</button> <ProfLabel id={id} />
            </div>
          ))}
        </div>
      );
    case 'clairvoyantPick':
      return <Clairvoyant {...ctx} priv={priv} />;
    case 'handLimit':
      return <HandLimit {...ctx} priv={priv} />;
    case 'sextantGive':
      return <PickOwn {...ctx} uids={priv.cards} text={`Секстант: выберите предмет для игрока ${nm(priv.to)}`} button="Передать" />;
    case 'revolutionGive':
      return <PickOwn {...ctx} uids={priv.cards} text="Революция: выберите предмет, который отдадите Революционеру" button="Отдать" />;
    case 'revolutionDistribute':
      return <RevolutionDistribute {...ctx} priv={priv} />;
  }
  return (
    <div>
      <p>Неизвестный запрос «{p.kind}».</p>
      <pre>{JSON.stringify(priv, null, 1)}</pre>
    </div>
  );
}

function idOfHand(g: PlayerView) {
  const m = new Map(g.me!.hand.map((c) => [c.uid, c.id]));
  return (uid: string) => m.get(uid) ?? '?';
}

function PickOwn({ g, act, uids, text, button }: Ctx & { uids: string[]; text: string; button: string }) {
  const [v, setV] = useState<string | null>(null);
  return (
    <div>
      <p>{text}:</p>
      <CardSelect uids={uids} idOf={idOfHand(g)} value={v} onChange={setV} />
      <button disabled={!v} onClick={() => act({ type: 'choose', value: v })}>
        {button}
      </button>
    </div>
  );
}

// ---------- Ход ----------

type Mode = null | 'trade' | 'attack' | 'quiet' | 'declare' | 'profession' | 'hammer' | 'magister';

function Turn({ g, nm, act, priv }: Ctx & { priv: Any }) {
  const others = g.players.filter((p) => p.id !== g.you).map((p) => p.id);
  const main: string[] = priv.mainActions ?? [];
  const prof = g.me!.profession;
  const [mode, setMode] = useState<Mode>(null);
  const back = (
    <button className="back" onClick={() => setMode(null)}>
      ← Назад
    </button>
  );
  if (mode === 'trade') return <TradeForm g={g} nm={nm} act={act} others={others} prof={prof} back={back} />;
  if (mode === 'attack')
    return (
      <div>
        <p className="step">Кого атакуете?</p>
        <PlayerButtons ids={others} nm={nm} onPick={(t) => act({ type: 'attack', target: t })} />
        {back}
      </div>
    );
  if (mode === 'quiet')
    return (
      <div>
        <p className="step">Есть чё? Кого атакуете?</p>
        <p className="hint">Остальных спросят: «Пусть сами разбираются?»</p>
        <PlayerButtons ids={others} nm={nm} onPick={(t) => act({ type: 'attack', target: t, quiet: true })} />
        {back}
      </div>
    );
  if (mode === 'declare') return <DeclareForm g={g} nm={nm} act={act} others={others} back={back} />;
  if (mode === 'profession') return <OwnProfession g={g} nm={nm} act={act} others={others} back={back} />;
  if (mode === 'hammer') return <HammerForm g={g} act={act} back={back} />;
  if (mode === 'magister')
    return (
      <div>
        <p className="step">Объявить себя Магистром?</p>
        <p className="hint">Вскроется карта на столе. Не совпадёт с вашей принадлежностью — ваша организация проиграет.</p>
        <button className="danger" onClick={() => act({ type: 'magister' })}>
          Да, объявляю
        </button>{' '}
        {back}
      </div>
    );
  const can = (a: string) => main.includes(a);
  return (
    <div>
      <p className="step">
        {priv.step === 'end' ? 'Конец хода.' : priv.step === 'start' ? 'Начало хода.' : 'Ваш ход.'}{' '}
        {main.length > 0 && <span className="hint">Осталось действий: {priv.actionsLeft}.</span>}
      </p>
      <div className="actions">
        <button className="big" data-hotkey="KeyT" disabled={!can('trade')} onClick={() => setMode('trade')}>
          ⇄ Обмен <span className="hk">(T)</span>
        </button>
        <button
          className="big"
          data-hotkey="KeyA"
          disabled={!can('attack')}
          onClick={() => setMode('attack')}
          title={priv.attackBlocked ? `Атака запрещена (${priv.attackBlocked === 'shackles' ? 'Кандалы' : 'Парламентёр'})` : ''}
        >
          ⚔ Атака <span className="hk">(A)</span>
        </button>
        <button className="big" data-hotkey="KeyV" disabled={!can('declare')} onClick={() => setMode('declare')}>
          ★ Победа <span className="hk">(V)</span>
        </button>
        <button className="big" data-hotkey="KeyE" disabled={!can('pass')} onClick={() => act({ type: 'pass' })}>
          ⏭ Пропуск хода <span className="hk">(E)</span>
        </button>
        <button className="big" disabled={!priv.canPlayProfession} onClick={() => setMode('profession')}>
          ⚜ Профессия
        </button>
      </div>
      {priv.esChe && (
        <div className="actions">
          <button className="big" data-hotkey="KeyZ" disabled={!can('attack')} onClick={() => setMode('quiet')}>
            🤫 Есть чё? (Атака) <span className="hk">(Z)</span>
          </button>
        </div>
      )}
      {priv.attackBlocked && (
        <p className="hint">Атака запрещена: {priv.attackBlocked === 'shackles' ? 'Кандалы' : 'Парламентёр'}.</p>
      )}
      {(priv.canMagister || can('hammer')) && (
        <div className="actions extra">
          {priv.canMagister && <button onClick={() => setMode('magister')}>👑 Объявить себя Магистром</button>}
          {can('hammer') && <button onClick={() => setMode('hammer')}>⚒ Молот</button>}
        </div>
      )}
      <div className="row endturn">
        {main.length === 0 ? (
          <button className="ok big" data-hotkey="Space" onClick={() => act({ type: 'endTurn' })}>
            Закончить ход <span className="hk">(Пробел)</span>
          </button>
        ) : (
          // Без горячей клавиши: Пробелом закрывают окно «Понятно», и если оно успело закрыться само,
          // нажатие попадало сюда и ход пропадал (партии 19 и 20).
          <button className="link" onClick={() => act({ type: 'endTurn' })}>
            закончить ход без действия
          </button>
        )}
      </div>
    </div>
  );
}

function OwnProfession({ g, nm, act, others, back }: Ctx & { others: string[]; back: React.ReactNode }) {
  const id = g.me!.profession.id;
  const [target, setTarget] = useState<string | null>(null);
  const [kind, setKind] = useState<'affiliation' | 'hand'>('affiliation');
  const needsTarget = ['bureaucrat', 'thief', 'strategist', 'spy'].includes(id);
  const params: Any = {};
  if (needsTarget) params.target = target;
  if (id === 'spy') params.kind = kind;
  return (
    <div>
      <GameCard id={id} prof />
      <div className="row">
        {needsTarget && (
          <>
            <p className="step">На кого?</p>
            <PlayerButtons ids={others} nm={nm} value={target} onPick={setTarget} />
          </>
        )}
        {id === 'spy' && (
          <select value={kind} onChange={(e) => setKind(e.target.value as any)}>
            <option value="affiliation">посмотреть принадлежность</option>
            <option value="hand">посмотреть багаж</option>
          </select>
        )}{' '}
        <button disabled={needsTarget && !target} onClick={() => act({ type: 'playProfession', params })}>
          Сыграть профессию
        </button>{' '}
        {back}
      </div>
    </div>
  );
}

function TradeForm({ g, nm, act, others, prof, back }: Ctx & { others: string[]; prof: NonNullable<PlayerView['me']>['profession']; back: React.ReactNode }) {
  const [partner, setPartner] = useState<string | null>(null);
  const [uid, setUid] = useState<string | null>(null);
  const [named, setNamed] = useState('');
  const [marauder, setMarauder] = useState(false);
  const uids = g.me!.hand.filter((c) => c.id !== 'lock' && c.id !== 'will').map((c) => c.uid);
  const canDiplomat = prof.id === 'diplomat' && !prof.used;
  const canMarauder = prof.id === 'marauder' && !prof.used;
  const a: Any = { type: 'trade', partner, uid };
  if (named) a.diplomat = named;
  if (marauder) a.marauder = true;
  if (!partner)
    return (
      <div>
        <p className="step">С кем меняетесь?</p>
        <PlayerButtons ids={others} nm={nm} onPick={setPartner} />
        {back}
      </div>
    );
  return (
    <div>
      <p className="step">
        Обмен с <b>{nm(partner)}</b>. Какой предмет предложить?
      </p>
      <CardSelect uids={uids} idOf={idOfHand(g)} value={uid} onChange={setUid} />
      {canDiplomat && (
        <div className="row">
          Дипломат (необязательно): назвать предмет{' '}
          <select value={named} onChange={(e) => setNamed(e.target.value)}>
            <option value="">— не играть Дипломата —</option>
            {ALL_LUGGAGE.filter((id) => id !== 'bag_b').map((id) => ( // Сумка одна (решение 8.11)
              <option key={id} value={id}>
                {cardName(id)}
              </option>
            ))}
          </select>
        </div>
      )}
      {canMarauder && (
        <label className="row">
          <input type="checkbox" checked={marauder} onChange={(e) => setMarauder(e.target.checked)} /> Сыграть Мародёра (партнёр отдаёт 2 карты)
        </label>
      )}
      <div className="row">
        <button className="ok" disabled={!uid} onClick={() => act(a)}>
          Предложить обмен
        </button>{' '}
        <button className="back" onClick={() => setPartner(null)}>
          ← Другой игрок
        </button>
      </div>
    </div>
  );
}

function HammerForm({ g, act, back }: Pick<Ctx, 'g' | 'act'> & { back: React.ReactNode }) {
  const [uid, setUid] = useState<string | null>(null);
  const uids = g.me!.hand.filter((c) => c.id !== 'hammer').map((c) => c.uid);
  return (
    <div>
      <p className="step">Молот</p>
      <div>Какой свой предмет уничтожить (Молот тоже уйдёт; после этого возможен только пропуск):</div>
      <CardSelect uids={uids} idOf={idOfHand(g)} value={uid} onChange={setUid} />
      <ConfirmButton disabled={!uid} onConfirm={() => act({ type: 'hammer', uid })}>
        Уничтожить
      </ConfirmButton>{' '}
      {back}
    </div>
  );
}

function DeclareForm({ g, nm, act, others, back }: Ctx & { others: string[]; back: React.ReactNode }) {
  const [allies, setAllies] = useState<string[]>([]);
  const [count, setCount] = useState(3);
  const [holders, setHolders] = useState<string[]>([g.you, g.you, g.you]);
  const team = [g.you, ...allies];
  const items = holders.slice(0, count).map((h) => ({ holder: team.includes(h) ? h : g.you }));
  return (
    <div>
      <p className="step">Объявить победу</p>
      <div className="hint">Если хоть что-то указано неверно, побеждает другая организация.</div>
      <div>Союзники (все, без лишних):</div>
      {others.map((id) => (
        <label key={id} className="inline">
          <input
            type="checkbox"
            checked={allies.includes(id)}
            onChange={(e) => setAllies(e.target.checked ? [...allies, id] : allies.filter((x) => x !== id))}
          />{' '}
          {nm(id)}
        </label>
      ))}
      <div>
        Победных предметов:{' '}
        <label className="inline">
          <input type="radio" checked={count === 3} onChange={() => setCount(3)} /> 3
        </label>
        <label className="inline">
          <input type="radio" checked={count === 2} onChange={() => setCount(2)} /> 2 (организация в меньшинстве)
        </label>
      </div>
      {Array.from({ length: count }, (_, i) => (
        <div key={i}>
          Предмет {i + 1} у игрока:{' '}
          <select
            value={team.includes(holders[i]) ? holders[i] : g.you}
            onChange={(e) => setHolders(holders.map((h, j) => (j === i ? e.target.value : h)))}
          >
            {team.map((id) => (
              <option key={id} value={id}>
                {id === g.you ? 'у меня' : nm(id)}
              </option>
            ))}
          </select>
        </div>
      ))}
      <div className="row">
        <ConfirmButton onConfirm={() => act({ type: 'declare', allies, items })}>Объявить победу</ConfirmButton> {back}
      </div>
    </div>
  );
}

// ---------- Окна реакции ----------

function Window({ g, nm, act, priv }: Ctx & { priv: Any }) {
  const rum = g.me!.hand.find((c) => c.id === 'rum');
  const options: Any[] = priv.options ?? [];
  return (
    <div>
      {priv.canPlayRum && rum && (
        <div className="row">
          <button onClick={() => act({ type: 'playItem', uid: rum.uid })}>Сыграть Ром</button>
        </div>
      )}
      {priv.canIntervene && (
        <div className="row">
          <button onClick={() => act({ type: 'playProfession' })}>Вмешаться: {profName(priv.canIntervene)}</button>
        </div>
      )}
      {priv.options !== undefined && <PlayPanel g={g} nm={nm} act={act} options={options} />}
      <div className="row okrow">
        <OkButton
          label={(g.prompt?.public as Any)?.window === 'combat' ? 'ПАС' : undefined}
          onClick={() => act({ type: 'ok', seen: g.prompt?.timerId })}
        />
      </div>
    </div>
  );
}

/** Кнопка «Ок» в окнах реакции. Первые доли секунды после появления окна не нажимается:
 *  на телефоне повторное касание по карте иначе попадает в «Ок», который съехал на её место. */
function OkButton({ onClick, label = 'Ок' }: { onClick: () => void; label?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setArmed(true), 700);
    return () => clearTimeout(t);
  }, []);
  return (
    <button className="ok okbtn" data-hotkey="Space" disabled={!armed} onClick={onClick}>
      {label} <span className="hk">(Пробел)</span>
    </button>
  );
}

/** Панель стычки: что можно сыграть — картами (сначала профессия, потом предметы). Флюгер без цели — неактивен. */
function PlayPanel({ g, nm, act, options }: Ctx & { options: Any[] }) {
  const [sel, setSel] = useState<number | null>(null);
  const opts = [...options.filter((o) => o.kind === 'profession'), ...options.filter((o) => o.kind !== 'profession')];
  const vane = g.me!.hand.find((c) => c.id === 'weather_vane');
  // Неактивный Флюгер показываем только в окне розыгрыша стычки, не в окне после подсчёта.
  const fightWindow = (g.prompt?.public as Any)?.window === 'combat';
  const vaneIdle = fightWindow && vane && !opts.some((o) => o.uid === vane.uid);
  if (!opts.length && !vaneIdle) return null;
  const o = sel !== null ? opts[sel] : null;
  const play = (o: Any, params: Any = {}) => {
    setSel(null);
    act(o.kind === 'item' ? { type: 'playItem', uid: o.uid, params } : { type: 'playProfession', params });
  };
  const label = (t: any) => {
    if (typeof t === 'number') {
      const e = (g.combat as Any)?.played?.find((x: Any) => x.eid === t);
      return e ? `${cardName(e.id)} (${nm(e.owner)}, за ${sideName(e.side)})` : String(t);
    }
    return nm(t);
  };
  return (
    <div className="playpanel">
      <div className="hint">Нажмите на карту, чтобы сыграть её:</div>
      <div className="cardpick">
        {opts.map((x, i) => (
          <GameCard
            key={(x.uid ?? x.id) + i}
            id={x.id}
            prof={x.kind === 'profession'}
            size="sm"
            selected={sel === i}
            onClick={() => (x.targets || x.needsWinner ? setSel(sel === i ? null : i) : play(x))}
          />
        ))}
        {vaneIdle && (
          <span className="takeslot disabled" title="Сейчас не на что сыграть Флюгер">
            <GameCard id="weather_vane" size="sm" />
          </span>
        )}
      </div>
      {o && o.targets && (
        <div className="row">
          {o.needsWinner ? 'Цель:' : 'На кого:'}{' '}
          {o.targets.map((t: any) => (
            <TargetThenWinner key={String(t)} o={o} t={t} text={label(t)} play={play} />
          ))}
        </div>
      )}
      {o && !o.targets && o.needsWinner && (
        <div className="row">
          Кто победит:{' '}
          <button onClick={() => play(o, { winner: 'att' })}>атакующий</button>{' '}
          <button onClick={() => play(o, { winner: 'def' })}>защищающийся</button>
        </div>
      )}
    </div>
  );
}

function TargetThenWinner({ o, t, text, play }: { o: Any; t: any; text: string; play: (o: Any, p?: Any) => void }) {
  if (!o.needsWinner)
    return (
      <>
        <button onClick={() => play(o, { target: t })}>{text}</button>{' '}
      </>
    );
  return (
    <span className="row">
      {text}: <button onClick={() => play(o, { target: t, winner: 'att' })}>победит атакующий</button>{' '}
      <button onClick={() => play(o, { target: t, winner: 'def' })}>победит защищающийся</button>
    </span>
  );
}

// ---------- Обмен ----------

function TradeResponse({ g, nm, act, priv }: Ctx & { priv: Any }) {
  const [sel, setSel] = useState<string[]>([]);
  const ord = useHandOrder();
  const idOf = idOfHand(g);
  const count: number = priv.count;
  const from = (g.prompt!.public as Any).from;
  return (
    <div>
      <p>{nm(from)} предлагает вам:</p>
      <GameCard id={priv.offered.id} />
      <p>
        Чем ответить (выберите {count} {count === 1 ? 'карту' : 'карты'}):
      </p>
      <div className="cardpick">
        {sortByHand(priv.legal as string[], (u) => u, ord).map((u) => (
          <GameCard
            key={u}
            id={idOf(u)}
            selected={sel.includes(u)}
            onClick={() => setSel(sel.includes(u) ? sel.filter((x) => x !== u) : [...sel, u].slice(-count))}
          />
        ))}
      </div>
      <button disabled={sel.length !== count} onClick={() => act({ type: 'respond', uids: sel })}>
        Ответить
      </button>{' '}
      {priv.canRefuse ? (
        <button onClick={() => act({ type: 'refuse' })}>Отказаться</button>
      ) : (
        <i>От этой карты отказаться нельзя.</i>
      )}
    </div>
  );
}

function TradeEffect({ nm, act, priv }: Ctx & { priv: Any }) {
  return (
    <div>
      <p>
        Обменное свойство{priv.viaMirror ? ' (через Зеркало)' : ''}: <CardLabel id={priv.card} />
      </p>
      <p>Второй участник: {nm(priv.target)}</p>
      {!priv.possible && <p className="hint">Сейчас это свойство не сработает.</p>}
      {priv.possible && priv.card === 'sextant' && (
        <>
          <button onClick={() => act({ type: 'choose', value: { use: true, dir: 1 } })}>По часовой стрелке</button>{' '}
          <button onClick={() => act({ type: 'choose', value: { use: true, dir: -1 } })}>Против часовой стрелки</button>{' '}
        </>
      )}
      {priv.possible && priv.card !== 'sextant' && (
        <>
          <button onClick={() => act({ type: 'choose', value: { use: true } })}>Использовать</button>{' '}
        </>
      )}
      <button onClick={() => act({ type: 'choose', value: { use: false } })}>Не использовать</button>
    </div>
  );
}

function Scientist({ nm, act, priv }: Ctx & { priv: Any }) {
  const [uid, setUid] = useState<string | null>(null);
  const cards: Any[] = priv.cards;
  return (
    <div>
      <p>Учёный: выберите карту из обмена.</p>
      <CardSelect
        uids={cards.map((c) => c.uid)}
        idOf={(u) => cards.find((c) => c.uid === u)?.id}
        value={uid}
        onChange={setUid}
      />
      <div className="hint">Владельцы: {cards.map((c) => `${cardName(c.id)} — ${nm(c.owner)}`).join('; ')}</div>
      <button disabled={!uid} onClick={() => act({ type: 'choose', value: { uid, mode: 'perform' } })}>
        Выполнить её свойство самому
      </button>{' '}
      <button disabled={!uid} onClick={() => act({ type: 'choose', value: { uid, mode: 'forbid' } })}>
        Запретить её свойство
      </button>
    </div>
  );
}

function ResellerAssign({ g, nm, act, priv }: Ctx & { priv: Any }) {
  const cards: Any[] = priv.cards;
  const people = [g.trade?.offerer, g.trade?.partner, g.you].filter(Boolean) as string[];
  const [to, setTo] = useState<Record<string, string>>({});
  const pkg: string[] | null = priv.marauderPackage;
  const set = (uid: string, v: string) => {
    const next = { ...to, [uid]: v };
    if (pkg?.includes(uid)) for (const u of pkg) next[u] = v; // пакет Мародёра не делится
    setTo(next);
  };
  return (
    <div>
      <p>Перекупщик: раздайте карты. Каждый получает ровно одну «единицу», никто не получает свою обратно.</p>
      {cards.map((c) => (
        <div key={c.uid} className="row">
          <CardLabel id={c.id} text={false} /> (от {nm(c.owner)}){pkg?.includes(c.uid) ? ' [пакет Мародёра]' : ''} →{' '}
          <PlayerSelect ids={people.filter((p) => p !== c.owner)} nm={(id) => (id === g.you ? 'мне' : nm(id))} value={to[c.uid] ?? null} onChange={(v) => set(c.uid, v)} />
        </div>
      ))}
      <button disabled={cards.some((c) => !to[c.uid])} onClick={() => act({ type: 'choose', value: to })}>
        Раздать
      </button>
    </div>
  );
}

function Clairvoyant({ act, priv }: Ctx & { priv: Any }) {
  const [order, setOrder] = useState<string[]>([]);
  // Список по алфавиту, чтобы было легко найти нужный предмет.
  const deck: Any[] = [...priv.deck].sort((a, b) => cardName(a.id).localeCompare(cardName(b.id), 'ru'));
  const count: number = priv.count;
  const idOf = (u: string) => deck.find((c) => c.uid === u)?.id;
  return (
    <div>
      <p>Колода багажа (по алфавиту). Выберите {count} карты: первая выбранная окажется сверху.</p>
      <ul>
        {deck.map((c) => (
          <li key={c.uid}>
            <label>
              <input
                type="checkbox"
                checked={order.includes(c.uid)}
                onChange={(e) => setOrder(e.target.checked ? [...order, c.uid].slice(-count) : order.filter((x) => x !== c.uid))}
              />{' '}
              <CardLabel id={c.id} text={false} />
            </label>
          </li>
        ))}
      </ul>
      <p>Сверху будут: {order.map((u) => cardName(idOf(u))).join(', ') || '—'}</p>
      <button disabled={order.length !== count} onClick={() => act({ type: 'choose', value: order })}>
        Положить сверху и перемешать остальное
      </button>
    </div>
  );
}

function HandLimit({ g, nm, act, priv }: Ctx & { priv: Any }) {
  const [uid, setUid] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>((priv.targets as string[]).length === 1 ? priv.targets[0] : null);
  return (
    <div>
      <p>У вас больше карт, чем позволяет предел. Отдайте одну игроку с наименьшим числом карт.</p>
      <CardSelect uids={priv.cards} idOf={idOfHand(g)} value={uid} onChange={setUid} />
      Кому: <PlayerSelect ids={priv.targets} nm={nm} value={to} onChange={setTo} />{' '}
      <button disabled={!uid || !to} onClick={() => act({ type: 'choose', value: { uid, to } })}>
        Отдать
      </button>
    </div>
  );
}

function RevolutionDistribute({ g, nm, act, priv }: Ctx & { priv: Any }) {
  const pool: string[] = priv.pool;
  const forced: string[] = priv.forced;
  const givers: string[] = priv.givers;
  // Решение 8.9: каждый отдавший, включая вас, получает ровно одну карту.
  const people = [...givers.filter((p) => p === g.you), ...givers.filter((p) => p !== g.you)];
  const [to, setTo] = useState<Record<string, string>>(() => Object.fromEntries(forced.map((u) => [u, g.you])));
  const idOf = idOfHand(g);
  const taken = (pid: string, except: string) => pool.some((u) => u !== except && to[u] === pid);
  const done = pool.every((u) => to[u]) && people.every((p) => pool.filter((u) => to[u] === p).length === 1);
  return (
    <div>
      <p>Раздайте карты: каждый, кто отдал карту, и вы сами получаете ровно одну.</p>
      {pool.map((u) => (
        <div key={u} className="row">
          <CardLabel id={idOf(u)} text={false} /> (от {nm(priv.origin[u])}) →{' '}
          {forced.includes(u) ? (
            <i>остаётся у вас (Взятка)</i>
          ) : (
            <PlayerSelect
              ids={people.filter((p) => !taken(p, u))}
              nm={(id) => (id === g.you ? 'себе' : nm(id))}
              value={to[u] ?? null}
              onChange={(v) => setTo({ ...to, [u]: v })}
            />
          )}
        </div>
      ))}
      <button disabled={!done} onClick={() => act({ type: 'choose', value: to })}>
        Раздать
      </button>
    </div>
  );
}
