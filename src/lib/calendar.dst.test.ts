import { describe, expect, it } from 'vitest';
import {
  addDays,
  barsOnDay,
  capWeek,
  dayKey,
  diffDays,
  distinctColors,
  episodeOn,
  episodesOn,
  inkFor,
  layoutWeek,
  monthWeeks,
  parseDay,
  placeStart,
  toCalEntry,
  tuneColor,
  weekItems,
  type RawCal,
} from './calendar';
import type { CalEntry } from '../types';

const raw = (o: Partial<RawCal> = {}): RawCal => ({
  provider: 'anilist',
  id: 1,
  title: 'Anime',
  image: '',
  color: null,
  listStatus: 'WATCHING',
  media: 'RELEASING',
  startDate: '2027-01-02',
  endDate: '',
  season: null,
  episodes: 12,
  progress: 0,
  slotAt: null,
  slotEp: null,
  premiereAt: null,
  premiereExact: false,
  format: 'TV',
  duration: 24,
  source: '',
  ...o,
});

const entry = (o: Partial<CalEntry> = {}): CalEntry => ({
  ...(toCalEntry(raw())!),
  ...o,
});

const unix = (iso: string) => Date.parse(iso) / 1000;

describe('fechas', () => {
  it('dayKey y parseDay son inversas', () => {
    expect(dayKey(parseDay('2027-03-09'))).toBe('2027-03-09');
  });
  it('diffDays absorbe el cambio de horario', () => {
    // 2027-03-14 es el cambio a horario de verano en Nueva York (23 h ese día).
    expect(diffDays(parseDay('2027-03-15'), parseDay('2027-03-13'))).toBe(2);
  });
  it('monthWeeks empieza en lunes y cubre el mes', () => {
    const w = monthWeeks(2027, 0); // enero 2027: el 1 es viernes
    expect(dayKey(w[0])).toBe('2026-12-28');
    expect(w[0].getDay()).toBe(1);
    expect(dayKey(addDays(w[w.length - 1], 6)) >= '2027-01-31').toBe(true);
    expect(w).toHaveLength(5);
  });
});

describe('placeStart', () => {
  it('fecha completa es exacta', () => {
    expect(placeStart('2027-04-10', null)).toEqual({ start: '2027-04-10', approx: '' });
  });
  it('usa el inicio de la temporada si la fecha es parcial', () => {
    expect(placeStart('', { season: 'SUMMER', year: 2027 })).toEqual({ start: '2027-07-01', approx: 'Summer 2027' });
  });
  it('mes y año sueltos', () => {
    expect(placeStart('2027-04', null)).toEqual({ start: '2027-04-01', approx: '2027-04' });
    expect(placeStart('2027', null)).toEqual({ start: '2027-01-01', approx: '2027' });
  });
  it('sin datos devuelve null', () => {
    expect(placeStart('', null)).toBeNull();
  });
});

describe('toCalEntry', () => {
  it('descarta lo que no va en el calendario', () => {
    expect(toCalEntry(raw({ listStatus: 'COMPLETED' }))).toBeNull();
    expect(toCalEntry(raw({ media: 'FINISHED' }))!.kind).toBe('pace');
    expect(toCalEntry(raw({ media: 'FINISHED', episodes: 12, progress: 12 }))).toBeNull();
    expect(toCalEntry(raw({ listStatus: 'PLANNING', media: 'RELEASING' }))).toBeNull();
  });
  it('viendo + en emisión es "air"; REPEATING también', () => {
    expect(toCalEntry(raw())!.kind).toBe('air');
    expect(toCalEntry(raw({ listStatus: 'REPEATING' }))!.kind).toBe('air');
  });
  it('planeado con fecha parcial pasa a "season"', () => {
    const e = toCalEntry(raw({ listStatus: 'PLANNING', media: 'NOT_YET_RELEASED', startDate: '', season: { season: 'FALL', year: 2027 } }))!;
    expect(e.kind).toBe('season');
    expect(e.start).toBe('2027-10-01');
    expect(e.end).toBeNull();
  });
  it('planeado sin ninguna fecha queda sin colocar', () => {
    expect(toCalEntry(raw({ listStatus: 'PLANNING', media: 'NOT_YET_RELEASED', startDate: '' }))).toMatchObject({ undated: true, start: '' });
  });
  it('el horario exacto del estreno manda sobre la fecha', () => {
    const premiereAt = unix('2027-05-10T03:00:00Z'); // 9 may 23:00 en Nueva York
    const e = toCalEntry(raw({ listStatus: 'PLANNING', media: 'NOT_YET_RELEASED', startDate: '2027-05-10', premiereAt }))!;
    expect(e.kind).toBe('plan');
    expect(e.start).toBe('2027-05-09');
  });
  it('estima el fin con episodios × semanas desde el horario', () => {
    const slotAt = unix('2027-01-02T15:00:00Z');
    const e = toCalEntry(raw({ slotAt, slotEp: 1, episodes: 12 }))!;
    expect(e.end).toBe('2027-03-20');
    expect(e.endEstimated).toBe(true);
  });
  it('usa endDate si es una fecha completa', () => {
    const e = toCalEntry(raw({ endDate: '2027-03-27' }))!;
    expect(e.end).toBe('2027-03-27');
    expect(e.endEstimated).toBe(false);
  });
  it('sin fin ni episodios queda abierto', () => {
    const e = toCalEntry(raw({ episodes: null }))!;
    expect(e.open).toBe(true);
    expect(e.end).toBeNull();
  });
  it('un fin anterior o igual al inicio se ignora', () => {
    expect(toCalEntry(raw({ endDate: '2027-01-02' }))!.end).toBeNull();
  });
});

describe('episodeOn / episodesOn', () => {
  const slotAt = unix('2027-01-02T15:00:00Z'); // sábado 10:00 EST
  const air = entry({ slotAt, slotEp: 1, start: '2027-01-02', end: '2027-03-20', episodes: 12 });

  it('calcula el episodio de cada semana', () => {
    expect(episodeOn(air, parseDay('2027-01-02'))!.ep).toBe(1);
    expect(episodeOn(air, parseDay('2027-01-09'))!.ep).toBe(2);
    expect(episodeOn(air, parseDay('2027-03-20'))).toMatchObject({ ep: 12, last: true });
  });
  it('no sale otros días de la semana ni fuera del rango', () => {
    expect(episodeOn(air, parseDay('2027-01-03'))).toBeNull();
    expect(episodeOn(air, parseDay('2026-12-26'))).toBeNull();
    expect(episodeOn(air, parseDay('2027-03-27'))).toBeNull();
  });
  it('sin slotEp (MAL) estima el número y lo marca aproximado', () => {
    const e = entry({ slotAt, slotEp: null, start: '2027-01-02', end: null, open: true, episodes: null });
    expect(episodeOn(e, parseDay('2027-01-16'))).toMatchObject({ ep: 3, approx: true });
  });
  it('sin slotEp y con inicio aproximado no inventa el número', () => {
    const e = entry({ slotAt, slotEp: null, approx: 'Winter 2027', start: '2027-01-01', open: true, episodes: null });
    expect(episodeOn(e, parseDay('2027-01-02'))).toMatchObject({ ep: null });
  });
  it('mantiene el día correcto al cruzar el cambio de horario (hora local pasa a otro día)', () => {
    // Sábado 23:30 en invierno (EST) -> domingo 00:30 en verano (EDT).
    const winter = unix('2027-01-03T04:30:00Z');
    const e = entry({ slotAt: winter, slotEp: 1, start: '2027-01-02', end: '2027-06-30', episodes: 30 });
    expect(dayKey(new Date(winter * 1000))).toBe('2027-01-02');
    expect(episodeOn(e, parseDay('2027-01-02'))!.ep).toBe(1);
    // 2027-07-... fuera de rango; usamos mayo (ya en EDT): la emisión cae en domingo local.
    expect(episodeOn(e, parseDay('2027-05-08'))).toBeNull(); // sábado: ya no sale
    expect(episodeOn(e, parseDay('2027-05-09'))!.ep).toBe(19); // domingo
  });
  it('episodesOn ordena por hora de emisión', () => {
    const a = entry({ id: 1, slotAt, slotEp: 1, start: '2027-01-02', end: '2027-03-20' });
    const b = entry({ id: 2, slotAt: slotAt - 3600, slotEp: 5, start: '2027-01-02', end: '2027-03-20' });
    expect(episodesOn([a, b], parseDay('2027-01-02')).map((h) => h.entry.id)).toEqual([2, 1]);
  });
});

describe('weekItems / layoutWeek / capWeek', () => {
  const ws = parseDay('2027-01-04'); // lunes
  const slotAt = unix('2027-01-02T15:00:00Z');
  const air = entry({ id: 1, slotAt, slotEp: 1, start: '2027-01-02', end: '2027-03-20', episodes: 12 });

  it('los animes en emisión salen como un episodio de un día', () => {
    const items = weekItems([air], ws);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ start: '2027-01-09', end: '2027-01-09', epLabel: 'EP 2', epLast: false, open: false });
  });
  it('sin horario se queda como barra', () => {
    const e = entry({ id: 2, slotAt: null, start: '2027-01-01', open: true });
    expect(weekItems([e], ws)).toEqual([e]);
  });
  it('layoutWeek reparte en carriles sin solaparse', () => {
    const a = entry({ id: 1, start: '2027-01-04', end: '2027-01-06', title: 'A' });
    const b = entry({ id: 2, start: '2027-01-05', end: '2027-01-07', title: 'B' });
    const c = entry({ id: 3, start: '2027-01-07', end: '2027-01-08', title: 'C' });
    const { bars, lanes } = layoutWeek([a, b, c], ws);
    expect(lanes).toBe(2);
    const lane = (id: number) => bars.find((x) => x.entry.id === id)!.lane;
    expect(lane(1)).toBe(0);
    expect(lane(2)).toBe(1);
    expect(lane(3)).toBe(0);
  });
  it('marca la continuación a ambos lados', () => {
    const e = entry({ start: '2026-12-30', end: '2027-01-20' });
    const { bars } = layoutWeek([e], ws);
    expect(bars[0]).toMatchObject({ c0: 0, c1: 6, contL: true, contR: true });
  });
  it('capWeek no toca semanas que caben', () => {
    const l = layoutWeek([entry({ start: '2027-01-04', end: '2027-01-05' })], ws);
    const v = capWeek(l, 5);
    expect(v.more.every((n) => n === 0)).toBe(true);
    expect(v.lanes).toBe(l.lanes);
  });
  it('capWeek oculta lo que no cabe y cuenta "+N" por día', () => {
    const many = Array.from({ length: 8 }, (_, i) => entry({ id: i + 10, title: `T${i}`, start: '2027-01-05', end: '2027-01-05' }));
    const l = layoutWeek(many, ws);
    const v = capWeek(l, 3);
    expect(v.more[1]).toBe(many.length - 2); // se muestran max-1 = 2 filas
    expect(v.bars.filter((b) => b.lane < 2)).toHaveLength(2);
    expect(barsOnDay(v.all, 1)).toHaveLength(8);
  });
  it('capWeek muestra la barra en vez de "+1"', () => {
    const many = Array.from({ length: 4 }, (_, i) => entry({ id: i + 10, title: `T${i}`, start: '2027-01-05', end: '2027-01-05' }));
    const v = capWeek(layoutWeek(many, ws), 3);
    expect(v.more[1]).toBe(2);
    const three = many.slice(0, 3);
    const v3 = capWeek(layoutWeek(three, ws), 3);
    expect(v3.more[1]).toBe(0);
    expect(v3.bars).toHaveLength(3);
  });
});

describe('colores', () => {
  it('tuneColor deja saturación y luminosidad en rangos suaves y respeta valores inválidos', () => {
    expect(tuneColor('no-es-color')).toBe('no-es-color');
    expect(tuneColor('#000000')).toMatch(/^#[0-9a-f]{6}$/);
  });
  it('inkFor elige texto legible', () => {
    expect(inkFor('#ffffff')).toBe('#0b0c0f');
    expect(inkFor('#000000')).toBe('#ffffff');
    expect(inkFor('xx')).toBe('#0b0c0f');
  });
  it('distinctColors separa tonos iguales que coinciden en fechas', () => {
    const c = '#e08a3c';
    const out = distinctColors([
      { key: 'a', color: c, from: '2027-01-01', to: '2027-03-01' },
      { key: 'b', color: c, from: '2027-02-01', to: '2027-04-01' },
    ]);
    expect(out.a).not.toBe(out.b);
  });
  it('distinctColors repite color si nunca coinciden', () => {
    const c = '#e08a3c';
    const out = distinctColors([
      { key: 'a', color: c, from: '2027-01-01', to: '2027-01-31' },
      { key: 'b', color: c, from: '2027-03-01', to: '2027-03-31' },
    ]);
    expect(out.a).toBe(out.b);
  });
});
