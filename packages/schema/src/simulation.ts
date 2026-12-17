import { z } from 'zod';
import {
  MessageTypeSchema,
  MessageStatusSchema,
  DegradationTypeSchema,
  SourceReliabilitySchema,
  InfoCredibilitySchema,
  GridPositionSchema,
} from './enums.js';

// ─── Degradation History Stage ────────────────────────────────────────────────
export const DegradationStageSchema = z.object({
  type: DegradationTypeSchema,
  appliedAt: z.number().nonnegative(), // sim tick
  parameters: z.record(z.unknown()),
  cause: z.string(),
  description: z.string(),
});
export type DegradationStage = z.infer<typeof DegradationStageSchema>;

// ─── Degradation Audit Record ─────────────────────────────────────────────────
export const DegradationAuditSchema = z.object({
  messageId: z.string(),
  groundTruthContent: z.unknown(),
  originalContent: z.unknown(),
  deliveredContent: z.unknown(),
  recipientId: z.string(),
  stages: z.array(DegradationStageSchema),
  cause: z.string(),
  groundTruthPosition: GridPositionSchema.optional(),
  deliveredPosition: GridPositionSchema.optional(),
  positionOffset: GridPositionSchema.optional(),
});
export type DegradationAudit = z.infer<typeof DegradationAuditSchema>;

// ─── Message ──────────────────────────────────────────────────────────────────
export const MessageSchema = z.object({
  messageId: z.string().uuid(),
  type: MessageTypeSchema,
  sender: z.string(),
  recipient: z.string(),
  originTick: z.number().int().nonnegative(),
  deliveryTick: z.number().int().nonnegative().optional(),
  expiresAtTick: z.number().int().nonnegative().optional(),
  sourceReliability: SourceReliabilitySchema,
  informationCredibility: InfoCredibilitySchema,
  content: z.record(z.unknown()),
  status: MessageStatusSchema,
  degradationHistory: z.array(DegradationStageSchema),
  isSpoofed: z.boolean().default(false),
  spoofedSender: z.string().optional(),
  isContradiction: z.boolean().default(false),
  contradictingMessageId: z.string().optional(),
  ageSecs: z.number().nonnegative().optional(),
});
export type Message = z.infer<typeof MessageSchema>;

// ─── Belief Track ─────────────────────────────────────────────────────────────
export const BeliefTrackSchema = z.object({
  id: z.string(),
  entityIdGuess: z.string(),
  playerId: z.string(),
  positionEstimate: GridPositionSchema,
  positionUncertaintyRadius: z.number().nonnegative().default(0),
  strengthEstimate: z.number().int().min(0).max(100),
  identityEstimate: z.string(),
  confidence: z.number().min(0).max(1),
  lastUpdateTick: z.number().int().nonnegative(),
  lastUpdateRealTime: z.string().datetime(),
  sourcesUsed: z.array(z.string()),
  conflicts: z.array(z.string()),
  uncertainty: z.number().min(0).max(1),
  isStale: z.boolean().default(false),
  isSpoofed: z.boolean().default(false),
  staleSinceAgoSecs: z.number().nonnegative().optional(),
});
export type BeliefTrack = z.infer<typeof BeliefTrackSchema>;

// ─── Decision ─────────────────────────────────────────────────────────────────
import { DecisionActionSchema, RationaleTagSchema } from './enums.js';

export const DecisionSchema = z.object({
  decisionId: z.string().uuid(),
  playerId: z.string().uuid(),
  exerciseRoomId: z.string().uuid(),
  simulationTick: z.number().int().nonnegative(),
  realTimestamp: z.string().datetime(),
  action: DecisionActionSchema,
  rationaleTags: z.array(RationaleTagSchema),
  rationaleText: z.string().max(1000).optional(),
  confidence: z.number().min(0).max(1),
  informationSnapshot: z.array(z.string()), // message IDs used
  informationAgeSecs: z.number().nonnegative(),
  sourcesUsed: z.array(z.string()),
  timeSinceHQContactSecs: z.number().nonnegative(),
  decisionLatencySecs: z.number().nonnegative(),
  targetEntityId: z.string().optional(),
  targetPosition: GridPositionSchema.optional(),
  parameters: z.record(z.unknown()).optional(),
});
export type Decision = z.infer<typeof DecisionSchema>;

// ─── Order ────────────────────────────────────────────────────────────────────
export const OrderSchema = z.object({
  orderId: z.string().uuid(),
  issuerPlayerId: z.string().uuid(),
  recipientPlayerId: z.string().uuid(),
  exerciseRoomId: z.string().uuid(),
  issuedTick: z.number().int().nonnegative(),
  receivedTick: z.number().int().nonnegative().optional(),
  content: z.object({
    action: z.string(),
    details: z.string(),
    priority: z.enum(['IMMEDIATE', 'PRIORITY', 'ROUTINE']),
  }),
  status: z.enum(['ISSUED', 'IN_TRANSIT', 'RECEIVED', 'LOST', 'CORRUPTED']),
  degradationHistory: z.array(DegradationStageSchema),
  isLost: z.boolean().default(false),
  isCorrupted: z.boolean().default(false),
});
export type Order = z.infer<typeof OrderSchema>;

// ─── Diagnosis ────────────────────────────────────────────────────────────────
import { OutageHypothesisSchema } from './enums.js';

export const DiagnosisTestSchema = z.object({
  testId: z.string(),
  testType: z.enum(['ALTERNATE_NET', 'RELAY_CHECK', 'FREQ_CHANGE', 'EMERGENCY_COMMS', 'VISUAL']),
  performedAtTick: z.number().int().nonnegative(),
  result: z.enum(['CONFIRMED', 'RULED_OUT', 'INCONCLUSIVE']),
  timeCostTicks: z.number().int().positive(),
  riskIntroduced: z.number().min(0).max(1),
});
export type DiagnosisTest = z.infer<typeof DiagnosisTestSchema>;

export const DiagnosisSchema = z.object({
  diagnosisId: z.string().uuid(),
  playerId: z.string().uuid(),
  exerciseRoomId: z.string().uuid(),
  startedTick: z.number().int().nonnegative(),
  completedTick: z.number().int().nonnegative().optional(),
  hypothesis: OutageHypothesisSchema,
  confidence: z.number().min(0).max(1),
  testsPerformed: z.array(DiagnosisTestSchema),
  actualCause: OutageHypothesisSchema.optional(),
  isCorrect: z.boolean().optional(),
  totalTimeCostTicks: z.number().int().nonnegative().default(0),
  totalRiskIntroduced: z.number().min(0).max(1).default(0),
});
export type Diagnosis = z.infer<typeof DiagnosisSchema>;

// ─── Freeze Probe ─────────────────────────────────────────────────────────────
export const ProbeAnswerSchema = z.object({
  answerId: z.string().uuid(),
  probeSessionId: z.string().uuid(),
  playerId: z.string().uuid(),
  questionId: z.string(),
  answerText: z.string().max(500),
  answerPosition: GridPositionSchema.optional(),
  answeredAtTick: z.number().int().nonnegative(),
  confidence: z.number().min(0).max(1),
  // Computed post-session
  accuracyScore: z.number().min(0).max(1).optional(),
  distanceFromGroundTruth: z.number().nonnegative().optional(),
  wasCorrect: z.boolean().optional(),
});
export type ProbeAnswer = z.infer<typeof ProbeAnswerSchema>;

export const ProbeSessionSchema = z.object({
  sessionId: z.string().uuid(),
  exerciseRoomId: z.string().uuid(),
  scheduleId: z.string(),
  startedAtTick: z.number().int().nonnegative(),
  completedAtTick: z.number().int().nonnegative().optional(),
  answers: z.array(ProbeAnswerSchema),
  individualScores: z.record(z.string(), z.number().min(0).max(1)),
  teamSharedSAScore: z.number().min(0).max(1).optional(),
  beliefDivergenceScore: z.number().min(0).max(1).optional(),
  note: z.literal('Instructor-adjustable training heuristic').optional(),
});
export type ProbeSession = z.infer<typeof ProbeSessionSchema>;
