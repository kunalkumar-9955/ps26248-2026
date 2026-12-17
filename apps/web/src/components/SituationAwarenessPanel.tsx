import React, { useState } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { useLocale } from '../context/LocaleContext.js';
import { useAnnouncer } from '../context/AnnouncerContext.js';
import { Brain, Send, CheckCircle2, AlertTriangle } from 'lucide-react';
import { EmptyState, MetricTile, StatusBadge } from './ui/TacticalPrimitives.js';

export const SituationAwarenessPanel: React.FC = () => {
  const { activeProbes, respondToProbe, completedProbes, scheduledProbes, currentRole } = useSimulation();
  const { t } = useLocale();
  const { announce } = useAnnouncer();

  const [answer, setAnswer] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isDirector = currentRole === 'WHITE_CELL_DIRECTOR';
  const isObserver = currentRole === 'OBSERVER';
  const doneList = completedProbes ?? [];
  const pendingProbe = activeProbes[0];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingProbe || !answer.trim() || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await respondToProbe(pendingProbe.id, pendingProbe.question, pendingProbe.level || 1, answer);
      if (res?.error) throw new Error(res.error);
      setAnswer('');
      announce('SAGAT probe assessment recorded cleanly.', 'polite', 'SIM');
    } catch (err: any) {
      setErrorMsg(err?.message || t('probe.submitError'));
      announce(err?.message || t('probe.submitError'), 'assertive', 'ERROR');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="panel-header">
        <div className="panel-header-left">
          <Brain size={14} color="var(--cyan-bright)" aria-hidden="true" />
          <span>{t('tabs.saProbes')}</span>
        </div>
        <StatusBadge tone={activeProbes.length > 0 ? 'warn' : 'ok'}>
          PENDING: {activeProbes.length}
        </StatusBadge>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, padding: '8px 12px', background: 'var(--bg-primary)', borderBottom: '1px solid var(--border)' }}>
        <MetricTile label="Active Probes" value={activeProbes.length} tone={activeProbes.length > 0 ? 'warn' : 'neutral'} />
        <MetricTile label="Completed" value={doneList.length} tone={doneList.length > 0 ? 'ok' : 'neutral'} />
      </div>

      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {pendingProbe && !isObserver && !isDirector ? (
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 10, background: 'var(--bg-secondary)', border: '1px solid var(--amber)', borderRadius: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <StatusBadge tone="warn">ACTIVE SAGAT PROBE</StatusBadge>
              <span className="text-mono text-muted">T+{pendingProbe.triggerTick ?? 0}</span>
            </div>
            <div style={{ color: 'var(--text-bright)', fontWeight: 600, fontSize: 13 }}>{pendingProbe.question}</div>
            {errorMsg && (
              <div role="alert" style={{ color: 'var(--red-bright)', fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                <AlertTriangle size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                {errorMsg}
              </div>
            )}
            <label htmlFor="inline-probe-answer" className="form-label">
              {t('probe.answerLabel')}
            </label>
            <textarea
              id="inline-probe-answer"
              className="form-textarea"
              rows={3}
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              placeholder={t('probe.answerPlaceholder')}
            />
            <button type="submit" disabled={submitting || !answer.trim()} className="btn btn--execute" style={{ justifyContent: 'center' }}>
              <Send size={13} aria-hidden="true" />
              {t('probe.submitBtn')}
            </button>
          </form>
        ) : (
          <EmptyState
            icon={<Brain size={20} />}
            title={isDirector ? 'Instructor Probe Schedule Monitor' : 'No Active Freeze Probes Pending'}
            description={
              isDirector
                ? `${(scheduledProbes ?? []).length} probe checkpoint(s) configured in current exercise scenario.`
                : 'Situation awareness checks triggered during the exercise will appear here and in modal overlay.'
            }
          />
        )}

        {isDirector && (scheduledProbes ?? []).length > 0 && (
          <div>
            <div className="form-label">Scenario Scheduled SA Checkpoints</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {(scheduledProbes ?? []).map((p: any) => (
                <div key={p.id} style={{ padding: '7px 10px', background: 'var(--bg-secondary)', border: '1px solid var(--border)', borderRadius: 4, fontSize: 11, fontFamily: 'var(--font-mono)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--cyan-bright)', fontWeight: 700 }}>
                    <span>{p.label || p.id}</span>
                    <span>TRIGGER T+{p.triggerTick}</span>
                  </div>
                  <div style={{ color: 'var(--text-primary)', marginTop: 3 }}>{p.questions?.[0]?.text || p.question || 'SA Probe'}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {doneList.length > 0 && (
          <div>
            <div className="form-label">Completed Officer Responses ({doneList.length})</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {doneList.map((resp: any, idx: number) => (
                <div key={`${resp.id}-${idx}`} style={{ padding: '8px 10px', background: 'var(--bg-secondary)', border: '1px solid var(--border)', borderRadius: 4, fontSize: 11 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                    <span style={{ color: 'var(--green-bright)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <CheckCircle2 size={12} aria-hidden="true" /> Level {resp.level} · T+{resp.tick}
                    </span>
                    {resp.score !== undefined && (
                      <StatusBadge tone={resp.score >= 0.7 ? 'ok' : 'warn'}>Score: {Math.round(resp.score * 100)}%</StatusBadge>
                    )}
                  </div>
                  <div style={{ color: 'var(--text-muted)', marginBottom: 2 }}>{resp.question}</div>
                  <div style={{ color: 'var(--text-bright)' }}>{resp.responseText}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
