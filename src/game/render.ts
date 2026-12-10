// Pixel-art renderer. Everything is drawn at 320x240 and upscaled with
// nearest-neighbour by CSS, so every rect here is a real "pixel".

import type { Rules } from '../../supabase/functions/_shared/mods';
import { charById, sprite } from './characters';
import { COLS, H, ROWS, TILE, W, type ParsedMap } from './maps';
import { tileAt } from './physics';
import { THREAT_INFO } from '../../supabase/functions/_shared/cyber';
import type { Ent, ItemKind, PlayerNet } from './world';

export const SLOT_COLORS = ['#ff6b4a', '#4ad6ff', '#ffd84a', '#c77dff'];

interface Particle {
  x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; size: number; grav: number;
}

// deterministic hash for per-tile texture
const hash = (a: number, b: number, s = 0) => {
  let h = (a * 374761393 + b * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};

export class Renderer {
  ctx: CanvasRenderingContext2D;
  private layer: HTMLCanvasElement | null = null;
  private bg: HTMLCanvasElement | null = null;
  private layerKey = '';
  private dark = document.createElement('canvas');
  particles: Particle[] = [];
  shakeT = 0;
  flash = 0;

  constructor(public canvas: HTMLCanvasElement) {
    canvas.width = W;
    canvas.height = H;
    this.ctx = canvas.getContext('2d')!;
    this.ctx.imageSmoothingEnabled = false;
    this.dark.width = W;
    this.dark.height = H;
  }

  // ---------------------------------------------------------------- particles

  burst(x: number, y: number, colors: string[], n = 14, speed = 120, grav = 300) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random() * 0.7);
      this.particles.push({
        x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - speed * 0.3,
        life: 0.4 + Math.random() * 0.6, max: 1, color: colors[i % colors.length], size: Math.random() < 0.3 ? 2 : 1, grav,
      });
    }
    if (this.particles.length > 600) this.particles.splice(0, this.particles.length - 600);
  }

  dust(x: number, y: number) {
    this.burst(x, y, ['#d8d0e8', '#9890b0'], 5, 40, -20);
  }

  explosion(x: number, y: number, r: number) {
    this.burst(x, y, ['#fff4c0', '#ffd040', '#ff8a20', '#d03a1a', '#3a2a3a'], 34, r * 7, 120);
    this.shake(0.35);
    this.flash = 0.12;
  }

  shake(t: number) {
    this.shakeT = Math.max(this.shakeT, t);
  }

  private stepParticles(dt: number) {
    for (const p of this.particles) {
      p.vy += p.grav * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 1 - 2 * dt;
      p.life -= dt;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
  }

  // ---------------------------------------------------------------- static layers

  private buildLayers(map: ParsedMap, floor: string) {
    const key = `${map.def.id}:${floor}`;
    if (key === this.layerKey) return;
    this.layerKey = key;
    const th = map.def.theme;

    this.bg = paintBackdrop(map);

    // tiles
    const layer = document.createElement('canvas');
    layer.width = W;
    layer.height = H;
    const g = layer.getContext('2d')!;
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const t = map.solid[r * COLS + c];
        const x = c * TILE, y = r * TILE;
        if (t === 1) this.drawRock(g, map, c, r, x, y);
        else if (t === 2) this.drawWood(g, map, c, r, x, y);
      }
    }
    // decor
    for (const d of map.decor) {
      if (d.kind === 'm') this.drawMushroom(g, d.x, d.y, th.glow);
      if (d.kind === 'c') this.drawCrystal(g, d.x, d.y, th.glow);
    }
    this.layer = layer;
  }

  private drawRock(g: CanvasRenderingContext2D, map: ParsedMap, c: number, r: number, x: number, y: number) {
    const id = map.def.id;
    if (id === 'forja') return drawBrick(g, map, c, r, x, y);
    if (id === 'templo') return drawIce(g, map, c, r, x, y);
    if (id === 'jardin') return drawGrass(g, map, c, r, x, y);
    const th = map.def.theme;
    const up = tileAt(map, c, r - 1) !== 1;
    const down = tileAt(map, c, r + 1) !== 1;
    const left = tileAt(map, c - 1, r) !== 1;
    const right = tileAt(map, c + 1, r) !== 1;
    g.fillStyle = th.rock;
    g.fillRect(x, y, TILE, TILE);
    // cobble pattern: 4 stones per tile
    for (let i = 0; i < 4; i++) {
      const sx = x + (i % 2) * 8 + (r % 2 ? 4 : 0) * (i < 2 ? 1 : 0);
      const sy = y + Math.floor(i / 2) * 8;
      g.fillStyle = th.rockDark;
      g.fillRect(sx, sy + 7, 8, 1);
      g.fillRect(sx + 7, sy, 1, 8);
      g.fillStyle = th.rockLight;
      g.fillRect(sx + 1, sy + 1, 2, 1);
      if (hash(c * 4 + i, r) > 0.6) g.fillRect(sx + 3, sy + 3, 1, 1);
    }
    g.fillStyle = th.rockDark;
    if (down) g.fillRect(x, y + TILE - 2, TILE, 2);
    if (left) g.fillRect(x, y, 1, TILE);
    if (right) g.fillRect(x + TILE - 1, y, 1, TILE);
    if (up) {
      g.fillStyle = th.rockLight;
      g.fillRect(x, y, TILE, 2);
      // jagged top edge
      g.fillStyle = th.rockDark;
      for (let i = 0; i < TILE; i += 2) if (hash(c * 16 + i, r, 7) > 0.65) g.fillRect(x + i, y + 2, 2, 1);
      // moss / frost tufts
      g.fillStyle = th.glow;
      if (hash(c, r, 3) > 0.7) g.fillRect(x + 3 + Math.floor(hash(c, r, 4) * 8), y - 1, 2, 1);
    }
  }

  private drawWood(g: CanvasRenderingContext2D, map: ParsedMap, c: number, r: number, x: number, y: number) {
    const th = map.def.theme;
    g.fillStyle = th.woodDark;
    g.fillRect(x, y, TILE, 6);
    g.fillStyle = th.wood;
    g.fillRect(x, y, TILE, 2);
    g.fillRect(x, y + 4, TILE, 1);
    // truss X pattern like a little bridge
    g.fillStyle = th.wood;
    for (let i = 0; i < 4; i++) {
      g.fillRect(x + 2 + i * 3, y + 2 + (i % 2), 1, 1);
      g.fillRect(x + 12 - i * 3, y + 2 + (i % 2), 1, 1);
    }
    g.fillStyle = '#00000055';
    g.fillRect(x, y + 6, TILE, 1);
    const l = tileAt(map, c - 1, r) !== 2, rr = tileAt(map, c + 1, r) !== 2;
    g.fillStyle = th.woodDark;
    if (l) g.fillRect(x, y, 2, 7);
    if (rr) g.fillRect(x + TILE - 2, y, 2, 7);
  }

  private drawMushroom(g: CanvasRenderingContext2D, x: number, y: number, glow: string) {
    for (let i = 0; i < 3; i++) {
      const mx = x + 2 + i * 5, h = 3 + ((i * 7) % 4);
      g.fillStyle = '#e8e0d0';
      g.fillRect(mx + 1, y + TILE - h, 1, h);
      g.fillStyle = glow;
      g.fillRect(mx - 1, y + TILE - h - 2, 5, 2);
      g.fillRect(mx, y + TILE - h - 3, 3, 1);
    }
  }

  private drawCrystal(g: CanvasRenderingContext2D, x: number, y: number, glow: string) {
    g.fillStyle = glow;
    g.fillRect(x + 6, y + 6, 3, 10);
    g.fillRect(x + 3, y + 10, 2, 6);
    g.fillRect(x + 10, y + 9, 2, 7);
    g.fillStyle = '#ffffff';
    g.fillRect(x + 7, y + 7, 1, 4);
  }

  // ---------------------------------------------------------------- frame

  draw(o: {
    map: ParsedMap;
    rules: Rules;
    players: PlayerNet[];
    ents: Ent[];
    lava: number;
    potatoHolder: string | null;
    potatoFuse: number;
    selfId: string;
    time: number;
    dt: number;
  }) {
    const { ctx } = this;
    const { map, rules, time } = o;
    this.stepParticles(o.dt);
    this.buildLayers(map, rules.floor);
    const th = map.def.theme;

    ctx.save();
    // screen shake
    const shake = Math.max(rules.visual.shake * 0.6, this.shakeT > 0 ? 1 : 0);
    this.shakeT = Math.max(0, this.shakeT - o.dt);
    if (shake > 0) ctx.translate(Math.round((Math.random() - 0.5) * 4 * shake), Math.round((Math.random() - 0.5) * 4 * shake));
    if (rules.visual.upsideDown) {
      ctx.translate(0, H);
      ctx.scale(1, -1);
    }

    ctx.drawImage(this.bg!, 0, 0);
    drawBackdropFx(ctx, map.def.id, th, time);

    // torches & glows behind tiles
    for (const d of map.decor) {
      const cx = d.x + 8, cy = d.y + 8;
      ctx.globalAlpha = 0.12 + 0.04 * Math.sin(time * 6 + d.x);
      ctx.fillStyle = d.kind === 't' ? '#ffb040' : th.glow;
      circle(ctx, cx, cy, 22);
      ctx.globalAlpha = 0.1;
      circle(ctx, cx, cy, 14);
      ctx.globalAlpha = 1;
    }
    ctx.drawImage(this.layer!, 0, 0);
    for (const d of map.decor) if (d.kind === 't') this.drawTorch(d.x, d.y, time);

    this.drawFloorEffect(map, rules.floor, time);

    // entities behind players
    for (const e of o.ents) {
      if (e.k !== 'chest') continue;
      drawChest(ctx, e.x, e.y, !!e.open, time);
      // tell: infected chests leak green glitch pixels now and then
      if (e.infected && !e.open && Math.floor(time * 5 + e.id) % 4 === 0) {
        ctx.fillStyle = '#7dff6a';
        ctx.fillRect(Math.round(e.x) - 5 + (e.id * 3) % 10, Math.round(e.y) - 11, 1, 1);
        ctx.fillRect(Math.round(e.x) + 3 - (e.id * 5) % 7, Math.round(e.y) - 5, 1, 1);
      }
      if (e.scanned && !e.open) {
        ctx.fillStyle = '#7dff6a';
        ctx.fillRect(Math.round(e.x) - 1, Math.round(e.y) - 15, 1, 1); ctx.fillRect(Math.round(e.x), Math.round(e.y) - 14, 1, 1); ctx.fillRect(Math.round(e.x) + 1, Math.round(e.y) - 15, 1, 1); ctx.fillRect(Math.round(e.x) + 2, Math.round(e.y) - 16, 1, 1);
      }
    }
    for (const e of o.ents) if (e.k === 'pickup' && e.item) drawPickup(ctx, e.item, e.x, e.y - 1 + Math.round(Math.sin(time * 4 + e.id)), time);
    for (const e of o.ents) if (e.k === 'item') this.drawItem(e, time);

    // players
    const scale = rules.physics.playerScale;
    o.players.forEach((p, idx) => {
      if (!p.alive) return;
      const c = charById(p.char);
      const spr = sprite(c, p.a, p.it > 0 && Math.floor(time * 30) % 2 === 0);
      const sw = Math.round(12 * scale), sh = Math.round(14 * scale);
      const x = Math.round(p.x - sw / 2), y = Math.round(p.y - sh);
      ctx.save();
      if (p.f < 0) {
        ctx.translate(x + sw, y);
        ctx.scale(-1, 1);
        ctx.drawImage(spr, 0, 0, sw, sh);
      } else ctx.drawImage(spr, x, y, sw, sh);
      ctx.restore();
      // wrap ghost: draw again on the other side near edges
      if (p.x < sw) ctx.drawImage(spr, x + W, y, sw, sh);
      if (p.x > W - sw) ctx.drawImage(spr, x - W, y, sw, sh);
      // shield bubble
      if (p.sh > 0 && (p.sh > 0.6 || Math.floor(time * 12) % 2 === 0)) {
        ctx.globalAlpha = 0.35;
        ctx.fillStyle = '#9dffb0';
        circle(ctx, p.x, p.y - sh / 2, Math.max(sw, sh) * 0.62);
        ctx.globalAlpha = 0.9;
        ctx.strokeStyle = '#d0ffd8';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(p.x, p.y - sh / 2, Math.max(sw, sh) * 0.62, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      // slot marker above head
      const slot = SLOT_COLORS[idx % 4];
      ctx.fillStyle = slot;
      const my = y - 5 + Math.round(Math.sin(time * 5 + idx) * 1);
      ctx.fillRect(Math.round(p.x) - 2, my, 5, 1);
      ctx.fillRect(Math.round(p.x) - 1, my + 1, 3, 1);
      ctx.fillRect(Math.round(p.x), my + 2, 1, 1);
      if (p.id === o.selfId) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(Math.round(p.x), my - 1, 1, 1);
      }
      // health / armor bar
      if (p.hp < 100 || p.ar > 0) {
        const bw = 14, bx = Math.round(p.x - bw / 2), by = y - 9;
        ctx.fillStyle = '#1a1024';
        ctx.fillRect(bx - 1, by - 1, bw + 2, 4);
        ctx.fillStyle = p.hp > 50 ? '#7dff6a' : p.hp > 25 ? '#ffd84a' : '#ff5a6a';
        ctx.fillRect(bx, by, Math.max(0, Math.round((bw * p.hp) / 100)), 2);
        if (p.ar > 0) { ctx.fillStyle = '#58e0ff'; ctx.fillRect(bx, by + 2, Math.round((bw * Math.min(60, p.ar)) / 60), 1); }
      }
      if (p.wpn) { ctx.fillStyle = '#ffd84a'; ctx.fillRect(Math.round(p.x + sw / 2), y + 3, 2, 2); }
      if (p.q > 0) {
        // hooked by phishing: little hook icon
        ctx.fillStyle = '#58e0ff';
        const sy = y - 16 + Math.round(Math.sin(time * 8));
        ctx.fillRect(Math.round(p.x) - 3, sy, 7, 5);
        ctx.fillStyle = '#04161d';
        ctx.fillRect(Math.round(p.x) - 2, sy + 1, 5, 3);
        ctx.fillStyle = '#58e0ff';
        ctx.fillRect(Math.round(p.x) - 1, sy + 2, 1 + (Math.floor(time * 6) % 3), 1);
      }
      // hot potato over the head
      if (o.potatoHolder === p.id) this.drawPotato(p.x, y - 10, o.potatoFuse, time);
    });

    for (const e of o.ents) {
      if (e.k !== 'threat' || !e.threat) continue;
      if (e.disguise) {
        // phishing in disguise: looks like loot, but a hook flickers every ~2 s
        drawPickup(ctx, e.disguise, e.x, e.y - 1 + Math.round(Math.sin(time * 4 + e.id)), time);
        const ph = (time + e.id * 0.37) % 2.2;
        if (ph < 0.25) {
          ctx.fillStyle = '#c8c8d8';
          ctx.fillRect(Math.round(e.x) + 3, Math.round(e.y) - 8, 1, 4);
          ctx.fillRect(Math.round(e.x) + 1, Math.round(e.y) - 4, 3, 1);
          ctx.fillRect(Math.round(e.x) + 1, Math.round(e.y) - 5, 1, 1);
        } else if (ph < 0.4) {
          ctx.globalAlpha = 0.5;
          ctx.fillStyle = '#4ad6ff';
          ctx.fillRect(Math.round(e.x) - 5, Math.round(e.y) - 1, 10, 1);
          ctx.globalAlpha = 1;
        }
        continue;
      }
      if (e.threat === 'vuln') { drawCrack(ctx, e, time); continue; }
      if (e.boss) {
        ctx.save();
        ctx.translate(Math.round(e.x), Math.round(e.y));
        ctx.scale(2, 2);
        drawThreat(ctx, { ...e, x: 0, y: 0 }, time);
        ctx.restore();
        ctx.fillStyle = '#1a1024';
        ctx.fillRect(Math.round(e.x) - 13, Math.round(e.y) - 34, 26, 4);
        ctx.fillStyle = '#ff5a6a';
        ctx.fillRect(Math.round(e.x) - 12, Math.round(e.y) - 33, Math.round((24 * Math.max(0, e.hp ?? 0)) / 30), 2);
      } else drawThreat(ctx, e, time);
    }
    for (const e of o.ents) {
      if (e.k === 'shot') this.drawShot(e, time);
      else if (e.k === 'boom') this.drawBoom(e);
    }

    // rising lava
    if (o.lava > 0) this.drawLava(H - o.lava, time);

    // particles
    for (const p of this.particles) {
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.fillStyle = p.color;
      ctx.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size);
    }
    ctx.globalAlpha = 1;

    // darkness with light around players and torches
    if (rules.visual.darkness > 0) {
      const d = this.dark.getContext('2d')!;
      d.globalCompositeOperation = 'source-over';
      d.clearRect(0, 0, W, H);
      d.fillStyle = `rgba(4,2,12,${rules.visual.darkness})`;
      d.fillRect(0, 0, W, H);
      d.globalCompositeOperation = 'destination-out';
      const lights: [number, number, number][] = [];
      for (const p of o.players) if (p.alive) lights.push([p.x, p.y - 7, p.id === o.selfId ? 46 : 26]);
      for (const t of map.decor) if (t.kind === 't') lights.push([t.x + 8, t.y + 6, 18]);
      for (const e of o.ents) if (e.k === 'boom' || e.k === 'shot') lights.push([e.x, e.y, e.k === 'boom' ? 50 : 14]);
      for (const [x, y, r] of lights) {
        // stepped (pixel) light falloff
        for (let i = 3; i >= 1; i--) {
          d.globalAlpha = 0.34;
          circle(d, x, y, (r * i) / 3);
        }
      }
      d.globalAlpha = 1;
      ctx.drawImage(this.dark, 0, 0);
    }

    if (rules.visual.tint) {
      ctx.globalAlpha = 0.18 + 0.06 * Math.sin(time * 4);
      ctx.fillStyle = rules.visual.tint;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }

    if (this.flash > 0) {
      ctx.globalAlpha = this.flash * 4;
      ctx.fillStyle = '#fff6e0';
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
      this.flash -= o.dt;
    }
    ctx.restore();
  }

  private drawTorch(x: number, y: number, t: number) {
    const { ctx } = this;
    ctx.fillStyle = '#5c3a1c';
    ctx.fillRect(x + 7, y + 8, 2, 7);
    ctx.fillStyle = '#a8743c';
    ctx.fillRect(x + 6, y + 7, 4, 2);
    const f = Math.floor(t * 10) % 3;
    ctx.fillStyle = '#ff5a1a';
    ctx.fillRect(x + 6, y + 3 - (f === 1 ? 1 : 0), 4, 4);
    ctx.fillStyle = '#ffb040';
    ctx.fillRect(x + 7, y + 2 - f % 2, 2, 4);
    ctx.fillStyle = '#fff4c0';
    ctx.fillRect(x + 7, y + 5, 1, 1);
  }

  private drawFloorEffect(map: ParsedMap, floor: string, t: number) {
    if (floor === 'normal') return;
    const { ctx } = this;
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        if (map.solid[r * COLS + c] !== 1 || tileAt(map, c, r - 1) === 1) continue;
        const x = c * TILE, y = r * TILE;
        if (floor === 'lava') {
          ctx.fillStyle = '#d03a1a';
          ctx.fillRect(x, y, TILE, 4);
          ctx.fillStyle = '#ff8a20';
          for (let i = 0; i < TILE; i += 2) {
            const h = 1 + Math.round((Math.sin(t * 5 + (x + i) * 0.4) + 1) * 1);
            ctx.fillRect(x + i, y - h + 2, 2, h);
          }
          ctx.fillStyle = '#ffe060';
          if (hash(c, Math.floor(t * 3)) > 0.8) ctx.fillRect(x + Math.floor(hash(c, r) * 14), y - 2, 1, 1);
        } else if (floor === 'ice') {
          ctx.fillStyle = '#c8f4ff';
          ctx.fillRect(x, y, TILE, 3);
          ctx.fillStyle = '#ffffff';
          const s = Math.floor((t * 20 + c * 7) % 24);
          if (s < TILE) ctx.fillRect(x + s, y, 2, 1);
        } else if (floor === 'bouncy') {
          ctx.fillStyle = '#ff5ad0';
          const h = 3 + Math.round(Math.sin(t * 8 + c) * 1);
          ctx.fillRect(x, y, TILE, h);
          ctx.fillStyle = '#ffc0f0';
          ctx.fillRect(x + 2, y, 4, 1);
        } else if (floor === 'sticky') {
          ctx.fillStyle = '#8a5a20';
          ctx.fillRect(x, y, TILE, 3);
          ctx.fillStyle = '#c08a3a';
          ctx.fillRect(x + (c % 3) * 4, y + 3, 2, 2 + Math.round(Math.sin(t * 2 + c)));
        } else if (floor.startsWith('conveyor')) {
          ctx.fillStyle = '#2a2a32';
          ctx.fillRect(x, y, TILE, 3);
          ctx.fillStyle = '#ffd040';
          const dir = floor === 'conveyor_left' ? -1 : 1;
          const off = Math.floor(((t * 30 * dir) % 6) + 6) % 6;
          for (let i = off; i < TILE; i += 6) ctx.fillRect(x + i, y + 1, 2, 1);
        }
      }
    }
  }

  private drawLava(top: number, t: number) {
    const { ctx } = this;
    ctx.fillStyle = '#b02a10';
    ctx.fillRect(0, top + 3, W, H - top);
    ctx.fillStyle = '#ff6a1a';
    for (let x = 0; x < W; x += 2) {
      const h = 3 + Math.round(Math.sin(t * 3 + x * 0.12) * 2);
      ctx.fillRect(x, top + 5 - h, 2, h);
    }
    ctx.fillStyle = '#ffd040';
    for (let i = 0; i < 12; i++) {
      const x = Math.floor(hash(i, Math.floor(t * 2)) * W);
      ctx.fillRect(x, top + 6 + Math.floor(hash(i, 2) * 10), 2, 1);
    }
  }

  private drawPotato(x: number, y: number, fuse: number, t: number) {
    const { ctx } = this;
    const pulse = fuse < 3 && Math.floor(t * (12 - fuse * 2)) % 2 === 0;
    ctx.fillStyle = pulse ? '#ff4030' : '#c8904a';
    ctx.fillRect(Math.round(x) - 4, Math.round(y) - 3, 8, 6);
    ctx.fillRect(Math.round(x) - 3, Math.round(y) - 4, 6, 8);
    ctx.fillStyle = '#7a5428';
    ctx.fillRect(Math.round(x) - 2, Math.round(y) - 1, 1, 1);
    ctx.fillRect(Math.round(x) + 1, Math.round(y) + 1, 1, 1);
    ctx.fillStyle = '#ffd040';
    ctx.fillRect(Math.round(x), Math.round(y) - 6, 1, 2);
    if (Math.floor(t * 20) % 2) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(Math.round(x), Math.round(y) - 7, 1, 1);
    }
  }

  private drawShot(e: Ent, t: number) {
    const { ctx } = this;
    const def = charById(e.char ?? 'brasa').shot;
    const x = Math.round(e.x), y = Math.round(e.y), s = e.size;
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = def.color;
    circle(ctx, x, y, s + 2);
    ctx.globalAlpha = 1;
    // trail
    ctx.fillStyle = def.color;
    ctx.fillRect(Math.round(x - e.vx * 0.02) - 1, Math.round(y - e.vy * 0.02) - 1, 2, 2);
    ctx.fillRect(Math.round(x - e.vx * 0.04), Math.round(y - e.vy * 0.04), 1, 1);
    ctx.fillRect(x - s / 2, y - s / 2, s, s);
    ctx.fillStyle = def.core;
    ctx.fillRect(x - 1, y - 1, 2, 2);
    if (Math.floor(t * 20) % 2) ctx.fillRect(x - s / 2, y - s / 2, 1, 1);
  }

  private drawBoom(e: Ent) {
    const { ctx } = this;
    const k = 1 - e.life / 0.45;
    const r = e.size * (0.5 + k * 0.7);
    ctx.fillStyle = k < 0.3 ? '#fff4c0' : k < 0.6 ? '#ffb040' : '#d03a1a';
    ctx.globalAlpha = 1 - k * 0.7;
    circle(ctx, e.x, e.y, r);
    ctx.fillStyle = '#3a2a3a';
    ctx.globalAlpha = k * 0.6;
    circle(ctx, e.x, e.y, r * k);
    ctx.globalAlpha = 1;
  }

  private drawItem(e: Ent, t: number) {
    const { ctx } = this;
    const x = Math.round(e.x), y = Math.round(e.y), s = Math.max(3, Math.round(e.size));
    const h = Math.floor(s / 2);
    const col = e.color ?? '#ffffff';
    switch (e.shape) {
      case 'bomb': {
        const blink = e.fuse !== undefined && e.fuse < 0.8 && Math.floor(t * 16) % 2 === 0;
        ctx.fillStyle = blink ? '#ff4030' : '#2a2838';
        circle(ctx, x, y, h + 0.5);
        ctx.fillStyle = '#6a6880';
        ctx.fillRect(x - h + 1, y - h + 1, 2, 1);
        ctx.fillStyle = '#c8a060';
        ctx.fillRect(x + 1, y - h - 2, 1, 2);
        ctx.fillStyle = Math.floor(t * 20) % 2 ? '#ffe040' : '#ff7a20';
        ctx.fillRect(x + 1, y - h - 3, 1, 1);
        break;
      }
      case 'potato':
        ctx.fillStyle = col;
        ctx.fillRect(x - h, y - h + 1, s, s - 2);
        ctx.fillRect(x - h + 1, y - h, s - 2, s);
        ctx.fillStyle = '#7a5428';
        ctx.fillRect(x - 1, y, 1, 1);
        ctx.fillRect(x + 1, y - 2, 1, 1);
        break;
      case 'fire': {
        const f = Math.floor(t * 12 + e.id) % 3;
        ctx.fillStyle = '#d03a1a';
        ctx.fillRect(x - 3, y - 1, 6, 4);
        ctx.fillStyle = '#ff8a20';
        ctx.fillRect(x - 2, y - 3 - f, 4, 4);
        ctx.fillStyle = '#ffe060';
        ctx.fillRect(x - 1, y - 1 - (f % 2), 2, 2);
        break;
      }
      case 'slime':
        ctx.fillStyle = col;
        ctx.fillRect(x - h, y, s, 3);
        ctx.fillRect(x - h + 1, y - 1, s - 2, 1);
        ctx.fillStyle = '#c0ffb0';
        ctx.fillRect(x - h + 1, y, 1, 1);
        break;
      case 'banana':
        ctx.fillStyle = '#ffe040';
        ctx.fillRect(x - 3, y + 1, 6, 2);
        ctx.fillRect(x - 4, y, 2, 1);
        ctx.fillRect(x + 2, y, 2, 1);
        ctx.fillStyle = '#7a5428';
        ctx.fillRect(x - 4, y - 1, 1, 1);
        break;
      case 'flower':
        ctx.fillStyle = '#3a9a3a';
        ctx.fillRect(x, y - 1, 1, 4);
        ctx.fillStyle = col;
        ctx.fillRect(x - 1, y - 3, 3, 3);
        ctx.fillStyle = '#ffe040';
        ctx.fillRect(x, y - 2, 1, 1);
        break;
      case 'anvil':
        ctx.fillStyle = '#4a4a58';
        ctx.fillRect(x - h, y - h, s, Math.ceil(s / 3));
        ctx.fillRect(x - h / 2, y - h, s / 2, s);
        ctx.fillRect(x - h, y + h - 2, s, 2);
        break;
      case 'duck':
      case 'chicken':
        ctx.fillStyle = e.shape === 'duck' ? '#ffd23a' : '#f4f0e8';
        ctx.fillRect(x - h, y - h + 2, s, s - 2);
        ctx.fillRect(x + (e.vx >= 0 ? 0 : -h), y - h, h, 3);
        ctx.fillStyle = '#ff8a20';
        ctx.fillRect(x + (e.vx >= 0 ? h : -h - 2), y - h + 1, 2, 1);
        ctx.fillStyle = '#101010';
        ctx.fillRect(x + (e.vx >= 0 ? 1 : -2), y - h + 1, 1, 1);
        if (e.shape === 'chicken') {
          ctx.fillStyle = '#e04040';
          ctx.fillRect(x - 1, y - h - 1, 2, 1);
        }
        break;
      case 'cheese':
        ctx.fillStyle = col;
        for (let i = 0; i < s; i++) ctx.fillRect(x - h, y - h + i, i + 1, 1);
        ctx.fillStyle = '#c89a20';
        ctx.fillRect(x - h + 2, y + 1, 1, 1);
        break;
      case 'star':
        ctx.fillStyle = col;
        ctx.fillRect(x - h, y, s, 1);
        ctx.fillRect(x, y - h, 1, s);
        ctx.fillRect(x - 1, y - 1, 3, 3);
        break;
      case 'meteor':
        ctx.fillStyle = '#ffb040';
        ctx.fillRect(Math.round(x - e.vx * 0.05) - 1, Math.round(y - e.vy * 0.05) - 1, 3, 3);
        ctx.fillStyle = '#ff5a1a';
        circle(ctx, x, y, h);
        ctx.fillStyle = '#5a3020';
        ctx.fillRect(x - 1, y - 1, 2, 2);
        break;
      case 'fish':
        ctx.fillStyle = col;
        ctx.fillRect(x - h, y - 1, s - 2, 3);
        ctx.fillRect(x + h - 2, y - 2, 2, 5);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(x - h + 1, y - 1, 1, 1);
        break;
      default: // rock, ball
        ctx.fillStyle = col;
        circle(ctx, x, y, h + 0.5);
        ctx.fillStyle = '#ffffff44';
        ctx.fillRect(x - h + 1, y - h + 1, 2, 1);
    }
  }
}

// ---------------------------------------------------------------- loot & threats (also used for DOM icons)

export function drawPickup(ctx: CanvasRenderingContext2D, kind: ItemKind, cx: number, cy: number, t = 0) {
  const x = Math.round(cx), y = Math.round(cy);
  const px = (dx: number, dy: number, w: number, h: number, c: string) => {
    ctx.fillStyle = c;
    ctx.fillRect(x + dx, y + dy, w, h);
  };
  // soft glow so loot reads on any map
  ctx.globalAlpha = 0.22 + 0.1 * Math.sin(t * 5);
  px(-5, -5, 10, 10, kind === 'coin' ? '#ffd84a' : kind === 'key' ? '#ffd84a' : '#ffffff');
  ctx.globalAlpha = 1;
  switch (kind) {
    case 'potion':
      px(-1, -4, 2, 2, '#c8b090'); px(-3, -2, 6, 6, '#1a1024'); px(-2, -1, 4, 4, '#ff4a6a'); px(-1, -1, 1, 1, '#ffc0d0');
      break;
    case 'shield':
      px(-3, -4, 6, 7, '#1a1024'); px(-2, -3, 4, 5, '#58e0ff'); px(-1, 2, 2, 1, '#58e0ff'); px(-1, -2, 1, 2, '#e0ffff');
      break;
    case 'battery':
      px(-1, -5, 2, 1, '#c8c8d8'); px(-3, -4, 6, 8, '#1a1024'); px(-2, -3, 4, 6, '#7dff6a'); px(-1, -2, 2, 1, '#e8ffe0');
      break;
    case 'triple':
      px(-4, -1, 8, 2, '#5a6878'); px(2, -3, 2, 1, '#ffd84a'); px(2, 0, 2, 1, '#ffd84a'); px(2, 3, 2, 1, '#ffd84a'); px(-4, 1, 2, 2, '#3a2a20');
      break;
    case 'rapid':
      px(-4, -1, 8, 2, '#5a6878'); px(-2, -2, 1, 4, '#ff7a2f'); px(0, -2, 1, 4, '#ff7a2f'); px(2, -2, 1, 4, '#ff7a2f'); px(-4, 1, 2, 2, '#3a2a20');
      break;
    case 'heavy':
      px(-4, -2, 7, 4, '#3a3a48'); px(3, -2, 2, 4, '#1a1024'); px(-3, -1, 2, 1, '#8a8aa0'); px(-1, 2, 3, 2, '#5a3020');
      break;
    case 'boots':
      px(-3, -3, 3, 5, '#c8402e'); px(-3, 2, 6, 2, '#c8402e'); px(-4, 4, 8, 1, '#1a1024'); px(1, -1, 3, 1, '#ffd84a');
      break;
    case 'power':
      px(-1, -5, 3, 4, '#ff7a2f'); px(-3, -1, 6, 2, '#ffd84a'); px(-2, 1, 3, 4, '#ff7a2f'); px(0, -3, 1, 1, '#fff4c0');
      break;
    case 'coin': {
      const w = Math.max(1, Math.round(3 * Math.abs(Math.cos(t * 4))));
      px(-w, -3, w * 2, 6, '#ffd84a'); px(-w, -3, 1, 6, '#c89a20'); if (w > 1) px(0, -2, 1, 4, '#fff4c0');
      break;
    }
    case 'key':
      px(-4, -2, 3, 3, '#ffd84a'); px(-3, -1, 1, 1, '#1a1024'); px(-1, -1, 5, 1, '#ffd84a'); px(2, 0, 1, 2, '#ffd84a'); px(4, 0, 1, 1, '#ffd84a');
      break;
  }
}

export function drawChest(ctx: CanvasRenderingContext2D, cx: number, by: number, open: boolean, t: number) {
  const x = Math.round(cx) - 6, y = Math.round(by) - 9;
  ctx.fillStyle = '#1a1024';
  ctx.fillRect(x - 1, y - 1, 14, 11);
  ctx.fillStyle = '#8a4a20';
  ctx.fillRect(x, y + 3, 12, 6);
  ctx.fillStyle = '#c8743c';
  if (open) {
    ctx.fillRect(x, y - 3, 12, 3);
    ctx.fillStyle = '#ffd84a';
    ctx.globalAlpha = 0.5 + 0.3 * Math.sin(t * 10);
    ctx.fillRect(x + 2, y, 8, 3);
    ctx.globalAlpha = 1;
  } else {
    ctx.fillRect(x, y, 12, 4);
    ctx.fillStyle = '#ffd84a';
    ctx.fillRect(x + 5, y + 3, 2, 3);
  }
  ctx.fillStyle = '#5a2a10';
  ctx.fillRect(x, y + 6, 12, 1);
}

export function drawThreat(ctx: CanvasRenderingContext2D, e: Ent, t: number) {
  const x = Math.round(e.x), y = Math.round(e.y);
  const info = THREAT_INFO[e.threat!];
  const c = e.rage ? '#ff5a6a' : info.color;
  const px = (dx: number, dy: number, w: number, h: number, col: string) => {
    ctx.fillStyle = col;
    ctx.fillRect(x + dx, y + dy, w, h);
  };
  // warning halo
  ctx.globalAlpha = 0.18 + 0.12 * Math.sin(t * 6 + e.id);
  ctx.fillStyle = c;
  ctx.beginPath();
  ctx.arc(x, y - 4, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
  const f = Math.floor(t * 8 + e.id) % 2;
  switch (e.threat) {
    case 'phishing': // a hook-fish with an envelope bait
      px(-5, -7, 9, 6, '#1a1024'); px(-4, -6, 7, 4, c); px(3, -6, 3, 4, c); px(-3, -5, 1, 1, '#1a1024');
      px(-1, -10, 1, 3, '#c8c8d8'); px(-1, -11, 3, 1, '#c8c8d8');
      px(-6, -1 + f, 5, 4, '#f0f0f0'); px(-5, 0 + f, 3, 1, '#ff5a6a');
      break;
    case 'malware': // a bug with legs
      px(-5, -6, 10, 6, '#1a1024'); px(-4, -5, 8, 4, c); px(-2, -4, 1, 1, '#ff5a6a'); px(1, -4, 1, 1, '#ff5a6a');
      px(-5, -1, 1, 1 + f, '#1a1024'); px(-1, -1, 1, 2 - f, '#1a1024'); px(3, -1, 1, 1 + f, '#1a1024');
      px(-3, -8, 1, 2, c); px(2, -8, 1, 2, c);
      break;
    case 'weakpass': // a padlock that says 1234
      px(-3, -11, 6, 4, '#1a1024'); px(-2, -10, 4, 3, '#8a8aa0'); px(-1, -9, 2, 2, '#1a1024');
      px(-5, -7, 10, 7, '#1a1024'); px(-4, -6, 8, 5, c);
      px(-3, -5, 1, 3, '#1a1024'); px(-1, -5, 1, 3, '#1a1024'); px(1, -5, 1, 3, '#1a1024'); px(3, -5, 1, 3, '#1a1024');
      break;
    case 'vuln': { // a glitchy cracked cube
      const j = Math.random() < 0.15 ? (Math.random() < 0.5 ? -2 : 2) : 0;
      px(-5 + j, -10, 10, 10, '#1a1024'); px(-4 + j, -9, 8, 8, c); px(-1 + j, -9, 1, 4, '#1a1024'); px(0 + j, -5, 2, 1, '#1a1024'); px(1 + j, -4, 1, 3, '#1a1024');
      if (j) { ctx.globalAlpha = 0.5; px(-6, -6, 12, 1, '#58e0ff'); ctx.globalAlpha = 1; }
      break;
    }
  }
}

/** Vulnerability: a glitching crack in the floor, with patch progress. */
export function drawCrack(ctx: CanvasRenderingContext2D, e: Ent, t: number) {
  const x = Math.round(e.x), y = Math.round(e.y);
  const c = THREAT_INFO.vuln.color;
  ctx.globalAlpha = 0.25 + 0.15 * Math.sin(t * 7 + e.id);
  ctx.fillStyle = c;
  ctx.fillRect(x - 9, y - 10, 18, 10);
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#1a1024';
  ctx.fillRect(x - 7, y - 2, 14, 3);
  ctx.fillStyle = c;
  const j = Math.floor(t * 12 + e.id) % 3;
  ctx.fillRect(x - 6 + j, y - 1, 3, 1); ctx.fillRect(x - 1, y - 2, 2, 1); ctx.fillRect(x + 2 - j, y - 1, 3, 1);
  // rising glitch pixels
  for (let i = 0; i < 4; i++) {
    const py = y - 3 - ((t * 20 + i * 5 + e.id) % 14);
    ctx.fillStyle = i % 2 ? c : '#58e0ff';
    ctx.fillRect(x - 5 + i * 3, Math.round(py), 1, 1);
  }
  if (e.patch && e.patch > 0) {
    ctx.fillStyle = '#1a1024';
    ctx.fillRect(x - 8, y - 16, 16, 3);
    ctx.fillStyle = '#7dff6a';
    ctx.fillRect(x - 7, y - 15, Math.round((14 * Math.min(1.5, e.patch)) / 1.5), 1);
  }
}

// ---------------------------------------------------------------- per-map backdrops

type Theme = ParsedMap['def']['theme'];

function bands(b: CanvasRenderingContext2D, top: string, bottom: string, n = 14) {
  for (let i = 0; i < n; i++) {
    b.fillStyle = mix(top, bottom, i / (n - 1));
    b.fillRect(0, Math.floor((i * H) / n), W, Math.ceil(H / n) + 1);
  }
}

function silhouette(b: CanvasRenderingContext2D, color: string, base: number, amp: number, freq: number, seed: number, fromTop = false, step = 4) {
  b.fillStyle = color;
  for (let x = 0; x < W; x += step) {
    const h = Math.max(0, Math.floor(base + Math.sin(x * freq + seed) * amp + hash(x, seed) * amp * 0.6));
    if (fromTop) b.fillRect(x, 0, step, h);
    else b.fillRect(x, H - h, step, h);
  }
}

/** Static, baked background for each map. */
function paintBackdrop(map: ParsedMap): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const b = cv.getContext('2d')!;
  const th = map.def.theme;
  switch (map.def.id) {
    case 'forja': {
      bands(b, '#12040a', '#4a120a');
      // distant volcanoes with glowing calderas
      b.fillStyle = '#2a0c0a';
      for (const [cx, w, hgt] of [[60, 140, 120], [230, 180, 150], [330, 120, 90]]) {
        for (let i = 0; i < w; i += 2) {
          const k = 1 - Math.abs(i - w / 2) / (w / 2);
          const hh = Math.floor(hgt * Math.min(1, k * 1.6));
          b.fillRect(cx - w / 2 + i, H - hh, 2, hh);
        }
        b.fillStyle = '#ff5a1a';
        b.fillRect(cx - 6, H - hgt, 12, 2);
        b.fillStyle = '#2a0c0a';
      }
      silhouette(b, '#3a120c', 28, 8, 0.05, 3);
      // lava rivers on far slopes
      b.fillStyle = '#ff6a1a';
      for (let y = H - 140; y < H; y += 2) b.fillRect(232 + Math.round(Math.sin(y * 0.15) * 3), y, 2, 2);
      for (let y = H - 110; y < H; y += 2) b.fillRect(58 + Math.round(Math.sin(y * 0.2) * 2), y, 1, 2);
      // hanging chains
      b.fillStyle = '#4a3a3a';
      for (const cx of [40, 120, 200, 280]) for (let y = 0; y < 30 + hash(cx, 1) * 40; y += 4) b.fillRect(cx + (y % 8 ? 0 : 1), y, 2, 3);
      break;
    }
    case 'templo': {
      bands(b, '#030a1e', '#173a5a');
      // stars
      for (let i = 0; i < 90; i++) {
        b.fillStyle = hash(i, 2) > 0.8 ? '#ffffff' : '#7aa0c8';
        b.fillRect(Math.floor(hash(i, 3) * W), Math.floor(hash(i, 4) * H * 0.6), 1, 1);
      }
      // moon
      b.fillStyle = '#e8f4ff';
      b.beginPath(); b.arc(262, 46, 16, 0, Math.PI * 2); b.fill();
      b.fillStyle = '#c0d8f0';
      b.fillRect(254, 40, 4, 3); b.fillRect(266, 52, 5, 3);
      // ice mountains + temple columns
      b.fillStyle = '#1e4a72';
      for (let x = 0; x < W; x += 2) {
        const h = 70 + Math.abs(((x * 0.9) % 120) - 60) * 0.9 + hash(x, 5) * 6;
        b.fillRect(x, H - h, 2, h);
      }
      b.fillStyle = '#2a6090';
      for (const cx of [30, 100, 220, 290]) {
        b.fillRect(cx, H - 120, 10, 120);
        b.fillRect(cx - 3, H - 124, 16, 4);
        b.fillStyle = '#3a78a8'; b.fillRect(cx + 2, H - 118, 2, 118); b.fillStyle = '#2a6090';
      }
      break;
    }
    case 'jardin': {
      bands(b, '#2a5ab8', '#a8e0f0');
      // sun with stepped glow
      for (const [r, c] of [[34, '#fff2b055'], [24, '#fff2b088'], [15, '#fff6c8']] as const) {
        b.fillStyle = c; b.beginPath(); b.arc(56, 50, r, 0, Math.PI * 2); b.fill();
      }
      // distant floating islands with tiny waterfalls
      for (const [cx, cy, w] of [[150, 70, 50], [260, 110, 40], [90, 150, 30]]) {
        b.fillStyle = '#7ab0c8';
        for (let i = 0; i < w; i += 2) {
          const d = Math.floor((1 - Math.abs(i - w / 2) / (w / 2)) * w * 0.35);
          b.fillRect(cx - w / 2 + i, cy, 2, d);
        }
        b.fillStyle = '#8ac8a0'; b.fillRect(cx - w / 2, cy - 3, w, 3);
        b.fillStyle = '#d8f4ff'; b.fillRect(cx + w / 4, cy + 2, 1, 26);
      }
      silhouette(b, '#88c8d8', 40, 10, 0.04, 9);
      silhouette(b, '#6aa8b8', 22, 6, 0.07, 4);
      break;
    }
    default: {
      // cueva: layered cave with glowing crystals and a waterfall
      bands(b, '#0e0824', '#3a2160');
      silhouette(b, '#24164a', 34, 12, 0.045, 1, true);
      silhouette(b, '#2e1c5a', 46, 16, 0.03, 2);
      b.fillStyle = '#1a1040';
      for (let x = 0; x < W; x += 10) { // stalactites
        const h = 10 + Math.floor(hash(x, 8) * 26);
        for (let i = 0; i < h; i += 2) b.fillRect(x + Math.floor(i / 6), 20 + i, Math.max(1, 6 - Math.floor(i / 5)), 2);
      }
      for (const [cx, cy] of [[48, 190], [150, 205], [272, 180], [210, 60]]) {
        b.fillStyle = '#58e0ff55'; b.beginPath(); b.arc(cx, cy, 14, 0, Math.PI * 2); b.fill();
        b.fillStyle = '#58e0ff'; b.fillRect(cx - 1, cy - 8, 3, 10); b.fillRect(cx - 5, cy - 3, 2, 6); b.fillRect(cx + 4, cy - 4, 2, 7);
        b.fillStyle = '#e0ffff'; b.fillRect(cx, cy - 7, 1, 4);
      }
      // waterfall rock lip
      b.fillStyle = '#1a1040'; b.fillRect(176, 60, 20, 4);
    }
  }
  void th;
  return cv;
}

/** Animated layer on top of the baked backdrop. */
function drawBackdropFx(ctx: CanvasRenderingContext2D, id: string, th: Theme, t: number) {
  switch (id) {
    case 'forja':
      for (let i = 0; i < 34; i++) { // rising embers
        const x = (hash(i, 21) * W + Math.sin(t + i) * 6) % W;
        const y = H - ((t * (18 + hash(i, 22) * 30) + hash(i, 23) * H) % H);
        ctx.fillStyle = hash(i, 24) > 0.5 ? '#ffb040' : '#ff5a1a';
        ctx.globalAlpha = 0.5 + 0.5 * Math.sin(t * 6 + i);
        ctx.fillRect(Math.floor(x), Math.floor(y), 1, 1);
      }
      ctx.globalAlpha = 0.08 + 0.04 * Math.sin(t * 2);
      ctx.fillStyle = '#ff3a10';
      ctx.fillRect(0, H - 50, W, 50);
      break;
    case 'templo':
      // aurora ribbons
      for (let band = 0; band < 3; band++) {
        ctx.fillStyle = ['#40ffb0', '#58e0ff', '#a080ff'][band];
        ctx.globalAlpha = 0.12;
        for (let x = 0; x < W; x += 3) {
          const y = 30 + band * 12 + Math.sin(x * 0.03 + t * 0.6 + band) * 10;
          ctx.fillRect(x, Math.floor(y), 3, 8 + Math.floor(Math.sin(x * 0.05 + t) * 4));
        }
      }
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = '#ffffff';
      for (let i = 0; i < 46; i++) { // snow
        const x = (hash(i, 31) * W + Math.sin(t * 1.3 + i) * 8 + t * 6) % W;
        const y = (hash(i, 32) * H + t * (12 + hash(i, 33) * 14)) % H;
        ctx.fillRect(Math.floor(x), Math.floor(y), hash(i, 34) > 0.8 ? 2 : 1, 1);
      }
      break;
    case 'jardin':
      ctx.globalAlpha = 0.9;
      for (let i = 0; i < 6; i++) { // drifting clouds
        const w = 30 + hash(i, 41) * 40;
        const x = ((hash(i, 42) * (W + 80) + t * (4 + i * 1.5)) % (W + 80)) - 60;
        const y = 16 + hash(i, 43) * 110;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(Math.floor(x), Math.floor(y), Math.floor(w), 6);
        ctx.fillRect(Math.floor(x + w * 0.2), Math.floor(y - 4), Math.floor(w * 0.5), 4);
        ctx.fillStyle = '#d8ecf8';
        ctx.fillRect(Math.floor(x), Math.floor(y + 5), Math.floor(w), 2);
      }
      ctx.fillStyle = '#2a3a5a';
      for (let i = 0; i < 3; i++) { // birds
        const x = ((t * (20 + i * 6) + i * 120) % (W + 40)) - 20, y = 40 + i * 18 + Math.sin(t * 2 + i) * 4;
        const f = Math.floor(t * 6 + i) % 2;
        ctx.fillRect(Math.floor(x), Math.floor(y), 2, 1); ctx.fillRect(Math.floor(x) + 3, Math.floor(y), 2, 1);
        ctx.fillRect(Math.floor(x) + 2, Math.floor(y) + f, 1, 1);
      }
      break;
    default: {
      // waterfall + spores
      for (let y = 64; y < H; y += 2) {
        const off = Math.floor((y + t * 60) % 6);
        ctx.fillStyle = off < 3 ? '#6ab8ff' : '#a8e0ff';
        ctx.globalAlpha = 0.35;
        ctx.fillRect(180 + Math.round(Math.sin(y * 0.1) * 1), y, 6, 2);
      }
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = '#e0ffff';
      ctx.fillRect(178, H - 30 + Math.round(Math.sin(t * 8) * 2), 10, 2);
      for (let i = 0; i < 28; i++) {
        const px = (hash(i, 11) * W + t * (6 + hash(i, 12) * 10)) % W;
        const py = (hash(i, 13) * H - t * (4 + hash(i, 14) * 8) + H * 10) % H;
        ctx.globalAlpha = 0.35 + 0.35 * Math.sin(t * 2 + i);
        ctx.fillStyle = th.particle;
        ctx.fillRect(Math.floor(px), Math.floor(py), 1, 1);
      }
    }
  }
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------- per-map tiles

function edges(map: ParsedMap, c: number, r: number) {
  return {
    up: tileAt(map, c, r - 1) !== 1,
    down: tileAt(map, c, r + 1) !== 1,
    left: tileAt(map, c - 1, r) !== 1,
    right: tileAt(map, c + 1, r) !== 1,
  };
}

function drawBrick(g: CanvasRenderingContext2D, map: ParsedMap, c: number, r: number, x: number, y: number) {
  const th = map.def.theme;
  const e = edges(map, c, r);
  g.fillStyle = th.rock;
  g.fillRect(x, y, TILE, TILE);
  g.fillStyle = th.rockDark;
  for (let row = 0; row < 4; row++) {
    g.fillRect(x, y + row * 4 + 3, TILE, 1);
    const off = (row + r) % 2 ? 4 : 0;
    g.fillRect(x + off + 7, y + row * 4, 1, 3);
    if (off) g.fillRect(x + off - 1, y + row * 4, 1, 3);
  }
  g.fillStyle = th.rockLight;
  for (let row = 0; row < 4; row++) if (hash(c * 4 + row, r) > 0.55) g.fillRect(x + 1 + ((row + r) % 2) * 4, y + row * 4, 3, 1);
  if (hash(c, r, 9) > 0.75) { // glowing crack
    g.fillStyle = '#ff7a20';
    g.fillRect(x + 6, y + 5, 1, 3); g.fillRect(x + 7, y + 8, 1, 2); g.fillRect(x + 5, y + 10, 1, 2);
  }
  if (e.up) {
    g.fillStyle = '#2a2a32'; g.fillRect(x, y, TILE, 3);
    g.fillStyle = '#5a5a66'; g.fillRect(x, y, TILE, 1);
    g.fillStyle = '#8a8a96'; g.fillRect(x + 3, y + 1, 1, 1); g.fillRect(x + 11, y + 1, 1, 1);
  }
  g.fillStyle = th.rockDark;
  if (e.down) g.fillRect(x, y + TILE - 2, TILE, 2);
  if (e.left) g.fillRect(x, y, 1, TILE);
  if (e.right) g.fillRect(x + TILE - 1, y, 1, TILE);
}

function drawIce(g: CanvasRenderingContext2D, map: ParsedMap, c: number, r: number, x: number, y: number) {
  const th = map.def.theme;
  const e = edges(map, c, r);
  g.fillStyle = th.rock;
  g.fillRect(x, y, TILE, TILE);
  g.fillStyle = th.rockDark;
  g.fillRect(x, y + 15, TILE, 1);
  g.fillRect(x + 15, y, 1, TILE);
  g.fillStyle = '#6a9ad0';
  g.fillRect(x + 2, y + 9, 10, 1);
  g.fillStyle = th.rockLight; // diagonal shine
  for (let i = 0; i < 5; i++) g.fillRect(x + 3 + i, y + 7 - i, 1, 1);
  g.fillRect(x + 11, y + 11, 2, 1);
  if (e.up) {
    g.fillStyle = '#e8f8ff'; g.fillRect(x, y, TILE, 3);
    g.fillStyle = '#ffffff'; g.fillRect(x + 2 + Math.floor(hash(c, r) * 8), y, 4, 1);
  }
  if (e.down) { // icicles
    g.fillStyle = '#c8f0ff';
    for (let i = 1; i < TILE; i += 5) {
      const len = 2 + Math.floor(hash(c * 16 + i, r, 3) * 5);
      for (let k = 0; k < len; k++) g.fillRect(x + i + (k > len / 2 ? 1 : 0), y + TILE + k, k > len / 2 ? 1 : 2, 1);
    }
  }
  g.fillStyle = th.rockDark;
  if (e.left) g.fillRect(x, y, 1, TILE);
}

function drawGrass(g: CanvasRenderingContext2D, map: ParsedMap, c: number, r: number, x: number, y: number) {
  const e = edges(map, c, r);
  g.fillStyle = '#7a4a2a';
  g.fillRect(x, y, TILE, TILE);
  g.fillStyle = '#5a3420';
  for (let i = 0; i < 5; i++) g.fillRect(x + Math.floor(hash(c * 5 + i, r) * 14), y + 4 + Math.floor(hash(c, r * 5 + i) * 10), 2, 2);
  g.fillStyle = '#9a6a3a';
  g.fillRect(x + Math.floor(hash(c, r, 2) * 12), y + 8, 3, 1);
  if (e.up) {
    g.fillStyle = '#3a8a2a'; g.fillRect(x, y, TILE, 5);
    g.fillStyle = '#6ad04a'; g.fillRect(x, y, TILE, 2);
    g.fillStyle = '#3a8a2a';
    for (let i = 0; i < TILE; i += 3) g.fillRect(x + i, y + 5, 2, 1 + Math.floor(hash(c * 16 + i, r) * 2));
    g.fillStyle = '#9af06a';
    for (let i = 1; i < TILE; i += 4) g.fillRect(x + i, y - 1, 1, 1 + Math.floor(hash(c * 7 + i, r) * 2));
    if (hash(c, r, 5) > 0.7) { g.fillStyle = hash(c, r, 6) > 0.5 ? '#ff70c0' : '#ffe040'; g.fillRect(x + 6, y - 2, 2, 2); }
  }
  if (e.down) { // hanging roots
    g.fillStyle = '#5a3420';
    g.fillRect(x, y + TILE - 2, TILE, 2);
    for (let i = 2; i < TILE; i += 6) g.fillRect(x + i, y + TILE, 1, 2 + Math.floor(hash(c + i, r) * 4));
  }
  g.fillStyle = '#4a2a18';
  if (e.left) g.fillRect(x, y, 1, TILE);
  if (e.right) g.fillRect(x + TILE - 1, y, 1, TILE);
}

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(Math.round(x), Math.round(y), Math.max(0.5, r), 0, Math.PI * 2);
  ctx.fill();
}

function mix(a: string, b: string, t: number) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const ch = (s: number) => Math.round(((pa >> s) & 255) * (1 - t) + ((pb >> s) & 255) * t);
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}
