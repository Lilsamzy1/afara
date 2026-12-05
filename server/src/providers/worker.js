// Afara model worker provider: the Python service in /worker that runs the
// free open models (MADLAD-400 for translation, Whisper for speech, Lingua for
// language detection) on your own GPU server.

export function createWorkerProvider({ url, token, timeoutMs = 120000 }) {
  // The long default covers a cold start: a sleeping GPU container can take a minute or two to load the models.
  const base = url.replace(/\/+$/, '');
  const auth = token ? { authorization: `Bearer ${token}` } : {};
  let supported = null;

  async function request(path, init) {
    const res = await fetch(`${base}${path}`, { ...init, headers: { ...auth, ...init.headers }, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) {
      let reason = '';
      try {
        const body = await res.json();
        reason = body?.error?.code ? ` (${body.error.code})` : '';
      } catch {}
      throw new Error(`worker ${path.split('?')[0]} returned ${res.status}${reason}`);
    }
    return res.json();
  }

  async function loadLanguages() {
    if (supported) return supported;
    const data = await request('/languages', { method: 'GET', headers: {} });
    supported = new Set(data.languages);
    return supported;
  }

  return {
    name: 'worker',
    async warm() {
      await fetch(`${base}/health`, { signal: AbortSignal.timeout(2500) }).catch(() => {});
    },
    capabilities: { translate: true, detect: true, transcribe: true },
    async supports(source, target) {
      const langs = await loadLanguages();
      return langs.has(target) && (source === 'auto' || langs.has(source));
    },
    async translate({ text, source, target }) {
      const data = await request('/translate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, source, target }),
      });
      if (typeof data.text !== 'string') throw new Error('worker: no text in /translate response');
      return { text: data.text };
    },
    async detect(text) {
      const data = await request('/detect', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (!data.language) throw new Error('worker: no language in /detect response');
      return { language: data.language, confidence: data.confidence ?? 0 };
    },
    async transcribe({ pcm, sampleRate, language }) {
      const q = new URLSearchParams({ sample_rate: String(sampleRate) });
      if (language && language !== 'auto') q.set('language', language);
      const data = await request(`/transcribe?${q}`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: pcm,
      });
      return { text: (data.text ?? '').trim(), language: data.language };
    },
  };
}
