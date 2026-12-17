// Core enums shared across the entire system
import { z } from 'zod';

// ─── Roles ──────────────────────────────────────────────────────────────────
export const UserRoleSchema = z.enum(['ADMIN', 'INSTRUCTOR', 'TRAINEE', 'OBSERVER']);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const PlayerRoleSchema = z.enum([
  'HQ_COMMANDER',
  'LAND_COMMANDER',
  'AIR_CONTROLLER',
  'MARITIME_OFFICER',
  'CYBER_EW_SPECIALIST',
  'WHITE_CELL_DIRECTOR',
  'OBSERVER',
]);
export type PlayerRole = z.infer<typeof PlayerRoleSchema>;

// ─── Simulation Speed ────────────────────────────────────────────────────────
export const SimSpeedSchema = z.enum(['0.5', '1', '2', '4', '8']);
export type SimSpeed = z.infer<typeof SimSpeedSchema>;

// ─── Simulation Status ───────────────────────────────────────────────────────
export const SimStatusSchema = z.enum([
  'IDLE',
  'RUNNING',
  'PAUSED',
  'STOPPED',
  'COMPLETED',
  'REPLAYING',
]);
export type SimStatus = z.infer<typeof SimStatusSchema>;

// ─── Terrain ─────────────────────────────────────────────────────────────────
export const TerrainTypeSchema = z.enum([
  'OPEN',
  'FOREST',
  'HILLS',
  'URBAN',
  'WATER',
  'ROAD',
]);
export type TerrainType = z.infer<typeof TerrainTypeSchema>;

// ─── Entity Side ─────────────────────────────────────────────────────────────
export const EntitySideSchema = z.enum(['BLUE', 'RED', 'NEUTRAL']);
export type EntitySide = z.infer<typeof EntitySideSchema>;

// ─── Entity Type ─────────────────────────────────────────────────────────────
export const EntityTypeSchema = z.enum([
  // Blue
  'PLATOON',
  'COMPANY',
  'HQ',
  'RELAY',
  'ISR_DRONE',
  'CAS_ASSET',
  'HELICOPTER',
  'EW_TEAM',
  'CYBER_DEFENCE',
  // Red
  'MANEUVER_UNIT',
  'AMBUSH_UNIT',
  'DEFENSIVE_UNIT',
  'EW_ASSET',
  'CYBER_NODE',
  'ISR_DECEPTION',
]);
export type EntityType = z.infer<typeof EntityTypeSchema>;

// ─── Red Behaviors ───────────────────────────────────────────────────────────
export const RedBehaviorSchema = z.enum([
  'ADVANCE',
  'DEFEND',
  'AMBUSH',
  'WITHDRAW',
  'REACTIVE',
]);
export type RedBehavior = z.infer<typeof RedBehaviorSchema>;

// ─── PACE ────────────────────────────────────────────────────────────────────
export const PaceTierSchema = z.enum(['PRIMARY', 'ALTERNATE', 'CONTINGENCY', 'EMERGENCY']);
export type PaceTier = z.infer<typeof PaceTierSchema>;

// ─── Net Status ──────────────────────────────────────────────────────────────
export const NetStatusSchema = z.enum(['UP', 'DEGRADED', 'DOWN', 'UNKNOWN']);
export type NetStatus = z.infer<typeof NetStatusSchema>;

// ─── EMCON ───────────────────────────────────────────────────────────────────
export const EmconStateSchema = z.enum(['ACTIVE', 'REDUCED', 'SILENT']);
export type EmconState = z.infer<typeof EmconStateSchema>;

// ─── Message Types ───────────────────────────────────────────────────────────
export const MessageTypeSchema = z.enum([
  'SITREP',
  'CONTACT',
  'SALUTE',
  'ORDER',
  'REQUEST',
  'ACK',
  'WARNING',
  'ISR_FEED',
  'CAS_REQUEST',
  'RECON_REQUEST',
  'PACE_SWITCH',
  'EMERGENCY',
]);
export type MessageType = z.infer<typeof MessageTypeSchema>;

// ─── Degradation Types ───────────────────────────────────────────────────────
export const DegradationTypeSchema = z.enum([
  'DELAY',
  'DROPOUT',
  'CORRUPTION',
  'SPOOFING',
  'GPS_DENIAL',
  'STALENESS',
  'CONTRADICTION',
]);
export type DegradationType = z.infer<typeof DegradationTypeSchema>;

// ─── Message Status ──────────────────────────────────────────────────────────
export const MessageStatusSchema = z.enum([
  'IN_TRANSIT',
  'DELIVERED',
  'DROPPED',
  'CORRUPTED',
  'SPOOFED',
  'DELAYED',
  'EXPIRED',
]);
export type MessageStatus = z.infer<typeof MessageStatusSchema>;

// ─── Comm Node Type ──────────────────────────────────────────────────────────
export const CommNodeTypeSchema = z.enum([
  'UNIT',
  'HQ',
  'AIR_CELL',
  'EW_CELL',
  'CYBER_CELL',
  'RELAY',
]);
export type CommNodeType = z.infer<typeof CommNodeTypeSchema>;

// ─── Source Reliability ──────────────────────────────────────────────────────
// NATO AI/IIR Source reliability A-F, Information credibility 1-6
export const SourceReliabilitySchema = z.enum(['A', 'B', 'C', 'D', 'E', 'F']);
export type SourceReliability = z.infer<typeof SourceReliabilitySchema>;

export const InfoCredibilitySchema = z.enum(['1', '2', '3', '4', '5', '6']);
export type InfoCredibility = z.infer<typeof InfoCredibilitySchema>;

// ─── Decision Actions ────────────────────────────────────────────────────────
export const DecisionActionSchema = z.enum([
  'MOVE',
  'HOLD',
  'ENGAGE',
  'WITHDRAW',
  'RECON',
  'REQUEST_ISR',
  'REQUEST_CAS',
  'CHANGE_NET',
  'CHANGE_PACE',
  'SET_EMCON',
  'SEND_REPORT',
  'RELAY',
  'CONFIRM_TRACK',
  'DISMISS_TRACK',
  'DELEGATE',
  'ACT_ON_COMMANDERS_INTENT',
]);
export type DecisionAction = z.infer<typeof DecisionActionSchema>;

// ─── Rationale Tags ──────────────────────────────────────────────────────────
export const RationaleTagSchema = z.enum([
  'INTENT_DRIVEN',
  'TIME_PRESSURE',
  'STALE_INFORMATION',
  'CONFLICTING_REPORTS',
  'LOW_CONFIDENCE',
  'RISK_AVERSE',
  'MISSION_PRIORITY',
  'PROTECT_FORCE',
  'COMMUNICATION_LOSS',
  'ACTING_ON_LAST_KNOWN_INFO',
]);
export type RationaleTag = z.infer<typeof RationaleTagSchema>;

// ─── Difficulty Preset ───────────────────────────────────────────────────────
export const DifficultyPresetSchema = z.enum(['BASELINE', 'CONTESTED', 'DENIED']);
export type DifficultyPreset = z.infer<typeof DifficultyPresetSchema>;

// ─── Outage Hypothesis ───────────────────────────────────────────────────────
export const OutageHypothesisSchema = z.enum([
  'EQUIPMENT',
  'TERRAIN',
  'JAMMING',
  'CYBER',
  'UNKNOWN',
]);
export type OutageHypothesis = z.infer<typeof OutageHypothesisSchema>;

// ─── Inject Types ────────────────────────────────────────────────────────────
export const InjectTypeSchema = z.enum([
  'COMM_FAILURE',
  'JAM',
  'CYBER',
  'SPOOF',
  'CONTACT',
  'WEATHER',
  'ISR_CONFLICT',
  'PACE_FAILURE',
  'CONTRADICTION',
  'JAM_BURST',
  'CYBER_COMPROMISE',
  'GPS_DENIAL',
  'RETRACTION',
  'FALSE_ISR',
]);
export type InjectType = z.infer<typeof InjectTypeSchema>;

// ─── Cyber Effects ───────────────────────────────────────────────────────────
export const CyberEffectSchema = z.enum([
  'NET_DOS',
  'NODE_COMPROMISE',
  'MESSAGE_DELAY',
  'MESSAGE_TAMPERING',
  'SPOOF_INJECTION',
  'ISR_DATA_POISONING',
]);
export type CyberEffect = z.infer<typeof CyberEffectSchema>;

// ─── Process/Outcome Assessment ──────────────────────────────────────────────
export const ProcessOutcomeSchema = z.enum([
  'GOOD_PROCESS_GOOD_OUTCOME',
  'GOOD_PROCESS_BAD_OUTCOME',
  'BAD_PROCESS_GOOD_OUTCOME',
  'BAD_PROCESS_BAD_OUTCOME',
]);
export type ProcessOutcome = z.infer<typeof ProcessOutcomeSchema>;

// ─── Alert Types ─────────────────────────────────────────────────────────────
export const AlertTypeSchema = z.enum([
  'IDLE_TRAINEE',
  'STALE_INFO_DECISION',
  'KNOWN_SPOOF_DECISION',
  'FRATRICIDE_RISK',
  'HIGH_BELIEF_DIVERGENCE',
  'COMMUNICATION_FAILURE',
  'PACE_NOT_USED',
  'REPEATED_LOW_CONFIDENCE',
]);
export type AlertType = z.infer<typeof AlertTypeSchema>;

// ─── Sim Event Types ─────────────────────────────────────────────────────────
export const SimEventTypeSchema = z.enum([
  'SIMULATION_STARTED',
  'SIMULATION_PAUSED',
  'SIMULATION_RESUMED',
  'SIMULATION_STOPPED',
  'SIMULATION_COMPLETED',
  'ENTITY_MOVED',
  'ENTITY_CREATED',
  'ENTITY_DESTROYED',
  'CONTACT_DETECTED',
  'CONTACT_LOST',
  'MESSAGE_CREATED',
  'MESSAGE_DELAYED',
  'MESSAGE_DROPPED',
  'MESSAGE_CORRUPTED',
  'MESSAGE_SPOOFED',
  'MESSAGE_DELIVERED',
  'MESSAGE_EXPIRED',
  'NET_DEGRADED',
  'NET_RESTORED',
  'PACE_SWITCHED',
  'EMCON_CHANGED',
  'EMCON_VIOLATION',
  'ORDER_ISSUED',
  'ORDER_RECEIVED',
  'ORDER_LOST',
  'DECISION_RECORDED',
  'DIAGNOSIS_STARTED',
  'DIAGNOSIS_COMPLETED',
  'FREEZE_PROBE_STARTED',
  'FREEZE_PROBE_ANSWERED',
  'FREEZE_PROBE_COMPLETED',
  'INJECT_TRIGGERED',
  'EW_EFFECT_APPLIED',
  'CYBER_EFFECT_APPLIED',
  'BELIEF_UPDATED',
  'SNAPSHOT_TAKEN',
  'OBJECTIVE_COMPLETED',
  'OBJECTIVE_FAILED',
  'ADAPTATION_PROPOSED',
  'ADAPTATION_APPROVED',
  'ADAPTATION_REJECTED',
  'ADAPTATION_APPLIED',
  'ADAPTATION_FROZEN',
  'ADAPTATION_RESET',
]);
export type SimEventType = z.infer<typeof SimEventTypeSchema>;

// ─── Grid Position ───────────────────────────────────────────────────────────
export const GridPositionSchema = z.object({
  x: z.number().int().min(0),
  y: z.number().int().min(0),
});
export type GridPosition = z.infer<typeof GridPositionSchema>;
