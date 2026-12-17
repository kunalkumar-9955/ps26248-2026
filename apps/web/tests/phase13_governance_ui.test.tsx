import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { AdminGovernanceSummaryView } from '../src/components/AdminGovernancePanel.js';
import { EN_TRANSLATIONS, HI_TRANSLATIONS } from '../src/i18n/index.js';

function lookupKey(dict: Record<string, any>, key: string): string {
  const parts = key.split('.');
  let cur: any = dict;
  for (const p of parts) {
    cur = cur?.[p];
  }
  return typeof cur === 'string' ? cur : key;
}

describe('Phase 13: Administrator Governance, Audit Chain Integrity & Localization UI', () => {
  const sampleOverview = {
    governance: {
      totalAuditRecords: 42,
      integrityValid: true,
      headSeqNum: 42,
      headHash: 'abcdef1234567890',
      failedAccessAttempts24h: 3,
      permissionChangesCount: 2,
      exportActivityCount: 5,
    },
    databaseIntegrity: {
      ok: true,
      integrityResult: 'ok',
      fkViolations: 0,
    },
    retention: {
      activeHoldsCount: 1,
    },
  };

  it('1. Translates all Phase 13 Admin governance & audit labels cleanly in EN and HI', () => {
    const keys = [
      'admin.tabGovernance',
      'admin.governanceTitle',
      'admin.verifyIntegrityBtn',
      'admin.exportAuditJsonBtn',
      'admin.exportAuditCsvBtn',
    ];
    for (const k of keys) {
      const enVal = lookupKey(EN_TRANSLATIONS, k);
      const hiVal = lookupKey(HI_TRANSLATIONS, k);
      expect(enVal).not.toBe(k);
      expect(hiVal).not.toBe(k);
      expect(hiVal.length).toBeGreaterThan(2);
    }
  });

  it('2. Renders persisted governance metrics, intact hash chain banner & SQLite integrity status without placeholders', () => {
    const html = renderToStaticMarkup(
      React.createElement(AdminGovernanceSummaryView, {
        overview: sampleOverview,
        integrityReport: {
          valid: true,
          totalChecked: 42,
          seqGapsDetected: 0,
          brokenLinksDetected: 0,
          modifiedRecordsDetected: 0,
          headSeqNum: 42,
          headHash: 'abcdef1234567890abcdef1234567890',
          verifiedAt: '2026-12-08T14:30:00.000Z',
          threatModelNote: 'SQLite hash chain detects modification/deletion.',
          failures: [],
        },
        policies: [
          {
            category: 'audit_logs',
            retentionDays: 2555,
            legalHold: true,
            autoPurgeEnabled: false,
            notes: 'Locked',
            updatedBy: 'SYSTEM',
            updatedAt: '2026-12-08T00:00:00.000Z',
          },
        ],
        t: (k) => lookupKey(EN_TRANSLATIONS, k),
      })
    );

    expect(html.replace(/&amp;/g, '&')).toContain(EN_TRANSLATIONS.admin.governanceTitle);
    expect(html).toContain('CHAIN INTACT');
    expect(html).toContain('HASH CHAIN VERIFIED (42 records, head #42)');
    expect(html).toContain('5 Exports');
    expect(html).toContain('Active Holds: 1');
    expect(html).toContain('VERIFIED OK');
    expect(html).toContain('FK Violations: 0');
  });

  it('3. Surfaces explicit TAMPER ALERT & violation breakdown cleanly in EN & HI when integrity fails', () => {
    const html = renderToStaticMarkup(
      React.createElement(AdminGovernanceSummaryView, {
        overview: {
          ...sampleOverview,
          governance: { ...sampleOverview.governance, integrityValid: false },
        },
        integrityReport: {
          valid: false,
          totalChecked: 41,
          seqGapsDetected: 1,
          brokenLinksDetected: 1,
          modifiedRecordsDetected: 1,
          headSeqNum: 42,
          headHash: 'badbadbadbadbadbad',
          verifiedAt: '2026-12-08T14:32:00.000Z',
          threatModelNote: 'Tampering detected',
          failures: [{ seqNum: 2, auditId: 'audit-2', issue: 'SEQ_GAP', detail: 'Deleted middle row' }],
        },
        policies: [],
        t: (k) => lookupKey(HI_TRANSLATIONS, k),
      })
    );

    expect(html).toContain(HI_TRANSLATIONS.admin.governanceTitle);
    expect(html).toContain('TAMPER ALERT');
    expect(html).toContain('INTEGRITY VIOLATION DETECTED: gaps=1, broken=1, modified=1');
  });
});
