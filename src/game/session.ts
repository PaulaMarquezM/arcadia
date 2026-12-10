// One live match from the point of view of this browser.
//
// Netcode (hybrid authority):
//  * every peer simulates ITS OWN player locally (zero input lag) and streams it
//  * the HOST (oldest peer in Presence) owns everything else: projectiles, hazards,
//    deaths, score, bots, rounds; it broadcasts snapshots ~20 times per second
//  * if the host disconnects, the next oldest peer promotes itself and continues
//    from the last snapshot it received, so the match never ends abruptly

import { combineMods, type ModRecord, type Rules } from '../../supabase/functions/_shared/mods';
import * as api from '../net/api';
import type { RoomInfo } from '../net/api';
import { makeTransport, type PeerMeta, type Transport } from '../net/transport';
import { sfx } from './audio';
import { charById } from './characters';
import { Input } from './input';
import { mapById, parseMap, W, type ParsedMap } from './maps';
import { newBody, stepBody, tileAt, type Body } from './physics';
import { Renderer } from './render';
import { HostSim, newWorld, type GameEvent, type PlayerNet, type RemoteReport, type WorldState } from './world';

const STEP = 1 / 60;
const SNAP_HZ = 20;
const REPORT_HZ = 20;

export interface SessionHooks {
  onPeers(peers: PeerMeta[], hostId: string | null): void;
  onMod(mod: ModRecord, fresh: boolean): void;
  onEvent(ev: GameEvent, view: WorldState): void;
  onStatus(status: Transport['status']): void;
  onHost(isHost: boolean): void;
  onIdea(idea: string, from: string): void;
  onIdeas(list: string[]): void;
  onModSwap(oldId: string, mod: ModRecord): void;
}

export class Session {
  readonly transport: Transport;
  readonly renderer: Renderer;
  readonly input = new Input();
  mods: ModRecord[] = [];
  peers: PeerMeta[] = [];
  hostId: string | null = null;
  sim: HostSim | null = null;
  view: WorldState;
  rules: Rules;
  private parsed: ParsedMap;
  private body: Body;
  private mySeq = 0;
  private myAlive = false;
  private acc = 0;
  private last = performance.now();
  private snapTimer = 0;
  private reportTimer = 0;
  private snapAt = performance.now();
  private pendingEvents: GameEvent[] = [];
  private smooth = new Map<string, { x: number; y: number }>();
  private raf = 0;
  private stopFns: (() => void)[] = [];
  private savedResultFor = -1;
  private time = 0;
  private hostLostAt = 0;
  private syncTimer = 0;
  private saveTimer = 0;
  private lastDown = false;
  private localShots: { x: number; y: number; vx: number; vy: number; life: number; char: string; g: number; bounce: number; size: number }[] = [];

  constructor(
    public room: RoomInfo,
    public me: PeerMeta,
    canvas: HTMLCanvasElement,
    private hooks: SessionHooks,
    initialMap: string,
  ) {
    this.transport = makeTransport(room.code, { ...me });
    this.renderer = new Renderer(canvas);
    this.view = newWorld('', initialMap);
    this.parsed = parseMap(mapById(initialMap));
    this.rules = combineMods([], Date.now());
    this.body = newBody(W / 2, 40);
  }

  get isHost() {
    return this.hostId === this.me.id;
  }

  async start() {
    const t = this.transport;
    t.onStatus((s) => this.hooks.onStatus(s));
    t.onPeers((peers) => this.handlePeers(peers));
    t.on('st', (d: RemoteReport, from) => this.sim?.applyReport(from, d));
    t.on('act', (d: any, from) => {
      if (!this.sim) return;
      if (d.t === 'shot') this.sim.spawnShot(from, +d.x, +d.y, +d.dx, +d.dy);
      if (d.t === 'slam') this.sim.slam(from);
      if (d.t === 'use') this.sim.useItem(from, +d.slot);
    });
    t.on('snap', (d: { s: WorldState; ev: GameEvent[] }, from) => this.handleSnap(d, from));
    t.on('mod', (m: ModRecord) => this.addMod({ ...m, spec: m.spec }, true));
    t.on('mods', (list: ModRecord[]) => list.forEach((m) => this.addMod(m, false)));
    t.on('modswap', (d: { old: string; mod: ModRecord }) => this.swapMod(d.old, d.mod));
    t.on('hello', () => {
      if (this.isHost) t.send('mods', this.mods);
    });
    t.on('idea', (d: { idea: string; from: string }) => this.hooks.onIdea(d.idea, d.from));
    t.on('ideas', (d: { list: string[] }) => Array.isArray(d?.list) && this.hooks.onIdeas(d.list.map(String).slice(0, 3)));

    // durable mod history from Postgres + live inserts via Postgres Changes
    const history = await api.loadMods(this.room);
    history.forEach((m) => this.addMod(m, false));
    this.stopFns.push(api.watchMods(this.room, (m) => this.addMod(m, true)));

    await t.connect();
    t.send('hello', {});
    this.loop();
  }

  stop() {
    cancelAnimationFrame(this.raf);
    this.ticker?.postMessage(false);
    this.ticker?.terminate();
    this.stopFns.forEach((f) => f());
    this.transport.close();
    this.input.enabled = false;
  }

  // ---------------------------------------------------------------- presence / host election

  private handlePeers(peers: PeerMeta[]) {
    // presence can arrive empty or without us for a moment: we are always in the room
    if (!peers.some((p) => p.id === this.me.id)) peers = [...peers, { ...this.me }];
    this.peers = [...peers].sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id));
    const newHost = this.peers[0]?.id ?? this.me.id;
    const changed = newHost !== this.hostId;
    this.hostId = newHost;
    if (changed) {
      if (this.isHost && !this.sim) {
        // promote: continue from the last snapshot we saw (or a fresh world)
        const base: WorldState = this.view.host ? structuredClone(this.view) : this.restoreSnapshot() ?? newWorld(this.me.id, this.view.map);
        base.host = this.me.id;
        this.sim = new HostSim(base, this.me.id);
        this.sim.onLocalKick = (vx, vy) => this.kickMe(vx, vy);
        this.view = this.sim.state;
        this.transport.send('mods', this.mods);
      } else if (!this.isHost && this.sim) {
        this.sim = null;
      }
      this.hooks.onHost(this.isHost);
    }
    if (this.sim) {
      this.sim.syncHumans(this.peers.slice(0, 4).map((p) => ({ id: p.id, name: p.name, char: p.char })));
      void api.syncPresence(this.room, this.peers.map((p) => p.id));
    }
    this.hooks.onPeers(this.peers, this.hostId);
  }

  // ---------------------------------------------------------------- mods

  addMod(m: ModRecord, fresh: boolean) {
    if (!m?.id || this.mods.some((x) => x.id === m.id)) return;
    // the AI version of a preview we already show: swap silently instead of adding twice
    const preview = this.mods.find((x) => x.id.startsWith('tmp-') && x.prompt === m.prompt && x.author === m.author);
    if (preview) return this.swapMod(preview.id, m);
    this.mods.push(m);
    this.mods.sort((a, b) => a.createdAt - b.createdAt);
    if (fresh) {
      this.sim?.onNewMod(m);
      sfx.mod();
      this.renderer.flash = 0.15;
      this.renderer.shake(0.3);
    }
    this.hooks.onMod(m, fresh);
  }

  /** Replace an instant local preview with the AI's version (same slot in the timeline). */
  swapMod(oldId: string, mod: ModRecord) {
    const old = this.mods.find((m) => m.id === oldId);
    this.mods = this.mods.filter((m) => m.id !== oldId);
    if (this.mods.some((m) => m.id === mod.id)) { this.hooks.onModSwap(oldId, mod); return; }
    this.mods.push({ ...mod, createdAt: old?.createdAt ?? mod.createdAt });
    this.mods.sort((a, b) => a.createdAt - b.createdAt);
    this.hooks.onModSwap(oldId, mod);
  }

  shareSwap(oldId: string, mod: ModRecord) {
    this.swapMod(oldId, mod);
    this.transport.send('modswap', { old: oldId, mod });
  }

  /** Called by the UI after the proposal comes back (AI or fallback). */
  shareMod(m: ModRecord) {
    this.addMod(m, true);
    this.transport.send('mod', m);
  }

  /** Host: power-up suggestions everyone sees as one-click cards. */
  shareIdeas(list: string[]) {
    this.transport.send('ideas', { list });
    this.hooks.onIdeas(list);
  }

  shareIdea(idea: string) {
    this.transport.send('idea', { idea, from: this.me.name });
  }

  useItem(slot: number) {
    if (this.sim) this.sim.useItem(this.me.id, slot);
    else this.transport.send('act', { t: 'use', slot });
  }

  get energy() {
    return this.body.energy;
  }

  // ---------------------------------------------------------------- host controls

  setMap(id: string) {
    if (!this.sim) return;
    this.sim.setMap(id);
    this.parsed = parseMap(mapById(id));
    void api.updateRoom(this.room, { map: id });
  }
  setMode(mode: 'pvp' | 'pve') {
    this.sim?.setMode(mode);
  }
  startMatch() {
    this.sim?.startMatch();
    void api.updateRoom(this.room, { status: 'playing' });
  }
  backToLobby() {
    this.sim?.backToLobby();
    void api.updateRoom(this.room, { status: 'lobby' });
  }
  addBot() {
    this.sim?.addBot();
  }
  removeBot() {
    this.sim?.removeBot();
  }
  setTarget(n: number) {
    if (this.sim) this.sim.state.target = Math.max(1, Math.min(15, n));
  }

  updateMe(meta: Partial<PeerMeta>) {
    Object.assign(this.me, meta);
    this.transport.updateMe(meta);
  }

  // ---------------------------------------------------------------- network in

  private handleSnap(d: { s: WorldState; ev: GameEvent[] }, from: string) {
    if (this.isHost || from !== this.hostId) return; // only the elected host is authoritative
    const s = d.s;
    if (s.map !== this.view.map) this.parsed = parseMap(mapById(s.map));
    this.view = s;
    this.snapAt = performance.now();
    this.hostLostAt = 0;
    for (const ev of d.ev ?? []) this.handleEvent(ev);
  }

  private handleEvent(ev: GameEvent) {
    const r = this.renderer;
    const p = this.view.players.find((q) => q.id === ('id' in ev ? ev.id : ''));
    switch (ev.k) {
      case 'boom':
        r.explosion(ev.x, ev.y, ev.r);
        sfx.boom();
        break;
      case 'die': {
        const c = charById(p?.char ?? 'brasa');
        r.burst(ev.x, ev.y - 6, Object.values(c.palette).slice(1, 5), 26, 150, 260);
        r.shake(0.2);
        sfx.die();
        if (ev.id === this.me.id) this.myAlive = false;
        break;
      }
      case 'energy':
        if (ev.id === this.me.id) this.body.energy = Math.min(100, this.body.energy + ev.amount);
        break;
      case 'hit':
        r.burst(ev.x, ev.y, ['#ff5a6a', '#ffffff'], 6, 70, 200);
        if (ev.id === this.me.id) { r.shake(0.12); sfx.land(); }
        break;
      case 'pickup':
        r.burst(ev.x, ev.y, ['#ffd84a', '#ffffff'], 8, 60, 0);
        if (ev.id === this.me.id) sfx.pickup();
        break;
      case 'chest':
        r.burst(ev.x, ev.y - 6, ['#ffd84a', '#ff7a2f', '#ffffff'], 20, 120, 200);
        sfx.mod();
        break;
      case 'reveal':
        r.burst(ev.x, ev.y, ['#4ad6ff', '#7dff6a', '#ffffff'], 14, 90, 0);
        sfx.quiz();
        break;
      case 'neutralized':
        r.burst(ev.x, ev.y - 4, ['#7dff6a', '#58e0ff', '#ffffff'], 18, 110, 100);
        if (ev.id === this.me.id) sfx.pickup();
        break;
      case 'hooked':
        if (ev.id === this.me.id) { sfx.die(); r.shake(0.2); }
        break;
      case 'infected':
        r.burst(ev.x, ev.y - 6, ['#7dff6a', '#1a1024'], 22, 120, 200);
        sfx.boom();
        break;
      case 'missionDone':
        sfx.win();
        break;
      case 'kick':
        if (ev.id === this.me.id) this.kickMe(ev.vx, ev.vy);
        break;
      case 'spawn':
        if (ev.id === this.me.id) sfx.spawn();
        break;
      case 'shot':
        if (Math.random() < 0.7) r.burst(ev.x, ev.y, [charById(ev.char).shot.color], 3, 40, 0);
        break;
      case 'round':
        sfx.win();
        break;
      case 'potato':
        sfx.potato();
        break;
    }
    this.hooks.onEvent(ev, this.view);
  }

  private kickMe(vx: number, vy: number) {
    this.body.vx = vx;
    this.body.vy = vy;
    this.body.onGround = false;
  }

  // ---------------------------------------------------------------- main loop

  // Rendering follows requestAnimationFrame, but the simulation is clocked by a
  // Web Worker: browsers pause rAF in background tabs, and a host that switches
  // tabs must keep the match running for everyone else.
  private ticker: Worker | null = null;

  private loop() {
    const src = 'let id=0;onmessage=e=>{clearInterval(id);if(e.data)id=setInterval(()=>postMessage(0),1000/60)}';
    this.ticker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    this.ticker.onmessage = () => this.simulate();
    this.ticker.postMessage(true);
    const frame = () => {
      this.raf = requestAnimationFrame(frame);
      this.simulate();
      const now = performance.now();
      const dt = Math.min(0.1, (now - this.lastDraw) / 1000);
      this.lastDraw = now;
      this.draw(dt);
    };
    frame();
  }

  private lastDraw = performance.now();

  private simulate() {
    const now = performance.now();
    const elapsed = Math.min(0.25, (now - this.last) / 1000);
    this.last = now;
    this.time += elapsed;
    this.acc += elapsed;
    this.rules = combineMods(this.mods, Date.now());
    let first = true;
    while (this.acc >= STEP) {
      this.acc -= STEP;
      this.fixed(first);
      first = false;
    }
    this.watchdog(now);
  }

  private fixed(readInput: boolean) {
    const sim = this.sim;
    const view = this.view;
    const meNet = view.players.find((p) => p.id === this.me.id);

    // follow authoritative life/respawn decisions
    if (meNet) {
      if (meNet.seq !== this.mySeq) {
        this.mySeq = meNet.seq;
        this.body = newBody(meNet.x, meNet.y);
        this.myAlive = meNet.alive;
      }
      if (!meNet.alive) this.myAlive = false;
    }

    const frozen = view.phase === 'countdown' || view.phase === 'matchEnd' || (meNet?.q ?? 0) > 0;
    const slot = readInput ? this.input.takeUse() : -1;
    if (slot >= 0 && meNet?.alive && meNet.q <= 0) this.useItem(slot);
    const input0 = readInput ? this.input.read() : { ...this.input.read(), jumpPressed: false, shootPressed: false, perkPressed: false };
    const input = input0;
    this.lastDown = input.down;
    if (this.myAlive && meNet) {
      const char = charById(meNet.char);
      const rules = meNet.spd > 0 ? { ...this.rules, physics: { ...this.rules.physics, moveSpeed: this.rules.physics.moveSpeed * 1.35 } } : this.rules;
      const ev = stepBody(this.body, frozen ? { ...input, left: false, right: false, jumpPressed: false, shootPressed: false, perkPressed: false } : input, rules, this.parsed, char, STEP * this.rules.physics.timeScale);
      if (ev.jumped) { sfx.jump(); this.renderer.dust(this.body.x, this.body.y); }
      if (ev.landed) { sfx.land(); this.renderer.dust(this.body.x, this.body.y); }
      if (ev.bounced) sfx.jump();
      if (ev.shoot) {
        if (meNet.wpn === 'rapid') this.body.shotCd *= 0.45;
        if (meNet.wpn === 'heavy') this.body.shotCd *= 1.6;
        sfx.shoot();
        this.predictShot(meNet, ev.shoot.dx, ev.shoot.dy);
        if (sim) sim.spawnShot(this.me.id, this.body.x, this.body.y, ev.shoot.dx, ev.shoot.dy);
        else this.transport.send('act', { t: 'shot', x: r1(this.body.x), y: r1(this.body.y), dx: r2(ev.shoot.dx), dy: r2(ev.shoot.dy) });
      }
      if (ev.slamLanded) {
        this.renderer.shake(0.2);
        sfx.land();
        if (sim) sim.slam(this.me.id);
        else this.transport.send('act', { t: 'slam' });
      }
    }

    const report: RemoteReport = {
      x: r1(this.body.x), y: r1(this.body.y), vx: r1(this.body.vx), vy: r1(this.body.vy),
      f: this.body.facing, g: this.body.onGround, a: this.body.anim, seq: this.mySeq, en: Math.round(this.body.energy), d: this.lastDown,
    };

    if (sim) {
      if (this.myAlive) sim.applyReport(this.me.id, report);
      const prevPhase = sim.state.phase;
      sim.tick(STEP, this.mods, Date.now());
      for (const ev of sim.drainEvents()) {
        this.pendingEvents.push(ev);
        this.handleEvent(ev);
      }
      if (prevPhase !== 'matchEnd' && sim.state.phase === 'matchEnd') this.saveMatch();
      if (prevPhase === 'matchEnd' && sim.state.phase === 'lobby') void api.updateRoom(this.room, { status: 'lobby' });
      this.snapTimer += STEP;
      if (this.snapTimer >= 1 / SNAP_HZ) {
        this.snapTimer = 0;
        this.transport.send('snap', { s: compact(sim.state), ev: this.pendingEvents });
        this.pendingEvents = [];
      }
      this.saveTimer += STEP;
      if (this.saveTimer > 1) {
        this.saveTimer = 0;
        this.persistSnapshot();
      }
      this.syncTimer += STEP;
      if (this.syncTimer > 30) {
        this.syncTimer = 0;
        void api.syncPresence(this.room, this.peers.map((p) => p.id));
      }
    } else {
      this.reportTimer += STEP;
      if (this.reportTimer >= 1 / REPORT_HZ && this.myAlive) {
        this.reportTimer = 0;
        this.transport.send('st', report);
      }
    }
  }

  /** If snapshots stop while presence still lists the host, keep the world alive locally. */
  private watchdog(now: number) {
    if (this.isHost || !this.view.host) return;
    if (now - this.snapAt > 4000 && !this.hostLostAt) {
      this.hostLostAt = now;
      console.warn('[session] host silent for 4s');
    }
  }

  private draw(dt: number) {
    const v = this.view;
    const age = Math.min(0.15, (performance.now() - this.snapAt) / 1000);
    const players: PlayerNet[] = v.players.map((p) => {
      if (p.id === this.me.id) {
        return { ...p, x: this.body.x, y: this.body.y, f: this.body.facing, a: this.body.anim, alive: this.myAlive && p.alive };
      }
      if (this.sim) return p;
      // remote: extrapolate + smooth
      const tx = p.x + p.vx * age, ty = p.y + p.vy * age;
      let s = this.smooth.get(p.id);
      if (!s || Math.abs(s.x - tx) > W / 3 || Math.abs(s.y - ty) > 80) s = { x: tx, y: ty };
      s.x += (tx - s.x) * 0.45;
      s.y += (ty - s.y) * 0.45;
      this.smooth.set(p.id, s);
      return { ...p, x: s.x, y: s.y };
    });
    let ents = this.sim ? v.ents : v.ents.map((e) => (e.k === 'boom' || e.k === 'chest' ? e : { ...e, x: e.x + e.vx * age, y: e.y + e.vy * age }));
    // my own shots are drawn from local prediction (instant feedback, no round trip)
    this.stepLocalShots(dt);
    ents = ents.filter((e) => !(e.k === 'shot' && e.owner === this.me.id));
    for (const s of this.localShots)
      ents.push({ id: -1, k: 'shot', owner: this.me.id, char: s.char, x: s.x, y: s.y, vx: s.vx, vy: s.vy, life: s.life, age: 0, size: s.size });
    this.renderer.draw({
      map: this.parsed, rules: this.rules, players, ents, lava: v.lava,
      potatoHolder: v.potato?.holder ?? null, potatoFuse: v.potato?.fuse ?? 0,
      selfId: this.me.id, time: this.time, dt,
    });
  }

  // ---------------------------------------------------------------- local shot prediction

  private predictShot(meNet: PlayerNet, dx: number, dy: number) {
    const c = charById(meNet.char).shot;
    const sp = c.speed * this.rules.physics.projectileSpeed * (meNet.wpn === 'heavy' ? 0.8 : 1);
    const scale = this.rules.physics.playerScale;
    const angles = meNet.wpn === 'triple' ? [-0.28, 0, 0.28] : [0];
    for (const a of angles) {
      const vx = dx * Math.cos(a) - dy * Math.sin(a), vy = dx * Math.sin(a) + dy * Math.cos(a);
      this.localShots.push({
        x: this.body.x + vx * 6 * scale, y: this.body.y - 7 * scale + vy * 6 * scale, vx: vx * sp, vy: vy * sp,
        life: 2.2, char: meNet.char, g: c.gravity, bounce: Math.max(c.bounce, this.rules.players.shotsBounce ? 0.9 : 0),
        size: meNet.wpn === 'heavy' ? c.size + 3 : c.size,
      });
    }
    if (this.localShots.length > 40) this.localShots.splice(0, this.localShots.length - 40);
  }

  private stepLocalShots(dt: number) {
    const solid = (x: number, y: number) => tileAt(this.parsed, Math.floor(x / 16), Math.floor(y / 16)) === 1;
    const others = this.view.players.filter((p) => p.alive && p.id !== this.me.id);
    const h = 12 * this.rules.physics.playerScale;
    for (const s of this.localShots) {
      s.life -= dt;
      s.vy += s.g * dt;
      const nx = s.x + s.vx * dt, ny = s.y + s.vy * dt;
      if (!this.rules.players.ghostShots && solid(nx, ny)) {
        if (s.bounce > 0) {
          if (solid(nx, s.y)) s.vx = -s.vx * s.bounce;
          if (solid(s.x, ny)) s.vy = -s.vy * s.bounce;
        } else s.life = 0;
      } else {
        s.x = ((nx % W) + W) % W;
        s.y = ((ny % 240) + 240) % 240;
      }
      if (this.view.mode !== 'pve') for (const p of others) if (Math.abs(p.x - s.x) < 6 && s.y > p.y - h && s.y < p.y + 2) s.life = 0;
      for (const e of this.view.ents) if (e.k === 'threat' && Math.abs(e.x - s.x) < 8 && Math.abs(e.y - s.y) < 8) s.life = 0;
    }
    this.localShots = this.localShots.filter((s) => s.life > 0);
  }

  // ---------------------------------------------------------------- survive reloads

  private get storeKey() {
    return `arcadia:snap:${this.room.code}`;
  }

  private persistSnapshot() {
    try {
      sessionStorage.setItem(this.storeKey, JSON.stringify({ at: Date.now(), s: compact(this.sim!.state), mods: this.transport.kind === 'local' ? this.mods : [] }));
    } catch {
      /* storage full or blocked: not critical */
    }
  }

  /** If this tab was hosting this room a moment ago (reload, crash), continue that match. */
  private restoreSnapshot(): WorldState | null {
    try {
      const raw = sessionStorage.getItem(this.storeKey);
      if (!raw) return null;
      const { at, s, mods } = JSON.parse(raw) as { at: number; s: WorldState; mods: ModRecord[] };
      if (Date.now() - at > 120_000) return null;
      mods?.forEach((m) => this.addMod(m, false));
      for (const p of s.players) if (!p.bot && p.id !== this.me.id && !this.peers.some((q) => q.id === p.id)) p.alive = false;
      return s;
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------- results (Postgres + Storage)

  private saveMatch() {
    const s = this.sim!.state;
    if (this.savedResultFor === s.round) return;
    this.savedResultFor = s.round;
    const winner = s.players.find((p) => p.id === s.winner);
    const big = document.createElement('canvas');
    big.width = W * 3;
    big.height = this.renderer.canvas.height * 3;
    const g = big.getContext('2d')!;
    g.imageSmoothingEnabled = false;
    g.drawImage(this.renderer.canvas, 0, 0, big.width, big.height);
    big.toBlob((blob) => {
      void api.saveResult(this.room, {
        map: s.map,
        winnerId: winner?.id ?? null,
        winnerName: winner?.name ?? '???',
        scores: s.players.map((p) => ({ id: p.id, name: p.name, char: p.char, score: p.sc, bot: p.bot, stats: s.stats[p.id] })),
        modsCount: this.mods.length,
        rounds: s.round,
        screenshot: blob,
      });
    }, 'image/png');
  }
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;

function compact(s: WorldState): WorldState {
  return {
    ...s,
    phaseT: r2(s.phaseT),
    lava: r1(s.lava),
    potato: s.potato ? { ...s.potato, fuse: r2(s.potato.fuse) } : null,
    players: s.players.map((p) => ({ ...p, x: r1(p.x), y: r1(p.y), vx: r1(p.vx), vy: r1(p.vy), sh: r2(p.sh), dt: r2(p.dt) })),
    ents: s.ents.map((e) => ({ ...e, x: r1(e.x), y: r1(e.y), vx: r1(e.vx), vy: r1(e.vy), life: r2(e.life), age: r2(e.age), fuse: e.fuse === undefined ? undefined : r2(e.fuse) })),
  };
}
