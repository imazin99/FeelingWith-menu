const createApp = require('./app');
const { connectDB, disconnectDB } = require('./config/db');
const { getStorageProvider } = require('./services/storageProvider');
const { ensureThemeSchedulingLock } = require('./models/ThemeSchedulingLock');
const { createGracefulShutdown } = require('./shutdown');
const env = require('./config/env');

async function start() {
  await connectDB();

  // Phase 05B (production-safety): fail fast at startup if the resolved
  // storage provider is misconfigured, rather than only discovering it on
  // the first real image upload a customer/owner triggers. Mirrors the
  // JWT_SECRET/MONGODB_URI startup guards in env.js — the constructor
  // itself validates its own required credentials and throws synchronously
  // if anything's missing.
  getStorageProvider();

  // Seasonal Theme System, Phase 01 architecture report Section 8.6:
  // deterministic, idempotent creation of the ThemeSchedulingLock
  // singleton document at boot, rather than lazily on the first schedule
  // write. Safe to call on every boot (a no-op if already present) and
  // safe under concurrent boots of multiple instances (see that module's
  // own comments). The schedule-write code path (Batch 2) still falls
  // back to calling this itself if the document is ever found missing at
  // request time, so a failure here is not a single point of failure —
  // but it is not expected to fail in normal operation, so any error here
  // still aborts startup the same way a connectDB()/getStorageProvider()
  // failure does.
  await ensureThemeSchedulingLock();

  const app = createApp();
  const server = app.listen(env.port, () => {
    // eslint-disable-next-line no-console
    console.log(`Feeling With Menu API listening on port ${env.port} (${env.nodeEnv})`);
  });

  const shutdown = createGracefulShutdown({ server, disconnectDB });
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  return server;
}

if (require.main === module) {
  start().catch((err) => {
    // eslint-disable-next-line no-console
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

module.exports = { start };
