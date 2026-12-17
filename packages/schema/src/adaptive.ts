import { z } from 'zod';
import { InjectTypeSchema } from './enums.js';

// ─── Difficulty Levels & Policies ────────────────────────────────────────────

export const AdaptiveDifficultyLevelSchema = z.enum([
  'BEGINNER',
  'INTERMEDIATE',
  'ADVANCED',
  'EXPERT',
]);
export type AdaptiveDifficultyLevel = z.infer<typeof AdaptiveDifficultyLevelSchema>;

export const AdaptivePolicyModeSchema = z.enum([
  'SUPPORTIVE',
  'STANDARD',
  'CHALLENGE',
]);
export type AdaptivePolicyMode = z.infer<typeof AdaptivePolicyModeSchema>;

export const AdaptationActionTypeSchema = z.enum([
  'STEP_DOWN_SUPPORT',
  'STEP_UP_CHALLENGE',
  'MANUAL_OVERRIDE',
  'FREEZE',
  'UNFREEZE',
  'RESET_BASELINE',
  'INJECT_RECOMMENDED',
  'INJECT_APPLIED',
]);
export type AdaptationActionType = z.infer<typeof AdaptationActionTypeSchema>;

export const AdaptationApprovalStatusSchema = z.enum([
  'PENDING',
  'APPROVED',
  'REJECTED',
  'APPLIED',
  'SUPERSEDED',
]);
export type AdaptationApprovalStatus = z.infer<typeof AdaptationApprovalStatusSchema>;

// ─── Documented Educational Simulation Parameters ────────────────────────────

export const AdaptiveDifficultyParametersSchema = z.object({
  level: AdaptiveDifficultyLevelSchema,
  informationAvailabilityPct: z.number().min(10).max(100),
  messageDelayMs: z.number().int().min(0).max(30000),
  messageLossProbability: z.number().min(0).max(1),
  informationStalenessWindowTicks: z.number().int().min(1).max(300),
  contradictionFrequency: z.number().min(0).max(1),
  concurrentEventsLimit: z.number().int().min(1).max(12),
  injectFrequencyIntervalTicks: z.number().int().min(5).max(300),
  timePressureMultiplier: z.number().min(0.5).max(2.5),
  scenarioComplexityScore: z.number().min(1).max(10),
  guidanceLevel: z.enum(['HIGH', 'MODERATE', 'LOW', 'MINIMAL']),
  educationalDescription: z.string(),
});
export type AdaptiveDifficultyParameters = z.infer<typeof AdaptiveDifficultyParametersSchema>;

// ─── Rule Thresholds & Versioned Adaptation Policy ───────────────────────────

export const AdaptivePolicyThresholdsSchema = z.object({
  struggleDecisionLatencyMs: z.number().positive().default(45000),
  struggleDiagnosisAccuracyMax: z.number().min(0).max(1).default(0.5),
  struggleCalibrationGapMin: z.number().min(0).max(1).default(0.25),
  struggleSAGATMax: z.number().min(0).max(1).default(0.5),
  struggleCommReliabilityMaxPct: z.number().min(0).max(100).default(45),
  struggleUnresolvedDecisionsMin: z.number().int().min(1).default(2),
  struggleMinSignals: z.number().int().min(1).max(6).default(2),
  competenceDecisionLatencyMaxMs: z.number().positive().default(30000),
  competenceDiagnosisAccuracyMin: z.number().min(0).max(1).default(0.75),
  competenceSAGATMin: z.number().min(0).max(1).default(0.75),
  competenceCoordinationMin: z.number().int().min(1).default(2),
  competenceObjectivesMetMinRatio: z.number().min(0).max(1).default(0.6),
  competenceMinSignals: z.number().int().min(1).max(6).default(3),
  minEvidenceEventsBeforeAdapt: z.number().int().min(1).default(2),
  evaluationCooldownTicks: z.number().int().min(1).max(300).default(15),
});
export type AdaptivePolicyThresholds = z.infer<typeof AdaptivePolicyThresholdsSchema>;

export const AdaptivePolicyVersionSchema = z.object({
  id: z.string(),
  version: z.string(),
  name: z.string(),
  mode: AdaptivePolicyModeSchema,
  description: z.string(),
  thresholds: AdaptivePolicyThresholdsSchema,
  createdAt: z.string(),
});
export type AdaptivePolicyVersion = z.infer<typeof AdaptivePolicyVersionSchema>;

// ─── Real Simulation Performance Telemetry Snapshot ──────────────────────────

export const AdaptiveMetricsSnapshotSchema = z.object({
  tick: z.number().int().nonnegative(),
  maxTicks: z.number().int().positive(),
  timeRemainingTicks: z.number().int().nonnegative(),
  avgDecisionLatencyMs: z.number().nullable(),
  avgInformationAgeSecs: z.number().nullable(),
  contradictionRecognitionRate: z.number().min(0).max(1).nullable(),
  commReliabilityPct: z.number().min(0).max(100).nullable(),
  coordinationMessagesCount: z.number().int().nonnegative(),
  diagnosisAccuracy: z.number().min(0).max(1).nullable(),
  confidenceCalibrationGap: z.number().min(0).max(1).nullable(),
  sagatAccuracyAvg: z.number().min(0).max(1).nullable(),
  learningObjectivesMetRatio: z.number().min(0).max(1).nullable(),
  unresolvedDecisionsCount: z.number().int().nonnegative(),
  totalDecisionsCount: z.number().int().nonnegative(),
  totalDiagnosesCount: z.number().int().nonnegative(),
  totalProbesCount: z.number().int().nonnegative(),
  totalInjectsTriggered: z.number().int().nonnegative(),
});
export type AdaptiveMetricsSnapshot = z.infer<typeof AdaptiveMetricsSnapshotSchema>;

// ─── Adaptation Explanation & Persistent History Record ──────────────────────

export const TriggeringEvidenceItemSchema = z.object({
  metricKey: z.string(),
  observedValue: z.string(),
  threshold: z.string(),
  signal: z.enum(['STRUGGLE', 'COMPETENCE', 'INFO']),
  explanation: z.string(),
});
export type TriggeringEvidenceItem = z.infer<typeof TriggeringEvidenceItemSchema>;

export const AdaptationEventRecordSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  tick: z.number().int().nonnegative(),
  timestamp: z.string(),
  policyVersion: z.string(),
  policyMode: AdaptivePolicyModeSchema,
  actionType: AdaptationActionTypeSchema,
  previousLevel: AdaptiveDifficultyLevelSchema,
  proposedLevel: AdaptiveDifficultyLevelSchema,
  appliedLevel: AdaptiveDifficultyLevelSchema,
  approvalStatus: AdaptationApprovalStatusSchema,
  reason: z.string(),
  expectedEducationalBenefit: z.string(),
  triggeringEvidence: z.array(TriggeringEvidenceItemSchema),
  metricsSnapshot: AdaptiveMetricsSnapshotSchema,
  affectedParameters: z.record(z.unknown()),
  actorUserId: z.string().nullable().optional(),
  reviewedBy: z.string().nullable().optional(),
  reviewedAt: z.string().nullable().optional(),
  reviewNotes: z.string().nullable().optional(),
});
export type AdaptationEventRecord = z.infer<typeof AdaptationEventRecordSchema>;

// ─── Instructor Session Adaptive Configuration ───────────────────────────────

export const AdaptiveSessionConfigSchema = z.object({
  sessionId: z.string(),
  enabled: z.boolean().default(false),
  policyMode: AdaptivePolicyModeSchema.default('STANDARD'),
  policyVersion: z.string().default('2026.11-DSSC-RULE-v1'),
  baselineLevel: AdaptiveDifficultyLevelSchema.default('INTERMEDIATE'),
  currentLevel: AdaptiveDifficultyLevelSchema.default('INTERMEDIATE'),
  minDifficulty: AdaptiveDifficultyLevelSchema.default('BEGINNER'),
  maxDifficulty: AdaptiveDifficultyLevelSchema.default('EXPERT'),
  frozen: z.boolean().default(false),
  customParameters: z.record(z.record(z.unknown())).default({}),
  thresholds: AdaptivePolicyThresholdsSchema.default({}),
  lastEvaluatedTick: z.number().int().nonnegative().default(0),
  activeParameters: AdaptiveDifficultyParametersSchema,
  aiRecommendationLayerEnabled: z.boolean().default(false),
  updatedBy: z.string().nullable().optional(),
  updatedAt: z.string(),
});
export type AdaptiveSessionConfig = z.infer<typeof AdaptiveSessionConfigSchema>;

// ─── Adaptive Inject Recommendations ─────────────────────────────────────────

export const AdaptiveInjectRecommendationSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  tickRecommended: z.number().int().nonnegative(),
  injectType: InjectTypeSchema,
  targetLinkId: z.string().nullable().optional(),
  targetEntityId: z.string().nullable().optional(),
  parameters: z.record(z.unknown()),
  label: z.string(),
  description: z.string(),
  reason: z.string(),
  linkedObjectiveCodes: z.array(z.string()),
  validationChecks: z.object({
    noDuplicateInject: z.boolean(),
    validTiming: z.boolean(),
    authorizedContent: z.boolean(),
    withinScenarioBounds: z.boolean(),
  }),
  approvalStatus: AdaptationApprovalStatusSchema,
  reviewedBy: z.string().nullable().optional(),
  reviewedAt: z.string().nullable().optional(),
  createdAt: z.string(),
});
export type AdaptiveInjectRecommendation = z.infer<typeof AdaptiveInjectRecommendationSchema>;

// ─── Evidence-Backed Personalized Learning Feedback ──────────────────────────

export const PersonalizedLearningFeedbackSchema = z.object({
  sessionId: z.string(),
  role: z.string(),
  generatedAt: z.string(),
  aiAssisted: z.literal(false),
  demonstratedStrengths: z.array(z.string()),
  unmetObjectives: z.array(
    z.object({
      objectiveCode: z.string(),
      title: z.string(),
      gapSummary: z.string(),
      evidenceRef: z.string(),
    })
  ),
  decisionPatterns: z.array(z.string()),
  communicationImprovementAreas: z.array(z.string()),
  informationVerificationPerformance: z.object({
    verificationRatePct: z.number().nullable(),
    contradictionAwareness: z.string(),
    evidenceCount: z.number().int().nonnegative(),
  }),
  confidenceVsCorrectness: z.object({
    avgConfidencePct: z.number().nullable(),
    avgMeasuredCorrectnessPct: z.number().nullable(),
    calibrationGap: z.number().nullable(),
    interpretation: z.string(),
  }),
  recommendedFutureExercises: z.array(
    z.object({
      packCode: z.string(),
      exerciseId: z.string(),
      title: z.string(),
      rationale: z.string(),
    })
  ),
});
export type PersonalizedLearningFeedback = z.infer<typeof PersonalizedLearningFeedbackSchema>;
