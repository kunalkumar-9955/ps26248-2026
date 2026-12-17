import type { WebSocket } from 'ws';
import {
  SimulationEngine,
  SCENARIO_PATROL_AMBUSH,
} from '@ps26248/engine';
import type { Scenario, PlayerRole, TimedInject, Message, SimEvent } from '@ps26248/schema';
import { performance } from 'node:perf_hooks';
import { db, withSqliteRetry } from './db.js';
import { scenarioManager } from './scenario_manager.js';
import { replayManager } from './replay_manager.js';
import { logger, toSafeErrorDetails } from './logger.js';

export interface ConnectedClient {
  userId: string;
  role: PlayerRole;
  ws: WebSocket;
}

export interface ActiveSession {
  id: string;
  name: string;
  scenario: Scenario;
  scenarioVersion: number;
  engine: SimulationEngine;
  timer: NodeJS.Timeout | null;
  tickRateMs: number;
  status: 'CREATED' | 'RUNNING' | 'PAUSED' | 'COMPLETED';
  clients: Map<string, ConnectedClient>; // wsId -> client
  nextServerSeq: number;
  divergenceHistory: Array<{
    tick: number;
    divergenceByRole: Record<string, number>;
  }>;
}

const DEFAULT_ROLES: PlayerRole[] = [
  'HQ_COMMANDER',
  'LAND_COMMANDER',
  'AIR_CONTROLLER',
  'MARITIME_OFFICER',
  'CYBER_EW_SPECIALIST',
];

const MAX_DIVERGENCE_HISTORY = 3600;
const MAX_COMPLETED_IN_MEMORY_SESSIONS = parseInt(process.env.PS26248_MAX_COMPLETED_SESSIONS || '40', 10);

export interface RecoverySummary {
  recoveredAt: string;
  restoredSessionsCount: number;
  interruptedSessionIds: string[];
  prunedIdempotencyRecords: number;
}

export class SessionManager {
  private sessions = new Map<string, ActiveSession>();
  private completionListeners: Array<(sessionId: string) => void> = [];
  private tickListeners: Array<(sessionId: string, tick: number) => void> = [];
  private recoverySummary: RecoverySummary = {
    recoveredAt: new Date().toISOString(),
    restoredSessionsCount: 0,
    interruptedSessionIds: [],
    prunedIdempotencyRecords: 0,
  };
  private tickHealth = {
    totalTicksExecuted: 0,
    lastTickDurationMs: 0,
    maxTickDurationMs: 0,
    avgTickDurationMs: 0,
    lastTickAt: null as string | null,
    evictedCompletedSessions: 0,
  };

  public onSessionCompleted(cb: (sessionId: string) => void): void {
    this.completionListeners.push(cb);
  }

  public onSessionTick(cb: (sessionId: string, tick: number) => void): void {
    this.tickListeners.push(cb);
  }

  constructor() {
    // Call sessionManager.init() after initDatabase().
  }

  /** Call once after initDatabase() (or after DB restore) to restore persisted sessions from disk. */
  public init(): void {
    this.stopAllTimers();
    this.sessions.clear();
    this.recoverySummary = {
      recoveredAt: new Date().toISOString(),
      restoredSessionsCount: 0,
      interruptedSessionIds: [],
      prunedIdempotencyRecords: 0,
    };
    this.restoreSessionsFromDb();
  }

  public getRecoverySummary(): RecoverySummary {
    return {
      ...this.recoverySummary,
      interruptedSessionIds: [...this.recoverySummary.interruptedSessionIds],
    };
  }

  public recordPrunedIdempotencyCount(count: number): void {
    this.recoverySummary.prunedIdempotencyRecords += count;
  }

  public getRuntimeMetrics() {
    let runningCount = 0;
    let pausedCount = 0;
    let completedCount = 0;
    let totalInMemoryEvents = 0;
    let totalWsClientsInSessions = 0;
    for (const s of this.sessions.values()) {
      if (s.status === 'RUNNING') runningCount++;
      else if (s.status === 'PAUSED') pausedCount++;
      else if (s.status === 'COMPLETED') completedCount++;
      totalInMemoryEvents += s.engine.getEventStore().count();
      totalWsClientsInSessions += s.clients.size;
    }
    return {
      activeSessionsInMemory: this.sessions.size,
      runningSessionsCount: runningCount,
      pausedSessionsCount: pausedCount,
      completedSessionsCount: completedCount,
      totalInMemoryEvents,
      totalWsClientsInSessions,
      ...this.tickHealth,
      replayCacheClearedEvents: 0,
    };
  }

  /**
   * Persist snapshots & pause active sessions cleanly prior to process termination.
   */
  public gracefulShutdownFlush(): { pausedSessions: string[]; snapshotsSaved: number } {
    this.stopAllTimers();
    const pausedSessions: string[] = [];
    let snapshotsSaved = 0;
    for (const s of this.sessions.values()) {
      if (s.status === 'RUNNING' || s.status === 'PAUSED') {
        try {
          this.persistSnapshot(s);
          snapshotsSaved++;
        } catch {}
      }
      if (s.status === 'RUNNING') {
        s.status = 'PAUSED';
        try {
          db.prepare('UPDATE sessions SET status = ?, current_tick = ? WHERE id = ?').run(
            'PAUSED',
            s.engine.getCurrentTick(),
            s.id
          );
          db.prepare("UPDATE rooms SET status = 'PAUSED' WHERE session_id = ? AND status = 'RUNNING'").run(s.id);
          pausedSessions.push(s.id);
        } catch {}
      }
    }
    return { pausedSessions, snapshotsSaved };
  }

  private pruneCompletedSessionsIfNeeded(): void {
    const completedIds: string[] = [];
    for (const s of this.sessions.values()) {
      if (s.status === 'COMPLETED' && s.clients.size === 0) {
        completedIds.push(s.id);
      }
    }
    while (completedIds.length > MAX_COMPLETED_IN_MEMORY_SESSIONS) {
      const oldestId = completedIds.shift();
      if (!oldestId) break;
      const sess = this.sessions.get(oldestId);
      if (sess?.timer) clearTimeout(sess.timer);
      this.sessions.delete(oldestId);
      this.tickHealth.evictedCompletedSessions++;
    }
  }

  public stopAllTimers(): void {
    for (const session of this.sessions.values()) {
      if (session.timer) {
        clearTimeout(session.timer);
        session.timer = null;
      }
    }
  }

  private resolveScenarioForCreate(scenarioId: string): { scenario: Scenario; version: number } {
    // Prefer latest immutable published version snapshot if custom scenario has been published
    const verRow = db.prepare(`
      SELECT version, scenario_json FROM scenario_versions
      WHERE scenario_id = ?
      ORDER BY version DESC LIMIT 1
    `).get(scenarioId) as { version: number; scenario_json: string } | undefined;

    if (verRow?.scenario_json) {
      try {
        const parsed = JSON.parse(verRow.scenario_json) as Scenario;
        return { scenario: parsed, version: verRow.version };
      } catch {
        // Fallback to active draft/built-in
      }
    }

    const found = scenarioManager.getScenario(scenarioId) || SCENARIO_PATROL_AMBUSH;
    return { scenario: structuredClone(found), version: found.version || 1 };
  }

  private restoreSessionsFromDb(): void {
    const rows = db.prepare('SELECT * FROM sessions WHERE status IN (?, ?, ?, ?)').all('CREATED', 'RUNNING', 'PAUSED', 'COMPLETED') as Array<{
      id: string;
      name: string;
      scenario_id: string;
      scenario_version?: number;
      scenario_snapshot_json?: string | null;
      status: string;
      seed: number;
      current_tick: number;
      max_ticks: number;
      tick_rate_ms: number;
    }>;

    for (const row of rows) {
      let scenario: Scenario | undefined;
      if (row.scenario_snapshot_json) {
        try {
          scenario = JSON.parse(row.scenario_snapshot_json) as Scenario;
        } catch {
          scenario = undefined;
        }
      }
      if (!scenario) {
        scenario = this.resolveScenarioForCreate(row.scenario_id).scenario;
      }

      const engine = new SimulationEngine(scenario, DEFAULT_ROLES, String(row.seed));

      // Prefer restoring from nearest persisted snapshot <= current_tick
      const snapRow = db.prepare(`
        SELECT tick, snapshot_json FROM session_snapshots
        WHERE session_id = ? AND tick <= ?
        ORDER BY tick DESC LIMIT 1
      `).get(row.id, row.current_tick) as { tick: number; snapshot_json: string } | undefined;

      let restoredTick = 0;
      if (snapRow) {
        try {
          const snap = JSON.parse(snapRow.snapshot_json);
          engine.restoreFromSerializableSnapshot(snap);
          restoredTick = snapRow.tick;
        } catch (err) {
          logger.warn('DB', 'SNAPSHOT_CORRUPT_FALLBACK', 'Corrupt snapshot on session restore; replaying from tick 0', {
            sessionId: row.id,
            details: toSafeErrorDetails(err),
          });
          restoredTick = 0;
        }
      }

      if (row.current_tick > restoredTick || row.status === 'RUNNING') {
        if (engine.getStatus() !== 'RUNNING') {
          engine.start(row.id);
        }
        // Apply any persisted injects between restoredTick and row.current_tick
        const injects = db.prepare(`
          SELECT id, trigger_tick, type, parameters_json, description
          FROM injects
          WHERE session_id = ? AND trigger_tick > ? AND trigger_tick <= ?
          ORDER BY trigger_tick ASC
        `).all(row.id, restoredTick, row.current_tick) as Array<{
          id: string;
          trigger_tick: number;
          type: string;
          parameters_json: string;
          description: string;
        }>;

        for (let t = restoredTick + 1; t <= row.current_tick; t++) {
          for (const inj of injects) {
            if (inj.trigger_tick === t) {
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
                row.id
              );
            }
          }
          engine.tick(row.id);
        }
      }

      // If process crashed while RUNNING, restore safely in PAUSED state so ticks do not drift unattended
      const safeStatus: ActiveSession['status'] =
        row.status === 'RUNNING' ? 'PAUSED' : (row.status as ActiveSession['status']);

      // Synchronize engine status & persisted EMCON posture with restored SQLite session status
      if (safeStatus !== 'RUNNING' && engine.getStatus() === 'RUNNING') {
        if (safeStatus === 'COMPLETED') {
          engine.stop(row.id);
        } else {
          engine.pause(row.id);
        }
      }
      const persistedEmcon = (row as any).emcon_mode as 'ACTIVE' | 'REDUCED' | 'SILENT' | undefined;
      if (persistedEmcon && ['ACTIVE', 'REDUCED', 'SILENT'].includes(persistedEmcon) && engine.getEmconState() !== persistedEmcon) {
        engine.setEmconState(persistedEmcon, row.id, 'SYSTEM_RECOVERY');
      }

      if (row.status === 'RUNNING') {
        db.prepare('UPDATE sessions SET status = ? WHERE id = ?').run('PAUSED', row.id);
        db.prepare("UPDATE rooms SET status = 'PAUSED' WHERE session_id = ? AND status = 'RUNNING'").run(row.id);
        this.recoverySummary.interruptedSessionIds.push(row.id);
        logger.info('SIM_ENGINE', 'SESSION_RECOVERED_PAUSED', 'Previously running session recovered cleanly in PAUSED state', {
          sessionId: row.id,
          details: { restoredTick: engine.getCurrentTick() },
        });
      }

      this.sessions.set(row.id, {
        id: row.id,
        name: row.name,
        scenario,
        scenarioVersion: row.scenario_version || 1,
        engine,
        timer: null,
        tickRateMs: row.tick_rate_ms || 1000,
        status: safeStatus,
        clients: new Map(),
        nextServerSeq: Math.max(1, (row.current_tick || 0) + 1),
        divergenceHistory: [],
      });
      this.recoverySummary.restoredSessionsCount++;
    }
    this.pruneCompletedSessionsIfNeeded();
  }

  public getScenarioById(id: string): Scenario | undefined {
    return scenarioManager.getScenario(id) || SCENARIO_PATROL_AMBUSH;
  }

  public getAllScenarios(): Scenario[] {
    const summaries = scenarioManager.listScenarios();
    return summaries.map((s) => scenarioManager.getScenario(s.id)!).filter(Boolean);
  }

  public createSession(options: {
    name: string;
    scenarioId: string;
    seed?: number;
    tickRateMs?: number;
    createdBy: string;
    curriculumId?: string | null | undefined;
    curriculumVersion?: number | null | undefined;
    exerciseId?: string | null | undefined;
  }): ActiveSession {
    const resolved = this.resolveScenarioForCreate(options.scenarioId);
    const scenario = resolved.scenario;
    const sessionId = 'ses-' + Math.random().toString(36).substring(2, 9);
    const seed = options.seed ?? Math.floor(Math.random() * 100000);
    const tickRateMs = Math.max(100, Math.min(10000, options.tickRateMs ?? 1000));

    const engine = new SimulationEngine(scenario, DEFAULT_ROLES, String(seed));

    const session: ActiveSession = {
      id: sessionId,
      name: options.name,
      scenario,
      scenarioVersion: resolved.version,
      engine,
      timer: null,
      tickRateMs,
      status: 'CREATED',
      clients: new Map(),
      nextServerSeq: 1,
      divergenceHistory: [],
    };

    this.sessions.set(sessionId, session);

    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO sessions (
        id, name, scenario_id, scenario_version, scenario_snapshot_json, scenario_title,
        status, seed, current_tick, max_ticks, tick_rate_ms, created_by, created_at,
        curriculum_id, curriculum_version, exercise_id
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      sessionId,
      options.name,
      scenario.id,
      resolved.version,
      JSON.stringify(scenario),
      scenario.name,
      'CREATED',
      seed,
      0,
      scenario.maxDurationTicks,
      tickRateMs,
      options.createdBy,
      now,
      options.curriculumId || null,
      options.curriculumVersion || null,
      options.exerciseId || null
    );

    logger.info('SIM_ENGINE', 'SESSION_CREATED', `Created exercise session ${sessionId}`, {
      sessionId,
      details: { scenarioId: scenario.id, scenarioVersion: resolved.version, seed },
    });

    return session;
  }

  public getSession(id: string): ActiveSession | undefined {
    return this.sessions.get(id);
  }

  public listSessions(): Array<{
    id: string;
    name: string;
    scenarioId: string;
    scenarioTitle: string;
    status: string;
    currentTick: number;
    maxTicks: number;
    clientCount: number;
  }> {
    return Array.from(this.sessions.values()).map((s) => ({
      id: s.id,
      name: s.name,
      scenarioId: s.scenario.id,
      scenarioTitle: s.scenario.name,
      status: s.status,
      currentTick: s.engine.getCurrentTick(),
      maxTicks: s.scenario.maxDurationTicks,
      clientCount: s.clients.size,
    }));
  }

  public addClient(sessionId: string, clientKey: string, client: ConnectedClient): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    session.clients.set(clientKey, client);
    this.sendStateToClient(session, client);
  }

  public removeClient(sessionId: string, clientKey: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    session.clients.delete(clientKey);
  }

  public startSession(id: string): void {
    const session = this.sessions.get(id);
    if (!session || session.status === 'RUNNING' || session.status === 'COMPLETED') return;

    session.status = 'RUNNING';
    const startEvt = session.engine.start(id);
    this.persistEvent(id, startEvt);
    this.persistSnapshot(session);
    db.prepare('UPDATE sessions SET status = ?, started_at = coalesce(started_at, ?) WHERE id = ?').run(
      'RUNNING',
      new Date().toISOString(),
      id
    );

    this.scheduleNextTick(session);
    this.broadcastSessionMeta(session);
  }

  public pauseSession(id: string): void {
    const session = this.sessions.get(id);
    if (!session || session.status !== 'RUNNING') return;

    if (session.timer) {
      clearTimeout(session.timer);
      session.timer = null;
    }

    session.status = 'PAUSED';
    const pauseEvt = session.engine.pause(id);
    this.persistEvent(id, pauseEvt);
    this.persistSnapshot(session);
    db.prepare('UPDATE sessions SET status = ?, current_tick = ? WHERE id = ?').run(
      'PAUSED',
      session.engine.getCurrentTick(),
      id
    );
    this.broadcastSessionMeta(session);
  }

  public stepSession(id: string): void {
    const session = this.sessions.get(id);
    if (!session || session.status === 'COMPLETED') return;

    const wasRunning = session.engine.getStatus() === 'RUNNING';
    if (!wasRunning) {
      session.engine.start(id);
    }
    this.executeTick(session);
    const statusAfterTick: string = session.status;
    if (statusAfterTick !== 'RUNNING' && statusAfterTick !== 'COMPLETED') {
      session.engine.pause(id);
    }
    this.persistSnapshot(session);
  }

  public setTickRate(id: string, rateMs: number): void {
    const session = this.sessions.get(id);
    if (!session) return;
    session.tickRateMs = Math.max(100, Math.min(10000, rateMs));
    db.prepare('UPDATE sessions SET tick_rate_ms = ? WHERE id = ?').run(session.tickRateMs, id);
  }

  private scheduleNextTick(session: ActiveSession): void {
    if (session.status !== 'RUNNING') return;

    session.timer = setTimeout(() => {
      try {
        this.executeTick(session);
      } catch (err) {
        logger.error('SIM_ENGINE', 'SIM_TICK_FAILED', 'Simulation tick failed; pausing session safely', {
          sessionId: session.id,
          details: toSafeErrorDetails(err),
        });
        this.pauseSession(session.id);
        return;
      }
      if (session.status === 'RUNNING') {
        this.scheduleNextTick(session);
      }
    }, session.tickRateMs);
  }

  public completeSession(id: string): ActiveSession | null {
    const session = this.sessions.get(id);
    if (!session) return null;
    this.finalizeSessionCompletion(session);
    return session;
  }

  private finalizeSessionCompletion(session: ActiveSession): void {
    const currentTick = session.engine.getCurrentTick();
    if (session.timer) clearTimeout(session.timer);
    session.timer = null;
    session.status = 'COMPLETED';

    this.persistSnapshot(session);
    const stopEvt = session.engine.stop(session.id);
    this.persistEvent(session.id, stopEvt);

    const now = new Date().toISOString();
    db.prepare('UPDATE sessions SET status = ?, current_tick = ?, ended_at = ? WHERE id = ?').run(
      'COMPLETED',
      currentTick,
      now,
      session.id
    );
    db.prepare("UPDATE rooms SET status = 'COMPLETED', updated_at = ? WHERE session_id = ?").run(
      now,
      session.id
    );

    for (const cb of this.completionListeners) {
      try {
        cb(session.id);
      } catch (err) {
        logger.warn('SIM_ENGINE', 'COMPLETION_HOOK_ERROR', 'Post-completion hook warning', {
          sessionId: session.id,
          details: toSafeErrorDetails(err),
        });
      }
    }

    this.broadcastSessionMeta(session);
    this.pruneCompletedSessionsIfNeeded();
  }

  private executeTick(session: ActiveSession): void {
    const t0 = performance.now();
    const currentTick = session.engine.getCurrentTick();
    if (currentTick >= session.scenario.maxDurationTicks) {
      this.finalizeSessionCompletion(session);
      return;
    }

    // Step engine
    const tickResult = session.engine.tick(session.id);
    const newTick = session.engine.getCurrentTick();

    // Persist generated events in batch transaction for optimal SQLite throughput
    if (tickResult.events && tickResult.events.length > 0) {
      this.persistEventsBatch(session.id, tickResult.events);
    }

    // Periodic snapshot every 25 ticks
    if (newTick % 25 === 0) {
      this.persistSnapshot(session);
    }

    // Expire delayed pending messages past TTL before processing arrivals
    try {
      withSqliteRetry(() => {
        db.prepare(`
          UPDATE messages
          SET status = 'EXPIRED', loss_reason = 'TTL_EXPIRED'
          WHERE session_id = ? AND status = 'PENDING' AND expires_at_tick IS NOT NULL AND expires_at_tick <= ? AND (delivered_at_tick IS NULL OR delivered_at_tick > ?)
        `).run(session.id, newTick, newTick);
      });
    } catch (err) {
      logger.warn('DB', 'MSG_EXPIRY_UPDATE_FAILED', 'Failed to update expired messages', {
        sessionId: session.id,
        details: toSafeErrorDetails(err),
      });
    }

    // Mark arrived messages as DELIVERED
    try {
      withSqliteRetry(() => {
        db.prepare(`
          UPDATE messages
          SET status = 'DELIVERED'
          WHERE session_id = ? AND status = 'PENDING' AND delivered_at_tick <= ?
        `).run(session.id, newTick);
      });
    } catch (err) {
      logger.warn('DB', 'MSG_DELIVERY_UPDATE_FAILED', 'Failed to update delivered messages', {
        sessionId: session.id,
        details: toSafeErrorDetails(err),
      });
    }

    // Track divergence metrics (bounded)
    const divRecord: Record<string, number> = {};
    for (const r of DEFAULT_ROLES) {
      const acc = session.engine.getBeliefAccuracy(r);
      divRecord[r] = Math.max(0, Math.min(1, 1 - acc));
    }
    session.divergenceHistory.push({
      tick: newTick,
      divergenceByRole: divRecord,
    });
    if (session.divergenceHistory.length > MAX_DIVERGENCE_HISTORY) {
      session.divergenceHistory.shift();
    }

    if (newTick % 5 === 0 || newTick >= session.scenario.maxDurationTicks) {
      withSqliteRetry(() => {
        db.prepare('UPDATE sessions SET current_tick = ? WHERE id = ?').run(newTick, session.id);
      });
    }

    for (const cb of this.tickListeners) {
      try {
        cb(session.id, newTick);
      } catch {
        // Non-blocking safeguard: adaptive inspection errors must never stall simulation tick loop
      }
    }

    // Record bounded tick execution health telemetry
    const dt = Math.round((performance.now() - t0) * 1000) / 1000;
    this.tickHealth.totalTicksExecuted++;
    this.tickHealth.lastTickDurationMs = dt;
    if (dt > this.tickHealth.maxTickDurationMs) this.tickHealth.maxTickDurationMs = dt;
    this.tickHealth.avgTickDurationMs =
      Math.round(
        ((this.tickHealth.avgTickDurationMs * (this.tickHealth.totalTicksExecuted - 1) + dt) /
          this.tickHealth.totalTicksExecuted) *
          1000
      ) / 1000;
    this.tickHealth.lastTickAt = new Date().toISOString();

    // Check if maxDurationTicks just reached during this tick
    if (newTick >= session.scenario.maxDurationTicks) {
      this.finalizeSessionCompletion(session);
    }

    session.nextServerSeq++;
    for (const client of session.clients.values()) {
      this.sendStateToClient(session, client);
    }
  }

  public sendStateToClient(session: ActiveSession, client: ConnectedClient): void {
    if (client.ws.readyState !== 1) return;

    const isWhiteCell = client.role === 'WHITE_CELL_DIRECTOR';
    const liveLinks = session.engine.getCommGraph().getAllLinks();
    const liveNodes = session.engine.getCommGraph().getAllNodes();

    let payload: any;
    if (isWhiteCell) {
      payload = {
        type: 'GROUND_TRUTH_TICK',
        serverSeq: session.nextServerSeq,
        sessionId: session.id,
        scenarioTitle: session.scenario.name,
        tick: session.engine.getCurrentTick(),
        maxTicks: session.scenario.maxDurationTicks,
        status: session.status,
        emconState: session.engine.getEmconState(),
        groundTruth: {
          entities: session.engine.getGroundTruthEntities(),
        },
        allCommLinks: liveLinks,
        allNodes: liveNodes,
        events: session.engine.getEventStore().getRecent(50),
        divergence: session.divergenceHistory[session.divergenceHistory.length - 1]?.divergenceByRole || {},
      };
    } else {
      const snap = session.engine.snapshot();
      const beliefsMap = snap.beliefSnapshot.get(client.role);
      const playerTracks = beliefsMap ? Array.from(beliefsMap.values()) : [];
      const accuracy = session.engine.getBeliefAccuracy(client.role);
      const divergence = Math.max(0, Math.min(1, 1 - accuracy));

      const currentTick = session.engine.getCurrentTick();
      const msgs =
        client.role === 'OBSERVER'
          ? [] // Observers do not intercept private trainee radio messages
          : db.prepare(`
              SELECT * FROM messages
              WHERE session_id = ?
                AND (
                  ((to_role = ? OR to_role = 'ALL') AND (status != 'PENDING' OR delivered_at_tick <= ?))
                  OR from_role = ?
                )
              ORDER BY sent_at_tick DESC LIMIT 20
            `).all(session.id, client.role, currentTick, client.role);

      payload = {
        type: 'BELIEF_TICK',
        serverSeq: session.nextServerSeq,
        sessionId: session.id,
        scenarioTitle: session.scenario.name,
        tick: currentTick,
        maxTicks: session.scenario.maxDurationTicks,
        status: session.status,
        emconState: session.engine.getEmconState(),
        role: client.role,
        beliefState: {
          tracks: playerTracks,
        },
        divergence,
        commLinks: liveLinks,
        unreadMessages: msgs,
      };
    }

    client.ws.send(JSON.stringify(payload));
  }

  public broadcastSessionMeta(session: ActiveSession): void {
    session.nextServerSeq++;
    const payload = JSON.stringify({
      type: 'SESSION_META',
      serverSeq: session.nextServerSeq,
      sessionId: session.id,
      status: session.status,
      currentTick: session.engine.getCurrentTick(),
      maxTicks: session.scenario.maxDurationTicks,
      tickRateMs: session.tickRateMs,
    });

    for (const client of session.clients.values()) {
      if (client.ws.readyState === 1) {
        client.ws.send(payload);
      }
    }
  }

  public persistEventsBatch(sessionId: string, events: SimEvent[]): void {
    try {
      withSqliteRetry(() => {
        const stmt = db.prepare(`
          INSERT OR IGNORE INTO sim_events (id, session_id, tick, event_type, real_timestamp, actor_id, target_id, payload_json, is_replay, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const now = new Date().toISOString();
        db.exec('BEGIN IMMEDIATE');
        try {
          for (const event of events) {
            stmt.run(
              event.eventId,
              sessionId,
              event.tick,
              event.type,
              event.realTimestamp,
              event.actorId || null,
              event.targetId || null,
              JSON.stringify(event.payload || {}),
              event.isReplay ? 1 : 0,
              now
            );
          }
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      });
    } catch (err) {
      logger.warn('DB', 'EVENT_BATCH_PERSIST_FAILED', 'Failed to persist simulation event batch', {
        sessionId,
        details: toSafeErrorDetails(err),
      });
    }
  }

  public persistEvent(sessionId: string, event: SimEvent): void {
    try {
      db.prepare(`
        INSERT OR IGNORE INTO sim_events (id, session_id, tick, event_type, real_timestamp, actor_id, target_id, payload_json, is_replay, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        event.eventId,
        sessionId,
        event.tick,
        event.type,
        event.realTimestamp,
        event.actorId || null,
        event.targetId || null,
        JSON.stringify(event.payload || {}),
        event.isReplay ? 1 : 0,
        new Date().toISOString()
      );
    } catch (err) {
      logger.warn('DB', 'EVENT_PERSIST_FAILED', 'Failed to persist simulation event', {
        sessionId,
        details: toSafeErrorDetails(err),
      });
    }
  }

  public persistSnapshot(session: ActiveSession): void {
    try {
      const snap = session.engine.exportSerializableSnapshot();
      const snapId = `snap-${session.id}-${snap.tick}`;
      db.prepare(`
        INSERT OR REPLACE INTO session_snapshots (id, session_id, tick, seed, snapshot_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        snapId,
        session.id,
        snap.tick,
        snap.seed,
        JSON.stringify(snap),
        new Date().toISOString()
      );
    } catch (err) {
      logger.warn('DB', 'SNAPSHOT_PERSIST_FAILED', 'Failed to persist session snapshot', {
        sessionId: session.id,
        details: toSafeErrorDetails(err),
      });
    }
  }

  public injectEvent(sessionId: string, inject: TimedInject): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    const triggerTick = inject.triggerTick ?? session.engine.getCurrentTick();
    const evt = session.engine.triggerInject({ ...inject, triggerTick }, sessionId);
    this.persistEvent(sessionId, evt);

    try {
      db.prepare(`
        INSERT OR REPLACE INTO injects (id, session_id, trigger_tick, type, parameters_json, description, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        inject.id || 'inj-' + Date.now(),
        sessionId,
        triggerTick,
        inject.type,
        JSON.stringify(inject.parameters || {}),
        inject.description || (inject as any).label || null,
        new Date().toISOString()
      );
    } catch (err) {
      logger.warn('DB', 'INJECT_PERSIST_FAILED', 'Failed to persist inject', {
        sessionId,
        details: toSafeErrorDetails(err),
      });
    }

    // Push updated link & world state immediately to connected clients
    for (const client of session.clients.values()) {
      this.sendStateToClient(session, client);
    }

    return true;
  }

  public submitDecision(sessionId: string, decision: any): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;

    const decId = decision.id || 'dec-' + Math.random().toString(36).substring(2, 9);
    const now = new Date().toISOString();
    const tick = decision.tick ?? session.engine.getCurrentTick();

    // Compute real telemetry information age from player belief tracks if not already supplied
    const params: Record<string, any> = { ...(decision.parameters || {}) };
    if (params.informationAgeSecs === undefined) {
      const tracks = session.engine.getPlayerBeliefs(decision.role);
      if (tracks.length > 0) {
        const avgAge = tracks.reduce((sum, tr) => sum + Math.max(0, tick - tr.lastUpdateTick), 0) / tracks.length;
        params.informationAgeSecs = Math.round(avgAge * 10) / 10;
      }
    }

    db.prepare(`
      INSERT INTO decisions (id, session_id, user_id, role, tick, decision_type, target_id, parameters_json, rationale, confidence, information_quality, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      decId,
      sessionId,
      decision.authorUserId || decision.userId || 'anonymous',
      decision.role,
      tick,
      decision.decisionType || decision.action || 'ENGAGE',
      decision.targetEntityId || null,
      JSON.stringify(params),
      decision.rationale || decision.rationaleText || '',
      decision.confidence ?? 1.0,
      decision.assessedInfoQuality ?? 1.0,
      now
    );

    const decEvt = session.engine.recordDecision({
      id: decId,
      sessionId,
      tick,
      role: decision.role,
      playerId: decision.authorUserId || decision.userId || 'anonymous',
      action: decision.decisionType || decision.action || 'ENGAGE',
      targetId: decision.targetEntityId,
      parameters: params,
      rationale: decision.rationale || '',
      confidence: decision.confidence ?? 1.0,
      assessedInfoQuality: decision.assessedInfoQuality ?? 1.0,
      createdAt: now,
    } as any, sessionId);
    this.persistEvent(sessionId, decEvt);

    return true;
  }

  public setEmconMode(sessionId: string, mode: 'ACTIVE' | 'REDUCED' | 'SILENT', actorId?: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    const evt = session.engine.setEmconState(mode, sessionId, actorId);
    this.persistEvent(sessionId, evt);
    try {
      db.prepare('UPDATE sessions SET emcon_mode = ? WHERE id = ?').run(mode, sessionId);
    } catch {}
    for (const client of session.clients.values()) {
      this.sendStateToClient(session, client);
    }
    return true;
  }

  public sendMessage(sessionId: string, msg: any): {
    dropped: boolean;
    deliveryTick: number;
    paceTierUsed: string;
    reason?: string | null;
    expiresAtTick?: number | null;
  } {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error('Session not found');

    const requestedPace = msg.paceTier || 'PRIMARY';
    const currentTick = session.engine.getCurrentTick();
    const expiresAtTick: number | null =
      typeof msg.expiresAtTick === 'number'
        ? msg.expiresAtTick
        : typeof msg.ttlTicks === 'number' && msg.ttlTicks > 0
        ? currentTick + msg.ttlTicks
        : null;

    const commGraph = session.engine.getCommGraph();
    const allLinks = commGraph.getAllLinks();

    const isLinkAvailable = (l: any) =>
      commGraph.getLinkStatus(l.id) !== 'DOWN' && (l.jammingLevel ?? 0) < 0.85;

    // Enforce strict EMCON Silence if enabled for non-emergency transmissions
    if (session.engine.getEmconState() === 'SILENT' && msg.type !== 'EMERGENCY' && requestedPace !== 'EMERGENCY') {
      const msgId = msg.id || 'msg-' + Math.random().toString(36).substring(2, 9);
      const emconEvents: SimEvent[] = [
        {
          eventId: `emcon-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          type: 'EMCON_VIOLATION',
          tick: currentTick,
          realTimestamp: new Date().toISOString(),
          roomId: sessionId,
          actorId: msg.fromRole || 'HQ_COMMANDER',
          payload: { messageId: msgId, emconState: 'SILENT', requestedPace },
          isReplay: false,
        },
        {
          eventId: `drop-emcon-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          type: 'MESSAGE_DROPPED',
          tick: currentTick,
          realTimestamp: new Date().toISOString(),
          roomId: sessionId,
          actorId: msg.fromRole || 'HQ_COMMANDER',
          payload: { messageId: msgId, reason: 'EMCON_SILENCE_ACTIVE' },
          isReplay: false,
        },
      ];
      this.persistEventsBatch(sessionId, emconEvents);
      db.prepare(`
        INSERT INTO messages (id, session_id, from_role, to_role, content, sent_at_tick, delivered_at_tick, expires_at_tick, domain, classification, status, garbled_content, loss_reason, pace_tier, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        msgId,
        sessionId,
        msg.fromRole || msg.fromNodeId || 'HQ_COMMANDER',
        msg.toRole || msg.toNodeId || 'LAND_COMMANDER',
        msg.content,
        currentTick,
        currentTick,
        expiresAtTick,
        msg.domain || 'LAND',
        msg.classification || 'SECRET',
        'DROPPED',
        '*** EMCON SILENCE VIOLATION — RF TRANSMISSION SUPPRESSED ***',
        'EMCON_SILENCE_ACTIVE',
        requestedPace,
        new Date().toISOString()
      );
      return {
        dropped: true,
        deliveryTick: currentTick,
        paceTierUsed: requestedPace,
        reason: 'EMCON_SILENCE_ACTIVE',
        expiresAtTick,
      };
    }

    // Preference: operational link matching requested PACE tier
    let chosenLink = allLinks.find((l) => l.paceTier === requestedPace && isLinkAvailable(l));

    // Automatic PACE failover only when alternate tiers are operational (never invent a down channel!)
    if (!chosenLink && !msg.strictPace) {
      const paceOrder = ['PRIMARY', 'ALTERNATE', 'CONTINGENCY', 'EMERGENCY'];
      for (const tier of paceOrder) {
        const candidate = allLinks.find((l) => l.paceTier === tier && isLinkAvailable(l));
        if (candidate) {
          chosenLink = candidate;
          break;
        }
      }
    }

    // Total tactical channel denial: ALL links unavailable or severed -> hard drop cleanly
    if (!chosenLink) {
      const msgId = msg.id || 'msg-' + Math.random().toString(36).substring(2, 9);
      const lossReason = allLinks.length === 0 ? 'NO_TACTICAL_CHANNELS_CONFIGURED' : 'ALL_PACE_UNAVAILABLE';
      const denialEvent: SimEvent = {
        eventId: `drop-all-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'MESSAGE_DROPPED',
        tick: currentTick,
        realTimestamp: new Date().toISOString(),
        roomId: sessionId,
        actorId: msg.fromRole || 'HQ_COMMANDER',
        payload: { messageId: msgId, requestedPace, reason: lossReason, linkCount: allLinks.length },
        isReplay: false,
      };
      this.persistEvent(sessionId, denialEvent);
      db.prepare(`
        INSERT INTO messages (id, session_id, from_role, to_role, content, sent_at_tick, delivered_at_tick, expires_at_tick, domain, classification, status, garbled_content, loss_reason, pace_tier, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        msgId,
        sessionId,
        msg.fromRole || msg.fromNodeId || 'HQ_COMMANDER',
        msg.toRole || msg.toNodeId || 'LAND_COMMANDER',
        msg.content,
        currentTick,
        currentTick,
        expiresAtTick,
        msg.domain || 'LAND',
        msg.classification || 'SECRET',
        'DROPPED',
        '*** ALL PACE CHANNELS UNAVAILABLE — TRANSMISSION FAILED ***',
        lossReason,
        requestedPace,
        new Date().toISOString()
      );
      return {
        dropped: true,
        deliveryTick: currentTick,
        paceTierUsed: requestedPace,
        reason: lossReason,
        expiresAtTick,
      };
    }

    const linkId = chosenLink.id;
    const paceTierUsed = chosenLink.paceTier || requestedPace;

    const messageObj: Message = {
      messageId: msg.id || '00000000-0000-0000-0000-000000000001',
      type: msg.type || 'ORDER',
      sender: msg.fromRole || msg.fromNodeId || 'HQ_COMMANDER',
      recipient: msg.toRole || msg.toNodeId || 'LAND_COMMANDER',
      originTick: msg.sentAtTick ?? currentTick,
      ...(expiresAtTick !== null ? { expiresAtTick } : {}),
      sourceReliability: 'A',
      informationCredibility: '1',
      content: { text: msg.content },
      status: 'IN_TRANSIT',
      degradationHistory: [],
      isSpoofed: false,
      isContradiction: false,
    };

    const simEvents = session.engine.sendMessage(
      messageObj,
      messageObj.sender,
      messageObj.recipient,
      linkId,
      sessionId
    );

    if (paceTierUsed !== requestedPace || requestedPace !== 'PRIMARY') {
      simEvents.push({
        eventId: `pace-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'PACE_SWITCHED',
        tick: currentTick,
        realTimestamp: new Date().toISOString(),
        roomId: sessionId,
        actorId: messageObj.sender,
        payload: { requestedPace, paceTierUsed, linkId },
        isReplay: false,
      });
    }

    const isDropped = simEvents.some((e) => e.type === 'MESSAGE_DROPPED');
    const delayEvent = simEvents.find((e) => e.type === 'MESSAGE_DELAYED');
    const deliveryTick = delayEvent ? ((delayEvent.payload.deliveryTick as number) || (messageObj.originTick + 2)) : messageObj.originTick;
    const immediateDelivered = !isDropped && deliveryTick <= currentTick;

    this.persistEventsBatch(sessionId, simEvents);

    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO messages (id, session_id, from_role, to_role, content, sent_at_tick, delivered_at_tick, expires_at_tick, domain, classification, status, garbled_content, loss_reason, pace_tier, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      messageObj.messageId,
      sessionId,
      messageObj.sender,
      messageObj.recipient,
      msg.content,
      messageObj.originTick,
      deliveryTick,
      expiresAtTick,
      msg.domain || 'LAND',
      msg.classification || 'SECRET',
      isDropped ? 'DROPPED' : immediateDelivered ? 'DELIVERED' : 'PENDING',
      isDropped ? '*** JAMMED / CORRUPTED TELEMETRY ***' : null,
      isDropped ? 'RF_JAMMING' : null,
      paceTierUsed,
      now
    );

    return {
      dropped: isDropped,
      deliveryTick,
      paceTierUsed,
      reason: isDropped ? 'RF_JAMMING' : null,
      expiresAtTick,
    };
  }
}

export const sessionManager = new SessionManager();
