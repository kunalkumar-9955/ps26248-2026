import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  buildQueuedAction,
  flushActionQueue,
} from '../src/utils/networkQueue.js';
import { LocaleProvider } from '../src/context/LocaleContext.js';
import { AnnouncerProvider } from '../src/context/AnnouncerContext.js';
import { SimulationContext, type SimulationContextValue } from '../src/context/SimulationContext.js';
import { Header } from '../src/components/Header.js';
import { CommsTerminal } from '../src/components/CommsTerminal.js';

function createNetMock(overrides: Partial<SimulationContextValue> = {}): SimulationContextValue {
  const noop = () => {};
  const noopAsync = async () => ({});
  return {
    activeSessionId: 'ses-net-01',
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
    authToken: 'tok-net',
    tacticalState: {
      sessionId: 'ses-net-01',
      scenarioTitle: 'Operation Amber',
      tick: 15,
      maxTicks: 180,
      status: 'RUNNING',
      role: 'HQ_COMMANDER',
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

describe('Phase 16 Network Resilience, Pending Action Queue & Tactical Comms UI', () => {
  const origWindow = (globalThis as any).window;
  beforeEach(() => {
    delete (globalThis as any).window;
  });
  afterEach(() => {
    (globalThis as any).window = origWindow;
  });

  it('queues actions cleanly while offline, rejects expired items safely, and flushes with idempotency keys', async () => {
    const validDecision = buildQueuedAction({
      id: 'dec_valid_1',
      kind: 'DECISION',
      sessionId: 'ses-1',
      userId: 'usr-1',
      role: 'HQ_COMMANDER',
      endpoint: '/api/decisions/ses-1',
      payload: { decisionType: 'HOLD', rationale: 'Hold sector pending comms restore.' },
      summary: 'Order [HOLD]',
      nowMs: Date.now(),
      ttlMs: 60_000,
    });

    const expiredMsg = buildQueuedAction({
      id: 'msg_expired_1',
      kind: 'MESSAGE',
      sessionId: 'ses-1',
      userId: 'usr-1',
      role: 'HQ_COMMANDER',
      endpoint: '/api/messages/ses-1/send',
      payload: { toRole: 'LAND_COMMANDER', content: 'Stale offline traffic' },
      summary: 'Expired msg',
      nowMs: Date.now() - 120_000,
      ttlMs: 30_000,
    });

    const forbiddenAction = buildQueuedAction({
      id: 'dec_rejected_1',
      kind: 'DECISION',
      sessionId: 'ses-1',
      userId: 'usr-1',
      role: 'HQ_COMMANDER',
      endpoint: '/api/decisions/ses-1',
      payload: { decisionType: 'ENGAGE', rationale: 'Rejected action' },
      summary: 'Rejected action',
      nowMs: Date.now(),
      ttlMs: 60_000,
    });

    const seenHeaders: Array<string | null> = [];
    const mockFetch = async (_url: string, opts?: RequestInit) => {
      const headers = opts?.headers as Record<string, string>;
      seenHeaders.push(headers?.['X-Idempotency-Key'] || null);
      if (headers?.['X-Idempotency-Key'] === 'dec_rejected_1') {
        return new Response(JSON.stringify({ error: 'Forbidden after role reassignment' }), { status: 403 });
      }
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    };

    const result = await flushActionQueue([validDecision, expiredMsg, forbiddenAction], mockFetch, 'ses-1', 'usr-1');
    expect(result.acceptedCount).toBe(1);
    expect(result.expiredCount).toBe(1);
    expect(result.rejectedCount).toBe(1);
    // Expired action was NEVER transmitted to server!
    expect(seenHeaders).toEqual(['dec_valid_1', 'dec_rejected_1']);
    expect(result.updatedQueue.find((i) => i.id === 'msg_expired_1')?.status).toBe('FAILED');
    expect(result.updatedQueue.find((i) => i.id === 'dec_rejected_1')?.status).toBe('REJECTED');
  });

  it('displays distinct RECONNECTING, SERVER UNAVAILABLE, RTT latency, and QUEUE states in Header', () => {
    const connHtml = renderToStaticMarkup(
      <LocaleProvider>
        <AnnouncerProvider>
          <SimulationContext.Provider
            value={createNetMock({ isConnected: true, connectionStatus: 'CONNECTED', networkLatencyMs: 18 })}
          >
            <Header />
          </SimulationContext.Provider>
        </AnnouncerProvider>
      </LocaleProvider>
    );
    expect(connHtml).toContain('(18ms)');

    const reconHtml = renderToStaticMarkup(
      <LocaleProvider>
        <AnnouncerProvider>
          <SimulationContext.Provider
            value={createNetMock({
              isConnected: false,
              connectionStatus: 'RECONNECTING',
              reconnectAttempt: 3,
              maxReconnectAttempts: 8,
              queuedActions: [
                buildQueuedAction({
                  id: 'q1',
                  kind: 'DECISION',
                  sessionId: 'ses-net-01',
                  userId: 'usr-hq',
                  role: 'HQ_COMMANDER',
                  endpoint: '/api/decisions/ses-net-01',
                  payload: {},
                  summary: 'Pending order',
                }),
              ],
            })}
          >
            <Header />
          </SimulationContext.Provider>
        </AnnouncerProvider>
      </LocaleProvider>
    );
    expect(reconHtml).toContain('RECONNECTING (3/8)');
    expect(reconHtml).toContain('QUEUE: 1');

    const unavailHtml = renderToStaticMarkup(
      <LocaleProvider>
        <AnnouncerProvider>
          <SimulationContext.Provider
            value={createNetMock({ isConnected: false, connectionStatus: 'SERVER_UNAVAILABLE' })}
          >
            <Header />
          </SimulationContext.Provider>
        </AnnouncerProvider>
      </LocaleProvider>
    );
    expect(unavailHtml).toContain('SERVER UNAVAILABLE');
  });

  it('renders EMCON selector and delivered message ACK action in CommsTerminal', () => {
    const html = renderToStaticMarkup(
      <LocaleProvider>
        <AnnouncerProvider>
          <SimulationContext.Provider
            value={createNetMock({
              emconState: 'REDUCED',
              setEmconMode: async () => ({}),
              acknowledgeMessage: async () => ({}),
              sessionMessages: [
                {
                  id: 'msg-rx-1',
                  from_role: 'LAND_COMMANDER',
                  to_role: 'HQ_COMMANDER',
                  content: 'Enemy artillery detected North ridge.',
                  pace_tier: 'ALTERNATE',
                  status: 'DELIVERED',
                  sent_at_tick: 12,
                },
              ],
            })}
          >
            <CommsTerminal />
          </SimulationContext.Provider>
        </AnnouncerProvider>
      </LocaleProvider>
    );
    expect(html).toContain('EMCON: REDUCED');
    expect(html).toContain('>ACK<');
  });
});
