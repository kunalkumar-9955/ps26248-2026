/**
 * Integration tests for the PS26248 Simulation Server.
 *
 * We use an in-memory SQLite database so that:
 *  - tests run in isolation from any on-disk DB
 *  - no filesystem artefacts are created
 *  - tests are fast and repeatable
 *
 * DATABASE_PATH must be set before the first import of db.ts or session_manager.ts.
 * Vitest ESM hoisting means we do this via the vitest.config.ts `env` option, but
 * we also set it here as a belt-and-braces safeguard.
 */
process.env['DATABASE_PATH'] = ':memory:';

import { describe, it, expect, beforeAll } from 'vitest';
import { initDatabase, db } from '../src/db.js';
import { sessionManager } from '../src/session_manager.js';

describe('Simulation Server Integration', () => {
  beforeAll(() => {
    initDatabase();
    sessionManager.init();
  });

  // ── 1. Database Bootstrapping ──────────────────────────────────────────────

  it('initializes sqlite database with default users', () => {
    const users = db.prepare('SELECT * FROM users').all();
    expect((users as unknown[]).length).toBeGreaterThanOrEqual(6);
  });

  // ── 2. Session Lifecycle ───────────────────────────────────────────────────

  it('creates an active session and advances ticks', () => {
    const session = sessionManager.createSession({
      name: 'TEST SESSION DSSC',
      scenarioId: '11111111-0001-0001-0001-000000000001',
      seed: 9999,
      tickRateMs: 500,
      createdBy: 'Col. Ramanathan',
    });

    expect(session.id).toBeDefined();
    expect(session.engine.getCurrentTick()).toBe(0);

    // Single step advances to tick 1
    sessionManager.stepSession(session.id);
    expect(session.engine.getCurrentTick()).toBe(1);

    // 5 more steps → tick 6
    for (let i = 0; i < 5; i++) {
      sessionManager.stepSession(session.id);
    }
    expect(session.engine.getCurrentTick()).toBe(6);
  });

  // ── 3. Decision Recording ──────────────────────────────────────────────────

  it('records decisions and stores them in the database', () => {
    const session = sessionManager.createSession({
      name: 'DECISION TEST',
      scenarioId: '11111111-0001-0001-0001-000000000001',
      seed: 12345,
      createdBy: 'Col. Ramanathan',
    });

    const success = sessionManager.submitDecision(session.id, {
      decisionType: 'ENGAGE_HOSTILE',
      role: 'HQ_COMMANDER',
      userId: 'usr-hq-cmd',
      rationale: 'Positive identification on radar track despite intermittent jamming.',
      confidence: 0.9,
      assessedInfoQuality: 0.8,
    });

    expect(success).toBe(true);

    const recorded = db.prepare('SELECT * FROM decisions WHERE session_id = ?').all(session.id);
    expect((recorded as unknown[]).length).toBe(1);
  });

  // ── 4. Tactical Comms ──────────────────────────────────────────────────────

  it('transmits and records tactical comms messages', () => {
    const session = sessionManager.createSession({
      name: 'COMMS TEST',
      scenarioId: '11111111-0001-0001-0001-000000000001',
      seed: 54321,
      createdBy: 'Col. Ramanathan',
    });

    const result = sessionManager.sendMessage(session.id, {
      fromRole: 'HQ_COMMANDER',
      toRole: 'LAND_COMMANDER',
      content: 'ORDER: HOLD PHASE LINE ALPHA',
    });

    expect(result).toHaveProperty('dropped');
    expect(result).toHaveProperty('deliveryTick');

    const msgs = db.prepare('SELECT * FROM messages WHERE session_id = ?').all(session.id);
    expect((msgs as unknown[]).length).toBe(1);
  });

  // ── 5. Session Listing ─────────────────────────────────────────────────────

  it('lists all created sessions', () => {
    const sessions = sessionManager.listSessions();
    // At least the 3 test sessions above + possibly pre-provisioned ones
    expect(sessions.length).toBeGreaterThanOrEqual(3);
  });
});
