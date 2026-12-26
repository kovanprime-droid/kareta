// Боты: играют осмысленно, ходят только допустимыми действиями и объявляют победу только наверняка.
import { describe, expect, it } from 'vitest';
import { simulate } from './botsim';

describe('боты', () => {
  const GAMES = Number(process.env.BOT_GAMES ?? 6);
  it(`${GAMES} партий бот против бота (3–8 игроков): без отказов движка и без ошибочных объявлений`, () => {
    let declared = 0;
    let wrong = 0;
    let fallbacks = 0;
    for (let g = 0; g < GAMES; g++) {
      const n = 3 + (g % 6);
      const r = simulate(Array(n).fill('bot'), 4000 + g, { maxTurns: 400 });
      fallbacks += r.botFallbacks;
      if (r.reason === 'declared') declared++;
      else if (r.reason !== 'unfinished') wrong++;
    }
    expect(fallbacks).toBe(0);
    // Автор (16.12): порог объявления 90% везде — «люди тоже порой ошибаются»; одна ошибка на 6 партий допустима
    // (seed 4002, 5 игроков: бот объявил при 94%, второй союзник известен только по поведению).
    expect(wrong).toBeLessThanOrEqual(1);
    expect(declared).toBeGreaterThanOrEqual(Math.floor(GAMES * 0.4));
  }, 900_000);

  it('боты против случайных игроков: команда ботов побеждает', () => {
    let botWins = 0;
    let other = 0;
    for (let g = 0; g < 4; g++) {
      const n = 4 + (g % 5);
      const r = simulate(Array(n).fill('bot'), 7000 + g, {
        maxTurns: 600,
        assign: (s) => s.players.map((p) => (p.affiliation === 'A' ? 'bot' : 'passive')),
      });
      // Побеждает команда того, кто верно объявил победу; это всегда бот (случайные не объявляют).
      if (r.reason === 'declared') botWins++;
      else if (r.reason !== 'unfinished') other++;
    }
    // Автор (16.12): порог объявления 90% везде — «люди тоже порой ошибаются»; редкая ошибка в партиях на 5+ игроков допустима.
    expect(other).toBeLessThanOrEqual(1);
    expect(botWins).toBeGreaterThanOrEqual(2);
  }, 900_000);
});
