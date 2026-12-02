import cardsJson from './data/cards.json';
import namesJson from './data/names.json';

export interface ProfessionDef {
  id: string;
  timing: string;
  oncePerGame: boolean;
  combatRole?: string;
  bonus?: number;
  [k: string]: unknown;
}
export interface LuggageDef {
  id: string;
  count: number;
  category: string;
  [k: string]: unknown;
}

export const PROFESSIONS: ProfessionDef[] = (cardsJson as any).professions;
export const LUGGAGE: LuggageDef[] = (cardsJson as any).luggage;
export const NAMES = namesJson as {
  game: string;
  factions: Record<string, string>;
  professions: Record<string, string>;
  luggage: Record<string, string>;
};
export const CHARACTER_COUNT: number = (cardsJson as any).characters.count;

export const profDef = (id: string): ProfessionDef => {
  const d = PROFESSIONS.find((p) => p.id === id);
  if (!d) throw new Error(`Неизвестная профессия ${id}`);
  return d;
};
export const cardDef = (id: string): LuggageDef => {
  const d = LUGGAGE.find((c) => c.id === id);
  if (!d) throw new Error(`Неизвестная карта ${id}`);
  return d;
};

/** Карты, которые нельзя отказаться принять в обмене. */
export const MUST_ACCEPT = new Set(
  LUGGAGE.filter((c) => c.mustAccept).map((c) => c.id),
);
/** Усиливающие предметы (решение 4.7). */
export const BOOSTERS = new Set(['dagger', 'gloves', 'throwing_knives', 'whip', 'shotgun', 'weather_vane']);
/** Разовые предметы: после стычки уходят в колоду. */
export const RETURNS_TO_DECK = new Set(['rum', 'weather_vane', 'shotgun', 'net']);
/** Карты с обменным свойством. */
export const TRADE_EFFECT = new Set(LUGGAGE.filter((c) => c.hasTradeEffect).map((c) => c.id));
export const BAGS: Record<string, 'A' | 'B'> = { bag_a: 'A', bag_b: 'B' };
export const VICTORY: Record<string, 'A' | 'B'> = { victory_a: 'A', victory_b: 'B' };
export const REMOVED_AT_3 = new Set(LUGGAGE.filter((c) => c.removeAt3Players).map((c) => c.id));

/** Профессии, которые играются в начале/конце своего хода. */
export const OWN_TURN_PROFESSIONS = new Set(
  PROFESSIONS.filter((p) => p.timing === 'own_turn_start_or_end').map((p) => p.id),
);
