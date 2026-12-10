// Shared platformer physics. Runs on every client for its own player (instant
// response) and on the host for bots. Positions are feet-center (x, y = bottom).

import type { Rules } from '../../supabase/functions/_shared/mods';
import type { CharacterDef, Frame } from './characters';
import { COLS, ROWS, TILE, W, H, type ParsedMap } from './maps';

export interface InputState {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  jump: boolean;
  jumpPressed: boolean; // edge
  shoot: boolean; // held: auto-fire
  shootPressed: boolean; // edge
  perkPressed: boolean; // edge
}

export const emptyInput = (): InputState => ({
  left: false, right: false, up: false, down: false,
  jump: false, jumpPressed: false, shoot: false, shootPressed: false, perkPressed: false,
});

export interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  onGround: boolean;
  jumpsLeft: number;
  coyote: number;
  shotCd: number;
  perkCd: number;
  dashT: number;
  slamming: boolean;
  dropT: number; // falling through one-way platforms
  anim: Frame;
  animT: number;
  groundTile: number; // tile type under feet (1 rock, 2 wood) or 0
  energy: number; // 0..100, abilities cost energy
}

export const newBody = (x: number, y: number): Body => ({
  x, y, vx: 0, vy: 0, facing: 1, onGround: false, jumpsLeft: 0, coyote: 0,
  shotCd: 0, perkCd: 0, dashT: 0, slamming: false, dropT: 0, anim: 'idle', animT: 0, groundTile: 0, energy: 100,
});

export const PERK_COST: Record<string, number> = { dash: 30, slam: 35, superJump: 35, doubleJump: 0, float: 0, glide: 0 };
const HOLD_DRAIN = 28; // energy/s while floating or gliding

export const BASE = {
  gravity: 900,
  run: 122,
  accelGround: 1500,
  accelAir: 900,
  decel: 1400,
  jump: 300,
  maxFall: 430,
  w: 8,
  h: 12,
};

export const wrap = (v: number, m: number) => ((v % m) + m) % m;

export function tileAt(map: ParsedMap, c: number, r: number): number {
  return map.solid[wrap(r, ROWS) * COLS + wrap(c, COLS)];
}

export function hitbox(scale: number) {
  return { w: BASE.w * scale, h: BASE.h * scale };
}

/** Rock tiles only (for horizontal / ceiling collisions). */
function solidIn(map: ParsedMap, x0: number, y0: number, x1: number, y1: number): boolean {
  const c0 = Math.floor(x0 / TILE), c1 = Math.floor((x1 - 0.01) / TILE);
  const r0 = Math.floor(y0 / TILE), r1 = Math.floor((y1 - 0.01) / TILE);
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (tileAt(map, c, r) === 1) return true;
  return false;
}

export interface StepEvents {
  jumped: boolean;
  landed: boolean;
  bounced: boolean;
  shoot: { dx: number; dy: number } | null;
  perk: boolean;
  slamLanded: boolean;
}

export function stepBody(
  b: Body,
  input: InputState,
  rules: Rules,
  map: ParsedMap,
  char: CharacterDef,
  dt: number,
): StepEvents {
  const ev: StepEvents = { jumped: false, landed: false, bounced: false, shoot: null, perk: false, slamLanded: false };
  const P = rules.physics;
  const scale = P.playerScale;
  const { w, h } = hitbox(scale);
  const floor = b.onGround && b.groundTile === 1 ? rules.floor : b.onGround && rules.floor === 'ice' ? 'ice' : 'normal';

  let left = input.left, right = input.right;
  if (rules.controls.invertX) [left, right] = [right, left];
  const dir = (right ? 1 : 0) - (left ? 1 : 0);

  b.shotCd = Math.max(0, b.shotCd - dt);
  b.perkCd = Math.max(0, b.perkCd - dt);
  b.coyote = Math.max(0, b.coyote - dt);
  b.dropT = Math.max(0, b.dropT - dt);
  b.energy = Math.min(100, b.energy + 20 * dt);

  // --- horizontal
  let speed = BASE.run * P.moveSpeed * char.speed;
  let friction = P.friction;
  if (floor === 'ice') friction *= 0.12;
  if (floor === 'sticky') speed *= 0.45;

  if (b.dashT > 0) {
    b.dashT -= dt;
    b.vx = b.facing * 360 * P.moveSpeed;
    b.vy = 0;
  } else {
    const accel = (b.onGround ? BASE.accelGround : BASE.accelAir) * Math.min(1.5, friction + 0.1);
    if (dir !== 0) {
      b.facing = dir as 1 | -1;
      const target = dir * speed;
      b.vx += Math.sign(target - b.vx) * Math.min(Math.abs(target - b.vx), accel * dt);
    } else if (b.onGround) {
      const dec = BASE.decel * friction * dt;
      b.vx = Math.abs(b.vx) <= dec ? 0 : b.vx - Math.sign(b.vx) * dec;
    } else {
      b.vx *= 1 - Math.min(1, 1.2 * dt);
    }
    if (b.onGround && floor === 'conveyor_left') b.vx -= 260 * dt;
    if (b.onGround && floor === 'conveyor_right') b.vx += 260 * dt;
    b.vx += P.wind * dt * (b.onGround ? 0.5 : 1);
  }

  // --- jumping
  if (b.onGround) {
    b.coyote = 0.08;
    b.jumpsLeft = P.extraJumps + (char.perk === 'doubleJump' ? 1 : 0);
  }
  const wantJump = input.jumpPressed || (rules.controls.autoJump && b.onGround);
  let jumpV = BASE.jump * P.jump * char.jump * Math.sqrt(P.gravity);
  if (floor === 'sticky') jumpV *= 0.65;
  if (wantJump && !(input.down && b.onGround && b.groundTile === 2)) {
    if (b.onGround || b.coyote > 0) {
      b.vy = -jumpV;
      b.onGround = false;
      b.coyote = 0;
      ev.jumped = true;
    } else if (b.jumpsLeft > 0) {
      b.jumpsLeft--;
      b.vy = -jumpV * 0.9;
      ev.jumped = true;
    }
  }
  if (input.jumpPressed && input.down && b.onGround && b.groundTile === 2) b.dropT = 0.25;
  if (!input.jump && b.vy < -80 && !rules.controls.autoJump) b.vy += BASE.gravity * P.gravity * dt * 1.4; // short hop

  // --- perk
  if (input.perkPressed && b.perkCd <= 0 && b.energy >= (PERK_COST[char.perk] ?? 0)) {
    const before = b.energy;
    b.energy -= PERK_COST[char.perk] ?? 0;
    if (char.perk === 'dash') {
      b.dashT = 0.16;
      b.perkCd = 0.9;
      ev.perk = true;
    } else if (char.perk === 'slam' && !b.onGround) {
      b.slamming = true;
      b.vy = 560;
      b.vx = 0;
      b.perkCd = 0.8;
      ev.perk = true;
    } else if (char.perk === 'superJump' && b.onGround) {
      b.vy = -jumpV * 1.55;
      b.onGround = false;
      b.perkCd = 1.6;
      ev.perk = true;
      ev.jumped = true;
    }
    if (!ev.perk) b.energy = before; // nothing happened: refund
  }

  // --- gravity
  if (b.dashT <= 0) {
    b.vy += BASE.gravity * P.gravity * dt;
    let maxFall = BASE.maxFall * Math.max(0.6, Math.sqrt(P.gravity));
    const holding = input.jump && b.vy > 0 && b.energy > 1;
    if (holding && (char.perk === 'float' || char.perk === 'glide')) b.energy -= HOLD_DRAIN * dt;
    if (holding && char.perk === 'float') maxFall = 45;
    if (holding && char.perk === 'glide') {
      maxFall = 75;
      b.vx += b.facing * 140 * dt;
    }
    if (b.slamming) maxFall = 600;
    b.vy = Math.min(b.vy, maxFall);
  }

  // --- move X
  b.x += b.vx * dt;
  if (solidIn(map, b.x - w / 2, b.y - h, b.x + w / 2, b.y)) {
    // step back out of the wall
    const s = Math.sign(b.vx) || 1;
    for (let i = 0; i < 24 && solidIn(map, b.x - w / 2, b.y - h, b.x + w / 2, b.y); i++) b.x -= s;
    b.vx = rules.floor === 'bouncy' ? -b.vx * 0.6 : 0;
    b.dashT = 0;
  }

  // --- move Y
  const prevBottom = b.y;
  b.y += b.vy * dt;
  const wasGround = b.onGround;
  b.onGround = false;
  b.groundTile = 0;
  if (b.vy >= 0) {
    const c0 = Math.floor((b.x - w / 2) / TILE), c1 = Math.floor((b.x + w / 2 - 0.01) / TILE);
    const rPrev = Math.floor(prevBottom / TILE);
    const rNow = Math.floor(b.y / TILE);
    outer: for (let r = rPrev; r <= rNow; r++) {
      const top = r * TILE;
      if (prevBottom > top + 0.5 || b.y < top) continue; // only tiles whose top we crossed
      for (let c = c0; c <= c1; c++) {
        const t = tileAt(map, c, r);
        if (t === 1 || (t === 2 && b.dropT <= 0)) {
          {
            b.y = top;
            const impact = b.vy;
            b.vy = 0;
            b.onGround = true;
            b.groundTile = t;
            if (!wasGround) ev.landed = true;
            if (b.slamming) {
              b.slamming = false;
              ev.slamLanded = true;
            }
            const surface = t === 1 ? rules.floor : 'normal';
            if (surface === 'bouncy' && impact > 60) {
              b.vy = -Math.max(250, impact * 0.92);
              b.onGround = false;
              ev.bounced = true;
            }
            break outer;
          }
        }
      }
    }
  } else if (solidIn(map, b.x - w / 2, b.y - h, b.x + w / 2, b.y)) {
    const top = Math.floor((b.y - h) / TILE + 1) * TILE;
    b.y = top + h;
    b.vy = 0;
  }

  // --- wrap around the arena
  b.x = wrap(b.x, W);
  b.y = wrap(b.y, H + 0.0001);

  // --- shooting (8 directions)
  if ((input.shootPressed || input.shoot) && b.shotCd <= 0) {
    let dx = 0, dy = 0;
    if (input.up) dy = -1;
    if (input.down && !b.onGround) dy = 1;
    if (left !== right) dx = right ? 1 : -1;
    if (dx === 0 && dy === 0) dx = b.facing;
    const len = Math.hypot(dx, dy);
    ev.shoot = { dx: dx / len, dy: dy / len };
    b.shotCd = char.shot.cooldown;
  }

  // --- animation
  b.animT += dt;
  if (!b.onGround) b.anim = 'jump';
  else if (Math.abs(b.vx) > 15) b.anim = Math.floor(b.animT * 10) % 2 === 0 ? 'run1' : 'run2';
  else b.anim = 'idle';

  return ev;
}
