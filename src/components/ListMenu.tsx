import { useEffect, useRef, useState } from 'react';
import { useT } from '../hooks';
import { IconChevron } from './Icons';

export interface ListOption<K extends string> {
  id: K;
  label: string;
  hint: string;
  count: number;
}

// Cabecera de la columna lateral: dice qué lista se ve y abre el menú para cambiar a otra.
export default function ListMenu<K extends string>({ options, value, alert, onPick }: { options: ListOption<K>[]; value: K; alert?: K; onPick: (k: K) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const now = options.find((o) => o.id === value)!;
  const warn = options.find((o) => o.id === alert && o.count > 0);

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
      <button ref={btn} type="button" className="lm-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="lm-name">{now.label}</span>
        <span className="mono lm-count">{now.count}</span>
        <span className="grow" />
        {warn && warn.id !== value && <span className="lm-warn">{t('late.behind', { n: warn.count })}</span>}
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
