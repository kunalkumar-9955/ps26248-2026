import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { AdminCapacityTelemetryCard } from '../src/components/AdminOpsModal.js';
import { EN_TRANSLATIONS, HI_TRANSLATIONS } from '../src/i18n/index.js';

function lookupKey(dict: Record<string, any>, key: string): string {
  const parts = key.split('.');
  let cur: any = dict;
  for (const p of parts) {
    cur = cur?.[p];
  }
  return typeof cur === 'string' ? cur : key;
}

describe('Phase 12: Admin Capacity, Tick Health & Recovery Telemetry UI', () => {
  const sampleOverview = {
    presence: {
      activeRoomsCount: 4,
      onlineParticipantsCount: 22,
    },
    server: {
      wsStats: {
        activeConnections: 22,
        reconnectCount: 3,
        heartbeatsFailed: 1,
        duplicateEventsPrevented: 7,
        recentConnectionFailures: [
          { timestamp: '2026-12-08T14:00:00.000Z', reason: 'HEARTBEAT_TIMEOUT', sessionId: 'ses-1' },
        ],
      },
      cpuUsageMs: { user: 412, system: 88 },
      runtimeMetrics: {
        runningSessionsCount: 3,
        pausedSessionsCount: 1,
        completedSessionsCount: 5,
        totalTicksExecuted: 185,
        avgTickDurationMs: 1.42,
        maxTickDurationMs: 6.1,
        totalInMemoryEvents: 940,
        evictedCompletedSessions: 2,
      },
    },
    recovery: {
      recoveredAt: '2026-12-08T13:55:00.000Z',
      restoredSessionsCount: 4,
      interruptedSessionIds: ['ses-crash-01'],
      prunedIdempotencyRecords: 19,
    },
  };

  it('1. Translates all Phase 12 Admin capacity & recovery labels cleanly in English and Hindi', () => {
    const keys = ['admin.capacityTitle', 'admin.wsSection', 'admin.tickHealthTitle', 'admin.recoveryTitle'];
    for (const k of keys) {
      const enVal = lookupKey(EN_TRANSLATIONS, k);
      const hiVal = lookupKey(HI_TRANSLATIONS, k);
      expect(enVal).not.toBe(k);
      expect(hiVal).not.toBe(k);
      expect(hiVal.length).toBeGreaterThan(2);
    }
  });

  it('2. Renders live WebSocket stats, CPU/tick metrics, crash recovery telemetry & failure entries in EN & HI', () => {
    const enHtml = renderToStaticMarkup(
      React.createElement(AdminCapacityTelemetryCard, {
        overview: sampleOverview,
        t: (k) => lookupKey(EN_TRANSLATIONS, k),
      })
    );
    const decodeHtml = (s: string) => s.replace(/&amp;/g, '&');
    expect(decodeHtml(enHtml)).toContain(EN_TRANSLATIONS.admin.capacityTitle);
    expect(enHtml).toContain('Active Sockets: <strong>22</strong>');
    expect(enHtml).toContain('Reconnects: <strong>3</strong>');
    expect(enHtml).toContain('Dedup Prevented: <strong>7</strong>');
    expect(enHtml).toContain('1.42ms / 6.1ms');
    expect(enHtml).toContain('412ms / 88ms');
    expect(enHtml).toContain('Pruned Idem Keys: <strong>19</strong>');
    expect(enHtml).toContain('HEARTBEAT_TIMEOUT');

    const hiHtml = decodeHtml(
      renderToStaticMarkup(
        React.createElement(AdminCapacityTelemetryCard, {
          overview: sampleOverview,
          t: (k) => lookupKey(HI_TRANSLATIONS, k),
        })
      )
    );
    expect(hiHtml).toContain(HI_TRANSLATIONS.admin.capacityTitle);
    expect(hiHtml).toContain(HI_TRANSLATIONS.admin.wsSection);
    expect(hiHtml).toContain(HI_TRANSLATIONS.admin.recoveryTitle);
  });
});
