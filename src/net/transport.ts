// Real-time transport for a match. Online it is a Supabase Realtime channel
// (Broadcast for game traffic + Presence for who is connected). Offline it
// falls back to BroadcastChannel so several browser tabs can play together.

import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './supabase';

export interface PeerMeta {
  id: string;
  name: string;
  char: string;
  joinedAt: number;
}

type Handler = (payload: any, from: string) => void;

export interface Transport {
  readonly kind: 'supabase' | 'local';
  status: 'connecting' | 'online' | 'reconnecting';
  connect(): Promise<void>;
  send(event: string, payload: unknown): void;
  on(event: string, cb: Handler): void;
  onPeers(cb: (peers: PeerMeta[]) => void): void;
  onStatus(cb: (s: Transport['status']) => void): void;
  updateMe(meta: Partial<PeerMeta>): void;
  close(): void;
}

abstract class Base {
  protected handlers = new Map<string, Handler[]>();
  protected peerCb: (p: PeerMeta[]) => void = () => {};
  protected statusCb: (s: Transport['status']) => void = () => {};
  status: Transport['status'] = 'connecting';
  on(event: string, cb: Handler) {
    const l = this.handlers.get(event) ?? [];
    l.push(cb);
    this.handlers.set(event, l);
  }
  onPeers(cb: (p: PeerMeta[]) => void) {
    this.peerCb = cb;
  }
  onStatus(cb: (s: Transport['status']) => void) {
    this.statusCb = cb;
  }
  protected setStatus(s: Transport['status']) {
    this.status = s;
    this.statusCb(s);
  }
  protected emit(event: string, payload: unknown, from: string) {
    for (const h of this.handlers.get(event) ?? []) {
      try {
        h(payload, from);
      } catch (e) {
        console.error('[transport] handler failed', event, e);
      }
    }
  }
}

// ------------------------------------------------------------------ Supabase

export class SupabaseTransport extends Base implements Transport {
  readonly kind = 'supabase' as const;
  private ch: RealtimeChannel | null = null;
  private usePrivate = true;
  private closed = false;
  private retry = 0;

  constructor(private code: string, private me: PeerMeta) {
    super();
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (err?: unknown) => {
        if (settled) return;
        settled = true;
        if (err) reject(err);
        else resolve();
      };
      this.open(done);
      setTimeout(() => done(new Error('Tiempo de conexión agotado')), 12000);
    });
  }

  private open(done?: (err?: unknown) => void) {
    if (!supabase || this.closed) return;
    if (this.ch) supabase.removeChannel(this.ch);
    // Private channel: Realtime Authorization (RLS on realtime.messages) only
    // lets members of the room send or receive on this topic.
    const ch = supabase.channel(`room:${this.code}`, {
      config: { private: this.usePrivate, broadcast: { self: false, ack: false }, presence: { key: this.me.id } },
    });
    this.ch = ch;
    ch.on('broadcast', { event: '*' }, ({ event, payload }) => {
      const { _from, d } = (payload ?? {}) as { _from?: string; d?: unknown };
      this.emit(event, d, _from ?? '');
    });
    ch.on('presence', { event: 'sync' }, () => {
      const state = ch.presenceState<PeerMeta>();
      const peers: PeerMeta[] = [];
      for (const key of Object.keys(state)) {
        const m = state[key][0];
        if (m) peers.push({ id: key, name: m.name, char: m.char, joinedAt: m.joinedAt });
      }
      this.peerCb(peers);
    });
    ch.subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        this.retry = 0;
        await ch.track({ name: this.me.name, char: this.me.char, joinedAt: this.me.joinedAt });
        this.setStatus('online');
        done?.();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        if (this.closed) return;
        if (status === 'CHANNEL_ERROR' && this.usePrivate && this.retry === 0) {
          // project without Realtime Authorization policies: use a public channel
          console.warn('[transport] private channel refused, retrying as public');
          this.usePrivate = false;
        }
        this.setStatus('reconnecting');
        this.retry++;
        const wait = Math.min(5000, 300 * 2 ** Math.min(this.retry, 4));
        setTimeout(() => this.open(done), wait);
      }
    });
  }

  send(event: string, payload: unknown) {
    if (!this.ch || this.status !== 'online') return;
    void this.ch.send({ type: 'broadcast', event, payload: { _from: this.me.id, d: payload } });
  }

  updateMe(meta: Partial<PeerMeta>) {
    Object.assign(this.me, meta);
    if (this.ch && this.status === 'online') void this.ch.track({ name: this.me.name, char: this.me.char, joinedAt: this.me.joinedAt });
  }

  close() {
    this.closed = true;
    if (this.ch && supabase) {
      void this.ch.untrack();
      void supabase.removeChannel(this.ch);
    }
    this.ch = null;
  }
}

// ------------------------------------------------------------------ Local (offline)

export class LocalTransport extends Base implements Transport {
  readonly kind = 'local' as const;
  private bc: BroadcastChannel;
  private peers = new Map<string, PeerMeta & { seen: number }>();
  private timer = 0;

  constructor(code: string, private me: PeerMeta) {
    super();
    this.bc = new BroadcastChannel(`arcadia:${code}`);
    this.bc.onmessage = (e) => {
      const { from, ev, d } = e.data ?? {};
      if (!from || from === this.me.id) return;
      if (ev === '__hb') {
        const known = this.peers.has(from);
        this.peers.set(from, { ...(d as PeerMeta), seen: performance.now() });
        if (!known) {
          this.heartbeat();
          this.publishPeers();
        }
        return;
      }
      if (ev === '__bye') {
        this.peers.delete(from);
        this.publishPeers();
        return;
      }
      this.emit(ev, d, from);
    };
  }

  async connect() {
    this.peers.set(this.me.id, { ...this.me, seen: Infinity });
    this.heartbeat();
    this.timer = window.setInterval(() => {
      this.heartbeat();
      const now = performance.now();
      let changed = false;
      for (const [id, p] of this.peers) if (now - p.seen > 9000) { this.peers.delete(id); changed = true; }
      if (changed) this.publishPeers();
    }, 1000);
    this.setStatus('online');
    this.publishPeers();
  }

  private heartbeat() {
    this.bc.postMessage({ from: this.me.id, ev: '__hb', d: this.me });
  }

  private publishPeers() {
    this.peerCb([...this.peers.values()].map(({ seen: _s, ...m }) => m));
  }

  send(event: string, payload: unknown) {
    this.bc.postMessage({ from: this.me.id, ev: event, d: payload });
  }

  updateMe(meta: Partial<PeerMeta>) {
    Object.assign(this.me, meta);
    this.peers.set(this.me.id, { ...this.me, seen: Infinity });
    this.heartbeat();
    this.publishPeers();
  }

  close() {
    clearInterval(this.timer);
    this.bc.postMessage({ from: this.me.id, ev: '__bye' });
    this.bc.close();
  }
}

export function makeTransport(code: string, me: PeerMeta): Transport {
  return supabase ? new SupabaseTransport(code, me) : new LocalTransport(code, me);
}
