import { useEffect, useRef, useState } from 'react';
import { useT } from '../hooks';
import { IconChevron } from './Icons';

export interface ListOption<K extends string> {
  id: K;
  label: string;
  hint: string;
  count: number;
}

interface Props<K extends string> {
  day: { label: string; full: string; count: number | null };
  dayOn: boolean;
  onDay: () => void;
  options: ListOption<K>[];
  value: K;
  alert?: K;
  onPick: (k: K) => void;
}

// Cabecera de la columna lateral: el día elegido y la lista actual, como pestañas; la flecha abre el menú para cambiar de lista.
export default function ListMenu<K extends string>({ day, dayOn, onDay, options, value, alert, onPick }: Props<K>) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const now = options.find((o) => o.id === value)!;
  const warn = options.find((o) => o.id === alert && o.count > 0);
  const moreLabel = `${t('cal.lists')}${warn && warn.id !== value ? ` · ${t('late.behind', { n: warn.count })}` : ''}`;

  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
    box.current?.querySelector('.lm-menu')?.scrollIntoView({ block: 'nearest' }); // en móvil puede quedar bajo la barra
    const onDown = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    btn.current?.focus();
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (!open) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
    if (e.key === 'Tab') setOpen(false);
    const items = [...(box.current?.querySelectorAll<HTMLElement>('[role=menuitemradio]') || [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
    if (to == null) return;
    e.preventDefault();
    items[(to + items.length) % items.length]?.focus();
  };

  return (
    <div className="lm" ref={box} onKeyDown={onKey}>
      <button
        type="button"
        className={`lm-btn${dayOn ? ' on' : ''}`}
        aria-pressed={dayOn}
        aria-label={day.count == null ? day.full : `${day.full} · ${day.count}`}
        title={day.full}
        onClick={() => (setOpen(false), onDay())}
      >
        <span className="lm-name">{day.label}</span>
        {day.count != null && <span className="mono lm-count">{day.count}</span>}
      </button>
      <button type="button" className={`lm-btn${dayOn ? '' : ' on'}`} aria-pressed={!dayOn} onClick={() => (dayOn ? (setOpen(false), onPick(value)) : setOpen(!open))}>
        <span className="lm-name">{now.label}</span>
        <span className="mono lm-count">{now.count}</span>
      </button>
      <button ref={btn} type="button" className={`lm-more${dayOn ? '' : ' on'}`} aria-haspopup="menu" aria-expanded={open} aria-label={moreLabel} title={moreLabel} onClick={() => setOpen(!open)}>
        {warn && warn.id !== value && <span className="lm-dot" />}
        <IconChevron size={16} className={open ? 'up' : undefined} />
      </button>
      {open && (
        <div className="lm-menu" role="menu" aria-label={t('cal.lists')}>
          {options.map((o) => (
            <button
              key={o.id}
              type="button"
              role="menuitemradio"
              aria-checked={o.id === value}
              className="lm-item"
              onClick={() => {
                onPick(o.id);
                close();
              }}
            >
              <span className="lm-text">
                <b>{o.label}</b>
                <span>{o.hint}</span>
              </span>
              <span className={`mono lm-n${o.id === alert && o.count ? ' hot' : ''}`}>{o.count}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
