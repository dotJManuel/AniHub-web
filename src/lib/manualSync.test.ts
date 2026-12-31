import { describe, expect, it } from 'vitest';
import { parseStore, syncManual, withChange, type ManualApi, type ManualStore } from './manualSync';
import type { ManualCal } from '../types';

const A: ManualCal = { start: '2027-01-01' };
const B: ManualCal = { start: '2027-02-02' };

function setup(remote: Record<string, ManualCal>, local: ManualStore = parseStore(null)) {
  const box = { local, remote };
  const api: ManualApi = {
    list: async () => ({ ...box.remote }),
    put: async (id, d) => {
      if (d) box.remote[id] = d;
      else delete box.remote[id];
    },
  };
  return { box, api, sync: () => syncManual(api, () => box.local, (s) => (box.local = s)) };
}

describe('syncManual', () => {
  it('trae lo guardado en otro dispositivo y quita lo que allí se borró', async () => {
    const { box, sync } = setup({ 1: A }, { items: { 2: B }, dirty: {} });
    await sync();
    expect(box.local).toEqual({ items: { 1: A }, dirty: {} });
  });
  it('sube cambios y borrados pendientes', async () => {
    const { box, sync } = setup({ 1: A, 3: A }, withChange(withChange(parseStore(null), '2', B), '3', null));
    await sync();
    expect(box.remote).toEqual({ 1: A, 2: B });
    expect(box.local).toEqual({ items: { 1: A, 2: B }, dirty: {} });
  });
  it('si falla la subida, el cambio sigue pendiente', async () => {
    const { box, api, sync } = setup({}, withChange(parseStore(null), '1', A));
    api.put = async () => {
      throw new Error('sin red');
    };
    await expect(sync()).rejects.toThrow('sin red');
    expect(box.local.items).toEqual({ 1: A });
    expect(Object.keys(box.local.dirty)).toEqual(['1']);
  });
  it('no pisa lo que se edita durante la sincronización', async () => {
    const { box, api, sync } = setup({}, withChange(parseStore(null), '1', A));
    const put = api.put;
    api.put = async (id, d) => {
      await put(id, d);
      box.local = withChange(box.local, '1', B);
    };
    await sync();
    expect(box.local.items).toEqual({ 1: B });
    expect(Object.keys(box.local.dirty)).toEqual(['1']);
  });
  it('un almacenamiento dañado equivale a vacío', () => {
    expect(parseStore('{mal')).toEqual({ items: {}, dirty: {} });
  });
});
