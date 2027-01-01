import { describe, expect, it } from 'vitest';
import { addDays, applyManual, dayKey, hitsOn, parseDay, toCalEntry, weekItems } from './calendar';
import { entryOnBreak, onBreak, withBreak } from './breaks';
import { airedOf, lateList } from './late';
// @ts-expect-error el servidor es JS sin tipos
import { cleanManual } from '../../server/calendar.js';
import type { CalEntry, ManualCal } from '../types';

const at = (s: string, h = 12) => parseDay(s).getTime() / 1000 + h * 3600;
const NOW = at('2026-12-31', 20);
const make = (o: object = {}, aired?: [number, string][]) => ({
  ...toCalEntry({
    provider: 'anilist', id: 1, title: 'T', image: '', color: null, listStatus: 'WATCHING', media: 'RELEASING', startDate: '1999-10-20', endDate: '',
    season: null, episodes: null, progress: 1178, slotAt: at('2027-04-04'), slotEp: 1181, premiereAt: null, premiereExact: false, format: '', duration: null, source: '', ...o,
  } as Parameters<typeof toCalEntry>[0])!,
  ...(aired ? { aired: aired.map(([ep, d]) => ({ ep, at: at(d) })) } : {}),
});
// Días con episodio de un rango, como "AAAA-MM-DD:ep" (~ si es estimado, < si vuelve ese día).
const list = (e: CalEntry, a: string, b: string) => {
  const out: string[] = [];
  for (let d = parseDay(a); dayKey(d) <= b; d = addDays(d, 1)) for (const h of hitsOn(e, d)) out.push(`${dayKey(d).slice(5)}:${h.approx ? '~' : ''}${h.ep}${h.back ? '<' : ''}`);
  return out.join(' ');
};
const put = (e: CalEntry, m?: ManualCal) => applyManual(e, m, NOW);

describe('AniList: la pausa sale de sus fechas', () => {
  const op = make({}, [[1178, '2026-09-13'], [1179, '2026-09-20'], [1180, '2026-09-27']]);
  it('no inventa episodios entre el último y el regreso', () => {
    expect(list(put(op), '2026-09-10', '2027-04-20')).toBe('09-13:1178 09-20:1179 09-27:1180 04-04:1181< 04-11:1182 04-18:1183');
    expect(airedOf(put(op), NOW)).toEqual({ ep: 1180, approx: false });
    expect(lateList([put(op)], NOW, () => false)[0].left).toBe(2);
    expect(entryOnBreak(op, undefined, NOW)).toEqual({ to: '2027-04-04', ep: 1181, auto: true });
  });
  it('el usuario la corrige sin perder el inicio real', () => {
    const m = { breaks: [{ from: '2026-12-31', to: '2027-03-07' }] };
    expect(list(put(op, m), '2026-09-26', '2027-03-15')).toBe('09-27:1180 03-07:1181< 03-14:1182');
    expect(entryOnBreak(op, m.breaks, NOW)).toMatchObject({ to: '2027-03-07', ep: 1181, auto: false });
  });
  it('ya de vuelta, manda la fecha confirmada y la pausa vieja sigue sin episodios', () => {
    const e = make({ slotAt: at('2027-01-03'), slotEp: 6, startDate: '2026-10-04', episodes: 12 }, [[3, '2026-10-18'], [4, '2026-10-25'], [5, '2026-12-27']]);
    for (const m of [undefined, { breaks: [{ from: '2026-10-26', to: '2026-12-01' }] }]) expect(list(put(e, m), '2026-10-01', '2027-01-10')).toBe('10-04:1 10-11:2 10-18:3 10-25:4 12-27:5< 01-03:6 01-10:7');
    expect(entryOnBreak(e, undefined, NOW)).toBeNull();
  });
  it('sin historial no pinta episodios de hoy al regreso', () => expect(list(put(make()), '2026-12-31', '2027-04-04')).toBe('04-04:1181<'));
  it('semanal normal: no toca nada', () => {
    const e = make({ slotAt: at('2027-01-03'), slotEp: 6 }, [[4, '2026-12-20'], [5, '2026-12-27']]);
    expect(put(e)).toEqual(e);
  });
  it('pausada a mano: no avanza hasta reanudar', () => {
    const e = make({ slotAt: at('2027-01-03'), slotEp: 6 }, [[4, '2026-12-20'], [5, '2026-12-27']]);
    expect(list(put(e, { breaks: [{ from: '2026-12-31' }] }), '2026-12-20', '2027-03-01')).toBe('12-20:4 12-27:5');
    expect(list(put(e, { breaks: [{ from: '2026-12-31', to: '2027-02-01' }] }), '2026-12-27', '2027-02-08')).toBe('12-27:5 02-01:6< 02-08:7');
  });
});

describe('MyAnimeList: solo lo que pone el usuario', () => {
  const mal = (o = {}) => make({ provider: 'mal', slotEp: null, slotAt: at('2027-01-03'), startDate: '2026-11-01', episodes: 12, progress: 2, ...o });
  it('tandas: la cuenta salta las pausas', () => {
    const e = put(mal(), { breaks: [{ from: '2026-11-23', to: '2026-12-20' }, { from: '2026-12-28', to: '2027-02-07', ep: 7 }] });
    expect(list(e, '2026-11-01', '2027-02-14')).toBe('11-01:~1 11-08:~2 11-15:~3 11-22:~4 12-20:~5< 12-27:~6 02-07:7< 02-14:8');
    expect(airedOf(e, NOW)).toEqual({ ep: 6, approx: false });
    // Lo que dice el usuario corrige la estimación desde el estreno.
    expect(airedOf(put(mal({ startDate: '1999-10-20', episodes: null }), { breaks: [{ from: '2026-09-28', to: '2027-04-04', ep: 1181 }] }), NOW)).toEqual({ ep: 1180, approx: false });
    expect([e.end, e.endEstimated]).toEqual(['2027-03-14', true]);
  });
  it('sin fecha de regreso queda abierta y no suma atrasos', () => {
    const e = put(mal(), { breaks: [{ from: '2026-11-23' }] });
    expect(list(e, '2026-11-20', '2027-06-01')).toBe('11-22:~4');
    expect(airedOf(e, NOW)!.ep).toBe(4);
    expect([e.end, e.open]).toEqual([null, true]);
  });
  it('reanudar sigue en su día de siempre', () =>
    expect(list(put(mal(), { breaks: [{ from: '2026-11-23', to: '2026-12-31', usual: true }] }), '2026-11-22', '2027-01-10')).toBe('11-22:~4 01-03:~5< 01-10:~6'));
  it('con el número de regreso se cuenta hacia atrás si no hay estreno', () =>
    expect(list(put(mal({ startDate: '2026-11' }), { breaks: [{ from: '2026-12-01', to: '2026-12-27', ep: 9 }] }), '2026-11-22', '2027-01-03')).toBe('11-22:~7 11-29:~8 12-27:9< 01-03:10'));
  it('un episodio corregido que sigue cada semana también se pausa', () =>
    expect(list(put(mal(), { eps: { 3: { date: '2026-11-22', time: '', follow: true } }, breaks: [{ from: '2026-12-01', to: '2026-12-27' }] }), '2026-11-08', '2027-01-03')).toBe(
      '11-08:1 11-15:2 11-22:3 11-29:4 12-27:5< 01-03:6',
    ));
  it('sin horario, una barra por tramo', () => {
    const e = put(mal({ slotAt: null }), { breaks: [{ from: '2026-12-02', to: '2026-12-04' }] });
    expect(weekItems([e], parseDay('2026-11-30')).map((x) => [x.start, x.end])).toEqual([['2026-11-01', '2026-12-01'], ['2026-12-04', expect.any(String)]]);
  });
});

it('estado en listas y detalle', () => {
  expect(onBreak(null, undefined, NOW)).toBeNull();
  expect(onBreak(null, [{ from: '2026-12-01', to: '2026-12-31' }], NOW)).toBeNull();
  expect(onBreak(null, [{ from: '2027-01-02' }], NOW)).toBeNull();
  expect(onBreak({ episode: 1181, at: at('2027-04-04') }, [{ from: '2026-10-01', to: '2026-12-01', ep: 1181 }], NOW)).toBeNull();
  expect(onBreak({ episode: 6, at: at('2027-01-05') }, undefined, NOW)).toBeNull();
});

it('guardar sustituye lo que se cruza', () => {
  const a = { from: '2026-01-01', to: '2026-02-01' };
  const b = { from: '2026-03-01' };
  expect(withBreak([a, b], b, { from: '2026-03-05', to: '2026-04-01' })).toEqual([a, { from: '2026-03-05', to: '2026-04-01' }]);
  expect(withBreak([a, b], undefined, { from: '2026-01-15' })).toEqual([{ from: '2026-01-15' }]);
  expect(withBreak([a, b], b, null)).toEqual([a]);
});

it('servidor: guarda solo pausas válidas', () => {
  const ok = [{ from: '2026-01-01', to: '2026-02-01', ep: 5 }, { from: '2026-03-01' }, { from: '2026-04-01', to: '2026-04-02', usual: true }];
  expect(cleanManual({ breaks: ok })).toEqual({ breaks: ok });
  expect(cleanManual({ breaks: [{ ...ok[1], x: 1 }], start: '2026-01-01' })).toEqual({ start: '2026-01-01', startTime: '', breaks: [ok[1]] });
  for (const b of ['x', [null], [{ from: 'x' }], [{ from: '2026-01-02', to: '2026-01-02' }], [{ from: '2026-01-01', ep: 0 }]]) expect(cleanManual({ breaks: b })).toBeUndefined();
});
