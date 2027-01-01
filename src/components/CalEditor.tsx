import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useT } from '../hooks';
import { applyManual, dayKey, nextHit } from '../lib/calendar';
import { IconClose, IconPause } from './Icons';
import type { CalEntry, ManualCal, ManualEp } from '../types';

type Row = ManualEp & { n: string; id: number };

// Fechas manuales de un anime: inicio, fin y episodios sueltos. `entry` son los datos del sitio, sin ajustes.
export default function CalEditor({
  entry,
  value,
  onSave,
  onPause,
  onClose,
}: {
  entry: CalEntry;
  value: ManualCal | undefined;
  onSave: (m: ManualCal | null) => void; // solo fechas: ritmo y pausas se guardan aparte
  onPause?: () => void; // en emisión: abre el editor de la pausa
  onClose: () => void;
}) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const nextId = useRef(0);
  const [start, setStart] = useState(value?.start || '');
  const [startTime, setStartTime] = useState(value?.startTime || '');
  const [end, setEnd] = useState(value?.end || '');
  const [rows, setRows] = useState<Row[]>(() => Object.entries(value?.eps || {}).map(([n, e]) => ({ ...e, n, id: nextId.current++ })));
  const [err, setErr] = useState('');

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const patch = (id: number, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...p } : r)));

  // Propone el episodio que sigue: el último añadido + 1 o el próximo a emitirse según el sitio.
  const add = () => {
    const max = rows.reduce((m, r) => Math.max(m, Number(r.n) || 0), 0);
    const next = max ? null : nextHit(applyManual(entry, value), Date.now() / 1000);
    const n = max ? max + 1 : (next?.ep ?? entry.progress + 1);
    setRows([...rows, { id: nextId.current++, n: String(n), date: next ? dayKey(new Date(next.at * 1000)) : '', time: '', follow: false }]);
  };

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    const eps: Record<string, ManualEp> = {};
    for (const r of rows) {
      const n = Number(r.n);
      if (!Number.isInteger(n) || n < 1 || (entry.episodes && n > entry.episodes) || !r.date) return setErr(t('cal.edErrEp'));
      if (eps[n]) return setErr(t('cal.edErrDup'));
      eps[n] = { date: r.date, time: r.time, follow: r.follow };
    }
    if (startTime && !start) return setErr(t('cal.edErrTime'));
    const from = start || (entry.approx ? '' : entry.start);
    if (end && from && end < from) return setErr(t('cal.edErrEnd'));
    const m: ManualCal = {
      ...(start ? { start, startTime } : {}),
      ...(end ? { end } : {}),
      ...(rows.length ? { eps } : {}),
    };
    onSave(Object.keys(m).length ? m : null);
  };

  return (
    <dialog ref={ref} className="cal-ed" aria-labelledby="cal-ed-title" onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <div>
          <h2 id="cal-ed-title">{t('cal.edit')}</h2>
          <p>{entry.title}</p>
        </div>
        <p>{t('cal.edHelp')}</p>
        <div className="cal-ed-grid">
          <label>
            {t('cal.edStart')}
            <input className="field" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label>
            {t('cal.edTime')}
            <input className="field" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          </label>
          <label>
            {t('cal.edEnd')}
            <input className="field" type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>
        </div>
        <h3>{t('cal.edEps')}</h3>
        {rows.map((r) => (
          <div key={r.id} className="cal-ed-ep">
            <label>
              {t('cal.edEp')}
              <input className="field" type="number" min={1} max={entry.episodes || undefined} value={r.n} onChange={(e) => patch(r.id, { n: e.target.value })} />
            </label>
            <label>
              {t('cal.edDate')}
              <input className="field" type="date" value={r.date} onChange={(e) => patch(r.id, { date: e.target.value })} />
            </label>
            <label>
              {t('cal.edTime')}
              <input className="field" type="time" value={r.time} onChange={(e) => patch(r.id, { time: e.target.value })} />
            </label>
            <button type="button" className="cal-edit" onClick={() => setRows(rows.filter((x) => x.id !== r.id))} aria-label={t('cal.edRemove', { n: r.n })}>
              <IconClose size={14} />
            </button>
            <label className="cal-ed-follow">
              <input type="checkbox" checked={r.follow} onChange={(e) => patch(r.id, { follow: e.target.checked })} />
              {t('cal.edFollow')}
            </label>
          </div>
        ))}
        <button type="button" className="btn" onClick={add}>
          {t('cal.edAdd')}
        </button>
        {err && (
          <p className="err" role="alert">
            {err}
          </p>
        )}
        <div className="cal-ed-actions">
          {onPause && (
            <button type="button" className="btn ghost brk-go" onClick={onPause}>
              <IconPause size={14} />
              {t('brk.title')}
            </button>
          )}
          {value && (value.start || value.end || value.eps) && (
            <button type="button" className="btn ghost" onClick={() => onSave(null)}>
              {t('cal.edReset')}
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            {t('cal.edCancel')}
          </button>
          <button type="submit" className="btn pri">
            {t('cal.edSave')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
