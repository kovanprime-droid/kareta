import { OWN_TURN_PROFESSIONS } from '../data';
import type { FrameHandler } from '../engine';
import {
  addLog,
  addPrivate,
  check,
  endGame,
  fail,
  hasCard,
  isActiveBribe,
  nextPlayer,
  player,
  pop,
  professionAvailable,
  push,
  removeFromHand,
  setPrompt,
  victoryCount,
} from '../state';
import { Action, Frame, GameState, PlayerId } from '../types';
import { startProfession, validateOwnTurnProfession } from './profession';
import { startTrade, validateTrade } from './trade';
import { startCombat, attackBlockedReason } from './combat';
import { declareVictory } from '../victory';
import { copyCandidates, imitatorReady } from '../imitator';

type MainAction = 'pass' | 'trade' | 'attack' | 'declare' | 'hammer';

export function setTurnStep(f: Frame, step: string): void {
  f.step = step;
  delete f.tid;
}

/** Завершить действие: у Магистра может остаться второе. */
export function finishAction(f: Frame): void {
  setTurnStep(f, f.actionsLeft > 0 ? 'action' : 'end');
}

export function turnFrame(s: GameState): Frame {
  return s.stack[0];
}

function availableMain(s: GameState, f: Frame): MainAction[] {
  if (f.actionsLeft <= 0 || (f.step !== 'start' && f.step !== 'action')) return [];
  const pid = f.player as PlayerId;
  const done: string[] = f.done;
  if (f.hammer) return done.includes('pass') ? [] : ['pass'];
  const res: MainAction[] = [];
  const p = player(s, pid);
  if (!done.includes('pass')) res.push('pass');
  if (!done.includes('trade') && p.hand.some((c) => c.id !== 'lock' && c.id !== 'will' && !isActiveBribe(s, c)))
    res.push('trade');
  if (!done.includes('attack') && attackBlockedReason(s, pid) === null) res.push('attack');
  // Решение 8.4: без своего победного предмета объявить победу нельзя (иначе это автоматический проигрыш, решение 5.1).
  if (!done.includes('declare') && victoryCount(s, pid, p.affiliation) > 0) res.push('declare');
  if (!done.includes('hammer') && hasCard(s, pid, 'hammer') && p.hand.some((c) => c.id !== 'hammer' && !isActiveBribe(s, c)))
    res.push('hammer');
  return res;
}

function canMagister(s: GameState, f: Frame): boolean {
  return (
    (f.step === 'start' || f.step === 'end') &&
    s.table.org !== null &&
    !s.table.revealed &&
    s.magister === null
  );
}

function canOwnProfession(s: GameState, f: Frame): boolean {
  if (f.step !== 'start' && f.step !== 'end') return false;
  const p = player(s, f.player);
  return OWN_TURN_PROFESSIONS.has(p.profession.id) && professionAvailable(s, p.id, p.profession.id);
}

/** Подражатель может скопировать открытую профессию «своего хода» — ход не заканчивается сам. */
function canImitateOwnTurn(s: GameState, f: Frame): boolean {
  if (f.step !== 'start' && f.step !== 'end') return false;
  return imitatorReady(s, f.player) && copyCandidates(s, f.player).some((o) => OWN_TURN_PROFESSIONS.has(player(s, o).profession.id));
}

function beginTurn(s: GameState, f: Frame): void {
  s.turnNumber++;
  s.currentPlayer = f.player;
  f.turnNumber = s.turnNumber;
  f.actionsLeft = s.magister === f.player ? 2 : 1;
  f.done = [];
  f.hammer = false;
  if (s.parliament && s.parliament.by === f.player && s.parliament.until === 'start') {
    s.parliament = null;
    addLog(s, { type: 'parliamentEnds' });
  }
  if (s.compassLock && s.compassLock.player === f.player && s.turnNumber > s.compassLock.turnNumber) {
    s.compassLock = null;
  }
  addLog(s, { type: 'turnStart', player: f.player });
  setTurnStep(f, 'start');
}

function endTurn(s: GameState, f: Frame): void {
  if (
    s.parliament &&
    s.parliament.by === f.player &&
    s.parliament.until === 'end' &&
    s.turnNumber > s.parliament.turnNumber
  ) {
    s.parliament = null;
    addLog(s, { type: 'parliamentEnds' });
  }
  addLog(s, { type: 'turnEnd', player: f.player });
  pop(s, f);
  push(s, { t: 'turn', player: nextPlayer(s, f.player), step: 'begin' });
}

export function declareMagister(s: GameState, pid: PlayerId): void {
  const p = player(s, pid);
  s.table.revealed = true;
  addLog(s, { type: 'magisterClaim', player: pid, tableOrg: s.table.org });
  if (s.table.org !== p.affiliation) {
    endGame(s, p.affiliation === 'A' ? 'B' : 'A', 'magisterFailed', pid);
    return;
  }
  s.magister = pid;
}

export const turnHandler: FrameHandler = {
  run(s, f) {
    if (f.step === 'begin') beginTurn(s, f);
    const pid = f.player as PlayerId;
    // Решение 8.2: если делать нечего (ни действия, ни Магистра, ни своей профессии), ход заканчивается сам.
    if (availableMain(s, f).length === 0 && !canMagister(s, f) && !canOwnProfession(s, f) && !canImitateOwnTurn(s, f)) {
      endTurn(s, f);
      return;
    }
    setPrompt(s, f, 'turn', [pid], 'turn', { player: pid, step: f.step }, {
      [pid]: {
        step: f.step,
        actionsLeft: f.actionsLeft,
        mainActions: availableMain(s, f),
        canMagister: canMagister(s, f),
        canPlayProfession: canOwnProfession(s, f),
        attackBlocked: attackBlockedReason(s, pid),
        esChe: !!s.config.esChe,
      },
    });
  },

  input(s, f, pid, a: Action) {
    switch (a.type) {
      case 'endTurn':
        endTurn(s, f);
        return;
      case 'magister': {
        check(canMagister(s, f), 'Сейчас нельзя объявить себя Магистром');
        declareMagister(s, pid);
        if (s.magister === pid && f.step === 'start') f.actionsLeft = Math.max(f.actionsLeft, 2);
        delete f.tid;
        return;
      }
      case 'playProfession': {
        check(canOwnProfession(s, f), 'Сейчас нельзя сыграть профессию');
        validateOwnTurnProfession(s, pid, a.params ?? {});
        delete f.tid;
        startProfession(s, pid, a.params ?? {});
        return;
      }
    }
    const main = availableMain(s, f);
    const need = (t: MainAction) => check(main.includes(t), 'Это действие сейчас недоступно');
    switch (a.type) {
      case 'pass':
        need('pass');
        f.done.push('pass');
        f.actionsLeft--;
        addLog(s, { type: 'pass', player: pid });
        finishAction(f);
        return;
      case 'hammer': {
        need('hammer');
        const p = player(s, pid);
        const target = p.hand.find((c) => c.uid === a.uid);
        check(target && target.id !== 'hammer', 'Выберите предмет, который уничтожит Молот');
        check(!isActiveBribe(s, target), 'Действующую Взятку нельзя уничтожить');
        const hammer = p.hand.find((c) => c.id === 'hammer')!;
        s.removedCards.push(removeFromHand(s, pid, target.uid), removeFromHand(s, pid, hammer.uid));
        addLog(s, { type: 'hammer', player: pid });
        addPrivate(s, pid, { type: 'hammerDestroyed', card: target.id });
        f.done.push('hammer');
        f.hammer = true;
        f.actionsLeft--;
        finishAction(f);
        return;
      }
      case 'trade':
        need('trade');
        validateTrade(s, pid, a);
        f.done.push('trade');
        f.actionsLeft--;
        finishAction(f);
        startTrade(s, pid, a);
        return;
      case 'attack': {
        need('attack');
        check(a.target !== pid && s.players.some((p) => p.id === a.target), 'Неверная цель атаки');
        check(!a.quiet || s.config.esChe, '«Есть чё?» выключено в этой партии');
        f.done.push('attack');
        f.actionsLeft--;
        finishAction(f);
        startCombat(s, pid, a.target, !!a.quiet);
        return;
      }
      case 'declare':
        need('declare');
        f.done.push('declare');
        declareVictory(s, pid, a.allies, a.items);
        return;
    }
    fail('Неизвестное действие');
  },

  timeout(s, f) {
    // Ход по таймауту — пропуск: оставшиеся действия не выполняются.
    return [{ pid: f.player as PlayerId, action: { type: 'endTurn' } }];
  },
};
