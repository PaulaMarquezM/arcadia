// Attract mode: four bots brawl behind the main menu while random mods rain down.
import { interpretLocally, RIDICULOUS_IDEAS, type ModRecord } from '../../supabase/functions/_shared/mods';
import { MAPS, mapById, parseMap } from './maps';
import { Renderer } from './render';
import { HostSim, newWorld } from './world';

export class Demo {
  private sim: HostSim;
  private renderer: Renderer;
  private raf = 0;
  private last = performance.now();
  private t = 0;
  private modT = 3;
  private mapT = 0;
  private mods: ModRecord[] = [];
  private parsed;
  onMod: (m: ModRecord) => void = () => {};

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new Renderer(canvas);
    const map = MAPS[Math.floor(Math.random() * MAPS.length)].id;
    this.sim = new HostSim(newWorld('demo', map), 'demo');
    this.parsed = parseMap(mapById(map));
    for (let i = 0; i < 4; i++) this.sim.addBot();
    this.sim.state.phase = 'lobby';
  }

  start() {
    this.last = performance.now();
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      const now = performance.now();
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      this.t += dt;
      this.modT -= dt;
      this.mapT += dt;
      if (this.modT <= 0) {
        this.modT = 7;
        const idea = RIDICULOUS_IDEAS[Math.floor(Math.random() * RIDICULOUS_IDEAS.length)];
        const m: ModRecord = { id: crypto.randomUUID(), prompt: idea, author: 'Demo', source: 'fallback', spec: interpretLocally(idea), createdAt: Date.now() };
        this.mods = [...this.mods.slice(-1), m];
        this.onMod(m);
      }
      if (this.mapT > 28) {
        this.mapT = 0;
        const next = MAPS[(MAPS.findIndex((m) => m.id === this.sim.state.map) + 1) % MAPS.length].id;
        this.sim.setMap(next);
        this.parsed = parseMap(mapById(next));
        this.mods = [];
      }
      this.sim.tick(dt, this.mods, Date.now());
      for (const ev of this.sim.drainEvents()) {
        if (ev.k === 'boom') this.renderer.explosion(ev.x, ev.y, ev.r * 0.6);
        if (ev.k === 'die') this.renderer.burst(ev.x, ev.y - 6, ['#ffffff', '#ffd84a', '#ff6b4a'], 18, 120, 260);
      }
      const s = this.sim.state;
      this.renderer.draw({
        map: this.parsed, rules: this.sim.rules, players: s.players, ents: s.ents, lava: s.lava,
        potatoHolder: s.potato?.holder ?? null, potatoFuse: s.potato?.fuse ?? 0, selfId: '', time: this.t, dt,
      });
    };
    loop();
  }

  stop() {
    cancelAnimationFrame(this.raf);
  }
}
