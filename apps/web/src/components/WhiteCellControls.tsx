import React, { useState } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { useLocale } from '../context/LocaleContext.js';
import { useAnnouncer } from '../context/AnnouncerContext.js';
import {
  Zap,
  Radio,
  Globe,
  Wind,
  Skull,
  Sliders,
  Shield,
  CheckCircle2,
  GraduationCap,
  Play,
  Pause,
  StepForward,
  ChevronDown,
  ChevronUp,
  FileText,
} from 'lucide-react';
import { StatusBadge } from './ui/TacticalPrimitives.js';

export const WhiteCellControls: React.FC = () => {
  const {
    currentRole,
    setTickRate,
    triggerInject,
    tacticalState,
    openAAR,
    completeSimulation,
    openTrainingHub,
    startSimulation,
    pauseSimulation,
    stepSimulation,
  } = useSimulation();
  const { t } = useLocale();
  const { announce } = useAnnouncer();

  const [expanded, setExpanded] = useState(false);
  const [currentSpeed, setCurrentSpeed] = useState(1000);
  const [quickInjectType, setQuickInjectType] = useState<'EW_JAM' | 'CYBER_SPOOF' | 'LINK_CUT' | 'WEATHER_STORM'>('EW_JAM');
  const [injectStatus, setInjectStatus] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  if (currentRole !== 'WHITE_CELL_DIRECTOR') return null;

  const simStatus = tacticalState?.status || 'CREATED';
  const isRunning = simStatus === 'RUNNING';
  const speeds = [
    { label: '0.5×', ms: 2000 },
    { label: '1×',   ms: 1000 },
    { label: '2×',   ms: 500  },
    { label: '5×',   ms: 200  },
  ];
  const activeSpeedLabel = speeds.find((s) => s.ms === currentSpeed)?.label || '1×';

  const handleSpeedChange = (ms: number, label: string) => {
    setCurrentSpeed(ms);
    setTickRate(ms);
    announce(`${t('whitecell.tickRateLabel')} ${label}`, 'polite', 'SIM');
  };

  const handleInject = async (type: string) => {
    setActionError(null);
    const tick = tacticalState?.tick ?? 0;
    let payload: any;

    if (type === 'EW_JAM') {
      payload = {
        id: 'inj-ew-' + Date.now(),
        triggerTick: tick,
        type: 'EW_JAMMING',
        description: 'White Cell triggered high-power VHF/UHF barrage jamming',
        parameters: { targetMedium: 'RF_VHF', durationTicks: 25, lossRate: 0.85, garbleRate: 0.7 },
      };
    } else if (type === 'CYBER_SPOOF') {
      payload = {
        id: 'inj-cyber-' + Date.now(),
        triggerTick: tick,
        type: 'CYBER_ATTACK',
        description: 'White Cell injected phantom radar ghost tracks',
        parameters: { targetSystem: 'AIR_SURVEILLANCE_RADAR', durationTicks: 20 },
      };
    } else if (type === 'LINK_CUT') {
      payload = {
        id: 'inj-cut-' + Date.now(),
        triggerTick: tick,
        type: 'COMM_JAM',
        description: 'White Cell severed primary Land C4I fiber trunk',
        parameters: { targetLink: 'link-land-fiber' },
      };
    } else if (type === 'WEATHER_STORM') {
      payload = {
        id: 'inj-wx-' + Date.now(),
        triggerTick: tick,
        type: 'WEATHER_EVENT',
        description: 'White Cell generated severe Haboob dust storm',
        parameters: { severity: 'SEVERE', visibilityReductionPct: 75 },
      };
    }

    if (payload) {
      try {
        await triggerInject(payload);
        const msg = `${t('whitecell.injectDeployed')}: ${type}`;
        setInjectStatus(msg);
        announce(msg, 'assertive', 'ALERT');
        setTimeout(() => setInjectStatus(null), 3500);
      } catch (err: any) {
        const errMsg = err?.message || 'Failed to trigger White Cell inject.';
        setActionError(errMsg);
        announce(errMsg, 'assertive', 'ERROR');
      }
    }
  };

  return (
    <section className="whitecell-bar" role="region" aria-label={t('whitecell.title')}>
      {/* ── Default Compact Director Control Bar ── */}
      <div className="director-compact-row">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Shield size={14} color="var(--amber-bright)" aria-hidden="true" />
          <span style={{ fontFamily: 'var(--font-tactical)', fontSize: 12, fontWeight: 700, letterSpacing: '0.05em', color: 'var(--text-bright)' }}>
            {t('whitecell.title')}
          </span>
          <StatusBadge tone="warn">{t('whitecell.godModeBadge')}</StatusBadge>
          <StatusBadge tone={isRunning ? 'live' : 'neutral'}>{simStatus}</StatusBadge>
          <StatusBadge tone="info">{activeSpeedLabel}</StatusBadge>
        </div>

        {/* Compact inline Pause/Resume, Quick Inject, Staff Shortcuts & Expand/Collapse */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {isRunning ? (
            <button type="button" onClick={pauseSimulation} className="btn btn--pause" style={{ padding: '4px 10px' }}>
              <Pause size={12} aria-hidden="true" /> {t('header.pause')}
            </button>
          ) : (
            <button type="button" onClick={startSimulation} className="btn btn--execute" style={{ padding: '4px 10px' }}>
              <Play size={12} aria-hidden="true" /> {t('header.execute')}
            </button>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <label htmlFor="wc-quick-inject" className="sr-only">
              {t('whitecell.instantInjectsLabel')}
            </label>
            <select
              id="wc-quick-inject"
              className="form-select"
              style={{ padding: '4px 6px', fontSize: 11 }}
              value={quickInjectType}
              onChange={(e) => setQuickInjectType(e.target.value as any)}
            >
              <option value="EW_JAM">{t('whitecell.ewJamBtn')}</option>
              <option value="CYBER_SPOOF">{t('whitecell.cyberSpoofBtn')}</option>
              <option value="LINK_CUT">{t('whitecell.severFiberBtn')}</option>
              <option value="WEATHER_STORM">{t('whitecell.haboobStormBtn')}</option>
            </select>
            <button
              type="button"
              onClick={() => handleInject(quickInjectType)}
              className="btn btn--pause"
              style={{ padding: '4px 9px' }}
            >
              <Zap size={12} aria-hidden="true" /> INJECT
            </button>
          </div>

          <button
            type="button"
            id="btn-whitecell-adaptive"
            onClick={() => openTrainingHub('ADAPTIVE')}
            className="btn btn--tactical"
            style={{ padding: '4px 9px' }}
          >
            <Sliders size={12} aria-hidden="true" /> {t('adaptive.tabLabel')}
          </button>

          <button
            type="button"
            id="btn-whitecell-assessment"
            onClick={() => openTrainingHub('ASSESSMENT')}
            className="btn"
            style={{ padding: '4px 9px' }}
          >
            <GraduationCap size={12} aria-hidden="true" /> {t('whitecell.assessmentBtn')}
          </button>

          <button
            type="button"
            id="btn-whitecell-complete"
            onClick={() =>
              completeSimulation()
                .then(() => openTrainingHub('ASSESSMENT'))
                .catch((e: any) => {
                  const errMsg = e?.message || 'Failed to complete session.';
                  setActionError(errMsg);
                  announce(errMsg, 'assertive', 'ERROR');
                })
            }
            className="btn btn--execute"
            style={{ padding: '4px 9px' }}
          >
            <CheckCircle2 size={12} aria-hidden="true" /> {t('whitecell.completeBtn')}
          </button>

          <button
            type="button"
            id="btn-whitecell-aar"
            onClick={openAAR}
            className="btn btn--aar"
            style={{ padding: '4px 9px' }}
          >
            <FileText size={12} aria-hidden="true" /> {t('whitecell.aarDossierBtn')}
          </button>

          <button
            id="btn-whitecell-expand"
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((e) => !e)}
            className="btn btn--tactical"
            style={{ padding: '4px 10px' }}
          >
            {expanded ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
            <span>{expanded ? t('whitecell.collapseBtn') : t('whitecell.expandBtn')}</span>
          </button>
        </div>
      </div>

      {/* ── Expanded Director Control Center (Collapsible without resetting state) ── */}
      {expanded && (
        <div className="director-expanded-grid">
          {/* 1. Tick Execution Rate */}
          <div className="whitecell-section">
            <div className="whitecell-section-title" id="wc-tick-rate-label">
              <Sliders size={11} aria-hidden="true" /> {t('whitecell.tickRateLabel')}
            </div>
            <div className="speed-btns" role="group" aria-labelledby="wc-tick-rate-label">
              {speeds.map((s) => (
                <button
                  key={s.ms}
                  type="button"
                  aria-pressed={currentSpeed === s.ms}
                  className={`speed-btn ${currentSpeed === s.ms ? 'speed-btn--active' : 'speed-btn--idle'}`}
                  onClick={() => handleSpeedChange(s.ms, s.label)}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          {/* 2. Adversarial Injects */}
          <div className="whitecell-section">
            <div className="whitecell-section-title" id="wc-injects-label">
              <Zap size={11} color="var(--amber-bright)" aria-hidden="true" /> {t('whitecell.instantInjectsLabel')}
            </div>
            <div className="inject-grid" role="group" aria-labelledby="wc-injects-label">
              <button type="button" className="inject-btn inject-btn--ew" onClick={() => handleInject('EW_JAM')}>
                <Radio size={11} aria-hidden="true" /> {t('whitecell.ewJamBtn')}
              </button>
              <button type="button" className="inject-btn inject-btn--cyber" onClick={() => handleInject('CYBER_SPOOF')}>
                <Skull size={11} aria-hidden="true" /> {t('whitecell.cyberSpoofBtn')}
              </button>
              <button type="button" className="inject-btn inject-btn--fiber" onClick={() => handleInject('LINK_CUT')}>
                <Globe size={11} aria-hidden="true" /> {t('whitecell.severFiberBtn')}
              </button>
              <button type="button" className="inject-btn inject-btn--storm" onClick={() => handleInject('WEATHER_STORM')}>
                <Wind size={11} aria-hidden="true" /> {t('whitecell.haboobStormBtn')}
              </button>
            </div>
          </div>

          {/* 3. Simulation Lifecycle Controls */}
          <div className="whitecell-section">
            <div className="whitecell-section-title">
              <Play size={11} color="var(--green-bright)" aria-hidden="true" /> EXECUTION CONTROLS
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}>
              <button type="button" onClick={startSimulation} className="btn btn--execute" style={{ justifyContent: 'center' }}>
                <Play size={11} aria-hidden="true" /> {t('header.execute')}
              </button>
              <button type="button" onClick={pauseSimulation} className="btn btn--pause" style={{ justifyContent: 'center' }}>
                <Pause size={11} aria-hidden="true" /> {t('header.pause')}
              </button>
              <button type="button" onClick={stepSimulation} className="btn" style={{ justifyContent: 'center' }}>
                <StepForward size={11} aria-hidden="true" /> STEP
              </button>
              <button
                type="button"
                onClick={() => completeSimulation().then(() => openTrainingHub('ASSESSMENT')).catch(() => {})}
                className="btn btn--primary"
                style={{ justifyContent: 'center' }}
              >
                <CheckCircle2 size={11} aria-hidden="true" /> {t('whitecell.completeBtn')}
              </button>
            </div>
          </div>

          {/* 4. Advanced Faculty Controls */}
          <div className="whitecell-section">
            <div className="whitecell-section-title">
              <GraduationCap size={11} color="var(--cyan-bright)" aria-hidden="true" /> ADVANCED STAFF
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}>
              <button type="button" onClick={() => openTrainingHub('ADAPTIVE')} className="btn btn--tactical" style={{ justifyContent: 'center' }}>
                ADAPTIVE
              </button>
              <button type="button" onClick={() => openTrainingHub('ASSESSMENT')} className="btn" style={{ justifyContent: 'center' }}>
                ASSESSMENT
              </button>
              <button type="button" onClick={() => openTrainingHub('REVIEW')} className="btn" style={{ justifyContent: 'center' }}>
                MONITORING
              </button>
              <button type="button" onClick={openAAR} className="btn btn--aar" style={{ justifyContent: 'center' }}>
                AAR DOSSIER
              </button>
            </div>
          </div>
        </div>
      )}

      {injectStatus && (
        <div className="inject-status" role="status" aria-live="polite">
          {injectStatus}
        </div>
      )}
      {actionError && (
        <div
          role="alert"
          style={{
            marginTop: 6,
            padding: '6px 10px',
            background: 'rgba(220, 38, 38, 0.14)',
            border: '1px solid var(--red-bright)',
            borderRadius: 4,
            fontSize: 11,
            color: 'var(--red-bright)',
          }}
        >
          ⚠ {actionError}
        </div>
      )}
    </section>
  );
};
