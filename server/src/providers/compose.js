// Compose provider: turns a spoken or typed instruction ("write an email about...")
// into finished text. It talks to any OpenAI-compatible chat endpoint, so a free
// self-hosted open model (for example through Ollama or vLLM) works.

import { languageName } from '../languages.js';

export function createComposeProvider({ url, model, apiKey, timeoutMs = 60000 }) {
  const base = url.replace(/\/+$/, '');
  return {
    name: 'compose',
    async compose({ instruction, language, style }) {
      const lang = languageName(language);
      const tone = style === 'literal' ? 'plain and direct' : 'natural and friendly';
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model,
          temperature: 0.4,
          messages: [
            {
              role: 'system',
              content:
                `You write text for the user. Follow their instruction and reply with only the finished text, ` +
                `written in ${lang}, in a ${tone} tone. Do not add notes, headings about the task, or quotation marks around the whole text.`,
            },
            { role: 'user', content: instruction },
          ],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`compose endpoint returned ${res.status}`);
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content;
      if (typeof text !== 'string' || !text.trim()) throw new Error('compose endpoint returned no text');
      return { text: text.trim() };
    },
  };
}
