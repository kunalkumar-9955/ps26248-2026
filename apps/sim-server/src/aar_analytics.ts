import { db } from './db.js';
import { sessionManager } from './session_manager.js';
import { scenarioManager } from './scenario_manager.js';
import { ScoringEngine } from '@ps26248/engine';
import { randomUUID } from 'node:crypto';

export interface MetricDetail {
  metricId: string;
  name: string;
  definition: string;
  calculationMethod: string;
  calculationVersion?: string;
  sourceEventTypes?: string[];
  sourceEventIds?: string[];
  sourceRecordCount?: number;
  missingDataTreatment?: string;
  scenarioVersion?: number;
  curriculumId?: string | null;
  curriculumVersion?: number | null;
  adaptationPolicyVersion?: string | null;
  numerator: number | null;
  denominator: number | null;
  value: number | null;
  displayValue: string;
  unit: string;
  status: 'AVAILABLE' | 'UNAVAILABLE';
  timeRange: string;
  limitations: string;
}

export type ProcessOutcomeClassification =
  | 'GOOD_PROCESS_GOOD_OUTCOME'
  | 'GOOD_PROCESS_BAD_OUTCOME'
  | 'BAD_PROCESS_GOOD_OUTCOME'
  | 'BAD_PROCESS_BAD_OUTCOME'
  | 'INSUFFICIENT_EVIDENCE';

export interface ProcessOutcomeEvaluation {
  classification: ProcessOutcomeClassification;
  processScore: number;
  outcomeScore: number;
  thresholds: { process: number; outcome: number };
  evidence: string[];
  rulesApplied: string[];
  justification: string;
}

export interface DecisionReconstruction {
  decisionId: string;
  sessionId: string;
  tick: number;
  role: string;
  action: string;
  rationale: string;
  rationaleTags: string[];
  confidence: number;
  assessedInfoQuality: number;
  informationAgeSecs: number | null;
  decisionLatencySecs: number | null;
  sourcesUsed: string[];
  conflictingReports: string[];
  commsStatusAtTick: {
    nodeId: string;
    activePace: string;
    links: Array<{ linkId: string; target: string; status: string; paceTier: string; jammingLevel: number }>;
  } | null;
  informationAvailable: Array<{
    id: string;
    fromRole: string;
    content: string;
    sentTick: number;
    deliveredTick: number | null;
    status: string;
  }>;
  beliefStateAtTick: any | null;
  groundTruthAtTick: any | null;
  subsequentEvents: Array<{ tick: number; type: string; payload: any }>;
}

export interface InstructorAnnotation {
  id: string;
  sessionId: string;
  authorId: string;
  authorName: string;
  targetType: 'SESSION' | 'PARTICIPANT' | 'DECISION';
  targetId: string | null;
  tick: number | null;
  content: string;
  tags: string[];
  recommendation: string | null;
  createdAt: string;
  updatedAt: string;
}

export class AARAnalyticsService {
  /**
   * Check if a requesting user has instructor/director evaluation privileges.
   * NOTE: OBSERVER is strictly read-only, and ADMIN does not inherit instructional ground-truth access.
   */
  static isInstructor(user: any): boolean {
    if (!user) return false;
    const sysRole = (user.systemRole || user.system_role || '').toUpperCase();
    const defRole = (user.defaultRole || user.role || '').toUpperCase();
    return sysRole === 'INSTRUCTOR' || (sysRole !== 'ADMIN' && defRole === 'WHITE_CELL_DIRECTOR');
  }

  private static safeRound(val: number | null | undefined, decimals = 1): number | null {
    if (val === null || val === undefined || isNaN(val) || !isFinite(val)) return null;
    const factor = Math.pow(10, decimals);
    return Math.round(val * factor) / factor;
  }

  private static parseJsonSafe(raw: string | null | undefined, fallback: any = {}): any {
    if (!raw) return fallback;
    try {
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  /**
   * Compute real objective & force preservation telemetry from active engine or persisted snapshot.
   */
  static getSessionOutcomeTelemetry(sessionId: string) {
    const activeSession = sessionManager.getSession(sessionId);
    const sessionRow = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId) as any;

    let scenario = activeSession?.scenario;
    if (!scenario && sessionRow?.scenario_snapshot_json) {
      scenario = this.parseJsonSafe(sessionRow.scenario_snapshot_json, null);
    }
    if (!scenario && sessionRow?.scenario_id) {
      scenario = scenarioManager.getScenario(sessionRow.scenario_id) || undefined;
    }

    const totalObjectives = scenario?.objectives?.length ?? 0;
    let objectivesCompleted = 0;
    let casualtyRate = 0;
    let assetLoss = 0;

    if (activeSession) {
      const objMap = activeSession.engine.getObjectivesStatus();
      objectivesCompleted = Object.values(objMap).filter(Boolean).length;

      const blueEntities = activeSession.engine.getGroundTruthEntities().filter((e) => e.side === 'BLUE');
      if (blueEntities.length > 0) {
        const lostCount = blueEntities.filter((e) => !e.isAlive).length;
        const avgDamage = blueEntities.reduce((sum, e) => sum + (100 - (e.isAlive ? (e.strength ?? 100) : 0)) / 100, 0) / blueEntities.length;
        casualtyRate = Math.max(0, Math.min(1, avgDamage));
        assetLoss = lostCount / blueEntities.length;
      }
    } else {
      const latestSnapRow = db.prepare(`
        SELECT snapshot_json FROM session_snapshots
        WHERE session_id = ? ORDER BY tick DESC LIMIT 1
      `).get(sessionId) as { snapshot_json: string } | undefined;

      if (latestSnapRow) {
        const snap = this.parseJsonSafe(latestSnapRow.snapshot_json, null);
        if (snap?.objectives) {
          objectivesCompleted = Object.values(snap.objectives).filter(Boolean).length;
        }
        const blueEntities = (snap?.entities || []).filter((e: any) => e.side === 'BLUE');
        if (blueEntities.length > 0) {
          const lostCount = blueEntities.filter((e: any) => !e.isAlive).length;
          const avgDamage = blueEntities.reduce((sum: number, e: any) => sum + (100 - (e.isAlive ? (e.strength ?? 100) : 0)) / 100, 0) / blueEntities.length;
          casualtyRate = Math.max(0, Math.min(1, avgDamage));
          assetLoss = lostCount / blueEntities.length;
        }
      } else {
        const objEvents = db.prepare(`
          SELECT COUNT(DISTINCT target_id) as cnt FROM sim_events
          WHERE session_id = ? AND event_type = 'OBJECTIVE_COMPLETED'
        `).get(sessionId) as { cnt: number } | undefined;
        objectivesCompleted = objEvents?.cnt ?? 0;
      }
    }

    // Real PACE transitions & EMCON violation count from persisted records
    const paceMsgCount = (db.prepare(`
      SELECT COUNT(*) as cnt FROM messages
      WHERE session_id = ? AND pace_tier IS NOT NULL AND pace_tier != 'PRIMARY'
    `).get(sessionId) as { cnt: number } | undefined)?.cnt ?? 0;

    const paceEventCount = (db.prepare(`
      SELECT COUNT(*) as cnt FROM sim_events
      WHERE session_id = ? AND event_type = 'PACE_SWITCHED'
    `).get(sessionId) as { cnt: number } | undefined)?.cnt ?? 0;

    const emconEventCount = (db.prepare(`
      SELECT COUNT(*) as cnt FROM sim_events
      WHERE session_id = ? AND event_type = 'EMCON_VIOLATION'
    `).get(sessionId) as { cnt: number } | undefined)?.cnt ?? 0;

    return {
      totalObjectives,
      objectivesCompleted: Math.min(objectivesCompleted, totalObjectives || objectivesCompleted),
      casualtyRate,
      assetLoss,
      paceUsageCount: Math.max(paceMsgCount, paceEventCount),
      emconViolations: emconEventCount,
      scenario,
    };
  }

  /**
   * Get raw session data from SQLite without fabricating missing fields.
   */
  static getSessionData(sessionId: string) {
    const sessionRow = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId) as any;
    const decisions = (db.prepare('SELECT * FROM decisions WHERE session_id = ? ORDER BY tick ASC').all(sessionId) as any[]).map((r) => {
      const params = this.parseJsonSafe(r.parameters_json, {});
      return {
        id: r.id,
        sessionId: r.session_id,
        userId: r.user_id,
        role: r.role,
        tick: r.tick,
        decisionType: r.decision_type,
        targetId: r.target_id,
        parameters: params,
        rationale: r.rationale,
        confidence: r.confidence,
        informationQuality: r.information_quality,
        decisionLatencySecs: typeof params.decisionLatencySecs === 'number' ? params.decisionLatencySecs : null,
        informationAgeSecs: typeof params.informationAgeSecs === 'number' ? params.informationAgeSecs : null,
        rationaleTags: Array.isArray(params.rationaleTags) ? params.rationaleTags : [],
        sourcesUsed: Array.isArray(params.sourcesUsed) ? params.sourcesUsed : [],
        createdAt: r.created_at,
      };
    });

    const diagnoses = (db.prepare('SELECT * FROM diagnoses WHERE session_id = ? ORDER BY tick ASC').all(sessionId) as any[]).map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      userId: r.user_id,
      role: r.role,
      tick: r.tick,
      suspectedCause: r.suspected_cause,
      affectedSystems: this.parseJsonSafe(r.affected_systems_json, []),
      evidence: r.evidence_text,
      remediationAttempted: r.remediation_attempted,
      isCorrect: Boolean(r.is_correct),
      feedback: r.feedback_text,
      completedTick: r.tick,
      createdAt: r.created_at,
    }));

    const probes = (db.prepare('SELECT * FROM probe_responses WHERE session_id = ? ORDER BY tick ASC').all(sessionId) as any[]).map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      probeId: r.probe_id,
      userId: r.user_id,
      role: r.role,
      tick: r.tick,
      question: r.question,
      level: r.level,
      responseText: r.response_text,
      responseTimeMs: r.response_time_ms,
      groundTruthAnswer: r.ground_truth_answer,
      score: r.score,
      createdAt: r.created_at,
    }));

    const messages = (db.prepare('SELECT * FROM messages WHERE session_id = ? ORDER BY sent_at_tick ASC').all(sessionId) as any[]).map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      fromRole: r.from_role,
      toRole: r.to_role,
      content: r.content,
      sentAtTick: r.sent_at_tick,
      deliveredAtTick: r.delivered_at_tick,
      domain: r.domain,
      classification: r.classification,
      status: r.status,
      paceTier: r.pace_tier || 'PRIMARY',
      garbledContent: r.garbled_content,
      lossReason: r.loss_reason,
      createdAt: r.created_at,
    }));

    const events = (db.prepare('SELECT * FROM sim_events WHERE session_id = ? ORDER BY tick ASC').all(sessionId) as any[]).map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      tick: r.tick,
      eventType: r.event_type,
      timestamp: r.real_timestamp,
      actorId: r.actor_id,
      targetId: r.target_id,
      payload: this.parseJsonSafe(r.payload_json, {}),
      createdAt: r.created_at,
    }));

    const participants = (db.prepare('SELECT * FROM session_participants WHERE session_id = ?').all(sessionId) as any[]).map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      userId: r.user_id,
      role: r.role,
      joinedAt: r.joined_at,
      isActive: Boolean(r.is_active),
    }));

    const annotations = AARAnalyticsService.listAnnotations(sessionId);

    return { sessionRow, decisions, diagnoses, probes, messages, events, participants, annotations };
  }

  /**
   * Compute 10 Traceable Individual Metrics for a specific participant/role with Zero Fabrication.
   */
  static computeIndividualMetrics(sessionId: string, targetRole: string): MetricDetail[] {
    const { decisions, diagnoses, probes, messages } = AARAnalyticsService.getSessionData(sessionId);
    const outcomeTelemetry = AARAnalyticsService.getSessionOutcomeTelemetry(sessionId);

    const roleDecisions = decisions.filter((d) => !targetRole || targetRole === 'ALL' || d.role === targetRole);
    const roleDiagnoses = diagnoses.filter((d) => !targetRole || targetRole === 'ALL' || d.role === targetRole);
    const roleProbes = probes.filter((p) => !targetRole || targetRole === 'ALL' || p.role === targetRole);
    const roleMessagesSent = messages.filter((m) => !targetRole || targetRole === 'ALL' || m.fromRole === targetRole);
    const roleMessagesRecv = messages.filter((m) => !targetRole || targetRole === 'ALL' || m.toRole === targetRole || m.toRole === 'ALL');

    const metrics: MetricDetail[] = [];

    // 1. Decision Latency
    const latencyDecisions = roleDecisions.filter((d) => d.decisionLatencySecs !== null);
    if (latencyDecisions.length > 0) {
      const sumLatency = latencyDecisions.reduce((acc, d) => acc + (d.decisionLatencySecs as number), 0);
      const avgLatency = sumLatency / latencyDecisions.length;
      metrics.push({
        metricId: 'DECISION_LATENCY',
        name: 'Decision Latency',
        definition: 'Mean time elapsed between presentation of tactical situation and order commit.',
        calculationMethod: 'Sum of recorded decision latency seconds divided by decisions with latency telemetry.',
        numerator: this.safeRound(sumLatency, 2),
        denominator: latencyDecisions.length,
        value: this.safeRound(avgLatency, 2),
        displayValue: `${this.safeRound(avgLatency, 1)}s`,
        unit: 'seconds',
        status: 'AVAILABLE',
        timeRange: `Ticks ${latencyDecisions[0]?.tick} – ${latencyDecisions[latencyDecisions.length - 1]?.tick}`,
        limitations: 'Calculated strictly from orders carrying decisionLatencySecs telemetry.',
      });
    } else {
      metrics.push({
        metricId: 'DECISION_LATENCY',
        name: 'Decision Latency',
        definition: 'Mean time elapsed between presentation of tactical situation and order commit.',
        calculationMethod: 'Sum of recorded decision latency seconds divided by committed decisions.',
        numerator: null,
        denominator: roleDecisions.length,
        value: null,
        displayValue: roleDecisions.length === 0 ? 'UNAVAILABLE (0 decisions)' : 'UNAVAILABLE (latency not recorded)',
        unit: 'seconds',
        status: 'UNAVAILABLE',
        timeRange: 'N/A',
        limitations: 'No decision latency telemetry recorded for this role during the exercise.',
      });
    }

    // 2. Information Age at Decision Time
    const infoAgeDecisions = roleDecisions.filter((d) => d.informationAgeSecs !== null);
    if (infoAgeDecisions.length > 0) {
      const sumAge = infoAgeDecisions.reduce((acc, d) => acc + (d.informationAgeSecs as number), 0);
      const avgAge = sumAge / infoAgeDecisions.length;
      metrics.push({
        metricId: 'INFORMATION_AGE',
        name: 'Information Age at Decision Time',
        definition: 'Mean age of intelligence and track telemetry relied upon at the moment of order commitment.',
        calculationMethod: 'Sum of recorded track/message age seconds divided by decisions with age telemetry.',
        numerator: this.safeRound(sumAge, 2),
        denominator: infoAgeDecisions.length,
        value: this.safeRound(avgAge, 2),
        displayValue: `${this.safeRound(avgAge, 1)}s`,
        unit: 'seconds',
        status: 'AVAILABLE',
        timeRange: `Ticks ${infoAgeDecisions[0]?.tick} – ${infoAgeDecisions[infoAgeDecisions.length - 1]?.tick}`,
        limitations: 'Tracks age of tactical belief tracks at order commit. High values indicate operating on stale tracks.',
      });
    } else {
      metrics.push({
        metricId: 'INFORMATION_AGE',
        name: 'Information Age at Decision Time',
        definition: 'Mean age of intelligence and track telemetry relied upon at the moment of order commitment.',
        calculationMethod: 'Sum of recorded track/message age seconds divided by total decisions.',
        numerator: null,
        denominator: roleDecisions.length,
        value: null,
        displayValue: roleDecisions.length === 0 ? 'UNAVAILABLE (0 decisions)' : 'UNAVAILABLE (track age not recorded)',
        unit: 'seconds',
        status: 'UNAVAILABLE',
        timeRange: 'N/A',
        limitations: 'No belief track age telemetry recorded at decision time.',
      });
    }

    // 3. Confidence vs Correctness (Calibration Gap) — strictly derived from recorded subjective confidence & empirical correctness
    const correctnessItems: number[] = [
      ...roleDiagnoses.map((d) => (d.isCorrect ? 1 : 0)),
      ...roleProbes.map((p) => (p.score >= 0.7 ? 1 : 0)),
    ];
    const confidenceItems = roleDecisions
      .map((d) => d.confidence)
      .filter((c): c is number => typeof c === 'number' && !isNaN(c));

    if (correctnessItems.length > 0 && confidenceItems.length > 0) {
      const avgConfidence = confidenceItems.reduce((a, b) => a + b, 0) / confidenceItems.length;
      const avgCorrectness = correctnessItems.reduce((a, b) => a + b, 0) / correctnessItems.length;
      const gap = Math.abs(avgConfidence - avgCorrectness);
      metrics.push({
        metricId: 'CONFIDENCE_VS_CORRECTNESS',
        name: 'Confidence vs Correctness (Calibration Gap)',
        definition: 'Divergence between recorded self-reported confidence and empirical ground-truth accuracy.',
        calculationMethod: '|Mean Recorded Confidence - Mean Empirical Correctness| across decisions, probes, and diagnoses.',
        numerator: this.safeRound(gap, 3),
        denominator: correctnessItems.length,
        value: this.safeRound(gap, 2),
        displayValue: `${Math.round(gap * 100)}% gap`,
        unit: 'percentage',
        status: 'AVAILABLE',
        timeRange: 'Recorded decisions, freeze probes, and outage diagnoses',
        limitations: 'Pairs recorded order confidence against empirical diagnosis and SAGAT probe accuracy.',
      });
    } else {
      metrics.push({
        metricId: 'CONFIDENCE_VS_CORRECTNESS',
        name: 'Confidence vs Correctness (Calibration Gap)',
        definition: 'Divergence between recorded self-reported confidence and empirical ground-truth accuracy.',
        calculationMethod: '|Mean Recorded Confidence - Mean Empirical Correctness|.',
        numerator: null,
        denominator: 0,
        value: null,
        displayValue: 'UNAVAILABLE (requires confidence + correctness records)',
        unit: 'percentage',
        status: 'UNAVAILABLE',
        timeRange: 'N/A',
        limitations: 'Requires both recorded decision confidence and evaluated probes or diagnoses.',
      });
    }

    // 4. Situation-Awareness Probe Accuracy
    if (roleProbes.length > 0) {
      const sumProbeScore = roleProbes.reduce((acc, p) => acc + (p.score || 0), 0);
      const avgProbeScore = sumProbeScore / roleProbes.length;
      metrics.push({
        metricId: 'SAGAT_ACCURACY',
        name: 'Situation-Awareness Probe Accuracy (SAGAT)',
        definition: 'Accuracy score across Endsley Level 1 (Perception), Level 2 (Comprehension), and Level 3 (Projection).',
        calculationMethod: 'Sum of probe response scores divided by total administered probes.',
        numerator: this.safeRound(sumProbeScore, 2),
        denominator: roleProbes.length,
        value: this.safeRound(avgProbeScore * 100, 1),
        displayValue: `${Math.round(avgProbeScore * 100)}%`,
        unit: 'percentage',
        status: 'AVAILABLE',
        timeRange: `Ticks ${roleProbes[0]?.tick} – ${roleProbes[roleProbes.length - 1]?.tick}`,
        limitations: 'Instructor-adjustable training heuristic. Scores compare responses with simulator ground truth.',
      });
    } else {
      metrics.push({
        metricId: 'SAGAT_ACCURACY',
        name: 'Situation-Awareness Probe Accuracy (SAGAT)',
        definition: 'Accuracy score across Endsley Levels 1-3 administered freeze probes.',
        calculationMethod: 'Sum of probe scores divided by total administered probes.',
        numerator: null,
        denominator: 0,
        value: null,
        displayValue: 'UNAVAILABLE (No probes triggered)',
        unit: 'percentage',
        status: 'UNAVAILABLE',
        timeRange: 'N/A',
        limitations: 'No SAGAT freeze probes were responded to by this participant during this run.',
      });
    }

    // 5. Outage Diagnosis Accuracy
    if (roleDiagnoses.length > 0) {
      const correctCount = roleDiagnoses.filter((d) => d.isCorrect).length;
      const accuracy = (correctCount / roleDiagnoses.length) * 100;
      metrics.push({
        metricId: 'OUTAGE_DIAGNOSIS_ACCURACY',
        name: 'Outage Diagnosis Accuracy',
        definition: 'Proportion of submitted communications failure diagnoses verified correct against ground truth.',
        calculationMethod: 'Correct diagnoses divided by total submitted diagnoses.',
        numerator: correctCount,
        denominator: roleDiagnoses.length,
        value: this.safeRound(accuracy, 1),
        displayValue: `${Math.round(accuracy)}% (${correctCount}/${roleDiagnoses.length})`,
        unit: 'percentage',
        status: 'AVAILABLE',
        timeRange: `Ticks ${roleDiagnoses[0]?.tick} – ${roleDiagnoses[roleDiagnoses.length - 1]?.tick}`,
        limitations: 'Verifies whether trainee isolated electronic attack, terrain masking, equipment failure, or cyber intrusion.',
      });
    } else {
      metrics.push({
        metricId: 'OUTAGE_DIAGNOSIS_ACCURACY',
        name: 'Outage Diagnosis Accuracy',
        definition: 'Proportion of submitted communications failure diagnoses verified correct against ground truth.',
        calculationMethod: 'Correct diagnoses divided by total submitted diagnoses.',
        numerator: null,
        denominator: 0,
        value: null,
        displayValue: 'UNAVAILABLE (0 submitted)',
        unit: 'percentage',
        status: 'UNAVAILABLE',
        timeRange: 'N/A',
        limitations: 'No comms outage diagnoses were submitted by this participant.',
      });
    }

    // 6. PACE Usage (decisions + messages using non-PRIMARY PACE tiers)
    const paceDecisions = roleDecisions.filter((d) => (d.rationaleTags || []).includes('PACE_FAILOVER') || d.decisionType.includes('PACE'));
    const paceMessages = roleMessagesSent.filter((m) => m.paceTier && m.paceTier !== 'PRIMARY');
    const paceTotal = paceDecisions.length + paceMessages.length;
    metrics.push({
      metricId: 'PACE_USAGE',
      name: 'PACE Protocol Adherence & Usage',
      definition: 'Frequency of transition to Alternate, Contingency, or Emergency communications during network degradation.',
      calculationMethod: 'Count of documented PACE failover actions and alternate/contingency/emergency transmissions.',
      numerator: paceTotal,
      denominator: Math.max(1, roleDecisions.length + roleMessagesSent.length),
      value: paceTotal,
      displayValue: `${paceTotal} failover event(s)`,
      unit: 'count',
      status: 'AVAILABLE',
      timeRange: 'Full exercise duration',
      limitations: 'Measures disciplined execution of Primary/Alternate/Contingency/Emergency doctrine.',
    });

    // 7. Message and Order Delivery Outcomes
    if (roleMessagesSent.length > 0) {
      const deliveredCount = roleMessagesSent.filter((m) => m.status === 'DELIVERED').length;
      const rate = (deliveredCount / roleMessagesSent.length) * 100;
      metrics.push({
        metricId: 'MESSAGE_DELIVERY_OUTCOMES',
        name: 'Message & Order Delivery Rate',
        definition: 'Percentage of transmissions successfully received by peer commands vs lost/jammed/in-transit.',
        calculationMethod: 'Delivered messages divided by total sent messages.',
        numerator: deliveredCount,
        denominator: roleMessagesSent.length,
        value: this.safeRound(rate, 1),
        displayValue: `${Math.round(rate)}% (${deliveredCount}/${roleMessagesSent.length})`,
        unit: 'percentage',
        status: 'AVAILABLE',
        timeRange: 'Full exercise duration',
        limitations: 'Reflects environmental electromagnetic degradation and frequency selection efficacy.',
      });
    } else {
      metrics.push({
        metricId: 'MESSAGE_DELIVERY_OUTCOMES',
        name: 'Message & Order Delivery Rate',
        definition: 'Percentage of transmissions successfully received by peer commands.',
        calculationMethod: 'Delivered messages divided by total sent messages.',
        numerator: null,
        denominator: 0,
        value: null,
        displayValue: 'UNAVAILABLE (0 messages sent)',
        unit: 'percentage',
        status: 'UNAVAILABLE',
        timeRange: 'N/A',
        limitations: 'Participant sent 0 tactical messages over the network during this session.',
      });
    }

    // 8. Objective Completion (derived strictly from engine/snapshot objectives)
    if (outcomeTelemetry.totalObjectives > 0) {
      const pct = (outcomeTelemetry.objectivesCompleted / outcomeTelemetry.totalObjectives) * 100;
      metrics.push({
        metricId: 'OBJECTIVE_COMPLETION',
        name: 'Objective Completion',
        definition: 'Status of primary and secondary tactical objectives defined by the active scenario.',
        calculationMethod: 'Completed scenario objectives divided by total scenario objectives.',
        numerator: outcomeTelemetry.objectivesCompleted,
        denominator: outcomeTelemetry.totalObjectives,
        value: this.safeRound(pct, 1),
        displayValue: `${this.safeRound(pct, 1)}% (${outcomeTelemetry.objectivesCompleted}/${outcomeTelemetry.totalObjectives} Objectives)`,
        unit: 'percentage',
        status: 'AVAILABLE',
        timeRange: 'Full exercise duration',
        limitations: 'Evaluated against operational criteria defined in scenario specifications.',
      });
    } else {
      metrics.push({
        metricId: 'OBJECTIVE_COMPLETION',
        name: 'Objective Completion',
        definition: 'Status of tactical objectives defined by the active scenario.',
        calculationMethod: 'Completed objectives divided by total objectives.',
        numerator: null,
        denominator: 0,
        value: null,
        displayValue: 'UNAVAILABLE (0 objectives configured)',
        unit: 'percentage',
        status: 'UNAVAILABLE',
        timeRange: 'N/A',
        limitations: 'Scenario has no configured mission objectives.',
      });
    }

    // 9. Coordination Indicators
    const coordTransmissions = roleMessagesSent.length + roleMessagesRecv.length;
    metrics.push({
      metricId: 'COORDINATION_INDICATORS',
      name: 'Inter-Role Coordination Volume',
      definition: 'Total bidirectional operational exchanges between this participant and adjacent commands.',
      calculationMethod: 'Total messages sent and received by this role.',
      numerator: coordTransmissions,
      denominator: null,
      value: coordTransmissions,
      displayValue: `${coordTransmissions} transmissions`,
      unit: 'count',
      status: 'AVAILABLE',
      timeRange: 'Full exercise duration',
      limitations: 'Higher volume reflects active cross-domain synchronisation despite comms friction.',
    });

    // 10. Decisions Based on Stale or Contradictory Information
    if (roleDecisions.length > 0) {
      const staleOrContradictory = roleDecisions.filter(
        (d) => (d.informationAgeSecs !== null && d.informationAgeSecs > 30) || (d.rationaleTags || []).includes('CONFLICTING_REPORTS')
      );
      const freq = (staleOrContradictory.length / roleDecisions.length) * 100;
      metrics.push({
        metricId: 'STALE_CONTRADICTORY_DECISIONS',
        name: 'Decisions on Stale / Contradictory Intelligence',
        definition: 'Rate of orders committed where underlying tracks exceeded 30s staleness or contained contradictory reports.',
        calculationMethod: 'Stale/contradictory decisions divided by total committed decisions.',
        numerator: staleOrContradictory.length,
        denominator: roleDecisions.length,
        value: this.safeRound(freq, 1),
        displayValue: `${Math.round(freq)}% (${staleOrContradictory.length}/${roleDecisions.length})`,
        unit: 'percentage',
        status: 'AVAILABLE',
        timeRange: 'Full exercise duration',
        limitations: 'Identifies tendency to act impulsively on outdated radar/SIGINT tracks without re-verification.',
      });
    } else {
      metrics.push({
        metricId: 'STALE_CONTRADICTORY_DECISIONS',
        name: 'Decisions on Stale / Contradictory Intelligence',
        definition: 'Rate of orders committed where underlying tracks exceeded 30s staleness.',
        calculationMethod: 'Stale decisions divided by total committed decisions.',
        numerator: null,
        denominator: 0,
        value: null,
        displayValue: 'UNAVAILABLE (0 decisions)',
        unit: 'percentage',
        status: 'UNAVAILABLE',
        timeRange: 'N/A',
        limitations: 'No decisions committed to assess intelligence staleness vulnerability.',
      });
    }

    const sessionRow = db.prepare('SELECT scenario_id, scenario_version, curriculum_id, curriculum_version FROM sessions WHERE id = ?').get(sessionId) as any;
    const adaptCfgRow = db
      .prepare('SELECT policy_version FROM session_adaptive_configs WHERE session_id = ?')
      .get(sessionId) as { policy_version?: string } | undefined;
    const attemptCurriculumRow = sessionRow?.curriculum_id
      ? null
      : (db
          .prepare('SELECT curriculum_id, curriculum_version FROM training_attempts WHERE session_id = ? AND curriculum_id IS NOT NULL ORDER BY created_at DESC LIMIT 1')
          .get(sessionId) as { curriculum_id?: string | null; curriculum_version?: number | null } | undefined);
    const curriculumRow = {
      curriculum_id: sessionRow?.curriculum_id ?? attemptCurriculumRow?.curriculum_id ?? null,
      curriculum_version: sessionRow?.curriculum_version ?? attemptCurriculumRow?.curriculum_version ?? null,
    };

    const decIds = roleDecisions.slice(0, 50).map((d) => d.id);
    const diagIds = roleDiagnoses.slice(0, 50).map((d) => d.id);
    const probeIds = roleProbes.slice(0, 50).map((p) => p.id);
    const msgSentIds = roleMessagesSent.slice(0, 50).map((m) => m.id);
    const allMsgIds = [...roleMessagesSent, ...roleMessagesRecv].slice(0, 50).map((m) => m.id);

    const provenanceLookup: Record<string, { sourceEventTypes: string[]; sourceIds: string[]; totalCount: number; missingRule: string }> = {
      DECISION_LATENCY: {
        sourceEventTypes: ['DECISIONS_TABLE', 'ORDER_ISSUED'],
        sourceIds: decIds,
        totalCount: roleDecisions.length,
        missingRule: 'Missing decisionLatencySecs or 0 recorded orders reports UNAVAILABLE without zero-imputation.',
      },
      INFORMATION_AGE: {
        sourceEventTypes: ['DECISIONS_TABLE', 'BELIEF_TRACK_SNAPSHOT'],
        sourceIds: decIds,
        totalCount: roleDecisions.length,
        missingRule: 'Requires persisted track age metadata at decision commit; otherwise UNAVAILABLE.',
      },
      CONFIDENCE_VS_CORRECTNESS: {
        sourceEventTypes: ['DECISIONS_TABLE', 'DIAGNOSES_TABLE', 'PROBE_RESPONSES_TABLE'],
        sourceIds: [...decIds, ...diagIds, ...probeIds].slice(0, 50),
        totalCount: roleDecisions.length + roleDiagnoses.length + roleProbes.length,
        missingRule: 'Requires both recorded decision confidence and at least one graded diagnosis or SAGAT probe.',
      },
      SAGAT_ACCURACY: {
        sourceEventTypes: ['PROBE_RESPONSES_TABLE', 'FREEZE_PROBE_ANSWERED'],
        sourceIds: probeIds,
        totalCount: roleProbes.length,
        missingRule: 'Zero administered probes reports UNAVAILABLE rather than assuming 100% or 0% awareness.',
      },
      OUTAGE_DIAGNOSIS_ACCURACY: {
        sourceEventTypes: ['DIAGNOSES_TABLE', 'OUTAGE_DIAGNOSIS_SUBMITTED'],
        sourceIds: diagIds,
        totalCount: roleDiagnoses.length,
        missingRule: 'Requires at least one participant diagnosis compared against ground-truth outage records.',
      },
      PACE_USAGE: {
        sourceEventTypes: ['MESSAGES_TABLE', 'COMM_MESSAGE_TRANSMITTED'],
        sourceIds: msgSentIds,
        totalCount: roleMessagesSent.length,
        missingRule: 'Zero transmitted comms under outage conditions reports 0 PACE shifts.',
      },
      MESSAGE_DELIVERY_OUTCOMES: {
        sourceEventTypes: ['MESSAGES_TABLE', 'COMM_MESSAGE_DELIVERED'],
        sourceIds: msgSentIds,
        totalCount: roleMessagesSent.length,
        missingRule: 'Zero outbound messages reports UNAVAILABLE rather than assuming 100% delivery.',
      },
      OBJECTIVE_COMPLETION: {
        sourceEventTypes: ['OBJECTIVES_EVALUATION', 'SCENARIO_OUTCOME_STATE'],
        sourceIds: [...decIds, ...diagIds].slice(0, 50),
        totalCount: Math.max(outcomeTelemetry.totalObjectives, roleDecisions.length),
        missingRule: 'Scenarios with 0 configured objectives report UNAVAILABLE.',
      },
      COORDINATION_INDICATORS: {
        sourceEventTypes: ['MESSAGES_TABLE', 'SAGAT_PROBE_CROSS_ROLE'],
        sourceIds: allMsgIds,
        totalCount: roleMessagesSent.length + roleMessagesRecv.length,
        missingRule: 'Counts cross-role coordination messages directly without fabrication.',
      },
      STALE_CONTRADICTORY_DECISIONS: {
        sourceEventTypes: ['DECISIONS_TABLE', 'ORDER_ISSUED'],
        sourceIds: decIds,
        totalCount: roleDecisions.length,
        missingRule: 'Zero committed orders reports UNAVAILABLE.',
      },
    };

    const scenVersion = Number(sessionRow?.scenario_version || 1);
    const currId = curriculumRow?.curriculum_id || null;
    const currVersion = curriculumRow?.curriculum_version ?? null;
    const adaptVer = adaptCfgRow?.policy_version || null;

    return metrics.map((m) => {
      const prov = provenanceLookup[m.metricId];
      return {
        ...m,
        calculationVersion: 'ps26248-metrics-v2.1',
        sourceEventTypes: prov?.sourceEventTypes || ['PERSISTED_SESSION_EVENTS'],
        sourceEventIds: prov?.sourceIds || [],
        sourceRecordCount: prov?.totalCount ?? (m.denominator || 0),
        missingDataTreatment: prov?.missingRule || 'Reports UNAVAILABLE cleanly whenever source denominator is 0.',
        scenarioVersion: scenVersion,
        curriculumId: currId,
        curriculumVersion: currVersion,
        adaptationPolicyVersion: adaptVer,
      };
    });
  }

  /**
   * Evaluate Process vs Outcome using the 4-Quadrant Framework.
   */
  static evaluateProcessVsOutcome(sessionId: string, targetRole: string): ProcessOutcomeEvaluation {
    const { sessionRow, decisions, diagnoses, probes } = AARAnalyticsService.getSessionData(sessionId);
    const telemetry = AARAnalyticsService.getSessionOutcomeTelemetry(sessionId);

    const roleDecisions = decisions.filter((d) => !targetRole || targetRole === 'ALL' || d.role === targetRole);
    const roleDiagnoses = diagnoses.filter((d) => !targetRole || targetRole === 'ALL' || d.role === targetRole);
    const roleProbes = probes.filter((p) => !targetRole || targetRole === 'ALL' || p.role === targetRole);

    if (decisions.length === 0 && diagnoses.length === 0) {
      return {
        classification: 'INSUFFICIENT_EVIDENCE',
        processScore: 0,
        outcomeScore: 0,
        thresholds: { process: 60, outcome: 60 },
        evidence: [
          'No operational orders or decisions recorded in simulation database.',
          'No comms outage diagnoses submitted by participant.',
          'Insufficient evidentiary basis to conduct valid process or outcome evaluation.',
        ],
        rulesApplied: ['Rule E-01: Exercises with 0 recorded decisions default to INSUFFICIENT_EVIDENCE.'],
        justification: 'The participant took no recorded actions. In accordance with DSSC AAR standard, the system will not fabricate an evaluation.',
      };
    }

    const scoringRubric = telemetry.scenario?.scoringRubric || {
      processWeights: {
        decisionLatency: 0.15,
        informationAge: 0.15,
        paceUsage: 0.10,
        emconDiscipline: 0.10,
        diagnosisAccuracy: 0.15,
        coordination: 0.10,
        situationAwareness: 0.10,
        commandersIntentAlignment: 0.05,
        sourceVerification: 0.05,
        contradictionHandling: 0.05,
      },
      outcomeWeights: {
        missionObjectives: 0.40,
        time: 0.15,
        casualties: 0.20,
        fratricide: 0.15,
        assetLoss: 0.10,
      },
    };

    const scoringEngine = new ScoringEngine(scoringRubric as any);
    const activeProbes = roleProbes.length > 0 ? roleProbes : probes;
    const avgProbeScore = activeProbes.length > 0
      ? activeProbes.reduce((sum, p) => sum + p.score, 0) / activeProbes.length
      : 0;
    const currentTick = sessionRow?.current_tick || 1;
    const activeDecisions = roleDecisions.length > 0 ? roleDecisions : decisions;
    const activeDiagnoses = roleDiagnoses.length > 0 ? roleDiagnoses : diagnoses;

    const result = scoringEngine.computePlayerScore(
      targetRole || 'HQ_COMMANDER',
      activeDecisions as any,
      avgProbeScore,
      activeDiagnoses as any,
      telemetry.objectivesCompleted,
      telemetry.totalObjectives,
      0, // fratricides
      telemetry.casualtyRate,
      Math.max(1, currentTick),
      telemetry.paceUsageCount,
      telemetry.emconViolations
    );

    const processScore = Math.round(result.processScore.composite * 100);
    const outcomeScore = Math.round(result.outcomeScore.composite * 100);

    const isGoodProcess = processScore >= 60;
    const isGoodOutcome = outcomeScore >= 60;

    let classification: ProcessOutcomeClassification;
    let justification: string;

    if (isGoodProcess && isGoodOutcome) {
      classification = 'GOOD_PROCESS_GOOD_OUTCOME';
      justification = 'Mastery / Mission Success: The officer followed disciplined verification, timely PACE failover, and achieved tactical objectives with low attrition.';
    } else if (isGoodProcess && !isGoodOutcome) {
      classification = 'GOOD_PROCESS_BAD_OUTCOME';
      justification = 'Doctrinal Discipline in Adverse Friction: Decision-making process was sound and followed protocols, but unfavorable enemy dynamics or heavy degradation prevented objective fulfillment.';
    } else if (!isGoodProcess && isGoodOutcome) {
      classification = 'BAD_PROCESS_GOOD_OUTCOME';
      justification = 'Dangerous Luck: Objectives were achieved despite procedural violations (reliance on unverified rumors, stale tracks, or skipping diagnosis verification). High future risk.';
    } else {
      classification = 'BAD_PROCESS_BAD_OUTCOME';
      justification = 'Systemic Breakdown: Flawed decision process coupled with severe operational mission failure and high loss.';
    }

    const objPct = telemetry.totalObjectives > 0
      ? `${Math.round((telemetry.objectivesCompleted / telemetry.totalObjectives) * 100)}%`
      : 'N/A';

    const evidence: string[] = [
      `Process Score: ${processScore}/100 (Threshold: 60)`,
      `Outcome Score: ${outcomeScore}/100 (Threshold: 60)`,
      `Decision Latency Index: ${Math.round(result.processScore.decisionLatency * 100)}%`,
      `PACE Protocol Adherence: ${Math.round(result.processScore.paceUsage * 100)}% (${telemetry.paceUsageCount} failover events)`,
      `Diagnosis Verification: ${Math.round(result.processScore.diagnosisAccuracy * 100)}%`,
      `Mission Objectives Completed: ${telemetry.objectivesCompleted}/${telemetry.totalObjectives} (${objPct})`,
    ];

    const rulesApplied: string[] = [
      'DSSC Rubric 2026: Process threshold fixed at 60.0% composite score.',
      'DSSC Rubric 2026: Outcome threshold fixed at 60.0% composite score.',
      'Outcome decoupling rule: Process quality evaluated independently of final mission casualty state.',
    ];

    return {
      classification,
      processScore,
      outcomeScore,
      thresholds: { process: 60, outcome: 60 },
      evidence,
      rulesApplied,
      justification,
    };
  }

  /**
   * Decision-Time Information Reconstruction at exact simulation tick.
   */
  static getDecisionReconstruction(sessionId: string, decisionId: string, requestingUser: any): DecisionReconstruction | null {
    const { decisions, messages, events } = AARAnalyticsService.getSessionData(sessionId);
    const decision = decisions.find((d) => d.id === decisionId);
    if (!decision) return null;

    const tick = decision.tick;
    const isAuthorized = AARAnalyticsService.isInstructor(requestingUser);

    const availableMessages = messages
      .filter((m) => (m.toRole === decision.role || m.toRole === 'ALL') && m.deliveredAtTick !== null && m.deliveredAtTick <= tick)
      .map((m) => ({
        id: m.id,
        fromRole: m.fromRole,
        content: m.content,
        sentTick: m.sentAtTick,
        deliveredTick: m.deliveredAtTick,
        status: m.status,
      }));

    // Find snapshot closest to tick (using real SerializedWorldSnapshot structure)
    const snapshotRow = db.prepare(`
      SELECT snapshot_json FROM session_snapshots
      WHERE session_id = ? AND tick <= ?
      ORDER BY tick DESC LIMIT 1
    `).get(sessionId, tick) as any;

    let beliefStateAtTick = null;
    let groundTruthAtTick: any = null;
    let commsStatusAtTick: DecisionReconstruction['commsStatusAtTick'] = null;

    if (snapshotRow) {
      const parsed = this.parseJsonSafe(snapshotRow.snapshot_json, null);
      if (parsed) {
        beliefStateAtTick = parsed.beliefs?.[decision.role] || null;
        if (isAuthorized) {
          groundTruthAtTick = parsed.entities || null;
        } else {
          groundTruthAtTick = '[REDACTED: White Cell Director Authorization Required]';
        }

        const links = Array.isArray(parsed.commGraph?.links) ? parsed.commGraph.links : [];
        const nodes = Array.isArray(parsed.commGraph?.nodes) ? parsed.commGraph.nodes : [];
        const activeNode = nodes.find((n: any) => n.id?.toUpperCase().includes(decision.role.split('_')[0])) || nodes[0];
        commsStatusAtTick = {
          nodeId: activeNode?.id || `node-${decision.role.toLowerCase()}`,
          activePace: decision.rationaleTags.includes('PACE_FAILOVER')
            ? 'ALTERNATE'
            : (activeNode?.activePace || 'PRIMARY'),
          links: links.map((l: any) => ({
            linkId: l.id,
            target: l.toNodeId,
            status: l.status,
            paceTier: l.paceTier,
            jammingLevel: l.jammingLevel ?? 0,
          })),
        };
      }
    } else if (!isAuthorized) {
      groundTruthAtTick = '[REDACTED: White Cell Director Authorization Required]';
    }

    // Subsequent events within 20 ticks (redact ground truth / inject events for trainees)
    const subsequentEvents = events
      .filter((e) => e.tick > tick && e.tick <= tick + 20)
      .filter((e) => isAuthorized || !['INJECT_TRIGGERED', 'CONTACT_DETECTED', 'ENTITY_MOVED'].includes(e.eventType))
      .slice(0, 10)
      .map((e) => ({ tick: e.tick, type: e.eventType, payload: e.payload }));

    return {
      decisionId: decision.id,
      sessionId: decision.sessionId,
      tick: decision.tick,
      role: decision.role,
      action: decision.decisionType,
      rationale: decision.rationale,
      rationaleTags: decision.rationaleTags,
      confidence: decision.confidence,
      assessedInfoQuality: decision.informationQuality,
      informationAgeSecs: decision.informationAgeSecs,
      decisionLatencySecs: decision.decisionLatencySecs,
      sourcesUsed: decision.sourcesUsed,
      conflictingReports: decision.rationaleTags.includes('CONFLICTING_REPORTS') ? ['Conflicting intelligence reports noted at decision tick'] : [],
      commsStatusAtTick,
      informationAvailable: availableMessages,
      beliefStateAtTick,
      groundTruthAtTick,
      subsequentEvents,
    };
  }

  /**
   * Situational Awareness (SAGAT) Analytics.
   */
  static getSituationAwarenessAnalytics(sessionId: string, includeGroundTruth = true) {
    const { probes } = AARAnalyticsService.getSessionData(sessionId);

    const probeBreakdown = probes.map((p) => ({
      id: p.id,
      probeId: p.probeId,
      tick: p.tick,
      role: p.role,
      question: p.question,
      level: p.level,
      levelName: p.level === 1 ? 'Perception' : p.level === 2 ? 'Comprehension' : 'Projection',
      responseText: p.responseText,
      groundTruthAnswer: includeGroundTruth ? p.groundTruthAnswer : '[REDACTED]',
      score: p.score,
      scorePct: Math.round(p.score * 100),
      responseTimeMs: p.responseTimeMs,
    }));

    const accuracyByLevel = {
      level1: { sum: 0, count: 0, avg: 0 },
      level2: { sum: 0, count: 0, avg: 0 },
      level3: { sum: 0, count: 0, avg: 0 },
    };

    probes.forEach((p) => {
      if (p.level === 1) { accuracyByLevel.level1.sum += p.score; accuracyByLevel.level1.count++; }
      else if (p.level === 2) { accuracyByLevel.level2.sum += p.score; accuracyByLevel.level2.count++; }
      else if (p.level === 3) { accuracyByLevel.level3.sum += p.score; accuracyByLevel.level3.count++; }
    });

    if (accuracyByLevel.level1.count > 0) accuracyByLevel.level1.avg = Math.round((accuracyByLevel.level1.sum / accuracyByLevel.level1.count) * 100);
    if (accuracyByLevel.level2.count > 0) accuracyByLevel.level2.avg = Math.round((accuracyByLevel.level2.sum / accuracyByLevel.level2.count) * 100);
    if (accuracyByLevel.level3.count > 0) accuracyByLevel.level3.avg = Math.round((accuracyByLevel.level3.sum / accuracyByLevel.level3.count) * 100);

    const overallAvg = probes.length > 0 ? Math.round((probes.reduce((acc, p) => acc + p.score, 0) / probes.length) * 100) : 0;

    return {
      overallAccuracyPct: overallAvg,
      totalProbesAdministered: probes.length,
      accuracyByLevel,
      probes: probeBreakdown,
      note: 'Instructor-adjustable training heuristic. Derived from SAGAT freeze frames comparing trainee reports to simulation ground truth.',
    };
  }

  /**
   * Team Performance Analytics.
   */
  static getTeamPerformanceAnalytics(sessionId: string) {
    const { participants, decisions, messages } = AARAnalyticsService.getSessionData(sessionId);
    const session = sessionManager.getSession(sessionId);

    const roles = Array.from(new Set(participants.map((p) => p.role).concat(decisions.map((d) => d.role))));
    const roleComparisons = roles.map((role) => {
      const roleDecisions = decisions.filter((d) => d.role === role);
      const roleMsgsSent = messages.filter((m) => m.fromRole === role);
      const latencyDecisions = roleDecisions.filter((d) => d.decisionLatencySecs !== null);
      const avgLatency = latencyDecisions.length > 0
        ? Math.round((latencyDecisions.reduce((acc, d) => acc + (d.decisionLatencySecs as number), 0) / latencyDecisions.length) * 10) / 10
        : null;
      return {
        role,
        decisionsCount: roleDecisions.length,
        averageLatencySecs: avgLatency,
        messagesSent: roleMsgsSent.length,
        deliveredRatePct: roleMsgsSent.length > 0 ? Math.round((roleMsgsSent.filter((m) => m.status === 'DELIVERED').length / roleMsgsSent.length) * 100) : null,
        paceTransitions: roleDecisions.filter((d) => (d.rationaleTags || []).includes('PACE_FAILOVER')).length + roleMsgsSent.filter((m) => m.paceTier !== 'PRIMARY').length,
      };
    });

    const deliveredCount = messages.filter((m) => m.status === 'DELIVERED').length;
    const coordinationScorePct = messages.length > 0
      ? Math.round((deliveredCount / messages.length) * 100)
      : null;

    return {
      roleComparisons,
      sharedSADivergenceHistory: session?.divergenceHistory || [],
      totalMessagesTransmitted: messages.length,
      teamDeliveredMessages: deliveredCount,
      teamJammedMessages: messages.filter((m) => m.status === 'JAMMED').length,
      teamDroppedMessages: messages.filter((m) => m.status === 'DROPPED').length,
      coordinationScorePct,
    };
  }

  /**
   * Communication and Outage Diagnosis Review.
   */
  static getCommunicationAndDiagnosisReview(sessionId: string) {
    const { messages, diagnoses, events } = AARAnalyticsService.getSessionData(sessionId);

    const degradedEvents = events.filter(
      (e) => e.eventType === 'COMM_DEGRADED' || e.eventType === 'JAMMING_TRIGGERED' || e.eventType === 'INJECT_TRIGGERED'
    );
    const degradationTimeline = degradedEvents.map((e) => ({
      tick: e.tick,
      type: e.eventType,
      summary: e.payload?.description || e.payload?.label || `Disruption event: ${e.payload?.type || e.eventType}`,
      affectedLink: e.payload?.linkId || e.payload?.targetLink || 'TACTICAL_NET',
      cause: e.payload?.type || e.payload?.cause || 'ELECTROMAGNETIC_DISRUPTION',
    }));

    return {
      degradationTimeline,
      diagnoses: diagnoses.map((d) => ({
        id: d.id,
        tick: d.tick,
        role: d.role,
        suspectedCause: d.suspectedCause,
        isCorrect: d.isCorrect,
        evidence: d.evidence,
        feedback: d.feedback,
        affectedSystems: d.affectedSystems,
        remediationAttempted: d.remediationAttempted,
      })),
      telemetry: {
        total: messages.length,
        delivered: messages.filter((m) => m.status === 'DELIVERED').length,
        jammed: messages.filter((m) => m.status === 'JAMMED').length,
        dropped: messages.filter((m) => m.status === 'DROPPED').length,
      },
    };
  }

  /**
   * Unified Decision Timeline Markers.
   */
  static getDecisionTimeline(sessionId: string, filterRole?: string, includeGroundTruth = true) {
    const { decisions, diagnoses, probes, events } = AARAnalyticsService.getSessionData(sessionId);

    const timeline: Array<{
      id: string;
      tick: number;
      type: 'DECISION' | 'DIAGNOSIS' | 'PROBE' | 'INJECT' | 'DISRUPTION' | 'OBJECTIVE';
      role?: string;
      title: string;
      summary: string;
      payload: any;
    }> = [];

    decisions
      .filter((d) => !filterRole || d.role === filterRole)
      .forEach((d) => {
        timeline.push({
          id: `dec-${d.id}`,
          tick: d.tick,
          type: 'DECISION',
          role: d.role,
          title: `Order: ${d.decisionType}`,
          summary: d.rationale || 'Operational order committed',
          payload: { confidence: d.confidence, rationaleTags: d.rationaleTags, infoAge: d.informationAgeSecs },
        });
      });

    diagnoses
      .filter((d) => !filterRole || d.role === filterRole)
      .forEach((d) => {
        timeline.push({
          id: `diag-${d.id}`,
          tick: d.tick,
          type: 'DIAGNOSIS',
          role: d.role,
          title: `Diagnosis: ${d.suspectedCause}`,
          summary: d.isCorrect ? 'Verified root cause' : 'Incorrect diagnostic assessment',
          payload: { isCorrect: d.isCorrect, feedback: d.feedback, evidence: d.evidence },
        });
      });

    probes
      .filter((p) => !filterRole || p.role === filterRole)
      .forEach((p) => {
        timeline.push({
          id: `prb-${p.id}`,
          tick: p.tick,
          type: 'PROBE',
          role: p.role,
          title: `Freeze Probe (L${p.level})`,
          summary: p.question,
          payload: { score: p.score, response: p.responseText, groundTruth: includeGroundTruth ? p.groundTruthAnswer : '[REDACTED]' },
        });
      });

    events.forEach((e) => {
      if (e.eventType === 'COMM_DEGRADED' || e.eventType === 'JAMMING_TRIGGERED') {
        timeline.push({
          id: `ev-${e.id}`,
          tick: e.tick,
          type: 'DISRUPTION',
          title: `Signal Disruption: ${e.eventType}`,
          summary: e.payload?.description || 'Link degraded by EW',
          payload: e.payload,
        });
      } else if (e.eventType === 'INJECT_TRIGGERED' && includeGroundTruth) {
        timeline.push({
          id: `inj-${e.id}`,
          tick: e.tick,
          type: 'INJECT',
          title: `Tactical Inject`,
          summary: e.payload?.description || e.payload?.label || 'Scenario inject executed',
          payload: e.payload,
        });
      } else if (e.eventType === 'OBJECTIVE_COMPLETED') {
        timeline.push({
          id: `obj-${e.id}`,
          tick: e.tick,
          type: 'OBJECTIVE',
          title: `Objective Milestone`,
          summary: e.payload?.label || e.payload?.title || 'Tactical objective achieved',
          payload: e.payload,
        });
      }
    });

    timeline.sort((a, b) => a.tick - b.tick);
    return timeline;
  }

  static listAnnotations(sessionId: string, targetType?: string, targetId?: string): InstructorAnnotation[] {
    let sql = 'SELECT * FROM instructor_annotations WHERE session_id = ?';
    const params: any[] = [sessionId];
    if (targetType) {
      sql += ' AND target_type = ?';
      params.push(targetType);
    }
    if (targetId) {
      sql += ' AND target_id = ?';
      params.push(targetId);
    }
    sql += ' ORDER BY created_at ASC';

    const rows = db.prepare(sql).all(...params) as any[];
    return rows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      authorId: r.author_id,
      authorName: r.author_name,
      targetType: r.target_type,
      targetId: r.target_id,
      tick: r.tick,
      content: r.content,
      tags: this.parseJsonSafe(r.tags_json, []),
      recommendation: r.recommendation,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  static createAnnotation(
    sessionId: string,
    author: { id: string; display_name?: string; username?: string },
    data: { targetType: 'SESSION' | 'PARTICIPANT' | 'DECISION'; targetId?: string | null | undefined; tick?: number | null | undefined; content: string; tags?: string[] | undefined; recommendation?: string | null | undefined }
  ): InstructorAnnotation {
    const id = `annot-${randomUUID()}`;
    const now = new Date().toISOString();
    const authorName = author.display_name || author.username || 'Instructor';

    db.prepare(`
      INSERT INTO instructor_annotations (
        id, session_id, author_id, author_name, target_type, target_id, tick,
        content, tags_json, recommendation, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      sessionId,
      author.id,
      authorName,
      data.targetType,
      data.targetId || null,
      data.tick ?? null,
      data.content,
      JSON.stringify(data.tags || []),
      data.recommendation || null,
      now,
      now
    );

    return {
      id,
      sessionId,
      authorId: author.id,
      authorName,
      targetType: data.targetType,
      targetId: data.targetId || null,
      tick: data.tick ?? null,
      content: data.content,
      tags: data.tags || [],
      recommendation: data.recommendation || null,
      createdAt: now,
      updatedAt: now,
    };
  }

  static updateAnnotation(
    annotationId: string,
    _author: { id: string },
    data: { content?: string | undefined; tags?: string[] | undefined; recommendation?: string | null | undefined },
    sessionId?: string
  ): boolean {
    const existing = db.prepare('SELECT * FROM instructor_annotations WHERE id = ?').get(annotationId) as any;
    if (!existing) return false;
    if (sessionId && existing.session_id !== sessionId) return false;

    const now = new Date().toISOString();
    const content = data.content !== undefined ? data.content : existing.content;
    const tags = data.tags !== undefined ? JSON.stringify(data.tags) : existing.tags_json;
    const rec = data.recommendation !== undefined ? data.recommendation : existing.recommendation;

    db.prepare(`
      UPDATE instructor_annotations
      SET content = ?, tags_json = ?, recommendation = ?, updated_at = ?
      WHERE id = ?
    `).run(content, tags, rec, now, annotationId);

    return true;
  }

  static deleteAnnotation(annotationId: string, sessionId?: string): boolean {
    const res = sessionId
      ? db.prepare('DELETE FROM instructor_annotations WHERE id = ? AND session_id = ?').run(annotationId, sessionId)
      : db.prepare('DELETE FROM instructor_annotations WHERE id = ?').run(annotationId);
    return res.changes > 0;
  }
}
