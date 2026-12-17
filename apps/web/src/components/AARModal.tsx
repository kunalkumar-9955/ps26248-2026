import React, { useState, useEffect } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { useLocale } from '../context/LocaleContext.js';
import {
  Award, X, Shield, Download, Printer, FileSpreadsheet, RotateCcw,
  User, Users, Clock, Radio, Eye, Activity, CheckCircle, AlertTriangle,
  MessageSquare, Plus, FileText, ChevronRight, GraduationCap, Sliders
} from 'lucide-react';

const ScoreRow: React.FC<{ label: string; value: any; color?: string }> = ({ label, value, color = 'var(--cyan-bright)' }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: 'var(--font-mono)', fontSize: 11, marginBottom: 4 }}>
    <span style={{ color: 'var(--text-muted)' }}>{label}:</span>
    <span style={{ color, fontWeight: 700 }}>{value}</span>
  </div>
);

type TabType =
  | 'OVERVIEW'
  | 'INDIVIDUAL'
  | 'PROCESS_OUTCOME'
  | 'TEAM'
  | 'TIMELINE'
  | 'COMMS'
  | 'SA_PROBES'
  | 'DIAGNOSIS'
  | 'ANNOTATIONS'
  | 'ADAPTIVE'
  | 'EXPORT';

export const AARModal: React.FC = () => {
  const { isAAROpen, closeAAR, aarReport, startReplay, seekReplay, currentUser, authFetch, openTrainingHub } = useSimulation();
  const { t } = useLocale();
  const [activeTab, setActiveTab] = useState<TabType>('OVERVIEW');
  const [selectedDecisionId, setSelectedDecisionId] = useState<string | null>(null);
  const [decisionReconstruction, setDecisionReconstruction] = useState<any | null>(null);
  const [isLoadingDecision, setIsLoadingDecision] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  // Annotations state
  const [annotations, setAnnotations] = useState<any[]>([]);
  const [newAnnotationContent, setNewAnnotationContent] = useState('');
  const [newAnnotationRec, setNewAnnotationRec] = useState('');
  const [newAnnotationTarget, setNewAnnotationTarget] = useState<'SESSION' | 'PARTICIPANT' | 'DECISION'>('SESSION');
  const [isSubmittingAnnotation, setIsSubmittingAnnotation] = useState(false);

  useEffect(() => {
    if (aarReport?.annotations) {
      setAnnotations(aarReport.annotations);
    }
  }, [aarReport]);

  // Load decision reconstruction when a decision is selected
  useEffect(() => {
    if (!selectedDecisionId || !aarReport?.sessionId) {
      setDecisionReconstruction(null);
      return;
    }
    setIsLoadingDecision(true);
    authFetch(`/api/aar/${aarReport.sessionId}/decision/${selectedDecisionId}`)
      .then(res => res.json())
      .then(data => {
        if (data.reconstruction) {
          setDecisionReconstruction(data.reconstruction);
        }
      })
      .catch(err => console.error('Failed to load decision reconstruction:', err))
      .finally(() => setIsLoadingDecision(false));
  }, [selectedDecisionId, aarReport?.sessionId]);

  useEffect(() => {
    if (!isAAROpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAAR();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isAAROpen, closeAAR]);

  if (!isAAROpen || !aarReport) return null;

  const { scores, messageTelemetry, decisions, diagnoses, dsscAssessment, individualMetrics, processOutcomeEvaluation, situationAwareness, teamPerformance, communicationReview, decisionTimeline } = aarReport;

  const isInstructor = currentUser?.systemRole === 'INSTRUCTOR' || currentUser?.defaultRole === 'WHITE_CELL_DIRECTOR';

  const handleDownload = async () => {
    setExportError(null);
    try {
      const res = await authFetch(`/api/aar/${aarReport.sessionId}/json`);
      if (!res.ok) throw new Error('JSON export rejected');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.setAttribute('href', url);
      a.setAttribute('download', `DSSC_AAR_${aarReport.sessionId}.json`);
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setExportError(t('aar.exportFailed'));
    }
  };

  const handleDownloadCSV = async () => {
    setExportError(null);
    try {
      const res = await authFetch(`/api/aar/${aarReport.sessionId}/csv`);
      if (!res.ok) throw new Error('CSV export rejected');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.setAttribute('href', url);
      a.setAttribute('download', `DSSC_AAR_${aarReport.sessionId}.csv`);
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setExportError(t('aar.exportFailed'));
    }
  };

  const handlePrint = async () => {
    setExportError(null);
    try {
      const res = await authFetch(`/api/aar/${aarReport.sessionId}/print`);
      if (!res.ok) throw new Error('Print export rejected');
      const html = await res.text();
      const win = window.open('', '_blank');
      if (win) {
        win.document.open();
        win.document.write(html);
        win.document.close();
      }
    } catch (err) {
      setExportError(t('aar.exportFailed'));
    }
  };

  const handleJumpToReplay = async (tick: number) => {
    closeAAR();
    await startReplay(aarReport.sessionId);
    await seekReplay(tick);
  };

  const handleAddAnnotation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAnnotationContent.trim() || !aarReport?.sessionId) return;
    setIsSubmittingAnnotation(true);
    try {
      const res = await authFetch(`/api/aar/${aarReport.sessionId}/annotations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetType: newAnnotationTarget,
          content: newAnnotationContent,
          recommendation: newAnnotationRec || undefined,
        }),
      });
      const data = await res.json();
      if (data.annotation) {
        setAnnotations(prev => [...prev, data.annotation]);
        setNewAnnotationContent('');
        setNewAnnotationRec('');
      }
    } catch (err) {
      console.error('Failed to add annotation:', err);
    } finally {
      setIsSubmittingAnnotation(false);
    }
  };

  const composite = scores?.composite ?? 0;
  const scoreColor = composite >= 85 ? 'var(--green-bright)' : composite >= 70 ? 'var(--amber-bright)' : 'var(--red-bright)';
  const gradeText = composite >= 85 ? 'QUALIFIED WITH DISTINCTION' : composite >= 70 ? 'QUALIFIED' : 'REMEDIATION REQUIRED';

  const navItems: Array<{ id: TabType; label: string; icon: any }> = [
    { id: 'OVERVIEW', label: 'Overview', icon: Award },
    { id: 'INDIVIDUAL', label: 'Individual Performance', icon: User },
    { id: 'PROCESS_OUTCOME', label: 'Process vs Outcome', icon: Activity },
    { id: 'TEAM', label: 'Team Performance', icon: Users },
    { id: 'TIMELINE', label: 'Decision Timeline', icon: Clock },
    { id: 'COMMS', label: 'Comms Review', icon: Radio },
    { id: 'SA_PROBES', label: 'Situation Awareness', icon: Eye },
    { id: 'DIAGNOSIS', label: 'Diagnosis Review', icon: AlertTriangle },
    { id: 'ANNOTATIONS', label: 'Annotations', icon: MessageSquare },
    { id: 'ADAPTIVE', label: t('adaptive.aarAdaptiveTab'), icon: Sliders },
    { id: 'EXPORT', label: 'Export Dossier', icon: FileSpreadsheet },
  ];

  return (
    <div className="modal-backdrop" style={{ zIndex: 1200 }}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="aar-modal-title"
        className="modal-box"
        style={{ width: '95vw', maxWidth: 1250, height: '90vh', display: 'flex', flexDirection: 'column' }}
      >
        {/* Header */}
        <div className="modal-header" style={{ padding: '10px 18px', background: 'rgba(5, 10, 20, 0.95)', borderBottom: '1px solid var(--border)', flexWrap: 'wrap', gap: 8 }}>
          <div className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Award size={20} color="var(--cyan-bright)" aria-hidden="true" />
            <h2 id="aar-modal-title" style={{ fontFamily: 'var(--font-tactical)', fontSize: 16, letterSpacing: '0.05em', margin: 0 }}>
              {t('aar.title')}
            </h2>
            <span style={{
              fontFamily: 'var(--font-mono)', fontSize: 10, fontWeight: 700,
              background: 'rgba(6,182,212,0.15)', border: '1px solid rgba(6,182,212,0.4)',
              color: 'var(--cyan-bright)', padding: '2px 8px', borderRadius: 3, letterSpacing: '0.1em',
            }}>
              {t('aar.classificationBadge')}
            </span>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => {
                closeAAR();
                openTrainingHub('ASSESSMENT');
              }}
              className="btn btn--tactical"
              title={t('aar.trainingAssessmentBtn')}
              style={{ fontSize: 11 }}
            >
              <GraduationCap size={12} aria-hidden="true" /> {t('aar.trainingAssessmentBtn')}
            </button>
            <button
              type="button"
              onClick={() => handleJumpToReplay(0)}
              className="btn"
              title={t('aar.replayBtn')}
              style={{ background: 'rgba(245,158,11,0.15)', borderColor: 'rgba(245,158,11,0.5)', color: 'var(--amber-bright)', fontSize: 11 }}
            >
              <RotateCcw size={12} aria-hidden="true" /> {t('aar.replayBtn')}
            </button>
            <button type="button" onClick={handleDownload} className="btn" title={t('aar.jsonBtn')} style={{ fontSize: 11 }}><Download size={12} aria-hidden="true" /> {t('aar.jsonBtn')}</button>
            <button type="button" onClick={handleDownloadCSV} className="btn" title={t('aar.csvBtn')} style={{ fontSize: 11 }}><FileSpreadsheet size={12} aria-hidden="true" /> {t('aar.csvBtn')}</button>
            <button type="button" onClick={handlePrint} className="btn" title={t('aar.printBtn')} style={{ fontSize: 11 }}><Printer size={12} aria-hidden="true" /> {t('aar.printBtn')}</button>
            <button type="button" onClick={closeAAR} className="modal-close" aria-label={t('common.close')}><X size={18} aria-hidden="true" /></button>
          </div>
        </div>

        {exportError && (
          <div role="alert" style={{ padding: '6px 18px', background: 'rgba(239,68,68,0.16)', borderBottom: '1px solid var(--red)', color: 'var(--red-bright)', fontFamily: 'var(--font-mono)', fontSize: 11 }}>
            {exportError}
          </div>
        )}

        {/* Sub-header meta */}
        <div style={{
          padding: '6px 18px', background: 'rgba(7,12,20,0.85)',
          borderBottom: '1px solid var(--border)',
          fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)',
          display: 'flex', justifyContent: 'space-between',
        }}>
          <div>
            SESSION: <span style={{ color: 'var(--text-bright)' }}>{aarReport.sessionId}</span> &nbsp;•&nbsp;
            SCENARIO: <span style={{ color: 'var(--cyan)' }}>{aarReport.scenarioTitle}</span> &nbsp;•&nbsp;
            TICKS: {aarReport.ticksCompleted} / {aarReport.maxTicks}
          </div>
          <div>
            SCHEMA: <span style={{ color: 'var(--amber-bright)' }}>{aarReport.schemaVersion || 'ps26248-aar-v2.0'}</span> &nbsp;•&nbsp;
            EVALUATOR: <span style={{ color: 'var(--green-bright)' }}>{aarReport.evaluatorName || aarReport.evaluatingAuthority || 'DSSC Directing Staff'}</span>
          </div>
        </div>

        {/* 10-Tab Navigation Bar */}
        <div role="tablist" aria-label={t('aar.title')} style={{
          display: 'flex', gap: 4, background: 'rgba(4, 8, 16, 0.95)',
          padding: '6px 18px', borderBottom: '1px solid var(--border)', overflowX: 'auto',
        }}>
          {navItems.map(item => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 6,
                  padding: '6px 12px', fontSize: 11, fontFamily: 'var(--font-mono)',
                  background: isActive ? 'rgba(6,182,212,0.18)' : 'transparent',
                  border: isActive ? '1px solid var(--cyan-bright)' : '1px solid transparent',
                  borderRadius: 4, color: isActive ? 'var(--cyan-bright)' : 'var(--text-muted)',
                  cursor: 'pointer', whiteSpace: 'nowrap', transition: 'all 0.15s ease',
                  fontWeight: isActive ? 700 : 400,
                }}
              >
                <Icon size={13} />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Modal Main Content Area */}
        <div className="modal-body" style={{ flex: 1, overflowY: 'auto', padding: 18, background: 'rgba(8, 14, 26, 0.98)' }}>

          {/* TAB 1: OVERVIEW */}
          {activeTab === 'OVERVIEW' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {/* Score Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                {/* Composite */}
                <div style={{
                  background: 'rgba(11,19,34,0.9)', border: `1px solid ${scoreColor}55`,
                  borderRadius: 'var(--radius)', padding: 14, display: 'flex', flexDirection: 'column',
                }}>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: scoreColor, letterSpacing: '0.1em', marginBottom: 4 }}>
                    OVERALL EVALUATION
                  </div>
                  <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 34, fontWeight: 700, color: scoreColor }}>
                    {composite}<span style={{ fontSize: 18, opacity: 0.6 }}>/100</span>
                  </div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                    COMPOSITE PERFORMANCE INDEX
                  </div>
                  <div style={{
                    marginTop: 'auto', paddingTop: 10,
                    fontFamily: 'var(--font-mono)', fontSize: 11,
                    background: `${scoreColor}18`, border: `1px solid ${scoreColor}40`,
                    borderRadius: 3, padding: '4px 8px', color: scoreColor, textAlign: 'center',
                  }}>
                    GRADE: {gradeText}
                  </div>
                </div>

                {/* Process Score */}
                <div style={{
                  background: 'rgba(11,19,34,0.9)', border: '1px solid rgba(16,185,129,0.35)',
                  borderRadius: 'var(--radius)', padding: 14,
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 4 }}>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--green-bright)', letterSpacing: '0.1em' }}>PROCESS SCORE</span>
                    <span style={{ fontFamily: 'var(--font-tactical)', fontSize: 22, fontWeight: 700, color: 'var(--green-bright)' }}>{scores?.process?.total ?? 0}%</span>
                  </div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)', marginBottom: 8 }}>Friction Decision-Making</div>
                  <ScoreRow label="Decision Latency" value={`${scores?.process?.decisionLatency ?? 0}%`} color="var(--green-bright)" />
                  <ScoreRow label="Info Verification" value={`${scores?.process?.informationVerification ?? 0}%`} color="var(--green-bright)" />
                  <ScoreRow label="PACE Adherence" value={`${scores?.process?.protocolAdherence ?? 0}%`} color="var(--green-bright)" />
                  <ScoreRow label="Diagnosis Accuracy" value={`${scores?.process?.diagnosisAccuracy ?? 0}%`} color="var(--green-bright)" />
                </div>

                {/* Outcome Score */}
                <div style={{
                  background: 'rgba(11,19,34,0.9)', border: '1px solid rgba(59,130,246,0.35)',
                  borderRadius: 'var(--radius)', padding: 14,
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 4 }}>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: '#93c5fd', letterSpacing: '0.1em' }}>OUTCOME SCORE</span>
                    <span style={{ fontFamily: 'var(--font-tactical)', fontSize: 22, fontWeight: 700, color: '#93c5fd' }}>{scores?.outcome?.total ?? 0}%</span>
                  </div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)', marginBottom: 8 }}>Tactical Mission Execution</div>
                  <ScoreRow label="Objectives Met" value={`${scores?.outcome?.missionObjectives ?? 0}%`} color="#93c5fd" />
                  <ScoreRow label="Force Preservation" value={`${scores?.outcome?.forcePreservation ?? 0}%`} color="#93c5fd" />
                  <ScoreRow label="Collateral Control" value={`${scores?.outcome?.collateralDamage ?? 0}%`} color="#93c5fd" />
                  <ScoreRow label="Time Efficiency" value={`${scores?.outcome?.timeEfficiency ?? 0}%`} color="#93c5fd" />
                </div>
              </div>

              {/* Signal Telemetry */}
              <div style={{
                display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10,
                background: 'rgba(11,19,34,0.7)', border: '1px solid var(--border)',
                borderRadius: 'var(--radius)', padding: 14, textAlign: 'center',
              }}>
                {[
                  { label: 'TOTAL TRANSMISSIONS', val: messageTelemetry?.total || 0, color: 'var(--text-bright)' },
                  { label: 'DELIVERED PACKETS', val: messageTelemetry?.delivered || 0, color: 'var(--green-bright)' },
                  { label: 'JAMMED / CORRUPTED', val: messageTelemetry?.jammed || 0, color: 'var(--amber-bright)' },
                  { label: 'DROPPED (LOS CUT)', val: messageTelemetry?.dropped || 0, color: 'var(--red-bright)' },
                ].map(({ label, val, color }) => (
                  <div key={label}>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>{label}</div>
                    <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 26, fontWeight: 700, color }}>{val}</div>
                  </div>
                ))}
              </div>

              {/* Faculty Assessment */}
              <div style={{
                background: 'rgba(8,18,36,0.8)', border: '1px solid rgba(6,182,212,0.25)',
                borderRadius: 'var(--radius)', padding: 14,
              }}>
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10,
                  fontFamily: 'var(--font-tactical)', fontSize: 12, fontWeight: 700,
                  color: 'var(--cyan-bright)', letterSpacing: '0.1em', textTransform: 'uppercase',
                }}>
                  <Shield size={14} /> Defence Services Staff College (DSSC) Directing Staff Evaluation
                </div>
                <div style={{ fontFamily: 'var(--font-body)', fontSize: 12, lineHeight: 1.6 }}>
                  {dsscAssessment?.strengths?.length > 0 && (
                    <>
                      <div style={{ color: 'var(--green-bright)', fontWeight: 600, marginBottom: 4 }}>Tactical Commendations:</div>
                      <ul style={{ paddingLeft: 18, marginBottom: 10 }}>
                        {dsscAssessment.strengths.map((s: string, i: number) => (
                          <li key={i} style={{ color: 'var(--text-primary)', marginBottom: 2 }}>{s}</li>
                        ))}
                      </ul>
                    </>
                  )}
                  {dsscAssessment?.areasForImprovement?.length > 0 && (
                    <>
                      <div style={{ color: 'var(--amber-bright)', fontWeight: 600, marginBottom: 4 }}>Remediation Directives:</div>
                      <ul style={{ paddingLeft: 18 }}>
                        {dsscAssessment.areasForImprovement.map((a: string, i: number) => (
                          <li key={i} style={{ color: 'var(--text-primary)', marginBottom: 2 }}>{a}</li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: INDIVIDUAL PERFORMANCE (10 Traceable Metrics) */}
          {activeTab === 'INDIVIDUAL' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{
                fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--cyan-bright)',
                background: 'rgba(6,182,212,0.1)', border: '1px solid rgba(6,182,212,0.3)',
                padding: '8px 14px', borderRadius: 4,
              }}>
                TRACEABLE INDIVIDUAL EVALUATION — 10 Empirical Performance Indicators (Zero Synthetic Interpolation)
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 10 }}>
                {(individualMetrics || []).map((m: any) => (
                  <div key={m.metricId} style={{
                    background: 'rgba(11,19,34,0.85)', border: '1px solid var(--border)',
                    borderRadius: 'var(--radius)', padding: 12, display: 'flex', flexDirection: 'column', gap: 4,
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--cyan-bright)', fontWeight: 700 }}>
                          [{m.metricId}]
                        </span>
                        <span style={{ fontFamily: 'var(--font-tactical)', fontSize: 13, fontWeight: 700, color: 'var(--text-bright)' }}>
                          {m.name}
                        </span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span style={{
                          fontFamily: 'var(--font-mono)', fontSize: 11, padding: '2px 6px', borderRadius: 3,
                          background: m.status === 'AVAILABLE' ? 'rgba(16,185,129,0.15)' : 'rgba(239,68,68,0.15)',
                          color: m.status === 'AVAILABLE' ? 'var(--green-bright)' : 'var(--red-bright)',
                          border: `1px solid ${m.status === 'AVAILABLE' ? 'rgba(16,185,129,0.4)' : 'rgba(239,68,68,0.4)'}`,
                        }}>
                          {m.status}
                        </span>
                        <span style={{ fontFamily: 'var(--font-tactical)', fontSize: 16, fontWeight: 700, color: 'var(--cyan-bright)' }}>
                          {m.displayValue}
                        </span>
                      </div>
                    </div>

                    <div style={{ fontSize: 11, color: 'var(--text-primary)', lineHeight: 1.4 }}>
                      <strong>Definition:</strong> {m.definition}
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 10, fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
                      <div>
                        <strong>Calculation:</strong> {m.calculationMethod}
                      </div>
                      <div>
                        <strong>Data Bounds:</strong> {m.numerator !== null ? `N=${m.numerator} / D=${m.denominator}` : 'N/A'} &nbsp;|&nbsp; Range: {m.timeRange}
                      </div>
                      <div>
                        <strong>Provenance:</strong> Calc {m.calculationVersion || 'v2.1'} · Sources ({m.sourceRecordCount ?? 0}) · Scenario v{m.scenarioVersion ?? 1}
                        {m.curriculumVersion ? ` · Curr v${m.curriculumVersion}` : ''}
                        {m.adaptationPolicyVersion ? ` · Adaptive ${m.adaptationPolicyVersion}` : ''}
                      </div>
                      <div>
                        <strong>Missing Data Rule:</strong> {m.missingDataTreatment || 'UNAVAILABLE when source denominator is 0.'}
                      </div>
                    </div>

                    <div style={{ fontSize: 10, color: 'var(--text-dim)', fontStyle: 'italic', borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: 4, marginTop: 4 }}>
                      <strong>Analytical Limitation:</strong> {m.limitations}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 3: PROCESS VS OUTCOME (4 Quadrants) */}
          {activeTab === 'PROCESS_OUTCOME' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{
                background: 'rgba(11,19,34,0.9)', border: '1px solid var(--border)',
                borderRadius: 'var(--radius)', padding: 16,
              }}>
                <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 14, color: 'var(--cyan-bright)', marginBottom: 8, textTransform: 'uppercase' }}>
                  Decoupled Process vs. Outcome Analytical Matrix
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.5, marginBottom: 14 }}>
                  In high-friction degraded military operations, decisions must be judged on information quality, doctrine adherence, and verification rigour at the moment of commitment, independent of whether luck or overwhelming force swayed the final outcome.
                </div>

                {/* Classification Banner */}
                {processOutcomeEvaluation && (
                  <div style={{
                    background: 'rgba(6,182,212,0.12)', border: '1px solid var(--cyan)',
                    padding: 14, borderRadius: 6, marginBottom: 14,
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 16, fontWeight: 700, color: 'var(--cyan-bright)' }}>
                        EVALUATION: {processOutcomeEvaluation.classification.replace(/_/g, ' ')}
                      </div>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--amber-bright)' }}>
                        Process: {processOutcomeEvaluation.processScore}% &nbsp;|&nbsp; Outcome: {processOutcomeEvaluation.outcomeScore}%
                      </div>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-primary)', marginTop: 8, lineHeight: 1.5 }}>
                      {processOutcomeEvaluation.justification}
                    </div>
                  </div>
                )}

                {/* 4 Quadrants Graphic */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div style={{
                    padding: 12, borderRadius: 4,
                    background: processOutcomeEvaluation?.classification === 'GOOD_PROCESS_BAD_OUTCOME' ? 'rgba(6,182,212,0.2)' : 'rgba(15,23,42,0.6)',
                    border: processOutcomeEvaluation?.classification === 'GOOD_PROCESS_BAD_OUTCOME' ? '2px solid var(--cyan-bright)' : '1px solid var(--border)',
                  }}>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--cyan-bright)' }}>QUADRANT II: GOOD PROCESS / POOR OUTCOME</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>"Doctrinal Discipline in Adverse Friction" — Sound verification, proper PACE, but external degradation prevented full mission success.</div>
                  </div>

                  <div style={{
                    padding: 12, borderRadius: 4,
                    background: processOutcomeEvaluation?.classification === 'GOOD_PROCESS_GOOD_OUTCOME' ? 'rgba(16,185,129,0.2)' : 'rgba(15,23,42,0.6)',
                    border: processOutcomeEvaluation?.classification === 'GOOD_PROCESS_GOOD_OUTCOME' ? '2px solid var(--green-bright)' : '1px solid var(--border)',
                  }}>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--green-bright)' }}>QUADRANT I: GOOD PROCESS / GOOD OUTCOME</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>"Mastery &amp; Mission Success" — High process rigour combined with high tactical achievement and force preservation.</div>
                  </div>

                  <div style={{
                    padding: 12, borderRadius: 4,
                    background: processOutcomeEvaluation?.classification === 'BAD_PROCESS_BAD_OUTCOME' ? 'rgba(239,68,68,0.2)' : 'rgba(15,23,42,0.6)',
                    border: processOutcomeEvaluation?.classification === 'BAD_PROCESS_BAD_OUTCOME' ? '2px solid var(--red-bright)' : '1px solid var(--border)',
                  }}>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--red-bright)' }}>QUADRANT IV: POOR PROCESS / POOR OUTCOME</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>"Systemic Breakdown" — Reckless reliance on stale data, ignored comms diagnosis, leading to tactical failure.</div>
                  </div>

                  <div style={{
                    padding: 12, borderRadius: 4,
                    background: processOutcomeEvaluation?.classification === 'BAD_PROCESS_GOOD_OUTCOME' ? 'rgba(245,158,11,0.2)' : 'rgba(15,23,42,0.6)',
                    border: processOutcomeEvaluation?.classification === 'BAD_PROCESS_GOOD_OUTCOME' ? '2px solid var(--amber-bright)' : '1px solid var(--border)',
                  }}>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--amber-bright)' }}>QUADRANT III: POOR PROCESS / GOOD OUTCOME</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>"Dangerous Luck" — Orders succeeded by chance despite procedural flaws, lack of confirmation, or invalid hypothesis.</div>
                  </div>
                </div>

                {/* Evidence List */}
                {processOutcomeEvaluation?.evidence?.length > 0 && (
                  <div style={{ marginTop: 14 }}>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginBottom: 6 }}>EMPIRICAL EVALUATION EVIDENCE:</div>
                    <ul style={{ paddingLeft: 18, fontSize: 11, color: 'var(--text-primary)', display: 'flex', flexDirection: 'column', gap: 3 }}>
                      {processOutcomeEvaluation.evidence.map((ev: string, idx: number) => (
                        <li key={idx}>{ev}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: TEAM PERFORMANCE */}
          {activeTab === 'TEAM' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{
                background: 'rgba(11,19,34,0.9)', border: '1px solid var(--border)',
                borderRadius: 'var(--radius)', padding: 14,
              }}>
                <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 13, color: 'var(--cyan-bright)', marginBottom: 10, textTransform: 'uppercase' }}>
                  Cross-Role Operational Synchronization Matrix
                </div>

                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11, fontFamily: 'var(--font-mono)' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', textAlign: 'left' }}>
                      <th style={{ padding: '8px 6px' }}>ROLE</th>
                      <th style={{ padding: '8px 6px' }}>ORDERS ISSUED</th>
                      <th style={{ padding: '8px 6px' }}>AVG LATENCY</th>
                      <th style={{ padding: '8px 6px' }}>MSGS SENT</th>
                      <th style={{ padding: '8px 6px' }}>DELIVERY RATE</th>
                      <th style={{ padding: '8px 6px' }}>PACE SHIFTS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(teamPerformance?.roleComparisons || []).map((rc: any) => (
                      <tr key={rc.role} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                        <td style={{ padding: '8px 6px', color: 'var(--cyan-bright)', fontWeight: 700 }}>{rc.role}</td>
                        <td style={{ padding: '8px 6px' }}>{rc.decisionsCount}</td>
                        <td style={{ padding: '8px 6px' }}>{rc.averageLatencySecs !== null ? `${rc.averageLatencySecs}s` : 'N/A'}</td>
                        <td style={{ padding: '8px 6px' }}>{rc.messagesSent}</td>
                        <td style={{ padding: '8px 6px', color: rc.deliveredRatePct >= 80 ? 'var(--green-bright)' : 'var(--amber-bright)' }}>{rc.deliveredRatePct}%</td>
                        <td style={{ padding: '8px 6px' }}>{rc.paceTransitions}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 5: DECISION TIMELINE (With Replay Jump & Historical Reconstruction) */}
          {activeTab === 'TIMELINE' && (
            <div style={{ display: 'grid', gridTemplateColumns: selectedDecisionId ? '1.2fr 1fr' : '1fr', gap: 14 }}>
              {/* Timeline List */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginBottom: 4 }}>
                  CHRONOLOGICAL SIMULATION EVENT LOG (Click any item to inspect historical decision-time context or jump to tick)
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: '65vh', overflowY: 'auto' }}>
                  {(decisionTimeline || []).map((item: any) => {
                    const isDecision = item.type === 'DECISION';
                    const isSelected = isDecision && selectedDecisionId === item.id.replace('dec-', '');
                    return (
                      <div
                        key={item.id}
                        onClick={() => isDecision && setSelectedDecisionId(item.id.replace('dec-', ''))}
                        style={{
                          padding: '8px 12px', borderRadius: 4,
                          background: isSelected ? 'rgba(6,182,212,0.2)' : 'rgba(11,19,34,0.8)',
                          border: isSelected ? '1px solid var(--cyan-bright)' : '1px solid var(--border)',
                          cursor: isDecision ? 'pointer' : 'default', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <span style={{
                            fontFamily: 'var(--font-mono)', fontSize: 11, padding: '2px 6px', borderRadius: 3,
                            background: item.type === 'DECISION' ? 'rgba(6,182,212,0.2)' : item.type === 'DIAGNOSIS' ? 'rgba(245,158,11,0.2)' : 'rgba(16,185,129,0.2)',
                            color: item.type === 'DECISION' ? 'var(--cyan-bright)' : item.type === 'DIAGNOSIS' ? 'var(--amber-bright)' : 'var(--green-bright)',
                          }}>
                            TICK {item.tick}
                          </span>
                          <div>
                            <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 12, fontWeight: 700, color: 'var(--text-bright)' }}>
                              {item.title}
                            </div>
                            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                              {item.summary}
                            </div>
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <button
                            onClick={(e) => { e.stopPropagation(); handleJumpToReplay(item.tick); }}
                            className="btn"
                            style={{ fontSize: 10, padding: '3px 8px', background: 'rgba(245,158,11,0.15)', color: 'var(--amber-bright)', borderColor: 'rgba(245,158,11,0.4)' }}
                            title="Jump to this tick in historical replay scrubber"
                          >
                            <RotateCcw size={10} /> REPLAY TICK
                          </button>
                          {isDecision && <ChevronRight size={14} color="var(--text-muted)" />}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Decision-Time Reconstruction Panel */}
              {selectedDecisionId && (
                <div style={{
                  background: 'rgba(11,19,34,0.95)', border: '1px solid var(--cyan-bright)',
                  borderRadius: 'var(--radius)', padding: 14, display: 'flex', flexDirection: 'column', gap: 10,
                  maxHeight: '65vh', overflowY: 'auto',
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border)', paddingBottom: 6 }}>
                    <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 13, color: 'var(--cyan-bright)', fontWeight: 700 }}>
                      HISTORICAL DECISION-TIME RECONSTRUCTION
                    </div>
                    <button onClick={() => setSelectedDecisionId(null)} className="modal-close"><X size={14} /></button>
                  </div>

                  {isLoadingDecision ? (
                    <div style={{ padding: 20, textAlign: 'center', fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>
                      Reconstructing historical belief state and comms links...
                    </div>
                  ) : decisionReconstruction ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 11 }}>
                      <div style={{ background: 'rgba(5,10,20,0.6)', padding: 8, borderRadius: 4, fontFamily: 'var(--font-mono)' }}>
                        <div><strong>ACTION:</strong> {decisionReconstruction.action}</div>
                        <div><strong>ROLE:</strong> {decisionReconstruction.role} &nbsp;|&nbsp; <strong>TICK:</strong> {decisionReconstruction.tick}</div>
                        <div><strong>RATIONALE:</strong> {decisionReconstruction.rationale}</div>
                        <div><strong>CONFIDENCE:</strong> {Math.round(decisionReconstruction.confidence * 100)}% &nbsp;|&nbsp; <strong>INFO AGE:</strong> {decisionReconstruction.informationAgeSecs}s</div>
                      </div>

                      {/* Comms status at tick */}
                      <div>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--amber-bright)', fontWeight: 700 }}>
                          COMMS &amp; PACE STATUS AT TICK {decisionReconstruction.tick}:
                        </div>
                        <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                          Active Tier: {decisionReconstruction.commsStatusAtTick?.activePace || 'PRIMARY'}
                        </div>
                      </div>

                      {/* Information Available */}
                      <div>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--cyan-bright)', fontWeight: 700 }}>
                          INFORMATION AVAILABLE TO OFFICER ({decisionReconstruction.informationAvailable?.length || 0} MESSAGES):
                        </div>
                        <div style={{ maxHeight: 120, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
                          {(!decisionReconstruction.informationAvailable?.length) ? (
                            <div style={{ color: 'var(--text-dim)', fontStyle: 'italic' }}>No messages had been delivered prior to this tick.</div>
                          ) : decisionReconstruction.informationAvailable.map((msg: any) => (
                            <div key={msg.id} style={{ background: 'rgba(255,255,255,0.03)', padding: 6, borderRadius: 3, fontFamily: 'var(--font-mono)', fontSize: 10 }}>
                              <span style={{ color: 'var(--cyan)' }}>[{msg.fromRole}]</span> {msg.content}
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Ground Truth comparison */}
                      <div>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--green-bright)', fontWeight: 700 }}>
                          GROUND TRUTH AT DECISION TICK:
                        </div>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', background: 'rgba(0,0,0,0.4)', padding: 6, borderRadius: 3 }}>
                          {typeof decisionReconstruction.groundTruthAtTick === 'string'
                            ? decisionReconstruction.groundTruthAtTick
                            : JSON.stringify(decisionReconstruction.groundTruthAtTick || 'No anomalies detected', null, 2)}
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          )}

          {/* TAB 6: COMMS REVIEW */}
          {activeTab === 'COMMS' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{
                background: 'rgba(11,19,34,0.9)', border: '1px solid var(--border)',
                borderRadius: 'var(--radius)', padding: 14,
              }}>
                <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 13, color: 'var(--cyan-bright)', marginBottom: 10, textTransform: 'uppercase' }}>
                  Electromagnetic Degradation &amp; Link Disruption Timeline
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {(!communicationReview?.degradationTimeline?.length) ? (
                    <div style={{ color: 'var(--text-muted)', fontSize: 11, fontStyle: 'italic' }}>
                      No major link severed events were logged during this operational window.
                    </div>
                  ) : communicationReview.degradationTimeline.map((item: any, idx: number) => (
                    <div key={idx} style={{
                      padding: 10, background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.3)',
                      borderRadius: 4, display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    }}>
                      <div>
                        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--red-bright)', fontWeight: 700 }}>
                          TICK {item.tick}
                        </span>
                        <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 12, color: 'var(--text-bright)' }}>
                          {item.summary}
                        </div>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                          Affected Link: {item.affectedLink} &nbsp;|&nbsp; Cause: {item.cause}
                        </div>
                      </div>
                      <button
                        onClick={() => handleJumpToReplay(item.tick)}
                        className="btn"
                        style={{ fontSize: 10, padding: '3px 8px' }}
                      >
                        REPLAY DISRUPTION
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 7: SITUATION AWARENESS (SAGAT Probes) */}
          {activeTab === 'SA_PROBES' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{
                background: 'rgba(11,19,34,0.9)', border: '1px solid var(--border)',
                borderRadius: 'var(--radius)', padding: 14,
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 13, color: 'var(--cyan-bright)', textTransform: 'uppercase' }}>
                    SAGAT Freeze-Frame Situation Awareness Evaluation
                  </div>
                  <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 18, color: 'var(--green-bright)', fontWeight: 700 }}>
                    OVERALL SA ACCURACY: {(situationAwareness?.totalProbesAdministered ?? 0) > 0 ? `${situationAwareness?.overallAccuracyPct ?? 0}%` : 'N/A'}
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, marginBottom: 14 }}>
                  <div style={{ background: 'rgba(5,10,20,0.6)', padding: 10, borderRadius: 4, textAlign: 'center' }}>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>LEVEL 1: PERCEPTION</div>
                    <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 20, color: 'var(--cyan-bright)', fontWeight: 700 }}>
                      {(situationAwareness?.accuracyByLevel?.level1?.count ?? 0) > 0 ? `${situationAwareness.accuracyByLevel.level1.avg}%` : 'N/A'}
                    </div>
                  </div>
                  <div style={{ background: 'rgba(5,10,20,0.6)', padding: 10, borderRadius: 4, textAlign: 'center' }}>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>LEVEL 2: COMPREHENSION</div>
                    <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 20, color: 'var(--cyan-bright)', fontWeight: 700 }}>
                      {(situationAwareness?.accuracyByLevel?.level2?.count ?? 0) > 0 ? `${situationAwareness.accuracyByLevel.level2.avg}%` : 'N/A'}
                    </div>
                  </div>
                  <div style={{ background: 'rgba(5,10,20,0.6)', padding: 10, borderRadius: 4, textAlign: 'center' }}>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>LEVEL 3: PROJECTION</div>
                    <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 20, color: 'var(--cyan-bright)', fontWeight: 700 }}>
                      {(situationAwareness?.accuracyByLevel?.level3?.count ?? 0) > 0 ? `${situationAwareness.accuracyByLevel.level3.avg}%` : 'N/A'}
                    </div>
                  </div>
                </div>

                {/* Probe questions list */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {(situationAwareness?.probes || []).map((p: any) => (
                    <div key={p.id} style={{
                      padding: 10, background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border)',
                      borderRadius: 4, display: 'flex', flexDirection: 'column', gap: 3,
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: 'var(--font-mono)', fontSize: 10 }}>
                        <span style={{ color: 'var(--cyan-bright)' }}>TICK {p.tick} · {p.levelName}</span>
                        <span style={{ color: p.scorePct >= 75 ? 'var(--green-bright)' : 'var(--amber-bright)', fontWeight: 700 }}>
                          SCORE: {p.scorePct}%
                        </span>
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-bright)' }}>{p.question}</div>
                      <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                        <strong>Response:</strong> {p.responseText} &nbsp;|&nbsp; <strong>Ground Truth:</strong> {p.groundTruthAnswer}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 8: DIAGNOSIS REVIEW */}
          {activeTab === 'DIAGNOSIS' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{
                background: 'rgba(11,19,34,0.9)', border: '1px solid var(--border)',
                borderRadius: 'var(--radius)', padding: 14,
              }}>
                <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 13, color: 'var(--cyan-bright)', marginBottom: 10, textTransform: 'uppercase' }}>
                  Comms Outage Diagnostic Assessments &amp; Remediation Log
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {(!diagnoses?.length) ? (
                    <div style={{ color: 'var(--text-muted)', fontSize: 11, fontStyle: 'italic' }}>
                      No communications outage diagnoses were submitted during this exercise run.
                    </div>
                  ) : diagnoses.map((d: any, idx: number) => (
                    <div key={idx} style={{
                      padding: 10, background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border)',
                      borderRadius: 4, display: 'flex', flexDirection: 'column', gap: 4,
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: 'var(--font-mono)', fontSize: 10 }}>
                        <span style={{ color: 'var(--cyan-bright)' }}>TICK {d.tick} · {d.role}</span>
                        <span style={{
                          color: d.isCorrect ? 'var(--green-bright)' : 'var(--red-bright)',
                          fontWeight: 700, background: d.isCorrect ? 'rgba(16,185,129,0.15)' : 'rgba(239,68,68,0.15)',
                          padding: '2px 6px', borderRadius: 3,
                        }}>
                          {d.isCorrect ? 'VERIFIED ACCURATE' : 'DIAGNOSIS FAILED'}
                        </span>
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-bright)' }}>
                        <strong>Suspected Cause:</strong> {d.suspectedCause}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-primary)' }}>
                        <strong>Evidence Submitted:</strong> {d.evidence}
                      </div>
                      <div style={{ fontSize: 10, color: 'var(--text-muted)', fontStyle: 'italic' }}>
                        <strong>Feedback:</strong> {d.feedback}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 9: INSTRUCTOR ANNOTATIONS */}
          {activeTab === 'ANNOTATIONS' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{
                background: 'rgba(11,19,34,0.9)', border: '1px solid var(--border)',
                borderRadius: 'var(--radius)', padding: 14,
              }}>
                <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 13, color: 'var(--cyan-bright)', marginBottom: 10, textTransform: 'uppercase' }}>
                  Directing Staff Annotations &amp; Qualitative Debrief Directives
                </div>

                {/* Annotation List */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
                  {annotations.length === 0 ? (
                    <div style={{ color: 'var(--text-muted)', fontSize: 11, fontStyle: 'italic' }}>
                      No directing staff annotations currently recorded for this session.
                    </div>
                  ) : annotations.map(ann => (
                    <div key={ann.id} style={{
                      padding: 10, background: 'rgba(6,182,212,0.06)', border: '1px solid rgba(6,182,212,0.25)',
                      borderRadius: 4, display: 'flex', flexDirection: 'column', gap: 4,
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: 'var(--font-mono)', fontSize: 10 }}>
                        <span style={{ color: 'var(--cyan-bright)', fontWeight: 700 }}>
                          {ann.authorName} &nbsp;|&nbsp; TARGET: {ann.targetType}
                        </span>
                        <span style={{ color: 'var(--text-muted)' }}>
                          {ann.createdAt ? new Date(ann.createdAt).toLocaleTimeString() : ''}
                        </span>
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-primary)', lineHeight: 1.4 }}>
                        {ann.content}
                      </div>
                      {ann.recommendation && (
                        <div style={{ fontSize: 10, color: 'var(--amber-bright)', fontFamily: 'var(--font-mono)' }}>
                          <strong>Directive:</strong> {ann.recommendation}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Add Annotation Form (Instructor Only) */}
                {isInstructor ? (
                  <form onSubmit={handleAddAnnotation} style={{
                    borderTop: '1px solid var(--border)', paddingTop: 12,
                    display: 'flex', flexDirection: 'column', gap: 8,
                  }}>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--cyan-bright)', fontWeight: 700 }}>
                      ADD INSTRUCTOR DIRECTIVE / EVALUATION NOTE:
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <select
                        value={newAnnotationTarget}
                        onChange={(e) => setNewAnnotationTarget(e.target.value as any)}
                        style={{
                          background: 'rgba(5,10,20,0.8)', color: 'var(--text-bright)',
                          border: '1px solid var(--border)', padding: '6px 10px', fontSize: 11,
                          fontFamily: 'var(--font-mono)', borderRadius: 4,
                        }}
                      >
                        <option value="SESSION">Session-Wide</option>
                        <option value="PARTICIPANT">Participant Focus</option>
                        <option value="DECISION">Specific Order</option>
                      </select>
                      <input
                        type="text"
                        placeholder="Instructor observation..."
                        value={newAnnotationContent}
                        onChange={(e) => setNewAnnotationContent(e.target.value)}
                        style={{
                          flex: 1, background: 'rgba(5,10,20,0.8)', color: 'var(--text-bright)',
                          border: '1px solid var(--border)', padding: '6px 10px', fontSize: 11,
                          fontFamily: 'var(--font-body)', borderRadius: 4,
                        }}
                      />
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input
                        type="text"
                        placeholder="Remediation directive (optional)..."
                        value={newAnnotationRec}
                        onChange={(e) => setNewAnnotationRec(e.target.value)}
                        style={{
                          flex: 1, background: 'rgba(5,10,20,0.8)', color: 'var(--text-bright)',
                          border: '1px solid var(--border)', padding: '6px 10px', fontSize: 11,
                          fontFamily: 'var(--font-body)', borderRadius: 4,
                        }}
                      />
                      <button
                        type="submit"
                        disabled={isSubmittingAnnotation || !newAnnotationContent.trim()}
                        className="btn"
                        style={{ background: 'var(--cyan)', color: '#000', fontWeight: 700, fontSize: 11 }}
                      >
                        <Plus size={12} /> ADD NOTE
                      </button>
                    </div>
                  </form>
                ) : (
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', fontStyle: 'italic', borderTop: '1px solid var(--border)', paddingTop: 8 }}>
                    Note: Annotations may only be recorded by authenticated Directing Staff officers.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 10: EXPORT DOSSIER */}
          {activeTab === 'EXPORT' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{
                background: 'rgba(11,19,34,0.9)', border: '1px solid var(--border)',
                borderRadius: 'var(--radius)', padding: 16,
              }}>
                <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 14, color: 'var(--cyan-bright)', marginBottom: 8, textTransform: 'uppercase' }}>
                  Official Export Dossier Formats (Air-Gapped &amp; Verifiable)
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.5, marginBottom: 16 }}>
                  Generate immutable, authenticated after-action review records for student officer portfolios and Directing Staff assessment records. All exports are generated directly from local SQLite simulation events without external cloud calls.
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                  <div style={{ background: 'rgba(5,10,20,0.6)', border: '1px solid var(--border)', padding: 14, borderRadius: 4, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--cyan-bright)', fontWeight: 700, fontSize: 13 }}>
                      <Printer size={16} /> Print / PDF Dossier
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      Complete formatted evaluation sheet with DSSC insignia, composite metrics, and faculty signature block.
                    </div>
                    <button onClick={handlePrint} className="btn" style={{ marginTop: 'auto', background: 'var(--cyan)', color: '#000', fontWeight: 700 }}>
                      OPEN PRINT DOSSIER
                    </button>
                  </div>

                  <div style={{ background: 'rgba(5,10,20,0.6)', border: '1px solid var(--border)', padding: 14, borderRadius: 4, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--green-bright)', fontWeight: 700, fontSize: 13 }}>
                      <FileSpreadsheet size={16} /> Tabular CSV Data
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      Structured, spreadsheet-compatible CSV export containing individual metrics, telemetry, and orders.
                    </div>
                    <button onClick={handleDownloadCSV} className="btn" style={{ marginTop: 'auto', background: 'rgba(16,185,129,0.2)', borderColor: 'var(--green-bright)', color: 'var(--green-bright)' }}>
                      DOWNLOAD CSV
                    </button>
                  </div>

                  <div style={{ background: 'rgba(5,10,20,0.6)', border: '1px solid var(--border)', padding: 14, borderRadius: 4, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--amber-bright)', fontWeight: 700, fontSize: 13 }}>
                      <Download size={16} /> Raw JSON v2.0
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      Validated JSON document adhering to ps26248-aar-v2.0 schema with cryptographic event provenance.
                    </div>
                    <button onClick={handleDownload} className="btn" style={{ marginTop: 'auto', background: 'rgba(245,158,11,0.2)', borderColor: 'var(--amber-bright)', color: 'var(--amber-bright)' }}>
                      DOWNLOAD JSON
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 11: ADAPTIVE DIFFICULTY HISTORY & PERSONALIZED LEARNING FEEDBACK */}
          {activeTab === 'ADAPTIVE' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ padding: 14, background: 'rgba(11,19,34,0.85)', border: '1px solid var(--border-bright)', borderRadius: 6 }}>
                <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 14, fontWeight: 700, color: 'var(--cyan-bright)', marginBottom: 8 }}>
                  ADAPTIVE DIFFICULTY EXECUTION SUMMARY
                </div>
                {aarReport.adaptiveTelemetry ? (
                  <>
                    <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-primary)', marginBottom: 10 }}>
                      <span>Baseline: <strong>{aarReport.adaptiveTelemetry.baselineLevel}</strong></span>
                      <span>Final: <strong style={{ color: 'var(--cyan-bright)' }}>{aarReport.adaptiveTelemetry.finalLevel}</strong></span>
                      <span>Policy: <strong>{aarReport.adaptiveTelemetry.policyMode}</strong></span>
                      <span>Approved/Applied: <strong style={{ color: 'var(--green-bright)' }}>{aarReport.adaptiveTelemetry.approvedCount}</strong></span>
                      <span>Rejected: <strong style={{ color: 'var(--amber-bright)' }}>{aarReport.adaptiveTelemetry.rejectedCount}</strong></span>
                    </div>
                    <div className="a11y-table-wrap">
                      <table className="a11y-table" aria-label={t('adaptive.historyTitle')}>
                        <thead>
                          <tr>
                            <th scope="col">Tick</th>
                            <th scope="col">Action</th>
                            <th scope="col">Previous → Applied</th>
                            <th scope="col">Status</th>
                            <th scope="col">Evidence & Educational Reason</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(aarReport.adaptiveTelemetry.history || []).length === 0 ? (
                            <tr>
                              <td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>{t('common.noData')}</td>
                            </tr>
                          ) : (
                            aarReport.adaptiveTelemetry.history.map((h: any) => (
                              <tr key={h.id}>
                                <td>T+{h.tick}</td>
                                <td>{h.actionType}</td>
                                <td>{h.previousLevel} → {h.appliedLevel}</td>
                                <td>{h.approvalStatus}</td>
                                <td>{h.reason}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : (
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>{t('common.noData')}</div>
                )}
              </div>

              {aarReport.personalizedFeedback && (
                <div style={{ padding: 14, background: 'rgba(11,19,34,0.85)', border: '1px solid var(--border-bright)', borderRadius: 6, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 14, fontWeight: 700, color: 'var(--green-bright)' }}>
                    {t('adaptive.feedbackTitle')} ({aarReport.personalizedFeedback.role})
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-primary)' }}>
                    <strong>{t('adaptive.calibrationLabel')}:</strong> {aarReport.personalizedFeedback.confidenceVsCorrectness?.interpretation}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-primary)' }}>
                    <strong>{t('adaptive.verificationLabel')}:</strong> {aarReport.personalizedFeedback.informationVerificationPerformance?.contradictionAwareness}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    <div>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--green-bright)', fontWeight: 700 }}>{t('adaptive.strengthsLabel')}</div>
                      <ul style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 12, color: 'var(--text-primary)' }}>
                        {(aarReport.personalizedFeedback.demonstratedStrengths || []).map((s: string, i: number) => <li key={i}>{s}</li>)}
                      </ul>
                    </div>
                    <div>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--amber-bright)', fontWeight: 700 }}>{t('adaptive.unmetLabel')}</div>
                      <ul style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 12, color: 'var(--text-primary)' }}>
                        {(aarReport.personalizedFeedback.unmetObjectives || []).length === 0 ? (
                          <li>None recorded.</li>
                        ) : (
                          aarReport.personalizedFeedback.unmetObjectives.map((u: any, i: number) => (
                            <li key={i}>{u.objectiveCode}: {u.gapSummary}</li>
                          ))
                        )}
                      </ul>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

        </div>
      </div>
    </div>
  );
};
