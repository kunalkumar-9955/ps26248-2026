import { describe, it, expect } from 'vitest';
import {
  AdaptiveRuleEngine,
  AdaptiveInjectRecommender,
  DEFAULT_DIFFICULTY_LEVELS,
  resolveDifficultyParameters,
  mapParametersToDegradationProfile,
  SimulationEngine,
  SCENARIO_PATROL_AMBUSH,
  type AdaptiveEngineEvaluationInput,
} from '../src/index.js';
import type { AdaptiveMetricsSnapshot } from '@ps26248/schema';

function baseMetrics(overrides: Partial<AdaptiveMetricsSnapshot> = {}): AdaptiveMetricsSnapshot {
  return {
    tick: 40,
    maxTicks: 180,
    timeRemainingTicks: 140,
    avgDecisionLatencyMs: 25000,
    avgInformationAgeSecs: 8,
    contradictionRecognitionRate: 0.75,
    commReliabilityPct: 80,
    coordinationMessagesCount: 2,
    diagnosisAccuracy: 0.8,
    confidenceCalibrationGap: 0.1,
    sagatAccuracyAvg: 0.8,
    learningObjectivesMetRatio: 0.65,
    unresolvedDecisionsCount: 0,
    totalDecisionsCount: 3,
    totalDiagnosesCount: 2,
    totalProbesCount: 1,
    totalInjectsTriggered: 1,
    ...overrides,
  };
}

function baseConfig(overrides: Partial<AdaptiveEngineEvaluationInput['config']> = {}): AdaptiveEngineEvaluationInput['config'] {
  return {
    enabled: true,
    policyMode: 'STANDARD',
    policyVersion: '2026.11-DSSC-RULE-v1',
    baselineLevel: 'INTERMEDIATE',
    currentLevel: 'INTERMEDIATE',
    minDifficulty: 'BEGINNER',
    maxDifficulty: 'EXPERT',
    frozen: false,
    lastEvaluatedTick: 10,
    ...overrides,
  };
}

describe('Phase 11: Deterministic Adaptive Simulation Engine & Rule Validation', () => {
  it('1. Defines all 4 documented difficulty levels cleanly with bounded custom overrides', () => {
    expect(Object.keys(DEFAULT_DIFFICULTY_LEVELS).sort()).toEqual([
      'ADVANCED',
      'BEGINNER',
      'EXPERT',
      'INTERMEDIATE',
    ]);
    expect(DEFAULT_DIFFICULTY_LEVELS.BEGINNER.messageDelayMs).toBeLessThan(
      DEFAULT_DIFFICULTY_LEVELS.EXPERT.messageDelayMs
    );
    expect(DEFAULT_DIFFICULTY_LEVELS.BEGINNER.messageLossProbability).toBeLessThan(
      DEFAULT_DIFFICULTY_LEVELS.EXPERT.messageLossProbability
    );

    const custom = resolveDifficultyParameters('INTERMEDIATE', {
      INTERMEDIATE: { messageDelayMs: 999999, messageLossProbability: 0.42 },
    });
    expect(custom.messageDelayMs).toBe(30000); // clamped safely
    expect(custom.messageLossProbability).toBe(0.42);
  });

  it('2. Produces identical deterministic outputs for identical inputs and obeys oversight guards (disabled/frozen/cooldown)', () => {
    const input: AdaptiveEngineEvaluationInput = {
      config: baseConfig({ policyMode: 'SUPPORTIVE', currentLevel: 'ADVANCED' }),
      metrics: baseMetrics({
        avgDecisionLatencyMs: 65000,
        diagnosisAccuracy: 0.25,
        confidenceCalibrationGap: 0.4,
      }),
    };

    const resA = AdaptiveRuleEngine.evaluate(input);
    const resB = AdaptiveRuleEngine.evaluate(input);
    expect(resA).toEqual(resB);
    expect(resA.proposal?.actionType).toBe('STEP_DOWN_SUPPORT');
    expect(resA.proposal?.proposedLevel).toBe('INTERMEDIATE');

    // Disabled -> skips cleanly without proposal
    const disabled = AdaptiveRuleEngine.evaluate({
      ...input,
      config: baseConfig({ policyMode: 'SUPPORTIVE', currentLevel: 'ADVANCED', enabled: false }),
    });
    expect(disabled.evaluated).toBe(false);
    expect(disabled.skippedReason).toBe('ADAPTIVE_DISABLED');
    expect(disabled.proposal).toBeNull();

    // Frozen -> preserves current difficulty without proposal
    const frozen = AdaptiveRuleEngine.evaluate({
      ...input,
      config: baseConfig({ policyMode: 'SUPPORTIVE', currentLevel: 'ADVANCED', frozen: true }),
    });
    expect(frozen.evaluated).toBe(false);
    expect(frozen.skippedReason).toBe('DIFFICULTY_FROZEN');
    expect(frozen.proposal).toBeNull();

    // Cooldown prevents premature re-evaluation
    const cooldown = AdaptiveRuleEngine.evaluate({
      ...input,
      config: baseConfig({ policyMode: 'SUPPORTIVE', currentLevel: 'ADVANCED', lastEvaluatedTick: 35 }),
    });
    expect(cooldown.skippedReason).toBe('COOLDOWN_ACTIVE');
    expect(cooldown.proposal).toBeNull();
  });

  it('3. Protects against single-failure punishment, handles missing null metrics safely, and distinguishes Supportive/Standard/Challenge modes', () => {
    // Single isolated failed event (totalSamples = 1 < 2) MUST NOT trigger downshift
    const singleFailure = AdaptiveRuleEngine.evaluate({
      config: baseConfig({ policyMode: 'SUPPORTIVE', currentLevel: 'INTERMEDIATE' }),
      metrics: baseMetrics({
        totalDecisionsCount: 1,
        totalDiagnosesCount: 0,
        totalProbesCount: 0,
        avgDecisionLatencyMs: 80000,
        diagnosisAccuracy: 0,
      }),
    });
    expect(singleFailure.skippedReason).toBe('INSUFFICIENT_OBSERVABLE_EVIDENCE');
    expect(singleFailure.proposal).toBeNull();

    // Null metrics never invent struggle signals or fake competence
    const missingData = AdaptiveRuleEngine.evaluate({
      config: baseConfig({ policyMode: 'CHALLENGE', currentLevel: 'INTERMEDIATE' }),
      metrics: baseMetrics({
        avgDecisionLatencyMs: null,
        diagnosisAccuracy: null,
        confidenceCalibrationGap: null,
        sagatAccuracyAvg: null,
        learningObjectivesMetRatio: null,
        coordinationMessagesCount: 0,
      }),
    });
    expect(missingData.competenceSignals.length).toBe(0);
    expect(missingData.struggleSignals.length).toBe(0);
    expect(missingData.proposal).toBeNull();

    // STANDARD maintains baseline even when struggle/competence present
    const standard = AdaptiveRuleEngine.evaluate({
      config: baseConfig({ policyMode: 'STANDARD', currentLevel: 'INTERMEDIATE' }),
      metrics: baseMetrics({ diagnosisAccuracy: 0.1, avgDecisionLatencyMs: 90000 }),
    });
    expect(standard.skippedReason).toBe('STANDARD_MODE_MAINTAINED');
    expect(standard.proposal).toBeNull();

    // CHALLENGE proposes one-step increase bounded by maxDifficulty when >=3 competence signals & 0 struggle signals
    const challenge = AdaptiveRuleEngine.evaluate({
      config: baseConfig({ policyMode: 'CHALLENGE', currentLevel: 'INTERMEDIATE', maxDifficulty: 'ADVANCED' }),
      metrics: baseMetrics({
        avgDecisionLatencyMs: 18000,
        diagnosisAccuracy: 0.9,
        confidenceCalibrationGap: 0.08,
        sagatAccuracyAvg: 0.88,
        coordinationMessagesCount: 4,
      }),
    });
    expect(challenge.proposal?.actionType).toBe('STEP_UP_CHALLENGE');
    expect(challenge.proposal?.proposedLevel).toBe('ADVANCED');
    expect(challenge.proposal?.triggeringEvidence.length).toBeGreaterThanOrEqual(3);

    // Bounded maxDifficulty prevents advancing past ADVANCED
    const boundedMax = AdaptiveRuleEngine.evaluate({
      config: baseConfig({ policyMode: 'CHALLENGE', currentLevel: 'ADVANCED', maxDifficulty: 'ADVANCED' }),
      metrics: baseMetrics({ avgDecisionLatencyMs: 18000, diagnosisAccuracy: 0.95, sagatAccuracyAvg: 0.95 }),
    });
    expect(boundedMax.skippedReason).toBe('AT_MAXIMUM_DIFFICULTY');
    expect(boundedMax.proposal).toBeNull();
  });

  it('4. Recommends validated fictional injects within scenario bounds and syncs cleanly with SimulationEngine snapshots without mutating base scenario', () => {
    const rec = AdaptiveInjectRecommender.recommend({
      scenario: SCENARIO_PATROL_AMBUSH,
      currentTick: 20,
      currentLevel: 'INTERMEDIATE',
      metrics: baseMetrics({ coordinationMessagesCount: 0, commReliabilityPct: 85 }),
      existingSessionInjects: [],
      pendingRecommendationTypes: [],
      unmetObjectiveCategories: ['SELECT_PACE_FALLBACK'],
    });
    expect(rec).not.toBeNull();
    expect(rec!.injectType).toBe('PACE_FAILURE');
    expect(rec!.validationChecks).toEqual({
      noDuplicateInject: true,
      validTiming: true,
      authorizedContent: true,
      withinScenarioBounds: true,
    });

    // Duplicate inject within +/-15 ticks is suppressed cleanly
    const dup = AdaptiveInjectRecommender.recommend({
      scenario: SCENARIO_PATROL_AMBUSH,
      currentTick: 20,
      currentLevel: 'INTERMEDIATE',
      metrics: baseMetrics({ coordinationMessagesCount: 0, commReliabilityPct: 85 }),
      existingSessionInjects: [{ id: 'inj-x', type: 'PACE_FAILURE', triggerTick: 24 }],
      pendingRecommendationTypes: [],
      unmetObjectiveCategories: ['SELECT_PACE_FALLBACK'],
    });
    expect(dup).toBeNull();

    // Runtime adaptive parameter application preserves base SCENARIO_PATROL_AMBUSH immutability & snapshot state
    const origLoss = SCENARIO_PATROL_AMBUSH.degradationProfile.dropout.lossRate;
    const engine = new SimulationEngine(SCENARIO_PATROL_AMBUSH, ['HQ_COMMANDER', 'LAND_COMMANDER'], 'seed-11');
    const expertProfile = mapParametersToDegradationProfile(
      engine.getScenario().degradationProfile,
      DEFAULT_DIFFICULTY_LEVELS.EXPERT
    );
    engine.applyAdaptiveProfile(expertProfile, { level: 'EXPERT', policyMode: 'CHALLENGE', frozen: false });
    expect(engine.getScenario().degradationProfile.dropout.lossRate).toBe(0.55);
    expect(SCENARIO_PATROL_AMBUSH.degradationProfile.dropout.lossRate).toBe(origLoss);

    const snap = engine.exportSerializableSnapshot();
    expect(snap.adaptiveState?.level).toBe('EXPERT');

    const restored = new SimulationEngine(SCENARIO_PATROL_AMBUSH, ['HQ_COMMANDER', 'LAND_COMMANDER'], 'seed-11');
    restored.restoreFromSerializableSnapshot(snap);
    expect(restored.getAdaptiveState().level).toBe('EXPERT');
    expect(restored.getScenario().degradationProfile.dropout.lossRate).toBe(0.55);
  });
});
