import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { P, attack, scenario, uid } from './helpers';

describe('Бот: защита против известного Кольца с ядом', () => {
  it('при ничьей защищающийся играет Перчатки, если у атакующего видели Кольцо (партия 21)', () => {
    let s = scenario({ players: [{ hand: ['poison_ring'] }, { hand: ['gloves'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    // Атакующий уже показывал Кольцо в прошлой стычке.
    s.log.push({ n: s.log.length, turn: s.turnNumber, type: 'combatItem', player: P(0), card: 'poison_ring', target: null } as any);
    s = attack(s, P(0), P(1));
    expect((s.prompt!.public as any).totals).toEqual({ att: 1, def: 1 });
    const a: any = new Bot(P(1), {}).decide(getPlayerView(s, P(1)));
    expect(a).toMatchObject({ type: 'playItem', uid: uid(s, P(1), 'gloves') });
  });

  it('без сведений о Кольце ничью защищающийся не трогает', () => {
    let s = scenario({ players: [{ hand: ['poison_ring'] }, { hand: ['gloves'] }, { hand: ['rum'] }, { hand: ['hammer'] }] });
    s = attack(s, P(0), P(1));
    const a: any = new Bot(P(1), {}).decide(getPlayerView(s, P(1)));
    expect(a).toMatchObject({ type: 'ok' });
  });
});
