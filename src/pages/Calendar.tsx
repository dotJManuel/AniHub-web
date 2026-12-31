import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { MainHeader } from '../components/Header';
import CalEditor from '../components/CalEditor';
import { IconArrowLeft, IconClose, IconEdit } from '../components/Icons';
import { siteName } from '../components/Tile';
import { useAuthStatus, useLang, usePref, useSource, useT, type TFn } from '../hooks';
import {
  addDays,
  applyManual,
  averageImageColor,
  barsOnDay,
  capWeek,
  dayKey,
  diffDays,
  distinctColors,
  episodesOn,
  hashColor,
  inkFor,
  lastDay,
  layoutWeek,
  weekItems,
  monthWeeks,
  nextHit,
  parseDay,
  tuneColor,
  type Bar,
} from '../lib/calendar';
import { fmtDateTime, fmtPartialDate, weekdayTime } from '../lib/format';
import * as service from '../lib/service';
import { useManualDates } from '../lib/useManualDates';
import type { CalEntry, CalKind, ManualCal } from '../types';

const KINDS: CalKind[] = ['air', 'plan', 'season'];
const WEEK_S = 7 * 86_400;
const SIDE_ROWS = 5; // filas visibles en pantallas estrechas antes de "Ver los N" (igual que en styles.css)
const keyOf = (e: CalEntry) => `${e.provider}:${e.id}`;
const COLOR_CACHE = 'calColors';

// Colores por anime: el de la portada (AniList) o, en MAL, el promedio de la portada (guardado en caché).
// Después se separan los tonos parecidos para que cada anime se distinga (distinctColors).
function useColors(entries: CalEntry[] | undefined) {
  const failed = useRef(new Set<string>());
  const [cache, setCache] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(localStorage.getItem(COLOR_CACHE) || '{}');
    } catch {
      return {};
    }
  });
  useEffect(() => {
    const missing = (entries || []).filter((e) => !e.color && e.image && !cache[keyOf(e)] && !failed.current.has(keyOf(e)));
    if (!missing.length) return;
    let alive = true;
    (async () => {
      const found: Record<string, string> = {};
      for (let i = 0; i < missing.length; i += 4) {
        const part = missing.slice(i, i + 4);
        const res = await Promise.all(part.map((e) => averageImageColor(e.image)));
        // Solo se guarda el color real; si la portada falla se usa el de respaldo sin cachearlo.
        part.forEach((e, j) => (res[j] ? (found[keyOf(e)] = res[j]!) : failed.current.add(keyOf(e))));
        if (!alive) return;
      }
      setCache((c) => {
        const next = { ...c, ...found };
        try {
          localStorage.setItem(COLOR_CACHE, JSON.stringify(next));
        } catch {
          /* sin espacio */
        }
        return next;
      });
    })();
    return () => {
      alive = false;
    };
  }, [entries]); // eslint-disable-line react-hooks/exhaustive-deps
  const palette = useMemo(() => {
    const rank = { air: 0, plan: 1, season: 2 } as const;
    const list = [...(entries || [])].sort((a, b) => rank[a.kind] - rank[b.kind] || a.start.localeCompare(b.start) || keyOf(a).localeCompare(keyOf(b)));
    return distinctColors(list.map((e) => ({ key: keyOf(e), color: e.color || cache[keyOf(e)] || hashColor(keyOf(e)), from: e.start, to: lastDay(e) })));
  }, [entries, cache]);
  return (e: CalEntry) => palette[keyOf(e)] || tuneColor(e.color || hashColor(keyOf(e)));
}

// Estilo de barra: en emisión = relleno sólido; estreno exacto = tinte + borde; solo temporada = borde punteado.
function barPaint(kind: CalKind, c: string, contL = false): CSSProperties {
  if (kind === 'air') return { background: c, color: inkFor(c) };
  return {
    background: `${c}2e`,
    color: 'var(--tx)',
    border: `1px ${kind === 'season' ? 'dashed' : 'solid'} ${c}`,
    borderLeftWidth: kind === 'plan' && !contL ? 3 : 1,
  };
}

function barStyle(b: Bar, c: string): CSSProperties {
  const r = `${b.contL ? 0 : 5}px ${b.contR ? 0 : 5}px ${b.contR ? 0 : 5}px ${b.contL ? 0 : 5}px`;
  return { gridColumn: `${b.c0 + 1} / span ${b.c1 - b.c0 + 1}`, gridRow: b.lane + 1, borderRadius: r, ...barPaint(b.entry.kind, c, b.contL) };
}

// Filas de barras visibles por semana; con más, la última fila muestra "+N" por día.
const MAX_LANES = 5;

// "Summer 2027" tal cual; "2027-04" -> "abril de 2027".
const approxText = (a: string, lang: string) => (/^\d{4}-\d{2}$/.test(a) ? fmtPartialDate(a, lang) : a);

function barLabel(t: TFn, lang: string, b: Bar): string {
  const e = b.entry;
  if (e.epLabel) return `${e.title} · ${e.epLabel}${e.epLast ? ` · ${t('cal.final')}` : ''}`;
  let s = e.title;
  if (e.kind === 'season') s = `${e.title} · ${approxText(e.approx, lang)} ${t('info.approx')}`;
  else if (e.kind === 'plan' && !b.contL) s = `${t('cal.premiere')} · ${e.title}`;
  if (!b.contR && e.end) s += ` · ${e.endEstimated ? t('cal.endApprox') : t('cal.final')}`;
  return `${b.contL ? '‹ ' : ''}${s}${b.contR ? ' ›' : ''}`;
}

const hhmm = (unix: number, lang: string) => new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit' }).format(new Date(unix * 1000));

function daysLeft(t: TFn, day: string, today: string): string {
  const n = diffDays(parseDay(day), parseDay(today));
  return n <= 0 ? t('cal.todayLower') : n === 1 ? t('cal.tomorrow') : t('cal.days', { n });
}

// Datos de la ficha (popover) de un anime.
function infoOf(t: TFn, lang: string, e: CalEntry, today: string) {
  const rows: [string, string][] = [];
  const approx = ` ${t('info.approx')}`;
  const manualEps = !!e.manual?.eps.length;
  // Con episodios puestos a mano, el siguiente sale de ellos y no del horario semanal del sitio.
  const next = manualEps ? nextHit(e, Date.now() / 1000) : null;
  const nextRow = () => next && rows.push([t('cal.nextEp'), `${next.ep != null ? `EP ${next.approx ? '~' : ''}${next.ep} · ` : ''}${next.noTime ? fmtPartialDate(dayKey(new Date(next.at * 1000)), lang) : fmtDateTime(next.at, lang)}`]);
  if (e.kind === 'air') {
    rows.push([t('cal.progress'), `EP ${e.progress}${e.episodes ? ` / ${e.episodes}` : ''}`]);
    if (manualEps) nextRow();
    else if (e.slotAt) {
      let at = e.slotAt;
      let k = 0;
      const now = Date.now() / 1000;
      while (at < now) {
        at += WEEK_S;
        k++;
      }
      const ep = e.slotEp != null ? `EP ${e.slotEp + k} · ` : '';
      rows.push([t('cal.nextEp'), `${ep}${fmtDateTime(at, lang)}`]);
      const w = weekdayTime(e.slotAt, lang);
      rows.push([t('info.broadcast'), t('cal.every', w)]);
    }
    rows.push([t('info.started'), fmtPartialDate(e.start, lang) + (e.approx ? approx : '')]);
    if (e.end) rows.push([t('cal.ends'), fmtPartialDate(e.end, lang) + (e.endEstimated ? approx : '')]);
  } else if (e.kind === 'plan') {
    const when = e.premiereAt ? fmtDateTime(e.premiereAt, lang) : fmtPartialDate(e.start, lang);
    rows.push([t('info.premiere'), `${when}${e.premiereExact ? '' : approx} · ${daysLeft(t, e.start, today)}`]);
    nextRow();
    if (e.end) rows.push([t('cal.ends'), fmtPartialDate(e.end, lang) + (e.endEstimated ? approx : '')]);
  } else if (e.undated) {
    rows.push([t('info.premiere'), t('info.tba')]);
    nextRow();
  } else {
    nextRow();
    rows.push([t('info.premiere'), `${approxText(e.approx, lang)} → ${fmtPartialDate(e.start, lang)}${approx}`]);
    rows.push([t('cal.exact'), t('info.tba')]);
  }
  if (e.source) rows.push([t('info.source'), e.source]);
  const fmt = [e.format, e.episodes ? (e.episodes === 1 ? t('cal.episode') : t('cal.episodes', { n: e.episodes })) : '', e.duration ? `${e.duration} min` : '']
    .filter(Boolean)
    .join(' · ');
  return { rows, fmt, status: e.kind === 'air' ? t('cal.stAir') : t('cal.stPlan') };
}

export default function Calendar() {
  const t = useT();
  const { lang } = useLang();
  const status = useAuthStatus();
  const [source, setSource] = useSource();
  const connected = status[source];
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  // "Hoy" se recalcula al volver a la app (en el móvil la PWA puede quedar abierta de un día para otro).
  const [today, setToday] = useState(() => dayKey(new Date()));
  useEffect(() => {
    const refresh = () => document.visibilityState === 'visible' && setToday(dayKey(new Date()));
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, []);

  // Mes y día seleccionados viven en la URL: al volver del detalle se conservan.
  const mParam = params.get('m') || '';
  const dParam = params.get('d') || '';
  const ym = /^\d{4}-\d{2}$/.test(mParam) ? mParam : today.slice(0, 7);
  const sel = /^\d{4}-\d{2}-\d{2}$/.test(dParam) ? dParam : today;
  const [year, month] = [Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1];
  const go = (m: string, d = sel) => setParams({ m, d }, { replace: true });
  const shift = (n: number) => {
    const d = new Date(year, month + n, 1);
    go(dayKey(d).slice(0, 7));
  };

  const [filterPref, setFilterPref] = usePref('calFilters', KINDS.join(','));
  const show = new Set(filterPref.split(',').filter(Boolean) as CalKind[]);
  const toggle = (k: CalKind) => {
    const next = new Set(show);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    setFilterPref(KINDS.filter((x) => next.has(x)).join(','));
  };

  const cal = useQuery({
    queryKey: ['calendar', source],
    queryFn: () => service.getCalendar(source),
    enabled: connected,
    staleTime: 10 * 60_000,
    // La app global desactiva el refetch al enfocar; aquí sí: al volver a la PWA en el móvil los datos
    // pueden llevar horas viejos (se vuelve a pedir solo si pasaron más de staleTime).
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
  const colorOf = useColors(cal.data);
  // Fechas puestas a mano, guardadas en la base de datos por cuenta.
  const dates = useManualDates(source, connected);
  const manual = dates.manual;
  const [editKey, setEditKey] = useState<string | null>(null);
  const editRaw = editKey ? cal.data?.find((e) => keyOf(e) === editKey) : undefined;
  const saveManual = (m: ManualCal | null) => {
    if (editRaw) dates.save(editRaw.id, m);
    setEditKey(null);
  };
  const editBtn = (e: CalEntry) => (
    <button type="button" className="cal-edit" disabled={!dates.ready} onClick={() => setEditKey(keyOf(e))} aria-label={t('cal.editOf', { title: e.title })} title={t('cal.edit')}>
      <IconEdit size={16} />
    </button>
  );
  const entries = useMemo(() => (cal.data || []).map((e) => applyManual(e, manual[e.id])).filter((e) => show.has(e.kind)), [cal.data, filterPref, manual]); // eslint-disable-line react-hooks/exhaustive-deps

  const weeks = useMemo(
    () =>
      monthWeeks(year, month).map((ws) => ({
        ws,
        days: Array.from({ length: 7 }, (_, i) => addDays(ws, i)),
        ...capWeek(layoutWeek(weekItems(entries, ws), ws), MAX_LANES),
      })),
    [year, month, entries],
  );

  // Ficha flotante de un anime (clic en su barra); se cierra con Esc o con un clic fuera.
  // key = anime abierto; day = columna cuyo "+N" se abrió (lista del día). Ambos: ficha abierta desde esa lista.
  const [pop, setPop] = useState<{ week: number; key?: string; day?: number } | null>(null);
  const popRef = useRef<HTMLDivElement>(null);
  useEffect(() => setPop(null), [ym, filterPref, source]);
  useEffect(() => {
    if (!pop) return;
    const onDown = (ev: PointerEvent) => {
      const el = ev.target as HTMLElement;
      if (el.closest('dialog') || popRef.current?.contains(el) || el.closest('.cal-bar, .cal-more')) return;
      setPop(null);
    };
    const onKey = (ev: KeyboardEvent) => ev.key === 'Escape' && setPop(null);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [pop]);

  const fromState = { from: `${location.pathname}?m=${ym}&d=${sel}` };
  const detailTo = (e: CalEntry) => `/detail/${e.provider}/anime/${e.id}`;

  // En móvil la agenda del día queda bajo la cuadrícula (fuera de pantalla): al tocar un día se lleva a la vista.
  const agendaRef = useRef<HTMLElement>(null);
  const scrollAgenda = useRef(false);
  useEffect(() => {
    if (!scrollAgenda.current) return;
    scrollAgenda.current = false;
    agendaRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [sel]);

  const selDate = parseDay(sel);
  const agenda = useMemo(() => {
    const eps = episodesOn(entries, selDate).map((h) => ({
      entry: h.entry,
      time: h.noTime ? t('cal.allDay') : hhmm(h.at, lang),
      meta: `${h.ep != null ? `EP ${h.approx ? '~' : ''}${h.ep}` : 'EP'}${h.last ? ` · ${h.approx || h.entry.endEstimated ? t('cal.lastApprox') : t('cal.lastEp')}` : ''}${h.manual ? ` · ${t('cal.manualTag')}` : ''}`,
    }));
    const starts = entries
      .filter((e) => e.kind !== 'air' && e.start === sel)
      .map((e) => ({
        entry: e,
        time: e.kind === 'season' ? '~' : e.premiereAt ? hhmm(e.premiereAt, lang) : t('cal.allDay'),
        meta: e.kind === 'season' ? `${approxText(e.approx, lang).toUpperCase()} ${t('info.approx').toUpperCase()}` : t('cal.premiere').toUpperCase(),
      }));
    return [...eps, ...starts];
  }, [entries, sel, lang, t]); // eslint-disable-line react-hooks/exhaustive-deps

  const upcoming = useMemo(
    () =>
      entries
        .filter((e) => e.kind !== 'air' && e.start >= today)
        .sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title))
        .slice(0, 12),
    [entries, today],
  );

  // Sin fecha de estreno, o en emisión sin horario: aquí se les puede poner una (en móvil no hay otra vía).
  const noDate = useMemo(
    () => entries.filter((e) => !e.manual?.eps.length && (e.undated || (e.kind === 'air' && !e.slotAt))).sort((a, b) => a.title.localeCompare(b.title)),
    [entries],
  );

  // Una sola lista lateral con pestañas: así la columna no crece más que el calendario.
  const [sideTab, setSideTab] = useState<'up' | 'no'>('up');
  const [allRows, setAllRows] = useState(false);
  const tab = noDate.length ? sideTab : 'up';
  const side = tab === 'up' ? upcoming : noDate;
  const pickTab = (k: 'up' | 'no') => {
    setSideTab(k);
    setAllRows(false);
  };

  const monthTitle = new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric' }).format(new Date(year, month, 1));
  const dow = Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(lang, { weekday: 'short' }).format(addDays(new Date(2024, 0, 1), i)).replace('.', '').toUpperCase(),
  );
  const shortMon = (d: Date) => new Intl.DateTimeFormat(lang, { month: 'short' }).format(d).replace('.', '').toUpperCase();

  const popEntry = pop ? entries.find((e) => keyOf(e) === pop.key) : null;
  const popInfo = popEntry ? infoOf(t, lang, popEntry, today) : null;

  return (
    <>
      <MainHeader source={source} onSource={setSource} />
      <main className="container page has-nav cal">
        <section className="cal-top">
          <h1 className="cal-month">{monthTitle.charAt(0).toUpperCase() + monthTitle.slice(1)}</h1>
          <div className="cal-nav">
            <button className="ibtn sm bd" onClick={() => shift(-1)} aria-label={t('cal.prev')} title={t('cal.prev')}>
              <IconArrowLeft size={16} />
            </button>
            <button className="btn" onClick={() => go(today.slice(0, 7), today)}>
              {t('cal.today')}
            </button>
            <button className="ibtn sm bd" onClick={() => shift(1)} aria-label={t('cal.next')} title={t('cal.next')}>
              <IconArrowLeft size={16} style={{ transform: 'scaleX(-1)' }} />
            </button>
          </div>
          <span className="grow" />
          <div className="chips wrap" role="group" aria-label={t('cal.filters')}>
            {KINDS.map((k) => (
              <button key={k} className={`chip cal-chip${show.has(k) ? ' on' : ''}`} aria-pressed={show.has(k)} onClick={() => toggle(k)}>
                <span className={`cal-sw ${k}`} aria-hidden="true" />
                {t(k === 'air' ? 'cal.fAir' : k === 'plan' ? 'cal.fPlan' : 'cal.fSeason')}
              </button>
            ))}
          </div>
        </section>

        {!connected ? (
          <div className="banner">
            <p>{t('home.notConnected', { site: siteName(source) })}</p>
            <Link to="/settings" className="btn pri">
              {t('home.connectSite', { site: siteName(source) })}
            </Link>
          </div>
        ) : (
          <div className="cal-body">
            <section className="cal-grid" aria-label={monthTitle} aria-busy={cal.isPending}>
              <div className="cal-dow">
                {dow.map((d) => (
                  <div key={d}>{d}</div>
                ))}
              </div>
              {weeks.map((w, wi) => (
                <div
                  key={dayKey(w.ws)}
                  className={`cal-week${pop?.week === wi ? ' has-pop' : ''}`}
                  style={{ '--lanes': w.lanes } as CSSProperties}
                  data-more={w.more.some(Boolean) || undefined}
                >
                  <div className="cal-days">
                    {w.days.map((d) => {
                      const k = dayKey(d);
                      const eps = episodesOn(entries, d);
                      return (
                        <button
                          key={k}
                          className={`cal-day${k === sel ? ' sel' : ''}${d.getMonth() !== month ? ' out' : ''}`}
                          onClick={() => {
                            setPop(null);
                            scrollAgenda.current = k !== sel && window.matchMedia('(max-width: 640px)').matches;
                            go(ym, k);
                          }}
                          aria-pressed={k === sel}
                          aria-label={`${new Intl.DateTimeFormat(lang, { dateStyle: 'full' }).format(d)}${eps.length ? ` · ${eps.length} EP` : ''}`}
                        >
                          <span className={`cal-num${k === today ? ' today' : ''}`}>{d.getDate()}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="cal-bars">
                    {w.bars.map((b) => {
                      const label = barLabel(t, lang, b);
                      const k = keyOf(b.entry);
                      const on = pop?.key === k && pop.week === wi && pop.day == null;
                      return (
                        <button
                          key={`${k}-${b.c0}-${b.entry.epLabel || ''}`}
                          className={`cal-bar${on ? ' on' : ''}`}
                          style={barStyle(b, colorOf(b.entry))}
                          title={label}
                          aria-expanded={on}
                          onClick={() => setPop(on ? null : { key: k, week: wi })}
                        >
                          <span className="cal-full">{label}</span>
                          <span className="cal-short">{b.entry.title}</span>
                        </button>
                      );
                    })}
                    {w.more.map((n, c) => {
                      if (!n) return null;
                      const open = pop?.week === wi && pop.day === c;
                      return (
                        <button
                          key={`more-${c}`}
                          className={`cal-more${open ? ' on' : ''}`}
                          style={{ gridColumn: c + 1, gridRow: w.lanes }}
                          aria-expanded={open}
                          aria-label={t('cal.moreAria', { n })}
                          onClick={() => setPop(open ? null : { week: wi, day: c })}
                        >
                          <span className="cal-full">{t('cal.more', { n })}</span>
                          <span className="cal-short">+{n}</span>
                        </button>
                      );
                    })}
                  </div>
                  {pop?.week === wi && (() => {
                    // Ancla: la barra abierta, o la celda "+N" del día cuando se abrió desde su lista.
                    const b = pop.day != null ? { c0: pop.day, c1: pop.day, lane: w.lanes - 1 } : w.bars.find((x) => keyOf(x.entry) === pop.key);
                    if (!b) return null;
                    const below = wi < weeks.length - 2;
                    const style: CSSProperties = {
                      ...(b.c0 <= 3 ? { left: `calc(${b.c0} / 7 * 100% + 6px)` } : { right: `calc(${6 - b.c1} / 7 * 100% + 6px)` }),
                      ...(below ? { top: 34 + (b.lane + 1) * 25 + 2 } : { bottom: `calc(100% - ${34 + b.lane * 25 - 6}px)` }),
                    };
                    if (!popEntry || !popInfo) {
                      if (pop.day == null) return null;
                      const d = w.days[pop.day];
                      return (
                        <div className="cal-pop cal-pop-day" role="dialog" aria-label={new Intl.DateTimeFormat(lang, { dateStyle: 'full' }).format(d)} ref={popRef} style={style}>
                          <div className="cal-pop-dayhead">
                            <span className="mono">{dow[pop.day]}</span>
                            <b>{d.getDate()}</b>
                            <span className="grow" />
                            <button className="ibtn sm" onClick={() => setPop(null)} aria-label={t('cal.close')}>
                              <IconClose size={14} />
                            </button>
                          </div>
                          <div className="cal-pop-list">
                            {barsOnDay(w.all, pop.day).map((x) => (
                              <button
                                key={`${keyOf(x.entry)}-${x.entry.epLabel || ''}`}
                                className="cal-bar"
                                style={{ ...barPaint(x.entry.kind, colorOf(x.entry)), borderRadius: 5 }}
                                title={x.entry.title}
                                onClick={() =>
                                  // En móvil la lista sale como hoja inferior y no hay ficha flotante: se abre el detalle.
                                  window.matchMedia('(max-width: 640px)').matches
                                    ? navigate(detailTo(x.entry), { state: fromState })
                                    : setPop({ ...pop, key: keyOf(x.entry) })
                                }
                              >
                                {x.entry.title}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    }
                    const c = colorOf(popEntry);
                    return (
                      <div className="cal-pop" role="dialog" aria-label={popEntry.title} ref={popRef} style={style}>
                        <div className="cal-pop-head">
                          {pop.day != null && (
                            <button className="ibtn sm cal-pop-back" onClick={() => setPop({ week: wi, day: pop.day })} aria-label={t('cal.backDay')} title={t('cal.backDay')}>
                              <IconArrowLeft size={14} />
                            </button>
                          )}
                          {popEntry.image ? (
                            <img className="cal-cover" src={popEntry.image} alt="" loading="lazy" style={{ background: c }} />
                          ) : (
                            <span className="cal-cover" style={{ background: c }} />
                          )}
                          <div className="cal-pop-main">
                            <div className="cal-pop-title">{popEntry.title}</div>
                            <div className={`mono cal-pop-st ${popEntry.kind === 'air' ? 'air' : 'plan'}`}>{popInfo.status}</div>
                            {popInfo.fmt && <div className="mono cal-pop-fmt">{popInfo.fmt}</div>}
                          </div>
                          <button className="ibtn sm" onClick={() => setPop(null)} aria-label={t('cal.close')}>
                            <IconClose size={14} />
                          </button>
                        </div>
                        <dl className="cal-pop-rows">
                          {popInfo.rows.map(([k, v]) => (
                            <div key={k}>
                              <dt>{k}</dt>
                              <dd>{v}</dd>
                            </div>
                          ))}
                        </dl>
                        <button type="button" className="btn cal-pop-btn" disabled={!dates.ready} onClick={() => setEditKey(keyOf(popEntry))}>
                          {t('cal.edit')}
                        </button>
                        <Link className="btn pri cal-pop-btn" to={detailTo(popEntry)} state={fromState}>
                          {t('cal.viewDetail')}
                        </Link>
                      </div>
                    );
                  })()}
                </div>
              ))}
            </section>

            <aside className="cal-side">
              <div className="cal-side-in">
              {dates.failed && (
                <div className="cal-card" role="status">
                  <p className="muted">{t('cal.syncFail')}</p>
                  <button type="button" className="btn sm" onClick={dates.retry}>
                    {t('cal.syncRetry')}
                  </button>
                </div>
              )}
              <section className="cal-card cal-agenda" ref={agendaRef}>
                <span className="lbl mono">// {t('cal.selDay')}</span>
                <h2>{new Intl.DateTimeFormat(lang, { weekday: 'long', day: 'numeric', month: 'long' }).format(selDate)}</h2>
                {cal.isPending ? (
                  <p className="muted">{t('cal.loading')}</p>
                ) : agenda.length ? (
                  <div className="cal-list">
                    {agenda.map((a) => (
                      <div key={keyOf(a.entry) + a.meta} className="cal-rowwrap">
                      <Link className="cal-row" to={detailTo(a.entry)} state={fromState}>
                        <span className="cal-stripe" style={{ background: colorOf(a.entry) }} />
                        <span className="cal-row-main">
                          <span className="cal-row-title">{a.entry.title}</span>
                          <span className="mono cal-row-meta">{a.meta}</span>
                        </span>
                        <span className="mono cal-row-time">{a.time}</span>
                      </Link>
                      {editBtn(a.entry)}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="muted">{t('cal.noDay')}</p>
                )}
                <p className="muted small">{t('cal.localTime')}</p>
              </section>

              <section className="cal-card cal-lists" aria-label={t(tab === 'no' ? 'cal.noDate' : 'cal.upcoming')}>
                {noDate.length > 0 ? (
                  <div className="segmented sans flat" role="group">
                    {(['up', 'no'] as const).map((k) => (
                      <button key={k} type="button" className={`seg${tab === k ? ' on' : ''}`} aria-pressed={tab === k} onClick={() => pickTab(k)}>
                        {t(k === 'up' ? 'cal.tabUp' : 'cal.tabNo')} <span className="mono">{k === 'up' ? upcoming.length : noDate.length}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <span className="lbl mono">// {t('cal.upcoming')}</span>
                )}
                {side.length ? (
                  <div key={tab} className={`cal-list${allRows ? ' all' : ''}`}>
                    {side.map((e) => {
                      const d = tab === 'up' ? parseDay(e.start) : null;
                      return (
                        <div key={keyOf(e)} className="cal-rowwrap">
                          <Link className="cal-row up" to={detailTo(e)} state={fromState}>
                            <span className="cal-stripe" style={{ background: colorOf(e) }} />
                            {d && (
                              <span className="cal-date">
                                <b>{d.getDate()}</b>
                                <span className="mono">
                                  {shortMon(d)} {String(d.getFullYear()).slice(2)}
                                </span>
                              </span>
                            )}
                            <span className="cal-row-main">
                              <span className="cal-row-title">{e.title}</span>
                              {d && (
                                <span className={`mono cal-row-meta ${e.kind}`}>
                                  {e.kind === 'season'
                                    ? t(/^\d{4}-\d{2}$/.test(e.approx) ? 'cal.monthStart' : 'cal.seasonStart', { s: approxText(e.approx, lang).toUpperCase() })
                                    : e.manual?.start
                                      ? t('cal.manual')
                                      : e.premiereExact
                                        ? t('cal.exact')
                                        : t('cal.estimated')}
                                </span>
                              )}
                            </span>
                          </Link>
                          {editBtn(e)}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  !cal.isPending && <p className="muted">{t('cal.noUpcoming')}</p>
                )}
                {side.length > SIDE_ROWS && (
                  <button type="button" className="btn cal-all" onClick={() => setAllRows(!allRows)}>
                    {allRows ? t('cal.showLess') : t('cal.showAll', { n: side.length })}
                  </button>
                )}
              </section>
              </div>
            </aside>
            {cal.isError && (
              <div className="banner err">
                <p>{(cal.error as Error).message}</p>
              </div>
            )}
          </div>
        )}
      </main>
      {editRaw && editKey && (
        <CalEditor key={editKey} entry={editRaw} value={manual[editRaw.id]} onSave={saveManual} onClose={() => setEditKey(null)} />
      )}
    </>
  );
}
