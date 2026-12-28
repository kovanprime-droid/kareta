// Стычка: поддержка → окно розыгрыша → подсчёт → окно после итога → последствия → уборка.
import { BOOSTERS, RETURNS_TO_DECK } from '../data';
import type { FrameHandler } from '../engine';
import {
  addLog,
  addPeek,
  addPrivate,
  allIds,
  check,
  drawLuggage,
  fail,
  findFrame,
  giveCard,
  hasCard,
  isActiveBribe,
  limboToOwner,
  peekShuffle,
  player,
  playersAfter,
  pop,
  professionAvailable,
  push,
  removeFromHand,
  returnToDeck,
  setPrompt,
  takeFromLimbo,
  toLimbo,
  transferFromHand,
} from '../state';
import { Action, Frame, GameState, PlayerId, Side } from '../types';
import { startProfession } from './profession';
import { copyCandidates, imitatorReady } from '../imitator';

export interface Entry {
  eid: number;
  /** Кто сыграл карту. */
  owner: PlayerId;
  /** Карта багажа (uid) или профессия. */
  uid: string | null;
  id: string;
  side: Side;
  /** Чей это «собственный вклад» (для Двойника). */
  controller: PlayerId;
  value: number;
  booster: boolean;
  snapshot?: { base: number; eids: number[] };
  prevRevealed?: boolean;
}

export function attackBlockedReason(s: GameState, pid: PlayerId): string | null {
  if (hasCard(s, pid, 'shackles')) return 'shackles';
  if (s.parliament) return 'parliament';
  return null;
}

export function startCombat(s: GameState, att: PlayerId, def: PlayerId, quiet = false): void {
  addLog(s, quiet ? { type: 'attack', attacker: att, defender: def, quiet: true } : { type: 'attack', attacker: att, defender: def });
  push(s, {
    t: 'combat',
    att,
    def,
    step: quiet ? 'quiet' : 'defPriest',
    // Поддержка всегда по часовой стрелке от защищающегося, независимо от направления хода (Компас не влияет).
    queue: playersAfter(s, def, 1).filter((p) => p !== att && p !== def),
    supporters: [] as { p: PlayerId; side: Side }[],
    removed: [] as PlayerId[],
    joinedBriber: false,
    entries: [] as Entry[],
    eidSeq: 0,
    banned: [] as string[],
    perCombat: [] as string[],
    duel: false,
    oks: [] as PlayerId[],
    forced: null as PlayerId | null,
    doctor: false,
    priest: null as PlayerId | null,
    result: null as any,
    hidden: null as string | null,
    endNow: false,
    quiet,
    quietFull: false,
  });
}

// ---------- Роли и подсчёт ----------

export function combatParticipants(f: Frame): PlayerId[] {
  return [f.att, f.def, ...f.supporters.map((x: any) => x.p)];
}

type Role = 'att' | 'def' | 'supAtt' | 'supDef' | 'out' | 'removed';
function roleOf(f: Frame, pid: PlayerId): Role {
  if (pid === f.att) return 'att';
  if (pid === f.def) return 'def';
  const sp = f.supporters.find((x: any) => x.p === pid);
  if (sp) return sp.side === 'att' ? 'supAtt' : 'supDef';
  if (f.removed.includes(pid)) return 'removed';
  return 'out';
}
function sideOf(f: Frame, pid: PlayerId): Side | null {
  const r = roleOf(f, pid);
  if (r === 'att' || r === 'supAtt') return 'att';
  if (r === 'def' || r === 'supDef') return 'def';
  return null;
}
const isMain = (f: Frame, pid: PlayerId) => pid === f.att || pid === f.def;

/** Подкупленный не может вредить подкупившему в оплаченной стычке. */
export function cannotHarm(s: GameState, f: Frame, pid: PlayerId, target: PlayerId): boolean {
  if (!s.bribe || s.bribe.bribed !== pid) return false;
  const briber = s.bribe.briber;
  if (!isMain(f, briber) || isMain(f, pid)) return false;
  const ts = sideOf(f, target);
  return ts !== null && ts === sideOf(f, briber);
}

function base(s: GameState, pid: PlayerId): number {
  return s.magister === pid ? 2 : 1; // Магистр даёт 2 очка
}

function entryValue(f: Frame, e: Entry): number {
  if (e.id !== 'shotgun') return e.value;
  if (!e.snapshot) return 0;
  let v = e.snapshot.base;
  for (const eid of e.snapshot.eids) {
    const x = (f.entries as Entry[]).find((y) => y.eid === eid);
    if (x && x.controller === e.controller && x.side === e.side) v += entryValue(f, x);
  }
  return v;
}

export function totals(s: GameState, f: Frame): { att: number; def: number } {
  const t = { att: base(s, f.att), def: base(s, f.def) };
  for (const sp of f.supporters) t[sp.side as Side] += base(s, sp.p);
  for (const e of f.entries as Entry[]) t[e.side] += entryValue(f, e);
  return t;
}

function snapshotFor(s: GameState, f: Frame, pid: PlayerId, exclude: number): Entry['snapshot'] {
  return {
    base: base(s, pid),
    eids: (f.entries as Entry[]).filter((e) => e.controller === pid && e.eid !== exclude).map((e) => e.eid),
  };
}

function addEntry(f: Frame, e: Omit<Entry, 'eid'>): Entry {
  const full = { ...e, eid: ++f.eidSeq };
  f.entries.push(full);
  return full;
}

/** Снять карты записи: разовые — в колоду, остальные — владельцу в руку. */
function discardEntryCard(s: GameState, e: Entry, toHandAlways = false): void {
  if (!e.uid) return;
  if (!toHandAlways && RETURNS_TO_DECK.has(e.id)) returnToDeck(s, takeFromLimbo(s, e.uid).card);
  else limboToOwner(s, e.uid);
}

/** Снять игрока поддержки с боя (Гипнотизёр, Сети, Дуэлянт) — решение 4.4. */
function removeSupporter(s: GameState, f: Frame, pid: PlayerId): void {
  for (const e of [...(f.entries as Entry[])]) {
    if (e.owner !== pid) continue;
    f.entries = f.entries.filter((x: Entry) => x !== e);
    discardEntryCard(s, e);
  }
  f.supporters = f.supporters.filter((x: any) => x.p !== pid);
  f.removed.push(pid);
  addLog(s, { type: 'supportRemoved', player: pid });
}

// ---------- Что игрок может сыграть ----------

interface PlayOption {
  kind: 'item' | 'profession';
  id: string;
  uid?: string;
  targets?: (PlayerId | number)[];
  needsWinner?: boolean;
}

function supportersOn(f: Frame, side?: Side): PlayerId[] {
  return f.supporters.filter((x: any) => !side || x.side === side).map((x: any) => x.p);
}

function fightOptions(s: GameState, f: Frame, pid: PlayerId): PlayOption[] {
  const role = roleOf(f, pid);
  const res: PlayOption[] = [];
  if (role === 'removed') return res;
  const me = player(s, pid);
  const mySide = sideOf(f, pid);
  if (role !== 'out') {
    for (const c of me.hand) {
      if (f.banned.includes(c.uid)) continue; // отменено Иллюзионистом
      switch (c.id) {
        case 'dagger':
          if (role === 'att') res.push({ kind: 'item', id: c.id, uid: c.uid });
          break;
        case 'gloves':
          if (role === 'def') res.push({ kind: 'item', id: c.id, uid: c.uid });
          break;
        case 'throwing_knives':
          if (role === 'supAtt') res.push({ kind: 'item', id: c.id, uid: c.uid });
          break;
        case 'whip':
          if (role === 'supDef') res.push({ kind: 'item', id: c.id, uid: c.uid });
          break;
        case 'shotgun':
          if (isMain(f, pid)) res.push({ kind: 'item', id: c.id, uid: c.uid });
          break;
        case 'weather_vane': {
          if (!isMain(f, pid)) break;
          const targets = (f.entries as Entry[]).filter((e) => e.booster && e.side !== mySide && e.id !== 'weather_vane').map((e) => e.eid);
          if (targets.length) res.push({ kind: 'item', id: c.id, uid: c.uid, targets });
          break;
        }
        case 'net': {
          if (role !== 'supAtt' && role !== 'supDef') break;
          const targets = supportersOn(f).filter((p) => p !== pid && !cannotHarm(s, f, pid, p));
          if (targets.length) res.push({ kind: 'item', id: c.id, uid: c.uid, targets });
          break;
        }
      }
    }
  }
  const prof = me.profession.id;
  if (!professionAvailable(s, pid, prof)) return res;
  const once = (id: string) => !f.perCombat.includes(`${id}:${pid}`);
  switch (prof) {
    case 'thug':
      if (role === 'att' && once(prof)) res.push({ kind: 'profession', id: prof });
      break;
    case 'grand_master':
      if (role === 'def' && once(prof)) res.push({ kind: 'profession', id: prof });
      break;
    case 'bodyguard':
      if ((role === 'supAtt' || role === 'supDef') && once(prof)) res.push({ kind: 'profession', id: prof });
      break;
    case 'duelist':
      if (isMain(f, pid) && !f.duel) res.push({ kind: 'profession', id: prof });
      break;
    case 'hypnotist': {
      const targets = supportersOn(f);
      if (role === 'att' && once(prof) && targets.length) res.push({ kind: 'profession', id: prof, targets });
      break;
    }
    case 'leader': {
      const t = totals(s, f);
      const targets = supportersOn(f, 'def');
      if (role === 'att' && once(prof) && t.def > t.att && targets.length) res.push({ kind: 'profession', id: prof, targets });
      break;
    }
    case 'illusionist':
      if (role !== 'out') res.push({ kind: 'profession', id: prof });
      break;
    case 'poison_mixer':
      if (!isMain(f, pid) && !f.perCombat.includes('poison_mixer')) res.push({ kind: 'profession', id: prof, needsWinner: true });
      break;
  }
  return res;
}

function afterOptions(s: GameState, f: Frame, pid: PlayerId): PlayOption[] {
  const role = roleOf(f, pid);
  const res: PlayOption[] = [];
  if (role === 'removed') return res;
  const me = player(s, pid);
  const t = totals(s, f);
  if (isMain(f, pid) && f.forced === null && t.att === t.def) {
    const ring = me.hand.find((c) => c.id === 'poison_ring' && !f.banned.includes(c.uid));
    if (ring) res.push({ kind: 'item', id: 'poison_ring', uid: ring.uid });
  }
  const prof = me.profession.id;
  if (professionAvailable(s, pid, prof)) {
    if (prof === 'doctor') res.push({ kind: 'profession', id: prof });
    // Двух Знатоков ядов в одной стычке не бывает (справочник, Подражатель).
    if (prof === 'poison_mixer' && !isMain(f, pid) && !f.perCombat.includes('poison_mixer')) res.push({ kind: 'profession', id: prof, needsWinner: true });
  }
  return res;
}

// ---------- Розыгрыш карт ----------

function playItem(s: GameState, f: Frame, pid: PlayerId, opt: PlayOption, params: any): void {
  const side = sideOf(f, pid)!;
  const uid = opt.uid!;
  if (opt.targets) check(opt.targets.includes(params?.target), 'Выберите цель');
  toLimbo(s, pid, uid);
  addLog(s, { type: 'combatItem', player: pid, card: opt.id, target: params?.target ?? null });
  switch (opt.id) {
    case 'dagger':
    case 'gloves':
      addEntry(f, { owner: pid, uid, id: opt.id, side, controller: pid, value: 1, booster: true });
      break;
    case 'throwing_knives':
    case 'whip':
      // Поддержка не удваивается Двойником: «собственный вклад» поддерживающего.
      addEntry(f, { owner: pid, uid, id: opt.id, side, controller: pid, value: 1, booster: true });
      break;
    case 'shotgun': {
      const e = addEntry(f, { owner: pid, uid, id: 'shotgun', side, controller: pid, value: 0, booster: true });
      e.snapshot = snapshotFor(s, f, pid, e.eid);
      break;
    }
    case 'weather_vane': {
      const target = (f.entries as Entry[]).find((e) => e.eid === params.target)!;
      target.side = side;
      target.controller = pid;
      if (target.id === 'shotgun') target.snapshot = snapshotFor(s, f, pid, target.eid);
      addEntry(f, { owner: pid, uid, id: 'weather_vane', side, controller: pid, value: 0, booster: true });
      break;
    }
    case 'net':
      addEntry(f, { owner: pid, uid, id: 'net', side, controller: pid, value: 0, booster: false });
      removeSupporter(s, f, params.target);
      break;
    case 'poison_ring':
      addEntry(f, { owner: pid, uid, id: 'poison_ring', side, controller: pid, value: 0, booster: false });
      f.forced = pid;
      break;
    default:
      fail('Эту карту нельзя сыграть в стычке');
  }
}

function validateProfessionPlay(s: GameState, f: Frame, pid: PlayerId, opt: PlayOption, params: any): void {
  if (opt.targets) check(opt.targets.includes(params?.target), 'Выберите цель');
  if (opt.needsWinner) {
    check(params?.winner === 'att' || params?.winner === 'def', 'Назовите победителя');
    const w = params.winner === 'att' ? f.att : f.def;
    const l = params.winner === 'att' ? f.def : f.att;
    check(!cannotHarm(s, f, pid, l) || w === s.bribe?.briber, 'Подкупленный не может вредить подкупившему');
  }
}

/** Эффект профессии в стычке (после окна Рома). */
export function applyCombatProfession(s: GameState, pf: Frame, cancelled: boolean): void {
  const f = findFrame(s, 'combat')!;
  const pid: PlayerId = pf.player;
  const params = pf.params ?? {};
  pop(s, pf);
  if (cancelled) return;
  const side = sideOf(f, pid);
  switch (pf.id) {
    case 'thug':
    case 'grand_master':
      addEntry(f, { owner: pid, uid: null, id: pf.id, side: side!, controller: pid, value: 1, booster: false });
      break;
    case 'bodyguard':
      // Решение 2.4б: +1 той стороне, за которую стоит игрок.
      addEntry(f, { owner: pid, uid: null, id: pf.id, side: side!, controller: pid, value: 1, booster: false, prevRevealed: pf.prevRevealed });
      break;
    case 'duelist':
      f.duel = true;
      for (const p of supportersOn(f)) removeSupporter(s, f, p);
      f.queue = [];
      addEntry(f, { owner: pid, uid: null, id: pf.id, side: side!, controller: pid, value: 1, booster: false });
      break;
    case 'hypnotist':
      if (supportersOn(f).includes(params.target)) removeSupporter(s, f, params.target);
      break;
    case 'leader': {
      const t = params.target;
      const sp = f.supporters.find((x: any) => x.p === t && x.side === 'def');
      if (!sp) break;
      // Хлыст и Телохранитель перебежчика возвращаются, он решает заново.
      for (const e of [...(f.entries as Entry[])]) {
        if (e.owner !== t || (e.id !== 'whip' && e.id !== 'bodyguard')) continue;
        f.entries = f.entries.filter((x: Entry) => x !== e);
        if (e.uid) limboToOwner(s, e.uid);
        if (e.id === 'bodyguard') {
          player(s, t).profession.revealed = !!e.prevRevealed;
          f.perCombat = f.perCombat.filter((x: string) => x !== `bodyguard:${t}`);
        }
      }
      sp.side = 'att';
      addLog(s, { type: 'supportFlipped', player: t });
      break;
    }
    case 'illusionist':
      for (const e of [...(f.entries as Entry[])]) {
        if (!e.booster) continue;
        f.entries = f.entries.filter((x: Entry) => x !== e);
        if (e.uid) {
          f.banned.push(e.uid);
          limboToOwner(s, e.uid);
        }
      }
      break;
    case 'poison_mixer':
      f.perCombat.push('poison_mixer');
      f.forced = params.winner === 'att' ? f.att : f.def;
      // Решение 8.10: победитель назначен — окно стычки закрывается, сразу подсчёт и окно после подсчёта
      // (Врач, Кольцо с ядом).
      if (f.step === 'fight') setStep(f, 'result');
      break;
    case 'priest':
      f.priest = pid;
      f.queue = [];
      f.step = 'priest';
      delete f.tid;
      return;
    case 'doctor':
      f.doctor = true;
      addLog(s, { type: 'doctorCancel', player: pid });
      f.step = 'cleanup';
      f.endNow = true; // ход активного игрока заканчивается
      return;
    case 'insurer':
      drawLuggage(s, f.result.loser);
      break;
  }
  f.oks = [];
  delete f.tid;
}

// ---------- Кадр стычки ----------

function supportChoices(s: GameState, f: Frame, pid: PlayerId): { sides: (Side | 'none')[]; priest: boolean } {
  const priest = player(s, pid).profession.id === 'priest' && professionAvailable(s, pid, 'priest');
  if (s.bribe && s.bribe.bribed === pid && isMain(f, s.bribe.briber)) {
    // Подкупленный обязан встать за подкупившего.
    return { sides: [s.bribe.briber === f.att ? 'att' : 'def'], priest };
  }
  return { sides: ['att', 'def', 'none'], priest };
}

function windowPrompt(s: GameState, f: Frame, name: string, opts: (pid: PlayerId) => PlayOption[], only?: PlayerId[]): boolean {
  const waiting = (only ?? allIds(s)).filter((p) => !f.oks.includes(p));
  if (waiting.length === 0) return false;
  const priv: Record<string, Record<string, unknown>> = {};
  for (const p of allIds(s)) priv[p] = { options: opts(p) };
  setPrompt(s, f, 'window', waiting, 'reaction', { window: name, ...publicCombat(s, f) }, priv);
  return true;
}

export function publicCombat(s: GameState, f: Frame): Record<string, unknown> {
  return {
    attacker: f.att,
    defender: f.def,
    supporters: f.supporters,
    removed: f.removed,
    played: (f.entries as Entry[]).map((e) => ({ eid: e.eid, owner: e.owner, id: e.id, side: e.side, value: entryValue(f, e) })),
    totals: totals(s, f),
    forcedWinner: f.forced,
  };
}

function setStep(f: Frame, step: string): void {
  f.step = step;
  f.oks = [];
  delete f.tid;
}

/** Вернуть сыгранные карты: разовые — в колоду, остальные — владельцам в руку. Записи остаются для показа итога. */
function returnPlayedCards(s: GameState, f: Frame): void {
  for (const e of f.entries as Entry[]) {
    discardEntryCard(s, e);
    e.uid = null;
  }
}

function cleanup(s: GameState, f: Frame): void {
  for (const e of f.entries as Entry[]) discardEntryCard(s, e);
  f.entries = [];
  // Взятка: если подкупленный выступил за подкупившего — обязательство выполнено (решение 3.8в).
  if (s.bribe && isMain(f, s.bribe.briber) && f.joinedBriber) {
    addPrivate(s, s.bribe.bribed, { type: 'bribePaid' });
    addPrivate(s, s.bribe.briber, { type: 'bribePaid' });
    s.bribe = null;
  }
  addLog(s, { type: 'combatEnd' });
  pop(s, f);
  // Решение 7.1: «ход заканчивается» (Врач, Священник) = заканчивается действие; второе действие Магистра сохраняется.
}

export const combatHandler: FrameHandler = {
  run(s, f) {
    switch (f.step) {
      case 'defPriest': {
        // Решение 7.12: защищающийся может сыграть Священника до любой поддержки.
        // Запрос получает всегда, чтобы не выдавать, есть ли у него Священник.
        const d = f.def as PlayerId;
        const priest = player(s, d).profession.id === 'priest' && professionAvailable(s, d, 'priest');
        // Профессия открыта и это не доступный Священник — всем и так всё видно, вопрос не нужен.
        if (!priest && player(s, d).profession.revealed) {
          setStep(f, 'support');
          return;
        }
        setPrompt(s, f, 'defenderPriest', [d], 'reaction', { attacker: f.att, defender: d }, { [d]: { priest } });
        return;
      }
      case 'quiet': {
        // Решение 8.15: «Есть чё?» — остальные решают, пусть ли сами разбираются.
        const waiting = f.queue.filter((p: PlayerId) => !f.oks.includes(p));
        if (f.duel || !f.queue.length) {
          setStep(f, 'defPriest');
          return;
        }
        // Подкупленный среди поддержки обязан сразу отработать взятку — вопрос не задаётся, бой обычный.
        const bribed = !!s.bribe && f.queue.includes(s.bribe.bribed) && isMain(f, s.bribe.briber);
        if (bribed) {
          addLog(s, { type: 'quietResult', full: true, bribe: true });
          setStep(f, 'defPriest');
          return;
        }
        if (waiting.length && !f.quietFull) {
          setPrompt(s, f, 'quietPoll', waiting, 'reaction', { attacker: f.att, defender: f.def }, Object.fromEntries(waiting.map((p: PlayerId) => [p, {}])));
          return;
        }
        const full = !!f.quietFull;
        addLog(s, { type: 'quietResult', full });
        if (!full) f.queue = [];
        setStep(f, 'defPriest');
        return;
      }
      case 'support': {
        if (f.duel) f.queue = [];
        const next = f.queue[0];
        if (!next) {
          setStep(f, 'fight');
          return;
        }
        const ch = supportChoices(s, f, next);
        setPrompt(s, f, 'support', [next], 'support', { player: next, ...publicCombat(s, f) }, { [next]: ch });
        return;
      }
      case 'priest': {
        const att = player(s, f.att);
        if (att.hand.length >= 2 && att.hand.some((c) => !isActiveBribe(s, c))) {
          setPrompt(s, f, 'priestGive', [f.att], 'choice', { priest: f.priest }, {
            [f.att]: { cards: att.hand.filter((c) => !isActiveBribe(s, c)).map((c) => c.uid) },
          });
          return;
        }
        f.endNow = true;
        cleanup(s, f);
        return;
      }
      case 'fight':
        if (!windowPrompt(s, f, 'combat', (p) => fightOptions(s, f, p))) setStep(f, 'result');
        return;
      case 'result': {
        const t = totals(s, f);
        addLog(s, { type: 'combatTotals', ...t });
        setStep(f, 'after');
        return;
      }
      case 'after':
        if (!windowPrompt(s, f, 'afterResult', (p) => afterOptions(s, f, p))) {
          const t = totals(s, f);
          const winner = f.forced ?? (t.att > t.def ? f.att : t.def > t.att ? f.def : null);
          f.result = winner ? { winner, loser: winner === f.att ? f.def : f.att } : { tie: true };
          // Итог решён — сыгранные карты уходят со стола до последствий: победитель видит и может забрать их,
          // а проигравший со Шкатулкой — спрятать (в т.ч. только что сыгранный Кинжал).
          returnPlayedCards(s, f);
          addLog(s, { type: 'combatResult', winner, attacker: f.att, ...t });
          setStep(f, winner ? 'choice' : s.deck.length > 0 ? 'tieClair' : 'tie');
        }
        return;
      case 'tieClair': {
        // Ничья: перед добором карты атакующий может сыграть Провидца. Запрос получает всегда, чтобы не выдавать профессию.
        const a = f.att as PlayerId;
        const clairvoyant = player(s, a).profession.id === 'clairvoyant' && professionAvailable(s, a, 'clairvoyant');
        if (!clairvoyant && player(s, a).profession.revealed) {
          setStep(f, 'tie');
          return;
        }
        setPrompt(s, f, 'tieClairvoyant', [a], 'reaction', { attacker: a }, { [a]: { clairvoyant } });
        return;
      }
      case 'tie':
        if (drawLuggage(s, f.att)) addLog(s, { type: 'tieDraw', player: f.att });
        cleanup(s, f);
        return;
      case 'will': {
        // Сначала победитель выбрал (f.choice), теперь проигравший решает, отдать ли Завещание вместо этого.
        const L = f.result.loser;
        setPrompt(s, f, 'giveWill', [L], 'choice', { player: L, winner: f.result.winner, choice: f.choice }, { [L]: {} });
        return;
      }
      case 'choice': {
        const W = f.result.winner;
        setPrompt(s, f, 'winnerChoice', [W], 'choice', { player: W }, { [W]: { options: ['info', 'luggage'] } });
        return;
      }
      case 'casket': {
        const L = f.result.loser;
        setPrompt(s, f, 'casketHide', [L], 'choice', { player: L }, { [L]: { cards: casketHideable(s, L) } });
        return;
      }
      case 'take': {
        const { winner: W, loser: L } = f.result;
        const visible = player(s, L).hand.filter((c) => c.uid !== f.hidden);
        if (!f.seen) {
          f.seen = true;
          addPrivate(s, W, { type: 'sawHand', player: L, cards: visible.map((c) => c.id), hiddenOne: !!f.hidden });
        }
        const takeable = visible.filter((c) => !isActiveBribe(s, c)).map((c) => c.uid);
        setPrompt(s, f, 'winnerTake', [W], 'choice', { player: W }, { [W]: { cards: visible, takeable } });
        return;
      }
      case 'giveBack': {
        const W = f.result.winner;
        const cards = player(s, W).hand.filter((c) => !isActiveBribe(s, c)).map((c) => c.uid);
        if (cards.length === 0) {
          setStep(f, 'insurer');
          return;
        }
        setPrompt(s, f, 'winnerGiveBack', [W], 'choice', { player: W }, { [W]: { cards } });
        return;
      }
      case 'insurer': {
        // Решение 8.8: окно Страховщика только у проигравшего, если он Страховщик и ещё не играл его в этой стычке.
        const L = f.result.loser;
        // Подражатель может скопировать открытого Страховщика, поэтому окно получает и закрытый Подражатель.
        // Решение автора: при пустой колоде багажа свойство не активируется — брать нечего, окна нет.
        const can =
          !!L &&
          s.deck.length > 0 &&
          !f.perCombat.includes(`insurer:${L}`) &&
          (player(s, L).profession.id === 'insurer' || (imitatorReady(s, L) && copyCandidates(s, L).some((o) => player(s, o).profession.id === 'insurer')));
        const insOpt = (p: PlayerId): PlayOption[] => (p === L && player(s, L).profession.id === 'insurer' ? [{ kind: 'profession', id: 'insurer' }] : []);
        if (!can || !windowPrompt(s, f, 'afterWinner', insOpt, [L])) {
          cleanup(s, f);
        }
        return;
      }
      case 'cleanup':
        cleanup(s, f);
        return;
    }
    throw new Error(`combat: неизвестный шаг ${f.step}`);
  },

  input(s, f, pid, a: Action) {
    switch (f.step) {
      case 'defPriest': {
        f.step = 'support';
        delete f.tid;
        if (a.type === 'ok') return;
        check(a.type === 'playProfession', 'Нажмите «Ок» или сыграйте Священника');
        check(player(s, pid).profession.id === 'priest' && professionAvailable(s, pid, 'priest'), 'У вас нет доступного Священника');
        startProfession(s, pid, {}, 'combat'); // если Ром отменит — идёт обычная поддержка
        return;
      }
      case 'tieClair': {
        setStep(f, 'tie');
        if (a.type === 'ok') return;
        check(a.type === 'playProfession', 'Нажмите «Ок» или сыграйте Провидца');
        check(player(s, pid).profession.id === 'clairvoyant' && professionAvailable(s, pid, 'clairvoyant'), 'У вас нет доступного Провидца');
        startProfession(s, pid, {}); // эффект как в свой ход; после него атакующий тянет карту
        return;
      }
      case 'quiet': {
        check(a.type === 'choose' && (a.value === 'ok' || a.value === 'full'), 'Нажмите «Ок» или «Полный бой»');
        check(f.queue.includes(pid) && !f.oks.includes(pid), 'Вы уже ответили');
        f.oks.push(pid);
        if (a.value === 'full') {
          f.quietFull = true;
          addLog(s, { type: 'quietFull', player: pid }); // кто выбрал полный бой, видят все
        }
        return;
      }
      case 'support': {
        const ch = supportChoices(s, f, pid);
        if (a.type === 'playProfession') {
          check(ch.priest, 'Сейчас нельзя сыграть Священника');
          f.queue.shift();
          f.queue.unshift(pid); // если Ром отменит Священника, игрок выберет сторону
          delete f.tid;
          startProfession(s, pid, {}, 'combat');
          return;
        }
        check(a.type === 'support' && ch.sides.includes(a.side), 'Выберите сторону');
        f.queue.shift();
        delete f.tid;
        if (a.side !== 'none') {
          f.supporters.push({ p: pid, side: a.side });
          if (s.bribe && s.bribe.bribed === pid && isMain(f, s.bribe.briber)) f.joinedBriber = true;
        }
        addLog(s, { type: 'support', player: pid, side: a.side });
        return;
      }
      case 'priest': {
        check(a.type === 'choose', 'Выберите предмет для Священника');
        const c = player(s, f.att).hand.find((x) => x.uid === a.value);
        check(c && !isActiveBribe(s, c), 'Эту карту нельзя отдать');
        transferFromHand(s, f.att, f.priest, c.uid);
        addLog(s, { type: 'priestPaid', from: f.att, to: f.priest });
        f.endNow = true;
        f.step = 'cleanup';
        return;
      }
      case 'fight':
      case 'after':
      case 'insurer': {
        if (a.type === 'ok') {
          if (!f.oks.includes(pid)) f.oks.push(pid);
          return;
        }
        const opts =
          f.step === 'fight'
            ? fightOptions(s, f, pid)
            : f.step === 'after'
              ? afterOptions(s, f, pid)
              : pid === f.result.loser && player(s, pid).profession.id === 'insurer' && !f.perCombat.includes(`insurer:${pid}`)
                ? [{ kind: 'profession' as const, id: 'insurer' }]
                : [];
        let opt: PlayOption | undefined;
        if (a.type === 'playItem') opt = opts.find((o) => o.kind === 'item' && o.uid === a.uid);
        else if (a.type === 'playProfession') opt = opts.find((o) => o.kind === 'profession');
        check(opt, 'Сейчас это сыграть нельзя');
        const params = (a as any).params ?? {};
        f.oks = [];
        delete f.tid;
        if (opt.kind === 'item') {
          playItem(s, f, pid, opt, params);
          return;
        }
        validateProfessionPlay(s, f, pid, opt, params);
        if (['thug', 'grand_master', 'bodyguard', 'hypnotist', 'leader', 'insurer'].includes(opt.id)) f.perCombat.push(`${opt.id}:${pid}`);
        startProfession(s, pid, params, 'combat');
        return;
      }
      case 'will': {
        check(a.type === 'choose', 'Отдать Завещание?');
        if (a.value) {
          const { winner: W, loser: L } = f.result;
          const will = player(s, L).hand.find((c) => c.id === 'will')!;
          transferFromHand(s, L, W, will.uid);
          addLog(s, { type: 'willGiven', from: L, to: W });
          setStep(f, 'insurer');
        } else applyWinnerChoice(s, f);
        return;
      }
      case 'choice': {
        check(a.type === 'choose' && (a.value === 'info' || a.value === 'luggage'), 'Выберите: информация или багаж');
        const { winner: W, loser: L } = f.result;
        addLog(s, { type: 'winnerChoice', player: W, choice: a.value });
        f.choice = a.value;
        // Проигравший с Завещанием решает, отдать ли его, уже зная выбор победителя.
        if (hasCard(s, L, 'will')) setStep(f, 'will');
        else applyWinnerChoice(s, f);
        return;
      }
      case 'casket': {
        check(a.type === 'choose', 'Выберите карту, которую оставите');
        const L = f.result.loser;
        check(casketHideable(s, L).includes(a.value as string), 'Выберите карту из руки, кроме самой Шкатулки');
        f.hidden = a.value; // решение 4.2
        setStep(f, 'take');
        return;
      }
      case 'take': {
        check(a.type === 'choose', 'Выберите карту или откажитесь');
        const { winner: W, loser: L } = f.result;
        if (a.value === null) {
          addLog(s, { type: 'winnerTookNothing', player: W, from: L });
          setStep(f, 'insurer');
          return;
        }
        const lp = player(s, L);
        const c = lp.hand.find((x) => x.uid === a.value);
        check(c && c.uid !== f.hidden && !isActiveBribe(s, c), 'Эту карту забрать нельзя');
        const wasOnly = lp.hand.length === 1;
        transferFromHand(s, L, W, c.uid);
        addLog(s, { type: 'winnerTook', player: W, from: L });
        addPrivate(s, L, { type: 'lostCard', card: c.id, to: W });
        // Решение 4.8: забрали единственную карту — победитель отдаёт свою.
        setStep(f, wasOnly ? 'giveBack' : 'insurer');
        return;
      }
      case 'giveBack': {
        check(a.type === 'choose', 'Выберите карту, которую отдадите');
        const { winner: W, loser: L } = f.result;
        const c = player(s, W).hand.find((x) => x.uid === a.value);
        check(c && !isActiveBribe(s, c), 'Эту карту отдать нельзя');
        transferFromHand(s, W, L, c.uid);
        addPrivate(s, L, { type: 'received', card: c.id, from: W });
        addLog(s, { type: 'winnerGaveBack', player: W, to: L });
        setStep(f, 'insurer');
        return;
      }
    }
    fail('Сейчас этого сделать нельзя');
  },

  timeout(s, f) {
    const P = s.prompt!.players;
    switch (f.step) {
      case 'defPriest':
        return [{ pid: P[0], action: { type: 'ok' } }];
      case 'quiet':
        return P.map((pid) => ({ pid, action: { type: 'choose', value: 'ok' } as Action }));
      case 'tieClair':
        return [{ pid: P[0], action: { type: 'ok' } }];
      case 'support': {
        const ch = supportChoices(s, f, P[0]);
        // Решение 6.4: не участвует; подкупленный — за подкупившего.
        return [{ pid: P[0], action: { type: 'support', side: ch.sides.length === 1 ? ch.sides[0] : 'none' } }];
      }
      case 'priest':
        return [{ pid: f.att, action: { type: 'choose', value: peekShuffle(s, s.prompt!.private[f.att].cards as string[])[0] } }];
      case 'fight':
      case 'after':
      case 'insurer':
        return P.map((pid) => ({ pid, action: { type: 'ok' } as Action }));
      case 'will':
        return [{ pid: P[0], action: { type: 'choose', value: false } }];
      case 'choice':
        return [{ pid: P[0], action: { type: 'choose', value: 'info' } }];
      case 'casket':
        return [{ pid: P[0], action: { type: 'choose', value: peekShuffle(s, casketHideable(s, P[0]))[0] } }];
      case 'take':
        return [{ pid: P[0], action: { type: 'choose', value: null } }];
      case 'giveBack':
        return [{ pid: P[0], action: { type: 'choose', value: peekShuffle(s, s.prompt!.private[P[0]].cards as string[])[0] } }];
    }
    return [];
  },
};

export { removeFromHand, giveCard };

/** Что можно спрятать Шкатулкой: любую карту руки, кроме неё самой (решение 4.2). */
function casketHideable(s: GameState, pid: PlayerId): string[] {
  return player(s, pid).hand.filter((c) => c.id !== 'casket').map((c) => c.uid);
}

/** Выполнить выбор победителя (информация или багаж), если проигравший не отдал Завещание. */
function applyWinnerChoice(s: GameState, f: Frame): void {
  const { winner: W, loser: L } = f.result;
  if (f.choice === 'info') {
    const l = player(s, L);
    addPrivate(s, W, { type: 'sawInfo', player: L, affiliation: l.affiliation, profession: l.profession.id });
    addPeek(s, W, L, 'info');
    setStep(f, 'insurer');
  } else {
    // Кроме Шкатулки прятать нечего — она не срабатывает, победитель грабит как обычно.
    setStep(f, hasCard(s, L, 'casket') && casketHideable(s, L).length > 0 ? 'casket' : 'take');
  }
}
