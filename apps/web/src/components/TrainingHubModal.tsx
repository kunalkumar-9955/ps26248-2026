import React, { useState, useEffect, useCallback } from 'react';
import { useSimulation, type TrainingHubTab } from '../context/SimulationContext.js';
import { useLocale } from '../context/LocaleContext.js';
import { CurriculumBuilderTab } from './CurriculumBuilderTab.js';
import { AdaptiveEngineTab } from './AdaptiveEngineTab.js';
import {
  GraduationCap,
  X,
  BookOpen,
  Layers,
  Award,
  ClipboardCheck,
  History,
  GitCompare,
  Play,
  FileCheck2,
  FlaskConical,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  Plus,
  Sliders,
} from 'lucide-react';

const DOMAINS = [
  'DEGRADED_COMMUNICATION',
  'CONFLICTING_INFORMATION',
  'MULTI_DOMAIN_COORDINATION',
  'COMMUNICATION_FAILURE',
  'TIME_CRITICAL_DECISION',
  'COMPOUND_DEGRADATION',
];

const STATUS_BADGE: Record<string, string> = {
  ACHIEVED: 'badge-green',
  PARTIAL: 'badge-amber',
  NOT_MET: 'badge-red',
  INSUFFICIENT_EVIDENCE: 'badge-cyan',
};

export const TrainingHubModal: React.FC = () => {
  const {
    isTrainingHubOpen,
    trainingHubTab,
    closeTrainingHub,
    openBriefing,
    launchScenarioInLobby,
    activeSessionId,
    activeRoom,
    availableSessions,
    availableScenarios,
    refreshSessions,
    completeSimulation,
    openAAR,
    currentUser,
    currentRole,
    authFetch,
  } = useSimulation();
  const { locale, t, formatNum } = useLocale();

  const [activeTab, setActiveTab] = useState<TrainingHubTab>(trainingHubTab);
  const [statusBanner, setStatusBanner] = useState<{ msg: string; kind: 'ok' | 'err' } | null>(null);

  const [exercises, setExercises] = useState<any[]>([]);
  const [curriculums, setCurriculums] = useState<any[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);

  // Packs filters & selection
  const [packSearch, setPackSearch] = useState('');
  const [packDomain, setPackDomain] = useState('ALL');
  const [packDiff, setPackDiff] = useState('ALL');
  const [packsOnly, setPacksOnly] = useState(false);
  const [selectedExerciseId, setSelectedExerciseId] = useState<string | null>(null);
  const [previewResult, setPreviewResult] = useState<any | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  // Register custom exercise form (staff)
  const [showNewExForm, setShowNewExForm] = useState(false);
  const [newExTitle, setNewExTitle] = useState('');
  const [newExDesc, setNewExDesc] = useState('');
  const [newExScenarioId, setNewExScenarioId] = useState('');
  const [newExDomain, setNewExDomain] = useState('DEGRADED_COMMUNICATION');

  // Assessment & Review state
  const [selectedSessionId, setSelectedSessionId] = useState<string>(activeSessionId || 'ses-primary');
  const [assessment, setAssessment] = useState<any | null>(null);
  const [assessmentLoading, setAssessmentLoading] = useState(false);
  const [reflectionDrafts, setReflectionDrafts] = useState<Record<string, Record<string, string>>>({});
  const [reviewDrafts, setReviewDrafts] = useState<Record<string, { feedback: string; readinessStatus: string }>>({});

  // History & Comparison state
  const [historyData, setHistoryData] = useState<any | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [compareA, setCompareA] = useState<string>('');
  const [compareB, setCompareB] = useState<string>('');
  const [hasUnsavedCurriculum, setHasUnsavedCurriculum] = useState(false);
  const [confirmDiscardCloseOpen, setConfirmDiscardCloseOpen] = useState(false);
  const [compareResult, setCompareResult] = useState<any | null>(null);

  const isStaff =
    currentUser?.systemRole === 'INSTRUCTOR' ||
    currentUser?.systemRole === 'ADMIN' ||
    currentRole === 'WHITE_CELL_DIRECTOR';

  useEffect(() => {
    setActiveTab(trainingHubTab);
  }, [trainingHubTab, isTrainingHubOpen]);

  useEffect(() => {
    if (activeSessionId) {
      setSelectedSessionId(activeSessionId);
    }
  }, [activeSessionId]);

  useEffect(() => {
    if (!newExScenarioId && availableScenarios.length > 0) {
      setNewExScenarioId(availableScenarios[0].id);
    }
  }, [availableScenarios, newExScenarioId]);

  const requestCloseHub = useCallback(() => {
    if (hasUnsavedCurriculum) {
      setConfirmDiscardCloseOpen(true);
      return;
    }
    setConfirmDiscardCloseOpen(false);
    closeTrainingHub();
  }, [hasUnsavedCurriculum, closeTrainingHub]);

  useEffect(() => {
    if (!isTrainingHubOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') requestCloseHub();
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasUnsavedCurriculum) {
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
  }, [isTrainingHubOpen, hasUnsavedCurriculum, requestCloseHub]);

  const notify = useCallback((msg: string, kind: 'ok' | 'err' = 'ok') => {
    setStatusBanner({ msg, kind });
    setTimeout(() => setStatusBanner((prev) => (prev?.msg === msg ? null : prev)), 5000);
  }, []);

  const loadCatalog = useCallback(async () => {
    if (!isTrainingHubOpen) return;
    setLoadingCatalog(true);
    try {
      const [exRes, curRes] = await Promise.all([
        authFetch(`/api/training/exercises?lang=${locale}`),
        authFetch(`/api/training/curriculums?lang=${locale}`),
      ]);
      if (exRes.ok) {
        const d = await exRes.json();
        setExercises(d.exercises || []);
        setSelectedExerciseId((prev) => prev || d.exercises?.[0]?.id || null);
      }
      if (curRes.ok) {
        const d = await curRes.json();
        setCurriculums(d.curriculums || []);
      }
    } catch (err: any) {
      notify(err.message || 'Failed to load training catalog', 'err');
    } finally {
      setLoadingCatalog(false);
    }
  }, [isTrainingHubOpen, authFetch, notify, locale]);

  const loadAssessment = useCallback(
    async (sid: string) => {
      if (!sid || !isTrainingHubOpen) return;
      setAssessmentLoading(true);
      try {
        const res = await authFetch(`/api/training/assessment/${encodeURIComponent(sid)}?lang=${locale}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Failed to load assessment');
        setAssessment(data.assessment);

        const nextRef: Record<string, Record<string, string>> = {};
        const nextRev: Record<string, { feedback: string; readinessStatus: string }> = {};
        for (const att of data.assessment?.attempts || []) {
          nextRef[att.id] = { ...(att.participantReflections || {}) };
          nextRev[att.id] = {
            feedback: att.instructorReview?.feedback || '',
            readinessStatus: att.instructorReview?.readinessStatus || 'QUALIFIED',
          };
        }
        setReflectionDrafts(nextRef);
        setReviewDrafts(nextRev);
      } catch (err: any) {
        setAssessment(null);
        notify(err.message || 'Assessment unavailable', 'err');
      } finally {
        setAssessmentLoading(false);
      }
    },
    [isTrainingHubOpen, authFetch, notify, locale]
  );

  const loadHistory = useCallback(async () => {
    if (!isTrainingHubOpen) return;
    setHistoryLoading(true);
    try {
      const res = await authFetch('/api/training/history');
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to load training history');
      setHistoryData(data.history);
      const list = data.history?.attempts || [];
      if (list.length >= 2) {
        setCompareA((prev) => prev || list[1].id);
        setCompareB((prev) => prev || list[0].id);
      }
    } catch (err: any) {
      notify(err.message || 'History unavailable', 'err');
    } finally {
      setHistoryLoading(false);
    }
  }, [isTrainingHubOpen, authFetch, notify]);

  useEffect(() => {
    if (isTrainingHubOpen) {
      loadCatalog();
    }
  }, [isTrainingHubOpen, loadCatalog]);

  useEffect(() => {
    if (!isTrainingHubOpen) return;
    if (activeTab === 'ASSESSMENT' || activeTab === 'REVIEW') {
      loadAssessment(selectedSessionId);
    } else if (activeTab === 'HISTORY' || activeTab === 'COMPARE') {
      loadHistory();
    }
  }, [isTrainingHubOpen, activeTab, selectedSessionId, loadAssessment, loadHistory]);

  if (!isTrainingHubOpen) return null;

  const filteredExercises = exercises.filter((ex) => {
    if (packsOnly && !ex.isBuiltInPack) return false;
    if (packDomain !== 'ALL' && ex.domain !== packDomain) return false;
    if (packDiff !== 'ALL' && ex.difficultyPreset !== packDiff) return false;
    if (packSearch.trim()) {
      const q = packSearch.toLowerCase();
      if (
        !ex.title.toLowerCase().includes(q) &&
        !ex.packCode.toLowerCase().includes(q) &&
        !ex.description.toLowerCase().includes(q)
      ) {
        return false;
      }
    }
    return true;
  });

  const selectedExercise = filteredExercises.find((e) => e.id === selectedExerciseId) || filteredExercises[0] || null;

  const handleRunPreview = async (exId: string) => {
    setPreviewLoading(true);
    setPreviewResult(null);
    try {
      const res = await authFetch('/api/training/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ exerciseId: exId, ticks: 25 }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Preview validation failed');
      setPreviewResult(data);
    } catch (err: any) {
      notify(err.message || 'Preview failed', 'err');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleCreateCustomExercise = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newExTitle.trim() || !newExScenarioId) return;
    try {
      const res = await authFetch('/api/training/exercises', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newExTitle.trim(),
          description: newExDesc.trim() || 'Custom instructor training exercise package.',
          scenarioId: newExScenarioId,
          domain: newExDomain,
          difficultyPreset: 'CONTESTED',
          expectedDurationMinutes: 25,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to register custom exercise');
      setShowNewExForm(false);
      setNewExTitle('');
      setNewExDesc('');
      await loadCatalog();
      setSelectedExerciseId(data.exercise.id);
      notify(`Registered exercise "${data.exercise.title}"`);
    } catch (err: any) {
      notify(err.message || 'Create exercise failed', 'err');
    }
  };

  const handleCompleteCurrentSession = async () => {
    try {
      await completeSimulation();
      notify(`Marked session ${activeSessionId} COMPLETED and persisted objective evaluations.`);
      await refreshSessions();
      await loadAssessment(activeSessionId || selectedSessionId);
      await loadHistory();
    } catch (err: any) {
      notify(err.message || 'Could not complete session', 'err');
    }
  };

  const handleSaveReflection = async (attemptId: string) => {
    try {
      const res = await authFetch(`/api/training/attempts/${encodeURIComponent(attemptId)}/reflection`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reflections: reflectionDrafts[attemptId] || {} }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to save reflection');
      notify('Participant reflection saved to database.');
      await loadAssessment(selectedSessionId);
    } catch (err: any) {
      notify(err.message || 'Save reflection failed', 'err');
    }
  };

  const handleSaveInstructorReview = async (attemptId: string) => {
    const draft = reviewDrafts[attemptId];
    if (!draft) return;
    try {
      const res = await authFetch(`/api/training/attempts/${encodeURIComponent(attemptId)}/review`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to submit instructor review');
      notify('Instructor readiness review saved.');
      await loadAssessment(selectedSessionId);
      await loadHistory();
    } catch (err: any) {
      notify(err.message || 'Review failed', 'err');
    }
  };

  const handleCompareAttempts = async () => {
    if (!compareA || !compareB) return;
    try {
      const res = await authFetch(
        `/api/training/history/compare?attemptA=${encodeURIComponent(compareA)}&attemptB=${encodeURIComponent(compareB)}`
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Attempt comparison failed');
      setCompareResult(data.comparison);
    } catch (err: any) {
      notify(err.message || 'Compare failed', 'err');
    }
  };

  const tabs: Array<{ id: TrainingHubTab; label: string; icon: any }> = [
    { id: 'PACKS', label: t('training.tabPacks'), icon: BookOpen },
    { id: 'CURRICULUM', label: t('training.tabCurriculum'), icon: Layers },
    { id: 'ASSESSMENT', label: t('training.tabAssessment'), icon: Award },
    { id: 'REVIEW', label: t('training.tabReview'), icon: ClipboardCheck },
    { id: 'HISTORY', label: t('training.tabHistory'), icon: History },
    { id: 'COMPARE', label: t('training.tabCompare'), icon: GitCompare },
    { id: 'ADAPTIVE', label: t('adaptive.tabLabel'), icon: Sliders },
  ];

  const allSessionIds = Array.from(
    new Set([
      ...(activeSessionId ? [activeSessionId] : []),
      ...availableSessions.map((s: any) => s.id),
      ...((historyData?.teamHistory || []).map((t: any) => t.sessionId) as string[]),
    ])
  );

  return (
    <div className="modal-backdrop" style={{ zIndex: 1250 }}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="training-hub-title"
        className="modal-box"
        style={{ width: '95vw', maxWidth: 1280, height: '90vh', display: 'flex', flexDirection: 'column' }}
      >
        {/* Header */}
        <div className="modal-header" style={{ padding: '10px 18px', borderBottom: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <GraduationCap size={20} color="var(--cyan-bright)" />
            <div>
              <h2 id="training-hub-title" className="modal-title" style={{ margin: 0 }}>
                {t('training.hubTitle')}
              </h2>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                {t('training.hubSubtitle')}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {isStaff && activeSessionId && (
              <button type="button" onClick={handleCompleteCurrentSession} className="btn btn--execute" style={{ fontSize: 11 }}>
                <CheckCircle2 size={12} aria-hidden="true" /> {t('header.completeExercise')} ({activeSessionId})
              </button>
            )}
            <button type="button" onClick={requestCloseHub} className="modal-close" aria-label={t('common.close')}>
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        </div>

        {confirmDiscardCloseOpen && (
          <div
            role="alertdialog"
            aria-labelledby="training-hub-unsaved-title"
            style={{
              margin: '10px 18px 0',
              padding: '10px 14px',
              background: 'rgba(245,158,11,0.14)',
              border: '1px solid var(--amber-bright)',
              borderRadius: 4,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <span id="training-hub-unsaved-title" style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--amber-bright)' }}>
              You have unsaved curriculum draft edits. Save draft first or confirm discarding edits to exit.
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" onClick={() => setConfirmDiscardCloseOpen(false)} className="btn btn--tactical" style={{ fontSize: 11 }}>
                Keep Editing
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmDiscardCloseOpen(false);
                  setHasUnsavedCurriculum(false);
                  closeTrainingHub();
                }}
                className="btn btn--pause"
                style={{ fontSize: 11 }}
              >
                Discard &amp; Close
              </button>
            </div>
          </div>
        )}

        {/* Navigation Tabs */}
        <div
          role="tablist"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 6,
            padding: '8px 18px',
            background: 'rgba(4,8,16,0.95)',
            borderBottom: '1px solid var(--border)',
          }}
        >
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(t.id)}
                className="btn"
                style={{
                  fontSize: 11,
                  padding: '6px 12px',
                  borderColor: active ? 'var(--cyan-bright)' : 'transparent',
                  background: active ? 'rgba(6,182,212,0.16)' : 'transparent',
                  color: active ? 'var(--cyan-bright)' : 'var(--text-muted)',
                  fontWeight: active ? 700 : 400,
                }}
              >
                <Icon size={13} /> {t.label}
              </button>
            );
          })}
        </div>

        {/* Status Toast / Feedback */}
        {statusBanner && (
          <div
            role={statusBanner.kind === 'err' ? 'alert' : 'status'}
            style={{
              padding: '7px 18px',
              background: statusBanner.kind === 'err' ? 'rgba(239,68,68,0.15)' : 'rgba(16,185,129,0.14)',
              borderBottom: `1px solid ${statusBanner.kind === 'err' ? 'var(--red)' : 'var(--green)'}`,
              color: statusBanner.kind === 'err' ? 'var(--red-bright)' : 'var(--green-bright)',
              fontFamily: 'var(--font-mono)',
              fontSize: 11,
              display: 'flex',
              justifyContent: 'space-between',
            }}
          >
            <span>{statusBanner.msg}</span>
            <button
              onClick={() => setStatusBanner(null)}
              style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', fontFamily: 'var(--font-mono)' }}
            >
              DISMISS
            </button>
          </div>
        )}

        {/* Modal Body */}
        <div className="modal-body" style={{ flex: 1, overflowY: 'auto', padding: 16 }}>
          {/* ════════ TAB 1: SCENARIO PACKS ════════ */}
          {activeTab === 'PACKS' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  <input
                    className="input"
                    placeholder="Search scenario packs..."
                    value={packSearch}
                    onChange={(e) => setPackSearch(e.target.value)}
                    style={{ width: 210 }}
                  />
                  <select className="role-select" value={packDomain} onChange={(e) => setPackDomain(e.target.value)}>
                    <option value="ALL">All Domains</option>
                    {DOMAINS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                  <select className="role-select" value={packDiff} onChange={(e) => setPackDiff(e.target.value)}>
                    <option value="ALL">All Difficulties</option>
                    <option value="BASELINE">BASELINE</option>
                    <option value="CONTESTED">CONTESTED</option>
                    <option value="DENIED">DENIED</option>
                  </select>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-primary)' }}>
                    <input type="checkbox" checked={packsOnly} onChange={(e) => setPacksOnly(e.target.checked)} />
                    PACKS ONLY
                  </label>
                </div>

                {isStaff && (
                  <button onClick={() => setShowNewExForm((v) => !v)} className="btn btn--tactical">
                    <Plus size={12} /> LINK CUSTOM EXERCISE
                  </button>
                )}
              </div>

              {isStaff && showNewExForm && (
                <form
                  onSubmit={handleCreateCustomExercise}
                  style={{
                    padding: 12,
                    background: 'rgba(6,182,212,0.08)',
                    border: '1px solid rgba(6,182,212,0.35)',
                    borderRadius: 'var(--radius)',
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr 1fr',
                    gap: 8,
                  }}
                >
                  <input className="input" placeholder="Exercise Title" value={newExTitle} onChange={(e) => setNewExTitle(e.target.value)} required />
                  <select className="role-select" value={newExScenarioId} onChange={(e) => setNewExScenarioId(e.target.value)}>
                    {availableScenarios.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <select className="role-select" value={newExDomain} onChange={(e) => setNewExDomain(e.target.value)}>
                    {DOMAINS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                  <input
                    className="input"
                    placeholder="Exercise description & training goals"
                    value={newExDesc}
                    onChange={(e) => setNewExDesc(e.target.value)}
                    style={{ gridColumn: 'span 2' }}
                  />
                  <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                    <button type="button" onClick={() => setShowNewExForm(false)} className="btn">
                      CANCEL
                    </button>
                    <button type="submit" className="btn btn--execute">
                      REGISTER
                    </button>
                  </div>
                </form>
              )}

              {loadingCatalog ? (
                <div style={{ padding: 20, fontFamily: 'var(--font-mono)', color: 'var(--cyan-bright)' }}>{t('common.loading')}</div>
              ) : (
                <div className="responsive-split">
                  {/* Pack List */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 540, overflowY: 'auto' }}>
                    {filteredExercises.map((ex) => {
                      const active = selectedExercise?.id === ex.id;
                      return (
                        <div
                          key={ex.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => {
                            setSelectedExerciseId(ex.id);
                            setPreviewResult(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSelectedExerciseId(ex.id);
                              setPreviewResult(null);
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
                            <span className="badge-cyan">{ex.packCode}</span>
                            <span className="badge-amber">{ex.difficultyPreset}</span>
                          </div>
                          <div style={{ fontWeight: 700, color: 'var(--text-bright)', fontSize: 13 }}>{ex.title}</div>
                          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginTop: 4 }}>
                            {ex.domain} • {ex.expectedDurationMinutes}m
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Selected Pack Inspector */}
                  {selectedExercise && (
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
                      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                            <span className="badge-cyan">{selectedExercise.packCode}</span>
                            <span className="badge-amber">{selectedExercise.difficultyPreset}</span>
                            <span className="badge-green">SCENARIO v{selectedExercise.scenarioVersion}</span>
                            {selectedExercise.translationMeta?.fallbackUsed && (
                              <span
                                className="badge-amber"
                                title={(selectedExercise.translationMeta.missingFields || []).join(', ')}
                              >
                                {t('meta.fallbackBadge')}
                              </span>
                            )}
                          </div>
                          <h3 style={{ fontFamily: 'var(--font-tactical)', fontSize: 18, color: 'var(--text-bright)' }}>
                            {selectedExercise.title}
                          </h3>
                          <p style={{ fontSize: 12, color: 'var(--text-primary)', marginTop: 4 }}>{selectedExercise.description}</p>
                        </div>

                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          <button
                            type="button"
                            onClick={() => openBriefing(selectedExercise.id, activeSessionId || undefined, activeRoom?.id)}
                            className="btn btn--tactical"
                          >
                            <FileCheck2 size={13} aria-hidden="true" /> {t('training.viewBriefingBtn')}
                          </button>
                          {isStaff && (
                            <button type="button" onClick={() => handleRunPreview(selectedExercise.id)} disabled={previewLoading} className="btn">
                              <FlaskConical size={13} aria-hidden="true" /> {previewLoading ? t('common.loading') : t('training.previewSandboxBtn')}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => launchScenarioInLobby(selectedExercise.scenarioId, { exerciseId: selectedExercise.id })}
                            className="btn btn--execute"
                          >
                            <Play size={13} aria-hidden="true" /> {t('training.launchLobbyBtn')}
                          </button>
                        </div>
                      </div>

                      {/* Preview Validation Panel */}
                      {previewResult && (
                        <div
                          style={{
                            padding: 10,
                            borderRadius: 4,
                            background: previewResult.valid ? 'rgba(16,185,129,0.08)' : 'rgba(239,68,68,0.1)',
                            border: `1px solid ${previewResult.valid ? 'var(--green)' : 'var(--red)'}`,
                            fontFamily: 'var(--font-mono)',
                            fontSize: 11,
                          }}
                        >
                          <div style={{ fontWeight: 700, color: previewResult.valid ? 'var(--green-bright)' : 'var(--red-bright)', marginBottom: 4 }}>
                            DISPOSABLE SANDBOX PREVIEW: {previewResult.valid ? 'VALID & PLAYABLE' : 'VALIDATION BLOCKED'} • ZERO DB WRITES ({String(previewResult.zeroProductionWrites)})
                          </div>
                          {previewResult.preview && (
                            <div style={{ color: 'var(--text-primary)' }}>
                              Executed {previewResult.preview.ticksExecuted} ticks cleanly ({previewResult.preview.entitiesCount} units, {previewResult.preview.triggeredInjects?.length || 0} scheduled injects triggered, {previewResult.preview.objectivesStatus?.length || 0} engine objectives monitored).
                            </div>
                          )}
                          {previewResult.warnings?.length > 0 && (
                            <div style={{ color: 'var(--amber-bright)', marginTop: 4 }}>
                              Warnings: {previewResult.warnings.map((w: any) => w.message).join(' | ')}
                            </div>
                          )}
                          {previewResult.errors?.length > 0 && (
                            <div style={{ color: 'var(--red-bright)', marginTop: 4 }}>
                              Errors: {previewResult.errors.map((e: any) => e.message).join(' | ')}
                            </div>
                          )}
                        </div>
                      )}

                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                        <div style={{ background: 'rgba(7,12,20,0.85)', padding: 10, borderRadius: 4, border: '1px solid var(--border)' }}>
                          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--cyan-bright)', fontWeight: 700, marginBottom: 4 }}>
                            INITIAL SITUATION &amp; COMMS POSTURE
                          </div>
                          <p style={{ fontSize: 12, color: 'var(--text-primary)', marginBottom: 6 }}>{selectedExercise.initialSituation}</p>
                          <p style={{ fontSize: 11, color: 'var(--amber-bright)', fontFamily: 'var(--font-mono)' }}>
                            COMMS: {selectedExercise.communicationConditions}
                          </p>
                        </div>

                        <div style={{ background: 'rgba(7,12,20,0.85)', padding: 10, borderRadius: 4, border: '1px solid var(--border)' }}>
                          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--green-bright)', fontWeight: 700, marginBottom: 4 }}>
                            ROLES, PREREQUISITES &amp; EXPECTED OUTCOMES
                          </div>
                          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginBottom: 4 }}>
                            ROLES: {(selectedExercise.intendedRoles || []).join(', ')}
                          </div>
                          <ul style={{ paddingLeft: 16, fontSize: 11, color: 'var(--text-primary)' }}>
                            {(selectedExercise.expectedLearningOutcomes || []).map((o: string, idx: number) => (
                              <li key={idx}>{o}</li>
                            ))}
                          </ul>
                        </div>
                      </div>

                      {/* Measurable Learning Objectives */}
                      <div style={{ background: 'rgba(7,12,20,0.85)', padding: 10, borderRadius: 4, border: '1px solid var(--border)' }}>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--cyan-bright)', fontWeight: 700, marginBottom: 6 }}>
                          OBSERVABLE LEARNING OBJECTIVES &amp; RUBRIC THRESHOLDS ({(selectedExercise.learningObjectives || []).length})
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 8 }}>
                          {(selectedExercise.learningObjectives || []).map((lo: any) => (
                            <div key={lo.id} style={{ padding: 8, background: 'rgba(13,24,40,0.9)', border: '1px solid var(--border)', borderRadius: 4 }}>
                              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-bright)', fontWeight: 700 }}>
                                {lo.code}: {lo.title}
                              </div>
                              <div style={{ fontSize: 11, color: 'var(--text-primary)', marginTop: 2 }}>{lo.description}</div>
                              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--amber-bright)', marginTop: 4 }}>
                                Metric: {lo.metric} {lo.operator} {lo.threshold} (Weight {Math.round((lo.weight || 0.25) * 100)}%)
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      {isStaff && selectedExercise.instructorGuidance && (
                        <div style={{ background: 'rgba(245,158,11,0.08)', padding: 10, borderRadius: 4, border: '1px solid rgba(245,158,11,0.35)' }}>
                          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--amber-bright)', fontWeight: 700, marginBottom: 4 }}>
                            INSTRUCTOR GUIDANCE &amp; DEBRIEFING QUESTIONS (STAFF ONLY)
                          </div>
                          <p style={{ fontSize: 12, color: 'var(--text-bright)', marginBottom: 6 }}>{selectedExercise.instructorGuidance}</p>
                          <ul style={{ paddingLeft: 16, fontSize: 11, color: 'var(--text-primary)' }}>
                            {(selectedExercise.debriefingQuestions || []).map((q: string, idx: number) => (
                              <li key={idx}>{q}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ════════ TAB 2: INSTRUCTOR CURRICULUM BUILDER ════════ */}
          {activeTab === 'CURRICULUM' && (
            <CurriculumBuilderTab
              exercises={exercises}
              curriculums={curriculums}
              isStaff={isStaff}
              authFetch={authFetch}
              onRefresh={loadCatalog}
              onLaunchExercise={launchScenarioInLobby}
              onOpenBriefing={(targetId) => openBriefing(targetId, activeSessionId || undefined, activeRoom?.id)}
              onNotify={notify}
              onDirtyChange={setHasUnsavedCurriculum}
            />
          )}

          {/* ════════ TAB 3: POST-EXERCISE ASSESSMENT ════════ */}
          {activeTab === 'ASSESSMENT' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>SESSION:</span>
                  <select
                    className="role-select"
                    value={selectedSessionId}
                    onChange={(e) => setSelectedSessionId(e.target.value)}
                  >
                    {allSessionIds.map((sid) => (
                      <option key={sid} value={sid}>
                        {sid}
                      </option>
                    ))}
                  </select>
                  <button onClick={() => loadAssessment(selectedSessionId)} className="btn">
                    REFRESH
                  </button>
                </div>

                {assessment?.aarReportId && (
                  <button onClick={openAAR} className="btn btn--aar">
                    <ExternalLink size={12} /> OPEN LINKED AAR ({assessment.aarReportId})
                  </button>
                )}
              </div>

              {assessmentLoading && (
                <div style={{ padding: 20, fontFamily: 'var(--font-mono)', color: 'var(--cyan-bright)' }}>
                  EVALUATING OBSERVABLE SIMULATION EVIDENCE...
                </div>
              )}

              {!assessmentLoading && assessment && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ padding: 12, background: 'rgba(11,19,34,0.9)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 }}>
                    <div>
                      <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 16, color: 'var(--text-bright)' }}>
                        {assessment.scenarioTitle} (Scenario v{assessment.scenarioVersion})
                      </div>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                        SESSION: {assessment.sessionId} • AAR: {assessment.aarReportId || 'N/A'} • COMPOSITE SCORE: {assessment.aarSummary?.scores?.composite ?? 0}/100
                      </div>
                    </div>
                    {assessment.aarSummary?.messageTelemetry && (
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--cyan-bright)' }}>
                        SENT: {assessment.aarSummary.messageTelemetry.sent} • DELIVERED: {assessment.aarSummary.messageTelemetry.delivered} • DROPPED: {assessment.aarSummary.messageTelemetry.dropped}
                      </div>
                    )}
                  </div>

                  {assessment.attempts.length === 0 ? (
                    <div style={{ padding: 16, background: 'rgba(13,24,40,0.85)', border: '1px solid var(--border)', borderRadius: 4, fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>
                      No recorded participant attempts visible for this session. Join and complete an exercise session to generate objective assessments.
                    </div>
                  ) : (
                    assessment.attempts.map((att: any) => (
                      <div
                        key={att.id}
                        style={{
                          padding: 14,
                          background: 'rgba(11,19,34,0.9)',
                          border: '1px solid var(--border-bright)',
                          borderRadius: 'var(--radius)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 10,
                        }}
                      >
                        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                          <div>
                            <span style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-bright)' }}>
                              {att.displayName} ({att.role})
                            </span>
                            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginLeft: 8 }}>
                              Attempt #{att.attemptNumber} • Objectives Met: {att.objectivesMetCount}/{att.objectivesTotalCount}
                            </span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                        Score: {att.overallScore !== null ? `${formatNum(att.overallScore, 0)}%` : 'INSUFFICIENT EVIDENCE'}
                      </span>
                            <span className="badge-cyan">
                              SCORE: {att.overallScore !== null ? `${att.overallScore}%` : 'INSUFFICIENT EVIDENCE'}
                            </span>
                            {att.instructorReview ? (
                              <span className="badge-green">{att.instructorReview.readinessStatus}</span>
                            ) : (
                              <span className="badge-amber">PENDING INSTRUCTOR REVIEW</span>
                            )}
                          </div>
                        </div>

                        {/* Observable Objective Breakdown */}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 8 }}>
                          {(att.objectiveEvaluations || []).map((oe: any) => (
                            <div
                              key={oe.id}
                              style={{
                                padding: 8,
                                background: 'rgba(7,12,20,0.9)',
                                border: '1px solid var(--border)',
                                borderRadius: 4,
                              }}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-bright)', fontWeight: 700 }}>
                                  {oe.objectiveCode} — {oe.objectiveTitle}
                                </span>
                                <span className={STATUS_BADGE[oe.status] || 'badge-cyan'}>{oe.status}</span>
                              </div>
                              <div style={{ fontSize: 11, color: 'var(--text-primary)', marginBottom: 4 }}>{oe.feedbackText}</div>
                              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                                Measured: {oe.measuredValue ?? 'N/A'} | Target: {oe.thresholdValue} | Score: {oe.scorePct !== null ? `${oe.scorePct}%` : 'N/A'}
                              </div>
                              {(oe.evidence || []).slice(0, 2).map((ev: any, idx: number) => (
                                <div key={idx} style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--cyan-bright)', marginTop: 2 }}>
                                  [T+{ev.tick}] {ev.summary}
                                </div>
                              ))}
                            </div>
                          ))}
                        </div>

                        {/* Evidence-derived Recommendations */}
                        {att.recommendations && att.recommendations.length > 0 && (
                          <div style={{ padding: 8, background: 'rgba(6,182,212,0.06)', border: '1px solid rgba(6,182,212,0.25)', borderRadius: 4 }}>
                            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--cyan-bright)', fontWeight: 700, marginBottom: 3 }}>
                              RECOMMENDED NEXT PRACTICE AREAS
                            </div>
                            <ul style={{ paddingLeft: 16, fontSize: 11, color: 'var(--text-primary)' }}>
                              {att.recommendations.map((rec: string, idx: number) => (
                                <li key={idx}>{rec}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {/* Instructor Review Box (read-only view here) */}
                        {att.instructorReview && (
                          <div style={{ padding: 8, background: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.35)', borderRadius: 4 }}>
                            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--green-bright)', fontWeight: 700 }}>
                              INSTRUCTOR SIGN-OFF ({att.instructorReview.reviewedByName}): {att.instructorReview.readinessStatus}
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--text-bright)', marginTop: 2 }}>{att.instructorReview.feedback}</div>
                          </div>
                        )}

                        {/* Participant Reflection Submission (own attempt only) */}
                        {(att.userId === currentUser?.id || Object.keys(att.participantReflections || {}).length > 0) && (
                          <div style={{ padding: 10, background: 'rgba(7,12,20,0.85)', border: '1px solid var(--border)', borderRadius: 4 }}>
                            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--amber-bright)', fontWeight: 700, marginBottom: 6 }}>
                              PARTICIPANT SELF-REFLECTION QUESTIONS
                            </div>
                            {(assessment.reflectionQuestions?.length > 0
                              ? assessment.reflectionQuestions
                              : ['Which information source uncertainty most impacted your course of action?']
                            ).map((q: string, idx: number) => {
                              const key = `q-${idx + 1}`;
                              const val = reflectionDrafts[att.id]?.[key] ?? att.participantReflections?.[key] ?? '';
                              return (
                                <div key={key} style={{ marginBottom: 6 }}>
                                  <div style={{ fontSize: 11, color: 'var(--text-primary)', marginBottom: 2 }}>{idx + 1}. {q}</div>
                                  <textarea
                                    className="input w-full"
                                    rows={2}
                                    disabled={att.userId !== currentUser?.id}
                                    value={val}
                                    onChange={(e) =>
                                      setReflectionDrafts((prev) => ({
                                        ...prev,
                                        [att.id]: { ...(prev[att.id] || {}), [key]: e.target.value },
                                      }))
                                    }
                                  />
                                </div>
                              );
                            })}
                            {att.userId === currentUser?.id && (
                              <button onClick={() => handleSaveReflection(att.id)} className="btn btn--tactical" style={{ marginTop: 4 }}>
                                SAVE REFLECTION
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}

          {/* ════════ TAB 4: INSTRUCTOR REVIEW ════════ */}
          {activeTab === 'REVIEW' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>SESSION:</span>
                <select className="role-select" value={selectedSessionId} onChange={(e) => setSelectedSessionId(e.target.value)}>
                  {allSessionIds.map((sid) => (
                    <option key={sid} value={sid}>
                      {sid}
                    </option>
                  ))}
                </select>
                <button onClick={() => loadAssessment(selectedSessionId)} className="btn">
                  LOAD ATTEMPTS
                </button>
              </div>

              {!isStaff ? (
                <div style={{ padding: 14, background: 'rgba(245,158,11,0.1)', border: '1px solid var(--amber)', borderRadius: 4, color: 'var(--amber-bright)', fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                  <AlertTriangle size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                  INSTRUCTOR / DIRECTING STAFF AUTHORIZATION REQUIRED TO ISSUE READINESS SIGN-OFF. Switch to an Instructor or Admin account to evaluate trainee attempts.
                </div>
              ) : (
                assessment && (
                  <>
                    {assessment.debriefingQuestions?.length > 0 && (
                      <div style={{ padding: 10, background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.35)', borderRadius: 4 }}>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--amber-bright)', fontWeight: 700, marginBottom: 4 }}>
                          INSTRUCTOR FACILITATED DEBRIEFING PROMPTS
                        </div>
                        <ul style={{ paddingLeft: 16, fontSize: 12, color: 'var(--text-bright)' }}>
                          {assessment.debriefingQuestions.map((q: string, idx: number) => (
                            <li key={idx}>{q}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {assessment.attempts.map((att: any) => {
                      const draft = reviewDrafts[att.id] || { feedback: '', readinessStatus: 'QUALIFIED' };
                      return (
                        <div key={att.id} style={{ padding: 12, background: 'rgba(11,19,34,0.9)', border: '1px solid var(--border)', borderRadius: 4, display: 'flex', flexDirection: 'column', gap: 8 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ fontWeight: 700, color: 'var(--text-bright)' }}>
                              {att.displayName} — {att.role} (Score: {att.overallScore ?? 'N/A'}%, Met {att.objectivesMetCount}/{att.objectivesTotalCount})
                            </span>
                            <select
                              className="role-select"
                              value={draft.readinessStatus}
                              onChange={(e) =>
                                setReviewDrafts((prev) => ({
                                  ...prev,
                                  [att.id]: { ...draft, readinessStatus: e.target.value },
                                }))
                              }
                            >
                              <option value="QUALIFIED">QUALIFIED</option>
                              <option value="QUALIFIED_WITH_NOTES">QUALIFIED_WITH_NOTES</option>
                              <option value="REMEDIATION_REQUIRED">REMEDIATION_REQUIRED</option>
                            </select>
                          </div>
                          <textarea
                            className="input w-full"
                            rows={2}
                            placeholder="Write instructor feedback grounded in objective evidence..."
                            value={draft.feedback}
                            onChange={(e) =>
                              setReviewDrafts((prev) => ({
                                ...prev,
                                [att.id]: { ...draft, feedback: e.target.value },
                              }))
                            }
                          />
                          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                            <button onClick={() => handleSaveInstructorReview(att.id)} className="btn btn--execute">
                              SAVE INSTRUCTOR REVIEW
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </>
                )
              )}
            </div>
          )}

          {/* ════════ TAB 5: PERSISTENT TRAINING HISTORY ════════ */}
          {activeTab === 'HISTORY' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {historyLoading ? (
                <div style={{ padding: 20, fontFamily: 'var(--font-mono)', color: 'var(--cyan-bright)' }}>LOADING TRAINING RECORD...</div>
              ) : (
                historyData && (
                  <>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
                      <div style={{ padding: 12, background: 'rgba(11,19,34,0.9)', border: '1px solid var(--border)', borderRadius: 4 }}>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>COMPLETED SCENARIOS</div>
                        <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 24, color: 'var(--green-bright)', fontWeight: 700 }}>
                          {historyData.completedExercisesCount}
                        </div>
                      </div>
                      <div style={{ padding: 12, background: 'rgba(11,19,34,0.9)', border: '1px solid var(--border)', borderRadius: 4 }}>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>TOTAL ATTEMPTS RECORDED</div>
                        <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 24, color: 'var(--cyan-bright)', fontWeight: 700 }}>
                          {historyData.totalAttemptsCount}
                        </div>
                      </div>
                      <div style={{ padding: 12, background: 'rgba(11,19,34,0.9)', border: '1px solid var(--border)', borderRadius: 4 }}>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>TEAM SESSIONS</div>
                        <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 24, color: 'var(--amber-bright)', fontWeight: 700 }}>
                          {(historyData.teamHistory || []).length}
                        </div>
                      </div>
                    </div>

                    {/* Curriculum Progress */}
                    <div style={{ padding: 12, background: 'rgba(11,19,34,0.9)', border: '1px solid var(--border)', borderRadius: 4 }}>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--cyan-bright)', fontWeight: 700, marginBottom: 8 }}>
                        CURRICULUM PROGRESSION
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10 }}>
                        {(historyData.curriculumProgress || []).map((cp: any) => (
                          <div key={cp.curriculumId} style={{ padding: 8, background: 'rgba(7,12,20,0.85)', border: '1px solid var(--border)', borderRadius: 4 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-bright)' }}>
                              <span>{cp.title}</span>
                              <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--green-bright)' }}>{cp.completionPct}%</span>
                            </div>
                            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>
                              {cp.completedCount} / {cp.totalExercises} Exercises Passed
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Objective Mastery */}
                    {historyData.objectiveProgress?.length > 0 && (
                      <div style={{ padding: 12, background: 'rgba(11,19,34,0.9)', border: '1px solid var(--border)', borderRadius: 4 }}>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--green-bright)', fontWeight: 700, marginBottom: 8 }}>
                          OBJECTIVE CATEGORY MASTERY
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                          {historyData.objectiveProgress.map((op: any) => (
                            <div key={op.category} style={{ padding: '6px 10px', background: 'rgba(7,12,20,0.85)', border: '1px solid var(--border)', borderRadius: 4, fontFamily: 'var(--font-mono)', fontSize: 10 }}>
                              <div style={{ color: 'var(--text-bright)' }}>{op.category}</div>
                              <div style={{ color: 'var(--cyan-bright)' }}>
                                {op.achievedCount}/{op.attemptsCount} Achieved • Avg: {op.avgScorePct !== null ? `${op.avgScorePct}%` : 'N/A'}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Recorded Attempts Table */}
                    <div style={{ padding: 12, background: 'rgba(11,19,34,0.9)', border: '1px solid var(--border)', borderRadius: 4 }}>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--amber-bright)', fontWeight: 700, marginBottom: 8 }}>
                        COMPLETED ATTEMPTS &amp; AAR REFERENCES
                      </div>
                      {(historyData.attempts || []).length === 0 ? (
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>
                          No training attempts completed yet. Run and complete an exercise session to build longitudinal history.
                        </div>
                      ) : (
                        <div style={{ overflowX: 'auto' }}>
                          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11, fontFamily: 'var(--font-mono)' }}>
                            <thead>
                              <tr style={{ color: 'var(--text-muted)', textAlign: 'left', borderBottom: '1px solid var(--border)' }}>
                                <th style={{ padding: 6 }}>Session</th>
                                <th style={{ padding: 6 }}>Scenario (Ver)</th>
                                <th style={{ padding: 6 }}>Participant / Role</th>
                                <th style={{ padding: 6 }}>Score</th>
                                <th style={{ padding: 6 }}>Objectives</th>
                                <th style={{ padding: 6 }}>Actions</th>
                              </tr>
                            </thead>
                            <tbody>
                              {historyData.attempts.map((a: any) => (
                                <tr key={a.id} style={{ borderBottom: '1px solid rgba(30,49,82,0.4)' }}>
                                  <td style={{ padding: 6, color: 'var(--cyan-bright)' }}>{a.sessionId}</td>
                                  <td style={{ padding: 6, color: 'var(--text-bright)' }}>
                                    {a.scenarioTitle} (v{a.scenarioVersion})
                                  </td>
                                  <td style={{ padding: 6 }}>
                                    {a.userName} ({a.role})
                                  </td>
                                  <td style={{ padding: 6, color: 'var(--green-bright)' }}>
                                    {a.overallScore !== null ? `${a.overallScore}%` : 'N/A'}
                                  </td>
                                  <td style={{ padding: 6 }}>
                                    {a.objectivesMetCount}/{a.objectivesTotalCount}
                                  </td>
                                  <td style={{ padding: 6, display: 'flex', gap: 4 }}>
                                    <button
                                      className="btn"
                                      style={{ fontSize: 11, padding: '2px 6px' }}
                                      onClick={() => {
                                        setSelectedSessionId(a.sessionId);
                                        setActiveTab('ASSESSMENT');
                                      }}
                                    >
                                      ASSESSMENT
                                    </button>
                                    <button
                                      className="btn"
                                      style={{ fontSize: 11, padding: '2px 6px' }}
                                      onClick={() => {
                                        setCompareA(a.id);
                                        setActiveTab('COMPARE');
                                      }}
                                    >
                                      SET A
                                    </button>
                                    <button
                                      className="btn"
                                      style={{ fontSize: 11, padding: '2px 6px' }}
                                      onClick={() => {
                                        setCompareB(a.id);
                                        setActiveTab('COMPARE');
                                      }}
                                    >
                                      SET B
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </>
                )
              )}
            </div>
          )}

          {/* ════════ TAB 6: VERSION-AWARE ATTEMPT COMPARISON ════════ */}
          {activeTab === 'COMPARE' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <select className="role-select" value={compareA} onChange={(e) => setCompareA(e.target.value)} style={{ minWidth: 260 }}>
                  <option value="">Select Baseline Attempt (A)...</option>
                  {(historyData?.attempts || []).map((a: any) => (
                    <option key={a.id} value={a.id}>
                      {a.sessionId} • {a.scenarioTitle} v{a.scenarioVersion} • {a.role} ({a.overallScore ?? 'N/A'}%)
                    </option>
                  ))}
                </select>
                <select className="role-select" value={compareB} onChange={(e) => setCompareB(e.target.value)} style={{ minWidth: 260 }}>
                  <option value="">Select Subsequent Attempt (B)...</option>
                  {(historyData?.attempts || []).map((a: any) => (
                    <option key={a.id} value={a.id}>
                      {a.sessionId} • {a.scenarioTitle} v{a.scenarioVersion} • {a.role} ({a.overallScore ?? 'N/A'}%)
                    </option>
                  ))}
                </select>
                <button onClick={handleCompareAttempts} disabled={!compareA || !compareB} className="btn btn--execute">
                  <GitCompare size={13} /> COMPARE ATTEMPTS
                </button>
              </div>

              {compareResult && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div
                    style={{
                      padding: 12,
                      borderRadius: 4,
                      background: compareResult.compatibleForDirectComparison
                        ? 'rgba(16,185,129,0.1)'
                        : 'rgba(245,158,11,0.12)',
                      border: `1px solid ${compareResult.compatibleForDirectComparison ? 'var(--green)' : 'var(--amber)'}`,
                      color: compareResult.compatibleForDirectComparison ? 'var(--green-bright)' : 'var(--amber-bright)',
                      fontFamily: 'var(--font-mono)',
                      fontSize: 11,
                    }}
                  >
                    {compareResult.compatibleForDirectComparison
                      ? 'DIRECT COMPARISON VALID: Identical scenario version and configuration hash.'
                      : compareResult.compatibilityWarning}
                    {compareResult.differences?.length > 0 && (
                      <ul style={{ paddingLeft: 18, marginTop: 4 }}>
                        {compareResult.differences.map((d: string, idx: number) => (
                          <li key={idx}>{d}</li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    {[compareResult.attemptA, compareResult.attemptB].map((att: any, idx: number) => (
                      <div key={att.id} style={{ padding: 12, background: 'rgba(11,19,34,0.9)', border: '1px solid var(--border)', borderRadius: 4 }}>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--cyan-bright)', marginBottom: 4 }}>
                          ATTEMPT {idx === 0 ? 'A (BASELINE)' : 'B (COMPARED)'} — {att.sessionId}
                        </div>
                        <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-bright)' }}>Role: {att.role}</div>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-primary)', marginTop: 4 }}>
                          Scenario Version: v{att.scenarioVersion} • Config Hash: {att.scenarioConfigHash}
                        </div>
                        <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 22, color: 'var(--green-bright)', marginTop: 6 }}>
                          Score: {att.overallScore !== null ? `${att.overallScore}%` : 'N/A'} ({att.objectivesMetCount}/{att.objectivesTotalCount} objectives)
                        </div>
                      </div>
                    ))}
                  </div>

                  {compareResult.scoreDelta !== null && (
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text-bright)', padding: 10, background: 'rgba(7,12,20,0.85)', borderRadius: 4, border: '1px solid var(--border)' }}>
                      SCORE DELTA (B − A):{' '}
                      <span style={{ color: compareResult.scoreDelta >= 0 ? 'var(--green-bright)' : 'var(--red-bright)', fontWeight: 700 }}>
                        {compareResult.scoreDelta >= 0 ? `+${compareResult.scoreDelta}` : compareResult.scoreDelta} pts
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ════════ TAB 7: ADAPTIVE SIMULATION ENGINE & PERSONALIZED FEEDBACK ════════ */}
          {activeTab === 'ADAPTIVE' && (
            <AdaptiveEngineTab
              selectedSessionId={selectedSessionId}
              onSelectSession={setSelectedSessionId}
              allSessionIds={allSessionIds}
              onNotify={notify}
              onOpenBriefing={(targetId) => openBriefing(targetId, selectedSessionId)}
            />
          )}
        </div>
      </div>
    </div>
  );
};
