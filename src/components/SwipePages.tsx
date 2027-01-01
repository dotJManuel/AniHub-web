import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, type Location } from 'react-router-dom';
import { NAV_PATHS, navIndex } from './BottomNav';

const LOCK = 8; // px antes de decidir si el gesto es horizontal o vertical
const EDGE = 14; // px junto a los bordes: ahí manda el gesto "atrás" del sistema
const COMMIT = 0.22; // parte del ancho que hay que arrastrar para cambiar de sección
const FLICK = 0.2; // px/ms: un gesto rápido cambia aunque sea corto
const MS = 200; // igual que .pane.anim en styles.css

interface Gesture {
  x: number;
  y: number;
  from: number; // x al fijar el gesto: la página se mueve desde ahí, sin salto
  el: Element;
  on: boolean;
  log: [number, number][];
}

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
  const pending = useRef<(() => void) | null>(null); // final de la animación en curso
  const idxRef = useRef(idx);
  idxRef.current = idx;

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
    pending.current = null;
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
    if (!el) return;
    const mobile = window.matchMedia('(max-width: 640px)');
    let g: Gesture | null = null;

    // Termina ya la animación en curso, para que un gesto seguido de otro no se pierda.
    const finish = () => {
      window.clearTimeout(timer.current);
      const fn = pending.current;
      pending.current = null;
      fn?.();
    };

    const settle = (to: number | null) => {
      x.current = to == null ? 0 : (idxRef.current - to) * window.innerWidth;
      draw(true);
      onTarget(to);
      pending.current = () => {
        if (to == null) {
          setSide(null);
          draw(false);
        } else {
          committed.current = true;
          navigate(NAV_PATHS[to]);
        }
      };
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      timer.current = window.setTimeout(finish, still ? 0 : MS);
    };

    // El dedo se sigue desde el elemento tocado: aunque su página se desmonte a mitad del gesto, los eventos llegan.
    const release = () => {
      if (!g) return;
      g.el.removeEventListener('touchmove', move as EventListener);
      g.el.removeEventListener('touchend', end as EventListener);
      g.el.removeEventListener('touchcancel', end as EventListener);
      g = null;
    };

    const start = (e: TouchEvent) => {
      if (g) {
        const moving = g.on;
        release();
        if (moving) settle(null); // segundo dedo
        return;
      }
      if (e.touches.length > 1 || !mobile.matches || idxRef.current < 0) return;
      const { clientX, clientY } = e.touches[0];
      const target = e.target as Element;
      if (
        clientX < EDGE ||
        clientX > window.innerWidth - EDGE ||
        (window.visualViewport?.scale ?? 1) > 1.01 ||
        (target === document.activeElement && target.matches('input, textarea')) || // campo de texto en uso: mover el cursor
        target.closest('input[type="range"], dialog') ||
        document.querySelector('dialog[open]')
      )
        return;
      g = { x: clientX, y: clientY, from: clientX, el: target, on: false, log: [] };
      target.addEventListener('touchmove', move as EventListener, { passive: false });
      target.addEventListener('touchend', end as EventListener);
      target.addEventListener('touchcancel', end as EventListener);
      finish();
    };

    const move = (e: TouchEvent) => {
      if (!g) return;
      const { clientX, clientY } = e.touches[0];
      if (!g.on) {
        const ax = Math.abs(clientX - g.x);
        const ay = Math.abs(clientY - g.y);
        if (ax < LOCK && ay < LOCK) return;
        if (ax <= ay || scrollsSideways(g.el, clientX - g.x)) return release();
        g.on = true;
        g.from = clientX;
        g.log = [[e.timeStamp, clientX]];
        e.preventDefault();
        return;
      }
      if (e.cancelable) e.preventDefault(); // sin scroll vertical ni clic al soltar
      if (committed.current) return; // la sección anterior aún se está cerrando
      const dx = clientX - g.from;
      const to = idxRef.current + (dx < 0 ? 1 : -1);
      const exists = dx !== 0 && to >= 0 && to < NAV_PATHS.length;
      g.log = [...g.log.filter(([t]) => e.timeStamp - t < 100), [e.timeStamp, clientX]];
      x.current = exists ? dx : dx * 0.2; // en los extremos ofrece resistencia
      setSide(exists ? to : null);
      draw(false);
    };

    const end = (e: TouchEvent) => {
      if (!g) return;
      const { on, x: x0, log } = g;
      release();
      if (!on) return;
      const [ta, xa] = log[0];
      const [tb, xb] = log[log.length - 1];
      const dx = xb - x0; // recorrido completo del dedo
      const v = tb > ta && e.timeStamp - tb < 120 ? (xb - xa) / (tb - ta) : 0;
      const dir = Math.sign(dx);
      const to = idxRef.current - dir;
      const go = Math.abs(v) > FLICK ? Math.sign(v) === dir : Math.abs(dx) > window.innerWidth * COMMIT;
      const ok = e.type === 'touchend' && dir !== 0 && go && to >= 0 && to < NAV_PATHS.length;
      if (ok) {
        setSwiped(to);
        setSide(to);
      }
      settle(ok ? to : null);
    };

    // iOS y Chrome solo dejan frenar el scroll si ya había un `touchmove` no pasivo en la zona al tocar.
    const noop = () => {};
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', noop, { passive: false });
    return () => {
      release();
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', noop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
