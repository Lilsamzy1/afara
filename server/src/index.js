import { createApp } from './app.js';
import { buildProviders, loadConfig } from './config.js';
import { createEngine } from './engine.js';

const config = loadConfig();
config.log = (line) => console.log(`${new Date().toISOString()} ${line}`);

const engine = createEngine({ ...buildProviders(config), log: config.log });
const { server } = createApp(config, engine);

if (config.demo) {
  console.warn(
    'DEMO MODE: no translation models are configured, so output is tagged, not translated.\n' +
      'Set AFARA_WORKER_URL (open models) and/or AFARA_LIBRETRANSLATE_URL for real translation.',
  );
}
if (!config.secret) {
  console.warn('AFARA_SECRET is not set. Stream tokens will stop working after every restart.');
}

server.listen(config.port, config.host, () => {
  console.log(`Afara server listening on http://${config.host}:${config.port} (providers: ${engine.providerNames.join(', ')})`);
});

const shutdown = () => {
  server.close(() => process.exit(0));
  // Open WebSocket sessions are not closed by server.close(); stop waiting after 5 s.
  setTimeout(() => process.exit(0), 5000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
