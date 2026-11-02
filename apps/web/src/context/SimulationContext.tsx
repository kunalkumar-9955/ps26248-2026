import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import type { PlayerRole, Message, TimedInject, Decision } from '@ps26248/schema';
import type { UserProfile, TacticalState, RoomRecord } from '../types.js';
import { audio } from '../utils/audio.js';

interface SimulationContextValue {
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
  setTickRate: (rateMs: number) => void;
  sendMessage: (toRole: string, content: string) => Promise<any>;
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
  createRoom: (name: string, scenarioId: string, limit?: number) => Promise<RoomRecord>;
  joinRoomByCode: (joinCode: string) => Promise<RoomRecord>;
  leaveCurrentRoom: () => Promise<void>;
  setMemberReady: (isReady: boolean) => Promise<void>;
  assignMemberRole: (targetUserId: string, role: PlayerRole) => Promise<void>;
  startRoomExercise: () => Promise<void>;
  pauseRoomExercise: () => Promise<void>;
  switchOfficer: (user: UserProfile) => Promise<void>;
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
  seekReplay: (tick: number) => Promise<void>;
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
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
}

const SimulationContext = createContext<SimulationContextValue | null>(null);

export const SimulationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeSessionId, setActiveSessionId] = useState<string>('ses-primary');
  const [currentRole, setCurrentRole] = useState<PlayerRole>('HQ_COMMANDER');

  const [currentUser, setCurrentUser] = useState<UserProfile | null>(() => {
    try {
      const saved = localStorage.getItem('ps26248_user');
      if (saved) return JSON.parse(saved);
    } catch {}
    return {
      id: 'usr-hq-cmd',
      username: 'hq_cmd',
      displayName: 'Brig. S. Sengupta (Joint Force Commander)',
      rank: 'BRIGADIER',
      defaultRole: 'HQ_COMMANDER',
      systemRole: 'TRAINEE',
    };
  });

  const [authToken, setAuthToken] = useState<string | null>(() => {
    return localStorage.getItem('ps26248_auth_token') || null;
  });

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

  const wsRef = useRef<WebSocket | null>(null);
  const lastMsgCountRef = useRef<number>(0);
  const isReplayModeRef = useRef<boolean>(false);
  isReplayModeRef.current = isReplayMode;

  const toggleSound = () => {
    const next = !soundMuted;
    setSoundMuted(next);
    audio.setMuted(next);
  };

  // Authenticated fetch helper
  const authFetch = useCallback(
    (url: string, options: RequestInit = {}) => {
      const headers = new Headers(options.headers || {});
      if (authToken) {
        headers.set('Authorization', `Bearer ${authToken}`);
        headers.set('x-auth-token', authToken);
      }
      headers.set('x-user-role', currentRole);
      return fetch(url, { ...options, headers });
    },
    [authToken, currentRole]
  );

  // Initial authentication token bootstrap if none in localStorage
  useEffect(() => {
    if (!authToken && currentUser) {
      fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: currentUser.id }),
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.token) {
            setAuthToken(data.token);
            localStorage.setItem('ps26248_auth_token', data.token);
          }
        })
        .catch(() => {});
    }
  }, [authToken, currentUser]);

  const refreshSessions = useCallback(async () => {
    try {
      const res = await authFetch('/api/sessions');
      if (res.ok) {
        const data = await res.json();
        setAvailableSessions(data.sessions || []);
        if (data.sessions && data.sessions.length > 0 && !data.sessions.find((s: any) => s.id === activeSessionId)) {
          setActiveSessionId(data.sessions[0].id);
        }
      }
    } catch (err) {
      console.warn('API fetch sessions error:', err);
    }
  }, [activeSessionId, authFetch]);

  const refreshRooms = useCallback(async () => {
    try {
      const res = await authFetch('/api/rooms');
      if (res.ok) {
        const data = await res.json();
        setAvailableRooms(data.rooms || []);
      }
    } catch (err) {
      console.warn('Failed to fetch rooms:', err);
    }
  }, [authFetch]);

  const refreshScenarios = useCallback(async () => {
    try {
      const res = await authFetch('/api/scenarios?includeArchived=true');
      if (res.ok) {
        const data = await res.json();
        setAvailableScenarios(data.scenarios || []);
      }
    } catch (err) {
      console.warn('Failed to fetch scenarios:', err);
    }
  }, [authFetch]);

  const openScenarioEditor = useCallback((id?: string) => {
    setEditingScenarioId(id || null);
    setIsScenarioEditorOpen(true);
  }, []);

  const closeScenarioEditor = useCallback(() => {
    setIsScenarioEditorOpen(false);
    setEditingScenarioId(null);
  }, []);

  useEffect(() => {
    refreshSessions();
    refreshRooms();
    refreshScenarios();
  }, [refreshSessions, refreshRooms, refreshScenarios]);

  // Connect authenticated WebSocket when activeSessionId, currentRole, or activeRoom changes
  useEffect(() => {
    if (wsRef.current) {
      wsRef.current.close();
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.host || 'localhost:3000';
    const roomIdParam = activeRoom?.id ? `&roomId=${activeRoom.id}` : '';
    const tokenParam = authToken ? `&token=${authToken}` : '';
    const wsUrl = `${protocol}//${host}/ws/session?sessionId=${activeSessionId || ''}&role=${currentRole}&userId=${currentUser?.id || 'usr-white-cell'}${roomIdParam}${tokenParam}`;

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      setIsConnected(true);
      console.log(`[WS] Authenticated as ${currentRole} (User: ${currentUser?.displayName})`);
      audio.playRadarBlip();
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);

        if (data.type === 'AUTH_SUCCESS') {
          console.log(`[WS-AUTH] Connected: Role confirmed as ${data.role}`);
          if (data.role && data.role !== currentRole) {
            setCurrentRole(data.role);
          }
          return;
        }

        if (data.type === 'ROOM_PRESENCE_UPDATE' || data.type === 'ROOM_ROSTER') {
          // Refresh room roster and presence
          if (activeRoom) {
            authFetch(`/api/rooms/${activeRoom.id}`)
              .then((r) => r.json())
              .then((d) => {
                if (d.room) setActiveRoom(d.room);
              })
              .catch(() => {});
          }
          return;
        }

        if (data.type === 'EXERCISE_STATUS') {
          if (data.sessionId) {
            setActiveSessionId(data.sessionId);
          }
          if (data.status === 'RUNNING') {
            setIsLobbyModalOpen(false); // Seamless switch into tactical radar!
          }
          return;
        }

        if (isReplayModeRef.current) return;

        if (data.type === 'BELIEF_TICK') {
          setTacticalState((prev) => ({
            sessionId: data.sessionId,
            scenarioTitle: prev?.scenarioTitle || 'Operational Scenario',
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
          }
          lastMsgCountRef.current = msgCount;
        } else if (data.type === 'GROUND_TRUTH_TICK') {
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
        } else if (data.type === 'SESSION_META') {
          setTacticalState((prev) => (prev ? { ...prev, status: data.status, tick: data.currentTick } : null));
        }
      } catch (err) {
        console.error('Error handling WebSocket message:', err);
      }
    };

    ws.onclose = () => {
      setIsConnected(false);
    };

    ws.onerror = () => {
      setIsConnected(false);
    };

    return () => {
      ws.close();
    };
  }, [activeSessionId, currentRole, currentUser, activeRoom, authToken, authFetch]);

  // Periodic active probes polling
  useEffect(() => {
    if (!activeSessionId) return;

    const interval = setInterval(async () => {
      try {
        const res = await authFetch(`/api/probes/${activeSessionId}`);
        if (res.ok) {
          const data = await res.json();
          if (data.activeProbes && data.activeProbes.length > 0) {
            setActiveProbes(data.activeProbes);
            audio.playAlert();
          } else {
            setActiveProbes([]);
          }
        }
      } catch {}
    }, 4000);

    return () => clearInterval(interval);
  }, [activeSessionId, authFetch]);

  // ─── Room & Lobby Operations ───────────────────────────────────────────────

  const createRoom = async (name: string, scenarioId: string, limit = 8): Promise<RoomRecord> => {
    const res = await authFetch('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, scenarioId, participantLimit: limit }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to create exercise room');
    setActiveRoom(data.room);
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

  const switchOfficer = async (user: UserProfile) => {
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: user.id }),
      });
      if (res.ok) {
        const data = await res.json();
        setAuthToken(data.token);
        setCurrentUser(data.user);
        setCurrentRole(data.user.defaultRole);
        localStorage.setItem('ps26248_auth_token', data.token);
        localStorage.setItem('ps26248_user', JSON.stringify(data.user));
        audio.playRadarBlip();
      }
    } catch (err) {
      console.error('Failed to authenticate switched officer:', err);
    }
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

  const sendMessage = async (toRole: string, content: string) => {
    audio.playRadioSquelch();
    const res = await authFetch(`/api/messages/${activeSessionId}/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fromRole: currentRole,
        toRole,
        content,
      }),
    });
    return res.json();
  };

  const submitDecision = async (decision: any) => {
    audio.playTeletypeClick();
    const res = await authFetch(`/api/decisions/${activeSessionId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        role: currentRole,
        userId: currentUser?.id,
        decisionType: decision.decisionType,
        targetEntityId: decision.targetEntityId,
        parameters: decision.parameters || {},
        rationale: decision.rationale,
        confidence: decision.confidence,
        assessedInfoQuality: decision.assessedInfoQuality,
      }),
    });
    return res.json();
  };

  const submitDiagnosis = async (params: {
    suspectedCause: any;
    affectedSystems: string[];
    evidenceText: string;
    remediationAttempted: string;
  }) => {
    audio.playTeletypeClick();
    const res = await authFetch(`/api/diagnoses/${activeSessionId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        role: currentRole,
        userId: currentUser?.id,
        ...params,
      }),
    });
    return res.json();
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
    setActiveProbes((prev) => prev.filter((p) => p.id !== probeId));
    return res.json();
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
      setReplayMaxTicks(data.metadata.totalTicks || 600);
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
          commLinks: state.groundTruth?.commLinks || [],
          unreadMessages: [],
          groundTruth: {
            entities: state.groundTruth?.entities || [],
            commLinks: state.groundTruth?.commLinks || [],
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
        closeLobbyModal: () => setIsLobbyModalOpen(false),
        refreshRooms,
        createRoom,
        joinRoomByCode,
        leaveCurrentRoom,
        setMemberReady,
        assignMemberRole,
        startRoomExercise,
        pauseRoomExercise,
        switchOfficer,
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
        authFetch,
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
