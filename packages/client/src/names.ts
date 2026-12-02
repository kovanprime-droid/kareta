// Отображаемые названия берутся из одного файла данных движка (names.json).
import { NAMES, PROFESSIONS, LUGGAGE } from '@kareta/engine';

export const cardName = (id: string) => NAMES.luggage[id] ?? id;
export const profName = (id: string) => NAMES.professions[id] ?? id;
export const orgName = (o: string | null | undefined) => (o ? NAMES.factions[o] ?? o : '—');
export const cardText = (id: string) => String(LUGGAGE.find((c) => c.id === id)?.text ?? '');
export const profText = (id: string) => String(PROFESSIONS.find((p) => p.id === id)?.text ?? '');
export const sideName = (s: string) => (s === 'att' ? 'атакующего' : s === 'def' ? 'защищающегося' : 'не участвует');
export const ALL_LUGGAGE = LUGGAGE.map((c) => c.id);
export const GAME_NAME = NAMES.game;
export const cardCategory = (id: string) => String(LUGGAGE.find((c) => c.id === id)?.category ?? 'other');
