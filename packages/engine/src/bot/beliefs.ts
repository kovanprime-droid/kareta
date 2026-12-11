// Догадки бота о составе команд.
// Бот перебирает все расклады принадлежностей, совместимые с тем, что он знает, и держит для каждого вес.
// Твёрдые факты (увидел принадлежность, Магистр, Подражатель-союзник) вычёркивают расклады,
// поведение игроков (поддержка, атаки, обмены) сдвигает веса.
import type { Org, PlayerId } from '../types';

export interface Hypothesis {
  /** Принадлежность каждого игрока, в порядке ids. */
  orgs: Org[];
  /** Карта на столе (нечётное число игроков) или null. */
  table: Org | null;
  /** Логарифм веса. */
  lw: number;
}

/** Сколько карт каждой организации в игре (спецификация 2). */
export function orgCount(n: number): number {
  return n <= 4 ? 2 : n <= 6 ? 3 : 4;
}

/** Нижняя граница логарифма веса от мягких свидетельств. */
export const SOFT_FLOOR = -8;

export const other = (o: Org): Org => (o === 'A' ? 'B' : 'A');

export class Beliefs {
  hyps: Hypothesis[] = [];
  readonly idx: Map<PlayerId, number>;

  constructor(
    readonly ids: PlayerId[],
    readonly me: PlayerId,
    public myOrg: Org,
  ) {
    this.idx = new Map(ids.map((p, i) => [p, i]));
    this.reset(myOrg);
  }

  get hasTable(): boolean {
    return this.ids.length % 2 === 1;
  }

  /** Все расклады заново (начало партии, Философ). */
  reset(myOrg: Org): void {
    this.myOrg = myOrg;
    const n = this.ids.length;
    const per = orgCount(n);
    const slots = n + (this.hasTable ? 1 : 0); // последний слот — стол
    const meI = this.idx.get(this.me)!;
    const res: Hypothesis[] = [];
    const cur: Org[] = new Array(slots);
    const rec = (i: number, a: number, b: number) => {
      if (i === slots) {
        if (a === per && b === per) res.push({ orgs: cur.slice(0, n), table: this.hasTable ? cur[n] : null, lw: 0 });
        return;
      }
      if (i === meI) {
        cur[i] = myOrg;
        if (myOrg === 'A') rec(i + 1, a + 1, b);
        else rec(i + 1, a, b + 1);
        return;
      }
      cur[i] = 'A';
      if (a < per) rec(i + 1, a + 1, b);
      cur[i] = 'B';
      if (b < per) rec(i + 1, a, b + 1);
    };
    rec(0, 0, 0);
    this.hyps = res;
    this.seen = new Map();
  }

  org(h: Hypothesis, p: PlayerId): Org {
    return h.orgs[this.idx.get(p)!];
  }

  /** Твёрдый факт: оставить только подходящие расклады. Если не осталось ни одного — факт игнорируется. */
  constrain(pred: (h: Hypothesis) => boolean): void {
    const keep = this.hyps.filter(pred);
    if (keep.length > 0) this.hyps = keep;
  }

  knowOrg(p: PlayerId, o: Org): void {
    if (p === this.me) return;
    this.constrain((h) => this.org(h, p) === o);
  }

  knowTable(o: Org): void {
    this.constrain((h) => h.table === o);
  }

  knowAllies(a: PlayerId, b: PlayerId): void {
    this.constrain((h) => this.org(h, a) === this.org(h, b));
  }

  /** Мягкое свидетельство: вес расклада умножается на f(h). */
  soft(f: (h: Hypothesis) => number): void {
    for (const h of this.hyps) h.lw += Math.log(Math.max(1e-6, f(h)));
    // Не даём весам уйти в бесконечность: нормируем по максимуму.
    // Поведение — не доказательство: мягкие свидетельства не могут сделать расклад невозможным.
    const m = Math.max(...this.hyps.map((h) => h.lw));
    for (const h of this.hyps) h.lw = Math.max(SOFT_FLOOR, h.lw - m);
  }

  /** «a и b в одной команде» — свидетельство силы k (k > 1 — за, k < 1 — против). */
  sameTeam(a: PlayerId, b: PlayerId, k: number, slow = false, tag = ''): void {
    if (a === b || k === 1) return;
    // Повторные сигналы об одной и той же паре сильно связаны между собой (игрок раз за разом
    // поступает по своей догадке) — каждый следующий весит меньше.
    const key = (a < b ? a + '|' + b : b + '|' + a) + (k > 1 ? '+' : '-') + (slow ? 's' : '') + tag;
    const c = this.seen.get(key) ?? 0;
    this.seen.set(key, c + 1);
    // Поддержка (slow) — «в динамике» (автор): одна поддержка ещё не повод доверять (вес 0.45),
    // вторая — 0.75, дальше каждая стабильная поддержка весит полностью: доверие растёт со временем.
    // Так одной показной поддержкой бота не склонить к союзу (партия 17).
    const eff = slow ? Math.exp(Math.log(k) * Math.min(1, 0.45 + 0.3 * c)) : Math.exp(Math.log(k) / (1 + c));
    this.soft((h) => (this.org(h, a) === this.org(h, b) ? eff : 1));
  }

  private seen = new Map<string, number>();

  /** Стратег поменял принадлежности a и b (если они разные). */
  swap(a: PlayerId, b: PlayerId): void {
    const ia = this.idx.get(a)!;
    const ib = this.idx.get(b)!;
    for (const h of this.hyps) {
      const o = h.orgs.slice();
      [o[ia], o[ib]] = [o[ib], o[ia]];
      h.orgs = o;
    }
    this.merge();
  }

  /** Склеить одинаковые расклады. */
  private merge(): void {
    const m = new Map<string, Hypothesis>();
    for (const h of this.hyps) {
      const k = h.orgs.join('') + (h.table ?? '');
      const x = m.get(k);
      if (!x) m.set(k, h);
      else {
        const hi = Math.max(x.lw, h.lw);
        x.lw = hi + Math.log(Math.exp(x.lw - hi) + Math.exp(h.lw - hi));
      }
    }
    this.hyps = [...m.values()];
  }

  /** Осторожность: при temper < 1 мягкие свидетельства весят меньше (для необратимых решений). */
  temper = 1;

  /** Нормированные вероятности раскладов. */
  probs(): number[] {
    const m = Math.max(...this.hyps.map((h) => h.lw));
    const w = this.hyps.map((h) => Math.exp((h.lw - m) * this.temper));
    const sum = w.reduce((a, b) => a + b, 0);
    return w.map((x) => x / sum);
  }

  /** Вероятность, что игрок p в моей команде. */
  pAlly(p: PlayerId): number {
    if (p === this.me) return 1;
    return this.prob((h) => this.org(h, p) === this.myOrg);
  }

  /** Вероятность, что a и b в одной команде. */
  pSame(a: PlayerId, b: PlayerId): number {
    if (a === b) return 1;
    return this.prob((h) => this.org(h, a) === this.org(h, b));
  }

  prob(pred: (h: Hypothesis) => boolean): number {
    const p = this.probs();
    let s = 0;
    this.hyps.forEach((h, i) => {
      if (pred(h)) s += p[i];
    });
    return s;
  }

  /** Самый вероятный состав моей команды (без меня) и его вероятность. */
  bestTeam(): { allies: PlayerId[]; p: number } {
    const p = this.probs();
    const byTeam = new Map<string, number>();
    this.hyps.forEach((h, i) => {
      const k = this.ids.filter((x) => x !== this.me && this.org(h, x) === this.myOrg).join(',');
      byTeam.set(k, (byTeam.get(k) ?? 0) + p[i]);
    });
    let best = '';
    let bp = -1;
    for (const [k, v] of byTeam) if (v > bp) [best, bp] = [k, v];
    return { allies: best ? best.split(',') : [], p: bp };
  }

  /** Вероятность по одним твёрдым фактам (все оставшиеся расклады равновероятны). */
  hardProb(pred: (h: Hypothesis) => boolean): number {
    return this.hyps.filter(pred).length / this.hyps.length;
  }

  /** Вероятность, что моя организация в меньшинстве (её карта на столе). */
  pMinority(): number {
    if (!this.hasTable) return 0;
    return this.prob((h) => h.table === this.myOrg);
  }
}
