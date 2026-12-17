import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { LocaleProvider } from '../src/context/LocaleContext.js';
import { AnnouncerProvider } from '../src/context/AnnouncerContext.js';
import { SimulationContext, type SimulationContextValue } from '../src/context/SimulationContext.js';
import { MainLayout } from '../src/App.js';
import { Header } from '../src/components/Header.js';
import { WhiteCellControls } from '../src/components/WhiteCellControls.js';
import { BottomWorkspace } from '../src/components/BottomWorkspace.js';
import { CommsTerminal } from '../src/components/CommsTerminal.js';
import { TacticalMap } from '../src/components/TacticalMap.js';
import { SituationAwarenessPanel } from '../src/components/SituationAwarenessPanel.js';
import { IntelligenceSummaryPanel } from '../src/components/IntelligenceSummaryPanel.js';
import { EN_TRANSLATIONS } from '../src/i18n/en.js';
import { HI_TRANSLATIONS } from '../src/i18n/hi.js';

function createMockContext(overrides: Partial<SimulationContextValue> = {}): SimulationContextValue {
  const noop = () => {};
  const noopAsync = async () => ({});
  return {
    activeSessionId: 'ses-redesign-01',
    currentRole: 'HQ_COMMANDER',
    currentUser: {
      id: 'usr-hq',
      username: 'hq_cmd',
      displayName: 'Brig. S. Sengupta',
      rank: 'Brig',
      defaultRole: 'HQ_COMMANDER',
      systemRole: 'TRAINEE',
      preferredLang: 'en',
    },
    authToken: 'test-token',
    tacticalState: {
      sessionId: 'ses-redesign-01',
      scenarioTitle: 'Operation Trident Shield',
      tick: 18,
      maxTicks: 180,
      status: 'RUNNING',
      role: 'HQ_COMMANDER',
      divergence: 0.14,
      paceTier: 'PRIMARY',
      beliefTracks: [
        {
          id: 'trk-blue-1',
          entityIdGuess: 'u-trident',
          displayName: 'Trident Main HQ',
          identityEstimate: 'BLUE HQ',
          side: 'BLUE',
          type: 'HQ',
          positionEstimate: { x: 24, y: 26 },
          confidence: 0.94,
          lastUpdatedTick: 18,
          latencyTicks: 0,
          isStale: false,
          believedStatus: 'OPERATIONAL',
        } as any,
        {
          id: 'trk-red-1',
          entityIdGuess: 'u-red-1',
          displayName: 'Hostile Mech Regiment',
          identityEstimate: 'HOSTILE ARMOR',
          side: 'RED',
          type: 'REGIMENT',
          positionEstimate: { x: 68, y: 34 },
          confidence: 0.62,
          lastUpdatedTick: 11,
          latencyTicks: 7,
          isStale: true,
          believedStatus: 'ACTIVE',
        } as any,
      ],
      commLinks: [
        {
          id: 'link-1',
          fromNode: 'u-trident',
          toNode: 'u-land-1',
          paceTier: 'PRIMARY',
          status: 'DEGRADED',
          latencyMs: 320,
          packetLoss: 0.18,
        },
      ],
      unreadMessages: [
        {
          id: 'msg-1',
          fromRole: 'LAND_COMMANDER',
          toRole: 'HQ_COMMANDER',
          content: 'VHF Link experiencing severe EW jamming; requesting ALTERNATE.',
          paceTier: 'PRIMARY',
          status: 'DELIVERED',
          timestamp: Date.now(),
        },
      ],
    },
    isConnected: true,
    activeProbes: [],
    aarReport: null,
    isAAROpen: false,
    soundMuted: true,
    toggleSound: noop,
    setRole: noop,
    setSessionId: noop,
    startSimulation: noop,
    pauseSimulation: noop,
    stepSimulation: noop,
    completeSimulation: noopAsync,
    setTickRate: noop,
    sendMessage: noopAsync,
    submitDecision: noopAsync,
    submitDiagnosis: noopAsync,
    respondToProbe: noopAsync,
    triggerInject: noopAsync,
    openAAR: noop,
    closeAAR: noop,
    refreshSessions: noopAsync,
    availableSessions: [],
    activeRoom: null,
    availableRooms: [],
    isLobbyModalOpen: false,
    openLobbyModal: noop,
    closeLobbyModal: noop,
    refreshRooms: async () => {},
    createRoom: async () => ({} as any),
    joinRoomByCode: async () => ({} as any),
    leaveCurrentRoom: async () => {},
    setMemberReady: async () => {},
    assignMemberRole: async () => {},
    startRoomExercise: async () => {},
    pauseRoomExercise: async () => {},
    loginWithCredentials: async () => {},
    logout: async () => {},
    isLoginModalOpen: false,
    openLoginModal: noop,
    closeLoginModal: noop,
    isAdminOpsOpen: false,
    openAdminOps: noop,
    closeAdminOps: noop,
    preselectedScenarioId: null,
    preselectedTrainingCtx: null,
    launchScenarioInLobby: noop,
    clearPreselectedScenario: noop,
    isReplayMode: false,
    replayTick: 0,
    replayMaxTicks: 180,
    replayIsPlaying: false,
    replaySpeed: 1,
    replayRole: 'HQ_COMMANDER',
    replayMetadata: null,
    replayState: null,
    startReplay: async () => {},
    exitReplay: noop,
    seekReplay: async () => {},
    toggleReplayPlay: noop,
    setReplaySpeed: noop,
    setReplayRole: noop,
    jumpToMarker: noop,
    isScenarioLibraryOpen: false,
    openScenarioLibrary: noop,
    closeScenarioLibrary: noop,
    isScenarioEditorOpen: false,
    editingScenarioId: null,
    openScenarioEditor: noop,
    closeScenarioEditor: noop,
    availableScenarios: [],
    refreshScenarios: async () => {},
    isTrainingHubOpen: false,
    trainingHubTab: 'PACKS',
    openTrainingHub: noop,
    closeTrainingHub: noop,
    briefingTarget: null,
    openBriefing: noop,
    closeBriefing: noop,
    selectedMapTargetId: 'u-trident',
    setSelectedMapTargetId: noop,
    connectionError: null,
    sessionExpired: false,
    dismissSessionExpired: noop,
    retryWebSocket: noop,
    authFetch: async () => new Response(JSON.stringify({}), { status: 200 }),
    sessionDecisions: [
      {
        id: 'dec-1',
        tick: 14,
        role: 'HQ_COMMANDER',
        decision_type: 'ISSUE_ORDER',
        rationale: 'Shift primary voice traffic to HF contingency due to sector jamming.',
        confidence: 0.85,
      },
    ],
    sessionMessages: [
      {
        id: 'msg-1',
        from_role: 'LAND_COMMANDER',
        to_role: 'HQ_COMMANDER',
        content: 'Contact reported North Ridge; RF degraded.',
        pace_tier: 'PRIMARY',
        status: 'DELIVERED',
        sent_tick: 15,
      },
    ],
    sessionEvents: [
      { id: 'ev-1', tick: 12, type: 'EW_JAM', description: 'Barrage jamming active in Sector Alpha.' },
    ],
    completedProbes: [],
    scheduledProbes: [],
    refreshTelemetry: async () => {},
    ...overrides,
  } as any;
}

function renderWithMock(node: React.ReactElement, simOverrides: Partial<SimulationContextValue> = {}) {
  const sim = createMockContext(simOverrides);
  return renderToStaticMarkup(
    <LocaleProvider>
      <AnnouncerProvider>
        <SimulationContext.Provider value={sim}>{node}</SimulationContext.Provider>
      </AnnouncerProvider>
    </LocaleProvider>
  );
}

describe('Complete UI/UX Redesign Regression Suite', () => {
  const origWindow = (globalThis as any).window;
  beforeEach(() => {
    delete (globalThis as any).window;
  });
  afterEach(() => {
    (globalThis as any).window = origWindow;
  });

  it('renders compact command header with full user identity and mobile menu button', () => {
    const html = renderWithMock(<Header />, {
      currentRole: 'HQ_COMMANDER',
      currentUser: {
        id: 'u1',
        username: 'director',
        displayName: 'Col. V. Ramanathan (Chief Instructor)',
        rank: 'Col',
        defaultRole: 'WHITE_CELL_DIRECTOR',
        systemRole: 'INSTRUCTOR',
        preferredLang: 'en',
      },
    });
    expect(html).toContain('cmd-header');
    expect(html).toContain('Col. V. Ramanathan (Chief Instructor)');
    expect(html).toContain('id="btn-mobile-nav"');
    expect(html).toContain('id="btn-settings-menu"');
    expect(html).toContain('id="select-a11y-verbosity"');
    expect(html).toContain('id="btn-complete-exercise"');
  });

  it('keeps White Cell Director panel compact by default and restricts non-Director access', () => {
    const directorHtml = renderWithMock(<WhiteCellControls />, {
      currentRole: 'WHITE_CELL_DIRECTOR',
      currentUser: {
        id: 'u-dir',
        username: 'director',
        displayName: 'Col. V. Ramanathan',
        rank: 'Col',
        defaultRole: 'WHITE_CELL_DIRECTOR',
        systemRole: 'INSTRUCTOR',
        preferredLang: 'en',
      },
    });
    expect(directorHtml).toContain('director-compact-row');
    expect(directorHtml).toContain('id="btn-whitecell-expand"');
    expect(directorHtml).toContain('id="wc-quick-inject"');

    const landHtml = renderWithMock(<WhiteCellControls />, {
      currentRole: 'LAND_COMMANDER',
      currentUser: {
        id: 'u-land',
        username: 'land_cmd',
        displayName: 'Lt. Col. A. Rathore',
        rank: 'Lt. Col',
        defaultRole: 'LAND_COMMANDER',
        systemRole: 'TRAINEE',
        preferredLang: 'en',
      },
    });
    expect(landHtml).not.toContain('whitecell-bar');
    expect(landHtml).not.toContain('id="btn-whitecell-expand"');
  });

  it('renders distinct role workspaces and enforces read-only Observer view', () => {
    const cyberHtml = renderWithMock(<MainLayout />, {
      currentRole: 'CYBER_EW_SPECIALIST',
    });
    expect(cyberHtml).toContain('CYBER &amp; ELECTRONIC WARFARE');
    expect(cyberHtml).toContain('bottom-dock');

    const observerHtml = renderWithMock(<MainLayout />, {
      currentRole: 'OBSERVER',
      currentUser: {
        id: 'u-obs',
        username: 'observer',
        displayName: 'Col. R. Kaushik',
        rank: 'Col',
        defaultRole: 'OBSERVER',
        systemRole: 'OBSERVER',
        preferredLang: 'en',
      },
    });
    expect(observerHtml).toContain('EVALUATOR OBSERVER');
    expect(observerHtml).not.toContain('id="btn-whitecell-expand"');
    expect(observerHtml).not.toContain('id="btn-send-message"');
  });

  it('renders tactical map controls, layer filters, and accessible table summary when requested', () => {
    const html = renderWithMock(<TacticalMap defaultViewMode="CANVAS" />);
    expect(html).toContain('map-toolbar');
    expect(html).toContain('map-layer-bar');
    expect(html).toContain('TRACKS: 2');
    expect(html).toContain('btn-map-fullscreen');

    const splitHtml = renderWithMock(<TacticalMap defaultViewMode="SPLIT" />);
    expect(splitHtml).toContain('Trident Main HQ');
    expect(splitHtml).toContain('Hostile Mech Regiment');
  });

  it('renders structured bottom workspace tabs with live telemetry tables', () => {
    const html = renderWithMock(<BottomWorkspace />);
    expect(html).toContain('bottom-dock');
    expect(html).toContain('btn-bottom-dock-toggle');
    expect(html).toContain(EN_TRANSLATIONS.tabs.unitTable);
    expect(html).toContain(EN_TRANSLATIONS.tabs.eventTimeline);
    expect(html).toContain(EN_TRANSLATIONS.tabs.alerts);
    expect(html).toContain(EN_TRANSLATIONS.tabs.decisionHistory);
    expect(html).toContain(EN_TRANSLATIONS.tabs.commHistory);
    expect(html).toContain('Hostile Mech Regiment');
    expect(html).toContain('7t');
    expect(html).toContain('Trident Main HQ');
  });

  it('renders CommsTerminal PACE strip, SituationAwarenessPanel, and IntelligenceSummaryPanel safely', () => {
    const commsHtml = renderWithMock(<CommsTerminal />);
    expect(commsHtml).toContain('pace-strip');
    expect(commsHtml).toContain('PRIMARY');
    expect(commsHtml).toContain('ALTERNATE');
    expect(commsHtml).toContain('id="btn-send-message"');

    const observerCommsHtml = renderWithMock(<CommsTerminal />, {
      currentRole: 'OBSERVER',
      currentUser: {
        id: 'u-obs',
        username: 'observer',
        displayName: 'Observer',
        rank: 'Col',
        defaultRole: 'OBSERVER',
        systemRole: 'OBSERVER',
        preferredLang: 'en',
      },
    });
    expect(observerCommsHtml).not.toContain('id="btn-send-message"');

    const saHtml = renderWithMock(<SituationAwarenessPanel />, {
      activeProbes: [
        { id: 'prb-1', question: 'Confirm current PACE tier status.', level: 2, targetRole: 'HQ_COMMANDER' },
      ],
    });
    expect(saHtml).toContain('Confirm current PACE tier status.');

    const intelHtml = renderWithMock(<IntelligenceSummaryPanel />);
    expect(intelHtml).toContain('Believed Friendly');
    expect(intelHtml).toContain('14%');
    expect(intelHtml).toContain('1 stale track(s)');
  });

  it('maintains EN/HI dictionary parity across newly added redesign keys', () => {
    expect(EN_TRANSLATIONS.header.dashboard).toBeTruthy();
    expect(HI_TRANSLATIONS.header.dashboard).toBeTruthy();
    expect(EN_TRANSLATIONS.tabs.unitTable).toBeTruthy();
    expect(HI_TRANSLATIONS.tabs.unitTable).toBeTruthy();
    expect(EN_TRANSLATIONS.tabs.commHistory).toBeTruthy();
    expect(HI_TRANSLATIONS.tabs.commHistory).toBeTruthy();
    expect(EN_TRANSLATIONS.whitecell.expandBtn).toBeTruthy();
    expect(HI_TRANSLATIONS.whitecell.expandBtn).toBeTruthy();
  });
});
