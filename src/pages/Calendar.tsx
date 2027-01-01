import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MainHeader } from '../components/Header';
import BreakEditor from '../components/BreakEditor';
import CalEditor from '../components/CalEditor';
import ListMenu, { type ListOption } from '../components/ListMenu';
import PaceEditor from '../components/PaceEditor';
import { IconArrowLeft, IconCalendar, IconCheck, IconPlus, IconClose, IconEdit, IconPlay } from '../components/Icons';
import { siteName } from '../components/Tile';
import { useAuthStatus, useLang, usePref, useSource, useT, useToast, type TFn } from '../hooks';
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
import { breakDraft, entryOnBreak, resumed, setBreaks, withBreak, type OnBreak } from '../lib/breaks';
import { fmtDateTime, fmtPartialDate, weekdayTime } from '../lib/format';
import { airedOf, epState, lateList, type LateEntry } from '../lib/late';
import { epRange, nextSlot, paceAfterSeen, paceItems, paceSlots, type PaceEntry } from '../lib/pace';
import * as service from '../lib/service';
import { useManualDates } from '../lib/useManualDates';
import type { AirBreak, CalEntry, CalKind, ManualCal, PacePlan } from '../types';

const KINDS: CalKind[] = ['air', 'plan', 'season'];
const WEEK_S = 7 * 86_400;
const BACK = '#93c5fd'; // día en que un anime vuelve de una pausa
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
    const rank = { air: 0, pace: 1, plan: 2, season: 3 } as const;
    const list = [...(entries || [])].sort((a, b) => rank[a.kind] - rank[b.kind] || a.start.localeCompare(b.start) || keyOf(a).localeCompare(keyOf(b)));
    return distinctColors(list.map((e) => ({ key: keyOf(e), color: e.color || cache[keyOf(e)] || hashColor(keyOf(e)), from: e.start, to: lastDay(e) })));
  }, [entries, cache]);
  return (e: CalEntry) => palette[keyOf(e)] || tuneColor(e.color || hashColor(keyOf(e)));
}

// Estilo de barra: en emisión = relleno sólido; a mi ritmo = rayas; estreno exacto = tinte + borde; solo temporada = borde punteado.
function barPaint(kind: CalKind, c: string, contL = false): CSSProperties {
  if (kind === 'air') return { background: c, color: inkFor(c) };
  if (kind === 'pace') return { background: `repeating-linear-gradient(135deg, ${c}59 0 6px, ${c}33 6px 12px)`, color: 'var(--tx)' };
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
  if (e.epBack) return `${t('brk.bar')} · ${e.title}${e.epLabel === 'EP' ? '' : ` · ${e.epLabel}`}`;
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

const leftText = (t: TFn, n: number) => t(n === 1 ? 'late.left1' : 'late.left', { n });

// Datos de la ficha (popover) de un anime.
function infoOf(t: TFn, lang: string, e: CalEntry, today: string, pace?: PaceEntry, rest?: OnBreak | null) {
  const rows: [string, string][] = [];
  const approx = ` ${t('info.approx')}`;
  const manualEps = !!e.manual?.eps.length;
  // Con episodios puestos a mano o pausas, el siguiente sale de ellos y no del horario semanal del sitio.
  const next = manualEps || e.breaks ? nextHit(e, Date.now() / 1000) : null;
  const nextRow = () => next && rows.push([t('cal.nextEp'), `${next.ep != null ? `EP ${next.approx ? '~' : ''}${next.ep} · ` : ''}${next.noTime ? fmtPartialDate(dayKey(new Date(next.at * 1000)), lang) : fmtDateTime(next.at, lang)}`]);
  if (pace) {
    rows.push([t('cal.progress'), `EP ${e.progress}${e.episodes ? ` / ${e.episodes}` : ''}`]);
    const s = nextSlot(pace.slots, e.progress);
    if (s) rows.push([t('cal.nextEp'), `${epRange({ from: Math.max(s.from, e.progress + 1), to: s.to })} · ${fmtPartialDate(s.day, lang)}${pace.plan.time ? ` · ${pace.plan.time}` : ''}`]);
    const end = e.episodes ? pace.slots[pace.slots.length - 1] : undefined;
    if (end) rows.push([t('cal.ends'), fmtPartialDate(end.day, lang) + approx]);
  } else if (e.kind === 'air') {
    rows.push([t('cal.progress'), `EP ${e.progress}${e.episodes ? ` / ${e.episodes}` : ''}`]);
    const aired = airedOf(e, Date.now() / 1000);
    const left = aired ? aired.ep - e.progress : 0;
    rows.push([t('late.aired'), aired ? `${aired.approx ? '~' : ''}${aired.ep}${left > 0 ? ` · ${leftText(t, left).toLowerCase()}` : ''}` : t('late.noData').toLowerCase()]);
    if (rest) rows.push([t('brk.date'), rest.to ? fmtPartialDate(rest.to, lang) : t('brk.tba')]);
    if (manualEps || e.breaks) nextRow();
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
  return { rows, fmt, status: pace ? t('pace.status') : rest ? t('brk.status') : e.kind === 'air' ? t('cal.stAir') : t('cal.stPlan') };
}

const SIDE_TABS = ['late', 'pace', 'break', 'up', 'no'] as const;
type SideTab = (typeof SIDE_TABS)[number];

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
  // Fechas puestas a mano, guardadas en la base de datos por cuenta.
  const dates = useManualDates(source, connected);
  const manual = dates.manual;

  // "Mi ritmo": terminados con un ritmo puesto; el resto (`options`) solo sale al añadir.
  const [paceOn, setPaceOn] = usePref('calPace', '1');
  const pace = useMemo<PaceEntry[]>(
    () =>
      (cal.data || [])
        .filter((e) => e.kind === 'pace' && manual[e.id]?.plan)
        .map((entry) => ({ entry, plan: manual[entry.id].plan!, slots: paceSlots(manual[entry.id].plan!, entry.progress, entry.episodes, today) }))
        .sort((a, b) => (nextSlot(a.slots, a.entry.progress)?.day ?? '9').localeCompare(nextSlot(b.slots, b.entry.progress)?.day ?? '9') || a.entry.title.localeCompare(b.entry.title)),
    [cal.data, manual, today],
  );
  const paceShown = useMemo(() => (paceOn === '1' ? pace : []), [pace, paceOn]);
  const options = useMemo(
    () =>
      (cal.data || [])
        .filter((e) => e.kind === 'pace' && !manual[e.id]?.plan)
        .sort((a, b) => Number(a.listStatus === 'PLANNING') - Number(b.listStatus === 'PLANNING') || a.title.localeCompare(b.title)),
    [cal.data, manual],
  );
  // "Atrasados": emitidos sin ver, con los datos del sitio elegido (no depende de los filtros).
  const now = Math.floor(Date.now() / 60_000) * 60;
  const late = useMemo<LateEntry[]>(
    () => lateList((cal.data || []).map((e) => (e.kind === 'pace' ? e : applyManual(e, manual[e.id], now))), now, (e) => !!manual[e.id]?.plan),
    [cal.data, manual, now],
  );
  const lateDone = useMemo(() => late.filter((x) => x.entry.kind === 'pace').map((x) => x.entry), [late]);
  // Solo lo que puede verse: sacar el color de cientos de portadas sin usar sería muy lento en MAL.
  const colored = useMemo(
    () => cal.data && [...cal.data.filter((e) => e.kind !== 'pace'), ...lateDone, ...pace.map((p) => ({ ...p.entry, start: today, end: p.slots[p.slots.length - 1]?.day ?? today }))],
    [cal.data, pace, lateDone, today],
  );
  const colorOf = useColors(colored);
  const [paceEdit, setPaceEdit] = useState<PaceEntry | { day?: string } | null>(null);
  const editing = paceEdit && 'entry' in paceEdit ? paceEdit : undefined;
  const savePace = (e: CalEntry, plan: PacePlan | null) => {
    const { plan: _old, ...rest } = manual[e.id] || {};
    dates.save(e.id, plan ? { ...rest, plan } : Object.keys(rest).length ? rest : null);
    if (paceEdit && !editing) setPaceOn('1'); // que se vea lo recién añadido
    setPaceEdit(null);
  };
  const toast = useToast();
  const queryClient = useQueryClient();
  // Sube el progreso real a la lista del sitio; al verlo todo pasa a completado y deja el calendario.
  const seen = useMutation({
    mutationFn: async (p: { entry: CalEntry; plan?: PacePlan }) => {
      const { entry: e } = p;
      const r = await service.setProgress(e.provider, 'anime', e.id, e.progress + 1, e.episodes || 0, e.listStatus === 'REPEATING');
      return { ...r, p };
    },
    onSuccess: ({ progress, status: st, p }) => {
      const { entry: e, plan } = p;
      const done = st === 'COMPLETED';
      if (plan) {
        const next = done ? null : paceAfterSeen(plan, e.progress, e.episodes, today);
        if (next !== plan) savePace(e, next);
      }
      queryClient.setQueryData<CalEntry[]>(['calendar', e.provider], (old) =>
        old?.flatMap((x) => (x.id !== e.id ? [x] : done ? [] : [{ ...x, progress, listStatus: st }])),
      );
      queryClient.invalidateQueries({ queryKey: ['list', e.provider] });
      queryClient.invalidateQueries({ queryKey: ['detail', e.provider, 'anime', e.id] });
      toast(done ? t('pace.finished', { title: e.title }) : t('home.saved', { site: siteName(e.provider), n: progress }));
    },
    onError: (e: Error) => toast(t('home.notSaved', { msg: e.message }), true),
  });
  const seenBtn = (p: { entry: CalEntry; plan?: PacePlan }) => (
    <button
      type="button"
      className="pace-seen"
      disabled={seen.isPending || (!!p.plan && !dates.ready)}
      onClick={() => seen.mutate(p)}
      aria-label={t('pace.seenAria', { n: p.entry.progress + 1, title: p.entry.title })}
      title={t('pace.seen')}
    >
      <IconCheck size={16} strokeWidth={2.6} />
    </button>
  );
  const paceBtn = (p: PaceEntry) => (
    <button type="button" className="cal-edit" disabled={!dates.ready} onClick={() => setPaceEdit(p)} aria-label={t('pace.editOf', { title: p.entry.title })} title={t('pace.edit')}>
      <IconEdit size={16} />
    </button>
  );

  const [editKey, setEditKey] = useState<string | null>(null);
  const editRaw = editKey ? cal.data?.find((e) => keyOf(e) === editKey) : undefined;
  const saveManual = (m: ManualCal | null) => {
    // El editor solo cambia fechas: las pausas se conservan.
    if (editRaw) dates.save(editRaw.id, setBreaks(m || undefined, manual[editRaw.id]?.breaks || []));
    setEditKey(null);
  };
  // Pausas de la emisión. `restOf` dice si está parado hoy.
  const restOf = (e: CalEntry) => entryOnBreak(e, manual[e.id]?.breaks, now);
  const [breakKey, setBreakKey] = useState<string | null>(null);
  const breakRaw = breakKey ? cal.data?.find((e) => keyOf(e) === breakKey) : undefined;
  const saveBreak = (e: CalEntry, list: AirBreak[], msg: 'brk.paused' | 'brk.resumed') => {
    dates.save(e.id, setBreaks(manual[e.id], list));
    setBreakKey(null);
    toast(t(msg, { title: e.title }));
  };
  const resumeBtn = (e: CalEntry) => {
    const mine = restOf(e)?.mine;
    return (
      mine && (
        <button type="button" className="cal-edit brk-play" disabled={!dates.ready} onClick={() => saveBreak(e, resumed(manual[e.id]?.breaks, mine), 'brk.resumed')} aria-label={t('brk.resumeOf', { title: e.title })} title={t('brk.resume')}>
          <IconPlay size={18} />
        </button>
      )
    );
  };
  const editBtn = (e: CalEntry, as: 'dates' | 'date' | 'break' = 'dates') => (
    <button
      type="button"
      className={`cal-edit${as === 'date' ? ' hot' : ''}`}
      disabled={!dates.ready}
      onClick={() => (as === 'break' ? setBreakKey(keyOf(e)) : setEditKey(keyOf(e)))}
      aria-label={t(as === 'break' ? 'brk.editOf' : 'cal.editOf', { title: e.title })}
      title={t(as === 'break' ? 'brk.edit' : as === 'date' ? 'cal.setDate' : 'cal.edit')}
    >
      {as === 'date' ? <IconCalendar size={18} /> : <IconEdit size={16} />}
    </button>
  );
  const entries = useMemo(() => (cal.data || []).filter((e) => e.kind !== 'pace').map((e) => applyManual(e, manual[e.id])).filter((e) => show.has(e.kind)), [cal.data, filterPref, manual, today]); // eslint-disable-line react-hooks/exhaustive-deps

  // Visto / emitido sin ver. MyAnimeList no numera los episodios: se usa el estimado de ese día.
  const stateOn = (e: CalEntry | undefined, ep: number | null | undefined, day: string) => {
    if (e?.kind !== 'air' || day > today) return '';
    const n = ep ?? (e.provider === 'mal' ? airedOf(e, addDays(parseDay(day), 1).getTime() / 1000 - 1)?.ep : null);
    return epState(n, e.progress, airedOf(e, now));
  };
  const stateText = (st: string) => (st === 'late' ? ` · ${t('late.tag')}` : st === 'seen' ? ` · ${t('pace.done')}` : '');

  const weeks = useMemo(
    () =>
      monthWeeks(year, month).map((ws) => ({
        ws,
        days: Array.from({ length: 7 }, (_, i) => addDays(ws, i)),
        ...capWeek(layoutWeek([...weekItems(entries, ws), ...paceItems(paceShown, ws)], ws), MAX_LANES),
      })),
    [year, month, entries, paceShown],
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

  // Agregar un anime que empiece el día elegido (de hoy en adelante).
  const canAdd = sel >= today && dates.ready && options.length > 0;
  const addLabel = t('pace.addOn', { d: new Intl.DateTimeFormat(lang, { weekday: 'long', day: 'numeric', month: 'long' }).format(parseDay(sel)) });

  // Columna lateral: el día elegido o una de las listas (se elige en un menú), una a la vez para que tenga toda la altura.
  // Al volver de un detalle se conserva la lista (`l`). Lista al entrar: atrasados si los hay; si no, mi ritmo.
  const listParam = params.get('l') as SideTab | null;
  const [view, setView] = useState<'day' | 'list'>(listParam && SIDE_TABS.includes(listParam) ? 'list' : 'day');
  const [picked, setPicked] = useState<{ source: string; tab: SideTab } | null>(view === 'list' ? { source, tab: listParam! } : null);
  const sideTab = picked?.source === source ? picked.tab : 'late';

  const fromState = { from: `${location.pathname}?m=${ym}&d=${sel}${view === 'list' ? `&l=${sideTab}` : ''}` };
  const detailTo = (e: CalEntry) => `/detail/${e.provider}/anime/${e.id}`;

  // En móvil la agenda del día queda bajo la cuadrícula (fuera de pantalla): al tocar un día se lleva a la vista.
  const agendaRef = useRef<HTMLElement>(null);
  const scrollAgenda = useRef(false);
  useEffect(() => {
    if (!scrollAgenda.current) return;
    scrollAgenda.current = false;
    agendaRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [sel, view]);

  const selDate = parseDay(sel);
  const dayFull = new Intl.DateTimeFormat(lang, { weekday: 'long', day: 'numeric', month: 'long' }).format(selDate);
  const dayShort = new Intl.DateTimeFormat(lang, { weekday: 'short', day: 'numeric', month: 'short' }).format(selDate);
  const agenda = useMemo(() => {
    const eps = episodesOn(entries, selDate).map((h) => ({
      entry: h.entry,
      pace: undefined as PaceEntry | undefined,
      at: h.noTime ? '' : hhmm(h.at, 'en-GB'),
      time: h.noTime ? '' : hhmm(h.at, lang),
      meta: `${h.back ? `${t('brk.bar').toUpperCase()} · ` : ''}${h.ep != null ? `EP ${h.approx ? '~' : ''}${h.ep}` : 'EP'}${h.last ? ` · ${h.approx || h.entry.endEstimated ? t('cal.lastApprox') : t('cal.lastEp')}` : ''}${h.manual ? ` · ${t('cal.manualTag')}` : ''}${stateText(stateOn(h.entry, h.ep, sel))}`,
    }));
    const starts = entries
      .filter((e) => e.kind !== 'air' && e.start === sel)
      .map((e) => ({
        entry: e,
        pace: undefined,
        at: '',
        time: e.kind !== 'season' && e.premiereAt ? hhmm(e.premiereAt, lang) : '',
        meta: e.kind === 'season' ? `${approxText(e.approx, lang)} · ${t('cal.noUpDay')}` : t('cal.premiere').toUpperCase(),
      }));
    const mine = paceShown.flatMap((p) =>
      p.slots
        .filter((s) => s.day === sel)
        .map((s) => {
          const left = p.entry.progress < s.to;
          const many = s.to > s.from && p.entry.progress >= s.from;
          return {
            entry: p.entry,
            pace: left ? p : undefined,
            at: p.plan.time || '',
            time: p.plan.time ? hhmm(new Date(`${s.day}T${p.plan.time}`).getTime() / 1000, lang) : '',
            meta: `${epRange(s)} · ${!left ? t('pace.done') : many ? `${p.entry.progress - s.from + 1}/${s.to - s.from + 1}` : t('pace.tab').toUpperCase()}`,
          };
        }),
    );
    const timed = [...eps, ...mine];
    // Con hora primero, en orden; lo demás mantiene el suyo.
    return [...timed.filter((x) => x.at).sort((a, b) => a.at.localeCompare(b.at)), ...timed.filter((x) => !x.at), ...starts];
  }, [entries, paceShown, sel, lang, t, now]); // eslint-disable-line react-hooks/exhaustive-deps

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
    () => entries.filter((e) => !e.manual?.eps.length && (e.undated || (e.kind === 'air' && !e.slotAt && !restOf(e)))).sort((a, b) => a.title.localeCompare(b.title)),
    [entries, now], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const resting = useMemo(
    () =>
      (cal.data || [])
        .filter((e) => restOf(e))
        .sort((a, b) => (restOf(a)!.to || '9999').localeCompare(restOf(b)!.to || '9999') || a.title.localeCompare(b.title)),
    [cal.data, manual, now], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const lateCount = late.filter((x) => x.left).length;
  useEffect(() => {
    if (cal.data && picked?.source !== source) setPicked({ source, tab: lateCount ? 'late' : 'pace' });
  }, [cal.data, source, picked, lateCount]);
  const [allRows, setAllRows] = useState(false);
  const tab = sideTab === 'no' && !noDate.length ? 'up' : sideTab;
  const tabs: ListOption<SideTab>[] = [
    { id: 'late', label: t('late.tab'), hint: t('cal.hintLate'), count: lateCount },
    { id: 'pace', label: t('pace.tab'), hint: t('cal.hintPace'), count: pace.length },
    { id: 'break', label: t('brk.tab'), hint: t('cal.hintBreak'), count: resting.length },
    { id: 'up', label: t('cal.tabUp'), hint: t('cal.hintUp'), count: upcoming.length },
    ...(noDate.length ? [{ id: 'no' as SideTab, label: t('cal.tabNo'), hint: t('cal.hintNo'), count: noDate.length }] : []),
  ];
  const side = tab === 'up' ? upcoming : tab === 'late' ? late.map((x) => x.entry) : tab === 'no' ? noDate : tab === 'break' ? resting : pace.map((p) => p.entry);
  const pickTab = (k: SideTab) => {
    setPicked({ source, tab: k });
    setView('list');
    setAllRows(false);
  };

  const thumb = (e: CalEntry) =>
    e.image ? <img className="cal-thumb" src={e.image} alt="" loading="lazy" style={{ background: colorOf(e) }} /> : <span className="cal-thumb" style={{ background: colorOf(e) }} />;

  const paceMeta = (p: PaceEntry) => {
    const s = nextSlot(p.slots, p.entry.progress);
    const ep = `EP ${p.entry.progress + 1}${p.entry.episodes ? `/${p.entry.episodes}` : ''}`;
    if (p.plan.paused) return `${ep} · ${t('pace.paused')}`;
    return `${ep} · ${s ? (s.day <= today ? t('cal.today') : new Intl.DateTimeFormat(lang, { weekday: 'short', day: 'numeric', month: 'short' }).format(parseDay(s.day))).toUpperCase() : t('pace.atWill')}`;
  };

  // El episodio que toca (el que marca el botón) y cuántos faltan; `~` si es una estimación.
  const lateMeta = ({ entry: e, aired, left }: LateEntry) =>
    aired ? `EP ${e.progress + 1} · ${aired.approx ? '~' : ''}${leftText(t, left).toLowerCase()}${restOf(e) ? ` · ${t('brk.tag')}` : ''}` : t('late.noData').toLowerCase();
  const dayMon = (k: string) => new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', ...(k.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}) }).format(parseDay(k));
  const breakMeta = (e: CalEntry) => {
    const r = restOf(e)!;
    return `${r.to ? t('brk.back', { d: dayMon(r.to) }) : t('brk.noBack')}${r.to && r.ep ? ` · EP ${r.ep}` : ''}`;
  };
  // Estrenos agrupados por mes: el mes va en el encabezado y la fila solo dice el día, si se conoce.
  const upGroup = (e: CalEntry) => e.start.slice(0, 7);
  const upMeta = (e: CalEntry) =>
    e.kind === 'season'
      ? `${/^\d{4}-\d{2}$/.test(e.approx) ? '' : `${approxText(e.approx, lang)} · `}${t('cal.noUpDay')}`
      : `${new Intl.DateTimeFormat(lang, { weekday: 'short', day: 'numeric' }).format(parseDay(e.start))}${e.manual?.start ? ` · ${t('cal.manual').toLowerCase()}` : e.premiereExact ? '' : ` ${t('info.approx')}`}`;

  const monthTitle = new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric' }).format(new Date(year, month, 1));
  const dow = Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(lang, { weekday: 'short' }).format(addDays(new Date(2024, 0, 1), i)).replace('.', '').toUpperCase(),
  );

  const popPace = pop ? paceShown.find((p) => keyOf(p.entry) === pop.key) : undefined;
  const popEntry = pop ? (popPace?.entry ?? entries.find((e) => keyOf(e) === pop.key)) : null;
  const popInfo = popEntry ? infoOf(t, lang, popEntry, today, popPace, popPace ? null : restOf(popEntry)) : null;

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
            <button className="btn" onClick={() => (setView('day'), go(today.slice(0, 7), today))}>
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
            {pace.length > 0 && (
              <button className={`chip cal-chip${paceOn === '1' ? ' on' : ''}`} aria-pressed={paceOn === '1'} onClick={() => setPaceOn(paceOn === '1' ? '0' : '1')}>
                <span className="cal-sw pace" aria-hidden="true" />
                {t('cal.fPace')}
              </button>
            )}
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
                      const eps = [...episodesOn(entries, d), ...paceShown.flatMap((p) => p.slots.filter((s) => s.day === k).flatMap((s) => Array(s.to - s.from + 1).fill(0)))];
                      return (
                        <button
                          key={k}
                          className={`cal-day${k === sel ? ' sel' : ''}${d.getMonth() !== month ? ' out' : ''}`}
                          onClick={() => {
                            setPop(null);
                            scrollAgenda.current = (k !== sel || view === 'list') && window.matchMedia('(max-width: 640px)').matches;
                            setView('day');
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
                      const st = b.entry.epLabel ? stateOn(entries.find((e) => keyOf(e) === k), b.entry.ep, b.entry.start) : '';
                      return (
                        <button
                          key={`${k}-${b.c0}-${b.entry.epLabel || ''}`}
                          className={`cal-bar${st && ` ${st}`}${b.entry.epBack ? ' back' : ''}${on ? ' on' : ''}`}
                          style={barStyle(b, b.entry.epBack ? BACK : colorOf(b.entry))}
                          title={label + stateText(st)}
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
                  {canAdd &&
                    w.days.map(
                      (d, c) =>
                        dayKey(d) === sel && (
                          <button key={sel} type="button" className="cal-add" style={{ left: `calc(${c + 1} / 7 * 100% - 34px)` }} onClick={() => setPaceEdit({ day: sel })} aria-label={addLabel} title={addLabel}>
                            <IconPlus size={13} />
                          </button>
                        ),
                    )}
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
                        <button type="button" className="btn cal-pop-btn" disabled={!dates.ready} onClick={() => (popPace ? setPaceEdit(popPace) : setEditKey(keyOf(popEntry)))}>
                          {t(popPace ? 'pace.edit' : 'cal.edit')}
                        </button>
                        {popEntry.kind === 'air' && (
                          <button type="button" className="btn cal-pop-btn" disabled={!dates.ready} onClick={() => setBreakKey(keyOf(popEntry))}>
                            {t(restOf(popEntry) ? 'brk.edit' : 'brk.title')}
                          </button>
                        )}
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
              <section className="cal-card cal-lists" ref={agendaRef} aria-label={view === 'day' ? dayFull : tabs.find((x) => x.id === tab)!.label}>
                <ListMenu
                  day={{ label: dayShort, full: dayFull, count: cal.isPending ? null : agenda.length }}
                  onDay={() => setView('day')}
                  dayOn={view === 'day'}
                  options={tabs}
                  value={tab}
                  alert="late"
                  onPick={pickTab}
                />
                {view === 'day' ? (
                  <>
                    {cal.isPending ? (
                      <p className="muted">{t('cal.loading')}</p>
                    ) : agenda.length ? (
                      <div key={sel} className="cal-list all">
                        {agenda.map((a) => (
                          <div key={keyOf(a.entry) + a.meta} className="cal-item">
                            <div className="cal-rowwrap">
                              <Link className="cal-row" to={detailTo(a.entry)} state={fromState}>
                                {thumb(a.entry)}
                                <span className="cal-row-main">
                                  <span className="cal-row-title">{a.entry.title}</span>
                                  <span className="mono cal-row-meta">{a.meta}</span>
                                </span>
                                {a.time && <span className="mono cal-row-time">{a.time}</span>}
                              </Link>
                              {a.pace && sel === today && seenBtn(a.pace)}
                              {a.entry.kind === 'pace' ? paceBtn(pace.find((p) => p.entry === a.entry)!) : editBtn(a.entry)}
                            </div>
                          </div>
                        ))}
                        {agenda.some((a) => a.time) && <p className="muted small">{t('cal.localTime')}</p>}
                      </div>
                    ) : (
                      <p className="muted">{t('cal.noDay')}</p>
                    )}
                    {canAdd && (
                      <button type="button" className="btn pace-add" onClick={() => setPaceEdit({ day: sel })} aria-label={addLabel}>
                        <IconPlus size={16} />
                        {t('pace.addDay')}
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    {side.length ? (
                      <div key={tab} className={`cal-list${allRows ? ' all' : ''}`}>
                        {side.map((e, i) => {
                          const head = tab === 'up' && (!i || upGroup(side[i - 1]) !== upGroup(e)) ? upGroup(e) : null;
                          const mine = tab === 'pace' ? pace.find((p) => p.entry === e) : undefined;
                          const behind = tab === 'late' ? late.find((x) => x.entry === e) : undefined;
                          return (
                            <div key={keyOf(e)} className="cal-item">
                              {head && <h3 className="cal-group">{fmtPartialDate(head, lang)}</h3>}
                              <div className="cal-rowwrap">
                              <Link className="cal-row up" to={detailTo(e)} state={fromState}>
                                {thumb(e)}
                                <span className="cal-row-main">
                                  <span className="cal-row-title">{e.title}</span>
                                  {tab === 'up' && <span className="mono cal-row-meta">{upMeta(e)}</span>}
                                  {tab === 'break' && <span className="mono cal-row-meta">{breakMeta(e)}</span>}
                                  {mine && <span className="mono cal-row-meta">{paceMeta(mine)}</span>}
                                  {behind && <span className="mono cal-row-meta">{lateMeta(behind)}</span>}
                                </span>
                              </Link>
                              {mine ? paceBtn(mine) : e.kind !== 'pace' && editBtn(e, tab === 'break' ? 'break' : tab === 'no' ? 'date' : 'dates')}
                              {mine && seenBtn(mine)}
                              {behind && behind.left > 0 && seenBtn({ entry: e })}
                              {tab === 'break' && resumeBtn(e)}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      !cal.isPending && <p className="muted">{t(tab === 'late' ? 'late.none' : tab === 'break' ? 'brk.empty' : tab === 'pace' ? (options.length ? 'pace.empty' : 'pace.noOptions') : 'cal.noUpcoming')}</p>
                    )}
                    {side.length > SIDE_ROWS && (
                      <button type="button" className="btn cal-all" onClick={() => setAllRows(!allRows)}>
                        {allRows ? t('cal.showLess') : t('cal.showAll', { n: side.length })}
                      </button>
                    )}
                    {tab === 'late' && late.some((x) => x.aired?.approx) && <p className="muted small">{t('late.hint')}</p>}
                    {tab === 'pace' && options.length > 0 && (
                      <button type="button" className="btn pace-add" disabled={!dates.ready} onClick={() => setPaceEdit({})}>
                        {t('pace.add')}
                      </button>
                    )}
                  </>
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
        <CalEditor key={editKey} entry={editRaw} value={manual[editRaw.id]} onSave={saveManual}
          onPause={editRaw.kind === 'air' && !restOf(editRaw) ? () => (setEditKey(null), setBreakKey(editKey)) : undefined}
          onClose={() => setEditKey(null)}
        />
      )}
      {breakRaw && breakKey && (
        <BreakEditor
          key={breakKey}
          title={breakRaw.title}
          site={siteName(breakRaw.provider)}
          episodes={breakRaw.episodes}
          value={breakDraft(restOf(breakRaw), applyManual(breakRaw, manual[breakRaw.id], now).breaks, now)}
          saved={!!restOf(breakRaw)?.mine}
          onSave={(b) => saveBreak(breakRaw, withBreak(manual[breakRaw.id]?.breaks, restOf(breakRaw)?.mine, b), b ? 'brk.paused' : 'brk.resumed')}
          onClose={() => setBreakKey(null)}
        />
      )}
      {paceEdit && (
        <PaceEditor
          entry={editing?.entry}
          value={editing?.plan}
          day={'day' in paceEdit ? paceEdit.day : undefined}
          options={options}
          today={today}
          onSave={savePace}
          onClose={() => setPaceEdit(null)}
        />
      )}
    </>
  );
}
