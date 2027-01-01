import { describe, expect, it } from 'vitest';
import { applyManual, toCalEntry, weekItems, parseDay } from './calendar';
import { airedOf, epState, lateList } from './late';

const at = (y: number, m: number, d: number, h = 12) => Math.floor(new Date(y, m - 1, d, h).getTime() / 1000);
const NOW = at(2027, 2, 10, 20); // miércoles
const make = (o: object = {}) =>
  toCalEntry({
    provider: 'anilist', id: 1, title: 'T', image: '', color: null, listStatus: 'WATCHING', media: 'RELEASING', startDate: '2027-01-08', endDate: '',
    season: null, episodes: 12, progress: 3, slotAt: at(2027, 2, 12), slotEp: 6, premiereAt: null, premiereExact: false, format: '', duration: null, source: '', ...o,
  } as Parameters<typeof toCalEntry>[0])!;
const mal = (o: object = {}) => make({ provider: 'mal', slotEp: null, ...o });
const no = () => false;

describe('AniList: dato del sitio', () => {
  it('el próximo episodio menos uno', () => expect(airedOf(make(), NOW)).toEqual({ ep: 5, approx: false }));
  it('una pausa no resta ni suma episodios', () => expect(airedOf(make({ slotAt: at(2027, 3, 12) }), NOW)!.ep).toBe(5));
  it('con datos viejos suma lo emitido desde entonces', () => {
    expect(airedOf(make({ slotAt: at(2027, 2, 10, 19) }), NOW)!.ep).toBe(6);
    expect(airedOf(make({ slotAt: at(2027, 2, 2), slotEp: 12 }), NOW)!.ep).toBe(12);
  });
  it('sin próximo usa el historial; sin nada, no inventa', () => {
    const e = make({ slotAt: null, slotEp: null });
    expect(airedOf(e, NOW)).toBeNull();
    expect(airedOf({ ...e, airedEp: 7 }, NOW)).toEqual({ ep: 7, approx: false });
  });
});

describe('MyAnimeList: estimación', () => {
  it('semanas desde el estreno hasta la última emisión', () => expect(airedOf(mal(), NOW)).toEqual({ ep: 5, approx: true }));
  it('el día de emisión cuenta solo pasada la hora', () => {
    expect(airedOf(mal(), at(2027, 2, 12, 11))!.ep).toBe(5);
    expect(airedOf(mal(), at(2027, 2, 12, 13))!.ep).toBe(6);
  });
  it('sin horario usa solo el estreno, y no pasa del total', () => {
    expect(airedOf(mal({ slotAt: null }), NOW)!.ep).toBe(5);
    expect(airedOf(mal({ episodes: 4 }), NOW)!.ep).toBe(4);
  });
  it('aún sin estrenar: 0; estreno aproximado: sin dato', () => {
    expect(airedOf(mal({ startDate: '2027-02-12' }), NOW)!.ep).toBe(0);
    expect(airedOf(mal({ startDate: '2027-01' }), NOW)).toBeNull();
    expect(airedOf(mal({ startDate: '' }), NOW)).toBeNull();
    expect(airedOf(applyManual(mal({ startDate: '' }), { start: '2027-01-08' }), NOW)).toEqual({ ep: 5, approx: true });
  });
});

it('la corrección manual manda y sigue cada semana', () => {
  const m = { eps: { 3: { date: '2027-02-05', time: '12:00', follow: true } } };
  for (const e of [make(), mal()]) {
    expect(airedOf(applyManual(e, m), NOW)).toEqual({ ep: 3, approx: false });
    expect(airedOf(applyManual(e, m), at(2027, 2, 20))!.ep).toBe(5);
  }
  // Un solo episodio viejo movido no cambia lo que ya salió después.
  expect(airedOf(applyManual(make(), { eps: { 2: { date: '2027-01-16', time: '', follow: false } } }, NOW), NOW)!.ep).toBe(5);
});

it('lista: más atrasados primero, sin dato al final y fuera lo que va al día', () => {
  const done = (o: object) => make({ media: 'FINISHED', slotAt: null, slotEp: null, endDate: '2027-01-30', ...o });
  const list = lateList(
    [
      make({ id: 1 }), make({ id: 2, progress: 5 }), make({ id: 3, progress: 0 }), make({ id: 4, slotAt: null, slotEp: null }),
      done({ id: 5, progress: 11 }), done({ id: 6, endDate: '2026-06-01' }), done({ id: 7, listStatus: 'PLANNING' }), done({ id: 8 }),
    ],
    NOW,
    (e) => e.id === 8,
  );
  expect(list.map((x) => [x.entry.id, x.left])).toEqual([[3, 5], [1, 2], [5, 1], [4, 0]]);
  expect(lateList([], NOW, no)).toEqual([]);
});

it('la cuadrícula distingue visto y sin ver', () => {
  const e = make();
  const states = (d: string) => weekItems([e], parseDay(d)).map((x) => epState(x.ep, x.progress, airedOf(e, NOW)));
  expect([states('2027-01-18'), states('2027-02-01'), states('2027-02-08')]).toEqual([['seen'], ['late'], ['']]);
});
