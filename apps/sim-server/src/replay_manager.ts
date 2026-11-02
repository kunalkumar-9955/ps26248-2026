import {
  SimulationEngine,
  BUILT_IN_SCENARIOS,
  SCENARIO_PATROL_AMBUSH,
} from '@ps26248/engine';
import type { SerializedWorldSnapshot } from '@ps26248/engine';
import type { PlayerRole, Scenario, TimedInject } from '@ps26248/schema';
import { db } from './db.js';

const DEFAULT_ROLES: PlayerRole[] = [
  'HQ_COMMANDER',
  'LAND_COMMANDER',
  'AIR_CONTROLLER',
  'MARITIME_OFFICER',
  'CYBER_EW_SPECIALIST',
];

export interface ReplayMetadata {
  sessionId: string;
  name: string;
  scenarioId: string;
  scenarioTitle: string;
  seed: number;
  currentTick: number;
  maxTicks: number;
  status: string;
  startedAt?: string;
  endedAt?: string;
  markers: {
    decisions: Array<{
      id: string;
      tick: number;
      role: string;
      decisionType: string;
      rationale: string;
      confidence: number;
      infoQuality: number;
    }>;
    injects: Array<{
      id: string;
      triggerTick: number;
      type: string;
      description?: string;
      parameters: any;
    }>;
    probes: Array<{
      id: string;
      probeId: string;
      tick: number;
      question: string;
      level: number;
      responseText: string;
      score: number;
    }>;
    messages: Array<{
      id: string;
      sentAtTick: number;
      deliveredAtTick: number;
      fromRole: string;
      toRole: string;
      status: string;
    }>;
  };
}

export interface ReplayStateResponse {
  sessionId: string;
  tick: number;
  maxTicks: number;
  role: PlayerRole;
  isReplay: true;
  divergence: number;
  beliefTracks: any[];
  groundTruth?: {
    entities: any[];
  };
  commLinks: any[];
  messages: any[];
  decisionAtTick?: any | null;
  injectAtTick?: any | null;
  probeAtTick?: any | null;
}

export class ReplayManager {
  // In-memory LRU cache for reconstructed engine snapshots: key = `${sessionId}:${tick}`
  private snapshotCache = new Map<string, SerializedWorldSnapshot>();
  private maxCacheSize = 200;

  private getScenarioById(id: string): Scenario {
    return BUILT_IN_SCENARIOS.find((s) => s.id === id) || SCENARIO_PATROL_AMBUSH;
  }

  public listReplayableSessions(): any[] {
    const rows = db.prepare(`
      SELECT
        s.id, s.name, s.scenario_id, s.scenario_title, s.status, s.seed,
        s.current_tick, s.max_ticks, s.created_by, s.created_at, s.started_at, s.ended_at,
        (SELECT COUNT(*) FROM decisions WHERE session_id = s.id) as decisions_count,
        (SELECT COUNT(*) FROM injects WHERE session_id = s.id) as injects_count,
        (SELECT COUNT(*) FROM probe_responses WHERE session_id = s.id) as probes_count,
        (SELECT COUNT(*) FROM sim_events WHERE session_id = s.id) as events_count
      FROM sessions s
      ORDER BY s.created_at DESC
    `).all() as any[];

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      scenarioId: r.scenario_id,
      scenarioTitle: r.scenario_title,
      status: r.status,
      seed: r.seed,
      currentTick: r.current_tick,
      maxTicks: r.max_ticks,
      createdBy: r.created_by,
      createdAt: r.created_at,
      startedAt: r.started_at,
      endedAt: r.ended_at,
      decisionsCount: r.decisions_count,
      injectsCount: r.injects_count,
      probesCount: r.probes_count,
      eventsCount: r.events_count,
    }));
  }

  public getReplayMetadata(sessionId: string): ReplayMetadata | null {
    const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId) as any;
    if (!session) return null;

    const decisions = db.prepare(`
      SELECT id, tick, role, decision_type, rationale, confidence, information_quality
      FROM decisions
      WHERE session_id = ?
      ORDER BY tick ASC
    `).all(sessionId) as any[];

    const injects = db.prepare(`
      SELECT id, trigger_tick, type, parameters_json, description
      FROM injects
      WHERE session_id = ?
      ORDER BY trigger_tick ASC
    `).all(sessionId) as any[];

    const probes = db.prepare(`
      SELECT id, probe_id, tick, question, level, response_text, score
      FROM probe_responses
      WHERE session_id = ?
      ORDER BY tick ASC
    `).all(sessionId) as any[];

    const messages = db.prepare(`
      SELECT id, sent_at_tick, delivered_at_tick, from_role, to_role, status
      FROM messages
      WHERE session_id = ?
      ORDER BY sent_at_tick ASC
    `).all(sessionId) as any[];

    return {
      sessionId: session.id,
      name: session.name,
      scenarioId: session.scenario_id,
      scenarioTitle: session.scenario_title,
      seed: session.seed,
      currentTick: session.current_tick,
      maxTicks: session.max_ticks,
      status: session.status,
      startedAt: session.started_at,
      endedAt: session.ended_at,
      markers: {
        decisions: decisions.map((d) => ({
          id: d.id,
          tick: d.tick,
          role: d.role,
          decisionType: d.decision_type,
          rationale: d.rationale,
          confidence: d.confidence,
          infoQuality: d.information_quality,
        })),
        injects: injects.map((i) => ({
          id: i.id,
          triggerTick: i.trigger_tick,
          type: i.type,
          description: i.description,
          parameters: JSON.parse(i.parameters_json || '{}'),
        })),
        probes: probes.map((p) => ({
          id: p.id,
          probeId: p.probe_id,
          tick: p.tick,
          question: p.question,
          level: p.level,
          responseText: p.response_text,
          score: p.score,
        })),
        messages: messages.map((m) => ({
          id: m.id,
          sentAtTick: m.sent_at_tick,
          deliveredAtTick: m.delivered_at_tick,
          fromRole: m.from_role,
          toRole: m.to_role,
          status: m.status,
        })),
      },
    };
  }

  /**
   * Deterministically reconstruct simulation state at targetTick.
   * Enforces role security: only WHITE_CELL_DIRECTOR may receive groundTruth.
   */
  public seekToTick(
    sessionId: string,
    targetTick: number,
    options: {
      role?: PlayerRole;
      callerRole?: string;
    } = {}
  ): ReplayStateResponse {
    const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId) as any;
    if (!session) throw new Error('Session not found');

    const requestedRole: PlayerRole = options.role || 'WHITE_CELL_DIRECTOR';
    const callerRole = options.callerRole || requestedRole;

    // Security Gate: Ground truth is strictly restricted to White Cell Director
    if ((requestedRole === 'WHITE_CELL_DIRECTOR' || (requestedRole as string) === 'GROUND_TRUTH') && callerRole !== 'WHITE_CELL_DIRECTOR') {
      throw new Error('UNAUTHORIZED: Historical ground truth is restricted to White Cell Director.');
    }

    const scenario = this.getScenarioById(session.scenario_id);
    const maxTick = Math.max(0, session.current_tick);
    const clampedTick = Math.max(0, Math.min(targetTick, maxTick));

    // Get or reconstruct snapshot at clampedTick
    const snapshot = this.getOrReconstructSnapshot(session, scenario, clampedTick);

    // Rehydrate temporary engine to compute divergence and role beliefs
    const engine = new SimulationEngine(scenario, DEFAULT_ROLES, String(session.seed), true);
    engine.restoreFromSerializableSnapshot(snapshot);

    const isWhiteCell = requestedRole === 'WHITE_CELL_DIRECTOR';

    // Retrieve historical messages delivered to requestedRole up to clampedTick
    let historicalMessages: any[] = [];
    if (!isWhiteCell) {
      historicalMessages = db.prepare(`
        SELECT * FROM messages
        WHERE session_id = ?
          AND (
            ((to_role = ? OR to_role = 'ALL') AND (status != 'PENDING' OR delivered_at_tick <= ?))
            OR (from_role = ? AND sent_at_tick <= ?)
          )
        ORDER BY sent_at_tick DESC LIMIT 50
      `).all(sessionId, requestedRole, clampedTick, requestedRole, clampedTick) as any[];
    }

    // Historical context markers at exactly clampedTick
    const decisionAtTick = db.prepare(`
      SELECT * FROM decisions WHERE session_id = ? AND tick = ? LIMIT 1
    `).get(sessionId, clampedTick) as any;

    const injectAtTick = db.prepare(`
      SELECT * FROM injects WHERE session_id = ? AND trigger_tick = ? LIMIT 1
    `).get(sessionId, clampedTick) as any;

    const probeAtTick = db.prepare(`
      SELECT * FROM probe_responses WHERE session_id = ? AND tick = ? LIMIT 1
    `).get(sessionId, clampedTick) as any;

    const accuracy = !isWhiteCell ? engine.getBeliefAccuracy(requestedRole) : 1;
    const divergence = !isWhiteCell ? Math.max(0, Math.min(1, 1 - accuracy)) : 0;

    const response: ReplayStateResponse = {
      sessionId,
      tick: clampedTick,
      maxTicks: session.max_ticks,
      role: requestedRole,
      isReplay: true,
      divergence,
      beliefTracks: !isWhiteCell ? engine.getPlayerBeliefs(requestedRole) : [],
      commLinks: scenario.commLinks,
      messages: historicalMessages,
      decisionAtTick: decisionAtTick || null,
      injectAtTick: injectAtTick || null,
      probeAtTick: probeAtTick || null,
    };

    // ONLY authorized White Cell receives ground truth
    if (isWhiteCell) {
      response.groundTruth = {
        entities: engine.getGroundTruthEntities(),
      };
    }

    return response;
  }

  /**
   * Deterministically reconstruct state at targetTick using snapshots and input replays.
   */
  private getOrReconstructSnapshot(
    session: any,
    scenario: Scenario,
    targetTick: number
  ): SerializedWorldSnapshot {
    const cacheKey = `${session.id}:${targetTick}`;
    const cached = this.snapshotCache.get(cacheKey);
    if (cached) return cached;

    // Find nearest snapshot at snapTick <= targetTick
    const snapshotRow = db.prepare(`
      SELECT tick, snapshot_json
      FROM session_snapshots
      WHERE session_id = ? AND tick <= ?
      ORDER BY tick DESC LIMIT 1
    `).get(session.id, targetTick) as { tick: number; snapshot_json: string } | undefined;

    const engine = new SimulationEngine(scenario, DEFAULT_ROLES, String(session.seed), true);

    let currentTick = 0;
    if (snapshotRow) {
      try {
        const snap = JSON.parse(snapshotRow.snapshot_json);
        engine.restoreFromSerializableSnapshot(snap);
        currentTick = snapshotRow.tick;
      } catch (err) {
        console.warn('[ReplayManager] Corrupted snapshot, falling back to tick 0:', err);
        engine.start(session.id);
        currentTick = 0;
      }
    } else {
      engine.start(session.id);
      currentTick = 0;
    }

    // Load injects between currentTick and targetTick
    const injects = db.prepare(`
      SELECT id, trigger_tick, type, parameters_json, description
      FROM injects
      WHERE session_id = ? AND trigger_tick > ? AND trigger_tick <= ?
      ORDER BY trigger_tick ASC
    `).all(session.id, currentTick, targetTick) as Array<{
      id: string;
      trigger_tick: number;
      type: string;
      parameters_json: string;
      description: string;
    }>;

    // Load messages sent between currentTick and targetTick
    const messages = db.prepare(`
      SELECT id, sent_at_tick, from_role, to_role, content
      FROM messages
      WHERE session_id = ? AND sent_at_tick > ? AND sent_at_tick <= ?
      ORDER BY sent_at_tick ASC
    `).all(session.id, currentTick, targetTick) as Array<{
      id: string;
      sent_at_tick: number;
      from_role: string;
      to_role: string;
      content: string;
    }>;

    // Step deterministically forward
    while (currentTick < targetTick) {
      currentTick++;

      // Apply injects occurring at currentTick
      const atTickInjects = injects.filter((i) => i.trigger_tick === currentTick);
      for (const inj of atTickInjects) {
        engine.triggerInject(
          {
            id: inj.id,
            type: inj.type as any,
            triggerTick: inj.trigger_tick,
            parameters: JSON.parse(inj.parameters_json || '{}'),
            label: inj.description || inj.type,
            description: inj.description || '',
            triggered: true,
          } as TimedInject,
          session.id
        );
      }

      // Send messages occurring at currentTick
      const atTickMsgs = messages.filter((m) => m.sent_at_tick === currentTick);
      for (const msg of atTickMsgs) {
        engine.sendMessage(
          {
            messageId: msg.id,
            type: 'ORDER',
            sender: msg.from_role,
            recipient: msg.to_role,
            originTick: msg.sent_at_tick,
            sourceReliability: 'A',
            informationCredibility: '1',
            content: { text: msg.content },
            status: 'IN_TRANSIT',
            degradationHistory: [],
            isSpoofed: false,
            isContradiction: false,
          },
          msg.from_role,
          msg.to_role,
          'default-link',
          session.id
        );
      }

      engine.tick(session.id);
    }

    const reconstructed = engine.exportSerializableSnapshot();

    // Cache reconstructed snapshot in memory LRU
    if (this.snapshotCache.size >= this.maxCacheSize) {
      const firstKey = this.snapshotCache.keys().next().value;
      if (firstKey) this.snapshotCache.delete(firstKey);
    }
    this.snapshotCache.set(cacheKey, reconstructed);

    return reconstructed;
  }
}

export const replayManager = new ReplayManager();
