# Arcadia

Arena multijugador pixel art para el navegador. Hasta 4 jugadores entran a la misma partida con un código de invitación, pelean, y en cualquier momento cualquiera puede **proponer una modificación ridícula**: "todos gigantes", "el piso es lava", "patata explosiva", "cada paso deja una bomba"... Una IA la interpreta, la arena cambia **al instante para todos**, y cada cambio publica sus propias **patch notes**.

Hecho para una hackathon de Supabase, así que usa casi todo Supabase.

## Cómo se juega

| Tecla | Acción |
| --- | --- |
| `A` `D` / flechas | moverse |
| `W` `S` | apuntar arriba / abajo |
| `Espacio` | saltar (`S` + `Espacio` baja de plataformas de madera) |
| `J` | disparar |
| `K` | habilidad del personaje |

También funciona con mando (Gamepad API). Pisar la cabeza de otro jugador lo elimina. El último en pie gana la ronda; el primero en llegar a los puntos objetivo gana la partida. El mapa da la vuelta por los bordes.

**Personajes:** Brasa (dash), Sapito (doble salto), Tuerca (martillazo en picada), Niebla (flota), Champi (súper salto), Capitán Cluck (planea). Cada uno con su proyectil.

**Mapas:** Cueva Hongo, Forja Volcánica, Templo Helado, Jardín Flotante.

## Qué usa de Supabase

| Feature | Para qué |
| --- | --- |
| **Auth (Anonymous Sign-Ins)** | Cada jugador tiene un `auth.uid()` real sin registrarse. |
| **Realtime Broadcast** | Tráfico del juego: posiciones, disparos y snapshots del mundo (~20/s). |
| **Realtime Presence** | Quién está conectado y **elección del anfitrión** (el más antiguo). |
| **Realtime Authorization** | Canales privados `room:<CODE>`: RLS en `realtime.messages` solo deja entrar a miembros de la sala. |
| **Postgres Changes** | Las mods nuevas llegan a todos directo desde la tabla `mods`; la lista de salas abiertas se actualiza en vivo. |
| **Postgres + RLS** | `rooms`, `room_players`, `mods`, `match_results`, `profiles`, con políticas por miembro de sala. |
| **RPC (funciones SQL)** | `create_room`, `join_room` (bloqueo de fila: nunca más de 4), `leave_room`, `sync_room_players`, `list_open_rooms`. |
| **Triggers** | Contador de jugadores, rate limit de mods a nivel base de datos, victorias del ranking. |
| **Edge Functions** | `arena-ai`: llama a Claude para interpretar la propuesta y guarda la mod. |
| **Storage** | Bucket público `highlights`: captura automática del final de cada partida. |
| **pg_cron** | Limpia salas abandonadas cada 15 minutos. |
| **Views** | `leaderboard` (security invoker). |

## Cómo "no falla" una partida

- **Autoridad híbrida.** Cada navegador simula su propio jugador (sin lag de input); el anfitrión es dueño de todo lo demás (proyectiles, peligros, muertes, rondas, bots).
- **Migración de anfitrión.** El anfitrión es el jugador más antiguo según Presence. Si se va, el siguiente toma el último snapshot y la partida sigue sin reiniciarse.
- **El reloj del anfitrión no se pausa.** La simulación corre en un Web Worker, así que no se congela si el anfitrión cambia de pestaña.
- **La IA nunca bloquea.** Si Claude tarda, falla o se niega, un intérprete local por palabras clave genera la mod. Si la Edge Function no responde, el cliente usa ese intérprete e inserta la mod directo (RLS lo permite a miembros). Sin red, la mod viaja por Broadcast.
- **Mods acotadas.** La IA no escribe código: llena un esquema de perillas (`supabase/functions/_shared/mods.ts`) que `sanitizeSpec` limita a rangos jugables.
- **Reconexión** con backoff en los canales y asientos que se liberan solos cuando alguien cierra la pestaña.

## Correr en local

```bash
npm install
npm run dev
```

Sin variables de entorno, el juego corre en **modo local**: abre dos pestañas con el mismo link `?sala=XXXXX` y juegan juntos (BroadcastChannel). Útil para probar sin red.

### Con Supabase

1. Crea un proyecto y linkéalo: `supabase link --project-ref <ref>`
2. Aplica el esquema: `supabase db push`
3. Activa **Anonymous Sign-Ins** en Auth > Providers (o `supabase config push`).
4. Despliega la función y su secreto:
   ```bash
   supabase secrets set OPENAI_API_KEY=sk-...      # ChatGPT (gpt-4o-mini, cambiable con OPENAI_MODEL)
   # o bien: supabase secrets set ANTHROPIC_API_KEY=sk-ant-...   (Claude)
   supabase functions deploy arena-ai
   ```
   Opcional: `ARENA_AI_MODEL` para cambiar el modelo (por defecto `claude-opus-5-5`).
5. Copia `.env.example` a `.env.local` con la URL y la publishable key del proyecto.

## Estructura

```
src/game/        motor: física, simulación del anfitrión, render pixel art, mapas, personajes, bots
src/net/         Supabase: identidad, transporte Realtime, API (RPC, Storage, Edge Function)
supabase/        migración SQL, Edge Function arena-ai y el módulo de mods compartido
scripts/         pruebas: simulación headless y dos jugadores en Chrome
```

## Pruebas

```bash
npx tsx scripts/sim-test.ts        # partidas completas con bots y todas las mods en los 4 mapas
node scripts/two-players.mjs .     # dos jugadores en Chrome (necesita npm run dev en :5199)
```
