import { sortByHand, useHandOrder } from './handOrder';
import { useEffect, useRef, useState } from 'react';
import { artUrl } from './art';
import { cardCategory, cardName, cardText, profName, profText, orgName } from './names';

const CAT_ICON: Record<string, string> = {
  combat: '⚔',
  trade: '⇄',
  negative: '☠',
  victory: '★',
  reaction: '✦',
  other: '⚒',
  prof: '⚜',
};

/** Устройство без мыши (телефон, планшет): наведения нет, вместо него касания. */
export const isTouch = () => typeof matchMedia !== 'undefined' && matchMedia('(hover: none)').matches;

/** Узкий экран или телефон боком: стол раскладывается списком, а не кругом. */
export const PHONE_QUERY = '(max-width: 760px), (pointer: coarse) and (max-height: 520px)';

export function useMedia(query: string) {
  const [m, setM] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(query).matches);
  useEffect(() => {
    const mq = matchMedia(query);
    const h = () => setM(mq.matches);
    h();
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, [query]);
  return m;
}

export const LONG_PRESS_MS = 450;

/** Карта «как карта»: рамка, значок, название, текст. */
export function GameCard({
  id,
  prof = false,
  size = 'md',
  selected,
  dim,
  onClick,
  style,
  className = '',
  nopreview,
  onMove,
}: {
  id: string;
  prof?: boolean;
  size?: 'sm' | 'md' | 'lg';
  selected?: boolean;
  dim?: boolean;
  onClick?: () => void;
  style?: React.CSSProperties;
  className?: string;
  nopreview?: boolean;
  /** Для карт в руке на телефоне: кнопки «левее/правее» в крупном показе. */
  onMove?: (dir: -1 | 1) => void;
}) {
  // Карта принадлежности: id вида affiliation_a / affiliation_b.
  const aff = id.startsWith('affiliation_') ? id.slice(12).toUpperCase() : null;
  const cat = aff ? 'victory' : prof ? 'prof' : cardCategory(id);
  const name = aff ? orgName(aff) : prof ? profName(id) : cardName(id);
  const text = aff ? '' : prof ? profText(id) : cardText(id);
  const art = artUrl(id);
  // Касания: нажать и подержать — крупная карта; у карт без действия — и простое касание.
  const press = useRef<{ t: number; x: number; y: number; fired: boolean } | null>(null);
  const touchHandlers = nopreview
    ? {}
    : {
        onPointerEnter: (e: React.PointerEvent<HTMLDivElement>) => {
          if (e.pointerType === 'mouse') showPreview({ id, prof, rect: e.currentTarget.getBoundingClientRect() });
        },
        onPointerLeave: (e: React.PointerEvent<HTMLDivElement>) => {
          if (e.pointerType === 'mouse') showPreview(null);
        },
        onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
          if (e.pointerType === 'mouse') return;
          const st = { t: 0, x: e.clientX, y: e.clientY, fired: false };
          st.t = window.setTimeout(() => {
            st.fired = true;
            showPreview({ id, prof, modal: true, onMove });
          }, LONG_PRESS_MS);
          press.current = st;
        },
        onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
          const st = press.current;
          if (st && !st.fired && Math.hypot(e.clientX - st.x, e.clientY - st.y) > 10) {
            clearTimeout(st.t);
            press.current = null;
          }
        },
        onPointerUp: () => {
          if (press.current && !press.current.fired) clearTimeout(press.current.t);
        },
        onPointerCancel: () => {
          if (press.current) clearTimeout(press.current.t);
          press.current = null;
        },
        onContextMenu: (e: React.MouseEvent) => {
          if (isTouch()) e.preventDefault();
        },
      };
  const handleClick = () => {
    const st = press.current;
    press.current = null;
    if (st?.fired) return; // это было долгое нажатие — уже показали карту
    if (onClick) return onClick();
    if (!nopreview && st) showPreview({ id, prof, modal: true, onMove });
  };
  return (
    <div
      className={`gcard ${size} cat-${cat}${art ? ' hasart' : ''}${selected ? ' sel' : ''}${dim ? ' dim' : ''}${onClick ? ' clickable' : ''} ${className}`}
      {...touchHandlers}
      onClick={onClick || !nopreview ? handleClick : undefined}
      style={style}
    >
      {art ? (
        // Картинка заменяет карту целиком.
        <div className="gc-full" style={{ backgroundImage: `url(${art})` }} aria-label={name} />
      ) : (
        <>
          <div className="gc-top">
            <span className="gc-icon">{CAT_ICON[cat] ?? '•'}</span>
            <span className="gc-name">{name}</span>
          </div>
          {size !== 'sm' && text && <div className="gc-text">{text}</div>}
        </>
      )}
    </div>
  );
}

// ---------- Крупная карта: при наведении мышью или по касанию ----------
type PreviewReq =
  | { id: string; prof: boolean; rect: DOMRect; modal?: false }
  | { id: string; prof: boolean; modal: true; onMove?: (dir: -1 | 1) => void }
  | null;
let setPreviewGlobal: ((p: PreviewReq) => void) | null = null;
export function showPreview(p: PreviewReq) {
  setPreviewGlobal?.(p);
}

/** Один на страницу: показывает крупную копию карты. */
export function CardPreview() {
  const [p, setP] = useState<PreviewReq>(null);
  const openedAt = useRef(0);
  useEffect(() => {
    setPreviewGlobal = (x) => {
      openedAt.current = Date.now();
      setP(x);
    };
    // Подсказка при наведении прячется при прокрутке и нажатии; окно по касанию закрывается само.
    const hide = () => setP((cur) => (cur && !cur.modal ? null : cur));
    window.addEventListener('scroll', hide, true);
    window.addEventListener('mousedown', hide, true);
    return () => {
      setPreviewGlobal = null;
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('mousedown', hide, true);
    };
  }, []);
  if (!p) return null;
  if (p.modal) {
    const move = p.onMove;
    return (
      <div
        className="overlay preview-modal"
        onClick={() => {
          // Палец, который только что открыл карту долгим нажатием, не должен сразу её закрыть.
          if (Date.now() - openedAt.current > 350) setP(null);
        }}
      >
        <div className="preview-box">
          <GameCard id={p.id} prof={p.prof} size="lg" nopreview />
          {move && (
            <div className="preview-move" onClick={(e) => e.stopPropagation()}>
              <button onClick={() => move(-1)}>◀ Левее</button>
              <button onClick={() => move(1)}>Правее ▶</button>
            </div>
          )}
          <div className="hint">Нажмите, чтобы закрыть</div>
        </div>
      </div>
    );
  }
  const big = !!artUrl(p.id);
  const W = big ? 300 : 220;
  const H = big ? 420 : 320;
  const r = p.rect;
  // Справа от карты, если есть место, иначе слева; по высоте — внутри окна.
  let left = r.right + 12;
  if (left + W > window.innerWidth - 8) left = r.left - W - 12;
  if (left < 8) left = Math.max(8, Math.min(window.innerWidth - W - 8, r.left + r.width / 2 - W / 2));
  const top = Math.max(8, Math.min(window.innerHeight - H - 8, r.top + r.height / 2 - H / 2));
  return (
    <div className="preview" style={{ left, top }}>
      <GameCard id={p.id} prof={p.prof} size="lg" nopreview />
    </div>
  );
}

/** Рубашка карты (чужая рука). */
export type BackKind = 'luggage' | 'profession' | 'affiliation';
/** Файлы рубашек в папке art/. */
const BACK_FILE: Record<BackKind, string> = { luggage: 'back_luggage', profession: 'back_profession', affiliation: 'back_affiliation' };

export function CardBack({ style, kind = 'luggage' }: { style?: React.CSSProperties; kind?: BackKind }) {
  const art = artUrl(BACK_FILE[kind]);
  return (
    <div
      className={'gcard back sm' + (kind === 'profession' ? ' prof' : '') + (art ? ' hasart' : '')}
      style={art ? { ...style, backgroundImage: `url(${art})` } : style}
    />
  );
}


export function CardLabel({ id, text = true }: { id: string; text?: boolean }) {
  return (
    <span className="card" title={cardText(id)}>
      <b>{cardName(id)}</b>
      {text && cardText(id) ? <span className="cardtext"> — {cardText(id)}</span> : null}
    </span>
  );
}

export function ProfLabel({ id, text = true }: { id: string; text?: boolean }) {
  return (
    <span className="card prof" title={profText(id)}>
      <b>{profName(id)}</b>
      {text && profText(id) ? <span className="cardtext"> — {profText(id)}</span> : null}
    </span>
  );
}

/** Выбор одной карты из списка uid. */
export function CardSelect(props: {
  uids: string[];
  idOf: (uid: string) => string;
  value: string | null;
  onChange: (uid: string) => void;
}) {
  const ord = useHandOrder();
  return (
    <div className="cardpick">
      {sortByHand(props.uids, (u) => u, ord).map((u) => (
        <GameCard key={u} id={props.idOf(u)} selected={props.value === u} onClick={() => props.onChange(u)} />
      ))}
    </div>
  );
}

/** Выбор игрока кнопками с никами. */
export function PlayerButtons(props: { ids: string[]; nm: (id: string) => string; value?: string | null; onPick: (id: string) => void }) {
  return (
    <div className="playerpick">
      {props.ids.map((id) => (
        <button key={id} className={props.value === id ? 'sel' : ''} onClick={() => props.onPick(id)}>
          {props.nm(id)}
        </button>
      ))}
    </div>
  );
}

export function PlayerSelect(props: {
  ids: string[];
  nm: (id: string) => string;
  value: string | null;
  onChange: (id: string) => void;
}) {
  return (
    <select value={props.value ?? ''} onChange={(e) => props.onChange(e.target.value)}>
      <option value="" disabled>
        — выберите игрока —
      </option>
      {props.ids.map((id) => (
        <option key={id} value={id}>
          {props.nm(id)}
        </option>
      ))}
    </select>
  );
}

/** Кнопка с подтверждением вторым нажатием (без системных диалогов). */
export function ConfirmButton({ children, onConfirm, disabled }: { children: React.ReactNode; onConfirm: () => void; disabled?: boolean }) {
  const [armed, setArmed] = useState(false);
  if (!armed)
    return (
      <button disabled={disabled} onClick={() => setArmed(true)}>
        {children}
      </button>
    );
  return (
    <span>
      <button className="danger" onClick={onConfirm}>
        Да, точно
      </button>{' '}
      <button onClick={() => setArmed(false)}>Отмена</button>
    </span>
  );
}

/** Аватарка персонажа: char_N.jpg — сторона с мечом, char_N_back.jpg — сторона со щитом. Нет файла — ничего не показываем. */
export function Avatar({ id, shield }: { id: string; shield?: boolean }) {
  const art = (shield && artUrl(id + '_back')) || artUrl(id);
  if (!art) return null;
  return <div className="avatar" style={{ backgroundImage: `url(${art})` }} title={shield ? 'щит' : 'меч'} />;
}

/** Карта принадлежности лицом вверх (файлы affiliation_a / affiliation_b в art/). */
export const affCard = (org: string | null | undefined) => 'affiliation_' + String(org ?? '').toLowerCase();

/** Кнопка «Понятно»: окно закрывается само через `seconds` секунд (обратный отсчёт на кнопке). */
export function GotItButton({ onClose, seconds = 3 }: { onClose: () => void; seconds?: number }) {
  const [left, setLeft] = useState(seconds);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (left <= 0) {
      close.current();
      return;
    }
    const t = window.setTimeout(() => setLeft((x) => x - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);
  return (
    <button className="ok big" data-hotkey="Space" onClick={onClose}>
      Понятно <span className="hk">(Пробел) · {left}</span>
    </button>
  );
}
