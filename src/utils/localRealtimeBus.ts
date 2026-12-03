type LocalRealtimeListener = (
  event: string,
  payload: unknown,
  senderToken?: symbol
) => void;

type ChannelReleaseListener = (channelName: string) => void;

const channelListeners = new Map<string, Set<LocalRealtimeListener>>();
const releaseListeners = new Set<ChannelReleaseListener>();

export function emitLocalRealtime(
  channelName: string,
  event: string,
  payload: unknown,
  senderToken?: symbol
): void {
  if (!channelName) return;
  const set = channelListeners.get(channelName);
  if (!set || set.size === 0) return;
  for (const listener of Array.from(set)) {
    try {
      listener(event, payload, senderToken);
    } catch {
      // ignore subscriber errors
    }
  }
}

export function subscribeLocalRealtime(
  channelName: string,
  listener: LocalRealtimeListener
): () => void {
  if (!channelName) return () => {};
  let set = channelListeners.get(channelName);
  if (!set) {
    set = new Set();
    channelListeners.set(channelName, set);
  }
  set.add(listener);
  return () => {
    const current = channelListeners.get(channelName);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      channelListeners.delete(channelName);
    }
  };
}

export function notifyRealtimeChannelReleased(channelName: string): void {
  if (!channelName) return;
  for (const listener of Array.from(releaseListeners)) {
    try {
      listener(channelName);
    } catch {
      // ignore
    }
  }
}

export function subscribeRealtimeChannelReleased(
  listener: ChannelReleaseListener
): () => void {
  releaseListeners.add(listener);
  return () => {
    releaseListeners.delete(listener);
  };
}
