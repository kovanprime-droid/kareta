import { describe, expect, it } from 'vitest';
import { getPlayerView } from '../src/view';
import { Bot } from '../src/bot/bot';
import { P, act, attack, okAll, scenario, uid } from './helpers';

function lose(hand: string[], choice: 'info' | 'luggage') {
  let s = scenario({ players: [{ hand: ['dagger'] }, { hand }, { hand: ['rum'] }, { hand: ['hammer'] }] });
  s = attack(s, P(0), P(1));
  s = act(s, P(0), { type: 'playItem', uid: uid(s, P(0), 'dagger') });
  s = okAll(okAll(s));
  s = act(s, P(0), { type: 'choose', value: choice });
  expect(s.prompt?.kind).toBe('giveWill');
  return new Bot(P(1), {}).decide(getPlayerView(s, P(1)));
}

describe('Бот: Завещание (автор)', () => {
  it('победитель только смотрит принадлежность — Завещание не отдаём', () => {
    expect(lose(['will', 'victory_a'], 'info')).toEqual({ type: 'choose', value: false });
  });
  it('победитель забирает из багажа, а там ценное — отдаём Завещание', () => {
    expect(lose(['will', 'victory_a'], 'luggage')).toEqual({ type: 'choose', value: true });
  });
  it('в багаже нет ничего ценнее Завещания — оставляем его себе', () => {
    expect(lose(['will', 'brick'], 'luggage')).toEqual({ type: 'choose', value: false });
  });
});
