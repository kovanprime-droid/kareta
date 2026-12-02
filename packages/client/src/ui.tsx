import { useState } from 'react';
import { cardName, cardText, profName, profText } from './names';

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
    <div className="pick">
      {props.uids.map((u) => (
        <label key={u} className={props.value === u ? 'sel' : ''}>
          <input type="radio" checked={props.value === u} onChange={() => props.onChange(u)} />
          <CardLabel id={props.idOf(u)} />
        </label>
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
