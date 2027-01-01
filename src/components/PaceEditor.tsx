import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useLang, useT } from '../hooks';
import { addDays, parseDay } from '../lib/calendar';
import { fmtPartialDate, normalize } from '../lib/format';
import { paceSlots, samePace } from '../lib/pace';
import type { CalEntry, PacePlan } from '../types';

const MODES = ['free', 'every', 'days'] as const;
const UNITS = ['day', 'week', 'month'] as const;
const PLURAL = { day: 'pace.uDays', week: 'pace.uWeeks', month: 'pace.uMonths' } as const;
const PRESETS = { all: [0, 1, 2, 3, 4, 5, 6], work: [0, 1, 2, 3, 4], end: [5, 6] } as const; // lunes = 0
const MAX_ROWS = 60; // con listas enormes se afina buscando

// Ritmo de un anime terminado. Sin `entry` primero se elige uno de `options`; con `day` (elegido en
// el calendario) se propone ese día de la semana, empezando en él. Ninguna fecha es obligatoria.
export default function PaceEditor({
  entry: fixed,
  value,
  options,
  today,
  day,
  onSave,
  onClose,
}: {
  entry?: CalEntry;
  value?: PacePlan;
  options: CalEntry[];
  today: string;
  day?: string;
  onSave: (e: CalEntry, p: PacePlan | null) => void;
  onClose: () => void;
}) {
  const t = useT();
  const { lang } = useLang();
  const ref = useRef<HTMLDialogElement>(null);
  const dayCol = day ? (parseDay(day).getDay() + 6) % 7 : -1;
  const [picked, setPicked] = useState<CalEntry | undefined>(fixed);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<PacePlan['mode']>(value?.mode ?? (day ? 'days' : 'free'));
  const [n, setN] = useState(String(value?.n ?? 1));
  const [every, setEvery] = useState(String(value?.every ?? 1));
  const [unit, setUnit] = useState<NonNullable<PacePlan['unit']>>(value?.unit ?? 'day');
  // Días marcados y cuántos episodios: los mismos en todos, o una cantidad por día si `vary`.
  const [on, setOn] = useState<boolean[]>(() => Array.from({ length: 7 }, (_, i) => (value?.days ? !!value.days[i] : i === dayCol)));
  const [dayN, setDayN] = useState(String(value?.days?.find(Boolean) ?? 1));
  const [vary, setVary] = useState(() => new Set(value?.days?.filter(Boolean)).size > 1);
  const [days, setDays] = useState<string[]>(() => Array.from({ length: 7 }, (_, i) => String(value?.days?.[i] || '')));
  const [time, setTime] = useState(value?.time ?? '');
  const [start, setStart] = useState(value && value.from > today ? value.from : day && day > today ? day : '');
  const [paused, setPaused] = useState(!!value?.paused);
  const [err, setErr] = useState('');

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const found = useMemo(() => {
    const q = normalize(query.trim());
    return options.filter((e) => !q || normalize(e.title).includes(q));
  }, [options, query]);

  // El ritmo tal como está el formulario, o null si falta algo.
  const draft = (e: CalEntry): PacePlan | null => {
    const num = (s: string, max: number) => (/^\d+$/.test(s) && Number(s) >= 1 && Number(s) <= max ? Number(s) : 0);
    const base = { mode, time: mode === 'free' ? '' : time, from: start && start > today ? start : today, ep: e.progress + 1, ...(paused && mode !== 'free' ? { paused } : {}) };
    let p: PacePlan;
    if (mode === 'every') {
      const [a, b] = [num(n, 99), num(every, 365)];
      if (!a || !b) return null;
      p = { ...base, n: a, every: b, unit };
    } else if (mode === 'days') {
      const counts = on.map((x, i) => (x ? num(vary && on.filter(Boolean).length > 1 ? days[i] || dayN : dayN, 99) : 0));
      if (!on.some(Boolean) || on.some((x, i) => x && !counts[i])) return null;
      p = { ...base, days: counts };
    } else p = base;
    // Si solo cambia la hora o la pausa, el ritmo sigue contando desde donde iba.
    if (value && samePace(value, p) && !start && value.from <= today) return { ...p, from: value.from, ep: value.ep };
    return p;
  };

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!picked) return;
    const p = draft(picked);
    if (!p) return setErr(t(mode === 'every' ? 'pace.errEvery' : on.some(Boolean) ? 'pace.errCount' : 'pace.errDays'));
    onSave(picked, p);
  };

  let summary = '';
  if (picked?.episodes) {
    const left = picked.episodes - picked.progress;
    const min = left * (picked.duration || 0);
    summary = t(left === 1 ? 'pace.left1' : 'pace.left', { n: left }) + (min ? ` · ${min >= 60 ? `${Math.floor(min / 60)} h ` : ''}${min % 60 ? `${min % 60} min` : ''}`.trimEnd() : '');
    const p = mode !== 'free' && draft(picked);
    const last = p && paceSlots({ ...p, paused: false }, picked.progress, picked.episodes, today).pop();
    if (last) summary += `. ${t('pace.ends', { d: fmtPartialDate(last.day, lang) })}`;
  }
  const dow = Array.from({ length: 7 }, (_, i) => addDays(new Date(2024, 0, 1), i));
  const dayName = (i: number, weekday: 'short' | 'long') => new Intl.DateTimeFormat(lang, { weekday }).format(dow[i]).replace('.', '');
  const chosen = on.flatMap((x, i) => (x ? [i] : []));
  const pickDays = (next: boolean[]) => {
    setOn(next);
    setErr('');
  };

  return (
    <dialog ref={ref} className="cal-ed pace-ed" aria-labelledby="pace-title" onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <div>
          <h2 id="pace-title">{t(picked ? 'pace.title' : 'pace.pick')}</h2>
          <p>
            {picked
              ? picked.title
              : day
                ? t('pace.pickDay', { d: new Intl.DateTimeFormat(lang, { weekday: 'long', day: 'numeric', month: 'long' }).format(parseDay(day)) })
                : t('pace.pickHelp')}
          </p>
        </div>
        {!picked ? (
          <>
            <input className="field" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('pace.search')} aria-label={t('pace.search')} />
            <div className="pace-options">
              {found.slice(0, MAX_ROWS).map((e) => (
                <button key={e.id} type="button" className="pace-option" onClick={() => setPicked(e)}>
                  {e.image ? <img src={e.image} alt="" loading="lazy" /> : <span className="ph" />}
                  <span>
                    <b>{e.title}</b>
                    <span className="mono">
                      {t(e.listStatus === 'PLANNING' ? 'pace.planned' : 'pace.watching')} · EP {e.progress}
                      {e.episodes ? ` / ${e.episodes}` : ''}
                    </span>
                  </span>
                </button>
              ))}
              {!found.length && <p>{t('pace.none')}</p>}
              {found.length > MAX_ROWS && <p>{t('pace.refine', { n: found.length - MAX_ROWS })}</p>}
            </div>
          </>
        ) : (
          <>
            <div className="segmented sans flat" role="group" aria-label={t('pace.title')}>
              {MODES.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`seg${mode === m ? ' on' : ''}`}
                  aria-pressed={mode === m}
                  onClick={() => {
                    setMode(m);
                    setErr('');
                  }}
                >
                  {t(`pace.${m}`)}
                </button>
              ))}
            </div>
            <p>{t(`pace.${mode}Help`)}</p>
            {mode === 'every' && (
              <div className="pace-every">
                <label>
                  {t('cal.edEps')}
                  <input className="field" type="number" inputMode="numeric" min={1} max={99} value={n} onChange={(e) => setN(e.target.value)} />
                </label>
                <label>
                  {t('pace.each')}
                  <input className="field" type="number" inputMode="numeric" min={1} max={365} value={every} onChange={(e) => setEvery(e.target.value)} />
                </label>
                <label>
                  {t('pace.unit')}
                  <select className="field" value={unit} onChange={(e) => setUnit(e.target.value as typeof unit)}>
                    {UNITS.map((u) => (
                      <option key={u} value={u}>
                        {t(every === '1' ? `pace.${u}` : PLURAL[u])}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            {mode === 'days' && (
              <>
                <div className="pace-days" role="group" aria-label={t('pace.which')}>
                  {dow.map((_, i) => (
                    <button
                      key={i}
                      type="button"
                      className={`pace-day${on[i] ? ' on' : ''}`}
                      aria-pressed={on[i]}
                      aria-label={dayName(i, 'long')}
                      onClick={() => pickDays(on.map((x, j) => (j === i ? !x : x)))}
                    >
                      {dayName(i, 'short')}
                    </button>
                  ))}
                </div>
                <div className="pace-presets">
                  {(['all', 'work', 'end'] as const).map((k) => (
                    <button key={k} type="button" className="btn sm" onClick={() => pickDays(on.map((_, i) => (PRESETS[k] as readonly number[]).includes(i)))}>
                      {t(`pace.${k}`)}
                    </button>
                  ))}
                </div>
                {chosen.length > 0 && (
                  <p className="pace-sum" aria-live="polite">
                    {t('pace.onDays', { d: new Intl.ListFormat(lang, { type: 'conjunction' }).format(chosen.map((i) => dayName(i, 'long'))) })}
                  </p>
                )}
                {vary && chosen.length > 1 ? (
                  <div className="pace-counts">
                    {chosen.map((i) => (
                      <label key={i}>
                        {dayName(i, 'long')}
                        <input
                          className="field"
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={99}
                          placeholder={dayN}
                          aria-label={`${dayName(i, 'long')}: ${t('cal.edEps')}`}
                          value={days[i]}
                          onChange={(e) => setDays(days.map((x, j) => (j === i ? e.target.value : x)))}
                        />
                      </label>
                    ))}
                  </div>
                ) : (
                  <label>
                    {t('pace.perDay')}
                    <input className="field" type="number" inputMode="numeric" min={1} max={99} value={dayN} onChange={(e) => setDayN(e.target.value)} />
                  </label>
                )}
                {chosen.length > 1 && (
                  <label className="cal-ed-follow">
                    <input type="checkbox" checked={vary} onChange={(e) => setVary(e.target.checked)} />
                    {t('pace.vary')}
                  </label>
                )}
              </>
            )}
            {mode !== 'free' && (
              <>
                <div className="pace-when">
                  <label>
                    {t('pace.start')}
                    <input className="field" type="date" min={today} value={start} onChange={(e) => setStart(e.target.value)} />
                  </label>
                  <label>
                    {t('pace.time')}
                    <input className="field" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
                  </label>
                </div>
                {value && (
                  <label className="cal-ed-follow">
                    <input type="checkbox" checked={paused} onChange={(e) => setPaused(e.target.checked)} />
                    {t('pace.pause')}
                  </label>
                )}
              </>
            )}
            {summary && <p className="pace-sum">{summary}</p>}
            {err && (
              <p className="err" role="alert">
                {err}
              </p>
            )}
          </>
        )}
        <div className="cal-ed-actions">
          {picked && value && (
            <button type="button" className="btn ghost" onClick={() => onSave(picked, null)}>
              {t('pace.remove')}
            </button>
          )}
          {picked && !fixed && (
            <button type="button" className="btn" onClick={() => setPicked(undefined)}>
              {t('pace.back')}
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            {t('cal.edCancel')}
          </button>
          {picked && (
            <button type="submit" className="btn pri">
              {t('cal.edSave')}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
