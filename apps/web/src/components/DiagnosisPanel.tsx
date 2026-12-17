import React, { useState, useMemo, useEffect } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { useLocale } from '../context/LocaleContext.js';
import { useAnnouncer } from '../context/AnnouncerContext.js';
import { ShieldAlert, CheckCircle, XCircle, Wrench, AlertTriangle } from 'lucide-react';
import { StatusBadge } from './ui/TacticalPrimitives.js';

const CAUSES = [
  { id: 'EW_JAMMING', label: 'Hostile Electronic Warfare (RF Jamming / Barrage)' },
  { id: 'CYBER_ATTACK', label: 'Tactical Cyber Intrusion (Spoofed Tracks / Protocol Poisoning)' },
  { id: 'PHYSICAL_DAMAGE', label: 'Kinetic Node Loss / Antenna Destruction / Severed Trunk' },
  { id: 'WEATHER_ATMOSPHERIC', label: 'Atmospheric Scintillation / Dust Storm / Ducting' },
];

export const DiagnosisPanel: React.FC = () => {
  const { submitDiagnosis, tacticalState, currentRole, queuedActions } = useSimulation();
  const { t } = useLocale();
  const { announce } = useAnnouncer();

  const [cause, setCause] = useState('EW_JAMMING');
  const [evidence, setEvidence] = useState('');
  const [remediation, setRemediation] = useState('');
  const [result, setResult] = useState<any | null>(null);
  const [errorMsg, setErrorMsg] = useState<{ text: string; kind: 'warn' | 'err' } | null>(null);
  const [loading, setLoading] = useState(false);

  const isObserver = currentRole === 'OBSERVER';

  useEffect(() => {
    if (errorMsg?.kind === 'warn') {
      const stillQueued = (queuedActions ?? []).some((a: any) => a.type === 'DIAGNOSIS' && a.status === 'QUEUED_LOCAL');
      if (!stillQueued) setErrorMsg(null);
    }
  }, [queuedActions, errorMsg]);
  const commLinks = tacticalState?.commLinks || [];

  const impactSummary = useMemo(() => {
    const downLinks = (commLinks as any[]).filter((l) => l.status === 'DOWN' || l.status === 'JAMMED');
    const degLinks = (commLinks as any[]).filter((l) => l.status === 'DEGRADED');
    const staleCount = (tacticalState?.beliefTracks || []).filter((tr: any) => tr.isStale || tr.isSpoofed).length;
    return { downCount: downLinks.length, degCount: degLinks.length, staleCount };
  }, [commLinks, tacticalState?.beliefTracks]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evidence.trim() || loading || isObserver) return;
    setLoading(true);
    setResult(null);
    setErrorMsg(null);
    try {
      const res = await submitDiagnosis({
        suspectedCause: cause as any,
        affectedSystems: ['VHF_FM_NET', 'PRIMARY_C2_DATALINK'],
        evidenceText: evidence,
        remediationAttempted: remediation || 'Shifted to secondary frequency agile mode',
      });
      if (res?.queuedLocally) {
        setErrorMsg({ text: t('common.queuedLocalNotice'), kind: 'warn' });
        announce(t('common.queuedLocalNotice'), 'assertive', 'ALERT');
        return;
      }
      if (res?.error) {
        throw new Error(res.error);
      }
      setResult(res);
      const outcomeMsg = res.isCorrect ? t('diagnosis.verifiedBadge') : t('diagnosis.incorrectBadge');
      announce(`${outcomeMsg}: ${res.feedback || ''}`, 'polite', 'ALERT');
    } catch (err: any) {
      const msg = err?.message ? `${t('diagnosis.submitError')} (${err.message})` : t('diagnosis.submitError');
      setErrorMsg({ text: msg, kind: 'err' });
      announce(msg, 'assertive', 'ERROR');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="panel-header">
        <div className="panel-header-left">
          <ShieldAlert size={14} color="var(--amber-bright)" aria-hidden="true" />
          <span>{t('diagnosis.title')}</span>
        </div>
        <StatusBadge tone="warn">{t('diagnosis.triageBadge')}</StatusBadge>
      </div>

      {/* Live Operational Impact Strip */}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '7px 12px', background: 'var(--bg-primary)', borderBottom: '1px solid var(--border)', fontFamily: 'var(--font-mono)', fontSize: 11 }}>
        <StatusBadge tone={impactSummary.downCount > 0 ? 'critical' : 'ok'}>DOWN LINKS: {impactSummary.downCount}</StatusBadge>
        <StatusBadge tone={impactSummary.degCount > 0 ? 'warn' : 'ok'}>DEGRADED: {impactSummary.degCount}</StatusBadge>
        <StatusBadge tone={impactSummary.staleCount > 0 ? 'warn' : 'info'}>STALE/SPOOFED TRACKS: {impactSummary.staleCount}</StatusBadge>
      </div>

      {isObserver ? (
        <div style={{ padding: 14, fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>
          Observer role is read-only. Active communication interference counts appear above.
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="diag-form">
          <div className="form-field">
            <label htmlFor="diag-cause" className="form-label">
              {t('diagnosis.causeLabel')}
            </label>
            <select
              id="diag-cause"
              className="form-select w-full"
              value={cause}
              onChange={(e) => setCause(e.target.value)}
            >
              {CAUSES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field">
            <label htmlFor="diag-evidence" className="form-label">
              {t('diagnosis.evidenceLabel')} ({t('common.required')})
            </label>
            <textarea
              id="diag-evidence"
              className="form-textarea"
              required
              aria-required="true"
              value={evidence}
              onChange={(e) => setEvidence(e.target.value)}
              rows={3}
              placeholder={t('diagnosis.evidencePlaceholder')}
            />
          </div>

          <div className="form-field">
            <label htmlFor="diag-remediation" className="form-label">
              {t('diagnosis.remediationLabel')}
            </label>
            <input
              id="diag-remediation"
              type="text"
              className="form-input w-full"
              value={remediation}
              onChange={(e) => setRemediation(e.target.value)}
              placeholder={t('diagnosis.remediationPlaceholder')}
            />
          </div>

          {errorMsg && (
            <div
              role={errorMsg.kind === 'err' ? 'alert' : 'status'}
              style={{
                display: 'flex',
                gap: 8,
                padding: '8px 10px',
                borderRadius: 4,
                border: `1px solid ${errorMsg.kind === 'warn' ? 'var(--amber)' : 'var(--red)'}`,
                background: errorMsg.kind === 'warn' ? 'rgba(217,119,6,0.16)' : 'rgba(220,38,38,0.14)',
                color: errorMsg.kind === 'warn' ? 'var(--amber-bright)' : 'var(--red-bright)',
                fontFamily: 'var(--font-mono)',
                fontSize: 11,
              }}
            >
              <AlertTriangle size={14} style={{ flexShrink: 0 }} aria-hidden="true" />
              <span>{errorMsg.text}</span>
            </div>
          )}

          {result && (
            <div
              role="status"
              style={{
                display: 'flex',
                gap: 8,
                padding: '8px 10px',
                borderRadius: 4,
                border: '1px solid',
                fontSize: 11,
                fontFamily: 'var(--font-mono)',
                alignItems: 'flex-start',
                background: result.isCorrect ? 'rgba(16,185,129,0.14)' : 'rgba(220,38,38,0.14)',
                borderColor: result.isCorrect ? 'rgba(52,211,153,0.5)' : 'rgba(248,113,113,0.5)',
                color: result.isCorrect ? 'var(--green-bright)' : 'var(--red-bright)',
              }}
            >
              {result.isCorrect ? (
                <CheckCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
              ) : (
                <XCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
              )}
              <div>
                <div style={{ fontFamily: 'var(--font-tactical)', fontWeight: 700, marginBottom: 2 }}>
                  {result.isCorrect ? `✓ ${t('diagnosis.verifiedBadge')}` : `✕ ${t('diagnosis.incorrectBadge')}`}
                </div>
                <div>{result.feedback}</div>
              </div>
            </div>
          )}

          <button type="submit" disabled={loading || !evidence.trim()} aria-busy={loading} className="btn btn--success" style={{ marginTop: 'auto' }}>
            <Wrench size={13} aria-hidden="true" />
            {loading ? t('diagnosis.submittingBtn') : t('diagnosis.submitBtn')}
          </button>
        </form>
      )}
    </div>
  );
};
