// Edge Function: the "game master" AI.
//   action "interpret": a player's idea -> validated ModSpec -> row in public.mods
//                       (Postgres Changes then pushes it to every player instantly)
//   action "suggest":   one ridiculous idea for the room to try
//
// If Claude is slow, refuses or fails, the deterministic local interpreter
// takes over, so a proposal ALWAYS changes the arena.

import Anthropic from 'npm:@anthropic-ai/sdk';
import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  FLOOR_KINDS,
  GIFT_ITEMS,
  interpretLocally,
  RAIN_ORIGINS,
  RIDICULOUS_IDEAS,
  sanitizeSpec,
  SHAPES,
  TRAIL_KINDS,
  type ModSpec,
} from '../_shared/mods.ts';

const MODEL = Deno.env.get('ARENA_AI_MODEL') ?? 'claude-opus-5-5';

// Provider: an OpenAI key (OPENAI_API_KEY, or an "sk-proj-"/"sk-" key stored as
// ANTHROPIC_API_KEY) uses ChatGPT; an "sk-ant-" key uses Claude.
const RAW_ANTHROPIC = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
const OPENAI_KEY = Deno.env.get('OPENAI_API_KEY') ?? (RAW_ANTHROPIC && !RAW_ANTHROPIC.startsWith('sk-ant-') ? RAW_ANTHROPIC : '');
const ANTHROPIC_KEY = RAW_ANTHROPIC.startsWith('sk-ant-') ? RAW_ANTHROPIC : '';
const OPENAI_MODEL = Deno.env.get('OPENAI_MODEL') ?? 'gpt-4o-mini';
let lastError = '';

/** ChatGPT with a strict JSON schema; returns the parsed object or null. */
async function openaiJson(system: string, user: string, name: string, schema: Record<string, unknown>): Promise<any | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12_000);
  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { Authorization: `Bearer ${OPENAI_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: OPENAI_MODEL,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        response_format: { type: 'json_schema', json_schema: { name, strict: true, schema } },
      }),
    });
    if (!res.ok) {
      lastError = `openai ${res.status}: ${(await res.text()).slice(0, 200)}`;
      return null;
    }
    const data = await res.json();
    const msg = data?.choices?.[0]?.message;
    if (!msg || msg.refusal || !msg.content) return null;
    return JSON.parse(msg.content);
  } finally {
    clearTimeout(timer);
  }
}

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const num = { type: 'number' };
const nullable = (s: Record<string, unknown>) => ({ anyOf: [s, { type: 'null' }] });
const obj = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

const MOD_SCHEMA = obj({
  title: { type: 'string' },
  announcer: { type: 'string' },
  patchNotes: { type: 'array', items: { type: 'string' } },
  clearAll: { type: 'boolean' },
  physics: obj({
    gravity: num, moveSpeed: num, jump: num, friction: num, playerScale: num,
    timeScale: num, projectileSpeed: num, wind: num, extraJumps: { type: 'integer' }, knockback: num,
  }),
  floor: nullable({ type: 'string', enum: [...FLOOR_KINDS] }),
  risingLava: { type: 'boolean' },
  trail: nullable(obj({ kind: { type: 'string', enum: [...TRAIL_KINDS] }, every: num })),
  hotPotato: nullable(obj({ fuse: num })),
  rain: nullable(
    obj({
      shape: { type: 'string', enum: [...SHAPES] },
      color: { type: 'string' },
      size: num,
      rate: num,
      origin: { type: 'string', enum: [...RAIN_ORIGINS] },
      lethal: { type: 'boolean' },
      explodes: { type: 'boolean' },
      bounce: num,
      homing: { type: 'boolean' },
      gravity: num,
    }),
  ),
  controls: obj({ invertX: { type: 'boolean' }, autoJump: { type: 'boolean' } }),
  visual: obj({ darkness: num, tint: nullable({ type: 'string' }), shake: num, upsideDown: { type: 'boolean' } }),
  players: obj({ explodeOnDeath: { type: 'boolean' }, ghostShots: { type: 'boolean' }, shotsBounce: { type: 'boolean' } }),
  cyberAttack: { type: 'boolean' },
  lootRain: { type: 'boolean' },
  giveAll: nullable({ type: 'string', enum: [...GIFT_ITEMS] }),
  durationSec: nullable(num),
});

const SYSTEM = `Eres el "Game Master" de Arcadia, un juego de arena pixel art para 2 a 4 jugadores en tiempo real.
Los jugadores proponen modificaciones absurdas y tú las traduces a ajustes del motor. La arena cambia al instante, en plena partida.

Solo puedes usar estos controles (todo lo demás no existe):
- physics: multiplicadores donde 1 = normal. gravity 0.45-1.8, moveSpeed 0.6-1.6, jump 0.7-1.5, friction 0.12-2 (bajo = resbaloso),
  playerScale 0.6-1.7 (tamaño de los personajes), timeScale 0.7-1.3 (velocidad del tiempo), projectileSpeed 0.6-1.8,
  knockback 0.5-2 (empuje de explosiones). wind en px/s² de -220 a 220 (0 = sin viento). extraJumps 0-2 (saltos extra en el aire).
- floor: tipo de superficie de la roca: normal, lava (tocarla mata; las plataformas de madera son seguras), ice, bouncy,
  sticky, conveyor_left, conveyor_right. null = no cambiar.
- risingLava: la lava sube desde abajo.
- trail: al caminar se suelta algo cada "every" segundos (0.25-5): bomb (explota), fire (mata al tocar), slime (frena),
  flower (decorativa), banana (hace resbalar). null = nada.
- hotPotato: patata explosiva que pasa de jugador en jugador al tocarse; fuse 4-30 segundos. null = no.
- rain: objetos que aparecen solos. shape: ${SHAPES.join(', ')}. color "#rrggbb", size 4-28 px, rate 0.2-6 por segundo,
  origin sky|sides|center, lethal, explodes, bounce 0-1.1, homing (persiguen jugadores), gravity 0-3. null = nada.
- controls: invertX (izquierda/derecha invertidos), autoJump (todos saltan sin parar).
- visual: darkness 0-0.92, tint "#rrggbb" o null, shake 0-1, upsideDown (cámara de cabeza).
- players: explodeOnDeath, ghostShots (proyectiles atraviesan paredes), shotsBounce (rebotan).
- cyberAttack: oleadas de amenazas digitales (phishing disfrazado de objetos, malware en cofres, candados de contraseña
  débil, grietas de vulnerabilidad) que hay que identificar para vencer.
- lootRain: muchos más cofres, armas y pociones.
- giveAll: power-up instantáneo para todos al aplicar la mod: potion (vida), shield (resistencia), battery (energía),
  triple / rapid / heavy (armas), boots (velocidad), power (daño), coin, key. null = nada.
- durationSec: cuánto dura el efecto, 15-90 segundos (normalmente 30-60). Los efectos que marean duran 20 como máximo.
- clearAll: true solo si piden explícitamente volver a la normalidad / quitar todo.

Reglas:
1. Interpreta la intención con creatividad: si piden algo que no existe literalmente ("modo gelatina", "todos borrachos"),
   combínalo con los controles disponibles para lograr el efecto más gracioso posible.
2. Debe seguir siendo jugable y divertido: cambia 1 a 3 cosas como máximo, con valores moderados. Que el efecto se note, pero que se pueda seguir peleando.
3. Deja en neutro (1, 0, false, null) lo que no tenga que ver con la propuesta.
4. title: nombre corto y épico del parche (máximo 6 palabras). announcer: grito corto en MAYÚSCULAS (máximo 4 palabras).
5. patchNotes: de 2 a 4 notas de parche estilo videojuego, en español, graciosas pero precisas con los números reales
   que pusiste (por ejemplo "Gravedad reducida un 60%. Los jugadores ahora flotan como malvaviscos.").
6. Si la propuesta es ofensiva o no tiene sentido, haz algo inofensivo y absurdo, y búrlate amablemente en las notas.`;

let anthropic: Anthropic | null = null;
function client() {
  anthropic ??= new Anthropic({ apiKey: ANTHROPIC_KEY, timeout: 12_000, maxRetries: 1 });
  return anthropic;
}

async function interpretWithClaude(prompt: string): Promise<ModSpec | null> {
  if (OPENAI_KEY) {
    const out = await openaiJson(SYSTEM, `Propuesta del jugador: """${prompt}"""`, 'mod', MOD_SCHEMA);
    return out ? sanitizeSpec(out) : null;
  }
  if (!ANTHROPIC_KEY) return null;
  const res = await client().messages.create({
    model: MODEL,
    max_tokens: 4000,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: MOD_SCHEMA } },
    system: SYSTEM,
    messages: [{ role: 'user', content: `Propuesta del jugador: """${prompt}"""` }],
  } as Anthropic.MessageCreateParamsNonStreaming);
  if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') return null;
  const text = res.content.find((b) => b.type === 'text');
  if (!text || text.type !== 'text') return null;
  return sanitizeSpec(JSON.parse(text.text));
}

const SUGGEST_SYSTEM =
  'Eres el Game Master de Arcadia, un juego de arena pixel art. Propón UNA modificación ridícula y divertida ' +
  'para la arena, en español, máximo 14 palabras, sin comillas. Puede mezclar gravedad, tamaños, pisos de lava/hielo, ' +
  'lluvias de objetos absurdos, patatas explosivas, bombas al caminar, viento, oscuridad, power-ups para todos o controles invertidos.';

async function suggestWithClaude(recent: string[]): Promise<string | null> {
  const ask = recent.length
    ? `Ya se usaron estas ideas, no las repitas:\n- ${recent.slice(-8).join('\n- ')}\nDame una nueva.`
    : 'Dame una idea.';
  if (OPENAI_KEY) {
    const out = await openaiJson(SUGGEST_SYSTEM, ask, 'idea', obj({ idea: { type: 'string' } }));
    const idea = String(out?.idea ?? '').trim();
    return idea ? idea.slice(0, 200) : null;
  }
  if (!ANTHROPIC_KEY) return null;
  const res = await client().messages.create({
    model: MODEL,
    max_tokens: 2000,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: obj({ idea: { type: 'string' } }) } },
    system:
      'Eres el Game Master de Arcadia, un juego de arena pixel art. Propón UNA modificación ridícula y divertida ' +
      'para la arena, en español, máximo 14 palabras, sin comillas. Puede mezclar gravedad, tamaños, pisos de lava/hielo, ' +
      'lluvias de objetos absurdos, patatas explosivas, bombas al caminar, viento, oscuridad o controles invertidos.',
    messages: [
      {
        role: 'user',
        content: recent.length
          ? `Ya se usaron estas ideas, no las repitas:\n- ${recent.slice(-8).join('\n- ')}\nDame una nueva.`
          : 'Dame una idea.',
      },
    ],
  } as Anthropic.MessageCreateParamsNonStreaming);
  if (res.stop_reason === 'refusal') return null;
  const text = res.content.find((b) => b.type === 'text');
  if (!text || text.type !== 'text') return null;
  const idea = String(JSON.parse(text.text).idea ?? '').trim();
  return idea ? idea.slice(0, 200) : null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  // Act as the calling user: RLS decides whether they belong to the room.
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) return json({ error: 'not authenticated' }, 401);

  let body: { action?: string; roomId?: string; prompt?: string; author?: string; recent?: string[] };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad json' }, 400);
  }

  if (body.action === 'suggest') {
    let idea: string | null = null;
    try {
      idea = await suggestWithClaude(Array.isArray(body.recent) ? body.recent.map(String) : []);
    } catch (e) {
      console.error('suggest failed', e);
    }
    return json({ idea: idea ?? RIDICULOUS_IDEAS[Math.floor(Math.random() * RIDICULOUS_IDEAS.length)], source: idea ? 'ai' : 'fallback' });
  }

  if (body.action !== 'interpret') return json({ error: 'unknown action' }, 400);
  const prompt = String(body.prompt ?? '').trim().slice(0, 200);
  if (!prompt || !body.roomId) return json({ error: 'prompt and roomId required' }, 400);

  let spec: ModSpec | null = null;
  let source: 'ai' | 'fallback' = 'ai';
  try {
    spec = await interpretWithClaude(prompt);
  } catch (e) {
    console.error('claude failed', e);
  }
  if (!spec) {
    spec = interpretLocally(prompt);
    source = 'fallback';
    if (lastError) console.error(lastError);
  }

  const { data, error } = await sb
    .from('mods')
    .insert({
      room_id: body.roomId,
      author_id: auth.user.id,
      author_name: String(body.author ?? 'Anónimo').slice(0, 24),
      prompt,
      spec,
      source,
    })
    .select()
    .single();

  if (error) {
    const status = error.message.includes('SLOW_DOWN') ? 429 : 403;
    return json({ error: error.message }, status);
  }
  return json({ mod: data, provider: OPENAI_KEY ? 'openai' : ANTHROPIC_KEY ? 'anthropic' : 'none', note: source === 'fallback' ? lastError.slice(0, 120) : undefined });
});
