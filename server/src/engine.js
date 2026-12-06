import { isSupported } from './languages.js';

// The engine picks the right provider for each language pair and runs the
// fan-out to up to 5 target languages in parallel.
//
// Providers are tried in the order given (cheapest first). A provider that does
// not support a pair, or fails, is skipped and the next one is tried.

export class EngineError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function createEngine({ translators = [], detectors = [], transcriber = null, composer = null, log = () => {} }) {
  async function supports(provider, source, target) {
    try {
      return await provider.supports(source, target);
    } catch (e) {
      log(`provider ${provider.name} languages check failed: ${e.message}`);
      return false;
    }
  }

  async function detect(text) {
    for (const p of detectors) {
      try {
        const r = await p.detect(text);
        if (r?.language) return { language: normalize(r.language), confidence: r.confidence ?? 0 };
      } catch (e) {
        log(`detect via ${p.name} failed: ${e.message}`);
      }
    }
    throw new EngineError('detect_failed', 'Could not detect the input language. Set the source language instead.');
  }

  // Recent translations, so the same text (retyped, or checked again) comes back at once.
  const cache = new Map();
  async function translateOne(text, source, target) {
    const key = `${source}>${target}:${text}`;
    if (cache.has(key)) return cache.get(key);
    const r = await translateUncached(text, source, target);
    if (r) {
      cache.set(key, r);
      if (cache.size > 500) cache.delete(cache.keys().next().value);
    }
    return r;
  }

  async function translateUncached(text, source, target) {
    for (const p of translators) {
      if (!(await supports(p, source, target))) continue;
      try {
        const r = await p.translate({ text, source, target });
        return { text: r.text, provider: p.name };
      } catch (e) {
        log(`translate ${source}>${target} via ${p.name} failed: ${e.message}`);
      }
    }
    return null;
  }

  async function translateMany({ text, source = 'auto', targets }) {
    let src = source;
    let detected;
    if (src === 'auto') {
      detected = await detect(text);
      src = detected.language;
    }
    if (!isSupported(src)) throw new EngineError('unsupported_source', `The input language "${src}" is not supported yet.`);

    const out = {};
    const errors = {};
    await Promise.all(
      targets.map(async (target) => {
        if (target === src) {
          out[target] = text;
          return;
        }
        const r = await translateOne(text, src, target);
        if (r) out[target] = r.text;
        else errors[target] = 'no_provider';
      }),
    );
    const result = { source: src, out };
    if (detected) result.detected = detected;
    if (Object.keys(errors).length) result.errors = errors;
    return result;
  }

  async function transcribe(args) {
    if (!transcriber) throw new EngineError('no_speech', 'Server speech-to-text is not configured.');
    const r = await transcriber.transcribe(args);
    return { text: r.text ?? '', language: r.language ? normalize(r.language) : undefined };
  }

  async function compose({ instruction, language, style }) {
    if (!composer) throw new EngineError('no_compose', 'Compose mode is not configured on this server.');
    return composer.compose({ instruction, language, style });
  }

  // Fire-and-forget wake-up for providers that sleep when idle.
  async function warm() {
    const ps = [...new Set([...translators, ...detectors, transcriber].filter(Boolean))];
    await Promise.all(ps.filter((p) => typeof p.warm === 'function').map((p) => p.warm().catch(() => {})));
  }

  return {
    warm,
    detect,
    translateMany,
    transcribe,
    compose,
    hasSpeech: Boolean(transcriber),
    hasCompose: Boolean(composer),
    providerNames: [...new Set([...translators, ...detectors, transcriber, composer].filter(Boolean).map((p) => p.name))],
  };
}

// "en-US" -> "en", "zh-Hans" -> "zh"
function normalize(code) {
  return String(code).toLowerCase().split(/[-_]/)[0];
}
