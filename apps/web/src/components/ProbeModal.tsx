import React, { useState, useEffect } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { useLocale } from '../context/LocaleContext.js';
import { useAnnouncer } from '../context/AnnouncerContext.js';
import { ShieldAlert, Clock, Send, AlertTriangle } from 'lucide-react';

export const ProbeModal: React.FC = () => {
  const { activeProbes, respondToProbe } = useSimulation();
  const { t } = useLocale();
  const { announce } = useAnnouncer();

  const [answer, setAnswer] = useState('');
  const [timeLeft, setTimeLeft] = useState(30);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const currentProbe = activeProbes[0];

  useEffect(() => {
    if (!currentProbe) return;
    setTimeLeft(30);
    setAnswer('');
    setErrorMsg(null);
    const timer = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          return 0;
        }
        if (prev === 11) {
          announce(`${t('probe.timerRemaining')}: 10s`, 'assertive', 'ALERT');
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [currentProbe, announce, t]);

  if (!currentProbe) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!answer.trim() || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await respondToProbe(currentProbe.id, currentProbe.question, currentProbe.level || 1, answer);
      if (res?.error) {
        throw new Error(res.error);
      }
    } catch (err: any) {
      const msg = err?.message ? `${t('probe.submitError')} (${err.message})` : t('probe.submitError');
      setErrorMsg(msg);
      announce(msg, 'assertive', 'ERROR');
      // Preserves typed answer safely for retry
    } finally {
      setSubmitting(false);
    }
  };

  const levelName =
    currentProbe.level === 1 ? t('probe.level1') : currentProbe.level === 2 ? t('probe.level2') : t('probe.level3');

  const timerPct = (timeLeft / 30) * 100;
  const timerColor = timeLeft > 15 ? 'var(--cyan-bright)' : timeLeft > 8 ? 'var(--amber-bright)' : 'var(--red-bright)';

  return (
    <div className="modal-backdrop">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="probe-modal-title"
        className="modal-box probe-box"
        style={{
          border: '1px solid var(--border-amber)',
          boxShadow: 'var(--shadow-modal)',
        }}
      >
        <div
          className="modal-header"
          style={{
            background: 'var(--bg-surface)',
            borderBottom: '1px solid var(--border-amber)',
          }}
        >
          <div id="probe-modal-title" className="modal-title" style={{ color: 'var(--amber-bright)' }}>
            <ShieldAlert size={18} aria-hidden="true" />
            {t('probe.title')}
          </div>
          <div
            aria-label={`${t('probe.timerRemaining')}: ${timeLeft} seconds`}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              fontFamily: 'var(--font-mono)',
              fontSize: 13,
              fontWeight: 700,
              color: timerColor,
              background: 'rgba(0,0,0,0.45)',
              border: '1px solid currentColor',
              borderRadius: 4,
              padding: '4px 10px',
            }}
          >
            <Clock size={13} aria-hidden="true" />
            00:{String(timeLeft).padStart(2, '0')}
          </div>
        </div>

        <form onSubmit={handleSubmit} style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="probe-timer" role="progressbar" aria-valuenow={timeLeft} aria-valuemin={0} aria-valuemax={30}>
            <div className="probe-timer-bar" style={{ width: `${timerPct}%`, background: timerColor }} />
          </div>

          <div
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 10,
              color: 'var(--cyan-bright)',
              letterSpacing: '0.1em',
              textTransform: 'uppercase',
            }}
          >
            {levelName}
          </div>

          <div
            style={{
              padding: '12px 14px',
              background: 'rgba(4,8,16,0.92)',
              border: '1px solid var(--border-bright)',
              borderRadius: 'var(--radius)',
              fontFamily: 'var(--font-tactical)',
              fontSize: 14,
              color: 'var(--text-bright)',
              lineHeight: 1.5,
            }}
          >
            {currentProbe.question}
          </div>

          {errorMsg && (
            <div
              role="alert"
              style={{
                padding: '8px 10px',
                background: 'rgba(239,68,68,0.16)',
                border: '1px solid var(--red)',
                borderRadius: 4,
                color: 'var(--red-bright)',
                fontFamily: 'var(--font-mono)',
                fontSize: 11,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <AlertTriangle size={14} aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="form-field">
            <label htmlFor="probe-answer-input" className="form-label">
              {t('probe.answerLabel')} ({t('common.required')})
            </label>
            <textarea
              id="probe-answer-input"
              autoFocus
              required
              aria-required="true"
              className="form-textarea"
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              rows={3}
              placeholder={t('probe.answerPlaceholder')}
              style={{ borderColor: 'rgba(245,158,11,0.4)' }}
            />
          </div>

          <button
            type="submit"
            disabled={submitting || !answer.trim()}
            aria-busy={submitting}
            className="btn btn--success"
            style={{
              background: 'rgba(245,158,11,0.2)',
              borderColor: 'rgba(245,158,11,0.5)',
              color: 'var(--amber-bright)',
            }}
          >
            <Send size={13} aria-hidden="true" /> {t('probe.submitBtn')}
          </button>
        </form>
      </div>
    </div>
  );
};
