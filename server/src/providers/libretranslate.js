// LibreTranslate provider (open source, self-hostable): https://github.com/LibreTranslate/LibreTranslate
// Used for text translation and language detection. It has no speech-to-text.

export function createLibreTranslateProvider({ url, apiKey, timeoutMs = 15000 }) {
  const base = url.replace(/\/+$/, '');
  let supported = null; // Set of codes, loaded lazily from /languages

  async function post(path, body) {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(apiKey ? { ...body, api_key: apiKey } : body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`libretranslate ${path} returned ${res.status}`);
    return res.json();
  }

  async function loadLanguages() {
    if (supported) return supported;
    const res = await fetch(`${base}/languages`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`libretranslate /languages returned ${res.status}`);
    const list = await res.json();
    supported = new Set(list.map((l) => l.code));
    return supported;
  }

  return {
    name: 'libretranslate',
    capabilities: { translate: true, detect: true, transcribe: false },
    async supports(source, target) {
      const langs = await loadLanguages();
      return langs.has(target) && (source === 'auto' || langs.has(source));
    },
    async translate({ text, source, target }) {
      const data = await post('/translate', { q: text, source: source || 'auto', target, format: 'text' });
      if (typeof data.translatedText !== 'string') throw new Error('libretranslate: no translatedText');
      return { text: data.translatedText };
    },
    async detect(text) {
      const data = await post('/detect', { q: text });
      const top = Array.isArray(data) ? data[0] : null;
      if (!top?.language) throw new Error('libretranslate: no detection result');
      // LibreTranslate reports confidence from 0 to 100.
      return { language: top.language, confidence: Math.min(1, (top.confidence ?? 0) / 100) };
    },
  };
}
