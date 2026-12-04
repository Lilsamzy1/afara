// One live dictation or compose session over a WebSocket.
//
// Client -> server:
//   {"type":"start","source":"auto","targets":["es","fr"],"style":"natural","mode":"dictate","sampleRate":16000}
//   binary frames: 16-bit little-endian mono PCM at `sampleRate`
//   {"type":"stop"}
// Server -> client:
//   {"type":"ready"}
//   {"type":"draft","seg":1,"lang":"en","source":"I want to","out":{"es":"Quiero"}}
//   {"type":"final","seg":1,"lang":"en","source":"I want to help.","out":{"es":"...","fr":"..."}}
//   {"type":"command","seg":2,"name":"new_line"}
//   {"type":"heard","seg":1,"text":"..."}                   (compose mode, while listening)
//   {"type":"compose","lang":"en","source":"<draft>","out":{...}} (compose mode, after stop)
//   {"type":"error","code":"...","message":"..."}
//   {"type":"done"}

import { isSupported, matchCommand } from './languages.js';

export function validateTargets(targets, maxTargets) {
  if (!Array.isArray(targets) || targets.length < 1 || targets.length > maxTargets) {
    return `Choose between 1 and ${maxTargets} target languages.`;
  }
  if (new Set(targets).size !== targets.length) return 'Target languages must not repeat.';
  const bad = targets.find((t) => !isSupported(t));
  if (bad !== undefined) return `Target language "${bad}" is not supported.`;
  return null;
}

export class StreamSession {
  constructor(ws, { engine, identity, voiceBudget, config, log = () => {} }) {
    this.ws = ws;
    this.engine = engine;
    this.identity = identity;
    this.voiceBudget = voiceBudget;
    this.cfg = config.stream;
    this.maxTargets = config.maxTargets;
    this.log = log;

    this.started = false;
    this.stopped = false;
    this.closed = false;
    this.seg = 0;
    this.lastFinalSent = 0;
    this.queue = Promise.resolve();
    this.instruction = [];
    this.resetSegment();

    ws.on('message', (data, isBinary) => (isBinary ? this.onAudio(data) : this.onControl(data)));
    ws.on('close', () => {
      this.closed = true;
    });
  }

  resetSegment() {
    this.chunks = [];
    this.bytes = 0;
    this.speech = false;
    this.silenceMs = 0;
    this.segmentMs = 0;
    this.lastDraftAt = 0;
    this.leftover = null;
  }

  send(obj) {
    if (!this.closed) this.ws.sendJson(obj);
  }

  fail(code, message) {
    this.send({ type: 'error', code, message });
  }

  onControl(text) {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return this.fail('bad_message', 'Control messages must be JSON.');
    }
    if (msg?.type === 'start') return this.start(msg);
    if (msg?.type === 'stop') return this.stop();
    this.fail('bad_message', 'Unknown message type.');
  }

  start(msg) {
    if (this.started) return this.fail('already_started', 'This session has already started.');
    if (!this.engine.hasSpeech) {
      this.fail('no_speech', 'Server speech-to-text is not configured. Use on-device dictation instead.');
      return this.ws.close(1011, 'no speech');
    }
    const source = msg.source ?? 'auto';
    if (source !== 'auto' && !isSupported(source)) return this.fail('bad_source', `Source language "${source}" is not supported.`);
    const targetError = validateTargets(msg.targets, this.maxTargets);
    if (targetError) return this.fail('bad_targets', targetError);
    const mode = msg.mode ?? 'dictate';
    if (mode !== 'dictate' && mode !== 'compose') return this.fail('bad_mode', 'Mode must be "dictate" or "compose".');
    if (mode === 'compose' && !this.engine.hasCompose) return this.fail('no_compose', 'Compose mode is not configured on this server.');
    const sampleRate = msg.sampleRate ?? 16000;
    if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 48000) {
      return this.fail('bad_sample_rate', 'sampleRate must be a whole number between 8000 and 48000.');
    }
    if (this.voiceBudget.remaining(this.identity) <= 0) {
      this.fail('voice_limit', 'Today\'s free server voice time is used up. On-device dictation still works.');
      return this.ws.close(1008, 'voice limit');
    }
    Object.assign(this, { source, targets: msg.targets, style: msg.style === 'literal' ? 'literal' : 'natural', mode, sampleRate });
    this.started = true;
    this.send({ type: 'ready' });
  }

  onAudio(buf) {
    if (!this.started) return this.fail('not_started', 'Send a start message before audio.');
    if (this.stopped) return;
    if (this.leftover) {
      buf = Buffer.concat([this.leftover, buf]);
      this.leftover = null;
    }
    if (buf.length % 2) {
      this.leftover = buf.subarray(buf.length - 1);
      buf = buf.subarray(0, buf.length - 1);
    }
    if (!buf.length) return;

    const seconds = buf.length / 2 / this.sampleRate;
    if (this.voiceBudget.remaining(this.identity) <= 0) {
      this.fail('voice_limit', 'Today\'s free server voice time is used up. On-device dictation still works.');
      this.stop();
      return;
    }
    this.voiceBudget.add(this.identity, seconds);

    this.chunks.push(buf);
    this.bytes += buf.length;
    this.updateVad(buf);

    if (!this.speech) {
      // Keep only a short lead-in before speech starts.
      this.trimTo(Math.floor(this.cfg.preRollMs / 1000 * this.sampleRate) * 2);
      return;
    }
    this.segmentMs += seconds * 1000;
    if (this.silenceMs >= this.cfg.endSilenceMs || this.segmentMs >= this.cfg.maxSegmentMs) {
      this.finalizeSegment();
      return;
    }
    const now = Date.now();
    if (this.mode === 'dictate' && !this.draftBusy && now - this.lastDraftAt >= this.cfg.draftIntervalMs) {
      this.lastDraftAt = now;
      this.draft(Buffer.concat(this.chunks), this.seg + 1);
    }
  }

  updateVad(buf) {
    const frame = Math.max(1, Math.floor(this.sampleRate * 0.02)); // 20 ms
    const samples = buf.length / 2;
    for (let start = 0; start < samples; start += frame) {
      const end = Math.min(samples, start + frame);
      let sum = 0;
      for (let i = start; i < end; i++) {
        const s = buf.readInt16LE(i * 2);
        sum += s * s;
      }
      const rms = Math.sqrt(sum / (end - start));
      const ms = ((end - start) / this.sampleRate) * 1000;
      if (rms >= this.cfg.speechRms) {
        this.speech = true;
        this.silenceMs = 0;
      } else if (this.speech) {
        this.silenceMs += ms;
      }
    }
  }

  trimTo(maxBytes) {
    while (this.bytes > maxBytes && this.chunks.length > 1) {
      this.bytes -= this.chunks.shift().length;
    }
  }

  async draft(pcm, seg) {
    this.draftBusy = true;
    try {
      const heard = await this.engine.transcribe({ pcm, sampleRate: this.sampleRate, language: this.source });
      if (!heard.text || this.closed || this.lastFinalSent >= seg) return;
      const result = await this.engine.translateMany({
        text: heard.text,
        source: this.sourceFor(heard),
        targets: [this.targets[0]],
      });
      if (this.closed || this.lastFinalSent >= seg) return;
      this.send({ type: 'draft', seg, lang: result.source, source: heard.text, out: result.out });
    } catch (e) {
      this.log(`draft failed: ${e.message}`);
    } finally {
      this.draftBusy = false;
    }
  }

  sourceFor(heard) {
    if (this.source !== 'auto') return this.source;
    return heard.language && isSupported(heard.language) ? heard.language : 'auto';
  }

  finalizeSegment() {
    const hadSpeech = this.speech;
    const pcm = Buffer.concat(this.chunks);
    this.resetSegment();
    if (!hadSpeech || !pcm.length) return;
    const seg = ++this.seg;
    this.queue = this.queue.then(() => this.processFinal(pcm, seg));
  }

  async processFinal(pcm, seg) {
    try {
      const heard = await this.engine.transcribe({ pcm, sampleRate: this.sampleRate, language: this.source });
      if (!heard.text) return;
      const lang = this.sourceFor(heard);
      if (this.mode === 'compose') {
        this.instruction.push(heard.text);
        this.send({ type: 'heard', seg, text: heard.text });
        return;
      }
      const command = matchCommand(lang, heard.text);
      if (command) {
        this.lastFinalSent = seg;
        this.send({ type: 'command', seg, name: command });
        return;
      }
      const result = await this.engine.translateMany({ text: heard.text, source: lang, targets: this.targets });
      this.lastFinalSent = seg;
      const msg = { type: 'final', seg, lang: result.source, source: heard.text, out: result.out };
      if (result.errors) msg.errors = result.errors;
      this.send(msg);
    } catch (e) {
      this.lastFinalSent = Math.max(this.lastFinalSent, seg);
      this.send({ type: 'error', seg, code: e.code ?? 'segment_failed', message: e.code ? e.message : 'This phrase could not be processed.' });
    }
  }

  stop() {
    if (!this.started || this.stopped) return;
    this.stopped = true;
    this.finalizeSegment();
    this.queue = this.queue.then(async () => {
      if (this.mode === 'compose') await this.finishCompose();
      this.send({ type: 'done' });
    });
  }

  async finishCompose() {
    const instruction = this.instruction.join(' ').trim();
    if (!instruction) return this.fail('empty_instruction', 'No instruction was heard.');
    try {
      let lang = this.source;
      if (lang === 'auto') lang = (await this.engine.detect(instruction)).language;
      const draft = await this.engine.compose({ instruction, language: lang, style: this.style });
      const result = await this.engine.translateMany({ text: draft.text, source: lang, targets: this.targets });
      const msg = { type: 'compose', lang, source: draft.text, out: result.out };
      if (result.errors) msg.errors = result.errors;
      this.send(msg);
    } catch (e) {
      this.fail(e.code ?? 'compose_failed', e.code ? e.message : 'The draft could not be written.');
    }
  }
}
