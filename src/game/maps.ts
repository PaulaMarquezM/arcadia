// Arena maps. 20 x 15 tiles of 16px -> 320 x 240 internal resolution.
// Legend:  # solid   = one-way wooden platform   P spawn point
//          t torch   m glowing mushroom   c crystal   (space) empty
// Edges with gaps wrap around (left<->right, top<->bottom).

export const TILE = 16;
export const COLS = 20;
export const ROWS = 15;
export const W = COLS * TILE;
export const H = ROWS * TILE;

export interface Theme {
  skyTop: string;
  skyBottom: string;
  far: string; // distant cave silhouettes
  rock: string;
  rockLight: string;
  rockDark: string;
  wood: string;
  woodDark: string;
  glow: string; // mushrooms / crystals / torches
  particle: string;
}

export interface MapDef {
  id: string;
  name: string;
  description: string;
  theme: Theme;
  rows: string[];
}

export const MAPS: MapDef[] = [
  {
    id: 'cueva',
    name: 'Cueva Hongo',
    description: 'Hongos que brillan, vigas de madera y mucho eco.',
    theme: {
      skyTop: '#140c2e', skyBottom: '#3a2160', far: '#2a1a4a',
      rock: '#3b3fa0', rockLight: '#5f6fd8', rockDark: '#1c1a52',
      wood: '#a8743c', woodDark: '#5c3a1c', glow: '#58e0ff', particle: '#8fe8ff',
    },
    rows: [
      '#######      #######',
      '#t                t#',
      '#     P      P     #',
      '#    ====  ====    #',
      '##                ##',
      '#m                m#',
      '###   ========   ###',
      '                    ',
      '         mm         ',
      '#  ===  ####  ===  #',
      '#P      ####      P#',
      '###     ####     ###',
      '#m  ==  ####  ==  m#',
      '###     ####     ###',
      '####    ####    ####',
    ],
  },
  {
    id: 'forja',
    name: 'Forja Volcánica',
    description: 'Roca ardiente y yunques colgantes. Hace calor.',
    theme: {
      skyTop: '#1e0806', skyBottom: '#5a1a0c', far: '#3a120a',
      rock: '#6a3428', rockLight: '#a85a3a', rockDark: '#2a100a',
      wood: '#5a5a66', woodDark: '#2a2a32', glow: '#ff9a30', particle: '#ffb050',
    },
    rows: [
      '####################',
      '#t       ##       t#',
      '#    P   ##   P    #',
      '#  ====      ====  #',
      '#P                P#',
      '####    ====    ####',
      '                    ',
      '#                  #',
      '#   ===      ===   #',
      '#t                t#',
      '##      ####      ##',
      '#==     ####     ==#',
      '#       ####       #',
      '##  ==  ####  ==  ##',
      '####    ####    ####',
    ],
  },
  {
    id: 'templo',
    name: 'Templo Helado',
    description: 'Cristales, columnas y un piso que ya era resbaloso.',
    theme: {
      skyTop: '#06142a', skyBottom: '#1a4a6a', far: '#0e2a48',
      rock: '#4a7ab0', rockLight: '#9ad0f0', rockDark: '#1a3458',
      wood: '#c8e8ff', woodDark: '#6a98c0', glow: '#a0f0ff', particle: '#e0f8ff',
    },
    rows: [
      '#####          #####',
      '#                  #',
      '#c                c#',
      '#   P          P   #',
      '#  ====      ====  #',
      '#                  #',
      '##     ======     ##',
      '       #    #       ',
      '#P     #    #     P#',
      '###    # c  #    ###',
      '#  === #    # ===  #',
      '#      #    #      #',
      '#  c   #    #   c  #',
      '#####  ######  #####',
      '######        ######',
    ],
  },
  {
    id: 'jardin',
    name: 'Jardín Flotante',
    description: 'Islas en el cielo. Caerse da la vuelta al mapa.',
    theme: {
      skyTop: '#2a6ab0', skyBottom: '#9ad8e8', far: '#6aa8c8',
      rock: '#4a8a3a', rockLight: '#8ad05a', rockDark: '#2a4a2a',
      wood: '#c89050', woodDark: '#6a4020', glow: '#ffe070', particle: '#ffffff',
    },
    rows: [
      '                    ',
      '                    ',
      '   P            P   ',
      '  ####        ####  ',
      '        ====        ',
      '                    ',
      '####     m      ####',
      '        ###         ',
      '   ===        ===   ',
      '                    ',
      ' P     ######     P ',
      '##                ##',
      '       m    m       ',
      '     ##########     ',
      '                    ',
    ],
  },
];

export interface ParsedMap {
  def: MapDef;
  solid: Uint8Array; // 1 solid, 2 one-way platform
  spawns: { x: number; y: number }[];
  decor: { kind: 't' | 'm' | 'c'; x: number; y: number; wall?: -1 | 1 }[];
}

export function parseMap(def: MapDef): ParsedMap {
  const solid = new Uint8Array(COLS * ROWS);
  const spawns: { x: number; y: number }[] = [];
  const decor: ParsedMap['decor'] = [];
  for (let r = 0; r < ROWS; r++) {
    const row = (def.rows[r] ?? '').padEnd(COLS, ' ').slice(0, COLS);
    for (let c = 0; c < COLS; c++) {
      const ch = row[c];
      if (ch === '#') solid[r * COLS + c] = 1;
      else if (ch === '=') solid[r * COLS + c] = 2;
      else if (ch === 'P') spawns.push({ x: c * TILE + TILE / 2, y: r * TILE + TILE - 1 });
      else if (ch === 't' || ch === 'm' || ch === 'c') decor.push({ kind: ch, x: c * TILE, y: r * TILE });
    }
  }
  // decorations must be supported: plants/crystals on the ground, torches on the ground or a wall
  const solidAt = (c: number, r: number) => r >= 0 && r < ROWS && c >= 0 && c < COLS && solid[r * COLS + c] === 1;
  const valid = decor.filter((d) => {
    const c = d.x / TILE, r = d.y / TILE;
    if (d.kind === 't') {
      if (solidAt(c, r + 1)) return true;
      if (solidAt(c - 1, r)) return (d.wall = -1), true;
      if (solidAt(c + 1, r)) return (d.wall = 1), true;
      return false;
    }
    return solidAt(c, r + 1);
  });
  decor.length = 0;
  decor.push(...valid);
  if (spawns.length === 0) spawns.push({ x: W / 2, y: H / 2 });
  return { def, solid, spawns, decor };
}

export const mapById = (id: string): MapDef => MAPS.find((m) => m.id === id) ?? MAPS[0];
