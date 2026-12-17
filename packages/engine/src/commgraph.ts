import type {
  CommLink,
  CommNode,
  Message,
  DegradationProfile,
  GridPosition,
} from '@ps26248/schema';
import type { NetStatus, PaceTier } from '@ps26248/schema';
import { SeededRNG } from './rng.js';
import { TerrainGrid } from './terrain.js';

/** Represents the current state of the communication graph */
export interface CommGraphState {
  nodes: Map<string, CommNode>;
  links: Map<string, CommLink>;
  jammingMap: Map<string, number>; // nodeId -> jamming level
}

/**
 * Communication Graph Engine
 * Models the communication network as a graph.
 * Pure TypeScript, deterministic.
 */
export class CommGraph {
  private state: CommGraphState;

  constructor(
    nodes: CommNode[],
    links: CommLink[],
    private readonly terrain: TerrainGrid,
    private readonly rng: SeededRNG,
  ) {
    this.state = {
      nodes: new Map(nodes.map((n) => [n.id, n])),
      links: new Map(links.map((l) => [l.id, l])),
      jammingMap: new Map(),
    };
  }

  getNode(id: string): CommNode | undefined {
    return this.state.nodes.get(id);
  }

  getLink(id: string): CommLink | undefined {
    return this.state.links.get(id);
  }

  getAllNodes(): CommNode[] {
    return Array.from(this.state.nodes.values());
  }

  getAllLinks(): CommLink[] {
    return Array.from(this.state.links.values());
  }

  /** Find all links connecting two nodes */
  getLinksBetween(nodeAId: string, nodeBId: string): CommLink[] {
    return Array.from(this.state.links.values()).filter(
      (l) =>
        (l.fromNodeId === nodeAId && l.toNodeId === nodeBId) ||
        (l.fromNodeId === nodeBId && l.toNodeId === nodeAId),
    );
  }

  /** Get all links for a PACE tier */
  getLinksForPace(tier: PaceTier): CommLink[] {
    return Array.from(this.state.links.values()).filter((l) => l.paceTier === tier);
  }

  /** Get effective net status for a link considering all degradation factors */
  getLinkStatus(linkId: string): NetStatus {
    const link = this.state.links.get(linkId);
    if (!link) return 'DOWN';
    if (link.jammingLevel > 0.8 || link.cyberCompromised && link.jammingLevel > 0.3) return 'DOWN';
    if (link.jammingLevel > 0.3 || link.cyberCompromised || link.terrainMasking > 0.7) return 'DEGRADED';
    if (link.reliability < 0.3) return 'DEGRADED';
    return link.status;
  }

  /** Apply jamming effect to a specific area (center + radius in grid units) */
  applyAreaJamming(
    center: GridPosition,
    radiusGridUnits: number,
    jammingLevel: number,
    currentTick: number,
  ): string[] {
    const affectedLinks: string[] = [];
    for (const [id, link] of this.state.links) {
      const fromNode = this.state.nodes.get(link.fromNodeId);
      const toNode = this.state.nodes.get(link.toNodeId);
      if (!fromNode || !toNode) continue;

      const distFrom = TerrainGrid.distance(fromNode.position, center);
      const distTo = TerrainGrid.distance(toNode.position, center);

      if (distFrom <= radiusGridUnits || distTo <= radiusGridUnits) {
        // Update link jamming level
        this.state.links.set(id, {
          ...link,
          jammingLevel: Math.min(1, link.jammingLevel + jammingLevel),
        });
        affectedLinks.push(id);
      }
    }
    return affectedLinks;
  }

  /** Apply cyber compromise to a node */
  applyNodeCyberCompromise(nodeId: string): void {
    // Find all links connected to this node and mark them
    for (const [id, link] of this.state.links) {
      if (link.fromNodeId === nodeId || link.toNodeId === nodeId) {
        this.state.links.set(id, { ...link, cyberCompromised: true, status: 'DEGRADED' });
      }
    }
  }

  /** Apply jamming/outage directly to a specific link */
  applyLinkDegradation(linkId: string, jammingLevel: number, status?: NetStatus): boolean {
    const link = this.state.links.get(linkId);
    if (!link) return false;
    const nextJamming = Math.min(1, Math.max(0, Math.max(link.jammingLevel, jammingLevel)));
    const nextStatus: NetStatus = status ?? (nextJamming >= 0.8 ? 'DOWN' : nextJamming >= 0.3 ? 'DEGRADED' : link.status);
    this.state.links.set(linkId, {
      ...link,
      jammingLevel: nextJamming,
      status: nextStatus,
    });
    return true;
  }

  /** Apply jamming or outage across all links matching a PACE tier or all links */
  applyTierDegradation(paceTier: PaceTier | 'ALL', jammingLevel: number, status?: NetStatus): string[] {
    const affected: string[] = [];
    for (const [id, link] of this.state.links) {
      if (paceTier === 'ALL' || link.paceTier === paceTier) {
        if (this.applyLinkDegradation(id, jammingLevel, status)) {
          affected.push(id);
        }
      }
    }
    return affected;
  }

  /** Mark all links attached to a comm node as DOWN (node failure) */
  applyNodeFailure(nodeId: string): string[] {
    const affected: string[] = [];
    for (const [id, link] of this.state.links) {
      if (link.fromNodeId === nodeId || link.toNodeId === nodeId) {
        this.state.links.set(id, { ...link, status: 'DOWN', jammingLevel: Math.max(link.jammingLevel, 1.0) });
        affected.push(id);
      }
    }
    return affected;
  }

  /** Restore a link from jamming/cyber effects */
  restoreLink(linkId: string): void {
    const link = this.state.links.get(linkId);
    if (!link) return;
    this.state.links.set(linkId, {
      ...link,
      jammingLevel: 0,
      cyberCompromised: false,
      status: 'UP',
    });
  }

  /** Update terrain masking for all links based on entity positions */
  updateTerrainMasking(nodePositions: Map<string, GridPosition>): void {
    for (const [id, link] of this.state.links) {
      const fromPos = nodePositions.get(link.fromNodeId);
      const toPos = nodePositions.get(link.toNodeId);
      if (!fromPos || !toPos) continue;
      const masking = this.terrain.terrainMaskingFactor(fromPos, toPos);
      this.state.links.set(id, { ...link, terrainMasking: masking });
    }
  }

  /** Get effective delay for a message on a link (deterministic) */
  getEffectiveDelay(linkId: string, profile: DegradationProfile): number {
    const link = this.state.links.get(linkId);
    const baseLatencyMs = link?.latencyMs ?? 1000;
    const terrainMultiplier = link?.terrainMasking ? 1 + link.terrainMasking * 0.5 : 1;
    const jammingMultiplier = link?.jammingLevel ? 1 + link.jammingLevel * 3 : 1;

    let delayMs: number;
    switch (profile.delay.type) {
      case 'fixed':
        delayMs = profile.delay.fixedMs ?? 500;
        break;
      case 'uniform':
        delayMs = this.rng.nextFloat(
          profile.delay.minMs ?? 100,
          profile.delay.maxMs ?? 5000,
        );
        break;
      case 'log-normal':
        delayMs = this.rng.nextLogNormal(
          Math.log(profile.delay.meanMs ?? 1000),
          (profile.delay.sigmaMs ?? 500) / (profile.delay.meanMs ?? 1000),
        );
        break;
      case 'queue':
        delayMs = this.rng.nextFloat(
          profile.delay.minMs ?? 500,
          profile.delay.maxMs ?? 10000,
        );
        break;
      default:
        delayMs = 1000;
    }

    return Math.round(baseLatencyMs + delayMs * terrainMultiplier * jammingMultiplier);
  }

  /** Check if a message should be dropped based on dropout config */
  shouldDropMessage(linkId: string, profile: DegradationProfile): boolean {
    const link = this.state.links.get(linkId);
    const jammingBoost = (link?.jammingLevel ?? 0) * 0.5;
    const effectiveLossRate = Math.min(1, profile.dropout.lossRate + jammingBoost);

    switch (profile.dropout.type) {
      case 'random':
        return this.rng.next() < effectiveLossRate;
      case 'burst': {
        // Burst: if we're in a burst, lose this message
        const inBurst = this.rng.next() < effectiveLossRate;
        return inBurst;
      }
      case 'gilbert-elliott': {
        // Simplified: use bad state loss rate when jamming is high
        const inBadState = this.rng.next() < (profile.dropout.p_gb ?? 0.1);
        return inBadState
          ? this.rng.next() < (profile.dropout.badLossRate ?? 0.8)
          : this.rng.next() < effectiveLossRate;
      }
      default:
        return false;
    }
  }

  /** Clone state for snapshots */
  snapshot(): CommGraphState {
    return {
      nodes: new Map(this.state.nodes),
      links: new Map(this.state.links),
      jammingMap: new Map(this.state.jammingMap),
    };
  }

  restoreSnapshot(snap: CommGraphState): void {
    this.state = {
      nodes: new Map(snap.nodes),
      links: new Map(snap.links),
      jammingMap: new Map(snap.jammingMap),
    };
  }

  exportSerializable(): { nodes: CommNode[]; links: CommLink[]; jammingMap: [string, number][] } {
    return {
      nodes: Array.from(this.state.nodes.values()),
      links: Array.from(this.state.links.values()),
      jammingMap: Array.from(this.state.jammingMap.entries()),
    };
  }

  restoreFromSerializable(data: { nodes: CommNode[]; links: CommLink[]; jammingMap?: [string, number][] }): void {
    this.state = {
      nodes: new Map((data.nodes || []).map((n) => [n.id, n])),
      links: new Map((data.links || []).map((l) => [l.id, l])),
      jammingMap: new Map(data.jammingMap || []),
    };
  }
}
