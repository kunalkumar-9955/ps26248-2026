import React from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { useLocale } from '../context/LocaleContext.js';
import type { PlayerRole } from '@ps26248/schema';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  FastForward,
  RotateCcw,
  Crosshair,
  Zap,
  HelpCircle,
  Eye,
  LogOut,
  Sliders,
  Shield,
  Layers,
} from 'lucide-react';

const REPLAY_ROLES: Array<{ role: PlayerRole; label: string; callsign: string }> = [
  { role: 'WHITE_CELL_DIRECTOR', label: 'Ground Truth (Director)', callsign: 'OVERLORD-CTRL' },
  { role: 'HQ_COMMANDER',       label: 'HQ Commander',             callsign: 'TRIDENT-MAIN'  },
  { role: 'LAND_COMMANDER',     label: 'Land Strike Corps',         callsign: 'BRAVO-LEAD'    },
  { role: 'AIR_CONTROLLER',     label: 'Air Operations / TACDE',    callsign: 'EAGLE-EYE'     },
  { role: 'MARITIME_OFFICER',   label: 'Western Fleet Command',     callsign: 'TRITON-ACT'    },
  { role: 'CYBER_EW_SPECIALIST',label: 'Cyber & EW Division',       callsign: 'SPECTRE-EW'    },
];

export const ReplayTimelineBar: React.FC = () => {
  const {
    isReplayMode,
    replayTick,
    replayMaxTicks,
    replayIsPlaying,
    replaySpeed,
    replayRole,
    replayMetadata,
    replayState,
    exitReplay,
    seekReplay,
    toggleReplayPlay,
    setReplaySpeed,
    setReplayRole,
    jumpToMarker,
    currentRole,
  } = useSimulation();
  const { t, prefersReducedMotion, formatNum } = useLocale();

  if (!isReplayMode) return null;

  const markers = replayMetadata?.markers || {
    decisions: [],
    injects: [],
    probes: [],
    messages: [],
  };

  const decisionAtTick = replayState?.decisionAtTick;
  const injectAtTick = replayState?.injectAtTick;
  const probeAtTick = replayState?.probeAtTick;

  const speeds = [0.5, 1, 2, 5, 10];

  const pct = replayMaxTicks > 0 ? (replayTick / replayMaxTicks) * 100 : 0;

  return (
    <div className="replay-hud">
      {/* ── Top Bar: Status, Role Switcher, and Exit ── */}
      <div className="replay-hud-top" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className="badge-replay">
            <RotateCcw size={11} aria-hidden="true" style={{ animation: replayIsPlaying && !prefersReducedMotion ? 'spin 3s linear infinite' : 'none' }} />
            {t('replay.badge')}
          </span>
          <span style={{ fontFamily: 'var(--font-tactical)', fontSize: 13, fontWeight: 700, color: 'var(--amber-bright)' }}>
            {replayMetadata?.scenarioTitle || 'MISSION REPLAY'}
          </span>
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
            (SEED: {replayMetadata?.seed})
          </span>
          {replayState?.adaptiveState && (
            <span
              data-testid="replay-adaptive-badge"
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: 10,
                padding: '2px 7px',
                borderRadius: 4,
                border: '1px solid var(--cyan)',
                color: 'var(--cyan-bright)',
                background: 'rgba(6,182,212,0.12)',
              }}
            >
              {t('adaptive.replayDifficultyPrefix')}: {replayState.adaptiveState.level} ({replayState.adaptiveState.policyMode}
              {replayState.adaptiveState.frozen ? ' · FROZEN' : ''})
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {/* Historical Perspective Role Selector */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'rgba(0,0,0,0.5)', padding: '2px 8px', borderRadius: 4, border: '1px solid var(--border)' }}>
            <Layers size={11} color="var(--amber-bright)" aria-hidden="true" />
            <label htmlFor="replay-perspective-select" style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>
              {t('replay.perspectiveLabel')}:
            </label>
            <select
              id="replay-perspective-select"
              className="role-select"
              value={replayRole}
              onChange={(e) => {
                const newRole = e.target.value as PlayerRole;
                setReplayRole(newRole);
                seekReplay(replayTick, newRole);
              }}
              style={{ fontSize: 11, borderColor: 'transparent' }}
            >
              {REPLAY_ROLES.filter((r) => {
                if (currentRole === 'WHITE_CELL_DIRECTOR') return true;
                return r.role === currentRole;
              }).map((r) => (
                <option key={r.role} value={r.role}>
                  {t(`roles.${r.role}`)} ({r.callsign})
                </option>
              ))}
            </select>
          </div>

          <button type="button" onClick={exitReplay} className="btn" style={{ background: 'rgba(239,68,68,0.2)', borderColor: 'rgba(239,68,68,0.5)', color: 'var(--red-bright)', fontSize: 11 }}>
            <LogOut size={12} aria-hidden="true" />
            {t('replay.exitReplayBtn')}
          </button>
        </div>
      </div>

      {/* ── Context Callout Banner (Decision, Inject, Probe at Tick) ── */}
      {(decisionAtTick || injectAtTick || probeAtTick) && (
        <div className="replay-callout">
          {decisionAtTick && (
            <div className="replay-callout-item" style={{ borderLeftColor: 'var(--green-bright)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Crosshair size={12} color="var(--green-bright)" />
                <span style={{ fontWeight: 700, color: 'var(--green-bright)' }}>COMMAND ORDER ISSUED:</span>
                <span style={{ color: 'var(--text-bright)' }}>{decisionAtTick.decision_type}</span>
                <span style={{ opacity: 0.7 }}>by {decisionAtTick.role}</span>
              </div>
              <div style={{ fontStyle: 'italic', color: 'var(--text-primary)', marginTop: 2 }}>
                "{decisionAtTick.rationale}"
              </div>
              <div style={{ display: 'flex', gap: 12, fontSize: 11, opacity: 0.8, marginTop: 2 }}>
                <span>CONFIDENCE: {Math.round((decisionAtTick.confidence || 0) * 100)}%</span>
                <span>INFO QUALITY: {Math.round((decisionAtTick.information_quality || 0) * 100)}%</span>
              </div>
            </div>
          )}

          {injectAtTick && (
            <div className="replay-callout-item" style={{ borderLeftColor: 'var(--amber-bright)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Zap size={12} color="var(--amber-bright)" />
                <span style={{ fontWeight: 700, color: 'var(--amber-bright)' }}>ADVERSARIAL INJECT:</span>
                <span style={{ color: 'var(--text-bright)' }}>{injectAtTick.type}</span>
              </div>
              <div style={{ color: 'var(--text-primary)', marginTop: 2 }}>
                {injectAtTick.description || 'Active electronic warfare / cyber event'}
              </div>
            </div>
          )}

          {probeAtTick && (
            <div className="replay-callout-item" style={{ borderLeftColor: 'var(--cyan-bright)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <HelpCircle size={12} color="var(--cyan-bright)" />
                <span style={{ fontWeight: 700, color: 'var(--cyan-bright)' }}>SAGAT FLASH PROBE (LEVEL {probeAtTick.level}):</span>
                <span>"{probeAtTick.question}"</span>
              </div>
              <div style={{ color: 'var(--text-primary)', marginTop: 2 }}>
                Trainee Response: <span style={{ fontWeight: 600 }}>"{probeAtTick.response_text}"</span>
                <span style={{ marginLeft: 8, color: 'var(--cyan-bright)' }}>Score: {Math.round((probeAtTick.score || 0) * 100)}%</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Timeline Slider with Marker Flags ── */}
      <div className="replay-slider-wrap">
        {/* Track Markers Overlay */}
        <div className="replay-markers-track">
          {markers.decisions.map((d: any) => {
            const leftPct = (d.tick / replayMaxTicks) * 100;
            return (
              <div
                key={`dec-${d.id}`}
                className="replay-marker replay-marker--decision"
                style={{ left: `${leftPct}%` }}
                title={`Tick ${d.tick}: Order ${d.decisionType}`}
                onClick={() => seekReplay(d.tick)}
              />
            );
          })}
          {markers.injects.map((inj: any) => {
            const leftPct = (inj.triggerTick / replayMaxTicks) * 100;
            return (
              <div
                key={`inj-${inj.id}`}
                className="replay-marker replay-marker--inject"
                style={{ left: `${leftPct}%` }}
                title={`Tick ${inj.triggerTick}: Inject ${inj.type}`}
                onClick={() => seekReplay(inj.triggerTick)}
              />
            );
          })}
          {markers.probes.map((p: any) => {
            const leftPct = (p.tick / replayMaxTicks) * 100;
            return (
              <div
                key={`prb-${p.id}`}
                className="replay-marker replay-marker--probe"
                style={{ left: `${leftPct}%` }}
                title={`Tick ${p.tick}: Probe Level ${p.level}`}
                onClick={() => seekReplay(p.tick)}
              />
            );
          })}
        </div>

        {/* Range Input Slider */}
        <input
          type="range"
          min={0}
          max={replayMaxTicks}
          value={replayTick}
          aria-label={t('replay.sliderAriaLabel')}
          aria-valuetext={`${replayTick} / ${replayMaxTicks}`}
          onChange={(e) => seekReplay(parseInt(e.target.value, 10))}
          className="replay-slider"
        />
      </div>

      {/* ── Controls Row: Play/Pause, Step, Marker Jumps, Speed ── */}
      <div className="replay-ctrl-row">
        {/* Tick counter display */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>{t('replay.tickLabel')}:</span>
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 13, fontWeight: 700, color: 'var(--amber-bright)' }}>
            {String(replayTick).padStart(4, '0')} / {replayMaxTicks}
          </span>
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>
            ({formatNum(pct, 0)}%)
          </span>
        </div>

        {/* Primary Playback Controls */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            onClick={() => seekReplay(Math.max(0, replayTick - 1))}
            className="btn btn--icon"
            title={t('replay.stepBackLabel')}
            aria-label={t('replay.stepBackLabel')}
          >
            <SkipBack size={13} aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={toggleReplayPlay}
            className={`btn ${replayIsPlaying ? 'btn--pause' : 'btn--execute'}`}
            style={{ minWidth: 90 }}
          >
            {replayIsPlaying ? (
              <>
                <Pause size={12} aria-hidden="true" /> {t('replay.pauseBtn')}
              </>
            ) : (
              <>
                <Play size={12} aria-hidden="true" /> {t('replay.playBtn')}
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => seekReplay(Math.min(replayMaxTicks, replayTick + 1))}
            className="btn btn--icon"
            title={t('replay.stepForwardLabel')}
            aria-label={t('replay.stepForwardLabel')}
          >
            <SkipForward size={13} aria-hidden="true" />
          </button>
        </div>

        {/* Marker Jump Buttons */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)', marginRight: 2 }}>JUMP:</span>
          <button
            type="button"
            onClick={() => jumpToMarker('decision', 'next')}
            className="btn"
            style={{ fontSize: 10, padding: '3px 7px', borderColor: 'rgba(16,185,129,0.4)', color: 'var(--green-bright)' }}
            title={t('replay.jumpOrder')}
          >
            <Crosshair size={10} aria-hidden="true" /> {t('replay.jumpOrder')}
          </button>
          <button
            type="button"
            onClick={() => jumpToMarker('inject', 'next')}
            className="btn"
            style={{ fontSize: 10, padding: '3px 7px', borderColor: 'rgba(245,158,11,0.4)', color: 'var(--amber-bright)' }}
            title={t('replay.jumpInject')}
          >
            <Zap size={10} aria-hidden="true" /> {t('replay.jumpInject')}
          </button>
          <button
            type="button"
            onClick={() => jumpToMarker('probe', 'next')}
            className="btn"
            style={{ fontSize: 10, padding: '3px 7px', borderColor: 'rgba(6,182,212,0.4)', color: 'var(--cyan-bright)' }}
            title={t('replay.jumpProbe')}
          >
            <HelpCircle size={10} aria-hidden="true" /> {t('replay.jumpProbe')}
          </button>
        </div>

        {/* Playback Speed Multipliers */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <Sliders size={10} color="var(--text-muted)" />
          {speeds.map((s) => (
            <button
              key={s}
              onClick={() => setReplaySpeed(s)}
              className={`speed-btn ${replaySpeed === s ? 'speed-btn--active' : 'speed-btn--idle'}`}
              style={{ padding: '2px 6px', fontSize: 10 }}
            >
              {s}×
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
