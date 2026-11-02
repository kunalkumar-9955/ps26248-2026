import type { WebSocket } from 'ws';
import {
  SimulationEngine,
  BUILT_IN_SCENARIOS,
  SCENARIO_PATROL_AMBUSH,
  SCENARIO_DEFENSIVE_EW,
  SCENARIO_MULTIDOMAIN,
} from '@ps26248/engine';
import type { Scenario, PlayerRole, Decision, TimedInject, Message, SimEvent } from '@ps26248/schema';
import { db } from './db.js';
import { scenarioManager } from './scenario_manager.js';

export interface ConnectedClient {
  userId: string;
  role: PlayerRole;
  ws: WebSocket;
}

export interface ActiveSession {
  id: string;
  name: string;
  scenario: Scenario;
  engine: SimulationEngine;
  timer: NodeJS.Timeout | null;
  tickRateMs: number;
  status: 'CREATED' | 'RUNNING' | 'PAUSED' | 'COMPLETED';
  clients: Map<string, ConnectedClient>; // wsId -> client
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

export class SessionManager {
  private sessions = new Map<string, ActiveSession>();

  constructor() {
    // NOTE: Do NOT query the DB here — it may not be initialised yet.
    // Call sessionManager.init() after initDatabase().
  }

  /** Call once after initDatabase() to restore persisted sessions from disk. */
  public init(): void {
    this.restoreSessionsFromDb();
  }

  private restoreSessionsFromDb(): void {
    const rows = db.prepare('SELECT * FROM sessions WHERE status IN (?, ?, ?, ?)').all('CREATED', 'RUNNING', 'PAUSED', 'COMPLETED') as Array<{
      id: string;
      name: string;
      scenario_id: string;
      status: string;
      seed: number;
      current_tick: number;
      max_ticks: number;
      tick_rate_ms: number;
    }>;

    for (const row of rows) {
      const scenario = this.getScenarioById(row.scenario_id);
      if (!scenario) continue;

      const engine = new SimulationEngine(scenario, DEFAULT_ROLES, String(row.seed));
      if (row.status === 'RUNNING' || row.current_tick > 0) {
        engine.start(row.id);
        for (let i = 0; i < row.current_tick; i++) {
          engine.tick(row.id);
        }
      }

      this.sessions.set(row.id, {
        id: row.id,
        name: row.name,
        scenario,
        engine,
        timer: null,
        tickRateMs: row.tick_rate_ms || 1000,
        status: row.status as ActiveSession['status'],
        clients: new Map(),
        divergenceHistory: [],
      });
    }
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
  }): ActiveSession {
    const scenario = this.getScenarioById(options.scenarioId) || SCENARIO_PATROL_AMBUSH;
    const sessionId = 'ses-' + Math.random().toString(36).substring(2, 9);
    const seed = options.seed ?? Math.floor(Math.random() * 100000);
    const tickRateMs = options.tickRateMs ?? 1000;

    const engine = new SimulationEngine(scenario, DEFAULT_ROLES, String(seed));

    const session: ActiveSession = {
      id: sessionId,
      name: options.name,
      scenario,
      engine,
      timer: null,
      tickRateMs,
      status: 'CREATED',
      clients: new Map(),
      divergenceHistory: [],
    };

    this.sessions.set(sessionId, session);

    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO sessions (id, name, scenario_id, scenario_title, status, seed, current_tick, max_ticks, tick_rate_ms, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      sessionId,
      options.name,
      scenario.id,
      scenario.name,
      'CREATED',
      seed,
      0,
      scenario.maxDurationTicks,
      tickRateMs,
      options.createdBy,
      now
    );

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
    if (!session || session.status === 'RUNNING') return;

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
    db.prepare('UPDATE sessions SET status = ? WHERE id = ?').run('PAUSED', id);
    this.broadcastSessionMeta(session);
  }

  public stepSession(id: string): void {
    const session = this.sessions.get(id);
    if (!session) return;

    if (session.status !== 'RUNNING') {
      session.engine.start(id);
    }
    this.executeTick(session);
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
      this.executeTick(session);
      if (session.status === 'RUNNING') {
        this.scheduleNextTick(session);
      }
    }, session.tickRateMs);
  }

  private executeTick(session: ActiveSession): void {
    const currentTick = session.engine.getCurrentTick();
    if (currentTick >= session.scenario.maxDurationTicks) {
      session.status = 'COMPLETED';
      if (session.timer) clearTimeout(session.timer);
      session.timer = null;
      this.persistSnapshot(session);
      const stopEvt = session.engine.stop(session.id);
      this.persistEvent(session.id, stopEvt);
      db.prepare('UPDATE sessions SET status = ?, ended_at = ? WHERE id = ?').run(
        'COMPLETED',
        new Date().toISOString(),
        session.id
      );
      this.broadcastSessionMeta(session);
      return;
    }

    // Step engine
    const tickResult = session.engine.tick(session.id);
    const newTick = session.engine.getCurrentTick();

    // Persist all events generated in this tick
    if (tickResult.events && tickResult.events.length > 0) {
      for (const evt of tickResult.events) {
        this.persistEvent(session.id, evt);
      }
    }

    // Periodic snapshot every 25 ticks
    if (newTick % 25 === 0) {
      this.persistSnapshot(session);
    }

    // Mark arrived messages as DELIVERED
    try {
      db.prepare(`
        UPDATE messages
        SET status = 'DELIVERED'
        WHERE session_id = ? AND status = 'PENDING' AND delivered_at_tick <= ?
      `).run(session.id, newTick);
    } catch (err) {
      console.warn('Failed to update delivered messages:', err);
    }

    // Track divergence metrics
    const divRecord: Record<string, number> = {};
    for (const r of DEFAULT_ROLES) {
      // Divergence is 1 - accuracy
      const acc = session.engine.getBeliefAccuracy(r);
      divRecord[r] = Math.max(0, Math.min(1, 1 - acc));
    }
    session.divergenceHistory.push({
      tick: newTick,
      divergenceByRole: divRecord,
    });

    if (newTick % 5 === 0) {
      db.prepare('UPDATE sessions SET current_tick = ? WHERE id = ?').run(newTick, session.id);
    }

    for (const client of session.clients.values()) {
      this.sendStateToClient(session, client);
    }
  }

  public sendStateToClient(session: ActiveSession, client: ConnectedClient): void {
    if (client.ws.readyState !== 1) return;

    const isWhiteCell = client.role === 'WHITE_CELL_DIRECTOR';

    let payload: any;
    if (isWhiteCell) {
      payload = {
        type: 'GROUND_TRUTH_TICK',
        sessionId: session.id,
        tick: session.engine.getCurrentTick(),
        maxTicks: session.scenario.maxDurationTicks,
        status: session.status,
        groundTruth: {
          entities: session.engine.getGroundTruthEntities(),
        },
        allCommLinks: session.scenario.commLinks,
        allNodes: session.scenario.commNodes,
        events: session.engine.getEventStore().getAll().slice(-50),
        divergence: session.divergenceHistory[session.divergenceHistory.length - 1]?.divergenceByRole || {},
      };
    } else {
      const snap = session.engine.snapshot();
      const beliefsMap = snap.beliefSnapshot.get(client.role);
      const playerTracks = beliefsMap ? Array.from(beliefsMap.values()) : [];
      const accuracy = session.engine.getBeliefAccuracy(client.role);
      const divergence = Math.max(0, Math.min(1, 1 - accuracy));

      // Get delivered and sent messages for this role up to current tick
      const currentTick = session.engine.getCurrentTick();
      const msgs = db.prepare(`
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
        sessionId: session.id,
        tick: session.engine.getCurrentTick(),
        maxTicks: session.scenario.maxDurationTicks,
        status: session.status,
        role: client.role,
        beliefState: {
          tracks: playerTracks,
        },
        divergence,
        commLinks: session.scenario.commLinks,
        unreadMessages: msgs,
      };
    }

    client.ws.send(JSON.stringify(payload));
  }

  public broadcastSessionMeta(session: ActiveSession): void {
    const payload = JSON.stringify({
      type: 'SESSION_META',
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
      console.warn('[SessionManager] Failed to persist event:', err);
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
      console.warn('[SessionManager] Failed to persist snapshot:', err);
    }
  }

  public injectEvent(sessionId: string, inject: TimedInject): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    const evt = session.engine.triggerInject(inject, sessionId);
    this.persistEvent(sessionId, evt);

    try {
      db.prepare(`
        INSERT OR REPLACE INTO injects (id, session_id, trigger_tick, type, parameters_json, description, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        inject.id || 'inj-' + Date.now(),
        sessionId,
        inject.triggerTick ?? session.engine.getCurrentTick(),
        inject.type,
        JSON.stringify(inject.parameters || {}),
        inject.description || (inject as any).label || null,
        new Date().toISOString()
      );
    } catch (err) {
      console.warn('[SessionManager] Failed to persist inject:', err);
    }

    return true;
  }

  public submitDecision(sessionId: string, decision: any): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;

    const decId = decision.id || 'dec-' + Math.random().toString(36).substring(2, 9);
    const now = new Date().toISOString();
    const tick = decision.tick || session.engine.getCurrentTick();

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
      JSON.stringify(decision.parameters || {}),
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
      parameters: decision.parameters || {},
      rationale: decision.rationale || '',
      confidence: decision.confidence ?? 1.0,
      assessedInfoQuality: decision.assessedInfoQuality ?? 1.0,
      createdAt: now,
    } as any, sessionId);
    this.persistEvent(sessionId, decEvt);

    return true;
  }

  public sendMessage(sessionId: string, msg: any): { dropped: boolean; deliveryTick: number } {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error('Session not found');

    // Find best link matching requested or active PACE tier, with automatic failover
    const requestedPace = msg.paceTier || 'PRIMARY';
    const allLinks = session.scenario.commLinks;

    // Preference: link matching requested PACE tier that is UP or not severely jammed
    let chosenLink = allLinks.find((l) => l.paceTier === requestedPace && l.status !== 'DOWN' && (l.jammingLevel ?? 0) < 0.7);

    // Failover if chosen link not found or down: try ALTERNATE -> CONTINGENCY -> EMERGENCY -> any
    if (!chosenLink) {
      const paceOrder = ['PRIMARY', 'ALTERNATE', 'CONTINGENCY', 'EMERGENCY'];
      for (const tier of paceOrder) {
        const candidate = allLinks.find((l) => l.paceTier === tier && l.status !== 'DOWN' && (l.jammingLevel ?? 0) < 0.7);
        if (candidate) {
          chosenLink = candidate;
          break;
        }
      }
    }
    if (!chosenLink) {
      chosenLink = allLinks[0];
    }
    const linkId = chosenLink ? chosenLink.id : 'default-link';

    const messageObj: Message = {
      messageId: msg.id || '00000000-0000-0000-0000-000000000001',
      type: 'ORDER',
      sender: msg.fromRole || msg.fromNodeId || 'HQ_COMMANDER',
      recipient: msg.toRole || msg.toNodeId || 'LAND_COMMANDER',
      originTick: msg.sentAtTick || session.engine.getCurrentTick(),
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

    const isDropped = simEvents.some((e) => e.type === 'MESSAGE_DROPPED');
    const delayEvent = simEvents.find((e) => e.type === 'MESSAGE_DELAYED');
    const deliveryTick = delayEvent ? ((delayEvent.payload.deliveryTick as number) || (messageObj.originTick + 2)) : messageObj.originTick;

    for (const evt of simEvents) {
      this.persistEvent(sessionId, evt);
    }

    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO messages (id, session_id, from_role, to_role, content, sent_at_tick, delivered_at_tick, domain, classification, status, garbled_content, loss_reason, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      messageObj.messageId,
      sessionId,
      messageObj.sender,
      messageObj.recipient,
      msg.content,
      messageObj.originTick,
      deliveryTick,
      msg.domain || 'LAND',
      msg.classification || 'SECRET',
      isDropped ? 'DROPPED' : 'PENDING',
      isDropped ? '*** JAMMED / CORRUPTED TELEMETRY ***' : null,
      isDropped ? 'RF_JAMMING' : null,
      now
    );

    return {
      dropped: isDropped,
      deliveryTick,
    };
  }
}

export const sessionManager = new SessionManager();
