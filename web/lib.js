// Pure helpers for Afara Web. No DOM access, so they can be tested in Node.

export const MAX_TARGETS = 5;

// Browser speech-recognition locales for languages where browsers commonly have a
// recognizer. Languages missing here use the Afara server for dictation.
export const SPEECH_LOCALES = {
  en: 'en-US', fr: 'fr-FR', es: 'es-ES', ja: 'ja-JP', pt: 'pt-BR', de: 'de-DE', it: 'it-IT',
  nl: 'nl-NL', ru: 'ru-RU', uk: 'uk-UA', pl: 'pl-PL', tr: 'tr-TR', ar: 'ar-SA', hi: 'hi-IN',
  zh: 'zh-CN', ko: 'ko-KR', vi: 'vi-VN', id: 'id-ID', sw: 'sw-KE', af: 'af-ZA', zu: 'zu-ZA',
};

// Toggle a target language, keeping order and the 5-language limit.
// Returns { targets, error } where error explains why nothing changed.
export function toggleTarget(targets, code, max = MAX_TARGETS) {
  if (targets.includes(code)) return { targets: targets.filter((t) => t !== code), error: null };
  if (targets.length >= max) return { targets, error: `You can pick up to ${max} languages.` };
  return { targets: [...targets, code], error: null };
}

// Sentence end in Latin scripts or a Japanese/Chinese full stop.
export function endsSentence(text) {
  return /[.!?。！？]\s*$/.test(text);
}

// Typing mode waits for a short pause, or translates at once after a sentence end.
export function typingDelay(text, pauseMs = 250) {
  return endsSentence(text) ? 0 : pauseMs;
}

// Downsample Float32 audio at `fromRate` to 16 kHz 16-bit PCM by averaging.
export function toPcm16(input, fromRate, toRate = 16000) {
  if (fromRate < toRate) throw new Error('Sample rate must be at least 16 kHz.');
  const ratio = fromRate / toRate;
  const outLength = Math.floor(input.length / ratio);
  const out = new Int16Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    const v = Math.max(-1, Math.min(1, sum / Math.max(1, end - start)));
    out[i] = v < 0 ? Math.round(v * 32768) : Math.round(v * 32767);
  }
  return out;
}

// "en-US" -> "en"
export function baseLang(code) {
  return String(code || '').toLowerCase().split(/[-_]/)[0];
}

// The dictation route for a given input language.
// 'browser' = the browser's own recognizer (free, on the device); 'server' = Afara server.
export function dictationRoute(source, hasBrowserSpeech) {
  if (hasBrowserSpeech && source !== 'auto' && SPEECH_LOCALES[source]) return 'browser';
  return 'server';
}

// Text for "Copy all": one labelled block per language.
export function copyAllText(results, names) {
  return Object.entries(results)
    .filter(([, text]) => typeof text === 'string' && text)
    .map(([code, text]) => `${names[code] ?? code}:\n${text}`)
    .join('\n\n');
}

// Cuts a stream of 16-bit PCM into spoken phrases: a phrase ends after a pause
// (endSilenceMs) or when it gets long (maxMs). Silence before speech is dropped,
// apart from a short lead-in. `onPhrase(Int16Array)` gets each finished phrase.
export class PhraseCutter {
  constructor({ sampleRate = 16000, speechRms = 600, minRms = 150, endSilenceMs = 500, maxMs = 7000, preRollMs = 300, onPhrase, onStart }) {
    Object.assign(this, { sampleRate, speechRms, minRms, endSilenceMs, maxMs, preRollMs, onPhrase, onStart });
    this.reset();
  }

  reset() {
    this.chunks = [];
    this.length = 0;
    this.speech = false;
    this.silenceMs = 0;
    this.speechMs = 0;
  }

  push(samples) {
    this.chunks.push(samples);
    this.length += samples.length;
    const frame = Math.max(1, Math.floor(this.sampleRate * 0.02));
    for (let start = 0; start < samples.length; start += frame) {
      const end = Math.min(samples.length, start + frame);
      let sum = 0;
      for (let i = start; i < end; i++) sum += samples[i] * samples[i];
      const rms = Math.sqrt(sum / (end - start));
      const ms = ((end - start) / this.sampleRate) * 1000;
      // The speech threshold follows the room: a little above the background noise, never below a floor.
      if (!this.speech) this.noise = this.noise === undefined ? rms : this.noise * 0.95 + rms * 0.05;
      const threshold = Math.max(this.minRms, Math.min(this.speechRms, (this.noise ?? 0) * 3));
      if (rms >= threshold) {
        if (!this.speech) this.onStart?.();
        this.speech = true;
        this.heardSpeech = true;
        this.silenceMs = 0;
      } else if (this.speech) {
        this.silenceMs += ms;
      }
      if (this.speech) this.speechMs += ms;
    }
    if (!this.speech) {
      const keep = Math.floor((this.preRollMs / 1000) * this.sampleRate);
      while (this.length > keep && this.chunks.length > 1) this.length -= this.chunks.shift().length;
      return;
    }
    if (this.silenceMs >= this.endSilenceMs || this.speechMs >= this.maxMs) this.flush();
  }

  // Ends the current phrase now (for example when the user taps stop).
  flush() {
    const hadSpeech = this.speech;
    const out = new Int16Array(this.length);
    let o = 0;
    for (const c of this.chunks) {
      out.set(c, o);
      o += c.length;
    }
    this.reset();
    if (hadSpeech && out.length) this.onPhrase(out);
  }
}
