import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import type { PlayerRole, Message, TimedInject, Decision } from '@ps26248/schema';
import type { UserProfile, TacticalState, RoomRecord } from '../types.js';
import { audio } from '../utils/audio.js';
import { useLocale } from './LocaleContext.js';
import { useAnnouncer } from './AnnouncerContext.js';
import {
  buildQueuedAction,
  clearPersistedQueue,
  createClientActionId,
  flushActionQueue,
  loadPersistedQueue,
  savePersistedQueue,
  type QueuedActionItem,
} from '../utils/networkQueue.js';

export type AppConnectionStatus = 'CONNECTED' | 'RECONNECTING' | 'DISCONNECTED' | 'SERVER_UNAVAILABLE';

export type TrainingHubTab = 'PACKS' | 'CURRICULUM' | 'ASSESSMENT' | 'REVIEW' | 'HISTORY' | 'COMPARE' | 'ADAPTIVE';

export interface BriefingTarget {
  targetId: string;
  sessionId?: string;
  roomId?: string;
}

export interface TrainingRoomContext {
  curriculumId?: string;
  curriculumVersion?: number;
  exerciseId?: string;
}

export interface SimulationContextValue {
  activeSessionId: string | null;
  currentRole: PlayerRole;
  currentUser: UserProfile | null;
  authToken: string | null;
  tacticalState: TacticalState | null;
  isConnected: boolean;
  activeProbes: any[];
  aarReport: any | null;
  isAAROpen: boolean;
  soundMuted: boolean;
  toggleSound: () => void;
  setRole: (role: PlayerRole) => void;
  setSessionId: (id: string) => void;
  startSimulation: () => void;
  pauseSimulation: () => void;
  stepSimulation: () => void;
  completeSimulation: () => Promise<any>;
  setTickRate: (rateMs: number) => void;
  sendMessage: (
    toRole: string,
    content: string,
    paceTier?: 'PRIMARY' | 'ALTERNATE' | 'CONTINGENCY' | 'EMERGENCY'
  ) => Promise<any>;
  submitDecision: (decision: Partial<Decision>) => Promise<any>;
  submitDiagnosis: (params: {
    suspectedCause: any;
    affectedSystems: string[];
    evidenceText: string;
    remediationAttempted: string;
  }) => Promise<any>;
  respondToProbe: (probeId: string, question: string, level: number, answer: string) => Promise<any>;
  triggerInject: (inject: TimedInject) => Promise<any>;
  openAAR: () => void;
  closeAAR: () => void;
  refreshSessions: () => Promise<any>;
  availableSessions: any[];
  // Phase 4: Room & Lobby state
  activeRoom: RoomRecord | null;
  availableRooms: RoomRecord[];
  isLobbyModalOpen: boolean;
  openLobbyModal: () => void;
  closeLobbyModal: () => void;
  refreshRooms: () => Promise<void>;
  createRoom: (name: string, scenarioId: string, limit?: number, trainingCtx?: TrainingRoomContext) => Promise<RoomRecord>;
  joinRoomByCode: (joinCode: string) => Promise<RoomRecord>;
  leaveCurrentRoom: () => Promise<void>;
  setMemberReady: (isReady: boolean) => Promise<void>;
  assignMemberRole: (targetUserId: string, role: PlayerRole) => Promise<void>;
  startRoomExercise: () => Promise<void>;
  pauseRoomExercise: () => Promise<void>;
  loginWithCredentials: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  isLoginModalOpen: boolean;
  openLoginModal: () => void;
  closeLoginModal: () => void;
  isAdminOpsOpen: boolean;
  openAdminOps: () => void;
  closeAdminOps: () => void;
  preselectedScenarioId: string | null;
  preselectedTrainingCtx: TrainingRoomContext | null;
  launchScenarioInLobby: (scenarioId: string, trainingCtx?: TrainingRoomContext) => void;
  clearPreselectedScenario: () => void;
  // Phase 3: Replay state
  isReplayMode: boolean;
  replayTick: number;
  replayMaxTicks: number;
  replayIsPlaying: boolean;
  replaySpeed: number;
  replayRole: PlayerRole;
  replayMetadata: any | null;
  replayState: any | null;
  startReplay: (sessionId?: string) => Promise<void>;
  exitReplay: () => void;
  seekReplay: (tick: number, roleOverride?: PlayerRole, sessionOverride?: string) => Promise<void>;
  toggleReplayPlay: () => void;
  setReplaySpeed: (speed: number) => void;
  setReplayRole: (role: PlayerRole) => void;
  jumpToMarker: (type: 'decision' | 'inject' | 'probe', direction?: 'next' | 'prev') => void;
  // Phase 5: Scenario Builder & Library
  isScenarioLibraryOpen: boolean;
  openScenarioLibrary: () => void;
  closeScenarioLibrary: () => void;
  isScenarioEditorOpen: boolean;
  editingScenarioId: string | null;
  openScenarioEditor: (scenarioId?: string) => void;
  closeScenarioEditor: () => void;
  availableScenarios: any[];
  refreshScenarios: () => Promise<void>;
  // Phase 9: Training Content, Curriculum & Assessment Hub
  isTrainingHubOpen: boolean;
  trainingHubTab: TrainingHubTab;
  openTrainingHub: (tab?: TrainingHubTab) => void;
  closeTrainingHub: () => void;
  briefingTarget: BriefingTarget | null;
  openBriefing: (targetId: string, sessionId?: string, roomId?: string) => void;
  closeBriefing: () => void;
  // Phase 10: Accessibility, Map Selection Sync & Connection Recovery
  selectedMapTargetId: string | null;
  setSelectedMapTargetId: (id: string | null) => void;
  connectionError: string | null;
  sessionExpired: boolean;
  dismissSessionExpired: () => void;
  retryWebSocket: () => void;
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
  // UI Redesign Telemetry Feeds (populated dynamically from real REST + WS APIs)
  sessionDecisions?: any[];
  sessionMessages?: any[];
  sessionEvents?: any[];
  completedProbes?: any[];
  scheduledProbes?: any[];
  refreshTelemetry?: () => Promise<void>;
  // Application Network Resilience, Connection Quality & Offline Queue
  connectionStatus?: AppConnectionStatus;
  lastSyncAt?: string | null;
  networkLatencyMs?: number | null;
  reconnectAttempt?: number;
  maxReconnectAttempts?: number;
  emconState?: 'ACTIVE' | 'REDUCED' | 'SILENT';
  setEmconMode?: (mode: 'ACTIVE' | 'REDUCED' | 'SILENT') => Promise<any>;
  acknowledgeMessage?: (messageId: string) => Promise<any>;
  queuedActions?: QueuedActionItem[];
  retryQueuedActions?: () => Promise<void>;
  discardQueuedAction?: (id: string) => void;
}

export const SimulationContext = createContext<SimulationContextValue | null>(null);

export const SimulationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeSessionId, setActiveSessionId] = useState<string>('ses-primary');
  const [currentRole, setCurrentRole] = useState<PlayerRole>('HQ_COMMANDER');

  const [authToken, setAuthToken] = useState<string | null>(() => {
    try {
      return typeof localStorage !== 'undefined' ? localStorage.getItem('ps26248_auth_token') || null : null;
    } catch {
      return null;
    }
  });

  const [currentUser, setCurrentUser] = useState<UserProfile | null>(() => {
    try {
      if (typeof localStorage === 'undefined' || !localStorage.getItem('ps26248_auth_token')) return null;
      const saved = localStorage.getItem('ps26248_user');
      if (saved) return JSON.parse(saved);
    } catch {}
    return null;
  });

  const [isLoginModalOpen, setIsLoginModalOpen] = useState<boolean>(false);
  const [isAdminOpsOpen, setIsAdminOpsOpen] = useState<boolean>(false);
  const [preselectedScenarioId, setPreselectedScenarioId] = useState<string | null>(null);
  const [preselectedTrainingCtx, setPreselectedTrainingCtx] = useState<TrainingRoomContext | null>(null);

  const [activeRoom, setActiveRoom] = useState<RoomRecord | null>(null);
  const [availableRooms, setAvailableRooms] = useState<RoomRecord[]>([]);
  const [isLobbyModalOpen, setIsLobbyModalOpen] = useState<boolean>(false);

  const [availableSessions, setAvailableSessions] = useState<any[]>([]);
  const [tacticalState, setTacticalState] = useState<TacticalState | null>(null);
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [activeProbes, setActiveProbes] = useState<any[]>([]);
  const [aarReport, setAarReport] = useState<any | null>(null);
  const [isAAROpen, setIsAAROpen] = useState<boolean>(false);
  const [soundMuted, setSoundMuted] = useState<boolean>(false);

  // Replay state
  const [isReplayMode, setIsReplayMode] = useState<boolean>(false);
  const [replayTick, setReplayTick] = useState<number>(0);
  const [replayMaxTicks, setReplayMaxTicks] = useState<number>(600);
  const [replayIsPlaying, setReplayIsPlaying] = useState<boolean>(false);
  const [replaySpeed, setReplaySpeed] = useState<number>(1);
  const [replayRole, setReplayRole] = useState<PlayerRole>('HQ_COMMANDER');
  const [replayMetadata, setReplayMetadata] = useState<any | null>(null);
  const [replayState, setReplayState] = useState<any | null>(null);

  // Phase 5: Scenario Builder & Library state
  const [isScenarioLibraryOpen, setIsScenarioLibraryOpen] = useState<boolean>(false);
  const [isScenarioEditorOpen, setIsScenarioEditorOpen] = useState<boolean>(false);
  const [editingScenarioId, setEditingScenarioId] = useState<string | null>(null);
  const [availableScenarios, setAvailableScenarios] = useState<any[]>([]);

  // Phase 9: Training Hub & Role Briefing Modal state
  const [isTrainingHubOpen, setIsTrainingHubOpen] = useState<boolean>(false);
  const [trainingHubTab, setTrainingHubTab] = useState<TrainingHubTab>('PACKS');
  const [briefingTarget, setBriefingTarget] = useState<BriefingTarget | null>(null);

  // Phase 10: Human Factors, Accessibility & Recovery State
  const { hydratePreferredLocale, t } = useLocale();
  const { announce } = useAnnouncer();
  const [selectedMapTargetId, setSelectedMapTargetId] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState<boolean>(false);
  const [wsReconnectNonce, setWsReconnectNonce] = useState<number>(0);

  // Live role-scoped telemetry streams
  const [sessionDecisions, setSessionDecisions] = useState<any[]>([]);
  const [sessionMessages, setSessionMessages] = useState<any[]>([]);
  const [sessionEvents, setSessionEvents] = useState<any[]>([]);
  const [completedProbes, setCompletedProbes] = useState<any[]>([]);
  const [scheduledProbes, setScheduledProbes] = useState<any[]>([]);

  // Application network resilience & offline queue state
  const MAX_RECONNECT_ATTEMPTS = 8;
  const [connectionStatus, setConnectionStatus] = useState<AppConnectionStatus>('DISCONNECTED');
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [networkLatencyMs, setNetworkLatencyMs] = useState<number | null>(null);
  const [reconnectAttempt, setReconnectAttempt] = useState<number>(0);
  const [emconState, setEmconState] = useState<'ACTIVE' | 'REDUCED' | 'SILENT'>('ACTIVE');
  const [queuedActions, setQueuedActions] = useState<QueuedActionItem[]>(() =>
    loadPersistedQueue(currentUser?.id)
  );
  const pingSentAtRef = useRef<Map<string, number>>(new Map());
  const isFlushingQueueRef = useRef<boolean>(false);
  const queuedActionsRef = useRef<QueuedActionItem[]>(queuedActions);
  queuedActionsRef.current = queuedActions;

  useEffect(() => {
    setQueuedActions(loadPersistedQueue(currentUser?.id));
  }, [currentUser?.id]);

  useEffect(() => {
    if (currentUser?.id) {
      savePersistedQueue(currentUser.id, queuedActions);
    }
  }, [currentUser?.id, queuedActions]);

  const activeRoomId = activeRoom?.id || null;
  const activeRoomIdRef = useRef<string | null>(activeRoomId);
  activeRoomIdRef.current = activeRoomId;
  const activeSessionIdRef = useRef<string>(activeSessionId);
  activeSessionIdRef.current = activeSessionId;
  const wsRef = useRef<WebSocket | null>(null);
  const wsHasConnectedRef = useRef<boolean>(false);
  const wsLastServerSeqRef = useRef<number>(0);
  const lastMsgCountRef = useRef<number>(0);
  const lastDivergedRef = useRef<boolean>(false);
  const isReplayModeRef = useRef<boolean>(false);
  isReplayModeRef.current = isReplayMode;

  const toggleSound = () => {
    const next = !soundMuted;
    setSoundMuted(next);
    audio.setMuted(next);
  };

  const clearAuthSession = useCallback(() => {
    setAuthToken(null);
    setCurrentUser(null);
    setActiveRoom(null);
    setTacticalState(null);
    setActiveProbes([]);
    setAarReport(null);
    setIsAAROpen(false);
    setIsAdminOpsOpen(false);
    setIsTrainingHubOpen(false);
    setBriefingTarget(null);
    setPreselectedTrainingCtx(null);
    setIsReplayMode(false);
    setSessionDecisions([]);
    setSessionMessages([]);
    setSessionEvents([]);
    setCompletedProbes([]);
    setScheduledProbes([]);
    clearPersistedQueue(currentUser?.id);
    setQueuedActions([]);
    setConnectionStatus('DISCONNECTED');
    setLastSyncAt(null);
    setNetworkLatencyMs(null);
    setReconnectAttempt(0);
    setEmconState('ACTIVE');
    localStorage.removeItem('ps26248_auth_token');
    localStorage.removeItem('ps26248_user');
  }, [currentUser?.id]);

  // Authenticated fetch helper (never sends spoofed x-user-role headers)
  const authFetch = useCallback(
    async (url: string, options: RequestInit = {}) => {
      const headers = new Headers(options.headers || {});
      if (authToken) {
        headers.set('Authorization', `Bearer ${authToken}`);
        headers.set('x-auth-token', authToken);
      }
      const res = await fetch(url, { ...options, headers });
      if (res.status === 401 && authToken && !url.includes('/api/auth/login')) {
        setSessionExpired(true);
        announce(t('common.sessionExpiredBanner'), 'assertive', 'ERROR');
        clearAuthSession();
      }
      return res;
    },
    [authToken, clearAuthSession, announce, t]
  );

  // Verify existing stored token via /api/auth/me on mount / token change
  useEffect(() => {
    if (!authToken) return;
    let cancelled = false;
    fetch('/api/auth/me', {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        if (data?.user) {
          setCurrentUser(data.user);
          localStorage.setItem('ps26248_user', JSON.stringify(data.user));
          hydratePreferredLocale(data.user.preferredLang);
          setCurrentRole((prev) => (activeRoom ? prev : data.user.defaultRole));
        } else {
          setSessionExpired(true);
          clearAuthSession();
        }
      })
      .catch(() => {
        // Keep current state on transient network glitch; HTTP 401 triggers clearAuthSession above
      });
    return () => {
      cancelled = true;
    };
  }, [authToken, clearAuthSession, hydratePreferredLocale]);

  const refreshSessions = useCallback(async () => {
    if (!authToken) return;
    try {
      const res = await authFetch('/api/sessions');
      if (res.ok) {
        const data = await res.json();
        setAvailableSessions(data.sessions || []);
        if (!activeRoomIdRef.current && data.sessions && data.sessions.length > 0 && !data.sessions.find((s: any) => s.id === activeSessionId)) {
          setActiveSessionId(data.sessions[0].id);
        }
      }
    } catch (err) {
      console.warn('API fetch sessions error:', err);
    }
  }, [activeSessionId, authToken, authFetch]);

  const refreshRooms = useCallback(async () => {
    if (!authToken) return;
    try {
      const res = await authFetch('/api/rooms');
      if (res.ok) {
        const data = await res.json();
        setAvailableRooms(data.rooms || []);
      }
    } catch (err) {
      console.warn('Failed to fetch rooms:', err);
    }
  }, [authToken, authFetch]);

  const refreshScenarios = useCallback(async () => {
    if (!authToken) return;
    try {
      const res = await authFetch('/api/scenarios?includeArchived=true');
      if (res.ok) {
        const data = await res.json();
        setAvailableScenarios(data.scenarios || []);
      }
    } catch (err) {
      console.warn('Failed to fetch scenarios:', err);
    }
  }, [authToken, authFetch]);

  const openScenarioEditor = useCallback((id?: string) => {
    setEditingScenarioId(id || null);
    setIsScenarioEditorOpen(true);
  }, []);

  const closeScenarioEditor = useCallback(() => {
    setIsScenarioEditorOpen(false);
    setEditingScenarioId(null);
  }, []);

  useEffect(() => {
    if (!authToken) return;
    refreshSessions();
    refreshRooms();
    refreshScenarios();
  }, [authToken, refreshSessions, refreshRooms, refreshScenarios]);

  const refreshTelemetry = useCallback(async () => {
    if (!authToken || !activeSessionId) return;
    try {
      const [decRes, msgRes, prbRes] = await Promise.all([
        authFetch(`/api/decisions/${activeSessionId}`),
        authFetch(`/api/messages/${activeSessionId}`),
        authFetch(`/api/probes/${activeSessionId}`),
      ]);
      if (decRes.ok) {
        const dd = await decRes.json().catch(() => ({}));
        if (Array.isArray(dd.decisions)) setSessionDecisions(dd.decisions);
      }
      if (msgRes.ok) {
        const md = await msgRes.json().catch(() => ({}));
        if (Array.isArray(md.messages)) setSessionMessages(md.messages);
      }
      if (prbRes.ok) {
        const pd = await prbRes.json().catch(() => ({}));
        if (Array.isArray(pd.allScheduledProbes)) {
          setScheduledProbes(pd.allScheduledProbes);
        }
        if (pd.activeProbes && pd.activeProbes.length > 0) {
          setActiveProbes(pd.activeProbes);
        }
      }
    } catch {
      // Safe silent fallback on polling error
    }
  }, [authToken, activeSessionId, authFetch]);

  const retryQueuedActions = useCallback(async () => {
    if (!authToken || !activeSessionId || isFlushingQueueRef.current) return;
    if (queuedActionsRef.current.filter((q) => q.status === 'QUEUED_LOCAL').length === 0) return;
    isFlushingQueueRef.current = true;
    try {
      const res = await flushActionQueue(
        queuedActionsRef.current,
        authFetch,
        activeSessionId,
        currentUser?.id,
        refreshTelemetry
      );
      setQueuedActions(res.updatedQueue);
      if (res.acceptedCount > 0) {
        announce(`Synchronized ${res.acceptedCount} queued action(s) with server.`, 'polite', 'SIM');
      }
      if (res.rejectedCount > 0 || res.expiredCount > 0) {
        announce(`Queue notice: ${res.rejectedCount} rejected, ${res.expiredCount} expired.`, 'assertive', 'ALERT');
      }
    } finally {
      isFlushingQueueRef.current = false;
    }
  }, [authToken, activeSessionId, authFetch, currentUser?.id, refreshTelemetry, announce]);

  const discardQueuedAction = useCallback((id: string) => {
    setQueuedActions((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const refreshTelemetryRef = useRef(refreshTelemetry);
  refreshTelemetryRef.current = refreshTelemetry;
  const retryQueuedActionsRef = useRef(retryQueuedActions);
  retryQueuedActionsRef.current = retryQueuedActions;

  // Browser online/offline listener keeps application network status strictly accurate
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOffline = () => {
      setIsConnected(false);
      setConnectionStatus('DISCONNECTED');
      setConnectionError(t('common.offlineBanner'));
      announce(t('common.offlineBanner'), 'assertive', 'ALERT');
    };
    const onOnline = () => {
      if (authToken) {
        setConnectionStatus('RECONNECTING');
        setWsReconnectNonce((n) => n + 1);
      }
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [authToken, t, announce]);

  // Connect authenticated WebSocket without placing token in URL query string
  useEffect(() => {
    if (!authToken) {
      setIsConnected(false);
      setConnectionStatus('DISCONNECTED');
      return;
    }

    let disposed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let reconnectDelay = 1000;
    let attemptCount = 0;

    const createClientEventId = (prefix: string) => createClientActionId(prefix);

    const connect = () => {
      if (disposed) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setIsConnected(false);
        setConnectionStatus('DISCONNECTED');
        setConnectionError(t('common.offlineBanner'));
        return;
      }
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
      }

      if (typeof window === 'undefined' || !window.location.host) {
        return;
      }
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const host = window.location.host;
      const wsUrl = `${protocol}//${host}/ws/session`;

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        const isReconnect = wsHasConnectedRef.current;
        wsHasConnectedRef.current = true;
        wsLastServerSeqRef.current = 0;
        reconnectDelay = 1000;
        attemptCount = 0;
        setReconnectAttempt(0);
        ws.send(JSON.stringify({
          type: 'AUTH',
          token: authToken,
          roomId: activeRoom?.id || null,
          sessionId: activeSessionId || null,
          reconnect: isReconnect,
        }));
        pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            const pingId = createClientEventId('ping');
            pingSentAtRef.current.set(pingId, Date.now());
            if (pingSentAtRef.current.size > 20) {
              const oldest = pingSentAtRef.current.keys().next().value;
              if (oldest) pingSentAtRef.current.delete(oldest);
            }
            ws.send(JSON.stringify({ type: 'PING', clientEventId: pingId }));
          }
        }, 15000);
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);

          if (data.type === 'PONG') {
            if (typeof data.clientEventId === 'string' && pingSentAtRef.current.has(data.clientEventId)) {
              const sentAt = pingSentAtRef.current.get(data.clientEventId)!;
              pingSentAtRef.current.delete(data.clientEventId);
              setNetworkLatencyMs(Math.max(1, Date.now() - sentAt));
            }
            setLastSyncAt(new Date().toISOString());
            return;
          }

          if (data.type === 'ACK') {
            setLastSyncAt(new Date().toISOString());
            return;
          }

          if (typeof data.serverSeq === 'number') {
            if (data.serverSeq <= wsLastServerSeqRef.current && data.type === 'BELIEF_TICK') {
              return;
            }
            wsLastServerSeqRef.current = Math.max(wsLastServerSeqRef.current, data.serverSeq);
          }

          if (data.type === 'AUTH_SUCCESS') {
            setIsConnected(true);
            setConnectionStatus('CONNECTED');
            setConnectionError(null);
            setSessionExpired(false);
            setReconnectAttempt(0);
            setLastSyncAt(new Date().toISOString());
            audio.playRadarBlip();
            announce(t('header.datalinkLive'), 'polite', 'SIM');
            if (data.role && data.role !== currentRole) {
              setCurrentRole(data.role);
            }
            if ((data.reconnectRecovered || activeSessionId) && ws.readyState === WebSocket.OPEN && activeSessionId) {
              ws.send(JSON.stringify({ type: 'REQUEST_SYNC', sessionId: activeSessionId }));
            }
            void refreshTelemetryRef.current();
            void retryQueuedActionsRef.current();
            return;
          }

          if (data.type === 'ERROR') {
            if (data.code === 'SESSION_EXPIRED' || data.code === 'UNAUTHORIZED') {
              setSessionExpired(true);
              setConnectionStatus('DISCONNECTED');
              announce(t('common.sessionExpiredBanner'), 'assertive', 'ERROR');
              clearAuthSession();
            }
            return;
          }

          if (data.type === 'ROOM_PRESENCE_UPDATE' || data.type === 'ROOM_ROSTER') {
            const targetRoomId = data.roomId || activeRoomIdRef.current;
            if (targetRoomId && activeRoomIdRef.current === targetRoomId) {
              authFetch(`/api/rooms/${targetRoomId}`)
                .then((r) => r.json())
                .then((d) => {
                  if (d.room) {
                    setActiveRoom(d.room);
                    if (d.room.sessionId && d.room.sessionId !== activeSessionIdRef.current) {
                      setActiveSessionId(d.room.sessionId);
                    }
                    if (d.room.status === 'RUNNING') {
                      setIsLobbyModalOpen(false);
                    }
                  }
                })
                .catch(() => {});
            }
            return;
          }

          if (data.type === 'EXERCISE_STATUS') {
            if (data.sessionId) {
              setActiveSessionId(data.sessionId);
            }
            setActiveRoom((prev) =>
              prev && (!data.roomId || prev.id === data.roomId)
                ? {
                    ...prev,
                    status: data.status || prev.status,
                    sessionId: data.sessionId || prev.sessionId,
                  }
                : prev
            );
            if (data.status === 'RUNNING') {
              setIsLobbyModalOpen(false);
            }
            return;
          }

          if (isReplayModeRef.current) return;

          if (data.type === 'BELIEF_TICK') {
            setLastSyncAt(new Date().toISOString());
            if (data.emconState) setEmconState(data.emconState);
            setTacticalState((prev) => ({
              sessionId: data.sessionId,
              scenarioTitle: data.scenarioTitle || prev?.scenarioTitle || 'Operational Scenario',
              tick: data.tick,
              maxTicks: data.maxTicks,
              status: data.status,
              role: data.role,
              divergence: data.divergence || 0,
              beliefTracks: data.beliefState?.tracks || [],
              commLinks: data.commLinks || [],
              unreadMessages: data.unreadMessages || [],
            }));

            const msgCount = data.unreadMessages?.length || 0;
            if (msgCount > lastMsgCountRef.current) {
              audio.playRadioSquelch();
              announce(t('comms.deliveredSuccess'), 'polite', 'COMMS');
            }
            lastMsgCountRef.current = msgCount;

            const divergedNow = (data.divergence || 0) > 0.4;
            if (divergedNow && !lastDivergedRef.current) {
              announce(t('map.divergenceAlertTitle'), 'assertive', 'ALERT');
            }
            lastDivergedRef.current = divergedNow;
          } else if (data.type === 'GROUND_TRUTH_TICK') {
            setLastSyncAt(new Date().toISOString());
            if (data.emconState) setEmconState(data.emconState);
            setTacticalState((prev) => ({
              sessionId: data.sessionId,
              scenarioTitle: prev?.scenarioTitle || 'Operational Scenario (White Cell Director)',
              tick: data.tick,
              maxTicks: data.maxTicks,
              status: data.status,
              role: 'WHITE_CELL_DIRECTOR',
              divergence: 0,
              beliefTracks: [],
              commLinks: data.allCommLinks || [],
              unreadMessages: [],
              groundTruth: {
                entities: data.groundTruth?.entities || [],
                commLinks: data.allCommLinks || [],
                commNodes: data.allNodes || [],
                events: data.events || [],
              },
            }));
            if (Array.isArray(data.events) && data.events.length > 0) {
              setSessionEvents(data.events.slice(-120));
            }
          } else if (data.type === 'SESSION_META') {
            setLastSyncAt(new Date().toISOString());
            setTacticalState((prev) => (prev ? { ...prev, status: data.status, tick: data.currentTick } : null));
          }
        } catch (err) {
          console.error('Error handling WebSocket message:', err);
        }
      };

      ws.onclose = (ev) => {
        setIsConnected(false);
        if (pingTimer) {
          clearInterval(pingTimer);
          pingTimer = null;
        }
        if (disposed || ev.code === 4001 || ev.code === 4003) {
          setConnectionStatus('DISCONNECTED');
          if (ev.code === 4001) {
            setSessionExpired(true);
            announce(t('common.sessionExpiredBanner'), 'assertive', 'ERROR');
            clearAuthSession();
          }
          return;
        }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setConnectionStatus('DISCONNECTED');
          setConnectionError(t('common.offlineBanner'));
          return;
        }
        attemptCount++;
        setReconnectAttempt(attemptCount);
        if (attemptCount > MAX_RECONNECT_ATTEMPTS) {
          setConnectionStatus('SERVER_UNAVAILABLE');
          setConnectionError(t('common.serverUnavailableBanner'));
          announce(t('common.serverUnavailableBanner'), 'assertive', 'ERROR');
          return;
        }
        setConnectionStatus('RECONNECTING');
        setConnectionError(t('common.reconnectingBanner'));
        announce(t('common.reconnectingBanner'), 'assertive', 'ALERT');
        const jitterMs = Math.floor(Math.random() * 450);
        reconnectTimer = setTimeout(() => {
          reconnectDelay = Math.min(10000, reconnectDelay * 2);
          connect();
        }, reconnectDelay + jitterMs);
      };

      ws.onerror = () => {
        setIsConnected(false);
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setConnectionStatus('DISCONNECTED');
          setConnectionError(t('common.offlineBanner'));
        }
      };
    };

    connect();

    return () => {
      disposed = true;
      if (pingTimer) clearInterval(pingTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [activeSessionId, currentRole, activeRoomId, authToken, authFetch, clearAuthSession, wsReconnectNonce, announce, t]);

  // Periodic active probes & authorized decision/message telemetry sync
  useEffect(() => {
    if (!authToken || !activeSessionId) return;

    void refreshTelemetry();

    const interval = setInterval(async () => {
      try {
        const res = await authFetch(`/api/probes/${activeSessionId}`);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.allScheduledProbes)) {
            setScheduledProbes(data.allScheduledProbes);
          }
          if (data.activeProbes && data.activeProbes.length > 0) {
            setActiveProbes((prev) => {
              if (prev.length === 0) {
                announce(t('probe.title'), 'assertive', 'ALERT');
              }
              return data.activeProbes;
            });
            audio.playAlert();
          } else {
            setActiveProbes([]);
          }
        }
        const [decRes, msgRes] = await Promise.all([
          authFetch(`/api/decisions/${activeSessionId}`),
          authFetch(`/api/messages/${activeSessionId}`),
        ]);
        if (decRes.ok) {
          const dd = await decRes.json().catch(() => ({}));
          if (Array.isArray(dd.decisions)) setSessionDecisions(dd.decisions);
        }
        if (msgRes.ok) {
          const md = await msgRes.json().catch(() => ({}));
          if (Array.isArray(md.messages)) setSessionMessages(md.messages);
        }
      } catch {}
    }, 4000);

    return () => clearInterval(interval);
  }, [authToken, activeSessionId, authFetch, refreshTelemetry]);

  // ─── Room & Lobby Operations ───────────────────────────────────────────────

  const createRoom = async (
    name: string,
    scenarioId: string,
    limit = 8,
    trainingCtx?: TrainingRoomContext
  ): Promise<RoomRecord> => {
    const res = await authFetch('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        scenarioId,
        participantLimit: limit,
        ...(trainingCtx?.curriculumId ? { curriculumId: trainingCtx.curriculumId } : {}),
        ...(typeof trainingCtx?.curriculumVersion === 'number'
          ? { curriculumVersion: trainingCtx.curriculumVersion }
          : {}),
        ...(trainingCtx?.exerciseId ? { exerciseId: trainingCtx.exerciseId } : {}),
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to create exercise room');
    setActiveRoom(data.room);
    setActiveSessionId(data.room.sessionId || '');
    setTacticalState(null);
    setSessionDecisions([]);
    setSessionMessages([]);
    setSessionEvents([]);
    setCurrentRole('WHITE_CELL_DIRECTOR');
    refreshRooms();
    return data.room;
  };

  const joinRoomByCode = async (joinCode: string): Promise<RoomRecord> => {
    const res = await authFetch('/api/rooms/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ joinCode }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to join exercise room');
    setActiveRoom(data.room);
    setActiveSessionId(data.room.sessionId || '');
    setTacticalState(null);
    setSessionDecisions([]);
    setSessionMessages([]);
    setSessionEvents([]);
    const myMember = data.room.members.find((m: any) => m.userId === currentUser?.id);
    if (myMember) {
      setCurrentRole(myMember.assignedRole);
    }
    refreshRooms();
    return data.room;
  };

  const leaveCurrentRoom = async () => {
    if (!activeRoom) return;
    await authFetch(`/api/rooms/${activeRoom.id}/leave`, { method: 'POST' });
    setActiveRoom(null);
    refreshRooms();
  };

  const setMemberReady = async (isReady: boolean) => {
    if (!activeRoom) return;
    const res = await authFetch(`/api/rooms/${activeRoom.id}/ready`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isReady }),
    });
    if (res.ok) {
      const data = await res.json();
      setActiveRoom(data.room);
    }
  };

  const assignMemberRole = async (targetUserId: string, role: PlayerRole) => {
    if (!activeRoom) return;
    const res = await authFetch(`/api/rooms/${activeRoom.id}/assign-role`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetUserId, role }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to assign role');
    setActiveRoom(data.room);
  };

  const startRoomExercise = async () => {
    if (!activeRoom) return;
    const res = await authFetch(`/api/rooms/${activeRoom.id}/start`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to start exercise');
    setActiveRoom(data.room);
    if (data.sessionId) {
      setActiveSessionId(data.sessionId);
    }
    setIsLobbyModalOpen(false);
  };

  const pauseRoomExercise = async () => {
    if (!activeRoom) return;
    const res = await authFetch(`/api/rooms/${activeRoom.id}/pause`, { method: 'POST' });
    const data = await res.json();
    if (res.ok) setActiveRoom(data.room);
  };

  const loginWithCredentials = async (username: string, password: string) => {
    if (authToken) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      }).catch(() => {});
    }

    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.token || !data?.user) {
      throw new Error(data?.error || 'Invalid credentials or rate limited');
    }

    setAuthToken(data.token);
    setCurrentUser(data.user);
    setCurrentRole(data.user.defaultRole);
    setSessionExpired(false);
    setConnectionError(null);
    hydratePreferredLocale(data.user.preferredLang);
    setActiveRoom(null);
    setTacticalState(null);
    localStorage.setItem('ps26248_auth_token', data.token);
    localStorage.setItem('ps26248_user', JSON.stringify(data.user));
    audio.playRadarBlip();
  };

  const logout = async () => {
    if (authToken) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      }).catch(() => {});
    }
    clearAuthSession();
  };

  // ─── Simulation Controls ───────────────────────────────────────────────────

  const startSimulation = () => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'SIM_START' }));
    }
    authFetch(`/api/sessions/${activeSessionId}/start`, { method: 'POST' });
  };

  const pauseSimulation = () => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'SIM_PAUSE' }));
    }
    authFetch(`/api/sessions/${activeSessionId}/pause`, { method: 'POST' });
  };

  const stepSimulation = () => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'SIM_STEP' }));
    }
    authFetch(`/api/sessions/${activeSessionId}/step`, { method: 'POST' });
  };

  const setTickRate = (rateMs: number) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'SET_TICK_RATE', tickRateMs: rateMs }));
    }
    authFetch(`/api/sessions/${activeSessionId}/speed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tickRateMs: rateMs }),
    });
  };

  const completeSimulation = async () => {
    if (!activeSessionId) return null;
    const res = await authFetch(`/api/sessions/${activeSessionId}/complete`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Failed to complete exercise');
    }
    setTacticalState((prev) => (prev ? { ...prev, status: 'COMPLETED' } : null));
    await refreshSessions();
    return data;
  };

  const enqueueOfflineAction = (params: {
    id: string;
    kind: 'DECISION' | 'MESSAGE' | 'DIAGNOSIS';
    endpoint: string;
    payload: Record<string, any>;
    summary: string;
  }) => {
    if (!activeSessionId || !currentUser?.id) return null;
    const item = buildQueuedAction({
      id: params.id,
      kind: params.kind,
      sessionId: activeSessionId,
      userId: currentUser.id,
      role: currentRole,
      endpoint: params.endpoint,
      payload: params.payload,
      summary: params.summary,
    });
    setQueuedActions((prev) => [...prev, item].slice(-50));
    announce(t('common.queuedLocalNotice'), 'polite', 'ALERT');
    return item;
  };

  const setEmconMode = async (mode: 'ACTIVE' | 'REDUCED' | 'SILENT') => {
    if (!activeSessionId) return { error: 'No active session' };
    const res = await authFetch(`/api/sessions/${activeSessionId}/emcon`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emconState: mode }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && !data?.error) {
      setEmconState(mode);
    }
    return data;
  };

  const acknowledgeMessage = async (messageId: string) => {
    if (!activeSessionId) return { error: 'No active session' };
    const res = await authFetch(`/api/messages/${activeSessionId}/${encodeURIComponent(messageId)}/ack`, {
      method: 'POST',
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && !data?.error) {
      void refreshTelemetry();
    }
    return data;
  };

  const sendMessage = async (
    toRole: string,
    content: string,
    paceTier?: 'PRIMARY' | 'ALTERNATE' | 'CONTINGENCY' | 'EMERGENCY'
  ) => {
    audio.playRadioSquelch();
    const clientEventId = createClientActionId('msg');
    const endpoint = `/api/messages/${activeSessionId}/send`;
    const bodyPayload = {
      toRole,
      content,
      clientEventId,
      ...(paceTier ? { paceTier } : {}),
    };

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const q = enqueueOfflineAction({
        id: clientEventId,
        kind: 'MESSAGE',
        endpoint,
        payload: bodyPayload,
        summary: `Radio [${paceTier || 'PRIMARY'}] ➔ ${toRole}: ${content.slice(0, 60)}`,
      });
      return {
        queuedLocally: true,
        serverAccepted: false,
        status: 'QUEUED_LOCAL',
        clientEventId,
        queuedItem: q,
      };
    }

    try {
      const res = await authFetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Idempotency-Key': clientEventId,
        },
        body: JSON.stringify(bodyPayload),
      });
      const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      if (res.status >= 500) {
        enqueueOfflineAction({
          id: clientEventId,
          kind: 'MESSAGE',
          endpoint,
          payload: bodyPayload,
          summary: `Radio [${paceTier || 'PRIMARY'}] ➔ ${toRole}: ${content.slice(0, 60)}`,
        });
        return { queuedLocally: true, serverAccepted: false, status: 'QUEUED_LOCAL', clientEventId };
      }
      if (res.ok && !data?.error) {
        setLastSyncAt(new Date().toISOString());
        void refreshTelemetry();
      }
      return data;
    } catch {
      enqueueOfflineAction({
        id: clientEventId,
        kind: 'MESSAGE',
        endpoint,
        payload: bodyPayload,
        summary: `Radio [${paceTier || 'PRIMARY'}] ➔ ${toRole}: ${content.slice(0, 60)}`,
      });
      return {
        queuedLocally: true,
        serverAccepted: false,
        status: 'QUEUED_LOCAL',
        clientEventId,
      };
    }
  };

  const submitDecision = async (decision: any) => {
    audio.playTeletypeClick();
    const clientEventId = createClientActionId('dec');
    const endpoint = `/api/decisions/${activeSessionId}`;
    const bodyPayload = {
      decisionType: decision.decisionType,
      targetEntityId: decision.targetEntityId,
      parameters: decision.parameters || {},
      rationale: decision.rationale,
      confidence: decision.confidence,
      assessedInfoQuality: decision.assessedInfoQuality,
      clientEventId,
    };

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      enqueueOfflineAction({
        id: clientEventId,
        kind: 'DECISION',
        endpoint,
        payload: bodyPayload,
        summary: `Order [${decision.decisionType}]: ${String(decision.rationale || '').slice(0, 60)}`,
      });
      return {
        queuedLocally: true,
        serverAccepted: false,
        status: 'QUEUED_LOCAL',
        clientEventId,
      };
    }

    try {
      const res = await authFetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Idempotency-Key': clientEventId,
        },
        body: JSON.stringify(bodyPayload),
      });
      const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      if (res.status >= 500) {
        enqueueOfflineAction({
          id: clientEventId,
          kind: 'DECISION',
          endpoint,
          payload: bodyPayload,
          summary: `Order [${decision.decisionType}]: ${String(decision.rationale || '').slice(0, 60)}`,
        });
        return { queuedLocally: true, serverAccepted: false, status: 'QUEUED_LOCAL', clientEventId };
      }
      if (res.ok && !data?.error) {
        setLastSyncAt(new Date().toISOString());
        void refreshTelemetry();
      }
      return data;
    } catch {
      enqueueOfflineAction({
        id: clientEventId,
        kind: 'DECISION',
        endpoint,
        payload: bodyPayload,
        summary: `Order [${decision.decisionType}]: ${String(decision.rationale || '').slice(0, 60)}`,
      });
      return {
        queuedLocally: true,
        serverAccepted: false,
        status: 'QUEUED_LOCAL',
        clientEventId,
      };
    }
  };

  const submitDiagnosis = async (params: {
    suspectedCause: any;
    affectedSystems: string[];
    evidenceText: string;
    remediationAttempted: string;
  }) => {
    audio.playTeletypeClick();
    const clientEventId = createClientActionId('diag');
    const endpoint = `/api/diagnoses/${activeSessionId}`;
    const bodyPayload = { ...params, clientEventId };

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      enqueueOfflineAction({
        id: clientEventId,
        kind: 'DIAGNOSIS',
        endpoint,
        payload: bodyPayload,
        summary: `Triage [${params.suspectedCause}]: ${params.evidenceText.slice(0, 50)}`,
      });
      return { queuedLocally: true, serverAccepted: false, status: 'QUEUED_LOCAL', clientEventId };
    }

    try {
      const res = await authFetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Idempotency-Key': clientEventId,
        },
        body: JSON.stringify(bodyPayload),
      });
      const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      if (res.status >= 500) {
        enqueueOfflineAction({
          id: clientEventId,
          kind: 'DIAGNOSIS',
          endpoint,
          payload: bodyPayload,
          summary: `Triage [${params.suspectedCause}]: ${params.evidenceText.slice(0, 50)}`,
        });
        return { queuedLocally: true, serverAccepted: false, status: 'QUEUED_LOCAL', clientEventId };
      }
      if (res.ok && !data?.error) setLastSyncAt(new Date().toISOString());
      return data;
    } catch {
      enqueueOfflineAction({
        id: clientEventId,
        kind: 'DIAGNOSIS',
        endpoint,
        payload: bodyPayload,
        summary: `Triage [${params.suspectedCause}]: ${params.evidenceText.slice(0, 50)}`,
      });
      return { queuedLocally: true, serverAccepted: false, status: 'QUEUED_LOCAL', clientEventId };
    }
  };

  const respondToProbe = async (probeId: string, question: string, level: number, answer: string) => {
    const res = await authFetch(`/api/probes/${activeSessionId}/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        probeId,
        question,
        level,
        role: currentRole,
        userId: currentUser?.id,
        responseText: answer,
        responseTimeMs: 3500,
      }),
    });
    const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    if (res.ok && !data?.error) {
      setActiveProbes((prev) => prev.filter((p) => p.id !== probeId));
      setCompletedProbes((prev) => [
        {
          id: probeId,
          question,
          level,
          responseText: answer,
          score: data.score,
          tick: tacticalState?.tick ?? 0,
          answeredAt: new Date().toISOString(),
        },
        ...prev,
      ]);
    }
    return data;
  };

  const triggerInject = async (inject: TimedInject) => {
    audio.playAlert();
    const res = await authFetch(`/api/sessions/${activeSessionId}/inject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(inject),
    });
    return res.json();
  };

  const openAAR = async () => {
    try {
      const res = await authFetch(`/api/aar/${activeSessionId}`);
      if (res.ok) {
        const data = await res.json();
        setAarReport(data.report);
      }
    } catch (err) {
      console.error('Failed to load AAR:', err);
    }
    setIsAAROpen(true);
  };

  const closeAAR = () => {
    setIsAAROpen(false);
  };

  // ─── Historical Replay Operations ──────────────────────────────────────────

  const startReplay = async (sessionId?: string) => {
    const sid = sessionId || activeSessionId;
    if (!sid) return;

    try {
      const res = await authFetch(`/api/replay/${sid}/metadata`);
      if (!res.ok) {
        console.error('Failed to load replay metadata');
        return;
      }
      const data = await res.json();
      setReplayMetadata(data.metadata);
      const effectiveTotal = data.metadata.currentTick ?? data.metadata.totalTicks ?? 0;
      setReplayMaxTicks(Math.max(1, effectiveTotal));
      setReplayTick(0);
      setReplayRole(currentRole);
      setIsReplayMode(true);
      setIsAAROpen(false);

      await seekReplay(0, currentRole, sid);
    } catch (err) {
      console.error('Error starting replay:', err);
    }
  };

  const exitReplay = () => {
    setIsReplayMode(false);
    setReplayIsPlaying(false);
    setReplayState(null);
  };

  const seekReplay = async (tick: number, roleOverride?: PlayerRole, sessionOverride?: string) => {
    const sid = sessionOverride || activeSessionId;
    if (!sid) return;

    const r = roleOverride || replayRole;
    try {
      const res = await authFetch(`/api/replay/${sid}/state?tick=${tick}&role=${r}`);
      if (!res.ok) {
        console.warn('Replay seek failed:', res.statusText);
        return;
      }
      const data = await res.json();
      const state = data.state;
      setReplayTick(tick);
      setReplayState(state);

      if (state.role === 'WHITE_CELL_DIRECTOR') {
        setTacticalState({
          sessionId: sid,
          scenarioTitle: state.scenarioTitle || 'MISSION REPLAY (GROUND TRUTH)',
          tick: state.tick,
          maxTicks: state.maxTicks,
          status: 'COMPLETED',
          role: 'WHITE_CELL_DIRECTOR',
          divergence: 0,
          beliefTracks: [],
          commLinks: state.groundTruth?.commLinks || state.commLinks || [],
          unreadMessages: [],
          groundTruth: {
            entities: state.groundTruth?.entities || [],
            commLinks: state.groundTruth?.commLinks || state.commLinks || [],
            commNodes: state.groundTruth?.commNodes || [],
            events: [],
          },
        });
      } else {
        setTacticalState({
          sessionId: sid,
          scenarioTitle: state.scenarioTitle || `MISSION REPLAY (${state.role})`,
          tick: state.tick,
          maxTicks: state.maxTicks,
          status: 'COMPLETED',
          role: state.role,
          divergence: state.divergence || 0,
          beliefTracks: state.beliefTracks || [],
          commLinks: state.commLinks || [],
          unreadMessages: state.messages || [],
        });
      }
    } catch (err) {
      console.error('Error during replay seek:', err);
    }
  };

  const toggleReplayPlay = () => {
    setReplayIsPlaying((prev) => !prev);
  };

  // Replay playback timer
  useEffect(() => {
    if (!isReplayMode || !replayIsPlaying) return;

    const stepInterval = Math.max(100, Math.floor(1000 / replaySpeed));
    const timer = setInterval(() => {
      setReplayTick((curr) => {
        if (curr >= replayMaxTicks) {
          setReplayIsPlaying(false);
          return curr;
        }
        const next = curr + 1;
        seekReplay(next);
        return next;
      });
    }, stepInterval);

    return () => clearInterval(timer);
  }, [isReplayMode, replayIsPlaying, replaySpeed, replayMaxTicks]);

  const jumpToMarker = (type: 'decision' | 'inject' | 'probe', direction: 'next' | 'prev' = 'next') => {
    if (!replayMetadata?.markers) return;

    let ticks: number[] = [];
    if (type === 'decision') {
      ticks = replayMetadata.markers.decisions.map((d: any) => d.tick);
    } else if (type === 'inject') {
      ticks = replayMetadata.markers.injects.map((i: any) => i.triggerTick);
    } else if (type === 'probe') {
      ticks = replayMetadata.markers.probes.map((p: any) => p.tick);
    }

    ticks = Array.from(new Set(ticks)).sort((a, b) => a - b);
    if (ticks.length === 0) return;

    if (direction === 'next') {
      const nextTick = ticks.find((t) => t > replayTick);
      if (nextTick !== undefined) seekReplay(nextTick);
    } else {
      const prevTick = [...ticks].reverse().find((t) => t < replayTick);
      if (prevTick !== undefined) seekReplay(prevTick);
    }
  };

  return (
    <SimulationContext.Provider
      value={{
        activeSessionId,
        currentRole,
        currentUser,
        authToken,
        tacticalState,
        isConnected,
        activeProbes,
        aarReport,
        isAAROpen,
        soundMuted,
        toggleSound,
        setRole: (r) => {
          setCurrentRole(r);
          audio.playRadarBlip();
        },
        setSessionId: setActiveSessionId,
        startSimulation,
        pauseSimulation,
        stepSimulation,
        setTickRate,
        sendMessage,
        submitDecision,
        submitDiagnosis,
        respondToProbe,
        triggerInject,
        openAAR,
        closeAAR,
        refreshSessions,
        availableSessions,
        // Phase 4 additions
        activeRoom,
        availableRooms,
        isLobbyModalOpen,
        openLobbyModal: () => setIsLobbyModalOpen(true),
        closeLobbyModal: () => {
          setIsLobbyModalOpen(false);
          setPreselectedScenarioId(null);
          setPreselectedTrainingCtx(null);
        },
        refreshRooms,
        createRoom,
        joinRoomByCode,
        leaveCurrentRoom,
        setMemberReady,
        assignMemberRole,
        startRoomExercise,
        pauseRoomExercise,
        loginWithCredentials,
        logout,
        isLoginModalOpen,
        openLoginModal: () => setIsLoginModalOpen(true),
        closeLoginModal: () => setIsLoginModalOpen(false),
        isAdminOpsOpen,
        openAdminOps: () => setIsAdminOpsOpen(true),
        closeAdminOps: () => setIsAdminOpsOpen(false),
        preselectedScenarioId,
        preselectedTrainingCtx,
        launchScenarioInLobby: (scenarioId: string, trainingCtx?: TrainingRoomContext) => {
          setPreselectedScenarioId(scenarioId);
          setPreselectedTrainingCtx(trainingCtx || null);
          setIsScenarioLibraryOpen(false);
          setIsTrainingHubOpen(false);
          setIsLobbyModalOpen(true);
        },
        clearPreselectedScenario: () => {
          setPreselectedScenarioId(null);
        },
        // Phase 3 replay
        isReplayMode,
        replayTick,
        replayMaxTicks,
        replayIsPlaying,
        replaySpeed,
        replayRole,
        replayMetadata,
        replayState,
        startReplay,
        exitReplay,
        seekReplay,
        toggleReplayPlay,
        setReplaySpeed,
        setReplayRole,
        jumpToMarker,
        // Phase 5 additions
        isScenarioLibraryOpen,
        openScenarioLibrary: () => setIsScenarioLibraryOpen(true),
        closeScenarioLibrary: () => setIsScenarioLibraryOpen(false),
        isScenarioEditorOpen,
        editingScenarioId,
        openScenarioEditor,
        closeScenarioEditor,
        availableScenarios,
        refreshScenarios,
        // Phase 9 additions
        completeSimulation,
        isTrainingHubOpen,
        trainingHubTab,
        openTrainingHub: (tab: TrainingHubTab = 'PACKS') => {
          setTrainingHubTab(tab);
          setIsTrainingHubOpen(true);
        },
        closeTrainingHub: () => setIsTrainingHubOpen(false),
        briefingTarget,
        openBriefing: (targetId: string, sessionId?: string, roomId?: string) => {
          setBriefingTarget({
            targetId,
            ...(sessionId ? { sessionId } : {}),
            ...(roomId ? { roomId } : {}),
          });
        },
        closeBriefing: () => setBriefingTarget(null),
        selectedMapTargetId,
        setSelectedMapTargetId,
        connectionError,
        sessionExpired,
        dismissSessionExpired: () => setSessionExpired(false),
        retryWebSocket: () => {
          setConnectionError(null);
          setWsReconnectNonce((n) => n + 1);
        },
        authFetch,
        sessionDecisions,
        sessionMessages,
        sessionEvents,
        completedProbes,
        scheduledProbes,
        refreshTelemetry,
        connectionStatus,
        lastSyncAt,
        networkLatencyMs,
        reconnectAttempt,
        maxReconnectAttempts: MAX_RECONNECT_ATTEMPTS,
        emconState,
        setEmconMode,
        acknowledgeMessage,
        queuedActions,
        retryQueuedActions,
        discardQueuedAction,
      }}
    >
      {children}
    </SimulationContext.Provider>
  );
};

export const useSimulation = () => {
  const ctx = useContext(SimulationContext);
  if (!ctx) throw new Error('useSimulation must be used within SimulationProvider');
  return ctx;
};
