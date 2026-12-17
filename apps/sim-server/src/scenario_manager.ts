import { db } from './db.js';
import { BUILT_IN_SCENARIOS, SCENARIO_PATROL_AMBUSH, generateDefaultTerrain, SimulationEngine } from '@ps26248/engine';
import { DIFFICULTY_PRESETS, TERRAIN_CONFIG } from '@ps26248/config';
import { authService } from './auth/service.js';
import { checkPermission, type AuthUser } from './auth/permissions.js';
import type {
  Scenario,
  TerrainCell,
  Entity,
  Objective,
  CommNode,
  CommLink,
  TimedInject,
  ProbeSchedule,
  ScoringRubric,
  DegradationProfile,
  DifficultyPreset,
  TerrainType,
} from '@ps26248/schema';
import crypto from 'node:crypto';

export interface ValidationError {
  section: string;
  field: string;
  message: string;
  severity: 'BLOCKING' | 'WARNING';
}

export interface ScenarioValidationResult {
  valid: boolean;
  isValid: boolean;
  errors: ValidationError[];
  warnings: ValidationError[];
}

export interface ScenarioSummary {
  id: string;
  name: string;
  title: string;
  version: number;
  description: string;
  commandersIntent: string;
  difficultyPreset: DifficultyPreset;
  terrainDims: { width: number; height: number };
  initialEntityCount: number;
  injectCount: number;
  probeCount: number;
  maxTicks: number;
  isBuiltIn: boolean;
  isPublished: boolean;
  isArchived: boolean;
  validationStatus: 'VALID' | 'WARNINGS' | 'ERRORS';
  validation: {
    valid: boolean;
    isValid: boolean;
    errorCount: number;
    warningCount: number;
  };
  tags: string[];
  createdBy: string;
  createdByName?: string;
  createdAt: string;
  updatedAt: string;
}

export class ScenarioManager {
  /**
   * Validate a scenario for simulation engine compatibility.
   */
  public validateScenario(scenario: Scenario): ScenarioValidationResult {
    const errors: ValidationError[] = [];
    const warnings: ValidationError[] = [];

    function addError(section: string, field: string, message: string) {
      errors.push({ section, field, message, severity: 'BLOCKING' });
    }
    function addWarning(section: string, field: string, message: string) {
      warnings.push({ section, field, message, severity: 'WARNING' });
    }

    // 1. General Info
    if (!scenario.name || scenario.name.trim().length === 0) {
      addError('general', 'name', 'Scenario title is required');
    }
    if (!scenario.commandersIntent || scenario.commandersIntent.trim().length === 0) {
      addWarning('general', 'commandersIntent', "Commander's intent guidance is recommended for trainees");
    }
    if (scenario.maxDurationTicks < 30 || scenario.maxDurationTicks > 7200) {
      addError('general', 'maxDurationTicks', 'Max duration must be between 30 and 7200 ticks');
    }

    // 2. Map & Terrain
    const width = scenario.map?.width ?? 60;
    const height = scenario.map?.height ?? 40;
    if (width < 10 || width > 100 || height < 10 || height > 100) {
      addError('map', 'dimensions', 'Map grid width and height must each be between 10 and 100 cells');
    }
    const expectedCellCount = width * height;
    if (!scenario.map?.terrain || scenario.map.terrain.length === 0) {
      addError('map', 'terrain', 'Terrain map grid is required');
    } else if (scenario.map.terrain.length !== expectedCellCount) {
      addWarning('map', 'terrain', `Terrain grid has ${scenario.map.terrain.length} cells; expected ${expectedCellCount}`);
    }

    // 3. Units & Entities
    if (!scenario.entities || scenario.entities.length === 0) {
      addError('entities', 'entities', 'At least one tactical unit is required');
    } else {
      const entityIds = new Set<string>();
      let hasBlue = false;
      let hasHq = false;

      for (const ent of scenario.entities) {
        if (entityIds.has(ent.id)) {
          addError('entities', ent.id, `Duplicate entity ID detected: ${ent.id}`);
        }
        entityIds.add(ent.id);

        if (ent.side === 'BLUE') hasBlue = true;
        if (ent.type === 'HQ') hasHq = true;

        if (ent.position.x < 0 || ent.position.x >= width || ent.position.y < 0 || ent.position.y >= height) {
          addError('entities', ent.id, `Entity ${ent.id} placed outside map bounds (${ent.position.x}, ${ent.position.y})`);
        }
      }

      if (!hasBlue) {
        addError('entities', 'side', 'Scenario must include at least one BLUE friendly force entity');
      }
      if (!hasHq) {
        addWarning('entities', 'type', 'Scenario does not include a designated Blue HQ command node');
      }
    }

    // 4. Objectives (bounds, reachability & dependencies)
    const entityIdsSet = new Set((scenario.entities || []).map((e) => e.id));
    const linkIdsSet = new Set((scenario.commLinks || []).map((l) => l.id));
    const nodeIdsSet = new Set((scenario.commNodes || []).map((n) => n.id));
    const aliveBlueEntities = (scenario.entities || []).filter((e) => e.side === 'BLUE' && e.isAlive);
    const aliveEntities = (scenario.entities || []).filter((e) => e.isAlive);

    if (!scenario.objectives || scenario.objectives.length === 0) {
      addWarning('objectives', 'objectives', 'No mission objectives defined for trainees');
    } else {
      const objIds = new Set<string>();
      for (const obj of scenario.objectives) {
        if (objIds.has(obj.id)) {
          addError('objectives', obj.id, `Duplicate objective ID detected: ${obj.id}`);
        }
        objIds.add(obj.id);

        if (obj.position) {
          if (obj.position.x < 0 || obj.position.x >= width || obj.position.y < 0 || obj.position.y >= height) {
            addError(
              'objectives',
              obj.id,
              `Objective ${obj.id} position (${obj.position.x}, ${obj.position.y}) is unreachable outside map bounds (${width}x${height})`
            );
          }
        }
        if (obj.side && !aliveEntities.some((e) => e.side === obj.side)) {
          addError('objectives', obj.id, `Objective ${obj.id} targets side ${obj.side} which has no alive units in scenario`);
        }
        if (obj.requiredEntityType) {
          const matchingUnit = aliveEntities.some(
            (e) => (!obj.side || e.side === obj.side) && e.type === obj.requiredEntityType
          );
          if (!matchingUnit) {
            addError(
              'objectives',
              obj.id,
              `Objective ${obj.id} is unreachable: requires entity type ${obj.requiredEntityType} (${obj.side || 'ANY'}) not present in scenario`
            );
          }
        } else if (obj.side === 'BLUE' && aliveBlueEntities.length === 0 && (scenario.entities || []).length > 0) {
          addError('objectives', obj.id, `Objective ${obj.id} is unreachable: no alive BLUE entities exist`);
        }
      }
    }

    // 5. Communication Graph
    if (!scenario.commNodes || scenario.commNodes.length === 0) {
      addWarning('comms', 'commNodes', 'No communication nodes defined');
    } else {
      for (const node of scenario.commNodes) {
        if (node.entityId && entityIdsSet.size > 0 && !entityIdsSet.has(node.entityId)) {
          addError('comms', node.id, `Comm node ${node.id} references missing entity ${node.entityId}`);
        }
      }
    }
    if (scenario.commLinks && scenario.commLinks.length > 0) {
      let anyOperationalAtStart = false;
      for (const link of scenario.commLinks) {
        if (link.status !== 'DOWN') anyOperationalAtStart = true;
        if (nodeIdsSet.size > 0 && (!nodeIdsSet.has(link.fromNodeId) || !nodeIdsSet.has(link.toNodeId))) {
          addWarning('comms', link.id, `Comm link ${link.id} references undefined comm node`);
        }
        if ((link as any).lossRate !== undefined && ((link as any).lossRate < 0 || (link as any).lossRate > 1)) {
          addError('comms', link.id, `Comm link ${link.id} loss rate must be between 0.0 and 1.0`);
        } else if (link.reliability !== undefined && (link.reliability < 0 || link.reliability > 1)) {
          addError('comms', link.id, `Comm link ${link.id} reliability must be between 0.0 and 1.0`);
        }
      }
      if (!anyOperationalAtStart) {
        addError('comms', 'commLinks', 'Contradictory setting: all communication links are initialized DOWN at tick 0');
      }
    }

    // 6. Timed Injects
    if (scenario.injects) {
      const injectIds = new Set<string>();
      for (const inj of scenario.injects) {
        if (injectIds.has(inj.id)) {
          addError('injects', inj.id, `Duplicate inject ID detected: ${inj.id}`);
        }
        injectIds.add(inj.id);

        if (inj.triggerTick < 0 || inj.triggerTick > scenario.maxDurationTicks) {
          addError('injects', inj.id, `Inject ${inj.id} trigger tick (${inj.triggerTick}) exceeds max scenario duration (${scenario.maxDurationTicks})`);
        }
        if (inj.targetEntityId && entityIdsSet.size > 0 && !entityIdsSet.has(inj.targetEntityId)) {
          addError('injects', inj.id, `Inject ${inj.id} references missing target entity ${inj.targetEntityId}`);
        }
        if (inj.targetLinkId && linkIdsSet.size > 0 && !linkIdsSet.has(inj.targetLinkId)) {
          addError('injects', inj.id, `Inject ${inj.id} references missing target comm link ${inj.targetLinkId}`);
        }
      }
    }

    // 7. Situation Awareness Probes & Evaluation Rubric
    if (scenario.probeSchedule) {
      const probeIds = new Set<string>();
      for (const prb of scenario.probeSchedule) {
        if (probeIds.has(prb.id)) {
          addError('probes', prb.id, `Duplicate probe ID detected: ${prb.id}`);
        }
        probeIds.add(prb.id);
        if (prb.triggerTick < 0 || prb.triggerTick > scenario.maxDurationTicks) {
          addError('probes', prb.id, `Probe ${prb.id} trigger tick (${prb.triggerTick}) exceeds scenario duration`);
        }
        if (!prb.questions || prb.questions.length === 0) {
          addError('probes', prb.id, `Probe schedule ${prb.id} contains no assessment questions`);
        }
      }
    }

    if (scenario.scoringRubric) {
      const procVals = Object.values(scenario.scoringRubric.processWeights || {});
      const outVals = Object.values(scenario.scoringRubric.outcomeWeights || {});
      if ([...procVals, ...outVals].some((w) => typeof w !== 'number' || w < 0 || w > 1)) {
        addError('rubric', 'weights', 'Contradictory evaluation weights: all rubric weights must be between 0.0 and 1.0');
      }
      const procSum = procVals.reduce((a, b) => a + b, 0);
      const outSum = outVals.reduce((a, b) => a + b, 0);
      if (procVals.length > 0 && Math.abs(procSum - 1) > 0.15) {
        addWarning('rubric', 'processWeights', `Process evaluation weights sum to ${procSum.toFixed(2)} (recommended 1.00)`);
      }
      if (outVals.length > 0 && Math.abs(outSum - 1) > 0.15) {
        addWarning('rubric', 'outcomeWeights', `Outcome evaluation weights sum to ${outSum.toFixed(2)} (recommended 1.00)`);
      }
    }

    const isValid = errors.length === 0;
    return {
      valid: isValid,
      isValid,
      errors,
      warnings,
    };
  }

  /**
   * List all available scenarios (built-in + custom database scenarios).
   */
  public listScenarios(options?: {
    search?: string;
    difficulty?: string;
    domain?: string;
    includeArchived?: boolean;
    creatorId?: string;
  }): ScenarioSummary[] {
    const list: ScenarioSummary[] = [];

    // 1. Built-in scenarios
    for (const s of BUILT_IN_SCENARIOS) {
      const validation = this.validateScenario(s);
      list.push({
        id: s.id,
        name: s.name,
        title: s.name,
        version: s.version,
        description: s.description,
        commandersIntent: s.commandersIntent,
        difficultyPreset: s.difficultyPreset,
        terrainDims: { width: s.map.width, height: s.map.height },
        initialEntityCount: s.entities.length,
        injectCount: s.injects.length,
        probeCount: s.probeSchedule.length,
        maxTicks: s.maxDurationTicks,
        isBuiltIn: true,
        isPublished: true,
        isArchived: false,
        validationStatus: validation.errors.length > 0 ? 'ERRORS' : validation.warnings.length > 0 ? 'WARNINGS' : 'VALID',
        validation: {
          valid: validation.valid,
          isValid: validation.isValid,
          errorCount: validation.errors.length,
          warningCount: validation.warnings.length,
        },
        tags: s.tags || [],
        createdBy: 'usr-system',
        createdByName: 'Directing Staff Faculty (DSSC Built-In)',
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      });
    }

    // 2. Custom database scenarios
    const rows = db.prepare(`
      SELECT cs.*, u.display_name as creator_name
      FROM custom_scenarios cs
      LEFT JOIN users u ON cs.created_by = u.id
      WHERE cs.is_archived = ? OR ? = 1
      ORDER BY cs.updated_at DESC
    `).all(options?.includeArchived ? 1 : 0, options?.includeArchived ? 1 : 0) as any[];

    for (const r of rows) {
      try {
        const parsedMap = JSON.parse(r.map_json);
        const parsedEntities = JSON.parse(r.entities_json);
        const parsedInjects = JSON.parse(r.injects_json);
        const parsedProbes = JSON.parse(r.probe_schedule_json);
        const parsedTags = JSON.parse(r.tags_json || '[]');

        const hasErrors = r.validation_status === 'ERRORS';
        const hasWarnings = r.validation_status === 'WARNINGS';

        list.push({
          id: r.id,
          name: r.name,
          title: r.name,
          version: r.version,
          description: r.description,
          commandersIntent: r.commanders_intent,
          difficultyPreset: r.difficulty_preset as DifficultyPreset,
          terrainDims: { width: parsedMap.width || 60, height: parsedMap.height || 40 },
          initialEntityCount: parsedEntities.length || 0,
          injectCount: parsedInjects.length || 0,
          probeCount: parsedProbes.length || 0,
          maxTicks: r.max_duration_ticks,
          isBuiltIn: false,
          isPublished: Boolean(r.is_published),
          isArchived: Boolean(r.is_archived),
          validationStatus: r.validation_status as any,
          validation: {
            valid: !hasErrors,
            isValid: !hasErrors,
            errorCount: hasErrors ? 1 : 0,
            warningCount: hasWarnings ? 1 : 0,
          },
          tags: parsedTags,
          createdBy: r.created_by,
          createdByName: r.creator_name || 'Directing Staff Officer',
          createdAt: r.created_at,
          updatedAt: r.updated_at,
        });
      } catch (err) {
        console.warn(`Failed to parse custom scenario ${r.id}:`, err);
      }
    }

    // Apply filtering
    let filtered = list;
    if (options?.search) {
      const q = options.search.toLowerCase();
      filtered = filtered.filter(
        (s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q) || s.tags.some((t) => t.toLowerCase().includes(q))
      );
    }
    if (options?.difficulty) {
      filtered = filtered.filter((s) => s.difficultyPreset === options.difficulty);
    }
    if (options?.domain) {
      const dom = options.domain.toLowerCase();
      filtered = filtered.filter((s) => s.tags.some((t) => t.toLowerCase().includes(dom)));
    }
    if (options?.creatorId) {
      filtered = filtered.filter((s) => s.createdBy === options.creatorId);
    }

    return filtered;
  }

  /**
   * Retrieve a full scenario by ID (built-in or custom).
   */
  public getScenario(id: string): Scenario | null {
    // 1. Check built-ins
    const builtIn = BUILT_IN_SCENARIOS.find((s) => s.id === id);
    if (builtIn) return builtIn;

    // 2. Check custom database table
    const row = db.prepare('SELECT * FROM custom_scenarios WHERE id = ?').get(id) as any;
    if (!row) return null;

    try {
      return {
        id: row.id,
        version: row.version,
        name: row.name,
        description: row.description,
        commandersIntent: row.commanders_intent,
        difficultyPreset: row.difficulty_preset as DifficultyPreset,
        map: JSON.parse(row.map_json),
        entities: JSON.parse(row.entities_json),
        commNodes: JSON.parse(row.comm_nodes_json),
        commLinks: JSON.parse(row.comm_links_json),
        objectives: JSON.parse(row.objectives_json),
        injects: JSON.parse(row.injects_json),
        probeSchedule: JSON.parse(row.probe_schedule_json),
        scoringRubric: JSON.parse(row.scoring_rubric_json),
        degradationProfile: JSON.parse(row.degradation_profile_json),
        maxDurationTicks: row.max_duration_ticks,
        createdBy: row.created_by,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        isBuiltIn: false,
        tags: JSON.parse(row.tags_json || '[]'),
      };
    } catch (err) {
      console.error(`Error hydrating scenario ${id}:`, err);
      return null;
    }
  }

  /**
   * Create a new custom scenario.
   */
  public createScenario(author: AuthUser, scenarioData: Partial<Scenario>): Scenario {
    const perm = checkPermission(author, 'CREATE_ROOM'); // Instructors & Admins
    if (!perm.allowed) {
      throw new Error('Only Directing Staff (Instructors/Admins) may author scenarios');
    }

    const id = scenarioData.id || `scen-${crypto.randomUUID().substring(0, 8)}`;
    const now = new Date().toISOString();

    const width = scenarioData.map?.width || 60;
    const height = scenarioData.map?.height || 40;
    const terrain =
      scenarioData.map?.terrain && scenarioData.map.terrain.length > 0
        ? scenarioData.map.terrain
        : generateDefaultTerrain(width, height);

    const fullScenario: Scenario = {
      id,
      version: 1,
      name: scenarioData.name || 'NEW OPERATIONAL SCENARIO',
      description: scenarioData.description || 'Custom military exercise authored at DSSC Wellington.',
      commandersIntent: scenarioData.commandersIntent || 'Execute mission directives under degraded comms.',
      difficultyPreset: scenarioData.difficultyPreset || 'CONTESTED',
      map: {
        width,
        height,
        terrain,
        label: scenarioData.map?.label || 'Tactical Sector Grid',
      },
      entities: (scenarioData.entities && scenarioData.entities.length > 0
        ? scenarioData.entities
        : [
            {
              id: 'blue-hq-cmd',
              displayName: 'HQ Command Post',
              type: 'HQ' as const,
              side: 'BLUE' as const,
              position: { x: 5, y: Math.floor(height / 2) },
              strength: 100,
              isAlive: true,
              concealment: 0.2,
              sensors: [
                {
                  id: 's-rad-1',
                  type: 'RADAR' as const,
                  rangeGridUnits: 12,
                  accuracyPct: 0.9,
                  affectedByJamming: true,
                  affectedByEMCON: true,
                },
              ],
            },
          ]
      ).map((ent) => ({
        ...ent,
        displayName: ent.displayName || (ent as any).callsign || ent.id,
        concealment: typeof ent.concealment === 'number' ? ent.concealment : 0.2,
        isAlive: typeof ent.isAlive === 'boolean' ? ent.isAlive : true,
        sensors: Array.isArray(ent.sensors) ? ent.sensors : [],
      })),
      commNodes: scenarioData.commNodes || [
        {
          id: 'node-hq',
          type: 'HQ',
          entityId: 'blue-hq-cmd',
          position: { x: 5, y: Math.floor(height / 2) },
          activePace: 'PRIMARY',
          emcon: 'ACTIVE',
          availablePace: ['PRIMARY', 'ALTERNATE', 'CONTINGENCY', 'EMERGENCY'],
        },
      ],
      commLinks: scenarioData.commLinks || [],
      objectives: scenarioData.objectives || [
        {
          id: 'obj-primary',
          label: 'Establish Secure Sector Communications',
          description: 'Deploy alternate PACE link and maintain joint datalink.',
          position: { x: 15, y: 15 },
          radiusGridUnits: 3,
          side: 'BLUE',
          completed: false,
          failed: false,
        },
      ],
      injects: scenarioData.injects || [],
      probeSchedule: scenarioData.probeSchedule || [],
      scoringRubric: scenarioData.scoringRubric || {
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
      degradationProfile: scenarioData.degradationProfile || DIFFICULTY_PRESETS[scenarioData.difficultyPreset || 'CONTESTED']!,
      maxDurationTicks: scenarioData.maxDurationTicks || 600,
      createdBy: author.id,
      createdAt: now,
      updatedAt: now,
      isBuiltIn: false,
      tags: scenarioData.tags || ['custom', 'dssc'],
    };

    const validation = this.validateScenario(fullScenario);
    const validationStatus = validation.errors.length > 0 ? 'ERRORS' : validation.warnings.length > 0 ? 'WARNINGS' : 'VALID';

    db.prepare(`
      INSERT INTO custom_scenarios (
        id, version, name, description, commanders_intent, difficulty_preset,
        map_json, entities_json, comm_nodes_json, comm_links_json, objectives_json,
        injects_json, probe_schedule_json, scoring_rubric_json, degradation_profile_json,
        max_duration_ticks, created_by, created_at, updated_at, is_published, is_archived,
        validation_status, tags_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)
    `).run(
      fullScenario.id,
      fullScenario.version,
      fullScenario.name,
      fullScenario.description,
      fullScenario.commandersIntent,
      fullScenario.difficultyPreset,
      JSON.stringify(fullScenario.map),
      JSON.stringify(fullScenario.entities),
      JSON.stringify(fullScenario.commNodes),
      JSON.stringify(fullScenario.commLinks),
      JSON.stringify(fullScenario.objectives),
      JSON.stringify(fullScenario.injects),
      JSON.stringify(fullScenario.probeSchedule),
      JSON.stringify(fullScenario.scoringRubric),
      JSON.stringify(fullScenario.degradationProfile),
      fullScenario.maxDurationTicks,
      author.id,
      now,
      now,
      validationStatus,
      JSON.stringify(fullScenario.tags)
    );

    authService.logAudit(author.id, 'SCENARIO_CREATED', 'SCENARIO', fullScenario.id, { name: fullScenario.name });

    return fullScenario;
  }

  /**
   * Update an existing custom scenario.
   */
  public updateScenario(id: string, author: AuthUser, updates: Partial<Scenario>): Scenario {
    const existing = this.getScenario(id);
    if (!existing) throw new Error('Scenario not found');
    if (existing.isBuiltIn) {
      throw new Error('Built-in baseline scenarios are protected and cannot be directly modified. Use Duplicate to author a custom variant.');
    }

    if (existing.createdBy !== author.id && author.systemRole !== 'ADMIN') {
      throw new Error('Only the authoring instructor or system administrator may edit this scenario');
    }

    const now = new Date().toISOString();
    const updated: Scenario = {
      ...existing,
      ...updates,
      id,
      updatedAt: now,
    };

    const validation = this.validateScenario(updated);
    const validationStatus = validation.errors.length > 0 ? 'ERRORS' : validation.warnings.length > 0 ? 'WARNINGS' : 'VALID';

    db.prepare(`
      UPDATE custom_scenarios SET
        name = ?, description = ?, commanders_intent = ?, difficulty_preset = ?,
        map_json = ?, entities_json = ?, comm_nodes_json = ?, comm_links_json = ?,
        objectives_json = ?, injects_json = ?, probe_schedule_json = ?,
        scoring_rubric_json = ?, degradation_profile_json = ?, max_duration_ticks = ?,
        updated_at = ?, validation_status = ?, tags_json = ?
      WHERE id = ?
    `).run(
      updated.name,
      updated.description,
      updated.commandersIntent,
      updated.difficultyPreset,
      JSON.stringify(updated.map),
      JSON.stringify(updated.entities),
      JSON.stringify(updated.commNodes),
      JSON.stringify(updated.commLinks),
      JSON.stringify(updated.objectives),
      JSON.stringify(updated.injects),
      JSON.stringify(updated.probeSchedule),
      JSON.stringify(updated.scoringRubric),
      JSON.stringify(updated.degradationProfile),
      updated.maxDurationTicks,
      now,
      validationStatus,
      JSON.stringify(updated.tags),
      id
    );

    authService.logAudit(author.id, 'SCENARIO_UPDATED', 'SCENARIO', id, { name: updated.name });

    return updated;
  }

  /**
   * Duplicate an existing built-in or custom scenario.
   */
  public duplicateScenario(id: string, author: AuthUser, newName?: string): Scenario {
    const src = this.getScenario(id);
    if (!src) throw new Error('Source scenario not found');
    const { id: _srcId, ...restSrc } = src;
    const copyData: Partial<Scenario> = {
      ...restSrc,
      name: newName || `COPY OF ${src.name}`,
      isBuiltIn: false,
    };

    return this.createScenario(author, copyData);
  }

  /**
   * Import scenario from JSON payload.
   */
  public importScenario(author: AuthUser, payload: any, newName?: string): Scenario {
    if (!payload || typeof payload !== 'object' || !payload.name) {
      throw new Error('Invalid scenario payload: expected JSON object with scenario definition');
    }
    const cleanPayload: Partial<Scenario> = {
      ...payload,
      id: undefined,
      name: newName || payload.name || 'Imported Scenario',
      isBuiltIn: false,
    };
    return this.createScenario(author, cleanPayload);
  }

  /**
   * Archive scenario.
   */
  public archiveScenario(id: string, author: AuthUser): { success: boolean; isArchived: boolean } {
    const perm = checkPermission(author, 'MANAGE_SCENARIOS');
    if (!perm.allowed) throw new Error(perm.reason || 'Only Directing Staff may archive scenarios');
    const s = this.getScenario(id);
    if (!s) throw new Error('Scenario not found');
    if (s.isBuiltIn) throw new Error('Built-in scenarios cannot be archived');

    db.prepare('UPDATE custom_scenarios SET is_archived = 1, updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), id);
    authService.logAudit(author.id, 'SCENARIO_ARCHIVED', 'SCENARIO', id);
    return { success: true, isArchived: true };
  }

  /**
   * Restore scenario from archive.
   */
  public restoreScenario(id: string, author: AuthUser): { success: boolean; isArchived: boolean } {
    const perm = checkPermission(author, 'MANAGE_SCENARIOS');
    if (!perm.allowed) throw new Error(perm.reason || 'Only Directing Staff may restore scenarios');
    const s = this.getScenario(id);
    if (!s) throw new Error('Scenario not found');
    db.prepare('UPDATE custom_scenarios SET is_archived = 0, updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), id);
    authService.logAudit(author.id, 'SCENARIO_RESTORED', 'SCENARIO', id);
    return { success: true, isArchived: false };
  }

  /**
   * Delete scenario (safely checked against running exercises).
   */
  public deleteScenario(id: string, author: AuthUser): void {
    const perm = checkPermission(author, 'MANAGE_SCENARIOS');
    if (!perm.allowed) throw new Error(perm.reason || 'Only Directing Staff may delete scenarios');
    const s = this.getScenario(id);
    if (!s) throw new Error('Scenario not found');
    if (s.isBuiltIn) throw new Error('Cannot delete built-in scenarios');

    // Check if referenced by active running room
    const activeRoom = db.prepare("SELECT id FROM rooms WHERE scenario_id = ? AND status IN ('LOBBY', 'RUNNING', 'PAUSED')")
      .get(id) as any;
    if (activeRoom) {
      throw new Error('Cannot delete scenario: currently active in exercise room ' + activeRoom.id);
    }

    db.prepare('DELETE FROM custom_scenarios WHERE id = ?').run(id);
    authService.logAudit(author.id, 'SCENARIO_DELETED', 'SCENARIO', id);
  }

  /**
   * Publish a scenario version into the repository.
   */
  public publishScenario(id: string, author: AuthUser, changeNotes?: string): {
    success: boolean;
    publishedVersion: number;
    scenario: Scenario;
  } {
    const perm = checkPermission(author, 'MANAGE_SCENARIOS');
    if (!perm.allowed) throw new Error(perm.reason || 'Only Directing Staff may publish scenarios');
    const s = this.getScenario(id);
    if (!s) throw new Error('Scenario not found');

    const validation = this.validateScenario(s);
    if (!validation.valid) {
      throw new Error(`Cannot publish scenario with blocking errors: ${validation.errors.map((e) => e.message).join('; ')}`);
    }

    const maxRow = db
      .prepare('SELECT MAX(version) as maxVer FROM scenario_versions WHERE scenario_id = ?')
      .get(id) as { maxVer: number | null } | undefined;
    const publishedVer = maxRow?.maxVer ? Math.max(s.version || 1, maxRow.maxVer + 1) : (s.version || 1);
    const nextDraftVer = publishedVer + 1;
    const now = new Date().toISOString();
    const publishedSnap: Scenario = { ...s, version: publishedVer };

    // Store immutable version snapshot
    const versionId = `ver-${crypto.randomUUID().substring(0, 8)}`;
    db.prepare(`
      INSERT INTO scenario_versions (id, scenario_id, version, scenario_json, published_by, published_at, change_notes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(versionId, id, publishedVer, JSON.stringify(publishedSnap), author.id, now, changeNotes || 'Published release');

    // Update custom scenario status
    db.prepare(`
      UPDATE custom_scenarios SET
        is_published = 1, version = ?, updated_at = ?
      WHERE id = ?
    `).run(nextDraftVer, now, id);

    authService.logAudit(author.id, 'SCENARIO_PUBLISHED', 'SCENARIO', id, { version: publishedVer });

    return {
      success: true,
      publishedVersion: publishedVer,
      scenario: this.getScenario(id)!,
    };
  }

  /**
   * Run a sandboxed playability check using the real simulation engine.
   */
  public playtestScenario(scenarioInput: string | Scenario, seed = '42001', testTicks = 20): {
    playable: boolean;
    success: boolean;
    executedTicks: number;
    ticksExecuted: number;
    errors: string[];
    finalStats: { entitiesCount: number; aliveEntities: number };
    logs: string[];
  } {
    const scenario = typeof scenarioInput === 'string' ? this.getScenario(scenarioInput) : scenarioInput;
    if (!scenario) {
      return {
        playable: false,
        success: false,
        executedTicks: 0,
        ticksExecuted: 0,
        errors: ['Scenario not found'],
        finalStats: { entitiesCount: 0, aliveEntities: 0 },
        logs: [],
      };
    }

    const validation = this.validateScenario(scenario);
    if (!validation.valid) {
      return {
        playable: false,
        success: false,
        executedTicks: 0,
        ticksExecuted: 0,
        errors: validation.errors.map((e) => e.message),
        finalStats: { entitiesCount: scenario.entities?.length || 0, aliveEntities: 0 },
        logs: [],
      };
    }

    try {
      // Disposable simulation engine sandbox
      const engine = new SimulationEngine(
        scenario,
        ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER'],
        seed,
        true // replay/sandbox mode
      );

      engine.start('test-sandbox-session');

      let executed = 0;
      for (let i = 0; i < testTicks; i++) {
        engine.tick('test-sandbox-session');
        executed++;
      }

      return {
        playable: true,
        success: true,
        executedTicks: executed,
        ticksExecuted: executed,
        errors: [],
        finalStats: {
          entitiesCount: scenario.entities.length,
          aliveEntities: scenario.entities.filter((e) => e.isAlive).length,
        },
        logs: [`Executed ${executed} simulation ticks in sandboxed engine with seed ${seed}`],
      };
    } catch (err: any) {
      return {
        playable: false,
        success: false,
        executedTicks: 0,
        ticksExecuted: 0,
        errors: [err.message || 'Simulation engine execution crashed during playability test'],
        finalStats: { entitiesCount: 0, aliveEntities: 0 },
        logs: [],
      };
    }
  }
}

export const scenarioManager = new ScenarioManager();
