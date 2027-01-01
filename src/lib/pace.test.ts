import { describe, expect, it } from 'vitest';
// @ts-expect-error: el servidor es JS sin tipos
import { cleanManual } from '../../server/calendar.js';
import { nextSlot, paceAfterSeen, paceSlots } from './pace';
import type { PacePlan } from '../types';

const T = '2027-01-06'; // miércoles
const every = (o: Partial<PacePlan> = {}): PacePlan => ({ mode: 'every', n: 1, every: 1, unit: 'day', from: T, ep: 1, ...o });
const days = (d: number[], o: Partial<PacePlan> = {}): PacePlan => ({ mode: 'days', days: d, from: T, ep: 1, ...o });
const show = (p: PacePlan, progress: number, total: number | null, today = T, n = 4) =>
  paceSlots(p, progress, total, today).slice(0, n).map((s) => `${s.day.slice(5)}:${s.from}-${s.to}`);

describe('cada cierto intervalo', () => {
  it('cada día, cada 3 días, cada 2 semanas', () => {
    expect(show(every({ n: 2 }), 0, 5)).toEqual(['01-06:1-2', '01-07:3-4', '01-08:5-5']);
    expect(show(every({ every: 3 }), 0, 3)).toEqual(['01-06:1-1', '01-09:2-2', '01-12:3-3']);
    expect(show(every({ every: 2, unit: 'week' }), 0, 3)).toEqual(['01-06:1-1', '01-20:2-2', '02-03:3-3']);
  });
  it('cada mes respeta los meses cortos', () => {
    expect(show(every({ unit: 'month', from: '2027-01-31' }), 0, 4)).toEqual(['01-31:1-1', '02-28:2-2', '03-31:3-3', '04-30:4-4']);
  });
  it('lo que no se vio toca hoy y el intervalo sigue desde hoy', () => {
    expect(show(every({ unit: 'week', from: '2027-01-04' }), 0, 3)).toEqual(['01-06:1-1', '01-13:2-2', '01-20:3-3']);
  });
  it('visto en otro sitio: no se repite hasta la siguiente sesión', () => {
    expect(show(every({ unit: 'week', from: '2027-01-04' }), 1, 3)).toEqual(['01-11:2-2', '01-18:3-3']);
  });
  it('hoy conserva lo suyo al ir marcando, sin adelantar lo de mañana', () => {
    let p = every({ n: 2, from: '2027-01-04', ep: 5 });
    expect(show(p, 4, 9)).toEqual(['01-06:5-6', '01-07:7-8', '01-08:9-9']);
    p = paceAfterSeen(p, 4, 9, T);
    expect(show(p, 5, 9)).toEqual(['01-06:5-6', '01-07:7-8', '01-08:9-9']);
    p = paceAfterSeen(p, 5, 9, T);
    expect(show(p, 6, 9)).toEqual(['01-06:5-6', '01-07:7-8', '01-08:9-9']);
    expect(nextSlot(paceSlots(p, 6, 9, T), 6)!.day).toBe('2027-01-07');
    expect(show(p, 6, 9, '2027-01-07')).toEqual(['01-07:7-8', '01-08:9-9']);
  });
  it('ver de más acorta el plan', () => {
    let p = every({ from: T });
    for (const n of [0, 1, 2]) p = paceAfterSeen(p, n, 5, T);
    expect(show(p, 3, 5)).toEqual(['01-07:4-4', '01-08:5-5']);
    expect(show(p, 3, 5, '2027-01-07')).toEqual(['01-07:4-4', '01-08:5-5']);
  });
  it('ver uno en un día sin sesión mantiene el día de la siguiente', () => {
    const p = paceAfterSeen(every({ unit: 'week', from: '2027-01-04' }), 1, 5, T);
    expect(show(p, 2, 5)).toEqual(['01-11:3-3', '01-18:4-4', '01-25:5-5']);
    expect(show(p, 2, 5, '2027-01-12')).toEqual(['01-12:3-3', '01-19:4-4', '01-26:5-5']);
  });
  it('empieza en el futuro', () => {
    expect(show(every({ from: '2027-01-20' }), 0, 2)).toEqual(['01-20:1-1', '01-21:2-2']);
  });
});

describe('por días de la semana', () => {
  const p = days([0, 1, 0, 0, 0, 3, 0]); // martes 1, sábado 3
  it('reparte distinto cada día', () => {
    expect(show(p, 0, 6)).toEqual(['01-09:1-3', '01-12:4-4', '01-16:5-6']);
  });
  it('lo no visto pasa al siguiente día elegido', () => {
    expect(show(p, 0, 6, '2027-01-10')).toEqual(['01-12:1-1', '01-16:2-4', '01-19:5-5', '01-23:6-6']);
  });
  it('marcar hoy no adelanta la próxima sesión', () => {
    const q = paceAfterSeen(p, 0, 6, '2027-01-09');
    expect(show(q, 1, 6, '2027-01-09')).toEqual(['01-09:1-3', '01-12:4-4', '01-16:5-6']);
    expect(show(q, 1, 6, '2027-01-10')).toEqual(['01-12:2-2', '01-16:3-5', '01-19:6-6']);
  });
});

it('libre o en pausa no ocupa días', () => {
  expect(show({ mode: 'free', from: T, ep: 1 }, 0, 12)).toEqual([]);
  expect(show(every({ paused: true }), 0, 12)).toEqual([]);
  expect(paceAfterSeen({ mode: 'free', from: T, ep: 1 }, 3, 12, T)).toEqual({ mode: 'free', from: T, ep: 1 });
});
it('bajar el progreso vuelve a proponer esos episodios', () => {
  expect(show(every({ ep: 5 }), 2, 12)[0]).toBe('01-06:3-3');
});
it('sin total conocido no se alarga sin fin', () => {
  expect(paceSlots(every(), 0, null, T).length).toBe(367);
});
it('al acabar no queda nada más', () => {
  expect(nextSlot(paceSlots(every({ ep: 12 }), 12, 12, T), 12)).toBeUndefined();
});

it('el servidor valida el ritmo', () => {
  const ok = every({ n: 3, every: 2, unit: 'week', time: '21:00' });
  expect(cleanManual({ plan: { ...ok, extra: 1 } })).toEqual({ plan: ok });
  expect(cleanManual({ plan: days([0, 1, 0, 0, 0, 3, 0]) }).plan.days[5]).toBe(3);
  for (const bad of [{ ...ok, n: 0 }, { ...ok, unit: 'year' }, { ...ok, from: 'x' }, { ...ok, time: '25:00' }, days([0, 0, 0, 0, 0, 0, 0]), days([1]), { mode: 'x', from: T, ep: 1 }, null])
    expect(cleanManual({ plan: bad })).toBeUndefined();
});
