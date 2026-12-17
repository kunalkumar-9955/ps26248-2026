import type {
  AdaptationActionType,
  AdaptiveDifficultyLevel,
  AdaptiveDifficultyParameters,
  AdaptiveInjectRecommendation,
  AdaptiveMetricsSnapshot,
  AdaptivePolicyMode,
  AdaptivePolicyThresholds,
  DifficultyPreset,
  InjectType,
  Scenario,
  TimedInject,
  TriggeringEvidenceItem,
} from '@ps26248/schema';

export const DIFFICULTY_ORDER: AdaptiveDifficultyLevel[] = [
  'BEGINNER',
  'INTERMEDIATE',
  'ADVANCED',
  'EXPERT',
];

export const DEFAULT_POLICY_VERSION = '2026.11-DSSC-RULE-v1';

export const DEFAULT_ADAPTIVE_THRESHOLDS: AdaptivePolicyThresholds = {
  struggleDecisionLatencyMs: 45000,
  struggleDiagnosisAccuracyMax: 0.5,
  struggleCalibrationGapMin: 0.25,
  struggleSAGATMax: 0.5,
  struggleCommReliabilityMaxPct: 45,
  struggleUnresolvedDecisionsMin: 2,
  struggleMinSignals: 2,
  competenceDecisionLatencyMaxMs: 30000,
  competenceDiagnosisAccuracyMin: 0.75,
  competenceSAGATMin: 0.75,
  competenceCoordinationMin: 2,
  competenceObjectivesMetMinRatio: 0.6,
  competenceMinSignals: 3,
  minEvidenceEventsBeforeAdapt: 2,
  evaluationCooldownTicks: 15,
};

export const DEFAULT_DIFFICULTY_LEVELS: Record<AdaptiveDifficultyLevel, AdaptiveDifficultyParameters> = {
  BEGINNER: {
    level: 'BEGINNER',
    informationAvailabilityPct: 95,
    messageDelayMs: 500,
    messageLossProbability: 0.05,
    informationStalenessWindowTicks: 120,
    contradictionFrequency: 0.05,
    concurrentEventsLimit: 2,
    injectFrequencyIntervalTicks: 60,
    timePressureMultiplier: 0.75,
    scenarioComplexityScore: 2,
    guidanceLevel: 'HIGH',
    educationalDescription:
      'Foundational scaffolding: high information visibility, minimal transmission loss, infrequent anomalies, and explicit instructional guidance.',
  },
  INTERMEDIATE: {
    level: 'INTERMEDIATE',
    informationAvailabilityPct: 80,
    messageDelayMs: 2000,
    messageLossProbability: 0.15,
    informationStalenessWindowTicks: 60,
    contradictionFrequency: 0.15,
    concurrentEventsLimit: 3,
    injectFrequencyIntervalTicks: 40,
    timePressureMultiplier: 1.0,
    scenarioComplexityScore: 5,
    guidanceLevel: 'MODERATE',
    educationalDescription:
      'Standard tactical baseline: noticeable reporting latency, sporadic packet drops, moderate conflicts requiring PACE transition and corroboration.',
  },
  ADVANCED: {
    level: 'ADVANCED',
    informationAvailabilityPct: 60,
    messageDelayMs: 4500,
    messageLossProbability: 0.35,
    informationStalenessWindowTicks: 30,
    contradictionFrequency: 0.35,
    concurrentEventsLimit: 5,
    injectFrequencyIntervalTicks: 25,
    timePressureMultiplier: 1.3,
    scenarioComplexityScore: 8,
    guidanceLevel: 'LOW',
    educationalDescription:
      'Contested cognitive load: frequent contradictory tracks, degraded primary comms, elevated latency and time pressure across domains.',
  },
  EXPERT: {
    level: 'EXPERT',
    informationAvailabilityPct: 40,
    messageDelayMs: 8000,
    messageLossProbability: 0.55,
    informationStalenessWindowTicks: 15,
    contradictionFrequency: 0.55,
    concurrentEventsLimit: 7,
    injectFrequencyIntervalTicks: 15,
    timePressureMultiplier: 1.6,
    scenarioComplexityScore: 10,
    guidanceLevel: 'MINIMAL',
    educationalDescription:
      'Denied C2 capstone posture: severe network attrition, persistent adversarial spoofing/contradictions, rapid overlapping events with minimal prompts.',
  },
};

export function difficultyIndex(level: AdaptiveDifficultyLevel): number {
  return DIFFICULTY_ORDER.indexOf(level);
}

export function compareDifficultyLevels(a: AdaptiveDifficultyLevel, b: AdaptiveDifficultyLevel): number {
  return difficultyIndex(a) - difficultyIndex(b);
}

export function clampDifficultyLevel(
  level: AdaptiveDifficultyLevel,
  minLevel: AdaptiveDifficultyLevel,
  maxLevel: AdaptiveDifficultyLevel
): AdaptiveDifficultyLevel {
  const minIdx = difficultyIndex(minLevel);
  const maxIdx = Math.max(minIdx, difficultyIndex(maxLevel));
  const curIdx = difficultyIndex(level);
  const clamped = Math.max(minIdx, Math.min(maxIdx, curIdx));
  return DIFFICULTY_ORDER[clamped] || 'INTERMEDIATE';
}

export function stepDownDifficulty(
  current: AdaptiveDifficultyLevel,
  minAllowed: AdaptiveDifficultyLevel
): AdaptiveDifficultyLevel {
  const minIdx = difficultyIndex(minAllowed);
  const curIdx = difficultyIndex(current);
  const nextIdx = Math.max(minIdx, curIdx - 1);
  return DIFFICULTY_ORDER[nextIdx] || current;
}

export function stepUpDifficulty(
  current: AdaptiveDifficultyLevel,
  maxAllowed: AdaptiveDifficultyLevel
): AdaptiveDifficultyLevel {
  const maxIdx = difficultyIndex(maxAllowed);
  const curIdx = difficultyIndex(current);
  const nextIdx = Math.min(maxIdx, curIdx + 1);
  return DIFFICULTY_ORDER[nextIdx] || current;
}

export function mapScenarioPresetToDifficulty(preset: DifficultyPreset): AdaptiveDifficultyLevel {
  switch (preset) {
    case 'BASELINE':
      return 'BEGINNER';
    case 'CONTESTED':
      return 'INTERMEDIATE';
    case 'DENIED':
      return 'ADVANCED';
    default:
      return 'INTERMEDIATE';
  }
}

export function resolveDifficultyParameters(
  level: AdaptiveDifficultyLevel,
  customOverrides?: Record<string, Record<string, unknown>>
): AdaptiveDifficultyParameters {
  const base = DEFAULT_DIFFICULTY_LEVELS[level];
  const override = customOverrides?.[level] as Partial<AdaptiveDifficultyParameters> | undefined;
  if (!override) return { ...base };
  return {
    ...base,
    ...override,
    level,
    informationAvailabilityPct: Math.max(10, Math.min(100, override.informationAvailabilityPct ?? base.informationAvailabilityPct)),
    messageDelayMs: Math.max(0, Math.min(30000, Math.round(override.messageDelayMs ?? base.messageDelayMs))),
    messageLossProbability: Math.max(0, Math.min(1, override.messageLossProbability ?? base.messageLossProbability)),
    informationStalenessWindowTicks: Math.max(1, Math.min(300, Math.round(override.informationStalenessWindowTicks ?? base.informationStalenessWindowTicks))),
    contradictionFrequency: Math.max(0, Math.min(1, override.contradictionFrequency ?? base.contradictionFrequency)),
    concurrentEventsLimit: Math.max(1, Math.min(12, Math.round(override.concurrentEventsLimit ?? base.concurrentEventsLimit))),
    injectFrequencyIntervalTicks: Math.max(5, Math.min(300, Math.round(override.injectFrequencyIntervalTicks ?? base.injectFrequencyIntervalTicks))),
    timePressureMultiplier: Math.max(0.5, Math.min(2.5, override.timePressureMultiplier ?? base.timePressureMultiplier)),
    scenarioComplexityScore: Math.max(1, Math.min(10, override.scenarioComplexityScore ?? base.scenarioComplexityScore)),
  };
}

export function mapParametersToDegradationProfile(
  baseProfile: Scenario['degradationProfile'],
  params: AdaptiveDifficultyParameters
): Scenario['degradationProfile'] {
  const next = structuredClone(baseProfile);
  next.delay = {
    type: next.delay?.type || 'uniform',
    fixedMs: params.messageDelayMs,
    minMs: Math.round(params.messageDelayMs * 0.6),
    maxMs: Math.round(params.messageDelayMs * 1.4),
  };
  next.dropout = {
    type: next.dropout?.type || 'random',
    lossRate: Number(params.messageLossProbability.toFixed(3)),
    burstLength: next.dropout?.burstLength,
    p_gb: next.dropout?.p_gb,
    p_bg: next.dropout?.p_bg,
    badLossRate: next.dropout?.badLossRate,
  };
  next.contradictionRate = Number(params.contradictionFrequency.toFixed(3));
  next.jammingLevel = Number(Math.max(0, Math.min(1, params.messageLossProbability * 0.9)).toFixed(3));
  next.corruption = {
    ...next.corruption,
    enabled: params.level === 'ADVANCED' || params.level === 'EXPERT' || baseProfile.corruption.enabled,
  };
  next.spoofing = {
    ...next.spoofing,
    enabled: params.level === 'EXPERT' || (params.level === 'ADVANCED' && params.contradictionFrequency >= 0.35) || baseProfile.spoofing.enabled,
  };
  return next;
}

export interface AdaptiveEngineEvaluationInput {
  config: {
    enabled: boolean;
    policyMode: AdaptivePolicyMode;
    policyVersion: string;
    baselineLevel: AdaptiveDifficultyLevel;
    currentLevel: AdaptiveDifficultyLevel;
    minDifficulty: AdaptiveDifficultyLevel;
    maxDifficulty: AdaptiveDifficultyLevel;
    frozen: boolean;
    customParameters?: Record<string, Record<string, unknown>>;
    thresholds?: Partial<AdaptivePolicyThresholds>;
    lastEvaluatedTick: number;
  };
  metrics: AdaptiveMetricsSnapshot;
  hasPendingProposal?: boolean;
}

export interface AdaptiveProposalDraft {
  actionType: Extract<AdaptationActionType, 'STEP_DOWN_SUPPORT' | 'STEP_UP_CHALLENGE'>;
  previousLevel: AdaptiveDifficultyLevel;
  proposedLevel: AdaptiveDifficultyLevel;
  reason: string;
  expectedEducationalBenefit: string;
  triggeringEvidence: TriggeringEvidenceItem[];
  affectedParameters: Record<string, unknown>;
  metricsSnapshot: AdaptiveMetricsSnapshot;
}

export interface AdaptiveEvaluationOutput {
  evaluated: boolean;
  skippedReason?: string;
  proposal: AdaptiveProposalDraft | null;
  guidanceHints: string[];
  struggleSignals: TriggeringEvidenceItem[];
  competenceSignals: TriggeringEvidenceItem[];
}

export class AdaptiveRuleEngine {
  /**
   * Deterministic, pure rule evaluation engine.
   * Identical config + metrics inputs produce bit-identical evaluation outputs.
   */
  public static evaluate(input: AdaptiveEngineEvaluationInput): AdaptiveEvaluationOutput {
    const { config, metrics, hasPendingProposal = false } = input;
    const thresholds: AdaptivePolicyThresholds = {
      ...DEFAULT_ADAPTIVE_THRESHOLDS,
      ...(config.thresholds || {}),
    };

    const struggleSignals: TriggeringEvidenceItem[] = [];
    const competenceSignals: TriggeringEvidenceItem[] = [];

    // Collect non-null real performance metrics cleanly (missing data never counts as failure or competence)
    if (metrics.avgDecisionLatencyMs !== null) {
      if (metrics.avgDecisionLatencyMs >= thresholds.struggleDecisionLatencyMs) {
        struggleSignals.push({
          metricKey: 'avgDecisionLatencyMs',
          observedValue: `${Math.round(metrics.avgDecisionLatencyMs / 1000)}s`,
          threshold: `>= ${Math.round(thresholds.struggleDecisionLatencyMs / 1000)}s`,
          signal: 'STRUGGLE',
          explanation: 'Decision latency indicates prolonged hesitation or information overload.',
        });
      } else if (
        metrics.totalDecisionsCount >= 2 &&
        metrics.avgDecisionLatencyMs <= thresholds.competenceDecisionLatencyMaxMs
      ) {
        competenceSignals.push({
          metricKey: 'avgDecisionLatencyMs',
          observedValue: `${Math.round(metrics.avgDecisionLatencyMs / 1000)}s`,
          threshold: `<= ${Math.round(thresholds.competenceDecisionLatencyMaxMs / 1000)}s`,
          signal: 'COMPETENCE',
          explanation: 'Timely command decisions committed within target cadence.',
        });
      }
    }

    if (metrics.diagnosisAccuracy !== null && metrics.totalDiagnosesCount > 0) {
      if (metrics.diagnosisAccuracy <= thresholds.struggleDiagnosisAccuracyMax) {
        struggleSignals.push({
          metricKey: 'diagnosisAccuracy',
          observedValue: `${Math.round(metrics.diagnosisAccuracy * 100)}%`,
          threshold: `<= ${Math.round(thresholds.struggleDiagnosisAccuracyMax * 100)}%`,
          signal: 'STRUGGLE',
          explanation: 'Network failure root-cause diagnoses show misattribution under noisy telemetry.',
        });
      } else if (metrics.diagnosisAccuracy >= thresholds.competenceDiagnosisAccuracyMin) {
        competenceSignals.push({
          metricKey: 'diagnosisAccuracy',
          observedValue: `${Math.round(metrics.diagnosisAccuracy * 100)}%`,
          threshold: `>= ${Math.round(thresholds.competenceDiagnosisAccuracyMin * 100)}%`,
          signal: 'COMPETENCE',
          explanation: 'Consistently accurate communication/EW failure diagnoses.',
        });
      }
    }

    if (metrics.confidenceCalibrationGap !== null && metrics.totalDecisionsCount >= 2) {
      if (metrics.confidenceCalibrationGap >= thresholds.struggleCalibrationGapMin) {
        struggleSignals.push({
          metricKey: 'confidenceCalibrationGap',
          observedValue: `${Math.round(metrics.confidenceCalibrationGap * 100)} pts`,
          threshold: `>= ${Math.round(thresholds.struggleCalibrationGapMin * 100)} pts`,
          signal: 'STRUGGLE',
          explanation: 'Mismatch between rated command certainty and actual information reliability.',
        });
      } else if (metrics.confidenceCalibrationGap <= 0.15) {
        competenceSignals.push({
          metricKey: 'confidenceCalibrationGap',
          observedValue: `${Math.round(metrics.confidenceCalibrationGap * 100)} pts`,
          threshold: '<= 15 pts',
          signal: 'COMPETENCE',
          explanation: 'Strong uncertainty calibration relative to observed report quality.',
        });
      }
    }

    if (metrics.sagatAccuracyAvg !== null && metrics.totalProbesCount > 0) {
      if (metrics.sagatAccuracyAvg <= thresholds.struggleSAGATMax) {
        struggleSignals.push({
          metricKey: 'sagatAccuracyAvg',
          observedValue: `${Math.round(metrics.sagatAccuracyAvg * 100)}%`,
          threshold: `<= ${Math.round(thresholds.struggleSAGATMax * 100)}%`,
          signal: 'STRUGGLE',
          explanation: 'SAGAT freeze probes indicate situational awareness divergence.',
        });
      } else if (metrics.sagatAccuracyAvg >= thresholds.competenceSAGATMin) {
        competenceSignals.push({
          metricKey: 'sagatAccuracyAvg',
          observedValue: `${Math.round(metrics.sagatAccuracyAvg * 100)}%`,
          threshold: `>= ${Math.round(thresholds.competenceSAGATMin * 100)}%`,
          signal: 'COMPETENCE',
          explanation: 'High situational awareness accuracy across perception probes.',
        });
      }
    }

    if (
      metrics.commReliabilityPct !== null &&
      metrics.commReliabilityPct <= thresholds.struggleCommReliabilityMaxPct &&
      metrics.coordinationMessagesCount === 0
    ) {
      struggleSignals.push({
        metricKey: 'commReliabilityPct',
        observedValue: `${Math.round(metrics.commReliabilityPct)}% (0 peer msgs)`,
        threshold: `<= ${thresholds.struggleCommReliabilityMaxPct}%`,
        signal: 'STRUGGLE',
        explanation: 'Severe communication attrition without observed peer PACE coordination.',
      });
    }

    if (metrics.unresolvedDecisionsCount >= thresholds.struggleUnresolvedDecisionsMin) {
      struggleSignals.push({
        metricKey: 'unresolvedDecisionsCount',
        observedValue: `${metrics.unresolvedDecisionsCount}`,
        threshold: `>= ${thresholds.struggleUnresolvedDecisionsMin}`,
        signal: 'STRUGGLE',
        explanation: 'Backlog of unacknowledged or degraded command orders in transit.',
      });
    }

    if (metrics.coordinationMessagesCount >= thresholds.competenceCoordinationMin) {
      competenceSignals.push({
        metricKey: 'coordinationMessagesCount',
        observedValue: `${metrics.coordinationMessagesCount}`,
        threshold: `>= ${thresholds.competenceCoordinationMin}`,
        signal: 'COMPETENCE',
        explanation: 'Active horizontal cross-role coordination sustained.',
      });
    }

    if (
      metrics.learningObjectivesMetRatio !== null &&
      metrics.learningObjectivesMetRatio >= thresholds.competenceObjectivesMetMinRatio
    ) {
      competenceSignals.push({
        metricKey: 'learningObjectivesMetRatio',
        observedValue: `${Math.round(metrics.learningObjectivesMetRatio * 100)}%`,
        threshold: `>= ${Math.round(thresholds.competenceObjectivesMetMinRatio * 100)}%`,
        signal: 'COMPETENCE',
        explanation: 'Training objectives tracking solidly toward completion criteria.',
      });
    }

    const supportiveHints: string[] =
      config.enabled && config.policyMode === 'SUPPORTIVE' && struggleSignals.length > 0
        ? [
            'Inspect Comms Net PACE tiers and transition from degraded PRIMARY bearers to ALTERNATE/CONTINGENCY links.',
            'Compare source reliability and message staleness before committing certainty ratings above 75%.',
          ]
        : [];

    // Safety & instructor oversight guards
    if (!config.enabled) {
      return {
        evaluated: false,
        skippedReason: 'ADAPTIVE_DISABLED',
        proposal: null,
        guidanceHints: [],
        struggleSignals,
        competenceSignals,
      };
    }

    if (config.frozen) {
      return {
        evaluated: false,
        skippedReason: 'DIFFICULTY_FROZEN',
        proposal: null,
        guidanceHints: supportiveHints,
        struggleSignals,
        competenceSignals,
      };
    }

    if (hasPendingProposal) {
      return {
        evaluated: false,
        skippedReason: 'PENDING_PROPOSAL_AWAITING_REVIEW',
        proposal: null,
        guidanceHints: supportiveHints,
        struggleSignals,
        competenceSignals,
      };
    }

    if (
      config.lastEvaluatedTick > 0 &&
      metrics.tick - config.lastEvaluatedTick < thresholds.evaluationCooldownTicks
    ) {
      return {
        evaluated: false,
        skippedReason: 'COOLDOWN_ACTIVE',
        proposal: null,
        guidanceHints: supportiveHints,
        struggleSignals,
        competenceSignals,
      };
    }

    const totalSamples =
      metrics.totalDecisionsCount + metrics.totalDiagnosesCount + metrics.totalProbesCount;
    if (totalSamples < thresholds.minEvidenceEventsBeforeAdapt) {
      return {
        evaluated: true,
        skippedReason: 'INSUFFICIENT_OBSERVABLE_EVIDENCE',
        proposal: null,
        guidanceHints: [],
        struggleSignals,
        competenceSignals,
      };
    }

    if (config.policyMode === 'STANDARD') {
      return {
        evaluated: true,
        skippedReason: 'STANDARD_MODE_MAINTAINED',
        proposal: null,
        guidanceHints: [],
        struggleSignals,
        competenceSignals,
      };
    }

    if (config.policyMode === 'SUPPORTIVE') {
      const guidanceHints: string[] = [];
      if (struggleSignals.length > 0) {
        guidanceHints.push(
          'Inspect Comms Net PACE tiers and transition from degraded PRIMARY bearers to ALTERNATE/CONTINGENCY links.'
        );
        guidanceHints.push(
          'Compare source reliability and message staleness before committing certainty ratings above 75%.'
        );
      }

      if (struggleSignals.length >= thresholds.struggleMinSignals) {
        const nextLevel = stepDownDifficulty(config.currentLevel, config.minDifficulty);
        if (nextLevel === config.currentLevel) {
          return {
            evaluated: true,
            skippedReason: 'AT_MINIMUM_DIFFICULTY_WITH_SUPPORTIVE_GUIDANCE',
            proposal: null,
            guidanceHints,
            struggleSignals,
            competenceSignals,
          };
        }

        const currentParams = resolveDifficultyParameters(config.currentLevel, config.customParameters);
        const nextParams = resolveDifficultyParameters(nextLevel, config.customParameters);

        return {
          evaluated: true,
          proposal: {
            actionType: 'STEP_DOWN_SUPPORT',
            previousLevel: config.currentLevel,
            proposedLevel: nextLevel,
            reason: `Supportive rule triggered: ${struggleSignals.length} corroborating struggle indicators (${struggleSignals.map((s) => s.metricKey).join(', ')}).`,
            expectedEducationalBenefit:
              'Reduces extraneous message loss/delay friction and widens freshness windows so trainees can practice verification and PACE workflow cleanly.',
            triggeringEvidence: struggleSignals,
            affectedParameters: {
              messageDelayMs: { from: currentParams.messageDelayMs, to: nextParams.messageDelayMs },
              messageLossProbability: { from: currentParams.messageLossProbability, to: nextParams.messageLossProbability },
              contradictionFrequency: { from: currentParams.contradictionFrequency, to: nextParams.contradictionFrequency },
              guidanceLevel: { from: currentParams.guidanceLevel, to: nextParams.guidanceLevel },
              informationAvailabilityPct: { from: currentParams.informationAvailabilityPct, to: nextParams.informationAvailabilityPct },
            },
            metricsSnapshot: metrics,
          },
          guidanceHints,
          struggleSignals,
          competenceSignals,
        };
      }

      return {
        evaluated: true,
        skippedReason: 'SUPPORTIVE_THRESHOLD_NOT_REACHED',
        proposal: null,
        guidanceHints,
        struggleSignals,
        competenceSignals,
      };
    }

    // CHALLENGE mode
    if (
      config.policyMode === 'CHALLENGE' &&
      struggleSignals.length === 0 &&
      competenceSignals.length >= thresholds.competenceMinSignals &&
      metrics.timeRemainingTicks >= 20
    ) {
      const nextLevel = stepUpDifficulty(config.currentLevel, config.maxDifficulty);
      if (nextLevel === config.currentLevel) {
        return {
          evaluated: true,
          skippedReason: 'AT_MAXIMUM_DIFFICULTY',
          proposal: null,
          guidanceHints: [],
          struggleSignals,
          competenceSignals,
        };
      }

      const currentParams = resolveDifficultyParameters(config.currentLevel, config.customParameters);
      const nextParams = resolveDifficultyParameters(nextLevel, config.customParameters);

      return {
        evaluated: true,
        proposal: {
          actionType: 'STEP_UP_CHALLENGE',
          previousLevel: config.currentLevel,
          proposedLevel: nextLevel,
          reason: `Challenge rule triggered: ${competenceSignals.length} competence indicators (${competenceSignals.map((s) => s.metricKey).join(', ')}) with zero struggle alerts.`,
          expectedEducationalBenefit:
            'Introduces realistic higher-friction degradation and contradiction checks to challenge cross-domain verification and coordination mastery.',
          triggeringEvidence: competenceSignals,
          affectedParameters: {
            messageDelayMs: { from: currentParams.messageDelayMs, to: nextParams.messageDelayMs },
            messageLossProbability: { from: currentParams.messageLossProbability, to: nextParams.messageLossProbability },
            contradictionFrequency: { from: currentParams.contradictionFrequency, to: nextParams.contradictionFrequency },
            guidanceLevel: { from: currentParams.guidanceLevel, to: nextParams.guidanceLevel },
            timePressureMultiplier: { from: currentParams.timePressureMultiplier, to: nextParams.timePressureMultiplier },
          },
          metricsSnapshot: metrics,
        },
        guidanceHints: [],
        struggleSignals,
        competenceSignals,
      };
    }

    return {
      evaluated: true,
      skippedReason: 'NO_THRESHOLD_CROSSED',
      proposal: null,
      guidanceHints: [],
      struggleSignals,
      competenceSignals,
    };
  }
}

export interface AdaptiveInjectInput {
  scenario: Scenario;
  currentTick: number;
  currentLevel: AdaptiveDifficultyLevel;
  metrics: AdaptiveMetricsSnapshot;
  existingSessionInjects: Array<{ id: string; type: string; triggerTick: number }>;
  pendingRecommendationTypes: string[];
  unmetObjectiveCategories: string[];
}

export type AdaptiveInjectDraft = Omit<
  AdaptiveInjectRecommendation,
  'id' | 'sessionId' | 'createdAt' | 'approvalStatus'
>;

export class AdaptiveInjectRecommender {
  /**
   * Recommends validated fictional drill injects strictly bounded inside published scenario rules.
   * Never creates duplicate injects, out-of-window timings, or non-scenario links/entities.
   */
  public static recommend(input: AdaptiveInjectInput): AdaptiveInjectDraft | null {
    const {
      scenario,
      currentTick,
      metrics,
      existingSessionInjects,
      pendingRecommendationTypes,
      unmetObjectiveCategories,
    } = input;

    const maxTicks = scenario.maxDurationTicks || metrics.maxTicks || 600;
    const tickRecommended = currentTick + 8;
    const validTiming = tickRecommended > currentTick && tickRecommended < maxTicks - 10;
    if (!validTiming) return null;

    const existingLinks = scenario.commLinks || [];
    const primaryLink = existingLinks.find((l) => l.paceTier === 'PRIMARY') || existingLinks[0] || null;
    const targetEntity = (scenario.entities || []).find((e) => e.side === 'RED') || scenario.entities?.[0] || null;

    let candidate: {
      injectType: InjectType;
      label: string;
      description: string;
      reason: string;
      targetLinkId: string | null;
      targetEntityId: string | null;
      parameters: Record<string, unknown>;
      linkedObjectiveCodes: string[];
    } | null = null;

    const wantsPaceDrill =
      unmetObjectiveCategories.includes('SELECT_PACE_FALLBACK') ||
      (metrics.coordinationMessagesCount === 0 && (metrics.commReliabilityPct ?? 100) >= 60);

    const wantsContradictionDrill =
      unmetObjectiveCategories.includes('RECOGNIZE_CONTRADICTION') ||
      (metrics.contradictionRecognitionRate !== null && metrics.contradictionRecognitionRate < 0.5);

    const wantsDiagnosisDrill =
      unmetObjectiveCategories.includes('DIAGNOSE_COMM_FAILURE') || metrics.totalDiagnosesCount === 0;

    if (wantsPaceDrill && primaryLink && !pendingRecommendationTypes.includes('PACE_FAILURE')) {
      candidate = {
        injectType: 'PACE_FAILURE',
        label: 'Primary Bearer Degradation Drill',
        description: `Degrades primary link (${primaryLink.id}) to exercise Alternate/Contingency PACE transition.`,
        reason: 'Participants have not yet demonstrated peer coordination or PACE failover under primary attrition.',
        targetLinkId: primaryLink.id,
        targetEntityId: null,
        parameters: { targetLink: primaryLink.id, durationTicks: 20, lossRate: 0.65 },
        linkedObjectiveCodes: ['PACE_FALLBACK_USAGE'],
      };
    } else if (wantsContradictionDrill && !pendingRecommendationTypes.includes('CONTRADICTION')) {
      const pos = targetEntity?.position || { x: Math.min(scenario.map.width - 2, 24), y: Math.min(scenario.map.height - 2, 16) };
      candidate = {
        injectType: 'CONTRADICTION',
        label: 'Fictional Discrepant Contact Report',
        description: 'Delivers an uncorroborated Grade D contact report offset from known track bounds for verification training.',
        reason: 'Low verification / contradiction recognition telemetry justifies an instructor-gated conflicting report drill.',
        targetLinkId: null,
        targetEntityId: targetEntity?.id || null,
        parameters: {
          reportedPosition: { x: Math.min(scenario.map.width - 1, pos.x + 3), y: Math.min(scenario.map.height - 1, pos.y + 2) },
          reliability: 'D',
          credibility: '4',
          targetEntityId: targetEntity?.id || 'fictional-contact-drill',
        },
        linkedObjectiveCodes: ['CONTRADICTION_RECOGNITION_RATE'],
      };
    } else if (wantsDiagnosisDrill && primaryLink && !pendingRecommendationTypes.includes('JAM_BURST')) {
      candidate = {
        injectType: 'JAM_BURST',
        label: 'Localized EW Burst Interference Drill',
        description: `Applies bounded RF noise burst on ${primaryLink.id} to practice outage root-cause diagnosis.`,
        reason: 'Zero or low diagnostic evidence recorded; provides observable RF vs hardware telemetry signals.',
        targetLinkId: primaryLink.id,
        targetEntityId: null,
        parameters: { targetLink: primaryLink.id, targetMedium: 'RF_VHF', durationTicks: 18, lossRate: 0.55 },
        linkedObjectiveCodes: ['DIAGNOSIS_ACCURACY'],
      };
    }

    if (!candidate) return null;

    // Strict scenario boundary validation (no duplicates within +/-15 ticks, valid bounds)
    const noDuplicateInject = !existingSessionInjects.some(
      (i) => i.type === candidate!.injectType && Math.abs((i.triggerTick ?? 0) - tickRecommended) <= 15
    );
    const linkOk = !candidate.targetLinkId || existingLinks.some((l) => l.id === candidate!.targetLinkId);
    const entityOk = !candidate.targetEntityId || (scenario.entities || []).some((e) => e.id === candidate!.targetEntityId);
    const withinScenarioBounds = linkOk && entityOk;
    const authorizedContent = candidate.label.length > 0 && candidate.description.length > 0;

    if (!noDuplicateInject || !withinScenarioBounds || !authorizedContent) {
      return null;
    }

    return {
      tickRecommended,
      injectType: candidate.injectType,
      targetLinkId: candidate.targetLinkId,
      targetEntityId: candidate.targetEntityId,
      parameters: candidate.parameters,
      label: candidate.label,
      description: candidate.description,
      reason: candidate.reason,
      linkedObjectiveCodes: candidate.linkedObjectiveCodes,
      validationChecks: {
        noDuplicateInject,
        validTiming,
        authorizedContent,
        withinScenarioBounds,
      },
    };
  }
}
