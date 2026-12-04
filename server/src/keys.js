import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// Free API keys, signed with AFARA_SECRET. Nothing is stored: a key is valid
// when its signature checks out, so keys work across restarts and across
// serverless instances. Revoke a key by adding its id to AFARA_REVOKED_KEYS.
export class SignedKeys {
  constructor(secret, revoked = []) {
    this.secret = secret;
    this.revoked = new Set(revoked);
  }

  #sign(id) {
    return createHmac('sha256', this.secret).update(`key:${id}`).digest('hex').slice(0, 40);
  }

  create() {
    const id = randomBytes(8).toString('hex');
    return `afk_${id}${this.#sign(id)}`;
  }

  verify(key) {
    const m = /^afk_([0-9a-f]{16})([0-9a-f]{40})$/.exec(typeof key === 'string' ? key : '');
    if (!m || this.revoked.has(m[1])) return false;
    const expected = Buffer.from(this.#sign(m[1]));
    const given = Buffer.from(m[2]);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  // Stable id for rate limiting; it is part of the key, never the secret part.
  id(key) {
    return `key:${key.slice(4, 20)}`;
  }
}

// Token bucket: `perMinute` requests a minute, refilled smoothly.
export class RateLimiter {
  constructor() {
    this.buckets = new Map();
    this.sweep = setInterval(() => this.cleanup(), 60_000);
    this.sweep.unref();
  }

  // `burst` is the bucket size (defaults to one minute's worth).
  take(id, perMinute, burst = perMinute, now = Date.now()) {
    let b = this.buckets.get(id);
    if (!b) {
      b = { tokens: burst, last: now };
      this.buckets.set(id, b);
    }
    const refill = ((now - b.last) / 60_000) * perMinute;
    b.tokens = Math.min(burst, b.tokens + refill);
    b.last = now;
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return { ok: true, remaining: Math.floor(b.tokens), retryAfter: 0 };
    }
    const retryAfter = Math.ceil(((1 - b.tokens) / perMinute) * 60);
    return { ok: false, remaining: 0, retryAfter };
  }

  cleanup(now = Date.now()) {
    for (const [id, b] of this.buckets) if (now - b.last > 2 * 60 * 60_000) this.buckets.delete(id);
  }

  stop() {
    clearInterval(this.sweep);
  }
}

// Daily server-side voice allowance (seconds of audio), reset at 00:00 UTC.
export class VoiceBudget {
  constructor(secondsPerDay) {
    this.secondsPerDay = secondsPerDay;
    this.used = new Map();
  }

  #today() {
    return new Date().toISOString().slice(0, 10);
  }

  remaining(id) {
    const u = this.used.get(id);
    if (!u || u.day !== this.#today()) return this.secondsPerDay;
    return Math.max(0, this.secondsPerDay - u.seconds);
  }

  add(id, seconds) {
    const day = this.#today();
    const u = this.used.get(id);
    if (!u || u.day !== day) this.used.set(id, { day, seconds });
    else u.seconds += seconds;
  }
}

// Short-lived signed tokens so browsers can open the WebSocket without putting
// a long-term API key in the URL.
export class StreamTokens {
  constructor(secret) {
    this.secret = secret || randomBytes(32).toString('hex');
  }

  issue(subject, ttlSeconds = 300) {
    const payload = Buffer.from(JSON.stringify({ sub: subject, exp: Date.now() + ttlSeconds * 1000 })).toString('base64url');
    const sig = createHmac('sha256', this.secret).update(payload).digest('base64url');
    return `${payload}.${sig}`;
  }

  verify(token) {
    if (typeof token !== 'string' || !token.includes('.')) return null;
    const [payload, sig] = token.split('.');
    const expected = createHmac('sha256', this.secret).update(payload).digest();
    let given;
    try {
      given = Buffer.from(sig, 'base64url');
    } catch {
      return null;
    }
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      if (typeof data.exp !== 'number' || data.exp < Date.now()) return null;
      return data.sub;
    } catch {
      return null;
    }
  }
}
