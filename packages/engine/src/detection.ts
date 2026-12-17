import type { Entity, GridPosition } from '@ps26248/schema';
import { TerrainGrid } from './terrain.js';
import { SeededRNG } from './rng.js';
import {
  DETECTION_BASE_PROB,
  EMCON_DETECTION_MULT,
  STALENESS_THRESHOLDS,
} from '@ps26248/config';

/**
 * Detection engine — determines what each entity can detect.
 * Fully deterministic: same inputs → same results.
 * 
 * Detection formula:
 *   P(detection) = baseProbability
 *     × (1 - concealment)
 *     × terrainMod
 *     × (1 - jammingEffect)
 *     × emconMult
 *     × distanceFalloff
 */
export class DetectionEngine {
  constructor(
    private readonly terrain: TerrainGrid,
    private readonly rng: SeededRNG,
  ) {}

  /**
   * Run detection for a single observer against all potential targets.
   * Returns array of entity IDs that are detected this tick.
   */
  runDetection(
    observer: Entity,
    targets: Entity[],
    jammingLevel: number,
    currentTick: number,
  ): DetectionResult[] {
    if (!observer.isAlive) return [];

    const results: DetectionResult[] = [];

    for (const target of targets) {
      if (!target.isAlive) continue;
      if (target.side === observer.side) continue; // Don't detect own side

      for (const sensor of observer.sensors ?? []) {
        const dist = TerrainGrid.distance(observer.position, target.position);
        if (dist > sensor.rangeGridUnits) continue; // Out of sensor range

        const terrainCell = this.terrain.getOrDefault(target.position.x, target.position.y);
        const terrainMask = this.terrain.terrainMaskingFactor(observer.position, target.position);

        // Base probability from sensor type
        const baseProbKey = sensor.type as keyof typeof DETECTION_BASE_PROB;
        const baseProb = DETECTION_BASE_PROB[baseProbKey] ?? 0.5;

        // Concealment from terrain
        const concealmentMod = 1 - ((target.concealment ?? 0) * terrainCell.concealmentMod);

        // Terrain masking reduces detection
        const terrainMod = 1 - terrainMask * 0.8;

        // Jamming (only affects sensors susceptible to jamming)
        const effectiveJamming = sensor.affectedByJamming ? jammingLevel : 0;
        const jammingMod = 1 - effectiveJamming;

        // EMCON: target's emission increases its detection probability
        const emconMult = EMCON_DETECTION_MULT[
          target.commNodeId ? 'ACTIVE' : 'SILENT'
        ];

        // Distance falloff: inverse square
        const distanceMod = Math.max(0, 1 - (dist / sensor.rangeGridUnits) ** 2);

        const normalizedAccuracy = sensor.accuracyPct > 1
          ? Math.min(1, sensor.accuracyPct / 100)
          : Math.max(0, Math.min(1, sensor.accuracyPct));

        const finalProb = baseProb
          * concealmentMod
          * terrainMod
          * jammingMod
          * emconMult
          * distanceMod
          * normalizedAccuracy;

        const detected = this.rng.next() < Math.min(1, finalProb);

        if (detected) {
          // Accuracy determines how precisely we report position
          const posAccuracy = normalizedAccuracy;
          const maxOffset = Math.round((1 - posAccuracy) * 3);
          const offsetX = maxOffset > 0 ? this.rng.nextInt(-maxOffset, maxOffset) : 0;
          const offsetY = maxOffset > 0 ? this.rng.nextInt(-maxOffset, maxOffset) : 0;

          results.push({
            observerId: observer.id,
            targetId: target.id,
            sensorType: sensor.type,
            detectedAt: currentTick,
            reportedPosition: {
              x: Math.max(0, target.position.x + offsetX),
              y: Math.max(0, target.position.y + offsetY),
            },
            groundTruthPosition: target.position,
            positionAccuracy: posAccuracy,
            probability: finalProb,
            terrainMasked: terrainMask > 0.5,
            jammingAffected: effectiveJamming > 0.3,
          });
          break; // First sensor that detects is sufficient
        }
      }
    }

    return results;
  }

  /**
   * Calculate staleness-adjusted confidence.
   * Confidence decreases as information ages.
   */
  static stalenessConfidence(ageSeconds: number): number {
    if (ageSeconds <= STALENESS_THRESHOLDS.FRESH_SECS) return 1.0;
    if (ageSeconds <= STALENESS_THRESHOLDS.DEGRADING_SECS) {
      return 1.0 - 0.4 * ((ageSeconds - STALENESS_THRESHOLDS.FRESH_SECS) /
        (STALENESS_THRESHOLDS.DEGRADING_SECS - STALENESS_THRESHOLDS.FRESH_SECS));
    }
    if (ageSeconds <= STALENESS_THRESHOLDS.STALE_SECS) {
      return 0.6 - 0.3 * ((ageSeconds - STALENESS_THRESHOLDS.DEGRADING_SECS) /
        (STALENESS_THRESHOLDS.STALE_SECS - STALENESS_THRESHOLDS.DEGRADING_SECS));
    }
    return Math.max(0.1, 0.3 - 0.01 * (ageSeconds - STALENESS_THRESHOLDS.STALE_SECS) / 60);
  }

  static isStale(ageSeconds: number): boolean {
    return ageSeconds > STALENESS_THRESHOLDS.STALE_SECS;
  }
}

export interface DetectionResult {
  observerId: string;
  targetId: string;
  sensorType: string;
  detectedAt: number; // tick
  reportedPosition: GridPosition;
  groundTruthPosition: GridPosition;
  positionAccuracy: number;
  probability: number;
  terrainMasked: boolean;
  jammingAffected: boolean;
}
