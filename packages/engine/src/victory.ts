// Объявление победы (спецификация, раздел 9; решения 5.1–5.5).
import { addLog, check, endGame, hasCard, isMinority, player, victoryCount } from './state';
import { GameState, Org, PlayerId } from './types';

export function declareVictory(
  s: GameState,
  pid: PlayerId,
  allies: PlayerId[],
  items: { holder: PlayerId }[],
): void {
  check(Array.isArray(allies) && Array.isArray(items), 'Укажите союзников и предметы');
  const org = player(s, pid).affiliation;
  const other: Org = org === 'A' ? 'B' : 'A';
  addLog(s, { type: 'declare', player: pid, allies: [...allies], items: items.map((i) => i.holder) });

  // Решение 5.1: без своего победного предмета или с Чёрной жемчужиной — автоматический проигрыш.
  if (victoryCount(s, pid, org) === 0) return endGame(s, other, 'declarerHasNoItem', pid);
  if (hasCard(s, pid, 'black_pearl')) return endGame(s, other, 'blackPearl', pid);

  const team = s.players.filter((p) => p.affiliation === org).map((p) => p.id);
  const mates = team.filter((p) => p !== pid);
  const alliesOk =
    new Set(allies).size === allies.length &&
    allies.length === mates.length &&
    allies.every((a) => mates.includes(a));
  if (!alliesOk) return endGame(s, other, 'wrongAllies', pid);

  // Решение 5.2 / 5.4: ровно 3 предмета, у меньшинства ровно 2.
  const need = isMinority(s, org) ? 2 : 3;
  if (items.length !== need) return endGame(s, other, 'wrongItemCount', pid);

  const byHolder = new Map<PlayerId, number>();
  for (const it of items) byHolder.set(it.holder, (byHolder.get(it.holder) ?? 0) + 1);
  for (const [holder, n] of byHolder) {
    if (!team.includes(holder) || victoryCount(s, holder, org) < n) return endGame(s, other, 'wrongItems', pid);
  }
  endGame(s, org, 'declared', pid);
}
