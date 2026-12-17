import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { APP_CONFIG } from '@ps26248/config';
import { initDatabase, closeDatabase, pruneOldIdempotencyRecords } from './db.js';
import { backupManager } from './backup_manager.js';
import { sessionManager } from './session_manager.js';
import { createApp } from './app.js';
import { logger, toSafeErrorDetails } from './logger.js';

const PORT = parseInt(process.env.PORT || '3001', 10);
const HOST = process.env.HOST || '0.0.0.0';

function validateRuntimeEnvironment(): void {
  if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
    throw new Error(`Invalid PORT environment configuration: "${process.env.PORT}"`);
  }
  if (!HOST.trim()) {
    throw new Error('Invalid HOST environment configuration (empty host)');
  }

  const dbPathRaw = process.env.DATABASE_PATH;
  if (dbPathRaw && dbPathRaw !== ':memory:') {
    const dbParent = path.dirname(path.resolve(dbPathRaw));
    fs.mkdirSync(dbParent, { recursive: true });
    fs.accessSync(dbParent, fs.constants.W_OK);
  }

  const backupDirRaw = process.env.BACKUP_DIR;
  if (backupDirRaw) {
    const resolvedBak = path.resolve(backupDirRaw);
    fs.mkdirSync(resolvedBak, { recursive: true });
    fs.accessSync(resolvedBak, fs.constants.W_OK);
  }

  if (process.env.NODE_ENV === 'production') {
    const seedPass = process.env.DSSC_DEFAULT_USER_PASSWORD;
    if (!seedPass || seedPass.trim().length < 8 || seedPass === 'dssc2026') {
      logger.security(
        'SERVER',
        'DEFAULT_PASSWORD_POLICY_ADVISORY',
        'Production boot detected default or weak initial seed password policy; rotate DSSC_DEFAULT_USER_PASSWORD and seeded passwords before institutional deployment.'
      );
    }
    if (process.env.ALLOW_ALL_ORIGINS === 'true') {
      logger.security(
        'SERVER',
        'PERMISSIVE_CORS_ADVISORY',
        'ALLOW_ALL_ORIGINS=true is enabled in production; configure explicit ALLOWED_ORIGINS for stricter LAN segmentation.'
      );
    }
  }
}

async function start(): Promise<void> {
  validateRuntimeEnvironment();
  initDatabase();
  const cleanedBackups = backupManager.cleanupInterruptedBackups();
  const prunedIdemp = pruneOldIdempotencyRecords(48);
  sessionManager.init();
  sessionManager.recordPrunedIdempotencyCount(prunedIdemp);
  if (cleanedBackups.length > 0 || prunedIdemp > 0) {
    logger.info('DB', 'STARTUP_HOUSEKEEPING', 'Completed startup recovery cleanup', {
      details: { cleanedBackups: cleanedBackups.length, prunedIdempotencyRecords: prunedIdemp },
    });
  }

  if (process.env.PS26248_SKIP_DEFAULT_SESSION !== 'true') {
    const existing = sessionManager.listSessions();
    if (existing.length === 0) {
      logger.info('SIM_ENGINE', 'DEFAULT_SESSION_CREATED', 'Pre-provisioning Desert Storm primary exercise session');
      sessionManager.createSession({
        name: 'EXERCISE OPERATION TRIDENT (DSSC BATCH 2026)',
        scenarioId: '11111111-0001-0001-0001-000000000001',
        seed: 4242,
        tickRateMs: 1000,
        createdBy: 'Col. V. Ramanathan',
      });
    }
  }

  const fastify = await createApp();

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;

    logger.info('SERVER', 'SERVER_SHUTTING_DOWN', `Received ${signal}; flushing snapshots and closing database`);
    try {
      const flushResult = sessionManager.gracefulShutdownFlush();
      logger.info('SERVER', 'SHUTDOWN_FLUSH_COMPLETE', 'Flushed active simulation state safely', {
        details: flushResult,
      });
      await fastify.close();
      closeDatabase();
      logger.info('SERVER', 'SERVER_STOPPED', 'PS 26248 Simulation Server shut down cleanly');
      process.exit(0);
    } catch (err) {
      logger.error('SERVER', 'SERVER_SHUTDOWN_ERROR', 'Error during graceful shutdown', {
        details: toSafeErrorDetails(err),
      });
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  try {
    await fastify.listen({ port: PORT, host: HOST });
    logger.info('SERVER', 'SERVER_STARTED', `PS 26248 Simulation Server listening on http://${HOST}:${PORT}`, {
      details: {
        version: process.env.PS26248_VERSION || APP_CONFIG.VERSION,
        buildId: APP_CONFIG.RELEASE_BUILD_ID,
        host: HOST,
        port: PORT,
        airGapMode: true,
        aiEnabled: process.env.AI_ENABLED === 'true',
      },
    });
  } catch (err) {
    logger.error('SERVER', 'SERVER_START_FAILED', 'Failed to start PS 26248 Simulation Server', {
      details: toSafeErrorDetails(err),
    });
    closeDatabase();
    process.exit(1);
  }
}

void start();
