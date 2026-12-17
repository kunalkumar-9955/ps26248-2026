import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { LocaleProvider } from '../src/context/LocaleContext.js';
import { AnnouncerProvider } from '../src/context/AnnouncerContext.js';
import { SimulationContext, type SimulationContextValue } from '../src/context/SimulationContext.js';
import { ReplayTimelineBar } from '../src/components/ReplayTimelineBar.js';
import { AARModal } from '../src/components/AARModal.js';
import { WhiteCellControls } from '../src/components/WhiteCellControls.js';
import { AdaptiveEngineTab } from '../src/components/AdaptiveEngineTab.js';
import { HI_TRANSLATIONS, EN_TRANSLATIONS } from '../src/i18n/index.js';

function createBaseMockSim(overrides: Partial<SimulationContextValue> = {}): SimulationContextValue {
  const noop = () => {};
  const noopAsync = async () => ({});
  return {
    activeSessionId: 'ses-adapt-ui-01',
    currentRole: 'WHITE_CELL_DIRECTOR',
    currentUser: {
      id: 'usr-white-cell',
      username: 'director',
      displayName: 'Col. V. Ramanathan',
      rank: 'Col',
      defaultRole: 'WHITE_CELL_DIRECTOR',
      systemRole: 'INSTRUCTOR',
      preferredLang: 'en',
    },
    authToken: 'test-token',
    tacticalState: {
      sessionId: 'ses-adapt-ui-01',
      scenarioTitle: 'PACK-02 Mirage Ledger',
      tick: 30,
      maxTicks: 180,
      status: 'RUNNING',
      role: 'WHITE_CELL_DIRECTOR',
      divergence: 0.1,
      beliefTracks: [],
      commLinks: [],
      unreadMessages: [],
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
    isReplayMode: true,
    replayTick: 35,
    replayMaxTicks: 180,
    replayIsPlaying: false,
    replaySpeed: 1,
    replayRole: 'LAND_COMMANDER',
    replayMetadata: {
      scenarioTitle: 'PACK-02 Mirage Ledger',
      seed: 4242,
      markers: { decisions: [], injects: [], probes: [], messages: [], adaptations: [] },
    },
    replayState: {
      tick: 35,
      adaptiveState: {
        level: 'ADVANCED',
        policyMode: 'CHALLENGE',
        frozen: false,
        baselineLevel: 'INTERMEDIATE',
      },
    },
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
    trainingHubTab: 'ADAPTIVE',
    openTrainingHub: noop,
    closeTrainingHub: noop,
    briefingTarget: null,
    openBriefing: noop,
    closeBriefing: noop,
    selectedMapTargetId: null,
    setSelectedMapTargetId: noop,
    connectionError: null,
    sessionExpired: false,
    dismissSessionExpired: noop,
    retryWebSocket: noop,
    authFetch: async () => new Response('{}', { status: 200 }),
    ...overrides,
  };
}

describe('Phase 11: Web Adaptive UI, Replay HUD Reconstruction, AAR Feedback & EN/HI Labels', () => {
  const origWindow = (globalThis as any).window;
  let mockStorage: Map<string, string>;

  beforeEach(() => {
    mockStorage = new Map<string, string>();
    (globalThis as any).window = {
      localStorage: {
        getItem: (k: string) => mockStorage.get(k) ?? null,
        setItem: (k: string, v: string) => mockStorage.set(k, v),
        removeItem: (k: string) => mockStorage.delete(k),
      },
      matchMedia: () => ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
    };
  });

  afterEach(() => {
    (globalThis as any).window = origWindow;
  });

  it('1. Renders reconstructed historical difficulty inside ReplayTimelineBar cleanly in English & Hindi', () => {
    const enHtml = renderToStaticMarkup(
      <LocaleProvider>
        <AnnouncerProvider>
          <SimulationContext.Provider value={createBaseMockSim()}>
            <ReplayTimelineBar />
          </SimulationContext.Provider>
        </AnnouncerProvider>
      </LocaleProvider>
    );
    expect(enHtml).toContain('replay-adaptive-badge');
    expect(enHtml).toContain(`${EN_TRANSLATIONS.adaptive.replayDifficultyPrefix}: ADVANCED (CHALLENGE)`);

    mockStorage.set('ps26248_lang', 'hi');
    const hiHtml = renderToStaticMarkup(
      <LocaleProvider>
        <AnnouncerProvider>
          <SimulationContext.Provider value={createBaseMockSim()}>
            <ReplayTimelineBar />
          </SimulationContext.Provider>
        </AnnouncerProvider>
      </LocaleProvider>
    );
    expect(hiHtml).toContain(`${HI_TRANSLATIONS.adaptive.replayDifficultyPrefix}: ADVANCED (CHALLENGE)`);
  });

  it('2. Exposes Adaptive Engine quick entry in WhiteCellControls and renders AAR Adaptive tab', () => {
    const wcHtml = renderToStaticMarkup(
      <LocaleProvider>
        <AnnouncerProvider>
          <SimulationContext.Provider value={createBaseMockSim()}>
            <WhiteCellControls />
          </SimulationContext.Provider>
        </AnnouncerProvider>
      </LocaleProvider>
    );
    expect(wcHtml).toContain('btn-whitecell-adaptive');
    expect(wcHtml).toContain(EN_TRANSLATIONS.adaptive.tabLabel);

    const aarHtml = renderToStaticMarkup(
      <LocaleProvider>
        <AnnouncerProvider>
          <SimulationContext.Provider
            value={createBaseMockSim({
              isAAROpen: true,
              aarReport: {
                sessionId: 'ses-adapt-ui-01',
                scenarioTitle: 'PACK-02',
                ticksCompleted: 60,
                maxTicks: 180,
                scores: { composite: 82, process: { total: 84 }, outcome: { total: 80 } },
                messageTelemetry: { total: 4, delivered: 3, dropped: 1 },
                decisions: [],
                diagnoses: [],
                annotations: [],
                adaptiveTelemetry: { baselineLevel: 'INTERMEDIATE', finalLevel: 'ADVANCED', policyMode: 'CHALLENGE', approvedCount: 1, rejectedCount: 0, history: [] },
                personalizedFeedback: { role: 'LAND_COMMANDER', demonstratedStrengths: ['PACE'], unmetObjectives: [], confidenceVsCorrectness: { interpretation: 'Calibrated' }, informationVerificationPerformance: { contradictionAwareness: 'Checked' } },
              },
            })}
          >
            <AARModal />
          </SimulationContext.Provider>
        </AnnouncerProvider>
      </LocaleProvider>
    );
    expect(aarHtml).toContain('Adaptive &amp; Feedback');
  });

  it('3. Enforces UI role gating on AdaptiveEngineTab between Instructor and Trainee with accessible labels & Hindi switch', () => {
    const noop = () => {};
    const instrHtml = renderToStaticMarkup(
      <LocaleProvider>
        <AnnouncerProvider>
          <SimulationContext.Provider value={createBaseMockSim({ currentRole: 'WHITE_CELL_DIRECTOR' })}>
            <AdaptiveEngineTab
              selectedSessionId="ses-adapt-ui-01"
              onSelectSession={noop}
              allSessionIds={['ses-adapt-ui-01']}
              onNotify={noop}
            />
          </SimulationContext.Provider>
        </AnnouncerProvider>
      </LocaleProvider>
    );
    expect(instrHtml).toContain('for="adaptive-session-select"');
    expect(instrHtml).toContain('ADAPTIVE SIMULATION INTELLIGENCE &amp; INSTRUCTOR OVERSIGHT');

    const traineeHtml = renderToStaticMarkup(
      <LocaleProvider>
        <AnnouncerProvider>
          <SimulationContext.Provider
            value={createBaseMockSim({
              currentRole: 'LAND_COMMANDER',
              currentUser: {
                id: 'usr-land-cmd',
                username: 'land_cmd',
                displayName: 'Lt. Col. A. Rathore',
                rank: 'LT_COLONEL',
                defaultRole: 'LAND_COMMANDER',
                systemRole: 'TRAINEE',
                preferredLang: 'en',
              },
            })}
          >
            <AdaptiveEngineTab
              selectedSessionId="ses-adapt-ui-01"
              onSelectSession={noop}
              allSessionIds={['ses-adapt-ui-01']}
              onNotify={noop}
            />
          </SimulationContext.Provider>
        </AnnouncerProvider>
      </LocaleProvider>
    );
    expect(traineeHtml).not.toContain('INSTRUCTOR HUMAN-IN-THE-LOOP OVERSIGHT CONSOLE');

    mockStorage.set('ps26248_lang', 'hi');
    const hiAdaptiveHtml = renderToStaticMarkup(
      <LocaleProvider>
        <AnnouncerProvider>
          <SimulationContext.Provider value={createBaseMockSim()}>
            <AdaptiveEngineTab
              selectedSessionId="ses-adapt-ui-01"
              onSelectSession={noop}
              allSessionIds={['ses-adapt-ui-01']}
              onNotify={noop}
            />
          </SimulationContext.Provider>
        </AnnouncerProvider>
      </LocaleProvider>
    );
    expect(hiAdaptiveHtml).toContain(HI_TRANSLATIONS.adaptive.panelTitle);
  });
});
