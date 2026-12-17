import React, { useState, useMemo, useEffect } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { useLocale } from '../context/LocaleContext.js';
import { useAnnouncer } from '../context/AnnouncerContext.js';
import { Radio, Send, AlertOctagon, Wifi, WifiOff, AlertTriangle } from 'lucide-react';
import { EmptyState, MetricTile, StatusBadge } from './ui/TacticalPrimitives.js';

type TrafficFilter = 'ALL' | 'SENT' | 'RECEIVED' | 'PENDING' | 'FAILED';

export const CommsTerminal: React.FC = () => {
  const {
    tacticalState,
    sendMessage,
    sessionMessages,
    currentRole,
    emconState,
    setEmconMode,
    acknowledgeMessage,
    queuedActions,
  } = useSimulation();
  const { t, formatNum } = useLocale();
  const { announce } = useAnnouncer();

  const [toRole, setToRole] = useState<string>('LAND_COMMANDER');
  const [paceTier, setPaceTier] = useState<'PRIMARY' | 'ALTERNATE' | 'CONTINGENCY' | 'EMERGENCY'>('PRIMARY');
  const [content, setContent] = useState<string>('');
  const [isSending, setIsSending] = useState(false);
  const [txNotice, setTxNotice] = useState<{ text: string; kind: 'ok' | 'warn' | 'err' } | null>(null);
  const [trafficFilter, setTrafficFilter] = useState<TrafficFilter>('ALL');

  const isObserver = currentRole === 'OBSERVER';

  useEffect(() => {
    if (txNotice?.kind === 'warn' && txNotice.text === t('common.queuedLocalNotice')) {
      const stillQueued = (queuedActions ?? []).some((a: any) => a.type === 'MESSAGE' && a.status === 'QUEUED_LOCAL');
      if (!stillQueued) setTxNotice(null);
    }
  }, [queuedActions, txNotice, t]);
  const commLinks = tacticalState?.commLinks || [];

  const mergedMessages = useMemo(() => {
    const map = new Map<string, any>();
    for (const m of sessionMessages ?? []) {
      const key = m.id || m.messageId || `${m.sent_at_tick}-${m.from_role}-${m.content}`;
      map.set(key, m);
    }
    for (const m of tacticalState?.unreadMessages || []) {
      const mm = m as any;
      const key = mm.id || mm.messageId || `${mm.sent_at_tick || mm.originTick}-${mm.from_role || mm.sender}`;
      if (!map.has(key)) map.set(key, mm);
    }
    return Array.from(map.values());
  }, [sessionMessages, tacticalState?.unreadMessages]);

  const networkStats = useMemo(() => {
    if (commLinks.length === 0) {
      return { upCount: 0, degradedOrDown: 0, avgLatency: null as number | null, avgLossPct: null as number | null };
    }
    let up = 0;
    let degradedOrDown = 0;
    let latSum = 0;
    let lossSum = 0;
    for (const link of commLinks as any[]) {
      const loss = link.lossRate ?? link.degradation?.dropout?.lossRate ?? 0;
      const jammed = link.status === 'DOWN' || loss > 0.6 || (link.jammingLevel ?? 0) > 0.6;
      const deg = !jammed && (link.status === 'DEGRADED' || loss > 0.2);
      if (jammed || deg) degradedOrDown++;
      else up++;
      latSum += link.latencyMs ?? 120;
      lossSum += loss;
    }
    return {
      upCount: up,
      degradedOrDown,
      avgLatency: Math.round(latSum / commLinks.length),
      avgLossPct: Math.round((lossSum / commLinks.length) * 100),
    };
  }, [commLinks]);

  const trafficStats = useMemo(() => {
    let sent = 0;
    let received = 0;
    let pending = 0;
    let failed = 0;
    for (const m of mergedMessages) {
      const from = m.from_role || m.sender;
      const st = String(m.status || '').toUpperCase();
      if (from === currentRole) sent++;
      else received++;
      if (st === 'PENDING') pending++;
      if (st === 'DROPPED' || st === 'FAILED' || st === 'CORRUPTED' || st === 'JAMMED') failed++;
    }
    return { sent, received, pending, failed };
  }, [mergedMessages, currentRole]);

  const filteredMessages = useMemo(() => {
    return mergedMessages.filter((m) => {
      const from = m.from_role || m.sender;
      const st = String(m.status || '').toUpperCase();
      if (trafficFilter === 'SENT') return from === currentRole;
      if (trafficFilter === 'RECEIVED') return from !== currentRole;
      if (trafficFilter === 'PENDING') return st === 'PENDING';
      if (trafficFilter === 'FAILED') return st === 'DROPPED' || st === 'FAILED' || st === 'CORRUPTED' || st === 'JAMMED';
      return true;
    });
  }, [mergedMessages, trafficFilter, currentRole]);

  const paceHealth = (tier: string) => {
    const matching = (commLinks as any[]).filter((l) => (l.paceTier || l.medium || '').toUpperCase().includes(tier));
    if (matching.length === 0) return 'NEUTRAL';
    const anyUp = matching.some((l) => l.status === 'UP' && (l.jammingLevel ?? 0) <= 0.6);
    if (anyUp) return 'OK';
    const anyDeg = matching.some((l) => l.status === 'DEGRADED');
    return anyDeg ? 'WARN' : 'DOWN';
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim() || isSending || isObserver) return;
    setIsSending(true);
    setTxNotice(null);
    try {
      const result = await sendMessage(toRole, content, paceTier);
      if (result?.queuedLocally) {
        const msg = t('common.queuedLocalNotice');
        setTxNotice({ text: msg, kind: 'warn' });
        announce(msg, 'assertive', 'ALERT');
        setContent('');
      } else if (result?.error) {
        const msg = `${t('comms.failedPrefix')} ${result.error}`;
        setTxNotice({ text: msg, kind: 'err' });
        announce(msg, 'assertive', 'ERROR');
      } else if (result?.status === 'DROPPED' || result?.message?.status === 'DROPPED') {
        const reason = result?.dropReason ? ` (${result.dropReason})` : '';
        const msg = `${t('comms.droppedWarning')}${reason}`;
        setTxNotice({ text: msg, kind: 'err' });
        announce(msg, 'assertive', 'ALERT');
        setContent('');
      } else if (result?.paceTierUsed && result.paceTierUsed !== paceTier) {
        const msg = `${t('comms.failoverNotice')} ${result.paceTierUsed}`;
        setTxNotice({ text: msg, kind: 'warn' });
        announce(msg, 'polite', 'COMMS');
        setContent('');
      } else if (result?.status === 'IN_TRANSIT') {
        const msg = `Transmission queued in tactical transit via ${result.paceTierUsed || paceTier} (ETA T+${result.estimatedDeliveryTick}).`;
        setTxNotice({ text: msg, kind: 'ok' });
        announce(msg, 'polite', 'COMMS');
        setContent('');
      } else {
        setTxNotice({ text: t('comms.deliveredSuccess'), kind: 'ok' });
        announce(t('comms.deliveredSuccess'), 'polite', 'COMMS');
        setContent('');
      }
    } catch (err: any) {
      const msg = `${t('comms.failedPrefix')} ${err?.message || 'Network unavailable'}`;
      setTxNotice({ text: msg, kind: 'err' });
      announce(msg, 'assertive', 'ERROR');
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* Panel Header */}
      <div className="panel-header">
        <div className="panel-header-left">
          <Radio size={14} color="var(--cyan-bright)" aria-hidden="true" />
          <span>{t('comms.title')}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          {!isObserver && setEmconMode && (
            <select
              aria-label="EMCON Posture"
              value={emconState || 'ACTIVE'}
              onChange={(e) => void setEmconMode(e.target.value as any)}
              className="form-select"
              style={{ fontSize: 10, padding: '2px 6px' }}
              title="Emission Control (EMCON) Discipline"
            >
              <option value="ACTIVE">EMCON: ACTIVE</option>
              <option value="REDUCED">EMCON: REDUCED</option>
              <option value="SILENT">EMCON: SILENT</option>
            </select>
          )}
          <StatusBadge tone={networkStats.degradedOrDown > 0 ? 'warn' : 'info'}>
            {t('comms.channelsLabel')}: {commLinks.length}
          </StatusBadge>
        </div>
      </div>

      {/* A. Real Network Health Telemetry Bar */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4, padding: '6px 10px', borderBottom: '1px solid var(--border)', background: 'var(--bg-primary)' }}>
        <MetricTile
          label="Channels UP"
          value={`${networkStats.upCount}/${commLinks.length}`}
          tone={networkStats.upCount > 0 ? 'ok' : commLinks.length > 0 ? 'critical' : 'neutral'}
        />
        <MetricTile
          label="Degraded"
          value={networkStats.degradedOrDown}
          tone={networkStats.degradedOrDown > 0 ? 'warn' : 'ok'}
        />
        <MetricTile
          label="Avg Latency"
          value={networkStats.avgLatency !== null ? `${networkStats.avgLatency}ms` : 'N/A'}
          tone="info"
        />
        <MetricTile
          label="Avg Loss"
          value={networkStats.avgLossPct !== null ? `${networkStats.avgLossPct}%` : 'N/A'}
          tone={networkStats.avgLossPct && networkStats.avgLossPct > 25 ? 'critical' : 'neutral'}
        />
      </div>

      {/* B. Interactive PACE Tier Matrix */}
      <div className="pace-strip" role="group" aria-label="PACE Communication Plan Status">
        {(['PRIMARY', 'ALTERNATE', 'CONTINGENCY', 'EMERGENCY'] as const).map((tier) => {
          const st = paceHealth(tier);
          return (
            <button
              key={tier}
              type="button"
              onClick={() => setPaceTier(tier)}
              className={`pace-pill${paceTier === tier ? ' pace-pill--active' : ''}`}
              title={`Select ${tier} bearer tier`}
            >
              <div>{tier.slice(0, 1)}: {tier}</div>
              <div style={{ fontSize: 10, color: st === 'DOWN' ? 'var(--red-bright)' : st === 'WARN' ? 'var(--amber-bright)' : st === 'OK' ? 'var(--green-bright)' : 'var(--text-dim)' }}>
                {st === 'DOWN' ? '✕ JAMMED' : st === 'WARN' ? '⚠ DEGRADED' : st === 'OK' ? '✓ READY' : 'STANDBY'}
              </div>
            </button>
          );
        })}
      </div>

      {/* C. Active Channels List */}
      <div style={{ padding: '6px 10px', borderBottom: '1px solid var(--border)', background: 'var(--bg-secondary)', flexShrink: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 5 }}>
          <span>{t('comms.linkHealthHeader')}</span>
          <span>{t('comms.paceMetricHeader')}</span>
        </div>
        <div className="comms-grid">
          {commLinks.length === 0 && (
            <div style={{ gridColumn: 'span 2', color: 'var(--text-muted)', fontSize: 11, fontFamily: 'var(--font-mono)', padding: '4px 0' }}>
              {t('comms.emptyLinks')}
            </div>
          )}
          {commLinks.map((link) => {
            const l = link as any;
            const lossRate = l.lossRate ?? l.degradation?.dropout?.lossRate ?? 0;
            const isJammed = link.status === 'DOWN' || lossRate > 0.6 || (l.jammingLevel ?? 0) > 0.6;
            const isDegraded = !isJammed && (link.status === 'DEGRADED' || lossRate > 0.2);
            const medium = l.medium || l.paceTier || 'PRIMARY';
            const latency = l.latencyMs ?? 200;
            const cls = isJammed ? 'link-card link-card--jammed' : isDegraded ? 'link-card link-card--degraded' : 'link-card link-card--ok';
            const statusText = isJammed
              ? `✕ ${t('a11y.statusDown')}`
              : isDegraded
              ? `⚠ ${t('a11y.statusDegraded')} (${formatNum(lossRate * 100, 0)}%)`
              : `✓ ${formatNum(lossRate * 100, 0)}% | ${latency}ms`;

            return (
              <div key={link.id} className={cls} aria-label={`${medium}: ${statusText}`}>
                <div className="link-card-left">
                  {isJammed ? (
                    <WifiOff size={12} style={{ flexShrink: 0 }} aria-hidden="true" />
                  ) : (
                    <Wifi size={12} style={{ flexShrink: 0, color: isDegraded ? 'var(--amber-bright)' : 'var(--green-bright)' }} aria-hidden="true" />
                  )}
                  <span className="link-card-name">{medium}</span>
                </div>
                <div className="link-card-right" style={{ color: isJammed ? 'var(--red-bright)' : isDegraded ? 'var(--amber-bright)' : 'var(--green-bright)' }}>
                  {statusText}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* D. Traffic Filter Bar & Real Message Log */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 10px', borderBottom: '1px solid var(--border)', background: 'var(--bg-primary)', gap: 4, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 3 }}>
          {(['ALL', 'SENT', 'RECEIVED', 'PENDING', 'FAILED'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setTrafficFilter(f)}
              className="btn"
              style={{
                fontSize: 10,
                padding: '2px 6px',
                borderColor: trafficFilter === f ? 'var(--cyan)' : 'transparent',
                color: trafficFilter === f ? 'var(--cyan-bright)' : 'var(--text-muted)',
                background: trafficFilter === f ? 'rgba(8, 145, 178, 0.14)' : 'transparent',
              }}
            >
              {f}
            </button>
          ))}
        </div>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-dim)' }}>
          TX:{trafficStats.sent} RX:{trafficStats.received} PEND:{trafficStats.pending} ERR:{trafficStats.failed}
        </span>
      </div>

      <div className="msg-log" role="log" aria-label={t('comms.title')}>
        {filteredMessages.length === 0 ? (
          <EmptyState icon={<Radio size={20} />} title={t('comms.emptyLog')} />
        ) : (
          filteredMessages.map((msg, i) => {
            const m = msg as any;
            const st = String(m.status || 'DELIVERED').toUpperCase();
            const isCorrupted = st === 'CORRUPTED' || st === 'DROPPED' || st === 'JAMMED' || Boolean(m.garbledContent);
            const from = m.from_role || m.sender || 'UNKNOWN';
            const to = m.to_role || m.recipient || 'ALL';
            const sentAt = m.sent_at_tick || m.originTick || 0;
            const text = m.garbledContent || (typeof m.content === 'object' ? m.content?.text : m.content) || '*** SIGNAL DEGRADED ***';
            return (
              <div key={m.id || m.messageId || i} className="msg-entry">
                <div className="msg-entry-hdr">
                  <span className="msg-from">
                    {from} ➔ {to}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {!isObserver &&
                      acknowledgeMessage &&
                      st === 'DELIVERED' &&
                      (to === currentRole || to === 'ALL') &&
                      !m.acknowledged_at && (
                        <button
                          type="button"
                          onClick={() => void acknowledgeMessage(m.id || m.messageId)}
                          className="btn"
                          style={{ fontSize: 9.5, padding: '1px 5px', borderColor: 'var(--cyan)', color: 'var(--cyan-bright)' }}
                        >
                          ACK
                        </button>
                      )}
                    {m.acknowledged_at && <StatusBadge tone="info">ACKED</StatusBadge>}
                    <StatusBadge tone={isCorrupted ? 'critical' : st === 'PENDING' || st === 'IN_TRANSIT' ? 'warn' : 'ok'}>
                      {st}
                    </StatusBadge>
                    <span>
                      [{m.pace_tier || m.paceTier || 'PRIMARY'}] T+{String(sentAt).padStart(4, '0')}
                    </span>
                  </div>
                </div>
                <div className={isCorrupted ? 'msg-text msg-text--jammed' : 'msg-text'}>{text}</div>
                {isCorrupted && (
                  <div className="msg-corrupt-tag">
                    <AlertOctagon size={11} aria-hidden="true" /> [!] {t('comms.corruptedTag')}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {txNotice && (
        <div
          role={txNotice.kind === 'err' ? 'alert' : 'status'}
          style={{
            padding: '6px 10px',
            fontFamily: 'var(--font-mono)',
            fontSize: 11,
            background: txNotice.kind === 'err' ? 'rgba(220,38,38,0.16)' : txNotice.kind === 'warn' ? 'rgba(217,119,6,0.16)' : 'rgba(16,185,129,0.14)',
            color: txNotice.kind === 'err' ? 'var(--red-bright)' : txNotice.kind === 'warn' ? 'var(--amber-bright)' : 'var(--green-bright)',
            borderTop: '1px solid var(--border)',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          {txNotice.kind === 'err' && <AlertTriangle size={13} aria-hidden="true" />}
          <span>{txNotice.text}</span>
        </div>
      )}

      {/* E. Accessible Radio Composer (Disabled / Hidden neatly for Read-Only Observers) */}
      {isObserver ? (
        <div style={{ padding: '10px', borderTop: '1px solid var(--border)', background: 'var(--bg-secondary)', fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)', textAlign: 'center' }}>
          Observer station is read-only — radio transmission disabled by policy.
        </div>
      ) : (
        <form onSubmit={handleSend} className="transmit-form" style={{ flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', gap: 6, width: '100%', flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 120 }}>
              <label htmlFor="comms-to-role" className="sr-only">
                {t('comms.toRoleLabel')}
              </label>
              <select
                id="comms-to-role"
                className="form-select w-full"
                value={toRole}
                onChange={(e) => setToRole(e.target.value)}
              >
                <option value="HQ_COMMANDER">{t('roles.HQ_COMMANDER')}</option>
                <option value="LAND_COMMANDER">{t('roles.LAND_COMMANDER')}</option>
                <option value="AIR_CONTROLLER">{t('roles.AIR_CONTROLLER')}</option>
                <option value="MARITIME_OFFICER">{t('roles.MARITIME_OFFICER')}</option>
                <option value="CYBER_EW_SPECIALIST">{t('roles.CYBER_EW_SPECIALIST')}</option>
              </select>
            </div>
            <div style={{ minWidth: 120 }}>
              <label htmlFor="comms-pace-tier" className="sr-only">
                {t('comms.paceTierLabel')}
              </label>
              <select
                id="comms-pace-tier"
                className="form-select w-full"
                value={paceTier}
                onChange={(e) => setPaceTier(e.target.value as any)}
                title={t('comms.paceTierLabel')}
              >
                <option value="PRIMARY">P: PRIMARY</option>
                <option value="ALTERNATE">A: ALTERNATE</option>
                <option value="CONTINGENCY">C: CONTINGENCY</option>
                <option value="EMERGENCY">E: EMERGENCY</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 6, width: '100%' }}>
            <label htmlFor="comms-msg-input" className="sr-only">
              {t('comms.messageLabel')}
            </label>
            <input
              id="comms-msg-input"
              type="text"
              className="form-input"
              style={{ flex: 1 }}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={t('comms.messagePlaceholder')}
            />
            <button id="btn-send-message" type="submit" disabled={isSending || !content.trim()} aria-busy={isSending} className="btn btn--execute">
              <Send size={13} aria-hidden="true" />
              {isSending ? t('comms.sendingBtn') : t('comms.transmitBtn')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
