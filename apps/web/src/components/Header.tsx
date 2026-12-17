import React, { useState, useEffect, useRef } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { useLocale } from '../context/LocaleContext.js';
import type { PlayerRole } from '@ps26248/schema';
import {
  Play,
  Pause,
  StepForward,
  Shield,
  Volume2,
  VolumeX,
  FileText,
  Users,
  User,
  FolderGit2,
  LogOut,
  ShieldAlert,
  GraduationCap,
  CheckCircle2,
  FileCheck2,
  Languages,
  SlidersHorizontal,
  RotateCcw,
  LayoutDashboard,
  Menu,
  X,
  ChevronDown,
} from 'lucide-react';
import { StatusBadge } from './ui/TacticalPrimitives.js';

const ROLE_CALLSIGNS: Record<PlayerRole, string> = {
  HQ_COMMANDER: 'TRIDENT-MAIN',
  LAND_COMMANDER: 'BRAVO-LEAD',
  AIR_CONTROLLER: 'EAGLE-EYE',
  MARITIME_OFFICER: 'TRITON-ACT',
  CYBER_EW_SPECIALIST: 'SPECTRE-EW',
  WHITE_CELL_DIRECTOR: 'OVERLORD-CTRL',
  OBSERVER: 'OBSERVER-DS',
};

export const Header: React.FC = () => {
  const {
    tacticalState,
    isConnected,
    currentRole,
    startSimulation,
    pauseSimulation,
    stepSimulation,
    completeSimulation,
    activeSessionId,
    openAAR,
    isAAROpen,
    soundMuted,
    toggleSound,
    openLobbyModal,
    isLobbyModalOpen,
    activeRoom,
    currentUser,
    openScenarioLibrary,
    isScenarioLibraryOpen,
    openLoginModal,
    logout,
    openAdminOps,
    isAdminOpsOpen,
    openTrainingHub,
    isTrainingHubOpen,
    openBriefing,
    briefingTarget,
    isReplayMode,
    startReplay,
    exitReplay,
    authFetch,
    connectionStatus,
    networkLatencyMs,
    lastSyncAt,
    reconnectAttempt,
    maxReconnectAttempts,
    queuedActions,
  } = useSimulation();

  const { locale, setLocale, verbosity, setVerbosity, motionPref, setMotionPref, t } = useLocale();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const popoverWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSettingsOpen(false);
        setMobileMenuOpen(false);
      }
    };
    const onDocClick = (e: MouseEvent) => {
      if (popoverWrapRef.current && !popoverWrapRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', onDocKey);
    window.addEventListener('mousedown', onDocClick);
    return () => {
      window.removeEventListener('keydown', onDocKey);
      window.removeEventListener('mousedown', onDocClick);
    };
  }, []);

  const isDirectorOrInstructor =
    currentRole === 'WHITE_CELL_DIRECTOR' ||
    currentUser?.systemRole === 'INSTRUCTOR';
  const isAdmin = currentUser?.systemRole === 'ADMIN';
  const isObserver = currentRole === 'OBSERVER' || currentUser?.systemRole === 'OBSERVER';

  const status = tacticalState?.status || 'CREATED';
  const isRunning = status === 'RUNNING';
  const tick = tacticalState?.tick ?? 0;
  const maxTicks = tacticalState?.maxTicks ?? 600;
  const pct = Math.min(100, Math.round((tick / Math.max(1, maxTicks)) * 100));
  const scenario = tacticalState?.scenarioTitle || 'TRAINING EXERCISE';

  const handleToggleLocale = () => {
    const next = locale === 'en' ? 'hi' : 'en';
    void setLocale(next, currentUser ? authFetch : undefined);
  };

  const handleCycleMotion = () => {
    const next = motionPref === 'auto' ? 'reduced' : motionPref === 'reduced' ? 'full' : 'auto';
    setMotionPref(next);
  };

  const isDashboardActive =
    !isReplayMode &&
    !isTrainingHubOpen &&
    !isScenarioLibraryOpen &&
    !isLobbyModalOpen &&
    !isAAROpen &&
    !isAdminOpsOpen &&
    !briefingTarget;

  const navItems: Array<{
    id: string;
    label: string;
    icon: React.ReactNode;
    active: boolean;
    visible: boolean;
    onClick: () => void;
    buttonId?: string;
  }> = [
    {
      id: 'dashboard',
      label: t('header.dashboard'),
      icon: <LayoutDashboard size={13} aria-hidden="true" />,
      active: isDashboardActive,
      visible: true,
      onClick: () => {
        if (isReplayMode) exitReplay();
        setMobileMenuOpen(false);
      },
    },
    {
      id: 'training',
      label: t('header.trainingHub'),
      icon: <GraduationCap size={13} aria-hidden="true" />,
      active: isTrainingHubOpen,
      visible: true,
      buttonId: 'btn-training-hub',
      onClick: () => {
        openTrainingHub('PACKS');
        setMobileMenuOpen(false);
      },
    },
    {
      id: 'briefing',
      label: t('header.briefing'),
      icon: <FileCheck2 size={13} aria-hidden="true" />,
      active: Boolean(briefingTarget),
      visible: !isAdmin || isDirectorOrInstructor,
      buttonId: 'btn-role-briefing',
      onClick: () => {
        openBriefing(activeRoom?.exerciseId || activeRoom?.scenarioId || 'pack-01', activeSessionId || undefined, activeRoom?.id);
        setMobileMenuOpen(false);
      },
    },
    {
      id: 'scenarios',
      label: t('header.scenarios'),
      icon: <FolderGit2 size={13} aria-hidden="true" />,
      active: isScenarioLibraryOpen,
      visible: isDirectorOrInstructor || !isObserver,
      onClick: () => {
        openScenarioLibrary();
        setMobileMenuOpen(false);
      },
    },
    {
      id: 'lobby',
      label: activeRoom ? `${t('header.lobby')} [${activeRoom.joinCode}]` : t('header.lobby'),
      icon: <Users size={13} aria-hidden="true" />,
      active: isLobbyModalOpen,
      visible: true,
      onClick: () => {
        openLobbyModal();
        setMobileMenuOpen(false);
      },
    },
    {
      id: 'replay',
      label: t('header.replay'),
      icon: <RotateCcw size={13} aria-hidden="true" />,
      active: isReplayMode,
      visible: isDirectorOrInstructor || status === 'COMPLETED',
      onClick: () => {
        if (isReplayMode) exitReplay();
        else void startReplay(activeSessionId || undefined);
        setMobileMenuOpen(false);
      },
    },
    {
      id: 'aar',
      label: t('header.aarDebrief'),
      icon: <FileText size={13} aria-hidden="true" />,
      active: isAAROpen,
      visible: !isAdmin || isDirectorOrInstructor,
      buttonId: 'btn-aar-debrief',
      onClick: () => {
        openAAR();
        setMobileMenuOpen(false);
      },
    },
  ];

  return (
    <>
      <header className="cmd-header" role="banner">
        <div className="cmd-header-top">
          {/* ── Left: Identity & Current Exercise ── */}
          <div className="cmd-header-left">
            <div className="brand-icon" aria-hidden="true">
              <Shield size={18} color="#34d399" />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'nowrap' }}>
                <span className="brand-title">{t('header.brandTitle')}</span>
                <span className="badge-secret">RESTRICTED // DSSC</span>
              </div>
              <div className="brand-meta">
                <span>PS 26248</span>
                <span className="brand-inst-hide" aria-hidden="true">·</span>
                <span className="brand-inst-hide badge-green">{t('header.institutionTag')}</span>
                <span aria-hidden="true">·</span>
                <span className="badge-cyan" title={scenario}>{scenario}</span>
                <StatusBadge tone={isRunning ? 'live' : status === 'COMPLETED' ? 'info' : 'neutral'}>
                  {status}
                </StatusBadge>
              </div>
            </div>
          </div>

          {/* ── Center: Live Telemetry & Staff Quick Controls ── */}
          <div className="ticker-pill" aria-label={t('header.tickLabel')}>
            <div
              style={{ display: 'flex', alignItems: 'center', gap: 5 }}
              title={
                lastSyncAt
                  ? `Application Server Link · Last Sync: ${new Date(lastSyncAt).toLocaleTimeString()}${networkLatencyMs ? ` · RTT ${networkLatencyMs}ms` : ''}`
                  : 'Application Server WebSocket Link'
              }
            >
              <div
                className={`live-dot ${
                  isConnected
                    ? 'live-dot--online'
                    : connectionStatus === 'RECONNECTING'
                    ? 'live-dot--reconnecting'
                    : 'live-dot--offline'
                }`}
                aria-hidden="true"
              />
              <span className="tick-label">
                {isConnected
                  ? `${t('header.datalinkLive')}${networkLatencyMs !== null && networkLatencyMs !== undefined ? ` (${networkLatencyMs}ms)` : ''}`
                  : connectionStatus === 'RECONNECTING'
                  ? `RECONNECTING (${reconnectAttempt || 1}/${maxReconnectAttempts || 8})`
                  : connectionStatus === 'SERVER_UNAVAILABLE'
                  ? 'SERVER UNAVAILABLE'
                  : t('header.datalinkOffline')}
              </span>
              {queuedActions && queuedActions.filter((q) => q.status === 'QUEUED_LOCAL').length > 0 && (
                <StatusBadge tone="warn">
                  QUEUE: {queuedActions.filter((q) => q.status === 'QUEUED_LOCAL').length}
                </StatusBadge>
              )}
            </div>

            <div className="ticker-divider" aria-hidden="true" />

            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="tick-label">{t('header.tickLabel')}</span>
              <span className="tick-value">
                {String(tick).padStart(4, '0')}/{maxTicks}
              </span>
              <div className="tick-bar-outer" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                <div className="tick-bar-inner" style={{ width: `${pct}%` }} />
              </div>
            </div>

            {isDirectorOrInstructor && (
              <>
                <div className="ticker-divider" aria-hidden="true" />
                <div className="ctrl-group">
                  {isRunning ? (
                    <button type="button" onClick={pauseSimulation} className="btn btn--pause" title={t('header.pause')} aria-label={t('header.pause')}>
                      <Pause size={12} aria-hidden="true" />
                    </button>
                  ) : (
                    <button type="button" onClick={startSimulation} className="btn btn--execute" title={t('header.execute')} aria-label={t('header.execute')}>
                      <Play size={12} aria-hidden="true" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={stepSimulation}
                    className="btn btn--icon"
                    title={t('header.step')}
                    aria-label={t('header.step')}
                  >
                    <StepForward size={13} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    id="btn-complete-exercise"
                    onClick={() => completeSimulation().then(() => openTrainingHub('ASSESSMENT')).catch(() => {})}
                    className="btn btn--tactical"
                    title={t('header.completeExercise')}
                    style={{ padding: '4px 8px' }}
                  >
                    <CheckCircle2 size={12} aria-hidden="true" />
                    <span>{t('header.completeExercise')}</span>
                  </button>
                </div>
              </>
            )}
          </div>

          {/* ── Right: Account Pill (Never Clipped), Admin & Accessibility Settings Popover ── */}
          <div className="cmd-header-right" ref={popoverWrapRef}>
            {isAdmin && (
              <button
                type="button"
                id="btn-admin-ops"
                onClick={openAdminOps}
                className="btn btn--pause"
                title={t('admin.title')}
              >
                <ShieldAlert size={13} aria-hidden="true" />
                <span>{t('header.adminOps')}</span>
              </button>
            )}

            {/* Full, non-truncated user identity & assigned station role */}
            <button
              type="button"
              onClick={openLoginModal}
              className="user-pill"
              title={`${t('header.stationRoleLabel')}: ${t(`roles.${currentRole}`)}`}
            >
              <User size={13} color="var(--cyan-bright)" aria-hidden="true" />
              <span>{currentUser ? currentUser.displayName : t('header.signIn')}</span>
              <StatusBadge tone="info">{ROLE_CALLSIGNS[currentRole] || currentRole}</StatusBadge>
            </button>

            {/* Compact Accessibility & Audio Settings Trigger */}
            <button
              id="btn-settings-menu"
              type="button"
              className="btn btn--icon"
              aria-expanded={settingsOpen}
              aria-haspopup="true"
              aria-label={t('header.settings')}
              title={t('header.settings')}
              onClick={() => setSettingsOpen((o) => !o)}
            >
              <SlidersHorizontal size={14} aria-hidden="true" />
              <ChevronDown size={11} aria-hidden="true" />
            </button>

            {currentUser && (
              <button
                id="btn-logout"
                type="button"
                onClick={logout}
                className="btn btn--icon"
                title={t('header.logout')}
                aria-label={t('header.logout')}
                style={{ borderColor: 'rgba(248, 113, 113, 0.4)', color: 'var(--red-bright)' }}
              >
                <LogOut size={13} aria-hidden="true" />
              </button>
            )}

            {/* Mobile/Tablet Drawer Trigger (shown on <=1024px) */}
            <button
              id="btn-mobile-nav"
              type="button"
              className="btn btn--icon mobile-menu-trigger"
              aria-label={t('header.menu')}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((v) => !v)}
            >
              <Menu size={16} aria-hidden="true" />
            </button>

            {/* Settings Popover (keeps accessible controls always in DOM without crowding header) */}
            <div
              className="cmd-popover"
              role="region"
              aria-label={t('header.settings')}
              hidden={!settingsOpen}
              style={{ display: settingsOpen ? 'flex' : 'none' }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border)', paddingBottom: 6 }}>
                <span className="form-label" style={{ margin: 0 }}>{t('header.settings')}</span>
                <button type="button" className="modal-close" onClick={() => setSettingsOpen(false)} aria-label={t('common.close')}>
                  ✕
                </button>
              </div>

              <button
                type="button"
                id="btn-lang-toggle"
                onClick={handleToggleLocale}
                className="btn btn--tactical"
                aria-label={t('a11y.languageLabel')}
                style={{ justifyContent: 'space-between', width: '100%' }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Languages size={13} aria-hidden="true" /> {t('a11y.languageLabel')}
                </span>
                <strong>{locale === 'en' ? 'EN / हिंदी' : 'हिंदी / EN'}</strong>
              </button>

              <div className="form-field">
                <label htmlFor="select-a11y-verbosity" className="form-label">
                  {t('a11y.verbosityLabel')}
                </label>
                <select
                  id="select-a11y-verbosity"
                  aria-label={t('a11y.verbosityLabel')}
                  value={verbosity}
                  onChange={(e) => setVerbosity(e.target.value as any)}
                  className="form-select w-full"
                >
                  <option value="ALL">{t('a11y.verbosityAll')}</option>
                  <option value="IMPORTANT_ONLY">{t('a11y.verbosityImportant')}</option>
                  <option value="MINIMAL">{t('a11y.verbosityMinimal')}</option>
                </select>
              </div>

              <button
                type="button"
                id="btn-motion-toggle"
                onClick={handleCycleMotion}
                className="btn"
                aria-label={t('a11y.reducedMotionLabel')}
                style={{ justifyContent: 'space-between', width: '100%' }}
              >
                <span>{t('a11y.reducedMotionLabel')}</span>
                <strong>{motionPref === 'reduced' ? t('a11y.motionReduced') : motionPref === 'full' ? t('a11y.motionFull') : t('a11y.motionAuto')}</strong>
              </button>

              <button
                type="button"
                onClick={toggleSound}
                className="btn"
                style={{ justifyContent: 'space-between', width: '100%' }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {soundMuted ? <VolumeX size={13} aria-hidden="true" /> : <Volume2 size={13} aria-hidden="true" />}
                  {soundMuted ? t('header.soundMute') : t('header.soundUnmute')}
                </span>
                <strong>{soundMuted ? 'OFF' : 'ON'}</strong>
              </button>
            </div>
          </div>
        </div>

        {/* ── Secondary Clean C2 Navigation Rail (Desktop >=1025px, Zero Clipping) ── */}
        <nav className="cmd-nav" aria-label="Primary C2 Navigation">
          {navItems
            .filter((n) => n.visible)
            .map((item) => (
              <button
                key={item.id}
                id={item.buttonId}
                type="button"
                onClick={item.onClick}
                className={`cmd-nav-item${item.active ? ' cmd-nav-item--active' : ''}`}
                title={item.label}
                aria-current={item.active ? 'page' : undefined}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
        </nav>
      </header>

      {/* ── Responsive Mobile & Tablet Navigation Drawer ── */}
      {mobileMenuOpen && (
        <div className="mobile-drawer-backdrop" onClick={() => setMobileMenuOpen(false)}>
          <nav
            className="mobile-drawer"
            aria-label={t('header.menu')}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border)', paddingBottom: 10 }}>
              <span className="brand-title">{t('header.menu')}</span>
              <button type="button" className="modal-close" onClick={() => setMobileMenuOpen(false)} aria-label={t('common.close')}>
                <X size={15} aria-hidden="true" />
              </button>
            </div>
            {navItems
              .filter((n) => n.visible)
              .map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.onClick}
                  className={`btn${item.active ? ' btn--tactical' : ''}`}
                  style={{ width: '100%', justifyContent: 'flex-start', padding: '10px 12px', fontSize: 12 }}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            <div style={{ marginTop: 'auto', paddingTop: 10, borderTop: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button
                type="button"
                onClick={handleToggleLocale}
                className="btn btn--tactical"
                style={{ width: '100%', justifyContent: 'space-between', padding: '8px 12px' }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Languages size={13} aria-hidden="true" /> {t('a11y.languageLabel')}
                </span>
                <strong>{locale === 'en' ? 'EN / हिंदी' : 'हिंदी / EN'}</strong>
              </button>
            </div>
          </nav>
        </div>
      )}
    </>
  );
};
