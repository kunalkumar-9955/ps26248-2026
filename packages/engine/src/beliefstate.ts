import type { BeliefTrack, Message, GridPosition } from '@ps26248/schema';
import { DetectionEngine } from './detection.js';
import type { DetectionResult } from './detection.js';

/**
 * Per-Player Belief State Manager
 * 
 * CORE PRINCIPLE:
 *   GROUND TRUTH ≠ PLAYER BELIEF
 * 
 * Each player has an independent belief state.
 * Belief state changes ONLY through:
 *   1. Received messages (after degradation pipeline)
 *   2. Own sensor detections
 *   3. Valid player actions
 * 
 * Ground truth is NEVER leaked to player belief states.
 */
export class BeliefStateManager {
  /** Map of playerId -> (entityIdGuess -> BeliefTrack) */
  private readonly beliefs: Map<string, Map<string, BeliefTrack>>;
  /** Map of playerId -> received messages */
  private readonly playerMessages: Map<string, Message[]>;

  constructor(playerIds: string[]) {
    this.beliefs = new Map(playerIds.map((id) => [id, new Map()]));
    this.playerMessages = new Map(playerIds.map((id) => [id, []]));
  }

  /**
   * Update a player's belief state from a received message.
   * This is the ONLY legitimate way for external info to enter belief state.
   */
  updateFromMessage(playerId: string, message: Message, currentTick: number): void {
    const playerBeliefs = this.beliefs.get(playerId);
    if (!playerBeliefs) return;

    // Store message for player
    const msgs = this.playerMessages.get(playerId) ?? [];
    msgs.push(message);
    this.playerMessages.set(playerId, msgs);

    // Extract entity belief data from message content
    const content = message.content as Record<string, unknown>;
    const entityId = content['entityId'] as string | undefined;
    const position = content['position'] as GridPosition | undefined;

    if (!entityId || !position) return;

    const existing = playerBeliefs.get(entityId);
    const confidence = DetectionEngine.stalenessConfidence(message.ageSecs ?? 0);
    const isSpoofed = message.isSpoofed ?? false;

    // Check for conflicts with existing belief
    const hasConflict = existing !== undefined &&
      (Math.abs(existing.positionEstimate.x - position.x) > 3 ||
       Math.abs(existing.positionEstimate.y - position.y) > 3);

    const newBelief: BeliefTrack = {
      id: `belief-${playerId}-${entityId}`,
      entityIdGuess: entityId,
      playerId,
      positionEstimate: position,
      positionUncertaintyRadius: (content['positionUncertainty'] as number) ?? 0,
      strengthEstimate: (content['strength'] as number) ?? 50,
      identityEstimate: (content['identity'] as string) ?? 'UNKNOWN',
      confidence: isSpoofed ? confidence * 0.5 : confidence,
      lastUpdateTick: currentTick,
      lastUpdateRealTime: new Date().toISOString(),
      sourcesUsed: existing
        ? [...new Set([...existing.sourcesUsed, message.sender])]
        : [message.sender],
      conflicts: hasConflict
        ? [...(existing?.conflicts ?? []), message.messageId]
        : (existing?.conflicts ?? []),
      uncertainty: 1 - confidence,
      isStale: DetectionEngine.isStale(message.ageSecs ?? 0),
      isSpoofed,
      staleSinceAgoSecs: DetectionEngine.isStale(message.ageSecs ?? 0)
        ? message.ageSecs
        : undefined,
    };

    playerBeliefs.set(entityId, newBelief);
  }

  /**
   * Update a player's belief from their OWN sensor detection.
   */
  updateFromDetection(
    playerId: string,
    detection: DetectionResult,
    currentTick: number,
  ): void {
    const playerBeliefs = this.beliefs.get(playerId);
    if (!playerBeliefs) return;

    const entityId = detection.targetId;
    const existing = playerBeliefs.get(entityId);

    const belief: BeliefTrack = {
      id: `belief-${playerId}-${entityId}`,
      entityIdGuess: entityId,
      playerId,
      positionEstimate: detection.reportedPosition,
      positionUncertaintyRadius: Math.round((1 - detection.positionAccuracy) * 5),
      strengthEstimate: 50, // Unknown from detection alone
      identityEstimate: 'DETECTED',
      confidence: detection.positionAccuracy,
      lastUpdateTick: currentTick,
      lastUpdateRealTime: new Date().toISOString(),
      sourcesUsed: ['OWN_SENSOR'],
      conflicts: existing?.conflicts ?? [],
      uncertainty: 1 - detection.positionAccuracy,
      isStale: false,
      isSpoofed: false,
    };

    playerBeliefs.set(entityId, belief);
  }

  /** Get all beliefs for a player */
  getPlayerBeliefs(playerId: string): BeliefTrack[] {
    return Array.from(this.beliefs.get(playerId)?.values() ?? []);
  }

  /** Get all messages for a player */
  getPlayerMessages(playerId: string): Message[] {
    return this.playerMessages.get(playerId) ?? [];
  }

  /** Tick update: age all beliefs */
  tick(currentTick: number): void {
    for (const [, playerBeliefs] of this.beliefs) {
      for (const [entityId, belief] of playerBeliefs) {
        const ageSecs = currentTick - belief.lastUpdateTick;
        const newConfidence = DetectionEngine.stalenessConfidence(ageSecs);
        const isStale = DetectionEngine.isStale(ageSecs);
        playerBeliefs.set(entityId, {
          ...belief,
          confidence: newConfidence,
          isStale,
          staleSinceAgoSecs: isStale ? ageSecs : undefined,
          uncertainty: 1 - newConfidence,
        });
      }
    }
  }

  /**
   * Calculate belief divergence between two players.
   * Returns 0 (identical) to 1 (completely different).
   */
  calculateBeliefDivergence(playerAId: string, playerBId: string): number {
    const beliefsA = this.beliefs.get(playerAId);
    const beliefsB = this.beliefs.get(playerBId);
    if (!beliefsA || !beliefsB) return 1;

    const allEntities = new Set([...beliefsA.keys(), ...beliefsB.keys()]);
    if (allEntities.size === 0) return 0;

    let divergenceSum = 0;
    for (const entityId of allEntities) {
      const bA = beliefsA.get(entityId);
      const bB = beliefsB.get(entityId);

      if (!bA && !bB) continue;
      if (!bA || !bB) {
        divergenceSum += 1; // One doesn't know about it at all
        continue;
      }

      // Position divergence (normalized to 0-1 over grid)
      const dx = Math.abs(bA.positionEstimate.x - bB.positionEstimate.x) / 60;
      const dy = Math.abs(bA.positionEstimate.y - bB.positionEstimate.y) / 40;
      const posDivergence = Math.min(1, (dx + dy) / 2);

      // Confidence divergence
      const confDivergence = Math.abs(bA.confidence - bB.confidence);

      divergenceSum += (posDivergence + confDivergence) / 2;
    }

    return Math.min(1, divergenceSum / allEntities.size);
  }

  /**
   * Calculate distance from ground truth for a player's belief.
   * Returns 0 = perfect knowledge, 1 = completely wrong.
   */
  calculateAccuracyVsGroundTruth(
    playerId: string,
    groundTruthPositions: Map<string, GridPosition>,
  ): number {
    const playerBeliefs = this.beliefs.get(playerId);
    if (!playerBeliefs || playerBeliefs.size === 0) return 0;

    let totalScore = 0;
    let count = 0;

    for (const [entityId, belief] of playerBeliefs) {
      const truth = groundTruthPositions.get(entityId);
      if (!truth) continue;

      const dist = TerrainGrid.distance(belief.positionEstimate, truth);
      const normalizedDist = Math.min(1, dist / 10); // 10 grid units = max error
      const accuracy = 1 - normalizedDist;
      totalScore += accuracy;
      count++;
    }

    return count > 0 ? totalScore / count : 0;
  }

  /** Snapshot all beliefs for replay */
  snapshot(): Map<string, Map<string, BeliefTrack>> {
    const snap = new Map<string, Map<string, BeliefTrack>>();
    for (const [playerId, beliefs] of this.beliefs) {
      snap.set(playerId, new Map(beliefs));
    }
    return snap;
  }

  /** Export beliefs as a plain JSON-serializable record */
  exportBeliefsRecord(): Record<string, BeliefTrack[]> {
    const result: Record<string, BeliefTrack[]> = {};
    for (const [playerId, map] of this.beliefs) {
      result[playerId] = Array.from(map.values());
    }
    return result;
  }

  /** Restore beliefs from an existing snapshot Map */
  restoreSnapshot(snap: Map<string, Map<string, BeliefTrack>>): void {
    this.beliefs.clear();
    for (const [playerId, map] of snap) {
      this.beliefs.set(playerId, new Map(map));
    }
  }

  /** Restore beliefs from a plain JSON record */
  restoreFromBeliefsRecord(record: Record<string, BeliefTrack[]>): void {
    this.beliefs.clear();
    for (const [playerId, tracks] of Object.entries(record)) {
      const map = new Map<string, BeliefTrack>();
      for (const track of tracks) {
        map.set(track.entityIdGuess, track);
      }
      this.beliefs.set(playerId, map);
    }
  }
}

// Import needed for distance
import { TerrainGrid } from './terrain.js';
