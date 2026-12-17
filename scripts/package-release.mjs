import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const AIRGAP_SRC = path.join(ROOT_DIR, 'deploy', 'ps26248-airgap');
const RELEASE_ROOT = path.join(ROOT_DIR, 'release');
const RELEASE_VERSION = process.env.PS26248_VERSION || '1.15.0';
const RELEASE_BUILD_ID = `ps26248-${RELEASE_VERSION}-20261208`;
const RELEASE_DATE = '2026-12-08';
const RELEASE_DIR = path.join(RELEASE_ROOT, `ps26248-v${RELEASE_VERSION}`);
const ZIP_PATH = path.join(RELEASE_ROOT, `ps26248-v${RELEASE_VERSION}-airgap.zip`);

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function readPkgVersion(relPath) {
  const p = path.join(ROOT_DIR, relPath);
  return JSON.parse(fs.readFileSync(p, 'utf8')).version;
}

function copyFilteredAirgap(srcRoot, destRoot) {
  fs.mkdirSync(destRoot, { recursive: true });
  const entries = fs.readdirSync(srcRoot, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcRoot, entry.name);
    const destPath = path.join(destRoot, entry.name);

    if (entry.isDirectory()) {
      copyFilteredAirgap(srcPath, destPath);
      continue;
    }

    // Never ship real .env secrets, runtime SQLite .db files, PIDs, or temp logs
    const lower = entry.name.toLowerCase();
    if (
      lower === '.env' ||
      lower.endsWith('.db') ||
      lower.endsWith('.db-wal') ||
      lower.endsWith('.db-shm') ||
      lower.endsWith('.pid') ||
      lower.endsWith('.log')
    ) {
      continue;
    }
    fs.copyFileSync(srcPath, destPath);
  }
  // Ensure clean empty runtime data directories exist
  fs.mkdirSync(path.join(destRoot, 'data', 'backups'), { recursive: true });
}

function buildReleaseDirectory() {
  if (!fs.existsSync(path.join(AIRGAP_SRC, 'dist', 'index.js'))) {
    throw new Error('Missing deploy/ps26248-airgap/dist/index.js. Run build & build:airgap first.');
  }

  fs.rmSync(RELEASE_ROOT, { recursive: true, force: true });
  fs.mkdirSync(RELEASE_DIR, { recursive: true });

  // 1. Offline / Production Self-Contained Deployment Bundle
  const pkgDest = path.join(RELEASE_DIR, 'offline-airgap-bundle');
  copyFilteredAirgap(AIRGAP_SRC, pkgDest);

  // 2. Database Schema Migration Reference (v1 -> v8 from db.ts)
  const migrationsDir = path.join(RELEASE_DIR, 'migrations');
  fs.mkdirSync(migrationsDir, { recursive: true });
  fs.writeFileSync(
    path.join(migrationsDir, 'SCHEMA_MIGRATIONS.md'),
    `# PS 26248 SQLite Schema Migrations (v1 -> v8)

Engine: Built-in Node.js \`node:sqlite\` (\`DatabaseSync\`, WAL mode, \`busy_timeout = 8000\`).
Forward migrations execute automatically and idempotently on server startup (\`initDatabase()\`) or via \`node scripts/db-init.mjs\`.

| Version | Migration Identifier | Scope |
| :---: | :--- | :--- |
| **1** | \`baseline_schema\` | Core tables: \`schema_migrations\`, \`users\`, \`sessions\`, \`session_participants\`, \`messages\`, \`decisions\`, \`diagnoses\`, \`probe_responses\`, \`aar_reports\`, \`sim_events\`, \`session_snapshots\`, \`injects\`, \`auth_tokens\`, \`rooms\`, \`room_members\`, \`audit_logs\` |
| **2** | \`security_hardening_and_backup_history\` | \`custom_scenarios\`, \`scenario_versions\`, \`instructor_annotations\`, \`backup_history\` |
| **3** | \`performance_compound_indices\` | Query performance compound indexes across sessions, events, and telemetry |
| **4** | \`training_packs_curriculum_and_history\` | \`training_exercises\`, \`curriculums\`, \`curriculum_versions\`, \`training_attempts\`, \`objective_evaluations\` |
| **5** | \`user_language_and_multilingual_content\` | Persisted \`users.preferred_lang\` (\`en\`/\`hi\`) and localized training content metadata |
| **6** | \`adaptive_simulation_engine\` | \`adaptation_policy_versions\`, \`session_adaptive_configs\`, \`adaptation_events\`, \`adaptive_inject_recommendations\` |
| **7** | \`idempotency_and_ha_recovery\` | \`idempotency_records\` (48h TTL deduplication) & HA recovery readiness |
| **8** | \`governance_audit_provenance_retention\` | Hash-chained \`audit_logs\` (\`audit_logs_v8\` / \`seq_num\`, \`prev_hash\`, \`record_hash\`), \`retention_policies\`, \`retention_holds\`, \`aar_provenance\`, and secret scrubbing backfill |
`
  );

  // 3. Handover Documentation Suite inside release/
  const docsDest = path.join(RELEASE_DIR, 'docs');
  fs.mkdirSync(docsDest, { recursive: true });
  const docsToCopy = [
    'USER_MANUAL.md',
    'INSTRUCTOR_MANUAL.md',
    'ADMIN_MANUAL.md',
    'DEPLOYMENT_GUIDE.md',
    'OFFLINE_DEPLOYMENT_GUIDE.md',
    'MAINTENANCE_GUIDE.md',
    'TROUBLESHOOTING.md',
    'KNOWN_LIMITATIONS.md',
    'FINAL_DEMO_SCRIPT.md',
    'PHASE_14_SECURITY_ACCEPTANCE.md',
    'FINAL_TEST_REPORT.md',
    'REQUIREMENTS_TRACEABILITY_MATRIX.md',
    'PHASE_15_FINAL_HANDOVER_REPORT.md',
    'FINAL_SYSTEM_AUDIT.md',
    'FINAL_DEFECT_REGISTER.md',
    'CROSS_QUESTION_VERIFICATION_MATRIX.md',
    'NETWORK_RESILIENCE_REPORT.md',
    'SECURITY_VERIFICATION_REPORT.md',
    'DATABASE_RECOVERY_REPORT.md',
    'PERFORMANCE_TEST_REPORT.md',
    'AIR_GAPPED_VERIFICATION_REPORT.md',
    'FINAL_ACCEPTANCE_TEST_REPORT.md',
  ];
  for (const docName of docsToCopy) {
    const src = path.join(ROOT_DIR, 'docs', docName);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(docsDest, docName));
    }
  }

  // 4. Root configuration example & changelog (zero real secrets)
  fs.copyFileSync(path.join(ROOT_DIR, '.env.example'), path.join(RELEASE_DIR, '.env.example'));
  fs.copyFileSync(path.join(ROOT_DIR, 'CHANGELOG.md'), path.join(RELEASE_DIR, 'CHANGELOG.md'));

  // 5. Release Manifest (zero secrets)
  const manifest = {
    application: 'PS 26248 — Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments',
    problemStatementId: 'PS 26248',
    organization: 'Ministry of Defence / Defence Services Staff College (DSSC), Wellington',
    version: RELEASE_VERSION,
    buildId: RELEASE_BUILD_ID,
    releaseDate: RELEASE_DATE,
    schemaVersion: 8,
    componentVersions: {
      monorepoRoot: readPkgVersion('package.json'),
      '@ps26248/schema': readPkgVersion('packages/schema/package.json'),
      '@ps26248/config': readPkgVersion('packages/config/package.json'),
      '@ps26248/engine': readPkgVersion('packages/engine/package.json'),
      '@ps26248/sim-server': readPkgVersion('apps/sim-server/package.json'),
      '@ps26248/web': readPkgVersion('apps/web/package.json'),
    },
    architecture: {
      monorepo: 'pnpm workspaces',
      frontend: 'Vite 5 + React 18 static bundle (en/hi, zero external CDNs)',
      backend: 'Node.js + Fastify v4 + @fastify/websocket (ws)',
      database: 'Built-in node:sqlite (DatabaseSync WAL mode, Schema v8)',
      aiDefault: 'AI_ENABLED=false (deterministic rule-based adaptation only)',
    },
    runtimePrerequisites: {
      nodejs: '>=22.5.0 (verified on Node v26.14.0)',
      pnpmForSourceBuild: '>=9.0.0 (verified on pnpm 9.15.9)',
      supportedOS: ['Windows 10/11 / Server 2022 (x64)', 'Linux Debian/Ubuntu/RHEL (x64 / arm64)'],
    },
    releaseStatus: 'RELEASE READY WITH DOCUMENTED LIMITATIONS (Automated Suites, Load Benchmark & Live Multi-Context Edge Verification Passed; See FINAL_ACCEPTANCE_TEST_REPORT.md & KNOWN_LIMITATIONS.md)',
    packageContents: [
      'offline-airgap-bundle/ (compiled dist/, static public/, dereferenced production node_modules/, CLI scripts, .env.example, start/stop scripts)',
      'migrations/SCHEMA_MIGRATIONS.md (v1-v8 migration reference)',
      'docs/ (User, Instructor, Admin, Deployment, Acceptance, Audit, Security, Recovery, Network & Performance Reports)',
      '.env.example (secret-free configuration template)',
      'CHANGELOG.md',
      'RELEASE_MANIFEST.json',
      'SHA256SUMS.txt',
    ],
    knownLimitationsSummary: [
      'Single-node Node.js + node:sqlite WAL deployment only (verified up to 50 concurrent users / 10 rooms; multi-node active clustering unsupported).',
      'WebSocket transport uses @fastify/websocket (ws JSON protocol on /ws/session) rather than Socket.IO.',
      'PDF export relies on offline browser @media print HTML rendering rather than headless Chromium PDF binary.',
      'Internal automated/live Edge checks performed without external red-team penetration test or physical screen-reader voice audio QA on build host.',
      'Requires institutional off-host WORM archival of /api/admin/audit/export digests and LAN TLS reverse proxy for field deployments.',
    ],
  };

  fs.writeFileSync(path.join(RELEASE_DIR, 'RELEASE_MANIFEST.json'), JSON.stringify(manifest, null, 2));

  // 6. Create reproducible single-file offline archive (including dotfiles like .env.example cleanly)
  if (process.platform === 'win32') {
    execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        `$ProgressPreference = 'SilentlyContinue'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory('${pkgDest}', '${ZIP_PATH}')`,
      ],
      { stdio: 'pipe' }
    );
  } else {
    execFileSync('tar', ['-czf', ZIP_PATH.replace(/\.zip$/, '.tar.gz'), '-C', pkgDest, '.'], { stdio: 'pipe' });
  }

  // 7. Compute SHA-256 Checksums across core release artifacts & archive
  const filesToHash = [
    path.join(RELEASE_DIR, 'RELEASE_MANIFEST.json'),
    path.join(RELEASE_DIR, 'CHANGELOG.md'),
    path.join(RELEASE_DIR, '.env.example'),
    path.join(RELEASE_DIR, 'migrations', 'SCHEMA_MIGRATIONS.md'),
    path.join(pkgDest, 'RELEASE_MANIFEST.json'),
    path.join(pkgDest, 'dist', 'index.js'),
    path.join(pkgDest, 'public', 'index.html'),
    path.join(pkgDest, 'scripts', 'db-init.mjs'),
    path.join(pkgDest, 'scripts', 'backup-cli.mjs'),
    path.join(pkgDest, 'scripts', 'health-check.mjs'),
    ZIP_PATH,
    ...docsToCopy.map((d) => path.join(docsDest, d)),
  ].filter((f) => fs.existsSync(f));

  const checksumLines = filesToHash.map((f) => {
    const rel = path.relative(RELEASE_ROOT, f).replace(/\\/g, '/');
    return `${sha256File(f)}  ${rel}`;
  });
  fs.writeFileSync(path.join(RELEASE_ROOT, 'SHA256SUMS.txt'), `${checksumLines.join('\n')}\n`);

  console.log(`[RELEASE] Staged clean release artifacts in ${RELEASE_ROOT}`);
  console.log(`[RELEASE] Checksums written (${checksumLines.length} files): ${path.join(RELEASE_ROOT, 'SHA256SUMS.txt')}`);
}

buildReleaseDirectory();
