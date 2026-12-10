import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY) as string | undefined;

/** null when the game runs in offline "local" mode (no Supabase configured). */
export const supabase: SupabaseClient | null =
  url && key
    ? createClient(url, key, {
        // per-tab session: two tabs in the same browser are two different players
        auth: { persistSession: true, autoRefreshToken: true, storage: sessionStorage, storageKey: 'arcadia-auth' },
        realtime: { params: { eventsPerSecond: 40 } },
      })
    : null;

export const ONLINE = supabase !== null;

export interface Me {
  id: string;
  name: string;
  char: string;
}

const LS = 'arcadia:me';

function loadLocal(): Partial<Me> {
  try {
    return JSON.parse(localStorage.getItem(LS) ?? '{}');
  } catch {
    return {};
  }
}

export function saveMe(me: Me) {
  try {
    localStorage.setItem(LS, JSON.stringify(me));
  } catch {
    /* private mode: fine */
  }
}

/**
 * Supabase Anonymous Sign-In gives every player a real auth.uid() with zero
 * friction, so RLS policies and Realtime authorization work for everyone.
 */
export async function ensureIdentity(): Promise<Me> {
  const local = loadLocal();
  const name = local.name || randomName();
  const char = local.char || 'brasa';
  if (!supabase) {
    // offline: unique per tab so several tabs can play together
    const id = sessionStorage.getItem('arcadia:tab') || crypto.randomUUID();
    sessionStorage.setItem('arcadia:tab', id);
    return { id, name, char };
  }
  const { data } = await supabase.auth.getSession();
  let user = data.session?.user;
  if (!user) {
    const { data: signed, error } = await supabase.auth.signInAnonymously({ options: { data: { name } } });
    if (error) throw error;
    user = signed.user!;
  }
  const me = { id: user.id, name, char };
  await supabase.from('profiles').upsert({ id: me.id, nickname: name, character: char }, { onConflict: 'id' });
  return me;
}

export async function updateProfile(me: Me) {
  saveMe(me);
  if (supabase) await supabase.from('profiles').upsert({ id: me.id, nickname: me.name, character: me.char }, { onConflict: 'id' });
}

const A = ['Pato', 'Rayo', 'Fideo', 'Chispa', 'Nube', 'Tornillo', 'Mango', 'Pixel', 'Zorro', 'Taco'];
const B = ['Feroz', 'Turbo', 'Dorado', 'Loco', 'Veloz', 'Sereno', 'Épico', 'Mágico', 'Torpe', 'Nocturno'];
export function randomName() {
  return `${A[Math.floor(Math.random() * A.length)]} ${B[Math.floor(Math.random() * B.length)]}`;
}
