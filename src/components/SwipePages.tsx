import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, type Location } from 'react-router-dom';
import { NAV_PATHS, navIndex } from './BottomNav';

const LOCK = 10; // px antes de decidir si el gesto es horizontal o vertical
const EDGE = 24; // px junto a los bordes: ahí manda el gesto "atrás" del sistema
const COMMIT = 0.35; // parte del ancho que hay que arrastrar para cambiar de sección
const FLICK = 0.25; // px/ms: un gesto rápido cambia aunque sea corto
const MS = 240; // igual que .pane.anim en styles.css

// true en la página que se abre por el gesto (p. ej. para no sacar el teclado al pasar por el buscador).
const SwipedContext = createContext(false);
export const useSwipedIn = () => useContext(SwipedContext);

// ¿Hay algo bajo el dedo que se desplace a los lados y aún tenga recorrido? Entonces el gesto es suyo.
function scrollsSideways(el: Element | null, dx: number): boolean {
  for (; el && el !== document.body; el = el.parentElement) {
    const max = el.scrollWidth - el.clientWidth;
    if (max > 1 && /auto|scroll/.test(getComputedStyle(el).overflowX) && (dx < 0 ? el.scrollLeft < max - 1 : el.scrollLeft > 1)) return true;
  }
  return false;
}

// En móvil, deslizar a los lados pasa a la sección vecina de la barra inferior: la página sigue al dedo y la
// vecina asoma por el borde. `onTarget` avisa al soltar para que la barra se mueva a la vez.
export default function SwipePages({ children, onTarget }: { children: (location: Location) => ReactNode; onTarget: (idx: number | null) => void }) {
  const location = useLocation();
  const navigate = useNavigate();
  const idx = navIndex(location.pathname);
  const [side, setSide] = useState<number | null>(null); // sección vecina montada durante el gesto
  const [swiped, setSwiped] = useState<number | null>(null); // última sección abierta con el gesto
  const root = useRef<HTMLDivElement>(null);
  const x = useRef(0);
  const timer = useRef(0);
  const committed = useRef(false);
  const busy = useRef(false);

  const draw = (anim: boolean) => {
    const w = window.innerWidth;
    for (const p of Array.from(root.current?.children ?? []) as HTMLElement[]) {
      const off = p.dataset.side ? Number(p.dataset.side) * w : 0;
      p.classList.toggle('anim', anim);
      p.style.transform = x.current || off ? `translateX(${x.current + off}px)` : '';
    }
  };

  // La vecina se coloca fuera de la pantalla antes de pintarse.
  useLayoutEffect(() => draw(false), [side]);

  // Sección nueva (por gesto, barra o enlace): todo vuelve a su sitio.
  useLayoutEffect(() => {
    window.clearTimeout(timer.current);
    x.current = 0;
    busy.current = false;
    if (committed.current) window.scrollTo(0, 0);
    else setSwiped(null);
    committed.current = false;
    setSide(null);
    onTarget(null);
    draw(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);

  useEffect(() => {
    const el = root.current;
    if (!el || idx < 0) return;
    const mobile = window.matchMedia('(max-width: 640px)');
    let g: { x: number; y: number; t: EventTarget | null; on: boolean; dx: number; log: [number, number][] } | null = null;

    const settle = (to: number | null) => {
      g = null;
      busy.current = true;
      x.current = to == null ? 0 : (idx - to) * window.innerWidth;
      draw(true);
      onTarget(to);
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      timer.current = window.setTimeout(
        () => {
          if (to == null) {
            busy.current = false;
            setSide(null);
            draw(false);
          } else {
            committed.current = true;
            navigate(NAV_PATHS[to]);
          }
        },
        still ? 0 : MS,
      );
    };

    const start = (e: TouchEvent) => {
      if (e.touches.length > 1) {
        if (g?.on) settle(null);
        g = null;
        return;
      }
      const { clientX, clientY } = e.touches[0];
      const target = e.target as Element;
      if (
        busy.current ||
        !mobile.matches ||
        clientX < EDGE ||
        clientX > window.innerWidth - EDGE ||
        (window.visualViewport?.scale ?? 1) > 1.01 ||
        target.closest('input, textarea, select, dialog') ||
        document.querySelector('dialog[open]')
      )
        return;
      g = { x: clientX, y: clientY, t: target, on: false, dx: 0, log: [] };
    };

    const move = (e: TouchEvent) => {
      if (!g) return;
      const { clientX, clientY } = e.touches[0];
      const dx = clientX - g.x;
      if (!g.on) {
        const ax = Math.abs(dx);
        const ay = Math.abs(clientY - g.y);
        if (ax < LOCK && ay < LOCK) return;
        if (ax < ay * 1.3 || !e.cancelable || scrollsSideways(g.t as Element, dx)) {
          g = null;
          return;
        }
        g.on = true;
        g.x = clientX; // se cuenta desde aquí para que la página no dé un salto
        g.log = [[e.timeStamp, clientX]];
        e.preventDefault();
        return;
      }
      e.preventDefault(); // sin scroll vertical ni clic al soltar
      const to = idx + (dx < 0 ? 1 : -1);
      const exists = dx !== 0 && to >= 0 && to < NAV_PATHS.length;
      g.dx = dx;
      g.log = [...g.log.filter(([t]) => e.timeStamp - t < 100), [e.timeStamp, clientX]];
      x.current = exists ? dx : dx * 0.2; // en los extremos ofrece resistencia
      setSide(exists ? to : null);
      draw(false);
    };

    const end = (e: TouchEvent) => {
      if (!g?.on) {
        g = null;
        return;
      }
      const { dx, log } = g;
      const [t0, x0] = log[0] ?? [0, 0];
      const [t1, x1] = log[log.length - 1] ?? [0, 0];
      const v = t1 > t0 && e.timeStamp - t1 < 120 ? (x1 - x0) / (t1 - t0) : 0;
      const dir = Math.sign(dx);
      const to = idx - dir;
      const go = Math.abs(v) > FLICK ? Math.sign(v) === dir : Math.abs(dx) > window.innerWidth * COMMIT;
      const ok = e.type === 'touchend' && dir !== 0 && go && to >= 0 && to < NAV_PATHS.length;
      if (ok) setSwiped(to);
      settle(ok ? to : null);
    };

    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, navigate]);

  // La clave es la sección: al terminar el gesto la vecina pasa a ser la actual sin volver a montarse.
  const pane = (i: number, loc: Location, d?: number) => (
    <div key={i} className={d ? 'pane side' : 'pane'} data-side={d} aria-hidden={d ? true : undefined}>
      <SwipedContext.Provider value={!!d || swiped === i}>{children(loc)}</SwipedContext.Provider>
    </div>
  );
  const next = side != null && side !== idx ? side : null;
  return (
    <div className="panes" ref={root}>
      {[
        pane(idx, location),
        next != null && pane(next, { pathname: NAV_PATHS[next], search: '', hash: '', state: null, key: 'swipe' }, Math.sign(next - idx)),
      ]}
    </div>
  );
}
