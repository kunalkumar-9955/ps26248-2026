import React, { useState, useEffect, useCallback } from 'react';
import type { PlayerRole } from '@ps26248/schema';
import { useLocale } from '../context/LocaleContext.js';
import {
  Plus,
  Save,
  UploadCloud,
  Copy,
  Archive,
  RotateCcw,
  ArrowUp,
  ArrowDown,
  Trash2,
  Lock,
  Play,
  FileCheck2,
  BookOpen,
  Languages,
} from 'lucide-react';
import type { TrainingRoomContext } from '../context/SimulationContext.js';

const ALL_ROLES: PlayerRole[] = [
  'HQ_COMMANDER',
  'LAND_COMMANDER',
  'AIR_CONTROLLER',
  'MARITIME_OFFICER',
  'CYBER_EW_SPECIALIST',
  'WHITE_CELL_DIRECTOR',
  'OBSERVER',
];

const DOMAINS = [
  'DEGRADED_COMMUNICATION',
  'CONFLICTING_INFORMATION',
  'MULTI_DOMAIN_COORDINATION',
  'COMMUNICATION_FAILURE',
  'TIME_CRITICAL_DECISION',
  'COMPOUND_DEGRADATION',
];

interface CurriculumBuilderTabProps {
  exercises: any[];
  curriculums: any[];
  isStaff: boolean;
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
  onRefresh: () => Promise<void>;
  onLaunchExercise: (scenarioId: string, ctx?: TrainingRoomContext) => void;
  onOpenBriefing: (targetId: string) => void;
  onNotify: (msg: string, kind?: 'ok' | 'err') => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export const CurriculumBuilderTab: React.FC<CurriculumBuilderTabProps> = ({
  exercises,
  curriculums,
  isStaff,
  authFetch,
  onRefresh,
  onLaunchExercise,
  onOpenBriefing,
  onNotify,
  onDirtyChange,
}) => {
  const { locale, t } = useLocale();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [domainFilter, setDomainFilter] = useState('ALL');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<any | null>(null);
  const [inspectVersion, setInspectVersion] = useState<number | 'DRAFT'>('DRAFT');
  const [hasUnsavedDraft, setHasUnsavedDraft] = useState(false);

  useEffect(() => {
    onDirtyChange?.(hasUnsavedDraft);
  }, [hasUnsavedDraft, onDirtyChange]);
  const [pendingSwitchId, setPendingSwitchId] = useState<string | null>(null);
  const [changeNotes, setChangeNotes] = useState('');
  const [addExerciseId, setAddExerciseId] = useState('');
  const [saving, setSaving] = useState(false);

  // Create new modal inline panel
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newDomain, setNewDomain] = useState('DEGRADED_COMMUNICATION');
  const [newDifficulty, setNewDifficulty] = useState('CONTESTED');
  const [newDuration, setNewDuration] = useState(60);

  // Editable draft form state + bilingual Hindi fields
  const [draftTitle, setDraftTitle] = useState('');
  const [draftDesc, setDraftDesc] = useState('');
  const [draftDomain, setDraftDomain] = useState('DEGRADED_COMMUNICATION');
  const [draftDifficulty, setDraftDifficulty] = useState('CONTESTED');
  const [draftDuration, setDraftDuration] = useState(60);
  const [draftPreInstructions, setDraftPreInstructions] = useState('');
  const [draftQuestionsText, setDraftQuestionsText] = useState('');
  const [draftPrereqsText, setDraftPrereqsText] = useState('');
  const [draftRoles, setDraftRoles] = useState<PlayerRole[]>(['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER']);
  const [draftExercises, setDraftExercises] = useState<any[]>([]);
  const [showHindiFields, setShowHindiFields] = useState(false);
  const [draftHiTitle, setDraftHiTitle] = useState('');
  const [draftHiDesc, setDraftHiDesc] = useState('');
  const [draftHiInstructions, setDraftHiInstructions] = useState('');

  const filteredCurriculums = curriculums.filter((c) => {
    if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
    if (domainFilter !== 'ALL' && c.domain !== domainFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      if (!c.title.toLowerCase().includes(q) && !c.description.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  useEffect(() => {
    if (!selectedId && curriculums.length > 0) {
      setSelectedId(curriculums[0].id);
    }
  }, [curriculums, selectedId]);

  useEffect(() => {
    if (!addExerciseId && exercises.length > 0) {
      setAddExerciseId(exercises[0].id);
    }
  }, [exercises, addExerciseId]);

  const loadCurriculumDetail = useCallback(
    async (id: string, ver: number | 'DRAFT') => {
      try {
        const qs = new URLSearchParams();
        if (ver !== 'DRAFT') qs.set('version', String(ver));
        qs.set('lang', locale);
        const res = await authFetch(`/api/training/curriculums/${encodeURIComponent(id)}?${qs.toString()}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Failed to load curriculum');
        const c = data.curriculum;
        setSelectedDetail(c);
        setDraftTitle(c.title || '');
        setDraftDesc(c.description || '');
        setDraftDomain(c.domain || 'DEGRADED_COMMUNICATION');
        setDraftDifficulty(c.difficultyPreset || 'CONTESTED');
        setDraftDuration(c.expectedDurationMinutes || 60);
        setDraftPreInstructions(c.preExerciseInstructions || '');
        setDraftQuestionsText((c.postAssessmentQuestions || []).join('\n'));
        setDraftPrereqsText((c.prerequisites || []).join('\n'));
        setDraftRoles(c.intendedRoles || ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER']);
        setDraftExercises(c.exercises || []);
        setDraftHiTitle(c.translations?.hi?.title || '');
        setDraftHiDesc(c.translations?.hi?.description || '');
        setDraftHiInstructions(c.translations?.hi?.preExerciseInstructions || '');
        setHasUnsavedDraft(false);
      } catch (err: any) {
        onNotify(err.message || 'Failed to inspect curriculum', 'err');
      }
    },
    [authFetch, onNotify, locale]
  );

  useEffect(() => {
    if (selectedId) {
      loadCurriculumDetail(selectedId, inspectVersion);
    }
  }, [selectedId, inspectVersion, loadCurriculumDetail]);

  const handleCreateCurriculum = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setSaving(true);
    try {
      const firstEx = exercises[0];
      const payload = {
        title: newTitle.trim(),
        description: newDesc.trim() || 'Instructor-authored tactical training sequence.',
        domain: newDomain,
        difficultyPreset: newDifficulty,
        expectedDurationMinutes: Number(newDuration) || 60,
        intendedRoles: ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER'],
        prerequisites: ['Basic PACE procedure awareness'],
        preExerciseInstructions: 'Complete role-scoped mission briefing and verify communication posture before simulation execution.',
        postAssessmentQuestions: ['What friction indicator first revealed communication or telemetry degradation?'],
        exercises: firstEx
          ? [
              {
                orderIndex: 0,
                exerciseId: firstEx.id,
                scenarioId: firstEx.scenarioId,
                scenarioVersion: firstEx.scenarioVersion || 1,
                requiredPassPct: 65,
              },
            ]
          : [],
      };
      const res = await authFetch('/api/training/curriculums', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to create curriculum');
      setShowCreateForm(false);
      setNewTitle('');
      setNewDesc('');
      await onRefresh();
      setSelectedId(data.curriculum.id);
      setInspectVersion('DRAFT');
      onNotify(`Created draft curriculum "${data.curriculum.title}"`);
    } catch (err: any) {
      onNotify(err.message || 'Create failed', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDraft = async () => {
    if (!selectedDetail || selectedDetail.isImmutableSnapshot) return;
    setSaving(true);
    try {
      const normalizedExercises = draftExercises.map((ex, idx) => ({
        orderIndex: idx,
        exerciseId: ex.exerciseId,
        scenarioId: ex.scenarioId,
        scenarioVersion: ex.scenarioVersion || 1,
        requiredPassPct: Number(ex.requiredPassPct) || 65,
        ...(ex.notes ? { notes: ex.notes } : {}),
      }));
      const existingHi = selectedDetail.translations?.hi || {};
      const nextTranslations = {
        ...(selectedDetail.translations || {}),
        hi: {
          ...existingHi,
          ...(draftHiTitle.trim() ? { title: draftHiTitle.trim() } : {}),
          ...(draftHiDesc.trim() ? { description: draftHiDesc.trim() } : {}),
          ...(draftHiInstructions.trim() ? { preExerciseInstructions: draftHiInstructions.trim() } : {}),
        },
      };
      const res = await authFetch(`/api/training/curriculums/${selectedDetail.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: draftTitle,
          description: draftDesc,
          domain: draftDomain,
          difficultyPreset: draftDifficulty,
          expectedDurationMinutes: Number(draftDuration) || 60,
          intendedRoles: draftRoles,
          prerequisites: draftPrereqsText
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
          preExerciseInstructions: draftPreInstructions,
          postAssessmentQuestions: draftQuestionsText
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
          exercises: normalizedExercises,
          translations: nextTranslations,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to save curriculum draft');
      setHasUnsavedDraft(false);
      await onRefresh();
      await loadCurriculumDetail(selectedDetail.id, 'DRAFT');
      onNotify(`Saved curriculum working draft v${data.curriculum.currentVersion}`);
    } catch (err: any) {
      onNotify(err.message || 'Failed to update curriculum', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async () => {
    if (!selectedDetail) return;
    setSaving(true);
    try {
      const res = await authFetch(`/api/training/curriculums/${selectedDetail.id}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ changeNotes: changeNotes.trim() || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Publish failed');
      setChangeNotes('');
      await onRefresh();
      setInspectVersion('DRAFT');
      await loadCurriculumDetail(selectedDetail.id, 'DRAFT');
      onNotify(`Published immutable curriculum v${data.publishedVersion}`);
    } catch (err: any) {
      onNotify(err.message || 'Publish failed', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = async () => {
    if (!selectedDetail) return;
    setSaving(true);
    try {
      const res = await authFetch(`/api/training/curriculums/${selectedDetail.id}/duplicate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Duplicate failed');
      await onRefresh();
      setSelectedId(data.curriculum.id);
      setInspectVersion('DRAFT');
      onNotify(`Duplicated into "${data.curriculum.title}"`);
    } catch (err: any) {
      onNotify(err.message || 'Duplicate failed', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleArchiveToggle = async () => {
    if (!selectedDetail) return;
    const action = selectedDetail.status === 'ARCHIVED' ? 'restore' : 'archive';
    setSaving(true);
    try {
      const res = await authFetch(`/api/training/curriculums/${selectedDetail.id}/${action}`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Failed to ${action} curriculum`);
      await onRefresh();
      await loadCurriculumDetail(selectedDetail.id, 'DRAFT');
      onNotify(`Curriculum status set to ${data.curriculum.status}`);
    } catch (err: any) {
      onNotify(err.message || 'Status update failed', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleMoveExercise = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= draftExercises.length) return;
    const copy = [...draftExercises];
    const [removed] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, removed);
    setDraftExercises(copy);
    setHasUnsavedDraft(true);
  };

  const handleAddExercise = () => {
    const ex = exercises.find((e) => e.id === addExerciseId);
    if (!ex) return;
    setDraftExercises((prev) => [
      ...prev,
      {
        orderIndex: prev.length,
        exerciseId: ex.id,
        scenarioId: ex.scenarioId,
        scenarioVersion: ex.scenarioVersion || 1,
        requiredPassPct: 65,
      },
    ]);
    setHasUnsavedDraft(true);
  };

  const toggleRole = (r: PlayerRole) => {
    setDraftRoles((prev) => (prev.includes(r) ? (prev.length > 1 ? prev.filter((x) => x !== r) : prev) : [...prev, r]));
    setHasUnsavedDraft(true);
  };

  const handleSelectProgram = (targetId: string) => {
    if (targetId === selectedId) return;
    if (hasUnsavedDraft) {
      setPendingSwitchId(targetId);
      return;
    }
    setSelectedId(targetId);
    setInspectVersion('DRAFT');
  };

  const isReadOnlySnapshot = Boolean(selectedDetail?.isImmutableSnapshot) || !isStaff;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Filter & Actions Bar */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <input
            type="text"
            className="input"
            placeholder="Search programs..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: 210 }}
          />
          {isStaff && (
            <select className="role-select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="ALL">All Statuses</option>
              <option value="DRAFT">Draft</option>
              <option value="PUBLISHED">Published</option>
              <option value="ARCHIVED">Archived</option>
            </select>
          )}
          <select className="role-select" value={domainFilter} onChange={(e) => setDomainFilter(e.target.value)}>
            <option value="ALL">All Training Domains</option>
            {DOMAINS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </div>

        {isStaff && (
          <button onClick={() => setShowCreateForm((v) => !v)} className="btn btn--execute">
            <Plus size={13} /> NEW TRAINING PROGRAM
          </button>
        )}
      </div>

      {/* Create New Program Panel */}
      {isStaff && showCreateForm && (
        <form
          onSubmit={handleCreateCurriculum}
          style={{
            padding: 12,
            background: 'rgba(16,185,129,0.08)',
            border: '1px solid rgba(16,185,129,0.4)',
            borderRadius: 'var(--radius)',
            display: 'grid',
            gridTemplateColumns: '1fr 1fr 1fr',
            gap: 10,
          }}
        >
          <input
            type="text"
            className="input"
            placeholder="Program Title (e.g., Joint EW & PACE Readiness)"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            required
          />
          <select className="role-select" value={newDomain} onChange={(e) => setNewDomain(e.target.value)}>
            {DOMAINS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
          <div style={{ display: 'flex', gap: 6 }}>
            <select className="role-select" value={newDifficulty} onChange={(e) => setNewDifficulty(e.target.value)}>
              <option value="BASELINE">BASELINE</option>
              <option value="CONTESTED">CONTESTED</option>
              <option value="DENIED">DENIED</option>
            </select>
            <input
              type="number"
              className="input"
              min={10}
              max={600}
              value={newDuration}
              onChange={(e) => setNewDuration(Number(e.target.value))}
              style={{ width: 90 }}
            />
          </div>
          <input
            type="text"
            className="input"
            placeholder="Program description"
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            style={{ gridColumn: 'span 2' }}
          />
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" onClick={() => setShowCreateForm(false)} className="btn">
              CANCEL
            </button>
            <button type="submit" disabled={saving} className="btn btn--execute">
              CREATE DRAFT
            </button>
          </div>
        </form>
      )}

      {pendingSwitchId && (
        <div
          role="alertdialog"
          aria-modal="true"
          style={{
            padding: 12,
            background: 'rgba(245,158,11,0.14)',
            border: '1px solid var(--amber)',
            borderRadius: 'var(--radius)',
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--amber-bright)' }}>
            {t('common.unsavedWarningTitle')}: {t('common.unsavedWarningBody')}
          </span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              onClick={() => setPendingSwitchId(null)}
              className="btn btn--tactical"
            >
              {t('common.stayAndEdit')}
            </button>
            <button
              type="button"
              onClick={() => {
                const next = pendingSwitchId;
                setPendingSwitchId(null);
                setHasUnsavedDraft(false);
                setSelectedId(next);
                setInspectVersion('DRAFT');
              }}
              className="btn"
              style={{ borderColor: 'var(--red)', color: 'var(--red-bright)' }}
            >
              {t('common.discardAndClose')}
            </button>
          </div>
        </div>
      )}

      {/* Split View: Curriculum List & Builder */}
      <div className="responsive-split" style={{ minHeight: 430 }}>
        {/* Left List */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 520, overflowY: 'auto' }}>
          {filteredCurriculums.length === 0 && (
            <div style={{ padding: 14, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', fontSize: 11 }}>
              No matching curriculums found.
            </div>
          )}
          {filteredCurriculums.map((c) => {
            const active = c.id === selectedId;
            return (
              <div
                key={c.id}
                role="button"
                tabIndex={0}
                onClick={() => handleSelectProgram(c.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleSelectProgram(c.id);
                  }
                }}
                style={{
                  cursor: 'pointer',
                  padding: 10,
                  borderRadius: 'var(--radius)',
                  border: active ? '1px solid var(--cyan-bright)' : '1px solid var(--border)',
                  background: active ? 'rgba(6,182,212,0.12)' : 'rgba(13,24,40,0.85)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <span
                    className={
                      c.status === 'PUBLISHED' ? 'badge-green' : c.status === 'ARCHIVED' ? 'badge-red' : 'badge-amber'
                    }
                  >
                    {c.status}
                  </span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                    v{c.currentVersion} {c.publishedVersion ? `(PUB v${c.publishedVersion})` : ''}
                  </span>
                </div>
                <div style={{ fontWeight: 700, color: 'var(--text-bright)', fontSize: 13 }}>{c.title}</div>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginTop: 4 }}>
                  {c.exercises?.length || 0} Exercises • {c.expectedDurationMinutes}m • {c.difficultyPreset}
                </div>
              </div>
            );
          })}
        </div>

        {/* Right Detail / Builder */}
        <div
          style={{
            background: 'rgba(11,19,34,0.9)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius)',
            padding: 14,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          {!selectedDetail ? (
            <div style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', fontSize: 11 }}>
              Select a training curriculum program on the left.
            </div>
          ) : (
            <>
              {/* Header + Version Switcher */}
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <BookOpen size={16} color="var(--cyan-bright)" />
                  <span style={{ fontFamily: 'var(--font-tactical)', fontSize: 16, color: 'var(--text-bright)', fontWeight: 700 }}>
                    {selectedDetail.title}
                  </span>
                  {selectedDetail.translationMeta?.fallbackUsed && (
                    <span className="badge-amber" title={(selectedDetail.translationMeta.missingFields || []).join(', ')}>
                      {t('meta.fallbackBadge')}
                    </span>
                  )}
                  {selectedDetail.isImmutableSnapshot && (
                    <span className="badge-amber">
                      <Lock size={10} style={{ marginRight: 3, verticalAlign: 'middle' }} /> IMMUTABLE v{selectedDetail.currentVersion}
                    </span>
                  )}
                </div>

                {isStaff && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    <button onClick={handleDuplicate} disabled={saving} className="btn">
                      <Copy size={12} /> DUPLICATE
                    </button>
                    <button onClick={handleArchiveToggle} disabled={saving} className="btn">
                      {selectedDetail.status === 'ARCHIVED' ? <RotateCcw size={12} /> : <Archive size={12} />}
                      {selectedDetail.status === 'ARCHIVED' ? 'RESTORE' : 'ARCHIVE'}
                    </button>
                  </div>
                )}
              </div>

              {/* Version History Bar */}
              {selectedDetail.versions && selectedDetail.versions.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, padding: '6px 8px', background: 'rgba(7,12,20,0.8)', borderRadius: 4, border: '1px solid var(--border)' }}>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>VERSIONS:</span>
                  {isStaff && (
                    <button
                      onClick={() => setInspectVersion('DRAFT')}
                      className="btn"
                      style={{
                        fontSize: 10,
                        padding: '2px 8px',
                        borderColor: inspectVersion === 'DRAFT' ? 'var(--cyan-bright)' : 'var(--border)',
                        color: inspectVersion === 'DRAFT' ? 'var(--cyan-bright)' : 'var(--text-primary)',
                      }}
                    >
                      Working State (v{selectedDetail.currentVersion})
                    </button>
                  )}
                  {selectedDetail.versions.map((v: any) => (
                    <button
                      key={v.version}
                      onClick={() => setInspectVersion(v.version)}
                      className="btn"
                      style={{
                        fontSize: 10,
                        padding: '2px 8px',
                        borderColor: inspectVersion === v.version ? 'var(--amber-bright)' : 'var(--border)',
                        color: inspectVersion === v.version ? 'var(--amber-bright)' : 'var(--text-primary)',
                      }}
                    >
                      <Lock size={10} /> Published v{v.version}
                    </button>
                  ))}
                </div>
              )}

              {/* Immutable Warning if published exists while on Draft */}
              {isStaff && !selectedDetail.isImmutableSnapshot && selectedDetail.publishedVersion !== null && (
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--amber-bright)', background: 'rgba(245,158,11,0.08)', padding: '6px 10px', borderRadius: 4, border: '1px solid rgba(245,158,11,0.3)' }}>
                  Published v{selectedDetail.publishedVersion} is locked and immutable. Saving edits advances working draft to a new version (v{selectedDetail.publishedVersion + 1}).
                </div>
              )}

              {/* Form Fields */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label htmlFor="curr-draft-title" style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                    PROGRAM TITLE
                  </label>
                  <input
                    id="curr-draft-title"
                    className="input w-full"
                    disabled={isReadOnlySnapshot}
                    value={draftTitle}
                    onChange={(e) => {
                      setDraftTitle(e.target.value);
                      setHasUnsavedDraft(true);
                    }}
                  />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 90px', gap: 6 }}>
                  <div>
                    <label style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>DOMAIN</label>
                    <select className="role-select w-full" disabled={isReadOnlySnapshot} value={draftDomain} onChange={(e) => setDraftDomain(e.target.value)}>
                      {DOMAINS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>DIFFICULTY</label>
                    <select className="role-select w-full" disabled={isReadOnlySnapshot} value={draftDifficulty} onChange={(e) => setDraftDifficulty(e.target.value)}>
                      <option value="BASELINE">BASELINE</option>
                      <option value="CONTESTED">CONTESTED</option>
                      <option value="DENIED">DENIED</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>MIN</label>
                    <input
                      type="number"
                      className="input w-full"
                      disabled={isReadOnlySnapshot}
                      value={draftDuration}
                      onChange={(e) => setDraftDuration(Number(e.target.value))}
                    />
                  </div>
                </div>
              </div>

              <div>
                <label style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>DESCRIPTION</label>
                <textarea
                  className="input w-full"
                  rows={2}
                  disabled={isReadOnlySnapshot}
                  value={draftDesc}
                  onChange={(e) => {
                    setDraftDesc(e.target.value);
                    setHasUnsavedDraft(true);
                  }}
                />
              </div>

              {/* Optional Bilingual Hindi Authoring Accordion */}
              {isStaff && (
                <div style={{ background: 'rgba(6,182,212,0.05)', border: '1px solid var(--border)', borderRadius: 4, padding: 8 }}>
                  <button
                    type="button"
                    onClick={() => setShowHindiFields((v) => !v)}
                    className="btn"
                    style={{ fontSize: 10, padding: '3px 8px' }}
                  >
                    <Languages size={12} aria-hidden="true" /> {t('training.hindiFieldsToggle')}
                  </button>
                  {showHindiFields && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 8 }}>
                      <div>
                        <label htmlFor="curr-hi-title" style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                          {t('training.hindiTitleLabel')}
                        </label>
                        <input
                          id="curr-hi-title"
                          className="input w-full"
                          disabled={isReadOnlySnapshot}
                          value={draftHiTitle}
                          onChange={(e) => {
                            setDraftHiTitle(e.target.value);
                            setHasUnsavedDraft(true);
                          }}
                        />
                      </div>
                      <div>
                        <label htmlFor="curr-hi-desc" style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                          {t('training.hindiDescLabel')}
                        </label>
                        <input
                          id="curr-hi-desc"
                          className="input w-full"
                          disabled={isReadOnlySnapshot}
                          value={draftHiDesc}
                          onChange={(e) => {
                            setDraftHiDesc(e.target.value);
                            setHasUnsavedDraft(true);
                          }}
                        />
                      </div>
                      <div style={{ gridColumn: 'span 2' }}>
                        <label htmlFor="curr-hi-inst" style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                          {t('training.hindiInstructionsLabel')}
                        </label>
                        <textarea
                          id="curr-hi-inst"
                          className="input w-full"
                          rows={2}
                          disabled={isReadOnlySnapshot}
                          value={draftHiInstructions}
                          onChange={(e) => {
                            setDraftHiInstructions(e.target.value);
                            setHasUnsavedDraft(true);
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Intended Roles */}
              <div>
                <label style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>
                  INTENDED PARTICIPANT ROLES
                </label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {ALL_ROLES.map((r) => {
                    const checked = draftRoles.includes(r);
                    return (
                      <button
                        key={r}
                        type="button"
                        disabled={isReadOnlySnapshot}
                        onClick={() => toggleRole(r)}
                        className="btn"
                        style={{
                          fontSize: 10,
                          padding: '3px 8px',
                          borderColor: checked ? 'var(--cyan-bright)' : 'var(--border)',
                          background: checked ? 'rgba(6,182,212,0.16)' : 'transparent',
                          color: checked ? 'var(--cyan-bright)' : 'var(--text-muted)',
                        }}
                      >
                        {r}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Pre-exercise instructions & Post assessment questions */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                    PRE-EXERCISE INSTRUCTIONS
                  </label>
                  <textarea
                    className="input w-full"
                    rows={3}
                    disabled={isReadOnlySnapshot}
                    value={draftPreInstructions}
                    onChange={(e) => setDraftPreInstructions(e.target.value)}
                  />
                </div>
                <div>
                  <label style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                    POST-ASSESSMENT QUESTIONS (ONE PER LINE)
                  </label>
                  <textarea
                    className="input w-full"
                    rows={3}
                    disabled={isReadOnlySnapshot}
                    value={draftQuestionsText}
                    onChange={(e) => setDraftQuestionsText(e.target.value)}
                  />
                </div>
              </div>

              {/* Ordered Exercise Sequence */}
              <div style={{ background: 'rgba(7,12,20,0.85)', border: '1px solid var(--border)', borderRadius: 4, padding: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--green-bright)', fontWeight: 700 }}>
                    ORDERED EXERCISE SEQUENCE ({draftExercises.length})
                  </span>
                  {!isReadOnlySnapshot && (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <select
                        className="role-select"
                        value={addExerciseId}
                        onChange={(e) => setAddExerciseId(e.target.value)}
                        style={{ maxWidth: 260 }}
                      >
                        {exercises.map((ex) => (
                          <option key={ex.id} value={ex.id}>
                            [{ex.packCode}] {ex.title}
                          </option>
                        ))}
                      </select>
                      <button type="button" onClick={handleAddExercise} className="btn btn--tactical">
                        <Plus size={12} /> ADD EXERCISE
                      </button>
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {draftExercises.map((item, idx) => {
                    const matchedEx = exercises.find((e) => e.id === item.exerciseId || e.scenarioId === item.scenarioId);
                    return (
                      <div
                        key={`${item.exerciseId}-${idx}`}
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '6px 8px',
                          background: 'rgba(13,24,40,0.9)',
                          border: '1px solid var(--border)',
                          borderRadius: 4,
                        }}
                      >
                        <div>
                          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--amber-bright)', marginRight: 6 }}>
                            #{idx + 1}
                          </span>
                          <span style={{ fontWeight: 600, color: 'var(--text-bright)' }}>
                            {matchedEx ? `[${matchedEx.packCode}] ${matchedEx.title}` : item.exerciseId}
                          </span>
                          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginLeft: 8 }}>
                            Pass ≥ {item.requiredPassPct}%
                          </span>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          <button
                            type="button"
                            onClick={() => onOpenBriefing(item.exerciseId || item.scenarioId)}
                            className="btn"
                            style={{ fontSize: 10, padding: '2px 8px' }}
                          >
                            <FileCheck2 size={11} /> BRIEFING
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onLaunchExercise(item.scenarioId, {
                                curriculumId: selectedDetail.id,
                                curriculumVersion: selectedDetail.publishedVersion || selectedDetail.currentVersion,
                                exerciseId: item.exerciseId,
                              })
                            }
                            className="btn btn--execute"
                            style={{ fontSize: 10, padding: '2px 8px' }}
                          >
                            <Play size={11} /> LAUNCH IN LOBBY
                          </button>
                          {!isReadOnlySnapshot && (
                            <>
                              <button type="button" onClick={() => handleMoveExercise(idx, -1)} className="btn btn--icon" title="Move Up">
                                <ArrowUp size={12} />
                              </button>
                              <button type="button" onClick={() => handleMoveExercise(idx, 1)} className="btn btn--icon" title="Move Down">
                                <ArrowDown size={12} />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDraftExercises((prev) => prev.filter((_, i) => i !== idx))}
                                className="btn btn--icon"
                                title="Remove Exercise"
                                style={{ color: 'var(--red-bright)' }}
                              >
                                <Trash2 size={12} />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Save & Publish Footer (Staff only, when not inspecting locked snapshot) */}
              {!isReadOnlySnapshot && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between', paddingTop: 4 }}>
                  <input
                    type="text"
                    className="input"
                    placeholder="Release notes for publishing..."
                    value={changeNotes}
                    onChange={(e) => setChangeNotes(e.target.value)}
                    style={{ flex: 1, minWidth: 200 }}
                  />
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" onClick={handleSaveDraft} disabled={saving} className="btn btn--tactical">
                      <Save size={13} /> SAVE DRAFT
                    </button>
                    <button type="button" onClick={handlePublish} disabled={saving} className="btn btn--execute">
                      <UploadCloud size={13} /> PUBLISH IMMUTABLE VERSION
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
