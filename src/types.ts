export type ServiceId = 'mal' | 'anilist';
export type MediaType = 'anime' | 'manga';
export type Status = 'WATCHING' | 'PLANNING' | 'COMPLETED' | 'DROPPED' | 'PAUSED' | 'REPEATING';
export type Release = 'releasing' | 'finished' | 'other';

// Próximo episodio a emitir: `at` es el instante (epoch en segundos) en que sale.
export interface NextEpisode {
  episode: number;
  at: number;
}

export interface ListItem {
  provider: ServiceId;
  id: number;
  title: string;
  total: number;
  image: string;
  status: Status;
  release: Release;
  airingEp: number | null;
  next: NextEpisode | null;
  // Solo MAL: próxima emisión estimada por su horario semanal (segundos Unix); no incluye número de episodio.
  nextAt?: number | null;
  progress: number;
  score: number;
}

export interface ServiceList {
  service: ServiceId;
  anime: ListItem[];
  manga: ListItem[];
  errors: string[];
}

export interface Link {
  site: string;
  url: string;
  icon: string;
}

export interface Character {
  name: string;
  role: string;
  image: string;
}

export interface MyEntry {
  status: Status | null;
  score: number;
  scoreMax: number;
  progress: number;
  startDate: string;
  finishDate: string;
}

export interface Detail {
  provider: ServiceId;
  id: number;
  type: MediaType;
  siteUrl: string;
  title: string;
  titles: { romaji: string; english: string; native: string };
  image: string;
  banner: string;
  score: number | null;
  scoreMax: number;
  rank: number | null;
  popularity: number | null;
  members: number | null;
  membersLabel: string;
  status: string;
  release: Release;
  airingEp: number | null;
  next: NextEpisode | null;
  episodes: number | null;
  volumes: number | null;
  format: string;
  season: string;
  genres: string[];
  studios: string[];
  source: string;
  // Fechas de emisión/publicación tal cual las da el sitio (pueden ser parciales: AAAA, AAAA-MM o AAAA-MM-DD).
  startDate: string;
  endDate: string;
  // Estreno (segundos Unix) de lo que aún no sale: exacto en AniList, estimado en MAL (fecha + horario semanal).
  premiereAt: number | null;
  premiereExact: boolean;
  // Próximo horario semanal (segundos Unix) de lo que está en emisión, para mostrar día y hora locales.
  broadcastAt: number | null;
  duration: number | null; // minutos por episodio
  rating: string; // clasificación por edad
  description: string;
  externalLinks: Link[];
  streaming: Link[];
  characters: Character[];
  my: MyEntry;
}

export interface Extras {
  characters: Character[];
  streaming: Link[];
  externalLinks: Link[];
}

export interface EntryInput {
  status: Status;
  score: number;
  progress: number;
  startDate: string;
  finishDate: string;
}

export type NotificationKind = 'episode' | 'site' | 'follow' | 'activity' | 'thread' | 'data' | 'other';

// Los nombres (usuario, título, hilo) vienen tal cual de la API; la frase la arma la UI.
export type NotificationCode =
  | 'airing'
  | 'site'
  | 'follow'
  | 'mention'
  | 'reply'
  | 'like'
  | 'replyLike'
  | 'threadReply'
  | 'dataChange'
  | 'merge'
  | 'deleted';

// Los nombres (usuario, título, hilo) vienen tal cual de la API; la frase la arma la UI.
export interface Notification {
  id: number;
  kind: NotificationKind;
  code: NotificationCode;
  user: string;
  media: string;
  thread: string;
  episode: number | null;
  url: string;
  image: string;
  createdAt: number;
}

export type ScaleSetting = 'orig' | '10' | '100';
export type ThemePref = 'system' | 'light' | 'dark';

// Resultado del buscador global (de un solo sitio: cada sitio es independiente).
export interface SearchResult {
  provider: ServiceId;
  id: number;
  type: MediaType;
  title: string;
  image: string;
  score: number | null; // en la escala nativa del sitio
  format: string;
  year: number | null;
  status: string;
  total: number;
  inList: Status | null; // estado en tu lista, si ya está
}

// Una página (12) de resultados de un tipo, con la señal de si hay más.
export interface SearchPage {
  items: SearchResult[];
  hasMore: boolean;
}

// --- Calendario ---------------------------------------------------------------
// 'air' = lo que veo y está en emisión · 'plan' = planeado con fecha de estreno exacta ·
// 'season' = planeado del que solo se sabe la temporada, el mes o el año (se coloca al inicio, aproximado).
// 'pace' = ya terminado y sin acabar de ver: solo sale si el usuario le pone un ritmo.
export type CalKind = 'air' | 'plan' | 'season' | 'pace';

export interface CalEntry {
  provider: ServiceId;
  id: number;
  title: string;
  image: string; // portada pequeña
  color: string | null; // color dominante de la portada (AniList lo da; en MAL se calcula en la UI)
  kind: CalKind;
  listStatus: Status;
  start: string; // AAAA-MM-DD (día local); en 'season' es el primer día de la temporada/mes/año
  end: string | null; // AAAA-MM-DD; null = un solo día (o sin fin si `open`)
  endEstimated: boolean; // fin calculado con nº de episodios × semanas
  open: boolean; // en emisión sin fin conocido ni nº de episodios
  approx: string; // "Summer 2027", "2027-04", "2027" cuando el inicio es aproximado ('' si es exacto)
  episodes: number | null;
  progress: number;
  // Un horario semanal de referencia (segundos Unix) y el episodio que sale en él (null: MAL no lo dice).
  slotAt: number | null;
  slotEp: number | null;
  premiereAt: number | null; // hora del estreno si se conoce
  premiereExact: boolean;
  format: string;
  duration: number | null;
  source: string;
  // Solo en la vista Mes: este elemento es UN episodio semanal (un día) de un anime en emisión.
  ep?: number | null;
  epLabel?: string; // "EP 9", "EP ~5"
  epLast?: boolean;
  epBack?: boolean; // este episodio es el de regreso de una pausa
  aired?: { ep: number; at: number }[]; // últimos emitidos (historial de AniList), del más viejo al más nuevo
  breaks?: CalBreak[]; // pausas de la emisión, en orden
  airedEp?: number; // último emitido según el historial de AniList, si no anuncia el próximo
  ended?: string; // 'pace': AAAA-MM-DD en que terminó, si se sabe
  noStart?: boolean; // en emisión sin fecha de estreno: `start` es solo el día de hoy
  undated?: boolean; // planeado sin ninguna fecha: solo se coloca si el usuario le pone una
  manual?: { start: boolean; end: boolean; eps: ManualHit[] }; // ajustes del usuario ya aplicados
}

// Fechas puestas a mano por el usuario (hora local). Se guardan en la base de datos de la app, no en el sitio.
export interface ManualEp {
  date: string; // AAAA-MM-DD
  time: string; // HH:MM o '' (usa la hora habitual si se conoce)
  follow: boolean; // los episodios siguientes continúan cada semana desde esta fecha
}
export interface ManualCal {
  start?: string;
  startTime?: string;
  end?: string;
  eps?: Record<string, ManualEp>; // clave: número de episodio
  plan?: PacePlan;
  breaks?: AirBreak[];
}
// Pausa de la emisión puesta por el usuario.
export interface AirBreak {
  from: string; // AAAA-MM-DD: primer día sin episodios
  to?: string; // día en que vuelve; sin él, no se sabe
  ep?: number; // episodio con el que vuelve
  usual?: boolean; // reanudado con el botón: sigue en su día de siempre a partir de `to`
}
// Pausa ya colocada: la del usuario o la que se deduce de las fechas de AniList (`auto`).
export interface CalBreak {
  from: string;
  to: string | null;
  ep: number | null;
  at: number | null; // hora exacta del regreso, si se conoce
  usual: boolean;
  auto: boolean;
}
// Ritmo propio para ver un anime terminado: libre (sin días), cada cierto intervalo o por días de la semana.
export interface PacePlan {
  mode: 'free' | 'every' | 'days';
  n?: number; // every: episodios por sesión
  every?: number; // every: cada cuántos…
  unit?: 'day' | 'week' | 'month';
  days?: number[]; // days: episodios de lunes a domingo
  time?: string; // HH:MM o ''
  from: string; // AAAA-MM-DD desde el que cuenta el ritmo…
  ep: number; // …y episodio que tocaba ese día
  paused?: boolean;
}
export interface ManualHit {
  ep: number;
  at: number; // segundos Unix
  noTime: boolean;
  follow: boolean;
}

// Estados de lista que se pueden ver en "Mi lista" (REPEATING cuenta como "viendo").
export type ListStatus = 'WATCHING' | 'COMPLETED' | 'PAUSED' | 'DROPPED' | 'PLANNING';
export const LIST_STATUSES: ListStatus[] = ['WATCHING', 'COMPLETED', 'PAUSED', 'DROPPED', 'PLANNING'];
