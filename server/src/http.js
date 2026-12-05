export class HttpError extends Error {
  constructor(status, code, message, headers = {}, detail) {
    super(message);
    this.status = status;
    this.code = code;
    this.headers = headers;
    this.detail = detail; // short technical reason, safe to show (no user text)
  }
}

export const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, accept, mcp-protocol-version, mcp-session-id',
  'access-control-expose-headers': 'x-ratelimit-limit, x-ratelimit-remaining, retry-after',
  'access-control-max-age': '600',
};

export function sendJson(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
    ...CORS_HEADERS,
    ...headers,
  });
  res.end(payload);
}

export function sendError(res, err) {
  if (err instanceof HttpError) {
    const error = { code: err.code, message: err.message };
    if (err.detail) error.detail = err.detail;
    sendJson(res, err.status, { error }, err.headers);
  } else {
    sendJson(res, 500, { error: { code: 'internal', message: 'Something went wrong on the server.' } });
  }
}

export function readJson(req, limitBytes = 64 * 1024, { allowArray = false } = {}) {
  return new Promise((resolve, reject) => {
    const type = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (type !== 'application/json') {
      reject(new HttpError(415, 'bad_content_type', 'Send the body as application/json.'));
      req.resume();
      return;
    }
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > limitBytes) {
        failed = true;
        reject(new HttpError(413, 'body_too_large', `The request body must be under ${limitBytes} bytes.`));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (failed) return;
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null');
        if (body === null || typeof body !== 'object' || (Array.isArray(body) && !allowArray)) {
          reject(new HttpError(400, 'bad_json', 'The body must be a JSON object.'));
          return;
        }
        resolve(body);
      } catch {
        reject(new HttpError(400, 'bad_json', 'The body is not valid JSON.'));
      }
    });
    req.on('error', (e) => {
      if (!failed) reject(e);
    });
  });
}

export function readRaw(req, limitBytes) {
  return new Promise((resolve, reject) => {
    const type = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (type !== 'application/octet-stream') {
      reject(new HttpError(415, 'bad_content_type', 'Send audio as application/octet-stream (16-bit mono PCM).'));
      req.resume();
      return;
    }
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > limitBytes) {
        failed = true;
        reject(new HttpError(413, 'body_too_large', `Audio must be under ${limitBytes} bytes. Send one phrase at a time.`));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!failed) resolve(Buffer.concat(chunks));
    });
    req.on('error', (e) => {
      if (!failed) reject(e);
    });
  });
}
