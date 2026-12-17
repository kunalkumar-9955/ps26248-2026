import {
  SimulationEngine,
  BUILT_IN_SCENARIOS,
  SCENARIO_PATROL_AMBUSH,
  mapScenarioPresetToDifficulty,
  mapParametersToDegradationProfile,
  resolveDifficultyParameters,
} from '@ps26248/engine';
import type { SerializedWorldSnapshot } from '@ps26248/engine';
import type { AdaptiveDifficultyLevel, AdaptivePolicyMode, PlayerRole, Scenario, TimedInject } from '@ps26248/schema';
import { db } from './db.js';
import { scenarioManager } from './scenario_manager.js';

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
  totalTicks: number;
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
      role: string;
    }>;
    messages: Array<{
      id: string;
      sentAtTick: number;
      deliveredAtTick: number;
      fromRole: string;
      toRole: string;
      status: string;
    }>;
    adaptations?: Array<{
      id: string;
      tick: number;
      actionType: string;
      previousLevel: string;
      appliedLevel: string;
      policyMode: string;
      approvalStatus: string;
      reason: string;
    }>;
  };
}

export interface ReplayStateResponse {
  sessionId: string;
  scenarioTitle: string;
  tick: number;
  maxTicks: number;
  role: PlayerRole;
  isReplay: true;
  divergence: number;
  beliefTracks: any[];
  groundTruth?: {
    entities: any[];
    commLinks: any[];
    commNodes: any[];
  };
  commLinks: any[];
  messages: any[];
  adaptiveState?: {
    level: AdaptiveDifficultyLevel;
    policyMode: AdaptivePolicyMode;
    frozen: boolean;
    baselineLevel: AdaptiveDifficultyLevel;
    degradationProfile: Scenario['degradationProfile'] | null;
    eventsUpToTick: Array<{
      id: string;
      tick: number;
      actionType: string;
      previousLevel: string;
      appliedLevel: string;
      reason: string;
    }>;
  };
  decisionAtTick?: any | null;
  injectAtTick?: any | null;
  probeAtTick?: any | null;
}

export class ReplayManager {
  // Bounded LRU caches for reconstructed snapshots & parsed scenarios
  private snapshotCache = new Map<string, SerializedWorldSnapshot>();
  private scenarioCache = new Map<string, Scenario>();
  private maxCacheSize = 200;
  private maxScenarioCacheSize = 24;

  public clearCache(): void {
    this.snapshotCache.clear();
    this.scenarioCache.clear();
  }

  public clearCacheForSession(sessionId: string): void {
    for (const key of this.snapshotCache.keys()) {
      if (key.startsWith(`${sessionId}:`)) {
        this.snapshotCache.delete(key);
      }
    }
  }

  private cacheScenario(cacheKey: string, scenario: Scenario): Scenario {
    if (this.scenarioCache.size >= this.maxScenarioCacheSize) {
      const oldest = this.scenarioCache.keys().next().value;
      if (oldest) this.scenarioCache.delete(oldest);
    }
    this.scenarioCache.set(cacheKey, scenario);
    return scenario;
  }

  private getScenarioForSession(sessionRow: any): Scenario {
    const cacheKey = `${sessionRow.id}:${sessionRow.scenario_version || 1}:${sessionRow.scenario_id}`;
    const hit = this.scenarioCache.get(cacheKey);
    if (hit) {
      this.scenarioCache.delete(cacheKey);
      this.scenarioCache.set(cacheKey, hit);
      return hit;
    }

    if (sessionRow.scenario_snapshot_json) {
      try {
        return this.cacheScenario(cacheKey, JSON.parse(sessionRow.scenario_snapshot_json) as Scenario);
      } catch {
        // Fallback below
      }
    }
    const verRow = db.prepare(`
      SELECT scenario_json FROM scenario_versions
      WHERE scenario_id = ? AND version = ?
      LIMIT 1
    `).get(sessionRow.scenario_id, sessionRow.scenario_version || 1) as { scenario_json: string } | undefined;
    if (verRow?.scenario_json) {
      try {
        return this.cacheScenario(cacheKey, JSON.parse(verRow.scenario_json) as Scenario);
      } catch {
        // Fallback below
      }
    }
    return this.cacheScenario(
      cacheKey,
      scenarioManager.getScenario(sessionRow.scenario_id) ||
        BUILT_IN_SCENARIOS.find((s) => s.id === sessionRow.scenario_id) ||
        SCENARIO_PATROL_AMBUSH
    );
  }

  public listReplayableSessions(allowedSessionIds?: Set<string>): any[] {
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

    const filtered = allowedSessionIds
      ? rows.filter((r) => allowedSessionIds.has(r.id))
      : rows;

    return filtered.map((r) => ({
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

  public getReplayMetadata(
    sessionId: string,
    viewer?: { isDirector: boolean; role: PlayerRole }
  ): ReplayMetadata | null {
    const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId) as any;
    if (!session) return null;

    const isDirector = viewer ? viewer.isDirector : true;
    const viewerRole = viewer?.role;

    const decisions = db.prepare(`
      SELECT id, tick, role, decision_type, rationale, confidence, information_quality
      FROM decisions
      WHERE session_id = ?
      ORDER BY tick ASC
    `).all(sessionId) as any[];

    const injects = isDirector
      ? (db.prepare(`
          SELECT id, trigger_tick, type, parameters_json, description
          FROM injects
          WHERE session_id = ?
          ORDER BY trigger_tick ASC
        `).all(sessionId) as any[])
      : [];

    const probes = db.prepare(`
      SELECT id, probe_id, tick, question, level, response_text, score, role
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

    const visibleDecisions = isDirector || !viewerRole
      ? decisions
      : decisions.filter((d) => d.role === viewerRole);

    const visibleProbes = isDirector || !viewerRole
      ? probes
      : probes.filter((p) => p.role === viewerRole);

    const visibleMessages = isDirector || !viewerRole
      ? messages
      : messages.filter((m) => m.from_role === viewerRole || m.to_role === viewerRole || m.to_role === 'ALL');

    return {
      sessionId: session.id,
      name: session.name,
      scenarioId: session.scenario_id,
      scenarioTitle: session.scenario_title,
      seed: session.seed,
      currentTick: session.current_tick,
      totalTicks: Math.max(session.current_tick || 0, 1),
      maxTicks: session.max_ticks,
      status: session.status,
      startedAt: session.started_at,
      endedAt: session.ended_at,
      markers: {
        decisions: visibleDecisions.map((d) => ({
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
        probes: visibleProbes.map((p) => ({
          id: p.id,
          probeId: p.probe_id,
          tick: p.tick,
          question: p.question,
          level: p.level,
          responseText: p.response_text,
          score: p.score,
          role: p.role,
        })),
        messages: visibleMessages.map((m) => ({
          id: m.id,
          sentAtTick: m.sent_at_tick,
          deliveredAtTick: m.delivered_at_tick,
          fromRole: m.from_role,
          toRole: m.to_role,
          status: m.status,
        })),
        adaptations: (
          db
            .prepare(
              isDirector
                ? 'SELECT * FROM adaptation_events WHERE session_id = ? ORDER BY tick ASC, created_at ASC'
                : "SELECT * FROM adaptation_events WHERE session_id = ? AND approval_status IN ('APPROVED', 'APPLIED') ORDER BY tick ASC, created_at ASC"
            )
            .all(sessionId) as any[]
        ).map((a) => ({
          id: a.id,
          tick: a.tick,
          actionType: a.action_type,
          previousLevel: a.previous_level,
          appliedLevel: a.applied_level,
          policyMode: a.policy_mode,
          approvalStatus: a.approval_status,
          reason: a.reason,
        })),
      },
    };
  }

  /**
   * Deterministically reconstruct simulation state at targetTick.
   * Enforces role security: only WHITE_CELL_DIRECTOR / INSTRUCTOR may receive groundTruth or switch to other roles' perspectives.
   */
  public seekToTick(
    sessionId: string,
    targetTick: number,
    options: {
      role?: PlayerRole;
      callerRole?: string;
      isInstructor?: boolean;
    } = {}
  ): ReplayStateResponse {
    const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId) as any;
    if (!session) throw new Error('Session not found');

    const callerRole = options.callerRole || 'OBSERVER';
    const isCallerDirector = options.isInstructor || callerRole === 'WHITE_CELL_DIRECTOR';
    const requestedRole: PlayerRole = options.role || (callerRole as PlayerRole);

    // Security Gate 1: Ground truth is strictly restricted to White Cell Director / Instructor
    if ((requestedRole === 'WHITE_CELL_DIRECTOR' || (requestedRole as string) === 'GROUND_TRUTH') && !isCallerDirector) {
      throw new Error('UNAUTHORIZED: Historical ground truth is restricted to White Cell Director.');
    }

    // Security Gate 2: Non-directors cannot inspect another participant's perspective
    if (!isCallerDirector && requestedRole !== callerRole) {
      throw new Error('UNAUTHORIZED: Trainees and observers may only replay their own authorized perspective.');
    }

    const scenario = this.getScenarioForSession(session);
    const maxTick = Math.max(0, session.current_tick);
    const clampedTick = Math.max(0, Math.min(targetTick, maxTick));

    // Get or reconstruct snapshot at clampedTick (reads cached snapshot directly without cloning terrain again)
    const snapshot = this.getOrReconstructSnapshot(session, scenario, clampedTick);

    const isWhiteCell = requestedRole === 'WHITE_CELL_DIRECTOR';
    const liveLinks = snapshot.commGraph?.links || [];
    const liveNodes = snapshot.commGraph?.nodes || [];
    const beliefTracks = !isWhiteCell ? (snapshot.beliefs?.[requestedRole] || []) : [];

    let accuracy = 1;
    if (!isWhiteCell) {
      if (beliefTracks.length === 0) {
        accuracy = 0;
      } else {
        const truthById = new Map<string, { x: number; y: number }>();
        for (const ent of snapshot.entities || []) {
          if (ent.isAlive && ent.position) {
            truthById.set(ent.id, ent.position);
          }
        }
        let sum = 0;
        let matched = 0;
        for (const track of beliefTracks as any[]) {
          const truthPos = truthById.get(track.entityId);
          if (!truthPos || !track.positionEstimate) continue;
          const dx = track.positionEstimate.x - truthPos.x;
          const dy = track.positionEstimate.y - truthPos.y;
          const dist = Math.sqrt(dx * dx + dy * dy);
          sum += 1 - Math.min(1, dist / 10);
          matched++;
        }
        accuracy = matched > 0 ? sum / matched : 0;
      }
    }
    const divergence = !isWhiteCell ? Math.max(0, Math.min(1, 1 - accuracy)) : 0;

    // Retrieve historical messages delivered to requestedRole up to clampedTick
    let historicalMessages: any[] = [];
    if (!isWhiteCell && requestedRole !== 'OBSERVER') {
      historicalMessages = db.prepare(`
        SELECT * FROM messages
        WHERE session_id = ?
          AND (
            ((to_role = ? OR to_role = 'ALL') AND (status != 'PENDING' OR delivered_at_tick <= ?) AND sent_at_tick <= ?)
            OR (from_role = ? AND sent_at_tick <= ?)
          )
        ORDER BY sent_at_tick DESC LIMIT 50
      `).all(sessionId, requestedRole, clampedTick, clampedTick, requestedRole, clampedTick) as any[];
    }

    // Historical context markers at clampedTick — filtered strictly by caller role!
    const decisionAtTick = isWhiteCell
      ? (db.prepare('SELECT * FROM decisions WHERE session_id = ? AND tick = ? LIMIT 1').get(sessionId, clampedTick) as any)
      : (db.prepare('SELECT * FROM decisions WHERE session_id = ? AND tick = ? AND role = ? LIMIT 1').get(sessionId, clampedTick, requestedRole) as any);

    const injectAtTick = isWhiteCell
      ? (db.prepare('SELECT * FROM injects WHERE session_id = ? AND trigger_tick = ? LIMIT 1').get(sessionId, clampedTick) as any)
      : null; // Never expose hidden White Cell inject causes to trainees during replay

    const probeAtTick = isWhiteCell
      ? (db.prepare('SELECT * FROM probe_responses WHERE session_id = ? AND tick = ? LIMIT 1').get(sessionId, clampedTick) as any)
      : (db.prepare('SELECT id, session_id, probe_id, role, tick, question, level, response_text, response_time_ms, score FROM probe_responses WHERE session_id = ? AND tick = ? AND role = ? LIMIT 1').get(sessionId, clampedTick, requestedRole) as any);

    const cfgRow = db.prepare('SELECT baseline_level, policy_mode FROM session_adaptive_configs WHERE session_id = ?').get(sessionId) as
      | { baseline_level: AdaptiveDifficultyLevel; policy_mode: AdaptivePolicyMode }
      | undefined;
    const baselineLevel: AdaptiveDifficultyLevel =
      cfgRow?.baseline_level || mapScenarioPresetToDifficulty(scenario.difficultyPreset);

    const visibleAdaptationsUpToTick = (
      db
        .prepare(
          "SELECT id, tick, action_type, previous_level, applied_level, policy_mode, reason FROM adaptation_events WHERE session_id = ? AND approval_status IN ('APPROVED', 'APPLIED') AND tick <= ? ORDER BY tick ASC, created_at ASC"
        )
        .all(sessionId, clampedTick) as any[]
    ).map((a) => ({
      id: a.id,
      tick: a.tick,
      actionType: a.action_type,
      previousLevel: a.previous_level,
      appliedLevel: a.applied_level,
      policyMode: a.policy_mode,
      reason: a.reason,
    }));

    const reconstructedAdaptiveState = snapshot.adaptiveState || {
      level: baselineLevel,
      policyMode: cfgRow?.policy_mode || 'STANDARD',
      frozen: false,
    };

    const response: ReplayStateResponse = {
      sessionId,
      scenarioTitle: scenario.name,
      tick: clampedTick,
      maxTicks: session.max_ticks,
      role: requestedRole,
      isReplay: true,
      divergence,
      beliefTracks,
      commLinks: liveLinks,
      messages: historicalMessages,
      adaptiveState: {
        level: reconstructedAdaptiveState.level,
        policyMode: reconstructedAdaptiveState.policyMode,
        frozen: reconstructedAdaptiveState.frozen,
        baselineLevel,
        degradationProfile: snapshot.degradationProfile || null,
        eventsUpToTick: visibleAdaptationsUpToTick,
      },
      decisionAtTick: decisionAtTick || null,
      injectAtTick: injectAtTick || null,
      probeAtTick: probeAtTick || null,
    };

    if (isWhiteCell) {
      response.groundTruth = {
        entities: snapshot.entities || [],
        commLinks: liveLinks,
        commNodes: liveNodes,
      };
    }

    return response;
  }

  private getOrReconstructSnapshot(
    session: any,
    scenario: Scenario,
    targetTick: number
  ): SerializedWorldSnapshot {
    const cacheKey = `${session.id}:${targetTick}`;
    const cached = this.snapshotCache.get(cacheKey);
    if (cached) {
      // Maintain true LRU order
      this.snapshotCache.delete(cacheKey);
      this.snapshotCache.set(cacheKey, cached);
      return cached;
    }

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
      } catch {
        engine.start(session.id);
        currentTick = 0;
      }
    } else {
      engine.start(session.id);
      currentTick = 0;
    }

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

    const messages = db.prepare(`
      SELECT id, sent_at_tick, from_role, to_role, content, pace_tier
      FROM messages
      WHERE session_id = ? AND sent_at_tick > ? AND sent_at_tick <= ?
      ORDER BY sent_at_tick ASC
    `).all(session.id, currentTick, targetTick) as Array<{
      id: string;
      sent_at_tick: number;
      from_role: string;
      to_role: string;
      content: string;
      pace_tier?: string;
    }>;

    const cfgRow = db
      .prepare('SELECT baseline_level, custom_params_json, baseline_profile_json FROM session_adaptive_configs WHERE session_id = ?')
      .get(session.id) as { baseline_level?: AdaptiveDifficultyLevel; custom_params_json?: string; baseline_profile_json?: string } | undefined;
    let customParams: Record<string, any> = {};
    let baselineProfile: Scenario['degradationProfile'] = scenario.degradationProfile;
    try {
      if (cfgRow?.custom_params_json) customParams = JSON.parse(cfgRow.custom_params_json);
      if (cfgRow?.baseline_profile_json) {
        const parsed = JSON.parse(cfgRow.baseline_profile_json);
        if (parsed?.delay) baselineProfile = parsed;
      }
    } catch {}

    const appliedAdaptations = db.prepare(`
      SELECT tick, action_type, applied_level, policy_mode
      FROM adaptation_events
      WHERE session_id = ? AND approval_status IN ('APPROVED', 'APPLIED')
        AND tick >= ? AND tick <= ?
      ORDER BY tick ASC, created_at ASC
    `).all(session.id, snapshotRow ? currentTick + 1 : 0, targetTick) as Array<{
      tick: number;
      action_type: string;
      applied_level: AdaptiveDifficultyLevel;
      policy_mode: AdaptivePolicyMode;
    }>;

    const applyAdaptationEvent = (ev: (typeof appliedAdaptations)[number]) => {
      if (ev.action_type === 'RESET_BASELINE') {
        engine.applyAdaptiveProfile(baselineProfile, {
          level: ev.applied_level,
          policyMode: ev.policy_mode,
          frozen: false,
        });
      } else if (ev.action_type === 'FREEZE' || ev.action_type === 'UNFREEZE') {
        engine.applyAdaptiveProfile(engine.getScenario().degradationProfile, {
          level: engine.getAdaptiveState().level,
          policyMode: ev.policy_mode,
          frozen: ev.action_type === 'FREEZE',
        });
      } else {
        const params = resolveDifficultyParameters(ev.applied_level, customParams);
        const profile = mapParametersToDegradationProfile(scenario.degradationProfile, params);
        engine.applyAdaptiveProfile(profile, {
          level: ev.applied_level,
          policyMode: ev.policy_mode,
          frozen: engine.getAdaptiveState().frozen,
        });
      }
    };

    if (!snapshotRow) {
      for (const ev of appliedAdaptations.filter((a) => a.tick === 0)) {
        applyAdaptationEvent(ev);
      }
    }

    const links = scenario.commLinks || [];

    while (currentTick < targetTick) {
      currentTick++;

      for (const ev of appliedAdaptations.filter((a) => a.tick === currentTick)) {
        applyAdaptationEvent(ev);
      }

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

      const atTickMsgs = messages.filter((m) => m.sent_at_tick === currentTick);
      for (const msg of atTickMsgs) {
        const pace = msg.pace_tier || 'PRIMARY';
        const link = links.find((l) => l.paceTier === pace) || links[0];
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
          link?.id || 'default-link',
          session.id
        );
      }

      engine.tick(session.id);
    }

    const reconstructed = engine.exportSerializableSnapshot();

    if (this.snapshotCache.size >= this.maxCacheSize) {
      const firstKey = this.snapshotCache.keys().next().value;
      if (firstKey) this.snapshotCache.delete(firstKey);
    }
    this.snapshotCache.set(cacheKey, reconstructed);

    return reconstructed;
  }
}

export const replayManager = new ReplayManager();
