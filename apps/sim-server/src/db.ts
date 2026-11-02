import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ──────────────────────────────────────────────────────────────────────────────
// Lazy singleton database. We do NOT open the file at module-import time so
// that tests can set DATABASE_PATH=':memory:' before calling initDatabase().
// ──────────────────────────────────────────────────────────────────────────────
let _db: InstanceType<typeof DatabaseSync> | null = null;

/** Return the open database instance. Throws if initDatabase() hasn't been called yet. */
export function getDb() {
  if (!_db) throw new Error('[PS26248] Database not initialised – call initDatabase() first.');
  return _db;
}

/** Convenience re-export for code that previously used `import { db } from './db.js'` */
export const db = new Proxy({} as InstanceType<typeof DatabaseSync>, {
  get(_target, prop) {
    const real = getDb() as any;
    const val = real[prop as string];
    // Bind functions so that `this` inside prepare(), exec(), etc. is the real db instance
    return typeof val === 'function' ? val.bind(real) : val;
  },
});

// Initialize database schema
export function initDatabase(): void {
  if (_db) return; // idempotent

  const rawPath = process.env.DATABASE_PATH;
  let dbPath: string;

  if (rawPath === ':memory:') {
    dbPath = ':memory:';
  } else {
    const dataDir = path.resolve(__dirname, '../data');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    dbPath = rawPath || path.join(dataDir, 'sim_trainer.db');
  }

  _db = new DatabaseSync(dbPath);

  // Enable WAL mode (no-op for :memory:) and foreign keys
  if (dbPath !== ':memory:') {
    _db.exec('PRAGMA journal_mode = WAL;');
  }
  _db.exec('PRAGMA foreign_keys = ON;');

  _db.exec(`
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

  // Safe column migration for users table
  try {
    _db.exec('ALTER TABLE users ADD COLUMN password_hash TEXT;');
  } catch { /* column already exists */ }
  try {
    _db.exec('ALTER TABLE users ADD COLUMN salt TEXT;');
  } catch { /* column already exists */ }
  try {
    _db.exec("ALTER TABLE users ADD COLUMN system_role TEXT NOT NULL DEFAULT 'TRAINEE';");
  } catch { /* column already exists */ }

  // Default hashed password for pre-seeded officer profiles ('dssc2026')
  const defaultSalt = 'dssc_salt_2026_wellington';
  const defaultHash = '8b3c9f28d7a1e0b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2b100112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';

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
  const upsertUser = _db.prepare(`
    INSERT INTO users (id, username, display_name, rank, default_role, system_role, password_hash, salt, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      system_role = excluded.system_role,
      password_hash = COALESCE(users.password_hash, excluded.password_hash),
      salt = COALESCE(users.salt, excluded.salt)
  `);

  for (const u of seedUsers) {
    upsertUser.run(u.id, u.username, u.display_name, u.rank, u.role, u.system_role, defaultHash, defaultSalt, now);
  }
}
