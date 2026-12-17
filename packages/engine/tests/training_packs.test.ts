import { describe, it, expect } from 'vitest';
import {
  TrainingExerciseSchema,
  ScenarioSchema,
  CurriculumSchema,
} from '@ps26248/schema';
import {
  SimulationEngine,
  createBuiltInTrainingPacks,
  createBuiltInDefaultCurriculums,
} from '../src/index.js';

describe('Phase 9: Built-in Training Scenario Packs & Default Curriculums', () => {
  const packs = createBuiltInTrainingPacks();
  const curriculums = createBuiltInDefaultCurriculums();

  it('provides all 6 complete fictional training scenario packs conforming to schemas', () => {
    expect(packs.length).toBe(6);

    const expectedDomains = [
      'DEGRADED_COMMUNICATION',
      'CONFLICTING_INFORMATION',
      'MULTI_DOMAIN_COORDINATION',
      'COMMUNICATION_FAILURE',
      'TIME_CRITICAL_DECISION',
      'COMPOUND_DEGRADATION',
    ];

    const domainsSeen = packs.map((p) => p.exercise.domain);
    expect(domainsSeen).toEqual(expectedDomains);

    const packCodes = new Set(packs.map((p) => p.exercise.packCode));
    expect(Array.from(packCodes)).toEqual([
      'PACK-01',
      'PACK-02',
      'PACK-03',
      'PACK-04',
      'PACK-05',
      'PACK-06',
    ]);

    for (const pack of packs) {
      const exCheck = TrainingExerciseSchema.safeParse(pack.exercise);
      expect(exCheck.success, `Exercise schema check failed for ${pack.exercise.id}`).toBe(true);

      const scnCheck = ScenarioSchema.safeParse(pack.scenario);
      expect(scnCheck.success, `Scenario schema check failed for ${pack.scenario.id}`).toBe(true);

      expect(pack.exercise.scenarioId).toBe(pack.scenario.id);
      expect(pack.exercise.learningObjectives.length).toBeGreaterThanOrEqual(3);
      expect(pack.exercise.evaluationCriteria.length).toBeGreaterThanOrEqual(3);
      expect(pack.exercise.decisionOpportunities.length).toBeGreaterThanOrEqual(2);
      expect(pack.exercise.debriefingQuestions.length).toBeGreaterThanOrEqual(2);
      expect(pack.exercise.reflectionQuestions.length).toBeGreaterThanOrEqual(2);
      expect(pack.exercise.instructorGuidance.length).toBeGreaterThan(20);

      for (const role of pack.exercise.intendedRoles) {
        expect(pack.exercise.roleBriefings[role]).toBeDefined();
        expect(pack.exercise.roleBriefings[role]!.commsProcedures.length).toBeGreaterThan(10);
      }
    }
  });

  it('executes every built-in scenario pack deterministically inside SimulationEngine', () => {
    for (const pack of packs) {
      const roles = pack.exercise.intendedRoles;
      const e1 = new SimulationEngine(pack.scenario, roles, `seed-${pack.exercise.packCode}`, true);
      const e2 = new SimulationEngine(pack.scenario, roles, `seed-${pack.exercise.packCode}`, true);

      e1.start(`verify-${pack.exercise.packCode}`);
      e2.start(`verify-${pack.exercise.packCode}`);

      let injectsTriggered = 0;
      for (let tick = 0; tick < 50; tick++) {
        const res1 = e1.tick(`verify-${pack.exercise.packCode}`);
        e2.tick(`verify-${pack.exercise.packCode}`);
        injectsTriggered += res1.events.filter((ev) => ev.type === 'INJECT_TRIGGERED').length;
      }

      expect(e1.getCurrentTick()).toBe(50);
      expect(e1.getEventHash()).toBe(e2.getEventHash());
      expect(e1.getGroundTruthEntities().length).toBeGreaterThanOrEqual(4);
      expect(e1.getCommGraph().getAllLinks().length).toBeGreaterThanOrEqual(2);
      expect(injectsTriggered).toBeGreaterThanOrEqual(1);
    }
  });

  it('provides valid published default curriculums linked to built-in scenario packs', () => {
    expect(curriculums.length).toBe(2);
    const packScenarioIds = new Set(packs.map((p) => p.scenario.id));
    const packExerciseIds = new Set(packs.map((p) => p.exercise.id));

    for (const curr of curriculums) {
      const currCheck = CurriculumSchema.safeParse(curr);
      expect(currCheck.success).toBe(true);
      expect(curr.status).toBe('PUBLISHED');
      expect(curr.publishedVersion).toBe(1);
      expect(curr.exercises.length).toBeGreaterThanOrEqual(3);

      for (const item of curr.exercises) {
        expect(packScenarioIds.has(item.scenarioId)).toBe(true);
        expect(packExerciseIds.has(item.exerciseId)).toBe(true);
      }
    }
  });
});
