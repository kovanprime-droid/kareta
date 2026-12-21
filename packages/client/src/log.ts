import { cardName, orgName, profName, sideName } from './names';

type E = Record<string, any>;
/** В журнале сумки всегда без буквы: по ней видно, во что сумка превратится. */
const logCard = (id: string) => (id === 'bag_a' || id === 'bag_b' || id === 'bag_blank' ? 'Сумка' : cardName(id));
const REASONS: Record<string, string> = {
  declared: 'победа объявлена верно',
  declarerHasNoItem: 'у объявившего нет своего победного предмета',
  blackPearl: 'у объявившего Чёрная жемчужина',
  wrongAllies: 'союзники названы неверно',
  wrongItemCount: 'названо неверное число предметов',
  wrongItems: 'победные предметы указаны неверно',
  magisterFailed: 'Магистр объявлен неверно',
  abandoned: 'отключившийся игрок не вернулся за 5 минут',
};

/** Записи без информации о механиках и картах — в журнале не показываем. */
export function logHidden(e: E): boolean {
  return ['turnEnd', 'combatEnd', 'combatTotals', 'revolutionDone', 'peek', 'peekReset'].includes(e.type) || (e.type === 'winnerChoice' && e.choice !== 'info');
}

/** Текст записи журнала. nm — имя игрока по id. */
export function logText(e: E, nm: (id: string) => string): string {
  const p = (id: any) => nm(String(id));
  switch (e.type) {
    // общий журнал
    case 'turnStart': return `— Ход ${e.turn}: ходит ${p(e.player)} —`;
    case 'pass': return `${p(e.player)}: пропуск`;
    case 'magisterClaim': return `${p(e.player)} объявляет себя Магистром. Карта на столе: ${orgName(e.tableOrg)}`;
    case 'profession': {
      let t = `${p(e.player)} вскрывает профессию «${profName(e.profession)}»`;
      if (e.target) t += `, цель: ${p(e.target)}`;
      if (e.named) t += `, называет «${logCard(e.named)}»`;
      if (e.kind) t += e.kind === 'affiliation' ? ' (смотрит принадлежность)' : ' (смотрит багаж)';
      if (e.winner) t += `, победитель: ${e.winner === 'att' ? 'атакующий' : 'защищающийся'}`;
      return t;
    }
    case 'doctorCancel': return `🩺 Врач ${p(e.player)}: последствия стычки отменены, никто ничего не забирает`;
    case 'professionChanged': return `${p(e.player)} меняет профессию`;
    case 'professionDeckReshuffled': return 'Колода профессий закончилась: сброс перемешан в новую колоду';
    case 'imitated': return `🎭 ${p(e.player)} — Подражатель: копирует «${profName(e.profession)}» у ${p(e.target)}`;
    case 'imitatorAlly': return `🎭 Подражатель ${p(e.player)} скопировал(а) союзника ${p(e.target)}! Оба меняют профессии`;
    case 'imitatorLost': return `🎭 Оригинал у ${p(e.target)} закрылся — Подражатель ${p(e.player)} меняет профессию`;
    case 'rum': return `🃏 ${p(e.player)} играет Ром и отменяет «${profName(e.cancels)}» у ${p(e.target)}`;
    case 'parliamentEnds': return 'Действие Парламентёра закончилось';
    case 'hammer': return `${p(e.player)} уничтожает свой предмет Молотом`;
    case 'emptyHandDraw': return `${p(e.player)} берёт карту из колоды (пустая рука)`;
    case 'handLimitGive': return `${p(e.from)} отдаёт лишнюю карту → ${p(e.to)}`;
    case 'tradeOffer': return `${p(e.from)} предлагает обмен → ${p(e.to)}`;
    case 'tradeAccepted': return `${p(e.to)} принимает обмен${e.forced ? ' (Дипломат угадал предмет)' : ''}`;
    case 'tradeRefused': return e.reason === 'noLegalCard' ? `${p(e.to)} нечем ответить, обмен не состоялся` : `${p(e.to)} отказывается от обмена`;
    case 'diplomatMiss': return `Дипломат не угадал: у ${p(e.player)} нет названного предмета`;
    case 'tradeDone': return `Обмен ${p(e.from)} ↔ ${p(e.to)} состоялся${e.reseller ? ` (вмешался ${p(e.reseller)})` : ''}${e.silent ? ' (молча)' : ''}`;
    case 'tradeEffect': {
      const isBag = e.card === 'bag_a' || e.card === 'bag_b' || e.card === 'bag_blank';
      // Партия 24: срабатывание Зеркала было незаметно — пишем явно, что произошло.
      if (e.viaMirror) return `🪞 ${p(e.player)}: Зеркало копирует «${logCard(e.card)}»${isBag ? ' — берёт карту из багажа' : ''}`;
      return `🃏 ${p(e.player)} сыграл(а) «${logCard(e.card)}»${isBag ? ' — берёт карту из багажа' : ''}`;
    }
    case 'sextantDone': return `Секстант: все передали по предмету ${e.dir === 1 ? 'по часовой стрелке' : 'против часовой стрелки'}`;
    case 'attack': return `⚔ ${p(e.attacker)} атакует ${p(e.defender)}${e.quiet ? ' (Есть чё?)' : ''}`;
    case 'quietFull': return `${p(e.player)}: «Полный бой!»`;
    case 'quietResult': return e.bribe ? 'Есть чё? — полный бой: подкупленный обязан отработать взятку' : e.full ? 'Есть чё? — полный бой' : 'Есть чё? — пусть сами разбираются: все воздержались';
    case 'support': return `${p(e.player)}: ${e.side === 'none' ? 'не участвует' : 'за ' + sideName(e.side)}`;
    case 'supportRemoved': return `${p(e.player)} снят(а) со стычки`;
    case 'supportFlipped': return `${p(e.player)} переходит на сторону атакующего`;
    case 'combatItem': return `🃏 ${p(e.player)} играет «${logCard(e.card)}»${e.target != null && typeof e.target === 'string' ? ` на ${p(e.target)}` : ''}`;
    case 'combatResult': {
      // Счёт: сначала очки победителя.
      const [a, d] = [e.att ?? 0, e.def ?? 0];
      if (!e.winner) return `Ничья (${a}-${d})`;
      return `Победил(а) ${p(e.winner)} (${e.winner === e.attacker ? `${a}-${d}` : `${d}-${a}`})`;
    }
    case 'tieDraw': return `${p(e.player)} берёт карту из колоды (ничья)`;
    case 'willGiven': return `${p(e.from)} отдаёт Завещание → ${p(e.to)}`;
    case 'winnerChoice': return `${p(e.player)} выбирает информацию`;
    case 'winnerTookNothing': return `${p(e.player)} ничего не берёт у ${p(e.from)}`;
    case 'winnerTook': return `${p(e.player)} забирает предмет у ${p(e.from)}`;
    case 'winnerGaveBack': return `${p(e.player)} отдаёт свой предмет → ${p(e.to)}`;
    case 'priestPaid': return `${p(e.from)} отдаёт предмет Священнику ${p(e.to)}`;
    case 'declare': return `${p(e.player)} объявляет победу! Союзники: ${e.allies.map(p).join(', ') || 'нет'}; предметы у: ${e.items.map(p).join(', ')}`;
    case 'gameOver': if (e.winner && e.by && e.reason !== 'declared') return `ПАРТИЯ ОКОНЧЕНА. ${p(e.by)} совершил(а) ошибку. Побеждает ${orgName(e.winner)} (${REASONS[e.reason] ?? e.reason})`;
      return `ПАРТИЯ ОКОНЧЕНА. ${e.winner ? 'Побеждает ' + orgName(e.winner) : 'Без победителя'} (${REASONS[e.reason] ?? e.reason})`;
    case 'peek':
      return e.what === 'info'
        ? `${p(e.viewer)} смотрел(а) принадлежность и профессию ${p(e.target)}`
        : `${p(e.viewer)} смотрел(а) принадлежность ${p(e.target)}`;
    // личный журнал
    case 'setup': return `Вам раздали: принадлежность ${orgName(e.affiliation)}, профессия «${profName(e.profession)}», багаж: ${e.hand.map(logCard).join(', ')}`;
    case 'drew': return `Вы взяли из колоды: ${logCard(e.card)}`;
    case 'received': return `Вы получили «${logCard(e.card)}» от ${p(e.from)}`;
    case 'lostCard': return `${p(e.to)} забрал(а) у вас «${logCard(e.card)}»`;
    case 'stole': return `Вы украли у ${p(e.from)}: ${logCard(e.card)}`;
    case 'stolen': return `${p(e.by)} украл(а) у вас «${logCard(e.card)}»`;
    case 'newProfession': return `Ваша новая профессия: ${profName(e.profession)}`;
    case 'newAffiliation': return `Ваша принадлежность теперь: ${orgName(e.affiliation)}`;
    case 'sawAffiliation': return `Вы узнали: ${p(e.player)} — ${orgName(e.affiliation)}`;
    case 'sawHand': return `Багаж ${p(e.player)}: ${e.cards.map(logCard).join(', ') || 'пусто'}${e.hiddenOne ? ' (+1 спрятана Шкатулкой)' : ''}`;
    case 'sawInfo': return `Вы узнали: ${p(e.player)} — ${orgName(e.affiliation)}, профессия «${profName(e.profession)}»`;
    case 'sawDeck': return `Колода багажа сверху вниз: ${e.cards.map(logCard).join(', ')}`;
    case 'sawProfessions': return `Вы посмотрели профессии: ${e.professions.map(profName).join(', ')}`;
    case 'sawTradeCards': return `Карты в обмене: ${e.cards.map(logCard).join(', ')}`;
    case 'sawRevolution': return `Революция, вам отдали: ${e.cards.map((c: E) => `${logCard(c.card)} (от ${p(c.from)})`).join(', ')}`;
    case 'hammerDestroyed': return `Молот уничтожил ваш предмет «${logCard(e.card)}»`;
    case 'bribed': return `Вас подкупил(а) ${p(e.by)} (Взятка)`;
    case 'bribedOther': return `Вы подкупили ${p(e.who)} (Взятка)`;
    case 'bribePaid': return 'Взятка отработана';
  }
  return `${e.type} ${JSON.stringify(e)}`;
}
