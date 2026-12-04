// Mock provider for local development and tests. It does not translate:
// it tags text with the target language so every code path can be exercised
// without models. Never use it in production.

export function createMockProvider({ transcripts = [] } = {}) {
  let next = 0;
  return {
    name: 'mock',
    capabilities: { translate: true, detect: true, transcribe: true },
    supports() {
      return true;
    },
    async translate({ text, target }) {
      return { text: `[${target}] ${text}` };
    },
    async detect(text) {
      if (/[぀-ヿ一-鿿]/.test(text)) return { language: 'ja', confidence: 0.9 };
      if (/[ẹọṣẸỌṢ]/.test(text)) return { language: 'yo', confidence: 0.9 };
      if (/\b(le|la|les|je|nous|vous|est)\b/i.test(text)) return { language: 'fr', confidence: 0.6 };
      if (/\b(el|los|las|yo|quiero|es)\b/i.test(text)) return { language: 'es', confidence: 0.6 };
      return { language: 'en', confidence: 0.5 };
    },
    async transcribe({ language }) {
      const text = transcripts.length ? transcripts[next++ % transcripts.length] : 'mock speech';
      return { text, language: language && language !== 'auto' ? language : 'en' };
    },
  };
}

export function createMockComposer() {
  return {
    name: 'mock-compose',
    async compose({ instruction, language }) {
      return { text: `Draft (${language}): ${instruction}` };
    },
  };
}
