import React from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import type { PlayerRole } from '@ps26248/schema';
import type { UserProfile } from '../types.js';
import {
  Play, Pause, StepForward, Shield, Volume2, VolumeX, FileText, Layers, Users, User, FolderGit2,
} from 'lucide-react';

const ROLE_LABELS: Record<PlayerRole, { title: string; callsign: string }> = {
  HQ_COMMANDER:       { title: 'Joint Force HQ',         callsign: 'TRIDENT-MAIN'  },
  LAND_COMMANDER:     { title: 'Land Strike Corps',       callsign: 'BRAVO-LEAD'    },
  AIR_CONTROLLER:     { title: 'Air Operations / TACDE',  callsign: 'EAGLE-EYE'     },
  MARITIME_OFFICER:   { title: 'Western Fleet Command',   callsign: 'TRITON-ACT'    },
  CYBER_EW_SPECIALIST:{ title: 'Cyber & EW Division',     callsign: 'SPECTRE-EW'    },
  WHITE_CELL_DIRECTOR:{ title: 'White Cell (Director)',   callsign: 'OVERLORD-CTRL' },
  OBSERVER:           { title: 'Evaluator Observer',      callsign: 'OBSERVER-DS'   },
};

const SEED_OFFICERS: UserProfile[] = [
  { id: 'usr-white-cell', username: 'director', displayName: 'Col. V. Ramanathan (Director)', rank: 'COLONEL', defaultRole: 'WHITE_CELL_DIRECTOR', systemRole: 'INSTRUCTOR' },
  { id: 'usr-hq-cmd', username: 'hq_cmd', displayName: 'Brig. S. Sengupta (HQ)', rank: 'BRIGADIER', defaultRole: 'HQ_COMMANDER', systemRole: 'TRAINEE' },
  { id: 'usr-land-cmd', username: 'land_cmd', displayName: 'Lt. Col. A. Rathore (Land)', rank: 'LT_COLONEL', defaultRole: 'LAND_COMMANDER', systemRole: 'TRAINEE' },
  { id: 'usr-air-ctrl', username: 'air_ctrl', displayName: 'Wg. Cdr. K. Nambiar (Air)', rank: 'WING_COMMANDER', defaultRole: 'AIR_CONTROLLER', systemRole: 'TRAINEE' },
  { id: 'usr-maritime', username: 'maritime_cmd', displayName: 'Cdr. P. Bhardwaj (Fleet)', rank: 'COMMANDER', defaultRole: 'MARITIME_OFFICER', systemRole: 'TRAINEE' },
  { id: 'usr-cyber-ew', username: 'cyber_ew', displayName: 'Maj. D. Mukherjee (EW)', rank: 'MAJOR', defaultRole: 'CYBER_EW_SPECIALIST', systemRole: 'TRAINEE' },
  { id: 'usr-observer', username: 'observer', displayName: 'Col. R. Kaushik (Observer)', rank: 'COLONEL', defaultRole: 'OBSERVER', systemRole: 'OBSERVER' },
];

export const Header: React.FC = () => {
  const {
    tacticalState, isConnected, currentRole, setRole,
    startSimulation, pauseSimulation, stepSimulation,
    openAAR, soundMuted, toggleSound,
    openLobbyModal, activeRoom, currentUser, switchOfficer,
    openScenarioLibrary,
  } = useSimulation();

  const isRunning  = tacticalState?.status === 'RUNNING';
  const tick       = tacticalState?.tick ?? 0;
  const maxTicks   = tacticalState?.maxTicks ?? 600;
  const pct        = Math.min(100, Math.round((tick / maxTicks) * 100));
  const scenario   = tacticalState?.scenarioTitle || 'EXERCISE TRIDENT';

  return (
    <header className="topbar">
      {/* ── Brand ── */}
      <div className="topbar-brand">
        <div className="brand-icon">
          <Shield size={20} color="#34d399" />
        </div>
        <div>
          <div style={{ display:'flex', alignItems:'center', gap:8 }}>
            <span className="brand-title">DSSC Multi-Domain Decision Trainer</span>
            <span className="badge-secret">SECRET // NOFORN</span>
          </div>
          <div className="brand-meta">
            <span>Problem Statement PS 26248</span>
            <span>•</span>
            <span className="badge-green">DSSC WELLINGTON</span>
            <span>•</span>
            <span className="badge-cyan">{scenario}</span>
            {activeRoom && (
              <>
                <span>•</span>
                <span className="badge-amber" style={{ cursor: 'pointer' }} onClick={openLobbyModal}>
                  ROOM: {activeRoom.joinCode}
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* ── Ticker pill ── */}
      <div className="ticker-pill">
        {/* Connection status */}
        <div style={{ display:'flex', alignItems:'center', gap:6 }}>
          <div className={`live-dot ${isConnected ? 'live-dot--online' : 'live-dot--offline'}`} />
          <span className="tick-label">{isConnected ? 'LIVE DATALINK' : 'DISCONNECTED'}</span>
        </div>

        <div className="ticker-divider" />

        {/* Tick counter */}
        <div style={{ display:'flex', alignItems:'center', gap:6 }}>
          <span className="tick-label">TICK:</span>
          <span className="tick-value">{String(tick).padStart(4,'0')} / {maxTicks}</span>
          <div className="tick-bar-outer">
            <div className="tick-bar-inner" style={{ width: `${pct}%` }} />
          </div>
        </div>

        <div className="ticker-divider" />

        {/* Sim controls */}
        <div className="ctrl-group">
          {isRunning ? (
            <button onClick={pauseSimulation} className="btn btn--pause" title="Pause Simulation">
              <Pause size={12} /> PAUSE
            </button>
          ) : (
            <button onClick={startSimulation} className="btn btn--execute" title="Start Simulation">
              <Play size={12} /> EXECUTE
            </button>
          )}
          <button onClick={stepSimulation} className="btn btn--icon" title="Step Single Tick">
            <StepForward size={13} />
          </button>
        </div>
      </div>

      {/* ── Right controls ── */}
      <div className="ctrl-group">
        {/* Officer Switcher (Authentication) */}
        <div className="role-select-wrap" title="Authenticated Officer Profile">
          <User size={12} color="var(--amber-bright)" />
          <select
            className="role-select"
            value={currentUser?.id || 'usr-white-cell'}
            onChange={(e) => {
              const selected = SEED_OFFICERS.find((o) => o.id === e.target.value);
              if (selected) switchOfficer(selected);
            }}
            style={{ maxWidth: 170 }}
          >
            {SEED_OFFICERS.map((officer) => (
              <option key={officer.id} value={officer.id}>
                {officer.displayName}
              </option>
            ))}
          </select>
        </div>

        {/* Tactical Role View Selector */}
        <div className="role-select-wrap">
          <Layers size={12} color="var(--text-muted)" />
          <select
            className="role-select"
            value={currentRole}
            onChange={(e) => setRole(e.target.value as PlayerRole)}
          >
            {(Object.entries(ROLE_LABELS) as [PlayerRole, { title: string; callsign: string }][]).map(([key, val]) => (
              <option key={key} value={key}>
                {val.title} ({val.callsign})
              </option>
            ))}
          </select>
        </div>

        {/* Scenario Library Button */}
        <button
          onClick={openScenarioLibrary}
          className="btn btn--tactical"
          title="Tactical Scenario Library & Builder (DSSC Directing Staff)"
          style={{ borderColor: 'rgba(6,182,212,0.4)', color: 'var(--cyan-bright)' }}
        >
          <FolderGit2 size={12} />
          SCENARIOS
        </button>

        {/* Lobby Button */}
        <button
          onClick={openLobbyModal}
          className="btn btn--tactical"
          title="Multiplayer Exercise Lobby"
          style={activeRoom ? { borderColor: 'var(--amber-bright)', color: 'var(--amber-bright)' } : {}}
        >
          <Users size={12} />
          LOBBY {activeRoom ? `[${activeRoom.joinCode}]` : ''}
        </button>

        {/* Sound toggle */}
        <button
          onClick={toggleSound}
          className="btn btn--icon"
          title={soundMuted ? 'Sound Muted' : 'Sound On'}
          style={soundMuted ? { borderColor:'rgba(239,68,68,0.5)', color:'var(--red-bright)' } : {}}
        >
          {soundMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
        </button>

        {/* AAR Debrief */}
        <button id="btn-aar-debrief" onClick={openAAR} className="btn btn--aar" style={{ flexShrink: 0, fontWeight: 700 }}>
          <FileText size={12} /> AAR DEBRIEF
        </button>
      </div>
    </header>
  );
};
