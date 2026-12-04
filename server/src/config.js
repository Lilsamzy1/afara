import { createComposeProvider } from './providers/compose.js';
import { createLibreTranslateProvider } from './providers/libretranslate.js';
import { createMockComposer, createMockProvider } from './providers/mock.js';
import { createWorkerProvider } from './providers/worker.js';

import { fileURLToPath } from 'node:url';

const int = (v, fallback) => {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) ? n : fallback;
};
const bool = (v, fallback) => (v === undefined ? fallback : ['1', 'true', 'yes'].includes(String(v).toLowerCase()));

export function loadConfig(env = process.env) {
  return {
    port: int(env.PORT, 8080),
    host: env.HOST ?? '0.0.0.0',
    secret: env.AFARA_SECRET,
    revokedKeys: (env.AFARA_REVOKED_KEYS ?? '').split(',').map((k) => k.trim()).filter(Boolean),
    serverless: bool(env.AFARA_SERVERLESS, false),
    maxAudioBytes: 1024 * 1024,
    webDir: env.AFARA_WEB_DIR ?? fileURLToPath(new URL('../../web', import.meta.url)),
    trustProxy: bool(env.AFARA_TRUST_PROXY, false),
    allowAnonymous: bool(env.AFARA_ALLOW_ANONYMOUS, true),
    maxTargets: 5,
    maxTextChars: int(env.AFARA_MAX_TEXT_CHARS, 5000),
    voiceSecondsPerDay: int(env.AFARA_VOICE_SECONDS_PER_DAY, 1800),
    rateLimit: {
      keyPerMinute: int(env.AFARA_KEY_PER_MINUTE, 60),
      anonPerMinute: int(env.AFARA_ANON_PER_MINUTE, 20),
      keysPerHourPerIp: int(env.AFARA_KEYS_PER_HOUR_PER_IP, 5),
    },
    stream: {
      speechRms: int(env.AFARA_SPEECH_RMS, 600),
      endSilenceMs: int(env.AFARA_END_SILENCE_MS, 700),
      maxSegmentMs: int(env.AFARA_MAX_SEGMENT_MS, 12000),
      draftIntervalMs: int(env.AFARA_DRAFT_INTERVAL_MS, 1500),
      preRollMs: 300,
      maxMessageBytes: 1024 * 1024,
    },
    providers: {
      workerUrl: env.AFARA_WORKER_URL,
      workerToken: env.AFARA_WORKER_TOKEN,
      libreUrl: env.AFARA_LIBRETRANSLATE_URL,
      libreKey: env.AFARA_LIBRETRANSLATE_KEY,
      composeUrl: env.AFARA_COMPOSE_URL,
      composeModel: env.AFARA_COMPOSE_MODEL,
      composeKey: env.AFARA_COMPOSE_KEY,
    },
    demo: false,
  };
}

// Builds the provider lists from config. Order = cheapest first.
export function buildProviders(config) {
  const p = config.providers;
  const translators = [];
  const detectors = [];
  let transcriber = null;
  let composer = null;

  if (p.workerUrl) {
    const worker = createWorkerProvider({ url: p.workerUrl, token: p.workerToken });
    translators.push(worker);
    detectors.push(worker);
    transcriber = worker;
  }
  if (p.libreUrl) {
    const libre = createLibreTranslateProvider({ url: p.libreUrl, apiKey: p.libreKey });
    translators.push(libre);
    detectors.push(libre);
  }
  if (p.composeUrl && p.composeModel) {
    composer = createComposeProvider({ url: p.composeUrl, model: p.composeModel, apiKey: p.composeKey });
  }

  if (!translators.length) {
    // Demo mode: no real models configured. Output is tagged, not translated.
    config.demo = true;
    const mock = createMockProvider();
    translators.push(mock);
    detectors.push(mock);
    transcriber = mock;
    composer ??= createMockComposer();
  }
  return { translators, detectors, transcriber, composer };
}
