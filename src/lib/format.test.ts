import { describe, expect, it, vi } from 'vitest';
import {
  agoLabel,
  behindOf,
  cleanSynopsis,
  displayScore,
  fmtNum,
  fmtPartialDate,
  initials,
  jstToUnix,
  longCountdown,
  nextBroadcastAt,
  nextTime,
  normalize,
  pad2,
  shortCountdown,
  slugify,
  timeAgo,
} from './format';

vi.mock('./i18n', () => ({ tr: (k: string, p?: Record<string, number>) => (p ? `${k}:${p.n}` : k) }));

describe('texto', () => {
  it('pad2 y fmtNum', () => {
    expect(pad2(5)).toBe('05');
    expect(fmtNum(1234567)).toBe('1,234,567');
  });
  it('slugify quita tildes y símbolos', () => {
    expect(slugify('Black Clover 2nd Season')).toBe('black-clover-2nd-season');
    expect(slugify('Pokémon: ¡Vamos!')).toBe('pokemon-vamos');
    expect(slugify('★★★')).toBe('titulo');
    expect(slugify('a'.repeat(100))).toHaveLength(48);
  });
  it('normalize', () => {
    expect(normalize('Pokémon ÁÉ')).toBe('pokemon ae');
  });
  it('initials', () => {
    expect(initials('Black Clover')).toBe('BC');
    expect(initials('Naruto')).toBe('N');
    expect(initials('★')).toBe('··');
  });
});

describe('puntuaciones', () => {
  it('convierte entre escalas', () => {
    expect(displayScore(85, 'anilist', '10')).toBe('8.5');
    expect(displayScore(8, 'mal', '100')).toBe('80');
  });
  it('sin conversión cuando es la escala nativa u "orig"', () => {
    expect(displayScore(85, 'anilist', '100')).toBe('85');
    expect(displayScore(8, 'mal', 'orig')).toBe('8');
  });
});

describe('episodios', () => {
  it('behindOf solo cuenta en emisión', () => {
    expect(behindOf({ airingEp: 8, progress: 5, release: 'releasing' })).toBe(3);
    expect(behindOf({ airingEp: 3, progress: 5, release: 'releasing' })).toBe(0);
    expect(behindOf({ airingEp: 8, progress: 5, release: 'finished' })).toBe(0);
    expect(behindOf({ airingEp: null, progress: 5, release: 'releasing' })).toBe(0);
  });

  it('nextBroadcastAt calcula el siguiente hueco semanal en JST', () => {
    // 2027-01-04 00:00 UTC es lunes 09:00 JST.
    const now = Date.UTC(2027, 0, 4, 0, 0);
    const at = nextBroadcastAt({ day_of_the_week: 'monday', start_time: '23:30' }, now)!;
    expect(at).toBe(Math.floor((Date.UTC(2027, 0, 4, 23, 30) - 9 * 3600e3) / 1000));
    // Si ya pasó hoy, salta a la semana siguiente.
    const later = nextBroadcastAt({ day_of_the_week: 'monday', start_time: '08:00' }, now)!;
    expect(later).toBe(Math.floor((Date.UTC(2027, 0, 11, 8, 0) - 9 * 3600e3) / 1000));
  });
  it('nextBroadcastAt devuelve null con datos incompletos', () => {
    expect(nextBroadcastAt(undefined)).toBeNull();
    expect(nextBroadcastAt({ day_of_the_week: 'monday' })).toBeNull();
    expect(nextBroadcastAt({ day_of_the_week: 'xday', start_time: '10:00' })).toBeNull();
  });

  it('nextTime', () => {
    expect(nextTime({ next: { at: 5 } })).toBe(5);
    expect(nextTime({ next: null, nextAt: 9 })).toBe(9);
    expect(nextTime({ next: null })).toBe(Infinity);
  });
});

describe('cuenta atrás y tiempo relativo', () => {
  const now = 1_000_000_000_000; // ms
  const at = (s: number) => ({ at: now / 1000 + s }) as never;

  it('shortCountdown', () => {
    expect(shortCountdown(at(3 * 86400 + 5), now)).toBe('3d');
    expect(shortCountdown(at(5 * 3600), now)).toBe('5h');
    expect(shortCountdown(at(40 * 60), now)).toBe('40m');
    expect(shortCountdown(at(-100), now)).toBe('1m');
  });
  it('longCountdown', () => {
    expect(longCountdown(at(5 * 86400 + 4 * 3600), now)).toBe('5d 04h');
    expect(longCountdown(at(2 * 3600 + 7 * 60), now)).toBe('2h 07m');
    expect(longCountdown(at(30), now)).toBe('1m');
  });
  it('agoLabel usa las claves de traducción', () => {
    expect(agoLabel(now - 10_000, now)).toBe('ago.moment');
    expect(agoLabel(now - 5 * 60_000, now)).toBe('ago.min:5');
    expect(agoLabel(now - 3 * 3600_000, now)).toBe('ago.hour:3');
    expect(agoLabel(now - 2 * 86400_000, now)).toBe('ago.day:2');
  });
  it('timeAgo', () => {
    const n = 1_000_000_000_000;
    const s = n / 1000;
    expect(timeAgo(0, n)).toBe('');
    expect(timeAgo(s - 30, n)).toBe('30s');
    expect(timeAgo(s - 600, n)).toBe('10m');
    expect(timeAgo(s - 5 * 3600, n)).toBe('5h');
    expect(timeAgo(s - 2 * 86400, n)).toBe('2d');
  });
});

describe('cleanSynopsis', () => {
  it('quita HTML y entidades', () => {
    expect(cleanSynopsis('Hola<br>mundo &amp; <i>más</i>').text).toBe('Hola\nmundo & más');
  });
  it('extrae la fuente', () => {
    expect(cleanSynopsis('Texto. (Source: Crunchyroll)')).toEqual({ text: 'Texto.', source: 'Crunchyroll' });
    expect(cleanSynopsis('Texto. [Source: X]').source).toBe('X');
  });
  it('descarta "Written by MAL Rewrite"', () => {
    expect(cleanSynopsis('Texto. [Written by MAL Rewrite]')).toEqual({ text: 'Texto.', source: '' });
  });
  it('vacío', () => {
    expect(cleanSynopsis('')).toEqual({ text: '', source: '' });
  });
});

describe('fechas', () => {
  it('fmtPartialDate', () => {
    expect(fmtPartialDate('2027', 'en')).toBe('2027');
    expect(fmtPartialDate('2027-01', 'en')).toBe('January 2027');
    expect(fmtPartialDate('2027-01-10', 'en')).toBe('Jan 10, 2027');
    expect(fmtPartialDate('', 'en')).toBe('');
  });
  it('jstToUnix convierte hora de Japón a Unix', () => {
    expect(jstToUnix('2027-01-10', '23:30')).toBe(Date.UTC(2027, 0, 10, 14, 30) / 1000);
    expect(jstToUnix('2027-01', '23:30')).toBeNull();
    expect(jstToUnix('2027-01-10', '')).toBeNull();
  });
});
