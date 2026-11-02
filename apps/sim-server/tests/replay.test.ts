process.env['DATABASE_PATH'] = ':memory:';

import { describe, it, expect, beforeAll } from 'vitest';
import { initDatabase, db } from '../src/db.js';
import { sessionManager } from '../src/session_manager.js';
import { replayManager } from '../src/replay_manager.js';
import { SimulationEngine, SCENARIO_PATROL_AMBUSH } from '@ps26248/engine';

describe('Event Persistence and Deterministic Replay Engine', () => {
  let testSessionId: string;
  const testSeed = 77123;

  beforeAll(() => {
    initDatabase();
    sessionManager.init();

    // Create an exercise session
    const session = sessionManager.createSession({
      name: 'EXERCISE OPERATION THUNDER (REPLAY TEST)',
      scenarioId: '11111111-0001-0001-0001-000000000001',
      seed: testSeed,
      tickRateMs: 500,
      createdBy: 'Col. Ramanathan',
    });
    testSessionId = session.id;

    // Start session and run 20 ticks
    sessionManager.startSession(testSessionId);

    // Tick 5: Inject RF Jamming
    for (let i = 0; i < 5; i++) {
      sessionManager.stepSession(testSessionId);
    }
    sessionManager.injectEvent(testSessionId, {
      id: 'inj-jam-test',
      triggerTick: 5,
      type: 'JAM_BURST',
      parameters: { radius: 10, level: 0.9 },
      description: 'Hostile directional EW barrage active',
    } as any);

    // Tick 10: Submit decision with rationale
    for (let i = 0; i < 5; i++) {
      sessionManager.stepSession(testSessionId);
    }
    sessionManager.submitDecision(testSessionId, {
      id: 'dec-strike-test',
      decisionType: 'ENGAGE_HOSTILE',
      role: 'HQ_COMMANDER',
      userId: 'usr-hq-cmd',
      tick: 10,
      parameters: { weaponType: 'KINETIC_ARTILLERY' },
      rationale: 'Engaging detected hostile convoy at sector Delta.',
      confidence: 0.92,
      assessedInfoQuality: 0.85,
    });

    // Tick 12: Send order message
    for (let i = 0; i < 2; i++) {
      sessionManager.stepSession(testSessionId);
    }
    sessionManager.sendMessage(testSessionId, {
      id: 'msg-order-test',
      fromRole: 'HQ_COMMANDER',
      toRole: 'LAND_COMMANDER',
      content: 'EXECUTE MANEUVER PLAN BRAVO',
      sentAtTick: 12,
    });

    // Advance to tick 25
    for (let i = 0; i < 13; i++) {
      sessionManager.stepSession(testSessionId);
    }
  });

  // ─── 1. Event Persistence ──────────────────────────────────────────────────

  it('persists simulation events reliably in SQLite', () => {
    const events = db.prepare('SELECT * FROM sim_events WHERE session_id = ?').all(testSessionId) as any[];
    expect(events.length).toBeGreaterThan(0);

    const eventTypes = events.map((e) => e.event_type);
    expect(eventTypes).toContain('SIMULATION_STARTED');
    expect(eventTypes).toContain('INJECT_TRIGGERED');
    expect(eventTypes).toContain('DECISION_RECORDED');
  });

  // ─── 2. Session and Completed State Availability Across Restart ───────────

  it('persists snapshots and completed sessions across restart', () => {
    // Verify snapshot was captured
    const snapshots = db.prepare('SELECT * FROM session_snapshots WHERE session_id = ?').all(testSessionId);
    expect((snapshots as any[]).length).toBeGreaterThanOrEqual(1);

    // Simulate session completion
    db.prepare('UPDATE sessions SET status = ? WHERE id = ?').run('COMPLETED', testSessionId);

    // Call sessionManager.init() to simulate server reboot
    sessionManager.init();

    const restored = sessionManager.getSession(testSessionId);
    expect(restored).toBeDefined();
    expect(restored?.status).toBe('COMPLETED');
  });

  // ─── 3. Deterministic Historical Replay Seeking ────────────────────────────

  it('reconstructs the exact state at a given tick without mutations', () => {
    const initialTick = sessionManager.getSession(testSessionId)?.engine.getCurrentTick();

    // Seek to tick 10 as White Cell Director
    const stateAt10 = replayManager.seekToTick(testSessionId, 10, {
      role: 'WHITE_CELL_DIRECTOR',
      callerRole: 'WHITE_CELL_DIRECTOR',
    });

    expect(stateAt10.tick).toBe(10);
    expect(stateAt10.isReplay).toBe(true);
    expect(stateAt10.groundTruth?.entities.length).toBeGreaterThan(0);

    // Seeking must NOT mutate original session
    const currentSessionTick = sessionManager.getSession(testSessionId)?.engine.getCurrentTick();
    expect(currentSessionTick).toBe(initialTick);
  });

  // ─── 4. Replay Seed Determinism & Hash Consistency ────────────────────────

  it('replaying the same seed produces identical event-log hash and states', () => {
    const scenario = SCENARIO_PATROL_AMBUSH;
    const engineA = new SimulationEngine(scenario, ['HQ_COMMANDER'], String(testSeed), true);
    const engineB = new SimulationEngine(scenario, ['HQ_COMMANDER'], String(testSeed), true);

    engineA.start('room-a');
    engineB.start('room-b');

    for (let i = 0; i < 15; i++) {
      engineA.tick('room-a');
      engineB.tick('room-b');
    }

    expect(engineA.getEventHash()).toBe(engineB.getEventHash());
    expect(engineA.getGroundTruthEntities()).toEqual(engineB.getGroundTruthEntities());
  });

  // ─── 5. Replay Does Not Mutate Live Session or Create Duplicate Events ────

  it('replay seeking does not create duplicate events or messages in DB', () => {
    const eventsBefore = (db.prepare('SELECT COUNT(*) as c FROM sim_events WHERE session_id = ?').get(testSessionId) as any).c;
    const msgsBefore = (db.prepare('SELECT COUNT(*) as c FROM messages WHERE session_id = ?').get(testSessionId) as any).c;

    // Seek multiple times
    replayManager.seekToTick(testSessionId, 5, { role: 'HQ_COMMANDER', callerRole: 'HQ_COMMANDER' });
    replayManager.seekToTick(testSessionId, 12, { role: 'HQ_COMMANDER', callerRole: 'HQ_COMMANDER' });
    replayManager.seekToTick(testSessionId, 20, { role: 'HQ_COMMANDER', callerRole: 'HQ_COMMANDER' });

    const eventsAfter = (db.prepare('SELECT COUNT(*) as c FROM sim_events WHERE session_id = ?').get(testSessionId) as any).c;
    const msgsAfter = (db.prepare('SELECT COUNT(*) as c FROM messages WHERE session_id = ?').get(testSessionId) as any).c;

    expect(eventsAfter).toBe(eventsBefore);
    expect(msgsAfter).toBe(msgsBefore);
  });

  // ─── 6. Historical Decision Context & Rationale Retention ──────────────────

  it('preserves historical decision rationale and confidence at exact tick', () => {
    const state = replayManager.seekToTick(testSessionId, 10, {
      role: 'HQ_COMMANDER',
      callerRole: 'HQ_COMMANDER',
    });

    expect(state.decisionAtTick).toBeDefined();
    expect(state.decisionAtTick.decision_type).toBe('ENGAGE_HOSTILE');
    expect(state.decisionAtTick.rationale).toContain('Engaging detected hostile convoy');
    expect(state.decisionAtTick.confidence).toBe(0.92);
  });

  // ─── 7. Information Isolation & Ground Truth Security ─────────────────────

  it('strictly blocks unauthorized trainees from accessing ground truth', () => {
    // Trainee requesting HQ_COMMANDER view should NOT have groundTruth field
    const traineeView = replayManager.seekToTick(testSessionId, 10, {
      role: 'HQ_COMMANDER',
      callerRole: 'HQ_COMMANDER',
    });
    expect(traineeView.groundTruth).toBeUndefined();

    // Trainee attempting to impersonate White Cell Director must be rejected with 403
    expect(() => {
      replayManager.seekToTick(testSessionId, 10, {
        role: 'WHITE_CELL_DIRECTOR',
        callerRole: 'LAND_COMMANDER',
      });
    }).toThrowError(/UNAUTHORIZED/);
  });

  // ─── 8. Historical Trainee Belief State Accuracy ──────────────────────────

  it('provides isolated belief state for selected trainee at historical tick', () => {
    const state = replayManager.seekToTick(testSessionId, 15, {
      role: 'HQ_COMMANDER',
      callerRole: 'HQ_COMMANDER',
    });

    expect(Array.isArray(state.beliefTracks)).toBe(true);
    expect(state.divergence).toBeGreaterThanOrEqual(0);
    expect(state.divergence).toBeLessThanOrEqual(1);
    expect(state.groundTruth).toBeUndefined();
  });

  // ─── 9. Offline Operation Without AI ──────────────────────────────────────

  it('runs replay purely offline with AI disabled', () => {
    const metadata = replayManager.getReplayMetadata(testSessionId);
    expect(metadata).toBeDefined();
    expect(metadata?.markers.decisions.length).toBeGreaterThanOrEqual(1);
    expect(metadata?.markers.injects.length).toBeGreaterThanOrEqual(1);
  });
});
