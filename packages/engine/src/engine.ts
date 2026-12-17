import type {
  Entity,
  Scenario,
  SimEvent,
  Message,
  TimedInject,
  Decision,
  Diagnosis,
  ProbeSession,
  GridPosition,
  AdaptiveDifficultyLevel,
  AdaptivePolicyMode,
  EmconState,
} from '@ps26248/schema';
import { mapScenarioPresetToDifficulty } from './adaptive.js';
import { SeededRNG } from './rng.js';
import { TerrainGrid } from './terrain.js';
import { CommGraph } from './commgraph.js';
import { DegradationPipeline } from './degradation.js';
import { DetectionEngine } from './detection.js';
import { BeliefStateManager } from './beliefstate.js';
import { EventStore } from './eventstore.js';
import { v4 as uuidv4 } from './uuid.js';

export interface WorldStateSnapshot {
  tick: number;
  seed: string;
  entities: Entity[];
  commGraphSnapshot: ReturnType<CommGraph['snapshot']>;
  beliefSnapshot: ReturnType<BeliefStateManager['snapshot']>;
  pendingMessages: Message[];
  activeProbeSession: ProbeSession | null;
  objectives: Record<string, boolean>;
  speed: number;
  status: string;
  emconState?: EmconState;
  activeTimedEffects?: Array<{
    id: string;
    type: string;
    targetLinkIds: string[];
    expiresAtTick: number;
    clearSpoof?: boolean;
    restoreJammingTo?: number;
  }>;
}

export interface SerializedPendingMessage {
  message: Message;
  deliveryTick: number;
  recipientPlayerId: string;
  linkId: string;
}

export interface SerializedWorldSnapshot {
  tick: number;
  seed: string;
  rngState?: { seed: number; callCount: number; state: number };
  entities: Entity[];
  commGraph: ReturnType<CommGraph['exportSerializable']>;
  beliefs: ReturnType<BeliefStateManager['exportBeliefsRecord']>;
  pendingMessages: Message[];
  pendingDeliveries?: SerializedPendingMessage[];
  activeProbeSession: ProbeSession | null;
  objectives: Record<string, boolean>;
  triggeredInjectIds?: string[];
  degradationProfile?: Scenario['degradationProfile'];
  adaptiveState?: {
    level: AdaptiveDifficultyLevel;
    policyMode: AdaptivePolicyMode;
    frozen: boolean;
  };
  speed: number;
  status: string;
  emconState?: EmconState;
  activeTimedEffects?: Array<{
    id: string;
    type: string;
    targetLinkIds: string[];
    expiresAtTick: number;
    clearSpoof?: boolean;
    restoreJammingTo?: number;
  }>;
}

export interface SimTickResult {
  events: SimEvent[];
  deliveredMessages: Array<{ playerId: string; message: Message }>;
  detections: Array<{ observerId: string; targets: string[] }>;
  alertsTriggered: string[];
}

/**
 * World State — authoritative ground truth.
 * This NEVER reaches trainees directly.
 * All trainee information flows through the degradation pipeline.
 */
export class WorldState {
  readonly tick: number;
  readonly entities: Map<string, Entity>;
  readonly pendingMessages: Array<{ message: Message; deliveryTick: number; recipientId: string }>;
  readonly objectives: Map<string, boolean>;

  constructor(
    entities: Entity[],
    initialTick = 0,
  ) {
    this.tick = initialTick;
    this.entities = new Map(entities.map((e) => [e.id, e]));
    this.pendingMessages = [];
    this.objectives = new Map();
  }

  getEntity(id: string): Entity | undefined {
    return this.entities.get(id);
  }

  getAllEntities(): Entity[] {
    return Array.from(this.entities.values());
  }

  getLiveEntities(): Entity[] {
    return Array.from(this.entities.values()).filter((e) => e.isAlive);
  }

  getGroundTruthPositions(): Map<string, GridPosition> {
    const positions = new Map<string, GridPosition>();
    for (const [id, entity] of this.entities) {
      if (entity.isAlive) positions.set(id, entity.position);
    }
    return positions;
  }
}

/**
 * Simulation Engine — deterministic tick-based simulation.
 * 
 * Architecture:
 *   - WorldState holds ground truth
 *   - BeliefStateManager holds per-player beliefs
 *   - DegradationPipeline filters information before it reaches players
 *   - EventStore records all events for replay
 */
export class SimulationEngine {
  private currentTick = 0;
  private status: 'IDLE' | 'RUNNING' | 'PAUSED' | 'STOPPED' | 'COMPLETED' = 'IDLE';
  private speed: number = 1;

  private readonly rng: SeededRNG;
  private readonly terrain: TerrainGrid;
  private readonly commGraph: CommGraph;
  private readonly degradation: DegradationPipeline;
  private readonly detection: DetectionEngine;
  private readonly beliefs: BeliefStateManager;
  private readonly eventStore: EventStore;

  private readonly worldEntities: Map<string, Entity>;
  private readonly pendingMessages: Array<{
    message: Message;
    deliveryTick: number;
    recipientPlayerId: string;
    linkId: string;
  }> = [];
  private readonly objectives: Map<string, boolean> = new Map();
  private activeProbeSession: ProbeSession | null = null;
  private emconState: EmconState = 'ACTIVE';
  private activeTimedEffects: Array<{
    id: string;
    type: string;
    targetLinkIds: string[];
    expiresAtTick: number;
    clearSpoof?: boolean;
    restoreJammingTo?: number;
  }> = [];
  private adaptiveState: {
    level: AdaptiveDifficultyLevel;
    policyMode: AdaptivePolicyMode;
    frozen: boolean;
  };

  private readonly scenario: Scenario;

  constructor(
    scenarioInput: Scenario,
    private readonly playerIds: string[],
    seed?: string,
    private readonly isReplayMode = false,
  ) {
    // Deep-clone scenario so session-local inject/degradation mutations never leak across sessions
    this.scenario = structuredClone(scenarioInput);
    this.adaptiveState = {
      level: mapScenarioPresetToDifficulty(this.scenario.difficultyPreset),
      policyMode: 'STANDARD',
      frozen: false,
    };
    const effectiveSeed = seed ?? this.scenario.id;
    this.rng = new SeededRNG(effectiveSeed);
    this.terrain = new TerrainGrid(this.scenario.map.terrain, this.scenario.map.width, this.scenario.map.height);

    this.commGraph = new CommGraph(
      this.scenario.commNodes,
      this.scenario.commLinks,
      this.terrain,
      this.rng,
    );

    this.degradation = new DegradationPipeline(this.rng, this.commGraph);
    this.detection = new DetectionEngine(this.terrain, this.rng);
    this.beliefs = new BeliefStateManager(playerIds);
    this.eventStore = new EventStore();

    this.worldEntities = new Map(
      this.scenario.entities.map((e) => {
        const cloned = { ...e };
        if (cloned.side === 'BLUE' && !cloned.assignedPlayerId) {
          const inferred = SimulationEngine.inferRoleForEntity(cloned, playerIds);
          if (inferred) {
            cloned.assignedPlayerId = inferred;
          }
        }
        return [cloned.id, cloned];
      }),
    );

    // Initialize objectives
    for (const obj of this.scenario.objectives) {
      this.objectives.set(obj.id, false);
    }
  }

  private static inferRoleForEntity(entity: Entity, playerIds: string[]): string | undefined {
    const roleSet = new Set(playerIds);
    switch (entity.type) {
      case 'HQ':
      case 'RELAY':
        return roleSet.has('HQ_COMMANDER') ? 'HQ_COMMANDER' : undefined;
      case 'PLATOON':
      case 'COMPANY':
      case 'MANEUVER_UNIT':
        return roleSet.has('LAND_COMMANDER') ? 'LAND_COMMANDER' : undefined;
      case 'CAS_ASSET':
      case 'ISR_DRONE':
      case 'HELICOPTER':
        return roleSet.has('AIR_CONTROLLER') ? 'AIR_CONTROLLER' : undefined;
      case 'EW_TEAM':
      case 'CYBER_DEFENCE':
        return roleSet.has('CYBER_EW_SPECIALIST') ? 'CYBER_EW_SPECIALIST' : undefined;
      default:
        return undefined;
    }
  }

  // ─── Simulation Control ──────────────────────────────────────────────────

  start(roomId: string): SimEvent {
    this.status = 'RUNNING';
    const event = this.createEvent('SIMULATION_STARTED', roomId, { speed: this.speed });
    this.eventStore.append(event);
    return event;
  }

  pause(roomId: string): SimEvent {
    this.status = 'PAUSED';
    const event = this.createEvent('SIMULATION_PAUSED', roomId, { tick: this.currentTick });
    this.eventStore.append(event);
    return event;
  }

  resume(roomId: string): SimEvent {
    this.status = 'RUNNING';
    const event = this.createEvent('SIMULATION_RESUMED', roomId, { tick: this.currentTick });
    this.eventStore.append(event);
    return event;
  }

  stop(roomId: string): SimEvent {
    this.status = 'STOPPED';
    const event = this.createEvent('SIMULATION_STOPPED', roomId, { tick: this.currentTick });
    this.eventStore.append(event);
    return event;
  }

  setSpeed(speed: number): void {
    this.speed = speed;
  }

  getStatus() { return this.status; }
  getCurrentTick() { return this.currentTick; }
  getSpeed() { return this.speed; }

  // ─── Tick ────────────────────────────────────────────────────────────────

  /**
   * Execute one simulation tick.
   * Returns all events generated and messages to deliver.
   * 
   * Tick order:
   *   1. Advance tick counter
   *   2. Move Red units (AI)
   *   3. Run detection
   *   4. Process message delivery queue
   *   5. Check objectives
   *   6. Process timed injects
   *   7. Age belief states
   *   8. Generate tick event
   */
  tick(roomId: string): SimTickResult {
    if (this.status !== 'RUNNING') return { events: [], deliveredMessages: [], detections: [], alertsTriggered: [] };

    this.currentTick++;
    const events: SimEvent[] = [];
    const deliveredMessages: Array<{ playerId: string; message: Message }> = [];
    const detections: Array<{ observerId: string; targets: string[] }> = [];
    const alertsTriggered: string[] = [];

    // ── 1. Move Red entities ────────────────────────────────────────────────
    const moveEvents = this.moveRedEntities(roomId);
    events.push(...moveEvents);

    // ── 2. Run detection for all Blue entities ──────────────────────────────
    const blueEntities = Array.from(this.worldEntities.values()).filter(
      (e) => e.side === 'BLUE' && e.isAlive,
    );
    const redEntities = Array.from(this.worldEntities.values()).filter(
      (e) => e.side === 'RED' && e.isAlive,
    );

    for (const blue of blueEntities) {
      const detected = this.detection.runDetection(
        blue,
        redEntities,
        this.scenario.degradationProfile.jammingLevel,
        this.currentTick,
      );

      for (const det of detected) {
        // Find player assigned to this entity
        const playerId = blue.assignedPlayerId;
        if (playerId) {
          this.beliefs.updateFromDetection(playerId, det, this.currentTick);
        }

        const detEvent = this.createEvent('CONTACT_DETECTED', roomId, {
          observerId: det.observerId,
          targetId: det.targetId,
          reportedPosition: det.reportedPosition,
          groundTruthPosition: det.groundTruthPosition,
          sensorType: det.sensorType,
        }, blue.assignedPlayerId);
        this.eventStore.append(detEvent);
        events.push(detEvent);
        detections.push({ observerId: det.observerId, targets: [det.targetId] });
      }
    }

    // ── 3a. Expire delayed pending messages past TTL ────────────────────────
    const expiredMsgs = this.pendingMessages.filter(
      (m) => m.message.expiresAtTick !== undefined && m.message.expiresAtTick <= this.currentTick && m.deliveryTick > this.currentTick,
    );
    if (expiredMsgs.length > 0) {
      const expiredIds = new Set(expiredMsgs.map((m) => m.message.messageId));
      for (const exp of expiredMsgs) {
        const expEvt = this.createEvent('MESSAGE_EXPIRED', roomId, {
          messageId: exp.message.messageId,
          recipientPlayerId: exp.recipientPlayerId,
          expiresAtTick: exp.message.expiresAtTick,
        }, exp.message.sender);
        this.eventStore.append(expEvt);
        events.push(expEvt);
      }
      this.pendingMessages.splice(
        0,
        this.pendingMessages.length,
        ...this.pendingMessages.filter((m) => !expiredIds.has(m.message.messageId)),
      );
    }

    // ── 3b. Deliver pending messages ────────────────────────────────────────
    const toDeliver = this.pendingMessages.filter((m) => m.deliveryTick <= this.currentTick);
    for (const pending of toDeliver) {
      this.beliefs.updateFromMessage(pending.recipientPlayerId, pending.message, this.currentTick);
      deliveredMessages.push({ playerId: pending.recipientPlayerId, message: pending.message });

      const deliverEvent = this.createEvent('MESSAGE_DELIVERED', roomId, {
        messageId: pending.message.messageId,
        recipientPlayerId: pending.recipientPlayerId,
      });
      this.eventStore.append(deliverEvent);
      events.push(deliverEvent);
    }
    // Remove delivered messages
    const toRemove = new Set(toDeliver.map((m) => m.message.messageId));
    this.pendingMessages.splice(
      0,
      this.pendingMessages.length,
      ...this.pendingMessages.filter((m) => !toRemove.has(m.message.messageId)),
    );

    // ── 4. Check timed injects ──────────────────────────────────────────────
    for (const inject of this.scenario.injects) {
      if (!inject.triggered && inject.triggerTick === this.currentTick) {
        const injectEvent = this.triggerInject(inject, roomId);
        events.push(injectEvent);
      }
    }

    // ── 4a. Expire transient timed injects & restore channels ───────────────
    const expiredEffects = this.activeTimedEffects.filter((eff) => this.currentTick >= eff.expiresAtTick);
    if (expiredEffects.length > 0) {
      const doneIds = new Set(expiredEffects.map((e) => e.id));
      for (const eff of expiredEffects) {
        for (const lid of eff.targetLinkIds) {
          this.commGraph.restoreLink(lid);
        }
        if (eff.clearSpoof) {
          this.scenario.degradationProfile.cyberCompromised = false;
          this.scenario.degradationProfile.spoofing.enabled = false;
        }
        if (eff.restoreJammingTo !== undefined) {
          this.scenario.degradationProfile.jammingLevel = eff.restoreJammingTo;
        }
        const resEvt = this.createEvent('NET_RESTORED', roomId, {
          injectId: eff.id,
          effectType: eff.type,
          restoredLinks: eff.targetLinkIds,
          tick: this.currentTick,
        });
        this.eventStore.append(resEvt);
        events.push(resEvt);
      }
      this.activeTimedEffects = this.activeTimedEffects.filter((e) => !doneIds.has(e.id));
    }

    // ── 5. Check objectives ─────────────────────────────────────────────────
    const objEvents = this.checkObjectives(roomId);
    events.push(...objEvents);

    // ── 6. Age beliefs ──────────────────────────────────────────────────────
    this.beliefs.tick(this.currentTick);

    // ── 7. Check max duration ───────────────────────────────────────────────
    if (this.currentTick >= this.scenario.maxDurationTicks) {
      this.status = 'COMPLETED';
      const completeEvent = this.createEvent('SIMULATION_COMPLETED', roomId, {
        finalTick: this.currentTick,
      });
      this.eventStore.append(completeEvent);
      events.push(completeEvent);
    }

    return { events, deliveredMessages, detections, alertsTriggered };
  }

  // ─── Message Routing ─────────────────────────────────────────────────────

  /**
   * Send a message from a player through the degradation pipeline.
   * Message arrives at recipient's belief state after delay (if not dropped).
   */
  sendMessage(
    message: Message,
    senderPlayerId: string,
    recipientPlayerId: string,
    linkId: string,
    roomId: string,
  ): SimEvent[] {
    const events: SimEvent[] = [];

    const createEvent = this.createEvent('MESSAGE_CREATED', roomId, {
      messageId: message.messageId,
      sender: senderPlayerId,
      recipient: recipientPlayerId,
      type: message.type,
    }, senderPlayerId);
    this.eventStore.append(createEvent);
    events.push(createEvent);

    // Enforce Emission Control (EMCON) Silence on non-emergency tactical outbound transmissions
    if (this.emconState === 'SILENT' && message.type !== 'EMERGENCY') {
      const violEvt = this.createEvent('EMCON_VIOLATION', roomId, {
        messageId: message.messageId,
        sender: senderPlayerId,
        emconState: this.emconState,
      }, senderPlayerId);
      const dropEvt = this.createEvent('MESSAGE_DROPPED', roomId, {
        messageId: message.messageId,
        reason: 'EMCON_SILENCE_ACTIVE',
        stages: [{ type: 'DROPOUT', appliedAt: this.currentTick, cause: 'EMCON Silence Active', description: 'Transmissions prohibited under EMCON SILENT', parameters: { emconState: this.emconState } }],
      }, senderPlayerId);
      this.eventStore.append(violEvt);
      this.eventStore.append(dropEvt);
      events.push(violEvt, dropEvt);
      return events;
    }

    // Run through degradation pipeline
    const result = this.degradation.process(
      message,
      linkId,
      this.scenario.degradationProfile,
      this.currentTick,
    );

    if (result.dropped) {
      const dropEvent = this.createEvent('MESSAGE_DROPPED', roomId, {
        messageId: message.messageId,
        stages: result.stages,
      }, senderPlayerId);
      this.eventStore.append(dropEvent);
      events.push(dropEvent);
      return events;
    }

    // Schedule delivery
    const deliveryTick = this.currentTick + result.deliveryDelayTicks;
    this.pendingMessages.push({
      message: result.processed,
      deliveryTick,
      recipientPlayerId,
      linkId,
    });

    if (result.deliveryDelayTicks > 0) {
      const delayEvent = this.createEvent('MESSAGE_DELAYED', roomId, {
        messageId: message.messageId,
        deliveryTick,
        delayTicks: result.deliveryDelayTicks,
      });
      this.eventStore.append(delayEvent);
      events.push(delayEvent);
    }

    return events;
  }

  // ─── Decision Recording ───────────────────────────────────────────────────

  recordDecision(decision: Decision, roomId: string): SimEvent {
    const event = this.createEvent('DECISION_RECORDED', roomId, {
      decision,
    }, decision.playerId);
    this.eventStore.append(event);
    return event;
  }

  // ─── Probe Management ────────────────────────────────────────────────────

  startProbe(session: ProbeSession, roomId: string): SimEvent {
    this.activeProbeSession = session;
    const event = this.createEvent('FREEZE_PROBE_STARTED', roomId, {
      sessionId: session.sessionId,
      scheduleId: session.scheduleId,
    });
    this.eventStore.append(event);
    return event;
  }

  completeProbe(roomId: string): SimEvent {
    this.activeProbeSession = null;
    const event = this.createEvent('FREEZE_PROBE_COMPLETED', roomId, {});
    this.eventStore.append(event);
    return event;
  }

  // ─── Instructor Injects ───────────────────────────────────────────────────

  triggerManualInject(
    type: string,
    parameters: Record<string, unknown>,
    roomId: string,
    targetPlayerId?: string,
  ): SimEvent {
    const event = this.createEvent('INJECT_TRIGGERED', roomId, {
      type,
      parameters,
      targetPlayerId,
      isManual: true,
    });
    this.eventStore.append(event);
    this.applyInjectEffect(type, parameters, roomId);
    return event;
  }

  public triggerInject(inject: TimedInject, roomId: string): SimEvent {
    // Mark inject as triggered (mutate only the flag, not the content)
    (inject as Record<string, unknown>)['triggered'] = true;
    this.applyInjectEffect(inject.type, inject.parameters, roomId, inject.targetEntityId);
    const event = this.createEvent('INJECT_TRIGGERED', roomId, {
      injectId: inject.id,
      type: inject.type,
      parameters: inject.parameters,
      label: inject.label,
    });
    this.eventStore.append(event);
    return event;
  }

  private applyInjectEffect(
    type: string,
    params: Record<string, unknown>,
    _roomId: string,
    targetEntityId?: string,
  ): void {
    switch (type) {
      case 'JAM':
      case 'JAM_BURST':
      case 'EW_JAMMING': {
        const targetLinkId = (params['targetLink'] ?? params['linkId']) as string | undefined;
        const level = (params['jammingLevel'] ?? params['level'] ?? params['lossRate'] ?? 0.75) as number;
        const prevJam = this.scenario.degradationProfile.jammingLevel;
        let affectedIds: string[] = [];
        if (targetLinkId && this.commGraph.applyLinkDegradation(targetLinkId, level)) {
          affectedIds = [targetLinkId];
        } else if (params['center']) {
          const center = params['center'] as GridPosition;
          const radius = (params['radius'] as number) ?? 10;
          affectedIds = this.commGraph.applyAreaJamming(center, radius, level, this.currentTick);
        } else {
          const affected = this.commGraph.applyTierDegradation('PRIMARY', level);
          affectedIds = affected.length > 0 ? affected : this.commGraph.applyTierDegradation('ALL', level);
        }
        this.scenario.degradationProfile.jammingLevel = Math.min(1, Math.max(prevJam, level * 0.75));
        const duration = Number(params['durationTicks'] || 0);
        if (duration > 0 && affectedIds.length > 0) {
          this.activeTimedEffects.push({
            id: `eff-${type}-${this.currentTick}-${this.activeTimedEffects.length + 1}`,
            type,
            targetLinkIds: affectedIds,
            expiresAtTick: this.currentTick + duration,
            restoreJammingTo: prevJam,
          });
        }
        break;
      }
      case 'CYBER_COMPROMISE':
      case 'CYBER':
      case 'CYBER_ATTACK': {
        const nodeId = (params['nodeId'] ?? targetEntityId) as string | undefined;
        let affectedIds: string[] = [];
        if (nodeId && this.commGraph.getNode(nodeId)) {
          this.commGraph.applyNodeCyberCompromise(nodeId);
          affectedIds = this.commGraph.getAllLinks().filter((l) => l.fromNodeId === nodeId || l.toNodeId === nodeId).map((l) => l.id);
        } else {
          const firstNode = this.commGraph.getAllNodes()[0];
          if (firstNode) {
            this.commGraph.applyNodeCyberCompromise(firstNode.id);
          }
          affectedIds = this.commGraph.applyTierDegradation('PRIMARY', 0.4, 'DEGRADED');
        }
        this.scenario.degradationProfile.cyberCompromised = true;
        this.scenario.degradationProfile.spoofing.enabled = true;
        const duration = Number(params['durationTicks'] || 0);
        if (duration > 0) {
          this.activeTimedEffects.push({
            id: `eff-${type}-${this.currentTick}-${this.activeTimedEffects.length + 1}`,
            type,
            targetLinkIds: affectedIds,
            expiresAtTick: this.currentTick + duration,
            clearSpoof: true,
          });
        }
        break;
      }
      case 'COMM_FAILURE':
      case 'COMM_JAM':
      case 'PACE_FAILURE': {
        const linkId = (params['linkId'] ?? params['targetLink']) as string | undefined;
        const nodeId = (params['nodeId'] ?? targetEntityId) as string | undefined;
        const paceTier = params['paceTier'] as any;
        let affectedIds: string[] = [];
        if (paceTier && (paceTier === 'ALL' || ['PRIMARY', 'ALTERNATE', 'CONTINGENCY', 'EMERGENCY'].includes(paceTier))) {
          affectedIds = this.commGraph.applyTierDegradation(paceTier, 1.0, 'DOWN');
        } else if (linkId && this.commGraph.applyLinkDegradation(linkId, 1.0, 'DOWN')) {
          affectedIds = [linkId];
        } else if (nodeId) {
          affectedIds = this.commGraph.applyNodeFailure(nodeId);
        } else {
          const primaryLinks = this.commGraph.getLinksForPace('PRIMARY');
          if (primaryLinks[0] && this.commGraph.applyLinkDegradation(primaryLinks[0].id, 1.0, 'DOWN')) {
            affectedIds = [primaryLinks[0].id];
          } else {
            const anyLink = this.commGraph.getAllLinks()[0];
            if (anyLink && this.commGraph.applyLinkDegradation(anyLink.id, 1.0, 'DOWN')) {
              affectedIds = [anyLink.id];
            }
          }
        }
        const duration = Number(params['durationTicks'] || 0);
        if (duration > 0 && affectedIds.length > 0) {
          this.activeTimedEffects.push({
            id: `eff-${type}-${this.currentTick}-${this.activeTimedEffects.length + 1}`,
            type,
            targetLinkIds: affectedIds,
            expiresAtTick: this.currentTick + duration,
          });
        }
        break;
      }
      case 'COMM_RESTORE':
      case 'PACE_RESTORE': {
        const targetLinkId = (params['targetLink'] ?? params['linkId']) as string | undefined;
        const paceTier = params['paceTier'] as string | undefined;
        if (targetLinkId) {
          this.commGraph.restoreLink(targetLinkId);
        } else if (paceTier && ['PRIMARY', 'ALTERNATE', 'CONTINGENCY', 'EMERGENCY'].includes(paceTier)) {
          for (const l of this.commGraph.getLinksForPace(paceTier as any)) {
            this.commGraph.restoreLink(l.id);
          }
        } else {
          for (const l of this.commGraph.getAllLinks()) {
            this.commGraph.restoreLink(l.id);
          }
          this.scenario.degradationProfile.jammingLevel = 0;
          this.scenario.degradationProfile.cyberCompromised = false;
          this.scenario.degradationProfile.spoofing.enabled = false;
        }
        break;
      }
      case 'WEATHER':
      case 'WEATHER_EVENT': {
        this.scenario.degradationProfile.jammingLevel = Math.min(1, this.scenario.degradationProfile.jammingLevel + 0.25);
        this.scenario.degradationProfile.dropout.lossRate = Math.min(1, this.scenario.degradationProfile.dropout.lossRate + 0.15);
        this.commGraph.applyTierDegradation('ALL', 0.35, 'DEGRADED');
        break;
      }
      case 'GPS_DENIAL': {
        this.scenario.degradationProfile.gpsDenialEnabled = true;
        this.scenario.degradationProfile.gpsDriftRatePerTick = (params['driftRate'] as number) ?? 0.1;
        break;
      }
      case 'SPOOF':
      case 'FALSE_ISR':
      case 'CONTRADICTION':
      case 'CONTACT': {
        const pos = (params['fakePosition'] ?? params['reportedPosition'] ?? (params['sourceB'] as any)?.position ?? { x: 25, y: 15 }) as GridPosition;
        const isSpoofed = type === 'SPOOF' || type === 'FALSE_ISR';
        const isContradiction = type === 'CONTRADICTION';
        const syntheticMsg: Message = {
          messageId: uuidv4(),
          type: isSpoofed ? 'ISR_FEED' : 'CONTACT',
          sender: isSpoofed ? 'UNKNOWN_RELAY' : 'ISR_CELL',
          recipient: 'ALL',
          originTick: this.currentTick,
          sourceReliability: (params['reliability'] as any) ?? 'D',
          informationCredibility: (params['credibility'] as any) ?? '4',
          content: {
            entityId: (params['targetEntityId'] as string) || `contact-${type.toLowerCase()}-${this.currentTick}`,
            position: pos,
            identity: isSpoofed ? 'HOSTILE_UNCONFIRMED' : 'RED_CONTACT',
            positionUncertainty: 3,
            strength: 65,
            text: `Intel contact report at (${pos.x}, ${pos.y})`,
          },
          status: isSpoofed ? 'SPOOFED' : 'DELIVERED',
          degradationHistory: [],
          isSpoofed,
          isContradiction,
          ageSecs: 0,
        };
        for (const pid of this.playerIds) {
          if (pid !== 'WHITE_CELL_DIRECTOR' && pid !== 'OBSERVER') {
            this.beliefs.updateFromMessage(pid, syntheticMsg, this.currentTick);
          }
        }
        break;
      }
    }
  }

  // ─── Red AI ───────────────────────────────────────────────────────────────

  private moveRedEntities(roomId: string): SimEvent[] {
    const events: SimEvent[] = [];
    const redEntities = Array.from(this.worldEntities.values()).filter(
      (e) => e.side === 'RED' && e.isAlive,
    );

    for (const entity of redEntities) {
      const behavior = entity.behavior ?? 'ADVANCE';
      let newPosition: GridPosition | null = null;

      switch (behavior) {
        case 'ADVANCE': {
          // Move toward closest blue entity
          const blueEntities = Array.from(this.worldEntities.values()).filter(
            (e) => e.side === 'BLUE' && e.isAlive,
          );
          if (blueEntities.length > 0) {
            const target = blueEntities.reduce((closest, e) =>
              TerrainGrid.distance(entity.position, e.position) <
              TerrainGrid.distance(entity.position, (closest as Entity).position)
                ? e
                : closest,
            );
            // Move one step toward target
            const dx = Math.sign((target as Entity).position.x - entity.position.x);
            const dy = Math.sign((target as Entity).position.y - entity.position.y);
            // Only move if RNG allows (not every tick, creates realistic pace)
            if (this.rng.next() < 0.3) {
              newPosition = {
                x: Math.max(0, Math.min(this.terrain.width - 1, entity.position.x + dx)),
                y: Math.max(0, Math.min(this.terrain.height - 1, entity.position.y + dy)),
              };
            }
          }
          break;
        }
        case 'DEFEND':
          // Stay in place
          break;
        case 'AMBUSH':
          // Stay hidden, small random drift
          if (this.rng.next() < 0.05) {
            newPosition = {
              x: Math.max(0, Math.min(this.terrain.width - 1, entity.position.x + this.rng.nextInt(-1, 1))),
              y: Math.max(0, Math.min(this.terrain.height - 1, entity.position.y + this.rng.nextInt(-1, 1))),
            };
          }
          break;
        case 'WITHDRAW': {
          // Move away from blue
          if (this.rng.next() < 0.4) {
            newPosition = {
              x: Math.max(0, Math.min(this.terrain.width - 1, entity.position.x + this.rng.nextInt(0, 2))),
              y: Math.max(0, Math.min(this.terrain.height - 1, entity.position.y + this.rng.nextInt(0, 2))),
            };
          }
          break;
        }
        case 'REACTIVE':
          // Random movement
          if (this.rng.next() < 0.15) {
            newPosition = {
              x: Math.max(0, Math.min(this.terrain.width - 1, entity.position.x + this.rng.nextInt(-2, 2))),
              y: Math.max(0, Math.min(this.terrain.height - 1, entity.position.y + this.rng.nextInt(-2, 2))),
            };
          }
          break;
      }

      if (newPosition && (newPosition.x !== entity.position.x || newPosition.y !== entity.position.y)) {
        this.worldEntities.set(entity.id, { ...entity, position: newPosition });
        const moveEvent = this.createEvent('ENTITY_MOVED', roomId, {
          entityId: entity.id,
          from: entity.position,
          to: newPosition,
          side: entity.side,
        });
        this.eventStore.append(moveEvent);
        events.push(moveEvent);
      }
    }

    return events;
  }

  // ─── Objectives ───────────────────────────────────────────────────────────

  private checkObjectives(roomId: string): SimEvent[] {
    const events: SimEvent[] = [];
    for (const objective of this.scenario.objectives) {
      if (this.objectives.get(objective.id)) continue; // Already completed

      // Check if required entities are in objective area
      const relevantEntities = Array.from(this.worldEntities.values()).filter(
        (e) =>
          e.side === objective.side &&
          e.isAlive &&
          (!objective.requiredEntityType || e.type === objective.requiredEntityType),
      );

      const inArea = relevantEntities.some(
        (e) =>
          TerrainGrid.distance(e.position, objective.position) <= objective.radiusGridUnits,
      );

      if (inArea) {
        this.objectives.set(objective.id, true);
        const objEvent = this.createEvent('OBJECTIVE_COMPLETED', roomId, {
          objectiveId: objective.id,
          label: objective.label,
          tick: this.currentTick,
        });
        this.eventStore.append(objEvent);
        events.push(objEvent);
      }
    }
    return events;
  }

  // ─── Belief State Access ──────────────────────────────────────────────────

  getPlayerBeliefs(playerId: string) {
    return this.beliefs.getPlayerBeliefs(playerId);
  }

  getPlayerMessages(playerId: string) {
    return this.beliefs.getPlayerMessages(playerId);
  }

  getBeliefDivergence(playerAId: string, playerBId: string): number {
    return this.beliefs.calculateBeliefDivergence(playerAId, playerBId);
  }

  getBeliefAccuracy(playerId: string): number {
    return this.beliefs.calculateAccuracyVsGroundTruth(
      playerId,
      this.getGroundTruthPositions(),
    );
  }

  getGroundTruthPositions(): Map<string, GridPosition> {
    const positions = new Map<string, GridPosition>();
    for (const [id, entity] of this.worldEntities) {
      if (entity.isAlive) positions.set(id, entity.position);
    }
    return positions;
  }

  getGroundTruthEntities(): Entity[] {
    return Array.from(this.worldEntities.values());
  }

  getCommGraph() { return this.commGraph; }
  getEventStore() { return this.eventStore; }
  getEventHash() { return this.eventStore.computeHash(); }
  getScenario() { return this.scenario; }
  getObjectivesStatus(): Record<string, boolean> { return Object.fromEntries(this.objectives); }
  getAdaptiveState() { return { ...this.adaptiveState }; }
  getEmconState(): EmconState { return this.emconState; }

  setEmconState(next: EmconState, roomId: string, actorId?: string): SimEvent {
    const previous = this.emconState;
    this.emconState = next;
    const evt = this.createEvent('EMCON_CHANGED', roomId, { previous, emconState: next }, actorId);
    this.eventStore.append(evt);
    return evt;
  }

  applyAdaptiveProfile(
    degradationProfile: Scenario['degradationProfile'],
    nextState: { level: AdaptiveDifficultyLevel; policyMode: AdaptivePolicyMode; frozen: boolean }
  ): void {
    this.scenario.degradationProfile = structuredClone(degradationProfile);
    this.adaptiveState = { ...nextState };
  }

  // ─── Snapshot / Replay ───────────────────────────────────────────────────

  snapshot(): WorldStateSnapshot {
    return {
      tick: this.currentTick,
      seed: SeededRNG.hashString(this.scenario.id).toString(),
      entities: Array.from(this.worldEntities.values()),
      commGraphSnapshot: this.commGraph.snapshot(),
      beliefSnapshot: this.beliefs.snapshot(),
      pendingMessages: this.pendingMessages.map((m) => m.message),
      activeProbeSession: this.activeProbeSession,
      objectives: Object.fromEntries(this.objectives),
      speed: this.speed,
      status: this.status,
    };
  }

  exportSerializableSnapshot(): SerializedWorldSnapshot {
    return {
      tick: this.currentTick,
      seed: SeededRNG.hashString(this.scenario.id).toString(),
      rngState: this.rng.getState(),
      entities: Array.from(this.worldEntities.values()).map((e) => ({ ...e })),
      commGraph: this.commGraph.exportSerializable(),
      beliefs: this.beliefs.exportBeliefsRecord(),
      pendingMessages: this.pendingMessages.map((m) => ({ ...m.message })),
      pendingDeliveries: this.pendingMessages.map((m) => ({ ...m })),
      activeProbeSession: this.activeProbeSession ? { ...this.activeProbeSession } : null,
      objectives: Object.fromEntries(this.objectives),
      triggeredInjectIds: this.scenario.injects.filter((i) => i.triggered).map((i) => i.id),
      degradationProfile: structuredClone(this.scenario.degradationProfile),
      adaptiveState: { ...this.adaptiveState },
      speed: this.speed,
      status: this.status,
      emconState: this.emconState,
      activeTimedEffects: this.activeTimedEffects.map((e) => ({ ...e, targetLinkIds: [...e.targetLinkIds] })),
    };
  }

  restoreFromSerializableSnapshot(snap: SerializedWorldSnapshot): void {
    this.currentTick = snap.tick;
    this.speed = snap.speed;
    this.status = snap.status as any;
    if (snap.rngState) {
      this.rng.setState(snap.rngState);
    }
    this.worldEntities.clear();
    for (const entity of snap.entities) {
      this.worldEntities.set(entity.id, { ...entity });
    }
    this.commGraph.restoreFromSerializable(snap.commGraph);
    this.beliefs.restoreFromBeliefsRecord(snap.beliefs);
    this.pendingMessages.length = 0;
    if (snap.pendingDeliveries) {
      for (const item of snap.pendingDeliveries) {
        this.pendingMessages.push({ ...item });
      }
    }
    this.activeProbeSession = snap.activeProbeSession;
    this.objectives.clear();
    for (const [k, v] of Object.entries(snap.objectives || {})) {
      this.objectives.set(k, v);
    }
    if (snap.triggeredInjectIds) {
      const triggeredSet = new Set(snap.triggeredInjectIds);
      for (const inj of this.scenario.injects) {
        inj.triggered = triggeredSet.has(inj.id);
      }
    }
    if (snap.degradationProfile) {
      this.scenario.degradationProfile = structuredClone(snap.degradationProfile);
    }
    if (snap.adaptiveState) {
      this.adaptiveState = { ...snap.adaptiveState };
    }
    if (snap.emconState) {
      this.emconState = snap.emconState;
    }
    if (Array.isArray(snap.activeTimedEffects)) {
      this.activeTimedEffects = snap.activeTimedEffects.map((e) => ({ ...e, targetLinkIds: [...(e.targetLinkIds || [])] }));
    }
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  private createEvent(
    type: string,
    roomId: string,
    payload: Record<string, unknown>,
    actorId?: string,
    targetId?: string,
  ): SimEvent {
    return {
      eventId: uuidv4(),
      type: type as SimEvent['type'],
      tick: this.currentTick,
      realTimestamp: new Date().toISOString(),
      roomId,
      actorId,
      targetId,
      payload,
      isReplay: this.isReplayMode,
    };
  }
}
