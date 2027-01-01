import { describe, expect, it } from 'vitest';
import {
  addDays,
  capWeek,
  dayKey,
  diffDays,
  episodeOn,
  hashColor,
  inkFor,
  layoutWeek,
  monthWeeks,
  parseDay,
  placeStart,
  toCalEntry,
  tuneColor,
  type RawCal,
} from './calendar';
import type { CalEntry } from '../types';

const raw = (o: Partial<RawCal> = {}): RawCal => ({
  provider: 'anilist',
  id: 1,
  title: 'Test',
  image: '',
  color: null,
  listStatus: 'WATCHING',
  media: 'RELEASING',
  startDate: '2027-01-10',
  endDate: '',
  season: null,
  episodes: null,
  progress: 0,
  slotAt: null,
  slotEp: null,
  premiereAt: null,
  premiereExact: false,
  format: 'TV',
  duration: null,
  source: '',
  ...o,
});

const entry = (o: Partial<CalEntry> = {}): CalEntry => ({ ...toCalEntry(raw())!, ...o });

describe('fechas', () => {
  it('dayKey y parseDay son inversas', () => {
    expect(dayKey(new Date(2027, 0, 5))).toBe('2027-01-05');
    expect(dayKey(parseDay('2027-12-31'))).toBe('2027-12-31');
  });

  it('addDays cruza meses y años', () => {
    expect(dayKey(addDays(parseDay('2027-12-31'), 1))).toBe('2028-01-01');
    expect(dayKey(addDays(parseDay('2027-03-01'), -1))).toBe('2027-02-28');
  });

  it('diffDays cuenta días enteros', () => {
    expect(diffDays(parseDay('2027-01-10'), parseDay('2027-01-03'))).toBe(7);
    expect(diffDays(parseDay('2027-01-03'), parseDay('2027-01-10'))).toBe(-7);
  });
});

describe('placeStart', () => {
  it('fecha completa es exacta', () => {
    expect(placeStart('2027-04-05', null)).toEqual({ start: '2027-04-05', approx: '' });
  });
  it('fecha parcial con temporada usa el inicio de la temporada', () => {
    expect(placeStart('2027', { season: 'SUMMER', year: 2027 })).toEqual({ start: '2027-07-01', approx: 'Summer 2027' });
  });
  it('año-mes y año solos', () => {
    expect(placeStart('2027-04', null)).toEqual({ start: '2027-04-01', approx: '2027-04' });
    expect(placeStart('2027', null)).toEqual({ start: '2027-01-01', approx: '2027' });
  });
  it('sin datos devuelve null', () => {
    expect(placeStart('', null)).toBeNull();
  });
});

describe('toCalEntry', () => {
  it('viendo + en emisión => air', () => {
    expect(toCalEntry(raw())?.kind).toBe('air');
    expect(toCalEntry(raw({ listStatus: 'REPEATING' }))?.kind).toBe('air');
  });
  it('planeado sin estrenar => plan, o season si la fecha es aproximada', () => {
    const p = raw({ listStatus: 'PLANNING', media: 'NOT_YET_RELEASED' });
    expect(toCalEntry(p)?.kind).toBe('plan');
    expect(toCalEntry({ ...p, startDate: '2027', season: { season: 'FALL', year: 2027 } })?.kind).toBe('season');
  });
  it('planeado sin ninguna fecha queda sin colocar', () => {
    expect(toCalEntry(raw({ listStatus: 'PLANNING', media: 'NOT_YET_RELEASED', startDate: '' }))).toMatchObject({ undated: true, start: '' });
  });
  it('otros estados no van al calendario', () => {
    expect(toCalEntry(raw({ listStatus: 'COMPLETED' }))).toBeNull();
    expect(toCalEntry(raw({ listStatus: 'WATCHING', media: 'FINISHED' }))!.kind).toBe('pace');
    expect(toCalEntry(raw({ listStatus: 'PAUSED', media: 'FINISHED' }))).toBeNull();
  });
  it('fin estimado por nº de episodios (semanal)', () => {
    const e = toCalEntry(raw({ episodes: 12 }))!;
    expect(e.end).toBe('2027-03-28'); // 10 ene + 11 semanas
    expect(e.endEstimated).toBe(true);
  });
  it('fecha de fin real manda sobre la estimada', () => {
    const e = toCalEntry(raw({ endDate: '2027-04-01', episodes: 12 }))!;
    expect(e.end).toBe('2027-04-01');
    expect(e.endEstimated).toBe(false);
  });
  it('en emisión sin fin ni episodios queda abierto', () => {
    expect(toCalEntry(raw())?.open).toBe(true);
  });
});

describe('episodeOn', () => {
  // 2027-01-10 es domingo; horario semanal a mediodía local.
  const slotAt = Math.floor(new Date(2027, 0, 10, 12, 0).getTime() / 1000);
  const e = entry({ slotAt, slotEp: 1, episodes: 3, open: false, end: '2027-01-24' });

  it('devuelve el episodio de cada semana', () => {
    expect(episodeOn(e, parseDay('2027-01-10'))?.ep).toBe(1);
    expect(episodeOn(e, parseDay('2027-01-17'))?.ep).toBe(2);
    expect(episodeOn(e, parseDay('2027-01-24'))).toMatchObject({ ep: 3, last: true });
  });
  it('null otros días de la semana, fuera de rango o sin horario', () => {
    expect(episodeOn(e, parseDay('2027-01-11'))).toBeNull();
    expect(episodeOn(e, parseDay('2027-01-31'))).toBeNull();
    expect(episodeOn(entry({ slotAt: null }), parseDay('2027-01-10'))).toBeNull();
  });
});

describe('monthWeeks', () => {
  it('semanas de lunes a domingo que cubren el mes', () => {
    const w = monthWeeks(2027, 1); // febrero 2027 (empieza lunes, 28 días)
    expect(w).toHaveLength(4);
    expect(w.every((d) => d.getDay() === 1)).toBe(true);
    expect(dayKey(w[0])).toBe('2027-02-01');
  });
  it('incluye días del mes anterior si hace falta', () => {
    const w = monthWeeks(2027, 0); // enero 2027 empieza viernes
    expect(dayKey(w[0])).toBe('2026-12-28');
  });
});

describe('layoutWeek / capWeek', () => {
  const ws = parseDay('2027-01-04'); // lunes
  const bar = (title: string, start: string, end: string | null) => entry({ title, start, end, open: false, kind: 'plan' });

  it('reparte barras solapadas en carriles distintos', () => {
    const { bars, lanes } = layoutWeek([bar('a', '2027-01-04', '2027-01-06'), bar('b', '2027-01-05', '2027-01-07')], ws);
    expect(lanes).toBe(2);
    expect(bars.map((b) => b.lane).sort()).toEqual([0, 1]);
  });
  it('reutiliza carril si no solapan', () => {
    const { lanes } = layoutWeek([bar('a', '2027-01-04', '2027-01-05'), bar('b', '2027-01-06', '2027-01-07')], ws);
    expect(lanes).toBe(1);
  });
  it('marca continuación a ambos lados de la semana', () => {
    const { bars } = layoutWeek([bar('a', '2026-12-30', '2027-01-20')], ws);
    expect(bars[0]).toMatchObject({ c0: 0, c1: 6, contL: true, contR: true });
  });
  it('ignora entradas fuera de la semana', () => {
    expect(layoutWeek([bar('a', '2027-02-01', '2027-02-03')], ws).bars).toHaveLength(0);
  });
  it('capWeek no recorta si cabe y cuenta "+N" si no', () => {
    const items = ['a', 'b', 'c', 'd', 'e'].map((t) => bar(t, '2027-01-04', '2027-01-04'));
    const l = layoutWeek(items, ws);
    expect(capWeek(l, 10).more.every((n) => n === 0)).toBe(true);
    const capped = capWeek(l, 3);
    expect(capped.more[0]).toBe(3); // 5 barras, 2 visibles => 3 ocultas el lunes
    expect(capped.all).toHaveLength(5);
  });
});

describe('colores', () => {
  it('tuneColor devuelve hex válido y deja intacto lo inválido', () => {
    expect(tuneColor('#ff0000')).toMatch(/^#[0-9a-f]{6}$/);
    expect(tuneColor('nope')).toBe('nope');
  });
  it('hashColor es estable', () => {
    expect(hashColor('anilist:1')).toBe(hashColor('anilist:1'));
    expect(hashColor('anilist:1')).toMatch(/^#[0-9a-f]{6}$/);
  });
  it('inkFor elige texto legible', () => {
    expect(inkFor('#ffffff')).toBe('#0b0c0f');
    expect(inkFor('#000000')).toBe('#ffffff');
    expect(inkFor('invalid')).toBe('#0b0c0f');
  });
});
