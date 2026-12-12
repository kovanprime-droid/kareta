import { getPlayerView, getSpectatorView } from '../src/view';
import { GameState } from '../src/types';

export function checkInvariants(s: GameState, deep = true): void {
  const n = s.players.length;
  const uids: string[] = [
    ...s.players.flatMap((p) => p.hand.map((c) => c.uid)),
    ...s.deck.map((c) => c.uid),
    ...s.removedCards.map((c) => c.uid),
    ...s.limbo.map((l) => l.card.uid),
  ];
  if (uids.length !== 36) throw new Error(`Карт багажа ${uids.length}, а должно быть 36`);
  if (new Set(uids).size !== 36) throw new Error('Карта раздвоилась');
  const profs = [...s.players.map((p) => (p.profession.imitator ? 'imitator' : p.profession.id)), ...s.professionDeck, ...s.professionDiscard, ...s.removedProfessions, ...s.stack.flatMap((f) => (f.t === 'prof' && f.id === 'unemployed' && f.options && s.prompt?.kind === 'unemployedPick' ? f.options : []))];
  if (profs.length !== 25 || new Set(profs).size !== 25) throw new Error(`Профессий ${profs.length}`);
  const affs = s.players.map((p) => p.affiliation).concat(s.table.org ? [s.table.org] : []);
  const a = affs.filter((x) => x === 'A').length;
  if (a * 2 !== affs.length) throw new Error('Принадлежности разошлись');
  if (s.bribe) {
    const holder = s.players.find((p) => p.hand.some((c) => c.id === 'bribe'));
    const inLimbo = s.limbo.find((l) => l.card.id === 'bribe');
    if (holder?.id !== s.bribe.bribed && inLimbo?.owner !== s.bribe.bribed)
      throw new Error('Действующая Взятка не у подкупленного');
  }
  for (const p of s.players) {
    const im = p.profession.imitator;
    if (im?.pending && !(s.prompt?.players.includes(p.id))) throw new Error('Копия Подражателя ждёт не того игрока');
  }
  if (s.status === 'playing' && !s.prompt) throw new Error('Партия идёт, но никто не ходит');
  if (s.status === 'playing' && s.prompt!.players.length === 0) throw new Error('Пустой список игроков в запросе');
  // Утечки: чужие карты (uid) и принадлежности не попадают в представление игрока.
  if (s.status === 'playing' && deep) {
    for (const me of s.players) {
      const v = getPlayerView(s, me.id);
      const json = JSON.stringify({ ...v, log: [], privateLog: [] });
      const pubJson = JSON.stringify(v.log.slice(-30));
      for (const o of s.players) {
        if (o.id === me.id) continue;
        const allowed = v.prompt?.kind === 'winnerTake' && v.prompt.mine;
        if (!allowed) for (const c of o.hand) if (json.includes(`"${c.uid}"`)) throw new Error(`Утечка: ${me.id} видит карту ${o.id}`);
      }
      if (pubJson.includes('"affiliation":')) throw new Error('Принадлежность в общем журнале');
      for (const pv of v.players) if (pv.affiliation !== undefined || pv.hand !== undefined) throw new Error('Утечка руки/принадлежности');
    }
    // Зритель (решение 9.1): ни одной карты из рук, ни одной принадлежности, ничего личного.
    const sv = getSpectatorView(s);
    const sJson = JSON.stringify(sv);
    for (const o of s.players) for (const c of o.hand) if (sJson.includes(`"${c.uid}"`)) throw new Error(`Утечка: зритель видит карту ${o.id}`);
    if (sJson.includes('"affiliation":')) throw new Error('Утечка: зритель видит принадлежность');
    if (sv.me !== null || sv.privateLog.length || sv.prompt?.private || sv.prompt?.mine) throw new Error('Утечка: у зрителя личные сведения');
  }
}
