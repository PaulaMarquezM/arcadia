// Authoritative arena simulation. Exactly one peer (the host) runs this.
// Everything it needs lives in `WorldState`, which is also what it broadcasts,
// so any other peer can take over from the last snapshot if the host drops.

import { type ThreatKind } from '../../supabase/functions/_shared/cyber';
import { combineMods, type ModRecord, type Rules, type Shape } from '../../supabase/functions/_shared/mods';
import { charById, CHARACTERS, type Frame } from './characters';
import { COLS, H, ROWS, W, TILE, mapById, parseMap, type ParsedMap } from './maps';
import { emptyInput, hitbox, newBody, stepBody, tileAt, wrap, type Body, type InputState } from './physics';

export type Phase = 'lobby' | 'countdown' | 'play' | 'roundEnd' | 'matchEnd';
export type Mode = 'pvp' | 'pve';
export const PVE_STAGES = 6;
export const PVE_LIVES = 8;

// ---------------------------------------------------------------- items

export type Weapon = 'triple' | 'rapid' | 'heavy';
export type ItemKind = 'potion' | 'shield' | 'battery' | Weapon | 'boots' | 'power' | 'coin' | 'key';
export const INVENTORY_KINDS: ItemKind[] = ['potion', 'shield', 'battery'];
export const INVENTORY_SIZE = 3;

export const ITEM_INFO: Record<ItemKind, { name: string; desc: string }> = {
  potion: { name: 'Poción', desc: 'Recupera 45 de vida' },
  shield: { name: 'Escudo', desc: '+40 de resistencia' },
  battery: { name: 'Batería', desc: 'Energía al máximo' },
  triple: { name: 'Abanico', desc: '3 disparos a la vez (10 usos)' },
  rapid: { name: 'Ráfaga', desc: 'Dispara el doble de rápido (18 usos)' },
  heavy: { name: 'Cañón', desc: 'Disparo explosivo, mucho daño (5 usos)' },
  boots: { name: 'Botas', desc: '+35% velocidad por 15 s' },
  power: { name: 'Furia', desc: '+50% de daño por 15 s' },
  coin: { name: 'Moneda', desc: 'Cuenta para misiones y ranking' },
  key: { name: 'Llave', desc: 'Abre un cofre' },
};

const AMMO: Record<Weapon, number> = { triple: 10, rapid: 18, heavy: 5 };

// ---------------------------------------------------------------- missions

export type MissionKind = 'coins' | 'identify' | 'chest' | 'patch' | 'threats' | 'survive' | 'boss';
export const MISSION_TEXT: Record<MissionKind, (goal: number) => string> = {
  coins: (g) => `Recoge ${g} monedas`,
  identify: (g) => `Identifica ${g} amenazas disfrazadas (dispárales)`,
  chest: () => 'Encuentra la llave y abre un cofre limpio',
  patch: (g) => `Parchea ${g} vulnerabilidades (párate encima y mantén abajo)`,
  threats: (g) => `Neutraliza ${g} amenazas digitales`,
  survive: (g) => `Sobrevive ${g} s al ataque cibernético`,
  boss: () => 'Derrota al jefe Ransomware',
};

export interface Mission {
  kind: MissionKind;
  goal: number;
  prog: Record<string, number>;
  done: string | null; // winner id (or 'all' for survive)
  t: number; // survive: seconds left
}

// ---------------------------------------------------------------- state

export interface Stats {
  dmg: number;
  kills: number;
  deaths: number;
  items: number;
  coins: number;
  threats: number;
  identified: number;
  patched: number;
  chests: number;
}
export const emptyStats = (): Stats => ({ dmg: 0, kills: 0, deaths: 0, items: 0, coins: 0, threats: 0, identified: 0, patched: 0, chests: 0 });

export interface PlayerNet {
  id: string;
  name: string;
  char: string;
  bot: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  f: 1 | -1;
  g: boolean; // on ground
  a: Frame;
  alive: boolean;
  sh: number; // spawn shield seconds left
  seq: number; // respawn counter: clients teleport when it changes
  sc: number; // score
  dt: number; // seconds since death
  hp: number; // 0..100
  ar: number; // armor ("resistencia") 0..60, absorbs damage first
  en: number; // energy 0..100 (abilities)
  it: number; // invulnerability frames after a hit
  inv: ItemKind[];
  wpn: Weapon | null;
  ammo: number;
  spd: number; // speed buff seconds
  pow: number; // damage buff seconds
  coins: number;
  keys: number;
  q: number; // hooked by phishing (seconds left): controls frozen
}

export type EntKind = 'shot' | 'item' | 'boom' | 'pickup' | 'chest' | 'threat';

export interface Ent {
  id: number;
  k: EntKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  owner?: string;
  char?: string; // shots: whose projectile style
  shape?: Shape | 'fire' | 'slime' | 'flower' | 'banana';
  color?: string;
  size: number;
  lethal?: boolean;
  explodes?: boolean;
  bounce?: number;
  homing?: boolean;
  grav?: number;
  fuse?: number;
  age: number;
  bounces?: number;
  dmg?: number; // shots
  heavy?: boolean; // shots: explode on impact
  item?: ItemKind; // pickups
  open?: boolean; // chests
  threat?: ThreatKind; // threats
  lock?: string; // threats: player answering its quiz
  rage?: boolean; // threats: survived a wrong answer
  boss?: boolean; // threats: the Ransomware boss
  hp?: number; // threats: hits left
  disguise?: ItemKind; // phishing: looks like this pickup until revealed
  patch?: number; // vuln: patch progress (s)
  spawnT?: number; // vuln / boss: next bug
  infected?: boolean; // chests: malware inside
  scanned?: boolean; // chests: shot once, contents known
}

export type GameEvent =
  | { k: 'boom'; x: number; y: number; r: number }
  | { k: 'die'; id: string; x: number; y: number; by?: string; how: string }
  | { k: 'hit'; id: string; x: number; y: number; amt: number }
  | { k: 'kick'; id: string; vx: number; vy: number }
  | { k: 'energy'; id: string; amount: number }
  | { k: 'spawn'; id: string }
  | { k: 'shot'; x: number; y: number; char: string }
  | { k: 'round'; winner: string | null }
  | { k: 'potato'; id: string }
  | { k: 'pickup'; id: string; item: ItemKind; x: number; y: number }
  | { k: 'chest'; id: string; x: number; y: number }
  | { k: 'mission'; kind: MissionKind; goal: number; stage: number }
  | { k: 'missionDone'; id: string; kind: MissionKind }
  | { k: 'wave'; n: number }
  | { k: 'reveal'; id: string; kind: ThreatKind; x: number; y: number }
  | { k: 'neutralized'; id: string; kind: ThreatKind; x: number; y: number; how: string }
  | { k: 'hooked'; id: string; item: string | null }
  | { k: 'immune'; id: string; kind: ThreatKind }
  | { k: 'infected'; id: string; x: number; y: number };


export interface WorldState {
  t: number;
  host: string;
  map: string;
  phase: Phase;
  phaseT: number; // seconds left in timed phases
  round: number;
  target: number; // points to win the match
  lava: number; // rising lava height in px from bottom
  potato: { holder: string; fuse: number; passCd: number } | null;
  players: PlayerNet[];
  ents: Ent[];
  nextId: number;
  winner: string | null;
  stats: Record<string, Stats>;
  mission: Mission | null;
  timers: { pickup: number; threat: number; key: number };
  gifts: string[]; // mods whose one-time power-up was already handed out
  mode: Mode;
  stage: number; // pve: current mission stage (1..PVE_STAGES)
  lives: number; // pve: shared team respawns
  outcome: 'win' | 'lose' | null; // pve result
}

export interface RemoteReport {
  x: number; y: number; vx: number; vy: number; f: 1 | -1; g: boolean; a: Frame; seq: number; en: number; d?: boolean;
}

const BOOM_R = 24;
const BOT_NAMES = ['Bot Ñoño', 'Bot Turbo', 'Bot Chispa', 'Bot Pancho'];
const RESIST: Record<string, number> = { tuerca: 0.2, brasa: 0.1, champi: 0.05 }; // base damage reduction

export function newWorld(host: string, map: string): WorldState {
  return {
    t: 0, host, map, phase: 'lobby', phaseT: 0, round: 0, target: 5, lava: 0,
    potato: null, players: [], ents: [], nextId: 1, winner: null,
    stats: {}, mission: null, timers: { pickup: 3, threat: 20, key: 6 }, gifts: [],
    mode: 'pvp', stage: 0, lives: PVE_LIVES, outcome: null,
  };
}

export class HostSim {
  state: WorldState;
  parsed: ParsedMap;
  rules!: Rules;
  events: GameEvent[] = [];
  private spots: { x: number; y: number }[] = [];
  private botBodies = new Map<string, Body>();
  private botBrain = new Map<string, { jumpT: number; think: number; dir: number; prevJump: boolean }>();
  private trailT = new Map<string, number>();
  private lavaT = new Map<string, number>(); // time standing on lava: a short grace to jump off
  private rainT: number[] = [];
  private holdingDown = new Map<string, boolean>();
  private immuneTip = new Map<string, number>();
  /** Called for the host's own player and for kicks aimed at it. */
  onLocalKick: (vx: number, vy: number) => void = () => {};

  constructor(state: WorldState, private selfId: string) {
    // tolerate snapshots from older peers
    state.stats ??= {};
    state.mission ??= null;
    state.timers ??= { pickup: 3, threat: 20, key: 6 };
    state.gifts ??= [];
    state.mode ??= 'pvp';
    state.stage ??= 0;
    state.lives ??= PVE_LIVES;
    state.outcome ??= null;
    this.state = state;
    this.parsed = parseMap(mapById(state.map));
    this.spots = this.findSpots();
    this.rules = combineMods([], Date.now());
    for (const p of state.players) if (p.bot) this.ensureBotBody(p);
  }

  setMap(id: string) {
    this.state.map = id;
    this.parsed = parseMap(mapById(id));
    this.spots = this.findSpots();
    this.state.ents = [];
    this.state.lava = 0;
    this.respawnAll();
  }

  /** Every tile top a player could stand on (for items, chests and keys). */
  private findSpots() {
    const out: { x: number; y: number }[] = [];
    for (let r = 1; r < ROWS; r++)
      for (let c = 0; c < COLS; c++) {
        const t = this.parsed.solid[r * COLS + c];
        if (t && !tileAt(this.parsed, c, r - 1) && !tileAt(this.parsed, c, r - 2)) out.push({ x: c * TILE + TILE / 2, y: r * TILE });
      }
    return out.length ? out : [{ x: W / 2, y: H / 2 }];
  }

  private randomSpot(minDistFromPlayers = 30) {
    for (let i = 0; i < 20; i++) {
      const s = this.spots[Math.floor(Math.random() * this.spots.length)];
      const busy = this.state.ents.some((e) => (e.k === 'pickup' || e.k === 'chest') && Math.abs(e.x - s.x) < 12 && Math.abs(e.y - s.y) < 12);
      const near = this.state.players.some((p) => p.alive && Math.hypot(p.x - s.x, p.y - s.y) < minDistFromPlayers);
      if (!busy && !near) return s;
    }
    return this.spots[Math.floor(Math.random() * this.spots.length)];
  }

  // ------------------------------------------------------------- roster

  syncHumans(humans: { id: string; name: string; char: string }[]) {
    const s = this.state;
    for (const h of humans) {
      const p = s.players.find((q) => q.id === h.id);
      if (p) {
        p.name = h.name;
        if (p.char !== h.char && (s.phase === 'lobby' || !p.alive)) p.char = h.char;
      } else {
        const np = this.makePlayer(h.id, h.name, h.char, false);
        if (s.phase === 'play' || s.phase === 'countdown') np.alive = false; // joins next round
        s.players.push(np);
      }
    }
    const ids = new Set(humans.map((h) => h.id));
    s.players = s.players.filter((p) => p.bot || ids.has(p.id));
    while (s.players.length > 4) {
      const bot = [...s.players].reverse().find((p) => p.bot);
      if (!bot) break;
      this.removeBot(bot.id);
    }
    if (s.potato && !s.players.some((p) => p.id === s.potato!.holder)) s.potato = null;
  }

  addBot() {
    const s = this.state;
    if (s.players.length >= 4) return;
    const n = s.players.filter((p) => p.bot).length;
    const used = new Set(s.players.map((p) => p.char));
    const char = CHARACTERS.find((c) => !used.has(c.id))?.id ?? CHARACTERS[n % CHARACTERS.length].id;
    const id = `bot-${Math.random().toString(36).slice(2, 7)}`;
    const p = this.makePlayer(id, BOT_NAMES[n % BOT_NAMES.length], char, true);
    s.players.push(p);
    this.ensureBotBody(p);
  }

  removeBot(id?: string) {
    const s = this.state;
    const bot = id ? s.players.find((p) => p.id === id) : [...s.players].reverse().find((p) => p.bot);
    if (!bot) return;
    s.players = s.players.filter((p) => p !== bot);
    this.botBodies.delete(bot.id);
    this.botBrain.delete(bot.id);
  }

  private makePlayer(id: string, name: string, char: string, bot: boolean): PlayerNet {
    const sp = this.pickSpawn();
    this.state.stats[id] ??= emptyStats();
    return {
      id, name, char, bot, x: sp.x, y: sp.y, vx: 0, vy: 0, f: 1, g: false, a: 'idle', alive: true, sh: 2, seq: 1, sc: 0, dt: 0,
      hp: 100, ar: 0, en: 100, it: 0, inv: [], wpn: null, ammo: 0, spd: 0, pow: 0, coins: 0, keys: 0, q: 0,
    };
  }

  private ensureBotBody(p: PlayerNet) {
    if (!this.botBodies.has(p.id)) {
      this.botBodies.set(p.id, newBody(p.x, p.y));
      this.botBrain.set(p.id, { jumpT: 0, think: 0, dir: 1, prevJump: false });
    }
  }

  private pickSpawn() {
    const sp = this.parsed.spawns;
    const alive = this.state.players.filter((p) => p.alive);
    let best = sp[0], bestD = -1;
    for (const s of sp) {
      const d = alive.length ? Math.min(...alive.map((p) => Math.hypot(p.x - s.x, p.y - s.y))) : Math.random() * 100;
      if (d > bestD) { bestD = d; best = s; }
    }
    return best;
  }

  private respawn(p: PlayerNet, keepLoot = false) {
    const sp = this.pickSpawn();
    p.x = sp.x; p.y = sp.y; p.vx = 0; p.vy = 0;
    p.alive = true; p.sh = 2; p.seq++; p.dt = 0;
    p.hp = 100; p.it = 0; p.q = 0;
    if (!keepLoot) {
      p.ar = 0; p.inv = []; p.wpn = null; p.ammo = 0; p.spd = 0; p.pow = 0; p.keys = 0;
    }
    const b = this.botBodies.get(p.id);
    if (b) Object.assign(b, newBody(sp.x, sp.y));
    this.events.push({ k: 'spawn', id: p.id });
  }

  private respawnAll() {
    for (const p of this.state.players) p.alive = false;
    for (const p of this.state.players) this.respawn(p);
  }

  // ------------------------------------------------------------- match flow

  setMode(mode: Mode) {
    if (this.state.phase !== 'lobby') return;
    this.state.mode = mode;
    this.state.ents = [];
  }

  get pve() {
    return this.state.mode === 'pve';
  }

  startMatch() {
    const s = this.state;
    for (const p of s.players) { p.sc = 0; p.coins = 0; s.stats[p.id] = emptyStats(); }
    s.round = 0;
    s.winner = null;
    s.outcome = null;
    s.stage = 0;
    s.lives = PVE_LIVES;
    this.startRound();
  }

  backToLobby() {
    const s = this.state;
    s.phase = 'lobby';
    s.winner = null;
    s.potato = null;
    s.mission = null;
    for (const p of s.players) p.sc = 0;
    this.respawnAll();
  }

  private startRound() {
    const s = this.state;
    if (this.pve) return this.startStage();
    s.round++;
    s.phase = 'countdown';
    s.phaseT = 3;
    s.ents = [];
    s.lava = 0;
    s.potato = null;
    s.timers = { pickup: 2, threat: 14, key: 5 };
    s.mission = null;
    this.respawnAll();
  }

  /** PvE: next mission stage. Dead players come back, living ones keep their loot. */
  private startStage() {
    const s = this.state;
    s.stage++;
    s.round = s.stage;
    s.phase = 'countdown';
    s.phaseT = 3;
    s.potato = null;
    s.ents = s.ents.filter((e) => e.k === 'pickup');
    s.timers = { pickup: 1, threat: 7, key: 4 };
    for (const p of s.players) {
      p.q = 0;
      if (!p.alive) this.respawn(p);
      else { p.hp = 100; p.sh = 2; }
    }
    const plan: [MissionKind, number][] = [['coins', 8], ['identify', 3], ['chest', 1], ['patch', 2], ['survive', 30], ['boss', 1]];
    const [kind, goal] = plan[Math.min(plan.length - 1, s.stage - 1)];
    // chest round: one clean chest and two infected ones
    if (kind === 'chest') { this.spawnChest(false); this.spawnChest(true); this.spawnChest(true); }
    else this.spawnChest(Math.random() < 0.4);
    s.mission = { kind, goal, prog: {}, done: null, t: kind === 'survive' ? goal : 0 };
    if (kind === 'boss') this.spawnBoss();
    if (kind === 'patch') for (let i = 0; i < goal; i++) this.spawnThreat('vuln');
    if (kind === 'identify') for (let i = 0; i < 2; i++) this.spawnThreat('phishing', true);
    this.events.push({ k: 'mission', kind, goal, stage: s.stage });
  }

  // ------------------------------------------------------------- inputs from peers

  applyReport(id: string, r: RemoteReport) {
    const p = this.state.players.find((q) => q.id === id);
    if (!p || p.bot || !p.alive || r.seq !== p.seq) return; // stale report from a previous life
    p.x = r.x; p.y = r.y; p.vx = r.vx; p.vy = r.vy; p.f = r.f; p.g = r.g; p.a = r.a;
    if (typeof r.en === 'number') p.en = Math.max(0, Math.min(100, r.en));
    this.holdingDown.set(id, !!r.d);
  }

  spawnShot(owner: string, x: number, y: number, dx: number, dy: number) {
    const p = this.state.players.find((q) => q.id === owner);
    if (!p || !p.alive || p.q > 0 || this.state.phase === 'countdown') return;
    const c = charById(p.char).shot;
    const sp = c.speed * this.rules.physics.projectileSpeed;
    const scale = this.rules.physics.playerScale;
    const s = this.state;
    const base = 20 * (p.pow > 0 ? 1.5 : 1);
    const angles = p.wpn === 'triple' ? [-0.28, 0, 0.28] : [0];
    for (const a of angles) {
      const cs = Math.cos(a), sn = Math.sin(a);
      const vx = dx * cs - dy * sn, vy = dx * sn + dy * cs;
      s.ents.push({
        id: s.nextId++, k: 'shot', owner, char: p.char,
        x: x + vx * 6 * scale, y: y - 7 * scale + vy * 6 * scale,
        vx: vx * sp * (p.wpn === 'heavy' ? 0.8 : 1), vy: vy * sp, life: 2.2,
        size: p.wpn === 'heavy' ? c.size + 3 : c.size, age: 0, bounces: 0,
        dmg: p.wpn === 'heavy' ? base * 2.6 : p.wpn === 'triple' ? base * 0.75 : p.wpn === 'rapid' ? base * 0.7 : base,
        heavy: p.wpn === 'heavy',
      });
    }
    if (p.wpn) {
      p.ammo--;
      if (p.ammo <= 0) { p.wpn = null; p.ammo = 0; }
    }
    this.events.push({ k: 'shot', x, y: y - 7 * scale, char: p.char });
  }

  slam(owner: string) {
    const p = this.state.players.find((q) => q.id === owner);
    if (!p || !p.alive) return;
    this.shockwave(p.x, p.y, owner);
  }

  useItem(owner: string, slot: number) {
    const p = this.state.players.find((q) => q.id === owner);
    if (!p || !p.alive || slot < 0 || slot >= p.inv.length) return;
    const item = p.inv.splice(slot, 1)[0];
    if (item === 'potion') p.hp = Math.min(100, p.hp + 45);
    if (item === 'shield') p.ar = Math.min(60, p.ar + 40);
    if (item === 'battery') this.giveEnergy(p, 100);
  }

  // ------------------------------------------------------------- tick

  tick(dtReal: number, mods: ModRecord[], now: number) {
    const s = this.state;
    this.rules = combineMods(mods, now);
    const dt = dtReal * this.rules.physics.timeScale;
    s.t += dtReal;

    if (s.phase === 'countdown') {
      s.phaseT -= dtReal;
      if (s.phaseT <= 0) {
        s.phase = 'play';
        if (this.pve) s.phaseT = 120; // round clock
      }
    } else if (s.phase === 'roundEnd' && this.pve) {
      s.phaseT -= dtReal;
      if (s.phaseT <= 0) {
        if (s.outcome || s.stage >= PVE_STAGES) {
          s.outcome ??= 'win';
          s.phase = 'matchEnd';
          s.phaseT = 10;
          s.winner = [...s.players].sort((a, b) => b.sc - a.sc)[0]?.id ?? null;
        } else this.startStage();
      }
    } else if (s.phase === 'roundEnd') {
      s.phaseT -= dtReal;
      if (s.phaseT <= 0) {
        const champ = [...s.players].sort((a, b) => b.sc - a.sc).find((p) => p.sc >= s.target);
        if (champ) {
          s.phase = 'matchEnd';
          s.phaseT = 10;
          s.winner = champ.id;
        } else this.startRound();
      }
    } else if (s.phase === 'matchEnd') {
      s.phaseT -= dtReal;
      if (s.phaseT <= 0) this.backToLobby();
    }

    for (const p of s.players) {
      p.sh = Math.max(0, p.sh - dt);
      p.it = Math.max(0, p.it - dt);
      p.spd = Math.max(0, p.spd - dt);
      p.pow = Math.max(0, p.pow - dt);
      if (!p.alive) p.dt += dtReal;
    }

    this.stepBots(dt);
    this.stepHazards(dt);
    this.stepLoot(dt);
    this.stepThreats(dt);
    this.stepMission(dtReal);
    this.stepEnts(dt);
    this.checkStomps();

    const humans = s.players.length;
    if (this.pve && s.phase === 'play') {
      s.phaseT -= dtReal;
      if (s.phaseT <= 0 && s.mission && !s.mission.done) {
        // out of time: the team pays two lives and moves on, so a round never stalls
        s.lives = Math.max(0, s.lives - 2);
        this.events.push({ k: 'missionDone', id: 'timeout', kind: s.mission.kind });
        this.stageClear('timeout');
        return;
      }
      // team lives: respawn while any remain; a wipe with no lives left is a defeat
      for (const p of s.players) if (!p.alive && p.dt > 3 && s.lives > 0) { s.lives--; this.respawn(p, false); }
      if (s.players.length && s.players.every((p) => !p.alive) && s.lives <= 0) {
        s.outcome = 'lose';
        s.phase = 'roundEnd';
        s.phaseT = 3;
        this.events.push({ k: 'round', winner: null });
      }
      return;
    }
    const practice = s.phase === 'lobby' || humans < 2;
    for (const p of s.players) if (!p.alive && p.dt > 1.6 && (practice || s.phase === 'countdown')) this.respawn(p);

    if (s.phase === 'play' && humans >= 2 && !this.pve) {
      const alive = s.players.filter((p) => p.alive);
      if (alive.length <= 1) {
        const w = alive[0];
        if (w) w.sc++;
        s.phase = 'roundEnd';
        s.phaseT = 3.5;
        this.events.push({ k: 'round', winner: w?.id ?? null });
      }
    }
  }

  /** Rules as seen by one player (personal buffs). */
  rulesFor(p: PlayerNet): Rules {
    if (p.spd <= 0) return this.rules;
    return { ...this.rules, physics: { ...this.rules.physics, moveSpeed: this.rules.physics.moveSpeed * 1.35 } };
  }

  // ------------------------------------------------------------- bots

  private stepBots(dt: number) {
    const s = this.state;
    for (const p of s.players) {
      if (!p.bot) continue;
      this.ensureBotBody(p);
      const b = this.botBodies.get(p.id)!;
      if (!p.alive) continue;
      let input = this.botThink(p, b, dt);
      if (s.phase === 'countdown' || s.phase === 'roundEnd' || s.phase === 'matchEnd' || p.q > 0) input = emptyInput();
      b.energy = p.en;
      const ev = stepBody(b, input, this.rulesFor(p), this.parsed, charById(p.char), dt);
      if (ev.shoot) {
        this.spawnShot(p.id, b.x, b.y, ev.shoot.dx, ev.shoot.dy);
        if (p.wpn === 'rapid') b.shotCd *= 0.45;
        if (p.wpn === 'heavy') b.shotCd *= 1.6;
      }
      if (ev.slamLanded) this.slam(p.id);
      p.x = b.x; p.y = b.y; p.vx = b.vx; p.vy = b.vy; p.f = b.facing; p.g = b.onGround; p.a = b.anim; p.en = b.energy;
      // bots use their inventory sensibly
      if (p.hp < 50 && p.inv.includes('potion')) this.useItem(p.id, p.inv.indexOf('potion'));
      if (p.ar < 10 && p.inv.includes('shield') && Math.random() < 0.01) this.useItem(p.id, p.inv.indexOf('shield'));
      if (p.en < 20 && p.inv.includes('battery')) this.useItem(p.id, p.inv.indexOf('battery'));
    }
  }

  private botThink(p: PlayerNet, b: Body, dt: number): InputState {
    const brain = this.botBrain.get(p.id)!;
    const s = this.state;
    const input = emptyInput();
    brain.think -= dt;
    const others = s.players.filter((q) => q.id !== p.id && q.alive);
    const holder = s.potato?.holder;
    const dist = (a: { x: number; y: number }) => Math.hypot(a.x - p.x, a.y - p.y);
    let target: { x: number; y: number; id?: string | number } | undefined = others.sort((a, c) => dist(a) - dist(c))[0];
    if (holder && holder !== p.id) target = others.find((q) => q.id === holder) ?? target;
    // go for nearby loot or threats sometimes
    const loot = s.ents.filter((e) => (e.k === 'pickup' || (e.k === 'chest' && !e.open && p.keys > 0 && (e.scanned || !this.pve))) && dist(e) < 90);
    if (loot.length && Math.random() < 0.6) target = loot.sort((a, c) => dist(a) - dist(c))[0];
    let aimAtThreats = false;
    if (this.pve) {
      // co-op bots hunt threats, scan chests and stand on cracks
      const jobs = s.ents.filter((e) => (e.k === 'threat' && e.life > 0) || (e.k === 'chest' && !e.open && !e.scanned));
      const job = jobs.sort((a, c) => dist(a) - dist(c))[0];
      if (job) { target = job; aimAtThreats = true; }
    }
    if (brain.think <= 0) {
      brain.think = 0.25 + Math.random() * 0.35;
      if (target) {
        let dx = target.x - p.x;
        if (Math.abs(dx) > W / 2) dx = -dx;
        brain.dir = Math.sign(dx) || 1;
        if (holder && holder !== p.id && target.id === holder) brain.dir = -brain.dir;
        if (Math.random() < 0.15) brain.dir = -brain.dir;
      } else brain.dir = Math.random() < 0.5 ? -1 : 1;
    }
    if (brain.dir > 0) input.right = true; else input.left = true;
    const ahead = tileAt(this.parsed, Math.floor((p.x + brain.dir * 10) / TILE), Math.floor((p.y - 4) / TILE));
    brain.jumpT -= dt;
    let jump = false;
    if (ahead === 1 && brain.jumpT <= 0) jump = true;
    if (target && target.y < p.y - 20 && b.onGround && Math.random() < 0.04) jump = true;
    if (!b.onGround && b.vy > 0 && Math.random() < 0.02) jump = true;
    if (this.rules.floor === 'lava' && b.onGround && b.groundTile === 1) jump = true;
    if (jump) brain.jumpT = 0.3;
    input.jump = jump || (!b.onGround && b.vy < 0);
    input.jumpPressed = jump && !brain.prevJump;
    brain.prevJump = jump;
    const onCrack = this.pve && target && 'k' in target && (target as Ent).threat === 'vuln' && Math.abs(target.x - p.x) < 8;
    if (onCrack) { input.left = input.right = false; input.down = true; }
    if (target && !onCrack && (s.phase !== 'lobby' || aimAtThreats) && Math.random() < (aimAtThreats ? 0.12 : 0.06)) {
      const dy = target.y - 4 - p.y + (aimAtThreats ? 6 : 0);
      if (Math.abs(dy) < 14) input.shootPressed = true;
      else if (Math.abs(target.x - p.x) < 14) { input.shootPressed = true; input.up = dy < 0; input.down = dy > 0; input.left = input.right = false; }
    }
    if (s.phase === 'lobby' && Math.random() < 0.01) input.shootPressed = true;
    if (Math.random() < 0.005) input.perkPressed = true;
    return input;
  }

  // ------------------------------------------------------------- hazards

  private stepHazards(dt: number) {
    const s = this.state;
    const R = this.rules;
    const live = s.phase === 'play' || s.phase === 'lobby';

    if (R.risingLava && live) s.lava = Math.min(H * 0.55, s.lava + 5 * dt);
    else if (!R.risingLava) s.lava = Math.max(0, s.lava - 30 * dt);

    for (const p of s.players) {
      if (!p.alive) continue;
      if (R.floor === 'lava' && p.g) {
        const below = tileAt(this.parsed, Math.floor(p.x / TILE), Math.floor((p.y + 1) / TILE));
        const t = below === 1 ? (this.lavaT.get(p.id) ?? 0) + dt : 0;
        this.lavaT.set(p.id, t);
        if (t > 0.3) this.hurt(p, 40, 'lava');
      } else this.lavaT.set(p.id, 0);
      if (s.lava > 0 && p.y > H - s.lava + 2) this.hurt(p, 45, 'lava');
      if (R.trail && live && p.g && Math.abs(p.vx) > 25) {
        const t = (this.trailT.get(p.id) ?? 0) + dt;
        if (t >= R.trail.every) {
          this.trailT.set(p.id, 0);
          this.dropTrail(p, R.trail.kind);
        } else this.trailT.set(p.id, t);
      }
    }

    // hot potato
    if (R.hotPotato && live) {
      const alive = s.players.filter((p) => p.alive);
      if (!s.potato && alive.length > 0) {
        const h = alive[Math.floor(Math.random() * alive.length)];
        s.potato = { holder: h.id, fuse: R.hotPotato.fuse, passCd: 1 };
        this.events.push({ k: 'potato', id: h.id });
      }
      if (s.potato) {
        const holder = s.players.find((p) => p.id === s.potato!.holder);
        if (!holder || !holder.alive) s.potato = null;
        else {
          s.potato.fuse -= dt;
          s.potato.passCd -= dt;
          if (s.potato.passCd <= 0) {
            const { w, h } = hitbox(R.physics.playerScale);
            const other = alive.find((q) => q !== holder && Math.abs(q.x - holder.x) < w + 2 && Math.abs(q.y - holder.y) < h);
            if (other) {
              s.potato.holder = other.id;
              s.potato.passCd = 0.6;
              this.events.push({ k: 'potato', id: other.id });
            }
          }
          if (s.potato && s.potato.fuse <= 0) {
            const x = holder.x, y = holder.y - 6;
            s.potato = null;
            holder.it = 0;
            this.hurt(holder, 200, 'potato');
            this.explode(x, y, BOOM_R * 1.3, undefined);
          }
        }
      }
    } else if (!R.hotPotato) s.potato = null;

    // rains
    R.rains.forEach((rain, i) => {
      if (!live) return;
      this.rainT[i] = (this.rainT[i] ?? 0) + dt;
      if (this.rainT[i] < 1 / rain.rate) return;
      this.rainT[i] = 0;
      if (s.ents.length > 140) return;
      let x = Math.random() * W, y = -8, vx = (Math.random() - 0.5) * 40, vy = 30;
      if (rain.origin === 'sides') {
        const left = Math.random() < 0.5;
        x = left ? -6 : W + 6;
        y = 20 + Math.random() * (H - 60);
        vx = (left ? 1 : -1) * (80 + Math.random() * 60);
        vy = -60;
      } else if (rain.origin === 'center') {
        x = W / 2; y = H / 2; vx = (Math.random() - 0.5) * 300; vy = -200 - Math.random() * 100;
      }
      s.ents.push({
        id: s.nextId++, k: 'item', x, y, vx, vy, life: 9, age: 0,
        shape: rain.shape, color: rain.color, size: rain.size, lethal: rain.lethal, explodes: rain.explodes,
        bounce: rain.bounce, homing: rain.homing, grav: rain.gravity, fuse: rain.explodes ? 3 + Math.random() * 2 : undefined,
      });
    });
  }

  private dropTrail(p: PlayerNet, kind: 'bomb' | 'fire' | 'slime' | 'flower' | 'banana') {
    const s = this.state;
    if (s.ents.length > 160) return;
    const base = { id: s.nextId++, k: 'item' as const, x: p.x - p.f * 6, y: p.y - 3, vx: 0, vy: 0, age: 0, owner: p.id };
    if (kind === 'bomb') s.ents.push({ ...base, shape: 'bomb', color: '#303040', size: 7, life: 6, fuse: 1.6, explodes: true, grav: 1, bounce: 0.2 });
    else if (kind === 'fire') s.ents.push({ ...base, shape: 'fire', color: '#ff7a20', size: 6, life: 2.4, lethal: true, grav: 0 });
    else if (kind === 'slime') s.ents.push({ ...base, shape: 'slime', color: '#70e060', size: 7, life: 6, grav: 1 });
    else if (kind === 'banana') s.ents.push({ ...base, shape: 'banana', color: '#ffe040', size: 7, life: 12, grav: 1 });
    else s.ents.push({ ...base, shape: 'flower', color: '#ff70c0', size: 6, life: 10, grav: 1 });
  }

  // ------------------------------------------------------------- loot: pickups, coins, keys, chests

  private spawnPickup(item: ItemKind, at?: { x: number; y: number }, vy = 0) {
    const s = this.state;
    const sp = at ?? this.randomSpot();
    s.ents.push({ id: s.nextId++, k: 'pickup', item, x: sp.x, y: sp.y - 6, vx: at ? (Math.random() - 0.5) * 120 : 0, vy, life: 25, age: 0, size: 8, grav: at ? 1 : 0 });
  }

  private spawnChest(infected = this.pve && Math.random() < 0.35) {
    const s = this.state;
    const sp = this.randomSpot(0);
    s.ents.push({ id: s.nextId++, k: 'chest', x: sp.x, y: sp.y, vx: 0, vy: 0, life: 1e9, age: 0, size: 12, open: false, infected });
  }

  private randomLoot(): ItemKind {
    const table: [ItemKind, number][] = [
      ['potion', 18], ['shield', 14], ['battery', 10], ['triple', 9], ['rapid', 9], ['heavy', 6], ['boots', 8], ['power', 8], ['coin', 30],
    ];
    const total = table.reduce((a, [, w]) => a + w, 0);
    let r = Math.random() * total;
    for (const [k, w] of table) if ((r -= w) <= 0) return k;
    return 'coin';
  }

  private stepLoot(dt: number) {
    const s = this.state;
    if (!this.pve && !this.rules.lootRain) return;
    const live = s.phase === 'play' || s.phase === 'lobby';
    if (!live) return;
    const R = this.rules;
    const pickups = s.ents.filter((e) => e.k === 'pickup');
    const coinRush = s.mission?.kind === 'coins' && !s.mission.done;
    s.timers.pickup -= dt * (R.lootRain ? 3 : coinRush ? 2.5 : 1);
    if (s.timers.pickup <= 0) {
      s.timers.pickup = 4 + Math.random() * 3;
      if (pickups.length < (R.lootRain ? 12 : 6)) {
        const coinMission = s.mission?.kind === 'coins' && !s.mission.done;
        this.spawnPickup(coinMission && Math.random() < 0.6 ? 'coin' : this.randomLoot());
      }
    }
    // one key at a time
    s.timers.key -= dt;
    const closed = s.ents.filter((e) => e.k === 'chest' && !e.open).length;
    if (s.timers.key <= 0) {
      s.timers.key = 12;
      const keyExists = pickups.some((e) => e.item === 'key') || s.players.some((p) => p.keys > 0);
      if (!keyExists && closed > 0) this.spawnPickup('key');
      if (closed === 0 && (s.phase === 'lobby' || R.lootRain || Math.random() < 0.3)) this.spawnChest();
    }
    if (R.lootRain && closed < 3 && Math.random() < dt * 0.15) this.spawnChest();

    // collection
    const { w, h } = hitbox(R.physics.playerScale);
    for (const e of s.ents) {
      if (e.k !== 'pickup' && e.k !== 'chest') continue;
      for (const p of s.players) {
        if (!p.alive || p.q > 0) continue;
        if (Math.abs(p.x - e.x) > w / 2 + e.size / 2 || p.y < e.y - e.size || p.y - h > e.y + 4) continue;
        if (e.k === 'pickup' && e.life > 0) {
          if (this.collect(p, e.item!)) e.life = 0;
        } else if (e.k === 'chest' && !e.open && p.keys > 0) {
          p.keys--;
          e.open = true;
          e.life = 3;
          if (e.infected) {
            // opened without checking: the malware jumps out
            this.events.push({ k: 'infected', id: p.id, x: e.x, y: e.y });
            for (let i = 0; i < 3; i++) this.spawnBug(e.x, e.y - 8);
            this.hurt(p, 15, 'threat');
            continue;
          }
          this.stat(p.id).chests++;
          this.events.push({ k: 'chest', id: p.id, x: e.x, y: e.y });
          for (let i = 0; i < 2; i++) this.spawnPickup(this.randomLoot(), { x: e.x, y: e.y - 6 }, -220);
          for (let i = 0; i < 2; i++) this.spawnPickup('coin', { x: e.x, y: e.y - 6 }, -260);
          this.progress(p, 'chest', 1);
        }
      }
    }
  }

  /** A new mod arrived: hand out its one-time power-up (once per mod, even across host changes). */
  onNewMod(m: ModRecord) {
    const s = this.state;
    if (!m.spec.giveAll || s.gifts.includes(m.id)) return;
    s.gifts = [...s.gifts.slice(-40), m.id];
    for (const p of s.players) if (p.alive) this.collect(p, m.spec.giveAll as ItemKind);
  }

  collect(p: PlayerNet, item: ItemKind): boolean {
    if (INVENTORY_KINDS.includes(item)) {
      if (p.inv.length >= INVENTORY_SIZE) return false;
      p.inv.push(item);
    } else if (item === 'triple' || item === 'rapid' || item === 'heavy') {
      p.wpn = item;
      p.ammo = AMMO[item];
    } else if (item === 'boots') p.spd = 15;
    else if (item === 'power') p.pow = 15;
    else if (item === 'coin') {
      p.coins++;
      this.stat(p.id).coins++;
      this.progress(p, 'coins', 1);
    } else if (item === 'key') p.keys++;
    this.stat(p.id).items++;
    this.events.push({ k: 'pickup', id: p.id, item, x: p.x, y: p.y - 8 });
    return true;
  }

  // ------------------------------------------------------------- cyber threats (identify them to beat them)

  private stepThreats(dt: number) {
    const s = this.state;
    const live = (s.phase === 'play' || s.phase === 'lobby') && (this.pve || this.rules.cyberAttack);
    const threats = s.ents.filter((e) => e.k === 'threat');
    if (live) {
      const m = s.mission && !s.mission.done ? s.mission.kind : null;
      const busy = m === 'identify' || m === 'survive' || m === 'threats';
      const rate = (this.rules.cyberAttack ? 2.5 : busy ? 1.5 : s.phase === 'lobby' ? 0.5 : 0.8) * (0.8 + s.stage * 0.12);
      s.timers.threat -= dt * rate;
      if (s.timers.threat <= 0) {
        s.timers.threat = 10;
        const cap = Math.min(7, 2 + Math.ceil(s.players.length / 2) + Math.floor(s.stage / 2));
        const n = Math.max(0, Math.min(cap - threats.length, this.rules.cyberAttack ? 3 : 2));
        for (let i = 0; i < n; i++) this.spawnThreat(undefined, m === 'identify');
        if (n > 0) this.events.push({ k: 'wave', n });
      }
    }
    const { w, h } = hitbox(this.rules.physics.playerScale);
    const touching = (p: PlayerNet, e: Ent, r: number) => Math.abs(p.x - e.x) < w / 2 + r && e.y > p.y - h - r && e.y < p.y + r;
    for (const e of threats) {
      if (e.life <= 0) continue;
      // phishing in disguise: waits for someone to grab it
      if (e.disguise) {
        for (const p of s.players) if (p.alive && p.q <= 0 && touching(p, e, 5)) { this.phishHook(p, e); break; }
        continue;
      }
      // vulnerability: a glitch crack that leaks bugs until someone patches it
      if (e.threat === 'vuln') {
        e.spawnT = (e.spawnT ?? 4) - dt;
        if (e.spawnT <= 0 && live) {
          e.spawnT = 7;
          if (threats.length < 9) this.spawnBug(e.x, e.y - 6);
        }
        let patching = false;
        for (const p of s.players) {
          if (!p.alive || !p.g || Math.abs(p.x - e.x) > 11 || Math.abs(p.y - e.y) > 3) continue;
          if (p.bot || this.holdingDown.get(p.id)) {
            patching = true;
            e.patch = (e.patch ?? 0) + dt;
            if (e.patch >= 1.5) { this.stat(p.id).patched++; this.defeat(e, p, 'patch'); break; }
          }
        }
        if (!patching) e.patch = Math.max(0, (e.patch ?? 0) - dt * 0.5);
        continue;
      }
      const target = s.players.filter((p) => p.alive).sort((a, b) => Math.hypot(a.x - e.x, a.y - e.y) - Math.hypot(b.x - e.x, b.y - e.y))[0];
      const speed = e.rage ? 1.5 : 1;
      if (e.boss) {
        e.spawnT = (e.spawnT ?? 4) - dt;
        if (e.spawnT <= 0) { e.spawnT = 5; this.spawnBug(e.x, e.y - 20); }
      }
      if (e.threat === 'phishing') {
        // revealed phishing flies away toward the next victim
        if (target) {
          let dx = target.x - e.x;
          if (Math.abs(dx) > W / 2) dx = -dx;
          e.vx += Math.sign(dx) * 70 * dt * speed;
          e.vy += (Math.sign(target.y - 8 - e.y) * 60 + Math.sin(e.age * 4) * 40) * dt * speed;
        }
        e.vx = Math.max(-60 * speed, Math.min(60 * speed, e.vx));
        e.vy = Math.max(-45, Math.min(45, e.vy));
        e.x = wrap(e.x + e.vx * dt, W);
        e.y = Math.max(8, Math.min(H - 8, e.y + e.vy * dt));
      } else {
        // walkers (malware bugs, weak-password locks, boss): gravity + walk, hop over walls
        e.vy = Math.min(400, e.vy + 700 * dt);
        const pace = e.boss ? 26 : e.threat === 'weakpass' ? 34 : 44;
        if (target && Math.random() < dt * 2) e.vx = Math.sign(target.x - e.x || 1) * pace * speed;
        const nx = e.x + e.vx * dt;
        if (tileAt(this.parsed, Math.floor((nx + Math.sign(e.vx) * (e.boss ? 10 : 5)) / TILE), Math.floor((e.y - 3) / TILE)) === 1) {
          e.vx = -e.vx;
          e.vy = e.threat === 'weakpass' || e.boss ? -260 : -180;
        } else e.x = wrap(nx, W);
        const ny = e.y + e.vy * dt;
        const below = tileAt(this.parsed, Math.floor(e.x / TILE), Math.floor(ny / TILE));
        if (e.vy > 0 && below && Math.floor(ny / TILE) > Math.floor(e.y / TILE - 0.001)) {
          e.y = Math.floor(ny / TILE) * TILE;
          e.vy = 0;
        } else e.y = wrap(ny, H);
      }
      for (const p of s.players) {
        if (!p.alive) continue;
        if (touching(p, e, e.boss ? 11 : 5)) {
          this.hurt(p, e.boss ? 20 : e.rage ? 14 : 9, 'threat');
          p.it = Math.max(p.it, 0.7);
          this.kick(p, Math.sign(p.x - e.x || 1) * 160, -120);
        }
      }
    }
  }

  spawnThreat(kind?: ThreatKind, disguised = false) {
    const s = this.state;
    if (!kind) {
      const r = Math.random();
      kind = r < 0.3 ? 'phishing' : r < 0.6 ? 'malware' : r < 0.85 ? 'weakpass' : 'vuln';
      if (kind === 'vuln' && s.ents.filter((e) => e.threat === 'vuln').length >= 2) kind = 'malware';
    }
    const id = s.nextId++;
    if (kind === 'phishing' && (disguised || Math.random() < 0.6)) {
      const sp = this.randomSpot();
      const looks: ItemKind[] = ['coin', 'potion', 'shield', 'coin'];
      s.ents.push({ id, k: 'threat', threat: 'phishing', disguise: looks[Math.floor(Math.random() * looks.length)], x: sp.x, y: sp.y - 6, vx: 0, vy: 0, life: 60, age: 0, size: 8, hp: 1 });
      return;
    }
    if (kind === 'vuln') {
      const sp = this.randomSpot(40);
      s.ents.push({ id, k: 'threat', threat: 'vuln', x: sp.x, y: sp.y, vx: 0, vy: 0, life: 1e9, age: 0, size: 12, patch: 0, spawnT: 5 });
      return;
    }
    const left = Math.random() < 0.5;
    if (kind === 'phishing') {
      s.ents.push({ id, k: 'threat', threat: kind, x: left ? 4 : W - 4, y: 30 + Math.random() * (H - 90), vx: left ? 30 : -30, vy: 0, life: 50, age: 0, size: 10, hp: 1 });
      return;
    }
    const sp = this.randomSpot(60);
    s.ents.push({ id, k: 'threat', threat: kind, x: sp.x, y: sp.y - 1, vx: left ? 30 : -30, vy: 0, life: 60, age: 0, size: 10, hp: kind === 'weakpass' ? 2 : 3 });
  }

  private spawnBug(x: number, y: number) {
    const s = this.state;
    s.ents.push({ id: s.nextId++, k: 'threat', threat: 'malware', x, y, vx: (Math.random() - 0.5) * 120, vy: -200, life: 40, age: 0, size: 8, hp: 1 });
  }

  private spawnBoss() {
    const s = this.state;
    const sp = this.randomSpot(80);
    s.ents.push({ id: s.nextId++, k: 'threat', threat: 'malware', boss: true, x: sp.x, y: sp.y - 1, vx: 20, vy: 0, life: 1e9, age: 0, size: 20, hp: 30, spawnT: 4 });
  }

  /** A shot touched a threat: each kind reacts differently. */
  private shootThreat(t: Ent, shooter: PlayerNet | undefined, shot: Ent) {
    if (t.disguise) {
      // identified! the fake pickup shows its real face
      t.disguise = undefined;
      t.vy = -60;
      if (shooter) {
        this.stat(shooter.id).identified++;
        this.progress(shooter, 'identify', 1);
        this.events.push({ k: 'reveal', id: shooter.id, kind: 'phishing', x: t.x, y: t.y });
      }
      return;
    }
    if (t.threat === 'vuln' || (t.threat === 'weakpass' && !shot.heavy)) {
      if (shooter) this.tipImmune(shooter, t.threat);
      return;
    }
    t.hp = (t.hp ?? 1) - (shot.heavy ? 3 : 1);
    t.vx += Math.sign(shot.vx || 1) * 30;
    if (t.hp <= 0) this.defeat(t, shooter, 'shot');
  }

  /** Shooting a chest scans it: infected ones release their malware right away. */
  private scanChest(c: Ent, shooter: PlayerNet | undefined) {
    if (c.open || c.scanned) return;
    c.scanned = true;
    if (c.infected) {
      c.infected = false;
      for (let i = 0; i < 2; i++) this.spawnBug(c.x, c.y - 10);
      if (shooter) {
        this.stat(shooter.id).identified++;
        this.progress(shooter, 'identify', 1);
        this.events.push({ k: 'reveal', id: shooter.id, kind: 'malware', x: c.x, y: c.y - 8 });
      }
    }
  }

  private tipImmune(p: PlayerNet, kind: ThreatKind) {
    const last = this.immuneTip.get(`${p.id}:${kind}`) ?? -99;
    if (this.state.t - last < 6) return;
    this.immuneTip.set(`${p.id}:${kind}`, this.state.t);
    this.events.push({ k: 'immune', id: p.id, kind });
  }

  private phishHook(p: PlayerNet, e: Ent) {
    let item: string | null = null;
    if (p.inv.length) item = p.inv.splice(Math.floor(Math.random() * p.inv.length), 1)[0];
    else if (p.coins > 0) { p.coins = Math.max(0, p.coins - 2); item = 'monedas'; }
    e.disguise = undefined;
    e.vy = -120;
    e.rage = true;
    p.q = 0.8;
    p.it = 0;
    p.sh = 0;
    this.hurt(p, 12, 'threat');
    this.events.push({ k: 'hooked', id: p.id, item });
  }

  private defeat(e: Ent, p: PlayerNet | undefined, how: string) {
    e.life = 0;
    this.events.push({ k: 'boom', x: e.x, y: e.y - 4, r: e.boss ? 30 : 10 });
    this.events.push({ k: 'neutralized', id: p?.id ?? '', kind: e.threat!, x: e.x, y: e.y, how });
    if (Math.random() < (e.boss ? 1 : 0.45)) this.spawnPickup(this.randomLoot(), { x: e.x, y: e.y - 6 }, -200);
    if (!p) return;
    this.stat(p.id).threats++;
    this.giveEnergy(p, 15);
    this.progress(p, 'threats', 1);
    if (how === 'patch') this.progress(p, 'patch', 1);
    if (e.boss) this.progress(p, 'boss', 1);
  }

  // ------------------------------------------------------------- missions

  private progress(p: PlayerNet, kind: MissionKind, n: number) {
    const s = this.state;
    if (this.pve) p.sc += kind === 'threats' || kind === 'boss' ? 3 : 1; // personal points in co-op
    const m = s.mission;
    if (!m || m.done || m.kind !== kind || s.phase !== 'play') return;
    m.prog.team = (m.prog.team ?? 0) + n;
    m.prog[p.id] = (m.prog[p.id] ?? 0) + n;
    if (m.prog.team >= m.goal) this.stageClear(p.id);
  }

  private stageClear(by: string) {
    const s = this.state;
    const m = s.mission!;
    m.done = by;
    this.events.push({ k: 'missionDone', id: by, kind: m.kind });
    for (const e of s.ents) if (e.k === 'threat') { e.life = 0; this.events.push({ k: 'boom', x: e.x, y: e.y, r: 10 }); }
    s.ents = s.ents.filter((e) => e.k !== 'threat');
    if (by !== 'timeout') s.lives = Math.min(PVE_LIVES + 2, s.lives + 1);
    if (s.lives <= 0 && s.players.every((p) => !p.alive)) s.outcome = 'lose';
    s.phase = 'roundEnd';
    s.phaseT = 3.5;
  }

  private stepMission(dt: number) {
    const m = this.state.mission;
    if (!m || m.done || m.kind !== 'survive' || this.state.phase !== 'play') return;
    m.t -= dt;
    // survive = a timed cyber attack
    if (Math.random() < dt * 0.4 && this.state.ents.filter((e) => e.k === 'threat').length < 4) this.spawnThreat();
    if (m.t <= 0) {
      for (const p of this.state.players) if (p.alive) { p.ar = Math.min(60, p.ar + 30); this.collect(p, 'coin'); p.sc += 2; }
      this.stageClear('all');
    }
  }

  // ------------------------------------------------------------- entities

  private solidAt(x: number, y: number, oneWay = false) {
    const t = tileAt(this.parsed, Math.floor(x / TILE), Math.floor(y / TILE));
    return t === 1 || (oneWay && t === 2);
  }

  private stepEnts(dt: number) {
    const s = this.state;
    const R = this.rules;
    const alive = s.players.filter((p) => p.alive);
    const { w: pw, h: ph } = hitbox(R.physics.playerScale);
    const keep: Ent[] = [];

    for (const e of s.ents) {
      e.age += dt;
      e.life -= dt;
      if (e.k === 'boom' || e.k === 'chest' || e.k === 'threat') {
        if (e.life > 0) keep.push(e);
        continue;
      }
      if (e.k === 'pickup') {
        if (e.grav) {
          e.vy = Math.min(300, e.vy + 600 * dt);
          const ny = e.y + e.vy * dt;
          if (e.vy > 0 && this.solidAt(e.x, ny + 4, true) && !this.solidAt(e.x, e.y + 3, true)) {
            e.y = Math.floor((ny + 4) / TILE) * TILE - 6;
            e.vy = 0;
            e.vx = 0;
            e.grav = 0;
          } else e.y = ny;
          const nx = e.x + e.vx * dt;
          if (!this.solidAt(nx, e.y)) e.x = wrap(nx, W);
          if (e.y > H + 10) e.life = 0;
        }
        if (e.life > 0) keep.push(e);
        continue;
      }
      if (e.k === 'shot') {
        const def = charById(e.char ?? 'brasa').shot;
        e.vy += def.gravity * dt;
        const nx = e.x + e.vx * dt, ny = e.y + e.vy * dt;
        if (!R.players.ghostShots && this.solidAt(nx, ny)) {
          const canBounce = !e.heavy && (def.bounce > 0 || R.players.shotsBounce) && (e.bounces ?? 0) < 4;
          if (canBounce) {
            e.bounces = (e.bounces ?? 0) + 1;
            const b = Math.max(def.bounce, R.players.shotsBounce ? 0.9 : 0);
            if (this.solidAt(nx, e.y)) e.vx = -e.vx * b;
            if (this.solidAt(e.x, ny)) e.vy = -e.vy * b;
          } else {
            e.life = 0;
          }
        } else {
          e.x = wrap(nx, W);
          e.y = wrap(ny, H);
        }
        // threats and chests react to shots (identification)
        for (const t of s.ents) {
          if (e.life <= 0) break;
          if (t.k === 'threat' && t.life > 0) {
            const tr = t.boss ? 14 : t.threat === 'vuln' ? 9 : 8;
            const ty = t.boss ? t.y - 10 : t.threat === 'vuln' ? t.y - 3 : t.y - 4;
            if (Math.abs(t.x - e.x) < tr && Math.abs(ty - e.y) < tr) {
              e.life = 0;
              this.shootThreat(t, s.players.find((p) => p.id === e.owner), e);
            }
          } else if (t.k === 'chest' && !t.open && this.pve && Math.abs(t.x - e.x) < 7 && e.y > t.y - 10 && e.y < t.y) {
            e.life = 0;
            this.scanChest(t, s.players.find((p) => p.id === e.owner));
          }
        }
        for (const p of alive) {
          if (e.life <= 0) break;
          if (!p.alive || this.pve || (p.id === e.owner && e.age < 0.25)) continue;
          if (Math.abs(p.x - e.x) < pw / 2 + e.size / 2 && e.y > p.y - ph - e.size / 2 && e.y < p.y + e.size / 2) {
            if (p.sh <= 0 && p.q <= 0) {
              this.hurt(p, e.dmg ?? 20, 'shot', e.owner);
              this.kick(p, Math.sign(e.vx || 1) * 70, -50);
            }
            e.life = 0;
          }
        }
        if (e.life <= 0 && e.heavy) this.explode(e.x, e.y, 16, e.owner, 30);
        if (e.life > 0) keep.push(e);
        continue;
      }

      // items: physics
      const g = 600 * (e.grav ?? 1) * R.physics.gravity;
      e.vy += g * dt;
      if (e.homing && alive.length) {
        const t = alive.reduce((a, b) => (Math.hypot(a.x - e.x, a.y - e.y) < Math.hypot(b.x - e.x, b.y - e.y) ? a : b));
        e.vx += Math.sign(t.x - e.x) * 160 * dt;
        e.vx = Math.max(-140, Math.min(140, e.vx));
      }
      e.vx += R.physics.wind * dt * 0.5;
      let nx = e.x + e.vx * dt, ny = e.y + e.vy * dt;
      const r = e.size / 2;
      if (this.solidAt(nx + Math.sign(e.vx) * r, e.y)) {
        e.vx = -e.vx * (e.bounce ?? 0.3);
        nx = e.x;
      }
      if (e.vy > 0 && this.solidAt(nx, ny + r, true) && !this.solidAt(nx, e.y + r - 1, true)) {
        if (e.explodes && !e.fuse && e.age > 0.1) e.life = 0;
        e.vy = -e.vy * (e.bounce ?? 0.3);
        if (Math.abs(e.vy) < 30) e.vy = 0;
        e.vx *= e.shape === 'banana' || e.shape === 'slime' ? 0.5 : 0.85;
        ny = Math.floor((ny + r) / TILE) * TILE - r;
      } else if (e.vy < 0 && this.solidAt(nx, ny - r)) {
        e.vy = 0;
        ny = e.y;
      }
      e.x = nx;
      e.y = ny;
      if (e.y > H + 20 || e.x < -30 || e.x > W + 30) e.life = 0;
      if (e.y < -40) e.vy = Math.max(e.vy, 0);
      if (e.fuse !== undefined) {
        e.fuse -= dt;
        if (e.fuse <= 0) e.life = 0;
      }

      for (const p of alive) {
        if (!p.alive) continue;
        const touching = Math.abs(p.x - e.x) < pw / 2 + r && e.y > p.y - ph - r && e.y < p.y + r;
        if (!touching) continue;
        if (e.shape === 'banana' && p.g) {
          this.kick(p, p.f * 380, -120);
          e.life = 0;
        } else if (e.shape === 'slime') {
          this.kick(p, -p.vx * 0.5, 0);
        } else if (e.lethal && !(e.owner === p.id && e.age < 0.6)) {
          this.hurt(p, 35, e.shape ?? 'item', e.owner);
          if (e.shape !== 'fire') e.life = 0;
        } else if (e.explodes && !e.fuse && e.age > 0.15) {
          e.life = 0;
        } else if (!e.lethal && !e.explodes) {
          this.kick(p, Math.sign(p.x - e.x) * 140, -80);
        }
      }

      if (e.life <= 0) {
        if (e.explodes) this.explode(e.x, e.y, BOOM_R, e.owner);
        continue;
      }
      keep.push(e);
    }
    // explosions/pickups created during the loop were appended to s.ents and visited above
    s.ents = keep;
  }

  private checkStomps() {
    const s = this.state;
    if (s.phase === 'countdown') return;
    const { w, h } = hitbox(this.rules.physics.playerScale);
    const alive = s.players.filter((p) => p.alive);
    // stomping walkers: the only way (besides explosives) to crack a weak password
    for (const a of alive) {
      if (a.vy <= 40 || a.g) continue;
      for (const t of s.ents) {
        if (t.k !== 'threat' || t.life <= 0 || t.disguise || t.threat === 'vuln' || t.threat === 'phishing') continue;
        const top = t.y - (t.boss ? 22 : 10);
        if (Math.abs(a.x - t.x) < w / 2 + (t.boss ? 10 : 5) && a.y >= top - 3 && a.y <= top + 7) {
          t.hp = (t.hp ?? 1) - (t.threat === 'weakpass' ? 2 : t.boss ? 3 : 2);
          this.kick(a, a.vx, -280);
          if (t.hp <= 0) this.defeat(t, a, 'stomp');
        }
      }
    }
    for (const a of alive) {
      if (a.vy <= 40 || a.g || a.q > 0) continue;
      for (const b of alive) {
        if (a === b || !b.alive || !a.alive) continue;
        const dx = Math.abs(a.x - b.x);
        const top = b.y - h;
        if (dx < w * 0.9 && a.y >= top - 3 && a.y <= top + 7) {
          if (!this.pve) this.hurt(b, 60, 'stomp', a.id);
          this.kick(a, a.vx, -260);
        }
      }
    }
  }

  // ------------------------------------------------------------- damage

  private stat(id: string) {
    return (this.state.stats[id] ??= emptyStats());
  }

  private giveEnergy(p: PlayerNet, amount: number) {
    p.en = Math.min(100, p.en + amount);
    const b = this.botBodies.get(p.id);
    if (b) b.energy = p.en;
    else this.events.push({ k: 'energy', id: p.id, amount });
  }

  /** Armor absorbs first, then health (reduced by the character's resistance). */
  hurt(p: PlayerNet, amount: number, how: string, by?: string) {
    if (!p.alive || p.sh > 0 || p.it > 0 || p.q > 0) return;
    if (this.pve && by && by !== p.id && this.state.players.some((q) => q.id === by)) return; // co-op: no friendly fire
    if (this.pve && by === p.id && how === 'shot') return;
    const attacker = by ? this.state.players.find((q) => q.id === by) : undefined;
    let dmg = amount * (attacker && attacker.pow > 0 && how !== 'shot' ? 1.5 : 1) * (1 - (RESIST[p.char] ?? 0));
    const absorbed = Math.min(p.ar, dmg * 0.7);
    p.ar -= absorbed;
    dmg -= absorbed;
    p.hp -= dmg;
    p.it = 0.35;
    if (by && by !== p.id) this.stat(by).dmg += Math.round(amount);
    this.events.push({ k: 'hit', id: p.id, x: p.x, y: p.y - 8, amt: Math.round(amount) });
    if (p.hp <= 0) this.kill(p, how, by);
  }

  private kick(p: PlayerNet, vx: number, vy: number) {
    const k = this.rules.physics.knockback;
    vx *= k; vy *= k;
    if (p.bot) {
      const b = this.botBodies.get(p.id);
      if (b) { b.vx = vx; b.vy = vy; b.onGround = false; }
    } else if (p.id === this.selfId) this.onLocalKick(vx, vy);
    else this.events.push({ k: 'kick', id: p.id, vx, vy });
  }

  private shockwave(x: number, y: number, owner: string) {
    const s = this.state;
    this.events.push({ k: 'boom', x, y: y - 2, r: 18 });
    for (const p of s.players) {
      if (!p.alive || p.id === owner) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < 44) {
        this.hurt(p, 20, 'slam', owner);
        this.kick(p, Math.sign(p.x - x || 1) * 280, -220);
      }
    }
  }

  explode(x: number, y: number, r: number, owner?: string, dmg = 70) {
    const s = this.state;
    s.ents.push({ id: s.nextId++, k: 'boom', x, y, vx: 0, vy: 0, life: 0.45, age: 0, size: r });
    this.events.push({ k: 'boom', x, y, r });
    for (const t of s.ents) {
      if (t.k !== 'threat' || t.life <= 0 || t.disguise || t.threat === 'vuln') continue;
      if (Math.hypot(t.x - x, t.y - 6 - y) < r * 1.4) {
        t.hp = (t.hp ?? 1) - (t.boss ? 3 : 2);
        if (t.hp <= 0) this.defeat(t, s.players.find((p) => p.id === owner), 'boom');
      }
    }
    for (const p of s.players) {
      if (!p.alive) continue;
      const d = Math.hypot(p.x - x, p.y - 6 - y);
      if (d < r * 1.4) this.hurt(p, dmg * (d < r ? 1 : 0.5), 'boom', owner);
      if (d < r * 2.2) this.kick(p, Math.sign(p.x - x || 1) * 260, -240);
    }
  }

  kill(p: PlayerNet, how: string, by?: string) {
    if (!p.alive) return;
    p.alive = false;
    p.dt = 0;
    p.hp = 0;
    p.q = 0;
    this.stat(p.id).deaths++;
    if (by && by !== p.id) this.stat(by).kills++;
    // drop a key so chests stay reachable
    if (p.keys > 0) { this.spawnPickup('key', { x: p.x, y: p.y - 6 }, -200); p.keys = 0; }
    this.events.push({ k: 'die', id: p.id, x: p.x, y: p.y, by, how });
    if (this.rules.players.explodeOnDeath) this.explode(p.x, p.y - 6, BOOM_R * 1.1, by);
  }

  snapshot(): WorldState {
    return this.state;
  }

  drainEvents(): GameEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }
}

export const BOOM_RADIUS = BOOM_R;
