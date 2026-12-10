import './style.css';
import { THREAT_INFO } from '../supabase/functions/_shared/cyber';
import { activeMods, interpretLocally, POWERUP_IDEAS, RIDICULOUS_IDEAS, type ModRecord } from '../supabase/functions/_shared/mods';
import * as api from './net/api';
import { ONLINE, ensureIdentity, randomName, saveMe, updateProfile, type Me } from './net/supabase';
import type { PeerMeta } from './net/transport';
import { isMuted, setMuted, sfx } from './game/audio';
import { CHARACTERS, charById, sprite } from './game/characters';
import { Demo } from './game/demo';
import { H, MAPS, W, mapById } from './game/maps';
import { drawPickup, SLOT_COLORS } from './game/render';
import { Session } from './game/session';
import {
  INVENTORY_SIZE, ITEM_INFO, MISSION_TEXT, PVE_STAGES,
  type GameEvent, type ItemKind, type Mode, type PlayerNet, type WorldState,
} from './game/world';

// ------------------------------------------------------------------ tiny DOM helpers

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const TOUCH = matchMedia('(pointer: coarse)').matches;

/** 16x16 pixel icons as SVG rects (no emoji, no icon font). */
const ICONS: Record<string, string[]> = {
  crown: ['2,5,2,6', '14,5,2,6', '7,3,2,8', '4,9,8,2', '2,11,12,2'],
  copy: ['2,2,8,2', '2,2,2,9', '5,5,9,2', '5,5,2,9', '12,5,2,9', '5,12,9,2'],
  dice: ['2,2,12,2', '2,12,12,2', '2,2,2,12', '12,2,2,12', '5,5,2,2', '9,9,2,2', '7,7,2,2'],
  bot: ['7,1,2,2', '3,3,10,2', '3,3,2,9', '11,3,2,9', '3,10,10,2', '6,6,2,2', '9,6,2,2', '5,12,2,3', '9,12,2,3'],
  spark: ['7,1,2,14', '1,7,14,2', '4,4,2,2', '10,4,2,2', '4,10,2,2', '10,10,2,2'],
  send: ['2,2,2,12', '4,4,2,8', '6,5,2,6', '8,6,2,4', '10,7,2,2'],
  out: ['2,2,7,2', '2,2,2,12', '2,12,7,2', '8,7,7,2', '11,4,2,2', '11,10,2,2', '13,5,2,6'],
  sound: ['2,6,3,4', '5,4,2,8', '7,2,2,12', '11,5,2,6', '13,3,2,10'],
  mute: ['2,6,3,4', '5,4,2,8', '7,2,2,12', '10,5,2,2', '13,5,2,2', '11,7,2,2', '10,9,2,2', '13,9,2,2'],
  link: ['2,6,6,2', '2,6,2,6', '2,10,6,2', '8,8,6,2', '12,4,2,6', '8,4,6,2'],
  heart: ['2,4,4,2', '10,4,4,2', '1,5,14,4', '3,9,10,2', '5,11,6,2', '7,13,2,1'],
  bolt: ['8,1,3,2', '6,3,3,3', '4,6,8,2', '7,8,3,3', '5,11,3,3'],
  shield: ['2,2,12,2', '2,2,2,7', '12,2,2,7', '4,9,8,2', '6,11,4,2', '7,13,2,1', '5,5,6,3'],
  swords: ['2,2,2,2', '4,4,2,2', '6,6,4,4', '12,2,2,2', '10,4,2,2', '2,12,2,2', '4,10,2,2', '12,12,2,2', '10,10,2,2'],
  users: ['3,2,4,4', '9,2,4,4', '1,8,8,6', '8,8,7,6'],
  left: ['9,2,3,2', '6,4,3,2', '3,6,3,4', '6,10,3,2', '9,12,3,2'],
  right: ['4,2,3,2', '7,4,3,2', '10,6,3,4', '7,10,3,2', '4,12,3,2'],
  up: ['7,2,2,12', '5,4,6,2', '3,6,10,2'],
  down: ['7,2,2,12', '5,10,6,2', '3,8,10,2'],
};
const icon = (name: string, color = 'currentColor') =>
  `<svg class="pixel-icon" viewBox="0 0 16 16" aria-hidden="true">${(ICONS[name] ?? [])
    .map((r) => {
      const [x, y, w, h] = r.split(',');
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}"/>`;
    })
    .join('')}</svg>`;

function spriteCanvas(charId: string, scale = 4, frame: 'idle' | 'run1' | 'jump' = 'idle') {
  const cv = document.createElement('canvas');
  cv.width = 12 * scale;
  cv.height = 14 * scale;
  const g = cv.getContext('2d')!;
  g.imageSmoothingEnabled = false;
  g.drawImage(sprite(charById(charId), frame), 0, 0, cv.width, cv.height);
  return cv;
}

function itemCanvas(kind: ItemKind, scale = 3) {
  const cv = document.createElement('canvas');
  cv.width = 14 * scale;
  cv.height = 14 * scale;
  const g = cv.getContext('2d')!;
  g.imageSmoothingEnabled = false;
  g.scale(scale, scale);
  drawPickup(g, kind, 7, 7, 0.4);
  return cv;
}

function toast(msg: string, err = false) {
  const el = document.createElement('div');
  el.className = `toast px${err ? ' err' : ''}`;
  el.textContent = msg;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), 3600);
}

// ------------------------------------------------------------------ app shell

const app = $('#app');
app.innerHTML = `
  <div id="stage"><canvas id="screen" width="${W}" height="${H}"></canvas><div class="vignette"></div></div>
  <main id="menu"></main>
  <main id="game" class="hidden"></main>
  <div id="overlay"></div>
  <div id="toasts"></div>
`;
const canvas = $<HTMLCanvasElement>('#screen');

let me: Me = { id: '', name: randomName(), char: 'brasa' };
try {
  const saved = JSON.parse(localStorage.getItem('arcadia:me') ?? '{}');
  if (saved.name) me.name = saved.name;
  if (saved.char) me.char = saved.char;
} catch {
  /* private mode */
}
const identity = ensureIdentity();
/** Waits for anonymous sign-in before anything that needs a user id. */
async function ready() {
  if (!me.id) {
    const who = await identity;
    me.id = who.id;
  }
}
let demo: Demo | null = null;
let session: Session | null = null;
let stopRooms: () => void = () => {};

/** Canvas: covers the screen in the menu, crisp-scaled into its slot in game. */
function layoutCanvas() {
  if (document.body.classList.contains('in-menu')) {
    const s = Math.max(window.innerWidth / W, window.innerHeight / H);
    Object.assign(canvas.style, { position: 'fixed', width: `${W * s}px`, height: `${H * s}px`, left: '50%', top: '50%', transform: 'translate(-50%,-50%)' });
    return;
  }
  const slot = document.querySelector<HTMLElement>('#game .canvas-slot');
  if (!slot) return;
  const r = slot.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const fit = Math.min(r.width / W, r.height / H);
  // crisp half-step scaling on big screens, exact fit on small ones
  const s = fit >= 2 ? Math.floor(fit * dpr * 2) / (dpr * 2) : fit;
  const w = W * s, h = H * s;
  Object.assign(canvas.style, {
    position: 'absolute', width: `${w}px`, height: `${h}px`,
    left: `${r.left + (r.width - w) / 2 + window.scrollX}px`, top: `${r.top + (r.height - h) / 2 + window.scrollY}px`, transform: 'none',
  });
  // overlays that sit on top of the canvas
  for (const el of document.querySelectorAll<HTMLElement>('.on-canvas')) {
    Object.assign(el.style, { left: canvas.style.left, top: canvas.style.top, width: `${w}px`, height: `${h}px` });
  }
}
window.addEventListener('resize', layoutCanvas);


// ------------------------------------------------------------------ MENU

function renderMenu(prefillCode = '') {
  document.body.classList.add('in-menu');
  $('#game').classList.add('hidden');
  $('#overlay').innerHTML = '';
  const menu = $('#menu');
  menu.classList.remove('hidden');
  const logo = (word: string) =>
    [...word].map((ch, i) => `<span class="l ${i < 4 ? 'a' : 'b'}" style="animation-delay:${i * 0.12}s">${ch}</span>`).join('');

  menu.innerHTML = `
    <header class="logo-wrap">
      <div>
        <h1 class="logo">${logo('ARCADIA')}</h1>
        <p class="tagline">Arena pixel para <b>hasta 4 jugadores</b>. En <b>PvP</b> propones cualquier locura y la <b>IA la convierte en reglas</b> al instante. En <b>Misiones</b> el equipo juega por rondas con objetivos contra amenazas digitales disfrazadas que hay que <b>identificar</b> para vencer.</p>
      </div>
      <div class="col" style="align-items:flex-end; gap:10px">
        <span class="version">v2.0 · notas incluidas</span>
        <div class="status-row">
          ${ONLINE ? `<button class="chip live sb-btn" id="sbInfo" type="button" title="Qué usamos de Supabase">${icon('spark')} Hecho con Supabase</button>` : `<span class="chip warn">Modo local · abre otra pestaña para jugar</span>`}
          <button class="btn ghost small icon" id="mute" title="Sonido">${icon(isMuted() ? 'mute' : 'sound')}</button>
        </div>
      </div>
    </header>

    <section class="col">
      <div class="card px">
        <h2>Tu luchador</h2>
        <p class="label">Nombre</p>
        <div class="name-row">
          <input class="input" id="name" maxlength="18" value="${esc(me.name)}" autocomplete="off" spellcheck="false" />
          <button class="btn icon" id="reroll" title="Nombre al azar">${icon('dice')}</button>
        </div>
        <div class="roster" id="roster"></div>
        <div class="fighter-info" id="finfo"></div>
      </div>
    </section>

    <section class="col">
      <div class="card px play-actions">
        <h2>Jugar</h2>
        <div class="modes">
          <div class="mode-card"><span class="mi">${icon('swords', 'var(--lava)')}</span><b>Arena PvP</b><span>Todos contra todos. La IA cambia las reglas en vivo.</span></div>
          <div class="mode-card"><span class="mi">${icon('users', 'var(--cyan)')}</span><b>Misiones PvE</b><span>Cooperativo por rondas: objetivos, objetos y enemigos digitales disfrazados.</span></div>
        </div>
        <button class="btn primary" id="create">Crear sala</button>
        <div class="divider">o únete con código</div>
        <form class="join" id="joinForm">
          <input class="input" id="code" maxlength="5" placeholder="·····" value="${esc(prefillCode)}" autocomplete="off" spellcheck="false" aria-label="Código de sala" />
          <button class="btn cyan" type="submit">Entrar</button>
        </form>
        ${ONLINE ? `<p class="label" style="margin-top:6px">Salas abiertas</p><div class="rooms" id="rooms"><div class="empty">Buscando salas...</div></div>` : ''}
      </div>
    </section>

    ${ONLINE ? `
    <section class="wall">
      <div class="card px ranking"><h2>Ranking</h2><div id="ranking"><div class="empty">Aún no termina ninguna partida.</div></div></div>
      <div class="card px"><h2>Momentos finales</h2><div class="highlights" id="highlights"><div class="empty">Las capturas de cada final aparecen aquí.</div></div></div>
    </section>` : ''}

    <footer class="keys">
      <span><kbd>A</kbd><kbd>D</kbd> mover</span>
      <span><kbd>W</kbd><kbd>S</kbd> apuntar</span>
      <span><kbd>Espacio</kbd> saltar</span>
      <span><kbd>J</kbd> disparar (mantén)</span>
      <span><kbd>K</kbd> habilidad</span>
      <span><kbd>1</kbd><kbd>2</kbd><kbd>3</kbd> usar objeto</span>
      <span><kbd>S</kbd>+<kbd>Espacio</kbd> bajar plataforma</span>
    </footer>
  `;

  const roster = $('#roster');
  const paintRoster = () => {
    roster.innerHTML = '';
    for (const c of CHARACTERS) {
      const b = document.createElement('button');
      b.className = `fighter${c.id === me.char ? ' on' : ''}`;
      b.type = 'button';
      b.setAttribute('aria-pressed', String(c.id === me.char));
      b.append(spriteCanvas(c.id, 4));
      b.insertAdjacentHTML('beforeend', `<span>${c.name}</span>`);
      b.onclick = () => {
        me.char = c.id;
        saveMe(me);
        sfx.click();
        paintRoster();
      };
      roster.append(b);
    }
    const c = charById(me.char);
    const info = $('#finfo');
    info.innerHTML = `<div></div><h3>${c.name}</h3><div class="sub">${c.title}</div><p>${c.blurb}</p><p class="perk">${c.perkLabel} · Dispara ${c.shot.name.toLowerCase()}</p>`;
    const big = spriteCanvas(c.id, 6, 'run1');
    big.className = 'big';
    info.firstElementChild!.replaceWith(big);
  };
  paintRoster();

  const nameInput = $<HTMLInputElement>('#name');
  nameInput.oninput = () => {
    me.name = nameInput.value.trim().slice(0, 18) || 'Jugador';
    saveMe(me);
  };
  $('#reroll').onclick = () => {
    me.name = randomName();
    nameInput.value = me.name;
    saveMe(me);
    sfx.click();
  };
  $('#mute').onclick = (e) => {
    setMuted(!isMuted());
    (e.currentTarget as HTMLElement).innerHTML = icon(isMuted() ? 'mute' : 'sound');
  };
  document.querySelector<HTMLButtonElement>('#sbInfo')?.addEventListener('click', showSupabaseInfo);

  const codeInput = $<HTMLInputElement>('#code');
  codeInput.oninput = () => (codeInput.value = api.normalizeCode(codeInput.value));

  $('#create').onclick = async (e) => {
    goLandscape();
    const btn = e.currentTarget as HTMLButtonElement;
    btn.disabled = true;
    btn.textContent = 'Creando...';
    try {
      await ready();
      await updateProfile(me);
      const room = await api.createRoom(me, MAPS[0].id);
      await enterRoom(room, MAPS[0].id);
    } catch (err) {
      toast(errMsg(err), true);
      btn.disabled = false;
      btn.textContent = 'Crear sala';
    }
  };
  $('#joinForm').onsubmit = async (e) => {
    e.preventDefault();
    goLandscape();
    const code = api.normalizeCode(codeInput.value);
    if (code.length !== 5) return toast('El código tiene 5 caracteres.', true);
    await join(code);
  };

  if (ONLINE) {
    void refreshRooms();
    stopRooms();
    let pending = 0;
    stopRooms = api.watchOpenRooms(() => {
      clearTimeout(pending);
      pending = window.setTimeout(refreshRooms, 300);
    });
    void api.leaderboard().then((rows) => {
      if (!rows.length) return;
      $('#ranking').innerHTML = `<table class="rank"><thead><tr><th></th><th>Jugador</th><th title="Victorias">V</th><th title="Bajas">Bajas</th><th title="Amenazas neutralizadas">Amen.</th><th title="Objetos">Obj.</th></tr></thead><tbody>${rows
        .map((r, i) => `<tr><td class="pos">${i + 1}</td><td>${esc(r.name)}</td><td class="w">${r.wins}</td><td>${r.kills}</td><td>${r.threats}</td><td>${r.items}</td></tr>`)
        .join('')}</tbody></table>`;
    });
    void api.recentHighlights().then((list) => {
      if (!list.length) return;
      $('#highlights').innerHTML = list
        .map((h) => `<figure class="highlight"><img src="${esc(h.url)}" alt="Final en ${esc(mapById(h.map).name)}" loading="lazy" /><figcaption><b>${esc(h.winner)}</b> ganó en ${esc(mapById(h.map).name)} · ${h.mods} mods</figcaption></figure>`)
        .join('');
    });
  }

  demo?.stop();
  demo = new Demo(canvas);
  demo.onMod = (m) => {
    document.querySelector('.demo-ticker')?.remove();
    const el = document.createElement('div');
    el.className = 'demo-ticker px';
    el.innerHTML = `<span class="chip">Partida de exhibición</span><div class="t">${esc(m.spec.title)}</div><div class="n">${esc(m.spec.patchNotes[0] ?? '')}</div>`;
    app.append(el);
  };
  demo.start();
  layoutCanvas();
}

async function refreshRooms() {
  const el = document.querySelector('#rooms');
  if (!el) return;
  const rooms = await api.listOpenRooms();
  el.innerHTML = rooms.length
    ? rooms
        .map(
          (r) => `<button class="room-row" data-code="${esc(r.code)}">
            <span class="code">${esc(r.code)}</span>
            <span class="meta">${esc(r.host ?? 'Anfitrión')} · ${esc(mapById(r.map).name)}</span>
            <span class="slots">${[0, 1, 2, 3].map((i) => `<i class="${i < r.players ? 'on' : ''}"></i>`).join('')}</span>
          </button>`,
        )
        .join('')
    : '<div class="empty">No hay salas abiertas. Crea una y comparte el código.</div>';
  el.querySelectorAll<HTMLButtonElement>('.room-row').forEach((b) => (b.onclick = () => { goLandscape(); void join(b.dataset.code!); }));
}

async function join(code: string) {
  try {
    await ready();
    await updateProfile(me);
    const room = await api.joinRoom(code, me);
    await enterRoom(room, MAPS[0].id);
  } catch (err) {
    toast(errMsg(err), true);
  }
}

function errMsg(err: unknown) {
  if (err instanceof api.RoomError) return err.message;
  const m = err instanceof Error ? err.message : String(err);
  if (/anonymous/i.test(m)) return 'Activa "Anonymous sign-ins" en Supabase Auth.';
  return `No se pudo conectar: ${m}`;
}

// ------------------------------------------------------------------ GAME

async function enterRoom(room: api.RoomInfo, map: string) {
  demo?.stop();
  demo = null;
  stopRooms();
  document.querySelector('.demo-ticker')?.remove();
  document.body.classList.remove('in-menu');
  $('#menu').classList.add('hidden');
  const game = $('#game');
  game.classList.remove('hidden');
  history.replaceState(null, '', `?sala=${room.code}`);

  game.innerHTML = `
    <aside class="side left">
      <div class="room-code px">
        <span class="label">Código de sala</span>
        <span class="code" id="rcode">${room.code}</span>
        <div class="row">
          <button class="btn small" id="copyCode">${icon('copy')} Código</button>
          <button class="btn small" id="copyLink">${icon('link')} Link</button>
        </div>
      </div>
      <div class="players px" id="players"></div>
      <div class="host-panel px hidden" id="hostPanel"></div>
      <div class="status-row">
        <span class="chip" id="net">Conectando...</span>
        <span class="chip" id="modeChip"></span>
        <button class="btn ghost small icon" id="mute" title="Sonido">${icon(isMuted() ? 'mute' : 'sound')}</button>
        <button class="btn ghost small" id="leave">${icon('out')} Salir</button>
      </div>
    </aside>
    <section class="center">
      <div class="mission-bar" id="missionBar"></div>
      <div class="canvas-slot"></div>
      <div class="self-hud px" id="selfHud"></div>
      <div class="mobile-tabs"><button class="btn small" type="button" id="tabLeft">Sala</button><button class="btn small" type="button" id="tabRight">Mods</button></div>
    </section>
    <aside class="side right">
      <div class="notes px">
        <header><h2>Patch notes</h2><small id="activeCount">0 activas</small></header>
        <div class="feed" id="feed"><div class="empty">La arena está en su versión original.<br>Escribe abajo cómo quieres romperla.</div></div>
        <form class="propose" id="propose">
          <span class="label">Cartas de power-up</span>
          <div class="ideas" id="ideas"></div>
          <div id="ideaBox"></div>
          <textarea class="input" id="prompt" maxlength="200" placeholder="O escribe la tuya: todos gigantes, escudos gratis y llueven patos"></textarea>
          <div class="row">
            <button class="btn primary small" type="submit" id="send">${icon('send')} Aplicar</button>
            <button class="btn small" type="button" id="suggest">${icon('spark')} Algo ridículo</button>
          </div>
          <span class="hint">La IA interpreta tu idea y cambia la arena para todos. Enter para enviar.</span>
        </form>
      </div>
    </aside>
  `;
  $('#overlay').innerHTML = `<div class="on-canvas" id="onCanvas"><div id="missionBubble"></div><div id="announce"></div><div id="tips"></div><div id="podium"></div><div id="featured"></div></div>${TOUCH ? touchControlsHtml() : ''}`;
  layoutCanvas();
  requestAnimationFrame(layoutCanvas);

  const peerMe: PeerMeta = { id: me.id, name: me.name, char: me.char, joinedAt: Date.now() };
  let lastPhase = '';
  let lastCountdown = -1;
  let lastMatchWinner: string | null = null;
  let modCounter = 0;
  let ideasTimer = 0;
  let playersKey = '';
  let hudKey = '';
  let missionKey = '';
  let missionBig = 0;
  let featuredIdea = '';
  let featuredTimer = 0;
  let lastFeatured = -1e9; // the floating card shows at most every 75 s
  let lastModAt = -1e9;

  const s = new Session(room, peerMe, canvas, {
    onPeers: () => paintPlayers(),
    onHost: (isHost) => {
      paintHostPanel();
      if (isHost && s.peers.length > 1) toast('Ahora eres el anfitrión de la sala.');
    },
    onStatus: (st) => {
      const el = $('#net');
      if (!el) return;
      el.className = `chip ${st === 'online' ? 'live' : 'warn'}`;
      el.textContent = st === 'online' ? (ONLINE ? 'En línea' : 'Local') : st === 'reconnecting' ? 'Reconectando...' : 'Conectando...';
    },
    onMod: (m, fresh) => {
      modCounter++;
      if (fresh) lastModAt = performance.now();
      addPatch(m, fresh, modCounter);
      if (fresh) announce(m.spec.announcer || m.spec.title, m.spec.title !== m.spec.announcer ? m.spec.title : `por ${m.author}`, 'cyan');
    },
    onIdea: (idea, from) => showIdea(idea, from),
    onIdeas: (list) => paintIdeas(list),
    onModSwap: (oldId, m) => swapPatch(oldId, m),
    onEvent: (ev, view) => handleEvent(ev, view),
  }, map);
  session = s;
  if (TOUCH) bindTouch(s);
  document.querySelector<HTMLElement>('.rotate-hint')?.addEventListener('click', goLandscape);

  try {
    await s.start();
  } catch (err) {
    toast(errMsg(err), true);
  }
  paintIdeas(pickIdeas());

  // ---- left column
  function bar(cls: string, v: number, max = 100) {
    return `<span class="bar ${cls}"><i style="width:${Math.max(0, Math.min(100, (v / max) * 100))}%"></i></span>`;
  }

  function paintPlayers() {
    const v = s.view;
    const el = $('#players');
    if (!el) return;
    const list: Partial<PlayerNet>[] = v.players.length ? v.players : s.peers.map((p) => ({ id: p.id, name: p.name, char: p.char, bot: false, sc: 0, alive: true, hp: 100, en: 100, ar: 0 }));
    const key = JSON.stringify([s.hostId, v.phase, v.mode, v.target, list.map((p) => [p.id, p.name, p.char, p.alive, Math.round((p.hp ?? 0) / 5), Math.round((p.en ?? 0) / 10), Math.round((p.ar ?? 0) / 5), p.sc])]);
    if (key === playersKey) return;
    playersKey = key;
    el.innerHTML = `<span class="label">Jugadores ${list.length}/4</span>`;
    list.forEach((p, i) => {
      const card = document.createElement('div');
      card.className = `pcard${!p.alive ? ' dead' : ''}`;
      card.style.setProperty('--slot', SLOT_COLORS[i % 4]);
      card.append(spriteCanvas(p.char!, 3));
      const tags = [
        p.id === s.hostId ? `<span class="chip" title="Anfitrión">${icon('crown', 'var(--gold)')}</span>` : '',
        p.bot ? `<span class="chip">${icon('bot')} bot</span>` : '',
        p.id === me.id ? '<span class="chip live">tú</span>' : '',
      ].join('');
      const pips = v.phase !== 'lobby' && v.mode === 'pvp'
        ? `<div class="pips">${Array.from({ length: v.target }, (_, k) => `<i class="${k < (p.sc ?? 0) ? 'on' : ''}"></i>`).join('')}</div>`
        : v.phase !== 'lobby' ? `<div class="pts">${p.sc ?? 0} pts</div>` : '';
      card.insertAdjacentHTML('beforeend', `<div class="pinfo"><div class="nm"><span>${esc(p.name ?? '')}</span>${tags}</div>
        <div class="bars">${bar('hp', p.alive ? p.hp ?? 100 : 0)}${bar('en', p.en ?? 100)}${(p.ar ?? 0) > 0 ? bar('ar', p.ar!, 60) : ''}</div>${pips}</div>`);
      el.append(card);
    });
  }

  function paintHostPanel() {
    const el = $('#hostPanel');
    if (!el) return;
    const v = s.view;
    $('#modeChip').textContent = v.mode === 'pve' ? 'Misiones PvE' : 'Arena PvP';
    if (!s.isHost) {
      el.classList.add('hidden');
      return;
    }
    el.classList.remove('hidden');
    const bots = v.players.filter((p) => p.bot).length;
    if (v.phase === 'lobby') {
      const minPlayers = v.mode === 'pve' ? 1 : 2;
      el.innerHTML = `
        <span class="label">Anfitrión</span>
        <div class="mode-toggle">
          <button class="mode-btn${v.mode === 'pvp' ? ' on' : ''}" data-mode="pvp">${icon('swords')}<b>Arena PvP</b><small>Todos contra todos</small></button>
          <button class="mode-btn${v.mode === 'pve' ? ' on' : ''}" data-mode="pve">${icon('users')}<b>Misiones PvE</b><small>Cooperativo, ${PVE_STAGES} rondas</small></button>
        </div>
        <button class="btn primary" id="start" ${v.players.length < minPlayers ? 'disabled title="Necesitas al menos 2 jugadores o bots"' : ''}>${v.mode === 'pve' ? 'Iniciar misiones' : 'Iniciar partida'}</button>
        <div class="maps">${MAPS.map((m) => `<button class="map-btn${m.id === v.map ? ' on' : ''}" data-map="${m.id}" title="${esc(m.description)}"><i style="background:${m.theme.glow}"></i>${esc(m.name)}</button>`).join('')}</div>
        <div class="stepper"><span>Bots</span><span class="ctr"><button class="btn small icon" data-bot="-">-</button><span class="val">${bots}</span><button class="btn small icon" data-bot="+">+</button></span></div>
        ${v.mode === 'pvp' ? `<div class="stepper"><span>Puntos para ganar</span><span class="ctr"><button class="btn small icon" data-t="-">-</button><span class="val">${v.target}</span><button class="btn small icon" data-t="+">+</button></span></div>` : ''}
      `;
      el.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => (b.onclick = () => { s.setMode(b.dataset.mode as Mode); sfx.click(); paintHostPanel(); }));
      el.querySelectorAll<HTMLButtonElement>('[data-map]').forEach((b) => (b.onclick = () => { s.setMap(b.dataset.map!); sfx.click(); paintHostPanel(); }));
      el.querySelectorAll<HTMLButtonElement>('[data-bot]').forEach((b) => (b.onclick = () => { b.dataset.bot === '+' ? s.addBot() : s.removeBot(); sfx.click(); paintHostPanel(); paintPlayers(); }));
      el.querySelectorAll<HTMLButtonElement>('[data-t]').forEach((b) => (b.onclick = () => { s.setTarget(v.target + (b.dataset.t === '+' ? 1 : -1)); sfx.click(); paintHostPanel(); }));
      $('#start', el).onclick = () => { s.startMatch(); sfx.go(); paintHostPanel(); };
    } else {
      el.innerHTML = `<span class="label">Anfitrión</span><button class="btn small" id="toLobby">Volver al lobby</button>`;
      $('#toLobby', el).onclick = () => { s.backToLobby(); paintHostPanel(); };
    }
  }

  // ---- own HUD under the canvas: health, energy, resistance, inventory
  function paintSelfHud() {
    const v = s.view;
    const p = v.players.find((x) => x.id === me.id);
    const el = $('#selfHud');
    if (!el || !p) return;
    const en = Math.round(s.energy);
    const key = JSON.stringify([p.hp, p.ar, en, p.inv, p.wpn, p.ammo, p.coins, p.keys, Math.ceil(p.spd), Math.ceil(p.pow), p.alive, v.lives, v.mode]);
    if (key === hudKey) return;
    hudKey = key;
    const slots = Array.from({ length: INVENTORY_SIZE }, (_, i) => p.inv[i]);
    el.innerHTML = `
      <div class="stat-bars">
        <div class="sb">${icon('heart', '#ff5a6a')}<span class="bar big hp"><i style="width:${p.alive ? p.hp : 0}%"></i></span><b>${p.alive ? Math.ceil(p.hp) : 0}</b></div>
        <div class="sb">${icon('bolt', 'var(--gold)')}<span class="bar big en"><i style="width:${en}%"></i></span><b>${en}</b></div>
        <div class="sb">${icon('shield', 'var(--cyan)')}<span class="bar big ar"><i style="width:${(p.ar / 60) * 100}%"></i></span><b>${Math.ceil(p.ar)}</b></div>
      </div>
      <div class="inv" id="inv"></div>
      <div class="extras">
        ${p.wpn ? `<span class="chip fb" title="${esc(ITEM_INFO[p.wpn].desc)}">${esc(ITEM_INFO[p.wpn].name)} ×${p.ammo}</span>` : '<span class="chip">Arma básica</span>'}
        ${v.mode === 'pve' ? `<span class="chip" title="Monedas">$ ${p.coins}</span>` : ''}
        ${p.keys ? `<span class="chip fb">Llave ×${p.keys}</span>` : ''}
        ${p.spd > 0 ? `<span class="chip live">Botas ${Math.ceil(p.spd)}s</span>` : ''}
        ${p.pow > 0 ? `<span class="chip warn">Furia ${Math.ceil(p.pow)}s</span>` : ''}
        ${v.mode === 'pve' ? `<span class="chip ai" title="Vidas del equipo">${icon('heart')} equipo ×${v.lives}</span>` : ''}
      </div>`;
    const inv = $('#inv', el);
    slots.forEach((it, i) => {
      const b = document.createElement('button');
      b.className = `slot${it ? '' : ' empty'}`;
      b.type = 'button';
      b.title = it ? `${ITEM_INFO[it].name}: ${ITEM_INFO[it].desc}` : 'Vacío';
      b.innerHTML = `<kbd>${i + 1}</kbd>`;
      if (it) b.prepend(itemCanvas(it));
      b.onclick = () => it && s.useItem(i);
      inv.append(b);
    });
  }

  // Missions live in a small speech bubble on the arena: readable, compact,
  // and it slides to the bottom whenever your character is near the top.
  function paintMission() {
    const v = s.view;
    const el = $('#missionBubble');
    const bar = $('#missionBar');
    if (bar) bar.classList.add('hidden');
    if (!el) return;
    const m = v.mission;
    if (v.mode !== 'pve' || !m || v.phase === 'lobby' || v.phase === 'matchEnd') {
      el.innerHTML = '';
      missionKey = '';
      return;
    }
    const done = Math.min(m.goal, m.prog.team ?? 0);
    const pct = m.kind === 'survive' ? 100 - (Math.max(0, m.t) / m.goal) * 100 : (done / m.goal) * 100;
    const prog = m.kind === 'survive' ? `${Math.max(0, Math.ceil(m.t))} s` : `${done}/${m.goal}`;
    const key = `${v.stage}:${m.kind}:${prog}:${!!m.done}`;
    const me2 = v.players.find((p) => p.id === me.id);
    el.className = `mbubble${me2 && me2.y < 90 ? ' low' : ''}${m.done ? ' done' : ''}${performance.now() < missionBig ? ' big' : ''}`;
    if (key === missionKey) return;
    if (missionKey.split(':')[0] !== String(v.stage)) missionBig = performance.now() + 4000;
    const changed = missionKey && missionKey.split(':')[2] !== prog && m.kind !== 'survive';
    missionKey = key;
    const time = v.phase === 'play' && v.phaseT > 0 && v.phaseT < 120 ? `<span class="mtime">${Math.ceil(v.phaseT)} s</span>` : '';
    el.innerHTML = `
      <span class="mround">R${v.stage}/${PVE_STAGES}</span>
      <span class="mtext">${m.done ? 'Misión cumplida' : esc(MISSION_TEXT[m.kind](m.goal))}</span>
      <span class="mprog${changed ? ' bump' : ''}">${prog}</span>${time}
      <span class="mbar"><i style="width:${pct}%"></i></span>`;
  }

  // ---- patch notes feed
  function addPatch(m: ModRecord, fresh: boolean, n: number) {
    const feed = $('#feed');
    if (!feed) return;
    feed.querySelector('.empty')?.remove();
    const el = document.createElement('article');
    el.className = `patch${fresh ? ' fresh' : ''}`;
    el.dataset.id = m.id;
    el.innerHTML = `
      <div class="v"><span>v2.${n}.0</span><span class="chip ${m.source === 'ai' ? 'ai' : 'fb'}">${m.source === 'ai' ? 'IA' : 'Auto'}</span></div>
      <h3>${esc(m.spec.title)}</h3>
      <p class="q">"${esc(m.prompt)}" · ${esc(m.author)}</p>
      <ul>${m.spec.patchNotes.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
    `;
    feed.prepend(el);
    refreshActive();
  }

  function swapPatch(oldId: string, m: ModRecord) {
    const el = document.querySelector<HTMLElement>(`.patch[data-id="${CSS.escape(oldId)}"]`);
    if (!el) return;
    el.dataset.id = m.id;
    const v = el.querySelector('.v span')?.textContent ?? '';
    el.innerHTML = `
      <div class="v"><span>${esc(v)}</span><span class="chip ${m.source === 'ai' ? 'ai' : 'fb'}">${m.source === 'ai' ? 'IA' : 'Auto'}</span></div>
      <h3>${esc(m.spec.title)}</h3>
      <p class="q">"${esc(m.prompt)}" · ${esc(m.author)}</p>
      <ul>${m.spec.patchNotes.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`;
    el.classList.add('fresh');
  }

  function refreshActive() {
    const active = new Set(activeMods(s.mods, Date.now()).map((m) => m.id));
    document.querySelectorAll<HTMLElement>('.patch').forEach((el) => el.classList.toggle('expired', !active.has(el.dataset.id!)));
    const c = $('#activeCount');
    if (c) c.textContent = `${active.size} activa${active.size === 1 ? '' : 's'}`;
  }

  // ---- proposals + power-up suggestions
  const promptEl = $<HTMLTextAreaElement>('#prompt');
  const sendBtn = $<HTMLButtonElement>('#send');
  let busy = false;
  const submit = async (text = promptEl.value.trim()) => {
    if (!text || busy) return;
    busy = true;
    sendBtn.disabled = true;
    sendBtn.innerHTML = `<span class="thinking"><i></i><i></i><i></i></span> IA pensando`;
    // instant preview with the local interpreter, then the AI's version replaces it
    const preview: ModRecord = { id: `tmp-${crypto.randomUUID()}`, prompt: text.slice(0, 200), author: me.name, source: 'fallback', spec: interpretLocally(text), createdAt: Date.now() };
    s.shareMod(preview);
    try {
      const mod = await api.proposeMod(room, text, me);
      s.shareSwap(preview.id, mod);
      promptEl.value = '';
      $('#ideaBox').innerHTML = '';
      $('#featured').innerHTML = '';
    } catch (err) {
      toast(errMsg(err), true);
    } finally {
      busy = false;
      sendBtn.disabled = false;
      sendBtn.innerHTML = `${icon('send')} Aplicar`;
    }
  };
  $('#propose').onsubmit = (e) => {
    e.preventDefault();
    void submit();
  };
  promptEl.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
    e.stopPropagation();
  };
  $('#suggest').onclick = async (e) => {
    const b = e.currentTarget as HTMLButtonElement;
    b.disabled = true;
    const idea = await api.suggestIdea(room, s.mods.map((m) => m.prompt));
    b.disabled = false;
    showIdea(idea, me.name);
    s.shareIdea(idea);
  };
  function showIdea(idea: string, from: string) {
    const box = $('#ideaBox');
    if (!box) return;
    box.innerHTML = `<div class="idea" role="button" tabindex="0">${icon('spark')}<span><b>${esc(from)}</b> sugiere: ${esc(idea)}<br><small>Click para usarla</small></span></div>`;
    (box.firstElementChild as HTMLElement).onclick = () => {
      promptEl.value = idea;
      promptEl.focus();
    };
  }
  function pickIdeas() {
    const used = new Set(s.mods.map((m) => m.prompt));
    const pool = [...POWERUP_IDEAS, ...RIDICULOUS_IDEAS].filter((x) => !used.has(x)).sort(() => Math.random() - 0.5);
    // at least two power-ups in every set
    const pu = pool.filter((x) => POWERUP_IDEAS.includes(x)).slice(0, 2);
    const rest = pool.filter((x) => !pu.includes(x)).slice(0, 1);
    return [...pu, ...rest];
  }
  // Power-ups are shown as collectible cards: icon, rarity and a preview of what they do.
  function cardFor(idea: string, big = false) {
    const meta = powerupMeta(idea);
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `pcardup ${meta.rarity}${big ? ' big' : ''}`;
    card.innerHTML = `
      <span class="pu-icon"></span>
      <span class="pu-body">
        <span class="pu-tag">${meta.label}</span>
        <b>${esc(idea)}</b>
        <span class="pu-fx">${meta.effects.map((e) => esc(e)).join(' · ')}</span>
      </span>
      ${big ? '<span class="pu-key"><kbd>P</kbd></span><span class="pu-timer"><i></i></span>' : ''}`;
    const ic = card.querySelector('.pu-icon')!;
    if (meta.item) ic.append(itemCanvas(meta.item, big ? 4 : 3));
    else ic.innerHTML = icon('spark');
    card.onclick = () => applyCard(idea, card);
    return card;
  }
  function applyCard(idea: string, card: HTMLElement) {
    if (card.classList.contains('used')) return;
    card.classList.add('used');
    sfx.pickup();
    // celebratory card flip over the arena
    const fx = document.createElement('div');
    fx.className = `pu-burst ${powerupMeta(idea).rarity}`;
    fx.textContent = idea;
    $('#onCanvas').append(fx);
    setTimeout(() => fx.remove(), 1400);
    if (featuredIdea === idea) clearFeatured();
    void submit(idea);
  }
  function clearFeatured() {
    featuredIdea = '';
    clearTimeout(featuredTimer);
    const f = document.querySelector('#featured');
    if (f) f.innerHTML = '';
  }
  function paintIdeas(list: string[]) {
    const el = $('#ideas');
    if (!el) return;
    el.innerHTML = '';
    for (const idea of list) el.append(cardFor(idea));
    const v = s.view;
    const now = performance.now();
    const calm = now - lastFeatured > 75_000 && now - lastModAt > 30_000;
    if (list[0] && calm && v.phase === 'play') {
      lastFeatured = now;
      const f = $('#featured');
      f.innerHTML = '';
      f.append(cardFor(list[0], true));
      featuredIdea = list[0];
      clearTimeout(featuredTimer);
      featuredTimer = window.setTimeout(clearFeatured, 8000);
    }
  }
  window.addEventListener('keydown', applyFeaturedKey);
  function applyFeaturedKey(e: KeyboardEvent) {
    if (e.code !== 'KeyP' || !featuredIdea || (e.target as HTMLElement)?.tagName === 'TEXTAREA' || (e.target as HTMLElement)?.tagName === 'INPUT') return;
    const card = document.querySelector<HTMLElement>('#featured .pcardup');
    if (card) applyCard(featuredIdea, card);
  }

  // ---- misc buttons
  const link = `${location.origin}${location.pathname}?sala=${room.code}`;
  // phones: side panels slide in as drawers
  const toggle = (side: 'left' | 'right') => {
    const on = document.body.classList.toggle(`show-${side}`);
    document.body.classList.remove(`show-${side === 'left' ? 'right' : 'left'}`);
    if (on) setTimeout(() => document.addEventListener('pointerdown', function close(e) {
      if (!(e.target as HTMLElement).closest('.side')) { document.body.classList.remove(`show-${side}`); document.removeEventListener('pointerdown', close); }
    }), 0);
  };
  $('#tabLeft').onclick = () => toggle('left');
  $('#tabRight').onclick = () => toggle('right');
  if (TOUCH) document.body.classList.add('touch-ui');
  $('#copyCode').onclick = () => copy(room.code, 'Código copiado');
  $('#copyLink').onclick = () => copy(link, 'Link de invitación copiado');
  $('#mute').onclick = (e) => {
    setMuted(!isMuted());
    (e.currentTarget as HTMLElement).innerHTML = icon(isMuted() ? 'mute' : 'sound');
  };
  $('#leave').onclick = async () => {
    s.stop();
    session = null;
    clearInterval(hudTimer);
    window.removeEventListener('keydown', applyFeaturedKey);
    $('#overlay').innerHTML = '';
    void api.leaveRoom(room);
    history.replaceState(null, '', location.pathname);
    renderMenu();
  };

  // ---- HUD refresh
  let hudTick = 0;
  const hudTimer = window.setInterval(() => {
    const v = s.view;
    if (++hudTick % 6 === 0) refreshActive(); // expiry check ~1/s
    paintSelfHud();
    paintMission();
    if (v.phase !== lastPhase) {
      if (v.phase === 'countdown') lastCountdown = -1;
      if (lastPhase === 'matchEnd') $('#podium').innerHTML = '';
      if (v.phase === 'lobby' && lastPhase && lastPhase !== 'lobby') announce('LOBBY', 'Proponer cambios sigue abierto');
      lastPhase = v.phase;
      paintHostPanel();
    }
    if (v.phase === 'countdown') {
      const n = Math.ceil(v.phaseT);
      if (n !== lastCountdown && n > 0) {
        lastCountdown = n;
        const sub = v.mode === 'pve' && v.mission ? `Ronda ${v.stage}: ${MISSION_TEXT[v.mission.kind](v.mission.goal)}` : n === 3 ? `Ronda ${v.round}` : '';
        announce(String(n), sub, 'gold');
        sfx.tick();
      }
    }
    if (v.phase === 'play' && lastCountdown !== 0) {
      lastCountdown = 0;
      // fresh power-up cards at the start of every round
      if (s.isHost) { ideasTimer = 0; setTimeout(() => s.shareIdeas(pickIdeas()), 1200); }
      announce(v.mode === 'pve' ? '¡A LA MISIÓN!' : '¡PELEA!', mapById(v.map).name);
      sfx.go();
    }
    if (v.phase === 'matchEnd' && v.winner !== lastMatchWinner) {
      lastMatchWinner = v.winner;
      showPodium(v);
    }
    if (v.phase !== 'matchEnd') lastMatchWinner = null;
    // host rotates power-up suggestions for everyone during play
    if (s.isHost && v.phase === 'play') {
      ideasTimer += 0.15;
      if (ideasTimer > 45) {
        ideasTimer = 0;
        s.shareIdeas(pickIdeas());
      }
    }
    paintPlayers();
  }, 200);

  function handleEvent(ev: GameEvent, v: WorldState) {
    if (ev.k === 'round') {
      if (v.mode === 'pve') return void announce('EQUIPO CAÍDO', 'Se acabaron las vidas', '');
      const w = v.players.find((p) => p.id === ev.winner);
      announce(w ? `${w.name.toUpperCase()}` : 'EMPATE', w ? `gana la ronda ${v.round}` : 'nadie sobrevivió', 'gold');
    }
    if (ev.k === 'potato' && ev.id === me.id) announce('¡TIENES LA PATATA!', 'pásala tocando a alguien');
    if (ev.k === 'die' && ev.id === me.id && v.phase === 'play') {
      const killer = v.players.find((p) => p.id === ev.by);
      toast(killer && killer.id !== me.id ? `${killer.name} te eliminó` : ev.how === 'lava' ? 'Te derretiste en la lava' : ev.how === 'threat' ? 'Una amenaza digital te eliminó' : 'Eliminado');
    }
    if (ev.k === 'reveal') {
      const who = v.players.find((p) => p.id === ev.id);
      const info = THREAT_INFO[ev.kind];
      tip(`${info.name} identificado${who ? ` por ${who.name}` : ''}`, ev.kind === 'phishing' ? 'Era un objeto falso. Lo que parece regalo puede ser un anzuelo.' : 'El cofre estaba infectado. Revisar antes de abrir te salvó.', info.color);
    }
    if (ev.k === 'neutralized' && ev.id === me.id && ev.how === 'patch') tip('Vulnerabilidad parchada', 'Corregir el fallo cerró la puerta a los bichos.', THREAT_INFO.vuln.color);
    if (ev.k === 'hooked' && ev.id === me.id) tip('Mordiste el anzuelo', `Era phishing disfrazado${ev.item ? ` y te robó: ${ev.item in ITEM_INFO ? ITEM_INFO[ev.item as ItemKind].name : ev.item}` : ''}. ${THREAT_INFO.phishing.tell}`, '#ff5a6a');
    if (ev.k === 'immune' && ev.id === me.id) tip(`${THREAT_INFO[ev.kind].name}: así no`, THREAT_INFO[ev.kind].counter, THREAT_INFO[ev.kind].color);
    if (ev.k === 'infected' && ev.id === me.id) tip('Cofre infectado', THREAT_INFO.malware.counter, THREAT_INFO.malware.color);
    if (ev.k === 'missionDone') {
      const who = v.players.find((p) => p.id === ev.id);
      announce('¡MISIÓN CUMPLIDA!', who ? `${who.name} la completó` : 'todo el equipo sobrevivió', 'gold');
    }
    if (ev.k === 'wave' && v.phase === 'play' && v.mode === 'pve') toast(`${ev.n} amenaza${ev.n > 1 ? 's' : ''} nueva${ev.n > 1 ? 's' : ''} en la arena. Ojo con lo que parece botín.`);
    if (ev.k === 'pickup' && ev.id === me.id && ev.item !== 'coin') toast(`${ITEM_INFO[ev.item].name}: ${ITEM_INFO[ev.item].desc}`);
    if (ev.k === 'chest' && ev.id === me.id) toast('Abriste un cofre');
  }

  function showPodium(v: WorldState) {
    const ranked = [...v.players].sort((a, b) => b.sc - a.sc);
    const w = v.players.find((p) => p.id === v.winner);
    const pve = v.mode === 'pve';
    const title = pve ? (v.outcome === 'win' ? 'Misión cumplida' : 'Derrota') : w?.name ?? 'Fin';
    const sub = pve
      ? v.outcome === 'win' ? `El equipo superó las ${PVE_STAGES} rondas. MVP: ${esc(w?.name ?? '-')}` : `Llegaron a la ronda ${v.stage} de ${PVE_STAGES}`
      : `gana la partida con ${s.mods.length} modificaciones en juego`;
    const box = document.createElement('div');
    box.className = 'podium px';
    box.innerHTML = `<h2>${esc(title)}</h2><div class="sub">${sub}</div>
      <table class="stats"><thead><tr><th></th><th></th><th>Jugador</th><th>Pts</th><th>Daño</th><th>${pve ? 'Amen.' : 'Bajas'}</th><th>Obj.</th><th>${pve ? 'Identif.' : 'Muertes'}</th></tr></thead><tbody></tbody></table>`;
    const tb = $('tbody', box);
    ranked.forEach((p, i) => {
      const st = v.stats[p.id] ?? { dmg: 0, kills: 0, deaths: 0, items: 0, threats: 0, identified: 0, patched: 0 };
      const tr = document.createElement('tr');
      tr.innerHTML = `<td class="pos">${i + 1}</td><td></td><td>${esc(p.name)}</td><td class="s">${p.sc}</td><td>${st.dmg}</td><td>${pve ? st.threats : st.kills}</td><td>${st.items}</td><td>${pve ? st.identified + st.patched : st.deaths}</td>`;
      tr.children[1].append(spriteCanvas(p.char, 2, i === 0 ? 'jump' : 'idle'));
      tb.append(tr);
    });
    const pod = $('#podium');
    pod.innerHTML = '';
    pod.append(box);
    sfx.win();
  }
}

function tip(title: string, body: string, color: string) {
  const box = document.querySelector('#tips');
  if (!box) return;
  const el = document.createElement('div');
  el.className = 'tip px';
  el.style.setProperty('--c', color);
  el.innerHTML = `<b>${esc(title)}</b><span>${esc(body)}</span>`;
  box.prepend(el);
  while (box.children.length > 2) box.lastElementChild!.remove();
  setTimeout(() => el.classList.add('out'), 4200);
  setTimeout(() => el.remove(), 4600);
}

const ITEM_WORDS: [string[], ItemKind][] = [
  [['escudo'], 'shield'], [['pocion', 'vida'], 'potion'], [['bateria', 'energia'], 'battery'],
  [['abanico', 'triple'], 'triple'], [['rafaga'], 'rapid'], [['canon', 'explosiv'], 'heavy'],
  [['botas', 'velocidad'], 'boots'], [['furia'], 'power'], [['botin', 'cofre'], 'key'],
];
/** Icon, rarity and a short effect preview for a power-up idea (uses the same local interpreter as the fallback). */
function powerupMeta(idea: string) {
  const t = idea.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const item = ITEM_WORDS.find(([w]) => w.some((x) => t.includes(x)))?.[1] ?? null;
  const spec = interpretLocally(idea);
  const effects = spec.patchNotes.map((n) => n.replace(/\.$/, '').split(/[.:]/)[0]).slice(0, 2);
  const n = spec.patchNotes.length;
  const rarity = n >= 3 ? 'epic' : n === 2 ? 'rare' : 'common';
  return { item, effects, rarity, label: rarity === 'epic' ? 'Épica' : rarity === 'rare' ? 'Rara' : 'Común' };
}

const SUPABASE_USES: [string, string][] = [
  ['Auth anónima', 'Cada jugador recibe un usuario real al instante, sin registrarse.'],
  ['Realtime Broadcast', 'Posiciones, disparos y el estado del mundo viajan unas 20 veces por segundo.'],
  ['Realtime Presence', 'Sabe quién está conectado y elige al anfitrión; si se va, otro toma su lugar.'],
  ['Realtime Authorization', 'Canales privados por sala: solo los miembros pueden escuchar o enviar.'],
  ['Postgres Changes', 'Las mods nuevas y la lista de salas abiertas llegan en vivo desde la base de datos.'],
  ['Postgres + RLS', 'Salas, jugadores, mods, resultados y perfiles protegidos por políticas por fila.'],
  ['Funciones SQL (RPC)', 'Crear y unirse a salas con bloqueo de fila: nunca más de 4 jugadores.'],
  ['Triggers', 'Contador de jugadores, límite de mods por segundo y estadísticas del ranking.'],
  ['Edge Functions', 'La IA interpreta las propuestas y genera las patch notes en el servidor.'],
  ['Storage', 'Guarda una captura del momento final de cada partida.'],
  ['pg_cron', 'Limpia las salas abandonadas cada 15 minutos.'],
  ['Views', 'El ranking se calcula con una vista sobre los perfiles.'],
];

function showSupabaseInfo() {
  sfx.click();
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.innerHTML = `
    <div class="modal px" role="dialog" aria-modal="true" aria-labelledby="sbTitle">
      <header><h2 id="sbTitle">Hecho con Supabase</h2><button class="btn ghost small" type="button" data-close>Cerrar</button></header>
      <p class="sub">Arcadia usa ${SUPABASE_USES.length} funciones de Supabase para que las partidas en línea no se caigan.</p>
      <div class="sb-live" id="sbLive"><span class="chip">Cargando datos en vivo...</span></div>
      <ol class="sb-list">${SUPABASE_USES.map(([t, d], i) => `<li style="animation-delay:${i * 40}ms"><b>${esc(t)}</b><span>${esc(d)}</span></li>`).join('')}</ol>
    </div>`;
  const close = () => wrap.remove();
  wrap.addEventListener('click', (e) => { if (e.target === wrap || (e.target as HTMLElement).closest('[data-close]')) close(); });
  window.addEventListener('keydown', function esc2(e) { if (e.key === 'Escape') { close(); window.removeEventListener('keydown', esc2); } });
  document.body.append(wrap);
  void api.liveCounts().then((c) => {
    const el = document.querySelector('#sbLive');
    if (el) el.innerHTML = `<span class="chip live">${c.open} salas abiertas ahora</span><span class="chip ai">${c.matches} partidas jugadas</span><span class="chip fb">${c.players} jugadores registrados</span>`;
  });
}

function announce(big: string, small = '', tone: '' | 'cyan' | 'gold' = '') {
  const el = document.querySelector('#announce');
  if (!el || document.querySelector('#podium .podium')) return;
  el.innerHTML = `<div class="announce ${tone}">${esc(big)}${small ? `<small>${esc(small)}</small>` : ''}</div>`;
}

async function copy(text: string, msg: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(msg);
  } catch {
    toast(text);
  }
}

// ------------------------------------------------------------------ touch controls (phones / tablets)

function touchControlsHtml() {
  // gamepad layout: d-pad on the left thumb, action diamond on the right thumb
  return `<div class="touch">
    <div class="tpad">
      <button class="tbtn up" data-key="KeyW" aria-label="Arriba">${icon('up')}</button>
      <button class="tbtn left" data-key="KeyA" aria-label="Izquierda">${icon('left')}</button>
      <button class="tbtn right" data-key="KeyD" aria-label="Derecha">${icon('right')}</button>
      <button class="tbtn down" data-key="KeyS" aria-label="Abajo">${icon('down')}</button>
    </div>
    <div class="tact">
      <button class="tbtn perk" data-key="KeyK">HAB</button>
      <button class="tbtn shoot" data-key="KeyJ">DISP</button>
      <button class="tbtn item" data-key="Digit1">OBJ</button>
      <button class="tbtn jump" data-key="Space">SALTO</button>
    </div>
  </div>
  <div class="rotate-hint"><div class="phone"></div><b>Gira tu teléfono</b><span>Arcadia se juega en horizontal, como un mando.</span></div>`;
}

/** Phones: fullscreen + landscape lock. Must run inside a tap (user gesture). */
function goLandscape() {
  if (!TOUCH) return;
  const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
  const lock = () => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> })?.lock?.('landscape').catch(() => {});
  try {
    const p = el.requestFullscreen?.({ navigationUI: 'hide' });
    if (p) p.then(lock).catch(() => {});
    else el.webkitRequestFullscreen?.();
  } catch {
    /* iOS Safari: the rotate hint takes over */
  }
}

function bindTouch(s: Session) {
  document.querySelectorAll<HTMLElement>('.tbtn').forEach((b) => {
    const code = b.dataset.key!;
    const on = (e: Event) => { e.preventDefault(); s.input.press(code, true); b.classList.add('held'); };
    const off = (e: Event) => { e.preventDefault(); s.input.press(code, false); b.classList.remove('held'); };
    b.addEventListener('pointerdown', on);
    b.addEventListener('pointerup', off);
    b.addEventListener('pointercancel', off);
    b.addEventListener('pointerleave', off);
  });
}

// ------------------------------------------------------------------ boot

(async () => {
  const params = new URLSearchParams(location.search);
  const code = api.normalizeCode(params.get('sala') ?? '');
  // show the menu right away; sign-in finishes in the background
  renderMenu(code);
  try {
    me = { ...(await identity), name: me.name || 'Jugador', char: me.char };
  } catch (err) {
    toast(errMsg(err), true);
  }
  if (code.length === 5 && me.id) {
    toast(`Uniéndote a la sala ${code}...`);
    await join(code);
  }
})();

window.addEventListener('beforeunload', () => {
  session?.stop();
});
