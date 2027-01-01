# AniHub Web

## Regla principal: AniList y MyAnimeList son independientes

Un usuario puede tener **solo MyAnimeList**, **solo AniList** o los dos. Todo debe funcionar en los tres casos.

- Ninguna función de un sitio puede exigir una cuenta, un token o una llamada del otro.
- Cada sitio usa **solo sus propios datos**. No se cruzan ni se rellenan huecos de uno con datos del otro
  (`src/providers/mal.ts` y `src/providers/anilist.ts` no se llaman entre sí).
- No se mezclan listas, progreso, caché, ritmos ni fechas manuales: todo se guarda por sitio **y** por cuenta.
- Escribir en un sitio (progreso, estado, nota) nunca cambia el otro.
- Si falla o se desconecta un sitio, el otro sigue funcionando igual.
- Si la API de un sitio no da un dato, se muestra "sin dato" o una estimación marcada como aproximada (`~`).
  Nunca se inventa ni se presenta como exacto.

Antes de dar por terminada una función, pruébala con: solo MAL, solo AniList y ambos conectados.
