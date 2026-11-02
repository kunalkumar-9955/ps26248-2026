import { describe, it, expect } from 'vitest';
import { SimulationEngine } from '../src/engine.js';
import { SCENARIO_PATROL_AMBUSH } from '../src/scenarios.js';

describe('SimulationEngine', () => {
  it('initializes scenario and runs deterministic ticks', () => {
    const playerIds = ['player-hq', 'player-patrol-1', 'player-patrol-2'];
    const engine1 = new SimulationEngine(SCENARIO_PATROL_AMBUSH, playerIds, '4242');
    const engine2 = new SimulationEngine(SCENARIO_PATROL_AMBUSH, playerIds, '4242');

    expect(engine1.getCurrentTick()).toBe(0);
    expect(engine2.getCurrentTick()).toBe(0);

    engine1.start('test-room');
    engine2.start('test-room');

    // Run 20 ticks on both engines
    for (let i = 0; i < 20; i++) {
      engine1.tick('test-room');
      engine2.tick('test-room');
    }

    expect(engine1.getCurrentTick()).toBe(20);
    expect(engine2.getCurrentTick()).toBe(20);

    // Event hashes must match deterministically
    const hash1 = engine1.getEventHash();
    const hash2 = engine2.getEventHash();
    expect(hash1).toBe(hash2);
  });

  it('isolates belief state from ground truth', () => {
    const playerIds = ['player-hq', 'player-patrol-1'];
    const engine = new SimulationEngine(SCENARIO_PATROL_AMBUSH, playerIds, '1234');
    engine.start('test-room');

    for (let i = 0; i < 10; i++) {
      engine.tick('test-room');
    }

    const groundTruth = engine.getGroundTruthEntities();
    const accuracy = engine.getBeliefAccuracy('player-hq');

    expect(groundTruth.length).toBeGreaterThan(0);
    expect(accuracy).toBeGreaterThanOrEqual(0);
    expect(accuracy).toBeLessThanOrEqual(1);
  });
});
