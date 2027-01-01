// Ajustes del calendario vistos desde el detalle (sin DOM): la misma entrada que usa el calendario,
// hecha solo con los datos del detalle de ese sitio, y el resumen de lo que puso el usuario.
import { addDays, dayKey, toCalEntry } from './calendar';
import { epRange, nextSlot, paceSlots } from './pace';
import type { TFn } from '../hooks';
import type { CalEntry, Detail, ManualCal } from '../types';

// null si no va en el calendario (no está en "Viendo"/"Planeados", ya lo terminaste, es manga…).
export function entryOfDetail(d: Detail): CalEntry | null {
  if (d.type !== 'anime' || !d.my.status) return null;
  const [, season, year] = /^(\w+) (\d{4})$/.exec(d.season) || [];
  return toCalEntry({
    provider: d.provider,
    id: d.id,
    title: d.title,
    image: d.image,
    color: null,
    listStatus: d.my.status,
    media: d.status,
    startDate: d.startDate,
    endDate: d.endDate,
    season: season ? { season, year: Number(year) } : null,
    episodes: d.episodes,
    progress: d.my.progress,
    slotAt: d.broadcastAt ?? d.premiereAt,
    slotEp: d.broadcastAt ? (d.next?.episode ?? null) : d.premiereAt ? 1 : null,
    premiereAt: d.premiereAt,
    premiereExact: d.premiereExact,
    format: d.format,
    duration: d.duration,
    source: d.source,
  });
}

// Filas [etiqueta, valor] con lo ajustado a mano; vacío si no hay nada.
export function manualRows(t: TFn, lang: string, e: CalEntry, m: ManualCal | undefined, fmtDay: (day: string, lang: string) => string, today = dayKey(new Date())): [string, string][] {
  const rows: [string, string][] = [];
  const at = (day: string, time?: string) => fmtDay(day, lang) + (time ? ` · ${time}` : '');
  if (e.kind !== 'pace') {
    if (m?.start) rows.push([t('cal.edStart'), at(m.start, m.startTime)]);
    for (const [n, x] of Object.entries(m?.eps || {}).sort((a, b) => Number(a[0]) - Number(b[0]))) rows.push([`EP ${n}`, at(x.date, x.time) + (x.follow ? ` · ${t('cal.weekly')}` : '')]);
    if (m?.end) rows.push([t('cal.edEnd'), at(m.end)]);
    return rows;
  }
  const p = m?.plan;
  if (!p) return rows;
  let how = t('pace.free');
  if (p.mode === 'every') {
    const unit = p.every === 1 ? t(`pace.${p.unit || 'day'}`) : `${p.every} ${t(({ day: 'pace.uDays', week: 'pace.uWeeks', month: 'pace.uMonths' } as const)[p.unit || 'day'])}`;
    how = t('pace.everySum', { n: p.n || 1, x: unit });
  } else if (p.mode === 'days') {
    const day = new Intl.DateTimeFormat(lang, { weekday: 'long' });
    const names = (p.days || []).flatMap((n, i) => (n ? [day.format(addDays(new Date(2024, 0, 1), i))] : []));
    how = t('pace.onDays', { d: new Intl.ListFormat(lang, { type: 'conjunction' }).format(names) });
  }
  rows.push([t('pace.how'), how + (p.time ? ` · ${p.time}` : '') + (p.paused ? ` · ${t('pace.paused').toLowerCase()}` : '')]);
  const slots = paceSlots(p, e.progress, e.episodes, today);
  const next = nextSlot(slots, e.progress);
  rows.push([t('cal.nextEp'), next ? `${epRange({ from: Math.max(next.from, e.progress + 1), to: next.to })} · ${fmtDay(next.day, lang)}` : `EP ${e.progress + 1}`]);
  const last = e.episodes ? slots[slots.length - 1] : undefined;
  if (last) rows.push([t('cal.edEnd'), `${fmtDay(last.day, lang)} ${t('info.approx')}`]);
  return rows;
}
