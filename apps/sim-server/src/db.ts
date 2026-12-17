import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import {
  createBuiltInTrainingPacks,
  createBuiltInDefaultCurriculums,
} from '@ps26248/engine';
import { hashPassword } from './auth/crypto.js';
import { logger, sanitizeLogData } from './logger.js';
import { computeAuditRecordHash } from './audit_hash.js';

const require = createRequire(import.meta.url);
const sqlite = require('node:sqlite');
const { DatabaseSync } = sqlite;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface MigrationRecord {
  version: number;
  name: string;
  appliedAt: string;
}

let _db: InstanceType<typeof DatabaseSync> | null = null;
let _dbPath: string = ':memory:';

export const LATEST_SCHEMA_VERSION = 8;

/** Return the open database instance. Throws if initDatabase() hasn't been called yet. */
export function getDb() {
  if (!_db) throw new Error('[PS26248] Database not initialised – call initDatabase() first.');
  return _db;
}

export function getRawDatabase() {
  return getDb();
}

export function getSqliteModule() {
  return sqlite;
}

export function getDatabasePath(): string {
  return _dbPath;
}

export function isDatabaseHealthy(): boolean {
  if (!_db) return false;
  try {
    const row = _db.prepare('SELECT 1 as ok').get() as { ok: number } | undefined;
    return row?.ok === 1;
  } catch {
    return false;
  }
}

export function getSchemaVersion(): number {
  if (!_db) return 0;
  try {
    const row = _db.prepare('SELECT MAX(version) as v FROM schema_migrations').get() as { v: number | null } | undefined;
    return row?.v ?? 0;
  } catch {
    return 0;
  }
}

export function getAppliedMigrations(): MigrationRecord[] {
  if (!_db) return [];
  try {
    const rows = _db.prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC').all() as Array<{
      version: number;
      name: string;
      applied_at: string;
    }>;
    return rows.map((r) => ({ version: r.version, name: r.name, appliedAt: r.applied_at }));
  } catch {
    return [];
  }
}

/** Convenience re-export for code that previously used `import { db } from './db.js'` */
export const db = new Proxy({} as InstanceType<typeof DatabaseSync>, {
  get(_target, prop) {
    const real = getDb() as any;
    const val = real[prop as string];
    return typeof val === 'function' ? val.bind(real) : val;
  },
});

function resolveDbPath(overridePath?: string): string {
  const rawPath = overridePath ?? process.env.DATABASE_PATH;
  if (rawPath === ':memory:') {
    return ':memory:';
  }
  if (rawPath) {
    const resolved = path.resolve(rawPath);
    const parent = path.dirname(resolved);
    if (!fs.existsSync(parent)) {
      fs.mkdirSync(parent, { recursive: true });
    }
    return resolved;
  }
  const dataDir = path.resolve(__dirname, '../data');
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  return path.join(dataDir, 'sim_trainer.db');
}

function safeAddColumn(database: InstanceType<typeof DatabaseSync>, sql: string): void {
  try {
    database.exec(sql);
  } catch {
    // Column already exists
  }
}

export function runMigrations(database: InstanceType<typeof DatabaseSync>): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedSet = new Set<number>(
    (database.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>).map((r) => r.version)
  );

  // ── Migration v1: Baseline Relational Schema ──────────────────────────────
  if (!appliedSet.has(1)) {
    database.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        display_name TEXT NOT NULL,
        rank TEXT NOT NULL,
        default_role TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        scenario_id TEXT NOT NULL,
        scenario_title TEXT NOT NULL,
        status TEXT NOT NULL,
        seed INTEGER NOT NULL,
        current_tick INTEGER NOT NULL DEFAULT 0,
        max_ticks INTEGER NOT NULL,
        tick_rate_ms INTEGER NOT NULL DEFAULT 1000,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        started_at TEXT,
        ended_at TEXT
      );

      CREATE TABLE IF NOT EXISTS session_participants (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL,
        joined_at TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        from_role TEXT NOT NULL,
        to_role TEXT NOT NULL,
        content TEXT NOT NULL,
        sent_at_tick INTEGER NOT NULL,
        delivered_at_tick INTEGER,
        domain TEXT NOT NULL,
        classification TEXT NOT NULL,
        status TEXT NOT NULL,
        garbled_content TEXT,
        loss_reason TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS decisions (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL,
        tick INTEGER NOT NULL,
        decision_type TEXT NOT NULL,
        target_id TEXT,
        parameters_json TEXT NOT NULL,
        rationale TEXT NOT NULL,
        confidence REAL NOT NULL,
        information_quality REAL NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS diagnoses (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL,
        tick INTEGER NOT NULL,
        suspected_cause TEXT NOT NULL,
        affected_systems_json TEXT NOT NULL,
        evidence_text TEXT NOT NULL,
        remediation_attempted TEXT NOT NULL,
        is_correct INTEGER NOT NULL,
        feedback_text TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS probe_responses (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        probe_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL,
        tick INTEGER NOT NULL,
        question TEXT NOT NULL,
        level INTEGER NOT NULL,
        response_text TEXT NOT NULL,
        response_time_ms INTEGER NOT NULL,
        ground_truth_answer TEXT NOT NULL,
        score REAL NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS aar_reports (
        id TEXT PRIMARY KEY,
        session_id TEXT UNIQUE NOT NULL,
        scenario_title TEXT NOT NULL,
        process_score REAL NOT NULL,
        outcome_score REAL NOT NULL,
        team_sa_score REAL NOT NULL,
        total_divergence_area REAL NOT NULL,
        report_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS sim_events (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        tick INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        real_timestamp TEXT NOT NULL,
        actor_id TEXT,
        target_id TEXT,
        payload_json TEXT NOT NULL,
        is_replay INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_sim_events_session_tick ON sim_events(session_id, tick);

      CREATE TABLE IF NOT EXISTS session_snapshots (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        tick INTEGER NOT NULL,
        seed TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_snapshots_session_tick ON session_snapshots(session_id, tick);

      CREATE TABLE IF NOT EXISTS injects (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        trigger_tick INTEGER NOT NULL,
        type TEXT NOT NULL,
        parameters_json TEXT NOT NULL,
        description TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_injects_session_tick ON injects(session_id, trigger_tick);

      CREATE TABLE IF NOT EXISTS auth_tokens (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        revoked INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_auth_tokens_user ON auth_tokens(user_id);

      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        join_code TEXT UNIQUE NOT NULL,
        creator_id TEXT NOT NULL,
        scenario_id TEXT NOT NULL,
        session_id TEXT,
        status TEXT NOT NULL DEFAULT 'LOBBY',
        participant_limit INTEGER NOT NULL DEFAULT 8,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE SET NULL,
        FOREIGN KEY (creator_id) REFERENCES users(id)
      );

      CREATE INDEX IF NOT EXISTS idx_rooms_join_code ON rooms(join_code);
      CREATE INDEX IF NOT EXISTS idx_rooms_creator ON rooms(creator_id);

      CREATE TABLE IF NOT EXISTS room_members (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        assigned_role TEXT NOT NULL,
        is_ready INTEGER NOT NULL DEFAULT 0,
        joined_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(room_id, user_id),
        FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_room_members_room ON room_members(room_id);
      CREATE INDEX IF NOT EXISTS idx_room_members_user ON room_members(user_id);

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        action TEXT NOT NULL,
        target_type TEXT,
        target_id TEXT,
        details_json TEXT,
        ip_address TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id)
      );

      CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at);

      CREATE TABLE IF NOT EXISTS custom_scenarios (
        id TEXT PRIMARY KEY,
        version INTEGER NOT NULL DEFAULT 1,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        commanders_intent TEXT NOT NULL,
        difficulty_preset TEXT NOT NULL,
        map_json TEXT NOT NULL,
        entities_json TEXT NOT NULL,
        comm_nodes_json TEXT NOT NULL,
        comm_links_json TEXT NOT NULL,
        objectives_json TEXT NOT NULL,
        injects_json TEXT NOT NULL,
        probe_schedule_json TEXT NOT NULL,
        scoring_rubric_json TEXT NOT NULL,
        degradation_profile_json TEXT NOT NULL,
        max_duration_ticks INTEGER NOT NULL DEFAULT 600,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        is_published INTEGER NOT NULL DEFAULT 0,
        is_archived INTEGER NOT NULL DEFAULT 0,
        validation_status TEXT NOT NULL DEFAULT 'VALID',
        tags_json TEXT NOT NULL DEFAULT '[]',
        FOREIGN KEY (created_by) REFERENCES users(id)
      );

      CREATE INDEX IF NOT EXISTS idx_custom_scenarios_created_by ON custom_scenarios(created_by);
      CREATE INDEX IF NOT EXISTS idx_custom_scenarios_archived ON custom_scenarios(is_archived);

      CREATE TABLE IF NOT EXISTS scenario_versions (
        id TEXT PRIMARY KEY,
        scenario_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        scenario_json TEXT NOT NULL,
        published_by TEXT NOT NULL,
        published_at TEXT NOT NULL,
        change_notes TEXT,
        FOREIGN KEY (scenario_id) REFERENCES custom_scenarios(id) ON DELETE CASCADE,
        FOREIGN KEY (published_by) REFERENCES users(id)
      );

      CREATE INDEX IF NOT EXISTS idx_scenario_versions ON scenario_versions(scenario_id, version);

      CREATE TABLE IF NOT EXISTS instructor_annotations (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        author_id TEXT NOT NULL,
        author_name TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT,
        tick INTEGER,
        content TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        recommendation TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE,
        FOREIGN KEY (author_id) REFERENCES users(id)
      );

      CREATE INDEX IF NOT EXISTS idx_annotations_session ON instructor_annotations(session_id);
      CREATE INDEX IF NOT EXISTS idx_annotations_target ON instructor_annotations(target_type, target_id);
    `);

    safeAddColumn(database, 'ALTER TABLE users ADD COLUMN password_hash TEXT;');
    safeAddColumn(database, 'ALTER TABLE users ADD COLUMN salt TEXT;');
    safeAddColumn(database, "ALTER TABLE users ADD COLUMN system_role TEXT NOT NULL DEFAULT 'TRAINEE';");

    database.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      1,
      'baseline_schema',
      new Date().toISOString()
    );
  }

  // ── Migration v2: Security Hardening, Scenario Snapshots, PACE & Backup History ──
  if (!appliedSet.has(2)) {
    safeAddColumn(database, 'ALTER TABLE users ADD COLUMN password_hash TEXT;');
    safeAddColumn(database, 'ALTER TABLE users ADD COLUMN salt TEXT;');
    safeAddColumn(database, "ALTER TABLE users ADD COLUMN system_role TEXT NOT NULL DEFAULT 'TRAINEE';");
    safeAddColumn(database, 'ALTER TABLE sessions ADD COLUMN scenario_version INTEGER NOT NULL DEFAULT 1;');
    safeAddColumn(database, 'ALTER TABLE sessions ADD COLUMN scenario_snapshot_json TEXT;');
    safeAddColumn(database, "ALTER TABLE messages ADD COLUMN pace_tier TEXT NOT NULL DEFAULT 'PRIMARY';");

    database.exec(`
      CREATE TABLE IF NOT EXISTS backup_history (
        id TEXT PRIMARY KEY,
        filename TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        status TEXT NOT NULL,
        schema_version INTEGER NOT NULL,
        created_by TEXT,
        notes TEXT,
        created_at TEXT NOT NULL
      );
    `);

    // Revoke any legacy unhashed plaintext tokens from pre-Phase-8 databases
    database.exec('DELETE FROM auth_tokens;');

    database.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      2,
      'security_hardening_and_backup_history',
      new Date().toISOString()
    );
  }

  // ── Migration v3: Query Performance Compound Indices ──────────────────────
  if (!appliedSet.has(3)) {
    database.exec(`
      CREATE INDEX IF NOT EXISTS idx_messages_session_tick ON messages(session_id, sent_at_tick);
      CREATE INDEX IF NOT EXISTS idx_messages_session_status_deliv ON messages(session_id, status, delivered_at_tick);
      CREATE INDEX IF NOT EXISTS idx_decisions_session_tick ON decisions(session_id, tick);
      CREATE INDEX IF NOT EXISTS idx_decisions_session_role ON decisions(session_id, role);
      CREATE INDEX IF NOT EXISTS idx_diagnoses_session_tick ON diagnoses(session_id, tick);
      CREATE INDEX IF NOT EXISTS idx_probes_session_user ON probe_responses(session_id, user_id, probe_id);
      CREATE INDEX IF NOT EXISTS idx_auth_tokens_expires ON auth_tokens(expires_at, revoked);
    `);

    database.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      3,
      'performance_compound_indices',
      new Date().toISOString()
    );
  }

  // ── Migration v4: Training Scenario Packs, Curriculum Builder & Evaluation History ──
  if (!appliedSet.has(4)) {
    safeAddColumn(database, 'ALTER TABLE rooms ADD COLUMN curriculum_id TEXT;');
    safeAddColumn(database, 'ALTER TABLE rooms ADD COLUMN curriculum_version INTEGER;');
    safeAddColumn(database, 'ALTER TABLE rooms ADD COLUMN exercise_id TEXT;');
    safeAddColumn(database, 'ALTER TABLE sessions ADD COLUMN curriculum_id TEXT;');
    safeAddColumn(database, 'ALTER TABLE sessions ADD COLUMN curriculum_version INTEGER;');
    safeAddColumn(database, 'ALTER TABLE sessions ADD COLUMN exercise_id TEXT;');

    database.exec(`
      CREATE TABLE IF NOT EXISTS training_exercises (
        id TEXT PRIMARY KEY,
        pack_code TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        domain TEXT NOT NULL,
        difficulty_preset TEXT NOT NULL,
        expected_duration_minutes INTEGER NOT NULL,
        scenario_id TEXT NOT NULL,
        scenario_version INTEGER NOT NULL DEFAULT 1,
        intended_roles_json TEXT NOT NULL,
        prerequisites_json TEXT NOT NULL,
        initial_situation TEXT NOT NULL,
        role_briefings_json TEXT NOT NULL,
        communication_conditions TEXT NOT NULL,
        timed_injects_summary_json TEXT NOT NULL,
        decision_opportunities_json TEXT NOT NULL,
        learning_objectives_json TEXT NOT NULL,
        evaluation_criteria_json TEXT NOT NULL,
        expected_learning_outcomes_json TEXT NOT NULL,
        instructor_guidance TEXT NOT NULL,
        debriefing_questions_json TEXT NOT NULL,
        reflection_questions_json TEXT NOT NULL,
        is_built_in_pack INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_training_exercises_scenario ON training_exercises(scenario_id);
      CREATE INDEX IF NOT EXISTS idx_training_exercises_domain ON training_exercises(domain);

      CREATE TABLE IF NOT EXISTS curriculums (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        domain TEXT NOT NULL,
        difficulty_preset TEXT NOT NULL,
        expected_duration_minutes INTEGER NOT NULL,
        intended_roles_json TEXT NOT NULL,
        prerequisites_json TEXT NOT NULL,
        learning_objectives_json TEXT NOT NULL,
        pre_exercise_instructions TEXT NOT NULL,
        post_assessment_questions_json TEXT NOT NULL,
        exercises_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'DRAFT',
        current_version INTEGER NOT NULL DEFAULT 1,
        published_version INTEGER,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_curriculums_status ON curriculums(status);

      CREATE TABLE IF NOT EXISTS curriculum_versions (
        id TEXT PRIMARY KEY,
        curriculum_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        snapshot_json TEXT NOT NULL,
        published_by TEXT NOT NULL,
        published_at TEXT NOT NULL,
        change_notes TEXT,
        FOREIGN KEY (curriculum_id) REFERENCES curriculums(id) ON DELETE CASCADE,
        UNIQUE(curriculum_id, version)
      );

      CREATE INDEX IF NOT EXISTS idx_curriculum_ver_curr ON curriculum_versions(curriculum_id, version);

      CREATE TABLE IF NOT EXISTS training_attempts (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL,
        curriculum_id TEXT,
        curriculum_version INTEGER,
        exercise_id TEXT,
        scenario_id TEXT NOT NULL,
        scenario_version INTEGER NOT NULL DEFAULT 1,
        scenario_config_hash TEXT NOT NULL,
        aar_report_id TEXT,
        attempt_number INTEGER NOT NULL DEFAULT 1,
        overall_score REAL,
        objectives_met_count INTEGER NOT NULL DEFAULT 0,
        objectives_total_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'COMPLETED',
        instructor_review_json TEXT,
        participant_reflections_json TEXT NOT NULL DEFAULT '{}',
        completed_at TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE,
        UNIQUE(session_id, user_id)
      );

      CREATE INDEX IF NOT EXISTS idx_attempts_user ON training_attempts(user_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_attempts_session ON training_attempts(session_id);
      CREATE INDEX IF NOT EXISTS idx_attempts_curriculum ON training_attempts(curriculum_id, curriculum_version);

      CREATE TABLE IF NOT EXISTS objective_evaluations (
        id TEXT PRIMARY KEY,
        attempt_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL,
        objective_id TEXT NOT NULL,
        objective_code TEXT NOT NULL,
        objective_title TEXT NOT NULL,
        category TEXT NOT NULL,
        status TEXT NOT NULL,
        score_pct REAL,
        measured_value TEXT NOT NULL,
        threshold_value TEXT NOT NULL,
        evidence_json TEXT NOT NULL,
        feedback_text TEXT NOT NULL,
        evaluated_at TEXT NOT NULL,
        FOREIGN KEY (attempt_id) REFERENCES training_attempts(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_obj_eval_attempt ON objective_evaluations(attempt_id);
      CREATE INDEX IF NOT EXISTS idx_obj_eval_user ON objective_evaluations(user_id, objective_id);
    `);

    database.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      4,
      'training_packs_curriculum_and_history',
      new Date().toISOString()
    );
  }

  // ── Migration v5: User Preferred Language & Multilingual Training Content ──
  if (!appliedSet.has(5)) {
    safeAddColumn(database, "ALTER TABLE users ADD COLUMN preferred_lang TEXT NOT NULL DEFAULT 'en';");
    safeAddColumn(database, "ALTER TABLE training_exercises ADD COLUMN translations_json TEXT NOT NULL DEFAULT '{}';");
    safeAddColumn(database, "ALTER TABLE curriculums ADD COLUMN translations_json TEXT NOT NULL DEFAULT '{}';");

    database.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      5,
      'user_language_and_multilingual_content',
      new Date().toISOString()
    );
  }

  // ── Migration v6: Adaptive Simulation Intelligence, Policies, Inject Recommendations & History ──
  if (!appliedSet.has(6)) {
    database.exec(`
      CREATE TABLE IF NOT EXISTS adaptation_policy_versions (
        id TEXT PRIMARY KEY,
        version TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        mode TEXT NOT NULL,
        description TEXT NOT NULL,
        config_json TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS session_adaptive_configs (
        session_id TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 0,
        policy_mode TEXT NOT NULL DEFAULT 'STANDARD',
        policy_version TEXT NOT NULL DEFAULT '2026.11-DSSC-RULE-v1',
        baseline_level TEXT NOT NULL DEFAULT 'INTERMEDIATE',
        current_level TEXT NOT NULL DEFAULT 'INTERMEDIATE',
        min_difficulty TEXT NOT NULL DEFAULT 'BEGINNER',
        max_difficulty TEXT NOT NULL DEFAULT 'EXPERT',
        frozen INTEGER NOT NULL DEFAULT 0,
        custom_params_json TEXT NOT NULL DEFAULT '{}',
        thresholds_json TEXT NOT NULL DEFAULT '{}',
        baseline_profile_json TEXT NOT NULL DEFAULT '{}',
        last_evaluated_tick INTEGER NOT NULL DEFAULT 0,
        updated_by TEXT,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS adaptation_events (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        tick INTEGER NOT NULL,
        timestamp TEXT NOT NULL,
        policy_version TEXT NOT NULL,
        policy_mode TEXT NOT NULL,
        action_type TEXT NOT NULL,
        previous_level TEXT NOT NULL,
        proposed_level TEXT NOT NULL,
        applied_level TEXT NOT NULL,
        approval_status TEXT NOT NULL,
        reason TEXT NOT NULL,
        expected_benefit TEXT NOT NULL,
        triggering_evidence_json TEXT NOT NULL,
        metrics_json TEXT NOT NULL,
        affected_params_json TEXT NOT NULL,
        actor_user_id TEXT,
        reviewed_by TEXT,
        reviewed_at TEXT,
        review_notes TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_adapt_events_session_tick ON adaptation_events(session_id, tick);
      CREATE INDEX IF NOT EXISTS idx_adapt_events_status ON adaptation_events(session_id, approval_status);

      CREATE TABLE IF NOT EXISTS adaptive_inject_recommendations (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        tick_recommended INTEGER NOT NULL,
        inject_type TEXT NOT NULL,
        target_link_id TEXT,
        target_entity_id TEXT,
        parameters_json TEXT NOT NULL,
        label TEXT NOT NULL,
        description TEXT NOT NULL,
        reason TEXT NOT NULL,
        linked_objectives_json TEXT NOT NULL,
        validation_checks_json TEXT NOT NULL,
        approval_status TEXT NOT NULL DEFAULT 'PENDING',
        reviewed_by TEXT,
        reviewed_at TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_adapt_rec_session ON adaptive_inject_recommendations(session_id, approval_status);
    `);

    const now = new Date().toISOString();
    const insPol = database.prepare(`
      INSERT OR IGNORE INTO adaptation_policy_versions (id, version, name, mode, description, config_json, is_active, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, 'usr-white-cell', ?)
    `);
    insPol.run(
      'pol-dssc-supportive-v1',
      '2026.11-DSSC-SUPPORTIVE-v1',
      'DSSC Supportive Scaffolding Policy v1',
      'SUPPORTIVE',
      'Steps down degradation friction by one difficulty tier when >= 2 corroborating struggle indicators persist.',
      JSON.stringify({ struggleMinSignals: 2, evaluationCooldownTicks: 15, minEvidenceEventsBeforeAdapt: 2 }),
      now
    );
    insPol.run(
      'pol-dssc-standard-v1',
      '2026.11-DSSC-RULE-v1',
      'DSSC Standard Conservative Baseline Policy v1',
      'STANDARD',
      'Maintains instructor-configured baseline difficulty without automatic transitions while continuously logging metrics.',
      JSON.stringify({ struggleMinSignals: 2, competenceMinSignals: 3, evaluationCooldownTicks: 15 }),
      now
    );
    insPol.run(
      'pol-dssc-challenge-v1',
      '2026.11-DSSC-CHALLENGE-v1',
      'DSSC Progressive Challenge Policy v1',
      'CHALLENGE',
      'Proposes one-step difficulty escalation when >= 3 independent competence metrics exceed target thresholds safely.',
      JSON.stringify({ competenceMinSignals: 3, evaluationCooldownTicks: 15, minEvidenceEventsBeforeAdapt: 2 }),
      now
    );

    database.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      6,
      'adaptive_simulation_engine',
      new Date().toISOString()
    );
  }

  // ── Migration v7: Event Idempotency Records & High-Availability Recovery Support ──
  if (!appliedSet.has(7)) {
    database.exec(`
      CREATE TABLE IF NOT EXISTS idempotency_records (
        session_id TEXT NOT NULL,
        endpoint TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        actor_user_id TEXT NOT NULL,
        response_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (session_id, endpoint, idempotency_key)
      );

      CREATE INDEX IF NOT EXISTS idx_idemp_created_at ON idempotency_records(created_at);
    `);

    database.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      7,
      'idempotency_and_ha_recovery',
      new Date().toISOString()
    );
  }

  // ── Migration v8: Tamper-Evident Audit Chain, Governance Policies, Holds & AAR Provenance ──
  if (!appliedSet.has(8)) {
    const existingUserCols = new Set(
      (database.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map((c) => c.name)
    );
    if (!existingUserCols.has('is_active')) {
      database.exec('ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1;');
    }
    if (!existingUserCols.has('updated_at')) {
      database.exec('ALTER TABLE users ADD COLUMN updated_at TEXT;');
    }

    database.exec('PRAGMA foreign_keys = OFF;');
    database.exec('BEGIN IMMEDIATE;');
    try {
      database.exec(`
        CREATE TABLE IF NOT EXISTS audit_logs_v8 (
          id TEXT PRIMARY KEY,
          seq_num INTEGER UNIQUE NOT NULL,
          user_id TEXT NOT NULL,
          actor_role TEXT NOT NULL DEFAULT 'SYSTEM',
          action TEXT NOT NULL,
          target_type TEXT,
          target_id TEXT,
          resource_type TEXT,
          resource_id TEXT,
          session_id TEXT,
          room_id TEXT,
          result TEXT NOT NULL DEFAULT 'SUCCESS',
          correlation_id TEXT NOT NULL,
          classification TEXT NOT NULL DEFAULT 'RESTRICTED',
          details_json TEXT NOT NULL DEFAULT '{}',
          ip_address TEXT,
          created_at TEXT NOT NULL,
          prev_hash TEXT NOT NULL,
          record_hash TEXT NOT NULL
        );
      `);

      const legacyRows = database
        .prepare(
          'SELECT id, user_id, action, target_type, target_id, details_json, ip_address, created_at FROM audit_logs ORDER BY created_at ASC, rowid ASC'
        )
        .all() as Array<{
        id: string;
        user_id: string;
        action: string;
        target_type: string | null;
        target_id: string | null;
        details_json: string | null;
        ip_address: string | null;
        created_at: string;
      }>;

      const userRoleLookup = new Map<string, string>();
      for (const u of database.prepare('SELECT id, system_role FROM users').all() as Array<{ id: string; system_role: string }>) {
        userRoleLookup.set(u.id, u.system_role || 'TRAINEE');
      }

      const insV8 = database.prepare(`
        INSERT INTO audit_logs_v8 (
          id, seq_num, user_id, actor_role, action, target_type, target_id,
          resource_type, resource_id, session_id, room_id, result, correlation_id,
          classification, details_json, ip_address, created_at, prev_hash, record_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      let prevHash = 'GENESIS';
      let seq = 0;
      for (const row of legacyRows) {
        seq++;
        const actorRole = userRoleLookup.get(row.user_id) || 'SYSTEM';
        const resType = row.target_type || 'LEGACY';
        const resId = row.target_id || null;
        let sanitizedObj: unknown = {};
        try {
          sanitizedObj = row.details_json ? sanitizeLogData(JSON.parse(row.details_json)) : {};
        } catch {
          sanitizedObj = {};
        }
        const detailsJson = JSON.stringify(sanitizedObj ?? {});
        const corrId = `legacy-${row.id}`;
        const classification = 'RESTRICTED';
        const result = row.action.includes('FAIL') || row.action.includes('DENIED') ? 'FAILURE' : 'SUCCESS';
        const recordHash = computeAuditRecordHash({
          id: row.id,
          seqNum: seq,
          timestamp: row.created_at,
          actorUserId: row.user_id,
          actorRole,
          action: row.action,
          resourceType: resType,
          resourceId: resId,
          sessionId: resType === 'SESSION' ? resId : null,
          roomId: resType === 'ROOM' ? resId : null,
          result,
          correlationId: corrId,
          classification,
          detailsJson,
          prevHash,
        });

        insV8.run(
          row.id,
          seq,
          row.user_id,
          actorRole,
          row.action,
          resType,
          resId,
          resType,
          resId,
          resType === 'SESSION' ? resId : null,
          resType === 'ROOM' ? resId : null,
          result,
          corrId,
          classification,
          detailsJson,
          row.ip_address || null,
          row.created_at,
          prevHash,
          recordHash
        );
        prevHash = recordHash;
      }

      database.exec('DROP TABLE audit_logs;');
      database.exec('ALTER TABLE audit_logs_v8 RENAME TO audit_logs;');
      database.exec(`
        CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id);
        CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_audit_logs_seq ON audit_logs(seq_num);
        CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);
        CREATE INDEX IF NOT EXISTS idx_audit_logs_result ON audit_logs(result);
        CREATE INDEX IF NOT EXISTS idx_audit_logs_session ON audit_logs(session_id);
        CREATE INDEX IF NOT EXISTS idx_audit_logs_resource ON audit_logs(resource_type, resource_id);

        CREATE TABLE IF NOT EXISTS retention_policies (
          category TEXT PRIMARY KEY,
          retention_days INTEGER NOT NULL,
          legal_hold INTEGER NOT NULL DEFAULT 0,
          auto_purge_enabled INTEGER NOT NULL DEFAULT 0,
          notes TEXT,
          updated_by TEXT,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS retention_holds (
          id TEXT PRIMARY KEY,
          resource_type TEXT NOT NULL,
          resource_id TEXT NOT NULL,
          reason TEXT NOT NULL,
          created_by TEXT NOT NULL,
          created_at TEXT NOT NULL,
          released_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_retention_holds_target ON retention_holds(resource_type, resource_id);

        CREATE TABLE IF NOT EXISTS aar_provenance (
          session_id TEXT PRIMARY KEY,
          aar_id TEXT NOT NULL,
          calculation_version TEXT NOT NULL,
          scenario_id TEXT NOT NULL,
          scenario_version INTEGER NOT NULL,
          curriculum_id TEXT,
          curriculum_version INTEGER,
          adaptation_policy_version TEXT,
          source_event_range TEXT NOT NULL,
          provenance_json TEXT NOT NULL,
          digest_sha256 TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `);

      const policyNow = new Date().toISOString();
      const seedPolicy = database.prepare(`
        INSERT OR IGNORE INTO retention_policies (
          category, retention_days, legal_hold, auto_purge_enabled, notes, updated_by, updated_at
        ) VALUES (?, ?, ?, 0, ?, 'SYSTEM_MIGRATION_V8', ?)
      `);
      const defaults: Array<[string, number, number, string, string]> = [
        ['audit_logs', 2555, 1, 'Mandatory 7-year institutional audit trail retention; protected by legal hold lock by default.', policyNow],
        ['completed_sessions', 365, 0, 'Completed exercise runs; requires explicit ADMIN confirmation preview before purge.', policyNow],
        ['sim_events', 180, 0, 'Historical simulation event streams tied to completed sessions; never deleted for active/held exercises.', policyNow],
        ['session_snapshots', 180, 0, 'Replay snapshots linked cleanly to completed sessions.', policyNow],
        ['aar_reports', 1095, 0, 'Institutional AAR dossiers (3-year baseline retention).', policyNow],
        ['backups', 90, 0, 'SQLite backup snapshots governed by configurable retention rules.', policyNow],
        ['inactive_users', 365, 0, 'Deactivated accounts; never hard-deleted while referenced by audit history or AARs.', policyNow],
      ];
      for (const [cat, days, hold, notes, ts] of defaults) {
        seedPolicy.run(cat, days, hold, notes, ts);
      }

      database.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        8,
        'governance_audit_provenance_retention',
        new Date().toISOString()
      );
      database.exec('COMMIT;');
    } catch (err) {
      try {
        database.exec('ROLLBACK;');
      } catch {}
      throw err;
    } finally {
      database.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // Idempotent additive resilience/EMCON/message lifecycle columns preserving Schema v8 compatibility
  safeAddColumn(database, 'ALTER TABLE messages ADD COLUMN expires_at_tick INTEGER;');
  safeAddColumn(database, 'ALTER TABLE messages ADD COLUMN acknowledged_at TEXT;');
  safeAddColumn(database, 'ALTER TABLE messages ADD COLUMN acknowledged_by TEXT;');
  safeAddColumn(database, "ALTER TABLE sessions ADD COLUMN emcon_mode TEXT NOT NULL DEFAULT 'ACTIVE';");
}

let cachedSeedPacks: ReturnType<typeof createBuiltInTrainingPacks> | null = null;
let cachedDefaultCurriculums: ReturnType<typeof createBuiltInDefaultCurriculums> | null = null;

function seedTrainingContent(database: InstanceType<typeof DatabaseSync>): void {
  if (!cachedSeedPacks) {
    cachedSeedPacks = createBuiltInTrainingPacks();
  }
  if (!cachedDefaultCurriculums) {
    cachedDefaultCurriculums = createBuiltInDefaultCurriculums();
  }

  const insertScenario = database.prepare(`
    INSERT OR IGNORE INTO custom_scenarios (
      id, version, name, description, commanders_intent, difficulty_preset,
      map_json, entities_json, comm_nodes_json, comm_links_json, objectives_json,
      injects_json, probe_schedule_json, scoring_rubric_json, degradation_profile_json,
      max_duration_ticks, created_by, created_at, updated_at, is_published, is_archived,
      validation_status, tags_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 'VALID', ?)
  `);

  const insertScenarioVersion = database.prepare(`
    INSERT OR IGNORE INTO scenario_versions (id, scenario_id, version, scenario_json, published_by, published_at, change_notes)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const insertExercise = database.prepare(`
    INSERT INTO training_exercises (
      id, pack_code, title, description, domain, difficulty_preset, expected_duration_minutes,
      scenario_id, scenario_version, intended_roles_json, prerequisites_json, initial_situation,
      role_briefings_json, communication_conditions, timed_injects_summary_json,
      decision_opportunities_json, learning_objectives_json, evaluation_criteria_json,
      expected_learning_outcomes_json, instructor_guidance, debriefing_questions_json,
      reflection_questions_json, translations_json, is_built_in_pack, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      translations_json = CASE
        WHEN training_exercises.is_built_in_pack = 1 THEN excluded.translations_json
        ELSE training_exercises.translations_json
      END
  `);

  const insertCurriculum = database.prepare(`
    INSERT INTO curriculums (
      id, title, description, domain, difficulty_preset, expected_duration_minutes,
      intended_roles_json, prerequisites_json, learning_objectives_json, pre_exercise_instructions,
      post_assessment_questions_json, exercises_json, translations_json, status, current_version, published_version,
      created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      translations_json = CASE
        WHEN curriculums.translations_json = '{}' THEN excluded.translations_json
        ELSE curriculums.translations_json
      END
  `);

  const insertCurriculumVer = database.prepare(`
    INSERT OR IGNORE INTO curriculum_versions (id, curriculum_id, version, snapshot_json, published_by, published_at, change_notes)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  database.exec('BEGIN IMMEDIATE');
  try {
    for (const pack of cachedSeedPacks) {
      const s = pack.scenario;
      const e = pack.exercise;
      const existingScn = database.prepare('SELECT id FROM custom_scenarios WHERE id = ?').get(s.id);
      if (!existingScn) {
        insertScenario.run(
          s.id,
          s.version,
          s.name,
          s.description,
          s.commandersIntent,
          s.difficultyPreset,
          JSON.stringify(s.map),
          JSON.stringify(s.entities),
          JSON.stringify(s.commNodes),
          JSON.stringify(s.commLinks),
          JSON.stringify(s.objectives),
          JSON.stringify(s.injects),
          JSON.stringify(s.probeSchedule),
          JSON.stringify(s.scoringRubric),
          JSON.stringify(s.degradationProfile),
          s.maxDurationTicks,
          e.createdBy,
          s.createdAt,
          s.updatedAt,
          JSON.stringify(s.tags)
        );
        const verId = `ver-${s.id.slice(-4)}-v1`;
        insertScenarioVersion.run(
          verId,
          s.id,
          s.version,
          JSON.stringify(s),
          e.createdBy,
          s.createdAt,
          `Published training scenario pack ${e.packCode}`
        );
      }

      insertExercise.run(
        e.id,
        e.packCode,
        e.title,
        e.description,
        e.domain,
        e.difficultyPreset,
        e.expectedDurationMinutes,
        e.scenarioId,
        e.scenarioVersion,
        JSON.stringify(e.intendedRoles),
        JSON.stringify(e.prerequisites),
        e.initialSituation,
        JSON.stringify(e.roleBriefings),
        e.communicationConditions,
        JSON.stringify(e.timedInjectsSummary),
        JSON.stringify(e.decisionOpportunities),
        JSON.stringify(e.learningObjectives),
        JSON.stringify(e.evaluationCriteria),
        JSON.stringify(e.expectedLearningOutcomes),
        e.instructorGuidance,
        JSON.stringify(e.debriefingQuestions),
        JSON.stringify(e.reflectionQuestions),
        JSON.stringify(e.translations || {}),
        e.createdBy,
        e.createdAt,
        e.updatedAt
      );
    }

    for (const c of cachedDefaultCurriculums) {
      const existingCurr = database.prepare('SELECT id, translations_json FROM curriculums WHERE id = ?').get(c.id) as any;
      insertCurriculum.run(
        c.id,
        c.title,
        c.description,
        c.domain,
        c.difficultyPreset,
        c.expectedDurationMinutes,
        JSON.stringify(c.intendedRoles),
        JSON.stringify(c.prerequisites),
        JSON.stringify(c.learningObjectives),
        c.preExerciseInstructions,
        JSON.stringify(c.postAssessmentQuestions),
        JSON.stringify(c.exercises),
        JSON.stringify(c.translations || {}),
        c.status,
        c.currentVersion,
        c.publishedVersion,
        c.createdBy,
        c.createdAt,
        c.updatedAt
      );
      if (!existingCurr) {
        const verHash = crypto.createHash('sha1').update(c.id).digest('hex').slice(0, 8);
        insertCurriculumVer.run(
          `cver-${verHash}-v1`,
          c.id,
          1,
          JSON.stringify(c),
          c.createdBy,
          c.createdAt,
          'Initial published DSSC curriculum module'
        );
      }
    }
    database.exec('COMMIT');
  } catch (err) {
    database.exec('ROLLBACK');
    throw err;
  }
}

function seedDefaultUsers(database: InstanceType<typeof DatabaseSync>): void {
  const seedPassword = process.env.DSSC_DEFAULT_USER_PASSWORD || 'dssc2026';

  const seedUsers = [
    { id: 'usr-white-cell', username: 'director', display_name: 'Col. V. Ramanathan (Chief Instructor)', rank: 'COLONEL', role: 'WHITE_CELL_DIRECTOR', system_role: 'INSTRUCTOR' },
    { id: 'usr-hq-cmd', username: 'hq_cmd', display_name: 'Brig. S. Sengupta (Joint Force Commander)', rank: 'BRIGADIER', role: 'HQ_COMMANDER', system_role: 'TRAINEE' },
    { id: 'usr-land-cmd', username: 'land_cmd', display_name: 'Lt. Col. A. Rathore (1 Strike Corps)', rank: 'LT_COLONEL', role: 'LAND_COMMANDER', system_role: 'TRAINEE' },
    { id: 'usr-air-ctrl', username: 'air_ctrl', display_name: 'Wg. Cdr. K. Nambiar (TACDE / Strike Wing)', rank: 'WING_COMMANDER', role: 'AIR_CONTROLLER', system_role: 'TRAINEE' },
    { id: 'usr-maritime', username: 'maritime_cmd', display_name: 'Cdr. P. Bhardwaj (Western Fleet)', rank: 'COMMANDER', role: 'MARITIME_OFFICER', system_role: 'TRAINEE' },
    { id: 'usr-cyber-ew', username: 'cyber_ew', display_name: 'Maj. D. Mukherjee (Electronic Warfare Regt)', rank: 'MAJOR', role: 'CYBER_EW_SPECIALIST', system_role: 'TRAINEE' },
    { id: 'usr-observer', username: 'observer', display_name: 'Col. R. Kaushik (Directing Staff Evaluator)', rank: 'COLONEL', role: 'OBSERVER', system_role: 'OBSERVER' },
    { id: 'usr-admin', username: 'admin', display_name: 'Lt. Gen. H. S. Rawat (Commandant DSSC)', rank: 'LT_GENERAL', role: 'WHITE_CELL_DIRECTOR', system_role: 'ADMIN' },
  ];

  const now = new Date().toISOString();
  const upsertUser = database.prepare(`
    INSERT INTO users (id, username, display_name, rank, default_role, system_role, password_hash, salt, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      system_role = excluded.system_role,
      password_hash = CASE
        WHEN users.password_hash IS NULL OR users.salt = 'dssc_salt_2026_wellington'
        THEN excluded.password_hash
        ELSE users.password_hash
      END,
      salt = CASE
        WHEN users.salt IS NULL OR users.salt = 'dssc_salt_2026_wellington'
        THEN excluded.salt
        ELSE users.salt
      END
  `);

  for (const u of seedUsers) {
    // Only compute scrypt hash if user doesn't exist yet or still has legacy dummy salt
    const existing = database.prepare('SELECT salt FROM users WHERE id = ?').get(u.id) as { salt: string | null } | undefined;
    const needsHash = !existing || !existing.salt || existing.salt === 'dssc_salt_2026_wellington';
    const { hash, salt } = needsHash
      ? hashPassword(seedPassword)
      : { hash: '', salt: '' };

    upsertUser.run(u.id, u.username, u.display_name, u.rank, u.role, u.system_role, hash, salt, now);
  }
}

export function initDatabase(overridePath?: string): void {
  if (_db) return; // idempotent

  const dbPath = resolveDbPath(overridePath);
  _dbPath = dbPath;
  _db = new DatabaseSync(dbPath);

  if (dbPath !== ':memory:') {
    _db.exec('PRAGMA journal_mode = WAL;');
    _db.exec('PRAGMA synchronous = NORMAL;');
    _db.exec('PRAGMA wal_autocheckpoint = 1000;');
  }
  _db.exec('PRAGMA busy_timeout = 8000;');
  _db.exec('PRAGMA cache_size = -16000;');
  _db.exec('PRAGMA temp_store = MEMORY;');
  _db.exec('PRAGMA foreign_keys = ON;');

  runMigrations(_db);
  seedDefaultUsers(_db);
  seedTrainingContent(_db);

  logger.info('DB', 'DB_INITIALIZED', `SQLite database initialized at ${dbPath === ':memory:' ? ':memory:' : path.basename(dbPath)}`, {
    details: { schemaVersion: getSchemaVersion(), mode: dbPath === ':memory:' ? 'MEMORY' : 'WAL' },
  });
}

export function closeDatabase(): void {
  if (!_db) return;
  try {
    if (_dbPath !== ':memory:') {
      try {
        _db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      } catch {
        // Ignore checkpoint error during close
      }
    }
    _db.close();
  } finally {
    _db = null;
  }
}

export function reopenDatabase(overridePath?: string): void {
  const target = overridePath ?? _dbPath;
  closeDatabase();
  initDatabase(target);
}

/**
 * Safely execute a synchronous SQLite read/write transaction with bounded retries on transient SQLITE_BUSY contention.
 */
export function withSqliteRetry<T>(fn: () => T, maxAttempts = 5): T {
  let attempt = 0;
  while (true) {
    try {
      return fn();
    } catch (err: any) {
      attempt++;
      const msg = String(err?.message || err?.code || '').toUpperCase();
      const isBusy = msg.includes('SQLITE_BUSY') || msg.includes('DATABASE IS LOCKED');
      if (!isBusy || attempt >= maxAttempts) {
        throw err;
      }
    }
  }
}

export function getIdempotentRecord<T = any>(
  sessionId: string,
  endpoint: string,
  key: string
): T | null {
  try {
    const row = db
      .prepare('SELECT response_json FROM idempotency_records WHERE session_id = ? AND endpoint = ? AND idempotency_key = ?')
      .get(sessionId, endpoint, key) as { response_json: string } | undefined;
    if (!row?.response_json) return null;
    return JSON.parse(row.response_json) as T;
  } catch {
    return null;
  }
}

export function saveIdempotentRecord(
  sessionId: string,
  endpoint: string,
  key: string,
  actorUserId: string,
  responseObj: unknown
): void {
  withSqliteRetry(() => {
    db.prepare(`
      INSERT OR IGNORE INTO idempotency_records (session_id, endpoint, idempotency_key, actor_user_id, response_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(sessionId, endpoint, key, actorUserId, JSON.stringify(responseObj), new Date().toISOString());
  });
}

export function pruneOldIdempotencyRecords(retentionHours = 48): number {
  const cutoff = new Date(Date.now() - retentionHours * 3600 * 1000).toISOString();
  try {
    const res = db.prepare('DELETE FROM idempotency_records WHERE created_at < ?').run(cutoff) as { changes?: number };
    return Number(res?.changes || 0);
  } catch {
    return 0;
  }
}

/**
 * Run SQLite structural integrity & foreign-key verification across the live database.
 */
export function checkDatabaseIntegrity(): { ok: boolean; integrityResult: string; fkViolations: number } {
  try {
    const intRow = db.prepare('PRAGMA integrity_check').get() as Record<string, string> | undefined;
    const integrityResult = intRow ? Object.values(intRow)[0] || 'unknown' : 'unknown';
    const fkRows = db.prepare('PRAGMA foreign_key_check').all() as any[];
    const fkViolations = fkRows.length;
    return {
      ok: integrityResult.toLowerCase() === 'ok' && fkViolations === 0,
      integrityResult,
      fkViolations,
    };
  } catch (err: any) {
    return {
      ok: false,
      integrityResult: err?.message || 'error',
      fkViolations: -1,
    };
  }
}
