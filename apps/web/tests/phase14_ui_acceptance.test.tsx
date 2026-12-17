import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { LocaleProvider } from '../src/context/LocaleContext.js';
import { AnnouncerProvider } from '../src/context/AnnouncerContext.js';
import { SimulationContext, type SimulationContextValue } from '../src/context/SimulationContext.js';
import { ReplayTimelineBar } from '../src/components/ReplayTimelineBar.js';
import { DecisionConsole } from '../src/components/DecisionConsole.js';
import { DiagnosisPanel } from '../src/components/DiagnosisPanel.js';
import { Header } from '../src/components/Header.js';

function createMockSim(overrides: Partial<SimulationContextValue> = {}): SimulationContextValue {
  const noop = () => {};
  const noopAsync = async () => ({});
  return {
    activeSessionId: 'ses-p14-ui',
    currentRole: 'LAND_COMMANDER',
    currentUser: {
      id: 'usr-land',
      username: 'land_cmd',
      displayName: 'Col. R. K. Nair',
      rank: 'Col',
      defaultRole: 'LAND_COMMANDER',
      systemRole: 'TRAINEE',
      preferredLang: 'en',
    },
    authToken: 'test-token',
    tacticalState: {
      sessionId: 'ses-p14-ui',
      scenarioTitle: 'Operation Amber Corridor',
      tick: 12,
      maxTicks: 180,
      status: 'RUNNING',
      role: 'LAND_COMMANDER',
      divergence: 0.08,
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
    replayTick: 12,
    replayMaxTicks: 180,
    replayIsPlaying: false,
    replaySpeed: 1,
    replayRole: 'LAND_COMMANDER',
    replayMetadata: {
      scenarioTitle: 'Operation Amber Corridor',
      seed: 1001,
      markers: { decisions: [], injects: [], probes: [], messages: [], adaptations: [] },
    },
    replayState: {
      tick: 12,
      adaptiveState: { level: 'INTERMEDIATE', policyMode: 'STANDARD', frozen: false, baselineLevel: 'INTERMEDIATE' },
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
    trainingHubTab: 'PACKS',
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

function renderWithCtx(sim: SimulationContextValue, el: React.ReactElement): string {
  return renderToStaticMarkup(
    React.createElement(
      LocaleProvider,
      null,
      React.createElement(
        AnnouncerProvider,
        null,
        React.createElement(SimulationContext.Provider, { value: sim }, el)
      )
    )
  );
}

describe('Phase 14: UI Workflow Regression & Accessibility Acceptance Checks', () => {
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
      matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
    };
  });

  afterEach(() => {
    (globalThis as any).window = origWindow;
  });

  it('1. Enforces ReplayTimelineBar perspective scoping (P14-DEF-02): Trainees see only own role; Director sees all perspectives', () => {
    const traineeHtml = renderWithCtx(
      createMockSim({ currentRole: 'LAND_COMMANDER', replayRole: 'LAND_COMMANDER' }),
      React.createElement(ReplayTimelineBar)
    );
    expect(traineeHtml).toContain('BRAVO-LEAD');
    expect(traineeHtml).not.toContain('OVERLORD-CTRL');
    expect(traineeHtml).not.toContain('TRIDENT-MAIN');
    expect(traineeHtml).not.toContain('EAGLE-EYE');

    const directorHtml = renderWithCtx(
      createMockSim({ currentRole: 'WHITE_CELL_DIRECTOR', replayRole: 'WHITE_CELL_DIRECTOR' }),
      React.createElement(ReplayTimelineBar)
    );
    expect(directorHtml).toContain('OVERLORD-CTRL');
    expect(directorHtml).toContain('BRAVO-LEAD');
    expect(directorHtml).toContain('TRIDENT-MAIN');
    expect(directorHtml).toContain('EAGLE-EYE');
  });

  it('2. Renders DecisionConsole and DiagnosisPanel accessible labels & bilingual UI cleanly without external URLs', () => {
    const stripXmlns = (html: string) => html.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '');
    const decHtml = renderWithCtx(createMockSim(), React.createElement(DecisionConsole));
    expect(decHtml).toContain('LAND_COMMANDER');
    expect(stripXmlns(decHtml)).not.toContain('http://');
    expect(stripXmlns(decHtml)).not.toContain('https://');

    const diagHtml = renderWithCtx(createMockSim(), React.createElement(DiagnosisPanel));
    expect(diagHtml).toContain('id="diag-cause"');
    expect(diagHtml).toContain('id="diag-evidence"');
    expect(stripXmlns(diagHtml)).not.toContain('http://');
    expect(stripXmlns(diagHtml)).not.toContain('https://');
  });

  it('3. Enforces Header least-privilege button gating for ADMIN vs Instructor and aligned RESTRICTED classification badge', () => {
    const adminHeader = renderWithCtx(
      createMockSim({
        currentRole: 'OBSERVER',
        currentUser: {
          id: 'usr-admin',
          username: 'admin',
          displayName: 'Sys Admin',
          rank: 'Col',
          defaultRole: 'OBSERVER',
          systemRole: 'ADMIN',
          preferredLang: 'en',
        },
      }),
      React.createElement(Header)
    );
    expect(adminHeader).toContain('RESTRICTED // DSSC');
    expect(adminHeader).toContain('id="btn-admin-ops"');
    expect(adminHeader).not.toContain('id="btn-complete-exercise"');
    expect(adminHeader).not.toContain('SECRET // NOFORN');

    const instHeader = renderWithCtx(
      createMockSim({
        currentRole: 'WHITE_CELL_DIRECTOR',
        currentUser: {
          id: 'usr-dir',
          username: 'director',
          displayName: 'Directing Staff',
          rank: 'Col',
          defaultRole: 'WHITE_CELL_DIRECTOR',
          systemRole: 'INSTRUCTOR',
          preferredLang: 'en',
        },
      }),
      React.createElement(Header)
    );
    expect(instHeader).toContain('id="btn-complete-exercise"');
  });
});
