import type { SimEvent } from '@ps26248/schema';
import { createHash } from 'crypto';

/**
 * Bounded Event Store — immutable rolling in-memory ring backed by persistent SQLite sim_events.
 * Keeps long-running simulation sessions O(1)-bounded in RAM while preserving exact hash determinism.
 */
export class EventStore {
  private readonly events: SimEvent[] = [];
  private readonly maxInMemoryEvents: number;
  private totalCount = 0;
  private latestTick = 0;
  private evictedChainHash = '0'.repeat(64);

  constructor(maxInMemoryEvents = 2000) {
    this.maxInMemoryEvents = Math.max(100, maxInMemoryEvents);
  }

  append(event: SimEvent): void {
    Object.freeze(event);
    this.events.push(event);
    this.totalCount++;
    if (event.tick > this.latestTick) {
      this.latestTick = event.tick;
    }

    if (this.events.length > this.maxInMemoryEvents) {
      const evicted = this.events.shift()!;
      this.evictedChainHash = createHash('sha256')
        .update(this.evictedChainHash)
        .update(JSON.stringify({ type: evicted.type, tick: evicted.tick, actorId: evicted.actorId, targetId: evicted.targetId }))
        .digest('hex');
    }
  }

  getAll(): readonly SimEvent[] {
    return this.events;
  }

  getRecent(limit = 50): SimEvent[] {
    return this.events.slice(-Math.max(1, limit));
  }

  getRange(fromTick: number, toTick: number): SimEvent[] {
    return this.events.filter((e) => e.tick >= fromTick && e.tick <= toTick);
  }

  getByType(type: string): SimEvent[] {
    return this.events.filter((e) => e.type === type);
  }

  getLatestTick(): number {
    return this.latestTick;
  }

  count(): number {
    return this.events.length;
  }

  totalAppendedCount(): number {
    return this.totalCount;
  }

  /**
   * Compute a deterministic SHA-256 hash of retained events chained with any evicted prefix digest.
   * Same seed + same inputs -> identical deterministic digest.
   */
  computeHash(): string {
    const serialized = JSON.stringify(
      this.events.map((e) => ({
        type: e.type,
        tick: e.tick,
        actorId: e.actorId,
        targetId: e.targetId,
        payload: e.payload,
      }))
    );
    const hasEvictions = this.totalCount > this.events.length;
    return hasEvictions
      ? createHash('sha256').update(this.evictedChainHash).update(serialized).digest('hex')
      : createHash('sha256').update(serialized).digest('hex');
  }

  export(): SimEvent[] {
    return [...this.events];
  }

  static fromEvents(events: SimEvent[], maxInMemoryEvents = 2000): EventStore {
    const store = new EventStore(maxInMemoryEvents);
    for (const event of events) {
      store.append(event);
    }
    return store;
  }
}
