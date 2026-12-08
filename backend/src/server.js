import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './utils/logger.js';
import { pool, checkDb } from './db/pool.js';
import { startWatchdog } from './services/watchdog.service.js';

// Fail fast if the database is unreachable
try {
  await checkDb();
  logger.info('Database connection OK');
} catch (err) {
  logger.error({ err }, 'Cannot connect to the database. Is it running? Try: npm run db:up');
  process.exit(1);
}

const app = createApp();

const server = app.listen(env.PORT, () => {
  logger.info(`Server running on http://localhost:${env.PORT} (${env.NODE_ENV})`);
});

// Close runs left half-way by a crash, now and every minute (see RUN_STALE_MINUTES).
const stopWatchdog = startWatchdog({ staleMinutes: env.RUN_STALE_MINUTES });

function shutdown(signal) {
  logger.info(`${signal} received, shutting down...`);
  stopWatchdog();
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));