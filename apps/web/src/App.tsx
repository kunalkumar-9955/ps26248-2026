import React, { useState, useEffect } from 'react';
import { SimulationProvider, useSimulation } from './context/SimulationContext.js';
import { LocaleProvider, useLocale } from './context/LocaleContext.js';
import { AnnouncerProvider } from './context/AnnouncerContext.js';
import { Header } from './components/Header.js';
import { TacticalMap } from './components/TacticalMap.js';
import { CommsTerminal } from './components/CommsTerminal.js';
import { DecisionConsole } from './components/DecisionConsole.js';
import { DiagnosisPanel } from './components/DiagnosisPanel.js';
import { SituationAwarenessPanel } from './components/SituationAwarenessPanel.js';
import { IntelligenceSummaryPanel } from './components/IntelligenceSummaryPanel.js';
import { BottomWorkspace } from './components/BottomWorkspace.js';
import { WhiteCellControls } from './components/WhiteCellControls.js';
import { ProbeModal } from './components/ProbeModal.js';
import { AARModal } from './components/AARModal.js';
import { ReplayTimelineBar } from './components/ReplayTimelineBar.js';
import { RoomLobbyModal } from './components/RoomLobbyModal.js';
import { ScenarioLibraryModal } from './components/ScenarioLibraryModal.js';
import { ScenarioEditorModal } from './components/ScenarioEditorModal.js';
import { LoginModal } from './components/LoginModal.js';
import { AdminOpsModal } from './components/AdminOpsModal.js';
import { TrainingHubModal } from './components/TrainingHubModal.js';
import { BriefingModal } from './components/BriefingModal.js';
import { StatusBadge } from './components/ui/TacticalPrimitives.js';
import { Radio, Crosshair, Wrench, Brain, Eye, AlertTriangle, RefreshCw, LogIn, Shield } from 'lucide-react';
import type { PlayerRole } from '@ps26248/schema';

type OpsTab = 'comms' | 'decisions' | 'diagnosis' | 'sa' | 'intelligence';

const ROLE_WORKSPACE_PROFILES: Record<
  PlayerRole,
  {
    sectorTitle: string;
    domainFocus: string;
    defaultTab: OpsTab;
    tabs: OpsTab[];
  }
> = {
  WHITE_CELL_DIRECTOR: {
    sectorTitle: 'WHITE CELL · GROUND TRUTH & EXERCISE CONTROL',
    domainFocus: 'All Domains · Injects · Participant Monitoring · Assessment',
    defaultTab: 'intelligence',
    tabs: ['intelligence', 'comms', 'sa', 'decisions', 'diagnosis'],
  },
  HQ_COMMANDER: {
    sectorTitle: 'JOINT FORCE HQ · COMMAND COORDINATION',
    domainFocus: 'Joint Sync · Operational Picture · Strategic Directives · PACE',
    defaultTab: 'comms',
    tabs: ['comms', 'decisions', 'intelligence', 'sa', 'diagnosis'],
  },
  LAND_COMMANDER: {
    sectorTitle: 'LAND STRIKE CORPS · GROUND MANEUVER DOMAIN',
    domainFocus: 'Land Force Tracking · Route Uncertainty · ECCM & Maneuver Orders',
    defaultTab: 'decisions',
    tabs: ['comms', 'decisions', 'diagnosis', 'sa', 'intelligence'],
  },
  AIR_CONTROLLER: {
    sectorTitle: 'AIR OPERATIONS / TACDE · AIRSPACE & CAS DOMAIN',
    domainFocus: 'Air Tracks · Radar Fidelity · CAP Scramble & Joint Fires',
    defaultTab: 'comms',
    tabs: ['comms', 'decisions', 'intelligence', 'sa', 'diagnosis'],
  },
  MARITIME_OFFICER: {
    sectorTitle: 'WESTERN FLEET · MARITIME LITTORAL DOMAIN',
    domainFocus: 'Naval Task Force · Fleet Comms · Maritime Directives',
    defaultTab: 'comms',
    tabs: ['comms', 'decisions', 'diagnosis', 'sa', 'intelligence'],
  },
  CYBER_EW_SPECIALIST: {
    sectorTitle: 'CYBER & ELECTRONIC WARFARE · SPECTRUM TRIAGE',
    domainFocus: 'EW Jamming Diagnosis · Cyber Spoof Detection · PACE Failover',
    defaultTab: 'diagnosis',
    tabs: ['diagnosis', 'comms', 'intelligence', 'decisions', 'sa'],
  },
  OBSERVER: {
    sectorTitle: 'EVALUATOR OBSERVER · READ-ONLY MONITORING WORKSPACE',
    domainFocus: 'Live Exercise Monitoring · Event Timeline · Non-Interference Mode',
    defaultTab: 'intelligence',
    tabs: ['intelligence', 'sa'],
  },
};

export const MainLayout: React.FC = () => {
  const {
    tacticalState,
    currentRole,
    connectionError,
    connectionStatus,
    queuedActions,
    retryQueuedActions,
    discardQueuedAction,
    lastSyncAt,
    sessionExpired,
    retryWebSocket,
    openLoginModal,
    dismissSessionExpired,
    authToken,
    activeProbes,
    emconState,
  } = useSimulation();
  const { t, formatNum } = useLocale();

  const roleProfile = ROLE_WORKSPACE_PROFILES[currentRole] || ROLE_WORKSPACE_PROFILES.HQ_COMMANDER;
  const [activeTab, setActiveTab] = useState<OpsTab>(roleProfile.defaultTab);

  // Sync default operations focus when station role switches
  useEffect(() => {
    setActiveTab(roleProfile.defaultTab);
  }, [currentRole, roleProfile.defaultTab]);

  const isDiverged = (tacticalState?.divergence || 0) > 0.4;
  const divergencePct = formatNum((tacticalState?.divergence || 0) * 100, 0);

  const tabMeta: Record<OpsTab, { label: string; icon: React.ReactNode }> = {
    comms: { label: t('tabs.commsNet'), icon: <Radio size={12} aria-hidden="true" /> },
    decisions: { label: t('tabs.orders'), icon: <Crosshair size={12} aria-hidden="true" /> },
    diagnosis: { label: t('tabs.diagnosis'), icon: <Wrench size={12} aria-hidden="true" /> },
    sa: { label: `${t('tabs.saProbes')}${activeProbes.length > 0 ? ` (${activeProbes.length})` : ''}`, icon: <Brain size={12} aria-hidden="true" /> },
    intelligence: { label: t('tabs.intelligence'), icon: <Eye size={12} aria-hidden="true" /> },
  };

  return (
    <div className="app-shell">
      <a href="#main-workspace" className="skip-link">
        {t('meta.skipToContent')}
      </a>

      <Header />

      {/* Application Network Interruption & Pending Action Queue Banners */}
      {authToken && (connectionError || (connectionStatus && connectionStatus !== 'CONNECTED') || (queuedActions && queuedActions.length > 0)) && (
        <div
          role="alert"
          className="a11y-alert-banner"
          style={
            connectionStatus === 'CONNECTED'
              ? { background: 'rgba(15, 23, 42, 0.95)', borderBottomColor: 'var(--amber)', color: 'var(--amber-bright)' }
              : undefined
          }
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span>
              <AlertTriangle size={13} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              {connectionError ||
                (queuedActions && queuedActions.length > 0
                  ? `${queuedActions.length} local action(s) in client queue (${queuedActions.filter((q) => q.status === 'QUEUED_LOCAL').length} awaiting server sync${lastSyncAt ? `, last sync ${new Date(lastSyncAt).toLocaleTimeString()}` : ''}).`
                  : t('common.offlineBanner'))}
            </span>
            {queuedActions && queuedActions.length > 0 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 10 }}>
                {queuedActions.slice(0, 3).map((qa) => (
                  <span key={qa.id} style={{ padding: '1px 6px', border: '1px solid var(--border-bright)', borderRadius: 3 }}>
                    [{qa.status}] {qa.summary}
                    {discardQueuedAction && (qa.status === 'FAILED' || qa.status === 'REJECTED') && (
                      <button
                        type="button"
                        onClick={() => discardQueuedAction(qa.id)}
                        style={{ marginLeft: 5, background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}
                      >
                        ✕
                      </button>
                    )}
                  </span>
                ))}
              </div>
            )}
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            {retryQueuedActions && queuedActions && queuedActions.some((q) => q.status === 'QUEUED_LOCAL') && (
              <button type="button" onClick={() => void retryQueuedActions()} className="btn btn--execute" style={{ padding: '3px 10px', fontSize: 10 }}>
                Sync Queued
              </button>
            )}
            <button type="button" onClick={retryWebSocket} className="btn btn--tactical" style={{ padding: '3px 10px', fontSize: 10 }}>
              <RefreshCw size={11} /> {t('common.reconnectNow')}
            </button>
          </div>
        </div>
      )}

      {sessionExpired && (
        <div role="alert" className="a11y-alert-banner" style={{ background: 'rgba(146, 64, 14, 0.9)', borderBottomColor: 'var(--amber-bright)' }}>
          <span>
            <AlertTriangle size={13} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            {t('common.sessionExpiredBanner')}
          </span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" onClick={openLoginModal} className="btn btn--execute" style={{ padding: '3px 10px', fontSize: 10 }}>
              <LogIn size={11} /> {t('common.reauthenticate')}
            </button>
            <button type="button" onClick={dismissSessionExpired} className="btn" style={{ padding: '3px 8px', fontSize: 10 }}>
              {t('common.dismiss')}
            </button>
          </div>
        </div>
      )}

      {/* Collapsible White Cell Director Control Center (only for WHITE_CELL_DIRECTOR) */}
      <WhiteCellControls />

      {/* Role-Specific Command Context Strip */}
      <div className="role-context-strip" role="region" aria-label="Role Operational Workspace">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Shield size={12} color="var(--cyan-bright)" aria-hidden="true" />
          <strong style={{ color: 'var(--text-bright)' }}>{roleProfile.sectorTitle}</strong>
          <span className="text-muted">· {roleProfile.domainFocus}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {emconState && emconState !== 'ACTIVE' && (
            <StatusBadge tone={emconState === 'SILENT' ? 'critical' : 'warn'}>
              EMCON: {emconState}
            </StatusBadge>
          )}
          <StatusBadge tone={currentRole === 'WHITE_CELL_DIRECTOR' ? 'warn' : currentRole === 'OBSERVER' ? 'neutral' : 'info'}>
            {t(`roles.${currentRole}`)}
          </StatusBadge>
        </div>
      </div>

      {/* SA Divergence Warning Banner */}
      {isDiverged && currentRole !== 'WHITE_CELL_DIRECTOR' && (
        <div role="status" className="warn-banner">
          <div className="warn-banner-left">
            <AlertTriangle size={13} aria-hidden="true" />
            <span>
              [!] {t('map.divergenceAlertTitle')} ({divergencePct}%)
            </span>
          </div>
          <span className="warn-banner-right">{t('map.divergenceAlertDesc')}</span>
        </div>
      )}

      {/* Primary Workspace & Bottom Information Dock */}
      <div className="app-body-col">
        <main id="main-workspace" className="app-workspace" tabIndex={-1}>
          {/* Spacious Tactical Map Column (Canvas-first on main layout, instant Split/Table toggles available) */}
          <section className="app-map-col panel" aria-label={t('map.accessibleSummaryHeading')}>
            <TacticalMap defaultViewMode="CANVAS" />
          </section>

          {/* Right-Side Tabbed Operational Panels */}
          <aside className="app-side-col" aria-label={t('decisions.title')}>
            <div role="tablist" aria-label={t('header.stationRoleLabel')} className="tab-bar">
              {roleProfile.tabs.map((tabId) => {
                const meta = tabMeta[tabId];
                const isSelected = activeTab === tabId;
                return (
                  <button
                    key={tabId}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={`tab-btn${isSelected ? ' tab-btn--active' : ''}`}
                    onClick={() => setActiveTab(tabId)}
                  >
                    {meta.icon}
                    <span>{meta.label}</span>
                  </button>
                );
              })}
            </div>

            <div role="tabpanel" className="panel flex flex-col flex-1 min-h-0 overflow-hidden">
              {activeTab === 'comms' && <CommsTerminal />}
              {activeTab === 'decisions' && <DecisionConsole />}
              {activeTab === 'diagnosis' && <DiagnosisPanel />}
              {activeTab === 'sa' && <SituationAwarenessPanel />}
              {activeTab === 'intelligence' && <IntelligenceSummaryPanel />}
            </div>
          </aside>
        </main>

        {/* Structured Collapsible Bottom Information Workspace */}
        <BottomWorkspace />
      </div>

      {/* Replay & Domain Modals */}
      <ReplayTimelineBar />
      <RoomLobbyModal />
      <ScenarioLibraryModal />
      <ScenarioEditorModal />
      <ProbeModal />
      <AARModal />
      <AdminOpsModal />
      <TrainingHubModal />
      <BriefingModal />
      <LoginModal />
    </div>
  );
};

export function App() {
  return (
    <LocaleProvider>
      <AnnouncerProvider>
        <SimulationProvider>
          <MainLayout />
        </SimulationProvider>
      </AnnouncerProvider>
    </LocaleProvider>
  );
}

export default App;
