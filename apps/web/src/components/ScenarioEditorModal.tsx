import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import {
  X,
  Save,
  Send,
  Play,
  RotateCcw,
  CheckCircle,
  AlertTriangle,
  XCircle,
  Info,
  Map as MapIcon,
  Users,
  Target,
  Radio,
  Share2,
  Sliders,
  Clock,
  HelpCircle,
  Award,
  ShieldCheck,
  Plus,
  Trash2,
  Copy,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Paintbrush,
  Download,
} from 'lucide-react';
import type {
  Scenario,
  TerrainCell,
  TerrainType,
  Entity,
  Objective,
  CommNode,
  CommLink,
  TimedInject,
  InjectType,
  ProbeSchedule,
  DifficultyPreset,
} from '@ps26248/schema';
import { DIFFICULTY_PRESETS } from '@ps26248/config';

const TERRAIN_MODIFIERS: Record<TerrainType, { concealmentMod: number; movementMod: number; commMod: number; detectionMod: number }> = {
  OPEN:   { concealmentMod: 0.1, movementMod: 1.0, commMod: 1.0, detectionMod: 1.2 },
  FOREST: { concealmentMod: 0.7, movementMod: 0.6, commMod: 0.6, detectionMod: 0.5 },
  HILLS:  { concealmentMod: 0.4, movementMod: 0.7, commMod: 0.8, detectionMod: 0.9 },
  URBAN:  { concealmentMod: 0.6, movementMod: 0.5, commMod: 0.7, detectionMod: 0.6 },
  WATER:  { concealmentMod: 0.0, movementMod: 0.1, commMod: 1.1, detectionMod: 1.0 },
  ROAD:   { concealmentMod: 0.05, movementMod: 1.5, commMod: 1.0, detectionMod: 1.1 },
};

const TERRAIN_COLORS: Record<TerrainType, string> = {
  OPEN: '#1a3a2a',
  FOREST: '#0e2b1a',
  HILLS: '#4a3f2c',
  URBAN: '#383848',
  WATER: '#0f2f4a',
  ROAD: '#60584c',
};

const TERRAIN_DESCRIPTIONS: Record<TerrainType, string> = {
  OPEN: 'Open plains / standard mobility',
  FOREST: 'Dense canopy cover, reduces detection and slows vehicles',
  HILLS: 'Elevated terrain, provides line of sight advantage',
  URBAN: 'Built-up structures, high concealment and RF attenuation',
  WATER: 'Impassable to land vehicles; naval / maritime transit only',
  ROAD: 'High-speed paved axis with maximum transit velocity',
};

type EditorTab =
  | 'general'
  | 'map'
  | 'entities'
  | 'objectives'
  | 'comms'
  | 'pace'
  | 'degradation'
  | 'injects'
  | 'probes'
  | 'scoring'
  | 'validation';

export const ScenarioEditorModal: React.FC = () => {
  const {
    isScenarioEditorOpen,
    editingScenarioId,
    closeScenarioEditor,
    openScenarioLibrary,
    refreshScenarios,
    authFetch,
    currentUser,
  } = useSimulation();

  const [activeTab, setActiveTab] = useState<EditorTab>('general');
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [saveMessage, setSaveMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  // Scenario working draft state
  const [scenario, setScenario] = useState<Scenario | null>(null);

  // Canvas map editor state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [selectedBrush, setSelectedBrush] = useState<TerrainType>('OPEN');
  const [isMouseDown, setIsMouseDown] = useState<boolean>(false);
  const [zoom, setZoom] = useState<number>(1.0);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [hoveredCell, setHoveredCell] = useState<{ x: number; y: number; type: TerrainType } | null>(null);

  // Validation & Playtest state
  const [validationResult, setValidationResult] = useState<{
    valid: boolean;
    errors: { section: string; field: string; message: string; severity: string }[];
    warnings: { section: string; field: string; message: string; severity: string }[];
  } | null>(null);

  const [playtestResult, setPlaytestResult] = useState<{
    playable: boolean;
    executedTicks: number;
    errors: string[];
    logs: string[];
    finalStats?: { entitiesCount: number; aliveEntities: number };
  } | null>(null);

  // Load existing or initialize fresh scenario draft
  useEffect(() => {
    if (!isScenarioEditorOpen) return;

    if (editingScenarioId) {
      authFetch(`/api/scenarios/${editingScenarioId}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.scenario) {
            setScenario(data.scenario);
            setValidationResult(data.validation || null);
            setHasUnsavedChanges(false);
          }
        })
        .catch((err) => console.error('Failed to load scenario:', err));
    } else {
      // Create new initial template draft
      const width = 40;
      const height = 30;
      const terrain: TerrainCell[] = [];
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          let type: TerrainType = 'OPEN';
          if (x === 15 && y >= 5 && y <= 25) type = 'ROAD';
          else if (x > 25 && y < 12) type = 'FOREST';
          else if (x < 10 && y > 18) type = 'HILLS';
          const mods = TERRAIN_MODIFIERS[type];
          terrain.push({
            x,
            y,
            type,
            concealmentMod: mods.concealmentMod,
            movementMod: mods.movementMod,
            commMod: mods.commMod,
            detectionMod: mods.detectionMod,
          });
        }
      }

      const initialDraft: Scenario = {
        id: `scen-${Math.random().toString(36).substring(2, 9)}`,
        name: 'NEW TACTICAL EXERCISE',
        version: 1,
        description: 'Multi-domain operational wargame authored at DSSC Wellington.',
        commandersIntent: 'Maintain operational momentum despite adversarial communications jamming.',
        difficultyPreset: 'CONTESTED',
        maxDurationTicks: 600,
        map: {
          width,
          height,
          label: 'Tactical Sector Grid',
          terrain,
        },
        entities: [
          {
            id: 'blue-hq-cp',
            displayName: 'Blue HQ Command Post',
            type: 'HQ',
            side: 'BLUE',
            position: { x: 5, y: 15 },
            strength: 100,
            isAlive: true,
            concealment: 0.3,
            sensors: [{ id: 's-rad-hq', type: 'RADAR', rangeGridUnits: 12, accuracyPct: 0.9, affectedByJamming: true, affectedByEMCON: true }],
          },
          {
            id: 'blue-inf-1',
            displayName: '1st Infantry Platoon',
            type: 'PLATOON',
            side: 'BLUE',
            position: { x: 12, y: 15 },
            strength: 100,
            isAlive: true,
            concealment: 0.2,
            sensors: [{ id: 's-vis-inf', type: 'VISUAL', rangeGridUnits: 6, accuracyPct: 0.85, affectedByJamming: false, affectedByEMCON: false }],
          },
        ],
        commNodes: [
          {
            id: 'node-hq',
            type: 'HQ',
            entityId: 'blue-hq-cp',
            position: { x: 5, y: 15 },
            activePace: 'PRIMARY',
            emcon: 'ACTIVE',
            availablePace: ['PRIMARY', 'ALTERNATE', 'CONTINGENCY', 'EMERGENCY'],
          },
          {
            id: 'node-inf',
            type: 'UNIT',
            entityId: 'blue-inf-1',
            position: { x: 12, y: 15 },
            activePace: 'PRIMARY',
            emcon: 'ACTIVE',
            availablePace: ['PRIMARY', 'ALTERNATE', 'CONTINGENCY', 'EMERGENCY'],
          },
        ],
        commLinks: [
          {
            id: 'link-hq-inf',
            fromNodeId: 'node-hq',
            toNodeId: 'node-inf',
            paceTier: 'PRIMARY',
            bandwidthKbps: 64,
            latencyMs: 120,
            reliability: 0.95,
            jammingLevel: 0,
            cyberCompromised: false,
            terrainMasking: 0.1,
            status: 'UP',
            degradation: DIFFICULTY_PRESETS['BASELINE']!,
          },
        ],
        objectives: [
          {
            id: 'obj-reach-ridge',
            label: 'Reach Sector Bravo Ridge',
            description: 'Maneuver 1st Infantry Platoon to secure elevated ridge line.',
            position: { x: 25, y: 10 },
            radiusGridUnits: 3,
            side: 'BLUE',
            completed: false,
            failed: false,
          },
        ],
        degradationProfile: DIFFICULTY_PRESETS['CONTESTED']!,
        injects: [
          {
            id: 'inj-jamming-01',
            triggerTick: 60,
            label: 'Adversarial Stand-Off Jamming',
            description: 'Red EW platform initiates directional VHF barrage jamming',
            type: 'JAM_BURST',
            parameters: { targetLink: 'link-hq-inf', lossRate: 0.85, duration: 30 },
            triggered: false,
          },
        ],
        probeSchedule: [
          {
            id: 'prb-01',
            triggerTick: 100,
            label: 'SAGAT Phase Line Freeze Probe',
            pauseType: 'TEAM',
            durationSeconds: 120,
            questions: [
              {
                id: 'q1',
                text: 'What is the current operational status of Blue Lead Infantry?',
                type: 'STATUS',
                entityId: 'blue-inf-1',
                correctAnswerFromGroundTruth: true,
              },
            ],
          },
        ],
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
        createdBy: currentUser?.id || 'usr-white-cell',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        isBuiltIn: false,
        tags: ['land', 'ew', 'contested'],
      };

      setScenario(initialDraft);
      setHasUnsavedChanges(true);
    }
  }, [isScenarioEditorOpen, editingScenarioId, authFetch, currentUser]);

  // Run live validation whenever scenario edits occur
  const runValidation = useCallback(async (s: Scenario) => {
    try {
      const res = await authFetch('/api/scenarios/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(s),
      });
      if (res.ok) {
        const data = await res.json();
        setValidationResult(data.validation);
      }
    } catch {}
  }, [authFetch]);

  // Update scenario helper
  const updateDraft = (updater: (prev: Scenario) => Scenario) => {
    setScenario((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      setHasUnsavedChanges(true);
      runValidation(next);
      return next;
    });
  };

  // Canvas Terrain Painter rendering loop
  useEffect(() => {
    if (activeTab !== 'map' || !scenario) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = scenario.map.width;
    const height = scenario.map.height;
    const cellSize = 16 * zoom;

    canvas.width = Math.max(width * cellSize + 40, 600);
    canvas.height = Math.max(height * cellSize + 40, 480);

    ctx.fillStyle = '#060d17';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Build fast terrain lookup
    const terrainMap = new Map<string, TerrainType>();
    for (const cell of scenario.map.terrain) {
      terrainMap.set(`${cell.x},${cell.y}`, cell.type);
    }

    const startX = 20 + pan.x;
    const startY = 20 + pan.y;

    // Draw Grid Cells
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const type = terrainMap.get(`${x},${y}`) || 'OPEN';
        const color = TERRAIN_COLORS[type] || TERRAIN_COLORS.OPEN;

        const px = startX + x * cellSize;
        const py = startY + y * cellSize;

        ctx.fillStyle = color;
        ctx.fillRect(px, py, cellSize, cellSize);

        ctx.strokeStyle = 'rgba(255,255,255,0.06)';
        ctx.lineWidth = 0.5;
        ctx.strokeRect(px, py, cellSize, cellSize);
      }
    }

    // Draw Unit Markers on Canvas
    for (const ent of scenario.entities) {
      const px = startX + ent.position.x * cellSize + cellSize / 2;
      const py = startY + ent.position.y * cellSize + cellSize / 2;

      ctx.beginPath();
      ctx.arc(px, py, Math.max(cellSize * 0.4, 4), 0, Math.PI * 2);
      ctx.fillStyle = ent.side === 'BLUE' ? '#06b6d4' : ent.side === 'RED' ? '#ef4444' : '#f59e0b';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.stroke();

      if (cellSize >= 14) {
        ctx.fillStyle = '#ffffff';
        ctx.font = '8px "JetBrains Mono"';
        ctx.textAlign = 'center';
        ctx.fillText(ent.type.substring(0, 3), px, py + 3);
      }
    }

    // Draw Hover Highlight
    if (hoveredCell && hoveredCell.x >= 0 && hoveredCell.x < width && hoveredCell.y >= 0 && hoveredCell.y < height) {
      const px = startX + hoveredCell.x * cellSize;
      const py = startY + hoveredCell.y * cellSize;
      ctx.strokeStyle = '#06b6d4';
      ctx.lineWidth = 2;
      ctx.strokeRect(px, py, cellSize, cellSize);
    }
  }, [activeTab, scenario, zoom, pan, hoveredCell]);

  // Canvas mouse painting handlers
  const handleCanvasPaint = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!scenario) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const clientX = e.clientX - rect.left;
    const clientY = e.clientY - rect.top;

    const cellSize = 16 * zoom;
    const startX = 20 + pan.x;
    const startY = 20 + pan.y;

    const gridX = Math.floor((clientX - startX) / cellSize);
    const gridY = Math.floor((clientY - startY) / cellSize);

    if (gridX >= 0 && gridX < scenario.map.width && gridY >= 0 && gridY < scenario.map.height) {
      updateDraft((draft) => {
        const nextTerrain = [...draft.map.terrain];
        const existingIdx = nextTerrain.findIndex((c) => c.x === gridX && c.y === gridY);
        const mods = TERRAIN_MODIFIERS[selectedBrush] || { concealmentMod: 0.1, movementMod: 1.0, commMod: 1.0, detectionMod: 1.0 };
        const cellData: TerrainCell = {
          x: gridX,
          y: gridY,
          type: selectedBrush,
          concealmentMod: mods.concealmentMod,
          movementMod: mods.movementMod,
          commMod: mods.commMod,
          detectionMod: mods.detectionMod,
        };
        if (existingIdx >= 0) {
          nextTerrain[existingIdx] = cellData;
        } else {
          nextTerrain.push(cellData);
        }
        return {
          ...draft,
          map: { ...draft.map, terrain: nextTerrain },
        };
      });
    }
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!scenario) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const clientX = e.clientX - rect.left;
    const clientY = e.clientY - rect.top;

    const cellSize = 16 * zoom;
    const startX = 20 + pan.x;
    const startY = 20 + pan.y;

    const gridX = Math.floor((clientX - startX) / cellSize);
    const gridY = Math.floor((clientY - startY) / cellSize);

    if (gridX >= 0 && gridX < scenario.map.width && gridY >= 0 && gridY < scenario.map.height) {
      const cell = scenario.map.terrain.find((c) => c.x === gridX && c.y === gridY);
      setHoveredCell({ x: gridX, y: gridY, type: cell?.type || 'OPEN' });

      if (isMouseDown) {
        handleCanvasPaint(e);
      }
    } else {
      setHoveredCell(null);
    }
  };

  const [persistedCustomId, setPersistedCustomId] = useState<string | null>(() =>
    editingScenarioId && !editingScenarioId.startsWith('11111111') ? editingScenarioId : null
  );

  useEffect(() => {
    setPersistedCustomId(editingScenarioId && !editingScenarioId.startsWith('11111111') ? editingScenarioId : null);
  }, [editingScenarioId]);

  const handleSaveDraft = async (): Promise<boolean> => {
    if (!scenario) return false;
    setIsSaving(true);
    setSaveMessage(null);
    try {
      const targetCustomId = persistedCustomId || (editingScenarioId && !editingScenarioId.startsWith('11111111') ? editingScenarioId : null);
      const isExistingCustom = Boolean(targetCustomId);
      const method = isExistingCustom ? 'PUT' : 'POST';
      const url = isExistingCustom ? `/api/scenarios/${targetCustomId}` : '/api/scenarios';

      const res = await authFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(scenario),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to save scenario');
      }

      const savedData = await res.json().catch(() => null);
      setPersistedCustomId(savedData?.scenario?.id || scenario.id);
      setHasUnsavedChanges(false);
      setSaveMessage({ text: 'Draft saved successfully to faculty repository!', type: 'success' });
      await refreshScenarios();
      setTimeout(() => setSaveMessage(null), 3000);
      return true;
    } catch (err: any) {
      setSaveMessage({ text: err.message, type: 'error' });
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const handlePublish = async () => {
    if (!scenario) return;
    if (validationResult && !validationResult.valid) {
      setSaveMessage({
        text: `Cannot publish scenario with blocking errors: ${validationResult.errors.map((e) => e.message).join(', ')}`,
        type: 'error',
      });
      setActiveTab('validation');
      return;
    }

    setIsSaving(true);
    try {
      // Ensure draft is saved first and abort publish on failure
      const savedOk = await handleSaveDraft();
      if (!savedOk) return;

      const res = await authFetch(`/api/scenarios/${scenario.id}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ changeNotes: 'Instructor published release' }),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to publish scenario release');
      }

      setSaveMessage({ text: 'Scenario published immutable version successfully!', type: 'success' });
      await refreshScenarios();
      closeScenarioEditor();
      openScenarioLibrary();
    } catch (err: any) {
      setSaveMessage({ text: err.message, type: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleRunPlaytest = async () => {
    if (!scenario) return;
    try {
      const res = await authFetch('/api/scenarios/playtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenario, ticks: 30 }),
      });
      const data = await res.json();
      setPlaytestResult(data.playtest);
      setActiveTab('validation');
    } catch (err: any) {
      setSaveMessage({ text: `Playtest failed: ${err.message}`, type: 'error' });
    }
  };

  const handleClose = useCallback(() => {
    if (hasUnsavedChanges) {
      setConfirmDiscardOpen(true);
      return;
    }
    setConfirmDiscardOpen(false);
    closeScenarioEditor();
    openScenarioLibrary();
  }, [hasUnsavedChanges, closeScenarioEditor, openScenarioLibrary]);

  useEffect(() => {
    if (!isScenarioEditorOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasUnsavedChanges) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [isScenarioEditorOpen, hasUnsavedChanges, handleClose]);

  if (!isScenarioEditorOpen || !scenario) return null;

  return (
    <div className="modal-backdrop">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="scenario-editor-title"
        className="modal-box"
        style={{
          width: '98vw',
          maxWidth: 1440,
          height: '96vh',
          display: 'flex',
          flexDirection: 'column',
          padding: 0,
          overflow: 'hidden',
        }}
      >
        {/* ── Editor Top Header ── */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '12px 20px',
            borderBottom: '1px solid var(--border)',
            background: 'var(--bg-surface)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <Radio size={18} color="var(--cyan-bright)" />
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <h2 id="scenario-editor-title" style={{ fontFamily: 'var(--font-tactical)', fontSize: 13, fontWeight: 700, color: 'var(--cyan-bright)', margin: 0 }}>
                  SCENARIO BUILDER: {scenario.name}
                </h2>
                <span
                  style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: 11,
                    padding: '1px 5px',
                    borderRadius: 3,
                    background: hasUnsavedChanges ? 'rgba(245,158,11,0.2)' : 'rgba(34,197,94,0.2)',
                    color: hasUnsavedChanges ? 'var(--amber-bright)' : 'var(--green-bright)',
                    border: `1px solid ${hasUnsavedChanges ? 'rgba(245,158,11,0.4)' : 'rgba(34,197,94,0.4)'}`,
                  }}
                >
                  {hasUnsavedChanges ? 'UNSAVED EDITS' : 'SAVED'}
                </span>
              </div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                ID: {scenario.id} • REVISION: v{scenario.version} • AUTHOR: {currentUser?.displayName}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {/* Quick Playtest Button */}
            <button
              onClick={handleRunPlaytest}
              className="btn btn--tactical"
              style={{ fontSize: 11 }}
              title="Test run scenario through simulation engine"
            >
              <Play size={12} /> PLAYTEST CHECK
            </button>

            {/* Save Draft */}
            <button
              onClick={handleSaveDraft}
              disabled={isSaving}
              className="btn btn--tactical"
              style={{ fontSize: 11 }}
              title="Save changes to database"
            >
              <Save size={12} /> {isSaving ? 'SAVING...' : 'SAVE DRAFT'}
            </button>

            {/* Publish Version */}
            <button
              onClick={handlePublish}
              disabled={isSaving}
              className="btn btn--execute"
              style={{ fontSize: 11 }}
              title="Publish immutable version release"
            >
              <Send size={12} /> PUBLISH RELEASE
            </button>

            <button type="button" onClick={handleClose} className="btn btn--icon" title="Close Builder" aria-label="Close Scenario Builder">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Accessible inline Unsaved Changes confirmation */}
        {confirmDiscardOpen && (
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="editor-unsaved-title"
            style={{
              padding: '10px 20px',
              background: 'rgba(245,158,11,0.16)',
              borderBottom: '1px solid var(--amber)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 10,
            }}
          >
            <span id="editor-unsaved-title" style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--amber-bright)' }}>
              You have unsaved scenario edits. Save draft first or confirm discarding edits to exit.
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" onClick={() => setConfirmDiscardOpen(false)} className="btn btn--tactical" style={{ fontSize: 11 }}>
                KEEP EDITING
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmDiscardOpen(false);
                  setHasUnsavedChanges(false);
                  closeScenarioEditor();
                  openScenarioLibrary();
                }}
                className="btn"
                style={{ fontSize: 11, borderColor: 'var(--red)', color: 'var(--red-bright)' }}
              >
                DISCARD &amp; CLOSE
              </button>
            </div>
          </div>
        )}

        {/* Save message notification */}
        {saveMessage && (
          <div
            role={saveMessage.type === 'error' ? 'alert' : 'status'}
            style={{
              padding: '6px 20px',
              fontFamily: 'var(--font-mono)',
              fontSize: 10,
              fontWeight: 600,
              background: saveMessage.type === 'success' ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)',
              color: saveMessage.type === 'success' ? 'var(--green-bright)' : 'var(--red-bright)',
              borderBottom: '1px solid var(--border)',
            }}
          >
            {saveMessage.text}
          </div>
        )}

        {/* ── Editor Tabs Navigation (All 11 Sections) ── */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 2,
            padding: '4px 12px',
            background: 'rgba(10,17,29,0.9)',
            borderBottom: '1px solid var(--border)',
            overflowX: 'auto',
          }}
        >
          {[
            { id: 'general', label: '1. GENERAL', icon: Info },
            { id: 'map', label: '2. MAP & TERRAIN', icon: MapIcon },
            { id: 'entities', label: '3. UNITS & ASSETS', icon: Users },
            { id: 'objectives', label: '4. OBJECTIVES', icon: Target },
            { id: 'comms', label: '5. COMMS GRAPH', icon: Radio },
            { id: 'pace', label: '6. PACE ORDER', icon: Share2 },
            { id: 'degradation', label: '7. DEGRADATION', icon: Sliders },
            { id: 'injects', label: '8. TIMED INJECTS', icon: Clock },
            { id: 'probes', label: '9. FREEZE PROBES', icon: HelpCircle },
            { id: 'scoring', label: '10. SCORING RUBRIC', icon: Award },
            { id: 'validation', label: '11. VALIDATE & TEST', icon: ShieldCheck },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as EditorTab)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '7px 12px',
                  background: isActive ? 'rgba(6,182,212,0.15)' : 'transparent',
                  color: isActive ? 'var(--cyan-bright)' : 'var(--text-muted)',
                  border: 'none',
                  borderBottom: isActive ? '2px solid var(--cyan-bright)' : '2px solid transparent',
                  borderRadius: 0,
                  fontFamily: 'var(--font-tactical)',
                  fontSize: 10,
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                <Icon size={12} />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* ── Editor Section Content Body ── */}
        <div style={{ flex: 1, overflowY: 'auto', padding: 20, background: '#070f1a' }}>
          {/* ════════════════════════════════════════════════════════════════
             SECTION 1: GENERAL INFORMATION
             ════════════════════════════════════════════════════════════════ */}
          {activeTab === 'general' && (
            <div style={{ maxWidth: 840, display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <label className="input-label">SCENARIO TITLE / CODENAME</label>
                <input
                  type="text"
                  className="text-input w-full"
                  value={scenario.name}
                  onChange={(e) => updateDraft((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="e.g. Operation SILENT THUNDER"
                />
              </div>

              <div>
                <label className="input-label">TACTICAL DESCRIPTION & CONTEXT</label>
                <textarea
                  rows={4}
                  className="text-input w-full"
                  value={scenario.description}
                  onChange={(e) => updateDraft((prev) => ({ ...prev, description: e.target.value }))}
                  placeholder="Provide tactical scenario narrative, operational objectives, and environmental constraints..."
                />
              </div>

              <div>
                <label className="input-label">COMMANDER'S INTENT (STAFF COLLEGE GUIDANCE)</label>
                <textarea
                  rows={3}
                  className="text-input w-full"
                  value={scenario.commandersIntent}
                  onChange={(e) => updateDraft((prev) => ({ ...prev, commandersIntent: e.target.value }))}
                  placeholder="Clear operational end-state guidance when communications fail..."
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                <div>
                  <label className="input-label">DIFFICULTY PRESET</label>
                  <select
                    className="role-select w-full"
                    value={scenario.difficultyPreset}
                    onChange={(e) =>
                      updateDraft((prev) => ({ ...prev, difficultyPreset: e.target.value as DifficultyPreset }))
                    }
                  >
                    <option value="BASELINE">BASELINE (Light degradation / high link quality)</option>
                    <option value="CONTESTED">CONTESTED (Intermittent jamming & dropout)</option>
                    <option value="DENIED">DENIED (Severe multi-domain EW & cyber blackout)</option>
                  </select>
                </div>

                <div>
                  <label className="input-label">MAXIMUM DURATION (SIMULATION TICKS)</label>
                  <input
                    type="number"
                    min={30}
                    max={3600}
                    className="text-input w-full"
                    value={scenario.maxDurationTicks}
                    onChange={(e) =>
                      updateDraft((prev) => ({ ...prev, maxDurationTicks: parseInt(e.target.value, 10) || 600 }))
                    }
                  />
                  <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                    Standard: 600 ticks (~10 minutes real-time at 1s/tick)
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* ════════════════════════════════════════════════════════════════
             SECTION 2: MAP & TERRAIN PAINTER
             ════════════════════════════════════════════════════════════════ */}
          {activeTab === 'map' && (
            <div style={{ display: 'flex', gap: 16, height: '100%', minHeight: 480 }}>
              {/* Left Toolbar */}
              <div
                style={{
                  width: 260,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 14,
                  background: 'rgba(15,23,42,0.6)',
                  border: '1px solid var(--border)',
                  borderRadius: 6,
                  padding: 14,
                }}
              >
                <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 11, fontWeight: 700, color: 'var(--cyan-bright)' }}>
                  TERRAIN BRUSH TOOLS
                </div>

                {/* Terrain Palette */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {(['OPEN', 'FOREST', 'HILLS', 'URBAN', 'WATER', 'ROAD'] as TerrainType[]).map((t) => {
                    const isSelected = selectedBrush === t;
                    return (
                      <button
                        key={t}
                        onClick={() => setSelectedBrush(t)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 10,
                          padding: '6px 10px',
                          background: isSelected ? 'rgba(6,182,212,0.2)' : 'rgba(0,0,0,0.3)',
                          border: isSelected ? '1px solid var(--cyan-bright)' : '1px solid var(--border)',
                          borderRadius: 4,
                          cursor: 'pointer',
                          color: '#ffffff',
                          textAlign: 'left',
                        }}
                      >
                        <div
                          style={{
                            width: 14,
                            height: 14,
                            borderRadius: 2,
                            background: TERRAIN_COLORS[t],
                            border: '1px solid rgba(255,255,255,0.2)',
                          }}
                        />
                        <div style={{ flex: 1 }}>
                          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 600 }}>{t}</div>
                          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{TERRAIN_DESCRIPTIONS[t]}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Grid Dimensions */}
                <div style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                  <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 10, fontWeight: 700, marginBottom: 6 }}>
                    GRID SIZE: {scenario.map.width} x {scenario.map.height}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <div>
                      <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>WIDTH</label>
                      <input
                        type="number"
                        min={10}
                        max={100}
                        value={scenario.map.width}
                        onChange={(e) => {
                          const w = parseInt(e.target.value, 10) || 40;
                          updateDraft((draft) => ({
                            ...draft,
                            map: { ...draft.map, width: w },
                          }));
                        }}
                        className="text-input w-full"
                        style={{ height: 26, fontSize: 10 }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>HEIGHT</label>
                      <input
                        type="number"
                        min={10}
                        max={100}
                        value={scenario.map.height}
                        onChange={(e) => {
                          const h = parseInt(e.target.value, 10) || 30;
                          updateDraft((draft) => ({
                            ...draft,
                            map: { ...draft.map, height: h },
                          }));
                        }}
                        className="text-input w-full"
                        style={{ height: 26, fontSize: 10 }}
                      />
                    </div>
                  </div>
                </div>

                {/* Zoom Controls */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                  <button
                    onClick={() => setZoom((z) => Math.min(z + 0.2, 2.5))}
                    className="btn btn--icon"
                    title="Zoom in"
                  >
                    <ZoomIn size={13} />
                  </button>
                  <button
                    onClick={() => setZoom((z) => Math.max(z - 0.2, 0.6))}
                    className="btn btn--icon"
                    title="Zoom out"
                  >
                    <ZoomOut size={13} />
                  </button>
                  <button
                    onClick={() => {
                      setZoom(1.0);
                      setPan({ x: 0, y: 0 });
                    }}
                    className="btn btn--icon"
                    title="Reset viewport"
                  >
                    <RotateCcw size={13} />
                  </button>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginLeft: 'auto' }}>
                    {(zoom * 100).toFixed(0)}%
                  </span>
                </div>

                {/* Cell Inspection tooltip */}
                {hoveredCell && (
                  <div
                    style={{
                      background: 'rgba(0,0,0,0.4)',
                      padding: '6px 8px',
                      borderRadius: 4,
                      border: '1px solid var(--border)',
                      fontFamily: 'var(--font-mono)',
                      fontSize: 10,
                    }}
                  >
                    <div>
                      COORD: <strong>[{hoveredCell.x}, {hoveredCell.y}]</strong>
                    </div>
                    <div>
                      TERRAIN: <strong style={{ color: 'var(--cyan-bright)' }}>{hoveredCell.type}</strong>
                    </div>
                  </div>
                )}
              </div>

              {/* Canvas Interactive Grid */}
              <div
                style={{
                  flex: 1,
                  background: '#040913',
                  border: '1px solid var(--border)',
                  borderRadius: 6,
                  overflow: 'auto',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  position: 'relative',
                }}
              >
                <canvas
                  ref={canvasRef}
                  onMouseDown={(e) => {
                    setIsMouseDown(true);
                    handleCanvasPaint(e);
                  }}
                  onMouseUp={() => setIsMouseDown(false)}
                  onMouseLeave={() => {
                    setIsMouseDown(false);
                    setHoveredCell(null);
                  }}
                  onMouseMove={handleCanvasMouseMove}
                  style={{ cursor: 'crosshair', display: 'block' }}
                />
              </div>
            </div>
          )}

          {/* ════════════════════════════════════════════════════════════════
             SECTION 3: UNITS & ENTITIES
             ════════════════════════════════════════════════════════════════ */}
          {activeTab === 'entities' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontFamily: 'var(--font-tactical)', fontSize: 12, fontWeight: 700, color: 'var(--cyan-bright)' }}>
                  OPERATIONAL ASSETS & UNITS ({scenario.entities.length})
                </span>

                <button
                  onClick={() => {
                    const newId = `unit-${Math.random().toString(36).substring(2, 7)}`;
                    updateDraft((draft) => ({
                      ...draft,
                      entities: [
                        ...draft.entities,
                        {
                          id: newId,
                          displayName: `Blue Platoon ${draft.entities.length + 1}`,
                          type: 'PLATOON',
                          side: 'BLUE',
                          position: { x: 10, y: 10 },
                          strength: 100,
                          isAlive: true,
                          concealment: 0.2,
                          sensors: [{ id: `s-${newId}`, type: 'VISUAL', rangeGridUnits: 6, accuracyPct: 0.85, affectedByJamming: false, affectedByEMCON: false }],
                        },
                      ],
                    }));
                  }}
                  className="btn btn--tactical"
                  style={{ fontSize: 11 }}
                >
                  <Plus size={12} /> ADD UNIT
                </button>
              </div>

              {/* Entity Table */}
              <div style={{ overflowX: 'auto', background: 'rgba(15,23,42,0.6)', border: '1px solid var(--border)', borderRadius: 6 }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border)', background: 'rgba(0,0,0,0.3)', textAlign: 'left' }}>
                      <th style={{ padding: '8px 12px' }}>ID</th>
                      <th style={{ padding: '8px 12px' }}>DISPLAY NAME</th>
                      <th style={{ padding: '8px 12px' }}>TYPE</th>
                      <th style={{ padding: '8px 12px' }}>SIDE</th>
                      <th style={{ padding: '8px 12px' }}>POSITION (X, Y)</th>
                      <th style={{ padding: '8px 12px' }}>CONCEALMENT</th>
                      <th style={{ padding: '8px 12px' }}>STRENGTH</th>
                      <th style={{ padding: '8px 12px' }}>ACTIONS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scenario.entities.map((ent, idx) => (
                      <tr key={ent.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                        <td style={{ padding: '8px 12px' }}>
                          <input
                            type="text"
                            value={ent.id}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateDraft((draft) => {
                                const list = [...draft.entities];
                                list[idx] = { ...list[idx], id: val };
                                return { ...draft, entities: list };
                              });
                            }}
                            className="text-input"
                            style={{ height: 26, fontSize: 10, width: 100 }}
                          />
                        </td>
                        <td style={{ padding: '8px 12px' }}>
                          <input
                            type="text"
                            value={ent.displayName || ent.id}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateDraft((draft) => {
                                const list = [...draft.entities];
                                list[idx] = { ...list[idx], displayName: val };
                                return { ...draft, entities: list };
                              });
                            }}
                            className="text-input"
                            style={{ height: 26, fontSize: 10, width: 140 }}
                          />
                        </td>
                        <td style={{ padding: '8px 12px' }}>
                          <select
                            value={ent.type}
                            onChange={(e) => {
                              const val = e.target.value as any;
                              updateDraft((draft) => {
                                const list = [...draft.entities];
                                list[idx] = { ...list[idx], type: val };
                                return { ...draft, entities: list };
                              });
                            }}
                            className="role-select"
                            style={{ height: 26, fontSize: 10 }}
                          >
                            {[
                              'PLATOON',
                              'COMPANY',
                              'HQ',
                              'RELAY',
                              'ISR_DRONE',
                              'CAS_ASSET',
                              'HELICOPTER',
                              'EW_TEAM',
                              'CYBER_DEFENCE',
                              'MANEUVER_UNIT',
                              'AMBUSH_UNIT',
                              'DEFENSIVE_UNIT',
                              'EW_ASSET',
                              'CYBER_NODE',
                            ].map((t) => (
                              <option key={t} value={t}>
                                {t}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td style={{ padding: '8px 12px' }}>
                          <select
                            value={ent.side}
                            onChange={(e) => {
                              const val = e.target.value as any;
                              updateDraft((draft) => {
                                const list = [...draft.entities];
                                list[idx] = { ...list[idx], side: val };
                                return { ...draft, entities: list };
                              });
                            }}
                            className="role-select"
                            style={{ height: 26, fontSize: 10 }}
                          >
                            <option value="BLUE">BLUE (Friendly)</option>
                            <option value="RED">RED (OPFOR)</option>
                            <option value="NEUTRAL">NEUTRAL</option>
                          </select>
                        </td>
                        <td style={{ padding: '8px 12px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            <input
                              type="number"
                              min={0}
                              max={scenario.map.width - 1}
                              value={ent.position.x}
                              onChange={(e) => {
                                const x = parseInt(e.target.value, 10) || 0;
                                updateDraft((draft) => {
                                  const list = [...draft.entities];
                                  list[idx] = { ...list[idx], position: { ...list[idx].position, x } };
                                  return { ...draft, entities: list };
                                });
                              }}
                              className="text-input"
                              style={{ width: 44, height: 26, fontSize: 10 }}
                            />
                            <span>,</span>
                            <input
                              type="number"
                              min={0}
                              max={scenario.map.height - 1}
                              value={ent.position.y}
                              onChange={(e) => {
                                const y = parseInt(e.target.value, 10) || 0;
                                updateDraft((draft) => {
                                  const list = [...draft.entities];
                                  list[idx] = { ...list[idx], position: { ...list[idx].position, y } };
                                  return { ...draft, entities: list };
                                });
                              }}
                              className="text-input"
                              style={{ width: 44, height: 26, fontSize: 10 }}
                            />
                          </div>
                        </td>
                        <td style={{ padding: '8px 12px' }}>
                          <input
                            type="number"
                            step="0.05"
                            min={0}
                            max={1}
                            value={ent.concealment ?? 0.2}
                            onChange={(e) => {
                              const c = parseFloat(e.target.value) || 0;
                              updateDraft((draft) => {
                                const list = [...draft.entities];
                                list[idx] = { ...list[idx], concealment: c };
                                return { ...draft, entities: list };
                              });
                            }}
                            className="text-input"
                            style={{ width: 48, height: 26, fontSize: 10 }}
                          />
                        </td>
                        <td style={{ padding: '8px 12px' }}>
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={ent.strength}
                            onChange={(e) => {
                              const s = parseInt(e.target.value, 10) || 100;
                              updateDraft((draft) => {
                                const list = [...draft.entities];
                                list[idx] = { ...list[idx], strength: s };
                                return { ...draft, entities: list };
                              });
                            }}
                            className="text-input"
                            style={{ width: 50, height: 26, fontSize: 10 }}
                          />
                        </td>
                        <td style={{ padding: '8px 12px' }}>
                          <button
                            onClick={() => {
                              updateDraft((draft) => ({
                                ...draft,
                                entities: draft.entities.filter((_, i) => i !== idx),
                              }));
                            }}
                            className="btn btn--icon"
                            style={{ color: 'var(--red-bright)', padding: 4 }}
                            title="Remove unit"
                          >
                            <Trash2 size={12} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ════════════════════════════════════════════════════════════════
             SECTION 4: OBJECTIVES
             ════════════════════════════════════════════════════════════════ */}
          {activeTab === 'objectives' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontFamily: 'var(--font-tactical)', fontSize: 12, fontWeight: 700, color: 'var(--cyan-bright)' }}>
                  MISSION OBJECTIVES ({scenario.objectives.length})
                </span>

                <button
                  onClick={() => {
                    const newObjId = `obj-${Math.random().toString(36).substring(2, 7)}`;
                    updateDraft((draft) => ({
                      ...draft,
                      objectives: [
                        ...draft.objectives,
                        {
                          id: newObjId,
                          label: `Objective ${draft.objectives.length + 1}`,
                          description: 'Maneuver friendly elements to secure designated objective zone.',
                          position: { x: 15, y: 15 },
                          radiusGridUnits: 3,
                          side: 'BLUE',
                          completed: false,
                          failed: false,
                        },
                      ],
                    }));
                  }}
                  className="btn btn--tactical"
                  style={{ fontSize: 11 }}
                >
                  <Plus size={12} /> ADD OBJECTIVE
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {scenario.objectives.map((obj, idx) => (
                  <div
                    key={obj.id}
                    style={{
                      background: 'rgba(15,23,42,0.6)',
                      border: '1px solid var(--border)',
                      borderRadius: 6,
                      padding: 12,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1 }}>
                        <input
                          type="text"
                          value={obj.id}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateDraft((draft) => {
                              const list = [...draft.objectives];
                              list[idx] = { ...list[idx], id: val };
                              return { ...draft, objectives: list };
                            });
                          }}
                          className="text-input"
                          style={{ height: 26, fontSize: 10, width: 140, fontFamily: 'var(--font-mono)' }}
                          placeholder="Objective ID"
                        />
                        <input
                          type="text"
                          value={obj.label}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateDraft((draft) => {
                              const list = [...draft.objectives];
                              list[idx] = { ...list[idx], label: val };
                              return { ...draft, objectives: list };
                            });
                          }}
                          className="text-input"
                          style={{ height: 26, fontSize: 10, flex: 1 }}
                          placeholder="Objective Label / Title"
                        />
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <select
                          value={obj.side}
                          onChange={(e) => {
                            const val = e.target.value as any;
                            updateDraft((draft) => {
                              const list = [...draft.objectives];
                              list[idx] = { ...list[idx], side: val };
                              return { ...draft, objectives: list };
                            });
                          }}
                          className="role-select"
                          style={{ height: 26, fontSize: 10 }}
                        >
                          <option value="BLUE">BLUE</option>
                          <option value="RED">RED</option>
                          <option value="NEUTRAL">NEUTRAL</option>
                        </select>

                        <button
                          onClick={() => {
                            updateDraft((draft) => ({
                              ...draft,
                              objectives: draft.objectives.filter((_, i) => i !== idx),
                            }));
                          }}
                          className="btn btn--icon"
                          style={{ color: 'var(--red-bright)', padding: 4 }}
                          title="Remove objective"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 10 }}>
                      <div>
                        <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>DESCRIPTION / INTENT</label>
                        <input
                          type="text"
                          value={obj.description}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateDraft((draft) => {
                              const list = [...draft.objectives];
                              list[idx] = { ...list[idx], description: val };
                              return { ...draft, objectives: list };
                            });
                          }}
                          className="text-input w-full"
                          style={{ height: 26, fontSize: 10 }}
                          placeholder="Operational guidance"
                        />
                      </div>

                      <div>
                        <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>TARGET GRID (X, Y)</label>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          <input
                            type="number"
                            min={0}
                            max={scenario.map.width - 1}
                            value={obj.position?.x ?? 0}
                            onChange={(e) => {
                              const x = parseInt(e.target.value, 10) || 0;
                              updateDraft((draft) => {
                                const list = [...draft.objectives];
                                list[idx] = { ...list[idx], position: { ...list[idx].position, x } };
                                return { ...draft, objectives: list };
                              });
                            }}
                            className="text-input"
                            style={{ width: 44, height: 26, fontSize: 10 }}
                          />
                          <span>,</span>
                          <input
                            type="number"
                            min={0}
                            max={scenario.map.height - 1}
                            value={obj.position?.y ?? 0}
                            onChange={(e) => {
                              const y = parseInt(e.target.value, 10) || 0;
                              updateDraft((draft) => {
                                const list = [...draft.objectives];
                                list[idx] = { ...list[idx], position: { ...list[idx].position, y } };
                                return { ...draft, objectives: list };
                              });
                            }}
                            className="text-input"
                            style={{ width: 44, height: 26, fontSize: 10 }}
                          />
                        </div>
                      </div>

                      <div>
                        <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>RADIUS (CELLS)</label>
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={obj.radiusGridUnits ?? 3}
                          onChange={(e) => {
                            const r = parseInt(e.target.value, 10) || 1;
                            updateDraft((draft) => {
                              const list = [...draft.objectives];
                              list[idx] = { ...list[idx], radiusGridUnits: r };
                              return { ...draft, objectives: list };
                            });
                          }}
                          className="text-input w-full"
                          style={{ height: 26, fontSize: 10 }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ════════════════════════════════════════════════════════════════
             SECTION 5: COMMUNICATION NETWORK GRAPH
             ════════════════════════════════════════════════════════════════ */}
          {activeTab === 'comms' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {/* Comm Nodes */}
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                  <span style={{ fontFamily: 'var(--font-tactical)', fontSize: 12, fontWeight: 700, color: 'var(--cyan-bright)' }}>
                    COMMUNICATION NODES ({scenario.commNodes.length})
                  </span>
                  <button
                    onClick={() => {
                      const newNId = `node-${Math.random().toString(36).substring(2, 6)}`;
                      updateDraft((draft) => ({
                        ...draft,
                        commNodes: [
                          ...draft.commNodes,
                          {
                            id: newNId,
                            type: 'UNIT',
                            entityId: draft.entities[0]?.id || '',
                            position: { x: 10, y: 10 },
                            activePace: 'PRIMARY',
                            emcon: 'ACTIVE',
                            availablePace: ['PRIMARY', 'ALTERNATE', 'CONTINGENCY', 'EMERGENCY'],
                          },
                        ],
                      }));
                    }}
                    className="btn btn--tactical"
                    style={{ fontSize: 10 }}
                  >
                    <Plus size={11} /> ADD COMM NODE
                  </button>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 8 }}>
                  {scenario.commNodes.map((node, idx) => (
                    <div
                      key={node.id}
                      style={{
                        background: 'rgba(15,23,42,0.6)',
                        border: '1px solid var(--border)',
                        borderRadius: 4,
                        padding: 10,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--cyan-bright)' }}>
                          {node.id}
                        </span>
                        <button
                          onClick={() => {
                            updateDraft((draft) => ({
                              ...draft,
                              commNodes: draft.commNodes.filter((_, i) => i !== idx),
                            }));
                          }}
                          className="btn btn--icon"
                          style={{ color: 'var(--red-bright)', padding: 2 }}
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>

                      <div>
                        <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>ASSOCIATED UNIT</label>
                        <select
                          value={node.entityId}
                          onChange={(e) => {
                            const eid = e.target.value;
                            updateDraft((draft) => {
                              const list = [...draft.commNodes];
                              list[idx] = { ...list[idx], entityId: eid };
                              return { ...draft, commNodes: list };
                            });
                          }}
                          className="role-select w-full"
                          style={{ height: 24, fontSize: 10 }}
                        >
                          {scenario.entities.map((e) => (
                            <option key={e.id} value={e.id}>
                              {e.id} ({e.type})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                        <div>
                          <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>NODE TYPE</label>
                          <select
                            value={node.type}
                            onChange={(e) => {
                              const t = e.target.value as any;
                              updateDraft((draft) => {
                                const list = [...draft.commNodes];
                                list[idx] = { ...list[idx], type: t };
                                return { ...draft, commNodes: list };
                              });
                            }}
                            className="role-select w-full"
                            style={{ height: 24, fontSize: 10 }}
                          >
                            <option value="HQ">HQ</option>
                            <option value="UNIT">UNIT</option>
                            <option value="RELAY">RELAY</option>
                            <option value="AIR_CELL">AIR CELL</option>
                            <option value="EW_CELL">EW CELL</option>
                            <option value="CYBER_CELL">CYBER CELL</option>
                          </select>
                        </div>

                        <div>
                          <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>ACTIVE PACE</label>
                          <select
                            value={node.activePace}
                            onChange={(e) => {
                              const p = e.target.value as any;
                              updateDraft((draft) => {
                                const list = [...draft.commNodes];
                                list[idx] = { ...list[idx], activePace: p };
                                return { ...draft, commNodes: list };
                              });
                            }}
                            className="role-select w-full"
                            style={{ height: 24, fontSize: 10 }}
                          >
                            <option value="PRIMARY">PRIMARY</option>
                            <option value="ALTERNATE">ALTERNATE</option>
                            <option value="CONTINGENCY">CONTINGENCY</option>
                            <option value="EMERGENCY">EMERGENCY</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Comm Links */}
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                  <span style={{ fontFamily: 'var(--font-tactical)', fontSize: 12, fontWeight: 700, color: 'var(--cyan-bright)' }}>
                    COMMUNICATION LINKS ({scenario.commLinks.length})
                  </span>
                  <button
                    onClick={() => {
                      const newLId = `link-${Math.random().toString(36).substring(2, 6)}`;
                      const n1 = scenario.commNodes[0]?.id || '';
                      const n2 = scenario.commNodes[1]?.id || n1;
                      updateDraft((draft) => ({
                        ...draft,
                        commLinks: [
                          ...draft.commLinks,
                          {
                            id: newLId,
                            fromNodeId: n1,
                            toNodeId: n2,
                            paceTier: 'PRIMARY',
                            bandwidthKbps: 64,
                            latencyMs: 120,
                            reliability: 0.9,
                            jammingLevel: 0,
                            cyberCompromised: false,
                            terrainMasking: 0.1,
                            status: 'UP',
                            degradation: DIFFICULTY_PRESETS['BASELINE']!,
                          },
                        ],
                      }));
                    }}
                    className="btn btn--tactical"
                    style={{ fontSize: 10 }}
                  >
                    <Plus size={11} /> ADD COMM LINK
                  </button>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 8 }}>
                  {scenario.commLinks.map((link, idx) => (
                    <div
                      key={link.id}
                      style={{
                        background: 'rgba(15,23,42,0.6)',
                        border: '1px solid var(--border)',
                        borderRadius: 4,
                        padding: 10,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--amber-bright)' }}>
                          {link.id}
                        </span>
                        <button
                          onClick={() => {
                            updateDraft((draft) => ({
                              ...draft,
                              commLinks: draft.commLinks.filter((_, i) => i !== idx),
                            }));
                          }}
                          className="btn btn--icon"
                          style={{ color: 'var(--red-bright)', padding: 2 }}
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                        <div>
                          <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>FROM NODE</label>
                          <select
                            value={link.fromNodeId}
                            onChange={(e) => {
                              const from = e.target.value;
                              updateDraft((draft) => {
                                const list = [...draft.commLinks];
                                list[idx] = { ...list[idx], fromNodeId: from };
                                return { ...draft, commLinks: list };
                              });
                            }}
                            className="role-select w-full"
                            style={{ height: 24, fontSize: 10 }}
                          >
                            {scenario.commNodes.map((n) => (
                              <option key={n.id} value={n.id}>
                                {n.id}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>TO NODE</label>
                          <select
                            value={link.toNodeId}
                            onChange={(e) => {
                              const to = e.target.value;
                              updateDraft((draft) => {
                                const list = [...draft.commLinks];
                                list[idx] = { ...list[idx], toNodeId: to };
                                return { ...draft, commLinks: list };
                              });
                            }}
                            className="role-select w-full"
                            style={{ height: 24, fontSize: 10 }}
                          >
                            {scenario.commNodes.map((n) => (
                              <option key={n.id} value={n.id}>
                                {n.id}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                        <div>
                          <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>PACE TIER</label>
                          <select
                            value={link.paceTier}
                            onChange={(e) => {
                              const p = e.target.value as any;
                              updateDraft((draft) => {
                                const list = [...draft.commLinks];
                                list[idx] = { ...list[idx], paceTier: p };
                                return { ...draft, commLinks: list };
                              });
                            }}
                            className="role-select w-full"
                            style={{ height: 24, fontSize: 10 }}
                          >
                            <option value="PRIMARY">PRIMARY</option>
                            <option value="ALTERNATE">ALTERNATE</option>
                            <option value="CONTINGENCY">CONTINGENCY</option>
                            <option value="EMERGENCY">EMERGENCY</option>
                          </select>
                        </div>

                        <div>
                          <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>LATENCY (MS)</label>
                          <input
                            type="number"
                            min={10}
                            max={5000}
                            value={link.latencyMs}
                            onChange={(e) => {
                              const lat = parseInt(e.target.value, 10) || 100;
                              updateDraft((draft) => {
                                const list = [...draft.commLinks];
                                list[idx] = { ...list[idx], latencyMs: lat };
                                return { ...draft, commLinks: list };
                              });
                            }}
                            className="text-input w-full"
                            style={{ height: 24, fontSize: 10 }}
                          />
                        </div>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                        <div>
                          <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>BANDWIDTH (KBPS)</label>
                          <input
                            type="number"
                            min={8}
                            max={10000}
                            value={link.bandwidthKbps}
                            onChange={(e) => {
                              const bw = parseInt(e.target.value, 10) || 64;
                              updateDraft((draft) => {
                                const list = [...draft.commLinks];
                                list[idx] = { ...list[idx], bandwidthKbps: bw };
                                return { ...draft, commLinks: list };
                              });
                            }}
                            className="text-input w-full"
                            style={{ height: 24, fontSize: 10 }}
                          />
                        </div>

                        <div>
                          <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>RELIABILITY (0-1.0)</label>
                          <input
                            type="number"
                            step="0.05"
                            min={0}
                            max={1.0}
                            value={link.reliability}
                            onChange={(e) => {
                              const rel = parseFloat(e.target.value) || 0;
                              updateDraft((draft) => {
                                const list = [...draft.commLinks];
                                list[idx] = { ...list[idx], reliability: rel };
                                return { ...draft, commLinks: list };
                              });
                            }}
                            className="text-input w-full"
                            style={{ height: 24, fontSize: 10 }}
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ════════════════════════════════════════════════════════════════
             SECTION 6: PACE CONFIGURATION
             ════════════════════════════════════════════════════════════════ */}
          {activeTab === 'pace' && (
            <div style={{ maxWidth: 720, display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ fontFamily: 'var(--font-sans)', fontSize: 11, color: 'var(--text-dim)' }}>
                Configure the primary, alternate, contingency, and emergency communication channels. The simulation engine evaluates officer fallback discipline against this sequence.
              </div>

              <div>
                <label className="input-label" style={{ color: 'var(--green-bright)' }}>PRIMARY CHANNEL (P)</label>
                <input
                  type="text"
                  className="text-input w-full"
                  value={(scenario as any).pacePlan?.primary || 'VHF Tactical Voice (Combat Net Radio)'}
                  onChange={(e) =>
                    updateDraft((draft: any) => ({
                      ...draft,
                      pacePlan: { ...draft.pacePlan, primary: e.target.value },
                    }))
                  }
                  placeholder="e.g. VHF Combat Net Radio / Tactical Voice"
                />
              </div>

              <div>
                <label className="input-label" style={{ color: 'var(--cyan-bright)' }}>ALTERNATE CHANNEL (A)</label>
                <input
                  type="text"
                  className="text-input w-full"
                  value={(scenario as any).pacePlan?.alternate || 'UHF Satellite Voice / TACSAT'}
                  onChange={(e) =>
                    updateDraft((draft: any) => ({
                      ...draft,
                      pacePlan: { ...draft.pacePlan, alternate: e.target.value },
                    }))
                  }
                  placeholder="e.g. UHF Satellite Voice / TACSAT"
                />
              </div>

              <div>
                <label className="input-label" style={{ color: 'var(--amber-bright)' }}>CONTINGENCY CHANNEL (C)</label>
                <input
                  type="text"
                  className="text-input w-full"
                  value={(scenario as any).pacePlan?.contingency || 'HF Long Range Digital Packet'}
                  onChange={(e) =>
                    updateDraft((draft: any) => ({
                      ...draft,
                      pacePlan: { ...draft.pacePlan, contingency: e.target.value },
                    }))
                  }
                  placeholder="e.g. HF Long Range Digital Packet"
                />
              </div>

              <div>
                <label className="input-label" style={{ color: 'var(--red-bright)' }}>EMERGENCY CHANNEL (E)</label>
                <input
                  type="text"
                  className="text-input w-full"
                  value={(scenario as any).pacePlan?.emergency || 'Visual Signals / Tactical Dispatch Runner'}
                  onChange={(e) =>
                    updateDraft((draft: any) => ({
                      ...draft,
                      pacePlan: { ...draft.pacePlan, emergency: e.target.value },
                    }))
                  }
                  placeholder="e.g. Tactical Dispatch Runner / Visual Pyrotechnics"
                />
              </div>

              {/* PACE Network Allocation Overview */}
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 11, fontWeight: 700, color: 'var(--cyan-bright)', marginBottom: 8 }}>
                  CURRENT NETWORK PACE TIER ALLOCATION
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                  {(['PRIMARY', 'ALTERNATE', 'CONTINGENCY', 'EMERGENCY'] as const).map((tier) => {
                    const nodeCount = scenario.commNodes.filter((n) => (n as any).tier === tier || n.activePace === tier).length;
                    const linkCount = scenario.commLinks.filter((l) => (l as any).tier === tier || (l as any).paceTier === tier).length;
                    return (
                      <div
                        key={tier}
                        style={{
                          background: 'rgba(15,23,42,0.6)',
                          border: '1px solid var(--border)',
                          borderRadius: 4,
                          padding: 10,
                          fontFamily: 'var(--font-mono)',
                          fontSize: 10,
                        }}
                      >
                        <div style={{ fontWeight: 700, color: tier === 'PRIMARY' ? 'var(--green-bright)' : tier === 'ALTERNATE' ? 'var(--cyan-bright)' : tier === 'CONTINGENCY' ? 'var(--amber-bright)' : 'var(--red-bright)' }}>
                          {tier}
                        </div>
                        <div style={{ marginTop: 4, color: 'var(--text-muted)' }}>
                          NODES: <strong style={{ color: 'var(--text-bright)' }}>{nodeCount}</strong>
                        </div>
                        <div style={{ color: 'var(--text-muted)' }}>
                          LINKS: <strong style={{ color: 'var(--text-bright)' }}>{linkCount}</strong>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* ════════════════════════════════════════════════════════════════
             SECTION 7: DEGRADATION PROFILES
             ════════════════════════════════════════════════════════════════ */}
          {activeTab === 'degradation' && (
            <div style={{ maxWidth: 760, display: 'flex', flexDirection: 'column', gap: 16 }}>
              {/* Preset Buttons */}
              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  onClick={() =>
                    updateDraft((draft) => ({
                      ...draft,
                      degradationProfile: DIFFICULTY_PRESETS['BASELINE']!,
                    }))
                  }
                  className="btn btn--tactical"
                  style={{ fontSize: 11 }}
                >
                  APPLY BASELINE PRESET
                </button>
                <button
                  onClick={() =>
                    updateDraft((draft) => ({
                      ...draft,
                      degradationProfile: DIFFICULTY_PRESETS['CONTESTED']!,
                    }))
                  }
                  className="btn btn--tactical"
                  style={{ fontSize: 11 }}
                >
                  APPLY CONTESTED PRESET
                </button>
                <button
                  onClick={() =>
                    updateDraft((draft) => ({
                      ...draft,
                      degradationProfile: DIFFICULTY_PRESETS['DENIED']!,
                    }))
                  }
                  className="btn btn--tactical"
                  style={{ fontSize: 11 }}
                >
                  APPLY DENIED PRESET
                </button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                <div>
                  <label className="input-label">
                    PACKET LOSS RATE ({(scenario.degradationProfile.dropout.lossRate * 100).toFixed(0)}%)
                  </label>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={scenario.degradationProfile.dropout.lossRate}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      updateDraft((draft) => ({
                        ...draft,
                        degradationProfile: {
                          ...draft.degradationProfile,
                          dropout: { ...draft.degradationProfile.dropout, lossRate: v },
                        },
                      }));
                    }}
                    style={{ width: '100%' }}
                  />
                </div>

                <div>
                  <label className="input-label">
                    JAMMING LEVEL ({(scenario.degradationProfile.jammingLevel * 100).toFixed(0)}%)
                  </label>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={scenario.degradationProfile.jammingLevel}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      updateDraft((draft) => ({
                        ...draft,
                        degradationProfile: { ...draft.degradationProfile, jammingLevel: v },
                      }));
                    }}
                    style={{ width: '100%' }}
                  />
                </div>

                <div>
                  <label className="input-label">
                    CONTRADICTION RATE ({(scenario.degradationProfile.contradictionRate * 100).toFixed(0)}%)
                  </label>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={scenario.degradationProfile.contradictionRate}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      updateDraft((draft) => ({
                        ...draft,
                        degradationProfile: { ...draft.degradationProfile, contradictionRate: v },
                      }));
                    }}
                    style={{ width: '100%' }}
                  />
                </div>

                <div>
                  <label className="input-label">
                    GPS DENIAL / DRIFT (PER TICK: {scenario.degradationProfile.gpsDriftRatePerTick} UNITS)
                  </label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <label style={{ fontSize: 11, fontFamily: 'var(--font-mono)', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={scenario.degradationProfile.gpsDenialEnabled}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          updateDraft((draft) => ({
                            ...draft,
                            degradationProfile: { ...draft.degradationProfile, gpsDenialEnabled: checked },
                          }));
                        }}
                      />
                      ENABLED
                    </label>
                    <input
                      type="number"
                      step="0.05"
                      min="0"
                      max="5"
                      value={scenario.degradationProfile.gpsDriftRatePerTick}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value) || 0;
                        updateDraft((draft) => ({
                          ...draft,
                          degradationProfile: { ...draft.degradationProfile, gpsDriftRatePerTick: v },
                        }));
                      }}
                      className="text-input"
                      style={{ width: 80, height: 26, fontSize: 10 }}
                    />
                  </div>
                </div>

                <div>
                  <label className="input-label">MEAN LATENCY (MS)</label>
                  <input
                    type="number"
                    min={10}
                    max={10000}
                    value={scenario.degradationProfile.delay.meanMs || scenario.degradationProfile.delay.fixedMs || 100}
                    onChange={(e) => {
                      const v = parseInt(e.target.value, 10) || 100;
                      updateDraft((draft) => ({
                        ...draft,
                        degradationProfile: {
                          ...draft.degradationProfile,
                          delay: { ...draft.degradationProfile.delay, meanMs: v, fixedMs: v },
                        },
                      }));
                    }}
                    className="text-input w-full"
                  />
                </div>

                <div>
                  <label className="input-label">CYBER SYSTEM COMPROMISE</label>
                  <label style={{ fontSize: 11, fontFamily: 'var(--font-mono)', display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
                    <input
                      type="checkbox"
                      checked={scenario.degradationProfile.cyberCompromised}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        updateDraft((draft) => ({
                          ...draft,
                          degradationProfile: { ...draft.degradationProfile, cyberCompromised: checked },
                        }));
                      }}
                    />
                    COMM ROUTERS COMPROMISED (MITM / DDOS)
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* ════════════════════════════════════════════════════════════════
             SECTION 8: TIMED INJECT TIMELINE
             ════════════════════════════════════════════════════════════════ */}
          {activeTab === 'injects' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontFamily: 'var(--font-tactical)', fontSize: 12, fontWeight: 700, color: 'var(--cyan-bright)' }}>
                  SCHEDULED TIMED INJECTS ({scenario.injects.length})
                </span>
                <button
                  onClick={() => {
                    const newInjId = `inj-${Math.random().toString(36).substring(2, 6)}`;
                    updateDraft((draft) => ({
                      ...draft,
                      injects: [
                        ...draft.injects,
                        {
                          id: newInjId,
                          triggerTick: 60,
                          label: 'Adversarial Jamming Surge',
                          description: 'Directional EW jamming against tactical links',
                          type: 'JAM_BURST',
                          parameters: { duration: 30, lossRate: 0.8 },
                          triggered: false,
                        },
                      ],
                    }));
                  }}
                  className="btn btn--tactical"
                  style={{ fontSize: 11 }}
                >
                  <Plus size={12} /> ADD TIMED INJECT
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {scenario.injects.map((inj, idx) => (
                  <div
                    key={inj.id}
                    style={{
                      background: 'rgba(15,23,42,0.6)',
                      border: '1px solid var(--border)',
                      borderRadius: 6,
                      padding: 12,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--amber-bright)' }}>
                          TICK {inj.triggerTick}
                        </span>
                        <input
                          type="text"
                          value={inj.label}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateDraft((draft) => {
                              const list = [...draft.injects];
                              list[idx] = { ...list[idx], label: val };
                              return { ...draft, injects: list };
                            });
                          }}
                          className="text-input"
                          style={{ height: 26, fontSize: 11, width: 260, fontWeight: 600 }}
                        />
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>TRIGGER TICK:</span>
                        <input
                          type="number"
                          min={0}
                          max={scenario.maxDurationTicks}
                          value={inj.triggerTick}
                          onChange={(e) => {
                            const t = parseInt(e.target.value, 10) || 0;
                            updateDraft((draft) => {
                              const list = [...draft.injects];
                              list[idx] = { ...list[idx], triggerTick: t };
                              return { ...draft, injects: list };
                            });
                          }}
                          className="text-input"
                          style={{ width: 60, height: 26, fontSize: 10 }}
                        />
                        <button
                          onClick={() => {
                            updateDraft((draft) => ({
                              ...draft,
                              injects: draft.injects.filter((_, i) => i !== idx),
                            }));
                          }}
                          className="btn btn--icon"
                          style={{ color: 'var(--red-bright)', padding: 4 }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 10 }}>
                      <div>
                        <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>INJECT TYPE</label>
                        <select
                          value={inj.type}
                          onChange={(e) => {
                            const t = e.target.value as any;
                            updateDraft((draft) => {
                              const list = [...draft.injects];
                              list[idx] = { ...list[idx], type: t };
                              return { ...draft, injects: list };
                            });
                          }}
                          className="role-select w-full"
                          style={{ height: 26, fontSize: 10 }}
                        >
                          <option value="JAM_BURST">JAM BURST (EW INTERMITTENT)</option>
                          <option value="COMM_FAILURE">COMM FAILURE (OUTAGE)</option>
                          <option value="JAM">CONTINUOUS JAMMING</option>
                          <option value="CYBER">CYBER ATTACK</option>
                          <option value="SPOOF">SPOOF POSITION</option>
                          <option value="CONTACT">CONTACT REPORT</option>
                          <option value="WEATHER">WEATHER ATTENUATION</option>
                          <option value="ISR_CONFLICT">ISR CONFLICT</option>
                          <option value="PACE_FAILURE">PACE TIER FAILURE</option>
                          <option value="CONTRADICTION">CONTRADICTION</option>
                          <option value="CYBER_COMPROMISE">CYBER COMPROMISE</option>
                          <option value="GPS_DENIAL">GPS DENIAL</option>
                          <option value="RETRACTION">REPORT RETRACTION</option>
                          <option value="FALSE_ISR">DECEPTIVE FALSE ISR</option>
                        </select>
                      </div>

                      <div>
                        <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>INSTRUCTOR NOTES</label>
                        <input
                          type="text"
                          value={inj.description}
                          onChange={(e) => {
                            const d = e.target.value;
                            updateDraft((draft) => {
                              const list = [...draft.injects];
                              list[idx] = { ...list[idx], description: d };
                              return { ...draft, injects: list };
                            });
                          }}
                          className="text-input w-full"
                          style={{ height: 26, fontSize: 10 }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ════════════════════════════════════════════════════════════════
             SECTION 9: FREEZE PROBES (SAGAT)
             ════════════════════════════════════════════════════════════════ */}
          {activeTab === 'probes' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontFamily: 'var(--font-tactical)', fontSize: 12, fontWeight: 700, color: 'var(--cyan-bright)' }}>
                  SITUATION AWARENESS FREEZE PROBES ({scenario.probeSchedule.length})
                </span>
                <button
                  onClick={() => {
                    const newPrbId = `prb-${Math.random().toString(36).substring(2, 6)}`;
                    updateDraft((draft) => ({
                      ...draft,
                      probeSchedule: [
                        ...draft.probeSchedule,
                        {
                          id: newPrbId,
                          triggerTick: 120,
                          label: 'Mid-Exercise SA Freeze',
                          pauseType: 'TEAM',
                          durationSeconds: 120,
                          questions: [
                            {
                              id: `q-${Math.random().toString(36).substring(2, 6)}`,
                              text: 'Select the true ground-truth position of Blue Lead Patrol.',
                              type: 'POSITION',
                              correctAnswerFromGroundTruth: true,
                            },
                          ],
                        },
                      ],
                    }));
                  }}
                  className="btn btn--tactical"
                  style={{ fontSize: 11 }}
                >
                  <Plus size={12} /> ADD FREEZE PROBE
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {scenario.probeSchedule.map((prb, idx) => (
                  <div
                    key={prb.id}
                    style={{
                      background: 'rgba(15,23,42,0.6)',
                      border: '1px solid var(--border)',
                      borderRadius: 6,
                      padding: 12,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--cyan-bright)' }}>
                          TICK {prb.triggerTick}
                        </span>
                        <input
                          type="text"
                          value={prb.label}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateDraft((draft) => {
                              const list = [...draft.probeSchedule];
                              list[idx] = { ...list[idx], label: val };
                              return { ...draft, probeSchedule: list };
                            });
                          }}
                          className="text-input"
                          style={{ height: 26, fontSize: 11, width: 240, fontWeight: 600 }}
                        />
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>PAUSE SECONDS:</span>
                        <input
                          type="number"
                          min={30}
                          max={300}
                          value={prb.durationSeconds}
                          onChange={(e) => {
                            const s = parseInt(e.target.value, 10) || 120;
                            updateDraft((draft) => {
                              const list = [...draft.probeSchedule];
                              list[idx] = { ...list[idx], durationSeconds: s };
                              return { ...draft, probeSchedule: list };
                            });
                          }}
                          className="text-input"
                          style={{ width: 55, height: 26, fontSize: 10 }}
                        />

                        <button
                          onClick={() => {
                            updateDraft((draft) => ({
                              ...draft,
                              probeSchedule: draft.probeSchedule.filter((_, i) => i !== idx),
                            }));
                          }}
                          className="btn btn--icon"
                          style={{ color: 'var(--red-bright)', padding: 4 }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>

                    {/* Questions */}
                    <div style={{ borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: 8 }}>
                      <div style={{ fontSize: 10, fontFamily: 'var(--font-mono)', color: 'var(--text-muted)', marginBottom: 6 }}>
                        ASSESSMENT QUESTIONS:
                      </div>
                      {prb.questions.map((q, qIdx) => (
                        <div key={q.id} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                          <input
                            type="text"
                            value={q.text}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateDraft((draft) => {
                                const list = [...draft.probeSchedule];
                                const qs = [...list[idx].questions];
                                qs[qIdx] = { ...qs[qIdx], text: val };
                                list[idx] = { ...list[idx], questions: qs };
                                return { ...draft, probeSchedule: list };
                              });
                            }}
                            className="text-input"
                            style={{ flex: 1, height: 24, fontSize: 10 }}
                          />
                          <select
                            value={q.type}
                            onChange={(e) => {
                              const t = e.target.value as any;
                              updateDraft((draft) => {
                                const list = [...draft.probeSchedule];
                                const qs = [...list[idx].questions];
                                qs[qIdx] = { ...qs[qIdx], type: t };
                                list[idx] = { ...list[idx], questions: qs };
                                return { ...draft, probeSchedule: list };
                              });
                            }}
                            className="role-select"
                            style={{ height: 24, fontSize: 10 }}
                          >
                            <option value="POSITION">POSITION ACCURACY</option>
                            <option value="STATUS">UNIT STATUS</option>
                            <option value="COMMS">COMMS STATE</option>
                            <option value="ORDER">LAST ORDER</option>
                            <option value="THREAT">HOSTILE THREAT IDENTIFICATION</option>
                          </select>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ════════════════════════════════════════════════════════════════
             SECTION 10: SCORING RUBRIC
             ════════════════════════════════════════════════════════════════ */}
          {activeTab === 'scoring' && (
            <div style={{ maxWidth: 760, display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ fontFamily: 'var(--font-sans)', fontSize: 11, color: 'var(--text-dim)' }}>
                Configure instructor evaluation weights. Process and outcome weights drive the AAR debrief score calculation.
              </div>

              <div>
                <span style={{ fontFamily: 'var(--font-tactical)', fontSize: 11, fontWeight: 700, color: 'var(--cyan-bright)' }}>
                  DECISION PROCESS WEIGHTS
                </span>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 8 }}>
                  <div>
                    <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>DECISION LATENCY</label>
                    <input
                      type="number"
                      step="0.05"
                      min={0}
                      max={1}
                      value={scenario.scoringRubric?.processWeights?.decisionLatency ?? 0.1}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value) || 0;
                        updateDraft((d) => ({
                          ...d,
                          scoringRubric: {
                            ...d.scoringRubric,
                            processWeights: { ...d.scoringRubric.processWeights, decisionLatency: v },
                          },
                        }));
                      }}
                      className="text-input w-full"
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>DIAGNOSIS ACCURACY</label>
                    <input
                      type="number"
                      step="0.05"
                      min={0}
                      max={1}
                      value={scenario.scoringRubric?.processWeights?.diagnosisAccuracy ?? 0.15}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value) || 0;
                        updateDraft((d) => ({
                          ...d,
                          scoringRubric: {
                            ...d.scoringRubric,
                            processWeights: { ...d.scoringRubric.processWeights, diagnosisAccuracy: v },
                          },
                        }));
                      }}
                      className="text-input w-full"
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>PACE DISCIPLINE</label>
                    <input
                      type="number"
                      step="0.05"
                      min={0}
                      max={1}
                      value={scenario.scoringRubric?.processWeights?.paceUsage ?? 0.1}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value) || 0;
                        updateDraft((d) => ({
                          ...d,
                          scoringRubric: {
                            ...d.scoringRubric,
                            processWeights: { ...d.scoringRubric.processWeights, paceUsage: v },
                          },
                        }));
                      }}
                      className="text-input w-full"
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>SITUATION AWARENESS</label>
                    <input
                      type="number"
                      step="0.05"
                      min={0}
                      max={1}
                      value={scenario.scoringRubric?.processWeights?.situationAwareness ?? 0.2}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value) || 0;
                        updateDraft((d) => ({
                          ...d,
                          scoringRubric: {
                            ...d.scoringRubric,
                            processWeights: { ...d.scoringRubric.processWeights, situationAwareness: v },
                          },
                        }));
                      }}
                      className="text-input w-full"
                    />
                  </div>
                </div>
              </div>

              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                <span style={{ fontFamily: 'var(--font-tactical)', fontSize: 11, fontWeight: 700, color: 'var(--cyan-bright)' }}>
                  MISSION OUTCOME WEIGHTS
                </span>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 8 }}>
                  <div>
                    <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>MISSION OBJECTIVES</label>
                    <input
                      type="number"
                      step="0.05"
                      min={0}
                      max={1}
                      value={scenario.scoringRubric?.outcomeWeights?.missionObjectives ?? 0.4}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value) || 0;
                        updateDraft((d) => ({
                          ...d,
                          scoringRubric: {
                            ...d.scoringRubric,
                            outcomeWeights: { ...d.scoringRubric.outcomeWeights, missionObjectives: v },
                          },
                        }));
                      }}
                      className="text-input w-full"
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>FORCE PRESERVATION (CASUALTIES)</label>
                    <input
                      type="number"
                      step="0.05"
                      min={0}
                      max={1}
                      value={scenario.scoringRubric?.outcomeWeights?.casualties ?? 0.2}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value) || 0;
                        updateDraft((d) => ({
                          ...d,
                          scoringRubric: {
                            ...d.scoringRubric,
                            outcomeWeights: { ...d.scoringRubric.outcomeWeights, casualties: v },
                          },
                        }));
                      }}
                      className="text-input w-full"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ════════════════════════════════════════════════════════════════
             SECTION 11: VALIDATION & PLAYTEST PREVIEW
             ════════════════════════════════════════════════════════════════ */}
          {activeTab === 'validation' && (
            <div style={{ maxWidth: 840, display: 'flex', flexDirection: 'column', gap: 16 }}>
              {/* Validation Summary Header */}
              <div
                style={{
                  padding: 14,
                  borderRadius: 6,
                  background: validationResult?.valid ? 'rgba(34,197,94,0.1)' : 'rgba(239,68,68,0.1)',
                  border: `1px solid ${validationResult?.valid ? 'var(--green-bright)' : 'var(--red-bright)'}`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  {validationResult?.valid ? (
                    <CheckCircle size={22} color="var(--green-bright)" />
                  ) : (
                    <XCircle size={22} color="var(--red-bright)" />
                  )}
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--text-bright)' }}>
                      {validationResult?.valid ? 'SCENARIO READY FOR ENGINE EXECUTION' : 'BLOCKING ERRORS DETECTED'}
                    </div>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                      {validationResult?.errors.length || 0} blocking errors • {validationResult?.warnings.length || 0} non-blocking warnings
                    </div>
                  </div>
                </div>

                <button onClick={() => runValidation(scenario)} className="btn btn--tactical" style={{ fontSize: 10 }}>
                  RE-VALIDATE
                </button>
              </div>

              {/* Errors list */}
              {validationResult?.errors && validationResult.errors.length > 0 && (
                <div style={{ background: 'rgba(239,68,68,0.06)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: 6, padding: 12 }}>
                  <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 11, fontWeight: 700, color: 'var(--red-bright)', marginBottom: 8 }}>
                    BLOCKING ERRORS (MUST BE RESOLVED TO PUBLISH OR PLAY)
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {validationResult.errors.map((err, i) => (
                      <div
                        key={i}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          fontFamily: 'var(--font-mono)',
                          fontSize: 10,
                          color: 'var(--red-bright)',
                          background: 'rgba(0,0,0,0.2)',
                          padding: '4px 8px',
                          borderRadius: 3,
                        }}
                      >
                        <span>
                          [{err.section.toUpperCase()}] {err.message}
                        </span>
                        <button
                          onClick={() => setActiveTab(err.section as EditorTab)}
                          className="btn btn--tactical"
                          style={{ fontSize: 11, padding: '2px 6px' }}
                        >
                          GO TO SECTION
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Warnings list */}
              {validationResult?.warnings && validationResult.warnings.length > 0 && (
                <div style={{ background: 'rgba(245,158,11,0.06)', border: '1px solid rgba(245,158,11,0.3)', borderRadius: 6, padding: 12 }}>
                  <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 11, fontWeight: 700, color: 'var(--amber-bright)', marginBottom: 8 }}>
                    ADVISORY WARNINGS
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {validationResult.warnings.map((warn, i) => (
                      <div key={i} style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--amber-bright)' }}>
                        • [{warn.section.toUpperCase()}] {warn.message}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Playtest Sandbox Box */}
              <div style={{ background: 'rgba(15,23,42,0.7)', border: '1px solid var(--border)', borderRadius: 6, padding: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                  <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 11, fontWeight: 700, color: 'var(--cyan-bright)' }}>
                    SANDBOX PLAYABILITY ENGINE TEST
                  </div>
                  <button onClick={handleRunPlaytest} className="btn btn--execute" style={{ fontSize: 10 }}>
                    <Play size={11} /> RUN SIMULATION CHECK (30 TICKS)
                  </button>
                </div>

                {playtestResult && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontFamily: 'var(--font-mono)', fontSize: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      STATUS:{' '}
                      <strong style={{ color: playtestResult.playable ? 'var(--green-bright)' : 'var(--red-bright)' }}>
                        {playtestResult.playable ? 'ENGINE PLAYTEST PASSED' : 'ENGINE PLAYTEST FAILED'}
                      </strong>
                    </div>
                    <div>
                      TICKS COMPLETED: <strong>{playtestResult.executedTicks} TICKS</strong>
                    </div>

                    {playtestResult.logs.length > 0 && (
                      <div style={{ background: 'rgba(0,0,0,0.5)', padding: 8, borderRadius: 4, maxHeight: 100, overflowY: 'auto' }}>
                        {playtestResult.logs.map((log, i) => (
                          <div key={i}>{log}</div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
