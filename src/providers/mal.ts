// Provider de MyAnimeList (API v2 REST), siempre a través del proxy (sin CORS en MAL).
import { PROXY_URL } from '../config';
import { jstToUnix, nextBroadcastAt } from '../lib/format';
import { ensureMalToken } from '../lib/auth';
import { tr } from '../lib/i18n';
import { dayKey, toCalEntry } from '../lib/calendar';
import type {
  CalEntry,
  Detail,
  EntryInput,
  Extras,
  ListItem,
  ListStatus,
  MediaType,
  Release,
  SearchPage,
  Status,
} from '../types';

const FROM_MAL: Record<string, Status> = {
  watching: 'WATCHING',
  reading: 'WATCHING',
  completed: 'COMPLETED',
  on_hold: 'PAUSED',
  dropped: 'DROPPED',
  plan_to_watch: 'PLANNING',
  plan_to_read: 'PLANNING',
};

function toMalStatus(canonical: Status, type: MediaType): string {
  switch (canonical) {
    case 'WATCHING':
    case 'REPEATING':
      return type === 'anime' ? 'watching' : 'reading';
    case 'COMPLETED':
      return 'completed';
    case 'PAUSED':
      return 'on_hold';
    case 'DROPPED':
      return 'dropped';
    case 'PLANNING':
    default:
      return type === 'anime' ? 'plan_to_watch' : 'plan_to_read';
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
async function apiFetch(path: string, opts: { method?: string; body?: string } = {}): Promise<any> {
  const token = await ensureMalToken();
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (opts.body) headers['Content-Type'] = 'application/x-www-form-urlencoded';
  // La ruta de MAL va en `_p` y su query string se reenvía tal cual.
  const [p, query = ''] = path.split('?');
  const res = await fetch(`${PROXY_URL}/api/mal/proxy?_p=${encodeURIComponent(p)}${query ? `&${query}` : ''}`, {
    method: opts.method || 'GET',
    headers,
    body: opts.body,
  });
  const text = await res.text();
  let json: any;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(tr('err.malUnexpected'));
  }
  if (json.error) throw new Error(json.message || json.error);
  return json;
}

function releaseOf(status: string): Release {
  if (status === 'currently_airing' || status === 'currently_publishing') return 'releasing';
  if (status === 'finished_airing' || status === 'finished') return 'finished';
  return 'other';
}

// Lista de un estado (anime o manga) del usuario, última actualización primero. MAL entrega hasta
// 1 000 por petición: se pide por páginas (offset) mientras haya más.
export async function getByStatus(type: MediaType, status: ListStatus): Promise<ListItem[]> {
  const listPath = type === 'anime' ? 'animelist' : 'mangalist';
  const malStatus = toMalStatus(status, type);
  const fields =
    type === 'anime'
      ? 'list_status,num_episodes,status,main_picture,alternative_titles,broadcast'
      : 'list_status,num_chapters,status,main_picture,alternative_titles';
  const items: ListItem[] = [];
  for (let offset = 0; offset < 5000; offset += 1000) {
    const data = await apiFetch(
      `/users/@me/${listPath}?status=${malStatus}&sort=list_updated_at&limit=1000&offset=${offset}&nsfw=true&fields=${fields}`,
    );
    for (const row of data.data || []) {
      const node = row.node;
      const ls = row.list_status || {};
      items.push({
        provider: 'mal',
        id: node.id,
        title: node.title,
        total: (type === 'anime' ? node.num_episodes : node.num_chapters) || 0,
        image: node.main_picture?.large || node.main_picture?.medium || '',
        status: FROM_MAL[ls.status] || 'WATCHING',
        airingEp: null,
        next: null,
        nextAt: type === 'anime' && node.status === 'currently_airing' ? nextBroadcastAt(node.broadcast) : null,
        release: releaseOf(node.status),
        progress: (type === 'anime' ? ls.num_episodes_watched : ls.num_chapters_read) || 0,
        score: ls.score || 0,
      });
    }
    if (!data.paging?.next) break;
  }
  return items;
}

export const getCurrent = (type: MediaType) => getByStatus(type, 'WATCHING');

// --- Calendario: viendo + en emisión, planeados sin estrenar y terminados por ver ---------------------------------

const CAL_FIELDS =
  'list_status,num_episodes,status,main_picture,start_date,end_date,start_season,broadcast,media_type,source,average_episode_duration';

export async function getCalendar(): Promise<CalEntry[]> {
  const out: CalEntry[] = [];
  for (const malStatus of ['watching', 'plan_to_watch']) {
    for (let offset = 0; offset < 5000; offset += 1000) {
      const data = await apiFetch(
        `/users/@me/animelist?status=${malStatus}&limit=1000&offset=${offset}&nsfw=true&fields=${CAL_FIELDS}`,
      );
      for (const row of data.data || []) {
        const n = row.node;
        if (!['currently_airing', 'not_yet_aired', 'finished_airing'].includes(n.status)) continue;
        const ls = row.list_status || {};
        const airing = n.status === 'currently_airing';
        // MAL no da el horario del ep. 1: fecha de estreno + hora de emisión (JST) como estimación.
        const premiereAt = n.status !== 'not_yet_aired' ? null : jstToUnix(n.start_date, n.broadcast?.start_time);
        // La fecha de estreno también es de Japón: con la hora de emisión se pasa al día local.
        const firstAt = airing ? jstToUnix(n.start_date, n.broadcast?.start_time) : null;
        const entry = toCalEntry({
          provider: 'mal',
          id: n.id,
          title: n.title,
          image: n.main_picture?.medium || n.main_picture?.large || '',
          color: null,
          listStatus: FROM_MAL[ls.status] || 'WATCHING',
          media: statusCode(n.status),
          startDate: firstAt ? dayKey(new Date(firstAt * 1000)) : n.start_date || '',
          endDate: n.end_date || '',
          season: n.start_season ? { season: n.start_season.season, year: n.start_season.year } : null,
          episodes: n.num_episodes || null,
          progress: ls.num_episodes_watched || 0,
          slotAt: airing ? nextBroadcastAt(n.broadcast) : premiereAt,
          slotEp: airing ? null : premiereAt ? 1 : null,
          premiereAt,
          premiereExact: false,
          format: n.media_type ? String(n.media_type).replace(/_/g, ' ').toUpperCase() : '',
          duration: n.average_episode_duration ? Math.round(n.average_episode_duration / 60) : null,
          source: n.source ? String(n.source).replace(/_/g, ' ') : '',
        });
        if (entry) out.push(entry);
      }
      if (!data.paging?.next) break;
    }
  }
  return out;
}

export async function save(id: number, type: MediaType, progress: number, status: Status) {
  const field = type === 'anime' ? 'num_watched_episodes' : 'num_chapters_read';
  const body = new URLSearchParams({
    status: toMalStatus(status, type),
    [field]: String(progress),
  }).toString();
  return apiFetch(`/${type}/${id}/my_list_status`, { method: 'PUT', body });
}

function cap(s: string) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}
// Los estados de MAL se pasan a los mismos códigos que usa AniList (la UI los traduce).
function statusCode(s: string) {
  const map: Record<string, string> = {
    currently_airing: 'RELEASING',
    currently_publishing: 'RELEASING',
    finished_airing: 'FINISHED',
    finished: 'FINISHED',
    not_yet_aired: 'NOT_YET_RELEASED',
    not_yet_published: 'NOT_YET_RELEASED',
    on_hiatus: 'HIATUS',
    discontinued: 'DISCONTINUED',
  };
  return map[s] || s || '';
}

// Jikan: API no oficial de MAL (sí tiene CORS). La API oficial no expone
// personajes ni enlaces de streaming/externos.
async function jikan(path: string): Promise<any> {
  const res = await fetch(`https://api.jikan.moe/v4${path}`);
  if (!res.ok) throw new Error(`Jikan ${res.status}`);
  return res.json();
}

export async function getExtras(id: number, type: MediaType): Promise<Extras> {
  const out: Extras = { characters: [], streaming: [], externalLinks: [] };
  const [chars, stream, ext] = await Promise.allSettled([
    jikan(`/${type}/${id}/characters`),
    type === 'anime' ? jikan(`/anime/${id}/streaming`) : Promise.resolve(null),
    jikan(`/${type}/${id}/external`),
  ]);
  if (chars.status === 'fulfilled' && chars.value?.data) {
    out.characters = chars.value.data.slice(0, 12).map((c: any) => ({
      name: c.character?.name || '',
      role: c.role || '',
      image: c.character?.images?.jpg?.image_url || '',
    }));
  }
  if (stream.status === 'fulfilled' && stream.value?.data) {
    out.streaming = stream.value.data.map((s: any) => ({ site: s.name, url: s.url, icon: '' }));
  }
  if (ext.status === 'fulfilled' && ext.value?.data) {
    out.externalLinks = ext.value.data.map((e: any) => ({ site: e.name, url: e.url, icon: '' }));
  }
  return out;
}

// Clasificación por edad de MAL (códigos de la API) a su etiqueta habitual.
const RATING: Record<string, string> = { g: 'G', pg: 'PG', pg_13: 'PG-13', r: 'R-17+', 'r+': 'R+', rx: 'Rx' };

export async function getDetail(id: number, type: MediaType): Promise<Detail> {
  const common =
    'id,title,main_picture,alternative_titles,start_date,end_date,synopsis,mean,rank,' +
    'popularity,num_list_users,genres,media_type,status,rating,source,studios,my_list_status';
  const fields = type === 'anime' ? `${common},num_episodes,start_season,broadcast,average_episode_duration` : `${common},num_chapters,num_volumes`;
  const m = await apiFetch(`/${type}/${id}?fields=${fields}`);
  const ls = m.my_list_status || {};
  return {
    provider: 'mal',
    id: m.id,
    type,
    siteUrl: `https://myanimelist.net/${type}/${m.id}`,
    title: m.title,
    titles: {
      romaji: m.alternative_titles?.ja || '',
      english: m.alternative_titles?.en || '',
      native: '',
    },
    image: m.main_picture?.large || m.main_picture?.medium || '',
    banner: '',
    score: m.mean ?? null,
    scoreMax: 10,
    rank: m.rank ?? null,
    popularity: m.popularity ?? null,
    members: m.num_list_users ?? null,
    membersLabel: 'Members',
    status: statusCode(m.status),
    release: releaseOf(m.status),
    airingEp: null,
    next: null,
    episodes: (type === 'anime' ? m.num_episodes : m.num_chapters) || null,
    volumes: m.num_volumes || null,
    format: m.media_type ? String(m.media_type).toUpperCase() : '',
    season: m.start_season ? `${cap(m.start_season.season)} ${m.start_season.year}` : '',
    genres: (m.genres || []).map((g: any) => g.name),
    studios: (m.studios || []).map((s: any) => s.name),
    source: m.source ? String(m.source).replace(/_/g, ' ') : '',
    startDate: m.start_date || '',
    endDate: m.end_date || '',
    // MAL no da el horario del episodio 1: se estima con la fecha de estreno + la hora de emisión (JST).
    premiereAt: m.status === 'not_yet_aired' ? jstToUnix(m.start_date, m.broadcast?.start_time) : null,
    premiereExact: false,
    broadcastAt: type === 'anime' && m.status === 'currently_airing' ? nextBroadcastAt(m.broadcast) : null,
    duration: m.average_episode_duration ? Math.round(m.average_episode_duration / 60) : null,
    rating: RATING[m.rating] || '',
    description: m.synopsis || '',
    externalLinks: [],
    streaming: [],
    characters: [],
    my: {
      status: FROM_MAL[ls.status] || null,
      score: ls.score || 0,
      scoreMax: 10,
      progress: (type === 'anime' ? ls.num_episodes_watched : ls.num_chapters_read) || 0,
      startDate: ls.start_date || '',
      finishDate: ls.finish_date || '',
    },
  };
}

export async function saveEntry(id: number, type: MediaType, entry: EntryInput) {
  const field = type === 'anime' ? 'num_watched_episodes' : 'num_chapters_read';
  const body = new URLSearchParams({
    status: toMalStatus(entry.status, type),
    score: String(Number(entry.score) || 0),
    [field]: String(Number(entry.progress) || 0),
    start_date: entry.startDate || '',
    finish_date: entry.finishDate || '',
  }).toString();
  return apiFetch(`/${type}/${id}/my_list_status`, { method: 'PUT', body });
}

// Total de animes del perfil de MAL ("Total Entries").
export async function getAnimeTotal(): Promise<number> {
  const me = await apiFetch('/users/@me?fields=anime_statistics');
  return Number(me.anime_statistics?.num_items) || 0;
}

// Usuario conectado (para mostrar @nombre en Ajustes).
export async function getMe(): Promise<{ id: number; name: string }> {
  const me = await apiFetch('/users/@me');
  return { id: me.id, name: me.name };
}

// --- Buscador global ----------------------------------------------------------

const SEARCH_PAGE_SIZE = 12;

// Una página de resultados de un tipo en MyAnimeList (solo MAL; no se cruza con AniList).
// La API de MAL exige al menos 3 caracteres.
export async function searchPage(q: string, type: MediaType, page: number): Promise<SearchPage> {
  const fields =
    'mean,media_type,status,start_date,my_list_status,' + (type === 'anime' ? 'num_episodes' : 'num_chapters');
  const offset = (page - 1) * SEARCH_PAGE_SIZE;
  const data = await apiFetch(
    `/${type}?q=${encodeURIComponent(q)}&limit=${SEARCH_PAGE_SIZE}&offset=${offset}&fields=${fields}`,
  );
  return {
    items: (data.data || []).map((row: any) => {
      const n = row.node;
      return {
        provider: 'mal' as const,
        id: n.id as number,
        type,
        title: n.title as string,
        image: (n.main_picture?.large || n.main_picture?.medium || '') as string,
        score: (n.mean ?? null) as number | null,
        format: n.media_type ? String(n.media_type).replace(/_/g, ' ').toUpperCase() : '',
        year: n.start_date ? Number(String(n.start_date).slice(0, 4)) || null : null,
        status: statusCode(n.status),
        total: ((type === 'anime' ? n.num_episodes : n.num_chapters) || 0) as number,
        inList: FROM_MAL[n.my_list_status?.status] || null,
      };
    }),
    hasMore: !!data.paging?.next,
  };
}
