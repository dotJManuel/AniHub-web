import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { usePref } from '../hooks';
import { ensureMalToken } from './auth';
import { parseStore, syncManual, withChange, type ManualApi, type ManualStore } from './manualSync';
import * as service from './service';
import * as storage from './storage';
import type { ManualCal, ServiceId } from '../types';

const URL_ = '/api/calendar/manual';

// `uid` va en cada petición: si el token ya es de otra cuenta, el servidor la rechaza en vez de mezclar datos.
function apiFor(source: ServiceId, uid: number): ManualApi {
  const call = async (path: string, init: RequestInit = {}) => {
    const token = source === 'mal' ? await ensureMalToken() : storage.getAnilistToken();
    const res = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body || body.error) throw new Error(body?.error || `HTTP ${res.status}`);
    return body;
  };
  return {
    list: async () => (await call(`${URL_}?service=${source}&user=${uid}`)).items || {},
    put: async (id, data) => {
      await call(URL_, { method: 'PUT', body: JSON.stringify({ service: source, user: uid, id: Number(id), data }) });
    },
  };
}

const read = (key: string) => parseStore(storage.getPref(key));
const write = (key: string, s: ManualStore) => {
  storage.setPref(key, JSON.stringify(s));
  window.dispatchEvent(new Event('anihub:storage'));
};

// Una sincronización a la vez por cuenta: así dos guardados seguidos llegan en orden.
const queue = new Map<string, Promise<void>>();
function enqueue(source: ServiceId, uid: number, key: string): Promise<void> {
  const p = (queue.get(key) || Promise.resolve()).catch(() => {}).then(() => syncManual(apiFor(source, uid), () => read(key), (s) => write(key, s)));
  queue.set(key, p);
  return p;
}

// Fechas manuales de la cuenta conectada en `source`. La copia local va por cuenta para no mezclar usuarios.
export function useManualDates(source: ServiceId, connected: boolean) {
  const queryClient = useQueryClient();
  const user = useQuery({ queryKey: ['calManualUser', source], queryFn: () => service.getUser(source), enabled: connected, staleTime: Infinity });
  const uid = connected ? user.data?.id : undefined;
  const key = `calManual:${source}:${uid ?? 'none'}`;
  const [raw] = usePref(key, '');
  const store = useMemo(() => parseStore(raw), [raw]);
  const { refetch, isError } = useQuery({
    queryKey: ['calManual', source, uid],
    queryFn: async () => {
      try {
        await enqueue(source, uid!, key);
      } catch (e) {
        if ((e as Error).message === 'user_mismatch') {
          // La cuenta cambió (p. ej. en otra pestaña): se olvida la anterior y se vuelve a pedir todo.
          if (source === 'mal') storage.setMalUser(null);
          else storage.setAnilistUser(null);
          void queryClient.resetQueries();
        }
        throw e;
      }
      return Date.now();
    },
    enabled: uid != null,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
  const save = useCallback(
    (id: number, data: ManualCal | null) => {
      write(key, withChange(read(key), String(id), data));
      void refetch({ cancelRefetch: true });
    },
    [key, refetch],
  );
  return { manual: store.items, ready: uid != null, failed: isError || user.isError, save, retry: () => void (uid != null ? refetch() : user.refetch()) };
}
