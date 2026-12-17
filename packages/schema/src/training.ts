import { z } from 'zod';
import { DifficultyPresetSchema, PlayerRoleSchema } from './enums.js';

export const TrainingDomainSchema = z.enum([
  'DEGRADED_COMMUNICATION',
  'CONFLICTING_INFORMATION',
  'MULTI_DOMAIN_COORDINATION',
  'COMMUNICATION_FAILURE',
  'TIME_CRITICAL_DECISION',
  'COMPOUND_DEGRADATION',
]);
export type TrainingDomain = z.infer<typeof TrainingDomainSchema>;

export const ObjectiveCategorySchema = z.enum([
  'IDENTIFY_STALE_INFO',
  'RECOGNIZE_CONTRADICTION',
  'DISTINGUISH_CONFIRMED_VS_ASSUMED',
  'DIAGNOSE_COMM_FAILURE',
  'SELECT_PACE_FALLBACK',
  'COMMUNICATE_UNCERTAINTY',
  'RECORD_DECISION_RATIONALE',
  'COORDINATE_ACROSS_ROLES',
  'UPDATE_SA_ON_NEW_INFO',
  'TIMELY_DECISION_MAKING',
  'MISSION_OBJECTIVE_COMPLETION',
]);
export type ObjectiveCategory = z.infer<typeof ObjectiveCategorySchema>;

export const EvaluationMetricTypeSchema = z.enum([
  'STALE_DECISION_CARE',
  'CONTRADICTION_RECOGNITION_RATE',
  'CALIBRATION_ACCURACY',
  'DIAGNOSIS_ACCURACY',
  'PACE_FALLBACK_USAGE',
  'UNCERTAINTY_COMM_RATE',
  'RATIONALE_DEPTH_COUNT',
  'CROSS_ROLE_COORDINATION_COUNT',
  'SAGAT_ACCURACY_AVG',
  'DECISION_LATENCY_MAX_SECS',
  'OBJECTIVE_COMPLETION_RATIO',
]);
export type EvaluationMetricType = z.infer<typeof EvaluationMetricTypeSchema>;

export const LearningObjectiveSpecSchema = z.object({
  id: z.string(),
  code: z.string(),
  title: z.string(),
  description: z.string(),
  category: ObjectiveCategorySchema,
  targetRoles: z.array(PlayerRoleSchema).default([]),
  metric: EvaluationMetricTypeSchema,
  operator: z.enum(['>=', '<=']),
  threshold: z.number(),
  minSamples: z.number().int().nonnegative().default(1),
  weight: z.number().min(0).max(1).default(0.25),
  feedbackOnPass: z.string(),
  feedbackOnFail: z.string(),
});
export type LearningObjectiveSpec = z.infer<typeof LearningObjectiveSpecSchema>;

export const RoleBriefingSchema = z.object({
  role: PlayerRoleSchema,
  callsign: z.string(),
  exercisePurpose: z.string(),
  fictionalBackground: z.string(),
  authorizedSituation: z.string(),
  commsProcedures: z.string(),
  exerciseRules: z.string(),
  interfaceInstructions: z.string(),
  reportingResponsibilities: z.array(z.string()),
  initialInformationAvailable: z.array(z.string()),
});
export type RoleBriefing = z.infer<typeof RoleBriefingSchema>;

export const DecisionOpportunitySchema = z.object({
  id: z.string(),
  expectedTickWindow: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]),
  title: z.string(),
  prompt: z.string(),
  keyConsiderations: z.array(z.string()),
  expectedActions: z.array(z.string()),
});
export type DecisionOpportunity = z.infer<typeof DecisionOpportunitySchema>;

export const EvaluationCriterionSchema = z.object({
  id: z.string(),
  criterion: z.string(),
  category: ObjectiveCategorySchema,
  metric: EvaluationMetricTypeSchema,
  passingThreshold: z.string(),
  rubricWeight: z.number().min(0).max(1),
  description: z.string(),
});
export type EvaluationCriterion = z.infer<typeof EvaluationCriterionSchema>;

export const SupportedLanguageSchema = z.enum(['en', 'hi']);
export type SupportedLanguage = z.infer<typeof SupportedLanguageSchema>;

export const LocalizedObjectiveContentSchema = z.object({
  title: z.string().optional(),
  description: z.string().optional(),
  feedbackOnPass: z.string().optional(),
  feedbackOnFail: z.string().optional(),
});
export type LocalizedObjectiveContent = z.infer<typeof LocalizedObjectiveContentSchema>;

export const LocalizedRoleBriefingSchema = z.object({
  exercisePurpose: z.string().optional(),
  fictionalBackground: z.string().optional(),
  authorizedSituation: z.string().optional(),
  commsProcedures: z.string().optional(),
  exerciseRules: z.string().optional(),
  interfaceInstructions: z.string().optional(),
  reportingResponsibilities: z.array(z.string()).optional(),
  initialInformationAvailable: z.array(z.string()).optional(),
});
export type LocalizedRoleBriefing = z.infer<typeof LocalizedRoleBriefingSchema>;

export const LocalizedExerciseTranslationSchema = z.object({
  title: z.string().optional(),
  description: z.string().optional(),
  initialSituation: z.string().optional(),
  communicationConditions: z.string().optional(),
  instructorGuidance: z.string().optional(),
  expectedLearningOutcomes: z.array(z.string()).optional(),
  debriefingQuestions: z.array(z.string()).optional(),
  reflectionQuestions: z.array(z.string()).optional(),
  learningObjectives: z.record(z.string(), LocalizedObjectiveContentSchema).optional(),
  roleBriefings: z.record(z.string(), LocalizedRoleBriefingSchema).optional(),
});
export type LocalizedExerciseTranslation = z.infer<typeof LocalizedExerciseTranslationSchema>;

export const LocalizedCurriculumTranslationSchema = z.object({
  title: z.string().optional(),
  description: z.string().optional(),
  preExerciseInstructions: z.string().optional(),
  prerequisites: z.array(z.string()).optional(),
  postAssessmentQuestions: z.array(z.string()).optional(),
  learningObjectives: z.record(z.string(), LocalizedObjectiveContentSchema).optional(),
});
export type LocalizedCurriculumTranslation = z.infer<typeof LocalizedCurriculumTranslationSchema>;

export const TranslationMetaSchema = z.object({
  requestedLang: SupportedLanguageSchema,
  resolvedLocale: SupportedLanguageSchema,
  fallbackUsed: z.boolean(),
  fallbackLocale: z.literal('en'),
  missingFields: z.array(z.string()),
});
export type TranslationMeta = z.infer<typeof TranslationMetaSchema>;

export const TrainingExerciseSchema = z.object({
  id: z.string(),
  packCode: z.string(),
  title: z.string().min(1),
  description: z.string(),
  domain: TrainingDomainSchema,
  difficultyPreset: DifficultyPresetSchema,
  expectedDurationMinutes: z.number().int().positive(),
  intendedRoles: z.array(PlayerRoleSchema).min(1),
  prerequisites: z.array(z.string()),
  scenarioId: z.string(),
  scenarioVersion: z.number().int().positive().default(1),
  initialSituation: z.string(),
  roleBriefings: z.record(z.string(), RoleBriefingSchema),
  communicationConditions: z.string(),
  timedInjectsSummary: z.array(
    z.object({
      id: z.string(),
      triggerTick: z.number().int().nonnegative(),
      type: z.string(),
      label: z.string(),
      description: z.string(),
    })
  ),
  decisionOpportunities: z.array(DecisionOpportunitySchema),
  learningObjectives: z.array(LearningObjectiveSpecSchema).min(1),
  evaluationCriteria: z.array(EvaluationCriterionSchema),
  expectedLearningOutcomes: z.array(z.string()),
  instructorGuidance: z.string(),
  debriefingQuestions: z.array(z.string()),
  reflectionQuestions: z.array(z.string()),
  translations: z.record(z.string(), LocalizedExerciseTranslationSchema).optional(),
  isBuiltInPack: z.boolean().default(false),
  createdBy: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TrainingExercise = z.infer<typeof TrainingExerciseSchema>;

export const CurriculumStatusSchema = z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']);
export type CurriculumStatus = z.infer<typeof CurriculumStatusSchema>;

export const CurriculumExerciseItemSchema = z.object({
  orderIndex: z.number().int().nonnegative(),
  exerciseId: z.string(),
  scenarioId: z.string(),
  scenarioVersion: z.number().int().positive().default(1),
  requiredPassPct: z.number().min(0).max(100).default(65),
  notes: z.string().optional(),
});
export type CurriculumExerciseItem = z.infer<typeof CurriculumExerciseItemSchema>;

export const CurriculumSchema = z.object({
  id: z.string(),
  title: z.string().min(2),
  description: z.string(),
  domain: TrainingDomainSchema,
  difficultyPreset: DifficultyPresetSchema,
  expectedDurationMinutes: z.number().int().positive(),
  intendedRoles: z.array(PlayerRoleSchema).min(1),
  prerequisites: z.array(z.string()),
  learningObjectives: z.array(LearningObjectiveSpecSchema),
  preExerciseInstructions: z.string(),
  postAssessmentQuestions: z.array(z.string()),
  exercises: z.array(CurriculumExerciseItemSchema),
  translations: z.record(z.string(), LocalizedCurriculumTranslationSchema).optional(),
  status: CurriculumStatusSchema,
  currentVersion: z.number().int().positive().default(1),
  publishedVersion: z.number().int().positive().nullable().default(null),
  createdBy: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Curriculum = z.infer<typeof CurriculumSchema>;

export const ObjectiveEvidenceItemSchema = z.object({
  type: z.string(),
  id: z.string(),
  tick: z.number().int().nonnegative().optional(),
  summary: z.string(),
});
export type ObjectiveEvidenceItem = z.infer<typeof ObjectiveEvidenceItemSchema>;

export const ObjectiveEvaluationSchema = z.object({
  id: z.string(),
  attemptId: z.string(),
  sessionId: z.string(),
  userId: z.string(),
  role: PlayerRoleSchema,
  objectiveId: z.string(),
  objectiveCode: z.string(),
  objectiveTitle: z.string(),
  category: ObjectiveCategorySchema,
  status: z.enum(['ACHIEVED', 'PARTIAL', 'NOT_MET', 'INSUFFICIENT_EVIDENCE']),
  scorePct: z.number().min(0).max(100).nullable(),
  measuredValue: z.string(),
  thresholdValue: z.string(),
  evidence: z.array(ObjectiveEvidenceItemSchema),
  feedbackText: z.string(),
  evaluatedAt: z.string(),
});
export type ObjectiveEvaluation = z.infer<typeof ObjectiveEvaluationSchema>;

export const TrainingAttemptSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  userId: z.string(),
  role: PlayerRoleSchema,
  curriculumId: z.string().nullable().optional(),
  curriculumVersion: z.number().int().positive().nullable().optional(),
  exerciseId: z.string().nullable().optional(),
  scenarioId: z.string(),
  scenarioVersion: z.number().int().positive(),
  scenarioConfigHash: z.string(),
  aarReportId: z.string().nullable().optional(),
  attemptNumber: z.number().int().positive(),
  overallScore: z.number().min(0).max(100).nullable(),
  objectivesMetCount: z.number().int().nonnegative(),
  objectivesTotalCount: z.number().int().nonnegative(),
  status: z.enum(['IN_PROGRESS', 'COMPLETED']),
  instructorReview: z
    .object({
      reviewedBy: z.string(),
      reviewedByName: z.string(),
      reviewedAt: z.string(),
      feedback: z.string(),
      readinessStatus: z.enum(['QUALIFIED', 'QUALIFIED_WITH_NOTES', 'REMEDIATION_REQUIRED']),
    })
    .nullable()
    .optional(),
  participantReflections: z.record(z.string(), z.string()).default({}),
  completedAt: z.string().nullable().optional(),
  createdAt: z.string(),
});
export type TrainingAttempt = z.infer<typeof TrainingAttemptSchema>;
