import { describe, expect, it } from 'vitest';
import { applyManual, dayKey, hitsOn, nextHit, parseDay, placeStart, toCalEntry, weekItems, type RawCal } from './calendar';
import type { ManualCal } from '../types';

const at = (y: number, m: number, d: number, h = 12, min = 0) => Math.floor(new Date(y, m - 1, d, h, min).getTime() / 1000);
const make = (o: Partial<RawCal>, m: ManualCal) =>
  applyManual(
    toCalEntry({
      provider: 'anilist', id: 1, title: 'T', image: '', color: null, listStatus: 'WATCHING', media: 'RELEASING',
      startDate: '2027-01-10', endDate: '', season: null, episodes: 6, progress: 0, slotAt: at(2027, 1, 10), slotEp: 1,
      premiereAt: null, premiereExact: false, format: 'TV', duration: null, source: '', ...o,
    })!,
    m,
  );
const plan: Partial<RawCal> = { listStatus: 'PLANNING', media: 'NOT_YET_RELEASED', slotAt: null, slotEp: null };
const eps = (e: ReturnType<typeof make>, day: string) => hitsOn(e, parseDay(day)).map((h) => h.ep);

describe('mes sin día', () => {
  it('usa el inicio del mes aunque haya temporada', () => {
    expect(placeStart('2027-02', { season: 'WINTER', year: 2027 })).toEqual({ start: '2027-02-01', approx: '2027-02' });
  });
});

describe('fechas manuales', () => {
  it('sin ajustes no cambia nada', () => {
    const e = make({}, {});
    expect(e.manual).toBeUndefined();
    expect(eps(e, '2027-01-17')).toEqual([2]);
  });
  it('mover un episodio no mueve los demás y conserva la hora habitual', () => {
    const e = make({}, { eps: { 2: { date: '2027-01-19', time: '', follow: false } } });
    expect(eps(e, '2027-01-17')).toEqual([]);
    expect(eps(e, '2027-01-19')).toEqual([2]);
    expect(hitsOn(e, parseDay('2027-01-19'))[0]).toMatchObject({ at: at(2027, 1, 19), manual: true, noTime: false });
    expect(eps(e, '2027-01-24')).toEqual([3]);
  });
  it('con "seguir cada semana" se recorren los siguientes y el fin', () => {
    const e = make({}, { eps: { 3: { date: '2027-01-31', time: '20:30', follow: true } } });
    expect(eps(e, '2027-01-17')).toEqual([2]);
    expect(eps(e, '2027-01-24')).toEqual([]);
    expect(eps(e, '2027-01-31')).toEqual([3]);
    expect(eps(e, '2027-02-07')).toEqual([4]);
    expect(hitsOn(e, parseDay('2027-02-21'))[0]).toMatchObject({ ep: 6, last: true, at: at(2027, 2, 21, 20, 30) });
    expect(eps(e, '2027-02-28')).toEqual([]);
    expect(e.end).toBe('2027-02-21');
  });
  it('varios episodios el mismo día', () => {
    const d = { date: '2027-01-10', time: '', follow: false };
    const e = make({}, { eps: { 1: d, 2: d, 3: d } });
    expect(eps(e, '2027-01-10')).toEqual([1, 2, 3]);
    expect(weekItems([e], parseDay('2027-01-04')).map((x) => x.epLabel)).toEqual(['EP 1', 'EP 2', 'EP 3']);
  });
  it('planeado sin fecha pasa a tener estreno', () => {
    const e = make({ ...plan, startDate: '' }, { start: '2027-05-02', startTime: '09:15' });
    expect(e).toMatchObject({ kind: 'plan', start: '2027-05-02', undated: false, premiereAt: at(2027, 5, 2, 9, 15), end: '2027-06-06', endEstimated: true });
  });
  it('episodio 1 manual en un planeado: estreno y siguientes, sin repetir', () => {
    const e = make({ ...plan, startDate: '2027' }, { eps: { 1: { date: '2027-05-02', time: '', follow: true } } });
    expect(e).toMatchObject({ kind: 'plan', start: '2027-05-02', premiereAt: null });
    expect(weekItems([e], parseDay('2027-04-26')).map((x) => [x.start, x.epLabel])).toEqual([['2027-05-02', undefined]]);
    expect(eps(e, '2027-05-09')).toEqual([2]);
  });
  it('inicio manual en MAL corrige la numeración estimada', () => {
    const o = { provider: 'mal' as const, slotAt: at(2027, 1, 16, 9), slotEp: null };
    expect(eps(make(o, {}), '2027-01-16')).toEqual([1]);
    expect(eps(make(o, { start: '2027-01-09' }), '2027-01-16')).toEqual([2]);
  });
  it('el fin manual manda', () => {
    const e = make({ episodes: null }, { end: '2027-01-24' });
    expect(e).toMatchObject({ end: '2027-01-24', endEstimated: false, open: false });
    expect(eps(e, '2027-01-31')).toEqual([]);
  });
  it('nextHit usa la fecha manual', () => {
    const e = make({}, { eps: { 2: { date: '2027-01-20', time: '', follow: false } } });
    const h = nextHit(e, at(2027, 1, 12))!;
    expect([h.ep, dayKey(new Date(h.at * 1000))]).toEqual([2, '2027-01-20']);
  });
});
