// Fechas manuales del calendario: copia local (respuesta inmediata y sin conexión) sincronizada con la base
// de datos. Cada cambio se marca como pendiente hasta que el servidor lo confirma; lo confirmado manda.
import type { ManualCal } from '../types';

export interface ManualStore {
  items: Record<string, ManualCal>; // por id de anime
  dirty: Record<string, number>; // id -> marca del último cambio aún sin subir
}

export interface ManualApi {
  list: () => Promise<Record<string, ManualCal>>;
  put: (id: string, data: ManualCal | null) => Promise<void>;
}

export function parseStore(raw: string | null): ManualStore {
  try {
    const s = JSON.parse(raw || '{}');
    return { items: s?.items || {}, dirty: s?.dirty || {} };
  } catch {
    return { items: {}, dirty: {} };
  }
}

let mark = 0;
export function withChange(s: ManualStore, id: string, data: ManualCal | null): ManualStore {
  const items = { ...s.items };
  if (data) items[id] = data;
  else delete items[id];
  mark = Math.max(mark + 1, Date.now());
  return { items, dirty: { ...s.dirty, [id]: mark } };
}

// Sube lo pendiente y luego baja todo. `read`/`write` se usan cada vez: el usuario puede editar mientras tanto.
export async function syncManual(api: ManualApi, read: () => ManualStore, write: (s: ManualStore) => void): Promise<void> {
  for (const [id, m] of Object.entries(read().dirty)) {
    await api.put(id, read().items[id] ?? null);
    const now = read();
    if (now.dirty[id] !== m) continue; // cambió mientras se subía: sigue pendiente
    const dirty = { ...now.dirty };
    delete dirty[id];
    write({ ...now, dirty });
  }
  const before = read().dirty;
  const items = await api.list();
  const now = read();
  // Lo editado durante la descarga conserva su versión local.
  for (const id of Object.keys({ ...before, ...now.dirty })) {
    if (now.items[id]) items[id] = now.items[id];
    else delete items[id];
  }
  write({ items, dirty: now.dirty });
}
