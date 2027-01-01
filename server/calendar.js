// Fechas manuales del calendario, guardadas en Postgres (DATABASE_URL).
//
//   GET /api/calendar/manual?service=anilist|mal&user=<id>        -> { items: { "<id>": ManualCal } }
//   PUT /api/calendar/manual  { service, user, id, data | null }  -> guarda, o borra si data es null
//
// La app no tiene usuarios propios: la identidad se comprueba con el token del sitio (Authorization), que
// se usa para preguntar "quién soy" a AniList o MAL y nunca se guarda. `user` es solo la cuenta que el cliente
// cree tener: si no es la dueña del token (cambió de cuenta) se responde 409 y no se lee ni se escribe nada.
import { createHash } from 'node:crypto';
import postgres from 'postgres';
import { json, sameOrigin } from './mal.js';

// La extensión AniHub (ID fijo por la `key` de su manifest) usa la misma API que la web.
const EXTENSION = 'chrome-extension://ndknemiipkmnopdklkgojkdbgnpjpgdj';

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_BODY = 200_000;
const MAX_EPS = 2000;
const MAX_BREAKS = 50;
const MAX_ITEMS = 3000; // animes con ajustes por cuenta
const TOKEN_TTL = 10 * 60_000;

// Igual que db/schema.sql.
const SCHEMA = `create table if not exists calendar_manual (
  service text not null check (service in ('anilist', 'mal')),
  user_id bigint not null,
  media_id integer not null check (media_id > 0),
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (service, user_id, media_id)
)`;

let client = null;
let clientUrl = '';
function connect(url) {
  if (!client || clientUrl !== url) {
    // prepare: false permite usar la URL con pool (Neon, Supabase). Una conexión basta por función.
    client = postgres(url, { max: 1, prepare: false, idle_timeout: 20, connect_timeout: 10, onnotice: () => {} });
    clientUrl = url;
  }
  return client;
}

async function run(url, text, params) {
  const sql = connect(url);
  try {
    return await sql.unsafe(text, params);
  } catch (e) {
    if (e?.code !== '42P01') throw e; // la tabla aún no existe: se crea y se repite
    await sql.unsafe(SCHEMA);
    return sql.unsafe(text, params);
  }
}

// Ritmo propio de un anime terminado (PacePlan en src/types.ts).
const int = (x, min, max) => Number.isInteger(x) && x >= min && x <= max;
function cleanPlan(p) {
  if (!p || typeof p !== 'object' || !DAY.test(p.from) || !int(p.ep, 1, 99_999) || (p.time && !TIME.test(p.time))) return undefined;
  const out = { mode: p.mode, from: p.from, ep: p.ep, time: p.time || '', ...(p.paused === true ? { paused: true } : {}) };
  if (p.mode === 'free') return out;
  if (p.mode === 'every') {
    if (!int(p.n, 1, 99) || !int(p.every, 1, 365) || !['day', 'week', 'month'].includes(p.unit)) return undefined;
    return { ...out, n: p.n, every: p.every, unit: p.unit };
  }
  if (p.mode !== 'days' || !Array.isArray(p.days) || p.days.length !== 7 || !p.days.every((n) => int(n, 0, 99)) || !p.days.some(Boolean)) return undefined;
  return { ...out, days: p.days };
}

// Pausas de la emisión (AirBreak en src/types.ts).
function cleanBreaks(list) {
  if (!Array.isArray(list) || list.length > MAX_BREAKS) return undefined;
  const out = [];
  for (const b of list) {
    if (!b || !DAY.test(b.from) || (b.to != null && (!DAY.test(b.to) || b.to <= b.from)) || (b.ep != null && !int(b.ep, 1, 99_999))) return undefined;
    out.push({ from: b.from, ...(b.to ? { to: b.to } : {}), ...(b.ep ? { ep: b.ep } : {}), ...(b.usual === true ? { usual: true } : {}) });
  }
  return out;
}

// Deja solo los campos conocidos y con formato válido; undefined si algo no lo es.
export function cleanManual(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return undefined;
  const out = {};
  if (d.start) {
    if (!DAY.test(d.start) || (d.startTime && !TIME.test(d.startTime))) return undefined;
    out.start = d.start;
    out.startTime = d.startTime || '';
  }
  if (d.end) {
    if (!DAY.test(d.end)) return undefined;
    out.end = d.end;
  }
  if (d.eps !== undefined) {
    if (!d.eps || typeof d.eps !== 'object') return undefined;
    const list = Object.entries(d.eps);
    if (list.length > MAX_EPS) return undefined;
    const eps = {};
    for (const [n, e] of list) {
      if (!/^[1-9]\d{0,4}$/.test(n) || !e || !DAY.test(e.date) || (e.time && !TIME.test(e.time))) return undefined;
      eps[n] = { date: e.date, time: e.time || '', follow: e.follow === true };
    }
    if (list.length) out.eps = eps;
  }
  if (d.plan !== undefined) {
    const plan = cleanPlan(d.plan);
    if (!plan) return undefined;
    out.plan = plan;
  }
  if (d.breaks !== undefined) {
    const breaks = cleanBreaks(d.breaks);
    if (!breaks) return undefined;
    if (breaks.length) out.breaks = breaks;
  }
  return Object.keys(out).length ? out : undefined;
}

// Quién es el dueño del token según el propio sitio. Se recuerda unos minutos (solo la huella del token).
const known = new Map();
async function userOf(service, auth) {
  const key = createHash('sha256').update(`${service}\n${auth}`).digest('hex');
  const hit = known.get(key);
  if (hit && hit.until > Date.now()) return hit.id;
  const res =
    service === 'anilist'
      ? await fetch('https://graphql.anilist.co', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: auth },
          body: JSON.stringify({ query: '{ Viewer { id } }' }),
        })
      : await fetch('https://api.myanimelist.net/v2/users/@me', { headers: { Authorization: auth } });
  if (res.status === 429 || res.status >= 500) throw new Error('site_unavailable');
  const body = await res.json().catch(() => null);
  const id = service === 'anilist' ? body?.data?.Viewer?.id : body?.id;
  if (!res.ok || !Number.isSafeInteger(id) || id <= 0) return null;
  if (known.size > 500) known.clear();
  known.set(key, { id, until: Date.now() + TOKEN_TTL });
  return id;
}

export async function handleManual(request, env) {
  if (request.method !== 'GET' && request.method !== 'PUT') return json({ error: 'method_not_allowed' }, 405);
  if (request.headers.get('Origin') !== EXTENSION && !sameOrigin(request)) return json({ error: 'origin_not_allowed' }, 403);
  if (!env.DATABASE_URL) return json({ error: 'database_not_configured' }, 503);
  const auth = request.headers.get('Authorization') || '';
  if (!/^Bearer \S+$/.test(auth)) return json({ error: 'unauthorized' }, 401);

  const query = new URL(request.url).searchParams;
  let service = query.get('service');
  let expected = query.get('user');
  let id = 0;
  let data = null;
  if (request.method === 'PUT') {
    const text = await request.text();
    if (text.length > MAX_BODY) return json({ error: 'too_large' }, 413);
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return json({ error: 'invalid_json' }, 400);
    }
    service = body?.service;
    expected = body?.user;
    id = body?.id;
    if (!Number.isInteger(id) || id < 1 || id > 2147483647) return json({ error: 'invalid_id' }, 400);
    data = body.data === null ? null : cleanManual(body.data);
    if (data === undefined) return json({ error: 'invalid_data' }, 400);
  }
  if (service !== 'anilist' && service !== 'mal') return json({ error: 'invalid_service' }, 400);

  let user;
  try {
    user = await userOf(service, auth);
  } catch {
    return json({ error: 'site_unavailable' }, 502);
  }
  if (!user) return json({ error: 'unauthorized' }, 401);
  if (expected != null && Number(expected) !== user) return json({ error: 'user_mismatch' }, 409);

  const url = env.DATABASE_URL;
  try {
    if (request.method === 'GET') {
      const rows = await run(url, 'select media_id, data from calendar_manual where service = $1 and user_id = $2', [service, user]);
      return json({ items: Object.fromEntries(rows.map((r) => [r.media_id, r.data])) });
    }
    if (!data) {
      await run(url, 'delete from calendar_manual where service = $1 and user_id = $2 and media_id = $3', [service, user, id]);
      return json({ ok: true });
    }
    const rows = await run(
      url,
      `insert into calendar_manual (service, user_id, media_id, data)
       select $1::text, $2::bigint, $3::integer, $4::text::jsonb
       where (select count(*) from calendar_manual where service = $1::text and user_id = $2::bigint and media_id <> $3::integer) < ${MAX_ITEMS}
       on conflict (service, user_id, media_id) do update set data = excluded.data, updated_at = now()
       returning media_id`,
      [service, user, id, JSON.stringify(data)],
    );
    return rows.length ? json({ ok: true }) : json({ error: 'too_many_items' }, 409);
  } catch (e) {
    console.error('calendar_manual', e?.code || e?.message);
    return json({ error: 'database_error' }, 500);
  }
}
