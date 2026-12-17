import React, { useMemo } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { useLocale } from '../context/LocaleContext.js';
import { Shield, AlertTriangle, CheckCircle2, Eye } from 'lucide-react';
import { MetricTile, StatusBadge } from './ui/TacticalPrimitives.js';

export const IntelligenceSummaryPanel: React.FC = () => {
  const { tacticalState, currentRole, sessionDecisions, sessionMessages } = useSimulation();
  const { t, formatNum } = useLocale();

  const isWhiteCell = currentRole === 'WHITE_CELL_DIRECTOR';
  const isObserver = currentRole === 'OBSERVER';

  const summary = useMemo(() => {
    if (isWhiteCell && tacticalState?.groundTruth) {
      const entities = tacticalState.groundTruth.entities || [];
      const blueAlive = entities.filter((e: any) => e.side === 'BLUE' && e.isAlive).length;
      const redAlive = entities.filter((e: any) => e.side === 'RED' && e.isAlive).length;
      const links = tacticalState.groundTruth.commLinks || [];
      const impairedLinks = links.filter((l: any) => l.status !== 'UP').length;
      return { blueAlive, redAlive, staleCount: 0, spoofCount: 0, impairedLinks, totalLinks: links.length, totalTracks: entities.length };
    }
    const tracks = tacticalState?.beliefTracks || [];
    const blue = tracks.filter((tr: any) => tr.identityEstimate?.toUpperCase?.().includes('BLUE') || tr.side === 'BLUE').length;
    const red = tracks.filter((tr: any) => tr.identityEstimate?.toUpperCase?.().includes('RED') || tr.identityEstimate?.toUpperCase?.().includes('HOSTILE') || tr.side === 'RED').length;
    const stale = tracks.filter((tr: any) => tr.isStale).length;
    const spoof = tracks.filter((tr: any) => tr.isSpoofed).length;
    const links = tacticalState?.commLinks || [];
    const impairedLinks = links.filter((l: any) => l.status !== 'UP').length;
    return { blueAlive: blue, redAlive: red, staleCount: stale, spoofCount: spoof, impairedLinks, totalLinks: links.length, totalTracks: tracks.length };
  }, [tacticalState, isWhiteCell]);

  const divergencePct = Math.round((tacticalState?.divergence || 0) * 100);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="panel-header">
        <div className="panel-header-left">
          <Eye size={14} color="var(--cyan-bright)" aria-hidden="true" />
          <span>{t('tabs.intelligence')}</span>
        </div>
        <StatusBadge tone={isWhiteCell ? 'warn' : 'info'}>
          {isWhiteCell ? 'GROUND TRUTH' : isObserver ? 'OBSERVER MONITOR' : 'LOCAL BELIEF'}
        </StatusBadge>
      </div>

      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <MetricTile
            label={isWhiteCell ? 'True Friendly Units' : 'Believed Friendly'}
            value={summary.blueAlive}
            tone="info"
          />
          <MetricTile
            label={isWhiteCell ? 'True Hostile Units' : 'Tracked Hostile'}
            value={summary.redAlive}
            tone={summary.redAlive > 0 ? 'critical' : 'neutral'}
          />
          <MetricTile
            label="SA Divergence"
            value={isWhiteCell ? 'N/A (Truth)' : `${formatNum(divergencePct, 0)}%`}
            tone={!isWhiteCell && divergencePct > 40 ? 'warn' : 'ok'}
          />
          <MetricTile
            label="Impaired Links"
            value={`${summary.impairedLinks}/${summary.totalLinks}`}
            tone={summary.impairedLinks > 0 ? 'warn' : 'ok'}
          />
        </div>

        {/* Operational Reliability Advisory */}
        <div style={{ padding: 12, background: 'var(--bg-secondary)', border: '1px solid var(--border)', borderRadius: 6 }}>
          <div className="form-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Shield size={12} color="var(--cyan-bright)" aria-hidden="true" />
            <span>Station Intelligence Assessment ({t(`roles.${currentRole}`)})</span>
          </div>
          {isWhiteCell ? (
            <p style={{ fontSize: 12, color: 'var(--text-primary)', lineHeight: 1.5 }}>
              White Cell Ground Truth monitors {summary.totalTracks} entity record(s) and {(sessionDecisions ?? []).length} committed team decision(s). Student views remain strictly isolated by communication lag and degradation rules.
            </p>
          ) : isObserver ? (
            <p style={{ fontSize: 12, color: 'var(--text-primary)', lineHeight: 1.5 }}>
              Observer monitoring mode active. Private trainee tactical orders and encrypted radio payloads remain isolated from Evaluator Observer terminals until exercise AAR debrief.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: summary.staleCount > 0 || summary.spoofCount > 0 ? 'var(--amber-bright)' : 'var(--green-bright)' }}>
                {summary.staleCount > 0 || summary.spoofCount > 0 ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />}
                <span>
                  {summary.staleCount} stale track(s) · {summary.spoofCount} suspected cyber spoof(s) detected in local operational picture.
                </span>
              </div>
              <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>
                Recorded local orders: {(sessionDecisions ?? []).length} · Net messages visible: {(sessionMessages ?? []).length}. Verify suspicious hostile contacts across alternate comms before committing kinetic orders.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
