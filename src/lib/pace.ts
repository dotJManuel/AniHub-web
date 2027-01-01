// "Mi ritmo": animes ya terminados que el usuario reparte en el calendario como quiera (sin React).
// Solo se guarda el ritmo; los días de cada episodio se calculan con el progreso real de su lista. Así nada
// "vence": lo que no se ve sigue siendo lo siguiente y todo lo demás se recoloca solo.
import { addDays, dayKey, diffDays, parseDay } from './calendar';
import type { CalEntry, PacePlan } from '../types';

export interface PaceSlot {
  day: string; // AAAA-MM-DD
  from: number; // primer episodio de ese día
  to: number;
}
export interface PaceEntry {
  entry: CalEntry;
  plan: PacePlan;
  slots: PaceSlot[]; // desde hoy; vacío en modo libre o en pausa
}

const HORIZON = 20_000; // días o saltos como máximo (ritmos lentos en series muy largas)
const OPEN_DAYS = 366; // sin nº de episodios conocido, hasta dónde se reparte

const isToday = (p: PacePlan, today: string) => p.from === today;
const perDay = (p: PacePlan, d: Date) => p.days?.[(d.getDay() + 6) % 7] || 0; // lunes = 0

// Fecha del salto k de un intervalo. Los meses cortos usan su último día (31 ene -> 28 feb -> 31 mar).
function jump(p: PacePlan, from: Date, k: number): Date {
  const n = k * Math.max(1, p.every || 1);
  if (p.unit === 'month') {
    const last = new Date(from.getFullYear(), from.getMonth() + n + 1, 0).getDate();
    return new Date(from.getFullYear(), from.getMonth() + n, Math.min(from.getDate(), last));
  }
  return addDays(from, n * (p.unit === 'week' ? 7 : 1));
}

// Días con sesión a partir de hoy y cuántos episodios tocan en cada uno; `met` = lo de hoy ya está visto.
function* sessions(p: PacePlan, progress: number, today: string): Generator<{ day: string; n: number; met: boolean }> {
  const seen = progress - p.ep + 1; // vistos desde que se fijó el ritmo
  const now = parseDay(today);
  const from = parseDay(p.from);
  if (p.mode === 'days') {
    let due = 0;
    if (p.from < today) for (let d = from; dayKey(d) < today; d = addDays(d, 1)) due += perDay(p, d);
    let d = p.from > today ? from : now;
    for (let i = 0; i < HORIZON; i++, d = addDays(d, 1)) {
      const n = perDay(p, d);
      const day = dayKey(d);
      if (n) yield { day, n, met: day === today && seen >= due + n };
    }
    return;
  }
  const n = Math.max(1, p.n || 1);
  let start = from;
  let k = 0;
  let met = false;
  if (p.from <= today) {
    while (dayKey(jump(p, from, k)) < today) k++;
    if (seen < k * n) {
      // Quedó algo sin ver: toca hoy, y el intervalo vuelve a contar desde aquí.
      start = now;
      k = 0;
    } else met = dayKey(jump(p, from, k)) === today && seen >= (k + 1) * n;
  }
  for (let i = 0; i < HORIZON; i++) yield { day: dayKey(jump(p, start, k + i)), n, met: i === 0 && met };
}

// Reparte lo que falta por ver. El día de hoy conserva sus episodios aunque ya estén vistos.
export function paceSlots(p: PacePlan, progress: number, episodes: number | null, today: string): PaceSlot[] {
  const out: PaceSlot[] = [];
  if (p.mode === 'free' || p.paused) return out;
  let ep = progress + 1;
  for (const s of sessions(p, progress, today)) {
    if (s.day === today) {
      if (isToday(p, today)) ep = Math.min(p.ep, progress + 1);
      else if (s.met) ep = Math.max(1, progress + 1 - s.n);
    }
    if (episodes ? ep > episodes : diffDays(parseDay(s.day), parseDay(today)) > OPEN_DAYS) break;
    const to = episodes ? Math.min(episodes, ep + s.n - 1) : ep + s.n - 1;
    out.push({ day: s.day, from: ep, to });
    ep = Math.max(to, progress) + 1;
  }
  return out;
}

// Ritmo que se guarda al marcar un episodio como visto (de `progress` a `progress + 1`): recuerda qué tocaba
// hoy para no adelantar lo de mañana, o desde qué día seguir si se vio en un día sin sesión.
export function paceAfterSeen(p: PacePlan, progress: number, episodes: number | null, today: string): PacePlan {
  const [first, second] = paceSlots(p, progress, episodes, today);
  if (!first) return p;
  // Visto de más tras terminar lo de hoy: la siguiente sesión sigue en su día, desde el episodio que toque.
  if (first.day === today && progress >= first.to) return second ? { ...p, from: second.day, ep: progress + 2 } : p;
  if (first.day === today) return isToday(p, today) ? p : { ...p, from: today, ep: first.from };
  return { ...p, from: first.day, ep: progress + 2 };
}

// Próxima sesión con algo por ver.
export const nextSlot = (slots: PaceSlot[], progress: number) => slots.find((s) => s.to > progress);

// Episodios del ritmo como barras de un día, para la cuadrícula.
export function paceItems(list: PaceEntry[], ws: Date): CalEntry[] {
  const a = dayKey(ws);
  const b = dayKey(addDays(ws, 6));
  return list.flatMap(({ entry, slots }) =>
    slots
      .filter((s) => s.day >= a && s.day <= b)
      .map((s) => ({ ...entry, start: s.day, end: s.day, epLabel: epRange(s), epLast: s.to === entry.episodes })),
  );
}

export const epRange = (s: { from: number; to: number }) => `EP ${s.from}${s.to > s.from ? `–${s.to}` : ''}`;

// ¿Cambia el ritmo en sí (y no solo la hora o la pausa)?
export const samePace = (a: PacePlan, b: PacePlan) =>
  a.mode === b.mode && (a.mode === 'every' ? a.n === b.n && a.every === b.every && a.unit === b.unit : a.mode === 'days' ? String(a.days) === String(b.days) : true);
