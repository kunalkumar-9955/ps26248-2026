import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import { isDatabaseHealthy, getSchemaVersion, LATEST_SCHEMA_VERSION } from './db.js';
import { APP_CONFIG } from '@ps26248/config';
import { sessionManager } from './session_manager.js';
import { authRoutes } from './routes/auth.js';
import { scenarioRoutes } from './routes/scenarios.js';
import { sessionRoutes } from './routes/sessions.js';
import { messageRoutes } from './routes/messages.js';
import { decisionRoutes } from './routes/decisions.js';
import { diagnosisRoutes } from './routes/diagnoses.js';
import { probeRoutes } from './routes/probes.js';
import { aarRoutes } from './routes/aar.js';
import { replayRoutes } from './routes/replay.js';
import { roomRoutes } from './routes/rooms.js';
import { adminRoutes } from './routes/admin.js';
import { trainingRoutes } from './routes/training.js';
import { adaptiveRoutes } from './routes/adaptive.js';
import { trainingManager } from './training_manager.js';
import { adaptiveManager } from './adaptive_manager.js';
import { setupWebSocket, wsMonitor } from './ws.js';
import { logger, toSafeErrorDetails } from './logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function isPrivateOrLocalHostname(hostname: string): boolean {
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (!ipv4Match) return false;
  const a = Number(ipv4Match[1]);
  const b = Number(ipv4Match[2]);
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

export function resolveStaticFrontendDir(overrideDir?: string): string | null {
  const candidates = [
    overrideDir,
    process.env.STATIC_DIR,
    path.resolve(__dirname, '../public'),
    path.resolve(__dirname, '../../web/dist'),
  ].filter((d): d is string => Boolean(d));

  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    if (fs.existsSync(path.join(resolved, 'index.html'))) {
      return resolved;
    }
  }
  return null;
}

export interface BuildAppOptions {
  enableStatic?: boolean;
  staticDir?: string;
}

export async function createApp(options?: BuildAppOptions): Promise<FastifyInstance> {
  const fastify = Fastify({
    logger: false,
    bodyLimit: 2 * 1024 * 1024, // 2 MB cap
  });

  // Correlation ID & response monitoring
  fastify.addHook('onRequest', async (request, reply) => {
    const incoming = request.headers['x-correlation-id'];
    const correlationId =
      typeof incoming === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(incoming)
        ? incoming
        : crypto.randomUUID();
    (request as any).correlationId = correlationId;
    reply.header('x-correlation-id', correlationId);
  });

  // Strict security headers on all HTTP responses (offline / CSP clean)
  fastify.addHook('onSend', async (request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'self'; frame-ancestors 'none';"
    );
    if (request.url.startsWith('/api/')) {
      reply.header('Cache-Control', 'no-store');
    }
  });

  // Safe error handler: never leak stack traces or internal DB details
  fastify.setErrorHandler((error: any, request, reply) => {
    const correlationId = (request as any).correlationId || crypto.randomUUID();
    const statusCode = typeof error?.statusCode === 'number' && error.statusCode >= 400 ? error.statusCode : 500;

    logger.error('API', statusCode >= 500 ? 'UNHANDLED_SERVER_ERROR' : 'HTTP_REQUEST_ERROR', `HTTP ${statusCode} on ${request.method} ${request.url}`, {
      correlationId,
      details: { statusCode, ...toSafeErrorDetails(error) },
    });

    if (statusCode >= 500) {
      return reply.code(500).send({
        error: 'Internal server error',
        correlationId,
      });
    }

    return reply.code(statusCode).send({
      error: error?.message || 'Request rejected',
      correlationId,
    });
  });

  // Safe local/LAN & configured origin CORS
  const configuredOrigins = new Set(
    (process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
  const allowAllOrigins = process.env.ALLOW_ALL_ORIGINS === 'true';

  await fastify.register(cors, {
    origin: (origin, cb) => {
      if (!origin || allowAllOrigins) {
        cb(null, true);
        return;
      }
      if (configuredOrigins.has(origin)) {
        cb(null, true);
        return;
      }
      try {
        const parsed = new URL(origin);
        if (isPrivateOrLocalHostname(parsed.hostname)) {
          cb(null, true);
          return;
        }
      } catch {
        // Invalid origin string rejected below
      }
      logger.security('API', 'CORS_ORIGIN_BLOCKED', `Blocked cross-origin request from disallowed origin: ${origin}`);
      cb(new Error('Origin not allowed by CORS policy'), false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Auth-Token', 'X-Correlation-Id', 'X-Idempotency-Key'],
    exposedHeaders: ['X-Correlation-Id', 'Content-Disposition'],
  });

  // Enable WebSocket plugin
  await fastify.register(websocket, {
    options: {
      maxPayload: 64 * 1024, // 64 KB
    },
  });

  // Minimal unauthenticated readiness / health probe
  fastify.get('/health', async (_request, reply) => {
    const dbHealthy = isDatabaseHealthy();
    const appVersion = process.env.PS26248_VERSION || APP_CONFIG.VERSION;
    const schemaVersion = dbHealthy ? getSchemaVersion() : 0;
    if (!dbHealthy) {
      return reply.code(503).send({
        status: 'DEGRADED',
        database: 'UNAVAILABLE',
        schemaVersion,
        expectedSchemaVersion: LATEST_SCHEMA_VERSION,
        airGapMode: true,
        aiEnabled: process.env.AI_ENABLED === 'true',
        version: appVersion,
        buildId: APP_CONFIG.RELEASE_BUILD_ID,
        releaseDate: APP_CONFIG.RELEASE_DATE,
        timestamp: new Date().toISOString(),
      });
    }
    return {
      status: 'OPERATIONAL',
      database: 'CONNECTED',
      schemaVersion,
      expectedSchemaVersion: LATEST_SCHEMA_VERSION,
      wsConnections: wsMonitor.getStats().activeConnections,
      airGapMode: true,
      aiEnabled: process.env.AI_ENABLED === 'true',
      version: appVersion,
      buildId: APP_CONFIG.RELEASE_BUILD_ID,
      releaseDate: APP_CONFIG.RELEASE_DATE,
      timestamp: new Date().toISOString(),
    };
  });

  // High-availability readiness endpoint verifying DB migrations & recovery completion
  fastify.get('/readyz', async (_request, reply) => {
    const dbHealthy = isDatabaseHealthy();
    const schemaVersion = dbHealthy ? getSchemaVersion() : 0;
    const ready = dbHealthy && schemaVersion >= LATEST_SCHEMA_VERSION;
    if (!ready) {
      return reply.code(503).send({
        ready: false,
        databaseHealthy: dbHealthy,
        schemaVersion,
        expectedSchemaVersion: LATEST_SCHEMA_VERSION,
        timestamp: new Date().toISOString(),
      });
    }
    return {
      ready: true,
      databaseHealthy: true,
      schemaVersion,
      capacity: {
        activeWsConnections: wsMonitor.getStats().activeConnections,
        ...sessionManager.getRuntimeMetrics(),
      },
      recovery: sessionManager.getRecoverySummary(),
      timestamp: new Date().toISOString(),
    };
  });

  // Register API Routes
  await fastify.register(authRoutes, { prefix: '/api/auth' });
  await fastify.register(scenarioRoutes, { prefix: '/api/scenarios' });
  await fastify.register(sessionRoutes, { prefix: '/api/sessions' });
  await fastify.register(messageRoutes, { prefix: '/api/messages' });
  await fastify.register(decisionRoutes, { prefix: '/api/decisions' });
  await fastify.register(diagnosisRoutes, { prefix: '/api/diagnoses' });
  await fastify.register(probeRoutes, { prefix: '/api/probes' });
  await fastify.register(aarRoutes, { prefix: '/api/aar' });
  await fastify.register(replayRoutes, { prefix: '/api/replay' });
  await fastify.register(roomRoutes, { prefix: '/api/rooms' });
  await fastify.register(adminRoutes, { prefix: '/api/admin' });
  await fastify.register(trainingRoutes, { prefix: '/api/training' });
  await fastify.register(adaptiveRoutes, { prefix: '/api/adaptive' });

  trainingManager.registerSessionHooks();
  adaptiveManager.registerSessionHooks();

  // Register WebSocket endpoint
  setupWebSocket(fastify);

  // Serve built frontend static assets for air-gapped single-origin mode
  const shouldServeStatic = options?.enableStatic !== false;
  const staticDir = shouldServeStatic ? resolveStaticFrontendDir(options?.staticDir) : null;
  if (staticDir) {
    await fastify.register(fastifyStatic, {
      root: staticDir,
      prefix: '/',
      wildcard: false,
    });

    fastify.setNotFoundHandler((request, reply) => {
      if (
        request.method === 'GET' &&
        !request.url.startsWith('/api/') &&
        !request.url.startsWith('/ws/') &&
        request.url !== '/health'
      ) {
        return reply.sendFile('index.html');
      }
      return reply.code(404).send({ error: 'Endpoint not found' });
    });

    logger.info('SERVER', 'STATIC_ASSETS_MOUNTED', `Serving frontend static bundle from ${path.basename(staticDir)}`);
  } else {
    fastify.setNotFoundHandler((_request, reply) => {
      return reply.code(404).send({ error: 'Endpoint not found' });
    });
  }

  return fastify;
}
