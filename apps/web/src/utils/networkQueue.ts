export type QueuedActionKind = 'DECISION' | 'MESSAGE' | 'DIAGNOSIS';

export type QueuedActionStatus =
  | 'QUEUED_LOCAL'
  | 'SUBMITTING'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'FAILED';

export interface QueuedActionItem {
  id: string; // stable clientEventId used for server-side idempotency
  kind: QueuedActionKind;
  sessionId: string;
  userId: string;
  role: string;
  endpoint: string;
  method: 'POST';
  payload: Record<string, any>;
  summary: string;
  createdAt: string;
  expiresAt: number; // epoch ms; stale items beyond TTL are marked FAILED rather than auto-sent
  attempts: number;
  status: QueuedActionStatus;
  errorMessage?: string;
}

export const ACTION_QUEUE_TTL_MS = 10 * 60 * 1000; // 10 minutes max auto-replay window
export const MAX_ACTION_QUEUE_ITEMS = 50;

export function createClientActionId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function loadPersistedQueue(userId?: string | null): QueuedActionItem[] {
  if (!userId || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(`ps26248_action_queue_${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, MAX_ACTION_QUEUE_ITEMS);
  } catch {
    return [];
  }
}

export function savePersistedQueue(userId: string | null | undefined, items: QueuedActionItem[]): void {
  if (!userId || typeof localStorage === 'undefined') return;
  try {
    const retained = items
      .filter((i) => i.status !== 'ACCEPTED')
      .slice(0, MAX_ACTION_QUEUE_ITEMS);
    localStorage.setItem(`ps26248_action_queue_${userId}`, JSON.stringify(retained));
  } catch {
    // Ignore storage quota errors silently
  }
}

export function clearPersistedQueue(userId: string | null | undefined): void {
  if (!userId || typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(`ps26248_action_queue_${userId}`);
  } catch {}
}

export function buildQueuedAction(params: {
  id?: string;
  kind: QueuedActionKind;
  sessionId: string;
  userId: string;
  role: string;
  endpoint: string;
  payload: Record<string, any>;
  summary: string;
  nowMs?: number;
  ttlMs?: number;
}): QueuedActionItem {
  const now = params.nowMs ?? Date.now();
  const id = params.id || createClientActionId(params.kind.toLowerCase());
  return {
    id,
    kind: params.kind,
    sessionId: params.sessionId,
    userId: params.userId,
    role: params.role,
    endpoint: params.endpoint,
    method: 'POST',
    payload: { ...params.payload, clientEventId: id },
    summary: params.summary,
    createdAt: new Date(now).toISOString(),
    expiresAt: now + (params.ttlMs ?? ACTION_QUEUE_TTL_MS),
    attempts: 0,
    status: 'QUEUED_LOCAL',
  };
}

/**
 * Flush queued actions against the server API. Expired items are transitioned safely
 * to FAILED rather than silently auto-executed. Server 4xx rejections mark REJECTED
 * without further retries so unauthorized or stale actions never loop.
 */
export async function flushActionQueue(
  queue: QueuedActionItem[],
  authFetch: (url: string, options?: RequestInit) => Promise<Response>,
  activeSessionId: string | null,
  currentUserId: string | null | undefined,
  onSuccessRefresh?: () => Promise<void>
): Promise<{
  updatedQueue: QueuedActionItem[];
  acceptedCount: number;
  rejectedCount: number;
  expiredCount: number;
}> {
  const now = Date.now();
  const nextQueue: QueuedActionItem[] = [];
  let acceptedCount = 0;
  let rejectedCount = 0;
  let expiredCount = 0;

  for (const item of queue) {
    if (item.status === 'ACCEPTED') continue;

    // Never replay actions belonging to a different user or expired beyond TTL
    if (currentUserId && item.userId !== currentUserId) continue;

    if (item.status === 'QUEUED_LOCAL' && now > item.expiresAt) {
      expiredCount++;
      nextQueue.push({
        ...item,
        status: 'FAILED',
        errorMessage: 'Action expired locally while disconnected; review current state and resubmit manually.',
      });
      continue;
    }

    if (item.status !== 'QUEUED_LOCAL' || (activeSessionId && item.sessionId !== activeSessionId)) {
      nextQueue.push(item);
      continue;
    }

    try {
      const res = await authFetch(item.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Idempotency-Key': item.id,
        },
        body: JSON.stringify(item.payload),
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok && !data?.error) {
        acceptedCount++;
        // Do not keep ACCEPTED items in pending queue
      } else if (res.status >= 400 && res.status < 500) {
        rejectedCount++;
        nextQueue.push({
          ...item,
          attempts: item.attempts + 1,
          status: 'REJECTED',
          errorMessage: data?.error || `Server rejected action (HTTP ${res.status})`,
        });
      } else {
        // Server 5xx — keep queued for retry up to 3 attempts
        const attempts = item.attempts + 1;
        nextQueue.push({
          ...item,
          attempts,
          status: attempts >= 3 ? 'FAILED' : 'QUEUED_LOCAL',
          errorMessage: data?.error || `Server unavailable (HTTP ${res.status})`,
        });
      }
    } catch (err: any) {
      const attempts = item.attempts + 1;
      nextQueue.push({
        ...item,
        attempts,
        status: attempts >= 5 ? 'FAILED' : 'QUEUED_LOCAL',
        errorMessage: err?.message || 'Network unreachable during flush',
      });
    }
  }

  if (acceptedCount > 0 && onSuccessRefresh) {
    try {
      await onSuccessRefresh();
    } catch {}
  }

  return { updatedQueue: nextQueue, acceptedCount, rejectedCount, expiredCount };
}
