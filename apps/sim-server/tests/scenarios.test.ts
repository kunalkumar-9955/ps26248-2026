process.env['DATABASE_PATH'] = ':memory:';

import { describe, it, expect, beforeAll } from 'vitest';
import { initDatabase } from '../src/db.js';
import { authService } from '../src/auth/service.js';
import { scenarioManager } from '../src/scenario_manager.js';
import { sessionManager } from '../src/session_manager.js';
import type { Scenario, AuthenticatedUser } from '@ps26248/schema';

describe('Phase 5: Scenario Builder & Scenario Library', () => {
  let directorUser: AuthenticatedUser;
  let instructorUser: AuthenticatedUser;
  let traineeUser: AuthenticatedUser;

  const BUILTIN_ID = '11111111-0001-0001-0001-000000000001';

  beforeAll(() => {
    initDatabase();
    sessionManager.init();

    const dirAuth = authService.authenticateUser({ username: 'director', password: 'dssc2026' })!;
    directorUser = dirAuth.user;

    const instAuth = authService.authenticateUser({ username: 'admin', password: 'dssc2026' })!;
    instructorUser = instAuth.user;

    const traineeAuth = authService.authenticateUser({ username: 'land_cmd', password: 'dssc2026' })!;
    traineeUser = traineeAuth.user;
  });

  describe('1. Scenario Listing and Filters', () => {
    it('lists built-in scenarios with validation status', () => {
      const scenarios = scenarioManager.listScenarios();
      expect(scenarios.length).toBeGreaterThanOrEqual(2);
      
      const ambush = scenarios.find(s => s.id === BUILTIN_ID);
      expect(ambush).toBeDefined();
      expect(ambush?.isBuiltIn).toBe(true);
      expect(ambush?.validation.isValid).toBe(true);
      expect(ambush?.name).toContain('SILENT THUNDER');
    });

    it('filters scenarios by search query and difficulty', () => {
      const filtered = scenarioManager.listScenarios({ search: 'THUNDER' });
      expect(filtered.length).toBeGreaterThanOrEqual(1);
      expect(filtered[0]?.name).toContain('THUNDER');

      const contested = scenarioManager.listScenarios({ difficulty: 'CONTESTED' });
      expect(contested.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('2. Scenario Creation, Permissions & Terrain Editing', () => {
    it('prevents non-instructors from creating scenarios', () => {
      expect(() => {
        scenarioManager.createScenario(traineeUser, {
          name: 'Unauthorized Scenario',
        });
      }).toThrow(/Directing Staff/);
    });

    it('creates a custom scenario with painted terrain grid and entities', () => {
      const custom = scenarioManager.createScenario(instructorUser, {
        name: 'Operation Northern Bastion',
        description: 'Tactical mountain crossing under heavy jamming',
        difficulty: 'HARD',
        commandersIntent: 'Secure Sector Bravo ridge and re-establish HQ relay.',
        map: {
          width: 10,
          height: 10,
          label: 'Northern Bastion Mountain Pass',
          terrain: [
            { x: 0, y: 0, type: 'HILLS' },
            { x: 1, y: 0, type: 'FOREST' },
            { x: 2, y: 0, type: 'ROAD' },
            { x: 3, y: 0, type: 'URBAN' },
            { x: 4, y: 0, type: 'WATER' },
            { x: 5, y: 0, type: 'OPEN' },
          ],
        },
        entities: [
          {
            id: 'alpha-lead',
            type: 'INFANTRY',
            side: 'BLUE',
            position: { x: 1, y: 1 },
            strength: 100,
            isAlive: true,
            domain: 'LAND',
            fuel: 100,
            ammo: 100,
            assignedZone: 'ZONE_VALLEY',
            callsign: 'WARHAMMER 1-1',
          },
          {
            id: 'hq-main',
            type: 'HQ',
            side: 'BLUE',
            position: { x: 0, y: 0 },
            strength: 100,
            isAlive: true,
            domain: 'LAND',
            fuel: 100,
            ammo: 100,
            assignedZone: 'CP_NORTH',
            callsign: 'SUNRAY',
          },
          {
            id: 'opfor-recon',
            type: 'INFANTRY',
            side: 'RED',
            position: { x: 5, y: 5 },
            strength: 80,
            isAlive: true,
            domain: 'LAND',
            fuel: 100,
            ammo: 100,
            assignedZone: 'RIDGE_RED',
            callsign: 'VIPER 2',
          },
        ],
        objectives: [
          {
            id: 'obj-secure-ridge',
            type: 'REACH_ZONE',
            targetZone: 'RIDGE_RED',
            targetEntities: ['alpha-lead'],
            isCompleted: false,
            scoreWeight: 50,
          },
        ],
        commNodes: [
          {
            id: 'node-alpha',
            entityId: 'alpha-lead',
            tier: 'PRIMARY',
            status: 'UP',
            frequency: 'VHF-34.50',
            bandwidth: 100,
            latency: 100,
            lossRate: 0.05,
          },
          {
            id: 'node-hq',
            entityId: 'hq-main',
            tier: 'PRIMARY',
            status: 'UP',
            frequency: 'VHF-34.50',
            bandwidth: 100,
            latency: 100,
            lossRate: 0.05,
          },
        ],
        commLinks: [
          {
            id: 'link-alpha-hq',
            sourceNodeId: 'node-alpha',
            targetNodeId: 'node-hq',
            tier: 'PRIMARY',
            status: 'UP',
            quality: 0.95,
            latency: 120,
            lossRate: 0.05,
          },
        ],
      });

      expect(custom.id).toBeDefined();
      expect(custom.isBuiltIn).toBe(false);
      expect(custom.name).toBe('Operation Northern Bastion');
      expect(custom.map.width).toBe(10);
      expect(custom.map.terrain.length).toBe(6);
      expect(custom.entities.length).toBe(3);

      // Verify retrieval
      const retrieved = scenarioManager.getScenario(custom.id);
      expect(retrieved).not.toBeNull();
      expect(retrieved?.name).toBe('Operation Northern Bastion');
      expect(retrieved?.map.terrain.find(t => t.type === 'HILLS')).toBeDefined();
    });
  });

  describe('3. Validation Engine', () => {
    it('detects missing critical components as blocking errors', () => {
      const invalidScenario: Scenario = {
        id: 'bad-scenario',
        name: '', // missing name
        description: 'Test invalid',
        difficultyPreset: 'CONTESTED',
        version: 1,
        createdBy: directorUser.id,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        commandersIntent: '',
        maxDurationTicks: 10, // too short
        map: {
          width: 5, // below min 10
          height: 10,
          label: 'Invalid Map',
          terrain: [],
        },
        entities: [
          {
            id: 'out-of-bounds',
            type: 'INFANTRY',
            side: 'BLUE',
            position: { x: 50, y: 50 }, // out of bounds
            strength: 100,
            isAlive: true,
            domain: 'LAND',
            fuel: 100,
            ammo: 100,
          },
        ],
        commNodes: [],
        commLinks: [
          {
            id: 'dangling-link',
            sourceNodeId: 'missing-node-1',
            targetNodeId: 'missing-node-2',
            tier: 'PRIMARY',
            status: 'UP',
            quality: 1.0,
            latency: 100,
            lossRate: 1.5, // invalid loss rate > 1.0
          },
        ],
        degradationProfile: {
          baselineLoss: 0.1,
          burstLossProbability: 0.05,
          jammingProbability: 0.1,
          cyberAttackProbability: 0.05,
          latencyMean: 100,
          latencyStdDev: 20,
        },
        injects: [],
        probeSchedule: [],
        scoringRubric: {
          processWeights: {
            decisionLatency: 0.1,
            informationAge: 0.1,
            paceUsage: 0.1,
            emconDiscipline: 0.05,
            diagnosisAccuracy: 0.15,
            coordination: 0.1,
            situationAwareness: 0.2,
            commandersIntentAlignment: 0.1,
            sourceVerification: 0.05,
            contradictionHandling: 0.05,
          },
          outcomeWeights: {
            missionObjectives: 0.4,
            time: 0.2,
            casualties: 0.2,
            fratricide: 0.1,
            assetLoss: 0.1,
          },
          note: 'Instructor-adjustable training heuristic',
        },
        objectives: [],
      };

      const val = scenarioManager.validateScenario(invalidScenario);
      expect(val.isValid).toBe(false);
      expect(val.errors.length).toBeGreaterThan(0);

      // Verify specific errors caught
      const messages = val.errors.map(e => e.message);
      expect(messages.some(m => m.includes('title is required'))).toBe(true);
      expect(messages.some(m => m.includes('between 10 and 100 cells'))).toBe(true);
      expect(messages.some(m => m.includes('outside map bounds'))).toBe(true);
      expect(messages.some(m => m.includes('must be between 0.0 and 1.0'))).toBe(true);
    });

    it('passes completely for valid scenarios', () => {
      const ambush = scenarioManager.getScenario(BUILTIN_ID)!;
      expect(ambush).toBeDefined();
      const val = scenarioManager.validateScenario(ambush);
      expect(val.isValid).toBe(true);
      expect(val.errors.length).toBe(0);
    });
  });

  describe('4. Sandboxed Playtesting with SimulationEngine', () => {
    it('executes a sandbox simulation test run of scenario without crashing', () => {
      const result = scenarioManager.playtestScenario(BUILTIN_ID, 'playtest-seed', 30);
      expect(result.playable).toBe(true);
      expect(result.success).toBe(true);
      expect(result.executedTicks).toBe(30);
      expect(result.finalStats.entitiesCount).toBeGreaterThan(0);
      expect(result.finalStats.aliveEntities).toBeGreaterThan(0);
      expect(result.logs.length).toBeGreaterThan(0);
    });
  });

  describe('5. Duplication, Versioning & Immutability', () => {
    it('duplicates an existing scenario into a customizable clone', () => {
      const duplicated = scenarioManager.duplicateScenario(
        BUILTIN_ID,
        instructorUser,
        'Ambush Variant - Night Recon'
      );

      expect(duplicated.id).not.toBe(BUILTIN_ID);
      expect(duplicated.name).toBe('Ambush Variant - Night Recon');
      expect(duplicated.isBuiltIn).toBe(false);

      // Verify clone exists in DB
      const loaded = scenarioManager.getScenario(duplicated.id);
      expect(loaded).not.toBeNull();
      expect(loaded?.name).toBe('Ambush Variant - Night Recon');
    });

    it('publishes immutable version snapshot and increments draft', () => {
      const custom = scenarioManager.createScenario(directorUser, {
        name: 'Operation Trident Shield',
        description: 'Joint maritime amphibious air-defense training',
        map: { width: 10, height: 10, terrain: [], label: 'Trident Bay' },
        entities: [
          {
            id: 'frigate-01',
            type: 'HQ',
            side: 'BLUE',
            position: { x: 2, y: 2 },
            strength: 100,
            isAlive: true,
            domain: 'MARITIME',
            fuel: 100,
            ammo: 100,
            assignedZone: 'PATROL_ALPHA',
            callsign: 'TRIDENT',
          },
        ],
        commNodes: [],
        commLinks: [],
        objectives: [
          {
            id: 'obj-patrol',
            type: 'REACH_ZONE',
            targetZone: 'PATROL_ALPHA',
            targetEntities: ['frigate-01'],
            isCompleted: false,
            scoreWeight: 100,
          },
        ],
      });

      const published = scenarioManager.publishScenario(custom.id, directorUser);
      expect(published.publishedVersion).toBe(1);
      expect(published.scenario.version).toBe(2);

      // Modifying the draft does not change published version records
      scenarioManager.updateScenario(custom.id, directorUser, {
        name: 'Operation Trident Shield - Revised',
      });

      const updatedDraft = scenarioManager.getScenario(custom.id);
      expect(updatedDraft?.name).toBe('Operation Trident Shield - Revised');
    });
  });

  describe('6. Archiving, Restoring & Safe Deletion', () => {
    it('archives and restores custom scenarios', () => {
      const scn = scenarioManager.createScenario(instructorUser, {
        name: 'Temporary Exercise Alpha',
      });

      // Archive
      const archived = scenarioManager.archiveScenario(scn.id, instructorUser);
      expect(archived.isArchived).toBe(true);

      // Default listing omits archived
      const listWithoutArchived = scenarioManager.listScenarios();
      expect(listWithoutArchived.some(s => s.id === scn.id)).toBe(false);

      // Including archived returns it
      const listWithArchived = scenarioManager.listScenarios({ includeArchived: true });
      expect(listWithArchived.some(s => s.id === scn.id)).toBe(true);

      // Restore
      const restored = scenarioManager.restoreScenario(scn.id, instructorUser);
      expect(restored.isArchived).toBe(false);
      expect(scenarioManager.listScenarios().some(s => s.id === scn.id)).toBe(true);
    });

    it('prevents deletion of built-in scenarios', () => {
      expect(() => {
        scenarioManager.deleteScenario(BUILTIN_ID, directorUser);
      }).toThrow(/Cannot delete built-in/);
    });

    it('safely deletes custom scenarios', () => {
      const scn = scenarioManager.createScenario(instructorUser, {
        name: 'To Be Deleted Scenario',
      });

      scenarioManager.deleteScenario(scn.id, instructorUser);
      expect(scenarioManager.getScenario(scn.id)).toBeNull();
    });
  });

  describe('7. Import & Export Round-Trip', () => {
    it('imports a valid scenario payload as a new custom scenario', () => {
      const existing = scenarioManager.getScenario(BUILTIN_ID)!;
      const exportJson = JSON.stringify(existing);

      const imported = scenarioManager.importScenario(instructorUser, JSON.parse(exportJson), 'Imported Ambush Scenario');
      expect(imported.id).not.toBe(existing.id);
      expect(imported.name).toBe('Imported Ambush Scenario');
      expect(imported.isBuiltIn).toBe(false);
      expect(imported.entities.length).toBe(existing.entities.length);
      expect(imported.commLinks.length).toBe(existing.commLinks.length);
    });

    it('rejects invalid import payloads with malformed schema', () => {
      expect(() => {
        scenarioManager.importScenario(instructorUser, { badKey: 12345 });
      }).toThrow();
    });
  });
});
