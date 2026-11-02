import { z } from 'zod';
import {
  UserRoleSchema,
  SimSpeedSchema,
  InjectTypeSchema,
  DecisionActionSchema,
  RationaleTagSchema,
  PaceTierSchema,
  EmconStateSchema,
  OutageHypothesisSchema,
} from './enums.js';

// ─── API Payloads ─────────────────────────────────────────────────────────────

// Auth
export const LoginRequestSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const RegisterRequestSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  displayName: z.string().min(1).max(100),
  role: UserRoleSchema.optional().default('TRAINEE'),
  inviteCode: z.string().optional(),
});
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;

// Room
export const CreateRoomRequestSchema = z.object({
  name: z.string().min(1).max(200),
  scenarioId: z.string().uuid(),
  seed: z.string().optional(),
  maxTrainees: z.number().int().positive().max(12).optional().default(12),
  settings: z.object({
    allowObservers: z.boolean().optional().default(true),
    aiEnabled: z.boolean().optional().default(false),
  }).optional(),
});
export type CreateRoomRequest = z.infer<typeof CreateRoomRequestSchema>;

export const JoinRoomRequestSchema = z.object({
  joinCode: z.string().length(6),
  entityId: z.string().optional(),
});
export type JoinRoomRequest = z.infer<typeof JoinRoomRequestSchema>;

// Sim control
export const SimControlSchema = z.object({
  action: z.enum(['START', 'PAUSE', 'RESUME', 'STOP', 'SNAPSHOT', 'SET_SPEED', 'RESTART']),
  speed: SimSpeedSchema.optional(),
  snapshotLabel: z.string().optional(),
});
export type SimControl = z.infer<typeof SimControlSchema>;

// Inject
export const TriggerInjectSchema = z.object({
  type: InjectTypeSchema,
  label: z.string(),
  targetEntityId: z.string().optional(),
  targetLinkId: z.string().optional(),
  targetPlayerId: z.string().optional(),
  parameters: z.record(z.unknown()).default({}),
});
export type TriggerInject = z.infer<typeof TriggerInjectSchema>;

// Decision
export const RecordDecisionSchema = z.object({
  action: DecisionActionSchema,
  rationaleTags: z.array(RationaleTagSchema).min(1),
  rationaleText: z.string().max(1000).optional(),
  confidence: z.number().min(0).max(1),
  targetEntityId: z.string().optional(),
  targetPosition: z.object({ x: z.number().int(), y: z.number().int() }).optional(),
  parameters: z.record(z.unknown()).optional(),
});
export type RecordDecision = z.infer<typeof RecordDecisionSchema>;

// Message / Comms
export const SendMessageSchema = z.object({
  type: z.enum([
    'SITREP', 'CONTACT', 'SALUTE', 'REQUEST', 'ACK', 'WARNING',
    'CAS_REQUEST', 'RECON_REQUEST', 'PACE_SWITCH', 'EMERGENCY',
  ]),
  recipientId: z.string(),
  content: z.record(z.unknown()),
  sourceReliability: z.enum(['A', 'B', 'C', 'D', 'E', 'F']).optional().default('B'),
  informationCredibility: z.enum(['1', '2', '3', '4', '5', '6']).optional().default('2'),
});
export type SendMessage = z.infer<typeof SendMessageSchema>;

// PACE
export const SwitchPaceSchema = z.object({
  tier: PaceTierSchema,
  reason: z.string().max(500).optional(),
});
export type SwitchPace = z.infer<typeof SwitchPaceSchema>;

// EMCON
export const SetEmconSchema = z.object({
  state: EmconStateSchema,
  reason: z.string().max(500).optional(),
});
export type SetEmcon = z.infer<typeof SetEmconSchema>;

// Diagnosis
export const StartDiagnosisSchema = z.object({
  linkId: z.string(),
  initialHypothesis: OutageHypothesisSchema,
  confidence: z.number().min(0).max(1),
});
export type StartDiagnosis = z.infer<typeof StartDiagnosisSchema>;

export const PerformDiagnosisTestSchema = z.object({
  diagnosisId: z.string().uuid(),
  testType: z.enum(['ALTERNATE_NET', 'RELAY_CHECK', 'FREQ_CHANGE', 'EMERGENCY_COMMS', 'VISUAL']),
});
export type PerformDiagnosisTest = z.infer<typeof PerformDiagnosisTestSchema>;

export const CompleteDiagnosisSchema = z.object({
  diagnosisId: z.string().uuid(),
  finalHypothesis: OutageHypothesisSchema,
  confidence: z.number().min(0).max(1),
});
export type CompleteDiagnosis = z.infer<typeof CompleteDiagnosisSchema>;

// Probe answer
export const SubmitProbeAnswerSchema = z.object({
  sessionId: z.string().uuid(),
  questionId: z.string(),
  answerText: z.string().max(500),
  answerPosition: z.object({ x: z.number().int(), y: z.number().int() }).optional(),
  confidence: z.number().min(0).max(1),
});
export type SubmitProbeAnswer = z.infer<typeof SubmitProbeAnswerSchema>;

// ─── Socket.io Payloads ───────────────────────────────────────────────────────

// Server → Client
export const SocketServerPayloadSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('BELIEF_STATE_UPDATE'),
    playerId: z.string(),
    beliefs: z.array(z.unknown()),
    messages: z.array(z.unknown()),
    commStatus: z.record(z.string(), z.string()),
    tick: z.number().int(),
  }),
  z.object({
    type: z.literal('MESSAGE_RECEIVED'),
    message: z.unknown(),
    tick: z.number().int(),
  }),
  z.object({
    type: z.literal('TICK_UPDATE'),
    tick: z.number().int(),
    status: z.string(),
    speed: SimSpeedSchema,
  }),
  z.object({
    type: z.literal('FREEZE_PROBE_START'),
    session: z.unknown(),
    tick: z.number().int(),
  }),
  z.object({
    type: z.literal('INJECT_EFFECT'),
    effect: z.unknown(),
    visibleToPlayer: z.boolean(),
    tick: z.number().int(),
  }),
  z.object({
    type: z.literal('ALERT'),
    alert: z.unknown(),
  }),
  z.object({
    type: z.literal('ROOM_UPDATE'),
    room: z.unknown(),
  }),
  z.object({
    type: z.literal('PLAYER_JOINED'),
    player: z.unknown(),
  }),
  z.object({
    type: z.literal('PLAYER_LEFT'),
    playerId: z.string(),
  }),
  z.object({
    type: z.literal('ERROR'),
    code: z.string(),
    message: z.string(),
  }),
]);
export type SocketServerPayload = z.infer<typeof SocketServerPayloadSchema>;

// Client → Server
export const SocketClientPayloadSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('JOIN_ROOM'), roomId: z.string(), entityId: z.string().optional() }),
  z.object({ type: z.literal('LEAVE_ROOM'), roomId: z.string() }),
  z.object({ type: z.literal('SEND_MESSAGE'), roomId: z.string(), message: z.unknown() }),
  z.object({ type: z.literal('RECORD_DECISION'), roomId: z.string(), decision: z.unknown() }),
  z.object({ type: z.literal('SWITCH_PACE'), roomId: z.string(), tier: PaceTierSchema }),
  z.object({ type: z.literal('SET_EMCON'), roomId: z.string(), state: EmconStateSchema }),
  z.object({ type: z.literal('SUBMIT_PROBE_ANSWER'), roomId: z.string(), answer: z.unknown() }),
  z.object({ type: z.literal('START_DIAGNOSIS'), roomId: z.string(), data: z.unknown() }),
  z.object({ type: z.literal('SIM_CONTROL'), roomId: z.string(), control: z.unknown() }),
  z.object({ type: z.literal('TRIGGER_INJECT'), roomId: z.string(), inject: z.unknown() }),
  z.object({ type: z.literal('PING'), timestamp: z.number() }),
]);
export type SocketClientPayload = z.infer<typeof SocketClientPayloadSchema>;

// ─── Export schemas ────────────────────────────────────────────────────────────
export const ExportRequestSchema = z.object({
  roomId: z.string().uuid(),
  format: z.enum(['PDF', 'JSON', 'CSV']),
  scope: z.enum(['INDIVIDUAL', 'TEAM', 'FULL']),
  playerId: z.string().uuid().optional(),
});
export type ExportRequest = z.infer<typeof ExportRequestSchema>;
