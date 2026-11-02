import Fastify from 'fastify';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import { initDatabase } from './db.js';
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
import { setupWebSocket } from './ws.js';

const PORT = parseInt(process.env.PORT || '3001', 10);
const HOST = process.env.HOST || '0.0.0.0';

async function bootstrap() {
  console.log('[PS26248] Initializing Immersive Multi-Domain Simulation Engine & Server...');

  // Initialize SQLite database and restore persisted sessions
  initDatabase();
  sessionManager.init();

  const fastify = Fastify({ logger: true });

  // Enable CORS
  await fastify.register(cors, {
    origin: '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  });

  // Enable WebSockets
  await fastify.register(websocket);

  // Health check
  fastify.get('/health', async () => ({
    status: 'OPERATIONAL',
    name: 'PS26248 Multi-Domain Simulation Server',
    organization: 'Ministry of Defence / Defence Services Staff College',
    timestamp: new Date().toISOString(),
    activeSessions: sessionManager.listSessions().length,
  }));

  // Register API Routes
  await fastify.register(authRoutes, { prefix: '/api/auth' });
  await fastify.register(scenarioRoutes, { prefix: '/api/scenarios' });
  await fastify.register(sessionRoutes, { prefix: '/api/sessions' });
  await fastify.register(roomRoutes, { prefix: '/api/rooms' });
  await fastify.register(messageRoutes, { prefix: '/api/messages' });
  await fastify.register(decisionRoutes, { prefix: '/api/decisions' });
  await fastify.register(diagnosisRoutes, { prefix: '/api/diagnoses' });
  await fastify.register(probeRoutes, { prefix: '/api/probes' });
  await fastify.register(aarRoutes, { prefix: '/api/aar' });
  await fastify.register(replayRoutes, { prefix: '/api/replay' });

  // Register WebSocket routes
  setupWebSocket(fastify);

  // Auto-create a default active session for immediate readiness
  const existing = sessionManager.listSessions();
  if (existing.length === 0) {
    console.log('[PS26248] Pre-provisioning Desert Storm primary exercise session...');
    sessionManager.createSession({
      name: 'EXERCISE OPERATION TRIDENT (DSSC BATCH 2026)',
      scenarioId: '11111111-0001-0001-0001-000000000001',
      seed: 4242,
      tickRateMs: 1000,
      createdBy: 'Col. V. Ramanathan',
    });
  }

  try {
    await fastify.listen({ port: PORT, host: HOST });
    console.log(`[PS26248] Multi-Domain Simulation Server running on http://${HOST}:${PORT}`);
    console.log(`[PS26248] Real-time WebSocket endpoint available at ws://${HOST}:${PORT}/ws/session`);
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
}

bootstrap();
