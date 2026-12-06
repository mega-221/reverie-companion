import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../supabase';
import {
  emitLocalRealtime,
  notifyRealtimeChannelReleased,
  subscribeLocalRealtime,
} from './localRealtimeBus';

export type PostgresChangeSpec = {
  event: 'INSERT' | 'UPDATE' | 'DELETE' | '*';
  schema?: string;
  table: string;
  filter?: string;
  handler: (payload: Record<string, unknown>) => void;
};

type BroadcastHandler = (payload: any) => void;

type SubscriberEntry = {
  id: symbol;
  localSenderToken?: symbol;
  getBroadcastHandlers: () => Record<string, BroadcastHandler> | undefined;
  getPostgresChanges: () => PostgresChangeSpec[] | undefined;
  onSubscribed?: () => void;
};

type ManagedChannelEntry = {
  channelName: string;
  channel: RealtimeChannel;
  subscribed: boolean;
  pendingOutbound: Array<{ event: string; payload: Record<string, unknown> }>;
  subscribers: Map<symbol, SubscriberEntry>;
  registeredBroadcastEvents: Set<string>;
  registeredPgKeys: Set<string>;
  unsubLocal: (() => void) | null;
  retryTimer: number | null;
  disconnectTimer: number | null;
};

const managedChannels = new Map<string, ManagedChannelEntry>();

function clearEntryTimers(entry: ManagedChannelEntry): void {
  if (entry.retryTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(entry.retryTimer);
    entry.retryTimer = null;
  }
  if (entry.disconnectTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(entry.disconnectTimer);
    entry.disconnectTimer = null;
  }
}

function getPgSpecKey(spec: PostgresChangeSpec): string {
  return `${spec.event}|${spec.schema || 'public'}|${spec.table}|${spec.filter || ''}`;
}

function attachBroadcastListenersForSubscriber(
  entry: ManagedChannelEntry,
  handlers: Record<string, BroadcastHandler> | undefined
): void {
  if (!handlers) return;
  for (const eventName of Object.keys(handlers)) {
    if (entry.registeredBroadcastEvents.has(eventName)) continue;
    entry.registeredBroadcastEvents.add(eventName);
    entry.channel.on('broadcast', { event: eventName }, (msg) => {
      for (const sub of entry.subscribers.values()) {
        try {
          sub.getBroadcastHandlers()?.[eventName]?.(msg.payload);
        } catch {
          // isolate subscriber errors
        }
      }
    });
  }
}

function buildSupabaseChannel(entry: ManagedChannelEntry): RealtimeChannel {
  const ch = supabase.channel(entry.channelName, {
    config: { broadcast: { self: false } },
  });

  entry.channel = ch;
  entry.subscribed = false;
  entry.registeredBroadcastEvents.clear();
  entry.registeredPgKeys.clear();

  for (const sub of entry.subscribers.values()) {
    attachBroadcastListenersForSubscriber(entry, sub.getBroadcastHandlers());

    const pgSpecs = sub.getPostgresChanges();
    if (pgSpecs) {
      pgSpecs.forEach((spec, idx) => {
        const key = getPgSpecKey(spec);
        if (entry.registeredPgKeys.has(key)) return;
        entry.registeredPgKeys.add(key);

        const filterObj: Record<string, string> = {
          event: spec.event,
          schema: spec.schema || 'public',
          table: spec.table,
        };
        if (spec.filter) {
          filterObj.filter = spec.filter;
        }
        ch.on('postgres_changes', filterObj as any, (payload) => {
          for (const activeSub of entry.subscribers.values()) {
            const currentSpecs = activeSub.getPostgresChanges();
            if (!currentSpecs) continue;
            for (const s of currentSpecs) {
              if (getPgSpecKey(s) === key) {
                try {
                  s.handler(payload);
                } catch {
                  // isolate subscriber errors
                }
              }
            }
          }
          void idx;
        });
      });
    }
  }

  ch.subscribe((status) => {
    if (entry.channel !== ch) return;
    if (status === 'SUBSCRIBED') {
      entry.subscribed = true;
      const queued = entry.pendingOutbound.splice(0);
      for (const item of queued) {
        ch.send({
          type: 'broadcast',
          event: item.event,
          payload: item.payload,
        });
      }
      for (const sub of entry.subscribers.values()) {
        sub.onSubscribed?.();
      }
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
      entry.subscribed = false;
      if (
        status !== 'CLOSED' &&
        entry.subscribers.size > 0 &&
        typeof document !== 'undefined' &&
        !document.hidden &&
        entry.retryTimer === null
      ) {
        supabase.removeChannel(ch);
        entry.retryTimer = window.setTimeout(() => {
          entry.retryTimer = null;
          if (entry.subscribers.size > 0 && !document.hidden) {
            buildSupabaseChannel(entry);
          }
        }, 1500);
      }
    } else {
      entry.subscribed = false;
    }
  });

  return ch;
}

export function acquireSharedChannel(params: {
  channelName: string;
  getBroadcastHandlers: () => Record<string, BroadcastHandler> | undefined;
  getPostgresChanges?: () => PostgresChangeSpec[] | undefined;
  localSenderToken?: symbol;
  onSubscribed?: () => void;
}): {
  broadcast: (event: string, payload: Record<string, unknown>) => void;
  release: () => void;
} {
  const {
    channelName,
    getBroadcastHandlers,
    getPostgresChanges = () => undefined,
    localSenderToken,
    onSubscribed,
  } = params;

  const subId = Symbol('shared-channel-sub');
  const subRecord: SubscriberEntry = {
    id: subId,
    localSenderToken,
    getBroadcastHandlers,
    getPostgresChanges,
    onSubscribed,
  };

  let entry = managedChannels.get(channelName);
  if (!entry) {
    entry = {
      channelName,
      channel: null as unknown as RealtimeChannel,
      subscribed: false,
      pendingOutbound: [],
      subscribers: new Map([[subId, subRecord]]),
      registeredBroadcastEvents: new Set(),
      registeredPgKeys: new Set(),
      unsubLocal: null,
      retryTimer: null,
      disconnectTimer: null,
    };
    const activeEntry = entry;
    activeEntry.unsubLocal = subscribeLocalRealtime(channelName, (event, payload, senderToken) => {
      for (const sub of activeEntry.subscribers.values()) {
        if (senderToken && sub.localSenderToken === senderToken) continue;
        try {
          sub.getBroadcastHandlers()?.[event]?.(payload);
        } catch {
          // isolate subscriber errors
        }
      }
    });
    managedChannels.set(channelName, entry);
    buildSupabaseChannel(entry);
  } else {
    if (entry.disconnectTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(entry.disconnectTimer);
      entry.disconnectTimer = null;
    }
    entry.subscribers.set(subId, subRecord);

    // Check if new subscriber brings postgres_changes filters that require re-subscribe
    const newPgSpecs = getPostgresChanges() || [];
    const needsPgResubscribe = newPgSpecs.some((s) => !entry!.registeredPgKeys.has(getPgSpecKey(s)));

    if (needsPgResubscribe) {
      const oldCh = entry.channel;
      if (oldCh) {
        supabase.removeChannel(oldCh);
      }
      buildSupabaseChannel(entry);
    } else {
      attachBroadcastListenersForSubscriber(entry, getBroadcastHandlers());
      if (entry.subscribed) {
        onSubscribed?.();
      }
    }
  }

  const broadcast = (event: string, payload: Record<string, unknown>) => {
    emitLocalRealtime(channelName, event, payload, localSenderToken);
    const active = managedChannels.get(channelName);
    if (!active) {
      void sendSharedOrEphemeralBroadcast(channelName, event, payload, localSenderToken, true);
      return;
    }
    if (active.subscribed && active.channel) {
      active.channel.send({
        type: 'broadcast',
        event,
        payload,
      });
      return;
    }
    active.pendingOutbound.push({ event, payload });
    active.channel
      ?.send({
        type: 'broadcast',
        event,
        payload,
      })
      .catch(() => {});
  };

  let released = false;
  const release = () => {
    if (released) return;
    released = true;

    const current = managedChannels.get(channelName);
    if (!current) return;
    current.subscribers.delete(subId);

    if (current.subscribers.size === 0) {
      clearEntryTimers(current);
      current.unsubLocal?.();
      current.unsubLocal = null;
      const ch = current.channel;
      managedChannels.delete(channelName);
      if (ch) {
        supabase.removeChannel(ch);
        notifyRealtimeChannelReleased(channelName);
      }
      if (
        managedChannels.size === 0 &&
        supabase.getChannels().length === 0 &&
        typeof window !== 'undefined'
      ) {
        window.setTimeout(() => {
          if (managedChannels.size === 0 && supabase.getChannels().length === 0) {
            supabase.realtime.disconnect();
          }
        }, 75);
      }
    }
  };

  return { broadcast, release };
}

async function sendViaTransientSubscribe(
  channel: RealtimeChannel,
  event: string,
  payload: Record<string, unknown>
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      resolve(ok);
    };

    const timeoutId = window.setTimeout(() => finish(false), 2500);

    channel.subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        try {
          const res = await channel.send({
            type: 'broadcast',
            event,
            payload,
          });
          finish(res === 'ok');
        } catch {
          finish(false);
        }
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        finish(false);
      }
    });
  });
}

/**
 * Sends a Broadcast event over an active shared channel if present, or via REST/transient fallback
 * without tearing down any active shared subscriptions.
 */
export async function sendSharedOrEphemeralBroadcast(
  channelName: string,
  event: string,
  payload: Record<string, unknown>,
  localSenderToken?: symbol,
  skipLocalEmit = false
): Promise<void> {
  if (!channelName) return;
  if (!skipLocalEmit) {
    emitLocalRealtime(channelName, event, payload, localSenderToken);
  }

  const managed = managedChannels.get(channelName);
  if (managed?.channel) {
    try {
      const res = await managed.channel.send({ type: 'broadcast', event, payload });
      if (res === 'ok') return;
    } catch {
      // fall through
    }
    try {
      await managed.channel.httpSend(event, payload);
      return;
    } catch {
      // ignore transient network errors
    }
    return;
  }

  const topic = `realtime:${channelName}`;
  const existing = supabase.getChannels().find((c) => c.topic === topic);
  if (existing) {
    try {
      const res = await existing.send({ type: 'broadcast', event, payload });
      if (res === 'ok') return;
    } catch {
      // fall through
    }
    try {
      await existing.httpSend(event, payload);
    } catch {
      // ignore
    }
    return;
  }

  const tempChannel = supabase.channel(channelName, {
    config: { broadcast: { self: false } },
  });

  try {
    const restStatus = await tempChannel.send({
      type: 'broadcast',
      event,
      payload,
    });
    if (restStatus === 'ok') return;

    try {
      await tempChannel.httpSend(event, payload);
      return;
    } catch {
      await sendViaTransientSubscribe(tempChannel, event, payload);
    }
  } catch {
    // ignore transient network errors
  } finally {
    await supabase.removeChannel(tempChannel);
    if (managedChannels.size === 0 && supabase.getChannels().length === 0) {
      supabase.realtime.disconnect();
    }
  }
}
