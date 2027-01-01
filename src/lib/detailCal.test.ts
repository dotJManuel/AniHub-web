import { describe, expect, it } from 'vitest';
import { entryOfDetail, manualRows } from './detailCal';
import type { Detail } from '../types';

const t = ((k: string, p?: Record<string, unknown>) => (p ? `${k}:${Object.values(p).join('/')}` : k)) as never;
const day = (d: string) => d;
const D = (o: Record<string, unknown> = {}, my: Record<string, unknown> = {}) =>
  ({ provider: 'mal', id: 1, type: 'anime', title: 'A', image: '', status: 'RELEASING', season: 'Fall 2026', startDate: '2026-10-04', endDate: '', episodes: 12, next: null, broadcastAt: 1_790_000_000, premiereAt: null, premiereExact: false, format: 'TV', duration: 24, source: '', ...o, my: { status: 'WATCHING', progress: 2, ...my } }) as unknown as Detail;

describe('detailCal', () => {
  it('solo da entrada a lo que va en el calendario', () => {
    expect(entryOfDetail(D())?.kind).toBe('air');
    expect(entryOfDetail(D({}, { status: null }))).toBeNull();
    expect(entryOfDetail(D({}, { status: 'DROPPED' }))).toBeNull();
    expect(entryOfDetail(D({ type: 'manga' }))).toBeNull();
    expect(entryOfDetail(D({ status: 'FINISHED' }))?.kind).toBe('pace');
    expect(entryOfDetail(D({ status: 'FINISHED' }, { progress: 12 }))).toBeNull();
  });
  it('sin fecha usa la temporada', () => {
    const e = entryOfDetail(D({ status: 'NOT_YET_RELEASED', startDate: '', broadcastAt: null, season: 'Spring 2027' }, { status: 'PLANNING', progress: 0 }))!;
    expect([e.kind, e.start, e.approx]).toEqual(['season', '2027-04-01', 'Spring 2027']);
  });
  it('resume las fechas puestas a mano, por episodio', () => {
    const m = { start: '2026-10-05', startTime: '18:00', end: '2027-01-10', eps: { '10': { date: '2026-12-20', time: '', follow: true }, '3': { date: '2026-10-20', time: '20:00', follow: false } } };
    expect(manualRows(t, 'es', entryOfDetail(D())!, m, day)).toEqual([
      ['cal.edStart', '2026-10-05 · 18:00'],
      ['EP 3', '2026-10-20 · 20:00'],
      ['EP 10', '2026-12-20 · cal.weekly'],
      ['cal.edEnd', '2027-01-10'],
    ]);
    expect(manualRows(t, 'es', entryOfDetail(D())!, { breaks: [{ from: '2026-12-01' }] }, day)).toEqual([]);
  });
  it('resume el ritmo de lo terminado', () => {
    const e = entryOfDetail(D({ status: 'FINISHED' }, { progress: 10 }))!;
    const rows = manualRows(t, 'es', e, { plan: { mode: 'every', n: 1, every: 2, unit: 'day', time: '21:00', from: '2026-12-31', ep: 11 } }, day, '2026-12-31');
    expect(rows).toEqual([
      ['pace.how', 'pace.everySum:1/2 pace.uDays · 21:00'],
      ['cal.nextEp', 'EP 11 · 2026-12-31'],
      ['cal.edEnd', '2027-01-02 info.approx'],
    ]);
    expect(manualRows(t, 'es', e, { plan: { mode: 'free', from: '2026-12-31', ep: 11 } }, day, '2026-12-31')).toEqual([['pace.how', 'pace.free'], ['cal.nextEp', 'EP 11']]);
  });
});
