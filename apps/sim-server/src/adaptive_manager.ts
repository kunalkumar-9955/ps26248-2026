import crypto from 'node:crypto';
import {
  AdaptiveInjectRecommender,
  AdaptiveRuleEngine,
  DEFAULT_ADAPTIVE_THRESHOLDS,
  DEFAULT_DIFFICULTY_LEVELS,
  DEFAULT_POLICY_VERSION,
  compareDifficultyLevels,
  mapParametersToDegradationProfile,
  mapScenarioPresetToDifficulty,
  resolveDifficultyParameters,
} from '@ps26248/engine';
import type {
  AdaptationEventRecord,
  AdaptiveDifficultyLevel,
  AdaptiveDifficultyParameters,
  AdaptiveInjectRecommendation,
  AdaptiveMetricsSnapshot,
  AdaptivePolicyMode,
  AdaptivePolicyThresholds,
  AdaptivePolicyVersion,
  AdaptiveSessionConfig,
  PersonalizedLearningFeedback,
  PlayerRole,
  Scenario,
  SimEvent,
  SupportedLanguage,
  TimedInject,
} from '@ps26248/schema';
import { db } from './db.js';
import { sessionManager } from './session_manager.js';
import { scenarioManager } from './scenario_manager.js';
import { replayManager } from './replay_manager.js';
import { AARAnalyticsService } from './aar_analytics.js';
import { resolveSessionAccess } from './auth/middleware.js';
import type { AuthUser } from './auth/permissions.js';
import { logger } from './logger.js';

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class AdaptiveManager {
  private hooksRegistered = false;

  public registerSessionHooks(): void {
    if (this.hooksRegistered) return;
    this.hooksRegistered = true;

    sessionManager.onSessionTick((sessionId, tick) => {
      // Bounded periodic evaluation outside simulation tick logic (every 5 ticks)
      if (tick > 0 && tick % 5 === 0) {
        const cfgRow = db
          .prepare('SELECT enabled, frozen FROM session_adaptive_configs WHERE session_id = ?')
          .get(sessionId) as { enabled: number; frozen: number } | undefined;
        if (cfgRow && cfgRow.enabled === 1 && cfgRow.frozen !== 1) {
          this.evaluateSession(sessionId, { respectCooldown: true });
        }
      }
    });
  }

  public listPolicyVersions(): AdaptivePolicyVersion[] {
    const rows = db.prepare('SELECT * FROM adaptation_policy_versions ORDER BY mode ASC').all() as any[];
    return rows.map((r) => ({
      id: r.id,
      version: r.version,
      name: r.name,
      mode: r.mode,
      description: r.description,
      thresholds: {
        ...DEFAULT_ADAPTIVE_THRESHOLDS,
        ...parseJsonSafe<Partial<AdaptivePolicyThresholds>>(r.config_json, {}),
      },
      createdAt: r.created_at,
    }));
  }

  public getDifficultyPresets() {
    return DEFAULT_DIFFICULTY_LEVELS;
  }

  public ensureSessionConfig(sessionId: string): AdaptiveSessionConfig {
    const existing = db
      .prepare('SELECT * FROM session_adaptive_configs WHERE session_id = ?')
      .get(sessionId) as any;

    const sessionRow = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId) as any;
    const activeSession = sessionManager.getSession(sessionId);
    const scenario: Scenario | undefined =
      activeSession?.scenario ||
      parseJsonSafe<Scenario | null>(sessionRow?.scenario_snapshot_json, null) ||
      (sessionRow?.scenario_id ? scenarioManager.getScenario(sessionRow.scenario_id) || undefined : undefined);

    if (!existing) {
      const baselineLevel: AdaptiveDifficultyLevel = scenario
        ? mapScenarioPresetToDifficulty(scenario.difficultyPreset)
        : 'INTERMEDIATE';
      const now = new Date().toISOString();
      const baselineProfile = scenario?.degradationProfile || {};

      db.prepare(`
        INSERT INTO session_adaptive_configs (
          session_id, enabled, policy_mode, policy_version,
          baseline_level, current_level, min_difficulty, max_difficulty,
          frozen, custom_params_json, thresholds_json, baseline_profile_json,
          last_evaluated_tick, updated_by, updated_at
        ) VALUES (?, 0, 'STANDARD', ?, ?, ?, 'BEGINNER', 'EXPERT', 0, '{}', '{}', ?, 0, NULL, ?)
      `).run(
        sessionId,
        DEFAULT_POLICY_VERSION,
        baselineLevel,
        baselineLevel,
        JSON.stringify(baselineProfile),
        now
      );

      return this.hydrateConfigRow(
        db.prepare('SELECT * FROM session_adaptive_configs WHERE session_id = ?').get(sessionId) as any
      );
    }

    return this.hydrateConfigRow(existing);
  }

  private hydrateConfigRow(row: any): AdaptiveSessionConfig {
    const customParameters = parseJsonSafe<Record<string, Partial<AdaptiveDifficultyParameters>>>(
      row.custom_params_json,
      {}
    );
    const thresholds: AdaptivePolicyThresholds = {
      ...DEFAULT_ADAPTIVE_THRESHOLDS,
      ...parseJsonSafe<Partial<AdaptivePolicyThresholds>>(row.thresholds_json, {}),
    };
    const currentLevel = row.current_level as AdaptiveDifficultyLevel;
    return {
      sessionId: row.session_id,
      enabled: Boolean(row.enabled),
      policyMode: row.policy_mode as AdaptivePolicyMode,
      policyVersion: row.policy_version || DEFAULT_POLICY_VERSION,
      baselineLevel: row.baseline_level as AdaptiveDifficultyLevel,
      currentLevel,
      minDifficulty: row.min_difficulty as AdaptiveDifficultyLevel,
      maxDifficulty: row.max_difficulty as AdaptiveDifficultyLevel,
      frozen: Boolean(row.frozen),
      customParameters,
      thresholds,
      lastEvaluatedTick: row.last_evaluated_tick || 0,
      activeParameters: resolveDifficultyParameters(currentLevel, customParameters),
      aiRecommendationLayerEnabled: process.env.AI_ENABLED === 'true',
      updatedBy: row.updated_by || null,
      updatedAt: row.updated_at,
    };
  }

  /**
   * Collect strictly real persisted metrics from SQLite & live runtime engine.
   * Unavailable metrics remain strictly null (never synthesized or guessed).
   */
  public collectRealMetrics(sessionId: string): AdaptiveMetricsSnapshot {
    const sessionRow = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId) as any;
    const activeSession = sessionManager.getSession(sessionId);
    const tick = activeSession ? activeSession.engine.getCurrentTick() : (sessionRow?.current_tick || 0);
    const maxTicks = activeSession
      ? activeSession.scenario.maxDurationTicks
      : (sessionRow?.max_ticks || 600);
    const timeRemainingTicks = Math.max(0, maxTicks - tick);

    const sessionData = AARAnalyticsService.getSessionData(sessionId);
    const decisions = sessionData.decisions || [];
    const diagnoses = sessionData.diagnoses || [];
    const probes = sessionData.probes || [];
    const messages = sessionData.messages || [];

    // Latency: prefer explicit decisionLatencySecs when provided on decisions, otherwise real probe responseTimeMs
    const decLatenciesMs = decisions
      .map((d: any) => (typeof d.decisionLatencySecs === 'number' ? d.decisionLatencySecs * 1000 : null))
      .filter((v): v is number => v !== null);
    const probeLatenciesMs = probes
      .map((p: any) => (typeof p.responseTimeMs === 'number' ? p.responseTimeMs : null))
      .filter((v): v is number => v !== null);
    const allLatencies = decLatenciesMs.length > 0 ? decLatenciesMs : probeLatenciesMs;
    const avgDecisionLatencyMs =
      allLatencies.length > 0
        ? Math.round(allLatencies.reduce((a, b) => a + b, 0) / allLatencies.length)
        : null;

    const infoAges = decisions
      .map((d: any) => (typeof d.informationAgeSecs === 'number' ? d.informationAgeSecs : null))
      .filter((v): v is number => v !== null);
    const avgInformationAgeSecs =
      infoAges.length > 0
        ? Math.round((infoAges.reduce((a, b) => a + b, 0) / infoAges.length) * 10) / 10
        : null;

    // Confidence calibration gap (|confidence - infoQuality|)
    const calibrationDiffs = decisions
      .filter((d: any) => typeof d.confidence === 'number' && typeof d.informationQuality === 'number')
      .map((d: any) => Math.abs(d.confidence - d.informationQuality));
    const confidenceCalibrationGap =
      calibrationDiffs.length > 0
        ? Math.round((calibrationDiffs.reduce((a, b) => a + b, 0) / calibrationDiffs.length) * 1000) / 1000
        : null;

    // Contradiction recognition across conflict-tagged inputs
    const contradictionInjects = (db.prepare(
      "SELECT COUNT(*) as cnt FROM injects WHERE session_id = ? AND type IN ('CONTRADICTION', 'SPOOF', 'FALSE_ISR', 'ISR_CONFLICT')"
    ).get(sessionId) as { cnt: number } | undefined)?.cnt ?? 0;
    const flagCount = decisions.filter((d: any) => {
      const txt = `${d.rationale || ''} ${(d.rationaleTags || []).join(' ')}`.toLowerCase();
      return /(conflict|contradict|spoof|discrepanc|unverified|verify)/i.test(txt);
    }).length;
    const contradictionRecognitionRate =
      decisions.length > 0 && (contradictionInjects > 0 || flagCount > 0)
        ? Math.min(1, Math.round((flagCount / Math.max(1, contradictionInjects || decisions.length)) * 100) / 100)
        : null;

    // Comms reliability % from live links or persisted message delivery stats
    let commReliabilityPct: number | null = null;
    if (activeSession) {
      const links = activeSession.engine.getCommGraph().getAllLinks();
      if (links.length > 0) {
        const upCount = links.filter((l) => l.status === 'UP').length;
        commReliabilityPct = Math.round((upCount / links.length) * 100);
      }
    } else if (messages.length > 0) {
      const okCount = messages.filter((m: any) => m.status === 'DELIVERED').length;
      commReliabilityPct = Math.round((okCount / messages.length) * 100);
    }

    const coordinationMessagesCount = messages.filter(
      (m: any) => m.fromRole !== 'WHITE_CELL_DIRECTOR' && m.fromRole !== m.toRole
    ).length;

    const diagnosisAccuracy =
      diagnoses.length > 0
        ? Math.round((diagnoses.filter((d: any) => d.isCorrect).length / diagnoses.length) * 1000) / 1000
        : null;

    const sagatAccuracyAvg =
      probes.length > 0
        ? Math.round((probes.reduce((s: number, p: any) => s + (p.score || 0), 0) / probes.length) * 1000) / 1000
        : null;

    const outcomeTelemetry = AARAnalyticsService.getSessionOutcomeTelemetry(sessionId);
    const learningObjectivesMetRatio =
      outcomeTelemetry.totalObjectives > 0
        ? Math.round((outcomeTelemetry.objectivesCompleted / outcomeTelemetry.totalObjectives) * 1000) / 1000
        : null;

    // Pending orders / transmissions awaiting delivery
    const unresolvedDecisionsCount = messages.filter((m: any) => m.status === 'PENDING').length;

    const totalInjectsTriggered =
      (db.prepare('SELECT COUNT(*) as cnt FROM injects WHERE session_id = ?').get(sessionId) as { cnt: number })?.cnt ?? 0;

    return {
      tick,
      maxTicks,
      timeRemainingTicks,
      avgDecisionLatencyMs,
      avgInformationAgeSecs,
      contradictionRecognitionRate,
      commReliabilityPct,
      coordinationMessagesCount,
      diagnosisAccuracy,
      confidenceCalibrationGap,
      sagatAccuracyAvg,
      learningObjectivesMetRatio,
      unresolvedDecisionsCount,
      totalDecisionsCount: decisions.length,
      totalDiagnosesCount: diagnoses.length,
      totalProbesCount: probes.length,
      totalInjectsTriggered,
    };
  }

  public configureSession(
    sessionId: string,
    actor: AuthUser,
    updates: {
      enabled?: boolean;
      policyMode?: AdaptivePolicyMode;
      policyVersion?: string;
      minDifficulty?: AdaptiveDifficultyLevel;
      maxDifficulty?: AdaptiveDifficultyLevel;
      customParameters?: Record<string, Partial<AdaptiveDifficultyParameters>>;
      thresholds?: Partial<AdaptivePolicyThresholds>;
    }
  ): AdaptiveSessionConfig {
    const current = this.ensureSessionConfig(sessionId);

    const minDiff = updates.minDifficulty || current.minDifficulty;
    const maxDiff = updates.maxDifficulty || current.maxDifficulty;
    if (compareDifficultyLevels(minDiff, maxDiff) > 0) {
      throw new Error('Minimum difficulty cannot exceed maximum difficulty boundary');
    }

    const nextEnabled = updates.enabled !== undefined ? updates.enabled : current.enabled;
    const nextMode = updates.policyMode || current.policyMode;
    const nextVersion = updates.policyVersion || current.policyVersion;
    const nextCustom = updates.customParameters
      ? { ...current.customParameters, ...updates.customParameters }
      : current.customParameters;
    const nextThresholds = updates.thresholds
      ? { ...current.thresholds, ...updates.thresholds }
      : current.thresholds;
    const now = new Date().toISOString();

    if (nextMode !== current.policyMode || !nextEnabled) {
      db.prepare(`
        UPDATE adaptation_events
        SET approval_status = 'SUPERSEDED',
            review_notes = 'Superseded by instructor policy change or deactivation',
            reviewed_by = ?,
            reviewed_at = ?
        WHERE session_id = ? AND approval_status = 'PENDING'
      `).run(actor.id, now, sessionId);
    }

    db.prepare(`
      UPDATE session_adaptive_configs
      SET enabled = ?, policy_mode = ?, policy_version = ?,
          min_difficulty = ?, max_difficulty = ?,
          custom_params_json = ?, thresholds_json = ?,
          updated_by = ?, updated_at = ?
      WHERE session_id = ?
    `).run(
      nextEnabled ? 1 : 0,
      nextMode,
      nextVersion,
      minDiff,
      maxDiff,
      JSON.stringify(nextCustom),
      JSON.stringify(nextThresholds),
      actor.id,
      now,
      sessionId
    );

    const updated = this.ensureSessionConfig(sessionId);
    const active = sessionManager.getSession(sessionId);
    if (active) {
      active.engine.applyAdaptiveProfile(
        mapParametersToDegradationProfile(active.engine.getScenario().degradationProfile, updated.activeParameters),
        {
          level: updated.currentLevel,
          policyMode: updated.policyMode,
          frozen: updated.frozen,
        }
      );
    }
    return updated;
  }

  public evaluateSession(
    sessionId: string,
    options: { respectCooldown?: boolean; forceBypassCooldown?: boolean } = {}
  ) {
    const config = this.ensureSessionConfig(sessionId);
    const metrics = this.collectRealMetrics(sessionId);

    const pendingCount = (
      db
        .prepare("SELECT COUNT(*) as cnt FROM adaptation_events WHERE session_id = ? AND approval_status = 'PENDING'")
        .get(sessionId) as { cnt: number }
    ).cnt;

    const effectiveLastTick = options.forceBypassCooldown ? 0 : config.lastEvaluatedTick;
    const evalResult = AdaptiveRuleEngine.evaluate({
      config: {
        ...config,
        lastEvaluatedTick: effectiveLastTick,
      },
      metrics,
      hasPendingProposal: pendingCount > 0,
    });

    let createdProposal: AdaptationEventRecord | null = null;
    if (evalResult.proposal) {
      const now = new Date().toISOString();
      const id = `adp-${crypto.randomUUID().slice(0, 12)}`;
      db.prepare(`
        INSERT INTO adaptation_events (
          id, session_id, tick, timestamp, policy_version, policy_mode,
          action_type, previous_level, proposed_level, applied_level,
          approval_status, reason, expected_benefit,
          triggering_evidence_json, metrics_json, affected_params_json,
          actor_user_id, reviewed_by, reviewed_at, review_notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?)
      `).run(
        id,
        sessionId,
        metrics.tick,
        now,
        config.policyVersion,
        config.policyMode,
        evalResult.proposal.actionType,
        evalResult.proposal.previousLevel,
        evalResult.proposal.proposedLevel,
        evalResult.proposal.previousLevel, // Not applied until instructor approval!
        evalResult.proposal.reason,
        evalResult.proposal.expectedEducationalBenefit,
        JSON.stringify(evalResult.proposal.triggeringEvidence),
        JSON.stringify(evalResult.proposal.metricsSnapshot),
        JSON.stringify(evalResult.proposal.affectedParameters),
        now
      );

      db.prepare('UPDATE session_adaptive_configs SET last_evaluated_tick = ? WHERE session_id = ?').run(
        metrics.tick,
        sessionId
      );

      this.recordSimEvent(sessionId, metrics.tick, 'ADAPTATION_PROPOSED', {
        adaptationId: id,
        actionType: evalResult.proposal.actionType,
        previousLevel: evalResult.proposal.previousLevel,
        proposedLevel: evalResult.proposal.proposedLevel,
        reason: evalResult.proposal.reason,
      });

      createdProposal = this.getAdaptationEventById(id);
    }

    // Evaluate bounded fictional inject recommendations when enabled
    let createdRecommendation: AdaptiveInjectRecommendation | null = null;
    if (config.enabled && !config.frozen) {
      const activeSession = sessionManager.getSession(sessionId);
      const sessionRow = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId) as any;
      const scenario: Scenario | undefined =
        activeSession?.scenario ||
        parseJsonSafe<Scenario | null>(sessionRow?.scenario_snapshot_json, null) ||
        undefined;

      if (scenario) {
        const existingInjects = (
          db.prepare('SELECT id, type, trigger_tick FROM injects WHERE session_id = ?').all(sessionId) as any[]
        ).map((i) => ({ id: i.id, type: i.type, triggerTick: i.trigger_tick }));
        const pendingRecTypes = (
          db
            .prepare("SELECT inject_type FROM adaptive_inject_recommendations WHERE session_id = ? AND approval_status = 'PENDING'")
            .all(sessionId) as any[]
        ).map((r) => r.inject_type);

        const unmetRows = db
          .prepare(
            "SELECT DISTINCT category FROM objective_evaluations WHERE session_id = ? AND status IN ('NOT_MET', 'PARTIAL', 'INSUFFICIENT_EVIDENCE')"
          )
          .all(sessionId) as Array<{ category: string }>;

        const recDraft = AdaptiveInjectRecommender.recommend({
          scenario,
          currentTick: metrics.tick,
          currentLevel: config.currentLevel,
          metrics,
          existingSessionInjects: existingInjects,
          pendingRecommendationTypes: pendingRecTypes,
          unmetObjectiveCategories: unmetRows.map((u) => u.category),
        });

        if (recDraft) {
          const recId = `rec-${crypto.randomUUID().slice(0, 12)}`;
          const now = new Date().toISOString();
          db.prepare(`
            INSERT INTO adaptive_inject_recommendations (
              id, session_id, tick_recommended, inject_type, target_link_id, target_entity_id,
              parameters_json, label, description, reason, linked_objectives_json,
              validation_checks_json, approval_status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)
          `).run(
            recId,
            sessionId,
            recDraft.tickRecommended,
            recDraft.injectType,
            recDraft.targetLinkId || null,
            recDraft.targetEntityId || null,
            JSON.stringify(recDraft.parameters),
            recDraft.label,
            recDraft.description,
            recDraft.reason,
            JSON.stringify(recDraft.linkedObjectiveCodes),
            JSON.stringify(recDraft.validationChecks),
            now
          );
          createdRecommendation = this.getInjectRecommendationById(recId);
        }
      }
    }

    return {
      evaluated: evalResult.evaluated,
      skippedReason: evalResult.skippedReason,
      proposal: createdProposal,
      injectRecommendation: createdRecommendation,
      guidanceHints: evalResult.guidanceHints,
      struggleSignals: evalResult.struggleSignals,
      competenceSignals: evalResult.competenceSignals,
      metrics,
    };
  }

  public reviewAdaptationProposal(
    sessionId: string,
    eventId: string,
    reviewer: AuthUser,
    decision: 'APPROVE' | 'REJECT',
    notes?: string
  ): { event: AdaptationEventRecord; config: AdaptiveSessionConfig } {
    const evt = this.getAdaptationEventById(eventId);
    if (!evt || evt.sessionId !== sessionId) {
      throw new Error('Adaptation proposal not found for this session');
    }
    if (evt.approvalStatus !== 'PENDING') {
      throw new Error(`Proposal has already been processed (${evt.approvalStatus})`);
    }

    const now = new Date().toISOString();
    const config = this.ensureSessionConfig(sessionId);

    if (decision === 'REJECT') {
      db.prepare(`
        UPDATE adaptation_events
        SET approval_status = 'REJECTED', reviewed_by = ?, reviewed_at = ?, review_notes = ?
        WHERE id = ?
      `).run(reviewer.id, now, notes || 'Rejected by instructor oversight', eventId);

      this.recordSimEvent(sessionId, evt.tick, 'ADAPTATION_REJECTED', {
        adaptationId: eventId,
        proposedLevel: evt.proposedLevel,
        keptLevel: config.currentLevel,
        reviewedBy: reviewer.id,
        notes: notes || null,
      }, reviewer.id);

      return {
        event: this.getAdaptationEventById(eventId)!,
        config: this.ensureSessionConfig(sessionId),
      };
    }

    // APPROVED: apply difficulty change to live session engine (never base scenario in DB)
    const nextLevel = evt.proposedLevel;
    db.prepare(`
      UPDATE adaptation_events
      SET approval_status = 'APPROVED', applied_level = ?, reviewed_by = ?, reviewed_at = ?, review_notes = ?
      WHERE id = ?
    `).run(nextLevel, reviewer.id, now, notes || 'Approved by instructor', eventId);

    db.prepare(`
      UPDATE session_adaptive_configs
      SET current_level = ?, updated_by = ?, updated_at = ?
      WHERE session_id = ?
    `).run(nextLevel, reviewer.id, now, sessionId);

    this.applyDifficultyToLiveSession(sessionId, nextLevel);
    const active = sessionManager.getSession(sessionId);
    const liveTick = active ? active.engine.getCurrentTick() : evt.tick;

    this.recordSimEvent(sessionId, liveTick, 'ADAPTATION_APPROVED', {
      adaptationId: eventId,
      previousLevel: evt.previousLevel,
      appliedLevel: nextLevel,
      reviewedBy: reviewer.id,
    }, reviewer.id);

    this.recordSimEvent(sessionId, liveTick, 'ADAPTATION_APPLIED', {
      adaptationId: eventId,
      previousLevel: evt.previousLevel,
      appliedLevel: nextLevel,
      policyMode: evt.policyMode,
      affectedParameters: evt.affectedParameters,
    }, reviewer.id);

    if (active) {
      sessionManager.persistSnapshot(active);
      sessionManager.broadcastSessionMeta(active);
    }
    replayManager.clearCacheForSession(sessionId);

    return {
      event: this.getAdaptationEventById(eventId)!,
      config: this.ensureSessionConfig(sessionId),
    };
  }

  public applyManualOverride(
    sessionId: string,
    instructor: AuthUser,
    targetLevel: AdaptiveDifficultyLevel,
    reason?: string
  ): { event: AdaptationEventRecord; config: AdaptiveSessionConfig } {
    const config = this.ensureSessionConfig(sessionId);
    if (compareDifficultyLevels(targetLevel, config.minDifficulty) < 0 || compareDifficultyLevels(targetLevel, config.maxDifficulty) > 0) {
      throw new Error(`Target level ${targetLevel} is outside instructor bounds [${config.minDifficulty}..${config.maxDifficulty}]`);
    }

    const metrics = this.collectRealMetrics(sessionId);
    const prevParams = resolveDifficultyParameters(config.currentLevel, config.customParameters);
    const nextParams = resolveDifficultyParameters(targetLevel, config.customParameters);
    const now = new Date().toISOString();
    const id = `adp-${crypto.randomUUID().slice(0, 12)}`;

    db.prepare(`
      INSERT INTO adaptation_events (
        id, session_id, tick, timestamp, policy_version, policy_mode,
        action_type, previous_level, proposed_level, applied_level,
        approval_status, reason, expected_benefit,
        triggering_evidence_json, metrics_json, affected_params_json,
        actor_user_id, reviewed_by, reviewed_at, review_notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'MANUAL_OVERRIDE', ?, ?, ?, 'APPLIED', ?, ?, '[]', ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      sessionId,
      metrics.tick,
      now,
      config.policyVersion,
      config.policyMode,
      config.currentLevel,
      targetLevel,
      targetLevel,
      reason?.trim() || `Instructor manual override from ${config.currentLevel} to ${targetLevel}.`,
      'Aligns simulation friction directly to instructor pedagogical pacing assessment.',
      JSON.stringify(metrics),
      JSON.stringify({
        messageDelayMs: { from: prevParams.messageDelayMs, to: nextParams.messageDelayMs },
        messageLossProbability: { from: prevParams.messageLossProbability, to: nextParams.messageLossProbability },
        contradictionFrequency: { from: prevParams.contradictionFrequency, to: nextParams.contradictionFrequency },
        guidanceLevel: { from: prevParams.guidanceLevel, to: nextParams.guidanceLevel },
      }),
      instructor.id,
      instructor.id,
      now,
      'Manual instructor override',
      now
    );

    db.prepare(`
      UPDATE session_adaptive_configs
      SET current_level = ?, updated_by = ?, updated_at = ?
      WHERE session_id = ?
    `).run(targetLevel, instructor.id, now, sessionId);

    this.applyDifficultyToLiveSession(sessionId, targetLevel);

    this.recordSimEvent(sessionId, metrics.tick, 'ADAPTATION_APPLIED', {
      adaptationId: id,
      actionType: 'MANUAL_OVERRIDE',
      previousLevel: config.currentLevel,
      appliedLevel: targetLevel,
    }, instructor.id);

    const active = sessionManager.getSession(sessionId);
    if (active) {
      sessionManager.persistSnapshot(active);
      sessionManager.broadcastSessionMeta(active);
    }
    replayManager.clearCacheForSession(sessionId);

    return {
      event: this.getAdaptationEventById(id)!,
      config: this.ensureSessionConfig(sessionId),
    };
  }

  public setFreeze(
    sessionId: string,
    instructor: AuthUser,
    frozen: boolean,
    reason?: string
  ): { event: AdaptationEventRecord; config: AdaptiveSessionConfig } {
    const config = this.ensureSessionConfig(sessionId);
    const metrics = this.collectRealMetrics(sessionId);
    const now = new Date().toISOString();
    const id = `adp-${crypto.randomUUID().slice(0, 12)}`;
    const actionType = frozen ? 'FREEZE' : 'UNFREEZE';

    db.prepare(`
      UPDATE session_adaptive_configs
      SET frozen = ?, updated_by = ?, updated_at = ?
      WHERE session_id = ?
    `).run(frozen ? 1 : 0, instructor.id, now, sessionId);

    db.prepare(`
      INSERT INTO adaptation_events (
        id, session_id, tick, timestamp, policy_version, policy_mode,
        action_type, previous_level, proposed_level, applied_level,
        approval_status, reason, expected_benefit,
        triggering_evidence_json, metrics_json, affected_params_json,
        actor_user_id, reviewed_by, reviewed_at, review_notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'APPLIED', ?, ?, '[]', ?, '{}', ?, ?, ?, ?, ?)
    `).run(
      id,
      sessionId,
      metrics.tick,
      now,
      config.policyVersion,
      config.policyMode,
      actionType,
      config.currentLevel,
      config.currentLevel,
      config.currentLevel,
      reason?.trim() || (frozen ? 'Instructor froze adaptive difficulty transitions.' : 'Instructor resumed adaptive difficulty evaluation.'),
      frozen ? 'Locks current complexity for standardized cohort assessment.' : 'Restores rule-based adaptive monitoring.',
      JSON.stringify(metrics),
      instructor.id,
      instructor.id,
      now,
      actionType,
      now
    );

    this.applyDifficultyToLiveSession(sessionId, config.currentLevel);
    this.recordSimEvent(sessionId, metrics.tick, 'ADAPTATION_FROZEN', { frozen, level: config.currentLevel }, instructor.id);

    return {
      event: this.getAdaptationEventById(id)!,
      config: this.ensureSessionConfig(sessionId),
    };
  }

  public resetToBaseline(
    sessionId: string,
    instructor: AuthUser,
    reason?: string
  ): { event: AdaptationEventRecord; config: AdaptiveSessionConfig } {
    const configRow = db.prepare('SELECT * FROM session_adaptive_configs WHERE session_id = ?').get(sessionId) as any;
    const config = this.ensureSessionConfig(sessionId);
    const metrics = this.collectRealMetrics(sessionId);
    const now = new Date().toISOString();
    const id = `adp-${crypto.randomUUID().slice(0, 12)}`;

    // Restore original baseline difficulty level & exact initial degradation profile
    const baselineLevel = config.baselineLevel;
    const baselineProfile = parseJsonSafe<Scenario['degradationProfile'] | null>(
      configRow?.baseline_profile_json,
      null
    );

    db.prepare(`
      UPDATE session_adaptive_configs
      SET current_level = ?, frozen = 0, updated_by = ?, updated_at = ?
      WHERE session_id = ?
    `).run(baselineLevel, instructor.id, now, sessionId);

    // Supersede any lingering pending proposals cleanly
    db.prepare(`
      UPDATE adaptation_events
      SET approval_status = 'SUPERSEDED', review_notes = 'Superseded by baseline reset'
      WHERE session_id = ? AND approval_status = 'PENDING'
    `).run(sessionId);

    db.prepare(`
      INSERT INTO adaptation_events (
        id, session_id, tick, timestamp, policy_version, policy_mode,
        action_type, previous_level, proposed_level, applied_level,
        approval_status, reason, expected_benefit,
        triggering_evidence_json, metrics_json, affected_params_json,
        actor_user_id, reviewed_by, reviewed_at, review_notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'RESET_BASELINE', ?, ?, ?, 'APPLIED', ?, ?, '[]', ?, '{}', ?, ?, ?, ?, ?)
    `).run(
      id,
      sessionId,
      metrics.tick,
      now,
      config.policyVersion,
      config.policyMode,
      config.currentLevel,
      baselineLevel,
      baselineLevel,
      reason?.trim() || `Instructor reset exercise back to baseline difficulty (${baselineLevel}).`,
      'Restores exact original published scenario degradation parameters cleanly.',
      JSON.stringify(metrics),
      instructor.id,
      instructor.id,
      now,
      'Baseline scenario configuration restored',
      now
    );

    const active = sessionManager.getSession(sessionId);
    if (active) {
      if (baselineProfile && baselineProfile.delay) {
        active.engine.applyAdaptiveProfile(baselineProfile, {
          level: baselineLevel,
          policyMode: config.policyMode,
          frozen: false,
        });
      } else {
        this.applyDifficultyToLiveSession(sessionId, baselineLevel);
      }
      sessionManager.persistSnapshot(active);
      sessionManager.broadcastSessionMeta(active);
    }

    this.recordSimEvent(sessionId, metrics.tick, 'ADAPTATION_RESET', {
      adaptationId: id,
      previousLevel: config.currentLevel,
      baselineLevel,
    }, instructor.id);
    replayManager.clearCacheForSession(sessionId);

    return {
      event: this.getAdaptationEventById(id)!,
      config: this.ensureSessionConfig(sessionId),
    };
  }

  public reviewInjectRecommendation(
    sessionId: string,
    recId: string,
    instructor: AuthUser,
    decision: 'APPROVE' | 'REJECT'
  ): AdaptiveInjectRecommendation {
    const rec = this.getInjectRecommendationById(recId);
    if (!rec || rec.sessionId !== sessionId) {
      throw new Error('Inject recommendation not found for session');
    }
    if (rec.approvalStatus !== 'PENDING') {
      throw new Error(`Inject recommendation already ${rec.approvalStatus}`);
    }

    const now = new Date().toISOString();
    if (decision === 'REJECT') {
      db.prepare(`
        UPDATE adaptive_inject_recommendations
        SET approval_status = 'REJECTED', reviewed_by = ?, reviewed_at = ?
        WHERE id = ?
      `).run(instructor.id, now, recId);
      return this.getInjectRecommendationById(recId)!;
    }

    // Re-validate boundary checks against live scenario before execution
    const activeSession = sessionManager.getSession(sessionId);
    if (!rec.validationChecks.authorizedContent || !rec.validationChecks.withinScenarioBounds) {
      throw new Error('Inject recommendation failed boundary validation checks');
    }

    if (activeSession) {
      const liveTick = activeSession.engine.getCurrentTick();
      const execTick = Math.max(liveTick, rec.tickRecommended);
      const injectPayload: TimedInject = {
        id: `inj-${rec.id}`,
        type: rec.injectType,
        triggerTick: liveTick,
        label: rec.label,
        description: rec.description,
        targetLinkId: rec.targetLinkId || undefined,
        targetEntityId: rec.targetEntityId || undefined,
        parameters: { ...rec.parameters, scheduledTickHint: execTick },
        triggered: true,
      };
      sessionManager.injectEvent(sessionId, injectPayload);
    }

    db.prepare(`
      UPDATE adaptive_inject_recommendations
      SET approval_status = 'APPLIED', reviewed_by = ?, reviewed_at = ?
      WHERE id = ?
    `).run(instructor.id, now, recId);

    return this.getInjectRecommendationById(recId)!;
  }

  private applyDifficultyToLiveSession(sessionId: string, targetLevel: AdaptiveDifficultyLevel): void {
    const active = sessionManager.getSession(sessionId);
    if (!active) return;
    const cfg = this.ensureSessionConfig(sessionId);
    const params = resolveDifficultyParameters(targetLevel, cfg.customParameters);
    const updatedProfile = mapParametersToDegradationProfile(
      active.engine.getScenario().degradationProfile,
      params
    );
    active.engine.applyAdaptiveProfile(updatedProfile, {
      level: targetLevel,
      policyMode: cfg.policyMode,
      frozen: cfg.frozen,
    });
  }

  private recordSimEvent(
    sessionId: string,
    tick: number,
    type: SimEvent['type'],
    payload: Record<string, unknown>,
    actorId?: string
  ): void {
    const event: SimEvent = {
      eventId: crypto.randomUUID(),
      type,
      tick,
      realTimestamp: new Date().toISOString(),
      roomId: sessionId,
      actorId,
      payload,
      isReplay: false,
    };
    sessionManager.persistEvent(sessionId, event);
  }

  public getAdaptationEventById(id: string): AdaptationEventRecord | null {
    const r = db.prepare('SELECT * FROM adaptation_events WHERE id = ?').get(id) as any;
    if (!r) return null;
    return {
      id: r.id,
      sessionId: r.session_id,
      tick: r.tick,
      timestamp: r.timestamp,
      policyVersion: r.policy_version,
      policyMode: r.policy_mode,
      actionType: r.action_type,
      previousLevel: r.previous_level,
      proposedLevel: r.proposed_level,
      appliedLevel: r.applied_level,
      approvalStatus: r.approval_status,
      reason: r.reason,
      expectedEducationalBenefit: r.expected_benefit,
      triggeringEvidence: parseJsonSafe(r.triggering_evidence_json, []),
      metricsSnapshot: parseJsonSafe<AdaptiveMetricsSnapshot>(r.metrics_json, {
        tick: r.tick || 0,
        maxTicks: 600,
        timeRemainingTicks: 600,
        avgDecisionLatencyMs: null,
        avgInformationAgeSecs: null,
        contradictionRecognitionRate: null,
        commReliabilityPct: null,
        coordinationMessagesCount: 0,
        diagnosisAccuracy: null,
        confidenceCalibrationGap: null,
        sagatAccuracyAvg: null,
        learningObjectivesMetRatio: null,
        unresolvedDecisionsCount: 0,
        totalDecisionsCount: 0,
        totalDiagnosesCount: 0,
        totalProbesCount: 0,
        totalInjectsTriggered: 0,
      }),
      affectedParameters: parseJsonSafe(r.affected_params_json, {}),
      actorUserId: r.actor_user_id,
      reviewedBy: r.reviewed_by,
      reviewedAt: r.reviewed_at,
      reviewNotes: r.review_notes,
    };
  }

  public getInjectRecommendationById(id: string): AdaptiveInjectRecommendation | null {
    const r = db.prepare('SELECT * FROM adaptive_inject_recommendations WHERE id = ?').get(id) as any;
    if (!r) return null;
    return {
      id: r.id,
      sessionId: r.session_id,
      tickRecommended: r.tick_recommended,
      injectType: r.inject_type,
      targetLinkId: r.target_link_id,
      targetEntityId: r.target_entity_id,
      parameters: parseJsonSafe(r.parameters_json, {}),
      label: r.label,
      description: r.description,
      reason: r.reason,
      linkedObjectiveCodes: parseJsonSafe(r.linked_objectives_json, []),
      validationChecks: parseJsonSafe(r.validation_checks_json, {
        noDuplicateInject: true,
        validTiming: true,
        authorizedContent: true,
        withinScenarioBounds: true,
      }),
      approvalStatus: r.approval_status,
      reviewedBy: r.reviewed_by,
      reviewedAt: r.reviewed_at,
      createdAt: r.created_at,
    };
  }

  public listSessionAdaptationEvents(sessionId: string): AdaptationEventRecord[] {
    const rows = db
      .prepare('SELECT id FROM adaptation_events WHERE session_id = ? ORDER BY tick ASC, created_at ASC')
      .all(sessionId) as Array<{ id: string }>;
    return rows.map((r) => this.getAdaptationEventById(r.id)!).filter(Boolean);
  }

  public listSessionInjectRecommendations(sessionId: string): AdaptiveInjectRecommendation[] {
    const rows = db
      .prepare('SELECT id FROM adaptive_inject_recommendations WHERE session_id = ? ORDER BY tick_recommended ASC')
      .all(sessionId) as Array<{ id: string }>;
    return rows.map((r) => this.getInjectRecommendationById(r.id)!).filter(Boolean);
  }

  /**
   * Role-authorized view of adaptive simulation dashboard state.
   * Trainees & observers never see confidential pending instructor injects or override controls.
   */
  public getAuthorizedDashboardState(sessionId: string, viewer: AuthUser) {
    const access = resolveSessionAccess(viewer, sessionId);
    if (!access.allowed) {
      throw new Error(`UNAUTHORIZED: ${access.reason || 'Access denied for session'}`);
    }

    const isStaff = access.isInstructorOrDirector || access.isAdmin;
    const config = this.ensureSessionConfig(sessionId);
    const metrics = this.collectRealMetrics(sessionId);
    const allEvents = this.listSessionAdaptationEvents(sessionId);
    const visibleEvents = isStaff
      ? allEvents
      : allEvents.filter((e) => e.approvalStatus === 'APPROVED' || e.approvalStatus === 'APPLIED');

    // Compute current objective progress ratio/breakdown cleanly
    const objRows = db
      .prepare(
        isStaff || access.effectiveRole === 'OBSERVER'
          ? 'SELECT objective_code, objective_title, status, score_pct, role FROM objective_evaluations WHERE session_id = ?'
          : 'SELECT objective_code, objective_title, status, score_pct, role FROM objective_evaluations WHERE session_id = ? AND (role = ? OR user_id = ?)'
      )
      .all(
        ...(isStaff || access.effectiveRole === 'OBSERVER'
          ? [sessionId]
          : [sessionId, access.effectiveRole, viewer.id])
      ) as any[];

    // Live Supportive hints (non-punitive, trainee-safe)
    const evalPreview = AdaptiveRuleEngine.evaluate({ config, metrics });

    return {
      sessionId,
      viewerRole: access.effectiveRole,
      isStaff,
      config: isStaff
        ? config
        : {
            sessionId: config.sessionId,
            enabled: config.enabled,
            policyMode: config.policyMode,
            currentLevel: config.currentLevel,
            frozen: config.frozen,
            activeParameters: {
              level: config.activeParameters.level,
              guidanceLevel: config.activeParameters.guidanceLevel,
              educationalDescription: config.activeParameters.educationalDescription,
              informationAvailabilityPct: config.activeParameters.informationAvailabilityPct,
            },
          },
      metrics: isStaff
        ? metrics
        : {
            tick: metrics.tick,
            maxTicks: metrics.maxTicks,
            timeRemainingTicks: metrics.timeRemainingTicks,
            commReliabilityPct: metrics.commReliabilityPct,
            coordinationMessagesCount: metrics.coordinationMessagesCount,
            learningObjectivesMetRatio: metrics.learningObjectivesMetRatio,
          },
      difficultyLevels: isStaff ? DEFAULT_DIFFICULTY_LEVELS : undefined,
      policyVersions: isStaff ? this.listPolicyVersions() : undefined,
      events: visibleEvents,
      pendingProposals: isStaff ? allEvents.filter((e) => e.approvalStatus === 'PENDING') : [],
      injectRecommendations: isStaff ? this.listSessionInjectRecommendations(sessionId) : [],
      objectiveProgress: objRows.map((o) => ({
        objectiveCode: o.objective_code,
        title: o.objective_title,
        status: o.status,
        scorePct: o.score_pct,
        role: o.role,
      })),
      guidanceHints: config.policyMode === 'SUPPORTIVE' ? evalPreview.guidanceHints : [],
    };
  }

  /**
   * Build factual, evidence-backed Personalized Learning Feedback derived strictly from real AAR & SQLite records.
   * Never fabricates data or produces psychological diagnoses.
   */
  public getPersonalizedFeedback(
    sessionId: string,
    viewer: AuthUser,
    requestedRole?: PlayerRole,
    lang: SupportedLanguage = 'en'
  ): PersonalizedLearningFeedback {
    const access = resolveSessionAccess(viewer, sessionId);
    if (!access.allowed) {
      throw new Error(`UNAUTHORIZED: ${access.reason || 'Access denied for session feedback'}`);
    }

    const isStaff = access.isInstructorOrDirector || access.isAdmin;
    const isObserver = access.effectiveRole === 'OBSERVER' && !isStaff;
    const targetRole = isStaff && requestedRole ? requestedRole : access.effectiveRole;

    if (!isStaff && targetRole !== access.effectiveRole) {
      throw new Error('UNAUTHORIZED: Trainees may only view their own evidence-backed learning feedback');
    }

    const sessionData = AARAnalyticsService.getSessionData(sessionId);
    const roleDecisions = isObserver
      ? []
      : sessionData.decisions.filter((d: any) => (isStaff && !requestedRole ? true : d.role === targetRole));
    const roleDiagnoses = isObserver
      ? []
      : sessionData.diagnoses.filter((d: any) => (isStaff && !requestedRole ? true : d.role === targetRole));
    const roleProbes = isObserver
      ? []
      : sessionData.probes.filter((p: any) => (isStaff && !requestedRole ? true : p.role === targetRole));
    const roleMessages = sessionData.messages.filter((m: any) =>
      isStaff && !requestedRole ? true : m.fromRole === targetRole || m.toRole === targetRole
    );

    const evalRows = db
      .prepare(
        isStaff && !requestedRole
          ? 'SELECT * FROM objective_evaluations WHERE session_id = ?'
          : 'SELECT * FROM objective_evaluations WHERE session_id = ? AND role = ?'
      )
      .all(...(isStaff && !requestedRole ? [sessionId] : [sessionId, targetRole])) as any[];

    const demonstratedStrengths: string[] = [];
    const unmetObjectives: PersonalizedLearningFeedback['unmetObjectives'] = [];
    const decisionPatterns: string[] = [];
    const communicationImprovementAreas: string[] = [];

    for (const oe of evalRows) {
      if (oe.status === 'ACHIEVED') {
        demonstratedStrengths.push(`${oe.objective_code} (${oe.objective_title}): ${oe.measured_value} met target ${oe.threshold_value}.`);
      } else {
        unmetObjectives.push({
          objectiveCode: oe.objective_code,
          title: oe.objective_title,
          gapSummary: `Measured ${oe.measured_value} vs target ${oe.threshold_value} (${oe.status}).`,
          evidenceRef: oe.feedback_text,
        });
      }
    }

    if (roleDecisions.length === 0) {
      decisionPatterns.push('Insufficient operational order records captured in this session for decision-cadence profiling.');
    } else {
      const avgConf = roleDecisions.reduce((s: number, d: any) => s + (d.confidence || 0), 0) / roleDecisions.length;
      const rationaleCount = roleDecisions.filter((d: any) => (d.rationale || '').trim().length >= 12).length;
      decisionPatterns.push(
        `Submitted ${roleDecisions.length} operational order(s); ${rationaleCount}/${roleDecisions.length} documented explicit reasoning (${Math.round(avgConf * 100)}% mean stated confidence).`
      );
      const staleTagged = roleDecisions.filter((d: any) => (d.rationaleTags || []).includes('STALE_INFORMATION')).length;
      if (staleTagged > 0) {
        demonstratedStrengths.push(`Explicitly accounted for aged reporting across ${staleTagged} decision(s).`);
      }
    }

    const paceSwitchCount = roleMessages.filter((m: any) => m.paceTier && m.paceTier !== 'PRIMARY').length;
    const droppedCount = roleMessages.filter((m: any) => m.status === 'DROPPED' || m.status === 'JAMMED').length;
    if (paceSwitchCount > 0) {
      demonstratedStrengths.push(`Utilized non-primary PACE bearers across ${paceSwitchCount} radio transmission(s).`);
    } else if (droppedCount > 0) {
      communicationImprovementAreas.push(
        `${droppedCount} primary-net transmission(s) suffered attrition without switching to Alternate or Contingency PACE tiers.`
      );
    }

    if (roleDiagnoses.length === 0 && !isObserver) {
      communicationImprovementAreas.push(
        'No network failure diagnosis was submitted during degraded states; log root-cause hypotheses in the Diagnosis Panel.'
      );
    } else if (roleDiagnoses.length > 0) {
      const correctDiag = roleDiagnoses.filter((d: any) => d.isCorrect).length;
      if (correctDiag < roleDiagnoses.length) {
        communicationImprovementAreas.push(
          `Outage diagnosis accuracy was ${correctDiag}/${roleDiagnoses.length}; cross-check RF jamming noise vs physical fiber drops.`
        );
      } else {
        demonstratedStrengths.push(`Accurate root-cause diagnosis across all ${correctDiag} submitted communication assessments.`);
      }
    }

    // Verification & confidence vs correctness
    const verifiedDecisions = roleDecisions.filter((d: any) =>
      /(conflict|verify|confirm|corroborat|contradict|unconfirmed|stale)/i.test(`${d.rationale || ''} ${(d.rationaleTags || []).join(' ')}`)
    ).length;
    const verificationRatePct =
      roleDecisions.length > 0 ? Math.round((verifiedDecisions / roleDecisions.length) * 100) : null;

    const avgConfPct =
      roleDecisions.length > 0
        ? Math.round((roleDecisions.reduce((s: number, d: any) => s + (d.confidence || 0), 0) / roleDecisions.length) * 100)
        : null;
    const avgQualityPct =
      roleDecisions.length > 0
        ? Math.round((roleDecisions.reduce((s: number, d: any) => s + (d.informationQuality || 0), 0) / roleDecisions.length) * 100)
        : roleProbes.length > 0
        ? Math.round((roleProbes.reduce((s: number, p: any) => s + (p.score || 0), 0) / roleProbes.length) * 100)
        : null;

    const calibrationGap =
      avgConfPct !== null && avgQualityPct !== null ? Math.abs(avgConfPct - avgQualityPct) : null;

    let calibrationInterpretation = 'Insufficient confidence or correctness samples recorded to evaluate calibration.';
    if (calibrationGap !== null) {
      if (calibrationGap <= 12) {
        calibrationInterpretation = `Well-calibrated certainty ratings (${avgConfPct}% mean confidence vs ${avgQualityPct}% verified information/probe score).`;
      } else if (avgConfPct! > avgQualityPct!) {
        calibrationInterpretation = `Confidence exceeded measured information quality by ${calibrationGap} percentage points; discount certainty on uncorroborated/stale tracks.`;
      } else {
        calibrationInterpretation = `Conservative certainty ratings trailed verified accuracy by ${calibrationGap} percentage points.`;
      }
    }

    // Recommend built-in training packs aligned strictly with unmet telemetry categories
    const packs = db
      .prepare('SELECT id, pack_code, title, domain, translations_json FROM training_exercises WHERE is_built_in_pack = 1 ORDER BY pack_code ASC')
      .all() as any[];

    const recPackCodes = new Set<string>();
    for (const uo of unmetObjectives) {
      if (uo.objectiveCode.includes('DIAG') || communicationImprovementAreas.some((c) => c.includes('diagnosis'))) {
        recPackCodes.add('PACK-04');
      }
      if (uo.objectiveCode.includes('PACE') || droppedCount > 0) recPackCodes.add('PACK-01');
      if (uo.objectiveCode.includes('CONTRADICT') || (calibrationGap !== null && calibrationGap > 20)) recPackCodes.add('PACK-02');
      if (uo.objectiveCode.includes('COORD') || uo.objectiveCode.includes('NEXUS')) recPackCodes.add('PACK-03');
      if (uo.objectiveCode.includes('LATENCY')) recPackCodes.add('PACK-05');
    }
    if (recPackCodes.size === 0 && unmetObjectives.length > 0) recPackCodes.add('PACK-06');
    if (recPackCodes.size === 0 && roleDecisions.length > 0 && unmetObjectives.length === 0) {
      recPackCodes.add('PACK-06');
    }

    const recommendedFutureExercises = packs
      .filter((p) => recPackCodes.has(p.pack_code))
      .map((p) => {
        const tr = parseJsonSafe<Record<string, any>>(p.translations_json, {});
        const localizedTitle = lang === 'hi' && tr?.hi?.title ? tr.hi.title : p.title;
        return {
          packCode: p.pack_code,
          exerciseId: p.id,
          title: localizedTitle,
          rationale:
            unmetObjectives[0]
              ? `Addresses ${unmetObjectives[0].objectiveCode} and observed communication/verification evidence gaps.`
              : 'Consolidates verified competency across multi-domain compound degradation.',
        };
      });

    if (demonstratedStrengths.length === 0) {
      demonstratedStrengths.push('Participant completed initial session onboarding; record additional actions to surface strengths.');
    }

    return {
      sessionId,
      role: targetRole,
      generatedAt: new Date().toISOString(),
      aiAssisted: false,
      demonstratedStrengths,
      unmetObjectives,
      decisionPatterns,
      communicationImprovementAreas,
      informationVerificationPerformance: {
        verificationRatePct,
        contradictionAwareness:
          verifiedDecisions > 0
            ? `${verifiedDecisions} order(s) referenced source verification or conflict reconciliation.`
            : 'No verification or conflict reconciliation tags observed in submitted orders.',
        evidenceCount: roleDecisions.length + roleDiagnoses.length,
      },
      confidenceVsCorrectness: {
        avgConfidencePct: avgConfPct,
        avgMeasuredCorrectnessPct: avgQualityPct,
        calibrationGap,
        interpretation: calibrationInterpretation,
      },
      recommendedFutureExercises,
    };
  }
}

export const adaptiveManager = new AdaptiveManager();
