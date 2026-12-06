import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';

import { CORS_HEADERS, HttpError, readJson, readRaw, sendError, sendJson } from './http.js';
import { RateLimiter, SignedKeys, StreamTokens, VoiceBudget } from './keys.js';
import { EngineError } from './engine.js';
import { LANGUAGES, isSupported, matchCommand } from './languages.js';
import { StreamSession, validateTargets } from './stream.js';
import { upgrade } from './ws.js';
import { handleMcp } from './mcp.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.zip': 'application/zip',
};

export function createApp(config, engine) {
  const log = config.log ?? (() => {});
  const tokens = new StreamTokens(config.secret);
  const keys = new SignedKeys(tokens.secret, config.revokedKeys);
  const limiter = new RateLimiter();
  const voice = new VoiceBudget(config.voiceSecondsPerDay);
  const webRoot = config.webDir ? resolve(config.webDir) : null;

  function clientIp(req) {
    if (config.trustProxy) {
      const fwd = req.headers['x-forwarded-for'];
      if (typeof fwd === 'string' && fwd) return fwd.split(',')[0].trim();
    }
    return req.socket.remoteAddress ?? 'unknown';
  }

  // Works out who is calling and applies their rate limit.
  function identify(req) {
    const header = req.headers.authorization;
    if (header) {
      const m = /^Bearer\s+(\S+)$/i.exec(header);
      if (!m || !keys.verify(m[1])) throw new HttpError(401, 'bad_key', 'This API key is not valid.');
      return { id: keys.id(m[1]), perMinute: config.rateLimit.keyPerMinute };
    }
    if (!config.allowAnonymous) throw new HttpError(401, 'key_required', 'Send your free API key as "Authorization: Bearer <key>".');
    return { id: `ip:${clientIp(req)}`, perMinute: config.rateLimit.anonPerMinute };
  }

  function limit(who) {
    const r = limiter.take(who.id, who.perMinute);
    const headers = { 'x-ratelimit-limit': String(who.perMinute), 'x-ratelimit-remaining': String(r.remaining) };
    if (!r.ok) {
      throw new HttpError(429, 'rate_limited', 'Too many requests. Wait a moment and try again.', { ...headers, 'retry-after': String(r.retryAfter) });
    }
    return headers;
  }

  function requireText(value, field, max) {
    if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, 'bad_request', `"${field}" must be a non-empty string.`);
    if (value.length > max) throw new HttpError(400, 'text_too_long', `"${field}" must be at most ${max} characters.`);
    return value;
  }

  function requireSource(value) {
    const source = value ?? 'auto';
    if (source !== 'auto' && !isSupported(source)) throw new HttpError(400, 'bad_source', `Source language "${source}" is not supported.`);
    return source;
  }

  function requireTargets(value) {
    const err = validateTargets(value, config.maxTargets);
    if (err) throw new HttpError(400, 'bad_targets', err);
    return value;
  }

  const routes = {
    'GET /health': async () => ({
      ok: true,
      demo: config.demo,
      providers: engine.providerNames,
      speech: engine.hasSpeech,
      compose: engine.hasCompose,
      stream: !config.serverless,
    }),

    'GET /v1/languages': async () => ({ languages: LANGUAGES, maxTargets: config.maxTargets }),

    'GET /v1/warm': async () => {
      // Wakes the model server (it sleeps when idle) so the first translation is quick.
      await engine.warm(); // awaited: a serverless function can freeze before an unawaited request leaves
      return { ok: true };
    },

    'POST /v1/keys': async (req) => {
      await readJson(req);
      // Key creation is limited per IP so nobody can mint keys in bulk.
      const perHour = config.rateLimit.keysPerHourPerIp;
      const r = limiter.take(`keys:${clientIp(req)}`, perHour / 60, perHour);
      if (!r.ok) throw new HttpError(429, 'rate_limited', 'Too many keys created from this address. Try again later.', { 'retry-after': String(r.retryAfter) });
      const key = keys.create();
      return {
        key,
        limits: { requestsPerMinute: config.rateLimit.keyPerMinute, voiceSecondsPerDay: config.voiceSecondsPerDay },
        note: 'Store this key now. Afara does not keep a copy and cannot show it again.',
      };
    },

    'POST /v1/detect': async (req, who) => {
      const body = await readJson(req);
      const text = requireText(body.text, 'text', config.maxTextChars);
      return engine.detect(text);
    },

    'POST /v1/translate': async (req) => {
      const body = await readJson(req);
      const text = requireText(body.text, 'text', config.maxTextChars);
      const source = requireSource(body.source);
      const targets = requireTargets(body.targets);
      return engine.translateMany({ text, source, targets, style: body.style === 'literal' ? 'literal' : 'natural' });
    },

    'POST /v1/backtranslate': async (req) => {
      const body = await readJson(req);
      const text = requireText(body.text, 'text', config.maxTextChars);
      const source = requireSource(body.source);
      if (!isSupported(body.target)) throw new HttpError(400, 'bad_target', '"target" must be a supported language code.');
      const r = await engine.translateMany({ text, source, targets: [body.target] });
      if (r.out[body.target] === undefined) throw new HttpError(502, 'no_provider', 'No translation model is available for this pair.');
      return { source: r.source, target: body.target, text: r.out[body.target] };
    },

    'POST /v1/compose': async (req) => {
      const body = await readJson(req);
      const instruction = requireText(body.instruction, 'instruction', 2000);
      let source = requireSource(body.source);
      const targets = requireTargets(body.targets);
      const style = body.style === 'literal' ? 'literal' : 'natural';
      if (source === 'auto') source = (await engine.detect(instruction)).language;
      if (!isSupported(source)) throw new HttpError(400, 'unsupported_source', `The input language "${source}" is not supported yet.`);
      const draft = await engine.compose({ instruction, language: source, style });
      const r = await engine.translateMany({ text: draft.text, source, targets, style });
      return { source, draft: draft.text, out: r.out, ...(r.errors ? { errors: r.errors } : {}) };
    },

    // One spoken phrase per request (16-bit mono PCM). Works on serverless hosts
    // that cannot keep a WebSocket open.
    'POST /v1/transcribe': async (req, who, url) => {
      if (!engine.hasSpeech) throw new HttpError(501, 'no_speech', 'Server speech-to-text is not configured.');
      const q = url.searchParams;
      const source = requireSource(q.get('source') ?? 'auto');
      const targets = q.get('targets') ? requireTargets(q.get('targets').split(',')) : [];
      const sampleRate = Number(q.get('sampleRate') ?? 16000);
      if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 48000) {
        throw new HttpError(400, 'bad_sample_rate', 'sampleRate must be a whole number between 8000 and 48000.');
      }
      if (voice.remaining(who.id) <= 0) {
        throw new HttpError(429, 'voice_limit', "Today's free server voice time is used up. On-device dictation still works.");
      }
      let pcm = await readRaw(req, config.maxAudioBytes);
      if (pcm.length % 2) pcm = pcm.subarray(0, pcm.length - 1);
      voice.add(who.id, pcm.length / 2 / sampleRate);
      let heard;
      try {
        heard = await engine.transcribe({ pcm, sampleRate, language: source });
      } catch (e) {
        if (e instanceof EngineError) throw e;
        log(`transcribe failed: ${e.message}`);
        throw new HttpError(502, 'speech_failed', 'That phrase could not be heard clearly. Try saying it again.', {}, String(e.message).slice(0, 200));
      }
      const lang = source !== 'auto' ? source : heard.language && isSupported(heard.language) ? heard.language : null;
      if (!heard.text) return { lang, text: '' };
      if (!targets.length) return { lang, text: heard.text };
      const command = matchCommand(lang, heard.text);
      if (command) return { lang, text: heard.text, command };
      const r = await engine.translateMany({ text: heard.text, source: lang ?? 'auto', targets });
      return { lang: r.source, text: heard.text, out: r.out, ...(r.errors ? { errors: r.errors } : {}) };
    },

    'POST /v1/stream-token': async (req, who) => {
      await readJson(req);
      if (!engine.hasSpeech) throw new HttpError(501, 'no_speech', 'Server speech-to-text is not configured.');
      return {
        token: tokens.issue(who.id, 300),
        expiresIn: 300,
        voiceSecondsLeftToday: Math.floor(voice.remaining(who.id)),
      };
    },
  };

  async function serveStatic(req, res, pathname) {
    if (!webRoot || (req.method !== 'GET' && req.method !== 'HEAD')) return false;
    let rel;
    try {
      rel = decodeURIComponent(pathname);
    } catch {
      return false;
    }
    if (rel.endsWith('/')) rel += 'index.html';
    else if (!extname(rel)) rel += '.html'; // clean URLs, as on Vercel: /app serves app.html
    const file = normalize(join(webRoot, rel));
    if (file !== webRoot && !file.startsWith(webRoot + sep)) return false;
    try {
      const s = await stat(file);
      if (!s.isFile()) return false;
      const body = await readFile(file);
      res.writeHead(200, {
        'content-type': MIME[extname(file)] ?? 'application/octet-stream',
        'content-length': body.length,
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'cache-control': extname(file) === '.html' ? 'no-cache' : 'public, max-age=3600',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
      return true;
    } catch {
      return false;
    }
  }

  const handler = async (req, res) => {
    const started = Date.now();
    const url = new URL(req.url, 'http://localhost');
    const { pathname } = url;
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, CORS_HEADERS);
        res.end();
        return;
      }
      if (pathname === '/mcp') {
        // MCP connector for AI agents (Streamable HTTP, stateless, JSON replies).
        if (req.method !== 'POST') {
          throw new HttpError(405, 'method_not_allowed', 'This MCP server takes POST requests only.', { allow: 'POST, OPTIONS' });
        }
        const who = identify(req);
        const headers = limit(who);
        const payload = await readJson(req, 256 * 1024, { allowArray: true });
        const r = await handleMcp(payload, { engine, config });
        if (r.body === null) {
          res.writeHead(202, { ...CORS_HEADERS, ...headers });
          res.end();
        } else {
          sendJson(res, r.status, r.body, headers);
        }
        return;
      }
      const route = routes[`${req.method} ${pathname}`];
      if (route) {
        const open = ['/health', '/v1/languages', '/v1/keys', '/v1/warm'].includes(pathname);
        let headers = {};
        let who = null;
        if (!open) {
          who = identify(req);
          headers = limit(who);
        }
        const body = await route(req, who, url);
        sendJson(res, 200, body, headers);
      } else if (!(await serveStatic(req, res, pathname))) {
        throw new HttpError(404, 'not_found', 'No such endpoint.');
      }
    } catch (err) {
      if (err instanceof EngineError) {
        const status = err.code === 'no_compose' || err.code === 'no_speech' ? 501 : 422;
        sendError(res, new HttpError(status, err.code, err.message));
      } else {
        if (!(err instanceof HttpError)) log(`error on ${req.method} ${pathname}: ${err.stack ?? err}`);
        sendError(res, err);
      }
    } finally {
      // Only method, path, status and timing are logged. Never text or audio.
      log(`${req.method} ${pathname} ${res.statusCode} ${Date.now() - started}ms`);
    }
  };

  const server = createServer(handler);

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== '/v1/stream') {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      return;
    }
    const subject = tokens.verify(url.searchParams.get('token'));
    if (!subject) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      return;
    }
    const ws = upgrade(req, socket, head, { maxMessageBytes: config.stream.maxMessageBytes });
    if (!ws) return;
    new StreamSession(ws, { engine, identity: subject, voiceBudget: voice, config, log });
  });

  server.on('close', () => limiter.stop());

  return { server, handler, keys, limiter, voice, tokens };
}
