// Pausas de la emisión (sin React). Algo puede seguir "en emisión" en el sitio y no sacar episodios durante
// semanas o meses. AniList lo deja ver por las fechas de sus episodios; MyAnimeList no dice nada, así que ahí
// solo cuentan las que pone el usuario. Cada sitio usa solo sus datos.
import { addDays, dayKey, diffDays, parseDay, resolveAt, unixDay } from './calendar';
import type { AirBreak, CalBreak, CalEntry, ManualCal, NextEpisode } from '../types';

const DAY_S = 86_400;
const WEEK_S = 7 * DAY_S;
// Más de 8 días entre dos episodios seguidos es una pausa (con margen para cambios de hora o de día).
export const isLongGap = (from: number, to: number) => to - from > 8 * DAY_S;

// --- Colocar las pausas -------------------------------------------------------------

function autoBreaks(e: CalEntry, now: number): CalBreak[] {
  if (e.provider !== 'anilist') return [];
  const eps = [...(e.aired || [])];
  if (e.slotEp != null && e.slotAt && !eps.some((x) => x.ep === e.slotEp)) eps.push({ ep: e.slotEp, at: e.slotAt });
  const make = (from: string, x: { ep: number; at: number }): CalBreak => ({ from, to: unixDay(x.at), ep: x.ep, at: x.at, usual: false, auto: true });
  const out = eps.slice(1).flatMap((x, i) => (x.ep === eps[i].ep + 1 && isLongGap(eps[i].at, x.at) ? [make(dayKey(addDays(parseDay(unixDay(eps[i].at)), 1)), x)] : []));
  // Sin historial no se sabe desde cuándo: al menos no se inventan episodios de hoy al regreso.
  if (!e.aired?.length && eps.length && eps[0].ep > 1 && isLongGap(now, eps[0].at)) out.push(make(unixDay(now), eps[0]));
  return out;
}

// Une las del usuario con las de AniList. Donde chocan manda el usuario, salvo que AniList ya confirme el regreso.
export function placeBreaks(e: CalEntry, mine: AirBreak[], now: number): CalBreak[] {
  const today = unixDay(now);
  // Si el usuario ya puso episodios semanales dentro de una pausa deducida, mandan los suyos.
  let auto = autoBreaks(e, now).filter((a) => !e.manual?.eps.some((x) => x.follow && unixDay(x.at) >= a.from && unixDay(x.at) < a.to!));
  const out: CalBreak[] = [];
  for (const m of mine) {
    const hit = auto.filter((a) => m.from < a.to! && (!m.to || m.to > a.from));
    if (hit.some((a) => a.to! <= today)) continue;
    auto = auto.filter((a) => !hit.includes(a));
    const from = hit[0] && hit[0].from < m.from ? hit[0].from : m.from;
    out.push({ from, to: m.to || null, ep: m.ep ?? hit[0]?.ep ?? null, at: null, usual: !!m.usual, auto: false });
  }
  return [...out, ...auto].sort((a, b) => a.from.localeCompare(b.from));
}

// Guarda una pausa en la lista del usuario: sustituye a la que se edita y a las que se crucen con ella.
export function withBreak(list: AirBreak[] | undefined, old: AirBreak | undefined, b: AirBreak | null): AirBreak[] {
  const rest = (list || []).filter((x) => x !== old && !(b && x.from < (b.to || '9999') && (x.to || '9999') > b.from));
  return (b ? [...rest, b] : rest).sort((x, y) => x.from.localeCompare(y.from));
}

// --- Estado actual ------------------------------------------------------------------

export interface OnBreak {
  to: string | null;
  ep: number | null;
  auto: boolean;
  mine?: AirBreak; // la pausa guardada, si es del usuario
}

// ¿Está en pausa hoy? `next` es el próximo episodio según AniList (null en MyAnimeList).
export function onBreak(next: NextEpisode | null, mine: AirBreak[] | undefined, now = Date.now() / 1000): OnBreak | null {
  const today = unixDay(now);
  const m = (mine || []).find((b) => b.from <= today && (!b.to || b.to > today));
  const long = !!next && next.episode > 1 && isLongGap(now, next.at);
  if (m) return { to: m.to || null, ep: m.ep ?? (long ? next!.episode : null), auto: false, mine: m };
  if (!long) return null;
  // El usuario ya dijo que ese mismo episodio volvió antes.
  if ((mine || []).some((b) => b.to && b.to <= today && b.ep === next!.episode)) return null;
  return { to: unixDay(next!.at), ep: next!.episode, auto: true };
}
export const entryOnBreak = (e: CalEntry, mine: AirBreak[] | undefined, now?: number) =>
  e.kind === 'air' ? onBreak(e.slotEp != null && e.slotAt ? { episode: e.slotEp, at: e.slotAt } : null, mine, now) : null;

// --- Tramos entre pausas ------------------------------------------------------------

export interface Span {
  from: string;
  until: string | null; // primer día de la pausa siguiente
  back: boolean; // empieza al volver de una pausa
  at: number | null; // un horario semanal de referencia…
  ep: number | null; // …y el episodio que sale en él
  approx: boolean;
  k0: number; // semana (desde `at`) del primer episodio del tramo
}

// Primera semana, contada desde `at`, que cae en `day` o después.
function weekFrom(at: number, day: string): number {
  let k = Math.ceil(diffDays(parseDay(day), parseDay(unixDay(at))) / 7) - 1;
  while (unixDay(at + k * WEEK_S) < day) k++;
  return k;
}
const lastWeek = (s: Span) => (s.until ? weekFrom(s.at!, s.until) - 1 : Infinity);

const cache = new WeakMap<CalEntry, Span[]>();
export function breakSpans(e: CalEntry): Span[] {
  const hit = cache.get(e);
  if (hit) return hit;
  const breaks = e.breaks || [];
  const known = [...(e.aired || []), ...(e.slotEp != null && e.slotAt ? [{ ep: e.slotEp, at: e.slotAt }] : [])];
  const spans: Span[] = [];
  for (let i = 0; i <= breaks.length; i++) {
    const b = i ? breaks[i - 1] : null;
    if (b && !b.to) break; // no se sabe cuándo vuelve
    const from = b ? b.to! : e.start;
    const until = breaks[i]?.from ?? null;
    const inside = (x: { at: number }) => unixDay(x.at) >= from && (!until || unixDay(x.at) < until);
    const s: Span = { from, until, back: !!b, at: null, ep: null, approx: false, k0: 0 };
    const follow = (e.manual?.eps || []).filter((x) => x.follow && inside(x)).pop();
    const site = known.filter(inside).pop();
    const prev = spans[i - 1];
    // Día del regreso: el que puso el usuario o, si solo reanudó, el primero de su horario de siempre.
    const phase = b && !b.usual ? (b.at ?? resolveAt(b.to!, undefined, e.slotAt).at) : (e.slotAt ?? resolveAt(from, undefined, null).at);
    if (follow) Object.assign(s, { at: follow.at, ep: follow.ep });
    else if (b && !b.auto && b.ep != null) {
      s.at = phase + weekFrom(phase, from) * WEEK_S;
      s.ep = b.ep;
    } else if (site) Object.assign(s, site);
    else {
      s.at = phase + weekFrom(phase, from) * WEEK_S;
      if (prev) {
        if (prev.ep != null && prev.at != null) s.ep = prev.ep + Math.max(prev.k0, lastWeek(prev) + 1);
        s.approx = prev.approx;
      } else if (e.provider === 'mal' && !e.approx && (!e.noStart || e.manual?.start)) {
        s.ep = 1;
        s.approx = true;
      }
    }
    if (s.at != null) s.k0 = weekFrom(s.at, from);
    spans.push(s);
  }
  // Lo anterior a un episodio conocido se cuenta hacia atrás desde él: pesa más que estimar desde el estreno.
  for (let i = spans.length - 2; i >= 0; i--) {
    const [s, n] = [spans[i], spans[i + 1]];
    if ((s.ep == null || (s.approx && !n.approx)) && s.at != null && n.ep != null) Object.assign(s, { ep: n.ep + n.k0 - 1 - lastWeek(s), approx: true });
  }
  cache.set(e, spans);
  return spans;
}

export const spanOn = (spans: Span[], day: string): Span | null => spans.find((s) => day >= s.from && (!s.until || day < s.until)) || null;

// Último episodio emitido hasta `now`, o null si no hay con qué contarlo.
export function airedInSpans(e: CalEntry, now: number): { ep: number; approx: boolean } | null {
  const spans = breakSpans(e);
  for (let i = spans.length - 1; i >= 0; i--) {
    const s = spans[i];
    if (s.at == null) continue;
    const k = Math.min(lastWeek(s), Math.floor((now - s.at) / WEEK_S));
    // Si se sabe con qué episodio vuelve, el último antes de la pausa también es seguro.
    const sure = k === lastWeek(s) && spans[i + 1]?.ep != null && !spans[i + 1].approx;
    if (k >= s.k0) return s.ep == null ? null : { ep: s.ep + k, approx: s.approx && !sure };
  }
  return spans[0]?.ep != null ? { ep: 0, approx: spans[0].approx } : null;
}

// El final estimado se corre lo que duren las pausas; sin fecha de regreso, no se sabe.
export function endOfAir(e: CalEntry): Partial<CalEntry> {
  const last = e.breaks?.[e.breaks.length - 1];
  const passed = !!e.end && !!last && (!last.to || last.to >= e.end);
  if (e.manual?.end || (!e.endEstimated && !passed)) return {};
  for (const s of breakSpans(e)) {
    if (!e.episodes || s.ep == null || s.at == null) continue;
    const k = e.episodes - s.ep;
    if (k >= s.k0 && k <= lastWeek(s)) {
      const end = unixDay(s.at + k * WEEK_S);
      return { end: end > e.start ? end : null, endEstimated: true, open: false };
    }
  }
  return { end: null, endEstimated: false, open: true };
}

// Valores con los que se abre el editor de pausa.
export const breakDraft = (on: OnBreak | null, breaks: CalBreak[] | undefined, now = Date.now() / 1000) => {
  const today = unixDay(now);
  const shown = breaks?.find((b) => b.from <= today && (!b.to || b.to > today));
  return { from: on?.mine?.from ?? (on ? shown?.from : undefined) ?? today, to: on?.to, ep: on?.ep };
};
// Reanudar hoy: la pausa queda guardada hasta hoy para que esas semanas sigan sin episodios.
export function resumed(list: AirBreak[] | undefined, mine: AirBreak, now = Date.now() / 1000): AirBreak[] {
  const today = unixDay(now);
  return withBreak(list, mine, mine.from < today ? { from: mine.from, to: today, usual: true } : null);
}
// Ajustes de un anime con sus pausas cambiadas, o null si ya no queda ninguno.
export function setBreaks(m: ManualCal | undefined, breaks: AirBreak[]): ManualCal | null {
  const { breaks: _old, ...rest } = m || {};
  const next = breaks.length ? { ...rest, breaks } : rest;
  return Object.keys(next).length ? next : null;
}
