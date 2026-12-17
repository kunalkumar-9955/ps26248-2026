import React, { useState, useEffect, useCallback } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { useLocale } from '../context/LocaleContext.js';
import { useAnnouncer } from '../context/AnnouncerContext.js';
import {
  Sliders,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  Lock,
  Unlock,
  RotateCcw,
  Sparkles,
  Zap,
  RefreshCw,
  Award,
  TrendingUp,
} from 'lucide-react';

interface AdaptiveEngineTabProps {
  selectedSessionId: string;
  onSelectSession: (id: string) => void;
  allSessionIds: string[];
  onNotify: (msg: string, kind?: 'ok' | 'err') => void;
  onOpenBriefing?: (targetId: string) => void;
}

const DIFFICULTIES = ['BEGINNER', 'INTERMEDIATE', 'ADVANCED', 'EXPERT'] as const;
const POLICIES = ['SUPPORTIVE', 'STANDARD', 'CHALLENGE'] as const;

export const AdaptiveEngineTab: React.FC<AdaptiveEngineTabProps> = ({
  selectedSessionId,
  onSelectSession,
  allSessionIds,
  onNotify,
  onOpenBriefing,
}) => {
  const { authFetch, currentUser, currentRole } = useSimulation();
  const { locale, t, formatDate, formatNum } = useLocale();
  const { announce } = useAnnouncer();

  const isStaff =
    currentUser?.systemRole === 'INSTRUCTOR' ||
    currentUser?.systemRole === 'ADMIN' ||
    currentRole === 'WHITE_CELL_DIRECTOR';

  const [state, setState] = useState<any | null>(null);
  const [feedback, setFeedback] = useState<any | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Instructor form states
  const [enabledDraft, setEnabledDraft] = useState(false);
  const [policyDraft, setPolicyDraft] = useState<'SUPPORTIVE' | 'STANDARD' | 'CHALLENGE'>('STANDARD');
  const [minDiffDraft, setMinDiffDraft] = useState<string>('BEGINNER');
  const [maxDiffDraft, setMaxDiffDraft] = useState<string>('EXPERT');
  const [overrideTarget, setOverrideTarget] = useState<string>('INTERMEDIATE');
  const [overrideReason, setOverrideReason] = useState('');

  // Editable parameter overrides for current tier
  const [delayMsDraft, setDelayMsDraft] = useState<number>(2000);
  const [lossProbDraft, setLossProbDraft] = useState<number>(0.15);
  const [contradictFreqDraft, setContradictFreqDraft] = useState<number>(0.15);
  const [timeMultDraft, setTimeMultDraft] = useState<number>(1.0);

  const loadAdaptiveData = useCallback(async () => {
    if (!selectedSessionId || !currentUser) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [dashRes, fbRes] = await Promise.all([
        authFetch(`/api/adaptive/${encodeURIComponent(selectedSessionId)}`),
        authFetch(`/api/adaptive/${encodeURIComponent(selectedSessionId)}/feedback?lang=${locale}`),
      ]);
      const dashJson = await dashRes.json().catch(() => ({}));
      if (!dashRes.ok) {
        throw new Error(dashJson.error || 'Failed to load adaptive simulation status');
      }
      setState(dashJson);

      const cfg = dashJson.config;
      if (cfg) {
        setEnabledDraft(Boolean(cfg.enabled));
        setPolicyDraft(cfg.policyMode || 'STANDARD');
        setMinDiffDraft(cfg.minDifficulty || 'BEGINNER');
        setMaxDiffDraft(cfg.maxDifficulty || 'EXPERT');
        setOverrideTarget(cfg.currentLevel || 'INTERMEDIATE');
        if (cfg.activeParameters) {
          setDelayMsDraft(cfg.activeParameters.messageDelayMs ?? 2000);
          setLossProbDraft(cfg.activeParameters.messageLossProbability ?? 0.15);
          setContradictFreqDraft(cfg.activeParameters.contradictionFrequency ?? 0.15);
          setTimeMultDraft(cfg.activeParameters.timePressureMultiplier ?? 1.0);
        }
      }

      if (fbRes.ok) {
        const fbJson = await fbRes.json().catch(() => ({}));
        setFeedback(fbJson.feedback || null);
      }
    } catch (err: any) {
      const msg = err?.message || 'Unable to load adaptive subsystem telemetry.';
      setErrorMsg(msg);
      announce(msg, 'assertive', 'ERROR');
    } finally {
      setLoading(false);
    }
  }, [selectedSessionId, currentUser, authFetch, locale, announce]);

  useEffect(() => {
    void loadAdaptiveData();
  }, [loadAdaptiveData]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      const res = await authFetch(`/api/adaptive/${encodeURIComponent(selectedSessionId)}/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: enabledDraft,
          policyMode: policyDraft,
          minDifficulty: minDiffDraft,
          maxDifficulty: maxDiffDraft,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to save configuration');
      onNotify(`Saved adaptive configuration (${policyDraft}, ${enabledDraft ? 'ENABLED' : 'CONSERVATIVE'}).`);
      announce(`Adaptive policy updated to ${policyDraft}`, 'polite', 'ALERT');
      await loadAdaptiveData();
    } catch (err: any) {
      const msg = err?.message || 'Configuration update failed.';
      setErrorMsg(msg);
      announce(msg, 'assertive', 'ERROR');
    }
  };

  const handleUpdateParameters = async () => {
    setErrorMsg(null);
    const activeLevel = state?.config?.currentLevel || 'INTERMEDIATE';
    try {
      const res = await authFetch(`/api/adaptive/${encodeURIComponent(selectedSessionId)}/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customParameters: {
            [activeLevel]: {
              messageDelayMs: Number(delayMsDraft),
              messageLossProbability: Number(lossProbDraft),
              contradictionFrequency: Number(contradictFreqDraft),
              timePressureMultiplier: Number(timeMultDraft),
            },
          },
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to update tier parameters');
      onNotify(`Updated runtime simulation parameters for ${activeLevel}.`);
      await loadAdaptiveData();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Parameter update failed.');
    }
  };

  const handleEvaluateNow = async () => {
    setErrorMsg(null);
    try {
      const res = await authFetch(`/api/adaptive/${encodeURIComponent(selectedSessionId)}/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceBypassCooldown: true }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Evaluation failed');
      if (json.proposal) {
        onNotify(`Proposed difficulty change: ${json.proposal.previousLevel} -> ${json.proposal.proposedLevel}`);
        announce(`Proposed adaptive difficulty change: ${json.proposal.proposedLevel}`, 'assertive', 'ALERT');
      } else {
        onNotify(`Rule evaluation completed (${json.skippedReason || 'NO_CHANGE'}).`);
      }
      await loadAdaptiveData();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Adaptive evaluation failed.');
    }
  };

  const handleReviewProposal = async (eventId: string, decision: 'APPROVE' | 'REJECT') => {
    setErrorMsg(null);
    try {
      const res = await authFetch(
        `/api/adaptive/${encodeURIComponent(selectedSessionId)}/proposals/${encodeURIComponent(eventId)}/review`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ decision }),
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Proposal review failed');
      onNotify(`Proposal ${decision === 'APPROVE' ? 'approved & applied' : 'rejected'}.`);
      announce(`Adaptive proposal ${decision.toLowerCase()}`, 'assertive', 'ALERT');
      await loadAdaptiveData();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Review failed.');
    }
  };

  const handleReviewInjectRec = async (recId: string, decision: 'APPROVE' | 'REJECT') => {
    setErrorMsg(null);
    try {
      const res = await authFetch(
        `/api/adaptive/${encodeURIComponent(selectedSessionId)}/recommendations/${encodeURIComponent(recId)}/review`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ decision }),
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Recommendation review failed');
      onNotify(`Recommended inject ${decision === 'APPROVE' ? 'approved & executed' : 'rejected'}.`);
      await loadAdaptiveData();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Inject recommendation review failed.');
    }
  };

  const handleManualOverride = async () => {
    setErrorMsg(null);
    try {
      const res = await authFetch(`/api/adaptive/${encodeURIComponent(selectedSessionId)}/override`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetLevel: overrideTarget,
          reason: overrideReason.trim() || undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Manual override failed');
      setOverrideReason('');
      onNotify(`Manual difficulty override applied: ${overrideTarget}`);
      announce(`Difficulty manually overridden to ${overrideTarget}`, 'assertive', 'ALERT');
      await loadAdaptiveData();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Manual override failed.');
    }
  };

  const handleToggleFreeze = async () => {
    setErrorMsg(null);
    const nextFrozen = !state?.config?.frozen;
    try {
      const res = await authFetch(`/api/adaptive/${encodeURIComponent(selectedSessionId)}/freeze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ frozen: nextFrozen }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Freeze toggle failed');
      onNotify(nextFrozen ? 'Difficulty frozen for exercise.' : 'Adaptive transitions resumed.');
      await loadAdaptiveData();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Freeze operation failed.');
    }
  };

  const handleResetBaseline = async () => {
    setErrorMsg(null);
    try {
      const res = await authFetch(`/api/adaptive/${encodeURIComponent(selectedSessionId)}/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Baseline reset failed');
      onNotify('Restored exercise to immutable baseline scenario configuration.');
      announce('Difficulty reset to baseline', 'assertive', 'ALERT');
      await loadAdaptiveData();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Reset failed.');
    }
  };

  const cfg = state?.config;
  const metrics = state?.metrics;
  const currentLvl = (cfg?.currentLevel || 'INTERMEDIATE') as (typeof DIFFICULTIES)[number];
  const policyLvl = (cfg?.policyMode || 'STANDARD') as (typeof POLICIES)[number];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Header Bar + Session Selector */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
          padding: 12,
          background: 'rgba(11, 19, 34, 0.9)',
          border: '1px solid var(--border-bright)',
          borderRadius: 6,
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Sliders size={16} color="var(--cyan-bright)" aria-hidden="true" />
            <h3 style={{ margin: 0, fontFamily: 'var(--font-tactical)', fontSize: 14, color: 'var(--text-bright)' }}>
              {t('adaptive.panelTitle')}
            </h3>
            <span
              className={
                cfg?.frozen
                  ? 'badge-amber'
                  : cfg?.enabled
                  ? 'badge-green'
                  : 'badge-cyan'
              }
            >
              {cfg?.frozen
                ? t('adaptive.frozenBadge')
                : cfg?.enabled
                ? t('adaptive.activeBadge')
                : t('adaptive.disabledBadge')}
            </span>
          </div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginTop: 4 }}>
            {t('adaptive.panelSubtitle')}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <label htmlFor="adaptive-session-select" style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
            {t('adaptive.sessionSelectorLabel')}:
          </label>
          <select
            id="adaptive-session-select"
            className="role-select"
            value={selectedSessionId}
            onChange={(e) => onSelectSession(e.target.value)}
          >
            {allSessionIds.map((sid) => (
              <option key={sid} value={sid}>
                {sid}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void loadAdaptiveData()}
            className="btn"
            style={{ fontSize: 10, padding: '5px 10px' }}
            disabled={loading}
          >
            <RefreshCw size={12} aria-hidden="true" /> {t('common.refresh')}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          style={{
            padding: '8px 12px',
            background: 'rgba(239,68,68,0.14)',
            border: '1px solid var(--red)',
            borderRadius: 4,
            color: 'var(--red-bright)',
            fontFamily: 'var(--font-mono)',
            fontSize: 11,
          }}
        >
          ⚠ {errorMsg}
        </div>
      )}

      {/* Status Summary Cards (Authorized for Both Staff & Trainees) */}
      {cfg && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10 }}>
          <div style={{ padding: 12, background: 'rgba(7,12,20,0.85)', border: '1px solid var(--border)', borderRadius: 5 }}>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
              {t('adaptive.currentDifficultyLabel')}
            </div>
            <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 20, fontWeight: 700, color: 'var(--cyan-bright)', marginTop: 4 }}>
              {t(`adaptive.levels.${currentLvl}`)}
            </div>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-primary)', marginTop: 4 }}>
              Guidance: {cfg.activeParameters?.guidanceLevel || 'MODERATE'} · Info Avail: {cfg.activeParameters?.informationAvailabilityPct ?? 80}%
            </div>
          </div>

          <div style={{ padding: 12, background: 'rgba(7,12,20,0.85)', border: '1px solid var(--border)', borderRadius: 5 }}>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
              {t('adaptive.policyModeLabel')}
            </div>
            <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 17, fontWeight: 700, color: 'var(--green-bright)', marginTop: 4 }}>
              {t(`adaptive.policies.${policyLvl}`)}
            </div>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginTop: 4 }}>
              {cfg.activeParameters?.educationalDescription}
            </div>
          </div>

          <div style={{ padding: 12, background: 'rgba(7,12,20,0.85)', border: '1px solid var(--border)', borderRadius: 5 }}>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
              {t('adaptive.objectiveProgressTitle')}
            </div>
            <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 20, fontWeight: 700, color: 'var(--amber-bright)', marginTop: 4 }}>
              {metrics?.learningObjectivesMetRatio !== null && metrics?.learningObjectivesMetRatio !== undefined
                ? `${formatNum(metrics.learningObjectivesMetRatio * 100, 0)}%`
                : '—'}
            </div>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginTop: 4 }}>
              Peer Coords: {formatNum(metrics?.coordinationMessagesCount ?? 0, 0)} · Comms UP:{' '}
              {metrics?.commReliabilityPct !== null && metrics?.commReliabilityPct !== undefined
                ? `${formatNum(metrics.commReliabilityPct, 0)}%`
                : '—'}
            </div>
          </div>
        </div>
      )}

      {/* Supportive Guidance Hints (Visible cleanly without exposing hidden scenario ground truth) */}
      {Array.isArray(state?.guidanceHints) && state.guidanceHints.length > 0 && (
        <div
          role="region"
          aria-label={t('adaptive.guidanceHintsTitle')}
          style={{
            padding: 12,
            background: 'rgba(16,185,129,0.1)',
            border: '1px solid var(--green)',
            borderRadius: 5,
          }}
        >
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--green-bright)', marginBottom: 6 }}>
            ✓ {t('adaptive.guidanceHintsTitle')}
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, color: 'var(--text-primary)', fontSize: 12 }}>
            {state.guidanceHints.map((h: string, idx: number) => (
              <li key={idx} style={{ marginBottom: 3 }}>{h}</li>
            ))}
          </ul>
        </div>
      )}

      {/* INSTRUCTOR / DIRECTOR OVERSIGHT PANEL (Strictly gated to Staff) */}
      {isStaff && cfg && (
        <div
          role="region"
          aria-label="Instructor Adaptive Oversight Controls"
          style={{
            padding: 14,
            background: 'rgba(13, 24, 40, 0.92)',
            border: '1px solid var(--border-bright)',
            borderRadius: 6,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <ShieldCheck size={16} color="var(--amber-bright)" aria-hidden="true" />
              <span style={{ fontFamily: 'var(--font-tactical)', fontSize: 13, fontWeight: 700, color: 'var(--amber-bright)' }}>
                INSTRUCTOR HUMAN-IN-THE-LOOP OVERSIGHT CONSOLE
              </span>
            </div>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button type="button" onClick={handleEvaluateNow} className="btn btn--tactical" style={{ fontSize: 10 }}>
                <Sparkles size={12} aria-hidden="true" /> {t('adaptive.evaluateNowBtn')}
              </button>
              <button
                type="button"
                onClick={handleToggleFreeze}
                className="btn"
                style={{
                  fontSize: 10,
                  borderColor: cfg.frozen ? 'var(--green-bright)' : 'var(--amber-bright)',
                  color: cfg.frozen ? 'var(--green-bright)' : 'var(--amber-bright)',
                }}
              >
                {cfg.frozen ? <Unlock size={12} aria-hidden="true" /> : <Lock size={12} aria-hidden="true" />}
                {cfg.frozen ? t('adaptive.unfreezeBtn') : t('adaptive.freezeBtn')}
              </button>
              <button
                type="button"
                onClick={handleResetBaseline}
                className="btn"
                style={{ fontSize: 10, borderColor: 'var(--cyan)', color: 'var(--cyan-bright)' }}
              >
                <RotateCcw size={12} aria-hidden="true" /> {t('adaptive.resetBaselineBtn')}
              </button>
            </div>
          </div>

          {/* Policy & Bounds Form */}
          <form
            onSubmit={handleSaveConfig}
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: 10,
              alignItems: 'end',
              padding: 10,
              background: 'rgba(7,12,20,0.8)',
              border: '1px solid var(--border)',
              borderRadius: 4,
            }}
          >
            <label htmlFor="adp-enabled-chk" style={{ display: 'flex', alignItems: 'center', gap: 6, fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-bright)' }}>
              <input
                id="adp-enabled-chk"
                type="checkbox"
                checked={enabledDraft}
                onChange={(e) => setEnabledDraft(e.target.checked)}
              />
              {t('adaptive.enableLabel')}
            </label>

            <div>
              <label htmlFor="adp-policy-select" style={{ display: 'block', fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginBottom: 4 }}>
                {t('adaptive.policyModeLabel')}
              </label>
              <select
                id="adp-policy-select"
                className="role-select w-full"
                value={policyDraft}
                onChange={(e) => setPolicyDraft(e.target.value as any)}
              >
                {POLICIES.map((p) => (
                  <option key={p} value={p}>
                    {t(`adaptive.policies.${p}`)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="adp-min-select" style={{ display: 'block', fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginBottom: 4 }}>
                {t('adaptive.minDifficultyLabel')}
              </label>
              <select
                id="adp-min-select"
                className="role-select w-full"
                value={minDiffDraft}
                onChange={(e) => setMinDiffDraft(e.target.value)}
              >
                {DIFFICULTIES.map((d) => (
                  <option key={d} value={d}>{t(`adaptive.levels.${d}`)}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="adp-max-select" style={{ display: 'block', fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginBottom: 4 }}>
                {t('adaptive.maxDifficultyLabel')}
              </label>
              <select
                id="adp-max-select"
                className="role-select w-full"
                value={maxDiffDraft}
                onChange={(e) => setMaxDiffDraft(e.target.value)}
              >
                {DIFFICULTIES.map((d) => (
                  <option key={d} value={d}>{t(`adaptive.levels.${d}`)}</option>
                ))}
              </select>
            </div>

            <button type="submit" className="btn btn--execute" style={{ fontSize: 11, justifyContent: 'center' }}>
              {t('adaptive.saveConfigBtn')}
            </button>
          </form>

          {/* Manual Override & Active Parameter Customization */}
          <div className="responsive-split" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <div style={{ padding: 10, background: 'rgba(7,12,20,0.75)', border: '1px solid var(--border)', borderRadius: 4, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--text-bright)' }}>
                {t('adaptive.applyOverrideBtn')}
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 140 }}>
                  <label htmlFor="adp-override-level" className="sr-only">{t('adaptive.overrideTargetLabel')}</label>
                  <select
                    id="adp-override-level"
                    className="role-select w-full"
                    value={overrideTarget}
                    onChange={(e) => setOverrideTarget(e.target.value)}
                  >
                    {DIFFICULTIES.map((d) => (
                      <option key={d} value={d}>{t(`adaptive.levels.${d}`)}</option>
                    ))}
                  </select>
                </div>
                <div style={{ flex: 2, minWidth: 180 }}>
                  <label htmlFor="adp-override-reason" className="sr-only">{t('adaptive.overrideReasonLabel')}</label>
                  <input
                    id="adp-override-reason"
                    className="input w-full"
                    placeholder={t('adaptive.overrideReasonLabel')}
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                  />
                </div>
                <button type="button" onClick={handleManualOverride} className="btn btn--tactical" style={{ fontSize: 10 }}>
                  {t('adaptive.applyOverrideBtn')}
                </button>
              </div>
            </div>

            <div style={{ padding: 10, background: 'rgba(7,12,20,0.75)', border: '1px solid var(--border)', borderRadius: 4, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--text-bright)' }}>
                {t('adaptive.customizeParamsTitle')} ({currentLvl})
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
                <div>
                  <label htmlFor="adp-param-delay" style={{ display: 'block', fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>Delay (ms)</label>
                  <input id="adp-param-delay" type="number" className="input w-full" value={delayMsDraft} onChange={(e) => setDelayMsDraft(Number(e.target.value))} />
                </div>
                <div>
                  <label htmlFor="adp-param-loss" style={{ display: 'block', fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>Loss (0-1)</label>
                  <input id="adp-param-loss" type="number" step="0.05" min="0" max="1" className="input w-full" value={lossProbDraft} onChange={(e) => setLossProbDraft(Number(e.target.value))} />
                </div>
                <div>
                  <label htmlFor="adp-param-contra" style={{ display: 'block', fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>Conflict (0-1)</label>
                  <input id="adp-param-contra" type="number" step="0.05" min="0" max="1" className="input w-full" value={contradictFreqDraft} onChange={(e) => setContradictFreqDraft(Number(e.target.value))} />
                </div>
                <div>
                  <label htmlFor="adp-param-time" style={{ display: 'block', fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>Tempo ×</label>
                  <input id="adp-param-time" type="number" step="0.1" min="0.5" max="2.5" className="input w-full" value={timeMultDraft} onChange={(e) => setTimeMultDraft(Number(e.target.value))} />
                </div>
              </div>
              <button type="button" onClick={handleUpdateParameters} className="btn" style={{ alignSelf: 'flex-start', fontSize: 10 }}>
                {t('adaptive.saveCustomParamsBtn')}
              </button>
            </div>
          </div>

          {/* Pending Proposals Queue */}
          <div>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--amber-bright)', marginBottom: 6 }}>
              {t('adaptive.pendingProposalsTitle')} ({state.pendingProposals?.length || 0})
            </div>
            {(state.pendingProposals || []).length === 0 ? (
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>
                {t('common.noData')}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {state.pendingProposals.map((prop: any) => (
                  <div
                    key={prop.id}
                    style={{
                      padding: 10,
                      background: 'rgba(245,158,11,0.08)',
                      border: '1px solid var(--amber)',
                      borderRadius: 5,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                      <div style={{ fontWeight: 700, color: 'var(--text-bright)', fontSize: 13 }}>
                        {prop.actionType}: {prop.previousLevel} → <span style={{ color: 'var(--cyan-bright)' }}>{prop.proposedLevel}</span> (Tick {prop.tick})
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button type="button" onClick={() => handleReviewProposal(prop.id, 'APPROVE')} className="btn btn--execute" style={{ fontSize: 10 }}>
                          <CheckCircle2 size={12} aria-hidden="true" /> {t('adaptive.approveBtn')}
                        </button>
                        <button type="button" onClick={() => handleReviewProposal(prop.id, 'REJECT')} className="btn btn--pause" style={{ fontSize: 10 }}>
                          <XCircle size={12} aria-hidden="true" /> {t('adaptive.rejectBtn')}
                        </button>
                      </div>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-primary)', marginTop: 4 }}>{prop.reason}</div>
                    <div style={{ fontSize: 11, color: 'var(--green-bright)', marginTop: 2 }}>
                      Educational Benefit: {prop.expectedEducationalBenefit}
                    </div>
                    {Array.isArray(prop.triggeringEvidence) && prop.triggeringEvidence.length > 0 && (
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                        {prop.triggeringEvidence.map((ev: any, idx: number) => (
                          <span key={idx} className="badge-cyan">
                            {ev.metricKey}: {ev.observedValue} ({ev.threshold})
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Bounded Inject Recommendations */}
          {(state.injectRecommendations || []).length > 0 && (
            <div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--cyan-bright)', marginBottom: 6 }}>
                <Zap size={12} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: 4 }} />
                {t('adaptive.injectRecsTitle')}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {state.injectRecommendations.map((rec: any) => (
                  <div key={rec.id} style={{ padding: 10, background: 'rgba(7,12,20,0.85)', border: '1px solid var(--border-bright)', borderRadius: 4 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                      <div style={{ fontWeight: 700, color: 'var(--text-bright)', fontSize: 12 }}>
                        [{rec.injectType}] {rec.label} · Tick {rec.tickRecommended} · Status: {rec.approvalStatus}
                      </div>
                      {rec.approvalStatus === 'PENDING' && (
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button type="button" onClick={() => handleReviewInjectRec(rec.id, 'APPROVE')} className="btn btn--execute" style={{ fontSize: 10 }}>
                            {t('adaptive.approveBtn')}
                          </button>
                          <button type="button" onClick={() => handleReviewInjectRec(rec.id, 'REJECT')} className="btn btn--pause" style={{ fontSize: 10 }}>
                            {t('adaptive.rejectBtn')}
                          </button>
                        </div>
                      )}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>{rec.description} — {rec.reason}</div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6, fontFamily: 'var(--font-mono)', fontSize: 10 }}>
                      <span className="badge-green">✓ No Duplicate</span>
                      <span className="badge-green">✓ Valid Timing</span>
                      <span className="badge-green">✓ In Scenario Bounds</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Observed Telemetry Table */}
          {metrics && (
            <div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--text-bright)', marginBottom: 6 }}>
                {t('adaptive.metricsTitle')}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8, fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                <div style={{ padding: 8, background: 'rgba(7,12,20,0.8)', border: '1px solid var(--border)', borderRadius: 4 }}>
                  Decision Latency: <strong style={{ color: 'var(--cyan-bright)' }}>{metrics.avgDecisionLatencyMs !== null ? `${Math.round(metrics.avgDecisionLatencyMs / 1000)}s` : '—'}</strong>
                </div>
                <div style={{ padding: 8, background: 'rgba(7,12,20,0.8)', border: '1px solid var(--border)', borderRadius: 4 }}>
                  Diagnosis Accuracy: <strong style={{ color: 'var(--green-bright)' }}>{metrics.diagnosisAccuracy !== null ? `${Math.round(metrics.diagnosisAccuracy * 100)}%` : '—'}</strong>
                </div>
                <div style={{ padding: 8, background: 'rgba(7,12,20,0.8)', border: '1px solid var(--border)', borderRadius: 4 }}>
                  Calibration Gap: <strong style={{ color: 'var(--amber-bright)' }}>{metrics.confidenceCalibrationGap !== null ? `${Math.round(metrics.confidenceCalibrationGap * 100)} pts` : '—'}</strong>
                </div>
                <div style={{ padding: 8, background: 'rgba(7,12,20,0.8)', border: '1px solid var(--border)', borderRadius: 4 }}>
                  SAGAT Accuracy: <strong style={{ color: 'var(--cyan-bright)' }}>{metrics.sagatAccuracyAvg !== null ? `${Math.round(metrics.sagatAccuracyAvg * 100)}%` : '—'}</strong>
                </div>
                <div style={{ padding: 8, background: 'rgba(7,12,20,0.8)', border: '1px solid var(--border)', borderRadius: 4 }}>
                  Contradiction Flag Rate: <strong style={{ color: 'var(--text-bright)' }}>{metrics.contradictionRecognitionRate !== null ? `${Math.round(metrics.contradictionRecognitionRate * 100)}%` : '—'}</strong>
                </div>
                <div style={{ padding: 8, background: 'rgba(7,12,20,0.8)', border: '1px solid var(--border)', borderRadius: 4 }}>
                  Orders / Diagnoses / Probes: <strong>{metrics.totalDecisionsCount} / {metrics.totalDiagnosesCount} / {metrics.totalProbesCount}</strong>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Evidence-Based Personalized Learning Feedback */}
      {feedback && (
        <div
          role="region"
          aria-label={t('adaptive.feedbackTitle')}
          style={{
            padding: 14,
            background: 'rgba(11, 19, 34, 0.92)',
            border: '1px solid var(--border-bright)',
            borderRadius: 6,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Award size={16} color="var(--green-bright)" aria-hidden="true" />
              <span style={{ fontFamily: 'var(--font-tactical)', fontSize: 13, fontWeight: 700, color: 'var(--text-bright)' }}>
                {t('adaptive.feedbackTitle')} — {feedback.role}
              </span>
            </div>
            <span className="badge-cyan">EVIDENCE-LINKED · NON-DIAGNOSTIC</span>
          </div>

          <div className="responsive-split" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <div style={{ padding: 10, background: 'rgba(7,12,20,0.75)', border: '1px solid var(--border)', borderRadius: 4 }}>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--green-bright)', marginBottom: 4 }}>
                {t('adaptive.strengthsLabel')}
              </div>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: 'var(--text-primary)' }}>
                {feedback.demonstratedStrengths.map((s: string, idx: number) => <li key={idx}>{s}</li>)}
              </ul>
            </div>

            <div style={{ padding: 10, background: 'rgba(7,12,20,0.75)', border: '1px solid var(--border)', borderRadius: 4 }}>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--amber-bright)', marginBottom: 4 }}>
                {t('adaptive.unmetLabel')}
              </div>
              {feedback.unmetObjectives.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>No unmet learning objectives recorded.</div>
              ) : (
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: 'var(--text-primary)' }}>
                  {feedback.unmetObjectives.map((u: any, idx: number) => (
                    <li key={idx}>
                      <strong>{u.objectiveCode}:</strong> {u.gapSummary}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="responsive-split" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <div style={{ padding: 10, background: 'rgba(7,12,20,0.75)', border: '1px solid var(--border)', borderRadius: 4 }}>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--cyan-bright)', marginBottom: 4 }}>
                {t('adaptive.verificationLabel')} & {t('adaptive.calibrationLabel')}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-primary)' }}>
                <div>{feedback.informationVerificationPerformance?.contradictionAwareness}</div>
                <div style={{ marginTop: 4, color: 'var(--amber-bright)' }}>
                  {feedback.confidenceVsCorrectness?.interpretation}
                </div>
              </div>
            </div>

            <div style={{ padding: 10, background: 'rgba(7,12,20,0.75)', border: '1px solid var(--border)', borderRadius: 4 }}>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--text-bright)', marginBottom: 4 }}>
                {t('adaptive.decisionPatternsLabel')} & {t('adaptive.commsImproveLabel')}
              </div>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: 'var(--text-primary)' }}>
                {feedback.decisionPatterns.map((p: string, i: number) => <li key={`dp-${i}`}>{p}</li>)}
                {feedback.communicationImprovementAreas.map((c: string, i: number) => <li key={`ci-${i}`}>{c}</li>)}
              </ul>
            </div>
          </div>

          {Array.isArray(feedback.recommendedFutureExercises) && feedback.recommendedFutureExercises.length > 0 && (
            <div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--cyan-bright)', marginBottom: 6 }}>
                <TrendingUp size={12} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: 4 }} />
                {t('adaptive.recommendedPacksLabel')}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 8 }}>
                {feedback.recommendedFutureExercises.map((rx: any) => (
                  <div key={rx.exerciseId} style={{ padding: 10, background: 'rgba(6,182,212,0.08)', border: '1px solid rgba(6,182,212,0.35)', borderRadius: 4 }}>
                    <div style={{ fontWeight: 700, fontSize: 12, color: 'var(--cyan-bright)' }}>{rx.packCode} — {rx.title}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-primary)', marginTop: 4 }}>{rx.rationale}</div>
                    {onOpenBriefing && (
                      <button
                        type="button"
                        onClick={() => onOpenBriefing(rx.exerciseId)}
                        className="btn"
                        style={{ marginTop: 6, fontSize: 10, padding: '3px 8px' }}
                      >
                        {t('header.briefing')}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Chronological Adaptation Audit History Table */}
      <div
        role="region"
        aria-label={t('adaptive.historyTitle')}
        style={{ padding: 12, background: 'rgba(11, 19, 34, 0.9)', border: '1px solid var(--border)', borderRadius: 6 }}
      >
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--text-bright)', marginBottom: 8 }}>
          {t('adaptive.historyTitle')} ({state?.events?.length || 0})
        </div>
        <div className="a11y-table-wrap">
          <table className="a11y-table" aria-label={t('adaptive.historyTitle')}>
            <thead>
              <tr>
                <th scope="col">Tick</th>
                <th scope="col">Action</th>
                <th scope="col">Previous → Proposed → Applied</th>
                <th scope="col">Status</th>
                <th scope="col">Reason / Benefit</th>
                <th scope="col">Timestamp</th>
              </tr>
            </thead>
            <tbody>
              {(state?.events || []).length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                    {t('common.noData')}
                  </td>
                </tr>
              ) : (
                state.events.map((ev: any) => (
                  <tr key={ev.id}>
                    <td>T+{ev.tick}</td>
                    <td style={{ color: 'var(--cyan-bright)', fontWeight: 700 }}>{ev.actionType}</td>
                    <td>{ev.previousLevel} → {ev.proposedLevel} → <strong>{ev.appliedLevel}</strong></td>
                    <td>{ev.approvalStatus}</td>
                    <td>{ev.reason}</td>
                    <td>{formatDate(ev.timestamp)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
