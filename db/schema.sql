-- Fechas del calendario puestas a mano, por cuenta y anime.
-- server/calendar.js crea esta misma tabla sola la primera vez que se usa.
create table if not exists calendar_manual (
  service    text        not null check (service in ('anilist', 'mal')),
  user_id    bigint      not null, -- id numérico de la cuenta en ese sitio
  media_id   integer     not null check (media_id > 0),
  data       jsonb       not null, -- { start, startTime, end, eps: { "3": { date, time, follow } }, plan }
  updated_at timestamptz not null default now(),
  primary key (service, user_id, media_id)
);
