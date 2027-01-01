import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useT } from '../hooks';
import Tip from './Tip';
import type { AirBreak } from '../types';

// Pausar (o ajustar la pausa de) un anime que el sitio sigue dando "en emisión".
export default function BreakEditor({
  title,
  site,
  value,
  saved,
  episodes,
  onSave,
  onClose,
}: {
  title: string;
  site: string;
  value: { from: string; to?: string | null; ep?: number | null };
  saved: boolean; // ya es una pausa del usuario: se puede quitar
  episodes: number | null;
  onSave: (b: AirBreak | null) => void;
  onClose: () => void;
}) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const [from, setFrom] = useState(value.from);
  const [dated, setDated] = useState(!!value.to);
  const [to, setTo] = useState(value.to || '');
  const [ep, setEp] = useState(value.ep ? String(value.ep) : '');
  const [err, setErr] = useState('');

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    const n = Number(ep);
    if (!from) return setErr(t('brk.errFrom'));
    if (dated && (!to || to <= from)) return setErr(t('brk.errTo'));
    if (dated && ep && (!Number.isInteger(n) || n < 1 || n > (episodes || 99_999))) return setErr(t('brk.errEp'));
    onSave({ from, ...(dated ? { to, ...(ep ? { ep: n } : {}) } : {}) });
  };

  return (
    <dialog ref={ref} className="cal-ed brk-ed" aria-labelledby="brk-title" onClose={onClose}>
      <form onSubmit={submit} onChange={() => setErr('')} noValidate>
        <div>
          <h2 id="brk-title">{t('brk.title')}</h2>
          <p>
            {title} · {site}
          </p>
        </div>
        <label>
          {t('brk.from')}
          <input className="field" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <fieldset>
          <legend>{t('brk.returns')}</legend>
          <label className="brk-opt">
            <input type="radio" name="brk" checked={dated} onChange={() => setDated(true)} />
            {t('brk.onDate')}
          </label>
          {dated && (
            <div className="brk-when">
              <label>
                {t('cal.edDate')}
                <input className="field" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
              </label>
              <div className="tip-wrap">
                <label>
                  {t('brk.ep')}
                  <input className="field" type="number" inputMode="numeric" min={1} max={episodes || undefined} value={ep} onChange={(e) => setEp(e.target.value)} />
                </label>
                <Tip text={t('tip.ep')} />
              </div>
            </div>
          )}
          <label className="brk-opt">
            <input type="radio" name="brk" checked={!dated} onChange={() => setDated(false)} />
            {t('brk.unknown')}
          </label>
        </fieldset>
        <p>{t(dated ? 'brk.noteDate' : 'brk.noteOpen')}</p>
        {err && (
          <p className="err" role="alert">
            {err}
          </p>
        )}
        <div className="cal-ed-actions">
          {saved && (
            <button type="button" className="btn ghost" onClick={() => onSave(null)}>
              {t('brk.remove')}
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            {t('cal.edCancel')}
          </button>
          <button type="submit" className="btn pri">
            {t(saved ? 'cal.edSave' : 'brk.pause')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
