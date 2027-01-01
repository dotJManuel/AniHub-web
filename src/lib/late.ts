// "Atrasados": cuántos episodios han salido ya de lo que se está viendo y cuáles faltan (sin React).
// Cada sitio usa solo sus datos: AniList dice el episodio que sigue; MyAnimeList no, así que se estima con la
// fecha de estreno y el horario semanal (`approx`). Lo que el usuario corrige a mano manda en los dos.
import { addDays, diffDays, hitsOn, parseDay } from './calendar';
import { airedInSpans } from './breaks';
import type { CalEntry } from '../types';

export interface Aired {
  ep: number; // último episodio emitido (0 = ninguno todavía)
  approx: boolean;
}
export interface LateEntry {
  entry: CalEntry;
  aired: Aired | null; // null = el sitio no da datos suficientes
  left: number; // emitidos sin ver
}

const WEEK_S = 7 * 86_400;
const RECENT = 60; // días desde el final en que algo terminado sigue contando como atrasado

// Último episodio según lo que el usuario puso a mano, o null si el más reciente es del horario del sitio.
function manualAired(e: CalEntry, now: number): Aired | null {
  const eps = e.manual?.eps || [];
  const past = eps.filter((x) => x.at <= now);
  if (!past.length) return null;
  const today = new Date(now * 1000);
  const back = diffDays(today, new Date(Math.min(...past.map((x) => x.at)) * 1000));
  for (let i = 0; i <= back; i++) {
    const last = hitsOn(e, addDays(today, -i))
      .filter((h) => h.at <= now && h.ep != null)
      .sort((a, b) => b.at - a.at)[0];
    if (last) return last.manual || past.some((x) => x.follow && x.at <= last.at) ? { ep: last.ep!, approx: false } : null;
  }
  // El episodio 1 de lo recién estrenado se muestra como estreno, no como episodio.
  return { ep: Math.max(...past.map((x) => x.ep)), approx: false };
}

// Cuántos episodios han salido hasta `now` (segundos Unix).
export function airedOf(e: CalEntry, now: number): Aired | null {
  if (e.kind === 'pace') return e.episodes ? { ep: e.episodes, approx: false } : null;
  if (e.kind !== 'air') return null;
  const byHand = manualAired(e, now);
  if (byHand) return byHand;
  const cap = (n: number) => Math.max(0, e.episodes ? Math.min(e.episodes, n) : n);
  if (e.breaks) {
    // Con pausas se cuenta por tramos. Lo que AniList da por emitido nunca baja.
    const known = e.slotEp != null ? e.slotEp - 1 : e.airedEp;
    const x = airedInSpans(e, now);
    if (!x) return known != null ? { ep: cap(known), approx: false } : null;
    return { ep: cap(Math.max(x.ep, known ?? 0)), approx: x.approx && (known ?? -1) < x.ep };
  }
  // Si el próximo ya pasó (datos de hace rato), se suman las semanas transcurridas.
  if (e.slotEp != null && e.slotAt) return { ep: cap(e.slotEp - 1 + (e.slotAt <= now ? Math.floor((now - e.slotAt) / WEEK_S) + 1 : 0)), approx: false };
  if (e.airedEp != null) return { ep: cap(e.airedEp), approx: false };
  if (e.provider !== 'mal' || e.approx || (e.noStart && !e.manual?.start)) return null;
  // Estimación: semanas desde el estreno hasta la última emisión semanal (u hoy, si no hay horario).
  const today = new Date(now * 1000);
  let last = today;
  if (e.slotAt) {
    const slot = new Date(e.slotAt * 1000);
    last = addDays(today, -((today.getDay() - slot.getDay() + 7) % 7));
    last.setHours(slot.getHours(), slot.getMinutes());
    if (last > today) last = addDays(last, -7);
  }
  return { ep: cap(Math.floor(diffDays(new Date(last.getFullYear(), last.getMonth(), last.getDate()), parseDay(e.start)) / 7) + 1), approx: true };
}

// Lo que se está viendo con episodios emitidos sin ver, primero lo más atrasado; al final, lo que no tiene datos.
// Lo terminado hace poco también cuenta, salvo que ya tenga un ritmo propio (`hasPlan`).
export function lateList(entries: CalEntry[], now: number, hasPlan: (e: CalEntry) => boolean): LateEntry[] {
  const today = new Date(now * 1000);
  return entries
    .filter((e) => e.kind === 'air' || (e.kind === 'pace' && e.listStatus !== 'PLANNING' && !!e.ended && diffDays(today, parseDay(e.ended)) <= RECENT && !hasPlan(e)))
    .map((entry) => {
      const aired = airedOf(entry, now);
      return { entry, aired, left: aired ? Math.max(0, aired.ep - entry.progress) : 0 };
    })
    .filter((x) => x.left > 0 || !x.aired)
    .sort((a, b) => b.left - a.left || a.entry.title.localeCompare(b.entry.title));
}

// Estado de un episodio de la cuadrícula: visto, emitido sin ver o ninguno de los dos.
export const epState = (ep: number | null | undefined, progress: number, aired: Aired | null | undefined): '' | 'seen' | 'late' =>
  ep == null ? '' : ep <= progress ? 'seen' : aired && ep <= aired.ep ? 'late' : '';
