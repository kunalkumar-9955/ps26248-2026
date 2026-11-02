import { z } from 'zod';
import {
  UserRoleSchema,
  EntitySideSchema,
  EntityTypeSchema,
  TerrainTypeSchema,
  PaceTierSchema,
  NetStatusSchema,
  EmconStateSchema,
  CommNodeTypeSchema,
  GridPositionSchema,
  RedBehaviorSchema,
  DifficultyPresetSchema,
  InjectTypeSchema,
} from './enums.js';

// ─── User ─────────────────────────────────────────────────────────────────────
export const UserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  displayName: z.string().min(1).max(100),
  role: UserRoleSchema,
  organizationId: z.string().uuid().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  lastLoginAt: z.string().datetime().optional(),
  isActive: z.boolean().default(true),
});
export type User = z.infer<typeof UserSchema>;

// ─── Organization ─────────────────────────────────────────────────────────────
export const OrganizationSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(200),
  createdAt: z.string().datetime(),
});
export type Organization = z.infer<typeof OrganizationSchema>;

// ─── Degradation Profile ─────────────────────────────────────────────────────
export const DelayConfigSchema = z.object({
  type: z.enum(['fixed', 'uniform', 'log-normal', 'queue']),
  fixedMs: z.number().int().nonnegative().optional(),
  minMs: z.number().int().nonnegative().optional(),
  maxMs: z.number().int().nonnegative().optional(),
  meanMs: z.number().nonnegative().optional(),
  sigmaMs: z.number().nonnegative().optional(),
});
export type DelayConfig = z.infer<typeof DelayConfigSchema>;

export const DropoutConfigSchema = z.object({
  type: z.enum(['random', 'burst', 'gilbert-elliott']),
  lossRate: z.number().min(0).max(1),
  burstLength: z.number().int().positive().optional(),
  // Gilbert-Elliott: good/bad state transitions
  p_gb: z.number().min(0).max(1).optional(), // good->bad transition
  p_bg: z.number().min(0).max(1).optional(), // bad->good transition
  badLossRate: z.number().min(0).max(1).optional(),
});
export type DropoutConfig = z.infer<typeof DropoutConfigSchema>;

export const CorruptionConfigSchema = z.object({
  enabled: z.boolean(),
  positionOffsetMax: z.number().int().nonnegative().default(2),
  strengthErrorMax: z.number().int().nonnegative().default(30),
  wrongIdProbability: z.number().min(0).max(1).default(0.1),
  wrongTimestampMax: z.number().int().nonnegative().default(600),
  partialMessageProbability: z.number().min(0).max(1).default(0.05),
});
export type CorruptionConfig = z.infer<typeof CorruptionConfigSchema>;

export const SpoofingConfigSchema = z.object({
  enabled: z.boolean(),
  fakeSourcProbability: z.number().min(0).max(1).default(0.05),
  impersonationProbability: z.number().min(0).max(1).default(0.02),
  fakePositionProbability: z.number().min(0).max(1).default(0.03),
});
export type SpoofingConfig = z.infer<typeof SpoofingConfigSchema>;

export const DegradationProfileSchema = z.object({
  delay: DelayConfigSchema,
  dropout: DropoutConfigSchema,
  corruption: CorruptionConfigSchema,
  spoofing: SpoofingConfigSchema,
  gpsDenialEnabled: z.boolean().default(false),
  gpsDriftRatePerTick: z.number().nonnegative().default(0),
  contradictionRate: z.number().min(0).max(1).default(0),
  jammingLevel: z.number().min(0).max(1).default(0),
  cyberCompromised: z.boolean().default(false),
});
export type DegradationProfile = z.infer<typeof DegradationProfileSchema>;

// ─── Comm Link ────────────────────────────────────────────────────────────────
export const CommLinkSchema = z.object({
  id: z.string(),
  fromNodeId: z.string(),
  toNodeId: z.string(),
  paceTier: PaceTierSchema,
  bandwidthKbps: z.number().positive(),
  latencyMs: z.number().nonnegative(),
  reliability: z.number().min(0).max(1),
  jammingLevel: z.number().min(0).max(1).default(0),
  cyberCompromised: z.boolean().default(false),
  terrainMasking: z.number().min(0).max(1).default(0),
  status: NetStatusSchema,
  degradation: DegradationProfileSchema,
});
export type CommLink = z.infer<typeof CommLinkSchema>;

// ─── Comm Node ────────────────────────────────────────────────────────────────
export const CommNodeSchema = z.object({
  id: z.string(),
  type: CommNodeTypeSchema,
  entityId: z.string().optional(),
  position: GridPositionSchema,
  activePace: PaceTierSchema,
  emcon: EmconStateSchema,
  availablePace: z.array(PaceTierSchema),
});
export type CommNode = z.infer<typeof CommNodeSchema>;

// ─── Sensor ───────────────────────────────────────────────────────────────────
export const SensorSchema = z.object({
  id: z.string(),
  type: z.enum(['VISUAL', 'RADAR', 'SIGINT', 'ISR', 'ACOUSTIC']),
  rangeGridUnits: z.number().positive(),
  accuracyPct: z.number().min(0).max(1),
  affectedByJamming: z.boolean().default(false),
  affectedByEMCON: z.boolean().default(true),
});
export type Sensor = z.infer<typeof SensorSchema>;

// ─── Entity ───────────────────────────────────────────────────────────────────
export const EntitySchema = z.object({
  id: z.string(),
  type: EntityTypeSchema,
  side: EntitySideSchema,
  position: GridPositionSchema,
  positionUncertainty: GridPositionSchema.optional(),
  strength: z.number().int().min(0).max(100),
  isAlive: z.boolean().default(true),
  concealment: z.number().min(0).max(1).default(0),
  sensors: z.array(SensorSchema),
  behavior: RedBehaviorSchema.optional(),
  commNodeId: z.string().optional(),
  displayName: z.string(),
  assignedPlayerId: z.string().optional(),
});
export type Entity = z.infer<typeof EntitySchema>;

// ─── Terrain Cell ─────────────────────────────────────────────────────────────
export const TerrainCellSchema = z.object({
  x: z.number().int().min(0),
  y: z.number().int().min(0),
  type: TerrainTypeSchema,
  concealmentMod: z.number().min(0).max(1),
  movementMod: z.number().positive(),
  commMod: z.number().min(0).max(2),
  detectionMod: z.number().min(0).max(2),
});
export type TerrainCell = z.infer<typeof TerrainCellSchema>;

// ─── Objective ────────────────────────────────────────────────────────────────
export const ObjectiveSchema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string(),
  position: GridPositionSchema,
  radiusGridUnits: z.number().positive(),
  side: EntitySideSchema,
  requiredEntityType: EntityTypeSchema.optional(),
  completed: z.boolean().default(false),
  completedAt: z.number().int().nonnegative().optional(), // sim tick
  failed: z.boolean().default(false),
});
export type Objective = z.infer<typeof ObjectiveSchema>;

// ─── Scenario Map ─────────────────────────────────────────────────────────────
export const ScenarioMapSchema = z.object({
  width: z.number().int().positive().default(60),
  height: z.number().int().positive().default(40),
  terrain: z.array(TerrainCellSchema),
  label: z.string().optional(),
});
export type ScenarioMap = z.infer<typeof ScenarioMapSchema>;

// ─── Timed Inject ─────────────────────────────────────────────────────────────
export const TimedInjectSchema = z.object({
  id: z.string(),
  type: InjectTypeSchema,
  triggerTick: z.number().int().nonnegative(),
  label: z.string(),
  description: z.string(),
  targetEntityId: z.string().optional(),
  targetLinkId: z.string().optional(),
  targetPlayerId: z.string().optional(),
  parameters: z.record(z.unknown()),
  triggered: z.boolean().default(false),
});
export type TimedInject = z.infer<typeof TimedInjectSchema>;

// ─── Probe Question ───────────────────────────────────────────────────────────
export const ProbeQuestionSchema = z.object({
  id: z.string(),
  text: z.string(),
  type: z.enum(['POSITION', 'STATUS', 'COMMS', 'ORDER', 'THREAT', 'FREE_TEXT']),
  entityId: z.string().optional(),
  correctAnswerFromGroundTruth: z.boolean().default(true),
});
export type ProbeQuestion = z.infer<typeof ProbeQuestionSchema>;

export const ProbeScheduleSchema = z.object({
  id: z.string(),
  triggerTick: z.number().int().nonnegative(),
  pauseType: z.enum(['INDIVIDUAL', 'TEAM', 'NONE']),
  targetPlayerIds: z.array(z.string()).optional(),
  durationSeconds: z.number().int().positive().default(120),
  questions: z.array(ProbeQuestionSchema),
  label: z.string(),
});
export type ProbeSchedule = z.infer<typeof ProbeScheduleSchema>;

// ─── Scoring Rubric ───────────────────────────────────────────────────────────
export const ScoringRubricSchema = z.object({
  processWeights: z.object({
    decisionLatency: z.number().min(0).max(1),
    informationAge: z.number().min(0).max(1),
    paceUsage: z.number().min(0).max(1),
    emconDiscipline: z.number().min(0).max(1),
    diagnosisAccuracy: z.number().min(0).max(1),
    coordination: z.number().min(0).max(1),
    situationAwareness: z.number().min(0).max(1),
    commandersIntentAlignment: z.number().min(0).max(1),
    sourceVerification: z.number().min(0).max(1),
    contradictionHandling: z.number().min(0).max(1),
  }),
  outcomeWeights: z.object({
    missionObjectives: z.number().min(0).max(1),
    time: z.number().min(0).max(1),
    casualties: z.number().min(0).max(1),
    fratricide: z.number().min(0).max(1),
    assetLoss: z.number().min(0).max(1),
  }),
  note: z.string().default('Instructor-adjustable training heuristic'),
});
export type ScoringRubric = z.infer<typeof ScoringRubricSchema>;

// ─── Scenario ─────────────────────────────────────────────────────────────────
export const ScenarioSchema = z.object({
  id: z.string().uuid(),
  version: z.number().int().positive().default(1),
  name: z.string().min(1).max(200),
  description: z.string(),
  commandersIntent: z.string(),
  difficultyPreset: DifficultyPresetSchema,
  map: ScenarioMapSchema,
  entities: z.array(EntitySchema),
  commNodes: z.array(CommNodeSchema),
  commLinks: z.array(CommLinkSchema),
  objectives: z.array(ObjectiveSchema),
  injects: z.array(TimedInjectSchema),
  probeSchedule: z.array(ProbeScheduleSchema),
  scoringRubric: ScoringRubricSchema,
  degradationProfile: DegradationProfileSchema,
  maxDurationTicks: z.number().int().positive().default(3600),
  createdBy: z.string().uuid(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  isBuiltIn: z.boolean().default(false),
  tags: z.array(z.string()).default([]),
});
export type Scenario = z.infer<typeof ScenarioSchema>;
