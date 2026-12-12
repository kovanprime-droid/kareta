// Подражатель (решение 6.5).
// Копирование и применение — одно действие: копию можно выбрать, только если скопированную профессию
// можно сыграть прямо сейчас. Копия действует, пока никто за столом не может доказать,
// что Подражатель скопировал союзника.
import { addLog, changeProfessionFromDeck, check, player, professionAvailable, professionsLeft } from './state';
import { GameState, Org, PlayerId } from './types';

export const IMITATOR = 'imitator';

/** Игрок держит закрытого Подражателя, который ещё ничего не скопировал. */
export function imitatorReady(s: GameState, pid: PlayerId): boolean {
  const p = player(s, pid).profession;
  return p.id === IMITATOR && !p.revealed && !p.imitator;
}

/** Чьи профессии можно скопировать: любые открытые чужие, в том числе использованные. */
export function copyCandidates(s: GameState, pid: PlayerId): PlayerId[] {
  return s.players.filter((o) => o.id !== pid && o.profession.revealed && o.profession.id !== IMITATOR).map((o) => o.id);
}

/** Выбрать копию (пока «в ожидании»: её нужно сразу же сыграть). */
export function startImitate(s: GameState, pid: PlayerId, target: PlayerId): void {
  check(imitatorReady(s, pid), 'У вас нет доступного Подражателя');
  check(typeof target === 'string' && copyCandidates(s, pid).includes(target), 'Эту профессию скопировать нельзя');
  const id = player(s, target).profession.id;
  // Копия — отдельное применение: даже использованную профессию «раз за игру» можно сыграть ещё раз.
  player(s, pid).profession = { id, revealed: false, used: false, imitator: { of: target, pending: true } };
}

export function pendingImitator(s: GameState): PlayerId | null {
  return s.players.find((p) => p.profession.imitator?.pending)?.id ?? null;
}

/** Копию не сыграли — слот снова Подражатель. */
export function revertPending(s: GameState): void {
  for (const p of s.players) {
    if (p.profession.imitator?.pending) p.profession = { id: IMITATOR, revealed: false, used: false };
  }
}

/** Копию сыграли: она становится открытой копией (вызывается при вскрытии профессии). */
export function finalizeImitate(s: GameState, pid: PlayerId): void {
  const slot = player(s, pid).profession;
  if (!slot.imitator?.pending) return;
  slot.imitator = { of: slot.imitator.of };
  addLog(s, { type: 'imitated', player: pid, target: slot.imitator.of, profession: slot.id });
}

/** Предлагает ли текущий запрос игроку сыграть его профессию. */
export function professionOffered(s: GameState, pid: PlayerId): boolean {
  const pr = s.prompt;
  if (!pr || !pr.players.includes(pid)) return false;
  const v = (pr.private[pid] ?? {}) as Record<string, any>;
  if (Array.isArray(v.options) && v.options.some((o: any) => o.kind === 'profession')) return true;
  if (v.priest === true || v.clairvoyant === true || v.canPlayProfession === true || !!v.canIntervene) return true;
  const prof = player(s, pid).profession.id;
  if (pr.kind === 'turn' && Array.isArray(v.mainActions) && v.mainActions.includes('trade')) {
    if ((prof === 'diplomat' || prof === 'marauder') && professionAvailable(s, pid, prof)) return true;
  }
  return false;
}

// ---------- Кто что знает ----------

/** Сведения игрока о принадлежностях: свои, увиденные и открытые всем. */
function knownBy(s: GameState, o: PlayerId): Map<string, Org> {
  const m = new Map<string, Org>();
  for (const [k, v] of Object.entries(s.knowledge?.[o] ?? {})) m.set(k, v);
  if (s.table.org && s.table.revealed) {
    m.set('#table', s.table.org);
    // Магистр подтвердил, что его принадлежность совпадает с картой на столе.
    if (s.magister) m.set(s.magister, s.table.org);
  }
  m.set(o, player(s, o).affiliation);
  return m;
}

/**
 * Может ли игрок o однозначно вывести, что a и b — союзники:
 * по увиденному напрямую или методом исключения (численность команд известна).
 */
export function deducesAllies(s: GameState, o: PlayerId, a: PlayerId, b: PlayerId): boolean {
  const known = knownBy(s, o);
  const positions: string[] = s.players.map((p) => p.id);
  if (s.table.org) positions.push('#table');
  // Карт «A» в игре всегда столько же, сколько «B» (игроки + карта на столе) — это известно всем.
  const totalA = positions.length / 2;
  let knownA = 0;
  const unknown: string[] = [];
  for (const x of positions) {
    const v = known.get(x);
    if (v === undefined) unknown.push(x);
    else if (v === 'A') knownA++;
  }
  const leftA = totalA - knownA; // сколько «A» среди неизвестных
  const forced = (x: string): Org | null => {
    const v = known.get(x);
    if (v) return v;
    if (leftA === 0) return 'B';
    if (leftA === unknown.length) return 'A';
    return null;
  };
  const fa = forced(a);
  const fb = forced(b);
  return fa !== null && fa === fb;
}

export function someoneDeducesAllies(s: GameState, a: PlayerId, b: PlayerId): boolean {
  return s.players.some((o) => deducesAllies(s, o.id, a, b));
}

/**
 * Проверки «сразу же» для открытых копий. Не выполняются, пока профессия ещё разыгрывается.
 * Возвращает true, если что-то изменилось.
 */
export function imitatorChecks(s: GameState): boolean {
  if (s.stack.some((f) => f.t === 'prof' || f.t === 'rum')) return false;
  for (const p of s.players) {
    const slot = p.profession;
    if (!slot.imitator || slot.imitator.pending) continue;
    // Копия закрылась (например, Предводитель вернул Телохранителя) — снова Подражатель.
    if (!slot.revealed) {
      p.profession = { id: IMITATOR, revealed: false, used: false };
      return true;
    }
    const t = player(s, slot.imitator.of);
    if (t.profession.id !== slot.id || !t.profession.revealed) {
      // Оригинал закрылся или ушёл в колоду — Подражатель меняется на новую профессию.
      addLog(s, { type: 'imitatorLost', player: p.id, target: t.id });
      replaceCopy(s, p.id);
      return true;
    }
    if (someoneDeducesAllies(s, p.id, t.id)) {
      // Скопирован союзник: обе профессии сразу же меняются.
      addLog(s, { type: 'imitatorAlly', player: p.id, target: t.id, profession: slot.id });
      replaceCopy(s, p.id);
      changeProfessionFromDeck(s, t.id);
      return true;
    }
  }
  return false;
}

function replaceCopy(s: GameState, pid: PlayerId): void {
  if (professionsLeft(s) > 0) changeProfessionFromDeck(s, pid);
  else player(s, pid).profession = { id: IMITATOR, revealed: false, used: false };
}
