// Shared between the browser game (Vite) and the Supabase Edge Function (Deno).
// Pure TypeScript, no imports, so both runtimes can use it.
//
// A "mod" is a small, declarative bundle of knobs that the arena engine knows how
// to apply in real time. The AI never writes code: it maps any ridiculous idea onto
// these knobs, and `sanitizeSpec` clamps everything so a bad answer can never break
// a match.

export const FLOOR_KINDS = ['normal', 'lava', 'ice', 'bouncy', 'sticky', 'conveyor_left', 'conveyor_right'] as const;
export const TRAIL_KINDS = ['bomb', 'fire', 'slime', 'flower', 'banana'] as const;
export const SHAPES = ['potato', 'bomb', 'rock', 'ball', 'anvil', 'duck', 'cheese', 'star', 'meteor', 'fish', 'banana', 'chicken'] as const;
export const RAIN_ORIGINS = ['sky', 'sides', 'center'] as const;
export const GIFT_ITEMS = ['potion', 'shield', 'battery', 'triple', 'rapid', 'heavy', 'boots', 'power', 'coin', 'key'] as const;
export type GiftItem = (typeof GIFT_ITEMS)[number];

export type FloorKind = (typeof FLOOR_KINDS)[number];
export type TrailKind = (typeof TRAIL_KINDS)[number];
export type Shape = (typeof SHAPES)[number];
export type RainOrigin = (typeof RAIN_ORIGINS)[number];

export interface PhysicsSpec {
  gravity: number; // multiplier, 1 = normal
  moveSpeed: number; // multiplier
  jump: number; // multiplier
  friction: number; // multiplier (low = slippery everywhere)
  playerScale: number; // multiplier of sprite + hitbox size
  timeScale: number; // global game speed
  projectileSpeed: number; // multiplier
  wind: number; // px/s^2 horizontal push, negative = left
  extraJumps: number; // extra mid-air jumps
  knockback: number; // multiplier of explosion/stomp push
}

export interface RainSpec {
  shape: Shape;
  color: string; // #rrggbb
  size: number; // px (4..28)
  rate: number; // spawns per second (0.2..6)
  origin: RainOrigin;
  lethal: boolean; // kills on touch
  explodes: boolean; // explodes on ground/touch
  bounce: number; // 0..1.1
  homing: boolean; // drifts toward nearest player
  gravity: number; // multiplier
}

export interface ModSpec {
  title: string;
  announcer: string; // short shout shown in big letters
  patchNotes: string[]; // funny bullet points
  clearAll: boolean; // "back to normal"
  physics: PhysicsSpec;
  floor: FloorKind | null;
  risingLava: boolean;
  trail: { kind: TrailKind; every: number } | null; // drop something every N seconds while walking
  hotPotato: { fuse: number } | null; // seconds until it explodes
  rain: RainSpec | null;
  controls: { invertX: boolean; autoJump: boolean };
  visual: { darkness: number; tint: string | null; shake: number; upsideDown: boolean };
  players: { explodeOnDeath: boolean; ghostShots: boolean; shotsBounce: boolean };
  cyberAttack: boolean; // waves of cyber threats (phishing, malware, weak passwords, vulnerabilities)
  lootRain: boolean; // chests and items spawn much more often
  giveAll: GiftItem | null; // one-time power-up for every player when the mod lands
  durationSec: number | null;
}

export interface ModRecord {
  id: string;
  prompt: string;
  author: string;
  source: 'ai' | 'fallback';
  spec: ModSpec;
  createdAt: number;
}

export const NEUTRAL_PHYSICS: PhysicsSpec = {
  gravity: 1,
  moveSpeed: 1,
  jump: 1,
  friction: 1,
  playerScale: 1,
  timeScale: 1,
  projectileSpeed: 1,
  wind: 0,
  extraJumps: 0,
  knockback: 1,
};

export function emptySpec(): ModSpec {
  return {
    title: 'Sin cambios',
    announcer: '',
    patchNotes: [],
    clearAll: false,
    physics: { ...NEUTRAL_PHYSICS },
    floor: null,
    risingLava: false,
    trail: null,
    hotPotato: null,
    rain: null,
    controls: { invertX: false, autoJump: false },
    visual: { darkness: 0, tint: null, shake: 0, upsideDown: false },
    players: { explodeOnDeath: false, ghostShots: false, shotsBounce: false },
    cyberAttack: false,
    lootRain: false,
    giveAll: null,
    durationSec: null,
  };
}

// ---------------------------------------------------------------- sanitizing

const clamp = (v: unknown, lo: number, hi: number, d: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : d;
  return Math.min(hi, Math.max(lo, n));
};
const bool = (v: unknown, d = false): boolean => (typeof v === 'boolean' ? v : d);
const str = (v: unknown, max: number, d = ''): string => (typeof v === 'string' ? v.slice(0, max) : d);
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T =>
  typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d;
const color = (v: unknown, d: string): string =>
  typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : d;
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Turns any untrusted JSON (AI output, network message) into a safe ModSpec. */
export function sanitizeSpec(input: unknown): ModSpec {
  const raw = obj(input);
  const p = obj(raw.physics);
  const v = obj(raw.visual);
  const c = obj(raw.controls);
  const pl = obj(raw.players);

  const spec: ModSpec = {
    title: str(raw.title, 60, 'Modificación misteriosa') || 'Modificación misteriosa',
    announcer: str(raw.announcer, 40),
    patchNotes: Array.isArray(raw.patchNotes)
      ? raw.patchNotes.filter((x): x is string => typeof x === 'string').slice(0, 6).map((x) => x.slice(0, 140))
      : [],
    clearAll: bool(raw.clearAll),
    physics: {
      gravity: clamp(p.gravity, 0.15, 3, 1),
      moveSpeed: clamp(p.moveSpeed, 0.3, 3, 1),
      jump: clamp(p.jump, 0.4, 2.5, 1),
      friction: clamp(p.friction, 0.02, 3, 1),
      playerScale: clamp(p.playerScale, 0.4, 2.4, 1),
      timeScale: clamp(p.timeScale, 0.4, 1.8, 1),
      projectileSpeed: clamp(p.projectileSpeed, 0.3, 3, 1),
      wind: clamp(p.wind, -500, 500, 0),
      extraJumps: Math.round(clamp(p.extraJumps, 0, 5, 0)),
      knockback: clamp(p.knockback, 0, 4, 1),
    },
    floor: raw.floor == null ? null : oneOf(raw.floor, FLOOR_KINDS, 'normal'),
    risingLava: bool(raw.risingLava),
    trail: raw.trail
      ? { kind: oneOf(obj(raw.trail).kind, TRAIL_KINDS, 'bomb'), every: clamp(obj(raw.trail).every, 0.25, 5, 1) }
      : null,
    hotPotato: raw.hotPotato ? { fuse: clamp(obj(raw.hotPotato).fuse, 4, 30, 10) } : null,
    rain: null,
    controls: { invertX: bool(c.invertX), autoJump: bool(c.autoJump) },
    visual: {
      darkness: clamp(v.darkness, 0, 0.92, 0),
      tint: v.tint == null ? null : color(v.tint, '#ff00ff'),
      shake: clamp(v.shake, 0, 1, 0),
      upsideDown: bool(v.upsideDown),
    },
    players: {
      explodeOnDeath: bool(pl.explodeOnDeath),
      ghostShots: bool(pl.ghostShots),
      shotsBounce: bool(pl.shotsBounce),
    },
    cyberAttack: bool(raw.cyberAttack),
    lootRain: bool(raw.lootRain),
    giveAll: raw.giveAll == null ? null : oneOf(raw.giveAll, GIFT_ITEMS, 'potion'),
    durationSec: raw.durationSec == null ? null : clamp(raw.durationSec, 10, 300, 60),
  };

  if (raw.rain) {
    const r = obj(raw.rain);
    spec.rain = {
      shape: oneOf(r.shape, SHAPES, 'rock'),
      color: color(r.color, '#c8a060'),
      size: clamp(r.size, 4, 28, 8),
      rate: clamp(r.rate, 0.2, 6, 1),
      origin: oneOf(r.origin, RAIN_ORIGINS, 'sky'),
      lethal: bool(r.lethal),
      explodes: bool(r.explodes),
      bounce: clamp(r.bounce, 0, 1.1, 0.3),
      homing: bool(r.homing),
      gravity: clamp(r.gravity, 0, 3, 1),
    };
  }
  if (spec.patchNotes.length === 0) spec.patchNotes = describeSpec(spec);
  return spec;
}

/** Plain-language notes for whatever the spec changes (used when notes are missing). */
export function describeSpec(s: ModSpec): string[] {
  const out: string[] = [];
  const p = s.physics;
  const pct = (m: number) => `${m > 1 ? '+' : ''}${Math.round((m - 1) * 100)}%`;
  if (s.clearAll) out.push('Todas las modificaciones anteriores fueron revertidas.');
  if (p.gravity !== 1) out.push(`Gravedad ${pct(p.gravity)}.`);
  if (p.moveSpeed !== 1) out.push(`Velocidad de movimiento ${pct(p.moveSpeed)}.`);
  if (p.jump !== 1) out.push(`Fuerza de salto ${pct(p.jump)}.`);
  if (p.playerScale !== 1) out.push(`Tamaño de los jugadores ${pct(p.playerScale)}.`);
  if (p.timeScale !== 1) out.push(`Velocidad del tiempo ${pct(p.timeScale)}.`);
  if (p.friction !== 1) out.push(`Fricción ${pct(p.friction)}.`);
  if (p.projectileSpeed !== 1) out.push(`Velocidad de proyectiles ${pct(p.projectileSpeed)}.`);
  if (p.wind !== 0) out.push(`Viento constante hacia la ${p.wind > 0 ? 'derecha' : 'izquierda'}.`);
  if (p.extraJumps > 0) out.push(`+${p.extraJumps} salto(s) en el aire.`);
  if (p.knockback !== 1) out.push(`Empuje de explosiones ${pct(p.knockback)}.`);
  if (s.floor) out.push(`El piso ahora es: ${s.floor.replace('_', ' ')}.`);
  if (s.risingLava) out.push('La lava sube lentamente desde abajo.');
  if (s.trail) out.push(`Caminar deja ${s.trail.kind} cada ${s.trail.every}s.`);
  if (s.hotPotato) out.push(`Patata caliente en juego (mecha de ${s.hotPotato.fuse}s).`);
  if (s.rain) out.push(`Llueven ${s.rain.shape}${s.rain.lethal ? ' letales' : ''}${s.rain.explodes ? ' explosivos' : ''}.`);
  if (s.controls.invertX) out.push('Controles horizontales invertidos.');
  if (s.controls.autoJump) out.push('Todos saltan solos, sin parar.');
  if (s.visual.darkness > 0) out.push('Se apagaron las luces.');
  if (s.visual.upsideDown) out.push('La cámara está de cabeza.');
  if (s.players.explodeOnDeath) out.push('Los jugadores explotan al morir.');
  if (s.players.shotsBounce) out.push('Los proyectiles rebotan en las paredes.');
  if (s.players.ghostShots) out.push('Los proyectiles atraviesan paredes.');
  if (s.cyberAttack) out.push('Ataque cibernético: aparecen amenazas digitales. Identifícalas para vencerlas.');
  if (s.lootRain) out.push('Lluvia de botín: más cofres, armas y pociones.');
  if (s.giveAll) out.push(`Todos reciben: ${s.giveAll}.`);
  if (s.durationSec) out.push(`Dura ${s.durationSec} segundos.`);
  if (out.length === 0) out.push('Nada cambió. O eso creemos.');
  return out;
}

// ---------------------------------------------------------------- combining

/** The effective rules after stacking every active mod (newest wins for exclusive fields). */
export interface Rules {
  physics: PhysicsSpec;
  floor: FloorKind;
  risingLava: boolean;
  trail: { kind: TrailKind; every: number } | null;
  hotPotato: { fuse: number } | null;
  rains: RainSpec[];
  controls: { invertX: boolean; autoJump: boolean };
  visual: { darkness: number; tint: string | null; shake: number; upsideDown: boolean };
  players: { explodeOnDeath: boolean; ghostShots: boolean; shotsBounce: boolean };
  cyberAttack: boolean;
  lootRain: boolean;
}

export const MAX_ACTIVE_MODS = 6;

export function combineMods(mods: ModRecord[], now: number): Rules {
  const r: Rules = {
    physics: { ...NEUTRAL_PHYSICS },
    floor: 'normal',
    risingLava: false,
    trail: null,
    hotPotato: null,
    rains: [],
    controls: { invertX: false, autoJump: false },
    visual: { darkness: 0, tint: null, shake: 0, upsideDown: false },
    players: { explodeOnDeath: false, ghostShots: false, shotsBounce: false },
    cyberAttack: false,
    lootRain: false,
  };
  for (const m of activeMods(mods, now)) {
    const s = m.spec;
    const p = s.physics;
    r.physics.gravity *= p.gravity;
    r.physics.moveSpeed *= p.moveSpeed;
    r.physics.jump *= p.jump;
    r.physics.friction *= p.friction;
    r.physics.playerScale *= p.playerScale;
    r.physics.timeScale *= p.timeScale;
    r.physics.projectileSpeed *= p.projectileSpeed;
    r.physics.wind += p.wind;
    r.physics.extraJumps += p.extraJumps;
    r.physics.knockback *= p.knockback;
    if (s.floor) r.floor = s.floor;
    r.risingLava ||= s.risingLava;
    if (s.trail) r.trail = s.trail;
    if (s.hotPotato) r.hotPotato = s.hotPotato;
    if (s.rain) r.rains.push(s.rain);
    r.controls.invertX = r.controls.invertX !== s.controls.invertX; // two inversions cancel out
    r.controls.autoJump ||= s.controls.autoJump;
    r.visual.darkness = Math.max(r.visual.darkness, s.visual.darkness);
    if (s.visual.tint) r.visual.tint = s.visual.tint;
    r.visual.shake = Math.max(r.visual.shake, s.visual.shake);
    r.visual.upsideDown = r.visual.upsideDown !== s.visual.upsideDown;
    r.players.explodeOnDeath ||= s.players.explodeOnDeath;
    r.players.ghostShots ||= s.players.ghostShots;
    r.players.shotsBounce ||= s.players.shotsBounce;
    r.cyberAttack ||= s.cyberAttack;
    r.lootRain ||= s.lootRain;
  }
  // keep stacked values playable
  const P = r.physics;
  P.gravity = Math.min(3, Math.max(0.15, P.gravity));
  P.moveSpeed = Math.min(3, Math.max(0.3, P.moveSpeed));
  P.jump = Math.min(2.5, Math.max(0.4, P.jump));
  P.friction = Math.min(3, Math.max(0.02, P.friction));
  P.playerScale = Math.min(2.6, Math.max(0.35, P.playerScale));
  P.timeScale = Math.min(1.8, Math.max(0.4, P.timeScale));
  P.projectileSpeed = Math.min(3, Math.max(0.3, P.projectileSpeed));
  P.wind = Math.min(600, Math.max(-600, P.wind));
  P.extraJumps = Math.min(6, P.extraJumps);
  r.rains = r.rains.slice(-3);
  return r;
}

/** Mods after the last "clearAll", without expired ones, capped to MAX_ACTIVE_MODS. */
export function activeMods(mods: ModRecord[], now: number): ModRecord[] {
  const sorted = [...mods].sort((a, b) => a.createdAt - b.createdAt);
  let start = 0;
  sorted.forEach((m, i) => {
    if (m.spec.clearAll) start = i + 1;
  });
  return sorted
    .slice(start)
    .filter((m) => !m.spec.durationSec || now - m.createdAt < m.spec.durationSec * 1000)
    .slice(-MAX_ACTIVE_MODS);
}

// ---------------------------------------------------------------- offline interpreter

/**
 * Keyword interpreter used when the AI is unreachable, slow, or refuses.
 * Guarantees a proposal ALWAYS changes the arena, so a match never stalls.
 */
export function interpretLocally(prompt: string, seed = Date.now()): ModSpec {
  const t = prompt
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
  const has = (...words: string[]) => words.some((w) => t.includes(w));
  const s = emptySpec();
  const notes: string[] = [];
  let hit = false;
  const mark = (note: string) => {
    hit = true;
    notes.push(note);
  };

  if (has('normal', 'reset', 'reinici', 'borra', 'quita todo', 'deshacer')) {
    s.clearAll = true;
    mark('Todo vuelve a la normalidad. Por ahora.');
  }
  if (has('grande', 'gigante', 'enorme', 'big', 'giant', 'huge')) {
    s.physics.playerScale = 1.8;
    mark('Todos comieron demasiado. Tamaño +80%.');
  }
  if (has('chiquit', 'pequen', 'mini', 'tiny', 'small', 'enan')) {
    s.physics.playerScale = 0.55;
    mark('Rayo encogedor activado. Tamaño -45%.');
  }
  if (has('resbal', 'hielo', 'ice', 'slip', 'jabon', 'patin')) {
    s.floor = 'ice';
    s.physics.friction = 0.15;
    mark('Alguien enceró el piso. Fricción -85%.');
  }
  if (has('rebot', 'bounc', 'trampolin', 'gelatina', 'jelly')) {
    s.floor = 'bouncy';
    mark('El piso ahora es una cama elástica gigante.');
  }
  if (has('pegajos', 'sticky', 'chicle', 'miel')) {
    s.floor = 'sticky';
    mark('Piso de chicle: cuesta despegarse.');
  }
  if (has('cinta', 'conveyor', 'transportadora')) {
    s.floor = Math.random() < 0.5 ? 'conveyor_left' : 'conveyor_right';
    mark('El piso se mueve solo. Bienvenidos a la fábrica.');
  }
  if (has('lava', 'magma', 'fuego en el piso', 'floor is lava')) {
    if (has('sube', 'rising', 'inunda')) {
      s.risingLava = true;
      mark('La lava sube. Busquen altura.');
    } else {
      s.floor = 'lava';
      mark('El piso es lava. Literalmente.');
    }
  }
  if (has('patata', 'papa', 'potato')) {
    s.hotPotato = { fuse: 10 };
    mark('Una patata explosiva aparece. Pásala tocando a otro jugador.');
  }
  if (has('bomba', 'bomb', 'explosiv', 'mina', 'mine')) {
    if (has('camin', 'walk', 'paso', 'deja', 'pisa', 'drop')) {
      s.trail = { kind: 'bomb', every: 1.2 };
      mark('Cada paso deja una bomba. Caminen con cuidado.');
    } else {
      s.rain = { shape: 'bomb', color: '#303040', size: 9, rate: 1.2, origin: 'sky', lethal: false, explodes: true, bounce: 0.4, homing: false, gravity: 1 };
      mark('Llueven bombas del techo.');
    }
  }
  if (has('fuego', 'fire', 'llama') && !s.trail) {
    s.trail = { kind: 'fire', every: 0.4 };
    mark('Los jugadores dejan un rastro de fuego.');
  }
  if (has('platano', 'banana')) {
    s.trail = { kind: 'banana', every: 1.5 };
    mark('Se reparten cáscaras de plátano por todo el mapa.');
  }
  if (has('luna', 'moon', 'gravedad baja', 'low gravity', 'flota', 'espacio', 'space')) {
    s.physics.gravity = 0.35;
    mark('Gravedad lunar. Pequeño salto para un jugador.');
  }
  if (has('pesad', 'heavy', 'gravedad alta', 'high gravity', 'jupiter')) {
    s.physics.gravity = 2;
    mark('Gravedad de Júpiter. Saltar es un lujo.');
  }
  if (has('rapid', 'fast', 'veloz', 'cafe', 'turbo', 'speed')) {
    s.physics.moveSpeed = 1.7;
    s.physics.timeScale = 1.25;
    mark('Alguien le puso café al agua. Velocidad +70%.');
  }
  if (has('lento', 'slow', 'camara lenta', 'matrix')) {
    s.physics.timeScale = 0.55;
    mark('Cámara lenta dramática activada.');
  }
  if (has('viento', 'wind', 'tornado', 'huracan')) {
    s.physics.wind = (seed % 2 === 0 ? 1 : -1) * 260;
    mark('Un viento muy fuerte empuja a todos.');
  }
  if (has('salto', 'jump', 'brinc')) {
    s.physics.jump = 1.45;
    s.physics.extraJumps = 2;
    mark('Saltos +45% y dos saltos extra en el aire.');
  }
  if (has('oscur', 'dark', 'apag', 'noche', 'night')) {
    s.visual.darkness = 0.85;
    mark('Se cortó la luz. Solo ves lo que tienes cerca.');
  }
  if (has('reves', 'invert', 'confus', 'mareo')) {
    s.controls.invertX = true;
    mark('Izquierda es derecha y derecha es izquierda.');
  }
  if (has('cabeza', 'upside', 'voltea')) {
    s.visual.upsideDown = true;
    mark('La cámara está de cabeza. La física no.');
  }
  if (has('terremoto', 'earthquake', 'tiembl')) {
    s.visual.shake = 0.6;
    s.rain = { shape: 'rock', color: '#7a6a5a', size: 10, rate: 1.5, origin: 'sky', lethal: true, explodes: false, bounce: 0.2, homing: false, gravity: 1.2 };
    mark('Terremoto: caen piedras del techo.');
  }
  if (has('meteor', 'apocalip', 'asteroid')) {
    s.rain = { shape: 'meteor', color: '#ff7a30', size: 12, rate: 0.9, origin: 'sky', lethal: true, explodes: true, bounce: 0, homing: false, gravity: 1.4 };
    mark('Lluvia de meteoritos. Que tengan buen día.');
  }
  if (has('pato', 'duck', 'pollo', 'gallina', 'chicken')) {
    s.rain = { shape: has('pato', 'duck') ? 'duck' : 'chicken', color: '#f5d442', size: 9, rate: 2, origin: 'sides', lethal: false, explodes: false, bounce: 0.9, homing: true, gravity: 0.6 };
    mark('Una estampida de aves persigue a los jugadores.');
  }
  if (has('queso', 'cheese')) {
    s.rain = { shape: 'cheese', color: '#ffcc33', size: 10, rate: 1.5, origin: 'sky', lethal: false, explodes: false, bounce: 0.6, homing: false, gravity: 1 };
    mark('Llueve queso. No preguntes.');
  }
  if (has('pez', 'fish', 'pescado')) {
    s.rain = { shape: 'fish', color: '#5ab0ff', size: 10, rate: 1.5, origin: 'sky', lethal: false, explodes: false, bounce: 1, homing: false, gravity: 1 };
    mark('Lluvia de peces saltarines.');
  }
  if (has('rebota', 'ricochet') || has('bala', 'flecha', 'disparo', 'proyectil')) {
    s.players.shotsBounce = true;
    s.physics.projectileSpeed = 1.3;
    mark('Los proyectiles rebotan en las paredes.');
  }
  if (has('fantasma', 'ghost', 'atraviesa')) {
    s.players.ghostShots = true;
    mark('Los proyectiles atraviesan paredes como fantasmas.');
  }
  if (has('explota al morir', 'explode on death', 'kamikaze')) {
    s.players.explodeOnDeath = true;
    mark('Morir ahora causa una explosión. Es contagioso.');
  }
  if (has('hack', 'virus', 'malware', 'phishing', 'ciber', 'cyber', 'troyano', 'ransomware', 'contrasena')) {
    s.cyberAttack = true;
    mark('Ataque cibernético: amenazas digitales invaden la arena.');
  }
  if (has('botin', 'loot', 'cofre', 'tesoro', 'pocion', 'arma')) {
    s.lootRain = true;
    mark('Lluvia de botín: cofres y objetos por todas partes.');
  }
  const gifts: [string[], GiftItem, string][] = [
    [['escudo', 'shield', 'armadura'], 'shield', 'Escudos gratis para todos.'],
    [['pocion', 'curar', 'vida', 'heal'], 'potion', 'Pociones de vida para todos.'],
    [['abanico', 'triple', 'escopeta'], 'triple', 'Todos reciben el arma Abanico.'],
    [['rafaga', 'metralleta', 'rapido disparo', 'ametralladora'], 'rapid', 'Todos reciben el arma Ráfaga.'],
    [['canon', 'bazuca', 'cohete'], 'heavy', 'Todos reciben un Cañón explosivo.'],
    [['botas', 'zapatos'], 'boots', 'Botas de velocidad para todos.'],
    [['furia', 'dano', 'poder', 'power'], 'power', 'Furia: +50% de daño para todos.'],
    [['energia', 'bateria'], 'battery', 'Baterías llenas para todos.'],
  ];
  for (const [words, item, note] of gifts) if (!s.giveAll && has(...words)) { s.giveAll = item; mark(note); }
  if (has('disco', 'fiesta', 'party', 'arcoiris', 'rainbow')) {
    s.visual.tint = '#ff4fd8';
    s.visual.shake = 0.25;
    s.controls.autoJump = true;
    mark('Fiesta: luces rosas y todos saltan al ritmo.');
  }

  if (!hit) {
    // Nothing recognized: still do something ridiculous and deterministic per prompt.
    const pool: Array<() => void> = [
      () => { s.physics.playerScale = 1.6; s.physics.gravity = 0.6; notes.push('La IA no entendió, así que todos son globos gigantes.'); },
      () => { s.floor = 'bouncy'; s.physics.moveSpeed = 1.4; notes.push('La IA no entendió, así que el piso rebota.'); },
      () => { s.rain = { shape: 'potato', color: '#c8a060', size: 9, rate: 2, origin: 'sky', lethal: false, explodes: true, bounce: 0.5, homing: false, gravity: 1 }; notes.push('La IA no entendió. Llueven patatas explosivas como castigo.'); },
      () => { s.controls.invertX = true; s.visual.tint = '#40ffb0'; notes.push('La IA no entendió y ahora todo está al revés y verde.'); },
    ];
    let h = 0;
    for (const ch of t) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    pool[h % pool.length]();
  }

  const clean = prompt.trim().replace(/\s+/g, ' ');
  s.title = clean.length <= 34 ? clean : `${clean.slice(0, 34).replace(/\s+\S*$/, '')}...`;
  if (!s.title) s.title = 'Propuesta anónima';
  s.announcer = hit ? (s.clearAll ? 'TODO NORMAL' : 'NUEVO PARCHE') : '¿¿QUÉ??';
  s.patchNotes = notes.slice(0, 6);
  return sanitizeSpec(s);
}

export const RIDICULOUS_IDEAS = [
  'Todos se vuelven gigantes pero el piso es lava',
  'Cada paso deja una bomba y la gravedad es lunar',
  'Una patata explosiva que nadie quiere tener',
  'Llueven patos que persiguen al que va ganando',
  'El piso es jabón y hay viento huracanado',
  'Apagón total y los proyectiles rebotan',
  'Cámara de cabeza con terremoto',
  'Todos chiquititos y llueven meteoritos',
  'Fiesta disco donde nadie puede dejar de saltar',
  'La lava sube y los controles están invertidos',
  'Lluvia de quesos rebotones en cámara lenta',
  'Cáscaras de plátano por todo el mapa y piso de hielo',
  'Un hacker suelta malware mientras el piso es lava',
  'Lluvia de botín pero todos son chiquititos',
];

/** Short power-up ideas offered as one-click cards during a match. */
export const POWERUP_IDEAS = [
  'Escudos para todos y gravedad lunar',
  'Todos con Ráfaga y el piso de hielo',
  'Cañones explosivos y llueven quesos',
  'Botas de velocidad y lava que sube',
  'Furia para todos en cámara lenta',
  'Abanico triple y proyectiles que rebotan',
  'Pociones para todos y meteoritos',
  'Lluvia de botín con patata explosiva',
  'Baterías llenas y súper saltos',
  'Ataque cibernético con escudos gratis',
];
