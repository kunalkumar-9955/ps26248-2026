import React, { useState, useMemo } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import {
  FolderGit2,
  Search,
  Filter,
  Plus,
  Play,
  Edit3,
  Copy,
  Download,
  Archive,
  RotateCcw,
  Trash2,
  X,
  CheckCircle,
  AlertTriangle,
  XCircle,
  Shield,
  Layers,
  Clock,
  Radio,
  FileCode,
  Upload,
  ArrowRight,
} from 'lucide-react';
import type { DifficultyPreset } from '@ps26248/schema';

export const ScenarioLibraryModal: React.FC = () => {
  const {
    isScenarioLibraryOpen,
    closeScenarioLibrary,
    availableScenarios,
    refreshScenarios,
    openScenarioEditor,
    currentUser,
    authFetch,
    launchScenarioInLobby,
  } = useSimulation();

  const [search, setSearch] = useState('');
  const [difficultyFilter, setDifficultyFilter] = useState<string>('ALL');
  const [domainFilter, setDomainFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ACTIVE');
  const [sortBy, setSortBy] = useState<'updated' | 'name' | 'entities' | 'duration'>('updated');

  // Playtest state
  const [playtestingId, setPlaytestingId] = useState<string | null>(null);
  const [playtestResult, setPlaytestResult] = useState<{
    scenarioName: string;
    playable: boolean;
    executedTicks: number;
    errors: string[];
    logs: string[];
    finalStats?: { entitiesCount: number; aliveEntities: number };
  } | null>(null);

  // Import JSON state
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importJsonText, setImportJsonText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);

  // Action status message
  const [statusMessage, setStatusMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  React.useEffect(() => {
    if (!isScenarioLibraryOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeScenarioLibrary();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isScenarioLibraryOpen, closeScenarioLibrary]);

  const isInstructor = currentUser?.systemRole === 'INSTRUCTOR' || currentUser?.systemRole === 'ADMIN';

  // Filter and sort scenarios
  const filteredScenarios = useMemo(() => {
    let list = [...availableScenarios];

    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          s.description?.toLowerCase().includes(q) ||
          s.commandersIntent?.toLowerCase().includes(q) ||
          s.tags?.some((t: string) => t.toLowerCase().includes(q))
      );
    }

    if (difficultyFilter !== 'ALL') {
      list = list.filter((s) => s.difficultyPreset === difficultyFilter);
    }

    if (domainFilter !== 'ALL') {
      list = list.filter((s) => s.tags?.some((t: string) => t.toUpperCase() === domainFilter));
    }

    if (statusFilter === 'ACTIVE') {
      list = list.filter((s) => !s.isArchived);
    } else if (statusFilter === 'ARCHIVED') {
      list = list.filter((s) => s.isArchived);
    } else if (statusFilter === 'BUILT_IN') {
      list = list.filter((s) => s.isBuiltIn);
    } else if (statusFilter === 'CUSTOM') {
      list = list.filter((s) => !s.isBuiltIn);
    }

    list.sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      if (sortBy === 'entities') return (b.initialEntityCount || 0) - (a.initialEntityCount || 0);
      if (sortBy === 'duration') return (b.maxTicks || 0) - (a.maxTicks || 0);
      return new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime();
    });

    return list;
  }, [availableScenarios, search, difficultyFilter, domainFilter, statusFilter, sortBy]);

  if (!isScenarioLibraryOpen) return null;

  const showStatus = (text: string, type: 'success' | 'error' = 'success') => {
    setStatusMessage({ text, type });
    setTimeout(() => setStatusMessage(null), 4000);
  };

  const handleDuplicate = async (id: string, name: string) => {
    try {
      const res = await authFetch(`/api/scenarios/${id}/duplicate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: `Copy of ${name}` }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to duplicate scenario');
      }
      showStatus(`Duplicated scenario "${name}" successfully!`);
      await refreshScenarios();
    } catch (err: any) {
      showStatus(err.message, 'error');
    }
  };

  const handleArchive = async (id: string) => {
    try {
      const res = await authFetch(`/api/scenarios/${id}/archive`, { method: 'POST' });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to archive scenario');
      }
      showStatus('Scenario archived');
      await refreshScenarios();
    } catch (err: any) {
      showStatus(err.message, 'error');
    }
  };

  const handleRestore = async (id: string) => {
    try {
      const res = await authFetch(`/api/scenarios/${id}/restore`, { method: 'POST' });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to restore scenario');
      }
      showStatus('Scenario restored');
      await refreshScenarios();
    } catch (err: any) {
      showStatus(err.message, 'error');
    }
  };

  const handleDelete = async (id: string, name: string) => {
    if (!window.confirm(`Permanently delete custom scenario "${name}"? This action cannot be undone.`)) {
      return;
    }
    try {
      const res = await authFetch(`/api/scenarios/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to delete scenario');
      }
      showStatus('Scenario deleted');
      await refreshScenarios();
    } catch (err: any) {
      showStatus(err.message, 'error');
    }
  };

  const handleExport = async (id: string, name: string) => {
    try {
      const res = await authFetch(`/api/scenarios/${id}`);
      if (!res.ok) throw new Error('Failed to fetch scenario JSON');
      const data = await res.json();
      const blob = new Blob([JSON.stringify(data.scenario, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${name.toLowerCase().replace(/[^a-z0-9]/g, '_')}_scenario.json`;
      a.click();
      URL.revokeObjectURL(url);
      showStatus('Scenario exported to JSON');
    } catch (err: any) {
      showStatus(err.message, 'error');
    }
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setImportError(null);
    try {
      JSON.parse(importJsonText); // validate JSON syntax
      const res = await authFetch('/api/scenarios/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenarioJson: importJsonText }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Import failed validation');
      }
      showStatus('Scenario successfully imported into library!');
      setIsImportModalOpen(false);
      setImportJsonText('');
      await refreshScenarios();
    } catch (err: any) {
      setImportError(err.message);
    }
  };

  const handlePlaytest = async (id: string, name: string) => {
    setPlaytestingId(id);
    try {
      const res = await authFetch('/api/scenarios/playtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenarioId: id, ticks: 30 }),
      });
      const data = await res.json();
      setPlaytestResult({
        scenarioName: name,
        playable: data.playtest?.playable || false,
        executedTicks: data.playtest?.executedTicks || 0,
        errors: data.playtest?.errors || [],
        logs: data.playtest?.logs || [],
        finalStats: data.playtest?.finalStats,
      });
    } catch (err: any) {
      setPlaytestResult({
        scenarioName: name,
        playable: false,
        executedTicks: 0,
        errors: [err.message || 'Playtest request failed'],
        logs: [],
      });
    } finally {
      setPlaytestingId(null);
    }
  };

  return (
    <div className="modal-backdrop">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="scenario-lib-title"
        className="modal-box"
        style={{
          width: '95vw',
          maxWidth: 1280,
          height: '92vh',
          display: 'flex',
          flexDirection: 'column',
          padding: 0,
          overflow: 'hidden',
        }}
      >
        {/* ── Modal Header ── */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '14px 20px',
            borderBottom: '1px solid var(--border)',
            background: 'var(--bg-surface)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <FolderGit2 size={20} color="var(--cyan-bright)" aria-hidden="true" />
            <div>
              <h2 id="scenario-lib-title" style={{ fontFamily: 'var(--font-tactical)', fontSize: 14, fontWeight: 700, color: 'var(--cyan-bright)', letterSpacing: '0.08em', margin: 0 }}>
                TACTICAL SCENARIO LIBRARY &amp; ARCHIVE
              </h2>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                DEFENCE SERVICES STAFF COLLEGE • JOINT OPERATIONS PLANNING & WARGAME CATALOG
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {isInstructor && (
              <>
                <button
                  onClick={() => setIsImportModalOpen(true)}
                  className="btn btn--tactical"
                  style={{ fontSize: 11 }}
                  title="Import scenario from JSON"
                >
                  <Upload size={12} /> IMPORT JSON
                </button>
                <button
                  onClick={() => {
                    closeScenarioLibrary();
                    openScenarioEditor();
                  }}
                  className="btn btn--execute"
                  style={{ fontSize: 11 }}
                  title="Create new operational scenario"
                >
                  <Plus size={13} /> CREATE NEW SCENARIO
                </button>
              </>
            )}
            <button type="button" onClick={closeScenarioLibrary} className="btn btn--icon" title="Close Library" aria-label="Close Scenario Library">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Status Toast Banner */}
        {statusMessage && (
          <div
            style={{
              padding: '8px 20px',
              fontFamily: 'var(--font-mono)',
              fontSize: 11,
              fontWeight: 600,
              background: statusMessage.type === 'success' ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)',
              color: statusMessage.type === 'success' ? 'var(--green-bright)' : 'var(--red-bright)',
              borderBottom: `1px solid ${statusMessage.type === 'success' ? 'var(--green-bright)' : 'var(--red-bright)'}`,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            {statusMessage.type === 'success' ? <CheckCircle size={14} /> : <AlertTriangle size={14} />}
            {statusMessage.text}
          </div>
        )}

        {/* ── Search & Filter Toolbar ── */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            padding: '12px 20px',
            background: 'rgba(15,23,42,0.6)',
            borderBottom: '1px solid var(--border)',
            flexWrap: 'wrap',
          }}
        >
          {/* Search Box */}
          <div style={{ position: 'relative', flex: '1 1 240px', minWidth: 200 }}>
            <Search size={13} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input
              type="text"
              placeholder="Search by title, description, or keyword..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="text-input"
              style={{ paddingLeft: 30, width: '100%', height: 32, fontSize: 11 }}
            />
          </div>

          {/* Difficulty Filter */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>DIFFICULTY:</span>
            <select
              value={difficultyFilter}
              onChange={(e) => setDifficultyFilter(e.target.value)}
              className="role-select"
              style={{ height: 32, fontSize: 11 }}
            >
              <option value="ALL">ALL LEVELS</option>
              <option value="BASELINE">BASELINE (Light)</option>
              <option value="CONTESTED">CONTESTED (Medium)</option>
              <option value="DENIED">DENIED (Severe)</option>
            </select>
          </div>

          {/* Domain Filter */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>DOMAIN:</span>
            <select
              value={domainFilter}
              onChange={(e) => setDomainFilter(e.target.value)}
              className="role-select"
              style={{ height: 32, fontSize: 11 }}
            >
              <option value="ALL">ALL DOMAINS</option>
              <option value="LAND">LAND</option>
              <option value="AIR">AIR</option>
              <option value="MARITIME">MARITIME</option>
              <option value="CYBER">CYBER / EW</option>
              <option value="MULTI-DOMAIN">JOINT / MULTI-DOMAIN</option>
            </select>
          </div>

          {/* Status Filter */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>STATUS:</span>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="role-select"
              style={{ height: 32, fontSize: 11 }}
            >
              <option value="ACTIVE">ACTIVE CATALOG</option>
              <option value="BUILT_IN">DSSC BUILT-IN</option>
              <option value="CUSTOM">FACULTY CUSTOM</option>
              <option value="ARCHIVED">ARCHIVED ONLY</option>
            </select>
          </div>

          {/* Sort By */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>SORT:</span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="role-select"
              style={{ height: 32, fontSize: 11 }}
            >
              <option value="updated">RECENTLY UPDATED</option>
              <option value="name">TITLE (A-Z)</option>
              <option value="entities">UNIT COUNT</option>
              <option value="duration">DURATION</option>
            </select>
          </div>
        </div>

        {/* ── Scenario Cards Grid ── */}
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: 20,
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))',
            gap: 16,
            alignContent: 'start',
          }}
        >
          {filteredScenarios.length === 0 ? (
            <div
              style={{
                gridColumn: '1 / -1',
                textAlign: 'center',
                padding: '60px 20px',
                color: 'var(--text-muted)',
                fontFamily: 'var(--font-mono)',
              }}
            >
              <FolderGit2 size={36} color="var(--text-muted)" style={{ margin: '0 auto 12px' }} />
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-bright)' }}>NO SCENARIOS MATCH CRITERIA</div>
              <div style={{ fontSize: 11, marginTop: 4 }}>Try clearing search keywords or switching filters</div>
            </div>
          ) : (
            filteredScenarios.map((scn) => {
              const diffColor =
                scn.difficultyPreset === 'DENIED'
                  ? 'var(--red-bright)'
                  : scn.difficultyPreset === 'CONTESTED'
                  ? 'var(--amber-bright)'
                  : 'var(--green-bright)';

              const isPlaytesting = playtestingId === scn.id;

              return (
                <div
                  key={scn.id}
                  style={{
                    background: 'rgba(15,23,42,0.7)',
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                    padding: 16,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 14,
                    transition: 'border-color 0.2s',
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.borderColor = 'var(--cyan-bright)')}
                  onMouseLeave={(e) => (e.currentTarget.style.borderColor = 'var(--border)')}
                >
                  {/* Card Top: Title, Tags & Badges */}
                  <div>
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-bright)' }}>{scn.name}</span>
                          <span
                            style={{
                              fontFamily: 'var(--font-mono)',
                              fontSize: 11,
                              padding: '1px 5px',
                              borderRadius: 3,
                              background: 'rgba(255,255,255,0.06)',
                              color: 'var(--text-muted)',
                            }}
                          >
                            v{scn.version}
                          </span>
                        </div>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>
                          {scn.createdByName || scn.createdBy}
                        </div>
                      </div>

                      {/* Difficulty Preset Pill */}
                      <span
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: 11,
                          fontWeight: 700,
                          padding: '2px 6px',
                          borderRadius: 3,
                          background: `${diffColor}15`,
                          color: diffColor,
                          border: `1px solid ${diffColor}40`,
                        }}
                      >
                        {scn.difficultyPreset}
                      </span>
                    </div>

                    {/* Status Badges Row */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                      {scn.isBuiltIn ? (
                        <span className="badge badge--neutral" style={{ fontSize: 11 }}>
                          DSSC STANDARD
                        </span>
                      ) : (
                        <span className="badge badge--live" style={{ fontSize: 11 }}>
                          FACULTY CUSTOM
                        </span>
                      )}

                      {scn.isArchived && (
                        <span className="badge badge--danger" style={{ fontSize: 11 }}>
                          ARCHIVED
                        </span>
                      )}

                      {scn.validationStatus === 'VALID' ? (
                        <span style={{ display: 'flex', alignItems: 'center', gap: 3, color: 'var(--green-bright)', fontSize: 11, fontFamily: 'var(--font-mono)' }}>
                          <CheckCircle size={10} /> ENGINE READY
                        </span>
                      ) : scn.validationStatus === 'WARNINGS' ? (
                        <span style={{ display: 'flex', alignItems: 'center', gap: 3, color: 'var(--amber-bright)', fontSize: 11, fontFamily: 'var(--font-mono)' }}>
                          <AlertTriangle size={10} /> HAS WARNINGS
                        </span>
                      ) : (
                        <span style={{ display: 'flex', alignItems: 'center', gap: 3, color: 'var(--red-bright)', fontSize: 11, fontFamily: 'var(--font-mono)' }}>
                          <XCircle size={10} /> BLOCKING ERRORS
                        </span>
                      )}
                    </div>

                    {/* Description */}
                    <div
                      style={{
                        fontFamily: 'var(--font-sans)',
                        fontSize: 11,
                        color: 'var(--text-dim)',
                        lineHeight: 1.4,
                        maxHeight: 46,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        display: '-webkit-box',
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: 'vertical',
                      }}
                    >
                      {scn.description || 'No operational description provided.'}
                    </div>

                    {/* Meta Indicators */}
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(3, 1fr)',
                        gap: 6,
                        marginTop: 12,
                        background: 'rgba(0,0,0,0.3)',
                        padding: 8,
                        borderRadius: 4,
                        border: '1px solid rgba(255,255,255,0.05)',
                        fontFamily: 'var(--font-mono)',
                        fontSize: 10,
                      }}
                    >
                      <div>
                        <span style={{ color: 'var(--text-muted)' }}>GRID: </span>
                        <span style={{ color: 'var(--cyan-bright)', fontWeight: 600 }}>
                          {scn.terrainDims?.width}x{scn.terrainDims?.height}
                        </span>
                      </div>
                      <div>
                        <span style={{ color: 'var(--text-muted)' }}>UNITS: </span>
                        <span style={{ color: 'var(--cyan-bright)', fontWeight: 600 }}>
                          {scn.initialEntityCount}
                        </span>
                      </div>
                      <div>
                        <span style={{ color: 'var(--text-muted)' }}>TICKS: </span>
                        <span style={{ color: 'var(--cyan-bright)', fontWeight: 600 }}>
                          {scn.maxTicks}
                        </span>
                      </div>
                      <div>
                        <span style={{ color: 'var(--text-muted)' }}>INJECTS: </span>
                        <span style={{ color: 'var(--cyan-bright)', fontWeight: 600 }}>
                          {scn.injectCount}
                        </span>
                      </div>
                      <div>
                        <span style={{ color: 'var(--text-muted)' }}>PROBES: </span>
                        <span style={{ color: 'var(--cyan-bright)', fontWeight: 600 }}>
                          {scn.probeCount}
                        </span>
                      </div>
                      <div>
                        <span style={{ color: 'var(--text-muted)' }}>DOMAIN: </span>
                        <span style={{ color: 'var(--cyan-bright)', fontWeight: 600 }}>
                          {scn.tags?.[0]?.toUpperCase() || 'JOINT'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Card Bottom: Operations & Actions */}
                  <div
                    style={{
                      borderTop: '1px solid var(--border)',
                      paddingTop: 10,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: 6,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {/* Playtest / Preview Sandbox Check */}
                      <button
                        onClick={() => handlePlaytest(scn.id, scn.name)}
                        disabled={isPlaytesting}
                        className="btn btn--tactical"
                        style={{ fontSize: 10, padding: '4px 8px' }}
                        title="Run sandboxed playability check with Simulation Engine"
                      >
                        <Play size={11} /> {isPlaytesting ? 'TESTING...' : 'PLAYTEST'}
                      </button>

                      {/* Edit or Clone */}
                      {scn.isBuiltIn ? (
                        <button
                          onClick={() => handleDuplicate(scn.id, scn.name)}
                          className="btn btn--tactical"
                          style={{ fontSize: 10, padding: '4px 8px' }}
                          title="Clone standard built-in scenario into customizable draft"
                        >
                          <Copy size={11} /> CLONE TO EDIT
                        </button>
                      ) : (
                        <button
                          onClick={() => {
                            closeScenarioLibrary();
                            openScenarioEditor(scn.id);
                          }}
                          className="btn btn--tactical"
                          style={{ fontSize: 10, padding: '4px 8px' }}
                          title="Edit this custom scenario in Scenario Builder"
                        >
                          <Edit3 size={11} /> EDIT
                        </button>
                      )}

                      {/* Export JSON */}
                      <button
                        onClick={() => handleExport(scn.id, scn.name)}
                        className="btn btn--icon"
                        style={{ padding: 4 }}
                        title="Export scenario JSON"
                      >
                        <Download size={12} />
                      </button>

                      {/* Archive / Restore (Custom only) */}
                      {!scn.isBuiltIn && (
                        scn.isArchived ? (
                          <button
                            onClick={() => handleRestore(scn.id)}
                            className="btn btn--icon"
                            style={{ padding: 4, color: 'var(--green-bright)' }}
                            title="Restore from archive"
                          >
                            <RotateCcw size={12} />
                          </button>
                        ) : (
                          <button
                            onClick={() => handleArchive(scn.id)}
                            className="btn btn--icon"
                            style={{ padding: 4, color: 'var(--amber-bright)' }}
                            title="Archive scenario"
                          >
                            <Archive size={12} />
                          </button>
                        )
                      )}

                      {/* Delete (Custom only) */}
                      {!scn.isBuiltIn && isInstructor && (
                        <button
                          onClick={() => handleDelete(scn.id, scn.name)}
                          className="btn btn--icon"
                          style={{ padding: 4, color: 'var(--red-bright)' }}
                          title="Permanently delete scenario"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>

                    {/* Launch into Exercise Room */}
                    <button
                      onClick={() => launchScenarioInLobby(scn.id)}
                      className="btn btn--execute"
                      style={{ fontSize: 10, padding: '4px 10px' }}
                      title="Launch multiplayer exercise room with this scenario"
                    >
                      LAUNCH ROOM <ArrowRight size={11} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* ── Playtest Inspection Drawer / Modal ── */}
        {playtestResult && (
          <div
            style={{
              position: 'absolute',
              bottom: 0,
              left: 0,
              right: 0,
              maxHeight: '45vh',
              background: '#090f1d',
              borderTop: '2px solid var(--cyan-bright)',
              boxShadow: '0 -8px 30px rgba(0,0,0,0.8)',
              padding: 18,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              zIndex: 100,
              overflowY: 'auto',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {playtestResult.playable ? (
                  <CheckCircle size={18} color="var(--green-bright)" />
                ) : (
                  <XCircle size={18} color="var(--red-bright)" />
                )}
                <span style={{ fontFamily: 'var(--font-tactical)', fontSize: 13, fontWeight: 700, color: 'var(--text-bright)' }}>
                  SANDBOX PLAYTEST RESULT: {playtestResult.scenarioName}
                </span>
                <span
                  style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: 10,
                    padding: '2px 8px',
                    borderRadius: 3,
                    background: playtestResult.playable ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)',
                    color: playtestResult.playable ? 'var(--green-bright)' : 'var(--red-bright)',
                    fontWeight: 700,
                  }}
                >
                  {playtestResult.playable ? 'PLAYABLE & VERIFIED' : 'EXECUTION FAILED'}
                </span>
              </div>

              <button onClick={() => setPlaytestResult(null)} className="btn btn--icon" title="Close Playtest Details">
                <X size={14} />
              </button>
            </div>

            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-dim)', display: 'flex', gap: 20 }}>
              <div>
                TICKS EXECUTED IN SANDBOX:{' '}
                <strong style={{ color: 'var(--cyan-bright)' }}>{playtestResult.executedTicks} TICKS</strong>
              </div>
              {playtestResult.finalStats && (
                <>
                  <div>
                    TOTAL ENTITIES: <strong style={{ color: 'var(--cyan-bright)' }}>{playtestResult.finalStats.entitiesCount}</strong>
                  </div>
                  <div>
                    ALIVE AT TICK 30:{' '}
                    <strong style={{ color: 'var(--green-bright)' }}>{playtestResult.finalStats.aliveEntities}</strong>
                  </div>
                </>
              )}
            </div>

            {playtestResult.errors.length > 0 && (
              <div
                style={{
                  background: 'rgba(239,68,68,0.1)',
                  border: '1px solid rgba(239,68,68,0.3)',
                  borderRadius: 4,
                  padding: 10,
                  fontFamily: 'var(--font-mono)',
                  fontSize: 11,
                  color: 'var(--red-bright)',
                }}
              >
                <div style={{ fontWeight: 700, marginBottom: 4 }}>ENGINE ERRORS DETECTED:</div>
                {playtestResult.errors.map((err, i) => (
                  <div key={i}>• {err}</div>
                ))}
              </div>
            )}

            {playtestResult.logs.length > 0 && (
              <div
                style={{
                  background: 'rgba(0,0,0,0.5)',
                  border: '1px solid var(--border)',
                  borderRadius: 4,
                  padding: 10,
                  fontFamily: 'var(--font-mono)',
                  fontSize: 10,
                  color: 'var(--text-muted)',
                  maxHeight: 120,
                  overflowY: 'auto',
                }}
              >
                <div style={{ fontWeight: 700, color: 'var(--text-bright)', marginBottom: 4 }}>SIMULATION ENGINE LOGS:</div>
                {playtestResult.logs.map((log, i) => (
                  <div key={i}>{log}</div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── Import JSON Modal ── */}
        {isImportModalOpen && (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(0,0,0,0.85)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 200,
            }}
          >
            <div
              className="modal-box"
              style={{
                width: 640,
                maxHeight: '85vh',
                display: 'flex',
                flexDirection: 'column',
                gap: 14,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <FileCode size={18} color="var(--cyan-bright)" />
                  <span className="modal-title">IMPORT SCENARIO FROM JSON</span>
                </div>
                <button onClick={() => setIsImportModalOpen(false)} className="btn btn--icon">
                  <X size={14} />
                </button>
              </div>

              <div style={{ fontFamily: 'var(--font-sans)', fontSize: 11, color: 'var(--text-dim)' }}>
                Paste scenario definition JSON below. The imported scenario will be validated against engine schemas and assigned a unique ID in the faculty catalog.
              </div>

              {importError && (
                <div
                  style={{
                    background: 'rgba(239,68,68,0.15)',
                    border: '1px solid var(--red-bright)',
                    color: 'var(--red-bright)',
                    padding: 8,
                    borderRadius: 4,
                    fontFamily: 'var(--font-mono)',
                    fontSize: 11,
                  }}
                >
                  {importError}
                </div>
              )}

              <form onSubmit={handleImportSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <textarea
                  rows={14}
                  placeholder="Paste scenario JSON payload here..."
                  value={importJsonText}
                  onChange={(e) => setImportJsonText(e.target.value)}
                  className="text-input"
                  style={{ fontFamily: 'var(--font-mono)', fontSize: 10, width: '100%', resize: 'vertical' }}
                  required
                />

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                  <button type="button" onClick={() => setIsImportModalOpen(false)} className="btn btn--tactical">
                    CANCEL
                  </button>
                  <button type="submit" className="btn btn--execute">
                    <Upload size={13} /> VALIDATE & IMPORT
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
