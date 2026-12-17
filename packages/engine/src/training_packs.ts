import type {
  Scenario,
  TrainingExercise,
  Curriculum,
  PlayerRole,
  RoleBriefing,
  LearningObjectiveSpec,
  DifficultyPreset,
} from '@ps26248/schema';
import { DIFFICULTY_PRESETS } from '@ps26248/config';
import { generateDefaultTerrain } from './terrain.js';
import {
  applyHindiPackRoleBriefings,
  DEFAULT_CURRICULUM_HI_TRANSLATIONS,
} from './training_packs_i18n.js';

const PACK_CREATED_AT = '2026-12-08T00:00:00.000Z';
const PACK_AUTHOR_ID = 'usr-white-cell';
const PACK_SCENARIO_AUTHOR_UUID = '00000000-0000-0000-0000-000000000001';

export interface BuiltInScenarioPack {
  scenario: Scenario;
  exercise: TrainingExercise;
}

const DEFAULT_PACK_RUBRIC = {
  processWeights: {
    decisionLatency: 0.12,
    informationAge: 0.1,
    paceUsage: 0.12,
    emconDiscipline: 0.06,
    diagnosisAccuracy: 0.15,
    coordination: 0.1,
    situationAwareness: 0.15,
    commandersIntentAlignment: 0.08,
    sourceVerification: 0.06,
    contradictionHandling: 0.06,
  },
  outcomeWeights: {
    missionObjectives: 0.4,
    time: 0.2,
    casualties: 0.2,
    fratricide: 0.1,
    assetLoss: 0.1,
  },
  note: 'Instructor-adjustable training heuristic' as const,
};

const ROLE_CALLSIGNS: Record<PlayerRole, string> = {
  HQ_COMMANDER: 'TRIDENT-MAIN',
  LAND_COMMANDER: 'BRAVO-LEAD',
  AIR_CONTROLLER: 'EAGLE-EYE',
  MARITIME_OFFICER: 'TRITON-ACT',
  CYBER_EW_SPECIALIST: 'SPECTRE-EW',
  WHITE_CELL_DIRECTOR: 'OVERLORD-CTRL',
  OBSERVER: 'OBSERVER-DS',
};

function buildRoleBriefings(params: {
  exerciseTitle: string;
  purpose: string;
  background: string;
  situation: string;
  commsProcedures: string;
  roles: PlayerRole[];
  roleSpecificInfo: Partial<Record<PlayerRole, { authorizedSituation: string; responsibilities: string[]; initialInfo: string[] }>>;
}): Record<string, RoleBriefing> {
  const briefings: Record<string, RoleBriefing> = {};

  for (const role of params.roles) {
    const custom = params.roleSpecificInfo[role];
    briefings[role] = {
      role,
      callsign: ROLE_CALLSIGNS[role] || role,
      exercisePurpose: params.purpose,
      fictionalBackground: params.background,
      authorizedSituation: custom?.authorizedSituation || params.situation,
      commsProcedures: params.commsProcedures,
      exerciseRules:
        'All decisions must include written command rationale and confidence estimates. Ground truth is withheld for training realism; verify conflicting reports before irreversible commitments.',
      interfaceInstructions:
        'Monitor belief tracks and staleness timestamps on the Tactical Map; use Comms Net PACE dropdown to switch transmission tiers; record outages in Diagnosis Panel; respond promptly to SAGAT pause probes.',
      reportingResponsibilities: custom?.responsibilities || [
        'Transmit clear sitreps indicating track age and reliability',
        'Report primary communication anomalies or suspected EW/cyber disruption',
        'Document rationale on every operational decision',
      ],
      initialInformationAvailable: custom?.initialInfo || [
        'Verified starting positions of own assigned sub-units',
        'Baseline PACE communication matrix and initial channel latency telemetry',
      ],
    };
  }

  // Always include structured OBSERVER briefing if observer inspects lobby/exercise
  briefings['OBSERVER'] = {
    role: 'OBSERVER',
    callsign: ROLE_CALLSIGNS['OBSERVER'],
    exercisePurpose: params.purpose,
    fictionalBackground: params.background,
    authorizedSituation: 'Evaluator Observer view: authorized to inspect exercise metadata, timing, and AAR summaries without accessing private trainee radio streams or instructor ground-truth keys.',
    commsProcedures: 'Read-only observation mode. Do not transmit orders or inject events.',
    exerciseRules: 'Observers evaluate team workflows without interfering in trainee tactical decisions.',
    interfaceInstructions: 'Observe session clock, room roster readiness, and post-exercise AAR dossiers.',
    reportingResponsibilities: ['Record post-exercise facilitation notes after instructor review'],
    initialInformationAvailable: ['Exercise charter and assigned training objectives'],
  };

  return briefings;
}

function buildMultiRoleGridScenario(opts: {
  id: string;
  name: string;
  description: string;
  commandersIntent: string;
  difficultyPreset: DifficultyPreset;
  width?: number;
  height?: number;
  maxDurationTicks?: number;
  tags: string[];
  roles: PlayerRole[];
  blueUnits: Array<{
    id: string;
    name: string;
    type: any;
    role: PlayerRole;
    x: number;
    y: number;
    nodeId: string;
    pace?: 'PRIMARY' | 'ALTERNATE' | 'CONTINGENCY' | 'EMERGENCY';
  }>;
  redUnits: Array<{
    id: string;
    name: string;
    type: any;
    x: number;
    y: number;
    behavior: any;
    concealment: number;
  }>;
  extraLinks?: any[];
  objectives: any[];
  injects: any[];
  probeSchedule: any[];
}): Scenario {
  const width = opts.width || 50;
  const height = opts.height || 35;
  const profile = DIFFICULTY_PRESETS[opts.difficultyPreset]!;

  const entities: any[] = [];
  const commNodes: any[] = [];

  for (const b of opts.blueUnits) {
    entities.push({
      id: b.id,
      displayName: b.name,
      type: b.type,
      side: 'BLUE',
      position: { x: b.x, y: b.y },
      strength: 100,
      isAlive: true,
      concealment: b.type === 'HQ' ? 0.3 : 0.2,
      sensors: [
        {
          id: `sen-${b.id}`,
          type: b.type === 'HQ' ? 'RADAR' : 'VISUAL',
          rangeGridUnits: b.type === 'HQ' ? 14 : b.type === 'ISR_DRONE' || b.type === 'CAS_ASSET' ? 16 : 9,
          accuracyPct: 0.85,
          affectedByJamming: b.type !== 'PLATOON',
          affectedByEMCON: true,
        },
      ],
      commNodeId: b.nodeId,
      assignedPlayerId: b.role,
    });

    commNodes.push({
      id: b.nodeId,
      type: b.type === 'HQ' ? 'HQ' : b.type === 'RELAY' ? 'RELAY' : 'UNIT',
      entityId: b.id,
      position: { x: b.x, y: b.y },
      activePace: b.pace || 'PRIMARY',
      emcon: 'ACTIVE',
      availablePace: ['PRIMARY', 'ALTERNATE', 'CONTINGENCY', 'EMERGENCY'],
    });
  }

  for (const r of opts.redUnits) {
    entities.push({
      id: r.id,
      displayName: r.name,
      type: r.type,
      side: 'RED',
      position: { x: r.x, y: r.y },
      strength: 85,
      isAlive: true,
      concealment: r.concealment,
      sensors: [{ id: `sen-${r.id}`, type: 'VISUAL', rangeGridUnits: 7, accuracyPct: 0.65, affectedByJamming: false, affectedByEMCON: false }],
      behavior: r.behavior,
    });
  }

  const primaryNode = commNodes[0]?.id || 'node-hq';
  const secondNode = commNodes[1]?.id || primaryNode;
  const thirdNode = commNodes[2]?.id || secondNode;

  const commLinks = [
    {
      id: `link-${opts.id}-pri`,
      fromNodeId: primaryNode,
      toNodeId: secondNode,
      paceTier: 'PRIMARY',
      bandwidthKbps: 64,
      latencyMs: 180,
      reliability: 0.94,
      jammingLevel: 0,
      cyberCompromised: false,
      terrainMasking: 0.05,
      status: 'UP',
      degradation: profile,
    },
    {
      id: `link-${opts.id}-alt`,
      fromNodeId: primaryNode,
      toNodeId: thirdNode,
      paceTier: 'ALTERNATE',
      bandwidthKbps: 32,
      latencyMs: 360,
      reliability: 0.88,
      jammingLevel: 0,
      cyberCompromised: false,
      terrainMasking: 0.1,
      status: 'UP',
      degradation: DIFFICULTY_PRESETS['BASELINE']!,
    },
    {
      id: `link-${opts.id}-con`,
      fromNodeId: secondNode,
      toNodeId: thirdNode,
      paceTier: 'CONTINGENCY',
      bandwidthKbps: 16,
      latencyMs: 600,
      reliability: 0.84,
      jammingLevel: 0,
      cyberCompromised: false,
      terrainMasking: 0.12,
      status: 'UP',
      degradation: DIFFICULTY_PRESETS['BASELINE']!,
    },
    {
      id: `link-${opts.id}-emg`,
      fromNodeId: primaryNode,
      toNodeId: secondNode,
      paceTier: 'EMERGENCY',
      bandwidthKbps: 4,
      latencyMs: 1000,
      reliability: 0.96,
      jammingLevel: 0,
      cyberCompromised: false,
      terrainMasking: 0,
      status: 'UP',
      degradation: DIFFICULTY_PRESETS['BASELINE']!,
    },
    ...(opts.extraLinks || []),
  ];

  return {
    id: opts.id,
    version: 1,
    name: opts.name,
    description: opts.description,
    commandersIntent: opts.commandersIntent,
    difficultyPreset: opts.difficultyPreset,
    map: {
      width,
      height,
      terrain: generateDefaultTerrain(width, height),
      label: `${opts.name} Fictional Training Grid`,
    },
    entities,
    commNodes,
    commLinks,
    objectives: opts.objectives,
    injects: opts.injects,
    probeSchedule: opts.probeSchedule,
    scoringRubric: DEFAULT_PACK_RUBRIC,
    degradationProfile: profile,
    maxDurationTicks: opts.maxDurationTicks || 480,
    createdBy: PACK_SCENARIO_AUTHOR_UUID,
    createdAt: PACK_CREATED_AT,
    updatedAt: PACK_CREATED_AT,
    isBuiltIn: false,
    tags: opts.tags,
  };
}

export function createBuiltInTrainingPacks(): BuiltInScenarioPack[] {
  // ── Pack 1: Degraded Communication ───────────────────────────────────────────
  const p1Id = '22222222-0001-0001-0001-000000000001';
  const p1Roles: PlayerRole[] = ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER'];
  const p1Scenario = buildMultiRoleGridScenario({
    id: p1Id,
    name: 'PACK 01: GREY SIGNAL (Degraded Communication)',
    description:
      'Fictional training exercise simulating intermittent mountain valley masking, high transmission latency, temporary communication loss, and PACE fallback discipline.',
    commandersIntent:
      'Advance Bravo Lead to Observation Line ORION while maintaining verifiable reporting under latency. Transition traffic to Alternate/Contingency channels whenever Primary drops.',
    difficultyPreset: 'CONTESTED',
    tags: ['scenario-pack', 'degraded-comms', 'pace', 'fictional'],
    roles: p1Roles,
    blueUnits: [
      { id: 'p1-hq', name: 'Trident Main HQ', type: 'HQ', role: 'HQ_COMMANDER', x: 6, y: 17, nodeId: 'p1-n-hq' },
      { id: 'p1-land', name: 'Bravo Recon Column', type: 'PLATOON', role: 'LAND_COMMANDER', x: 14, y: 17, nodeId: 'p1-n-land' },
      { id: 'p1-air', name: 'Eagle Scout Flight', type: 'ISR_DRONE', role: 'AIR_CONTROLLER', x: 18, y: 10, nodeId: 'p1-n-air' },
    ],
    redUnits: [
      { id: 'p1-red-1', name: 'Fictional Valley Picket', type: 'PLATOON', x: 30, y: 15, behavior: 'DEFEND', concealment: 0.7 },
    ],
    objectives: [
      {
        id: 'p1-obj-1',
        label: 'Hold Valley Corridor Line',
        description: 'Secure eastern observation point with intact friendly forces.',
        position: { x: 15, y: 17 },
        radiusGridUnits: 6,
        side: 'BLUE',
        requiredEntityType: 'PLATOON',
        completed: false,
        failed: false,
      },
    ],
    injects: [
      {
        id: 'p1-inj-1',
        type: 'JAM_BURST',
        triggerTick: 15,
        label: 'Valley Ridge Atmospheric & RF Masking',
        description: 'Terrain ridge masking raises Primary VHF loss and delays radio acknowledgements.',
        targetLinkId: `link-${p1Id}-pri`,
        parameters: { lossRate: 0.65, garbleRate: 0.4, durationTicks: 30 },
        triggered: false,
      },
      {
        id: 'p1-inj-2',
        type: 'COMM_FAILURE',
        triggerTick: 40,
        label: 'Primary VHF Relay Outage',
        description: 'Primary line-of-sight VHF link drops temporarily; units must fail over to Alternate/Contingency.',
        targetLinkId: `link-${p1Id}-pri`,
        parameters: { lossRate: 1.0 },
        triggered: false,
      },
    ],
    probeSchedule: [
      {
        id: 'p1-probe-1',
        triggerTick: 45,
        pauseType: 'INDIVIDUAL',
        durationSeconds: 120,
        label: 'SAGAT Check: Stale Tracks & Fallback Channel',
        questions: [
          {
            id: 'p1-q1',
            text: 'Which communication tier should carry priority orders while Primary VHF is unavailable, and how old is your latest Land confirmation?',
            type: 'COMMS',
            correctAnswerFromGroundTruth: true,
          },
        ],
      },
    ],
  });

  const p1Objectives: LearningObjectiveSpec[] = [
    {
      id: 'p1-lo-pace',
      code: 'GREY-OBJ-1',
      title: 'Execute PACE Fallback During Primary Loss',
      description: 'Route command traffic over ALTERNATE, CONTINGENCY, or EMERGENCY tiers when Primary net degrades.',
      category: 'SELECT_PACE_FALLBACK',
      targetRoles: p1Roles,
      metric: 'PACE_FALLBACK_USAGE',
      operator: '>=',
      threshold: 1,
      minSamples: 1,
      weight: 0.3,
      feedbackOnPass: 'Demonstrated proactive transition to alternate/contingency communication channels.',
      feedbackOnFail: 'No fallback PACE transmissions recorded during primary link degradation.',
    },
    {
      id: 'p1-lo-uncertainty',
      code: 'GREY-OBJ-2',
      title: 'Communicate Information Age & Uncertainty',
      description: 'Explicitly reference stale/delayed/uncertain channel status in orders or radio coordination.',
      category: 'COMMUNICATE_UNCERTAINTY',
      targetRoles: p1Roles,
      metric: 'UNCERTAINTY_COMM_RATE',
      operator: '>=',
      threshold: 0.3,
      minSamples: 1,
      weight: 0.25,
      feedbackOnPass: 'Clearly communicated track uncertainty and delayed link assumptions.',
      feedbackOnFail: 'Transmissions and order rationales lacked explicit uncertainty qualifiers.',
    },
    {
      id: 'p1-lo-rationale',
      code: 'GREY-OBJ-3',
      title: 'Document Command Decision Rationale',
      description: 'Record substantive written command rationale under communication delays.',
      category: 'RECORD_DECISION_RATIONALE',
      targetRoles: p1Roles,
      metric: 'RATIONALE_DEPTH_COUNT',
      operator: '>=',
      threshold: 1,
      minSamples: 1,
      weight: 0.25,
      feedbackOnPass: 'Recorded clear, auditable command rationale.',
      feedbackOnFail: 'Recorded fewer than required substantive decision rationales.',
    },
    {
      id: 'p1-lo-sa',
      code: 'GREY-OBJ-4',
      title: 'Maintain Situational Awareness Under Delay',
      description: 'Maintain accurate tracking across SAGAT probes despite intermittent updates.',
      category: 'UPDATE_SA_ON_NEW_INFO',
      targetRoles: p1Roles,
      metric: 'SAGAT_ACCURACY_AVG',
      operator: '>=',
      threshold: 0.6,
      minSamples: 1,
      weight: 0.2,
      feedbackOnPass: 'Accurate situational awareness maintained despite delayed comms.',
      feedbackOnFail: 'SAGAT probe accuracy fell below 60% threshold.',
    },
  ];

  // ── Pack 2: Conflicting Information ──────────────────────────────────────────
  const p2Id = '22222222-0001-0001-0001-000000000002';
  const p2Roles: PlayerRole[] = ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER'];
  const p2Scenario = buildMultiRoleGridScenario({
    id: p2Id,
    name: 'PACK 02: MIRAGE LEDGER (Conflicting Information)',
    description:
      'Fictional decision-making exercise testing source reliability grading, contradictory contact reconciliation, confidence calibration, and restraint from premature escalation.',
    commandersIntent:
      'Reconcile conflicting contact reports across Northern Sector before committing decisive force. Prioritize multi-source confirmation over speed when reliability ratings diverge.',
    difficultyPreset: 'CONTESTED',
    tags: ['scenario-pack', 'conflicting-info', 'verification', 'fictional'],
    roles: p2Roles,
    blueUnits: [
      { id: 'p2-hq', name: 'Trident Analysis Cell', type: 'HQ', role: 'HQ_COMMANDER', x: 7, y: 18, nodeId: 'p2-n-hq' },
      { id: 'p2-land', name: 'Bravo Observation Unit', type: 'PLATOON', role: 'LAND_COMMANDER', x: 18, y: 18, nodeId: 'p2-n-land' },
      { id: 'p2-air', name: 'Eagle ISR Platform', type: 'ISR_DRONE', role: 'AIR_CONTROLLER', x: 20, y: 12, nodeId: 'p2-n-air' },
    ],
    redUnits: [
      { id: 'p2-red-1', name: 'Fictional Opposing Detachment', type: 'MANEUVER_UNIT', x: 32, y: 16, behavior: 'AMBUSH', concealment: 0.85 },
    ],
    objectives: [
      {
        id: 'p2-obj-1',
        label: 'Verify Contact Sector East',
        description: 'Position recon units cleanly without acting blindly on phantom spoof vectors.',
        position: { x: 19, y: 18 },
        radiusGridUnits: 6,
        side: 'BLUE',
        requiredEntityType: 'PLATOON',
        completed: false,
        failed: false,
      },
    ],
    injects: [
      {
        id: 'p2-inj-1',
        type: 'FALSE_ISR',
        triggerTick: 12,
        label: 'Unverified Low-Reliability Track (Source D4)',
        description: 'Single uncorroborated sensor hit reports hostile column 10 cells south of actual grid.',
        parameters: { reportedPosition: { x: 24, y: 27 }, reliability: 'D', credibility: '4' },
        triggered: false,
      },
      {
        id: 'p2-inj-2',
        type: 'CONTRADICTION',
        triggerTick: 28,
        label: 'Conflicting Reconnaissance Updates',
        description: 'Aerial IR and ground observers submit contradictory grid coordinates for target movement.',
        parameters: { reportedPosition: { x: 31, y: 15 }, reliability: 'B', credibility: '2' },
        triggered: false,
      },
    ],
    probeSchedule: [
      {
        id: 'p2-probe-1',
        triggerTick: 32,
        pauseType: 'INDIVIDUAL',
        durationSeconds: 120,
        label: 'SAGAT Check: Contradiction Handling',
        questions: [
          {
            id: 'p2-q1',
            text: 'Identify which active contact reports conflict and describe how you verified source reliability.',
            type: 'THREAT',
            correctAnswerFromGroundTruth: true,
          },
        ],
      },
    ],
  });

  const p2Objectives: LearningObjectiveSpec[] = [
    {
      id: 'p2-lo-contradict',
      code: 'MIRAGE-OBJ-1',
      title: 'Recognize & Flag Contradictory Reports',
      description: 'Explicitly identify conflicting intelligence inputs in decisions or verification tags.',
      category: 'RECOGNIZE_CONTRADICTION',
      targetRoles: p2Roles,
      metric: 'CONTRADICTION_RECOGNITION_RATE',
      operator: '>=',
      threshold: 0.5,
      minSamples: 1,
      weight: 0.35,
      feedbackOnPass: 'Identified contradictory reporting prior to irreversible escalation.',
      feedbackOnFail: 'Did not document conflict reconciliation on contradictory contact reports.',
    },
    {
      id: 'p2-lo-stale',
      code: 'MIRAGE-OBJ-2',
      title: 'Identify Stale or Unverified Information',
      description: 'Avoid unwarranted high confidence (>0.85) on uncorroborated/stale intelligence.',
      category: 'IDENTIFY_STALE_INFO',
      targetRoles: p2Roles,
      metric: 'STALE_DECISION_CARE',
      operator: '>=',
      threshold: 0.6,
      minSamples: 1,
      weight: 0.25,
      feedbackOnPass: 'Appropriately discounted unconfirmed/stale contact confidence.',
      feedbackOnFail: 'Assigned excessive certainty to stale or uncorroborated contact reports.',
    },
    {
      id: 'p2-lo-calib',
      code: 'MIRAGE-OBJ-3',
      title: 'Distinguish Confirmed Data from Assumptions',
      description: 'Calibrate self-assessed information quality realistically relative to observed track reliability.',
      category: 'DISTINGUISH_CONFIRMED_VS_ASSUMED',
      targetRoles: p2Roles,
      metric: 'CALIBRATION_ACCURACY',
      operator: '>=',
      threshold: 0.6,
      minSamples: 1,
      weight: 0.2,
      feedbackOnPass: 'Information quality assessments accurately reflected source uncertainty.',
      feedbackOnFail: 'Overestimated information certainty compared to actual verification level.',
    },
    {
      id: 'p2-lo-sa',
      code: 'MIRAGE-OBJ-4',
      title: 'Confirm Accurate Target Assessment',
      description: 'Reconcile multi-source inputs to achieve accurate operational picture on SAGAT check.',
      category: 'UPDATE_SA_ON_NEW_INFO',
      targetRoles: p2Roles,
      metric: 'SAGAT_ACCURACY_AVG',
      operator: '>=',
      threshold: 0.65,
      minSamples: 1,
      weight: 0.2,
      feedbackOnPass: 'Correctly reconciled ground-aligned contact position.',
      feedbackOnFail: 'Assessment retained spoofed/contradictory beliefs.',
    },
  ];

  // ── Pack 3: Multi-Domain Coordination ────────────────────────────────────────
  const p3Id = '22222222-0001-0001-0001-000000000003';
  const p3Roles: PlayerRole[] = ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER', 'MARITIME_OFFICER', 'CYBER_EW_SPECIALIST'];
  const p3Scenario = buildMultiRoleGridScenario({
    id: p3Id,
    name: 'PACK 03: IRON NEXUS (Multi-Domain Coordination)',
    description:
      'Fictional joint-domain training scenario integrating Land, Air, Maritime, and Cyber/EW perspectives with competing domain priorities.',
    commandersIntent:
      'Synchronize air reconnaissance, land maneuver, coastal patrol, and cyber defense cells to safeguard joint relay corridor despite cross-domain friction.',
    difficultyPreset: 'CONTESTED',
    tags: ['scenario-pack', 'multi-domain', 'coordination', 'joint', 'fictional'],
    roles: p3Roles,
    blueUnits: [
      { id: 'p3-hq', name: 'Joint Force HQ', type: 'HQ', role: 'HQ_COMMANDER', x: 6, y: 17, nodeId: 'p3-n-hq' },
      { id: 'p3-land', name: '1st Land Battalion', type: 'COMPANY', role: 'LAND_COMMANDER', x: 16, y: 20, nodeId: 'p3-n-land' },
      { id: 'p3-air', name: 'Eagle Air Wing', type: 'ISR_DRONE', role: 'AIR_CONTROLLER', x: 20, y: 9, nodeId: 'p3-n-air' },
      { id: 'p3-sea', name: 'Triton Coastal Escort', type: 'DEFENSIVE_UNIT', role: 'MARITIME_OFFICER', x: 12, y: 30, nodeId: 'p3-n-sea' },
      { id: 'p3-ew', name: 'Spectre EW Sensor Hub', type: 'RELAY', role: 'CYBER_EW_SPECIALIST', x: 10, y: 15, nodeId: 'p3-n-ew' },
    ],
    redUnits: [
      { id: 'p3-red-1', name: 'Opposing Land Detachment', type: 'MANEUVER_UNIT', x: 34, y: 20, behavior: 'ADVANCE', concealment: 0.5 },
      { id: 'p3-red-2', name: 'Opposing EW Emitter', type: 'EW_ASSET', x: 32, y: 12, behavior: 'DEFEND', concealment: 0.75 },
    ],
    objectives: [
      {
        id: 'p3-obj-1',
        label: 'Synchronize Coastal & Land Corridor',
        description: 'Maintain coordinated multi-domain posture within central sector.',
        position: { x: 16, y: 20 },
        radiusGridUnits: 6,
        side: 'BLUE',
        requiredEntityType: 'COMPANY',
        completed: false,
        failed: false,
      },
    ],
    injects: [
      {
        id: 'p3-inj-1',
        type: 'JAM_BURST',
        triggerTick: 18,
        label: 'Cross-Band EW Barrage',
        description: 'Widespread EW noise impacts air-ground tactical VHF links.',
        parameters: { lossRate: 0.6, garbleRate: 0.5, durationTicks: 35 },
        triggered: false,
      },
      {
        id: 'p3-inj-2',
        type: 'CYBER_COMPROMISE',
        triggerTick: 35,
        label: 'Relay Telemetry Integrity Intrusion',
        description: 'Suspected cyber anomaly corrupts automated sensor fusion feed.',
        targetLinkId: `link-${p3Id}-alt`,
        parameters: { durationTicks: 25 },
        triggered: false,
      },
    ],
    probeSchedule: [
      {
        id: 'p3-probe-1',
        triggerTick: 40,
        pauseType: 'TEAM',
        durationSeconds: 150,
        label: 'SAGAT Team Alignment Check',
        questions: [
          {
            id: 'p3-q1',
            text: 'Which adjacent domains have you coordinated with in the last 10 minutes, and what shared threat priority is active?',
            type: 'ORDER',
            correctAnswerFromGroundTruth: true,
          },
        ],
      },
    ],
  });

  const p3Objectives: LearningObjectiveSpec[] = [
    {
      id: 'p3-lo-coord',
      code: 'NEXUS-OBJ-1',
      title: 'Coordinate Across Assigned Joint Roles',
      description: 'Exchange verified operational coordination messages with at least 2 peer domain cells.',
      category: 'COORDINATE_ACROSS_ROLES',
      targetRoles: p3Roles,
      metric: 'CROSS_ROLE_COORDINATION_COUNT',
      operator: '>=',
      threshold: 2,
      minSamples: 1,
      weight: 0.35,
      feedbackOnPass: 'Active multi-domain coordination sustained across distinct command roles.',
      feedbackOnFail: 'Communication remained siloed; coordinate across at least two peer domains.',
    },
    {
      id: 'p3-lo-diag',
      code: 'NEXUS-OBJ-2',
      title: 'Diagnose Cross-Domain EW/Cyber Disruption',
      description: 'Correctly diagnose EW or cyber anomalies affecting joint sensor/comms channels.',
      category: 'DIAGNOSE_COMM_FAILURE',
      targetRoles: p3Roles,
      metric: 'DIAGNOSIS_ACCURACY',
      operator: '>=',
      threshold: 0.5,
      minSamples: 1,
      weight: 0.25,
      feedbackOnPass: 'Accurately pinpointed multi-domain EW/Cyber disruption root cause.',
      feedbackOnFail: 'Outage cause misdiagnosed or unrecorded during joint disruption.',
    },
    {
      id: 'p3-lo-obj',
      code: 'NEXUS-OBJ-3',
      title: 'Accomplish Joint Posture Objective',
      description: 'Complete designated simulation mission sector objectives cleanly.',
      category: 'MISSION_OBJECTIVE_COMPLETION',
      targetRoles: p3Roles,
      metric: 'OBJECTIVE_COMPLETION_RATIO',
      operator: '>=',
      threshold: 0.5,
      minSamples: 1,
      weight: 0.2,
      feedbackOnPass: 'Joint domain posture objective achieved cleanly.',
      feedbackOnFail: 'Sector tactical objective incomplete at exercise close.',
    },
    {
      id: 'p3-lo-sa',
      code: 'NEXUS-OBJ-4',
      title: 'Maintain Shared Situational Awareness',
      description: 'Preserve accurate cross-domain SA on team freeze probe.',
      category: 'UPDATE_SA_ON_NEW_INFO',
      targetRoles: p3Roles,
      metric: 'SAGAT_ACCURACY_AVG',
      operator: '>=',
      threshold: 0.6,
      minSamples: 1,
      weight: 0.2,
      feedbackOnPass: 'Shared cross-domain awareness confirmed via SAGAT checks.',
      feedbackOnFail: 'Divergence detected in cross-domain situational awareness.',
    },
  ];

  // ── Pack 4: Communication Network Failure ────────────────────────────────────
  const p4Id = '22222222-0001-0001-0001-000000000004';
  const p4Roles: PlayerRole[] = ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER', 'CYBER_EW_SPECIALIST'];
  const p4Scenario = buildMultiRoleGridScenario({
    id: p4Id,
    name: 'PACK 04: BLACKOUT RELAY (Communication Network Failure)',
    description:
      'Fictional communications engineering and command crisis exercise focused on failure diagnosis and sequential PACE recovery.',
    commandersIntent:
      'Isolate failing links swiftly, submit evidence-backed fault diagnoses, and sustain C2 continuity across Alternate, Contingency, and Emergency relays.',
    difficultyPreset: 'DENIED',
    tags: ['scenario-pack', 'network-failure', 'diagnosis', 'pace', 'fictional'],
    roles: p4Roles,
    blueUnits: [
      { id: 'p4-hq', name: 'Trident Signal HQ', type: 'HQ', role: 'HQ_COMMANDER', x: 5, y: 18, nodeId: 'p4-n-hq' },
      { id: 'p4-land', name: 'Bravo Signal Column', type: 'PLATOON', role: 'LAND_COMMANDER', x: 17, y: 18, nodeId: 'p4-n-land' },
      { id: 'p4-air', name: 'Eagle Comms Relay Air', type: 'ISR_DRONE', role: 'AIR_CONTROLLER', x: 14, y: 11, nodeId: 'p4-n-air' },
      { id: 'p4-ew', name: 'Spectre Network Defense', type: 'RELAY', role: 'CYBER_EW_SPECIALIST', x: 10, y: 18, nodeId: 'p4-n-ew' },
    ],
    redUnits: [
      { id: 'p4-red-1', name: 'Fictional Jamming Van', type: 'EW_ASSET', x: 35, y: 18, behavior: 'DEFEND', concealment: 0.8 },
    ],
    objectives: [
      {
        id: 'p4-obj-1',
        label: 'Sustain Relay Connectivity',
        description: 'Maintain operational forward relay element without catastrophic link abandonment.',
        position: { x: 10, y: 18 },
        radiusGridUnits: 5,
        side: 'BLUE',
        requiredEntityType: 'RELAY',
        completed: false,
        failed: false,
      },
    ],
    injects: [
      {
        id: 'p4-inj-1',
        type: 'PACE_FAILURE',
        triggerTick: 10,
        label: 'Primary UHF Hub Offline',
        description: 'Primary UHF hub suffers total bearer loss; switch immediately to Alternate.',
        targetLinkId: `link-${p4Id}-pri`,
        parameters: { lossRate: 1.0 },
        triggered: false,
      },
      {
        id: 'p4-inj-2',
        type: 'JAM_BURST',
        triggerTick: 30,
        label: 'Alternate HF Interference Surge',
        description: 'Targeted EW noise degrades Alternate HF circuit, requiring Contingency/Emergency failover.',
        targetLinkId: `link-${p4Id}-alt`,
        parameters: { lossRate: 0.85, garbleRate: 0.7 },
        triggered: false,
      },
    ],
    probeSchedule: [
      {
        id: 'p4-probe-1',
        triggerTick: 35,
        pauseType: 'INDIVIDUAL',
        durationSeconds: 120,
        label: 'SAGAT Comms Recovery Check',
        questions: [
          {
            id: 'p4-q1',
            text: 'Identify which PACE links are failed or degraded and specify your diagnosed root cause.',
            type: 'COMMS',
            correctAnswerFromGroundTruth: true,
          },
        ],
      },
    ],
  });

  const p4Objectives: LearningObjectiveSpec[] = [
    {
      id: 'p4-lo-diag',
      code: 'BLACKOUT-OBJ-1',
      title: 'Diagnose Network Outage Root Cause',
      description: 'Submit accurate outage diagnosis distinguishing hardware failure from EW jamming or cyber attack.',
      category: 'DIAGNOSE_COMM_FAILURE',
      targetRoles: p4Roles,
      metric: 'DIAGNOSIS_ACCURACY',
      operator: '>=',
      threshold: 0.65,
      minSamples: 1,
      weight: 0.35,
      feedbackOnPass: 'Accurately diagnosed root causes of layered communication disruptions.',
      feedbackOnFail: 'Failed to submit an accurate network outage diagnosis.',
    },
    {
      id: 'p4-lo-pace',
      code: 'BLACKOUT-OBJ-2',
      title: 'Execute Sequential PACE Fallback',
      description: 'Transition radio traffic cleanly across Alternate, Contingency, or Emergency links.',
      category: 'SELECT_PACE_FALLBACK',
      targetRoles: p4Roles,
      metric: 'PACE_FALLBACK_USAGE',
      operator: '>=',
      threshold: 1,
      minSamples: 1,
      weight: 0.35,
      feedbackOnPass: 'Successfully restored command flow using non-primary PACE bearers.',
      feedbackOnFail: 'Traffic remained stalled on downed Primary tier without fallback.',
    },
    {
      id: 'p4-lo-rationale',
      code: 'BLACKOUT-OBJ-3',
      title: 'Document Fallback Decision Rationale',
      description: 'Log explicit operational rationale for contingency network reconfiguration.',
      category: 'RECORD_DECISION_RATIONALE',
      targetRoles: p4Roles,
      metric: 'RATIONALE_DEPTH_COUNT',
      operator: '>=',
      threshold: 1,
      minSamples: 1,
      weight: 0.15,
      feedbackOnPass: 'Recorded clear engineering/command rationale for fallback choices.',
      feedbackOnFail: 'Missing documented rationale for communication recovery directives.',
    },
    {
      id: 'p4-lo-coord',
      code: 'BLACKOUT-OBJ-4',
      title: 'Notify Downstream Units on Recovery Link',
      description: 'Coordinate link recovery status across peer roles.',
      category: 'COORDINATE_ACROSS_ROLES',
      targetRoles: p4Roles,
      metric: 'CROSS_ROLE_COORDINATION_COUNT',
      operator: '>=',
      threshold: 1,
      minSamples: 1,
      weight: 0.15,
      feedbackOnPass: 'Verified peer units acknowledged recovery procedures.',
      feedbackOnFail: 'No multi-role recovery coordination messages recorded.',
    },
  ];

  // ── Pack 5: Time-Critical Decision Making ────────────────────────────────────
  const p5Id = '22222222-0001-0001-0001-000000000005';
  const p5Roles: PlayerRole[] = ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER'];
  const p5Scenario = buildMultiRoleGridScenario({
    id: p5Id,
    name: 'PACK 05: FLASHPOINT ZERO (Time-Critical Decision Making)',
    description:
      'Fictional compressed-timeline decision trainer emphasizing incomplete information triage, rapid risk trade-offs, confidence logging, and low decision latency.',
    commandersIntent:
      'Maintain high tempo within weather & GPS-denied friction windows without surrendering decision rationale discipline.',
    difficultyPreset: 'CONTESTED',
    maxDurationTicks: 300,
    tags: ['scenario-pack', 'time-critical', 'latency', 'risk', 'fictional'],
    roles: p5Roles,
    blueUnits: [
      { id: 'p5-hq', name: 'Trident Tactical TOC', type: 'HQ', role: 'HQ_COMMANDER', x: 8, y: 16, nodeId: 'p5-n-hq' },
      { id: 'p5-land', name: 'Bravo QRF Squadron', type: 'MANEUVER_UNIT', role: 'LAND_COMMANDER', x: 18, y: 16, nodeId: 'p5-n-land' },
      { id: 'p5-air', name: 'Eagle Fast Air Asset', type: 'CAS_ASSET', role: 'AIR_CONTROLLER', x: 16, y: 10, nodeId: 'p5-n-air' },
    ],
    redUnits: [
      { id: 'p5-red-1', name: 'Fictional Fast Probe', type: 'MANEUVER_UNIT', x: 29, y: 16, behavior: 'ADVANCE', concealment: 0.35 },
    ],
    objectives: [
      {
        id: 'p5-obj-1',
        label: 'Hold Rapid Crossing Point',
        description: 'Maintain QRF presence covering crossing vector prior to T+120.',
        position: { x: 18, y: 16 },
        radiusGridUnits: 5,
        side: 'BLUE',
        requiredEntityType: 'MANEUVER_UNIT',
        completed: false,
        failed: false,
      },
    ],
    injects: [
      {
        id: 'p5-inj-1',
        type: 'GPS_DENIAL',
        triggerTick: 8,
        label: 'Local Positioning Drift Spike',
        description: 'GNSS positioning degraded; unit coordinates exhibit positional drift.',
        parameters: { driftRate: 0.2 },
        triggered: false,
      },
      {
        id: 'p5-inj-2',
        type: 'WEATHER',
        triggerTick: 22,
        label: 'Sudden Dust Squall',
        description: 'Low-visibility weather reduces optical sensor confirmation range.',
        parameters: { visibilityReductionPct: 70 },
        triggered: false,
      },
    ],
    probeSchedule: [
      {
        id: 'p5-probe-1',
        triggerTick: 26,
        pauseType: 'INDIVIDUAL',
        durationSeconds: 90,
        label: 'SAGAT Rapid Risk & Latency Check',
        questions: [
          {
            id: 'p5-q1',
            text: 'Given GPS drift and reduced visibility, what acceptable risk level supports your immediate directive?',
            type: 'FREE_TEXT',
            correctAnswerFromGroundTruth: false,
          },
        ],
      },
    ],
  });

  const p5Objectives: LearningObjectiveSpec[] = [
    {
      id: 'p5-lo-latency',
      code: 'FLASH-OBJ-1',
      title: 'Maintain Responsive Decision Latency',
      description: 'Commit operational directives promptly (mean decision latency <= 45s) during urgent windows.',
      category: 'TIMELY_DECISION_MAKING',
      targetRoles: p5Roles,
      metric: 'DECISION_LATENCY_MAX_SECS',
      operator: '<=',
      threshold: 45,
      minSamples: 1,
      weight: 0.35,
      feedbackOnPass: 'Demonstrated crisp decision cadence within time-critical constraints.',
      feedbackOnFail: 'Average decision latency exceeded 45s target window.',
    },
    {
      id: 'p5-lo-calib',
      code: 'FLASH-OBJ-2',
      title: 'Track Confidence Honestly Under Speed Pressure',
      description: 'Maintain realistic confidence estimates relative to uncertain GPS/weather visibility.',
      category: 'DISTINGUISH_CONFIRMED_VS_ASSUMED',
      targetRoles: p5Roles,
      metric: 'CALIBRATION_ACCURACY',
      operator: '>=',
      threshold: 0.6,
      minSamples: 1,
      weight: 0.25,
      feedbackOnPass: 'Confidence metadata remained calibrated despite time compression.',
      feedbackOnFail: 'Confidence calibration diverged under time pressure.',
    },
    {
      id: 'p5-lo-rationale',
      code: 'FLASH-OBJ-3',
      title: 'Record Concise Risk Rationale Under Urgency',
      description: 'Capture risk tradeoffs and intent explicitly even on urgent directives.',
      category: 'RECORD_DECISION_RATIONALE',
      targetRoles: p5Roles,
      metric: 'RATIONALE_DEPTH_COUNT',
      operator: '>=',
      threshold: 1,
      minSamples: 1,
      weight: 0.2,
      feedbackOnPass: 'Preserved written risk rationale alongside urgent orders.',
      feedbackOnFail: 'Missing substantive risk rationale on submitted orders.',
    },
    {
      id: 'p5-lo-obj',
      code: 'FLASH-OBJ-4',
      title: 'Hold Crossing Point Objective',
      description: 'Execute tactical posture objective cleanly.',
      category: 'MISSION_OBJECTIVE_COMPLETION',
      targetRoles: p5Roles,
      metric: 'OBJECTIVE_COMPLETION_RATIO',
      operator: '>=',
      threshold: 0.5,
      minSamples: 1,
      weight: 0.2,
      feedbackOnPass: 'Time-critical tactical crossing objective secured.',
      feedbackOnFail: 'Failed to maintain required posture objective.',
    },
  ];

  // ── Pack 6: Compound Degradation Exercise ────────────────────────────────────
  const p6Id = '22222222-0001-0001-0001-000000000006';
  const p6Roles: PlayerRole[] = ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER', 'MARITIME_OFFICER', 'CYBER_EW_SPECIALIST'];
  const p6Scenario = buildMultiRoleGridScenario({
    id: p6Id,
    name: 'PACK 06: ECLIPSE MATRIX (Compound Degradation)',
    description:
      'Capstone multi-disruption training exercise combining simultaneous EW jamming, cyber relay corruption, GPS drift, spoofed contacts, and contradicting updates.',
    commandersIntent:
      'Operate effectively inside heavily denied electromagnetic and cyber friction. Diagnose compound faults, discount false tracks, adapt PACE tiers, and preserve joint unity of effort.',
    difficultyPreset: 'DENIED',
    tags: ['scenario-pack', 'compound-degradation', 'capstone', 'denied', 'fictional'],
    roles: p6Roles,
    blueUnits: [
      { id: 'p6-hq', name: 'Trident Joint Command', type: 'HQ', role: 'HQ_COMMANDER', x: 5, y: 18, nodeId: 'p6-n-hq' },
      { id: 'p6-land', name: 'Bravo Mechanized Lead', type: 'COMPANY', role: 'LAND_COMMANDER', x: 16, y: 18, nodeId: 'p6-n-land' },
      { id: 'p6-air', name: 'Eagle Strike Wing', type: 'CAS_ASSET', role: 'AIR_CONTROLLER', x: 14, y: 9, nodeId: 'p6-n-air' },
      { id: 'p6-sea', name: 'Triton Littoral Unit', type: 'DEFENSIVE_UNIT', role: 'MARITIME_OFFICER', x: 10, y: 31, nodeId: 'p6-n-sea' },
      { id: 'p6-ew', name: 'Spectre EW Response', type: 'RELAY', role: 'CYBER_EW_SPECIALIST', x: 9, y: 18, nodeId: 'p6-n-ew' },
    ],
    redUnits: [
      { id: 'p6-red-1', name: 'Fictional Opposing Spearhead', type: 'MANEUVER_UNIT', x: 35, y: 18, behavior: 'ADVANCE', concealment: 0.6 },
      { id: 'p6-red-2', name: 'Fictional Jamming Cluster', type: 'EW_ASSET', x: 32, y: 12, behavior: 'DEFEND', concealment: 0.85 },
    ],
    objectives: [
      {
        id: 'p6-obj-1',
        label: 'Preserve Central Joint Corridor',
        description: 'Hold armored blocking position with active C2 connectivity.',
        position: { x: 16, y: 18 },
        radiusGridUnits: 6,
        side: 'BLUE',
        requiredEntityType: 'COMPANY',
        completed: false,
        failed: false,
      },
    ],
    injects: [
      {
        id: 'p6-inj-1',
        type: 'JAM_BURST',
        triggerTick: 10,
        label: 'Compound Wave 1: EW Barrage & Primary Cutoff',
        description: 'Multi-band barrage degrades primary RF trunk and elevates packet loss.',
        targetLinkId: `link-${p6Id}-pri`,
        parameters: { lossRate: 0.85, garbleRate: 0.65 },
        triggered: false,
      },
      {
        id: 'p6-inj-2',
        type: 'SPOOF',
        triggerTick: 22,
        label: 'Compound Wave 2: Phantom Ghost Contact',
        description: 'Adversarial emitter injects falsified hostile flanking contact.',
        parameters: { reportedPosition: { x: 20, y: 29 }, reliability: 'D', credibility: '4' },
        triggered: false,
      },
      {
        id: 'p6-inj-3',
        type: 'GPS_DENIAL',
        triggerTick: 35,
        label: 'Compound Wave 3: PNT Navigation Drift',
        description: 'GPS interference adds positional drift across belief updates.',
        parameters: { driftRate: 0.15 },
        triggered: false,
      },
    ],
    probeSchedule: [
      {
        id: 'p6-probe-1',
        triggerTick: 42,
        pauseType: 'TEAM',
        durationSeconds: 180,
        label: 'SAGAT Capstone Projection & Belief Divergence',
        questions: [
          {
            id: 'p6-q1',
            text: 'Project likely enemy corridor movement over the next phase despite GPS drift and phantom hits, and state your verified comms bearer.',
            type: 'FREE_TEXT',
            correctAnswerFromGroundTruth: false,
          },
        ],
      },
    ],
  });

  const p6Objectives: LearningObjectiveSpec[] = [
    {
      id: 'p6-lo-diag',
      code: 'ECLIPSE-OBJ-1',
      title: 'Diagnose Compound Fault Mechanisms',
      description: 'Accurately diagnose concurrent EW/Cyber disruptions.',
      category: 'DIAGNOSE_COMM_FAILURE',
      targetRoles: p6Roles,
      metric: 'DIAGNOSIS_ACCURACY',
      operator: '>=',
      threshold: 0.5,
      minSamples: 1,
      weight: 0.25,
      feedbackOnPass: 'Identified underlying compound disruption causes accurately.',
      feedbackOnFail: 'Failed to diagnose active compound comms degradation.',
    },
    {
      id: 'p6-lo-pace',
      code: 'ECLIPSE-OBJ-2',
      title: 'Execute PACE Fallback & Report Uncertainty',
      description: 'Fail over communications tiers when primary net is denied.',
      category: 'SELECT_PACE_FALLBACK',
      targetRoles: p6Roles,
      metric: 'PACE_FALLBACK_USAGE',
      operator: '>=',
      threshold: 1,
      minSamples: 1,
      weight: 0.25,
      feedbackOnPass: 'Sustained C2 via alternate/contingency bearers under denied conditions.',
      feedbackOnFail: 'Failed to transition to surviving PACE tiers during denied net window.',
    },
    {
      id: 'p6-lo-contradict',
      code: 'ECLIPSE-OBJ-3',
      title: 'Identify Spoofed / Contradictory Reporting',
      description: 'Question and verify spoofed ghost contacts prior to committing reserves.',
      category: 'RECOGNIZE_CONTRADICTION',
      targetRoles: p6Roles,
      metric: 'CONTRADICTION_RECOGNITION_RATE',
      operator: '>=',
      threshold: 0.5,
      minSamples: 1,
      weight: 0.2,
      feedbackOnPass: 'Detected and isolated spoofed intelligence entries.',
      feedbackOnFail: 'Failed to flag or verify spoofed track contradictions.',
    },
    {
      id: 'p6-lo-coord',
      code: 'ECLIPSE-OBJ-4',
      title: 'Coordinate Joint Alignment Across Cells',
      description: 'Maintain active multi-role synchronization under uncertainty.',
      category: 'COORDINATE_ACROSS_ROLES',
      targetRoles: p6Roles,
      metric: 'CROSS_ROLE_COORDINATION_COUNT',
      operator: '>=',
      threshold: 2,
      minSamples: 1,
      weight: 0.15,
      feedbackOnPass: 'Maintained cohesive cross-role team alignment.',
      feedbackOnFail: 'Insufficient multi-role coordination during compound degradation.',
    },
    {
      id: 'p6-lo-rationale',
      code: 'ECLIPSE-OBJ-5',
      title: 'Record Explicit Decision Rationale',
      description: 'Document command reasoning and uncertainty assumptions for AAR inspection.',
      category: 'RECORD_DECISION_RATIONALE',
      targetRoles: p6Roles,
      metric: 'RATIONALE_DEPTH_COUNT',
      operator: '>=',
      threshold: 1,
      minSamples: 1,
      weight: 0.15,
      feedbackOnPass: 'Auditable rationale preserved under capstone friction.',
      feedbackOnFail: 'Lacked explicit written rationale on command actions.',
    },
  ];

  const assemblePack = (
    packCode: string,
    domain: any,
    scenario: Scenario,
    roles: PlayerRole[],
    durationMin: number,
    prerequisites: string[],
    initialSituation: string,
    commsCond: string,
    purpose: string,
    background: string,
    objectives: LearningObjectiveSpec[],
    opportunities: any[],
    outcomes: string[],
    guidance: string,
    debriefQs: string[],
    reflectQs: string[],
    roleSpecificInfo: any
  ): BuiltInScenarioPack => ({
    scenario,
    exercise: {
      id: `ex-${packCode.toLowerCase()}`,
      packCode,
      title: scenario.name,
      description: scenario.description,
      domain,
      difficultyPreset: scenario.difficultyPreset,
      expectedDurationMinutes: durationMin,
      intendedRoles: roles,
      prerequisites,
      scenarioId: scenario.id,
      scenarioVersion: 1,
      initialSituation,
      roleBriefings: buildRoleBriefings({
        exerciseTitle: scenario.name,
        purpose,
        background,
        situation: initialSituation,
        commsProcedures: commsCond,
        roles,
        roleSpecificInfo,
      }),
      communicationConditions: commsCond,
      timedInjectsSummary: scenario.injects.map((i) => ({
        id: i.id,
        triggerTick: i.triggerTick,
        type: i.type,
        label: i.label,
        description: i.description,
      })),
      decisionOpportunities: opportunities,
      learningObjectives: objectives,
      evaluationCriteria: objectives.map((o, idx) => ({
        id: `crit-${packCode}-${idx + 1}`,
        criterion: o.title,
        category: o.category,
        metric: o.metric,
        passingThreshold: `${o.operator} ${o.threshold}`,
        rubricWeight: o.weight,
        description: o.description,
      })),
      expectedLearningOutcomes: outcomes,
      instructorGuidance: guidance,
      debriefingQuestions: debriefQs,
      reflectionQuestions: reflectQs,
      translations: {
        hi: applyHindiPackRoleBriefings(packCode, roles),
      },
      isBuiltInPack: true,
      createdBy: PACK_AUTHOR_ID,
      createdAt: PACK_CREATED_AT,
      updatedAt: PACK_CREATED_AT,
    },
  });

  return [
    assemblePack(
      'PACK-01',
      'DEGRADED_COMMUNICATION',
      p1Scenario,
      p1Roles,
      20,
      ['Basic tactical map reading', 'PACE communications fundamentals'],
      'Friendly reconnaissance column holds Sector West in mountainous fictional terrain. Primary VHF line-of-sight links traverse high ridgelines prone to RF masking.',
      'Primary: VHF Tactical (high reliability initially); Alternate: HF Relay; Contingency: Burst Satcom; Emergency: Field Courier.',
      'Train commanders to maintain autonomous judgment, document rationale, and transition PACE links under intermittent communication delays.',
      'Fictional DSSC foundational exercise simulating non-hostile and low-level contested terrain propagation loss in a mountainous training valley.',
      p1Objectives,
      [
        {
          id: 'p1-opp-1',
          expectedTickWindow: [15, 50],
          title: 'Primary VHF Loss Mitigation',
          prompt: 'Primary net latency and packet drops escalate sharply.',
          keyConsiderations: ['Information age of last Land sitrep', 'Remaining surviving PACE channels'],
          expectedActions: ['Select Alternate/Contingency channel in Comms Net', 'Log rationale stating track staleness'],
        },
        {
          id: 'p1-opp-2',
          expectedTickWindow: [51, 90],
          title: 'Stale Track Autonomous Adjustment',
          prompt: 'Extended VHF dropout leaves friendly track timestamps aged.',
          keyConsiderations: ['Confirmed vs stale position error radius', 'Commander intent preservation without overreach'],
          expectedActions: ['Cross-check track age before ordering movement', 'Confirm reception status with HQ via surviving bearer'],
        },
      ],
      [
        'Trainees proactively recognize stale updates before ordering risky movements.',
        'Trainees shift command traffic cleanly onto surviving Alternate/Contingency bearers.',
      ],
      'INSTRUCTOR NOTE: Observe whether HQ waits indefinitely on downed VHF rather than explicitly failing over to Alternate/Contingency. Use T+40 COMM_LOSS to prompt PACE transition.',
      [
        'How did communication latency change your confidence in forward track positions?',
        'What triggered your switch away from the Primary communication bearer?',
      ],
      [
        'Describe one decision you delayed or qualified due to information age.',
        'How would you adjust your reporting cadence in a future degraded-comms exercise?',
      ],
      {}
    ),
    assemblePack(
      'PACK-02',
      'CONFLICTING_INFORMATION',
      p2Scenario,
      p2Roles,
      25,
      ['Completion of Grey Signal (PACK-01) recommended'],
      'Conflicting aerial IR and ground reconnaissance updates begin arriving near Corridor East with diverging NATO source-reliability grades.',
      'Links remain mostly passable, creating a cognitive challenge of filtering low-reliability / contradictory intelligence rather than physical disconnection.',
      'Train officers to grade source reliability, verify contradictions before acting, and calibrate self-assessed confidence honestly.',
      'Fictional analytical verification scenario modeling competing sensor observations and deceptive decoy signatures.',
      p2Objectives,
      [
        {
          id: 'p2-opp-1',
          expectedTickWindow: [12, 40],
          title: 'Contradictory Intelligence Triage',
          prompt: 'Grade-D4 ISR contact conflicts directly with ground recon updates.',
          keyConsiderations: ['Source reliability (D vs B)', 'Lack of corroborating visual confirmation'],
          expectedActions: ['Flag conflicting reports in order rationale', 'Request peer recon confirmation before strike'],
        },
        {
          id: 'p2-opp-2',
          expectedTickWindow: [41, 75],
          title: 'Post-Verification Belief Reconciliation',
          prompt: 'Updated airborne/ground tracks permit resolving initial contradiction.',
          keyConsiderations: ['Calibration of decision confidence', 'Retraction vs re-confirmation trace'],
          expectedActions: ['Document verified contact assessment in Decision Console', 'Broadcast clarified picture on Primary net'],
        },
      ],
      [
        'Trainees differentiate source reliability grades (D4 vs A1/B2).',
        'Confidence calibration reflects actual verification quality.',
      ],
      'INSTRUCTOR NOTE: Do not reveal ground truth early. Observe if trainees react immediately to T+12 phantom hit with confidence > 0.85.',
      [
        'Which report cues signaled that an incoming contact might be spoofed or unreliable?',
        'How should command confidence ratings drop when two trusted feeds disagree?',
      ],
      [
        'What verification evidence did you require before trusting the eastern sector contact?',
        'How accurate was your initial self-assessed information quality compared to reality?',
      ],
      {}
    ),
    assemblePack(
      'PACK-03',
      'MULTI_DOMAIN_COORDINATION',
      p3Scenario,
      p3Roles,
      30,
      ['Familiarity with Land, Air, Maritime & Cyber/EW cell responsibilities'],
      'Joint assets operate across adjacent land valley, airspace, coastal approach, and relay architecture while facing cross-domain interference.',
      'Multi-node PACE graph connects all five command billets; disruptions affect selected domain trunks unevenly.',
      'Build shared situational awareness across five specialized billets despite uneven cross-domain friction and cyber/EW interference.',
      'Fictional multi-domain staff exercise contrasting competing priorities across land, air, littoral, and electromagnetic spectrum operations.',
      p3Objectives,
      [
        {
          id: 'p3-opp-1',
          expectedTickWindow: [18, 45],
          title: 'Cross-Domain Priority Synchronization',
          prompt: 'EW jamming hits air-ground net concurrently with coastal sensor cyber anomaly.',
          keyConsiderations: ['Interdependence of air recon and land maneuver', 'Cyber integrity verification'],
          expectedActions: ['Coordinate shared priorities across >= 2 billets', 'Log outage diagnosis for EW/cyber faults'],
        },
        {
          id: 'p3-opp-2',
          expectedTickWindow: [46, 85],
          title: 'Multi-Cell Picture Realignment',
          prompt: 'Coastal and land boundaries diverge under relay cyber degradation.',
          keyConsiderations: ['Shared awareness sync across Land, Air, Maritime, and Cyber billets', 'Reducing redundant conflicting orders'],
          expectedActions: ['Transmit structured cross-role sync report', 'Adjust maneuver orders using verified joint picture'],
        },
      ],
      [
        'Cells actively align priorities horizontally without relying solely on central HQ.',
        'Shared situational divergence decreases following coordinated cross-domain updates.',
      ],
      'INSTRUCTOR NOTE: Track cross-role messaging matrix in AAR Team Performance. Prompt quiet cells if Maritime or Cyber becomes isolated.',
      [
        'Where did belief divergence emerge quickest across land, air, and maritime roles?',
        'Which coordination handoff most improved joint situational awareness?',
      ],
      [
        'What information did your billet need most urgently from another domain?',
        'How could your cross-role handoff messages be clearer under time stress?',
      ],
      {}
    ),
    assemblePack(
      'PACK-04',
      'COMMUNICATION_FAILURE',
      p4Scenario,
      p4Roles,
      25,
      ['Knowledge of PACE network tiers & Diagnosis Panel indicators'],
      'Critical command relay architecture supports forward operations; cascading link disruptions test rapid root-cause diagnosis and bearer recovery.',
      'Explicit 4-tier PACE topology (UHF Primary -> HF Alternate -> Relay Contingency -> Courier Emergency).',
      'Develop systematic communications troubleshooting and rapid PACE recovery discipline when primary infrastructure fails.',
      'Fictional signal-corps and joint-command crisis drill isolating hardware failures from deliberate adversarial EW jamming.',
      p4Objectives,
      [
        {
          id: 'p4-opp-1',
          expectedTickWindow: [10, 40],
          title: 'Sequential Outage Triage & Recovery',
          prompt: 'Primary UHF fails at T+10; Alternate HF degrades under heavy noise at T+30.',
          keyConsiderations: ['Link status indicators vs noise patterns', 'Ordered Contingency/Emergency failover'],
          expectedActions: ['Submit Diagnosis identifying outage type', 'Shift Comms Net transmissions onto Contingency/Emergency tier'],
        },
        {
          id: 'p4-opp-2',
          expectedTickWindow: [41, 80],
          title: 'Emergency Fallback Continuity & Re-Synchronization',
          prompt: 'Operating purely over Contingency/Emergency paths introduces high latency.',
          keyConsiderations: ['Message brevity under low-bandwidth emergency path', 'Root-cause confirmation for EW vs hardware fault'],
          expectedActions: ['Confirm delivery status across critical stations', 'Document PACE transition rationale'],
        },
      ],
      [
        'Participants diagnose outage causes accurately using link loss/garble evidence.',
        'Command traffic continues flowing across Contingency and Emergency channels.',
      ],
      'INSTRUCTOR NOTE: Verify Cyber/EW specialist and HQ coordinate diagnoses before assuming hardware failure on jammed HF links.',
      [
        'How did you distinguish physical link cut from electromagnetic jamming?',
        'Did all sub-units acknowledge the transition cleanly onto Contingency/Emergency channels?',
      ],
      [
        'What diagnostic evidence proved most reliable for identifying the network failure?',
        'Which PACE backup channel performed best given urgency and message length?',
      ],
      {}
    ),
    assemblePack(
      'PACK-05',
      'TIME_CRITICAL_DECISION',
      p5Scenario,
      p5Roles,
      15,
      ['Understanding of Decision Console latency & confidence telemetry'],
      'Rapid-tempo maneuver drill requiring decisive coordination across fast air and mobile land forces under GPS drift and dust squalls.',
      'Accelerated tactical clock (`300` max ticks); delayed decisions risk missing mobile maneuver coordination windows.',
      'Train timely decision execution under incomplete information while preserving calibration honesty and concise rationale.',
      'Fictional rapid-response tactical vignette highlighting speed-accuracy tradeoffs under weather and GNSS degradation.',
      p5Objectives,
      [
        {
          id: 'p5-opp-1',
          expectedTickWindow: [8, 35],
          title: 'Rapid Decision Window Under Sensor Drift',
          prompt: 'GPS offset and dust squall coincide with approaching opposing fast probe.',
          keyConsiderations: ['Decision latency threshold <= 45s', 'Accounting for sensor position uncertainty'],
          expectedActions: ['Issue timely order with concise rationale and calibrated confidence'],
        },
        {
          id: 'p5-opp-2',
          expectedTickWindow: [36, 70],
          title: 'Time-Sensitive Interception Adjustment',
          prompt: 'Mobile contact enters secondary corridor under weather visibility loss.',
          keyConsiderations: ['Weather & PNT offset risk bounds', 'Rapid Air-Ground synchronization'],
          expectedActions: ['Update confidence calibration accurately', 'Coordinate immediate response window with Air Controller'],
        },
      ],
      [
        'Decisions execute promptly within target latency bounds.',
        'Rationale still documents uncertainty assumptions rather than omitting justification.',
      ],
      'INSTRUCTOR NOTE: Emphasize in AAR Process vs Outcome why a well-reasoned 30-second order with lower certainty outperforms reckless 5-second guessing.',
      [
        'Did time pressure compress your verification checklist or bias your confidence upward?',
        'How can staff shorten decision latency without skipping PACE/rationale fundamentals?',
      ],
      [
        'Where did you trade speed against certainty, and was that tradeoff justified?',
        'How did GPS drift influence your maneuver margin?',
      ],
      {}
    ),
    assemblePack(
      'PACK-06',
      'COMPOUND_DEGRADATION',
      p6Scenario,
      p6Roles,
      35,
      ['Recommended completion of Packs 01–05'],
      'Capstone compound stress exercise uniting all five joint command cells under severe spectrum denial, navigation drift, and spoofed tracks.',
      'DENIED degradation profile: Primary RF heavily jammed early; Alternate/Contingency channels carry substantial noise requiring disciplined verification.',
      'Validate holistic mastery of degraded-communication C2: outage diagnosis, contradiction detection, PACE agility, multi-domain coordination, and auditable rationale.',
      'Fictional DSSC capstone joint vignette testing total decision-making resilience when information, navigation, and communication degrade simultaneously.',
      p6Objectives,
      [
        {
          id: 'p6-opp-1',
          expectedTickWindow: [10, 50],
          title: 'Compound Multi-Wave Disruption Management',
          prompt: 'Barrage jamming, spoofed ghost track, and PNT drift strike in overlapping waves.',
          keyConsiderations: ['Parallel PACE transition', 'Isolating phantom flanker before committing reserve'],
          expectedActions: ['Diagnose EW jamming', 'Fail over to surviving tier', 'Coordinate joint confirmation & document rationale'],
        },
        {
          id: 'p6-opp-2',
          expectedTickWindow: [51, 95],
          title: 'Belief Revision Under Compound Recovery',
          prompt: 'Late intelligence retraction and intermittent relays test sustained resilience.',
          keyConsiderations: ['Adapting belief state on confirmed evidence', 'Updating multi-domain coordination posture cleanly'],
          expectedActions: ['Record updated situational assessment in SAGAT probes', 'Preserve joint corridor objectives with documented rationale'],
        },
      ],
      [
        'Joint staff prevents cascading miscoordination despite simultaneous EW and deception.',
        'All five measurable learning objectives demonstrate traceable evidence in AAR.',
      ],
      'INSTRUCTOR NOTE: Review the Decision-Time Reconstruction timeline with all participants to inspect exact belief states visible at key decisions.',
      [
        'Which overlapping disruption caused the greatest shared awareness divergence?',
        'Evaluate whether your process quality remained resilient even when tactical uncertainty peaked.',
      ],
      [
        'What single staff procedure most helped stabilize picture confidence during compound friction?',
        'Looking at your post-exercise objective evidence, which capability needs your primary focus next?',
      ],
      {}
    ),
  ];
}

export function createBuiltInDefaultCurriculums(): Curriculum[] {
  const packs = createBuiltInTrainingPacks();
  const foundational = packs.slice(0, 3);
  const fullCourse = packs;

  return [
    {
      id: 'curr-dssc-foundations',
      title: 'DSSC Course Module I: Contested C2 & Verification Foundations',
      description:
        'Three-stage curriculum building systematic competence in PACE fallback procedures, conflicting report reconciliation, and cross-domain coordination.',
      domain: 'DEGRADED_COMMUNICATION',
      difficultyPreset: 'CONTESTED',
      expectedDurationMinutes: 75,
      intendedRoles: ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER'],
      prerequisites: ['Authentication briefing and Decision Console orientation'],
      learningObjectives: foundational.flatMap((p) => p.exercise.learningObjectives.slice(0, 2)),
      preExerciseInstructions:
        'Complete exercises in sequential order. Review role-specific briefings prior to room start; record written rationale on every command directive.',
      postAssessmentQuestions: [
        'Which degradation pattern proved hardest to detect before escalating orders?',
        'How did switching PACE bearers alter message delivery cadence across your team?',
      ],
      exercises: foundational.map((p, idx) => ({
        orderIndex: idx,
        exerciseId: p.exercise.id,
        scenarioId: p.scenario.id,
        scenarioVersion: p.scenario.version,
        requiredPassPct: 65,
        notes: `${p.exercise.packCode}: ${p.exercise.domain}`,
      })),
      translations: {
        hi: DEFAULT_CURRICULUM_HI_TRANSLATIONS['curr-dssc-foundations']!,
      },
      status: 'PUBLISHED',
      currentVersion: 1,
      publishedVersion: 1,
      createdBy: PACK_AUTHOR_ID,
      createdAt: PACK_CREATED_AT,
      updatedAt: PACK_CREATED_AT,
    },
    {
      id: 'curr-dssc-capstone',
      title: 'DSSC Joint Staff Exercise Series (Full 6-Pack Track)',
      description:
        'Complete six-exercise multi-domain staff progression culminating in the Eclipse Matrix compound degradation capstone.',
      domain: 'COMPOUND_DEGRADATION',
      difficultyPreset: 'DENIED',
      expectedDurationMinutes: 150,
      intendedRoles: ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER', 'MARITIME_OFFICER', 'CYBER_EW_SPECIALIST'],
      prerequisites: ['Joint staff role orientation'],
      learningObjectives: fullCourse.flatMap((p) => p.exercise.learningObjectives.slice(0, 1)),
      preExerciseInstructions:
        'Execute all six scenario packs progressively. Instructors inspect per-objective telemetry and AAR dossiers after each session.',
      postAssessmentQuestions: [
        'Summarize how team belief divergence evolved from Pack 01 to Pack 06.',
        'Identify one concrete SOP improvement for degraded-communication staff operations.',
      ],
      exercises: fullCourse.map((p, idx) => ({
        orderIndex: idx,
        exerciseId: p.exercise.id,
        scenarioId: p.scenario.id,
        scenarioVersion: p.scenario.version,
        requiredPassPct: 70,
        notes: `${p.exercise.packCode}: Capstone progression stage ${idx + 1}`,
      })),
      translations: {
        hi: DEFAULT_CURRICULUM_HI_TRANSLATIONS['curr-dssc-capstone']!,
      },
      status: 'PUBLISHED',
      currentVersion: 1,
      publishedVersion: 1,
      createdBy: PACK_AUTHOR_ID,
      createdAt: PACK_CREATED_AT,
      updatedAt: PACK_CREATED_AT,
    },
  ];
}
