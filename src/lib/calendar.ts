// Lógica del calendario (sin React): colocar cada anime en días, repartir barras por semana y
// calcular los episodios semanales. Fechas en días locales "AAAA-MM-DD".
import { breakSpans, endOfAir, placeBreaks, spanOn } from './breaks';
import type { CalEntry, CalKind, ManualCal, ManualHit, ServiceId, Status } from '../types';

const DAY = 86_400_000;
const WEEK_S = 7 * 86_400;
const p2 = (n: number) => String(n).padStart(2, '0');

export const dayKey = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export function parseDay(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
// Diferencia en días entre dos fechas locales (redondeo: absorbe el cambio de horario).
export const diffDays = (a: Date, b: Date) => Math.round((a.getTime() - b.getTime()) / DAY);
export const unixDay = (unix: number) => dayKey(new Date(unix * 1000));

// Mes en que empieza cada temporada de anime.
const SEASON_MONTH: Record<string, number> = { WINTER: 1, SPRING: 4, SUMMER: 7, FALL: 10 };
const capWord = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

const FULL = /^\d{4}-\d{2}-\d{2}$/;

// Dónde empieza algo cuya fecha puede ser parcial: fecha completa (exacta) o, si no, inicio del dato
// más preciso que haya: mes, temporada o año (aproximado).
export function placeStart(date: string, season: { season: string; year: number } | null): { start: string; approx: string } | null {
  if (FULL.test(date)) return { start: date, approx: '' };
  if (/^\d{4}-\d{2}$/.test(date)) return { start: `${date}-01`, approx: date };
  const sm = season && SEASON_MONTH[season.season.toUpperCase()];
  if (season && sm && season.year) return { start: `${season.year}-${p2(sm)}-01`, approx: `${capWord(season.season)} ${season.year}` };
  if (/^\d{4}$/.test(date)) return { start: `${date}-01-01`, approx: date };
  return null;
}

export interface RawCal {
  provider: ServiceId;
  id: number;
  title: string;
  image: string;
  color: string | null;
  listStatus: Status;
  media: 'RELEASING' | 'NOT_YET_RELEASED' | string;
  startDate: string; // puede ser parcial
  endDate: string;
  season: { season: string; year: number } | null;
  episodes: number | null;
  progress: number;
  slotAt: number | null;
  slotEp: number | null;
  premiereAt: number | null;
  premiereExact: boolean;
  format: string;
  duration: number | null;
  source: string;
}

// Convierte un anime de la lista en una entrada del calendario, o null si no va en él
// (solo: viendo + en emisión, planeado + aún sin estrenar, y lo terminado que falta por ver, como 'pace').
export function toCalEntry(r: RawCal): CalEntry | null {
  const watching = r.listStatus === 'WATCHING' || r.listStatus === 'REPEATING';
  let kind: CalKind;
  if (watching && r.media === 'RELEASING') kind = 'air';
  else if (r.listStatus === 'PLANNING' && r.media === 'NOT_YET_RELEASED') kind = 'plan';
  else if (r.media === 'FINISHED' && (watching || r.listStatus === 'PLANNING') && !(r.episodes && r.progress >= r.episodes)) kind = 'pace';
  else return null;

  // El horario exacto del estreno (AniList ep. 1) manda sobre la fecha: ya está en hora local.
  let placed = r.premiereAt && kind === 'plan' ? { start: unixDay(r.premiereAt), approx: '' } : placeStart(r.startDate, r.season);
  const noStart = !placed && kind === 'air'; // se coloca hoy, pero no se sabe cuándo empezó
  const undated = !placed && kind === 'plan'; // sin ninguna fecha: no se coloca, salvo que el usuario ponga una
  if (!placed) placed = { start: undated ? '' : dayKey(new Date()), approx: '' };
  if (kind === 'plan' && (undated || placed.approx)) kind = 'season';

  let end: string | null = null;
  let endEstimated = false;
  let open = false;
  if (kind === 'air' || kind === 'plan') {
    if (FULL.test(r.endDate)) end = r.endDate;
    else if (r.episodes && r.slotAt && r.slotEp != null) {
      end = unixDay(r.slotAt + (r.episodes - r.slotEp) * WEEK_S);
      endEstimated = true;
    } else if (r.episodes && !placed.approx) {
      end = dayKey(addDays(parseDay(placed.start), (r.episodes - 1) * 7));
      endEstimated = true;
    } else if (kind === 'air') open = true;
    if (end && end <= placed.start) end = null;
  }

  return {
    provider: r.provider,
    id: r.id,
    title: r.title,
    image: r.image,
    color: r.color,
    kind,
    listStatus: r.listStatus,
    start: placed.start,
    end,
    endEstimated,
    open,
    approx: placed.approx,
    episodes: r.episodes,
    progress: r.progress,
    slotAt: r.slotAt,
    slotEp: r.slotEp,
    premiereAt: r.premiereAt,
    premiereExact: r.premiereExact,
    format: r.format,
    duration: r.duration,
    source: r.source,
    ...(undated ? { undated } : {}),
    ...(noStart ? { noStart } : {}),
    ...(kind === 'pace' && FULL.test(r.endDate) ? { ended: r.endDate } : {}),
  };
}

// --- Fechas manuales ---------------------------------------------------------------

const TIME = /^\d{2}:\d{2}$/;
const localTime = (unix: number) => {
  const d = new Date(unix * 1000);
  return `${p2(d.getHours())}:${p2(d.getMinutes())}`;
};

// Fecha y hora locales a segundos Unix; sin hora se usa la habitual (`ref`) o, si no se conoce, mediodía.
export function resolveAt(date: string, time: string | undefined, ref: number | null): { at: number; noTime: boolean } {
  const t = time && TIME.test(time) ? time : ref ? localTime(ref) : '';
  const [h, min] = (t || '12:00').split(':').map(Number);
  const d = parseDay(date);
  d.setHours(h, min, 0, 0);
  return { at: Math.floor(d.getTime() / 1000), noTime: !t };
}

// Aplica las fechas del usuario sobre los datos del sitio: lo manual siempre manda.
export function applyManual(e: CalEntry, m: ManualCal | undefined, now = Date.now() / 1000): CalEntry {
  const out = applyDates(e, m);
  if (e.kind !== 'air') return out;
  const breaks = placeBreaks(out, m?.breaks || [], now);
  if (!breaks.length) return out;
  const next = { ...out, breaks };
  return { ...next, ...endOfAir(next) };
}

function applyDates(e: CalEntry, m: ManualCal | undefined): CalEntry {
  if (!m) return e;
  const ref = e.slotAt ?? e.premiereAt;
  const eps: ManualHit[] = Object.entries(m.eps || {})
    .filter(([n, x]) => Number(n) >= 1 && FULL.test(x?.date || ''))
    .map(([n, x]) => ({ ep: Number(n), follow: !!x.follow, ...resolveAt(x.date, x.time, ref) }))
    .sort((a, b) => a.ep - b.ep);
  const hasStart = FULL.test(m.start || '');
  const hasEnd = FULL.test(m.end || '');
  if (!eps.length && !hasStart && !hasEnd) return e;

  const out: CalEntry = { ...e };
  // En lo que aún no se estrena, el episodio 1 y el inicio son lo mismo: manda el episodio si se puso.
  const ep1 = eps.find((x) => x.ep === 1);
  const first = ep1 && (e.kind !== 'air' || !hasStart) ? ep1 : hasStart ? resolveAt(m.start!, m.startTime, e.kind === 'air' ? null : ref) : null;
  if (first) {
    out.start = unixDay(first.at);
    out.approx = '';
    out.undated = false;
    if (e.kind !== 'air') {
      out.kind = 'plan';
      out.premiereAt = first.noTime ? null : first.at;
      out.premiereExact = true;
    } else if (!e.slotAt && !first.noTime) {
      out.slotAt = first.at;
      out.slotEp = 1;
    }
    // El fin estimado se recalcula desde el nuevo inicio, salvo que ya salga de un episodio conocido.
    if (e.episodes && (e.kind !== 'air' ? !e.end || e.endEstimated : e.slotEp == null && (e.endEstimated || !e.end))) {
      out.end = dayKey(addDays(parseDay(out.start), (e.episodes - 1) * 7));
      out.endEstimated = true;
      out.open = false;
    }
  }
  const lastFollow = eps.filter((x) => x.follow).pop();
  const lastEp = e.episodes ? eps.find((x) => x.ep === e.episodes) : undefined;
  if (hasEnd || lastEp || (lastFollow && e.episodes)) {
    out.end = hasEnd ? m.end! : unixDay(lastEp ? lastEp.at : lastFollow!.at + (e.episodes! - lastFollow!.ep) * WEEK_S);
    out.endEstimated = !hasEnd && !lastEp;
    out.open = false;
  }
  if (out.end && out.start && out.end <= out.start) out.end = null;
  out.manual = { start: !!first, end: hasEnd, eps };
  return out;
}

// Último día que ocupa una entrada (Infinity si sigue abierta).
export const lastDay = (e: CalEntry): string => (e.open ? '9999-12-31' : e.end || e.start);

export interface EpisodeHit {
  entry: CalEntry;
  ep: number | null;
  approx: boolean; // nº de episodio estimado (MAL)
  at: number; // segundos Unix
  last: boolean;
  manual?: boolean; // fecha puesta a mano
  noTime?: boolean; // sin hora conocida
  back?: boolean; // vuelve tras una pausa
}

// Episodio de una entrada en emisión que sale ese día (según su horario semanal), o null.
export function episodeOn(e: CalEntry, day: Date): EpisodeHit | null {
  if (e.kind !== 'air' || !e.slotAt) return null;
  if (e.breaks) {
    // Con pausas, cada tramo entre ellas lleva su propia cuenta.
    const s = spanOn(breakSpans(e), dayKey(day));
    if (!s || s.at == null) return null;
    const k = Math.round(diffDays(day, parseDay(unixDay(s.at))) / 7);
    const at = s.at + k * WEEK_S;
    if (k < s.k0 || unixDay(at) !== dayKey(day) || dayKey(day) > lastDay(e)) return null;
    const ep = s.ep == null ? null : s.ep + k;
    if (ep != null && (ep < 1 || (e.episodes && ep > e.episodes))) return null;
    return { entry: e, ep, approx: s.approx, at, last: !!e.episodes && ep === e.episodes, ...(s.back && k === s.k0 ? { back: true } : {}) };
  }
  // Se busca la semana k cuyo instante de emisión cae en ese día LOCAL. Comparar solo el día de la semana
  // del primer horario fallaba al cruzar un cambio de horario (la hora local se mueve y puede cambiar de día).
  const slot = new Date(e.slotAt * 1000);
  const est = Math.round(diffDays(day, new Date(slot.getFullYear(), slot.getMonth(), slot.getDate())) / 7);
  const key = dayKey(day);
  let k: number | null = null;
  for (const c of [est, est - 1, est + 1]) {
    if (dayKey(new Date((e.slotAt + c * WEEK_S) * 1000)) === key) {
      k = c;
      break;
    }
  }
  if (k === null) return null;
  if (key < e.start || key > lastDay(e)) return null;
  let ep: number | null = null;
  let approx = false;
  if (e.slotEp != null) ep = e.slotEp + k;
  else if (!e.approx) {
    ep = Math.floor(diffDays(day, parseDay(e.start)) / 7) + 1;
    approx = true;
  }
  if (ep != null && (ep < 1 || (e.episodes && ep > e.episodes))) return null;
  return { entry: e, ep, approx, at: e.slotAt + k * WEEK_S, last: !!e.episodes && ep === e.episodes };
}

// Todos los episodios de una entrada ese día, con las fechas manuales aplicadas (puede haber varios).
export function hitsOn(e: CalEntry, day: Date): EpisodeHit[] {
  const base = episodeOn(e, day);
  const eps = e.manual?.eps || [];
  if (!eps.length) return base ? [base] : [];
  const key = dayKey(day);
  const fixed = new Set(eps.map((x) => x.ep));
  // Una pausa corta el "seguir cada semana": después manda la cuenta del tramo siguiente.
  const spans = e.breaks && breakSpans(e);
  const resting = !!spans && !spanOn(spans, key);
  const same = (at: number) => !spans || spanOn(spans, unixDay(at)) === spanOn(spans, key);
  const isLast = (ep: number) => !!e.episodes && ep === e.episodes;
  const out: EpisodeHit[] = eps
    .filter((x) => unixDay(x.at) === key)
    .map((x) => ({ entry: e, ep: x.ep, approx: false, at: x.at, last: isLast(x.ep), manual: true, noTime: x.noTime }));
  // Desde cada episodio con "seguir cada semana" hasta el siguiente que también lo tenga.
  const follow = eps.filter((x) => x.follow);
  follow.forEach((f, i) => {
    const est = Math.round(diffDays(day, parseDay(unixDay(f.at))) / 7);
    const k = [est, est - 1, est + 1].find((c) => c > 0 && unixDay(f.at + c * WEEK_S) === key);
    if (!k || resting || !same(f.at)) return;
    const ep = f.ep + k;
    if (fixed.has(ep) || (follow[i + 1] && ep >= follow[i + 1].ep) || (e.episodes && ep > e.episodes)) return;
    if (e.manual!.end && e.end && key > e.end) return;
    out.push({ entry: e, ep, approx: false, at: f.at + k * WEEK_S, last: isLast(ep), noTime: f.noTime });
  });
  // Del horario del sitio queda lo que no se movió a mano.
  const f0 = follow.find((f) => same(f.at));
  if (base && !(base.ep != null ? fixed.has(base.ep) || (f0 && base.ep > f0.ep) : f0 && base.at >= f0.at)) out.push(base);
  // El episodio 1 de lo que no se ha estrenado ya se muestra como estreno.
  return e.kind === 'air' ? out : out.filter((h) => h.ep !== 1);
}

// Próximo episodio a partir de `now` (segundos Unix), buscando hasta un año.
export function nextHit(e: CalEntry, now: number): EpisodeHit | null {
  const from = new Date(now * 1000);
  for (let i = 0; i < 366; i++) {
    const h = hitsOn(e, addDays(from, i)).filter((x) => x.at >= now).sort((a, b) => a.at - b.at)[0];
    if (h) return h;
  }
  return null;
}

export const episodesOn = (entries: CalEntry[], day: Date) =>
  entries
    .flatMap((e) => hitsOn(e, day))
    .sort((a, b) => a.at - b.at);

// Semanas (lunes a domingo) que cubren un mes.
export function monthWeeks(year: number, month: number): Date[] {
  const first = new Date(year, month, 1);
  const start = addDays(first, -((first.getDay() + 6) % 7));
  const last = new Date(year, month + 1, 0);
  const n = Math.ceil((diffDays(last, start) + 1) / 7);
  return Array.from({ length: n }, (_, i) => addDays(start, i * 7));
}

export interface Bar {
  entry: CalEntry;
  c0: number; // columna inicial (0-6)
  c1: number; // columna final
  lane: number;
  contL: boolean; // viene de la semana anterior
  contR: boolean; // sigue en la siguiente
}

// Elementos de una semana para la vista Mes. Los animes en emisión NO van como barra de inicio a fin
// (con 10–15 a la vez llenarían cada semana): aparecen como su episodio semanal, solo el día que sale,
// igual que un evento semanal de Google Calendar. Si no se conoce su horario, se quedan como barra.
export function weekItems(entries: CalEntry[], ws: Date): CalEntry[] {
  const out: CalEntry[] = [];
  for (const e of entries) {
    const follow = !!e.manual?.eps.some((x) => x.follow);
    if (e.kind !== 'air' || !e.slotAt) {
      // Si el usuario ya fijó el ritmo semanal, los episodios sustituyen a la barra (queda solo el estreno).
      if (e.start && !(follow && e.kind === 'air')) {
        // Sin horario se dibuja una barra: con pausas, una por tramo.
        if (e.breaks) for (const s of breakSpans(e)) out.push({ ...e, start: s.from, ...(s.until ? { end: dayKey(addDays(parseDay(s.until), -1)), endEstimated: false, open: false } : {}) });
        else out.push(follow ? { ...e, end: null } : e);
      }
      if (!e.manual?.eps.length) continue;
    }
    for (let i = 0; i < 7; i++) {
      const d = addDays(ws, i);
      const k = dayKey(d);
      for (const h of hitsOn(e, d)) {
        const epLabel = h.ep != null ? `EP ${h.approx ? '~' : ''}${h.ep}` : 'EP';
        out.push({ ...e, start: k, end: k, open: false, ep: h.ep, epLabel, epLast: h.last, ...(h.back ? { epBack: true } : {}) });
      }
    }
  }
  return out;
}

// Barras de una semana repartidas en carriles (como los eventos de varios días de Google Calendar).
export function layoutWeek(entries: CalEntry[], weekStart: Date): { bars: Bar[]; lanes: number } {
  const ws = dayKey(weekStart);
  const we = dayKey(addDays(weekStart, 6));
  const inWeek = entries
    .filter((e) => e.start <= we && lastDay(e) >= ws)
    .sort((a, b) => a.start.localeCompare(b.start) || lastDay(b).localeCompare(lastDay(a)) || a.title.localeCompare(b.title));
  const laneEnds: number[] = [];
  const bars = inWeek.map((e) => {
    const c0 = Math.max(0, diffDays(parseDay(e.start), weekStart));
    const c1 = lastDay(e) > we ? 6 : diffDays(parseDay(lastDay(e)), weekStart);
    let lane = laneEnds.findIndex((x) => x < c0);
    if (lane < 0) {
      lane = laneEnds.length;
      laneEnds.push(c1);
    } else laneEnds[lane] = c1;
    return { entry: e, c0, c1, lane, contL: e.start < ws, contR: lastDay(e) > we };
  });
  return { bars, lanes: laneEnds.length };
}

// --- Color de cada anime ---------------------------------------------------------

function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return '#' + [f(0), f(8), f(4)].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
}

// Ajusta el color de la portada para que se distinga en tema claro y oscuro (ni gris ni casi negro/blanco), con tonos suaves.
export function tuneColor(hex: string): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  const [h, s, l] = rgbToHsl(...rgb);
  // Tonos apagados (poca saturación): que se distingan sin ser chillones.
  return hslToHex(h, Math.max(0.22, Math.min(0.36, s)), Math.max(0.58, Math.min(0.66, l)));
}

// Color estable a partir del id cuando no hay color de portada.
export function hashColor(key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) % 360;
  return hslToHex(h, 0.32, 0.62);
}

// Texto negro o blanco según la luminancia del fondo (contraste legible).
export function inkFor(hex: string): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return '#0b0c0f';
  const [r, g, b] = rgb.map((c) => {
    const x = c / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.18 ? '#0b0c0f' : '#ffffff';
}

// Color promedio de una imagen (para MAL, que no da color). Se pide como blob para no "manchar" el canvas;
// si el servidor no permite leerla (CORS) devuelve null y se usa el color por id.
export async function averageImageColor(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) return null;
    const bmp = await createImageBitmap(await res.blob());
    const size = 16;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bmp, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;
    // Promedio ponderado por saturación: el color "de la portada", no el gris del fondo.
    let r = 0;
    let g = 0;
    let b = 0;
    let w = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
      const wt = 0.05 + s * (1 - Math.abs(l - 0.5) * 2);
      r += data[i] * wt;
      g += data[i + 1] * wt;
      b += data[i + 2] * wt;
      w += wt;
    }
    if (!w) return null;
    return '#' + [r, g, b].map((x) => Math.round(x / w).toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

// --- Colores distintos entre sí ------------------------------------------------------
// Muchas portadas de AniList comparten tono (naranjas, amarillos…). Se parte del color de cada anime y,
// si otro que coincide en fechas (se ven juntos en el calendario) ya tiene un tono parecido, se gira el
// tono lo mínimo necesario (hasta ±150°). Los que nunca coinciden pueden repetir color sin problema.
// Orden: primero lo que está en emisión (lo más visible), luego estrenos, por fecha.
const HUE_GAP = 30;
export function distinctColors(items: { key: string; color: string; from: string; to: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  const done: { h: number; from: string; to: string }[] = [];
  for (const it of items) {
    const rgb = hexToRgb(tuneColor(it.color));
    if (!rgb) {
      out[it.key] = it.color;
      continue;
    }
    const [h, s0, l] = rgbToHsl(...rgb);
    const s = Math.max(s0, 0.26); // portadas casi grises: se les da algo de color (sin ser intenso)
    const near = done.filter((d) => d.from <= it.to && it.from <= d.to).map((d) => d.h);
    const dist = (x: number) =>
      near.reduce((m, u) => {
        const d = Math.abs(u - x) % 360;
        return Math.min(m, d, 360 - d);
      }, 360);
    let best = h;
    let bestD = -1;
    for (let i = 0; i <= 40; i++) {
      const x = (h + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 7.5 + 360) % 360;
      const d = dist(x);
      if (d >= HUE_GAP) {
        best = x;
        break;
      }
      if (d > bestD) {
        bestD = d;
        best = x;
      }
    }
    done.push({ h: best, from: it.from, to: it.to });
    out[it.key] = hslToHex(best, s, l);
  }
  return out;
}

// --- Semana con límite de filas ("+N más", como Google Calendar) -----------------------
// Si una semana tiene más filas de barras que `max`, se muestran `max - 1` y la última fila queda
// para "+N" por día (cuántas barras de ese día quedaron ocultas), o para la barra si solo falta una.
export interface WeekView {
  bars: Bar[];
  all: Bar[];
  lanes: number;
  more: number[];
}

export function capWeek(l: { bars: Bar[]; lanes: number }, max: number): WeekView {
  const more = Array(7).fill(0) as number[];
  // Las barras que cruzan toda la semana (lo que estás viendo en emisión) nunca se ocultan: si no,
  // saldría "+N" en los 7 días por los mismos animes. El límite solo recorta los días saturados.
  const full = l.bars.filter((b) => b.c0 === 0 && b.c1 === 6).length;
  const cap = Math.max(max, full + 2);
  if (l.lanes <= cap) return { bars: l.bars, all: l.bars, lanes: l.lanes, more };
  const keep = cap - 1;
  const hidden = Array.from({ length: 7 }, () => []) as Bar[][];
  for (const b of l.bars) if (b.lane >= keep) for (let c = b.c0; c <= b.c1; c++) hidden[c].push(b);
  // Como Google: si en un día solo queda oculta una barra, se muestra en la última fila en vez de "+1".
  const bars = l.bars.filter((b) => b.lane < keep);
  let seg: Bar | null = null;
  for (let c = 0; c < 7; c++) {
    const one = hidden[c].length === 1 ? hidden[c][0] : null;
    if (one && seg && seg.entry === one.entry && seg.c1 === c - 1) seg.c1 = c;
    else {
      if (seg) bars.push(seg);
      seg = one ? { ...one, c0: c, c1: c, lane: keep } : null;
    }
    if (!one) more[c] = hidden[c].length;
  }
  if (seg) bars.push(seg);
  // Bordes: el tramo sigue (‹ ›) si no es el inicio/fin real de la barra dentro de la semana.
  for (const b of bars) {
    if (b.lane !== keep) continue;
    const orig = l.bars.find((x) => x.entry === b.entry)!;
    b.contL = orig.contL || b.c0 > orig.c0;
    b.contR = orig.contR || b.c1 < orig.c1;
  }
  return { bars, all: l.bars, lanes: cap, more };
}

// Barras que tocan un día (columna) de la semana, en orden de fila.
export const barsOnDay = (all: Bar[], col: number) => all.filter((b) => b.c0 <= col && b.c1 >= col).sort((a, b) => a.lane - b.lane);
