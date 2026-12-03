import { describe, expect, it } from 'vitest';
import { createGame } from '../src/setup';
import { botStep, makeRng } from './bot';
import { checkInvariants } from './invariants';

describe('случайные партии', () => {
  const GAMES = Number(process.env.FUZZ_GAMES ?? 100);
  it(`${GAMES} партий на 3–8 игроков доигрываются без ошибок`, () => {
    let finished = 0;
    for (let g = 0; g < GAMES; g++) {
      const n = 3 + (g % 6);
      const r = makeRng(1000 + g);
      let s = createGame({ players: Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}` })), seed: 77 + g, esChe: g % 2 === 0 });
      checkInvariants(s);
      let steps = 0;
      try {
        while (s.status === 'playing' && steps < 4000) {
          s = botStep(s, r).s;
          checkInvariants(s, steps % 5 === 0);
          steps++;
        }
      } catch (e) {
        throw new Error(`Партия ${g} (игроков ${n}), шаг ${steps}: ${(e as Error).message}\n${(e as Error).stack}`);
      }
      if (s.status === 'finished') finished++;
    }
    expect(finished).toBeGreaterThan(0);
  }, 600_000);
});
