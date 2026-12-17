import React, { useState, useEffect } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { useLocale } from '../context/LocaleContext.js';
import type { PlayerRole } from '@ps26248/schema';
import {
  Users,
  Shield,
  PlusCircle,
  LogIn,
  LogOut,
  Play,
  CheckCircle2,
  Circle,
  Copy,
  Check,
  Radio,
  X,
  Layers,
  Crown,
  Wifi,
  WifiOff,
  UserCheck,
  FileCheck2,
} from 'lucide-react';

const OPERATIONAL_ROLES: Array<{ role: PlayerRole; label: string; callsign: string }> = [
  { role: 'WHITE_CELL_DIRECTOR', label: 'Ground Truth Director', callsign: 'OVERLORD-CTRL' },
  { role: 'HQ_COMMANDER',       label: 'HQ Joint Commander',     callsign: 'TRIDENT-MAIN'  },
  { role: 'LAND_COMMANDER',     label: 'Land Strike Corps',      callsign: 'BRAVO-LEAD'    },
  { role: 'AIR_CONTROLLER',     label: 'Air Operations / TACDE', callsign: 'EAGLE-EYE'     },
  { role: 'MARITIME_OFFICER',   label: 'Western Fleet Command',  callsign: 'TRITON-ACT'    },
  { role: 'CYBER_EW_SPECIALIST',label: 'Cyber & EW Division',    callsign: 'SPECTRE-EW'    },
  { role: 'OBSERVER',           label: 'Evaluator Observer',     callsign: 'OBSERVER-DS'   },
];

export const RoomLobbyModal: React.FC = () => {
  const {
    isLobbyModalOpen,
    closeLobbyModal,
    activeRoom,
    availableRooms,
    currentUser,
    createRoom,
    joinRoomByCode,
    leaveCurrentRoom,
    setMemberReady,
    assignMemberRole,
    startRoomExercise,
    refreshRooms,
    availableScenarios,
    openScenarioLibrary,
    preselectedScenarioId,
    preselectedTrainingCtx,
    clearPreselectedScenario,
    openBriefing,
  } = useSimulation();
  const { t } = useLocale();

  const [activeTab, setActiveTab] = useState<'join' | 'create'>('join');
  const [joinCodeInput, setJoinCodeInput] = useState<string>('');
  const [newRoomName, setNewRoomName] = useState<string>('EXERCISE DESERT SHIELD - COURSE 79');
  const [newScenarioId, setNewScenarioId] = useState<string>(() => availableScenarios[0]?.id || '11111111-0001-0001-0001-000000000001');
  const [newParticipantLimit, setNewParticipantLimit] = useState<number>(8);
  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  useEffect(() => {
    if (preselectedScenarioId) {
      setNewScenarioId(preselectedScenarioId);
      setActiveTab('create');
      clearPreselectedScenario();
    }
  }, [preselectedScenarioId, clearPreselectedScenario]);

  useEffect(() => {
    if (!isLobbyModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeLobbyModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isLobbyModalOpen, closeLobbyModal]);

  if (!isLobbyModalOpen) return null;

  const isDirector = activeRoom
    ? activeRoom.creatorId === currentUser?.id ||
      activeRoom.members.find((m) => m.userId === currentUser?.id)?.assignedRole === 'WHITE_CELL_DIRECTOR' ||
      (currentUser?.systemRole !== 'ADMIN' && currentUser?.defaultRole === 'WHITE_CELL_DIRECTOR')
    : (currentUser?.systemRole !== 'ADMIN' && currentUser?.defaultRole === 'WHITE_CELL_DIRECTOR') || currentUser?.systemRole === 'INSTRUCTOR';

  const myMember = activeRoom?.members.find((m) => m.userId === currentUser?.id);

  const handleCopyCode = () => {
    if (!activeRoom) return;
    navigator.clipboard.writeText(activeRoom.joinCode);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCodeInput.trim()) return;
    setActionError(null);
    setIsSubmitting(true);
    try {
      await joinRoomByCode(joinCodeInput.trim().toUpperCase());
      setJoinCodeInput('');
    } catch (err: any) {
      setActionError(err.message || 'Failed to join exercise room');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setIsSubmitting(true);
    try {
      await createRoom(newRoomName, newScenarioId, newParticipantLimit, preselectedTrainingCtx || undefined);
    } catch (err: any) {
      setActionError(err.message || 'Failed to provision exercise room');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStartExercise = async () => {
    setActionError(null);
    setIsSubmitting(true);
    try {
      await startRoomExercise();
    } catch (err: any) {
      setActionError(err.message || 'Failed to start exercise');
      setIsSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="lobby-modal-title"
        className="modal-box"
        style={{ maxWidth: 900, maxHeight: '90vh', display: 'flex', flexDirection: 'column' }}
      >
        {/* ── Modal Header ── */}
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Users size={18} color="var(--amber-bright)" aria-hidden="true" />
            <div>
              <h2 id="lobby-modal-title" className="modal-title" style={{ margin: 0 }}>
                {t('lobby.title')}
              </h2>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                {t('lobby.subtitle')}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {currentUser && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'rgba(0,0,0,0.4)', padding: '3px 8px', borderRadius: 4, border: '1px solid var(--border)' }}>
                <Shield size={12} color="var(--cyan-bright)" aria-hidden="true" />
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--cyan-bright)', fontWeight: 600 }}>
                  {currentUser.rank} {currentUser.displayName}
                </span>
              </div>
            )}
            <button type="button" onClick={closeLobbyModal} className="btn btn--icon" title={t('common.close')} aria-label={t('common.close')}>
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* ── Error Banner ── */}
        {actionError && (
          <div role="alert" style={{ background: 'rgba(239,68,68,0.2)', border: '1px solid var(--red-bright)', padding: '6px 12px', color: 'var(--red-bright)', fontSize: 11, fontFamily: 'var(--font-mono)' }}>
            [!] {actionError}
          </div>
        )}

        {/* ── Main Modal Content ── */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          {!activeRoom ? (
            /* ══════════════════════════════════════════════════════════════════
               VIEW 1: NO ACTIVE ROOM (Join or Provision New Exercise)
               ══════════════════════════════════════════════════════════════════ */
            <div>
              {/* Tabs */}
              <div className="tab-bar" style={{ marginBottom: 16 }}>
                <button
                  className={`tab-btn${activeTab === 'join' ? ' tab-btn--active' : ''}`}
                  onClick={() => setActiveTab('join')}
                >
                  <LogIn size={13} />
                  JOIN EXERCISE
                </button>
                {isDirector && (
                  <button
                    className={`tab-btn${activeTab === 'create' ? ' tab-btn--active' : ''}`}
                    onClick={() => setActiveTab('create')}
                  >
                    <PlusCircle size={13} />
                    PROVISION NEW ROOM (DIRECTING STAFF)
                  </button>
                )}
              </div>

              {activeTab === 'join' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  {/* Join Code Input Form */}
                  <form onSubmit={handleJoinByCode} style={{ display: 'flex', gap: 10, background: 'rgba(15,23,42,0.8)', padding: 12, borderRadius: 6, border: '1px solid var(--border)' }}>
                    <input
                      type="text"
                      className="input flex-1"
                      placeholder="ENTER TACTICAL JOIN CODE (e.g. BRAVO-749)"
                      value={joinCodeInput}
                      onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                      style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, letterSpacing: '0.1em' }}
                    />
                    <button type="submit" disabled={isSubmitting || !joinCodeInput.trim()} className="btn btn--execute" style={{ minWidth: 140 }}>
                      <LogIn size={13} />
                      JOIN ROOM
                    </button>
                  </form>

                  {/* Active Rooms Table */}
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                      <span style={{ fontFamily: 'var(--font-tactical)', fontSize: 11, fontWeight: 700, color: 'var(--text-bright)' }}>
                        AVAILABLE EXERCISE LOBBIES
                      </span>
                      <button onClick={refreshRooms} className="btn btn--icon" title="Refresh Lobbies">
                        <Radio size={11} />
                      </button>
                    </div>

                    {availableRooms.length === 0 ? (
                      <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                        No active public lobbies found. Directing Staff can provision a new room or provide a direct Join Code.
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {availableRooms.map((room) => (
                          <div
                            key={room.id}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              background: 'rgba(15,23,42,0.6)',
                              border: '1px solid var(--border)',
                              padding: '10px 14px',
                              borderRadius: 4,
                            }}
                          >
                            <div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <span style={{ fontWeight: 700, color: 'var(--text-bright)', fontSize: 13 }}>
                                  {room.name}
                                </span>
                                <span className={`badge ${room.status === 'RUNNING' ? 'badge--live' : 'badge--neutral'}`} style={{ fontSize: 11 }}>
                                  {room.status}
                                </span>
                              </div>
                              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>
                                Scenario: {room.scenarioTitle} • Controller: {room.creatorName} • Officers: {room.members?.length || 0} / {room.participantLimit}
                              </div>
                            </div>

                            <button
                              onClick={() => {
                                if (room.joinCode) {
                                  joinRoomByCode(room.joinCode);
                                }
                              }}
                              className="btn btn--tactical"
                              style={{ fontSize: 11 }}
                            >
                              <LogIn size={11} />
                              ENTER
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                /* Create Room Form */
                <form onSubmit={handleCreateRoom} style={{ display: 'flex', flexDirection: 'column', gap: 12, background: 'rgba(15,23,42,0.8)', padding: 16, borderRadius: 6, border: '1px solid var(--border)' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: 10, fontFamily: 'var(--font-mono)', color: 'var(--text-muted)', marginBottom: 4 }}>
                      EXERCISE ROOM TITLE
                    </label>
                    <input
                      type="text"
                      className="input w-full"
                      value={newRoomName}
                      onChange={(e) => setNewRoomName(e.target.value)}
                      required
                    />
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                        <label style={{ fontSize: 10, fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
                          OPERATIONAL SCENARIO
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            closeLobbyModal();
                            openScenarioLibrary();
                          }}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            color: 'var(--cyan-bright)',
                            fontFamily: 'var(--font-mono)',
                            fontSize: 11,
                            cursor: 'pointer',
                            textDecoration: 'underline',
                          }}
                        >
                          MANAGE SCENARIOS
                        </button>
                      </div>
                      <select
                        className="role-select w-full"
                        value={newScenarioId}
                        onChange={(e) => setNewScenarioId(e.target.value)}
                      >
                        {availableScenarios.length > 0 ? (
                          availableScenarios
                            .filter((s) => !s.isArchived)
                            .map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name} ({s.difficultyPreset}) {s.isBuiltIn ? '[STANDARD]' : '[CUSTOM]'}
                              </option>
                            ))
                        ) : (
                          <>
                            <option value="11111111-0001-0001-0001-000000000001">Operation SILENT THUNDER (Contested)</option>
                            <option value="11111111-0002-0002-0002-000000000002">Operation IRON FORTRESS (Defensive EW)</option>
                            <option value="11111111-0003-0003-0003-000000000003">Operation TRIDENT STRIKE (Multi-Domain)</option>
                          </>
                        )}
                      </select>
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: 10, fontFamily: 'var(--font-mono)', color: 'var(--text-muted)', marginBottom: 4 }}>
                        PARTICIPANT CAPACITY (OFFICERS)
                      </label>
                      <select
                        className="role-select w-full"
                        value={newParticipantLimit}
                        onChange={(e) => setNewParticipantLimit(parseInt(e.target.value, 10))}
                      >
                        <option value={4}>4 Officers</option>
                        <option value={6}>6 Officers</option>
                        <option value={8}>8 Officers (Standard)</option>
                        <option value={12}>12 Officers (Joint Staff Exercise)</option>
                      </select>
                    </div>
                  </div>

                  <button type="submit" disabled={isSubmitting} className="btn btn--execute" style={{ marginTop: 8, alignSelf: 'flex-start' }}>
                    <PlusCircle size={13} />
                    PROVISION LOBBY
                  </button>
                </form>
              )}
            </div>
          ) : (
            /* ══════════════════════════════════════════════════════════════════
               VIEW 2: ACTIVE ROOM LOBBY & PARTICIPANT ROSTER
               ══════════════════════════════════════════════════════════════════ */
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {/* Room Header Banner */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  background: 'rgba(15,23,42,0.9)',
                  border: '1px solid var(--amber)',
                  padding: '12px 16px',
                  borderRadius: 6,
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontFamily: 'var(--font-tactical)', fontSize: 16, fontWeight: 700, color: 'var(--amber-bright)' }}>
                      {activeRoom.name}
                    </span>
                    <span className={`badge ${activeRoom.status === 'RUNNING' ? 'badge--live' : 'badge--neutral'}`}>
                      {activeRoom.status}
                    </span>
                  </div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>
                    Scenario: {activeRoom.scenarioTitle} • Controller: {activeRoom.creatorName}
                  </div>
                </div>

                {/* Tactical Join Code Badge */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <button
                    type="button"
                    onClick={() => openBriefing(activeRoom.exerciseId || activeRoom.scenarioId, activeRoom.sessionId || undefined, activeRoom.id)}
                    className="btn btn--tactical"
                    style={{ padding: '6px 12px', fontSize: 11 }}
                  >
                    <FileCheck2 size={13} />
                    ROLE BRIEFING
                  </button>
                  <div
                    onClick={handleCopyCode}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      background: 'rgba(245,158,11,0.15)',
                      border: '1px dashed var(--amber-bright)',
                      padding: '6px 12px',
                      borderRadius: 4,
                      cursor: 'pointer',
                    }}
                    title="Click to copy join code"
                  >
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>JOIN CODE:</span>
                    <span id="lobby-join-code-value" style={{ fontFamily: 'var(--font-mono)', fontSize: 14, fontWeight: 700, color: 'var(--amber-bright)', letterSpacing: '0.12em' }}>
                      {activeRoom.joinCode}
                    </span>
                    {copiedCode ? <Check size={14} color="var(--green-bright)" /> : <Copy size={14} color="var(--amber-bright)" />}
                  </div>
                </div>
              </div>

              {/* Participant Roster Header */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontFamily: 'var(--font-tactical)', fontSize: 11, fontWeight: 700, color: 'var(--text-bright)' }}>
                  OFFICER PARTICIPANT ROSTER ({activeRoom.members.length} / {activeRoom.participantLimit})
                </span>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                  All participants synchronized via secure local session tokens
                </span>
              </div>

              {/* Participant Roster Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 10 }}>
                {activeRoom.members.map((member) => {
                  const roleMeta = OPERATIONAL_ROLES.find((r) => r.role === member.assignedRole) || {
                    label: member.assignedRole,
                    callsign: 'OFFICER',
                  };
                  const isMe = member.userId === currentUser?.id;

                  return (
                    <div
                      key={member.id}
                      style={{
                        background: isMe ? 'rgba(6,182,212,0.1)' : 'rgba(15,23,42,0.7)',
                        border: isMe ? '1px solid var(--cyan-bright)' : '1px solid var(--border)',
                        borderRadius: 6,
                        padding: 10,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                      }}
                    >
                      {/* Officer Info & Presence */}
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          {member.assignedRole === 'WHITE_CELL_DIRECTOR' ? (
                            <Crown size={14} color="var(--amber-bright)" />
                          ) : (
                            <Shield size={14} color={isMe ? 'var(--cyan-bright)' : 'var(--text-muted)'} />
                          )}
                          <div>
                            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-bright)' }}>
                              {member.rank} {member.displayName}
                            </div>
                            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>
                              {roleMeta.callsign} {isMe && '(YOU)'}
                            </div>
                          </div>
                        </div>

                        {/* Online Indicator */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }} title={member.isOnline ? 'Active Connection' : 'Disconnected'}>
                          {member.isOnline ? (
                            <>
                              <div style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--green-bright)' }} />
                              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--green-bright)' }}>ONLINE</span>
                            </>
                          ) : (
                            <>
                              <div style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--text-muted)' }} />
                              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>OFFLINE</span>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Operational Role Allocation */}
                      <div>
                        {isDirector ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <Layers size={11} color="var(--text-muted)" />
                            <select
                              className="role-select flex-1"
                              value={member.assignedRole}
                              onChange={(e) => assignMemberRole(member.userId, e.target.value as PlayerRole)}
                              style={{ fontSize: 10, padding: '2px 6px' }}
                            >
                              {OPERATIONAL_ROLES.map((r) => (
                                <option key={r.role} value={r.role}>
                                  {r.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span className="badge badge--neutral" style={{ fontSize: 11 }}>
                              {roleMeta.label}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Readiness status */}
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: 6 }}>
                        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>STATUS:</span>
                        {member.isReady ? (
                          <span style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'var(--green-bright)', fontSize: 10, fontWeight: 600 }}>
                            <CheckCircle2 size={11} /> READY
                          </span>
                        ) : (
                          <span style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'var(--text-muted)', fontSize: 10 }}>
                            <Circle size={11} /> STANDBY
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* ── Modal Footer Controls ── */}
        {activeRoom && (
          <div className="modal-footer" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <button onClick={leaveCurrentRoom} className="btn" style={{ background: 'rgba(239,68,68,0.15)', borderColor: 'rgba(239,68,68,0.4)', color: 'var(--red-bright)' }}>
              <LogOut size={12} />
              LEAVE ROOM
            </button>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {/* Trainee Ready Toggle */}
              {myMember && myMember.assignedRole !== 'WHITE_CELL_DIRECTOR' && (
                <button
                  onClick={() => setMemberReady(!myMember.isReady)}
                  className={`btn ${myMember.isReady ? 'btn--tactical' : 'btn--execute'}`}
                >
                  <UserCheck size={12} />
                  {myMember.isReady ? 'SET STANDBY' : 'MARK READY'}
                </button>
              )}

              {/* Instructor Start Simulation Control */}
              {isDirector && (
                <button
                  onClick={handleStartExercise}
                  disabled={isSubmitting || activeRoom.status === 'RUNNING'}
                  className="btn btn--execute"
                  style={{ minWidth: 160 }}
                >
                  <Play size={13} />
                  {activeRoom.status === 'RUNNING' ? 'SIMULATION IN PROGRESS' : 'START SIMULATION'}
                </button>
              )}

              {activeRoom.status === 'RUNNING' && (
                <button onClick={closeLobbyModal} className="btn btn--tactical">
                  GO TO TACTICAL RADAR
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
