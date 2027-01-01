// Ayudas discretas: un botón "?" con `data-tip` muestra su texto al pasar el ratón, al enfocarlo o al tocarlo.
// Hay un solo globo para toda la app y se cierra al salir, al desplazarse, con Esc o tocando fuera.
let bubble: HTMLElement | null = null;
let owner: Element | null = null;
let pinned = false; // abierto con un toque: no se cierra al mover el ratón

const tipOf = (target: EventTarget | null) => (target instanceof Element ? target.closest('[data-tip]') : null);

function hide() {
  if (owner) bubble?.hidePopover?.();
  owner = null;
  pinned = false;
}

function show(el: Element) {
  if (owner === el) return;
  hide();
  if (!bubble) {
    bubble = document.createElement('div');
    bubble.className = 'tip-bubble';
    bubble.setAttribute('aria-hidden', 'true'); // el texto ya es el nombre accesible del botón
    bubble.popover = 'manual'; // capa superior: también se ve encima de un diálogo
    document.body.append(bubble);
  }
  if (!bubble.showPopover) return;
  bubble.textContent = el.getAttribute('data-tip');
  bubble.showPopover();
  owner = el;
  const r = el.getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: h } = bubble;
  const width = document.documentElement.clientWidth;
  bubble.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - w / 2, width - w - 8))}px`;
  bubble.style.top = `${r.top - h - 6 >= 8 ? r.top - h - 6 : r.bottom + 6}px`;
}

export function initTips() {
  document.addEventListener('pointerover', (ev) => {
    if (ev.pointerType !== 'mouse') return;
    const el = tipOf(ev.target);
    if (el) show(el);
    else if (!pinned) hide();
  });
  document.addEventListener('click', (ev) => {
    const el = tipOf(ev.target);
    if (!el || (pinned && owner === el)) return hide();
    show(el);
    pinned = true;
  });
  document.addEventListener('focusin', (ev) => {
    const el = tipOf(ev.target);
    if (el?.matches(':focus-visible')) show(el);
  });
  document.addEventListener('focusout', hide);
  document.addEventListener('scroll', hide, true);
  // Esc cierra solo la ayuda, no el diálogo (ni el popup) que tiene detrás.
  window.addEventListener(
    'keydown',
    (ev) => {
      if (ev.key !== 'Escape' || !owner) return;
      ev.preventDefault();
      ev.stopPropagation();
      hide();
    },
    true,
  );
}
