import React, { useState, useMemo } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { useLocale } from '../context/LocaleContext.js';
import {
  Table2,
  Clock,
  AlertTriangle,
  Crosshair,
  Radio,
  Search,
  ChevronUp,
  ChevronDown,
  ArrowUpDown,
} from 'lucide-react';
import { EmptyState, StatusBadge } from './ui/TacticalPrimitives.js';

type BottomTab = 'units' | 'events' | 'alerts' | 'decisions' | 'comms';
type UnitFilter = 'ALL' | 'BLUE' | 'RED' | 'STALE';
type SortField = 'name' | 'confidence' | 'age';

export const BottomWorkspace: React.FC = () => {
  const {
    tacticalState,
    currentRole,
    setSelectedMapTargetId,
    selectedMapTargetId,
    sessionDecisions,
    sessionMessages,
    sessionEvents,
    activeProbes,
    isConnected,
  } = useSimulation();
  const { t, formatNum } = useLocale();

  const isObserver = currentRole === 'OBSERVER';
  const isWhiteCell = currentRole === 'WHITE_CELL_DIRECTOR';

  const [collapsed, setCollapsed] = useState(false);
  const [activeTab, setActiveTab] = useState<BottomTab>(isObserver ? 'events' : 'units');
  const [unitSearch, setUnitSearch] = useState('');
  const [unitFilter, setUnitFilter] = useState<UnitFilter>('ALL');
  const [sortField, setSortField] = useState<SortField>('name');
  const [sortAsc, setSortAsc] = useState(true);
  const [unitPage, setUnitPage] = useState(0);
  const [selectedEvent, setSelectedEvent] = useState<any | null>(null);
  const [alertFilter, setAlertFilter] = useState<'ALL' | 'CRITICAL' | 'WARNING' | 'INFO'>('ALL');

  const rawEntities: any[] = isWhiteCell
    ? tacticalState?.groundTruth?.entities || []
    : tacticalState?.beliefTracks || [];

  const filteredUnits = useMemo(() => {
    const tick = tacticalState?.tick ?? 0;
    const mapped = rawEntities.map((item: any) => {
      const pos = item.position || item.positionEstimate || { x: 0, y: 0 };
      const isHostile =
        item.side === 'RED' ||
        item.identityEstimate?.toUpperCase?.().includes('RED') ||
        item.identityEstimate?.toUpperCase?.().includes('HOSTILE');
      const isFriendly = item.side === 'BLUE' || item.identityEstimate?.toUpperCase?.().includes('BLUE');
      const confPct =
        item.confidence !== undefined
          ? item.confidence * 100
          : item.strength !== undefined
          ? item.strength
          : 100;
      const age =
        item.latencyTicks !== undefined
          ? Math.max(0, item.latencyTicks)
          : item.lastUpdatedTick !== undefined
          ? Math.max(0, tick - item.lastUpdatedTick)
          : item.lastUpdateTick !== undefined
          ? Math.max(0, tick - item.lastUpdateTick)
          : 0;
      const name = String(item.displayName || item.identityEstimate || item.id);
      return { raw: item, pos, isHostile, isFriendly, confPct, age, name };
    });

    const q = unitSearch.trim().toLowerCase();
    const filtered = mapped.filter((u) => {
      if (unitFilter === 'BLUE' && !u.isFriendly) return false;
      if (unitFilter === 'RED' && !u.isHostile) return false;
      if (unitFilter === 'STALE' && !u.raw.isStale && !u.raw.isSpoofed) return false;
      if (q && !u.name.toLowerCase().includes(q) && !String(u.raw.type || '').toLowerCase().includes(q)) return false;
      return true;
    });

    filtered.sort((a, b) => {
      let cmp = 0;
      if (sortField === 'name') cmp = a.name.localeCompare(b.name);
      else if (sortField === 'confidence') cmp = a.confPct - b.confPct;
      else if (sortField === 'age') cmp = a.age - b.age;
      return sortAsc ? cmp : -cmp;
    });

    return filtered;
  }, [rawEntities, tacticalState?.tick, unitSearch, unitFilter, sortField, sortAsc]);

  const pageSize = 8;
  const maxPage = Math.max(0, Math.ceil(filteredUnits.length / pageSize) - 1);
  const safePage = Math.min(unitPage, maxPage);
  const pagedUnits = filteredUnits.slice(safePage * pageSize, safePage * pageSize + pageSize);

  const commLinks = tacticalState?.commLinks || [];
  const messagesList = sessionMessages ?? tacticalState?.unreadMessages ?? [];
  const decisionsList = sessionDecisions ?? [];

  // Build real, properly calibrated alerts without false alarm inflation
  const alertsList = useMemo(() => {
    const out: Array<{ id: string; severity: 'CRITICAL' | 'WARNING' | 'INFO'; title: string; detail: string; tick: number }> = [];
    const tick = tacticalState?.tick ?? 0;

    if (!isConnected) {
      out.push({
        id: 'alrt-ws',
        severity: 'CRITICAL',
        title: 'Datalink WebSocket Disconnected',
        detail: 'Client awaiting automatic reconnect sync to real-time simulation server.',
        tick,
      });
    }

    for (const l of commLinks as any[]) {
      if (l.status === 'DOWN' || l.status === 'JAMMED') {
        out.push({
          id: `alrt-lnk-down-${l.id}`,
          severity: 'CRITICAL',
          title: `Channel Outage: ${l.medium || l.paceTier || l.id}`,
          detail: 'Primary bearer severed or jammed. Switch traffic to Alternate/Contingency PACE tier.',
          tick,
        });
      } else if (l.status === 'DEGRADED') {
        out.push({
          id: `alrt-lnk-deg-${l.id}`,
          severity: 'WARNING',
          title: `Bearer Degraded: ${l.medium || l.paceTier || l.id}`,
          detail: `Elevated packet loss / latency detected (${l.latencyMs ?? 200} ms).`,
          tick,
        });
      }
    }

    if (!isWhiteCell && (tacticalState?.divergence || 0) > 0.4) {
      out.push({
        id: 'alrt-div',
        severity: 'WARNING',
        title: 'Elevated SA Divergence',
        detail: `Station belief picture divergence is ${Math.round((tacticalState?.divergence || 0) * 100)}%. Verify tracks.`,
        tick,
      });
    }

    if (activeProbes.length > 0 && !isWhiteCell && !isObserver) {
      out.push({
        id: 'alrt-probe',
        severity: 'WARNING',
        title: 'Pending SAGAT Freeze Probe',
        detail: activeProbes[0]?.question || 'Respond cleanly in Sit. Awareness panel or modal.',
        tick,
      });
    }

    if (tacticalState?.status === 'PAUSED') {
      out.push({
        id: 'alrt-paused',
        severity: 'INFO',
        title: 'Simulation Paused',
        detail: 'Simulation ticks halted cleanly by Directing Staff or recovery checkpoint.',
        tick,
      });
    } else if (tacticalState?.status === 'COMPLETED') {
      out.push({
        id: 'alrt-completed',
        severity: 'INFO',
        title: 'Exercise Completed',
        detail: 'Final evaluation, replay scrubbing, and AAR Debrief dossier are ready.',
        tick,
      });
    }

    return out;
  }, [tacticalState, isConnected, commLinks, isWhiteCell, isObserver, activeProbes]);

  const visibleAlerts = alertsList.filter((a) => alertFilter === 'ALL' || a.severity === alertFilter);

  // Build real Event Timeline (Ground truth events for Director; authorized observed comms/order events for Trainees)
  const timelineEvents = useMemo(() => {
    if (isWhiteCell && (sessionEvents ?? tacticalState?.groundTruth?.events ?? []).length > 0) {
      return [...(sessionEvents ?? tacticalState?.groundTruth?.events ?? [])].reverse().slice(0, 60);
    }
    const items: any[] = [];
    for (const m of messagesList) {
      items.push({
        id: `ev-msg-${m.id || m.sent_at_tick}`,
        tick: m.sent_at_tick || m.originTick || 0,
        type: `COMMS (${m.status || 'DELIVERED'})`,
        description: `${m.from_role || m.sender} ➔ ${m.to_role || m.recipient} [${m.pace_tier || m.paceTier || 'PRIMARY'}]`,
        payload: m,
      });
    }
    if (!isObserver) {
      for (const d of decisionsList) {
        items.push({
          id: `ev-dec-${d.id}`,
          tick: d.tick ?? 0,
          type: `ORDER: ${d.decision_type || d.decisionType}`,
          description: d.rationale,
          payload: d,
        });
      }
    }
    items.sort((a, b) => (b.tick || 0) - (a.tick || 0));
    return items.slice(0, 60);
  }, [isWhiteCell, isObserver, sessionEvents, tacticalState?.groundTruth?.events, messagesList, decisionsList]);

  const toggleSort = (f: SortField) => {
    if (sortField === f) setSortAsc((s) => !s);
    else {
      setSortField(f);
      setSortAsc(true);
    }
  };

  return (
    <section
      className={`bottom-dock${collapsed ? ' bottom-dock--collapsed' : ''}`}
      aria-label="Bottom Tactical Information Workspace"
    >
      <div className="bottom-dock-bar">
        <div role="tablist" aria-label="Operational Data Views" style={{ display: 'flex', gap: 4, overflowX: 'auto' }}>
          {[
            { id: 'units', label: `${t('tabs.unitTable')} (${filteredUnits.length})`, icon: <Table2 size={12} /> },
            { id: 'events', label: `${t('tabs.eventTimeline')} (${timelineEvents.length})`, icon: <Clock size={12} /> },
            { id: 'alerts', label: `${t('tabs.alerts')} (${alertsList.length})`, icon: <AlertTriangle size={12} /> },
            { id: 'decisions', label: `${t('tabs.decisionHistory')} (${decisionsList.length})`, icon: <Crosshair size={12} />, hide: isObserver && decisionsList.length === 0 },
            { id: 'comms', label: `${t('tabs.commHistory')} (${messagesList.length})`, icon: <Radio size={12} />, hide: isObserver },
          ]
            .filter((item) => !item.hide)
            .map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setActiveTab(tab.id as BottomTab);
                    if (collapsed) setCollapsed(false);
                  }}
                  className="btn"
                  style={{
                    fontSize: 10,
                    padding: '4px 9px',
                    background: active && !collapsed ? 'rgba(8, 145, 178, 0.2)' : 'transparent',
                    borderColor: active && !collapsed ? 'var(--cyan)' : 'transparent',
                    color: active && !collapsed ? 'var(--cyan-bright)' : 'var(--text-muted)',
                  }}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                </button>
              );
            })}
        </div>

        <button
          id="btn-bottom-dock-toggle"
          type="button"
          className="btn"
          style={{ fontSize: 10, padding: '3px 8px' }}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((c) => !c)}
        >
          {collapsed ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
          <span>{collapsed ? 'OPEN DOCK' : 'MINIMIZE'}</span>
        </button>
      </div>

      {!collapsed && (
        <div className="bottom-dock-body">
          {/* ── 1. Live Unit Table ── */}
          {activeTab === 'units' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <div style={{ position: 'relative' }}>
                    <Search size={12} color="var(--text-dim)" style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)' }} aria-hidden="true" />
                    <input
                      type="text"
                      aria-label="Filter units by name or type"
                      className="form-input"
                      style={{ paddingLeft: 26, fontSize: 11, width: 200 }}
                      value={unitSearch}
                      onChange={(e) => {
                        setUnitSearch(e.target.value);
                        setUnitPage(0);
                      }}
                      placeholder="Filter units..."
                    />
                  </div>
                  {(['ALL', 'BLUE', 'RED', 'STALE'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => {
                        setUnitFilter(f);
                        setUnitPage(0);
                      }}
                      className="btn"
                      style={{
                        fontSize: 10,
                        padding: '3px 8px',
                        borderColor: unitFilter === f ? 'var(--cyan)' : 'var(--border)',
                        color: unitFilter === f ? 'var(--cyan-bright)' : 'var(--text-muted)',
                      }}
                    >
                      {f}
                    </button>
                  ))}
                </div>

                {maxPage > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                    <button type="button" disabled={safePage <= 0} onClick={() => setUnitPage((p) => Math.max(0, p - 1))} className="btn" style={{ fontSize: 10, padding: '2px 8px' }}>
                      Prev
                    </button>
                    <span>
                      Page {safePage + 1}/{maxPage + 1}
                    </span>
                    <button type="button" disabled={safePage >= maxPage} onClick={() => setUnitPage((p) => Math.min(maxPage, p + 1))} className="btn" style={{ fontSize: 10, padding: '2px 8px' }}>
                      Next
                    </button>
                  </div>
                )}
              </div>

              <div className="a11y-table-wrap">
                <table className="a11y-table" aria-label={t('tabs.unitTable')}>
                  <thead>
                    <tr>
                      <th scope="col">{t('map.colSymbol')}</th>
                      <th scope="col">
                        <button type="button" onClick={() => toggleSort('name')} style={{ background: 'none', border: 'none', color: 'inherit', font: 'inherit', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          {t('map.colUnit')} <ArrowUpDown size={10} />
                        </button>
                      </th>
                      <th scope="col">{t('map.colSide')}</th>
                      <th scope="col">{t('map.colCoords')}</th>
                      <th scope="col">
                        <button type="button" onClick={() => toggleSort('confidence')} style={{ background: 'none', border: 'none', color: 'inherit', font: 'inherit', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          {t('map.colConfidence')} <ArrowUpDown size={10} />
                        </button>
                      </th>
                      <th scope="col">
                        <button type="button" onClick={() => toggleSort('age')} style={{ background: 'none', border: 'none', color: 'inherit', font: 'inherit', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          INFO AGE <ArrowUpDown size={10} />
                        </button>
                      </th>
                      <th scope="col">{t('map.colStatus')}</th>
                      <th scope="col">{t('map.colActions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedUnits.length === 0 ? (
                      <tr>
                        <td colSpan={8} style={{ textAlign: 'center', padding: 14, color: 'var(--text-muted)' }}>
                          {t('common.noData')}
                        </td>
                      </tr>
                    ) : (
                      pagedUnits.map((u, idx) => {
                        const item = u.raw;
                        const entityKey = item.entityIdGuess || item.id || item.unitId;
                        const isSel = selectedMapTargetId === entityKey || selectedMapTargetId === item.id;
                        return (
                          <tr
                            key={item.id || entityKey || `${u.name}-${idx}`}
                            tabIndex={0}
                            data-selected={isSel}
                            onClick={() => setSelectedMapTargetId(entityKey)}
                          >
                            <td style={{ color: u.isHostile ? 'var(--red-bright)' : u.isFriendly ? 'var(--cyan-bright)' : 'var(--green-bright)', fontWeight: 700 }}>
                              {u.isHostile ? '◆ RED' : u.isFriendly ? '■ BLUE' : '● NTL'}
                            </td>
                            <td style={{ color: 'var(--text-bright)', fontWeight: 600 }}>{u.name}</td>
                            <td>{u.isHostile ? t('map.sideHostile') : u.isFriendly ? t('map.sideFriendly') : t('map.sideNeutral')}</td>
                            <td>({formatNum(u.pos.x, 1)}, {formatNum(u.pos.y, 1)})</td>
                            <td>{formatNum(u.confPct, 0)}%</td>
                            <td>{u.age}t</td>
                            <td>
                              <StatusBadge tone={item.isSpoofed || item.isStale ? 'warn' : 'ok'}>
                                {item.isSpoofed ? t('map.spoofFlag') : item.isStale ? t('map.staleFlag') : t('map.activeFlag')}
                              </StatusBadge>
                            </td>
                            <td>
                              <div style={{ display: 'flex', gap: 4 }}>
                                <button
                                  type="button"
                                  className="btn"
                                  style={{ fontSize: 10, padding: '2px 7px' }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedMapTargetId(entityKey);
                                  }}
                                >
                                  {isObserver ? t('map.inspectBtn') : t('map.targetBtn')}
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ── 2. Event Timeline ── */}
          {activeTab === 'events' && (
            <div style={{ display: 'grid', gridTemplateColumns: selectedEvent ? '1fr 320px' : '1fr', gap: 10 }}>
              {timelineEvents.length === 0 ? (
                <EmptyState title="No Simulation Events Logged Yet" description="Chronological simulation ticks, comms delivery updates, and operational actions will stream here." />
              ) : (
                <div className="a11y-table-wrap">
                  <table className="a11y-table">
                    <thead>
                      <tr>
                        <th scope="col">Tick</th>
                        <th scope="col">Event Type</th>
                        <th scope="col">Summary</th>
                      </tr>
                    </thead>
                    <tbody>
                      {timelineEvents.map((ev, i) => (
                        <tr key={ev.id || i} onClick={() => setSelectedEvent(ev)} data-selected={selectedEvent?.id === ev.id}>
                          <td style={{ color: 'var(--cyan-bright)' }}>T+{ev.tick ?? 0}</td>
                          <td style={{ fontWeight: 700 }}>{ev.type || ev.eventType || 'SIM_EVENT'}</td>
                          <td>{ev.description || ev.payload?.description || JSON.stringify(ev.payload || {}).slice(0, 120)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {selectedEvent && (
                <div style={{ padding: 10, background: 'var(--bg-secondary)', border: '1px solid var(--border-bright)', borderRadius: 4, fontFamily: 'var(--font-mono)', fontSize: 11, overflow: 'auto' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                    <strong style={{ color: 'var(--cyan-bright)' }}>Event Inspection</strong>
                    <button type="button" className="modal-close" onClick={() => setSelectedEvent(null)} aria-label="Close">✕</button>
                  </div>
                  <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: 'var(--text-primary)' }}>
                    {JSON.stringify(selectedEvent, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          )}

          {/* ── 3. Calibrated Severity Alerts ── */}
          {activeTab === 'alerts' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', gap: 4 }}>
                {(['ALL', 'CRITICAL', 'WARNING', 'INFO'] as const).map((sev) => (
                  <button
                    key={sev}
                    type="button"
                    onClick={() => setAlertFilter(sev)}
                    className="btn"
                    style={{
                      fontSize: 10,
                      padding: '2px 8px',
                      borderColor: alertFilter === sev ? 'var(--cyan)' : 'var(--border)',
                      color: alertFilter === sev ? 'var(--cyan-bright)' : 'var(--text-muted)',
                    }}
                  >
                    {sev}
                  </button>
                ))}
              </div>
              {visibleAlerts.length === 0 ? (
                <EmptyState title="No Active Alerts" description="All monitored communication paths and tactical pipelines are operating normally." />
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 8 }}>
                  {visibleAlerts.map((alrt) => (
                    <div
                      key={alrt.id}
                      role="status"
                      style={{
                        padding: '8px 10px',
                        background: 'var(--bg-secondary)',
                        border: `1px solid ${alrt.severity === 'CRITICAL' ? 'var(--red)' : alrt.severity === 'WARNING' ? 'var(--amber)' : 'var(--border-bright)'}`,
                        borderRadius: 4,
                        fontSize: 11,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                        <StatusBadge tone={alrt.severity === 'CRITICAL' ? 'critical' : alrt.severity === 'WARNING' ? 'warn' : 'info'}>
                          {alrt.severity}
                        </StatusBadge>
                        <span className="text-mono text-muted">T+{alrt.tick}</span>
                      </div>
                      <div style={{ fontWeight: 700, color: 'var(--text-bright)', marginBottom: 2 }}>{alrt.title}</div>
                      <div style={{ color: 'var(--text-muted)' }}>{alrt.detail}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ── 4. Decision History ── */}
          {activeTab === 'decisions' && (
            decisionsList.length === 0 ? (
              <EmptyState title="No Decisions Recorded" description="Authorized officer directives appear here with rationale and confidence levels." />
            ) : (
              <div className="a11y-table-wrap">
                <table className="a11y-table">
                  <thead>
                    <tr>
                      <th scope="col">Tick</th>
                      <th scope="col">Role</th>
                      <th scope="col">Directive</th>
                      <th scope="col">Confidence</th>
                      <th scope="col">Info Quality</th>
                      <th scope="col">Rationale</th>
                    </tr>
                  </thead>
                  <tbody>
                    {decisionsList.map((d: any) => (
                      <tr key={d.id}>
                        <td style={{ color: 'var(--cyan-bright)' }}>T+{d.tick}</td>
                        <td>{d.role}</td>
                        <td style={{ fontWeight: 700 }}>{d.decision_type || d.decisionType}</td>
                        <td>{Math.round((d.confidence || 0) * 100)}%</td>
                        <td>{Math.round((d.assessed_info_quality || d.assessedInfoQuality || 0) * 100)}%</td>
                        <td style={{ fontFamily: 'var(--font-body)' }}>{d.rationale}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}

          {/* ── 5. Communication History ── */}
          {activeTab === 'comms' && (
            messagesList.length === 0 ? (
              <EmptyState title="No Communication Traffic Yet" description="Transmitted and received messages across PACE bearers appear here." />
            ) : (
              <div className="a11y-table-wrap">
                <table className="a11y-table">
                  <thead>
                    <tr>
                      <th scope="col">Tick</th>
                      <th scope="col">From ➔ To</th>
                      <th scope="col">PACE Tier</th>
                      <th scope="col">Status</th>
                      <th scope="col">Content</th>
                    </tr>
                  </thead>
                  <tbody>
                    {messagesList.map((m: any, idx: number) => (
                      <tr key={m.id || idx}>
                        <td style={{ color: 'var(--cyan-bright)' }}>T+{m.sent_at_tick || m.originTick || 0}</td>
                        <td>{m.from_role || m.sender} ➔ {m.to_role || m.recipient}</td>
                        <td>{m.pace_tier || m.paceTier || 'PRIMARY'}</td>
                        <td>
                          <StatusBadge tone={m.status === 'DELIVERED' ? 'ok' : m.status === 'PENDING' ? 'warn' : 'critical'}>
                            {m.status || 'DELIVERED'}
                          </StatusBadge>
                        </td>
                        <td style={{ fontFamily: 'var(--font-body)' }}>
                          {m.garbledContent || (typeof m.content === 'object' ? m.content?.text : m.content)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}
        </div>
      )}
    </section>
  );
};
