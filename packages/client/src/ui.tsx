import { useState } from 'react';
import { cardCategory, cardName, cardText, profName, profText } from './names';

const CAT_ICON: Record<string, string> = {
  combat: '⚔',
  trade: '⇄',
  negative: '☠',
  victory: '★',
  reaction: '✦',
  other: '⚒',
  prof: '⚜',
};

/** Карта «как карта»: рамка, значок, название, текст. Свои рисунки — потом. */
export function GameCard({
  id,
  prof = false,
  size = 'md',
  selected,
  dim,
  onClick,
  style,
  className = '',
}: {
  id: string;
  prof?: boolean;
  size?: 'sm' | 'md' | 'lg';
  selected?: boolean;
  dim?: boolean;
  onClick?: () => void;
  style?: React.CSSProperties;
  className?: string;
}) {
  const cat = prof ? 'prof' : cardCategory(id);
  const name = prof ? profName(id) : cardName(id);
  const text = prof ? profText(id) : cardText(id);
  return (
    <div
      className={`gcard ${size} cat-${cat}${selected ? ' sel' : ''}${dim ? ' dim' : ''}${onClick ? ' clickable' : ''} ${className}`}
      title={`${name}${text ? '\n\n' + text : ''}`}
      onClick={onClick}
      style={style}
    >
      <div className="gc-top">
        <span className="gc-icon">{CAT_ICON[cat] ?? '•'}</span>
        <span className="gc-name">{name}</span>
      </div>
      {size !== 'sm' && text && <div className="gc-text">{text}</div>}
    </div>
  );
}

/** Рубашка карты (чужая рука). */
export function CardBack({ style }: { style?: React.CSSProperties }) {
  return <div className="gcard back sm" style={style} />;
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
  return (
    <div className="cardpick">
      {props.uids.map((u) => (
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
