// Everything that touches Supabase Postgres / Edge Functions / Storage.
// Every call has an offline fallback so a match never blocks on the network.

import {
  interpretLocally,
  RIDICULOUS_IDEAS,
  sanitizeSpec,
  type ModRecord,
} from '../../supabase/functions/_shared/mods';
import { supabase, type Me } from './supabase';

export interface RoomInfo {
  roomId: string; // uuid online, = code offline
  code: string;
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const randomCode = () =>
  Array.from({ length: 5 }, () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]).join('');

export const normalizeCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);

export class RoomError extends Error {
  constructor(public code: 'ROOM_NOT_FOUND' | 'ROOM_FULL' | 'NETWORK', msg: string) {
    super(msg);
  }
}

function mapRpcError(message: string): RoomError {
  if (message.includes('ROOM_FULL')) return new RoomError('ROOM_FULL', 'La sala ya tiene 4 jugadores.');
  if (message.includes('ROOM_NOT_FOUND')) return new RoomError('ROOM_NOT_FOUND', 'No existe una sala con ese código.');
  return new RoomError('NETWORK', message);
}

export async function createRoom(me: Me, map: string): Promise<RoomInfo> {
  if (!supabase) {
    const code = randomCode();
    return { roomId: code, code };
  }
  const { data, error } = await supabase.rpc('create_room', { p_nickname: me.name, p_character: me.char, p_map: map });
  if (error) throw mapRpcError(error.message);
  const row = Array.isArray(data) ? data[0] : data;
  return { roomId: row.room_id, code: row.code };
}

export async function joinRoom(code: string, me: Me): Promise<RoomInfo> {
  code = normalizeCode(code);
  if (!supabase) return { roomId: code, code };
  const { data, error } = await supabase.rpc('join_room', { p_code: code, p_nickname: me.name, p_character: me.char });
  if (error) throw mapRpcError(error.message);
  const row = Array.isArray(data) ? data[0] : data;
  return { roomId: row.room_id, code: row.code };
}

export async function leaveRoom(room: RoomInfo) {
  if (!supabase) return;
  await supabase.rpc('leave_room', { p_room_id: room.roomId });
}

export async function updateRoom(room: RoomInfo, patch: { map?: string; status?: 'lobby' | 'playing' }) {
  if (!supabase) return;
  await supabase.rpc('update_room', { p_room_id: room.roomId, p_map: patch.map ?? null, p_status: patch.status ?? null });
}

export async function setMyCharacter(room: RoomInfo, char: string, name: string) {
  if (!supabase) return;
  await supabase.from('room_players').update({ character: char, nickname: name }).eq('room_id', room.roomId).eq('user_id', (await supabase.auth.getUser()).data.user?.id ?? '');
}

/** Host keeps room_players in sync with Realtime Presence (frees seats of closed tabs). */
export async function syncPresence(room: RoomInfo, userIds: string[]) {
  if (!supabase) return;
  const { error } = await supabase.rpc('sync_room_players', { p_room_id: room.roomId, p_user_ids: userIds });
  if (error) console.warn('[api] syncPresence', error.message);
}

// ------------------------------------------------------------------ open rooms

export interface OpenRoom {
  code: string;
  map: string;
  players: number;
  host: string;
}

export async function listOpenRooms(): Promise<OpenRoom[]> {
  if (!supabase) return [];
  const { data } = await supabase.rpc('list_open_rooms');
  return (data ?? []).map((r: any) => ({ code: r.code, map: r.map, players: r.players, host: r.host_name }));
}

/** Live lobby list via Postgres Changes on rooms (player_count is kept by a trigger). */
export function watchOpenRooms(cb: () => void): () => void {
  if (!supabase) return () => {};
  const ch = supabase
    .channel('open-rooms')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms' }, cb)
    .subscribe();
  return () => void supabase!.removeChannel(ch);
}

// ------------------------------------------------------------------ mods

export function rowToMod(r: any): ModRecord {
  return {
    id: r.id,
    prompt: r.prompt,
    author: r.author_name ?? 'Anónimo',
    source: r.source === 'ai' ? 'ai' : 'fallback',
    spec: sanitizeSpec(r.spec),
    createdAt: Date.parse(r.created_at) || Date.now(),
  };
}

export async function loadMods(room: RoomInfo): Promise<ModRecord[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('mods')
    .select('*')
    .eq('room_id', room.roomId)
    .order('created_at', { ascending: true })
    .limit(200);
  if (error) {
    console.warn('[api] loadMods', error.message);
    return [];
  }
  return (data ?? []).map(rowToMod);
}

/** Postgres Changes: every peer hears about new mods straight from the database. */
export function watchMods(room: RoomInfo, cb: (m: ModRecord) => void): () => void {
  if (!supabase) return () => {};
  const ch = supabase
    .channel(`mods:${room.roomId}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'mods', filter: `room_id=eq.${room.roomId}` }, (p) =>
      cb(rowToMod(p.new)),
    )
    .subscribe();
  return () => void supabase!.removeChannel(ch);
}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t = 0;
  try {
    return await Promise.race([p, new Promise<T>((_, rej) => (t = window.setTimeout(() => rej(new Error('timeout')), ms)))]);
  } finally {
    clearTimeout(t);
  }
}

/**
 * Turn a player's idea into a live mod. Order of attempts:
 * 1) Edge Function `arena-ai` (Claude interprets + inserts the row)
 * 2) local keyword interpreter + direct insert (RLS: members only)
 * 3) local only (the caller broadcasts it over Realtime)
 */
export async function proposeMod(room: RoomInfo, prompt: string, me: Me): Promise<ModRecord> {
  prompt = prompt.trim().slice(0, 200);
  if (supabase) {
    try {
      const { data, error } = await withTimeout(
        supabase.functions.invoke('arena-ai', { body: { action: 'interpret', roomId: room.roomId, prompt, author: me.name } }),
        14000,
      );
      if (error) throw error;
      if (data?.mod) return rowToMod(data.mod);
      throw new Error('empty');
    } catch (e) {
      console.warn('[api] arena-ai failed, using local interpreter', e);
    }
    const spec = interpretLocally(prompt);
    try {
      const { data, error } = await supabase
        .from('mods')
        .insert({ room_id: room.roomId, author_id: me.id, author_name: me.name, prompt, spec, source: 'fallback' })
        .select()
        .single();
      if (!error && data) return rowToMod(data);
    } catch {
      /* fall through */
    }
  }
  return { id: crypto.randomUUID(), prompt, author: me.name, source: 'fallback', spec: interpretLocally(prompt), createdAt: Date.now() };
}

export async function suggestIdea(room: RoomInfo, recent: string[]): Promise<string> {
  const local = () => RIDICULOUS_IDEAS[Math.floor(Math.random() * RIDICULOUS_IDEAS.length)];
  if (!supabase) return local();
  try {
    const { data, error } = await withTimeout(
      supabase.functions.invoke('arena-ai', { body: { action: 'suggest', roomId: room.roomId, recent } }),
      10000,
    );
    if (error || !data?.idea) throw error ?? new Error('empty');
    return String(data.idea).slice(0, 200);
  } catch {
    return local();
  }
}

// ------------------------------------------------------------------ results + storage

export interface ResultInput {
  map: string;
  winnerId: string | null;
  winnerName: string;
  scores: { id: string; name: string; char: string; score: number; bot: boolean; stats?: import('../game/world').Stats }[];
  modsCount: number;
  rounds: number;
  screenshot?: Blob | null;
}

export async function saveResult(room: RoomInfo, r: ResultInput): Promise<void> {
  if (!supabase) return;
  let path: string | null = null;
  if (r.screenshot) {
    path = `${room.roomId}/${Date.now()}.png`;
    const { error } = await supabase.storage.from('highlights').upload(path, r.screenshot, { contentType: 'image/png', upsert: false });
    if (error) {
      console.warn('[api] screenshot upload', error.message);
      path = null;
    }
  }
  const winnerIsHuman = r.winnerId && !r.winnerId.startsWith('bot-');
  const { data: match } = await supabase.from('match_results').insert({
    room_id: room.roomId,
    map: r.map,
    winner_id: winnerIsHuman ? r.winnerId : null,
    winner_name: r.winnerName,
    scores: r.scores,
    mods_count: r.modsCount,
    rounds: r.rounds,
    screenshot_path: path,
  }).select('id').single();
  if (!match) return;
  // one row per human player: feeds the profile totals and the leaderboard
  const rows = r.scores
    .filter((p) => !p.bot && !p.id.startsWith('bot-'))
    .map((p) => ({
      match_id: match.id,
      room_id: room.roomId,
      user_id: p.id,
      nickname: p.name,
      character: p.char,
      score: p.score,
      won: p.id === r.winnerId,
      damage: p.stats?.dmg ?? 0,
      kills: p.stats?.kills ?? 0,
      deaths: p.stats?.deaths ?? 0,
      items: p.stats?.items ?? 0,
      coins: p.stats?.coins ?? 0,
      threats: p.stats?.threats ?? 0,
      identified: p.stats?.identified ?? 0,
      patched: p.stats?.patched ?? 0,
      chests: p.stats?.chests ?? 0,
    }));
  if (rows.length) {
    const { error } = await supabase.from('match_players').insert(rows);
    if (error) console.warn('[api] match_players', error.message);
  }
}

export interface LeaderRow {
  name: string;
  char: string;
  wins: number;
  losses: number;
  kills: number;
  damage: number;
  threats: number;
  items: number;
}

export async function leaderboard(): Promise<LeaderRow[]> {
  if (!supabase) return [];
  const { data } = await supabase.from('leaderboard').select('*').limit(8);
  return (data ?? []).map((r: any) => ({
    name: r.nickname, char: r.character, wins: r.wins, losses: r.losses, kills: r.kills, damage: r.damage, threats: r.threats, items: r.items,
  }));
}

export async function liveCounts(): Promise<{ open: number; matches: number; players: number }> {
  if (!supabase) return { open: 0, matches: 0, players: 0 };
  const [o, m, p] = await Promise.all([
    supabase.rpc('list_open_rooms'),
    supabase.from('match_results').select('id', { count: 'exact', head: true }),
    supabase.from('profiles').select('id', { count: 'exact', head: true }),
  ]);
  return { open: o.data?.length ?? 0, matches: m.count ?? 0, players: p.count ?? 0 };
}

export interface Highlight {
  url: string;
  winner: string;
  map: string;
  mods: number;
}

export async function recentHighlights(): Promise<Highlight[]> {
  if (!supabase) return [];
  const { data } = await supabase
    .from('match_results')
    .select('winner_name, map, mods_count, screenshot_path')
    .not('screenshot_path', 'is', null)
    .order('created_at', { ascending: false })
    .limit(6);
  return (data ?? []).map((r: any) => ({
    url: supabase!.storage.from('highlights').getPublicUrl(r.screenshot_path).data.publicUrl,
    winner: r.winner_name,
    map: r.map,
    mods: r.mods_count,
  }));
}
