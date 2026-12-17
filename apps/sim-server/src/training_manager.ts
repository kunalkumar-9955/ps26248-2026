import crypto from 'node:crypto';
import { SimulationEngine } from '@ps26248/engine';
import type {
  Curriculum,
  LearningObjectiveSpec,
  LocalizedCurriculumTranslation,
  LocalizedExerciseTranslation,
  ObjectiveEvaluation,
  ObjectiveEvidenceItem,
  PlayerRole,
  RoleBriefing,
  Scenario,
  SupportedLanguage,
  TrainingAttempt,
  TrainingExercise,
  TranslationMeta,
} from '@ps26248/schema';
import { db } from './db.js';
import { scenarioManager } from './scenario_manager.js';
import { sessionManager } from './session_manager.js';
import { AARAnalyticsService } from './aar_analytics.js';
import { authService } from './auth/service.js';
import { checkPermission, type AuthUser } from './auth/permissions.js';
import { resolveSessionAccess } from './auth/middleware.js';
import { buildAuthorizedAarReport } from './routes/aar.js';
import { logger } from './logger.js';

const UNCERTAINTY_RE = /(uncertain|unconfirmed|degraded|stale|delay|garble|jam|jammed|loss|alternate|contingency|emergency|fallback|estimate|assume|drift|unverified)/i;
const CONTRADICTION_RE = /(conflict|contradict|spoof|disagree|discrepancy|unverified|verify|corroborat|false|phantom|mismatch)/i;
const STALE_RE = /(stale|old|aged|delay|outdated|latent|intermittent)/i;

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function computeScenarioConfigHash(scenario: Scenario): string {
  const canonical = {
    difficultyPreset: scenario.difficultyPreset,
    maxDurationTicks: scenario.maxDurationTicks,
    mapDims: { width: scenario.map?.width, height: scenario.map?.height },
    entities: (scenario.entities || []).map((e) => ({ id: e.id, type: e.type, side: e.side, position: e.position })),
    commLinks: (scenario.commLinks || []).map((l) => ({ id: l.id, paceTier: l.paceTier, reliability: l.reliability })),
    objectives: (scenario.objectives || []).map((o) => ({ id: o.id, position: o.position, requiredEntityType: o.requiredEntityType })),
    injects: (scenario.injects || []).map((i) => ({ id: i.id, type: i.type, triggerTick: i.triggerTick })),
    probeSchedule: (scenario.probeSchedule || []).map((p) => ({ id: p.id, triggerTick: p.triggerTick })),
    degradationProfile: scenario.degradationProfile,
  };
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex').slice(0, 16);
}

function hydrateExerciseRow(row: any, callerIsStaff: boolean): TrainingExercise {
  const briefings = parseJsonSafe<Record<string, RoleBriefing>>(row.role_briefings_json, {});
  return {
    id: row.id,
    packCode: row.pack_code,
    title: row.title,
    description: row.description,
    domain: row.domain,
    difficultyPreset: row.difficulty_preset,
    expectedDurationMinutes: row.expected_duration_minutes,
    intendedRoles: parseJsonSafe(row.intended_roles_json, ['HQ_COMMANDER']),
    prerequisites: parseJsonSafe(row.prerequisites_json, []),
    scenarioId: row.scenario_id,
    scenarioVersion: row.scenario_version || 1,
    initialSituation: row.initial_situation,
    roleBriefings: briefings,
    communicationConditions: row.communication_conditions,
    timedInjectsSummary: callerIsStaff ? parseJsonSafe(row.timed_injects_summary_json, []) : [],
    decisionOpportunities: callerIsStaff ? parseJsonSafe(row.decision_opportunities_json, []) : [],
    learningObjectives: parseJsonSafe(row.learning_objectives_json, []),
    evaluationCriteria: parseJsonSafe(row.evaluation_criteria_json, []),
    expectedLearningOutcomes: parseJsonSafe(row.expected_learning_outcomes_json, []),
    instructorGuidance: callerIsStaff
      ? row.instructor_guidance
      : '[RESTRICTED: Directing Staff Instructor Guidance Only]',
    debriefingQuestions: parseJsonSafe(row.debriefing_questions_json, []),
    reflectionQuestions: parseJsonSafe(row.reflection_questions_json, []),
    translations: parseJsonSafe<Record<string, LocalizedExerciseTranslation> | undefined>(row.translations_json, undefined),
    isBuiltInPack: Boolean(row.is_built_in_pack),
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function hydrateCurriculumRow(row: any): Curriculum {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    domain: row.domain,
    difficultyPreset: row.difficulty_preset,
    expectedDurationMinutes: row.expected_duration_minutes,
    intendedRoles: parseJsonSafe(row.intended_roles_json, ['HQ_COMMANDER']),
    prerequisites: parseJsonSafe(row.prerequisites_json, []),
    learningObjectives: parseJsonSafe(row.learning_objectives_json, []),
    preExerciseInstructions: row.pre_exercise_instructions,
    postAssessmentQuestions: parseJsonSafe(row.post_assessment_questions_json, []),
    exercises: parseJsonSafe(row.exercises_json, []),
    translations: parseJsonSafe<Record<string, LocalizedCurriculumTranslation> | undefined>(row.translations_json, undefined),
    status: row.status,
    currentVersion: row.current_version || 1,
    publishedVersion: row.published_version ?? null,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function defaultObjectivesForCustomScenario(scenario: Scenario): LearningObjectiveSpec[] {
  return [
    {
      id: `auto-lo-rationale-${scenario.id}`,
      code: 'STD-OBJ-1',
      title: 'Document Command Rationale & Confidence',
      description: 'Record substantive command decisions with calibrated confidence metadata.',
      category: 'RECORD_DECISION_RATIONALE',
      targetRoles: ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER'],
      metric: 'RATIONALE_DEPTH_COUNT',
      operator: '>=',
      threshold: 1,
      minSamples: 1,
      weight: 0.4,
      feedbackOnPass: 'Recorded clear written rationale for operational directives.',
      feedbackOnFail: 'No substantive decision rationale persisted during session.',
    },
    {
      id: `auto-lo-pace-${scenario.id}`,
      code: 'STD-OBJ-2',
      title: 'Apply PACE Fallback & Uncertainty Reporting',
      description: 'Use non-primary bearers or qualify uncertainty when channels degrade.',
      category: 'SELECT_PACE_FALLBACK',
      targetRoles: ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER'],
      metric: 'PACE_FALLBACK_USAGE',
      operator: '>=',
      threshold: 1,
      minSamples: 1,
      weight: 0.3,
      feedbackOnPass: 'Executed fallback PACE transmission under contested comms.',
      feedbackOnFail: 'No Alternate/Contingency/Emergency PACE failover used.',
    },
    {
      id: `auto-lo-coord-${scenario.id}`,
      code: 'STD-OBJ-3',
      title: 'Coordinate Across Assigned Command Roles',
      description: 'Maintain horizontal coordination messaging with peer billets.',
      category: 'COORDINATE_ACROSS_ROLES',
      targetRoles: ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER'],
      metric: 'CROSS_ROLE_COORDINATION_COUNT',
      operator: '>=',
      threshold: 1,
      minSamples: 1,
      weight: 0.3,
      feedbackOnPass: 'Sustained coordination across peer tactical cells.',
      feedbackOnFail: 'No cross-role coordination messages recorded.',
    },
  ];
}

function applyExerciseLocalization(
  ex: TrainingExercise,
  lang: SupportedLanguage = 'en',
  callerIsStaff = false
): TrainingExercise & { translationMeta: TranslationMeta } {
  if (lang === 'en') {
    return {
      ...ex,
      translationMeta: {
        requestedLang: 'en',
        resolvedLocale: 'en',
        fallbackUsed: false,
        fallbackLocale: 'en',
        missingFields: [],
      },
    };
  }

  const tr = ex.translations?.[lang];
  const missingFields: string[] = [];

  const pickStr = (field: string, base: string, trVal?: string): string => {
    if (trVal && trVal.trim().length > 0) return trVal;
    missingFields.push(field);
    return base;
  };
  const pickArr = (field: string, base: string[], trVal?: string[]): string[] => {
    if (trVal && trVal.length > 0) return trVal;
    missingFields.push(field);
    return base;
  };

  const translatedObjectives = ex.learningObjectives.map((lo) => {
    const loTr = tr?.learningObjectives?.[lo.id];
    if (!loTr) {
      missingFields.push(`learningObjectives.${lo.id}`);
      return lo;
    }
    return {
      ...lo,
      title: pickStr(`learningObjectives.${lo.id}.title`, lo.title, loTr.title),
      description: pickStr(`learningObjectives.${lo.id}.description`, lo.description, loTr.description),
      feedbackOnPass: pickStr(`learningObjectives.${lo.id}.feedbackOnPass`, lo.feedbackOnPass, loTr.feedbackOnPass),
      feedbackOnFail: pickStr(`learningObjectives.${lo.id}.feedbackOnFail`, lo.feedbackOnFail, loTr.feedbackOnFail),
    };
  });

  const translatedBriefings: Record<string, RoleBriefing> = {};
  for (const [roleKey, rb] of Object.entries(ex.roleBriefings || {})) {
    const rbTr = tr?.roleBriefings?.[roleKey];
    if (!rbTr) {
      translatedBriefings[roleKey] = rb;
      continue;
    }
    translatedBriefings[roleKey] = {
      ...rb,
      exercisePurpose: rbTr.exercisePurpose || rb.exercisePurpose,
      fictionalBackground: rbTr.fictionalBackground || rb.fictionalBackground,
      authorizedSituation: rbTr.authorizedSituation || rb.authorizedSituation,
      commsProcedures: rbTr.commsProcedures || rb.commsProcedures,
      exerciseRules: rbTr.exerciseRules || rb.exerciseRules,
      interfaceInstructions: rbTr.interfaceInstructions || rb.interfaceInstructions,
      reportingResponsibilities:
        rbTr.reportingResponsibilities && rbTr.reportingResponsibilities.length > 0
          ? rbTr.reportingResponsibilities
          : rb.reportingResponsibilities,
      initialInformationAvailable:
        rbTr.initialInformationAvailable && rbTr.initialInformationAvailable.length > 0
          ? rbTr.initialInformationAvailable
          : rb.initialInformationAvailable,
    };
  }

  return {
    ...ex,
    title: pickStr('title', ex.title, tr?.title),
    description: pickStr('description', ex.description, tr?.description),
    initialSituation: pickStr('initialSituation', ex.initialSituation, tr?.initialSituation),
    communicationConditions: pickStr('communicationConditions', ex.communicationConditions, tr?.communicationConditions),
    expectedLearningOutcomes: pickArr('expectedLearningOutcomes', ex.expectedLearningOutcomes, tr?.expectedLearningOutcomes),
    debriefingQuestions: pickArr('debriefingQuestions', ex.debriefingQuestions, tr?.debriefingQuestions),
    reflectionQuestions: pickArr('reflectionQuestions', ex.reflectionQuestions, tr?.reflectionQuestions),
    instructorGuidance: callerIsStaff
      ? pickStr('instructorGuidance', ex.instructorGuidance, tr?.instructorGuidance)
      : ex.instructorGuidance,
    learningObjectives: translatedObjectives,
    roleBriefings: translatedBriefings,
    translationMeta: {
      requestedLang: lang,
      resolvedLocale: tr?.title ? lang : 'en',
      fallbackUsed: missingFields.length > 0,
      fallbackLocale: 'en',
      missingFields,
    },
  };
}

function applyCurriculumLocalization<T extends Curriculum>(
  curr: T,
  lang: SupportedLanguage = 'en'
): T & { translationMeta: TranslationMeta } {
  if (lang === 'en') {
    return {
      ...curr,
      translationMeta: {
        requestedLang: 'en',
        resolvedLocale: 'en',
        fallbackUsed: false,
        fallbackLocale: 'en',
        missingFields: [],
      },
    };
  }

  const tr = curr.translations?.[lang];
  const missingFields: string[] = [];
  const pickStr = (field: string, base: string, trVal?: string): string => {
    if (trVal && trVal.trim().length > 0) return trVal;
    missingFields.push(field);
    return base;
  };
  const pickArr = (field: string, base: string[], trVal?: string[]): string[] => {
    if (trVal && trVal.length > 0) return trVal;
    missingFields.push(field);
    return base;
  };

  return {
    ...curr,
    title: pickStr('title', curr.title, tr?.title),
    description: pickStr('description', curr.description, tr?.description),
    preExerciseInstructions: pickStr('preExerciseInstructions', curr.preExerciseInstructions, tr?.preExerciseInstructions),
    prerequisites: pickArr('prerequisites', curr.prerequisites, tr?.prerequisites),
    postAssessmentQuestions: pickArr('postAssessmentQuestions', curr.postAssessmentQuestions, tr?.postAssessmentQuestions),
    translationMeta: {
      requestedLang: lang,
      resolvedLocale: tr?.title ? lang : 'en',
      fallbackUsed: missingFields.length > 0,
      fallbackLocale: 'en',
      missingFields,
    },
  };
}

export class TrainingManager {
  private hooksRegistered = false;

  public registerSessionHooks(): void {
    if (this.hooksRegistered) return;
    this.hooksRegistered = true;
    sessionManager.onSessionCompleted((sessionId) => {
      try {
        this.recordCompletionForSession(sessionId);
      } catch (err) {
        logger.warn('AAR', 'AUTO_COMPLETION_EVAL_FAILED', `Error evaluating training objectives on completion of ${sessionId}`, {
          sessionId,
        });
      }
    });
  }

  // ── 1. Exercises & Scenario Packs ───────────────────────────────────────────

  public listExercises(options?: {
    search?: string | undefined;
    domain?: string | undefined;
    difficulty?: string | undefined;
    packsOnly?: boolean | undefined;
    callerIsStaff?: boolean | undefined;
    lang?: SupportedLanguage | undefined;
  }): Array<TrainingExercise & { translationMeta: TranslationMeta }> {
    const isStaff = Boolean(options?.callerIsStaff);
    const lang: SupportedLanguage = options?.lang === 'hi' ? 'hi' : 'en';
    const rows = db
      .prepare('SELECT * FROM training_exercises ORDER BY is_built_in_pack DESC, pack_code ASC, updated_at DESC')
      .all() as any[];

    let results = rows.map((r) => applyExerciseLocalization(hydrateExerciseRow(r, isStaff), lang, isStaff));

    if (options?.packsOnly) {
      results = results.filter((e) => e.isBuiltInPack);
    }
    if (options?.domain && options.domain !== 'ALL') {
      results = results.filter((e) => e.domain === options.domain);
    }
    if (options?.difficulty && options.difficulty !== 'ALL') {
      results = results.filter((e) => e.difficultyPreset === options.difficulty);
    }
    if (options?.search) {
      const q = options.search.toLowerCase();
      results = results.filter(
        (e) =>
          e.title.toLowerCase().includes(q) ||
          e.description.toLowerCase().includes(q) ||
          e.packCode.toLowerCase().includes(q)
      );
    }
    return results;
  }

  public getExercise(
    id: string,
    callerIsStaff = false,
    lang: SupportedLanguage = 'en'
  ): (TrainingExercise & { translationMeta: TranslationMeta }) | null {
    const row = db
      .prepare(
        "SELECT * FROM training_exercises WHERE id = ? OR scenario_id = ? OR UPPER(pack_code) = UPPER(?) OR id = LOWER('ex-' || ?) LIMIT 1"
      )
      .get(id, id, id, id) as any;
    if (!row) return null;
    return applyExerciseLocalization(hydrateExerciseRow(row, callerIsStaff), lang, callerIsStaff);
  }

  public createExercise(author: AuthUser, payload: Partial<TrainingExercise>): TrainingExercise {
    const perm = checkPermission(author, 'MANAGE_CURRICULUM');
    if (!perm.allowed) throw new Error(perm.reason || 'Unauthorized to author training exercises');

    if (!payload.title?.trim() || !payload.scenarioId) {
      throw new Error('Exercise title and scenarioId are required');
    }

    const scn = scenarioManager.getScenario(payload.scenarioId);
    if (!scn) {
      throw new Error(`Linked scenario ${payload.scenarioId} not found`);
    }

    const id = payload.id || `ex-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const roles: PlayerRole[] =
      payload.intendedRoles && payload.intendedRoles.length > 0
        ? payload.intendedRoles
        : ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER'];
    const objectives =
      payload.learningObjectives && payload.learningObjectives.length > 0
        ? payload.learningObjectives
        : defaultObjectivesForCustomScenario(scn);

    const exercise: TrainingExercise = {
      id,
      packCode: payload.packCode || 'CUSTOM',
      title: payload.title.trim(),
      description: payload.description || scn.description,
      domain: payload.domain || 'DEGRADED_COMMUNICATION',
      difficultyPreset: payload.difficultyPreset || scn.difficultyPreset,
      expectedDurationMinutes: payload.expectedDurationMinutes || 25,
      intendedRoles: roles,
      prerequisites: payload.prerequisites || [],
      scenarioId: scn.id,
      scenarioVersion: payload.scenarioVersion || scn.version || 1,
      initialSituation: payload.initialSituation || scn.commandersIntent,
      roleBriefings: payload.roleBriefings || {},
      communicationConditions: payload.communicationConditions || 'Multi-tier PACE links subject to scenario degradation profile.',
      timedInjectsSummary: scn.injects.map((i) => ({
        id: i.id,
        triggerTick: i.triggerTick,
        type: i.type,
        label: i.label,
        description: i.description,
      })),
      decisionOpportunities: payload.decisionOpportunities || [],
      learningObjectives: objectives,
      evaluationCriteria:
        payload.evaluationCriteria ||
        objectives.map((o, idx) => ({
          id: `crit-${idx + 1}`,
          criterion: o.title,
          category: o.category,
          metric: o.metric,
          passingThreshold: `${o.operator} ${o.threshold}`,
          rubricWeight: o.weight,
          description: o.description,
        })),
      expectedLearningOutcomes:
        payload.expectedLearningOutcomes || objectives.map((o) => `Demonstrate proficiency in: ${o.title}`),
      instructorGuidance: payload.instructorGuidance || 'Monitor decision latency and PACE fallback transitions.',
      debriefingQuestions: payload.debriefingQuestions || ['Which information uncertainty factor had greatest impact?'],
      reflectionQuestions: payload.reflectionQuestions || ['What single verification habit will you strengthen next run?'],
      ...(payload.translations ? { translations: payload.translations } : {}),
      isBuiltInPack: false,
      createdBy: author.id,
      createdAt: now,
      updatedAt: now,
    };

    db.prepare(`
      INSERT INTO training_exercises (
        id, pack_code, title, description, domain, difficulty_preset, expected_duration_minutes,
        scenario_id, scenario_version, intended_roles_json, prerequisites_json, initial_situation,
        role_briefings_json, communication_conditions, timed_injects_summary_json,
        decision_opportunities_json, learning_objectives_json, evaluation_criteria_json,
        expected_learning_outcomes_json, instructor_guidance, debriefing_questions_json,
        reflection_questions_json, translations_json, is_built_in_pack, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
    `).run(
      exercise.id,
      exercise.packCode,
      exercise.title,
      exercise.description,
      exercise.domain,
      exercise.difficultyPreset,
      exercise.expectedDurationMinutes,
      exercise.scenarioId,
      exercise.scenarioVersion,
      JSON.stringify(exercise.intendedRoles),
      JSON.stringify(exercise.prerequisites),
      exercise.initialSituation,
      JSON.stringify(exercise.roleBriefings),
      exercise.communicationConditions,
      JSON.stringify(exercise.timedInjectsSummary),
      JSON.stringify(exercise.decisionOpportunities),
      JSON.stringify(exercise.learningObjectives),
      JSON.stringify(exercise.evaluationCriteria),
      JSON.stringify(exercise.expectedLearningOutcomes),
      exercise.instructorGuidance,
      JSON.stringify(exercise.debriefingQuestions),
      JSON.stringify(exercise.reflectionQuestions),
      JSON.stringify(exercise.translations || {}),
      exercise.createdBy,
      exercise.createdAt,
      exercise.updatedAt
    );

    authService.logAudit(author.id, 'TRAINING_EXERCISE_CREATED', 'TRAINING', exercise.id, { title: exercise.title });
    return exercise;
  }

  // ── 2. Instructor Curriculums & Immutable Versioning ────────────────────────

  public listCurriculums(options?: {
    status?: string | undefined;
    search?: string | undefined;
    domain?: string | undefined;
    difficulty?: string | undefined;
    callerIsStaff?: boolean | undefined;
    lang?: SupportedLanguage | undefined;
  }): Array<Curriculum & { translationMeta: TranslationMeta }> {
    const isStaff = Boolean(options?.callerIsStaff);
    const lang: SupportedLanguage = options?.lang === 'hi' ? 'hi' : 'en';
    const rows = db.prepare('SELECT * FROM curriculums ORDER BY updated_at DESC').all() as any[];
    let items = rows.map(hydrateCurriculumRow);

    if (!isStaff) {
      // Non-staff trainees see active published curriculums (if staff is editing a v2 draft, expose the published snapshot)
      items = items
        .filter((c) => c.status !== 'ARCHIVED' && (c.status === 'PUBLISHED' || c.publishedVersion !== null))
        .map((c) => {
          if (c.status !== 'PUBLISHED' && c.publishedVersion !== null) {
            const snapRow = db
              .prepare('SELECT snapshot_json FROM curriculum_versions WHERE curriculum_id = ? AND version = ?')
              .get(c.id, c.publishedVersion) as { snapshot_json: string } | undefined;
            if (snapRow) return JSON.parse(snapRow.snapshot_json) as Curriculum;
          }
          return c;
        });
    } else if (options?.status && options.status !== 'ALL') {
      items = items.filter((c) => c.status === options.status);
    }

    if (options?.domain && options.domain !== 'ALL') {
      items = items.filter((c) => c.domain === options.domain);
    }
    if (options?.difficulty && options.difficulty !== 'ALL') {
      items = items.filter((c) => c.difficultyPreset === options.difficulty);
    }

    const localized = items.map((c) => applyCurriculumLocalization(c, lang));
    if (options?.search) {
      const q = options.search.toLowerCase();
      return localized.filter(
        (c) => c.title.toLowerCase().includes(q) || c.description.toLowerCase().includes(q)
      );
    }

    return localized;
  }

  public getCurriculum(
    id: string,
    options?: { version?: number | undefined; callerIsStaff?: boolean | undefined; lang?: SupportedLanguage | undefined }
  ): (Curriculum & { versions: Array<{ version: number; publishedBy: string; publishedAt: string; changeNotes: string }>; isImmutableSnapshot: boolean; translationMeta: TranslationMeta }) | null {
    const isStaff = Boolean(options?.callerIsStaff);
    const lang: SupportedLanguage = options?.lang === 'hi' ? 'hi' : 'en';
    const row = db.prepare('SELECT * FROM curriculums WHERE id = ?').get(id) as any;
    if (!row) return null;

    if (!isStaff && row.status !== 'PUBLISHED' && row.published_version === null) {
      return null;
    }

    const verRows = db
      .prepare('SELECT version, published_by, published_at, change_notes FROM curriculum_versions WHERE curriculum_id = ? ORDER BY version DESC')
      .all(id) as Array<{ version: number; published_by: string; published_at: string; change_notes: string }>;

    const versions = verRows.map((v) => ({
      version: v.version,
      publishedBy: v.published_by,
      publishedAt: v.published_at,
      changeNotes: v.change_notes || '',
    }));

    if (options?.version !== undefined) {
      const snapRow = db
        .prepare('SELECT snapshot_json FROM curriculum_versions WHERE curriculum_id = ? AND version = ?')
        .get(id, options.version) as { snapshot_json: string } | undefined;
      if (!snapRow) return null;
      const snap = JSON.parse(snapRow.snapshot_json) as Curriculum;
      return { ...applyCurriculumLocalization(snap, lang), versions, isImmutableSnapshot: true };
    }

    const curr = hydrateCurriculumRow(row);
    // If trainee requests a curriculum currently edited as DRAFT after an earlier publish, serve last published snapshot
    if (!isStaff && curr.status !== 'PUBLISHED' && curr.publishedVersion !== null) {
      const pubSnap = db
        .prepare('SELECT snapshot_json FROM curriculum_versions WHERE curriculum_id = ? AND version = ?')
        .get(id, curr.publishedVersion) as { snapshot_json: string } | undefined;
      if (pubSnap) {
        return { ...applyCurriculumLocalization(JSON.parse(pubSnap.snapshot_json) as Curriculum, lang), versions, isImmutableSnapshot: true };
      }
    }

    return { ...applyCurriculumLocalization(curr, lang), versions, isImmutableSnapshot: false };
  }

  public createCurriculum(author: AuthUser, payload: Partial<Curriculum>): Curriculum {
    const perm = checkPermission(author, 'MANAGE_CURRICULUM');
    if (!perm.allowed) throw new Error(perm.reason || 'Unauthorized to create curriculum');

    if (!payload.title || !payload.title.trim()) {
      throw new Error('Curriculum title is required');
    }

    const id = `curr-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const exercises = (payload.exercises || []).map((ex, idx) => {
      const foundEx = this.getExercise(ex.exerciseId || ex.scenarioId, true);
      const scenarioId = ex.scenarioId || foundEx?.scenarioId;
      if (!scenarioId || !scenarioManager.getScenario(scenarioId)) {
        throw new Error(`Curriculum exercise reference missing or invalid scenario: ${ex.exerciseId || ex.scenarioId}`);
      }
      return {
        orderIndex: typeof ex.orderIndex === 'number' ? ex.orderIndex : idx,
        exerciseId: foundEx?.id || ex.exerciseId || scenarioId,
        scenarioId,
        scenarioVersion: ex.scenarioVersion || foundEx?.scenarioVersion || 1,
        requiredPassPct: ex.requiredPassPct ?? 65,
        ...(ex.notes ? { notes: ex.notes } : {}),
      };
    });

    exercises.sort((a, b) => a.orderIndex - b.orderIndex);

    const curriculum: Curriculum = {
      id,
      title: payload.title.trim(),
      description: payload.description?.trim() || 'Instructor-designed degraded-communication training curriculum.',
      domain: payload.domain || 'DEGRADED_COMMUNICATION',
      difficultyPreset: payload.difficultyPreset || 'CONTESTED',
      expectedDurationMinutes: payload.expectedDurationMinutes || 60,
      intendedRoles:
        payload.intendedRoles && payload.intendedRoles.length > 0
          ? payload.intendedRoles
          : ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER'],
      prerequisites: payload.prerequisites || [],
      learningObjectives: payload.learningObjectives || [],
      preExerciseInstructions:
        payload.preExerciseInstructions || 'Review your assigned billet briefing before starting each module.',
      postAssessmentQuestions:
        payload.postAssessmentQuestions || ['Summarize lessons learned under communication degradation.'],
      exercises,
      ...(payload.translations ? { translations: payload.translations } : {}),
      status: 'DRAFT',
      currentVersion: 1,
      publishedVersion: null,
      createdBy: author.id,
      createdAt: now,
      updatedAt: now,
    };

    db.prepare(`
      INSERT INTO curriculums (
        id, title, description, domain, difficulty_preset, expected_duration_minutes,
        intended_roles_json, prerequisites_json, learning_objectives_json, pre_exercise_instructions,
        post_assessment_questions_json, exercises_json, translations_json, status, current_version, published_version,
        created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      curriculum.id,
      curriculum.title,
      curriculum.description,
      curriculum.domain,
      curriculum.difficultyPreset,
      curriculum.expectedDurationMinutes,
      JSON.stringify(curriculum.intendedRoles),
      JSON.stringify(curriculum.prerequisites),
      JSON.stringify(curriculum.learningObjectives),
      curriculum.preExerciseInstructions,
      JSON.stringify(curriculum.postAssessmentQuestions),
      JSON.stringify(curriculum.exercises),
      JSON.stringify(curriculum.translations || {}),
      curriculum.status,
      curriculum.currentVersion,
      curriculum.publishedVersion,
      curriculum.createdBy,
      curriculum.createdAt,
      curriculum.updatedAt
    );

    authService.logAudit(author.id, 'CURRICULUM_CREATED', 'CURRICULUM', curriculum.id, { title: curriculum.title });
    return curriculum;
  }

  /**
   * Editing a previously published curriculum NEVER mutates published snapshots in `curriculum_versions`.
   * Instead it transitions the working copy to DRAFT with an incremented `currentVersion`.
   */
  public updateCurriculum(id: string, author: AuthUser, updates: Partial<Curriculum>): Curriculum {
    const perm = checkPermission(author, 'MANAGE_CURRICULUM');
    if (!perm.allowed) throw new Error(perm.reason || 'Unauthorized to edit curriculum');

    const row = db.prepare('SELECT * FROM curriculums WHERE id = ?').get(id) as any;
    if (!row) throw new Error('Curriculum not found');
    if (row.created_by !== author.id && author.systemRole !== 'ADMIN') {
      throw new Error('Only the authoring instructor or administrator may modify this curriculum');
    }
    if (row.status === 'ARCHIVED') {
      throw new Error('Archived curriculums are read-only; restore or duplicate before editing.');
    }

    const existing = hydrateCurriculumRow(row);
    const now = new Date().toISOString();

    const exercises = (updates.exercises !== undefined ? updates.exercises : existing.exercises).map((ex, idx) => {
      const foundEx = this.getExercise(ex.exerciseId || ex.scenarioId, true);
      const scenarioId = ex.scenarioId || foundEx?.scenarioId;
      if (!scenarioId || !scenarioManager.getScenario(scenarioId)) {
        throw new Error(`Invalid exercise/scenario reference: ${ex.exerciseId || ex.scenarioId}`);
      }
      return {
        orderIndex: typeof ex.orderIndex === 'number' ? ex.orderIndex : idx,
        exerciseId: foundEx?.id || ex.exerciseId || scenarioId,
        scenarioId,
        scenarioVersion: ex.scenarioVersion || foundEx?.scenarioVersion || 1,
        requiredPassPct: ex.requiredPassPct ?? 65,
        ...(ex.notes ? { notes: ex.notes } : {}),
      };
    });
    exercises.sort((a, b) => a.orderIndex - b.orderIndex);

    // If curriculum already has a published version, force new working draft version so prior published snapshots remain immutable
    const nextWorkingVersion =
      existing.publishedVersion !== null && existing.currentVersion <= existing.publishedVersion
        ? existing.publishedVersion + 1
        : existing.currentVersion;

    const updated: Curriculum = {
      ...existing,
      title: updates.title?.trim() || existing.title,
      description: updates.description !== undefined ? updates.description.trim() : existing.description,
      domain: updates.domain || existing.domain,
      difficultyPreset: updates.difficultyPreset || existing.difficultyPreset,
      expectedDurationMinutes: updates.expectedDurationMinutes ?? existing.expectedDurationMinutes,
      intendedRoles: updates.intendedRoles || existing.intendedRoles,
      prerequisites: updates.prerequisites || existing.prerequisites,
      learningObjectives: updates.learningObjectives || existing.learningObjectives,
      preExerciseInstructions: updates.preExerciseInstructions ?? existing.preExerciseInstructions,
      postAssessmentQuestions: updates.postAssessmentQuestions || existing.postAssessmentQuestions,
      exercises,
      ...(updates.translations !== undefined
        ? { translations: updates.translations }
        : existing.translations
        ? { translations: existing.translations }
        : {}),
      status: 'DRAFT',
      currentVersion: nextWorkingVersion,
      publishedVersion: existing.publishedVersion,
      updatedAt: now,
    };

    db.prepare(`
      UPDATE curriculums SET
        title = ?, description = ?, domain = ?, difficulty_preset = ?, expected_duration_minutes = ?,
        intended_roles_json = ?, prerequisites_json = ?, learning_objectives_json = ?,
        pre_exercise_instructions = ?, post_assessment_questions_json = ?, exercises_json = ?, translations_json = ?,
        status = ?, current_version = ?, updated_at = ?
      WHERE id = ?
    `).run(
      updated.title,
      updated.description,
      updated.domain,
      updated.difficultyPreset,
      updated.expectedDurationMinutes,
      JSON.stringify(updated.intendedRoles),
      JSON.stringify(updated.prerequisites),
      JSON.stringify(updated.learningObjectives),
      updated.preExerciseInstructions,
      JSON.stringify(updated.postAssessmentQuestions),
      JSON.stringify(updated.exercises),
      JSON.stringify(updated.translations || {}),
      updated.status,
      updated.currentVersion,
      now,
      id
    );

    authService.logAudit(author.id, 'CURRICULUM_UPDATED', 'CURRICULUM', id, { currentVersion: updated.currentVersion });
    return updated;
  }

  public publishCurriculum(
    id: string,
    author: AuthUser,
    changeNotes?: string
  ): { publishedVersion: number; curriculum: Curriculum } {
    const perm = checkPermission(author, 'MANAGE_CURRICULUM');
    if (!perm.allowed) throw new Error(perm.reason || 'Unauthorized to publish curriculum');

    const row = db.prepare('SELECT * FROM curriculums WHERE id = ?').get(id) as any;
    if (!row) throw new Error('Curriculum not found');
    if (row.status === 'ARCHIVED') {
      throw new Error('Cannot publish an archived curriculum; restore it first');
    }

    const curr = hydrateCurriculumRow(row);
    if (!curr.exercises || curr.exercises.length === 0) {
      throw new Error('Cannot publish curriculum: add at least one exercise before publishing');
    }

    for (const item of curr.exercises) {
      const scn = scenarioManager.getScenario(item.scenarioId);
      if (!scn) {
        throw new Error(`Cannot publish curriculum: referenced scenario ${item.scenarioId} does not exist`);
      }
      const val = scenarioManager.validateScenario(scn);
      if (!val.valid) {
        throw new Error(`Referenced scenario "${scn.name}" has blocking validation errors: ${val.errors.map((e) => e.message).join('; ')}`);
      }
    }

    const versionToPublish =
      curr.publishedVersion !== null && curr.currentVersion <= curr.publishedVersion
        ? curr.publishedVersion + 1
        : curr.currentVersion;

    const alreadyPublished = db
      .prepare('SELECT id FROM curriculum_versions WHERE curriculum_id = ? AND version = ?')
      .get(id, versionToPublish);
    if (alreadyPublished) {
      throw new Error(`Published curriculum version v${versionToPublish} is immutable and already exists.`);
    }

    const now = new Date().toISOString();
    const publishedSnap: Curriculum = {
      ...curr,
      status: 'PUBLISHED',
      currentVersion: versionToPublish,
      publishedVersion: versionToPublish,
      updatedAt: now,
    };

    const verId = `cver-${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(`
      INSERT INTO curriculum_versions (id, curriculum_id, version, snapshot_json, published_by, published_at, change_notes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(verId, id, versionToPublish, JSON.stringify(publishedSnap), author.id, now, changeNotes || `Published curriculum v${versionToPublish}`);

    db.prepare(`
      UPDATE curriculums SET status = 'PUBLISHED', current_version = ?, published_version = ?, updated_at = ?
      WHERE id = ?
    `).run(versionToPublish, versionToPublish, now, id);

    authService.logAudit(author.id, 'CURRICULUM_PUBLISHED', 'CURRICULUM', id, { version: versionToPublish });
    return { publishedVersion: versionToPublish, curriculum: publishedSnap };
  }

  public duplicateCurriculum(id: string, author: AuthUser, newTitle?: string): Curriculum {
    const src = this.getCurriculum(id, { callerIsStaff: true });
    if (!src) throw new Error('Source curriculum not found');
    return this.createCurriculum(author, {
      title: newTitle || `Copy of ${src.title}`,
      description: src.description,
      domain: src.domain,
      difficultyPreset: src.difficultyPreset,
      expectedDurationMinutes: src.expectedDurationMinutes,
      intendedRoles: src.intendedRoles,
      prerequisites: src.prerequisites,
      learningObjectives: src.learningObjectives,
      preExerciseInstructions: src.preExerciseInstructions,
      postAssessmentQuestions: src.postAssessmentQuestions,
      exercises: src.exercises,
      ...(src.translations ? { translations: src.translations } : {}),
    });
  }

  public archiveCurriculum(id: string, author: AuthUser): Curriculum {
    const perm = checkPermission(author, 'MANAGE_CURRICULUM');
    if (!perm.allowed) throw new Error(perm.reason || 'Unauthorized to archive curriculum');
    const row = db.prepare('SELECT * FROM curriculums WHERE id = ?').get(id) as any;
    if (!row) throw new Error('Curriculum not found');
    const now = new Date().toISOString();
    db.prepare("UPDATE curriculums SET status = 'ARCHIVED', updated_at = ? WHERE id = ?").run(now, id);
    authService.logAudit(author.id, 'CURRICULUM_ARCHIVED', 'CURRICULUM', id);
    return hydrateCurriculumRow(db.prepare('SELECT * FROM curriculums WHERE id = ?').get(id));
  }

  public restoreCurriculum(id: string, author: AuthUser): Curriculum {
    const perm = checkPermission(author, 'MANAGE_CURRICULUM');
    if (!perm.allowed) throw new Error(perm.reason || 'Unauthorized to restore curriculum');
    const row = db.prepare('SELECT * FROM curriculums WHERE id = ?').get(id) as any;
    if (!row) throw new Error('Curriculum not found');
    const restoredStatus = row.published_version !== null && row.current_version === row.published_version ? 'PUBLISHED' : 'DRAFT';
    const now = new Date().toISOString();
    db.prepare('UPDATE curriculums SET status = ?, updated_at = ? WHERE id = ?').run(restoredStatus, now, id);
    return hydrateCurriculumRow(db.prepare('SELECT * FROM curriculums WHERE id = ?').get(id));
  }

  // ── 3. Role-Scoped Pre-Exercise Briefing ──────────────────────────────────

  public getRoleBriefing(
    targetId: string,
    user: AuthUser,
    options?: { sessionId?: string | undefined; roomId?: string | undefined; lang?: SupportedLanguage | undefined }
  ) {
    const lang: SupportedLanguage = options?.lang === 'hi' ? 'hi' : 'en';
    let verifiedRole: PlayerRole = user.defaultRole;
    let exercise: (TrainingExercise & { translationMeta?: TranslationMeta }) | null = null;
    let scenario: Scenario | null = null;
    let isStaff = user.systemRole === 'INSTRUCTOR' || user.systemRole === 'ADMIN';

    if (options?.sessionId) {
      const access = resolveSessionAccess(user, options.sessionId);
      if (!access.allowed) {
        throw new Error(`UNAUTHORIZED: ${access.reason || 'Not a member of this session'}`);
      }
      verifiedRole = access.effectiveRole;
      isStaff = access.isInstructorOrDirector || access.isAdmin;

      const sRow = db.prepare('SELECT * FROM sessions WHERE id = ?').get(options.sessionId) as any;
      if (sRow) {
        if (sRow.exercise_id) exercise = this.getExercise(sRow.exercise_id, isStaff, lang);
        if (!exercise) exercise = this.getExercise(sRow.scenario_id, isStaff, lang);
        if (sRow.scenario_snapshot_json) scenario = parseJsonSafe<Scenario | null>(sRow.scenario_snapshot_json, null);
        if (!scenario) scenario = scenarioManager.getScenario(sRow.scenario_id);
      }
    } else if (options?.roomId) {
      const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(options.roomId) as any;
      if (!room) throw new Error('Room not found');
      const member = db
        .prepare('SELECT assigned_role FROM room_members WHERE room_id = ? AND user_id = ?')
        .get(options.roomId, user.id) as { assigned_role: PlayerRole } | undefined;

      if (!member && room.creator_id !== user.id && !isStaff) {
        throw new Error('UNAUTHORIZED: Cross-room briefing access denied');
      }
      if (member) {
        verifiedRole = member.assigned_role;
      }
      if (room.exercise_id) exercise = this.getExercise(room.exercise_id, isStaff, lang);
      if (!exercise) exercise = this.getExercise(room.scenario_id, isStaff, lang);
      scenario = scenarioManager.getScenario(room.scenario_id);
    } else {
      exercise = this.getExercise(targetId, isStaff, lang);
      scenario = exercise ? scenarioManager.getScenario(exercise.scenarioId) : scenarioManager.getScenario(targetId);
    }

    if (!exercise && !scenario) {
      throw new Error('Training exercise or scenario not found');
    }

    const fallbackBriefing: RoleBriefing = {
      role: verifiedRole,
      callsign: verifiedRole,
      exercisePurpose: exercise?.description || scenario?.description || 'Decision-making training under contested communications.',
      fictionalBackground:
        exercise?.initialSituation || scenario?.commandersIntent || 'Execute commander directives with auditable verification.',
      authorizedSituation:
        verifiedRole === 'OBSERVER'
          ? 'Observer access authorized for status review without trainee radio streams or instructor injects.'
          : scenario?.commandersIntent || 'Preserve force readiness and communicate information uncertainty clearly.',
      commsProcedures:
        exercise?.communicationConditions || 'Follow PACE plan: PRIMARY -> ALTERNATE -> CONTINGENCY -> EMERGENCY.',
      exerciseRules:
        'Record written rationale and calibrated confidence on all decisions. Ground truth remains withheld from trainee perspectives.',
      interfaceInstructions:
        'Use Tactical Map to monitor belief tracks and track age; Comms Net for PACE messaging; Diagnosis Panel for fault hypotheses.',
      reportingResponsibilities: [
        'Transmit structured sitreps identifying stale or conflicting reports',
        'Switch PACE channels promptly during primary link disruptions',
      ],
      initialInformationAvailable: [
        `Assigned tactical role: ${verifiedRole}`,
        ...(scenario?.entities
          ?.filter((e) => e.side === 'BLUE' && (isStaff || verifiedRole === 'HQ_COMMANDER' || e.assignedPlayerId === verifiedRole))
          .slice(0, 6)
          .map((e) => `Unit ${e.displayName || e.id} (${e.type}) ready near grid (${e.position.x}, ${e.position.y})`) || []),
      ],
    };

    const roleSpecificBriefing = exercise?.roleBriefings?.[verifiedRole] || fallbackBriefing;

    // Strict ground-truth redaction: trainees & observers ONLY receive their own authorized role briefing
    return {
      exerciseId: exercise?.id || scenario?.id,
      packCode: exercise?.packCode || 'CUSTOM',
      exerciseTitle: exercise?.title || scenario?.name,
      domain: exercise?.domain || 'DEGRADED_COMMUNICATION',
      difficultyPreset: exercise?.difficultyPreset || scenario?.difficultyPreset || 'CONTESTED',
      expectedDurationMinutes: exercise?.expectedDurationMinutes || 25,
      assignedRole: verifiedRole,
      intendedRoles: exercise?.intendedRoles || ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER'],
      prerequisites: exercise?.prerequisites || [],
      learningObjectives: (exercise?.learningObjectives || []).map((lo) => ({
        id: lo.id,
        code: lo.code,
        title: lo.title,
        description: lo.description,
        category: lo.category,
      })),
      briefing: roleSpecificBriefing,
      briefingScope: isStaff ? 'INSTRUCTOR_FULL' : `ROLE_RESTRICTED:${verifiedRole}`,
      translationMeta: exercise?.translationMeta || {
        requestedLang: lang,
        resolvedLocale: 'en',
        fallbackUsed: lang !== 'en',
        fallbackLocale: 'en',
        missingFields: lang !== 'en' ? ['customScenarioBriefing'] : [],
      },
      ...(isStaff && exercise
        ? {
            instructorGuidance: exercise.instructorGuidance,
            timedInjectsSummary: exercise.timedInjectsSummary,
            allRoleBriefings: exercise.roleBriefings,
          }
        : {}),
    };
  }

  // ── 4. Disposable Validation & Preview Engine ───────────────────────────────

  public validateAndPreview(options: {
    scenarioId?: string | undefined;
    scenario?: Scenario | undefined;
    exerciseId?: string | undefined;
    seed?: string | undefined;
    ticks?: number | undefined;
  }) {
    let scenario: Scenario | null = options.scenario || null;
    if (!scenario && options.scenarioId) {
      scenario = scenarioManager.getScenario(options.scenarioId);
    }
    if (!scenario && options.exerciseId) {
      const ex = this.getExercise(options.exerciseId, true);
      if (ex) scenario = scenarioManager.getScenario(ex.scenarioId);
    }
    if (!scenario) {
      throw new Error('Scenario or exercise not found for preview');
    }

    const validation = scenarioManager.validateScenario(scenario);
    const exercise = options.exerciseId
      ? this.getExercise(options.exerciseId, true)
      : this.getExercise(scenario.id, true);

    const trainingErrors: Array<{ section: string; field: string; message: string; severity: 'BLOCKING' | 'WARNING' }> = [];
    if (exercise) {
      for (const lo of exercise.learningObjectives) {
        if (!lo.code || !lo.title || !lo.metric) {
          trainingErrors.push({ section: 'objectives', field: lo.id, message: `Objective ${lo.id} missing metric or evaluation rules`, severity: 'BLOCKING' });
        }
        if (lo.metric === 'DIAGNOSIS_ACCURACY' && (scenario.injects || []).length === 0) {
          trainingErrors.push({
            section: 'objectives',
            field: lo.id,
            message: `Objective ${lo.code} evaluates fault diagnosis, but scenario defines 0 disruption injects`,
            severity: 'WARNING',
          });
        }
      }
    }

    const allErrors = [...validation.errors, ...trainingErrors.filter((e) => e.severity === 'BLOCKING')];
    const allWarnings = [...validation.warnings, ...trainingErrors.filter((e) => e.severity === 'WARNING')];

    if (allErrors.length > 0) {
      return {
        valid: false,
        playable: false,
        errors: allErrors,
        warnings: allWarnings,
        zeroProductionWrites: true,
        preview: null,
      };
    }

    const previewTicks = Math.max(5, Math.min(80, Number(options.ticks) || 25));
    const seed = options.seed || 'preview-sandbox-9001';
    const roles: PlayerRole[] = exercise?.intendedRoles || ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER'];

    // Disposable sandbox engine (`isReplayMode = true`) — writes NOTHING to SQLite
    const engine = new SimulationEngine(scenario, roles, seed, true);
    engine.start('disposable-preview-session');

    const triggeredInjects: Array<{ tick: number; type: string; summary: string }> = [];
    for (let t = 0; t < previewTicks; t++) {
      const res = engine.tick('disposable-preview-session');
      for (const ev of res.events) {
        if (ev.type === 'INJECT_TRIGGERED') {
          triggeredInjects.push({
            tick: ev.tick,
            type: String((ev.payload as any)?.injectType || 'INJECT'),
            summary: String((ev.payload as any)?.description || ev.type),
          });
        }
      }
    }

    const finalLinks = engine.getCommGraph().getAllLinks();
    const objectivesStatus = engine.getObjectivesStatus();

    return {
      valid: true,
      playable: true,
      errors: allErrors,
      warnings: allWarnings,
      zeroProductionWrites: true,
      preview: {
        scenarioId: scenario.id,
        scenarioName: scenario.name,
        seed,
        ticksExecuted: previewTicks,
        entitiesCount: engine.getGroundTruthEntities().length,
        triggeredInjects,
        objectivesStatus,
        commLinksSample: finalLinks.map((l) => ({
          id: l.id,
          paceTier: l.paceTier,
          status: l.status,
          jammingLevel: l.jammingLevel ?? 0,
        })),
      },
    };
  }

  // ── 5. Evidence-Backed Objective Evaluation ─────────────────────────────────

  private evaluateSingleObjective(
    lo: LearningObjectiveSpec,
    ctx: {
      sessionId: string;
      userId: string;
      role: PlayerRole;
      decisions: any[];
      sentMessages: any[];
      diagnoses: any[];
      probes: any[];
      injects: any[];
      simEvents: any[];
      metrics: ReturnType<typeof AARAnalyticsService.computeIndividualMetrics>;
      outcomeTelemetry: ReturnType<typeof AARAnalyticsService.getSessionOutcomeTelemetry>;
      currentTick: number;
    }
  ): ObjectiveEvaluation {
    const {
      sessionId,
      userId,
      role,
      decisions,
      sentMessages,
      diagnoses,
      probes,
      injects,
      simEvents,
      metrics,
      outcomeTelemetry,
      currentTick,
    } = ctx;

    const evidence: ObjectiveEvidenceItem[] = [];
    let measuredNum: number | null = null;
    let measuredLabel = 'N/A';
    let sampleCount = 0;
    let scorePct: number | null = null;

    switch (lo.metric) {
      case 'RATIONALE_DEPTH_COUNT': {
        const substantive = decisions.filter((d) => String(d.rationale || '').trim().length >= 12);
        sampleCount = decisions.length;
        measuredNum = substantive.length;
        measuredLabel = `${substantive.length} substantive order(s)`;
        scorePct = lo.threshold > 0 ? Math.min(100, Math.round((substantive.length / lo.threshold) * 100)) : 100;
        for (const d of substantive.slice(0, 5)) {
          evidence.push({ type: 'DECISION', id: d.id, tick: d.tick, summary: `${d.decisionType}: ${String(d.rationale).slice(0, 80)}` });
        }
        break;
      }

      case 'PACE_FALLBACK_USAGE': {
        const fallbackMsgs = sentMessages.filter(
          (m) => m.pace_tier && m.pace_tier !== 'PRIMARY'
        );
        const paceEvents = simEvents.filter((e) => e.eventType === 'PACE_SWITCHED' && (!e.actorId || e.actorId === role));
        sampleCount = sentMessages.length + paceEvents.length;
        measuredNum = fallbackMsgs.length + paceEvents.length;
        measuredLabel = `${measuredNum} fallback PACE TX (${fallbackMsgs.map((m) => m.pace_tier).join(', ') || 'none'})`;
        scorePct = lo.threshold > 0 ? Math.min(100, Math.round((measuredNum / lo.threshold) * 100)) : 100;
        for (const m of fallbackMsgs.slice(0, 5)) {
          evidence.push({ type: 'MESSAGE', id: m.id, tick: m.sent_at_tick, summary: `PACE ${m.pace_tier} -> ${m.to_role} (${m.status})` });
        }
        break;
      }

      case 'CROSS_ROLE_COORDINATION_COUNT': {
        const peers = new Set(sentMessages.filter((m) => m.to_role && m.to_role !== role).map((m) => m.to_role));
        sampleCount = sentMessages.length;
        measuredNum = peers.size;
        measuredLabel = `${peers.size} unique peer role(s) contacted`;
        scorePct = lo.threshold > 0 ? Math.min(100, Math.round((peers.size / lo.threshold) * 100)) : 100;
        for (const m of sentMessages.slice(0, 5)) {
          evidence.push({ type: 'MESSAGE', id: m.id, tick: m.sent_at_tick, summary: `Coordinated with ${m.to_role} via ${m.pace_tier || 'PRIMARY'}` });
        }
        break;
      }

      case 'DIAGNOSIS_ACCURACY': {
        const faultOccurred =
          injects.some((i) => ['JAM', 'EW_JAMMING', 'CYBER_ATTACK', 'COMM_LOSS', 'COMM_JAM', 'PACE_FAILURE'].includes(i.type)) ||
          simEvents.some((e) => ['JAMMING_TRIGGERED', 'COMM_DEGRADED', 'INJECT_TRIGGERED'].includes(e.eventType));
        sampleCount = diagnoses.length;
        if (diagnoses.length === 0 && !faultOccurred) {
          scorePct = null;
          measuredLabel = 'No outage injects encountered or diagnoses submitted';
        } else {
          const correctCount = diagnoses.filter((d) => d.isCorrect).length;
          const acc = diagnoses.length > 0 ? correctCount / diagnoses.length : 0;
          measuredNum = Math.round(acc * 100) / 100;
          measuredLabel = `${correctCount}/${diagnoses.length} accurate diagnoses (${Math.round(acc * 100)}%)`;
          scorePct = Math.round(acc * 100);
          sampleCount = Math.max(sampleCount, faultOccurred ? 1 : 0);
          for (const d of diagnoses.slice(0, 5)) {
            evidence.push({
              type: 'DIAGNOSIS',
              id: d.id,
              tick: d.tick,
              summary: `${d.suspectedCause} -> ${d.isCorrect ? 'VERIFIED' : 'INCORRECT'}`,
            });
          }
        }
        break;
      }

      case 'CONTRADICTION_RECOGNITION_RATE': {
        const flaggedDecs = decisions.filter(
          (d) =>
            (d.rationaleTags || []).includes('CONFLICTING_REPORTS') ||
            CONTRADICTION_RE.test(d.rationale || '') ||
            (d.confidence <= 0.7 && d.rationale.length >= 10)
        );
        const flaggedMsgs = sentMessages.filter((m) => CONTRADICTION_RE.test(m.content || ''));
        sampleCount = decisions.length + sentMessages.length;
        if (sampleCount > 0) {
          const ratio = Math.min(1, (flaggedDecs.length + flaggedMsgs.length) / Math.max(1, decisions.length));
          measuredNum = Math.round(ratio * 100) / 100;
          measuredLabel = `${flaggedDecs.length} flagged order(s), ${flaggedMsgs.length} verification TX (${Math.round(ratio * 100)}%)`;
          scorePct = Math.min(100, Math.round((ratio / Math.max(0.01, lo.threshold)) * 100));
          for (const d of flaggedDecs.slice(0, 3)) {
            evidence.push({ type: 'DECISION', id: d.id, tick: d.tick, summary: `Verification rationale: ${String(d.rationale).slice(0, 80)}` });
          }
          for (const m of flaggedMsgs.slice(0, 2)) {
            evidence.push({ type: 'MESSAGE', id: m.id, tick: m.sent_at_tick, summary: `Verification query -> ${m.to_role}` });
          }
        }
        break;
      }

      case 'STALE_DECISION_CARE': {
        const staleOrVerifiedDecs = decisions.filter(
          (d) => d.informationAgeSecs >= 6 || STALE_RE.test(d.rationale || '')
        );
        sampleCount = decisions.length;
        if (decisions.length > 0) {
          const careful = staleOrVerifiedDecs.filter((d) => d.confidence <= 0.78 || STALE_RE.test(d.rationale || ''));
          const ratio = staleOrVerifiedDecs.length > 0
            ? careful.length / staleOrVerifiedDecs.length
            : decisions.some((d) => d.confidence <= 0.85) ? 0.75 : 0.4;
          measuredNum = Math.round(ratio * 100) / 100;
          measuredLabel = `${Math.round(ratio * 100)}% calibrated/stale-aware decisions`;
          scorePct = Math.round(ratio * 100);
          for (const d of careful.slice(0, 4)) {
            evidence.push({ type: 'DECISION', id: d.id, tick: d.tick, summary: `Age=${d.informationAgeSecs}s, conf=${d.confidence}` });
          }
        }
        break;
      }

      case 'CALIBRATION_ACCURACY': {
        const calMetric = metrics.find((m) => m.metricId === 'CONFIDENCE_VS_CORRECTNESS');
        sampleCount = decisions.length;
        if (calMetric && calMetric.value !== null && calMetric.status === 'AVAILABLE') {
          const ratio = Math.max(0, Math.min(1, 1 - Number(calMetric.value)));
          measuredNum = Math.round(ratio * 100) / 100;
          measuredLabel = `${Math.round(ratio * 100)}% calibration accuracy (${calMetric.displayValue})`;
          scorePct = Math.round(ratio * 100);
          for (const d of decisions.slice(0, 4)) {
            evidence.push({ type: 'DECISION', id: d.id, tick: d.tick, summary: `Conf=${d.confidence}, InfoQual=${d.informationQuality}` });
          }
        } else if (decisions.length > 0) {
          const avgDiff =
            decisions.reduce((sum, d) => sum + Math.abs(Number(d.confidence ?? 0.5) - Number(d.informationQuality ?? 0.5)), 0) /
            decisions.length;
          const ratio = Math.max(0, Math.min(1, 1 - avgDiff));
          measuredNum = Math.round(ratio * 100) / 100;
          measuredLabel = `${Math.round(ratio * 100)}% confidence vs info-quality alignment`;
          scorePct = Math.round(ratio * 100);
          for (const d of decisions.slice(0, 4)) {
            evidence.push({ type: 'DECISION', id: d.id, tick: d.tick, summary: `Conf=${d.confidence}, InfoQual=${d.informationQuality}` });
          }
        }
        break;
      }

      case 'UNCERTAINTY_COMM_RATE': {
        const totalComms = sentMessages.length + decisions.length;
        sampleCount = totalComms;
        if (totalComms > 0) {
          const qualified =
            sentMessages.filter((m) => UNCERTAINTY_RE.test(m.content || '')).length +
            decisions.filter((d) => UNCERTAINTY_RE.test(d.rationale || '') || d.confidence < 0.85).length;
          const ratio = qualified / totalComms;
          measuredNum = Math.round(ratio * 100) / 100;
          measuredLabel = `${qualified}/${totalComms} communications noted uncertainty (${Math.round(ratio * 100)}%)`;
          scorePct = Math.min(100, Math.round((ratio / Math.max(0.01, lo.threshold)) * 100));
          for (const m of sentMessages.filter((m) => UNCERTAINTY_RE.test(m.content || '')).slice(0, 3)) {
            evidence.push({ type: 'MESSAGE', id: m.id, tick: m.sent_at_tick, summary: String(m.content).slice(0, 80) });
          }
        }
        break;
      }

      case 'SAGAT_ACCURACY_AVG': {
        sampleCount = probes.length;
        if (probes.length > 0) {
          const avg = probes.reduce((sum, p) => sum + Number(p.score || 0), 0) / probes.length;
          measuredNum = Math.round(avg * 100) / 100;
          measuredLabel = `${Math.round(avg * 100)}% across ${probes.length} SAGAT probe(s)`;
          scorePct = Math.round(avg * 100);
          for (const p of probes.slice(0, 4)) {
            evidence.push({ type: 'PROBE', id: p.id, tick: p.tick, summary: `SAGAT L${p.level}: score=${Math.round((p.score || 0) * 100)}%` });
          }
        } else {
          measuredLabel = 'No SAGAT probe responses recorded';
        }
        break;
      }

      case 'DECISION_LATENCY_MAX_SECS': {
        const latMetric = metrics.find((m) => m.metricId === 'DECISION_LATENCY');
        sampleCount = decisions.length;
        if (latMetric && latMetric.value !== null && latMetric.status === 'AVAILABLE') {
          const meanSec = Number(latMetric.value);
          measuredNum = meanSec;
          measuredLabel = `${meanSec.toFixed(1)}s mean decision latency`;
          scorePct =
            meanSec <= lo.threshold
              ? 100
              : Math.max(10, Math.round((lo.threshold / Math.max(1, meanSec)) * 100));
          for (const d of decisions.slice(0, 4)) {
            evidence.push({ type: 'DECISION', id: d.id, tick: d.tick, summary: `Latency=${d.decisionLatencySecs}s (${d.decisionType})` });
          }
        } else if (decisions.length > 0) {
          const tickLatencies = decisions.map((d) => Math.max(1, Number(d.decisionLatencySecs ?? d.tick ?? 5)));
          const meanSec = tickLatencies.reduce((a, b) => a + b, 0) / tickLatencies.length;
          measuredNum = Math.round(meanSec * 10) / 10;
          measuredLabel = `${measuredNum.toFixed(1)}s mean decision time`;
          scorePct =
            measuredNum <= lo.threshold
              ? 100
              : Math.max(10, Math.round((lo.threshold / Math.max(1, measuredNum)) * 100));
          for (const d of decisions.slice(0, 4)) {
            evidence.push({ type: 'DECISION', id: d.id, tick: d.tick, summary: `Committed at T+${d.tick} (${d.decisionType})` });
          }
        }
        break;
      }

      case 'OBJECTIVE_COMPLETION_RATIO': {
        const totalObj = outcomeTelemetry.totalObjectives;
        sampleCount = totalObj;
        if (totalObj > 0) {
          const ratio = outcomeTelemetry.objectivesCompleted / totalObj;
          measuredNum = Math.round(ratio * 100) / 100;
          measuredLabel = `${outcomeTelemetry.objectivesCompleted}/${totalObj} tactical objective(s) complete`;
          scorePct = Math.round(ratio * 100);
          for (const ev of simEvents.filter((e) => e.eventType === 'OBJECTIVE_COMPLETED').slice(0, 4)) {
            evidence.push({ type: 'SIM_EVENT', id: ev.id, tick: ev.tick, summary: String(ev.payload?.label || 'Objective reached') });
          }
        }
        break;
      }
    }

    let status: ObjectiveEvaluation['status'] = 'INSUFFICIENT_EVIDENCE';
    if (measuredNum === null || (sampleCount < lo.minSamples && currentTick === 0)) {
      status = 'INSUFFICIENT_EVIDENCE';
      scorePct = null;
    } else if (sampleCount < lo.minSamples && scorePct === null) {
      status = 'INSUFFICIENT_EVIDENCE';
    } else {
      const passed = lo.operator === '>=' ? measuredNum >= lo.threshold : measuredNum <= lo.threshold;
      if (passed) {
        status = 'ACHIEVED';
      } else if ((scorePct ?? 0) >= 40) {
        status = 'PARTIAL';
      } else {
        status = 'NOT_MET';
      }
    }

    const feedbackText =
      status === 'INSUFFICIENT_EVIDENCE'
        ? `Insufficient evidence in session log (requires >= ${lo.minSamples} observation sample(s)).`
        : status === 'ACHIEVED'
        ? lo.feedbackOnPass
        : lo.feedbackOnFail;

    return {
      id: `objeval-${crypto.randomUUID().slice(0, 8)}`,
      attemptId: '',
      sessionId,
      userId,
      role,
      objectiveId: lo.id,
      objectiveCode: lo.code,
      objectiveTitle: lo.title,
      category: lo.category,
      status,
      scorePct,
      measuredValue: measuredLabel,
      thresholdValue: `${lo.operator} ${lo.threshold}`,
      evidence,
      feedbackText,
      evaluatedAt: new Date().toISOString(),
    };
  }

  public recordCompletionForSession(sessionId: string): TrainingAttempt[] {
    const sRow = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId) as any;
    if (!sRow) return [];

    // Ensure canonical cached AAR report row exists
    const instructorActor: AuthUser = {
      id: 'usr-white-cell',
      username: 'director',
      displayName: 'White Cell Director',
      rank: 'COLONEL',
      defaultRole: 'WHITE_CELL_DIRECTOR',
      systemRole: 'INSTRUCTOR',
    };
    buildAuthorizedAarReport(sessionId, instructorActor, {
      allowed: true,
      effectiveRole: 'WHITE_CELL_DIRECTOR',
      isInstructorOrDirector: true,
      isAdmin: false,
      isMember: true,
    });
    const aarRow = db.prepare('SELECT id FROM aar_reports WHERE session_id = ?').get(sessionId) as { id: string } | undefined;

    const scenario = parseJsonSafe<Scenario | null>(sRow.scenario_snapshot_json, null) || scenarioManager.getScenario(sRow.scenario_id);
    const configHash = scenario ? computeScenarioConfigHash(scenario) : 'unknown';

    const exercise = sRow.exercise_id
      ? this.getExercise(sRow.exercise_id, true)
      : this.getExercise(sRow.scenario_id, true);

    const objectives: LearningObjectiveSpec[] =
      exercise?.learningObjectives || (scenario ? defaultObjectivesForCustomScenario(scenario) : []);

    // Collect distinct active trainee participants from room membership + direct activity
    const participantsMap = new Map<string, { userId: string; role: PlayerRole }>();

    const linkedRoom = db.prepare('SELECT id FROM rooms WHERE session_id = ?').get(sessionId) as { id: string } | undefined;
    if (linkedRoom) {
      const members = db
        .prepare("SELECT user_id, assigned_role FROM room_members WHERE room_id = ? AND assigned_role NOT IN ('WHITE_CELL_DIRECTOR', 'OBSERVER')")
        .all(linkedRoom.id) as Array<{ user_id: string; assigned_role: PlayerRole }>;
      for (const m of members) {
        participantsMap.set(m.user_id, { userId: m.user_id, role: m.assigned_role });
      }
    }

    const sessionParticipants = db
      .prepare("SELECT user_id, role FROM session_participants WHERE session_id = ? AND role NOT IN ('WHITE_CELL_DIRECTOR', 'OBSERVER')")
      .all(sessionId) as Array<{ user_id: string; role: PlayerRole }>;
    for (const sp of sessionParticipants) {
      if (!participantsMap.has(sp.user_id)) {
        participantsMap.set(sp.user_id, { userId: sp.user_id, role: sp.role });
      }
    }

    const sessionData = AARAnalyticsService.getSessionData(sessionId);
    for (const d of sessionData.decisions) {
      if (d.userId && d.userId !== 'anonymous' && !participantsMap.has(d.userId)) {
        participantsMap.set(d.userId, { userId: d.userId, role: d.role as PlayerRole });
      }
    }
    for (const diag of sessionData.diagnoses) {
      if (diag.userId && !participantsMap.has(diag.userId)) {
        participantsMap.set(diag.userId, { userId: diag.userId, role: diag.role as PlayerRole });
      }
    }
    for (const prb of sessionData.probes) {
      if (prb.userId && !participantsMap.has(prb.userId)) {
        participantsMap.set(prb.userId, { userId: prb.userId, role: prb.role as PlayerRole });
      }
    }

    const outcomeTelemetry = AARAnalyticsService.getSessionOutcomeTelemetry(sessionId);
    const currentTick = sessionManager.getSession(sessionId)?.engine.getCurrentTick() ?? sRow.current_tick ?? 0;
    const rawMessages = db.prepare('SELECT * FROM messages WHERE session_id = ? ORDER BY sent_at_tick ASC').all(sessionId) as any[];
    const sessionInjects = db.prepare('SELECT * FROM injects WHERE session_id = ?').all(sessionId) as any[];
    const now = new Date().toISOString();

    const savedAttempts: TrainingAttempt[] = [];

    for (const { userId, role } of participantsMap.values()) {
      const roleDecisions = sessionData.decisions.filter((d) => d.role === role);
      const roleMessages = rawMessages.filter((m) => m.from_role === role);
      const roleDiagnoses = sessionData.diagnoses.filter((d) => d.role === role);
      const roleProbes = sessionData.probes.filter((p) => p.role === role);
      const indMetrics = AARAnalyticsService.computeIndividualMetrics(sessionId, role);

      const evalResults = objectives.map((lo) =>
        this.evaluateSingleObjective(lo, {
          sessionId,
          userId,
          role,
          decisions: roleDecisions,
          sentMessages: roleMessages,
          diagnoses: roleDiagnoses,
          probes: roleProbes,
          injects: sessionInjects,
          simEvents: sessionData.events,
          metrics: indMetrics,
          outcomeTelemetry,
          currentTick,
        })
      );

      const metCount = evalResults.filter((r) => r.status === 'ACHIEVED').length;
      const numericScores = evalResults.filter((r) => r.scorePct !== null).map((r) => r.scorePct as number);
      const overallScore =
        numericScores.length > 0
          ? Math.round(numericScores.reduce((a, b) => a + b, 0) / numericScores.length)
          : null;

      const existingAttempt = db
        .prepare('SELECT id, attempt_number, instructor_review_json, participant_reflections_json, created_at FROM training_attempts WHERE session_id = ? AND user_id = ?')
        .get(sessionId, userId) as any;

      const attemptId = existingAttempt?.id || `att-${crypto.randomUUID().slice(0, 8)}`;
      const attemptNumber =
        existingAttempt?.attempt_number ??
        ((db.prepare('SELECT COUNT(*) as c FROM training_attempts WHERE user_id = ? AND scenario_id = ?').get(userId, sRow.scenario_id) as { c: number })?.c || 0) + 1;

      db.prepare(`
        INSERT OR REPLACE INTO training_attempts (
          id, session_id, user_id, role, curriculum_id, curriculum_version, exercise_id,
          scenario_id, scenario_version, scenario_config_hash, aar_report_id, attempt_number,
          overall_score, objectives_met_count, objectives_total_count, status,
          instructor_review_json, participant_reflections_json, completed_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        attemptId,
        sessionId,
        userId,
        role,
        sRow.curriculum_id || null,
        sRow.curriculum_version || null,
        exercise?.id || sRow.exercise_id || null,
        sRow.scenario_id,
        sRow.scenario_version || 1,
        configHash,
        aarRow?.id || `aar-${sessionId}`,
        attemptNumber,
        overallScore,
        metCount,
        objectives.length,
        'COMPLETED',
        existingAttempt?.instructor_review_json || null,
        existingAttempt?.participant_reflections_json || '{}',
        sRow.ended_at || now,
        existingAttempt?.created_at || now
      );

      db.prepare('DELETE FROM objective_evaluations WHERE attempt_id = ?').run(attemptId);
      const insEval = db.prepare(`
        INSERT INTO objective_evaluations (
          id, attempt_id, session_id, user_id, role, objective_id, objective_code,
          objective_title, category, status, score_pct, measured_value, threshold_value,
          evidence_json, feedback_text, evaluated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const ev of evalResults) {
        ev.attemptId = attemptId;
        insEval.run(
          ev.id,
          attemptId,
          sessionId,
          userId,
          role,
          ev.objectiveId,
          ev.objectiveCode,
          ev.objectiveTitle,
          ev.category,
          ev.status,
          ev.scorePct,
          ev.measuredValue,
          ev.thresholdValue,
          JSON.stringify(ev.evidence),
          ev.feedbackText,
          ev.evaluatedAt
        );
      }

      savedAttempts.push({
        id: attemptId,
        sessionId,
        userId,
        role,
        curriculumId: sRow.curriculum_id || null,
        curriculumVersion: sRow.curriculum_version || null,
        exerciseId: exercise?.id || sRow.exercise_id || null,
        scenarioId: sRow.scenario_id,
        scenarioVersion: sRow.scenario_version || 1,
        scenarioConfigHash: configHash,
        aarReportId: aarRow?.id || `aar-${sessionId}`,
        attemptNumber,
        overallScore,
        objectivesMetCount: metCount,
        objectivesTotalCount: objectives.length,
        status: 'COMPLETED',
        instructorReview: existingAttempt?.instructor_review_json ? JSON.parse(existingAttempt.instructor_review_json) : null,
        participantReflections: parseJsonSafe(existingAttempt?.participant_reflections_json, {}),
        completedAt: sRow.ended_at || now,
        createdAt: existingAttempt?.created_at || now,
      });
    }

    return savedAttempts;
  }

  public getAssessment(sessionId: string, viewer: AuthUser, lang: SupportedLanguage = 'en') {
    const access = resolveSessionAccess(viewer, sessionId);
    if (!access.allowed) {
      throw new Error(`UNAUTHORIZED: ${access.reason || 'Cross-room assessment access denied'}`);
    }

    const sRow = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId) as any;
    if (!sRow) return null;

    // Ensure deterministic objective evaluation has been persisted against real evidence
    this.recordCompletionForSession(sessionId);

    const isStaff = access.isInstructorOrDirector || access.isAdmin;
    const isObserver = access.effectiveRole === 'OBSERVER' && !isStaff;

    let attemptRows = db.prepare(`
      SELECT a.*, u.display_name, u.username, u.rank
      FROM training_attempts a
      LEFT JOIN users u ON a.user_id = u.id
      WHERE a.session_id = ?
      ORDER BY a.role ASC
    `).all(sessionId) as any[];

    if (!isStaff && !isObserver) {
      attemptRows = attemptRows.filter((a) => a.user_id === viewer.id || a.role === access.effectiveRole);
    }

    const evalRows = db.prepare('SELECT * FROM objective_evaluations WHERE session_id = ? ORDER BY objective_code ASC').all(sessionId) as any[];
    const aarReport = buildAuthorizedAarReport(sessionId, viewer, access);
    const exercise = sRow.exercise_id
      ? this.getExercise(sRow.exercise_id, isStaff, lang)
      : this.getExercise(sRow.scenario_id, isStaff, lang);

    const localizedObjMap = new Map((exercise?.learningObjectives || []).map((lo) => [lo.id, lo]));

    const attemptsWithObjectives = attemptRows.map((a) => {
      const objEvals = evalRows
        .filter((e) => e.attempt_id === a.id)
        .map((e) => {
          const localizedLo = localizedObjMap.get(e.objective_id);
          const feedbackTranslated =
            e.status === 'ACHIEVED'
              ? localizedLo?.feedbackOnPass || e.feedback_text
              : e.status === 'PARTIAL' || e.status === 'NOT_MET'
              ? localizedLo?.feedbackOnFail || e.feedback_text
              : e.feedback_text;
          return {
            id: e.id,
            attemptId: e.attempt_id,
            sessionId: e.session_id,
            userId: e.user_id,
            role: e.role,
            objectiveId: e.objective_id,
            objectiveCode: e.objective_code,
            objectiveTitle: localizedLo?.title || e.objective_title,
            category: e.category,
            status: e.status,
            scorePct: e.score_pct,
            measuredValue: e.measured_value,
            thresholdValue: e.threshold_value,
            evidence: parseJsonSafe(e.evidence_json, []),
            feedbackText: feedbackTranslated,
            evaluatedAt: e.evaluated_at,
          };
        });

      const recommendations: string[] = [];
      for (const oe of objEvals) {
        if (oe.status === 'NOT_MET' || oe.status === 'PARTIAL') {
          recommendations.push(`${oe.objectiveCode} (${oe.objectiveTitle}): ${oe.feedbackText}`);
        }
      }
      if (recommendations.length === 0 && objEvals.some((o) => o.status === 'ACHIEVED')) {
        recommendations.push('All evaluated learning objectives met target criteria with verifiable session evidence.');
      }

      return {
        id: a.id,
        sessionId: a.session_id,
        userId: a.user_id,
        displayName: a.display_name || a.username || a.user_id,
        role: a.role,
        curriculumId: a.curriculum_id,
        curriculumVersion: a.curriculum_version,
        exerciseId: a.exercise_id,
        scenarioId: a.scenario_id,
        scenarioVersion: a.scenario_version,
        scenarioConfigHash: a.scenario_config_hash,
        aarReportId: a.aar_report_id,
        attemptNumber: a.attempt_number,
        overallScore: a.overall_score,
        objectivesMetCount: a.objectives_met_count,
        objectivesTotalCount: a.objectives_total_count,
        status: a.status,
        instructorReview: parseJsonSafe(a.instructor_review_json, null),
        participantReflections: isObserver ? {} : parseJsonSafe(a.participant_reflections_json, {}),
        completedAt: a.completed_at,
        createdAt: a.created_at,
        objectiveEvaluations: isObserver ? [] : objEvals,
        recommendations: isObserver ? [] : recommendations,
      };
    });

    return {
      sessionId,
      scenarioId: sRow.scenario_id,
      scenarioVersion: sRow.scenario_version || 1,
      scenarioTitle: sRow.scenario_title,
      curriculumId: sRow.curriculum_id || null,
      curriculumVersion: sRow.curriculum_version || null,
      aarReportId: aarReport ? `aar-${sessionId}` : null,
      reflectionQuestions: exercise?.reflectionQuestions || [],
      debriefingQuestions: isStaff ? exercise?.debriefingQuestions || [] : [],
      translationMeta: exercise?.translationMeta || {
        requestedLang: lang,
        resolvedLocale: 'en',
        fallbackUsed: lang !== 'en',
        fallbackLocale: 'en',
        missingFields: lang !== 'en' ? ['customAssessment'] : [],
      },
      attempts: attemptsWithObjectives,
      aarSummary: aarReport
        ? {
            scores: aarReport.scores,
            processOutcomeEvaluation: aarReport.processOutcomeEvaluation,
            situationAwareness: aarReport.situationAwareness,
            teamPerformance: aarReport.teamPerformance,
            communicationReview: aarReport.communicationReview,
            decisionTimeline: aarReport.decisionTimeline,
            annotations: aarReport.annotations,
            messageTelemetry: aarReport.messageTelemetry,
          }
        : null,
    };
  }

  public submitInstructorReview(
    attemptId: string,
    actor: AuthUser,
    review: { feedback: string; readinessStatus: 'QUALIFIED' | 'QUALIFIED_WITH_NOTES' | 'REMEDIATION_REQUIRED' }
  ) {
    const perm = checkPermission(actor, 'REVIEW_TRAINING');
    if (!perm.allowed) throw new Error(perm.reason || 'Instructor authorization required');

    const row = db.prepare('SELECT id, session_id FROM training_attempts WHERE id = ?').get(attemptId) as any;
    if (!row) throw new Error('Training attempt not found');

    const reviewObj = {
      reviewedBy: actor.id,
      reviewedByName: actor.displayName,
      reviewedAt: new Date().toISOString(),
      feedback: review.feedback.trim(),
      readinessStatus: review.readinessStatus,
    };

    db.prepare('UPDATE training_attempts SET instructor_review_json = ? WHERE id = ?').run(
      JSON.stringify(reviewObj),
      attemptId
    );

    authService.logAudit(actor.id, 'TRAINING_REVIEW_SUBMITTED', 'TRAINING', attemptId, {
      sessionId: row.session_id,
      readinessStatus: review.readinessStatus,
    });

    return reviewObj;
  }

  public submitReflection(attemptId: string, user: AuthUser, reflections: Record<string, string>) {
    const row = db.prepare('SELECT id, user_id, role FROM training_attempts WHERE id = ?').get(attemptId) as any;
    if (!row) throw new Error('Training attempt not found');
    if (row.user_id !== user.id) {
      throw new Error('UNAUTHORIZED: Trainees may only submit reflections for their own attempt');
    }

    const perm = checkPermission(user, 'SUBMIT_REFLECTION', { assignedRole: row.role });
    if (!perm.allowed) throw new Error(perm.reason || 'Unauthorized to submit reflection');

    const cleanReflections: Record<string, string> = {};
    for (const [k, v] of Object.entries(reflections || {})) {
      if (typeof v === 'string') {
        cleanReflections[k.slice(0, 120)] = v.trim().slice(0, 2000);
      }
    }

    db.prepare('UPDATE training_attempts SET participant_reflections_json = ? WHERE id = ?').run(
      JSON.stringify(cleanReflections),
      attemptId
    );
    return cleanReflections;
  }

  // ── 6. Persistent Training History & Version-Aware Comparison ───────────────

  public getTrainingHistory(viewer: AuthUser, targetUserId?: string) {
    const isStaff = viewer.systemRole === 'INSTRUCTOR' || (viewer.systemRole !== 'ADMIN' && viewer.defaultRole === 'WHITE_CELL_DIRECTOR');
    if (targetUserId && targetUserId !== viewer.id && !isStaff) {
      throw new Error('UNAUTHORIZED: Trainees and non-instructor administrators may only access their own training history');
    }

    const filterUserId = targetUserId || (!isStaff ? viewer.id : undefined);

    let sql = `
      SELECT a.*, u.display_name, u.username, s.name as session_name, s.scenario_title, s.current_tick
      FROM training_attempts a
      LEFT JOIN users u ON a.user_id = u.id
      LEFT JOIN sessions s ON a.session_id = s.id
    `;
    const params: any[] = [];
    if (filterUserId) {
      sql += ' WHERE a.user_id = ?';
      params.push(filterUserId);
    }
    sql += ' ORDER BY a.created_at DESC LIMIT 200';

    const rows = db.prepare(sql).all(...params) as any[];
    const evalRows = (
      filterUserId
        ? db.prepare('SELECT * FROM objective_evaluations WHERE user_id = ?').all(filterUserId)
        : db.prepare('SELECT * FROM objective_evaluations').all()
    ) as any[];

    const attempts = rows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      sessionName: r.session_name || r.scenario_title,
      userId: r.user_id,
      displayName: r.display_name || r.username || r.user_id,
      role: r.role,
      curriculumId: r.curriculum_id,
      curriculumVersion: r.curriculum_version,
      exerciseId: r.exercise_id,
      scenarioId: r.scenario_id,
      scenarioTitle: r.scenario_title,
      scenarioVersion: r.scenario_version || 1,
      scenarioConfigHash: r.scenario_config_hash,
      aarReportId: r.aar_report_id,
      attemptNumber: r.attempt_number,
      overallScore: r.overall_score,
      objectivesMetCount: r.objectives_met_count,
      objectivesTotalCount: r.objectives_total_count,
      ticksCompleted: r.current_tick || 0,
      status: r.status,
      instructorReview: parseJsonSafe(r.instructor_review_json, null),
      completedAt: r.completed_at,
      createdAt: r.created_at,
    }));

    // Curriculum progress calculation per user/curriculum
    const currList = this.listCurriculums({ callerIsStaff: isStaff });
    const curriculumProgress = currList.map((curr) => {
      const completedExIds = new Set(
        attempts
          .filter((a) => a.curriculumId === curr.id || curr.exercises.some((ex) => ex.scenarioId === a.scenarioId))
          .filter((a) => a.status === 'COMPLETED' && (a.overallScore ?? 0) >= 50)
          .map((a) => a.scenarioId)
      );
      const total = curr.exercises.length;
      const doneCount = curr.exercises.filter((ex) => completedExIds.has(ex.scenarioId)).length;
      return {
        curriculumId: curr.id,
        title: curr.title,
        publishedVersion: curr.publishedVersion,
        completedCount: doneCount,
        totalExercises: total,
        completionPct: total > 0 ? Math.round((doneCount / total) * 100) : 0,
      };
    });

    // Objective mastery aggregation
    const masteryMap = new Map<string, { category: string; total: number; achieved: number; scoreSum: number; scoreCount: number }>();
    for (const ev of evalRows) {
      const curr = masteryMap.get(ev.category) || { category: ev.category, total: 0, achieved: 0, scoreSum: 0, scoreCount: 0 };
      curr.total++;
      if (ev.status === 'ACHIEVED') curr.achieved++;
      if (typeof ev.score_pct === 'number') {
        curr.scoreSum += ev.score_pct;
        curr.scoreCount++;
      }
      masteryMap.set(ev.category, curr);
    }

    const objectiveProgress = Array.from(masteryMap.values()).map((m) => ({
      category: m.category,
      attemptsCount: m.total,
      achievedCount: m.achieved,
      avgScorePct: m.scoreCount > 0 ? Math.round(m.scoreSum / m.scoreCount) : null,
    }));

    // Team history grouped by session
    const teamSessionsMap = new Map<string, { sessionId: string; sessionName: string; scenarioTitle: string; scenarioVersion: number; completedAt: string; participantCount: number; avgScore: number | null; aarReportId: string | null }>();
    for (const a of attempts) {
      const existing = teamSessionsMap.get(a.sessionId) || {
        sessionId: a.sessionId,
        sessionName: a.sessionName,
        scenarioTitle: a.scenarioTitle,
        scenarioVersion: a.scenarioVersion,
        completedAt: a.completedAt || a.createdAt,
        participantCount: 0,
        avgScore: null,
        aarReportId: a.aarReportId,
      };
      existing.participantCount++;
      teamSessionsMap.set(a.sessionId, existing);
    }
    for (const [sid, teamItem] of teamSessionsMap) {
      const scores = attempts.filter((a) => a.sessionId === sid && a.overallScore !== null).map((a) => a.overallScore as number);
      teamItem.avgScore = scores.length > 0 ? Math.round(scores.reduce((acc, s) => acc + s, 0) / scores.length) : null;
    }

    return {
      completedExercisesCount: new Set(attempts.filter((a) => a.status === 'COMPLETED').map((a) => a.scenarioId)).size,
      totalAttemptsCount: attempts.length,
      attempts,
      curriculumProgress,
      objectiveProgress,
      teamHistory: Array.from(teamSessionsMap.values()),
    };
  }

  public compareAttempts(attemptIdA: string, attemptIdB: string, viewer: AuthUser) {
    const isStaff = viewer.systemRole === 'INSTRUCTOR' || viewer.systemRole === 'ADMIN';
    const rowA = db.prepare('SELECT a.*, s.scenario_title FROM training_attempts a LEFT JOIN sessions s ON a.session_id = s.id WHERE a.id = ?').get(attemptIdA) as any;
    const rowB = db.prepare('SELECT a.*, s.scenario_title FROM training_attempts a LEFT JOIN sessions s ON a.session_id = s.id WHERE a.id = ?').get(attemptIdB) as any;
    if (!rowA || !rowB) throw new Error('One or both training attempts not found');

    if (!isStaff && (rowA.user_id !== viewer.id || rowB.user_id !== viewer.id)) {
      throw new Error('UNAUTHORIZED: Trainees may only compare their own attempts');
    }

    const differences: string[] = [];
    if (rowA.scenario_id !== rowB.scenario_id) {
      differences.push(`Different scenarios compared (${rowA.scenario_title || rowA.scenario_id} vs ${rowB.scenario_title || rowB.scenario_id})`);
    }
    if ((rowA.scenario_version || 1) !== (rowB.scenario_version || 1)) {
      differences.push(`Scenario version changed (v${rowA.scenario_version || 1} vs v${rowB.scenario_version || 1})`);
    }
    if (rowA.scenario_config_hash !== rowB.scenario_config_hash) {
      differences.push(`Scenario configuration modified (hash ${rowA.scenario_config_hash} vs ${rowB.scenario_config_hash})`);
    }
    if (rowA.curriculum_version !== rowB.curriculum_version) {
      differences.push(`Curriculum version changed (v${rowA.curriculum_version ?? 'N/A'} vs v${rowB.curriculum_version ?? 'N/A'})`);
    }
    if (rowA.role !== rowB.role) {
      differences.push(`Assigned participant role differed (${rowA.role} vs ${rowB.role})`);
    }

    const compatible = rowA.scenario_id === rowB.scenario_id && rowA.scenario_config_hash === rowB.scenario_config_hash;

    return {
      compatibleForDirectComparison: compatible,
      compatibilityWarning: compatible
        ? null
        : 'WARNING: Scenario version or configuration differs between attempts. Scores must be interpreted in context of these configuration changes.',
      differences,
      attemptA: {
        id: rowA.id,
        sessionId: rowA.session_id,
        scenarioId: rowA.scenario_id,
        scenarioVersion: rowA.scenario_version || 1,
        scenarioConfigHash: rowA.scenario_config_hash,
        role: rowA.role,
        overallScore: rowA.overall_score,
        objectivesMetCount: rowA.objectives_met_count,
        objectivesTotalCount: rowA.objectives_total_count,
        completedAt: rowA.completed_at,
      },
      attemptB: {
        id: rowB.id,
        sessionId: rowB.session_id,
        scenarioId: rowB.scenario_id,
        scenarioVersion: rowB.scenario_version || 1,
        scenarioConfigHash: rowB.scenario_config_hash,
        role: rowB.role,
        overallScore: rowB.overall_score,
        objectivesMetCount: rowB.objectives_met_count,
        objectivesTotalCount: rowB.objectives_total_count,
        completedAt: rowB.completed_at,
      },
      scoreDelta:
        rowA.overall_score !== null && rowB.overall_score !== null
          ? rowB.overall_score - rowA.overall_score
          : null,
    };
  }
}

export const trainingManager = new TrainingManager();
