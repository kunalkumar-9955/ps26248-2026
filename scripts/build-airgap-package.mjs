import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.resolve(ROOT_DIR, 'deploy', 'ps26248-airgap');

const WORKSPACE_MAP = new Map([
  ['@ps26248/schema', path.join(ROOT_DIR, 'packages', 'schema')],
  ['@ps26248/config', path.join(ROOT_DIR, 'packages', 'config')],
  ['@ps26248/engine', path.join(ROOT_DIR, 'packages', 'engine')],
]);

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function resolveDependencyDir(depName, searchStartDirs) {
  if (WORKSPACE_MAP.has(depName)) {
    return WORKSPACE_MAP.get(depName);
  }
  for (const startDir of searchStartDirs) {
    let curr = path.resolve(startDir);
    while (true) {
      const candidate = path.join(curr, 'node_modules', depName);
      if (fs.existsSync(path.join(candidate, 'package.json'))) {
        return fs.realpathSync(candidate);
      }
      const parent = path.dirname(curr);
      if (parent === curr) break;
      curr = parent;
    }
  }
  return null;
}

function copyFilteredPackage(srcDir, destDir, isWorkspace) {
  fs.mkdirSync(destDir, { recursive: true });
  if (isWorkspace) {
    const pkg = readJson(path.join(srcDir, 'package.json'));
    const minimalPkg = {
      name: pkg.name,
      version: pkg.version,
      type: pkg.type || 'module',
      main: pkg.main,
      types: pkg.types,
      exports: pkg.exports,
      dependencies: pkg.dependencies || {},
    };
    fs.writeFileSync(path.join(destDir, 'package.json'), JSON.stringify(minimalPkg, null, 2));
    const distSrc = path.join(srcDir, 'dist');
    if (!fs.existsSync(distSrc)) {
      throw new Error(`Missing dist/ directory for workspace package ${pkg.name}. Run pnpm -r build first.`);
    }
    fs.cpSync(distSrc, path.join(destDir, 'dist'), { recursive: true, dereference: true });
    return;
  }

  fs.cpSync(srcDir, destDir, {
    recursive: true,
    dereference: true,
    filter: (src) => {
      const base = path.basename(src);
      return base !== 'node_modules' && base !== '.git';
    },
  });
}

function bundleProductionDependencies() {
  const topLevelDestRoot = path.join(OUT_DIR, 'node_modules');
  fs.mkdirSync(topLevelDestRoot, { recursive: true });

  // Map topLevelPkgName -> realSrcDir already copied into OUT_DIR/node_modules
  const topLevelRealSrc = new Map();
  // Set of `${realSrcDir}=>${destNodeModulesDir}` to prevent infinite recursion
  const visitedCopies = new Set();

  function walkPackage(srcPkgDir, targetNodeModulesDir, extraSearchDirs = []) {
    const realSrcDir = WORKSPACE_MAP.has(readJson(path.join(srcPkgDir, 'package.json')).name)
      ? srcPkgDir
      : fs.realpathSync(srcPkgDir);
    const pkgJson = readJson(path.join(realSrcDir, 'package.json'));
    const isWs = WORKSPACE_MAP.has(pkgJson.name);

    const deps = Object.keys(pkgJson.dependencies || {});
    for (const dep of deps) {
      const resolvedSrc = resolveDependencyDir(dep, [
        srcPkgDir,
        realSrcDir,
        ...extraSearchDirs,
        path.join(ROOT_DIR, 'apps', 'sim-server'),
        ROOT_DIR,
      ]);
      if (!resolvedSrc) {
        throw new Error(`Could not resolve runtime dependency "${dep}" required by "${pkgJson.name}"`);
      }

      const depRealSrc = WORKSPACE_MAP.has(dep) ? resolvedSrc : fs.realpathSync(resolvedSrc);
      const isDepWs = WORKSPACE_MAP.has(dep);

      let destNodeModulesForDep = topLevelDestRoot;
      const existingTop = topLevelRealSrc.get(dep);

      if (!existingTop) {
        topLevelRealSrc.set(dep, depRealSrc);
      } else if (existingTop !== depRealSrc) {
        // Version conflict with top-level package: nest cleanly inside requester's node_modules
        destNodeModulesForDep = targetNodeModulesDir;
      }

      const destPkgDir = path.join(destNodeModulesForDep, dep);
      const visitKey = `${depRealSrc}=>${destPkgDir}`;
      if (visitedCopies.has(visitKey)) continue;
      visitedCopies.add(visitKey);

      if (!fs.existsSync(path.join(destPkgDir, 'package.json'))) {
        copyFilteredPackage(depRealSrc, destPkgDir, isDepWs);
      }

      walkPackage(depRealSrc, path.join(destPkgDir, 'node_modules'), [resolvedSrc, ROOT_DIR]);
    }
  }

  const simServerDir = path.join(ROOT_DIR, 'apps', 'sim-server');
  walkPackage(simServerDir, topLevelDestRoot, [simServerDir, ROOT_DIR]);
}

function writeDeploymentScripts() {
  const scriptsDir = path.join(OUT_DIR, 'scripts');
  fs.mkdirSync(scriptsDir, { recursive: true });
  fs.mkdirSync(path.join(OUT_DIR, 'data', 'backups'), { recursive: true });

  const releaseVersion = process.env.PS26248_VERSION || '1.15.0';
  const releaseBuildId = process.env.PS26248_BUILD_ID || `ps26248-${releaseVersion}-20261208`;
  const releaseDate = '2026-12-08';

  // Package.json
  const simPkg = readJson(path.join(ROOT_DIR, 'apps', 'sim-server', 'package.json'));
  const deployPkg = {
    name: 'ps26248-airgap-deployment',
    version: releaseVersion,
    private: true,
    type: 'module',
    main: './dist/index.js',
    scripts: {
      start: 'node dist/index.js',
      'db:init': 'node scripts/db-init.mjs',
      health: 'node scripts/health-check.mjs',
      backup: 'node scripts/backup-cli.mjs',
    },
    dependencies: {
      ...simPkg.dependencies,
    },
  };
  fs.writeFileSync(path.join(OUT_DIR, 'package.json'), JSON.stringify(deployPkg, null, 2));

  // Release manifest inside airgap package (no secrets)
  const airgapManifest = {
    application: 'PS 26248 Immersive Multi-Domain Decision-Making Trainer',
    version: releaseVersion,
    buildId: releaseBuildId,
    releaseDate,
    schemaVersion: 8,
    runtimePrerequisites: { node: '>=22.5.0 (verified v26.14.0)', database: 'built-in node:sqlite (WAL)' },
    airGapMode: true,
    aiEnabledByDefault: false,
    transport: { http: 'fastify@4', websocket: '@fastify/websocket (ws)' },
  };
  fs.writeFileSync(path.join(OUT_DIR, 'RELEASE_MANIFEST.json'), JSON.stringify(airgapManifest, null, 2));

  // .env.example (zero real secrets)
  fs.writeFileSync(
    path.join(OUT_DIR, '.env.example'),
    `# PS 26248 Air-Gapped Production Configuration Template
NODE_ENV=production
PS26248_VERSION=${releaseVersion}
HOST=0.0.0.0
PORT=3001
DATABASE_PATH=./data/sim_trainer.db
BACKUP_DIR=./data/backups
BACKUP_RETENTION_COUNT=10
AUTH_TOKEN_TTL_MS=86400000
DSSC_DEFAULT_USER_PASSWORD=
AI_ENABLED=false
ALLOW_ALL_ORIGINS=false
ALLOWED_ORIGINS=
STATIC_DIR=./public
`
  );

  // scripts/db-init.mjs
  fs.writeFileSync(
    path.join(scriptsDir, 'db-init.mjs'),
    `import 'dotenv/config';
process.env.LOG_STREAM ??= 'stderr';
const { initDatabase, getSchemaVersion, getAppliedMigrations, db, closeDatabase } = await import('../dist/db.js');

initDatabase();
const version = getSchemaVersion();
const migrations = getAppliedMigrations();
const users = db.prepare('SELECT COUNT(*) as c FROM users').get();
console.log(JSON.stringify({
  initialized: true,
  schemaVersion: version,
  migrationsApplied: migrations.length,
  seededUsers: users.c,
}, null, 2));
closeDatabase();
`
  );

  // scripts/health-check.mjs
  fs.writeFileSync(
    path.join(scriptsDir, 'health-check.mjs'),
    `import 'dotenv/config';

const port = process.env.PORT || '3001';
const host = process.env.HEALTH_HOST || '127.0.0.1';
const url = \`http://\${host}:\${port}/health\`;

try {
  const res = await fetch(url);
  const body = await res.json();
  console.log(JSON.stringify({ httpStatus: res.status, ...body }, null, 2));
  if (!res.ok || body.status !== 'OPERATIONAL' || body.database !== 'CONNECTED' || body.airGapMode !== true) {
    process.exit(1);
  }
} catch (err) {
  console.error('Health check failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
}
`
  );

  // scripts/backup-cli.mjs
  fs.writeFileSync(
    path.join(scriptsDir, 'backup-cli.mjs'),
    `import 'dotenv/config';
process.env.LOG_STREAM ??= 'stderr';
const { initDatabase, closeDatabase } = await import('../dist/db.js');
const { backupManager } = await import('../dist/backup_manager.js');

const [cmd, arg1, arg2] = process.argv.slice(2);

async function run() {
  initDatabase();
  try {
    if (cmd === 'create') {
      const bak = await backupManager.createBackup('usr-admin', arg1 || 'CLI scheduled backup');
      console.log(JSON.stringify({ action: 'create', backup: bak }, null, 2));
    } else if (cmd === 'list') {
      console.log(JSON.stringify({ summary: backupManager.getStatusSummary(), backups: backupManager.listBackups() }, null, 2));
    } else if (cmd === 'verify') {
      if (!arg1) throw new Error('Usage: node scripts/backup-cli.mjs verify <filename>');
      const verification = backupManager.verifyBackup(arg1);
      console.log(JSON.stringify(verification, null, 2));
      if (!verification.valid) process.exitCode = 1;
    } else if (cmd === 'restore') {
      if (!arg1 || arg2 !== '--confirm') {
        throw new Error('Usage: node scripts/backup-cli.mjs restore <filename> --confirm');
      }
      const res = await backupManager.restoreBackup(arg1, 'usr-admin', { confirmRestore: true });
      console.log(JSON.stringify(res, null, 2));
    } else if (cmd === 'cleanup') {
      const cleaned = backupManager.cleanupInterruptedBackups();
      console.log(JSON.stringify({ cleaned }, null, 2));
    } else {
      console.error('Usage: node scripts/backup-cli.mjs <create|list|verify|restore|cleanup>');
      process.exitCode = 1;
    }
  } finally {
    closeDatabase();
  }
}

run().catch((err) => {
  console.error('Backup CLI error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
`
  );

  // Windows start/stop scripts
  fs.writeFileSync(
    path.join(OUT_DIR, 'start-server.bat'),
    `@echo off
setlocal
cd /d "%~dp0"
if not exist ".env" (
  if exist ".env.example" copy /y ".env.example" ".env" >nul
)
echo [PS26248] Initializing SQLite database...
node scripts\\db-init.mjs
if errorlevel 1 exit /b 1
echo [PS26248] Starting Simulation Server in air-gapped production mode...
powershell -NoProfile -Command "$p = Start-Process -FilePath 'node' -ArgumentList 'dist\\index.js' -WorkingDirectory '%CD%' -PassThru -WindowStyle Hidden; Set-Content -Path 'data\\sim-server.pid' -Value $p.Id"
timeout /t 2 /nobreak >nul
node scripts\\health-check.mjs
`
  );

  fs.writeFileSync(
    path.join(OUT_DIR, 'stop-server.bat'),
    `@echo off
setlocal
cd /d "%~dp0"
if exist "data\\sim-server.pid" (
  set /p SIM_PID=<"data\\sim-server.pid"
  taskkill /PID %SIM_PID% /T /F >nul 2>&1
  del /f /q "data\\sim-server.pid"
  echo [PS26248] Stopped simulation server PID %SIM_PID%.
) else (
  echo [PS26248] No PID file found in data\\sim-server.pid.
)
`
  );

  // POSIX start/stop scripts
  fs.writeFileSync(
    path.join(OUT_DIR, 'start-server.sh'),
    `#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"
if [[ ! -f .env && -f .env.example ]]; then
  cp .env.example .env
fi
node scripts/db-init.mjs
nohup node dist/index.js > data/server.log 2>&1 &
echo $! > data/sim-server.pid
sleep 2
node scripts/health-check.mjs
`,
    { mode: 0o755 }
  );

  fs.writeFileSync(
    path.join(OUT_DIR, 'stop-server.sh'),
    `#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"
if [[ -f data/sim-server.pid ]]; then
  PID="$(cat data/sim-server.pid)"
  kill -TERM "$PID" || true
  rm -f data/sim-server.pid
  echo "[PS26248] Sent SIGTERM to PID $PID"
else
  echo "[PS26248] No PID file found"
fi
`,
    { mode: 0o755 }
  );

  // Package README
  fs.writeFileSync(
    path.join(OUT_DIR, 'README_AIRGAP_DEPLOY.md'),
    `# PS 26248 Air-Gapped Deployment Bundle (v${releaseVersion})

## Prerequisites
- **Node.js v22.5+** (verified on **Node v26.14.0**, using built-in \`node:sqlite\`)
- **Zero internet connectivity required** at runtime or installation time
- **Zero external CDNs / external fonts / AI keys** (\`AI_ENABLED=false\` by default)

## Quick Start
1. Copy \`.env.example\` to \`.env\` and **set a strong \`DSSC_DEFAULT_USER_PASSWORD\`** plus \`PORT\` and \`ALLOWED_ORIGINS\` if deploying behind a LAN IP/reverse proxy.
2. Initialize SQLite database & forward schema migrations (Schema v8):
   \`node scripts/db-init.mjs\`
3. Start server (Windows: \`start-server.bat\`, Linux: \`./start-server.sh\`, or directly \`node dist/index.js\`).
4. Verify readiness & version metadata:
   \`node scripts/health-check.mjs\`
5. Open \`http://<server-ip>:3001\` in a local browser.
`
  );
}

function buildAirgapPackage() {
  const simDist = path.join(ROOT_DIR, 'apps', 'sim-server', 'dist');
  const webDist = path.join(ROOT_DIR, 'apps', 'web', 'dist');

  if (!fs.existsSync(path.join(simDist, 'index.js'))) {
    throw new Error('Missing apps/sim-server/dist/index.js — run pnpm -r build first.');
  }
  if (!fs.existsSync(path.join(webDist, 'index.html'))) {
    throw new Error('Missing apps/web/dist/index.html — run pnpm -r build first.');
  }

  console.log(`[AIRGAP] Cleaning target bundle at ${OUT_DIR}...`);
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  console.log('[AIRGAP] Copying compiled simulation server...');
  fs.cpSync(simDist, path.join(OUT_DIR, 'dist'), { recursive: true, dereference: true });

  console.log('[AIRGAP] Copying compiled frontend static assets into public/...');
  fs.cpSync(webDist, path.join(OUT_DIR, 'public'), { recursive: true, dereference: true });

  console.log('[AIRGAP] Bundling dereferenced production node_modules (zero devDeps, zero symlinks)...');
  bundleProductionDependencies();

  console.log('[AIRGAP] Generating configuration, CLI utilities, and start/stop scripts...');
  writeDeploymentScripts();

  console.log(`[AIRGAP] Self-contained air-gapped deployment package ready at ${OUT_DIR}`);
}

buildAirgapPackage();
