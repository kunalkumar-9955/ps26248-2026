import type { SimEvent } from '@ps26248/schema';
import { createHash } from 'crypto';

/**
 * Event Store — immutable event log.
 * State is reproducible from: initial state + event log.
 * 
 * Events are NEVER mutated after appending.
 * This is the foundation for deterministic replay.
 */
export class EventStore {
  private readonly events: SimEvent[] = [];

  append(event: SimEvent): void {
    // Freeze the event to prevent mutation
    Object.freeze(event);
    this.events.push(event);
  }

  getAll(): readonly SimEvent[] {
    return this.events;
  }

  getRange(fromTick: number, toTick: number): SimEvent[] {
    return this.events.filter((e) => e.tick >= fromTick && e.tick <= toTick);
  }

  getByType(type: string): SimEvent[] {
    return this.events.filter((e) => e.type === type);
  }

  getLatestTick(): number {
    return this.events.length > 0
      ? Math.max(...this.events.map((e) => e.tick))
      : 0;
  }

  count(): number {
    return this.events.length;
  }

  /**
   * Compute a deterministic SHA-256 hash of the entire event log.
   * Same seed + same inputs → same hash.
   */
  computeHash(): string {
    const serialized = JSON.stringify(
      this.events.map((e) => ({
        type: e.type,
        tick: e.tick,
        actorId: e.actorId,
        targetId: e.targetId,
        payload: e.payload,
      })),
    );
    return createHash('sha256').update(serialized).digest('hex');
  }

  /**
   * Export all events for persistence/replay.
   */
  export(): SimEvent[] {
    return [...this.events];
  }

  /**
   * Import events for replay.
   */
  static fromEvents(events: SimEvent[]): EventStore {
    const store = new EventStore();
    for (const event of events) {
      store.append(event);
    }
    return store;
  }
}
