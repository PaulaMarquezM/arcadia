// Original pixel-art roster. Each sprite is 12x12 body + 2 rows of animated legs.
// Palette letters are per character; '.' is transparent, 'o' is always outline.

export type Perk = 'dash' | 'doubleJump' | 'slam' | 'float' | 'superJump' | 'glide';

export interface ShotDef {
  name: string;
  speed: number;
  gravity: number;
  bounce: number; // 0 = dies on wall
  size: number;
  color: string;
  core: string;
  cooldown: number;
}

export interface CharacterDef {
  id: string;
  name: string;
  title: string;
  blurb: string;
  perk: Perk;
  perkLabel: string;
  speed: number;
  jump: number;
  shot: ShotDef;
  palette: Record<string, string>;
  body: string[];
  legColor: string;
}

const OUT = '#1a1024';

export const CHARACTERS: CharacterDef[] = [
  {
    id: 'brasa',
    name: 'Brasa',
    title: 'Caballero de la llama',
    blurb: 'Armadura caliente, temperamento más caliente.',
    perk: 'dash',
    perkLabel: 'Embestida: dash horizontal',
    speed: 1.0,
    jump: 1.0,
    shot: { name: 'Bola de fuego', speed: 230, gravity: 0, bounce: 0, size: 4, color: '#ff7a20', core: '#ffe060', cooldown: 0.22 },
    palette: { o: OUT, h: '#d0d4e4', H: '#7c809a', s: '#1a1020', e: '#ffd040', b: '#c8402e', B: '#7c2420', f: '#ff8a20', F: '#ffe040' },
    legColor: '#4a3040',
    body: [
      '....FfF.....',
      '....fFf.....',
      '..oooooooo..',
      '..ohhhhhho..',
      '..ohseseho..',
      '..oHhhhhHo..',
      '.obbbbbbbbo.',
      '.obBbbbbBbo.',
      '.obbbbbbbbo.',
      '..oBBBBBBo..',
      '..obbbbbbo..',
      '..oooooooo..',
    ],
  },
  {
    id: 'sapito',
    name: 'Sapito',
    title: 'Rana hechicera',
    blurb: 'Leyó un libro de magia. Solo la portada.',
    perk: 'doubleJump',
    perkLabel: 'Doble salto natural',
    speed: 0.95,
    jump: 1.05,
    shot: { name: 'Orbe arcano', speed: 190, gravity: 260, bounce: 0.6, size: 4, color: '#b070ff', core: '#f0d0ff', cooldown: 0.28 },
    palette: { o: OUT, g: '#5ac85a', G: '#2e8a3a', w: '#ffffff', k: '#101010', p: '#7a4ac8', P: '#4a2a88', y: '#ffe040', r: '#d04a5a' },
    legColor: '#2e8a3a',
    body: [
      '.....pp.....',
      '....pppy....',
      '...pPppp....',
      '..pppppppp..',
      '..oggggggo..',
      '.ogwkggwkgo.',
      '.oggggggggo.',
      '.oGrrrrrrGo.',
      '..oppppppo..',
      '.opPppppPpo.',
      '.gpppppppg..',
      '..oPPPPPPo..',
    ],
  },
  {
    id: 'tuerca',
    name: 'Tuerca',
    title: 'Robot de demolición',
    blurb: 'Pesa como un refrigerador. Cae como dos.',
    perk: 'slam',
    perkLabel: 'Martillazo: cae en picada',
    speed: 0.85,
    jump: 0.95,
    shot: { name: 'Rayo voltio', speed: 300, gravity: 0, bounce: 0, size: 3, color: '#40e0ff', core: '#e0ffff', cooldown: 0.18 },
    palette: { o: OUT, m: '#a8b4c4', M: '#5a6878', c: '#40e0ff', r: '#e04040' },
    legColor: '#5a6878',
    body: [
      '.....r......',
      '.....o......',
      '..oooooooo..',
      '..ommmmmmo..',
      '..omcmmcmo..',
      '..ommmmmmo..',
      'oooooooooooo',
      'oMmmmmmmmmMo',
      'oMmrmmmmrmMo',
      'oMmmmmmmmmMo',
      '.oMMMMMMMMo.',
      '..oooooooo..',
    ],
  },
  {
    id: 'niebla',
    name: 'Niebla',
    title: 'Gata fantasma',
    blurb: 'Tiene nueve vidas. Ya usó ocho.',
    perk: 'float',
    perkLabel: 'Flotar: mantén salto al caer',
    speed: 1.05,
    jump: 1.0,
    shot: { name: 'Alma errante', speed: 210, gravity: -30, bounce: 0, size: 4, color: '#c8b8ff', core: '#ffffff', cooldown: 0.25 },
    palette: { o: OUT, w: '#ece4ff', W: '#a898d8', k: '#301850', n: '#ff88c0' },
    legColor: '#a898d8',
    body: [
      '..o......o..',
      '.owo....owo.',
      '.owwoooowwo.',
      '.owwwwwwwwo.',
      '.owkwwwwkwo.',
      '.owwwnnwwwo.',
      '..owwwwwwo..',
      '.owwwwwwwwo.',
      '.oWwwwwwwWo.',
      '.oWwwwwwwWo.',
      '.oWWwWWwWWo.',
      '..o.o..o.o..',
    ],
  },
  {
    id: 'champi',
    name: 'Champi',
    title: 'Hongo saltarín',
    blurb: 'Creció en la Cueva Hongo. Muy rebotón.',
    perk: 'superJump',
    perkLabel: 'Súper salto desde el piso',
    speed: 0.95,
    jump: 1.1,
    shot: { name: 'Espora', speed: 180, gravity: 200, bounce: 0.85, size: 3, color: '#ff5a5a', core: '#ffd0d0', cooldown: 0.24 },
    palette: { o: OUT, r: '#e04848', R: '#a02838', w: '#ffffff', s: '#f0e0c0', S: '#c8b090', k: '#201018' },
    legColor: '#c8b090',
    body: [
      '...oooooo...',
      '..orrwwrro..',
      '.orrwwrrrwo.',
      '.orrrrrwwro.',
      'orwwrrrrrrro',
      'oRRRRRRRRRRo',
      '.oooooooooo.',
      '..osssssso..',
      '..osksskso..',
      '..osssssso..',
      '..oSssssSo..',
      '..oooooooo..',
    ],
  },
  {
    id: 'cluck',
    name: 'Capitán Cluck',
    title: 'Pollo pirata',
    blurb: 'Perdió un ojo y el barco. Conserva el sombrero.',
    perk: 'glide',
    perkLabel: 'Planear: mantén salto al caer',
    speed: 1.1,
    jump: 0.95,
    shot: { name: 'Huevo bala', speed: 250, gravity: 140, bounce: 0, size: 4, color: '#fff4dc', core: '#ffffff', cooldown: 0.26 },
    palette: { o: OUT, y: '#ffd23a', Y: '#c89a20', k: '#202028', s: '#f0f0f0', b: '#ff8a20' },
    legColor: '#ff8a20',
    body: [
      '...kkkkkk...',
      '..kkkskkkk..',
      '.kkkkkkkkkk.',
      '..oyyyyyyo..',
      '..oykyyyyo..',
      '..oyyyyybbb.',
      '..oyyyyyyo..',
      '.oyyyyyyyyo.',
      'oyyYyyyyyYyo',
      '.oyyyyyyyyo.',
      '..oYYYYYYo..',
      '...oooooo...',
    ],
  },
];

export const charById = (id: string): CharacterDef => CHARACTERS.find((c) => c.id === id) ?? CHARACTERS[0];

// ------------------------------------------------------------ sprite baking

export type Frame = 'idle' | 'run1' | 'run2' | 'jump' | 'dead';

const LEGS: Record<Exclude<Frame, 'dead'>, string[]> = {
  idle: ['...ll..ll...', '...oo..oo...'],
  run1: ['..ll....ll..', '..oo.....oo.'],
  run2: ['....llll....', '....oooo....'],
  jump: ['..ll....ll..', '.ll......ll.'],
};

const cache = new Map<string, HTMLCanvasElement>();

/** Returns a 12x14 canvas for the character/frame (facing right). */
export function sprite(c: CharacterDef, frame: Frame, flash = false): HTMLCanvasElement {
  const key = `${c.id}:${frame}:${flash}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const cv = document.createElement('canvas');
  cv.width = 12;
  cv.height = 14;
  const g = cv.getContext('2d')!;
  const legs = frame === 'dead' ? LEGS.idle : LEGS[frame];
  const rows = [...c.body, ...legs];
  const pal: Record<string, string> = { ...c.palette, l: c.legColor, o: OUT };
  rows.forEach((row, y) => {
    for (let x = 0; x < 12; x++) {
      const ch = row[x];
      if (!ch || ch === '.') continue;
      g.fillStyle = flash ? '#ffffff' : pal[ch] ?? '#ff00ff';
      g.fillRect(x, y, 1, 1);
    }
  });
  cache.set(key, cv);
  return cv;
}
