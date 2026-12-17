import React, { useState, useEffect } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { useLocale } from '../context/LocaleContext.js';
import { useAnnouncer } from '../context/AnnouncerContext.js';
import { Crosshair, ShieldCheck, SendHorizontal, AlertTriangle, ClipboardList } from 'lucide-react';
import { EmptyState, StatusBadge } from './ui/TacticalPrimitives.js';

const DECISION_TYPES = [
  { id: 'ENGAGE_HOSTILE', label: 'Engage Hostile Track (Kinetic Strike)' },
  { id: 'RADAR_EMISSION_CONTROL', label: 'Emission Control (EMCON / Radar Silence)' },
  { id: 'FREQUENCY_HOPPING', label: 'Initiate ECCM / Fast Frequency Hopping' },
  { id: 'REPOSITION_UNIT', label: 'Tactical Reposition / Maneuver to Defilade' },
  { id: 'SCRAMBLE_CAP', label: 'Scramble Combat Air Patrol (CAP)' },
  { id: 'REQUEST_CROSS_DOMAIN_FIRES', label: 'Request Cross-Domain Joint Fires' },
];

export const DecisionConsole: React.FC = () => {
  const { currentRole, submitDecision, tacticalState, selectedMapTargetId, sessionDecisions, queuedActions } = useSimulation();
  const { t, formatNum } = useLocale();
  const { announce } = useAnnouncer();

  const [decisionType, setDecisionType] = useState('ENGAGE_HOSTILE');
  const [targetEntityId, setTargetEntityId] = useState('');
  const [rationale, setRationale] = useState('');
  const [confidence, setConfidence] = useState(0.85);
  const [infoQuality, setInfoQuality] = useState(0.75);
  const [statusMsg, setStatusMsg] = useState<{ text: string; kind: 'ok' | 'warn' | 'err' } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isObserver = currentRole === 'OBSERVER';
  const decisionsList = sessionDecisions ?? [];

  useEffect(() => {
    if (statusMsg?.kind === 'warn') {
      const stillQueued = (queuedActions ?? []).some((a: any) => a.type === 'DECISION' && a.status === 'QUEUED_LOCAL');
      if (!stillQueued) setStatusMsg(null);
    }
  }, [queuedActions, statusMsg]);

  useEffect(() => {
    if (selectedMapTargetId) {
      setTargetEntityId(selectedMapTargetId);
    }
  }, [selectedMapTargetId]);

  const availableTargets: Array<{ id: string; label: string }> =
    currentRole === 'WHITE_CELL_DIRECTOR'
      ? (tacticalState?.groundTruth?.entities || []).map((e: any) => ({
          id: e.id,
          label: `${e.displayName || e.id} (${e.side})`,
        }))
      : (tacticalState?.beliefTracks || []).map((tr: any) => ({
          id: tr.entityIdGuess || tr.id,
          label: `${tr.identityEstimate || tr.entityIdGuess || tr.id} (${formatNum((tr.confidence || 0) * 100, 0)}%)`,
        }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rationale.trim() || isSubmitting || isObserver) return;
    setIsSubmitting(true);
    setStatusMsg(null);
    try {
      const res = await submitDecision({
        decisionType: decisionType as any,
        ...(targetEntityId ? { targetEntityId } : {}),
        rationale,
        confidence,
        assessedInfoQuality: infoQuality,
      } as any);
      if (res?.queuedLocally) {
        setStatusMsg({ text: t('common.queuedLocalNotice'), kind: 'warn' });
        announce(t('common.queuedLocalNotice'), 'assertive', 'ALERT');
        setRationale('');
        return;
      }
      if (res?.error) {
        throw new Error(res.error);
      }
      setStatusMsg({ text: t('decisions.successNotice'), kind: 'ok' });
      announce(t('decisions.successNotice'), 'polite', 'SIM');
      setRationale('');
      setTimeout(() => setStatusMsg(null), 4000);
    } catch (err: any) {
      const msg = err?.message ? `${t('decisions.errorNotice')} (${err.message})` : t('decisions.errorNotice');
      setStatusMsg({ text: msg, kind: 'err' });
      announce(msg, 'assertive', 'ERROR');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="panel-header">
        <div className="panel-header-left">
          <Crosshair size={14} color="var(--green-bright)" aria-hidden="true" />
          <span>{t('decisions.title')}</span>
        </div>
        <StatusBadge tone="ok">{currentRole}</StatusBadge>
      </div>

      <div className="decision-form">
        {!isObserver ? (
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="form-field">
              <label htmlFor="decision-type" className="form-label">
                {t('decisions.directiveLabel')}
              </label>
              <select
                id="decision-type"
                className="form-select w-full"
                value={decisionType}
                onChange={(e) => setDecisionType(e.target.value)}
              >
                {DECISION_TYPES.map((dt) => (
                  <option key={dt.id} value={dt.id}>
                    {dt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="decision-target" className="form-label">
                {t('decisions.targetUnitLabel')}
              </label>
              <select
                id="decision-target"
                className="form-select w-full"
                value={targetEntityId}
                onChange={(e) => setTargetEntityId(e.target.value)}
              >
                <option value="">{t('decisions.targetUnitNone')}</option>
                {availableTargets.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="slider-grid">
              <div>
                <label htmlFor="decision-confidence" className="slider-label">
                  <span>{t('decisions.confidenceLabel')}:</span>
                  <span className="slider-value slider-value--cyan">{formatNum(confidence * 100, 0)}%</span>
                </label>
                <input
                  id="decision-confidence"
                  type="range"
                  min="0.1"
                  max="1.0"
                  step="0.05"
                  value={confidence}
                  aria-valuetext={`${Math.round(confidence * 100)}%`}
                  onChange={(e) => setConfidence(parseFloat(e.target.value))}
                />
              </div>
              <div>
                <label htmlFor="decision-quality" className="slider-label">
                  <span>{t('decisions.infoQualityLabel')}:</span>
                  <span className="slider-value slider-value--amber">{formatNum(infoQuality * 100, 0)}%</span>
                </label>
                <input
                  id="decision-quality"
                  type="range"
                  min="0.1"
                  max="1.0"
                  step="0.05"
                  value={infoQuality}
                  aria-valuetext={`${Math.round(infoQuality * 100)}%`}
                  onChange={(e) => setInfoQuality(parseFloat(e.target.value))}
                  style={{ accentColor: 'var(--amber)' }}
                />
              </div>
            </div>

            <div className="form-field">
              <label htmlFor="decision-rationale" className="form-label">
                {t('decisions.rationaleLabel')} ({t('common.required')})
              </label>
              <textarea
                id="decision-rationale"
                className="form-textarea"
                required
                aria-required="true"
                value={rationale}
                onChange={(e) => setRationale(e.target.value)}
                rows={3}
                placeholder={t('decisions.rationalePlaceholder')}
              />
            </div>

            {statusMsg && (
              <div
                role={statusMsg.kind === 'err' ? 'alert' : 'status'}
                className="status-toast"
                style={
                  statusMsg.kind === 'err'
                    ? { background: 'rgba(220,38,38,0.16)', borderColor: 'var(--red)', color: 'var(--red-bright)' }
                    : statusMsg.kind === 'warn'
                    ? { background: 'rgba(217,119,6,0.16)', borderColor: 'var(--amber)', color: 'var(--amber-bright)' }
                    : undefined
                }
              >
                {statusMsg.kind === 'ok' ? <ShieldCheck size={13} aria-hidden="true" /> : <AlertTriangle size={13} aria-hidden="true" />}
                <span>{statusMsg.text}</span>
              </div>
            )}

            <button type="submit" disabled={isSubmitting || !rationale.trim()} aria-busy={isSubmitting} className="btn btn--success">
              <SendHorizontal size={14} aria-hidden="true" />
              {isSubmitting ? t('decisions.submittingBtn') : t('decisions.commitBtn')}
            </button>
          </form>
        ) : (
          <div style={{ padding: 10, border: '1px solid var(--border)', borderRadius: 4, background: 'var(--bg-secondary)', fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>
            Observer role is restricted from issuing tactical orders. Authorized committed decisions appear below if permitted.
          </div>
        )}

        {/* Live Session Committed Orders Ledger */}
        <div style={{ marginTop: 6, borderTop: '1px solid var(--border)', paddingTop: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span className="form-label" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 5 }}>
              <ClipboardList size={12} color="var(--cyan-bright)" aria-hidden="true" />
              Active &amp; Committed Orders ({decisionsList.length})
            </span>
          </div>
          {decisionsList.length === 0 ? (
            <EmptyState
              title="No Orders Recorded Yet"
              description="Committed directives will log here immediately with tick timestamps and confidence scores."
            />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {decisionsList.slice(0, 8).map((d: any) => (
                <div
                  key={d.id}
                  style={{
                    padding: '8px 10px',
                    background: 'var(--bg-secondary)',
                    border: '1px solid var(--border)',
                    borderRadius: 4,
                    fontFamily: 'var(--font-mono)',
                    fontSize: 11,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 3 }}>
                    <strong style={{ color: 'var(--text-bright)' }}>{d.decision_type || d.decisionType}</strong>
                    <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                      <StatusBadge tone="ok">COMMITTED</StatusBadge>
                      <span style={{ color: 'var(--text-muted)' }}>T+{d.tick}</span>
                    </div>
                  </div>
                  <div style={{ color: 'var(--text-primary)', fontFamily: 'var(--font-body)', fontSize: 12, marginBottom: 3 }}>
                    {d.rationale}
                  </div>
                  <div style={{ color: 'var(--text-dim)', fontSize: 10, display: 'flex', justifyContent: 'space-between' }}>
                    <span>Issuer: {d.role}</span>
                    <span>Conf: {Math.round((d.confidence || 0) * 100)}%</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
