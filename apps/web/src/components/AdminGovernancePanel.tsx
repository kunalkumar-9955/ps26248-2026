import React, { useEffect, useState, useCallback } from 'react';
import {
  ShieldCheck,
  Search,
  Download,
  Lock,
  UserPlus,
  AlertTriangle,
  CheckCircle2,
  Eye,
  Trash2,
} from 'lucide-react';
import type { AuditIntegrityReport, AuditLogEntry, RetentionPolicyRecord } from '@ps26248/schema';

export const AdminGovernanceSummaryView: React.FC<{
  overview: any;
  integrityReport: AuditIntegrityReport | null;
  policies: RetentionPolicyRecord[];
  t: (key: string) => string;
}> = ({ overview, integrityReport, policies, t }) => {
  const gov = overview?.governance;
  const dbInt = overview?.databaseIntegrity;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontFamily: 'var(--font-tactical)', fontSize: 13, fontWeight: 700, color: 'var(--cyan-bright)' }}>
        <ShieldCheck size={15} aria-hidden="true" /> {t('admin.governanceTitle')}
      </div>

      {/* Live Persisted Governance Telemetry Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, fontFamily: 'var(--font-mono)', fontSize: 11 }}>
        <div style={{ background: 'rgba(11,19,34,0.85)', border: '1px solid var(--border)', borderRadius: 6, padding: 10 }}>
          <div style={{ color: 'var(--text-muted)', fontSize: 10 }}>AUDIT LEDGER CHAIN</div>
          <div style={{ fontSize: 15, fontWeight: 700, color: gov?.integrityValid !== false ? 'var(--green-bright)' : 'var(--red-bright)', marginTop: 4 }}>
            {gov?.integrityValid !== false ? 'CHAIN INTACT' : 'TAMPER ALERT'} (#{gov?.headSeqNum ?? 0})
          </div>
          <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>
            Records: {gov?.totalAuditRecords ?? 0}
          </div>
        </div>

        <div style={{ background: 'rgba(11,19,34,0.85)', border: '1px solid var(--border)', borderRadius: 6, padding: 10 }}>
          <div style={{ color: 'var(--text-muted)', fontSize: 10 }}>FAILED ACCESS (24H)</div>
          <div style={{ fontSize: 15, fontWeight: 700, color: (gov?.failedAccessAttempts24h ?? 0) > 0 ? 'var(--amber-bright)' : 'var(--text-bright)', marginTop: 4 }}>
            {gov?.failedAccessAttempts24h ?? 0}
          </div>
          <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>
            Role/Perm Edits: {gov?.permissionChangesCount ?? 0}
          </div>
        </div>

        <div style={{ background: 'rgba(11,19,34,0.85)', border: '1px solid var(--border)', borderRadius: 6, padding: 10 }}>
          <div style={{ color: 'var(--text-muted)', fontSize: 10 }}>EXPORTS &amp; RETENTION</div>
          <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--cyan-bright)', marginTop: 4 }}>
            {gov?.exportActivityCount ?? 0} Exports
          </div>
          <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>
            Active Holds: {overview?.retention?.activeHoldsCount ?? 0}
          </div>
        </div>

        <div style={{ background: 'rgba(11,19,34,0.85)', border: '1px solid var(--border)', borderRadius: 6, padding: 10 }}>
          <div style={{ color: 'var(--text-muted)', fontSize: 10 }}>SQLITE INTEGRITY</div>
          <div style={{ fontSize: 15, fontWeight: 700, color: dbInt?.ok ? 'var(--green-bright)' : 'var(--red-bright)', marginTop: 4 }}>
            {dbInt?.ok ? 'VERIFIED OK' : 'CHECK FAILED'}
          </div>
          <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>
            FK Violations: {dbInt?.fkViolations ?? 0} · Policies: {policies.length}
          </div>
        </div>
      </div>

      {integrityReport && (
        <div
          role="status"
          style={{
            padding: 10,
            borderRadius: 6,
            border: `1px solid ${integrityReport.valid ? 'var(--green-bright)' : 'var(--red-bright)'}`,
            background: integrityReport.valid ? 'rgba(16,185,129,0.08)' : 'rgba(239,68,68,0.12)',
            fontFamily: 'var(--font-mono)',
            fontSize: 11,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: integrityReport.valid ? 'var(--green-bright)' : 'var(--red-bright)' }}>
            {integrityReport.valid ? <CheckCircle2 size={14} aria-hidden="true" /> : <AlertTriangle size={14} aria-hidden="true" />}
            {integrityReport.valid
              ? `HASH CHAIN VERIFIED (${integrityReport.totalChecked} records, head #${integrityReport.headSeqNum})`
              : `INTEGRITY VIOLATION DETECTED: gaps=${integrityReport.seqGapsDetected}, broken=${integrityReport.brokenLinksDetected}, modified=${integrityReport.modifiedRecordsDetected}`}
          </div>
          <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 4 }}>
            Head Digest: {integrityReport.headHash.slice(0, 24)}... · {integrityReport.threatModelNote}
          </div>
        </div>
      )}
    </div>
  );
};

export const AdminGovernancePanel: React.FC<{
  overview: any;
  authFetch: (url: string, init?: RequestInit) => Promise<Response>;
  t: (key: string) => string;
  onStatus: (type: 'success' | 'error', text: string) => void;
  onRefreshOverview: () => Promise<void>;
}> = ({ overview, authFetch, t, onStatus, onRefreshOverview }) => {
  const [events, setEvents] = useState<AuditLogEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  const [filterEventId, setFilterEventId] = useState('');
  const [filterActor, setFilterActor] = useState('');
  const [filterAction, setFilterAction] = useState('');
  const [filterResource, setFilterResource] = useState('');
  const [filterSession, setFilterSession] = useState('');
  const [filterResult, setFilterResult] = useState<'' | 'SUCCESS' | 'FAILURE'>('');
  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState('');

  const [selectedDetail, setSelectedDetail] = useState<{ event: AuditLogEntry; relatedEvents: AuditLogEntry[] } | null>(null);
  const [integrityReport, setIntegrityReport] = useState<AuditIntegrityReport | null>(null);
  const [policies, setPolicies] = useState<RetentionPolicyRecord[]>(overview?.retention?.policies || []);
  const [previewResult, setPreviewResult] = useState<any | null>(null);
  const [purgeConfirmPhrase, setPurgeConfirmPhrase] = useState('');

  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newRank, setNewRank] = useState('Capt');
  const [newSystemRole, setNewSystemRole] = useState<'TRAINEE' | 'INSTRUCTOR' | 'OBSERVER' | 'ADMIN'>('TRAINEE');
  const [newDefaultRole, setNewDefaultRole] = useState('HQ_COMMANDER');
  const [newPassword, setNewPassword] = useState('');

  const fetchAudit = useCallback(
    async (targetPage = 1) => {
      const params = new URLSearchParams({ page: String(targetPage), pageSize: '15' });
      if (filterEventId.trim()) params.set('eventId', filterEventId.trim());
      if (filterActor.trim()) params.set('actor', filterActor.trim());
      if (filterAction.trim()) params.set('action', filterAction.trim());
      if (filterResource.trim()) params.set('resourceId', filterResource.trim());
      if (filterSession.trim()) params.set('sessionId', filterSession.trim());
      if (filterResult) params.set('result', filterResult);
      if (filterFrom) params.set('from', filterFrom);
      if (filterTo) params.set('to', filterTo);

      const res = await authFetch(`/api/admin/audit?${params.toString()}`);
      const data = await res.json();
      if (res.ok) {
        setEvents(data.items || []);
        setTotal(data.total || 0);
        setPage(data.page || 1);
        setTotalPages(data.totalPages || 1);
      }
    },
    [authFetch, filterEventId, filterActor, filterAction, filterResource, filterSession, filterResult, filterFrom, filterTo]
  );

  useEffect(() => {
    fetchAudit(1);
    authFetch('/api/admin/retention')
      .then((r) => r.json())
      .then((d) => {
        if (d.policies) setPolicies(d.policies);
      })
      .catch(() => {});
  }, [fetchAudit, authFetch]);

  const handleVerifyIntegrity = async () => {
    const res = await authFetch('/api/admin/audit/verify');
    const data = await res.json();
    if (res.ok && data.verification) {
      setIntegrityReport(data.verification);
      onStatus(data.verification.valid ? 'success' : 'error', data.verification.valid ? 'Audit hash chain verified.' : 'Audit integrity violation detected.');
      await fetchAudit(1);
    }
  };

  const handleExportAudit = async (format: 'json' | 'csv') => {
    const res = await authFetch(`/api/admin/audit/export?format=${format}`);
    if (!res.ok) {
      onStatus('error', 'Audit export denied or rate limited.');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `DSSC_AUDIT_LEDGER.${format}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onStatus('success', `Exported verifiable audit trail (${format.toUpperCase()}).`);
    await fetchAudit(page);
  };

  const handleInspectEvent = async (id: string) => {
    const res = await authFetch(`/api/admin/audit/${encodeURIComponent(id)}`);
    if (res.ok) {
      setSelectedDetail(await res.json());
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: newUsername,
        displayName: newDisplayName,
        rank: newRank,
        systemRole: newSystemRole,
        defaultRole: newDefaultRole,
        password: newPassword,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      onStatus('error', data.error || 'User creation failed');
      return;
    }
    setNewUsername('');
    setNewDisplayName('');
    setNewPassword('');
    onStatus('success', `Created account "${data.user.username}" cleanly.`);
    await fetchAudit(1);
    await onRefreshOverview();
  };

  const handlePreviewRetention = async (category: string) => {
    const res = await authFetch('/api/admin/retention/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category }),
    });
    const data = await res.json();
    if (res.ok) setPreviewResult(data.preview);
    else onStatus('error', data.error || 'Preview failed');
  };

  const handleExecuteRetention = async () => {
    if (!previewResult) return;
    const res = await authFetch('/api/admin/retention/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: previewResult.category,
        confirmExecute: true,
        confirmationPhrase: purgeConfirmPhrase,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      onStatus('error', data.error || 'Purge blocked or rejected');
      return;
    }
    onStatus('success', `Purged ${data.purge.purgedCount} expired records under ${data.purge.category}.`);
    setPreviewResult(null);
    setPurgeConfirmPhrase('');
    await fetchAudit(1);
    await onRefreshOverview();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <AdminGovernanceSummaryView overview={overview} integrityReport={integrityReport} policies={policies} t={t} />

      {/* Action Strip */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <button type="button" onClick={handleVerifyIntegrity} className="btn btn--start" style={{ fontSize: 11 }}>
          <ShieldCheck size={13} aria-hidden="true" /> {t('admin.verifyIntegrityBtn')}
        </button>
        <button type="button" onClick={() => handleExportAudit('json')} className="btn btn--tactical" style={{ fontSize: 11 }}>
          <Download size={13} aria-hidden="true" /> {t('admin.exportAuditJsonBtn')}
        </button>
        <button type="button" onClick={() => handleExportAudit('csv')} className="btn btn--tactical" style={{ fontSize: 11 }}>
          <Download size={13} aria-hidden="true" /> {t('admin.exportAuditCsvBtn')}
        </button>
      </div>

      {/* Audit Search & Filters */}
      <div style={{ background: 'rgba(11,19,34,0.8)', border: '1px solid var(--border)', borderRadius: 6, padding: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
          <input aria-label="Search Event ID" placeholder="Event ID..." value={filterEventId} onChange={(e) => setFilterEventId(e.target.value)} className="input" style={{ width: 130, fontSize: 11 }} />
          <input aria-label="Filter Actor" placeholder="Actor ID/Role..." value={filterActor} onChange={(e) => setFilterActor(e.target.value)} className="input" style={{ width: 130, fontSize: 11 }} />
          <input aria-label="Filter Action" placeholder="Action type..." value={filterAction} onChange={(e) => setFilterAction(e.target.value)} className="input" style={{ width: 140, fontSize: 11 }} />
          <input aria-label="Filter Resource ID" placeholder="Resource ID..." value={filterResource} onChange={(e) => setFilterResource(e.target.value)} className="input" style={{ width: 120, fontSize: 11 }} />
          <input aria-label="Filter Session ID" placeholder="Session ID..." value={filterSession} onChange={(e) => setFilterSession(e.target.value)} className="input" style={{ width: 120, fontSize: 11 }} />
          <select aria-label="Filter Result" value={filterResult} onChange={(e) => setFilterResult(e.target.value as any)} className="input" style={{ width: 110, fontSize: 11 }}>
            <option value="">All Results</option>
            <option value="SUCCESS">SUCCESS</option>
            <option value="FAILURE">FAILURE</option>
          </select>
          <input type="date" aria-label="From Date" value={filterFrom} onChange={(e) => setFilterFrom(e.target.value)} className="input" style={{ width: 125, fontSize: 11 }} />
          <input type="date" aria-label="To Date" value={filterTo} onChange={(e) => setFilterTo(e.target.value)} className="input" style={{ width: 125, fontSize: 11 }} />
          <button type="button" onClick={() => fetchAudit(1)} className="btn btn--tactical" style={{ fontSize: 11 }}>
            <Search size={12} aria-hidden="true" /> Filter ({total})
          </button>
        </div>

        <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: 'var(--font-mono)', fontSize: 10 }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', textAlign: 'left' }}>
              <th style={{ padding: 5 }}>#</th>
              <th style={{ padding: 5 }}>Timestamp</th>
              <th style={{ padding: 5 }}>Actor</th>
              <th style={{ padding: 5 }}>Action</th>
              <th style={{ padding: 5 }}>Resource</th>
              <th style={{ padding: 5 }}>Result</th>
              <th style={{ padding: 5 }}>Hash</th>
              <th style={{ padding: 5 }}>Inspect</th>
            </tr>
          </thead>
          <tbody>
            {events.map((ev) => (
              <tr key={ev.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                <td style={{ padding: 5 }}>{ev.seqNum}</td>
                <td style={{ padding: 5 }}>{new Date(ev.timestamp).toLocaleString()}</td>
                <td style={{ padding: 5 }}>{ev.actorUserId} ({ev.actorRole})</td>
                <td style={{ padding: 5, color: 'var(--cyan-bright)' }}>{ev.action}</td>
                <td style={{ padding: 5 }}>{ev.resourceType}{ev.resourceId ? `:${ev.resourceId}` : ''}</td>
                <td style={{ padding: 5, color: ev.result === 'FAILURE' ? 'var(--red-bright)' : 'var(--green-bright)' }}>{ev.result}</td>
                <td style={{ padding: 5 }}>{ev.recordHash.slice(0, 10)}</td>
                <td style={{ padding: 5 }}>
                  <button type="button" onClick={() => handleInspectEvent(ev.id)} className="btn btn--tactical" style={{ fontSize: 11, padding: '2px 6px' }}>
                    <Eye size={10} aria-hidden="true" /> Detail
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, fontFamily: 'var(--font-mono)', fontSize: 10 }}>
          <span>Page {page} / {totalPages}</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" disabled={page <= 1} onClick={() => fetchAudit(page - 1)} className="btn btn--tactical" style={{ fontSize: 10 }}>Prev</button>
            <button type="button" disabled={page >= totalPages} onClick={() => fetchAudit(page + 1)} className="btn btn--tactical" style={{ fontSize: 10 }}>Next</button>
          </div>
        </div>
      </div>

      {selectedDetail && (
        <div style={{ background: 'rgba(6,11,22,0.92)', border: '1px solid var(--cyan-bright)', borderRadius: 6, padding: 12, fontFamily: 'var(--font-mono)', fontSize: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
            <strong style={{ color: 'var(--cyan-bright)' }}>EVENT #{selectedDetail.event.seqNum}: {selectedDetail.event.action} ({selectedDetail.event.id})</strong>
            <button type="button" onClick={() => setSelectedDetail(null)} className="btn btn--tactical" style={{ fontSize: 11 }}>Close</button>
          </div>
          <div>Classification: {selectedDetail.event.classification} · CorrelationId: {selectedDetail.event.correlationId}</div>
          <div>PrevHash: {selectedDetail.event.prevHash}</div>
          <div>RecordHash: {selectedDetail.event.recordHash}</div>
          <pre style={{ marginTop: 6, background: 'rgba(0,0,0,0.4)', padding: 6, overflowX: 'auto' }}>{JSON.stringify(selectedDetail.event.details, null, 2)}</pre>
          <div style={{ marginTop: 6 }}>Related Events ({selectedDetail.relatedEvents.length}): {selectedDetail.relatedEvents.slice(0, 5).map((r) => `#${r.seqNum} ${r.action}`).join(' | ') || 'None'}</div>
        </div>
      )}

      {/* User Provisioning & Retention Governance Split */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <form onSubmit={handleCreateUser} style={{ background: 'rgba(11,19,34,0.8)', border: '1px solid var(--border)', borderRadius: 6, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontFamily: 'var(--font-tactical)', fontSize: 12, color: 'var(--green-bright)' }}>
            <UserPlus size={14} aria-hidden="true" /> AUTHORIZED ACCOUNT PROVISIONING
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
            <input aria-label="New Username" required placeholder="Username" value={newUsername} onChange={(e) => setNewUsername(e.target.value)} className="input" style={{ fontSize: 11 }} />
            <input aria-label="Display Name" required placeholder="Display Name" value={newDisplayName} onChange={(e) => setNewDisplayName(e.target.value)} className="input" style={{ fontSize: 11 }} />
            <input aria-label="Rank" placeholder="Rank" value={newRank} onChange={(e) => setNewRank(e.target.value)} className="input" style={{ fontSize: 11 }} />
            <input aria-label="Password" required type="password" placeholder="Password (>=6 chars)" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="input" style={{ fontSize: 11 }} />
            <select aria-label="System Role" value={newSystemRole} onChange={(e) => setNewSystemRole(e.target.value as any)} className="input" style={{ fontSize: 11 }}>
              <option value="TRAINEE">TRAINEE</option>
              <option value="INSTRUCTOR">INSTRUCTOR</option>
              <option value="OBSERVER">OBSERVER</option>
              <option value="ADMIN">ADMIN</option>
            </select>
            <select aria-label="Default Tactical Role" value={newDefaultRole} onChange={(e) => setNewDefaultRole(e.target.value)} className="input" style={{ fontSize: 11 }}>
              <option value="HQ_COMMANDER">HQ_COMMANDER</option>
              <option value="LAND_COMMANDER">LAND_COMMANDER</option>
              <option value="AIR_CONTROLLER">AIR_CONTROLLER</option>
              <option value="MARITIME_OFFICER">MARITIME_OFFICER</option>
              <option value="CYBER_EW_SPECIALIST">CYBER_EW_SPECIALIST</option>
              <option value="WHITE_CELL_DIRECTOR">WHITE_CELL_DIRECTOR</option>
              <option value="OBSERVER">OBSERVER</option>
            </select>
          </div>
          <button type="submit" className="btn btn--start" style={{ fontSize: 11 }}>Create Authorized Account</button>
        </form>

        <div style={{ background: 'rgba(11,19,34,0.8)', border: '1px solid var(--border)', borderRadius: 6, padding: 12, fontFamily: 'var(--font-mono)', fontSize: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontFamily: 'var(--font-tactical)', fontSize: 12, color: 'var(--amber-bright)', marginBottom: 8 }}>
            <Lock size={14} aria-hidden="true" /> DATA RETENTION &amp; LEGAL HOLDS
          </div>
          {policies.map((pol) => (
            <div key={pol.category} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 0', borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
              <span>
                <strong>{pol.category}</strong> ({pol.retentionDays}d) {pol.legalHold ? '🔒 HOLD' : ''}
              </span>
              <button type="button" onClick={() => handlePreviewRetention(pol.category)} className="btn btn--tactical" style={{ fontSize: 11, padding: '2px 6px' }}>
                Preview Purge
              </button>
            </div>
          ))}
          {previewResult && (
            <div style={{ marginTop: 8, padding: 8, background: 'rgba(245,158,11,0.1)', border: '1px solid var(--amber-bright)', borderRadius: 4 }}>
              <div>Category: <strong>{previewResult.category}</strong> · Eligible: <strong>{previewResult.eligibleCount}</strong> · Held/Protected: <strong>{previewResult.blockedByHoldCount}</strong></div>
              <div style={{ color: 'var(--text-muted)', marginTop: 2 }}>{previewResult.notes}</div>
              {!previewResult.legalHoldActive && previewResult.eligibleCount > 0 && (
                <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                  <input aria-label="Confirm Retention Purge Phrase" placeholder="Type CONFIRM RETENTION PURGE" value={purgeConfirmPhrase} onChange={(e) => setPurgeConfirmPhrase(e.target.value)} className="input" style={{ flex: 1, fontSize: 10 }} />
                  <button type="button" onClick={handleExecuteRetention} className="btn btn--pause" style={{ fontSize: 10 }}>
                    <Trash2 size={11} aria-hidden="true" /> Execute Purge
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
