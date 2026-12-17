import type { DegradationProfile } from '@ps26248/schema';

// ─── Difficulty Presets ───────────────────────────────────────────────────────
export const DIFFICULTY_PRESETS: Record<string, DegradationProfile> = {
  BASELINE: {
    delay: { type: 'fixed', fixedMs: 500 },
    dropout: { type: 'random', lossRate: 0.02 },
    corruption: {
      enabled: false,
      positionOffsetMax: 0,
      strengthErrorMax: 0,
      wrongIdProbability: 0,
      wrongTimestampMax: 0,
      partialMessageProbability: 0,
    },
    spoofing: {
      enabled: false,
      fakeSourcProbability: 0,
      impersonationProbability: 0,
      fakePositionProbability: 0,
    },
    gpsDenialEnabled: false,
    gpsDriftRatePerTick: 0,
    contradictionRate: 0.05,
    jammingLevel: 0,
    cyberCompromised: false,
  },
  CONTESTED: {
    delay: { type: 'log-normal', meanMs: 3000, sigmaMs: 1500 },
    dropout: { type: 'gilbert-elliott', lossRate: 0.12, p_gb: 0.1, p_bg: 0.4, badLossRate: 0.6 },
    corruption: {
      enabled: true,
      positionOffsetMax: 2,
      strengthErrorMax: 20,
      wrongIdProbability: 0.08,
      wrongTimestampMax: 300,
      partialMessageProbability: 0.05,
    },
    spoofing: {
      enabled: true,
      fakeSourcProbability: 0.05,
      impersonationProbability: 0.02,
      fakePositionProbability: 0.03,
    },
    gpsDenialEnabled: false,
    gpsDriftRatePerTick: 0,
    contradictionRate: 0.15,
    jammingLevel: 0.3,
    cyberCompromised: false,
  },
  DENIED: {
    delay: { type: 'log-normal', meanMs: 8000, sigmaMs: 5000 },
    dropout: { type: 'burst', lossRate: 0.35, burstLength: 5 },
    corruption: {
      enabled: true,
      positionOffsetMax: 4,
      strengthErrorMax: 40,
      wrongIdProbability: 0.2,
      wrongTimestampMax: 900,
      partialMessageProbability: 0.15,
    },
    spoofing: {
      enabled: true,
      fakeSourcProbability: 0.1,
      impersonationProbability: 0.05,
      fakePositionProbability: 0.08,
    },
    gpsDenialEnabled: true,
    gpsDriftRatePerTick: 0.05,
    contradictionRate: 0.3,
    jammingLevel: 0.7,
    cyberCompromised: true,
  },
};

// ─── Terrain Modifiers ────────────────────────────────────────────────────────
export const TERRAIN_CONFIG = {
  OPEN:   { concealmentMod: 0.1, movementMod: 1.0, commMod: 1.0, detectionMod: 1.2 },
  FOREST: { concealmentMod: 0.7, movementMod: 0.6, commMod: 0.6, detectionMod: 0.5 },
  HILLS:  { concealmentMod: 0.4, movementMod: 0.7, commMod: 0.8, detectionMod: 0.9 },
  URBAN:  { concealmentMod: 0.6, movementMod: 0.5, commMod: 0.7, detectionMod: 0.6 },
  WATER:  { concealmentMod: 0.0, movementMod: 0.1, commMod: 1.1, detectionMod: 1.0 },
  ROAD:   { concealmentMod: 0.05, movementMod: 1.5, commMod: 1.0, detectionMod: 1.1 },
} as const;

// ─── Sim Constants ────────────────────────────────────────────────────────────
export const SIM_TICK_INTERVAL_MS = 1000; // 1 Hz base
export const SIM_GRID_WIDTH = 60;
export const SIM_GRID_HEIGHT = 40;
export const SIM_MAX_TRAINEES = 12;

// ─── Staleness Thresholds ─────────────────────────────────────────────────────
export const STALENESS_THRESHOLDS = {
  FRESH_SECS: 60,
  DEGRADING_SECS: 300,
  STALE_SECS: 600,
  VERY_STALE_SECS: 1800,
} as const;

// ─── Detection Base Probabilities ─────────────────────────────────────────────
export const DETECTION_BASE_PROB = {
  VISUAL: 0.6,
  RADAR: 0.8,
  SIGINT: 0.5,
  ISR: 0.75,
  ACOUSTIC: 0.4,
} as const;

// ─── EMCON Transmission Multipliers ──────────────────────────────────────────
export const EMCON_DETECTION_MULT = {
  ACTIVE: 1.0,
  REDUCED: 0.5,
  SILENT: 0.05,
} as const;

// ─── App Config ───────────────────────────────────────────────────────────────
export const APP_CONFIG = {
  APP_NAME: 'DecisionTrainer',
  APP_FULL_NAME: 'Immersive Multi-Domain Decision-Making Trainer',
  ORG: 'Ministry of Defence / Defence Services Staff College',
  PS_NUMBER: 'PS 26248',
  VERSION: '1.15.0',
  RELEASE_BUILD_ID: 'ps26248-1.15.0-20261208',
  RELEASE_DATE: '2026-12-08',
  SCHEMA_VERSION: 8,
  AI_ENABLED_DEFAULT: false,
  MAX_REPLAY_SPEED: 8,
  DEFAULT_PROBE_DURATION_SECS: 120,
  DECISION_CAPTURE_TARGET_SECS: 5,
  EXPORT_FORMATS: ['PDF', 'JSON', 'CSV'] as const,
} as const;

export type AppConfig = typeof APP_CONFIG;
