import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import WebSocket from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const BUNDLE_DIR = path.join(REPO_ROOT, 'deploy', 'ps26248-airgap');

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForHealth(baseUrl: string, timeoutMs = 15000): Promise<any> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // Wait for boot
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Server at ${baseUrl} did not become healthy within ${timeoutMs}ms`);
}

async function stopChildCleanly(child: ChildProcess | null): Promise<void> {
  if (!child || child.exitCode !== null || child.killed) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore
      }
      resolve();
    }, 4000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      child.kill('SIGTERM');
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

describe('Phase 8: Air-Gapped Bundle & Clean Fresh-Machine Deployment Verification (Steps 1-23)', () => {
  let freshDir: string;
  let port: number;
  let baseUrl: string;
  let wsUrl: string;
  let serverProc: ChildProcess | null = null;
  let serverLogs = '';

  beforeAll(async () => {
    // Steps 1-4: Verify package exists, copy to isolated clean temp directory, write production .env
    expect(fs.existsSync(path.join(BUNDLE_DIR, 'dist', 'index.js'))).toBe(true);
    expect(fs.existsSync(path.join(BUNDLE_DIR, 'public', 'index.html'))).toBe(true);
    expect(fs.existsSync(path.join(BUNDLE_DIR, 'scripts', 'db-init.mjs'))).toBe(true);
    expect(fs.existsSync(path.join(BUNDLE_DIR, 'scripts', 'health-check.mjs'))).toBe(true);
    expect(fs.existsSync(path.join(BUNDLE_DIR, 'scripts', 'backup-cli.mjs'))).toBe(true);
    expect(fs.existsSync(path.join(BUNDLE_DIR, '.env.example'))).toBe(true);
    expect(fs.existsSync(path.join(BUNDLE_DIR, 'start-server.bat'))).toBe(true);
    expect(fs.existsSync(path.join(BUNDLE_DIR, 'start-server.sh'))).toBe(true);

    freshDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps26248-fresh-deploy-'));
    fs.cpSync(BUNDLE_DIR, freshDir, { recursive: true, dereference: true });

    port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    wsUrl = `ws://127.0.0.1:${port}/ws/session`;

    fs.writeFileSync(
      path.join(freshDir, '.env'),
      `NODE_ENV=production
PS26248_VERSION=1.8.0-phase8
HOST=127.0.0.1
PORT=${port}
DATABASE_PATH=./data/fresh_sim.db
BACKUP_DIR=./data/backups
BACKUP_RETENTION_COUNT=5
AUTH_TOKEN_TTL_MS=86400000
DSSC_DEFAULT_USER_PASSWORD=dssc2026
AI_ENABLED=false
ALLOW_ALL_ORIGINS=false
STATIC_DIR=./public
`
    );
  });

  afterAll(async () => {
    await stopChildCleanly(serverProc);
    try {
      fs.rmSync(freshDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup lag
    }
  });

  function spawnFreshServer(): ChildProcess {
    const cleanEnv = { ...process.env };
    delete cleanEnv['DATABASE_PATH'];
    delete cleanEnv['BACKUP_DIR'];
    delete cleanEnv['STATIC_DIR'];
    delete cleanEnv['VITEST'];
    cleanEnv['PORT'] = String(port);
    cleanEnv['HOST'] = '127.0.0.1';

    const child = spawn(process.execPath, ['dist/index.js'], {
      cwd: freshDir,
      env: cleanEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout?.on('data', (chunk) => {
      serverLogs += chunk.toString();
    });
    child.stderr?.on('data', (chunk) => {
      serverLogs += chunk.toString();
    });
    return child;
  }

  it(
    'Executes clean initialization, offline static frontend, 23-step simulation/replay/AAR workflow, restart recovery, and backup/restore',
    async () => {
      const cleanExecEnv = { ...process.env };
      delete cleanExecEnv['DATABASE_PATH'];
      delete cleanExecEnv['BACKUP_DIR'];
      delete cleanExecEnv['STATIC_DIR'];
      delete cleanExecEnv['VITEST'];
      cleanExecEnv['PORT'] = String(port);

      // Step 5: Initialize SQLite database from standalone script
      const initOut = execFileSync(process.execPath, ['scripts/db-init.mjs'], {
        cwd: freshDir,
        env: cleanExecEnv,
        encoding: 'utf8',
      });
      const initJson = JSON.parse(initOut);
      expect(initJson.initialized).toBe(true);
      expect(initJson.schemaVersion).toBe(8);
      expect(initJson.seededUsers).toBeGreaterThanOrEqual(8);

      // Step 6: Start standalone server & run health-check script
      serverProc = spawnFreshServer();
      const health = await waitForHealth(baseUrl);
      expect(health.status).toBe('OPERATIONAL');
      expect(health.database).toBe('CONNECTED');
      expect(health.airGapMode).toBe(true);
      expect(health.aiEnabled).toBe(false);

      const healthCliOut = execFileSync(process.execPath, ['scripts/health-check.mjs'], {
        cwd: freshDir,
        env: cleanExecEnv,
        encoding: 'utf8',
      });
      expect(healthCliOut).toContain('OPERATIONAL');

      // Step 7: Open frontend statically served by airgap bundle + verify offline headers/assets & LAN CORS
      const htmlRes = await fetch(`${baseUrl}/`);
      expect(htmlRes.status).toBe(200);
      expect(htmlRes.headers.get('content-type')).toContain('text/html');
      expect(htmlRes.headers.get('x-frame-options')).toBe('DENY');
      expect(htmlRes.headers.get('x-content-type-options')).toBe('nosniff');
      const htmlBody = await htmlRes.text();
      expect(htmlBody).toContain('PS 26248');
      expect(htmlBody).not.toContain('fonts.googleapis.com');
      expect(htmlBody).not.toContain('fonts.gstatic.com');

      const lanCorsRes = await fetch(`${baseUrl}/health`, {
        headers: { Origin: 'http://192.168.10.25:3001' },
      });
      expect(lanCorsRes.headers.get('access-control-allow-origin')).toBe('http://192.168.10.25:3001');

      const blockedCorsRes = await fetch(`${baseUrl}/health`, {
        headers: { Origin: 'https://evil-internet.example.com' },
      });
      expect(blockedCorsRes.headers.get('access-control-allow-origin')).toBeNull();

      // Step 8: Authenticate users (Admin, Director, HQ, Land)
      const login = async (username: string) => {
        const res = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password: 'dssc2026' }),
        });
        expect(res.status).toBe(200);
        return (await res.json()) as { token: string; user: any };
      };

      const adminAuth = await login('admin');
      const dirAuth = await login('director');
      const hqAuth = await login('hq_cmd');
      const landAuth = await login('land_cmd');

      // Step 9: Create and publish custom tactical scenario
      const baseScnRes = await fetch(`${baseUrl}/api/scenarios/11111111-0001-0001-0001-000000000001`, {
        headers: { Authorization: `Bearer ${dirAuth.token}` },
      });
      expect(baseScnRes.status).toBe(200);
      const { scenario: baseScn } = (await baseScnRes.json()) as any;
      const customScenario = structuredClone(baseScn);
      customScenario.id = 'scn-fresh-airgap-verify';
      customScenario.name = 'AIRGAP FRESH INSTALL EXERCISE';
      customScenario.isBuiltIn = false;
      customScenario.probeSchedule = [
        {
          id: 'probe-fresh-1',
          triggerTick: 4,
          pauseType: 'SOFT_PAUSE',
          durationSeconds: 30,
          label: 'Fresh Install SA Check',
          questions: [
            {
              id: 'q1',
              type: 'STATUS',
              targetRole: 'LAND_COMMANDER',
              text: 'Report status of primary land axis and active RF degradation.',
            },
          ],
          groundTruthAnswer: 'Primary RF degraded; switch PACE to alternate.',
        },
      ];

      const createScnRes = await fetch(`${baseUrl}/api/scenarios`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dirAuth.token}` },
        body: JSON.stringify(customScenario),
      });
      expect(createScnRes.status).toBe(200);

      const pubRes = await fetch(`${baseUrl}/api/scenarios/${customScenario.id}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dirAuth.token}` },
        body: JSON.stringify({ changeNotes: 'Fresh-machine validation publish' }),
      });
      expect(pubRes.status).toBe(200);

      // Step 10-11: Create multiplayer room & join with separate authenticated users
      const roomRes = await fetch(`${baseUrl}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dirAuth.token}` },
        body: JSON.stringify({ name: 'FRESH DEPLOY LOBBY', scenarioId: customScenario.id, participantLimit: 6 }),
      });
      expect(roomRes.status).toBe(200);
      const { room } = (await roomRes.json()) as any;

      for (const tok of [hqAuth.token, landAuth.token]) {
        const joinRes = await fetch(`${baseUrl}/api/rooms/join`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
          body: JSON.stringify({ joinCode: room.joinCode }),
        });
        expect(joinRes.status).toBe(200);
      }

      // Step 12: Start room exercise & pause auto-timer for deterministic steps
      const startRes = await fetch(`${baseUrl}/api/rooms/${room.id}/start`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${dirAuth.token}` },
      });
      expect(startRes.status).toBe(200);
      const { sessionId } = (await startRes.json()) as any;

      await fetch(`${baseUrl}/api/sessions/${sessionId}/pause`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${dirAuth.token}` },
      });

      // Step 13-14: Connect LAND WebSocket, trigger comm degradation inject, verify belief tick + degraded message
      let landBeliefMsg: any = null;
      const landWs = await new Promise<WebSocket>((resolve, reject) => {
        const ws = new WebSocket(wsUrl);
        ws.on('open', () => {
          ws.send(JSON.stringify({ type: 'AUTH', token: landAuth.token, roomId: room.id, sessionId }));
        });
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'AUTH_SUCCESS') resolve(ws);
          if (msg.type === 'BELIEF_TICK') landBeliefMsg = msg;
        });
        ws.on('error', reject);
      });

      const injRes = await fetch(`${baseUrl}/api/sessions/${sessionId}/inject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dirAuth.token}` },
        body: JSON.stringify({
          id: 'inj-fresh-ew',
          triggerTick: 1,
          type: 'EW_JAMMING',
          description: 'Fresh deploy jamming test',
          parameters: { lossRate: 0.75, garbleRate: 0.5 },
        }),
      });
      expect(injRes.status).toBe(200);

      for (let t = 0; t < 5; t++) {
        const stepRes = await fetch(`${baseUrl}/api/sessions/${sessionId}/step`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${dirAuth.token}` },
        });
        expect(stepRes.status).toBe(200);
      }
      await new Promise((r) => setTimeout(r, 150));

      expect(landBeliefMsg).toBeDefined();
      expect(landBeliefMsg.role).toBe('LAND_COMMANDER');
      expect(landBeliefMsg.groundTruth).toBeUndefined();
      expect(Array.isArray(landBeliefMsg.beliefState?.tracks)).toBe(true);
      expect(landBeliefMsg.commLinks.length).toBeGreaterThan(0);

      const txRes = await fetch(`${baseUrl}/api/messages/${sessionId}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${landAuth.token}` },
        body: JSON.stringify({
          toRole: 'HQ_COMMANDER',
          paceTier: 'ALTERNATE',
          content: 'Degraded RF detected; shifting traffic to alternate bearer.',
        }),
      });
      expect(txRes.status).toBe(200);

      // Step 15: Record decision with rationale & diagnosis
      const decRes = await fetch(`${baseUrl}/api/decisions/${sessionId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${landAuth.token}` },
        body: JSON.stringify({
          decisionType: 'FREQUENCY_HOPPING',
          rationale: 'Mitigate barrage EW interference on VHF net.',
          confidence: 0.85,
          assessedInfoQuality: 0.7,
        }),
      });
      expect(decRes.status).toBe(200);

      const diagRes = await fetch(`${baseUrl}/api/diagnoses/${sessionId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${landAuth.token}` },
        body: JSON.stringify({
          suspectedCause: 'EW_JAMMING',
          affectedSystems: ['RF_VHF'],
          evidenceText: 'Observed 75% packet loss and garble immediately after T+1.',
          remediationAttempted: 'PACE switch to ALTERNATE SATCOM.',
        }),
      });
      expect(diagRes.status).toBe(200);

      // Step 16: Retrieve active SAGAT probe & submit response
      const probeListRes = await fetch(`${baseUrl}/api/probes/${sessionId}`, {
        headers: { Authorization: `Bearer ${landAuth.token}` },
      });
      expect(probeListRes.status).toBe(200);
      const { activeProbes } = (await probeListRes.json()) as any;
      expect(activeProbes.length).toBeGreaterThanOrEqual(1);
      expect(activeProbes[0].question).toBeDefined();

      const probeSubmitRes = await fetch(`${baseUrl}/api/probes/${sessionId}/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${landAuth.token}` },
        body: JSON.stringify({
          probeId: activeProbes[0].id,
          question: activeProbes[0].question,
          level: activeProbes[0].level,
          responseText: 'Primary RF jammed; transitioned to Alternate SATCOM.',
          responseTimeMs: 4200,
        }),
      });
      expect(probeSubmitRes.status).toBe(200);

      landWs.close();

      // Step 17-20: Open Replay, Generate AAR, Export JSON/CSV/HTML
      const replayMetaRes = await fetch(`${baseUrl}/api/replay/${sessionId}/metadata`, {
        headers: { Authorization: `Bearer ${dirAuth.token}` },
      });
      expect(replayMetaRes.status).toBe(200);
      const { metadata } = (await replayMetaRes.json()) as any;
      expect(metadata.currentTick).toBeGreaterThanOrEqual(5);

      const replayStateRes = await fetch(`${baseUrl}/api/replay/${sessionId}/state?tick=4&role=LAND_COMMANDER`, {
        headers: { Authorization: `Bearer ${landAuth.token}` },
      });
      expect(replayStateRes.status).toBe(200);

      const aarRes = await fetch(`${baseUrl}/api/aar/${sessionId}`, {
        headers: { Authorization: `Bearer ${dirAuth.token}` },
      });
      expect(aarRes.status).toBe(200);
      const { report } = (await aarRes.json()) as any;
      expect(report.provenance.aiAssisted).toBe(false);
      expect(report.situationAwareness.totalProbesAdministered).toBeGreaterThanOrEqual(1);

      const csvRes = await fetch(`${baseUrl}/api/aar/${sessionId}/csv`, {
        headers: { Authorization: `Bearer ${dirAuth.token}` },
      });
      expect(csvRes.status).toBe(200);
      expect(await csvRes.text()).toContain('FREQUENCY_HOPPING');

      const printRes = await fetch(`${baseUrl}/api/aar/${sessionId}/print`, {
        headers: { Authorization: `Bearer ${dirAuth.token}` },
      });
      expect(printRes.status).toBe(200);
      expect(await printRes.text()).toContain('AFTER ACTION REVIEW');

      // Step 23a: Create verified SQLite backup prior to restart & verify CLI backup utility
      const createBakRes = await fetch(`${baseUrl}/api/admin/backups`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminAuth.token}` },
        body: JSON.stringify({ notes: 'Fresh install golden snapshot' }),
      });
      expect(createBakRes.status).toBe(200);
      const { backup: goldenBackup } = (await createBakRes.json()) as any;

      // Mutate live DB AFTER taking backup (create temporary room that should vanish upon restore)
      const postBakRoomRes = await fetch(`${baseUrl}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dirAuth.token}` },
        body: JSON.stringify({ name: 'POST BACKUP EPHEMERAL ROOM', scenarioId: customScenario.id, participantLimit: 4 }),
      });
      expect(postBakRoomRes.status).toBe(200);
      const { room: ephemeralRoom } = (await postBakRoomRes.json()) as any;

      // Step 21-22: Restart server cleanly and verify persisted history
      await stopChildCleanly(serverProc);
      serverProc = spawnFreshServer();
      await waitForHealth(baseUrl);

      // Re-login after restart (verify DB users & history survived restart cleanly!)
      const adminAuth2 = await login('admin');
      const dirAuth2 = await login('director');

      const persistedReplay = await fetch(`${baseUrl}/api/replay/${sessionId}/metadata`, {
        headers: { Authorization: `Bearer ${dirAuth2.token}` },
      });
      expect(persistedReplay.status).toBe(200);
      const persistedAar = await fetch(`${baseUrl}/api/aar/${sessionId}`, {
        headers: { Authorization: `Bearer ${dirAuth2.token}` },
      });
      expect(persistedAar.status).toBe(200);

      // Ephemeral post-backup room still exists prior to restore
      const beforeRestoreRooms = await fetch(`${baseUrl}/api/rooms`, {
        headers: { Authorization: `Bearer ${dirAuth2.token}` },
      });
      const beforeRoomsJson = (await beforeRestoreRooms.json()) as any;
      expect(beforeRoomsJson.rooms.some((r: any) => r.id === ephemeralRoom.id)).toBe(true);

      // Step 23b: Execute restore from golden backup and confirm pre-backup state recovered cleanly
      const restoreRes = await fetch(`${baseUrl}/api/admin/backups/${goldenBackup.filename}/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminAuth2.token}` },
        body: JSON.stringify({ confirmRestore: true }),
      });
      expect(restoreRes.status).toBe(200);
      const restoreBody = (await restoreRes.json()) as any;
      expect(restoreBody.restore.success).toBe(true);

      // Post-backup tokens (issued after backup) were rolled back; re-authenticate after restore
      const staleTokenCheck = await fetch(`${baseUrl}/api/rooms`, {
        headers: { Authorization: `Bearer ${dirAuth2.token}` },
      });
      expect(staleTokenCheck.status).toBe(401);

      const dirAuth3 = await login('director');
      const afterRestoreRooms = await fetch(`${baseUrl}/api/rooms`, {
        headers: { Authorization: `Bearer ${dirAuth3.token}` },
      });
      expect(afterRestoreRooms.status).toBe(200);
      const afterRoomsJson = (await afterRestoreRooms.json()) as any;
      expect(afterRoomsJson.rooms.some((r: any) => r.id === room.id)).toBe(true);
      expect(afterRoomsJson.rooms.some((r: any) => r.id === ephemeralRoom.id)).toBe(false);

      // Stop server so standalone CLI backup tool can inspect without Windows file contention
      await stopChildCleanly(serverProc);
      serverProc = null;

      const cliVerifyOut = execFileSync(process.execPath, ['scripts/backup-cli.mjs', 'verify', goldenBackup.filename], {
        cwd: freshDir,
        env: cleanExecEnv,
        encoding: 'utf8',
      });
      expect(JSON.parse(cliVerifyOut).valid).toBe(true);

      // Confirm structured logs never contained raw password
      expect(serverLogs).not.toContain('dssc2026');
    },
    35000
  );
});
