import React, { useEffect, useState, useCallback } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { useLocale } from '../context/LocaleContext.js';
import {
  FileCheck2,
  X,
  Radio,
  Target,
  ShieldAlert,
  BookOpen,
  CheckCircle2,
  AlertTriangle,
  Users,
} from 'lucide-react';

export const BriefingModal: React.FC = () => {
  const { briefingTarget, closeBriefing, authFetch, currentRole, currentUser } = useSimulation();
  const { locale, t } = useLocale();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [briefingData, setBriefingData] = useState<any | null>(null);
  const [inspectRole, setInspectRole] = useState<string | null>(null);

  const fetchBriefing = useCallback(async () => {
    if (!briefingTarget) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (briefingTarget.sessionId) qs.set('sessionId', briefingTarget.sessionId);
      if (briefingTarget.roomId) qs.set('roomId', briefingTarget.roomId);
      qs.set('lang', locale);
      const queryStr = qs.toString() ? `?${qs.toString()}` : '';
      const res = await authFetch(`/api/training/briefing/${encodeURIComponent(briefingTarget.targetId)}${queryStr}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load pre-exercise briefing');
      }
      setBriefingData(data.briefing);
      setInspectRole(data.briefing?.assignedRole || null);
    } catch (err: any) {
      setError(err.message || 'Failed to load briefing');
    } finally {
      setLoading(false);
    }
  }, [briefingTarget, authFetch, locale]);

  useEffect(() => {
    fetchBriefing();
  }, [fetchBriefing]);

  useEffect(() => {
    if (!briefingTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeBriefing();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [briefingTarget, closeBriefing]);

  if (!briefingTarget) return null;

  const isStaff =
    briefingData?.briefingScope === 'INSTRUCTOR_FULL' ||
    currentUser?.systemRole === 'INSTRUCTOR';

  const activeRoleBriefing =
    inspectRole && briefingData?.allRoleBriefings?.[inspectRole]
      ? briefingData.allRoleBriefings[inspectRole]
      : briefingData?.briefing;

  return (
    <div className="modal-backdrop" style={{ zIndex: 1300 }}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="briefing-modal-title"
        className="modal-box"
        style={{ width: '92vw', maxWidth: 960, maxHeight: '90vh', display: 'flex', flexDirection: 'column' }}
      >
        <div className="modal-header" style={{ padding: '12px 18px', borderBottom: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <FileCheck2 size={19} color="var(--cyan-bright)" />
            <div>
              <div id="briefing-modal-title" className="modal-title">
                {t('training.briefingTitle')}
              </div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                SCOPE: {briefingData?.briefingScope || `ROLE_RESTRICTED:${currentRole}`} • ACCESS-CONTROLLED OPORD
              </div>
            </div>
          </div>
          <button onClick={closeBriefing} className="modal-close" aria-label="Close briefing">
            <X size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ flex: 1, overflowY: 'auto', padding: 18 }}>
          {loading && (
            <div style={{ padding: 24, textAlign: 'center', fontFamily: 'var(--font-mono)', color: 'var(--cyan-bright)' }}>
              LOADING ROLE-AUTHORIZED BRIEFING PACKET...
            </div>
          )}

          {error && (
            <div
              style={{
                padding: 14,
                background: 'rgba(239,68,68,0.12)',
                border: '1px solid var(--red)',
                borderRadius: 'var(--radius)',
                color: 'var(--red-bright)',
                fontFamily: 'var(--font-mono)',
                fontSize: 11,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <span>
                <AlertTriangle size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                {error}
              </span>
              <button onClick={fetchBriefing} className="btn btn--tactical">
                RETRY
              </button>
            </div>
          )}

          {!loading && !error && briefingData && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {briefingData.translationMeta?.fallbackUsed && (
                <div
                  role="status"
                  style={{
                    padding: '7px 12px',
                    background: 'rgba(245,158,11,0.1)',
                    border: '1px solid rgba(245,158,11,0.4)',
                    borderRadius: 4,
                    fontFamily: 'var(--font-mono)',
                    fontSize: 10,
                    color: 'var(--amber-bright)',
                  }}
                >
                  [{t('meta.fallbackBadge')}] Some untranslated fields are shown using verified English baseline text ({(briefingData.translationMeta.missingFields || []).join(', ')}).
                </div>
              )}
              {/* Top Summary Banner */}
              <div
                style={{
                  background: 'rgba(11,19,34,0.9)',
                  border: '1px solid var(--border-bright)',
                  borderRadius: 'var(--radius)',
                  padding: 14,
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                    <span className="badge-cyan">{briefingData.packCode}</span>
                    <span className="badge-amber">{briefingData.difficultyPreset}</span>
                    <span className="badge-green">{briefingData.expectedDurationMinutes} MIN EST.</span>
                  </div>
                  <h2 style={{ fontFamily: 'var(--font-tactical)', fontSize: 18, color: 'var(--text-bright)' }}>
                    {briefingData.exerciseTitle}
                  </h2>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                    DOMAIN: {briefingData.domain}
                  </div>
                </div>

                <div
                  style={{
                    background: 'rgba(6,182,212,0.1)',
                    border: '1px solid rgba(6,182,212,0.4)',
                    borderRadius: 'var(--radius)',
                    padding: '8px 14px',
                    minWidth: 220,
                  }}
                >
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--cyan-bright)' }}>
                    ASSIGNED STATION &amp; CALLSIGN
                  </div>
                  <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 15, color: 'var(--text-bright)', fontWeight: 700 }}>
                    {activeRoleBriefing?.role || briefingData.assignedRole}
                  </div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--amber-bright)' }}>
                    CALLSIGN: {activeRoleBriefing?.callsign || briefingData.assignedRole}
                  </div>
                </div>
              </div>

              {/* Staff role briefing inspector */}
              {isStaff && briefingData.allRoleBriefings && (
                <div
                  style={{
                    padding: '8px 12px',
                    background: 'rgba(245,158,11,0.08)',
                    border: '1px solid rgba(245,158,11,0.35)',
                    borderRadius: 'var(--radius)',
                    display: 'flex',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 8,
                  }}
                >
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--amber-bright)', fontWeight: 700 }}>
                    <Users size={12} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                    INSTRUCTOR VIEW — INSPECT ROLE BRIEFING:
                  </span>
                  {Object.keys(briefingData.allRoleBriefings).map((roleKey) => (
                    <button
                      key={roleKey}
                      onClick={() => setInspectRole(roleKey)}
                      className="btn"
                      style={{
                        fontSize: 10,
                        padding: '3px 8px',
                        borderColor: inspectRole === roleKey ? 'var(--amber-bright)' : 'var(--border)',
                        background: inspectRole === roleKey ? 'rgba(245,158,11,0.2)' : 'transparent',
                        color: inspectRole === roleKey ? 'var(--amber-bright)' : 'var(--text-primary)',
                      }}
                    >
                      {roleKey}
                    </button>
                  ))}
                </div>
              )}

              {/* Purpose & Situation */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div style={{ background: 'rgba(13,24,40,0.85)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 12 }}>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--cyan-bright)', fontWeight: 700, marginBottom: 6 }}>
                    1. EXERCISE PURPOSE &amp; BACKGROUND
                  </div>
                  <p style={{ fontSize: 12, color: 'var(--text-bright)', marginBottom: 8 }}>{activeRoleBriefing?.exercisePurpose}</p>
                  <p style={{ fontSize: 12, color: 'var(--text-primary)' }}>{activeRoleBriefing?.fictionalBackground}</p>
                </div>

                <div style={{ background: 'rgba(13,24,40,0.85)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 12 }}>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--green-bright)', fontWeight: 700, marginBottom: 6 }}>
                    2. AUTHORIZED INITIAL SITUATION
                  </div>
                  <p style={{ fontSize: 12, color: 'var(--text-bright)', marginBottom: 8 }}>{activeRoleBriefing?.authorizedSituation}</p>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginBottom: 4 }}>
                    INITIAL KNOWN INFORMATION / ASSETS:
                  </div>
                  <ul style={{ paddingLeft: 18, fontSize: 12, color: 'var(--text-primary)' }}>
                    {(activeRoleBriefing?.initialInformationAvailable || []).map((item: string, idx: number) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Comms, Reporting & Rules */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div style={{ background: 'rgba(13,24,40,0.85)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 12 }}>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--amber-bright)', fontWeight: 700, marginBottom: 6 }}>
                    <Radio size={12} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                    3. COMMUNICATION PROCEDURES (PACE)
                  </div>
                  <p style={{ fontSize: 12, color: 'var(--text-bright)', marginBottom: 8 }}>{activeRoleBriefing?.commsProcedures}</p>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginBottom: 4 }}>
                    REPORTING RESPONSIBILITIES:
                  </div>
                  <ul style={{ paddingLeft: 18, fontSize: 12, color: 'var(--text-primary)' }}>
                    {(activeRoleBriefing?.reportingResponsibilities || []).map((item: string, idx: number) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>

                <div style={{ background: 'rgba(13,24,40,0.85)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 12 }}>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--cyan-bright)', fontWeight: 700, marginBottom: 6 }}>
                    <BookOpen size={12} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                    4. RULES &amp; INTERFACE WORKFLOW
                  </div>
                  <p style={{ fontSize: 12, color: 'var(--text-bright)', marginBottom: 8 }}>{activeRoleBriefing?.exerciseRules}</p>
                  <p style={{ fontSize: 12, color: 'var(--text-primary)' }}>{activeRoleBriefing?.interfaceInstructions}</p>
                </div>
              </div>

              {/* Learning Objectives & Prerequisites */}
              <div style={{ background: 'rgba(11,19,34,0.9)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 12 }}>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--green-bright)', fontWeight: 700, marginBottom: 8 }}>
                  <Target size={12} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                  5. EVALUATED LEARNING OBJECTIVES ({(briefingData.learningObjectives || []).length})
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 8 }}>
                  {(briefingData.learningObjectives || []).map((lo: any) => (
                    <div
                      key={lo.id}
                      style={{
                        padding: 8,
                        background: 'rgba(7,12,20,0.9)',
                        border: '1px solid var(--border)',
                        borderRadius: 4,
                      }}
                    >
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--cyan-bright)', fontWeight: 700 }}>
                        {lo.code} — {lo.title}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-primary)', marginTop: 3 }}>{lo.description}</div>
                    </div>
                  ))}
                </div>
                {briefingData.prerequisites && briefingData.prerequisites.length > 0 && (
                  <div style={{ marginTop: 10, fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                    PREREQUISITES: {briefingData.prerequisites.join(' • ')}
                  </div>
                )}
              </div>

              {/* Staff-only guidance (not returned by backend for trainees/observers) */}
              {isStaff && briefingData.instructorGuidance && (
                <div
                  style={{
                    background: 'rgba(245,158,11,0.08)',
                    border: '1px solid rgba(245,158,11,0.45)',
                    borderRadius: 'var(--radius)',
                    padding: 12,
                  }}
                >
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--amber-bright)', fontWeight: 700, marginBottom: 6 }}>
                    <ShieldAlert size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                    {t('training.instructorGuidanceOnly')}
                  </div>
                  <p style={{ fontSize: 12, color: 'var(--text-bright)', marginBottom: 8 }}>{briefingData.instructorGuidance}</p>
                  {briefingData.timedInjectsSummary && briefingData.timedInjectsSummary.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {briefingData.timedInjectsSummary.map((inj: any) => (
                        <div key={inj.id} style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-primary)' }}>
                          <span style={{ color: 'var(--amber-bright)', fontWeight: 700 }}>[T+{inj.triggerTick}] {inj.type}:</span> {inj.label} — {inj.description}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div
          style={{
            padding: '10px 18px',
            borderTop: '1px solid var(--border)',
            background: 'rgba(5,10,20,0.95)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
            Fictional DSSC training material — verify reports before acting.
          </span>
          <button onClick={closeBriefing} className="btn btn--execute">
            <CheckCircle2 size={13} /> {t('training.acknowledgeBriefing')}
          </button>
        </div>
      </div>
    </div>
  );
};
