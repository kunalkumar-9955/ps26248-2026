import React, { useEffect, useState, useCallback } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { useLocale } from '../context/LocaleContext.js';
import {
  ShieldAlert,
  Database,
  Server,
  HardDrive,
  Users,
  Activity,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Trash2,
  Download,
  RefreshCw,
  X,
  FileWarning,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import { AdminGovernancePanel } from './AdminGovernancePanel.js';

type AdminTab = 'OVERVIEW' | 'GOVERNANCE' | 'ROOMS_SESSIONS' | 'BACKUPS' | 'LOGS_ERRORS';

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return 'N/A';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Pure presentation subcomponent rendering live Phase 12 capacity, tick health & recovery telemetry.
 */
export const AdminCapacityTelemetryCard: React.FC<{
  overview: any;
  t: (key: string) => string;
}> = ({ overview, t }) => {
  const srv = overview?.server || {};
  return (
    <div style={{ marginTop: 14, background: 'rgba(11,19,34,0.75)', border: '1px solid var(--border)', borderRadius: 6, padding: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontFamily: 'var(--font-tactical)', fontSize: 13, fontWeight: 700, color: 'var(--amber-bright)', marginBottom: 10 }}>
        <Activity size={14} /> {t('admin.capacityTitle')}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, fontFamily: 'var(--font-mono)', fontSize: 11 }}>
        <div style={{ background: 'rgba(6,11,22,0.7)', border: '1px solid rgba(255,255,255,0.06)', borderRadius: 4, padding: 10 }}>
          <div style={{ color: 'var(--cyan-bright)', fontWeight: 700, fontSize: 10, marginBottom: 6 }}>{t('admin.wsSection')}</div>
          <div>Active Sockets: <strong>{srv.wsStats?.activeConnections ?? 0}</strong> · Reconnects: <strong>{srv.wsStats?.reconnectCount ?? 0}</strong></div>
          <div>Heartbeat Drops: <strong>{srv.wsStats?.heartbeatsFailed ?? 0}</strong> · Dedup Prevented: <strong>{srv.wsStats?.duplicateEventsPrevented ?? 0}</strong></div>
          <div>Rooms Online: <strong>{overview.presence?.activeRoomsCount ?? 0}</strong> · Participants: <strong>{overview.presence?.onlineParticipantsCount ?? 0}</strong></div>
        </div>
        <div style={{ background: 'rgba(6,11,22,0.7)', border: '1px solid rgba(255,255,255,0.06)', borderRadius: 4, padding: 10 }}>
          <div style={{ color: 'var(--green-bright)', fontWeight: 700, fontSize: 10, marginBottom: 6 }}>{t('admin.tickHealthTitle')}</div>
          <div>Running: <strong>{srv.runtimeMetrics?.runningSessionsCount ?? 0}</strong> · Paused: <strong>{srv.runtimeMetrics?.pausedSessionsCount ?? 0}</strong> · Completed: <strong>{srv.runtimeMetrics?.completedSessionsCount ?? 0}</strong></div>
          <div>Ticks Executed: <strong>{srv.runtimeMetrics?.totalTicksExecuted ?? 0}</strong> · Avg/Max Tick: <strong>{srv.runtimeMetrics?.avgTickDurationMs ?? 0}ms / {srv.runtimeMetrics?.maxTickDurationMs ?? 0}ms</strong></div>
          <div>In-Mem Events: <strong>{srv.runtimeMetrics?.totalInMemoryEvents ?? 0}</strong> · CPU (U/S): <strong>{srv.cpuUsageMs?.user ?? 0}ms / {srv.cpuUsageMs?.system ?? 0}ms</strong></div>
        </div>
        <div style={{ background: 'rgba(6,11,22,0.7)', border: '1px solid rgba(255,255,255,0.06)', borderRadius: 4, padding: 10 }}>
          <div style={{ color: 'var(--amber-bright)', fontWeight: 700, fontSize: 10, marginBottom: 6 }}>{t('admin.recoveryTitle')}</div>
          <div>Restored Sessions: <strong>{overview.recovery?.restoredSessionsCount ?? 0}</strong> · Interrupted Paused: <strong>{(overview.recovery?.interruptedSessionIds || []).length}</strong></div>
          <div>Evicted LRU Sessions: <strong>{srv.runtimeMetrics?.evictedCompletedSessions ?? 0}</strong> · Pruned Idem Keys: <strong>{overview.recovery?.prunedIdempotencyRecords ?? 0}</strong></div>
          <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>
            {overview.recovery?.recoveredAt ? `Recovered at ${new Date(overview.recovery.recoveredAt).toLocaleString()}` : 'Clean initial startup'}
          </div>
        </div>
      </div>
      {(srv.wsStats?.recentConnectionFailures || []).length > 0 && (
        <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid rgba(255,255,255,0.06)', fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--red-bright)' }}>
          Recent WS Failures ({srv.wsStats.recentConnectionFailures.length}):{' '}
          {srv.wsStats.recentConnectionFailures.slice(0, 3).map((f: any) => `${f.reason} (${f.timestamp})`).join(' | ')}
        </div>
      )}
    </div>
  );
};

export const AdminOpsModal: React.FC = () => {
  const {
    currentUser,
    isAdminOpsOpen,
    closeAdminOps,
    authFetch,
    refreshSessions,
    refreshRooms,
  } = useSimulation();

  const [activeTab, setActiveTab] = useState<AdminTab>('OVERVIEW');
  const [overview, setOverview] = useState<any | null>(null);
  const [recentLogs, setRecentLogs] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);
  const [backupNotes, setBackupNotes] = useState('');
  const [confirmRestoreTarget, setConfirmRestoreTarget] = useState<any | null>(null);
  const [confirmDeleteFilename, setConfirmDeleteFilename] = useState<string | null>(null);
  const [confirmCheckbox, setConfirmCheckbox] = useState(false);
  const [isBusyAction, setIsBusyAction] = useState(false);
  const { t, formatDate } = useLocale();

  const isAdmin = currentUser?.systemRole === 'ADMIN';

  const loadOverview = useCallback(async () => {
    if (!isAdmin) return;
    setIsLoading(true);
    try {
      const [ovRes, logRes] = await Promise.all([
        authFetch('/api/admin/overview'),
        authFetch('/api/admin/logs?limit=80'),
      ]);
      if (ovRes.ok) {
        const data = await ovRes.json();
        setOverview(data);
      } else {
        const err = await ovRes.json().catch(() => ({}));
        setStatusBanner({ text: err.error || 'Failed to load administrator telemetry', type: 'error' });
      }
      if (logRes.ok) {
        const logData = await logRes.json();
        setRecentLogs(logData.logs || []);
      }
    } catch (err: any) {
      setStatusBanner({ text: err?.message || 'Error contacting admin service', type: 'error' });
    } finally {
      setIsLoading(false);
    }
  }, [isAdmin, authFetch]);

  useEffect(() => {
    if (isAdminOpsOpen && isAdmin) {
      loadOverview();
    }
  }, [isAdminOpsOpen, isAdmin, loadOverview]);

  useEffect(() => {
    if (!isAdminOpsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAdminOps();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isAdminOpsOpen, closeAdminOps]);

  if (!isAdminOpsOpen || !isAdmin) return null;

  const handleCreateBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsBusyAction(true);
    setStatusBanner(null);
    try {
      const res = await authFetch('/api/admin/backups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: backupNotes.trim() || undefined }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Backup creation failed');
      setBackupNotes('');
      setStatusBanner({
        text: `Verified backup created: ${data.backup.filename} (${formatBytes(data.backup.sizeBytes)})`,
        type: 'success',
      });
      await loadOverview();
    } catch (err: any) {
      setStatusBanner({ text: err?.message || 'Backup creation failed', type: 'error' });
    } finally {
      setIsBusyAction(false);
    }
  };

  const handleVerifyBackup = async (filename: string) => {
    setIsBusyAction(true);
    setStatusBanner(null);
    try {
      const res = await authFetch(`/api/admin/backups/${encodeURIComponent(filename)}/verify`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok || !data.verification?.valid) {
        throw new Error(data.verification?.error || data.error || 'Backup verification failed');
      }
      setStatusBanner({
        text: `Integrity VERIFIED for ${filename} (PRAGMA=${data.verification.integrityCheck}, schema v${data.verification.schemaVersion})`,
        type: 'success',
      });
    } catch (err: any) {
      setStatusBanner({ text: err?.message || 'Verification failed', type: 'error' });
    } finally {
      setIsBusyAction(false);
    }
  };

  const handleRestoreBackup = async () => {
    if (!confirmRestoreTarget || !confirmCheckbox) return;
    setIsBusyAction(true);
    setStatusBanner(null);
    try {
      const res = await authFetch(`/api/admin/backups/${encodeURIComponent(confirmRestoreTarget.filename)}/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmRestore: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Database restore failed');

      setStatusBanner({
        text: `Restore SUCCEEDED from ${data.restore.restoredFrom}. Safety snapshot: ${data.restore.safetyBackupFilename || 'N/A'}`,
        type: 'success',
      });
      setConfirmRestoreTarget(null);
      setConfirmCheckbox(false);
      await loadOverview();
      await refreshSessions();
      await refreshRooms();
    } catch (err: any) {
      setStatusBanner({ text: err?.message || 'Database restore failed', type: 'error' });
    } finally {
      setIsBusyAction(false);
    }
  };

  const handleDeleteBackup = async (filename: string) => {
    setIsBusyAction(true);
    setStatusBanner(null);
    try {
      const res = await authFetch(`/api/admin/backups/${encodeURIComponent(filename)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete backup');
      setStatusBanner({ text: `Deleted backup file ${filename}`, type: 'info' });
      setConfirmDeleteFilename(null);
      await loadOverview();
    } catch (err: any) {
      setStatusBanner({ text: err?.message || 'Delete failed', type: 'error' });
    } finally {
      setIsBusyAction(false);
    }
  };

  const dep = overview?.deployment;
  const srv = overview?.server;
  const dbInfo = overview?.database;
  const storage = overview?.storage;
  const cfg = overview?.runtimeConfig;
  const bakSummary = overview?.backups?.summary;
  const backupsList = overview?.backups?.items || [];

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9200,
        background: 'rgba(3, 7, 18, 0.88)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-modal-title"
        className="modal-box"
        style={{
          width: '100%',
          maxWidth: 1120,
          height: '88vh',
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--bg-panel)',
          border: '1px solid var(--border-amber)',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '12px 18px',
            background: 'var(--bg-surface)',
            borderBottom: '1px solid var(--border)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <ShieldAlert size={18} color="var(--amber-bright)" aria-hidden="true" />
            <div>
              <h2 id="admin-modal-title" style={{ fontFamily: 'var(--font-tactical)', fontSize: 15, fontWeight: 700, color: 'var(--text-bright)', margin: 0 }}>
                {t('admin.title')}
              </h2>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                {t('admin.subtitle')} ({currentUser?.displayName})
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button type="button" onClick={loadOverview} disabled={isLoading} className="btn btn--tactical" style={{ fontSize: 11 }}>
              <RefreshCw size={12} aria-hidden="true" />
              {isLoading ? t('common.loading') : t('common.refresh')}
            </button>
            <button type="button" onClick={closeAdminOps} className="btn btn--icon" title={t('common.close')} aria-label={t('common.close')}>
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div role="tablist" aria-label={t('admin.title')} className="tab-bar" style={{ padding: '0 16px', background: 'rgba(7, 12, 20, 0.6)', overflowX: 'auto' }}>
          {([
            { id: 'OVERVIEW', label: t('admin.tabOverview'), icon: Activity },
            { id: 'GOVERNANCE', label: t('admin.tabGovernance'), icon: ShieldCheck },
            { id: 'ROOMS_SESSIONS', label: t('admin.tabRooms'), icon: Users },
            { id: 'BACKUPS', label: t('admin.tabBackups'), icon: Database },
            { id: 'LOGS_ERRORS', label: t('admin.tabLogs'), icon: FileWarning },
          ] as const).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`tab-btn${activeTab === tab.id ? ' tab-btn--active' : ''}`}
              >
                <Icon size={12} aria-hidden="true" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Status Notification */}
        {statusBanner && (
          <div
            role={statusBanner.type === 'error' ? 'alert' : 'status'}
            style={{
              margin: '10px 18px 0',
              padding: '8px 12px',
              borderRadius: 4,
              fontFamily: 'var(--font-mono)',
              fontSize: 11,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              background:
                statusBanner.type === 'success'
                  ? 'rgba(16, 185, 129, 0.14)'
                  : statusBanner.type === 'error'
                  ? 'rgba(239, 68, 68, 0.14)'
                  : 'rgba(6, 182, 212, 0.14)',
              border: `1px solid ${
                statusBanner.type === 'success'
                  ? 'var(--green)'
                  : statusBanner.type === 'error'
                  ? 'var(--red)'
                  : 'var(--cyan)'
              }`,
              color:
                statusBanner.type === 'success'
                  ? 'var(--green-bright)'
                  : statusBanner.type === 'error'
                  ? 'var(--red-bright)'
                  : 'var(--cyan-bright)',
            }}
          >
            <span>{statusBanner.text}</span>
            <button onClick={() => setStatusBanner(null)} className="btn btn--icon" style={{ padding: 2 }}>
              <X size={12} />
            </button>
          </div>
        )}

        {/* Content Body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: 18 }}>
          {activeTab === 'OVERVIEW' && overview && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {/* Top Metric Cards */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12 }}>
                <div style={{ background: 'rgba(11,19,34,0.9)', border: '1px solid var(--border)', borderRadius: 6, padding: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                    <Server size={12} color="var(--green-bright)" /> SERVER HEALTH
                  </div>
                  <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 20, fontWeight: 700, color: srv.status === 'OPERATIONAL' ? 'var(--green-bright)' : 'var(--red-bright)', marginTop: 6 }}>
                    {srv.status}
                  </div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginTop: 4 }}>
                    Uptime: {dep.uptimeSeconds}s · RSS: {srv.memoryUsageMb.rss} MB
                  </div>
                </div>

                <div style={{ background: 'rgba(11,19,34,0.9)', border: '1px solid var(--border)', borderRadius: 6, padding: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                    <Database size={12} color="var(--cyan-bright)" /> SQLITE DATABASE
                  </div>
                  <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 20, fontWeight: 700, color: dbInfo.healthy ? 'var(--cyan-bright)' : 'var(--red-bright)', marginTop: 6 }}>
                    {dbInfo.healthy ? 'CONNECTED' : 'ERROR'} · v{dbInfo.schemaVersion}
                  </div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginTop: 4 }}>
                    Mode: {dbInfo.journalMode} · File: {dbInfo.pathBasename}
                  </div>
                </div>

                <div style={{ background: 'rgba(11,19,34,0.9)', border: '1px solid var(--border)', borderRadius: 6, padding: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                    <HardDrive size={12} color="var(--amber-bright)" /> STORAGE USAGE
                  </div>
                  <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 20, fontWeight: 700, color: 'var(--amber-bright)', marginTop: 6 }}>
                    {formatBytes(storage.dbBytes + storage.walBytes)} DB
                  </div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginTop: 4 }}>
                    Backups: {formatBytes(storage.backupBytes)} · Free: {formatBytes(storage.freeDiskBytes)}
                  </div>
                </div>

                <div style={{ background: 'rgba(11,19,34,0.9)', border: '1px solid var(--border)', borderRadius: 6, padding: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                    <CheckCircle2 size={12} color="var(--green-bright)" /> LAST BACKUP
                  </div>
                  <div style={{ fontFamily: 'var(--font-tactical)', fontSize: 16, fontWeight: 700, color: 'var(--text-bright)', marginTop: 6 }}>
                    {bakSummary?.lastSuccessfulBackup
                      ? `${bakSummary.totalBackupsOnDisk} ON DISK`
                      : 'NONE RECORDED'}
                  </div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', marginTop: 4 }}>
                    {bakSummary?.lastSuccessfulBackup
                      ? new Date(bakSummary.lastSuccessfulBackup.createdAt).toLocaleString()
                      : 'Create backup under Backup tab'}
                  </div>
                </div>
              </div>

              {/* Runtime Config & Deployment Matrix */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                <div style={{ background: 'rgba(11,19,34,0.75)', border: '1px solid var(--border)', borderRadius: 6, padding: 14 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontFamily: 'var(--font-tactical)', fontSize: 13, fontWeight: 700, color: 'var(--cyan-bright)', marginBottom: 10 }}>
                    <Settings size={14} /> DEPLOYMENT &amp; RUNTIME CONFIGURATION
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                    <div><span style={{ color: 'var(--text-muted)' }}>Version:</span> {dep.version}</div>
                    <div><span style={{ color: 'var(--text-muted)' }}>Node.js:</span> {dep.nodeVersion}</div>
                    <div><span style={{ color: 'var(--text-muted)' }}>Platform:</span> {dep.platform}/{dep.arch}</div>
                    <div><span style={{ color: 'var(--text-muted)' }}>Air-Gap Mode:</span> {dep.airGapMode ? 'ENABLED' : 'NO'}</div>
                    <div><span style={{ color: 'var(--text-muted)' }}>AI Services:</span> {dep.aiEnabled ? 'ENABLED' : 'OFF (DEFAULT)'}</div>
                    <div><span style={{ color: 'var(--text-muted)' }}>Bind Host:</span> {cfg.host}:{cfg.port}</div>
                    <div><span style={{ color: 'var(--text-muted)' }}>Token TTL:</span> {cfg.authTokenTtlHours}h</div>
                    <div><span style={{ color: 'var(--text-muted)' }}>Backup Retention:</span> {cfg.backupRetentionCount}</div>
                  </div>
                </div>

                <div style={{ background: 'rgba(11,19,34,0.75)', border: '1px solid var(--border)', borderRadius: 6, padding: 14 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontFamily: 'var(--font-tactical)', fontSize: 13, fontWeight: 700, color: 'var(--green-bright)', marginBottom: 10 }}>
                    <Database size={14} /> RECORD COUNTS &amp; MIGRATIONS
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, fontFamily: 'var(--font-mono)', fontSize: 11, marginBottom: 10 }}>
                    <div><span style={{ color: 'var(--text-muted)' }}>Users:</span> {dbInfo.counts.users}</div>
                    <div><span style={{ color: 'var(--text-muted)' }}>Scenarios:</span> {dbInfo.counts.scenarios}</div>
                    <div><span style={{ color: 'var(--text-muted)' }}>Rooms:</span> {dbInfo.counts.rooms}</div>
                    <div><span style={{ color: 'var(--text-muted)' }}>Sessions:</span> {dbInfo.counts.sessions}</div>
                    <div><span style={{ color: 'var(--text-muted)' }}>Events:</span> {dbInfo.counts.simEvents}</div>
                    <div><span style={{ color: 'var(--text-muted)' }}>Decisions:</span> {dbInfo.counts.decisions}</div>
                    <div><span style={{ color: 'var(--text-muted)' }}>AARs:</span> {dbInfo.counts.aarReports}</div>
                    <div><span style={{ color: 'var(--text-muted)' }}>WS Auth Err:</span> {srv.wsStats.rejectedAuthCount}</div>
                  </div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                    Migrations: {(dbInfo.migrations || []).map((m: any) => `v${m.version}(${m.name})`).join(' -> ')}
                  </div>
                </div>
              </div>

              {/* Phase 12: Capacity, Tick Health & Crash Recovery Telemetry */}
              <AdminCapacityTelemetryCard overview={overview} t={t} />
            </div>
          )}

          {activeTab === 'ROOMS_SESSIONS' && overview && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ display: 'flex', gap: 12, fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                <span className="badge-cyan">ACTIVE ROOMS WITH PRESENCE: {overview.presence.activeRoomsCount}</span>
                <span className="badge-green">ONLINE PARTICIPANTS: {overview.presence.onlineParticipantsCount}</span>
                <span className="badge-amber">LIVE WS CONNECTIONS: {srv.wsStats.activeConnections}</span>
              </div>

              <div>
                <h4 style={{ fontFamily: 'var(--font-tactical)', fontSize: 13, color: 'var(--cyan-bright)', marginBottom: 8 }}>
                  MULTIPLAYER ROOMS ({overview.rooms.length})
                </h4>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', textAlign: 'left' }}>
                      <th style={{ padding: '6px 8px' }}>JOIN CODE</th>
                      <th style={{ padding: '6px 8px' }}>ROOM NAME</th>
                      <th style={{ padding: '6px 8px' }}>SCENARIO</th>
                      <th style={{ padding: '6px 8px' }}>STATUS</th>
                      <th style={{ padding: '6px 8px' }}>ONLINE / MEMBERS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.rooms.map((r: any) => (
                      <tr key={r.id} style={{ borderBottom: '1px solid rgba(30,49,82,0.4)' }}>
                        <td style={{ padding: '6px 8px', color: 'var(--amber-bright)' }}>{r.joinCode}</td>
                        <td style={{ padding: '6px 8px' }}>{r.name}</td>
                        <td style={{ padding: '6px 8px', color: 'var(--text-muted)' }}>{r.scenarioTitle}</td>
                        <td style={{ padding: '6px 8px' }}>{r.status}</td>
                        <td style={{ padding: '6px 8px' }}>{r.onlineCount} online / {r.memberCount} ({r.participantLimit} max)</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div>
                <h4 style={{ fontFamily: 'var(--font-tactical)', fontSize: 13, color: 'var(--green-bright)', marginBottom: 8 }}>
                  SIMULATION SESSIONS ({overview.sessions.length})
                </h4>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', textAlign: 'left' }}>
                      <th style={{ padding: '6px 8px' }}>SESSION ID</th>
                      <th style={{ padding: '6px 8px' }}>EXERCISE NAME</th>
                      <th style={{ padding: '6px 8px' }}>STATUS</th>
                      <th style={{ padding: '6px 8px' }}>PROGRESS</th>
                      <th style={{ padding: '6px 8px' }}>WS CLIENTS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.sessions.map((s: any) => (
                      <tr key={s.id} style={{ borderBottom: '1px solid rgba(30,49,82,0.4)' }}>
                        <td style={{ padding: '6px 8px', color: 'var(--cyan-bright)' }}>{s.id}</td>
                        <td style={{ padding: '6px 8px' }}>{s.name}</td>
                        <td style={{ padding: '6px 8px' }}>{s.status}</td>
                        <td style={{ padding: '6px 8px' }}>T+{s.currentTick} / {s.maxTicks}</td>
                        <td style={{ padding: '6px 8px' }}>{s.clientCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'BACKUPS' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {/* Create Backup Bar */}
              <form
                onSubmit={handleCreateBackup}
                style={{
                  display: 'flex',
                  gap: 10,
                  alignItems: 'center',
                  background: 'rgba(11,19,34,0.85)',
                  border: '1px solid var(--border)',
                  borderRadius: 6,
                  padding: 12,
                }}
              >
                <input
                  type="text"
                  className="input"
                  style={{ flex: 1 }}
                  value={backupNotes}
                  onChange={(e) => setBackupNotes(e.target.value)}
                  placeholder="Optional operator notes (e.g. Pre-exercise baseline snapshot)..."
                />
                <button type="submit" disabled={isBusyAction} className="btn btn--execute" style={{ fontSize: 11 }}>
                  <Download size={13} />
                  CREATE VERIFIED BACKUP
                </button>
              </form>

              {/* Confirmation Prompt for Permanent Backup Delete */}
              {confirmDeleteFilename && (
                <div
                  role="alertdialog"
                  aria-modal="true"
                  aria-labelledby="confirm-del-bak-title"
                  style={{
                    background: 'rgba(239, 68, 68, 0.12)',
                    border: '1px solid var(--red)',
                    borderRadius: 6,
                    padding: 14,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div id="confirm-del-bak-title" style={{ display: 'flex', alignItems: 'center', gap: 8, fontFamily: 'var(--font-tactical)', fontSize: 13, fontWeight: 700, color: 'var(--red-bright)' }}>
                    <AlertTriangle size={16} aria-hidden="true" />
                    {t('admin.confirmDeleteTitle')}: {confirmDeleteFilename}
                  </div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-primary)' }}>
                    {t('admin.confirmDeleteWarning')}
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      onClick={() => handleDeleteBackup(confirmDeleteFilename)}
                      disabled={isBusyAction}
                      className="btn"
                      style={{ background: 'rgba(239,68,68,0.2)', borderColor: 'var(--red-bright)', color: 'var(--red-bright)', fontSize: 11 }}
                    >
                      <Trash2 size={12} aria-hidden="true" /> {t('admin.deleteBtn')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteFilename(null)}
                      className="btn btn--tactical"
                      style={{ fontSize: 11 }}
                    >
                      {t('common.cancel')}
                    </button>
                  </div>
                </div>
              )}

              {/* Confirmation Prompt for Restore */}
              {confirmRestoreTarget && (
                <div
                  role="alertdialog"
                  aria-modal="true"
                  aria-labelledby="confirm-restore-bak-title"
                  style={{
                    background: 'rgba(245, 158, 11, 0.1)',
                    border: '1px solid var(--amber)',
                    borderRadius: 6,
                    padding: 14,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div id="confirm-restore-bak-title" style={{ display: 'flex', alignItems: 'center', gap: 8, fontFamily: 'var(--font-tactical)', fontSize: 13, fontWeight: 700, color: 'var(--amber-bright)' }}>
                    <AlertTriangle size={16} aria-hidden="true" />
                    {t('admin.confirmRestoreTitle')}: {confirmRestoreTarget.filename}
                  </div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-primary)' }}>
                    {t('admin.confirmRestoreCheckbox')}
                  </div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontFamily: 'var(--font-mono)', fontSize: 11, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={confirmCheckbox}
                      onChange={(e) => setConfirmCheckbox(e.target.checked)}
                    />
                    <span>I confirm replacing the live database with {confirmRestoreTarget.filename}</span>
                  </label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      onClick={handleRestoreBackup}
                      disabled={!confirmCheckbox || isBusyAction}
                      className="btn btn--pause"
                      style={{ fontSize: 11 }}
                    >
                      <RotateCcw size={12} /> EXECUTE RESTORE
                    </button>
                    <button
                      onClick={() => {
                        setConfirmRestoreTarget(null);
                        setConfirmCheckbox(false);
                      }}
                      className="btn btn--tactical"
                      style={{ fontSize: 11 }}
                    >
                      CANCEL
                    </button>
                  </div>
                </div>
              )}

              {/* Backups Table */}
              <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', textAlign: 'left' }}>
                    <th style={{ padding: '6px 8px' }}>BACKUP FILE</th>
                    <th style={{ padding: '6px 8px' }}>CREATED</th>
                    <th style={{ padding: '6px 8px' }}>SIZE</th>
                    <th style={{ padding: '6px 8px' }}>SCHEMA</th>
                    <th style={{ padding: '6px 8px' }}>STATUS</th>
                    <th style={{ padding: '6px 8px' }}>SHA-256</th>
                    <th style={{ padding: '6px 8px', textAlign: 'right' }}>ACTIONS</th>
                  </tr>
                </thead>
                <tbody>
                  {backupsList.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)' }}>
                        No SQLite backup files found in backup repository.
                      </td>
                    </tr>
                  ) : (
                    backupsList.map((bak: any) => (
                      <tr key={bak.id} style={{ borderBottom: '1px solid rgba(30,49,82,0.4)' }}>
                        <td style={{ padding: '6px 8px', color: 'var(--cyan-bright)' }}>{bak.filename}</td>
                        <td style={{ padding: '6px 8px' }}>{formatDate(bak.createdAt)}</td>
                        <td style={{ padding: '6px 8px' }}>{formatBytes(bak.sizeBytes)}</td>
                        <td style={{ padding: '6px 8px' }}>v{bak.schemaVersion}</td>
                        <td style={{ padding: '6px 8px', color: bak.existsOnDisk ? 'var(--green-bright)' : 'var(--text-muted)' }}>{bak.status}</td>
                        <td style={{ padding: '6px 8px', color: 'var(--text-muted)' }}>{(bak.sha256 || '').slice(0, 12)}…</td>
                        <td style={{ padding: '6px 8px', textAlign: 'right', display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                          {bak.existsOnDisk && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleVerifyBackup(bak.filename)}
                                disabled={isBusyAction}
                                className="btn btn--tactical"
                                style={{ fontSize: 10, padding: '3px 8px' }}
                              >
                                {t('admin.verifyBtn')}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmRestoreTarget(bak);
                                  setConfirmCheckbox(false);
                                }}
                                disabled={isBusyAction}
                                className="btn btn--pause"
                                style={{ fontSize: 10, padding: '3px 8px' }}
                              >
                                {t('admin.restoreBtn')}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteFilename(bak.filename)}
                                disabled={isBusyAction}
                                className="btn btn--icon"
                                style={{ color: 'var(--red-bright)' }}
                                title={t('admin.deleteBtn')}
                                aria-label={`${t('admin.deleteBtn')} ${bak.filename}`}
                              >
                                <Trash2 size={12} aria-hidden="true" />
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === 'GOVERNANCE' && overview && (
            <AdminGovernancePanel
              overview={overview}
              authFetch={authFetch}
              t={t}
              onStatus={(type, text) => setStatusBanner({ type, text })}
              onRefreshOverview={loadOverview}
            />
          )}

          {activeTab === 'LOGS_ERRORS' && overview && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <h4 style={{ fontFamily: 'var(--font-tactical)', fontSize: 13, color: 'var(--amber-bright)', marginBottom: 8 }}>
                  RECENT HASH-CHAINED AUDIT TRAIL ({(overview.recentAuditLogs || []).length})
                </h4>
                <div style={{ maxHeight: 180, overflowY: 'auto', background: 'rgba(5, 10, 20, 0.85)', border: '1px solid var(--border)', borderRadius: 6, padding: 10, fontFamily: 'var(--font-mono)', fontSize: 10 }}>
                  {(overview.recentAuditLogs || []).map((aud: any) => (
                    <div key={aud.id} style={{ padding: '4px 0', borderBottom: '1px solid rgba(30,49,82,0.3)' }}>
                      <span>#{aud.seqNum}</span>{' '}
                      <span style={{ color: 'var(--text-muted)' }}>[{aud.timestamp}]</span>{' '}
                      <span style={{ color: aud.result === 'FAILURE' ? 'var(--red-bright)' : 'var(--green-bright)' }}>{aud.result}</span>{' '}
                      <span style={{ color: 'var(--cyan-bright)' }}>{aud.action}</span>{' '}
                      <span>by {aud.actorUserId} ({aud.actorRole})</span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <h4 style={{ fontFamily: 'var(--font-tactical)', fontSize: 13, color: 'var(--red-bright)', marginBottom: 8 }}>
                  RECENT SECURITY &amp; SYSTEM WARNINGS / ERRORS ({(overview.recentErrors || []).length})
                </h4>
                <div style={{ maxHeight: 220, overflowY: 'auto', background: 'rgba(5, 10, 20, 0.85)', border: '1px solid var(--border)', borderRadius: 6, padding: 10, fontFamily: 'var(--font-mono)', fontSize: 10 }}>
                  {(overview.recentErrors || []).length === 0 ? (
                    <div style={{ color: 'var(--text-muted)' }}>No recent errors or security alerts recorded.</div>
                  ) : (
                    overview.recentErrors.map((err: any, idx: number) => (
                      <div key={idx} style={{ padding: '4px 0', borderBottom: '1px solid rgba(30,49,82,0.35)' }}>
                        <span style={{ color: 'var(--text-muted)' }}>[{err.timestamp}]</span>{' '}
                        <span style={{ color: err.severity === 'ERROR' ? 'var(--red-bright)' : 'var(--amber-bright)' }}>{err.severity}</span>{' '}
                        <span style={{ color: 'var(--cyan-bright)' }}>{err.component}:{err.eventType}</span>{' '}
                        <span>{err.message}</span>{' '}
                        <span style={{ color: 'var(--text-muted)' }}>(cid={err.correlationId})</span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div>
                <h4 style={{ fontFamily: 'var(--font-tactical)', fontSize: 13, color: 'var(--cyan-bright)', marginBottom: 8 }}>
                  STRUCTURED OPERATIONAL LOG STREAM ({recentLogs.length})
                </h4>
                <div style={{ maxHeight: 220, overflowY: 'auto', background: 'rgba(5, 10, 20, 0.85)', border: '1px solid var(--border)', borderRadius: 6, padding: 10, fontFamily: 'var(--font-mono)', fontSize: 10 }}>
                  {recentLogs.map((entry: any, idx: number) => (
                    <div key={idx} style={{ padding: '4px 0', borderBottom: '1px solid rgba(30,49,82,0.3)' }}>
                      <span style={{ color: 'var(--text-muted)' }}>{entry.timestamp}</span>{' '}
                      <span style={{ color: 'var(--green-bright)' }}>{entry.severity}</span>{' '}
                      <span>[{entry.component}/{entry.eventType}]</span>{' '}
                      <span>{entry.message}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
