import { useCallback, useEffect, useRef } from 'react';
import {
  acquireSharedChannel,
  sendSharedOrEphemeralBroadcast,
  type PostgresChangeSpec,
} from '../utils/realtimeChannelManager';

export type PostgresChangeConfig = PostgresChangeSpec;

export type UseVisibilityRealtimeOptions = {
  channelName: string | null;
  enabled?: boolean;
  broadcastHandlers?: Record<string, (payload: any) => void>;
  postgresChanges?: PostgresChangeConfig[];
  onBeforeHide?: () => void;
  onResumeFromHidden?: () => void;
};

/**
 * Sends a Broadcast event to a channel without keeping a persistent WebSocket subscription open.
 * Reuses an active managed channel in the current window when present.
 */
export async function sendEphemeralBroadcast(
  channelName: string,
  event: string,
  payload: Record<string, unknown>,
  localSenderToken?: symbol
): Promise<void> {
  return sendSharedOrEphemeralBroadcast(channelName, event, payload, localSenderToken);
}

export function useVisibilityRealtime({
  channelName,
  enabled = true,
  broadcastHandlers,
  postgresChanges,
  onBeforeHide,
  onResumeFromHidden,
}: UseVisibilityRealtimeOptions) {
  const handleRef = useRef<{
    broadcast: (event: string, payload: Record<string, unknown>) => void;
    release: () => void;
  } | null>(null);
  const wasHiddenRef = useRef(false);
  const localSenderTokenRef = useRef<symbol>(Symbol('vis-realtime'));

  const optionsRef = useRef({
    broadcastHandlers,
    postgresChanges,
    onBeforeHide,
    onResumeFromHidden,
  });

  optionsRef.current = {
    broadcastHandlers,
    postgresChanges,
    onBeforeHide,
    onResumeFromHidden,
  };

  useEffect(() => {
    if (!enabled || !channelName) {
      handleRef.current?.release();
      handleRef.current = null;
      return;
    }

    const acquire = () => {
      if (handleRef.current) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      handleRef.current = acquireSharedChannel({
        channelName,
        localSenderToken: localSenderTokenRef.current,
        getBroadcastHandlers: () => optionsRef.current.broadcastHandlers,
        getPostgresChanges: () => optionsRef.current.postgresChanges,
      });
    };

    const release = () => {
      if (!handleRef.current) return;
      handleRef.current.release();
      handleRef.current = null;
    };

    wasHiddenRef.current = typeof document !== 'undefined' ? document.hidden : false;
    if (!wasHiddenRef.current) {
      acquire();
    }

    const handleVisibilityChange = () => {
      if (document.hidden) {
        wasHiddenRef.current = true;
        optionsRef.current.onBeforeHide?.();
        release();
      } else {
        const resumed = wasHiddenRef.current;
        wasHiddenRef.current = false;
        acquire();
        if (resumed) {
          optionsRef.current.onResumeFromHidden?.();
        }
      }
    };

    const handlePageHide = () => {
      optionsRef.current.onBeforeHide?.();
      release();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      optionsRef.current.onBeforeHide?.();
      release();
    };
  }, [channelName, enabled]);

  const broadcast = useCallback(
    (event: string, payload: Record<string, unknown>) => {
      if (handleRef.current) {
        handleRef.current.broadcast(event, payload);
        return;
      }
      if (channelName) {
        void sendSharedOrEphemeralBroadcast(
          channelName,
          event,
          payload,
          localSenderTokenRef.current
        );
      }
    },
    [channelName]
  );

  return { broadcast };
}
